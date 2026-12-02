// Tests for the shared config helpers: base config defaults/overrides and credential redaction.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { describeConfig, loadConfig, parseEnv } from '../src/index.js';

describe('loadConfig', () => {
  it('applies the per-service default port and other defaults', () => {
    const c = loadConfig({ DATABASE_URL: 'postgres://u:p@h:5432/db' }, 4001);
    expect(c).toMatchObject({ port: 4001, logLevel: 'info', nodeEnv: 'production' });
  });

  it('parses overrides', () => {
    const c = loadConfig({ DATABASE_URL: 'postgres://x', PORT: '4000', LOG_LEVEL: 'debug' }, 4001);
    expect(c).toMatchObject({ port: 4000, logLevel: 'debug' });
  });

  it('requires DATABASE_URL', () => {
    expect(() => loadConfig({}, 4001)).toThrow(/DATABASE_URL/);
  });

  it('rejects an invalid port or log level', () => {
    expect(() => loadConfig({ DATABASE_URL: 'x', PORT: 'abc' }, 4001)).toThrow(/PORT/);
    expect(() => loadConfig({ DATABASE_URL: 'x', LOG_LEVEL: 'loud' }, 4001)).toThrow(/LOG_LEVEL/);
  });

  it('hides credentials in the loggable view', () => {
    const c = loadConfig({ DATABASE_URL: 'postgres://user:secret@db:5432/app' }, 4001);
    const text = JSON.stringify(describeConfig(c));
    expect(text).not.toContain('secret');
    expect(text).toContain('db:5432');
  });

  it('keeps extra fields in the loggable view and masks an unparsable database url', () => {
    const config = {
      port: 1,
      databaseUrl: 'not a url with password',
      logLevel: 'info' as const,
      nodeEnv: 'x',
      telemetryUrl: 'http://t:4002',
    };
    const view = describeConfig(config);
    expect(view).toMatchObject({ telemetryUrl: 'http://t:4002', database: 'invalid-url' });
    expect(JSON.stringify(view)).not.toContain('password');
  });
});

describe('parseEnv', () => {
  const schema = z.object({ UPSTREAM_URL: z.url().default('http://up:1') });

  it('returns defaults and parsed values', () => {
    expect(parseEnv(schema, {}).UPSTREAM_URL).toBe('http://up:1');
    expect(parseEnv(schema, { UPSTREAM_URL: 'http://other:2' }).UPSTREAM_URL).toBe('http://other:2');
  });

  it('throws a readable error naming the variable', () => {
    expect(() => parseEnv(schema, { UPSTREAM_URL: 'nope' })).toThrow(/Invalid configuration: UPSTREAM_URL/);
  });
});
