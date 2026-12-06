# 9. Troubleshooting

Start with the pills at the top of [Watch](watch.md#the-health-row) and the cards under
[Connect](connect.md): most problems show there in words. Phantom's own log
(`docker logs phantom`, or the log icon in Unraid's Docker tab) says more.

## The container will not start

Phantom checks its settings at start and stops with a message in its log if one is wrong:

| Message | Fix |
| --- | --- |
| `NIGHTSCOUT_URL is set but NIGHTSCOUT_TOKEN is not` | Make a token ([Install](install.md#the-nightscout-token)) and set it. |
| `NIGHTSCOUT_API_SECRET is not used` | Remove it and set `NIGHTSCOUT_TOKEN` instead: API v3 takes tokens, not the secret. |
| `NIGHTSCOUT_URL is not a valid URL` / `must start with https:// or http://` | Give the full address, with `https://`. |
| `TZ is not a time zone this runtime knows` | Use a name like `Europe/London` or `America/New_York`. |
| `PORT must be a whole number…` | Leave `PORT` unset, or give a number. |

If it starts and then stops, check that `/config` is writable by the user the container runs as
(1000:1000, or 99:100 on Unraid).

## The page asks for a password I did not set

Someone set `PHANTOM_PASSWORD` on the container. Look in the container's settings. If you mistype
it, the box says so; nothing is locked out.

## Nightscout: problem

The message after *Problem:* says what Nightscout answered:

- **HTTP 401 or 403**: the token is wrong, or lacks a permission. Compare **The token may** under
  Connect with the table in [Install](install.md#the-nightscout-token).
- **A network error or timeout**: Phantom cannot reach the address. Check it from the machine
  Phantom runs on; a Nightscout on the same network may need its local address.
- **HTTP 5xx**: Nightscout itself failed. Check its own logs.

Phantom keeps trying. Readings that could not go up wait (**Readings sent** says how many) and go
up later with their true times. **Check now** retries at once.

## Loop: no reports, or quiet for …

Phantom sees the loop only through what AndroidAPS uploads to Nightscout. Check, in AndroidAPS:

- its Nightscout client is connected to the **same** Nightscout, and uploads are on;
- its **BG source** is Nightscout, and it shows Phantom's readings (with the sensor name from
  [Connect](connect.md#nightscout), *Dexcom G6* by default);
- the loop is running (not suspended or disconnected), and its objectives allow it.

If AndroidAPS says **BG data is too old** or runs no loop, compare the clocks: AndroidAPS judges
each reading by the phone's clock and skips readings more than a few minutes off. The machine
Phantom runs on and the phone both need the right time (NTP).

## No readings on the chart

- **Not started** or **Paused** at the top: press **Start** or **Resume**.
- Just started: the first reading comes at the next 5-minute mark on the clock.
- **Signal loss** in progress (Watch › Going on now): no readings until it ends, by design.
- **Send readings to Nightscout** off under Connect: the chart still shows readings, but
  Nightscout and the loop get none.

## Glucose drifts with nothing happening

That is the body varying by itself, as a real one does: **Realistic** variation means a few
things happen every day. Watch › Going on now lists what the body started (*The body did this by
itself*). For a flat, repeatable patient, turn on [Test mode](tune.md#test-mode) or set the level to
**Off**.

With [Daily life](act.md#daily-life) on, the patient also eats and exercises by itself: its card
on Act lists what it did today. Test mode does not stop it; untick it to stop.

If glucose climbs or falls steadily even then, the loop's profile probably does not match the
patient: compare AndroidAPS's basal, ISF and carb ratio with [Tune › The patient](tune.md#the-patient).

## The loop's insulin does not reach the patient

- [Tune › Insulin and sensor](tune.md#insulin-and-sensor) must say **The loop**. With a fixed
  basal, the loop is ignored.
- [Connect](connect.md#nightscout) › **Read what the loop did** must be on, and the token needs
  read permission.
- The loop's pump must be one that records delivered insulin in Nightscout (the Virtual pump does).

## Filling in history

- **No Fill in button**: Phantom has no password. Set `PHANTOM_PASSWORD`.
- **No offer**: the Nightscout already has a week or more of readings, or was filled in before.
  Connect › Glucose history says which.
- **Remove fails**: the token needs `api:entries:delete`.

## AndroidAPS commands

- **Nothing happens, not paired**: with **allow client control** on, AndroidAPS ignores Phantom's
  plain records. Pair ([AndroidAPS](androidaps.md#pairing-by-pin)), or turn the switch off and
  the matching "accept from Nightscout" switches on.
- **Bolus, wizard and temp basal are greyed out**: they need pairing.
- **"needs arming" / "not armed"**: arm under Connect ([Safety gates](safety.md#arming-insulin-delivery)).
- **No password**: delivery commands stay off without `PHANTOM_PASSWORD`.
- **Pairing fails**: the PIN lasts 2 minutes; the token needs the `api:settings` permissions; the
  phone's Nightscout websocket must be on. Add a new client on the phone and try its new PIN.
- **A refusal with a reason**: see
  [What AndroidAPS can say back](androidaps.md#what-androidaps-can-say-back).

## Starting clean

- **Start the patient over** ([Tune](tune.md#seed-and-starting-over)) resets the patient but keeps
  the settings.
- To reset everything, stop the container and empty its `/config` folder. That also forgets the
  AndroidAPS pairing: remove the client on the phone too.

Still stuck? Open an issue at
[github.com/InfusionSet/Phantom/issues](https://github.com/InfusionSet/Phantom/issues), with
what the Connect cards say and the container's log (take the Nightscout address and anything
private out first).
