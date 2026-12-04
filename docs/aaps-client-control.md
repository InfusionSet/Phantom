# AndroidAPS client control: how it works

AndroidAPS (from 4.0) lets other apps control it remotely: its own AAPSClient app, and anything
else that speaks the same protocol. Phantom speaks it to give the commands a bench test needs (carbs,
temp targets, loop mode, and a bolus delivered by AndroidAPS itself) without anyone touching the
phone. This page describes the protocol as Phantom implements it in `packages/clientcontrol`.

Words used here: the **main phone** runs AndroidAPS and the pump; a **client** is a paired app
(AAPSClient, or Phantom). The main phone only acts on commands from a client it created.

The description was checked against **AndroidAPS 4.0.1**. Nothing here has yet been run against a
real AndroidAPS: Phantom's half has only been tested against a stand-in written from this same
description, so a mistake made in both would not show (see "Not yet confirmed" at the end).

## 1. Transport: documents in Nightscout

Every message is a document in Nightscout's API v3 `settings` collection, written with
`PUT /api/v3/settings/<identifier>` (create or overwrite). Nothing goes between the two sides
directly.

| Identifier | Written by | Payload field | Holds |
| --- | --- | --- | --- |
| `aaps_clientcontrol_offer_<clientId>` | main phone | `offer` | the PIN-wrapped pairing offer, while it waits for the client (deleted once paired, dismissed or expired) |
| `aaps_clientcontrol_hello_<clientId>` | client | `envelope` | the hello that finishes pairing |
| `aaps_clientcontrol_key_<clientId>` | main phone | `key` | the answer to the hello's key exchange (deleted once the client uses the new secret) |
| `aaps_clientcontrol_cmd_<type>_<clientId>` | client | `envelope` | every other command: one document per message type, overwritten each time, never deleted |
| `aaps_clientcontrol_ack_<clientId>` | main phone | `ack` | the newest acknowledgement, overwritten for each step |
| `aaps_clientcontrol_progress_<clientId>` | main phone | `progress` | progress of a bolus this client started, about once a second |

Each document also carries the same four fields: `date: 946684800001` (fixed, because Nightscout
refuses a later write that changes a document's `date`), `utcOffset: 0`, `app: "AAPS"` and
`schemaVersion: 1`. A command document is never deleted: Nightscout keeps a deleted identifier as
a tombstone and refuses later writes to it.

The main phone hears new documents only through Nightscout's `/storage` websocket; it has no
polling path, so its Nightscout client must have the websocket on. Phantom does not need the
websocket itself: while it waits for an answer it reads the answer document about once a second.

The client's Nightscout token needs read access and create and update on `settings`; listing
settings documents (to find a PIN offer) also asks for `api:settings:admin`.

## 2. Roles

Chosen on the main phone when the client is added; each includes the ones before it.

| Role | May |
| --- | --- |
| ReadOnly | hello and ping only |
| MealAssistant | prepare and commit a bolus or the bolus wizard, enter carbs (a batch of `bolus` actions only), stop a bolus, dismiss the bolus-failed alarm, answer the eat reminder |
| Caregiver | also scenes, and batches with any other action: temp targets, profile switches, running mode, temp basals, extended boluses and their cancels, therapy events, calibrations |
| Admin | also change the main phone's synced preferences |

The main phone keeps the role and checks every command against it; it can change the role later.
Phantom's bench role is **Caregiver**.

## 3. Pairing by PIN

1. On the main phone: Authorized clients, add a client, give it a name and a role, choose PIN. The
   main phone shows an 8-digit PIN and writes the offer document. The window is 2 minutes.
2. The offer holds the pairing payload, encrypted:
   - the key: PBKDF2-HMAC-SHA256 of the PIN (its digits as UTF-8 text) with a random 16-byte salt,
     200 000 rounds, 32 bytes;
   - the cipher: AES-256-GCM with a random 12-byte IV, the 16-byte tag appended to the ciphertext;
   - the offer's fields: `schemaVersion`, `clientId`, `expiresAt` (ms), `kdfSaltB64`, `ivB64`,
     `wrappedB64` (standard Base64).
3. The client lists the settings documents, skips offers past `expiresAt`, and tries the PIN on
   each. Exactly one must open; none is a wrong PIN, more than one is refused as ambiguous.
4. The opened payload is JSON: `v` (1), `masterInstallId`, `clientId` (a UUID), `secretHex` (the
   first shared secret: 32 random bytes as lower-case hex), `expiresAt`, `role` (a role name, or
   null for Admin) and `name`.

**The setup code** (what the main phone's QR code holds) carries the same payload in the clear:
JSON text `{"type": "aaps-client-setup", "v": 1, "url", "token", "pairing", "name", "signingKey"}`,
with `token` a Nightscout token the main phone made for this client. Without `pairing` the code
gives Nightscout access only and cannot command. Phantom accepts the code's text pasted in, for when
the PIN route is not wanted.

## 4. Hello and the key exchange

The pairing secret is used once more, to swap itself for a lasting one:

1. The client makes a one-time ECDH key pair on P-256 and sends a signed `hello` (§5) carrying its
   public key: `{"type": "hello", "protocolVersion": 1, "publicKey": "<Base64 of the 65-byte
   uncompressed point>"}`.
2. The main phone checks the hello inside the 2-minute window, makes the client active (no one has
   to approve it on the phone), deletes the offer, makes its own P-256 key pair and works out the
   ECDH shared secret (32 bytes).
3. Both sides derive 64 bytes with HKDF-SHA256: input the ECDH secret, salt the pairing secret's 32
   raw bytes, info the UTF-8 text
   `aaps-clientcontrol-key-v1|<clientId>|<clientPublicKeyBase64>|<mainPhonePublicKeyBase64>`.
   The first 32 bytes are the lasting shared secret, the last 32 a token key.
4. The main phone answers in the key document: `clientId`, `clientPublicKey`, `masterPublicKey`,
   `timestamp`, optionally `tokenIv` and `token`, and `signature`, an HMAC-SHA256 (lower-case hex)
   with the **pairing** secret over
   `clientId|clientPublicKey|masterPublicKey|tokenIv|token|timestamp` (a missing field is empty).
5. The client ignores an answer that names another public key, checks the signature, derives the
   same keys and switches to the lasting secret, keeping the old one until the main phone signs
   with the new one. It then pings at once.
6. `token`, when present: a Nightscout token the main phone made for this client, encrypted with
   AES-256-GCM under the token key (12-byte IV in `tokenIv`, ciphertext with tag in `token`). The
   main phone adds it when the client wrote with a token that is not one of its client tokens.
   Once the main phone has seen a command written with the client's own token, it refuses later
   commands written with any other token, so Phantom then writes its client-control documents with
   that token (after checking it logs in and may write settings) and keeps its own for readings and
   records.

A client that heard nothing for 10 minutes may send a new hello with a new key pair.

## 5. Signed envelopes

Every message from the client is an envelope:

| Field | |
| --- | --- |
| `clientId` | from the pairing |
| `counter` | an integer, one higher for each message; the first after pairing is 1 |
| `timestamp` | the client's clock, ms |
| `type` | the message type (its wire name) |
| `payload` | the message's JSON text, kept as a string |
| `validUntil` | ms; the main phone does nothing with it after this |
| `wantsAck` | whether the main phone should answer |
| `signature` | HMAC-SHA256, lower-case hex |

The signature is keyed with the shared secret's raw 32 bytes, over the UTF-8 text
`clientId|counter|timestamp|validUntil|wantsAck|type|payload` (numbers in decimal, `true`/`false`).
The payload is signed as the exact text that travels, and the main phone checks those bytes before
parsing them. Messages are signed, not encrypted: a command can be read by anyone who can read the
Nightscout settings.

The main phone checks, in order: that the client is known (active, or pending inside its window);
the signature (with the current secret, or a new one from a key exchange, which it then adopts); that
`counter` is above every counter it accepted before (else a replay, ignored); that `timestamp` is
within 5 minutes of its own clock; that `validUntil` has not passed (else it answers `Expired`); that
the payload parses; that client control is on (except for hello and ping); the token binding; and the
role. Phantom stores each counter before the message leaves, so a restart can never reuse one.

Validity Phantom uses: 10 seconds for a ping, 8 seconds for a prepare or a commit, 60 seconds for a
commit that drives the pump at once (temp basal, extended bolus), 5 minutes for messages that get no
answer.

## 6. Answers

**Acknowledgements** (`ack`): `clientId`, `commandCounter` (the command's counter), `phase`
(`Executing`, `Done` or `Delivery`), `status` (`Pending`, `Ok`, `Failed` or `Expired`), optional
`reason` and `payload`, `timestamp`, and `signature`: HMAC-SHA256 with the shared secret over
`clientId|commandCounter|phase|status|reason|payload|timestamp` (a missing field is empty). Only the
newest answer is in the document: `Executing/Pending` first, then `Done`. A pump failure after the
command was accepted comes later as `Delivery/Failed`, with the pump's error text as payload.

Reasons: `Expired`, `NoActiveProfile`, `SceneNotFound`, `SceneDisabled`, `PartialFailure`,
`ExecutionFailed`, `Cancelled` (a queued pump command dropped on purpose), `ControlDisabled`,
`NotAllowedForRole`, `OtherToken`, `NoAction`, `NoPendingBolus`, `BolusComputeFailed` (payload: why,
such as no glucose). Phantom adds `NoReply` when nothing answered: it waits until 2 seconds after the
command's `validUntil`, reads the answer document one last time, and never sends the command again.

**Progress** (`progress`), while a bolus this client started is delivered: `clientId`, `phase`
(`Active`, `Complete`, `Cleared`), `insulin`, `percent`, `status` (text in the phone's language),
`delivered`, `stopDeliveryEnabled`, `timestamp`, `signature` over
`clientId|phase|insulin|percent|status|delivered|stopDeliveryEnabled|timestamp`. Phantom does not
read progress yet.

## 7. Messages

| `type` | Fields | Answer | Role |
| --- | --- | --- | --- |
| `hello` | `protocolVersion` (1), `publicKey` | none (the key document) | any |
| `ping` | none | `Done/Ok` | any |
| `batch_prepare` | `actions`: a list (below) | a preview | the highest any action needs |
| `wizard_prepare` | `bg`, `carbs`, `percentage`, `directCorrection`, `carbTime`, `useBg`, `useCob`, `useIob`, `useTt`, `useTrend`, `alarm`, `notes`, `eCarbsGrams`, `eCarbsDelayMinutes`, `eCarbsDurationHours`, optional `profileName` | a preview, with the wizard's numbers | MealAssistant |
| `bolus_prepare` | `guid` of a quick-wizard entry | a preview | MealAssistant |
| `bolus_commit` | `bolusId`, `asAdvisor`, `correctionU` | `Done/Ok` when queued for the pump | MealAssistant |
| `stop_bolus` | none | none | MealAssistant |
| `dismiss_alarm` | none | none | MealAssistant |
| `eat_reminder` | `action`: `STOP` or `EXTEND` | `Done` | MealAssistant |
| `scene_prepare`, `scene_commit`, `scene_stop` | scene id, duration; `bolusId`; `triggerChain` | preview / `Done` | Caregiver |
| `preferences_update` | `prefs`: key to `{value, lastModified}` | `Done` | Admin |

The payload is the message as JSON with `type` first. Phantom uses ping, the batch, the wizard,
commit, stop and dismiss.

**Prepare, then commit.** A prepare makes the main phone work the command out on its own state
(glucose, profile, insulin and carbs on board), apply its own limits and park it for 10 minutes for
this client only. Its `Done/Ok` answer's payload is the **preview**: `bolusId`, `lines` (each a
`role` and a `text` in the phone's language: what its own confirmation screen would show), and for
the wizard `wizardDetail` with the numbers (`totalInsulin` and the parts it is made of). The client
commits with `bolus_commit` and the preview's `bolusId`. `Ok` means the main phone queued the pump
command, not that the pump delivered it. Committing again delivers nothing: the answer is
`NoPendingBolus`.

The preparing step refuses when the phone is not ready: app not started, a running mode that forbids
a bolus, no glucose, no profile, pump not initialised. A batch that delivers no insulin (carbs,
a temp target alone) does not need the pump.

**Batch actions** (each an object with a `type`; only the fields its type uses are needed):

| `type` | Fields |
| --- | --- |
| `bolus` | `insulin`, `carbs`, `carbsTimeOffsetMinutes`, `carbsDurationHours`, `recordOnly`, `notes`; at most one per batch. Carbs alone go this way. |
| `temp_target` | `reason` (`Custom`, `Hypo`, `Activity`, `Eating Soon`…), `lowMgdl`, `highMgdl`, `durationMinutes`, `notes` |
| `profile_switch` | `percentage`, `timeShiftHours`, `durationMinutes` (0: until the next), `profileName` (absent: the one in use) |
| `running_mode` | `runningMode` (`CLOSED_LOOP`, `OPEN_LOOP`, `CLOSED_LOOP_LGS`, `SUSPENDED_BY_USER`, `DISCONNECTED_PUMP`, …), `durationMinutes` |
| `temp_basal` | `rate`, `isPercent`, `durationMinutes` |
| `extended_bolus` | `insulin`, `durationMinutes` |
| `cancel_temp_basal`, `cancel_extended_bolus` | none |
| `therapy_event` | `teType`, `timestamp`, `notes`, `durationMinutes`, `glucoseMgdl`, … |
| `calibration` | `glucoseMgdl` |

## 8. What the main phone needs

- AndroidAPS's "allow client control" switch on. It is the same switch as AndroidAPS's hardened
  mode: while on, AndroidAPS takes no treatments, temp targets, profile or running-mode changes
  from plain Nightscout records (only from paired clients), but it still takes glucose from
  Nightscout when Nightscout is its glucose source.
- Its Nightscout client on, with the websocket connected.
- A normal AndroidAPS build, not AAPSClient.
- For a bolus, what its own screen needs: a profile, a glucose value, an initialised pump and a loop
  mode that allows a bolus.

## 9. Not yet confirmed

These are the points a capture from a real pairing, or a pairing with the bench AndroidAPS on its
virtual pump, has to settle:

- The exact bytes on the wire: the public-key form (taken to be the 65-byte uncompressed point in
  standard Base64) and the shared secret fed to HKDF (taken to be the 32-byte x coordinate).
- Whether `bolus_commit` with a plain JSON `0` for `correctionU` and whole numbers for carbs parse as
  AndroidAPS expects.
- Cancelling a temp target: Phantom sends a temp target of no length; that this cancels has not
  been seen.
- How `running_mode` and therapy events behave as plain records (the record way), and whether the
  `app` field on client-control documents matters.
- Whether a batch preview carries the final insulin amount anywhere but in its text lines.
