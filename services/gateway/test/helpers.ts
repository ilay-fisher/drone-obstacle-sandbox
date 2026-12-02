/**
 * Test helpers: fake upstream services on ephemeral ports (never fixed ports) and a gateway
 * builder wired to them.
 */
import net from 'node:net';
import Fastify, { type FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../src/app.js';

/** What the echo upstream saw, returned as its JSON body. */
export interface Echo {
  service: string;
  method: string;
  url: string;
  requestId: string | undefined;
  contentType: string | undefined;
  body: string;
}

export interface FakeUpstream {
  url: string;
  /** Every request URL this upstream received, in order. */
  seen: string[];
  app: FastifyInstance;
  close: () => Promise<void>;
}

/**
 * Starts a fake service on a random port. Every non-special route echoes the request back as
 * `Echo` JSON; `/health` answers `health` (a body, or a function for delays); `/openapi.json`
 * returns a tiny spec naming the service.
 */
export async function startUpstream(
  service: string,
  opts: { health?: () => Promise<{ status?: number; body: unknown }> } = {},
): Promise<FakeUpstream> {
  const app = Fastify({ logger: false });
  const seen: string[] = [];
  app.addHook('onRequest', async (req) => void seen.push(req.raw.url ?? ''));
  app.removeAllContentTypeParsers();
  app.addContentTypeParser('*', { parseAs: 'string' }, (_req, body, done) => done(null, body));
  app.get('/health', async (_req, reply) => {
    const h = opts.health ? await opts.health() : { body: { status: 'ok', db: 'ok' } };
    return reply.code(h.status ?? 200).send(h.body);
  });
  app.get('/openapi.json', async () => ({
    openapi: '3.0.3',
    info: { title: `${service} service`, version: '1.0.0' },
    paths: {},
  }));
  // `?fake=` selects a canned behaviour: 404 / 400 / 500 error bodies, or `slow` (1.5 s delay).
  app.all('/*', async (req, reply) => {
    const fake = new URL(req.raw.url ?? '/', 'http://x').searchParams.get('fake');
    if (fake === '404') return reply.code(404).send({ error: { code: 'not_found', message: 'Scenario not found' } });
    if (fake === '400') return reply.code(400).send({ error: { code: 'validation_error', message: 'replans: bad' } });
    if (fake === '500') return reply.code(500).send({ error: { code: 'internal_error', message: 'Internal server error' } });
    if (fake === 'slow') await new Promise((r) => setTimeout(r, 1500));
    const echo: Echo = {
      service,
      method: req.method,
      url: req.raw.url ?? '',
      requestId: req.headers['x-request-id'] as string | undefined,
      contentType: req.headers['content-type'],
      body: typeof req.body === 'string' ? req.body : '',
    };
    return echo;
  });
  await app.listen({ port: 0, host: '127.0.0.1' });
  const addr = app.server.address() as net.AddressInfo;
  return { url: `http://127.0.0.1:${addr.port}`, seen, app, close: () => app.close() };
}

/** A TCP server that answers every connection with bytes that are not HTTP. */
export async function startGarbageUpstream(): Promise<{ url: string; close: () => Promise<void> }> {
  const server = net.createServer((sock) => {
    sock.on('error', () => undefined);
    sock.on('data', () => sock.end('this is definitely not http\r\n\r\n'));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as net.AddressInfo;
  return {
    url: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

/** A URL on localhost where nothing listens: bind an ephemeral port, then release it. */
export async function deadUrl(): Promise<string> {
  const server = net.createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as net.AddressInfo;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  return `http://127.0.0.1:${port}`;
}

/** Builds a gateway pointed at the given upstream URLs, with short timeouts so tests stay fast. */
export async function buildGateway(
  scenariosUrl: string,
  telemetryUrl: string,
  extra: Partial<AppDeps> = {},
): Promise<FastifyInstance> {
  return buildApp({ scenariosUrl, telemetryUrl, upstreamTimeoutMs: 1000, healthTimeoutMs: 400, ...extra });
}
