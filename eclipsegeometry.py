# -*- coding: utf-8 -*-
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Besselian-element geometry of a solar eclipse on the Earth's surface.

The shadow axis, the penumbral and umbral cones and the hour angle of the
axis are derived from Swiss Ephemeris apparent geocentric Sun and Moon
positions (``swe_calc_ut``) and apparent sidereal time (``swe_sidtime``), so
delta T is applied by Swiss Ephemeris itself.  The elements are evaluated on
a 15-minute node grid and interpolated with piecewise cubic Lagrange
polynomials in UT.  The Earth is the WGS84 ellipsoid.

Conventions follow the Explanatory Supplement and Meeus, "Elements of Solar
Eclipses": the fundamental plane passes through the Earth's centre normal to
the shadow axis, x/y/l1/l2 are in equatorial Earth radii, the time of maximum
eclipse for an observer is the instant of least distance from the axis, and
the magnitude is the fraction of the solar diameter covered.  The horizon is
the Earth's limb as seen along the shadow axis (no refraction, no lunar limb
profile, sea-level observer).

A point whose maximum falls at instant ``t`` lies where its offset from the
axis is perpendicular to the shadow's motion relative to the observer, at
a distance fixed by the curve (|L2| for the umbral limits, L1 for the
penumbral limits, L1 - m (L1 + L2) for a magnitude curve).  ``axis_point``
solves that for the bearing; ``trace`` sweeps a parameter and
``continue_curve`` follows an implicit curve F(p, s) = 0 through folds.
This module is pure Python (no numpy) and safe for the WASM daemon.
"""

from __future__ import annotations

from dataclasses import dataclass
import math
from typing import Callable, Optional

import astrology


AU_KM = 149597870.7
EARTH_EQUATORIAL_KM = 6378.137
EARTH_B = 0.99664719  # polar / equatorial radius (WGS84)
EARTH_E2 = 1.0 - EARTH_B * EARTH_B
K_PENUMBRA = 0.2725076  # lunar radius in Earth radii, penumbral contacts (NASA)
K_UMBRA = 0.2722810  # lunar radius in Earth radii, umbral contacts (NASA)
SUN_RADIUS_EARTH = (959.63 / 206264.806247) * AU_KM / EARTH_EQUATORIAL_KM
NODE_STEP_DAYS = 15.0 / 1440.0
CURVE_STEP_DAYS = 2.0 / 1440.0
MAX_LAT_STEP_DEG = 2.0
MAX_LON_STEP_DEG = 5.0
DENSIFY_DEPTH = 8
BISECT_ITERATIONS = 14

_SEFLG = astrology.SEFLG_SWIEPH | astrology.SEFLG_EQUATORIAL

# (param, lon, lat): param is UT Julian day for time-traced curves, or the
# signed axis-offset fraction for isochrones.
CurvePoint = tuple[float, float, float]
Run = list[CurvePoint]


class EclipseGeometryError(Exception):
    pass


@dataclass(frozen=True)
class Elements:
    t: float
    x: float
    y: float
    d: float
    mu: float
    l1: float
    l2: float
    tf1: float
    tf2: float
    dx: float
    dy: float
    dd: float
    dmu: float
    sd: float
    cd: float

    def big_l1(self, zeta: float) -> float:
        return self.l1 - zeta * self.tf1

    def big_l2(self, zeta: float) -> float:
        return self.l2 - zeta * self.tf2


def _normalize_lon(lon: float) -> float:
    value = (float(lon) + 180.0) % 360.0 - 180.0
    return 180.0 if value == -180.0 else value


def _position(t: float, body: int) -> tuple[float, float, float]:
    _serr, xx = astrology.swe_calc_ut(float(t), body, _SEFLG)
    if not xx or len(xx) < 3 or not all(math.isfinite(float(v)) for v in xx[:3]):
        raise EclipseGeometryError("Swiss Ephemeris returned no position.")
    return math.radians(float(xx[0])), math.radians(float(xx[1])), float(xx[2])


def _raw_elements(t: float) -> tuple[float, ...]:
    """x, y, d, mu, l1, l2, tan f1, tan f2 at UT ``t`` (radians for d, mu)."""
    a_s, d_s, r_s = _position(t, astrology.SE_SUN)
    a_m, d_m, r_m = _position(t, astrology.SE_MOON)
    scale = AU_KM / EARTH_EQUATORIAL_KM
    r_s *= scale
    r_m *= scale
    sun = (r_s * math.cos(d_s) * math.cos(a_s), r_s * math.cos(d_s) * math.sin(a_s), r_s * math.sin(d_s))
    moon = (r_m * math.cos(d_m) * math.cos(a_m), r_m * math.cos(d_m) * math.sin(a_m), r_m * math.sin(d_m))
    g = (sun[0] - moon[0], sun[1] - moon[1], sun[2] - moon[2])
    g_len = math.sqrt(g[0] ** 2 + g[1] ** 2 + g[2] ** 2)
    a_ax = math.atan2(g[1], g[0])
    d_ax = math.asin(g[2] / g_len)
    ha = a_m - a_ax
    x = r_m * math.cos(d_m) * math.sin(ha)
    y = r_m * (math.sin(d_m) * math.cos(d_ax) - math.cos(d_m) * math.sin(d_ax) * math.cos(ha))
    z = r_m * (math.sin(d_m) * math.sin(d_ax) + math.cos(d_m) * math.cos(d_ax) * math.cos(ha))
    sin_f1 = (SUN_RADIUS_EARTH + K_PENUMBRA) / g_len
    sin_f2 = (SUN_RADIUS_EARTH - K_UMBRA) / g_len
    tf1 = sin_f1 / math.sqrt(1.0 - sin_f1 * sin_f1)
    tf2 = sin_f2 / math.sqrt(1.0 - sin_f2 * sin_f2)
    l1 = (z + K_PENUMBRA / sin_f1) * tf1
    l2 = (z - K_UMBRA / sin_f2) * tf2
    mu = math.radians(float(astrology.swe_sidtime(float(t))) * 15.0) - a_ax
    return x, y, d_ax, mu, l1, l2, tf1, tf2


def _lagrange(u: float) -> tuple[tuple[float, ...], tuple[float, ...]]:
    """Cubic Lagrange weights and their u-derivatives for nodes -1, 0, 1, 2."""
    u2 = u * u
    u3 = u2 * u
    w = (
        -(u3 - 3.0 * u2 + 2.0 * u) / 6.0,
        (u3 - 2.0 * u2 - u + 2.0) / 2.0,
        -(u3 - u2 - 2.0 * u) / 2.0,
        (u3 - u) / 6.0,
    )
    dw = (
        -(3.0 * u2 - 6.0 * u + 2.0) / 6.0,
        (3.0 * u2 - 4.0 * u - 1.0) / 2.0,
        -(3.0 * u2 - 2.0 * u - 2.0) / 2.0,
        (3.0 * u2 - 1.0) / 6.0,
    )
    return w, dw


class BesselianElements:
    """Interpolated Besselian elements over ``[start, end]`` (UT)."""

    def __init__(self, start: float, end: float, step: float = NODE_STEP_DAYS):
        self.step = float(step)
        self.t0 = float(start) - 2.0 * self.step
        count = int(math.ceil((float(end) - self.t0) / self.step)) + 3
        self.nodes = [_raw_elements(self.t0 + i * self.step) for i in range(count)]
        # Unwrap mu so interpolation never crosses a 2 pi jump.
        mu_prev = None
        for i, row in enumerate(self.nodes):
            mu = row[3]
            if mu_prev is not None:
                while mu - mu_prev > math.pi:
                    mu -= 2.0 * math.pi
                while mu - mu_prev < -math.pi:
                    mu += 2.0 * math.pi
            self.nodes[i] = row[:3] + (mu,) + row[4:]
            mu_prev = mu
        self.start = self.t0 + self.step
        self.end = self.t0 + (count - 2) * self.step

    def at(self, t: float) -> Elements:
        t = float(t)
        pos = (t - self.t0) / self.step
        i = int(math.floor(pos))
        i = max(1, min(len(self.nodes) - 3, i))
        w, dw = _lagrange(pos - i)
        rows = self.nodes[i - 1:i + 3]
        val = [sum(w[k] * rows[k][j] for k in range(4)) for j in range(8)]
        der = [sum(dw[k] * rows[k][j] for k in range(4)) / self.step for j in range(4)]
        return Elements(
            t=t, x=val[0], y=val[1], d=val[2], mu=val[3], l1=val[4], l2=val[5],
            tf1=val[6], tf2=val[7], dx=der[0], dy=der[1], dd=der[2], dmu=der[3],
            sd=math.sin(val[2]), cd=math.cos(val[2]),
        )


# -- fundamental plane <-> Earth ------------------------------------------------

def surface_zeta(el: Elements, xi: float, eta: float) -> tuple[float, float]:
    """Sunward ellipsoid point above (xi, eta): (zeta, discriminant).

    A negative discriminant means (xi, eta) lies outside the Earth's limb;
    zeta is then the limb value, clamped.
    """
    s, c = el.sd, el.cd
    q = 1.0 / (EARTH_B * EARTH_B)
    a2 = c * c + q * s * s
    b2 = 2.0 * eta * s * c * (q - 1.0)
    c2 = eta * eta * (s * s + q * c * c) - (1.0 - xi * xi)
    disc = b2 * b2 - 4.0 * a2 * c2
    return (-b2 + math.sqrt(max(disc, 0.0))) / (2.0 * a2), disc


def to_geo(el: Elements, xi: float, eta: float, zeta: float) -> tuple[float, float]:
    """Geodetic (lon east, lat) in degrees of a surface point."""
    a = xi
    b = zeta * el.cd - eta * el.sd
    z = eta * el.cd + zeta * el.sd
    hour_angle = math.atan2(a, b)
    lat = math.degrees(math.atan2(z, EARTH_B * EARTH_B * math.hypot(a, b)))
    lon = _normalize_lon(math.degrees(hour_angle - el.mu))
    return lon, max(-90.0, min(90.0, lat))


def fundamental(el: Elements, lon: float, lat: float) -> tuple[float, float, float]:
    """(xi, eta, zeta) of a sea-level observer at geodetic lon/lat (degrees)."""
    phi = math.radians(lat)
    u = math.atan(EARTH_B * math.tan(phi))
    rho_sin = EARTH_B * math.sin(u)
    rho_cos = math.cos(u)
    h = el.mu + math.radians(lon)
    xi = rho_cos * math.sin(h)
    eta = rho_sin * el.cd - rho_cos * math.cos(h) * el.sd
    zeta = rho_sin * el.sd + rho_cos * math.cos(h) * el.cd
    return xi, eta, zeta


def observer_rates(el: Elements, xi: float, eta: float, zeta: float) -> tuple[float, float, float]:
    """Time derivatives (per day) of an Earth-fixed observer's xi, eta, zeta."""
    dxi = el.dmu * (zeta * el.cd - eta * el.sd)
    deta = el.dmu * xi * el.sd - el.dd * zeta
    dzeta = -el.dmu * xi * el.cd + el.dd * eta
    return dxi, deta, dzeta


def limb_rho1(el: Elements) -> float:
    return math.sqrt(1.0 - EARTH_E2 * el.cd * el.cd)


# -- local circumstances --------------------------------------------------------

@dataclass(frozen=True)
class LocalMaximum:
    jd_ut: float
    magnitude: float
    distance: float
    zeta: float


def magnitude_at(el: Elements, xi: float, eta: float, zeta: float) -> float:
    big_l1 = el.big_l1(zeta)
    big_l2 = el.big_l2(zeta)
    delta = math.hypot(el.x - xi, el.y - eta)
    return (big_l1 - delta) / (big_l1 + big_l2)


def local_maximum(bessel: BesselianElements, lon: float, lat: float, t_guess: float) -> LocalMaximum:
    """Time (least axis distance), magnitude and zeta of maximum at a place."""
    t = float(t_guess)
    for _ in range(20):
        el = bessel.at(t)
        xi, eta, zeta = fundamental(el, lon, lat)
        dxi, deta, _dz = observer_rates(el, xi, eta, zeta)
        u, v = el.x - xi, el.y - eta
        du, dv = el.dx - dxi, el.dy - deta
        step = (u * du + v * dv) / (du * du + dv * dv)
        t -= step
        if abs(step) < 1e-9:
            break
    el = bessel.at(t)
    xi, eta, zeta = fundamental(el, lon, lat)
    return LocalMaximum(t, magnitude_at(el, xi, eta, zeta), math.hypot(el.x - xi, el.y - eta), zeta)


# -- solver: the point of maximum at instant t at a given axis distance ---------

def _relative_velocity(el: Elements, xi: float, eta: float, zeta: float) -> tuple[float, float]:
    dxi, deta, _dz = observer_rates(el, xi, eta, zeta)
    return el.dx - dxi, el.dy - deta


def offset_place(
    el: Elements,
    theta: float,
    target: Callable[[Elements, float], float],
) -> tuple[float, float, float, float, float]:
    """Point at signed axis distance ``target`` along bearing ``theta``.

    Returns (g, xi, eta, zeta, disc).  ``g`` is the component of the
    shadow's velocity relative to the observer along the offset bearing; it
    is zero where the observer's maximum falls at ``el.t``.
    """
    st, ct = math.sin(theta), math.cos(theta)
    zeta, disc = surface_zeta(el, el.x, el.y)
    xi, eta = el.x, el.y
    for _ in range(3):
        dist = target(el, zeta)
        xi = el.x + dist * st
        eta = el.y + dist * ct
        zeta, disc = surface_zeta(el, xi, eta)
    a, b = _relative_velocity(el, xi, eta, zeta)
    return st * a + ct * b, xi, eta, zeta, disc


def axis_point(
    el: Elements,
    side: float,
    target: Callable[[Elements, float], float],
) -> Optional[tuple[float, float, float, float]]:
    """Surface point whose maximum falls at ``el.t``: (xi, eta, zeta, theta).

    It lies at distance ``target(el, zeta)`` from the axis on the ``side``
    (+1 left of the shadow's motion relative to the observer, -1 right), at
    the bearing theta where the axis offset is perpendicular to the relative
    motion.  This is the root nearest the bearing perpendicular to the
    motion at the axis (the main branch); near the limb a second root can
    fold back, which the continuation tracer follows.  Returns None when the
    point is beyond the limb (maximum with the Sun below the horizon) or the
    target distance is negative.
    """
    zeta0, disc0 = surface_zeta(el, el.x, el.y)
    if target(el, zeta0) <= 0.0:
        if target(el, zeta0) < 0.0 or disc0 < 0.0:
            return None
        a, b = _relative_velocity(el, el.x, el.y, zeta0)
        return el.x, el.y, zeta0, math.atan2(-side * b, side * a)

    def g_at(theta: float) -> float:
        return offset_place(el, theta, target)[0]

    a, b = _relative_velocity(el, el.x, el.y, zeta0)
    theta = math.atan2(-side * b, side * a)
    for _ in range(3):
        _g, xi, eta, zeta, _d = offset_place(el, theta, target)
        a, b = _relative_velocity(el, xi, eta, zeta)
        theta = math.atan2(-side * b, side * a)
    width = 0.02
    lo, hi = theta - width, theta + width
    g_lo, g_hi = g_at(lo), g_at(hi)
    while (g_lo > 0.0) == (g_hi > 0.0):
        width *= 3.0
        if width > 1.6:
            return None
        lo, hi = theta - width, theta + width
        g_lo, g_hi = g_at(lo), g_at(hi)
    root = _illinois(g_at, lo, hi, g_lo, g_hi)
    _g, xi, eta, zeta, disc = offset_place(el, root, target)
    if disc < 0.0:
        return None
    return xi, eta, zeta, root


def _illinois(fn: Callable[[float], float], lo: float, hi: float, f_lo: float, f_hi: float) -> float:
    """Bracketed regula falsi (Illinois variant)."""
    kept = 0
    mid = 0.5 * (lo + hi)
    for _ in range(60):
        mid = hi - f_hi * (hi - lo) / (f_hi - f_lo) if f_hi != f_lo else 0.5 * (lo + hi)
        f_mid = fn(mid)
        if f_mid == 0.0:
            return mid
        if (f_mid > 0.0) == (f_hi > 0.0):
            hi, f_hi = mid, f_mid
            if kept == -1:
                f_lo *= 0.5
            kept = -1
        else:
            lo, f_lo = mid, f_mid
            if kept == 1:
                f_hi *= 0.5
            kept = 1
        if abs(hi - lo) < 1e-12:
            break
    return mid


def target_umbra(el: Elements, zeta: float) -> float:
    return abs(el.big_l2(zeta))


def target_penumbra(el: Elements, zeta: float) -> float:
    return el.big_l1(zeta)


def target_center(_el: Elements, _zeta: float) -> float:
    return 0.0


def target_magnitude(magnitude: float) -> Callable[[Elements, float], float]:
    def target(el: Elements, zeta: float) -> float:
        big_l1 = el.big_l1(zeta)
        return big_l1 - magnitude * (big_l1 + el.big_l2(zeta))
    return target


def target_fraction(fraction: float) -> Callable[[Elements, float], float]:
    """Signed fraction of L1 (negative values lie on the opposite bearing)."""
    def target(el: Elements, zeta: float) -> float:
        return fraction * el.big_l1(zeta)
    return target


# -- tracing --------------------------------------------------------------------

def _lon_step(a: float, b: float) -> float:
    return abs(_normalize_lon(b - a))


def _needs_split(a: CurvePoint, b: CurvePoint) -> bool:
    return _lon_step(a[1], b[1]) > MAX_LON_STEP_DEG or abs(b[2] - a[2]) > MAX_LAT_STEP_DEG


def _densify(fn: Callable[[float], Optional[tuple[float, float]]], run: Run) -> list[Run]:
    out: list[Run] = []
    current: Run = [run[0]]

    def fill(a: CurvePoint, b: CurvePoint, depth: int) -> None:
        nonlocal current
        if depth > 0 and _needs_split(a, b):
            mid_p = 0.5 * (a[0] + b[0])
            value = fn(mid_p)
            if value is None:
                out.append(current)
                current = [b]
                return
            mid = (mid_p, value[0], value[1])
            fill(a, mid, depth - 1)
            fill(mid, b, depth - 1)
            return
        if _lon_step(a[1], b[1]) > 30.0 or abs(b[2] - a[2]) > 10.0:
            # A residual jump is a pass over a pole: break the line there.
            out.append(current)
            current = [b]
            return
        current.append(b)

    for a, b in zip(run, run[1:]):
        fill(a, b, DENSIFY_DEPTH)
    out.append(current)
    return [r for r in out if len(r) >= 2]


def _edge(fn, invalid_p: float, valid_p: float) -> Optional[CurvePoint]:
    best = None
    for _ in range(BISECT_ITERATIONS):
        mid = 0.5 * (invalid_p + valid_p)
        value = fn(mid)
        if value is None:
            invalid_p = mid
        else:
            valid_p = mid
            best = (mid, value[0], value[1])
    return best


def trace(
    fn: Callable[[float], Optional[tuple[float, float]]],
    start: float,
    end: float,
    step: float,
    *,
    densify: bool = True,
) -> list[Run]:
    """Trace ``fn(param) -> (lon, lat) | None`` into continuous runs.

    Run ends are bisected onto the validity boundary; long steps are
    densified, and passes over a pole split the run.
    """
    count = max(2, int(math.ceil((end - start) / step)))
    runs: list[Run] = []
    current: Run = []
    prev_p: Optional[float] = None
    for i in range(count + 1):
        p = start + (end - start) * i / count
        value = fn(p)
        if value is not None:
            if not current and prev_p is not None:
                edge = _edge(fn, prev_p, p)
                if edge is not None:
                    current.append(edge)
            current.append((p, value[0], value[1]))
        elif current:
            edge = _edge(fn, p, current[-1][0])
            if edge is not None:
                current.append(edge)
            runs.append(current)
            current = []
        prev_p = p
    if current:
        runs.append(current)
    runs = [r for r in runs if len(r) >= 2]
    if densify:
        runs = [piece for r in runs for piece in _densify(fn, r)]
    return runs


def split_jumps(run: Run) -> list[Run]:
    """Split a run where a residual step jumps (a pass over a pole)."""
    out: list[Run] = []
    current: Run = [run[0]] if run else []
    for a, b in zip(run, run[1:]):
        if _lon_step(a[1], b[1]) > 30.0 or abs(b[2] - a[2]) > 10.0:
            if len(current) >= 2:
                out.append(current)
            current = [b]
        else:
            current.append(b)
    if len(current) >= 2:
        out.append(current)
    return out


# -- pseudo-arclength continuation of F(p, s) = 0 -----------------------------

@dataclass(frozen=True)
class Implicit:
    """A curve F(p, s) = 0 traced in the (p, s) plane.

    ``p`` is the curve's parameter (UT, or an offset fraction) scaled by
    ``p_scale`` for step control; ``s`` is an angle in radians.  ``point``
    maps (p, s) to (lon, lat); ``valid`` says whether the point is on the
    drawable part of the curve.
    """

    F: Callable[[float, float], float]
    point: Callable[[float, float], tuple[float, float]]
    valid: Callable[[float, float], bool]
    p_lo: float
    p_hi: float
    p_scale: float
    h_max: float = 0.04
    h_min: float = 1e-6


def _gradient(curve: Implicit, p: float, s: float) -> tuple[float, float]:
    eps = 1e-6
    dp = eps * curve.p_scale
    fp = (curve.F(p + dp, s) - curve.F(p - dp, s)) / (2.0 * eps)
    fs = (curve.F(p, s + eps) - curve.F(p, s - eps)) / (2.0 * eps)
    return fp, fs


def _tangent(curve: Implicit, p: float, s: float) -> Optional[tuple[float, float]]:
    fp, fs = _gradient(curve, p, s)
    norm = math.hypot(fp, fs)
    if norm == 0.0 or not math.isfinite(norm):
        return None
    return -fs / norm, fp / norm


def _correct(curve: Implicit, p: float, s: float) -> Optional[tuple[float, float]]:
    fp, fs = _gradient(curve, p, s)
    n2 = fp * fp + fs * fs
    if n2 == 0.0 or not math.isfinite(n2):
        return None
    tol = 1e-10 * math.sqrt(n2)
    for _ in range(8):
        f = curve.F(p, s)
        if abs(f) <= tol:
            return p, s
        k = f / n2
        p -= k * fp * curve.p_scale
        s -= k * fs
    return (p, s) if abs(curve.F(p, s)) <= 1e3 * tol else None


def _correct_fixed_p(curve: Implicit, p: float, s: float) -> Optional[float]:
    for _ in range(12):
        eps = 1e-6
        f = curve.F(p, s)
        fs = (curve.F(p, s + eps) - curve.F(p, s - eps)) / (2.0 * eps)
        if fs == 0.0 or not math.isfinite(fs):
            return None
        step = f / fs
        s -= step
        if abs(step) < 1e-11:
            return s
    return s if abs(curve.F(p, s)) < 1e-6 else None


def _march(curve: Implicit, p: float, s: float, direction: float) -> Run:
    """Follow the curve from (p, s) in ``direction`` of increasing p."""
    tangent = _tangent(curve, p, s)
    out: Run = []
    if tangent is None:
        return out
    if tangent[0] * direction < 0.0:
        tangent = (-tangent[0], -tangent[1])
    lon, lat = curve.point(p, s)
    out.append((p, lon, lat))
    start = (p, s)
    h = curve.h_max * 0.25
    for _ in range(3000):
        pred_p = p + h * tangent[0] * curve.p_scale
        pred_s = s + h * tangent[1]
        cand = _correct(curve, pred_p, pred_s)
        moved_back = cand is not None and (
            ((cand[0] - p) / curve.p_scale) * tangent[0] + (cand[1] - s) * tangent[1] <= 0.0
        )
        if cand is None or moved_back:
            if h > curve.h_min:
                h *= 0.5
                continue
            break
        cp, cs = cand
        if not (curve.p_lo <= cp <= curve.p_hi):
            bound = curve.p_hi if cp > curve.p_hi else curve.p_lo
            edge_s = _correct_fixed_p(curve, bound, s + (cs - s) * (bound - p) / (cp - p))
            if edge_s is not None and curve.valid(bound, edge_s):
                lon, lat = curve.point(bound, edge_s)
                out.append((bound, lon, lat))
            break
        if not curve.valid(cp, cs):
            # Halve toward the boundary: near the limb the curve can fold
            # back within a tiny step, and a long step lands beyond the limb.
            if h > curve.h_min:
                h *= 0.5
                continue
            break
        lon, lat = curve.point(cp, cs)
        prev = out[-1]
        jump = _lon_step(prev[1], lon) > MAX_LON_STEP_DEG or abs(lat - prev[2]) > MAX_LAT_STEP_DEG
        if jump and h > curve.h_min:
            h *= 0.5
            continue
        out.append((cp, lon, lat))
        new_tangent = _tangent(curve, cp, cs)
        if new_tangent is None:
            break
        if new_tangent[0] * tangent[0] + new_tangent[1] * tangent[1] < 0.0:
            new_tangent = (-new_tangent[0], -new_tangent[1])
        p, s, tangent = cp, cs, new_tangent
        if len(out) > 8 and abs(p - start[0]) / curve.p_scale + abs(s - start[1]) < 0.5 * h:
            break  # closed loop
        if not jump:
            h = min(h * 1.5, curve.h_max)
    return out


def continue_curve(curve: Implicit, seeds: list[tuple[float, float]]) -> list[Run]:
    """Trace every branch of ``curve`` reached from ``seeds`` (p, s).

    Each seed is followed both ways to the validity boundary or the
    parameter range; seeds already on a traced branch are skipped.
    """
    runs: list[Run] = []
    traced: list[tuple[float, float]] = []
    for seed in seeds:
        settled = _settle(curve, *seed)
        if settled is None:
            continue
        p0, s0 = settled
        if any(abs(p0 - tp) / curve.p_scale + abs(_wrap(s0 - ts)) < 0.03 for tp, ts in traced):
            continue
        back = _march_with_s(curve, p0, s0, -1.0, traced)
        fwd = _march_with_s(curve, p0, s0, 1.0, traced)
        run = list(reversed(back)) + fwd[1:]
        for piece in split_jumps(run):
            runs.append(piece)
    return runs


def _settle(curve: Implicit, p: float, s: float) -> Optional[tuple[float, float]]:
    """Move an approximate seed onto the curve and inside its valid part
    (seeds taken on the horizon sit exactly on the validity boundary)."""
    found = _correct(curve, p, s)
    if found is not None and curve.valid(*found):
        return found
    tangent = _tangent(curve, p, s)
    if tangent is None:
        return None
    for h in (1e-5, 1e-4, 1e-3, 1e-2):
        for sign in (1.0, -1.0):
            found = _correct(curve, p + sign * h * tangent[0] * curve.p_scale, s + sign * h * tangent[1])
            if found is not None and curve.valid(*found):
                return found
    return None


def _wrap(angle: float) -> float:
    return (angle + math.pi) % (2.0 * math.pi) - math.pi


def _march_with_s(curve: Implicit, p0: float, s0: float, direction: float, traced: list) -> Run:
    """``_march`` that also records the (p, s) of every point for seed dedupe."""
    recorded: list[tuple[float, float]] = []
    original = curve.point

    def point(p: float, s: float) -> tuple[float, float]:
        recorded.append((p, s))
        return original(p, s)

    run = _march(Implicit(curve.F, point, curve.valid, curve.p_lo, curve.p_hi, curve.p_scale,
                          curve.h_max, curve.h_min), p0, s0, direction)
    traced.extend(recorded)
    return run
