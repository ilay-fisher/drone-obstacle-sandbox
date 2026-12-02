// Integration tests for the telemetry service against a real Postgres.
// Skipped unless TELEMETRY_DATABASE_URL is set (a database dedicated to this service).
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { runMigrations } from '@drone/shared';
import { PgRunRepository } from '../../src/repositories/pg.js';
import { buildApp } from '../../src/app.js';
import { FakeScenariosClient, validRun } from '../helpers.js';

const url = process.env['TELEMETRY_DATABASE_URL'];
const migrationsDir = fileURLToPath(new URL('../../migrations', import.meta.url));

describe.skipIf(!url)('telemetry postgres integration', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  const scenarios = new FakeScenariosClient();

  const call = (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: path, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await runMigrations(pool, migrationsDir);
    app = await buildApp({
      runs: new PgRunRepository(pool),
      scenarios,
      checkDb: async () => (await pool.query('SELECT 1')).rowCount === 1,
      logger: false,
    });
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE runs');
    scenarios.known.clear();
    scenarios.calls.length = 0;
    scenarios.down = false;
  });

  it('applies migrations idempotently and records them', async () => {
    expect(await runMigrations(pool, migrationsDir)).toEqual([]);
    const { rows } = await pool.query('SELECT name FROM schema_migrations ORDER BY name');
    expect(rows[0].name).toMatch(/^001_.*\.sql$/);
  });

  it('has no scenarios table and no foreign key from runs (database per service)', async () => {
    const t = await pool.query(`SELECT to_regclass('public.scenarios') AS scenarios`);
    expect(t.rows[0].scenarios).toBeNull();
    const fk = await pool.query(`SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = 'runs'::regclass AND contype = 'f'`);
    expect(fk.rows[0].n).toBe(0);
  });

  it('keeps the runs indexes on (scenario_id, created_at desc) and (created_at desc)', async () => {
    const { rows } = await pool.query(`SELECT indexdef FROM pg_indexes WHERE tablename = 'runs'`);
    const defs = rows.map((r: { indexdef: string }) => r.indexdef).join('\n');
    expect(defs).toMatch(/scenario_id, created_at DESC/i);
    expect(defs).toMatch(/\(created_at DESC\)/i);
  });

  it('reports db ok on /health', async () => {
    expect((await call('GET', '/health')).json()).toEqual({ status: 'ok', db: 'ok' });
  });

  it('orders runs newest first, honours limit and scenario filter', async () => {
    const a = scenarios.add();
    for (let i = 0; i < 5; i++) {
      await call('POST', '/api/runs', validRun({ scenarioId: i < 3 ? a : null, replans: i }));
    }
    const all = (await call('GET', '/api/runs?limit=3')).json();
    expect(all.map((r: { replans: number }) => r.replans)).toEqual([4, 3, 2]);
    const filtered = (await call('GET', `/api/runs?scenarioId=${a}`)).json();
    expect(filtered.map((r: { replans: number }) => r.replans)).toEqual([2, 1, 0]);
  });

  it('returns 404 and stores nothing for a run that references an unknown scenario', async () => {
    const res = await call('POST', '/api/runs', validRun({ scenarioId: randomUUID() }));
    expect(res.statusCode).toBe(404);
    expect((await pool.query('SELECT count(*)::int AS n FROM runs')).rows[0].n).toBe(0);
  });

  it('returns 503 and stores nothing when the scenarios service is unreachable', async () => {
    scenarios.down = true;
    const res = await call('POST', '/api/runs', validRun({ scenarioId: randomUUID() }));
    expect(res.statusCode).toBe(503);
    expect((await pool.query('SELECT count(*)::int AS n FROM runs')).rows[0].n).toBe(0);
  });

  it('scenario-deleted nulls scenario_id for that scenario only, and is idempotent', async () => {
    const a = scenarios.add();
    const b = scenarios.add();
    await call('POST', '/api/runs', validRun({ scenarioId: a }));
    await call('POST', '/api/runs', validRun({ scenarioId: a }));
    await call('POST', '/api/runs', validRun({ scenarioId: b }));
    expect((await call('POST', `/internal/scenario-deleted/${a}`)).statusCode).toBe(204);
    expect((await call('POST', `/internal/scenario-deleted/${a}`)).statusCode).toBe(204);
    const rows = (await pool.query('SELECT scenario_id FROM runs')).rows as { scenario_id: string | null }[];
    expect(rows).toHaveLength(3);
    expect(rows.filter((r) => r.scenario_id === null)).toHaveLength(2);
    expect(rows.filter((r) => r.scenario_id === b)).toHaveLength(1);
  });

  it('computes avg and p95 with percentile_cont and groups by engine', async () => {
    for (let v = 1; v <= 10; v++) {
      await call('POST', '/api/runs', validRun({ avgReplanMs: v, engineMode: v <= 4 ? 'TS Fallback' : 'C++ Wasm' }));
    }
    const s = (await call('GET', '/api/stats')).json();
    expect(s.totalRuns).toBe(10);
    expect(s.avgReplanMs).toBeCloseTo(5.5, 9);
    expect(s.p95ReplanMs).toBeCloseTo(9.55, 9);
    expect(s.byEngine).toEqual([
      { mode: 'C++ Wasm', runs: 6, avgReplanMs: 7.5 },
      { mode: 'TS Fallback', runs: 4, avgReplanMs: 2.5 },
    ]);
  });

  it('returns zeros for stats on an empty table', async () => {
    expect((await call('GET', '/api/stats')).json()).toEqual({ totalRuns: 0, avgReplanMs: 0, p95ReplanMs: 0, byEngine: [] });
  });
});
