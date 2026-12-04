# The reference model

Research tooling, not part of the app: the Python model the [model spec](../../docs/model.md) was worked out with, and
the script that writes the golden vectors Phantom's TypeScript model is checked against
(`packages/model/test/vectors/`). Every number in the spec came from it. Bench simulation only: never a basis for
treatment.

Python 3.9 or later, standard library only, any OS. Nothing here is installed, built or shipped in the image.

## reference_model.py

From the repo root:

| Command | Prints | Takes |
| --- | --- | --- |
| `python research/reference-model/reference_model.py` | the reference adult's fit and the deterministic validation table (spec §9.2) | about a minute |
| `... --curves` | the loops' insulin curves against the patient's glucose response (spec §5.3) | seconds |
| `... --presets` | the fit of every preset patient (spec §4.4) | about 5 minutes |
| `... --variability` | the statistics of each drift and chaos level over 28 days and 5 seeds (spec §9.3) | about 6 minutes |
| `... --disturbances` | each disturbance and each daily pattern of resistance by itself, with no randomness (spec §7.6) | seconds |
| `... --refit` | fits the reference adult again before the validation table, instead of using the pinned values | about 1 minute |
| `... --csv out.csv --scenario bolus1u\|carbs30\|basal\|suspend` | one deterministic run, minute by minute | seconds |

It can also be imported (`import reference_model as m`): `m.fit(weight, basal, isf, cr)` returns a patient,
`m.Sim(patient, basal)` runs it (`.bolus()`, `.meal()`, `.step()`, `.g`), `m.Variability(seed, level)` is the body's
own variability and `m.Sensor(seed)` the sensor. Its saved outputs are in [docs/research/](../../docs/research/README.md).

## make_vectors.py

Runs the model and writes its numbers as JSON: the random generator, the fitted reference adult, the deterministic
runs minute by minute, the loop curves, the sensor, the daily patterns, each disturbance alone, seeded variability runs
and the presets.

```sh
python research/reference-model/make_vectors.py packages/model/test/vectors             # about a minute
python research/reference-model/make_vectors.py packages/model/test/vectors --presets   # also the presets; several minutes
npx prettier --write packages/model/test/vectors                                       # the repo keeps them formatted
```

The values it writes are the ones committed: regenerating gives the same numbers, only the formatting differs until
Prettier runs. From here on the TypeScript model is the reference; change this model only together with the spec and
the vectors.
