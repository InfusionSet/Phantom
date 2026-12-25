# 4. Act

Act is where you do things to the patient. Almost everything here is **kept from the loop**: it
has to notice from glucose alone, as it would with a real person. That is the test.

<img src="./img/act.png" width="300" alt="Act: the Eat button and tiles grouped by what they act on">

Each tile opens a form. The tile's left edge tells you who will know about it:

- **Orange**: the loop is not told.
- **Green**: the loop is told, through Nightscout.
- **Blue**: a command to AndroidAPS itself (at the bottom of the page).

## Daily life

<img src="./img/act-life.png" width="300" align="right" alt="Daily life: the switch and today's plan, with what has happened of it">

Left alone, the patient never eats or moves, and the loop has nothing to do. Tick **The patient
lives an ordinary day by itself** and it does the ordinary things on its own:

- wakes and goes to bed, later at the weekend;
- eats breakfast, lunch and dinner at about the times you set, at varied sizes and speeds (a
  pizza night now and then), and the odd snack;
- exercises on some days: a walk, a run, a bike ride, a swim, the gym, a team sport;
- and gets things wrong, as people do: a meal entered late or never, carbs counted wrong, a snack
  nobody entered, sometimes a stressful afternoon or the start of an illness.

Each day's plan is new, drawn from the [seed](tune.md#seed-and-starting-over), so the same seed
gives the same days. The card lists today's plan: what is **done**, what is **coming**, and what was
**skipped** (it was already past when you switched it on, or Phantom was paused then). Green dots
are food the loop is told about, orange ones what it is not. Untick the box and the rest of
today's plan is **cancelled**; what already happened goes on (a meal still digests).

What happened also shows under **What happened** on [Watch](watch.md), tagged *daily life*, and
in Nightscout as a person would log it:

- food that is entered goes in as **carbs** the loop uses, with the grams the person counted (which
  a misjudged meal makes different from what was eaten), late if it was entered late;
- **exercise** goes in as an *Exercise* entry with its length;
- food nobody entered, waking, bed, stress and illness go in as **Notes**, which hold no carbs, so
  the loop cannot use them. Untick **Notes in Nightscout** under *Shape the day* to leave them out.

For AndroidAPS to take the carbs it has to accept carbs from Nightscout (see
[AndroidAPS](androidaps.md)): Phantom's entries arrive the same way as the Eat button's.

**Shape the day** sets the weekday wake and bed times, how much later the weekend runs, each
meal's time and usual carbs (0 for a meal never eaten), how much times and sizes vary, snacks a
day, exercise days a week, and how often each messy part happens. Saving plans the rest of today
again; what already happened stays. It is off by default, because it writes carb entries into
Nightscout.

<br clear="right">

## How the forms work

<img src="./img/act-stress.png" width="300" align="right" alt="The Stress form: how long, how strong, and what it will do">

Every form has the same parts:

1. A plain explanation of what happens to the body, often with what it does **left alone**
   (with no loop correcting it) to an average adult.
2. Fields with sensible values already in them. You can press the button straight away.
3. A line that says, in numbers, what your values will do ("Insulin works 20 % weaker and the
   liver puts out 15 % more glucose").
4. A coloured line that says what the loop gets to know.
5. **Cancel**, and a button that starts it.

Two fields come up again and again:

- **How long**: the length. Leave it empty and Phantom picks a length, the way it would happen by
  itself. The hint under it says the usual range.
- **How strong**: **Mild**, **Typical**, **Strong**, or **Random** (Phantom picks between mild
  and strong). Mild and strong are the gentle and hard ends of what happens to real people.

After you start something, a message at the bottom of the screen confirms it, it shows on
[Watch](watch.md) under **Going on now** and **What happened**, and it can be stopped early there.

<br clear="right">

## Eat

<p>
<img src="./img/act-eat.png" width="260" alt="The Eat form: quick picks, carbs and how fast it digests">
<img src="./img/act-eat-end.png" width="260" alt="The end of the Eat form: whether the loop hears about it">
</p>

One form for all eating.

- **Quick picks** fill in the rest: *Hypo treatment* (15 g glucose), *Snack* (10 g fast), *Meal*
  (40 g mixed), *Big meal* (80 g mixed), *Pizza* (70 g high fat).
- **Carbs**: grams of carbohydrate.
- **How fast it digests**: how quickly the food turns into glucose.

  | Choice | Like | Half absorbed in about |
  | --- | --- | --- |
  | Glucose | Tablets, juice | 35 min |
  | Fast | Sweets, white bread | 50 min |
  | Mixed | An ordinary meal | 1 h |
  | Slow | Pasta, beans | 1 h 40 min |
  | High fat | Pizza, fried food: some early, most of it late | 3 h |

- **Does the loop hear about it?**
  - **Yes, tell the loop**: Phantom writes a carb entry to Nightscout, as if the person had
    typed the carbs into the loop. **No bolus goes with it**: the loop has to cover the carbs
    itself.
  - **No, keep it secret**: the loop sees only glucose rising. This is the "forgot to enter the
    meal" test.

To enter carbs the patient does **not** eat (a wrong carb count), use **Enter carbs** under
[Tell AndroidAPS](#tell-androidaps).

## Things that happen to the body

<img src="./img/act-exercise.png" width="300" align="right" alt="The Exercise form">

Nobody tells the loop about any of these.

| Tile | What happens | Left alone, typical |
| --- | --- | --- |
| **Stress** | Stress hormones: insulin works less well and the liver releases more glucose. | 2 hours lifts glucose about 33 mg/dL |
| **Liver dump** | The liver lets go of extra glucose, building up and dying away. Nothing was eaten, no insulin is missing: a rise the loop cannot explain. | 60 minutes lifts glucose about 26 mg/dL |
| **Illness** | The body resists insulin. Builds over 3 hours, lasts as long as you set (in hours), fades over 6 hours after. | 24 hours: +35 mg/dL after 4 hours, +110 mg/dL by its end |
| **Walk or housework** | Light activity nobody recorded: muscles take up extra glucose, and insulin works a little better for a few hours. | 30 minutes lowers glucose about 17 mg/dL |
| **Exercise** | A run or a ride. Glucose is burned during it, and insulin keeps working better for many hours after, so a low can come late. **How hard**: *Moderate* (jog, bike ride) or *Hard* (intervals, a race), which also makes the liver push glucose up during the effort, so glucose can rise first. | 45 minutes: −45 mg/dL, still −25 mg/dL 8 hours on |
| **Hormone cycle** | A slow shift lasting days, as in the week before a period. **Insulin works at** a per cent of normal (below 100 resists insulin) for a number of days, coming in and going out over 12 hours. | |
| **Dawn rise tonight** | Before waking, hormones make the body resist insulin; glucose rises between 03:00 and 08:00, most around 05:30. Phantom picks a strength each night; this sets tonight's (0 for none, 20 typical, 45 strong). | |

<br clear="right">

## Insulin and the infusion site

<img src="./img/act-site-failure.png" width="300" align="right" alt="The Site failure form">

The pump, and so the loop, believe every unit went in. What reaches the body is another matter.

| Tile | What happens |
| --- | --- |
| **Secret injection** | A dose from a pen or syringe that never reaches the loop's records. The loop sees glucose fall and cannot tell why. |
| **Weak site** | The site absorbs badly (scar tissue, an old cannula): part of every dose is lost. Typical: 8 hours with 30 % lost, lifting glucose about 59 mg/dL left alone. |
| **Site failure** | A blocked or leaking set. **Insulin still getting through** (0 % is nothing), **How long**, and **Fails over** (0 for a sudden failure, or minutes to fade out). Ends after its length or at a site change. |
| **Site change** | A fresh infusion set, which ends a weak or failed site. **Time insulin takes to absorb** makes the new site faster (50 % is twice as fast) or slower (200 % twice as slow) than normal, since no two sites are alike. |

<br clear="right">

## The sensor

<img src="./img/act-sensor-fault.png" width="300" align="right" alt="The Sensor fault form: stuck, jump or drift">

The body is fine. Only the readings the loop gets are wrong. The grey blood line on Watch's chart
shows the truth underneath.

| Tile | What happens |
| --- | --- |
| **Compression low** | Lying on the sensor makes it read low while blood glucose is fine. A loop that believes it cuts insulin for no reason. Real ones are about 24 mg/dL deep and last about 45 minutes. |
| **Signal loss** | No readings reach Nightscout until it ends. The loop is left without data; blood glucose carries on. |
| **Sensor fault** | **Stuck**: the last reading repeats. **Jump**: every reading is off by the same amount in mg/dL (negative reads low). **Drift**: readings creep further off the longer it lasts, up to the per cent you set by the end. |

<br clear="right">

## Set it by hand

Direct dials on the body, for anything the lists above do not cover.

| Tile | What it sets |
| --- | --- |
| **Insulin sensitivity** | How well insulin works, as a per cent of normal: 70 is resistant (the same dose does 30 % less), 150 is sensitive. For a heavy dinner that needs more insulin, a hot day. With how long, and how long it eases in and out. |
| **Liver glucose output** | How much glucose the liver releases, as a per cent of normal. Above 100 pushes glucose up (stress hormones, some medicines); below 100 pulls it down (alcohol). |
| **Digestion** | How fast food reaches the blood, as a per cent of normal: 25 is a slow stomach, 0 stops it. For gastroparesis or a stomach illness. Carbs eaten meanwhile wait and arrive when it ends, so a loop that was told about a meal has given its insulin long before the food comes. |

These stack on top of whatever else is going on: the meters on Watch show the result.

## Tell AndroidAPS

<p>
<img src="./img/act-aaps.png" width="260" alt="Tiles for commands to AndroidAPS">
<img src="./img/act-temp-target.png" width="260" alt="The Temp target form">
</p>

Commands to the loop itself, not the patient. How they reach AndroidAPS depends on whether
Phantom is paired; [AndroidAPS](androidaps.md) explains the two ways. The line under the heading
says which way they go now.

| Tile | What it does |
| --- | --- |
| **Enter carbs** | A carb entry in AndroidAPS for food the patient **never eats**: the wrong-carb-count test. **When** can be in the past (carbs entered late) or the future. |
| **Temp target** | **Set** a glucose the loop aims for, for a while, instead of its usual target: higher before exercise, lower before a meal. With a reason AndroidAPS records (*Custom*, *Activity*, *Eating soon*, *Hypo*). Or **End** the temp target. |
| **Profile switch** | Switch AndroidAPS to another profile from the profile Phantom read from Nightscout, or (paired) scale the profile in use: 120 % means 20 % more basal and stronger ratios. **How long**: 0 is until the next switch. |
| **Loop mode** | *Closed loop* (doses by itself), *Open loop* (suggests; a person confirms), *Low-glucose suspend* (only cuts insulin when low), *Suspended* (makes no changes), or *Pump disconnected* (as if the pump were taken off). For a length, or 0 for until changed. |
| **Bolus** | Paired only. AndroidAPS checks a dose against its own limits and delivers it through its pump. |
| **Bolus wizard** | Paired only. AndroidAPS's own bolus calculator works out a dose from the carbs, its glucose, and what is on board, with switches for each part and a share of the worked-out dose. |
| **Temp basal** | Paired only. **Set** a basal rate for a while (0 stops basal), or **End** it and go back to the profile's basal. The loop may change it again at its next run. |

- **Send it** (on carbs, temp target, profile switch and loop mode): *the best way available*
  (signed when paired, a Nightscout record otherwise), or force one way.
- **Preview only** (bolus and wizard) asks AndroidAPS what it would do and delivers nothing. The
  answer appears at the bottom of the screen.
- Anything that **delivers insulin** (bolus, wizard, setting a temp basal) asks *Deliver insulin?*
  first, and only works with a password set and delivery armed. See [Safety gates](safety.md).
- When the patient gets insulin from one of these: when AndroidAPS's own record of the delivery
  reaches Nightscout, exactly as for the loop's own doses.

<p>
<img src="./img/act-loop-mode.png" width="260" alt="The Loop mode form">
<img src="./img/act-profile-switch.png" width="260" alt="The Profile switch form">
</p>

Next: [Tune](tune.md).
