/**
 * `GET /health`: aggregate of each service's `GET /health` (CONTRACTS.md section 4 and 5.1).
 * A service counts as `ok` only when it answers 200 with `db: "ok"` inside the timeout.
 */
import type { FastifyInstance, FastifyBaseLogger } from 'fastify';

export type ServiceState = 'ok' | 'down';

/** Response body of the gateway's `/health`. */
export interface HealthReport {
  status: 'ok';
  db: ServiceState;
  services: { scenarios: ServiceState; telemetry: ServiceState };
}

/** Probes one service; any failure (network, timeout, status, junk body, db down) is `down`. */
async function probe(name: string, baseUrl: string, timeoutMs: number, log: FastifyBaseLogger): Promise<ServiceState> {
  try {
    const res = await fetch(`${baseUrl}/health`, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) {
      log.warn({ service: name, status: res.status }, 'health check: service returned an error status');
      return 'down';
    }
    const body = (await res.json()) as { db?: unknown } | null;
    if (body?.db !== 'ok') {
      log.warn({ service: name, db: body?.db }, 'health check: service reports its database is not ok');
      return 'down';
    }
    return 'ok';
  } catch (err) {
    log.warn({ service: name, err }, 'health check: service unreachable, timed out or answered garbage');
    return 'down';
  }
}

/** Registers `GET /health`. Services are probed in parallel. */
export function registerHealth(
  app: FastifyInstance,
  opts: { scenariosUrl: string; telemetryUrl: string; timeoutMs: number },
): void {
  app.get('/health', {
    // Docker polls this every few seconds; keep it out of the info-level logs.
    logLevel: 'warn',
    handler: async (req): Promise<HealthReport> => {
      const [scenarios, telemetry] = await Promise.all([
        probe('scenarios', opts.scenariosUrl, opts.timeoutMs, req.log),
        probe('telemetry', opts.telemetryUrl, opts.timeoutMs, req.log),
      ]);
      return {
        status: 'ok',
        db: scenarios === 'ok' && telemetry === 'ok' ? 'ok' : 'down',
        services: { scenarios, telemetry },
      };
    },
  });
}
