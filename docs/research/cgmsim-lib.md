# cgmsim-lib: how it models a person (reading notes)

Source read: `https://github.com/lsandini/cgmsim-lib`, commit `4f4363df7385d5f438be3f7a7463e7837f4886c3`
(2026-11-03, "Updating coverage badges"), `package.json` version **0.14.0**. Read from a local clone. Nothing from the repo was
installed or executed. The numbers marked "my calculation" come from a small script of my own
that re-implements the formulas described here; one of them (alcohol, 1 drink) reproduces the repo's own Jest snapshot value (14.80).

Paths below are relative to the repo root. The live code is in `src/core/` (pure maths), `src/ns/` (Nightscout I/O) and
`src/lt1/` (vendored LoopInsighT1). The files directly under `src/` (`src/bolus.ts`, `src/CGMSIMsimulator.ts`, ...) are
3-line re-export shims kept for backwards compatibility. `old/` holds retired code (old Perlin noise, old carbs).

Documentation read: `README.md`, `AGENTS.md`, `.agents/rules/simulation-models.md`,
`.agents/skills/cgmsim-simulator/SKILL.md`, `plans/CGMSIM_LIB_REFACTORING_SPEC.md`, `doc/README.md` (TypeDoc, stale:
it says v0.4.0), the v3 docs at `http://cgmsim.com/support/` (model pages, admin pages) and the older v2.6 docs at
`https://lsandini.github.io/cgmsim-site/` (model pages). The web pages were read through a summarising fetch tool, so
quotes from them are the tool's rendering, not verbatim copies.

There are two independent patient models in the library:

- **"CGMSIM"**: an empirical, additive, closed-form model (`src/core/simulator.ts`). This is the default and the one the
  docs recommend.
- **"UVA/Padova"**: the LoopInsighT1 (LT1) re-implementation of the UVA/Padova T1DMS ODE model
  (`src/core/uva/UVAsimulator.ts` + `src/lt1/core/models/UvaPadova_T1DMS.ts`).

---

## 1. Top-level step (CGMSIM model)

**Entry point:** `simulator(params: MainParams): SimulationResult` in `src/core/simulator.ts` (lines 32-153). A thin
wrapper `simulateGlucose(params: CoreSimulationParams)` (lines 159-258) maps "clean" domain types to the same call.

**Inputs** (`MainParams`, `src/core/types.ts` lines 255-275):

| Input | Shape | Notes |
|---|---|---|
| `entries` | `Sgv[]` = `{ mills, sgv }` | Only the newest entry with `mills <= now` is used. |
| `treatments` | `NSTreatment[]` | Nightscout treatment records (section 8). |
| `profiles` | `NSProfile[]` | Nightscout profile documents; only basal is read. |
| `pumpEnabled` | boolean | Switches basal source between long-acting injections and pump profile. |
| `activities` | `Activity[]` = `{ steps?, heartRate?, created_at }` | Optional; drives ISF and liver factors. |
| `patient` | `PatientInfoCgmsim` | See table below. |
| `user.nsUrl`, `logger` | | Logging only. |

**Patient parameters** (`PatientInfoCgmsim`, `src/core/types.ts` lines 232-253). `simulator` itself has **no defaults**;
the caller must supply them. Defaults exist only in the `simulateGlucose` wrapper and in docs.

| Parameter | Unit | Used for | Default / constraint |
|---|---|---|---|
| `WEIGHT` | kg | liver output, liver insulin suppression, long-acting duration, alcohol, cortisone duration | wrapper default 70 |
| `AGE` | years | max heart rate | wrapper default 30 |
| `GENDER` | `'Male'`/`'Female'` | max heart rate, alcohol (Widmark constant, elimination rate) | wrapper default Male |
| `TZ` | IANA zone | circadian (sinus) term of the liver | default `'UTC'` |
| `ISF` | mg/dL per U | insulin effect, carb effect, liver effect | must be >= 9, else throws (`simulator.ts` line 55) |
| `CR` | g per U | carb effect and liver effect (through ISF/CR) | none |
| `DIA` | hours | bolus and pump-basal activity curve | `calculateExponentialIOB` falls back to 5; v3 docs say default 3 h; v2.6 docs say 300 min |
| `TP` | minutes | time to peak of the bolus curve | fallback 75 in `calculateExponentialIOB`; v3 docs say 55; v2.6 docs say 60 |
| `CARBS_ABS_TIME` | minutes | carb absorption window | wrapper default 360 |

Not present anywhere in this library: CGM/sensor age, sensor noise settings, height. The website advertises "Expiring /
Failing CGM Sensors" and noise settings; those live outside this repo (see section 6).

**How one value is produced.** It is an **incremental delta added to the last stored sensor value**, not a state
integration. The only state carried between calls is the previous SGV in Nightscout (an integer, already floored and
clamped). Everything else (insulin activity, carb rate, liver output) is recomputed on every call as a closed-form
function of "minutes since each treatment", using the wall clock (`Date.now()`).

`calculateNextGlucose` in `src/core/sgv.ts` (lines 56-122):

- `deltaMinutes = round((now - entries[0].mills) / 60000)` (`getDeltaMinutes`, `src/core/utils.ts` line 94). With no
  entries at all: last SGV = 90 mg/dL and `deltaMinutes = 1`.
- Each term is a **rate per minute evaluated once at "now"**, multiplied by `deltaMinutes` (a one-step rectangle rule
  using the end-of-interval rate).
- Combination (sgv.ts lines 77-96), with `ISFmmol = ISF/18`:

  `newSGV = floor( lastSGV + 18 x deltaMinutes x [ -(basalAct + bolusAct) x ISFmmol + carbRate + cortisoneRate + liverRate ] )`

  then clamped to **[40, 400] mg/dL** (`BG_LIMITS`, sgv.ts lines 5-8, 96).

**Units of the terms:**

| Term | Unit as computed | Source |
|---|---|---|
| `bolusActivity`, `basalActivity` | U/min | `bolus.ts`, `basal.ts`, `pump.ts` |
| `carbsActivity` | mmol/L per min (= (ISFmmol/CR) x g/min) | `carbs.ts` line 143 |
| `liverActivity` | mmol/L per min | `liver.ts` line 58 |
| `cortisoneActivity` | treated as mmol/L per min, **not** multiplied by ISF | `cortisone.ts` line 21, `sgv.ts` lines 80, 92 |
| `alcoholActivity` | dimensionless multiplier on liver output (1 = no effect) | `alcohol.ts` line 77 |

The cloud service calls this every 5 minutes (v2.6 docs, overview page: a new SGV and arrow uploaded "every 5 minutes"),
so the effective time step is 5 minutes, set by the caller and not by the library.

**Which ISF goes where** (`simulator.ts` lines 48-61, 83, 104-130): insulin and carbs use the *dynamic* ISF
(`ISF x physicalIsf(...)`); the liver uses the *base* ISF multiplied by a separate physical-activity liver factor.

**Returned** (`SimulationResult`): `sgv`, `deltaMinutes`, per-term contributions in mg/dL, `activityFactor`,
`isf {dynamic, constant}`, `cob`, `bolusIOB`, `pumpBasalIOB`, `profileBasalIOB`, `basalIOB`.

**Trend arrow** (`calculateGlucoseDirection`, `src/core/arrows.ts`): mean of the last three 5-minute differences;
thresholds at +/-2, +/-6, +/-10 mg/dL per 5 min for 45-degree, single and double arrows.

---

## 2. Insulin

### 2.1 Activity curve (all insulins)

`getExpTreatmentActivity({ peak, duration, minutesAgo, units })` in `src/core/utils.ts` lines 31-53. It is the
exponential curve used by Loop and oref0 (the docs credit Dragan Maksimovic's Loop issue comment). With `tp` = peak,
`td` = duration, `t` = minutes since the dose:

- `tau = tp (1 - tp/td) / (1 - 2 tp/td)`
- `a = 2 tau / td`
- `S = 1 / (1 - a + (1 + a) exp(-td/tau))`
- `activity(t) = units x (S / tau^2) x t x (1 - t/td) x exp(-t/tau)` in U/min; values <= 0 become 0.

**Non-standard addition:** for `t < 15` min the activity is multiplied by `t/15` (utils.ts lines 47-50): a linear
ramp-up on top of the curve. This removes insulin: the curve no longer integrates to the dose. My calculation: the
integral is 0.993 U per U for tp 75/DIA 360, 0.990 for tp 60/DIA 300, 0.986 for tp 55/DIA 180.

There is no guard for `tp >= td/2`, where `tau` becomes infinite or negative.

**IOB** (`getExpTreatmentIOB`, utils.ts lines 61-85) is the matching oref0 closed form
`IOB = 1 - S(1-a)[(t^2/(tau td (1-a)) - t/tau - 1) exp(-t/tau) + 1]`, with the same 15-minute modification. IOB is
reported only; it does not feed the glucose calculation.

### 2.2 Boluses

`calculateBolusActivity(treatments, dia, peak)` in `src/core/bolus.ts` lines 40-67.

- Takes treatments whose `eventType` is one of Meal Bolus, Bolus, Correction Bolus, Bolus Wizard, Carb Correction,
  Surprise Meal, SMB (`isMealBolusTreatment`, types.ts lines 192-199) with `insulin > 0`.
- Keeps those with `0 <= minutesAgo <= 300` (bolus.ts line 30). This 300-minute cut-off is fixed and independent of
  DIA: with DIA 6 h the tail after 5 h is dropped (my calculation: about 1.4% of the dose for tp 75).
- Sums `getExpTreatmentActivity` with `peak = TP`, `duration = DIA x 60`. Result in U/min.

### 2.3 Pump basal and temp basals

`calculatePumpBasal(treatments, profiles, dia, peak)` and `calculateBasalAsBoluses(...)` in `src/core/pump.ts`
(lines 167-228).

- The last `DIA` hours (start rounded **down to the full UTC hour**, so up to 1 h extra) are cut into **5-minute
  steps**. Each step becomes a micro-bolus of `rate / 12` U (rate in U/h).
- Each micro-bolus goes through the same exponential curve with the patient's `TP` and `DIA`; the activities are summed
  (U/min).
- Rate at each step = the first matching interval among temp basals, then profile switches, then temporary overrides
  (`find` over the concatenated list, line 192); otherwise the profile basal for that time of day.
- **Temp Basal** (`getTempBasal`, lines 101-137): `rate` is taken as an absolute U/h; length from
  `durationInMilliseconds`, else `duration` minutes; end capped at now. A later Temp Basal record with no `rate` ends
  the previous one. Records with `duration === 0` are filtered out before that logic runs.
- **Profile Switch** (`getProfileSwitch`, lines 10-60): AAPS-style record with `profileJson` and `percentage`; the
  basal is `profile basal x percentage/100`, **evaluated once at the switch's start time and held** for its whole
  duration. Switches with `duration === 0` (permanent ones) are ignored.
- **Temporary Override** (`getTemporaryOverride`, lines 62-99): Loop-style record; basal =
  `profile basal at start x insulinNeedsScaleFactor`, also held constant.
- **Profile basal** (`getBasalFromProfiles`, `activeBasalByTime`, lines 139-165): newest profile document whose
  `startDate <= t`, its `defaultProfile` entry in `store`, `basal` either a number or an array of `{ time: "HH:MM",
  value }`. The time of day is compared as a **UTC** "HH:MM" string (`getUtcHourMinute`, line 6); no timezone is
  applied.
- `calculatePumpIOB` and `calculateProfileIOB` report IOB for the same micro-bolus list (with and without temp
  treatments).

### 2.4 Long-acting injected insulins

Entered as Nightscout **Announcement** notes such as `"gla 10"` or `"Tou 14"`. Parsing in
`transformNoteTreatmentsDrug` (`src/core/drug.ts` lines 69-100): a drug matches if the lower-cased note starts with one
of its name stems or contains `" " + stem`; units = `parseFloat` of the text after the last space. Only notes from the
last 45 hours are kept (`simulator.ts` lines 73-75).

Each dose becomes the **same exponential curve** as a bolus, with dose-dependent `duration` and `peak`
(`drugs` table, drug.ts lines 8-64; `getTreatmentExpParam`, lines 105-131). `u` = units, `w` = weight in kg:

| Key | Name stems | Duration (hours) | Peak |
|---|---|---|---|
| GLA (glargine U100) | `gla`, `lan` | 22 + 12 u/w | duration / 2.5 |
| DET (detemir) | `det`, `lev` | 14 + 24 u/w | duration / 3 |
| TOU (glargine U300) | `tou` | 24 + 14 u/w | duration / 2.5 |
| DEG (degludec) | `deg`, `tre` | 42 (fixed) | duration / 3 (= 14 h) |
| NPH | `pro`, `nph` | 12 + 20 u/w | duration / 3.5 |

`calculateTotalBasalActivity` (`src/core/basal.ts` lines 14-51) sums the activities of all five (U/min);
`calculateTotalBasalIOB` does the same for IOB. Doses older than their own duration are dropped.

My calculation for 20 U at 80 kg: glargine 25 h, peak at 10 h, peak activity 1.23 U/h (1.54 x the mean rate);
detemir 20 h, 1.62 U/h; Toujeo 27.5 h, 1.12 U/h; degludec 42 h, 0.77 U/h; NPH 17 h, peak at 4.9 h, 2.03 U/h. The
curves start from zero activity and have a clear peak; a flat steady-state profile only appears through the overlap of
successive daily doses.

The v2.6 docs (la-agonists page) give the same duration and peak formulas and say no "global model" was achieved and
that inter- and intra-individual variation makes prediction hard; they cite no source for the constants.

### 2.5 Summation and scaling

`simulator.ts` lines 78-130:

- Glucose effect: `(basalBolusEffect + pumpBasalEffect + bolusEffect) x dynamicISF`. Long-acting doses are counted
  **even in pump mode**; pump basal is 0 unless `pumpEnabled`.
- Liver suppression input: `pumpEnabled ? pumpBasal + bolus : longActing + bolus` (line 100), so in pump mode a
  long-acting dose lowers glucose but does not suppress the liver.
- All insulin acts linearly: effect = activity (U/min) x ISF, regardless of the glucose level.

---

## 3. Carbs

`calculateCarbEffect(treatments, carbAbsorptionTime, isf, cr, referenceTime?)` in `src/core/carbs.ts` lines 88-149.

**Meals considered:** the same event types as boluses, with `carbs > 0`, and `0 <= minutesAgo <= (absorptionDuration ??
CARBS_ABS_TIME)`. A treatment may carry its own `absorptionDuration` in minutes.

**Fast/slow split** (`splitMealCarbs`, lines 19-33):

- The first **15 g** of every meal are fast (`FAST_THRESHOLD`).
- Of the remainder, a fraction `extraFastRatio` drawn uniformly from **[0, 0.5)** is also fast; the rest is slow.
- The draw is **deterministic per meal**: seeded with the string `"<created_at>|<carbs>"` through FNV-1a and the
  Mulberry32 generator (`rnd`, `fnv1a`, `mulberry32` in utils.ts lines 118-168). The same meal always splits the same
  way, on every call.
- Earlier versions (and the docs' food page, and `old/oldCarbs.ts`) used a 40 g fast floor and a `Math.random()` ratio
  in [0.1, 0.4], redrawn on every call.

**Absorption times** (lines 119-123):

- fast: `clamp(absorptionDuration/2 or CARBS_ABS_TIME/4, 90, 150)` minutes
- slow: `absorptionDuration` if given, else `CARBS_ABS_TIME / 1.5`
- With the usual `CARBS_ABS_TIME = 360`: fast 90 min, slow 240 min.

**Shape:** symmetric **triangle** for each part (`triangularAbsorptionRate`, utils.ts lines 195-204), peak at half the
absorption time `AT`:

- rising half: `rate = 4 C t / AT^2`
- falling half: `rate = (4 C / AT)(1 - t/AT)` (g/min; area = C)

The docs credit Gary Scheiner's "Think Like a Pancreas" and Perceptus GlucoDyn for this "bilinear" shape and call it
simple and adequate "for now".

**Conversion to glucose** (line 143): `mmol/L per min = (ISFmmol / CR) x total g/min`, i.e. 1 g raises glucose by
ISF/CR mg/dL. The ISF used is the activity-adjusted one.

**COB** (`calculateCarbsCOB`, lines 157-196) integrates the same triangles (`triangularAbsorptionRemaining`). Its fast
absorption time is computed slightly differently (`min(150, absorptionDuration ? max(60, duration/2) :
CARBS_ABS_TIME/4)`, no 90-minute floor), so COB and the glucose effect can disagree when `CARBS_ABS_TIME < 360`. COB is
reported only.

No gastric emptying model, no bioavailability factor, no glucose- or meal-size-dependent slowing, no glycaemic index
input apart from `absorptionDuration`.

---

## 4. Liver / endogenous glucose production

`calculateLiverGlucoseProduction(isf, cr, activities, weight, timeZone)` in `src/core/liver.ts` lines 19-59.

`liver (mmol/L per min) = alcoholFactor x physicalFactor x insulinSuppression x (ISFmmol / CR) x (0.002 x weight) x sinus`

- **Base rate:** `0.002 x weight` g/min = 0.12 g/kg/h = **2 mg/kg/min** (docs: "about 100-120 mg/kg/h", 8-10 g/h for
  80 kg, 200-240 g/day; no literature cited).
- **Converted like eaten carbs:** grams x ISF/CR. So the glucose rise from the liver depends on ISF and CR, and the
  insulin needed to offset it is `0.12 x weight / CR` U/h before suppression. My calculation: ISF 36, CR 10, 80 kg gives
  9.6 g/h, +34.6 mg/dL/h unsuppressed, equivalent to 0.96 U/h.
- **Circadian term** (`calculateCircadianComponents`, `src/core/sinus.ts`): `sinus = 1 + 0.2 sin(2 pi h / 24)`, `h` =
  decimal local hour in the patient's `TZ`. Peak 1.2 at 06:00, 1.0 at noon, minimum 0.8 at 18:00. This is the model's
  dawn phenomenon. A cosine variant is computed and returned but unused. The docs describe the 06:00 peak as a "dawn
  effect or liver dump" and the 18:00 minimum as mimicking light physical activity, and say children may differ.
- **Insulin suppression** (`calculateInsulinSuppressionFactor`, lines 4-17): a Hill function of current total insulin
  activity relative to a "physiological basal" of `0.01 x weight / 60` U/min (0.01 U/kg/h):
  `r = activity / physiologicalBasal`; `suppression = 0.65 x r^1.5 / (2^1.5 + r^1.5)`;
  `factor = max(1 - suppression, 0.35)`. Half-maximum at r = 2, at most 65% suppression. My calculation at 80 kg:
  0.5 U/h -> 0.90, 1 U/h -> 0.79, 2 U/h -> 0.62, 5 U/h -> 0.45. This is not described in the public docs.
- **Alcohol factor:** see section 5.
- **Physical-activity factor:** `physicalLiver(...)`, >= 1; see section 5.
- Not modulated by glucose level, glucagon, hypoglycaemia or fasting duration. No glycogen store.

---

## 5. Other effects

### Physical activity (`src/core/physical.ts`, `heartRate.ts`, `steps.ts`)

Activated only when `activities` is non-empty. Inputs are Nightscout `activity` records with `heartRate` and/or
`steps`.

- **Max heart rate** (`getMaxHr`, heartRate.ts lines 14-24): male `210 - 0.7 x age`, female `190 - 0.4 x age`, 170 if
  age is not positive.
- **ISF multiplier** `physicalIsf = 1 + max(hrTerm, stepsTerm)` (physical.ts lines 36-47).
  - `hrTerm` (`physicalHeartRateIsf`): sum over every record of the last 360 min, with `q = HR/maxHR` and `m` = minutes
    ago: `q <= 0.6` -> 0; `0.6 < q <= 0.75` -> `q (240 - m) / 24000`; `0.75 < q <= 0.9` -> `q (360 - m) / 72000`;
    `q > 0.9` -> 0. It is a per-record sum, so its size depends on how often heart rate is logged. My calculation: 60
    one-per-minute samples at 70% add 0.37 (ISF x 1.37); at 85%, 0.23.
  - `stepsTerm` (`physicalStepsIsf`, steps.ts lines 14-46): steps of the last 4 h divided by the average 4-hour steps
    of the last week (`weekly total / 28`, floor 1500); if the ratio is above 1, the term is `ratio / 6`, else 0.
- **Liver multiplier** `physicalLiver = 1 + max(hrLiverTerm, 0)` (steps contribute 0, steps.ts lines 48-52).
  `physicalHeartRateLiver` (heartRate.ts lines 55-80): `q <= 0.75` -> 0; `0.75 < q <= 0.9` -> `max(q (240 - m)/24000,
  0)`; `q > 0.9` -> `0.1 q exp(-0.15 m^0.8)` (a short adrenaline-like burst).
- Net behaviour: moderate effort raises ISF for up to 4-6 h; hard effort raises liver output (glucose goes up) and does
  not raise ISF.
- The docs (physical page) describe the zones (mild < 75%, moderate 75-90%, intense > 90% of max HR) and the steps
  baseline, give no formulas and cite no sources.

### Alcohol (`src/core/alcohol.ts`, drug entries `ALC`, `BEER`)

- Announcement notes `"alc N"` (N standard drinks, 12 g ethanol each) or `"bee N"`/`"bir N"` (N dL of beer, 3.3 dL =
  one drink).
- Curve parameters (drug.ts lines 45-63): `duration = max(240, 4000 x drinks / weight)` min, `peak = duration / 2.5`.
- `calculateAlcoholActivity` (alcohol.ts lines 6-34): Widmark-style peak blood alcohol
  `BAC% = grams / (weight x 1000 x r) x 100`, `r` = 0.68 male, 0.55 female; elimination 0.016 %/h male, 0.018 %/h
  female; `washout = 60 + BAC / eliminationRate` minutes. **Nothing happens until the washout time has passed**; after
  it the effect is the exponential curve of `(t - washout)` for `grams x 80/weight` "units", divided by 0.35.
- The module returns `1 - sum` (line 77): a **multiplier on liver output**. It has no lower bound in code.
- Alcohol has no other effect (no carbs from the drink, no ISF change).
- The treatment is dropped once `minutesAgo > duration` (drug.ts line 130) while the effect only starts at `washout`.
  My calculation for an 80 kg male: 1 drink -> washout 143 min, window 143-240 min, largest reduction 22%; 2 drinks ->
  washout 225 min, 15-minute window; **3 or more drinks -> washout later than the 240-minute lifetime, so no effect at
  all**. The repo's own test `'weight:80 Male alc:2 minutesAgo:180 should be 1'` and the 1-drink snapshot (integral
  14.80, where the untruncated curve would give 34.3) agree with this reading.

### Cortisone / steroids (`src/core/cortisone.ts`, drug entry `COR`)

- Announcement notes `"cor N"` or `"pre N"` (mg).
- Curve: `duration = (16 + 12 mg/weight) x 60` min, `peak = duration / 3`, exponential shape; activity halved
  (line 21).
- In `sgv.ts` it is added as a **direct glucose source** in mmol/L per minute, **not scaled by ISF** (lines 80, 92).
  Integrated over its duration, a dose of D mg raises glucose by D/2 mmol/L = 9 x D mg/dL. My calculation: 40 mg at
  80 kg acts for 22 h, peaks at 7.3 h with about +2.2 mg/dL per 5 min, 360 mg/dL in total.
- It does not change ISF, although the agent notes in the repo call it "temporary insulin resistance modeling".
- The reported `cortisoneActivity` value is multiplied by ISF (sgv.ts line 103) while the value actually applied is
  not.

### Dawn phenomenon / sinus curves

Only the liver sinus term in section 4.

### Surprise meal (`src/core/surprise.ts`)

At local hour 23, if today's logged carbs total less than 200 g, returns a carb treatment for the missing amount. The
caller decides whether to upload it. It is a game mechanic, not physiology.

### Not modelled in the CGMSIM model

- Hypoglycaemia counter-regulation (glucagon, adrenaline): none. The only floor is the clamp at 40 mg/dL.
- Insulin-independent glucose uptake (brain, red cells): none.
- Renal glucose clearance above a threshold: none. The only ceiling is the clamp at 400 mg/dL.
- Glucose-dependence of any flux: none.
- Day-to-day variability of ISF, absorption site effects, illness, menstrual cycle: none in the library.

---

## 6. Noise and sensor

- **The library at this commit adds no noise.** There is no noise term in `src/core/sgv.ts`; a search for
  "perlin"/"noise" in `src/` outside `src/lt1` finds nothing. `.agents/rules/simulation-models.md` still says `sgv.ts`
  does "noise addition"; that is out of date.
- **History:** Perlin noise was in the library until commit `155bb0a` (2022-11-05, "removed perlin2"). Then,
  `src/perlin.ts` generated 288 one-dimensional Perlin values per day (one per 5 minutes), scaled into
  `[-maxAbsValue, +maxAbsValue]` (default 0.05), and `sgv.ts` added `noise x deltaMinutes x 18` mg/dL per step, i.e. up
  to about +/-4.5 mg/dL per 5 minutes, smooth and autocorrelated. `old/oldPerlin.ts` shows the first version
  (`perlin-noise` package, 288 values, `amplitude 0.3, octaveCount 3, persistence 0.3`, value `noise/10 - 0.05`).
- **Docs:** the v3 docs still describe one-dimensional Perlin noise with mean 0, meant to stand for irregular
  absorption, emotions, counter-regulatory hormones and sensor imprecision; settings are "empirical". The noise is
  therefore applied by the cloud service or runner, not by this library. I did not read that code.
- **Sensor model:** none. The output is the model's glucose itself: no interstitial lag, no calibration error, no
  drift, no dropouts, no sensor-age effect. `src/lt1/core/sensors/` contains LT1's CGM error models (Breton2008,
  Facchinetti2014, Vettoretti2018, Vettoretti2019) but nothing in `src/core` or `src/ns` imports them.
- **Clamping and rounding:** `floor()` to an integer, then clamp to [40, 400] (`sgv.ts` lines 88-96). UVA path: clamp
  to [40, 400], no rounding (`UVAsimulator.ts` lines 139-145).

---

## 7. The UVA/Padova implementation

**Files:** wrapper `UVASimulator(params: MainParamsUVA)` in `src/core/uva/UVAsimulator.ts`; model class
`UvaPadova_T1DMS` in `src/lt1/core/models/UvaPadova_T1DMS.ts`; patient mixin `ODEPatientMixin` in
`src/lt1/core/AbstractODEPatient.ts`; solver `src/lt1/core/solvers/SolverRK1_2.ts`. `src/lt1/` is vendored from
LoopInsighT1 (Heiko Peuscher et al., MIT licence, `src/lt1/LICENSE.md`; added 2025-12-04).

**Model version:** LT1's module id `UvaPadova_T1DMS`, version 2.1.0, "the UVA/Padova model as implemented in the Type 1
Diabetes Metabolic Simulator (T1DMS)". Sources named in the file header: Dalla Man 2006 (oral glucose absorption),
Dalla Man 2007 (GIM; meal simulation model), **Dalla Man 2014 "The UVA/PADOVA Type 1 Diabetes Simulator: New Features"**
(the S2013 simulator), Kovatchev 2000 (risk function), Lv 2013 (glucagon kinetics). Equation comments reference
(A1)-(A23) of the 2014 paper. The later single-day features (Visentin 2015/2018 circadian insulin sensitivity) exist in
`src/lt1/core/models/UvaPadova_Visentin2015.ts` but are not used by the wrapper.

**States (20):** `Gp`, `Gt` (plasma and tissue glucose, mg/kg), `Gs` (subcutaneous glucose), `Ip`, `Il` (plasma and
liver insulin), `Qsto1`, `Qsto2`, `Qgut` (stomach solid, stomach liquid, gut), `XL`, `I_` (delayed insulin signal for
the liver), `X` (insulin action on utilisation), `Isc1`, `Isc2` (subcutaneous insulin), `H`, `XH`, `SRHs`, `Hsc1`,
`Hsc2` (glucagon), plus two memory states `MealMemory`, `QstoMemory` updated at meal start.

**What the equations include** (`computeDerivatives`, lines 172-326):

- EGP `= max(0, kp1 - kp2 Gp - kp3 XL + kxi XH)`: suppressed by glucose and delayed insulin, raised by glucagon.
- Insulin-independent utilisation `Fcns` (1 mg/kg/min).
- Insulin-dependent utilisation, Michaelis-Menten in tissue glucose, with insulin action amplified in hypoglycaemia by
  the Kovatchev risk function (`Uid`, `risk`, lines 144-170).
- Renal excretion `ke1 (Gp - ke2)` above the threshold (339 mg/kg, about 180 mg/dL).
- Three-compartment meal absorption with the nonlinear, meal-size-dependent gastric emptying rate (tanh form); the LT1
  authors flag several "undocumented" T1DMS details in comments marked `(##)`.
- Two-compartment subcutaneous insulin absorption (`kd`, `ka1`, `ka2`).
- Endogenous glucagon secretion (static and rate-dependent parts) and glucagon action on EGP.

**Parameters:** defaults in `parameterDescription` (lines 341-461) are the average-subject values of Dalla Man 2007
(VG 1.88 dl/kg, k1 0.065, k2 0.079, VI 0.05 l/kg, kp1 2.7, kp2 0.0021, kp3 0.009, Vm0 2.5, Vmx 0.047, Km0 225.59,
p2u 0.0331, ke1 0.0005, ke2 339, kabs 0.057, kmax 0.0558, kmin 0.008, f 0.9, ka1 0.0018, ka2 0.0182, kd 0.0164, Td 10,
BW 75, Gpeq 100, ...). Several glucagon constants carry "TODO: find reliable value in the literature". The wrapper
passes the caller's `defaultPatient` object to the model constructor as parameter overrides. The patient's ISF and CR
are not used by this model. The v3 docs say only one subject is modelled.

**Integration:** `SolverRK1_2` is an adaptive Heun (RK2) / explicit Euler (RK1) pair: initial step 1 min, relative
tolerance 1e-3, step halved on failure, next step limited to 1-60 min. The wrapper advances the patient in **1-minute
calls** from the timestamp of the last SGV to now (`UVAsimulator.ts` lines 89-128), so the step never exceeds 1 minute.
The state is not kept inside the library: the caller passes `lastState` in and gets `state` back; without it the model
starts from the steady state at `Gpeq` (basal rate found by Newton iteration, `getPatientProfile`).

**Wiring to Nightscout treatments** (lines 56-126); the input function is evaluated per minute by matching each
treatment's rounded "minutes ago":

- `iir` (U/h) = pump basal + long-acting + bolus:
  - pump basal: `calculateBasalAsBoluses(treatments, profiles, 1, 1)`, the profile/temp-basal rate in 1-minute pieces;
  - long-acting injections: the **CGMSIM activity curve** (`basal(...)`, U/min) x 60, fed in as a subcutaneous infusion;
  - bolus: units x 60 U/h for the single minute of the bolus, taken from treatments at most 5 minutes old.
- `carbs` (g/min): each meal spread evenly over 15 minutes (`carbs / 15`); `meal` (g) is set at the minute the meal
  starts, for the model's meal-size memory.
- Not passed: exercise (`intensity: 0`), glucagon dosing, alcohol, cortisone, physical-activity factors, noise.
- **Output:** `result.Gp` = plasma glucose `Gp / VG` in mg/dL (line 139), clamped to [40, 400]. The model's sensor-side
  state `Gs` (first-order lag `Td = 10` min, exposed under the output name `Gt`) is not used, so there is no sensor lag.
- IOB and COB in the result come from the CGMSIM closed-form functions, not from the ODE states.

**Stated limitations (v3 docs, admin "Model" page):** for testing only, work in progress; needs many subject
parameters; one subject; starts in steady state in pump mode; ignores long-acting entries; ignores noise; "does not
model glucagon". The code at this commit differs on two points: long-acting activity is fed in, and endogenous glucagon
is in the equations (only glucagon dosing is absent).

**Dead code to be aware of:** `src/core/uva/uva.ts` (`PatientUva`, whose derivatives are all zero except Gp/Gt
exchange) and `src/core/SolverRK.ts` (`RK4`) are exported but not used by `UVASimulator`. The repo's agent notes that
mention "4th order Runge-Kutta" and "UVA/Hovorka" describe these and the unused LT1 models (`Cambridge.ts`,
`CambridgeJacobs2015.ts`, `Deichmann2021.ts`, `RoyParker2007.ts`).

There are **no tests** for the UVA path in `test/`.

---

## 8. Nightscout coupling

All in `src/ns/`. Authentication: header `api-secret` = SHA-1 hex of the API secret (`setupParams.ts`). For HTTPS the
agent is created with `rejectUnauthorized: false` (certificate checking off).

**Reads** (`downloads.ts`, `client.ts`, `src/load-activity.ts`):

| Call | Endpoint |
|---|---|
| `downloadNightscoutEntries` | `GET /api/v1/entries/sgv.json[?count=N]` |
| `downloadNightscoutTreatments` | `GET /api/v1/treatments.json[?count=N]` |
| `downloadNightscoutProfiles` | `GET /api/v1/profile.json[?count=N]` |
| `loadActivity` | `GET /api/v1/activity/[?find[created_at][$gte]=<UTC>]` |

`count` may not exceed 3000. `downloads()` fetches the three in sequence.

**Writes** (`uploads.ts`, `delete.ts`):

| Call | Endpoint | Body |
|---|---|---|
| `uploadEntries` | `POST /api/v1/entries/` | `{ sgv, direction, type: 'sgv', date, dateString }` |
| `uploadTreatments` | `POST /api/v1/treatments/` | a Temp Basal or Meal Bolus treatment plus `mills`, `utcOffset: 0` |
| `uploadNotes` | `POST /api/v1/treatments/` | `{ type: 'Note', notes }` |
| `uploadLogs` | `POST /api/v1/treatments/` | the whole `SimulationResult` plus `type: 'logs'`, `date`, `dateString` |
| `uploadActivity` | `POST /api/v1/activity/` | `{ steps?, heartRate?, created_at }` |
| `uploadDeviceStatus` | `POST /api/v1/devicestatus/` | `{ created_at, openaps: { openaps: { iob, basaliob, bolusiob, time }, suggested: { COB, timestamp } } }` |
| `deleteDeviceStatus` | `DELETE /api/v1/devicestatus/?find[created_at][$lte]=<date>` | removes old device status |

**Record shapes understood** (`src/core/types.ts` lines 120-199):

- Entries: `{ mills, sgv }` (mg/dL).
- Treatments by `eventType`:
  - `Meal Bolus`, `Bolus`, `Correction Bolus`, `Bolus Wizard`, `Carb Correction`, `Surprise Meal`, `SMB`: fields
    `insulin` (U), `carbs` (g), `created_at`, optional `absorptionDuration` (min). All seven are treated identically.
  - `Temp Basal`: `rate` (U/h, absolute), `duration` (min), `durationInMilliseconds`, `created_at`. Percent-type temp
    basals and the `absolute` field are not read.
  - `Profile Switch`: `duration`, `profileJson` (string with `basal`), `percentage`.
  - `Temporary Override`: `duration`, `insulinNeedsScaleFactor`.
  - `Announcement`: `notes` free text, parsed for long-acting insulin, cortisone, alcohol and beer (sections 2.4, 5).
  - Extended/combo boluses and any other event type: ignored.
- Profiles: `{ startDate, defaultProfile, store: { <name>: { basal: number | [{ time, value }] } } }`. **Only basal is
  read.** ISF, CR, DIA, targets and timezone in the Nightscout profile are ignored; the simulated person's ISF, CR,
  DIA and TP come from the `patient` object (CGMSIM's own settings).

**Pump mode:** `pumpEnabled = true` adds the profile basal with temp basals, profile switches and overrides (section
2.3) and uses pump basal + bolus for liver suppression. Long-acting announcements still act if present. This is how a
DIY loop (AAPS, Loop, OpenAPS) "treats" the simulated person: it reads the simulated SGV from Nightscout, uploads temp
basals and SMBs, and the simulator reads them back.

**Adapters** (`adapters.ts`): `toCoreTreatment(s)`, `toCoreGlucoseEntry(ies)`, `toCorePatient`, `toCoreBasalProfile`
convert the Nightscout shapes to the `Core*` types for `simulateGlucose`. In `simulateGlucose`, `stepsLast24h`,
`heartRateAvg` and `durationMinutes` are accepted but unused, a basal profile is reduced to whole-hour entries, and
`targetTime` only labels the result: the maths still uses `Date.now()`.

---

## 9. Licence, version, activity, tests, stated limitations

- **Licence:** `package.json` says `"license": "ISC"`. The repo's `LICENSE` file is the **Apache License 2.0** text
  (there since the first commit, 2022-03-20; copyright placeholder never filled in), now headed by an acknowledgment
  that the LT1-derived code is MIT (`src/lt1/LICENSE.md`, Heiko Peuscher et al.). The two statements disagree; check
  before relying on "ISC".
- **Version:** 0.14.0 (npm `@lsandini/cgmsim-lib`). The latest git tag is 0.14.0.
- **Activity:** 575 commits from 2022-03-20 to 2026-11-03. Recent work (October-November 2026, Nicola Febbrari): split
  into `core`/`ns`, SMB event type, per-meal `absorptionDuration`, deterministic carb split, COB changes. The project
  is by Lorenzo Sandini and Nicola Febbrari.
- **Tests:** Jest with `ts-jest`; 21 test files in `test/`.
  - Value snapshots (`test/__snapshots__/*.snap`) for each curve and for multi-hour closed runs of `simulator` at
    5-minute steps with fake timers (for example "start from 250 13:00Z and tou 14u + bolus 8U @14:00").
  - **Image snapshots** (`test/__image_snapshots__/*.png`, `jest-image-snapshot`): curves plotted with d3 and compared
    pixel-wise (glargine, detemir, degludec, Toujeo, cortisone, alcohol, bolus, carbs old-vs-new, physical ISF, four
    simulator scenarios).
  - Property-style checks: activity non-negative, peak is the maximum, carb triangle conserves mass, carb split
    deterministic and within range.
  - Coverage threshold in `jest.config.js`: 60% of lines (the repo's `AGENTS.md` says 80%).
  - These are regression tests. There is **no validation against clinical or published data**, and none for the UVA
    path.
- **Limitations stated by the authors** (docs):
  - the simulation "cannot predict individual response to treatment", "cannot replace traditional patient/caregiver
    education", and "does not depict 100% realistically human physiology"; it is "work in progress";
  - v2.6 docs: "the goal of this simulation is not even to try to match reality";
  - v3 admin "Model" page: CGMSIM is a "very simplified model of human physiology", not precise or validated; the
    UVA/Padova option is for testing only;
  - no global model was achieved for long-acting insulins; the liver cycle may not fit children; noise settings are
    empirical.

---

## 10. Simplifications and oddities a physiologist would question

Physiology:

1. **Glucose effect independent of glucose level.** Every term is added linearly to the last value (`sgv.ts` lines
   88-94). One unit lowers glucose by ISF whether glucose is 60 or 350.
2. **No insulin-independent uptake and no renal clearance.** Nothing removes glucose except insulin; nothing limits
   hyperglycaemia except the clamp at 400 (`sgv.ts` line 96).
3. **No hypoglycaemia counter-regulation.** The floor is a hard clamp at 40 mg/dL; insulin "debt" below 40 is discarded
   each step, so recovery from the floor starts the moment the net rate turns positive.
4. **EGP expressed through ISF/CR.** Liver output in grams is converted to mg/dL as if it were eaten carbohydrate
   (`liver.ts` lines 41-45). Basal requirement becomes a function of weight and CR only (0.12 x weight / CR U/h before
   suppression), and changing ISF during exercise does not change the liver term (base ISF is used).
5. **Insulin suppression of EGP uses instantaneous subcutaneous "activity"** relative to a fixed 0.01 U/kg/h, with
   hand-set Hill constants (0.65, 2.0, 1.5; `liver.ts` lines 4-17) and no source. EGP can never fall below 35% of base,
   and never responds to glucose.
6. **Dawn phenomenon as a +/-20% sine on EGP** peaking at exactly 06:00 local (`sinus.ts`), same for everyone; no
   circadian change of ISF.
7. **One activity curve shape for everything**: rapid analogues, pump basal, glargine, detemir, degludec, NPH,
   cortisone and alcohol all use the Loop/oref exponential curve with different peak and duration (`drug.ts`,
   `utils.ts`). Long-acting analogues therefore have a marked peak (1.5-1.7 x mean) and zero activity at injection;
   degludec has a fixed 42 h duration regardless of dose.
8. **Extra 15-minute linear ramp** on every curve (`utils.ts` lines 47-50) removes 0.7-1.4% of each dose and departs
   from the published curve.
9. **Bolus tail cut at 300 minutes** whatever the DIA (`bolus.ts` line 30).
10. **Carb absorption is two triangles**, with a seeded random fast fraction; no gastric emptying, no meal-size or
    fat/protein effect, no bioavailability factor, and the 15 g fast floor and 90-150 min clamps are hand-set
    (`carbs.ts` lines 5-9, 119-123).
11. **Carb effect uses the exercise-adjusted ISF** (`simulator.ts` line 83): after exercise, the same meal raises
    glucose *more* (ISF up means ISF/CR up, with CR left unchanged). The usual ISF/CR reasoning keeps the rise per gram
    constant, and exercise physiology would if anything lower it.
12. **Cortisone is an ISF-independent glucose source** of 9 mg/dL per mg (`cortisone.ts` line 21, `sgv.ts` line 92),
    not insulin resistance.
13. **Alcohol only scales EGP, only after "washout"**, and because the record expires at `duration` while the effect
    starts at `washout`, 3 or more drinks have no effect and 1 drink's effect is cut off near its peak (`alcohol.ts`
    lines 20-33, `drug.ts` lines 49-52, 130).
14. **Exercise effects are per-record sums** (`heartRate.ts` lines 29-50): the ISF change scales with how often heart
    rate is uploaded. The 60-75% branch has no floor, so records older than 240 min contribute negative values. The
    steps term jumps from 0 to 0.167 when the ratio crosses 1, and the weekly average is divided by 28 where the docs
    say 6 periods a day (`steps.ts` lines 7, 25-42).
15. **In pump mode, long-acting insulin lowers glucose but does not suppress the liver** (`simulator.ts` lines 100,
    122).

Numerics and sensor:

16. **No sensor model**: no interstitial lag, no noise, no drift, no calibration error (section 6). The UVA path even
    skips the model's own `Gs` lag and reports plasma glucose (`UVAsimulator.ts` line 139).
17. **No noise in the library**; the Perlin noise described in the docs was removed from this code in 2022 and, where
    still used, is applied elsewhere. When it was here it was smooth (autocorrelated) but regenerated per day.
18. **`Math.floor` on every step with the integer SGV as the only state** (`sgv.ts` line 88): the fractional part is
    lost each step, a bias of about -0.5 mg/dL per step, roughly -6 mg/dL per hour at 5-minute steps (about a sixth of
    the unsuppressed liver term in my 80 kg example).
19. **Rate at "now" times the whole gap** (`sgv.ts` lines 79-83): after a pause of N minutes the current rate is
    extrapolated over all N minutes; boluses or meals whose action fell inside the gap are mis-weighted.
20. **Wall-clock driven**: every function calls `Date.now()`; the simulation cannot be run faster than real time or
    for a past time without faking the clock (the tests do exactly that).
21. **Temp basal overlap**: the earliest-started temp basal that covers a time step wins (`pump.ts` lines 109-136,
    192), there is no truncation by a later temp basal that has a rate, zero-duration cancel records are filtered out,
    and permanent profile switches (duration 0) are ignored. Closed-loop systems that replace a running temp basal
    every 5 minutes would be read with stale rates. I inferred this from the code; the repo's pump tests do not cover
    overlapping temp basals with different start times in a way I checked.
22. **Profile times read as UTC** (`pump.ts` lines 6, 155), while the liver sine uses the patient's timezone.
23. **COB and glucose effect use different fast-absorption times** when `CARBS_ABS_TIME < 360` (`carbs.ts` lines
    119-122 against 169-172).
24. **UVA wrapper input matching is fragile**: boluses are delivered only if they are at most 5 minutes old and their
    rounded minute coincides with an integration time point; long-acting insulin is passed through two absorption
    models in series (the CGMSIM curve, then the UVA subcutaneous compartments); meals are always spread over 15
    minutes (`UVAsimulator.ts` lines 60-125).
25. **Licence metadata disagrees** (ISC in `package.json`, Apache-2.0 in `LICENSE`), and the TypeDoc in `doc/` is for
    v0.4.0.
