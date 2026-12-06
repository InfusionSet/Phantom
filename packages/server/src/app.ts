import { existsSync } from 'node:fs';
import Fastify, { type FastifyInstance } from 'fastify';
import fastifyStatic from '@fastify/static';
import { MODEL_VERSION } from '@phantom/model';
import { AapsError, type AapsService } from './aaps.js';
import { registerAapsRoutes } from './aaps-routes.js';
import { ACTIONS, ActionError } from './actions.js';
import { registerAuth } from './auth.js';
import { describeConfig, type Config } from './config.js';
import type { Engine } from './engine.js';
import type { StoredDoc } from './nightscout.js';
import { PatientSimulation } from './patient.js';
import { registerPatientRoutes } from './patient-routes.js';
import type { SeedService } from './seed.js';
import { registerSeedRoutes } from './seed-routes.js';
import { SettingsError } from './settings.js';

export const SERVER_VERSION = '0.0.0';

const HOUR = 3_600_000;

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function obj(v: unknown): Record<string, unknown> | undefined {
  return typeof v === 'object' && v !== null ? (v as Record<string, unknown>) : undefined;
}

/** The fields of a treatment the chart needs. */
export function summarizeTreatment(d: StoredDoc): Record<string, unknown> {
  const pick = [
    'identifier',
    'eventType',
    'date',
    'created_at',
    'insulin',
    'carbs',
    'rate',
    'absolute',
    'percent',
    'duration',
    'isSMB',
    'app',
    'enteredBy',
    'notes',
  ];
  return Object.fromEntries(pick.filter((k) => d[k] !== undefined).map((k) => [k, d[k]]));
}

/** IOB, COB and the loop's eventual BG from an AndroidAPS (openaps) device status. */
export function summarizeDeviceStatus(d: StoredDoc): Record<string, unknown> {
  const openaps = obj(d['openaps']);
  const iob = obj(openaps?.['iob']);
  const suggested = obj(openaps?.['suggested']);
  const enacted = obj(openaps?.['enacted']);
  const created = typeof d['created_at'] === 'string' ? Date.parse(d['created_at']) : NaN;
  return {
    identifier: d.identifier,
    date: num(d['date']) ?? (Number.isNaN(created) ? d.srvModified : created),
    device: d['device'],
    iob: num(iob?.['iob']) ?? null,
    cob: num(suggested?.['COB']) ?? null,
    eventualBG: num(suggested?.['eventualBG']) ?? null,
    reason: typeof suggested?.['reason'] === 'string' ? suggested['reason'] : null,
    enactedRate: num(enacted?.['rate']) ?? null,
    enactedSmb: num(enacted?.['units']) ?? null,
  };
}

export async function buildApp(
  config: Config,
  engine: Engine,
  opts: { logger?: boolean; aaps?: AapsService; seed?: SeedService } = {},
): Promise<FastifyInstance> {
  const app = Fastify({ logger: opts.logger ?? true });
  registerAuth(app, config.password);

  app.setErrorHandler((err, _req, reply) => {
    if (err instanceof ActionError || err instanceof SettingsError) {
      return reply.code(400).send({ error: err.message });
    }
    if (err instanceof AapsError) {
      return reply.code(err.status).send({ error: err.message });
    }
    const status = (err as { statusCode?: number }).statusCode;
    if (status !== undefined && status >= 400 && status < 500) {
      return reply.code(status).send({ error: err instanceof Error ? err.message : 'bad request' });
    }
    app.log.error(err);
    return reply.code(500).send({ error: 'internal error' });
  });

  const hoursQuery = {
    type: 'object',
    properties: { hours: { type: 'number', minimum: 0.25, maximum: 168, default: 6 } },
  } as const;

  app.get('/api/health', () => ({ ok: true }));

  app.get('/api/info', () => ({
    name: 'Phantom',
    version: SERVER_VERSION,
    modelVersion: MODEL_VERSION,
    modelReady: engine.modelReady,
    config: describeConfig(config),
  }));

  app.get('/api/state', () => ({
    now: Date.now(),
    running: engine.settings.simulation.running,
    modelReady: engine.modelReady,
    deterministic: engine.settings.model.deterministic,
    lastTickAt: engine.lastTickAt,
    latest: engine.getReadings().at(-1) ?? null,
    patient: engine.sim instanceof PatientSimulation ? engine.sim.describe() : null,
    nightscout: engine.link.getStatus(),
  }));

  app.get<{ Querystring: { hours: number } }>(
    '/api/history',
    { schema: { querystring: hoursQuery } },
    (req) => {
      const to = Date.now();
      const from = to - req.query.hours * HOUR;
      return {
        from,
        to,
        readings: engine.getReadings(from),
        events: engine.getEvents(from),
        loop: {
          treatments: engine.link.getTreatments(from).map(summarizeTreatment),
          devicestatus: engine.link.getDeviceStatus(from).map(summarizeDeviceStatus),
        },
      };
    },
  );

  app.get('/api/settings', () => engine.settings);
  app.put('/api/settings', async (req) => engine.updateSettings(req.body));

  app.get('/api/life', () => engine.lifeView());

  app.get('/api/actions', () => ACTIONS);
  app.post<{ Params: { kind: string }; Body: { params?: Record<string, unknown> } | undefined }>(
    '/api/actions/:kind',
    async (req, reply) => {
      const params = req.body?.params ?? {};
      if (typeof params !== 'object' || Array.isArray(params)) {
        throw new ActionError('params must be an object');
      }
      const event = await engine.act(req.params.kind, params);
      return reply.code(201).send(event);
    },
  );

  app.get<{ Querystring: { hours: number } }>(
    '/api/events',
    { schema: { querystring: hoursQuery } },
    (req) => engine.getEvents(Date.now() - req.query.hours * HOUR),
  );

  app.post('/api/simulation/start', async () =>
    engine.updateSettings({ simulation: { running: true } }),
  );
  app.post('/api/simulation/pause', async () =>
    engine.updateSettings({ simulation: { running: false } }),
  );
  app.post('/api/simulation/reset', async () => {
    await engine.reset();
    return { ok: true };
  });

  app.get('/api/nightscout', () => engine.link.getStatus());
  app.post('/api/nightscout/check', async () => {
    const status = await engine.link.check();
    if (status.lastError === null && engine.settings.nightscout.readBack) {
      await engine.link.pull();
      return engine.link.getStatus();
    }
    return status;
  });
  app.get('/api/nightscout/profile', (_req, reply) => {
    const p = engine.link.getProfile();
    return p === undefined ? reply.code(404).send({ error: 'no profile read yet' }) : p;
  });

  registerPatientRoutes(app, engine);
  if (opts.aaps !== undefined) registerAapsRoutes(app, opts.aaps);
  if (opts.seed !== undefined) registerSeedRoutes(app, opts.seed);

  if (existsSync(config.webDir)) {
    await app.register(fastifyStatic, { root: config.webDir });
  } else {
    app.log.warn(`web UI not found at ${config.webDir}; serving the API only`);
  }

  return app;
}
