# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""One entry point for heliacal events of planets and fixed stars, per phasis mode.

The entry point ``heliacal_events`` takes an observer and a body instead of a
chart. It wraps the four range finders in ``phasiscalc`` (Astronomical,
Hellenistic, Swiss Ephemeris, Arcus visionis) through
``phasiscalc.iter_heliacal_planet_events``. The finders still read a chart, so the observer is handed to them as a small
chart-like object that carries the place and the time-zone fields and nothing
else. It has no instant, no options and no positions.

The window views ``window_events`` and ``nearest_event`` serve the Phasis
table, the chart overlay and the inspector. In Hellenistic and Swiss
Ephemeris mode they select from cached fixed spans of the JD axis. In
Astronomical and Arcus visionis mode they search the window directly. Those
finders cache their results per synodic half-cycle in ``phasiscalc``, and
their events do not depend on the searched range. ``range_events`` reads the
same caches for a UT range and serves synodic stepping.

Fixed stars have MF and EL only. Their rules per mode are in phasiscalc,
section "Fixed stars per phasis mode". Their events are cached per star year
block (``_fixstar_block_events``) in every mode.

See doc/heliacal-unification-plan.md, sections "Step 2 entry point",
"Step 3 result", "Step 4 result" and "Step 7 result".
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from functools import lru_cache
from types import MappingProxyType
from typing import Any, Iterator, Mapping, Optional, Sequence, Tuple

import astrology
import chart
import phasiscalc
from engine import moment


BODY_KIND_PLANET = 'planet'
BODY_KIND_FIXSTAR = 'fixstar'

# Method and label a planet event carries when its finder sets none. These
# are the values searchbackend._search_heliacal_phases used before step 2.
# Every current finder sets its own method and label, so they apply only to
# events from a finder that omits them.
_DEFAULT_METHOD_BY_MODE = {
    phasiscalc.PHASIS_MODE_ASTRONOMICAL: (phasiscalc.HELIACAL_METHOD_ASTRONOMICAL, 'Astronomical'),
    phasiscalc.PHASIS_MODE_HELLENISTIC: (phasiscalc.HELIACAL_METHOD_HELLENISTIC, 'Hellenistic 15 degrees'),
    phasiscalc.PHASIS_MODE_SIMPLE_SWEP: (phasiscalc.HELIACAL_METHOD_SWISS, 'Swiss Ephemeris'),
    phasiscalc.PHASIS_MODE_ARCUS_VISIONIS: (phasiscalc.HELIACAL_METHOD_ARCUS_VISIONIS, 'Arcus visionis'),
}

# Finder dict keys that HeliacalEvent names as fields. Every other key of a
# finder dict is reachable through HeliacalEvent.extra.
_NAMED_LEGACY_KEYS = frozenset((
    'planet', 'fixstar_code', 'code', 'event_jd', 'date_only',
    'phasis_mode', 'phasis_mode_label', 'heliacal_method', 'heliacal_method_label',
    'heliacal_threshold_deg', 'heliacal_arcus_visionis_deg',
    'optimum_jd', 'end_jd', 'duration_minutes', 'atmospheric_extinction',
))


@dataclass(frozen=True)
class ObserverContext:
    """Where and by which civil clock heliacal events are observed.

    It holds the chart place and the chart time-zone fields, deliberately
    without the chart instant. Two charts at the same place and zone give
    equal, hashable contexts. ``cal`` is the chart calendar constant
    (``chart.Time.GREGORIAN`` or ``chart.Time.JULIAN``). The zone fields are
    the ones the chart time object carries after it resolved its zone, so a
    chart with automatic zone resolution in summer and one in winter differ
    in ``daylightsaving``.
    """

    longitude: float
    latitude: float
    altitude_m: float
    place_name: str
    cal: int
    zt: int
    zh: float
    zm: float
    plus: bool
    daylightsaving: bool

    @classmethod
    def from_chart(cls, chrt) -> 'ObserverContext':
        place = chrt.place
        time = chrt.time
        return cls(
            longitude=float(getattr(place, 'lon', 0.0)),
            latitude=float(getattr(place, 'lat', 0.0)),
            altitude_m=float(getattr(place, 'altitude', 0.0)),
            place_name=str(getattr(place, 'place', '') or ''),
            cal=int(time.cal),
            zt=int(time.zt),
            zh=float(getattr(time, 'zh', 0.0) or 0.0),
            zm=float(getattr(time, 'zm', 0.0) or 0.0),
            plus=bool(getattr(time, 'plus', False)),
            daylightsaving=bool(getattr(time, 'daylightsaving', False)),
        )

    @property
    def calflag(self) -> int:
        """Swiss Ephemeris calendar flag for the observer calendar."""
        return astrology.SE_JUL_CAL if self.cal == chart.Time.JULIAN else astrology.SE_GREG_CAL

    def local_offset_days(self, jd_ut: float) -> float:
        """Offset in days from UT to the observer's local clock at jd_ut."""
        return phasiscalc._local_offset_days_from_params(
            float(jd_ut), self.longitude, self.zt, self.zh, self.zm, self.plus, self.daylightsaving,
        )

    def local_date(self, jd_ut: float) -> Tuple[int, int, int]:
        """Local civil date (year, month, day) of jd_ut."""
        y, m, d, _calflag = phasiscalc._local_date_tuple_from_params(
            float(jd_ut), self.calflag, self.longitude,
            self.zt, self.zh, self.zm, self.plus, self.daylightsaving,
        )
        return (y, m, d)

    def local_clock(self, jd_ut: float) -> Tuple[int, int, int, int, int, int]:
        """Local civil date and time (y, m, d, hour, minute, second) of jd_ut.

        It matches ``phasiscalc.jd_to_local_YMD_HM`` for a chart at this
        observer.
        """
        local_jd = float(jd_ut) + self.local_offset_days(jd_ut)
        return moment.jd_to_civil_tuple(local_jd, calendar=self.cal)

    def local_day_offset(self, jd_ut: float, center_jd: float) -> int:
        """Local date of jd_ut minus local date of center_jd, in whole days."""
        y, m, d = self.local_date(jd_ut)
        y0, m0, d0 = self.local_date(center_jd)
        calflag = self.calflag
        jd_event = astrology.swe_julday(int(y), int(m), int(d), 12.0, calflag)
        jd_center = astrology.swe_julday(int(y0), int(m0), int(d0), 12.0, calflag)
        return int(round(jd_event - jd_center))


class _ObserverPlace:
    __slots__ = ('lon', 'lat', 'altitude', 'place')

    def __init__(self, observer: ObserverContext):
        self.lon = observer.longitude
        self.lat = observer.latitude
        self.altitude = observer.altitude_m
        self.place = observer.place_name


class _ObserverTime:
    # No jd: a finder that reads the chart instant fails here instead of
    # silently using a moment the observer does not carry.
    __slots__ = ('cal', 'zt', 'zh', 'zm', 'plus', 'daylightsaving')

    def __init__(self, observer: ObserverContext):
        self.cal = observer.cal
        self.zt = observer.zt
        self.zh = observer.zh
        self.zm = observer.zm
        self.plus = observer.plus
        self.daylightsaving = observer.daylightsaving


class _ObserverChart:
    """The chart attributes the four planet range finders read, and no more."""

    __slots__ = ('place', 'time')

    def __init__(self, observer: ObserverContext):
        self.place = _ObserverPlace(observer)
        self.time = _ObserverTime(observer)


@dataclass(frozen=True)
class HeliacalBody:
    """A body whose heliacal events are wanted.

    ``kind`` is ``'planet'`` or ``'fixstar'``. A fixed star carries its Swiss
    catalogue code in ``fixstar_code`` and no ``swiss_id``. ``event_codes``
    are the phases the body can have: MF and EL for a star.
    """

    key: str
    kind: str
    swiss_id: Optional[int]
    fixstar_code: Optional[str]
    event_codes: Tuple[str, ...]

    @classmethod
    def planet(cls, ipl: int) -> 'HeliacalBody':
        ipl = int(ipl)
        name = phasiscalc.PLANET_NAMES.get(ipl)
        key = 'planet:' + (name.lower() if name else str(ipl))
        return cls(
            key=key,
            kind=BODY_KIND_PLANET,
            swiss_id=ipl,
            fixstar_code=None,
            event_codes=tuple(phasiscalc.swe_heliacal_event_codes_for_planet(ipl)),
        )

    @classmethod
    def fixstar(cls, code: str) -> 'HeliacalBody':
        code = str(code).strip().lstrip(',')
        return cls(
            key='fixstar:' + code,
            kind=BODY_KIND_FIXSTAR,
            swiss_id=None,
            fixstar_code=code,
            event_codes=('MF', 'EL'),
        )


@dataclass(frozen=True)
class HeliacalEvent:
    """One heliacal event of one body.

    ``legacy_items`` holds the finder dict as the finder yielded it, as a
    tuple of (key, value) pairs in the finder's key order. ``method``,
    ``method_label``, ``mode`` and ``mode_label`` carry the per-mode
    defaults when the finder set none.
    """

    body_key: str
    planet: Optional[int]
    fixstar_code: Optional[str]
    code: str
    jd_ut: float
    local_date: Tuple[int, int, int]
    date_only: bool
    mode: int
    mode_label: str
    method: str
    method_label: str
    threshold_deg: Optional[float]
    arcus_deg: Optional[float]
    optimum_jd: Optional[float]
    end_jd: Optional[float]
    duration_minutes: Optional[float]
    extinction: Optional[float]
    legacy_items: Tuple[Tuple[str, Any], ...]

    @property
    def extra(self) -> Mapping[str, Any]:
        """Read-only finder keys that the record does not name as fields."""
        return MappingProxyType({k: v for k, v in self.legacy_items if k not in _NAMED_LEGACY_KEYS})

    def legacy_dict(self) -> dict:
        """The finder dict exactly as the finder yielded it."""
        return dict(self.legacy_items)

    def as_dict(self) -> dict:
        """The finder dict with the entry point's method and mode defaults filled in."""
        out = dict(self.legacy_items)
        out['heliacal_method'] = self.method
        out['heliacal_method_label'] = self.method_label
        out['phasis_mode'] = self.mode
        out['phasis_mode_label'] = self.mode_label
        return out


def _optional_float(value) -> Optional[float]:
    return None if value is None else float(value)


def _event_from_finder(body: HeliacalBody, observer: ObserverContext, mode: int, raw: dict) -> HeliacalEvent:
    default_method, default_label = _DEFAULT_METHOD_BY_MODE[mode]
    jd_ut = float(raw.get('event_jd'))
    event_mode = raw.get('phasis_mode')
    return HeliacalEvent(
        body_key=body.key,
        planet=body.swiss_id,
        fixstar_code=body.fixstar_code,
        code=str(raw.get('code')),
        jd_ut=jd_ut,
        local_date=observer.local_date(jd_ut),
        date_only=bool(raw.get('date_only')),
        mode=int(event_mode) if event_mode is not None else mode,
        mode_label=raw.get('phasis_mode_label') or phasiscalc.phasis_mode_label(mode),
        method=raw.get('heliacal_method') or default_method,
        method_label=raw.get('heliacal_method_label') or default_label,
        threshold_deg=_optional_float(raw.get('heliacal_threshold_deg')),
        arcus_deg=_optional_float(raw.get('heliacal_arcus_visionis_deg')),
        optimum_jd=_optional_float(raw.get('optimum_jd')),
        end_jd=_optional_float(raw.get('end_jd')),
        duration_minutes=_optional_float(raw.get('duration_minutes')),
        extinction=_optional_float(raw.get('atmospheric_extinction')),
        legacy_items=tuple(raw.items()),
    )


def heliacal_events(
    observer: ObserverContext,
    body: HeliacalBody,
    start_jd: float,
    end_jd: float,
    mode,
    codes: Optional[Sequence[str]] = None,
) -> Iterator[HeliacalEvent]:
    """Yield the body's heliacal events between start_jd and end_jd (UT).

    ``mode`` is a phasis mode (0 Astronomical, 1 Hellenistic, 2 Swiss
    Ephemeris, 3 Arcus visionis, or a name ``phasiscalc`` accepts). Events
    come in the order the mode's finder yields them, which is grouped by
    phase code and not sorted by time.
    """
    mode = phasiscalc._normalize_phasis_mode(mode)
    if body.kind == BODY_KIND_FIXSTAR:
        yield from _fixstar_events(observer, body, start_jd, end_jd, mode, codes)
        return
    finder_chart = _ObserverChart(observer)
    for raw in phasiscalc.iter_heliacal_planet_events(
        finder_chart, body.swiss_id, start_jd, end_jd, codes=codes, mode=mode,
    ):
        yield _event_from_finder(body, observer, mode, raw)


# Extra UT days searched on each side of a window. Local clocks are at most
# about 15 hours from UT, so one extra day covers every local date in the
# window; the second absorbs finder edge handling.
_WINDOW_PADDING_DAYS = 2.0

# In Hellenistic and Swiss Ephemeris mode, window views read events from
# fixed spans of the JD axis instead of searching the window itself. The Swiss
# result depends on the searched range, so a window searched on its own can
# miss or move an event that a long search finds. A span is the UT interval
# [index * SPAN_DAYS, (index + 1) * SPAN_DAYS). Each span is searched over
# that interval plus SPAN_PADDING_DAYS on each side and keeps only the events
# whose jd_ut falls inside it, so every event belongs to exactly one span. The
# padding is enough because the Swiss finder starts 45 days before the range
# and the Hellenistic finder needs only its daily bracket. The two padding
# days cover the local clock offset and the finders' edge filters.
#
# The Astronomical and Arcus visionis finders cache their results per synodic
# half-cycle in phasiscalc, and an event does not depend on the searched
# range. Their windows are searched directly, so only one cache holds them.
# tests/test_heliacal_window_views.py checks that a window does not depend on
# where its center falls relative to span edges and half-cycle edges.
SPAN_DAYS = 64.0
SPAN_PADDING_DAYS = 2.0
SPAN_CACHE_MAX = 512
# Modes whose windows are searched directly over the cached half-cycles.
_CYCLE_CACHED_MODES = frozenset((
    phasiscalc.PHASIS_MODE_ASTRONOMICAL,
    phasiscalc.PHASIS_MODE_ARCUS_VISIONIS,
))


def _span_index(jd_ut: float) -> int:
    return int(math.floor(float(jd_ut) / SPAN_DAYS))


@lru_cache(maxsize=SPAN_CACHE_MAX)
def _span_events(
    observer: ObserverContext,
    body: HeliacalBody,
    mode: int,
    index: int,
) -> Tuple[HeliacalEvent, ...]:
    """All events of the body whose jd_ut lies in span ``index``, by time.

    The key holds everything a finder result depends on: the observer (place,
    place name and zone fields), the body, the normalized mode and the span.
    No finder reads chart options or the chart instant.
    """
    core_start = index * SPAN_DAYS
    core_end = core_start + SPAN_DAYS
    events = [
        event
        for event in heliacal_events(
            observer, body,
            core_start - SPAN_PADDING_DAYS,
            core_end + SPAN_PADDING_DAYS,
            mode,
        )
        if core_start <= event.jd_ut < core_end
    ]
    events.sort(key=lambda event: (event.jd_ut, event.code))
    return tuple(events)


# Fixed stars. Events are cached per star year block of the UT JD axis.
# Block ``k`` is [k * FIXSTAR_BLOCK_DAYS, (k + 1) * FIXSTAR_BLOCK_DAYS). In
# Swiss Ephemeris and Hellenistic mode a block holds the events whose jd_ut
# lies in it. In Astronomical and Arcus visionis mode a block holds the events
# whose anchor lies in it: the true cosmical rising for MF and the day the
# star sets with the Sun for EL (see phasiscalc, "Fixed stars per phasis
# mode"). Star positions are computed at the instants of each block, so they
# follow the year of the event. Every search reads the same blocks, so an
# event does not depend on the searched range. This is the only cache of star
# events.
FIXSTAR_BLOCK_DAYS = 365.25
FIXSTAR_BLOCK_CACHE_MAX = 4096
# Extra UT days the Swiss finder searches on each side of a block. The finder
# starts its own search 45 days before its range.
_FIXSTAR_SWISS_PADDING_DAYS = 2.0
# A visibility event lies at most one star year plus two days from its anchor.
_FIXSTAR_ANCHOR_REACH_DAYS = phasiscalc.FIXSTAR_TROPICAL_YEAR_DAYS + 2.0


def _phasis_observer_key(observer: ObserverContext) -> tuple:
    """The observer fields the Astronomical and Arcus visionis predicates read."""
    return (
        observer.longitude, observer.latitude, observer.altitude_m,
        observer.cal, observer.zt, observer.zh, observer.zm,
        observer.plus, observer.daylightsaving,
    )


def body_capability(body: HeliacalBody, mode) -> str:
    """'supported' or 'unsupported(reason)' for the body's heliacal events in a mode.

    Planets with heliacal codes are supported in every mode. A fixed star is
    unsupported when the Swiss catalogue does not know it. Outside Swiss
    Ephemeris mode it is also unsupported without a catalogue magnitude, and
    in Arcus visionis mode when its magnitude lies outside the Schoch 1924
    table (fainter than +3.0 or brighter than -3.0).
    """
    if body.kind == BODY_KIND_FIXSTAR:
        return phasiscalc.fixstar_heliacal_capability(body.fixstar_code, mode)
    if not body.event_codes:
        return 'unsupported(no_heliacal_phases)'
    return 'supported'


@lru_cache(maxsize=FIXSTAR_BLOCK_CACHE_MAX)
def _fixstar_block_events(
    observer: ObserverContext,
    body: HeliacalBody,
    mode: int,
    code: str,
    block: int,
) -> Tuple[HeliacalEvent, ...]:
    """The star's events of one code in one block, sorted by time."""
    start = block * FIXSTAR_BLOCK_DAYS
    end = start + FIXSTAR_BLOCK_DAYS
    star = body.fixstar_code
    if mode == phasiscalc.PHASIS_MODE_SIMPLE_SWEP:
        raws = [
            raw
            for raw in phasiscalc.iter_swe_heliacal_fixstar_events(
                _ObserverChart(observer), star,
                start - _FIXSTAR_SWISS_PADDING_DAYS, end + _FIXSTAR_SWISS_PADDING_DAYS,
                codes=(code,),
            )
            if start <= float(raw['event_jd']) < end
        ]
    elif mode == phasiscalc.PHASIS_MODE_HELLENISTIC:
        raws = phasiscalc.fixstar_hellenistic_events(star, observer.latitude, code, start, end)
    else:
        raws = phasiscalc.fixstar_visibility_events(
            _phasis_observer_key(observer), star, mode, code, start, end,
        )
    events = [_event_from_finder(body, observer, mode, raw) for raw in raws]
    events.sort(key=lambda event: event.jd_ut)
    return tuple(events)


def _fixstar_blocks(observer: ObserverContext, body: HeliacalBody, mode: int, code: str, start_jd: float, end_jd: float):
    """The blocks whose events can lie in [start_jd, end_jd]."""
    size = FIXSTAR_BLOCK_DAYS
    if mode in (phasiscalc.PHASIS_MODE_SIMPLE_SWEP, phasiscalc.PHASIS_MODE_HELLENISTIC):
        return range(int(math.floor(start_jd / size)), int(math.floor(end_jd / size)) + 1)
    reach = _FIXSTAR_ANCHOR_REACH_DAYS
    if code == 'MF':
        lo, hi = start_jd - reach, end_jd + 2.0
    else:
        lo, hi = start_jd - 2.0, end_jd + reach
    horizon = 'rise' if code == 'MF' else 'set'
    blocks = []
    for block in range(int(math.floor(lo / size)), int(math.floor(hi / size)) + 1):
        anchors = phasiscalc.fixstar_sun_crossings(
            body.fixstar_code, observer.latitude, horizon, 0.0, block * size, (block + 1) * size,
        )
        for anchor in anchors:
            if code == 'MF' and anchor - 2.0 <= end_jd and anchor + reach >= start_jd:
                blocks.append(block)
                break
            if code == 'EL' and anchor + 2.0 >= start_jd and anchor - reach <= end_jd:
                blocks.append(block)
                break
    return blocks


def _fixstar_events(observer, body, start_jd, end_jd, mode, codes):
    """A fixed star's events in [start_jd, end_jd], grouped by code, by time within a code."""
    try:
        start_jd = float(start_jd)
        end_jd = float(end_jd)
    except Exception:
        return
    if end_jd < start_jd or not body.fixstar_code:
        return
    if body_capability(body, mode) != 'supported':
        return
    event_codes = body.event_codes if codes is None else tuple(code for code in codes if code in body.event_codes)
    for code in event_codes:
        seen = set()
        found = []
        for block in _fixstar_blocks(observer, body, mode, code, start_jd, end_jd):
            for event in _fixstar_block_events(observer, body, mode, code, block):
                if event.jd_ut < start_jd - 1e-9 or event.jd_ut > end_jd + 1e-9:
                    continue
                key = event.local_date if event.date_only else int(round(event.jd_ut * 86400.0))
                if key in seen:
                    continue
                seen.add(key)
                found.append(event)
        found.sort(key=lambda event: event.jd_ut)
        yield from found


def clear_window_cache() -> None:
    """Drop every cached span, half-cycle and star block. Tests that replace a finder call this."""
    _span_events.cache_clear()
    _fixstar_block_events.cache_clear()
    phasiscalc.clear_heliacal_cycle_cache()


def window_cache_info():
    """lru_cache statistics of the span cache (Hellenistic and Swiss Ephemeris)."""
    return _span_events.cache_info()


def cycle_cache_info():
    """lru_cache statistics of the half-cycle cache (Astronomical and Arcus visionis)."""
    return phasiscalc.heliacal_cycle_cache_info()


def window_events(
    observer: ObserverContext,
    body: HeliacalBody,
    center_jd: float,
    days: int,
    mode,
    codes: Optional[Sequence[str]] = None,
) -> Tuple[Tuple[int, HeliacalEvent], ...]:
    """Events whose local date lies within ``days`` local days of center_jd.

    Each result is (day_offset, event). The offset is the event's local date
    minus the local date of center_jd, from the observer's clock, not a JD
    difference. Results are sorted by time. A window shows the same events as
    a long search. In Hellenistic and Swiss Ephemeris mode the events come
    from the cached spans that cover the window. In Astronomical and Arcus
    visionis mode the window is searched directly over the cached half-cycles.
    """
    days = int(days)
    center_jd = float(center_jd)
    mode = phasiscalc._normalize_phasis_mode(mode)
    wanted = None if codes is None else frozenset(codes)
    lo = center_jd - days - _WINDOW_PADDING_DAYS
    hi = center_jd + days + _WINDOW_PADDING_DAYS
    if mode in _CYCLE_CACHED_MODES or body.kind == BODY_KIND_FIXSTAR:
        candidates = heliacal_events(observer, body, lo, hi, mode)
    else:
        candidates = (
            event
            for index in range(_span_index(lo), _span_index(hi) + 1)
            for event in _span_events(observer, body, mode, index)
        )
    found = []
    for event in candidates:
        if wanted is not None and event.code not in wanted:
            continue
        offset = observer.local_day_offset(event.jd_ut, center_jd)
        if -days <= offset <= days:
            found.append((offset, event))
    found.sort(key=lambda item: item[1].jd_ut)
    return tuple(found)


def range_events(
    observer: ObserverContext,
    body: HeliacalBody,
    start_jd: float,
    end_jd: float,
    mode,
    codes: Optional[Sequence[str]] = None,
) -> Tuple[HeliacalEvent, ...]:
    """Events whose jd_ut lies in [start_jd, end_jd] (UT), sorted by time.

    It reads the same caches as ``window_events``. In Hellenistic and Swiss
    Ephemeris mode the events come from the cached spans that cover the
    range. In Astronomical and Arcus visionis mode the range is searched
    directly over the cached half-cycles. Synodic stepping in
    ``engine.synodic_cycle`` reads its visibility events here.
    """
    start_jd = float(start_jd)
    end_jd = float(end_jd)
    if end_jd < start_jd:
        return ()
    mode = phasiscalc._normalize_phasis_mode(mode)
    wanted = None if codes is None else frozenset(codes)
    if mode in _CYCLE_CACHED_MODES or body.kind == BODY_KIND_FIXSTAR:
        candidates = heliacal_events(observer, body, start_jd, end_jd, mode)
    else:
        candidates = (
            event
            for index in range(_span_index(start_jd), _span_index(end_jd) + 1)
            for event in _span_events(observer, body, mode, index)
        )
    found = [
        event
        for event in candidates
        if start_jd <= event.jd_ut <= end_jd
        and (wanted is None or event.code in wanted)
    ]
    found.sort(key=lambda event: (event.jd_ut, event.code))
    return tuple(found)


def nearest_event(
    observer: ObserverContext,
    body: HeliacalBody,
    center_jd: float,
    days: int,
    mode,
    codes: Optional[Sequence[str]] = None,
) -> Optional[Tuple[int, HeliacalEvent]]:
    """The window event nearest center_jd as (day_offset, event), or None.

    Nearest means the smallest absolute local day offset. A tie goes to the
    smaller absolute JD distance, then to the earlier event.
    """
    center_jd = float(center_jd)
    best = None
    best_key = None
    for offset, event in window_events(observer, body, center_jd, days, mode, codes=codes):
        key = (abs(offset), abs(event.jd_ut - center_jd), event.jd_ut)
        if best_key is None or key < best_key:
            best, best_key = (offset, event), key
    return best
