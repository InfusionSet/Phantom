# 3. Watch

Watch shows what is happening to the patient and what the loop makes of it. Nothing on it changes
the patient, except the **Stop** buttons next to things that are going on now.

The page refreshes itself every 30 seconds, and whenever you come back to it.

<img src="./img/watch.png" width="300" alt="The top of Watch: the health row, the glucose number and the chart">

## The top bar

- **Running**, **Paused** or **Not started**: whether the patient is alive and its sensor
  reading. The button next to it is **Pause**, **Resume** or **Start**
  ([First start](first-start.md#starting-the-patient)).

## The health row

Three pills, each green when all is well. Tap one to go to [Connect](connect.md).

| Pill | Green means | Otherwise |
| --- | --- | --- |
| **Nightscout** | Phantom reached Nightscout last time it tried. | *problem* (the last try failed; Connect says why), *not checked yet*, *readings waiting* (more than 3 readings could not be sent yet and are queued), or *not set up* (no `NIGHTSCOUT_URL`). |
| **Loop** | The loop reported to Nightscout in the last 16 minutes. It says how long ago. | *quiet for …* (the loop has not reported for more than 16 minutes) or *no reports* (none in the chart's time window). |
| **AndroidAPS** | Phantom is paired with AndroidAPS and the pairing is complete. | *not paired*. That is fine: pairing is optional ([AndroidAPS](androidaps.md)). |

Under the pills, notices appear when something needs saying: **Test mode is on** (nothing varies
by itself; see [Tune](tune.md#test-mode)), the offer to
[fill in a fresh Nightscout's history](first-start.md#a-fresh-nightscout-has-no-past), or
**The patient is not ready yet**.

## Glucose now

<img src="./img/watch-chart.png" width="300" align="right" alt="The glucose number, the real blood glucose and the chart">

- **The big number** is the last sensor reading, in mg/dL: what the loop sees. Next to it is the
  trend arrow (→ steady, ↗ rising, ↑ rising fast, ⇈ very fast, and the same downwards) and a word
  for the range: *very low* (under 54), *low* (under 70), *in range* (70 to 180), *high* (up to
  250), *very high*. Under it: when the reading was made. If it is more than 11 minutes old, it
  says how old, as a warning.
- **Real blood glucose** is the truth: the glucose in the patient's blood right now. The loop
  never sees it. The sensor measures the fluid under the skin, which trails the blood by several
  minutes, and adds its own noise, so the two differ, most of all when glucose moves fast.

## The chart

- **3 h, 6 h, 12 h, 24 h** pick how far back it shows.
- **The purple line** is the sensor: the readings the loop gets. **The dashed grey line** is the
  real blood glucose.
- The green band is the target range, 70 to 180 mg/dL.
- Touch or hover over the chart to read the time, the sensor reading and the blood glucose at that
  point.
- Above the plot are two rows of markers:
  - **Patient**: what happened to the patient. **Orange** means the loop was not told (a secret
    meal, stress, a site failure). **Green** means the loop was told (a meal entered as carbs).
    A **ring** means the body did it by itself ([Tune › variation](tune.md#how-much-the-body-varies)).
  - **Loop**: what the loop did, in **blue**: boluses, micro-boluses (SMBs), carbs it recorded.
- When there are no readings in the window yet, the chart says why: not started, paused, or the
  next reading's time.

<br clear="right">

## The loop's picture against the truth

<img src="./img/watch-compare.png" width="300" align="right" alt="The loop thinks, against really">

A loop works from what it is told and what the sensor says. Phantom knows the truth. This card
puts them side by side, from the loop's last report to Nightscout:

| Row | The loop thinks | Really |
| --- | --- | --- |
| **Glucose** | The sensor reading, and where the loop forecasts glucose will end up | The blood glucose |
| **Carbs still to absorb** | Its COB (carbs on board) | The carbs still in the patient's gut, and how fast they are going in |
| **Insulin still to act** | Its IOB (insulin on board), which leaves out the profile's basal | All the insulin still under the skin, basal included |
| **Basal** | The rate it last set | The rate reaching the patient, and where that comes from |

The two IOB figures are counted differently, so they are never equal; watch how they move. A loop
that was not told about a meal shows no COB while the patient's gut is full. After a secret
injection, the loop's IOB stays low while the real insulin is high.

**Why it did what it did, in its own words** opens the loop's own explanation of its last
decision (AndroidAPS's "reason" text).

Under the card: when the loop last reported. If it has not reported, the card says what to check.

<br clear="right">

## The body right now

<img src="./img/watch-body.png" width="300" align="right" alt="Meters for the body, and what is going on now">

Meters for how the body is working at this moment, each against normal (100 %). A meter that is
off normal is highlighted.

| Meter | What it means |
| --- | --- |
| **Insulin works at** | Insulin sensitivity. Below 100 % the body is resistant: the same dose does less. Above, it is sensitive. |
| **Liver puts out** | How much glucose the liver is releasing. Above 100 % pushes glucose up. |
| **Insulin getting through** | The share of the pump's insulin that reaches the body. Below 100 % means site trouble. |
| **Site absorption time** | Shown when the infusion site absorbs faster or slower than normal. |
| **Activity** | Shown while muscles are burning extra glucose (a walk, exercise). |

**Going on now** lists every disturbance in force: what it is, how strong, who started it (you,
or the body by itself), when, and how long it has left. **Stop** ends one early. Some carry on
fading after they end (exercise keeps insulin working better for hours); those say *ended, fading
out* and have no Stop button.

**What makes up the …%** breaks the insulin sensitivity into its parts, which multiply together:

- **Time of day**: this patient's daily pattern ([Tune](tune.md#time-of-day)).
- **Dawn**: the early-morning rise, now and tonight's strength.
- **Hour-to-hour wander** and **Day-to-day wander**: slow random drift, as in a real body.
- **Under the skin**: the glucose the sensor measures, a few minutes behind the blood.

<br clear="right">

## What happened

<img src="./img/watch-happened.png" width="300" align="right" alt="A list of what happened, newest first">

Everything in the chart's time window, newest first.

- **All**, **Patient**, **Loop** filter the list.
- A patient row says what happened and its details (*40 g, mixed*; *2 h, typical strength*), with
  tags: **loop told** or **loop not told**, **by itself** when the body did it, and **Nightscout
  refused: …** when a carb entry meant for the loop did not get through.
- A loop row is something the loop did: **Bolus**, **Micro-bolus**, **Carbs recorded**, and
  other records it uploaded.
- The loop's temp basals are hidden at first, as there are many. **Show the loop's temp basals
  too** brings them in.
- Past 40 rows, **Show all** shows the rest.

<br clear="right">

Next: [Act](act.md).
