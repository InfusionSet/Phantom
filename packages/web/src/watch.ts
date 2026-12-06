/**
 * Watch: the glucose chart, the loop's picture against the truth, what the body is doing right
 * now, and what happened. Nothing here changes the patient except cancelling a disturbance.
 */
import {
  api,
  type Disturbances,
  type History,
  type InForce,
  type LinkStatus,
  type LoopTreatment,
  type PatientNow,
  type PhantomEvent,
  type State,
} from './api';
import { kindName, paramText, strengthWord } from './catalog';
import { GlucoseChart, hoverText, isPhantoms, treatmentTime } from './chart';
import { $, ago, button, clock, duration, fill, h, mgdl, num, pct, toast, when } from './dom';

const PATTERN_WORDS: Record<string, string> = {
  hhh: 'the same all day',
  hhl: 'resistant in the evening and at night',
  hlh: 'resistant in the afternoon',
  hll: 'resistant from late morning to the next night',
  lhh: 'resistant in the morning',
  lhl: 'resistant in the morning, and in the evening and at night',
  llh: 'resistant from morning to late afternoon',
};

export function patternWords(pattern: string): string {
  return PATTERN_WORDS[pattern] ?? pattern;
}

function arrow(direction: string): string {
  const arrows: Record<string, string> = {
    DoubleUp: '⇈',
    SingleUp: '↑',
    FortyFiveUp: '↗',
    Flat: '→',
    FortyFiveDown: '↘',
    SingleDown: '↓',
    DoubleDown: '⇊',
  };
  return arrows[direction] ?? '';
}

function trendWords(direction: string): string {
  const words: Record<string, string> = {
    DoubleUp: 'rising very fast',
    SingleUp: 'rising fast',
    FortyFiveUp: 'rising',
    Flat: 'steady',
    FortyFiveDown: 'falling',
    SingleDown: 'falling fast',
    DoubleDown: 'falling very fast',
  };
  return words[direction] ?? '';
}

function rangeWord(v: number): { word: string; cls: string } {
  if (v < 54) return { word: 'very low', cls: 'low' };
  if (v < 70) return { word: 'low', cls: 'low' };
  if (v <= 180) return { word: 'in range', cls: 'ok' };
  if (v <= 250) return { word: 'high', cls: 'high' };
  return { word: 'very high', cls: 'high' };
}

/** A multiplier in words: "92 %" plus which way it leans. */
function lean(factor: number, below: string, above: string): string {
  if (factor < 0.97) return below;
  if (factor > 1.03) return above;
  return 'normal';
}

/** A slow random walk (an offset to ln sensitivity) as a signed percentage. */
function walkPct(u: number): string {
  const p = Math.round((Math.exp(u) - 1) * 100);
  return `${p > 0 ? '+' : ''}${p} %`;
}

type Filter = 'all' | 'patient' | 'loop';

interface Row {
  at: number;
  who: 'patient' | 'loop';
  node: HTMLElement;
}

export class Watch {
  private readonly chart: GlucoseChart;
  private filter: Filter = 'all';
  private basals = false;
  private showAll = false;
  private history: History | undefined;
  private lastLoopAt: number | null = null;
  private aaps = 'AndroidAPS: …';
  private aapsOk = false;

  constructor(
    private readonly openTab: (tab: string) => void,
    private readonly refresh: () => Promise<void>,
  ) {
    this.chart = new GlucoseChart($('chart'), (hover) => {
      $('hover').textContent = hover === null ? '' : hoverText(hover);
    });
    for (const b of document.querySelectorAll<HTMLButtonElement>('#timeline-filter button')) {
      b.addEventListener('click', () => {
        this.filter = (b.dataset['filter'] ?? 'all') as Filter;
        for (const o of document.querySelectorAll('#timeline-filter button')) {
          o.setAttribute('aria-pressed', String(o === b));
        }
        this.timeline();
      });
    }
    const basals = $('timeline-basals') as HTMLInputElement;
    basals.addEventListener('change', () => {
      this.basals = basals.checked;
      this.timeline();
    });
  }

  /** The AndroidAPS pill in the health row; the AndroidAPS panel tells us. */
  setAaps(text: string, ok: boolean): void {
    this.aaps = text;
    this.aapsOk = ok;
  }

  showState(s: State): void {
    this.now(s);
    this.body(s.patient);
    this.health(s.nightscout, s);
  }

  showHistory(hist: History, s: State): void {
    this.history = hist;
    this.chart.update(hist);
    const empty = $('chart-empty');
    empty.hidden = hist.readings.length > 0;
    if (hist.readings.length === 0) {
      empty.textContent = !s.running
        ? s.latest === null
          ? 'The patient has not started yet. Press Start, at the top, and the first reading comes within 5 minutes.'
          : 'The patient is paused, and this window has no readings. Press Resume, at the top.'
        : `No readings in this window yet. The sensor reads every 5 minutes: the next one comes at ${clock(Math.ceil(Date.now() / 300_000) * 300_000)}.`;
    }
    this.lastLoopAt = hist.loop.devicestatus.at(-1)?.date ?? null;
    this.compare(hist, s);
    this.timeline();
    this.health(s.nightscout, s);
  }

  // ---------------------------------------------------------------- the number

  private now(s: State): void {
    const value = $('now-value');
    const sub = $('now-sub');
    const badge = $('now-range');
    const r = s.latest;
    value.classList.toggle('none', r === null);
    if (r === null) {
      value.textContent = '–';
      $('now-arrow').textContent = '';
      badge.hidden = true;
      sub.textContent = s.running
        ? 'Waiting for the first sensor reading.'
        : 'Not started: the sensor is not reading.';
    } else {
      value.textContent = String(r.sgv);
      $('now-arrow').textContent = arrow(r.direction);
      const range = rangeWord(r.sgv);
      badge.hidden = false;
      badge.textContent = range.word;
      badge.className = `badge ${range.cls}`;
      const stale = Date.now() - r.date > 11 * 60_000;
      const trend = trendWords(r.direction);
      sub.textContent = `Sensor reading at ${clock(r.date)}${trend !== '' ? `, ${trend}` : ''}${stale ? ` (${ago(r.date)})` : ''}`;
      sub.classList.toggle('warn', stale);
    }
    const blood = $('blood-value');
    blood.textContent = s.patient === null ? '–' : String(Math.round(s.patient.plasma));
  }

  // ---------------------------------------------------------------- health row

  private health(n: LinkStatus, s: State): void {
    const pill = (text: string, cls: string, tab: string): HTMLElement => {
      const b = h('button', { type: 'button', class: `pill ${cls}` }, h('i', {}), text);
      b.addEventListener('click', () => this.openTab(tab));
      return b;
    };
    const pills: HTMLElement[] = [];
    if (!n.configured) {
      pills.push(pill('Nightscout: not set up', 'off', 'connect'));
    } else {
      const lastGood = Math.max(n.lastUploadAt ?? 0, n.lastPullAt ?? 0, n.lastCheckAt ?? 0);
      const failing = n.lastError !== null && n.lastError.at >= lastGood - 1000;
      if (failing) pills.push(pill('Nightscout: problem', 'bad', 'connect'));
      else if (n.serverVersion === null)
        pills.push(pill('Nightscout: not checked yet', 'off', 'connect'));
      else if (n.queued > 3)
        pills.push(pill(`Nightscout: ${n.queued} readings waiting`, 'warn', 'connect'));
      else pills.push(pill('Nightscout: connected', 'ok', 'connect'));
    }
    if (n.configured) {
      const at = this.lastLoopAt;
      if (at === null) pills.push(pill('Loop: no reports', 'off', 'connect'));
      else if (s.now - at > 16 * 60_000)
        pills.push(pill(`Loop: quiet for ${duration((s.now - at) / 60_000)}`, 'warn', 'connect'));
      else pills.push(pill(`Loop: reported ${ago(at, s.now)}`, 'ok', 'connect'));
    }
    pills.push(pill(this.aaps, this.aapsOk ? 'ok' : 'off', 'connect'));
    $('health').replaceChildren(...pills);
  }

  // ---------------------------------------------------------------- loop against truth

  private compare(hist: History, s: State): void {
    const last = hist.loop.devicestatus.at(-1);
    const p = s.patient;
    const target = $('compare');
    const cell = (main: string, sub?: string): HTMLElement =>
      h(
        'div',
        { class: 'cmp-cell' },
        h('strong', {}, main),
        sub !== undefined ? h('span', {}, sub) : null,
      );
    const none = (): HTMLElement => h('div', { class: 'cmp-cell none' }, '–');

    const rows: HTMLElement[] = [
      h('div', { class: 'cmp-head' }),
      h('div', { class: 'cmp-head loop' }, 'The loop thinks'),
      h('div', { class: 'cmp-head truth' }, 'Really'),

      h('div', { class: 'cmp-label' }, 'Glucose'),
      s.latest !== null
        ? cell(
            mgdl(s.latest.sgv),
            last !== undefined && last.eventualBG !== null
              ? `the sensor. It forecasts ${mgdl(last.eventualBG)}`
              : 'the sensor reading',
          )
        : none(),
      p !== null ? cell(mgdl(p.plasma), 'in the blood') : none(),

      h('div', { class: 'cmp-label' }, 'Carbs still to absorb'),
      last !== undefined && last.cob !== null ? cell(`${num(last.cob, 1)} g`, 'its COB') : none(),
      p !== null
        ? cell(
            `${num(p.carbs.inGutGrams, 1)} g`,
            p.carbs.absorbingGramsPerMinute > 0
              ? `in the gut, absorbing ${num(p.carbs.absorbingGramsPerMinute * 60, 1)} g an hour`
              : 'in the gut',
          )
        : none(),

      h('div', { class: 'cmp-label' }, 'Insulin still to act'),
      last !== undefined && last.iob !== null
        ? cell(`${num(last.iob)} U`, 'its IOB, basal left out')
        : none(),
      p !== null
        ? cell(`${num(p.insulin.depotUnits)} U`, 'under the skin, basal included')
        : none(),

      h('div', { class: 'cmp-label' }, 'Basal'),
      last !== undefined && typeof last.enactedRate === 'number'
        ? cell(`${num(last.enactedRate)} U/h`, 'the rate it last set')
        : none(),
      p !== null ? cell(`${num(p.insulin.basalNow)} U/h`, basalSource(p)) : none(),
    ];
    const note =
      last === undefined
        ? h(
            'p',
            { class: 'empty' },
            s.nightscout.configured
              ? 'The loop has not reported in this window. Phantom reads its reports from Nightscout, so check that AndroidAPS uploads there and uses Nightscout as its glucose source.'
              : 'No Nightscout, so no loop: Phantom runs on its own. See Connect.',
          )
        : h(
            'p',
            { class: 'muted small' },
            `The loop last reported at ${clock(last.date)} (${ago(last.date, s.now)}).`,
          );
    const why =
      last !== undefined && typeof last.reason === 'string' && last.reason !== ''
        ? h(
            'details',
            { class: 'more' },
            h('summary', {}, 'Why it did what it did, in its own words'),
            h('p', { class: 'reason' }, last.reason),
          )
        : null;
    fill(target, h('div', { class: 'cmp' }, ...rows), note, why);
  }

  // ---------------------------------------------------------------- the body now

  private body(p: PatientNow | null): void {
    const meters = $('meters');
    const why = $('body-why');
    if (p === null) {
      meters.replaceChildren(
        h(
          'p',
          { class: 'empty' },
          'The patient is not ready yet. Phantom makes no readings until it is.',
        ),
      );
      why.replaceChildren();
      return;
    }
    const m = p.modifiers;
    const meter = (label: string, value: string, word: string, off: boolean): HTMLElement =>
      h(
        'div',
        { class: `meter${off ? ' off' : ''}` },
        h('span', { class: 'meter-label' }, label),
        h('strong', {}, value),
        h('span', { class: 'meter-word' }, word),
      );
    const list: HTMLElement[] = [
      meter(
        'Insulin works at',
        pct(m.sensitivity),
        lean(m.sensitivity, 'resistant', 'sensitive'),
        Math.abs(m.sensitivity - 1) > 0.03,
      ),
      meter(
        'Liver puts out',
        pct(m.liver),
        lean(m.liver, 'less glucose', 'more glucose'),
        Math.abs(m.liver - 1) > 0.03,
      ),
      meter(
        'Insulin getting through',
        pct(m.absorbed),
        m.absorbed < 0.97 ? 'site trouble' : 'all of it',
        m.absorbed < 0.97,
      ),
    ];
    if (Math.abs(m.site - 1) > 0.03) {
      list.push(
        meter(
          'Site absorption time',
          pct(m.site),
          m.site > 1 ? 'slower than normal' : 'faster than normal',
          true,
        ),
      );
    }
    if (m.extraUptake > 0) list.push(meter('Activity', 'on', 'burning extra glucose', true));
    meters.replaceChildren(...list);

    const d = p.drift;
    const lines: [string, string][] = p.deterministic
      ? [['Test mode', 'Nothing varies by itself: only what you do changes the patient.']]
      : [
          ['Time of day', `${pct(d.patternNow)} (this patient is ${patternWords(d.pattern)})`],
          [
            'Dawn',
            `${d.dawnNow > 0.005 ? `${pct(d.dawnNow)} weaker right now` : 'not now'}; tonight up to ${pct(d.dawnTonight)} weaker`,
          ],
          ['Hour-to-hour wander', walkPct(d.walkHour)],
          ['Day-to-day wander', walkPct(d.walkDay)],
        ];
    lines.push([
      'Under the skin',
      `${mgdl(p.interstitial)} (what the sensor measures, a few minutes behind the blood)`,
    ]);
    why.replaceChildren(
      h('summary', {}, `What makes up the ${pct(m.sensitivity)}`),
      h(
        'p',
        { class: 'muted small' },
        'These multiply together, along with anything going on above.',
      ),
      h('dl', { class: 'rows' }, ...lines.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)])),
    );
  }

  showInForce(d: Disturbances | null): void {
    const list = $('inforce');
    if (d === null || d.active.length === 0) {
      list.replaceChildren(
        h(
          'li',
          { class: 'empty' },
          'Nothing special is going on. Start something under Act, or wait: unless variation is off, the body does things by itself.',
        ),
      );
      return;
    }
    const now = Date.now();
    list.replaceChildren(
      ...d.active.map((a) => {
        // An ended one may still be fading out (an exercise's after-effect, say).
        const fading = a.end <= now;
        const left = (a.end - now) / 60_000;
        const until = fading
          ? 'ended, fading out'
          : left > 60 * 24 * 30
            ? 'until changed'
            : `${duration(left)} left, until ${when(a.end)}`;
        const detail = inForceDetail(a);
        const cancel = fading
          ? null
          : button(
              'Stop',
              async () => {
                await api.cancel(a.id);
                toast(`${kindName(a.kind)} stopped.`);
                await this.refresh();
              },
              'small',
            );
        cancel?.setAttribute('aria-label', `Stop ${kindName(a.kind)}`);
        return h(
          'li',
          {},
          h(
            'div',
            {},
            h('strong', {}, kindName(a.kind)),
            detail !== '' ? `, ${detail}` : '',
            h(
              'span',
              { class: 'muted small block' },
              `${a.source === 'body' ? 'The body did this by itself' : 'You started it'} at ${when(a.start)} · ${until}`,
            ),
          ),
          cancel,
        );
      }),
    );
  }

  // ---------------------------------------------------------------- what happened

  private timeline(): void {
    const hist = this.history;
    const list = $('timeline');
    if (hist === undefined) return;
    const rows: Row[] = [];
    for (const e of hist.events) rows.push({ at: e.at, who: 'patient', node: eventRow(e) });
    let hiddenBasals = 0;
    for (const t of hist.loop.treatments) {
      const at = treatmentTime(t);
      if (at === undefined || isPhantoms(t)) continue;
      const basal = t.eventType === 'Temp Basal';
      if (basal && !this.basals) {
        hiddenBasals++;
        continue;
      }
      rows.push({ at, who: 'loop', node: loopRow(t, at) });
    }
    ($('timeline-basals-label') as HTMLElement).hidden = hiddenBasals === 0 && !this.basals;
    const shown = rows
      .filter((r) => this.filter === 'all' || r.who === this.filter)
      .sort((a, b) => b.at - a.at);
    if (shown.length === 0) {
      const what =
        this.filter === 'loop'
          ? 'The loop has done nothing in this window.'
          : this.filter === 'patient'
            ? 'Nothing has happened to the patient in this window.'
            : 'Nothing has happened in this window yet.';
      list.replaceChildren(h('li', { class: 'empty' }, what));
      return;
    }
    const LIMIT = 40;
    const visible = this.showAll ? shown : shown.slice(0, LIMIT);
    const more =
      shown.length > visible.length
        ? h(
            'li',
            { class: 'more-row' },
            button(`Show all ${shown.length}`, () => {
              this.showAll = true;
              this.timeline();
            }),
          )
        : null;
    list.replaceChildren(...visible.map((r) => r.node), ...(more !== null ? [more] : []));
  }
}

function basalSource(p: PatientNow): string {
  if (p.insulin.source === 'manual') return 'reaching the patient: a fixed rate set under Tune';
  if (p.insulin.scheduleFrom === 'patient')
    return 'reaching the patient: its own basal, as no profile has been read';
  return `reaching the patient, from the loop’s records (schedule: the ${p.insulin.scheduleFrom})`;
}

function inForceDetail(a: InForce): string {
  if (a.factor !== undefined) {
    switch (a.kind) {
      case 'dawn':
        return `${pct(a.factor)} weaker at its deepest`;
      case 'site_change':
        return `absorbing in ${pct(a.factor)} of the normal time`;
      case 'site_failure':
        return `${pct(a.factor)} getting through`;
      default:
        return `${pct(a.factor)} of normal`;
    }
  }
  if (a.magnitude !== undefined) {
    if (a.kind === 'drift') return `${pct(a.magnitude)} off by the end`;
    if (a.kind === 'compression') return `${num(a.magnitude, 0)} mg/dL deep`;
    if (a.kind === 'jump') return `${num(a.magnitude, 0)} mg/dL off`;
    return '';
  }
  return a.severity !== undefined ? strengthWord(a.severity) : '';
}

function tag(text: string, cls: string): HTMLElement {
  return h('span', { class: `tag ${cls}` }, text);
}

function eventRow(e: PhantomEvent): HTMLElement {
  const detail = paramText(e.kind, e.params);
  const told = e.announced
    ? e.nightscoutId !== undefined
      ? tag('loop told', 'told')
      : tag(`Nightscout refused: ${e.nightscoutError ?? 'unknown'}`, 'bad')
    : tag('loop not told', 'secret');
  // Logged in Nightscout in a form no loop doses from (a Note, Exercise).
  const logged =
    !e.announced && e.nightscoutType !== undefined
      ? e.nightscoutId !== undefined
        ? tag(`Nightscout: ${e.nightscoutType}`, 'plain')
        : tag(`Nightscout refused: ${e.nightscoutError ?? 'unknown'}`, 'bad')
      : null;
  return h(
    'li',
    { class: `row ${e.announced ? 'told' : 'secret'}${e.source === 'random' ? ' ring' : ''}` },
    h('time', {}, when(e.at)),
    h('i', { class: 'dot' }),
    h(
      'div',
      { class: 'row-text' },
      h('strong', {}, e.source === 'life' ? e.label : kindName(e.kind, e.label)),
      detail !== '' ? ` ${detail}` : '',
      e.applied ? '' : ' (not applied)',
      h(
        'span',
        { class: 'row-tags' },
        told,
        logged,
        e.source === 'random' ? tag('by itself', 'plain') : null,
        e.source === 'life' ? tag('daily life', 'plain') : null,
      ),
    ),
  );
}

function loopRow(t: LoopTreatment, at: number): HTMLElement {
  let text: string;
  let detail = '';
  if (t.insulin !== undefined && t.insulin > 0) {
    text = t.isSMB === true ? 'Micro-bolus' : 'Bolus';
    detail = `${num(t.insulin)} U`;
  } else if (t.carbs !== undefined && t.carbs > 0) {
    text = 'Carbs recorded';
    detail = `${num(t.carbs, 1)} g`;
  } else if (t.eventType === 'Temp Basal') {
    text = 'Temp basal';
    detail =
      t.rate !== undefined
        ? `${num(t.rate)} U/h${t.duration !== undefined ? ` for ${duration(t.duration)}` : ''}`
        : '';
  } else {
    text = t.eventType ?? 'Record';
  }
  return h(
    'li',
    { class: 'row loop' },
    h('time', {}, when(at)),
    h('i', { class: 'dot' }),
    h(
      'div',
      { class: 'row-text' },
      h('strong', {}, text),
      detail !== '' ? ` ${detail}` : '',
      h('span', { class: 'row-tags' }, tag('the loop', 'loop')),
    ),
  );
}
