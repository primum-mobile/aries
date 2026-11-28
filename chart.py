# -*- coding: utf-8 -*-
# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

import copy
import math
import datetime
from contextlib import contextmanager
from contextvars import ContextVar
import astrology
import chart_bodies
import planets
import houses
import fixstars
import midpoints
import riseset
import asteroids
import pd_point_selection
from engine import orb_policy
import zodpars
import antzodpars
import options
import hours
import almutens
import fortune
# ###########################################
# Roberto change – V 7.3.0
import firdaria
# ###########################################
import munfortune
import arabicparts
import antiscia
import customerpd
import syzygy
import util
import mtexts
import geonames
import common
from aries.astrology.ephemeris_context import EphemerisContext


_DEFER_ASPECT_MATRICES = ContextVar("defer_chart_aspect_matrices", default=False)
_ASPECT_MATRIX_FIELDS = ("aspmatrix", "aspmatrixAscMC", "aspmatrixH")


@contextmanager
def defer_aspect_matrices():
	"""Build private trial charts without eagerly materializing aspect tables.

	Canonical geometry and speeds are unchanged. Matrix recalculations invalidate
	their caches; an actual reader materializes the same tables on demand. The
	request-local scope also covers builders that clone an existing chart.
	"""
	token = _DEFER_ASPECT_MATRICES.set(True)
	try:
		yield
	finally:
		_DEFER_ASPECT_MATRICES.reset(token)


def semantic_angle_longitude(chrt, angle_key):
	"""Resolve one of ASC/DSC/MC/IC, including symbolic-chart overrides."""
	key = 'dsc' if str(angle_key).lower() in ('dc', 'desc', 'dsc') else str(angle_key).lower()
	try:
		explicit = chrt._semantic_angle_longitudes
	except AttributeError:
		explicit = None
	if explicit is not None and key in explicit:
		return util.normalize(float(explicit[key]))
	if key == 'asc':
		return float(chrt.houses.ascmc[houses.Houses.ASC])
	if key == 'mc':
		return float(chrt.houses.ascmc[houses.Houses.MC])
	if key == 'dsc':
		return util.normalize(float(chrt.houses.ascmc[houses.Houses.ASC]) + 180.0)
	if key == 'ic':
		return util.normalize(float(chrt.houses.ascmc[houses.Houses.MC]) + 180.0)
	raise ValueError('Unsupported chart angle: %s' % angle_key)


# if long is 'E' or/and lat is 'S' -> negate value

class Time:
	"""Time of Birth.

	Attributes stored per instance:
	  year, month, day, hour, minute, second  — civil datetime components
	  bc        — True if BCE date
	  cal       — GREGORIAN or JULIAN calendar system
	  zt        — zone/time type (ZONE, GREENWICH, LOCALMEAN, LOCALAPPARENT)
	  plus      — True if timezone offset is positive (east of Greenwich)
	  zh, zm    — timezone hour and minute offset
	  daylightsaving — True if DST is active
	  tzid      — Olson timezone ID string (e.g. 'America/New_York'), or ''
	  tzauto    — True if timezone was auto-detected from coordinates
	"""

	# Calendar systems
	GREGORIAN = 0  # Gregorian calendar (modern, post-1582)
	JULIAN = 1     # Julian calendar (pre-1582 / historical dates)

	# Time interpretation modes (zt field)
	ZONE = 0            # Standard zone time: UTC + (zh:zm) offset supplied by user
	GREENWICH = 1       # Greenwich Mean Time / UTC: no offset applied
	LOCALMEAN = 2       # Local Mean Time: offset computed from geographic longitude
	LOCALAPPARENT = 3   # Local Apparent (True Solar) Time: includes equation of time

	HOURSPERDAY = 24.0

	@staticmethod
	def _gregorian_days_in_month(year, month):
		if month == 12:
			next_month = datetime.date(int(year) + 1, 1, 1)
		else:
			next_month = datetime.date(int(year), int(month) + 1, 1)
		return int((next_month - datetime.timedelta(days=1)).day)

	@classmethod
	def _calendar_shift_fields(cls, y, m, d, h, mi, s, unit, delta):
		y = int(y)
		m = int(m)
		d = int(d)
		h = int(h)
		mi = int(mi)
		s = int(s)
		delta = int(delta)
		if unit == 'second':
			step = abs(delta)
			for _ in range(step):
				if delta >= 0:
					y, m, d, h, mi, s = util.addSecs(y, m, d, h, mi, s, 1)
				else:
					y, m, d, h, mi, s = util.subtractSecs(y, m, d, h, mi, s, 1)
			return y, m, d, h, mi, s
		if unit == 'minute':
			step = abs(delta)
			for _ in range(step):
				if delta >= 0:
					y, m, d, h, mi = util.addMins(y, m, d, h, mi, 1)
				else:
					y, m, d, h, mi = util.subtractMins(y, m, d, h, mi, 1)
			return y, m, d, h, mi, s
		if unit == 'hour':
			step = abs(delta)
			for _ in range(step):
				if delta >= 0:
					y, m, d, h = util.addHour(y, m, d, h)
				else:
					y, m, d, h = util.subtractHour(y, m, d, h)
			return y, m, d, h, mi, s
		if unit == 'day':
			step = abs(delta)
			for _ in range(step):
				if delta >= 0:
					y, m, d = util.incrDay(y, m, d)
				else:
					y, m, d = util.decrDay(y, m, d)
			return y, m, d, h, mi, s
		if unit == 'week':
			return cls._calendar_shift_fields(y, m, d, h, mi, s, 'day', delta * 7)
		if unit == 'month':
			step = abs(delta)
			for _ in range(step):
				if delta >= 0:
					y, m = util.incrMonth(y, m)
				else:
					y, m = util.decrMonth(y, m)
			d = min(d, cls._gregorian_days_in_month(y, m))
			return y, m, d, h, mi, s
		if unit == 'year':
			y += delta
			d = min(d, cls._gregorian_days_in_month(y, m))
		return y, m, d, h, mi, s

	@classmethod
	def _resolved_zone_local_datetime(cls, y, m, d, h, mi, s, tzid, prefer_dst=None, direction=1):
		zoneinfo_cls = getattr(geonames, 'ZoneInfo', None)
		if not tzid or zoneinfo_cls is None:
			return None
		try:
			zone = zoneinfo_cls(tzid)
			naive_dt = datetime.datetime(int(y), int(m), int(d), int(h), int(mi), int(s))
		except Exception:
			return None

		candidates = []
		for fold in (0, 1):
			try:
				aware = naive_dt.replace(tzinfo=zone, fold=fold)
				roundtrip = aware.astimezone(datetime.timezone.utc).astimezone(zone)
				candidates.append((fold, aware, roundtrip))
			except Exception:
				continue

		valid = [item for item in candidates if item[2].replace(tzinfo=None) == naive_dt]
		if valid:
			if len(valid) == 1 or valid[0][1].utcoffset() == valid[-1][1].utcoffset():
				return valid[0][2]
			for item in valid:
				if bool(item[2].dst()) == bool(prefer_dst):
					return item[2]
			return valid[0][2] if direction >= 0 else valid[-1][2]

		if not candidates:
			return None
		sort_key = lambda item: item[2].astimezone(datetime.timezone.utc)
		chosen = max(candidates, key=sort_key) if direction >= 0 else min(candidates, key=sort_key)
		return chosen[2]

	@staticmethod
	def _zone_fields_from_local_datetime(local_dt):
		try:
			total_offset = local_dt.utcoffset()
			dst_offset = local_dt.dst()
		except Exception:
			return None
		if total_offset is None:
			return None
		if dst_offset is None:
			dst_offset = datetime.timedelta(0)
		total_minutes = int(total_offset.total_seconds() // 60)
		dst_minutes = int(dst_offset.total_seconds() // 60)
		standard_minutes = total_minutes - dst_minutes
		plus = standard_minutes >= 0
		absolute_minutes = abs(standard_minutes)
		return {
			'plus': plus,
			'zh': absolute_minutes // 60,
			'zm': absolute_minutes % 60,
			'daylightsaving': dst_minutes != 0,
		}

	@classmethod
	def step_datetime_fields(cls, y, m, d, h, mi, s, unit, delta, bc, cal, zt, plus, zh, zm, daylightsaving, place, tzid=''):
		direction = 1 if int(delta) >= 0 else -1
		if (not bc) and cal == Time.GREGORIAN and zt == Time.ZONE and place is not None and tzid:
			current_local = cls._resolved_zone_local_datetime(
				y, m, d, h, mi, s, tzid,
				prefer_dst=daylightsaving,
				direction=direction,
			)
			if current_local is not None:
				if unit in ('second', 'minute', 'hour'):
					if unit == 'second':
						step = datetime.timedelta(seconds=int(delta))
					elif unit == 'minute':
						step = datetime.timedelta(minutes=int(delta))
					else:
						step = datetime.timedelta(hours=int(delta))
					target_local = (current_local.astimezone(datetime.timezone.utc) + step).astimezone(current_local.tzinfo)
				else:
					target_fields = cls._calendar_shift_fields(
						current_local.year, current_local.month, current_local.day,
						current_local.hour, current_local.minute, current_local.second,
						unit, delta,
					)
					target_local = cls._resolved_zone_local_datetime(
						target_fields[0], target_fields[1], target_fields[2],
						target_fields[3], target_fields[4], target_fields[5],
						tzid,
						prefer_dst=bool(current_local.dst()),
						direction=direction,
					)
				if target_local is not None:
					resolved_zone = cls._zone_fields_from_local_datetime(target_local)
					if resolved_zone is not None:
						return {
							'tuple': (
								int(target_local.year), int(target_local.month), int(target_local.day),
								int(target_local.hour), int(target_local.minute), int(target_local.second),
							),
							'plus': resolved_zone['plus'],
							'zh': resolved_zone['zh'],
							'zm': resolved_zone['zm'],
							'daylightsaving': resolved_zone['daylightsaving'],
						}

		target_fields = cls._calendar_shift_fields(y, m, d, h, mi, s, unit, delta)
		return {
			'tuple': tuple(int(v) for v in target_fields),
			'plus': plus,
			'zh': zh,
			'zm': zm,
			'daylightsaving': daylightsaving,
		}

	@staticmethod
	def equation_of_time(jd_ut):
		"""Equation of time E = LAT − LMT, in days, at the UT instant ``jd_ut``.

		Swiss Ephemeris ``swe_time_equ`` contract (input is UT).  E is positive
		when the sundial runs ahead of the mean clock (about +16.4 min on
		3 November, −14.2 min on 11 February).  Hence LAT = LMT + E and
		LMT = LAT − E.
		"""
		_ret, te, _serr = astrology.swe_time_equ(float(jd_ut))
		return float(te)

	@staticmethod
	def solar_clock_offset_days(jd_ut, longitude, zt):
		"""Offset from UT to the mean or apparent solar clock at signed longitude."""
		offset = longitude / 360.0
		if zt == Time.LOCALAPPARENT:
			offset += Time.equation_of_time(jd_ut)
		return offset

	@staticmethod
	def apparent_clock_equation(jd_lat, lon_hours):
		"""E (days) for a Local Apparent clock reading ``jd_lat``.

		``jd_lat`` is the apparent clock time written as a Julian day and
		``lon_hours`` the signed geographic longitude in hours (east +).  E is
		evaluated at the UT of that reading (LAT − E − longitude), iterated as
		Swiss Ephemeris' ``swe_lat_to_lmt`` does.
		"""
		jd_ut = float(jd_lat) - float(lon_hours) / Time.HOURSPERDAY
		te = Time.equation_of_time(jd_ut)
		for _ in range(2):
			te = Time.equation_of_time(jd_ut - te)
		return te

	def __init__(self, year, month, day, hour, minute, second, bc, cal, zt, plus, zh, zm, daylightsaving, place, full = True, tzid='', tzauto=False): #zt is zonetime, zh is zonehour, zm is zoneminute, full means to calculate everything e.g. FixedStars, MidPoints, ...
		self.tzid = tzid or ''
		self.tzauto = bool(tzauto)
		zone_offset_seconds = None
		if self.tzauto and (not bc) and zt == Time.ZONE:
			zone_year, zone_month, zone_day = year, month, day
			if cal == Time.JULIAN:
				local_jd = astrology.swe_julday(year, month, day, 0.0, astrology.SE_JUL_CAL)
				zone_year, zone_month, zone_day, _ = astrology.swe_revjul(local_jd, astrology.SE_GREG_CAL)
			resolved_zone = geonames.Geonames.resolve_zone_fields(zone_year, zone_month, zone_day, hour, minute, second, place, self.tzid)
			if resolved_zone is not None:
				self.tzid = resolved_zone['tzid']
				local_dt = self._resolved_zone_local_datetime(
					zone_year, zone_month, zone_day, hour, minute, second, self.tzid,
					prefer_dst=daylightsaving,
				)
				if local_dt is not None and local_dt.utcoffset() is not None:
					zone_fields = self._zone_fields_from_local_datetime(local_dt)
					plus = zone_fields['plus']
					zh = zone_fields['zh']
					zm = zone_fields['zm']
					daylightsaving = zone_fields['daylightsaving']
					zone_offset_seconds = local_dt.utcoffset().total_seconds()

		astro_year = 1 - year if bc else year
		self.year = astro_year
		self.month = month
		self.day = day
		self.origyear = year
		self.origmonth = month
		self.origday = day
		self.hour = hour
		self.minute = minute
		self.second = second
		self.bc = bc
		self.cal = cal
		self.zt = zt
		self.plus = plus
		self.zh = zh
		self.zm = zm
		self.daylightsaving = daylightsaving

		calflag = astrology.SE_JUL_CAL if cal == Time.JULIAN else astrology.SE_GREG_CAL
		local_midnight = astrology.swe_julday(astro_year, month, day, 0.0, calflag)
		clock_hours = hour + minute / 60.0 + second / 3600.0
		ut_hours = clock_hours

		self.dyear, self.dmonth, self.dday, self.dhour, self.dmin, self.dsec = year, month, day, hour, minute, second
		if self.daylightsaving:
			ut_hours -= 1.0
			self.dhour -= 1
			if ut_hours < 0.0:
				dy, self.dmonth, self.dday, _ = astrology.swe_revjul(local_midnight - 1.0, calflag)
				self.dyear = 1 - dy if bc else dy
				self.dhour += int(Time.HOURSPERDAY)

		if zt == Time.ZONE:
			if zone_offset_seconds is not None:
				# Historical IANA local-mean-time offsets can include seconds.  The
				# exposed hour/minute fields are for display and persistence; the JD
				# must use the exact offset of this local civil instant.
				ut_hours = clock_hours - zone_offset_seconds / 3600.0
			else:
				zone_hours = zh + zm / 60.0
				ut_hours -= zone_hours if plus else -zone_hours
		elif zt in (Time.LOCALMEAN, Time.LOCALAPPARENT):
			lon_hours = place.lon / 15.0
			if zt == Time.LOCALAPPARENT:
				jd_lat = local_midnight + ut_hours / Time.HOURSPERDAY
				ut_hours -= Time.apparent_clock_equation(jd_lat, lon_hours) * Time.HOURSPERDAY
			ut_hours -= lon_hours

		# Normalize UT across midnight in the chart's calendar, preserving fractional hours.
		self.jd = local_midnight + ut_hours / Time.HOURSPERDAY
		day_shift, self.time = divmod(ut_hours, Time.HOURSPERDAY)
		if day_shift:
			self.year, self.month, self.day, _ = astrology.swe_revjul(local_midnight + day_shift, calflag)

		self.sidTime = astrology.swe_sidtime(self.jd) #GMT

		self.ph = None
		if full:
			self.calcPHs(place)

		self.profy = None
		self.profm = None
		self.profd = None
		self.profho = None
		self.profmi = None
		self.profse = None


	def calcPHs(self, place):
		#Planetary day/hour calculation
		#self.weekday = datetime.datetime(self.dyear, self.dmonth, self.dday, self.dhour, self.dmin, self.dsec).weekday()#only daylightsaving was subtracted
		lon = place.lon
		lat = place.deglat+place.minlat/60.0
		if not place.north:
			lat *= -1
			
		if self.zt == Time.ZONE:  # 표준시
			tz_hours = (1 if self.plus else -1) * (self.zh + self.zm/60.0) + (1.0 if self.daylightsaving else 0.0)
		elif self.zt == Time.GREENWICH:  # GMT
			tz_hours = 0.0
		elif self.zt == Time.LOCALMEAN:  # LMT
			tz_hours = place.lon / 15.0
		else:  # Time.LOCALAPPARENT (LAT = LMT + 방정시)
			te = Time.equation_of_time(self.jd)  # te: day 단위, E = LAT - LMT
			tz_hours = (place.lon / 15.0) + te*24.0

		# --- JD 기반 요일 계산 (달력 독립, Monday=0 ... Sunday=6)
		# tz_hours: 현지시 오프셋(시간) → 일수로 환산해 로컬 JD를 만든다
		offs = float(tz_hours) / 24.0
		jd_local = self.jd + offs
		# JD는 정오 기준 증가하므로 +0.5로 자정 경계를 맞춘 뒤 요일 산출
		self.weekday = int(math.floor(jd_local + 0.5)) % 7
		# --- 끝

		self.ph = hours.PlanetaryHours(lon, lat, place.altitude, self.weekday, self.jd, tz_hours)

		
class Place:
	"""Place of Birth"""

	def __init__(self, place, deglon, minlon, seclon, east, deglat, minlat, seclat, north, altitude):
		self.place = place	

		self.deglon = deglon
		self.minlon = minlon
		self.seclon = seclon
		self.east = east	

		self.deglat = deglat
		self.minlat = minlat
		self.seclat = seclat
		self.north = north

		self.altitude = altitude

		self.lon = deglon+minlon/60.0+seclon/3600.0
		self.lat = deglat+minlat/60.0+seclat/3600.0

		if not self.north:
			self.lat *= -1.0

		if not self.east:
			self.lon *= -1.0


class Asp:
	def __init__(self):
		self.typ = Chart.NONE
		self.dif = 0.0
		self.aspdif = 0.0
		self.appl = False
		self.parallel = Chart.NONE
		self.exact = False
		self.max_orb = 0.0
		self.candidates = {}  # aspect type -> (aspdif, appl, exact, max_orb)

	def offer(self, typ, aspdif, appl, exact, max_orb):
		"""Record one aspect within its orb; the cell itself shows the nearest."""
		known = self.candidates.get(typ)
		if known is None or aspdif < known[0]:
			self.candidates[typ] = (aspdif, appl, exact, max_orb)
		if self.typ == Chart.NONE or aspdif < self.aspdif:
			self.typ, self.aspdif, self.appl, self.exact, self.max_orb = typ, aspdif, appl, exact, max_orb

	def nearest(self, allowed):
		"""The nearest recorded aspect whose type passes allowed(typ), or None.

		Display filters select after the matrix, so a hidden aspect never
		displaces an enabled one that is also within orb."""
		if self.typ == Chart.NONE:
			return None
		if allowed(self.typ):
			return self
		passing = [(v[0], t) for t, v in self.candidates.items() if allowed(t)]
		if not passing:
			return None
		typ = min(passing)[1]
		asp = copy.copy(self)
		asp.typ = typ
		asp.aspdif, asp.appl, asp.exact, asp.max_orb = self.candidates[typ]
		return asp


class BodyProxy:
	def __init__(self, data, dataEqu):
		self.data = data
		self.dataEqu = dataEqu


class Chart:
	"""Represents a horoscope"""

	# "Birth time unknown" (untimed_chart.py). Class default so old pickles and
	# every existing constructor caller read False.
	time_unknown = False
	# Built from an untimed radix's moment (untimed_chart.mark_derived): no recast.
	untimed_origin = False
	_untimed_cast_mode = None

	#types
	RADIX = 0
	SOLAR = 1
	LUNAR = 2
	REVOLUTION = 3
	TRANSIT = 4
	HORARY = 5
	PROFECTION = 6
	PDINCHART = 7
	COMPOSITE = 8      # Symbolic midpoint composite (no real session cursor)
	RELATIONSHIP = 9   # Real-time relationship composite (Davison, with session cursor)
	# NOTE: COMPOSITE is the ONLY chart type without a real session cursor.
	# It cannot be navigated, stepped, used as synastry center, or converted to transits.
	# RELATIONSHIP (e.g., Davison) has real time and behaves like other real-time charts.

	SIGN_NUM = 12
	SIGN_DEG = 30

	ARIES = 0
	TAURUS = 1
	GEMINI = 2
	CANCER = 3
	LEO = 4
	VIRGO = 5
	LIBRA = 6
	SCORPIO = 7
	SAGITTARIUS = 8
	CAPRICORNUS = 9
	AQUARIUS = 10
	PISCES = 11

	NONE = -1
	CONJUNCTIO = 0
	SEMISEXTIL = 1
	SEMIQUADRAT = 2
	SEXTIL = 3
	QUINTILE = 4
	QUADRAT = 5
	TRIGON = 6
	SESQUIQUADRAT = 7
	BIQUINTILE = 8
	QUINQUNX = 9
	OPPOSITIO = 10
	SEPTILE = 11
	PARALLEL = 12
	CONTRAPARALLEL = 13

	RAPTPAR = 14
	RAPTCONTRAPAR = 15
	MIDPOINT = 16

	DOMICIL = 0
	EXAL = 1
	PEREGRIN = 2
	CASUS = 3
	EXIL = 4

	# Septile = 360°/7 ≈ 51.428571° — placed at end of the ecliptic-aspect block
	# so prior indices for the 11 classical/Ptolemaic aspects are unchanged.
	Aspects = [0.0, 30.0, 45.0, 60.0, 72.0, 90.0, 120.0, 135.0, 144.0, 150.0, 180.0, 360.0/7.0]
	ASPECT_NUM = 12

	TRANSURANUS = 0
	TRANSNEPTUNE = 1
	TRANSPLUTO = 2

	#Speculums
	PLACIDIAN = 0
	REGIOMONTAN = 1

	#Lot of Fortune
	LFMOONSUN = 0
	LFDSUNMOON = 1
	LFDMOONSUN = 2
	
	def_fixstarsorb = 1.5	

	#Profections
	YEAR, MONTH, DAY = range(0, 3)

	def __getattr__(self, name):
		# Only invalidated trial-chart tables are lazy. Ordinary charts retain
		# their eager fields and never enter this path on matrix reads.
		if name == "aspmatrixLoF" and self.__dict__.get("_fortune_aspects_pending", False):
			calculate = self.calcLoFAspMatrix
		elif name in _ASPECT_MATRIX_FIELDS and self.__dict__.get("_aspects_pending", False):
			calculate = self.calcAspMatrix
		else:
			raise AttributeError(name)
		token = _DEFER_ASPECT_MATRICES.set(False)
		try:
			calculate()
		finally:
			_DEFER_ASPECT_MATRICES.reset(token)
		return self.__dict__[name]


	def __init__(self, name, male, time, place, htype, notes, options, full = True, proftype = 0, nolat=False, *, time_unknown=False):
		common.ensure_swe_ready(getattr(options, 'asteroid_ephe_path', None))
		if time_unknown:
			# The stored clock is a placeholder: cast at the moment
			# options.untimedcast selects for this local date and place.
			import untimed_chart
			self.time_unknown = True
			self._untimed_cast_mode = untimed_chart.cast_mode(options)
			time = untimed_chart.cast_time(time, place, options)
		self.name = name
		self.male = male
		self.time = time
		self.place = place
		self.htype = htype
		self.notes = notes
		self.options = options
		self.full = full
		self.proftype = proftype
		self.nolat = nolat

		d = astrology.swe_deltat(time.jd)
		serr, self.obl  = astrology.swe_calc(time.jd+d, astrology.SE_ECL_NUT, 0)
		#true obliquity of the ecliptic
		#mean
		#nutation in long
		#nutation in obl

		self.create()


	def create(self):
		context = EphemerisContext.for_chart(self, ephe_path=common.get_ephe_path())
		with context.activate():
			self._create_in_active_context()


	def _create_in_active_context(self):
		common.ensure_swe_ready(getattr(self.options, 'asteroid_ephe_path', None))
		astrology.swe_set_topo(self.place.lon, self.place.lat, self.place.altitude)
		pflag, hflag, fsflag, astflag = self._zodiac_flags()

		self.houses = houses.Houses(self.time.jd, hflag, self.place.lat, self.place.lon, self._house_system_code(), self.obl[0], self.options.ayanamsha, self.ayanamsha_offset)

		# EquAsc is intrinsic to the chart's geometry; like ASC/MC, its
		# RA is frame-independent, so cotrans needs a tropical lon.
		self.raequasc, declequasc, dist = astrology.swe_cotrans(util.to_tropical_lon(self.houses.ascmc[houses.Houses.EQUASC], self.ayanamsha_offset), 0.0, 1.0, -self.obl[0])
		self.planets = planets.Planets(self.time.jd, self.options.meannode, pflag, self.place.lat, self.houses.ascmc2, self.raequasc, self.nolat, self.obl[0])
		self._rebuild_dynamic_chart_bodies(pflag)

		self.abovehorizonwithorb = self.isAboveHorizonWithOrb()

		abovehor = self.planets.planets[astrology.SE_SUN].abovehorizon
		if self.options.usedaynightorb:
			abovehor = self.abovehorizonwithorb

		self.fortune = fortune.Fortune(self.options.lotoffortune, self.houses.ascmc2, self.raequasc, self.planets, self.obl[0], self.place.lat, abovehor, self.ayanamsha_offset)
		self.houses.set_fortune_whole_sign_cusps(self.fortune.fortune[fortune.Fortune.LON])

# ###########################################
# Roberto change  V 7.3.0		
		self.firdaria = None
# ###########################################		
		self.munfortune = None
		# The curated starter asteroids are cheap to materialize. User selections
		# stay explicit and bounded so the complete Swiss catalog is addressable
		# without putting an unbounded asteroid scan on chart paths.
		self.asteroids = asteroids.Asteroids(
			self.time.jd,
			pflag,
			self.place.lat,
			self.houses.ascmc2,
			getattr(self.options, 'asteroids', None),
		)
		self.parts = None
		self.fixstars = None
		self.midpoints = None
		self.riseset = None
		self.zodpars = None
		self.antiscia = None
		self.antzodpars = None
		self.cpd = None
		self.cpd2 = None
		self.syzygy = None
		self.almutens = None
		mdsun = self.planets.planets[astrology.SE_SUN].speculums[0][planets.Planet.MD]
		sasun = self.planets.planets[astrology.SE_SUN].speculums[0][planets.Planet.SA]
		if self.full:
# ###########################################
# Roberto change  V 7.3.0		
			self.firdaria = firdaria.Firdaria(self.time.origyear, self.time.origmonth, self.time.origday, self.options, self.abovehorizonwithorb)
# ###########################################
			self.munfortune = munfortune.MundaneFortune(self.options.lotoffortune, self.houses.ascmc2, self.planets, self.obl[0], self.place.lat, abovehor)
			self.syzygy = syzygy.Syzygy(self)
			self.parts = arabicparts.ArabicParts(self.options.arabicparts, self.houses.ascmc, self.planets, self.houses, self.houses.cusps, self.fortune, self.syzygy, self.options, self.ayanamsha_offset, self.male)
			self.fixstars = fixstars.FixStars(
				self.time.jd,
				fsflag,
				self.options.fixstars,
				self.obl[0],
				self.ayanamsha_offset,
			)
			self.midpoints = midpoints.MidPoints(self.planets, chiron=self.chiron, apogee=getattr(self, 'apogee', None))
			# 차트의 시간 설정을 그대로 따른다 (ZONE / GREENWICH / LMT / LAT)
			if self.time.zt == Time.ZONE:  # 표준시
				tz_hours = (1 if self.time.plus else -1) * (self.time.zh + self.time.zm/60.0) + (1.0 if self.time.daylightsaving else 0.0)
			elif self.time.zt == Time.GREENWICH:  # GMT
				tz_hours = 0.0
			elif self.time.zt == Time.LOCALMEAN:  # LMT = 경도/15h (동경 +, 서경 -)
				tz_hours = self.place.lon / 15.0
			else:  # Time.LOCALAPPARENT (LAT) = LMT + 방정시
				te = Time.equation_of_time(self.time.jd)  # te는 '일(day)' 단위, E = LAT - LMT
				tz_hours = (self.place.lon / 15.0) + te*24.0     # 시간을 시(hour) 단위로

			self.riseset = riseset.RiseSet(self.time.jd, self.time.cal, self.place.lon, self.place.lat, self.place.altitude, tz_hours, self.planets)

			self.zodpars = zodpars.ZodPars(self.planets, self.obl[0])
			self.antiscia = antiscia.Antiscia(self.planets.planets, self.houses.ascmc, self.fortune.fortune, self.obl[0], self.options.ayanamsha, self.ayanamsha_offset, morin_antiscia=getattr(self.options, 'morin_antiscia', False))
			self.antzodpars = antzodpars.AntZodPars(self.antiscia.plantiscia, self.antiscia.plcontraant, self.obl[0])
			if self.time.ph is None:
				self.time.calcPHs(self.place)
			self.almutens = almutens.Almutens(self)
			if self.options.pdcustomer:
				self.cpd = customerpd.CustomerPD(self.options.pdcustomerlon[0], self.options.pdcustomerlon[1], self.options.pdcustomerlon[2], self.options.pdcustomerlat[0], self.options.pdcustomerlat[1], self.options.pdcustomerlat[2], self.options.pdcustomersouthern, self.place.lat, self.houses.ascmc2, self.obl[0], self.raequasc, self.ayanamsha_offset)
			if self.options.pdcustomer2:
				self.cpd2 = customerpd.CustomerPD(self.options.pdcustomer2lon[0], self.options.pdcustomer2lon[1], self.options.pdcustomer2lon[2], self.options.pdcustomer2lat[0], self.options.pdcustomer2lat[1], self.options.pdcustomer2lat[2], self.options.pdcustomer2southern, self.place.lat, self.houses.ascmc2, self.obl[0], self.raequasc, self.ayanamsha_offset)
			self.pd_arabic_part_prom = self._get_pd_arabic_part_promissor_point()
			self.pd_arabic_part_sig = self._get_pd_arabic_part_significator_point()

		astrology.swe_close()

		self.calcAspMatrix()

		if self.fixstars != None:
			self.calcFixStarAspMatrix()

	def rebuildFixStars(self):
		if self.fixstars is not None:
			del self.fixstars
		common.ensure_swe_ready()
		_pflag, _hflag, fsflag, _astflag = self._zodiac_flags()
		self.fixstars = fixstars.FixStars(
			self.time.jd,
			fsflag,
			self.options.fixstars,
			self.obl[0],
			self.ayanamsha_offset,
		)
		if self.fixstars is not None:
			self.calcFixStarAspMatrix()


	def rebuildAsteroids(self):
		"""Re-materialize the configured Swiss asteroid selection in place."""
		common.ensure_swe_ready(getattr(self.options, 'asteroid_ephe_path', None))
		astrology.swe_set_topo(self.place.lon, self.place.lat, self.place.altitude)
		pflag, _hflag, _fsflag, _astflag = self._zodiac_flags()
		self.asteroids = asteroids.Asteroids(
			self.time.jd,
			pflag,
			self.place.lat,
			self.houses.ascmc2,
			getattr(self.options, 'asteroids', None),
		)

	def rebuildRiseSet(self):
		if self.planets is None:
			self.riseset = None
			return None

		if self.time.zt == Time.ZONE:
			tz_hours = (1 if self.time.plus else -1) * (self.time.zh + self.time.zm/60.0) + (1.0 if self.time.daylightsaving else 0.0)
		elif self.time.zt == Time.GREENWICH:
			tz_hours = 0.0
		elif self.time.zt == Time.LOCALMEAN:
			tz_hours = self.place.lon / 15.0
		else:
			te = Time.equation_of_time(self.time.jd)
			tz_hours = (self.place.lon / 15.0) + te*24.0

		self.riseset = riseset.RiseSet(self.time.jd, self.time.cal, self.place.lon, self.place.lat, self.place.altitude, tz_hours, self.planets)
		return self.riseset

	def _zodiac_flags(self):
		"""Single source of truth for SwissEph flag construction.

		Returns ``(pflag, hflag, fsflag, astflag)`` and refreshes two
		attributes that encode the ayanamsha invariant for every
		downstream consumer:

		**``self.ayanamsha = 0.0`` (always).** Historical meaning of
		this attribute was "subtract this from a tropical longitude to
		get sidereal." After this helper sets ``SEFLG_SIDEREAL`` on the
		SwissEph flag, the conversion happens at the SwissEph boundary,
		so the residual offset is zero. The codebase still has roughly
		60 inherited consumer sites doing ``lon -= chrt.ayanamsha`` or
		``util.normalize(lon - chrt.ayanamsha)`` — those degrade
		correctly to no-ops because this attribute is now always 0, but
		they no longer do anything useful and should not be relied upon
		when writing new code. The attribute is preserved purely so
		existing call sites keep working without a sweeping rewrite.

		**``self.ayanamsha_offset`` carries the real value** in degrees
		at this chart's JD (0.0 in tropical mode, ~24° in modern
		sidereal modes). This is what to use for:

		- JSON / chart-record serialisation
		- UI display ("Ayanamsha: Lahiri 24.18°")
		- Tropical recovery before ``swe_cotrans`` (use
		  ``util.to_tropical_lon(lon, chrt.ayanamsha_offset)``)
		- ``antiscia`` solstitial-axis mirror geometry
		- ``manazil.resolve_lon``'s tropical-input contract
		- Primary-direction term-arc cotransformation

		Anything that needs to derive a sign from a longitude can do
		so directly: ``planets.data[LONG]`` and ``houses.cusps[]`` are
		already in the chart's chosen zodiac post-helper, so
		``int(lon // 30) % 12`` is the correct sign in both modes.

		See ``tests/test_ayanamsha_intrinsics.py`` for the
		automated regression guard.
		"""
		pflag = astrology.SEFLG_SWIEPH | astrology.SEFLG_SPEED
		hflag = 0
		fsflag = 0
		astflag = astrology.SEFLG_SWIEPH
		self.ayanamsha = 0.0
		self.ayanamsha_offset = 0.0
		if self.options.ayanamsha != 0:
			astrology.swe_set_sid_mode(astrology.ayanamsha_swe_mode(self.options.ayanamsha), 0, 0)
			self.ayanamsha_offset = astrology.effective_ayanamsha_ut(self.time.jd, self.options.ayanamsha)
			pflag |= astrology.SEFLG_SIDEREAL
			hflag |= astrology.SEFLG_SIDEREAL
			fsflag |= astrology.SEFLG_SIDEREAL
			astflag |= astrology.SEFLG_SIDEREAL
		if self.options.topocentric:
			pflag |= astrology.SEFLG_TOPOCTR
		return pflag, hflag, fsflag, astflag

	def _planet_calc_flag(self):
		pflag, _hflag, _fsflag, _astflag = self._zodiac_flags()
		return pflag

	def _rebuild_dynamic_chart_bodies(self, pflag):
		for body_id, attr in chart_bodies.dynamic_body_specs(self.options):
			setattr(self, attr, planets.Planet(
				self.time.jd, body_id, pflag, self.place.lat,
				self.houses.ascmc2, self.raequasc, None, None,
				self.nolat, self.obl[0],
			))

	def _rebuild_cached_mundane_fortune(self, abovehor):
		if self.munfortune == None:
			return
		self.munfortune = munfortune.MundaneFortune(
			self.options.lotoffortune,
			self.houses.ascmc2,
			self.planets,
			self.obl[0],
			self.place.lat,
			abovehor,
		)

	def _rebuild_cached_customer_pd_point(self, point):
		if point == None:
			return None
		try:
			if point.londeg is None or point.latdeg is None:
				return point
			return customerpd.CustomerPD(
				point.londeg, point.lonmin, point.lonsec,
				point.latdeg, point.latmin, point.latsec,
				point.southern,
				self.place.lat,
				self.houses.ascmc2,
				self.obl[0],
				self.raequasc,
				self.ayanamsha_offset,
			)
		except Exception:
			return point

	def _apply_house_geometry(self, houses_obj, materialize_optional=False):
		context = EphemerisContext.for_chart(self, ephe_path=common.get_ephe_path())
		with context.activate():
			self._apply_house_geometry_in_active_context(houses_obj, materialize_optional)


	def _apply_house_geometry_in_active_context(self, houses_obj, materialize_optional=False):
		if houses_obj == None:
			return
		self.houses = houses_obj
		try:
			# EquAsc RA is frame-independent; recover tropical for cotrans.
			self.raequasc, _declequasc, _dist = astrology.swe_cotrans(
				util.to_tropical_lon(
					self.houses.ascmc[houses.Houses.EQUASC],
					getattr(self, 'ayanamsha_offset', 0.0),
				),
				0.0, 1.0, -self.obl[0],
			)
		except Exception:
			pass

		common.ensure_swe_ready()
		astrology.swe_set_topo(self.place.lon, self.place.lat, self.place.altitude)
		pflag = self._planet_calc_flag()
		self.planets = planets.Planets(
			self.time.jd,
			self.options.meannode,
			pflag,
			self.place.lat,
			self.houses.ascmc2,
			self.raequasc,
			self.nolat,
			self.obl[0],
		)
		self._rebuild_dynamic_chart_bodies(pflag)

		self.abovehorizonwithorb = self.isAboveHorizonWithOrb()
		abovehor = self.planets.planets[astrology.SE_SUN].abovehorizon
		if self.options.usedaynightorb:
			abovehor = self.abovehorizonwithorb

		self.calcFortune()
		self._rebuild_cached_mundane_fortune(abovehor)
		if self.firdaria != None:
			self.firdaria = firdaria.Firdaria(
				self.time.origyear,
				self.time.origmonth,
				self.time.origday,
				self.options,
				self.abovehorizonwithorb,
			)

		self.calcAspMatrix()
		if self.fixstars != None:
			self.calcFixStarAspMatrix()

		refresh_antiscia = materialize_optional or self.antiscia != None
		if refresh_antiscia:
			self.calcAntiscia()
			if self.antzodpars != None and self.antiscia != None:
				self.antzodpars = antzodpars.AntZodPars(
					self.antiscia.plantiscia,
					self.antiscia.plcontraant,
					self.obl[0],
				)

		refresh_parts = (
			materialize_optional
			or self.parts != None
			or getattr(self, 'pd_arabic_part_prom', None) != None
			or getattr(self, 'pd_arabic_part_sig', None) != None
		)
		if refresh_parts:
			self.calcArabicParts()

		if self.cpd != None:
			self.cpd = self._rebuild_cached_customer_pd_point(self.cpd)
		if self.cpd2 != None:
			self.cpd2 = self._rebuild_cached_customer_pd_point(self.cpd2)
		self.pd_arabic_part_prom = self._get_pd_arabic_part_promissor_point()
		self.pd_arabic_part_sig = self._get_pd_arabic_part_significator_point()

		if materialize_optional or self.almutens != None:
			self.recalcAlmutens()

	def _house_system_code(self):
		# An untimed chart (or one built from an untimed radix) always draws
		# as the "None" wheel; the global opts.hsys is never rewritten.
		if self.time_unknown or getattr(self, 'untimed_origin', False):
			return houses.Houses.FIXED_ZODIAC
		return self.options.hsys

	def setHouseSystem(self):
		_pflag, hflag, _fsflag, _astflag = self._zodiac_flags()
		self._apply_house_geometry(
			houses.Houses(
				self.time.jd,
				hflag,
				self.place.lat,
				self.place.lon,
				self._house_system_code(),
				self.obl[0],
				self.options.ayanamsha,
				self.ayanamsha_offset,
			),
			materialize_optional=self.full,
		)


	def setNodes(self):
		# Same SwissEph flag construction as chart.create() — sidereal
		# mode comes back baked into planet longitudes when an
		# ayanamsha is selected.
		pflag, _hflag, _fsflag, _astflag = self._zodiac_flags()
		self.planets = planets.Planets(self.time.jd, self.options.meannode,
									pflag, self.place.lat, self.houses.ascmc2,
									self.raequasc, self.nolat, self.obl[0])

	def calcFortune(self):
		del self.fortune
		self.abovehorizonwithorb = self.isAboveHorizonWithOrb()

		abovehor = self.planets.planets[astrology.SE_SUN].abovehorizon
		if self.options.usedaynightorb:
			abovehor = self.abovehorizonwithorb

		self.fortune = fortune.Fortune(self.options.lotoffortune, self.houses.ascmc2, self.raequasc, self.planets, self.obl[0], self.place.lat, abovehor, getattr(self, 'ayanamsha_offset', 0.0))
		self.houses.set_fortune_whole_sign_cusps(self.fortune.fortune[fortune.Fortune.LON])
		self.calcLoFAspMatrix()


	def isAboveHorizonWithOrb(self):
		mdsun = self.planets.planets[astrology.SE_SUN].speculums[0][planets.Planet.MD]
		sasun = self.planets.planets[astrology.SE_SUN].speculums[0][planets.Planet.SA]
		abovehorizon = self.planets.planets[astrology.SE_SUN].abovehorizon
#		mdsun = self.planets.planets[planets.Planets.SUN].speculums[planets.Planet.PLACIDIAN].speculum[placspec.PlacidianSpeculum.MD]
#		sasun = self.planets.planets[planets.Planets.SUN].speculums[planets.Planet.PLACIDIAN].speculum[placspec.PlacidianSpeculum.SA]
#		abovehorizon = self.planets.planets[planets.Planets.SUN].speculums[planets.Planet.PLACIDIAN].abovehorizon

		if not abovehorizon:
			if mdsun < 0.0:
				mdsun += 180.0
			if sasun < 0.0:
				sasun += 180.0

			orb = self.options.daynightorbdeg+self.options.daynightorbmin/60.0
			if mdsun-orb < sasun:
				abovehorizon = True			

		return abovehorizon


	def calcSyzygy(self):
		if self.syzygy != None:
			del self.syzygy
		self.syzygy = syzygy.Syzygy(self)


	def calcArabicParts(self, lot_houses=None):
		"""Build the Lots; ``lot_houses`` supplies the cusps (default: the chart's)."""
		hs = lot_houses if lot_houses is not None else self.houses
		if self.parts != None:
			del self.parts
		if self.syzygy == None:
			try:
				self.calcSyzygy()
			except Exception:
				self.syzygy = None
		if self.syzygy == None:
			self.parts = None
			return
		self.parts = arabicparts.ArabicParts(self.options.arabicparts, hs.ascmc, self.planets, hs, hs.cusps, self.fortune, self.syzygy, self.options, self.ayanamsha_offset, self.male)


	def calcAntiscia(self):
		if self.antiscia != None:
			del self.antiscia
		self.antiscia = antiscia.Antiscia(self.planets.planets, self.houses.ascmc, self.fortune.fortune, self.obl[0], self.options.ayanamsha, self.ayanamsha_offset, morin_antiscia=getattr(self.options, 'morin_antiscia', False))


	def calcMidPoints(self):
		if self.midpoints != None:
			del self.midpoints
		self.midpoints = midpoints.MidPoints(self.planets, chiron=self.chiron, apogee=getattr(self, 'apogee', None))

	def _get_desc_node_body(self):
		try:
			explicit_body = self._semantic_desc_node_body
		except AttributeError:
			explicit_body = None
		if explicit_body is not None:
			return explicit_body
		try:
			node = self.planets.planets[astrology.SE_MEAN_NODE]
		except Exception:
			return None
		try:
			data = list(node.data)
			data[planets.Planet.LONG] = util.normalize(node.data[planets.Planet.LONG] + 180.0)
			dataEqu = list(node.dataEqu)
			if planets.Planet.RAEQU < len(dataEqu):
				dataEqu[planets.Planet.RAEQU] = util.normalize(node.dataEqu[planets.Planet.RAEQU] + 180.0)
			if planets.Planet.DECLEQU < len(dataEqu):
				dataEqu[planets.Planet.DECLEQU] = -node.dataEqu[planets.Planet.DECLEQU]
			return BodyProxy(data, dataEqu)
		except Exception:
			return None

	def get_angle_longitude(self, angle_key):
		"""Return one of the four semantic chart-angle longitudes.

		Physical charts can derive DSC/IC as the antipodes of ASC/MC.  Symbolic
		longitude transforms cannot always do that after projection: an even
		harmonic maps both ends of an antipodal pair to the same longitude.
		Such charts provide all four resolved values in
		``_semantic_angle_longitudes``.
		"""
		return semantic_angle_longitude(self, angle_key)

	def get_planet_body(self, planet_idx):
		if planet_idx == astrology.SE_CHIRON or planet_idx in chart_bodies.APOGEE_IDS:
			return chart_bodies.dynamic_body(self, planet_idx)
		if planet_idx == astrology.SE_TRUE_NODE:
			return self._get_desc_node_body()
		try:
			if 0 <= planet_idx < len(self.planets.planets):
				return self.planets.planets[planet_idx]
		except Exception:
			pass
		return None

	@property
	def _orbis(self):
		"""Effective per-body aspect contributions under the chart's orb policy."""
		return orb_policy.contributions(self.options)

	def get_planet_orb_index(self, planet_idx):
		if planet_idx == astrology.SE_CHIRON or planet_idx in chart_bodies.APOGEE_IDS:
			return astrology.SE_PLUTO
		if planet_idx < 0:
			return 0
		try:
			if planet_idx >= len(self.options.orbis):
				return len(self.options.orbis)-1
		except Exception:
			return 0
		return planet_idx

	def get_visible_aspect_planet_ids(self, include_chiron=False):
		ids = []
		for planet_idx in range(astrology.SE_SUN, astrology.SE_TRUE_NODE+1):
			if planet_idx == astrology.SE_URANUS and not self.options.transcendental[Chart.TRANSURANUS]:
				continue
			if planet_idx == astrology.SE_NEPTUNE and not self.options.transcendental[Chart.TRANSNEPTUNE]:
				continue
			if planet_idx == astrology.SE_PLUTO and not self.options.transcendental[Chart.TRANSPLUTO]:
				continue
			if planet_idx in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not self.options.shownodes:
				continue
			if self.get_planet_body(planet_idx) is not None:
				ids.append(planet_idx)
		if include_chiron:
			for body_id, body in chart_bodies.iter_dynamic_bodies(self):
				if common.is_planet_visible(self.options, body_id):
					ids.append(body_id)
		return ids

	def _aspect_distance(self, lon1, lon2):
		dif = math.fabs(float(lon1) - float(lon2))
		if dif > 180.0:
			dif = 360.0 - dif
		return dif

	@staticmethod
	def _aspect_distance_static(lon1, lon2):
		dif = math.fabs(float(lon1) - float(lon2))
		if dif > 180.0:
			dif = 360.0 - dif
		return dif

	@staticmethod
	def _aspect_orb_delta(lon1, lon2, aspect_type):
		return math.fabs(Chart._aspect_distance_static(lon1, lon2) - Chart.Aspects[aspect_type])

	@staticmethod
	def _signed_aspect_orb(lon1, lon2, aspect_type):
		relation = (float(lon1) - float(lon2)) % 360.0
		angle = float(Chart.Aspects[aspect_type])
		positive = (relation - angle + 180.0) % 360.0 - 180.0
		if aspect_type in (Chart.CONJUNCTIO, Chart.OPPOSITIO):
			return positive
		negative = (relation + angle + 180.0) % 360.0 - 180.0
		return positive if math.fabs(positive) <= math.fabs(negative) else negative

	@staticmethod
	def directed_aspect_state_from_motion(current_idx, other_idx, lon_current, speed_current, lon_other, speed_other, aspect_type):
		speed_current = float(speed_current)
		speed_other = float(speed_other)
		phase_metric = Chart._signed_aspect_orb(
			lon_current,
			lon_other,
			aspect_type,
		) * (speed_current - speed_other)
		eps = 1e-12

		if phase_metric < -eps:
			is_applying = True
			is_separating = False
		elif phase_metric > eps:
			is_applying = False
			is_separating = True
		else:
			is_applying = False
			is_separating = False
		actor_id = current_idx if math.fabs(speed_current) >= math.fabs(speed_other) else other_idx

		target_id = other_idx if actor_id == current_idx else current_idx
		return {
			'actor_id': actor_id,
			'target_id': target_id,
			'is_applying': is_applying,
			'is_separating': is_separating,
			'current_is_actor': actor_id == current_idx,
			'other_is_actor': actor_id == other_idx,
		}

	def _passes_traditional_aspect_filter(self, aspect_type, lon1, lon2):
		if not self.options.traditionalaspects:
			return True
		if aspect_type == Chart.CONJUNCTIO:
			diff = 0
		elif aspect_type == Chart.SEXTIL:
			diff = 2
		elif aspect_type == Chart.QUADRAT:
			diff = 3
		elif aspect_type == Chart.TRIGON:
			diff = 4
		elif aspect_type == Chart.OPPOSITIO:
			diff = 6
		else:
			return False
		# planets.data[LONG] and houses.cusps[] are already in the chart's
		# chosen zodiac (Chart._zodiac_flags applies SEFLG_SIDEREAL at the
		# SwissEph boundary), so the sign index falls out of the lon
		# directly without any per-call ayanamsha adjustment.
		lona1 = float(lon1)
		lona2 = float(lon2)
		sign1 = int(util.normalize(lona1) / Chart.SIGN_DEG)
		sign2 = int(util.normalize(lona2) / Chart.SIGN_DEG)
		signdiff = math.fabs(sign1 - sign2)
		if signdiff > Chart.SIGN_NUM / 2:
			signdiff = Chart.SIGN_NUM - signdiff
		return diff == signdiff

	def _calc_parallel_type(self, decl1, decl2, same_orb, contra_orb):
		if decl1 is None or decl2 is None:
			return Chart.NONE
		if (decl1 > 0.0 and decl2 > 0.0) or (decl1 < 0.0 and decl2 < 0.0):
			if (decl1 + same_orb > decl2) and (decl1 - same_orb < decl2):
				return Chart.PARALLEL
		else:
			if decl1 < 0.0:
				decl1 *= -1.0
			if decl2 < 0.0:
				decl2 *= -1.0
			if (decl1 + contra_orb > decl2) and (decl1 - contra_orb < decl2):
				return Chart.CONTRAPARALLEL
		return Chart.NONE

	def _is_applying_dynamic(self, lon1, speed1, lon2, speed2, aspect_type):
		signed_orb = Chart._signed_aspect_orb(lon1, lon2, aspect_type)
		return signed_orb * (float(speed1) - float(speed2)) < -1e-12

	def _build_dynamic_aspect(self, lon1, lon2, speed1, speed2, orb_by_aspect, decl1=None, decl2=None, parallel_orbs=None, node_only_conjunction=False):
		asp = Asp()
		asp.dif = self._aspect_distance(lon1, lon2)
		if parallel_orbs is not None:
			asp.parallel = self._calc_parallel_type(decl1, decl2, parallel_orbs[0], parallel_orbs[1])
		for a in range(Chart.ASPECT_NUM):
			if node_only_conjunction and a > 0:
				break
			if not self._passes_traditional_aspect_filter(a, lon1, lon2):
				continue
			delta = math.fabs(asp.dif - Chart.Aspects[a])
			if delta > orb_by_aspect[a]:
				continue
			asp.offer(a, delta, self._is_applying_dynamic(lon1, speed1, lon2, speed2, a), delta <= self.options.exact, orb_by_aspect[a])
		return asp

	def get_planetary_aspect(self, planet1_idx, planet2_idx):
		if {planet1_idx, planet2_idx} == {astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE}:
			return Asp()
		legacy_limit = self.planets.PLANETS_NUM - 1
		if 0 <= planet1_idx < legacy_limit and 0 <= planet2_idx < legacy_limit:
			return self.aspmatrix[max(planet1_idx, planet2_idx)][min(planet1_idx, planet2_idx)]
		body1 = self.get_planet_body(planet1_idx)
		body2 = self.get_planet_body(planet2_idx)
		if body1 is None or body2 is None:
			return Asp()
		idx1 = self.get_planet_orb_index(planet1_idx)
		idx2 = self.get_planet_orb_index(planet2_idx)
		orb_by_aspect = []
		orbis, combine = self._orbis, orb_policy.combiner(self.options)
		for a in range(Chart.ASPECT_NUM):
			orb_by_aspect.append(combine(orbis[idx1][a], orbis[idx2][a]))
		parallel_orbs = [self.options.orbisplanetspar[idx1][0] + self.options.orbisplanetspar[idx2][0], self.options.orbisplanetspar[idx1][1] + self.options.orbisplanetspar[idx2][1]]
		return self._build_dynamic_aspect(body1.data[planets.Planet.LONG], body2.data[planets.Planet.LONG], body1.data[planets.Planet.SPLON], body2.data[planets.Planet.SPLON], orb_by_aspect, body1.dataEqu[planets.Planet.DECLEQU], body2.dataEqu[planets.Planet.DECLEQU], parallel_orbs, False)

	def get_directed_planetary_aspect(self, current_idx, other_idx):
		asp = self.get_planetary_aspect(current_idx, other_idx)
		if asp.typ == Chart.NONE:
			return None
		current_body = self.get_planet_body(current_idx)
		other_body = self.get_planet_body(other_idx)
		if current_body is None or other_body is None:
			return None
		state = Chart.directed_aspect_state_from_motion(
			current_idx,
			other_idx,
			current_body.data[planets.Planet.LONG],
			current_body.data[planets.Planet.SPLON],
			other_body.data[planets.Planet.LONG],
			other_body.data[planets.Planet.SPLON],
			asp.typ,
		)
		# The aspect matrix/dynamic builder already owns phase semantics.  The
		# directed helper supplies actor/target identity only; never replace the
		# canonical result with a second hover-only phase calculation.
		state['is_applying'] = bool(asp.appl)
		state['is_separating'] = not bool(asp.appl)
		state['aspect_type'] = asp.typ
		state['orb'] = asp.aspdif
		state['exact'] = asp.exact
		return state

	def get_cross_chart_planetary_aspect(self, planet1_idx, other_chart, planet2_idx):
		# Aspect between this chart's planet1 and *other_chart*'s planet2.
		# Uses this chart's options/orb config and the dynamic aspect builder
		# so the inspector can report transit-to-radix aspects in biwheel mode
		# without bolting a second pre-computed aspect matrix onto Chart.
		if {planet1_idx, planet2_idx} == {astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE}:
			return Asp()
		body1 = self.get_planet_body(planet1_idx)
		body2 = other_chart.get_planet_body(planet2_idx) if other_chart is not None else None
		if body1 is None or body2 is None:
			return Asp()
		idx1 = self.get_planet_orb_index(planet1_idx)
		idx2 = self.get_planet_orb_index(planet2_idx)
		orb_by_aspect = []
		orbis, combine = self._orbis, orb_policy.combiner(self.options)
		for a in range(Chart.ASPECT_NUM):
			orb_by_aspect.append(combine(orbis[idx1][a], orbis[idx2][a]))
		parallel_orbs = [
			self.options.orbisplanetspar[idx1][0] + self.options.orbisplanetspar[idx2][0],
			self.options.orbisplanetspar[idx1][1] + self.options.orbisplanetspar[idx2][1],
		]
		return self._build_dynamic_aspect(
			body1.data[planets.Planet.LONG], body2.data[planets.Planet.LONG],
			body1.data[planets.Planet.SPLON], body2.data[planets.Planet.SPLON],
			orb_by_aspect,
			body1.dataEqu[planets.Planet.DECLEQU], body2.dataEqu[planets.Planet.DECLEQU],
			parallel_orbs, False,
		)

	def get_directed_cross_chart_planetary_aspect(self, current_idx, other_chart, other_idx):
		asp = self.get_cross_chart_planetary_aspect(current_idx, other_chart, other_idx)
		if asp.typ == Chart.NONE:
			return None
		current_body = self.get_planet_body(current_idx)
		other_body = other_chart.get_planet_body(other_idx) if other_chart is not None else None
		if current_body is None or other_body is None:
			return None
		state = Chart.directed_aspect_state_from_motion(
			current_idx,
			other_idx,
			current_body.data[planets.Planet.LONG],
			current_body.data[planets.Planet.SPLON],
			other_body.data[planets.Planet.LONG],
			other_body.data[planets.Planet.SPLON],
			asp.typ,
		)
		state['aspect_type'] = asp.typ
		state['orb'] = asp.aspdif
		state['exact'] = asp.exact
		return state

	def get_ascmc_aspect(self, angle_idx, planet_idx):
		legacy_limit = self.planets.PLANETS_NUM - 1
		if 0 <= planet_idx < legacy_limit:
			return self.aspmatrixAscMC[angle_idx][planet_idx]
		body = self.get_planet_body(planet_idx)
		if body is None:
			return Asp()
		idx = self.get_planet_orb_index(planet_idx)
		orb_by_aspect = []
		orbis, combine = self._orbis, orb_policy.combiner(self.options)
		for a in range(Chart.ASPECT_NUM):
			orb_by_aspect.append(combine(self.options.orbisAscMC[a], orbis[idx][a]))
		parallel_orbs = [self.options.orbisparAscMC[0] + self.options.orbisplanetspar[idx][0], self.options.orbisparAscMC[1] + self.options.orbisplanetspar[idx][1]]
		decl = self.houses.ascmc2[houses.Houses.ASC][houses.Houses.DECL]
		if angle_idx == 1:
			decl = self.houses.ascmc2[houses.Houses.MC][houses.Houses.DECL]
		return self._build_dynamic_aspect(body.data[planets.Planet.LONG], self.houses.ascmc[angle_idx], body.data[planets.Planet.SPLON], 0.0, orb_by_aspect, body.dataEqu[planets.Planet.DECLEQU], decl, parallel_orbs, planet_idx in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE))

	def get_house_aspect(self, house_idx, planet_idx):
		legacy_limit = self.planets.PLANETS_NUM - 1
		if 0 <= planet_idx < legacy_limit:
			return self.aspmatrixH[house_idx][planet_idx]
		body = self.get_planet_body(planet_idx)
		if body is None:
			return Asp()
		hidx = (1, 2, 3, 10, 11, 12)
		idx = self.get_planet_orb_index(planet_idx)
		orb_by_aspect = []
		orbis, combine = self._orbis, orb_policy.combiner(self.options)
		for a in range(Chart.ASPECT_NUM):
			orbH = self.options.orbisH[a]
			if (house_idx == 0 or house_idx == 3) and (self.houses.hsys == 'P' or self.houses.hsys == 'K' or self.houses.hsys == 'O' or self.houses.hsys == 'R' or self.houses.hsys == 'C' or self.houses.hsys == 'E' or self.houses.hsys == 'T' or self.houses.hsys == 'B'):
				orbH = self.options.orbisAscMC[a]
			orb_by_aspect.append(combine(orbH, orbis[idx][a]))
		parallel_orbs = [self.options.orbisparH[0] + self.options.orbisplanetspar[idx][0], self.options.orbisparH[1] + self.options.orbisplanetspar[idx][1]]
		# Both `pllon` and the Whole-Sign cusps stored in `self.houses.cusps`
		# are already in the chart's chosen zodiac post-Chart._zodiac_flags;
		# the W-house special-case in houses.py rebases the cusps to
		# sidereal-sign boundaries directly so no second subtraction is
		# needed here.
		pllon = body.data[planets.Planet.LONG]
		return self._build_dynamic_aspect(pllon, self.houses.cusps[hidx[house_idx]], body.data[planets.Planet.SPLON], 0.0, orb_by_aspect, body.dataEqu[planets.Planet.DECLEQU], self.houses.cusps2[hidx[house_idx]-1][1], parallel_orbs, planet_idx in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE))

	def get_lof_aspect(self, planet_idx):
		legacy_limit = self.planets.PLANETS_NUM
		if 0 <= planet_idx < legacy_limit:
			return self.aspmatrixLoF[planet_idx]
		body = self.get_planet_body(planet_idx)
		if body is None:
			return Asp()
		idx = self.get_planet_orb_index(planet_idx)
		orb_by_aspect = self._orbis[idx][:]
		return self._build_dynamic_aspect(body.data[planets.Planet.LONG], self.fortune.fortune[fortune.Fortune.LON], body.data[planets.Planet.SPLON], 0.0, orb_by_aspect, node_only_conjunction=planet_idx in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE))


	def calcAspMatrix(self):
		self.calcSpeeds()
		if _DEFER_ASPECT_MATRICES.get():
			for name in _ASPECT_MATRIX_FIELDS:
				self.__dict__.pop(name, None)
			self.__dict__.pop("aspmatrixLoF", None)
			self._aspects_pending = True
			self._fortune_aspects_pending = True
			return
		self.__dict__.pop("_aspects_pending", None)
		orbis, combine = self._orbis, orb_policy.combiner(self.options)

		self.aspmatrix = [[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()], 
					[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp()]]

		for i in range(self.planets.PLANETS_NUM-1):
			for j in range(self.planets.PLANETS_NUM-1):
				if i != j:
					k = i
					l = j
					if j > i:
						k = j
						l = i

					#Check parallel-contraparallel	
					self.aspmatrix[k][l].parallel = Chart.NONE 
					decl1 = self.planets.planets[i].dataEqu[1]							
					decl2 = self.planets.planets[j].dataEqu[1]							
					if (decl1 > 0.0 and decl2 > 0.0) or (decl1 < 0.0 and decl2 < 0.0):
						if ((decl1 > 0.0 and (decl1+self.options.orbisplanetspar[i][0]+self.options.orbisplanetspar[j][0] > decl2) and (decl1-(self.options.orbisplanetspar[i][0]+self.options.orbisplanetspar[j][0]) < decl2)) or (decl1 < 0.0 and (decl1+self.options.orbisplanetspar[i][0]+self.options.orbisplanetspar[j][0] > decl2) and (decl1-(self.options.orbisplanetspar[i][0]+self.options.orbisplanetspar[j][0]) < decl2))):
							self.aspmatrix[k][l].parallel = Chart.PARALLEL
					else:
						if decl1 < 0.0:
							decl1 *= -1.0
						if decl2 < 0.0:
							decl2 *= -1.0
						if (decl1+self.options.orbisplanetspar[i][1]+self.options.orbisplanetspar[j][1] > decl2) and (decl1-(self.options.orbisplanetspar[i][1]+self.options.orbisplanetspar[j][1]) < decl2):
							self.aspmatrix[k][l].parallel = Chart.CONTRAPARALLEL

					for a in range(Chart.ASPECT_NUM):
						#Check aspects

						allow = combine(orbis[j][a], orbis[i][a])
						val1 = self.planets.planets[j].data[0]+allow
						val2 = self.planets.planets[j].data[0]-allow

						if (self.inorbsinister(val1, val2, self.planets.planets[i].data[0], a)):
							tmp = util.normalize(self.planets.planets[i].data[0]+Chart.Aspects[a])
							dif = self._aspect_distance(tmp, self.planets.planets[j].data[0])
							self.aspmatrix[k][l].offer(a, dif, self.isApplPlanets(tmp, i, j), dif < self.options.exact, allow)
						dif = self.planets.planets[i].data[0]-self.planets.planets[j].data[0]
						if self.planets.planets[j].data[0] > self.planets.planets[i].data[0]:
							dif = self.planets.planets[j].data[0]-self.planets.planets[i].data[0]

						if dif > 180.0:
							dif = 360.0-dif

						self.aspmatrix[k][l].dif = dif

		NODES = 2
		# AscMC
		self.aspmatrixAscMC = [[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()], 
							[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()]]

		ascmc = [self.houses.ascmc2[houses.Houses.ASC][houses.Houses.DECL], self.houses.ascmc2[houses.Houses.MC][houses.Houses.DECL]]
		for i in range(self.planets.PLANETS_NUM-1):
			for j in range(2):
				#Check parallel-contraparallel
				self.aspmatrixAscMC[j][i].parallel = Chart.NONE 
				decl1 = self.planets.planets[i].dataEqu[1]
				decl2 = ascmc[j]
				if (decl1 > 0.0 and decl2 > 0.0) or (decl1 < 0.0 and decl2 < 0.0):
					if ((decl1 > 0.0 and (decl1+self.options.orbisparAscMC[0]+self.options.orbisplanetspar[i][0] > decl2) and (decl1-(self.options.orbisparAscMC[0]+self.options.orbisplanetspar[i][0]) < decl2)) or (decl1 < 0.0 and (decl1+self.options.orbisparAscMC[0]+self.options.orbisplanetspar[i][0] > decl2) and (decl1-(self.options.orbisparAscMC[0]+self.options.orbisplanetspar[i][0]) < decl2))):
						self.aspmatrixAscMC[j][i].parallel = Chart.PARALLEL
				else:
					if decl1 < 0.0:
						decl1 *= -1.0
					if decl2 < 0.0:
						decl2 *= -1.0
					if (decl1+self.options.orbisparAscMC[1]+self.options.orbisplanetspar[i][1] > decl2) and (decl1-(self.options.orbisparAscMC[1]+self.options.orbisplanetspar[i][1]) < decl2):
						self.aspmatrixAscMC[j][i].parallel = Chart.CONTRAPARALLEL

				for a in range(Chart.ASPECT_NUM):
					if i == self.planets.PLANETS_NUM-NODES and a > 0:#exclude the aspects of the nodes
						break

					#Check aspects
					allow = combine(self.options.orbisAscMC[a], orbis[i][a])
					val1 = self.houses.ascmc[j]+allow
					val2 = self.houses.ascmc[j]-allow

					if (self.inorbsinister(val1, val2, self.planets.planets[i].data[0], a)):
						tmp = util.normalize(self.planets.planets[i].data[0]+Chart.Aspects[a])
						dif = self._aspect_distance(tmp, self.houses.ascmc[j])
						self.aspmatrixAscMC[j][i].offer(a, dif, Chart._signed_lon_delta(tmp, self.houses.ascmc[j]) > 0.0, dif < self.options.exact, allow)
					else:#negativ
						if (self.inorbdexter(val1, val2, self.planets.planets[i].data[0], a)):
							tmp = util.normalize(self.planets.planets[i].data[0]-Chart.Aspects[a])
							dif = self._aspect_distance(tmp, self.houses.ascmc[j])
							self.aspmatrixAscMC[j][i].offer(a, dif, Chart._signed_lon_delta(tmp, self.houses.ascmc[j]) > 0.0, dif < self.options.exact, allow)

					dif = self.planets.planets[i].data[0]-self.houses.ascmc[j]
					if self.houses.ascmc[j] > self.planets.planets[i].data[0]:
						dif = self.houses.ascmc[j]-self.planets.planets[i].data[0]

					if dif > 180.0:
						dif = 360.0-dif

					self.aspmatrixAscMC[j][i].dif = dif

		# Houses
		hidx = (1, 2, 3, 10, 11, 12)

		self.aspmatrixH = [[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()], 
							[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()], 
							[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()], 
							[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()], 
							[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()], 
							[Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp()]] 

		for i in range(self.planets.PLANETS_NUM-1):
			for j in range(len(hidx)):
				#Check parallel-contraparallel
				self.aspmatrixH[j][i].parallel = Chart.NONE 
				decl1 = self.planets.planets[i].dataEqu[1]
				decl2 = self.houses.cusps2[hidx[j]-1][1]	
				if (decl1 > 0.0 and decl2 > 0.0) or (decl1 < 0.0 and decl2 < 0.0):
					if ((decl1 > 0.0 and (decl1+self.options.orbisparH[0]+self.options.orbisplanetspar[i][0] > decl2) and (decl1-(self.options.orbisparH[0]+self.options.orbisplanetspar[i][0]) < decl2)) or (decl1 < 0.0 and (decl1+self.options.orbisparH[0]+self.options.orbisplanetspar[i][0] > decl2) and (decl1-(self.options.orbisparH[0]+self.options.orbisplanetspar[i][0]) < decl2))):
						self.aspmatrixH[j][i].parallel = Chart.PARALLEL
				else:
					if decl1 < 0.0:
						decl1 *= -1.0
					if decl2 < 0.0:
						decl2 *= -1.0
					if (decl1+self.options.orbisparH[1]+self.options.orbisplanetspar[i][1] > decl2) and (decl1-(self.options.orbisparH[1]+self.options.orbisplanetspar[i][1]) < decl2):
						self.aspmatrixH[j][i].parallel = Chart.CONTRAPARALLEL

				for a in range(Chart.ASPECT_NUM):
					if i == self.planets.PLANETS_NUM-NODES and a > 0:#exclude the aspects of the nodes
						break

					#Check aspects
					orbH = self.options.orbisH[a]
					val1 = self.houses.cusps[hidx[j]]+combine(orbH, orbis[i][a])
					val2 = self.houses.cusps[hidx[j]]-combine(orbH, orbis[i][a])

					if (j == 0 or j == 3) and (self.houses.hsys == 'P' or self.houses.hsys == 'K' or self.houses.hsys == 'O' or self.houses.hsys == 'R' or self.houses.hsys == 'C' or self.houses.hsys == 'E' or self.houses.hsys == 'T' or self.houses.hsys == 'B'):
						orbH = self.options.orbisAscMC[a]

					pllon = self.planets.planets[i].data[0]
					if (self.inorbsinister(val1, val2, pllon, a)):
						tmp = util.normalize(pllon+Chart.Aspects[a])
						dif = self._aspect_distance(tmp, self.houses.cusps[hidx[j]])
						self.aspmatrixH[j][i].offer(a, dif, Chart._signed_lon_delta(tmp, self.houses.cusps[hidx[j]]) > 0.0, dif < self.options.exact, combine(orbH, orbis[i][a]))
					else:#negativ
						if (j == 0 or j == 3) and (self.houses.hsys == 'P' or self.houses.hsys == 'K' or self.houses.hsys == 'O' or self.houses.hsys == 'R' or self.houses.hsys == 'C' or self.houses.hsys == 'E' or self.houses.hsys == 'T' or self.houses.hsys == 'B'):
							orbH = self.options.orbisAscMC[a]

						if (self.inorbdexter(val1, val2, pllon, a)):
							tmp = util.normalize(pllon-Chart.Aspects[a])
							dif = self._aspect_distance(tmp, self.houses.cusps[hidx[j]])
							self.aspmatrixH[j][i].offer(a, dif, Chart._signed_lon_delta(tmp, self.houses.cusps[hidx[j]]) > 0.0, dif < self.options.exact, combine(orbH, orbis[i][a]))

					dif = pllon-self.houses.cusps[hidx[j]]
					if self.houses.cusps[hidx[j]] > pllon:
						dif = self.houses.cusps[hidx[j]]-pllon

					if dif > 180.0:
						dif = 360.0-dif

					self.aspmatrixH[j][i].dif = dif


		self.calcLoFAspMatrix()


	def calcLoFAspMatrix(self):
		if _DEFER_ASPECT_MATRICES.get():
			self.__dict__.pop("aspmatrixLoF", None)
			self._fortune_aspects_pending = True
			return
		self.__dict__.pop("_fortune_aspects_pending", None)
		NODES = 2
		lonlof = self.fortune.fortune[fortune.Fortune.LON]
		self.aspmatrixLoF = [Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(),Asp(), Asp(), Asp()] 
	
		for i in range(self.planets.PLANETS_NUM):#Both nodes (conjunctio only)
			#We don't check parallel-contraparallel now
			self.aspmatrixLoF[i].parallel = Chart.NONE 

			for a in range(Chart.ASPECT_NUM):
				#only conjunctio in case of the nodes
				if i >= self.planets.PLANETS_NUM-NODES and a > 0:
					break
					
				#Check aspects
				orb = 0.0
				if i < self.planets.PLANETS_NUM-1:
					orb = self._orbis[i][a]
				else:
					orb = self._orbis[i-1][a]

				val1 = lonlof+orb
				val2 = lonlof-orb

				if (self.inorbsinister(val1, val2, self.planets.planets[i].data[0], a)):
					tmp = util.normalize(self.planets.planets[i].data[0]+Chart.Aspects[a])
					dif = self._aspect_distance(tmp, lonlof)
					self.aspmatrixLoF[i].offer(a, dif, Chart._signed_lon_delta(tmp, lonlof) > 0.0, dif < self.options.exact, orb)
				else:#negativ
					if (self.inorbdexter(val1, val2, self.planets.planets[i].data[0], a)):
						tmp = util.normalize(self.planets.planets[i].data[0]-Chart.Aspects[a])
						dif = self._aspect_distance(tmp, lonlof)
						self.aspmatrixLoF[i].offer(a, dif, Chart._signed_lon_delta(tmp, lonlof) > 0.0, dif < self.options.exact, orb)

				dif = self.planets.planets[i].data[0]-lonlof
				if lonlof > self.planets.planets[i].data[0]:
					dif = lonlof-self.planets.planets[i].data[0]

				if dif > 180.0:
					dif = 360.0-dif

				self.aspmatrixLoF[i].dif = dif


	def isApplPlanets(self, tmp, pl1, pl2):
		pl1speed = 0
		pl2speed = 0
		for i in range(self.planets.PLANETS_NUM-1):
			if self.speeds[i] == pl1:
				pl1speed = i
			if self.speeds[i] == pl2:
				pl2speed = i

		pl1ret = self.planets.planets[pl1].data[3] < 0.0
		pl2ret = self.planets.planets[pl2].data[3] < 0.0

		#Aspects are checked only forward => pl1 is always before pl2!
		if tmp < self.planets.planets[pl2].data[0]:
			if pl1speed > pl2speed:
				return not pl1ret
			else:
				return pl2ret
		else:
			if pl1speed > pl2speed:
				return pl1ret
			else:
				return not pl2ret		


	def calcSpeeds(self):
		self.speeds = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
		planetspds = [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0]
		for i in range(self.planets.PLANETS_NUM-1):
			planetspds[i] = self.planets.planets[i].data[3]
			if planetspds[i] < 0.0:
				planetspds[i] *= -1.0

		for j in range(self.planets.PLANETS_NUM-1):
			for i in range(self.planets.PLANETS_NUM-2):
				if (planetspds[i] > planetspds[i+1]):
					tmp = planetspds[i]
					planetspds[i] = planetspds[i+1]
					planetspds[i+1] = tmp
					a = self.speeds[i]
					self.speeds[i] = self.speeds[i+1]
					self.speeds[i+1] = a


	def dignity(self, pid, longitude=None):
		# planets.data[0] is already in the chart's chosen zodiac; sign
		# falls out via `lon // 30` regardless of tropical / sidereal.
		lona = util.normalize(self.planets.planets[pid].data[0] if longitude is None else longitude)
		sign = int(lona/Chart.SIGN_DEG)
		val = Chart.PEREGRIN

		if pid < astrology.SE_PLUTO+1:
			isdom = self.options.dignities[pid][0][sign]
			isexal = self.options.dignities[pid][1][sign]

			oppsign = (sign + Chart.SIGN_NUM // 2) % Chart.SIGN_NUM
			isexil = self.options.dignities[pid][0][oppsign]
			iscasus = self.options.dignities[pid][1][oppsign]

			# Mercury's combined domicile/exaltation uses exaltation paint.
			# This display classifier does not change essential-dignity scores.
			if pid == astrology.SE_MERCURY and isdom and isexal:
				val = Chart.EXAL
			elif isdom:
				val = Chart.DOMICIL
			elif isexil:
				val = Chart.EXIL
			elif isexal:
				val = Chart.EXAL
			elif iscasus:
				val = Chart.CASUS	

		return val


	def get_planetary_joy_info(self, pid, lon=None, house_index=None):
		pid = int(pid)
		if pid < astrology.SE_SUN or pid > astrology.SE_SATURN:
			return None

		joy_houses = {
			astrology.SE_SUN: 9,
			astrology.SE_MOON: 3,
			astrology.SE_MERCURY: 1,
			astrology.SE_VENUS: 5,
			astrology.SE_MARS: 6,
			astrology.SE_JUPITER: 11,
			astrology.SE_SATURN: 12,
		}

		try:
			if lon is None:
				body = self.get_planet_body(pid)
				if body is None:
					return None
				lon = float(body.data[planets.Planet.LONG])
			else:
				lon = float(lon)
			if house_index is None:
				house_index = int(self.houses.getHousePos(lon, self.options, False)) + 1
			else:
				house_index = int(house_index)
		except Exception:
			return None

		joy_house = joy_houses.get(pid)
		if joy_house is None:
			return None

		active = house_index == joy_house
		return {
			'label': mtexts.txts.get('House of Joy', 'House of Joy'),
			'short_label': mtexts.txts.get('Joy', 'Joy'),
			'joy_house': joy_house,
			'house_index': house_index,
			'active': active,
			'active_summary': mtexts.txts.get('Joy', 'Joy') if active else '—',
		}


	def get_planet_essential_dignities(self, pid, lon=None):
		pid = int(pid)
		if pid < astrology.SE_SUN or pid > astrology.SE_SATURN:
			return None
		if lon is None:
			body = self.get_planet_body(pid)
			if body is None:
				return None
			lon = body.data[planets.Planet.LONG]
		return self._essential_dignities_at(lon, pid)

	def get_longitude_essential_rulers(self, lon):
		'''Domicile, exaltation, triplicity, term and face rulers of a longitude.

		Same configured tables as get_planet_essential_dignities(), but no body
		holds dignity there: every row is inactive.  Used for outer planets,
		nodes, lots and angles, which have rulers but no essential dignity.'''
		return self._essential_dignities_at(lon, None)

	def _essential_dignities_at(self, lon, pid):
		try:
			lon = float(lon)
			# planets.data[LONG] is in the chosen zodiac; sign falls
			# out directly.
			lon = util.normalize(lon)
			sign = int(lon / Chart.SIGN_DEG) % Chart.SIGN_NUM
			pos_in_sign = lon % Chart.SIGN_DEG
			daytime = bool(self.planets.planets[astrology.SE_SUN].abovehorizon)
			if getattr(self.options, 'usedaynightorb', False):
				daytime = bool(self.fortune.abovehorizon)
		except Exception:
			return None

		rows = []
		active = []
		triplicity_groups = (0, 3, 1, 2, 0, 3, 1, 2, 0, 3, 1, 2)
		default_domicile_rulers = (4, 3, 2, 1, 0, 2, 3, 4, 5, 6, 6, 5)

		try:
			is_domicile = pid is not None and bool(self.options.dignities[pid][0][sign])
			domicile_ruler = default_domicile_rulers[sign]
			for candidate in range(astrology.SE_SUN, astrology.SE_SATURN + 1):
				if self.options.dignities[candidate][0][sign]:
					domicile_ruler = candidate
					break
			rows.append({'label': 'Domicile', 'ruler': domicile_ruler, 'active': is_domicile, 'score': self.options.dignityscores[0]})
			if is_domicile:
				active.append('Domicile')
		except Exception:
			pass

		try:
			exaltation_ruler = None
			for candidate in range(astrology.SE_SUN, astrology.SE_SATURN + 1):
				if self.options.dignities[candidate][1][sign]:
					exaltation_ruler = candidate
					break
			mercury_in_virgo = sign == 5 and pid == astrology.SE_MERCURY
			is_exaltation = pid is not None and exaltation_ruler == pid
			if mercury_in_virgo and not getattr(self.options, 'useexaltationmercury', False):
				is_exaltation = False
			rows.append({'label': 'Exaltation', 'ruler': exaltation_ruler, 'active': is_exaltation, 'score': self.options.dignityscores[1]})
			if is_exaltation:
				active.append('Exaltation')
		except Exception:
			pass

		try:
			triplicity_group = triplicity_groups[sign]
			score_slot = 0 if daytime else 1
			secondary_slot = 1 if daytime else 0
			ordered_slots = (score_slot, secondary_slot, 2)
			triplicity_rulers = []
			triplicity_slots = []
			raw_triplicity_rulers = self.options.trips[self.options.seltrip][triplicity_group]
			for slot in ordered_slots:
				if slot >= len(raw_triplicity_rulers):
					continue
				candidate = raw_triplicity_rulers[slot]
				candidate = int(candidate)
				if candidate < astrology.SE_SUN or candidate > astrology.SE_SATURN:
					continue
				if candidate not in triplicity_rulers:
					triplicity_rulers.append(candidate)
				triplicity_slots.append({
					'slot': slot,
					'ruler': candidate,
					'status_label': (
						'Trigon lord' if slot == score_slot else
						'Trigon lord (2nd)' if slot == secondary_slot else
						'Trigon lord (part.)'
					),
				})
			active_slot = None
			for slot_info in triplicity_slots:
				if slot_info['ruler'] == pid:
					active_slot = slot_info
					break
			has_triplicity_status = active_slot is not None
			active_triplicity = False
			triplicity_ruler = None
			if getattr(self.options, 'oneruler', False):
				raw_ruler = int(self.options.trips[self.options.seltrip][triplicity_group][score_slot])
				if astrology.SE_SUN <= raw_ruler <= astrology.SE_SATURN:
					triplicity_ruler = raw_ruler
					active_triplicity = triplicity_ruler == pid
			else:
				active_triplicity = has_triplicity_status
			rows.append({
				'label': 'Triplicity',
				'ruler': triplicity_ruler,
				'rulers': triplicity_rulers,
				'active': active_triplicity,
				'present': has_triplicity_status,
				'status_label': active_slot.get('status_label') if active_slot is not None else None,
				'score': self.options.dignityscores[2],
			})
			if active_triplicity:
				active.append('Triplicity')
		except Exception:
			pass

		try:
			term_ruler = None
			span_total = 0.0
			for term_pid, span in self.options.terms[self.options.selterm][sign]:
				span_total += float(span)
				if span_total > pos_in_sign:
					term_ruler = int(term_pid)
					break
			is_term = pid is not None and term_ruler == pid
			rows.append({'label': 'Term', 'ruler': term_ruler, 'active': is_term, 'score': self.options.dignityscores[3]})
			if is_term:
				active.append('Term')
		except Exception:
			pass

		try:
			decan_index = int(pos_in_sign / 10.0)
			decan_ruler = int(self.options.decans[self.options.seldecan][sign][decan_index])
			is_face = pid is not None and decan_ruler == pid
			rows.append({'label': 'Face', 'ruler': decan_ruler, 'active': is_face, 'score': self.options.dignityscores[4]})
			if is_face:
				active.append('Face')
		except Exception:
			pass

		active_summary = ', '.join(mtexts.txts.get(name, name) for name in active) if active else mtexts.txts.get('Peregrine', 'Peregrine')
		return {'rows': rows, 'active': active, 'active_summary': active_summary}


	def calcFixStarAspMatrix(self):
		'''Calculates conjunctions of fixstars(planets and AscMC)'''

		self.fsaspmatrix = []
		self.fsaspmatrixangles = []
		self.fsaspmatrixhcs = []
		self.fsaspmatrixlof = []

		num = len(self.fixstars.data)
		for i in range(num):
			ar = []

			val1 = self.fixstars.data[i][fixstars.FixStars.LON]+self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]
			val2 = self.fixstars.data[i][fixstars.FixStars.LON]-self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]

			for body_id in common.get_visible_fixstar_trigger_body_ids(self, self.options):
				body = common.get_chart_planet(self, body_id)
				if body is None:
					continue
				if (self.inorbsinister(val1, val2, body.data[planets.Planet.LONG], Chart.CONJUNCTIO)):
					ar.append(body_id)

			if len(ar) != 0:
				fsar = (i, ar)
				self.fsaspmatrix.append(fsar)

		# AscDescMCIC
		ASC = self.get_angle_longitude('asc')
		DESC = self.get_angle_longitude('dsc')
		MC = self.get_angle_longitude('mc')
		IC = self.get_angle_longitude('ic')
		ascmc = [ASC, DESC, MC, IC]

		for i in range(num):
			ar = []

			val1 = self.fixstars.data[i][fixstars.FixStars.LON]+self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]
			val2 = self.fixstars.data[i][fixstars.FixStars.LON]-self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]

			for j in range(len(ascmc)):
				if (self.inorbsinister(val1, val2, ascmc[j], Chart.CONJUNCTIO)):
					ar.append(j)

			if len(ar) != 0:
				fsar = (i, ar)
				self.fsaspmatrixangles.append(fsar)

		# Housecusps
		for i in range(num):
			ar = []

			val1 = self.fixstars.data[i][fixstars.FixStars.LON]+self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]
			val2 = self.fixstars.data[i][fixstars.FixStars.LON]-self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]

			for j in range(houses.Houses.HOUSE_NUM):
				if (j == 0 or j == 3 or j == 6 or j == 9) and (self.houses.hsys == 'P' or self.houses.hsys == 'K' or self.houses.hsys == 'O' or self.houses.hsys == 'R' or self.houses.hsys == 'C' or self.houses.hsys == 'E' or self.houses.hsys == 'T' or self.houses.hsys == 'B'):
					continue

				if (self.inorbsinister(val1, val2, self.houses.cusps[j+1], Chart.CONJUNCTIO)):
					ar.append(j)

			if len(ar) != 0:
				fsar = (i, ar)
				self.fsaspmatrixhcs.append(fsar)

		#LoF
		lonlof = self.fortune.fortune[fortune.Fortune.LON]
		for i in range(num):
			val1 = self.fixstars.data[i][fixstars.FixStars.LON]+self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]
			val2 = self.fixstars.data[i][fixstars.FixStars.LON]-self.options.fixstars[self.fixstars.data[i][fixstars.FixStars.NOMNAME]]

			if (self.inorbsinister(val1, val2, lonlof, Chart.CONJUNCTIO)):
				self.fsaspmatrixlof.append(i)


	def recalc(self):
		# Build the replacement off the live object.  Workspace snapshots and
		# directions can read this chart while an options refresh is running;
		# deleting eager fields on the live object exposes a half-built chart.
		replacement = type(self).__new__(type(self))
		replacement.__dict__ = self.__dict__.copy()
		del replacement.houses
		del replacement.planets

		del replacement.fortune
		del replacement.fixstars
		del replacement.midpoints
		del replacement.riseset
		del replacement.zodpars
# ###########################################
# Roberto change  V 7.3.0
		del replacement.firdaria
# ###########################################		
		del replacement.antiscia
		del replacement.antzodpars
		del replacement.syzygy
		del replacement.almutens
		del replacement.parts
		del replacement.cpd
		del replacement.cpd2

		if self.time_unknown:
			# Changing options.untimedcast moves an untimed chart's moment.
			import untimed_chart
			mode = untimed_chart.cast_mode(self.options)
			if mode != self._untimed_cast_mode:
				replacement.time = untimed_chart.cast_time(self.time, self.place, self.options)
				replacement._untimed_cast_mode = mode
				d = astrology.swe_deltat(replacement.time.jd)
				serr, replacement.obl = astrology.swe_calc(replacement.time.jd+d, astrology.SE_ECL_NUT, 0)

		replacement.create()
		self.__dict__ = replacement.__dict__


	def recalcAlmutens(self):
		if self.syzygy == None:
			try:
				self.calcSyzygy()
			except Exception:
				self.syzygy = None
		if self.time.ph is None:
			try:
				self.time.calcPHs(self.place)
			except Exception:
				self.almutens = None
				return
		if hasattr(self, 'almutens') and self.almutens != None:
			del self.almutens
		if self.syzygy == None:
			self.almutens = None
			return
		self.almutens = almutens.Almutens(self)

	# The optional tables a full chart builds and a lean (``full=False``,
	# stepped or derived) chart leaves unset, in the full constructor's order.
	OPTIONAL_FEATURES = (
		'firdaria', 'munfortune', 'syzygy', 'parts', 'fixstars', 'midpoints',
		'riseset', 'zodpars', 'antiscia', 'antzodpars', 'ph', 'almutens', 'cpd',
	)

	def _optional_feature_missing(self, name):
		if name == 'ph':
			return self.time.ph is None
		if name == 'cpd':
			return (
				(self.options.pdcustomer and self.cpd == None)
				or (self.options.pdcustomer2 and self.cpd2 == None)
			)
		return getattr(self, name, None) == None

	def materializeOptional(self, features):
		"""Build the named optional tables a lean chart left unset, on demand.

		A reader of a lean chart (a table of a stepped tab) then sees what the
		same moment shows when cast in full. Each table is built through the
		chart's own builder for it, the ones option and house recalcs use, with
		its prerequisites first. A full chart and tables already present are
		left as they are.
		"""
		if self.full:
			return
		wanted = set(features)
		if 'almutens' in wanted:
			wanted.update(('syzygy', 'parts', 'ph'))
		if 'parts' in wanted:
			wanted.add('syzygy')
		if 'antzodpars' in wanted:
			wanted.add('antiscia')
		missing = [
			name for name in self.OPTIONAL_FEATURES
			if name in wanted and self._optional_feature_missing(name)
		]
		if not missing:
			return
		context = EphemerisContext.for_chart(self, ephe_path=common.get_ephe_path())
		with context.activate():
			common.ensure_swe_ready(getattr(self.options, 'asteroid_ephe_path', None))
			astrology.swe_set_topo(self.place.lon, self.place.lat, self.place.altitude)
			for name in missing:
				self._materialize_optional_feature(name)

	def _materialize_optional_feature(self, name):
		if name == 'firdaria':
			self.firdaria = firdaria.Firdaria(self.time.origyear, self.time.origmonth, self.time.origday, self.options, self.abovehorizonwithorb)
		elif name == 'munfortune':
			abovehor = self.planets.planets[astrology.SE_SUN].abovehorizon
			if self.options.usedaynightorb:
				abovehor = self.abovehorizonwithorb
			self.munfortune = munfortune.MundaneFortune(self.options.lotoffortune, self.houses.ascmc2, self.planets, self.obl[0], self.place.lat, abovehor)
		elif name == 'syzygy':
			self.calcSyzygy()
		elif name == 'parts':
			self.calcArabicParts()
		elif name == 'fixstars':
			self.rebuildFixStars()
		elif name == 'midpoints':
			self.calcMidPoints()
		elif name == 'riseset':
			self.rebuildRiseSet()
		elif name == 'zodpars':
			self.zodpars = zodpars.ZodPars(self.planets, self.obl[0])
		elif name == 'antiscia':
			self.calcAntiscia()
		elif name == 'antzodpars':
			if self.antiscia != None:
				self.antzodpars = antzodpars.AntZodPars(self.antiscia.plantiscia, self.antiscia.plcontraant, self.obl[0])
		elif name == 'ph':
			self.time.calcPHs(self.place)
		elif name == 'almutens':
			self.recalcAlmutens()
		elif name == 'cpd':
			if self.options.pdcustomer and self.cpd == None:
				self.cpd = customerpd.CustomerPD(self.options.pdcustomerlon[0], self.options.pdcustomerlon[1], self.options.pdcustomerlon[2], self.options.pdcustomerlat[0], self.options.pdcustomerlat[1], self.options.pdcustomerlat[2], self.options.pdcustomersouthern, self.place.lat, self.houses.ascmc2, self.obl[0], self.raequasc, self.ayanamsha_offset)
			if self.options.pdcustomer2 and self.cpd2 == None:
				self.cpd2 = customerpd.CustomerPD(self.options.pdcustomer2lon[0], self.options.pdcustomer2lon[1], self.options.pdcustomer2lon[2], self.options.pdcustomer2lat[0], self.options.pdcustomer2lat[1], self.options.pdcustomer2lat[2], self.options.pdcustomer2southern, self.place.lat, self.houses.ascmc2, self.obl[0], self.raequasc, self.ayanamsha_offset)


	def setCustomer(self, cpd):
		if self.cpd != None:
			del self.cpd

		self.cpd = cpd
		self.pd_arabic_part_prom = self._get_pd_arabic_part_promissor_point()
		self.pd_arabic_part_sig = self._get_pd_arabic_part_significator_point()


	def setCustomer2(self, cpd2):
		if self.cpd2 != None:
			del self.cpd2

		self.cpd2 = cpd2
		self.pd_arabic_part_prom = self._get_pd_arabic_part_promissor_point()
		self.pd_arabic_part_sig = self._get_pd_arabic_part_significator_point()

	def _get_chiron_pd_point(self):
		if getattr(self, 'chiron', None) is None:
			return None
		if not getattr(self.options, 'showchiron', True):
			return None
		try:
			return customerpd.CustomerPD.from_planet(self.chiron)
		except Exception:
			return None

	def _get_vertex_pd_point(self):
		try:
			lon = self.houses.ascmc[houses.Houses.VERTEX]
			return customerpd.CustomerPD.from_ecliptic_longitude(
				lon,
				self.place.lat,
				self.houses.ascmc2,
				self.obl[0],
				self.raequasc,
				0.0,
				self.ayanamsha_offset,
			)
		except Exception:
			return None

	def _get_pd_active_arabic_part_name(self, promissor=False):
		enabled_attr = 'pdpromarabicparts' if promissor else 'pdsigarabicparts'
		name_attr = 'pdpromarabicpartname' if promissor else 'pdsigarabicpartname'
		if not getattr(self.options, enabled_attr, False):
			return None
		selected_name = getattr(self.options, name_attr, '')
		if not selected_name:
			return None
		for item in getattr(self.options, 'arabicparts', []):
			try:
				if item[arabicparts.ArabicParts.NAME] != selected_name:
					continue
				if len(item) > 4 and not bool(item[4]):
					return None
				return selected_name
			except Exception:
				continue
		return None

	def _get_pd_arabic_part_point(self, promissor=False, selected_name=None):
		if selected_name is None:
			selected_name = self._get_pd_active_arabic_part_name(promissor)
		if selected_name is None:
			return None
		parts = getattr(getattr(self, 'parts', None), 'parts', None)
		if not parts:
			return None
		for part in parts:
			try:
				if part[arabicparts.ArabicParts.NAME] != selected_name:
					continue
				return customerpd.CustomerPD.from_ecliptic_longitude(
					part[arabicparts.ArabicParts.LONG],
					self.place.lat,
					self.houses.ascmc2,
					self.obl[0],
					self.raequasc,
					ayanamsha_offset=self.ayanamsha_offset,
				)
			except Exception:
				return None
		return None

	def _get_pd_arabic_part_promissor_point(self):
		return self._get_pd_arabic_part_point(True)

	def _get_pd_arabic_part_significator_point(self):
		return self._get_pd_arabic_part_point(False)

	def _iter_pd_selected_points(self, promissor=False, options=None):
		opts = options if options is not None else self.options
		fields = pd_point_selection.ROLE_FIELDS[promissor]
		if getattr(opts, fields['partsEnabled'], False):
			for name in pd_point_selection.arabic_part_names(opts, promissor):
				point = self._get_pd_arabic_part_point(promissor, name)
				if point is not None:
					index = next(i for i, part in enumerate(opts.arabicparts) if part[0] == name)
					yield 'part:%03d' % index, point
		if getattr(opts, fields['asteroidsEnabled'], False):
			selected = set(pd_point_selection.asteroid_numbers(opts, promissor))
			for body in asteroids.iter_chart_asteroids(self):
				if body.number not in selected or not body.available:
					continue
				# Chiron already has a dedicated control; emit its identity once.
				if (body.aId == astrology.SE_CHIRON and getattr(opts, fields['chironEnabled'], False)
						and self._get_chiron_pd_point() is not None):
					continue
				point = customerpd.CustomerPD.from_ecliptic_longitude(
					body.data[0], self.place.lat, self.houses.ascmc2,
					self.obl[0], self.raequasc, body.data[1], self.ayanamsha_offset)
				# Asteroid RA/declination are physical equatorial coordinates.
				point.ra, point.decl = body.data[2:4]
				point.speculums = []
				point.computePlacidianSpeculum(self.place.lat, self.houses.ascmc2)
				point.computeRegiomontanSpeculum(self.place.lat, self.houses.ascmc2, self.raequasc)
				yield f'asteroid:{body.number}', point

	def get_pd_dynamic_point_label(self, key, promissor):
		if key and key.startswith('part:'):
			index = int(key.split(':', 1)[1])
			return self.options.arabicparts[index][arabicparts.ArabicParts.NAME]
		if key and key.startswith('asteroid:'):
			number = int(key.split(':', 1)[1])
			return astrology.swe_get_planet_name(asteroids.asteroid_body_id(number))
		if key == 'apogee':
			return mtexts.txts['Apogee']
		if key == 'chiron':
			return mtexts.txts.get('Chiron', 'Chiron')
		if key == 'vertex':
			return mtexts.txts.get('Vertex', 'Vertex')
		if key == 'arabic_part_prom':
			label = self._get_pd_active_arabic_part_name(True)
			if label:
				return label
		if key == 'arabic_part_sig':
			label = self._get_pd_active_arabic_part_name(False)
			if label:
				return label
		if promissor:
			return mtexts.txts['Customer2']
		return mtexts.txts['User2']

	def _ensure_pd_customer_point(self, significator):
		if significator:
			if self.cpd2 is None and self.options.pdcustomer2:
				self.cpd2 = customerpd.CustomerPD(self.options.pdcustomer2lon[0], self.options.pdcustomer2lon[1], self.options.pdcustomer2lon[2], self.options.pdcustomer2lat[0], self.options.pdcustomer2lat[1], self.options.pdcustomer2lat[2], self.options.pdcustomer2southern, self.place.lat, self.houses.ascmc2, self.obl[0], self.raequasc, self.ayanamsha_offset)
			return self.cpd2
		if self.cpd is None and self.options.pdcustomer:
			self.cpd = customerpd.CustomerPD(self.options.pdcustomerlon[0], self.options.pdcustomerlon[1], self.options.pdcustomerlon[2], self.options.pdcustomerlat[0], self.options.pdcustomerlat[1], self.options.pdcustomerlat[2], self.options.pdcustomersouthern, self.place.lat, self.houses.ascmc2, self.obl[0], self.raequasc, self.ayanamsha_offset)
		return self.cpd

	def iter_pd_promissor_points(self):
		points = []
		cpd = self._ensure_pd_customer_point(False)
		if self.options.pdcustomer and cpd != None:
			points.append(('user_prom', cpd))
		chiron_point = self._get_chiron_pd_point()
		if chiron_point is not None and getattr(self.options, 'pdpromchiron', getattr(self.options, 'showchiron', True)):
			points.append(('chiron', chiron_point))
		if getattr(self, 'apogee', None) is not None and getattr(self.options, 'pdpromapogee', True):
			points.append(('apogee', customerpd.CustomerPD.from_planet(self.apogee)))
		points.extend(self._iter_pd_selected_points(True))
		if getattr(self.options, 'pdpromarabicpartnames', None) is None:
			points = [('arabic_part_prom' if key.startswith('part:') else key, point) for key, point in points]
		return points

	def iter_pd_significator_points(self):
		points = []
		cpd2 = self._ensure_pd_customer_point(True)
		if self.options.pdcustomer2 and cpd2 != None:
			points.append(('user_sig', cpd2))
		chiron_point = self._get_chiron_pd_point()
		if chiron_point is not None and getattr(self.options, 'pdsigchiron', getattr(self.options, 'showchiron', True)):
			points.append(('chiron', chiron_point))
		vertex_point = self._get_vertex_pd_point()
		if vertex_point is not None and getattr(self.options, 'pdsigvertex', False):
			points.append(('vertex', vertex_point))
		if getattr(self, 'apogee', None) is not None and getattr(self.options, 'pdsigapogee', True):
			points.append(('apogee', customerpd.CustomerPD.from_planet(self.apogee)))
		points.extend(self._iter_pd_selected_points(False))
		if getattr(self.options, 'pdsigarabicpartnames', None) is None:
			points = [('arabic_part_sig' if key.startswith('part:') else key, point) for key, point in points]
		return points


	@staticmethod
	def _in_orb_window(val1, val2, asppoint):
		'''True when asppoint lies strictly inside the window val2..val1 (centre +/- orb), measured around the circle so windows across 0 Aries work.'''
		centre = (val1+val2)/2.0
		half = (val1-val2)/2.0
		delta = math.fabs((asppoint-centre+180.0) % 360.0 - 180.0)
		return delta < half

	@staticmethod
	def _signed_lon_delta(lon1, lon2):
		'''Shortest signed arc from lon2 to lon1, in (-180, 180].'''
		return 180.0-((180.0-(lon1-lon2)) % 360.0)

	def inorbsinister(self, val1, val2, pos, asp):
		'''Checks if pos+aspect is inside the orb window; val1 is the left orb boundary, val2 the right one'''
		return Chart._in_orb_window(val1, val2, pos+Chart.Aspects[asp])

	def inorbdexter(self, val1, val2, pos, asp):
		'''Checks if pos-aspect is inside the orb window; val1 is the left orb boundary, val2 the right one'''
		return Chart._in_orb_window(val1, val2, pos-Chart.Aspects[asp])


	def calcProfPos(self, prof, with_syzygy=True):
		# with_syzygy=False is for longitude-only consumers (the Profections
		# table): it skips the prenatal-lunation search, which costs tens of
		# ms per chart and is not read there.
		if with_syzygy and getattr(self, 'syzygy', None) is None:
			try:
				self.calcSyzygy()
			except Exception:
				self.syzygy = None
		self.planets.calcProfPos(prof)
		for _body_id, body in chart_bodies.iter_dynamic_bodies(self):
			body.calcProfPos(prof)
		self.houses.calcProfPos(prof)
		self.fortune.calcProfPos(prof)
		if getattr(self, 'syzygy', None) is not None:
			self.syzygy.calcProfPos(prof)

	def apply_mundane_profection(self, source_chart, placelat, obl):
		if source_chart is None:
			return
		self.planets.calcMundaneProfPos(self.houses.ascmc2, source_chart.planets.planets, placelat, obl, self.ayanamsha_offset)
		for body_id, body in chart_bodies.iter_dynamic_bodies(self):
			source = chart_bodies.dynamic_body(source_chart, body_id)
			if source is not None:
				body.calcMundaneProfPos(self.houses.ascmc2, source, placelat, obl, self.ayanamsha_offset)
		self.fortune.calcMundaneProfPos(self.houses.ascmc2, source_chart.fortune, placelat, obl, self.ayanamsha_offset)
		self.calcAspMatrix()
		self.calcLoFAspMatrix()


	def printAspMatrix(self):
		planets = ('Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto', 'Node')		
		partxt = ('none', 'parallel', 'contrap')

		for i in range(self.planets.PLANETS_NUM-1):
			for j in range(self.planets.PLANETS_NUM-1):
				if j > i:
					if self.aspmatrix[j][i].typ != Chart.NONE:
						plel = 0
						if self.aspmatrix[j][i].parallel == Chart.PARALLEL:
							plel = 1
						if self.aspmatrix[j][i].parallel == Chart.CONTRAPARALLEL:
							plel = 2
						extxt = ''
						if self.aspmatrix[j][i].exact:
							extxt = 'exact'
						appltxt = 'sepa'
						if self.aspmatrix[j][i].appl:
							appltxt = 'appl'
						print ('%s - %s: type=%d diff=%f %s par=%s %s\n' % (planets[i], planets[j], self.aspmatrix[j][i].typ, self.aspmatrix[j][i].dif, appltxt, partxt[plel], extxt))

		print ('\n')

		hname = ('Asc', '2', '3', 'X', '11', '12')
		hnum = 6
		for i in range(self.planets.PLANETS_NUM-2):
			for j in range(hnum):
				if self.aspmatrixH[j][i].typ != Chart.NONE:
					extxt = ''
					if self.aspmatrixH[j][i].exact:
						extxt = 'exact'
					appltxt = 'sepa'
					if self.aspmatrixH[j][i].appl:
						appltxt = 'appl'
					print ('%s - %s: type=%d %s diff=%f  %s\n' % (planets[i], hname[j], self.aspmatrixH[j][i].typ, appltxt, self.aspmatrixH[j][i].dif, extxt))
