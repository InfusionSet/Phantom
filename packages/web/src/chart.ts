import uPlot from 'uplot';
import type { History, LoopTreatment, PhantomEvent } from './api';
import { kindName } from './catalog';
import { clock, num } from './dom';

const LOW = 70;
const HIGH = 180;

/** The chart's colours come from the page's CSS variables, so it follows light and dark. */
interface Palette {
  sensor: string;
  blood: string;
  muted: string;
  border: string;
  secret: string;
  told: string;
  loop: string;
  low: string;
  high: string;
  range: string;
}

function palette(): Palette {
  const css = getComputedStyle(document.documentElement);
  const v = (name: string, fallback: string): string =>
    css.getPropertyValue(name).trim() || fallback;
  return {
    sensor: v('--accent', '#6246ea'),
    blood: v('--blood', '#8a93a3'),
    muted: v('--muted', '#5d6470'),
    border: v('--border', '#dde1e7'),
    secret: v('--secret', '#d9480f'),
    told: v('--told', '#2b8a3e'),
    loop: v('--loop', '#1c7ed6'),
    low: v('--low', '#e03131'),
    high: v('--high', '#e67700'),
    range: v('--range', 'rgba(47, 158, 68, 0.09)'),
  };
}

export function treatmentTime(t: LoopTreatment): number | undefined {
  if (typeof t.date === 'number') return t.date;
  if (t.created_at !== undefined) {
    const v = Date.parse(t.created_at);
    return Number.isNaN(v) ? undefined : v;
  }
  return undefined;
}

/** Phantom writes its announced carbs to Nightscout itself; those are not the loop's doing. */
export function isPhantoms(t: LoopTreatment): boolean {
  return t.app?.toLowerCase() === 'phantom';
}

export interface Hover {
  at: number;
  sensor: number | null;
  blood: number | null;
}

function top(readings: History['readings']): number {
  let max = 0;
  for (const r of readings) max = Math.max(max, r.sgv, r.plasma ?? 0);
  return Math.max(250, Math.ceil((max + 15) / 50) * 50);
}

interface Mark {
  at: number;
  color: string;
  text: string;
  /** A ring instead of a dot: the body did it by itself. */
  ring: boolean;
}

/**
 * The sensor's line (what the loop sees), the real blood glucose under it (what the loop cannot
 * see), and two rows of markers above the plot:
 *  - "Patient": what happened to the patient. Orange: the loop was not told. Green: it was.
 *    A ring instead of a dot: the body did it by itself.
 *  - "Loop": what the loop did (insulin it gave, carbs it recorded).
 */
export class GlucoseChart {
  private plot: uPlot | undefined;
  private history: History | undefined;
  private colors = palette();

  constructor(
    private readonly target: HTMLElement,
    private readonly onHover: (h: Hover | null) => void,
  ) {
    this.build();
    new ResizeObserver(() => this.plot?.setSize(this.size())).observe(target);
    // Follow a switch between light and dark while the page is open.
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      this.colors = palette();
      this.build();
      if (this.history !== undefined) this.update(this.history);
    });
  }

  private size(): { width: number; height: number } {
    const width = Math.max(280, this.target.clientWidth);
    return { width, height: width < 560 ? 250 : 320 };
  }

  private build(): void {
    this.plot?.destroy();
    const c = this.colors;
    const axis = (): uPlot.Axis => ({
      stroke: c.muted,
      grid: { stroke: c.border, width: 1 },
      ticks: { stroke: c.border, width: 1 },
      font: '11px system-ui, sans-serif',
    });
    const opts: uPlot.Options = {
      ...this.size(),
      padding: [54, 22, 0, 0],
      legend: { show: false },
      cursor: { y: false, drag: { x: false, y: false } },
      scales: { y: { auto: false, range: [40, 250] } },
      axes: [
        // Times as the rest of the page writes them (the browser's 12 or 24 hour clock).
        { ...axis(), values: (_u, splits) => splits.map((s) => clock(s * 1000)) },
        { ...axis(), size: 44 },
      ],
      series: [
        {},
        {
          label: 'Sensor',
          stroke: c.sensor,
          width: 2,
          points: { show: true, size: 4, fill: c.sensor },
          spanGaps: false,
        },
        {
          label: 'Blood',
          stroke: c.blood,
          width: 1.5,
          dash: [5, 4],
          points: { show: false },
          spanGaps: false,
        },
      ],
      hooks: {
        drawClear: [(u) => this.drawRange(u)],
        draw: [(u) => this.drawMarkers(u)],
        setCursor: [(u) => this.hover(u)],
      },
    };
    this.plot = new uPlot(opts, [[], [], []], this.target);
  }

  update(h: History): void {
    this.history = h;
    const xs = h.readings.map((r) => r.date / 1000);
    // Always show the whole window, even with few or no readings.
    const data: uPlot.AlignedData = [
      [h.from / 1000, ...xs, h.to / 1000],
      [null, ...h.readings.map((r) => r.sgv), null],
      [null, ...h.readings.map((r) => r.plasma ?? null), null],
    ];
    this.plot?.batch(() => {
      this.plot?.setData(data, false);
      this.plot?.setScale('x', { min: h.from / 1000, max: h.to / 1000 });
      // From 40 up to at least 250, and higher when the patient goes there.
      this.plot?.setScale('y', { min: 40, max: top(h.readings) });
    });
  }

  private hover(u: uPlot): void {
    const i = u.cursor.idx;
    const t = i === null || i === undefined ? undefined : u.data[0][i];
    if (i === null || i === undefined || t === undefined || (u.cursor.left ?? -1) < 0) {
      this.onHover(null);
      return;
    }
    const sensor = u.data[1]?.[i] ?? null;
    const blood = u.data[2]?.[i] ?? null;
    if (sensor === null && blood === null) {
      this.onHover(null);
      return;
    }
    this.onHover({ at: t * 1000, sensor, blood });
  }

  /** The target range as a band, with its edges as faint lines. */
  private drawRange(u: uPlot): void {
    const ctx = u.ctx;
    const hi = u.valToPos(HIGH, 'y', true);
    const lo = u.valToPos(LOW, 'y', true);
    ctx.save();
    ctx.fillStyle = this.colors.range;
    ctx.fillRect(u.bbox.left, hi, u.bbox.width, lo - hi);
    ctx.lineWidth = uPlot.pxRatio;
    ctx.setLineDash([2 * uPlot.pxRatio, 4 * uPlot.pxRatio]);
    ctx.globalAlpha = 0.6;
    for (const [y, color] of [
      [hi, this.colors.high],
      [lo, this.colors.low],
    ] as const) {
      ctx.strokeStyle = color;
      ctx.beginPath();
      ctx.moveTo(u.bbox.left, y);
      ctx.lineTo(u.bbox.left + u.bbox.width, y);
      ctx.stroke();
    }
    ctx.restore();
  }

  private laneY(lane: number): number {
    return (2 + lane * 20) * uPlot.pxRatio;
  }

  /** Draws one row's markers, then puts a label on as many as there is room for. */
  private drawLane(u: uPlot, lane: number, marks: Mark[]): void {
    const ctx = u.ctx;
    const pr = uPlot.pxRatio;
    const y = this.laneY(lane);
    const left = u.bbox.left;
    const right = u.bbox.left + u.bbox.width;
    const shown = marks
      .map((m) => ({ ...m, x: u.valToPos(m.at / 1000, 'x', true) }))
      .filter((m) => m.x >= left && m.x <= right);
    ctx.save();
    for (const m of shown) {
      ctx.strokeStyle = m.color;
      ctx.globalAlpha = 0.3;
      ctx.lineWidth = pr;
      ctx.beginPath();
      ctx.moveTo(m.x, y + 10 * pr);
      ctx.lineTo(m.x, u.bbox.top + u.bbox.height);
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.beginPath();
      ctx.arc(m.x, y + 6 * pr, (m.ring ? 3.5 : 4) * pr, 0, Math.PI * 2);
      if (m.ring) {
        ctx.lineWidth = 1.75 * pr;
        ctx.stroke();
      } else {
        ctx.fillStyle = m.color;
        ctx.fill();
      }
    }
    // A label goes to the right of its dot, or to the left when that is taken, and is left out
    // when neither side has room: it never covers a dot or another label. What somebody did is
    // placed before what the body did by itself, the newest first. The list under the chart
    // names everything.
    const taken: [number, number][] = shown.map((m) => [m.x - 7 * pr, m.x + 7 * pr]);
    const fits = (from: number, to: number): boolean =>
      from >= left && to <= right + 18 * pr && taken.every(([s, e]) => to < s || from > e);
    ctx.font = `${11 * pr}px system-ui, sans-serif`;
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    const order = [...shown].sort((p, q) => Number(p.ring) - Number(q.ring) || q.x - p.x);
    for (const m of order) {
      const width = ctx.measureText(m.text).width;
      const after = m.x + 9 * pr;
      const before = m.x - 9 * pr - width;
      const from = fits(after, after + width)
        ? after
        : fits(before, before + width)
          ? before
          : undefined;
      if (from === undefined) continue;
      ctx.fillStyle = m.color;
      ctx.fillText(m.text, from, y + 10 * pr);
      taken.push([from - 4 * pr, from + width + 4 * pr]);
    }
    ctx.restore();
  }

  private drawMarkers(u: uPlot): void {
    const h = this.history;
    if (h === undefined) return;
    const ctx = u.ctx;
    const pr = uPlot.pxRatio;
    // Name the two rows in the gutter on the left.
    ctx.save();
    ctx.fillStyle = this.colors.muted;
    ctx.font = `${10 * pr}px system-ui, sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText('Patient', 2 * pr, this.laneY(0) + 10 * pr);
    ctx.fillText('Loop', 2 * pr, this.laneY(1) + 10 * pr);
    ctx.restore();
    this.drawLane(
      u,
      0,
      h.events.map((e) => ({
        at: e.at,
        color: e.announced ? this.colors.told : this.colors.secret,
        text: eventText(e, true),
        ring: e.source === 'random',
      })),
    );
    const loop: Mark[] = [];
    for (const t of h.loop.treatments) {
      const at = treatmentTime(t);
      // Phantom's own announcements are already in the top row.
      if (at === undefined || isPhantoms(t)) continue;
      const color = this.colors.loop;
      if (t.insulin !== undefined && t.insulin > 0) {
        loop.push({ at, color, text: `${num(t.insulin)} U`, ring: false });
      } else if (t.carbs !== undefined && t.carbs > 0) {
        loop.push({ at, color, text: `${num(t.carbs)} g`, ring: false });
      }
    }
    this.drawLane(u, 1, loop);
  }
}

/** Names short enough to sit beside a dot on the chart. */
const SHORT: Record<string, string> = {
  activity: 'Walk',
  cycle: 'Cycle',
  dawn: 'Dawn rise',
  digestion: 'Digestion',
  egp: 'Liver output',
  sensitivity: 'Sensitivity',
};

export function eventText(e: PhantomEvent, short = false): string {
  const grams = e.params['grams'];
  const name =
    e.source === 'life'
      ? e.label
      : ((short ? SHORT[e.kind] : undefined) ?? kindName(e.kind, e.label));
  return typeof grams === 'number' ? `${name} ${num(grams, 1)} g` : name;
}

export function hoverText(h: Hover): string {
  const parts = [clock(h.at)];
  if (h.sensor !== null) parts.push(`sensor ${Math.round(h.sensor)}`);
  if (h.blood !== null) parts.push(`blood ${Math.round(h.blood)}`);
  return parts.join(' · ');
}
