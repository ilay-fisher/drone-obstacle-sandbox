// Service-level tests for scenarios: health, openapi.json, the internal exists route and the
// telemetry notification on delete (CONTRACTS.md 5.2 and 5.3).
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import pino from 'pino';
import { buildTestApp, validScenario } from './helpers.js';
import type { ScenarioRepository } from '../src/repositories/types.js';

const MISSING = '6f1c2a9e-0d5b-4c43-8d57-2f0e2a1b9c11';

describe('platform routes', () => {
  it('reports health with db ok and db down', async () => {
    const ok = await buildTestApp();
    expect((await ok.app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ status: 'ok', db: 'ok' });
    const down = await buildTestApp({ checkDb: async () => false });
    expect((await down.app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ status: 'ok', db: 'down' });
  });

  it('serves openapi.json with the public scenario routes and the internal route', async () => {
    const { app } = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().paths)).toEqual(
      expect.arrayContaining(['/api/scenarios', '/api/scenarios/{id}', '/health', '/internal/scenarios/{id}']),
    );
  });

  it('does not serve runs routes, helmet headers or swagger UI (gateway concerns)', async () => {
    const { app } = await buildTestApp();
    expect((await app.inject({ method: 'GET', url: '/api/runs' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);
    const res = await app.inject({ method: 'GET', url: '/health', headers: { origin: 'http://localhost:5173' } });
    expect(res.headers['x-content-type-options']).toBeUndefined();
    expect(res.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('returns 500 internal_error without leaking repository errors', async () => {
    const { scenarios } = await buildTestApp();
    const broken: ScenarioRepository = {
      list: async () => {
        throw new Error('password=hunter2 at /srv/secret.ts');
      },
      get: scenarios.get.bind(scenarios),
      exists: scenarios.exists.bind(scenarios),
      create: scenarios.create.bind(scenarios),
      delete: scenarios.delete.bind(scenarios),
    };
    const { app } = await buildTestApp({ scenarios: broken });
    const res = await app.inject({ method: 'GET', url: '/api/scenarios' });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'internal_error', message: 'Internal server error' } });
    expect(res.body).not.toContain('hunter2');
  });
});

describe('GET /internal/scenarios/:id', () => {
  it('returns 200 { id, exists: true } for an existing scenario', async () => {
    const { app } = await buildTestApp();
    const created = (await app.inject({ method: 'POST', url: '/api/scenarios', payload: validScenario() })).json();
    const res = await app.inject({ method: 'GET', url: `/internal/scenarios/${created.id}` });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ id: created.id, exists: true });
  });

  it('returns 404 not_found for an unknown id', async () => {
    const { app } = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: `/internal/scenarios/${MISSING}` });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('not_found');
  });

  it('returns 400 for a malformed id', async () => {
    const { app } = await buildTestApp();
    expect((await app.inject({ method: 'GET', url: '/internal/scenarios/nope' })).statusCode).toBe(400);
  });
});

describe('DELETE /api/scenarios/:id notifies telemetry', () => {
  it('calls telemetry once with the scenario id and the request id after deleting', async () => {
    const { app, notifier } = await buildTestApp();
    const id = (await app.inject({ method: 'POST', url: '/api/scenarios', payload: validScenario() })).json().id;
    const res = await app.inject({ method: 'DELETE', url: `/api/scenarios/${id}`, headers: { 'x-request-id': 'req-42' } });
    expect(res.statusCode).toBe(204);
    expect(notifier.calls).toEqual([{ scenarioId: id, requestId: 'req-42' }]);
  });

  it('does not notify when the scenario did not exist (404)', async () => {
    const { app, notifier } = await buildTestApp();
    const res = await app.inject({ method: 'DELETE', url: `/api/scenarios/${MISSING}` });
    expect(res.statusCode).toBe(404);
    expect(notifier.calls).toEqual([]);
  });

  it('still returns 204 when telemetry is down, and logs at error with scenario id and request id', async () => {
    const lines: Record<string, unknown>[] = [];
    const sink = new Writable({
      write(chunk, _enc, cb) {
        lines.push(JSON.parse(String(chunk)));
        cb();
      },
    });
    const { app, notifier, scenarios } = await buildTestApp({ logger: pino({ level: 'info' }, sink) });
    notifier.failWith = new Error('telemetry unreachable');
    const id = (await app.inject({ method: 'POST', url: '/api/scenarios', payload: validScenario() })).json().id;
    const res = await app.inject({ method: 'DELETE', url: `/api/scenarios/${id}`, headers: { 'x-request-id': 'req-43' } });
    expect(res.statusCode).toBe(204);
    expect(await scenarios.get(id)).toBeNull();
    const errorLine = lines.find((l) => l['level'] === 50 && l['scenarioId'] === id);
    expect(errorLine).toBeDefined();
    expect(errorLine?.['reqId']).toBe('req-43');
  });
});
