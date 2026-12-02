/** Process entrypoint: config, HTTP server, graceful shutdown. */
import pino from 'pino';
import { buildApp } from './app.js';
import { describeConfig, loadConfig } from './config.js';

async function main(): Promise<void> {
  const config = loadConfig(process.env);
  const pretty = config.nodeEnv === 'development';
  // JSON logs in production; pino-pretty is a dev-only dependency.
  const log = pino({ level: config.logLevel, ...(pretty ? { transport: { target: 'pino-pretty' } } : {}) });
  const app = await buildApp({
    scenariosUrl: config.scenariosUrl,
    telemetryUrl: config.telemetryUrl,
    corsOrigin: config.corsOrigin,
    rateLimit: { max: config.rateLimitMax, timeWindowMs: 60_000 },
    logger: log,
  });
  app.log.info({ config: describeConfig(config) }, 'starting');

  let shuttingDown = false;
  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    try {
      await app.close();
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await app.listen({ port: config.port, host: '0.0.0.0' });
}

main().catch((err: unknown) => {
  console.error('fatal startup error:', err instanceof Error ? err.message : err);
  process.exit(1);
});
