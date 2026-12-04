# AAPS 4.0.1: local links for a "simulated patient" app

Read-only source research in the AndroidAPS 4.0.1 source (`Versions.appVersion = "4.0.1"`,
`buildSrc/src/main/kotlin/Versions.kt:8`). All paths below are relative to that checkout. Nothing was built, run or
changed. Where a statement rests on Android platform behaviour and not on AAPS source it is marked **[platform]**;
where the source was not read far enough to be sure it is marked **[unclear]**.

The AAPS application id for the normal build is `info.nightscout.androidaps` (`app/build.gradle.kts:83`; other
flavors: `info.nightscout.aapspumpcontrol` :91, `info.nightscout.aapsclient` :99, `...aapsclient2` :107,
`...aapsclient3` :115). No `applicationIdSuffix` is set anywhere in `app/build.gradle.kts`.

## Things that differ from older AAPS versions (read first)

- **There is no NSClient v1.** Only `plugins/sync/.../nsclientV3` and `core/nssdk` exist (REST API v3 plus
  socket.io). The key `nsclientinternal_api_secret` still exists (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/StringKey.kt:209`)
  but the client authenticates with an access token only.
- **There is no "Libre 2 patched" receiver** (`com.librelink.app.ThirdPartyIntegration.GLUCOSE_READING` appears
  nowhere in the checkout).
- The old "Data broadcaster" is now `TizenPlugin`, shown as "External Companion Apps"
  (`plugins/sync/src/androidMain/res/values/strings.xml:159-160`). It still sends `info.nightscout.androidaps.status`.
- The SMS communicator lives in `plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/smsCommunicator/`.
- New: a signed "client control" channel over the Nightscout `settings` collection
  (`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/clientcontrol/`).
- New: **simple mode** (`simple_mode`, default **true**, `core/keys/src/commonMain/kotlin/app/aaps/core/keys/BooleanKey.kt:33`)
  switches **hardened mode** on, and hardened mode forces every Nightscout "accept from NS" switch off (details in Q3 and Q6).

---

## 1. BG sources

### 1.1 One receiver takes them all

`app/src/main/AndroidManifest.xml:105-141` declares
`<receiver android:name="app.aaps.receivers.DataReceiver" android:enabled="true" android:exported="true">` with **no
`android:permission`**. Its manifest filter lists these actions:

| Action | Manifest line | Handler |
|---|---|---|
| `com.eveningoutpost.dexdrip.BgEstimate` | :111 | xDrip+ |
| `com.eveningoutpost.dexdrip.NS_EMULATOR` | :113 | MM640g |
| `it.ct.glicemia.ACTION_GLUCOSE_MEASURED` | :115 | Glimp |
| `com.dexcom.cgm.EXTERNAL_BROADCAST`, `com.dexcom.g7.EXTERNAL_BROADCAST` | :117-118 | Dexcom (BYODA) |
| `com.china.poctech.data` | :120 | Poctech |
| `com.fanqies.tomatofn.BgEstimate` | :122 | Tomato |
| `com.microtechmd.cgms.aidex.action.BgEstimate` | :124 | Aidex |
| `info.nightscout.androidaps.action.OTTAI_APP`, `info.nightscout.androidaps.action.SYAI_TAG_APP` | :126-128 | Syai / Ottai |
| `cn.diyaps.sharing.OT_APP`, `cn.diyaps.sharing.SI_APP`, `com.diyaps.sharing.SIBIO_APP`, `cn.diyaps.sharing.SINO_APP` | :130-136 | Ottai CN / Sibionic / Sinocare |
| `info.nightscout.androidaps.action.Teljane_APP` | :139 | Instara |

AAPS *holds* `com.eveningoutpost.dexdrip.permissions.RECEIVE_BG_ESTIMATE` (`app/src/main/AndroidManifest.xml:30`,
a `<uses-permission>`), but the receiver does not *require* any permission from the sender, and the code never checks
the sender's package. Any app on the phone can send these.

The receiver is manifest-registered, so on Android 8+ the sender must use an **explicit** broadcast
(`intent.setPackage("info.nightscout.androidaps")`) **[platform]**.

`app/src/main/kotlin/app/aaps/receivers/DataReceiver.kt`: returns at once if the intent has no extras (:56); routes by
action (:59-157); the xDrip bundle goes straight to a queue (`Intents.ACTION_NEW_BG_ESTIMATE ->
dataInbox.putAndEnqueue(XdripInbox, bundle)`, :59-60). Bursts are coalesced and the work request is expedited
(`core/utils/src/androidMain/kotlin/app/aaps/core/utils/receivers/Inbox.kt:44-124`, `:137-141`).

Every plugin's worker returns without storing if **its plugin is not the enabled BG source** (xDrip:
`plugins/source/src/androidMain/kotlin/app/aaps/plugins/source/XdripSourcePlugin.kt:128-130`).

### 1.2 xDrip+ (the easiest to imitate)

Constants: `core/interfaces/src/commonMain/kotlin/app/aaps/core/interfaces/receivers/Intents.kt`.

- Action: `com.eveningoutpost.dexdrip.BgEstimate` (:26)
- Extras read by `XdripSourcePlugin.kt:159-166`:

| Extra key | Type | Meaning | Intents.kt |
|---|---|---|---|
| `com.eveningoutpost.dexdrip.Extras.Time` | long | reading time, epoch ms. **This is the stored timestamp** | :32 |
| `com.eveningoutpost.dexdrip.Extras.BgEstimate` | double | glucose in **mg/dL** (rounded on store) | :27 |
| `com.eveningoutpost.dexdrip.Extras.BgSlopeName` | string | trend name | :29 |
| `com.eveningoutpost.dexdrip.Extras.Raw` | double | raw value (optional) | :33 |
| `com.eveningoutpost.dexdrip.Extras.SourceInfo` | string | sensor name, decides the sensor type | :34 |
| `com.eveningoutpost.dexdrip.Extras.SensorBattery` | int | optional (`XdripSourcePlugin.kt:194`) | :30 |
| `com.eveningoutpost.dexdrip.Extras.SensorStartedAt` | long | optional; used only if `dexcom_lognssensorchange` is on, rejected if in the future or more than a month off (`XdripSourcePlugin.kt:110-119`) | :31 |

`com.eveningoutpost.dexdrip.Extras.BgSlope` (:28) is defined but not read.

- Trend names (`core/data/src/commonMain/kotlin/app/aaps/core/data/model/TrendArrow.kt:18-34`): `NONE`, `TripleUp`,
  `DoubleUp`, `SingleUp`, `FortyFiveUp`, `Flat`, `FortyFiveDown`, `SingleDown`, `DoubleDown`, `TripleDown`. Exact match,
  anything else becomes NONE.
- Sensor name (`core/data/src/commonMain/kotlin/app/aaps/core/data/model/SourceSensor.kt:15-66`, `:90-95`): the text
  before `"::"` is matched case-insensitively against each sensor's text and aliases; no match gives `UNKNOWN`. Useful
  values: `"G6 Native"` or `"AAPS-DexcomG6"` give DEXCOM_G6, `"Libre2 Native"` gives LIBRE_2.
- **Why the sensor name matters**
  (`core/data/src/commonMain/kotlin/app/aaps/core/data/model/SourceSensorExtensions.kt:17-27`, `:29-39`):
  DEXCOM_G6 / G7 / LIBRE_2 / LIBRE_3 / SYAI_TAG / RANDOM count as "advanced filtering" sensors, which "SMB always"
  needs (`plugins/constraints/src/commonMain/kotlin/app/aaps/plugins/constraints/safety/SafetyPlugin.kt:98-99`).
  `UNKNOWN` (what an absent `SourceInfo` gives) is on the **flat-BG-check** list: an identical value for 45 minutes
  is flagged FLAT.
- Store rule (`XdripSourcePlugin.kt:188-193`): stored only if `timestamp > 0 && value > 0.0`, through
  `persistenceLayer.insertCgmSourceData(Sources.Xdrip, ...)`. No minimum, maximum, spacing or sender check in the worker.
- Dedup (`database/impl/src/commonMain/kotlin/app/aaps/database/transactions/CgmSourceTransaction.kt:18-44`): keyed
  on timestamp + sensor. New key inserts, same key with different content updates, identical is ignored.
- Calculations only read rows with `isValid = 1 AND value >= 39`
  (`database/impl/src/commonMain/kotlin/app/aaps/database/daos/GlucoseValueDao.kt:35,38`).

Minimal sender:

```kotlin
sendBroadcast(Intent("com.eveningoutpost.dexdrip.BgEstimate").apply {
    setPackage("info.nightscout.androidaps")
    putExtra("com.eveningoutpost.dexdrip.Extras.Time", System.currentTimeMillis())
    putExtra("com.eveningoutpost.dexdrip.Extras.BgEstimate", 123.0)           // mg/dL
    putExtra("com.eveningoutpost.dexdrip.Extras.BgSlopeName", "Flat")
    putExtra("com.eveningoutpost.dexdrip.Extras.SourceInfo", "G6 Native")
})
```

### 1.3 The other sources

| Plugin | How data arrives | Extras / format | Notes |
|---|---|---|---|
| `GlimpPlugin.kt:91-103` | broadcast | `mySGV` (double), `myTrend` (string), `myTimestamp` (long) (`DataReceiver.kt:70-78`) | sensor LIBRE_1, no zero check |
| `MM640gPlugin.kt:95-121` | broadcast `com.eveningoutpost.dexdrip.NS_EMULATOR` | strings `collection` (= `"entries"`) and `data` = JSON array of `{type:"sgv", date:<ms>, sgv:<mg/dL>, direction:<name>}` (`DataReceiver.kt:89-96`) | sensor MM_600_SERIES; also easy to imitate |
| `PoctechPlugin.kt:96-115` | broadcast | string `data` = JSON array `{date, current, direction, units?}`, mmol/L converted | POCTECH_NATIVE |
| `TomatoPlugin.kt:90-101` | broadcast | `com.fanqies.tomatofn.Extras.BgEstimate` (double), `com.fanqies.tomatofn.Extras.Time` (long) (`DataReceiver.kt:80-87`) | LIBRE_1, trend NONE |
| `SyaiPlugin.kt:91-117`, `PatchedSiAppPlugin.kt:91-117`, `PatchedSinoAppPlugin.kt:91-117` | broadcast | `collection` / `data`, same entries JSON as MM640g | SYAI_TAG / SIBIONIC_UNKNOWN / SINOCARE |
| `AidexPlugin.kt:111-153` | broadcast | `com.microtechmd.cgms.aidex.Time`, `.BgType` (default `"mg/dl"`), `.BgValue`, `.BgSlopeName` | |
| `instara/InstaraPlugin.kt:218-302` | broadcast | `data` JSON (`date`, `sgvId`, `sensorStartTime`, `raw`) | not read in full **[unclear]** |
| `DexcomPlugin.kt:178-239` | broadcast | bundle `glucoseValues` holding sub-bundles `"0"`, `"1"`, ... with `timestamp` (**seconds**), `glucoseValue` (int), `trendArrow`; plus `sensorType` (`"G6"`/`"G7"`), `meters`, `sensorInsertionTime` | asks for `com.dexcom.cgm.EXTERNAL_PERMISSION` in its UI (:92-100, :257-263); G6 values older than 20 h ignored; default BG source on a non-client build (:86-90) |
| `IntelligoPlugin.kt:79,116,173`, `GlunovoPlugin.kt:79,117,177` | AAPS polls a content provider | `alexpr.co.uk.infinivocgm.intelligo.cgm_db.CgmExternalProvider`, `alexpr.co.uk.infinivocgm.cgm_db.CgmExternalProvider/` | Intelligo drops `timestamp > now` (:132) |
| `NotificationReaderPlugin` + `notificationreader/NotificationCollectorService` | notification listener | service exported with `BIND_NOTIFICATION_LISTENER_SERVICE` (`plugins/source/src/androidMain/AndroidManifest.xml:12-19`) | not read in detail **[unclear]** |
| `plugins/source/src/commonMain/kotlin/app/aaps/plugins/source/NSClientSourcePlugin.kt:28-49` | no receiver; fed by the Nightscout client | see Q3 | forced on for AAPSClient builds (:46) |
| `RandomBgPlugin.kt` | none (generates) | sine 70 to 190 mg/dL, period 120 min (:98-103, :151) | **engineering only**, see below |

`RandomBgPlugin.kt:81-83` is forced disabled unless
`isRunningTest() || virtualPump.isEnabled() && config.isEngineeringMode() || config.isEnabled(ExternalOptions.UNFINISHED_MODE)`.
Interval key `randombg_interval_min` (default 5, 1 to 15,
`core/keys/src/commonMain/kotlin/app/aaps/core/keys/IntKey.kt:433`); with `randombg_randomize` on it also inserts random
carbs (:179-189). It is the only source gated on virtual pump or engineering mode.

BG-source preference keys (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/BooleanKey.kt`): `dexcomg5_nsupload`
(:87, default true), `dexcom_lognssensorchange` (:88, default true), `randombg_randomize` (:89, default true).

### 1.4 Filtering and rejection that applies after storage

`plugins/constraints/src/androidMain/kotlin/app/aaps/plugins/constraints/bgQualityCheck/BgQualityCheckPlugin.kt`:

- **Doubled readings** (:103-114): if two of the newest readings are 20 seconds apart or less, the state is DOUBLED.
  Max IOB is then limited to 0 (:88-92) and low-glucose-suspend is forced (:97-101).
- **Flat** (:115-117, :132-153, :165-166): for sensors on the flat-check list, values within 2.0 mg/dL for 45 minutes.
- Five-minute data versus "recalculated" (:118-123). Readings must sit within 30 s of a 5-minute grid
  (`Constants.IRREGULAR_DATA_SEC = 30L`,
  `core/data/src/commonMain/kotlin/app/aaps/core/data/configuration/Constants.kt:46`;
  `plugins/main/src/commonMain/kotlin/app/aaps/plugins/main/iob/iobCobCalculator/data/AutosensDataStoreObject.kt:331-356`),
  otherwise the buckets are interpolated (:361-369).

---

## 2. What AAPS broadcasts or serves locally

### 2a. xDrip sync plugin ("xDrip+", "Send data to xDrip+")

`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/xdrip/XdripPlugin.kt`. Enable key:
`ConfigBuilder_Enabled_SYNC_XdripPlugin` (see Q6). There are **no per-type switches**; the plugin being enabled is the
only gate, plus `xdrip_send_status` for the status line.

Delivery (`XdripPlugin.kt:403-413`): AAPS asks the package manager which packages have a receiver for the intent
(`safeQueryBroadcastReceivers`, `shared/impl/src/androidMain/kotlin/app/aaps/shared/impl/extensions/PackageManagerExtension.kt:11-17`),
then for each one calls `intent.setPackage(pkg); context.sendBroadcast(intent)` with a 100 ms sleep. So **any app with
a manifest receiver for the action gets it**, with no permission needed, provided AAPS can see that package.
AAPS's `<queries>` (`shared/impl/src/androidMain/AndroidManifest.xml:3-23`) lists package `com.eveningoutpost.dexdrip`
and the intents `android.intent.action.MAIN`, `info.nightscout.client.NEW_TREATMENT`,
`info.nightscout.client.NEW_DEVICESTATUS`, `info.nightscout.client.NEW_PROFILE`, `info.nightscout.client.NEW_SGV`,
`com.eveningoutpost.dexdrip.NewCalibration`. It does **not** list `info.nightscout.client.NEW_FOOD` or
`info.nightscout.androidaps.status`, so on Android 11+ the receiving app should also match one of the listed intents
(a launcher activity matches `MAIN`) to be visible **[platform]**.

| What | Action | Extra | Source lines |
|---|---|---|---|
| Entries (BG) | `info.nightscout.client.NEW_SGV` | `sgvs` (JSON array string) | :341-351 |
| **Treatments** | **`info.nightscout.client.NEW_FOOD`** | `treatments` (JSON array string) | :367-401 (action at :396) |
| Food | `info.nightscout.client.NEW_FOOD` | `foods` | :353-365 |
| Profile | `info.nightscout.client.NEW_PROFILE` | `profile` | :321-329 |
| Device status | `info.nightscout.client.NEW_DEVICESTATUS` | `devicestatus` | :331-339 |
| Status line | `com.eveningoutpost.dexdrip.ExternalStatusline` | `com.eveningoutpost.dexdrip.Extras.Statusline` | :193-208 |
| Calibration | `com.eveningoutpost.dexdrip.NewCalibration` | `glucose_number`, `units`, `timestamp` | :279-298 |

Surprise: treatments go out under the **food** action. `ACTION_NEW_TREATMENT`
(`info.nightscout.client.NEW_TREATMENT`) is defined at `Intents.kt:12` and used nowhere else in non-test code.

What is actually sent
(`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/xdrip/DataSyncSelectorXdripImpl.kt:86-118`, only when the
plugin is enabled, :72):

- Sent: glucose values (:95), boluses (:96), carbs (:97), extended boluses (:102), profile switches (:103), temp
  targets (:106), therapy events (:109).
- **Commented out as "not supported at the moment":** bolus calculator results (:99), **temporary basals (:101)**,
  effective profile switches (:105), foods (:108), **device statuses (:111)**, running modes / offline events (:113),
  profile store (:115).
- Records older than one day are skipped (:75-76); batches of 100 (:177-195). Trigger: any database change, after a
  10 s delay (`XdripPlugin.kt:152-157`, :246). Cursors are non-exportable keys such as `xdrip_bolus_last_synced_id`
  (`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/xdrip/keys/XdripLongKey.kt`).

So this channel gives boluses (with SMB flag), carbs, profile switches and temp targets, but **no temp basals, no
device status and no loop mode / pump suspend**.

JSON shapes (`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/xdrip/extensions/`):

- Bolus: `eventType` (`"Correction Bolus"` if SMB, else `"Meal Bolus"`), `insulin`, `created_at` (ISO), `date` (ms),
  `type`, `notes`, `isValid`, `isSMB`, optional `pumpId`, `pumpType`, `pumpSerial`, `_id`.
- Carbs: `eventType` (`"Carb Correction"` under 12 g, else `"Meal Bolus"`), `carbs`, `notes`, `created_at`, `isValid`,
  `date`, optional `duration`.
- Temp target: `eventType` `"Temporary Target"`, `duration` (minutes), `durationInMilliseconds`, `isValid`,
  `created_at`, `timestamp`, `enteredBy` `"AndroidAPS"`, and when a target is set `reason`, `targetBottom`,
  `targetTop`, `units`.
- Profile switch: `eventType` `"Profile Switch"`, `timeshift`, `percentage`, `duration`, `profile`,
  `originalProfileName`, `originalDuration`, `created_at`, `enteredBy`, `isValid`, `profileJson`.
- Glucose value: `device`, `mills`, `isValid`, `mgdl`, `direction`.

Status line (`XdripPlugin.kt:193-208`, text built at :249-277): sent only if `xdrip_send_status` (default false,
`BooleanKey.kt:277`). It is an **implicit** broadcast with no `setPackage` and no receiver permission, so only a
runtime-registered receiver gets it on Android 8+ **[platform]**. Text: loop disabled marker, short temp basal, IOB
(with bolus/basal split if `xdripstatus_detailediob`), BGI if `xdripstatus_showbgi`, COB. `RECEIVER_PERMISSION`
(`Intents.kt:20`) is defined but not used.

### 2b. "External Companion Apps" (TizenPlugin), action `info.nightscout.androidaps.status`

`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/tizen/TizenPlugin.kt`. Enable key:
`ConfigBuilder_Enabled_SYNC_TizenPlugin`. No other switches seen.

- Fires on loop GUI update (:93-94), after each autosens calculation (:95-96), and on non-SMB bolus progress (:97-102).
- Action `info.nightscout.androidaps.status` (`Intents.kt:46`; used at :131, :145) with `FLAG_INCLUDE_STOPPED_PACKAGES`.
- Delivery (:237-245): same "query receivers, then `setPackage` each" pattern, so a manifest receiver in another
  app works and no permission is required.

Extras:

| Group | Keys | Lines |
|---|---|---|
| BG | `glucoseMgdl` (double), `glucoseTimeStamp` (long), `units`, `slopeArrow`, `deltaMgdl`, `avgDeltaMgdl`, `high`, `low` | :151-163 |
| IOB / COB | `bolusIob`, `basalIob`, `iob`, `cob` (-1 if not available), `futureCarbs` | :165-176 |
| Loop | `phoneBattery`, `rigBattery`, `suggestedTimeStamp`, `suggested` (JSON string), `enactedTimeStamp`, `enacted` (JSON string) | :178-201 |
| Basal | `basalTimeStamp`, `baseBasal`, `profile`, `tempBasalStart`, `tempBasalDurationInMinutes`, `tempBasalAbsolute` (U/h) or `tempBasalPercent`, `tempBasalString` | :203-216 |
| Pump | `pumpTimeStamp`, `pumpBattery`, `pumpReservoir`, `pumpStatus` | :218-235 |
| Bolus progress | `progressPercent`, `progressStatus` | :118-123 |

This is a **state snapshot**, not a record list: it shows the running temp basal and the last suggested / enacted
result, but there is no list of boluses or carbs.

### 2c. Garmin local HTTP server

`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/garmin/GarminPlugin.kt`. Enable key:
`ConfigBuilder_Enabled_SYNC_GarminPlugin`.

- Started when `communication_http` is true (default false), on port `communication_http_port` (default 28891, range
  1001 to 65535) (:169-178).
- Bound to **127.0.0.1, IPv4 only** (`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/garmin/HttpServer.kt:158-167`);
  accepts `(GET|POST) <path> HTTP/1.1` (:199); answers `application/json` (:135).
- Auth (:282-296): the query parameter `key` must equal `garmin_aaps_key` **only when that stored key is not empty**
  (default `""`), otherwise 401 `{}` after one second. With the default empty key there is no authentication.

| Endpoint | Does | Lines |
|---|---|---|
| `/get` | returns `encodedGlucose` (delta-var base64), `remainingInsulin`, `remainingBasalInsulin`, `lowGlucoseMark`, `highGlucoseMark`, `glucoseUnit`, `temporaryBasalRate` (factor), `profile` (first letter), `connected`; accepts `wait`, `hr`, `hrStart`, `hrEnd`, `device`, `test` | :303-325 |
| `/carbs?carbs=N` | **enters N g of carbs now, no confirmation**, coerced to max carbs (`LoopHubImpl.kt:148-160`: `masterActionExecutor.deliverCarbs(..., source = Sources.Garmin)`); refused on AAPSClient | :398-410 |
| `/connect?disconnectMinutes=N` | N > 0 disconnects the pump for N minutes (`loop.handleRunningModeChange(DISCONNECTED_PUMP)`, `LoopHubImpl.kt:127-140`); otherwise reconnects (cancels the running mode and the temp basal, `LoopHubImpl.kt:118-123`); returns `{"connected":bool}` | :414-427 |
| `/sgv.json?count=&brief_mode=` | Nightscout-style array (`_id`, `device`, `date`, `sgv`, `delta`, `direction`, `noise`; first element also `units_hint`, `iob`, `tbr` (percent), `cob`) | :444-494 |

### 2d. Everything else

- **Wear OS**: `DataLayerListenerServiceMobile` is exported for the Google Wearable data layer
  (`plugins/sync/src/androidMain/AndroidManifest.xml:37-69`). It needs a paired watch through Play services; not a
  local-app channel **[platform]**.
- **Wear data broadcast** `app.aaps.aapsclient.weardata` (`Intents.kt:9`): sent only by AAPSClient builds
  (`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/wear/WearPlugin.kt:285-298`, throws on other builds) when
  `wear_broadcast_data` is on (`BooleanKey.kt:288`). The receiving `WearDataReceiver` requires
  `app.aaps.weardata.permission`, a **signature** permission (`plugins/sync/src/androidMain/AndroidManifest.xml:23-26`, :88-97).
  Not usable by a differently signed app.
- **Tidepool** and **Open Humans** upload to cloud hosts with hard-coded base URLs
  (`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/tidepool/comm/TidepoolUploader.kt:63-64`,
  `plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/di/OpenHumansMetroGraph.kt:97`). Their exported
  activities are OAuth redirects only (`plugins/sync/src/androidMain/AndroidManifest.xml:71-86`, :99-118).
- **Health Connect / Samsung Health**: no match anywhere in the checkout.
- **Content providers**: only two `<provider>` elements exist, both in `app/src/main/AndroidManifest.xml` (:180, :196);
  the first is the non-exported FileProvider (:180-188). AAPS exposes no data provider.

---

## 3. Nightscout client, as a fake server would see it

Only the **v3** client exists.

### Transport and auth

- REST with Ktor, base `<url>/api/` (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/networking/NightscoutApi.kt`).
- Every request carries `Date: <epoch ms>` and `Authorization: Bearer <jwt>`
  (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/networking/NsAuth.kt:45-66`). The JWT is empty at first. On a
  401 or 403 (:127) the client calls `GET <host>/api/v2/authorization/request/<accessToken>` (:76-103) and expects
  `{token, iat, exp}`, then retries once. **A fake server that never answers 401/403 never sees the token exchange.**
- The access token is `nsclient_token`, minimum length 17 in the UI validator (`StringKey.kt:224-231`).
- socket.io-client 2.1.2 (`gradle/libs.versions.toml:199`), namespaces `<url>/storage` and `<url>/alarm`
  (`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/ws/SocketNsConnection.kt:122,144,163`;
  `plugins/sync/src/jvmSharedMain/.../ws/SocketIoNsSocket.kt:24`). Websocket use is `ns_use_ws` (default true,
  `BooleanKey.kt:255`). A REST-only fake server works if `ns_use_ws` is false (polling path below).

### Can it talk to `http://127.0.0.1:<port>`?

- **Cleartext is allowed for exactly `localhost` and `127.0.0.1`**
  (`app/src/main/res/xml/network_security_config.xml:3-6`, wired in at `app/src/main/AndroidManifest.xml:41`).
- URL handling: `nsClientBaseUrl` strips only `https://` and a trailing slash
  (`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/NSClientV3Plugin.kt:133`), and `NsUrl` keeps an
  explicit `http://` scheme (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/networking/NsUrl.kt:21-25`). So a
  stored `http://127.0.0.1:port` reaches the HTTP client intact.
- **But the settings UI refuses it**: `NsClientUrl(key = "nsclientinternal_url", validator = StringValidator.httpsUrl())`
  (`StringKey.kt:202-208`), regex `^https://\S+$`
  (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/interfaces/StringValidator.kt:75-79`). Validators are applied in
  the Compose preference field (`core/ui/src/commonMain/.../preference/AdaptiveStringPreference.kt:51-62`). The
  settings **import** path does not call any validator (no reference to `validator` in
  `implementation/src/commonMain/kotlin/app/aaps/implementation/maintenance/PreferenceImportApplier.kt` or in
  `.../sharedPreferences/PreferencesImpl.kt`), so an imported `http://127.0.0.1:port` value should be accepted.
  **[unclear]** this was not run; whether some screen later rejects or rewrites the stored value is untested.
- **Connectivity gate**: the client is blocked when the phone has neither an allowed Wi-Fi nor mobile data, even for
  a localhost server (`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/ConnectivityGate.kt:95-102`,
  :122 on). Keys: `ns_cellular`, `ns_allow_roaming`, `ns_wifi`, `ns_wifi_ssids`, `ns_battery`, `ns_charging`
  (`BooleanKey.kt:241-249`).

### What the fake server must answer first

- `GET /api/v3/status` (`NightscoutApi.kt:98-99`): 2xx and `{ "result": { version, apiVersion, srvDate,
  storage{storage,version}, apiPermissions{devicestatus,entries,food,profile,settings,treatments} } }`
  (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/remotemodel/RemoteStatusResponse.kt:7-16`, :44-55). Each
  permission is a string of the letters `c r u d`; **uploads need `crud` on all six**
  (`localmodel/ApiPermissions.kt:12`; `NSClientV3Plugin.kt:548-549`; `workers/DataSyncRunner.kt:34-56`).
- `GET /api/v3/lastModified` (:101-102): `{ "result": { "collections": { devicestatus, entries, profile, treatments,
  foods, settings } } }` in ms (`remotemodel/LastModified.kt`).
- History reads take their cursor from the response header **`ETag: W/"<millis>"`**
  (`NightscoutApi.kt:85`; `networking/NsHttpResponse.kt:52-58`).
- v3 read responses are wrapped as `{ "result": ... }`. Create / update answers are
  `{identifier, isDeduplication, deduplicatedIdentifier, lastModified}`.

### Endpoints the client calls (`NightscoutApi.kt`)

`GET v3/entries?sort$desc=date&type=sgv` (:108-113), `GET v3/entries?sort=date&date$gt=<ms>&limit=N` (:115-121),
`GET v3/entries/history/<from>?limit=N` (:123-127), `POST v3/entries` (:129-132), `PATCH v3/entries/<id>` (:134-137),
`DELETE v3/entries/<id>` (:139-142), `GET v3/treatments?sort=created_at&created_at$gt=<iso>&limit=N` (:149-155),
`GET v3/treatments/history/<from>?limit=N` (:157-161), `POST v3/treatments` (:163-166),
`PATCH v3/treatments/<id>` (:168-171), `DELETE v3/treatments/<id>` (:173-176), `POST v3/devicestatus` (:180-183),
`GET v3/devicestatus/history/<from>?limit=N` (:185-190), `GET v3/food?limit=N` (:194-197), `POST v3/food` (:199-202),
`GET v3/profile/history/<from>?limit=10` (:229-233), `GET v3/profile?sort$desc=date&limit=1` (:235-240),
`POST v3/profile` (:242-245), the `v3/settings` family (:249-289), and
`GET v2/authorization/debug/check/<permission>` (:316-317). Query keys keep the literal `$`.

### Cadence

- Load chain (`NSClientV3Plugin.kt:1205-1247`): status, last modification, BG, treatments, foods, profile store,
  settings, device status, then upload. After the first load it is skipped while the websocket is connected (:1207;
  `needsPolling()` :430-431).
- Timer (:390-407): first run after 2 minutes, then every 5 minutes; every 1 minute if Nightscout is the BG source and
  the last BG is older than 5 min 20 s. Next poll is also scheduled at last entries modification + 5 min 10 s
  (:488-511).
- **Uploads are triggered by any database change** (:379-382), so a fake server sees a record within seconds of AAPS
  writing it. History window is 100 days (:241).
- Websocket (`ws/NsConnectHandler.kt:53-75`): on connect the client emits `subscribe` with
  `{"accessToken": <token>, "collections": ["devicestatus","entries","profile","treatments","foods","settings"]}` (:126)
  and expects an ack containing `success: true`. Server pushes `create` / `update` with `{colName, doc}` (the doc must
  carry `srvModified`) and `delete` with `{colName, identifier}` (`SocketNsConnection.kt:152-156`;
  `ws/NsFrameHandler.kt:202-223`). Pushes are handled at once, so the websocket is the way to inject a record without
  waiting for the 5-minute poll.

### What AAPS uploads

`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/DataSyncSelectorV3.kt:85-125`: only when not an
AAPSClient build, `ns_upload` is true (default true, `BooleanKey.kt:229`) and sync is not paused. Uploaded: glucose
values (if `dexcomg5_nsupload` and the BG source is not Nightscout, :83), calibrations, boluses, carbs, bolus
calculator results, **temp basals**, extended boluses, profile switches, effective profile switches, temp targets,
therapy events, **device statuses**, **running modes**, profile store. Not food.

Wire model `core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/remotemodel/RemoteTreatment.kt:12-93`: `identifier`,
`date`, `utcOffset`, `app`, `device`, `eventType`, `insulin`, `carbs`, `duration` (minutes), `durationInMilliseconds`,
`absolute`, `percent`, `rate`, `targetTop`, `targetBottom`, `profile`, `profileJson`, `reason`, `mode`, `autoForced`,
`reasons`, `notes`, `enteredBy`, `pumpId`, `pumpType`, `pumpSerial`, `endId`, `type`, `isSMB`, `isBasalInsulin`,
`icfg`, `originalDuration`, and more.

| Record | `eventType` | Distinguishing fields | Source |
|---|---|---|---|
| Bolus | `Meal Bolus` | `insulin`, `type` (`NORMAL`, ...), `isSMB: false` | `extensions/BolusExtension.kt:34-50` |
| SMB | `Correction Bolus` | `insulin`, `type: SMB`, `isSMB: true` | same |
| Carbs | `Carb Correction` under 12 g, else `Meal Bolus` | `carbs`, optional `duration` | `extensions/CarbsExtension.kt:23-37` |
| Temp basal | `Temp Basal` | `rate` (U/h), `absolute` or `percent` (= rate - 100), `duration` (min), `durationInMilliseconds` | `extensions/TemporaryBasalExtension.kt:27-44`; `core/nssdk/.../mapper/TreatmentMapper.kt:464-488` |
| Temp target | `Temporary Target` | `targetTop`, `targetBottom`, `units`, `duration`, `reason` | `TreatmentMapper.kt:84` |
| Profile switch | `Profile Switch` | `profile`, `profileJson`, `percentage`, `timeshift`, `duration` | `TreatmentMapper.kt:235` |
| Loop mode / pump suspend | `OpenAPS Offline` | `mode`, `duration`, `originalDuration`, `autoForced`, `reasons` | `extensions/RunningModeExtension.kt:25-47`; `TreatmentMapper.kt:592-617` |

`mode` values (`core/nssdk/.../localmodel/treatment/NSOfflineEvent.kt:40-53`): `DISABLED_LOOP`, `OPEN_LOOP`,
`CLOSED_LOOP`, `CLOSED_LOOP_LGS`, `SUPER_BOLUS`, `DISCONNECTED_PUMP`, `SUSPENDED_BY_PUMP`, `SUSPENDED_BY_USER`,
`SUSPENDED_BY_DST`, `UNKNOWN`.

Device status (`plugins/aps/src/commonMain/kotlin/app/aaps/plugins/aps/loop/LoopPlugin.kt:1049-1122`, 5 s debounce):
`openaps.suggested` (the APS result JSON plus `timestamp`) and `openaps.iob` only when the last APS run is under 300 s
old (:1067); `openaps.enacted` only when a temp basal was enacted (`rate`, `duration`, `received`,
`requested{duration, rate, temp:"absolute", smb}`, `smb`); `device = "openaps://" + <model>`; `pump` (`clock`,
`reservoir`, `battery{percent, voltage}`, `status{status, timestamp}`, `extended`); `uploaderBattery`; `isCharging`
(`core/nssdk/.../remotemodel/RemoteDeviceStatus.kt:7-55`).

### What AAPS accepts from the server, and the switches

`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/NsIncomingDataProcessor.kt`. Every switch below
is **default false** (`BooleanKey.kt:230-238`) and carries `defaultedByHardenedMode = true`.

| Incoming record | Switch | Lines |
|---|---|---|
| SGV entries (`type: "sgv"`, `sgv`, `date` ms, `direction`, `device`, ...) | `ns_receive_cgm`, or Nightscout is the BG source | :116-117; timestamps must be in `1 ..< now + 1 min` (:148-155) |
| Bolus (`insulin > 0`), Bolus Wizard | `ns_receive_insulin` | :205-207, :247-251 |
| Carbs (`carbs != 0`) | `ns_receive_carbs` | :209-211 |
| Temporary Target | `ns_receive_temp_target` | :213-226 (range check `Constants.TT_RANGE_MGDL`) |
| Profile Switch (needs `profile`), effective profile switch | `ns_receive_profile_switch` | :232-244 |
| Therapy events, announcements | `ns_receive_therapy_events` | :253-268 |
| `OpenAPS Offline` (loop mode) | `ns_receive_running_mode` | :270-274 |
| Temp Basal, Combo Bolus | `ns_receive_tbr_eb` (**engineering mode only**, `BooleanKey.kt:238`) | :228-230, :276-280 |
| Profile store | `ns_receive_profile_store` | :318-339 |

Type detection is in `core/nssdk/.../mapper/TreatmentMapper.kt:33-394` (insulin first :36, carbs :60, then by
`eventType`).

**Hardened mode overrides all of these.** `Preferences.hardenedMode` is the switch `ns_allow_client_control`
(`BooleanKey.kt:258-259`; `core/keys/src/commonMain/kotlin/app/aaps/core/keys/interfaces/Preferences.kt:84-85`).
Its computed default is "on when simple mode is on"
(`implementation/src/commonMain/kotlin/app/aaps/implementation/sharedPreferences/PreferencesImpl.kt:531`), and simple
mode forces it on (:182). While hardened mode is on, every `defaultedByHardenedMode` key reads as its default
(:184): upload on, **all accept switches off**, websocket on. So for a fake server to inject anything,
`simple_mode` must be false **and** `ns_allow_client_control` must be false.

**What "accepting a bolus" does:** it writes a database record only
(`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/StoreDataForDbImpl.kt:201-213`,
`persistenceLayer.syncNsBolus` / `syncNsCarbs`). **No pump command is sent.** The record counts towards IOB / COB.
Other accepted types do take effect: a profile switch is picked up by the command queue
(`implementation/src/commonMain/.../queue/CommandQueueImplementation.kt:199`), a temp target makes the loop run
(`LoopPlugin.kt:210-217`), and a running mode is applied by
`plugins/aps/.../loop/runningMode/RunningModeReconciler.kt:102`.

---

## 4. External commands into AAPS

### 4a. SMS communicator

`plugins/sync/src/androidMain/kotlin/app/aaps/plugins/sync/smsCommunicator/SmsCommunicatorPlugin.kt`. Enable key:
`ConfigBuilder_Enabled_SYNC_SmsCommunicatorPlugin`.

Commands (:173-187): `BG`; `LOOP STOP/DISABLE/RESUME/STATUS/CLOSED/LGS`, `LOOP SUSPEND 20`; `PUMP`, `PUMP CONNECT`,
`PUMP DISCONNECT 30`; `BASAL STOP/CANCEL`, `BASAL 0.3`, `BASAL 0.3 20`, `BASAL 30%`, `BASAL 30% 20`; `BOLUS 1.2`,
`BOLUS 1.2 MEAL`; `EXTENDED STOP/CANCEL`, `EXTENDED 2 120`; `CAL 5.6`; `PROFILE STATUS/LIST`, `PROFILE 1`,
`PROFILE 2 30`; `TARGET MEAL/ACTIVITY/HYPO/STOP`; `SMS DISABLE/STOP`; `CARBS 12`, `CARBS 12 23:05`, `CARBS 12 11:05PM`;
`HELP`; `RESTART`.

Gating (:291-394): plugin enabled; sender must be in `smscommunicator_allowednumbers` (`;` separated,
`StringKey.kt:164`); everything except `BG`, `HELP` and pump status needs `smscommunicator_remotecommandsallowed`
(default false). Commands that act are answered with a request for a code; the reply must be a 6-digit TOTP followed
at once by the PIN `smscommunicator_otp_password` (`otp/OneTimePassword.kt`, `AuthRequest.kt`). The TOTP secret is
`smscommunicator_otp_secret` (`core/keys/src/commonMain/kotlin/app/aaps/core/keys/StringNonKey.kt:40`). Remote boluses
also have a minimum spacing (`IntKey.kt:419`).

**Can SMS be injected without a SIM?** From the source:

- The worker reads the standard `pdus` / `format` extras and parses them with `SmsMessage.createFromPdu` (:216-258).
- The only entry to the SMS queue is `DataReceiver.kt:135-136`.
- `SmsReceiver` (a subclass of `DataReceiver`, `app/src/main/kotlin/app/aaps/receivers/SmsReceiver.kt:7`) is exported
  but requires the sender to hold `android.permission.BROADCAST_SMS` (`app/src/main/AndroidManifest.xml:144-152`).
- The unprotected, exported `DataReceiver` handles the same action **in code**, although its manifest filter does not
  list it. An explicit intent to that component would reach the handler as far as AAPS is concerned.
- **[platform]** `android.provider.Telephony.SMS_RECEIVED` is a protected broadcast that an ordinary app cannot send,
  whatever the target component. So this is not open to a normal app; it would need a system-level sender. The AAPS
  source alone cannot settle it. Replies go out through `smsManager?.sendTextMessage` (:1010-1038); what happens with no
  SIM is **[unclear]**.

### 4b. Automation

Actions (`plugins/automation/src/commonMain/kotlin/app/aaps/plugins/automation/actions/ActionFactory.kt:67-72`,
:102-120): `ActionAlarm`, `ActionCarePortalEvent`, `ActionDisableScene`, `ActionEnableScene`, `ActionNotification`,
`ActionProfileSwitch`, `ActionProfileSwitchPercent`, `ActionRunAutotune`, `ActionRunScene`, `ActionSendSMS`,
`ActionSettingsExport`, `ActionSMBChange`, `ActionSmoothingChange`, `ActionStartTempTarget`, `ActionStopProcessing`,
`ActionStopTempTarget`. **There is no bolus, carbs or loop-mode action.** What a "scene" can change was not read
**[unclear]**.

Triggers (`.../triggers/TriggerFactory.kt:44-73`): `TriggerAutosensValue`, `TriggerBg`, `TriggerBolusAgo`,
`TriggerBTDevice`, `TriggerSensorAge`, `TriggerCannulaAge`, `TriggerPodChange`, `TriggerInsulinAge`,
`TriggerReservoirLevel`, `TriggerPumpBatteryAge`, `TriggerPumpBatteryLevel`, `TriggerIob`, `TriggerCOB`,
`TriggerConnector`, `TriggerDelta`, `TriggerHeartRate`, `TriggerLocation`, `TriggerProfilePercent`,
`TriggerPumpLastConnection`, `TriggerRecurringTime`, `TriggerSceneActive`, `TriggerTempTarget`,
`TriggerTempTargetValue`, `TriggerTime`, `TriggerTimeRange`, `TriggerWifiSsid`, `TriggerStepsCount`.

Storage: one string preference, key **`AUTOMATION_EVENTS`**
(`core/keys/src/commonMain/kotlin/app/aaps/core/keys/StringNonKey.kt:74`), read at start
(`plugins/automation/src/commonMain/kotlin/app/aaps/plugins/automation/AutomationRuntime.kt:471-501`) and written on
edit (:448-452). The runtime also re-reads when the stored value changes from outside (:357). No `exportable = false`
is set on it, so a settings export carries it and an import restores it.

Shape (`AutomationEventObject.kt:124-135`): a JSON array of events
`{id, title, enabled, systemAction, readOnly, autoRemove, userAction, trigger, actions}`. **`trigger` and each entry
of `actions` are JSON strings, not nested objects** (:122-123). Each is `{"type": "<class simple name>", "data": {...}}`
(`triggers/Trigger.kt:58-59`, `actions/ActionFactory.kt:128-133`). Examples of `data`: `TriggerBg`
`{bg, comparator, units}` (`triggers/TriggerBg.kt:68-72`); `TriggerConnector` `{connectorType, triggerList:[<string>...]}`
(`triggers/TriggerConnector.kt:74-77`); `ActionStartTempTarget` `{value, units, durationInMinutes}`
(`actions/ActionStartTempTarget.kt:86-88`); `ActionProfileSwitch` `{profileToSwitchTo}`
(`actions/ActionProfileSwitch.kt:92`); `ActionProfileSwitchPercent` `{percentage, durationInMinutes}` (:77-78);
`ActionSMBChange` `{smbState}` (`actions/ActionSMBChange.kt:43`). A complete worked example is the built-in starter
rule `EMPTY_EVENT` at `AutomationRuntime.kt:297-298`.

Run conditions (`AutomationRuntime.kt:545-591`): user rules are skipped when the loop is suspended or not running
(:551-557), the loop plugin is disabled (:561-566), or a constraint blocks automation (:570-575), which includes the
objectives (`plugins/constraints/src/commonMain/kotlin/app/aaps/plugins/constraints/objectives/ObjectivesPlugin.kt:136-140`).
Rules are checked on a 150 s timer and on each new BG (:362-373). A simulated patient can therefore **trigger a
pre-installed rule by sending a marker BG value** (for example a `TriggerBg` rule), which gives it temp targets,
profile switches and SMB on/off without any command channel.

The automation manifest exports nothing (`plugins/automation/src/androidMain/AndroidManifest.xml:21-29`).

### 4c. Every `exported="true"` component in the phone app

Manifests containing `exported="true"`: `app` (4), `plugins/source` (1), `plugins/sync` (5), `ui` (5), and `wear` (the
separate watch app, 66; not installed on the phone). No pump module manifest exports anything.

| Component | Manifest | Filter | Permission | Does |
|---|---|---|---|---|
| `app.aaps.ComposeMainActivity` | `app/src/main/AndroidManifest.xml:69-80` | VIEW / MAIN / LAUNCHER | none | opens the app |
| `app.aaps.receivers.DataReceiver` | `app/...:105-141` | the BG actions in Q1 | **none** | BG intake (and, in code, the SMS action) |
| `SmsReceiver` | `app/...:144-152` | `android.provider.Telephony.SMS_RECEIVED` | `android.permission.BROADCAST_SMS` | SMS commands |
| `AutoStartReceiver` | `app/...:160-168` | BOOT_COMPLETED, MY_PACKAGE_REPLACED | none | starts AAPS |
| `notificationreader.NotificationCollectorService` | `plugins/source/src/androidMain/AndroidManifest.xml:12-19` | notification listener | `BIND_NOTIFICATION_LISTENER_SERVICE` | BG from notifications |
| `DataLayerListenerServiceMobile` | `plugins/sync/src/androidMain/AndroidManifest.xml:37-69` | Google Wearable data layer | Play services | watch link |
| `OHLoginActivity` | `plugins/sync/...:71-86` | `androidaps://setup-openhumans` | none | OAuth redirect |
| `WearDataReceiver` | `plugins/sync/...:88-97` | `app.aaps.aapsclient.weardata` | `app.aaps.weardata.permission` (signature) | data from an AAPSClient build |
| appauth `RedirectUriReceiverActivity` | `plugins/sync/...:99-115` | `aaps:/callback/tidepool` | none | OAuth redirect |
| `tidepool.auth.AuthFlowIn` | `plugins/sync/...:116-118` | | none | OAuth redirect |
| Widgets `Widget`, `BgGraphWidget`, `CompactBgWidget`, `GlucoseCircleWidget`, `SmallWidget` | `ui/src/androidMain/AndroidManifest.xml:15-73` | `android.appwidget.action.APPWIDGET_UPDATE` | none | home-screen widgets |

**No exported component accepts a bolus, carbs, temp target, profile switch or loop-mode command by intent.**

### 4d. Other remote-control paths

- **Garmin HTTP** (Q2c): `/carbs?carbs=N` and `/connect?disconnectMinutes=N`. The only unauthenticated-by-default
  local command path.
- **Nightscout treatments** (Q3): carbs, temp target, profile switch, loop mode when the matching `ns_receive_*` is on.
  A bolus is recorded, never delivered.
- **Client control** (AAPSClient remote control): messages ride Nightscout `settings` documents whose identifier
  starts with `aaps_clientcontrol_`
  (`plugins/sync/src/commonMain/kotlin/app/aaps/plugins/sync/nsclientV3/clientcontrol/ClientControlPublisher.kt:49`).
  Message types (`core/nssdk/src/commonMain/kotlin/app/aaps/core/nssdk/localmodel/clientcontrol/ClientControlMessage.kt:36-195`):
  `hello`, `ping`, `scene_prepare`, `scene_commit`, `scene_stop`, `preferences_update`, `bolus_prepare`,
  `bolus_commit`, `wizard_prepare`, `batch_prepare`, `dismiss_alarm`, `stop_bolus`, `eat_reminder`. This one **can
  deliver a real bolus**. It is on only in hardened mode, needs a paired client, and every envelope is checked for an
  HMAC signature, a strictly increasing counter and a timestamp within 5 minutes
  (`clientcontrol/ClientControlReceiver.kt:76-90`). Pairing and key exchange (`ClientKeyExchange.kt`,
  `PairingOfferPublisher.kt`) were not read in detail **[unclear]**. Note it is mutually exclusive with the
  `ns_receive_*` route: hardened mode on enables this and disables those.
- **Wear OS control** (`wearcontrol`, `BooleanKey.kt:280`): through the Wearable data layer only.
- **Quick wizard**: reachable through the executor (`core/interfaces/src/commonMain/kotlin/app/aaps/core/interfaces/bolus/MasterActionExecutor.kt:44`,
  `prepareQuickWizard`), which is called from the UI, Wear and client control. No intent entry point was found.

---

## 5. Speed and time

- **A new BG triggers the loop.** Glucose-value database changes schedule a recalculation
  (`plugins/main/src/commonMain/kotlin/app/aaps/plugins/main/iob/iobCobCalculator/IobCobCalculatorPlugin.kt:170-181`,
  :510-553) after a 5 s debounce (`.../iobCobCalculator/HistoryChangeScheduler.kt:178`). After the calculation,
  `workflow/src/commonMain/kotlin/app/aaps/workflow/PostCalculationRunner.kt:106-118` runs the loop once:
  `val glucoseValue = iobCobCalculator.ads.actualBg() ?: return`; `if (glucoseValue.timestamp <= loop.lastBgTriggeredRun) return`;
  then `loop.invoke("Calculation for $glucoseValue", true)`. So there is **one automatic loop run per new BG timestamp**,
  and only for a timestamp newer than the last one that triggered a run.
- A temp-target change also runs the loop (`LoopPlugin.kt:210-217`).
- **No explicit minimum loop interval was found.** The limits are the 5 s debounce, the "one run per BG timestamp"
  rule, and `invoke` returning early if the loop is disabled, there is no profile, the pump queue is not empty or the
  base basal is under 0.01 (`LoopPlugin.kt:538-583`). SMBs have their own spacing (`ApsMaxSmbFrequency`,
  `core/keys/src/commonMain/kotlin/app/aaps/core/keys/IntKey.kt:312`;
  `plugins/aps/src/commonMain/kotlin/app/aaps/plugins/aps/openAPSSMB/DetermineBasalSMB.kt:1224`).
- **Staleness**, all measured against the phone's real clock:
  - `actualBg()` returns nothing if the newest reading is older than `OLD_BG_MINUTES = 9`
    (`AutosensDataStoreObject.kt:167-170`; `Constants.kt:34`). No loop run is triggered then.
  - Glucose status is null if the newest reading is older than 7 minutes
    (`plugins/aps/src/commonMain/kotlin/app/aaps/plugins/aps/openAPSSMB/GlucoseStatusCalculatorSMB.kt:40`), and the APS
    does not run (`OpenAPSSMBPlugin.kt:285-300`).
  - Determine-basal refuses with "BG data is too old" when `minAgo > 12 || minAgo < -5` and cancels high temps
    (`DetermineBasalSMB.kt:245-261`; same in `openAPSAutoISF/DetermineBasalAutoISF.kt:242-258`).
- **Future-dated readings**: the calculation loads BG only up to `now + 2 minutes`
  (`workflow/src/commonMain/kotlin/app/aaps/workflow/PrepareGraphDataRunner.kt:196-200`). Later ones are stored but
  ignored until the clock catches up. Nightscout SGVs dated beyond `now + 1 min` are rejected at intake
  (`NsIncomingDataProcessor.kt:148-155`). The xDrip path stores any positive timestamp.
- **Sender's timestamp, not arrival time**: `timestamp = bundle.getLong(EXTRA_TIMESTAMP, 0)`
  (`XdripSourcePlugin.kt:159-166`).
- **Faster than real time is not possible** without moving the phone's clock: every freshness test compares the
  reading's timestamp to "now". Backfilled past readings are stored and used for history, but they trigger no loop
  run. Sending readings less than 20 s apart trips the DOUBLED check (Q1.4). In practice: one reading per real
  5 minutes, timestamped "now", on a 5-minute grid within 30 s.
- Default BG smoothing plugin: three smoothing plugins plus `NoSmoothingPlugin` exist
  (`plugins/smoothing/src/commonMain/kotlin/app/aaps/plugins/smoothing/`); which is the default was not determined
  **[unclear]**.

---

## 6. Settings

Preferences are ordinary key / value shared preferences read by key string
(`implementation/src/commonMain/kotlin/app/aaps/implementation/sharedPreferences/PreferencesImpl.kt:79`, :187).

**Plugin on/off** is `ConfigBuilder_Enabled_<PluginType>_<ClassSimpleName>`
(`core/keys/src/commonMain/kotlin/app/aaps/core/keys/BooleanComposedKey.kt:22`;
`plugins/configuration/src/commonMain/kotlin/app/aaps/plugins/configuration/configBuilder/ConfigBuilderImpl.kt:199-203`,
:361-362). An import applies it through `setPluginEnabled`
(`core/keys/src/commonMain/kotlin/app/aaps/core/keys/PreferenceKeyResolver.kt:19-20`).

| Purpose | Key | Value |
|---|---|---|
| BG source = xDrip+ | `ConfigBuilder_Enabled_BGSOURCE_XdripSourcePlugin` | true (BG source is single-select) |
| Send data to xDrip+ | `ConfigBuilder_Enabled_SYNC_XdripPlugin` | true |
| xDrip status line | `xdrip_send_status`, `xdripstatus_detailediob`, `xdripstatus_showbgi` | optional |
| External companion apps broadcast | `ConfigBuilder_Enabled_SYNC_TizenPlugin` | true |
| Garmin HTTP server | `ConfigBuilder_Enabled_SYNC_GarminPlugin`, `communication_http` = true, `communication_http_port` = 28891, `garmin_aaps_key` = "" | |
| Nightscout client | `ConfigBuilder_Enabled_SYNC_NSClientV3Plugin`, `nsclientinternal_url`, `nsclient_token` (17+ chars) | URL must be `https://...` in the UI |
| Nightscout upload | `ns_upload` = true (default) | |
| Nightscout accept | `ns_receive_carbs`, `ns_receive_insulin`, `ns_receive_temp_target`, `ns_receive_profile_switch`, `ns_receive_running_mode`, `ns_receive_therapy_events`, `ns_receive_profile_store`, `ns_receive_cgm` | true as needed |
| Needed for the accept switches to count | `simple_mode` = false and `ns_allow_client_control` = false | |
| Nightscout transport | `ns_use_ws` (true = websocket pushes; false = polling only), `ns_wifi`, `ns_cellular` | |
| Automations | `AUTOMATION_EVENTS` | JSON array (Q4b) |
| SMS | `ConfigBuilder_Enabled_SYNC_SmsCommunicatorPlugin`, `smscommunicator_allowednumbers`, `smscommunicator_remotecommandsallowed`, `smscommunicator_otp_password`, `smscommunicator_otp_secret` | |
| BG upload / sensor change | `dexcomg5_nsupload`, `dexcom_lognssensorchange` | |
| SMB | `use_smb`, `enableSMB_always`, `enableSMB_with_COB`, `enableSMB_with_temptarget`, `enableSMB_after_carbs`, `use_uam` (`BooleanKey.kt:100-130`) | |

**Engineering mode** is not a preference. It is a file named `engineering_mode` in the AAPS data folder's `extra`
directory (`core/interfaces/src/commonMain/kotlin/app/aaps/core/interfaces/configuration/Config.kt:61`;
`app/src/main/kotlin/app/aaps/implementations/ConfigImpl.kt:114`). Engineering-only keys read as their default without
it (`PreferencesImpl.kt:181`); that covers `ns_receive_tbr_eb` and the random BG source.

**Objectives** gate loop start, closed loop, SMB and automation
(`plugins/constraints/src/commonMain/kotlin/app/aaps/plugins/constraints/objectives/ObjectivesPlugin.kt:96-140`). Their
state is stored as `Objectives_started_<name>` and `Objectives_accomplished_<name>` (long timestamps;
`plugins/constraints/src/commonMain/kotlin/app/aaps/plugins/constraints/objectives/keys/ObjectivesLongComposedKey.kt:11-12`),
with names `config`, `usage`, `exam`, `openloop`, `maxbasal`, `maxiob`, `autosens`, `smb`, `auto`
(`.../objectives/objectives/Objective0.kt:43` to `Objective9.kt:26`). Whether these keys are exportable was not checked
**[unclear]**.

**Export / import**

- A key is exported unless it is marked `exportable = false`
  (`implementation/src/commonMain/kotlin/app/aaps/implementation/maintenance/formats/PrefsTransfer.kt:31-38`;
  `core/keys/src/commonMain/kotlin/app/aaps/core/keys/interfaces/NonPreferenceKey.kt:19`). Sync cursors such as the
  xDrip `..._last_synced_id` keys are not exportable. None of the keys in the table above was seen with
  `exportable = false`.
- Import (`implementation/src/commonMain/kotlin/app/aaps/implementation/maintenance/PreferenceImportApplier.kt:137-213`):
  unknown names are left alone (:152-158), non-exportable keys are dropped (:164-167), pump settings can be kept
  (:182-189), the rest is written in one batch (:207-212). **No value validator runs on import.**
- File format (`implementation/src/commonMain/kotlin/app/aaps/implementation/maintenance/formats/PrefsFormatCodec.kt:36-45`):
  `{ "metadata": {...}, "security": { "salt", "file_hash", "content_hash", "algorithm" }, "format": "aaps_encrypted",
  "content": "<base64>" }`, AES-GCM with a PBKDF2-HMAC-SHA1 key (50000 rounds) from the master password, and
  `file_hash` is an HMAC over the file text. The reader also has an unencrypted branch (`algorithm` = `"none"`,
  `content` as a JSON object, :202-213) that is flagged with a warning. Building a settings file by hand therefore
  means reproducing the hash (and the encryption if the encrypted form is used). The practical route is: set things up
  once in the UI, export, and re-import that file on each test phone. Whether the UI lets an unencrypted or hash-less
  file through was not checked **[unclear]**.

---

## Recommended link

1. **BG in:** explicit broadcast `com.eveningoutpost.dexdrip.BgEstimate` to package `info.nightscout.androidaps`,
   with `...Extras.Time`, `...Extras.BgEstimate` (mg/dL), `...Extras.BgSlopeName`, `...Extras.SourceInfo` = `"G6 Native"`.
   One reading per real 5 minutes, timestamped now.
2. **Records out and commands in:** the simulated patient hosts a small Nightscout **API v3** server on
   `http://127.0.0.1:<port>`. AAPS pushes every bolus (with `isSMB`), temp basal, carbs, profile switch, temp target,
   loop-mode record and device status to it within seconds of writing them; the server injects carbs, temp targets,
   profile switches and loop-mode changes (`ns_receive_*`). Preconditions: `simple_mode` false,
   `ns_allow_client_control` false, the phone on Wi-Fi or mobile data, and the `http://` URL set by settings import
   because the UI field demands `https://`.
3. **Gap:** nothing in this set makes AAPS **deliver a bolus**. Only SMS (protected broadcast), the signed client
   control channel, the watch, or the UI can.
4. **Low-effort fallback (no server):** enable the Garmin HTTP server for `/carbs` and `/connect`, the "External
   Companion Apps" broadcast `info.nightscout.androidaps.status` for the running temp basal and loop result, and the
   xDrip sync broadcast for boluses / carbs / temp targets / profile switches. This fallback has no temp-basal
   history, no loop-mode records, and no way to set a temp target or profile (other than pre-installed automations
   triggered by marker BG values).
