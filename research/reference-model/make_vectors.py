#!/usr/bin/env python3
"""Write the golden vectors Phantom's TypeScript model is checked against (packages/model/test/vectors/).

Bench simulation only. Runs the research model (reference_model.py, next to this file) and dumps its numbers as JSON:
the random generator, the fitted reference adult, the deterministic runs of spec section 9.2 minute by minute, the
loop curves, the sensor, the daily patterns, each disturbance alone, seeded variability runs and the presets.

  python research/reference-model/make_vectors.py OUT_DIR            # everything but the presets; about a minute
  python research/reference-model/make_vectors.py OUT_DIR --presets  # also fit the five presets; several minutes
"""
import json
import math
import os
import sys
from dataclasses import replace

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import reference_model as rm  # noqa: E402


def r6(x):
    return round(x, 6)


def write(out, name, data):
    with open(os.path.join(out, name), "w", encoding="utf-8") as fh:
        json.dump(data, fh, separators=(",", ":"))
        fh.write("\n")
    print(f"wrote {name}")


def rng_vectors():
    r = rm.Rng(1)
    u64 = [f"{r.u64():016x}" for _ in range(5)]
    r = rm.Rng(1)
    uni = [r.uniform() for _ in range(5)]
    r = rm.Rng(7)
    nor = [r.normal() for _ in range(6)]
    streams = {str(seed): [f"{rm.stream_seed(seed, k):016x}" for k in range(len(rm.STREAMS))]
               for seed in (1, 12345, 2 ** 63 + 5)}
    return dict(u64_seed1=u64, uniform_seed1=uni, normal_seed7=nor, stream_seeds=streams, streams=rm.STREAMS)


def series(out_rows):
    return dict(g=[r6(g) for (_, g, _) in out_rows], c=[r6(c) for (_, _, c) in out_rows])


def deterministic():
    p = rm.reference_adult()
    basal = 0.80
    runs = {}
    runs["V1"] = rm.run(p, basal, 480)
    runs["V2"] = rm.run(p, basal, 480, g0=180.0)
    runs["V3"] = rm.run(p, basal, 480, [(0, "bolus", 1.0)], g0=150.0)
    runs["V4"] = rm.run(p, basal, 480, [(0, "bolus", 1.6)], g0=180.0)
    runs["V5"] = rm.run(p, basal, 480, [(0, "meal", 30.0)])
    runs["V6"] = rm.run(p, basal, 480, [(0, "meal", 30.0), (0, "bolus", 3.0)])
    runs["V7"] = rm.run(p, basal, 480, [(0, "meal", 60.0, "high-fat"), (0, "bolus", 6.0)])
    runs["V8"] = rm.run(p, basal, 480, basal_changes=[(0, 0.0)])
    runs["V9"] = rm.run(p, basal, 480, basal_changes=[(0, 0.0), (60, basal)])
    runs["V10"] = rm.run(p, basal, 480, basal_changes=[(0, 2 * basal)])
    runs["V10b"] = rm.run(replace(p, cr_gain=2.0), basal, 480, basal_changes=[(0, 2 * basal)])
    runs["V11"] = rm.run(p, basal, 480, [(0, "meal", 15.0, "glucose")], g0=60.0)

    def exercise(sim):
        if 30 <= sim.t < 75:
            sim.f_ex, sim.m_s = 0.012, 1.0 + 0.5 * (sim.t - 30) / 45
        elif sim.t >= 75:
            sim.f_ex, sim.m_s = 0.0, 1.0 + 0.5 * math.exp(-(sim.t - 75) / 360.0)
    runs["V12"] = rm.run(p, basal, 480, g0=140.0, hook=exercise)

    def dawn(sim):
        sim.m_s = 1.0 - 0.25 * 0.5 * (1 - math.cos(2 * math.pi * (sim.t - 120) / 300)) if 120 <= sim.t <= 420 else 1.0
    runs["V13"] = rm.run(p, basal, 480, hook=dawn)
    runs["V14"] = rm.run(p, basal, 480, [(0, "meal", 30.0), (0, "bolus", 3.0)], core="mirror", isf=50.0, cr=10.0)
    for name in ("exp-rapid", "exp-ultra-rapid", "bilinear-3h"):
        runs[f"V15-{name}"] = rm.run(replace(p, insulin=name), basal, 480, [(0, "bolus", 1.0)], g0=150.0,
                                     core="mirror", isf=50.0)
    for name in ("faster-aspart", "ultra-rapid-lispro"):
        runs[f"V16-{name}"] = rm.run(replace(p, tmax_i=rm.INSULINS[name]), basal, 480, [(0, "bolus", 1.0)], g0=150.0)

    ev = [(60, "meal", 40.0), (60, "bolus", 4.0), (360, "meal", 60.0), (360, "bolus", 6.0), (720, "meal", 50.0),
          (720, "bolus", 5.0)]
    day = rm.run(p, basal, 1440, ev)
    sensors = {}
    for seed in (1, 2, 3):
        s = rm.Sensor(seed=seed)
        reads = [s.read(day[m][2]) for m in range(5, 1441, 5)]
        s0 = rm.Sensor(seed=seed)
        sensors[str(seed)] = dict(gain=s0.gain, offset=s0.offset, readings=reads)

    i_ss = basal * 1000 / 60 / p.clearance
    return dict(
        patient=dict(weight=p.weight, egp0=p.egp0, vg=p.vg, ks=p.ks),
        achieved=dict(isf=rm.correction_test(p, basal), cr=rm.meal_test(p, basal)),
        steady=dict(basal_insulin=i_ss, zero_insulin_plateau=rm.steady_state(p, 0.0) * rm.MGDL_PER_MMOLL),
        published_ks=rm.fit_ks(rm.Patient(weight=70.0), basal).ks,
        runs={k: series(v) for k, v in runs.items()},
        sensor_day=dict(c=[r6(day[m][2]) for m in range(5, 1441, 5)], sensors=sensors),
    )


def curves():
    out = {}
    for name, fn in rm.CURVES.items():
        out[name] = dict(t=list(range(0, 481, 5)), act=[fn(t)[0] for t in range(0, 481, 5)],
                         iob=[fn(t)[1] for t in range(0, 481, 5)])
    return out


def patterns():
    return {cls: [r6(v) for v in rm.daily_pattern(cls, rm.DRIFT["pattern_depth"])] for cls, _ in rm.PATTERN_CLASSES}


def disturbances():
    p = rm.reference_adult()
    cases = [("stress", 120, 1.0, None), ("stress", 120, 1.5, None), ("liver", 60, 1.0, None),
             ("liver", 60, 1.5, None), ("illness", 1440, 1.0, None), ("activity", 30, 1.0, None),
             ("exercise", 45, 1.0, None), ("weak_site", 480, 1.0, None), ("weak_site", 480, 1.5, None),
             ("snack", None, None, 6.5), ("snack", None, None, 15.0), ("missed_meal", None, None, 30.0)]
    out = []
    for kind, minutes, sev, grams in cases:
        sim = rm.Sim(p, 0.80)
        var = rm.Variability(seed=1, level="off")
        g = []
        for _ in range(60 + 1440):
            if sim.t == 60:
                var.start(kind, sim, minutes=minutes, sev=sev, grams=grams)
            var.tick(sim)
            sim.step()
            g.append(r6(sim.g))
        out.append(dict(kind=kind, minutes=minutes, severity=sev, grams=grams, g=g[4::5]))
    alone = {}
    for cls, _ in rm.PATTERN_CLASSES:
        sim = rm.Sim(p, 0.80)
        var = rm.Variability(seed=1, level="off", drift=1.0, pattern=cls, dawn_mean=0.0, dawn_sd=0.0,
                             sens_fast_sd=0.0, sens_slow_sd=0.0)
        g = []
        for _ in range(3 * 1440):
            var.tick(sim)
            sim.step()
            g.append(r6(sim.g))
        alone[cls] = g[2 * 1440::10]
    return dict(cases=out, pattern_alone=alone)


def seeded():
    """Seeded variability runs, every 5th minute, with the disturbance log: the cross-language check of section 9.1."""
    p = rm.reference_adult()
    cases = [("S2-realistic-1", dict(level="realistic", seed=1, meals=False, days=3)),
             ("S2-realistic-2", dict(level="realistic", seed=2, meals=False, days=3)),
             ("S1-realistic-1", dict(level="realistic", seed=1, meals=True, days=3)),
             ("S1-high-3", dict(level="high", seed=3, meals=True, days=2)),
             ("S1h-realistic-4", dict(level="realistic", seed=4, meals=True, days=2, counting=True)),
             ("S2-drift-only-5", dict(level="realistic", seed=5, meals=False, days=2, drift=1.0, chaos=0.0)),
             ("S2-low-2", dict(level="low", seed=2, meals=False, days=2))]
    out = {}
    for name, kw in cases:
        box = []
        days, level, seed, meals = kw.pop("days"), kw.pop("level"), kw.pop("seed"), kw.pop("meals")
        g, c = rm.open_loop_days(p, 0.80, 50.0, 10.0, days, level, seed, meals, var_out=box, **kw)
        var = box[0]
        out[name] = dict(level=level, seed=seed, meals=meals, days=days, options=kw, pattern=var.pattern,
                         g=[r6(x) for x in g[4::5]], c=[r6(x) for x in c[4::5]],
                         log=[[t, k, r6(a), r6(s)] for (t, k, a, s) in var.log])
    sim = rm.Sim(p, 0.80)
    var = rm.Variability(seed=1, level="realistic")
    row = []
    for _ in range(1440):
        var.tick(sim)
        sim.step()
        if sim.t % 60 == 0:
            row.append(r6(sim.g))
    out["S3-hourly-1"] = dict(g=row, pattern=var.pattern)
    return out


def preset_vectors():
    out = {}
    for name, (w, b, i, c) in rm.PRESETS.items():
        q = rm.fit(w, b, i, c)
        out[name] = dict(weight=w, basal=b, isf=i, cr=c, ks=q.ks, egp0=q.egp0, vg=q.vg,
                         achieved_isf=rm.correction_test(q, b), achieved_cr=rm.meal_test(q, b))
        print(f"  {name}: ks={q.ks:.4f} egp0={q.egp0:.5f} vg={q.vg:.4f}", flush=True)
    return out


def main():
    out = sys.argv[1]
    os.makedirs(out, exist_ok=True)
    write(out, "rng.json", rng_vectors())
    write(out, "deterministic.json", deterministic())
    write(out, "curves.json", curves())
    write(out, "patterns.json", patterns())
    write(out, "disturbances.json", disturbances())
    write(out, "seeded.json", seeded())
    if "--presets" in sys.argv:
        write(out, "presets.json", preset_vectors())


if __name__ == "__main__":
    main()
