// Integration tests for the scenarios service against a real Postgres.
// Skipped unless SCENARIOS_DATABASE_URL is set (a database dedicated to this service).
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import pg from 'pg';
import type { FastifyInstance } from 'fastify';
import { runMigrations } from '@drone/shared';
import { PgScenarioRepository } from '../../src/repositories/pg.js';
import { buildApp } from '../../src/app.js';
import { FakeNotifier, validScenario } from '../helpers.js';

const url = process.env['SCENARIOS_DATABASE_URL'];
const migrationsDir = fileURLToPath(new URL('../../migrations', import.meta.url));

describe.skipIf(!url)('scenarios postgres integration', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  const notifier = new FakeNotifier();

  const call = (method: 'GET' | 'POST' | 'DELETE', path: string, payload?: object) =>
    app.inject({ method, url: path, ...(payload ? { payload } : {}) });

  beforeAll(async () => {
    pool = new pg.Pool({ connectionString: url });
    await runMigrations(pool, migrationsDir);
    app = await buildApp({
      scenarios: new PgScenarioRepository(pool),
      telemetry: notifier,
      checkDb: async () => (await pool.query('SELECT 1')).rowCount === 1,
      logger: false,
    });
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  beforeEach(async () => {
    await pool.query('TRUNCATE scenarios');
    notifier.calls.length = 0;
  });

  it('applies migrations idempotently and records them', async () => {
    expect(await runMigrations(pool, migrationsDir)).toEqual([]);
    const { rows } = await pool.query('SELECT name FROM schema_migrations ORDER BY name');
    expect(rows.length).toBeGreaterThan(0);
    expect(rows[0].name).toMatch(/^001_.*\.sql$/);
  });

  it('owns only the scenarios table (no runs table in this database)', async () => {
    const { rows } = await pool.query(`SELECT to_regclass('public.runs') AS runs, to_regclass('public.scenarios') AS scenarios`);
    expect(rows[0].runs).toBeNull();
    expect(rows[0].scenarios).not.toBeNull();
  });

  it('reports db ok on /health', async () => {
    expect((await call('GET', '/health')).json()).toEqual({ status: 'ok', db: 'ok' });
  });

  it('round-trips a scenario with BYTEA cells byte for byte', async () => {
    const cells = new Uint8Array(10 * 8);
    for (let i = 0; i < cells.length; i++) cells[i] = i % 3;
    const body = validScenario({ cells: Buffer.from(cells).toString('base64') });
    const created = await call('POST', '/api/scenarios', body);
    expect(created.statusCode).toBe(201);
    const id = created.json().id;
    expect((await call('GET', `/api/scenarios/${id}`)).json()).toMatchObject(body);
    const raw = await pool.query('SELECT cells FROM scenarios WHERE id = $1', [id]);
    expect(Buffer.compare(raw.rows[0].cells, Buffer.from(cells))).toBe(0);
  });

  it('lists summaries, deletes, notifies telemetry and returns 404 afterwards', async () => {
    const id = (await call('POST', '/api/scenarios', validScenario())).json().id;
    const list = (await call('GET', '/api/scenarios')).json();
    expect(list).toHaveLength(1);
    expect(list[0]).not.toHaveProperty('cells');
    expect((await call('DELETE', `/api/scenarios/${id}`)).statusCode).toBe(204);
    expect(notifier.calls.map((c) => c.scenarioId)).toEqual([id]);
    expect((await call('DELETE', `/api/scenarios/${id}`)).statusCode).toBe(404);
    expect((await call('GET', `/api/scenarios/${id}`)).statusCode).toBe(404);
  });

  it('answers the internal exists route from the database', async () => {
    const id = (await call('POST', '/api/scenarios', validScenario())).json().id;
    expect((await call('GET', `/internal/scenarios/${id}`)).json()).toEqual({ id, exists: true });
    await call('DELETE', `/api/scenarios/${id}`);
    expect((await call('GET', `/internal/scenarios/${id}`)).statusCode).toBe(404);
  });
});
