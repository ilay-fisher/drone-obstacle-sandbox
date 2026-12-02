// Environment configuration of the telemetry service (PORT default 4002, SCENARIOS_URL).
import { loadConfig, parseEnv, type BaseConfig } from '@drone/shared';
import { z } from 'zod';

/** Telemetry service configuration. */
export interface ServiceConfig extends BaseConfig {
  /** Base URL of the scenarios service, e.g. http://scenarios:4001. */
  scenariosUrl: string;
}

/**
 * Validates the environment once at startup.
 *
 * @throws Error listing every invalid variable.
 */
export function loadServiceConfig(env: NodeJS.ProcessEnv): ServiceConfig {
  const base = loadConfig(env, 4002);
  const { SCENARIOS_URL } = parseEnv(z.object({ SCENARIOS_URL: z.url().default('http://scenarios:4001') }), env);
  return { ...base, scenariosUrl: SCENARIOS_URL };
}
