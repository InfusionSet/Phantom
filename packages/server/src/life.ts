/**
 * The daily-life mode's bookkeeping: today's plan (and yesterday's, until its last step is past),
 * what has happened of it, and what is due. The plan itself comes from the model's `planDay`; the
 * engine carries each step out (engine.ts) when the scheduler's tick reaches its time.
 *
 * Saved to /config/life.json, so a restart carries on with the same day.
 */
import { dayNumber, planDay, type LifeStep } from '@phantom/model';
import { lifeOptions, type Settings } from './settings.js';
import type { JsonStore } from './storage.js';
import { localDate, localMidnight, localTime } from './time.js';

const STATE_VERSION = 1;
/** A step more than this late (Phantom paused or stopped through its time) is skipped. */
export const STALE_MS = 30 * 60_000;
const MISSED = 'missed: Phantom was paused or stopped then';

export type StepStatus = 'planned' | 'done' | 'skipped' | 'cancelled';

export interface PlannedStep {
  /** Unique across plans: the date, the plan's revision and the step's id in it. */
  id: string;
  /** When it happens, ms. */
  at: number;
  status: StepStatus;
  /** The revision of the day's plan it came from (a late entry's meal is in the same one). */
  revision: number;
  /** Why it was skipped or cancelled. */
  reason?: string;
  /** The Phantom event it became (GET /api/events). */
  eventId?: string;
  step: LifeStep;
}

export interface LifeDay {
  /** Local date, YYYY-MM-DD. */
  date: string;
  day: number;
  weekend: boolean;
  midnight: number;
  /** Times the day was planned again (a change of settings or seed). */
  revision: number;
  steps: PlannedStep[];
}

interface SavedLife {
  version: number;
  days: LifeDay[];
}

export class DailyLife {
  private days: LifeDay[] = [];

  constructor(
    private readonly store: JsonStore,
    private readonly timeZone: string,
  ) {}

  async load(): Promise<void> {
    const saved = await this.store.read<SavedLife>('life');
    this.days = saved?.version === STATE_VERSION ? saved.days : [];
  }

  async save(): Promise<void> {
    await this.store.write('life', { version: STATE_VERSION, days: this.days } satisfies SavedLife);
  }

  /** The plans kept: yesterday's (while any of it is still to come) and today's. */
  get planned(): readonly LifeDay[] {
    return this.days;
  }

  private dayOf(now: number): { date: string; day: number; midnight: number } {
    const d = localDate(this.timeZone, now);
    return {
      date: d.key,
      day: dayNumber(d.year, d.month, d.day),
      midnight: localMidnight(this.timeZone, now),
    };
  }

  /** Steps of a freshly drawn plan for the day `now` is in, with their times. */
  private draw(settings: Settings, now: number, revision: number): LifeDay {
    const { date, day, midnight } = this.dayOf(now);
    const plan = planDay(settings.simulation.seed, day, lifeOptions(settings.life));
    return {
      date,
      day,
      weekend: plan.weekend,
      midnight,
      revision,
      steps: plan.steps.map((step) => ({
        id: `${date}.${revision}.${step.id}`,
        at: localTime(this.timeZone, midnight, step.minute),
        status: 'planned' as const,
        revision,
        step,
      })),
    };
  }

  /**
   * Plans the day `now` is in, if it has no plan yet. Steps already past are shown as skipped:
   * all of them when the mode has just been switched on, else (a new day while running) those
   * too late to carry out.
   */
  private ensureToday(settings: Settings, now: number, switchedOn: boolean): void {
    const { date } = this.dayOf(now);
    if (this.days.some((d) => d.date === date)) return;
    const fresh = this.draw(settings, now, 0);
    for (const s of fresh.steps) {
      if (switchedOn ? s.at < now : s.at < now - STALE_MS) {
        s.status = 'skipped';
        s.reason = switchedOn ? 'before daily life was switched on' : MISSED;
      }
    }
    this.skipOrphanEntries(fresh);
    this.days.push(fresh);
    this.prune(now);
  }

  /** A late carb entry for a meal that never happened is not entered either. */
  private skipOrphanEntries(day: LifeDay): void {
    for (const s of day.steps) {
      if (s.step.kind !== 'entry' || s.status !== 'planned') continue;
      const mealId = s.step.meal;
      const meal = day.steps.find((m) => m.revision === s.revision && m.step.id === mealId);
      if (meal === undefined || meal.status === 'skipped' || meal.status === 'cancelled') {
        s.status = meal?.status === 'cancelled' ? 'cancelled' : 'skipped';
        s.reason = 'its meal did not happen';
      }
    }
  }

  /** Keeps today's plan, and yesterday's while a step of it is still planned. */
  private prune(now: number): void {
    const { date } = this.dayOf(now);
    this.days = this.days.filter(
      (d) =>
        d.date === date ||
        (d.steps.some((s) => s.status === 'planned') && d.midnight > now - 2 * 86_400_000),
    );
    // A plan from a day before yesterday that is still kept would be a clock jump: drop it.
    while (this.days.length > 2) this.days.shift();
  }

  /**
   * The steps due by `now`, oldest first, for the engine to carry out (then `done`). Steps much
   * later than their time are skipped instead.
   */
  due(settings: Settings, now: number): PlannedStep[] {
    if (!settings.life.enabled) return [];
    this.ensureToday(settings, now, false);
    const out: PlannedStep[] = [];
    for (const d of this.days) {
      for (const s of d.steps) {
        if (s.status !== 'planned' || s.at > now) continue;
        if (s.at < now - STALE_MS) {
          s.status = 'skipped';
          s.reason = MISSED;
        } else {
          out.push(s);
        }
      }
      this.skipOrphanEntries(d);
    }
    // An entry whose meal was skipped just now is not due either.
    return out.filter((s) => s.status === 'planned').sort((a, b) => a.at - b.at);
  }

  done(step: PlannedStep, eventId: string): void {
    step.status = 'done';
    step.eventId = eventId;
  }

  /** Switched off: what is left of the plans does not happen. */
  stop(): void {
    for (const d of this.days) {
      for (const s of d.steps) {
        if (s.status === 'planned') {
          s.status = 'cancelled';
          s.reason = 'daily life was switched off';
        }
      }
    }
  }

  /**
   * Switched on, or its settings or the seed changed: today is planned again from now. What has
   * happened stays; what was still to come is replaced by the new plan's steps after `now`. A
   * late carb entry for a meal already eaten is kept: the meal happened, so its entry still comes.
   */
  replan(settings: Settings, now: number): void {
    const { date } = this.dayOf(now);
    const old = this.days.find((d) => d.date === date);
    if (old === undefined) {
      this.ensureToday(settings, now, true);
      return;
    }
    const keep = old.steps.filter((s) => {
      if (s.status === 'done' || s.status === 'skipped') return true;
      if (s.status === 'cancelled') return s.at <= now;
      // planned: only a late entry whose meal was eaten
      if (s.step.kind !== 'entry') return false;
      const mealId = s.step.meal;
      return old.steps.some(
        (m) => m.revision === s.revision && m.step.id === mealId && m.status === 'done',
      );
    });
    const fresh = this.draw(settings, now, old.revision + 1);
    const future = fresh.steps.filter((s) => s.at > now);
    const eatenIds = new Set(future.filter((s) => s.step.kind === 'eat').map((s) => s.step.id));
    const added = future.filter((s) => s.step.kind !== 'entry' || eatenIds.has(s.step.meal));
    old.revision = fresh.revision;
    old.weekend = fresh.weekend;
    old.steps = [...keep, ...added].sort((a, b) => a.at - b.at);
    // Yesterday's leftovers (a late entry after midnight, say) go on unless switched off.
    this.prune(now);
  }

  /** Everything for GET /api/life. */
  view(settings: Settings, now: number): Record<string, unknown> {
    const { date } = this.dayOf(now);
    const today = this.days.find((d) => d.date === date) ?? null;
    const step = (s: PlannedStep): Record<string, unknown> => {
      // The step's own id and local minute are the plan's business: the id here is unique.
      const detail: Record<string, unknown> = { ...s.step };
      delete detail['minute'];
      return {
        ...detail,
        id: s.id,
        at: s.at,
        status: s.status,
        ...(s.reason !== undefined ? { reason: s.reason } : {}),
        ...(s.eventId !== undefined ? { eventId: s.eventId } : {}),
      };
    };
    const day = (d: LifeDay): Record<string, unknown> => ({
      date: d.date,
      weekend: d.weekend,
      steps: d.steps.map(step),
    });
    return {
      enabled: settings.life.enabled,
      now,
      today: today === null ? null : day(today),
      earlier: this.days.filter((d) => d.date !== date).map(day),
    };
  }
}
