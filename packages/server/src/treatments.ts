/**
 * The Nightscout treatments Phantom writes for what the patient does, and what each daily-life
 * step does to the body, Phantom's log and Nightscout.
 *
 * What AndroidAPS does with them (docs/design.md §2.9): a treatment with a non-zero `carbs` field
 * becomes a carb entry, whatever its `eventType`, when AndroidAPS accepts carbs from Nightscout. So
 * only food the loop is told about carries `carbs`; food it is not told about goes in a `Note`
 * whose text alone says what was eaten. `Exercise` and `Note` become therapy events, which no
 * loop algorithm doses from.
 */
import type { PlannedStep } from './life.js';
import { utcOffsetMinutes } from './time.js';

/** The `app` field on everything Phantom writes to Nightscout. */
export const APP_NAME = 'phantom';

function base(at: number, notes: string, timeZone: string): Record<string, unknown> {
  return {
    date: at,
    created_at: new Date(at).toISOString(),
    utcOffset: utcOffsetMinutes(timeZone, at),
    app: APP_NAME,
    enteredBy: 'Phantom',
    notes,
  };
}

/** Carbs the loop is told about: a carb entry, as the Eat button's "tell the loop" writes. */
export function carbTreatment(
  at: number,
  grams: number,
  notes: string,
  timeZone: string,
): Record<string, unknown> {
  return { ...base(at, notes, timeZone), eventType: 'Carb Correction', carbs: grams };
}

/** A treatment with no carbs and no insulin: `Note`, or `Exercise` with its length in minutes. */
export function plainTreatment(
  eventType: 'Note' | 'Exercise',
  at: number,
  notes: string,
  timeZone: string,
  duration?: number,
): Record<string, unknown> {
  return {
    ...base(at, notes, timeZone),
    eventType,
    ...(duration !== undefined ? { duration } : {}),
  };
}

type Writer = (at: number, notes: string, timeZone: string) => Record<string, unknown>;

/** What one daily-life step does. */
export interface LifeEvent {
  /** The event's kind in Phantom's log (an action's kind where it is one). */
  kind: string;
  /** For the log: what happened, in numbers. */
  params: Record<string, number | string>;
  /** Told to the loop as carbs it can use. */
  announced: boolean;
  /** The action parameters for the body, when the body is changed. */
  body?: Record<string, number | string>;
  /** The treatment's notes text (the event's id is added to it). */
  note: string;
  /** The Nightscout treatment, when one is written. */
  nightscout?: Writer;
}

const lower = (s: string): string => s.charAt(0).toLowerCase() + s.slice(1);

/**
 * How a step reaches the body, the log and Nightscout. `notes` is the mode's setting: write a
 * `Note` for what the loop is not told (food not entered, waking, bed, stress, illness).
 */
export function lifeEvent(ps: PlannedStep, notes: boolean): LifeEvent {
  const s = ps.step;
  const prefix = 'Phantom daily life:';
  const note: Writer = (at, n, tz) => plainTreatment('Note', at, n, tz);
  switch (s.kind) {
    case 'wake':
    case 'sleep': {
      const text = `${prefix} ${lower(s.label)}`;
      return {
        kind: s.kind,
        params: {},
        announced: false,
        note: text,
        ...(notes ? { nightscout: note } : {}),
      };
    }
    case 'eat': {
      const body = { grams: s.grams, type: s.type };
      const what = `${prefix} ${lower(s.label)}, ${s.grams} g ${s.type === 'high-fat' ? 'high-fat ' : ''}eaten`;
      if (s.entry === 'on-time' && s.entered !== undefined) {
        const entered = s.entered;
        return {
          kind: 'meal',
          params: { ...body, meal: s.meal, entry: 'on-time', entered },
          announced: true,
          body,
          note: `${what}, ${entered} g entered`,
          nightscout: (at, n, tz) => carbTreatment(at, entered, n, tz),
        };
      }
      const late = s.entry === 'late' && s.entered !== undefined;
      const text = late
        ? `${what}, not entered yet (${s.entered} g entered ${s.delay} min later)`
        : `${what}, never entered: the loop is not told`;
      return {
        kind: 'carbs',
        params: {
          ...body,
          meal: s.meal,
          entry: s.entry,
          ...(late ? { entered: s.entered as number, delay: s.delay ?? 0 } : {}),
        },
        announced: false,
        body,
        note: text,
        ...(notes ? { nightscout: note } : {}),
      };
    }
    case 'entry': {
      const grams = s.grams;
      return {
        kind: 'carb_entry',
        params: { grams, delay: s.delay },
        announced: true,
        note: `${prefix} ${lower(s.label)}, ${grams} g, ${s.delay} min after eating`,
        nightscout: (at, n, tz) => carbTreatment(at, grams, n, tz),
      };
    }
    case 'exercise': {
      const minutes = s.minutes;
      return {
        kind: 'exercise',
        params: { minutes, intensity: s.intensity, severity: s.severity, activity: s.activity },
        announced: false,
        body: { minutes, intensity: s.intensity, severity: s.severity },
        note: `${prefix} ${lower(s.label)}, ${minutes} min, ${s.intensity}`,
        nightscout: (at, n, tz) => plainTreatment('Exercise', at, n, tz, minutes),
      };
    }
    case 'stress': {
      const text = `${prefix} ${lower(s.label)}, ${s.minutes} min`;
      const params = { minutes: s.minutes, severity: s.severity };
      return {
        kind: 'stress',
        params,
        announced: false,
        body: params,
        note: text,
        ...(notes ? { nightscout: note } : {}),
      };
    }
    case 'illness': {
      const text = `${prefix} ${lower(s.label)}, for about ${s.hours} h`;
      const params = { hours: s.hours, severity: s.severity };
      return {
        kind: 'illness',
        params,
        announced: false,
        body: params,
        note: text,
        ...(notes ? { nightscout: note } : {}),
      };
    }
  }
}
