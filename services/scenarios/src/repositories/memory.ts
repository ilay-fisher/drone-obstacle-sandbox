// In-memory scenario store for unit tests.
import { randomUUID } from 'node:crypto';
import type { Scenario, ScenarioInput, ScenarioSummary } from '../schemas.js';
import type { ScenarioRepository } from './types.js';

/** Map-backed scenario store for unit tests. Insertion order doubles as creation order. */
export class InMemoryScenarioRepository implements ScenarioRepository {
  private readonly rows = new Map<string, Scenario>();

  async list(): Promise<ScenarioSummary[]> {
    return [...this.rows.values()]
      .reverse()
      .map(({ id, name, width, height, createdAt }) => ({ id, name, width, height, createdAt }));
  }

  async get(id: string): Promise<Scenario | null> {
    return this.rows.get(id) ?? null;
  }

  async exists(id: string): Promise<boolean> {
    return this.rows.has(id);
  }

  async create(input: ScenarioInput): Promise<Scenario> {
    const scenario: Scenario = { ...structuredClone(input), id: randomUUID(), createdAt: new Date().toISOString() };
    this.rows.set(scenario.id, scenario);
    return scenario;
  }

  async delete(id: string): Promise<boolean> {
    return this.rows.delete(id);
  }
}
