/** REST routes for seeding Nightscout with past glucose (seed.ts). */
import type { FastifyInstance, FastifyReply } from 'fastify';
import { NightscoutError } from './nightscout.js';
import { SEED_MAX_DAYS, SeedError, type SeedService } from './seed.js';

/** A refusal from the seed service or from Nightscout, as an answer; anything else is thrown. */
function refused(e: unknown, reply: FastifyReply): FastifyReply {
  if (e instanceof SeedError) return reply.code(e.status).send({ error: e.message });
  if (e instanceof NightscoutError) return reply.code(502).send({ error: e.message });
  throw e;
}

export function registerSeedRoutes(app: FastifyInstance, seed: SeedService): void {
  app.get('/api/nightscout/seed', async () => seed.offer());

  app.get('/api/nightscout/seed/status', () => seed.status());

  app.post<{ Body: { days?: number } | undefined }>(
    '/api/nightscout/seed',
    {
      schema: {
        body: {
          type: ['object', 'null'],
          properties: { days: { type: 'integer', minimum: 1, maximum: SEED_MAX_DAYS } },
          additionalProperties: false,
        },
      },
    },
    async (req, reply) => {
      try {
        const days = req.body?.days ?? (await seed.offer()).suggestedDays;
        return await reply.code(202).send(await seed.start(days || SEED_MAX_DAYS));
      } catch (e) {
        return refused(e, reply);
      }
    },
  );

  app.delete('/api/nightscout/seed', async (_req, reply) => {
    try {
      return await seed.remove();
    } catch (e) {
      return refused(e, reply);
    }
  });
}
