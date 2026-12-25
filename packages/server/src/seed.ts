/**
 * Seeding a fresh Nightscout with weeks of past glucose, so its reports and charts have a history
 * to show. The readings come from the model's history generator (a person on a pump with no
 * loop: meals, boluses, the body's variability and the sensor's error), end just before the
 * earliest reading already there, and carry `device: "Phantom seed"` so they can be found and
 * removed again. Glucose only: no treatments, device statuses or loop records.
 *
 * Gentle on Nightscout: a day of readings (288) per call through API v1, a pause between calls,
 * and a growing wait after a failure. The job is saved after every batch, so a restart carries on
 * where it stopped. Seeding needs PHANTOM_PASSWORD set, as it writes thousands of entries.
 */
import { generateHistory, isPresetName, type HistoryStats, type PresetName } from '@phantom/model';
import { APP_NAME, directionFor, readingIdentifier } from './engine.js';
import {
  NightscoutError,
  type Direction,
  type NightscoutClient,
  type StoredDoc,
} from './nightscout.js';
import type { JsonStore } from './storage.js';
import { utcOffsetMinutes } from './time.js';

/** The `device` on every seeded entry: how they are told apart and removed. */
export const SEED_DEVICE = 'Phantom seed';
export const SEED_MAX_DAYS = 28;
/** Nightscout is offered a seed while it has less glucose history than this. */
export const SEED_OFFER_BELOW_DAYS = 7;

const MIN = 60_000;
const DAY = 1440 * MIN;
const GRID = 5 * MIN;
const STORE = 'nightscout-seed';
const BACKOFF_FIRST_MS = 5_000;
const BACKOFF_MAX_MS = 5 * MIN;
/** Consecutive failed batches before the job stops with an error. */
const MAX_FAILURES = 8;

export class SeedError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = 'SeedError';
  }
}

export interface SeedOffer {
  offer: boolean;
  reason: string;
  /** The earliest glucose reading not from a seed, ms since epoch; null when there is none. */
  earliestEntry: number | null;
  /** Days from that reading to now. */
  entryDays: number;
  suggestedDays: number;
  /** Whether seeded readings are on Nightscout already. */
  seeded: boolean;
  passwordSet: boolean;
}

interface SeedJob {
  version: 1;
  state: 'running' | 'done' | 'error';
  seed: number;
  patient: PresetName;
  /** The model setting `doseEffects` when the plan was made; absent in older saved plans (off). */
  doseEffects?: boolean;
  days: number;
  /** Times of the first and last seeded readings, ms since epoch. */
  from: number;
  to: number;
  total: number;
  done: number;
  error: string | null;
  startedAt: number;
  finishedAt: number | null;
  stats: HistoryStats;
}

export interface SeedStatus {
  running: boolean;
  done: number;
  total: number;
  error: string | null;
  state: 'idle' | SeedJob['state'];
  days: number | null;
  from: number | null;
  to: number | null;
  startedAt: number | null;
  finishedAt: number | null;
  stats: HistoryStats | null;
}

export interface SeedOptions {
  timeZone: string;
  password: string | undefined;
  /** The seed and patient of the running simulation, so each Phantom seeds its own history. */
  source: () => { seed: number; preset: string; doseEffects?: boolean };
  /** Readings per call; default 288, a day. */
  batchSize?: number;
  /** Wait between calls, ms; default 2000. */
  pauseMs?: number;
  /** First wait after a failure, ms; doubles up to 5 minutes. */
  backoffMs?: number;
  now?: () => number;
}

/** An sgv entry for Nightscout, with the date written in local time so `utcOffset` comes out right. */
interface SeedEntry {
  type: 'sgv';
  sgv: number;
  date: number;
  dateString: string;
  direction: Direction;
  device: string;
  app: string;
  utcOffset: number;
  identifier: string;
  simulated: true;
  patient: string;
  seed: number;
}

function localIso(date: number, offsetMinutes: number): string {
  const local = new Date(date + offsetMinutes * MIN).toISOString().slice(0, 23);
  const sign = offsetMinutes < 0 ? '-' : '+';
  const abs = Math.abs(offsetMinutes);
  const hh = String(Math.floor(abs / 60)).padStart(2, '0');
  const mm = String(abs % 60).padStart(2, '0');
  return `${local}${sign}${hh}:${mm}`;
}

export class SeedService {
  private job: SeedJob | undefined;
  private entries: SeedEntry[] | undefined;
  private loop: Promise<void> | undefined;
  private stopRequested = false;
  private wake: (() => void) | undefined;
  private readonly batchSize: number;
  private readonly pauseMs: number;
  private readonly backoffMs: number;
  private readonly now: () => number;

  constructor(
    private readonly client: NightscoutClient | undefined,
    private readonly store: JsonStore,
    private readonly opts: SeedOptions,
  ) {
    this.batchSize = opts.batchSize ?? 288;
    this.pauseMs = opts.pauseMs ?? 2000;
    this.backoffMs = opts.backoffMs ?? BACKOFF_FIRST_MS;
    this.now = opts.now ?? Date.now;
  }

  /** Reads the saved job and carries on with it if it was cut short. */
  async load(): Promise<void> {
    const saved = await this.store.read<SeedJob>(STORE);
    if (saved?.version !== 1) return;
    this.job = saved;
    if (saved.state === 'running' && this.client !== undefined) this.loop = this.run();
  }

  /** Resolves when the current upload stops (tests). */
  async settled(): Promise<void> {
    await this.loop;
  }

  status(): SeedStatus {
    const j = this.job;
    return {
      running: this.loop !== undefined,
      done: j?.done ?? 0,
      total: j?.total ?? 0,
      error: j?.error ?? null,
      state: j?.state ?? 'idle',
      days: j?.days ?? null,
      from: j?.from ?? null,
      to: j?.to ?? null,
      startedAt: j?.startedAt ?? null,
      finishedAt: j?.finishedAt ?? null,
      stats: j?.stats ?? null,
    };
  }

  private async earliest(seeded: boolean): Promise<StoredDoc | undefined> {
    if (this.client === undefined) return undefined;
    const docs = await this.client.search('entries', {
      type$eq: 'sgv',
      [seeded ? 'device$eq' : 'device$ne']: SEED_DEVICE,
      sort: 'date',
      limit: 1,
    });
    return docs[0];
  }

  /** Whether to offer a seed: Nightscout has less than a week of glucose and no seed yet. */
  async offer(): Promise<SeedOffer> {
    const passwordSet = this.opts.password !== undefined;
    const none = { earliestEntry: null, entryDays: 0, seeded: false, passwordSet };
    if (this.client === undefined) {
      return { offer: false, reason: 'Nightscout is not set up', suggestedDays: 0, ...none };
    }
    if (this.loop !== undefined) {
      return {
        offer: false,
        reason: 'Seeding now',
        suggestedDays: 0,
        ...none,
        seeded: true,
      };
    }
    let first: StoredDoc | undefined;
    let seededDoc: StoredDoc | undefined;
    try {
      first = await this.earliest(false);
      seededDoc = await this.earliest(true);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return {
        offer: false,
        reason: `Could not read Nightscout: ${msg}`,
        suggestedDays: 0,
        ...none,
      };
    }
    const date = typeof first?.['date'] === 'number' ? first['date'] : null;
    const entryDays =
      date === null ? 0 : Math.max(0, Math.round(((this.now() - date) / DAY) * 10) / 10);
    const seeded = seededDoc !== undefined;
    const suggestedDays = Math.min(
      SEED_MAX_DAYS,
      Math.max(SEED_OFFER_BELOW_DAYS, SEED_MAX_DAYS - Math.ceil(entryDays)),
    );
    let reason: string;
    let offer = false;
    if (seeded) {
      reason = 'Nightscout already has seeded history';
    } else if (entryDays >= SEED_OFFER_BELOW_DAYS) {
      reason = `Nightscout already has ${entryDays} days of glucose history`;
    } else {
      offer = true;
      reason =
        date === null
          ? 'Nightscout has no glucose history yet'
          : `Nightscout has only ${entryDays} days of glucose history`;
    }
    return { offer, reason, earliestEntry: date, entryDays, suggestedDays, seeded, passwordSet };
  }

  /** Plans the history, saves the job and starts the upload. */
  async start(days: number): Promise<SeedStatus> {
    const client = this.client;
    if (client === undefined) throw new SeedError('Nightscout is not set up', 409);
    if (this.opts.password === undefined) {
      throw new SeedError(
        'Seeding writes thousands of entries to Nightscout, so it needs PHANTOM_PASSWORD set',
        409,
      );
    }
    if (!Number.isInteger(days) || days < 1 || days > SEED_MAX_DAYS) {
      throw new SeedError(`days is a whole number from 1 to ${SEED_MAX_DAYS}`, 400);
    }
    if (this.loop !== undefined) throw new SeedError('A seed is already being written', 409);

    const first = await this.earliest(false);
    const firstDate = typeof first?.['date'] === 'number' ? first['date'] : this.now();
    // The last seeded reading is on the 5-minute grid and at least 5 minutes before the first real one.
    const to = Math.floor((firstDate - GRID) / GRID) * GRID;
    const from = to - days * DAY + GRID;
    const src = this.opts.source();
    const patient: PresetName = isPresetName(src.preset) ? src.preset : 'adult-average';
    const seed = src.seed;
    const doseEffects = src.doseEffects === true;
    const old = this.job;
    if (
      old?.state === 'error' &&
      old.days === days &&
      old.seed === seed &&
      old.patient === patient &&
      (old.doseEffects === true) === doseEffects &&
      old.to === to
    ) {
      // The same plan stopped part-way: carry on from where it got to.
      old.state = 'running';
      old.error = null;
      old.finishedAt = null;
      await this.save();
      this.loop = this.run();
      return this.status();
    }
    const entries = this.build(seed, patient, days, from, doseEffects);
    this.entries = entries.list;
    this.job = {
      version: 1,
      state: 'running',
      seed,
      patient,
      ...(doseEffects ? { doseEffects } : {}),
      days,
      from,
      to,
      total: entries.list.length,
      done: 0,
      error: null,
      startedAt: this.now(),
      finishedAt: null,
      stats: entries.stats,
    };
    await this.store.write(STORE, this.job);
    this.loop = this.run();
    return this.status();
  }

  /** Stops any upload and removes every seeded entry from Nightscout. */
  async remove(): Promise<{ removed: number }> {
    const client = this.client;
    if (client === undefined) throw new SeedError('Nightscout is not set up', 409);
    await this.stop();
    const removed = await client.deleteEntriesV1('device', SEED_DEVICE);
    this.job = undefined;
    this.entries = undefined;
    await this.store.write(STORE, { version: 0 });
    return { removed };
  }

  /** Stops the upload where it is (it can be started again). */
  async stop(): Promise<void> {
    if (this.loop === undefined) return;
    this.stopRequested = true;
    this.wake?.();
    await this.loop;
  }

  /** The seeded entries for a plan: the same plan gives the same entries. */
  private build(
    seed: number,
    patient: PresetName,
    days: number,
    from: number,
    doseEffects: boolean,
  ): { list: SeedEntry[]; stats: HistoryStats } {
    const tz = this.opts.timeZone;
    const offsets = new Map<number, number>();
    const offset = (date: number): number => {
      const hour = Math.floor(date / 3_600_000);
      let o = offsets.get(hour);
      if (o === undefined) {
        o = utcOffsetMinutes(tz, hour * 3_600_000);
        offsets.set(hour, o);
      }
      return o;
    };
    const local = (date: number): number => {
      const v = date + offset(date) * MIN;
      return Math.floor((((v % DAY) + DAY) % DAY) / MIN);
    };
    const weekday = new Date(from + offset(from) * MIN).getUTCDay();
    const history = generateHistory({
      seed,
      days,
      patient,
      doseEffects,
      minuteOfDay: (m) => local(from + m * MIN),
      startWeekday: weekday,
    });
    const list: SeedEntry[] = [];
    let prev: SeedEntry | undefined;
    for (const r of history.readings) {
      const date = from + r.minute * MIN;
      const direction =
        prev === undefined || date - prev.date > 15 * MIN
          ? 'NONE'
          : directionFor((r.sgv - prev.sgv) / ((date - prev.date) / MIN));
      const utcOffset = offset(date);
      const e: SeedEntry = {
        type: 'sgv',
        sgv: r.sgv,
        date,
        dateString: localIso(date, utcOffset),
        direction,
        device: SEED_DEVICE,
        app: APP_NAME,
        utcOffset,
        identifier: readingIdentifier(seed, `seed ${patient}`, date),
        simulated: true,
        patient,
        seed,
      };
      list.push(e);
      prev = e;
    }
    return { list, stats: history.stats };
  }

  private sleep(ms: number): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(done, ms);
      function done(): void {
        clearTimeout(timer);
        resolve();
      }
      this.wake = done;
    });
  }

  private async save(): Promise<void> {
    if (this.job !== undefined) await this.store.write(STORE, this.job);
  }

  private async run(): Promise<void> {
    const client = this.client;
    const job = this.job;
    if (client === undefined || job === undefined) return;
    this.stopRequested = false;
    try {
      this.entries ??= this.build(
        job.seed,
        job.patient,
        job.days,
        job.from,
        job.doseEffects === true,
      ).list;
      const entries = this.entries;
      job.total = entries.length;
      let failures = 0;
      while (job.done < entries.length && !this.stopRequested) {
        const batch = entries.slice(job.done, job.done + this.batchSize);
        try {
          await client.createEntriesV1(batch);
          job.done += batch.length;
          failures = 0;
          await this.save();
          if (job.done < entries.length) await this.sleep(this.pauseMs);
        } catch (e) {
          const status = e instanceof NightscoutError ? e.status : undefined;
          const msg = e instanceof Error ? e.message : String(e);
          failures += 1;
          // A refused token or a bad request will not get better by waiting.
          if (status === 400 || status === 401 || status === 403 || failures >= MAX_FAILURES) {
            job.state = 'error';
            job.error = msg;
            job.finishedAt = this.now();
            await this.save();
            return;
          }
          job.error = `${msg}; trying again`;
          await this.sleep(Math.min(BACKOFF_MAX_MS, this.backoffMs * 2 ** (failures - 1)));
        }
      }
      if (job.done >= entries.length) {
        job.state = 'done';
        job.error = null;
        job.finishedAt = this.now();
        await this.save();
      }
    } finally {
      this.wake = undefined;
      this.loop = undefined;
    }
  }
}
