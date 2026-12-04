# Research notes

The reading behind Phantom's [model](../model.md) and its [AndroidAPS client control](../aaps-client-control.md).
They are notes, written while the spec was worked out (2026-12-04): what was read, where, and what it says, in our
own words. The spec and the protocol description are the documents to follow; these say where their facts came from.

| Note | What it covers |
| --- | --- |
| [physiology-glucose.md](physiology-glucose.md) | Published glucose models (Bergman, Hovorka/Cambridge, UVA/Padova, simglucose), their parameters and variability, the sensor's delay and noise, exercise |
| [physiology-insulin-carbs.md](physiology-insulin-carbs.md) | Insulin action (the loops' curves and the published pharmacokinetic models), carb absorption and the gut models, meal composition |
| [variability.md](variability.md) | What real CGM traces show about day-to-day variability: the figures the model's statistics are checked against |
| [cgmsim-lib.md](cgmsim-lib.md) | How the cgmsim-lib simulator works, read as reference material only (nothing of it is in Phantom) |
| [aaps-link.md](aaps-link.md) | How AndroidAPS 4.0.1 takes glucose and records from outside: its BG sources, its Nightscout client, which records it accepts, its loop timing |
| [aaps-client-control-source.md](aaps-client-control-source.md) | Where in the AndroidAPS 4.0.1 source each fact of the client-control protocol was found |

## Saved outputs

The output of the Python reference implementation the spec was written with
([research/reference-model/](../../research/reference-model/README.md)). Its numbers are the ones in the spec,
and `packages/model/test/vectors/` holds the subset the tests check.

| File | What it is |
| --- | --- |
| [validation.out](validation.out) | the reference adult's fit and the deterministic validation runs (spec §9.2) |
| [presets.out](presets.out) | the fit of every preset patient (spec §4.4) |
| [disturbances.out](disturbances.out) | each disturbance and each daily pattern of resistance by itself, with no randomness (spec §7.6) |
| [variability.out](variability.out) | the statistics of each drift and chaos level over 28 days and 5 seeds (spec §9.3) |
