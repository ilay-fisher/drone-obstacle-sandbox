// Tests for the shared base app: health, openapi.json, request ids and the single error handler.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { buildBaseApp, NotFoundError, UpstreamUnavailableError } from '../src/index.js';

async function build(checkDb: () => Promise<boolean> = async () => true) {
  const app = await buildBaseApp({ title: 'Test service', checkDb, logger: false });
  app.get('/api/boom', async () => {
    throw new Error('password=hunter2 at /srv/secret.ts');
  });
  app.get('/api/missing', async () => {
    throw new NotFoundError('Thing');
  });
  app.get('/api/down', async () => {
    throw new UpstreamUnavailableError('Other service');
  });
  app.get('/api/echo-id', async (req) => ({ id: req.id }));
  app.post('/api/typed', { schema: { body: z.object({ n: z.number().int() }) } }, async (req) => req.body);
  await app.ready();
  return app;
}

describe('health', () => {
  it('reports db ok', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', db: 'ok' });
    await app.close();
  });

  it('reports db down when the check fails or throws', async () => {
    for (const checkDb of [
      async () => false,
      async (): Promise<boolean> => {
        throw new Error('boom');
      },
    ]) {
      const app = await build(checkDb);
      const res = await app.inject({ method: 'GET', url: '/health' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ status: 'ok', db: 'down' });
      await app.close();
    }
  });
});

describe('openapi.json', () => {
  it('serves an OpenAPI document that includes the registered routes and the title', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    const doc = res.json();
    expect(doc.openapi).toMatch(/^3\./);
    expect(doc.info.title).toBe('Test service');
    expect(Object.keys(doc.paths)).toEqual(expect.arrayContaining(['/health', '/api/typed']));
    await app.close();
  });

  it('does not ship a swagger UI', async () => {
    const app = await build();
    expect((await app.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);
    await app.close();
  });
});

describe('request ids', () => {
  it('uses an incoming x-request-id and echoes it in the response', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/echo-id', headers: { 'x-request-id': 'abc-123' } });
    expect(res.json()).toEqual({ id: 'abc-123' });
    expect(res.headers['x-request-id']).toBe('abc-123');
    await app.close();
  });

  it('generates a uuid when none is sent', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/echo-id' });
    expect(res.json().id).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['x-request-id']).toBe(res.json().id);
    await app.close();
  });
});

describe('error handling', () => {
  it('returns a JSON 404 for unknown routes', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'not_found', message: 'Route not found' } });
    await app.close();
  });

  it('maps AppErrors to their status, code and message', async () => {
    const app = await build();
    const nf = await app.inject({ method: 'GET', url: '/api/missing' });
    expect([nf.statusCode, nf.json()]).toEqual([404, { error: { code: 'not_found', message: 'Thing not found' } }]);
    const down = await app.inject({ method: 'GET', url: '/api/down' });
    expect(down.statusCode).toBe(503);
    expect(down.json().error.code).toBe('upstream_unavailable');
    await app.close();
  });

  it('returns 500 internal_error without leaking details or stack', async () => {
    const app = await build();
    const res = await app.inject({ method: 'GET', url: '/api/boom' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'internal_error', message: 'Internal server error' } });
    expect(res.body).not.toContain('hunter2');
    expect(res.body).not.toContain('secret.ts');
    await app.close();
  });

  it('maps zod validation failures to 400 validation_error', async () => {
    const app = await build();
    const res = await app.inject({ method: 'POST', url: '/api/typed', payload: { n: 1.5 } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_error');
    await app.close();
  });

  it('maps malformed JSON to 400 bad_request', async () => {
    const app = await build();
    const res = await app.inject({
      method: 'POST',
      url: '/api/typed',
      payload: '{oops',
      headers: { 'content-type': 'application/json' },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('bad_request');
    await app.close();
  });
});
