import { describe, expect, it } from 'vitest';
import { describeConfig, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('applies the documented defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      port: 3001,
      scenariosUrl: 'http://scenarios:4001',
      telemetryUrl: 'http://telemetry:4002',
      corsOrigin: 'http://localhost:5173',
      logLevel: 'info',
      rateLimitMax: 120,
    });
  });

  it('reads overrides and strips trailing slashes from upstream URLs', () => {
    const c = loadConfig({
      PORT: '4000',
      SCENARIOS_URL: 'http://localhost:9/',
      TELEMETRY_URL: 'http://localhost:8',
      RATE_LIMIT_MAX: '5',
      LOG_LEVEL: 'warn',
      CORS_ORIGIN: 'https://example.test',
    });
    expect(c).toMatchObject({
      port: 4000,
      scenariosUrl: 'http://localhost:9',
      telemetryUrl: 'http://localhost:8',
      rateLimitMax: 5,
      logLevel: 'warn',
      corsOrigin: 'https://example.test',
    });
  });

  it('rejects invalid values listing every problem', () => {
    expect(() => loadConfig({ PORT: '0', SCENARIOS_URL: 'not a url', RATE_LIMIT_MAX: '-1', LOG_LEVEL: 'loud' })).toThrow(
      /PORT.*SCENARIOS_URL.*LOG_LEVEL.*RATE_LIMIT_MAX/s,
    );
  });
});

describe('describeConfig', () => {
  it('never echoes credentials embedded in upstream URLs', () => {
    const c = loadConfig({ SCENARIOS_URL: 'http://user:hunter2@scenarios:4001', TELEMETRY_URL: 'http://t:4002' });
    const text = JSON.stringify(describeConfig(c));
    expect(text).not.toContain('hunter2');
    expect(text).not.toContain('user');
    expect(text).toContain('scenarios:4001');
  });
});
