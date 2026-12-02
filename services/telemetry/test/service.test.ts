// Service-level tests for telemetry: health, openapi.json and the internal scenario-deleted route (CONTRACTS.md 5.2).
import { describe, expect, it } from 'vitest';
import { buildTestApp, validRun } from './helpers.js';

const MISSING = '6f1c2a9e-0d5b-4c43-8d57-2f0e2a1b9c11';

describe('platform routes', () => {
  it('reports health with db ok and db down', async () => {
    const ok = await buildTestApp();
    expect((await ok.app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ status: 'ok', db: 'ok' });
    const down = await buildTestApp({ checkDb: async () => false });
    expect((await down.app.inject({ method: 'GET', url: '/health' })).json()).toEqual({ status: 'ok', db: 'down' });
  });

  it('serves openapi.json with the runs, stats and internal routes', async () => {
    const { app } = await buildTestApp();
    const res = await app.inject({ method: 'GET', url: '/openapi.json' });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json().paths)).toEqual(
      expect.arrayContaining(['/api/runs', '/api/stats', '/health', '/internal/scenario-deleted/{id}']),
    );
  });

  it('does not serve scenario routes, helmet headers or swagger UI (gateway concerns)', async () => {
    const { app } = await buildTestApp();
    expect((await app.inject({ method: 'GET', url: '/api/scenarios' })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/docs' })).statusCode).toBe(404);
    const res = await app.inject({ method: 'GET', url: '/health' });
    expect(res.headers['x-content-type-options']).toBeUndefined();
  });
});

describe('POST /internal/scenario-deleted/:id', () => {
  const list = async (t: Awaited<ReturnType<typeof buildTestApp>>, query = '') =>
    (await t.app.inject({ method: 'GET', url: `/api/runs${query}` })).json() as { scenarioId: string | null }[];

  it('returns 204 and sets scenarioId to null on that scenario\'s runs only', async () => {
    const t = await buildTestApp();
    const a = t.scenarios.add();
    const b = t.scenarios.add();
    await t.app.inject({ method: 'POST', url: '/api/runs', payload: validRun({ scenarioId: a, replans: 1 }) });
    await t.app.inject({ method: 'POST', url: '/api/runs', payload: validRun({ scenarioId: a, replans: 2 }) });
    await t.app.inject({ method: 'POST', url: '/api/runs', payload: validRun({ scenarioId: b, replans: 3 }) });

    const res = await t.app.inject({ method: 'POST', url: `/internal/scenario-deleted/${a}` });
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe('');

    const runs = await list(t);
    expect(runs).toHaveLength(3);
    expect(runs.filter((r) => r.scenarioId === null)).toHaveLength(2);
    expect(runs.filter((r) => r.scenarioId === b)).toHaveLength(1);
    expect(await list(t, `?scenarioId=${a}`)).toEqual([]);
  });

  it('is idempotent: repeating it, or using an id with no runs, still returns 204', async () => {
    const t = await buildTestApp();
    const a = t.scenarios.add();
    await t.app.inject({ method: 'POST', url: '/api/runs', payload: validRun({ scenarioId: a }) });
    for (let i = 0; i < 3; i++) {
      expect((await t.app.inject({ method: 'POST', url: `/internal/scenario-deleted/${a}` })).statusCode).toBe(204);
    }
    expect((await t.app.inject({ method: 'POST', url: `/internal/scenario-deleted/${MISSING}` })).statusCode).toBe(204);
    expect(await list(t)).toHaveLength(1);
  });

  it('returns 400 for a malformed id', async () => {
    const { app } = await buildTestApp();
    expect((await app.inject({ method: 'POST', url: '/internal/scenario-deleted/nope' })).statusCode).toBe(400);
  });
});
