# Words used

Plain meanings of the terms in this guide and on Phantom's page.

**AndroidAPS (AAPS)**: an open-source app that runs a closed loop on an Android phone. It reads a
CGM, works out insulin and drives an insulin pump. Phantom tests it.

**Announced / told**: the loop was told about something, for example a meal entered as carbs.
**Unannounced / secret**: it was not, and has to notice from glucose alone.

**Basal**: the background insulin a pump gives all the time, in units per hour (U/h), to hold
glucose steady without food. A **profile** has a basal rate for each hour of the day.

**Blood glucose (BG)**: the sugar in the blood, here in mg/dL. Phantom shows the **real blood
glucose**, which the loop never sees.

**Bolus**: a one-off dose of insulin, for a meal or to bring a high down. A **micro-bolus (SMB,
super micro bolus)** is a small automatic bolus the loop gives by itself.

**Bolus wizard**: AndroidAPS's calculator that works out a bolus from carbs, glucose and what is on
board.

**Carb ratio (CR, I:C)**: how many grams of carbohydrate 1 unit of insulin covers. 10 g per U means
a 40 g meal needs 4 U.

**Carbs**: carbohydrate, in grams: the part of food that becomes glucose.

**CGM (continuous glucose monitor)**: the sensor worn on the body that reads glucose every few
minutes. Phantom's sensor reads every 5 minutes.

**Chaos**: Phantom's setting for how often things happen by themselves that nobody tells the loop,
and how hard they hit.

**Client control**: AndroidAPS's way for another app (its own AAPSClient, or Phantom) to send it
signed commands after pairing by PIN. **Allow client control** is the AndroidAPS switch that turns
it on.

**Closed loop / open loop**: closed, the loop doses by itself; open, it only suggests and a person
confirms.

**COB (carbs on board)**: the carbs the loop believes are still being absorbed. Phantom sets it
against the carbs really still in the gut.

**Dawn rise (dawn phenomenon)**: the rise in insulin resistance before waking, from the body's
morning hormones. Glucose rises between about 03:00 and 08:00.

**Device status**: the report the loop uploads to Nightscout after each run: its IOB, COB, forecast,
what it set and why.

**Disturbance**: anything that pushes the patient off its settings for a while: stress, illness,
exercise, a weak site, a sensor fault.

**Drift (resistance drift)**: Phantom's setting for how far insulin resistance moves through the
day and from day to day.

**Entries**: Nightscout's name for glucose readings.

**Infusion set / site**: the thin tube (cannula) under the skin that a pump delivers through, and
the place it sits. A **site change** puts in a new one.

**Insulin resistance / sensitivity**: how well insulin works. Resistant: the same dose lowers
glucose less. Sensitive: more.

**Interstitial glucose**: the glucose in the fluid under the skin, which is what a CGM measures. It
trails the blood by a few minutes.

**IOB (insulin on board)**: the insulin given that has not finished working yet. AndroidAPS counts
it without the profile's basal; Phantom's "under the skin" figure counts all of it.

**ISF (insulin sensitivity factor, correction factor)**: how far 1 unit of insulin lowers glucose,
in mg/dL per unit. 50 means 1 U lowers glucose by about 50 mg/dL.

**Liver output (EGP)**: the glucose the liver releases into the blood all day. Stress hormones raise
it; alcohol lowers it.

**Loop**: an automated insulin delivery system (AndroidAPS, Loop, Trio) that reads the CGM and
adjusts insulin by itself.

**Loop mode**: how AndroidAPS runs: closed loop, open loop, low-glucose suspend (only cuts insulin
when low), suspended (makes no changes), or pump disconnected.

**mg/dL**: milligrams per decilitre, the glucose unit Phantom uses. Divide by 18 for mmol/L.

**Nightscout**: an open-source web app that stores CGM readings and a loop's records. Phantom and
the loop both talk to it.

**Profile**: the settings a loop doses by: basal rates, ISF, carb ratio, target, insulin type.

**Profile switch**: changing to another profile, or scaling the one in use by a per cent, for a
while.

**Range (in range)**: 70 to 180 mg/dL, the usual target range. Below 70 is low, below 54 very low,
above 180 high, above 250 very high.

**Seed**: the number all of Phantom's randomness comes from. The same seed and the same actions give
the same run.

**Temp basal**: a different basal rate for a set time. Loops work mostly by setting temp basals.

**Temp target**: a glucose the loop aims for, for a while, instead of its usual target. Higher
before exercise, lower before a meal.

**Test mode**: Phantom with all randomness off. Only what you do changes the patient.

**Treatments**: Nightscout's name for insulin, carbs, temp basals, temp targets and other records.

**U (unit)**: the measure of insulin.

**Virtual pump**: AndroidAPS's pretend pump, for testing without hardware. Use it with Phantom.
