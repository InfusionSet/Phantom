/** The routes of app plan §5.8: commands into AndroidAPS, by record or signed. */
import type { FastifyInstance } from 'fastify';
import {
  AapsError,
  LOOP_MODES,
  TT_REASONS,
  type AapsService,
  type LoopMode,
  type Via,
} from './aaps.js';

type Query = Record<string, string | undefined>;

function num(q: Query, name: string, min: number, max: number, def?: number): number {
  const raw = q[name];
  if (raw === undefined || raw === '') {
    if (def !== undefined) return def;
    throw new AapsError(`${name} is needed (${min} to ${max})`, 400);
  }
  const v = Number(raw);
  if (!Number.isFinite(v) || v < min || v > max) {
    throw new AapsError(`${name} must be a number from ${min} to ${max}`, 400);
  }
  return v;
}

function via(q: Query): Via {
  const v = q['via'] ?? 'auto';
  if (v !== 'auto' && v !== 'signed' && v !== 'record') {
    throw new AapsError('via is auto, signed or record', 400);
  }
  return v;
}

function flag(q: Query, name: string): boolean {
  const v = q[name];
  return v === 'true' || v === '1';
}

function body(b: unknown): Record<string, unknown> {
  if (typeof b !== 'object' || b === null || Array.isArray(b)) {
    throw new AapsError('the body must be a JSON object', 400);
  }
  return b as Record<string, unknown>;
}

export function registerAapsRoutes(app: FastifyInstance, aaps: AapsService): void {
  app.get('/api/aaps', () => aaps.status());

  app.post('/api/aaps/pair', (req) => aaps.pair(body(req.body)));
  app.post('/api/aaps/unpair', async () => {
    await aaps.unpair();
    return { ok: true };
  });
  app.post('/api/aaps/ping', () => aaps.ping());

  app.post<{ Querystring: Query }>('/api/aaps/control/arm', (req) => ({
    ok: true,
    ...aaps.arm(num(req.query, 'minutes', 1, 240, 30)),
  }));
  app.post('/api/aaps/control/disarm', () => {
    aaps.disarm();
    return { ok: true };
  });

  app.post<{ Querystring: Query }>('/api/aaps/carbs', (req) =>
    aaps.carbs(
      num(req.query, 'grams', 1, 250),
      num(req.query, 'at', -180, 180, 0),
      num(req.query, 'minutes', 0, 720, 0),
      via(req.query),
    ),
  );

  app.post<{ Querystring: Query }>('/api/aaps/temp-target', (req) => {
    const reason = req.query['reason'] ?? 'Custom';
    if (!(TT_REASONS as readonly string[]).includes(reason)) {
      throw new AapsError(`reason is one of ${TT_REASONS.join(', ')}`, 400);
    }
    return aaps.tempTarget(
      num(req.query, 'target', 72, 270),
      num(req.query, 'minutes', 5, 1440, 60),
      reason,
      via(req.query),
    );
  });
  app.post<{ Querystring: Query }>('/api/aaps/temp-target/cancel', (req) =>
    aaps.cancelTempTarget(via(req.query)),
  );

  app.post<{ Querystring: Query }>('/api/aaps/profile-switch', (req) => {
    const name = req.query['name'];
    return aaps.profileSwitch(
      name === undefined || name === '' ? undefined : name,
      num(req.query, 'percent', 10, 500, 100),
      num(req.query, 'minutes', 0, 10080, 0),
      via(req.query),
    );
  });

  app.post<{ Querystring: Query }>('/api/aaps/loop-mode', (req) => {
    const mode = req.query['mode'] ?? '';
    if (!Object.hasOwn(LOOP_MODES, mode)) {
      throw new AapsError(`mode is one of ${Object.keys(LOOP_MODES).join(', ')}`, 400);
    }
    return aaps.loopMode(mode as LoopMode, num(req.query, 'minutes', 0, 10080, 0), via(req.query));
  });

  app.post<{ Querystring: Query }>('/api/aaps/therapy-event', (req) =>
    aaps.therapyEvent(body(req.body), via(req.query)),
  );
  app.post('/api/aaps/treatment', (req) => aaps.treatment(body(req.body)));

  app.post<{ Querystring: Query }>('/api/aaps/bolus', (req) =>
    aaps.bolus(num(req.query, 'units', 0.05, 25), flag(req.query, 'preview')),
  );

  app.post<{ Querystring: Query }>('/api/aaps/wizard', (req) => {
    const q = req.query;
    const opt = (name: string) => (q[name] === undefined ? {} : { [name]: flag(q, name) });
    return aaps.wizard(
      {
        carbs: num(q, 'carbs', 0, 250),
        ...(q['bg'] !== undefined ? { bg: num(q, 'bg', 0, 600) } : {}),
        percentage: num(q, 'percent', 10, 200, 100),
        ...opt('useBg'),
        ...opt('useCob'),
        ...opt('useIob'),
        ...opt('useTt'),
        ...opt('useTrend'),
      },
      flag(q, 'preview'),
    );
  });

  app.post<{ Querystring: Query }>('/api/aaps/temp-basal', (req) =>
    aaps.tempBasal(num(req.query, 'rate', 0, 15), num(req.query, 'minutes', 15, 1440)),
  );
  app.post('/api/aaps/temp-basal/cancel', () => aaps.cancelTempBasal());
  app.post('/api/aaps/bolus/stop', () => aaps.stopBolus());
  app.post('/api/aaps/alarm/dismiss', () => aaps.dismissAlarm());
}
