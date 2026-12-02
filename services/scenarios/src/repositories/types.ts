// Persistence port for scenarios.
import type { Scenario, ScenarioInput, ScenarioSummary } from '../schemas.js';

/**
 * Persistence port for scenarios. Routes depend on this interface only, so unit
 * tests run against the in-memory implementation and production uses Postgres.
 */
export interface ScenarioRepository {
  /** Summaries (no grid payload), newest first. */
  list(): Promise<ScenarioSummary[]>;
  get(id: string): Promise<Scenario | null>;
  /** Cheap existence check (no grid payload) for the internal route. */
  exists(id: string): Promise<boolean>;
  create(input: ScenarioInput): Promise<Scenario>;
  /** Returns false when no scenario had that id. */
  delete(id: string): Promise<boolean>;
}
