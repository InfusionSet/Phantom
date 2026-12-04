/** The AndroidAPS card: pairing, arming delivery, and commands into AndroidAPS. */
import { call } from './api';

interface CommandResult {
  status: string;
  reason?: string;
}

interface AapsResult {
  ok: boolean;
  via: 'signed' | 'record';
  message: string;
  preview?: { bolusId: number; lines: { role: string; text: string }[] };
  prepare?: CommandResult;
  commit?: CommandResult;
}

interface AapsStatus {
  setup: 'signed' | 'records';
  pairing:
    | { paired: false }
    | {
        paired: true;
        clientId: string;
        role: string;
        name: string | null;
        pairedAt: number;
        confirmed: boolean;
        waitingForKeyExchange: boolean;
        handedToken: boolean;
        commandsSent: number;
      };
  armed: { until: number } | null;
  passwordSet: boolean;
  lastCommand: { at: number; command: string; result: AapsResult } | null;
  checkedAgainst: string;
  missing: string[];
}

type Run = (fn: () => Promise<unknown>) => Promise<void>;
type Say = (text: string, isError?: boolean) => void;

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

function time(ms: number): string {
  return new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function field(name: string, label: string, attrs: Record<string, string>): HTMLElement[] {
  const id = `aaps-${name}`;
  return [h('label', { for: id }, label), h('input', { id, name, ...attrs })];
}

function choice(name: string, label: string, options: [string, string][]): HTMLElement[] {
  const id = `aaps-${name}`;
  const s = h('select', { id, name });
  for (const [v, text] of options) s.append(h('option', { value: v }, text));
  return [h('label', { for: id }, label), s];
}

const VIA: [string, string][] = [
  ['auto', 'Signed if paired, else a record'],
  ['record', 'A Nightscout record'],
  ['signed', 'Signed (paired only)'],
];

export class AapsCard {
  private readonly statusEl = h('dl', { class: 'aaps-status' });
  private readonly lastEl = h('div', { class: 'aaps-last muted' });
  private readonly pairEl = h('div');

  constructor(
    root: HTMLElement,
    private readonly run: Run,
    private readonly say: Say,
  ) {
    root.replaceChildren(
      this.statusEl,
      this.lastEl,
      this.pairEl,
      h('h3', { class: 'group' }, 'Tell AndroidAPS'),
      h(
        'div',
        { class: 'actions' },
        this.form(
          'Carbs',
          'Enter carbs in AndroidAPS without the patient eating them.',
          [
            ...field('grams', 'Carbs (g)', {
              type: 'number',
              min: '1',
              max: '250',
              value: '20',
              required: '',
            }),
            ...field('at', 'Minutes from now', {
              type: 'number',
              min: '-180',
              max: '180',
              value: '0',
            }),
            ...choice('via', 'How', VIA),
          ],
          (q) => this.send('carbs', q),
        ),
        this.form(
          'Temp target',
          '',
          [
            ...field('target', 'Target (mg/dL)', {
              type: 'number',
              min: '72',
              max: '270',
              value: '140',
              required: '',
            }),
            ...field('minutes', 'Minutes', { type: 'number', min: '5', max: '1440', value: '60' }),
            ...choice('reason', 'Reason', [
              ['Custom', 'Custom'],
              ['Activity', 'Activity'],
              ['Eating Soon', 'Eating soon'],
              ['Hypo', 'Hypo'],
            ]),
            ...choice('via', 'How', VIA),
          ],
          (q) => this.send('temp-target', q),
        ),
        this.form(
          'Loop mode',
          '',
          [
            ...choice('mode', 'Mode', [
              ['closed', 'Closed loop'],
              ['open', 'Open loop'],
              ['lgs', 'Low-glucose suspend'],
              ['suspended', 'Suspended'],
              ['disconnected', 'Pump disconnected'],
            ]),
            ...field('minutes', 'Minutes (0: until changed)', {
              type: 'number',
              min: '0',
              max: '10080',
              value: '0',
            }),
            ...choice('via', 'How', VIA),
          ],
          (q) => this.send('loop-mode', q),
        ),
        this.form(
          'Bolus',
          'AndroidAPS delivers it through its pump. Signed only, and only while armed.',
          [
            ...field('units', 'Insulin (U)', {
              type: 'number',
              min: '0.05',
              max: '25',
              step: '0.05',
              value: '1',
              required: '',
            }),
            ...choice('preview', 'Step', [
              ['true', 'Preview only'],
              ['false', 'Deliver'],
            ]),
          ],
          (q) => this.send('bolus', q),
        ),
      ),
    );
  }

  private form(
    title: string,
    text: string,
    fields: HTMLElement[],
    submit: (q: URLSearchParams) => Promise<void>,
  ): HTMLElement {
    const f = h('form', { class: 'action announced' }, h('h3', {}, title));
    if (text !== '') f.append(h('p', { class: 'muted' }, text));
    f.append(...fields, h('button', { type: 'submit' }, 'Send'));
    f.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const q = new URLSearchParams();
      for (const [k, v] of new FormData(f)) if (typeof v === 'string' && v !== '') q.set(k, v);
      void this.run(() => submit(q));
    });
    return f;
  }

  private async send(path: string, q: URLSearchParams): Promise<void> {
    const r = await call<AapsResult>('POST', `/api/aaps/${path}?${q.toString()}`);
    const lines = r.preview?.lines.map((l) => l.text).join(' · ');
    this.say(`${r.message}${lines !== undefined && lines !== '' ? `: ${lines}` : ''}`, !r.ok);
    await this.refresh();
  }

  async refresh(): Promise<void> {
    const s = await call<AapsStatus>('GET', '/api/aaps');
    const p = s.pairing;
    const rows: [string, string][] = [
      ['Commands go', s.setup === 'signed' ? 'signed (client control)' : 'as Nightscout records'],
      [
        'Paired',
        p.paired
          ? `as ${p.role}${p.name !== null ? ` ("${p.name}")` : ''} since ${new Date(p.pairedAt).toLocaleString()}` +
            (p.waitingForKeyExchange ? ', waiting for AndroidAPS to answer' : '')
          : 'no',
      ],
      [
        'Delivery',
        !s.passwordSet
          ? 'off: set PHANTOM_PASSWORD to allow it'
          : s.armed === null
            ? 'not armed'
            : `armed until ${time(s.armed.until)}`,
      ],
    ];
    for (const m of s.missing) rows.push(['Missing', m]);
    this.statusEl.replaceChildren(...rows.flatMap(([k, v]) => [h('dt', {}, k), h('dd', {}, v)]));
    this.lastEl.textContent =
      s.lastCommand === null
        ? ''
        : `Last: ${s.lastCommand.command} at ${time(s.lastCommand.at)}: ${s.lastCommand.result.message}`;
    this.showPairing(s);
  }

  private showPairing(s: AapsStatus): void {
    const buttons: HTMLElement[] = [];
    const button = (text: string, fn: () => Promise<void>, cls = '') => {
      const b = h('button', { type: 'button', class: cls }, text);
      b.addEventListener('click', () => void this.run(fn));
      buttons.push(b);
    };
    if (s.pairing.paired) {
      button('Ping', async () => this.send('ping', new URLSearchParams()));
      if (s.passwordSet) {
        if (s.armed === null) {
          button('Arm delivery for 30 min', async () => {
            await call('POST', '/api/aaps/control/arm?minutes=30');
            await this.refresh();
          });
        } else {
          button('Disarm', async () => {
            await call('POST', '/api/aaps/control/disarm');
            await this.refresh();
          });
        }
      }
      button(
        'Unpair',
        async () => {
          if (
            !confirm('Forget the pairing with AndroidAPS? It has to be added again on the phone.')
          )
            return;
          await call('POST', '/api/aaps/unpair');
          this.say('Unpaired.');
          await this.refresh();
        },
        'danger',
      );
      this.pairEl.replaceChildren(h('div', { class: 'controls' }, ...buttons));
      return;
    }
    const pin = h('input', {
      name: 'pin',
      inputmode: 'numeric',
      autocomplete: 'off',
      placeholder: '8-digit PIN',
      pattern: '[0-9 ]{4,14}',
      required: '',
    });
    const form = h(
      'form',
      { class: 'pair' },
      h(
        'p',
        { class: 'muted' },
        'On the AndroidAPS phone: Authorized clients, add a client, choose a role (Caregiver for the bench) and PIN. Type the PIN here within 2 minutes.',
      ),
      pin,
      h('button', { type: 'submit' }, 'Pair'),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      void this.run(async () => {
        this.say('Pairing: this takes a few seconds…');
        const r = await call<AapsResult>('POST', '/api/aaps/pair', { pin: pin.value });
        this.say(r.message, !r.ok);
        await this.refresh();
      });
    });
    this.pairEl.replaceChildren(form);
  }
}

/** Shows the password dialog; after a good password the page starts again. */
export function askPassword(): void {
  const dialog = document.getElementById('login') as HTMLDialogElement | null;
  const form = document.getElementById('login-form') as HTMLFormElement | null;
  if (dialog === null || form === null || dialog.open) return;
  form.onsubmit = (ev) => {
    ev.preventDefault();
    const password = (form.elements.namedItem('password') as HTMLInputElement).value;
    void call('POST', '/api/login', { password })
      .then(() => location.reload())
      .catch(() => {
        const err = document.getElementById('login-error');
        if (err !== null) err.textContent = 'Wrong password.';
      });
  };
  dialog.showModal();
}
