# Physiological variability for a simulated T1D patient (bench-testing AID software only): literature numbers

Verification method: abstracts retrieved via Europe PMC API (text of abstract read directly) = "V (abstract)".
Numbers from a search-engine summary only, or from memory, are tagged "secondary" or "UNVERIFIED".
PubMed/PMC full text was blocked (cookie/reCAPTCHA walls), so table-level numbers in full texts were not read unless stated.

## A. Within-person variability sources

### A1. Insulin absorption / action variability
- Heinemann 2002 [1] (V abstract): review. Under controlled conditions s.c. regular insulin gives an intra-individual CV of 15-25 % of PD summary measures (in HEALTHY subjects); inter-individual about 10 % higher than intra. Intermediate/long-acting >50 % (NPH 12-45 % in one clamp study). Rapid and long-acting analogues "appear to have similar variability". The review states there are no appropriate studies of s.c. variability in people with diabetes. Not CSII-specific; CSII vs injection comparison NOT in the abstract (UNVERIFIED).
- Heise 2004 [2] (V abstract), T1D, 54 subjects, 4 repeat clamp days, 0.4 U/kg basal insulin: within-subject CV of GIR-AUC(0-24h) = detemir 27 %, glargine 48 %, NPH 68 %; GIRmax 23/36/46 %; PK Cmax CV 18/34/24 %; INS-AUC 14/33/28 % (detemir/glargine/NPH). Useful as the upper end for long-acting depots; rapid analogue via pump is shorter and should sit lower (about 15-30 %, see Heinemann and Famulla NAT).
- Swan 2009 [3] (V abstract + PMC table read via fetch tool summary), 17 adolescents on pumps, 0.2 U/kg aspart or lispro bolus, euglycaemic clamp at 12 h (day 1) vs 84 h (day 4) after set insertion, mean +/- SE:
  AUC-GIR 948+/-98 vs 847+/-82 mg/kg (NS); GIRmax 6.8 vs 7.5 mg/kg/min (NS); TmaxGIR 97+/-7 vs 79+/-5 min (p=0.03); time to end of GIR 254 vs 211 min (p=0.004); Ti50 51 vs 38 min; Td50 195 vs 153 min. Conclusion: earlier peak and shorter duration as site ages, total effect unchanged. CVs not reported. So: about -18 % on tmax, -17 % on duration from day 1 to day 4; total insulin action about unchanged (about -11 %, NS).
- Clausen 2009 (infusion-set age, Diabetes Technol Ther?): NOT FOUND in Europe PMC; no reference. UNVERIFIED.
- Famulla 2016 [4] (V abstract), 13 T1D, 0.15 U/kg lispro, lipohypertrophy (LHT) vs normal adipose tissue (NAT): AUC-INS0-4h 131 vs 165 h*mU/L (-20 %), Cmax 61 vs 79 mU/L, AUC-GIR0-4h 625 vs 775 mg/kg (-19 %). Intra-subject CV: AUC-INS 52 % (LHT) vs 11 % (NAT); Cmax 55 vs 15 %; AUC-GIR 57 vs 23 %. Postprandial BG >= 26 % higher with LHT. Directly gives the healthy-site per-injection CV for lispro in T1D: PK 11-15 %, PD (GIR AUC) 23 %. This is the best single T1D rapid-analogue within-subject number I verified. (Injection, not CSII.)
- Infusion-set failure rates: NOT researched successfully; UNVERIFIED (no number to give).

### A2. Meal response variability
- Vega-Lopez 2007 [5] (V abstract), 23 healthy adults, white bread vs glucose, repeated: intra-individual CV of GI = 42.8 %, inter-individual CV = 17.8 % (ANOVA); raw CV of GI per set 28-94 %.
- Matthan 2016 [6] (V abstract), 63 healthy adults, white bread GI 62+/-15: mean intra-individual CV 20 %, inter-individual 25 %.
  Note: both are healthy-subject incremental-AUC reproducibility (glucose response to the same food, includes insulin response); in T1D with a fixed bolus the carbohydrate-absorption share is expected to be of similar order (UNVERIFIED for T1D).
- Gastric emptying: Desai (Neurogastroenterol Motil) per search summary: intra-individual CV of scintigraphic half-emptying time about 20 % (rapid emptiers 28 %, normal 18 %) in symptomatic patients incl. diabetics (secondary; paper not opened, no DOI verified). A 13C-octanoate breath test: intra-subject CV 24 %, inter 42 % (secondary, Z Gastroenterol 1995, not opened). Treat "gastric emptying t1/2 CV about 20-25 %" as moderate confidence, citation UNVERIFIED.
- Carb-counting error (separate human source):
  - Brazeau 2013 [7] (V abstract): 50 adults with T1D, 448 meals: mean absolute error 15.4+/-7.8 g = 20.9+/-9.7 % of meal CHO (72.4+/-34.7 g); 63 % of meals underestimated; larger errors predicted more glucose variability.
  - Smart 2009 (note: year is 2009, not 2010) [8] (V abstract): children/adolescents, same bolus for 50/60/70 g meals: no significant BG difference in 2.5 h; the 70 g meal gave a max +1.9 mmol/L (34 mg/dL) difference at 3 h. So +/-10 g (about +/-17 %) error is tolerated.
- Intra-individual SDE meal-absorption tracking: Duun-Henriksen 2013 [9] (V abstract), 4 T1D patients, tracked "time to peak of meal response" varies by meal type; no magnitude in abstract.
- Ruan 2017 [10] (V abstract), 8 adults, 12 weeks home closed loop, hierarchical Bayesian: day-to-day variability of model parameters 38-79 % for insulin sensitivity and 27-48 % for time-to-peak insulin action. (This is a different paper from Ruan 2016 already in hand; it is much larger than Visentin's 0.2 SD, so day-to-day SD of 0.2 looks small, though the model absorbs unmodelled disturbances and meal-estimation error into the parameters, which inflates it.) Carbohydrate bioavailability was also estimated per day; its variability value is not in the abstract (UNVERIFIED).

### A3. Menstrual cycle, illness, stress
- Levy 2022 [11] (V abstract): 16 women on closed loop, >= 3 cycles; insulin delivery and CGM metrics "remained consistent during cycle phases"; intraparticipant variability did not change. Healio news summary (secondary): median basal 0.28 U/kg in every phase, bolus 0.31 (luteal) vs 0.29 U/kg, about +7 % bolus, about +3-4 % total, not tested. So in a closed-loop cohort the cycle effect is small and not significant. A separate qualitative study (Mewes 2023 [12], V abstract) records perceived changes but gives no numbers.
- Brown 2015 menstrual paper: NOT FOUND; UNVERIFIED.
- Larger luteal-phase insulin increases (+10-20 %) are commonly quoted for open-loop cohorts; I could not verify a source: UNVERIFIED.
- Acute illness/fever and psychological stress: no magnitudes verified. UNVERIFIED (not searched beyond the first pass because time-boxed).

### A4. Stochastic virtual patients
- Haidar 2013 [13] (V abstract): Bayesian "stochastic e-cloning" of a nonlinear time-varying glucose regulation model on 12 young T1D subjects, MCMC for joint time-invariant and time-varying parameters. The abstract gives no amplitude/period of the time-varying terms; full text unread. UNVERIFIED what varies and by how much. (Time-varying parts in the Hovorka model are, as I remember, insulin sensitivity components/ EGP with a sinusoid-type or random-walk variation, but unverified.)
- Duun-Henriksen 2013 [9]: SDE grey-box model; abstract reports significant improvement and parameter tracking only. Diffusion magnitudes not verified (the DTU Boiroux/Jorgensen work could not be located in Europe PMC; UNVERIFIED).
- Ruan 2017 [10]: see A2; the most quantitative day-to-day variability of parameters in the literature I verified.

### A5. Light activity
- Manohar 2012 [14] (V abstract): 12 T1D + 12 healthy, 3x BMR activity (walking) vs inactivity after meals; incremental glucose AUC over 270 min in T1D 7.5 vs 18.4 mmol/L (per the abstract's units, "mmol/L/270 min") = about -59 % for walking; healthy 4.5 vs 9.6 mmol/L (-53 %). Duration/intensity: mild walking, accelerometer-verified, after meals.

## B. What real CGM traces look like

### B1. Glucose CV and TIR
- Consensus: CV <= 36 % (Battelino 2019 [15], Danne 2017 [16]). Verified via search summary that the 36 % target appears in the 2019 consensus (secondary; abstracts do not contain the figure). Other consensus targets from memory, UNVERIFIED in this session: TIR 70-180 > 70 %, TBR <70 < 4 %, <54 < 1 %, TAR > 180 < 25 %.
- Brown 2019 iDCL [17] (V abstract): 168 pts, 6 months: TIR 70-180 closed loop 61+/-17 % (baseline) to 71+/-12 %; control 59+/-14 % flat; difference 11 points (95 % CI 9-14); time <70 lowered by 0.88 points. Mean glucose and CV numbers: not in abstract, UNVERIFIED.
- Tauschmann 2018 CamAPS [18] (V abstract): 86 pts, 12 weeks: TIR 3.9-10 mmol/L closed loop 65 % (SD 8) vs control 54 % (SD 9); HbA1c 7.4 % vs 7.7 %. Mean glucose and CV: not in the part of the abstract read, UNVERIFIED.
- Beck 2017 DIAMOND [19] (V abstract): MDI adults, median time <70 mg/dL 43 min/d (CGM) vs 80 min/d (control) at 24 weeks = about 3 % and 5.6 % of day. Mean SD/CV not in abstract.
- Foster 2019 T1D Exchange [20] (V abstract): HbA1c, no CGM metrics. UNVERIFIED mean glucose / SD / CV for registry.
- Typical open-loop T1D glucose CV: about 36-40 %, mean SD about 60-70 mg/dL: from memory, UNVERIFIED. Closed-loop typical CV 30-35 %: UNVERIFIED.
- Between-day glucose CV of about 17-19 % in a small crossover table (search hit, unidentified authors; secondary, UNVERIFIED).

### B2. Overnight / fasting spread and the +/-30 mg/dL rule
- Ruan 2016 (in hand): overnight insulin requirement CV 31 %.
- Hovorka 2010 Lancet [21] (V abstract): overnight closed loop in 5-18 year-olds, plasma glucose 3.91-8.0 mmol/L time 52 % vs 39 % (APCam01), pooled 60 % vs 40 %; time <= 3.9 mmol/L 2.1 % vs 4.1 %. That is children, nurse-adjusted. Adult overnight SD/CV values (Nimri 2014 etc.): UNVERIFIED.
- Heise 2004 [2]: gives GIR CV (insulin effect), not morning glucose SD; fasting-glucose SD from degludec/glargine trials: not found. UNVERIFIED.
- Basal-test rule: "basal rates hold glucose within 30 mg/dL (1.7 mmol/L) of the starting value, starting at 100-150 mg/dL, stop below 70" - a Walsh/Diabetes Services handout (diabetesnet.com "11.5 Test Your Basal Rates" [22]; the attribution to Pumping Insulin is likely but not confirmed on the page). DiaTribe repeats it. Kaiser guideline allows 30-40. No peer-reviewed or ADA source found. So the rule is a clinical-practice convention.

### B3. Rate of change
- Dunn 2004 [23] (V abstract): 124 adults with T1D/T2D on insulin; rate of change mean+/-SD: before lunch -0.36+/-0.95 and after lunch +0.36+/-0.99 mg/dL/min (finger sticks); GlucoWatch -0.31+/-1.23 and +0.43+/-1.26. |ROC| > 2 mg/dL/min about 10 % of the time around meals; changes more gradual at night.
- Christensen 2024 [24] (V abstract): 159 adults with T1D, 90 days of FreeStyle Libre 1 data, 1.27 million rates: rate-of-change distribution t-location-scale (heavy-tailed) with SD 0.91 mmol/L per 15 min = 1.1 mg/dL/min (about); the abstract says 1.1 mg/dL/15 min, a typo for per minute, check: 0.91 mmol/L/15 min = 16.4 mg/dL/15 min = 1.09 mg/dL/min. Time with |ROC| > 1.8 mg/dL/min: median 6.9 % (IQR 4.5-9.5), rises 3.9 %, falls 2.8 %. Libre 1 is smoother than Dexcom (lag) so true ROC tails may be heavier.
- Pleus 2015 [25] (V abstract): ROC categories matter for MARD (Dexcom G4: 12.6/11.3 % at |ROC| < 1, 24.9/29.6 % at < -3 / >= +3 mg/dL/min). Not a distribution.
- Fractions of time at 1-2, 2-3, >3 mg/dL/min: not found; UNVERIFIED (except > 1.8 above and about 10 % > 2 from Dunn).

### B4. Non-diabetic reference
- Shah 2019 [26] (V abstract): 153 healthy participants age 7-80, Dexcom G6: mean 98-99 mg/dL (104 over 60), median TIR 70-140 = 96 % (IQR 93-98), mean within-individual CV 17+/-3 %, time > 140 median 2.1 % (30 min/day).

## C. Proposed "realistic" settings for an adult with T1D (my synthesis, not published values unless cited)

| Source | Proposed magnitude | Basis | Confidence |
|---|---|---|---|
| Day-to-day insulin sensitivity factor (multiplicative, one draw per day) | SD 0.2 (Visentin, in hand) as the floor; 0.3-0.4 as stress setting | Ruan 2017 [10] reports 38-79 % across subjects but includes unmodelled disturbances; overnight insulin-requirement CV 31 %, total daily 17 % (Ruan 2016) | Medium for 0.2-0.3, low above |
| Overnight vs daytime split | overnight factor SD about 0.3, daytime about 0.2 | Ruan 2016 CVs 31/22 % | Medium |
| Sensitivity drift within a day (hours scale) | OU or sinusoid, SD about 5-10 %, tau about 2-4 h on top of the daily factor; Wilinska 5 % sinusoid 3 h (in hand) | Wilinska (in hand); no direct source for tau | Low |
| Liver glucose output / unannounced disturbance drift | OU on EGP, SD about 5-10 % of EGP; correlation time about 1-3 h | No published verified diffusion values (Duun-Henriksen/Boiroux not retrievable); chosen to reproduce overnight CV in B2 | Low |
| Dawn effect | in hand (Perriello, Porcellati) | - | - |
| Per-meal absorption time (t_max) | CV about 20-25 % | Gastric emptying intra-individual CV about 20 % (secondary), Ruan 2017 time-to-peak insulin action CV 27-48 %, SDE meal-type variation | Medium-low |
| Per-meal carbohydrate bioavailability / effective glucose response | CV about 20 %, | Matthan 2016 intra CV 20 %; Vega-Lopez 42.8 % (small n, healthy, incremental AUC) | Medium |
| Carb counting error (human, separate from physiology) | mean abs error about 20 % of meal CHO (about 15 g), biased about 60 % toward underestimate | Brazeau 2013 | High |
| Per-bolus absorption (PD effect) | CV about 20-25 % per bolus (PK about 10-15 %) | Famulla 2016 NAT: PK 11-15 %, GIR AUC 23 %; Heinemann 15-25 % | Medium-high |
| Bioavailability between occasions | +/-20 % (Wilinska, in hand) | in hand | - |
| Infusion-set age | day 1 to day 4: tmax -18 %, duration -17 %, total effect -11 % (NS) | Swan 2009 | Medium (adolescents, boluses; basal impact unverified) |
| Set failure / lipohypertrophy | lipohypertrophy site: absorption -20 %, CV about 2.5x (PD CV 57 %); failure rate not verified | Famulla 2016 | Medium for LHT; none for failure rate |
| Menstrual cycle | optional multiplier 1.0-1.15 over 7-10 days; closed-loop data show effect not significant (+3-7 %) | Levy 2022, rest UNVERIFIED | Low |
| Light activity | post-meal walk lowers incremental AUC by about 55-60 % | Manohar 2012 | Medium |

Validation targets for the simulated CGM trace (verified items only): healthy contrast CV 17 %, mean 98 mg/dL; T1D CV <= 36 % target; TIR on closed loop about 65-71 % (SD 8-12 across people) and on sensor-augmented pump about 54-59 %; time <70 about 3-6 %/day on MDI+CGM; ROC SD about 1.1 mg/dL/min, |ROC| > 1.8 mg/dL/min about 7 % (median) of time and >2 mg/dL/min about 10 % around meals; basal test acceptance +/-30 mg/dL (convention, no peer-reviewed source).

## References (all DOIs/PMIDs returned by the Europe PMC record, not typed from memory)
1. Heinemann L. Variability of insulin absorption and insulin action. Diabetes Technol Ther 2002;4(5):673-682. DOI 10.1089/152091502320798312. PMID 12450450.
2. Heise T, Nosek L, Ronn BB, et al. Lower within-subject variability of insulin detemir in comparison to NPH insulin and insulin glargine in people with type 1 diabetes. Diabetes 2004;53(6):1614-1620. DOI 10.2337/diabetes.53.6.1614. PMID 15161770.
3. Swan KL, Dziura JD, Steil GM, et al. Effect of age of infusion site and type of rapid-acting analog on pharmacodynamic parameters of insulin boluses in youth with type 1 diabetes receiving insulin pump therapy. Diabetes Care 2009;32(2):240-244. PMID 19017777. PMC2628686 (DOI not retrieved).
4. Famulla S, Hovelmann U, Fischer A, et al. Insulin injection into lipohypertrophic tissue: blunted and more variable insulin absorption and action and impaired postprandial glucose control. Diabetes Care 2016;39(9):1486-1492. DOI 10.2337/dc16-0610. PMID 27411698.
5. Vega-Lopez S, Ausman LM, Griffith JL, Lichtenstein AH. Interindividual variability and intra-individual reproducibility of glycemic index values for commercial white bread. Diabetes Care 2007;30(6):1412-1417. DOI 10.2337/dc06-1598. PMID 17384339.
6. Matthan NR, Ausman LM, Meng H, Tighiouart H, Lichtenstein AH. Estimating the reliability of glycemic index values and potential sources of methodological and biological variability. Am J Clin Nutr 2016;104(4):1004-1013. DOI 10.3945/ajcn.116.137208. PMID 27604773.
7. Brazeau AS, Mircescu H, Desjardins K, et al. Carbohydrate counting accuracy and blood glucose variability in adults with type 1 diabetes. Diabetes Res Clin Pract 2013;99(1):19-23. DOI 10.1016/j.diabres.2012.10.024. PMID 23146371.
8. Smart CE, Ross K, Edge JA, et al. Children and adolescents on intensive insulin therapy maintain postprandial glycaemic control without precise carbohydrate counting. Diabet Med 2009;26(3):279-285. DOI 10.1111/j.1464-5491.2009.02669.x. PMID 19317823.
9. Duun-Henriksen AK, Schmidt S, Roge RM, Moller JB, Norgaard K, et al. Model identification using stochastic differential equation grey-box models in diabetes. J Diabetes Sci Technol 2013;7(2):431-440. DOI 10.1177/193229681300700220. PMID 23567002.
10. Ruan Y, Wilinska ME, Thabit H, Hovorka R. Modeling day-to-day variability of glucose-insulin regulation over 12-week home use of closed-loop insulin delivery. IEEE Trans Biomed Eng 2017. DOI 10.1109/TBME.2016.2590498. PMID 28113240.
11. Levy CJ, O'Malley G, Raghinaru D, et al. Insulin delivery and glucose variability throughout the menstrual cycle on closed loop control for women with type 1 diabetes. Diabetes Technol Ther 2022;24(5):357-361. DOI 10.1089/dia.2021.0431. PMID 35099294. (Healio summary of its medians: https://cm.healio.com/news/endocrinology/20220223/no-changes-in-glucose-insulin-delivery-during-menstrual-cycle-with-artificial-pancreas)
12. Mewes D, Waldchen M, Knoll C, Raile K, Braune K. Variability of glycemic outcomes and insulin requirements throughout the menstrual cycle: a qualitative study ... open-source AID. J Diabetes Sci Technol 2023. DOI 10.1177/19322968221080199. PMID 35254146.
13. Haidar A, Wilinska ME, Graveston JA, Hovorka R. Stochastic virtual population of subjects with type 1 diabetes for the assessment of closed-loop glucose controllers. IEEE Trans Biomed Eng 2013;60(12):3524-3533. DOI 10.1109/TBME.2013.2272736. PMID 23864149.
14. Manohar C, Levine JA, Nandy DK, et al. The effect of walking on postprandial glycemic excursion in patients with type 1 diabetes and healthy people. Diabetes Care 2012. DOI 10.2337/dc11-2381. PMID 22875231.
15. Battelino T, Danne T, Bergenstal RM, et al. Clinical targets for continuous glucose monitoring data interpretation: recommendations from the International Consensus on Time in Range. Diabetes Care 2019. DOI 10.2337/dci19-0028. PMID 31177185.
16. Danne T, Nimri R, Battelino T, et al. International consensus on use of continuous glucose monitoring. Diabetes Care 2017. DOI 10.2337/dc17-1600. PMID 29162583.
17. Brown SA, Kovatchev BP, Raghinaru D, et al. Six-month randomized, multicenter trial of closed-loop control in type 1 diabetes. N Engl J Med 2019. DOI 10.1056/NEJMoa1907863. PMID 31618560.
18. Tauschmann M, Thabit H, Bally L, et al. Closed-loop insulin delivery in suboptimally controlled type 1 diabetes: a multicentre, 12-week randomised trial. Lancet 2018. DOI 10.1016/S0140-6736(18)31947-0. PMID 30292578.
19. Beck RW, Riddlesworth T, Ruedy K, et al. Effect of continuous glucose monitoring on glycemic control in adults with type 1 diabetes using insulin injections: the DIAMOND randomized clinical trial. JAMA 2017. DOI 10.1001/jama.2016.19975. PMID 28118453.
20. Foster NC, Beck RW, Miller KM, et al. State of type 1 diabetes management and outcomes from the T1D Exchange in 2016-2018. Diabetes Technol Ther 2019. DOI 10.1089/dia.2018.0384. PMID 30657336.
21. Hovorka R, Allen JM, Elleri D, et al. Manual closed-loop insulin delivery in children and adolescents with type 1 diabetes: a phase 2 randomised crossover trial. Lancet 2010. DOI 10.1016/S0140-6736(09)61998-X. PMID 20138357.
22. Diabetes Services Inc. "11.5 Test Your Basal Rates" handout (c) 2012. https://www.diabetesnet.com/pdfs/pi5/11_5-Test_Your_Basal_Rates.pdf (also https://diatribe.org/basaltesting).
23. Dunn TC, Eastman RC, Tamada JA. Rates of glucose change measured by blood glucose meter and the GlucoWatch Biographer during day, night, and around mealtimes. Diabetes Care 2004;27(9):2161-2165. DOI 10.2337/diacare.27.9.2161. PMID 15333478.
24. Christensen M, Norgaard LJ, Bohl M, Bibby BM, Hansen KW. Time with rapid change of glucose. J Diabetes Sci Technol 2024. DOI 10.1177/19322968241255127. PMID 38825989.
25. Pleus S, Schoemaker M, Morgenstern K, Schmelzeisen-Redeker G, et al. Rate-of-change dependence of the performance of two CGM systems during induced glucose swings. J Diabetes Sci Technol 2015. DOI 10.1177/1932296815578716. PMID 25852074.
26. Shah VN, DuBose SN, Li Z, et al. Continuous glucose monitoring profiles in healthy nondiabetic participants: a multicenter prospective study. J Clin Endocrinol Metab 2019;104(10):4356-4364. DOI 10.1210/jc.2018-02763. PMID 31127824.

## Not verified / not found (summary)
Clausen 2009; infusion-set failure rates; Brown 2015 menstrual; luteal-phase magnitude in open-loop; illness/fever and stress magnitudes; Haidar 2013 time-varying amplitudes/periods (full text unreadable); Boiroux/Jorgensen SDE diffusion magnitudes; Kovatchev 2005; mean glucose/SD/CV in iDCL, CamAPS, T1D Exchange, DIAMOND; consensus TIR/TBR/TAR numeric targets (recalled only); Nimri 2014 and adult overnight SD; fasting-glucose night-to-night SD; ROC fractions at 1-2, 2-3, >3 mg/dL/min; gastric emptying CV citation (secondary only); CSII vs injection CV in Heinemann.
