# Using Phantom

Phantom is a pretend person with type 1 diabetes. It has a body that turns food into glucose and
uses insulin to bring it down, and a CGM sensor that reads that glucose every 5 minutes. You point
a loop (AndroidAPS for now) at it, and you can see how the loop copes: with meals it was told
about, meals it was not told about, exercise, illness, a blocked infusion site, a sensor that reads
wrong, and a body that is never quite the same two days running.

This guide is for someone who has never used it. It walks through setting it up, then every part
of its web page, with pictures taken from a phone.

> **Bench testing only.** Phantom is not a medical device. Nothing it shows is about a real person,
> and nothing it shows should ever be used to decide a treatment. Never point a loop that doses a
> real person at a Nightscout site that Phantom writes to.

## How it fits together

```
 Phantom ──glucose readings──▶ Nightscout ──▶ AndroidAPS (BG source: Nightscout)
    ▲                                              │
    └──────── what the loop did (insulin) ◀─────────┘
```

1. Every 5 minutes Phantom's sensor makes a reading and sends it to your
   [Nightscout](https://nightscout.github.io/) site.
2. AndroidAPS, set to take its glucose from Nightscout, sees the reading and decides what to do:
   a temp basal, a small automatic bolus, nothing.
3. AndroidAPS uploads what it did to Nightscout, as it always does.
4. Phantom reads that back and gives the insulin to its body. Glucose moves, and the next reading
   shows it.

You stand outside this loop and change the patient: feed it, stress it, make it ill, break its
infusion site or its sensor. You decide whether the loop is told.

## The guide

| Page | What it covers |
| --- | --- |
| [1. Install](install.md) | Docker, Docker Compose, the Unraid template, the Nightscout token and its permissions, the password |
| [2. First start](first-start.md) | Logging in, starting the patient, filling in a fresh Nightscout's history, setting up AndroidAPS |
| [3. Watch](watch.md) | The glucose chart, the loop's picture against the truth, what the body is doing, what happened |
| [4. Act](act.md) | The daily-life mode (the patient eats, exercises and sleeps by itself), eating, the things that happen to the body, insulin and site trouble, sensor trouble, commands to AndroidAPS |
| [5. Tune](tune.md) | Who the patient is, how much its body varies by itself, where its insulin comes from, the seed, starting over |
| [6. Connect](connect.md) | The Nightscout link, the glucose history, AndroidAPS pairing and arming, facts about this Phantom |
| [7. AndroidAPS](androidaps.md) | The two ways Phantom sends commands into AndroidAPS, and pairing by PIN step by step |
| [8. Safety gates](safety.md) | The password, arming, and the questions Phantom asks before it does anything big |
| [9. Troubleshooting](troubleshooting.md) | When something does not work |
| [Words used](glossary.md) | Temp target, carb ratio, ISF, IOB, COB, SMB and the rest, in plain words |

## A quick tour

The page has four areas, picked from the bar at the bottom of a phone (on a wide screen, Watch
stays on the left and the other three share the right):

<p>
<img src="./img/watch.png" width="190" alt="Watch: the glucose number and chart">
<img src="./img/act.png" width="190" alt="Act: tiles for things to do to the patient">
<img src="./img/tune.png" width="190" alt="Tune: the patient's settings">
<img src="./img/connect.png" width="190" alt="Connect: the Nightscout link">
</p>

- **Watch**: what is happening. The sensor reading the loop sees, the real blood glucose it
  cannot see, a chart of both, and what the loop believes set against the truth.
- **Act**: do something to the patient. Eat, exercise, get ill, lose insulin at the site, break
  the sensor. Or switch on daily life, and the patient eats, exercises and sleeps by itself. And
  send commands to AndroidAPS itself.
- **Tune**: who the patient is and how its body behaves. Change these between test runs, not in
  the middle of one.
- **Connect**: the links to Nightscout and AndroidAPS, and whether they are healthy.

## More detail

This guide says what each control does. For the numbers behind it:

- [The REST API](../api.md): everything the page does, for scripts.
- [The patient model](../model.md): the equations, where every number comes from, and what each
  disturbance does to the body.
- [AndroidAPS client control](../aaps-client-control.md): how pairing and signed commands work.
- [The design](../design.md): why Phantom is built the way it is.

The pictures in this guide come from a script, so they can be taken again after the page changes:
see [tools/screenshots](../../tools/screenshots/README.md).
