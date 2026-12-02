// Client for the scenarios service's internal API (docs/CONTRACTS.md 5.2 and 5.3).
import { UpstreamUnavailableError } from '@drone/shared';

/** Port used by the runs route, so tests can swap the HTTP client for a fake. */
export interface ScenariosClient {
  /**
   * Asks the scenarios service whether a scenario exists.
   *
   * @param requestId forwarded as `x-request-id` so one request can be traced across services.
   * @returns false when the scenarios service answers 404.
   * @throws UpstreamUnavailableError (503) when it is unreachable, times out or answers unexpectedly.
   */
  exists(scenarioId: string, requestId?: string): Promise<boolean>;
}

/** Options of {@link HttpScenariosClient}; the defaults are the production values. */
export interface HttpScenariosClientOptions {
  /** Request timeout (CONTRACTS.md 5.3: 2 s). */
  timeoutMs?: number;
  fetch?: typeof fetch;
}

/** Calls `GET {baseUrl}/internal/scenarios/:id`. */
export class HttpScenariosClient implements ScenariosClient {
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly baseUrl: string,
    options: HttpScenariosClientOptions = {},
  ) {
    this.timeoutMs = options.timeoutMs ?? 2000;
    this.fetchImpl = options.fetch ?? fetch;
  }

  async exists(scenarioId: string, requestId?: string): Promise<boolean> {
    const url = new URL(`/internal/scenarios/${scenarioId}`, this.baseUrl);
    const headers: Record<string, string> = requestId ? { 'x-request-id': requestId } : {};
    let res: Response;
    try {
      res = await this.fetchImpl(url, { headers, signal: AbortSignal.timeout(this.timeoutMs) });
    } catch {
      throw new UpstreamUnavailableError('Scenarios service');
    }
    // Drain the body so the connection is released.
    await res.arrayBuffer().catch(() => undefined);
    if (res.status === 404) return false;
    if (res.ok) return true;
    throw new UpstreamUnavailableError('Scenarios service');
  }
}
