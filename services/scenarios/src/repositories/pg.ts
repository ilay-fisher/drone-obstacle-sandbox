// Postgres-backed scenario store (the scenarios service's own database).
import type pg from 'pg';
import { decodeBase64 } from '../schemas.js';
import type { Scenario, ScenarioInput, ScenarioSummary } from '../schemas.js';
import type { ScenarioRepository } from './types.js';

/** Minimal logger surface so repositories stay independent of Fastify. */
export interface DbLogger {
  error(obj: object, msg: string): void;
}

interface ScenarioRow {
  id: string;
  name: string;
  width: number;
  height: number;
  cells: Buffer;
  start_x: number;
  start_y: number;
  goal_x: number;
  goal_y: number;
  patrols: Scenario['patrols'];
  created_at: Date;
}

const SCENARIO_COLUMNS = 'id, name, width, height, cells, start_x, start_y, goal_x, goal_y, patrols, created_at';

function toScenario(r: ScenarioRow): Scenario {
  return {
    id: r.id,
    name: r.name,
    width: r.width,
    height: r.height,
    cells: r.cells.toString('base64'),
    start: { x: r.start_x, y: r.start_y },
    goal: { x: r.goal_x, y: r.goal_y },
    patrols: r.patrols,
    createdAt: r.created_at.toISOString(),
  };
}

/** Postgres-backed scenario store. Grid bytes are stored as BYTEA, not base64 text. */
export class PgScenarioRepository implements ScenarioRepository {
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

  async list(): Promise<ScenarioSummary[]> {
    const { rows } = await this.query<Pick<ScenarioRow, 'id' | 'name' | 'width' | 'height' | 'created_at'>>(
      'scenarios.list',
      'SELECT id, name, width, height, created_at FROM scenarios ORDER BY created_at DESC, id DESC',
    );
    return rows.map((r) => ({ id: r.id, name: r.name, width: r.width, height: r.height, createdAt: r.created_at.toISOString() }));
  }

  async get(id: string): Promise<Scenario | null> {
    const { rows } = await this.query<ScenarioRow>('scenarios.get', `SELECT ${SCENARIO_COLUMNS} FROM scenarios WHERE id = $1`, [id]);
    return rows[0] ? toScenario(rows[0]) : null;
  }

  async exists(id: string): Promise<boolean> {
    const { rows } = await this.query<{ found: boolean }>('scenarios.exists', 'SELECT EXISTS (SELECT 1 FROM scenarios WHERE id = $1) AS found', [id]);
    return rows[0]?.found ?? false;
  }

  async create(s: ScenarioInput): Promise<Scenario> {
    const cells = decodeBase64(s.cells);
    if (!cells) throw new Error('cells must be validated before reaching the repository');
    const { rows } = await this.query<ScenarioRow>(
      'scenarios.create',
      `INSERT INTO scenarios (name, width, height, cells, start_x, start_y, goal_x, goal_y, patrols)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING ${SCENARIO_COLUMNS}`,
      [s.name, s.width, s.height, cells, s.start.x, s.start.y, s.goal.x, s.goal.y, JSON.stringify(s.patrols)],
    );
    return toScenario(rows[0]!);
  }

  async delete(id: string): Promise<boolean> {
    const res = await this.query('scenarios.delete', 'DELETE FROM scenarios WHERE id = $1', [id]);
    return (res.rowCount ?? 0) > 0;
  }
}
