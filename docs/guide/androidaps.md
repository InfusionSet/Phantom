# 7. AndroidAPS

The loop works with Phantom without any of this page: AndroidAPS takes Phantom's glucose from
Nightscout, uploads what it does, and Phantom reads that back
([First start](first-start.md#setting-up-androidaps)). This page is about the other direction:
Phantom sending **commands into AndroidAPS**, from the [Tell AndroidAPS](act.md#tell-androidaps)
tiles. With them you can test a wrong carb count, a temp target, a profile switch, a loop mode,
and (paired) a bolus.

Use a **bench phone** running AndroidAPS on its **Virtual pump**. Phantom's patient is not a
person, and nothing Phantom sends should ever reach a phone that doses one.

## Two ways in

AndroidAPS has a switch called **allow client control**. It decides which way Phantom's commands
can go. It is on in a fresh AndroidAPS.

| | Switch **on** (paired, signed) | Switch **off** (plain records) |
| --- | --- | --- |
| How a command goes | Signed, through AndroidAPS's own client control, the way its AAPSClient app does it | As a plain record in Nightscout, written with Phantom's token |
| Needs | Pairing by PIN, once (below) | AndroidAPS's "accept … from Nightscout" switch on for each kind (carbs, temp targets, profile switches, running mode, therapy events) |
| AndroidAPS answers | Yes, every command: accepted, or refused with a reason | No. A record it ignores leaves no trace |
| Bolus, bolus wizard, temp basal | Yes, delivered by AndroidAPS through its pump (with the [safety gates](safety.md)) | No |
| Glucose from Nightscout | Taken | Taken |

With the switch on, AndroidAPS ignores plain records for treatments, temp targets, profiles and
loop modes (it is AndroidAPS's "hardened" mode), but still takes glucose from Nightscout. So:

- **Not paired, switch on**: the loop still closes (glucose in, what it did out), but Phantom's
  commands do not reach AndroidAPS.
- **Not paired, switch off**: commands go as records, and AndroidAPS takes the kinds you allowed.
- **Paired, switch on**: everything works, and AndroidAPS answers each command. This is the set-up
  to aim for.

Each command form has **Send it**: *the best way available* (signed when paired, a record
otherwise), or one way forced. The [design](../design.md#26-the-two-aaps-set-ups) has the full
table of AndroidAPS settings for both set-ups.

## Pairing by PIN

<img src="./img/connect-aaps.png" width="300" align="right" alt="The AndroidAPS card under Connect, not paired">

Before you start:

- Phantom's Nightscout token needs `api:settings:create`, `api:settings:update` and
  `api:settings:admin` as well ([Install](install.md#the-nightscout-token)). Pairing messages go
  through Nightscout's settings documents.
- On the phone: a normal AndroidAPS build (not AAPSClient), **allow client control** on, and its
  Nightscout client connected with the **websocket** on (AndroidAPS hears client-control messages
  only over the websocket).

Then:

1. On the AndroidAPS phone, open **Authorized clients** and add a client. Give it a name.
2. Pick a **role** and the **PIN** method. **Caregiver** suits a bench: it allows carbs, boluses,
   temp targets, profile switches, loop modes and temp basals. (*ReadOnly* allows nothing but a
   ping; *MealAssistant* only boluses and carbs.)
3. The phone shows an **8-digit PIN** for 2 minutes. In Phantom, under **Connect › AndroidAPS**,
   type it into **PIN from AndroidAPS** and press **Pair**.
4. It takes a few seconds. The card then says **Paired as Caregiver**, and the AndroidAPS pill on
   Watch turns green. **Test the link** checks it any time.

If the PIN runs out, add a new client on the phone and use its new PIN. To undo a pairing, press
**Unpair** in Phantom and remove the client on the phone.

<br clear="right">

## What AndroidAPS can say back

When AndroidAPS refuses a signed command, the message at the bottom of the screen says why:

| Reason | Means |
| --- | --- |
| `NotAllowedForRole` | The role chosen on the phone does not allow this command. Change the role on the phone. |
| `ControlDisabled` | **Allow client control** is off on the phone. |
| `BolusComputeFailed` | AndroidAPS could not work out the bolus: no glucose, no profile, no pump ready. |
| `NoPendingBolus` | The preview was already used, or ran out. Send it again. |
| `Expired` | The command was too old when the phone saw it. Check both clocks. |
| `NoReply` | No answer came in time. Is the phone's Nightscout websocket connected? |

A preview (bolus and wizard) shows the lines AndroidAPS's own confirmation screen would show, and
delivers nothing.

## When the patient gets the insulin

A bolus or temp basal AndroidAPS delivers reaches the patient the same way as the loop's own:
when AndroidAPS's record of it reaches Nightscout and Phantom reads it, usually within seconds. A
plain bolus **record** written by Phantom is never given to the patient: it is a message to the
loop, not a delivery.

How the protocol works, byte by byte: [AndroidAPS client control](../aaps-client-control.md). The
routes: [the API](../api.md#androidaps).

Next: [Safety gates](safety.md).
