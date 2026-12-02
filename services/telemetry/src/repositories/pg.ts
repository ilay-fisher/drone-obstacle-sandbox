// Postgres-backed run store (the telemetry service's own database).
import type pg from 'pg';
import type { Run, RunInput, RunsQuery, Stats } from '../schemas.js';
import type { RunRepository } from './types.js';

/** Minimal logger surface so repositories stay independent of Fastify. */
export interface DbLogger {
  error(obj: object, msg: string): void;
}

interface RunRow {
  id: string;
  scenario_id: string | null;
  engine_mode: Run['engineMode'];
  plan_mode: Run['planMode'];
  status: Run['status'];
  replans: number;
  avg_replan_ms: number;
  max_replan_ms: number;
  nodes_expanded: number;
  path_cost: number;
  duration_ms: number;
  created_at: Date;
}

const RUN_COLUMNS =
  'id, scenario_id, engine_mode, plan_mode, status, replans, avg_replan_ms, max_replan_ms, nodes_expanded, path_cost, duration_ms, created_at';

function toRun(r: RunRow): Run {
  return {
    id: r.id,
    scenarioId: r.scenario_id,
    engineMode: r.engine_mode,
    planMode: r.plan_mode,
    status: r.status,
    replans: r.replans,
    avgReplanMs: r.avg_replan_ms,
    maxReplanMs: r.max_replan_ms,
    nodesExpanded: r.nodes_expanded,
    pathCost: r.path_cost,
    durationMs: r.duration_ms,
    createdAt: r.created_at.toISOString(),
  };
}

/** Postgres-backed run store; statistics are computed in SQL, not in Node. */
export class PgRunRepository implements RunRepository {
  constructor(
    private readonly pool: pg.Pool,
    private readonly log?: DbLogger,
  ) {}

  /** Runs a query; logs failures with the operation name and Postgres error code, then rethrows. */
  private async query<R extends pg.QueryResultRow>(op: string, text: string, params: unknown[] = []): Promise<pg.QueryResult<R>> {
    try {
      return await this.pool.query<R>(text, params);
    } catch (err) {
      this.log?.error({ err, op, pgCode: (err as { code?: string }).code }, 'database query failed');
      throw err;
    }
  }

  async create(r: RunInput): Promise<Run> {
    const { rows } = await this.query<RunRow>(
      'runs.create',
      `INSERT INTO runs (scenario_id, engine_mode, plan_mode, status, replans, avg_replan_ms, max_replan_ms, nodes_expanded, path_cost, duration_ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING ${RUN_COLUMNS}`,
      [r.scenarioId, r.engineMode, r.planMode, r.status, r.replans, r.avgReplanMs, r.maxReplanMs, r.nodesExpanded, r.pathCost, r.durationMs],
    );
    return toRun(rows[0]!);
  }

  async list({ scenarioId, limit }: RunsQuery): Promise<Run[]> {
    const where = scenarioId ? 'WHERE scenario_id = $2' : '';
    const params = scenarioId ? [limit, scenarioId] : [limit];
    const { rows } = await this.query<RunRow>(
      'runs.list',
      `SELECT ${RUN_COLUMNS} FROM runs ${where} ORDER BY created_at DESC, id DESC LIMIT $1`,
      params,
    );
    return rows.map(toRun);
  }

  async stats(): Promise<Stats> {
    // One statement keeps the totals and the per-engine breakdown on the same snapshot.
    const { rows } = await this.query<{ total: number; avg: number; p95: number; by_engine: Stats['byEngine'] }>(
      'runs.stats',
      `SELECT count(*)::int AS total,
              coalesce(avg(avg_replan_ms), 0) AS avg,
              coalesce(percentile_cont(0.95) WITHIN GROUP (ORDER BY avg_replan_ms), 0) AS p95,
              (SELECT coalesce(json_agg(e ORDER BY e.mode), '[]'::json)
                 FROM (SELECT engine_mode AS mode, count(*)::int AS runs, avg(avg_replan_ms) AS "avgReplanMs"
                         FROM runs GROUP BY engine_mode) e) AS by_engine
         FROM runs`,
    );
    const r = rows[0]!;
    return { totalRuns: r.total, avgReplanMs: r.avg, p95ReplanMs: r.p95, byEngine: r.by_engine };
  }

  async detachScenario(scenarioId: string): Promise<number> {
    const res = await this.query('runs.detachScenario', 'UPDATE runs SET scenario_id = NULL WHERE scenario_id = $1', [scenarioId]);
    return res.rowCount ?? 0;
  }
}
