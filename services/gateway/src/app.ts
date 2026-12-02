/**
 * Builds the gateway Fastify instance without listening, so tests use `app.inject()` or an
 * ephemeral port and `server.ts` wires real configuration (CONTRACTS.md 5.1).
 *
 * Edge concerns live here: helmet, CORS, POST rate limit, 128 KiB body limit, request ids,
 * one error format, aggregated `/health`, `/docs`, and the proxy routing table.
 */
import { randomUUID } from 'node:crypto';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import { registerDocs } from './docs.js';
import { AppError, NOT_FOUND, errorBody } from './errors.js';
import { registerHealth } from './health.js';
import { isSafePath } from './pathGuard.js';
import { registerProxy } from './proxy.js';

/** Per-client limit applied to POST routes. */
export interface RateLimitConfig {
  max: number;
  timeWindowMs: number;
}

/** Everything the gateway needs from the outside world, injected so tests can swap it. */
export interface AppDeps {
  /** Base URL of the scenarios service, no trailing slash. */
  scenariosUrl: string;
  /** Base URL of the telemetry service, no trailing slash. */
  telemetryUrl: string;
  /** A pino logger, or false/undefined to silence logs (tests). */
  logger?: FastifyBaseLogger | false;
  corsOrigin?: string;
  rateLimit?: RateLimitConfig;
  /** Upstream request timeout, default 5000 ms. */
  upstreamTimeoutMs?: number;
  /** Per-service `/health` probe timeout, default 2000 ms. */
  healthTimeoutMs?: number;
}

const STATUS_CODES: Record<number, string> = {
  400: 'bad_request',
  404: 'not_found',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
};

/** Incoming ids are echoed in headers and logs, so only a conservative character set is accepted. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/** Builds the gateway; call `app.listen()` yourself. */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const limit = deps.rateLimit ?? { max: 120, timeWindowMs: 60_000 };
  const app = Fastify({
    ...(deps.logger ? { loggerInstance: deps.logger } : { logger: false }),
    // Accept a well-formed incoming id, otherwise mint one.
    requestIdHeader: false,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && REQUEST_ID.test(incoming) ? incoming : randomUUID();
    },
    // Largest legal scenario is 128x128 = 16 KiB (about 22 KiB as base64).
    bodyLimit: 128 * 1024,
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send(errorBody(err.code, err.message));
    }
    const { statusCode, message } = err as { statusCode?: number; message: string };
    if (statusCode && statusCode >= 400 && statusCode < 500) {
      // Fastify's own client errors (bad URL, too large, wrong content type) carry safe messages.
      return reply.code(statusCode).send(errorBody(STATUS_CODES[statusCode] ?? 'bad_request', message));
    }
    req.log.error({ err, route: req.routeOptions.url }, 'unhandled error');
    return reply.code(500).send(errorBody('internal_error', 'Internal server error'));
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send(NOT_FOUND));

  app.addHook('onRequest', async (req, reply) => {
    reply.header('x-request-id', req.id);
    // Runs before routing, so a refused spelling can never reach a proxy route.
    if (!isSafePath(req.raw.url ?? '/')) return reply.code(404).send(NOT_FOUND);
    return undefined;
  });

  await app.register(helmet, {
    // The gateway speaks plain HTTP behind Compose; "upgrade-insecure-requests" would break the docs page on Safari.
    contentSecurityPolicy: { useDefaults: true, directives: { 'upgrade-insecure-requests': null } },
  });
  await app.register(cors, { origin: deps.corsOrigin ?? 'http://localhost:5173' });
  await app.register(rateLimit, {
    global: false,
    errorResponseBuilder: () => new AppError(429, 'rate_limited', 'Too many requests, slow down'),
  });

  registerHealth(app, {
    scenariosUrl: deps.scenariosUrl,
    telemetryUrl: deps.telemetryUrl,
    timeoutMs: deps.healthTimeoutMs ?? 2000,
  });
  await registerDocs(app, {
    scenariosUrl: deps.scenariosUrl,
    telemetryUrl: deps.telemetryUrl,
    timeoutMs: deps.upstreamTimeoutMs ?? 5000,
  });
  await registerProxy(app, {
    scenariosUrl: deps.scenariosUrl,
    telemetryUrl: deps.telemetryUrl,
    timeoutMs: deps.upstreamTimeoutMs ?? 5000,
    rateLimitMax: limit.max,
    rateLimitWindowMs: limit.timeWindowMs,
  });
  return app;
}
