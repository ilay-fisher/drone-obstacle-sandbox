// Environment parsing shared by every service: the base variables plus a generic fail-fast parser.
import { z } from 'zod';

const LOG_LEVELS = ['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'] as const;

/** Runtime configuration every service has. Services extend it with their own fields. */
export interface BaseConfig {
  port: number;
  databaseUrl: string;
  logLevel: (typeof LOG_LEVELS)[number];
  nodeEnv: string;
}

/**
 * Parses `env` against a zod object schema and throws one error naming every invalid variable,
 * so a misconfigured deployment fails fast at startup instead of at the first request.
 *
 * @throws Error `Invalid configuration: VAR: reason; ...`
 */
export function parseEnv<S extends z.ZodType>(schema: S, env: NodeJS.ProcessEnv): z.infer<S> {
  const parsed = schema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid configuration: ${detail}`);
  }
  return parsed.data;
}

/**
 * Reads PORT, DATABASE_URL, LOG_LEVEL and NODE_ENV.
 *
 * @param defaultPort the service's port when PORT is unset (4001 scenarios, 4002 telemetry).
 */
export function loadConfig(env: NodeJS.ProcessEnv, defaultPort: number): BaseConfig {
  const e = parseEnv(
    z.object({
      PORT: z.coerce.number().int().min(1).max(65535).default(defaultPort),
      DATABASE_URL: z.string().min(1),
      LOG_LEVEL: z.enum(LOG_LEVELS).default('info'),
      NODE_ENV: z.string().default('production'),
    }),
    env,
  );
  return { port: e.PORT, databaseUrl: e.DATABASE_URL, logLevel: e.LOG_LEVEL, nodeEnv: e.NODE_ENV };
}

/**
 * Returns a copy of the config that is safe to log: `databaseUrl` is replaced by `database`
 * (host and name, no credentials); every other field is kept as is.
 */
export function describeConfig(config: BaseConfig): Record<string, unknown> {
  const { databaseUrl, ...rest } = config;
  let database = 'invalid-url';
  try {
    const u = new URL(databaseUrl);
    database = `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    // Keep the placeholder: never echo an unparsable URL, it may contain a password.
  }
  return { ...rest, database };
}
