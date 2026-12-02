// In-memory run store for unit tests.
import { randomUUID } from 'node:crypto';
import type { Run, RunInput, RunsQuery, Stats } from '../schemas.js';
import type { RunRepository } from './types.js';

/**
 * Linear-interpolation percentile over ascending values: the same definition as
 * SQL `percentile_cont(p)`, so unit tests and the Postgres tests agree.
 */
export function percentileCont(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const pos = p * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  return sorted[lo]! + (sorted[hi]! - sorted[lo]!) * (pos - lo);
}

/** Array-backed run store for unit tests. */
export class InMemoryRunRepository implements RunRepository {
  private readonly rows: Run[] = [];

  async create(input: RunInput): Promise<Run> {
    const run: Run = { ...input, id: randomUUID(), createdAt: new Date().toISOString() };
    this.rows.push(run);
    return run;
  }

  async list({ scenarioId, limit }: RunsQuery): Promise<Run[]> {
    return this.rows
      .filter((r) => scenarioId === undefined || r.scenarioId === scenarioId)
      .reverse()
      .slice(0, limit);
  }

  async stats(): Promise<Stats> {
    const all = this.rows.map((r) => r.avgReplanMs);
    const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);
    const modes = [...new Set(this.rows.map((r) => r.engineMode))].sort();
    return {
      totalRuns: all.length,
      avgReplanMs: mean(all),
      p95ReplanMs: percentileCont(all.toSorted((a, b) => a - b), 0.95),
      byEngine: modes.map((mode) => {
        const xs = this.rows.filter((r) => r.engineMode === mode).map((r) => r.avgReplanMs);
        return { mode, runs: xs.length, avgReplanMs: mean(xs) };
      }),
    };
  }

  async detachScenario(scenarioId: string): Promise<number> {
    let changed = 0;
    for (const r of this.rows) {
      if (r.scenarioId === scenarioId) {
        r.scenarioId = null;
        changed++;
      }
    }
    return changed;
  }
}
