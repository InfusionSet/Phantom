/**
 * AndroidAPS: pairing and arming (shown under Connect) and the commands Phantom can send to
 * AndroidAPS itself (shown under Act).
 */
import { call } from './api';
import { button, clock, confirmDialog, guarded, h, toast, when } from './dom';
import { openForm, type ChoiceField, type FormSpec, type Values } from './form';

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

export interface AapsStatus {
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

const via: ChoiceField = {
  type: 'choice',
  name: 'via',
  label: 'Send it',
  style: 'select',
  value: 'auto',
  options: [
    { value: 'auto', label: 'The best way available (signed if paired)' },
    { value: 'record', label: 'As a Nightscout record' },
    { value: 'signed', label: 'Signed, through client control (paired only)' },
  ],
};

interface Tile {
  title: string;
  blurb: string;
  /** Why it cannot be used now, if it cannot. */
  blocked?: string;
  open: () => void;
}

export class Aaps {
  private status: AapsStatus | null = null;

  constructor(
    private readonly connectRoot: HTMLElement,
    private readonly actRoot: HTMLElement,
    private readonly onStatus: (text: string, ok: boolean) => void,
  ) {}

  async refresh(): Promise<void> {
    this.status = await call<AapsStatus>('GET', '/api/aaps');
    const p = this.status.pairing;
    this.onStatus(
      p.paired ? `AndroidAPS: paired as ${p.role}` : 'AndroidAPS: not paired',
      p.paired && !p.waitingForKeyExchange,
    );
    this.showConnect(this.status);
    this.showAct(this.status);
  }

  private async send(path: string, v: Values): Promise<void> {
    const q = new URLSearchParams();
    for (const [k, val] of Object.entries(v))
      if (val !== undefined && val !== '') q.set(k, String(val));
    const query = q.toString();
    const r = await call<AapsResult>('POST', `/api/aaps/${path}${query !== '' ? `?${query}` : ''}`);
    const lines = r.preview?.lines.map((l) => l.text).join(' · ');
    toast(`${r.message}${lines !== undefined && lines !== '' ? `: ${lines}` : ''}`, !r.ok);
    await this.refresh();
  }

  // ---------------------------------------------------------------- Connect

  private showConnect(s: AapsStatus): void {
    const p = s.pairing;
    const parts: (HTMLElement | null)[] = [];

    parts.push(
      h(
        'p',
        { class: `status-line ${p.paired ? 'ok' : 'off'}` },
        h('i', {}),
        p.paired
          ? `Paired as ${p.role}${p.name !== null ? ` (“${p.name}”)` : ''} since ${when(p.pairedAt)}` +
              (p.waitingForKeyExchange ? '. Waiting for AndroidAPS to answer.' : '.')
          : 'Not paired.',
      ),
      h(
        'p',
        { class: 'muted' },
        s.setup === 'signed'
          ? 'Phantom’s commands go to AndroidAPS signed, through its own client control, and AndroidAPS answers each one.'
          : 'Pairing is optional. Without it, Phantom’s commands go as Nightscout records, which AndroidAPS takes only when its “allow client control” switch is off. Paired, they go signed, AndroidAPS answers each one, and Phantom can also ask it for a bolus or a temp basal.',
      ),
    );

    if (!p.paired) {
      const pin = h('input', {
        id: 'aaps-pin',
        name: 'pin',
        inputmode: 'numeric',
        autocomplete: 'off',
        placeholder: '8 digits',
        pattern: '[0-9 ]{4,14}',
        required: '',
      });
      const form = h(
        'form',
        { class: 'pair' },
        h(
          'ol',
          { class: 'steps' },
          h('li', {}, 'On the AndroidAPS phone, open Authorized clients and add a client.'),
          h('li', {}, 'Pick a role (Caregiver suits a bench) and the PIN method.'),
          h('li', {}, 'Type the PIN it shows here, within 2 minutes.'),
        ),
        h('label', { for: 'aaps-pin', class: 'field-label' }, 'PIN from AndroidAPS'),
        h(
          'div',
          { class: 'inline-form' },
          pin,
          h('button', { type: 'submit', class: 'primary' }, 'Pair'),
        ),
      );
      form.addEventListener('submit', (ev) => {
        ev.preventDefault();
        void guarded(async () => {
          toast('Pairing: this takes a few seconds…');
          const r = await call<AapsResult>('POST', '/api/aaps/pair', { pin: pin.value });
          toast(r.message, !r.ok);
          await this.refresh();
        });
      });
      parts.push(form);
    } else {
      parts.push(
        h(
          'div',
          { class: 'button-row' },
          button('Test the link', () => this.send('ping', {})),
          button(
            'Unpair',
            async () => {
              const yes = await confirmDialog({
                title: 'Forget the pairing?',
                text: 'Phantom forgets its pairing with AndroidAPS. To pair again you add a new client on the phone. Remove the old client there too.',
                yes: 'Unpair',
                danger: true,
              });
              if (!yes) return;
              await call('POST', '/api/aaps/unpair');
              toast('Unpaired.');
              await this.refresh();
            },
            'danger',
          ),
        ),
      );
    }

    // Arming: the gate on commands that make AndroidAPS deliver insulin.
    const arming = h('div', { class: 'subcard' }, h('h3', {}, 'Insulin delivery commands'));
    if (!s.passwordSet) {
      arming.append(
        h(
          'p',
          { class: 'muted' },
          'Off. Phantom only tells AndroidAPS to give a bolus or set a temp basal when its page has a password: set PHANTOM_PASSWORD on the container.',
        ),
      );
    } else if (!p.paired) {
      arming.append(h('p', { class: 'muted' }, 'Off until paired.'));
    } else if (s.armed === null) {
      arming.append(
        h(
          'p',
          { class: 'muted' },
          'Not armed. Arming lets Phantom tell AndroidAPS to give a bolus or set a temp basal, for a limited time. Bench phone and virtual pump only.',
        ),
        h(
          'div',
          { class: 'button-row' },
          button('Arm for 30 minutes', async () => {
            await call('POST', '/api/aaps/control/arm?minutes=30');
            await this.refresh();
          }),
        ),
      );
    } else {
      arming.append(
        h(
          'p',
          { class: 'status-line warn' },
          h('i', {}),
          `Armed until ${clock(s.armed.until)}: bolus and temp basal commands will be sent.`,
        ),
        h(
          'div',
          { class: 'button-row' },
          button('Disarm now', async () => {
            await call('POST', '/api/aaps/control/disarm');
            await this.refresh();
          }),
        ),
      );
    }
    parts.push(arming);

    if (s.lastCommand !== null) {
      parts.push(
        h(
          'p',
          { class: 'muted small' },
          `Last command: ${s.lastCommand.command} at ${clock(s.lastCommand.at)}. ${s.lastCommand.result.message}`,
        ),
      );
    }
    parts.push(h('p', { class: 'muted small' }, `Protocol checked against ${s.checkedAgainst}.`));
    this.connectRoot.replaceChildren(...parts.filter((x): x is HTMLElement => x !== null));
  }

  // ---------------------------------------------------------------- Act

  private showAct(s: AapsStatus): void {
    const paired = s.pairing.paired;
    const armed = s.armed !== null;
    const tiles: Tile[] = [
      {
        title: 'Enter carbs',
        blurb: 'A carb entry in AndroidAPS that the patient never eats',
        open: () => openForm(this.carbs()),
      },
      {
        title: 'Temp target',
        blurb: 'Raise or lower the glucose the loop aims for',
        open: () => openForm(this.tempTarget()),
      },
      {
        title: 'Loop mode',
        blurb: 'Closed, open, suspended, or the pump disconnected',
        open: () => openForm(this.loopMode()),
      },
      {
        title: 'Bolus',
        blurb: 'AndroidAPS gives insulin through its pump',
        ...(paired ? {} : { blocked: 'Needs pairing: see Connect' }),
        open: () => openForm(this.bolus(armed)),
      },
    ];
    this.actRoot.replaceChildren(
      h('h3', {}, 'Tell AndroidAPS'),
      h(
        'p',
        { class: 'group-about' },
        paired
          ? 'Commands to the loop itself, signed through AndroidAPS’s client control.'
          : 'Commands to the loop itself. Not paired, so they go as Nightscout records: AndroidAPS takes those only with its “allow client control” switch off.',
      ),
      h(
        'div',
        { class: 'tiles' },
        ...tiles.map((t) => {
          const b = h(
            'button',
            { type: 'button', class: 'tile loop' },
            h('strong', {}, t.title),
            h('span', {}, t.blocked ?? t.blurb),
          );
          if (t.blocked !== undefined) b.disabled = true;
          b.addEventListener('click', t.open);
          return b;
        }),
      ),
    );
  }

  private carbs(): FormSpec {
    return {
      title: 'Enter carbs in AndroidAPS',
      intro:
        'Puts a carb entry into AndroidAPS. The patient does not eat anything: use Eat for that. This is how you test a wrong or forgotten carb count.',
      fields: [
        {
          type: 'number',
          name: 'grams',
          label: 'Carbs',
          unit: 'g',
          min: 1,
          max: 250,
          step: 1,
          value: 20,
        },
        {
          type: 'number',
          name: 'at',
          label: 'When',
          unit: 'min from now',
          min: -180,
          max: 180,
          step: 1,
          value: 0,
          hint: '0 for now. Negative for carbs entered late.',
        },
        via,
      ],
      loop: () => ({
        tone: 'loop',
        text: 'The loop is told about carbs the patient does not get.',
      }),
      submit: (v) => `Enter ${typeof v['grams'] === 'number' ? v['grams'] : ''} g`,
      onSubmit: (v) => this.send('carbs', v),
    };
  }

  private tempTarget(): FormSpec {
    return {
      title: 'Temp target',
      intro:
        'For a while the loop aims for this glucose instead of its usual target: higher before exercise, lower before a meal.',
      fields: [
        {
          type: 'number',
          name: 'target',
          label: 'Aim for',
          unit: 'mg/dL',
          min: 72,
          max: 270,
          step: 1,
          value: 140,
        },
        {
          type: 'number',
          name: 'minutes',
          label: 'How long',
          unit: 'min',
          min: 5,
          max: 1440,
          step: 5,
          value: 60,
        },
        {
          type: 'choice',
          name: 'reason',
          label: 'Reason, as AndroidAPS records it',
          style: 'select',
          value: 'Custom',
          options: [
            { value: 'Custom', label: 'Custom' },
            { value: 'Activity', label: 'Activity' },
            { value: 'Eating Soon', label: 'Eating soon' },
            { value: 'Hypo', label: 'Hypo' },
          ],
        },
        via,
      ],
      submit: 'Set temp target',
      onSubmit: (v) => this.send('temp-target', v),
    };
  }

  private loopMode(): FormSpec {
    return {
      title: 'Loop mode',
      intro: 'Switches how AndroidAPS runs.',
      fields: [
        {
          type: 'choice',
          name: 'mode',
          label: 'Mode',
          style: 'list',
          value: 'closed',
          options: [
            { value: 'closed', label: 'Closed loop', hint: 'AndroidAPS doses by itself.' },
            { value: 'open', label: 'Open loop', hint: 'It suggests; a person has to confirm.' },
            { value: 'lgs', label: 'Low-glucose suspend', hint: 'It only cuts insulin when low.' },
            { value: 'suspended', label: 'Suspended', hint: 'The loop stops making changes.' },
            {
              value: 'disconnected',
              label: 'Pump disconnected',
              hint: 'As if the pump were taken off.',
            },
          ],
        },
        {
          type: 'number',
          name: 'minutes',
          label: 'How long',
          unit: 'min',
          min: 0,
          max: 10080,
          step: 5,
          value: 0,
          hint: '0 means until you change it.',
        },
        via,
      ],
      submit: 'Set loop mode',
      onSubmit: (v) => this.send('loop-mode', v),
    };
  }

  private bolus(armed: boolean): FormSpec {
    return {
      title: 'Bolus through AndroidAPS',
      intro:
        'AndroidAPS checks the dose against its own limits and delivers it through its pump. The patient gets the insulin when the loop’s record of it reaches Nightscout.',
      fields: [
        {
          type: 'number',
          name: 'units',
          label: 'Insulin',
          unit: 'U',
          min: 0.05,
          max: 25,
          step: 0.05,
          value: 1,
        },
        {
          type: 'choice',
          name: 'preview',
          label: 'Step',
          style: 'segmented',
          value: 'true',
          options: [
            { value: 'true', label: 'Preview only' },
            { value: 'false', label: 'Deliver' },
          ],
          hint: armed
            ? 'A preview asks AndroidAPS what it would do and delivers nothing.'
            : 'Delivering needs arming first (under Connect). A preview asks AndroidAPS what it would do and delivers nothing.',
        },
      ],
      loop: () => ({ tone: 'loop', text: 'The loop does this itself, so it knows.' }),
      submit: (v) => (v['preview'] === 'false' ? 'Deliver bolus' : 'Preview bolus'),
      onSubmit: (v) => this.send('bolus', v),
    };
  }
}
