# Phantom's REST API

Everything the web page does goes through this API, so anything you can click you can also script.
All bodies are JSON. Errors come back as `{"error": "plain message"}` with a 4xx status for
something wrong with the request, 500 for a fault in Phantom.

Times are milliseconds since 1970 (UTC), like Nightscout's `date` field. Glucose is in mg/dL.

> The patient model is not in yet. Until it is, Phantom makes no readings, and actions are logged
> (and announced ones written to Nightscout) but don't change the patient: their `applied` is `false`.
> The action list below is provisional; its final names and parameters come from the model spec.

## Status

| Call | What it does |
| --- | --- |
| `GET /api/health` | `{"ok": true}` when the server is up. The container healthcheck uses it. |
| `GET /api/info` | Version, model version, whether the model is in (`modelReady`) and the settings from the environment, with the token shown only as `set` or `unset`. |
| `GET /api/state` | Running or paused, the latest reading, the last tick time, and the Nightscout link status. |

## Glucose and history

`GET /api/history?hours=6` (0.25 to 168 hours) returns everything the chart shows for that window:

```json
{
  "from": 1796400000000,
  "to": 1796421600000,
  "readings": [{ "date": 1796421300000, "sgv": 132, "direction": "Flat" }],
  "events": [ /* what Phantom did: see Actions */ ],
  "loop": {
    "treatments": [ { "identifier": "…", "eventType": "SMB", "insulin": 0.4, "isSMB": true, "date": 1796421000000 } ],
    "devicestatus": [ { "date": 1796421000000, "iob": 1.2, "cob": 15, "eventualBG": 118, "reason": "…", "enactedRate": 0.8, "enactedSmb": null } ]
  }
}
```

`events` is what Phantom did to the patient. `loop` is what the loop wrote to Nightscout:
its treatments (boluses, SMBs, temp basals, carbs it recorded) and a summary of each device status
(IOB, COB, eventual BG, what it enacted). Comparing the two shows what the loop knew against what
really happened.

## Simulation

| Call | What it does |
| --- | --- |
| `POST /api/simulation/start` | Starts the patient. A reading is made every 5 minutes, on the clock (:00, :05, …). |
| `POST /api/simulation/pause` | Pauses it. Phantom still sends queued readings and reads Nightscout. |
| `POST /api/simulation/reset` | Starts the patient over from the seed and forgets readings and events. |

## Settings

`GET /api/settings` returns them; `PUT /api/settings` changes any part. Send only what you want to
change; an unknown key or a wrong type is refused rather than ignored.

```json
{
  "simulation": { "running": false, "seed": 1 },
  "nightscout": { "upload": true, "readBack": true, "deviceName": "Phantom" },
  "model": {}
}
```

- `simulation.seed`: all randomness comes from this, so the same seed and the same inputs give the
  same patient. Changing it restarts the patient's random streams.
- `nightscout.upload`: send CGM readings to Nightscout.
- `nightscout.readBack`: read treatments, device status and the profile back from Nightscout.
- `nightscout.deviceName`: the `device` field on uploaded readings.
- `model`: the patient's own settings (insulin resistance strength, chaos level, disturbance rates);
  defined by the model spec, empty until the model is in.

The Nightscout address and token are not settings: they are environment variables (see the README).

## Actions

`GET /api/actions` lists what you can do to the patient, with each parameter's range and default.
The web page draws its buttons from this list.

`POST /api/actions/{kind}` with `{"params": {…}}` does it. Missing parameters take their default.
It answers `201` with the event:

```json
{
  "id": "6f1c…",
  "kind": "carbs-unannounced",
  "label": "Meal (unannounced)",
  "at": 1796421600000,
  "params": { "grams": 40, "speed": "medium" },
  "announced": false,
  "source": "user",
  "applied": false
}
```

Announced actions are also written to Nightscout as a treatment, so the loop sees them; the event
then carries `nightscoutId`, or `nightscoutError` if Nightscout refused it. Announced carbs are a
`Carb Correction` treatment with `carbs`, `app: "Phantom"` and `enteredBy: "Phantom"`.

| Kind | Loop told? | Parameters |
| --- | --- | --- |
| `carbs-announced` | yes | `grams` 1–200, `speed` fast / medium / slow |
| `carbs-unannounced` | no | `grams` 1–200, `speed` fast / medium / slow |
| `exercise` | no | `minutes` 5–240, `severity` mild / moderate / severe |
| `stress` | no | `minutes` 5–480, `severity` |
| `liver-dump` | no | `minutes` 5–240, `severity` |
| `illness` | no | `minutes` 5–10080, `severity` |
| `site-problem` | no | `minutes` 5–4320, `severity` |
| `sensor-event` | no | `event` compression-low / noise / gap / drift, `minutes` 5–720 |

`GET /api/events?hours=6` lists the events in a window.

## Nightscout

| Call | What it does |
| --- | --- |
| `GET /api/nightscout` | Link status: server version, what the token may do per collection, last upload and read, readings waiting to be sent, how many loop records are held, and the last error. |
| `POST /api/nightscout/check` | Checks the address and token now, reads the loop back if that is on, and returns the status. |
| `GET /api/nightscout/profile` | The newest profile document read from Nightscout, or 404. |

### How Phantom talks to Nightscout

Phantom uses Nightscout's API v3 (what AndroidAPS uses too). It exchanges the access token for a
short-lived JWT at `/api/v2/authorization/request/{token}` and renews it before it runs out.

- **Readings** are queued in `/config/nightscout-queue.json` and sent oldest first, up to 50 a tick,
  so an outage or a restart loses nothing. Readings older than 7 days are dropped from the queue.
- **What the loop did** is read with v3's `history` operation, which returns every record created,
  changed or deleted since a time. Phantom asks `/lastModified` first and only reads a collection
  when it changed. It keeps the last 24 hours of treatments and device status in memory and reads
  them again after a restart.
- **The profile** is the newest document in the `profile` collection, read again whenever it changes.
