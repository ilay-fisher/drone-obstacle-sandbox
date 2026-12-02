// Test helpers for the scenarios service: valid request bodies and an app over in-memory fakes.
import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../src/app.js';
import { InMemoryScenarioRepository } from '../src/repositories/memory.js';
import type { TelemetryNotifier } from '../src/telemetryClient.js';

/** Builds a valid scenario body (default 10x8 grid, one wall, one patrol). */
export function validScenario(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const width = 10;
  const height = 8;
  const cells = new Uint8Array(width * height);
  cells[13] = 1;
  cells[14] = 2;
  return {
    name: 'City block',
    width,
    height,
    cells: Buffer.from(cells).toString('base64'),
    start: { x: 0, y: 0 },
    goal: { x: 9, y: 7 },
    patrols: [{ x: 3, y: 3, dx: 1, dy: 0 }],
    ...overrides,
  };
}

/** Base64 of `n` zero bytes. */
export function zeroCells(n: number): string {
  return Buffer.from(new Uint8Array(n)).toString('base64');
}

/** A notifier that records its calls and can be told to fail. */
export class FakeNotifier implements TelemetryNotifier {
  readonly calls: { scenarioId: string; requestId: string | undefined }[] = [];
  failWith: Error | null = null;

  async scenarioDeleted(scenarioId: string, requestId?: string): Promise<void> {
    this.calls.push({ scenarioId, requestId });
    if (this.failWith) throw this.failWith;
  }
}

export interface TestApp {
  app: FastifyInstance;
  scenarios: InMemoryScenarioRepository;
  notifier: FakeNotifier;
}

/** Builds the app over in-memory repositories and a fake telemetry notifier, with logging off. */
export async function buildTestApp(overrides: Partial<AppDeps> = {}): Promise<TestApp> {
  const scenarios = new InMemoryScenarioRepository();
  const notifier = new FakeNotifier();
  const app = await buildApp({
    scenarios,
    telemetry: notifier,
    checkDb: async () => true,
    logger: false,
    ...overrides,
  });
  return { app, scenarios, notifier };
}
