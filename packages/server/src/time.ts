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
