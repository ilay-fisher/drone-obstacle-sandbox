// Persistence port for run telemetry.
import type { Run, RunInput, RunsQuery, Stats } from '../schemas.js';

/**
 * Persistence port for run telemetry. Routes depend on this interface only, so unit tests run
 * against the in-memory implementation and production uses Postgres.
 */
export interface RunRepository {
  /** Stores the run as given: scenario existence is checked by the route, not here. */
  create(input: RunInput): Promise<Run>;
  /** Newest first; optionally restricted to one scenario. */
  list(query: RunsQuery): Promise<Run[]>;
  /** Aggregates of the per-run average replan latency. All zero when there are no runs. */
  stats(): Promise<Stats>;
  /** Sets `scenarioId` to null on every run of that scenario (idempotent). Returns how many runs changed. */
  detachScenario(scenarioId: string): Promise<number>;
}
