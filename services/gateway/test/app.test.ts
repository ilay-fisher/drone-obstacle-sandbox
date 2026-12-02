import { connect, type AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildGateway, deadUrl, startGarbageUpstream, startUpstream, type Echo, type FakeUpstream } from './helpers.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let scenarios: FakeUpstream;
let telemetry: FakeUpstream;
let app: FastifyInstance;

beforeEach(async () => {
  scenarios = await startUpstream('scenarios');
  telemetry = await startUpstream('telemetry');
  app = await buildGateway(scenarios.url, telemetry.url);
});

afterEach(async () => {
  await app.close();
  await scenarios.close();
  await telemetry.close();
});

describe('routing table', () => {
  it.each([
    ['GET', '/api/scenarios', 'scenarios'],
    ['GET', '/api/scenarios/abc-123', 'scenarios'],
    ['DELETE', '/api/scenarios/abc-123', 'scenarios'],
    ['POST', '/api/scenarios', 'scenarios'],
    ['GET', '/api/runs', 'telemetry'],
    ['POST', '/api/runs', 'telemetry'],
    ['GET', '/api/stats', 'telemetry'],
  ])('%s %s goes to %s on the same path', async (method, url, service) => {
    const res = await app.inject({ method: method as 'GET', url });
    expect(res.statusCode).toBe(200);
    const echo = res.json<Echo>();
    expect(echo.service).toBe(service);
    expect(echo.method).toBe(method);
    expect(echo.url).toBe(url);
  });

  it('keeps the query string', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/runs?scenarioId=abc&limit=5' });
    expect(res.json<Echo>().url).toBe('/api/runs?scenarioId=abc&limit=5');
  });

  it('forwards a JSON body and its content type unchanged', async () => {
    const payload = JSON.stringify({ name: 'x', patrols: [] });
    const res = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { 'content-type': 'application/json' },
      payload,
    });
    const echo = res.json<Echo>();
    expect(echo.body).toBe(payload);
    expect(echo.contentType).toContain('application/json');
  });

  it('rejects a body over 128 KiB with 413 in the error format', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/scenarios',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ blob: 'a'.repeat(129 * 1024) }),
    });
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('payload_too_large');
  });

  it('returns 404 not_found for unknown paths', async () => {
    for (const url of ['/', '/api', '/api/nope', '/nope', '/api/scenariosX', '/api/runsX']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode, url).toBe(404);
      expect(res.json().error.code, url).toBe('not_found');
      expect(typeof res.json().error.message).toBe('string');
    }
  });
});

describe('/internal is never proxied', () => {
  const variants = [
    '/internal/scenarios/abc',
    '/internal',
    '/internal/',
    '/INTERNAL/scenarios/abc',
    '/Internal/scenario-deleted/abc',
    '/api/../internal/scenarios/abc',
    '/api/scenarios/../../internal/scenarios/abc',
    '/api/scenarios/%2e%2e/%2e%2e/internal/scenarios/abc',
    '/api/scenarios/%2E%2E/internal/x',
    '/api/scenarios/..%2finternal/x',
    '/api/scenarios/%2e%2e%2finternal/x',
    '/api/scenarios/%252e%252e/internal/x',
    '//internal/scenarios/abc',
    '/api//scenarios/abc',
    '/api/scenarios//abc',
    '/API/scenarios',
    '/Api/runs',
    '/api/scenarios/..\\internal',
    '/%69nternal/scenarios/abc',
    '/internal%2fscenarios/abc',
    '/api/scenarios/./abc',
  ];
  for (const method of ['GET', 'POST', 'DELETE'] as const) {
    it.each(variants)(`${method} %s -> 404 not_found, upstream never called`, async (url) => {
      const seen: string[] = [];
      scenarios.app.addHook('onRequest', async (req) => void seen.push(req.url));
      telemetry.app.addHook('onRequest', async (req) => void seen.push(req.url));
      const res = await app.inject({ method, url });
      expect(res.statusCode).toBe(404);
      expect(res.json()).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
      expect(seen).toEqual([]);
    });
  }
});

describe('request ids', () => {
  it('generates a UUID, forwards it upstream and returns it', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/scenarios' });
    const id = res.headers['x-request-id'];
    expect(id).toMatch(UUID);
    expect(res.json<Echo>().requestId).toBe(id);
  });

  it('accepts an incoming x-request-id, forwards it and returns it', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/stats', headers: { 'x-request-id': 'req-from-client-1' } });
    expect(res.headers['x-request-id']).toBe('req-from-client-1');
    expect(res.json<Echo>().requestId).toBe('req-from-client-1');
  });

  it('returns the id on gateway-made errors too', async () => {
    const res = await app.inject({ method: 'GET', url: '/nope', headers: { 'x-request-id': 'abc' } });
    expect(res.statusCode).toBe(404);
    expect(res.headers['x-request-id']).toBe('abc');
  });
});

describe('rate limit', () => {
  it('limits POST routes with 429 rate_limited and leaves GET alone', async () => {
    await app.close();
    app = await buildGateway(scenarios.url, telemetry.url, { rateLimit: { max: 2, timeWindowMs: 60_000 } });
    const codes: number[] = [];
    for (let i = 0; i < 3; i++) codes.push((await app.inject({ method: 'POST', url: '/api/runs', payload: {} })).statusCode);
    expect(codes).toEqual([200, 200, 429]);
    const limited = await app.inject({ method: 'POST', url: '/api/runs', payload: {} });
    expect(limited.json().error.code).toBe('rate_limited');
    for (let i = 0; i < 6; i++) {
      expect((await app.inject({ method: 'GET', url: '/api/runs' })).statusCode).toBe(200);
      expect((await app.inject({ method: 'GET', url: '/health' })).statusCode).toBe(200);
    }
  });

  it('defaults to 120 POSTs per window', async () => {
    const codes = new Set<number>();
    for (let i = 0; i < 121; i++) codes.add((await app.inject({ method: 'POST', url: '/api/runs', payload: {} })).statusCode);
    expect([...codes].sort()).toEqual([200, 429]);
  });
});

describe('upstream failures', () => {
  it('503 upstream_unavailable when the connection is refused', async () => {
    await app.close();
    app = await buildGateway(await deadUrl(), telemetry.url);
    const res = await app.inject({ method: 'GET', url: '/api/scenarios' });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('upstream_unavailable');
    // The other service keeps working.
    expect((await app.inject({ method: 'GET', url: '/api/stats' })).statusCode).toBe(200);
  });

  it('503 upstream_unavailable when the upstream does not answer in time', async () => {
    telemetry.app.get('/api/runs/slow', async () => {
      await new Promise((r) => setTimeout(r, 1500));
      return { late: true };
    });
    await app.close();
    app = await buildGateway(scenarios.url, telemetry.url, { upstreamTimeoutMs: 300 });
    const started = Date.now();
    const res = await app.inject({ method: 'GET', url: '/api/runs/slow' });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('upstream_unavailable');
    expect(Date.now() - started).toBeLessThan(1400);
  });

  it('502 bad_gateway when the upstream sends garbage', async () => {
    const garbage = await startGarbageUpstream();
    try {
      await app.close();
      app = await buildGateway(garbage.url, telemetry.url);
      const res = await app.inject({ method: 'GET', url: '/api/scenarios' });
      expect(res.statusCode).toBe(502);
      expect(res.json().error.code).toBe('bad_gateway');
    } finally {
      await garbage.close();
    }
  });

  it('passes upstream 4xx and 5xx bodies through unchanged', async () => {
    const notFound = await app.inject({ method: 'GET', url: '/api/scenarios/missing' });
    expect(notFound.statusCode).toBe(404);
    expect(notFound.json()).toEqual({ error: { code: 'not_found', message: 'Scenario not found' } });

    const invalid = await app.inject({ method: 'POST', url: '/api/runs/invalid', payload: {} });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json()).toEqual({ error: { code: 'validation_error', message: 'replans: bad' } });

    const boom = await app.inject({ method: 'GET', url: '/api/stats/boom' });
    expect(boom.statusCode).toBe(500);
    expect(boom.json()).toEqual({ error: { code: 'internal_error', message: 'Internal server error' } });
  });
});

describe('GET /health', () => {
  it('aggregates both services when all are ok', async () => {
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'ok', services: { scenarios: 'ok', telemetry: 'ok' } });
  });

  it('marks a service down when its own db is down', async () => {
    await telemetry.close();
    telemetry = await startUpstream('telemetry', { health: async () => ({ body: { status: 'ok', db: 'down' } }) });
    await app.close();
    app = await buildGateway(scenarios.url, telemetry.url);
    expect((await app.inject({ method: 'GET', url: '/health' })).json()).toEqual({
      status: 'ok',
      db: 'down',
      services: { scenarios: 'ok', telemetry: 'down' },
    });
  });

  it('marks a service down when it is unreachable, and when it returns an error status or junk', async () => {
    await app.close();
    app = await buildGateway(await deadUrl(), telemetry.url);
    expect((await app.inject({ method: 'GET', url: '/health' })).json().services).toEqual({ scenarios: 'down', telemetry: 'ok' });

    await app.close();
    await telemetry.close();
    telemetry = await startUpstream('telemetry', { health: async () => ({ status: 500, body: { status: 'ok', db: 'ok' } }) });
    app = await buildGateway(scenarios.url, telemetry.url);
    expect((await app.inject({ method: 'GET', url: '/health' })).json().services.telemetry).toBe('down');

    await app.close();
    await telemetry.close();
    telemetry = await startUpstream('telemetry', { health: async () => ({ body: 'not json at all' }) });
    app = await buildGateway(scenarios.url, telemetry.url);
    expect((await app.inject({ method: 'GET', url: '/health' })).json().services.telemetry).toBe('down');
  });

  it('marks a slow service down after 2 s (default timeout) without waiting for it', async () => {
    await scenarios.close();
    scenarios = await startUpstream('scenarios', {
      health: async () => {
        await new Promise((r) => setTimeout(r, 3000));
        return { body: { status: 'ok', db: 'ok' } };
      },
    });
    await app.close();
    app = await buildGateway(scenarios.url, telemetry.url, { healthTimeoutMs: undefined });
    const started = Date.now();
    const res = await app.inject({ method: 'GET', url: '/health' });
    const took = Date.now() - started;
    expect(res.json()).toEqual({ status: 'ok', db: 'down', services: { scenarios: 'down', telemetry: 'ok' } });
    expect(took).toBeGreaterThanOrEqual(1900);
    expect(took).toBeLessThan(2800);
  });

  it('queries services in parallel', async () => {
    const slow = async () => {
      await new Promise((r) => setTimeout(r, 250));
      return { body: { status: 'ok', db: 'ok' } };
    };
    await scenarios.close();
    await telemetry.close();
    scenarios = await startUpstream('scenarios', { health: slow });
    telemetry = await startUpstream('telemetry', { health: slow });
    await app.close();
    app = await buildGateway(scenarios.url, telemetry.url);
    const started = Date.now();
    await app.inject({ method: 'GET', url: '/health' });
    expect(Date.now() - started).toBeLessThan(480);
  });
});

describe('GET /docs', () => {
  it('serves the docs page listing both specs with static assets', async () => {
    const page = await app.inject({ method: 'GET', url: '/docs' });
    expect(page.statusCode).toBe(200);
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.body).toContain('/docs/specs/scenarios.json');
    expect(page.body).toContain('/docs/specs/telemetry.json');
    const asset = await app.inject({ method: 'GET', url: '/docs/static/swagger-ui-bundle.js' });
    expect(asset.statusCode).toBe(200);
  });

  it('proxies each service spec', async () => {
    const s = await app.inject({ method: 'GET', url: '/docs/specs/scenarios.json' });
    expect(s.statusCode).toBe(200);
    expect(s.json().info.title).toBe('scenarios service');
    const t = await app.inject({ method: 'GET', url: '/docs/specs/telemetry.json' });
    expect(t.json().info.title).toBe('telemetry service');
  });

  it('still serves the page when a service is down; only that spec fails with 503', async () => {
    await app.close();
    app = await buildGateway(await deadUrl(), telemetry.url);
    expect((await app.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(200);
    const down = await app.inject({ method: 'GET', url: '/docs/specs/scenarios.json' });
    expect(down.statusCode).toBe(503);
    expect(down.json().error.code).toBe('upstream_unavailable');
    expect((await app.inject({ method: 'GET', url: '/docs/specs/telemetry.json' })).statusCode).toBe(200);
  });

  it('does not allow unknown spec names', async () => {
    const res = await app.inject({ method: 'GET', url: '/docs/specs/other.json' });
    expect(res.statusCode).toBe(404);
  });
});

describe('raw request targets over a real socket', () => {
  it.each([
    'GET /api/../internal/scenarios/x HTTP/1.1',
    'GET /api/scenarios/%2e%2e/internal/x HTTP/1.1',
    'GET /api/scenarios/%2e%2e%2f%2e%2e%2finternal/x HTTP/1.1',
    'GET //internal/x HTTP/1.1',
    'GET /API/scenarios HTTP/1.1',
  ])('%s -> 404 without reaching upstream', async (requestLine) => {
    const seen: string[] = [];
    scenarios.app.addHook('onRequest', async (req) => void seen.push(req.url));
    await app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = app.server.address() as AddressInfo;
    const raw = await new Promise<string>((resolve, reject) => {
      const sock = connect(port, '127.0.0.1', () => sock.write(`${requestLine}\r\nHost: x\r\nConnection: close\r\n\r\n`));
      let out = '';
      sock.on('data', (d) => (out += d.toString()));
      sock.on('end', () => resolve(out));
      sock.on('error', reject);
    });
    expect(raw).toMatch(/^HTTP\/1\.1 404/);
    expect(raw).toContain('"not_found"');
    expect(seen).toEqual([]);
  });
});

describe('platform plugins', () => {
  it('sends CORS headers for the configured origin and helmet headers', async () => {
    await app.close();
    app = await buildGateway(scenarios.url, telemetry.url, { corsOrigin: 'http://localhost:5173' });
    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'http://localhost:5173' } });
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('answers CORS preflight itself', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/scenarios',
      headers: {
        origin: 'http://localhost:5173',
        'access-control-request-method': 'POST',
        'access-control-request-headers': 'content-type',
      },
    });
    expect(res.statusCode).toBe(204);
    expect(res.headers['access-control-allow-origin']).toBe('http://localhost:5173');
  });
});
