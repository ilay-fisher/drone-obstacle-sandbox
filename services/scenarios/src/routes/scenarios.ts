// Scenario routes: public CRUD under /api/scenarios and the internal existence check.
import { NotFoundError } from '@drone/shared';
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { ScenarioRepository } from '../repositories/types.js';
import { errorSchema, idParamsSchema, scenarioExistsSchema, scenarioInputSchema, scenarioSchema, scenarioSummarySchema } from '../schemas.js';
import type { TelemetryNotifier } from '../telemetryClient.js';

/** Scenario CRUD under /api/scenarios (mounted with prefix /api). */
export function scenarioRoutes(repo: ScenarioRepository, telemetry: TelemetryNotifier): FastifyPluginAsyncZod {
  return async (app) => {
    app.get('/scenarios', {
      schema: { tags: ['scenarios'], summary: 'List scenarios (summaries, newest first)', response: { 200: z.array(scenarioSummarySchema) } },
      handler: () => repo.list(),
    });

    app.get('/scenarios/:id', {
      schema: { tags: ['scenarios'], summary: 'Get one scenario', params: idParamsSchema, response: { 200: scenarioSchema, 404: errorSchema } },
      handler: async (req) => {
        const scenario = await repo.get(req.params.id);
        if (!scenario) throw new NotFoundError('Scenario');
        return scenario;
      },
    });

    app.post('/scenarios', {
      schema: { tags: ['scenarios'], summary: 'Create a scenario', body: scenarioInputSchema, response: { 201: scenarioSchema, 400: errorSchema } },
      handler: async (req, reply) => {
        const scenario = await repo.create(req.body);
        // Log sizes only: grids are up to 16 KiB and not useful in logs.
        req.log.info(
          { scenarioId: scenario.id, width: scenario.width, height: scenario.height, cellsChars: req.body.cells.length, patrols: scenario.patrols.length },
          'scenario created',
        );
        return reply.code(201).send(scenario);
      },
    });

    app.delete('/scenarios/:id', {
      schema: { tags: ['scenarios'], summary: 'Delete a scenario (its runs are kept)', params: idParamsSchema, response: { 204: z.null().describe('Deleted'), 404: errorSchema } },
      handler: async (req, reply) => {
        const { id } = req.params;
        if (!(await repo.delete(id))) throw new NotFoundError('Scenario');
        // The delete is already committed: a telemetry failure must not fail it (CONTRACTS.md 5.3).
        // The runs keep a dangling scenarioId until the notification succeeds.
        try {
          await telemetry.scenarioDeleted(id, req.id);
        } catch (err) {
          req.log.error({ err, scenarioId: id, requestId: req.id }, 'telemetry was not notified of scenario deletion');
        }
        return reply.code(204).send(null);
      },
    });
  };
}

/** Routes for other services only (mounted with prefix /internal; the gateway never proxies them). */
export function internalRoutes(repo: ScenarioRepository): FastifyPluginAsyncZod {
  return async (app) => {
    app.get('/scenarios/:id', {
      schema: {
        tags: ['internal'],
        summary: 'Existence check used by the telemetry service',
        params: idParamsSchema,
        response: { 200: scenarioExistsSchema, 404: errorSchema },
      },
      handler: async (req) => {
        if (!(await repo.exists(req.params.id))) throw new NotFoundError('Scenario');
        return { id: req.params.id, exists: true as const };
      },
    });
  };
}
