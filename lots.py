# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Lots: A + B − C over the chart's points.

A lot names three terms. A term is
  - a point id from ``chart_points`` (``planet:venus``, ``house-cusp:9``),
  - ``ruler:<term>``: the ruler of the sign the term falls in,
  - ``degree:<n>``: a fixed zodiac degree,
  - ``lot:<name>``: another lot.
Outer-ring points (midpoints, antiscia, dodecatemoria) are not terms: they
are projections of other points, so a formula names the source point.
A lot may have its own night or female formula, or reverse B and C at night
or for a woman. Fortune is a lot like the others, built from the Fortune
setting.

The settings hold each lot as a plain dict (``LotDef.to_json``). Lots read the
chart through a sky: point positions, sect, sex and the rulership table. A
chart is one sky; a moment sampled by aspect timing is another.
"""
from dataclasses import dataclass, replace

import mtexts
import util

FORMULA_KINDS = ('formula', 'night', 'female')
_SIGN_KEYS = ('Ari', 'Tau', 'Gem', 'Can', 'Leo2', 'Vir', 'Lib', 'Sco', 'Sag', 'Cap', 'Aqu', 'Pis')
# Sun..Saturn: the planets that rule signs.
_RULER_IDS = ('planet:sun', 'planet:moon', 'planet:mercury', 'planet:venus',
              'planet:mars', 'planet:jupiter', 'planet:saturn')
# Fortune settings (chart.Chart.LFMOONSUN, LFDSUNMOON, LFDMOONSUN).
FORTUNE_MOON_SUN, FORTUNE_DAY_SUN_MOON, FORTUNE_DAY_MOON_SUN = 0, 1, 2


@dataclass(frozen=True)
class LotDef:
	name: str
	formula: tuple
	night: tuple = None
	female: tuple = None
	reverse_at_night: bool = False
	reverse_for_female: bool = False
	active: bool = True

	def to_json(self):
		return {
			'name': self.name,
			'formula': list(self.formula),
			'night': list(self.night) if self.night else None,
			'female': list(self.female) if self.female else None,
			'reverseAtNight': self.reverse_at_night,
			'reverseForFemale': self.reverse_for_female,
			'active': self.active,
		}


@dataclass(frozen=True)
class Lot:
	"""One computed lot. ``regime`` names every discrete choice behind
	``lon`` (sect, sex, rulers, events) and changes only where ``lon`` jumps."""
	name: str
	index: int
	lon: float
	regime: tuple


def _terms(value, field):
	if value is None and field != 'formula':
		return None
	if not isinstance(value, (list, tuple)) or len(value) != 3:
		raise ValueError('%s needs three terms' % field)
	terms = tuple(str(term).strip() for term in value)
	for term in terms:
		check_term(term)
	return terms


def check_term(term):
	"""Raise ValueError unless *term* is a well-formed term."""
	kind, _, rest = term.partition(':')
	if kind == 'ruler':
		return check_term(rest)
	if kind == 'degree':
		float(rest)
		return
	if not rest:
		raise ValueError('unknown term %r' % term)


def from_json(data):
	if not isinstance(data, dict):
		raise ValueError('a lot is an object')
	name = str(data.get('name') or '').strip()
	if not name:
		raise ValueError('a lot needs a name')
	return LotDef(
		name=name,
		formula=_terms(data.get('formula'), 'formula'),
		night=_terms(data.get('night'), 'night'),
		female=_terms(data.get('female'), 'female'),
		reverse_at_night=bool(data.get('reverseAtNight', False)),
		reverse_for_female=bool(data.get('reverseForFemale', False)),
		active=bool(data.get('active', True)),
	)


_catalog_cache = ([], ())


def catalog(options):
	"""The settings' lots as LotDefs, in settings order."""
	global _catalog_cache
	stored = list(getattr(options, 'arabicparts', None) or ())
	if stored != _catalog_cache[0]:
		_catalog_cache = (stored, tuple(from_json(item) for item in stored))
	return _catalog_cache[1]


def with_lot_renamed(lot, old, new):
	"""*lot* with every reference to lot *old* naming *new* instead."""
	def rename(term):
		if term.startswith('ruler:'):
			return 'ruler:' + rename(term[len('ruler:'):])
		return 'lot:' + new if term == 'lot:' + old else term
	changes = {kind: tuple(rename(term) for term in getattr(lot, kind))
	           for kind in FORMULA_KINDS if getattr(lot, kind)}
	return replace(lot, **changes)


def fortune_lot(fortune_setting):
	moon_sun = ('angle:asc', 'planet:moon', 'planet:sun')
	if fortune_setting == FORTUNE_DAY_SUN_MOON:
		return LotDef('', ('angle:asc', 'planet:sun', 'planet:moon'), reverse_at_night=True)
	return LotDef('', moon_sun, reverse_at_night=fortune_setting == FORTUNE_DAY_MOON_SUN)


def uses_fixed_stars(defs):
	return any('fixstar:' in term for lot in defs if lot.active for kind in FORMULA_KINDS
	           for term in getattr(lot, kind) or ())


def active_formula(lot, day, male):
	"""The terms *lot* uses for this sect and sex, and the choices made."""
	terms, source = lot.formula, 'formula'
	if not male and lot.female:
		terms, source = lot.female, 'female'
	if not day and lot.night:
		terms, source = lot.night, 'night'
	reverse = ((not day and lot.reverse_at_night and not lot.night)
	           != (not male and lot.reverse_for_female and not lot.female))
	if reverse:
		terms = (terms[0], terms[2], terms[1])
	choices = []
	if lot.reverse_at_night or lot.night:
		choices.append(('sect', 'day' if day else 'night'))
	if lot.reverse_for_female or lot.female:
		choices.append(('sex', 'male' if male else 'female'))
	return terms, (source, reverse, tuple(choices))


def ruler(options, sign):
	"""Domicile ruler of *sign* (0-11) in the settings' dignity table."""
	for index, point_id in enumerate(_RULER_IDS):
		if options.dignities[index][0][sign]:
			return point_id
	return None


def compute(defs, sky):
	"""Every active lot of *defs* the sky can place, in settings order."""
	evaluator = _Evaluator(defs, sky)
	result = []
	for index, lot in enumerate(defs):
		if lot.active:
			value = evaluator.lot(lot)
			if value is not None:
				result.append(Lot(lot.name, index, value[0], value[1]))
	return tuple(result)


class _Evaluator:
	def __init__(self, defs, sky):
		self.sky = sky
		self.by_name = {lot.name: lot for lot in defs}
		self.fortune = fortune_lot(getattr(sky.options, 'lotoffortune', FORTUNE_MOON_SUN))
		self.done = {}
		self.open = set()

	def lot(self, lot):
		key = lot.name  # Fortune's name is empty; every other lot has one
		if key in self.done:
			return self.done[key]
		if key in self.open:
			return None  # a lot that depends on itself has no position
		self.open.add(key)
		terms, choices = active_formula(lot, self.sky.day, self.sky.male)
		values = [self.term(term) for term in terms]
		self.open.discard(key)
		value = None
		if None not in values:
			(a, ra), (b, rb), (c, rc) = values
			value = (util.normalize(a + b - c), ('lot', choices, (ra, rb, rc)))
		self.done[key] = value
		return value

	def term(self, term):
		kind, _, rest = term.partition(':')
		if kind == 'ruler':
			inner = self.term(rest)
			if inner is None:
				return None
			sign = int(inner[0] // 30.0) % 12
			planet = ruler(self.sky.options, sign)
			position = self.sky.position(planet) if planet else None
			return None if position is None else (position[0], ('ruler', sign, planet, inner[1]))
		if kind == 'degree':
			return float(rest) % 360.0, None
		if kind == 'lot':
			lot = self.by_name.get(rest)
			value = self.lot(lot) if lot is not None else None
			return None if value is None else (value[0], (term, value[1]))
		if term == 'point:lof':
			value = self.lot(self.fortune)
			return None if value is None else (value[0], ('fortune', value[1]))
		return self.sky.position(term)


class ChartSky:
	"""A chart as a sky. *houses* replaces the chart's own houses."""

	def __init__(self, chrt, houses=None):
		import chart_points
		self._points = chart_points
		self.chart = chrt
		self.houses = houses
		self.options = chrt.options
		self.day = bool(chrt.fortune.abovehorizon)
		self.male = bool(getattr(chrt, 'male', True))

	def position(self, point_id):
		lon = self._points.longitude(self.chart, point_id, self.houses)
		if lon is None:
			return None
		if point_id == 'point:syzygy':
			return lon, ('syzygy', _syzygy_event(self.chart.syzygy))
		if point_id == 'point:eclipse':
			return lon, ('eclipse',)
		return lon, None


def _syzygy_event(syz):
	supplied = getattr(syz, 'regime', None)
	if supplied is not None:
		return supplied
	jd = getattr(getattr(syz, 'time', None), 'jd', None)
	return (round(float(jd), 7) if jd is not None else None, getattr(syz, 'newmoon', None))


def chart_lots(chrt, houses=None):
	"""The chart's lots; *houses* supplies the cusps (default: the chart's)."""
	return compute(catalog(chrt.options), ChartSky(chrt, houses))


def term_text(term, options=None):
	"""Formula notation of one term: point label, ``!`` for a ruler, ``13°Ari``."""
	import chart_points
	kind, _, rest = term.partition(':')
	if kind == 'ruler':
		return term_text(rest, options) + '!'
	if kind == 'degree':
		degree = int(float(rest)) % 360
		return '%d°%s' % (degree % 30, mtexts.txts.get(_SIGN_KEYS[degree // 30], _SIGN_KEYS[degree // 30]))
	if kind == 'lot':
		return rest
	return chart_points.label(term, options) or term


def formula_text(terms, options=None):
	a, b, c = (term_text(term, options) for term in terms)
	return '%s + %s - %s' % (a, b, c)
