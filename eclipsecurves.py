# -*- coding: utf-8 -*-
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Curve families of a solar eclipse map (NASA/Espenak global figure).

Built on the Besselian elements of ``eclipsegeometry``: central line,
umbral/antumbral limits and outlines, curves of constant maximum magnitude,
penumbral limits, isochrones of maximum, the sunrise/sunset curves, the
contacts P1-P4, greatest eclipse and the sub-solar point.

Curves of maximum (limits, magnitude curves, isochrones, maximum on the
horizon) fold back near the limb, where an observer's motion along the
shadow axis changes fastest, so they are followed by pseudo-arclength
continuation instead of a plain parameter sweep.  Pure Python.
"""

from __future__ import annotations

from dataclasses import dataclass, field
import math
from typing import Callable, Optional

import astrology
from eclipsegeometry import (
    BesselianElements,
    CurvePoint,
    EclipseGeometryError,
    Elements,
    Implicit,
    Run,
    axis_point,
    continue_curve,
    fundamental,
    observer_rates,
    offset_place,
    surface_zeta,
    target_fraction,
    target_magnitude,
    target_penumbra,
    target_umbra,
    to_geo,
    trace,
    limb_rho1,
    _normalize_lon,
    _position,
    _relative_velocity,
    BISECT_ITERATIONS,
    CURVE_STEP_DAYS,
    EARTH_E2,
    EARTH_EQUATORIAL_KM,
)

__all__ = ["Contact", "EclipseGeometry", "EclipseGeometryError", "compute_eclipse_geometry"]

MAGNITUDE_LEVELS = (0.2, 0.4, 0.6, 0.8)
RISE_SET_PHASES = (
    "begins_at_sunrise", "ends_at_sunrise", "max_at_sunrise",
    "begins_at_sunset", "ends_at_sunset", "max_at_sunset",
)
OUTLINE_INTERVALS_MIN = (1, 2, 3, 4, 5, 6, 10, 12, 15, 20, 30, 60)
OUTLINE_MAX_COUNT = 20
OUTLINE_VERTICES = 72
ISOCHRONE_MINUTES = 30
SEED_STEP_DAYS = 6.0 / 1440.0
HOUR = 1.0 / 24.0


@dataclass
class Contact:
    name: str
    jd_ut: float
    lon: float
    lat: float


@dataclass
class EclipseGeometry:
    jd_ge: float
    gamma: float
    ge_lon: float
    ge_lat: float
    magnitude: float
    obscuration: float
    central: bool
    width_km: Optional[float]
    delta_t_seconds: float
    subsolar: tuple[float, float]
    center: list[Run] = field(default_factory=list)
    limits: dict[str, list[Run]] = field(default_factory=dict)
    path_north: list[list[float]] = field(default_factory=list)
    path_south: list[list[float]] = field(default_factory=list)
    outlines: list[tuple[float, list[list[float]]]] = field(default_factory=list)
    outline_interval_min: int = 0
    magnitude_isolines: list[tuple[float, str, list[Run]]] = field(default_factory=list)
    penumbra_limits: dict[str, list[Run]] = field(default_factory=dict)
    isochrones: list[tuple[float, list[Run]]] = field(default_factory=list)
    rise_set: dict[str, list[Run]] = field(default_factory=dict)
    contacts: list[Contact] = field(default_factory=list)


class _Eclipse:
    def __init__(self, bessel: BesselianElements, start: float, end: float, step: float):
        self.bessel = bessel
        self.start = start
        self.end = end
        self.step = float(step)
        self._cache: dict[float, Elements] = {}
        self.horizon_runs: dict[str, list[Run]] = {}

    def el(self, t: float) -> Elements:
        found = self._cache.get(t)
        if found is None:
            found = self.bessel.at(t)
            if len(self._cache) < 50000:
                self._cache[t] = found
        return found

    # curves of maximum at a fixed axis distance, traced in (t, theta) -------
    def maximum_curve(self, side: float, target) -> list[Run]:
        def F(t: float, theta: float) -> float:
            return offset_place(self.el(t), theta, target)[0]

        def point(t: float, theta: float) -> tuple[float, float]:
            el = self.el(t)
            _g, xi, eta, zeta, _d = offset_place(el, theta, target)
            return to_geo(el, xi, eta, zeta)

        def valid(t: float, theta: float) -> bool:
            el = self.el(t)
            _g, _xi, _eta, zeta, disc = offset_place(el, theta, target)
            return disc >= 0.0 and target(el, zeta) >= 0.0

        seeds = []
        for t in _grid(self.start, self.end, SEED_STEP_DAYS):
            found = axis_point(self.el(t), side, target)
            if found is not None:
                seeds.append((t, found[3]))

        # Branches that exist only near the limb end on the horizon curve,
        # where the axis distance there equals the target.
        def key(el: Elements, xi: float, eta: float, zeta: float) -> float:
            return math.hypot(el.x - xi, el.y - eta) - target(el, zeta)

        for t, xi, eta, _zeta in self._horizon_crossings(key, side):
            el = self.el(t)
            seeds.append((t, math.atan2(xi - el.x, eta - el.y)))
        curve = Implicit(F, point, valid, self.start, self.end, HOUR)
        return continue_curve(curve, seeds)

    def _interpolated(self, a: CurvePoint, b: CurvePoint, f: float) -> tuple[float, float, float, float]:
        t = a[0] + (b[0] - a[0]) * f
        lon = a[1] + _normalize_lon(b[1] - a[1]) * f
        lat = a[2] + (b[2] - a[2]) * f
        return (t,) + fundamental(self.el(t), _normalize_lon(lon), lat)

    def _horizon_crossings(self, key, side: Optional[float] = None) -> list[tuple[float, float, float, float]]:
        """Points on the maximum-on-horizon curves where ``key`` changes sign.

        ``side`` keeps only points on that side of the relative motion.
        """
        out = []
        for runs in self.horizon_runs.values():
            for run in runs:
                prev = None
                for point in run:
                    el = self.el(point[0])
                    xi, eta, zeta = fundamental(el, point[1], point[2])
                    a, b = _relative_velocity(el, xi, eta, zeta)
                    here_side = 1.0 if (a * (eta - el.y) - b * (xi - el.x)) > 0.0 else -1.0
                    value = key(el, xi, eta, zeta)
                    if prev is not None and (value > 0.0) != (prev[0] > 0.0) and here_side == prev[2]:
                        if side is None or here_side == side:
                            out.append(self._interpolated(prev[1], point, prev[0] / (prev[0] - value)))
                    prev = (value, point, here_side)
        return out

    def center_line(self) -> list[Run]:
        def fn(t: float) -> Optional[tuple[float, float]]:
            el = self.el(t)
            zeta, disc = surface_zeta(el, el.x, el.y)
            if disc < 0.0:
                return None
            return to_geo(el, el.x, el.y, zeta)

        return trace(fn, self.start, self.end, self.step)

    # isochrones: fixed t, traced in (signed fraction of L1, theta) ----------
    def isochrone(self, t: float) -> list[Run]:
        el = self.el(t)

        def F(f: float, theta: float) -> float:
            return offset_place(el, theta, target_fraction(f))[0]

        def point(f: float, theta: float) -> tuple[float, float]:
            _g, xi, eta, zeta, _d = offset_place(el, theta, target_fraction(f))
            return to_geo(el, xi, eta, zeta)

        def valid(f: float, theta: float) -> bool:
            return offset_place(el, theta, target_fraction(f))[4] >= 0.0

        seeds = []
        for k in range(-19, 20, 2):
            f = k / 20.0
            side = 1.0 if f > 0.0 else -1.0
            found = axis_point(el, side, target_fraction(abs(f)))
            if found is not None:
                seeds.append((f, found[3] if f > 0.0 else found[3] + math.pi))
        for _t, xi, eta, zeta in self._horizon_crossings(lambda e, *_a: e.t - t):
            dist = math.hypot(xi - el.x, eta - el.y)
            seeds.append((dist / el.big_l1(zeta), math.atan2(xi - el.x, eta - el.y)))
        curve = Implicit(F, point, valid, -1.0, 1.0, 1.0)
        return continue_curve(curve, seeds)

    # maximum on the horizon: limb points of maximum, traced in (t, E) -------
    def _limb(self, el: Elements, e: float) -> tuple[float, float, float]:
        xi = math.sin(e)
        eta = limb_rho1(el) * math.cos(e)
        zeta, _disc = surface_zeta(el, xi, eta)
        return xi, eta, zeta

    def _limb_g(self, t: float, e: float) -> float:
        el = self.el(t)
        xi, eta, zeta = self._limb(el, e)
        a, b = _relative_velocity(el, xi, eta, zeta)
        return (el.x - xi) * a + (el.y - eta) * b

    def _limb_in_penumbra(self, t: float, e: float) -> bool:
        el = self.el(t)
        xi, eta, zeta = self._limb(el, e)
        return math.hypot(el.x - xi, el.y - eta) <= el.big_l1(zeta)

    def max_on_horizon_curves(self) -> dict[str, list[Run]]:
        def point(t: float, e: float) -> tuple[float, float]:
            el = self.el(t)
            return to_geo(el, *self._limb(el, e))

        seeds = []
        samples = 90
        for t in _grid(self.start, self.end, SEED_STEP_DAYS):
            prev_e = None
            prev_g = 0.0
            for k in range(samples + 1):
                e = 2.0 * math.pi * k / samples
                g = self._limb_g(t, e)
                if prev_e is not None and (g > 0.0) != (prev_g > 0.0):
                    root = _bisect(lambda x, t=t: self._limb_g(t, x), prev_e, e, prev_g)
                    if self._limb_in_penumbra(t, root):
                        seeds.append((t, root))
                prev_e, prev_g = e, g
        curve = Implicit(self._limb_g, point, self._limb_in_penumbra, self.start, self.end, HOUR)
        curves: dict[str, list[Run]] = {}
        for run in continue_curve(curve, seeds):
            for name, piece in _split_points(run, self._horizon_phase):
                curves.setdefault(name, []).append(piece)
        return curves

    def _horizon_phase(self, point: CurvePoint) -> str:
        el = self.el(point[0])
        xi, eta, zeta = fundamental(el, point[1], point[2])
        _dxi, _deta, dzeta = observer_rates(el, xi, eta, zeta)
        return "max_at_sunrise" if dzeta > 0.0 else "max_at_sunset"

    # contacts ---------------------------------------------------------------
    def nearest_limb(self, el: Elements) -> tuple[float, float, bool]:
        """Nearest limb point to the axis: (xi, eta, axis_inside)."""
        rho1 = limb_rho1(el)
        x, y = el.x, el.y
        e = math.atan2(x, y / rho1)
        for _ in range(8):
            se, ce = math.sin(e), math.cos(e)
            f1 = 2.0 * ((se - x) * ce - (rho1 * ce - y) * rho1 * se)
            f2 = 2.0 * (ce * ce - (se - x) * se + rho1 * rho1 * se * se - (rho1 * ce - y) * rho1 * ce)
            if abs(f2) < 1e-15:
                break
            e -= f1 / f2
        inside = x * x + (y / rho1) ** 2 < 1.0
        return math.sin(e), rho1 * math.cos(e), inside

    def signed_limb_distance(self, t: float) -> tuple[float, Elements, float, float]:
        el = self.el(t)
        xi, eta, inside = self.nearest_limb(el)
        dist = math.hypot(el.x - xi, el.y - eta)
        return (-dist if inside else dist), el, xi, eta

    def contacts(self) -> list[Contact]:
        def h_outer(t: float) -> float:
            s, el, _xi, _eta = self.signed_limb_distance(t)
            return s - el.l1

        def h_inner(t: float) -> float:
            s, el, _xi, _eta = self.signed_limb_distance(t)
            return s + el.l1

        found: list[Contact] = []
        for fn, names in ((h_outer, ("P1", "P4")), (h_inner, ("P2", "P3"))):
            roots = _roots(fn, self.start, self.end, 2.0 / 1440.0)
            if len(roots) < 2:
                continue
            for name, t in ((names[0], roots[0]), (names[1], roots[-1])):
                _s, el, xi, eta = self.signed_limb_distance(t)
                zeta, _disc = surface_zeta(el, xi, eta)
                lon, lat = to_geo(el, xi, eta, zeta)
                found.append(Contact(name, t, lon, lat))
        found.sort(key=lambda c: c.name)
        return found

    # eclipse begins / ends on the horizon -----------------------------------
    def limb_intersection(self, t: float, branch: float) -> Optional[tuple[float, float, float, Elements]]:
        el = self.el(t)
        rho1 = limb_rho1(el)
        cx, cy = el.x, el.y / rho1
        d0 = math.hypot(cx, cy)
        r = el.l1
        if d0 <= 0.0:
            return None
        cos_a = (1.0 + d0 * d0 - r * r) / (2.0 * d0)
        if cos_a > 1.0 or cos_a < -1.0:
            return None
        e = math.atan2(cx, cy) + branch * math.acos(cos_a)
        x, y = el.x, el.y
        for _ in range(8):
            se, ce = math.sin(e), math.cos(e)
            f = (se - x) ** 2 + (rho1 * ce - y) ** 2 - r * r
            df = 2.0 * (se - x) * ce - 2.0 * (rho1 * ce - y) * rho1 * se
            if abs(df) < 1e-12:
                break
            e -= f / df
        se, ce = math.sin(e), math.cos(e)
        if abs((se - x) ** 2 + (rho1 * ce - y) ** 2 - r * r) > 1e-8:
            return None
        xi, eta = se, rho1 * ce
        zeta, _disc = surface_zeta(el, xi, eta)
        return xi, eta, zeta, el

    def rise_set_phase(self, t: float, branch: float) -> Optional[str]:
        found = self.limb_intersection(t, branch)
        if found is None:
            return None
        xi, eta, zeta, el = found
        dxi, deta, dzeta = observer_rates(el, xi, eta, zeta)
        approach = (el.x - xi) * (el.dx - dxi) + (el.y - eta) * (el.dy - deta)
        when = "begins" if approach < 0.0 else "ends"
        horizon = "sunrise" if dzeta > 0.0 else "sunset"
        return "%s_at_%s" % (when, horizon)

    def rise_set_curves(self) -> dict[str, list[Run]]:
        curves: dict[str, list[Run]] = {}
        for branch in (1.0, -1.0):
            def fn(t: float, branch: float = branch) -> Optional[tuple[float, float]]:
                found = self.limb_intersection(t, branch)
                if found is None:
                    return None
                xi, eta, zeta, el = found
                return to_geo(el, xi, eta, zeta)

            def phase(t: float, branch: float = branch) -> Optional[str]:
                return self.rise_set_phase(t, branch)

            for run in trace(fn, self.start, self.end, self.step):
                for name, piece in _split_by_phase(run, fn, phase):
                    curves.setdefault(name, []).append(piece)
        return curves

    # umbra outline ------------------------------------------------------------
    def umbra_outline(self, t: float) -> Optional[list[list[float]]]:
        """Umbra/antumbra outline on the surface at ``t``, clipped at the limb.

        Needs the axis on the Earth; vertices beyond the limb are pulled in
        along their bearing to the limb.
        """
        el = self.el(t)
        zeta_c, disc_c = surface_zeta(el, el.x, el.y)
        if disc_c < 0.0:
            return None
        ring = []
        for k in range(OUTLINE_VERTICES):
            q = 2.0 * math.pi * k / OUTLINE_VERTICES
            sq, cq = math.sin(q), math.cos(q)
            zeta = zeta_c
            xi, eta = el.x, el.y
            for _ in range(4):
                radius = abs(el.big_l2(zeta))
                xi = el.x + radius * sq
                eta = el.y + radius * cq
                zeta, disc = surface_zeta(el, xi, eta)
            if disc < 0.0:
                lo, hi = 0.0, radius
                for _ in range(30):
                    mid = 0.5 * (lo + hi)
                    if surface_zeta(el, el.x + mid * sq, el.y + mid * cq)[1] >= 0.0:
                        lo = mid
                    else:
                        hi = mid
                xi, eta = el.x + lo * sq, el.y + lo * cq
                zeta, _disc = surface_zeta(el, xi, eta)
            lon, lat = to_geo(el, xi, eta, zeta)
            ring.append([lon, lat])
        ring.append(list(ring[0]))
        return ring


def _grid(start: float, end: float, step: float) -> list[float]:
    count = max(2, int(math.ceil((end - start) / step)))
    return [start + (end - start) * i / count for i in range(count + 1)]


def _bisect(fn: Callable[[float], float], a: float, b: float, fa: float) -> float:
    for _ in range(40):
        mid = 0.5 * (a + b)
        fm = fn(mid)
        if (fm > 0.0) == (fa > 0.0):
            a, fa = mid, fm
        else:
            b = mid
    return 0.5 * (a + b)


def _roots(fn: Callable[[float], float], start: float, end: float, step: float) -> list[float]:
    roots = []
    times = _grid(start, end, step)
    prev_t = times[0]
    prev_v = fn(prev_t)
    for t in times[1:]:
        v = fn(t)
        if (prev_v > 0.0) != (v > 0.0):
            roots.append(_bisect(fn, prev_t, t, prev_v))
        prev_t, prev_v = t, v
    return roots


def _split_points(run: Run, phase: Callable[[CurvePoint], str]) -> list[tuple[str, Run]]:
    pieces: list[tuple[str, Run]] = []
    current: Run = []
    current_phase: Optional[str] = None
    for point in run:
        p = phase(point)
        if current_phase is not None and p != current_phase:
            current.append(point)
            if len(current) >= 2:
                pieces.append((current_phase, current))
            current = []
        current_phase = p
        current.append(point)
    if current_phase is not None and len(current) >= 2:
        pieces.append((current_phase, current))
    return pieces


def _split_by_phase(run: Run, fn, phase) -> list[tuple[str, Run]]:
    pieces: list[tuple[str, Run]] = []
    current: Run = []
    current_phase: Optional[str] = None
    for point in run:
        p = phase(point[0])
        if p is None:
            continue
        if current_phase is None:
            current_phase = p
        if p != current_phase and current:
            a, b = current[-1][0], point[0]
            for _ in range(BISECT_ITERATIONS):
                mid = 0.5 * (a + b)
                if phase(mid) == current_phase:
                    a = mid
                else:
                    b = mid
            value = fn(a)
            joint = (a, value[0], value[1]) if value is not None else current[-1]
            if value is not None:
                current.append(joint)
            if len(current) >= 2:
                pieces.append((current_phase, current))
            current = [joint]
            current_phase = p
        current.append(point)
    if current_phase is not None and len(current) >= 2:
        pieces.append((current_phase, current))
    return pieces


def _ecef(lon: float, lat: float) -> tuple[float, float, float]:
    phi = math.radians(lat)
    lam = math.radians(lon)
    n = EARTH_EQUATORIAL_KM / math.sqrt(1.0 - EARTH_E2 * math.sin(phi) ** 2)
    return (
        n * math.cos(phi) * math.cos(lam),
        n * math.cos(phi) * math.sin(lam),
        n * (1.0 - EARTH_E2) * math.sin(phi),
    )


def _obscuration(magnitude: float, ratio: float) -> float:
    """Fraction of the solar disc area covered (Sun radius 1, Moon ``ratio``)."""
    if magnitude <= 0.0:
        return 0.0
    sep = 1.0 + ratio - 2.0 * magnitude
    if sep <= abs(1.0 - ratio):
        return 1.0 if ratio >= 1.0 else ratio * ratio
    if sep >= 1.0 + ratio:
        return 0.0
    r1, r2 = 1.0, ratio
    a1 = r1 * r1 * math.acos((sep * sep + r1 * r1 - r2 * r2) / (2.0 * sep * r1))
    a2 = r2 * r2 * math.acos((sep * sep + r2 * r2 - r1 * r1) / (2.0 * sep * r2))
    a3 = 0.5 * math.sqrt(max(0.0, (-sep + r1 + r2) * (sep + r1 - r2) * (sep - r1 + r2) * (sep + r1 + r2)))
    return (a1 + a2 - a3) / math.pi


def _golden_min(fn: Callable[[float], float], a: float, b: float, tol: float = 1e-7) -> float:
    phi = (math.sqrt(5.0) - 1.0) / 2.0
    c = b - phi * (b - a)
    d = a + phi * (b - a)
    fc, fd = fn(c), fn(d)
    while b - a > tol:
        if fc < fd:
            b, d, fd = d, c, fc
            c = b - phi * (b - a)
            fc = fn(c)
        else:
            a, c, fc = c, d, fd
            d = a + phi * (b - a)
            fd = fn(d)
    return 0.5 * (a + b)


def _outline_interval(span_minutes: float) -> int:
    for interval in OUTLINE_INTERVALS_MIN:
        if span_minutes / interval <= OUTLINE_MAX_COUNT:
            return interval
    return OUTLINE_INTERVALS_MIN[-1]


def round_times(start: float, end: float, interval_min: int) -> list[float]:
    """UT instants on round multiples of ``interval_min`` minutes in (start, end)."""
    if not (math.isfinite(start) and math.isfinite(end)):
        return []
    step = interval_min / 1440.0
    # Julian days begin at noon, so UT midnight is JD n + 0.5.
    k = int(math.ceil((start - 0.5) / step))
    out = []
    while True:
        t = 0.5 + k * step
        if t >= end:
            return out
        if t > start:
            out.append(t)
        k += 1


def compute_eclipse_geometry(
    jd_max: float,
    jd_begin: float,
    jd_end: float,
    step_days: float = CURVE_STEP_DAYS,
) -> EclipseGeometry:
    """Full surface geometry of the solar eclipse around ``jd_max`` (UT).

    ``jd_begin``/``jd_end`` are approximate penumbral first/last contacts
    (Swiss Ephemeris ``swe_sol_eclipse_when_glob`` tret[2]/tret[3]).
    """
    margin = 20.0 / 1440.0
    start, end = float(jd_begin) - margin, float(jd_end) + margin
    bessel = BesselianElements(start - margin, end + margin)
    ecl = _Eclipse(bessel, start, end, step_days)

    def gamma2(t: float) -> float:
        el = bessel.at(t)
        return el.x * el.x + el.y * el.y

    jd_ge = _golden_min(gamma2, jd_max - 0.03, jd_max + 0.03)
    el_ge = bessel.at(jd_ge)
    gamma = math.copysign(math.hypot(el_ge.x, el_ge.y), el_ge.y)

    zeta_c, disc_c = surface_zeta(el_ge, el_ge.x, el_ge.y)
    if disc_c >= 0.0:
        xi_g, eta_g, zeta_g = el_ge.x, el_ge.y, zeta_c
    else:
        xi_g, eta_g, _inside = ecl.nearest_limb(el_ge)
        zeta_g, _ = surface_zeta(el_ge, xi_g, eta_g)
    ge_lon, ge_lat = to_geo(el_ge, xi_g, eta_g, zeta_g)
    big_l1 = el_ge.big_l1(zeta_g)
    big_l2 = el_ge.big_l2(zeta_g)
    ratio = (big_l1 - big_l2) / (big_l1 + big_l2)
    delta = math.hypot(el_ge.x - xi_g, el_ge.y - eta_g)
    in_core = delta <= abs(big_l2)
    fraction = (big_l1 - delta) / (big_l1 + big_l2)
    # NASA convention: inside the umbra/antumbra the magnitude is the ratio
    # of apparent diameters; elsewhere the fraction of the diameter covered.
    magnitude = ratio if in_core else fraction

    # Side +1 is left of the relative motion; the shadow moves east, so left
    # is north unless the motion at greatest eclipse says otherwise.
    a_ge, _b_ge = _relative_velocity(el_ge, xi_g, eta_g, zeta_g)
    north = 1.0 if a_ge >= 0.0 else -1.0
    sides = {"north": north, "south": -north}

    sun_ra, sun_dec, _r = _position(jd_ge, astrology.SE_SUN)
    gast = float(astrology.swe_sidtime(jd_ge)) * 15.0
    subsolar = (_normalize_lon(math.degrees(sun_ra) - gast), math.degrees(sun_dec))

    geo = EclipseGeometry(
        jd_ge=jd_ge, gamma=gamma, ge_lon=ge_lon, ge_lat=ge_lat, magnitude=magnitude,
        obscuration=_obscuration(fraction, ratio), central=disc_c >= 0.0 and in_core,
        width_km=None, delta_t_seconds=float(astrology.swe_deltat(jd_ge)) * 86400.0,
        subsolar=subsolar,
    )

    ecl.horizon_runs = ecl.max_on_horizon_curves()
    geo.center = ecl.center_line()
    for name, side in sides.items():
        geo.limits[name] = ecl.maximum_curve(side, target_umbra)
        geo.penumbra_limits[name] = ecl.maximum_curve(side, target_penumbra)
    for level in MAGNITUDE_LEVELS:
        for name, side in sides.items():
            runs = ecl.maximum_curve(side, target_magnitude(level))
            if runs:
                geo.magnitude_isolines.append((level, name, runs))

    _build_path(geo, ecl, sides)
    _build_outlines(geo, ecl)

    geo.contacts = ecl.contacts()
    first = min((c.jd_ut for c in geo.contacts if c.name == "P1"), default=start)
    last = max((c.jd_ut for c in geo.contacts if c.name == "P4"), default=end)
    for t in round_times(first, last, ISOCHRONE_MINUTES):
        runs = ecl.isochrone(t)
        if runs:
            geo.isochrones.append((t, runs))

    geo.rise_set = ecl.rise_set_curves()
    geo.rise_set.update(ecl.horizon_runs)
    return geo


def _unwrapped(run: Run) -> Run:
    out: Run = [run[0]]
    for p in run[1:]:
        lon = p[1]
        while lon - out[-1][1] > 180.0:
            lon -= 360.0
        while lon - out[-1][1] < -180.0:
            lon += 360.0
        out.append((p[0], lon, p[2]))
    return out


def _split_core(run: Run) -> tuple[Run, Run, Run]:
    """(head, core, tail): the core runs from the earliest to the latest
    instant; head and tail are the fold-backs at the limb."""
    i_min = min(range(len(run)), key=lambda i: run[i][0])
    i_max = max(range(len(run)), key=lambda i: run[i][0])
    if i_min > i_max:
        run = list(reversed(run))
        i_min, i_max = len(run) - 1 - i_min, len(run) - 1 - i_max
    core: Run = []
    for p in run[i_min:i_max + 1]:
        if not core or p[0] > core[-1][0]:
            core.append(p)
    return run[:i_min], core, run[i_max + 1:]


def _at_time(core: Run, t: float) -> list[float]:
    if t <= core[0][0]:
        return [core[0][1], core[0][2]]
    if t >= core[-1][0]:
        return [core[-1][1], core[-1][2]]
    lo, hi = 0, len(core) - 1
    while hi - lo > 1:
        mid = (lo + hi) // 2
        if core[mid][0] <= t:
            lo = mid
        else:
            hi = mid
    a, b = core[lo], core[hi]
    f = (t - a[0]) / (b[0] - a[0])
    return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f]


def _paired_limits(north: Run, south: Run) -> tuple[list[list[float]], list[list[float]]]:
    """Index-matched north/south limit vertices paired at equal instants of
    maximum; fold-backs at the limb fan from the other limit's end."""
    n_head, n_core, n_tail = _split_core(_unwrapped(north))
    s_head, s_core, s_tail = _split_core(_unwrapped(south))
    if len(n_core) < 2 or len(s_core) < 2:
        return [], []
    times = sorted({p[0] for p in n_core} | {p[0] for p in s_core})
    n_pre = [[p[1], p[2]] for p in n_head]
    s_pre = [[p[1], p[2]] for p in s_head]
    n_post = [[p[1], p[2]] for p in n_tail]
    s_post = [[p[1], p[2]] for p in s_tail]
    pre = max(len(n_pre), len(s_pre))
    post = max(len(n_post), len(s_post))
    n_start, s_start = _at_time(n_core, times[0]), _at_time(s_core, times[0])
    n_end, s_end = _at_time(n_core, times[-1]), _at_time(s_core, times[-1])
    left = [(n_pre[0] if n_pre else n_start)] * (pre - len(n_pre)) + n_pre
    right = [(s_pre[0] if s_pre else s_start)] * (pre - len(s_pre)) + s_pre
    for t in times:
        left.append(_at_time(n_core, t))
        right.append(_at_time(s_core, t))
    left += n_post + [(n_post[-1] if n_post else n_end)] * (post - len(n_post))
    right += s_post + [(s_post[-1] if s_post else s_end)] * (post - len(s_post))
    norm = lambda c: [_normalize_lon(c[0]), c[1]]  # noqa: E731
    return [norm(c) for c in left], [norm(c) for c in right]


def _build_path(geo: EclipseGeometry, ecl: _Eclipse, sides: dict[str, float]) -> None:
    north_runs = geo.limits.get("north") or []
    south_runs = geo.limits.get("south") or []
    if not north_runs or not south_runs:
        return
    geo.path_north, geo.path_south = _paired_limits(max(north_runs, key=len), max(south_runs, key=len))

    # Width perpendicular to the ground track at greatest eclipse.
    el = ecl.el(geo.jd_ge)
    pn = axis_point(el, sides["north"], target_umbra)
    ps = axis_point(el, sides["south"], target_umbra)
    if pn is None or ps is None:
        return
    a = _ecef(*to_geo(el, *pn[:3]))
    b = _ecef(*to_geo(el, *ps[:3]))
    sep = [b[i] - a[i] for i in range(3)]
    centre = []
    for dt in (-1.0 / 1440.0, 1.0 / 1440.0):
        e = ecl.el(geo.jd_ge + dt)
        zeta, disc = surface_zeta(e, e.x, e.y)
        if disc >= 0.0:
            centre.append(_ecef(*to_geo(e, e.x, e.y, zeta)))
    if len(centre) == 2:
        track = [centre[1][i] - centre[0][i] for i in range(3)]
        norm = math.sqrt(sum(v * v for v in track))
        if norm > 0.0:
            along = sum(sep[i] * track[i] for i in range(3)) / norm
            sep = [sep[i] - along * track[i] / norm for i in range(3)]
    geo.width_km = math.sqrt(sum(v * v for v in sep))


def _build_outlines(geo: EclipseGeometry, ecl: _Eclipse) -> None:
    if not geo.center:
        return
    first = min(run[0][0] for run in geo.center)
    last = max(run[-1][0] for run in geo.center)
    interval = _outline_interval((last - first) * 1440.0)
    geo.outline_interval_min = interval
    for t in round_times(first, last, interval):
        ring = ecl.umbra_outline(t)
        if ring is not None:
            geo.outlines.append((t, ring))
