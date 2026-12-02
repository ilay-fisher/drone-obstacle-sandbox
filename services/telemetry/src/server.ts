// Process entrypoint of the telemetry service: config, pool, migrations, HTTP server, graceful shutdown.
import { fileURLToPath } from 'node:url';
import { createLogger, describeConfig, installShutdown, migrateWithRetry } from '@drone/shared';
import pg from 'pg';
import { buildApp } from './app.js';
import { loadServiceConfig } from './config.js';
import { PgRunRepository } from './repositories/pg.js';
import { HttpScenariosClient } from './scenariosClient.js';

/** Works from both src/ (tsx) and dist/ (compiled): migrations/ is a sibling of each. */
const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

async function main(): Promise<void> {
  const config = loadServiceConfig(process.env);
  const log = createLogger(config);
  const pool = new pg.Pool({ connectionString: config.databaseUrl, max: 10 });
  const app = await buildApp({
    runs: new PgRunRepository(pool, log),
    scenarios: new HttpScenariosClient(config.scenariosUrl),
    checkDb: async () => (await pool.query('SELECT 1')).rowCount === 1,
    logger: log,
  });
  pool.on('error', (err) => app.log.error({ err }, 'idle database client error'));
  app.log.info({ config: describeConfig(config) }, 'starting telemetry service');

  const applied = await migrateWithRetry(pool, MIGRATIONS_DIR, app.log);
  app.log.info({ applied }, 'migrations complete');
  installShutdown(app, pool);
  await app.listen({ port: config.port, host: '0.0.0.0' });
}

main().catch((err: unknown) => {
  console.error('fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
