# AndroidAPS client control, read from the source (2026-12-04)

Read from the AndroidAPS 4.0.1 source. This note records where in that source each fact of the protocol was found; the protocol itself, in our own words, is [../aaps-client-control.md](../aaps-client-control.md). Nothing was run, built or connected; this is a source read only. Anything not established from the code is marked `[unclear]`.

Path shorthand (all relative to the AAPS folder):

| Short | Full |
|---|---|
| `MODEL/` | `core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/localmodel/clientcontrol/` |
| `CRYPTO/` | `core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/utils/` (`ClientControlCrypto.kt`, `ClientControlKeyExchangeCrypto.kt`, `ClientControlPairingCrypto.kt`, `MasterDocSigning.kt`) |
| `CC/` | `plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/clientcontrol/` |
| `NSC/` | `plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/` |

Vocabulary: "master" = the main phone running the APS build; "client" = a paired phone. The master only accepts commands from a client whose clientId it created.

## 1. Pairing from the client's side

Three ways to add a client exist. All are started by the user on the master's "Authorized clients" screen (`CC/compose/AuthorizedClientsViewModel.kt`).

| Method | What the master shows | Pairs? | Source |
|---|---|---|---|
| QR with pairing | QR holding a `ClientSetupCode` with a `pairing` block | yes | `CC/compose/AuthorizedClientsViewModel.kt:201-255` |
| PIN | an 8-digit PIN; a PIN-wrapped offer doc is published to Nightscout | yes | `CC/compose/AuthorizedClientsViewModel.kt:301-340` |
| QR Nightscout only | QR with URL + token and no `pairing` | no (the phone can read Nightscout and write settings docs, but has no HMAC secret, so cannot command) | `CC/compose/AuthorizedClientsViewModel.kt:218-228` |

### 1.1 What the QR holds (`ClientSetupCode`, JSON text)

`MODEL/ClientSetupCode.kt:18-36`, encoded as plain JSON text (`ClientSetupCode.encode`, line 62), `ignoreUnknownKeys`, `explicitNulls=false`.

| Field | Meaning |
|---|---|
| `type` | constant `"aaps-client-setup"` (line 53). Anything else decodes as NotACode (line 67). |
| `v` | constant `1` (line 54). Another value decodes as OtherVersion and is refused (line 68). |
| `url` | the Nightscout base URL as the master has it. Must be non-blank (line 70). |
| `token` | SENSITIVE: a Nightscout access token made for this client by the master. Must be non-blank. |
| `pairing` | optional `PairingPayload` (below). Absent for "Nightscout only". |
| `name` | the name the master gave this phone; the client adopts it as its instance name if it has none. |
| `signingKey` | optional: master's ECDSA P-256 public key (base64 of the raw point) for its settings docs. |

`PairingPayload` (`MODEL/PairingPayload.kt:19-33`): `v` (1), `masterInstallId`, `clientId` (UUID, made by the master), `secretHex` (SENSITIVE: the shared HMAC secret as lower-case hex of 32 random bytes, `CRYPTO/ClientControlCrypto.kt:55`, `CC/AuthorizedClientsRepository.kt:105-106`), `expiresAt` (millis epoch), `role` (role name or null), `name` (only in the PIN offer).

Expiry: the master sets the pairing window to 2 minutes (`PAIR_TTL_MS`, `CC/compose/AuthorizedClientsViewModel.kt:65`; `pairExpiresAt = now + ttl`, `CC/AuthorizedClientsRepository.kt:118`). The client refuses a code whose `pairing.expiresAt < now` (`CC/compose/ScanMasterQrViewModel.kt:223`). The master drops a Pending entry after `pairExpiresAt` (`CC/AuthorizedClientsRepository.kt:78`) and then refuses the hello as "pairing time has ended" (`CC/ClientControlReceiver.kt:294-296`). The QR without pairing has no expiry (`expiresAt = null`, `CC/compose/AuthorizedClientsViewModel.kt:227`).

### 1.2 The PIN route (`PairingOffer`)

- Master: makes an 8-digit PIN (`ClientControlPairingCrypto.newPin`, `CRYPTO/ClientControlPairingCrypto.kt:49,166`), wraps the JSON of the `PairingPayload` with PBKDF2-HMAC-SHA256 (200,000 iterations, 32-byte key, 16-byte random salt) and then AES-256-GCM (12-byte random IV, 128-bit tag appended to the ciphertext) (`CRYPTO/ClientControlPairingCrypto.kt:45-47,182-183,202-215`). It writes a settings doc `aaps_clientcontrol_offer_<clientId>` with fields `date`, `utcOffset`, `app`, `schemaVersion`, and `offer` = `PairingOffer{schemaVersion, clientId, expiresAt, kdfSaltB64, ivB64, wrappedB64}` (Base64 standard) (`CC/PairingOfferPublisher.kt:109-129`, `MODEL/PairingOffer.kt:17-24`). The PIN itself is never written.
- Client: types the PIN, reads up to 500 settings docs (`searchSettings(limit=500)`, `CC/PairingOfferFetcher.kt:49,67-80`), tries to unwrap each `aaps_clientcontrol_offer_*` doc with the PIN, skipping offers past `expiresAt` (`:96`), and needs exactly one match (zero is "wrong PIN", more than one is "ambiguous") (`:110-128`, `CC/compose/PairWithMasterViewModel.kt:74-88`). This route needs the client to have the Nightscout URL and a token already.
- The master deletes the offer doc permanently on the first accepted hello, on dismiss, or on expiry (`CC/PairingOfferPublisher.kt:91,100-107`; `CC/ClientControlReceiver.kt:482`).

### 1.3 What the client does after getting the payload

1. `ClientPairingRepository.pair(payload, now)` (`CC/ClientPairingRepository.kt:94-117`) stores: `masterInstallId`, `clientId`, the shared secret (hex, wrapped with the platform key store), `counterSent = 0`, `pairedAt`, and `role` (name, or empty). Nothing is stored if the secret cannot be wrapped.
2. The QR route also writes the Nightscout URL, the access token and `NsClient3UseWs = true`, keeps the master's `signingKey`, takes the instance name, and switches the NSClient sync plugin on (`CC/compose/ScanMasterQrViewModel.kt:241-258`).
3. The client sends a signed `hello` carrying a fresh ECDH public key (`CC/ClientControlPublisher.kt:116-121`, `CC/ClientPairingRepository.kt:153-164`). The PIN route sends it right after the user confirms (`CC/compose/PairWithMasterViewModel.kt:118`); the QR route sends it on the first websocket connect (`NSC/NSClientV3Plugin.kt:296-312`, `CC/ClientControlRoundTrip.kt:297-299`). A new hello starts only if the previous key exchange got no answer within 10 minutes (`CC/ClientPairingRepository.kt:48,144-146`).
4. The master verifies the hello (signature with the old secret, counter, skew, not past `pairExpiresAt`), flips the client from Pending to Active, deletes the offer doc, and answers the key exchange (`CC/ClientControlReceiver.kt:402-405,472-488`).

### 1.4 Key exchange (replaces the pairing secret)

Class `ClientControlKeyExchangeCrypto` (`CRYPTO/ClientControlKeyExchangeCrypto.kt`). Library: `dev.whyoleg.cryptography` (cryptography-kotlin) core + `provider-optimal` (`core/nssdk/build.gradle.kts:28-29`).

1. Client makes a one-time EC P-256 key pair (`:61-67`). The hello payload `{"type":"hello","protocolVersion":1,"publicKey":"<base64>"}` carries the public key (Base64 standard, the library's `EC.PublicKey.Format.RAW`, i.e. the uncompressed point). The private key is stored as DER, wrapped.
2. Master makes its own P-256 pair, computes ECDH, and derives 64 bytes with HKDF-SHA256: input = the ECDH shared secret, salt = the old secret (32 raw bytes), info = UTF-8 `"aaps-clientcontrol-key-v1|<clientId>|<clientPublicKeyB64>|<masterPublicKeyB64>"`. First 32 bytes = the new HMAC secret, last 32 = the token key (`:43,75-90`; master side `CC/ClientControlReceiver.kt:497-533`).
3. Master stores the new secret as `pendingSecret` and writes the answer `KeyExchangeEnvelope` to the settings doc `aaps_clientcontrol_key_<clientId>` (field `key`, same `date/utcOffset/app/schemaVersion` wrapper): `{clientId, clientPublicKey, masterPublicKey, tokenIv?, token?, timestamp, signature}`. The signature is HMAC-SHA256 (hex) with the OLD secret over `"$clientId|$clientPublicKey|$masterPublicKey|${tokenIv?:""}|${token?:""}|$timestamp"` (`MODEL/KeyExchangeEnvelope.kt:14-27`).
4. `tokenIv` / `token`: if the client wrote with a Nightscout token that is not an AAPS client token (for example the user's admin token) and the master can make tokens, the master adds the client's own token, AES-256-GCM encrypted under the token key (12-byte IV, ciphertext plus tag, both base64) (`CRYPTO/ClientControlKeyExchangeCrypto.kt:93-97`; `CC/ClientControlReceiver.kt:539-543`).
5. Client: ignores an answer whose `clientPublicKey` is not its own current one, verifies the signature with the old secret, derives the same keys, stores the new secret (keeping the old one as "previous" until the master signs with the new one), decrypts the token and, only after a test login with it works (`getStatus().apiPermissions.isClient()`, `CC/ClientKeyExchange.kt:66-69`), stores it as its Nightscout token. Then it sends a ping at once (`CC/ClientPairingRepository.kt:196-225`, `CC/ClientKeyExchange.kt:44-63`).
6. Master sees the first message signed with the new secret, promotes it, and deletes the key doc permanently (`CC/ClientControlReceiver.kt:345-351`).

What the client ends up storing: Nightscout URL, Nightscout token, `masterInstallId`, `clientId`, the current shared secret (plus the previous one until confirmed), the sent-counter, the role name, and the master's ECDSA signing key (per Nightscout URL) (`CC/ClientPairingRepository.kt:70-80,106-113`; `CC/MasterDocVerifier.kt` `keepKey`).

### 1.5 What the user must do on the master

Open Authorized clients, add a client with a unique name, choose the method and (for the pairing methods) a role. There is no separate approval step: the master auto-activates the client on the first verified hello inside the 2-minute window (`CC/ClientControlReceiver.kt:472-488`). Names must be unique, case-insensitive (`CC/compose/AuthorizedClientsViewModel.kt:182-184`). The master's own Nightscout token must be an admin token to create client tokens (`CC/ClientTokens.kt:158`, result `NotAllowed` at `:203-204,350`); without that the QR methods report a problem.

## 2. Roles and permissions

`ClientRole` (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/interfaces/ClientRole.kt:18-41`), an ordered ladder, each includes the previous:

| Role | May send |
|---|---|
| `ReadOnly` | only `hello` and `ping` |
| `MealAssistant` | `bolus_prepare`, `wizard_prepare`, `bolus_commit`, `stop_bolus`, `dismiss_alarm`, `eat_reminder`; `batch_prepare` containing only `bolus` actions (insulin, carbs, eCarbs, record-only) |
| `Caregiver` | everything above plus `scene_prepare` / `scene_commit` / `scene_stop`, and `batch_prepare` with any other action (temp target, profile switch, running mode, temp basal, extended bolus, cancels, insulin activate, therapy events, remove, calibration) |
| `Admin` | everything, plus `preferences_update` |

Mapping: `CC/ClientControlReceiver.kt:447-467`; per-action rule `core/interfaces/src/commonMain/kotlin/app/aaps/core/interfaces/bolus/RemoteCaller.kt:18-26` (a batch needs the highest role of its actions; unknown actions are dropped before this check). A stored role of null means Admin; an unknown role name reads as ReadOnly (`ClientRole.kt:37-39`). The role is kept and enforced on the master (`MODEL/AuthorizedClient.kt:43-47`); the master can change it later (`CC/AuthorizedClientsRepository.kt:171`). `bolus_commit` is checked again at commit with the caller's current role (`CC/ClientControlReceiver.kt:769-770`). Labels: `core/ui/src/commonMain/kotlin/app/aaps/core/ui/clientcontrol/ClientRoleText.kt`.

### 2.1 Nightscout tokens

- The master hands the client a token it made for it, not its own. `ClientTokens.tokenFor(name)` creates an auth subject named `aaps-<clientName>` holding only the role `aaps-client` (`CC/ClientTokens.kt:39,48,118-150`; `isClientToken` at `:219`).
- Role `aaps-client` permissions: `*:*:read`, `api:settings:admin`, `api:settings:create`, `api:settings:update`, `notifications:*:ack` (`CC/ClientTokens.kt:46`). The master sets the role back to this whenever it uses it (`:225-228`, `:328-341`).
- The client checks a received token with `getStatus().apiPermissions.isClient()` = read on everything AND settings create AND settings update (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/localmodel/ApiPermissions.kt:19`).
- Binding: once the master has seen a command written with the client's own token (Nightscout stamps the written doc with a `subject` field = token name), it refuses every later command except hello and ping if written with another token: reason `OtherToken` (`CC/ClientControlReceiver.kt:337-344,383-389`; `MODEL/AuthorizedClient.kt:50-61`).
- A client token carries no HMAC secret. The Nightscout token authorises writes to Nightscout; the HMAC secret authorises commands. Both are needed.

## 3. The envelope (`SignedEnvelope`, client to master)

`MODEL/SignedEnvelope.kt:33-49`.

| Field | Type | Notes |
|---|---|---|
| `clientId` | string | from the pairing |
| `counter` | Long | strictly increasing per client; the first envelope after pairing has counter 1 (client stores `counterSent` and uses `+1`, `CC/ClientPairingRepository.kt:294-295`) |
| `timestamp` | Long | millis epoch, client clock |
| `type` | string | equals the payload's `type` discriminator (`CC/ClientControlPublisher.kt:138`) |
| `payload` | string | the JSON text of the message, kept as a string |
| `signature` | string | lower-case hex, 64 chars |
| `validUntil` | Long, default `Long.MAX_VALUE` | hard expiry; the master does not execute after it |
| `wantsAck` | Boolean, default false | the master writes ack docs only if true |

Signature: HMAC-SHA256 with the raw 32 secret bytes (the pairing's hex decoded to bytes) as key, over the UTF-8 bytes of the canonical string `clientId|counter|timestamp|validUntil|wantsAck|type|payload` (joined by `|`, numbers in decimal, booleans `true`/`false`) (`MODEL/SignedEnvelope.kt:48-49`; `CRYPTO/ClientControlCrypto.kt:97-103`). Output hex is lower-case (`:73-85`); the comparison is constant-time on the text, so case matters (`:150-164`). `payload` is the exact string that travels; the master verifies those bytes before parsing it (`MODEL/SignedEnvelope.kt:9-11`). Golden HMAC vectors with a 0x00..0x1f key are in `core/nssdk/src/commonTest/kotlin/app/aaps/core/nssdk/utils/ClientControlCryptoVectorsTest.kt` (the sample canonical text there is not the real field layout; it only pins the primitive).

Payload JSON: `kotlinx.serialization` polymorphic JSON with discriminator `type` (the message's `@SerialName`), defaults encoded (`CC/ClientControlPublisher.kt:85,135`). Shapes: `{"type":"ping"}`, `{"type":"bolus_commit","bolusId":123,"asAdvisor":false,"correctionU":0.0}`. The master decodes with `ignoreUnknownKeys` (`CC/ClientControlReceiver.kt:135,366`).

Master's checks, in this order (`CC/ClientControlReceiver.kt:263-435`):
1. The doc has an `envelope` object and it decodes; `clientId` is a known Active client, or an unexpired Pending one (`:273-303`).
2. HMAC verifies with the current secret, or with the `pendingSecret` from a key exchange (`:312-321`).
3. `counter > counterReceived` (strict). Otherwise refused as replay, doc left in place (`:322-329`).
4. `|now - timestamp| <= 5 minutes` (`CRYPTO/ClientControlCrypto.kt:48,142-143`; `:330-334`).
5. Records the Nightscout `subject`, binds the own token, promotes a pending secret (`:337-351`).
6. If `now > validUntil`: the counter is consumed and an `Expired` ack is written when `wantsAck` (`:355-361`).
7. Payload decoded into a `ClientControlMessage`; a failure advances the counter and gives `ExecutionFailed` (`:366,417-420`).
8. Client control must be on (hardened mode) unless the message is `hello` or `ping`; else ack `Failed/ControlDisabled` (`:373-379`).
9. Token binding (`OtherToken`) and role check (`NotAllowedForRole`) (`:383-398`).
10. A hello is handled and returns (`:402-406`). For everything else with `wantsAck`, an `Executing/Pending` ack is written (`:410`), the counter is advanced once (`:415`), the handler runs, then the `Done` ack (`:416-435`).

Replay: counter plus skew plus `validUntil`; the counter is persisted on the master (`CC/AuthorizedClientsRepository.kt:195-199`). A client that loses its counter (backup restore) is refused until it re-pairs (`CC/ClientPairingRepository.kt:30-35`). The payload is signed but NOT encrypted: the command JSON is plaintext inside the Nightscout doc. Only the pairing offer (PIN wrap) and the Nightscout token inside the key-exchange answer are encrypted.

## 4. Transport

All traffic is documents in the Nightscout API v3 `settings` collection, written with PUT (upsert) at `/api/v3/settings/<identifier>` (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/networking/NightscoutApi.kt:275-278`). Every doc has the common fields `date` = `946684800001` (constant; Nightscout rejects a change of `date` on later PUTs), `utcOffset` = 0, `app` = `"AAPS"`, `schemaVersion` = 1, plus one payload object (`CC/ClientControlPublisher.kt:75-82,173-183`).

| Identifier | Written by | Field | Contents | Lifetime |
|---|---|---|---|---|
| `aaps_clientcontrol_hello_<clientId>` | client | `envelope` | the hello `SignedEnvelope` | overwritten |
| `aaps_clientcontrol_cmd_<type>_<clientId>` | client | `envelope` | every other command; one slot per message type, latest wins (`CC/ClientControlPublisher.kt:91-106,146-160`) | overwritten, never deleted (a delete tombstones the identifier and later PUTs return HTTP 410, `CC/ClientControlReceiver.kt:265-272`) |
| `aaps_clientcontrol_ack_<clientId>` | master | `ack` | `AckEnvelope`, overwritten for each phase | overwritten |
| `aaps_clientcontrol_progress_<clientId>` | master | `progress` | `ProgressEnvelope`, about 1 per second while a bolus the client started delivers (`CC/ClientControlReceiver.kt:158,207`), heartbeat every 10 s (`:167`) | overwritten |
| `aaps_clientcontrol_key_<clientId>` | master | `key` | `KeyExchangeEnvelope` | permanently deleted when the client uses the new secret |
| `aaps_clientcontrol_offer_<clientId>` | master | `offer` | `PairingOffer` | permanently deleted on pairing, dismiss or expiry |
| `aaps` and `aaps-state` | master | `signed` + `signature` (schema 2) | the running configuration (cold and hot), signed with ECDSA P-256 / SHA-256 over `"aaps-settings-v1|<identifier>|<signed text>"`, signature base64 raw (`CRYPTO/MasterDocSigning.kt`, `CC/MasterDocVerifier.kt`) | overwritten |

Constants: `CC/ClientControlPublisher.kt:49-70` (identifiers), `NSC/SettingsIdentifiers.kt:18-19`. The master's `aaps` doc holds its synced configuration (QuickWizard definitions, scenes, authorized-client roster, switches); its internal JSON schema was not read [unclear].

Noticing new documents:
- Both sides use the Nightscout websocket: Socket.IO namespace `<base>/storage`, then emit `subscribe` with `{"accessToken": <token>, "collections": ["devicestatus","entries","profile","treatments","foods","settings"]}`; events `create`, `update`, `delete` carry `colName` and the document (`NSC/ws/NsConnectHandler.kt:53-61,126`, `NSC/ws/SocketNsConnection.kt:144-149`, `NSC/ws/NsFrameHandler.kt:84-98`).
- Dispatch by identifier in `NSC/ws/NsFrameHandler.kt:151-199`. On the client (`config.AAPSCLIENT` only): ack, progress and key identifiers are handled. On the master: every `aaps_clientcontrol_*` other than offer/ack/progress/key goes to the receiver (`CC/ClientControlReceiver.kt:251-260`). There is no polling path for commands on the master (`CC/ClientControlReceiver.kt:78-80`).
- Polling fallback on the client: one last-chance REST read of `GET /api/v3/settings/aaps_clientcontrol_ack_<clientId>` before declaring a command unconfirmed (`CC/ClientControlRoundTrip.kt:468-479`). The general NSClient poll is 5 min (1 min when BG is older than about 5 min) but runs only when the websocket is off or down (`NSC/NSClientV3Plugin.kt:386-405,430-431`); it does not read command docs.
- Auth: the REST client exchanges the access token for a JWT at `/api/v2/authorization/request/<token>` and sends `Authorization: Bearer <jwt>` (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/networking/NsAuth.kt:91-102`).
- The client token needs read on everything and create + update on `settings`; `api:settings:admin` is also needed to list settings and follow them over the websocket (`CC/ClientTokens.kt:46`, comment `:172-176`).

## 5. Message types (`MODEL/ClientControlMessage.kt`; `@SerialName` is the wire name)

Line numbers are `@SerialName` lines in `MODEL/ClientControlMessage.kt`; master handlers are in `CC/ClientControlReceiver.kt`.

| `type` | Fields | wantsAck (client) | Master on receipt | Role |
|---|---|---|---|---|
| `hello` (`:36`) | `protocolVersion=1`, `publicKey?` | no | Pending to Active, delete offer, answer key exchange if `publicKey` (`:472-488`, `:497-533`) | none |
| `ping` (`:49`) | none | yes (10 s validity, `CC/ClientControlRoundTrip.kt:118,287-289`) | acks Ok; ack payload `PongPayload{signingKey?}` (`:546-553`) | none |
| `scene_prepare` (`:59`) | `sceneId`, `durationMinutes?` | yes | resolves and gates the scene, returns a `BolusPreview` with lines only (`:607-631`) | Caregiver |
| `scene_commit` (`:71`) | `bolusId` | yes | activates the parked scene exactly once (`:638-649`) | Caregiver |
| `scene_stop` (`:86`) | `triggerChain=false` | yes | stops the active scene, optionally chains (`:651-670`) | Caregiver |
| `preferences_update` (`:101`) | `prefs: Map<String, {value:String, lastModified:Long}>` | yes | applies only keys declared bidirectionally synced, last-writer-wins by `lastModified`; per-key rejects are only logged and the message still acks Ok (`:860-941`) | Admin |
| `bolus_prepare` (`:112`) | `guid` (a QuickWizard entry id) | yes | computes the dose on the master's own state, caps it, parks it, returns `BolusPreview` (`:686-712`) | MealAssistant |
| `bolus_commit` (`:123`) | `bolusId`, `asAdvisor=false`, `correctionU=0.0` | yes (60 s validity if pump-direct, else 8 s) | delivers the parked entry for this client and id once; also commits scene and batch previews (`:719-776`) | MealAssistant (checked again) |
| `wizard_prepare` (`:137`) | `bg`, `carbs`, `percentage`, `directCorrection`, `carbTime`, `useBg`, `useCob`, `useIob`, `useTt`, `useTrend`, `alarm`, `notes`, `eCarbsGrams=0`, `eCarbsDelayMinutes=0`, `eCarbsDurationHours=0`, `profileName?` | yes | master recomputes on its own profile/COB/IOB, caps, parks, returns `BolusPreview` with `wizardDetail` (`:784-816`) | MealAssistant |
| `batch_prepare` (`:165`) | `actions: List<BatchActionDto>` | yes | builds merged confirmation lines, caps delivery, parks, returns `BolusPreview` (`:823-848`) | highest of its actions |
| `dismiss_alarm` (`:176`) | none | no | clears the master's bolus-failed alarm (`:561-566`) | MealAssistant |
| `stop_bolus` (`:185`) | none | no | `commandQueue.cancelAllBoluses` (`:573-578`) | MealAssistant |
| `eat_reminder` (`:194`) | `action` = `"STOP"` or `"EXTEND"` | yes | stops or extends the eat timer; any other name gives `ExecutionFailed` (`:584-600`) | MealAssistant |

Which commands are fire-and-forget: `hello`, `dismiss_alarm`, `stop_bolus` use `publish` (`wantsAck=false`, validity 5 min, `CC/ClientControlPublisher.kt:75,109`); everything else goes through the round-trip with `wantsAck=true` (`CC/ClientControlRoundTrip.kt:386-389`). The dispatcher commands and `ClientControlSendResult` are AAPS-internal (`core/interfaces/src/commonMain/kotlin/app/aaps/core/interfaces/clientcontrol/ClientControlActionDispatcher.kt`).

### 5.1 Bolus flow (client view)

1. The client sends `bolus_prepare` (QuickWizard guid), `wizard_prepare` (raw inputs), or `batch_prepare` (fixed insulin and/or carbs). The envelope has `wantsAck=true`, `validUntil = now + 8000 ms` (`CC/ClientControlRoundTrip.kt:109,386-389`).
2. Master gates on prepare (`implementation/src/commonMain/kotlin/app/aaps/implementation/bolus/MasterActionExecutorImpl.kt`): app initialised (`:276,348`), running mode allows a bolus (`:277,349`), BG present, profile present, pump initialised (`:282-287,367`), carbs and bolus constraints (`:296-306,371-396`). For batches the running-mode and pump checks apply only when insulin is actually delivered; carbs-only, record-only and temp-target-only batches are always allowed (`:476-481`). A quick-wizard preset that exceeds a constraint is refused; the manual wizard caps the dose and shows a warning (`:384-396`).
3. Master replies `Executing/Pending`, then `Done/Ok` whose `payload` is the `BolusPreview` JSON (5.2). The dose is computed and capped on the master; for the wizard types the client does not send a dose. Fixed-insulin batch entries are capped by the master too (record-only entries are not).
4. The client shows the master's lines for the user to confirm. Nobody has to confirm on the master. The parked entry lives 10 minutes (`MasterActionExecutorImpl.kt:174`) and belongs to this client (another client's commit gets NoPending).
5. The client sends `bolus_commit{bolusId}` (echo of `BolusPreview.bolusId`; `asAdvisor` when the user picked the "correct now, eat later" branch; `correctionU`). `validUntil` is 8 s, or 60 s for pump-direct commits (temp basal / extended bolus) (`CC/ClientControlRoundTrip.kt:109,116,386-388`).
6. Master delivers. `Done/Ok` means the bolus was accepted into the pump command queue, not delivered. Replaying a commit gives `Failed/NoPendingBolus` (no double dose) (`CC/ClientControlReceiver.kt:768`). Other results: `NotAllowedForRole`, `Cancelled`, `ExecutionFailed` (`:767-776`).
7. Progress: while this client's bolus delivers, the master mirrors state to `aaps_clientcontrol_progress_<clientId>` (phases Active / Complete / Cleared) (`CC/ClientControlReceiver.kt:170-216`).
8. If the pump later fails, the master writes a late ack with `phase=Delivery`, `status=Failed`, `reason` = `ExecutionFailed` or `Cancelled`, `payload` = pump error text (`:1007-1011`). The client turns it into an alarm.
9. `stop_bolus` is fire-and-forget and only ever delivers less.

Client timeouts: wait = `validUntil + 2000 ms`, then one REST poll of the ack doc, then `Unconfirmed/NoReply` (`CC/ClientControlRoundTrip.kt:117,425-428,468-479`); a transition to "master unreachable" while waiting ends it as `Unconfirmed/NotReachable` (`:416-421`); one command in flight at a time (`:305`); progress watchdog 30 s without a frame (`:124`).

### 5.2 `BolusPreview` (ack payload of every prepare)

`MODEL/BolusPreview.kt:19-64`: `bolusId` (Long, timestamp-derived id), `lines: List<{role, text}>` (text already localised in the master's locale; `role` is a `ConfirmationRole` name, unknown falls back to NORMAL, `CC/ClientControlRoundTrip.kt:451-452`), `advisorApplies`, `advisorLines`, `wizardDetail?` (`WizardDetailDto`: `totalInsulin`, `unclampedInsulin`, `carbs`, `insulinFromBG`, `insulinFromTrend`, `insulinFromCOB`, `insulinFromCarbs`, `insulinFromBolusIOB`, `insulinFromBasalIOB`, `includeBolusIOB`, `includeBasalIOB`, `percentageCorrection`, `cob`, `tempTargetLabel`, `ic`, `sens`, eCarbs fields, `carbTimeMinutes`, `alarm`, `maxBolus`, `bolusStep`). The machine-readable insulin total exists only in `wizardDetail.totalInsulin`; `scene_prepare` and `batch_prepare` previews have lines only [unclear whether a batch preview exposes the final capped number other than in the text].

### 5.3 `BatchActionDto` and the actions `batch_prepare` supports

Wire DTO `MODEL/ClientControlMessage.kt:218-267` (flat, every field defaulted; the master validates per `type`). Master mapping `CC/BatchActionMapping.kt:93-142` (an unknown type or an unparseable required field drops the action; an empty batch gives `NoAction`).

| `type` (`:270-298`) | Fields used | Notes |
|---|---|---|
| `bolus` | `insulin`, `carbs`, `carbsTimeOffsetMinutes`, `carbsDurationHours`, `recordOnly`, `notes`, `timestamp`, `iCfgJson`, `eCarbsGrams`, `eCarbsDelayMinutes`, `eCarbsDurationHours`, `quickWizardGuid`, `alarm` | at most one per batch. Fixed amounts, capped; `recordOnly` logs without a pump command and is not capped. This is how a client sends carbs. |
| `temp_target` | `reason` (required; `TT.Reason.text`: `Custom`, `Hypo`, `Activity`, `Eating Soon`, `Automation`, `Wear`), `lowMgdl`, `highMgdl`, `durationMinutes`, `startOffsetMinutes`, `notes` | at most one; its start is bounded against the master clock |
| `profile_switch` | `percentage`, `timeShiftHours`, `durationMinutes` (0 = until next switch), `profileName?` (null = active profile), `notes`, `iCfgJson?`, `timestamp` | at most one |
| `running_mode` | `runningMode` = `RM.Mode` name, `durationMinutes` | at most one. `RM.Mode` starts `OPEN_LOOP`, `CLOSED_LOOP`, `CLOSED_LOOP_LGS`, `DISABLED_LOOP`, `SUPER_BOLUS`, `DISCONNECTED_PUMP`, `SUSPENDED_BY_PUMP`, `SUSPENDED_BY_USER`, `SUSPENDED_BY_DST` (`core/data/.../model/RM.kt:43-57`, list may continue). Temporary modes need a positive duration (`MasterActionExecutorImpl.kt:531`). This is the loop-mode switch. |
| `temp_basal` | `rate`, `isPercent`, `durationMinutes` | |
| `extended_bolus` | `insulin`, `durationMinutes` | |
| `cancel_temp_basal`, `cancel_extended_bolus` | none | |
| `insulin_activate` | `iCfgJson` | |
| `therapy_event` | `teType` (`TE.Type` name), `timestamp`, `glucoseMgdl`, `meterType`, `durationMinutes`, `notes`, `location`, `arrow`, `source` | careportal event; stored by the master with source NSClient |
| `therapy_event_edit` | `teType`, `timestamp`, `notes`, `location`, `arrow` | |
| `remove` | `recordKind`, `nsIds`, `localOnlyCount` | |
| `remove_start_events` | none | |
| `calibration` | `glucoseMgdl` | |

Roles: only `bolus` is MealAssistant; every other action needs Caregiver (`RemoteCaller.kt:18-26`). Commit order for a batch: raising temp target, bolus/carbs, lowering temp target if the bolus passed, then profile switch / running mode / insulin activate (`core/interfaces/src/commonMain/kotlin/app/aaps/core/interfaces/bolus/MasterActionExecutor.kt:62-72`).

## 6. Acks and failures

### 6.1 `AckEnvelope` (master to client)

`MODEL/AckEnvelope.kt:28-37`: `clientId`, `commandCounter` (echo of the command's `counter`, the correlation id), `phase` (`Executing` | `Done` | `Delivery`), `status` (`Pending` | `Ok` | `Failed` | `Expired`), `reason?` (a `FailureReason` name), `payload?` (string: `BolusPreview` JSON, `PongPayload` JSON, or error text), `timestamp` (master clock millis), `signature`.

Signature: HMAC-SHA256 hex with the same shared secret over `"$clientId|$commandCounter|$phase|$status|${reason ?: ""}|${payload ?: ""}|$timestamp"` (`MODEL/AckEnvelope.kt:47-48`; null and empty collide, by design). Enum names are the wire strings (`@SerialName`). Doc `aaps_clientcontrol_ack_<clientId>`, field `ack`. Only the newest ack is in the doc (the Executing ack is overwritten by Done). The client reads it from the websocket push.

Client checks (`CC/ClientControlRoundTrip.kt:170-210`): `clientId` matches, signature valid with the current secret or the pre-exchange one (`:485-491`), then filter by `commandCounter` equal to its outstanding command. No timestamp skew check on acks or progress was found on the client side [unclear: `ProgressEnvelope.kt:19-20` says progress is skew-checked, but `onProgressDoc` only drops `timestamp <= lastProgressTs`, `CC/ClientControlRoundTrip.kt:230`]. A `Done/Ok` with a payload is treated as a prepare result (payload presence disambiguates, `:437-441`).

### 6.2 `ProgressEnvelope` (master to client)

`MODEL/ProgressEnvelope.kt:23-33`: `clientId`, `phase` (`Active` | `Complete` | `Cleared`), `insulin`, `percent`, `status` (text in the master's locale), `delivered`, `stopDeliveryEnabled`, `timestamp`, `signature`. Canonical string `"$clientId|$phase|$insulin|$percent|$status|$delivered|$stopDeliveryEnabled|$timestamp"`, HMAC-SHA256 hex with the shared secret (`:36-37`). Doc field `progress`. The doubles are rendered by Kotlin's `Double.toString()` in that string (for example `1.0`); a client in another language would have to reproduce that to verify [unclear in detail].

### 6.3 `FailureReason` codes (the ack `reason` string)

`core/interfaces/src/commonMain/kotlin/app/aaps/core/interfaces/clientcontrol/ActionProgress.kt:55-81`; texts in `core/ui/src/commonMain/kotlin/app/aaps/core/ui/clientcontrol/FailureReasonText.kt` (not read in detail).

| Group | Reasons |
|---|---|
| client side only | `NotPaired`, `NotReachable`, `NoReply`, `Busy`, `SendFailed` |
| from the master | `Expired`, `NoActiveProfile`, `SceneNotFound`, `SceneDisabled`, `PartialFailure`, `ExecutionFailed`, `Cancelled` (queued pump command dropped on purpose, not an error), `ControlDisabled`, `NotAllowedForRole`, `OtherToken`, `NoAction`, `NoPendingBolus`, `BolusComputeFailed` (payload = the master's detail text, for example no BG) |
| catch-all | `Internal`, `Unknown` (any unknown name) |

An expired command gets `Done/Expired` with reason text `"expired before master applied it"` (`CC/ClientControlReceiver.kt:359`). Unknown `reason` names map to `Unknown` on the client (`CC/ClientControlRoundTrip.kt:454-455`).

## 7. Preconditions on the main phone

- The switch: `BooleanKey.HardenedMode`, stored name `ns_allow_client_control`, default false, with a computed default equal to simple mode (so on in simple mode) (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/BooleanKey.kt:257-269`; `implementation/src/commonMain/kotlin/app/aaps/implementation/sharedPreferences/PreferencesImpl.kt:531`). Its row is hidden unless the WebSocket preference `ns_use_ws` is on (`dependency = NsClient3UseWs`, `BooleanKey.kt:263`). The UI toggle is `AuthorizedClientsViewModel.setClientControlEnabled` (`CC/compose/AuthorizedClientsViewModel.kt:90`). `storeClientControlSwitchIfUnset` freezes the in-use value at the first pairing (`CC/ClientControlSwitch.kt:14-16`; `CC/ClientControlReceiver.kt:477`).
- Gate in code: `Preferences.hardenedMode = get(HardenedMode) && (!nsclientMode || clientId not empty)` (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/interfaces/Preferences.kt:85-86`). When false, the receiver refuses every message except hello and ping with `ControlDisabled` (`CC/ClientControlReceiver.kt:373-379`).
- The master must not be an AAPSClient build: websocket dispatch to the receiver is `!config.AAPSCLIENT` (`NSC/ws/NsFrameHandler.kt:197`), and the client-side handlers are `config.AAPSCLIENT` (`:156-189`).
- The NSClient v3 sync plugin must be enabled with URL and token and the websocket connected: the receiver needs `nsClientV3Plugin().nsAndroidClient` (`CC/ClientControlReceiver.kt:264`); client control "rides the WebSocket" (`BooleanKey.kt:254`; `CC/ClientControlReceiver.kt:78-80`).
- Per-command gates: `config.appInitialized`, running mode allows boluses, BG available, profile active, pump initialised (see 5.1). Objectives: no objectives check was found in the receiver or the executor [unclear: the constraints layer was not traced; bolus and carbs constraints do apply and objectives can feed them].
- Creating client tokens needs the master's own Nightscout token to be an admin token (`CC/ClientTokens.kt:158`).
- Hardened mode forces these keys to their defaults and hides them (`defaultedByHardenedMode = true`): `BgSourceUploadToNs` (on), `NsClientUploadData` (on), `NsClientAcceptCgmData` = `ns_receive_cgm` (off), `NsClientAcceptProfileStore`, `NsClientAcceptTempTarget`, `NsClientAcceptProfileSwitch`, `NsClientAcceptInsulin`, `NsClientAcceptCarbs`, `NsClientAcceptTherapyEvent`, `NsClientAcceptRunningMode`, `NsClientAcceptTbrEb` (all off), and `NsClient3UseWs` (on) (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/BooleanKey.kt:87,229-238,255`; rule at `PreferencesImpl.kt:184`). Effect: the master takes treatments, temp targets, profile and running-mode changes only from paired clients, not directly from Nightscout (`core/ui/src/androidMain/res/values/strings.xml:449`, `hardened_mode_info`). So carbs and temp targets for the main phone must go through signed commands, not plain Nightscout treatments.

## 8. What Phantom takes from it

The facts of the protocol, and nothing else. AndroidAPS is licensed under the GNU Affero General Public License,
version 3; Phantom copies none of its code. Phantom's client control (`packages/clientcontrol`) is written fresh
from the description in [../aaps-client-control.md](../aaps-client-control.md), on Node's own `crypto` module.

Nightscout calls a client needs: `PUT /api/v3/settings/<id>`, `GET /api/v3/settings/<id>`, `GET /api/v3/settings?limit=` (offers), `GET /api/v3/status` (permissions), `GET /api/v2/authorization/request/<token>` (JWT), `GET /api/v3/entries` (BG), and the `/storage` websocket (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/networking/NightscoutApi.kt`).

## 9. Glucose from Nightscout under hardened mode

The BG source plugin `NSClientSourcePlugin` (`plugins/source/src/commonMain/kotlin/app/aaps/plugins/source/NSClientSourcePlugin.kt:23-49`, `PluginType.BGSOURCE`, bound as `NSClientSource`) is the "Nightscout" BG source. `nsClientSource.isEnabled()` is true when that plugin is the selected BG source.

Acceptance condition (`NSC/NsIncomingDataProcessor.kt:116-117`):

`fun acceptsGlucose(doFullSync: Boolean): Boolean = nsClientSource.isEnabled() || preferences.get(BooleanKey.NsClientAcceptCgmData) || doFullSync`

`processSgvs` returns early only if that is false (`NSC/NsIncomingDataProcessor.kt:134`). The first term does not depend on `ns_receive_cgm`, so SGV entries ARE stored when the BG source is Nightscout, even though hardened mode makes `ns_receive_cgm` read as false (`PreferencesImpl.kt:184`). The hardened-mode help text says the same: "If it gets its BG from Nightscout, it still takes BG from there" (`core/ui/src/androidMain/res/values/strings.xml:449`). Deletes of entries follow the same rule (`NSC/ws/NsFrameHandler.kt:218`). Calibration entries differ: `processCalibrations` returns early unless `config.AAPSCLIENT || ns_receive_cgm || doFullSync` (`NSC/NsIncomingDataProcessor.kt:177`), so on a hardened APS phone with the Nightscout BG source they are not taken (my reading of that line).

The REST loader `LoadBgRunner` uses the same test: `if (!nsClientSource.isEnabled() && !preferences.get(BooleanKey.NsClientAcceptCgmData) && !nsClientV3Plugin.doingFullSync) return Skipped` (`NSC/workers/LoadBgRunner.kt:39-40`).

How entries arrive:

| Path | Detail |
|---|---|
| websocket push | `create` / `update` on collection `entries` -> `toNSSgvV3()` -> `processSgvs` (`NSC/ws/NsFrameHandler.kt:122-126`) |
| REST first load | `GET /api/v3/entries?sort=date&date$gt=<from>&limit=500`, paged (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/networking/NightscoutApi.kt:115-121`; `NSC/workers/LoadBgRunner.kt:63`) |
| REST later loads | `GET /api/v3/entries/history/<srvModified cursor>?limit=500` (`NightscoutApi.kt:123-127`; `LoadBgRunner.kt:65`) |
| lookback and page | at most 100 days (`NSC/NSClientV3Plugin.kt:241`, `LoadBgRunner.kt:48-49`); `RECORDS_TO_LOAD = 500` (`NSClientV3Plugin.kt:194`) |
| timer | first tick after 2 min, then every 5 min, or every 1 min if the newest stored BG is older than about 5 min and Nightscout is the BG source (`NSClientV3Plugin.kt:386-405`). An extra one-shot is scheduled at the newest entry's srvModified + 5 min 10 s, or in 1 min if that is past (`:488-512`). A tick starts a load round only when the websocket is off or down (`needsPolling`, `:401,430-431`); with the websocket up, pushes carry the entries. A catch-up load runs after each (re)connect (`NSC/ws/NsConnectHandler.kt:68-70`). |

Checks an entry must pass:
- Decoded as `RemoteEntry`, kept only if `type == "sgv"` and `sgv` is non-null (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/mapper/SvgMapper.kt:15-20`).
- `date` is required for conversion to a stored reading (`NSC/extensions/GlucoseValueExtension.kt:14`).
- Timestamp window: `1 <= timestamp < now + 1 minute`; a reading more than 1 min in the future, or non-positive, is dropped (`NSC/NsIncomingDataProcessor.kt:148-155`). No per-entry lower age bound beyond the 100-day lookback.
- Fields used: `date` (ms epoch), `sgv`, `direction` (trend arrow), `noise`, `filtered` (raw), `device` (xDrip sensor detection), `identifier`, `isValid`, `utcOffset` (minutes), `srvModified`, `units` (`SvgMapper.kt:22-38`, `GlucoseValueExtension.kt:12-25`). `isValid` defaults to true when absent. Minimum shape for a simulated patient: `{"type":"sgv","sgv":<mg/dL>,"date":<ms>,"direction":"Flat","device":"...","utcOffset":<min>}`. The stored value is `sgv` as given, with no unit conversion seen in `toGV()` [unclear whether an mmol `units` entry would be converted elsewhere].
- Duplicate handling goes through `StoreDataForDb`, not read [unclear].

## Not established

- The internal JSON schema of the `aaps` / `aaps-state` running-configuration docs (QuickWizard entries and their `guid`, scene ids, the client roster). A client needing a `guid` for `bolus_prepare`, or scene ids, would have to read and verify these docs; `wizard_prepare` and `batch_prepare` need neither.
- Whether a batch preview carries a machine-readable final insulin amount (only `lines` text; `wizardDetail` exists for wizard types).
- Whether any client-side timestamp skew check exists for acks, progress and key-exchange docs (none found in `ClientControlRoundTrip.kt` or `ClientPairingRepository.kt`).
- The exact byte encodings in the cryptography-kotlin library: DER private key, and the raw ECDH shared secret (presumed to be the standard 32-byte x-coordinate).
- Kotlin formatting of doubles in the progress canonical string (`insulin`, `delivered`).
- Whether objectives or other constraint plugins can block a prepared bolus on the master (constraints are applied; the objectives layer was not traced).
- How duplicate or already-stored BG entries are handled in `StoreDataForDb`, and whether `units: mmol` entries are converted before storing.
- The full `RM.Mode` list beyond the lines read, and the full `TE.Type`, `TE.Location`, `TE.Arrow`, `Sources` names for therapy events.
- The text of `FailureReasonText.kt` (not read).
- Behaviour against anything other than a Nightscout server with API v3, `api:settings:*` permissions and the v2 authorization-subjects API.
