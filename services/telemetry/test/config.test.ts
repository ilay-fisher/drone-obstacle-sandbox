// Tests for the telemetry service configuration.
import { describe, expect, it } from 'vitest';
import { loadServiceConfig } from '../src/config.js';

describe('loadServiceConfig', () => {
  it('defaults to port 4002 and the compose scenarios url', () => {
    const c = loadServiceConfig({ DATABASE_URL: 'postgres://x' });
    expect(c).toMatchObject({ port: 4002, scenariosUrl: 'http://scenarios:4001' });
  });

  it('reads SCENARIOS_URL and rejects an invalid one', () => {
    expect(loadServiceConfig({ DATABASE_URL: 'x', SCENARIOS_URL: 'http://localhost:9' }).scenariosUrl).toBe('http://localhost:9');
    expect(() => loadServiceConfig({ DATABASE_URL: 'x', SCENARIOS_URL: 'nope' })).toThrow(/SCENARIOS_URL/);
  });
});
