// Process-level helpers shared by the service entrypoints: logger, migration retry, graceful shutdown.
import { setTimeout as sleep } from 'node:timers/promises';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import pino from 'pino';
import type { BaseConfig } from './config.js';
import { runMigrations } from './migrate.js';

/** JSON logs in production; pino-pretty (a dev-only dependency) when NODE_ENV=development. */
export function createLogger(config: Pick<BaseConfig, 'logLevel' | 'nodeEnv'>): pino.Logger {
  const pretty = config.nodeEnv === 'development';
  return pino({ level: config.logLevel, ...(pretty ? { transport: { target: 'pino-pretty' } } : {}) });
}

/**
 * Runs migrations, retrying while Postgres is still starting (compose `depends_on` already
 * helps, this covers other setups).
 *
 * @returns names of the migration files applied.
 */
export async function migrateWithRetry(pool: pg.Pool, dir: string, log: { warn(o: object, m: string): void }): Promise<string[]> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await runMigrations(pool, dir);
    } catch (err) {
      if (attempt >= 10) throw err;
      log.warn({ err, attempt }, 'database not ready, retrying');
      await sleep(1000);
    }
  }
}

/** Closes the HTTP server and the pool on SIGTERM/SIGINT, then exits. */
export function installShutdown(app: FastifyInstance, pool: pg.Pool): void {
  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      await pool.end();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}
