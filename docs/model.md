# Phantom's patient model

**Answers:** How the bench "human" works as arithmetic: the equations, states, parameters with ranges and sources, how
a patient is fitted to a basal rate, ISF and carb ratio, how insulin types and the loops' insulin curves compare, the
body's own variability (insulin resistance that moves through the day, and seeded disturbances the loop is not
told about), the daily-life plan of an ordinary day (§7.7), the sensor, and the curves and statistics an
implementation is checked against.

**Status:** spec, 2026-12-04; the opt-in parts of §5.5, §5.6, §6.4 and the digestion event of §7.5 added 2026-12-24.
This is the model Phantom implements, all of it, in `packages/model`. The
TypeScript is checked against the outputs of a reference implementation: a small Python research model with no
dependencies, written alongside this spec and kept in
[research/reference-model/](../research/reference-model/README.md) (research tooling, not part of the app). Every number in §4.3, §4.4, §5.3, §7.6 and §9 is that implementation's
output, and `packages/model/test/vectors/` holds its numbers for the tests. The app that runs this model is
described in [design.md](design.md).

**Bench only.** This is a model of a person for testing automated-insulin-delivery software against a virtual pump or
a saline pump. It is not a medical device, it predicts nobody's glucose, and its numbers are never a basis for
treatment.

**How it was made.** The glucose core is the published Hovorka model. Around it sit parts designed here: the fit to
clinical settings, the meal types, the modifiers, the body-variability layer, the sensor and the mirror core.
[cgmsim-lib](https://github.com/lsandini/cgmsim-lib) was read as reference material (§10); none of its code is used.
Every physiological number carries a source in §12, and where a number was chosen here rather than taken from a
source, the text says so.

---

## 1. What the model has to do

1. Give a loop (AndroidAPS first) a glucose trace that **responds to what the loop does**: insulin delivered minute by
   minute, carbs eaten, and nothing the loop only believes.
2. Behave like a person with type 1 diabetes **in general**: glucose rises without insulin and falls with it, with the
   right delays; meals of different kinds absorb at different speeds; exercise, the dawn hours, stress and a failing
   infusion site move it; and glucose **does not sit on a flat line even when the basal is right**, because the body
   changes from hour to hour and day to day.
3. Be set from numbers a person with a pump knows: weight, basal rate, ISF, carb ratio, insulin type.
4. Be **reproducible**: the same seed gives the same run in any language.
5. Have a **deterministic test mode** with all variability and noise off, for exact tests. In that mode, and only in
   it, a correct basal holds glucose flat.

It is not a model of a particular person, and it is not validated for dosing studies or regulatory use.

## 2. Units, symbols and time

| Quantity | Unit | Note |
|---|---|---|
| Glucose concentration | mmol/L inside the model, mg/dL at every interface | 1 mmol/L = 18.016 mg/dL (180.16 g/mol) |
| Glucose amounts | mmol per kg body weight | |
| Carbohydrate | grams at the interface; 1 g = 5.551 mmol glucose | |
| Insulin amounts | mU inside, U at the interface | |
| Plasma insulin | mU/L | |
| Insulin delivery | U/h (basal), U (bolus) at the interface; mU/min inside | |
| Time | minutes | `t = 0` is local midnight where time of day matters |

The model advances in **1-minute steps** (§8.1). A loop sees a sensor reading every 5 minutes.

## 3. Structure

```
 pump delivery ──► absorbed fraction ──► S1 ──► S2 ──► plasma insulin I ──► x1 transport ─┐
 (basal + bolus)      (site)             (tmaxI × site)        (ke)        x2 disposal  ─┤  × M_S
                                                                            x3 liver     ─┘
 carbs eaten ──► meal type channels ──► D1 ──► D2 ──► UG ──┐
                 (fraction, tmaxG, delay)                  ▼
 liver EGP0 × M_E × (1 + ρ z) × (1 − x3) ───────────────► Q1 (plasma glucose G) ◄──► Q2
                                                           │   −F01c  −F_ex  −renal
                                                           ▼
                                             interstitial glucose C ──► sensor ──► reading (5 min)
```

Two glucose cores can run on the same inputs:

- **physiological** (§3.1): the default. Glucose in two compartments with liver output, uptake that does and does not
  need insulin, and kidney loss.
- **mirror** (§3.2): the loop's own arithmetic turned into a patient. It exists as an oracle for tests: against it, a
  loop with the right settings predicts glucose exactly.

### 3.1 Physiological core

The core is the model of Hovorka et al. 2004 [H04], with the equations as reproduced in [Boi10] and [Wil10]. States:

| State | Meaning | Unit |
|---|---|---|
| `Q1` | glucose in the accessible compartment (plasma); `G = Q1 / VG` | mmol/kg |
| `Q2` | glucose in the non-accessible compartment (tissue) | mmol/kg |
| `S1`, `S2` | insulin in the two subcutaneous depots | mU |
| `I` | plasma insulin | mU/L |
| `x1`, `x2`, `x3` | insulin action on transport, disposal, liver output | 1/min, 1/min, none |
| `D1`, `D2` per meal channel | glucose in the two gut compartments | mmol |
| `C` | interstitial glucose | mmol/L |
| `z` | counter-regulation drive (§7.4) | none |

Insulin, with `u` the delivery reaching the depot in mU/min and `tm = tmaxI × site multiplier` (§7.1):

```
dS1/dt = u − S1/tm                      a bolus of B units adds 1000·B·(absorbed fraction) to S1 at its minute
dS2/dt = (S1 − S2)/tm
dI/dt  = S2 / (tm · VI · W) − ke · I
dx1/dt = ka1 · (ks·SIT·I − x1)
dx2/dt = ka2 · (ks·SID·I − x2)
dx3/dt = ka3 · (ks·SIE·I − x3)
```

A patient can ask for two more things here, both off by default: `tm` that grows with the amount of insulin in the
depots (§5.5), and a share of each delivery that goes straight to `S2` (§5.6).

Carbohydrate, per channel `c` with its own `tmaxG_c` (§6):

```
dD1_c/dt = −D1_c / tmaxG_c              a meal adds AG · mmol of that channel to D1_c when the channel starts
dD2_c/dt = (D1_c − D2_c) / tmaxG_c
UG = Σ_c D2_c / tmaxG_c / W             glucose appearance, mmol/kg/min
```

Every gut rate is multiplied by the digestion modifier `M_G` (§7.1), and a patient can ask for a ceiling on `UG`
(§6.4); both are neutral by default.

Glucose, with the effective actions `e_k = M_S · x_k`:

```
F01c = F01                 if G ≥ 4.5 mmol/L,   else F01 · G / 4.5        uptake that needs no insulin (brain, ...)
FR   = 0.003 · (G − 9) · VG  if G ≥ 9 mmol/L,   else 0                    kidney loss above the renal threshold
EGP  = EGP0 · M_E · (1 + ρ·z) · max(0, 1 − e3)                            liver output
dQ1/dt = −F01c − F_ex · min(1, G/4.5) − e1·Q1 + k12·Q2 − FR + UG + EGP
dQ2/dt =  e1·Q1 − (k12 + e2)·Q2
dC/dt  = (G − C) / τ_isf
```

`M_S`, `M_E`, `F_ex`, the absorbed fraction and the site multiplier are the modifiers of §7; with all of them neutral
(1, 1, 0, 1, 1) and `ρ = 0` the equations are the published ones. The published model writes the action equations with
`k_b = S·k_a`; the form above is the same thing with the fitted scale `ks` (§4.2) made visible.

What each term stands for, and the measurements behind it:

- **Liver output (EGP).** A fasting adult's liver and kidneys release about 2 mg/kg/min of glucose [Ger10]. Insulin
  suppresses it, and the liver is about twice as sensitive to insulin as muscle is (half-maximal suppression near
  29 µU/mL against 55 µU/mL for uptake) [Riz81]. `EGP0` is the output extrapolated to zero insulin, so it is higher
  than the fasting value; at the reference adult's basal insulin the model's output is suppressed by 25 %.
- **Uptake without insulin (F01c).** The brain and other tissues take glucose whatever the insulin level: about
  130 mg/min in an adult at normal glucose, rising to about 210 mg/min at 220 mg/dL [Bar88]. `F01` is 122 mg/min for
  70 kg. It falls off below 4.5 mmol/L.
- **Uptake with insulin (x1, x2).** Insulin moves glucose into tissue (`x1`) and disposes of it there (`x2`). These
  act in proportion to the glucose present, so the same insulin lowers a high glucose faster than a normal one.
- **Kidney loss (FR).** Above about 9 mmol/L (162 mg/dL) glucose spills into urine [Ger10].
- **Glucose's own pull to a steady level.** With insulin held constant, a high glucose drifts down and a low one drifts
  up, slowly (§9.2 run V2). In type 1 diabetes this pull is weak: about 0.004 /min fitted in 21 people with type 1
  diabetes [Bre08e] against 0.026 /min measured in health [Ber89], where an insulin response adds to it.

### 3.2 Mirror core

The loops model a person with three numbers and a curve. The mirror core is that model run forwards:

```
per minute:  G ← G + [ −ISF · (I_eff − B_true) + (ISF / CR) · Ra ]
```

- `ISF` mg/dL per U, `CR` g per U, `B_true` the patient's true basal in U/min.
- `I_eff` is the insulin acting now, in U/min: either the plasma insulin of §3.1 times the clearance `ke·VI·W`
  (the patient's insulin type), or a **loop curve** (§5.2) applied to every delivery of the last 12 hours: each
  minute's basal as a small dose, each bolus as a dose, summed as `dose × activity(age)`, evaluated at the middle of
  the minute. Delivery before the run starts is taken to be `B_true`.
- `Ra` is carbohydrate appearing now in grams per minute, from the gut of §3.1 without the bioavailability factor, so
  all carbs eaten count, as a loop counts them.
- Glucose has a floor of 0.5 mmol/L. The modifiers of §7 do not act on this core.

With a loop curve chosen to equal the loop's own setting, 1 U lowers glucose by exactly `ISF` over the curve's duration
and `CR` grams raise it by `ISF`. Run V14 and V15 in §9.2.

## 4. Parameters

### 4.1 The parameter set

| Symbol | Meaning | Published value | Value used / range | Unit | Source |
|---|---|---|---|---|---|
| `W` | body weight | | 20–150, set by the user | kg | |
| `EGP0` | liver output at zero insulin | 0.0161 (2004); 0.0169 mean of 18 T1D subjects (2010) | fitted, 0.0100–0.0260 | mmol/kg/min | [H04], [Wil10] |
| `F01` | uptake without insulin | 0.0097; 0.0111 (2010) | 0.0097 | mmol/kg/min | [H04], [Wil10] |
| `k12` | return from tissue to plasma | 0.066; 0.060 (2010) | 0.066 | 1/min | [H04] |
| `VG` | glucose distribution volume | 0.16; ln VG ~ N(ln 0.15, 0.23²) | fitted, 0.12–0.26 | L/kg | [H04], [Wil10], [Fer85] |
| `SIT` | sensitivity, transport | 51.2e-4; T1D mean 18.4e-4 | 51.2e-4 × `ks` | L/mU/min | [H04], [Wil10] |
| `SID` | sensitivity, disposal | 8.2e-4; T1D mean 5.05e-4 | 8.2e-4 × `ks` | L/mU/min | [H04], [Wil10] |
| `SIE` | sensitivity, liver | 520e-4; T1D mean 190e-4 | 520e-4 × `ks` | L/mU | [H04], [Wil10] |
| `ks` | scale on the three sensitivities | | fitted (§4.3); 0.25–0.65 across the presets | none | here |
| `ka1`, `ka2`, `ka3` | action delay rates | 0.006, 0.06, 0.03 | same | 1/min | [H04], [H02] |
| renal threshold, rate | kidney loss | 9, 0.003; threshold ~ N(9, 1.5²) | 9, 0.003 | mmol/L, 1/min | [H04], [Wil10] |
| `tmaxI` | insulin absorption time | 55; rate ~ N(0.018, 0.0045²) /min | by insulin type (§5.1), 35–90 | min | [H04], [Wil10] |
| `ke` | plasma insulin elimination | 0.138; N(0.14, 0.035²) | 0.138 | 1/min | [H04], [Wil10] |
| `VI` | insulin distribution volume | 0.12; N(0.12, 0.012²) | 0.12 | L/kg | [H04], [Wil10] |
| `AG` | carbohydrate bioavailability | 0.8; U(0.7, 1.2) between subjects | 0.8 | none | [H04], [Wil10] |
| `tmaxG` | gut absorption time | 40; median 40, log-SD 0.25 | by meal type (§6.2) | min | [H04], [Wil10] |
| `τ_isf` | plasma to interstitial delay | 5–7 measured by tracer; 10.7 median in the 2010 simulator | 8, range 3–15 | min | [Bas13], [Bas15], [Wil10] |
| `ρ`, threshold, `τ_z` | counter-regulation (§7.4) | | 0, 3.9 mmol/L, 20 min | | here |
| `ugCeil` | ceiling on gut flux (§6.4) | 0.02–0.035, drawn per subject | 0 (none); 0.035 when wanted | mmol/kg/min | [Wil10], [Ell13] |
| `depotSlow`, `depotHalf` | absorption slowing with depot size (§5.5) | | 0 (none); 1.5 and 60 U when wanted | none, U | [Gra22], [Gag10], [Mad13]; values fitted here |
| `fastFraction` | share of insulin on the fast route (§5.6) | | 0 (none); 0.2 for ultra-rapid lispro when wanted | none | [Lin20], [Lyu]; value fitted here |

The 2004 paper is behind a paywall and was not read directly. Its equations and all fifteen nominal values were taken
from [Boi10] and checked against two independent open reproductions (py-mgipsim, stanpumpR); they agree.

### 4.2 Why the published sensitivities are scaled

The 2004 nominal sensitivities describe a very insulin-sensitive subject: with them, 70 kg needs a basal near
0.39 U/h to hold a normal glucose. People with type 1 diabetes are less sensitive. The 2010 simulator's 18 virtual
T1D subjects average 0.36, 0.62 and 0.37 of the nominal `SIT`, `SID` and `SIE` [Wil10], and a later virtual population
built on the same model scales all three by 0.4 [Res19]. This model scales the three together by one fitted number,
`ks`. For the reference adult it comes out at 0.425.

### 4.3 Fitting a patient to clinical settings

A patient is given as weight, true basal rate, ISF, carb ratio and insulin type. Three parameters are fitted, each from
the clinical number it controls most directly. All fitting is done with variability and noise off.

1. **`ks` from the basal.** `ks` is the value for which the steady state at the true basal is exactly `G_REF`:
   100 mg/dL unless the patient is given another value. Matching a patient to a loop's profile sets it to the
   middle of the profile's target range, so that with nothing else happening the loop has nothing to do. Every run
   in this spec uses 100. The steady state at a constant plasma insulin `I = basal / (ke·VI·W)` is found by setting
   `x_k = ks·S_k·I`, `Q2 = x1·Q1 / (k12 + x2)` and solving `dQ1/dt = 0` for `G` by bisection. `ks` is found by
   bisection on that. The steady state depends only on the product `M_S × I`, so a patient whose sensitivity is
   multiplied by `M` needs the basal divided by `M`.
2. **`EGP0` from the carb ratio**, by the **meal test**: the patient at steady state eats 40 g of a mixed meal and
   takes `40 / CR` units at the same minute; the carb ratio is right when glucose is back at its starting value 5 hours
   later. Bisection on `EGP0` within 0.0100–0.0260, refitting `ks` at each trial.
3. **`VG` from the ISF**, by the **correction test**: glucose starts 80 mg/dL above `G_REF` (at 180) with the true
   basal running; the ISF is `80 / dose` for the bolus that brings glucose down to `G_REF` 5 hours later. Bisection on `VG` within 0.12–0.26,
   refitting `ks` at each trial.
4. Steps 2 and 3 are repeated three times. If a parameter ends at a bound the fit reports it, with the ISF and CR
   actually achieved.

ISF and CR are defined this way, "as a person or a loop would measure them over 5 hours", because that is what the
clinical numbers are: outcomes of whole corrections and whole meals. Two things follow, and both are part of how a
real body behaves:

- **Part of a correction is the body's own drift.** In the correction test for the reference adult, the 1.6 U bolus
  accounts for about 55 of the 80 mg/dL and the drift from 180 toward the basal steady state for about 25 (run V2:
  180 falls to 155 in 5 hours on basal alone). Near 100 mg/dL a unit lowers glucose by less than the ISF: 1 U at
  150 lowers it 33 mg/dL more than no bolus does (§5.3).
- **ISF and CR cannot be chosen freely for a body size.** Their ratio is the rise per gram of carbohydrate, and that
  is fixed mostly by how much fluid the glucose spreads into: `ISF / CR ≈ 60 / (W · VG)` mg/dL per gram in this
  model (51–63 across the presets). With `VG` allowed 0.12–0.26 L/kg, `ISF / CR × W` must lie between about 230
  and 500. The clinical rule of thumb for adults, 3–5 mg/dL per gram, is the same statement [Wal11].

Fitted with the published parameters and `ks` alone, the 70 kg adult on 0.8 U/h has ISF 65 and CR 12.2. The dosing
rules for that basal (a total daily dose near 40 U) give ISF 43–49 and CR 10–12 [Wal10], [Dav08], [Kin07]: the same
neighbourhood, a little more sensitive. The published model needs only modest changes to match a typical adult's
settings: `EGP0` 0.0149 and `VG` 0.173 for ISF 50 and CR 10.

A **basal schedule** (different rates through the day) is turned into a pattern of sensitivity. The patient is fitted
at the schedule's time-weighted mean, and `M_S(t) = mean / schedule(t − 60 min)`, interpolated linearly: a schedule
written by a clinician leads the need it covers by about the insulin's delay. A patient given a schedule gets its
dawn effect from the schedule, and the random nightly dawn of §7.6 is then off unless asked for.

### 4.4 Presets

Output of the reference implementation:

| Preset | Weight | True basal | ISF | CR | `ks` | `EGP0` | `VG` |
|---|---|---|---|---|---|---|---|
| `adult-average` (the reference adult) | 70 kg | 0.80 U/h | 50 | 10 | 0.425 | 0.0149 | 0.173 |
| `adult-sensitive` | 60 kg | 0.45 U/h | 90 | 16 | 0.653 | 0.0149 | 0.173 |
| `adult-resistant` | 100 kg | 1.80 U/h | 22 | 5 | 0.254 | 0.0141 | 0.143 |
| `adult-high-dose` | 110 kg | 3.00 U/h | 12 | 3 | 0.158 | 0.0137 | 0.146 |
| `teen` | 55 kg | 1.00 U/h | 40 | 8 | 0.282 | 0.0159 | 0.217 |
| `child` | 30 kg | 0.40 U/h | 150 | 18 | 0.479 | 0.0187 | 0.204 |

Every preset reaches its ISF and CR exactly, inside the bounds. `adult-high-dose` is a person who needs well
over 100 U a day (72 U of it basal): the range in which the size of a dose changes how it is absorbed (§5.5), and in
which a pump's largest single bolus and its reservoir become limits a driver has to handle. The reference adult has basal plasma insulin
11.5 mU/L and, with no insulin at all, a plateau of 341 mg/dL where kidney loss balances liver output.

## 5. Insulin

### 5.1 The patient's insulin

Insulin under the skin is the two-depot chain of §3.1 with one time constant, `tmaxI`. After a bolus, plasma insulin
peaks 7–9 minutes after `tmaxI`; the disposal and liver actions peak about 30 and 45 minutes after it.

| Insulin type | `tmaxI` | Plasma peak | Measured, for comparison |
|---|---|---|---|
| `rapid` (aspart, lispro) | 55 min | 63 min | aspart: plasma peak 70 min, peak effect 135 min at 0.2 U/kg [Hei15]; pump users' aspart peak varies 27 % within one person [Hai13] |
| `faster-aspart` (Fiasp) | 48 min | 57 min | plasma peak 63 min, peak effect 124 min; twice the exposure in the first 30 min [Hei15] |
| `ultra-rapid-lispro` (Lyumjev) | 42 min | 51 min | plasma peak 57 min, half-maximum at 13 min against 27 min for lispro [Lyu], [Lin20] |

The `rapid` value is the published one. The other two were chosen here to move the plasma peak by the measured
differences. One time constant cannot match both the early rise and the peak of the ultra-rapid insulins: they start
sooner than they peak sooner. A fast absorption route fixes that; a patient can ask for it (§5.6).

What the measurements say that this stage reproduces, and what it leaves out:

- **Basal and bolus are the same insulin.** A pump's basal is a stream of small doses through the same depots, so a
  change of basal rate acts as slowly as a bolus: after a step in rate, plasma insulin moves within 15–30 minutes,
  the effect on glucose within 30–60 minutes, and the new steady state takes several hours [Hei09]. Runs V8 and V9
  show a stopped basal doing nothing visible for an hour.
- **Off by default: dose size.** Large boluses act later and longer: lispro's peak effect comes at 112, 149 and 192
  minutes for 8, 30 and 90 U [Gra22]. With the two depots as published every dose is absorbed at the same speed; a
  patient can ask for absorption that slows with the size of the depot (§5.5).
- **Left out here, added in §7.6:** the site. The same person's absorption varies 15–27 % from dose to dose
  [Hei02], [Fam16], and an infusion set absorbs faster as it ages: the peak effect of a bolus came at 97 minutes
  on day 1 and 79 on day 4, with the total effect unchanged [Swa09].
- **Not all insulin arrives.** Subcutaneous bioavailability is 55–80 % [Hum], [Lyu]. This is inside the fit (the
  sensitivities are fitted to delivered units) and only its variation appears, as the absorbed fraction of §7.

### 5.2 Curves the loops use

A loop does not model depots. It carries one curve per insulin setting: the fraction of a dose's effect delivered per
minute (activity) and the fraction still to come (IOB). The mirror core (§3.2) can use any of these as the patient's
insulin; the physiological core does not use them.

**Exponential** (Loop, oref0/oref1, AndroidAPS, Trio), with peak time `tp` and duration `td` in minutes [L388],
[oref], [LK]:

```
τ = tp · (1 − tp/td) / (1 − 2·tp/td)
a = 2·τ / td
S = 1 / (1 − a + (1 + a) · exp(−td/τ))
activity(t) = (S / τ²) · t · (1 − t/td) · exp(−t/τ)                                          0 < t < td
IOB(t)      = 1 − S · (1 − a) · ( (t²/(τ·td·(1 − a)) − t/τ − 1) · exp(−t/τ) + 1 )
```

| Setting | `tp` | `td` | Where |
|---|---|---|---|
| rapid-acting | 75 | 300 at least; 360 common | oref, AndroidAPS, Loop |
| ultra-rapid (Fiasp) | 55 | same | oref, AndroidAPS, Loop |
| Lyumjev | 45 (AndroidAPS), 55 (Loop) | same | [AAPS], [LK] |
| free peak | chosen by the user (oref0 allows 50–120 for rapid, 35–100 for ultra-rapid) | same | oref, AndroidAPS |

Loop adds a 10-minute delay before its curves start. As `td` grows, the exponential curve becomes exactly the
absorption flux of §3.1 with `tmaxI = tp`: the loops' activity curve has the shape of insulin *leaving the depot*,
cut off at `td`, with no separate plasma or action stage.

**Bilinear** (the first oref0 curve): a triangle. Activity rises linearly to a peak at `75 · DIA/180` minutes and
falls linearly to zero at `DIA`; IOB is its remaining area.

**Walsh** (older Loop, many pump bolus calculators): fourth-order polynomials of IOB against time for durations of
3, 4, 5 and 6 hours [Wal14], [LK]. They are not built into the reference model; the mirror core accepts any table of
IOB against time, which covers them.

### 5.3 How the patient looks to a loop

Percent of a bolus's effect a loop curve says is used up (output of the reference implementation):

| Loop curve | Peak | 30 | 60 | 90 | 120 | 180 | 240 | 300 | 360 min |
|---|---|---|---|---|---|---|---|---|---|
| exponential 75 / 360 | 75 | 7 | 22 | 39 | 55 | 79 | 93 | 99 | 100 |
| exponential 55 / 360 | 55 | 11 | 32 | 52 | 69 | 89 | 97 | 100 | 100 |
| exponential 45 / 360 | 45 | 15 | 40 | 62 | 77 | 93 | 98 | 100 | 100 |
| exponential 75 / 300 | 75 | 8 | 24 | 42 | 59 | 84 | 97 | 100 | 100 |
| bilinear, DIA 3 h | 75 | 7 | 27 | 57 | 81 | 100 | 100 | 100 | 100 |
| bilinear, DIA 5 h | 125 | 2 | 10 | 22 | 38 | 73 | 93 | 100 | 100 |

Percent of the 6-hour glucose fall the physiological patient has made after a 1 U bolus at 150 mg/dL (against the
same run without the bolus), and the minute of fastest fall:

| Patient insulin | Fastest fall | 30 | 60 | 90 | 120 | 180 | 240 | 300 | 360 min |
|---|---|---|---|---|---|---|---|---|---|
| `tmaxI` 42 (ultra-rapid lispro) | 68 | 6 | 30 | 60 | 84 | 107 | 111 | 106 | 100 |
| `tmaxI` 48 (faster aspart) | 74 | 4 | 25 | 52 | 75 | 101 | 108 | 105 | 100 |
| `tmaxI` 55 (rapid) | 80 | 4 | 21 | 44 | 66 | 94 | 104 | 104 | 100 |
| `tmaxI` 70 (a slow site) | 93 | 2 | 14 | 33 | 52 | 81 | 96 | 101 | 100 |

Reading the two together:

- The `rapid` patient falls fastest at 80 minutes and is 21 % done at one hour: the loops' rapid curve (peak 75, 22 %
  at one hour) describes it well for the first hour. After that the patient runs ahead of the curve (66 % against 55 %
  at two hours).
- The patient's fall overshoots and comes back (104 % at 4–5 hours). Glucose pulled below its steady level drifts
  back up. A loop's curve has no such return; it is one reason a real correction "wears off".
- The loops' ultra-rapid settings (peaks 55 and 45) are much faster than the measured difference between the insulins.
  Against a `faster-aspart` patient the 55-minute curve expects 32 % of the effect at one hour and the patient has
  delivered 25 %.
- A triangle with a 3-hour DIA says everything is over at 3 hours, when the rapid patient still has movement to come.
  This is the known hazard of a short DIA: insulin stacking [Wal14].

### 5.4 Insulin on board, the patient's version

For display and tests the model reports its own insulin on board: `(S1 + S2 + I·VI·W) / 1000` units above what the
true basal would hold there. It is not the loop's IOB, and the difference between the two is one of the things the
app shows.

### 5.5 Dose size: absorption that slows with the depot (opt-in)

A large amount of insulin under the skin is absorbed more slowly than a small one: the depot's surface grows less
than its volume. The measurements:

- Lispro in obese people with type 2 diabetes at 10, 30 and 50 U: plasma peak at 56, 89 and 130 minutes, peak effect
  at 130, 175 and 245 minutes, and a fitted absorption rate of 0.046, 0.018 and 0.018 per minute [Gag10].
- Lispro in type 1 diabetes at 8, 30 and 90 U: peak effect at 112, 149 and 192 minutes [Gra22].
- Aspart, 18 U as one depot against nine depots of 2 U in type 1 diabetes: peak effect at 127 against 68 minutes,
  with the same maximum [Mad13].

The model's two depots (§3.1) have one absorption time whatever they hold. With `depotSlow` set, the time grows with
the insulin in the two depots, `D = (S1 + S2) / 1000` units:

```
tm = tmaxI × site multiplier × (1 + depotSlow · D / (D + depotHalf))
```

It is a saturating curve: at `D = depotHalf` half of the slowing is reached, and a very large depot is absorbed
`1 + depotSlow` times slower, never more. As a depot empties it speeds up again. The basal's own depot counts, so a
person on a high basal rate absorbs every bolus a little slower than a person on a low one: at 3 U/h it holds about
5 U. The steady state at a constant delivery is the fixed point of `S2 = u·tm`, `S1 = (1 − fast share)·u·tm`; glucose on
the true basal is as flat as before (§8.4).

`depotSlow` is 0 by default: the published model, the golden vectors and every number elsewhere in this spec. The
values to use when it is wanted, fitted here to the series above, are `depotSlow = 1.5`, `depotHalf = 60 U` with
`tmaxI = 45 min` for a rapid analogue (the smaller `tmaxI` keeps an ordinary dose where it was). `packages/model`
has them as `DOSE_DEPENDENT_INSULINS`, one set for each insulin of §5.1, and `insulinParameters(insulin, true)`
returns the set for a fit. In the app it is the model setting `doseEffects` (the box "Large doses and large meals act
slower" on the tuning page), which also turns on the gut ceiling of §6.4; changing it is a change of patient, so the
patient starts again. Reference adult, one bolus on its basal of 0.8 U/h; "peak effect" is the peak
of the glucose infusion in a clamp run on the model (plasma glucose put back to its start every minute):

| Dose | Plasma peak, plain `rapid` | Plasma peak, dose-dependent | Peak effect, plain `rapid` | Peak effect, dose-dependent | Measured peak effect |
|---|---|---|---|---|---|
| 2 U | 63 min | 59 min | 96 min | | |
| 8 U | 63 | 66 | 104 | 106 min | 112 [Gra22] |
| 14 U (0.2 U/kg) | 63 | 71 | | | plasma peak 70 for aspart [Hei15] |
| 15 U | 63 | | 113 | 123 | |
| 30 U | 63 | 83 | 122 | 146 | 149 [Gra22]; 175 in obese type 2 [Gag10] |
| 50 U | 63 | 92 | 129 | | 245 in obese type 2 [Gag10] |
| 90 U | 63 | 102 | 135 | 190 | 192 [Gra22] |

The plain model's peak effect already moves a little with dose (its insulin actions take longer to fill and empty at a
large dose); the depot term adds the rest. The series in obese people with type 2 diabetes is steeper than this
setting: blood flow in their subcutaneous fat was 64 % lower [Gag10]. For such a person raise `depotSlow` or lower
`depotHalf`.

What this does not do: a pump's boluses of a few tenths of a unit every few minutes are treated as one shared depot
with the basal, which no clamp study has measured; and the fall in effect per unit at large doses (the body's
response saturating) is not modelled (§11).

### 5.6 The fast route of the ultra-rapid insulins (opt-in)

Ultra-rapid lispro reaches half of its peak plasma level at 13 minutes against 27 for lispro, and peaks at 57 minutes
[Lin20], [Lyu]: it starts sooner by more than it peaks sooner, which one absorption time cannot do (§5.1). With
`fastFraction = f` set, that share of every delivery, basal and bolus, enters the second depot directly:

```
dS1/dt = (1 − f)·u − S1/tm              a bolus adds (1 − f)·1000·B to S1 and f·1000·B to S2
dS2/dt = f·u + (S1 − S2)/tm
```

No insulin is lost and no state is added. The UVA/Padova simulator's insulin stage has the same idea, a second route
from the first depot to plasma [Dal07]. `fastFraction` is 0 by default. The value to use for ultra-rapid lispro
when it is wanted is 0.2, together with the dose-dependent absorption of §5.5 (`tmaxI = 45`, `depotSlow = 1.5`,
`depotHalf = 60`). Reference adult, 14 U (0.2 U/kg):

| Patient insulin | Half of peak plasma level at | Plasma peak | Share of exposure in the first 30 min |
|---|---|---|---|
| plain `rapid` (`tmaxI` 55) | 21 min | 63 min | 7.2 % |
| plain `ultra-rapid-lispro` (`tmaxI` 42) | 17 | 51 | 11.2 % |
| dose-dependent rapid (§5.5) | 23 | 71 | 6.0 % |
| dose-dependent ultra-rapid lispro, `fastFraction` 0.2 | 11 | 57 | 11.3 % |
| measured: lispro / ultra-rapid lispro [Lin20], [Lyu] | 27 / 13 | / 57 | |

Its peak effect in the model's clamp comes at 91, 109 and 131 minutes for 7, 15 and 30 U: the later, longer action
of larger doses that the dose-ranging studies show.

Faster aspart is given a smaller share, `fastFraction = 0.12` on the same dose-dependent absorption: half of its
peak plasma level at 16 minutes and the peak at 63 minutes for 14 U, with 9.2 % of the exposure in the first 30
minutes, one and a half times the dose-dependent rapid analogue's. The measurement is a peak at 63 minutes and twice
the early exposure [Hei15]; the model's early exposure is short of that, and 0.12 is chosen so that the peak stays
where it was measured.

## 6. Carbohydrate

### 6.1 The gut

Carbohydrate passes two compartments with one time constant `tmaxG` (§3.1); a fraction `AG` of it ever appears as
glucose. For one meal the appearance is `AG · D · t · exp(−t/tmaxG) / tmaxG²`: it peaks at `tmaxG`, half has appeared
at `1.68 · tmaxG` and 90 % at `3.89 · tmaxG`.

### 6.2 Meal types

A meal is one or more **channels**, each a share of the carbs with its own `tmaxG` and start delay:

| Type | Channels (share, `tmaxG`, delay) | Half absorbed | Basis |
|---|---|---|---|
| `glucose` (tablets, juice) | 100 %, 20 min | 34 min | 15 g of glucose relieves a low in about 14 min [Sla90]; value chosen here |
| `fast` (sweets, white bread) | 100 %, 30 min | 50 min | chosen here |
| `mixed` (an ordinary meal; default) | 100 %, 40 min | 67 min | the published value [H04]; median of the 2010 population [Wil10] |
| `slow` (low glycaemic load, pasta, legumes) | 100 %, 60 min | 101 min | complex-carbohydrate meals in T1D absorb in two phases over hours [Ell13] |
| `high-fat` (pizza, fried food) | 40 %, 45 min; 60 %, 100 min after a 30 min delay | about 3 h | fat and protein delay the rise and add a late one from about 3 h; such a dinner needs more insulin, later [Wol13], [Sma13], [Bel15] |
| custom | any list of channels | | |

The loops have their own carb models: Loop offers absorption times of 0.5, 3 and 5 hours for lollipop, taco and
pizza; oref assumes a minimum absorption per 5 minutes and watches the deviations. Which meal type the patient eats
and what the loop is told are separate inputs on purpose.

### 6.3 Left out

- **A ceiling on absorption** is off by default and described in §6.4.
- **Protein and fat as their own inputs.** They enter only through the `high-fat` type and the sensitivity events of
  §7.5. The extra insulin a high-fat meal needs (about 40 % more in [Wol13]) can be given as a sensitivity event.
- **Alcohol** (it cuts liver output for hours): an `M_E` event does it by hand.

### 6.4 A ceiling on gut absorption (opt-in)

The stomach empties at a limited rate, about 1 to 4 kcal a minute [Mar13], so a large meal is a long plateau of
glucose and not a tall spike. Without a ceiling every meal in this model has the same timing whatever its size, and
the gut flux grows in proportion: a 121 g `mixed` meal in a 70 kg adult would pass 53 g an hour at its peak and be
half absorbed at 67 minutes. Measured in young people with type 1 diabetes, a 121 g meal of high glycaemic load had
a quarter, a half and three quarters of its glucose in the blood by 56, 100 and 153 minutes, and one of low
glycaemic load by 88, 175 and 270 minutes [Ell13].

The 2010 simulator limits the gut flux to a ceiling drawn between 0.02 and 0.035 mmol/kg/min, by stretching the
absorption time while the flux would exceed it [Wil10]. With `ugCeil` set, this model does the same, for all the
meals in the gut together:

```
UG_raw = Σ_c D2_c / tmaxG_c / W
if UG_raw > ugCeil:   every channel's rates (both compartments) are multiplied by ugCeil / UG_raw, so UG = ugCeil
```

No carbohydrate is lost: what cannot pass now waits. `ugCeil` is 0 (no ceiling) by default. The value to use when one
is wanted is 0.035 mmol/kg/min (`UG_CEIL`), the top of the published range, which is 26 g of glucose an hour in a
70 kg adult and reproduces the high-glycaemic-load meal. A quarter, a half and three quarters absorbed, `mixed`
meal, 70 kg:

| Meal | No ceiling | `ugCeil` 0.035 | `ugCeil` 0.025 | Measured [Ell13] |
|---|---|---|---|---|
| 20 g, 40 g | 38 / 67 / 108 min | the same | the same | |
| 75 g | 38 / 67 / 108 | 42 / 76 / 116 | 53 / 100 / 148 | |
| 121 g | 38 / 67 / 108 | 59 / 114 / 169 | 80 / 156 / 233 | 56 / 100 / 153 (high load); 88 / 175 / 270 (low load) |

The ceiling is per kilogram, so the same meal is a longer plateau in a child than in an adult. Rescue carbohydrate
shares the ceiling with a meal already in the gut. The fit (§4.3) uses a 40 g meal, which the ceiling at 0.035 does
not touch in an adult.

## 7. Things that change the patient

### 7.1 The modifiers

Everything that happens to the patient, apart from insulin and carbs, acts through five numbers:

| Modifier | Neutral | Acts on | Range allowed |
|---|---|---|---|
| `M_S` | 1 | multiplies all three insulin actions | 0.2–5 |
| `M_E` | 1 | multiplies liver output | 0.3–3 |
| `F_ex` | 0 | extra uptake that needs no insulin, mmol/kg/min | 0–0.03 |
| absorbed fraction | 1 | share of delivered insulin that reaches the depot | 0–1 |
| site multiplier | 1 | multiplies `tmaxI` | 0.5–2 |
| `M_G` (digestion) | 1 | multiplies every gut rate (§3.1); 0 stops digestion | 0–1 |

`M_G` is moved only by the digestion event of §7.5; nothing drawn by the variability layer touches it.

Several causes can act at once: their `M_S` and `M_E` multiply, their `F_ex` add. Each cause is an **event** with a
start, a length and a shape (step, ramp, raised cosine, exponential decay), so every one can be listed, cancelled and
replayed.

### 7.2 Exercise

Working muscle takes up glucose without insulin, up to 50 times its resting rate, and for hours afterwards the body is
more sensitive to insulin while it refills its stores [Rid17]. In adolescents with type 1 diabetes the glucose needed
to stay level rose during 45 minutes of moderate exercise and again 7 to 11 hours later [McM07]. Aerobic exercise on
unchanged basal lowered glucose from 9.2 to 5.8 mmol/L in 45 minutes in one study [Yar13]. Very hard or short maximal
effort does the opposite for a while: adrenaline raises liver output and glucose rises [Mar02].

| Intensity | During: `F_ex` | During: `M_S` | During: `M_E` | Afterwards |
|---|---|---|---|---|
| `light` (walking) | 0.004 | ramps to 1.15 | 1 | `M_S` 1.15 decaying to 1, time constant 3 h |
| `moderate` (jogging, cycling) | 0.012 | ramps to 1.5 | 1 | `M_S` 1.5 decaying to 1, time constant 6 h |
| `hard` (intervals, competition) | 0.012 | ramps to 1.5 | 1.6 for the effort and 30 min after | as moderate |

All the values in the table were chosen here; the moderate row was set so that run V12 (45 minutes from 140 mg/dL
on unchanged basal) falls about 60 mg/dL, as in [Yar13]. The model keeps the after-effect as one decay; the second, late rise in need found by
[McM07] is not modelled. Published exercise models for the same core and for the UVA/Padova core are [Res19],
[Bre08e] and [Dal09].

### 7.3 Dawn and the time of day

In the hours before waking, growth hormone released overnight makes the body resist insulin: liver output goes up and
uptake down [Cam85]. Measured in type 1 diabetes, the insulin needed to hold glucose rose about 20 % between the
middle of the night and the morning, in most but not all people and not equally every night [Per91]; left uncovered
it is worth 15–25 mg/dL [Por13]. Beyond dawn there is no time-of-day pattern of insulin sensitivity common to people
with type 1 diabetes: individuals have their own, in different directions [Hin13].

The model's dawn is a dip in `M_S` shaped as a raised cosine from 03:00 to 08:00, deepest at 05:30. A depth of 0.25
with the basal unchanged raises the reference adult from 100 to 120 mg/dL (run V13). The depth is drawn each night
(§7.6), or the pattern comes from the basal schedule (§4.3).

### 7.4 Counter-regulation

A healthy body answers falling glucose with glucagon and adrenaline, starting near 68 mg/dL [Sch87], [Mit91]. In type
1 diabetes the glucagon answer is lost within a few years [Ger73], [Bol83] and the adrenaline answer weakens after
recent lows [Dag93]. Night-time lows do not cause high morning glucose by rebound [Tor87].

The model therefore has counter-regulation **off by default** (`ρ = 0`): nothing but carbohydrate and less insulin
brings a low back up. For a patient with some response left:

```
drive = max(0, (3.9 − G) / 3.9)             G in mmol/L
z ← z + (drive − z) / 20                    once a minute
liver output is multiplied by (1 + ρ · z)
```

With `ρ = 2`, a doubled basal settles at 58 instead of 45 mg/dL (runs V10 and V10b).

### 7.5 Illness, stress and site trouble as events

| Event | Effect | Basis |
|---|---|---|
| Stress, adrenaline | `M_S` × 0.8, `M_E` × 1.15, for 1–3 hours | direction from the counter-regulatory hormones [Mit91]; sizes chosen here |
| Illness | `M_S` × 0.5–0.8 for days | insulin needs rise in infection; no measured size was found, so the range is chosen here |
| Hormonal cycle | `M_S` × 0.9–1.0 for the luteal week, off by default | under closed loop, insulin delivery did not differ significantly between cycle phases in 16 women [Lev22]; some individuals report more |
| Injection into scarred tissue (lipohypertrophy) | absorbed fraction × 0.8 and the bolus spread of §7.6 several times larger | absorption 20 % lower and 3 to 5 times more variable than in healthy tissue [Fam16] |
| Infusion site failing | absorbed fraction falls toward 0, by step or ramp | |
| Infusion site old or inflamed | site multiplier above or below 1 | absorption is faster late in a set's life [Swa09] |
| Pump stopped, occlusion | no insulin: handled by the delivery the model is given | runs V8, V9 |
| Digestion slowed or stopped (`digestion`): gastroparesis, a stomach illness, vomiting | `M_G` × factor (0–1) for its length, in and out over its ramp. Food eaten meanwhile waits in the gut and is absorbed when digestion returns; nothing is lost | gastric emptying is delayed in 30–50 % of people with long-standing diabetes and sets the timing of the glucose rise [Mar13]; sizes chosen here |

The digestion event is the test for a loop that doses for carbohydrate it was told about: the carbs are entered,
the insulin is given, and the glucose does not come. It is started by hand or from a script
(`{ "kind": "event", "type": "digestion", "factor": 0, "minutes": 240 }`), never drawn.

### 7.6 The body's own variability

With the right basal and nothing happening, a real person's glucose still wanders. A loop exists to cope with
exactly this, so a bench patient without it tests very little. The model has it in two seeded layers on top of a
response that is itself exact:

1. **The response is exact.** Given the insulin delivered, the carbs eaten and the modifiers of §7.1, glucose follows
   the equations of §3 to §6 and nothing else. No noise is added to the response. (The sensor's noise is the
   sensor's, §8.2.)
2. **Drift: insulin resistance moves through the day.** A person's sensitivity follows their own daily pattern, dips
   before waking, and wanders from hour to hour and from day to day. So a stated basal rate is right on average and
   wrong at most hours, and a loop spends its time correcting for that. One setting, `drift`, sets how strong this
   is. At 0 the body needs exactly its stated basal.
3. **Disturbances: things that happen to the person and that nobody tells the loop.** A stressful hour, a burst of
   glucose from the liver, an illness, a walk, a weak infusion site, food that was never entered. Each has a rate,
   a severity and a shape; one setting, `chaos`, scales how often and how hard they come. At 0 none happen. Each can
   also be started by hand, with a chosen size.

With `drift` and `chaos` both at 0 the patient is the deterministic test mode: on its stated basal, glucose is flat.

The evidence that the body's own variation is large:

- In adults with type 1 diabetes under closed loop for 12 weeks, the insulin needed varied from day to day with a
  coefficient of variation of 31 % overnight, 22 % in the daytime and 17 % for the whole day [Rua16]. Fitted to the
  same data, a person's insulin sensitivity varied by 38–79 % from day to day and the time to peak insulin action by
  27–48 % [Rua17]; those figures also absorb everything the fitted model did not contain.
- Sensitivity differs by time of day, and not the same way in everyone: in 19 adults with type 1 diabetes it was
  5.1 at breakfast against 7.6 at lunch and 7.2 at dinner (10⁻⁴ dL/kg/min per µU/mL), a difference that was not
  significant for the group because individuals went in different directions [Hin13].
- The dawn rise is present on some nights and not others in the same person [Per91].
- The same dose of the same rapid insulin in the same person with type 1 diabetes, into healthy tissue, differs from
  one day to another by 11–15 % in how much is absorbed and 23 % in its effect [Fam16]; earlier work found 15–25 % for
  the effect [Hei02], [Hei98]. In pump users the time of the plasma peak varies 27 % within a person [Hai13].
- The same food in the same person gives a glucose response that varies by 20 % (in 63 healthy adults) [Mat16].
- Small things count: walking after a meal cut the glucose rise from it by more than half in people with type 1
  diabetes [Man12].
- The simulators used for regulatory work add variability deliberately: the UVA/Padova simulator gives each virtual
  person a daily pattern of insulin sensitivity and varies it from day to day with SD 20 % [Vis15], [Vis18]; the
  Cambridge simulator oscillates its parameters by 5 % and varies carbohydrate bioavailability by 20 % between meals
  [Wil10].

Every source below has its own random stream (§8.3; the number in the first column), so changing one never alters
another's draws.

#### Drift: resistance through the day

```
M_S = pattern(t) · (1 − dawn(t)) · exp(u_hour + u_day)        times any disturbance or event in force
```

| # | Part | What it is | Size at `drift` 1 | Setting names | Basis |
|---|---|---|---|---|---|
| 2 | Daily pattern | the patient's own curve of sensitivity over the day (below) | depth 0.31 | `pattern`, `pattern_depth` | periods, classes and their shares [Vis15]; depth from [Hin13]: 5.1 is 0.69 of the mean of 7.6 and 7.2 |
| 3 | Dawn | each night's depth of the §7.3 dip, 03:00 to 08:00 | N(0.20, 0.10²), clipped to 0–0.45 | `dawn_mean`, `dawn_sd` | a 20 % rise in insulin need is a 17 % fall in sensitivity [Per91]; absent on some nights |
| 0 | Hour to hour | `u_hour`, a mean-reverting random walk added to `ln M_S` | SD 0.10, time constant 180 min | `sens_fast_sd`, `sens_fast_tau` | the Cambridge simulator's 5 % with a 3 h period [Wil10] as a floor; chosen here |
| 1 | Day to day | `u_day`, the same, slower | SD 0.15, time constant 1440 min | `sens_slow_sd`, `sens_slow_tau` | with the hour-to-hour walk a total SD of 0.18, beside the UVA/Padova 0.20 [Vis15] and the 17–31 % of [Rua16] |

**The daily pattern.** The day has three periods: morning 04:00–11:00, afternoon 11:00–17:00, evening and night
17:00–04:00. In each the patient's sensitivity is high (h) or low (l), which gives seven classes, with the share of
people in each [Vis15]:

| Class (morning, afternoon, evening and night) | hhh | hhl | hlh | hll | lhh | lhl | llh |
|---|---|---|---|---|---|---|---|
| Share | 0.10 | 0.05 | 0.05 | 0.10 | 0.20 | 0.20 | 0.30 |

`pattern` is a class name, or `draw` (the default): one uniform draw from stream 2 when the patient is made, taking
the first class at which the running sum of the shares exceeds it, in the table's order.

```
level(period) = 1 for h, 1 − depth for l                       depth = min(0.31 · drift, 0.60)
raw(t)        = the level of the period t is in; within 30 minutes of an edge (04:00, 11:00, 17:00) it passes from the
                earlier level a to the later level b as a + (b − a) · ½ · (1 − cos(π · x / 60)), x = minutes into the hour
pattern(t)    = raw(t) · mean over the day's 1440 minutes of 1 / raw
```

The last line makes the insulin need (`1 / pattern`) average 1 over the day, so the stated basal is the day's mean
need. A depth of 0.31 is what the group means of [Hin13] show; [Vis15] sets a low period at 0.4 of a high one, which
is `drift` 2 here (the cap of 0.60). The hour-long blend is chosen here; the published model steps.

What each class does by itself (reference adult on its flat 0.8 U/h, no loop, depth 0.31, third day; `--disturbances`):

| Class | Sensitivity factor: morning / afternoon / evening and night | Fasting glucose over the day, mg/dL | At 08:00 / 14:00 / 22:00 / 03:00 |
|---|---|---|---|
| hhh | 1.00 / 1.00 / 1.00 | 100 | 100 / 100 / 100 / 100 |
| hhl | 1.20 / 1.20 / 0.83 | 74–132 | 94 / 75 / 108 / 129 |
| hlh | 1.11 / 0.77 / 1.11 | 78–124 | 78 / 107 / 97 / 84 |
| hll | 1.32 / 0.91 / 0.91 | 71–122 | 77 / 90 / 111 / 121 |
| lhh | 0.78 / 1.13 / 1.13 | 77–127 | 112 / 104 / 80 / 77 |
| lhl | 0.92 / 1.34 / 0.92 | 71–119 | 115 / 80 / 94 / 106 |
| llh | 0.86 / 0.86 / 1.24 | 73–130 | 100 / 122 / 83 / 73 |

A patient given a basal schedule takes its pattern from the schedule instead (§4.3), and the drawn class and the
nightly dawn are then off unless asked for.

**The walks** are Ornstein–Uhlenbeck processes stepped once a minute: `u ← u·a + SD·√(1 − a²)·N(0,1)` with
`a = exp(−1/τ)`, started from a draw of their stationary distribution.

**`drift`** (0 to 2, default 1) multiplies the pattern's depth (to the cap), the dawn SD and the two walk SDs; the
mean dawn depth is `0.20 · min(drift, 1)`. At 0 nothing is drawn each minute and `M_S` is 1.

#### Disturbances

Each timed disturbance is an event (§7.1) with a start, a length and a severity `s`. While awake (07:00 to 22:00) or
at any hour, as the table says, it starts in a given minute with probability `rate · chaos / 900` (awake) or
`rate · chaos / 1440` (any hour), by one uniform draw a minute from its own stream. When it starts, the same stream
gives its length (uniform in the range, whole minutes) and then its severity (uniform in the range, times the chaos
severity factor). Effects multiply on `M_S`, `M_E` and the absorbed fraction and add on `F_ex`, with each other and
with the drift.

| # | Disturbance | What it does, at severity `s` | Rate a day at `chaos` 1 | Length | Severity | By itself (below) | Basis |
|---|---|---|---|---|---|---|---|
| 9 | `stress`: a stressful or adrenaline hour | `M_S` × (1 − 0.20·s), `M_E` × (1 + 0.15·s); in over 10 min, out over 20 min after its end | 0.4, awake | 60–180 min | 0.5–1.5 | 120 min: +33 mg/dL | §7.5 |
| 11 | `liver`: a burst of glucose from the liver | `M_E` × (1 + 1.00·s·pulse), the pulse a raised cosine over its length | 0.3, any hour | 30–90 min | 0.5–1.5 | 60 min: +26 | the stress hormones raise liver output [Mit91], [Mar02]; size chosen here |
| 12 | `illness`: resistance raised for hours or days | `M_S` × (1 − 0.35·s); in over 3 h, out over 6 h after its end | 0.02, any hour | 12–72 h | 0.6–1.4 | 24 h: +35 after 4 h, +110 at its end | §7.5 (`M_S` × 0.5–0.8) |
| 8 | `activity`: a walk, housework | §7.2 light: `F_ex` 0.004·s; `M_S` rises to 1 + 0.15·s over its length, then decays with a time constant of 3 h | 3, awake | 10–40 min | 0.5–1.5 | 30 min: −17 | light walking matters [Man12]; §7.2 |
| 13 | `exercise`: unplanned harder exercise | §7.2 moderate: `F_ex` 0.012·s; `M_S` rises to 1 + 0.5·s, then decays with a time constant of 6 h: the delayed drop | 0.15, awake | 20–60 min | 0.6–1.2 | 45 min: −45 at its end, still −25 after 8 h | §7.2 |
| 14 | `weak_site`: insulin acting weaker | absorbed fraction × (1 − 0.30·s); in and out over 30 min | 0.1, any hour | 3–12 h | 0.5–1.5 | 8 h: +59 | absorption 20 % lower in scarred tissue [Fam16]; §7.5 |
| 6 | Site change: insulin acting faster or slower | at each site change (every 3 days) `tmaxI` × `exp(N(0, (0.15·chaos)²))` | every site | | | | peak time 18 % earlier on day 4 than day 1 [Swa09]; 27 % within-person variation of the plasma peak [Hai13] |
| 7 | `snack`: unannounced carbs | 3–10 g of `fast` carbs, times the chaos severity factor | 1.5, awake | | | 6.5 g: +28; 15 g: +64 | chosen here |
| 15 | `missed_meal`: a meal nobody entered | 15–40 g of a `mixed` meal, times the chaos severity factor | 0.15, awake | | | 30 g: +114 | chosen here |
| 4 | Each meal absorbs differently | per meal: absorption time × `exp(N(0, (0.25·chaos)²))`, bioavailability × `exp(N(0, (0.20·chaos)²))`, capped at 1 | every meal | | | | `tmaxG` log-SD 0.25 and bioavailability ±20 % between meals [Wil10]; 20 % response variation [Mat16] |
| 5 | Each bolus absorbs differently | per bolus: absorbed fraction × `exp(N(0, (0.10·chaos)²))` | every bolus | | | | 11–15 % in amount absorbed [Fam16] |
| 16 | Sensor events: a false low while lying on the sensor; a gap | §8.2 `compression`: 24·s mg/dL deep for 45 min, between 00:00 and 06:00; `dropout`: 10–30 min with no readings | 0.1 a night; 0.2 a day | | 0.5–1.5 | none on glucose: the sensor's reading only | [Fac16], [Men13]; rates chosen here |

The setting names are the disturbance's name with `_rate`, `_minutes` and `_severity`; for the per-dose rows
`meal_time_cv`, `meal_bio_cv`, `bolus_cv`, `site_cv` and `site_days`.

- **`chaos`** (0 upward, default 1) multiplies every rate and every per-dose spread. The chaos severity factor is
  `min(1.5, 0.5 + 0.5 · chaos)`: 0.75 at 0.5, 1 at 1, 1.5 from 2 upward. It multiplies each drawn severity and the
  grams of unannounced carbs. At 0 nothing is drawn.
- **Carbs** that start as a disturbance draw their grams from their own stream and then, like any meal, their two
  meal factors from the meal stream (4). Within one minute, meals that a scenario or a person schedules come first,
  then disturbances in the table's order: stress, liver, illness, activity, exercise, weak site, snack, missed meal.
- **Started by hand.** Any disturbance can be started at any time with a given length and severity, or grams and
  meal type for carbs, whatever `chaos` is; nothing is then drawn for it except a carb disturbance's meal factors.
  The hormonal cycle of §7.5 and the larger site and illness events are started only this way.
- **The "By itself" column** is the reference adult fasting at 100 mg/dL on its basal with no loop, the disturbance
  starting at severity 1 ([disturbances.out](research/disturbances.out)).
  With nothing answering, the body returns slowly: the 120-minute stress is still +19 mg/dL eight hours on, and the
  30 g missed meal +72.
- The sensor events belong to the sensor, not the body, and are drawn from stream 16 of the run seed so that the
  sensor's noise sequence is not disturbed. The reference implementation does not have them.

**Levels.** One setting gives both strengths:

| Level | `drift` | `chaos` | Meant for |
|---|---|---|---|
| `off` | 0 | 0 | the deterministic test mode: the body is exactly its settings |
| `low` | 0.5 | 0.5 | a steady person on quiet days |
| `realistic` | 1 | 1 | the default |
| `high` | 1.6 | 2 | a hard-to-manage person, growth, illness; stress tests |

Each setting can also be given on its own, overriding the level.

**Nothing centres the patient.** The stated basal is the day's mean need at the middle of the walks. The drift and
the disturbances move glucose away from where that basal would hold it, and nothing in the model brings it back: that
is the loop's work, or a person's corrections (§9.3 shows both the size and the direction with no loop).

The sizes above are guided by the evidence and several are chosen here outright; they are checked through the
statistics of §9.3. They are the part of this spec most in need of comparison with real traces (§11).

### 7.7 Daily life

The variability of §7.6 is what happens to a body; it leaves out what a person does. Without someone pressing buttons
the patient never ate or exercised. The daily-life plan (`life.ts`, `planDay`) is that person: one local day of
ordinary living, drawn from the seed. It is an input to the model, like a button press, not part of the body: its
steps reach the body through the same meal and disturbance events (§6, §7.2, §7.5), and the server carries them out
at their times ([design §4.5](design.md#45-daily-life)).

**The day's randomness.** A day's plan depends only on the seed, the day's number (whole days from 1970-01-01 to its
local date) and the options, never on the days before. Its streams are `streamSeed(streamSeed(seed, 64), day)` and
then one sub-stream per part (0 the clock, 1 meals, 2 snacks, 3 exercise, 4 the messy parts, 5 stress and illness),
so changing how often there is exercise leaves what is eaten and how it is entered as it was. Stream 64 is clear of
the body's (0–15), sensor events (16) and the seeded history's routine and sensors (40 onward).

**The day,** with the defaults (all settable; weekday times, the weekend later by `weekendLater` = 90 minutes for
waking, bed and breakfast, and by half that for lunch and dinner):

| Part | Drawn as | Default |
|---|---|---|
| Waking, bed | the set time ± 20 / ± 30 minutes; bed at least 12 hours after waking | 07:00, 23:00 |
| Breakfast | set time ± `timeSpread`, at least 15 minutes after waking; skipped 10 % of weekdays, 20 % of weekend days; fast 40 %, else mixed | 07:30, 45 g |
| Lunch | ± `timeSpread`; skipped 5 %; mixed 80 %, slow 20 % | 12:30, 60 g |
| Dinner | ± `timeSpread`, at least 90 minutes before bed; 15 % bigger at the weekend; mixed 70 / slow 20 / high-fat 10 %, at the weekend 50 / 20 / 30 % | 18:30, 75 g |
| Meal size | set grams × (1 ± `sizeSpread`), uniform | ± 25 % |
| Snacks | `snacksPerDay` on average (its whole part always, one more with the chance of its fraction); 10–25 g fast; at a waking time at least an hour from a meal and out of exercise | 1 a day |
| Exercise | on a day with chance `exercisePerWeek` / 7. Brisk walk 30–60 min, run 25–50, bike ride 40–90, swim 30–45, gym 45–75, team sport 60–90, picked by weights 3 : 2.5 : 1.5 : 0.8 : 1.5 : 0.7; hard with chance 0 / 0.3 / 0.2 / 0.2 / 0.6 / 0.5 (§7.2); severity drawn per activity (0.5–0.8 for a walk up to 0.9–1.2 for a run or team sport). Weekdays in the morning (35 %, 20–60 minutes after waking) or after work (17:30–18:30); weekends morning, late morning (10:00–11:30) or evening. A meal that would fall from 30 minutes before to 30 minutes after it moves to 30 minutes after | 3 days a week |
| Stressful stretch | on a day with chance `stressDayRate`; 60–180 minutes, severity 0.7–1.4 (§7.5); at work hours (09:00–16:00) on a weekday | 10 % of days |
| Illness | on a day with chance `illnessRate`, starting at waking; 24–72 hours, severity 0.6–1.2 (§7.5) | 2 % of days |

**The messy parts of entering food.** Each meal is entered on time, late (chance `lateRate`, 10–45 minutes after
eating) or never (chance `missedRate`). An entered meal is counted wrong with chance `misjudgeRate`: by a factor of
0.60–0.85 two times in three, else 1.15–1.40 (people under-count more often than over). Every entry is rounded to the
nearest 5 g, as a person counts. A snack is entered on time, or never with chance `hiddenSnackRate`. Defaults: 10 %
never, 15 % late, 30 % counted wrong, half the snacks never entered.

| Part | Entered | Counted wrong |
|---|---|---|
| Meals | on time 75 %, late 15 %, never 10 % | 30 % of those entered |
| Snacks | on time 50 %, never 50 % | rounded to 5 g only |

A late entry is the carbs entered when the person remembers, dated then, not back-dated to the meal: the loop sees the
glucose rise first and the carbs afterwards. No bolus goes with any entry, as with the Eat button: the loop has to
cover the carbs itself.

These are chosen to look like an ordinary week, not fitted to data; they sit beside the body's own random snacks and
missed meals of §7.6, which go on as before (set `snack_rate` and `missed_meal_rate` to 0 to leave only the plan).

## 8. Numerics, sensor and randomness

### 8.1 The step

Each simulated minute, in this order:

1. Events due this minute start or stop; the variability layer draws and sets the modifiers (§7.6).
2. Meal channels whose start is this minute receive their carbohydrate; a bolus recorded for this minute is added to
   `S1`; the delivery rate `u` for the minute is set from the basal in force.
3. The counter-regulation state `z` takes one explicit Euler step.
4. All other states advance by one classical Runge–Kutta (RK4) step of 1 minute with the inputs held constant, and any
   state that would go negative is set to zero.
5. The mirror core, if selected, takes its step (§3.2).

The fastest rate in the model is `ke = 0.138 /min`, far inside the stability limit of a 1-minute RK4 step (about
2.8 /min). An implementation that uses another integrator must match the table of §9.2 to 0.5 mg/dL.

### 8.2 The sensor

A CGM measures interstitial fluid, which follows plasma with a delay: 5–7 minutes by tracer in healthy people and in
type 1 diabetes [Bas13], [Bas15], and longer in effect once the sensor's own filtering is added. Its error is not
white noise: it has a calibration part that lasts the sensor's life and a wandering part that is correlated from one
reading to the next [Bre08s], [Fac16]. Factory-calibrated sensors of the current generation differ from reference
glucose by 8–9 % on average (MARD: Dexcom G6 9.0 %, G7 8.2 %, Libre 2 9.2 %, Libre 3 7.8 %) [Sha18], [Gar22],
[Alv22], [Alv23].

Every 5 minutes:

```
e ← a1 · e₋₁ + a2 · e₋₂ + w,   w = σ_w · N(0, 1)          e₋₁, e₋₂: the error one and two readings ago
reading = round( gain · C + offset + e ), limited to 39–401 mg/dL
```

| Setting | Default | Meaning |
|---|---|---|
| `τ_isf` | 8 min | the interstitial delay of §3.1 |
| `a1`, `a2` | 1.30, −0.46 | the noise's memory: the values published for the Dexcom G6 [Vet19] |
| `σ` | 7.9 mg/dL | the noise's long-run SD; `σ_w = σ · √((1 + a2)·((1 − a2)² − a1²) / (1 − a2))` = 3.2 mg/dL |
| `gain` | drawn once per sensor, N(1, 0.05²) | calibration slope |
| `offset` | drawn once per sensor, N(0, 4²) mg/dL | calibration offset |

The noise starts from its long-run distribution: `e₋₂ = σ·N(0,1)`, `e₋₁ = ρ·e₋₂ + σ·√(1 − ρ²)·N(0,1)` with
`ρ = a1 / (1 − a2) = 0.89`. A sensor draws its gain, offset, `e₋₂` and `e₋₁` in that order from its own seed.

The second-order form matters to a loop: successive readings differ by 3.7 mg/dL (SD) from noise, where a first-order
noise of the same size and a correlation of 0.8 would give 5, a false rate of 1 mg/dL per minute. Over 40 seeded
sensors on the reference day (three meals) the defaults give a MARD against plasma of 8.4 % on average (6.6–12.9 % by
sensor), of which the delay alone is 2.0 %. Readings below 39 are sent as 39 and above 401 as 401, the "LOW" and
"HIGH" of real sensors.

Sensor faults are events on top of this: `dropout` (no readings), `compression` (a false low while lying on the
sensor: in recorded cases a median of 24 mg/dL deep for 45 minutes [Fac16], [Men13]), `stuck` (the last value repeats), `jump` (a step in
the offset), `drift` (a ramp in the gain), and a warm-up gap for a new sensor.

### 8.3 Random numbers

Runs must repeat across languages, so the generator is fixed:

- **SplitMix64.** State `s` (64-bit). Each call: `s ← s + 0x9E3779B97F4A7C15`; `z ← s`;
  `z ← (z xor (z >> 30)) · 0xBF58476D1CE4E5B9`; `z ← (z xor (z >> 27)) · 0x94D049BB133111EB`;
  result `z xor (z >> 31)`. All arithmetic modulo 2⁶⁴.
- **Uniform** in (0, 1): `((result >> 11) + 0.5) / 2⁵³`.
- **Normal**: Box–Muller on two uniforms `u1`, `u2`: `r = √(−2 ln u1)`; return `r·cos(2π·u2)` and keep `r·sin(2π·u2)`
  for the next call.
- **Streams.** A run has one 64-bit seed. Stream `k` (the numbers in the tables of §7.6; 10 is the carb-counting
  error of scenario S1h in §9.3) is a SplitMix64 seeded with the
  first output of a SplitMix64 started at `seed + (k + 1) · 0x632BE59BD9B4E019`. The sensor has its own seed.

Check value: seed 1 gives `910a2dec89025cc1`, `beeb8da1658eec67`, `f893a2eefb32555e` as its first three outputs.

### 8.4 Starting state

A run starts from the steady state at the true basal, as if that basal had run for ever: `S1 = S2 = u·tmaxI`,
`I = u / (ke·VI·W)`, the actions at their steady values, `Q1` and `Q2` at the chosen starting glucose (default: the
steady glucose), `C = G`, no carbs, `z = 0`. Starting at another glucose with steady insulin is how the drift run V2
and the correction test begin.

## 9. Validation

### 9.1 What is checked, and how

| Check | Against | Tolerance |
|---|---|---|
| An implementation reproduces the deterministic table of §9.2 | the reference implementation | 0.5 mg/dL at every listed minute |
| The random generator | the check value of §8.3 | exact |
| Seeded runs | the reference implementation, same seed | 0.5 mg/dL plasma; readings equal |
| The variability layer gives the distribution of §9.3 | the bands of §9.3 | inside the band, over 28 days and 5 seeds |
| Properties | carbs appearing equal carbs eaten × bioavailability; no state negative; more insulin never gives higher glucose in the deterministic mode; the fit reaches its targets | exact or 0.5 % |

The opt-in parts (§5.5, §5.6, §6.4, the digestion event) are not in the reference implementation. They are checked
by `packages/model/test/extensions.test.ts`: off, the model is bit for bit the one the vectors check; on, insulin and
carbohydrate are conserved, the basal still holds glucose flat, the fit still reaches its targets, and the timings
sit inside bands around the measurements quoted in those sections.

Phantom's own `phantom-sim` command (`packages/cli`) runs a patient minute by minute and writes the run as CSV.

### 9.2 Deterministic test mode: expected curves

Variability off, sensor noise off, reference adult (70 kg, true basal 0.8 U/h, ISF 50, CR 10, `rapid` insulin),
plasma glucose in mg/dL. **This mode is a test instrument.** Its flat lines are what makes exact comparison possible;
they are not how the patient behaves by default.

| Run | 0 | 15 | 30 | 45 | 60 | 90 | 120 | 180 | 240 | 300 | 360 | 480 min |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| V1 basal only, from 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 100 |
| V2 basal only, from 180 | 180 | 178 | 176 | 174 | 173 | 170 | 167 | 163 | 159 | 155 | 152 | 146 |
| V3 1 U bolus, from 150 | 150 | 149 | 147 | 144 | 140 | 131 | 122 | 110 | 105 | 102 | 101 | 101 |
| V4 1.6 U bolus, from 180 (the correction test) | 180 | 178 | 174 | 168 | 161 | 146 | 132 | 113 | 104 | 100 | 99 | 99 |
| V5 30 g mixed carbs, no bolus | 100 | 110 | 129 | 149 | 168 | 195 | 208 | 213 | 206 | 196 | 187 | 172 |
| V6 30 g mixed carbs + 3 U at 0 | 100 | 110 | 126 | 140 | 148 | 151 | 143 | 123 | 110 | 105 | 103 | 102 |
| V7 60 g high-fat meal + 6 U at 0 | 100 | 106 | 114 | 118 | 119 | 112 | 101 | 89 | 91 | 98 | 107 | 119 |
| V8 basal stopped at 0 | 100 | 100 | 100 | 100 | 101 | 105 | 111 | 132 | 160 | 191 | 219 | 263 |
| V9 basal stopped for 60 min | 100 | 100 | 100 | 100 | 101 | 105 | 110 | 120 | 125 | 126 | 126 | 123 |
| V10 basal doubled at 0 | 100 | 100 | 100 | 100 | 99 | 95 | 89 | 74 | 62 | 54 | 49 | 45 |
| V10b the same, counter-regulation `ρ = 2` | 100 | 100 | 100 | 100 | 99 | 95 | 89 | 74 | 63 | 60 | 59 | 58 |
| V11 15 g glucose, from 60 | 60 | 78 | 100 | 115 | 124 | 132 | 133 | 132 | 130 | 128 | 126 | 123 |
| V12 45 min moderate exercise from minute 30, from 140 | 140 | 139 | 139 | 119 | 98 | 77 | 74 | 71 | 70 | 71 | 72 | 75 |
| V13 dawn dip 0.25 between minutes 120 and 420 | 100 | 100 | 100 | 100 | 100 | 100 | 100 | 102 | 111 | 119 | 119 | 114 |
| V14 mirror core, 30 g + 3 U (ISF 50, CR 10) | 100 | 106 | 116 | 124 | 129 | 132 | 129 | 118 | 109 | 104 | 102 | 100 |
| V15 mirror core, loop curve 75 / 360, 1 U from 150 | 150 | 149 | 146 | 143 | 139 | 130 | 122 | 110 | 103 | 100 | 99 | 99 |
| V15 mirror core, loop curve 55 / 360, 1 U from 150 | 150 | 148 | 144 | 139 | 134 | 124 | 115 | 105 | 101 | 100 | 99 | 99 |
| V15 mirror core, bilinear 3 h, 1 U from 150 | 150 | 149 | 147 | 142 | 136 | 121 | 109 | 99 | 99 | 99 | 99 | 99 |
| V16 1 U from 150, `faster-aspart` | 150 | 149 | 147 | 143 | 139 | 128 | 119 | 108 | 104 | 102 | 101 | 101 |
| V16 1 U from 150, `ultra-rapid-lispro` | 150 | 149 | 146 | 142 | 137 | 126 | 117 | 106 | 103 | 102 | 102 | 102 |

Peaks and lows: V5 peaks at 214 (minute 162); V6 at 152 (minute 79); V7 peaks at 119 (minute 56) and dips to 89
(minute 200) before the late rise; V9 peaks at 126 (minute 306); V11 at 133 (minute 123); V12 lowest 70 (minute 238);
V13 peaks at 120 (minute 329).

Sensor (V17): 24 hours on the reference day (40 g + 4 U at minute 60, 60 g + 6 U at 360, 50 g + 5 U at 720), sensor
seeds 1, 2, 3: gain 0.999, 1.000, 0.968; offset −4.3, −4.1, −7.9 mg/dL; MARD against plasma 6.8 %, 7.7 %, 10.3 %.
First twelve readings with seed 1: 95 91 89 88 91 88 84 82 79 80 84 92.

How the runs sit against what is known of people:

| Run | What the literature says | Model |
|---|---|---|
| V3, V4 | rapid insulin: first effect within 20 min, strongest between 1 and 2.5 h, over by 5–6 h [Hei15], [Hum] | fastest fall at 80 min; 94 % done at 3 h |
| V5 | carbs alone raise an adult 3–5 mg/dL per gram, the rise complete in 2–3 h [Wal11] | +114 mg/dL for 30 g = 3.8 per gram, peak at 162 min |
| V8 | after a basal rate change the effect on glucose begins within 30–60 min and takes several hours to complete [Hei09] | +1 at 60 min, +11 at 2 h; +0.5 mg/dL/min in hours 3–5 |
| V11 | 15 g of glucose relieves a low in about 14 min [Sla90] | +18 at 15 min, +40 at 30 min |
| V12 | −61 mg/dL over 45 min of aerobic exercise [Yar13] | −63 by 15 min after the end |
| V13 | dawn worth 15–25 mg/dL [Por13] | +20 |

### 9.3 Variability: the statistics to meet

**The target.** With the right basal, glucose wanders; it is not a line. The fasting night differs from the night
before. The sizes should be those of real people, judged by the statistics below and not by any single trace.

**Scenarios** (reference adult, true basal 0.8 U/h given as a flat rate, no loop, 28 days per seed, seeds 1–5, the
daily pattern drawn from the seed):

- **S1, open-loop days.** Meals of 45, 60 and 70 g (`mixed`) at 07:30, 12:30 and 18:30, each with a bolus of
  `grams / CR` plus `(G − 110) / ISF` when above 110. A correction of `(G − 120) / ISF` when above 220, at most
  every 3 hours. 15 g of glucose when below 65, at most every 20 minutes. Carbs are counted exactly; the per-meal and
  per-bolus spreads of §7.6 (streams 4 and 5) still apply.
- **S1h, the same with a human counting carbs.** Each meal bolus uses `counted = eaten × exp(N(−0.083, 0.25²))`, from
  its own random stream (number 10): a mean error of 20 % of the meal, 63 % of meals under-counted, as measured in
  adults with type 1 diabetes [Bra13]. The error belongs to the scenario's person, not to the patient model.
- **S2, fasting.** Basal only: no meals, no boluses, lows still treated. Nothing answers a high.

"Sensor view" columns are computed on the simulated sensor's readings (§8.2, sensor seed = run seed), with the rate of
change taken over 15 minutes, because that is how the published figures were measured.

**Results of the reference implementation** (ranges are across the five seeds; the full output is
[variability.out](research/variability.out)):

| Statistic | `off` | `low` | `realistic` | `high` |
|---|---|---|---|---|
| **S2 fasting.** Mean, mg/dL | 100 | 108–120 | 116–139 | 126–160 |
| S2 coefficient of variation | 0 % | 25.1–28.1 % | 31.4–35.1 % | 41.9–44.9 % |
| S2 time 70–180 | 100 % | 93.5–97.5 % | 78.1–89.6 % | 58.3–71.0 % |
| S2 time below 70 / above 180 | 0 / 0 % | 0.3–1.6 / 1.4–5.2 % | 1.4–4.1 / 6.2–19.8 % | 4.3–10.2 / 18.7–36.9 % |
| S2 SD within a night (00:00–06:00) | 0 | 4.1–6.0 | 8.1–12.7 | 12.6–19.7 |
| S2 06:00 glucose, SD between nights | 0 | 23–31 | 33–44 | 46–59 |
| S2 dawn effect (06:00–08:00 mean, dawn on minus off, same seed) | 0 | | +13 to +17 | |
| **S1 open-loop days.** Mean, mg/dL | 103 | 110–119 | 113–127 | 114–137 |
| S1 coefficient of variation | 29.8 % | 30.4–33.5 % | 36.6–41.8 % | 46.4–55.8 % |
| S1 time 70–180 | 100 % | 86.9–91.4 % | 76.9–83.6 % | 60.8–71.4 % |
| S1 time below 70 / below 54 | 0 / 0 % | 3.4–5.8 / 0 % | 5.2–11.5 / 0–0.1 % | 11.0–21.8 / 1.0–4.1 % |
| S1 time above 180 / above 250 | 0 / 0 % | 5.2–9.2 / 0–0.5 % | 8.7–16.3 / 0.9–2.5 % | 14.9–24.8 / 2.7–7.5 % |
| S1 plasma rate of change (5 min) below 1 / 1–2 / 2–3 / above 3 mg/dL/min | 91.3 / 7.3 / 1.4 / 0 % | 89.0–90.5 / 8.0–9.2 / 1.5–1.9 / 0.1–0.2 % | 84.0–88.1 / 9.7–12.8 / 1.3–2.3 / 0.4–0.8 % | 76.6–82.9 / 13.1–16.1 / 2.8–4.7 / 1.2–2.6 % |
| S1 SD within a night | 3.9 | 5.6–7.5 | 10.0–16.9 | 16.6–26.7 |
| S1 06:00 glucose, SD between nights | 3 | 12–26 | 25–37 | 31–60 |
| S1 sensor view: coefficient of variation | 31.4 % | 33.3–35.4 % | 39.8–42.6 % | 49.4–56.0 % |
| S1 sensor view: SD of the 15-min rate, mg/dL/min | 0.77 | 0.76–0.82 | 0.80–0.89 | 0.92–1.10 |
| S1 sensor view: time with the rate above 1.8 mg/dL/min | 2.8 % | 2.5–3.6 % | 3.1–4.6 % | 5.3–8.5 % |
| **S1h, human carb counting.** Coefficient of variation (plasma) | | | 38.0–41.6 % | |
| S1h time 70–180 / below 70 / above 180 | | | 75.5–80.6 / 4.3–10.4 / 9.0–17.0 % | |
| S1h sensor view: rate SD / time above 1.8 mg/dL/min | | | 0.81–0.90 / 3.1–4.9 % | |

One fasting day at `realistic`, seed 1 (pattern class lhh), plasma at each hour from 01:00:
86 77 70 73 90 97 103 101 92 84 78 70 77 74 76 76 89 82 81 77 75 74 77 79.

**The layers one at a time** (S2, with the named part at its `realistic` size and everything else off):

| What is on | Mean, mg/dL | SD, mg/dL | Coefficient of variation | Time 70–180 | Below 70 / above 180 | SD within a night | 06:00 SD between nights |
|---|---|---|---|---|---|---|---|
| Drift only (`drift` 1, `chaos` 0) | 108–126 | 31–41 | 27.8–32.2 % | 84.6–93.8 % | 1.2–6.6 / 1.6–14.2 % | 7.1–11.5 | 26–39 |
| of which the daily pattern only | 95–100 | 0–15 | 0–16.0 % | 100 % | 0 / 0 % | 0–6.9 | 0–1 |
| of which the two walks only | 102–125 | 31–40 | 27.2–33.7 % | 88.6–93.3 % | 0.5–7.1 / 1.8–9.6 % | 4.2–5.4 | 31–40 |
| Disturbances only (`drift` 0, `chaos` 1) | 115–120 | 32–39 | 27.4–32.7 % | 89.4–94.4 % | 0.4–1.5 / 5.1–9.5 % | 3.5–4.7 | 24–35 |

What the five seeds drew at `realistic` in S2: pattern classes lhh, lhl, hhh, lhh, lhl; and in 28 days 9–15 stress
hours, 8–13 liver bursts, 0–2 illnesses, 71–100 bouts of light activity, 1–6 of exercise, 1–3 weak sites, 29–43
snacks and 2–8 missed meals, which is each kind's rate times 28 within the spread of a count.

**What real traces show** (verified against the papers' abstracts; the notes are in
[research/variability.md](research/variability.md)):

| Measure | Published | Source |
|---|---|---|
| Coefficient of variation of glucose, the line between stable and unstable in diabetes | 36 % | [Bat19] |
| The same in people without diabetes | 17 % (mean glucose 98 mg/dL) | [Sha19] |
| Time 70–180 in type 1 diabetes | 54–59 % on a pump with a sensor and no loop; 65–71 % under closed loop | [Tau18], [Bro19] |
| SD of the glucose rate of change (15-min sensor data, 159 adults, 90 days) | about 1.1 mg/dL/min | [Chr24] |
| Time with the rate above 1.8 mg/dL/min, either direction | median 6.9 % (quartiles 4.5–9.5 %) | [Chr24] |
| Rate of change around meals | SD 1.0–1.3 mg/dL/min; above 2 mg/dL/min about 10 % of the time; calmer at night | [Dun04] |
| Day-to-day variation of the insulin needed, overnight / daytime | 31 % / 22 % | [Rua16] |
| Carb-counting error | 20.9 % of the meal on average, 63 % of meals under-counted | [Bra13] |

**How the model sits against them.**

- At `off` the fasting line is flat at 100: the deterministic test mode, by construction.
- At `realistic` the same patient on the same correct basal has a fasting mean of 116–139 mg/dL, is between 70 and
  180 for 78–90 % of the time and above 180 for 6–20 %, and its 06:00 value differs from night to night with an SD
  of 33–44 mg/dL. The day printed above runs between 70 and 103.
- **The fasting mean sits above 100 and nothing brings it back.** Two things push it up. Most disturbances raise
  glucose (stress, a liver burst, illness, a weak site, unannounced carbs) and only activity and exercise lower it:
  disturbances alone give a mean of 115–120. And a fall in sensitivity raises glucose by more than the same rise
  lowers it, while S2 treats lows and leaves highs: the walks alone give 102–125. A loop, or a person correcting,
  is what answers this.
- **Each layer by itself is about the same size**, a coefficient of variation near 30 %, and they differ in kind.
  The drift is slow and works at night as much as by day (7–12 mg/dL within a night). The disturbances are events
  in waking hours (3.5–4.7 within a night). Inside the drift the two walks carry most of the size; the daily pattern
  by itself moves glucose with an SD of 14–15 mg/dL (nothing for class hhh), the same every day.
- The coefficient of variation in open-loop days, 37–42 % in plasma and 40–43 % as a sensor sees it, is on the
  unstable side of the 36 % line, where people with type 1 diabetes without a loop are.
- Time in range (77–84 %, and 76–81 % with human carb counting) is above the 54–59 % of real open-loop life: the
  scenario's person boluses every meal on time and corrects to 110. Time below 70 (5–12 %) is above what trials
  report: the same person corrects by a fixed rule against a body whose sensitivity has moved, and over-corrects
  when it is high. The patient is not meant to reproduce a human's dosing habits; a test supplies those.
- The sensor-view rate of change (SD 0.80–0.90 mg/dL/min; above 1.8 for 3–5 % of the time) is on the calm side of
  the published distribution (1.1; 4.5–9.5 %): three moderate, bolused meals a day. `high` reaches it (0.92–1.10;
  5.3–8.5 %).
- The dawn dip alone adds 13–17 mg/dL to the 06:00–08:00 mean, against the 15–25 mg/dL reported as the dawn
  rise [Por13].
- `high` is deliberately hard: a coefficient of variation of 46–56 % and 1–4 % of the time below 54 in open-loop
  days.

**Acceptance bands, level `realistic`.** A re-implementation, and any retuning of §7.6, is held to these in the named
scenario over 28 days and seeds 1–5 (every seed inside the band). Where no published figure sets the band it is the
reference implementation's range with a margin, and says so:

| Statistic | Scenario | Band | Reason |
|---|---|---|---|
| Flat at `off` | S2 | 100 mg/dL, SD 0 | with `drift` and `chaos` at 0 the body is exactly its settings |
| Each disturbance and each pattern class by itself | §7.6's two tables | within 2 mg/dL | deterministic runs |
| Fasting mean | S2 | 110–145 mg/dL | the reference's range with a margin; nothing centres the patient |
| Fasting glucose is not flat: SD within a night | S2 | 6–16 mg/dL | a flat night would need a constant insulin requirement; it varies 31 % night to night [Rua16] |
| 06:00 glucose, SD between nights | S2 | 25–50 mg/dL | the same |
| Dawn effect, on minus off | S2 | +8 to +25 mg/dL | [Por13], [Per91] |
| Coefficient of variation, plasma | S1 | 34–44 % | at or above the 36 % line [Bat19], far from the 17 % of people without diabetes [Sha19] |
| Time below 54 mg/dL | S1 | under 1 % | lows are treated at 65 |
| Sensor view: SD of the 15-min rate | S1h | 0.7–1.2 mg/dL/min | [Chr24], [Dun04] |
| Sensor view: time above 1.8 mg/dL/min | S1h | 2.5–10 % | [Chr24] |
| Drift only against disturbances only: SD within a night | S2 | drift 6–14, disturbances under 6 mg/dL | the drift works at night, the disturbances mostly by day |
| Day-to-day variation of the insulin a controller delivers, overnight / daytime | closed loop | 20–40 % / 15–30 % | 31 % and 22 % measured [Rua16] |
| Same seed, same run | any | exact | §8.3 |

The closed-loop band needs a controller and is measured once the engine exists (the app plan's milestone 3, or a
faster-than-real-time harness); the same runs say whether the default strengths give a loop the right amount of work.
Three published figures could not be found and stay open (§11): the split of the rate of change into 1–2, 2–3 and above
3 mg/dL/min, the night-to-night spread of fasting glucose on a fixed basal, and measured sizes for illness and stress.
The plasma split is reported above for comparison when such data turn up.

## 10. How published simulators compare

| | Bergman minimal model | Hovorka / Cambridge | UVA/Padova | cgmsim-lib | This model |
|---|---|---|---|---|---|
| Made for | measuring insulin sensitivity from an IV glucose test [Ber79], [Ber89] | model-predictive control and its testing in T1D [H04], [Wil10] | pre-clinical trials of closed-loop control; accepted by the FDA in place of animal trials [Dal07], [Kov09], [Dal14], [Vis18] | a teaching simulator fed from Nightscout | bench testing of a loop on a phone |
| Glucose | one compartment; "glucose effectiveness" plus remote insulin action | two compartments; three insulin actions; uptake with and without insulin; kidney | two compartments; liver, muscle and kidney terms; glucagon in later versions | none: each step adds a change to the last sensor value | Hovorka's, plus modifiers |
| Insulin under the skin | none (IV) | two depots, one time constant | two depots, two routes | the loops' exponential curve | two depots; loop curves in the mirror core |
| Carbs | none | two compartments | stomach (two states) and gut, emptying rate depends on the amount | two triangles, fast and slow | channels per meal type |
| Parameters | 4 | about 15 | 30 or more per subject | weight, ISF, CR, DIA, peak | about 20, three of them fitted from basal, ISF and CR |
| Population | fitted per test | 18 virtual subjects, published as distributions | 100 adults, 100 adolescents, 100 children; the full sets are licensed, 30 are public through academic code | one person from settings | presets; any person from settings |
| Variability of the body | no | 5 % sinusoids; meal bioavailability | time-of-day classes; day-to-day 20 % | none in the library | ten seeded sources (§7.6) |
| Sensor | no | noise or a Navigator model | sensor error models | no | delay, calibration, correlated noise, faults |
| Exercise | no | added by [Res19] | added by [Bre08e], [Dal09] | steps and heart rate scale ISF and liver output | `F_ex` and `M_S` |

Open implementations worth knowing: simglucose (Python, the 2008 UVA/Padova model with the 30 public subjects),
LoopInsighT1 (JavaScript, by Heiko Peuscher and others, UVA/Padova 2013, MIT licence; a copy is vendored in
cgmsim-lib), py-mgipsim (Python,
Hovorka-based), GlucoDyn (JavaScript, the loops' arithmetic, MIT).

Why Hovorka's model is the core here: it is fully published with its parameters, it is small enough to fit from three
clinical numbers, it has the glucose-dependent terms a loop test needs (drift, kidney, saturation at low glucose), and
its insulin stage is the same family as the loops' curves (§5.2). The UVA/Padova model is the more detailed
physiology, but its value is its validated population, which is licensed, and its many parameters cannot be set from a
basal rate, an ISF and a carb ratio.

**cgmsim-lib as reference** (commit `4f4363df`, version 0.14.0). Its model in one line: every 5 minutes,
`new = floor(last + 18 × 5 × [ −(basal + bolus activity) × ISF/18 + carbs + liver ])`, limited to 40–400. Insulin
activity is the loops' exponential curve; pump basal is treated as 5-minute doses; carbs are two triangles; the liver
term is `0.002 × weight` g/min scaled by `ISF/CR`, by a sine with its peak at 06:00, and by a factor that falls as
insulin activity rises. It is the mirror core of §3.2 with a liver term, and that is what was taken from reading it:
the idea of a patient built from the loop's own numbers is useful as an oracle. What it lacks is why it is not the
core here: glucose has no effect on its own rate of change (no drift toward a steady level, no kidney loss, no
slowing of uptake when low), there is no interstitial delay or sensor error, and the library has no variability. Its
`floor` biases glucose down by about 6 mg/dL an hour, and its tests are snapshots of its own output. Its
`package.json` says ISC and its `LICENSE` file is Apache-2.0.

## 11. Limits and open items

The open questions that belong to the model:

- **Variability sizes are chosen, not fitted.** §7.6's sizes give statistics in a plausible range (§9.3) but have
  not been compared with real traces; public data sets (OpenAPS Data Commons, T1D Exchange) would settle them. The
  liver burst, the illness and stress sizes, the weak-site fraction and every disturbance rate are chosen here with
  only their direction from the literature. The daily pattern's depth rests on one study's group means [Hin13].
- **With no loop the patient sits high.** At the default strengths and with nothing answering, the fasting mean is
  16–39 mg/dL above what the basal would hold (§9.3). Nothing in the model pulls it back. Whether the defaults give
  a loop the right amount of work is measured under closed loop.
- **The daily pattern has three periods and two levels.** Real patterns are smoother and more individual; the
  hour-long blend between periods is chosen here.
- **Sensor events as random draws** (a compression low, a gap) are specified in §7.6 and are not in the reference
  implementation, so they have no test vectors here.
- **The opt-in parts are not in the reference implementation.** Dose-dependent absorption (§5.5), the fast route
  (§5.6), the gut ceiling (§6.4) and the digestion event (§7.5) exist only in `packages/model`, so they have no
  golden vectors; their tests check them against the published figures and against the plain model (§9.1). The app
  offers the first three as one setting, `doseEffects`, off by default, and the digestion event as an action. A
  history generated for a new patient (§9.3) uses the setting as it stands; no closed-loop statistics have been
  measured with it on.
- **Effect per unit does not fall at large doses.** In clamp studies a unit of a large dose does less than a unit of
  a small one; the model's insulin action is linear in plasma insulin. §5.5 makes large doses later and longer, not
  weaker.
- **Many small pump boluses as one depot** is an assumption of §5.5 that no study has measured.
- **Exercise** has one decay afterwards; the late second rise in need is not modelled (§7.2).
- **Dose-size effect on absorption** and **a ceiling on gut absorption** are off by default (§5.5, §6.4); their
  values are fitted here to a few published series, not to data from pump users.
- **Sensor noise parameters** are those published for one sensor (Dexcom G6); other sensors differ.
- **How the loop's own sensitivity estimate reads the patient.** The drift of §4.3 means a loop sees a higher
  sensitivity at high glucose than at normal glucose. This is physiological, and how AndroidAPS's autosens and
  dynamic ISF respond to it is something to measure on the bench, not to assume.
- **Children.** The presets include a child; the published parameter distributions are for adults, and the fit's
  bounds were not checked against paediatric data.
- **The 2004 paper itself was not read** (§4.1).

## 12. References

Physiology and models:

- **[Bar88]** Baron AD, Brechtel G, Wallace P, Edelman SV. Rates and tissue sites of non-insulin- and insulin-mediated glucose uptake in humans. Am J Physiol 1988;255:E769–74. doi:10.1152/ajpendo.1988.255.6.E769
- **[Bas13]** Basu A, Dube S, Slama M, et al. Time lag of glucose from intravascular to interstitial compartment in humans. Diabetes 2013;62(12):4083–7. doi:10.2337/db13-1132
- **[Bas15]** Basu A, Dube S, Veettil S, et al. Time lag of glucose from intravascular to interstitial compartment in type 1 diabetes. J Diabetes Sci Technol 2015;9(1):63–8. doi:10.1177/1932296814554797
- **[Ber79]** Bergman RN, Ider YZ, Bowden CR, Cobelli C. Quantitative estimation of insulin sensitivity. Am J Physiol 1979;236(6):E667–77. doi:10.1152/ajpendo.1979.236.6.E667
- **[Ber89]** Bergman RN. Toward physiological understanding of glucose tolerance. Minimal-model approach. Diabetes 1989;38(12):1512–27. doi:10.2337/diab.38.12.1512
- **[Boi10]** Boiroux D, Finan DA, Jørgensen JB, Poulsen NK, Madsen H. Optimal insulin administration for people with type 1 diabetes. Proc. 9th IFAC Symposium DYCOPS 2010. https://skoge.folk.ntnu.no/prost/proceedings/dycops-2010/Papers_DYCOPS2010/MoAT1-02.pdf
- **[Bol83]** Bolli G, de Feo P, Compagnucci P, et al. Abnormal glucose counterregulation in insulin-dependent diabetes mellitus. Diabetes 1983;32(2):134–41. doi:10.2337/diab.32.2.134
- **[Bre08e]** Breton MD. Physical activity: the major unaccounted impediment to closed loop control. J Diabetes Sci Technol 2008;2(1):169–74. doi:10.1177/193229680800200127
- **[Bre08s]** Breton M, Kovatchev B. Analysis, modeling, and simulation of the accuracy of continuous glucose sensors. J Diabetes Sci Technol 2008;2(5):853–62. doi:10.1177/193229680800200517
- **[Cam85]** Campbell PJ, Bolli GB, Cryer PE, Gerich JE. Pathogenesis of the dawn phenomenon in patients with insulin-dependent diabetes mellitus. N Engl J Med 1985;312(23):1473–9. doi:10.1056/NEJM198506063122302
- **[Dag93]** Dagogo-Jack SE, Craft S, Cryer PE. Hypoglycemia-associated autonomic failure in insulin-dependent diabetes mellitus. J Clin Invest 1993;91(3):819–28. doi:10.1172/JCI116302
- **[Dal07]** Dalla Man C, Rizza RA, Cobelli C. Meal simulation model of the glucose-insulin system. IEEE Trans Biomed Eng 2007;54(10):1740–9. doi:10.1109/TBME.2007.893506
- **[Dal09]** Dalla Man C, Breton MD, Cobelli C. Physical activity into the meal glucose-insulin model of type 1 diabetes: in silico studies. J Diabetes Sci Technol 2009;3(1):56–67. doi:10.1177/193229680900300107
- **[Dal14]** Dalla Man C, Micheletto F, Lv D, Breton M, Kovatchev B, Cobelli C. The UVA/PADOVA type 1 diabetes simulator: new features. J Diabetes Sci Technol 2014;8(1):26–34. doi:10.1177/1932296813514502
- **[Fac16]** Facchinetti A, Del Favero S, Sparacino G, Cobelli C. Modeling transient disconnections and compression artifacts of continuous glucose sensors. Diabetes Technol Ther 2016;18(4):264–72. doi:10.1089/dia.2015.0250
- **[Fer85]** Ferrannini E, Smith JD, Cobelli C, Toffolo G, Pilo A, DeFronzo RA. Effect of insulin on the distribution and disposition of glucose in man. J Clin Invest 1985;76(1):357–64. doi:10.1172/JCI111969
- **[Ger73]** Gerich JE, Langlois M, Noacco C, Karam JH, Forsham PH. Lack of glucagon response to hypoglycemia in diabetes. Science 1973;182(4108):171–3. doi:10.1126/science.182.4108.171
- **[Ger10]** Gerich JE. Role of the kidney in normal glucose homeostasis and in the hyperglycaemia of diabetes mellitus. Diabet Med 2010;27(2):136–42. doi:10.1111/j.1464-5491.2009.02894.x
- **[H02]** Hovorka R, Shojaee-Moradie F, Carroll PV, et al. Partitioning glucose distribution/transport, disposal, and endogenous production during IVGTT. Am J Physiol Endocrinol Metab 2002;282(5):E992–1007. doi:10.1152/ajpendo.00304.2001
- **[H04]** Hovorka R, Canonico V, Chassin LJ, et al. Nonlinear model predictive control of glucose concentration in subjects with type 1 diabetes. Physiol Meas 2004;25(4):905–20. doi:10.1088/0967-3334/25/4/010
- **[Hin13]** Hinshaw L, Dalla Man C, Nandy DK, et al. Diurnal pattern of insulin action in type 1 diabetes: implications for a closed-loop system. Diabetes 2013;62(7):2223–9. doi:10.2337/db12-1759
- **[Kov09]** Kovatchev BP, Breton M, Dalla Man C, Cobelli C. In silico preclinical trials: a proof of concept in closed-loop control of type 1 diabetes. J Diabetes Sci Technol 2009;3(1):44–55. doi:10.1177/193229680900300106
- **[Lev22]** Levy CJ, O'Malley G, Raghinaru D, et al. Insulin delivery and glucose variability throughout the menstrual cycle on closed loop control for women with type 1 diabetes. Diabetes Technol Ther 2022;24(5):357–61. doi:10.1089/dia.2021.0431
- **[Mar02]** Marliss EB, Vranic M. Intense exercise has unique effects on both insulin release and its roles in glucoregulation. Diabetes 2002;51 Suppl 1:S271–83. doi:10.2337/diabetes.51.2007.s271
- **[McM07]** McMahon SK, Ferreira LD, Ratnam N, et al. Glucose requirements to maintain euglycemia after moderate-intensity afternoon exercise in adolescents with type 1 diabetes are increased in a biphasic manner. J Clin Endocrinol Metab 2007;92(3):963–8. doi:10.1210/jc.2006-2263
- **[Men13]** Mensh BD, Wisniewski NA, Neil BM, Burnett DR. Susceptibility of interstitial continuous glucose monitor performance to sleeping position. J Diabetes Sci Technol 2013;7(4):863–70. doi:10.1177/193229681300700408
- **[Mit91]** Mitrakou A, Ryan C, Veneman T, et al. Hierarchy of glycemic thresholds for counterregulatory hormone secretion, symptoms, and cerebral dysfunction. Am J Physiol 1991;260:E67–74. doi:10.1152/ajpendo.1991.260.1.E67
- **[Per91]** Perriello G, De Feo P, Torlone E, et al. The dawn phenomenon in type 1 (insulin-dependent) diabetes mellitus: magnitude, frequency, variability, and dependency on glucose counterregulation and insulin sensitivity. Diabetologia 1991;34(1):21–8. doi:10.1007/BF00404020
- **[Por13]** Porcellati F, Lucidi P, Bolli GB, Fanelli CG. Thirty years of research on the dawn phenomenon: lessons to optimize blood glucose control in diabetes. Diabetes Care 2013;36(12):3860–2. doi:10.2337/dc13-2088
- **[Res19]** Resalat N, El Youssef J, Tyler N, Castle J, Jacobs PG. A statistical virtual patient population for the glucoregulatory system in type 1 diabetes with integrated exercise model. PLoS One 2019;14(7):e0217301. doi:10.1371/journal.pone.0217301
- **[Rid17]** Riddell MC, Gallen IW, Smart CE, et al. Exercise management in type 1 diabetes: a consensus statement. Lancet Diabetes Endocrinol 2017;5(5):377–90. doi:10.1016/S2213-8587(17)30014-1
- **[Riz81]** Rizza RA, Mandarino LJ, Gerich JE. Dose-response characteristics for effects of insulin on production and utilization of glucose in man. Am J Physiol 1981;240(6):E630–9. doi:10.1152/ajpendo.1981.240.6.E630
- **[Rua16]** Ruan Y, Thabit H, Leelarathna L, et al. Variability of insulin requirements over 12 weeks of closed-loop insulin delivery in adults with type 1 diabetes. Diabetes Care 2016;39(5):830–2. doi:10.2337/dc15-2623
- **[Rua17]** Ruan Y, Wilinska ME, Thabit H, Hovorka R. Modeling day-to-day variability of glucose-insulin regulation over 12-week home use of closed-loop insulin delivery. IEEE Trans Biomed Eng 2017;64(6):1412–9. doi:10.1109/TBME.2016.2590498
- **[Sch87]** Schwartz NS, Clutter WE, Shah SD, Cryer PE. Glycemic thresholds for activation of glucose counterregulatory systems are higher than the threshold for symptoms. J Clin Invest 1987;79(3):777–81. doi:10.1172/JCI112884
- **[Tor87]** Tordjman KM, Havlin CE, Levandoski LA, White NH, Santiago JV, Cryer PE. Failure of nocturnal hypoglycemia to cause fasting hyperglycemia in patients with insulin-dependent diabetes mellitus. N Engl J Med 1987;317(25):1552–9. doi:10.1056/NEJM198712173172502
- **[Vet19]** Vettoretti M, Battocchio C, Sparacino G, Facchinetti A. Development of an error model for a factory-calibrated continuous glucose monitoring sensor with 10-day lifetime. Sensors 2019;19(23):5320. doi:10.3390/s19235320
- **[Vis15]** Visentin R, Dalla Man C, Kudva YC, Basu A, Cobelli C. Circadian variability of insulin sensitivity: physiological input for in silico artificial pancreas. Diabetes Technol Ther 2015;17(1):1–7. doi:10.1089/dia.2014.0192
- **[Vis18]** Visentin R, Campos-Náñez E, Schiavon M, et al. The UVA/Padova type 1 diabetes simulator goes from single meal to single day. J Diabetes Sci Technol 2018;12(2):273–81. doi:10.1177/1932296818757747
- **[Wil10]** Wilinska ME, Chassin LJ, Acerini CL, Allen JM, Dunger DB, Hovorka R. Simulation environment to evaluate closed-loop insulin delivery systems in type 1 diabetes. J Diabetes Sci Technol 2010;4(1):132–44. doi:10.1177/193229681000400117
- **[Yar13]** Yardley JE, Kenny GP, Perkins BA, et al. Resistance versus aerobic exercise: acute effects on glycemia in type 1 diabetes. Diabetes Care 2013;36(3):537–42. doi:10.2337/dc12-0963

What real glucose traces look like:

- **[Bat19]** Battelino T, Danne T, Bergenstal RM, et al. Clinical targets for continuous glucose monitoring data interpretation: recommendations from the International Consensus on Time in Range. Diabetes Care 2019;42(8):1593–603. doi:10.2337/dci19-0028
- **[Bra13]** Brazeau AS, Mircescu H, Desjardins K, et al. Carbohydrate counting accuracy and blood glucose variability in adults with type 1 diabetes. Diabetes Res Clin Pract 2013;99(1):19–23. doi:10.1016/j.diabres.2012.10.024
- **[Bro19]** Brown SA, Kovatchev BP, Raghinaru D, et al. Six-month randomized, multicenter trial of closed-loop control in type 1 diabetes. N Engl J Med 2019;381(18):1707–17. doi:10.1056/NEJMoa1907863
- **[Chr24]** Christensen M, Nørgaard LJ, Bohl M, Bibby BM, Hansen KW. Time with rapid change of glucose. J Diabetes Sci Technol 2024. doi:10.1177/19322968241255127
- **[Dun04]** Dunn TC, Eastman RC, Tamada JA. Rates of glucose change measured by blood glucose meter and the GlucoWatch Biographer during day, night, and around mealtimes. Diabetes Care 2004;27(9):2161–5. doi:10.2337/diacare.27.9.2161
- **[Sha19]** Shah VN, DuBose SN, Li Z, et al. Continuous glucose monitoring profiles in healthy nondiabetic participants: a multicenter prospective study. J Clin Endocrinol Metab 2019;104(10):4356–64. doi:10.1210/jc.2018-02763
- **[Tau18]** Tauschmann M, Thabit H, Bally L, et al. Closed-loop insulin delivery in suboptimally controlled type 1 diabetes: a multicentre, 12-week randomised trial. Lancet 2018;392(10155):1321–9. doi:10.1016/S0140-6736(18)31947-0

Sensors:

- **[Alv22]** Alva S, Bailey T, Brazg R, et al. Accuracy of a 14-day factory-calibrated continuous glucose monitoring system with advanced algorithm in pediatric and adult population with diabetes. J Diabetes Sci Technol 2022;16(1):70–7. doi:10.1177/1932296820958754
- **[Alv23]** Alva S, Brazg R, Castorino K, et al. Accuracy of the third generation of a 14-day continuous glucose monitoring system. Diabetes Ther 2023;14(4):767–76. doi:10.1007/s13300-023-01385-6
- **[Gar22]** Garg SK, Kipnes M, Castorino K, et al. Accuracy and safety of Dexcom G7 continuous glucose monitoring in adults with diabetes. Diabetes Technol Ther 2022;24(6):373–80. doi:10.1089/dia.2022.0011
- **[Sha18]** Shah VN, Laffel LM, Wadwa RP, Garg SK. Performance of a factory-calibrated real-time continuous glucose monitoring system utilizing an automated sensor applicator. Diabetes Technol Ther 2018;20(6):428–33. doi:10.1089/dia.2018.0143

Insulin and carbohydrate:

- **[Bel15]** Bell KJ, Smart CE, Steil GM, Brand-Miller JC, King B, Wolpert HA. Impact of fat, protein, and glycemic index on postprandial glucose control in type 1 diabetes. Diabetes Care 2015;38(6):1008–15. doi:10.2337/dc15-0100
- **[Dav08]** Davidson PC, Hebblewhite HR, Steed RD, Bode BW. Analysis of guidelines for basal-bolus insulin dosing: basal insulin, correction factor, and carbohydrate-to-insulin ratio. Endocr Pract 2008;14(9):1095–101. doi:10.4158/EP.14.9.1095
- **[Ell13]** Elleri D, Allen JM, Harris J, et al. Absorption patterns of meals containing complex carbohydrates in type 1 diabetes. Diabetologia 2013;56(5):1108–17. doi:10.1007/s00125-013-2852-x
- **[Fam16]** Famulla S, Hövelmann U, Fischer A, et al. Insulin injection into lipohypertrophic tissue: blunted and more variable insulin absorption and action and impaired postprandial glucose control. Diabetes Care 2016;39(9):1486–92. doi:10.2337/dc16-0610
- **[Gag10]** Gagnon-Auger M, du Souich P, Baillargeon JP, et al. Dose-dependent delay of the hypoglycemic effect of short-acting insulin analogs in obese subjects with type 2 diabetes: a pharmacokinetic and pharmacodynamic study. Diabetes Care 2010;33(12):2502–7. doi:10.2337/dc10-1126
- **[Gra22]** Grant M, Heise T, Baughman R. Comparison of pharmacokinetics and pharmacodynamics of inhaled Technosphere insulin and subcutaneous insulin lispro in the treatment of type 1 diabetes mellitus. Clin Pharmacokinet 2022;61(3):413–22. doi:10.1007/s40262-021-01084-0
- **[Hai13]** Haidar A, Elleri D, Kumareswaran K, et al. Pharmacokinetics of insulin aspart in pump-treated subjects with type 1 diabetes: reproducibility and effect of age, weight, and duration of diabetes. Diabetes Care 2013;36(10):e173–4. doi:10.2337/dc13-0485
- **[Hei98]** Heinemann L, Weyer C, Rauhaus M, Heinrichs S, Heise T. Variability of the metabolic effect of soluble insulin and the rapid-acting insulin analog insulin aspart. Diabetes Care 1998;21(11):1910–4. doi:10.2337/diacare.21.11.1910
- **[Hei02]** Heinemann L. Variability of insulin absorption and insulin action. Diabetes Technol Ther 2002;4(5):673–82. doi:10.1089/152091502320798312
- **[Hei09]** Heinemann L, Nosek L, Kapitza C, Schweitzer MA, Krinelke L. Changes in basal insulin infusion rates with subcutaneous insulin infusion: time until a change in metabolic effect is induced in patients with type 1 diabetes. Diabetes Care 2009;32(8):1437–9. doi:10.2337/dc09-0595
- **[Hei15]** Heise T, Hövelmann U, Brøndsted L, Adrian CL, Nosek L, Haahr H. Faster-acting insulin aspart: earlier onset of appearance and greater early pharmacokinetic and pharmacodynamic effects than insulin aspart. Diabetes Obes Metab 2015;17(7):682–8. doi:10.1111/dom.12468
- **[Hum]** Humalog (insulin lispro) prescribing information. DailyMed set ID c8ecbd7a-0e22-4fc7-a503-faa58c1b6f3f. https://dailymed.nlm.nih.gov/dailymed/
- **[Kin07]** King AB, Armstrong DU. A prospective evaluation of insulin dosing recommendations in patients with type 1 diabetes at near normal glucose control: bolus dosing. J Diabetes Sci Technol 2007;1(1):42–6. doi:10.1177/193229680700100107
- **[Lin20]** Linnebjerg H, Zhang Q, LaBell E, et al. Pharmacokinetics and glucodynamics of ultra rapid lispro (URLi) versus Humalog (lispro) in younger adults and elderly patients with type 1 diabetes. Clin Pharmacokinet 2020. doi:10.1007/s40262-020-00903-0
- **[Lyu]** Lyumjev (insulin lispro-aabc) prescribing information. DailyMed set ID c5a056e2-b568-4ca6-9ed8-79c010942d00. https://dailymed.nlm.nih.gov/dailymed/
- **[Mad13]** Mader JK, Birngruber T, Korsatko S, et al. Enhanced absorption of insulin aspart as the result of a dispersed injection strategy tested in a randomized trial in type 1 diabetic patients. Diabetes Care 2013;36(4):780–5. doi:10.2337/dc12-1319
- **[Man12]** Manohar C, Levine JA, Nandy DK, et al. The effect of walking on postprandial glycemic excursion in patients with type 1 diabetes and healthy people. Diabetes Care 2012;35(12):2493–9. doi:10.2337/dc11-2381
- **[Mar13]** Marathe CS, Rayner CK, Jones KL, Horowitz M. Relationships between gastric emptying, postprandial glycemia, and incretin hormones. Diabetes Care 2013;36(5):1396–405. doi:10.2337/dc12-1609
- **[Mat16]** Matthan NR, Ausman LM, Meng H, Tighiouart H, Lichtenstein AH. Estimating the reliability of glycemic index values and potential sources of methodological and biological variability. Am J Clin Nutr 2016;104(4):1004–13. doi:10.3945/ajcn.116.137208
- **[Sla90]** Slama G, Traynard PY, Desplanque N, et al. The search for an optimized treatment of hypoglycemia. Carbohydrates in tablets, solution, or gel for the correction of insulin reactions. Arch Intern Med 1990;150(3):589–93.
- **[Sma13]** Smart CE, Evans M, O'Connell SM, et al. Both dietary protein and fat increase postprandial glucose excursions in children with type 1 diabetes, and the effect is additive. Diabetes Care 2013;36(12):3897–902. doi:10.2337/dc13-1195
- **[Swa09]** Swan KL, Dziura JD, Steil GM, et al. Effect of age of infusion site and type of rapid-acting analog on pharmacodynamic parameters of insulin boluses in youth with type 1 diabetes receiving insulin pump therapy. Diabetes Care 2009;32(2):240–4. doi:10.2337/dc08-0595
- **[Wal10]** Walsh J, Roberts R, Bailey T. Guidelines for insulin dosing in continuous subcutaneous insulin infusion using new formulas from a retrospective study of individuals with optimal glucose levels. J Diabetes Sci Technol 2010;4(5):1174–81. doi:10.1177/193229681000400516
- **[Wal11]** Walsh J, Roberts R, Bailey T. Guidelines for optimal bolus calculator settings in adults. J Diabetes Sci Technol 2011;5(1):129–35. doi:10.1177/193229681100500118
- **[Wal14]** Walsh J, Roberts R, Heinemann L. Confusion regarding duration of insulin action: a potential source for major insulin dose errors by bolus calculators. J Diabetes Sci Technol 2014;8(1):170–8. doi:10.1177/1932296813514319
- **[Wol13]** Wolpert HA, Atakov-Castillo A, Smith SA, Steil GM. Dietary fat acutely increases glucose concentrations and insulin requirements in patients with type 1 diabetes. Diabetes Care 2013;36(4):810–6. doi:10.2337/dc12-0092

Loop software:

- **[L388]** Maksimovic D and others. "Exponential insulin curves + Fiasp", LoopKit/Loop issue 388, 2017. https://github.com/LoopKit/Loop/issues/388
- **[oref]** openaps/oref0, `lib/iob/calculate.js`. https://github.com/openaps/oref0/blob/master/lib/iob/calculate.js
- **[LK]** LoopKit/LoopKit, `ExponentialInsulinModel.swift`, `WalshInsulinModel.swift`. https://github.com/LoopKit/LoopKit
- **[AAPS]** nightscout/AndroidAPS, `plugins/insulin` (the oref rapid, ultra-rapid, Lyumjev and free-peak plugins). https://github.com/nightscout/AndroidAPS
- cgmsim-lib: https://github.com/lsandini/cgmsim-lib · simglucose: https://github.com/jxx123/simglucose · py-mgipsim: https://github.com/illinoistech-itm/py-mgipsim · GlucoDyn: https://github.com/Perceptus/GlucoDyn
