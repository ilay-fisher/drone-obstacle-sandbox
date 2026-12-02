// Telemetry routes: /api/runs, /api/stats and the internal scenario-deleted hook.
import { NotFoundError } from '@drone/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { RunRepository } from '../repositories/types.js';
import { errorSchema, idParamsSchema, runInputSchema, runSchema, runsQuerySchema, statsSchema } from '../schemas.js';
import type { ScenariosClient } from '../scenariosClient.js';

/** Run telemetry (/api/runs) and aggregate statistics (/api/stats), mounted with prefix /api. */
export function runRoutes(repo: RunRepository, scenarios: ScenariosClient): FastifyPluginAsyncZod {
  return async (app) => {
    app.post('/runs', {
      schema: {
        tags: ['runs'],
        summary: 'Record a finished run',
        body: runInputSchema,
        response: { 201: runSchema, 400: errorSchema, 404: errorSchema, 503: errorSchema },
      },
      handler: async (req, reply) => {
        const { scenarioId } = req.body;
        if (scenarioId && !(await scenarios.exists(scenarioId, req.id))) throw new NotFoundError('Scenario');
        const run = await repo.create(req.body);
        req.log.info({ runId: run.id, status: run.status, engineMode: run.engineMode, planMode: run.planMode }, 'run recorded');
        return reply.code(201).send(run);
      },
    });

    app.get('/runs', {
      schema: { tags: ['runs'], summary: 'List runs, newest first', querystring: runsQuerySchema, response: { 200: z.array(runSchema) } },
      handler: (req) => repo.list(req.query),
    });

    app.get('/stats', {
      schema: { tags: ['runs'], summary: 'Average and p95 replan latency, overall and per engine', response: { 200: statsSchema } },
      handler: () => repo.stats(),
    });
  };
}

/** Routes for other services only (mounted with prefix /internal; the gateway never proxies them). */
export function internalRoutes(repo: RunRepository): FastifyPluginAsyncZod {
  return async (app) => {
    app.post('/scenario-deleted/:id', {
      schema: {
        tags: ['internal'],
        summary: 'A scenario was deleted: null its reference on its runs (idempotent)',
        params: idParamsSchema,
        response: { 204: z.null().describe('Done'), 400: errorSchema },
      },
      handler: async (req, reply) => {
        const detached = await repo.detachScenario(req.params.id);
        req.log.info({ scenarioId: req.params.id, runsDetached: detached }, 'scenario deleted, runs detached');
        return reply.code(204).send(null);
      },
    });
  };
}
