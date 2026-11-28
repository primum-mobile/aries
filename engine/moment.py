# -*- coding: utf-8 -*-
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Moment normalizer — first piece of the canonical Moment layer.

Policy: the display rule —
a displayed chart always shows LOCAL civil time of its place/zone; UT only in
the footer. Julian days (``swe_revjul``) are UT; their digits must pass
through :func:`utc_to_chart_local` before touching any visible display field.

This is THE single UT->local conversion for the daemon. It follows the Aries
display rule, not wx's older "GREENWICH means display UT" shortcut. wx's
tzid/geonames/static-offset resolution lives in morin._revolution_display_datetime.
The previously scattered copies (workspace_service, search_service, the
headless driver) all delegate here.
"""

import datetime
import math
import re
from typing import NamedTuple

import astrology

try:
    import zoneinfo
except ImportError:  # pragma: no cover - py<3.9 fallback, not expected
    zoneinfo = None

# chart.Time zone-type enum (chart.py:55-58). Numeric here so this module does
# not import the heavy chart module.
ZT_ZONE = 0           # standard zone time: UTC + zh:zm
ZT_GREENWICH = 1      # UTC calculation/storage; visible display still local
ZT_LOCALMEAN = 2      # LMT: UT + longitude/15
ZT_LOCALAPPARENT = 3  # LAT: LMT + equation of time


class CivilDateTime(NamedTuple):
    """Civil fields outside datetime's AD/Gregorian domain; year is astronomical."""

    year: int
    month: int
    day: int
    hour: int
    minute: int
    second: int

    def isoformat(self):
        return "%04d-%02d-%02dT%02d:%02d:%02d" % self


def civil_datetime(values, *, calendar=0):
    """Validate chart-calendar fields without imposing Python's AD-only range."""
    fields = CivilDateTime(*(int(value) for value in values))
    y, m, d, h, mi, s = fields
    if not (1 <= m <= 12 and 1 <= d <= 31 and 0 <= h < 24 and 0 <= mi < 60 and 0 <= s < 60):
        raise ValueError("invalid civil datetime fields")
    calflag = astrology.SE_JUL_CAL if calendar == 1 else astrology.SE_GREG_CAL
    jd = astrology.swe_julday(y, m, d, 0.0, calflag)
    if tuple(int(value) for value in astrology.swe_revjul(jd, calflag)[:3]) != (y, m, d):
        raise ValueError("invalid civil calendar date")
    try:
        return datetime.datetime(*fields)
    except ValueError:
        return fields


def parse_civil_datetime(value, *, calendar=0):
    """Parse daemon civil timestamps, including signed years and year zero."""
    text = str(value or "")
    try:
        parsed = datetime.datetime.fromisoformat(text)
    except ValueError:
        match = re.fullmatch(r"([+-]?\d+)-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?", text)
        if match is None:
            raise ValueError("invalid civil datetime") from None
        return civil_datetime((int(part or 0) for part in match.groups()), calendar=calendar)
    civil_datetime((parsed.year, parsed.month, parsed.day, parsed.hour, parsed.minute, parsed.second), calendar=calendar)
    return parsed.replace(tzinfo=None)


def jd_to_civil_tuple(jd, *, calendar=0):
    """Round a JD to civil seconds, carrying midnight into the next date."""
    calflag = astrology.SE_JUL_CAL if calendar == 1 else astrology.SE_GREG_CAL
    y, m, d, hours = astrology.swe_revjul(float(jd), calflag)
    seconds = int(round(hours * 3600.0))
    if seconds >= 86400:
        y, m, d, _ = astrology.swe_revjul(math.floor(float(jd) + 0.5) + 0.5, calflag)
        seconds = 0
    h, rest = divmod(seconds, 3600)
    mi, s = divmod(rest, 60)
    return int(y), int(m), int(d), h, mi, s


def _calendar_date(year, month, day, source_calendar, target_calendar):
    if source_calendar == target_calendar:
        return int(year), int(month), int(day)
    jd = astrology.swe_julday(int(year), int(month), int(day), 0.0, source_calendar)
    result = astrology.swe_revjul(jd, target_calendar)
    return int(result[0]), int(result[1]), int(result[2])


def utc_to_zone_fields(utc_dt, tzid, *, calendar=0):
    """Resolve one exact UTC instant into an IANA zone and Time fields.

    Deriving the offset from the UTC instant avoids both stale DST flags and
    the ambiguous repeated local hour at the autumn clock change.
    """
    try:
        y, m, d, h, mi, s = [int(v) for v in tuple(utc_dt)[:6]]
    except Exception:
        return None
    if not tzid or zoneinfo is None:
        return None
    try:
        if calendar == 1:  # chart.Time.JULIAN; ZoneInfo uses Gregorian dates.
            y, m, d = _calendar_date(
                y, m, d, astrology.SE_JUL_CAL, astrology.SE_GREG_CAL,
            )
        aware_utc = datetime.datetime(
            y, m, d, h, mi, s, tzinfo=datetime.timezone.utc,
        )
        aware_local = aware_utc.astimezone(zoneinfo.ZoneInfo(str(tzid)))
        total_offset = aware_local.utcoffset()
        dst_offset = aware_local.dst() or datetime.timedelta(0)
        if total_offset is None:
            return None
        local_date = (aware_local.year, aware_local.month, aware_local.day)
        if calendar == 1:
            local_date = _calendar_date(
                *local_date, astrology.SE_GREG_CAL, astrology.SE_JUL_CAL,
            )
        standard_minutes = int(
            (total_offset - dst_offset).total_seconds() // 60
        )
        plus = standard_minutes >= 0
        absolute_minutes = abs(standard_minutes)
        return {
            "datetime": (
                *local_date,
                aware_local.hour,
                aware_local.minute,
                aware_local.second,
            ),
            "tzid": str(tzid),
            "plus": plus,
            "zh": absolute_minutes // 60,
            "zm": absolute_minutes % 60,
            "daylightsaving": dst_offset != datetime.timedelta(0),
        }
    except Exception:
        return None


def _resolve_tzid(time_obj, place):
    tzid = getattr(time_obj, "tzid", "") or ""
    if tzid:
        return tzid
    # wx fallback: resolve from coordinates (morin._revolution_display_datetime
    # via geonames.Geonames.get_timezone_name). Lazy import: geonames pulls its
    # places DB only when this path is actually hit.
    if place is not None:
        try:
            import geonames

            return geonames.Geonames.get_timezone_name(place.lon, place.lat) or ""
        except Exception:
            return ""
    return ""


def _utc_to_solar_clock(utc_dt, zt, place, *, calendar=0, daylight=False):
    """UT digits -> the LMT/LAT clock at ``place`` (``chart.Time`` semantics:
    the solar offset plus one hour when the chart sets DST). Without a place
    the longitude is unknown and the digits are returned unchanged."""
    y, m, d, h, mi, s = utc_dt
    if place is None or getattr(place, "lon", None) is None:
        return y, m, d, h, mi, s
    calflag = astrology.SE_JUL_CAL if calendar == 1 else astrology.SE_GREG_CAL
    jd_ut = astrology.swe_julday(y, m, d, h + mi / 60.0 + s / 3600.0, calflag)
    return _jd_to_solar_clock(jd_ut, zt, place, calendar=calendar, daylight=daylight)


def _jd_to_solar_clock(jd_ut, zt, place, *, calendar=0, daylight=False):
    """A UT JD on the LMT/LAT clock at ``place``, rounded once to the second."""
    import chart  # lazy: the offset and its inverse live on chart.Time

    offset = chart.Time.solar_clock_offset_days(float(jd_ut), float(place.lon), zt)
    if daylight:
        offset += 1.0 / 24.0
    return jd_to_civil_tuple(float(jd_ut) + offset, calendar=calendar)


def chart_clock_at(jd_ut, chart_obj):
    """THE entry point from an absolute moment to a chart's own clock.

    Returns ``(digits, context)``: the local civil tuple of ``jd_ut`` on
    ``chart_obj``'s clock (:func:`utc_to_chart_local`, so zone, IANA, LMT and
    LAT charts and the chart's calendar all follow the display rule) and the
    time context that reads those digits back (``zt`` and zone fields,
    ``calendar``) plus ``eventJdUt``, which pins the built ``chart.Time`` to
    the exact instant. Openers pass both to the chart builder; nothing else
    turns a JD into chart date/time fields.
    """
    jd = float(jd_ut)
    time_obj = getattr(chart_obj, "time", None)
    place = getattr(chart_obj, "place", None)
    calendar = int(getattr(time_obj, "cal", 0) or 0)
    utc_dt = jd_to_civil_tuple(jd, calendar=calendar)
    zt = int(getattr(time_obj, "zt", ZT_ZONE) or 0) if time_obj is not None else ZT_ZONE
    context = {
        "zt": zt,
        "plus": bool(getattr(time_obj, "plus", True)),
        "zh": int(abs(getattr(time_obj, "zh", 0) or 0)),
        "zm": int(abs(getattr(time_obj, "zm", 0) or 0)),
        "daylightsaving": bool(getattr(time_obj, "daylightsaving", False)),
        "tzid": str(getattr(time_obj, "tzid", "") or ""),
        "tzauto": False,
        "calendar": calendar,
        "eventJdUt": jd,
    }
    if time_obj is None:
        return utc_dt, context
    if zt in (ZT_LOCALMEAN, ZT_LOCALAPPARENT):
        if place is None or getattr(place, "lon", None) is None:
            raise ValueError("an LMT/LAT chart needs its place to tell the time")
        # From the JD itself: rounding UT digits first would round twice.
        return _jd_to_solar_clock(
            jd, zt, place, calendar=calendar, daylight=context["daylightsaving"],
        ), context
    if not bool(getattr(time_obj, "bc", False)):
        resolved = utc_to_zone_fields(utc_dt, _resolve_tzid(time_obj, place), calendar=calendar)
        if resolved is not None:
            # The IANA zone reads the digits back, historical offsets with
            # seconds included (chart.Time tzauto); the DST flag picks the
            # repeated autumn hour.
            context.update({
                "zt": ZT_ZONE,
                "plus": resolved["plus"],
                "zh": resolved["zh"],
                "zm": resolved["zm"],
                "daylightsaving": resolved["daylightsaving"],
                "tzid": resolved["tzid"],
                "tzauto": True,
            })
            return tuple(resolved["datetime"]), context
    if zt == ZT_GREENWICH:
        return utc_dt, context
    digits = utc_to_chart_local(time_obj, utc_dt, place=place)
    return tuple(digits or utc_dt), context


def utc_to_chart_local(time_obj, utc_dt, *, place=None,
                       plus=None, zh=None, zm=None, daylight=None):
    """Convert UT digits to the chart-zone local civil tuple.

    ``time_obj`` is a ``chart.Time``-shaped object (or None); ``utc_dt`` is a
    ``(y, m, d, h, mi, s)`` tuple in UT.

    Aries display rule: GREENWICH charts may store/calculate a UT instant, but
    visible chart time still converts to the chart place/zone. LMT/LAT charts
    convert to their own solar clock (longitude, plus the equation of time for
    LAT, plus a set DST hour) through ``chart.Time.solar_clock_offset_days``,
    the forward twin of the inverse ``chart.Time`` applies, so a converted
    tuple read back on the chart's clock is the same instant.

    Conversion prefers the stored IANA ``tzid`` (zoneinfo: historical offsets
    + DST), then a coordinate lookup via ``place`` (the wx geonames fallback),
    then the static zone offset. The keyword overrides (``plus``/``zh``/
    ``zm``/``daylight``) replace the chart's static fields in the fallback —
    used by relocated-return callers that carry the RETURN place's zone.
    Returns the input digits unchanged when nothing better is known.
    """
    try:
        y, m, d, h, mi, s = [int(v) for v in tuple(utc_dt)[:6]]
    except Exception:
        return None
    if time_obj is None:
        return y, m, d, h, mi, s
    zt = int(getattr(time_obj, "zt", ZT_ZONE) or 0)
    calendar = int(getattr(time_obj, "cal", 0) or 0)
    if zt in (ZT_LOCALMEAN, ZT_LOCALAPPARENT):
        return _utc_to_solar_clock(
            (y, m, d, h, mi, s), zt, place, calendar=calendar,
            daylight=bool(
                getattr(time_obj, "daylightsaving", False) if daylight is None else daylight
            ),
        )
    tzid = _resolve_tzid(time_obj, place)
    resolved_zone = utc_to_zone_fields((y, m, d, h, mi, s), tzid, calendar=calendar)
    if resolved_zone is not None:
        return resolved_zone["datetime"]
    try:
        use_plus = bool(getattr(time_obj, "plus", True) if plus is None else plus)
        use_zh = int((getattr(time_obj, "zh", 0) if zh is None else zh) or 0)
        use_zm = int((getattr(time_obj, "zm", 0) if zm is None else zm) or 0)
        use_dst = bool(
            getattr(time_obj, "daylightsaving", False) if daylight is None else daylight
        )
        # chart.Time semantics are signed standard offset + one positive DST
        # hour.  Applying the sign after adding DST would turn UTC-5+DST into
        # UTC-6 instead of UTC-4.
        standard_minutes = use_zh * 60 + use_zm
        if not use_plus:
            standard_minutes *= -1
        total_minutes = standard_minutes + (60 if use_dst else 0)
        try:
            base = datetime.datetime(y, m, d, h, mi, s)
            local_dt = base + datetime.timedelta(minutes=total_minutes)
        except (ValueError, OverflowError):
            calendar = int(getattr(time_obj, "cal", 0) or 0)
            calflag = astrology.SE_JUL_CAL if calendar == 1 else astrology.SE_GREG_CAL
            jd = astrology.swe_julday(y, m, d, h + mi / 60.0 + s / 3600.0, calflag)
            return jd_to_civil_tuple(jd + total_minutes / 1440.0, calendar=calendar)
        return (
            local_dt.year,
            local_dt.month,
            local_dt.day,
            local_dt.hour,
            local_dt.minute,
            local_dt.second,
        )
    except Exception:
        return y, m, d, h, mi, s


def utc_to_place_local_zone(utc_dt, place, *, calendar=0):
    """Return clicked-place local display time plus ZONE fields for a UT instant.

    Relocation-style callers need both halves: the local civil clock for visible
    chart metadata and the zone fields required to build a ``chart.Time`` whose
    JD remains the original UT instant. The offset is derived from the actual
    UTC instant, avoiding ambiguous fall-back-hour drift.
    """
    try:
        y, m, d, h, mi, s = [int(v) for v in tuple(utc_dt)[:6]]
    except Exception:
        return None

    class _PlaceTime:
        pass

    place_time = _PlaceTime()
    place_time.zt = ZT_GREENWICH
    place_time.plus = True
    place_time.zh = 0
    place_time.zm = 0
    place_time.daylightsaving = False
    place_time.tzid = ""
    tzid = _resolve_tzid(place_time, place)
    resolved_zone = utc_to_zone_fields((y, m, d, h, mi, s), tzid, calendar=calendar)
    if resolved_zone is not None:
        return resolved_zone

    local_dt = utc_to_chart_local(place_time, (y, m, d, h, mi, s), place=place)
    return {
        "datetime": local_dt or (y, m, d, h, mi, s),
        "tzid": "",
        "plus": True,
        "zh": 0,
        "zm": 0,
        "daylightsaving": False,
    }
