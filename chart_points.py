# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""One identity for every chart point, shared by every technique.

A point id names what the astrologer works with: ``planet:venus``,
``asteroid:10433``, ``angle:dsc``, ``house-cusp:9``, ``point:syzygy``,
``fixstar:alTau``. ``enabled_points`` lists the points the settings enable,
without a chart. ``longitude`` finds one point in one chart. Wheel visibility
never removes a point.
"""
from dataclasses import dataclass

import asteroids
import astrology
import chart_bodies
import eclipses
import fixstars
import houses as houses_module
import mtexts
import planets
import util

PLANET_FAMILY = 'planet'
ASTEROID_FAMILY = 'asteroid'
ANGLE_FAMILY = 'angle'
CUSP_FAMILY = 'house_cusp'
POINT_FAMILY = 'point'
FIXED_STAR_FAMILY = 'fixed_star'

# Bodies in the chart's planet array, by id key. Slots 10 and 11 hold the
# ascending and descending node.
PLANET_SLOTS = {
	'sun': astrology.SE_SUN, 'moon': astrology.SE_MOON,
	'mercury': astrology.SE_MERCURY, 'venus': astrology.SE_VENUS,
	'mars': astrology.SE_MARS, 'jupiter': astrology.SE_JUPITER,
	'saturn': astrology.SE_SATURN, 'uranus': astrology.SE_URANUS,
	'neptune': astrology.SE_NEPTUNE, 'pluto': astrology.SE_PLUTO,
	'asc_node': astrology.SE_MEAN_NODE, 'desc_node': astrology.SE_TRUE_NODE,
}
PLANET_KEYS = ('sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn',
               'uranus', 'neptune', 'pluto', 'chiron', 'apogee', 'asc_node', 'desc_node')
ANGLE_KEYS = ('asc', 'mc', 'dsc', 'ic')
# Cusps 1, 4, 7 and 10 are the angles.
CUSP_NUMBERS = (2, 3, 5, 6, 8, 9, 11, 12)
ANGLE_BY_CUSP = {1: 'angle:asc', 4: 'angle:ic', 7: 'angle:dsc', 10: 'angle:mc'}

_PLANET_LABEL_KEYS = {
	'sun': 'Sun', 'moon': 'Moon', 'mercury': 'Mercury', 'venus': 'Venus',
	'mars': 'Mars', 'jupiter': 'Jupiter', 'saturn': 'Saturn', 'uranus': 'Uranus',
	'neptune': 'Neptune', 'pluto': 'Pluto', 'chiron': 'Chiron', 'apogee': 'Apogee',
	'asc_node': 'AscNode', 'desc_node': 'DescNode',
}
_ANGLE_LABEL_KEYS = {'asc': 'Asc', 'mc': 'MC', 'dsc': 'Dsc', 'ic': 'IC'}
_POINT_LABEL_KEYS = {'lof': 'LoF', 'syzygy': 'PrenatalSyzygy', 'vertex': 'Vertex'}


@dataclass(frozen=True)
class Point:
	id: str
	label: str
	family: str


def cusp_id(number):
	"""Point id of house cusp *number* (1-12); the angles for 1, 4, 7, 10."""
	number = int(number)
	return ANGLE_BY_CUSP.get(number) or 'house-cusp:%d' % number


def label(point_id, options=None):
	"""Display label of one point id, or None for an unknown id."""
	family, _, key = str(point_id).partition(':')
	if family == 'planet' and key in _PLANET_LABEL_KEYS:
		return str(mtexts.txts[_PLANET_LABEL_KEYS[key]])
	if family == 'angle' and key in _ANGLE_LABEL_KEYS:
		return str(mtexts.txts[_ANGLE_LABEL_KEYS[key]])
	if family == 'house-cusp' and key.isdigit():
		return str(mtexts.txts.get('HC%s' % key, key))
	if family == 'point':
		if key == 'eclipse':
			return eclipses.prenatal_eclipse_point_label()
		if key in _POINT_LABEL_KEYS:
			return str(mtexts.txts[_POINT_LABEL_KEYS[key]])
	if family == 'asteroid' and key.isdigit():
		return astrology.swe_get_planet_name(int(key))
	if family == 'fixstar' and key:
		return astrology.display_fixstar_name(key, options) or key
	return None


def enabled_points(options):
	"""Every point the settings enable, in reading order, without a chart."""
	ids = ['planet:' + key for key in PLANET_KEYS[:12]]
	ids += [
		'asteroid:%d' % asteroids.asteroid_body_id(number)
		for number in asteroids.normalize_asteroid_numbers(getattr(options, 'asteroids', None))
		if asteroids.asteroid_body_id(number) != astrology.SE_CHIRON
	]
	ids += ['planet:asc_node', 'planet:desc_node']
	ids += ['angle:' + key for key in ANGLE_KEYS]
	ids += ['house-cusp:%d' % number for number in CUSP_NUMBERS]
	ids += ['point:lof', 'point:syzygy', 'point:vertex', 'point:eclipse']
	ids += ['fixstar:%s' % code for code in (getattr(options, 'fixstars', None) or {})]
	return [Point(pid, label(pid, options) or pid, family(pid)) for pid in ids]


def family(point_id):
	prefix = str(point_id).partition(':')[0]
	return {
		'planet': PLANET_FAMILY, 'asteroid': ASTEROID_FAMILY, 'angle': ANGLE_FAMILY,
		'house-cusp': CUSP_FAMILY, 'point': POINT_FAMILY, 'fixstar': FIXED_STAR_FAMILY,
	}.get(prefix)


def angle_longitude(houses_obj, key):
	"""Asc, MC, Dsc or IC of *houses_obj*, with symbolic-chart overrides."""
	semantic = getattr(houses_obj, '_semantic_angle_longitudes', None) or {}
	if key in ('dsc', 'ic') and key in semantic:
		return util.normalize(float(semantic[key]))
	base = houses_obj.ascmc[houses_module.Houses.ASC if key in ('asc', 'dsc') else houses_module.Houses.MC]
	return float(base) if key in ('asc', 'mc') else util.normalize(float(base) + 180.0)


def longitude(chrt, point_id, houses=None):
	"""Longitude of *point_id* in *chrt*, or None when the chart lacks it.

	*houses* replaces the chart's own houses for angles, cusps and Vertex
	(primary directions read their own house system).
	"""
	hs = houses if houses is not None else getattr(chrt, 'houses', None)
	family_key, _, key = str(point_id).partition(':')
	try:
		if family_key == 'planet':
			return _planet_longitude(chrt, key)
		if family_key == 'asteroid':
			body = asteroids.chart_asteroid(chrt, int(key))
			if body is None or not getattr(body, 'available', True) or not body.data:
				return None
			return float(body.data[0])
		if family_key == 'angle' and key in ANGLE_KEYS:
			return angle_longitude(hs, key)
		if family_key == 'house-cusp':
			number = int(key)
			if number in ANGLE_BY_CUSP:
				return longitude(chrt, ANGLE_BY_CUSP[number], hs)
			return float(hs.cusps[number])
		if family_key == 'point':
			if key == 'lof':
				return float(chrt.fortune.fortune[0])
			if key == 'syzygy':
				return float(chrt.syzygy.lon)
			if key == 'vertex':
				return float(hs.ascmc[houses_module.Houses.VERTEX])
			if key == 'eclipse':
				return float(eclipses.selected_prenatal_eclipse_point(chrt)[2])
		if family_key == 'fixstar':
			for row in getattr(getattr(chrt, 'fixstars', None), 'data', ()) or ():
				if str(row[fixstars.FixStars.NOMNAME] or '').strip() == key:
					return float(row[fixstars.FixStars.LON])
	except (AttributeError, IndexError, KeyError, TypeError, ValueError):
		return None
	return None


def _planet_longitude(chrt, key):
	if key == 'chiron':
		body = getattr(chrt, 'chiron', None)
	elif key == 'apogee':
		body = getattr(chrt, 'apogee', None)
	elif key in PLANET_SLOTS:
		body = chrt.planets.planets[PLANET_SLOTS[key]]
	else:
		return None
	return float(body.data[planets.Planet.LONG]) if body is not None else None


def body_id(point_id, options=None):
	"""Swiss body id of a planet or asteroid id (glyph and colour lookup), else None."""
	family_key, _, key = str(point_id).partition(':')
	if family_key == 'asteroid' and key.isdigit():
		return int(key)
	if family_key != 'planet':
		return None
	if key == 'chiron':
		return astrology.SE_CHIRON
	if key == 'apogee':
		return chart_bodies.apogee_id(options)
	return PLANET_SLOTS.get(key)
