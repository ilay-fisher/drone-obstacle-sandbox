// Builds the scenarios service app: the shared base app plus the scenario and internal routes.
import { buildBaseApp, type BaseApp } from '@drone/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { ScenarioRepository } from './repositories/types.js';
import { internalRoutes, scenarioRoutes } from './routes/scenarios.js';
import type { TelemetryNotifier } from './telemetryClient.js';

/** Everything the app needs from the outside world, injected so tests can swap it. */
export interface AppDeps {
  scenarios: ScenarioRepository;
  telemetry: TelemetryNotifier;
  /** Resolves true when the database answers; used only by /health. */
  checkDb: () => Promise<boolean>;
  /** A pino logger, or false to silence logs (tests). */
  logger?: FastifyBaseLogger | false;
}

/** Builds the Fastify instance without listening, so tests use `app.inject()`. */
export async function buildApp(deps: AppDeps): Promise<BaseApp> {
  const app = await buildBaseApp({
    title: 'Scenarios service',
    description: 'Scenario CRUD for the drone obstacle-avoidance sandbox',
    checkDb: deps.checkDb,
    logger: deps.logger,
  });
  await app.register(scenarioRoutes(deps.scenarios, deps.telemetry), { prefix: '/api' });
  await app.register(internalRoutes(deps.scenarios), { prefix: '/internal' });
  return app;
}
