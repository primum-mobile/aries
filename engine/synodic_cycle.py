# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Solar synodic-cycle event finder for planetary-return stepping.

The planetary-return chart remains the normal return-to-natal-longitude mode.
This module supplies the separate Sun-planet cycle points used when a return
document is stepped with Shift+Arrow: stations, greatest elongations, heliacal
first/last visibility, Sun conjunctions, and outer-planet oppositions.

Visibility events come from the heliacal entry point
(``heliacal_events.range_events``) for the chart's phasis mode and the chart's
place and time zone. They are the events the search, the Synodic list, the
Phasis table, the chart overlay and the inspector show. Mercury to Saturn
have visibility events. Uranus, Neptune and Pluto have none. See
doc/heliacal-unification-plan.md, "Step 5 result".
"""
from __future__ import annotations

import dataclasses
import datetime
import math
from dataclasses import dataclass
from typing import Iterable, Optional

import astrology
import chart
import heliacal_events
import phasiscalc
import revolutions


INNER_PLANETS = frozenset((astrology.SE_MERCURY, astrology.SE_VENUS))

SYNODIC_MODE_STATION_CAZIMI = 0
SYNODIC_MODE_ALL = 1

_FLAGS = astrology.SEFLG_SWIEPH | astrology.SEFLG_SPEED
_ROOT_TOLERANCE_DAYS = 1.0 / 86400.0

_CONJUNCTION_CODES = {
    "inferior": "inferior_conjunction",
    "superior": "superior_conjunction",
    "conjunction": "solar_conjunction",
}
_STATION_CAZIMI_CODES = frozenset((
    "station_retrograde",
    "station_direct",
    *_CONJUNCTION_CODES.values(),
))
_STATION_CODES = frozenset(("station_retrograde", "station_direct"))
_ELONGATION_CODES = frozenset(("greatest_eastern_elongation", "greatest_western_elongation"))
_CONJUNCTION_FAMILY_CODES = frozenset((*_CONJUNCTION_CODES.values(), "opposition"))
# Heliacal phase codes of the entry point and the synodic event code of each.
_VISIBILITY_CODES = {
    "MF": "morning_first_visibility",
    "ML": "morning_last_visibility",
    "EF": "evening_first_visibility",
    "EL": "evening_last_visibility",
}
_VISIBILITY_EVENT_CODES = frozenset(_VISIBILITY_CODES.values())
_VISIBILITY_SOLAR_PHASE = {"MF": "morning", "ML": "morning", "EF": "evening", "EL": "evening"}

_SEARCH_DAYS = {
    astrology.SE_MERCURY: 140,
    astrology.SE_VENUS: 620,
    astrology.SE_MARS: 830,
    astrology.SE_JUPITER: 430,
    astrology.SE_SATURN: 410,
    astrology.SE_URANUS: 380,
    astrology.SE_NEPTUNE: 375,
    astrology.SE_PLUTO: 375,
}

_PLANET_NAMES = {
    astrology.SE_MERCURY: "Mercury",
    astrology.SE_VENUS: "Venus",
    astrology.SE_MARS: "Mars",
    astrology.SE_JUPITER: "Jupiter",
    astrology.SE_SATURN: "Saturn",
    astrology.SE_URANUS: "Uranus",
    astrology.SE_NEPTUNE: "Neptune",
    astrology.SE_PLUTO: "Pluto",
}


@dataclass(frozen=True)
class SynodicEvent:
    planet_type: int
    planet_id: int
    code: str
    label: str
    jd_ut: float
    signed_elongation: float
    solar_phase: str = ""
    motion: str = ""
    visibility_threshold_deg: Optional[float] = None
    visibility_method_label: str = ""

    def datetime_tuple(self, calflag: int) -> tuple[int, int, int, int, int, int]:
        return jd_to_datetime_tuple(self.jd_ut, calflag)

    def to_payload(self, calflag: int) -> dict:
        return {
            "planet_type": int(self.planet_type),
            "planet_id": int(self.planet_id),
            "code": self.code,
            "label": self.label,
            "jd_ut": float(self.jd_ut),
            "datetime": self.datetime_tuple(calflag),
            "signed_elongation": float(self.signed_elongation),
            "solar_phase": self.solar_phase,
            "motion": self.motion,
            "visibility_threshold_deg": self.visibility_threshold_deg,
            "visibility_method_label": self.visibility_method_label,
        }


def calflag_for_chart(radix) -> int:
    if getattr(getattr(radix, "time", None), "cal", chart.Time.GREGORIAN) == chart.Time.JULIAN:
        return astrology.SE_JUL_CAL
    return astrology.SE_GREG_CAL


def datetime_to_jd(radix, value: datetime.datetime) -> float:
    calflag = calflag_for_chart(radix)
    hour = (
        int(value.hour)
        + int(value.minute) / 60.0
        + int(value.second) / 3600.0
    )
    return float(astrology.swe_julday(int(value.year), int(value.month), int(value.day), hour, calflag))


def jd_to_datetime_tuple(jd_ut: float, calflag: int) -> tuple[int, int, int, int, int, int]:
    year, month, day, hour = astrology.swe_revjul(float(jd_ut), int(calflag))
    total_seconds = int(round(float(hour) * 3600.0))
    while total_seconds >= 86400:
        total_seconds -= 86400
        year, month, day = _incr_day(int(year), int(month), int(day), int(calflag))
    while total_seconds < 0:
        total_seconds += 86400
        year, month, day = _decr_day(int(year), int(month), int(day), int(calflag))
    hh = total_seconds // 3600
    mm = (total_seconds % 3600) // 60
    ss = total_seconds % 60
    return int(year), int(month), int(day), int(hh), int(mm), int(ss)


def search_days_for_planet(planet_id: int) -> int:
    return int(_SEARCH_DAYS.get(int(planet_id), 430))


def normalize_mode(value) -> int:
    try:
        mode = int(value)
    except (TypeError, ValueError):
        return SYNODIC_MODE_ALL
    if mode == SYNODIC_MODE_STATION_CAZIMI:
        return SYNODIC_MODE_STATION_CAZIMI
    return SYNODIC_MODE_ALL


def event_codes_for_mode(value) -> Optional[frozenset[str]]:
    mode = normalize_mode(value)
    if mode == SYNODIC_MODE_STATION_CAZIMI:
        return _STATION_CAZIMI_CODES
    return None


def _wants(codes: Optional[frozenset[str]], family: frozenset[str]) -> bool:
    return codes is None or bool(codes & family)


def _resolve_phasis_mode(radix, phasis_mode):
    if phasis_mode is None:
        phasis_mode = getattr(getattr(radix, "options", None), "phasismode", phasiscalc.PHASIS_MODE_SIMPLE_SWEP)
    return phasiscalc._normalize_phasis_mode(phasis_mode)


def _observer_for_chart(radix, place=None) -> Optional[heliacal_events.ObserverContext]:
    """The heliacal observer of the chart, or None when it has no place or clock.

    Visibility depends on the place. A caller without a place gets no
    visibility events instead of events for an invented place.

    ``place`` is the place visibility is observed from when it is not the
    chart's own, such as the place of a relocated return. The chart's civil
    zone belongs to the chart's place, so such an observer counts its days by
    the local mean time of its own longitude.
    """
    if getattr(radix, "place", None) is None or getattr(radix, "time", None) is None:
        return None
    try:
        observer = heliacal_events.ObserverContext.from_chart(radix)
        if place is None or _same_place(place, radix.place):
            return observer
        return dataclasses.replace(
            observer,
            longitude=float(place.lon),
            latitude=float(place.lat),
            altitude_m=float(getattr(place, "altitude", 0.0) or 0.0),
            place_name=str(getattr(place, "place", "") or ""),
            zt=chart.Time.LOCALMEAN,
            zh=0.0,
            zm=0.0,
            plus=True,
            daylightsaving=False,
        )
    except (AttributeError, TypeError, ValueError):
        return None


def _same_place(a, b) -> bool:
    return (
        abs(float(a.lon) - float(b.lon)) < 1e-6
        and abs(float(a.lat) - float(b.lat)) < 1e-6
        # A place payload stores the altitude in whole metres.
        and abs(float(getattr(a, "altitude", 0.0) or 0.0) - float(getattr(b, "altitude", 0.0) or 0.0)) < 1.0
    )


def _geometric_events(
    planet_type: int,
    pid: int,
    start_jd: float,
    end_jd: float,
    codes: Optional[frozenset[str]],
) -> list[SynodicEvent]:
    """Stations, conjunctions, oppositions and greatest elongations in the range."""
    events = []
    if _wants(codes, _STATION_CODES):
        events.extend(_station_events(planet_type, pid, start_jd, end_jd))
    if _wants(codes, _CONJUNCTION_FAMILY_CODES):
        events.extend(_conjunction_events(planet_type, pid, start_jd, end_jd))
    if _wants(codes, _ELONGATION_CODES):
        events.extend(_elongation_events(planet_type, pid, start_jd, end_jd))
    return events


def _filtered(events: Iterable[SynodicEvent], codes: Optional[frozenset[str]]) -> list[SynodicEvent]:
    events = _dedupe_events(events)
    if codes is not None:
        events = [event for event in events if event.code in codes]
    return events


def events_around(
    radix,
    planet_type: int,
    start_dt: datetime.datetime,
    end_dt: datetime.datetime,
    event_mode: int = SYNODIC_MODE_ALL,
    phasis_mode=None,
) -> list[SynodicEvent]:
    """Return synodic events in ``[start_dt, end_dt]`` sorted by exact JD.

    ``start_dt`` and ``end_dt`` are UT. Visibility events are those of the
    heliacal entry point for the phasis mode at the chart's place.
    """
    pid = revolutions.Revolutions.planetary_pid(int(planet_type))
    if pid is None:
        return []
    mode = _resolve_phasis_mode(radix, phasis_mode)
    start_jd = datetime_to_jd(radix, start_dt)
    end_jd = datetime_to_jd(radix, end_dt)
    if end_jd < start_jd:
        start_jd, end_jd = end_jd, start_jd
    codes = event_codes_for_mode(event_mode)
    events = _geometric_events(int(planet_type), pid, start_jd, end_jd, codes)
    if _wants(codes, _VISIBILITY_EVENT_CODES):
        events.extend(_visibility_events(
            int(planet_type), pid, start_jd, end_jd,
            observer=_observer_for_chart(radix), phasis_mode=mode,
        ))
    return _filtered(events, codes)


def next_event(
    radix,
    planet_type: int,
    anchor_dt: datetime.datetime,
    direction: int,
    event_mode: int = SYNODIC_MODE_ALL,
    phasis_mode=None,
    observer_place=None,
) -> Optional[SynodicEvent]:
    """Find the nearest synodic event after/before ``anchor_dt`` (UT).

    ``observer_place`` is the place first and last visibility are observed
    from. It defaults to the chart's place. A relocated return passes its
    return place.

    The result equals the first (forward) or last (backward) event of
    ``events_around`` over the search horizon. Visibility is searched only
    between the anchor and the nearest other event, because a nearer
    visibility event is the only one that can win. Every half of the
    synodic cycle is bounded by conjunctions or oppositions, so this range
    never spans more than one boundary.
    """
    pid = revolutions.Revolutions.planetary_pid(int(planet_type))
    if pid is None:
        return None
    mode = _resolve_phasis_mode(radix, phasis_mode)
    days = search_days_for_planet(pid)
    direction = 1 if int(direction) >= 0 else -1
    if direction > 0:
        start_dt = anchor_dt + datetime.timedelta(minutes=1)
        end_dt = anchor_dt + datetime.timedelta(days=days)
    else:
        start_dt = anchor_dt - datetime.timedelta(days=days)
        end_dt = anchor_dt - datetime.timedelta(minutes=1)
    start_jd = datetime_to_jd(radix, start_dt)
    end_jd = datetime_to_jd(radix, end_dt)
    codes = event_codes_for_mode(event_mode)
    events = _filtered(_geometric_events(int(planet_type), pid, start_jd, end_jd, codes), codes)
    if _wants(codes, _VISIBILITY_EVENT_CODES):
        if direction > 0:
            vis_start, vis_end = start_jd, (events[0].jd_ut if events else end_jd)
        else:
            vis_start, vis_end = (events[-1].jd_ut if events else start_jd), end_jd
        events = _filtered(events + _visibility_events(
            int(planet_type), pid, vis_start, vis_end,
            observer=_observer_for_chart(radix, observer_place), phasis_mode=mode,
        ), codes)
    if not events:
        return None
    return events[0] if direction > 0 else events[-1]


def _body_state(jd_ut: float, planet_id: int):
    _retflag, xx, _serr = astrology.swe_calc_ut_ex(float(jd_ut), int(planet_id), _FLAGS)
    return xx


def _longitude(jd_ut: float, planet_id: int) -> float:
    return float(_body_state(jd_ut, planet_id)[0])


def _speed(jd_ut: float, planet_id: int) -> float:
    return float(_body_state(jd_ut, planet_id)[3])


def _signed_elongation(jd_ut: float, planet_id: int) -> float:
    sun_lon = _longitude(jd_ut, astrology.SE_SUN)
    pl_lon = _longitude(jd_ut, planet_id)
    return ((pl_lon - sun_lon + 180.0) % 360.0) - 180.0


def _safe_signed_elongation(jd_ut: float, planet_id: int) -> Optional[float]:
    try:
        return _signed_elongation(jd_ut, planet_id)
    except Exception:
        return None


def _bisect_root(fn, left: float, right: float) -> Optional[float]:
    fl = fn(left)
    fr = fn(right)
    if fl is None or fr is None:
        return None
    if abs(fl) < 1e-12:
        return float(left)
    if abs(fr) < 1e-12:
        return float(right)
    if fl * fr > 0.0:
        return None
    lo, hi = (float(left), float(right)) if left <= right else (float(right), float(left))
    flo = fn(lo)
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        if hi - lo <= _ROOT_TOLERANCE_DAYS:
            return mid
        fm = fn(mid)
        if fm is None:
            return None
        if abs(fm) < 1e-12:
            return mid
        if flo * fm <= 0.0:
            hi = mid
        else:
            lo = mid
            flo = fm
    return 0.5 * (lo + hi)


def _scan_pairs(start_jd: float, end_jd: float, step_days: float = 1.0) -> Iterable[tuple[float, float]]:
    t0 = float(start_jd)
    end = float(end_jd)
    step = abs(float(step_days)) or 1.0
    while t0 < end:
        t1 = min(t0 + step, end)
        yield t0, t1
        t0 = t1


def _station_events(planet_type: int, pid: int, start_jd: float, end_jd: float) -> list[SynodicEvent]:
    events = []
    prev_jd = None
    prev_speed = None
    for left, right in _scan_pairs(start_jd, end_jd, 0.5):
        if prev_jd is None:
            prev_jd = left
            try:
                prev_speed = _speed(prev_jd, pid)
            except Exception:
                prev_speed = None
        try:
            cur_speed = _speed(right, pid)
        except Exception:
            cur_speed = None
        if prev_speed is not None and cur_speed is not None and prev_speed * cur_speed <= 0.0:
            root = _bisect_root(lambda jd: _speed(jd, pid), prev_jd, right)
            if root is not None:
                before = _speed(root - 0.05, pid)
                after = _speed(root + 0.05, pid)
                if before > 0.0 and after < 0.0:
                    events.append(_event(planet_type, pid, "station_retrograde", root, motion="station_retrograde"))
                elif before < 0.0 and after > 0.0:
                    events.append(_event(planet_type, pid, "station_direct", root, motion="station_direct"))
        prev_jd = right
        prev_speed = cur_speed
    return events


def conjunction_phase(planet_id: int, longitude_speed: float) -> str:
    if planet_id not in INNER_PLANETS:
        return "conjunction"
    return "inferior" if longitude_speed < 0.0 else "superior"


def _conjunction_events(planet_type: int, pid: int, start_jd: float, end_jd: float) -> list[SynodicEvent]:
    events = []
    prev_jd = None
    prev_delta = None
    for left, right in _scan_pairs(start_jd, end_jd, 1.0):
        if prev_jd is None:
            prev_jd = left
            prev_delta = _safe_signed_elongation(prev_jd, pid)
        cur_delta = _safe_signed_elongation(right, pid)
        if (
            prev_delta is not None
            and cur_delta is not None
            and abs(cur_delta - prev_delta) < 180.0
            and prev_delta * cur_delta <= 0.0
        ):
            root = _bisect_root(lambda jd: _signed_elongation(jd, pid), prev_jd, right)
            if root is not None:
                solar_phase = conjunction_phase(pid, _speed(root, pid))
                code = _CONJUNCTION_CODES[solar_phase]
                events.append(_event(planet_type, pid, code, root, solar_phase=solar_phase))
        if pid not in INNER_PLANETS:
            opp_root = _opposition_root(prev_jd, right, pid, prev_delta, cur_delta)
            if opp_root is not None:
                events.append(_event(planet_type, pid, "opposition", opp_root, solar_phase="opposition"))
        prev_jd = right
        prev_delta = cur_delta
    return events


def _opposition_root(left: float, right: float, pid: int, prev_delta, cur_delta) -> Optional[float]:
    if prev_delta is None or cur_delta is None:
        return None
    # Use sin(delta) for roots at 0/180, then keep only the anti-solar root.
    def f(jd):
        delta = _signed_elongation(jd, pid)
        return math.sin(math.radians(delta))

    f0 = math.sin(math.radians(prev_delta))
    f1 = math.sin(math.radians(cur_delta))
    if f0 * f1 > 0.0:
        return None
    root = _bisect_root(f, left, right)
    if root is None:
        return None
    if math.cos(math.radians(_signed_elongation(root, pid))) < 0.0:
        return root
    return None


def _elongation_events(planet_type: int, pid: int, start_jd: float, end_jd: float) -> list[SynodicEvent]:
    if pid not in INNER_PLANETS:
        return []
    # A maximum is found from three daily samples around it. The samples
    # start two days before the range and end two days after it, so a
    # maximum near either edge is still found. Stepping starts a range one
    # minute from the current event, and a greatest elongation can lie less
    # than a day from a visibility event.
    samples = []
    t = float(start_jd) - 2.0
    while t <= end_jd + 2.0 + 1e-9:
        val = _safe_signed_elongation(t, pid)
        if val is not None:
            samples.append((t, val))
        t += 1.0
    events = []
    for idx in range(1, len(samples) - 1):
        left_t, left_v = samples[idx - 1]
        mid_t, mid_v = samples[idx]
        right_t, right_v = samples[idx + 1]
        if mid_v > 0.0 and left_v < mid_v and right_v < mid_v:
            code, sign, solar_phase = "greatest_eastern_elongation", 1.0, "east"
        elif mid_v < 0.0 and left_v > mid_v and right_v > mid_v:
            code, sign, solar_phase = "greatest_western_elongation", -1.0, "west"
        else:
            continue
        root = _maximize_signed_elongation(left_t, right_t, pid, sign=sign)
        if start_jd <= root <= end_jd:
            events.append(_event(planet_type, pid, code, root, solar_phase=solar_phase))
    return events


def _maximize_signed_elongation(left: float, right: float, pid: int, *, sign: float) -> float:
    lo = float(left)
    hi = float(right)
    gr = (math.sqrt(5.0) - 1.0) / 2.0

    def score(jd):
        return sign * _signed_elongation(jd, pid)

    c = hi - gr * (hi - lo)
    d = lo + gr * (hi - lo)
    fc = score(c)
    fd = score(d)
    while hi - lo > _ROOT_TOLERANCE_DAYS:
        if fc < fd:
            lo = c
            c = d
            fc = fd
            d = lo + gr * (hi - lo)
            fd = score(d)
        else:
            hi = d
            d = c
            fd = fc
            c = hi - gr * (hi - lo)
            fc = score(c)
    return 0.5 * (lo + hi)


def _visibility_events(
    planet_type: int,
    pid: int,
    start_jd: float,
    end_jd: float,
    *,
    observer: Optional[heliacal_events.ObserverContext],
    phasis_mode,
) -> list[SynodicEvent]:
    """Heliacal events of the entry point in ``[start_jd, end_jd]``.

    The event instant is the entry point's ``jd_ut``. Hellenistic events are
    the exact 15-degree elongation crossing. Swiss Ephemeris and Arcus
    visionis events are the moment of visibility on the event day.
    Astronomical events are the moment of first sight (MF, EF) or last sight
    (ML, EL) in the twilight of the event day at the observer.
    """
    if observer is None or int(pid) not in phasiscalc.PLANET_IDS:
        return []
    body = heliacal_events.HeliacalBody.planet(int(pid))
    try:
        found = heliacal_events.range_events(observer, body, start_jd, end_jd, phasis_mode)
    except Exception:
        # A finder error gives no visibility events, as on the other surfaces.
        return []
    events = []
    for item in found:
        code = _VISIBILITY_CODES.get(item.code)
        if code is None:
            continue
        events.append(_event(
            planet_type, pid, code, item.jd_ut,
            solar_phase=_VISIBILITY_SOLAR_PHASE[item.code],
            visibility_threshold_deg=item.threshold_deg,
            visibility_method_label=item.method_label,
        ))
    return events


def _event(
    planet_type: int,
    pid: int,
    code: str,
    jd_ut: float,
    *,
    solar_phase: str = "",
    motion: str = "",
    visibility_threshold_deg: Optional[float] = None,
    visibility_method_label: str = "",
) -> SynodicEvent:
    return SynodicEvent(
        planet_type=int(planet_type),
        planet_id=int(pid),
        code=code,
        label=_event_label(pid, code),
        jd_ut=float(jd_ut),
        signed_elongation=float(_signed_elongation(jd_ut, pid)),
        solar_phase=solar_phase,
        motion=motion,
        visibility_threshold_deg=float(visibility_threshold_deg) if visibility_threshold_deg is not None else None,
        visibility_method_label=str(visibility_method_label or ""),
    )


def _event_label(pid: int, code: str) -> str:
    name = _PLANET_NAMES.get(int(pid), "Planet")
    labels = {
        "station_retrograde": "%s station retrograde" % name,
        "station_direct": "%s station direct" % name,
        "inferior_conjunction": "%s conjunct Sun (inferior)" % name,
        "superior_conjunction": "%s conjunct Sun (superior)" % name,
        "solar_conjunction": "%s conjunct Sun" % name,
        "opposition": "%s opposite Sun" % name,
        "greatest_eastern_elongation": "%s greatest elongation (east evening)" % name,
        "greatest_western_elongation": "%s greatest elongation (west morning)" % name,
        "evening_first_visibility": "%s evening rise (first visibility)" % name,
        "evening_last_visibility": "%s evening setting (last visibility)" % name,
        "morning_first_visibility": "%s morning rise (first visibility)" % name,
        "morning_last_visibility": "%s morning setting (last visibility)" % name,
    }
    return labels.get(code, "%s synodic event" % name)


def _dedupe_events(events: Iterable[SynodicEvent]) -> list[SynodicEvent]:
    ordered = sorted(events, key=lambda event: (event.jd_ut, event.code))
    out: list[SynodicEvent] = []
    seen: set[tuple[str, int]] = set()
    for event in ordered:
        key = (event.code, int(round(event.jd_ut * 86400.0)))
        if key in seen:
            continue
        seen.add(key)
        out.append(event)
    return out


def _incr_day(year: int, month: int, day: int, calflag: int) -> tuple[int, int, int]:
    jd = astrology.swe_julday(int(year), int(month), int(day), 12.0, int(calflag)) + 1.0
    y, m, d, _ = astrology.swe_revjul(jd, int(calflag))
    return int(y), int(m), int(d)


def _decr_day(year: int, month: int, day: int, calflag: int) -> tuple[int, int, int]:
    jd = astrology.swe_julday(int(year), int(month), int(day), 12.0, int(calflag)) - 1.0
    y, m, d, _ = astrology.swe_revjul(jd, int(calflag))
    return int(y), int(m), int(d)
