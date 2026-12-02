/**
 * Environment parsing for the gateway (CONTRACTS.md 5.1): validated once at startup so a
 * misconfigured deployment fails fast with a readable message.
 */
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** An http(s) base URL; a trailing slash is dropped so paths can be appended safely. */
const baseUrl = (fallback: string) =>
  z
    .string()
    .min(1)
    .default(fallback)
    .refine((v) => /^https?:\/\/[^/\s]/.test(v) && URL.canParse(v), 'must be an http(s) URL')
    .transform((v) => v.replace(/\/+$/, ''));

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  SCENARIOS_URL: baseUrl('http://scenarios:4001'),
  TELEMETRY_URL: baseUrl('http://telemetry:4002'),
  CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
  LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(120),
  NODE_ENV: z.string().default('production'),
});

/** Validated runtime configuration. */
export interface Config {
  port: number;
  scenariosUrl: string;
  telemetryUrl: string;
  corsOrigin: string;
  logLevel: (typeof LOG_LEVELS)[number];
  /** POST requests allowed per client per 60 s. */
  rateLimitMax: number;
  nodeEnv: string;
}

/**
 * Parses and validates environment variables.
 *
 * @throws Error listing every invalid variable.
 */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const parsed = envSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${detail}`);
  }
  const e = parsed.data;
  return {
    port: e.PORT,
    scenariosUrl: e.SCENARIOS_URL,
    telemetryUrl: e.TELEMETRY_URL,
    corsOrigin: e.CORS_ORIGIN,
    logLevel: e.LOG_LEVEL,
    rateLimitMax: e.RATE_LIMIT_MAX,
    nodeEnv: e.NODE_ENV,
  };
}

/** Upstream URL as `protocol//host/path`: any user:password is dropped, an unparsable URL is never echoed. */
function stripCredentials(value: string): string {
  try {
    const u = new URL(value);
    return `${u.protocol}//${u.host}${u.pathname === '/' ? '' : u.pathname}`;
  } catch {
    return 'invalid-url';
  }
}

/** Returns a copy of the config that is safe to log (upstream URLs lose embedded credentials). */
export function describeConfig(config: Config): Record<string, unknown> {
  return {
    port: config.port,
    scenariosUrl: stripCredentials(config.scenariosUrl),
    telemetryUrl: stripCredentials(config.telemetryUrl),
    corsOrigin: config.corsOrigin,
    logLevel: config.logLevel,
    rateLimitMax: config.rateLimitMax,
    nodeEnv: config.nodeEnv,
  };
}
