# Glucose physiology and published T1D simulators: literature findings

Purpose: source material for a documented, re-implementable glucose simulation of a person with type 1
diabetes, for bench testing of automated insulin delivery software. Never for treatment.

Researched 2026-12-04. Every number below names its source. Conventions used for how well each item was checked:

- **[full text]**: read in the paper's full text (open access / PMC / author manuscript / open PDF).
- **[abstract]**: read in the PubMed abstract only.
- **[snippet]**: seen only in a web-search result snippet; treat as weakly verified.
- **[code]**: read in an open-source repository (file named).
- **[derived]**: computed by me from sourced numbers (arithmetic shown).
- **UNVERIFIED**: could not be checked against a source; do not rely on it.

Unit conversions used throughout: glucose 1 mmol = 180.16 mg, so 1 mg/kg/min = 5.551 µmol/kg/min and
1 mmol/L = 18.016 mg/dL. Insulin 1 U = 6000 pmol (the factor simglucose uses), 1 µU/mL = 1 mU/L = 6 pmol/L.

Reference keys such as [Gerich2010] point to the list in section R at the end.

---

## A. Glucose fluxes

### A.1 Endogenous glucose production (EGP), fasting

| Quantity | Value | Source |
|---|---|---|
| Whole-body glucose release, healthy, after 14–16 h fast | ≈10 µmol/(kg·min) = 1.80 mg/(kg·min) [conversion derived] | [Gerich2010] [full text] |
| of which liver | 7.5–8.0 µmol/(kg·min), 75–80% | [Gerich2010] [full text] |
| liver glycogenolysis | 4.5–5.0 µmol/(kg·min), 45–50% of total | [Gerich2010] [full text] |
| liver gluconeogenesis | 2.5–3.0 µmol/(kg·min), 25–30% of total | [Gerich2010] [full text] |
| kidney (gluconeogenesis only) | 2.0–2.5 µmol/(kg·min), 20–25% of total | [Gerich2010] [full text] |
| Basal glucose turnover, healthy (tracer) | 2.15 ± 0.12 mg/(min·kg) = 11.9 µmol/(kg·min) [conversion derived] | [Ferrannini1985] [abstract] |
| Gluconeogenesis share of glucose production vs fasting time | 47 ± 49% at 14 h, 67 ± 41% at 22 h, 93 ± 2% at 42 h | [Landau1996] [abstract] |
| Gluconeogenesis share over the first 22 h of fasting (13C NMR glycogen) | 64 ± 5% | [Rothman1991] [abstract] |
| After 48 h fasting | virtually all glucose release is gluconeogenesis | [Gerich2010] [full text] |

Type 1 diabetes, overnight:

| Quantity | Value | Source |
|---|---|---|
| EGP at about 3 a.m., T1D on closed/open loop study nights | 18.6 (5.5) and 17.4 (5.4) µmol/kg fat-free mass/min | [Mallad2015] [abstract] |
| EGP at about 7 a.m. same study | 33.9 and 21.2 µmol/kg FFM/min on the two nights (the dawn rise; see E.3) | [Mallad2015] [abstract] |
| Model value, Hovorka 2004 nominal EGP0 (EGP extrapolated to zero insulin) | 0.0161 mmol/(kg·min) = 2.90 mg/(kg·min) [conversion derived] | see B.2 |
| Model value, Cambridge simulator mean EGP0 (18 T1D virtual subjects) | 16.9 µmol/(kg·min) = 3.04 mg/(kg·min) [conversion derived] | [Wilinska2010] Table 1 [full text] |
| Model value, simglucose adults basal EGPb | mean 2.51 mg/(kg·min) (range 2.09–2.99) = 13.9 µmol/(kg·min) | simglucose `vpatient_params.csv` [code], statistics [derived] |

Note the two different things called "EGP" in models: EGPb (UVA/Padova) is EGP at the subject's basal insulin
and basal glucose; EGP0 (Hovorka) is EGP extrapolated to zero plasma insulin, so EGP0 > EGPb.

### A.2 Insulin suppression of EGP and stimulation of uptake (dose-response)

From hyperinsulinaemic clamps in healthy humans, [Rizza1981] [abstract]:

| Quantity | Value |
|---|---|
| Plasma insulin giving half-maximal suppression of glucose production | 29 ± 2 µU/mL |
| Plasma insulin giving complete suppression of glucose production | ≈ 60 µU/mL |
| Plasma insulin giving half-maximal stimulation of glucose utilisation | 55 ± 7 µU/mL |
| Maximal glucose utilisation | 10–11 mg/(kg·min), reached at 200–700 µU/mL |

So the liver is roughly twice as sensitive to insulin as peripheral uptake (half-max 29 vs 55 µU/mL).

How models encode suppression:
- Hovorka: EGP = EGP0·(1 − x3), x3 driven by plasma insulin with S_IE = 520e-4 per mU/L (nominal), so EGP reaches zero
  at steady plasma insulin 1/S_IE = 19.2 mU/L above zero [derived]. Cambridge simulator mean S_IE = 0.019 per mU/L
  gives zero EGP at 52.6 mU/L [derived]. (B.2)
- UVA/Padova: EGP = kp1 − kp2·Gp − kp3·XL, linear in delayed insulin and in plasma glucose mass, clipped at 0. (B.3)

### A.3 Insulin-independent glucose uptake

| Quantity | Value | Source |
|---|---|---|
| Post-absorptive whole-body glucose utilisation | ≈ 11.1 µmol/(kg·min), "mainly insulin-independent" | [Gerich2010] Table 1 [full text] |
| Split, post-absorptive | brain 40–45%, muscle 15–20%, liver 10–15%, GI tract 5–10%, kidney 5–10%, other (skin, blood cells) 5–10% | [Gerich2010] Table 1 [full text] |
| Post-prandial utilisation | ≈ 55 µmol/(kg·min): brain ~10%, muscle 30–35%, liver 25–30%, GI 10–15%, kidney 10–15% | [Gerich2010] Table 1 [full text] |
| Brain uptake implied by the two rows above | 0.40–0.45 × 11.1 = 4.4–5.0 µmol/(kg·min) = 0.80–0.90 mg/(kg·min) | [derived] |
| Share of basal glucose disposal going to skeletal muscle | ≈ 20% | [Baron1988] [abstract] |
| Non-insulin-mediated glucose uptake (NIMGU) during insulinopenia (somatostatin), whole body | 128 ± 6 mg/min at ≈ 90 mg/dL, rising to 213 ± 18 mg/min at ≈ 220 mg/dL | [Baron1988] [abstract] |
| NIMGU tissue split at euglycaemia | ≈ 86% non-muscle; the increment with hyperglycaemia is virtually all muscle | [Baron1988] [abstract] |
| Model value, UVA/Padova insulin-independent uptake Fcns (constant) | 1 mg/(kg·min) | simglucose `vpatient_params.csv` column `Fsnc` [code] |
| Model value, Hovorka 2004 nominal F01 (total non-insulin-dependent flux) | 0.0097 mmol/(kg·min) = 1.75 mg/(kg·min) [conversion derived] | see B.2 |
| Model value, Cambridge simulator mean F01 | 11.1 µmol/(kg·min) = 2.00 mg/(kg·min) [conversion derived] | [Wilinska2010] Table 1 [full text] |

UNVERIFIED: a primary clinical source stating "brain ≈ 1 mg/kg/min" and a separate figure for red-blood-cell uptake.
The 0.8–0.9 mg/(kg·min) brain figure above is derived from Gerich's percentages; the 1 mg/(kg·min) figure is a model
parameter. [Cryer2007] is cited for brain glucose dependence in general (citation verified, text not read).

Glucose effectiveness (the ability of glucose itself, at basal insulin, to raise its own disposal and suppress EGP):

| Quantity | Value | Source |
|---|---|---|
| S_G, minimal model, nondiabetic | 0.026 ± 0.008 min⁻¹ | [Bergman1989] [abstract] |
| S_G, minimal model, type 2 diabetes | 0.014 ± 0.002 min⁻¹ | [Bergman1989] [abstract] |
| S_G, average over 18 studies | 0.024 min⁻¹ | [Best1996] [snippet] |
| p1 (= S_G), fitted in 21 people with T1D | 4.10e-3 min⁻¹ (SE 1.1e-3) | [Breton2008ex] Table 1 [full text] |
| Minimal model overestimates S_G: two-compartment S2_G vs minimal-model S_G | 2.81 vs 4.27 mL/(min·kg) | [Cobelli1999] [abstract] |
| and underestimates S_I: two-compartment vs minimal model | 11.67 vs 8.68 ×10² mL/(min·kg) per µU/mL | [Cobelli1999] [abstract] |

The T1D fit (0.004 min⁻¹) is about six times lower than the healthy minimal-model figure (0.026 min⁻¹). A simulator
that copies the healthy S_G will make glucose return to baseline far too quickly without insulin.

### A.4 Insulin-dependent uptake

| Quantity | Value | Source |
|---|---|---|
| Maximal insulin-stimulated glucose utilisation | 10–11 mg/(kg·min) at 200–700 µU/mL | [Rizza1981] [abstract] |
| Insulin sensitivity S_I, minimal model, across healthy groups | 7.6e-4 (young lean) down to 2.3e-4 (obese) min⁻¹ per µU/mL; type 2 diabetes 0.61e-4 | [Bergman1989] [abstract] |
| S_I, minimal model fit, 21 people with T1D | 4.46e-4 min⁻¹ per µU/mL (SE 3.21e-5) | [Breton2008ex] Table 1 [full text] |
| S_I by meal in T1D (oral minimal model, triple tracer) | breakfast 5.1, lunch 7.6, dinner 7.2 ×10⁻⁴ dL/kg/min per µU/mL | [Hinshaw2013] [abstract/full text] |
| Muscle glucose uptake during exercise | up to 50-fold over rest | [Riddell2017] [full text] |

UNVERIFIED: "skeletal muscle takes 80–85% of insulin-stimulated glucose disposal". The usual citation is
[DeFronzo1981]; the citation exists but PubMed has no abstract and I did not read the paper.

### A.5 Renal glucose excretion

| Quantity | Value | Source |
|---|---|---|
| Glucose filtered by the kidneys | ≈ 180 g/day, normally all reabsorbed | [Gerich2010] [full text] |
| Tubular maximum for reabsorption (TmG) | ≈ 350 mg/min healthy vs ≈ 420 mg/min in diabetes (one study cited there) | [Gerich2010] [full text] |
| Plasma threshold for glucosuria | ≈ 180 mg/dL (10 mmol/L); TmG ≈ 375 mg/min | [snippet] (textbook-level; no primary source read) |
| Hovorka 2004 renal term | F_R = 0.003·(G − 9)·V_G when G ≥ 9 mmol/L, else 0. Threshold 9 mmol/L (162 mg/dL), clearance 0.003 min⁻¹ | see B.2 |
| Cambridge simulator | threshold R_thr ~ N(9, 1.5²) mmol/L; clearance R_cl ~ N(0.01, 0.025²) min⁻¹ (as printed) | [Wilinska2010] Table 2 [full text] |
| UVA/Padova (simglucose) | E = ke1·(Gp − ke2) when Gp > ke2; ke1 = 0.0005 min⁻¹, ke2 = 339 mg/kg | simglucose [code] |
| ke2 as a concentration | 339 mg/kg ÷ 1.85 dL/kg (mean adult Vg) = 183 mg/dL | [derived] |

UNVERIFIED: a T1D-specific renal threshold from a primary source, and the Wilinska clearance SD (0.025 is larger than
the mean 0.01 and may be a misprint for 0.0025; it is what the PMC text shows).

### A.6 Glucose distribution volume

| Quantity | Value | Source |
|---|---|---|
| Total glucose distribution volume (three-pool tracer model) | 26 ± 1% of body weight (0.26 L/kg) | [Ferrannini1985] [snippet of abstract] |
| Pool sizes | plasma pool 40 ± 3 mg/kg; two exchanging pools 91 ± 12 and 96 ± 9 mg/kg | [Ferrannini1985] [abstract] |
| Hovorka 2004 accessible compartment V_G | 0.16 L/kg | see B.2 |
| Cambridge simulator V_G | ln V_G ~ N(ln 0.15, 0.23²) L/kg | [Wilinska2010] Table 2 [full text] |
| UVA/Padova (simglucose adults) Vg | mean 1.85 dL/kg (range 1.57–2.08) | simglucose [code], statistics [derived] |
| Minimal-model Vg fitted in T1D | 2.028 dL/kg (literature mean quoted there 1.88 dL/kg) | [Breton2008ex] [full text] |

---

## B. Published simulators: equations and parameters

### B.1 Bergman minimal model

Sources: [Bergman1979] (dogs; S_I = 7.0e-4 min⁻¹ per µU/mL with ±24% CV [abstract]); [Bergman1981] (humans). Equations
as written in [DallaMan2014] and [Breton2008ex] [full text]:

```
dG/dt = -(S_G + X)·G + S_G·G_b + D(t)/V
dX/dt = -p2·X + p2·S_I·(I - I_b)          (equivalently -p2·X + p3·(I - I_b), with S_I = p3/p2)
```

| Symbol | Meaning | Unit |
|---|---|---|
| G | plasma glucose | mg/dL |
| G_b | basal glucose | mg/dL |
| X | remote insulin action | min⁻¹ |
| I, I_b | plasma insulin, basal plasma insulin | µU/mL |
| S_G (= p1) | glucose effectiveness | min⁻¹ |
| p2 | rate of decay of insulin action | min⁻¹ |
| p3 | rate of rise of insulin action per unit insulin | min⁻² per µU/mL |
| S_I | insulin sensitivity | min⁻¹ per µU/mL |
| D(t) | exogenous glucose appearance | mg/kg/min |
| V | glucose distribution volume | dL/kg |

T1D parameter set, [Breton2008ex] Table 1 (21 people with T1D) [full text]: G_b 172 mg/dL (SE 6.2), p1 4.10e-3 min⁻¹
(SE 1.1e-3), p2 1.55e-2 min⁻¹ (SE 1.7e-3), S_I 4.46e-4 min⁻¹ per µU/mL (SE 3.21e-5), V_g 2.028 dL/kg.

Healthy/other values: S_G 0.026 ± 0.008 min⁻¹, S_I 2.3e-4 to 7.6e-4 min⁻¹ per µU/mL [Bergman1989] [abstract].

UNVERIFIED: "typical p2 ≈ 0.02–0.03 min⁻¹" in healthy subjects. Only the T1D fit above (0.0155 min⁻¹) was checked.

Known weakness: single glucose compartment; overestimates S_G and underestimates S_I ([Cobelli1999], A.3).

### B.2 Hovorka 2004 (Cambridge model)

Primary source: [Hovorka2004]. **The original paper is paywalled and I did not read it.** The equations and the
nominal parameter table below were checked against two independent open reproductions that agree with each other:
[Boiroux2010] (open conference PDF) [full text] and py-mgipsim `CONSTANTS/Patient_1.json` plus its model source
[code]. The insulin-action sub-model originates in [Hovorka2002] (six healthy men; deactivation half-times of the
three actions 207, 12 and 29 min [abstract]).

#### Equations

```
Gut absorption (two compartments):
  dD1/dt = A_G·D(t) - D1/tmaxG
  dD2/dt = D1/tmaxG - D2/tmaxG
  U_G    = D2/tmaxG
  (single meal of size D_G at t=0:  U_G(t) = D_G·A_G·t·exp(-t/tmaxG) / tmaxG²)

Subcutaneous insulin absorption (two compartments):
  dS1/dt = u(t) - S1/tmaxI
  dS2/dt = S1/tmaxI - S2/tmaxI
  U_I    = S2/tmaxI

Plasma insulin:
  dI/dt  = U_I/V_I - k_e·I

Insulin action (three effects):
  dx1/dt = -k_a1·x1 + k_b1·I        (transport/distribution)
  dx2/dt = -k_a2·x2 + k_b2·I        (disposal)
  dx3/dt = -k_a3·x3 + k_b3·I        (EGP suppression)
  with k_b1 = S_IT·k_a1,  k_b2 = S_ID·k_a2,  k_b3 = S_IE·k_a3

Glucose (accessible Q1, non-accessible Q2):
  dQ1/dt = -F01c - x1·Q1 + k12·Q2 - F_R + U_G + EGP0·(1 - x3)        [EGP term clipped at >= 0]
  dQ2/dt =  x1·Q1 - (k12 + x2)·Q2
  G      = Q1/V_G

  F01c = F01              if G >= 4.5 mmol/L
       = F01·G/4.5        otherwise
  F_R  = 0.003·(G - 9)·V_G   if G >= 9 mmol/L
       = 0                    otherwise
```

| Symbol | Meaning | Unit |
|---|---|---|
| D(t) | carbohydrate intake rate (1 g CHO = 5.551 mmol glucose) | mmol/min |
| D1, D2 | glucose in the two gut compartments | mmol |
| A_G | carbohydrate bioavailability | unitless |
| tmaxG | time of maximum glucose appearance | min |
| U_G | gut glucose absorption rate | mmol/min |
| u(t) | subcutaneous insulin infusion (basal + bolus) | mU/min |
| S1, S2 | insulin in the two subcutaneous compartments | mU |
| tmaxI | time of maximum insulin absorption | min |
| U_I | insulin absorption rate into plasma | mU/min |
| I | plasma insulin concentration | mU/L |
| V_I | insulin distribution volume (parameter × body weight) | L |
| k_e | fractional insulin elimination from plasma | min⁻¹ |
| x1 | insulin effect on glucose transport | min⁻¹ |
| x2 | insulin effect on glucose disposal | min⁻¹ |
| x3 | insulin effect on EGP | unitless (fraction suppressed) |
| k_a1..3 | deactivation rate constants | min⁻¹ |
| k_b1, k_b2 | activation rate constants | min⁻² per mU/L |
| k_b3 | activation rate constant | min⁻¹ per mU/L |
| S_IT, S_ID | insulin sensitivity of transport, disposal | min⁻¹ per mU/L |
| S_IE | insulin sensitivity of EGP | per mU/L |
| Q1, Q2 | glucose mass, accessible and non-accessible compartments | mmol |
| k12 | transfer rate from Q2 to Q1 | min⁻¹ |
| V_G | glucose distribution volume of Q1 (parameter × body weight) | L |
| G | plasma glucose concentration | mmol/L |
| F01, F01c | non-insulin-dependent glucose flux (parameter × body weight), and its glucose-corrected value | mmol/min |
| F_R | renal glucose clearance | mmol/min |
| EGP0 | EGP extrapolated to zero insulin (parameter × body weight) | mmol/min |

#### Nominal parameter values

All fifteen values the task asked to verify match in both reproductions ([Boiroux2010] Table and py-mgipsim
`Patient_1.json`):

| Parameter | Value | Unit |
|---|---|---|
| F01 | 0.0097 | mmol/(kg·min) (= 1.75 mg/(kg·min) [derived]) |
| EGP0 | 0.0161 | mmol/(kg·min) (= 2.90 mg/(kg·min) [derived]) |
| k12 | 0.066 | min⁻¹ |
| V_G | 0.16 | L/kg |
| V_I | 0.12 | L/kg |
| k_e | 0.138 | min⁻¹ |
| tmaxI | 55 | min |
| tmaxG | 40 | min |
| A_G | 0.8 | unitless |
| k_a1 | 0.006 | min⁻¹ |
| k_a2 | 0.06 | min⁻¹ |
| k_a3 | 0.03 | min⁻¹ |
| S_IT | 51.2e-4 | min⁻¹ per mU/L |
| S_ID | 8.2e-4 | min⁻¹ per mU/L |
| S_IE | 520e-4 | per mU/L |

([Boiroux2010] prints the sensitivity units as L/mU; same thing.)

Important caveats for a T1D bench model:

1. **The nominal sensitivities are too high for T1D.** [Resalat2019] [full text] states they came from people
   without T1D and multiplies them by 0.4 for its T1D population. The Cambridge simulator's T1D means
   ([Wilinska2010] Table 1) are S_IT 18.41e-4, S_ID 5.05e-4, S_IE 0.019: that is 0.36×, 0.62× and 0.37× the nominal
   values [derived].
2. Steady-state check [derived, by me]: for a 70 kg subject held at G = 6 mmol/L, the nominal 2004 parameters need
   plasma insulin ≈ 5.5 mU/L, a basal rate of ≈ 0.39 U/h. The Wilinska 2010 mean parameters (V_G 0.15, k_e 0.14,
   V_I 0.12) need ≈ 12.2 mU/L, ≈ 0.86 U/h. The second is a plausible adult T1D basal; the first is low.
3. The 2004 model as reproduced has **no interstitial/sensor compartment** and no between-subject variability
   table; those come from [Wilinska2010] below. UNVERIFIED whether the original 2004 paper has either.

#### Cambridge simulator: between- and within-subject variability [Wilinska2010] [full text]

Population: 18 virtual subjects with T1D; total daily dose 0.35 ± 0.14 U/kg/day, insulin-to-carb ratio
1.7 ± 1.0 U per 10 g, weight 74.9 ± 14.4 kg. Validated against the APCam01 clinical study.

Table 1 (means of the 18 subjects; sampled from log-normal distributions informed by clamp studies):

| Parameter | Mean | Unit |
|---|---|---|
| F01 | 11.1 | µmol/(kg·min) |
| EGP0 | 16.9 | µmol/(kg·min) |
| k12 | 0.060 | min⁻¹ |
| S_ID | 5.05e-4 | min⁻¹ per mU/L |
| S_IE | 0.019 | per mU/L |
| S_IT | 18.41e-4 | min⁻¹ per mU/L |
| k_b1 | 0.0034 | min⁻¹ |
| k_b2 | 0.056 | min⁻¹ |
| k_b3 | 0.024 | min⁻¹ |

(In this paper k_b1..3 are the *deactivation* rate constants, the 2004 paper's k_a1..3; the naming is swapped.)

Table 2 (distributions, as printed; "exp(x) ~ N" in the paper reads as "ln x ~ N"):

| Parameter | Distribution | Unit |
|---|---|---|
| V_G | ln V_G ~ N(ln 0.15, 0.23²) | L/kg |
| R_thr (renal threshold) | N(9, 1.5²) | mmol/L |
| R_cl (renal clearance) | N(0.01, 0.025²) | min⁻¹ |
| V_I | N(0.12, 0.012²) | L/kg |
| k_a (sc insulin absorption rate) | N(0.018, 0.0045²) | min⁻¹ (1/k_a = 55.6 min) |
| k_e | N(0.14, 0.035²) | min⁻¹ |
| Bio (CHO bioavailability) | U(70, 120) % with a further ±20% between occasions | % |
| tmax (gut) | ln(1/tmax) ~ N(−3.689, 0.25²) → median tmax = 40.0 min [derived] | min |
| k_a,int (plasma to interstitial) | ln k_a,int ~ N(−2.372, 1.092²) → median 0.093 min⁻¹, time constant 10.7 min [derived] | min⁻¹ |

Within-subject (time) variability: a subset of parameters (the Table 1 set, k_e and k_a,int) oscillates
sinusoidally, **amplitude 5% of nominal, period 3 h, random phase U[0, 3 h]** per parameter.

Differences from the 2004 equations, as printed in the appendix (the PMC text has some typographical slips, so
treat the 2004 forms above as the reference for signs):
- F01c is a saturable function: F01c = F01s·G/(G + 1.0 mmol/L), with F01s = F01/0.85 (replaces the piecewise form).
- F_R = R_cl·(G − R_thr)·V_G above threshold (per-subject threshold and clearance).
- Subcutaneous insulin: dS1/dt = u − k_a·S1; dS2/dt = k_a·S1 − k_a·S2; dI/dt = k_a·S2/V_I − k_e·I.
- Gut: dG1/dt = −G1/tmax + Bio·D; dG2/dt = G1/tmax − G2/tmax; U_G = G2/tmax; tmax is lengthened when U_G would
  exceed a ceiling U_G,ceil drawn from U[0.02, 0.035] mmol/(kg·min).
- Interstitial glucose: dC/dt = k_a,int·(G − C), with C in mmol/L.
- Sensor error: a generic zero-mean, constant-CV measurement error (their example runs used **2% CV**), or a
  FreeStyle Navigator model with dropouts and calibration error.
- Pump error: zero-mean, uncorrelated, constant CV (their example runs used **5% CV**) on basal and bolus, bracketed
  by minimum and maximum values.

### B.3 UVA/Padova simulator

Lineage:
- [DallaMan2007]: the healthy/type 2 meal simulation model (glucose, insulin, EGP, gut, utilisation sub-models).
- [Kovatchev2009] (S2008): T1D version, 300 in-silico subjects (100 adults, 100 adolescents, 100 children), sensor
  error models for FreeStyle Navigator, Guardian RT and Dexcom STS, pump models for OmniPod and Deltec Cozmo;
  accepted by the FDA in January 2008 as a substitute for animal trials in preclinical closed-loop testing
  [full text].
- [DallaMan2014] (S2013): see "what S2013 added" below [full text].
- [Visentin2018] (S2017): single meal to single day [full text].
- [Cobelli2023]: review of the simulator's history (citation verified).

#### S2013 equations ([DallaMan2014] appendix [full text])

```
Glucose subsystem:
  dGp/dt = EGP + Ra - Uii - E - k1·Gp + k2·Gt
  dGt/dt = -Uid + k1·Gp - k2·Gt
  G      = Gp/V_G

Insulin subsystem:
  dIp/dt = -(m2 + m4)·Ip + m1·Il + Rai
  dIl/dt = -(m1 + m3)·Il + m2·Ip
  I      = Ip/V_I

Oral glucose (stomach solid, stomach liquid, gut):
  dQsto1/dt = -kgri·Qsto1 + D·δ(t)
  dQsto2/dt = -kempt(Qsto)·Qsto2 + kgri·Qsto1
  dQgut/dt  = -kabs·Qgut + kempt(Qsto)·Qsto2
  Qsto      = Qsto1 + Qsto2
  Ra        = f·kabs·Qgut/BW
  kempt(Qsto) = kmin + (kmax - kmin)/2 · { tanh[α(Qsto - b·D)] - tanh[β(Qsto - c·D)] + 2 }

Endogenous glucose production (with glucagon):
  EGP    = kp1 - kp2·Gp - kp3·XL + ξ·XH
  dI'/dt = -ki·(I' - I)
  dXL/dt = -ki·(XL - I')
  dXH/dt = -kH·XH + kH·max(H - Hb, 0)

Utilisation:
  Uii   = Fcns
  Uid   = [Vm0 + Vmx·X·(1 + r1·risk)]·Gt/(Km0 + Gt)
  dX/dt = -p2U·X + p2U·(I - Ib)
  risk  = 0                 if G >= Gb
        = 10·f(G)²          if Gth <= G < Gb
        = 10·f(Gth)²        if G < Gth
  f(G)  = (ln G)^r2 - (ln Gb)^r2,   Gth = 60 mg/dL

Renal excretion:
  E = ke1·(Gp - ke2)   if Gp > ke2,   else 0

Subcutaneous insulin:
  dIsc1/dt = -(kd + ka1)·Isc1 + IIR
  dIsc2/dt = kd·Isc1 - ka2·Isc2
  Rai      = ka1·Isc1 + ka2·Isc2

Subcutaneous (sensor-site) glucose:
  dGs/dt = -(1/Ts)·Gs + (1/Ts)·G

Glucagon kinetics and secretion:
  dH/dt    = -n·H + SRH + RaH
  SRH      = SRHs + SRHd
  dSRHs/dt = -ρ·[SRHs - max(σ2·(Gth - G) + SRHb, 0)]            if G >= Gb
           = -ρ·[SRHs - max(σ·(Gth - G)/(I + 1) + SRHb, 0)]     if G <  Gb
  SRHd     = δ·max(-dG/dt, 0)

Subcutaneous glucagon (for dual-hormone studies):
  dHsc1/dt = -(kh1 + kh2)·Hsc1 + Hinf
  dHsc2/dt = kh1·Hsc1 - kh3·Hsc2
  RaH      = kh3·Hsc2
```

The risk function: the S2013 paper typesets f as log(G/Gb)^r2-like; the S2017 appendix gives the unambiguous form
used above. The numeric values of r1 and r2 are **not published** in either paper (UNVERIFIED).

| Symbol | Meaning | Unit |
|---|---|---|
| Gp, Gt | glucose mass in plasma + fast tissues, and in slow tissues | mg/kg |
| G, Gb | plasma glucose, basal plasma glucose | mg/dL |
| V_G | glucose distribution volume | dL/kg |
| EGP, Ra, Uii, Uid, E | production, meal appearance, insulin-independent and -dependent utilisation, renal excretion | mg/(kg·min) |
| k1, k2 | glucose exchange rate constants | min⁻¹ |
| Ip, Il | insulin mass in plasma and liver | pmol/kg |
| I, Ib | plasma insulin, basal plasma insulin | pmol/L |
| V_I | insulin distribution volume | L/kg |
| m1..m4 | insulin kinetic rate constants | min⁻¹ |
| Rai | rate of appearance of sc insulin in plasma | pmol/(kg·min) |
| Qsto1, Qsto2, Qgut | glucose in stomach (solid, liquid) and intestine | mg |
| D | meal carbohydrate | mg |
| kgri, kabs, kmin, kmax | grinding, absorption, min and max emptying rates | min⁻¹ |
| α, β | steepness of the emptying curve | mg⁻¹ |
| b, c | fractions of the dose at which emptying slows and recovers | unitless |
| f | fraction of intestinal absorption reaching plasma | unitless |
| BW | body weight | kg |
| kp1 | EGP at zero glucose and insulin | mg/(kg·min) |
| kp2 | liver glucose effectiveness | min⁻¹ |
| kp3 | insulin action on the liver | mg/(kg·min) per pmol/L |
| ξ | glucagon action on the liver | mg/(kg·min) per ng/L (unit inferred from dimensions) |
| I', XL | delayed insulin signals | pmol/L |
| ki | delay rate of the insulin signal to the liver | min⁻¹ |
| H, Hb, XH | plasma glucagon, basal glucagon, delayed glucagon signal | ng/L |
| kH | delay rate of the glucagon signal | min⁻¹ |
| Fcns | insulin-independent (brain, red cell) uptake | mg/(kg·min) |
| Vm0 | basal maximal utilisation | mg/(kg·min) |
| Vmx | insulin sensitivity of utilisation | mg/(kg·min) per pmol/L |
| Km0 | Michaelis constant | mg/kg |
| X | insulin action in the remote compartment | pmol/L |
| p2U | rate of insulin action on utilisation | min⁻¹ |
| r1, r2 | hypoglycaemia risk-amplification parameters | unitless (values unpublished) |
| ke1, ke2 | renal clearance rate, renal threshold | min⁻¹, mg/kg |
| Isc1, Isc2 | sc insulin, non-monomeric and monomeric | pmol/kg |
| IIR | sc insulin infusion rate | pmol/(kg·min) |
| kd, ka1, ka2 | dissociation and absorption rate constants | min⁻¹ |
| Gs, Ts | sensor-site glucose, plasma-to-interstitium time constant | mg/dL, min |
| n | glucagon clearance rate | min⁻¹ |
| SRH, SRHs, SRHd, SRHb | glucagon secretion: total, static, dynamic, basal | ng/(L·min) (inferred) |
| ρ | rate of the static secretion response | min⁻¹ |
| σ, σ2 | alpha-cell responsivity to glucose below / above basal | inferred from dimensions |
| δ | alpha-cell responsivity to the rate of fall of glucose | ng/L per mg/dL (inferred) |
| Hsc1, Hsc2, Hinf, kh1..3 | sc glucagon masses, infusion, rate constants | ng/L-equivalent, min⁻¹ (inferred) |

#### What S2013 added over S2008 ([DallaMan2014] [full text])

1. A hypoglycaemia term: insulin-dependent utilisation rises as glucose falls below basal (the `risk` factor), which
   reproduces the faster-than-linear fall seen in clamps.
2. Glucagon: kinetics, secretion (static + rate-of-fall dynamic) and action on EGP; plus a subcutaneous glucagon
   route for dual-hormone controllers. The secretion responsivities σ and δ are linked to diabetes duration.
3. A new virtual population: mean basal glucose lowered from about 140 to about 120 mg/dL; subjects screened with a
   Mahalanobis-distance 95th-percentile rule.
4. New rules for each subject's clinical parameters: carb ratio CR from a simulated 50 g meal test (capped at
   30 g/U for adults and adolescents, 40 g/U for children); correction factor CF from the 1700 rule, with total
   daily insulin computed for a diet of 180 g CHO (adults, adolescents) or 135 g (children).
5. Validated on 32 T1D subjects in hypoglycaemic clamps (glucose lowered at about 1 mg/dL/min to 50 mg/dL).

Stated limits: both S2008 and S2013 were validated and FDA-accepted for a **single-meal scenario only**; neither has
time-varying parameters (no circadian S_I, no dawn phenomenon) [DallaMan2014].

#### What S2017 added ([Visentin2018] [full text])

- Time-varying insulin sensitivity: Vmx(t) and kp3(t) step between breakfast/lunch/dinner values by class
  (the seven classes of [Visentin2015]; see E.2).
- Dawn phenomenon: kp1 rises linearly from 03:00 to 07:00 and the insulin action on the liver falls, tuned to
  [Mallad2015] (about +30 mg/dL glucose, EGP about +1.5 mg/(kg·min)).
- Glucagon: clearance made fractional; no static secretion above basal glucose.
- Subcutaneous insulin: an explicit delay τ, identified in 116 T1D subjects; intradermal and inhaled insulin routes.
- New CGM error model (Dexcom G5-era, 76 subjects, 7 days) and SMBG error model (Bayer Contour Next).
- Implemented in MATLAB R2016.

#### Licence and availability

- The full simulator (300 subjects + 30-subject academic subset, with joint parameter distributions) is not open.
  In April 2011 the University of Virginia granted The Epsilon Group an exclusive licence to commercialise it as
  "T1DMS" (trade press reports, [snippet]/news pages). **Current licence terms and pricing are UNVERIFIED.**
- The joint parameter distributions and the S2013/S2017 per-subject parameter values are not published.

#### simglucose (open reimplementation) [code]

- https://github.com/jxx123/simglucose, MIT licence, Python, author Jinyu Xie (2018). README describes it as an
  implementation of the "FDA-approved UVa/Padova Simulator (2008 version)" with **30 virtual patients** (10 adults,
  10 adolescents, 10 children) in `simglucose/params/vpatient_params.csv`; CR/CF/TDI in `Quest.csv`.
- It is S2008: **no glucagon, no hypoglycaemia risk term, no time-varying S_I, no dawn phenomenon.**
- Model code, 13 states x0..x12 (file `simglucose/patient/t1dpatient.py`):

```
inputs: CHO (g/min -> mg/min), insulin (U/min -> pmol/kg/min:  × 6000 / BW)
basal rate from the parameter file: basal = u2ss·BW/6000   [U/min]

qsto  = x0 + x1
dx0   = -kmax·x0 + d                                   (d = CHO intake, mg/min)
kgut  = kmin + (kmax - kmin)/2 · ( tanh(aa·(qsto - b·Dbar)) - tanh(cc·(qsto - d·Dbar)) + 2 )
        aa = 5/(2·Dbar·(1 - b)),  cc = 5/(2·Dbar·d),  Dbar = size of the last meal (mg)
dx1   = kmax·x0 - kgut·x1
dx2   = kgut·x1 - kabs·x2
Rat   = f·kabs·x2/BW
EGPt  = kp1 - kp2·x3 - kp3·x8
Uiit  = Fsnc
Et    = ke1·(x3 - ke2) if x3 > ke2 else 0
dx3   = max(EGPt, 0) + Rat - Uiit - Et - k1·x3 + k2·x4          (x3 = Gp, clipped at >= 0)
Uidt  = (Vm0 + Vmx·x6)·x4/(Km0 + x4)
dx4   = -Uidt + k1·x3 - k2·x4                                    (x4 = Gt)
dx5   = -(m2 + m4)·x5 + m1·x9 + ka1·x10 + ka2·x11                (x5 = Ip)
It    = x5/Vi
dx6   = -p2u·x6 + p2u·(It - Ib)                                  (x6 = X)
dx7   = -ki·(x7 - It)                                            (x7 = I')
dx8   = -ki·(x8 - x7)                                            (x8 = XL)
dx9   = -(m1 + m30)·x9 + m2·x5                                   (x9 = Il)
dx10  = insulin - (ka1 + kd)·x10                                 (x10 = Isc1)
dx11  = kd·x10 - ka2·x11                                         (x11 = Isc2)
dx12  = -ksc·x12 + ksc·x3                                        (x12 = sc glucose mass)
output: BG = x3/Vg,  Gsub (CGM input) = x12/Vg      [mg/dL]
```

  Sample time 1 min; meals are eaten at EAT_RATE = 5 g/min.

- Adult parameter statistics, n = 10 (means, with min–max where useful) [derived from the CSV]:

| Parameter | Mean (min–max) | Unit |
|---|---|---|
| BW | 86.1 (63–111) | kg |
| Gb | 142.8 (135–153) | mg/dL |
| Ib | 108 | pmol/L |
| EGPb | 2.51 (2.09–2.99) | mg/(kg·min) |
| Vg | 1.85 (1.57–2.08) | dL/kg |
| Vi | 0.0525 | L/kg |
| k1, k2 | 0.0625, 0.129 | min⁻¹ |
| kp1 | 4.62 | mg/(kg·min) |
| kp2 | 0.0042 | min⁻¹ |
| kp3 | 0.0095 | mg/(kg·min) per pmol/L |
| ki | 0.0084 | min⁻¹ |
| Fsnc | 1 | mg/(kg·min) |
| Vm0 | 4.87 | mg/(kg·min) |
| Vmx | 0.0537 (0.017–0.109) | mg/(kg·min) per pmol/L |
| Km0 | 237 | mg/kg |
| p2u | 0.0339 | min⁻¹ |
| m1, m2, m4, m30 | 0.200, 0.277, 0.111, 0.300 | min⁻¹ |
| kabs | 0.210 (0.021–0.58) | min⁻¹ |
| kmax, kmin | 0.0387, 0.0074 | min⁻¹ |
| b, d | 0.785, 0.179 | unitless |
| f | 0.9 | unitless |
| ke1, ke2 | 0.0005, 339 | min⁻¹, mg/kg |
| kd | 0.0159 | min⁻¹ |
| ka1, ka2 | 0.0034, 0.0159 | min⁻¹ |
| ksc | 0.095 (1/ksc = 11.3 min, range 6.6–18.7) | min⁻¹ |
| u2ss | 1.50 | pmol/(kg·min) |
| basal rate | 1.25 (0.89–1.73) | U/h |

  The sixfold spread in Vmx (0.017–0.109) is the simulator's between-subject spread of peripheral insulin
  sensitivity.
- Sensors in `simglucose/params/sensor_params.csv`: Dexcom (3 min sample, range 39–600 mg/dL), GuardianRT (5 min),
  Navigator (1 min, range 32–600), all with the same Breton–Kovatchev error parameters (C.3).
- Pumps in `pump_params.csv`: Cozmo (bolus 0–75 U, basal 0–35 U/h, 0.05 increments), Insulet (bolus 0–30 U,
  basal 0–30 U/h).
- Controllers included: basal-bolus, PID.

### B.4 Simpler models used for bench testing

#### Medtronic Virtual Patient / "identifiable virtual patient" (IVP) [Kanderian2009] [full text]

```
dIsc/dt  = -Isc/τ1 + ID(t)/(τ1·CI)
dIp/dt   = -Ip/τ2  + Isc/τ2
dIeff/dt = -p2·Ieff + p2·SI·Ip
dG/dt    = -(GEZI + Ieff)·G + EGP + RA(t)
RA(t)    = CH/(VG·τm²) · t · exp(-t/τm)          (one term per meal)
```

| Symbol | Meaning | Unit |
|---|---|---|
| ID | insulin delivery | µU/min |
| Isc, Ip | subcutaneous and plasma insulin concentration | µU/mL |
| CI | insulin clearance | mL/min |
| τ1, τ2 | subcutaneous and plasma insulin time constants | min |
| Ieff | insulin effect | min⁻¹ |
| p2 | rate of insulin action | min⁻¹ |
| SI | insulin sensitivity | mL/µU per min |
| G | plasma glucose | mg/dL |
| GEZI | glucose effectiveness at zero insulin | min⁻¹ |
| EGP | endogenous glucose production at zero insulin | mg/dL/min |
| CH | meal carbohydrate | mg |
| VG | glucose distribution volume | dL |
| τm | time of peak meal appearance | min |

Values: fitted to 10 adults with T1D during closed-loop studies. Mean τ1 70.5 ± 8.8 min, τ2 44.6 ± 6.4 min.
Example subject 1: BW 89 kg, CI 2010 mL/min, τ1 49 min, τ2 47 min, VG 253 dL, p2 1.06e-2 min⁻¹, EGP 1.33 mg/dL/min,
GEZI 2.20e-3 min⁻¹, SI 8.11e-4 mL/µU/min. Intraday changes of SI/EGP/GEZI were needed to fit 7 of the 10 subjects;
τm was fitted per meal over roughly 10–231 min.

py-mgipsim's nominal IVP patient [code]: GEZI 3.03e-8, EGP 1.488, CI 1200, SI 7.0e-4, τ1 70.05, τ2 43.4,
p2 0.010288, τD 40, VG 180 (same units as above; the near-zero GEZI is as in the file).

#### py-mgipsim (Illinois Tech) [code]

https://github.com/illinoistech-itm/py-mgipsim, GPL-3.0, 20 virtual patients. Extended Hovorka model
([Rashid2019] describes the underlying multivariable simulator; citation verified, text not read):
- fast and slow carbohydrate compartments (tmaxGFast 20 min),
- interstitial glucose with tsub 15 min,
- exercise states (fast energy expenditure, high-intensity, long effect) with parameters p1 2.73, p2 8.23,
  p6 0.18, p7 0.1, p8 0.1,
- glucose-dependent sensitivity maps: hypo ratio = (aSI·tanh(G/b + dSI) + c)/(aSI·tanh(5/b + dSI) + c) with
  aSI −1.9, b 0.28, c 7, dSI −12; hyper ratio = 1 − 0.018·(G − 5.55) (G in mmol/L),
- Q1 clamped to the equivalent of 1–32 mmol/L.
GPL-3.0 matters if code is copied; equations and published parameter values are not covered by it.

#### OHSU virtual patient population [Resalat2019] [full text]

Open-access; Hovorka-based single-hormone (8 ODE) and dual-hormone (13 ODE) models.
- Sensitivities = 0.4 × Hovorka nominal, then varied; correlations 75% between S_f1 and S_f2, 25% between S_f2
  and S_f3; body weight N(76.3, 14.6²) kg; total daily insulin requirement = 1.8 × basal.
- Feasibility screens for a virtual subject: with no insulin, steady state must exceed 300 mg/dL; 15 U/h must
  lower glucose.
- Exercise (see E.6).
- Validation against clinical data: time in range 78.1% (simulated) vs 74.3% (observed).

#### Loop prediction maths

Sources: LoopKit source (MIT) [code] and LoopDocs "Algorithm: prediction"
(https://loopkit.github.io/loopdocs/operation/algorithm/prediction/) [full text].

Exponential insulin model (`ExponentialInsulinModel`), with t = minutes since the dose (after the delay), tp = peak
activity time, td = action duration:

```
τ = tp·(1 - tp/td) / (1 - 2·tp/td)
a = 2·τ/td
S = 1 / (1 - a + (1 + a)·exp(-td/τ))
IOB(t)      = 1 - S·(1 - a)·( (t²/(τ·td·(1 - a)) - t/τ - 1)·exp(-t/τ) + 1 )      [fraction of dose remaining]
activity(t) = (S/τ²)·t·(1 - t/td)·exp(-t/τ)                                       [fraction of dose per min]
```

Presets: rapid-acting adult peak 75 min, child 65 min, Fiasp 55 min, Lyumjev 55 min, all duration 360 min with a
10 min delay; Afrezza peak 29 min, duration 300 min. For 75/360, τ = 101.8 min [derived].

Glucose prediction, 5-minute steps:

```
ΔBG(t)   = ΔBG_M(t) + ( ΔBG_I(t) + ΔBG_C(t) + ΔBG_RC(t) ) · min((t - 5)/15, 1)
ΔBG_I    = -ISF · (insulin absorbed in the step)                 [mg/dL]
ΔBG_C    = (carbs absorbed in the step) · ISF/CIR                [mg/dL]
ICE      = observed ΔBG - modelled insulin ΔBG                   (insulin counteraction effect)
absorbed carbs (observed) = ICE · CIR/ISF
minimum absorption rate    = CA/(1.5·d)                          (CA entered carbs, d entered absorption time)
retrospective correction:  BG_vel = (1/6)·(BG[0] - RF[0])  over the last 30 min;
                           ΔBG_RC(t) = BG_vel·(1 - (t - 5)/55)   (decays over 60 min)
momentum:                  slope from linear regression of the last 3 CGM readings (15 min);
                           ΔBG_M(t) = slope·(1 - (t - 5)/15)     (decays over 20 min)
```

ISF in mg/dL per U, CIR in g per U. Carb model constants (`CarbMath`): default absorption time 3 h, maximum 10 h,
overrun factor 1.5; piecewise-linear absorption with rise to 15% of the time and fall from 50%.

#### oref0 / OpenAPS prediction maths

Source: https://github.com/openaps/oref0 (MIT) [code].
- `lib/iob/calculate.js`: the same exponential formula as above (rapid-acting peak 75 min, allowed 50–120;
  ultra-rapid peak 55 min, allowed 35–100); legacy bilinear curve with default DIA 3 h, peak 75 min, end 180 min.
- `lib/determine-basal/determine-basal.js`:

```
bgi              = -activity · sens · 5              [mg/dL per 5 min; activity in U/min, sens in mg/dL per U]
deviation        = (30/5) · (minDelta - bgi)         [mg/dL per 30 min]
naive_eventualBG = bg - iob · sens
eventualBG       = naive_eventualBG + deviation
csf              = sens / carb_ratio                 [mg/dL per g]
ci               = minDelta - bgi                    (carb impact, mg/dL per 5 min)
```

  Four prediction arrays are built: IOB, COB, UAM (unannounced meal) and ZT (zero temp). Defaults:
  min_5m_carbimpact 8 mg/dL/5 min, maxCOB 120 g, remainingCarbsCap 90 g, remaining carb absorption time 3 h,
  autosens ratio limits 0.7–1.2.

#### GlucoDyn (Perceptus)

https://github.com/Perceptus/GlucoDyn, MIT header in `js/glucodyn/algorithms.js` (2015) [code]. Insulin on board from
Walsh-style quartic polynomial curves for DIA 3, 4, 5 and 6 h; effects integrated with Simpson's rule; linear carb
absorption. It is a deterministic "what the therapy settings predict" calculator, with no physiology (no EGP, no
compartments). I did not transcribe the polynomial coefficients.

---

## C. Sensor physiology and error

### C.1 Plasma to interstitial fluid delay

| Finding | Value | Source |
|---|---|---|
| Healthy adults (n = 8), IV tracer bolus, microdialysis: mean time to tracer appearance in ISF | 5.3–6.2 min (two tracers: 5.4 (0.6) and 6.2 (1.2) min); detectable in all by 9.8 min | [Basu2013] [full text] |
| T1D adults (n = 6), same method | median 6.8 min (range 4.8–9.8) | [Basu2015] [abstract] |
| Equilibration time from a model of the same tracer data | 9.1 min healthy, 11.0 min T1D | [Schiavon2015] [snippet] |
| Dogs, insulin/glucose manipulations | 4.4 ± 0.8 min typical; up to 12.3 min | [Rebrin1999] [abstract] |
| Humans, sensor delay during glucose fall vs recovery | 8.3 ± 0.67 min (fall) vs 6.3 ± 1.1 min (recovery) | [Steil2005] [abstract] |
| T1D, CGMS vs venous | 4–10 min; between-sensor difference 6.7 ± 5.1 min | [Boyne2003] [abstract] |
| FreeStyle Libre 2 total lag vs YSI | 2.4 ± 4.6 min | [Alva2022] [abstract] |
| Dexcom G6 fitted plasma-to-sensor τ | median 3.1–3.8 min (IQR about 1.7–6.0) | [Vettoretti2019] [full text] |

### C.2 First-order ISF model

All the simulators use the same one-compartment form:

```
dIG/dt = (BG - IG)/τ          IG, BG in mg/dL (or mmol/L); τ in min
```

| Model | τ | Source |
|---|---|---|
| UVA/Padova (simglucose adults) | 1/ksc = 11.3 min mean (6.6–18.7) | simglucose [code] |
| Cambridge simulator | 1/k_a,int = 10.7 min median, log-normal with SD 1.092 on the log scale | [Wilinska2010] [full text] |
| py-mgipsim | tsub = 15 min | [code] |
| Dexcom G6 fit (sensor's own filtering partly compensates) | 3.1–3.8 min median | [Vettoretti2019] |
| Breton–Kovatchev sensor model | time constant τ in dIG/dt = −(1/τ)(IG − BG); the paper describes the combined physiological + sensor delay as approximately 15 minutes | [BretonKovatchev2008] [full text] |

A defensible default for a bench model is τ ≈ 7–11 min for physiology (tracer and simulator values), noting that a
modern factory-calibrated sensor's reported value lags plasma by less (about 2–5 min) because of on-sensor
prediction.

### C.3 CGM error models

**Breton & Kovatchev 2008** [BretonKovatchev2008] [full text] (FreeStyle Navigator data; the S2008 sensor model):

```
e_1 = v_1;   e_n = 0.7·(e_(n-1) + v_n),   v_n ~ N(0, 1) iid, one step = 15 min
ε_n = ξ + λ·sinh( (e_n - γ)/δ )            (Johnson S_U transform)
CGM_n = IG_n + ε_n                          [mg/dL]
```

Parameters: λ = 15.96, ξ = −5.471, δ = 1.6898, γ = −0.5444 (ε in mg/dL). Resulting error: mean 0.76 mg/dL,
SD 11 mg/dL. simglucose implements this with PACF 0.7 and the same four numbers, generating the noise at 15-min
steps and cubic-interpolating to the sensor's sample time [code].

**Facchinetti et al. 2014** [Facchinetti2014] [abstract]: Dexcom SEVEN Plus, 4 sensors worn simultaneously,
36 datasets. Error split into three parts: plasma-to-ISF diffusion, a linear time-varying calibration error, and
additive autoregressive measurement noise. UNVERIFIED: the AR order (commonly quoted as AR(2); the abstract does
not say).

**Facchinetti et al. 2015** [Facchinetti2015] [abstract]: same method across generations: MARD SEVEN Plus 14.2%,
G4 Platinum 11.1%, G4 with advanced algorithm 10.0%.

**Vettoretti et al. 2019** [Vettoretti2019] [full text] (Dexcom G6, 79 traces, factory-calibrated, 5-min samples):

```
CGM(t) = a(t)·IG(t) + b(t) + v(t)
a(t)   = a0 + a1·t + a2·t²          (t in days since insertion)
b(t)   = b0
v_k    = α1·v_(k-1) + α2·v_(k-2) + w_k,   w_k ~ N(0, σ²)      (AR(2), 5-min steps)
dIG/dt = (BG - IG)/τ
```

| Parameter | Median [IQR], two-step identification | Single-step | Unit |
|---|---|---|---|
| τ | 3.10 [1.66–5.91] | 3.78 [2.39–5.96] | min |
| a0 | 0.95 [0.87–1.03] | (similar) | unitless |
| a1 | 0.002 | 0.004 | day⁻¹ |
| a2 | 0.000 | 0.000 | day⁻² |
| b0 | 7.30 [2.67–10.67] | 6.35 | mg/dL |
| α1 | 1.30 [1.17–1.37] | (similar) | unitless |
| α2 | −0.46 [−0.53 to −0.33] | −0.42 | unitless |
| σ | 3.20 [2.48–3.88] | (similar) | mg/dL |

With α1 = 1.30, α2 = −0.46 and σ = 3.2 the stationary SD of v is about 7.9 mg/dL [derived: var = σ²·(1 − α2) /
((1 + α2)·((1 − α2)² − α1²))].

### C.4 Accuracy (MARD) of current sensors

| Sensor | MARD | Source |
|---|---|---|
| Dexcom G6 | 9.0% overall (adults 9.8%, children 7.7%); day 1 9.3% | [Shah2018] [abstract] |
| Dexcom G7 | 8.2% (arm), 9.1% (abdomen), adults | [Garg2022] [abstract] |
| FreeStyle Libre 2 | 9.2% adults, 9.7% paediatric | [Alva2022] [abstract] |
| FreeStyle Libre 3 | 7.8% | [Alva2023] [abstract] |
| Head-to-head, Abbott-sponsored | Libre 3 8.9% vs G7 13.6% | [snippet]; treat as contested |

### C.5 Warm-up, sample period, dropouts, compression lows

| Item | Value | Source |
|---|---|---|
| Warm-up | G6 2 h; G7 up to 30 min; Libre 3 60 min | manufacturer pages [snippet] |
| Sample period | G6 and G7 5 min; Libre 3 1 min | manufacturer pages [snippet] |
| Wear time | G7 10 days + 12 h grace; Libre 3 14 days (3 Plus 15 days) | manufacturer pages [snippet] |
| Libre 2 warm-up | UNVERIFIED | |
| Data gaps (Dexcom G4 Platinum, 72 subjects) | about 90% of disconnections last under 20 min; modelled as a Markov chain | [Facchinetti2016] [abstract] |
| Compression artefacts (same study) | median duration 45 min (IQR 30–70), median amplitude 24 mg/dL (IQR 10–48); modelled as a first-order system driven by a rectangular pulse | [Facchinetti2016] [abstract] |
| Compression lows, controlled test (4 healthy men, 4 Dexcom Seven sensors each) | lying on the sensor produced readings more than 25 mg/dL below the other sensors' median, lasting up to 90 min; typical example about 40 mg/dL down for 30–60 min | [Mensh2013] [full text/abstract] |
| Detection of pressure-induced sensor attenuation (PISA) | algorithm paper | [Baysal2014] (citation verified) |

---

## D. Counter-regulation and hypoglycaemia

### D.1 Glycaemic thresholds in healthy humans

Arterialised venous plasma glucose, stepped hypoglycaemic clamps:

| Response | [Schwartz1987] (mg/dL) | [Mitrakou1991] (mg/dL) |
|---|---|---|
| Adrenaline | 69 ± 2 | 68 ± 1 |
| Glucagon | 68 ± 2 | 68 ± 1 |
| Growth hormone | 66 ± 2 | 67 ± 2 |
| Noradrenaline | | 65 ± 1 |
| Cortisol | 58 ± 3 | |
| Autonomic symptoms | 53 ± 2 (symptoms overall) | 58 ± 2 |
| Neuroglycopenic symptoms | | 51 ± 3 |
| Cognitive dysfunction | | 49 ± 2 |

Both [abstract]. Insulin secretion falls first, at about 80–85 mg/dL, in the standard account ([Cryer2013] review;
citation verified, that specific number not read in a primary source: UNVERIFIED).

### D.2 What is lost in type 1 diabetes

- Insulin cannot fall: it is injected, so the first defence is absent by definition.
- Glucagon response to hypoglycaemia is absent: [Gerich1973] [abstract].
- The glucagon response falls with diabetes duration (correlation with duration r = −0.943); in long-standing T1D
  the glucagon response is absent and the adrenaline response is diminished: [Bolli1983] [abstract].
- In children and adolescents the glucagon response is already blunted early: peak 68 vs 96 pg/mL in controls, lost
  at a median of 8 months after diagnosis: [Siafarikas2012] [abstract].
- Hypoglycaemia-associated autonomic failure (HAAF): one episode of antecedent hypoglycaemia reduced the adrenaline
  response at 2.8 mmol/L from 2040 ± 270 to 1160 ± 270 pmol/L (about −43% [derived]) and lowered the glucose nadir
  in an insulin infusion test to 2.6 ± 0.2 vs 3.3 ± 0.3 mmol/L: [DagogoJack1993] [abstract]. Review: [Cryer2013].
- Counter-regulatory hormones are synergistic: combined adrenaline + glucagon + cortisol infusion raised glucose
  above 200 mg/dL, about three times the sum of the individual effects, in healthy subjects: [Shamoon1981]
  [abstract].

### D.3 Rebound after hypoglycaemia (Somogyi)

- Controlled test in T1D: 8 a.m. glucose was 113 ± 18 mg/dL after induced nocturnal hypoglycaemia, 182 ± 14 mg/dL
  when the hypoglycaemia was prevented, 149 ± 20 mg/dL on the control night. Nocturnal hypoglycaemia did **not**
  cause morning hyperglycaemia: [Tordjman1987] [abstract].
- CGM data: low overnight glucose is followed by lower, not higher, morning glucose: [HoiHansen2005] (citation
  verified; letter, numbers not extracted).
- UNVERIFIED: any quantitative "rebound rise in mg/dL" from counter-regulation alone in T1D. The evidence found
  says the physiological rebound is small or absent; the highs seen after lows in practice come mostly from carb
  over-treatment and reduced insulin delivery.

### D.4 How S2013 models it

See B.3. Two mechanisms: (1) below basal glucose, insulin-dependent utilisation is amplified by the risk factor
(1 + r1·risk), saturating below 60 mg/dL; (2) glucagon secretion has a static part driven by (Gth − G), divided by
(I + 1) below basal so that high insulin suppresses it, and a dynamic part proportional to the rate of fall; plasma
glucagon above basal raises EGP through a delayed signal XH with gain ξ. Parameter values and their distributions are
not published (UNVERIFIED), other than that σ and δ are tied to diabetes duration.

For a bench model without glucagon, the minimum honest behaviour is: no hormonal rescue (glucose keeps falling
while insulin action exceeds EGP + absorption), with the EGP-zero-insulin ceiling and the reduced non-insulin
uptake at low glucose (Hovorka F01c) as the only brakes.

---

## E. Variability of insulin sensitivity

### E.1 Diurnal pattern in T1D

[Hinshaw2013] (19 adults with T1D, triple-tracer mixed meals at breakfast, lunch and dinner) [abstract/full text]:

| | Breakfast | Lunch | Dinner | Unit |
|---|---|---|---|---|
| T1D | 5.1 | 7.6 | 7.2 | 10⁻⁴ dL/kg/min per µU/mL |
| Healthy (earlier study, same method) | 11.2 | 7.9 | 8.1 | same |

In T1D the between-meal difference was **not statistically significant** (P = 0.34), the pattern differed from
person to person, and the unexplained variance was about three times that in healthy subjects. The paper's
conclusion is that diurnal S_I patterns in T1D are individual and cannot be assumed.

### E.2 S_I variability model used by UVA/Padova [Visentin2015] [abstract/full text]

Each virtual subject is assigned one of seven classes of (breakfast, lunch, dinner) sensitivity, h = high,
l = low:

| Class | hhh | hhl | hlh | hll | lhh | lhl | llh |
|---|---|---|---|---|---|---|---|
| Probability | 0.10 | 0.05 | 0.05 | 0.10 | 0.20 | 0.20 | 0.30 |

"Low" is on average 40% (± 23%) of "high" (α = 0.4). S_I(t) changes in steps at **4 a.m., 11 a.m. and 5 p.m.**
A multiplicative day-to-day noise N(1, 0.2²) is applied on top. This applies to Vmx and kp3 in S2017.

### E.3 Dawn phenomenon

| Finding | Value | Source |
|---|---|---|
| First description; present in 10 of 11 T1D patients | (the abstract's rise figure is "123 ± 81.1", units/definition not clear from the abstract: UNVERIFIED as a magnitude) | [Schmidt1981] [abstract] |
| Constant overnight insulin infusion: glucose rise | 98 ± 5 → 225 ± 36 mg/dL; glucose production +65%, clearance −50%; abolished by suppressing nocturnal growth hormone | [Campbell1985] [abstract] |
| Insulin requirement to hold euglycaemia overnight (n = 114 T1D) | nadir 0.102 ± 0.03 mU/kg/min at 02:40, peak 0.135 ± 0.06 mU/kg/min at 06:40; present in 101 of 114; magnitude 19.4 ± 0.54% above the nadir; smaller with longer diabetes duration | [Perriello1991] [abstract] |
| Clinical magnitude with adequate basal | 15–25 mg/dL from nocturnal nadir to pre-breakfast; 17 mg/dL on single-rate CSII; 55 mg/dL on evening NPH (waning insulin adds to it) | [Porcellati2013] [full text] |
| Closed-loop era, tracer study | glucose 7.9 → 9.3 mmol/L (+1.4 mmol/L, +25 mg/dL) from 3 to 7 a.m.; EGP 18.6 → 33.9 and 17.4 → 21.2 µmol/kg FFM/min on the two nights; cortisol rise | [Mallad2015] [abstract] |
| S2017 implementation | kp1 ramps up linearly 03:00–07:00, liver insulin action reduced | [Visentin2018] [full text] |

For a model: about a 20–35% rise in insulin requirement from roughly 03:00 to 07:00, equivalently a fall in S_I of
about 17–26% or an EGP rise of about +1.5 mg/(kg·min) at fixed insulin, present in most but not all subjects.
(The 17–26% S_I figure is [derived] as 1 − 1/1.2 to 1 − 1/1.35 from Perriello's ratio; an approximation.)

### E.4 Day-to-day variability

[Ruan2016] (closed-loop home data, adults with T1D) [abstract]: coefficient of variation of insulin requirements
overnight 31% (SD 4), daytime 22% (SD 4), total daily 17% (SD 3). Overnight needs vary more than daytime.

Simulator settings for comparison: UVA/Padova S2017 day-to-day S_I noise SD 20% ([Visentin2015]); Cambridge
simulator ±5% sinusoid with 3 h period ([Wilinska2010]), which is small against the Ruan figures.

### E.5 Stress, illness, menstrual cycle

- Menstrual cycle: 12 women with T1D; insulin sensitivity lower in the luteal than the early follicular phase
  (P ≤ 0.05); the abstract gives no magnitude: [Brown2015] [abstract]. UNVERIFIED: a percentage.
- Illness: ISPAD sick-day guidance gives supplemental insulin of 5–10% of total daily dose (0.05–0.1 U/kg) per
  correction, and clinic ladders use 5–20% [snippet]; the 2022 ISPAD chapter ([Phelan2022]) was not read.
  UNVERIFIED: a measured change in S_I during illness or psychological stress. A common engineering choice
  (resistance of 20–50%, lasting days) is not sourced here.
- Combined stress-hormone infusion raises glucose strongly and synergistically ([Shamoon1981], D.2), which is the
  mechanism, not a T1D magnitude.

### E.6 Exercise

Clinical facts ([Riddell2017] consensus statement, author manuscript [full text], unless marked):

- Aerobic exercise lowers glucose; brief very intense or anaerobic exercise can raise it transiently.
- Muscle glucose uptake can rise up to 50-fold during exercise.
- Increased insulin sensitivity lasts up to 24–48 hours; hypoglycaemia risk is elevated for at least 24 h, with the
  highest risk overnight after afternoon exercise.
- Typical mitigations quoted: about 50% bolus reduction at the meal after exercise; about 20% basal reduction for
  6 h overnight; 30–60 g/h carbohydrate (or more) during prolonged exercise when insulin is high.
- Biphasic glucose requirement in adolescents after 45 min of afternoon exercise: raised during and shortly after,
  and again 7–11 h later: [McMahon2007] [abstract].
- Late-onset post-exercise hypoglycaemia typically 6–15 h after: [MacDonald1987] [abstract].
- 45 min sessions: aerobic exercise took glucose from 9.2 to 5.8 mmol/L, resistance exercise from 8.4 to
  6.8 mmol/L: [Yardley2013] [abstract].
- Intense exercise (> 80% VO2max): glucose production rises 7–8-fold, utilisation 3–4-fold, so glucose rises, with
  post-exercise hyperglycaemia that needs insulin in T1D: [Marliss2002] [abstract].

Exercise models:

**Breton 2008** [Breton2008ex] [full text], minimal model + heart rate:

```
dG/dt = -p1·(G - Gb) - (1 + α·Z)·X·G - β·Y·G + D/Vg
dX/dt = -p2·X + p3·(I - Ib)
dY/dt = -Y/τHR + (HR - HRb)/τHR
dZ/dt = -( f(Y) + 1/τ )·Z + f(Y)
f(Y)  = (Y/(a·HRb))^n / (1 + (Y/(a·HRb))^n)
```

G mg/dL; X min⁻¹; I µU/mL; HR, HRb, Y in beats/min; Z unitless (long-lasting rise in insulin action);
β in min⁻¹ per bpm (insulin-independent uptake during exercise); α unitless gain; τHR = 5 min; τ (decay of Z) in
min; a unitless fraction of HRb that counts as exercise; n unitless steepness. Fitted values: α 0.974,
β 3.39e-4 min⁻¹ per bpm (with the Table 1 minimal-model parameters in B.1).

**Dalla Man, Breton, Cobelli 2009** [DallaMan2009] [full text], exercise in UVA/Padova (Model A):

```
Uid   = [ Vm0·(1 + β·Y) + Vmx·(1 + α·Z)·(X + Ib) - Vmx·Ib ]·Gt/(Km + Gt)
dY/dt = -(1/THR)·(Y - (HR - HRb))
dZ/dt = -[ f(Y)/Tin + 1/Tex ]·Z + f(Y)
f(Y)  = (Y/(a·HRb))^n / (1 + (Y/(a·HRb))^n)
```

Table 1 values: α 3e-4, β 0.01 bpm⁻¹, γ 1e-7 (Model C only), a 0.1, THR 5 min, Tin 1 min, Tex 600 min, n 4;
HRb 70 bpm. Model C adds a dependence on accumulated effort W = ∫(HR − HRb)dt. In-silico only: the paper proposes
the models; it does not validate them on T1D exercise data.

**Resalat 2019** [Resalat2019] [full text], exercise in the Hovorka-based OHSU simulator (after
Hernández-Ordoñez):

```
S_f1,EX = M_PGU·M_PIU·S_f1          (same multiplier applied to S_f2)
S_f3,EX = M_HGP·S_f3
M_PGU   = 1 + Γ_PGUA·PAMM/35        (peripheral glucose uptake)
M_PIU   = 1 + 2.4·PAMM              (peripheral insulin uptake)
M_HGP   = 1 + Γ_HGPA·PAMM/155       (hepatic glucose production)
dΓ/dt   = -Γ/30 + Γbar/30           (30 min time constant)
Γbar    = 0.006·PVO2max² + 1.2264·PVO2max - 10.1958
```

PVO2max = exercise intensity as % of VO2max; PAMM = fraction of active muscle mass (0.5 for running); Γ unitless.

**py-mgipsim / Rashid 2019**: energy-expenditure-driven states (B.4); see [Rashid2019] and the repository.

---

## Summary of what could not be verified

1. **Hovorka 2004 original paper** not read (paywalled). Equations and all 15 nominal parameter values confirmed
   only through two agreeing open reproductions ([Boiroux2010], py-mgipsim). Whether the 2004 paper itself includes
   an interstitial compartment or variability data is unverified.
2. **UVA/Padova S2013/S2017 parameter values**: r1, r2, all glucagon parameters, per-subject values and joint
   distributions are not published. Units of the glucagon parameters above are inferred from dimensions.
3. **Current UVA/Padova (T1DMS) licence terms.** Only the 2011 exclusive licence to The Epsilon Group was found.
4. **Brain ≈ 1 mg/kg/min and red-cell uptake** from a primary clinical source (only model values and Gerich's
   percentages).
5. **Muscle share (80–85%) of insulin-stimulated disposal** ([DeFronzo1981] not read).
6. **Best 1996 mean S_G 0.024 min⁻¹** (search snippet only); **typical healthy minimal-model p2**.
7. **Renal threshold ≈ 180 mg/dL / TmG ≈ 375 mg/min** from a primary source; a T1D-specific threshold; the Wilinska
   renal clearance SD (possible misprint).
8. **Facchinetti 2014 AR order.**
9. **Schiavon 2015 equilibration times** and **Ferrannini 1985 total volume 26%** (snippets of abstracts).
10. **Schmidt 1981 dawn magnitude** (abstract figure unclear).
11. **Quantitative rebound hyperglycaemia after hypoglycaemia in T1D**; the insulin-secretion threshold number.
12. **Magnitude of S_I change with illness, stress and the menstrual cycle.**
13. **Device specifications** (warm-up, sample period, wear time) come from manufacturer pages via search; Libre 2
    warm-up not found; the Libre 3 vs G7 head-to-head is a snippet.
14. GlucoDyn's polynomial coefficients were not transcribed; Rashid 2019, Cobelli 2023, Høi-Hansen 2005, Baysal
    2014, Cryer 2007/2013, Phelan 2022 are citation-verified only (text not read).

---

## R. References

DOIs were taken from PubMed or Crossref records, or from the publisher page; none were constructed. Every DOI
below was re-checked against its Crossref record (authors, year, journal, volume, pages, title) on 2026-12-04.

**[Ader1997]** Ader M, Ni TC, Bergman RN. Glucose effectiveness assessed under dynamic and steady state conditions.
J Clin Invest 1997;99(6):1187–99. doi:10.1172/JCI119275. (Dogs; cited for context only.)

**[Alva2022]** Alva S, Bailey T, Brazg R, et al. Accuracy of a 14-day factory-calibrated continuous glucose
monitoring system with advanced algorithm in pediatric and adult population with diabetes. J Diabetes Sci Technol
2022;16(1):70–77. doi:10.1177/1932296820958754.

**[Alva2023]** Alva S, Brazg R, Castorino K, et al. Accuracy of the third generation of a 14-day continuous glucose
monitoring system. Diabetes Ther 2023;14(4):767–776. doi:10.1007/s13300-023-01385-6.

**[Baron1988]** Baron AD, Brechtel G, Wallace P, Edelman SV. Rates and tissue sites of non-insulin- and
insulin-mediated glucose uptake in humans. Am J Physiol 1988;255(6 Pt 1):E769–74.
doi:10.1152/ajpendo.1988.255.6.E769.

**[Basu2013]** Basu A, Dube S, Slama M, et al. Time lag of glucose from intravascular to interstitial compartment in
humans. Diabetes 2013;62(12):4083–4087. doi:10.2337/db13-1132. PMC3837059.

**[Basu2015]** Basu A, Dube S, Veettil S, et al. Time lag of glucose from intravascular to interstitial compartment
in type 1 diabetes. J Diabetes Sci Technol 2015;9(1):63–68. doi:10.1177/1932296814554797.

**[Baysal2014]** Baysal N, Cameron F, Buckingham BA, et al. A novel method to detect pressure-induced sensor
attenuations (PISA) in an artificial pancreas. J Diabetes Sci Technol 2014;8(6):1091–1096.
doi:10.1177/1932296814553267.

**[Bergman1979]** Bergman RN, Ider YZ, Bowden CR, Cobelli C. Quantitative estimation of insulin sensitivity.
Am J Physiol 1979;236(6):E667–77. doi:10.1152/ajpendo.1979.236.6.E667.

**[Bergman1981]** Bergman RN, Phillips LS, Cobelli C. Physiologic evaluation of factors controlling glucose
tolerance in man: measurement of insulin sensitivity and beta-cell glucose sensitivity from the response to
intravenous glucose. J Clin Invest 1981;68(6):1456–67. doi:10.1172/jci110398.

**[Bergman1989]** Bergman RN. Lilly lecture 1989. Toward physiological understanding of glucose tolerance.
Minimal-model approach. Diabetes 1989;38(12):1512–27. doi:10.2337/diab.38.12.1512.

**[Best1996]** Best JD, Kahn SE, Ader M, Watanabe RM, Ni TC, Bergman RN. Role of glucose effectiveness in the
determination of glucose tolerance. Diabetes Care 1996;19(9):1018–30. doi:10.2337/diacare.19.9.1018.

**[Boiroux2010]** Boiroux D, Finan DA, Jørgensen JB, Poulsen NK, Madsen H. Optimal insulin administration for people
with type 1 diabetes. Proc. 9th IFAC Symposium on Dynamics and Control of Process Systems (DYCOPS 2010).
https://skoge.folk.ntnu.no/prost/proceedings/dycops-2010/Papers_DYCOPS2010/MoAT1-02.pdf (no DOI recorded).

**[Bolli1983]** Bolli G, de Feo P, Compagnucci P, et al. Abnormal glucose counterregulation in insulin-dependent
diabetes mellitus. Interaction of anti-insulin antibodies and impaired glucagon and epinephrine secretion.
Diabetes 1983;32(2):134–41. doi:10.2337/diab.32.2.134.

**[Boyne2003]** Boyne MS, Silver DM, Kaplan J, Saudek CD. Timing of changes in interstitial and venous blood glucose
measured with a continuous subcutaneous glucose sensor. Diabetes 2003;52(11):2790–4.
doi:10.2337/diabetes.52.11.2790.

**[Breton2008ex]** Breton MD. Physical activity: the major unaccounted impediment to closed loop control.
J Diabetes Sci Technol 2008;2(1):169–74. doi:10.1177/193229680800200127.

**[BretonKovatchev2008]** Breton M, Kovatchev B. Analysis, modeling, and simulation of the accuracy of continuous
glucose sensors. J Diabetes Sci Technol 2008;2(5):853–862. doi:10.1177/193229680800200517. PMC2740661.

**[Brown2015]** Brown SA, Jiang B, McElwee-Malloy M, Wakeman C, Breton MD. Fluctuations of hyperglycemia and insulin
sensitivity are linked to menstrual cycle phases in women with T1D. J Diabetes Sci Technol 2015;9(6):1192–9.
doi:10.1177/1932296815608400.

**[Campbell1985]** Campbell PJ, Bolli GB, Cryer PE, Gerich JE. Pathogenesis of the dawn phenomenon in patients with
insulin-dependent diabetes mellitus. Accelerated glucose production and impaired glucose utilization due to
nocturnal surges in growth hormone secretion. N Engl J Med 1985;312(23):1473–9.
doi:10.1056/NEJM198506063122302.

**[Cobelli1999]** Cobelli C, Caumo A, Omenetto M. Minimal model SG overestimation and SI underestimation: improved
accuracy by a Bayesian two-compartment model. Am J Physiol 1999;277(3):E481–8.
doi:10.1152/ajpendo.1999.277.3.E481.

**[Cobelli2023]** Cobelli C, Kovatchev B. Developing the UVA/Padova type 1 diabetes simulator: modeling, validation,
refinements, and utility. J Diabetes Sci Technol 2023;17(6):1493–1505. doi:10.1177/19322968231195081.

**[Cryer2007]** Cryer PE. Hypoglycemia, functional brain failure, and brain death. J Clin Invest
2007;117(4):868–70. doi:10.1172/JCI31669.

**[Cryer2013]** Cryer PE. Mechanisms of hypoglycemia-associated autonomic failure in diabetes. N Engl J Med
2013;369(4):362–72. doi:10.1056/NEJMra1215228.

**[DagogoJack1993]** Dagogo-Jack SE, Craft S, Cryer PE. Hypoglycemia-associated autonomic failure in
insulin-dependent diabetes mellitus. Recent antecedent hypoglycemia reduces autonomic responses to, symptoms of,
and defense against subsequent hypoglycemia. J Clin Invest 1993;91(3):819–28. doi:10.1172/JCI116302.

**[DallaMan2007]** Dalla Man C, Rizza RA, Cobelli C. Meal simulation model of the glucose-insulin system.
IEEE Trans Biomed Eng 2007;54(10):1740–9. doi:10.1109/TBME.2007.893506.

**[DallaMan2009]** Dalla Man C, Breton MD, Cobelli C. Physical activity into the meal glucose-insulin model of type 1
diabetes: in silico studies. J Diabetes Sci Technol 2009;3(1):56–67. doi:10.1177/193229680900300107.

**[DallaMan2014]** Dalla Man C, Micheletto F, Lv D, Breton M, Kovatchev B, Cobelli C. The UVA/PADOVA type 1 diabetes
simulator: new features. J Diabetes Sci Technol 2014;8(1):26–34. doi:10.1177/1932296813514502.

**[DeFronzo1981]** DeFronzo RA, Jacot E, Jequier E, Maeder E, Wahren J, Felber JP. The effect of insulin on the
disposal of intravenous glucose. Results from indirect calorimetry and hepatic and femoral venous
catheterization. Diabetes 1981;30(12):1000–7. doi:10.2337/diab.30.12.1000.

**[Facchinetti2014]** Facchinetti A, Del Favero S, Sparacino G, Castle JR, Ward WK, Cobelli C. Modeling the glucose
sensor error. IEEE Trans Biomed Eng 2014;61(3):620–9. doi:10.1109/TBME.2013.2284023.

**[Facchinetti2015]** Facchinetti A, Del Favero S, Sparacino G, Cobelli C. Model of glucose sensor error components:
identification and assessment for new Dexcom G4 generation devices. Med Biol Eng Comput 2015;53(12):1259–69.
doi:10.1007/s11517-014-1226-y.

**[Facchinetti2016]** Facchinetti A, Del Favero S, Sparacino G, Cobelli C. Modeling transient disconnections and
compression artifacts of continuous glucose sensors. Diabetes Technol Ther 2016;18(4):264–72.
doi:10.1089/dia.2015.0250.

**[Ferrannini1985]** Ferrannini E, Smith JD, Cobelli C, Toffolo G, Pilo A, DeFronzo RA. Effect of insulin on the
distribution and disposition of glucose in man. J Clin Invest 1985;76(1):357–64. doi:10.1172/JCI111969.

**[Garg2022]** Garg SK, Kipnes M, Castorino K, et al. Accuracy and safety of Dexcom G7 continuous glucose monitoring
in adults with diabetes. Diabetes Technol Ther 2022;24(6):373–380. doi:10.1089/dia.2022.0011.

**[Gerich1973]** Gerich JE, Langlois M, Noacco C, Karam JH, Forsham PH. Lack of glucagon response to hypoglycemia in
diabetes: evidence for an intrinsic pancreatic alpha cell defect. Science 1973;182(4108):171–3.
doi:10.1126/science.182.4108.171.

**[Gerich2010]** Gerich JE. Role of the kidney in normal glucose homeostasis and in the hyperglycaemia of diabetes
mellitus: therapeutic implications. Diabet Med 2010;27(2):136–142. doi:10.1111/j.1464-5491.2009.02894.x.
PMC4232006.

**[Hinshaw2013]** Hinshaw L, Dalla Man C, Nandy DK, et al. Diurnal pattern of insulin action in type 1 diabetes:
implications for a closed-loop system. Diabetes 2013;62(7):2223–9. doi:10.2337/db12-1759.

**[HoiHansen2005]** Høi-Hansen T, Pedersen-Bjergaard U, Thorsteinsson B. The Somogyi phenomenon revisited using
continuous glucose monitoring in daily life. Diabetologia 2005;48(11):2437–8. doi:10.1007/s00125-005-1946-5.

**[Hovorka2002]** Hovorka R, Shojaee-Moradie F, Carroll PV, et al. Partitioning glucose distribution/transport,
disposal, and endogenous production during IVGTT. Am J Physiol Endocrinol Metab 2002;282(5):E992–1007.
doi:10.1152/ajpendo.00304.2001.

**[Hovorka2004]** Hovorka R, Canonico V, Chassin LJ, et al. Nonlinear model predictive control of glucose
concentration in subjects with type 1 diabetes. Physiol Meas 2004;25(4):905–20.
doi:10.1088/0967-3334/25/4/010. (Not read; see B.2.)

**[Kanderian2009]** Kanderian SS, Weinzimer S, Voskanyan G, Steil GM. Identification of intraday metabolic profiles
during closed-loop glucose control in individuals with type 1 diabetes. J Diabetes Sci Technol
2009;3(5):1047–57. doi:10.1177/193229680900300508. PMC2769900.

**[Kovatchev2009]** Kovatchev BP, Breton M, Dalla Man C, Cobelli C. In silico preclinical trials: a proof of concept
in closed-loop control of type 1 diabetes. J Diabetes Sci Technol 2009;3(1):44–55.
doi:10.1177/193229680900300106. PMC2681269.

**[Landau1996]** Landau BR, Wahren J, Chandramouli V, Schumann WC, Ekberg K, Kalhan SC. Contributions of
gluconeogenesis to glucose production in the fasted state. J Clin Invest 1996;98(2):378–85.
doi:10.1172/JCI118803.

**[MacDonald1987]** MacDonald MJ. Postexercise late-onset hypoglycemia in insulin-dependent diabetic patients.
Diabetes Care 1987;10(5):584–8. doi:10.2337/diacare.10.5.584.

**[Mallad2015]** Mallad A, Hinshaw L, Dalla Man C, et al. Nocturnal glucose metabolism in type 1 diabetes: a study
comparing single versus dual tracer approaches. Diabetes Technol Ther 2015;17(8):587–95.
doi:10.1089/dia.2015.0011.

**[Marliss2002]** Marliss EB, Vranic M. Intense exercise has unique effects on both insulin release and its roles in
glucoregulation: implications for diabetes. Diabetes 2002;51 Suppl 1:S271–83.
doi:10.2337/diabetes.51.2007.s271.

**[McMahon2007]** McMahon SK, Ferreira LD, Ratnam N, et al. Glucose requirements to maintain euglycemia after
moderate-intensity afternoon exercise in adolescents with type 1 diabetes are increased in a biphasic manner.
J Clin Endocrinol Metab 2007;92(3):963–8. doi:10.1210/jc.2006-2263.

**[Mensh2013]** Mensh BD, Wisniewski NA, Neil BM, Burnett DR. Susceptibility of interstitial continuous glucose
monitor performance to sleeping position. J Diabetes Sci Technol 2013;7(4):863–70.
doi:10.1177/193229681300700408.

**[Mitrakou1991]** Mitrakou A, Ryan C, Veneman T, et al. Hierarchy of glycemic thresholds for counterregulatory
hormone secretion, symptoms, and cerebral dysfunction. Am J Physiol 1991;260(1 Pt 1):E67–74.
doi:10.1152/ajpendo.1991.260.1.E67.

**[Perriello1991]** Perriello G, De Feo P, Torlone E, et al. The dawn phenomenon in type 1 (insulin-dependent)
diabetes mellitus: magnitude, frequency, variability, and dependency on glucose counterregulation and insulin
sensitivity. Diabetologia 1991;34(1):21–8. doi:10.1007/BF00404020.

**[Phelan2022]** Phelan H, Hanas R, Hofer SE, et al. ISPAD Clinical Practice Consensus Guidelines 2022: Sick day
management in children and adolescents with diabetes. Pediatr Diabetes 2022;23(7):912–925. (Not read; no DOI
recorded.)

**[Porcellati2013]** Porcellati F, Lucidi P, Bolli GB, Fanelli CG. Thirty years of research on the dawn phenomenon:
lessons to optimize blood glucose control in diabetes. Diabetes Care 2013;36(12):3860–2. doi:10.2337/dc13-2088.

**[Rashid2019]** Rashid M, Samadi S, Sevil M, et al. Simulation software for assessment of nonlinear and adaptive
multivariable control algorithms: glucose-insulin dynamics in type 1 diabetes. Comput Chem Eng
2019;130:106565. doi:10.1016/j.compchemeng.2019.106565.

**[Rebrin1999]** Rebrin K, Steil GM, van Antwerp WP, Mastrototaro JJ. Subcutaneous glucose predicts plasma glucose
independent of insulin: implications for continuous monitoring. Am J Physiol 1999;277(3):E561–71.
doi:10.1152/ajpendo.1999.277.3.E561.

**[Resalat2019]** Resalat N, El Youssef J, Tyler N, Castle J, Jacobs PG. A statistical virtual patient population
for the glucoregulatory system in type 1 diabetes with integrated exercise model. PLoS One
2019;14(7):e0217301. doi:10.1371/journal.pone.0217301.

**[Riddell2017]** Riddell MC, Gallen IW, Smart CE, et al. Exercise management in type 1 diabetes: a consensus
statement. Lancet Diabetes Endocrinol 2017;5(5):377–390. doi:10.1016/S2213-8587(17)30014-1.

**[Rizza1981]** Rizza RA, Mandarino LJ, Gerich JE. Dose-response characteristics for effects of insulin on
production and utilization of glucose in man. Am J Physiol 1981;240(6):E630–9.
doi:10.1152/ajpendo.1981.240.6.E630.

**[Rothman1991]** Rothman DL, Magnusson I, Katz LD, Shulman RG, Shulman GI. Quantitation of hepatic glycogenolysis
and gluconeogenesis in fasting humans with 13C NMR. Science 1991;254(5031):573–6.
doi:10.1126/science.1948033.

**[Ruan2016]** Ruan Y, Thabit H, Leelarathna L, et al. Variability of insulin requirements over 12 weeks of
closed-loop insulin delivery in adults with type 1 diabetes. Diabetes Care 2016;39(5):830–2.
doi:10.2337/dc15-2623.

**[Schiavon2015]** Schiavon M, Dalla Man C, Dube S, et al. Modeling plasma-to-interstitium glucose kinetics from
multitracer plasma and microdialysis data. Diabetes Technol Ther 2015;17(11):825–831.
doi:10.1089/dia.2015.0119.

**[Schmidt1981]** Schmidt MI, Hadji-Georgopoulos A, Rendell M, Margolis S, Kowarski A. The dawn phenomenon, an early
morning glucose rise: implications for diabetic intraday blood glucose variation. Diabetes Care
1981;4(6):579–85. doi:10.2337/diacare.4.6.579.

**[Schwartz1987]** Schwartz NS, Clutter WE, Shah SD, Cryer PE. Glycemic thresholds for activation of glucose
counterregulatory systems are higher than the threshold for symptoms. J Clin Invest 1987;79(3):777–81.
doi:10.1172/JCI112884.

**[Shah2018]** Shah VN, Laffel LM, Wadwa RP, Garg SK. Performance of a factory-calibrated real-time continuous
glucose monitoring system utilizing an automated sensor applicator. Diabetes Technol Ther 2018;20(6):428–433.
doi:10.1089/dia.2018.0143.

**[Shamoon1981]** Shamoon H, Hendler R, Sherwin RS. Synergistic interactions among antiinsulin hormones in the
pathogenesis of stress hyperglycemia in humans. J Clin Endocrinol Metab 1981;52(6):1235–41.
doi:10.1210/jcem-52-6-1235.

**[Siafarikas2012]** Siafarikas A, Johnston RJ, Bulsara MK, O'Leary P, Jones TW, Davis EA. Early loss of the
glucagon response to hypoglycemia in adolescents with type 1 diabetes. Diabetes Care 2012;35(8):1757–62.
doi:10.2337/dc11-2010.

**[Steil2005]** Steil GM, Rebrin K, Hariri F, et al. Interstitial fluid glucose dynamics during insulin-induced
hypoglycaemia. Diabetologia 2005;48(9):1833–40. doi:10.1007/s00125-005-1852-x.

**[Tordjman1987]** Tordjman KM, Havlin CE, Levandoski LA, White NH, Santiago JV, Cryer PE. Failure of nocturnal
hypoglycemia to cause fasting hyperglycemia in patients with insulin-dependent diabetes mellitus. N Engl J Med
1987;317(25):1552–9. doi:10.1056/NEJM198712173172502.

**[Vettoretti2019]** Vettoretti M, Battocchio C, Sparacino G, Facchinetti A. Development of an error model for a
factory-calibrated continuous glucose monitoring sensor with 10-day lifetime. Sensors 2019;19(23):5320.
doi:10.3390/s19235320.

**[Visentin2015]** Visentin R, Dalla Man C, Kudva YC, Basu A, Cobelli C. Circadian variability of insulin
sensitivity: physiological input for in silico artificial pancreas. Diabetes Technol Ther 2015;17(1):1–7.
doi:10.1089/dia.2014.0192.

**[Visentin2018]** Visentin R, Campos-Náñez E, Schiavon M, et al. The UVA/Padova type 1 diabetes simulator goes from
single meal to single day. J Diabetes Sci Technol 2018;12(2):273–281. doi:10.1177/1932296818757747.

**[Wilinska2010]** Wilinska ME, Chassin LJ, Acerini CL, Allen JM, Dunger DB, Hovorka R. Simulation environment to
evaluate closed-loop insulin delivery systems in type 1 diabetes. J Diabetes Sci Technol 2010;4(1):132–144.
doi:10.1177/193229681000400117. PMC2825634.

**[Yardley2013]** Yardley JE, Kenny GP, Perkins BA, et al. Resistance versus aerobic exercise: acute effects on
glycemia in type 1 diabetes. Diabetes Care 2013;36(3):537–42. doi:10.2337/dc12-0963.

Open-source code read:

- simglucose: https://github.com/jxx123/simglucose (MIT). Files `simglucose/patient/t1dpatient.py`,
  `simglucose/params/vpatient_params.csv`, `sensor_params.csv`, `pump_params.csv`, `simglucose/sensor/noise_gen.py`.
- py-mgipsim: https://github.com/illinoistech-itm/py-mgipsim (GPL-3.0). Patient JSON files and model sources.
- LoopKit: https://github.com/LoopKit/LoopKit (MIT). `ExponentialInsulinModel`, `CarbMath`. LoopDocs prediction
  page: https://loopkit.github.io/loopdocs/operation/algorithm/prediction/
- oref0: https://github.com/openaps/oref0 (MIT). `lib/iob/calculate.js`, `lib/determine-basal/determine-basal.js`.
- GlucoDyn: https://github.com/Perceptus/GlucoDyn (MIT header). `js/glucodyn/algorithms.js`.
