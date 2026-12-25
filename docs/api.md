# Phantom's REST API

Everything the web page does goes through this API, so anything you can click you can also script.
All bodies are JSON. Errors come back as `{"error": "plain message"}` with a 4xx status for
something wrong with the request, 500 for a fault in Phantom.

Times are milliseconds since 1970 (UTC), like Nightscout's `date` field. Glucose is in mg/dL.

**The password.** With `PHANTOM_PASSWORD` set, every call except `/api/health`, `/api/auth`,
`/api/login` and `/api/logout` answers 401 without it. Scripts send it as a bearer token
(`Authorization: Bearer <password>`). The page asks for it once: `POST /api/login` with
`{"password": "…"}` sets a session cookie, `POST /api/logout` clears it, and `GET /api/auth` says
whether a password is needed and whether this request has it. Without a password everything works
for whoever reaches the port, except the commands that make AndroidAPS deliver insulin.

## Status

| Call | What it does |
| --- | --- |
| `GET /api/health` | `{"ok": true}` when the server is up. The container healthcheck uses it. |
| `GET /api/info` | Version, model version, whether the patient is ready (`modelReady`) and the settings from the environment, with the token shown only as `set` or `unset`. |
| `GET /api/state` | Running or paused, deterministic mode, the latest reading, the last tick time, the Nightscout link status, and `patient`: the patient's truth now (below). |

`patient` in `/api/state` is what the loop never sees:

```json
{
  "at": 1796421600000,
  "plasma": 131.2,
  "interstitial": 128.9,
  "sensor": 127,
  "insulin": { "source": "loop", "scheduleFrom": "profile switch", "basalNow": 0.9, "depotUnits": 1.6, "plasmaMuPerL": 14.1 },
  "carbs": { "inGutGrams": 12.5, "absorbingGramsPerMinute": 0.21 },
  "modifiers": { "sensitivity": 0.92, "liver": 1.05, "extraUptake": 0, "absorbed": 1, "site": 1 },
  "drift": { "pattern": "llh", "patternNow": 0.95, "dawnTonight": 0.22, "dawnNow": 1, "walkHour": 0.03, "walkDay": -0.05 },
  "deterministic": false
}
```

- `plasma` is blood glucose, `interstitial` the glucose under the skin the sensor reads, `sensor` the
  last reading (`null` in a sensor gap).
- `insulin.source` is `loop` (insulin rebuilt from the loop's Nightscout records) or `manual` (a basal
  rate set here). `scheduleFrom` says where the scheduled basal comes from: `profile switch`,
  `profile`, or `patient` (no profile read: the patient's own basal).
- `modifiers` multiply the body as it is now: insulin sensitivity, liver output, extra glucose
  uptake from activity, the fraction of delivered insulin that arrives, and how slowly the site
  absorbs (above 1 is slower).
- `drift` is the daily pattern and dawn, and the two slow random walks of sensitivity (as `ln`
  offsets).

## Glucose and history

`GET /api/history?hours=6` (0.25 to 168 hours) returns everything the chart shows for that window:

```json
{
  "from": 1796400000000,
  "to": 1796421600000,
  "readings": [{ "date": 1796421300000, "sgv": 132, "direction": "Flat", "plasma": 135.1 }],
  "events": [ /* what happened to the patient: see Actions */ ],
  "loop": {
    "treatments": [ { "identifier": "…", "eventType": "SMB", "insulin": 0.4, "isSMB": true, "date": 1796421000000 } ],
    "devicestatus": [ { "date": 1796421000000, "iob": 1.2, "cob": 15, "eventualBG": 118, "reason": "…", "enactedRate": 0.8, "enactedSmb": null } ]
  }
}
```

`events` is what happened to the patient: what you did, and what the body did by itself.
`loop` is what the loop wrote to Nightscout: its treatments (boluses, SMBs, temp basals, carbs it
recorded) and a summary of each device status (IOB, COB, eventual BG, what it enacted). Comparing
the two shows what the loop knew against what really happened.

## Simulation

| Call | What it does |
| --- | --- |
| `POST /api/simulation/start` | Starts the patient. A reading is made every 5 minutes, on the clock (:00, :05, …). |
| `POST /api/simulation/pause` | Pauses it. Phantom still sends queued readings and reads Nightscout. |
| `POST /api/simulation/reset` | Starts the patient over from the seed and forgets readings and events. |

The patient lives in simulated minutes that follow the wall clock. When the loop's records for a
minute already simulated change (a bolus that reached Nightscout late, say), Phantom goes back to the
last checkpoint before it (one every 5 minutes, kept for 6 hours) and plays the patient forward
again. Stopped for over a week, the patient starts again at a steady glucose.

## Settings

`GET /api/settings` returns them; `PUT /api/settings` changes any part. Send only what you want to
change; an unknown key or a wrong type is refused rather than ignored.

```json
{
  "simulation": { "running": false, "seed": 1 },
  "nightscout": { "upload": true, "readBack": true, "deviceName": "Dexcom G6" },
  "model": {
    "preset": "adult-average",
    "weight": 70, "basal": 0.8, "isf": 50, "cr": 10,
    "insulin": "rapid", "doseEffects": false,
    "level": "realistic", "drift": null, "chaos": null, "pattern": "draw",
    "sources": {},
    "deterministic": false,
    "insulinSource": "loop", "manualBasal": null,
    "sensorSd": 7.9
  },
  "life": {
    "enabled": false,
    "wake": "07:00", "bed": "23:00", "weekendLater": 90,
    "breakfast": { "time": "07:30", "grams": 45 },
    "lunch": { "time": "12:30", "grams": 60 },
    "dinner": { "time": "18:30", "grams": 75 },
    "timeSpread": 30, "sizeSpread": 0.25,
    "snacksPerDay": 1, "exercisePerWeek": 3,
    "missedRate": 0.1, "lateRate": 0.15, "misjudgeRate": 0.3, "hiddenSnackRate": 0.5,
    "stressDayRate": 0.1, "illnessRate": 0.02,
    "notes": true
  }
}
```

- `simulation.seed`: all randomness comes from this, so the same seed and the same inputs give the
  same patient. Changing it starts the patient over.
- `nightscout.upload`: send CGM readings to Nightscout.
- `nightscout.readBack`: read treatments, device status and the profile back from Nightscout.
- `nightscout.deviceName`: the `device` field on uploaded readings.
- `model.preset`: `adult-average`, `adult-sensitive`, `adult-resistant`, `adult-high-dose`, `teen`, `child`, or
  `custom` to use `weight` (kg), `basal` (U/h), `isf` (mg/dL per U) and `cr` (g per U). Phantom fits
  the patient's body to those numbers. `insulin` is `rapid`, `faster-aspart` or
  `ultra-rapid-lispro`. Changing the patient or its insulin starts it over.
- `model.doseEffects`: `true` makes a large dose absorb more slowly than a small one, gives the two
  faster insulins their earlier start, and puts a ceiling on how fast a large meal is absorbed
  ([model spec §5.5](model.md#55-dose-size-absorption-that-slows-with-the-depot-opt-in), §5.6, §6.4).
  `false`, the default, is the published model: every dose and every meal has the same shape
  whatever its size. Changing it starts the patient over.
- `model.level`: how much the body varies by itself: `off` (the patient matches its profile
  exactly), `low`, `realistic`, `high`. `drift` (0–2) and `chaos` (0–10) override the level's two
  strengths; `null` keeps the level's.
- `model.pattern`: the daily sensitivity pattern, `draw` (from the seed) or one of `hhh`, `hhl`,
  `hlh`, `hll`, `lhh`, `lhl`, `llh`. The three letters are morning (04:00–11:00), afternoon (11:00–17:00)
  and evening and night (17:00–04:00). `h` is full insulin sensitivity; `l` is lower sensitivity, so more
  resistant (sensitivity lower by `0.31 × drift`, at most 0.60). `llh` resists insulin in the morning and afternoon. The pattern is
  scaled so the insulin need averages 1 over the day ([model spec §7.6](model.md#76-the-bodys-own-variability)).
- `model.sources`: single rates and ranges over the level, by their names in the model spec, for
  example `{"stress_rate": 0.2, "snack_grams": [10, 20]}`.
- `model.deterministic`: test mode. No drift, no random disturbances, no sensor noise or faults:
  only what you do changes the patient.
- `model.insulinSource`: `loop` or `manual`; with `manual`, `manualBasal` (U/h, `null` for the
  patient's basal) is the only basal.
- `model.sensorSd`: the sensor's noise, mg/dL.
- `life`: the daily-life mode, below ([Daily life](#daily-life)).

The Nightscout address and token are not settings: they are environment variables (see the README).

## Actions

`GET /api/actions` lists what you can do to the patient, with each parameter's range and default.
The web page draws its buttons from this list.

`POST /api/actions/{kind}` with `{"params": {…}}` does it. A missing parameter takes its default; an
optional one left out is drawn the way the body would draw it. It answers `201` with the event:

```json
{
  "id": "6f1c…",
  "kind": "carbs",
  "label": "Unannounced carbs",
  "at": 1796421600000,
  "params": { "grams": 40, "type": "mixed" },
  "announced": false,
  "source": "user",
  "applied": true,
  "modelId": "e3"
}
```

`modelId` names a disturbance or sensor fault in the patient, for cancelling it. Events with
`source: "random"` are ones the body or the sensor started by itself, and `source: "life"` ones
the daily-life mode carried out ([below](#daily-life)).

Only `meal` is announced: it is also written to Nightscout as a `Carb Correction` treatment with
`carbs`, `app: "phantom"` and `enteredBy: "Phantom"`, with no bolus, so the loop has to cover it. The
event then carries `nightscoutId`, or `nightscoutError` if Nightscout refused it.

| Kind | What happens | Parameters |
| --- | --- | --- |
| `carbs` | The patient eats; nobody tells the loop. | `grams` 1–250, `type` glucose / fast / mixed / slow / high-fat |
| `meal` | The patient eats and the carbs are entered for the loop. | `grams` 1–250, `type` |
| `snack` | A few grams of fast carbs nobody entered. | `grams` (optional) |
| `missed_meal` | A whole mixed meal nobody entered. | `grams` (optional) |
| `stress` | Insulin resistance and liver output up. | `minutes`, `severity` (optional) |
| `liver` | A burst of glucose from the liver. | `minutes`, `severity` (optional) |
| `illness` | Insulin resistance up for hours or days. | `hours`, `severity` (optional) |
| `activity` | Light activity nobody recorded. | `minutes`, `severity` (optional) |
| `exercise` | Glucose falls during it and for hours after. | `minutes`, `severity` (optional), `intensity` moderate / hard |
| `sensitivity` | Multiply insulin sensitivity for a time. | `factor` 0.2–5, `minutes`, `ramp` |
| `egp` | Multiply the liver's output for a time. | `factor` 0.3–3, `minutes`, `ramp` |
| `digestion` | Slow the stomach for a time, or stop it; food eaten meanwhile waits. | `factor` 0–1, `minutes`, `ramp` |
| `cycle` | A shift in sensitivity for days. | `days` 1–14, `factor` 0.5–1.2 |
| `dawn` | Set tonight's dawn dip (03:00–08:00). | `depth` 0–0.6 |
| `weak_site` | Part of the delivered insulin does not arrive. | `hours`, `severity` (optional) |
| `site_change` | A new site, absorbing faster or slower. | `multiplier` 0.5–2 |
| `site_failure` | A blocked or leaking set. | `fraction` 0–1, `minutes`, `ramp` |
| `injection` | Insulin the loop does not know about. | `units` 0.05–25 |
| `compression` | A false low while lying on the sensor. | `minutes` 15–240, `depth` 5–80 mg/dL |
| `dropout` | No readings for a while. | `minutes` 5–720 |
| `sensor_fault` | A stuck, jumping or drifting sensor. | `fault` stuck / jump / drift, `minutes`; for a jump `jump` in mg/dL (−100 to 100, default 30); for a drift `drift` in % reached by the end (−50 to 50, default 20). Each is refused with another fault. |

`GET /api/events?hours=6` lists the events in a window.

## Daily life

Left alone, the patient never eats or moves. With the daily-life mode on, it lives an ordinary day
by itself: it wakes and goes to bed, eats breakfast, lunch and dinner and the odd snack, exercises
on some days, and gets the messy parts wrong at the rates set: a meal entered late or never, carbs
counted wrong, a snack nobody entered, now and then a stressful stretch or the start of an illness.
Each step happens to the body, shows in the events (`source: "life"`) and goes to Nightscout the
way a person would log it.

Switch it on or off, and shape the day, through the `life` section of the settings:

```sh
curl -X PUT http://<phantom>:8080/api/settings   -H 'Authorization: Bearer <password>' -H 'content-type: application/json'   -d '{"life": {"enabled": true, "dinner": {"time": "19:00", "grams": 90}}}'
```

| Setting | Default | What it is |
| --- | --- | --- |
| `enabled` | `false` | The switch. Off by default: it writes carb entries into Nightscout, and nothing else in Phantom writes a treatment without being asked. Switching it off cancels the rest of the day's plan. |
| `wake`, `bed` | `07:00`, `23:00` | Weekday times, `"HH:MM"`. A bedtime earlier than waking is after midnight. |
| `weekendLater` | 90 | Minutes (0–240) the weekend runs later: waking, bed and breakfast by this, lunch and dinner by half. |
| `breakfast`, `lunch`, `dinner` | 07:30 45 g, 12:30 60 g, 18:30 75 g | Each `{ "time": "HH:MM", "grams": 0–200 }`, the weekday time and typical carbs. 0 g: never eaten. |
| `timeSpread` | 30 | Minutes (0–120) a meal's time varies either way. |
| `sizeSpread` | 0.25 | Fraction (0–0.8) a meal's size varies either way. |
| `snacksPerDay` | 1 | Snacks a day on average (0–6): 10–25 g of fast carbs, an hour from the meals. |
| `exercisePerWeek` | 3 | Days a week with exercise (0–7): a walk, run, bike ride, swim, gym session or team sport. |
| `missedRate` | 0.1 | Chance a meal is never entered. |
| `lateRate` | 0.15 | Chance a meal is entered 10–45 minutes after it is eaten. `missedRate + lateRate` is at most 1. |
| `misjudgeRate` | 0.3 | Chance a meal's carbs are counted 15–40 % wrong (too few two times in three). Every entry is rounded to 5 g. |
| `hiddenSnackRate` | 0.5 | Chance a snack is not entered. |
| `stressDayRate` | 0.1 | Chance a day has a stressful stretch of 1–3 hours. |
| `illnessRate` | 0.02 | Chance a day starts an illness of one to three days. |
| `notes` | `true` | Also write a `Note` for what the loop is not told. |

The plan for a day comes from the seed and the local date, so the same seed gives the same day;
[model §7.7](model.md#77-daily-life) has how it is drawn. Switching the mode on plans today, and
skips what was already past. Changing these settings or the seed while it is on plans the rest of
today again; what has happened stays. A step Phantom was paused or stopped through (more than 30
minutes late) is skipped, not piled up. The body's own random snacks and missed meals
(`model.sources`) go on as before, on top.

### What goes to Nightscout

| Step | Event `kind` | Nightscout treatment |
| --- | --- | --- |
| Meal or snack entered on time | `meal` (`announced: true`) | `Carb Correction` with `carbs`: the grams the person entered, which a misjudged meal makes different from what was eaten |
| Meal entered late | `carbs` when eaten, then `carb_entry` (`announced: true`) | at eating, a `Note` (with `notes` on); at the entry, `Carb Correction` with `carbs`, dated when entered |
| Meal or snack never entered | `carbs` (`announced: false`) | a `Note` saying what was eaten, with no `carbs` field (with `notes` on), or nothing |
| Exercise | `exercise` | `Exercise` with `duration` in minutes, always |
| Waking, bed | `wake`, `sleep` | a `Note` (with `notes` on) |
| Stressful stretch, illness | `stress`, `illness` | a `Note` (with `notes` on) |

Every treatment carries `app: "phantom"`, `enteredBy: "Phantom"`, `date`, `created_at`,
`utcOffset` and `notes` text that starts `Phantom daily life:`. The event records the
`nightscoutType` it went as and its `nightscoutId`, or `nightscoutError`. A carb entry is written
even when Nightscout is not set up (and then fails, as the Eat button's does); the plain ones only
when it is.

**Announced means the loop can use it.** AndroidAPS makes any synced treatment with a non-zero
`carbs` field a carb entry, whatever its `eventType`, when it accepts carbs from Nightscout. So only
the told steps carry `carbs`; food the loop is not told about is never in one. `Exercise` and
`Note` become therapy events in AndroidAPS, shown on its chart, and no algorithm doses from them.
[Design §2.9](design.md#29-what-androidaps-does-with-the-treatments-phantom-writes) has the detail
and the AndroidAPS settings this needs.

`GET /api/life` shows the plan and what became of each step:

```json
{
  "enabled": true,
  "now": 1796457600000,
  "today": {
    "date": "2026-12-07",
    "weekend": false,
    "steps": [
      { "id": "2026-12-07.0.20794-2", "at": 1796457480000, "kind": "eat", "label": "Breakfast",
        "meal": "breakfast", "grams": 39, "type": "mixed", "entry": "on-time", "entered": 40, "delay": 0,
        "status": "done", "eventId": "6f1c…" },
      { "id": "2026-12-07.0.20794-3", "at": 1796473800000, "kind": "exercise", "label": "Run",
        "activity": "run", "minutes": 40, "intensity": "moderate", "severity": 1.05, "status": "planned" }
    ]
  },
  "earlier": []
}
```

`status` is `planned`, `done` (with the `eventId` it became), `skipped` or `cancelled` (with a
`reason`). `kind` is `wake`, `sleep`, `eat`, `entry` (a late meal's carb entry, with `meal`
naming its meal's step), `exercise`, `stress` or `illness`. `earlier` holds yesterday's plan while
a step of it (a bedtime after midnight) is still to come.

## The patient

These are shorter doors onto the same actions and settings.

| Call | What it does |
| --- | --- |
| `GET /api/patient` | The patient settings, the presets, the fitted body parameters, any fit warnings, and when this patient started. |
| `POST /api/patient/preset?name=teen` | Switch to a preset patient. |
| `POST /api/patient/fit` | Body `{"weightKg", "basalUh", "isf", "cr", "insulin"}`, and `"doseEffects": true` if wanted: fit a patient to those numbers and show it, changing nothing. |
| `POST /api/patient` | The same body: switch to that custom patient. |
| `POST /api/carbs?grams=40&type=mixed` | Unannounced carbs. |
| `POST /api/meal?grams=40` | Announced carbs. |
| `POST /api/disturbance/{kind}?…` | Start a disturbance by kind (`stress`, `liver`, `illness`, `activity`, `exercise`, `weak-site`, `site-change`, `site-failure`, `cycle`, `dawn`, `compression`, `dropout`, `snack`, `missed-meal`), with its parameters in the query. |
| `GET /api/disturbances` | What is in force now (`active`, with `source` `body` or `hand`) and what started in the last 24 hours (`recent`). A disturbance that has ended may still be listed while its effect fades out. |
| `POST /api/disturbances/cancel?id=e3` | End one now. 404 if nothing still running has that id. |
| `POST /api/insulin/bolus?units=1` | An injection the loop does not know about. |
| `POST /api/insulin/basal?rate=0.8` | Set the hand basal; 409 while insulin comes from the loop. |
| `POST /api/sensitivity?factor=0.7&minutes=240` | Multiply insulin sensitivity for a time. |
| `POST /api/egp?factor=1.5&minutes=120` | Multiply liver output for a time. |
| `POST /api/digestion?factor=0.25&minutes=240` | Slow digestion for a time; `factor=0` stops it. |

## The body's own variability

| Call | What it does |
| --- | --- |
| `GET /api/variability` | The level, deterministic mode, the seed, the drift and chaos strengths in use, the daily pattern and its factor each hour, tonight's dawn, the two walks, sensitivity now, the site and the next planned site change, and the rates in use for every kind. |
| `POST /api/variability?level=high` | Set the level (and drop any drift or chaos override). |
| `POST /api/variability/drift?strength=1.2` | Override the daily drift strength, 0–2. |
| `POST /api/variability/chaos?level=1.5` | Override the chaos level, 0–10. |
| `POST /api/variability/pattern?class=lhh` | Set the daily pattern, or `draw`. |
| `POST /api/variability/seed?seed=7` | Change the seed (starts the patient over). |
| `POST /api/variability/source` | Body `{"stress_rate": 0.2, …}` merges single settings; `{"reset": true}` clears them. |
| `POST /api/variability/walk?which=hour&offset=-0.3` | Push one of the two random walks of sensitivity (`hour` or `day`) to an offset; it drifts back from there. |
| `POST /api/mode/deterministic?on=true` | Deterministic test mode on or off. |

## Nightscout

| Call | What it does |
| --- | --- |
| `GET /api/nightscout` | Link status: server version, what the token may do per collection, last upload and read, readings waiting to be sent, how many loop records are held, and the last error. |
| `POST /api/nightscout/check` | Checks the address and token now, reads the loop back if that is on, and returns the status. |
| `GET /api/nightscout/profile` | The newest profile document read from Nightscout, or 404. |
| `GET /api/nightscout/seed` | Whether to offer to seed Nightscout with past glucose (below). |
| `POST /api/nightscout/seed` | Starts seeding: body `{ "days": 28 }` (1 to 28; default the suggested length). Answers 202 with the status. Needs `PHANTOM_PASSWORD` set (409 without). |
| `GET /api/nightscout/seed/status` | How the seeding is going. |
| `DELETE /api/nightscout/seed` | Stops any seeding and removes every seeded reading from Nightscout: `{ "removed": 8001 }`. |

### How Phantom talks to Nightscout

Phantom uses Nightscout's API v3 (what AndroidAPS uses too). It exchanges the access token for a
short-lived JWT at `/api/v2/authorization/request/{token}` and renews it before it runs out.

- **Readings** are queued in `/config/nightscout-queue.json` and sent oldest first, up to 50 a tick,
  so an outage or a restart loses nothing. Readings older than 7 days are dropped from the queue.
  Each reading is marked as simulated: `app: "phantom"`, `simulated: true`, the `patient` and the
  `seed`, and an `identifier` made from those and the time, so a reading sent twice is stored once.
- **What the loop did** is read with v3's `history` operation, which returns every record created,
  changed or deleted since a time. Phantom asks `/lastModified` first and only reads a collection
  when it changed. It keeps the last 24 hours of treatments and device status in memory and reads
  them again after a restart.
- **The insulin the patient gets** is rebuilt from those records each minute: the temp basal in
  force, else the scheduled basal of the last profile switch (its percentage and time shift
  applied), else the profile's schedule, else the patient's own basal; nothing while an
  `OpenAPS Offline` record says the pump is disconnected or suspended; every bolus once (by its
  `pumpId`), and an extended bolus spread over its length. Phantom's own records are ignored.
- **The profile** is the newest document in the `profile` collection, read again whenever it changes.

### Seeding a fresh Nightscout with past glucose

A new Nightscout has no history, so its reports and the loop's statistics have nothing to show.
Phantom can fill in a few weeks of made-up glucose before the first real reading. Glucose only:
`sgv` entries every 5 minutes, no treatments, device statuses or loop records.

`GET /api/nightscout/seed` says whether to offer it:

```json
{
  "offer": true,
  "reason": "Nightscout has only 2.5 days of glucose history",
  "earliestEntry": 1796210000000,
  "entryDays": 2.5,
  "suggestedDays": 25,
  "seeded": false,
  "passwordSet": true
}
```

`offer` is true when Nightscout has less than 7 days of glucose (counted from its earliest
reading to now) and no seeded readings yet. `earliestEntry` is that reading's time (ms), null when
there is none. `suggestedDays` makes the history about four weeks in all, at least 7.

`GET /api/nightscout/seed/status`:

```json
{
  "running": true,
  "done": 2880,
  "total": 8001,
  "error": null,
  "state": "running",
  "days": 28,
  "from": 1794007200000,
  "to": 1796426100000,
  "startedAt": 1796426475237,
  "finishedAt": null,
  "stats": { "count": 8001, "mean": 132.3, "sd": 46.2, "cv": 34.9, "veryLow": 0.3, "low": 3.9,
             "inRange": 81.9, "high": 12.1, "veryHigh": 1.7, "gmi": 6.5, "maxRate": 4, "min": 40, "max": 336 }
}
```

`state` is `idle`, `running`, `done` or `error`; `from` and `to` are the first and last seeded
readings; `stats` describes the history written (mean and SD in mg/dL, CV and the time in each
range in %: below 54, 54–69, 70–180, 181–250, above 250; GMI in %; the fastest change in mg/dL a
minute). While a batch is being retried, `error` says why and `state` stays `running`.

How it works:

- **The history** comes from the patient model: the running patient's preset (the average adult
  for a custom one) and its seed, living as a person on a pump with no loop. Three meals a day at
  about the same clock times (later at weekends), snacks some days, a meal bolus from a carb count
  that is never quite right, corrections when high, 15 to 25 g of glucose when low, and now and
  then a late or forgotten bolus; about one day in eight goes worse than the rest. The body's own
  variability and the sensor's error are the live patient's. A new sensor every 10 days leaves a
  2-hour gap, and the sensor's own dropouts leave short ones.
- **It makes sense:** readings are whole numbers from 40 to 400 mg/dL, and never change by more
  than 4 mg/dL a minute. Across seeds the time in range is about 65–85 %, the CV 30–40 %, the
  GMI 6.5–7.0 %.
- **It ends before the real data:** the last seeded reading is on the 5-minute grid at least 5
  minutes before Nightscout's earliest reading (or now, when there is none), so it never overlaps.
- **It is tagged:** `device: "Phantom seed"`, `app: "phantom"`, `simulated: true`, the `patient`
  and the `seed`, with the date in the patient's time zone so `utcOffset` is right. That is how it
  is found and removed.
- **It is deterministic:** the same seed, patient, length and first real reading give the same
  readings. Seeding again writes the same entries over themselves, adding no copies.
- **It is gentle on Nightscout:** a day of readings (288) per call, 2 seconds between calls, and
  after a failure a wait that doubles from 5 seconds up to 5 minutes; 8 failures in a row, or a
  refusal (400, 401, 403), stop it with `state: "error"`. A 28-day history is 28 calls.
- **It carries on:** the job is saved in `/config/nightscout-seed.json` after every batch. A
  restart picks it up where it stopped, and `POST` with the same length after an error carries on
  from there.
- **API v1 for this one job.** Nightscout's API v3 creates one document a call; API v1 takes a
  batch, and removes everything matching `device` in one call. Phantom sends its usual JWT to
  `POST /api/v1/entries` and `DELETE /api/v1/entries?find[device]=Phantom seed&find[date][$gte]=0`
  (without a date in it, a v1 query reaches only the last few days). v1 writes are
  not announced on v3's websocket, so a loop listening there is not sent weeks of old readings.
  Removing a seed needs the token to have `api:entries:delete`.

## AndroidAPS

Commands into AndroidAPS go one of two ways, chosen by `via` on each call:

- `record`: a Nightscout treatment written with Phantom's token. AndroidAPS takes it only with its
  "allow client control" switch off and the matching accept switch on (carbs, temp targets,
  profile switches, running mode, therapy events). Records carry `app: "phantom"`.
- `signed`: AndroidAPS's own client control ([aaps-client-control.md](aaps-client-control.md)),
  once paired. AndroidAPS works out and caps the dose on the phone, and answers in signed
  acknowledgements.
- `auto` (the default): signed when paired, a record otherwise.

A signed command is two steps: AndroidAPS prepares it and answers with a preview (the lines its own
confirmation screen would show), then Phantom commits the preview. The answer carries both:

```json
{
  "ok": true,
  "via": "signed",
  "message": "temp target 150 mg/dL for 30 min: AndroidAPS accepted it",
  "prepare": { "counter": 4, "type": "batch_prepare", "status": "Ok", "acks": [ … ] },
  "preview": { "bolusId": 1796400000000, "lines": [{ "role": "NORMAL", "text": "…" }] },
  "commit": { "counter": 5, "type": "bolus_commit", "status": "Ok", "acks": [ … ] }
}
```

`ok: false` with a `reason` in `prepare` or `commit` is AndroidAPS saying no: `NotAllowedForRole`
(the role chosen on the phone does not allow it), `ControlDisabled` ("allow client control" is
off), `NoPendingBolus` (the preview was already committed or ran out), `BolusComputeFailed` (no
glucose, no profile…), `Expired`, or `NoReply` when no answer came in time. A record is answered
with the treatment written.

| Call | What it does |
| --- | --- |
| `GET /api/aaps` | The way commands go now, the pairing (role, name, whether the key exchange is done), whether delivery is armed, the last command and its answer, and what is missing. |
| `POST /api/aaps/pair` | Body `{"pin": "12345678"}`, or `{"setupCode": "<the setup code's JSON text>"}`. Pairs, finishes the key exchange and pings; takes a few seconds. |
| `POST /api/aaps/unpair` | Forgets the pairing (remove the client on the phone too). |
| `POST /api/aaps/ping` | Checks the paired link. |
| `POST /api/aaps/control/arm?minutes=30` | Allows the commands that deliver insulin for up to 240 minutes. Needs `PHANTOM_PASSWORD`. |
| `POST /api/aaps/control/disarm` | Ends that now. |
| `POST /api/aaps/carbs?grams=20&at=0&minutes=0` | Carbs entered in AndroidAPS without the patient eating them; `at` minutes from now, spread over `minutes`. |
| `POST /api/aaps/temp-target?target=140&minutes=60&reason=Activity` | A temp target (`reason` is `Custom`, `Activity`, `Eating Soon` or `Hypo`). |
| `POST /api/aaps/temp-target/cancel` | Ends it. |
| `POST /api/aaps/profile-switch?name=&percent=100&minutes=0` | A profile switch; `name` empty means the profile in use (signed only; a record needs the name). `minutes=0` is until the next switch. |
| `POST /api/aaps/loop-mode?mode=closed&minutes=0` | `closed`, `open`, `lgs` (low-glucose suspend), `suspended` or `disconnected` (the pump disconnected). |
| `POST /api/aaps/therapy-event` | Body: for a record, the treatment's fields with `eventType`; signed, `teType` (AndroidAPS's name, such as `NOTE`), `notes`, `duration`. |
| `POST /api/aaps/treatment` | Any Nightscout treatment, body as given; record only. |
| `POST /api/aaps/bolus?units=1&preview=false` | AndroidAPS delivers a bolus. Signed only; needs arming unless `preview=true`. |
| `POST /api/aaps/wizard?carbs=40&bg=140&percent=100&preview=false` | AndroidAPS's bolus wizard on its own glucose, carbs and insulin on board; `useBg`, `useCob`, `useIob`, `useTt`, `useTrend` switch its parts. Signed only; needs arming unless `preview=true`. |
| `POST /api/aaps/temp-basal?rate=0.5&minutes=30` | A temp basal in U/h. Signed only; needs arming. |
| `POST /api/aaps/temp-basal/cancel` | Ends it. Signed only. |
| `POST /api/aaps/bolus/stop` | Stops a bolus being delivered. Signed only; no answer comes back. |
| `POST /api/aaps/alarm/dismiss` | Clears AndroidAPS's bolus-failed alarm. Signed only; no answer comes back. |

409 means the command cannot go now: not paired for a signed-only command, delivery not armed, no
password, or no Nightscout. 502 means Nightscout itself failed.
