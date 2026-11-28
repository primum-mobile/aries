# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

import astrology
import chart
import houses
import math
import planets
import options
import util


# Prenatal lunation finder. Moon minus Sun longitude (the elongation) grows
# monotonically, at 10.6-15.4 deg a day, so every target elongation is reached
# once per synodic month. Each lunation is solved by Newton's method on the
# elongation from its mean time (Meeus, Astronomical Algorithms ch. 49), at
# most about 0.6 day from the true one, so the result depends only on the
# lunation, never on the moment the search started from. The elongation is
# frame independent (tropical and sidereal longitudes differ by the same
# ayanamsha), so the finder works in tropical geocentric apparent positions in
# UT, as the old hour-by-hour search did.
_LUNATION_FLAGS = astrology.SEFLG_SWIEPH+astrology.SEFLG_SPEED
_MEAN_NEW_MOON_JD = 2451550.09766  # mean new moon of 2000-01-06 (k = 0)
_SYNODIC_MONTH = 29.530588861
_MEAN_ELONGATION_RATE = 360.0/_SYNODIC_MONTH  # deg a day
# Newton converges quadratically (error after a step about 0.05/day times the
# step squared), so a step under 1e-5 day leaves an error near 1e-11 day.
_LAST_STEP_DAYS = 1e-5
_BISECT_TOL_DAYS = 1e-9
_BRACKET_DAYS = 3.0  # around the mean lunation; the true one lies well inside


def _wrap180(deg: float) -> float:
	deg = math.fmod(deg, 360.0)
	if deg >= 180.0:
		deg -= 360.0
	elif deg < -180.0:
		deg += 360.0
	return deg


def _elongation_ut(jd_ut: float) -> tuple[float, float]:
	"""Geocentric Moon minus Sun longitude (deg, [0, 360)) and its daily rate."""
	_serr, sun = astrology.swe_calc_ut(jd_ut, astrology.SE_SUN, _LUNATION_FLAGS)
	_serr, moon = astrology.swe_calc_ut(jd_ut, astrology.SE_MOON, _LUNATION_FLAGS)
	return (moon[0]-sun[0]) % 360.0, moon[3]-sun[3]


def _newton_lunation(jd: float, target: float, lo: float, hi: float) -> float | None:
	"""Newton on the wrapped elongation inside [lo, hi]; None if it leaves it."""
	for _ in range(12):
		elong, rate = _elongation_ut(jd)
		if rate <= 0.0:
			return None
		step = _wrap180(elong-target)/rate
		jd -= step
		if not lo <= jd <= hi:
			return None
		if abs(step) < _LAST_STEP_DAYS:
			return jd
	return None


def _bisect_lunation(target: float, lo: float, hi: float) -> float:
	"""Guard: the wrapped elongation is continuous and rising across [lo, hi]."""
	while hi-lo > _BISECT_TOL_DAYS:
		mid = 0.5*(lo+hi)
		if _wrap180(_elongation_ut(mid)[0]-target) < 0.0:
			lo = mid
		else:
			hi = mid
	return 0.5*(lo+hi)


def lunation_near_ut(jd_ut: float, target: float) -> float:
	"""JD UT of the lunation (``target`` 0 new, 180 full) whose mean time is nearest ``jd_ut``."""
	phase = target/360.0
	k = round((float(jd_ut)-_MEAN_NEW_MOON_JD)/_SYNODIC_MONTH-phase)
	mean = _MEAN_NEW_MOON_JD+(k+phase)*_SYNODIC_MONTH
	lo, hi = mean-_BRACKET_DAYS, mean+_BRACKET_DAYS
	root = _newton_lunation(mean, target, lo, hi)
	if root is None:
		root = _bisect_lunation(target, lo, hi)
	return root


def _estimate_ut(jd_ut: float, target: float, elongation: float) -> float:
	"""Mean-motion estimate of the last lunation before ``jd_ut``, within about 2.5 days."""
	return jd_ut-((elongation-target) % 360.0)/_MEAN_ELONGATION_RATE


def latest_lunation_ut(jd_ut: float, target: float, elongation: float | None = None) -> float:
	"""Latest JD UT at or before ``jd_ut`` where Moon minus Sun equals ``target``.

	``target`` is 0 (new moon) or 180 (full moon); ``elongation`` is the
	elongation at ``jd_ut`` when the caller already knows it.
	"""
	jd_ut = float(jd_ut)
	if elongation is None:
		elongation = _elongation_ut(jd_ut)[0]
	root = lunation_near_ut(_estimate_ut(jd_ut, target, elongation), target)
	if root > jd_ut:
		root = lunation_near_ut(root-_SYNODIC_MONTH, target)
	return root


def _lunation_time(jd_ut: float, template, place):
	"""A Greenwich chart.Time at ``jd_ut`` in the chart's calendar (fractional seconds)."""
	calflag = astrology.SE_JUL_CAL if template.cal == chart.Time.JULIAN else astrology.SE_GREG_CAL
	y, mo, d, hours = astrology.swe_revjul(jd_ut, calflag)
	h = int(hours)
	minutes = (hours-h)*60.0
	mi = int(minutes)
	s = (minutes-mi)*60.0
	bc = y < 1
	return chart.Time(1-y if bc else y, mo, d, h, mi, s, bc, template.cal, chart.Time.GREENWICH, True, 0, 0, False, place, False)


def _ayanamsha_at(chrt, jd_ut):
	if getattr(chrt.options, 'ayanamsha', 0) == 0:
		return 0.0
	astrology.swe_set_sid_mode(astrology.ayanamsha_swe_mode(chrt.options.ayanamsha), 0, 0)
	return float(astrology.effective_ayanamsha_ut(float(jd_ut), chrt.options.ayanamsha))


class Syzygy:
	LON = 0
	LAT = 1
	RA = 2
	DECL = 3

	#for topical almutens
	TOPICALDEFAULT = 0
	TOPICALCONIUNCTIO = 1
	TOPICALOPPOSITIO = 2
	TOPICALOPPOSITIORADIX = 3
	TOPICALMOON = 4

	def __init__(self, chrt):
		self.time = chrt.time
		self.lon = chrt.planets.planets[astrology.SE_MOON].data[planets.Planet.LONG]
		# Stable semantic identity for consumers that follow the prenatal point
		# through rebuilt charts.  The longitude may later receive a continuous
		# profection/arc offset; this marker changes only when the configured
		# full-moon rule actually switches from Moon to Sun.
		self.selected_body = 'moon'

		self.flags = astrology.SEFLG_SPEED+astrology.SEFLG_SWIEPH
		if chrt.options.ayanamsha != 0:
			astrology.swe_set_sid_mode(astrology.ayanamsha_swe_mode(chrt.options.ayanamsha), 0, 0)
			self.flags |= astrology.SEFLG_SIDEREAL

		#for topical almutens
		self.lons = []

		# Sun/Moon positions at the lunation moments; a position asked twice
		# with the same arguments is calculated once.
		cache = {}

		def body_at(jd, body, ascmc2=None):
			key = (jd, body, id(ascmc2))
			if key not in cache:
				if ascmc2 is None:
					cache[key] = planets.Planet(jd, body, self.flags)
				else:
					cache[key] = planets.Planet(jd, body, self.flags, chrt.place.lat, ascmc2)
			return cache[key]

		houses_cache = {}

		def houses_at(jd):
			if jd not in houses_cache:
				houses_cache[jd] = houses.Houses(jd, 0, chrt.place.lat, chrt.place.lon, chrt.options.hsys, chrt.obl[0], chrt.options.ayanamsha, _ayanamsha_at(chrt, jd))
			return houses_cache[jd]

		if not chrt.time.bc:
			lonsun = chrt.planets.planets[astrology.SE_SUN].data[planets.Planet.LONG]
			lonmoon = chrt.planets.planets[astrology.SE_MOON].data[planets.Planet.LONG]
			elongation = (lonmoon-lonsun) % 360.0

			d, m, s = util.decToDeg(lonsun)
			lonsun = d+m/60.0+s/3600.0
			d, m, s = util.decToDeg(lonmoon)
			lonmoon = d+m/60.0+s/3600.0

			# The chart's own Sun and Moon, cut to whole arc seconds, decide the
			# phase, and when they are exactly conjunct or opposite the chart's
			# moment is the lunation (ready), as in the old search.
			diff = lonmoon-lonsun
			self.newmoon, self.ready = self.isNewMoon(diff)
			target = 0.0 if self.newmoon else 180.0
			chart_jd = float(chrt.time.jd)
			primary_jd = chart_jd
			if not self.ready:
				primary_jd = lunation_near_ut(_estimate_ut(chart_jd, target, elongation), target)
				# The chart's own (topocentric) Sun and Moon can be past the
				# lunation while the geocentric ones are not yet: the old
				# search then also stopped at the chart's moment.
				if primary_jd > chart_jd:
					primary_jd = chart_jd
					self.ready = True
				else:
					self.time = _lunation_time(primary_jd, chrt.time, chrt.place)
			primary_elongation = elongation if self.ready else target

			hses = houses_at(self.time.jd)
			moon = body_at(self.time.jd, astrology.SE_MOON, hses.ascmc2)
			if self.newmoon:
				self.lon = moon.data[planets.Planet.LONG]
			else:
				if chrt.options.syzmoon == options.Options.MOON:
					self.lon = moon.data[planets.Planet.LONG]
				elif chrt.options.syzmoon == options.Options.ABOVEHOR:
					if moon.abovehorizon:
						self.lon = moon.data[planets.Planet.LONG]
					else:
						sun = body_at(self.time.jd, astrology.SE_SUN)
						self.lon = sun.data[planets.Planet.LONG]
						self.selected_body = 'sun'
				else:
					moon = body_at(self.time.jd, astrology.SE_MOON, chrt.houses.ascmc2)
					if moon.abovehorizon:
						self.lon = moon.data[planets.Planet.LONG]
					else:
						sun = body_at(self.time.jd, astrology.SE_SUN)
						self.lon = sun.data[planets.Planet.LONG]
						self.selected_body = 'sun'

		ra, decl, dist = astrology.swe_cotrans(
			util.to_tropical_lon(self.lon, _ayanamsha_at(chrt, self.time.jd)),
			0.0, 1.0, -chrt.obl[0]
		)
		self.speculum = [self.lon, 0.0, ra, decl]

		#the other syzygy (i.e. if the syzygy was conjunction then calculate the opposition and vice versa)
		self.lon2 = chrt.planets.planets[astrology.SE_MOON].data[planets.Planet.LONG]
		if not chrt.time.bc:
			# The opposite-phase lunation before the primary one is never the
			# chart's own moment.
			secondary_jd = latest_lunation_ut(primary_jd, 180.0-target, primary_elongation)
			self.time2 = _lunation_time(secondary_jd, chrt.time, chrt.place)
			self.ready2 = False

			hses2 = houses_at(self.time2.jd)
			moon2 = body_at(self.time2.jd, astrology.SE_MOON, hses2.ascmc2)
			if not self.newmoon:
				self.lon2 = moon2.data[planets.Planet.LONG]
			else:
				if chrt.options.syzmoon == options.Options.MOON:
					self.lon2 = moon2.data[planets.Planet.LONG]
				elif chrt.options.syzmoon == options.Options.ABOVEHOR:
					if moon2.abovehorizon:
						self.lon2 = moon2.data[planets.Planet.LONG]
					else:
						sun2 = body_at(self.time2.jd, astrology.SE_SUN)
						self.lon2 = sun2.data[planets.Planet.LONG]
				else:
					moon2 = body_at(self.time2.jd, astrology.SE_MOON, chrt.houses.ascmc2)
					if moon2.abovehorizon:
						self.lon2 = moon2.data[planets.Planet.LONG]
					else:
						sun2 = body_at(self.time2.jd, astrology.SE_SUN)
						self.lon2 = sun2.data[planets.Planet.LONG]

			ra2, decl2, dist2 = astrology.swe_cotrans(
				util.to_tropical_lon(self.lon2, _ayanamsha_at(chrt, self.time2.jd)),
				0.0, 1.0, -chrt.obl[0]
			)
			self.speculum2 = [self.lon2, 0.0, ra2, decl2]

			#for topical almutens
			self.lons.append(self.lon)#Default
			if self.newmoon: #Conjunction
				self.lons.append(self.lon)
			else:
				self.lons.append(self.lon2)
			#Moon in chart of Syzygy
			moonSyz = body_at(self.time.jd, astrology.SE_MOON, houses_at(self.time.jd).ascmc2)
			moonSyz2 = body_at(self.time2.jd, astrology.SE_MOON, houses_at(self.time2.jd).ascmc2)
			if not self.newmoon: #Opposition
				if moonSyz.abovehorizon:
					self.lons.append(moonSyz.data[planets.Planet.LONG])
				else:
					sun = body_at(self.time.jd, astrology.SE_SUN)
					self.lons.append(sun.data[planets.Planet.LONG])
			else:
				if moonSyz2.abovehorizon:
					self.lons.append(moonSyz2.data[planets.Planet.LONG])
				else:
					sun2 = body_at(self.time2.jd, astrology.SE_SUN)
					self.lons.append(sun2.data[planets.Planet.LONG])
			if not self.newmoon: #OppositionRadix
				moon = body_at(self.time.jd, astrology.SE_MOON, chrt.houses.ascmc2)
				if moon.abovehorizon:
					self.lons.append(moon.data[planets.Planet.LONG])
				else:
					sun = body_at(self.time.jd, astrology.SE_SUN)
					self.lons.append(sun.data[planets.Planet.LONG])
			else:
				moon = body_at(self.time2.jd, astrology.SE_MOON, chrt.houses.ascmc2)
				if moon.abovehorizon:
					self.lons.append(moon.data[planets.Planet.LONG])
				else:
					sun = body_at(self.time.jd, astrology.SE_SUN)
					self.lons.append(sun.data[planets.Planet.LONG])
			if not self.newmoon: #Opposition Moon
				self.lons.append(moonSyz.data[planets.Planet.LONG])
			else:
				self.lons.append(moonSyz2.data[planets.Planet.LONG])


	def calcProfPos(self, prof):
		offs = float(getattr(prof, 'offs', 0.0))
		self.lon = util.normalize(self.lon+offs)
		if getattr(self, 'speculum', None) is not None:
			self.speculum[Syzygy.LON] = self.lon
		if hasattr(self, 'lon2'):
			self.lon2 = util.normalize(self.lon2+offs)
		if getattr(self, 'speculum2', None) is not None:
			self.speculum2[Syzygy.LON] = self.lon2
		if getattr(self, 'lons', None) is not None:
			self.lons = [util.normalize(lon+offs) for lon in self.lons]


	def isNewMoon(self, diff):
		newmoon = True
		ready = False

		if diff == 0.0:
			newmoon = True
			ready = True
		elif diff == 180.0 or diff == -180.0:
			newmoon = False
			ready = True
		elif diff < 0.0:
			if diff < -180.0:
				newmoon = True
			else:
				newmoon = False
		elif diff > 0.0:
			if diff > 180.0:
				newmoon = False
			else:
				newmoon = True

		return newmoon, ready
