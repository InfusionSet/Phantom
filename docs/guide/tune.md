# 5. Tune

Tune sets who the patient is and how its body behaves. These are the conditions of a test run:
set them before you start one, not in the middle. Each card has its own save button, and changes
on a card do nothing until it is saved.

## The patient

<img src="./img/tune.png" width="300" align="right" alt="The patient card: who, and the insulin in the pump">

Phantom builds a body that a given set of pump settings is right for. Give AndroidAPS the same
numbers in its profile and the loop starts out well tuned. Give it different numbers to test a
wrong profile.

**Who** picks the patient:

| Patient | Weight | Basal | ISF | Carb ratio |
| --- | --- | --- | --- | --- |
| Adult, average | 70 kg | 0.8 U/h | 50 mg/dL per U | 10 g per U |
| Adult, sensitive to insulin | 60 kg | 0.45 U/h | 90 | 16 |
| Adult, resistant to insulin | 100 kg | 1.8 U/h | 22 | 5 |
| Adult, very resistant (large doses) | 110 kg | 3.0 U/h | 12 | 3 |
| Teenager | 55 kg | 1.0 U/h | 40 | 8 |
| Child | 30 kg | 0.4 U/h | 150 | 18 |
| Custom: my own numbers | your own | | | |

- **Basal** is the background insulin, per hour, that holds glucose steady with no food.
- **ISF** (insulin sensitivity factor, or correction factor) is how far 1 unit lowers glucose.
- **Carb ratio** is how many grams of carbs 1 unit covers.

The line under **Who** repeats the chosen patient's numbers. With **Custom**, you type them in.
If a custom patient's numbers are hard to build a body for, a warning says which one may be
implausible.

**Insulin in the pump** is how fast the insulin acts in the patient: *Rapid* (lispro, aspart,
glulisine), *Faster aspart* (Fiasp) or *Ultra-rapid lispro* (Lyumjev). Set AndroidAPS's insulin
type to match, or not, as the test needs.

**Large doses and large meals act slower** is off unless you tick it. A real body takes a large
bolus in more slowly than a small one, takes a large meal in over a longer time than a small one,
and lets the faster insulins start working sooner by more than they peak sooner. Off, every dose
and every meal has the same shape whatever its size, which is the published model and what
Phantom has always done. Tick it to test a pump driver or a loop with large boluses (20 units and
up) or large meals (80 grams and up); small doses and small meals stay as they were
([model spec §5.5](../model.md#55-dose-size-absorption-that-slows-with-the-depot-opt-in)).

**Save patient** asks first, because a different patient or insulin **starts the patient over** at
a steady glucose. The readings already in Nightscout stay there.

<br clear="right">

## How much the body varies

<p>
<img src="./img/tune-variation.png" width="260" alt="How much the body varies: level, drift and chaos">
<img src="./img/tune-pattern.png" width="260" alt="The time-of-day pattern as 24 bars">
</p>

A real body is never exactly its profile. This card sets how far Phantom's patient strays, in two
parts:

- **Resistance drift** (0 to 2): how far insulin resistance moves through the day and from one
  day to the next: the daily pattern, the dawn rise, and slow wandering. At 0 the body needs
  exactly its set basal.
- **Chaos** (0 to 10): how often things happen by themselves that nobody tells the loop (a liver
  dump, a stressful hour, an unrecorded walk, an illness), and how hard they hit. At 0, none do.
  Chaos also makes each meal and each dose absorb a little differently, and each new infusion site
  a little faster or slower.

**How much the body varies by itself** sets both at once:

| Level | Drift | Chaos | Like |
| --- | --- | --- | --- |
| Off | 0 | 0 | The body is exactly its settings. On the right basal, glucose stays flat. |
| Low | 0.5 | 0.5 | A steady person on quiet days. |
| Realistic | 1 | 1 | An ordinary person: resistance wanders, and a few things happen every day. |
| High | 1.6 | 2 | A hard-to-manage person: growth, illness, a rough week. A stress test. |

You can then change the two numbers by hand. **What happens by itself at this chaos** lists each
kind of event and how often it comes at the chaos you typed, before you save.

### Time of day

**Time of day this patient resists insulin**: most people are more resistant at some time of day.
Pick one (*the same all day*, *resistant in the morning*, *in the afternoon*, *in the evening and
at night*, and combinations), or let the seed pick. The bars show insulin sensitivity hour by
hour from this pattern alone (100 % is the day's average); short bars are resistant hours, and the
marked bar is the hour it is now for the patient. The dawn rise comes on top of this, and the line
under the bars says how strong tonight's will be.

### Test mode

**Test mode** switches off all drift, all events the body starts by itself, and the sensor's noise
and faults, whatever is set above. Only what you do changes the patient, so a run can be repeated
exactly. Watch shows a notice while it is on.

**Save variation** saves the card. It does not start the patient over.

## Insulin and sensor

<img src="./img/tune-insulin.png" width="300" align="right" alt="Where the insulin comes from, and the sensor's noise">

**Where the patient's insulin comes from**:

- **The loop** (the normal way): Phantom reads what the loop delivered from Nightscout and gives
  the patient exactly that. If no profile has been read from Nightscout, the patient's own basal
  stands in for the profile's schedule.
- **A fixed basal set here**: the loop is ignored. For watching the patient on its own, with no
  loop. **Fixed basal** is the rate; leave it empty for the patient's own basal, which holds it
  steady.

**Sensor noise** is how much the readings jitter around the truth, in mg/dL: 7.9 is like a Dexcom
G6, 0 is a perfect sensor.

<br clear="right">

## Seed and starting over

<img src="./img/tune-start-over.png" width="300" align="right" alt="Asked before starting the patient over">

**Random seed**: everything random in Phantom (the body's drift, the events it starts by itself,
the sensor's noise) comes from this one number. The same seed and the same actions give the same
patient, so a run can be repeated. **Save seed** asks first, because a new seed is a new run of
luck and starts the patient over.

**Start the patient over** puts the patient back at a steady glucose, and Phantom forgets its own
readings and events. It asks first. What is already in Nightscout stays there, and the settings
stay as they are.

<br clear="right">

More about the body behind these settings: [the patient model](../model.md), in particular its
sections on presets (§4.4), insulin (§5) and the body's own variability (§7.6).

Next: [Connect](connect.md).
