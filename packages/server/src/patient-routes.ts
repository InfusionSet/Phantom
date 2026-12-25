/**
 * The routes of app plan §5.2–5.4: the patient, the things that happen to it, and the body's
 * own variability. Each is a thin door onto the engine: the named routes call the same actions
 * as the buttons (POST /api/actions/:kind), and the variability routes change the settings.
 */
import type { FastifyInstance, FastifyReply } from 'fastify';
import {
  PRESETS,
  fit,
  fitFlags,
  insulinParameters,
  isPresetName,
  INSULINS,
  type InsulinType,
} from '@phantom/model';
import { ActionError } from './actions.js';
import type { Engine } from './engine.js';
import { PatientSimulation } from './patient.js';
import { checkSources, SettingsError } from './settings.js';

type Query = Record<string, string | undefined>;

/** Kinds reachable at POST /api/disturbance/:kind (with - or _ in the name). */
const DISTURBANCE_ROUTES = new Set([
  'stress',
  'liver',
  'illness',
  'activity',
  'exercise',
  'weak_site',
  'site_change',
  'site_failure',
  'cycle',
  'dawn',
  'compression',
  'dropout',
  'snack',
  'missed_meal',
]);

function numberParam(q: Query, name: string, min: number, max: number): number {
  const v = Number(q[name]);
  if (q[name] === undefined || !Number.isFinite(v) || v < min || v > max) {
    throw new ActionError(`${name} must be a number from ${min} to ${max}`);
  }
  return v;
}

/** The query with empty values dropped, for an action's params. */
function params(q: Query): Record<string, string> {
  return Object.fromEntries(
    Object.entries(q).filter((e): e is [string, string] => e[1] !== undefined && e[1] !== ''),
  );
}

export function registerPatientRoutes(app: FastifyInstance, engine: Engine): void {
  const patient = (): PatientSimulation => {
    if (!(engine.sim instanceof PatientSimulation)) throw new ActionError('no patient model');
    return engine.sim;
  };
  const act = async (reply: FastifyReply, kind: string, q: Query): Promise<FastifyReply> =>
    reply.code(201).send(await engine.act(kind, params(q)));

  // ---- §5.2 patient

  app.get('/api/patient', () => ({
    settings: engine.settings.model,
    presets: PRESETS,
    ...patient().patientView(),
  }));

  app.post<{ Querystring: Query }>('/api/patient/preset', async (req) => {
    const name = req.query['name'] ?? '';
    if (!isPresetName(name)) {
      throw new SettingsError(`name is one of ${Object.keys(PRESETS).join(', ')}`);
    }
    await engine.updateSettings({ model: { preset: name } });
    return patient().patientView();
  });

  const clinical = (body: unknown) => {
    const b = (typeof body === 'object' && body !== null ? body : {}) as Record<string, unknown>;
    const n = (k: string, min: number, max: number): number => {
      const v = b[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
        throw new SettingsError(`${k} must be a number from ${min} to ${max}`);
      }
      return v;
    };
    const insulin = b['insulin'] ?? 'rapid';
    if (typeof insulin !== 'string' || !Object.hasOwn(INSULINS, insulin)) {
      throw new SettingsError(`insulin is one of ${Object.keys(INSULINS).join(', ')}`);
    }
    return {
      weight: n('weightKg', 10, 250),
      basal: n('basalUh', 0.05, 10),
      isf: n('isf', 5, 500),
      cr: n('cr', 1, 100),
      insulin: insulin as InsulinType,
      doseEffects: b['doseEffects'] === true,
    };
  };

  app.post('/api/patient/fit', (req) => {
    const c = clinical(req.body);
    const p = fit(c, { over: insulinParameters(c.insulin, c.doseEffects) });
    return { target: c, parameters: p, flags: fitFlags(p) };
  });

  app.post('/api/patient', async (req) => {
    const c = clinical(req.body);
    await engine.updateSettings({ model: { preset: 'custom', ...c } });
    return patient().patientView();
  });

  // ---- §5.3 things that happen to the patient

  app.post<{ Querystring: Query }>('/api/carbs', (req, reply) => act(reply, 'carbs', req.query));
  app.post<{ Querystring: Query }>('/api/meal', (req, reply) => act(reply, 'meal', req.query));

  app.post<{ Params: { kind: string }; Querystring: Query }>(
    '/api/disturbance/:kind',
    (req, reply) => {
      const kind = req.params.kind.replaceAll('-', '_');
      if (!DISTURBANCE_ROUTES.has(kind)) {
        throw new ActionError(`unknown disturbance "${req.params.kind}"`);
      }
      return act(reply, kind, req.query);
    },
  );

  app.get('/api/disturbances', () => patient().disturbances());

  app.post<{ Querystring: Query }>('/api/disturbances/cancel', async (req, reply) => {
    const id = req.query['id'] ?? '';
    if (!(await engine.cancel(id))) {
      return reply.code(404).send({ error: `nothing in force has id "${id}"` });
    }
    return { ok: true };
  });

  app.post<{ Querystring: Query }>('/api/insulin/bolus', (req, reply) =>
    act(reply, 'injection', req.query),
  );

  app.post<{ Querystring: Query }>('/api/insulin/basal', async (req, reply) => {
    if (engine.settings.model.insulinSource === 'loop') {
      return reply
        .code(409)
        .send({ error: 'insulin comes from the loop; set insulinSource to manual first' });
    }
    const rate = numberParam(req.query, 'rate', 0, 10);
    await engine.updateSettings({ model: { manualBasal: rate } });
    return { ok: true, rate };
  });

  app.post<{ Querystring: Query }>('/api/sensitivity', (req, reply) =>
    act(reply, 'sensitivity', req.query),
  );
  app.post<{ Querystring: Query }>('/api/egp', (req, reply) => act(reply, 'egp', req.query));
  app.post<{ Querystring: Query }>('/api/digestion', (req, reply) =>
    act(reply, 'digestion', req.query),
  );

  // ---- §5.4 the body's own variability

  const variability = () => ({
    level: engine.settings.model.level,
    deterministic: engine.settings.model.deterministic,
    ...patient().variabilityView(),
  });

  app.get('/api/variability', variability);

  app.post<{ Querystring: Query }>('/api/variability', async (req) => {
    await engine.updateSettings({
      model: { level: req.query['level'], drift: null, chaos: null },
    });
    return variability();
  });

  app.post<{ Querystring: Query }>('/api/variability/drift', async (req) => {
    await engine.updateSettings({ model: { drift: numberParam(req.query, 'strength', 0, 2) } });
    return variability();
  });

  app.post<{ Querystring: Query }>('/api/variability/chaos', async (req) => {
    await engine.updateSettings({ model: { chaos: numberParam(req.query, 'level', 0, 10) } });
    return variability();
  });

  app.post<{ Querystring: Query }>('/api/variability/pattern', async (req) => {
    await engine.updateSettings({ model: { pattern: req.query['class'] } });
    return variability();
  });

  app.post<{ Querystring: Query }>('/api/variability/seed', async (req) => {
    const seed = numberParam(req.query, 'seed', 0, 2 ** 32 - 1);
    await engine.updateSettings({ simulation: { seed: Math.trunc(seed) } });
    return variability();
  });

  app.post('/api/variability/source', async (req) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body['reset'] === true) {
      await engine.updateSettings({ model: { sources: {} } });
    } else {
      const merged = checkSources({ ...engine.settings.model.sources, ...body });
      await engine.updateSettings({ model: { sources: merged } });
    }
    return variability();
  });

  app.post<{ Querystring: Query }>('/api/variability/walk', async (req) => {
    const which = req.query['which'];
    if (which !== 'hour' && which !== 'day') throw new ActionError('which is hour or day');
    const offset = numberParam(req.query, 'offset', -2, 2);
    patient().setWalk(which, offset, Date.now(), engine.loopInputs());
    return variability();
  });

  app.post<{ Querystring: Query }>('/api/mode/deterministic', async (req) => {
    const on = req.query['on'];
    if (on !== 'true' && on !== 'false') throw new ActionError('on is true or false');
    await engine.updateSettings({ model: { deterministic: on === 'true' } });
    return variability();
  });
}
