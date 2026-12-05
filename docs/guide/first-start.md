# 2. First start

## Logging in

<img src="./img/login.png" width="260" align="right" alt="The password box">

With `PHANTOM_PASSWORD` set, the page asks for it first. Type it and press **Log in**. The browser
then stays logged in for 30 days. **Log out** is at the bottom of [Connect](connect.md#this-phantom).

Scripts use the same password another way: as a bearer token on every request (see
[the API](../api.md)).

<br clear="right">

## Starting the patient

A new Phantom has a patient but has not started it: the top of the page says **Not started** and
the button next to it says **Start**. Press it.

- The patient starts at a steady glucose, on the basal its settings call for.
- The sensor makes its first reading within 5 minutes, at the next 5-minute mark on the clock
  (10:05, 10:10, …), and sends it to Nightscout.
- From then on it runs in real time, all the time, whether or not the page is open.

The same button then reads **Pause**. While paused, the sensor makes no readings and the loop
gets nothing. **Resume** catches the body up to the present: the time in between is worked out
in one go, so the patient has carried on while you were away. After more than a week stopped, it
starts over at a steady glucose instead.

Before you start, look at [Tune](tune.md) and pick **who** the patient is. Changing the patient
later starts it over.

## A fresh Nightscout has no past

A new Nightscout site has no glucose history, so its reports are empty and AndroidAPS has nothing
to learn from (its sensitivity detection, autosens, looks back up to a day). When the Nightscout
has less than a week of readings, Phantom offers to fill in the weeks before with made-up ones.

<p>
<img src="./img/seed-offer.png" width="260" alt="The offer to fill in history, at the top of Watch">
<img src="./img/seed-ask.png" width="260" alt="Asking how far back to fill in">
</p>

- The offer sits at the top of **Watch**. **Not now** hides it; it stays available under
  [Connect › Glucose history](connect.md#glucose-history).
- **Fill in…** asks how far back: 1 to 28 days. Phantom sends about 288 readings a day (one every
  5 minutes), a day at a time, two seconds apart, so 4 weeks takes about a minute.
- The readings come from this patient's own body, living on a pump **without** a loop: meals and
  boluses, the body's ups and downs, and the sensor's noise. Glucose only: no insulin or carb
  records are written.
- If Phantom restarts part way, it carries on where it stopped. If Nightscout refuses a batch, it
  waits and tries again, longer each time, and stops with a message after 8 failures in a row.
- Every reading is marked as made up (`device: "Phantom seed"`, `simulated: true`) and ends just
  before the first real reading, so it never overlaps the live patient.
- It needs `PHANTOM_PASSWORD` set. Without one the offer says so and has no **Fill in** button.

<p>
<img src="./img/seed-progress.png" width="260" alt="Filling in: a progress bar">
<img src="./img/seed-done.png" width="260" alt="The glucose history after filling in">
</p>

While it runs, a progress bar shows how many readings are in. **Stop and remove** stops it and
takes away what was sent. When it is done, Connect says how many readings went in, over which
dates, how much of the time they were in range (70 to 180 mg/dL) and their average. **Remove
generated readings** takes them all out again (the token needs `api:entries:delete`); the live
patient's readings and anything else in Nightscout stay.

*The four pictures in this section come from a local Phantom against a test Nightscout, because
filling in writes to Nightscout.*

The routes behind it are in [the API](../api.md#seeding-a-fresh-nightscout-with-past-glucose).

## Setting up AndroidAPS

Use a **bench phone** with AndroidAPS's **Virtual pump**, never a phone that doses a person. In
AndroidAPS:

| Setting | Value | Why |
| --- | --- | --- |
| BG source | **Nightscout** (called "NSClient BG" in older versions) | AndroidAPS takes Phantom's readings from Nightscout. |
| Nightscout client | On, with your bench Nightscout's address and an access token; websocket on | The link. AndroidAPS uploads what it does, and hears new readings at once over the websocket. |
| Pump | **Virtual pump** | Phantom gives the patient whatever AndroidAPS says it delivered. |
| Profile | The patient's numbers from [Tune › The patient](tune.md#the-patient), or wrong on purpose | Matching numbers start the loop well tuned. Wrong ones test how the loop copes with a bad profile. |
| Objectives | Done, as far as the test needs (closed loop, SMB) | AndroidAPS holds back closed loop and SMB until they are. |

Once AndroidAPS uploads, the **Loop** pill on [Watch](watch.md#the-health-row) turns green and the
[loop's picture](watch.md#the-loops-picture-against-the-truth) fills in.

Phantom can also send commands into AndroidAPS: carbs, temp targets, loop modes and, when paired,
boluses. That needs a choice in AndroidAPS's settings; [AndroidAPS](androidaps.md) explains it.

Next: [Watch](watch.md).
