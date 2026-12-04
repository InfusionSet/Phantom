import uPlot from 'uplot';
import type { History, LoopTreatment, PhantomEvent } from './api';

/** Marker colours: what Phantom did (hidden from the loop or announced) and what the loop did. */
export const COLORS = {
  glucose: '#2f6fde',
  hidden: '#e8590c',
  announced: '#2b8a3e',
  insulin: '#7048e8',
  carbs: '#2b8a3e',
  /** a disturbance the body drew by itself */
  body: '#f4b183',
  range: 'rgba(47, 158, 68, 0.08)',
};

/** Axis colours follow the page's light or dark theme. */
function axis(): uPlot.Axis {
  const css = getComputedStyle(document.documentElement);
  const muted = css.getPropertyValue('--muted').trim() || '#5d6470';
  const border = css.getPropertyValue('--border').trim() || '#dde1e7';
  return { stroke: muted, grid: { stroke: border, width: 1 }, ticks: { stroke: border, width: 1 } };
}

/** Units for a marker label: at most two decimals, no float noise (0.6000000000000001). */
function units(v: number): string {
  return String(Math.round(v * 100) / 100);
}

const LOW = 70;
const HIGH = 180;

function treatmentTime(t: LoopTreatment): number | undefined {
  if (typeof t.date === 'number') return t.date;
  if (t.created_at !== undefined) {
    const v = Date.parse(t.created_at);
    return Number.isNaN(v) ? undefined : v;
  }
  return undefined;
}

/**
 * Glucose line plus two marker lanes above the plot:
 *  - top lane: what Phantom did to the patient (orange = the loop was not told, green = announced);
 *  - second lane: what the loop did (purple = insulin, green = carbs it recorded).
 */
export class GlucoseChart {
  private plot: uPlot;
  private history: History | undefined;
  private readonly labelStarts = new Map<number, number>();
  private readonly labelEnds = new Map<number, number>();

  constructor(private readonly target: HTMLElement) {
    const opts: uPlot.Options = {
      width: Math.max(300, target.clientWidth),
      height: 340,
      padding: [44, 8, 0, 0],
      scales: { y: { range: [40, 400] } },
      axes: [axis(), { ...axis(), label: 'mg/dL' }],
      series: [
        {},
        {
          label: 'Glucose',
          stroke: COLORS.glucose,
          width: 2,
          points: { show: true, size: 4 },
          spanGaps: false,
        },
      ],
      hooks: {
        drawClear: [(u) => this.drawRange(u)],
        draw: [(u) => this.drawMarkers(u)],
      },
    };
    this.plot = new uPlot(opts, [[], []], target);
    new ResizeObserver(() =>
      this.plot.setSize({ width: Math.max(300, target.clientWidth), height: 340 }),
    ).observe(target);
  }

  update(h: History): void {
    this.history = h;
    const xs = h.readings.map((r) => r.date / 1000);
    const ys = h.readings.map((r) => r.sgv);
    // Always show the whole window, even with few or no readings.
    const data: uPlot.AlignedData = [
      [h.from / 1000, ...xs, h.to / 1000],
      [null, ...ys, null],
    ];
    this.plot.setData(data, false);
    this.plot.setScale('x', { min: h.from / 1000, max: h.to / 1000 });
  }

  private drawRange(u: uPlot): void {
    const ctx = u.ctx;
    const top = u.valToPos(HIGH, 'y', true);
    const bottom = u.valToPos(LOW, 'y', true);
    ctx.save();
    ctx.fillStyle = COLORS.range;
    ctx.fillRect(u.bbox.left, top, u.bbox.width, bottom - top);
    ctx.restore();
  }

  private marker(u: uPlot, t: number, lane: number, color: string, text: string): void {
    const x = u.valToPos(t / 1000, 'x', true);
    if (x < u.bbox.left || x > u.bbox.left + u.bbox.width) return;
    const ctx = u.ctx;
    const pr = uPlot.pxRatio;
    const y = (6 + lane * 18) * pr;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.globalAlpha = 0.25;
    ctx.beginPath();
    ctx.moveTo(x, y + 6 * pr);
    ctx.lineTo(x, u.bbox.top + u.bbox.height);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, y + 6 * pr, 4 * pr, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = `${11 * pr}px system-ui, sans-serif`;
    // Near the right edge, put the label on the left of the marker so it is not cut off.
    const flip = x > u.bbox.left + u.bbox.width - 140 * pr;
    ctx.textAlign = flip ? 'right' : 'left';
    ctx.textBaseline = 'alphabetic';
    const width = ctx.measureText(text).width;
    const start = flip ? x - 7 * pr - width : x + 7 * pr;
    // Skip a label that would run into the previous one in this lane; the dot stays.
    const prevEnd = this.labelEnds.get(lane) ?? -Infinity;
    const prevStart = this.labelStarts.get(lane) ?? Infinity;
    if (start > prevEnd || start + width < prevStart) {
      ctx.fillText(text, flip ? x - 7 * pr : x + 7 * pr, y + 10 * pr);
      this.labelStarts.set(lane, start);
      this.labelEnds.set(lane, start + width);
    }
    ctx.restore();
  }

  private drawMarkers(u: uPlot): void {
    const h = this.history;
    if (h === undefined) return;
    this.labelStarts.clear();
    this.labelEnds.clear();
    for (const e of h.events) this.marker(u, e.at, 0, eventColor(e), eventText(e));
    for (const t of h.loop.treatments) {
      const at = treatmentTime(t);
      // Phantom's own announcements are already in the top lane.
      if (at === undefined || t.app?.toLowerCase() === 'phantom') continue;
      if (t.insulin !== undefined && t.insulin > 0) {
        this.marker(
          u,
          at,
          1,
          COLORS.insulin,
          `${t.isSMB === true ? 'SMB ' : ''}${units(t.insulin)} U`,
        );
      } else if (t.carbs !== undefined && t.carbs > 0) {
        this.marker(u, at, 1, COLORS.carbs, `${units(t.carbs)} g`);
      }
    }
  }
}

export function eventColor(e: PhantomEvent): string {
  if (e.source === 'random') return COLORS.body;
  return e.announced ? COLORS.announced : COLORS.hidden;
}

export function eventText(e: PhantomEvent): string {
  const grams = e.params['grams'];
  return typeof grams === 'number' ? `${e.label} ${grams} g` : e.label;
}
