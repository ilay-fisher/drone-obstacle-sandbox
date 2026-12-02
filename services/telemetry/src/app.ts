// Builds the telemetry service app: the shared base app plus the run, stats and internal routes.
import { buildBaseApp, type BaseApp } from '@drone/shared';
import type { FastifyBaseLogger } from 'fastify';
import type { RunRepository } from './repositories/types.js';
import { internalRoutes, runRoutes } from './routes/runs.js';
import type { ScenariosClient } from './scenariosClient.js';

/** Everything the app needs from the outside world, injected so tests can swap it. */
export interface AppDeps {
  runs: RunRepository;
  scenarios: ScenariosClient;
  /** Resolves true when the database answers; used only by /health. */
  checkDb: () => Promise<boolean>;
  /** A pino logger, or false to silence logs (tests). */
  logger?: FastifyBaseLogger | false;
}

/** Builds the Fastify instance without listening, so tests use `app.inject()`. */
export async function buildApp(deps: AppDeps): Promise<BaseApp> {
  const app = await buildBaseApp({
    title: 'Telemetry service',
    description: 'Run telemetry and statistics for the drone obstacle-avoidance sandbox',
    checkDb: deps.checkDb,
    logger: deps.logger,
  });
  await app.register(runRoutes(deps.runs, deps.scenarios), { prefix: '/api' });
  await app.register(internalRoutes(deps.runs), { prefix: '/internal' });
  return app;
}
