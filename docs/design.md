# Phantom's design

**Answers:** How Phantom, a bench "human" for AndroidAPS, is built as a web app in a Docker container: how its
glucose reaches AndroidAPS through Nightscout, how it learns what the loop delivered, how it makes AndroidAPS act
(plain Nightscout records, or AndroidAPS's signed client control), its REST API, browser UI, storage, container image
and Unraid install, tests, repo, licence and milestones.

**Status:** this is the design Phantom was built from (2026-12-04). Where the built app differs, the code and
[api.md](api.md) are right; the REST routes in particular were settled while building (§5 shows the plan). The
model it runs is specified in [model.md](model.md).

**Bench only.** The app produces invented glucose. It must never feed an AndroidAPS that doses a person, and never
upload to a Nightscout that holds a real person's data. It is for an AndroidAPS that drives the virtual pump or a
saline bench pump, and for a Nightscout kept for the bench.

The aim: something with two-way communication with AndroidAPS that responds to the insulin delivered, with local
REST control so that testing can be scripted, and that doubles as a way to send AndroidAPS commands while testing.

**Design decisions:**

- **A web app in a Docker container**: a server with a browser UI, not an Android app, with an easy install path for
  Unraid.
- **Nightscout is the link and a dependency.** The bench runs its own Nightscout, HTTPS included; the app contains no
  Nightscout server and plans nothing around hosting one.
- **Glucose out:** the app uploads its readings to Nightscout, and AndroidAPS uses the BG source "Nightscout". So
  the tool is useful for anything else that reads Nightscout too.
- **What the loop did:** read back from Nightscout: boluses, micro-boluses, carbs, temp basals, extended boluses,
  device status, profile, loop mode.
- **Optional client control:** the app can pair with AndroidAPS the way AAPSClient does and send real commands, a
  bolus included. Not a requirement for the app to be useful.
- **All of it our own code.** AndroidAPS is read to learn how its client control works; the implementation is
  written fresh. No code is copied from AndroidAPS or from anyone else.
- **TypeScript end to end:** the server on Node.js and the browser UI, one language for the whole repo. The Python
  model the spec was worked out with is research tooling
  ([research/reference-model/](../research/reference-model/README.md)), not part of the app.
- **Licence: MIT** for the whole repo: code, docs and the model spec (§9.1).
- **Without pairing:** commands are plain Nightscout records, which AndroidAPS takes when its accept switches are on.
- **The name is Phantom:** the repo is `InfusionSet/Phantom` and the image `ghcr.io/infusionset/phantom`.
- **The first version runs the whole model** of [model.md](model.md): the glucose core, insulin, carbs, the body's
  own variability, the sensor.
- **How the patient varies**, in three layers ([model §7.6](model.md#76-the-bodys-own-variability)):
  1. **The response is exact.** How glucose answers insulin, carbs and the liver is the full model, with no noise
     added to it: the ups and downs are how a person using insulin reacts, and the variability is added on purpose.
  2. **Insulin resistance moves through the day.** Real basal needs are not one fixed rate; they move through the
     day and the loop corrects for it. So the body's resistance follows a daily pattern, a dawn dip and slow random
     drift, with one strength setting; at zero the body needs exactly its stated basal.
  3. **Disturbances are added on purpose.** Random stress spikes, liver glucose dumps and the like, with how often
     and how hard they come as the settings, a button for each, and one for carbs the loop is not told about. Each
     kind has a rate and a severity, one chaos setting scales them all, and each has a button and a REST call.
- **No glucose history is needed.** The sizes come from published research and the two strength settings.
- **AndroidAPS first; Loop and Trio eventually** (§2.8).
- **CGMSIM is not used.** Its library, cgmsim-lib, was read as reference material only
  ([model §10](model.md#10-how-published-simulators-compare)); nothing of it is in Phantom.

## 1. What the app is

One server, named **Phantom**, in one container. It runs anywhere Docker does (an Unraid server, a
bench PC) as long as it reaches the same Nightscout that AndroidAPS (AAPS) uses. It talks to no phone directly.

- It runs the patient model in real time and produces a sensor glucose reading every 5 minutes.
- The patient is not a flat line under a correct basal. Its insulin resistance moves through the day, and things
  happen to it that the loop is not told about (a stress hour, a liver burst, exercise, a weak site, carbs nobody
  entered), from a seed, so a run can be repeated exactly
  ([model §7.6](model.md#76-the-bodys-own-variability)). A **deterministic test mode** turns all of that
  off for exact tests.
- It uploads each reading to Nightscout as an ordinary sensor entry. AAPS reads it from there and needs no change.
  Anything else that reads glucose from Nightscout can use it too (§2.8).
- It reads from Nightscout what the loop recorded and feeds the insulin back into the model. The loop is closed: AAPS
  doses, the patient responds.
- It has a REST API to set the patient, feed it, exercise it, disturb the sensor, read every internal value, and make
  AAPS act.
- It has a browser UI, charts and controls, that works from a phone's browser and can do everything the REST API can.

```
        browser (desk or phone)          scripts on the bench PC
                 │  UI                         │  REST
                 ▼                             ▼
  ┌────────────────────────────────────────────────────────┐
  │ Phantom container  (port 8080, state in /config)       │
  └───────────┬────────────────────────────────────────────┘
              │ glucose entries, records, signed commands  ▲ boluses, temp basals, carbs,
              ▼                                            │ device status, profile, signed answers
        a Nightscout kept for the bench (API v3)
              ▲ glucose entries, records from Phantom,     │ what the loop did,
              │ signed commands                            ▼ signed answers
  ┌───────────┴────────────────────────────────────────────┐
  │ AAPS on a bench phone, BG source "Nightscout"          ├──► virtual pump, or a pump driver
  └────────────────────────────────────────────────────────┘    on a saline bench pump
```

## 2. The link: Nightscout

What §2 says about AAPS comes from reading AndroidAPS 4.0.1's source; where each fact was found is in the reading
notes ([aaps-link.md](research/aaps-link.md), [aaps-client-control-source.md](research/aaps-client-control-source.md)).
What it says about Nightscout is Nightscout's documented API v3 behaviour. The protocol Phantom implements is
described in [aaps-client-control.md](aaps-client-control.md).

### 2.1 What the link gives

| | Through Nightscout |
|---|---|
| Glucose into AAPS | An ordinary `sgv` entry. AAPS's BG source "Nightscout" takes it, in AAPS's default (hardened) state too: the rule is "Nightscout is the BG source, **or** the accept-CGM switch is on" |
| What comes back | Everything AAPS records, each as a timestamped document within seconds of AAPS writing it: boluses, micro-boluses (flagged), carbs, **temp basals**, extended boluses, profile switches, temp targets, **loop mode and pump suspend**, device status (the loop's suggestion, what it enacted, its IOB, pump reservoir and battery) |
| Commands | Plain records for carbs, temp targets, profile switches and loop mode; AAPS's signed client control for the same and for a delivered bolus (§2.4, §2.5) |
| Watching a run | The run is in Nightscout as it happens: its graph, reports and any follower app show it |
| Other uses | The upload does not depend on AAPS. Loop, Trio or a dashboard that reads CGM from Nightscout can use the simulated patient (§2.8) |
| Cost | A Nightscout that both the container and the phone reach is required |

### 2.2 Glucose out: entries uploaded to Nightscout

Each reading is one document, created with `POST /api/v3/entries`:

| Field | Value |
|---|---|
| `type` | `sgv` |
| `sgv` | mg/dL, whole number, 39 to 401 (the sensor model's clamp; AAPS uses 39 and above) |
| `date` | the reading's time, epoch ms. AAPS stores this, not the arrival time |
| `utcOffset` | the container's time-zone offset, minutes |
| `direction` | `DoubleUp`, `SingleUp`, `FortyFiveUp`, `Flat`, `FortyFiveDown`, `SingleDown`, `DoubleDown` or `NONE` |
| `device` | the sensor AAPS should see, default `Dexcom G6` (a setting) |
| `app` | `phantom` |
| `identifier` | a UUID derived from the run and the reading's time, so sending a reading twice changes nothing |
| `simulated` | `true`, with `patient` (the patient's name) and `seed`: marks the document as invented |

Rules the uploader keeps, from AAPS's checks:

- **API v3, not v1.** A document created through API v3 is announced on Nightscout's `/storage` websocket, which AAPS
  listens on, so AAPS has the reading at once. AAPS polls only while its websocket is down: every 5 minutes, every
  minute once its last reading is older than 5 min 20 s.
- **Real time only.** AAPS compares each reading with its phone's clock: it refuses a time at or beyond now + 1 min,
  runs no loop for a reading older than 9 min, and shows "BG data is too old" outside −5 to +12 min. So with AAPS
  attached the simulation runs at 1× and cannot be sped up (§4.4), and the container's clock has to be right (§2.7).
- **A 5-minute grid.** Readings within 30 s of a 5-minute grid count as regular data; anything else is interpolated.
- **Never two readings 20 s apart or less.** AAPS then flags doubled data and sets max IOB to 0.
- **Sensor name.** AAPS turns `device` into a sensor type. `Dexcom G6` is one it trusts to be filtered, which
  "SMB always" needs. An unknown name (`Phantom`, say) gives an unknown sensor: no "SMB always", and a flat-reading
  check. Both are worth testing, so the name is a setting.
- **AAPS does not upload glucose** while Nightscout is its BG source, so nothing is echoed back.
- **Backfill.** Past readings uploaded with their true `date` reach AAPS as history and start no loop run. The app can
  simulate the hours before it was attached and upload them (`POST /api/nightscout/backfill`), so AAPS has its
  autosens and COB history at once.
- **Offline.** If Nightscout cannot be reached, readings queue and go up later with their true `date`. AAPS misses
  loop runs meanwhile, as it would with a real sensor that lost its uploader.

**Guard against a real site.** Before the first upload, and at each start, the app reads the last day of entries. If
it finds entries that are not its own, it refuses to upload and says so ("this Nightscout holds another sensor's
readings"). An override exists for a bench site that has old test data.

### 2.3 What the loop did: read back from Nightscout

The app asks `GET /api/v3/lastModified` every 10 seconds and, for a collection that changed, pages through
`GET /api/v3/<collection>/history/<cursor>`. History includes changed and deleted documents. (Listening on the
`/storage` websocket instead cuts the delay to under a second; the client-control module needs that socket anyway, so
the reader moves onto it at milestone 7.) AAPS uploads a record within seconds of writing it, so the patient learns of
a micro-bolus about 15 seconds after AAPS recorded it.

| Document | Fields used | What the app does with it |
|---|---|---|
| Bolus (`insulin` above 0; `Meal Bolus`, or `Correction Bolus` with `isSMB: true` for a micro-bolus) | `insulin`, `date`, `isSMB`, `type`, `pumpId` | insulin into the patient at `date` |
| `Temp Basal` | `rate` (U/h), `absolute` or `percent`, `duration`, `durationInMilliseconds`, `date` | a basal segment (§4.2). A temp basal that ends early is uploaded again as a change to the same document |
| `Combo Bolus` (extended bolus) | `enteredinsulin`, `duration`, `rate` | insulin spread evenly over the duration |
| `Profile Switch` | `profileJson` (basal schedule, ISF, CR, targets, DIA), `percentage`, `timeshift`, `duration` | the scheduled basal; also the source for "fit the patient to the loop's profile" |
| `OpenAPS Offline` | `mode`, `duration` | loop mode for the record; a disconnected or suspended pump means no basal delivery for its duration |
| Carbs (`carbs`; `Carb Correction` or `Meal Bolus`) | `carbs`, `date`, `duration` | **not eaten.** It is what the loop was told. Kept to compare with what the patient really ate |
| `Temporary Target`, therapy events | all | kept for the run's log |
| Device status | `openaps.suggested`, `openaps.enacted`, `openaps.iob`, `pump`, `device` | what the loop believed (its IOB against the patient's true insulin on board, its COB against the carbs still in the gut), which pump it drives, and link health |
| Any document with `isValid: false`, or deleted | | removed from the ledger; the engine replays (§4.3) |

- **The app ignores its own documents** (by `app`). A record it wrote is a message to the loop, not something that
  happened to the patient: a plain bolus record is never delivered, so it must not lower the patient's glucose. If
  AAPS acts on a command, AAPS's own record of what it did comes back and is what counts.
- Records are de-duplicated by `identifier`, and by `pumpId` for pump-sourced insulin.

### 2.4 Commands into AAPS

Two ways, and AAPS takes only one of them at a time (§2.6):

| Wanted | Plain Nightscout record (no pairing) | Signed client control (paired) |
|---|---|---|
| Enter carbs, now, at another time, or over a duration | `Carb Correction` treatment; AAPS switch `ns_receive_carbs` | `batch_prepare` with a `bolus` action that carries carbs |
| Temp target, and cancelling one | `Temporary Target`; `ns_receive_temp_target` | `batch_prepare`, action `temp_target` |
| Profile switch (name, percentage, duration) | `Profile Switch`; `ns_receive_profile_switch` | `batch_prepare`, action `profile_switch` |
| Loop mode: closed, open, low-glucose suspend, suspended, pump disconnected, with a duration | `OpenAPS Offline` with a `mode`; `ns_receive_running_mode` | `batch_prepare`, action `running_mode` |
| Therapy events, notes | the matching treatment; `ns_receive_therapy_events` | `batch_prepare`, action `therapy_event` |
| **Deliver a bolus** | **No.** A bolus record (`ns_receive_insulin`) is written into AAPS's database and counts towards its IOB, but no pump command is sent | `batch_prepare` with a `bolus` action that carries insulin, then `bolus_commit`: AAPS delivers through its pump |
| Set or cancel a temp basal, an extended bolus | No (AAPS takes these records only in an engineering build) | `batch_prepare`, actions `temp_basal`, `extended_bolus` and their cancels |
| Bolus-wizard calculation and delivery | No | `wizard_prepare`, then `bolus_commit` |
| Stop a running bolus | No | `stop_bolus` |
| Dismiss an AAPS alarm | No | `dismiss_alarm` |

A REST command picks its way by `via=auto|signed|record`. `auto` (the default) signs when the app is paired and
writes a record otherwise; a command that has no record form answers 409 with the reason when the app is not paired.

So without pairing a scripted test can feed the patient, announce carbs to AAPS (or not, to test unannounced meals),
change targets, profiles and loop mode, and disconnect the pump. Insulin then comes from AAPS itself (micro-boluses
and temp basals), which is what a closed-loop test is about; a meal bolus is given on the AAPS screen. With pairing
the test can also give that bolus, and set a temp basal by hand.

### 2.5 Client control (optional)

AAPS's own remote control, the one its AAPSClient build uses, and the only path that makes AAPS deliver a bolus from
outside its own screen. The protocol is described in [aaps-client-control.md](aaps-client-control.md); where each
fact was found is in [research/aaps-client-control-source.md](research/aaps-client-control-source.md).

**Transport.** Every message is a document in Nightscout's API v3 `settings` collection, written with
`PUT /api/v3/settings/<identifier>`. The client writes `aaps_clientcontrol_hello_<clientId>` and
`aaps_clientcontrol_cmd_<type>_<clientId>` (one slot per message type, overwritten). AAPS writes
`aaps_clientcontrol_ack_<clientId>`, `…_progress_<clientId>`, `…_key_<clientId>` and `…_offer_<clientId>`. AAPS learns
of a command only through Nightscout's `/storage` websocket (it has no polling path for commands), and the client gets
answers the same way. The app listens with `socket.io-client`, the library Nightscout's own web page uses.

**Pairing from a server: the PIN.** AAPS offers three ways to add a client: a QR code, an 8-digit PIN, and a QR code
that gives Nightscout access only. A server has no camera and AAPS blocks screenshots of its QR screen, so the app
uses the PIN:

1. On the AAPS phone: Authorized clients, add a client, give it a name and a role, choose PIN. AAPS shows the PIN and
   writes an offer document, `aaps_clientcontrol_offer_<clientId>`, to Nightscout. The offer holds the pairing payload
   (client id, a 32-byte shared secret, AAPS's install id, expiry, role) encrypted with AES-256-GCM under a key made
   from the PIN (PBKDF2-HMAC-SHA256, 200 000 rounds). The window is 2 minutes.
2. In the app's UI (or `POST /api/aaps/pair`): type the PIN. The app reads the settings documents, finds the one offer
   the PIN opens, and stores the payload.
3. The app sends a signed `hello` carrying a fresh ECDH P-256 public key. AAPS activates the client on the first
   valid hello inside the window; nobody has to approve it on the phone. AAPS answers with its own public key, and
   both sides derive the lasting secret (HKDF-SHA256). The answer can also carry a Nightscout token AAPS made for this
   client.
4. The app sends a `ping`; the pairing is complete when its answer verifies.

Fallback: paste the setup code's JSON text (what the QR holds: URL, token, pairing payload) into the UI. Scanning the
QR from a phone's browser is not planned: browsers give a page the camera only over HTTPS.

**Role.** Chosen on the AAPS phone when the client is added. `MealAssistant` may bolus, use the wizard, enter carbs
and stop a bolus; `Caregiver` adds temp targets, profile switches, loop mode, temp basals and therapy events; `Admin`
adds changing AAPS's preferences. The bench uses `Caregiver`.

**Every message is a signed envelope:** client id, a counter that must be higher than the last one accepted, a
timestamp within 5 minutes of AAPS's clock, an expiry (8 seconds for most commands), the message type and its payload,
and an HMAC-SHA256 signature over those with the shared secret. Messages are signed, not encrypted. AAPS answers in a
signed acknowledgement, and mirrors progress about once a second while a bolus the client started is delivered.

**A bolus is two steps.** The prepare message returns AAPS's preview: the dose after AAPS's own limits, worked out on
the phone. `bolus_commit` with the preview's id delivers it. "Ok" on the commit means the pump command was queued; a
later acknowledgement reports a pump failure. Repeating a commit delivers nothing (AAPS answers that no bolus is
pending). The REST route does both steps and returns the preview, the acknowledgements and the progress;
`preview=true` stops after the first.

**What AAPS needs:** "allow client control" on (§2.6); its Nightscout client on with the websocket connected; a normal
AAPS build, not AAPSClient; and for a bolus, what its own screen needs: a profile, a glucose value, an initialised
pump, a loop mode that allows boluses.

**Written fresh from the protocol.** Phantom's client control is our own TypeScript, written from a description of
the protocol: the document identifiers, the fields of each message, the exact text that is signed, the PIN
wrapping and the key exchange. That description is [aaps-client-control.md](aaps-client-control.md), in our own words. Where in AndroidAPS
each fact was learned is kept apart from it, in
[research/aaps-client-control-source.md](research/aaps-client-control-source.md). Phantom carries no AndroidAPS code.

**The crypto is Node's own.** Everything the protocol uses is in Node's built-in `crypto` module, so the module
adds no crypto dependency:

| Protocol step | Node `crypto` |
|---|---|
| Sign and check an envelope, an acknowledgement, a progress message, the key-exchange answer: HMAC-SHA256, lower-case hex | `createHmac('sha256', secret)`, compared with `timingSafeEqual` |
| Open the PIN-wrapped offer, step 1: a 32-byte key from the PIN, PBKDF2-HMAC-SHA256, 200 000 rounds, 16-byte salt | `pbkdf2(pin, salt, 200000, 32, 'sha256')` |
| Open the offer, step 2: AES-256-GCM, 12-byte IV, the 16-byte tag at the end of the ciphertext | `createDecipheriv('aes-256-gcm', key, iv)` with `setAuthTag` |
| Key exchange: ECDH on the curve P-256, the public key sent as the raw uncompressed point | `createECDH('prime256v1')`: `generateKeys`, `getPublicKey` (65 bytes), `computeSecret` (32 bytes) |
| The lasting secret and the token key: HKDF-SHA256, 64 bytes out | `hkdfSync('sha256', shared, salt, info, 64)` |
| Decrypt the Nightscout token AAPS hands over: AES-256-GCM | `createDecipheriv('aes-256-gcm', …)` |
| Check AAPS's signed configuration documents: ECDSA on P-256 with SHA-256, a raw public point and a raw `r‖s` signature. Only needed to read AAPS's quick-wizard and scene lists | `webcrypto.subtle.importKey('raw', …, {name: 'ECDSA', namedCurve: 'P-256'})` and `subtle.verify`; or `crypto.verify` with `dsaEncoding: 'ieee-p1363'` |
| Random ids and nonces | `randomUUID`, `randomBytes` |

Each of these was run with invented inputs, and `packages/clientcontrol`'s tests run them again: the
curve and both signature forms are there and every step round-trips. Whether Phantom's bytes match AAPS's (the
exact form of the public key and of the shared secret that goes into the key derivation) is settled only against a
real pairing ([aaps-client-control.md §9](aaps-client-control.md#9-not-yet-confirmed)).

**Keeping in step.** The hello message carries a protocol version (1 today), and AndroidAPS expects its client
and main phone to be the same release. When the bench AAPS moves to a newer AndroidAPS, the notes are re-read
against it first and Phantom's implementation follows; `GET /api/aaps` reports the AndroidAPS version the
implementation was last checked against.

**Delivery guard.** A command that makes AAPS deliver insulin is refused unless the API has a password set (§5) and
delivery commands are armed (`POST /api/aaps/control/arm?minutes=`, or a switch in the UI); the answer names the pump
AAPS last reported. On the virtual pump that is the whole rule. With the saline bench pump attached, each such command
is a pump step under the bench's own rules: the person at the bench confirms it first.

### 2.6 The two AAPS set-ups

AAPS's "allow client control" switch (`ns_allow_client_control`) is also its **hardened mode**. While it is on, every
accept-from-Nightscout switch reads as off whatever is stored, and uploading and the websocket are forced on. Its
default follows simple mode, which is on in a fresh AAPS. So a bench AAPS is in one of two states:

| | Set-up 1: client control | Set-up 2: plain records |
|---|---|---|
| Simple mode | on or off | off |
| "Allow client control" (hardened mode) | **on** (a fresh AAPS's state) | **off** |
| Accept switches (`ns_receive_carbs`, `ns_receive_temp_target`, `ns_receive_profile_switch`, `ns_receive_running_mode`, `ns_receive_therapy_events`, `ns_receive_insulin`) | read as off | on, each as wanted |
| Simulated glucose from Nightscout | taken | taken |
| AAPS's uploads (what the loop did) | on | on (`ns_upload`, the default) |
| Commands without pairing | none reach AAPS. The loop still closes: glucose in, records out | carbs, temp target, profile switch, loop mode, therapy events |
| Commands with pairing | all of §2.4, a delivered bolus included | refused by AAPS ("control disabled") |
| A bolus from REST | delivered by AAPS | a record only, never delivered |

- **Set-up 1 is the one to end on:** it is how AAPS ships, nothing in AAPS has to be loosened, and it is the only one
  with a real bolus. It needs the client-control module (milestone 7).
- **Set-up 2 works as soon as the app can write a treatment** (milestone 6), and needs nothing from AAPS's code.
- Before either, the loop already closes: milestones 2 and 3 need no command path at all.

Settings common to both:

| Setting in AAPS | Value | Why |
|---|---|---|
| BG source | Nightscout | takes the simulated readings |
| Nightscout client | on, the bench Nightscout's URL and an access token; websocket on | the link |
| Objectives | all done (AAPS's own objectives, or a settings import that has them done) | closed loop, SMB and automation are gated on them |
| Pump | Virtual pump first; a real pump driver on a saline bench pump later | |
| Profile | set to the patient's fitted values, or wrong on purpose | the test's choice |

The app's AAPS page shows which set-up it has detected: paired or not, whether a plain record it wrote was taken up
(AAPS uploads nothing back for a record it ignored), and what is still missing.

### 2.7 What the app needs from Nightscout and its surroundings

The bench Nightscout is taken as given: API v3, its websocket, HTTPS. What the app asks of it:

- **An access token of its own**, so its documents can be told from AAPS's. It needs: create on entries and
  treatments; read on treatments, device status, profile and settings; create and update on settings for client
  control (and the `api:settings:admin` permission, which listing settings and following them on the websocket ask
  for). On a bench instance an admin token is the simple choice.
- **A second token for client-control messages, if AAPS hands one over.** When a client pairs with a token that AAPS
  did not make, AAPS can create one for it (read everything, write settings) and send it in the key exchange; once
  AAPS has seen a command written with that token it refuses commands written with another. The app keeps the two
  apart: its own token for readings and records, AAPS's for client-control documents.
- **A site kept for the bench.** Invented glucose and a simulated loop's records do not belong in a site with a
  person's history; the guard of §2.2 is there for the mistake.
- **Clocks.** The container stamps the readings, AAPS judges them by the phone's clock (§2.2), and client control
  refuses a message more than 5 minutes off. The host needs time sync (NTP), as the phone has. `GET /api/nightscout`
  reports the offset between the container and the Nightscout server.
- **Time zone.** The patient's dawn and meal times follow local time: the container's `TZ` setting.

### 2.8 Other loops and tools

The upload is plain Nightscout, so with no AAPS at all the app is a simulated sensor for anything that reads glucose
from Nightscout: follower apps, dashboards, report tools, and the other loops.

**Loop and Trio are later targets**, and nothing is built for them now. Nightscout is the same link for both; what
each needs from it:

| | Glucose in | What Phantom would read back |
|---|---|---|
| **Loop** | its CGM choice "Nightscout Remote CGM", pointed at the bench site: Loop fetches the site's entries | the treatments and device status Loop uploads when its Nightscout service is set up: boluses, temp basals, carbs |
| **Trio** | its CGM source "Nightscout", reading from the site in Trio's Nightscout settings | the treatments and device status Trio uploads when its upload is on |

- Both fetch glucose from the site on a timer, so a reading can reach them later than it reaches AAPS's websocket.
- Reading back is plain Nightscout: a bolus is a treatment with `insulin`, a temp basal is a `Temp Basal`
  treatment with a rate and a duration. The fields the app relies on were read from AAPS only; what Loop and Trio
  write, and how their CGM sources behave, has not been read or run. The two source names above are from their own
  documentation; checking them is open.
- The AAPS-only parts do not apply to them: the micro-bolus flag, loop-mode records, client control. Commands to
  Loop or Trio are not planned.

### 2.9 What AndroidAPS does with the treatments Phantom writes

Added 2026-12-05 with the daily-life mode (§4.5), which writes a treatment for most of what the patient does. Read from
AndroidAPS 4.0 (`nightscout/AndroidAPS`, the `v4.0.0` merge), so that "announced" means what it says:

- **A non-zero `carbs` field makes a carb entry, whatever the `eventType`.** AndroidAPS's mapper
  (`core/nssdk/.../mapper/TreatmentMapper.kt`, `RemoteTreatment.toTreatment`) checks `insulin > 0` first (a bolus),
  then `carbs != 0` (carbs), and only then looks at `eventType`. A `Note` with `carbs: 30` would be 30 g of carbs.
- **It takes the carbs when it accepts carbs from Nightscout:** `ns_receive_carbs` on, which needs hardened mode off
  (set-up 2 of §2.6). Or on a **Full sync** from the NSClient screen, which takes every record whatever the switches
  say (`NsIncomingDataProcessor.processTreatments`, `doFullSync`). AndroidAPS then counts the carbs in its COB.
- **`Exercise` and `Note` become therapy events** (the same mapper's therapy-event branch) when
  `ns_receive_therapy_events` is on (or on a full sync). AndroidAPS shows them on its chart and in its treatments
  list; nothing in its algorithms doses from them. (An activity temp target is how a person tells AndroidAPS about
  exercise in a way it acts on; the mode does not set one.)
- **In set-up 1 (client control on) AndroidAPS ignores all of these.** Phantom's carb entries then reach Nightscout
  but not the loop, for the Eat button's "tell the loop" as much as for the daily-life mode. Sending them signed
  instead (`batch_prepare` with carbs, §2.4) is open.

So Phantom writes a `carbs` field only on food the loop is told about: a `Carb Correction`, as the Eat button always
has (AndroidAPS itself uploads carbs of 12 g and more as `Meal Bolus`; it treats both the same). Food it is not told
about goes, if anywhere, into a `Note` whose text alone says what was eaten. Nightscout's own COB likewise counts only
the `carbs` field.

## 3. Architecture

TypeScript throughout: the server on Node.js (the current long-term-support release) and the UI in the browser,
in one repo with one toolchain (npm workspaces, one package per row below). Nightscout is itself a Node
application, so its API conventions and its websocket are at home here. No Python and no second runtime in the
image (the Python reference model in `research/` is a research tool, never built or shipped).

| Package | Kind | Holds |
|---|---|---|
| `model` | TypeScript, no dependencies | the algorithm of [model.md](model.md): states, parameters, the fit, the step function, the body-variability layer, the sensor, the seeded random generator (64-bit arithmetic with `BigInt`, so the random streams are exact). The same seed and inputs always give the same run. Runs in Node and in a browser |
| `engine` | TypeScript, no dependencies | the simulation clock, the event ledger, checkpoints and replay (§4.3), scenarios, the run recorder |
| `nightscout` | TypeScript | a Nightscout API v3 client on Node's built-in `fetch`: token exchange, status and permissions, last-modified, creating entries and treatments, history reads, settings documents; the `/storage` websocket through `socket.io-client`; the mapping between Nightscout documents and ledger events |
| `clientcontrol` | TypeScript, **our own implementation** of AAPS's client-control protocol | the messages, signed envelopes, PIN pairing, key exchange and the command round trip (§2.5), on Node's built-in `crypto`. Talks to Nightscout through a small interface that `nightscout` implements. Only `server` depends on it, so the app builds and runs without it |
| `server` | TypeScript, Fastify | the process in the container: the scheduler, the REST API, live updates for the UI, storage, configuration |
| `web` | TypeScript, Preact and uPlot, built with Vite | the browser UI, built to static files that the server serves. No second container |
| `cli` | Node command | runs a scenario file through `model` + `engine` at full speed and writes CSV, for model work with no Nightscout. Also reachable in the image: `docker run … phantom cli scenario.json` |

Why these, briefly:

- **Fastify** for the server: small, mainstream and typed. Each route declares a JSON schema that validates the
  request, and the REST reference is generated from the same schemas, so the docs cannot drift from the routes.
- **Preact** for the UI: the familiar component model in a few kilobytes, which matters on a phone. **uPlot** for
  the charts: a small, fast time-series chart, the one thing the UI has to do well. **Vite** builds it. No UI kit
  and no state library: the pages are forms, lists and one chart.
- **SQLite** (`better-sqlite3`) for run data: one file in `/config`, no database server.
- **Vitest** for unit tests and Playwright for the UI in a headless browser.
- Few dependencies on purpose, each permissively licensed and checked when it is added.

Runtime pieces in the server:

- **Tick.** A timer on the 5-minute wall-clock grid. Each tick: take the ledger, advance the model in 1-minute steps
  to now, draw the sensor reading, upload it, checkpoint, store.
- **Reader.** Every 10 seconds while attached: ask Nightscout what changed, turn new and changed documents into ledger
  events tagged with their source and identifier (§2.3).
- **REST API and UI** on one port (default 8080). The UI is a client of the REST API and nothing else; a live stream
  (`GET /api/stream`, server-sent events) pushes new readings, records and command answers to open pages.
- **One patient per container.** Two patients are two containers with two Nightscout sites.

### 3.1 The container

- **Image:** `ghcr.io/infusionset/phantom`, one image for amd64 and arm64, built and pushed by the repo's GitHub
  Actions on each release tag (`:1.2.3`, `:latest`). A multi-stage build keeps it small: one
  stage installs the dependencies, compiles the TypeScript and builds the UI; the final stage is a slim Node image
  with the compiled server, the UI's static files and the production dependencies only. A non-root user, a health
  check on `GET /health`.
- **Configuration by environment variables:**

  | Variable | Default | Meaning |
  |---|---|---|
  | `NIGHTSCOUT_URL` | none | the bench Nightscout's address |
  | `NIGHTSCOUT_TOKEN` | none | the app's access token (§2.7) |
  | `PORT` | `8080` | the port for the UI and the REST API |
  | `TZ` | `UTC` | the patient's local time zone (§2.7) |
  | `PHANTOM_PASSWORD` | none | protects the UI and the API (§5). Without it the app is open to the local network and commands that deliver insulin stay off |
  | `PUID`, `PGID` | `99`, `100` | the user and group that own the files in `/config` (Unraid's convention) |

  Everything else (the patient, variability, sensor, link mode) is set in the UI or by REST and kept in `/config`. A
  Nightscout address or token set in the UI is used only when its variable is empty.
- **State in `/config`** (one volume): the settings file, the database, logs, exports, the pairing keys (§7). The
  container can be removed and re-created without losing the run.
- **Unraid.** The repo carries a Community Applications template, `unraid/phantom.xml`: the image, the web UI link,
  the port, the `/config` path mapped to `/mnt/user/appdata/phantom`, and the variables above with descriptions
  (token and password masked). With the template the install on Unraid is: add the container from the template, fill
  in the Nightscout address and token, start. Listing it in Community Applications itself is a public submission and
  comes with the first public release.
- **Plain Docker.** The README gives one `docker run` line (`--name phantom -p 8080:8080 -v phantom-config:/config -e
  NIGHTSCOUT_URL=… -e NIGHTSCOUT_TOKEN=… -e TZ=… ghcr.io/infusionset/phantom`) and the repo a
  `docker-compose.yml` with the same service (service and container name `phantom`). The compose file also has an optional profile that starts a Nightscout
  with its MongoDB beside it, for trying the app and for the tests of §8; it is plain HTTP, which AAPS's Nightscout
  client does not accept, so it does not replace the bench Nightscout.

## 4. The engine

### 4.1 Event ledger

Everything that happens to the patient is an event with a time, a source and an id:

| Event | Sources |
|---|---|
| insulin bolus (U) | a loop's record in Nightscout; REST or UI ("an injection the loop does not know about") |
| basal segment (U/h from, to) | a loop's temp-basal and profile records; REST or UI in manual mode |
| carbs eaten (g, meal type) | REST, UI, scenario. **Eating is separate from telling AAPS**: `/api/carbs` is eating without telling it, `/api/meal` is eating and entering the carbs |
| a disturbance (stress, a liver burst, illness, activity, exercise, a weak site, a site change), a sensitivity change | REST, UI, scenario; the model's own draws |
| variability: level, drift, chaos, seed, the pattern class, a kind's rate and severity | REST, UI, scenario |
| sensor fault, noise change, forced reading | REST, UI, scenario |

Records from Nightscout are de-duplicated by their identifier and replaced when a change or an invalidation arrives.
The ledger is the only input to the model, so a run can be replayed exactly from its ledger, patient and seed. What the
variability layer draws by itself (an unrecorded snack, a stress hour, tonight's dawn depth) is written to the ledger
too, with source `body`, so a run's log shows why glucose moved.

### 4.2 Basal from the loop's records

- The delivered basal at any minute is the temp basal covering it, else the scheduled basal.
- **Scheduled basal:** the basal schedule in the last `Profile Switch` record, with its percentage and time shift
  applied.
- **Temp basal:** a `Temp Basal` record gives a rate (or a percentage of the scheduled rate) from its `date` for its
  duration. It ends at the start of the next one, or earlier when its own record is changed to a shorter duration.
- **No delivery** while an `OpenAPS Offline` record says the pump is disconnected or suspended.
- **Stale link.** If no device status arrives for 15 minutes the app keeps the scheduled rate once the running temp
  basal has run out, and raises "loop link stale" in `/api/status`.
- Whether insulin comes from the loop at all is a setting: `insulinSource = loop | manual`. In manual mode REST sets
  the basal, which is how the model is run with no loop.

### 4.3 Late records: checkpoint and replay

A loop's record of a bolus arrives seconds after the bolus, and an edited or deleted record at any time. The engine
keeps a checkpoint of the model state at each tick for the last 6 hours. When an event arrives with a time in the
past, the engine reloads the checkpoint before it and replays to now with the corrected ledger. Readings already
uploaded are not changed; only the state going forward is. A checkpoint includes the state of every random stream, so
a replay draws the same numbers and the body's own wandering is not re-rolled.

### 4.4 Time

- **Attached** (uploading in real time): simulation time is the container's clock, 1×. `POST /api/clock/*` answers
  409.
- **Detached**: the clock can be paused, stepped (`/api/clock/advance?minutes=`) and run at up to 600×. Used to try a
  patient or a scenario quickly in the UI, and by the `cli` module. Nothing is uploaded.
- **Pre-roll**: before attaching, the app can simulate the previous N hours on basal alone and upload those readings
  with their past times (§2.2), so AAPS starts with history.
- After the container was stopped, the engine advances over the gap from the ledger and uploads only the current
  reading.

### 4.5 Daily life

Added 2026-12-05. Left alone the patient never ate or moved, so the loop was never challenged and Nightscout showed a
flat day. The daily-life mode (the `life` settings, [api.md](api.md#daily-life)) makes the patient do the ordinary
things by itself:

- **A plan a day.** At the first tick of each local day (or when the mode is switched on) the model's `planDay` draws
  the day from the seed and the date ([model §7.7](model.md#77-daily-life)); `life.ts` keeps it in `/config/life.json`
  with each step's status. Yesterday's plan is kept while a step of it (a bedtime after midnight) is still to come.
- **Carried out on the tick.** Each tick, before the patient is advanced, the steps due are carried out in time order,
  each at its own time: the body takes it through the same `apply` as a button (the patient advances to the step's
  minute first), it is logged as an event with `source: "life"`, and its treatment goes to Nightscout (§2.9). The
  body's own disturbances are untouched; this is a second source of events, not a second event system.
- **Not piled up.** A step more than 30 minutes late (Phantom paused or stopped through it) is skipped. Switching the
  mode on skips what was already past today; switching it off cancels the rest; a change of its settings or of the
  seed while on plans the rest of today again, keeping what has happened and a late carb entry still owed for a meal
  already eaten.
- **Off by default.** The other defaults make the patient behave like a person by itself (variability at
  `realistic`), but this one writes carb entries into Nightscout, which AndroidAPS may act on, and nothing else in
  Phantom writes a treatment without being asked. It stays off on an upgrade too. Test mode does not switch it off:
  the plan is an input, like a button, and is seeded, so a test-mode run with it on is still repeatable.

## 5. REST API

The app's own API, under `/api` on the app's port; the UI uses nothing else. JSON answers with an `ok` field; 400 for
a malformed request, 401 without the password, 409 for a refusal by state; parameters in the query, a JSON body where a
route says so. Glucose is mg/dL everywhere; `units=mmol` on a read converts.

**Access.** The API is on the local network, not only on loopback, so it has a lock: with
`PHANTOM_PASSWORD` set, the UI asks for it once (a session cookie) and scripts send it as a bearer token. Without
it everything except delivery commands works for anyone who reaches the port. The app is not meant to be exposed to
the internet.

Each route has a class: **READ**; **SIM** (changes the simulation only); **NS** (writes documents to Nightscout);
**AAPS** (asks AAPS to act, and through it a pump if one is attached).

### 5.1 Meta and state

| Route | Class | Does |
|---|---|---|
| `GET /health` | READ | liveness for Docker: no password needed, no detail |
| `GET /api` | READ | route index and version |
| `GET /api/status` | READ | clock (attached, speed, paused), link health (last reading uploaded, last record read, upload queue, stale flags), patient name, current plasma and sensor glucose |
| `GET /api/state` | READ | every model state and derived value: plasma and interstitial glucose, sensor value, rate of change, insulin in each compartment, true insulin on board, carbs in the gut and absorption rate, endogenous production, uptake terms, the sensitivity multipliers in force, delivered basal now |
| `GET /api/history?since=&limit=&truth=true` | READ | readings produced, each with the plasma value behind it and whether it was uploaded |
| `GET /api/ledger?since=&source=` | READ | events with source and id |
| `GET /api/stream` | READ | server-sent events: each new reading, record, event and command answer |
| `GET /api/export?format=csv\|json&from=&to=` | READ | a run: minute-by-minute state, the ledger, the patient, the seed |
| `GET /api/settings/export`, `POST /api/settings/import` | READ / SIM | the whole configuration as one JSON document, secrets left out |

### 5.2 Patient

| Route | Class | Does |
|---|---|---|
| `GET /api/patient` | READ | parameters, the clinical values they were fitted to, the values the fit achieved, plausibility flags |
| `POST /api/patient` (JSON) | SIM | set the patient: either the clinical form (`weightKg`, `basalUh` or a schedule, `isf`, `cr`, `insulin` type, optional `variability` level and seed) which is fitted, or the full parameter set |
| `POST /api/patient/fit` (JSON) | READ | run the fit and return the parameters and achieved values without applying them |
| `POST /api/patient/preset?name=` | SIM | a built-in patient ([model §4.4](model.md#44-presets)) |
| `POST /api/patient/core?core=physiological\|mirror` | SIM | which glucose core runs ([model §3](model.md#3-structure)) |
| `POST /api/patient/reset?glucose=` | SIM | restart from the steady state at a glucose, clearing insulin and carbs on board |
| `POST /api/patient/from-loop` | SIM | fit the patient to the profile the loop last uploaded (basal schedule, ISF, CR, and the middle of its target range as the glucose the basal holds), so patient and profile agree. With drift and chaos at zero the loop then has nothing to do |

### 5.3 Things that happen to the patient

Everything here happens to the body. Whether the loop is told is a separate matter, and for most of these it is not.
Each call writes a ledger entry and shows as a marker on the chart (§6).

**Carbs.** Two actions, kept apart:

| Route | Class | Does |
|---|---|---|
| `POST /api/carbs?grams=&type=&at=` | SIM | **unannounced carbs**: the patient eats and nobody tells the loop, which sees them only as glucose rising. `type` is the absorption speed: `glucose`, `fast`, `mixed` (default), `slow`, `high-fat`, or a custom absorption given as JSON |
| `POST /api/meal?grams=&type=&at=` | SIM + AAPS | **announced carbs**: the patient eats and the carbs are entered in AAPS, as a Nightscout record or through client control (§2.4). No bolus goes with it unless one is asked for (§5.8), so this is also the "missed bolus": the loop knows the carbs and has to cover them itself |

**Disturbances.** One route for each kind of disturbance in [model §7.6](model.md#76-the-bodys-own-variability), and
one button each on the Events page. The size is optional: left out, it is drawn from that kind's range by the
patient's seed, as when the model starts one by itself.

| Route | Class | Does |
|---|---|---|
| `POST /api/disturbance/stress?minutes=&severity=` | SIM | a stressful or adrenaline hour: resistance up, liver output up |
| `POST /api/disturbance/liver?minutes=&severity=` | SIM | a burst of glucose from the liver |
| `POST /api/disturbance/illness?hours=&severity=` | SIM | insulin resistance raised for hours or days |
| `POST /api/disturbance/activity?minutes=&severity=` | SIM | light activity nobody recorded |
| `POST /api/disturbance/exercise?minutes=&severity=&intensity=moderate\|hard` | SIM | exercise, with the drop during it and the delayed drop for hours after ([model §7.2](model.md#72-exercise)) |
| `POST /api/disturbance/weak-site?hours=&severity=` | SIM | insulin acting weaker: part of what is delivered does not arrive |
| `POST /api/disturbance/site-change?multiplier=` | SIM | a new infusion site, where insulin acts faster or slower |
| `POST /api/disturbance/site-failure?fraction=&minutes=&ramp=` | SIM | a site failing: delivery falls toward nothing (a blocked or leaking set) |
| `POST /api/disturbance/cycle?days=&factor=` | SIM | a hormone-cycle shift in sensitivity for days |
| `POST /api/disturbance/dawn?depth=` | SIM | tonight's dawn dip, at this depth |
| `POST /api/disturbance/compression?minutes=&depth=`, `POST /api/disturbance/dropout?minutes=` | SIM | sensor events, not physiology: a false low while lying on the sensor, a gap in the readings (the other sensor faults are in §5.5) |
| `GET /api/disturbances` | READ | what is in force and what happened lately, each with its kind, size, start, end and who started it (`body` for the model's own draws, `hand` for a call or a button) |
| `POST /api/disturbances/cancel?id=` | SIM | end one early |

**Lower-level changes**, for a test that wants an exact number and not a named disturbance:

| Route | Class | Does |
|---|---|---|
| `POST /api/insulin/bolus?units=` | SIM | an injection the loop does not know about |
| `POST /api/insulin/basal?rate=` | SIM | manual basal; refused while `insulinSource=loop` |
| `POST /api/sensitivity?factor=&minutes=&ramp=` | SIM | multiply insulin sensitivity for a time |
| `POST /api/egp?factor=&minutes=` | SIM | multiply liver output for a time |

### 5.4 The body's own variability

Two strengths set how much the patient varies by itself ([model §7.6](model.md#76-the-bodys-own-variability)):
**drift**, how far insulin resistance moves through the day around the stated basal, and **chaos**, how often and
how hard disturbances come. With both at zero the patient is exactly its settings and a loop should hold it flat,
which is the baseline for any test. The default level is `realistic` (both at 1).

| Route | Class | Does |
|---|---|---|
| `GET /api/variability` | READ | level, seed, `drift` and `chaos`; the drift now: the patient's daily pattern class and its curve over the day, tonight's dawn depth, the two random walks, and the sensitivity they add up to; each disturbance kind's rate and severity range; this site's absorption multiplier and the next site change |
| `POST /api/variability?level=off\|low\|realistic\|high` | SIM | both strengths at once |
| `POST /api/variability/drift?strength=` | SIM | 0 to 2: how strongly resistance moves through the day. 0: the body needs exactly its stated basal |
| `POST /api/variability/chaos?level=` | SIM | 0 upward: scales every disturbance's rate and severity. 0: nothing happens by itself |
| `POST /api/variability/pattern?class=hhh\|hhl\|hlh\|hll\|lhh\|lhl\|llh\|draw` | SIM | the patient's daily pattern of sensitivity (morning, afternoon, evening and night: high or low), or drawn from the seed |
| `POST /api/variability/seed?seed=` | SIM | restart every random stream from this seed. The same seed, patient and inputs give the same run |
| `POST /api/variability/source` (JSON) | SIM | single settings over the level, by the names in the model spec, for example `{"stress_rate": 1, "snack_rate": 0, "dawn_mean": 0.35}`: how often and how severe each kind is; `{"reset": true}` returns to the level's values |
| `POST /api/variability/walk?which=hour\|day&offset=` | SIM | set one of the two random walks to an offset now, from which it drifts back |
| `POST /api/mode/deterministic?on=true\|false` | SIM | the deterministic test mode: drift and chaos at 0, sensor noise 0, exact calibration. `/api/status` shows `deterministic: true` and the UI shows a banner. On leaving it the previous settings return |

The disturbances the model starts by itself and the ones started by a call or a button are the same thing in the
model and in the ledger; only the `source` differs (`body` or `hand`).

### 5.5 Sensor

| Route | Class | Does |
|---|---|---|
| `GET /api/sensor` | READ | noise settings, seed, calibration error, age, faults in force, the `device` name uploaded |
| `POST /api/sensor/noise?sd=&seed=` | SIM | noise size (0 for none) and the sensor's own seed |
| `POST /api/sensor/calibration?gain=&offset=` | SIM | a fixed error |
| `POST /api/sensor/fault?kind=&minutes=&magnitude=` | SIM | `dropout` (no readings), `compression` (false low), `stuck`, `jump`, `drift` |
| `POST /api/sensor/override?mgdl=&minutes=` | SIM | upload this value whatever the model says, for scripted AAPS tests with a known input |
| `POST /api/sensor/new` | SIM | new sensor: warm-up gap, fresh calibration error |
| `POST /api/sensor/device?name=` | SIM | the sensor name AAPS sees (§2.2) |

### 5.6 Clock and scenarios

| Route | Class | Does |
|---|---|---|
| `GET /api/clock` | READ | simulation time, speed, attached or detached |
| `POST /api/clock/speed?factor=`, `/api/clock/advance?minutes=`, `/api/clock/pause`, `/api/clock/resume` | SIM | detached only (§4.4) |
| `POST /api/sim/preroll?hours=` | SIM | simulate the hours before now on basal |
| `GET /api/scenarios`, `POST /api/scenario` (JSON), `GET /api/scenario`, `POST /api/scenario/stop` | READ / SIM | built-in scripts; run a timed list of the events of §5.3 to §5.5 and of AAPS actions; a scenario names its patient, variability level and seed, so it is repeatable; progress; stop |

### 5.7 Nightscout and the loop

| Route | Class | Does |
|---|---|---|
| `GET /api/nightscout` | READ | address, whether a token is set and where from (variable or UI), the server's version and the permissions it grants, clock offset, last upload, read cursors, the upload queue, the real-site guard's verdict |
| `POST /api/nightscout` (JSON: `url`, `token`), `POST /api/nightscout/test` | SIM | set the site when the variables are empty; check it (status, permissions, the guard) without uploading |
| `POST /api/link?mode=nightscout\|off` | NS | attach (upload readings, read records) or detach |
| `POST /api/nightscout/backfill?hours=` | NS | upload past readings as history |
| `GET /api/loop` | READ | what the loop last reported: its IOB and COB, suggestion, what it enacted, the running temp basal, loop mode, pump (model, reservoir, battery), profile in force; each beside the patient's truth where there is one |
| `GET /api/loop/records?since=` | READ | the documents read from Nightscout, raw |

### 5.8 AAPS commands

`via=auto|signed|record` on each, as in §2.4. Every answer says which way was used and, for a signed command, carries
AAPS's acknowledgement.

| Route | Class | Does |
|---|---|---|
| `GET /api/aaps` | READ | the set-up detected (§2.6), pairing state and role, last command and its answer, whether delivery commands are armed, a checklist of what is missing |
| `POST /api/aaps/pair` (JSON: `pin`, or `setupCode`), `POST /api/aaps/unpair`, `POST /api/aaps/ping` | AAPS | pair with AAPS's client control (§2.5); forget the pairing; check the paired link |
| `POST /api/aaps/carbs?grams=&at=&minutes=` | AAPS | enter carbs in AAPS without the patient eating (a wrong carb entry, or half of `/api/meal`) |
| `POST /api/aaps/temp-target?target=&minutes=&reason=`, `/api/aaps/temp-target/cancel` | AAPS | |
| `POST /api/aaps/profile-switch?name=&percent=&minutes=` | AAPS | |
| `POST /api/aaps/loop-mode?mode=closed\|open\|lgs\|suspended\|disconnected&minutes=` | AAPS | `disconnected` is AAPS's pump disconnect |
| `POST /api/aaps/therapy-event` (JSON) | AAPS | a note, a site change, an announcement |
| `POST /api/aaps/treatment` (JSON) | NS | any Nightscout treatment, written as given (record way only) |
| `POST /api/aaps/control/arm?minutes=`, `/api/aaps/control/disarm` | AAPS | allow commands that deliver insulin for a time (§2.5) |
| `POST /api/aaps/bolus?units=&preview=` | AAPS | signed only: prepare, then commit. 409 when not paired or not armed |
| `POST /api/aaps/wizard?carbs=&...&preview=` | AAPS | signed only: AAPS's bolus wizard |
| `POST /api/aaps/temp-basal?rate=&minutes=`, `/api/aaps/temp-basal/cancel` | AAPS | signed only; needs arming |
| `POST /api/aaps/bolus/stop` | AAPS | signed only |
| `POST /api/aaps/alarm/dismiss` | AAPS | signed only |

## 6. Browser UI

A single-page UI served by the container, laid out for a phone's browser first and a desk screen second. It is a
client of the REST API: every route has a place in it, and a multi-step job gets a wizard that starts from the actual
state and says what to do on the AAPS phone. A fixed banner on every page:
**Simulated patient: not a real sensor.**

| Page | Shows and does |
|---|---|
| **Now** | glucose (sensor large, plasma small), trend, a 3 / 6 / 24 h chart with two rows of markers: **what the loop knew** (boluses, temp basals, announced carbs) and **what Phantom did** (every disturbance in force, unannounced carbs, sensor events; the body's own draws in a lighter colour than the ones started by hand), with today's resistance curve as a band under the chart; sensitivity now against the patient's average; the loop's view beside the patient's truth (its IOB and COB against the real ones); link chips (reading uploaded, records read, stale). Updates live |
| **Patient** | preset picker; the clinical form (weight, basal, ISF, CR, insulin) with the fit's result and flags; advanced parameters; core switch; reset; "match the loop's profile" |
| **Variability** | level (off / low / realistic / high); the drift strength, with the patient's daily pattern and today's resistance curve drawn; the chaos level, with each disturbance kind's rate and severity range; seed with "new seed" and "repeat this run"; each source with its settings and its live value (sensitivity now as a percentage, tonight's dawn, the site); "make it happen now" buttons for the injections of §5.4; the deterministic test mode switch, which puts a second banner on every page: **Deterministic test mode: the patient does not vary.** |
| **Events** | two carb buttons kept apart: **unannounced carbs** (amount and absorption speed; the loop is not told) and **announced carbs** (entered in AAPS); a button for every disturbance of §5.3, each with optional size and length; an injection; what is in force, with cancel |
| **Sensor** | noise, calibration, faults, forced value, new sensor, the sensor name |
| **Nightscout** | a set-up wizard: the address and token (or "set by the container's variables"), the check (version, permissions, clock offset, the real-site guard), attach; then link health, the upload queue, backfill |
| **AAPS** | the set-up detected and a checklist of the AAPS settings of §2.6; a **pairing wizard** (the steps on the AAPS phone, then the PIN field with its 2-minute countdown; "paste a setup code instead"); the commands of §5.8, each showing which way it will go; the arm switch for delivery commands, with the pump AAPS reports beside it; a bolus shows AAPS's preview before the commit and the delivery progress after |
| **Scenarios** | built-in and uploaded scripts, run, progress; a detached fast run with its chart |
| **Log** | ledger and readings; export downloads |
| **Settings** | clock (detached), settings export and import, version, licence and a link to the repo, safety text |

## 7. Storage

All in `/config`:

- **Settings and patient**: one JSON file, exported and imported whole.
- **Run data**: an SQLite database: readings (time, sensor, plasma, uploaded or queued), ledger events, per-tick
  checkpoints (the model state as a small blob, 6 hours kept), the loop's device statuses. Pruned after 30 days.
- **Model state** is serialisable and versioned, so a restart resumes where it stopped. It includes the seed and the
  state of every random stream, so the body's wandering continues from where it was and is not started again.
- **Logs** go to the container's output (`docker logs`) and to `/config/logs/` (one file a day, 14 days); exports to
  `/config/exports/`.
- **Secrets**: a Nightscout token set in the UI, the client-control pairing (client id, shared secret, message
  counter, the token AAPS handed over), in one file readable only by the container's user. They are never written to a
  log, a run export or a settings export. A server has no hardware key store, so whoever can read `/config` can read
  them: the appdata folder is to be treated like a password file.

## 8. Tests

| Layer | Tests |
|---|---|
| `model` | **Deterministic test mode:** the validation table of [model §9.2](model.md#92-deterministic-test-mode-expected-curves) as golden vectors, to 0.5 mg/dL. The vectors are numbers, kept in Phantom as data files; they were produced by the Python reference implementation the spec was written with
([research/reference-model/](../research/reference-model/README.md)), which is not part of the app. Properties in that mode: basal alone stays flat; carbs absorbed equal carbs eaten times bioavailability; no state goes negative; more insulin never gives higher glucose. The fit reaches its targets for every preset. **Variability:** the random generator's check value; the same seed gives the same run and matches the golden vector for that seed (the random streams exactly, glucose to the tolerance above: the two languages' maths libraries can differ in the last digit); changing one source's setting leaves every other source's draws unchanged; over 28 simulated days and 5 seeds the statistics of [model §9.3](model.md#93-variability-the-statistics-to-meet) fall inside their bands (fasting glucose is not flat, night-to-night spread, coefficient of variation, rate of change); **drift and disturbances:** each disturbance by itself and each daily pattern by itself as in the tables of [model §7.6](model.md#76-the-bodys-own-variability) |
| `engine` | replay equals the original run, random draws included; a late or deleted record changes only the future; basal rebuilt from record sequences (new temp basal, one shortened, overlap, a profile switch under a percentage temp basal, pump disconnected) |
| `nightscout` | document mapping against documents captured from the bench Nightscout (what AAPS really uploads); the client against the compose file's Nightscout: create, de-duplicate, history paging, a deleted document, the real-site guard |
| `clientcontrol` | known answers captured from the bench: documents the bench AAPS wrote to the bench Nightscout during a pairing whose PIN is known (the offer opens with the PIN, AAPS's signed answers verify with the derived secret); our own round trips (wrap and unwrap, sign and verify, key exchange between two instances); refusal of a stale counter, a bad signature and a timestamp outside the window. The proof that counts is pairing with the bench AAPS |
| `server` and `web` | every REST route against a server with a fake Nightscout; the password lock; the arm rule; the UI's pages in a headless browser at a phone's width |
| Container | the image starts with only the two Nightscout variables, answers `/health`, keeps its run across a re-create, and runs as the given user; the Unraid template installs it on an Unraid server |
| With the bench AAPS, no pump | AAPS with the virtual pump: the reading shows in AAPS within seconds of the upload, the loop runs each 5 minutes, a micro-bolus and a temp basal appear in the ledger. Set-up 2: `/api/aaps/carbs` shows in AAPS. Set-up 1: pairing by PIN, then a bolus from REST is delivered by the virtual pump and comes back as a record. An 8-hour closed-loop run with a meal stays in range and is exported |
| With a saline bench pump | The same with a real pump driver on a saline bench pump. Each delivery is a pump step under the bench's own rules |

Nothing before the "with the bench AAPS" row needs the phone, the bench Nightscout or a pump. From that row on the
phone's AAPS has to be set up (BG source, Nightscout client, pairing), which is a step for whoever holds the phone.

## 9. Repo, name and licence

- **Repo and image:** `InfusionSet/Phantom`, public, with the image `ghcr.io/infusionset/phantom`. The app is
  called Phantom everywhere a user sees it.
- **Layout** (as planned; the code is the authority):

  ```
  packages/model  clientcontrol  server  web  cli   the packages of §3
  packages/model/test/vectors/               golden vectors: numbers only, from the reference implementation
  docs/                                      the model spec, this design, the client-control protocol, the REST reference
  docs/research/                             the reading notes behind the spec and the protocol, and the reference's outputs
  research/reference-model/                  the Python reference model and the script that writes the vectors
  Dockerfile  docker-compose.yml             the image and the service
  unraid/phantom.xml                         the Unraid Community Applications template
  .github/workflows/                         build, unit tests, golden-vector check, image build and push
  LICENSE                                    MIT
  ```

- **No Python in the app.** The Python reference implementation
  ([research/reference-model/](../research/reference-model/README.md)) is a research and calibration tool: it is where
  the equations were tried, the constants fitted and the spec's numbers produced, and its `make_vectors.py` writes the
  golden vectors. Phantom's model is written in TypeScript from the spec and checked against those vectors
  (`packages/model/test/vectors/`, with the saved outputs in [research/](research/README.md)). The reference is kept
  so the vectors can be made again from this repo; from here on the TypeScript model is the reference, and new numbers
  in the spec come from Phantom's own `cli`.
- **No one else's code in Phantom.** Its own code plus ordinary library dependencies. What was learned from
  AndroidAPS and from cgmsim-lib is in the research notes, as pointers and our own words.
- **Nothing private.** No Nightscout address or token, and nothing from any other project's private material.

### 9.1 Licence: MIT

**MIT**, for the whole Phantom repo: the code, the docs and the model spec. One `LICENSE` file at the root.

- Phantom contains no AndroidAPS code and no cgmsim-lib code, so neither project's licence bears on it.
- MIT asks only that the copyright notice is kept. The patient model can be built into any other tool, whatever
  its licence.
- The spec carries the same licence as the code, so a formula, a table or a passage can move between the two
  without a second set of terms.
- Library dependencies keep their own licences; each is checked to be permissive when it is added.

## 10. Milestones

| # | Milestone | Done when |
|---|---|---|
| 0 | The repo, and the docs moved into it | the docs are here and pass a secret scan |
| 1 | `model` and `cli`: the whole model of the spec in TypeScript (the glucose core, insulin, carbs, the modifiers, resistance drift, the disturbances, the sensor) | golden vectors pass; seeded runs match the golden vectors; the variability statistics are inside their bands; a scenario file runs to CSV |
| 2 | Nightscout client; server skeleton: tick, REST meta, patient and Nightscout routes; readings uploaded; the Dockerfile and compose file | the container runs from `docker compose up`; the bench Nightscout shows the simulated glucose; AAPS on a bench phone, BG source Nightscout, shows it and runs open loop on the virtual pump |
| 3 | Reading back: treatments, device status, profile; the ledger; replay | closed loop on the virtual pump: micro-boluses and temp basals move the patient; an 8-hour run exported |
| 4 | Browser UI: the chart and the control pages; scenarios; storage; export | every REST route has its place in the UI; usable from a phone's browser |
| 5 | The disturbance routes and buttons, sensor faults, presets, the variability settings, the chart's markers | each route has a test |
| 6 | Commands as plain Nightscout records (set-up 2) | carbs, temp target, profile switch and loop mode set from REST and seen in AAPS |
| 7 | `clientcontrol`: pairing by PIN and signed commands (set-up 1) | paired with the bench AAPS; the commands of milestone 6 signed; a bolus from REST delivered by the virtual pump |
| 8 | Packaging: the image on GHCR for amd64 and arm64, the Unraid template, the `docker run` and compose instructions | installed on Unraid from the template, state kept across an update |
| 9 | A bench run with a real pump driver on a saline bench pump | someone at the bench for every delivery |
| 10 | Docs site, first public release, the Community Applications submission | |
| later | Loop and Trio as the loop under test (§2.8): their CGM sources tried and their record shapes mapped; a closed-loop harness that runs a loop algorithm against the model faster than real time, with no phone | as wanted |

Milestones 2 and 3 need a bench Nightscout and AAPS on a bench phone set to read from it, but no pump.
