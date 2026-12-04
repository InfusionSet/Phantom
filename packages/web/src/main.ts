import 'uplot/dist/uPlot.min.css';
import './style.css';
import {
  api,
  AuthNeeded,
  type ActionSpec,
  type History,
  type LinkStatus,
  type ModelSettings,
  type PatientNow,
  type Settings,
  type State,
} from './api';
import { AapsCard, askPassword } from './aaps';
import { eventColor, GlucoseChart } from './chart';

const REFRESH_MS = 30_000;
let hours = 6;

function $(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (e === null) throw new Error(`#${id} missing`);
  return e;
}

function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  e.append(...children);
  return e;
}

function time(ms: number | null): string {
  if (ms === null) return 'never';
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;
function toast(text: string, isError = false): void {
  const t = $('toast');
  t.textContent = text;
  t.classList.toggle('error', isError);
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), 4000);
}

async function guarded(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (e) {
    if (e instanceof AuthNeeded) {
      askPassword();
      return;
    }
    toast(e instanceof Error ? e.message : String(e), true);
  }
}

const chart = new GlucoseChart($('chart'));
const aapsCard = new AapsCard($('aaps'), guarded, toast);

function fixed(v: number, digits = 2): string {
  return String(Math.round(v * 10 ** digits) / 10 ** digits);
}

function showState(s: State): void {
  const status = $('status');
  status.textContent = s.running ? 'Running' : 'Paused';
  status.className = `pill ${s.running ? 'on' : 'off'}`;
  const notice = $('notice');
  const text = !s.modelReady
    ? 'The patient is not ready yet: Phantom makes no readings until it is.'
    : s.deterministic
      ? 'Deterministic test mode: the patient does not vary.'
      : '';
  notice.hidden = text === '';
  notice.textContent = text;
  $('latest').textContent =
    s.latest === null
      ? ''
      : `${s.latest.sgv} mg/dL ${arrow(s.latest.direction)} at ${time(s.latest.date)}` +
        (s.latest.plasma !== undefined ? ` (blood ${Math.round(s.latest.plasma)})` : '');
  showTruth(s.patient);
  showNightscout(s.nightscout);
}

/** What the patient really is now: the numbers the loop never sees. */
function showTruth(p: PatientNow | null): void {
  if (p === null) {
    rows($('truth'), [['Patient', 'not ready']]);
    return;
  }
  const mgdl = (v: number): string => `${Math.round(v)} mg/dL`;
  rows($('truth'), [
    ['At', time(p.at)],
    ['Blood glucose', mgdl(p.plasma)],
    ['Under the skin', mgdl(p.interstitial)],
    ['Sensor shows', p.sensor === null ? 'no reading yet, or a gap' : `${p.sensor} mg/dL`],
    [
      'Basal now',
      `${fixed(p.insulin.basalNow)} U/h (${p.insulin.source === 'manual' ? 'set by hand' : p.insulin.scheduleFrom === 'patient' ? "the patient's own basal: no profile read" : `the loop's records, schedule from the ${p.insulin.scheduleFrom}`})`,
    ],
    ['Insulin under the skin', `${fixed(p.insulin.depotUnits)} U`],
    ['Carbs in the gut', `${fixed(p.carbs.inGutGrams, 1)} g`],
    ['Absorbing', `${fixed(p.carbs.absorbingGramsPerMinute * 60, 1)} g/h`],
    ['Insulin sensitivity', `× ${fixed(p.modifiers.sensitivity)}`],
    ['Liver output', `× ${fixed(p.modifiers.liver)}`],
    ['Extra uptake', fixed(p.modifiers.extraUptake, 3)],
    ['Carbs absorbed', `${Math.round(p.modifiers.absorbed * 100)} %`],
    ['Site speed', `× ${fixed(p.modifiers.site)}`],
    [
      'Daily drift',
      `pattern ${p.drift.pattern}, now × ${fixed(p.drift.patternNow)}, dawn × ${fixed(p.drift.dawnNow)} (tonight up to × ${fixed(p.drift.dawnTonight)})`,
    ],
    ['Random walks', `hour ${fixed(p.drift.walkHour)}, day ${fixed(p.drift.walkDay)}`],
  ]);
}

const KIND_LABELS: Record<string, string> = {
  stress: 'Stress',
  liver: 'Liver burst',
  illness: 'Illness',
  activity: 'Activity',
  exercise: 'Exercise',
  weak_site: 'Weak site',
  site_change: 'Site change',
  site_failure: 'Site failure',
  sensitivity: 'Sensitivity',
  egp: 'Liver output',
  cycle: 'Cycle',
  dawn: 'Dawn',
  snack: 'Snack',
  missed_meal: 'Missed meal',
  compression: 'Compression low',
  dropout: 'Sensor dropout',
  stuck: 'Sensor stuck',
  jump: 'Sensor jump',
  drift: 'Sensor drift',
};

function kindLabel(kind: string): string {
  return KIND_LABELS[kind] ?? kind;
}

async function showInForce(): Promise<void> {
  const d = await api.disturbances();
  const list = $('inforce');
  if (d.active.length === 0) {
    list.replaceChildren(h('li', { class: 'muted' }, 'Nothing in force.'));
    return;
  }
  list.replaceChildren(
    ...d.active.map((a) => {
      const size =
        a.factor !== undefined
          ? ` × ${fixed(a.factor)}`
          : a.magnitude !== undefined
            ? ` size ${fixed(a.magnitude)}`
            : a.severity !== undefined
              ? ` severity ${fixed(a.severity)}`
              : '';
      // An ended one may still be fading out (an exercise's after-effect, say).
      let cancel: HTMLElement;
      if (a.end <= Date.now()) {
        cancel = h('span', { class: 'muted' }, 'fading out');
      } else {
        cancel = h('button', { type: 'button' }, 'Cancel');
        cancel.addEventListener(
          'click',
          () =>
            void guarded(async () => {
              await api.cancel(a.id);
              toast(`${kindLabel(a.kind)} cancelled.`);
              await refresh();
            }),
        );
      }
      return h(
        'li',
        {},
        h(
          'span',
          {},
          `${kindLabel(a.kind)}${size}, ${time(a.start)}–${time(a.end)} `,
          h('span', { class: 'muted' }, a.source === 'body' ? '(the body)' : '(you)'),
        ),
        cancel,
      );
    }),
  );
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

function rows(target: HTMLElement, items: [string, string][]): void {
  target.replaceChildren(...items.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
}

function showNightscout(n: LinkStatus): void {
  if (!n.configured) {
    rows($('nightscout'), [['Link', 'not set up (NIGHTSCOUT_URL and NIGHTSCOUT_TOKEN)']]);
    ($('ns-check') as HTMLButtonElement).disabled = true;
    return;
  }
  const perms =
    n.permissions === null
      ? 'unknown'
      : Object.entries(n.permissions)
          .map(([c, p]) => `${c}: ${p}`)
          .join(', ');
  rows($('nightscout'), [
    ['Server', n.serverVersion ?? 'not checked yet'],
    ['Token can', perms],
    ['Last upload', time(n.lastUploadAt)],
    ['Last read', time(n.lastPullAt)],
    ['Waiting to send', String(n.queued)],
    ['Loop records', `${n.treatments} treatments, ${n.devicestatus} statuses`],
    [
      'Profile',
      n.profileAt === null ? 'none read' : `from ${new Date(n.profileAt).toLocaleString()}`,
    ],
    [
      'Last error',
      n.lastError === null ? 'none' : `${time(n.lastError.at)}: ${n.lastError.message}`,
    ],
  ]);
}

function showHistory(hist: History): void {
  chart.update(hist);
  const last = hist.loop.devicestatus.at(-1);
  rows(
    $('loop'),
    last === undefined
      ? [['Loop', 'no device status in this window']]
      : [
          ['Loop at', time(last.date)],
          ['IOB', last.iob === null ? '–' : `${last.iob.toFixed(2)} U`],
          ['COB', last.cob === null ? '–' : `${last.cob} g`],
          ['Eventual', last.eventualBG === null ? '–' : `${last.eventualBG} mg/dL`],
        ],
  );
  const body = $('events').querySelector('tbody');
  if (body === null) return;
  const events = [...hist.events].reverse();
  body.replaceChildren(
    ...(events.length === 0
      ? [h('tr', {}, h('td', { colspan: '5', class: 'muted' }, 'Nothing yet in this window.'))]
      : events.map((e) => {
          const told = e.announced
            ? e.nightscoutId !== undefined
              ? 'yes'
              : `failed: ${e.nightscoutError ?? 'unknown'}`
            : 'no';
          const dot = h('i', { class: 'dot', style: `background:${eventColor(e)}` });
          return h(
            'tr',
            {},
            h('td', {}, time(e.at)),
            h('td', {}, dot, e.label),
            h(
              'td',
              {},
              Object.entries(e.params)
                .map(([k, v]) => `${k} ${v}`)
                .join(', '),
            ),
            h('td', {}, told),
            h(
              'td',
              {},
              (e.source === 'random' ? 'the body' : 'you') + (e.applied ? '' : ' (not applied)'),
            ),
          );
        })),
  );
}

async function refresh(): Promise<void> {
  const [state, hist] = await Promise.all([api.state(), api.history(hours)]);
  showState(state);
  showHistory(hist);
  if (state.patient !== null) await showInForce();
  await aapsCard.refresh();
}

function actionCard(a: ActionSpec): HTMLElement {
  const form = h('form', { class: `action ${a.announced ? 'announced' : 'hidden'}` });
  form.append(h('h3', {}, a.label), h('p', { class: 'muted' }, a.description));
  for (const p of a.params) {
    const id = `${a.kind}-${p.name}`;
    let input: HTMLInputElement | HTMLSelectElement;
    if (p.type === 'number') {
      const attrs: Record<string, string> = {
        id,
        name: p.name,
        type: 'number',
        min: String(p.min),
        max: String(p.max),
        step: String(p.step ?? 'any'),
      };
      if (p.default !== undefined) attrs['value'] = String(p.default);
      // A blank optional size is drawn by the patient's own randomness.
      if (p.optional === true) attrs['placeholder'] = 'random';
      else attrs['required'] = '';
      input = h('input', attrs);
    } else {
      input = h('select', { id, name: p.name });
      for (const o of p.options) {
        const opt = h('option', { value: o.value }, o.label);
        if (o.value === p.default) opt.selected = true;
        input.append(opt);
      }
    }
    form.append(
      h(
        'label',
        { for: id },
        p.type === 'number' && p.unit !== undefined ? `${p.label} (${p.unit})` : p.label,
      ),
      input,
    );
  }
  form.append(h('button', { type: 'submit' }, a.announced ? `${a.label}: tell the loop` : a.label));
  form.addEventListener('submit', (ev) => {
    ev.preventDefault();
    const params: Record<string, number | string> = {};
    for (const p of a.params) {
      const v = (form.elements.namedItem(p.name) as HTMLInputElement | HTMLSelectElement).value;
      if (p.type === 'number' && v.trim() === '') continue;
      params[p.name] = p.type === 'number' ? Number(v) : v;
    }
    void guarded(async () => {
      const e = await api.act(a.kind, params);
      toast(
        e.nightscoutError !== undefined
          ? `${e.label} logged, but Nightscout refused it: ${e.nightscoutError}`
          : `${e.label} logged${e.announced ? ' and sent to Nightscout' : ''}.`,
        e.nightscoutError !== undefined,
      );
      await refresh();
    });
  });
  return form;
}

function checkbox(name: string, label: string, checked: boolean): HTMLElement {
  const input = h('input', { type: 'checkbox', name, id: `s-${name}` });
  input.checked = checked;
  return h('label', { class: 'check', for: `s-${name}` }, input, label);
}

function showSettings(s: Settings): void {
  const form = $('settings') as HTMLFormElement;
  const seed = h('input', {
    type: 'number',
    name: 'seed',
    id: 's-seed',
    min: '0',
    step: '1',
    value: String(s.simulation.seed),
  });
  const device = h('input', {
    type: 'text',
    name: 'deviceName',
    id: 's-deviceName',
    maxlength: '64',
    value: s.nightscout.deviceName,
  });
  form.replaceChildren(
    h('label', { for: 's-seed' }, 'Random seed'),
    seed,
    checkbox('upload', 'Send readings to Nightscout', s.nightscout.upload),
    checkbox('readBack', 'Read what the loop did from Nightscout', s.nightscout.readBack),
    h('label', { for: 's-deviceName' }, 'Device name on readings'),
    device,
    h('button', { type: 'submit' }, 'Save'),
  );
}

const PRESET_OPTIONS: [string, string][] = [
  ['adult-average', 'Adult, average (70 kg, 0.8 U/h, ISF 50, CR 10)'],
  ['adult-sensitive', 'Adult, sensitive (60 kg, 0.45 U/h, ISF 90, CR 16)'],
  ['adult-resistant', 'Adult, resistant (100 kg, 1.8 U/h, ISF 22, CR 5)'],
  ['teen', 'Teen (55 kg, 1.0 U/h, ISF 40, CR 8)'],
  ['child', 'Child (30 kg, 0.4 U/h, ISF 150, CR 18)'],
  ['custom', 'Custom: the numbers below'],
];
const LEVEL_OPTIONS: [string, string][] = [
  ['off', 'Off: the patient matches the profile'],
  ['low', 'Low'],
  ['realistic', 'Realistic'],
  ['high', 'High'],
];
const PATTERN_OPTIONS: [string, string][] = [
  ['draw', 'Drawn from the seed'],
  ...['hhh', 'hhl', 'hlh', 'hll', 'lhh', 'lhl', 'llh'].map((c): [string, string] => [
    c,
    `${c} (morning, afternoon, evening: h = resistant, l = sensitive)`,
  ]),
];
const INSULIN_OPTIONS: [string, string][] = [
  ['rapid', 'Rapid (lispro, aspart, glulisine)'],
  ['faster-aspart', 'Faster aspart'],
  ['ultra-rapid-lispro', 'Ultra-rapid lispro'],
];

function select(name: string, label: string, options: [string, string][], value: string) {
  const s = h('select', { name, id: `b-${name}` });
  for (const [v, text] of options) {
    const o = h('option', { value: v }, text);
    if (v === value) o.selected = true;
    s.append(o);
  }
  return [h('label', { for: `b-${name}` }, label), s];
}

function numberField(
  name: string,
  label: string,
  value: number | null,
  min: number,
  max: number,
  placeholder?: string,
) {
  const attrs: Record<string, string> = {
    name,
    id: `b-${name}`,
    type: 'number',
    min: String(min),
    max: String(max),
    step: 'any',
  };
  if (value !== null) attrs['value'] = String(value);
  if (placeholder !== undefined) attrs['placeholder'] = placeholder;
  else attrs['required'] = '';
  return [h('label', { for: `b-${name}` }, label), h('input', attrs)];
}

/** The patient and how much its body varies (app plan §4.2). */
function showBody(m: ModelSettings): void {
  const form = $('body') as HTMLFormElement;
  const deterministic = h('input', { type: 'checkbox', name: 'deterministic', id: 'b-det' });
  deterministic.checked = m.deterministic;
  form.replaceChildren(
    ...select('preset', 'Patient', PRESET_OPTIONS, m.preset),
    ...numberField('weight', 'Weight (kg)', m.weight, 10, 250),
    ...numberField('basal', 'Basal (U/h)', m.basal, 0.05, 10),
    ...numberField('isf', 'ISF (mg/dL per U)', m.isf, 5, 500),
    ...numberField('cr', 'Carb ratio (g per U)', m.cr, 1, 100),
    ...select('insulin', 'Insulin', INSULIN_OPTIONS, m.insulin),
    ...select('level', 'How much the body varies', LEVEL_OPTIONS, m.level),
    ...numberField('drift', 'Daily drift strength (0–2)', m.drift, 0, 2, "the level's"),
    ...numberField('chaos', 'Chaos (0–10)', m.chaos, 0, 10, "the level's"),
    ...select('pattern', 'Daily pattern', PATTERN_OPTIONS, m.pattern),
    h('label', { class: 'check', for: 'b-det' }, deterministic, 'Deterministic test mode'),
    ...select(
      'insulinSource',
      'Insulin comes from',
      [
        ['loop', 'The loop (its records in Nightscout)'],
        ['manual', 'A basal rate set here'],
      ],
      m.insulinSource,
    ),
    ...numberField(
      'manualBasal',
      'Basal set here (U/h)',
      m.manualBasal,
      0,
      10,
      "the patient's basal",
    ),
    ...numberField('sensorSd', 'Sensor noise (mg/dL)', m.sensorSd, 0, 40),
    h(
      'p',
      { class: 'muted' },
      'Changing the patient, its insulin or the seed starts it over at a steady glucose.',
    ),
    h('button', { type: 'submit' }, 'Save'),
  );
}

($('body') as HTMLFormElement).addEventListener('submit', (ev) => {
  ev.preventDefault();
  const form = ev.currentTarget as HTMLFormElement;
  const val = (n: string): string =>
    (form.elements.namedItem(n) as HTMLInputElement | HTMLSelectElement).value;
  const opt = (n: string): number | null => (val(n).trim() === '' ? null : Number(val(n)));
  const model: Record<string, unknown> = {
    preset: val('preset'),
    insulin: val('insulin'),
    level: val('level'),
    drift: opt('drift'),
    chaos: opt('chaos'),
    pattern: val('pattern'),
    deterministic: (form.elements.namedItem('deterministic') as HTMLInputElement).checked,
    insulinSource: val('insulinSource'),
    manualBasal: opt('manualBasal'),
    sensorSd: Number(val('sensorSd')),
  };
  // A preset sets the clinical numbers itself; only a custom patient sends them.
  if (val('preset') === 'custom') {
    for (const k of ['weight', 'basal', 'isf', 'cr']) model[k] = Number(val(k));
  }
  void guarded(async () => {
    const s = await api.saveSettings({ model });
    showBody(s.model);
    toast('Patient saved.');
    await refresh();
  });
});

const GROUPS: [string, string][] = [
  ['food', 'Food'],
  ['body', 'The body'],
  ['site', 'The infusion site'],
  ['insulin', 'Insulin by hand'],
  ['sensor', 'The sensor'],
];

function showActions(actions: ActionSpec[]): void {
  const known = new Set(GROUPS.map(([g]) => g));
  const groups: [string, string][] = [
    ...GROUPS,
    ...[...new Set(actions.map((a) => a.group))]
      .filter((g) => !known.has(g))
      .map((g): [string, string] => [g, g]),
  ];
  $('actions').replaceChildren(
    ...groups.flatMap(([g, title]) => {
      const list = actions.filter((a) => a.group === g);
      if (list.length === 0) return [];
      return [
        h('h3', { class: 'group' }, title),
        h('div', { class: 'actions' }, ...list.map(actionCard)),
      ];
    }),
  );
}

($('settings') as HTMLFormElement).addEventListener('submit', (ev) => {
  ev.preventDefault();
  const form = ev.currentTarget as HTMLFormElement;
  const val = (n: string): HTMLInputElement => form.elements.namedItem(n) as HTMLInputElement;
  void guarded(async () => {
    showSettings(
      await api.saveSettings({
        simulation: { seed: Number(val('seed').value) },
        nightscout: {
          upload: val('upload').checked,
          readBack: val('readBack').checked,
          deviceName: val('deviceName').value,
        },
      }),
    );
    toast('Settings saved.');
  });
});

$('start').addEventListener(
  'click',
  () => void guarded(async () => (await api.start(), refresh())),
);
$('pause').addEventListener(
  'click',
  () => void guarded(async () => (await api.pause(), refresh())),
);
$('reset').addEventListener('click', () => {
  if (!confirm('Start the patient over from the seed? Readings and events are forgotten.')) return;
  void guarded(async () => (await api.reset(), refresh()));
});
$('ns-check').addEventListener(
  'click',
  () =>
    void guarded(async () => {
      showNightscout(await api.checkNightscout());
      toast('Nightscout checked.');
    }),
);
for (const b of document.querySelectorAll<HTMLButtonElement>('.range button')) {
  b.addEventListener('click', () => {
    hours = Number(b.dataset['hours']);
    for (const o of document.querySelectorAll('.range button')) o.classList.toggle('on', o === b);
    void guarded(refresh);
  });
}

void guarded(async () => {
  const [actions, s] = await Promise.all([api.actions(), api.settings()]);
  showActions(actions);
  showSettings(s);
  showBody(s.model);
  await refresh();
});
setInterval(() => void guarded(refresh), REFRESH_MS);
