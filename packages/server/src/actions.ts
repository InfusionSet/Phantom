/**
 * The actions the UI shows as buttons and the REST API accepts at POST /api/actions/:kind
 * (and through the named routes of app plan §5.3, which call the same thing). The server owns
 * this list; the web page draws its panel from GET /api/actions, so adding or changing an action
 * touches only here and the patient's handler for it.
 *
 * Everything here happens to the body. Only `meal` is also told to the loop. A size left out of
 * a disturbance is drawn from that kind's range by the patient's seed, as when the body starts
 * one by itself.
 */
import { DISTURBANCES, MEALS } from '@phantom/model';

export interface NumberParam {
  name: string;
  label: string;
  type: 'number';
  unit?: string;
  min: number;
  max: number;
  step?: number;
  /** Absent for an optional size that is otherwise drawn. */
  default?: number;
  /**
   * The parameter applies only when another (a select) has this value: then its default fills
   * it in; otherwise it is left out, and giving it is an error.
   */
  when?: { param: string; value: string };
  /** Left out, the size is drawn from the kind's range. */
  optional?: boolean;
}

export interface SelectParam {
  name: string;
  label: string;
  type: 'select';
  options: { value: string; label: string }[];
  default: string;
}

export type ParamSpec = NumberParam | SelectParam;

export type ActionGroup = 'food' | 'body' | 'site' | 'insulin' | 'sensor';

export interface ActionSpec {
  kind: string;
  label: string;
  group: ActionGroup;
  description: string;
  params: ParamSpec[];
  /** Whether the action is written to Nightscout, so the loop knows about it. */
  announced: boolean;
}

const MEAL_LABELS: Record<keyof typeof MEALS, string> = {
  glucose: 'Glucose (fastest)',
  fast: 'Fast',
  mixed: 'Mixed',
  slow: 'Slow',
  'high-fat': 'High fat (slow, in two parts)',
};

const mealType: SelectParam = {
  name: 'type',
  label: 'Absorption',
  type: 'select',
  options: Object.entries(MEAL_LABELS).map(([value, label]) => ({ value, label })),
  default: 'mixed',
};

const grams = (def: number): NumberParam => ({
  name: 'grams',
  label: 'Carbs',
  type: 'number',
  unit: 'g',
  min: 1,
  max: 250,
  step: 1,
  default: def,
});

/** A drawn disturbance's optional length and severity, with its range in the label. */
function drawnSize(kind: keyof typeof DISTURBANCES, unit: 'min' | 'h'): NumberParam[] {
  const spec = DISTURBANCES[kind];
  if (!('minutes' in spec)) return [];
  const [lo, hi] = spec.minutes;
  const [slo, shi] = spec.sev;
  const scale = unit === 'h' ? 60 : 1;
  return [
    {
      name: unit === 'h' ? 'hours' : 'minutes',
      label: `Length (usually ${lo / scale}–${hi / scale})`,
      type: 'number',
      unit,
      min: unit === 'h' ? 1 : 5,
      max: unit === 'h' ? 14 * 24 : 24 * 60,
      step: unit === 'h' ? 1 : 5,
      optional: true,
    },
    {
      name: 'severity',
      label: `Severity (usually ${slo}–${shi})`,
      type: 'number',
      min: 0.1,
      max: 3,
      step: 0.1,
      optional: true,
    },
  ];
}

function drawnGrams(kind: 'snack' | 'missed_meal'): NumberParam {
  const [lo, hi] = DISTURBANCES[kind].grams;
  return {
    name: 'grams',
    label: `Carbs (usually ${lo}–${hi})`,
    type: 'number',
    unit: 'g',
    min: 1,
    max: 250,
    step: 1,
    optional: true,
  };
}

const num = (
  name: string,
  label: string,
  min: number,
  max: number,
  def: number,
  step: number,
  unit?: string,
): NumberParam => ({
  name,
  label,
  type: 'number',
  min,
  max,
  default: def,
  step,
  ...(unit !== undefined ? { unit } : {}),
});

export const ACTIONS: readonly ActionSpec[] = [
  {
    kind: 'carbs',
    label: 'Unannounced carbs',
    group: 'food',
    description: 'The patient eats and nobody tells the loop. It sees them only as glucose rising.',
    params: [grams(30), mealType],
    announced: false,
  },
  {
    kind: 'meal',
    label: 'Announced carbs',
    group: 'food',
    description:
      'The patient eats and the carbs are entered for the loop (a carb record in Nightscout). No bolus goes with it: the loop has to cover them.',
    params: [grams(40), mealType],
    announced: true,
  },
  {
    kind: 'snack',
    label: 'Snack',
    group: 'food',
    description: 'A few grams of fast carbs nobody entered, as the body draws them by itself.',
    params: [drawnGrams('snack')],
    announced: false,
  },
  {
    kind: 'missed_meal',
    label: 'Missed meal entry',
    group: 'food',
    description: 'A whole mixed meal nobody entered.',
    params: [drawnGrams('missed_meal')],
    announced: false,
  },
  {
    kind: 'stress',
    label: 'Stress',
    group: 'body',
    description: 'A stressful or adrenaline hour: insulin resistance up, liver output up.',
    params: drawnSize('stress', 'min'),
    announced: false,
  },
  {
    kind: 'liver',
    label: 'Liver burst',
    group: 'body',
    description: 'A burst of glucose from the liver, rising and falling over its length.',
    params: drawnSize('liver', 'min'),
    announced: false,
  },
  {
    kind: 'illness',
    label: 'Illness',
    group: 'body',
    description: 'Insulin resistance raised for hours or days; in over 3 h, out over 6 h.',
    params: drawnSize('illness', 'h'),
    announced: false,
  },
  {
    kind: 'activity',
    label: 'Light activity',
    group: 'body',
    description: 'A walk or housework nobody recorded: extra uptake, and more sensitive for hours.',
    params: drawnSize('activity', 'min'),
    announced: false,
  },
  {
    kind: 'exercise',
    label: 'Exercise',
    group: 'body',
    description:
      'Glucose falls during it and again for hours after. Hard exercise also raises liver output for the effort and 30 minutes after.',
    params: [
      ...drawnSize('exercise', 'min'),
      {
        name: 'intensity',
        label: 'Intensity',
        type: 'select',
        options: [
          { value: 'moderate', label: 'Moderate' },
          { value: 'hard', label: 'Hard' },
        ],
        default: 'moderate',
      },
    ],
    announced: false,
  },
  {
    kind: 'sensitivity',
    label: 'Sensitivity change',
    group: 'body',
    description: 'Multiply insulin sensitivity for a time (below 1: more resistant).',
    params: [
      num('factor', 'Factor', 0.2, 5, 0.7, 0.05),
      num('minutes', 'Length', 5, 14 * 1440, 240, 5, 'min'),
      num('ramp', 'Ramp in and out', 0, 720, 30, 5, 'min'),
    ],
    announced: false,
  },
  {
    kind: 'egp',
    label: 'Liver output change',
    group: 'body',
    description: 'Multiply the liver’s glucose output for a time.',
    params: [
      num('factor', 'Factor', 0.3, 3, 1.5, 0.05),
      num('minutes', 'Length', 5, 14 * 1440, 120, 5, 'min'),
      num('ramp', 'Ramp in and out', 0, 720, 15, 5, 'min'),
    ],
    announced: false,
  },
  {
    kind: 'digestion',
    label: 'Digestion slowed or stopped',
    group: 'body',
    description:
      'Slow or stop the stomach for a time, as in gastroparesis or a stomach illness. Food eaten meanwhile waits and is absorbed afterwards.',
    params: [
      num('factor', 'Factor', 0, 1, 0.25, 0.05),
      num('minutes', 'Length', 5, 3 * 1440, 240, 5, 'min'),
      num('ramp', 'Ramp in and out', 0, 240, 0, 5, 'min'),
    ],
    announced: false,
  },
  {
    kind: 'cycle',
    label: 'Hormone cycle',
    group: 'body',
    description: 'A shift in sensitivity for days, as in the luteal week; in and out over 12 h.',
    params: [
      num('days', 'Length', 1, 14, 7, 1, 'days'),
      num('factor', 'Factor', 0.5, 1.2, 0.9, 0.05),
    ],
    announced: false,
  },
  {
    kind: 'dawn',
    label: 'Tonight’s dawn',
    group: 'body',
    description:
      'Set tonight’s dawn dip in sensitivity (03:00–08:00): 0 for none, 0.2 typical, 0.45 strong.',
    params: [num('depth', 'Depth', 0, 0.6, 0.3, 0.05)],
    announced: false,
  },
  {
    kind: 'weak_site',
    label: 'Weak site',
    group: 'site',
    description: 'Insulin acting weaker: part of what is delivered does not arrive.',
    params: drawnSize('weak_site', 'h'),
    announced: false,
  },
  {
    kind: 'site_change',
    label: 'Site change',
    group: 'site',
    description:
      'A new infusion site, where insulin acts faster (below 1) or slower (above 1). Ends a weak or failing site.',
    params: [num('multiplier', 'Absorption time ×', 0.5, 2, 1, 0.05)],
    announced: false,
  },
  {
    kind: 'site_failure',
    label: 'Site failure',
    group: 'site',
    description:
      'A blocked or leaking set: delivery falls toward the fraction given, until changed.',
    params: [
      num('fraction', 'Fraction still arriving', 0, 1, 0, 0.05),
      num('minutes', 'Length', 5, 3 * 1440, 240, 5, 'min'),
      num('ramp', 'Falls over', 0, 240, 30, 5, 'min'),
    ],
    announced: false,
  },
  {
    kind: 'injection',
    label: 'Injection',
    group: 'insulin',
    description: 'Insulin the loop does not know about, as from a pen.',
    params: [num('units', 'Insulin', 0.05, 25, 1, 0.05, 'U')],
    announced: false,
  },
  {
    kind: 'compression',
    label: 'Compression low',
    group: 'sensor',
    description: 'A false low while lying on the sensor. The body is unchanged.',
    params: [
      num('minutes', 'Length', 15, 240, 45, 5, 'min'),
      num('depth', 'Depth', 5, 80, 24, 1, 'mg/dL'),
    ],
    announced: false,
  },
  {
    kind: 'dropout',
    label: 'Sensor dropout',
    group: 'sensor',
    description: 'No readings for a while.',
    params: [num('minutes', 'Length', 5, 720, 20, 5, 'min')],
    announced: false,
  },
  {
    kind: 'sensor_fault',
    label: 'Sensor fault',
    group: 'sensor',
    description:
      'Stuck: the last reading repeats. Jump: every reading is off by a set number of mg/dL. Drift: readings creep further off, reaching the set per cent by the end.',
    params: [
      {
        name: 'fault',
        label: 'Fault',
        type: 'select',
        options: [
          { value: 'stuck', label: 'Stuck' },
          { value: 'jump', label: 'Jump' },
          { value: 'drift', label: 'Drift' },
        ],
        default: 'jump',
      },
      num('minutes', 'Length', 5, 3 * 1440, 60, 5, 'min'),
      {
        ...num('jump', 'Readings off by (a jump)', -100, 100, 30, 1, 'mg/dL'),
        when: { param: 'fault', value: 'jump' },
      },
      {
        ...num('drift', 'Readings off by the end (a drift)', -50, 50, 20, 1, '%'),
        when: { param: 'fault', value: 'drift' },
      },
    ],
    announced: false,
  },
];

export class ActionError extends Error {}

/** Checks params against the spec and fills defaults. Unknown params are refused. */
export function validateParams(
  spec: ActionSpec,
  given: Record<string, unknown>,
): Record<string, number | string> {
  const out: Record<string, number | string> = {};
  const known = new Set(spec.params.map((p) => p.name));
  for (const k of Object.keys(given)) {
    if (!known.has(k)) throw new ActionError(`${spec.kind} has no parameter "${k}"`);
  }
  for (const p of spec.params) {
    const v = given[p.name];
    const empty = v === undefined || v === null || v === '';
    if (p.type === 'number' && p.when !== undefined) {
      const other = spec.params.find((q) => q.name === p.when?.param);
      const chosen = given[p.when.param] ?? (other?.type === 'select' ? other.default : undefined);
      if (chosen !== p.when.value) {
        if (!empty) {
          throw new ActionError(`${p.name} goes only with ${p.when.param} ${p.when.value}`);
        }
        continue;
      }
    }
    if (empty) {
      if (p.type === 'select') out[p.name] = p.default;
      else if (p.default !== undefined) out[p.name] = p.default;
      else if (!p.optional) throw new ActionError(`${p.name} is needed`);
    } else if (p.type === 'number') {
      const n = typeof v === 'string' ? Number(v) : v;
      if (typeof n !== 'number' || !Number.isFinite(n) || n < p.min || n > p.max) {
        throw new ActionError(`${p.name} must be a number from ${p.min} to ${p.max}`);
      }
      out[p.name] = n;
    } else {
      if (typeof v !== 'string' || !p.options.some((o) => o.value === v)) {
        throw new ActionError(
          `${p.name} must be one of ${p.options.map((o) => o.value).join(', ')}`,
        );
      }
      out[p.name] = v;
    }
  }
  return out;
}

export function findAction(kind: string): ActionSpec | undefined {
  return ACTIONS.find((a) => a.kind === kind);
}
