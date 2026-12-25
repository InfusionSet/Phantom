#!/usr/bin/env python3
"""Reference implementation of the simulated-patient model in docs/model.md.

Bench simulation only: a model of a person for testing automated-insulin-delivery software on a bench. It is not a
medical device and its numbers are never a basis for treatment.

It exists so the numbers in the spec (fitted parameters, the expected curves of the validation section) come from an
actual integration, and so a re-implementation in another language has something to compare against. Section numbers
in the comments are the spec's.

Run on any OS (Python 3.9+, stdlib only):
  python research/reference-model/reference_model.py              # validation table (spec section 9); ~1 minute
  python research/reference-model/reference_model.py --curves     # insulin curve comparison (spec section 5.3)
  python research/reference-model/reference_model.py --presets    # fit every preset (spec section 4.4); minutes
  python research/reference-model/reference_model.py --variability  # statistics per drift and chaos level (section 9.3); minutes
  python research/reference-model/reference_model.py --disturbances # what each disturbance and daily pattern does alone (section 7.6)
  python research/reference-model/reference_model.py --csv out.csv --scenario bolus1u   # one run, minute by minute
"""
import argparse
import math
from dataclasses import dataclass, field, replace

MGDL_PER_MMOLL = 18.016          # glucose 180.16 g/mol
MMOL_PER_G = 1000.0 / 180.16
G_REF = 100.0                    # mg/dL the true basal holds unless the patient is given another value (section 4.3)


# ---------------------------------------------------------------------------------------------------------------
# Section 5.2: insulin action curves the loops use. Each returns (activity [1/min], IOB fraction) t minutes after
# a dose; activity integrates to 1.
# ---------------------------------------------------------------------------------------------------------------
def exponential_curve(t, peak=75.0, dia=300.0):
    if t <= 0:
        return 0.0, 1.0
    if t >= dia:
        return 0.0, 0.0
    tau = peak * (1 - peak / dia) / (1 - 2 * peak / dia)
    a = 2 * tau / dia
    s = 1 / (1 - a + (1 + a) * math.exp(-dia / tau))
    act = (s / tau ** 2) * t * (1 - t / dia) * math.exp(-t / tau)
    iob = 1 - s * (1 - a) * ((t ** 2 / (tau * dia * (1 - a)) - t / tau - 1) * math.exp(-t / tau) + 1)
    return act, iob


def bilinear_curve(t, dia=180.0):
    """A triangle peaking at 75 min for a 3 h DIA, the time axis scaled for other DIAs (oref0's first curve)."""
    if t <= 0:
        return 0.0, 1.0
    if t >= dia:
        return 0.0, 0.0
    peak = dia * 75.0 / 180.0
    h = 2.0 / dia
    if t < peak:
        act = h * t / peak
        return act, 1 - 0.5 * act * t
    act = h * (dia - t) / (dia - peak)
    return act, 0.5 * act * (dia - t)


CURVES = {
    "exp-rapid": lambda t: exponential_curve(t, 75.0, 360.0),
    "exp-ultra-rapid": lambda t: exponential_curve(t, 55.0, 360.0),
    "exp-lyumjev": lambda t: exponential_curve(t, 45.0, 360.0),
    "exp-rapid-5h": lambda t: exponential_curve(t, 75.0, 300.0),
    "bilinear-3h": lambda t: bilinear_curve(t, 180.0),
    "bilinear-5h": lambda t: bilinear_curve(t, 300.0),
}

# Section 5.1: the patient's insulin types, as the absorption time tmaxI (minutes) of the two-depot chain
INSULINS = {"rapid": 55.0, "faster-aspart": 48.0, "ultra-rapid-lispro": 42.0}

# Section 6.2: meal types as absorption channels (fraction, tmaxG minutes, delay minutes)
MEALS = {
    "glucose": [(1.0, 20.0, 0.0)],
    "fast": [(1.0, 30.0, 0.0)],
    "mixed": [(1.0, 40.0, 0.0)],
    "slow": [(1.0, 60.0, 0.0)],
    "high-fat": [(0.4, 45.0, 0.0), (0.6, 100.0, 30.0)],
}


# ---------------------------------------------------------------------------------------------------------------
# Section 8.3: the random generator (SplitMix64 + Box-Muller), so seeded runs match across languages
# ---------------------------------------------------------------------------------------------------------------
class Rng:
    M = (1 << 64) - 1

    def __init__(self, seed):
        self.s = seed & self.M
        self.spare = None

    def u64(self):
        self.s = (self.s + 0x9E3779B97F4A7C15) & self.M
        z = self.s
        z = ((z ^ (z >> 30)) * 0xBF58476D1CE4E5B9) & self.M
        z = ((z ^ (z >> 27)) * 0x94D049BB133111EB) & self.M
        return z ^ (z >> 31)

    def uniform(self):                       # in (0, 1)
        return ((self.u64() >> 11) + 0.5) / float(1 << 53)

    def normal(self):
        if self.spare is not None:
            v, self.spare = self.spare, None
            return v
        u1, u2 = self.uniform(), self.uniform()
        r = math.sqrt(-2.0 * math.log(u1))
        self.spare = r * math.sin(2 * math.pi * u2)
        return r * math.cos(2 * math.pi * u2)


# ---------------------------------------------------------------------------------------------------------------
# Section 4: parameters
# ---------------------------------------------------------------------------------------------------------------
@dataclass
class Patient:
    weight: float = 70.0            # kg
    egp0: float = 0.0161            # mmol/kg/min   endogenous production at zero insulin
    f01: float = 0.0097             # mmol/kg/min   insulin-independent uptake
    k12: float = 0.066              # 1/min
    vg: float = 0.16                # L/kg
    sit: float = 51.2e-4            # L/mU/min      transport sensitivity
    sid: float = 8.2e-4             # L/mU/min      disposal sensitivity
    sie: float = 520e-4             # L/mU          EGP sensitivity
    ka1: float = 0.006              # 1/min
    ka2: float = 0.06
    ka3: float = 0.03
    renal_threshold: float = 9.0    # mmol/L
    renal_rate: float = 0.003       # 1/min
    tmax_i: float = 55.0            # min
    ke: float = 0.138               # 1/min
    vi: float = 0.12                # L/kg
    ag: float = 0.8                 # carbohydrate bioavailability
    ks: float = 1.0                 # fitted scale on sit, sid, sie
    tau_isf: float = 8.0            # min, plasma to interstitial
    cr_gain: float = 0.0            # counter-regulation strength rho (0 = none)
    cr_threshold: float = 3.9       # mmol/L
    cr_tau: float = 20.0            # min
    insulin: str = "compartment"    # or, with the mirror core only, a key of CURVES

    @property
    def clearance(self):            # L/min
        return self.ke * self.vi * self.weight


def net_flux(p: Patient, i_plasma: float, g: float):
    """Net glucose flux into plasma (mmol/kg/min) at glucose g (mmol/L) and a constant plasma insulin (mU/L), with the
    insulin actions and the second glucose compartment settled."""
    x1, x2, x3 = p.ks * p.sit * i_plasma, p.ks * p.sid * i_plasma, p.ks * p.sie * i_plasma
    q1 = g * p.vg
    q2 = x1 * q1 / (p.k12 + x2)
    f01c = p.f01 if g >= 4.5 else p.f01 * g / 4.5
    fr = p.renal_rate * (g - p.renal_threshold) * p.vg if g >= p.renal_threshold else 0.0
    return p.egp0 * max(0.0, 1 - x3) - f01c - fr - x2 * q2


def steady_state(p: Patient, i_plasma: float):
    """Steady glucose (mmol/L) at a constant plasma insulin (mU/L); None if glucose would fall to zero."""
    net = lambda g: net_flux(p, i_plasma, g)
    lo, hi = 0.01, 80.0
    if net(lo) < 0:
        return None
    for _ in range(80):
        mid = (lo + hi) / 2
        if net(mid) > 0:
            lo = mid
        else:
            hi = mid
    return (lo + hi) / 2


class Sim:
    """Section 8: fixed 1-minute step. Inputs are held constant over the minute; RK4 on the continuous states."""

    def __init__(self, p: Patient, basal_u_h: float, g0_mgdl: float = None, core: str = "physiological",
                 isf: float = 50.0, cr: float = 10.0):
        assert core == "mirror" or p.insulin == "compartment", "a loop curve runs with the mirror core only"
        self.p, self.core, self.isf, self.cr = p, core, isf, cr
        self.t = 0
        self.basal = basal_u_h                  # delivered basal, U/h
        self.true_basal = basal_u_h             # the basal the patient needs (mirror core, and pre-history)
        rate = basal_u_h * 1000 / 60.0
        i_ss = rate / p.clearance
        g = (g0_mgdl / MGDL_PER_MMOLL) if g0_mgdl is not None else (steady_state(p, i_ss) or G_REF / MGDL_PER_MMOLL)
        x1, x2, x3 = p.ks * p.sit * i_ss, p.ks * p.sid * i_ss, p.ks * p.sie * i_ss
        q1 = g * p.vg
        # y = [q1, q2, s1, s2, i, x1, x2, x3, c] then pairs (d1, d2) per meal channel
        self.y = [q1, x1 * q1 / (p.k12 + x2), rate * p.tmax_i, rate * p.tmax_i, i_ss, x1, x2, x3, g]
        self.channels = []                      # (tmax_g, start minute)
        self.queued = []                        # (minute, channel, mmol) still to enter the gut
        self.doses = []                         # (minute, units) for the curve stage
        self.pending_bolus = 0.0
        self.m_s = 1.0                          # sensitivity multiplier (section 7)
        self.m_e = 1.0                          # EGP multiplier
        self.f_ex = 0.0                         # extra insulin-independent uptake, mmol/kg/min
        self.absorb = 1.0                       # fraction of delivered insulin that reaches the depot
        self.tmax_mult = 1.0                    # infusion-site multiplier on tmaxI (section 7.6)
        self.z = 0.0                            # counter-regulation state
        self.gm = g                             # mirror core glucose, mmol/L

    def bolus(self, units):
        self.pending_bolus += units

    def meal(self, grams, kind="mixed", t_mult=1.0, b_mult=1.0):
        """t_mult stretches this meal's absorption time, b_mult scales its bioavailability (section 7.6)."""
        b = min(1.0, self.p.ag * b_mult) / self.p.ag
        for (frac, tmax_g, delay) in MEALS[kind]:
            self.channels.append((tmax_g * t_mult, self.t + delay))
            self.y += [0.0, 0.0]
            self.queued.append((self.t + delay, len(self.channels) - 1, grams * frac * MMOL_PER_G * b))

    def _tail(self, t):
        """Share of a steady infusion before minute 0 that is still acting at minute t (curve stage)."""
        curve = CURVES[self.p.insulin]
        return sum(curve(t + a + 0.5)[0] for a in range(0, 720))

    def _deriv(self, y, u):
        p = self.p
        q1, q2, s1, s2, i, x1, x2, x3, c = y[:9]
        g = q1 / p.vg
        ug = 0.0
        dgut = []
        for k, (tmax_g, _) in enumerate(self.channels):
            d1, d2 = y[9 + 2 * k], y[10 + 2 * k]
            dgut += [-d1 / tmax_g, (d1 - d2) / tmax_g]
            ug += d2 / tmax_g
        ug /= p.weight
        f01c = p.f01 if g >= 4.5 else p.f01 * g / 4.5
        fr = p.renal_rate * (g - p.renal_threshold) * p.vg if g >= p.renal_threshold else 0.0
        tm = p.tmax_i * self.tmax_mult
        ds1 = u - s1 / tm
        ds2 = (s1 - s2) / tm
        di = s2 / tm / (p.vi * p.weight) - p.ke * i
        dx1 = p.ka1 * (p.ks * p.sit * i - x1)
        dx2 = p.ka2 * (p.ks * p.sid * i - x2)
        dx3 = p.ka3 * (p.ks * p.sie * i - x3)
        e1, e2, e3 = x1 * self.m_s, x2 * self.m_s, x3 * self.m_s
        egp = p.egp0 * self.m_e * (1 + p.cr_gain * self.z) * max(0.0, 1 - e3)
        dq1 = -f01c - self.f_ex * min(1.0, g / 4.5) - e1 * q1 + p.k12 * q2 - fr + ug + egp
        dq2 = e1 * q1 - (p.k12 + e2) * q2
        dc = (g - c) / p.tau_isf
        self._ug = ug
        return [dq1, dq2, ds1, ds2, di, dx1, dx2, dx3, dc] + dgut

    def step(self):
        p = self.p
        for (tm, k, mmol) in self.queued:
            if tm == self.t:
                self.y[9 + 2 * k] += mmol * p.ag
        u = self.basal * self.absorb * 1000 / 60.0
        bol = self.pending_bolus * self.absorb
        self.pending_bolus = 0.0
        self.y[2] += bol * 1000.0
        i_eff = None
        if p.insulin != "compartment":      # a loop curve (mirror core): effective insulin rate, mU/min
            if bol:
                self.doses.append((self.t, bol))
            self.doses.append((self.t, self.basal * self.absorb / 60.0))
            self.doses = [(td, uu) for (td, uu) in self.doses if self.t - td < 720]
            curve = CURVES[p.insulin]
            tm = self.t + 0.5
            i_eff = sum(uu * 1000.0 * curve(tm - td)[0] for (td, uu) in self.doses)
            i_eff += self.true_basal * 1000 / 60.0 * self._tail(self.t)
        # counter-regulation state, explicit Euler once a minute (section 7.4)
        g_now = self.y[0] / p.vg
        drive = max(0.0, (p.cr_threshold - g_now) / p.cr_threshold)
        self.z += (drive - self.z) / p.cr_tau
        f = lambda yy: self._deriv(yy, u)
        y = self.y
        k1 = f(y)
        k2 = f([a + 0.5 * b for a, b in zip(y, k1)])
        k3 = f([a + 0.5 * b for a, b in zip(y, k2)])
        k4 = f([a + b for a, b in zip(y, k3)])
        self.y = [max(0.0, a + (b + 2 * c + 2 * d + e) / 6.0) for a, b, c, d, e in zip(y, k1, k2, k3, k4)]
        if self.core == "mirror":           # section 3.2: the loop's own arithmetic
            if i_eff is None:               # compartment stage: effective rate = plasma insulin x clearance
                i_eff = self.y[4] * p.clearance
            excess_u_min = (i_eff - self.true_basal * 1000 / 60.0) / 1000.0
            ra_g_min = self._ug * p.weight / MMOL_PER_G / p.ag
            self.gm += (-self.isf * excess_u_min + (self.isf / self.cr) * ra_g_min) / MGDL_PER_MMOLL
            self.gm = max(self.gm, 0.5)
        self.t += 1

    @property
    def g(self):                    # plasma glucose, mg/dL
        if self.core == "mirror":
            return self.gm * MGDL_PER_MMOLL
        return self.y[0] / self.p.vg * MGDL_PER_MMOLL

    @property
    def c(self):                    # interstitial glucose, mg/dL
        return self.y[8] * MGDL_PER_MMOLL


# ---------------------------------------------------------------------------------------------------------------
# Section 8.2: the sensor
# ---------------------------------------------------------------------------------------------------------------
class Sensor:
    """Read once per 5 minutes. Noise is a second-order autoregression with stationary SD `sd`."""

    def __init__(self, seed=1, sd=7.9, a1=1.30, a2=-0.46, gain_sd=0.05, offset_sd=4.0):
        self.rng = Rng(seed)
        self.a1, self.a2 = a1, a2
        rho1 = a1 / (1 - a2)                                    # correlation of readings 5 minutes apart
        self.w_sd = sd * math.sqrt((1 + a2) * ((1 - a2) ** 2 - a1 ** 2) / (1 - a2))
        self.gain = 1.0 + gain_sd * self.rng.normal()
        self.offset = offset_sd * self.rng.normal()
        self.e2 = sd * self.rng.normal()                        # the error two readings ago, then one reading ago
        self.e1 = rho1 * self.e2 + sd * math.sqrt(1 - rho1 ** 2) * self.rng.normal()

    def read(self, interstitial_mgdl):
        e = self.a1 * self.e1 + self.a2 * self.e2 + self.w_sd * self.rng.normal()
        self.e2, self.e1 = self.e1, e
        v = self.gain * interstitial_mgdl + self.offset + e
        return int(min(401, max(39, round(v))))


# ---------------------------------------------------------------------------------------------------------------
# Section 4.3: clinical tests and the fit
# ---------------------------------------------------------------------------------------------------------------
def fit_ks(p: Patient, basal: float, g_ref: float = G_REF) -> Patient:
    i_ss = basal * 1000 / 60.0 / p.clearance
    lo, hi = 1e-3, 50.0
    for _ in range(60):
        mid = math.sqrt(lo * hi)
        g = steady_state(replace(p, ks=mid), i_ss)
        if g is None or g * MGDL_PER_MMOLL < g_ref:
            hi = mid
        else:
            lo = mid
    return replace(p, ks=math.sqrt(lo * hi))


def correction_test(p, basal, g_ref=G_REF, minute=300):
    """ISF: 80 / the bolus that takes glucose from 80 mg/dL above `g_ref` down to `g_ref` at 5 h, basal running."""
    start, target = g_ref + 80.0, g_ref
    def end(dose):
        sim = Sim(p, basal, g0_mgdl=start)
        sim.bolus(dose)
        for _ in range(minute):
            sim.step()
        return sim.g
    lo, hi = 0.0, 80.0
    for _ in range(30):
        mid = (lo + hi) / 2
        if end(mid) > target:
            lo = mid
        else:
            hi = mid
    return (start - target) / ((lo + hi) / 2)


def meal_test(p, basal, grams=40.0, minute=300):
    """CR: the grams per unit for which a bolus given with a 40 g mixed meal returns glucose to its start at 5 h."""
    def end(cr):
        sim = Sim(p, basal)
        g0 = sim.g
        sim.meal(grams, "mixed")
        sim.bolus(grams / cr)
        for _ in range(minute):
            sim.step()
        return sim.g - g0
    lo, hi = 0.5, 200.0
    for _ in range(30):
        mid = math.sqrt(lo * hi)
        if end(mid) > 0:
            hi = mid
        else:
            lo = mid
    return math.sqrt(lo * hi)


EGP0_RANGE = (0.0100, 0.0260)
VG_RANGE = (0.12, 0.26)


def fit(weight, basal, isf, cr, rounds=3, g_ref=G_REF, **over) -> Patient:
    """ks from the basal; egp0 from the carb ratio; vg from the ISF; repeated until they settle.

    g_ref is the glucose the true basal holds (section 4.3)."""
    p = fit_ks(Patient(weight=weight, **over), basal, g_ref)
    for _ in range(rounds):
        lo, hi = EGP0_RANGE
        for _ in range(20):
            mid = (lo + hi) / 2
            if meal_test(fit_ks(replace(p, egp0=mid), basal, g_ref), basal) < cr:
                lo = mid
            else:
                hi = mid
        p = fit_ks(replace(p, egp0=(lo + hi) / 2), basal, g_ref)
        lo, hi = VG_RANGE
        for _ in range(20):
            mid = (lo + hi) / 2
            if correction_test(fit_ks(replace(p, vg=mid), basal, g_ref), basal, g_ref) > isf:
                lo = mid
            else:
                hi = mid
        p = fit_ks(replace(p, vg=(lo + hi) / 2), basal, g_ref)
    return p


# The reference adult of section 9, fitted once and pinned so the validation run is quick and exact.
def reference_adult() -> Patient:
    return fit_ks(Patient(weight=70.0, egp0=REF_EGP0, vg=REF_VG), 0.80)


REF_EGP0, REF_VG = 0.01485, 0.1728     # from fit(70, 0.80, 50, 10); --refit recomputes them


# ---------------------------------------------------------------------------------------------------------------
# Section 9: scenarios
# ---------------------------------------------------------------------------------------------------------------
def run(p, basal, minutes, events=(), g0=None, basal_changes=(), hook=None, **kw):
    sim = Sim(p, basal, g0_mgdl=g0, **kw)
    out = [(0, sim.g, sim.c)]
    for _ in range(minutes):
        for (tm, kind, val, *rest) in events:
            if tm == sim.t:
                if kind == "bolus":
                    sim.bolus(val)
                else:
                    sim.meal(val, rest[0] if rest else "mixed")
        for (tm, rate) in basal_changes:
            if tm == sim.t:
                sim.basal = rate
        if hook:
            hook(sim)
        sim.step()
        out.append((sim.t, sim.g, sim.c))
    return out


MARKS = [0, 15, 30, 45, 60, 90, 120, 180, 240, 300, 360, 480]


def table(title, series, marks=MARKS):
    lo = min(series, key=lambda r: r[1])
    hi = max(series, key=lambda r: r[1])
    print(f"\n{title}\n  min   " + "".join(f"{m:>6}" for m in marks))
    print("  mg/dL " + "".join(f"{series[m][1]:6.0f}" for m in marks)
          + f"    min {lo[1]:.0f} at {lo[0]}, max {hi[1]:.0f} at {hi[0]}")


def validation():
    basal, w = 0.80, 70.0
    p = reference_adult()
    i_ss = basal * 1000 / 60 / p.clearance
    print(f"Reference adult: {w:.0f} kg, basal {basal} U/h; ks={p.ks:.4f} egp0={p.egp0:.4f} vg={p.vg:.3f} ag={p.ag}")
    print(f"  correction test ISF = {correction_test(p, basal):.1f} mg/dL/U; meal test CR = {meal_test(p, basal):.1f} g/U")
    print(f"  basal plasma insulin {i_ss:.1f} mU/L; EGP suppressed {100 * p.ks * p.sie * i_ss:.0f} % at basal; "
          f"zero-insulin plateau {steady_state(p, 0.0) * MGDL_PER_MMOLL:.0f} mg/dL")
    paper = fit_ks(Patient(weight=w), basal)
    print(f"Published parameters, ks only ({paper.ks:.3f}): ISF = {correction_test(paper, basal):.1f}, "
          f"CR = {meal_test(paper, basal):.1f}")
    table("V1 basal only from 100", run(p, basal, 480))
    table("V2 basal only from 180 (drift under a correct basal)", run(p, basal, 480, g0=180.0))
    table("V3 1 U bolus from 150", run(p, basal, 480, [(0, "bolus", 1.0)], g0=150.0))
    table("V4 1.6 U bolus from 180 (the correction test)", run(p, basal, 480, [(0, "bolus", 1.6)], g0=180.0))
    table("V5 30 g mixed carbs, no bolus", run(p, basal, 480, [(0, "meal", 30.0)]))
    table("V6 30 g mixed carbs + 3 U at 0", run(p, basal, 480, [(0, "meal", 30.0), (0, "bolus", 3.0)]))
    table("V7 60 g high-fat meal + 6 U at 0", run(p, basal, 480, [(0, "meal", 60.0, "high-fat"), (0, "bolus", 6.0)]))
    table("V8 basal stopped at 0", run(p, basal, 480, basal_changes=[(0, 0.0)]))
    table("V9 basal stopped for 60 min", run(p, basal, 480, basal_changes=[(0, 0.0), (60, basal)]))
    table("V10 basal doubled at 0, no counter-regulation", run(p, basal, 480, basal_changes=[(0, 2 * basal)]))
    table("V10b basal doubled at 0, counter-regulation rho=2",
          run(replace(p, cr_gain=2.0), basal, 480, basal_changes=[(0, 2 * basal)]))
    table("V11 15 g glucose from 60", run(p, basal, 480, [(0, "meal", 15.0, "glucose")], g0=60.0))

    def exercise(sim):                      # 45 min moderate from minute 30 (section 7.2)
        if 30 <= sim.t < 75:
            sim.f_ex, sim.m_s = 0.012, 1.0 + 0.5 * (sim.t - 30) / 45
        elif sim.t >= 75:
            sim.f_ex, sim.m_s = 0.0, 1.0 + 0.5 * math.exp(-(sim.t - 75) / 360.0)
    table("V12 45 min moderate exercise from minute 30, start 140", run(p, basal, 480, g0=140.0, hook=exercise))

    def dawn(sim):                          # sensitivity -25 % (raised cosine) between minutes 120 and 420
        sim.m_s = 1.0 - 0.25 * 0.5 * (1 - math.cos(2 * math.pi * (sim.t - 120) / 300)) if 120 <= sim.t <= 420 else 1.0
    table("V13 dawn: sensitivity dips 25 % between minutes 120 and 420", run(p, basal, 480, hook=dawn))
    table("V14 mirror core: 30 g + 3 U at 0 (ISF 50, CR 10)",
          run(p, basal, 480, [(0, "meal", 30.0), (0, "bolus", 3.0)], core="mirror", isf=50.0, cr=10.0))
    for name in ("exp-rapid", "exp-ultra-rapid", "bilinear-3h"):
        table(f"V15 mirror core with loop curve {name}: 1 U bolus from 150 (ISF 50)",
              run(replace(p, insulin=name), basal, 480, [(0, "bolus", 1.0)], g0=150.0, core="mirror", isf=50.0))
    for name in ("faster-aspart", "ultra-rapid-lispro"):
        table(f"V16 1 U bolus from 150, insulin {name} (tmaxI {INSULINS[name]:.0f})",
              run(replace(p, tmax_i=INSULINS[name]), basal, 480, [(0, "bolus", 1.0)], g0=150.0))
    # sensor (section 8.2): 24 h on basal with three meals, seed 1
    ev = [(60, "meal", 40.0), (60, "bolus", 4.0), (360, "meal", 60.0), (360, "bolus", 6.0), (720, "meal", 50.0),
          (720, "bolus", 5.0)]
    series = run(p, basal, 1440, ev)
    for seed in (1, 2, 3):
        sensor = Sensor(seed=seed)
        ards = []
        for m in range(5, 1441, 5):
            ards.append(abs(sensor.read(series[m][2]) - series[m][1]) / series[m][1])
        print(f"\nV17 sensor seed {seed}: gain {sensor.gain:.3f} offset {sensor.offset:+.1f}  "
              f"MARD against plasma over 24 h = {100 * sum(ards) / len(ards):.1f} %", end="")
    sensor = Sensor(seed=1)
    print("\nV17 first 12 readings, seed 1: " + " ".join(str(sensor.read(series[m][2])) for m in range(5, 65, 5)))
    rng = Rng(1)
    print("V18 SplitMix64 seed 1, first three u64: " + " ".join(f"{rng.u64():016x}" for _ in range(3)))


def curves():
    marks = [30, 60, 90, 120, 180, 240, 300, 360]
    print("Percent of a bolus's action used up (1 - IOB) by minute\n  curve              peak " +
          "".join(f"{m:>5}" for m in marks))
    for name, fn in CURVES.items():
        peak = max(range(1, 480), key=lambda t: fn(t)[0])
        print(f"  {name:<18} {peak:>4} " + "".join(f"{100 * (1 - fn(m)[1]):5.0f}" for m in marks))
    p = reference_adult()
    print("\nGlucose fall from a 1 U bolus (start 150, against the no-bolus run): time of fastest fall,"
          " percent of the 6 h fall reached by minute\n  patient insulin    fastest " + "".join(f"{m:>5}" for m in marks))
    for label, q in [("tmaxI 42", replace(p, tmax_i=42.0)), ("tmaxI 48", replace(p, tmax_i=48.0)),
                     ("tmaxI 55", p), ("tmaxI 70", replace(p, tmax_i=70.0))]:
        a = run(q, 0.8, 360, [(0, "bolus", 1.0)], g0=150.0)
        b = run(q, 0.8, 360, g0=150.0)
        d = [b[m][1] - a[m][1] for m in range(361)]
        fastest = max(range(1, 361), key=lambda m: d[m] - d[m - 1])
        print(f"  {label:<18} {fastest:>6}  " + "".join(f"{100 * d[m] / d[360]:5.0f}" for m in marks)
              + f"   fall at 6 h {d[360]:.0f} mg/dL")


# ---------------------------------------------------------------------------------------------------------------
# Section 7.6: what the loop is not told. The response of sections 3 to 6 is exact; on top of it sit two seeded
# layers: insulin resistance moving through the day (drift) and things that happen to the person (disturbances).
# One random stream per source, so sources do not disturb each other.
# ---------------------------------------------------------------------------------------------------------------
DRIFT = dict(                                   # at drift = 1
    pattern_depth=0.31,                         # a "low" period's sensitivity is (1 - depth) x a "high" period's
    dawn_mean=0.20, dawn_sd=0.10,               # nightly depth of the 03:00-08:00 sensitivity dip
    sens_fast_sd=0.10, sens_fast_tau=180.0,     # ln M_S, hour to hour (Ornstein-Uhlenbeck)
    sens_slow_sd=0.15, sens_slow_tau=1440.0,    # ln M_S, day to day
)
DEPTH_MAX = 0.60
# Sensitivity by period of the day (morning 04:00-11:00, afternoon 11:00-17:00, evening and night 17:00-04:00),
# h = high, l = low, with the share of people in each class.
PATTERN_CLASSES = (("hhh", 0.10), ("hhl", 0.05), ("hlh", 0.05), ("hll", 0.10), ("lhh", 0.20), ("lhl", 0.20),
                   ("llh", 0.30))
PATTERN_EDGES = (240, 660, 1020)                # minutes after midnight
PATTERN_BLEND = 60                              # minutes over which one period's level passes into the next

# Disturbances at chaos = 1: rate per day, and what a severity of 1 does. Severity is drawn uniformly in `sev` and
# then multiplied by the chaos severity factor; lengths are drawn uniformly in `minutes`.
DISTURBANCES = dict(
    stress=dict(rate=0.4, awake=True, minutes=(60, 180), sev=(0.5, 1.5)),       # M_S x (1 - 0.20 s), M_E x (1 + 0.15 s)
    liver=dict(rate=0.3, awake=False, minutes=(30, 90), sev=(0.5, 1.5)),        # M_E x (1 + 1.00 s), raised-cosine pulse
    illness=dict(rate=0.02, awake=False, minutes=(720, 4320), sev=(0.6, 1.4)),  # M_S x (1 - 0.35 s)
    activity=dict(rate=3.0, awake=True, minutes=(10, 40), sev=(0.5, 1.5)),      # light: F_ex 0.004 s, M_S to 1 + 0.15 s
    exercise=dict(rate=0.15, awake=True, minutes=(20, 60), sev=(0.6, 1.2)),     # moderate: F_ex 0.012 s, M_S to 1 + 0.5 s
    weak_site=dict(rate=0.1, awake=False, minutes=(180, 720), sev=(0.5, 1.5)),  # absorbed fraction x (1 - 0.30 s)
    snack=dict(rate=1.5, awake=True, grams=(3.0, 10.0), kind="fast"),           # carbs nobody entered
    missed_meal=dict(rate=0.15, awake=True, grams=(15.0, 40.0), kind="mixed"),  # a meal nobody entered
)
PER_DOSE = dict(meal_time_cv=0.25, meal_bio_cv=0.20, bolus_cv=0.10, site_cv=0.15, site_days=3.0)
LEVELS = {"off": (0.0, 0.0), "low": (0.5, 0.5), "realistic": (1.0, 1.0), "high": (1.6, 2.0)}     # (drift, chaos)
STREAMS = ["sens_fast", "sens_slow", "pattern", "dawn", "meal", "bolus", "site", "snack", "activity", "stress",
           "counting", "liver", "illness", "exercise", "weak_site", "missed_meal"]


def stream_seed(seed, k):
    """Seed of random stream k: the first output of SplitMix64 started at seed + (k + 1) * 0x632BE59BD9B4E019."""
    return Rng((seed + 0x632BE59BD9B4E019 * (k + 1)) & Rng.M).u64()


def chaos_severity(chaos):
    """The factor chaos puts on every drawn severity and on unannounced grams: 0.75 at 0.5, 1 at 1, 1.5 from 2 up."""
    return min(1.5, 0.5 + 0.5 * chaos)


def daily_pattern(cls, depth):
    """Sensitivity factor for each minute of the day for a class such as 'llh', scaled so that the insulin need
    (1 / factor) averages 1 over the day: the stated basal is right on average and wrong most of the time."""
    level = [1.0 if ch == "h" else 1.0 - depth for ch in cls]           # morning, afternoon, evening and night
    raw = []
    for tod in range(1440):
        period = 0 if PATTERN_EDGES[0] <= tod < PATTERN_EDGES[1] else 1 if PATTERN_EDGES[1] <= tod < PATTERN_EDGES[2] else 2
        v = level[period]
        for i, edge in enumerate(PATTERN_EDGES):                        # blend across each edge
            x = tod - (edge - PATTERN_BLEND / 2.0)
            if 0 <= x < PATTERN_BLEND:
                a, b = level[(i + 2) % 3], level[i]                     # the period before the edge, the one after
                v = a + (b - a) * 0.5 * (1 - math.cos(math.pi * x / PATTERN_BLEND))
        raw.append(v)
    need = sum(1.0 / v for v in raw) / 1440.0
    return [v * need for v in raw]


class Variability:
    """Call tick(sim) once a simulated minute before sim.step(); sim.t = 0 is midnight.

    drift and chaos are the two strengths (0 = that layer off). Any name in DRIFT or PER_DOSE, `pattern` (a class
    name, or 'draw'), and `<disturbance>_rate` can be given on its own."""

    def __init__(self, seed=1, level="realistic", drift=None, chaos=None, pattern="draw", **over):
        d, c = LEVELS[level]
        self.drift = d = d if drift is None else drift
        self.chaos = c = c if chaos is None else chaos
        s = dict(DRIFT, **PER_DOSE)
        s.update({k: v for k, v in over.items() if k in s})
        self.rate = {k: over.get(k + "_rate", v["rate"]) * c for k, v in DISTURBANCES.items()}
        self.s = s
        self.depth = min(DEPTH_MAX, s["pattern_depth"] * d)
        self.dawn_mean, self.dawn_sd = s["dawn_mean"] * min(d, 1.0), s["dawn_sd"] * d
        self.fast_sd, self.slow_sd = s["sens_fast_sd"] * d, s["sens_slow_sd"] * d
        self.sev = chaos_severity(c)
        self.r = {n: Rng(stream_seed(seed, i)) for i, n in enumerate(STREAMS)}
        self.u_fast = self.fast_sd * self.r["sens_fast"].normal()
        self.u_slow = self.slow_sd * self.r["sens_slow"].normal()
        if pattern == "draw":
            u, acc = self.r["pattern"].uniform(), 0.0
            for name, share in PATTERN_CLASSES:
                acc += share
                if u < acc:
                    break
            pattern = name
        self.pattern = pattern
        self.curve = daily_pattern(pattern, self.depth) if self.depth > 0 else None
        self.site = math.exp(s["site_cv"] * c * self.r["site"].normal())
        self.active = []                # disturbances in force: dicts with kind, start, end, sev
        self.log = []                   # every disturbance that started: (minute, kind, minutes or grams, severity)
        self.dawn = 0.0
        self.new_night()

    def new_night(self):
        self.dawn = min(0.45, max(0.0, self.dawn_mean + self.dawn_sd * self.r["dawn"].normal())) if self.drift else 0.0

    @staticmethod
    def _ou(u, sd, tau, rng):
        a = math.exp(-1.0 / tau)
        return u * a + sd * math.sqrt(1 - a * a) * rng.normal()

    def meal_factors(self):
        if not self.chaos:
            return 1.0, 1.0
        r, c = self.r["meal"], self.chaos
        return math.exp(self.s["meal_time_cv"] * c * r.normal()), math.exp(self.s["meal_bio_cv"] * c * r.normal())

    def bolus_factor(self):
        return math.exp(self.s["bolus_cv"] * self.chaos * self.r["bolus"].normal()) if self.chaos else 1.0

    def start(self, kind, sim, minutes=None, sev=None, grams=None):
        """Make a disturbance start now. With no size given it is drawn from the type's own stream."""
        spec, r = DISTURBANCES[kind], self.r[kind]
        if "grams" in spec:
            if grams is None:
                grams = (spec["grams"][0] + (spec["grams"][1] - spec["grams"][0]) * r.uniform()) * self.sev
            sim.meal(grams, spec["kind"], *self.meal_factors())
            self.log.append((sim.t, kind, grams, 1.0))
            return
        if minutes is None:
            minutes = int(spec["minutes"][0] + (spec["minutes"][1] - spec["minutes"][0]) * r.uniform())
        if sev is None:
            sev = (spec["sev"][0] + (spec["sev"][1] - spec["sev"][0]) * r.uniform()) * self.sev
        self.active.append(dict(kind=kind, start=sim.t, end=sim.t + minutes, sev=sev))
        self.log.append((sim.t, kind, minutes, sev))

    @staticmethod
    def _trapezoid(t, start, end, rise, fall):
        """0 to 1 over `rise` minutes from the start, 1 until the end, back to 0 over `fall` minutes after it."""
        if t < start or t >= end + fall:
            return 0.0
        if t < start + rise:
            return (t - start) / rise
        return 1.0 if t < end else 1.0 - (t - end) / fall

    def tick(self, sim):
        s, tod, t = self.s, sim.t % 1440, sim.t
        if self.drift:
            self.u_fast = self._ou(self.u_fast, self.fast_sd, s["sens_fast_tau"], self.r["sens_fast"])
            self.u_slow = self._ou(self.u_slow, self.slow_sd, s["sens_slow_tau"], self.r["sens_slow"])
            if tod == 0 and t > 0:
                self.new_night()
        if self.chaos:
            if t > 0 and t % int(s["site_days"] * 1440) == 0:
                self.site = math.exp(s["site_cv"] * self.chaos * self.r["site"].normal())
            awake = 420 <= tod < 1320                                   # 07:00 to 22:00: 900 minutes
            for kind, spec in DISTURBANCES.items():
                rate = self.rate[kind]
                if rate > 0 and (awake or not spec["awake"]):
                    if self.r[kind].uniform() < rate / (900.0 if spec["awake"] else 1440.0):
                        self.start(kind, sim)
        dawn = self.dawn * 0.5 * (1 - math.cos(2 * math.pi * (tod - 180) / 300)) if 180 <= tod <= 480 else 0.0
        m_s = math.exp(self.u_fast + self.u_slow) * (1 - dawn) * (self.curve[tod] if self.curve else 1.0)
        m_e, f_ex, absorb, keep = 1.0, 0.0, 1.0, []
        for a in self.active:
            kind, t0, t1, sev = a["kind"], a["start"], a["end"], a["sev"]
            if kind == "stress":
                e = self._trapezoid(t, t0, t1, 10, 20)
                m_s, m_e, alive = m_s * (1 - 0.20 * sev * e), m_e * (1 + 0.15 * sev * e), t < t1 + 20
            elif kind == "liver":
                e = 0.5 * (1 - math.cos(2 * math.pi * (t - t0) / (t1 - t0))) if t < t1 else 0.0
                m_e, alive = m_e * (1 + 1.00 * sev * e), t < t1
            elif kind == "illness":
                e = self._trapezoid(t, t0, t1, 180, 360)
                m_s, alive = m_s * (1 - 0.35 * sev * e), t < t1 + 360
            elif kind in ("activity", "exercise"):                      # section 7.2: light, moderate
                fex, top, tau = (0.004, 0.15, 180.0) if kind == "activity" else (0.012, 0.5, 360.0)
                if t < t1:
                    f_ex += fex * sev
                    gain = top * sev * (t - t0) / (t1 - t0)
                else:
                    gain = top * sev * math.exp(-(t - t1) / tau)
                m_s, alive = m_s * (1 + gain), t < t1 or gain > 0.005
            else:                                                       # weak_site
                e = self._trapezoid(t, t0, t1, 30, 30)
                absorb, alive = absorb * (1 - 0.30 * sev * e), t < t1 + 30
            if alive:
                keep.append(a)
        self.active = keep
        sim.m_s, sim.m_e, sim.f_ex, sim.absorb, sim.tmax_mult = m_s, m_e, f_ex, absorb, self.site


def open_loop_days(p, basal, isf, cr, days, level, seed, meals=True, counting=False, var_out=None, **over):
    """Section 9.3: a person on a pump with the right settings and no loop.

    counting=True adds a human carb-counting error to each meal bolus: counted = eaten * exp(N(-0.083, 0.25^2)).
    Returns (plasma, interstitial) mg/dL per minute."""
    sim = Sim(p, basal)
    var = Variability(seed=seed, level=level, **over)
    if var_out is not None:
        var_out.append(var)
    count = var.r["counting"]
    out, inter, last_bolus, last_treat = [], [], -999, -999
    for _ in range(days * 1440):
        tod = sim.t % 1440
        if meals and tod in (450, 750, 1110):
            grams = {450: 45.0, 750: 60.0, 1110: 70.0}[tod]
            sim.meal(grams, "mixed", *var.meal_factors())
            counted = grams * math.exp(-0.083 + 0.25 * count.normal()) if counting else grams
            sim.bolus((counted / cr + max(0.0, (sim.g - 110.0) / isf)) * var.bolus_factor())
            last_bolus = sim.t
        elif meals and sim.g > 220.0 and sim.t - last_bolus >= 180:      # a correction, at most every 3 h
            sim.bolus((sim.g - 120.0) / isf * var.bolus_factor())
            last_bolus = sim.t
        if sim.g < 65.0 and sim.t - last_treat >= 20:                    # treat a low with 15 g
            sim.meal(15.0, "glucose", *var.meal_factors())
            last_treat = sim.t
        var.tick(sim)
        sim.step()
        out.append(sim.g)
        inter.append(sim.c)
    return out, inter


def stats(g, inter=None, sensor_seed=1):
    n = len(g)
    mean = sum(g) / n
    sd = math.sqrt(sum((x - mean) ** 2 for x in g) / n)
    frac = lambda f: 100.0 * sum(1 for x in g if f(x)) / n
    roc = [abs(g[i] - g[i - 5]) / 5.0 for i in range(5, n, 5)]
    rb = lambda lo, hi: 100.0 * sum(1 for r in roc if lo <= r < hi) / len(roc)
    night_sd, six, dawn = [], [], []
    for d in range(n // 1440):
        seg = g[d * 1440:d * 1440 + 360]
        m = sum(seg) / len(seg)
        night_sd.append(math.sqrt(sum((x - m) ** 2 for x in seg) / len(seg)))
        six.append(g[d * 1440 + 360])
        dawn.append(sum(g[d * 1440 + 360:d * 1440 + 480]) / 120.0 - sum(g[d * 1440 + 60:d * 1440 + 180]) / 120.0)
    m6 = sum(six) / len(six)
    s_cv = s_roc_sd = s_fast = 0.0
    if inter:                                   # the sensor's view: readings every 5 min, rates over 15 min
        sensor = Sensor(seed=sensor_seed)
        r = [sensor.read(inter[i]) for i in range(4, n, 5)]
        rm = sum(r) / len(r)
        s_cv = 100 * math.sqrt(sum((x - rm) ** 2 for x in r) / len(r)) / rm
        r15 = [(r[i] - r[i - 3]) / 15.0 for i in range(3, len(r))]
        s_roc_sd = math.sqrt(sum(x * x for x in r15) / len(r15))
        s_fast = 100.0 * sum(1 for x in r15 if abs(x) > 1.8) / len(r15)
    return dict(s_cv=s_cv, s_roc_sd=s_roc_sd, s_fast=s_fast, mean=mean, sd=sd, cv=100 * sd / mean, tir=frac(lambda x: 70 <= x <= 180),
                below70=frac(lambda x: x < 70), below54=frac(lambda x: x < 54), above180=frac(lambda x: x > 180),
                above250=frac(lambda x: x > 250), roc_lt1=rb(0, 1), roc_1_2=rb(1, 2), roc_2_3=rb(2, 3),
                roc_gt3=rb(3, 99), roc_sd=math.sqrt(sum(r * r for r in roc) / len(roc)),
                night_sd=sum(night_sd) / len(night_sd), six_mean=m6, dawn=sum(dawn) / len(dawn),
                six_sd=math.sqrt(sum((x - m6) ** 2 for x in six) / len(six)))


def variability(days=28, seeds=(1, 2, 3, 4, 5)):
    p = reference_adult()
    head = ("setting      seed  mean   SD   CV%  TIR% <70% <54% >180% >250% | |ROC| <1  1-2  2-3   >3 %  rocSD | "
            "night SD  06:00 mean/SD  dawn rise | sensor: CV%  15-min rate SD  %>1.8")

    def line(label, seed, g, inter):
        st = stats(g, inter, sensor_seed=seed)
        print(f"{label:<12} {seed:>4} {st['mean']:5.0f} {st['sd']:4.0f} {st['cv']:5.1f} {st['tir']:5.1f} "
              f"{st['below70']:4.1f} {st['below54']:4.1f} {st['above180']:5.1f} {st['above250']:5.1f} |"
              f"      {st['roc_lt1']:5.1f} {st['roc_1_2']:4.1f} {st['roc_2_3']:4.1f} {st['roc_gt3']:4.1f}  "
              f"{st['roc_sd']:5.2f} | {st['night_sd']:7.1f}  {st['six_mean']:6.0f} / {st['six_sd']:<3.0f}  "
              f"{st['dawn']:+5.0f}     | {st['s_cv']:11.1f} {st['s_roc_sd']:15.2f} {st['s_fast']:6.1f}", flush=True)

    for meals, counting, levels, title in (
            (True, False, ("off", "low", "realistic", "high"),
             "S1 open-loop days: three meals, boluses, corrections, lows treated; carbs counted exactly"),
            (True, True, ("realistic",), "S1h the same with a human carb-counting error"),
            (False, False, ("off", "low", "realistic", "high"),
             "S2 fasting: basal only, no meals, no boluses (lows still treated)")):
        print(f"\n{title}; {days} days per seed\n{head}")
        for level in levels:
            for seed in (seeds if level != "off" else seeds[:1]):
                line(level, seed, *open_loop_days(p, 0.80, 50.0, 10.0, days, level, seed, meals, counting))
    print(f"\nS2 fasting, one layer at a time; {days} days per seed\n{head}")
    for label, kw in (("drift only", dict(drift=1.0, chaos=0.0)), ("chaos only", dict(drift=0.0, chaos=1.0)),
                      ("walks only", dict(drift=1.0, chaos=0.0, pattern="hhh", dawn_mean=0.0, dawn_sd=0.0)),
                      ("pattern only", dict(drift=1.0, chaos=0.0, dawn_mean=0.0, dawn_sd=0.0, sens_fast_sd=0.0,
                                            sens_slow_sd=0.0))):
        for seed in seeds:
            line(label, seed, *open_loop_days(p, 0.80, 50.0, 10.0, days, "realistic", seed, False, **kw))
    print("\nS2 dawn effect, realistic: mean 06:00-08:00 glucose with the dawn source on minus the same seed with it "
          "off (dawn_mean=0, dawn_sd=0)")
    for seed in seeds:
        on, _ = open_loop_days(p, 0.80, 50.0, 10.0, days, "realistic", seed, False)
        off, _ = open_loop_days(p, 0.80, 50.0, 10.0, days, "realistic", seed, False, dawn_mean=0.0, dawn_sd=0.0)
        m = lambda g: sum(sum(g[d * 1440 + 360:d * 1440 + 480]) for d in range(days)) / (120.0 * days)
        print(f"  seed {seed}: {m(on) - m(off):+.0f} mg/dL", flush=True)
    print(f"\nWhat was drawn at realistic, S2, {days} days: the daily pattern class and the number of disturbances")
    for seed in seeds:
        box = []
        open_loop_days(p, 0.80, 50.0, 10.0, days, "realistic", seed, False, var_out=box)
        counts = {}
        for (_, kind, _, _) in box[0].log:
            counts[kind] = counts.get(kind, 0) + 1
        print(f"  seed {seed}: pattern {box[0].pattern}; " + ", ".join(f"{k} {counts.get(k, 0)}" for k in DISTURBANCES),
              flush=True)
    sim = Sim(p, 0.80)
    var = Variability(seed=1, level="realistic")
    row = []
    for _ in range(1440):
        var.tick(sim)
        sim.step()
        if sim.t % 60 == 0:
            row.append(f"{sim.g:.0f}")
    print("\nS3 one fasting day, realistic, seed 1, hourly plasma mg/dL from 01:00:\n  " + " ".join(row))


def disturbances():
    """Section 7.6: what each disturbance does by itself. Reference adult, fasting at 100 on 0.8 U/h, no loop, no
    randomness: the disturbance starts at minute 60 with the stated length and severity."""
    p = reference_adult()
    print("Each disturbance alone: reference adult, fasting at 100 mg/dL on 0.8 U/h, no loop; starts at minute 60")
    print("disturbance            length  severity | peak change mg/dL   at minute | change at +2 h  +4 h  +8 h  +12 h")
    cases = [("stress", 120, 1.0, None), ("stress", 120, 1.5, None), ("liver", 60, 1.0, None), ("liver", 60, 1.5, None),
             ("illness", 1440, 1.0, None), ("activity", 30, 1.0, None), ("exercise", 45, 1.0, None),
             ("weak_site", 480, 1.0, None), ("weak_site", 480, 1.5, None), ("snack", None, None, 6.5),
             ("snack", None, None, 15.0), ("missed_meal", None, None, 30.0)]
    for kind, minutes, sev, grams in cases:
        sim = Sim(p, 0.80)
        var = Variability(seed=1, level="off")
        g = []
        for _ in range(60 + 1440):
            if sim.t == 60:
                var.start(kind, sim, minutes=minutes, sev=sev, grams=grams)
            var.tick(sim)
            sim.step()
            g.append(sim.g - 100.0)
        peak = max(g, key=abs)
        size = f"{minutes:>4} min  {sev:>5.1f}   " if grams is None else f"{grams:>5.1f} g          "
        at = lambda h: g[60 + h * 60 - 1]
        print(f"{kind:<20} {size} | {peak:+10.0f}       {g.index(peak) + 1 - 60:>8} | "
              f"{at(2):+8.0f} {at(4):+6.0f} {at(8):+5.0f} {at(12):+6.0f}", flush=True)
    print("\nThe daily pattern alone (depth 0.31, no dawn, no walks): sensitivity factor by period and fasting glucose "
          "on the flat basal, third day")
    print("class share | morning afternoon evening+night | glucose min-max mg/dL, at 08:00 / 14:00 / 22:00 / 03:00")
    for cls, share in PATTERN_CLASSES:
        curve = daily_pattern(cls, DRIFT["pattern_depth"])
        sim = Sim(p, 0.80)
        var = Variability(seed=1, level="off", drift=1.0, pattern=cls, dawn_mean=0.0, dawn_sd=0.0, sens_fast_sd=0.0,
                          sens_slow_sd=0.0)
        g = []
        for _ in range(3 * 1440):
            var.tick(sim)
            sim.step()
            g.append(sim.g)
        day = g[2 * 1440:]
        print(f"{cls}   {share:4.2f}  | {curve[450]:6.2f} {curve[840]:8.2f} {curve[1320]:10.2f}     | "
              f"{min(day):.0f}-{max(day):.0f}, {day[480]:.0f} / {day[840]:.0f} / {day[1320]:.0f} / {day[180]:.0f}",
              flush=True)


PRESETS = {  # name: (weight kg, basal U/h, ISF mg/dL/U, CR g/U)
    "adult-average": (70, 0.80, 50, 10),
    "adult-sensitive": (60, 0.45, 90, 16),
    "adult-resistant": (100, 1.80, 22, 5),
    "adult-high-dose": (110, 3.00, 12, 3),
    "teen": (55, 1.00, 40, 8),
    "child": (30, 0.40, 150, 18),
}


def presets():
    for name, (w, b, i, c) in PRESETS.items():
        p = fit(w, b, i, c)
        flag = "" if (EGP0_RANGE[0] + 1e-4 < p.egp0 < EGP0_RANGE[1] - 1e-4 and
                      VG_RANGE[0] + 1e-3 < p.vg < VG_RANGE[1] - 1e-3) else "  AT A BOUND"
        print(f"{name:<16} {w:>4} kg {b:>5} U/h ISF {i:>4} CR {c:>3} -> ks={p.ks:.4f} egp0={p.egp0:.4f} "
              f"vg={p.vg:.3f}  achieved ISF {correction_test(p, b):.1f} CR {meal_test(p, b):.1f}{flag}", flush=True)


def main():
    global REF_EGP0, REF_VG
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--curves", action="store_true")
    ap.add_argument("--presets", action="store_true")
    ap.add_argument("--variability", action="store_true", help="statistics of the drift and chaos levels; minutes")
    ap.add_argument("--disturbances", action="store_true", help="each disturbance and daily pattern alone")
    ap.add_argument("--refit", action="store_true", help="fit the reference adult again before the validation run")
    ap.add_argument("--csv")
    ap.add_argument("--scenario", default="bolus1u", choices=["bolus1u", "carbs30", "basal", "suspend"])
    a = ap.parse_args()
    if a.refit:
        q = fit(70.0, 0.80, 50.0, 10.0)
        REF_EGP0, REF_VG = q.egp0, q.vg
        print(f"refit: egp0={q.egp0:.5f} vg={q.vg:.4f} ks={q.ks:.5f}")
    if a.curves:
        curves()
    elif a.presets:
        presets()
    elif a.variability:
        variability()
    elif a.disturbances:
        disturbances()
    elif a.csv:
        sc = {"bolus1u": dict(events=[(0, "bolus", 1.0)], g0=150.0), "carbs30": dict(events=[(0, "meal", 30.0)]),
              "basal": dict(), "suspend": dict(basal_changes=[(0, 0.0)])}[a.scenario]
        with open(a.csv, "w", encoding="utf-8") as fh:
            fh.write("minute,plasma_mgdl,interstitial_mgdl\n")
            for (t, g, c) in run(reference_adult(), 0.8, 480, **sc):
                fh.write(f"{t},{g:.2f},{c:.2f}\n")
    else:
        validation()


if __name__ == "__main__":
    main()
