// Base Fastify app shared by every service: zod type provider, request ids, one error handler,
// GET /health and GET /openapi.json. Edge concerns (helmet, CORS, rate limit, swagger UI) belong to the gateway.
import { randomUUID } from 'node:crypto';
import swagger from '@fastify/swagger';
import Fastify, { type FastifyBaseLogger } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  isResponseSerializationError,
  jsonSchemaTransform,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { AppError } from './errors.js';

/** Inputs of {@link buildBaseApp}. */
export interface BaseAppOptions {
  /** Shown as the OpenAPI document title, e.g. "Scenarios service". */
  title: string;
  /** One-line description for the OpenAPI document. */
  description?: string;
  /** Resolves true when the database answers; used only by /health. */
  checkDb: () => Promise<boolean>;
  /** A pino logger, or false to silence logs (tests). */
  logger?: FastifyBaseLogger | false;
}

const STATUS_CODES: Record<number, string> = {
  400: 'bad_request',
  404: 'not_found',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
  429: 'rate_limited',
};

function createFastify(logger: FastifyBaseLogger | false | undefined) {
  return Fastify({
    ...(logger ? { loggerInstance: logger } : { logger: false }),
    genReqId: () => randomUUID(),
    // An incoming x-request-id (set by the gateway or a calling service) wins over a generated id.
    requestIdHeader: 'x-request-id',
    // Largest legal grid is 128x128 = 16 KiB (about 22 KiB as base64).
    bodyLimit: 128 * 1024,
  }).withTypeProvider<ZodTypeProvider>();
}

/** The Fastify instance type every service builds on. */
export type BaseApp = ReturnType<typeof createFastify>;

/**
 * Builds the Fastify instance without listening, so tests use `app.inject()`.
 *
 * Every error leaves through one handler in the `{ error: { code, message } }` format;
 * unexpected errors are logged with context but never echoed to clients. The request id is
 * returned in the `x-request-id` response header.
 */
export async function buildBaseApp(options: BaseAppOptions): Promise<BaseApp> {
  const app = createFastify(options.logger);
  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      return reply.code(err.statusCode).send({ error: { code: err.code, message: err.message } });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      const message = err.validation
        .map((v) => `${v.instancePath.replace(/^\//, '').replaceAll('/', '.') || err.validationContext}: ${v.message}`)
        .join('; ');
      return reply.code(400).send({ error: { code: 'validation_error', message } });
    }
    const { statusCode, message } = err as { statusCode?: number; message: string };
    if (!isResponseSerializationError(err) && statusCode && statusCode >= 400 && statusCode < 500) {
      // Fastify's own client errors (bad JSON, wrong content type, body too large) carry safe messages.
      return reply.code(statusCode).send({ error: { code: STATUS_CODES[statusCode] ?? 'bad_request', message } });
    }
    req.log.error({ err, pgCode: (err as { code?: string }).code, route: req.routeOptions.url }, 'unhandled error');
    return reply.code(500).send({ error: { code: 'internal_error', message: 'Internal server error' } });
  });
  app.setNotFoundHandler((_req, reply) =>
    reply.code(404).send({ error: { code: 'not_found', message: 'Route not found' } }),
  );
  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });

  await app.register(swagger, {
    openapi: { info: { title: options.title, version: '1.0.0', description: options.description ?? options.title } },
    transform: jsonSchemaTransform,
  });

  app.get('/openapi.json', {
    logLevel: 'warn',
    schema: { hide: true },
    handler: async () => app.swagger(),
  });

  app.get('/health', {
    // Docker polls this every few seconds; keep it out of the info-level logs.
    logLevel: 'warn',
    schema: {
      tags: ['health'],
      summary: 'Liveness plus database reachability',
      response: { 200: z.object({ status: z.literal('ok'), db: z.enum(['ok', 'down']) }) },
    },
    handler: async (req) => {
      const up = await options.checkDb().catch((err: unknown) => {
        req.log.warn({ err }, 'health check: database unreachable');
        return false;
      });
      return { status: 'ok' as const, db: up ? ('ok' as const) : ('down' as const) };
    },
  });
  return app;
}
