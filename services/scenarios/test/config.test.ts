// Tests for the scenarios service configuration.
import { describe, expect, it } from 'vitest';
import { loadServiceConfig } from '../src/config.js';

describe('loadServiceConfig', () => {
  it('defaults to port 4001 and the compose telemetry url', () => {
    const c = loadServiceConfig({ DATABASE_URL: 'postgres://x' });
    expect(c).toMatchObject({ port: 4001, telemetryUrl: 'http://telemetry:4002' });
  });

  it('reads TELEMETRY_URL and rejects an invalid one', () => {
    expect(loadServiceConfig({ DATABASE_URL: 'x', TELEMETRY_URL: 'http://localhost:9' }).telemetryUrl).toBe('http://localhost:9');
    expect(() => loadServiceConfig({ DATABASE_URL: 'x', TELEMETRY_URL: 'nope' })).toThrow(/TELEMETRY_URL/);
  });
});
