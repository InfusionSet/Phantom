/**
 * The insulin the patient receives, rebuilt from what the loop recorded in Nightscout
 * (app plan §4.2):
 *
 * - basal: the temp basal covering a moment, else the scheduled basal of the last profile
 *   switch (its percentage and time shift applied), else the profile's default schedule,
 *   else the patient's own basal;
 * - no delivery while an `OpenAPS Offline` record says the pump is disconnected or suspended;
 * - boluses (any record with `insulin` above 0) at their time; an extended (`Combo Bolus`)
 *   bolus spread evenly over its duration.
 *
 * Phantom's own records are ignored: a record Phantom wrote is a message to the loop, not
 * something that happened to the patient.
 */
import type { StoredDoc } from './nightscout.js';
import { utcOffsetMinutes } from './time.js';

const MIN = 60_000;

function num(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

/** A record's time, ms since epoch. */
export function recordTime(d: StoredDoc): number | undefined {
  const date = num(d['date']) ?? num(d['mills']);
  if (date !== undefined) return date;
  const created = typeof d['created_at'] === 'string' ? Date.parse(d['created_at']) : NaN;
  return Number.isNaN(created) ? undefined : created;
}

/** A record's duration, ms (0 when it has none). */
function durationMs(d: StoredDoc): number {
  const ms = num(d['durationInMilliseconds']);
  if (ms !== undefined) return ms;
  return (num(d['duration']) ?? 0) * MIN;
}

export function isOwnRecord(d: StoredDoc): boolean {
  return typeof d['app'] === 'string' && d['app'].toLowerCase() === 'phantom';
}

interface BasalEntry {
  /** seconds after midnight */
  start: number;
  rate: number;
}

function schedule(raw: unknown): BasalEntry[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: BasalEntry[] = [];
  for (const e of raw as Record<string, unknown>[]) {
    const rate = num(e['value']) ?? (typeof e['value'] === 'string' ? Number(e['value']) : NaN);
    let start = num(e['timeAsSeconds']);
    if (start === undefined && typeof e['time'] === 'string') {
      const [h, m] = e['time'].split(':').map(Number);
      start = (h ?? 0) * 3600 + (m ?? 0) * 60;
    }
    if (start !== undefined && Number.isFinite(rate)) out.push({ start, rate });
  }
  out.sort((a, b) => a.start - b.start);
  return out.length > 0 ? out : undefined;
}

function rateAt(entries: BasalEntry[], secondOfDay: number): number {
  let rate = entries[0]?.rate ?? 0;
  for (const e of entries) if (e.start <= secondOfDay) rate = e.rate;
  return rate;
}

interface Switch {
  at: number;
  end: number;
  entries: BasalEntry[];
  percentage: number;
  timeshift: number;
}

interface Segment {
  at: number;
  end: number;
}

interface TempBasal extends Segment {
  absolute: number | undefined;
  percent: number | undefined;
}

export interface InsulinPlan {
  /** Basal delivered at a moment, U/h. */
  basalAt(ms: number): number;
  /** Boluses whose time falls in [from, to), U each, with their times. */
  boluses(from: number, to: number): { at: number; units: number }[];
  /** Where the scheduled basal comes from, for the UI. */
  readonly source: 'profile switch' | 'profile' | 'patient';
}

/** The basal schedule of a profile document (the profile collection's default store). */
function profileSchedule(profile: StoredDoc | undefined): BasalEntry[] | undefined {
  if (profile === undefined) return undefined;
  const store = profile['store'];
  if (typeof store !== 'object' || store === null) return undefined;
  const name = typeof profile['defaultProfile'] === 'string' ? profile['defaultProfile'] : '';
  const def = (store as Record<string, Record<string, unknown> | undefined>)[name];
  return schedule(def?.['basal']);
}

export function planFromRecords(
  treatments: readonly StoredDoc[],
  profile: StoredDoc | undefined,
  patientBasal: number,
  timeZone: string,
): InsulinPlan {
  const switches: Switch[] = [];
  const temps: TempBasal[] = [];
  const offline: Segment[] = [];
  const extended: (Segment & { rate: number })[] = [];
  const boluses: { at: number; units: number }[] = [];
  const pumpIds = new Set<string>();

  for (const d of treatments) {
    if (isOwnRecord(d) || d['isValid'] === false) continue;
    const at = recordTime(d);
    if (at === undefined) continue;
    const type = typeof d['eventType'] === 'string' ? d['eventType'] : '';
    const dur = durationMs(d);
    switch (type) {
      case 'Profile Switch': {
        let entries: BasalEntry[] | undefined;
        if (typeof d['profileJson'] === 'string') {
          try {
            entries = schedule((JSON.parse(d['profileJson']) as Record<string, unknown>)['basal']);
          } catch {
            entries = undefined;
          }
        }
        if (entries !== undefined) {
          switches.push({
            at,
            end: dur > 0 ? at + dur : Infinity,
            entries,
            percentage: num(d['percentage']) ?? 100,
            timeshift: num(d['timeshift']) ?? 0,
          });
        }
        continue;
      }
      case 'Temp Basal':
        temps.push({
          at,
          end: at + dur,
          absolute: num(d['absolute']) ?? num(d['rate']),
          percent: num(d['percent']),
        });
        continue;
      case 'OpenAPS Offline': {
        const why = `${String(d['reason'] ?? '')} ${String(d['mode'] ?? '')}`.toLowerCase();
        if (/disconnect|suspend/.test(why))
          offline.push({ at, end: dur > 0 ? at + dur : Infinity });
        continue;
      }
      case 'Combo Bolus': {
        const units = num(d['enteredinsulin']) ?? 0;
        if (units > 0 && dur > 0)
          extended.push({ at, end: at + dur, rate: units / (dur / 3_600_000) });
        break; // an immediate part may also be in `insulin`
      }
    }
    const insulin = num(d['insulin']);
    if (insulin !== undefined && insulin > 0) {
      const pumpId = d['pumpId'];
      if (pumpId !== undefined && pumpId !== null) {
        const key = String(pumpId);
        if (pumpIds.has(key)) continue;
        pumpIds.add(key);
      }
      boluses.push({ at, units: insulin });
    }
  }
  switches.sort((a, b) => b.at - a.at);
  temps.sort((a, b) => a.at - b.at);
  boluses.sort((a, b) => a.at - b.at);
  const defaultEntries = profileSchedule(profile);
  const source = switches.length > 0 ? 'profile switch' : defaultEntries ? 'profile' : 'patient';

  const secondOfDay = (ms: number): number => {
    const local = ms + utcOffsetMinutes(timeZone, ms) * MIN;
    return (((local % 86_400_000) + 86_400_000) % 86_400_000) / 1000;
  };

  const scheduled = (ms: number): number => {
    const sw = switches.find((s) => s.at <= ms && ms < s.end);
    if (sw !== undefined) {
      const sec = (((secondOfDay(ms) - sw.timeshift * 3600) % 86_400) + 86_400) % 86_400;
      return (rateAt(sw.entries, sec) * sw.percentage) / 100;
    }
    if (defaultEntries !== undefined) return rateAt(defaultEntries, secondOfDay(ms));
    return patientBasal;
  };

  return {
    source,
    basalAt(ms: number): number {
      if (offline.some((o) => o.at <= ms && ms < o.end)) return 0;
      let rate = scheduled(ms);
      // the latest temp basal started at or before ms; a later one ends an earlier one
      let temp: TempBasal | undefined;
      for (const t of temps) {
        if (t.at <= ms) temp = t;
        else break;
      }
      if (temp !== undefined && ms < temp.end) {
        if (temp.absolute !== undefined) rate = temp.absolute;
        else if (temp.percent !== undefined) rate = rate * (1 + temp.percent / 100);
      }
      for (const e of extended) if (e.at <= ms && ms < e.end) rate += e.rate;
      return Math.max(0, rate);
    },
    boluses(from: number, to: number) {
      return boluses.filter((b) => b.at >= from && b.at < to);
    },
  };
}
