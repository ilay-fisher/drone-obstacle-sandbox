// Tests for the HTTP telemetry notifier against a real local HTTP server: retries, backoff, header forwarding.
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpTelemetryNotifier, RETRY_DELAYS_MS } from '../src/telemetryClient.js';

const ID = '6f1c2a9e-0d5b-4c43-8d57-2f0e2a1b9c11';
let server: Server | undefined;

/** Starts a fake telemetry service whose responses follow `statuses` (last one repeats). */
async function fakeTelemetry(statuses: number[]) {
  const seen: { method: string | undefined; url: string | undefined; requestId: string | string[] | undefined }[] = [];
  server = createServer((req: IncomingMessage, res) => {
    seen.push({ method: req.method, url: req.url, requestId: req.headers['x-request-id'] });
    const status = statuses[Math.min(seen.length - 1, statuses.length - 1)]!;
    res.statusCode = status;
    res.end();
  });
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, seen };
}

afterEach(async () => {
  if (server) await new Promise((resolve) => server!.close(resolve));
  server = undefined;
});

describe('HttpTelemetryNotifier', () => {
  it('uses 200 ms then 600 ms backoff by default (CONTRACTS.md 5.3)', () => {
    expect(RETRY_DELAYS_MS).toEqual([200, 600]);
  });

  it('POSTs /internal/scenario-deleted/:id and forwards x-request-id', async () => {
    const { url, seen } = await fakeTelemetry([204]);
    await new HttpTelemetryNotifier(url).scenarioDeleted(ID, 'req-1');
    expect(seen).toEqual([{ method: 'POST', url: `/internal/scenario-deleted/${ID}`, requestId: 'req-1' }]);
  });

  it('retries twice after failures and succeeds on the third attempt', async () => {
    const { url, seen } = await fakeTelemetry([500, 503, 204]);
    await new HttpTelemetryNotifier(url, { retryDelaysMs: [1, 1] }).scenarioDeleted(ID, 'req-2');
    expect(seen).toHaveLength(3);
  });

  it('gives up after the initial attempt plus 2 retries and rejects', async () => {
    const { url, seen } = await fakeTelemetry([500]);
    await expect(new HttpTelemetryNotifier(url, { retryDelaysMs: [1, 1] }).scenarioDeleted(ID, 'req-3')).rejects.toThrow(/500/);
    expect(seen).toHaveLength(3);
  });

  it('waits between attempts with the configured delays', async () => {
    const { url } = await fakeTelemetry([500]);
    const started = Date.now();
    await expect(new HttpTelemetryNotifier(url, { retryDelaysMs: [60, 120] }).scenarioDeleted(ID)).rejects.toThrow();
    expect(Date.now() - started).toBeGreaterThanOrEqual(170);
  });

  it('rejects when nothing is listening (connection refused), after retrying', async () => {
    const { url } = await fakeTelemetry([204]);
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
    await expect(new HttpTelemetryNotifier(url, { retryDelaysMs: [1, 1] }).scenarioDeleted(ID)).rejects.toThrow();
  });
});
