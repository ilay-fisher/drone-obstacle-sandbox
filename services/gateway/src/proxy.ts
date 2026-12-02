/**
 * The routing table of CONTRACTS.md 5.1: an allowlist of public paths, each forwarded to its
 * owning service on the same path with the query string kept. Request bodies are read as raw
 * buffers (so the 128 KiB body limit applies) and forwarded byte for byte.
 */
import replyFrom from '@fastify/reply-from';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { classifyUpstreamError } from './errors.js';

/** Which service owns a public path pattern. */
export interface ProxyOptions {
  scenariosUrl: string;
  telemetryUrl: string;
  /** Per-request upstream timeout (CONTRACTS.md: 5 s). */
  timeoutMs: number;
  /** POST requests allowed per client per `rateLimitWindowMs`. */
  rateLimitMax: number;
  rateLimitWindowMs: number;
}

const ROUTES: { upstream: 'scenarios' | 'telemetry'; paths: string[] }[] = [
  { upstream: 'scenarios', paths: ['/api/scenarios', '/api/scenarios/*'] },
  { upstream: 'telemetry', paths: ['/api/runs', '/api/stats'] },
];

const NON_POST = ['GET', 'HEAD', 'PUT', 'PATCH', 'DELETE'] as const;

/** Registers the proxy routes inside their own encapsulated context. */
export async function registerProxy(app: FastifyInstance, opts: ProxyOptions): Promise<void> {
  await app.register(async (scope) => {
    // Bodies are never parsed here: keep the exact bytes (and enforce bodyLimit) for the upstream.
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));

    await scope.register(replyFrom, {
      undici: { headersTimeout: opts.timeoutMs, bodyTimeout: opts.timeoutMs, connectTimeout: opts.timeoutMs },
      disableRequestLogging: true,
    });

    const bases = { scenarios: opts.scenariosUrl, telemetry: opts.telemetryUrl };

    const forward =
      (upstream: 'scenarios' | 'telemetry') =>
      (req: FastifyRequest, reply: FastifyReply): FastifyReply => {
        const hasBody = Buffer.isBuffer(req.body) && req.method !== 'GET' && req.method !== 'HEAD';
        return reply.from(`${bases[upstream]}${req.raw.url ?? ''}`, {
          // Buffer bodies are sent as is; contentType keeps the client's exact header.
          ...(hasBody ? { body: req.body as Buffer, contentType: req.headers['content-type'] ?? 'application/octet-stream' } : {}),
          rewriteRequestHeaders: (r, headers) => ({ ...headers, 'x-request-id': r.id }),
          rewriteHeaders: (headers) => {
            // Edge headers are the gateway's job; never let an upstream override them.
            const out = { ...headers };
            for (const name of Object.keys(out)) if (name.startsWith('access-control-')) delete out[name];
            out['x-request-id'] = req.id;
            return out;
          },
          onError: (r, { error }) => {
            const { statusCode, body } = classifyUpstreamError(error);
            req.log.warn({ upstream, err: error, statusCode }, 'upstream request failed');
            if (!r.sent) void r.code(statusCode).send(body);
          },
        });
      };

    // One limiter instance (one counter store) shared by every POST route: a single budget per client.
    const postLimiter = scope.rateLimit({ max: opts.rateLimitMax, timeWindow: opts.rateLimitWindowMs });

    for (const { upstream, paths } of ROUTES) {
      for (const url of paths) {
        scope.route({ method: [...NON_POST], url, handler: forward(upstream) });
        scope.route({ method: 'POST', url, onRequest: postLimiter, handler: forward(upstream) });
      }
    }
  });
}
