// Zod schemas for the telemetry service (public shapes: docs/CONTRACTS.md section 4).
import { z } from 'zod';

const int = z.number().int();
const idFields = { id: z.uuid(), createdAt: z.iso.datetime() };
const nonNegative = z.number().min(0).finite();

/** Run telemetry body. pathCost is -1 when no path was found (see DronePlanner.getPathCost). */
export const runInputSchema = z.object({
  scenarioId: z.uuid().nullable(),
  engineMode: z.enum(['C++ Wasm', 'TS Fallback']),
  planMode: z.enum(['astar', 'dstar']),
  status: z.enum(['reached', 'blocked', 'aborted']),
  replans: int.min(0).max(2_147_483_647),
  avgReplanMs: nonNegative,
  maxReplanMs: nonNegative,
  nodesExpanded: int.min(0).max(2_147_483_647),
  pathCost: z.number().min(-1).finite(),
  durationMs: nonNegative,
});
export type RunInput = z.infer<typeof runInputSchema>;

export const runSchema = runInputSchema.extend(idFields);
export type Run = z.infer<typeof runSchema>;

export const statsSchema = z.object({
  totalRuns: z.number(),
  avgReplanMs: z.number(),
  p95ReplanMs: z.number(),
  byEngine: z.array(z.object({ mode: z.string(), runs: z.number(), avgReplanMs: z.number() })),
});
export type Stats = z.infer<typeof statsSchema>;

export const idParamsSchema = z.object({ id: z.uuid() });
export const runsQuerySchema = z.object({
  scenarioId: z.uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
export type RunsQuery = z.infer<typeof runsQuerySchema>;

export const errorSchema = z.object({ error: z.object({ code: z.string(), message: z.string() }) });
