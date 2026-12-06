const formatters = new Map<string, Intl.DateTimeFormat>();

function formatter(timeZone: string): Intl.DateTimeFormat {
  let f = formatters.get(timeZone);
  if (f === undefined) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
    });
    formatters.set(timeZone, f);
  }
  return f;
}

/** Minutes east of UTC for `timeZone` at `date`, as Nightscout's `utcOffset` wants. */
export function utcOffsetMinutes(timeZone: string, date: number): number {
  const parts = formatter(timeZone).formatToParts(new Date(date));
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value);
  const asUtc = Date.UTC(
    get('year'),
    get('month') - 1,
    get('day'),
    get('hour'),
    get('minute'),
    get('second'),
  );
  return Math.round((asUtc - Math.floor(date / 1000) * 1000) / 60_000);
}

/** Local minutes after midnight in `timeZone` at `date`. */
export function minuteOfDay(timeZone: string, date: number): number {
  const local = date + utcOffsetMinutes(timeZone, date) * 60_000;
  return Math.floor((((local % 86_400_000) + 86_400_000) % 86_400_000) / 60_000);
}

/** The local calendar date in `timeZone` at `date`, as "YYYY-MM-DD" and its parts. */
export function localDate(
  timeZone: string,
  date: number,
): { key: string; year: number; month: number; day: number } {
  const parts = formatter(timeZone).formatToParts(new Date(date));
  const get = (t: string): number => Number(parts.find((p) => p.type === t)?.value);
  const year = get('year');
  const month = get('month');
  const day = get('day');
  const key = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return { key, year, month, day };
}

/**
 * The time (ms) of local minute `minute` of the local day whose midnight is `midnight`. Corrected
 * for a change to or from summer time during the day, so 18:30 stays 18:30 on the clock.
 */
export function localTime(timeZone: string, midnight: number, minute: number): number {
  const naive = midnight + minute * 60_000;
  return (
    naive + (utcOffsetMinutes(timeZone, midnight) - utcOffsetMinutes(timeZone, naive)) * 60_000
  );
}

/** The time (ms) of the local midnight that starts the day `date` falls in. */
export function localMidnight(timeZone: string, date: number): number {
  const t = Math.floor(date / 60_000) * 60_000;
  const guess = t - minuteOfDay(timeZone, t) * 60_000;
  return guess + (utcOffsetMinutes(timeZone, t) - utcOffsetMinutes(timeZone, guess)) * 60_000;
}
