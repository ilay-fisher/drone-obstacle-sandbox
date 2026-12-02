// Environment configuration of the scenarios service (PORT default 4001, TELEMETRY_URL).
import { loadConfig, parseEnv, type BaseConfig } from '@drone/shared';
import { z } from 'zod';

/** Scenarios service configuration. */
export interface ServiceConfig extends BaseConfig {
  /** Base URL of the telemetry service, e.g. http://telemetry:4002. */
  telemetryUrl: string;
}

/**
 * Validates the environment once at startup.
 *
 * @throws Error listing every invalid variable.
 */
export function loadServiceConfig(env: NodeJS.ProcessEnv): ServiceConfig {
  const base = loadConfig(env, 4001);
  const { TELEMETRY_URL } = parseEnv(z.object({ TELEMETRY_URL: z.url().default('http://telemetry:4002') }), env);
  return { ...base, telemetryUrl: TELEMETRY_URL };
}
