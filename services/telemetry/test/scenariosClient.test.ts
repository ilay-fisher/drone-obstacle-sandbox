// Tests for the HTTP scenarios client against a real local HTTP server: 200/404/5xx/timeout/refused.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { HttpScenariosClient } from '../src/scenariosClient.js';

const ID = '6f1c2a9e-0d5b-4c43-8d57-2f0e2a1b9c11';
let server: Server | undefined;

type Handler = Parameters<typeof createServer>[1];

async function fakeScenarios(handler: NonNullable<Handler>) {
  server = createServer(handler);
  await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server!.close(resolve));
  }
  server = undefined;
});

describe('HttpScenariosClient.exists', () => {
  it('returns true on 200 and calls /internal/scenarios/:id with the forwarded request id', async () => {
    const seen: { url?: string; requestId?: string | string[] }[] = [];
    const url = await fakeScenarios((req, res) => {
      seen.push({ url: req.url, requestId: req.headers['x-request-id'] });
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ id: ID, exists: true }));
    });
    expect(await new HttpScenariosClient(url).exists(ID, 'req-9')).toBe(true);
    expect(seen).toEqual([{ url: `/internal/scenarios/${ID}`, requestId: 'req-9' }]);
  });

  it('returns false on 404', async () => {
    const url = await fakeScenarios((_req, res) => {
      res.statusCode = 404;
      res.end('{"error":{"code":"not_found","message":"Scenario not found"}}');
    });
    expect(await new HttpScenariosClient(url).exists(ID)).toBe(false);
  });

  it('throws upstream_unavailable (503) on an unexpected status such as 500', async () => {
    const url = await fakeScenarios((_req, res) => {
      res.statusCode = 500;
      res.end();
    });
    await expect(new HttpScenariosClient(url).exists(ID)).rejects.toMatchObject({ statusCode: 503, code: 'upstream_unavailable' });
  });

  it('throws upstream_unavailable when the server does not answer within the timeout', async () => {
    const url = await fakeScenarios(() => {
      /* never respond */
    });
    const started = Date.now();
    await expect(new HttpScenariosClient(url, { timeoutMs: 100 }).exists(ID)).rejects.toMatchObject({ statusCode: 503, code: 'upstream_unavailable' });
    expect(Date.now() - started).toBeLessThan(1500);
  });

  it('throws upstream_unavailable on connection refused', async () => {
    const url = await fakeScenarios((_req, res) => res.end());
    await new Promise((resolve) => server!.close(resolve));
    server = undefined;
    await expect(new HttpScenariosClient(url).exists(ID)).rejects.toMatchObject({ statusCode: 503, code: 'upstream_unavailable' });
  });
});
