# -*- coding: utf-8 -*-
# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

import astrology
import chart_bodies
import asteroids
from aries.astrology.ephemeris_context import EphemerisContext
import chart
import common
import fortune
import mtexts
import planets
import util
import arabicparts
import untimed_chart

class Transit:
	NONE = -1
	RETR = 0
	STAT = 1

	ASC = 0
	MC = 1
	ASCMC = 2
	PLANET = 3
	SIGN = 4
	ANTISCION = 5
	CONTRAANTISCION = 6
	LOF = 7

	def __init__(self):
		self.plt = chart.Chart.NONE #PlanetTransiting
		self.pltretr = Transit.NONE
		self.obj = chart.Chart.NONE #Radix object (Planet, Asc, MC), sign change, antiscion or LoF
		self.objretr = Transit.NONE
		self.objtype = chart.Chart.NONE
		self.aspect = chart.Chart.NONE
		self.house = chart.Chart.NONE
		self.day = chart.Chart.NONE
		self.time = 0.0
		self.sign_left = chart.Chart.NONE   # 표시에 쓸 '왼쪽' 사인 인덱스
		self.sign_right = chart.Chart.NONE  # 표시에 쓸 '오른쪽' 사인 인덱스

class TargetScanCache:
	"""Search-local samples shared by exact-second target scans in one context.

	The solver only reads these objects. Keep exact constructor inputs and a
	bounded working set; no rounded Julian days or cross-search global cache.
	"""

	def __init__(self, context):
		self.context = context
		self._times = {}
		self._planets = {}
		self._days = {}

	@staticmethod
	def _remember(cache, key, value):
		if len(cache) >= 8192:
			cache.pop(next(iter(cache)))
		cache[key] = value
		return value

	def time(self, *args):
		key = (*args[:13], id(args[13]), *args[14:])
		value = self._times.get(key)
		if value is None:
			value = self._remember(self._times, key, chart.Time(*args))
		return value

	def planet(self, jd, body, flags):
		key = (jd, body, flags)
		value = self._planets.get(key)
		if value is None:
			value = self._remember(self._planets, key, planets.Planet(jd, body, flags))
		return value

	def day_key(self, year, month, day, calendar, place, body, flags):
		return (year, month, day, calendar, id(place), body, flags)

	def remember_day(self, time1, time2, place, body, flags, planet1, planet2):
		if (time1.hour, time1.minute, time1.second, time2.hour, time2.minute, time2.second) != (0, 0, 0, 0, 0, 0):
			return
		key = self.day_key(time1.year, time1.month, time1.day, time1.cal, place, body, flags)
		self._remember(self._days, key, (planet1, planet2))


class Transits:
	NONE = -1

	HOUR = 0
	MINUTE = 1
	SECOND = 2
	OVER = 3

	CIRCLE = 360.0
	OFFSET = 20.0 # arbitrary, greater then the Moon's average speed

	def __init__(self, scan_cache=None):
		self.transits = []
		self.flags = Transits.NONE
		self._scan_cache = scan_cache
		self._radix_angles = (0, 1)
		self._radix_lof = True

	def _time(self, *args):
		return chart.Time(*args) if self._scan_cache is None else self._scan_cache.time(*args)

	def _planet(self, jd, body, flags):
		return planets.Planet(jd, body, flags) if self._scan_cache is None else self._scan_cache.planet(jd, body, flags)


	@staticmethod
	def _ephemeris_context(chrt):
		# Import lazily: common also owns legacy desktop initialization.
		import common
		return EphemerisContext.for_chart(chrt, ephe_path=common.get_ephe_path())


	def month(self, year, month, chrt, planet = -1, pos = None, context = None):
		context = context or self._ephemeris_context(chrt)
		self.flags = context.flags
		if self._scan_cache is not None and self._scan_cache.context != context:
			raise ValueError("transit scan cache context mismatch")

		# Python date validation rejects astronomical years <= 0 and Julian
		# leap days. Use the chart calendar for the entire daily scan instead.
		calflag = astrology.SE_JUL_CAL if chrt.time.cal == chart.Time.JULIAN else astrology.SE_GREG_CAL
		next_year, next_month = util.incrMonth(year, month)
		lastday = int(round(
			astrology.swe_julday(next_year, next_month, 1, 0.0, calflag) -
			astrology.swe_julday(year, month, 1, 0.0, calflag)
		))
		for day in range(1, lastday):
			self._day_with_context(year, month, day, chrt, planet, pos, context)

		#lastday in month-first day in next month
		time1 = self._time(year, month, lastday, 0, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
		
		year, month = util.incrMonth(year, month)
		time2 = self._time(year, month, 1, 0, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)

		cnt = len(self.transits)

		with context.activate():
			if planet == Transits.NONE:
				self.cycle(time1, chrt, time2)
			else:
				self.cycleplanet(time1, chrt, time2, planet, pos)

		self.order(cnt)

#		self.printTransits(self.transits)


	def day(self, year, month, day, chrt, planet = -1, pos = None, context = None):
		context = context or self._ephemeris_context(chrt)
		self.flags = context.flags
		if self._scan_cache is not None and self._scan_cache.context != context:
			raise ValueError("transit scan cache context mismatch")
		self._day_with_context(year, month, day, chrt, planet, pos, context)


	def _day_with_context(self, year, month, day, chrt, planet, pos, context):
		if self._scan_cache is not None and planet != Transits.NONE and pos is not None:
			key = self._scan_cache.day_key(year, month, day, chrt.time.cal, chrt.place, planet, self.flags)
			samples = self._scan_cache._days.get(key)
			if samples is not None and not self.check(
				samples[0].data[planets.Planet.LONG], samples[1].data[planets.Planet.LONG], util.normalize(pos),
			):
				# The exact same daily bracket already proves no crossing.
				# No Swiss context switch or time/planet construction is needed.
				return
		with context.activate():
			self._day_in_active_context(year, month, day, chrt, planet, pos)


	def _day_in_active_context(self, year, month, day, chrt, planet, pos):
		time1 = self._time(year, month, day, 0, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
		time2 = self._time(year, month, day+1, 0, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
				
		cnt = len(self.transits)
		if planet == Transits.NONE:
			self.cycle(time1, chrt, time2)
		else:
			self.cycleplanet(time1, chrt, time2, planet, pos)

		self.order(cnt)


	def order(self, cnt):
		if len(self.transits) > cnt+1:
			beg = cnt
			for cyc in range(len(self.transits)-beg+1):
				for i in range(beg, len(self.transits)-1):
					if self.transits[i].time > self.transits[i+1].time:
						tr = self.transits[i]
						self.transits[i] = self.transits[i+1]
						self.transits[i+1] = tr		


	def _cycle_one_transiting_planet(self, j, planet1, planet2, time1, chrt, time2):
		"""Inner loop for one transiting planet j against all radix points."""
		for a in range(len(chart.Chart.Aspects)):
			#skip minor aspects
			if a == chart.Chart.SEMISEXTIL or a == chart.Chart.SEMIQUADRAT or a == chart.Chart.QUINTILE or a == chart.Chart.SESQUIQUADRAT or a == chart.Chart.BIQUINTILE or a == chart.Chart.QUINQUNX:
				continue
			for l in range(2):
				if l == 1 and (a == chart.Chart.CONJUNCTIO or a == chart.Chart.OPPOSITIO):
					continue
				for k in range(planets.Planets.PLANETS_NUM-2):
					lon = chrt.planets.planets[k].data[planets.Planet.LONG]
					if l == 0:
						lon += chart.Chart.Aspects[a]
						if lon > 360.0:
							lon -= 360.0
					else:
						lon -= chart.Chart.Aspects[a]
						if lon < 0.0:
							lon += 360.0
					tr = self.get(planet1, planet2, time1, chrt, lon, j, k, a, Transits.HOUR, Transit.PLANET)
					if tr != None:
						self.transits.append(tr)

				for body_id, body in chart_bodies.iter_dynamic_bodies(chrt):
					lon = body.data[planets.Planet.LONG]
					if l == 0:
						lon += chart.Chart.Aspects[a]
						if lon > 360.0:
							lon -= 360.0
					else:
						lon -= chart.Chart.Aspects[a]
						if lon < 0.0:
							lon += 360.0
					tr = self.get(planet1, planet2, time1, chrt, lon, j, body_id, a, Transits.HOUR, Transit.PLANET)
					if tr != None:
						self.transits.append(tr)

				#ascmc (an untimed radix has no angles)
				for h in self._radix_angles:
					lon = chrt.houses.ascmc[h]
					if l == 0:
						lon += chart.Chart.Aspects[a]
						if lon > 360.0:
							lon -= 360.0
					else:
						lon -= chart.Chart.Aspects[a]
						if lon < 0.0:
							lon += 360.0
					tr = self.get(planet1, planet2, time1, chrt, lon, j, h, a, Transits.HOUR, Transit.ASCMC)
					if tr != None:
						self.transits.append(tr)

		#signs
		signs = [0.0, 30.0, 60.0, 90.0, 120.0, 150.0, 180.0, 210.0, 240.0, 270.0, 300.0, 330.0]
		for sgn in range(len(signs)):
			lona = signs[sgn]
			tr = self.get(planet1, planet2, time1, chrt, lona, j, 0, 0, Transits.HOUR, Transit.SIGN)
			if tr != None:
				self.transits.append(tr)

		#Antiscia
		for p in range(planets.Planets.PLANETS_NUM-2):
			lona = chrt.antiscia.plantiscia[p].lon
			if chrt.options.ayanamsha != 0 and not (self.flags & astrology.SEFLG_SIDEREAL):
				# Antiscia are stored in the chart's chosen zodiac (sidereal
				# when an ayanamsha is selected). Only a legacy tropical
				# search needs recovery to the tropical frame.
				lona = util.normalize(lona + getattr(chrt, 'ayanamsha_offset', 0.0))
			tr = self.get(planet1, planet2, time1, chrt, lona, j, p, chart.Chart.CONJUNCTIO, Transits.HOUR, Transit.ANTISCION)
			if tr != None:
				self.transits.append(tr)

		#ContraAntiscia
		for p in range(planets.Planets.PLANETS_NUM-2):
			lona = chrt.antiscia.plcontraant[p].lon
			if chrt.options.ayanamsha != 0 and not (self.flags & astrology.SEFLG_SIDEREAL):
				# Antiscia are stored in the chart's chosen zodiac (sidereal
				# when an ayanamsha is selected). Only a legacy tropical
				# search needs recovery to the tropical frame.
				lona = util.normalize(lona + getattr(chrt, 'ayanamsha_offset', 0.0))
			tr = self.get(planet1, planet2, time1, chrt, lona, j, p, chart.Chart.CONJUNCTIO, Transits.HOUR, Transit.ANTISCION)
			if tr != None:
				self.transits.append(tr)

		#LoF (none for an untimed radix)
		if self._radix_lof:
			lona = chrt.fortune.fortune[fortune.Fortune.LON]
			tr = self.get(planet1, planet2, time1, chrt, lona, j, 0, 0, Transits.HOUR, Transit.LOF)
			if tr != None:
				self.transits.append(tr)

	def cycle(self, time1, chrt, time2):
		# Radix targets the untimed rule allows (untimed_chart): resolved once
		# per scan step, never per aspect.
		self._radix_angles = tuple(
			h for h, family in ((0, 'asc'), (1, 'mc'))
			if untimed_chart.point_unsupported_reason(chrt, family) is None
		)
		self._radix_lof = untimed_chart.point_unsupported_reason(chrt, 'fortune') is None
		for j in range (planets.Planets.PLANETS_NUM-2):
			#skip Moon
			if j == astrology.SE_MOON:
				continue

			planet1 = self._planet(time1.jd, j, self.flags)
			planet2 = self._planet(time2.jd, j, self.flags)

			self._cycle_one_transiting_planet(j, planet1, planet2, time1, chrt, time2)

		# Every computed dynamic body against all radix points.
		for j, _body in chart_bodies.iter_dynamic_bodies(chrt):
			planet1 = self._planet(time1.jd, j, self.flags)
			planet2 = self._planet(time2.jd, j, self.flags)
			self._cycle_one_transiting_planet(j, planet1, planet2, time1, chrt, time2)


	def cycleplanet(self, time1, chrt, time2, planet, pos):
		# When self.flags has SEFLG_SIDEREAL, the search ephemeris runs
		# in the chart's chosen (sidereal) zodiac. The target longitude
		# must be in the same frame as the search.
		planet1 = self._planet(time1.jd, planet, self.flags)
		planet2 = self._planet(time2.jd, planet, self.flags)
		if self._scan_cache is not None:
			self._scan_cache.remember_day(time1, time2, chrt.place, planet, self.flags, planet1, planet2)

		if pos is None:
			natal_state = self._natal_planet_state(chrt, planet)
			if natal_state is None:
				raise ValueError(mtexts.txts['TimedAsteroidEphemerisUnavailable'].format(
					body=astrology.swe_get_planet_name(planet)))
			lon = natal_state[0]
		else:
			# Natal and explicit targets are already in the selected zodiac.
			lon = util.normalize(pos)
		tr = self.get(planet1, planet2, time1, chrt, lon, planet, planet, chart.Chart.CONJUNCTIO, Transits.HOUR, Transit.PLANET)
		if tr != None:
			self.transits.append(tr)

	@staticmethod
	def _natal_planet_state(chrt, body_id):
		body = common.get_chart_planet(chrt, body_id)
		if body is not None:
			return body.data[planets.Planet.LONG], body.data[planets.Planet.SPLON]
		body = asteroids.chart_asteroid(chrt, body_id)
		if body is not None and getattr(body, 'available', True):
			# Asteroid.data stores equatorial coordinates at indices 2/3;
			# its longitude speed lives in the dedicated speed attribute.
			return body.data[0], body.speed
		return None

	def get(self, planet1, planet2, time1, chrt, lon, j, k, a, unit, typ):
		if self.check(planet1.data[planets.Planet.LONG], planet2.data[planets.Planet.LONG], lon):
			fr = 0
			to = 60
			if unit == Transits.HOUR:
				fr = 0
				to = 24

			for val in range(fr, to):
				time = None
				if unit == Transits.HOUR:
					time1 = self._time(time1.year, time1.month, time1.day, val, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
					time2 = None
					if val+1 < to:
						time2 = self._time(time1.year, time1.month, time1.day, val+1, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
					else:
						y, m, d = util.incrDay(time1.year, time1.month, time1.day)
						time2 = self._time(y, m, d, 0, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
				elif unit == Transits.MINUTE:
					time1 = self._time(time1.year, time1.month, time1.day, time1.hour, val, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
					time2 = None
					if val+1 < to:
						time2 = self._time(time1.year, time1.month, time1.day, time1.hour, val+1, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
					else:
						if time1.hour+1 < 24:
							time2 = self._time(time1.year, time1.month, time1.day, time1.hour+1, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
						else:
							y, m, d = util.incrDay(time1.year, time1.month, time1.day)
							time2 = self._time(y, m, d, 0, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
				elif unit == Transits.SECOND:
					time1 = self._time(time1.year, time1.month, time1.day, time1.hour, time1.minute, val, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
					time2 = None
					if val+1 < to:
						time2 = self._time(time1.year, time1.month, time1.day, time1.hour, time1.minute, val+1, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
					else:
						if time1.minute+1 < 60:
							time2 = self._time(time1.year, time1.month, time1.day, time1.hour, time1.minute+1, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
						else:
							if time1.hour+1 < 24:
								time2 = self._time(time1.year, time1.month, time1.day, time1.hour+1, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
							else:
								y, m, d = util.incrDay(time1.year, time1.month, time1.day)
								time2 = self._time(y, m, d, 0, 0, 0, False, chrt.time.cal, chart.Time.GREENWICH, True, 0, 0, False, chrt.place, False)
				else:
#					print 'unit > SECOND'
					return None	

				planet1 = self._planet(time1.jd, j, self.flags)
				planet2 = self._planet(time2.jd, j, self.flags)
	
				if self.check(planet1.data[planets.Planet.LONG], planet2.data[planets.Planet.LONG], lon):
					un = Transits.OVER
					if unit == Transits.HOUR:
						un = Transits.MINUTE
					if unit == Transits.MINUTE:
						un = Transits.SECOND
				
					if un != Transits.OVER:
						return self.get(planet1, planet2, time1, chrt, lon, j, k, a, un, typ)
					else:
						tr = Transit()
						tr.plt = j
						tr.objtype = typ
						if typ == Transit.SIGN:
							# 경계 부동소수 오차 보정
							eps = 1e-6

							# 이 시각( time1 )의 황경 속도 부호로 순/역행 판정
							retr = planet1.data[planets.Planet.SPLON] < 0.0

							if retr:
								# 역행: 경계 바로 아래(-eps)가 ‘입궁하는’ 사인
								idx = int(util.normalize(lon - eps) / chart.Chart.SIGN_DEG)
								# 표기 규칙: 왼쪽 = 그 다음 사인(=지금 막 떠나온 궁), 오른쪽 = 입궁하는 궁
								left_idx  = (idx + 1) % 12
								right_idx = idx
							else:
								# 순행: 경계 바로 위(+eps)가 ‘입궁하는’ 사인
								idx = int(util.normalize(lon + eps) / chart.Chart.SIGN_DEG)
								# (참고) 순행 표기는 보통 왼쪽=이전, 오른쪽=입궁 → 기존과 동일
								left_idx  = (idx + 11) % 12
								right_idx = idx

							# 기존 호환용: obj엔 ‘입궁하는’ 사인 인덱스를 계속 넣어둔다
							tr.obj = idx

							# 새로 추가한 좌/우 표기용 인덱스 저장
							tr.sign_left = left_idx
							tr.sign_right = right_idx
						else:
							tr.obj = k

						if planet1.data[planets.Planet.SPLON] < 0.0:
							tr.pltretr = Transit.RETR
						elif planet1.data[planets.Planet.SPLON] == 0.0:
							tr.pltretr = Transit.STAT
						if typ == Transit.PLANET:
							natal_state = self._natal_planet_state(chrt, k)
							if natal_state is not None:
								if natal_state[1] < 0.0:
									tr.objretr = Transit.RETR
								elif natal_state[1] == 0.0:
									tr.objretr = Transit.STAT

						if typ != Transit.SIGN:
							tr.aspect = a
						if not getattr(chrt, '_suppress_house_positions', False):
							tr.house = chrt.houses.getHousePos(planet1.data[planets.Planet.LONG], chrt.options)
						tr.day = time1.day
						tr.time = time1.time

						return tr
				
		return None



	def check(self, lon1, lon2, lon):
		# Normalize to [0,360)
		lon1 = util.normalize(lon1); lon2 = util.normalize(lon2); lon = util.normalize(lon)
		# Signed smallest arc from lon1->lon2 in (-180, 180]
		delta = (lon2 - lon1 + 540.0) % 360.0 - 180.0
		if delta == 0.0:
			return False
		# Signed offset from lon1->target
		offs = (lon - lon1 + 540.0) % 360.0 - 180.0
		if offs == 0.0:
			return True
		# Prograde vs Retrograde window test
		if delta > 0.0:
			return 0.0 < offs <= delta
		return 0.0 > offs >= delta
	
	
	def printTransits(self, ls):
		planets = ('Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto')
		asps = ['conjunctio', 'semisextil', 'semiquadrat', 'sextil', 'quintile', 'quadrat', 'trigon', 'sesquiquadrat', 'biquintile', 'qinqunx', 'oppositio']
		signs = ['Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo', 'Libra', 'Scorpio', 'Sagittarius', 'Capricornus', 'Aquarius', 'Pisces']
		ascmc = ['Asc', 'MC']
	
		for tr in ls:
			d, m, s = util.decToDeg(tr.time)
			if tr.objtype == Transit.PLANET:
				print ('day %d: %s %s %s house:%d %d:%02d:%02d' % (tr.day, planets[tr.plt], asps[tr.aspect], planets[tr.obj], tr.house+1, d, m, s))
			elif tr.objtype == Transit.ASCMC:
				print ('day %d: %s %s %s house:%d %d:%02d:%02d' % (tr.day, planets[tr.plt], asps[tr.aspect], ascmc[tr.obj], tr.house+1, d, m, s))
			else:
				print ('day %d: %s %s house:%d %d:%02d:%02d' % (tr.day, planets[tr.plt], signs[tr.obj], tr.house+1, d, m, s))
	
	
	
	
	
	
