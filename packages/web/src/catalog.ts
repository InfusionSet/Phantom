/**
 * How each action is shown: its name, a one-line summary for its tile, a plain explanation, and
 * fields in the units a person thinks in (per cent of normal, not a multiplier).
 *
 * The server's catalogue (GET /api/actions) still owns what exists and each parameter's range
 * and default. This file only presents it. A kind the server lists that is not here is shown
 * with the server's own label and fields, so a new action works before it has words.
 *
 * The effect sizes ("insulin works 20 % weaker") and the "left alone" figures are from the model
 * spec, docs/model.md §6.2, §7.2 and §7.6 (the disturbance table and its "By itself" column).
 */
import type { ActionSpec, ParamSpec, Variability } from './api';
import { duration, num } from './dom';
import type { ChoiceField, Field, NumberField, Values } from './form';

export type GroupId = 'body' | 'dials' | 'insulin' | 'sensor' | 'other';

export const GROUPS: { id: GroupId; title: string; about: string }[] = [
  {
    id: 'body',
    title: 'Things that happen to the body',
    about: 'Nobody tells the loop. It only sees what glucose does.',
  },
  {
    id: 'insulin',
    title: 'Insulin and the infusion site',
    about: 'The pump reports normal delivery. What reaches the body is another matter.',
  },
  {
    id: 'sensor',
    title: 'The sensor',
    about: 'The body is fine. Only the readings the loop gets are wrong.',
  },
  {
    id: 'dials',
    title: 'Set it by hand',
    about: 'Direct dials on the body, for anything not in the lists above.',
  },
  { id: 'other', title: 'Other', about: '' },
];

type NumberParam = Extract<ParamSpec, { type: 'number' }>;

export interface Built {
  fields: Field[];
  describe?: (v: Values) => string;
  /** Turns the form's values into the action's parameters. Default: as they are. */
  toParams?: (v: Values) => Values;
}

export interface Present {
  group: GroupId;
  title: string;
  /** One line for the tile. */
  blurb: string;
  /** The explanation in the dialog. */
  intro: string;
  submit: string;
  build: (spec: ActionSpec, ranges: Variability['kinds']) => Built;
}

function param(spec: ActionSpec, name: string): NumberParam | undefined {
  const p = spec.params.find((x) => x.name === name);
  return p !== undefined && p.type === 'number' ? p : undefined;
}

/** A number field with the server's range, and our label, hint and starting value. */
function number(
  spec: ActionSpec,
  name: string,
  over: { label: string; hint?: string; value?: number; unit?: string; placeholder?: string },
): NumberField {
  const p = param(spec, name);
  const value = over.value ?? p?.default;
  const unit = over.unit ?? p?.unit;
  return {
    type: 'number',
    name,
    label: over.label,
    min: p?.min ?? 0,
    max: p?.max ?? 1_000_000,
    ...(p?.step !== undefined ? { step: p.step } : {}),
    ...(value !== undefined ? { value } : {}),
    ...(unit !== undefined ? { unit } : {}),
    ...(over.hint !== undefined ? { hint: over.hint } : {}),
    ...(p?.optional === true ? { optional: true } : {}),
    ...(over.placeholder !== undefined ? { placeholder: over.placeholder } : {}),
  };
}

/** A multiplier shown as a percentage of normal. The form's value is in per cent. */
function percent(
  spec: ActionSpec,
  name: string,
  over: { label: string; hint?: string; value: number; max?: number },
): NumberField {
  const p = param(spec, name);
  return {
    type: 'number',
    name,
    label: over.label,
    unit: '%',
    min: Math.round((p?.min ?? 0) * 100),
    max: over.max ?? Math.round((p?.max ?? 5) * 100),
    step: 5,
    value: over.value,
    ...(over.hint !== undefined ? { hint: over.hint } : {}),
  };
}

const asFactor = (v: Values, ...names: string[]): Values => {
  const out: Values = { ...v };
  for (const n of names) {
    const x = v[n];
    if (typeof x === 'number') out[n] = x / 100;
  }
  return out;
};

/** How strong: three named sizes inside the kind's usual range, or let Phantom pick. */
function strength(): ChoiceField {
  return {
    type: 'choice',
    name: 'strength',
    label: 'How strong',
    style: 'segmented',
    value: 'typical',
    options: [
      { value: 'mild', label: 'Mild' },
      { value: 'typical', label: 'Typical' },
      { value: 'strong', label: 'Strong' },
      { value: 'random', label: 'Random' },
    ],
  };
}

/** The severity for a chosen strength, or undefined for the patient to draw it. */
function severity(kind: string, ranges: Variability['kinds'], v: Values): number | undefined {
  const [lo, hi] = ranges[kind]?.severity ?? [0.5, 1.5];
  switch (v['strength']) {
    case 'mild':
      return lo;
    case 'strong':
      return hi;
    case 'random':
      return undefined;
    default:
      return 1;
  }
}

/** A disturbance with a length and a strength: the usual shape. */
function timed(
  kind: string,
  unit: 'minutes' | 'hours',
  typical: number,
  effect: (s: number, v: Values) => string,
  extra: Field[] = [],
): Present['build'] {
  return (spec, ranges) => {
    const usual = ranges[kind]?.minutes;
    const scale = unit === 'hours' ? 60 : 1;
    const usually =
      usual !== undefined ? `Usually ${duration(usual[0])} to ${duration(usual[1])}. ` : '';
    return {
      fields: [
        number(spec, unit, {
          label: 'How long',
          value: typical / scale,
          unit: unit === 'hours' ? 'hours' : 'min',
          hint: `${usually}Leave empty for a random length.`,
        }),
        strength(),
        ...extra,
      ],
      describe: (v) => {
        const s = severity(kind, ranges, v);
        return s === undefined
          ? 'Phantom picks the strength, somewhere between mild and strong.'
          : effect(s, v);
      },
      toParams: (v) => {
        const out: Values = { ...v, severity: severity(kind, ranges, v) };
        delete out['strength'];
        return out;
      },
    };
  };
}

const p100 = (x: number): string => `${Math.round(x * 100)} %`;

export const PRESENT: Record<string, Present> = {
  stress: {
    group: 'body',
    title: 'Stress',
    blurb: 'A stressful or adrenaline-filled hour or two',
    intro:
      'Stress hormones make insulin work less well and make the liver release more glucose, so glucose climbs. Left alone, two hours of typical stress lifts the average adult by about 33 mg/dL.',
    submit: 'Start stress',
    build: timed(
      'stress',
      'minutes',
      120,
      (s) =>
        `Insulin works ${p100(0.2 * s)} weaker and the liver puts out ${p100(0.15 * s)} more glucose.`,
    ),
  },
  liver: {
    group: 'body',
    title: 'Liver dump',
    blurb: 'The liver releases a burst of glucose',
    intro:
      'The liver lets go of extra glucose for a while, building up and dying away over the length. Nothing was eaten and no insulin is missing, so the loop sees a rise it cannot explain. Left alone, a typical 60 minutes lifts glucose about 26 mg/dL.',
    submit: 'Start liver dump',
    build: timed(
      'liver',
      'minutes',
      60,
      (s) => `At its peak the liver puts out ${p100(s)} more glucose than normal.`,
    ),
  },
  illness: {
    group: 'body',
    title: 'Illness',
    blurb: 'Insulin works poorly for hours or days',
    intro:
      'Being ill makes the body resist insulin. It builds over 3 hours, lasts as long as you set, and fades over the 6 hours after. Left alone, a typical 24 hours lifts glucose about 35 mg/dL after 4 hours and 110 mg/dL by its end.',
    submit: 'Start illness',
    build: timed('illness', 'hours', 24 * 60, (s) => `Insulin works ${p100(0.35 * s)} weaker.`),
  },
  activity: {
    group: 'body',
    title: 'Walk or housework',
    blurb: 'Light activity nobody recorded',
    intro:
      'Moving muscles take up extra glucose, and insulin works a little better for a few hours afterwards. Left alone, a typical 30-minute walk lowers glucose about 17 mg/dL.',
    submit: 'Start activity',
    build: timed(
      'activity',
      'minutes',
      30,
      (s) =>
        `Glucose is used faster while it lasts, and insulin works up to ${p100(0.15 * s)} better, fading over about 3 hours.`,
    ),
  },
  exercise: {
    group: 'body',
    title: 'Exercise',
    blurb: 'A workout: glucose falls during it and for hours after',
    intro:
      'A run or a ride. Muscles burn glucose during it, and insulin keeps working better for many hours after, so a low can come late. Left alone, a typical 45 minutes lowers glucose about 45 mg/dL, and it is still 25 mg/dL lower 8 hours on.',
    submit: 'Start exercise',
    build: timed(
      'exercise',
      'minutes',
      45,
      (s, v) =>
        `Insulin works up to ${p100(0.5 * s)} better, fading over about 6 hours.` +
        (v['intensity'] === 'hard'
          ? ' Going hard, the liver also puts out 60 % more glucose during the effort and for 30 minutes after, so glucose can rise first.'
          : ''),
      [
        {
          type: 'choice',
          name: 'intensity',
          label: 'How hard',
          style: 'segmented',
          value: 'moderate',
          options: [
            { value: 'moderate', label: 'Moderate (jog, bike ride)' },
            { value: 'hard', label: 'Hard (intervals, a race)' },
          ],
        },
      ],
    ),
  },
  dawn: {
    group: 'body',
    title: 'Dawn rise tonight',
    blurb: 'How strong tonight’s early-morning rise is',
    intro:
      'Before waking, hormones make the body resist insulin, so glucose rises between 03:00 and 08:00, most around 05:30. Phantom normally picks a strength each night. This sets tonight’s.',
    submit: 'Set tonight’s dawn',
    build: (spec) => ({
      fields: [
        percent(spec, 'depth', {
          label: 'At its deepest, insulin works weaker by',
          value: 30,
          hint: '0 for no dawn rise, 20 is typical, 45 is strong.',
        }),
      ],
      toParams: (v) => asFactor(v, 'depth'),
    }),
  },
  cycle: {
    group: 'body',
    title: 'Hormone cycle',
    blurb: 'A shift in insulin sensitivity that lasts days',
    intro:
      'A slow shift lasting days, as in the week before a period. It comes in over 12 hours and goes out over 12 hours.',
    submit: 'Start cycle',
    build: (spec) => ({
      fields: [
        percent(spec, 'factor', {
          label: 'Insulin works at',
          value: 90,
          hint: 'Per cent of normal. Below 100 the body resists insulin.',
        }),
        number(spec, 'days', { label: 'How long', unit: 'days' }),
      ],
      toParams: (v) => asFactor(v, 'factor'),
    }),
  },
  injection: {
    group: 'insulin',
    title: 'Secret injection',
    blurb: 'Insulin the loop does not know about',
    intro:
      'A dose from a pen or syringe that never reaches the loop’s records. The loop sees glucose fall and cannot tell why.',
    submit: 'Inject',
    build: (spec) => ({ fields: [number(spec, 'units', { label: 'Insulin' })] }),
  },
  weak_site: {
    group: 'insulin',
    title: 'Weak site',
    blurb: 'Part of the pump’s insulin never arrives',
    intro:
      'The infusion site absorbs badly (scar tissue, an old cannula), so part of every dose is lost. The pump and the loop believe all of it went in. Left alone, a typical 8 hours lifts glucose about 59 mg/dL.',
    submit: 'Start weak site',
    build: timed(
      'weak_site',
      'hours',
      8 * 60,
      (s) => `${p100(0.3 * s)} of the insulin delivered is lost.`,
    ),
  },
  site_failure: {
    group: 'insulin',
    title: 'Site failure',
    blurb: 'A blocked or leaking infusion set',
    intro:
      'Delivery falls away while the pump keeps reporting normal delivery. It lasts for the length you set, or until a site change.',
    submit: 'Start site failure',
    build: (spec) => ({
      fields: [
        percent(spec, 'fraction', {
          label: 'Insulin still getting through',
          value: 0,
          hint: '0 means nothing arrives.',
        }),
        number(spec, 'minutes', { label: 'How long' }),
        number(spec, 'ramp', { label: 'Fails over', hint: '0 for a sudden failure.' }),
      ],
      describe: (v) =>
        typeof v['fraction'] === 'number' && typeof v['minutes'] === 'number'
          ? `For ${duration(v['minutes'])}, only ${num(v['fraction'], 0)} % of the insulin delivered reaches the body.`
          : '',
      toParams: (v) => asFactor(v, 'fraction'),
    }),
  },
  site_change: {
    group: 'insulin',
    title: 'Site change',
    blurb: 'A fresh infusion site. Ends a weak or failed one',
    intro:
      'A new infusion set goes in, which ends a weak or failing site. No two sites absorb quite alike, so you can also make this one faster or slower than normal.',
    submit: 'Change the site',
    build: (spec) => ({
      fields: [
        percent(spec, 'multiplier', {
          label: 'Time insulin takes to absorb',
          value: 100,
          hint: 'Per cent of normal. 50 is twice as fast, 200 twice as slow.',
        }),
      ],
      toParams: (v) => asFactor(v, 'multiplier'),
    }),
  },
  compression: {
    group: 'sensor',
    title: 'Compression low',
    blurb: 'A false low from lying on the sensor',
    intro:
      'Pressure on the sensor makes it read low while blood glucose is fine. A loop that believes it cuts insulin for no reason. Real ones are typically 24 mg/dL deep and last 45 minutes.',
    submit: 'Start compression low',
    build: (spec) => ({
      fields: [
        number(spec, 'depth', { label: 'Readings drop by' }),
        number(spec, 'minutes', { label: 'How long' }),
      ],
    }),
  },
  dropout: {
    group: 'sensor',
    title: 'Signal loss',
    blurb: 'No sensor readings for a while',
    intro:
      'The sensor sends nothing, so no readings reach Nightscout until it ends. Blood glucose carries on underneath.',
    submit: 'Start signal loss',
    build: (spec) => ({ fields: [number(spec, 'minutes', { label: 'How long' })] }),
  },
  sensor_fault: {
    group: 'sensor',
    title: 'Sensor fault',
    blurb: 'A stuck, jumping or drifting sensor',
    intro: 'The sensor itself goes wrong while the body carries on as normal.',
    submit: 'Start sensor fault',
    build: (spec) => ({
      fields: [
        {
          type: 'choice',
          name: 'fault',
          label: 'What goes wrong',
          style: 'list',
          value: 'jump',
          options: [
            { value: 'stuck', label: 'Stuck', hint: 'The last reading repeats.' },
            { value: 'jump', label: 'Jump', hint: 'Every reading is off by the same amount.' },
            {
              value: 'drift',
              label: 'Drift',
              hint: 'Readings creep further off the longer it lasts.',
            },
          ],
        },
        {
          type: 'number',
          name: 'jump',
          label: 'Readings are off by',
          unit: 'mg/dL',
          min: -100,
          max: 100,
          step: 1,
          value: 30,
          hint: 'A negative number reads low.',
          showIf: (v) => v['fault'] === 'jump',
        },
        {
          type: 'number',
          name: 'driftPct',
          label: 'By the end, readings are off by',
          unit: '%',
          min: -50,
          max: 50,
          step: 1,
          value: 20,
          hint: 'A negative number reads low.',
          showIf: (v) => v['fault'] === 'drift',
        },
        number(spec, 'minutes', { label: 'How long' }),
      ],
      toParams: (v) => {
        const out: Values = { fault: v['fault'], minutes: v['minutes'] };
        if (v['fault'] === 'jump') out['jump'] = v['jump'];
        if (v['fault'] === 'drift') out['drift'] = v['driftPct'];
        return out;
      },
    }),
  },
  sensitivity: {
    group: 'dials',
    title: 'Insulin sensitivity',
    blurb: 'Make insulin work better or worse by a set amount',
    intro:
      'Sets how well insulin works for a while, on top of whatever else is going on. Use it for anything the lists above do not cover: a heavy dinner that needs more insulin, a hot day.',
    submit: 'Set sensitivity',
    build: (spec) => ({
      fields: [
        percent(spec, 'factor', {
          label: 'Insulin works at',
          value: 70,
          hint: 'Per cent of normal. 70 is resistant: the same dose does 30 % less. 150 is sensitive.',
        }),
        number(spec, 'minutes', { label: 'How long' }),
        number(spec, 'ramp', { label: 'Eases in and out over' }),
      ],
      toParams: (v) => asFactor(v, 'factor'),
    }),
  },
  digestion: {
    group: 'dials',
    title: 'Digestion',
    blurb: 'Slow or stop the stomach for a while',
    intro:
      'Food reaches the blood only as fast as the stomach passes it on. This slows it, or stops it at 0, for a while: gastroparesis, a stomach illness. Carbs eaten meanwhile wait and arrive afterwards. A loop that was told about the carbs has already given insulin for them.',
    submit: 'Set digestion',
    build: (spec) => ({
      fields: [
        percent(spec, 'factor', {
          label: 'Digestion works at',
          value: 25,
          hint: 'Per cent of normal. 0 stops it.',
        }),
        number(spec, 'minutes', { label: 'How long' }),
        number(spec, 'ramp', { label: 'Eases in and out over' }),
      ],
      toParams: (v) => asFactor(v, 'factor'),
    }),
  },
  egp: {
    group: 'dials',
    title: 'Liver glucose output',
    blurb: 'Make the liver release more or less glucose',
    intro:
      'The liver feeds glucose into the blood all day. This sets how much, for a while. Above 100 pushes glucose up (stress hormones, some medicines). Below 100 pulls it down (alcohol).',
    submit: 'Set liver output',
    build: (spec) => ({
      fields: [
        percent(spec, 'factor', {
          label: 'The liver puts out',
          value: 150,
          hint: 'Per cent of normal.',
        }),
        number(spec, 'minutes', { label: 'How long' }),
        number(spec, 'ramp', { label: 'Eases in and out over' }),
      ],
      toParams: (v) => asFactor(v, 'factor'),
    }),
  },
};

/** The two eating actions the Eat form replaces, and the two random-size ones it makes needless. */
export const FOOD_KINDS = new Set(['carbs', 'meal', 'snack', 'missed_meal']);

/** How fast a meal type digests, in plain words (docs/model.md §6.2). */
export const MEAL_TYPES: { value: string; label: string; hint: string }[] = [
  { value: 'glucose', label: 'Glucose', hint: 'Tablets, juice. Half absorbed in about 35 min.' },
  { value: 'fast', label: 'Fast', hint: 'Sweets, white bread. Half absorbed in about 50 min.' },
  { value: 'mixed', label: 'Mixed', hint: 'An ordinary meal. Half absorbed in about 1 h.' },
  { value: 'slow', label: 'Slow', hint: 'Pasta, beans. Half absorbed in about 1 h 40 min.' },
  {
    value: 'high-fat',
    label: 'High fat',
    hint: 'Pizza, fried food. Some early, most of it late: half absorbed in about 3 h.',
  },
];

/** Names for events in the timeline: the kinds above, the food kinds, and what the body starts itself. */
const EVENT_NAMES: Record<string, string> = {
  carbs: 'Ate',
  meal: 'Ate',
  snack: 'Snack',
  missed_meal: 'Meal nobody entered',
  carb_entry: 'Carbs entered',
  wake: 'Wake-up',
  sleep: 'Bedtime',
  stuck: 'Sensor stuck',
  jump: 'Sensor jump',
  drift: 'Sensor drift',
};

export function kindName(kind: string, fallback?: string): string {
  return EVENT_NAMES[kind] ?? PRESENT[kind]?.title ?? fallback ?? kind;
}

/** An event's parameters in plain words: "40 g, mixed", "2 h, strength 1.5". */
export function paramText(kind: string, params: Record<string, number | string>): string {
  const parts: string[] = [];
  const n = (k: string): number | undefined => {
    const v = params[k];
    return typeof v === 'number' ? v : undefined;
  };
  const grams = n('grams');
  if (grams !== undefined) parts.push(`${num(grams, 1)} g`);
  const type = params['type'];
  if (typeof type === 'string') {
    parts.push(MEAL_TYPES.find((m) => m.value === type)?.label.toLowerCase() ?? type);
  }
  // Daily life: how the meal was entered for the loop.
  const entered = n('entered');
  const delay = n('delay');
  if (params['entry'] === 'never') parts.push('never entered');
  else if (params['entry'] === 'late' && entered !== undefined) {
    parts.push(`${num(entered, 1)} g entered ${num(delay ?? 0, 0)} min later`);
  } else if (entered !== undefined && entered !== grams)
    parts.push(`entered as ${num(entered, 1)} g`);
  if (kind === 'carb_entry' && delay !== undefined) parts.push(`${num(delay, 0)} min after eating`);
  const units = n('units');
  if (units !== undefined) parts.push(`${num(units)} U`);
  const fault = params['fault'];
  if (typeof fault === 'string') parts.push(fault);
  const factor = n('factor');
  if (factor !== undefined) parts.push(`${p100(factor)} of normal`);
  const multiplier = n('multiplier');
  if (multiplier !== undefined) parts.push(`absorption time ${p100(multiplier)} of normal`);
  const fraction = n('fraction');
  if (fraction !== undefined) parts.push(`${p100(fraction)} getting through`);
  const depth = n('depth');
  if (depth !== undefined) {
    parts.push(
      kind === 'dawn' ? `${p100(depth)} weaker at its deepest` : `${num(depth, 0)} mg/dL deep`,
    );
  }
  const jump = n('jump');
  if (jump !== undefined && fault === 'jump') parts.push(`${num(jump, 0)} mg/dL off`);
  const drift = n('drift');
  if (drift !== undefined && fault === 'drift') parts.push(`${num(drift, 0)} % off by the end`);
  const minutes = n('minutes') ?? (n('hours') !== undefined ? (n('hours') ?? 0) * 60 : undefined);
  if (minutes !== undefined) parts.push(`for ${duration(minutes)}`);
  const days = n('days');
  if (days !== undefined) parts.push(`for ${num(days, 1)} days`);
  const sev = n('severity');
  if (sev !== undefined) parts.push(strengthWord(sev));
  if (params['intensity'] === 'hard') parts.push('hard');
  return parts.join(', ');
}

/** A severity as a word. 1 is typical in every kind. */
export function strengthWord(severity: number): string {
  if (severity < 0.8) return 'mild';
  if (severity <= 1.2) return 'typical strength';
  return 'strong';
}

/** Fields straight from the server's catalogue, for a kind this file has no words for. */
export function genericBuild(spec: ActionSpec): Built {
  return {
    fields: spec.params.map((p): Field => {
      if (p.type === 'number') {
        return {
          type: 'number',
          name: p.name,
          label: p.label,
          min: p.min,
          max: p.max,
          ...(p.step !== undefined ? { step: p.step } : {}),
          ...(p.default !== undefined ? { value: p.default } : {}),
          ...(p.unit !== undefined ? { unit: p.unit } : {}),
          ...(p.optional === true ? { optional: true } : {}),
          ...(p.when !== undefined
            ? { showIf: (v: Values) => v[p.when?.param ?? ''] === p.when?.value }
            : {}),
        };
      }
      return {
        type: 'choice',
        name: p.name,
        label: p.label,
        style: 'select',
        options: p.options,
        value: p.default,
      };
    }),
  };
}
