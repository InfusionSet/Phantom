/**
 * Act: do something to the patient. One big Eat button, then small tiles by what they act on.
 * A tile opens a form with the explanation and sensible values already filled in.
 */
import { api, type ActionSpec, type Variability } from './api';
import { FOOD_KINDS, genericBuild, GROUPS, MEAL_TYPES, PRESENT, type GroupId } from './catalog';
import { h, toast } from './dom';
import { openForm, type Tone, type Values } from './form';

const LOOP_LINE: Record<GroupId, string> = {
  body: 'The loop is not told. It has to notice from glucose alone.',
  dials: 'The loop is not told. It has to notice from glucose alone.',
  insulin: 'The loop is not told: its records say delivery is normal.',
  sensor: 'The loop is not told. It gets the wrong readings and believes them.',
  other: 'The loop is not told.',
};

/** Drops what was left empty, so the server draws or defaults it. */
function clean(v: Values): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  for (const [k, val] of Object.entries(v)) if (val !== undefined && val !== '') out[k] = val;
  return out;
}

export class Act {
  private ranges: Variability['kinds'] = {};

  constructor(
    private readonly root: HTMLElement,
    private readonly refresh: () => Promise<void>,
  ) {}

  show(actions: ActionSpec[], variability: Variability | null): void {
    this.ranges = variability?.kinds ?? {};
    const parts: HTMLElement[] = [];

    const carbs = actions.find((a) => a.kind === 'carbs');
    if (carbs !== undefined) {
      const eat = h(
        'button',
        { type: 'button', class: 'tile eat' },
        h('strong', {}, 'Eat'),
        h('span', {}, 'Carbs of any size and speed. You choose whether the loop is told.'),
      );
      eat.addEventListener('click', () => this.eat(actions));
      parts.push(eat);
    }

    for (const g of GROUPS) {
      const list = actions.filter(
        (a) => !FOOD_KINDS.has(a.kind) && (PRESENT[a.kind]?.group ?? 'other') === g.id,
      );
      if (list.length === 0) continue;
      parts.push(
        h('h3', {}, g.title),
        ...(g.about !== '' ? [h('p', { class: 'group-about' }, g.about)] : []),
        h('div', { class: 'tiles' }, ...list.map((a) => this.tile(a, g.id))),
      );
    }
    this.root.replaceChildren(...parts);
  }

  private tile(a: ActionSpec, group: GroupId): HTMLElement {
    const present = PRESENT[a.kind];
    const b = h(
      'button',
      { type: 'button', class: `tile ${a.announced ? 'told' : 'secret'}` },
      h('strong', {}, present?.title ?? a.label),
      h('span', {}, present?.blurb ?? a.description),
    );
    b.addEventListener('click', () => {
      const built = present?.build(a, this.ranges) ?? genericBuild(a);
      const tone: Tone = a.announced ? 'told' : 'secret';
      openForm({
        title: present?.title ?? a.label,
        intro: present?.intro ?? a.description,
        fields: built.fields,
        ...(built.describe !== undefined ? { describe: built.describe } : {}),
        loop: () => ({
          tone,
          text: a.announced ? 'The loop is told, through Nightscout.' : LOOP_LINE[group],
        }),
        submit: present?.submit ?? a.label,
        onSubmit: async (v) => {
          const e = await api.act(a.kind, clean(built.toParams?.(v) ?? v));
          toast(`${present?.title ?? e.label}: started.`);
          await this.refresh();
        },
      });
    });
    return b;
  }

  /** One form for eating: how much, how fast it digests, and whether the loop hears of it. */
  private eat(actions: ActionSpec[]): void {
    const grams = actions.find((a) => a.kind === 'carbs')?.params.find((p) => p.name === 'grams');
    const range = grams !== undefined && grams.type === 'number' ? grams : { min: 1, max: 250 };
    const canTell = actions.some((a) => a.kind === 'meal');
    openForm({
      title: 'Eat',
      intro:
        'The patient eats. Two things matter to a loop: how fast the food turns into glucose, and whether anyone told it.',
      fields: [
        {
          type: 'presets',
          label: 'Quick picks',
          presets: [
            { label: 'Hypo treatment', set: { grams: 15, type: 'glucose' } },
            { label: 'Snack', set: { grams: 10, type: 'fast' } },
            { label: 'Meal', set: { grams: 40, type: 'mixed' } },
            { label: 'Big meal', set: { grams: 80, type: 'mixed' } },
            { label: 'Pizza', set: { grams: 70, type: 'high-fat' } },
          ],
        },
        {
          type: 'number',
          name: 'grams',
          label: 'Carbs',
          unit: 'g',
          min: range.min,
          max: range.max,
          step: 1,
          value: 40,
        },
        {
          type: 'choice',
          name: 'type',
          label: 'How fast it digests',
          style: 'list',
          value: 'mixed',
          options: MEAL_TYPES,
        },
        ...(canTell
          ? [
              {
                type: 'choice' as const,
                name: 'told',
                label: 'Does the loop hear about it?',
                style: 'segmented' as const,
                value: 'yes',
                options: [
                  { value: 'yes', label: 'Yes, tell the loop' },
                  { value: 'no', label: 'No, keep it secret' },
                ],
              },
            ]
          : []),
      ],
      loop: (v) =>
        v['told'] === 'yes'
          ? {
              tone: 'told',
              text: 'The loop is told: a carb entry goes to Nightscout. No bolus goes with it, so the loop has to cover the carbs itself.',
            }
          : {
              tone: 'secret',
              text: 'The loop is not told. It sees only glucose rising and has to work out the rest.',
            },
      submit: (v) => `Eat ${typeof v['grams'] === 'number' ? v['grams'] : ''} g`,
      onSubmit: async (v) => {
        const e = await api.act(
          v['told'] === 'yes' ? 'meal' : 'carbs',
          clean({ grams: v['grams'], type: v['type'] }),
        );
        if (e.nightscoutError !== undefined) {
          toast(`Eaten, but Nightscout refused the carb entry: ${e.nightscoutError}`, true);
        } else {
          toast(
            `Ate ${String(e.params['grams'])} g. ${e.announced ? 'The loop was told.' : 'The loop was not told.'}`,
          );
        }
        await this.refresh();
      },
    });
  }
}
