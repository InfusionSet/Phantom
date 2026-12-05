# 6. Connect

Connect shows Phantom's links to Nightscout and AndroidAPS, and whether they are working. The
pills at the top of [Watch](watch.md#the-health-row) lead here.

## Nightscout

<img src="./img/connect.png" width="300" align="right" alt="The Nightscout card: status, what was sent and read, the token's permissions">

The first line says how the link stands:

- **Connected to Nightscout** and its version: all is well.
- **Problem:** and what went wrong, when the last try failed. Phantom keeps trying by itself.
- **Not checked yet**, just after a start.
- **Not set up**: no `NIGHTSCOUT_URL` and `NIGHTSCOUT_TOKEN` on the container. Phantom runs on its
  own and no loop can see the patient.

Under it:

| Row | What it says |
| --- | --- |
| **Address** | The Nightscout site Phantom uses. |
| **Readings sent** | When the last reading went up, and how many are waiting if Nightscout could not be reached. Waiting readings go up later with their true times. |
| **Loop read** | When Phantom last read what the loop did, and how many of the loop's records and reports from the last 24 hours it holds. |
| **Profile** | The loop's profile, when one was read. Without one, the patient's own basal stands in for the schedule. |
| **The token may** | What the token was found to be allowed to do: send glucose readings, announce carbs to the loop, read what the loop did, read the profile. A ✗ means a permission is missing; see [Install](install.md#the-nightscout-token). |
| **Last problem** | The last error, if the link has recovered since. |

**Check now** asks Nightscout again at once, instead of waiting.

**What Phantom sends and reads** (fold-out):

- **Send readings to Nightscout**. Off: the patient carries on, but the loop gets no new glucose.
- **Read what the loop did**. Off: Phantom does not see the loop's insulin, and the patient gets
  only its own basal.
- **Sensor name on readings**: the device name each reading carries (default *Dexcom G6*).
  AndroidAPS judges a sensor by this name: it trusts a Dexcom's readings to be smooth enough for
  "SMB always", and treats an unknown name (*Phantom*, say) more cautiously. Both are worth
  testing.

<br clear="right">

## Glucose history

<img src="./img/connect-history.png" width="300" align="right" alt="The glucose history block">

Inside the Nightscout card. It says how far back the real readings go and what Phantom has filled
in, and holds **Fill in history…** and **Remove generated readings** for when the offer on Watch
was put away with **Not now**. See
[First start › A fresh Nightscout has no past](first-start.md#a-fresh-nightscout-has-no-past).

<br clear="right">

## AndroidAPS

<p>
<img src="./img/connect-aaps.png" width="260" alt="The AndroidAPS card: pairing">
<img src="./img/connect-arming.png" width="260" alt="Insulin delivery commands: arming">
</p>

- The first line says whether Phantom is paired with AndroidAPS, as which role and since when.
  *Waiting for AndroidAPS to answer* means the pairing is not finished yet.
- **Not paired**: the steps and the **PIN from AndroidAPS** box. See
  [AndroidAPS › Pairing by PIN](androidaps.md#pairing-by-pin).
- **Paired**: **Test the link** sends AndroidAPS a ping and shows its answer. **Unpair** makes
  Phantom forget the pairing (it asks first); remove the client on the phone too.
- **Insulin delivery commands** is the gate on commands that make AndroidAPS deliver insulin:
  *Off* without a password, *Off until paired*, *Not armed* with an **Arm for 30 minutes** button,
  or *Armed until …* with **Disarm now**. See [Safety gates](safety.md).
- **Last command**: the last command Phantom sent and AndroidAPS's answer.
- **Protocol checked against**: the AndroidAPS version Phantom's client control was written
  against.

## This Phantom

<img src="./img/connect-about.png" width="300" align="right" alt="This Phantom: version, time zone, password">

- **Phantom**: its version and the patient model's version.
- **Patient's time zone**: from `TZ`.
- **Password**: *set*, or *none*, with a reminder that anyone who can reach the page can use it.
- **Log out**, when there is a password.

<br clear="right">

Next: [AndroidAPS](androidaps.md).
