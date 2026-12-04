# Insulin and carbohydrate physiology for a bench-test T1D patient simulator: verified findings

Purpose: source material for a documented, re-implementable simulation model of a person with type 1 diabetes,
used only to bench-test automated insulin delivery (AID) software. Never for treatment decisions.

How to read this file

- A number in square brackets, e.g. [24], points at the numbered reference list at the end.
- **Verification levels.** "Verified" means I read the value in the cited source during this research (source code,
  PubMed abstract, PMC full text, or an FDA label on DailyMed). Where the primary paper was paywalled and the value
  was read in a named secondary source (open-source re-implementation, review), the text says "via [n]".
- **UNVERIFIED** marks anything I could not confirm in a source I actually read (recalled from memory, or the
  primary text was not accessible). Treat those as leads, not facts.
- **DERIVED HERE** marks my own arithmetic or numerical integration. Not literature values.
- All formulas are plain text. `exp()` is the natural exponential, `ln()` the natural log, `^` is power.
- Code was read on 2026-12-04; branch or tag is given with each path.

---

## A. Insulin action curves used by real AID systems

### A1. The exponential model (Loop, oref0/OpenAPS, AndroidAPS, Trio)

**Origin.** Dragan Maksimovic (GitHub @dm61) in LoopKit/Loop issue #388, comment of 2017-07-26 [1]. The first-pass
fits (2017-07-06, same issue) were to Novo Nordisk clamp curves digitised from the Fiasp EMA assessment report
(Figure 2), by @elnjensen. The final closed form is exact (no approximation) and was adopted by Loop [8], then by
oref0 [2] and AndroidAPS [16][17].

**Parameters**

- `td` = duration of insulin action (DIA), minutes. Activity and IOB are both exactly 0 at t = td.
- `tp` = time of peak activity, minutes. Constraint: td > 2*tp.
- `t` = minutes since the bolus.

**Formulas (identical in [1], [2], [8], [16], [17])**

```
tau = tp * (1 - tp/td) / (1 - 2*tp/td)            [min]   time constant of the exponential decay
a   = 2 * tau / td                                 [-]     rise-time factor
S   = 1 / (1 - a + (1 + a) * exp(-td/tau))         [-]     auxiliary scale factor

activity(t) = (S / tau^2) * t * (1 - t/td) * exp(-t/tau)                 [1/min]  fraction of the dose acting per minute
IOB(t)      = 1 - S * (1 - a) * ( (t^2 / (tau*td*(1 - a)) - t/tau - 1) * exp(-t/tau) + 1 )   [-]  fraction of dose remaining

for t <= 0:  IOB = 1, activity = 0      for t >= td:  IOB = 0, activity = 0
```

Multiply both by the dose in units (U): activity becomes U/min, IOB becomes U. `activity(t) = -d IOB(t)/dt`, and the
integral of activity from 0 to td is 1.

**Worked constants (DERIVED HERE from the formulas above)**

| tp (min) | td (min) | tau (min) | a | S | peak activity (% of dose per min) | IOB fraction at 60 / 120 / 180 / 240 min |
|---|---|---|---|---|---|---|
| 75 | 300 | 112.50 | 0.7500 | 2.6911 | 0.614 | 0.764 / 0.411 / 0.159 / 0.033 |
| 75 | 360 | 101.79 | 0.5655 | 2.0830 | 0.571 | 0.779 / 0.450 / 0.208 / 0.073 |
| 65 | 360 | 83.37 | 0.4632 | 1.7975 | 0.632 | 0.738 / 0.389 / 0.163 / 0.052 |
| 55 | 300 | 70.92 | 0.4728 | 1.8227 | 0.750 | 0.668 / 0.288 / 0.088 / 0.015 |
| 55 | 360 | 67.10 | 0.3728 | 1.5782 | 0.720 | 0.681 / 0.314 / 0.115 / 0.032 |
| 45 | 360 | 52.50 | 0.2917 | 1.4091 | 0.854 | 0.598 / 0.226 / 0.067 / 0.015 |
| 29 | 300 | 32.48 | 0.2165 | 1.2761 | 1.298 | 0.375 / 0.070 / 0.009 / 0.001 |
| 75 | 480 | 92.05 | 0.3835 | 1.6026 | 0.530 | 0.794 / 0.488 / 0.259 / 0.121 |

**Presets, by system (verified in source)**

| System | Preset | Peak tp | Duration td | Extra delay | Source |
|---|---|---|---|---|---|
| Loop (LoopKit dev) | rapidActingAdult | 75 min | 360 min | 10 min | [9] |
| Loop | rapidActingChild | 65 min | 360 min | 10 min | [9] |
| Loop | fiasp | 55 min | 360 min | 10 min | [9] |
| Loop | lyumjev | 55 min | 360 min | 10 min | [9] |
| Loop | afrezza | 29 min | 300 min | 10 min | [9] |
| oref0 | "rapid-acting" | 75 min (custom 50–120 if `useCustomPeakTime`) | profile DIA, forced >= 5 h | none | [2][3] |
| oref0 | "ultra-rapid" | 55 min (custom 35–100) | profile DIA, forced >= 5 h | none | [2][3] |
| AndroidAPS 3.3.2.1 | Rapid-Acting Oref | 75 min | profile DIA, >= 5 h | none | [16] |
| AndroidAPS 3.3.2.1 | Ultra-Rapid Oref | 55 min | same | none | [16] |
| AndroidAPS 3.3.2.1 | Lyumjev | 45 min | same | none | [16] |
| AndroidAPS 3.3.2.1 | Free-Peak Oref | user setting | same | none | [16] |
| AndroidAPS master (4.x) | OREF_RAPID_ACTING / ULTRA_RAPID / LYUMJEV / FREE_PEAK | 75 / 55 / 45 / 50 (default) min | td floored at 300 min, tp clamped to [1, td/2 - 1] | none | [17] |

Notes on each implementation

- **Loop delay.** `ExponentialInsulinModel` takes `delay` (default 600 s). The curve is evaluated at `t - delay`;
  before the delay 100 % remains. `effectDuration = actionDuration + delay`, so the Loop adult model runs
  360 + 10 = 370 min ("6 h 10 min"; `InsulinMath.defaultInsulinActivityDuration` = 6 h + 10 min) [8][11].
- **Loop DIA is fixed** by the preset (6 h, Afrezza 5 h); it is not a user setting in Loop 2.x/3.x [9].
- **Minimum DIA 5 h.** oref0 `lib/iob/total.js` forces DIA up to 5 h for the two exponential curves
  (`requireLongDia`, `tdMin 300`) and to at least 3 h for any curve [3]. AndroidAPS `HardLimits`: DIA 5.0–9.0 h
  (pregnant profile 5–10 h), peak 35–120 min [18].
- **Why 65 min for children in Loop:** rationale not found in a source. UNVERIFIED.
- **dm61's starting advice** in the issue: tp 75 min and td 5 h for Novolog, tp 55 min and td 5 h for Fiasp;
  fits "look reasonable" with td = 360; suggested peak ranges 50–80 (rapid) and 40–60 (Fiasp) [1].
- **First-pass forms** in the issue, before the closed form [1]: activity proportional to `t^n * exp(-n*t/tau)`,
  Novolog tau 75 min, n 1.5; Fiasp tau 55 min, n 1, giving Fiasp `IOB(t) = (t/55 + 1) * exp(-t/55)`.

### A2. oref0 bilinear curve (the original OpenAPS triangle)

Source: `openaps/oref0` master, `lib/iob/calculate.js`, function `iobCalcBilinear` [2]. Selected when
`profile.curve` is `bilinear` (the code default when `curve` is undefined; the profile default written by
`lib/profile/index.js` is `rapid-acting` [5]).

```
default_dia = 3.0 h      peak = 75 min      end = 180 min      (shape defined for a 3 h DIA, then time-scaled)
timeScalar      = default_dia / dia                      [-]    dia = profile DIA in hours (>= 3)
scaled_minsAgo  = timeScalar * minsAgo                   [min]

activityPeak = 2 / (dia * 60)                            [1/min]   peak of a triangle with area 1
slopeUp      = activityPeak / peak                       [1/min^2]
slopeDown    = -activityPeak / (end - peak)              [1/min^2]

if scaled_minsAgo < 75:
    activity = insulin * slopeUp * scaled_minsAgo                                   [U/min]
    x1  = scaled_minsAgo/5 + 1
    IOB = insulin * (-0.001852*x1^2 + 0.001852*x1 + 1.000000)                       [U]
else if scaled_minsAgo < 180:
    activity = insulin * (activityPeak + slopeDown * (scaled_minsAgo - 75))         [U/min]
    x2  = (scaled_minsAgo - 75)/5
    IOB = insulin * (0.001323*x2^2 - 0.054233*x2 + 0.555560)                        [U]
else: activity = 0, IOB = 0
```

So the activity is a triangle peaking at 75 min x (dia/3) and ending at dia. IOB fraction for DIA 3 h at
60 / 75 / 120 / 180 min = 0.711 / 0.556 / 0.175 / 0.000; for DIA 5 h at 60 / 120 / 180 / 240 min =
0.891 / 0.589 / 0.255 / 0.059 (DERIVED HERE).

### A3. Walsh curves (Loop v1, GlucoDyn)

Source: `LoopKit/LoopKit` dev, `LoopKit/InsulinKit/WalshInsulinModel.swift` [10]; originally
`Perceptus/GlucoDyn`, `js/glucodyn/algorithms.js` (same polynomials, in percent) [15]. The LoopKit comment
describes them as 4th-order polynomial fits of John Walsh's IOB curve plots, first seen in GlucoDyn.

`m` = minutes since the dose (after Loop's 10-minute delay), rescaled: `m = t * nearestModeledDuration / actionDuration`,
where nearestModeledDuration is 3, 4, 5 or 6 h (DIA < 3 h uses the 3 h curve, > 6 h the 6 h curve, otherwise rounded).
Fraction of insulin remaining:

```
3 h:  IOB = -3.2030e-9*m^4 + 1.354e-6*m^3 - 1.759e-4*m^2 + 9.255e-4*m + 0.99951
4 h:  IOB = -3.310e-10*m^4 + 2.530e-7*m^3 - 5.510e-5*m^2 - 9.086e-4*m + 0.99950
5 h:  IOB = -2.950e-10*m^4 + 2.320e-7*m^3 - 5.550e-5*m^2 + 4.490e-4*m + 0.99300
6 h:  IOB = -1.493e-10*m^4 + 1.413e-7*m^3 - 4.095e-5*m^2 + 6.365e-4*m + 0.99700
IOB = 1 for m <= 0;  IOB = 0 for m >= duration.   activity(t) = -d IOB/dt (differentiate the polynomial).
```

IOB fraction at 60 / 120 / 180 / 240 min (DERIVED HERE): 3 h: 0.673 / 0.253 / 0.001 / 0; 4 h: 0.797 / 0.466 /
0.179 / 0.007; 5 h: 0.866 / 0.587 / 0.319 / 0.132; 6 h: 0.916 / 0.697 / 0.452 / 0.249. Peak activity falls near
61, 98, 112 and 136 min for the 3, 4, 5 and 6 h curves.

How Walsh derived the curves printed in "Pumping Insulin": Walsh 2014 [71] says the curvilinear decline is largely
based on the Mudaliar aspart clamp study [39]; the exact derivation is not described there. UNVERIFIED beyond that.

### A4. Basal and temp-basal insulin; what IOB and activity mean

**Meaning and units (all three systems).** IOB is *net* insulin on board, in units (U): insulin still to act from
boluses plus the difference between delivered basal and the scheduled (profile) basal. Scheduled basal alone
contributes zero IOB by definition; a zero temp makes IOB negative. Activity is the rate at which that net insulin
is acting, in U/min; multiplied by ISF it is the expected glucose fall per minute.

**oref0** (`lib/iob/history.js`, end of `calcTempTreatments`, and `lib/iob/total.js`) [4][3]

```
temp basals are first split at 30-minute and basal-schedule boundaries
currentRate     = profile basal at that time [U/h]  (multiplied by sensitivityRatio when autosens or an
                  exercise-mode temp target applies: sensitivityRatio = c / (c + target_bg - normalTarget),
                  c = halfBasalTarget - normalTarget = 160 - 100 = 60 mg/dL)
netBasalRate    = temp.rate - currentRate                        [U/h]
tempBolusSize   = +0.05 U  (or -0.05 U when netBasalRate < 0)
netBasalAmount  = round(netBasalRate * duration * 10 / 6) / 100  [U]   duration in minutes
tempBolusCount  = round(netBasalAmount / tempBolusSize)
tempBolusSpacing = duration / tempBolusCount                     [min]
micro-bolus j is placed at  start + j * tempBolusSpacing,  j = 0 .. tempBolusCount - 1
```

Each micro-bolus then goes through the same curve as a bolus. In `total.js`, treatments below 0.1 U are counted as
`basaliob` / `netbasalinsulin`, larger ones as `bolusiob`. Outputs: `iob` (3 decimals, U), `activity` (4 decimals,
U/min), `basaliob`, `bolusiob`, `netbasalinsulin`, `bolusinsulin`.

**Loop** (`LoopKit/InsulinKit/InsulinMath.swift`) [11]

```
dose with duration <= 1.05 * delta (delta = 5 min):   IOB = netBasalUnits * percentEffectRemaining(time - doseStart)
longer dose:  split into segments of length delta;
              segment share = (min(segStart + delta, doseDuration) - segStart) / doseDuration
              IOB = netBasalUnits * sum( share * percentEffectRemaining(time - segStart) )
glucoseEffect(time) = netBasalUnits * (-ISF) * (1 - percentEffectRemaining(...))     [mg/dL]  ISF at dose start
```

`netBasalUnits` for a temp basal = (delivered rate - scheduled basal rate) x hours; this lives in `DoseEntry`,
which I did not open. UNVERIFIED at source level.

**AndroidAPS.** The bolus formula is in [16][17]. The temp-basal conversion (my recollection: 5-minute
micro-boluses of netBasalRate x 5/60 U through the same curve) was not opened. UNVERIFIED.

### A5. From insulin to predicted glucose; carbohydrate absorption in each system

#### oref0 / OpenAPS (`lib/determine-basal/determine-basal.js`, `cob.js`, `lib/meal/total.js`, `lib/profile/index.js`) [5][6][7]

Symbols: `sens` = ISF, mg/dL per U. `carb_ratio` = g per U. `csf = sens / carb_ratio`, mg/dL per g.
`activity` in U/min. One tick = 5 min.

```
bgi               = round(-activity * sens * 5, 2)          [mg/dL per 5 min]  blood glucose impact of insulin
minDelta          = min(delta, short_avgdelta)              [mg/dL per 5 min]
deviation         = round(30/5 * (minDelta - bgi))          [mg/dL per 30 min]
naive_eventualBG  = round(bg - iob * sens)                  [mg/dL]
eventualBG        = naive_eventualBG + deviation
ci                = round(minDelta - bgi, 1)                [mg/dL per 5 min]  carb impact now

maxCarbAbsorptionRate = 30 g/h      maxCI = round(30 * csf * 5/60, 1)   (ci is capped at maxCI)
remainingCATimeMin = 3 h (divided by sensitivityRatio)      assumedCarbAbsorptionRate = 20 g/h
remainingCATime    = remainingCATimeMin + 1.5 * lastCarbAge/60          [h]   lastCarbAge in min
totalCI            = max(0, ci/5 * 60 * remainingCATime/2)              [mg/dL]
totalCA            = totalCI / csf                                      [g]
remainingCarbs     = min(remainingCarbsCap, max(0, mealCOB - totalCA - carbs*remainingCarbsIgnore))  [g]
remainingCIpeak    = remainingCarbs * csf * 5/60 / (remainingCATime/2)  [mg/dL per 5 min]
cid                = min(remainingCATime*60/5/2, max(0, mealCOB*csf/ci)) [5-min ticks]

per tick n (IOB prediction):
  predBGI   = round(-iobTick.activity * sens * 5, 2)
  predDev   = ci * (1 - min(1, n/(60/5)))                   deviation decays linearly to 0 over 60 min
  IOBpredBG = previous + predBGI + predDev
per tick n (COB prediction):
  predCI      = max(0, max(0, ci) * (1 - n/max(cid*2, 1)))  observed carb impact decays linearly over 2*cid
  intervals   = min(n, remainingCATime*12 - n)
  remainingCI = max(0, intervals/(remainingCATime/2*12) * remainingCIpeak)   triangle ("/\" shape) for the rest
  COBpredBG   = previous + predBGI + min(0, predDev) + predCI + remainingCI
per tick n (UAM prediction, up to 48 points):
  predUCIslope = max(0, uci + n*slopeFromDeviations)
  predUCImax   = max(0, uci * (1 - n/max(3*60/5, 1)))       unannounced impact gone within 3 h
  predUCI      = min(predUCIslope, predUCImax)
  UAMpredBG    = previous + predBGI + min(0, predDev) + predUCI
  slopeFromDeviations = min(slopeFromMaxDeviation, -slopeFromMinDeviation/3)
zero-temp prediction (ZTpredBG) uses iobWithZeroTemp.activity instead.
```

Carbs on board (`cob.js`, `meal/total.js`) [7]: carbs are "absorbed" by observed deviations, not by a fixed curve.

```
per 5 min:  bgi       = round(-iob.activity * sens * 5 * 100)/100
            deviation = delta - bgi
            ci        = max(deviation, currentDeviation/2, profile.min_5m_carbimpact)
            absorbed  = ci * carb_ratio / sens                [g]
carbs older than 6 h are ignored;  mealCOB = min(maxCOB, mealCOB);  zeroed when currentDeviation is null or maxDeviation is 0.
```

Profile defaults [5]: `min_5m_carbimpact` 8 mg/dL per 5 min (the code comment equates this to 24 g/h at a CSF of
4 mg/dL per g), `maxCOB` 120 g, `remainingCarbsCap` 90 g, `remainingCarbsFraction` 1.0, `autosens_max` 1.2,
`autosens_min` 0.7, `enableUAM` true, `curve` "rapid-acting", `insulinPeakTime` 75, `useCustomPeakTime` false.
Profile DIA must be > 1 h; ISF < 5 mg/dL per U is rejected.

#### AndroidAPS [19][20]

Same oref logic ported to Kotlin. Tag 3.3.2.1 `workflow/.../iob/IobCobOref1Worker.kt` (and `IobCobOrefWorker.kt`):
`bgi = -iob.activity * sens * 5`; `deviation = delta - bgi`; `ci = max(deviation, totalMinCarbsImpact)`;
`this5MinAbsorption = ci * IC / sens` (g). Defaults: `min_5m_carbimpact` 8.0 (SMB) and 3.0 (AMA), both range 1–12
mg/dL per 5 min; `maxCOB` 120 g; `remainingCarbsCap` 90 g; absorption cut-off / max absorption time 6 h (range
4–10 h). Hard limits: ISF 2–1000 mg/dL per U, IC 2–100 g/U (pregnant 0.3–100), carbs max 400 g, carb duration
max 10 h [18].

#### Loop (`LoopKit/CarbKit/CarbMath.swift`, `CarbStore.swift`; `InsulinMath.swift`) [11][12][13][14]

Insulin effect: `glucoseEffect = netBasalUnits * (-ISF) * (1 - percentEffectRemaining(t))`, sampled every 5 min.

Carb effect: `effect(t) = (ISF / CR) * grams * fractionAbsorbed((t - delay) / absorptionTime)`, with
`defaultEffectDelay` = 10 min. `x` below is the fraction of the absorption time elapsed (0..1).

```
Linear:            absorbed(x) = x                                  rate = 1
Parabolic          absorbed(x) = 2*x^2                 for x <= 0.5      rate = 4*x
 ("Scheiner",      absorbed(x) = -1 + 2*x*(2 - x)      for 0.5 < x < 1   rate = 4 - 4*x
  from GlucoDyn)
Piecewise linear   percentEndOfRise = 0.15, percentStartOfFall = 0.5, scale = 2 / (1 + 0.5 - 0.15) = 1.4815
 (Loop default)    absorbed(x) = 0.5*scale*x^2/0.15                               for x < 0.15      rate = scale*x/0.15
                   absorbed(x) = scale*(x - 0.075)                                for 0.15 <= x < 0.5   rate = scale
                   absorbed(x) = scale*(0.425 + (x-0.5)*(1 - 0.5*(x-0.5)/0.5))    for 0.5 <= x < 1  rate = scale*(1-x)/0.5
(rate is per unit of normalised time; grams per minute = grams * rate / absorptionTime[min])
```

Constants: `defaultAbsorptionTime` 3 h, `maximumAbsorptionTimeInterval` 10 h, `defaultAbsorptionTimeOverrun` 1.5
(the model is run over 1.5 x the entered absorption time), `defaultEffectDelay` 10 min [12]. `CarbStore`:
default model `.nonlinear` = piecewise linear with overrun 1.5; `.adaptiveRateNonlinear` uses overrun 1.0 [13].
Dynamic absorption: observed carb effect = glucose change not explained by insulin ("insulin counteraction
effects") divided by CSF; clamped between a minimum (grams/maxAbsorptionTime) and the entered grams [12].

Default absorption-time presets: Loop 3.x `(fast 30 min, medium 3 h, slow 5 h)` (`LoopCore/LoopCoreConstants.swift`,
dev, main, v3.2.3, v3.4.4); Loop 2.2.9 `(fast 2 h, medium 3 h, slow 4 h)` (`LoopCore/LoopSettings.swift`) [14].

GlucoDyn [15]: `deltaBGC = sensf/cratio * camount * cob(g, ct)` with the Scheiner curve above; insulin via the Walsh
polynomials.

---

## B. Insulin pharmacokinetics and pharmacodynamics from clamp studies

Definitions used in the clamp literature: onset of appearance = first measurable rise in serum insulin; t early
50 % Cmax / t late 50 % Cmax = times the concentration crosses half its peak on the way up / down; tmax = time of
peak concentration; GIR = glucose infusion rate needed to hold glucose steady (the pharmacodynamic signal);
tGIRmax = time of peak effect; early / late t50 % GIRmax likewise; AUC GIR = total effect (mg/kg).

### B1. Rapid-acting analogues (lispro, aspart, glulisine) and regular human insulin

| Quantity | Value | Conditions | Source |
|---|---|---|---|
| Aspart onset of appearance | 11.2 min | 52 T1D, 0.2 U/kg s.c., 12 h clamp | [24] |
| Aspart t early 50 % Cmax | 31.6 min | same | [24] |
| Aspart tmax | 69.7 min | same | [24] |
| Aspart Cmax | 324.4 pmol/L | same | [24] |
| Aspart early t50 % GIRmax | 46.1 min | same | [24] |
| Aspart tGIRmax | 135.2 min | same | [24] |
| Aspart GIRmax | 7.1 mg/kg/min | same | [24] |
| Aspart AUC GIR 0–2 h / 0–12 h | 502.2 / 1404.7 mg/kg | same | [24] |
| Aspart, label | tmax 40–50 min (regular 80–120); Cmax 82 vs 36 mU/L; max effect 1–3 h; duration 3–5 h | 0.15 U/kg | [64] |
| Aspart vs regular, by site (GIR Tmax) | abdomen 94 vs 173 min; deltoid 111 vs 192; thigh 145 vs 193 | healthy, 0.2 U/kg | [39] |
| Aspart vs regular, by site (insulin Tmax) | 52 vs 109; 54 vs 98; 60 vs 107 min | same | [39] |
| Aspart vs regular Cmax | 501 vs 260; 506 vs 252; 422 vs 220 pmol/L | same | [39] |
| Lispro, label | peak serum 30–90 min (regular 50–120 min); 20 U clamp: tmax 1.0 h, time of max effect median 2.4 h (0.5–4.7), GIRmax 559 mg/min, GIR AUC 126 g | 0.1–0.4 U/kg | [63] |
| Lispro vs URLi younger adults | lispro onset of appearance 6.84 min, early 50 % tmax 29.0 min, onset of action 31.0 min, early 50 % tRmax 47.3 min, duration of action 342 min | T1D, 15 U | [29] |
| Lispro by dose | 8 / 30 / 90 U: tGIRmax 112 / 149 / 192 min; end of action 301 / 435 / 589 min; onset (10 % GIRmax) 21–38 min; tmax 73–95 min | 30 T1D | [42] |
| Glulisine, label | tmax 60 min (40–120) vs 120 (60–239) regular; Cmax 83 vs 50 µU/mL | T1D, 0.15 U/kg | [65] |
| Glulisine | Cmax about twice regular's in about half the time | review | [33] |
| Three analogues compared | 50 % of exposure at 123–131 min; 50 % of glucose infused at 183–186 min | healthy, 0.15 U/kg | [41] |
| Aspart vs lispro | no difference in tmax, t50 % or effect | 24 T1D | [32] |
| Regular human insulin, label | s.c. peak serum 36–150 min (0.05–0.4 U/kg); 12 U in T1D: median peak about 2 h (20 min–6 h) | | [69] |
| Regular U-100 / U-500, 50 and 100 U | duration of action 18.3–21.5 h | obese healthy | [45] |

Home 2012 [35]: the three analogues are equally effective; glulisine shows a slightly faster onset in some
studies. Becker 2007 [34] (glulisine vs lispro early action) has no abstract; details UNVERIFIED. Regular insulin
s.c. onset "about 30 min" is the usual textbook figure; not captured from the label text I read. UNVERIFIED.

### B2. Ultra-rapid insulins

**Faster aspart (Fiasp)**

| Quantity | Faster aspart | Aspart | Source |
|---|---|---|---|
| Onset of appearance | 4.9 min | 11.2 min | [24] |
| t early 50 % Cmax | 20.7 min | 31.6 min | [24] |
| tmax | 62.9 min | 69.7 min | [24] |
| Early t50 % GIRmax | 38.3 min | 46.1 min | [24] |
| tGIRmax | 124.3 min | 135.2 min | [24] |
| GIRmax | 7.2 mg/kg/min | 7.1 | [24] |
| AUC GIR 0–2 h | 554.5 mg/kg | 502.2 | [24] |
| AUC GIR 0–12 h | 1375.2 mg/kg | 1404.7 | [24] |

Pooled analysis, 218 T1D, 0.2 U/kg, differences faster aspart minus aspart [25]: onset of appearance -4.9 min;
t early 50 % Cmax -9.5; tmax -7.3; t late 50 % Cmax -12.2; onset of action -4.9; t early 50 % GIRmax -9.5;
tGIRmax -10.5; t late 50 % GIRmax -14.3 min; early exposure (0–30 min) x 2.01; early effect (AUC GIR 0–30 min)
x 1.74; total exposure and effect equal. Absolute pooled values are not reported.

In pumps (CSII bolus 0.15 U/kg on basal 0.02 U/kg/h, 48 T1D) [27]: t early 50 % GIRmax 41.1 vs 52.3 min; t late
50 % GIRmax 214.7 vs 238.7 min; AUC GIR 0–30 min 24.9 vs 11.4 mg/kg. Review figures for CSII [26]: t early 50 %
Cmax 11.8 min earlier, t late 50 % Cmax 35.4 min earlier, t late 50 % GIRmax 24.0 min earlier.

Fiasp label, 46 T1D [66]:

| Dose | First measurable effect | Peak effect | Return to baseline | AUC GIR |
|---|---|---|---|---|
| 0.1 U/kg | about 20 min | about 91 min | about 5 h | 697 mg/kg |
| 0.2 U/kg | about 17 min | about 122 min | about 6 h | 1406 mg/kg |
| 0.4 U/kg | about 16 min | about 133 min | about 7 h | 2427 mg/kg |

Appearance about 2.5 min; tmax about 63 min; terminal half-life about 1.1 h; day-to-day variability about 18 %
(AUC GIR 0–12 h) and 19 % (GIRmax).

**Ultra-rapid lispro (URLi, Lyumjev)**

- T1D, 15 U, younger adults (elderly in brackets), URLi vs Humalog [29]: onset of appearance 1.26 vs 6.84 min
  (1.32 vs 6.85); early 50 % tmax 14.8 vs 29.0 min (15.6 vs 27.9); duration of exposure 371 vs 445 min (404 vs
  475); onset of action 20.1 vs 31.0 min (19.0 vs 30.8); early 50 % tRmax 33.2 vs 47.3 min (36.8 vs 46.8);
  duration of action 298 vs 342 min (318 vs 352). Onset of action = glucose fall of 5 mg/dL from baseline.
- Healthy, 7 / 15 / 30 U vs lispro [28]: appearance 2–5 min faster; 6–8 times the exposure in the first 15 min;
  exposure beyond 3 h 45–52 % lower; duration of exposure 67–86 min shorter; onset of action 7–9 min faster;
  about 3 times the action in the first 30 min; action beyond 4 h 32–45 % lower; duration of action 47–67 min
  shorter; GIR rises less than in proportion to dose.
- Four-way meal study, 68 T1D [30]: URLi early 50 % tmax 12.8 min: 5.9 min faster than Fiasp, 12.5 faster than
  Humalog, 13.9 faster than NovoRapid. Late 50 % tmax comes 9.5 / 13.8 / 21.1 min later with Fiasp / Humalog /
  NovoRapid. Exposure 3–7 h: 54 / 49 / 61 % lower with URLi.
- Children and adolescents [31]: onset of appearance 4–5 min faster, early 50 % tmax 7–13 min earlier, duration
  of exposure 56 min (children) and 36 min (adolescents) shorter than Humalog.
- Lyumjev label, 42 healthy [67]:

| Dose | First measurable effect | Peak effect | Return to baseline | AUC GIR |
|---|---|---|---|---|
| 7 U | about 17 min | about 120 min | about 4.6 h | 1080 mg/kg |
| 15 U | about 17 min | about 138 min | about 6.2 h | 1860 mg/kg |
| 30 U | about 15 min | about 174 min | about 7.3 h | 3030 mg/kg |

  Appearance about 1 min; t50 % max 13 min; tmax 57 min; within-subject CV 24 % (AUC GIR 0–1 h), 27 % (0–10 h),
  19 % (GIRmax); PK CV 10 % (AUC), 16 % (Cmax).

**Inhaled insulin (Technosphere, Afrezza)**

- Label, 30 T1D [68]: first measurable effect about 12 min; peak effect about 35 / 45 / 55 min and return to
  baseline about 90 / 180 / 270 min for 4 / 12 / 48 U; AUC GIR 106 / 387 / 1581 mg/kg; serum tmax 10–20 min;
  apparent terminal half-life 120–206 min; within-subject CV about 28 % (AUC GIR), 27 % (GIRmax), 16 % (PK AUC),
  21 % (Cmax).
- Dose-ranging vs lispro, 30 T1D [42]: 10 / 30 / 120 U: tGIRmax 33.4 / 42.6 / 55.0 min; end of action 109.0 /
  186.7 / 384.6 min; onset 7–15 min; Cmax time 14–18 min; exposure rises as dose^1.35 (lispro dose^1.08); end of
  action rises as dose^0.560 (lispro dose^0.282). 10 U inhaled is labelled as about 4 U s.c.
- vs s.c. regular in T2D [43]: insulin tmax 17 vs 135 min; tGIRmax 79 vs 293 min.
- Loop's Afrezza preset is peak 29 min, duration 300 min [9].

### B3. Basal analogues (brief)

- Glargine U100 vs NPH vs CSII lispro, T1D [46]: glargine onset 1.5 h, no pronounced peak, end of action
  22 +/- 4 h; NPH peak 4.5 h, end 14 h; CSII lispro onset 0.5 h.
- Within-subject CV of GIR AUC 0–24 h: detemir 27 %, glargine 48 %, NPH 68 % [47].
- Degludec: half-life over 25 h (glargine about 12 h), steady state in about 3 days, duration beyond 42 h, about
  4 times lower within-subject variability than glargine [48].
- Glargine U300: flatter profile, glucose control about 5 h longer (median 30 h) than U100 [49].

### B4. Dose dependence

- Lispro 8 / 30 / 90 U: peak effect at 112 / 149 / 192 min, end at 301 / 435 / 589 min. End of action scales as
  dose^0.282, mean residence time as dose^0.139 [42]. A 10-fold dose lasts about 1.9 times as long.
- Fiasp 0.1 / 0.2 / 0.4 U/kg: peak effect about 91 / 122 / 133 min; duration about 5 / 6 / 7 h [66].
- Lyumjev 7 / 15 / 30 U: peak about 120 / 138 / 174 min; duration about 4.6 / 6.2 / 7.3 h [67].
- Faster aspart: effect proportional to dose between 0.1 and 0.2 U/kg, but only +73 % for doubling 0.2 to
  0.4 U/kg (saturation) [26].
- Glulisine: exposure proportional to dose up to 0.4 U/kg; glucose utilisation proportional 0.075–0.15 U/kg,
  less than proportional above 0.15 U/kg [33].
- Lispro in obese T2D, 10 / 30 / 50 U: insulin Tmax 55.7 / 88.6 / 130.0 min; tGIRmax 130 / 175 / 245 min (lean
  controls, 10 U: 48.3 and 69 min) [44].
- Aspart and regular 6 / 12 / 24 U: linear rise in exposure and effect; aspart shorter at every dose [38]
  (the durations themselves are not in the abstract; UNVERIFIED).
- Bolus-calculator DIA is not the clamp "duration of action": Walsh 2014 [71] argues clamp action times of 3–5 h
  understate it; late t50 % averaged 274.5 min over four clamp studies (0.18–0.3 U/kg); about 40 % of aspart
  activity remained at 3 h in [39]; recommended DIA 4.5–6.5 h.

### B5. Bioavailability, clearance, half-life

| Quantity | Value | Source |
|---|---|---|
| Lispro absolute bioavailability, s.c. | 55–77 % (0.1–0.2 U/kg) | [63] |
| URLi absolute bioavailability | about 65 % | [67] |
| Glulisine absolute bioavailability | about 70 % (abdomen 73, deltoid 71, thigh 68 %) | [65] |
| Faster aspart absolute bioavailability | about 80 % (abdomen 83, upper arm 77, thigh 77 %) | [26] |
| Local s.c. degradation | below 10 % per hour (modelled) | [84] |
| S.c. apparent half-life | lispro 1 h, regular 1.5 h [63]; aspart 81 min [64]; glulisine 42 min vs regular 86 min [65]; Fiasp about 1.1 h [66] | |
| I.v. half-life | glulisine 13 min, regular 17 min [65]; regular about 20 min at 0.1 U/kg, 1 h at 0.2 U/kg [69]; lispro 51–55 min at 0.1–0.2 U/kg [63]; URLi 44 min (15 U) [67] | |
| I.v. clearance | lispro 21.0 mL/min/kg at 0.1 U/kg, 9.6 at 0.2 U/kg (regular 21.4 / 9.4) [63]; aspart 1.2 L/h/kg = 20 mL/min/kg [64]; URLi 32 L/h [67] | |
| Volume of distribution | lispro 1.55 and 0.72 L/kg [63]; glulisine 13 L, regular 21 L [65]; regular 0.32–0.67 L/kg [69]; URLi 34 L [67] | |
| Model value, plasma elimination | ke 0.138 /min, VI 0.12 L/kg (Hovorka 2004, via [22]) so half-life = ln(2)/0.138 = 5.0 min and clearance = 0.138 x 0.12 = 0.0166 L/kg/min = 16.6 mL/min/kg (DERIVED HERE) | [72] |
| Protein binding, aspart | below 10 % | [64] |
| Aspart clearance in obesity | 28 % lower at BMI above 32 | [64] |

The often-quoted physiological plasma half-life of "4–6 min" for endogenous-level insulin: not found in the
abstract of Duckworth 1998 [70], the usual citation. UNVERIFIED from a primary source; the model-derived 5.0 min
above is consistent with it. Label i.v. half-lives are longer because they are terminal half-lives after
pharmacological doses (clearance is saturable: note lispro clearance halves from 0.1 to 0.2 U/kg [63]).

### B6. Variability

- Within-subject CV of pharmacodynamic summary measures for s.c. regular insulin in healthy people: 15–25 %;
  between-subject about 10 points higher; NPH 12–45 %; analogues similar to regular; inhaled insulin in T1D 34 %
  (GIR AUC 0–10 h) [36].
- Within-subject 10–30 %: GIRmax 15 +/- 7 % (soluble) vs 16 +/- 10 % (aspart); tGIRmax 14 +/- 10 vs 11 +/- 6 %.
  Between-subject 17–28 %. Effect varies more than concentration [37].
- Faster aspart within-subject CV: early effect 20–25 %, AUC GIR 18 %, GIRmax 19 % [26][66].
- URLi: 24–27 % (AUC GIR), 19 % (GIRmax) [67]. Afrezza about 27–28 % [68].
- Pump-treated T1D, 70 people, aspart [51]: tmax between-subject CV 33 % (20 % in healthy), within-subject 27 %
  (15 % in healthy); about 40 % of the variance is occasion-to-occasion; higher BMI slower; covariates explain
  under 20 %. The tmax and clearance values themselves are in an image table. UNVERIFIED.
- Intra-patient variation of absorption up to 35 % [60].

### B7. Site, temperature, exercise, depth, set age

- Site: abdomen fastest, then arm, then thigh/buttock [57][60][62]. Aspart GIR Tmax 94 (abdomen) / 111 (deltoid)
  / 145 (thigh) min [39]. Thigh peak up to 1 h later than abdomen for regular [60]. Faster aspart: onset about
  3 min and t early 50 % Cmax about 20 min at all sites, but early exposure and Cmax 20–30 % lower in the thigh
  [26]. Lispro and regular: abdomen fastest [40].
- Temperature: heating the site to 40 degrees C cut aspart Tmax by 42 % in T1D [62]; sauna accelerates absorption
  [56]; hot bath and massage speed, cold bath delays [57]; absorption rises with skin temperature and falls with
  fat thickness [58].
- Exercise: leg exercise raised insulin disappearance from a leg injection site by 135 % in the first 10 min and
  kept it 50 % above rest at 60 min; no effect on an arm site [55].
- Volume and concentration: larger injection volume gives relatively slower absorption; higher concentration is
  slower for regular insulin (U40 faster than U100 [58]) but not for lispro U200 or degludec U200 [62][60][83].
- Other: obesity, smoking and lipohypertrophy delay absorption [62].
- Infusion-set age: aspart tmax 55 +/- 3 min on day 0 vs 45 +/- 4 min on day 4 of catheter wear [54]; earlier
  half-maximal onset and offset on day 4 vs day 1, same total effect [52]. Puberty effect [53]: no abstract,
  UNVERIFIED.
- Basal rate steps (0.5 / 1.0 / 2.0 U/h lispro, 4 h each): insulin rises within 15–30 min, GIR within 30–60 min,
  and a new steady state takes several hours [50].

---

## C. Compartment models of subcutaneous insulin absorption and action

### C1. Hovorka 2004 (the "Cambridge" model)

Hovorka et al. 2004 [72]. The paper is paywalled; equations and constants were read in two open-source
reproductions [22] and agree with each other.

```
S.c. insulin absorption (two identical compartments in series):
  dS1/dt = u(t) - S1/tmaxI             S1, S2 [mU]: insulin in the two depots;  u [mU/min]: pump delivery (bolus + basal)
  dS2/dt = S1/tmaxI - S2/tmaxI         tmaxI [min]: time-to-maximum of absorption
  UI     = S2/tmaxI                    [mU/min] appearance in plasma
Plasma insulin:
  dI/dt  = UI/VI - ke*I                I [mU/L];  VI [L] = 0.12 L/kg x body weight;  ke [1/min]
Insulin action (three remote effects):
  dx1/dt = -ka1*x1 + kb1*I             x1 [1/min]: effect on glucose distribution/transport
  dx2/dt = -ka2*x2 + kb2*I             x2 [1/min]: effect on glucose disposal
  dx3/dt = -ka3*x3 + kb3*I             x3 [-]:     effect on endogenous glucose production (EGP)
  kb1 = SIT*ka1,  kb2 = SID*ka2,  kb3 = SIE*ka3
Glucose:
  dQ1/dt = -[F01c/(VG*G) + x1]*Q1 + k12*Q2 - FR + UG + EGP0*(1 - x3)     Q1 [mmol] accessible (plasma) glucose
  dQ2/dt = x1*Q1 - (k12 + x2)*Q2                                          Q2 [mmol] non-accessible glucose
  G      = Q1/VG                                                          G [mmol/L];  VG [L] = 0.16 L/kg x BW
  F01c   = F01 if G >= 4.5 mmol/L, else F01*G/4.5                         non-insulin-dependent uptake
  FR     = 0.003*(G - 9)*VG if G >= 9 mmol/L, else 0                      renal excretion
Gut absorption (for a meal of DG mmol glucose at t = 0):
  UG(t)  = DG * AG * t * exp(-t/tmaxG) / tmaxG^2                          [mmol/min]
  (1 g carbohydrate = 1000/180.16 = 5.551 mmol glucose)
```

| Constant | Value | Unit |
|---|---|---|
| tmaxI | 55 | min |
| ke | 0.138 | 1/min |
| VI | 0.12 | L/kg |
| ka1, ka2, ka3 | 0.006, 0.06, 0.03 | 1/min |
| SIT (transport) | 51.2e-4 | 1/min per mU/L |
| SID (disposal) | 8.2e-4 | 1/min per mU/L |
| SIE (EGP) | 520e-4 | per mU/L |
| k12 | 0.066 | 1/min |
| VG | 0.16 | L/kg |
| EGP0 | 0.0161 | mmol/kg/min |
| F01 | 0.0097 | mmol/kg/min |
| AG (carb bioavailability) | 0.8 | - |
| tmaxG | 40 | min |

The model has no explicit delay; with these constants the lag from s.c. delivery to peak action exceeds 90 min
(paper statement as summarised in [22]; my integration below gives 84–165 min depending on the effect).

Deactivation half-times of the three insulin effects in healthy subjects (tracer study) [73]: transport 207 min
(84–510), disposal 12 min (7–22), EGP 29 min (16–54); EGP suppression accounts for about half of insulin's
glucose-lowering. With ka = ln(2)/half-time these correspond to 0.0033, 0.058, 0.024 /min, close to the
simulator means in C2 (DERIVED HERE).

### C2. Wilinska 2010 (Cambridge simulator, population values)

Wilinska et al. 2010 [74], PMC full text. Same structure, written with rate ka = 1/tmaxI:

```
dS1/dt = u - ka*S1;   dS2/dt = ka*S1 - ka*S2;   dI/dt = ka*S2/VI - ke*I
interstitial (sensor) glucose:  dC/dt = ka_int*(G - C)
```

| Parameter | Distribution or mean | Unit |
|---|---|---|
| ka (absorption) | Normal(0.018, SD 0.0045) | 1/min (so tmaxI about 56 min) |
| ke | Normal(0.14, SD 0.035) | 1/min |
| VI | Normal(0.12, SD 0.012) | L/kg |
| VG | exp(Normal(ln 0.15, SD 0.23)) | L/kg |
| k12 | mean 0.060 | 1/min |
| kb1 / kb2 / kb3 (deactivation rates) | mean 0.0034 / 0.056 / 0.024 | 1/min |
| SIT / SID / SIE | mean 18.41e-4 / 5.05e-4 / 190e-4 | per mU/L (x 1/min for SIT, SID) |
| EGP0 | mean 16.9 | µmol/kg/min |
| F01 | mean 11.1 | µmol/kg/min |
| Renal threshold | Normal(9, SD 1.5) | mmol/L |
| Renal clearance | 0.01 | 1/min |
| Carb bioavailability | Uniform(70, 120) % with 20 % between-meal variability | % |
| Gut tmaxG | ln(1/tmaxG) Normal(-3.689, SD 0.25), median 40 min | min |
| Max gut absorption flux | Uniform(0.02, 0.035) | mmol/kg/min |
| Within-day variation of parameters | sinusoid, amplitude 5 %, period 3 h, random phase | |
| Pump delivery error | 5 % CV | |

Non-insulin-dependent uptake in this version: `F01c = F01s*G/(G + 1.0)`, `F01s = F01/0.85`. The page rendering of
this formula was ambiguous; treat as UNVERIFIED until checked against the PDF.

### C3. Wilinska 2005 (11 models of lispro kinetics)

Wilinska et al. 2005 [75]; abstract only. Seven T1D on CSII lispro, 12 h, bolus plus continuous infusion; 11
compartment models compared. Best model: a slow and a fast absorption channel plus local degradation at the site.

| Quantity | Value (95 % range) |
|---|---|
| Share of insulin through the slow channel | 67 % (53–82) |
| Slow-channel absorption rate | 0.011 /min (0.004–0.029) |
| Share through the fast channel | 33 % |
| Fast-channel absorption rate | 0.021 /min (0.011–0.040) |
| Local degradation, Michaelis–Menten | VMAX 1.93 mU/min (0.62–6.03), KM 62.6 mU |

Dose-dependent disappearance and an effect of insulin on its own distribution volume could not be validated.
A secondary source [89] confirms the structure (four compartments, channels split by a fraction, Michaelis–Menten
degradation terms LDa and LDb) but does not print the equations.

Model equations as I recall them (UNVERIFIED, not read in the primary text):

```
dQ1a/dt = k*u - ka1*Q1a - LDa               LDa = VMAX*Q1a/(KM + Q1a)
dQ1b/dt = (1 - k)*u - ka2*Q1b - LDb         LDb = VMAX*Q1b/(KM + Q1b)
dQ2/dt  = ka1*Q1a - ka1*Q2
dQ3/dt  = ka1*Q2 + ka2*Q1b - ke*Q3          plasma concentration = Q3/V
```

Which channel models "bolus vs continuous" behaviour, and the ke and V values, are also UNVERIFIED. Wilinska's
2004 PhD thesis (City University London, openaccess.city.ac.uk/30944) reproduces the comparison; not read.

### C4. UVA/Padova simulator

S.c. insulin kinetics, original version (Dalla Man, Raimondo, Rizza, Cobelli 2007) [76]:

```
dIsc1/dt = -(kd + ka1)*Isc1 + IIR(t)     Isc1 [pmol/kg]: non-monomeric insulin in the s.c. space;  IIR [pmol/kg/min]: infusion
dIsc2/dt = kd*Isc1 - ka2*Isc2            Isc2 [pmol/kg]: monomeric insulin
Ri       = ka1*Isc1 + ka2*Isc2           [pmol/kg/min]: appearance in plasma
kd = 0.0164 /min   ka1 = 0.0018 /min   ka2 = 0.0182 /min
```

Unit conversion in the open implementation [21]: U/min to pmol/kg/min = x 6000 / BW(kg).

Insulin action in this model family: `dX/dt = -p2U*X + p2U*(I - Ib)` (X = remote insulin acting on glucose
utilisation; p2U about 0.033–0.034 /min [21][23]) plus a two-stage delay of insulin acting on EGP. The EGP delay
rate (ki, about 0.0079 /min as I recall) is UNVERIFIED.

Versions: S2008 accepted by FDA as a substitute for animal trials, 300 virtual subjects (100 adults, 100
adolescents, 100 children) [77]; S2013 [78]; S2017, which adds a delay to s.c. absorption
(`dIsc1/dt = -(kd + ka1)*Isc1 + u(t - tau)`), time-varying insulin sensitivity and a dawn phenomenon [79].

Open parameter sets (simglucose: 10 adults, 10 adolescents, 10 children) [21]:

| Parameter | Adults mean [range] | Adolescents mean | Children mean | Unit |
|---|---|---|---|---|
| Body weight | 86.07 [63–111] | 47.7 | 35.87 | kg |
| kd | 0.01592 [0.0129–0.0207] | 0.01644 | 0.01634 | 1/min |
| ka1 | 0.00337 [0.0019–0.0045] | 0.00379 | 0.00412 | 1/min |
| ka2 | 0.01587 [0.0078–0.0248] | 0.01726 | 0.01917 | 1/min |
| kmax (stomach emptying, max) | 0.03872 [0.0219–0.0582] | 0.0356 | 0.04454 | 1/min |
| kmin (stomach emptying, min) | 0.007393 [0.00284–0.0149] | 0.01042 | 0.01091 | 1/min |
| kabs (gut absorption) | 0.2097 [0.0214–0.582] | 0.278 | 0.193 | 1/min |
| b, d (emptying breakpoints) | 0.7851, 0.1791 | | | - |
| f (carb bioavailability) | 0.9 | | | - |
| Vi | 0.0525 | | | L/kg |
| Vg | 1.848 | | | dL/kg |
| ke1 (renal clearance), ke2 (renal threshold) | 0.0005, 339 | | | 1/min, mg/kg |
| p2u | 0.03388 | | | 1/min |
| ksc (sensor lag) | 0.0954 | | | 1/min |
| Basal glucose Gb | 142.8 | | | mg/dL |

Population descriptors of the full simulators:

| | Adults | Adolescents | Children | Source |
|---|---|---|---|---|
| Body weight, kg (SD) | 69.7 (12.4) | 48.8 (8.2) | 30.0 (4.7) | S2013 [78] |
| Total daily insulin, U/kg/day (SD) | 0.61 (0.18) | 0.69 (0.25) | 0.55 (0.15) | S2013 [78] |
| Carb ratio, g/U (SD) | 15.9 (5.3) | 16.0 (5.9) | 23.6 (6.6) | S2013 [78] |
| Body weight, kg | 75.2 | 50.8 | 30.7 | S2017 [79] |
| Total daily insulin, U/kg/day (SD) | 0.56 (0.16) | 0.68 (0.22) | 0.56 (0.16) | S2017 [79] |
| Carb ratio breakfast / lunch / dinner, g/U | 16.9 / 19.7 / 20.6 | 14.5 / 17.0 / 17.8 | 21.8 / 25.1 / 26.4 | S2017 [79] |

In S2013 the correction factor is set as 1700 / total daily insulin, and total daily insulin assumes 180 g/day
carbohydrate for adults and adolescents, 135 g/day for children [78]. S2017 dawn phenomenon: about 30 mg/dL
between 03:00 and 07:00 [79].

### C5. Schiavon 2018 and Faggionato 2021 (fast-acting analogues, large data sets)

Schiavon, Dalla Man, Cobelli 2018 [80]: 116 T1D; best model = linear two-compartment with a delay.
Delay 7.6 min; kd 0.028 /min; ka2 0.014 /min; ka1 0.0034 /min (ka1 non-zero in only 23 % of subjects).

Faggionato, Schiavon, Dalla Man 2021 [81] (population model, lispro 12 U or 0.2 U/kg):

```
dIsc1/dt = -(ka1 + kd)*Isc1 + u(t - tau)
dIsc2/dt = -ka2*Isc2 + kd*Isc1
dIp/dt   = -ke*Ip + ka1*Isc1 + ka2*Isc2          plasma concentration = Ip/VI          alpha = kd - ka2
```

| Parameter | Population value | Between-subject SD (log scale) |
|---|---|---|
| tau (delay) | 5.62 min | 0.731 |
| VI | 0.135 L/kg | 0.319 |
| alpha = kd - ka2 | 0.0155 /min (so kd = 0.0283 /min) | 1.02 |
| ka1 | 0.000134 /min | 1.86 |
| ka2 | 0.0128 /min | 0.322 |
| ke | 0.113 /min | 0.303 |

Covariate: BMI on ka2, coefficient -0.0865 (higher BMI, slower). Correlations: VI–ka2 0.681, VI–ke -0.579,
ka2–ke -0.506.

Other absorption models: Wong 2008 [89] (monomeric insulin: hexamer/dimer-monomer state then interstitium then
plasma; k2 0.0106 /min, k3 0.0613 /min, plasma clearance n 0.16 /min, VI 0.1421 L/kg; volume-dependent diffusive
loss kd = 3D/r^2 with r = (3*Vinj/(4*pi))^(1/3), D = 0.9e-4 cm^2/min); Nucci and Cobelli 2000 review [86];
Rasmussen 2014 [87]; Søeborg 2012 [88].

### C6. Pulsed basal vs continuous delivery, depot, bolus size

- Pump "basal" is a train of small pulses. Pulses every 2–10 min vs every 15–60 min gave the same glucose and
  essentially the same free insulin (higher at only 3 of 26 time points) [82].
- The s.c. depot and steady-state absorption do not depend on the pulse interval (5 min vs 1 h). A rate change
  shows in absorption only after 2–3 h; after the pump stops the depot keeps supplying insulin for 2–3 h. Depot
  size is proportional to the rate and inversely related to blood flow [61].
- Diffusion model [83]: absorption depends on volume and concentration; one or two pump pulses per hour are
  enough. Fitted constants: D 0.9e-4 cm^2/min, B 1.3e-2 /min, Q 0.13 (mL/IU)^2, C 0.05 IU/cm^3, T 80 min.
- 10 U given over 5 min: about 8 U reached the circulation in 4 h; 2.4 U/h continuous or pulsed gave a similar slow
  rise; two-pool model; s.c. degradation under 10 % per hour; higher concentration absorbed more slowly [84].
- Bolus size: bigger doses peak later and last longer (B4). The linear models above (C1, C2, C4, C5) do **not**
  reproduce this; time-to-peak in them is independent of dose. Only models with saturable terms (C3, [83], [89])
  do.
- Simulator consequence (my reading): in a linear two-compartment model a basal pulse train every 5 min is
  indistinguishable at the plasma level from a constant infusion, because the depot time constant (about 55 min)
  is far longer than the pulse interval.

### C7. Pharmacodynamic delay

- Hovorka: three first-order effect compartments, ka1 0.006, ka2 0.06, ka3 0.03 /min (half-times 116, 11.6,
  23 min) [72].
- Bergman minimal model [85]: insulin acts through a "remote" compartment; insulin sensitivity is the ratio of
  two rate parameters. The usual written form `dX/dt = -p2*X + p3*(I - Ib)`, SI = p3/p2, is not in the abstract;
  the equation as written here is UNVERIFIED against the 1979 paper (it is the standard textbook form).
- UVA/Padova: p2U about 0.034 /min (half-time 20 min) for utilisation [21].

### C8. Mapping tmaxI to an oref peak/DIA (DERIVED HERE)

1. **Identity.** Let td go to infinity in the exponential model: tau -> tp, a -> 0, S -> 1, and
   `activity(t) -> t * exp(-t/tp) / tp^2`. That is exactly the Hovorka absorption flux `UI(t)/dose =
   t*exp(-t/tmaxI)/tmaxI^2` with tmaxI = tp, and `IOB(t) -> (1 + t/tp)*exp(-t/tp)` = insulin still in the two
   depots. dm61's first-pass Fiasp curve `(t/55 + 1)*exp(-t/55)` [1] is the Hovorka depot with tmaxI = 55 min.
   So the AID "activity" curve has the shape of an *absorption-rate* curve, cut off at td by the factor
   (1 - t/td). It contains no separate plasma or action stage.
2. **Numbers** (unit bolus at t = 0, Euler integration, step 0.05 min; times in minutes):

| Curve | Peak | Early 50 % | Late 50 % | 50 % of area | 95 % of area | 99 % of area |
|---|---|---|---|---|---|---|
| Hovorka absorption flux, tmaxI 55 | 55 | 13 | 147 | 92 | 261 | 365 |
| Hovorka plasma insulin (ke 0.138) | 63 | 20 | 156 | 100 | 269 | 373 |
| Hovorka x2, disposal (ka 0.06) | 84 | 34 | 178 | 117 | 287 | 392 |
| Hovorka x3, EGP (ka 0.03) | 101 | 42 | 205 | 134 | 312 | 419 |
| Hovorka x1, transport (ka 0.006) | 165 | 65 | 362 | 241 | 639 | 902 |
| UVA/Padova 2007 appearance Ri | 49 | 7 | 141 | 87 | 255 | 359 |
| UVA/Padova X (p2U 0.0331, plasma approximated by one pool, ke 0.113) | 94 | 37 | 196 | 127 | 303 | 409 |
| Faggionato 2021 plasma (with 5.6 min delay) | 67 | 26 | 159 | 106 | 295 | 421 |
| oref/Loop exponential, tp 75, td 360 | 75 | 18 | 188 | 110 | 257 | 308 |
| oref exponential, tp 75, td 300 | 75 | 18 | 181 | 104 | 228 | 266 |
| exponential, tp 55, td 360 | 55 | 13 | 143 | 86 | 221 | 280 |
| exponential, tp 45, td 360 | 45 | 11 | 118 | 73 | 193 | 254 |

   Plasma-insulin peak for other tmaxI (ke 0.138): tmaxI 40 -> 49 min; 45 -> 54; 55 -> 63; 65 -> 73; 75 -> 83.
   Peak of x2 / x3: tmaxI 40 -> 68 / 83 min; 45 -> 74 / 89; 55 -> 84 / 101; 65 -> 93 / 112; 75 -> 103 / 123.
3. **Reading.** The oref rapid-acting curve (peak 75 min, DIA 5–6 h) sits between the Hovorka plasma-insulin curve
   (peak 63) and its disposal/EGP effect curves (peaks 84–101) for the default tmaxI of 55 min. The compartment
   model has a longer tail: 5 % of the disposal/EGP effect is still to come after 287–312 min and 1 % after about
   6.5–7 h, against 257 and 308 min for the 75/360 curve, and the slow transport effect x1 runs far longer. A
   simulated patient with Hovorka defaults therefore looks to the controller like "peak a little later than 75 min,
   DIA a little beyond 6 h". A patient whose glucose-lowering effect peaks at about 75 min needs tmaxI of roughly
   40–45 min in this model. Clamp tGIRmax for 0.2 U/kg aspart is 135 min [24] (94 min for abdomen in [39]), later
   than every AID default, partly because clamp doses are large (B4).

---

## D. Carbohydrate absorption

### D1. Gut models

**Hovorka 2004** [72] (via [22]): `UG(t) = DG*AG*t*exp(-t/tmaxG)/tmaxG^2`; AG 0.8, tmaxG 40 min. Peak
appearance at t = tmaxG; 50 % absorbed at 1.68*tmaxG = 67 min, 90 % at 3.89*tmaxG = 156 min (DERIVED HERE from
the gamma-2 shape). The 2010 simulator adds a ceiling on the flux (0.02–0.035 mmol/kg/min) and variable
bioavailability [74].

**Dalla Man 2006 / 2007** (UVA/Padova oral glucose model) [90][91], equations as printed in [78] and implemented
in [21]:

```
dQsto1/dt = -kgri*Qsto1 + D*delta(t)            Qsto1 [mg]: solid phase in stomach;  D [mg]: carbs ingested
dQsto2/dt = -kempt(Qsto)*Qsto2 + kgri*Qsto1     Qsto2 [mg]: liquid phase;  Qsto = Qsto1 + Qsto2
dQgut/dt  = -kabs*Qgut + kempt(Qsto)*Qsto2      Qgut [mg]: glucose in the intestine
Ra        = f*kabs*Qgut/BW                      [mg/kg/min]: appearance in plasma;  f: fraction absorbed;  BW [kg]
kempt(Qsto) = kmin + (kmax - kmin)/2 * { tanh[alpha*(Qsto - b*D)] - tanh[beta*(Qsto - c*D)] + 2 }
alpha = 5/(2*D*(1 - b))        beta = 5/(2*D*c)
```

Emptying is fast (kmax) when the stomach is full, slows to kmin in the middle, and returns to kmax when nearly
empty; b and c are the fractions of the meal at which the rate crosses the midpoint. (The second breakpoint is
called c in the papers and d in simglucose.) The nonlinear emptying model fitted best among those tested [90].

| Parameter | Healthy subject (via [23]) | T1D virtual adults, mean (via [21]) | Unit |
|---|---|---|---|
| kmax | 0.0558 | 0.0387 | 1/min |
| kmin | 0.008 | 0.0074 | 1/min |
| kabs | 0.0568 | 0.210 | 1/min |
| kgri | 0.0558 (= kmax) | = kmax | 1/min |
| f | 0.9 | 0.9 | - |
| b | 0.82 | 0.785 | - |
| c (d) | 0.01 | 0.179 | - |
| BW | 78 | 86.1 | kg |
| VG | 1.88 | 1.85 | dL/kg |

The healthy-subject values were read in a secondary reproduction [23], not in the 2007 paper itself.
Ritschel et al. 2023 [92] reviews five meal models side by side (content not extracted).

**Elashoff power exponential** (gastric emptying scintigraphy) [93]: the abstract confirms the paper recommends
the power exponential; I could not read the formula in the primary. Via a secondary source (R package `gastempt`
[95]): `fraction remaining(t) = exp(-(t/tempt)^beta)`. The half-time form `y(t) = 2^(-(t/T50)^beta)` is the same
curve with `tempt = T50/(ln 2)^(1/beta)` (algebra, DERIVED HERE); beta > 1 gives an initial lag, beta < 1 a fast
initial phase. Exact notation in the 1982 paper: UNVERIFIED.

**Siegel modified power exponential** [94]: `y(t) = 1 - (1 - exp(-k*t))^beta`; lag (inflection) at
`t = ln(beta)/k` (DERIVED HERE by differentiation). Reported: lag 31 +/- 8 min and half-time 77.6 +/- 11.2 min
for an egg meal; 62 +/- 16 and 94.1 +/- 14.2 min for a liver meal.

### D2. Normal and delayed gastric emptying

Standard low-fat egg meal, 123 healthy people [96]: median (95th percentile) retention 69 % (90 %) at 60 min,
24 % (60 %) at 120 min, 1.2 % (10 %) at 240 min. More than 10 % retained at 4 h = delayed emptying; consensus
protocol [97]; clinical guideline for gastroparesis [98]. For a simulator: a gastroparesis patient is the same
model with slower emptying (larger tmaxG, or smaller kmin/kmax); specific model values for T1D gastroparesis
were not found. UNVERIFIED.

### D3. Meal composition

- **Glycaemic load** (tracer study in T1D adolescents, 121 g carbohydrate) [99]: low-GL meal 25 / 50 / 75 % of
  glucose appeared by 88 +/- 21 / 175 +/- 39 / 270 +/- 54 min; high-GL meal 56 +/- 12 / 100 +/- 25 / 153 +/- 39
  min; peak appearance 50 % higher with high GL; bioavailability 15 % higher after the low-GL meal.
- **Fat and protein** (33 children) [101]: adding 35 g fat (vs 4 g) or 40 g protein (vs 5 g) to 30 g carbs raised
  glucose from 180 min (protein: 2.4 vs 0.5 mmol/L) and 210 min (fat: 1.8 vs -0.5 mmol/L); effects additive
  from 180 to 300 min; protein lowered the odds of hypoglycaemia (OR 0.16).
- **High-fat dinner** (60 g vs 10 g fat, closed loop) [102]: insulin needed 12.6 +/- 1.9 vs 9.0 +/- 1.3 U;
  effective carb ratio 9 +/- 2 vs 13 +/- 3 g/U.
- **High-fat high-protein meal** [105]: doubles the incremental glucose area; mean extra insulin +65 % (range
  17–124 %), best given as a 30/70 split over 2.4 h.
- **Protein alone** [103]: 75 g or more raises glucose from 3 to 5 h; 12.5–50 g has no effect. With 30 g
  carbohydrate, 50 g protein needs about 130 % of the usual dose [104].
- **Fat delays the peak** [106]: time to peak glucose 210 vs 120 min, high- vs low-fat meal (P = 0.08).
- **Systematic review** (Bell 2015) [100]: 7 studies each on fat, protein and GI; fat causes late
  hyperglycaemia after an early (first 2–3 h) reduction through slower gastric emptying. Full-text details
  (recommended percentage adjustments): UNVERIFIED (publisher blocked the fetch).
- **Fibre**: no T1D-specific quantitative source found. UNVERIFIED.

### D4. Fat-protein units (Pańkowska, "Warsaw method")

Pizza meal, 45 g carbohydrate + 400 kcal from fat and protein [107]: dose = CU x ICR as a normal bolus plus
FPU x ICR as an extended bolus over 6 h; maximum glucose increment at 240 min was -3.0 mg/dL with the algorithm
vs 60.2 mg/dL with carbs only. Earlier dual-wave paper [108]. A later trial found more hypoglycaemia with
fat-protein counting (35.7 vs 9.5 %) [109].

Definition (via secondary sources [110], not read in a Pańkowska paper): 1 FPU = 100 kcal from fat and/or
protein, dosed like 10 g carbohydrate (1 carbohydrate unit). The extended-bolus duration table usually quoted
(1 FPU 3 h, 2 FPU 4 h, 3 FPU 5 h, more than 3 FPU 8 h) appears only on calculator sites. UNVERIFIED in a primary
source.

### D5. Glucose rise per gram of carbohydrate

**What AID systems assume:** `CSF = ISF / CR` (mg/dL per g). oref0's default comment uses 4 mg/dL per g [5].

**Empirical (from dosing rules, DERIVED HERE by dividing the published formulas):**

| Source | ISF rule | CR rule | CSF = ISF/CR | At 70 kg |
|---|---|---|---|---|
| King and Armstrong 2007 [120] | measured | measured | CF = 4.44 x ICR | 4.4 mg/dL/g |
| King 2010 [121] | 1500/TDD | 300/TDD | CF/ICR = 4.5 (stated) and 5.0 (from the two rules) | 4.5–5.0 |
| Walsh 2010/2011 [116][117] | 1960/TDD | 5.7 x kg/TDD | 344/kg | 4.9 |
| Davidson 2008 [122] | 1700/TDD | 2.8 x lb/TDD | 275/kg | 3.9 |
| UVA/Padova S2013 adult means [78] | 1700/TDI = 40 | 15.9 | | 2.5 |

So CSF scales inversely with body weight: roughly 275–344 divided by weight in kg, i.e. 3–5 mg/dL per g for
adults of 70–100 kg, about 9–11 for a 30 kg child.

**Physiological upper bound (DERIVED HERE):** if 1 g of glucose entered the accessible glucose pool and none
left, `rise = 1000 mg * f / (VG[dL/kg] * BW[kg])`. With VG 1.6 dL/kg (Hovorka) and BW 70 kg: 8.9 mg/dL per g
(f = 1) or 7.1 (f = 0.8). With VG 1.88 dL/kg: 7.6 (f = 1), 6.8 (f = 0.9). The observed 4–5 mg/dL per g is lower
because glucose spreads into the non-accessible compartment and is taken up (non-insulin-dependent uptake, and
renal loss above about 9–10 mmol/L) during the hours of absorption.

Walsh's book table of "points per gram by body weight" (3 / 4 / 5 mg/dL per g): not found in an accessible
source. UNVERIFIED.

**Hypoglycaemia treatment data:** 20 g oral glucose corrected glucose from about 55 mg/dL without rebound and
remained effective at 40 min or more [111]; 15 g glucose relieved symptoms in 14.0 +/- 0.8 min, gels and juice
slower [112]; weight-based 0.3 g/kg [113]. The numeric rise per 15 g in these studies is not in the abstracts.
UNVERIFIED.

### D6. Alcohol

- 48 g alcohol in healthy men: gluconeogenesis down 45 %; hepatic glucose output down 12 % (2.03 to
  1.79 mg/kg/min) [114].
- T1D, 0.75 g/kg as wine with the evening meal: hypoglycaemia the next morning in 5 of 6; glucose after breakfast
  8.9 vs 15 mmol/L [115].
- Simulator reading (mine): model alcohol as a 10–15 % fall in EGP lasting into the next morning, not as a change
  in carb absorption.

---

## E. Rules of thumb for individual settings

| Quantity | Rule | Data behind it | Source |
|---|---|---|---|
| Total daily dose (TDD) | 0.4–1.0 U/kg/day typical; 0.5 U/kg/day usual starting point; higher in puberty, menses, illness; 0.2–0.6 U/kg/day in young children or with residual secretion | guideline | [123] |
| TDD | 0.24 U/lb (0.53 U/kg) | 167 well-controlled pump users | [122][116] |
| TDD in the UVA/Padova populations | adults 0.56–0.61, adolescents 0.68–0.69, children 0.55–0.56 U/kg/day | simulator cohorts | [78][79] |
| TDD in pump-treated adults | 0.8 (SD 0.3) U/kg/day | 70 T1D | [51] |
| Basal share | 30–50 % of TDD | guideline | [123] |
| Basal share | 48 % of TDD | 396 pump users, best-controlled tertile 47.6 % | [116][117] |
| Basal share | 47 % of TDD | 167 pump users | [122] |
| Basal share | 38.4 % of TDD; basal 0.185 U/kg/day | basal-tested T1D | [119] |
| Basal | 0.2 x kg, or 0.4 x TDD | 61 T1D | [121] |
| Correction factor (ISF), mg/dL per U | 1960/TDD (rounded: 2000) (= 109/TDD in mmol/L) | actual pump data | [116][117] |
| ISF | 1700/TDD | "AIM" formulas | [122] |
| ISF | 1500/TDD | | [121] |
| ISF | (1076/TDD) + 12 | regression | [120] |
| ISF | 1717/TDD (Davidson 2003, as cited by Walsh) | | [116] |
| Carb ratio (CR), g per U | 2.6 x weight(lb)/TDD = 5.7 x weight(kg)/TDD | | [116][117] |
| CR | 2.8 x weight(lb)/TDD | | [122] |
| CR | 300/TDD | | [121] |
| CR | (217/TDD) + 3 | regression | [120] |
| ISF to CR | CF = 4.44 x ICR (r = 0.9); 100/basal dose = ICR = CF/4.5 | | [120][121] |
| DIA for bolus calculators | at least 4–6 h; curvilinear 4.5–6.0 h, linear 4.0–5.5 h; later paper 4.5–6.5 h | review of clamp data | [117][71] |

History and context from Walsh 2010 [116]: the 1500 rule came from Paul Davidson in the mid-1980s for regular
insulin; the 450 rule from Walsh and Roberts 1994; later numerators (1700, 1800, 2000; 500) were "introduced
over the years". The specific originators of the **1800 rule** and the **500 rule** were not identified in any
source I read. UNVERIFIED. In the Walsh data the best-controlled tertile (mean glucose 144 mg/dL) used TDD 47.9 U,
basal 22.8 U, carb boluses 43.1 % and corrections 9.0 % of TDD, CR 10.7 g/U, ISF 52.2 mg/dL per U; the rule
number actually in use was 1960 in that tertile and 2360 / 2330 in the two worse ones. TDD correction for poor
control: `iTDD = TDD + (meanBG - 144) * 2.5 / (1960/TDD)` [117].

Typical profile shape: the difference between the highest and lowest hourly basal rate exceeded 100 % and the
peak rate fell by 02:00 in 73 % of people [119] (use with care; that is a single centre).

Age ranges: the ADA text gives adults and a general statement on young children and puberty [123]. Age-specific
TDD ranges from the ISPAD insulin guideline [124] (as I recall: partial-remission phase under 0.5, prepubertal
0.7–1.0, puberty 1.2–2.0 U/kg/day) were **not fetched**. UNVERIFIED. The UVA/Padova cohorts above give verified
child and adolescent means. Bolus-advisor review: [118].

Worked example (DERIVED HERE), 70 kg adult, TDD 0.53 U/kg = 37 U: basal 48 % = 17.8 U/day = 0.74 U/h; ISF
1960/37 = 53 mg/dL per U (1700 rule: 46); CR 5.7 x 70/37 = 10.8 g/U (2.8 x 154/37 = 11.7); CSF 4.9 (3.9).

---

## Things not verified (collected)

1. Loop child 65-minute peak: rationale.
2. How the "Pumping Insulin" IOB curves were derived, and Walsh's mg/dL-per-gram table by body weight.
3. Loop `DoseEntry.netBasalUnits` formula and AndroidAPS temp-basal micro-bolus conversion (not opened).
4. Hovorka 2004 and Dalla Man 2007 primary texts (paywalled): values taken from open-source reproductions
   [21][22][23].
5. Wilinska 2005 full equations, ke, V, and which channel maps to bolus vs continuous delivery.
6. Wilinska 2010 `F01c` formula rendering.
7. UVA/Padova EGP delay rate ki.
8. Bergman 1979 equation notation (p2, p3).
9. Physiological plasma insulin half-life "4–6 min" in a primary source.
10. Regular insulin s.c. onset "about 30 min" from the label.
11. Nosek 2013 dose-specific durations; Becker 2007 details; Swan 2008 (puberty); Haidar 2013 tmax and clearance
    values.
12. Elashoff 1982 exact formula notation.
13. Bell 2015 full-text recommendations; fibre effect; gastroparesis model parameters.
14. FPU definition and duration table in a primary Pańkowska paper.
15. Numeric glucose rise per 15–20 g in the hypoglycaemia-treatment studies.
16. Originators of the 1800 and 500 rules; ISPAD age-specific TDD ranges.
17. Volume/page details of [29], [48], [80], [98] (cite by DOI); the DOIs themselves were read from PubMed.

---

## References

Open-source code (read 2026-12-04)

1. Maksimovic D (@dm61) and others. "Exponential insulin curves + Fiasp", LoopKit/Loop issue #388, 2017.
   https://github.com/LoopKit/Loop/issues/388 ; formula comment https://github.com/LoopKit/Loop/issues/388#issuecomment-317938473
2. openaps/oref0, master, `lib/iob/calculate.js`. https://github.com/openaps/oref0/blob/master/lib/iob/calculate.js
3. openaps/oref0, master, `lib/iob/total.js`. https://github.com/openaps/oref0/blob/master/lib/iob/total.js
4. openaps/oref0, master, `lib/iob/history.js`. https://github.com/openaps/oref0/blob/master/lib/iob/history.js
5. openaps/oref0, master, `lib/profile/index.js`. https://github.com/openaps/oref0/blob/master/lib/profile/index.js
6. openaps/oref0, master, `lib/determine-basal/determine-basal.js`. https://github.com/openaps/oref0/blob/master/lib/determine-basal/determine-basal.js
7. openaps/oref0, master, `lib/determine-basal/cob.js` and `lib/meal/total.js`. https://github.com/openaps/oref0
8. LoopKit/LoopKit, dev, `LoopKit/InsulinKit/ExponentialInsulinModel.swift`. https://github.com/LoopKit/LoopKit
9. LoopKit/LoopKit, dev, `LoopKit/Insulin/ExponentialInsulinModelPreset.swift`.
10. LoopKit/LoopKit, dev, `LoopKit/InsulinKit/WalshInsulinModel.swift`.
11. LoopKit/LoopKit, dev, `LoopKit/InsulinKit/InsulinMath.swift`.
12. LoopKit/LoopKit, dev, `LoopKit/CarbKit/CarbMath.swift`.
13. LoopKit/LoopKit, dev, `LoopKit/CarbKit/CarbStore.swift`.
14. LoopKit/Loop, `LoopCore/LoopCoreConstants.swift` (dev, main, v3.2.3, v3.4.4) and `LoopCore/LoopSettings.swift`
    (v2.2.9). https://github.com/LoopKit/Loop
15. Perceptus/GlucoDyn, `js/glucodyn/algorithms.js` (MIT licence, 2015). https://github.com/Perceptus/GlucoDyn
16. nightscout/AndroidAPS, tag 3.3.2.1, `plugins/insulin/src/main/kotlin/app/aaps/plugins/insulin/`:
    `InsulinOrefBasePlugin.kt`, `InsulinOrefRapidActingPlugin.kt`, `InsulinOrefUltraRapidActingPlugin.kt`,
    `InsulinLyumjevPlugin.kt`, `InsulinOrefFreePeakPlugin.kt`. https://github.com/nightscout/AndroidAPS
17. nightscout/AndroidAPS, master, `core/data/src/commonMain/kotlin/app/aaps/core/data/model/ICfg.kt` and
    `core/interfaces/.../insulin/InsulinType.kt`.
18. nightscout/AndroidAPS, master, `core/interfaces/.../utils/HardLimits.kt`.
19. nightscout/AndroidAPS, master, `core/data/.../aps/SMBDefaults.kt` and `core/keys/.../DoubleKey.kt`.
20. nightscout/AndroidAPS, tag 3.3.2.1, `workflow/src/main/kotlin/app/aaps/workflow/iob/IobCobOref1Worker.kt`,
    `IobCobOrefWorker.kt`; `implementation/.../iob/AutosensDataObject.kt`.
21. Xie J. simglucose (open implementation of the UVA/Padova 2008 simulator),
    `simglucose/patient/t1dpatient.py`, `simglucose/params/vpatient_params.csv`. https://github.com/jxx123/simglucose
22. Reproductions of Hovorka 2004: StevenLShafer/stanpumpR `papers/digests/PMID_15382830.md`
    (https://github.com/StevenLShafer/stanpumpR) and pierresegonne/Numerical-Analysis-of-ODE
    `Ex/Week1/hovorka.m` (https://github.com/pierresegonne/Numerical-Analysis-of-ODE).
23. Wolfram System Modeler, BioChem library, `BioChem.Examples.MealSimulation.ModelParametersHealthy`.
    https://reference.wolfram.com/system-modeler/libraries/BioChem/BioChem.Examples.MealSimulation.ModelParametersHealthy.html

Insulin pharmacology

24. Heise T, Hövelmann U, Brøndsted L, Adrian CL, Nosek L, Haahr H. Faster-acting insulin aspart: earlier onset of
    appearance and greater early pharmacokinetic and pharmacodynamic effects than insulin aspart. Diabetes Obes
    Metab 2015;17(7):682-8. doi:10.1111/dom.12468
25. Heise T, Pieber TR, Danne T, Erichsen L, Haahr H. A pooled analysis of clinical pharmacology trials
    investigating the pharmacokinetic and pharmacodynamic characteristics of fast-acting insulin aspart in adults
    with type 1 diabetes. Clin Pharmacokinet 2017;56(5):551-559. doi:10.1007/s40262-017-0514-8
26. Haahr H, Heise T. Fast-acting insulin aspart: a review of its pharmacokinetic and pharmacodynamic properties
    and the clinical consequences. Clin Pharmacokinet 2020;59(2):155-172. doi:10.1007/s40262-019-00834-5
27. Heise T, Zijlstra E, Nosek L, Rikte T, Haahr H. Pharmacological properties of faster-acting insulin aspart vs
    insulin aspart in patients with type 1 diabetes receiving continuous subcutaneous insulin infusion. Diabetes
    Obes Metab 2017;19(2):208-215. doi:10.1111/dom.12803
28. Leohr J, Dellva MA, Coutant DE, et al. Pharmacokinetics and glucodynamics of ultra rapid lispro (URLi) versus
    Humalog (lispro) in healthy subjects. Clin Ther 2020;42(9):1762-1777.e4. doi:10.1016/j.clinthera.2020.07.005
29. Linnebjerg H, Zhang Q, LaBell E, et al. Pharmacokinetics and glucodynamics of ultra rapid lispro (URLi) versus
    Humalog (lispro) in younger adults and elderly patients with type 1 diabetes. Clin Pharmacokinet 2020.
    doi:10.1007/s40262-020-00903-0 (PMC7716921)
30. Heise T, Linnebjerg H, Coutant D, et al. Ultra rapid lispro lowers postprandial glucose and more closely
    matches normal physiological glucose response compared to other rapid insulin analogues. Diabetes Obes Metab
    2020;22(10):1789-1798. doi:10.1111/dom.14094
31. Aronson R, Biester T, Leohr J, et al. Ultra rapid lispro showed greater reduction in postprandial glucose
    versus Humalog in children, adolescents and adults with type 1 diabetes mellitus. Diabetes Obes Metab
    2023;25(7):1964-1972. doi:10.1111/dom.15063
32. Plank J, Wutte A, Brunner G, et al. A direct comparison of insulin aspart and insulin lispro in patients with
    type 1 diabetes. Diabetes Care 2002;25(11):2053-7. doi:10.2337/diacare.25.11.2053
33. Becker RH, Frick AD. Clinical pharmacokinetics and pharmacodynamics of insulin glulisine. Clin Pharmacokinet
    2008;47(1):7-20. doi:10.2165/00003088-200847010-00002
34. Becker RH, Frick AD, Burger F, Potgieter JH, Scholtz H. Insulin glulisine, a new rapid-acting insulin analogue,
    displays a rapid time-action profile in obese non-diabetic subjects / related letter. Diabetes Care
    2007;30(10):2506-7. doi:10.2337/dc06-2114 (title not confirmed)
35. Home PD. The pharmacokinetics and pharmacodynamics of rapid-acting insulin analogues and their clinical
    consequences. Diabetes Obes Metab 2012;14(9):780-8. doi:10.1111/j.1463-1326.2012.01580.x
36. Heinemann L. Variability of insulin absorption and insulin action. Diabetes Technol Ther 2002;4(5):673-82.
    doi:10.1089/152091502320798312
37. Heinemann L, Weyer C, Rauhaus M, Heinrichs S, Heise T. Variability of the metabolic effect of soluble insulin
    and the rapid-acting insulin analog insulin aspart. Diabetes Care 1998;21(11):1910-4.
    doi:10.2337/diacare.21.11.1910
38. Nosek L, Roggen K, Heinemann L, et al. Insulin aspart has a shorter duration of action than human insulin over
    a wide dose-range. Diabetes Obes Metab 2013;15(1):77-83. doi:10.1111/j.1463-1326.2012.01677.x
39. Mudaliar SR, Lindberg FA, Joyce M, et al. Insulin aspart (B28 asp-insulin): a fast-acting analog of human
    insulin: absorption kinetics and action profile compared with regular human insulin in healthy nondiabetic
    subjects. Diabetes Care 1999;22(9):1501-6. doi:10.2337/diacare.22.9.1501
40. ter Braak EW, Woodworth JR, Bianchi R, et al. Injection site effects on the pharmacokinetics and
    glucodynamics of insulin lispro and regular insulin. Diabetes Care 1996;19(12):1437-40.
    doi:10.2337/diacare.19.12.1437
41. Morrow L, Muchmore DB, Hompesch M, Ludington EA, Vaughn DE. Comparative pharmacokinetics and insulin action for
    three rapid-acting insulin analogs injected subcutaneously with and without hyaluronidase. Diabetes Care
    2013;36(2):273-5. doi:10.2337/dc12-0808
42. Grant M, Heise T, Baughman R. Comparison of pharmacokinetics and pharmacodynamics of inhaled Technosphere
    insulin and subcutaneous insulin lispro in the treatment of type 1 diabetes mellitus. Clin Pharmacokinet
    2022;61(3):413-422. doi:10.1007/s40262-021-01084-0
43. Rave K, Heise T, Heinemann L, Boss AH. Inhaled Technosphere insulin in comparison to subcutaneous regular human
    insulin: time action profile and variability in subjects with type 2 diabetes. J Diabetes Sci Technol
    2008;2(2):205-12. doi:10.1177/193229680800200206
44. Gagnon-Auger M, du Souich P, Baillargeon JP, et al. Dose-dependent delay of the hypoglycemic effect of
    short-acting insulin analogs in obese subjects with type 2 diabetes. Diabetes Care 2010;33(12):2502-7.
    doi:10.2337/dc10-1126
45. de la Peña A, Riddle M, Morrow LA, et al. Pharmacokinetics and pharmacodynamics of high-dose human regular
    U-500 insulin versus human regular U-100 insulin in healthy obese subjects. Diabetes Care 2011;34(12):2496-501.
    doi:10.2337/dc11-0721
46. Lepore M, Pampanelli S, Fanelli C, et al. Pharmacokinetics and pharmacodynamics of subcutaneous injection of
    long-acting human insulin analog glargine, NPH insulin, and ultralente human insulin and continuous
    subcutaneous infusion of insulin lispro. Diabetes 2000;49(12):2142-8. doi:10.2337/diabetes.49.12.2142
47. Heise T, Nosek L, Rønn BB, et al. Lower within-subject variability of insulin detemir in comparison to NPH
    insulin and insulin glargine in people with type 1 diabetes. Diabetes 2004;53(6):1614-20.
    doi:10.2337/diabetes.53.6.1614
48. Haahr H, Heise T. A review of the pharmacological properties of insulin degludec and their clinical relevance.
    Clin Pharmacokinet 2014. doi:10.1007/s40262-014-0165-y
49. Becker RH, Dahmen R, Bergmann K, Lehmann A, Jax T, Heise T. New insulin glargine 300 Units/mL provides a more
    even activity profile and prolonged glycemic control at steady state compared with insulin glargine
    100 Units/mL. Diabetes Care 2015;38(4):637-43. doi:10.2337/dc14-0006
50. Heinemann L, Nosek L, Kapitza C, Schweitzer MA, Krinelke L. Changes in basal insulin infusion rates with
    subcutaneous insulin infusion: time until a change in metabolic effect is induced in patients with type 1
    diabetes. Diabetes Care 2009;32(8):1437-9. doi:10.2337/dc09-0595
51. Haidar A, Elleri D, Kumareswaran K, et al. Pharmacokinetics of insulin aspart in pump-treated subjects with
    type 1 diabetes: reproducibility and effect of age, weight, and duration of diabetes. Diabetes Care
    2013;36(10):e173-4. doi:10.2337/dc13-0485
52. Swan KL, Dziura JD, Steil GM, et al. Effect of age of infusion site and type of rapid-acting analog on
    pharmacodynamic parameters of insulin boluses in youth with type 1 diabetes receiving insulin pump therapy.
    Diabetes Care 2009;32(2):240-4. doi:10.2337/dc08-0595
53. Swan KL, Weinzimer SA, Dziura JD, et al. Effect of puberty on the pharmacodynamic and pharmacokinetic
    properties of insulin pump therapy in youth with type 1 diabetes. Diabetes Care 2008;31(1):44-6.
    doi:10.2337/dc07-0737
54. Clausen TS, Kaastrup P, Stallknecht B. Effect of insulin catheter wear-time on subcutaneous adipose tissue
    blood flow and insulin absorption in humans. Diabetes Technol Ther 2009;11(9):575-80. doi:10.1089/dia.2009.0058
55. Koivisto VA, Felig P. Effects of leg exercise on insulin absorption in diabetic patients. N Engl J Med
    1978;298(2):79-83. doi:10.1056/NEJM197801122980205
56. Koivisto VA. Sauna-induced acceleration in insulin absorption from subcutaneous injection site. BMJ
    1980;280(6229):1411-1413. doi:10.1136/bmj.280.6229.1411 (as cited in [62]; not read directly)
57. Berger M, Cüppers HJ, Hegner H, Jörgens V, Berchtold P. Absorption kinetics and biologic effects of
    subcutaneously injected insulin preparations. Diabetes Care 1982;5(2):77-91. doi:10.2337/diacare.5.2.77
58. Sindelka G, Heinemann L, Berger M, Frenck W, Chantelau E. Effect of insulin concentration, subcutaneous fat
    thickness and skin temperature on subcutaneous insulin absorption in healthy subjects. Diabetologia
    1994;37(4):377-80. doi:10.1007/BF00408474
59. Vora JP, Burch A, Peters JR, Owens DR. Absorption of radiolabelled soluble insulin in type 1 (insulin-dependent)
    diabetes: influence of subcutaneous blood flow and anthropometry. Diabet Med 1993;10(8):736-43. (DOI not
    captured)
60. Binder C, Lauritzen T, Faber O, Pramming S. Insulin pharmacokinetics. Diabetes Care 1984;7(2):188-99.
    doi:10.2337/diacare.7.2.188
61. Hildebrandt P. Subcutaneous absorption of insulin in insulin-dependent diabetic patients. Influence of species,
    physico-chemical properties of insulin and physiological factors. Dan Med Bull 1991;38(4):337-46. (no DOI)
62. Gradel AKJ, Porsgaard T, Lykkesfeldt J, et al. Factors affecting the absorption of subcutaneously administered
    insulin: effect on variability. J Diabetes Res 2018;2018:1205121. doi:10.1155/2018/1205121
63. Humalog (insulin lispro) prescribing information. DailyMed set ID c8ecbd7a-0e22-4fc7-a503-faa58c1b6f3f.
    https://dailymed.nlm.nih.gov/dailymed/
64. NovoLog (insulin aspart) prescribing information. DailyMed set ID 3a1e73a2-3009-40d0-876c-b4cb2be56fc5.
65. Apidra (insulin glulisine) prescribing information. DailyMed set ID e7af6a7a-8046-4fb4-9979-4ec4230b23aa.
66. Fiasp (insulin aspart) prescribing information. DailyMed set ID 834e7efc-393f-4c55-9125-628562a8a5cf.
67. Lyumjev (insulin lispro-aabc) prescribing information. DailyMed set ID c5a056e2-b568-4ca6-9ed8-79c010942d00.
68. Afrezza (insulin human inhalation powder) prescribing information. DailyMed set ID
    29f4637b-e204-425b-b89c-7238008d8c10.
69. Humulin R (insulin human) prescribing information. DailyMed set ID b519bd83-038c-4ec5-a231-a51ec5cc291f.
70. Duckworth WC, Bennett RG, Hamel FG. Insulin degradation: progress and potential. Endocr Rev 1998;19(5):608-24.
    doi:10.1210/edrv.19.5.0349
71. Walsh J, Roberts R, Heinemann L. Confusion regarding duration of insulin action: a potential source for major
    insulin dose errors by bolus calculators. J Diabetes Sci Technol 2014;8(1):170-178.
    doi:10.1177/1932296813514319

Models

72. Hovorka R, Canonico V, Chassin LJ, et al. Nonlinear model predictive control of glucose concentration in
    subjects with type 1 diabetes. Physiol Meas 2004;25(4):905-20. doi:10.1088/0967-3334/25/4/010
73. Hovorka R, Shojaee-Moradie F, Carroll PV, et al. Partitioning glucose distribution/transport, disposal, and
    endogenous production during IVGTT. Am J Physiol Endocrinol Metab 2002;282(5):E992-1007.
    doi:10.1152/ajpendo.00304.2001
74. Wilinska ME, Chassin LJ, Acerini CL, Allen JM, Dunger DB, Hovorka R. Simulation environment to evaluate
    closed-loop insulin delivery systems in type 1 diabetes. J Diabetes Sci Technol 2010;4(1):132-44.
    doi:10.1177/193229681000400117
75. Wilinska ME, Chassin LJ, Schaller HC, Schaupp L, Pieber TR, Hovorka R. Insulin kinetics in type-1 diabetes:
    continuous and bolus delivery of rapid acting insulin. IEEE Trans Biomed Eng 2005;52(1):3-12.
    doi:10.1109/TBME.2004.839639
76. Dalla Man C, Raimondo DM, Rizza RA, Cobelli C. GIM, simulation software of meal glucose-insulin model.
    J Diabetes Sci Technol 2007;1(3):323-330. doi:10.1177/193229680700100303
77. Kovatchev BP, Breton M, Dalla Man C, Cobelli C. In silico preclinical trials: a proof of concept in closed-loop
    control of type 1 diabetes. J Diabetes Sci Technol 2009;3(1):44-55. doi:10.1177/193229680900300106
78. Dalla Man C, Micheletto F, Lv D, Breton M, Kovatchev B, Cobelli C. The UVA/PADOVA type 1 diabetes simulator:
    new features. J Diabetes Sci Technol 2014;8(1):26-34. doi:10.1177/1932296813514502
79. Visentin R, Campos-Náñez E, Schiavon M, et al. The UVA/Padova type 1 diabetes simulator goes from single meal
    to single day. J Diabetes Sci Technol 2018;12(2):273-281. doi:10.1177/1932296818757747
80. Schiavon M, Dalla Man C, Cobelli C. Modeling subcutaneous absorption of fast-acting insulin in type 1 diabetes.
    IEEE Trans Biomed Eng 2018. doi:10.1109/TBME.2017.2784101
81. Faggionato E, Schiavon M, Dalla Man C. Modeling between-subject variability in subcutaneous absorption of a
    fast-acting insulin analogue by a nonlinear mixed effects approach. Metabolites 2021;11(4):235.
    doi:10.3390/metabo11040235
82. Birch K, Hildebrandt P, Jensen BM, Kühl C, Brange J. Insulin appearance of subcutaneously infused insulin:
    influence of the basal rate pulse interval of the infusion pump. Diabetes Res 1985;2(3):141-3. (no DOI;
    title as recalled from PubMed)
83. Mosekilde E, Jensen KS, Binder C, Pramming S, Thorsteinsson B. Modeling absorption kinetics of subcutaneous
    injected soluble insulin. J Pharmacokinet Biopharm 1989;17(1):67-87. doi:10.1007/BF01059088
84. Kraegen EW, Chisholm DJ. Insulin responses to varying profiles of subcutaneous insulin infusion: kinetic
    modelling studies. Diabetologia 1984;26(3):208-13. doi:10.1007/BF00252409
85. Bergman RN, Ider YZ, Bowden CR, Cobelli C. Quantitative estimation of insulin sensitivity. Am J Physiol
    1979;236(6):E667-77. doi:10.1152/ajpendo.1979.236.6.E667
86. Nucci G, Cobelli C. Models of subcutaneous insulin kinetics. A critical review. Comput Methods Programs Biomed
    2000;62(3):249-57. doi:10.1016/s0169-2607(00)00071-7
87. Rasmussen CH, Røge RM, Ma Z, et al. Insulin aspart pharmacokinetics: an assessment of its variability and
    underlying mechanisms. Eur J Pharm Sci 2014;62:65-75. doi:10.1016/j.ejps.2014.05.010
88. Søeborg T, Rasmussen CH, Mosekilde E, Colding-Jørgensen M. Bioavailability and variability of biphasic insulin
    mixtures. Eur J Pharm Sci 2012;46(4):198-208. doi:10.1016/j.ejps.2011.06.005
89. Wong J, Chase JG, Hann CE, et al. A subcutaneous insulin pharmacokinetic model for computer simulation in a
    diabetes decision support role: model structure and parameter identification. J Diabetes Sci Technol
    2008;2(4):658-671. doi:10.1177/193229680800200417

Carbohydrate, meals, alcohol

90. Dalla Man C, Camilleri M, Cobelli C. A system model of oral glucose absorption: validation on gold standard
    data. IEEE Trans Biomed Eng 2006;53(12 Pt 1):2472-8. doi:10.1109/TBME.2006.883792
91. Dalla Man C, Rizza RA, Cobelli C. Meal simulation model of the glucose-insulin system. IEEE Trans Biomed Eng
    2007;54(10):1740-9. doi:10.1109/TBME.2007.893506
92. Ritschel TKS, Reenberg AT, Lindkvist EB, et al. Mathematical meal models for simulation of human metabolism.
    arXiv:2307.16444 (2023). doi:10.48550/arXiv.2307.16444 (author list beyond the first not confirmed)
93. Elashoff JD, Reedy TJ, Meyer JH. Analysis of gastric emptying data. Gastroenterology 1982;83(6):1306-12.
    PMID 7129034.
94. Siegel JA, Urbain JL, Adler LP, et al. Biphasic nature of gastric emptying. Gut 1988;29(1):85-9.
    doi:10.1136/gut.29.1.85
95. Menne D. gastempt: Analyzing gastric emptying from MRI or scintigraphy (R package), README.
    https://cran.r-project.org/package=gastempt (secondary source for [93])
96. Tougas G, Eaker EY, Abell TL, et al. Assessment of gastric emptying using a low fat meal: establishment of
    international control values. Am J Gastroenterol 2000;95(6):1456-62. doi:10.1111/j.1572-0241.2000.02076.x
97. Abell TL, Camilleri M, Donohoe K, et al. Consensus recommendations for gastric emptying scintigraphy. J Nucl
    Med Technol 2008;36(1):44-54. doi:10.2967/jnmt.107.048116
98. Camilleri M, Parkman HP, Shafi MA, Abell TL, Gerson L. Clinical guideline: management of gastroparesis. Am J
    Gastroenterol 2013. doi:10.1038/ajg.2012.373
99. Elleri D, Allen JM, Harris J, et al. Absorption patterns of meals containing complex carbohydrates in type 1
    diabetes. Diabetologia 2013;56(5):1108-17. doi:10.1007/s00125-013-2852-x
100. Bell KJ, Smart CE, Steil GM, Brand-Miller JC, King B, Wolpert HA. Impact of fat, protein, and glycemic index
     on postprandial glucose control in type 1 diabetes: implications for intensive diabetes management in the
     continuous glucose monitoring era. Diabetes Care 2015;38(6):1008-15. doi:10.2337/dc15-0100
101. Smart CE, Evans M, O'Connell SM, et al. Both dietary protein and fat increase postprandial glucose excursions
     in children with type 1 diabetes, and the effect is additive. Diabetes Care 2013;36(12):3897-902.
     doi:10.2337/dc13-1195
102. Wolpert HA, Atakov-Castillo A, Smith SA, Steil GM. Dietary fat acutely increases glucose concentrations and
     insulin requirements in patients with type 1 diabetes. Diabetes Care 2013;36(4):810-6. doi:10.2337/dc12-0092
103. Paterson MA, Smart CE, Lopez PE, et al. Influence of dietary protein on postprandial blood glucose levels in
     individuals with type 1 diabetes mellitus using intensive insulin therapy. Diabet Med 2016;33(5):592-8.
     doi:10.1111/dme.13011
104. Paterson MA, Smart CEM, Howley P, Price DA, Foskett DC, King BR. High-protein meals require 30 % additional
     insulin to prevent delayed postprandial hyperglycaemia. Diabet Med 2020;37(7):1185-1191. doi:10.1111/dme.14308
105. Bell KJ, Toschi E, Steil GM, Wolpert HA. Optimized mealtime insulin dosing for fat and protein in type 1
     diabetes: application of a model-based approach to derive insulin doses for open-loop diabetes management.
     Diabetes Care 2016;39(9):1631-4. doi:10.2337/dc15-2855
106. Lodefalk M, Aman J, Bang P. Effects of fat supplementation on glycaemic response and gastric emptying in
     adolescents with type 1 diabetes. Diabet Med 2008;25(9):1030-5. doi:10.1111/j.1464-5491.2008.02530.x
107. Pańkowska E, Błazik M, Groele L. Does the fat-protein meal increase postprandial glucose level in type 1
     diabetes patients on insulin pump: the conclusion of a randomized study. Diabetes Technol Ther
     2012;14(1):16-22. doi:10.1089/dia.2011.0083
108. Pańkowska E, Szypowska A, Lipka M, Szpotańska M, Błazik M, Groele L. Application of novel dual wave meal bolus
     and its impact on glycated hemoglobin A1c level in children with type 1 diabetes. Pediatr Diabetes
     2009;10(5):298-303. doi:10.1111/j.1399-5448.2008.00471.x
109. Kordonouri O, Hartmann R, Remus K, Bläsig S, Sadeghian E, Danne T. Benefit of supplementary fat plus protein
     counting as compared with conventional carbohydrate counting for insulin bolus calculation in children with
     pump therapy. Pediatr Diabetes 2012;13(7):540-4. doi:10.1111/j.1399-5448.2012.00880.x
110. Secondary sources for the FPU definition (authors and titles not captured): doi:10.1055/a-1474-8193
     (Thieme, 2021) and doi:10.1186/s12986-023-00757-w (Nutr Metab, 2023).
111. Brodows RG, Williams C, Amatruda JM. Treatment of insulin reactions in diabetics. JAMA 1984;252(24):3378-81.
     (DOI not captured)
112. Slama G, Traynard PY, Desplanque N, et al. The search for an optimized treatment of hypoglycemia.
     Carbohydrates in tablets, solution, or gel for the correction of insulin reactions. Arch Intern Med
     1990;150(3):589-93. (DOI not captured)
113. McTavish L, Corley B, Weatherall M, Wiltshire E, Krebs JD. Weight-based carbohydrate treatment of
     hypoglycaemia in people with type 1 diabetes using insulin pump therapy: a randomized crossover clinical
     trial. Diabet Med 2018;35(3):339-346. doi:10.1111/dme.13576
114. Siler SQ, Neese RA, Christiansen MP, Hellerstein MK. The inhibition of gluconeogenesis following alcohol in
     humans. Am J Physiol 1998;275(5):E897-907. doi:10.1152/ajpendo.1998.275.5.E897
115. Turner BC, Jenkins E, Kerr D, Sherwin RS, Cavan DA. The effect of evening alcohol consumption on next-morning
     glucose control in type 1 diabetes. Diabetes Care 2001;24(11):1888-93. doi:10.2337/diacare.24.11.1888

Dosing rules

116. Walsh J, Roberts R, Bailey T. Guidelines for insulin dosing in continuous subcutaneous insulin infusion using
     new formulas from a retrospective study of individuals with optimal glucose levels. J Diabetes Sci Technol
     2010;4(5):1174-81. doi:10.1177/193229681000400516
117. Walsh J, Roberts R, Bailey T. Guidelines for optimal bolus calculator settings in adults. J Diabetes Sci
     Technol 2011;5(1):129-35. doi:10.1177/193229681100500118
118. Walsh J, Roberts R, Bailey TS, Heinemann L. Bolus advisors: sources of error, targets for improvement.
     J Diabetes Sci Technol 2018;12(1):190-198. doi:10.1177/1932296817718213
119. King AB, Armstrong DU. A prospective evaluation of insulin dosing recommendations in patients with type 1
     diabetes at near normal glucose control: basal dosing. J Diabetes Sci Technol 2007;1(1):36-41.
     doi:10.1177/193229680700100106
120. King AB, Armstrong DU. A prospective evaluation of insulin dosing recommendations in patients with type 1
     diabetes at near normal glucose control: bolus dosing. J Diabetes Sci Technol 2007;1(1):42-6.
     doi:10.1177/193229680700100107
121. King AB. How much do I give? Reevaluation of insulin dosing estimation formulas using continuous glucose
     monitoring. Endocr Pract 2010;16(3):428-32. doi:10.4158/EP09308.OR
122. Davidson PC, Hebblewhite HR, Steed RD, Bode BW. Analysis of guidelines for basal-bolus insulin dosing: basal
     insulin, correction factor, and carbohydrate-to-insulin ratio. Endocr Pract 2008;14(9):1095-101.
     doi:10.4158/EP.14.9.1095
123. American Diabetes Association Professional Practice Committee. 9. Pharmacologic approaches to glycemic
     treatment: Standards of Care in Diabetes—2025. Diabetes Care 2025;48(Suppl 1):S181-S206.
     doi:10.2337/dc25-S009
124. Cengiz E, Danne T, Ahmad T, et al. ISPAD Clinical Practice Consensus Guidelines 2024: insulin and adjunctive
     treatments in children and adolescents with diabetes. Horm Res Paediatr 2024;97(6):584-614.
     doi:10.1159/000543169 (not read; listed for follow-up)

Note on reference titles and author lists: article titles and co-author lists (beyond the first author) in
entries 24–124 were taken from PubMed records where I had them and otherwise written from memory of the record.
Where a title or co-author list might be inexact, the first author, year, journal and DOI are the authoritative
identifier; check the full citation before publishing it. No DOI in this list was invented: each was read from PubMed, PMC or the publisher page, except where
the entry says "not captured" or "no DOI".
