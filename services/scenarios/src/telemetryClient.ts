// Client for the telemetry service's internal API (docs/CONTRACTS.md 5.2 and 5.3).
import { setTimeout as sleep } from 'node:timers/promises';

/** Backoff before retry 1 and retry 2: the initial attempt plus up to 2 retries (CONTRACTS.md 5.3). */
export const RETRY_DELAYS_MS: readonly number[] = [200, 600];

/** Port used by the delete route, so tests can swap the HTTP client for a fake. */
export interface TelemetryNotifier {
  /**
   * Tells telemetry that a scenario was deleted so it nulls `scenarioId` on that scenario's runs.
   * Resolves once telemetry acknowledged; rejects after the last retry failed.
   *
   * @param requestId forwarded as `x-request-id` so one request can be traced across services.
   */
  scenarioDeleted(scenarioId: string, requestId?: string): Promise<void>;
}

/** Options of {@link HttpTelemetryNotifier}; the defaults are the production values. */
export interface HttpNotifierOptions {
  retryDelaysMs?: readonly number[];
  /** Per-attempt timeout. */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Calls `POST {baseUrl}/internal/scenario-deleted/:id` with retries and backoff. */
export class HttpTelemetryNotifier implements TelemetryNotifier {
  private readonly retryDelaysMs: readonly number[];
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly baseUrl: string,
    options: HttpNotifierOptions = {},
  ) {
    this.retryDelaysMs = options.retryDelaysMs ?? RETRY_DELAYS_MS;
    this.timeoutMs = options.timeoutMs ?? 1000;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async scenarioDeleted(scenarioId: string, requestId?: string): Promise<void> {
    const url = new URL(`/internal/scenario-deleted/${scenarioId}`, this.baseUrl);
    const headers: Record<string, string> = requestId ? { 'x-request-id': requestId } : {};
    let lastError: unknown;
    for (let attempt = 0; attempt <= this.retryDelaysMs.length; attempt++) {
      if (attempt > 0) await sleep(this.retryDelaysMs[attempt - 1]!);
      try {
        const res = await this.fetchImpl(url, { method: 'POST', headers, signal: AbortSignal.timeout(this.timeoutMs) });
        if (res.ok) return;
        lastError = new Error(`telemetry answered ${res.status}`);
      } catch (err) {
        lastError = err;
      }
    }
    const reason = lastError instanceof Error ? lastError.message : String(lastError);
    throw new Error(`telemetry notification failed after ${this.retryDelaysMs.length + 1} attempts: ${reason}`, { cause: lastError });
  }
}
