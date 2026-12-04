import 'uplot/dist/uPlot.min.css';
import './style.css';
import {
  api,
  type ActionSpec,
  type History,
  type LinkStatus,
  type Settings,
  type State,
} from './api';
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
    toast(e instanceof Error ? e.message : String(e), true);
  }
}

const chart = new GlucoseChart($('chart'));

function showState(s: State): void {
  const status = $('status');
  status.textContent = s.running ? 'Running' : 'Paused';
  status.className = `pill ${s.running ? 'on' : 'off'}`;
  const notice = $('notice');
  notice.hidden = s.modelReady;
  notice.textContent = s.modelReady
    ? ''
    : 'The patient model is not in yet: Phantom makes no readings, and actions are logged but change nothing.';
  $('latest').textContent =
    s.latest === null
      ? ''
      : `${s.latest.sgv} mg/dL ${arrow(s.latest.direction)} at ${time(s.latest.date)}`;
  showNightscout(s.nightscout);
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
            h('td', {}, e.applied ? 'applied' : 'not applied'),
          );
        })),
  );
}

async function refresh(): Promise<void> {
  const [state, hist] = await Promise.all([api.state(), api.history(hours)]);
  showState(state);
  showHistory(hist);
}

function actionCard(a: ActionSpec): HTMLElement {
  const form = h('form', { class: `action ${a.announced ? 'announced' : 'hidden'}` });
  form.append(h('h3', {}, a.label), h('p', { class: 'muted' }, a.description));
  for (const p of a.params) {
    const id = `${a.kind}-${p.name}`;
    let input: HTMLInputElement | HTMLSelectElement;
    if (p.type === 'number') {
      input = h('input', {
        id,
        name: p.name,
        type: 'number',
        min: String(p.min),
        max: String(p.max),
        step: String(p.step ?? 1),
        value: String(p.default),
        required: '',
      });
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
    h(
      'p',
      { class: 'muted' },
      'Patient settings (insulin resistance, chaos level, disturbance rates) arrive with the model.',
    ),
    h('button', { type: 'submit' }, 'Save'),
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
  $('actions').replaceChildren(...actions.map(actionCard));
  showSettings(s);
  await refresh();
});
setInterval(() => void guarded(refresh), REFRESH_MS);
