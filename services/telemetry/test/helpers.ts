// Test helpers for the telemetry service: valid request bodies and an app over in-memory fakes.
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { UpstreamUnavailableError } from '@drone/shared';
import { buildApp, type AppDeps } from '../src/app.js';
import { InMemoryRunRepository } from '../src/repositories/memory.js';
import type { ScenariosClient } from '../src/scenariosClient.js';

/** Builds a valid run body. */
export function validRun(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    scenarioId: null,
    engineMode: 'C++ Wasm',
    planMode: 'dstar',
    status: 'reached',
    replans: 4,
    avgReplanMs: 0.25,
    maxReplanMs: 0.9,
    nodesExpanded: 1200,
    pathCost: 51.3,
    durationMs: 8000,
    ...overrides,
  };
}

/** A scenarios client backed by a set of ids; can be switched to "unreachable". Records the request ids it saw. */
export class FakeScenariosClient implements ScenariosClient {
  readonly known = new Set<string>();
  readonly calls: { id: string; requestId: string | undefined }[] = [];
  down = false;

  /** Registers and returns a new scenario id. */
  add(): string {
    const id = randomUUID();
    this.known.add(id);
    return id;
  }

  async exists(id: string, requestId?: string): Promise<boolean> {
    this.calls.push({ id, requestId });
    if (this.down) throw new UpstreamUnavailableError('Scenarios service');
    return this.known.has(id);
  }
}

export interface TestApp {
  app: FastifyInstance;
  runs: InMemoryRunRepository;
  scenarios: FakeScenariosClient;
}

/** Builds the app over an in-memory run store and a fake scenarios client, with logging off. */
export async function buildTestApp(overrides: Partial<AppDeps> = {}): Promise<TestApp> {
  const runs = new InMemoryRunRepository();
  const scenarios = new FakeScenariosClient();
  const app = await buildApp({
    runs,
    scenarios,
    checkDb: async () => true,
    logger: false,
    ...overrides,
  });
  return { app, runs, scenarios };
}
