/**
 * The actions the UI shows as buttons and the REST API accepts at
 * POST /api/actions/:kind. The server owns this list; the web page draws its
 * panel from GET /api/actions, so adding or changing an action touches only here.
 *
 * PROVISIONAL: these are placeholders named after the kinds of event Phantom
 * will simulate. Their final names, parameters, ranges and defaults come from the
 * model spec's disturbance catalogue; until the model lands, accepted actions are
 * logged but change nothing in the (stub) patient.
 */

export interface NumberParam {
  name: string;
  label: string;
  type: 'number';
  unit?: string;
  min: number;
  max: number;
  step?: number;
  default: number;
}

export interface SelectParam {
  name: string;
  label: string;
  type: 'select';
  options: { value: string; label: string }[];
  default: string;
}

export type ParamSpec = NumberParam | SelectParam;

export interface ActionSpec {
  kind: string;
  label: string;
  group: 'food' | 'body' | 'site' | 'sensor';
  description: string;
  params: ParamSpec[];
  /** Whether the action is written to Nightscout, so the loop knows about it. */
  announced: boolean;
}

const duration = (def: number, max = 24 * 60): NumberParam => ({
  name: 'minutes',
  label: 'Duration',
  type: 'number',
  unit: 'min',
  min: 5,
  max,
  step: 5,
  default: def,
});

const severity: SelectParam = {
  name: 'severity',
  label: 'Severity',
  type: 'select',
  options: [
    { value: 'mild', label: 'Mild' },
    { value: 'moderate', label: 'Moderate' },
    { value: 'severe', label: 'Severe' },
  ],
  default: 'moderate',
};

const grams: NumberParam = {
  name: 'grams',
  label: 'Carbs',
  type: 'number',
  unit: 'g',
  min: 1,
  max: 200,
  step: 1,
  default: 40,
};

const absorption: SelectParam = {
  name: 'speed',
  label: 'Absorption',
  type: 'select',
  options: [
    { value: 'fast', label: 'Fast' },
    { value: 'medium', label: 'Medium' },
    { value: 'slow', label: 'Slow' },
  ],
  default: 'medium',
};

export const ACTIONS: readonly ActionSpec[] = [
  {
    kind: 'carbs-announced',
    label: 'Meal (announced)',
    group: 'food',
    description: 'The patient eats and tells the loop: a carb treatment goes to Nightscout.',
    params: [grams, absorption],
    announced: true,
  },
  {
    kind: 'carbs-unannounced',
    label: 'Meal (unannounced)',
    group: 'food',
    description: 'The patient eats and tells no one. The loop has to find it in the glucose.',
    params: [grams, absorption],
    announced: false,
  },
  {
    kind: 'exercise',
    label: 'Exercise',
    group: 'body',
    description:
      'Higher insulin sensitivity and glucose uptake while it lasts, and for hours after.',
    params: [duration(45, 240), severity],
    announced: false,
  },
  {
    kind: 'stress',
    label: 'Stress',
    group: 'body',
    description: 'Stress hormones raise glucose output and insulin resistance.',
    params: [duration(60, 480), severity],
    announced: false,
  },
  {
    kind: 'liver-dump',
    label: 'Liver dump',
    group: 'body',
    description: 'A burst of glucose from the liver, as with dawn phenomenon or adrenaline.',
    params: [duration(60, 240), severity],
    announced: false,
  },
  {
    kind: 'illness',
    label: 'Illness',
    group: 'body',
    description: 'Raised insulin resistance over hours to days.',
    params: [duration(24 * 60, 7 * 24 * 60), severity],
    announced: false,
  },
  {
    kind: 'site-problem',
    label: 'Site problem',
    group: 'site',
    description: 'Insulin from the pump is absorbed slowly or partly, like a kinked or worn site.',
    params: [duration(6 * 60, 3 * 24 * 60), severity],
    announced: false,
  },
  {
    kind: 'sensor-event',
    label: 'Sensor event',
    group: 'sensor',
    description: 'What the CGM reports goes wrong for a while; the body is unchanged.',
    params: [
      {
        name: 'event',
        label: 'Event',
        type: 'select',
        options: [
          { value: 'compression-low', label: 'Compression low' },
          { value: 'noise', label: 'Noisy readings' },
          { value: 'gap', label: 'Missed readings' },
          { value: 'drift', label: 'Calibration drift' },
        ],
        default: 'compression-low',
      },
      duration(30, 12 * 60),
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
    if (v === undefined) {
      out[p.name] = p.default;
    } else if (p.type === 'number') {
      if (typeof v !== 'number' || !Number.isFinite(v) || v < p.min || v > p.max) {
        throw new ActionError(`${p.name} must be a number from ${p.min} to ${p.max}`);
      }
      out[p.name] = v;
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
