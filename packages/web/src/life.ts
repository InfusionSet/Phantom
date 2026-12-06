/**
 * Daily life: a switch that lets the patient live an ordinary day by itself (meals, snacks,
 * exercise, sleep, the odd forgotten or wrong carb entry), today's plan with what has happened
 * of it, and the few settings that shape the day.
 */
import { api, type LifeSettings, type LifeStepView, type LifeView } from './api';
import { MEAL_TYPES } from './catalog';
import { clock, duration, guarded, h, toast } from './dom';

const STATUS: Record<LifeStepView['status'], { text: string; cls: string }> = {
  done: { text: 'done', cls: 'plain' },
  planned: { text: 'coming', cls: 'loop' },
  skipped: { text: 'skipped', cls: 'plain' },
  cancelled: { text: 'cancelled', cls: 'plain' },
};

function mealType(type: string | undefined): string {
  return MEAL_TYPES.find((m) => m.value === type)?.label.toLowerCase() ?? type ?? '';
}

/** A step in plain words, after its label. */
function stepText(s: LifeStepView): string {
  switch (s.kind) {
    case 'eat': {
      const what = `${s.grams ?? '?'} g, ${mealType(s.type)}`;
      if (s.entry === 'never') return `${what}. Never entered: the loop is not told.`;
      const counted = s.entered !== undefined && s.entered !== s.grams ? ` as ${s.entered} g` : '';
      if (s.entry === 'late') return `${what}. Entered${counted} ${s.delay ?? 0} min later.`;
      return `${what}. Entered${counted} for the loop.`;
    }
    case 'entry':
      return `${s.grams ?? '?'} g entered, ${s.delay ?? 0} min after eating.`;
    case 'exercise':
      return `${duration(s.minutes ?? 0)}, ${s.intensity ?? 'moderate'}. Logged as Exercise.`;
    case 'stress':
      return `${duration(s.minutes ?? 0)}: resistance up, liver output up.`;
    case 'illness':
      return `About ${duration((s.hours ?? 0) * 60)} of raised insulin resistance.`;
    default:
      return '';
  }
}

/** Told the loop (a carb entry), not told (food nobody entered), or neither. */
function tone(s: LifeStepView): string {
  if (s.kind === 'entry' || (s.kind === 'eat' && s.entry === 'on-time')) return 'told';
  if (s.kind === 'eat') return 'secret';
  return 'secret ring';
}

function timeInput(id: string, value: string): HTMLInputElement {
  return h('input', { id, name: id, type: 'time', value, required: '' });
}

function numberInput(id: string, value: number, min: number, max: number, step: number) {
  return h('input', {
    id,
    name: id,
    type: 'number',
    inputmode: 'decimal',
    min: String(min),
    max: String(max),
    step: String(step),
    value: String(value),
    required: '',
  });
}

function field(id: string, label: string, control: HTMLElement, unit?: string, hint?: string) {
  return h(
    'div',
    { class: 'field' },
    h('label', { for: id, class: 'field-label' }, label),
    unit !== undefined
      ? h('div', { class: 'with-unit' }, control, h('span', { class: 'unit' }, unit))
      : control,
    hint !== undefined ? h('p', { class: 'hint' }, hint) : null,
  );
}

export class Life {
  private settings: LifeSettings | null = null;
  private planEl = h('div', {});

  constructor(
    private readonly root: HTMLElement,
    private readonly refreshAll: () => Promise<void>,
  ) {}

  /** Reads the settings and the plan and draws the whole card. */
  async load(): Promise<void> {
    const [s, view] = await Promise.all([api.settings(), api.life().catch(() => null)]);
    this.settings = s.life;
    this.draw(s.life);
    this.showPlan(view);
  }

  /** Redraws just the plan, on the page's regular refresh. */
  async refresh(): Promise<void> {
    if (this.settings === null) return;
    this.showPlan(await api.life().catch(() => null));
  }

  private async save(patch: Partial<LifeSettings>, done: string): Promise<void> {
    await api.saveSettings({ life: patch });
    toast(done);
    await this.load();
    await this.refreshAll();
  }

  private draw(l: LifeSettings): void {
    const on = h('input', { type: 'checkbox', id: 'life-on', name: 'life-on' });
    on.checked = l.enabled;
    on.addEventListener('change', () => {
      void guarded(() =>
        this.save(
          { enabled: on.checked },
          on.checked
            ? 'Daily life is on: the patient lives today from its plan.'
            : 'Daily life is off: the rest of today’s plan is cancelled.',
        ),
      ).finally(() => {
        on.checked = this.settings?.enabled ?? on.checked;
      });
    });
    this.root.replaceChildren(
      h(
        'section',
        { class: 'card life' },
        h('h3', {}, 'Daily life'),
        h(
          'label',
          { class: 'check', for: 'life-on' },
          on,
          h(
            'span',
            {},
            h('strong', {}, 'The patient lives an ordinary day by itself'),
            h(
              'span',
              { class: 'hint' },
              'Meals and snacks, exercise some days, waking and bed, and the messy parts: a meal entered late or never, carbs counted wrong. Each shows under What happened and goes to Nightscout. Carbs that are entered go in as carb entries the loop uses; the rest as Notes it cannot. A new plan comes each day from the seed.',
            ),
          ),
        ),
        this.planEl,
        this.settingsForm(l),
      ),
    );
  }

  private showPlan(view: LifeView | null): void {
    if (view === null) {
      this.planEl.replaceChildren();
      return;
    }
    const days = [...view.earlier.filter((d) => d.steps.some((s) => s.status === 'planned'))];
    if (view.today !== null) days.push(view.today);
    if (days.length === 0) {
      this.planEl.replaceChildren(
        h(
          'p',
          { class: 'muted small' },
          view.enabled
            ? 'Today’s plan is made at the next reading.'
            : 'Switch it on to see today’s plan.',
        ),
      );
      return;
    }
    const steps = days.flatMap((d) => d.steps);
    const next = steps.find((s) => s.status === 'planned');
    this.planEl.replaceChildren(
      h(
        'p',
        { class: 'muted small' },
        view.today === null
          ? ''
          : `Today (${view.today.weekend ? 'a weekend day' : 'a weekday'})${
              next !== undefined ? `: next, ${next.label.toLowerCase()} at ${clock(next.at)}.` : '.'
            }${view.enabled ? '' : ' Daily life is off.'}`,
      ),
      h('ol', { class: 'timeline life-plan' }, ...steps.map((s) => this.stepRow(s))),
    );
  }

  private stepRow(s: LifeStepView): HTMLElement {
    const status = STATUS[s.status];
    const text = stepText(s);
    return h(
      'li',
      { class: `row ${tone(s)} ${s.status}` },
      h('time', {}, clock(s.at)),
      h('i', { class: 'dot' }),
      h(
        'div',
        { class: 'row-text' },
        h('strong', {}, s.label),
        text !== '' ? ` ${text}` : '',
        h(
          'span',
          { class: 'row-tags' },
          h(
            'span',
            { class: `tag ${status.cls}`, ...(s.reason !== undefined ? { title: s.reason } : {}) },
            status.text,
          ),
        ),
        s.reason !== undefined && s.status !== 'done'
          ? h('span', { class: 'muted small life-reason' }, ` ${s.reason}.`)
          : null,
      ),
    );
  }

  private settingsForm(l: LifeSettings): HTMLElement {
    const pct = (v: number): number => Math.round(v * 100);
    const meal = (name: 'breakfast' | 'lunch' | 'dinner', label: string) =>
      h(
        'div',
        { class: 'grid2' },
        field(
          `life-${name}-time`,
          `${label} on a weekday`,
          timeInput(`life-${name}-time`, l[name].time),
        ),
        field(
          `life-${name}-grams`,
          `${label} carbs`,
          numberInput(`life-${name}-grams`, l[name].grams, 0, 200, 1),
          'g',
          name === 'breakfast' ? '0 skips it every day.' : undefined,
        ),
      );
    const notes = h('input', { type: 'checkbox', id: 'life-notes', name: 'life-notes' });
    notes.checked = l.notes;
    const form = h(
      'form',
      {},
      h(
        'div',
        { class: 'grid2' },
        field('life-wake', 'Wakes on a weekday', timeInput('life-wake', l.wake)),
        field('life-bed', 'Goes to bed', timeInput('life-bed', l.bed)),
      ),
      field(
        'life-weekend',
        'The weekend runs later by',
        numberInput('life-weekend', l.weekendLater, 0, 240, 5),
        'min',
        'Waking, bed and breakfast by this; lunch and dinner by half.',
      ),
      meal('breakfast', 'Breakfast'),
      meal('lunch', 'Lunch'),
      meal('dinner', 'Dinner'),
      h(
        'div',
        { class: 'grid2' },
        field(
          'life-tspread',
          'Meal times vary by',
          numberInput('life-tspread', l.timeSpread, 0, 120, 5),
          'min',
        ),
        field(
          'life-sspread',
          'Meal sizes vary by',
          numberInput('life-sspread', pct(l.sizeSpread), 0, 80, 5),
          '%',
        ),
        field('life-snacks', 'Snacks a day', numberInput('life-snacks', l.snacksPerDay, 0, 6, 0.5)),
        field(
          'life-exercise',
          'Exercise days a week',
          numberInput('life-exercise', l.exercisePerWeek, 0, 7, 0.5),
        ),
      ),
      h('h4', {}, 'The messy parts'),
      h(
        'div',
        { class: 'grid2' },
        field(
          'life-missed',
          'Meals never entered',
          numberInput('life-missed', pct(l.missedRate), 0, 100, 1),
          '%',
        ),
        field(
          'life-late',
          'Meals entered late',
          numberInput('life-late', pct(l.lateRate), 0, 100, 1),
          '%',
        ),
        field(
          'life-misjudge',
          'Carbs counted wrong',
          numberInput('life-misjudge', pct(l.misjudgeRate), 0, 100, 1),
          '%',
        ),
        field(
          'life-hidden',
          'Snacks not entered',
          numberInput('life-hidden', pct(l.hiddenSnackRate), 0, 100, 1),
          '%',
        ),
        field(
          'life-stress',
          'Days with a stressful stretch',
          numberInput('life-stress', pct(l.stressDayRate), 0, 100, 1),
          '%',
        ),
        field(
          'life-ill',
          'Days an illness starts',
          numberInput('life-ill', pct(l.illnessRate), 0, 100, 0.5),
          '%',
        ),
      ),
      h(
        'label',
        { class: 'check', for: 'life-notes' },
        notes,
        h(
          'span',
          {},
          h('strong', {}, 'Notes in Nightscout'),
          h(
            'span',
            { class: 'hint' },
            'Also write a Note for what the loop is not told: food nobody entered, waking, bed, stress, illness. A Note has no carbs in it, so no loop doses from it. Exercise is always logged.',
          ),
        ),
      ),
      h(
        'div',
        { class: 'form-actions' },
        h('button', { type: 'submit', class: 'primary' }, 'Save daily life'),
      ),
    );
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const v = (id: string): string => (form.elements.namedItem(id) as HTMLInputElement).value;
      const n = (id: string): number => Number(v(id));
      const meal = (name: string) => ({
        time: v(`life-${name}-time`),
        grams: n(`life-${name}-grams`),
      });
      void guarded(() =>
        this.save(
          {
            wake: v('life-wake'),
            bed: v('life-bed'),
            weekendLater: n('life-weekend'),
            breakfast: meal('breakfast'),
            lunch: meal('lunch'),
            dinner: meal('dinner'),
            timeSpread: n('life-tspread'),
            sizeSpread: n('life-sspread') / 100,
            snacksPerDay: n('life-snacks'),
            exercisePerWeek: n('life-exercise'),
            missedRate: n('life-missed') / 100,
            lateRate: n('life-late') / 100,
            misjudgeRate: n('life-misjudge') / 100,
            hiddenSnackRate: n('life-hidden') / 100,
            stressDayRate: n('life-stress') / 100,
            illnessRate: n('life-ill') / 100,
            notes: notes.checked,
          },
          l.enabled ? 'Saved. The rest of today is planned again.' : 'Saved.',
        ),
      );
    });
    return h('details', { class: 'more' }, h('summary', {}, 'Shape the day'), form);
  }
}
