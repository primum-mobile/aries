# -*- coding: utf-8 -*-
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Untimed charts ("Birth time unknown"): the one rule and the cast moment.

A chart whose record carries ``time_unknown: true`` has no usable clock time.
It is cast at the moment ``options.untimedcast`` chooses for its local date
and place (local civil noon, or the Sun's rising), and everything derived from
its angles or Lots is unsupported. Techniques ask this module where they
resolve their point universe and declare ``unsupported(UNSUPPORTED_REASON)``
for the families below; they never exclude those points silently.

Points of a different, timed moment stay supported: a transit chart's own
angles, a return chart's angles. What is unsupported is anything derived from
the untimed chart's angles or Lots.

Engine level: no daemon imports.
"""

import astrology


# Machine reason token, the same snake_case form as every other
# ``unsupported(reason)`` in the engine (searchcatalog). User-facing text comes
# from a localized key, never from this value.
UNSUPPORTED_REASON = "birth_time_unknown"

CAST_NOON = 'noon'
CAST_SUNRISE = 'sunrise'
CAST_MODES = (CAST_NOON, CAST_SUNRISE)
DEFAULT_CAST = CAST_NOON

ANGLE_FAMILIES = frozenset({
	'asc', 'dsc', 'mc', 'ic', 'vertex', 'antivertex', 'eastpoint',
})
LOT_FAMILIES = frozenset({'fortune', 'lot'})
# Houses are counted from the (unknown) Ascendant: house cusps and the house
# position of any point are omitted for an untimed chart.
HOUSE_FAMILIES = frozenset({'cusp', 'house'})
UNTIMED_FAMILIES = ANGLE_FAMILIES | LOT_FAMILIES | HOUSE_FAMILIES

# Whole techniques bound to the clock time (RAMC, horizon, angles or day/night
# sect). Each is unavailable for an untimed chart with UNSUPPORTED_REASON; none
# computes from the noon/sunrise guess. Technique ids are
# the coordinator's registry: add a technique here, never a local exclusion.
CLOCK_BOUND_TECHNIQUES = frozenset({
	'primary_directions',      # every PD system: RAMC, poles, semi-arcs
	'profections',             # profected Ascendant sign (annual, monthly, mundane)
	'lord_of_year',
	'astrocartography',        # angular lines of the cast moment
	'mundane_view',            # mundane / ascensional / astrolabe / polar / sphere / square chart
	'firdaria',                # sect order
	'zodiacal_releasing',      # released from Lots
	'sect',                    # day/night sect and every score component using it
	'void_of_course',          # the Moon's last aspect before ingress: hours matter
})

# Hosted techniques that keep their own timed moment never inherit the flag.

# Holders of a radix: ChartSession / HeadlessChartSession / ChartContext carry
# ``chart`` and ``radix``; any derived object that keeps its source chart as
# ``radix`` is followed the same way.
_LINK_ATTRS = ('radix', 'chart')
_MAX_LINKS = 8

# Same Sun disc convention as the engine's planetary-hours rise helper
# (hours.PlanetaryHours) and riseset.RiseSet.
_SUNRISE_FLAGS = (
	astrology.SE_CALC_RISE
	| astrology.SE_BIT_DISC_CENTER
	| astrology.SE_BIT_NO_REFRACTION
)


def _own_flag(obj):
	try:
		return (getattr(obj, 'time_unknown', False) is True
			or getattr(obj, 'untimed_origin', False) is True)
	except Exception:
		return False


def mark_derived(derived, source):
	"""Mark a chart built from an untimed radix's moment as untimed too.

	For radix-derived charts only: secondary progressions, solar arc, directed
	and PD-in-chart charts, profection charts, harmonic/varga charts, and a
	composite/Davison with an untimed partner. Transits, returns, election,
	horary and event charts are cast at a real moment and are never marked.
	Sets ``untimed_origin`` (never ``time_unknown``), so the derived chart's own
	moment is not recast to noon/sunrise. Returns *derived*.
	"""
	if derived is None or not is_untimed(source):
		return derived
	try:
		derived.untimed_origin = True
		if derived is not source and getattr(derived, 'time_unknown', False):
			# A deep copy of the radix (solar arc) inherited the radix's own
			# flag: its moment is the derived one, never recast to noon/sunrise.
			derived.time_unknown = False
	except Exception:
		return derived
	# Its houses were built before the mark: rebuild them as the "None" wheel.
	houses_obj = getattr(derived, 'houses', None)
	rebuild = getattr(derived, 'setHouseSystem', None)
	if callable(rebuild) and getattr(houses_obj, 'ui_hsys', None) != 'Z':
		rebuild()
	return derived


def is_untimed(chrt):
	"""True when *chrt* is an untimed chart or derives from an untimed radix.

	*chrt* is a Chart, or a session/context that holds the chart and its radix
	(``ChartSession``, ``HeadlessChartSession``, ``chart_context.ChartContext``).
	The walk follows ``radix`` and ``chart`` links, so a transit, progression or
	comparison context over an untimed radix answers True.
	"""
	stack = [chrt]
	seen = set()
	while stack and len(seen) < _MAX_LINKS:
		obj = stack.pop()
		if obj is None or id(obj) in seen:
			continue
		seen.add(id(obj))
		if _own_flag(obj):
			return True
		for attr in _LINK_ATTRS:
			try:
				linked = getattr(obj, attr, None)
			except Exception:
				linked = None
			if linked is not None and linked is not obj:
				stack.append(linked)
	return False


def angle_points_supported(chrt):
	"""Asc, Dsc, MC, IC and the angle-derived points (Vertex, Antivertex,
	East Point) of *chrt* or its radix."""
	return not is_untimed(chrt)


def lots_supported(chrt):
	"""Fortune and every configured Lot of *chrt* or its radix."""
	return not is_untimed(chrt)


def point_unsupported_reason(chrt, family):
	"""``UNSUPPORTED_REASON`` for an angle or Lot family of an untimed chart,
	else None. *family* is one of ``UNTIMED_FAMILIES`` (case-insensitive)."""
	key = str(family or '').strip().lower()
	if key not in UNTIMED_FAMILIES:
		return None
	return UNSUPPORTED_REASON if is_untimed(chrt) else None


def houses_supported(chrt):
	"""House cusps and house positions of points of *chrt* or its radix."""
	return not is_untimed(chrt)


def sect_supported(chrt):
	"""Day/night sect of *chrt* or its radix."""
	return not is_untimed(chrt)


def technique_unsupported_reason(chrt, technique):
	"""``UNSUPPORTED_REASON`` when *technique* (one of
	``CLOCK_BOUND_TECHNIQUES``) is unavailable for *chrt*, else None."""
	key = str(technique or '').strip().lower()
	if key not in CLOCK_BOUND_TECHNIQUES:
		return None
	return UNSUPPORTED_REASON if is_untimed(chrt) else None


# Localized text a surface shows for an unavailable technique (frontend key,
# present in every catalog).
UNAVAILABLE_KEY = "untimed.unavailable"


def unavailable_payload(technique, *sources, **extra):
	"""The shared unavailable payload for a clock-bound *technique* when any of
	*sources* (charts, sessions or contexts) is untimed, else None.

	Shape: ``{"unavailable": True, "reason": UNSUPPORTED_REASON,
	"reasonKey": UNAVAILABLE_KEY, **extra}``. Views render their existing
	unavailable state from it; never a blank surface.
	"""
	for source in sources:
		reason = technique_unsupported_reason(source, technique)
		if reason is not None:
			return {"unavailable": True, "reason": reason, "reasonKey": UNAVAILABLE_KEY, **extra}
	return None


# ---------------------------------------------------------------------------
# Cast moment
# ---------------------------------------------------------------------------

def cast_mode(options):
	"""The cast moment ``options.untimedcast`` selects ('noon' or 'sunrise')."""
	value = str(getattr(options, 'untimedcast', DEFAULT_CAST) or DEFAULT_CAST)
	return value if value in CAST_MODES else DEFAULT_CAST


def _local_time(time_obj, place, hour, minute, second):
	import chart
	return chart.Time(
		time_obj.origyear, time_obj.origmonth, time_obj.origday,
		hour, minute, second,
		time_obj.bc, time_obj.cal, time_obj.zt,
		time_obj.plus, time_obj.zh, time_obj.zm, time_obj.daylightsaving,
		place, False,
		tzid=getattr(time_obj, 'tzid', ''),
		tzauto=getattr(time_obj, 'tzauto', False),
	)


def sunrise_clock(noon_time, place, options=None):
	"""Local clock (h, m, s) of the Sun's rising on *noon_time*'s local date, or
	None when the Sun does not rise that day (polar day or night).

	One Swiss Ephemeris ``swe_rise_trans`` call from local midnight.
	"""
	import common
	common.ensure_swe_ready(getattr(options, 'asteroid_ephe_path', None))
	midnight_ut = noon_time.jd - 0.5
	try:
		ret, rise_ut, _serr = astrology.swe_rise_trans(
			midnight_ut, astrology.SE_SUN, '', astrology.SEFLG_SWIEPH,
			_SUNRISE_FLAGS, place.lon, place.lat, float(place.altitude), 0.0, 0.0,
		)
	except Exception:
		return None
	# Read the code signed: no rising is -2, which the extension hands over
	# as 4294967294.
	ret = astrology.signed_swe_ret(ret)
	if ret is None or ret < 0 or not (midnight_ut <= rise_ut < midnight_ut + 1.0):
		return None
	total = int(round(12 * 3600 + (rise_ut - noon_time.jd) * 86400.0))
	total = max(0, min(total, 24 * 3600 - 1))
	return total // 3600, (total % 3600) // 60, total % 60


def moon_day_range(chrt):
	"""The Moon's longitudes ``(start, end)`` at local civil 00:00 and 24:00 of
	an untimed chart's local date and zone, or None.

	Only for a chart that is itself untimed (``chrt.time_unknown is True``):
	derived, progressed, harmonic and timed charts answer None. Longitudes are
	in the chart's own zodiac: the chart's planet flags (tropical, or sidereal
	with the selected ayanamsha, topocentric when set) inside the chart's own
	ephemeris context. The Moon moves forward, so its possible positions that
	day are the forward arc from start to end. Two Swiss Ephemeris calls.
	"""
	if getattr(chrt, 'time_unknown', False) is not True:
		return None
	time_obj = getattr(chrt, 'time', None)
	if time_obj is None:
		return None
	import common
	from aries.astrology.ephemeris_context import EphemerisContext
	# The zone fields are fixed per chart, so local midnight is the cast
	# moment minus its local clock time.
	clock_days = (time_obj.hour + time_obj.minute / 60.0 + time_obj.second / 3600.0) / 24.0
	midnight_ut = time_obj.jd - clock_days
	context = EphemerisContext.for_chart(chrt, ephe_path=common.get_ephe_path())
	with context.activate():
		pflag = chrt._planet_calc_flag()
		longitudes = []
		for jd in (midnight_ut, midnight_ut + 1.0):
			_serr, data = astrology.swe_calc_ut(jd, astrology.SE_MOON, pflag)
			longitudes.append(float(data[0]) % 360.0)
	return longitudes[0], longitudes[1]


def cast_time(time_obj, place, options):
	"""A ``chart.Time`` on *time_obj*'s local date and zone at the cast moment.

	The clock fields of *time_obj* are ignored. 'sunrise' falls back to noon
	when the Sun does not rise on that date at that place.
	"""
	noon = _local_time(time_obj, place, 12, 0, 0)
	if cast_mode(options) != CAST_SUNRISE:
		return noon
	clock = sunrise_clock(noon, place, options)
	if clock is None:
		return noon
	return _local_time(time_obj, place, *clock)
