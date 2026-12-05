# 8. Safety gates

Phantom is a test tool, and its patient is not a person. A few gates keep it that way, and keep it
from doing something big by accident.

## The password

`PHANTOM_PASSWORD` locks the page and the API.

- **Without it**, anyone who can reach Phantom's port can use the page and every API call. Phantom
  then also refuses the two things that write the most, or reach furthest:
  - filling in a fresh Nightscout's history (thousands of entries);
  - asking AndroidAPS to deliver insulin (bolus, bolus wizard, temp basal).
- **With it**, the page asks for it once per browser (a login that lasts 30 days), and scripts send
  it as a bearer token. A few calls stay open: `/api/health`, and the login and logout routes.

[Connect › This Phantom](connect.md#this-phantom) says whether a password is set.

## Arming insulin delivery

<img src="./img/connect-arming.png" width="300" align="right" alt="Insulin delivery commands: not armed, with the Arm button">

Even with a password and a pairing, Phantom will not ask AndroidAPS to deliver insulin until
delivery is **armed**, and only for a while:

1. Under **Connect › AndroidAPS › Insulin delivery commands**, press **Arm for 30 minutes**.
2. The card says **Armed until …** and the time. Bolus, bolus wizard and temp basal commands can
   now be sent.
3. At that time it disarms by itself. **Disarm now** ends it sooner.

Scripts can arm for up to 240 minutes (`POST /api/aaps/control/arm?minutes=…`).

The card says why delivery is off when it is: no password, or not paired.

<br clear="right">

## Questions before big steps

- **Deliver insulin?** Before a bolus, a wizard bolus or setting a temp basal, Phantom asks, and
  says what AndroidAPS will do. *Cancel* sends nothing and keeps the form open.
- **Preview only** is the default on the bolus and wizard forms: AndroidAPS says what it would do,
  and nothing is delivered.
- **Start the patient over?** Before a new patient, a new insulin, a new seed, or **Start the
  patient over** itself ([Tune](tune.md)).
- **Remove the generated history?** Before taking filled-in readings out of Nightscout.
- **Forget the pairing?** Before **Unpair**.

## What Phantom never does

- It never sends a bolus as a plain Nightscout record expecting it to be delivered: records are
  messages, and AndroidAPS does not deliver insulin from them.
- While its insulin comes from the loop ([Tune](tune.md#insulin-and-sensor)), it gives the patient
  only what the loop recorded as delivered, plus any **Secret injection** you start under
  [Act](act.md#insulin-and-the-infusion-site).

Keep Phantom's Nightscout site for the bench. It holds made-up glucose, and a loop dosing a real
person must never read it.

Next: [Troubleshooting](troubleshooting.md).
