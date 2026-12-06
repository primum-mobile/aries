# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

# -*- coding: utf-8 -*-
from __future__ import division
import math, datetime
import astrology
import math
import astrology, chart
import localcities
from engine import moment
import mtexts
def jd_to_local_YMD_HM(ch, jd_ut):
    local_jd = jd_ut + _local_offset_days(ch, jd_ut)
    y, m, d, hh, mm, ss = moment.jd_to_civil_tuple(local_jd, calendar=ch.time.cal)
    return f"{y:04d}-{m:02d}-{d:02d} {hh:02d}.{mm:02d}.{ss:02d}"

# --- exact-output caches (py2 fallback 포함) ---包含
try:
    from functools import lru_cache
except Exception:
    def lru_cache(maxsize=None):
        def deco(fn):
            cache = {}
            def wrapped(*args):
                if args in cache:
                    return cache[args]
                out = fn(*args)
                if maxsize and len(cache) >= maxsize:
                    cache.clear()   # 단순 캐시 리셋(정확도 불변)
                cache[args] = out
                return out
            return wrapped
        return deco
# --- float helper (Py2 safe) ---
def _f(x, default=None):
    try:
        return float(x)
    except Exception:
        return float(0.0 if default is None else default)

class FixstarVisibilityBody(object):
    """A fixed star as the body of the Astronomical visibility predicate.

    The predicate takes a planet number or this object. A star carries its
    Swiss catalogue code and its catalogue visual magnitude. It is hashable,
    so the coordinate caches key on it like on a planet number.
    """

    __slots__ = ('code', 'magnitude')

    def __init__(self, code, magnitude):
        self.code = str(code)
        self.magnitude = float(magnitude)

    def __eq__(self, other):
        return isinstance(other, FixstarVisibilityBody) and (self.code, self.magnitude) == (other.code, other.magnitude)

    def __hash__(self):
        return hash(('fixstar', self.code, self.magnitude))

    def __repr__(self):
        return 'FixstarVisibilityBody(%r, %r)' % (self.code, self.magnitude)


# --- coordinate caches (둘 다 필요) --- 两者都需要
@lru_cache(maxsize=262144)
def equ_coords(jd_ut, ipl):
    if isinstance(ipl, FixstarVisibilityBody):
        # A fixed star in the Astronomical predicate: its position of date
        # from the Swiss star catalogue (precession and proper motion).
        equ = _fixstar_equatorial(jd_ut, ipl.code)
        if equ is None:
            raise ValueError('fixed star %r not found' % (ipl.code,))
        return (equ[0], equ[1], 0.0)
    _, eq, _ = swe_calc_ut_ex(jd_ut, ipl, astrology.SEFLG_SWIEPH + astrology.SEFLG_EQUATORIAL)
    return (eq[0], eq[1], eq[2])  # RA, Dec, Dist

@lru_cache(maxsize=262144)
def ecl_coords(jd_ut, ipl):
    _, ec, _ = swe_calc_ut_ex(jd_ut, ipl, astrology.SEFLG_SWIEPH)
    return (ec[0], ec[1], ec[2])  # λ, β, Dist

# --- alt/az cache (위치·천체·시각 기준) --- 位置、天体、视觉标准
@lru_cache(maxsize=262144)
def altaz_cached(jd_ut, ipl, lon, lat, alt_m):
    a = _alt_eff_geom(alt_m)
    astrology.swe_set_topo(lon, lat, a)
    ra, dec, _ = equ_coords(jd_ut, ipl)
    p_hpa, t_c = _refr_params(REFRACTION_MODE, alt_m)
    xaz = astrology.swe_azalt(float(jd_ut), astrology.SE_EQU2HOR,
                                float(lon), float(lat), float(a),
                                float(p_hpa), float(t_c),
                                float(ra), float(dec), 1.0)
    az, alt = xaz[0], xaz[1]
    return (float(alt), float(az))

_SUN_EVENT_CACHE = {}
@lru_cache(maxsize=262144)
def _calc_ut_cache(jd_ut, ipl, flags):
    rflag, xx, serr = astrology.swe_calc_ut_ex(jd_ut, ipl, flags)
    # 리스트는 캐시에 넣기 불편하니 튜플로 저장
    #列表不方便放入缓存，所以保存为tuple
    return (rflag, (xx[0], xx[1], xx[2]), serr)

def calc_ut(jd_ut, ipl, flags):
    rflag, txx, serr = _calc_ut_cache(jd_ut, ipl, flags)
    # 호출부와 동일한 list 타입으로 돌려준다 (완전 동작 동일)
    #返回与呼叫簿相同的list类型（完全动作相同）
    return rflag, [txx[0], txx[1], txx[2]], serr

@lru_cache(maxsize=131072)
def _pheno_ut_cache(jd_ut, ipl, flags):
    rflag, attr, serr = astrology.swe_pheno_ut(jd_ut, ipl, flags)
    return (rflag, tuple(attr), serr)

def pheno_ut(jd_ut, ipl, flags):
    rflag, tattr, serr = _pheno_ut_cache(jd_ut, ipl, flags)
    return rflag, list(tattr), serr

# HG 위상함수 기반 근태양 보정 (연속, 하드컷 없음)
#HG基于相位函数的近太阳校正（连续，无硬切削）
def aureole_penalty_mag(D_deg, eps_deg, g=0.80, A0=1.5, D0=2.0):

    # 수치 안전 및 각도 준비
    #数值安全和角度准备
    eps = min(max(float(eps_deg), AUREOLE_EPS_MIN), AUREOLE_EPS_MAX)
    mu  = math.cos(math.radians(eps))

    # HG phase function (정규화: 90°에서 1이 되도록) 规范化：从90°到1
    P   = (1.0 - g*g) / pow(1.0 + g*g - 2.0*g*mu, 1.5)
    P90 = (1.0 - g*g) / pow(1.0 + g*g, 1.5)
    R   = P / P90              # eps→작을수록 R>1 (근태양 밝아짐)

    # 태양이 낮게 잠길수록(큰 D) 오레올 급감: w(D)=exp(-D/D0)
    D = max(0.0, float(D_deg)) # 태양 위에 있으면 D=0으로 간주(=최대 오레올)
    w = math.exp(-D / D0)

    # 밝기 증가 비율을 등급 페널티로 변환 (Koomen '평균' 대비 방향성 부스트)
    # R=1이면 0mag, R≫1이면 양의 페널티가 커짐
    return 2.5 * math.log10(1.0 + A0 * w * max(0.0, R - 1.0))
if not hasattr(math, 'isfinite'):
    def _isfinite(x):
        return (not math.isinf(x)) and (not math.isnan(x))
    math.isfinite = _isfinite
# ---- Altitude bias policy ---- 'kv_only' or 'full'
ALTITUDE_BIAS = 'full'
PHASIS_MODE_ASTRONOMICAL = 0
PHASIS_MODE_HELLENISTIC = 1
PHASIS_MODE_SIMPLE_SWEP = 2
PHASIS_MODE_ARCUS_VISIONIS = 3
PHASIS_CLASSICAL_ELONGATION_DEG = 15.0
HELIACAL_METHOD_ASTRONOMICAL = 'aries_observational'
# Compatibility alias for callers that imported the former, misleading name.
HELIACAL_METHOD_ASTRONOMICAL_SWISS = HELIACAL_METHOD_ASTRONOMICAL
HELIACAL_METHOD_HELLENISTIC = 'hellenistic_15_deg'
HELIACAL_METHOD_SWISS = 'swiss_ephemeris'
HELIACAL_METHOD_ARCUS_VISIONIS = 'arcus_visionis'
# === Local day helpers (use chart's timezone/LMT/LAT/DST) ===
def _local_offset_days(ch, jd_ut):
    """Return the offset in days from UT to the chart's local clock."""
    t = ch.time
    return _local_offset_days_from_params(
        jd_ut, ch.place.lon, t.zt, getattr(t, 'zh', 0.0), getattr(t, 'zm', 0.0),
        getattr(t, 'plus', False), getattr(t, 'daylightsaving', False),
    )

def _local_date_tuple(ch, jd_ut):
    """
    Return (y, m, d, calflag) of the chart's local civil date at jd_ut.
    """
    calflag = astrology.SE_GREG_CAL if ch.time.cal == chart.Time.GREGORIAN else astrology.SE_JUL_CAL
    off = _local_offset_days(ch, jd_ut)
    y, m, d, _ = astrology.swe_revjul(jd_ut + off, calflag)
    return (int(y), int(m), int(d), calflag)

def _ymd_plus_days_local(y, m, d, delta_days, calflag):
    """(y,m,d) 로컬 민일에 ±delta_days를 달력 일수로 더해 (Y,M,D) 반환."""
    try:
        y = int(y); m = int(m); d = int(d); dd = int(delta_days)
    except Exception:
        return (y, m, d)
    jd_local_noon = astrology.swe_julday(y, m, d, 12.0, calflag)
    Y, M, D, _ = astrology.swe_revjul(jd_local_noon + dd, calflag)
    return (int(Y), int(M), int(D))

def _jd_ut_from_local_noon(ch, y, m, d, calflag, iters=3):
    """
    (y,m,d) 로컬 민일의 '정오(12:00 Local)'에 해당하는 UT JD를 구한다.
    LAT(방정시) 케이스를 위해 offset 고정점을 2~3회 반복.
    """
    jd_local_noon = astrology.swe_julday(int(y), int(m), int(d), 12.0, calflag)
    # 초기 추정: timezone/LMT 오프셋만 고려
    jd_ut = jd_local_noon - _local_offset_days(ch, jd_local_noon)
    for _ in range(int(max(1, iters))):
        jd_ut = jd_local_noon - _local_offset_days(ch, jd_ut)
    return float(jd_ut)

def _local_offset_days_from_params(jd_ut, longitude, zt, zh, zm, plus, daylightsaving):
    off_days = 0.0
    if zt == chart.Time.ZONE:
        ztime_h = float(zh or 0.0) + float(zm or 0.0) / 60.0
        off_days += (ztime_h if plus else -ztime_h) / 24.0
    elif zt in (chart.Time.LOCALMEAN, chart.Time.LOCALAPPARENT):
        off_days = chart.Time.solar_clock_offset_days(jd_ut, longitude, zt)
    if daylightsaving:
        off_days += 1.0 / 24.0
    return float(off_days)

def _local_date_tuple_from_params(jd_ut, calflag, longitude, zt, zh, zm, plus, daylightsaving):
    off = _local_offset_days_from_params(jd_ut, longitude, zt, zh, zm, plus, daylightsaving)
    y, m, d, _ = astrology.swe_revjul(jd_ut + off, calflag)
    return (int(y), int(m), int(d), int(calflag))


SWEP_HELIOCAL_SEARCH_LEAD_DAYS = 45.0
SWEP_HELIOCAL_HUMIDITY_PCT = 50.0
SWEP_HELIOCAL_PERFECT_SNELLEN = 2.0
HELIACAL_SEARCH_ROOT_TOLERANCE_DAYS = 1.0 / 86400.0

def _distance2_deg(lon1, lat1, lon2, lat2):
    dx = float(lon1) - float(lon2)
    dy = float(lat1) - float(lat2)
    return dx*dx + dy*dy


def _classify_site(population=None, elevation_m=0, sqm=None, bortle=None):
    if sqm is not None:
        if sqm >= 21.75:
            cls = 'excellent'
        elif sqm >= 21.3:
            cls = 'good'
        elif sqm >= 20.3:
            cls = 'average'
        elif sqm >= 18.5:
            cls = 'hazy'
        else:
            cls = 'urban'
    elif bortle is not None:
        if bortle <= 2:
            cls = 'excellent'
        elif bortle <= 3:
            cls = 'good'
        elif bortle <= 5:
            cls = 'average'
        elif bortle <= 6:
            cls = 'hazy'
        else:
            cls = 'urban'
    else:
        pop = 0 if population is None else int(population)
        if pop > 500000:
            cls = 'urban'
        elif pop > 50000:
            cls = 'hazy'
        elif pop > 5000:
            cls = 'average'
        else:
            cls = 'good'

    aec = {
        'excellent': 0.20,
        'good': 0.25,
        'average': 0.30,
        'hazy': 0.38,
        'urban': 0.45,
    }[cls]

    if cls != 'urban':
        aec -= min(max(float(elevation_m), 0.0), 2500.0) / 2500.0 * 0.04

    aec = max(aec, 0.20)
    return cls, round(aec, 3)


def _swe_heliacal_aec_from_place(place_name, lon_deg, lat_deg, alt_m):
    population = None
    try:
        candidates = localcities.search(place_name or '', 10)
    except Exception:
        candidates = []

    best = None
    best_d2 = None
    for item in candidates:
        try:
            cand_lon = float(item[1])
            cand_lat = float(item[2])
            cand_pop = int(item[7]) if len(item) > 7 and item[7] is not None else 0
        except Exception:
            continue
        d2 = _distance2_deg(lon_deg, lat_deg, cand_lon, cand_lat)
        if best is None or d2 < best_d2:
            best = (cand_pop, cand_lon, cand_lat)
            best_d2 = d2

    if best is not None:
        population = best[0]
    cls, aec = _classify_site(population=population, elevation_m=alt_m)
    return float(aec)


@lru_cache(maxsize=8192)
def _swe_heliacal_atmosphere_cached(place_name, alt_m, lat_deg, lon_deg):
    # Simple explicit Swiss atmosphere: pressure/temperature from altitude,
    # fixed humidity, heuristic AEC from population class with elevation tweak.
    alt_m = float(alt_m)
    total_extinction = _swe_heliacal_aec_from_place(place_name, lon_deg, lat_deg, alt_m)
    return (
        _press_from_altitude_hpa(alt_m),
        _temp_from_altitude_c(alt_m),
        SWEP_HELIOCAL_HUMIDITY_PCT,
        total_extinction,
    )


def _swe_heliacal_atmosphere(place_name, alt_m, lat_deg=0.0, jd_ut=None, lon_deg=0.0):
    return _swe_heliacal_atmosphere_cached(
        str(place_name or ''),
        float(alt_m),
        float(lat_deg),
        float(lon_deg),
    )


def _swe_heliacal_observer():
    # Explicit naked-eye observer: perfect unaided vision, two-eye viewing.
    # This stays inside the pure Swiss path by feeding observer params to SWEP,
    # rather than postprocessing or overriding the returned heliacal event.
    # Age is kept neutral while Snellen/optical params carry the visibility model.
    return (21.0, SWEP_HELIOCAL_PERFECT_SNELLEN, 1.0, 1.0, 0.0, 0.0)


SWEP_HELIOCAL_EVENT_TYPES = {
    'MF': astrology.SE_MORNING_FIRST,
    'ML': astrology.SE_MORNING_LAST,
    'EF': astrology.SE_EVENING_FIRST,
    'EL': astrology.SE_EVENING_LAST,
}


def swe_heliacal_event_codes_for_planet(ipl):
    if is_outer(int(ipl)):
        return ('MF', 'EL')
    if is_inner(int(ipl)):
        return ('MF', 'ML', 'EF', 'EL')
    return ()


def _swe_heliacal_flags():
    helflag = int(astrology.SE_HELFLAG_NO_DETAILS)
    try:
        helflag |= int(astrology.SE_HELFLAG_OPTICAL_PARAMS)
    except Exception:
        pass
    return helflag


def phasis_mode_label(mode):
    mode = _normalize_phasis_mode(mode)
    if mode == PHASIS_MODE_HELLENISTIC:
        return mtexts.txts.get('Hellenistic', 'Hellenistic')
    if mode == PHASIS_MODE_SIMPLE_SWEP:
        return mtexts.txts.get('Swiss Ephemeris', 'Swiss Ephemeris')
    if mode == PHASIS_MODE_ARCUS_VISIONIS:
        return mtexts.txts.get('Arcus visionis', 'Arcus visionis')
    return mtexts.txts.get('Astronomical', 'Astronomical')


def symbolic_heliacal_elongation_deg(ipl):
    """Return the symbolic heliacal elongation (SYMBOLIC_HELIACAL_EPS) for a planet.

    These are ecliptic elongations, not arcus visionis values. The Arcus
    visionis mode reads SCHOCH_1928_PLANETARY_ARCUS_VISIONIS_DEG instead.
    """
    threshold = SYMBOLIC_HELIACAL_EPS.get(int(ipl))
    return float(threshold) if threshold is not None else None


def _heliacal_method_payload(method, label, *, mode=None, threshold_deg=None):
    payload = {
        'heliacal_method': str(method),
        'heliacal_method_label': mtexts.txts.get(str(label), str(label)),
    }
    if mode is not None:
        payload['phasis_mode'] = int(_normalize_phasis_mode(mode))
        payload['phasis_mode_label'] = phasis_mode_label(mode)
    if threshold_deg is not None:
        payload['heliacal_threshold_deg'] = float(threshold_deg)
    return payload


def _with_heliacal_method(event, method, label, *, mode=None, threshold_deg=None):
    out = dict(event)
    out.update(_heliacal_method_payload(method, label, mode=mode, threshold_deg=threshold_deg))
    return out


# Horizon test for the events the Swiss Ephemeris range finders return.
#
# A morning event (MF, ML) claims that the body stands above the horizon
# before sunrise. An evening event (EF, EL) claims that it stands above the
# horizon after sunset. The test checks that claim at the event instant at
# the observer. The body's true topocentric altitude must be at least
# SWEP_HELIOCAL_BODY_MIN_ALTITUDE_DEG. The Sun's true topocentric altitude
# must be at most SWEP_HELIOCAL_SUN_MAX_ALTITUDE_DEG. For a morning event the
# Sun must stand east of the meridian, which places the instant between its
# lower transit and sunrise. For an evening event it must stand west of the
# meridian, which places the instant between sunset and its lower transit.
#
# Both thresholds sit one degree outside the values Swiss returned in the
# validation runs (see doc/heliacal-unification-plan.md, "Step 6 result").
# The test replaces an earlier filter on the sign of the ecliptic elongation.
# That filter dropped real events of bodies with large ecliptic latitude, such
# as Venus near its inferior conjunction in March 2025, and of stars far from
# the ecliptic.
SWEP_HELIOCAL_BODY_MIN_ALTITUDE_DEG = -1.0
SWEP_HELIOCAL_SUN_MAX_ALTITUDE_DEG = 0.0
_SWEP_MORNING_CODES = ('MF', 'ML')
_SWEP_EVENING_CODES = ('EF', 'EL')


def _true_altaz_from_equatorial(jd_ut, ra_deg, dec_deg, lon, lat, alt_m):
    """Return (azimuth, true altitude) in degrees. Azimuth counts from south through west."""
    xaz = astrology.swe_azalt(
        float(jd_ut), astrology.SE_EQU2HOR,
        float(lon), float(lat), float(alt_m),
        0.0, 0.0,
        float(ra_deg), float(dec_deg), 1.0,
    )
    return float(xaz[0]) % 360.0, float(xaz[1])


def _topocentric_planet_equatorial(jd_ut, ipl, lon, lat, alt_m):
    astrology.swe_set_topo(float(lon), float(lat), float(alt_m))
    ret, equ, _serr = astrology.swe_calc_ut_ex(
        float(jd_ut),
        int(ipl),
        int(astrology.SEFLG_SWIEPH | astrology.SEFLG_EQUATORIAL | astrology.SEFLG_TOPOCTR),
    )
    if astrology.signed_swe_ret(ret) < 0:
        return None
    return float(equ[0]), float(equ[1])


def _fixstar_equatorial(jd_ut, star_code):
    ret, _name, dat, _serr = astrology.swe_fixstar_ut(
        ',' + str(star_code).lstrip(','), float(jd_ut),
        int(astrology.SEFLG_SWIEPH | astrology.SEFLG_EQUATORIAL),
    )
    if astrology.signed_swe_ret(ret) < 0:
        return None
    return float(dat[0]), float(dat[1])


def _swe_heliacal_horizon_ok(code, event_jd, body_equ, lon, lat, alt_m):
    """Return True when the horizon state at event_jd matches the event code."""
    if code in _SWEP_MORNING_CODES:
        morning = True
    elif code in _SWEP_EVENING_CODES:
        morning = False
    else:
        return False
    if body_equ is None:
        return False
    sun_equ = _topocentric_planet_equatorial(event_jd, astrology.SE_SUN, lon, lat, alt_m)
    if sun_equ is None:
        return False
    _body_az, body_alt = _true_altaz_from_equatorial(event_jd, body_equ[0], body_equ[1], lon, lat, alt_m)
    sun_az, sun_alt = _true_altaz_from_equatorial(event_jd, sun_equ[0], sun_equ[1], lon, lat, alt_m)
    if body_alt < SWEP_HELIOCAL_BODY_MIN_ALTITUDE_DEG:
        return False
    if sun_alt > SWEP_HELIOCAL_SUN_MAX_ALTITUDE_DEG:
        return False
    sun_east = 180.0 < sun_az < 360.0
    sun_west = 0.0 < sun_az < 180.0
    return sun_east if morning else sun_west


def iter_swe_heliacal_events(chrt, ipl, start_jd, end_jd, codes=None):
    """Yield exact Swiss Ephemeris heliacal events for one planet in a JD range."""
    try:
        ipl = int(ipl)
        start_jd = float(start_jd)
        end_jd = float(end_jd)
    except Exception:
        return
    if end_jd < start_jd or ipl not in PLANET_IDS:
        return

    geo_lon = float(getattr(chrt.place, 'lon', 0.0))
    geo_lat = float(getattr(chrt.place, 'lat', 0.0))
    if geo_lat < -60.0 or geo_lat > 60.0:
        return
    alt_m = float(getattr(chrt.place, 'altitude', 0.0))
    place_name = str(getattr(chrt.place, 'place', '') or '')
    try:
        obj_name = astrology.swe_get_planet_name(ipl)
    except Exception:
        return

    if codes is None:
        event_codes = swe_heliacal_event_codes_for_planet(ipl)
    else:
        allowed = set(swe_heliacal_event_codes_for_planet(ipl))
        event_codes = tuple(code for code in codes if code in allowed)
    if not event_codes:
        return

    pressure_hpa, temperature_c, humidity_pct, total_extinction = _swe_heliacal_atmosphere(
        place_name, alt_m, geo_lat, start_jd, geo_lon,
    )
    age_years, snellen_ratio, is_binocular, optic_magnification, optic_diameter_mm, optic_transmission = _swe_heliacal_observer()
    helflag = _swe_heliacal_flags()
    search_floor = start_jd - SWEP_HELIOCAL_SEARCH_LEAD_DAYS
    end_guard = end_jd + 1.0

    for code in event_codes:
        event_type = SWEP_HELIOCAL_EVENT_TYPES.get(code)
        if event_type is None:
            continue
        search_jd = search_floor
        seen = set()
        while search_jd <= end_guard:
            try:
                retflag, dret, serr = astrology.swe_heliacal_ut(
                    float(search_jd),
                    geo_lon, geo_lat, alt_m,
                    pressure_hpa, temperature_c, humidity_pct, total_extinction,
                    age_years, snellen_ratio, is_binocular, optic_magnification, optic_diameter_mm, optic_transmission,
                    obj_name,
                    int(event_type),
                    helflag,
                )
            except Exception:
                break
            try:
                retflag = astrology.signed_swe_ret(retflag)
                if retflag is None or int(retflag) < 0:
                    break
                event_jd = float(dret[0])
                optimum_jd = float(dret[1])
                end_visible_jd = float(dret[2])
            except Exception:
                break
            if not math.isfinite(event_jd):
                break

            rounded = round(event_jd, 7)
            if rounded in seen:
                break
            seen.add(rounded)

            if event_jd > end_jd + 1e-9:
                break
            if event_jd >= start_jd - 1e-9:
                try:
                    horizon_ok = _swe_heliacal_horizon_ok(
                        code, event_jd,
                        _topocentric_planet_equatorial(event_jd, ipl, geo_lon, geo_lat, alt_m),
                        geo_lon, geo_lat, alt_m,
                    )
                except Exception:
                    horizon_ok = False
                if not horizon_ok:
                    search_jd = max(event_jd + 1.0, search_jd + 1.0)
                    continue
                yield {
                    'planet': ipl,
                    'code': code,
                    'event_type': int(event_type),
                    'event_jd': event_jd,
                    'optimum_jd': optimum_jd,
                    'end_jd': end_visible_jd,
                    'duration_minutes': max(0.0, (end_visible_jd - event_jd) * 1440.0),
                    'retflag': int(retflag),
                    'serr': serr,
                    'atmospheric_extinction': total_extinction,
                    'heliacal_method': HELIACAL_METHOD_SWISS,
                    'heliacal_method_label': mtexts.txts.get('Swiss Ephemeris', 'Swiss Ephemeris'),
                }
            search_jd = max(event_jd + 1.0, search_jd + 1.0)


def iter_swe_heliacal_fixstar_events(chrt, star_code, start_jd, end_jd, codes=None):
    """Yield exact Swiss Ephemeris heliacal MF/EL events for one fixed star."""
    try:
        start_jd = float(start_jd)
        end_jd = float(end_jd)
    except Exception:
        return
    if end_jd < start_jd:
        return

    star_code = str(star_code or '').strip().lstrip(',')
    if not star_code:
        return

    geo_lon = float(getattr(chrt.place, 'lon', 0.0))
    geo_lat = float(getattr(chrt.place, 'lat', 0.0))
    if geo_lat < -60.0 or geo_lat > 60.0:
        return
    alt_m = float(getattr(chrt.place, 'altitude', 0.0))
    place_name = str(getattr(chrt.place, 'place', '') or '')
    obj_name = ',' + star_code

    allowed = ('MF', 'EL')
    if codes is None:
        event_codes = allowed
    else:
        event_codes = tuple(code for code in codes if code in allowed)
    if not event_codes:
        return

    pressure_hpa, temperature_c, humidity_pct, total_extinction = _swe_heliacal_atmosphere(
        place_name, alt_m, geo_lat, start_jd, geo_lon,
    )
    age_years, snellen_ratio, is_binocular, optic_magnification, optic_diameter_mm, optic_transmission = _swe_heliacal_observer()
    helflag = _swe_heliacal_flags()
    search_floor = start_jd - SWEP_HELIOCAL_SEARCH_LEAD_DAYS
    end_guard = end_jd + 1.0

    for code in event_codes:
        event_type = SWEP_HELIOCAL_EVENT_TYPES.get(code)
        if event_type is None:
            continue
        search_jd = search_floor
        seen = set()
        while search_jd <= end_guard:
            try:
                retflag, dret, serr = astrology.swe_heliacal_ut(
                    float(search_jd),
                    geo_lon, geo_lat, alt_m,
                    pressure_hpa, temperature_c, humidity_pct, total_extinction,
                    age_years, snellen_ratio, is_binocular, optic_magnification, optic_diameter_mm, optic_transmission,
                    obj_name,
                    int(event_type),
                    helflag,
                )
            except Exception:
                break
            try:
                retflag = astrology.signed_swe_ret(retflag)
                if retflag is None or int(retflag) < 0:
                    break
                event_jd = float(dret[0])
                optimum_jd = float(dret[1])
                end_visible_jd = float(dret[2])
            except Exception:
                break
            if not math.isfinite(event_jd):
                break

            rounded = round(event_jd, 7)
            if rounded in seen:
                break
            seen.add(rounded)

            if event_jd > end_jd + 1e-9:
                break
            if event_jd >= start_jd - 1e-9:
                try:
                    horizon_ok = _swe_heliacal_horizon_ok(
                        code, event_jd,
                        _fixstar_equatorial(event_jd, star_code),
                        geo_lon, geo_lat, alt_m,
                    )
                except Exception:
                    horizon_ok = False
                if not horizon_ok:
                    search_jd = max(event_jd + 1.0, search_jd + 1.0)
                    continue
                yield {
                    'fixstar_code': star_code,
                    'code': code,
                    'event_type': int(event_type),
                    'event_jd': event_jd,
                    'optimum_jd': optimum_jd if optimum_jd > 0.0 else None,
                    'end_jd': end_visible_jd if end_visible_jd > 0.0 else None,
                    'duration_minutes': max(0.0, (end_visible_jd - event_jd) * 1440.0) if end_visible_jd > 0.0 else None,
                    'retflag': int(retflag),
                    'serr': serr,
                    'atmospheric_extinction': total_extinction,
                    'heliacal_method': HELIACAL_METHOD_SWISS,
                    'heliacal_method_label': mtexts.txts.get('Swiss Ephemeris', 'Swiss Ephemeris'),
                }
            search_jd = max(event_jd + 1.0, search_jd + 1.0)


# 사이트 불변 모드: 기하/배경/공기질량 계산엔 alt=0.0만 쓰도록 강제
SITE_INVARIANT = False

def _alt_eff_geom(alt_m):
    # 기하(alt/az, D)와 rise/set 경계 계산용 고도
    return 0.0 if (SITE_INVARIANT or ALTITUDE_BIAS == 'kv_only') else float(alt_m)

def _alt_for_bg(alt_m):
    # 배경밝기(황혼 μV, 잔광 등) 계산용 고도
    return 0.0 if (SITE_INVARIANT or ALTITUDE_BIAS == 'kv_only') else float(alt_m)

def _press_gain_for_afterglow():
    return 0.0 if (SITE_INVARIANT or ALTITUDE_BIAS == 'kv_only') else float(TWILIGHT_PRESS_GAIN)

# ==== Swiss Ephemeris rise/set options ====
SE_USE_REFRACTION = True       # 굴절 보정 사용(기압/온도 반영). 끄려면 False.
SE_USE_DISC_BOTTOM = False     # True면 태양 '하단' 기준, False면 '중심' 기준
SE_ATPRESS = 1013.25           # hPa (SE_USE_REFRACTION=True일 때만 사용)
SE_ATTEMP  = 20.0              # °C
SE_ATHUM   = 0.63               # 상대습도 0..1 (요구하는 래퍼가 있음)
# ==== 굴절 모드 & P/T 추정(ISA troposphere) ================================
# 모드: 'off'|'sea'|'alt'|'custom'
REFRACTION_MODE = 'alt'
REFR_P_HPA_DEFAULT = SE_ATPRESS
REFR_T_C_DEFAULT   = SE_ATTEMP

def _temp_from_altitude_c(h_m):
    # 표준대기: 15°C @ SL, lapse rate 6.5 K/km (대류권); 하한 -56.5°C
    t = 15.0 - 6.5*(float(h_m)/1000.0)
    return t if t >= -56.5 else -56.5

def _press_from_altitude_hpa(h_m):
    # 표준대기 기압(해발 h[m], ~11km까지 유효)
    h = float(h_m)
    return 1013.25 * (1.0 - 2.25577e-5*h)**5.2559 if h >= 0.0 else 1013.25

def _refr_params(mode, alt_m, p_custom=None, t_custom=None):
    m = (mode or 'off').lower()
    if m == 'off':
        return 0.0, 0.0
    if m == 'sea':
        return float(REFR_P_HPA_DEFAULT), float(REFR_T_C_DEFAULT)
    if m == 'alt':
        return _press_from_altitude_hpa(alt_m), _temp_from_altitude_c(alt_m)
    # 'custom'
    p = REFR_P_HPA_DEFAULT if p_custom is None else p_custom
    t = REFR_T_C_DEFAULT   if t_custom is None else t_custom
    return float(p), float(t)
# ========================================================================

# ==== Sea-level (Maryland) twilight μV anchors (V band) ====
# Source: Koomen et al. (1952) Maryland (sea-level) converted to mag/arcsec^2 by Nawar (2020), Table 5.
# Examples cited in paper: D=6° → 13.1 mag/arcsec^2; D=12° → 19.786; D=15° → 20.979.
# We extend to 18° by saturating to sea-level dark sky ~21.36 mag/arcsec^2.
TWILIGHT_MODEL = 'patat_poly'   
# --- Paranal (Patat 2006) parameters ---
PARANAL_ALT_M   = 2635.0   # Paranal 고도[m] (≈2635 m)
# Patat 2006 (V band), ζ(태양 천정거리, deg) 95–105° 유효: b(ζ)=a0+a1(ζ-95)+a2(ζ-95)^2
PATAT_V_A0 = 11.84
PATAT_V_A1 = 1.518
PATAT_V_A2 = -0.057
# ==== Visibility model switch ====
# 'legacy'      : 기존( Koomen+방위가중+근지평 감점 )
# 'mag_aureole' : A안만 적용(기존 + HG 오레올 페널티)
# 'contrast'    : B안만 적용(베일광 기반 대비 임계)
# 'hybrid'      : A안과 B안 둘 다 계산해서 더 보수적인 값을 사용
# 'unified'     : A안과 B안을 합침
# The Astronomical mode uses the unified model, as imported in March 2026.
# It includes the moonlight term. On 2 April 2026 a speed tuning had switched
# it to 'mag_aureole'. On 3 December 2026 the Babylonian benchmark of 30 clean
# cases gave a mean absolute error of 6.43 days (largest 18) for
# 'mag_aureole' and 2.57 days (largest 6) for 'unified'. The planet search
# costs about the same in both models. The airmass model and the 4-minute sampling step
# of April have no material effect on the benchmark and stay.
# tests/test_heliacal_babylonian_benchmark.py guards this choice. The record
# is in doc/heliacal-research-2026-12-03.md, "Babylonian benchmark".
VISIBILITY_MODEL = 'unified'

# ---- A안(HG 오레올) 튜닝값 (aureole_penalty_mag에 전달되는 기본값과 동일) ----
AUREOLE_G   = 0.8   
AUREOLE_A0  = 2.5   
AUREOLE_D0  = 3.0 
AUREOLE_EPS_MIN = 0.0
AUREOLE_EPS_MAX = 90.0 
# 목표물 대비 손실 스케일(ε 커지면 급감) — 행성별 과적합 없이 보편 파라미터
# 0.55 since 3 December 2026. The value 1.5 belonged to a sky that stayed at
# its 5 degree brightness up to sunrise and made up for that sky near the Sun.
AUREOLE_TARGET_K = 0.55   # (수성↓, 금성↑ 조절 레버)
AUREOLE_EPS_C    = 18.0   # 전이 스케일[deg] (ε ≳ 해당값°면 HG 벌점 급감)
AUREOLE_Q        = 1.5    # 급감 가파름
# --- 오레올 이각 대역 가중 ---
AUREOLE_BAND_LO   = 0.0    # 시작
AUREOLE_BAND_HI   = 9.0    # 끝
# 경계 완화 폭(부드럽게 오르내리는 구간 폭)
AUREOLE_BAND_WLO  = 1.0    # 4° 아래에서 서서히 올라오기
AUREOLE_BAND_WHI  = 20.0    # 8° 이후 서서히 줄어들기
AUREOLE_BAND_GAIN = 1.0    # 밴드 가중 전체 스케일
# 오레올 꼬리 동적 축소용(튜닝 노브)
AUREOLE_BAND_WHI_MIN = 4.0   # 깊은 박명에서 꼬리 최소폭(도)
AUREOLE_BAND_D_STAR  = 6.0   # 꼬리 축소 e-폴드 길이(도)  (값↑ = 더 천천히 줄어듦)

def _eps_band_weight(eps,
                     lo=AUREOLE_BAND_LO, hi=AUREOLE_BAND_HI,
                     wlo=AUREOLE_BAND_WLO, whi=AUREOLE_BAND_WHI,
                     gain=AUREOLE_BAND_GAIN):
    """
    0..lo-wlo        : 0
    lo-wlo..lo+wlo   : smoothstep로 0→1
    lo+wlo..hi-whi   : 1 (플래토)
    hi-whi..hi+whi   : smoothstep로 1→0
    hi+whi..∞        : 0
    """
    e = max(0.0, float(eps))
    # 상승 에지
    if e <= (lo - wlo):
        rise = 0.0
    elif e >= (lo + wlo):
        rise = 1.0
    else:
        t = (e - (lo - wlo)) / max(1e-6, 2.0*wlo)
        rise = _smoothstep01(t)  # C¹

    # 하강 에지
    if e <= (hi - whi):
        fall = 1.0
    elif e >= (hi + whi):
        fall = 0.0
    else:
        t = ((hi + whi) - e) / max(1e-6, 2.0*whi)
        fall = _smoothstep01(t)  # C¹

    return gain * rise * fall
def _eps_band_weight_dyn(eps, D,
                         lo=AUREOLE_BAND_LO, hi=AUREOLE_BAND_HI,
                         wlo=AUREOLE_BAND_WLO, whi=AUREOLE_BAND_WHI,
                         gain=AUREOLE_BAND_GAIN,
                         D_star=AUREOLE_BAND_D_STAR,
                         whi_min=AUREOLE_BAND_WHI_MIN):
    """
    박명이 깊어질수록(큰 D) 오레올 '원거리 꼬리(상단 소프트페이드)'를 자동으로 단축.
    얕은 박명에서는 기존 WHI를 거의 유지.
    """
    D = max(0.0, float(D))
    whi_eff = float(whi) * math.exp(- D / max(1e-6, float(D_star)))
    if whi_min is not None:
        whi_eff = max(float(whi_min), whi_eff)
    return _eps_band_weight(eps, lo=lo, hi=hi, wlo=wlo, whi=whi_eff, gain=gain)

def aureole_target_penalty_mag(D_deg, eps_deg,
                               g=None, A0=None, D0=None,
                               k=None, eps_c=None, q=None):
    """
    HG 기반 '표적 대비 손실' 벌점[mag].
    UI 노브(AUREOLE_*)를 실시간 반영하기 위해 디폴트는 None으로 두고
    본문에서 전역 상수를 읽는다.
    """
    if g is None:      g = AUREOLE_G
    if A0 is None:     A0 = AUREOLE_A0
    if D0 is None:     D0 = AUREOLE_D0
    if k is None:      k = AUREOLE_TARGET_K
    if eps_c is None:  eps_c = AUREOLE_EPS_C
    if q is None:      q = AUREOLE_Q

    base = aureole_penalty_mag(D_deg, eps_deg, g=g, A0=A0, D0=D0)
    damp = k * math.exp(- (max(0.0, float(eps_deg)) / max(1e-6, float(eps_c))) ** float(q))
    w_eps = _eps_band_weight_dyn(eps_deg, D_deg)
    return max(0.0, w_eps * base * damp)

# ---- B안(대비 임계: 베일광) 튜닝값 ----
VEIL_K      = 16.0   
VEIL_THETA0 = 1.0  
VEIL_P      = 2.0   
VEIL_D0     = 4.0 # 태양 침강각 감쇠 e-폴드(베일광의 D 의존성)
# ---- μV [mag/arcsec^2] ↔ L [cd/m^2] 변환 (Crumey 2014) ----
def muV_to_luminance_cd_m2(muV):
    # B[cd/m^2] = 10^((12.58 - μV)/2.5)
    return 10.0 ** ((12.58 - float(muV)) / 2.5)

def luminance_cd_m2_to_muV(B):
    # μV = -2.5 log10(B) + 12.58
    B = max(1e-12, float(B))
    return -2.5 * math.log10(B) + 12.58
def nelm_from_muV(muV, F=2.0):
    # m_lim ≈ 0.426·μV − 2.365 − 2.5·log10(F)  (mlim_base 내부식 분리)
    return 0.426 * float(muV) - 2.365 - 2.5 * math.log10(max(1e-6, float(F)))
# --- Moonlight sky brightness (Krisciunas & Schaefer 1991) -------------------
NLAMBERt_TO_CD_M2 = 3.183098861837907e-6  # 1 nL = 3.1831e-6 cd/m^2

def _ang_sep_altaz(alt1_deg, az1_deg, alt2_deg, az2_deg):
    a1 = math.radians(float(alt1_deg)); A1 = math.radians(float(az1_deg))
    a2 = math.radians(float(alt2_deg)); A2 = math.radians(float(az2_deg))
    # 구면코사인법칙 (고도/방위 → 천구상 각거리)
    return math.degrees(math.acos(
        max(-1.0, min(1.0,
            math.sin(a1)*math.sin(a2) +
            math.cos(a1)*math.cos(a2)*math.cos(A1 - A2)
        ))
    ))

def moon_luminance_cd_m2(jd_ut, lon, lat, alt_m, alt_target_deg, az_target_deg, kv=None):
    """
    달빛이 만드는 배경 하늘 밝기 L_moon [cd/m^2] (항상 가산).
    - K&S(1991) 근사식:
        I(α) = 10^(-0.4*(3.84 + 0.026|α| + 4e-9 α^4))
        f(ρ) = 10^(5.36)*(1.06 + cos^2 ρ) + 10^(6.15 - ρ/40)
        B_nL = I * f(ρ) * 10^(-0.4*k*X_moon) * (1 - 10^(-0.4*k*X_sky))
    L_moon = B_nL * (nL→cd/m^2)
    - 입력 alt_target/az_target는 관측 시선(행성 위치).
    - 달이 지평선 아래면 0 처리.
    """
    alt_moon, az_moon = altaz_of_body(jd_ut, astrology.SE_MOON, lon, lat, alt_m)
    if alt_moon <= 0.0:
        return 0.0

    # 위상각 α (deg)
    try:
        rflag, ph, serr = swe_pheno_ut_ex(jd_ut, astrology.SE_MOON, astrology.SEFLG_SWIEPH)
        alpha = abs(float(ph[0]))
    except Exception:
        alpha = 0.0

    # 공기질량과 소광계수
    if kv is None:
        kv = kV_from_altitude(alt_m)
    X_moon = airmass_effective(max(0.0, float(alt_moon)), alt_m)
    X_sky  = airmass_effective(max(0.0, float(alt_target_deg)), alt_m)

    # 달과 시선 사이 각거리 ρ
    rho = _ang_sep_altaz(alt_target_deg, az_target_deg, alt_moon, az_moon)
    rho = max(0.0, min(180.0, float(rho)))
    cr  = math.cos(math.radians(rho))

    # K&S 구성요소
    I_alpha = 10.0 ** (-0.4 * (3.84 + 0.026*alpha + 4.0e-9*(alpha**4)))
    f_rho   = (10.0**5.36) * (1.06 + cr*cr) + (10.0 ** (6.15 - rho/40.0))
    B_nL    = I_alpha * f_rho * (10.0 ** (-0.4*kv*X_moon)) * (1.0 - 10.0 ** (-0.4*kv*X_sky))
    L_cd_m2 = max(0.0, B_nL * NLAMBERt_TO_CD_M2)
    return L_cd_m2
# ---------------------------------------------------------------------------

def veiling_luminance_stiles_holladay(D_deg, eps_deg,
                                      K=None, D0=None, theta0=None):
    """
    Stiles–Holladay 형태의 베일광 L_v (cd/m^2).
    UI 노브(VEIL_*)가 실시간 반영되도록 None → 전역 상수 대입.
    """
    if K is None:       K = VEIL_K
    if D0 is None:      D0 = VEIL_D0   # 아래 1줄짜리 새 상수 추가 권장
    if theta0 is None:  theta0 = VEIL_THETA0

    D   = max(0.0, float(D_deg))
    eps = max(float(eps_deg), float(theta0))
    w = 1.0 if (D0 is None or float(D0) <= 0.0) else math.exp(-D/float(D0))
    return float(K) * w / (eps**VEIL_P)

def mlim_from_contrast(D, dA_deg, eps_deg, alt_m, L_moon_cd_m2=0.0):
    # 1) μV(D): 현재 모델 사용
    mu_site = muV_twilight_site(float(D), alt_m)

    # 2) 베일광 + 달빛 → 실효 배경
    B_site  = muV_to_luminance_cd_m2(mu_site)
    L_v     = veiling_luminance_stiles_holladay(D, eps_deg)  # cd/m^2
    B_eff   = B_site + L_v + max(0.0, float(L_moon_cd_m2))
    mu_eff  = luminance_cd_m2_to_muV(B_eff)

    # 3) 베일광 '추가' 밝기만 감점: dmu_veil = μ_site - μ_eff ≥ 0
    dmu_veil = max(0.0, mu_site - mu_eff)
    base  = 0.5 * (1.0 + math.cos(math.radians(dA_deg)))
    w_az  = base ** AZ_WEIGHT_P
    return mlim_base(D) - C_MU2NELM * dmu_veil * w_az

def mlim_unified(D, dA_deg, eps_deg, alt_m, L_moon_cd_m2=0.0, F=2.0):
    """
    물리 일관 통합식(+달빛 상시 가산):
      1) μ_site(D, alt) 산출 (황혼 기본 밝기)
      2) veiling L_v(D, ε) 추가
      3) L_moon(달빛) 추가  ← (항상)
      4) μ_eff ← B_eff
      5) NELM_bg = μ_eff → NELM 변환
      6) 표적 대비 손실 Δm_a (HG) 차감
    """
    # 1) site 황혼 밝기
    mu_site = muV_twilight_site(float(D), float(alt_m))
    B_site  = muV_to_luminance_cd_m2(mu_site)

    # 2) veiling (방위 가중 포함)
    base = 0.5 * (1.0 + math.cos(math.radians(dA_deg)))  # 0..1
    w_az = base ** AZ_WEIGHT_P
    L_v  = veiling_luminance_stiles_holladay(D, eps_deg) * w_az

    # 3) 달빛 상시 가산
    B_eff = B_site + L_v + max(0.0, float(L_moon_cd_m2))
    mu_eff = luminance_cd_m2_to_muV(B_eff)

    # 4) 배경 기준 NELM
    m_bg = nelm_from_muV(mu_eff, F=F)

    # 5) 표적 대비 손실(HG)
    m_a = aureole_target_penalty_mag(D, eps_deg)

    NELM_FLOOR = -8.0
    m_eff = min(TARGET_NELM_DARK, m_bg - m_a)
    return m_eff

MU_DARK_SEA = 21.36            # sea-level dark-sky μV (Paranal ~21.7 → sea-level ≈21.36, Δ~0.34)
C_MU2NELM   = 0.426            # μV 차이를 맨눈 한계 감점(mag)으로 환산하는 계수(Crumey)

# Maryland (sea-level) μV(D) anchors at 1° steps (D in degrees of solar depression, 6..18)
TWILIGHT_ANCHORS_MD_V = [
    (6.0, 13.100), (7.0, 14.612), (8.0, 15.966), (9.0, 17.160),
    (10.0, 18.194), (11.0, 19.070), (12.0, 19.786), (13.0, 20.343),
    (14.0, 20.741), (15.0, 20.979), (16.0, 21.058), (17.0, 21.209),
    (18.0, 21.360)
]
def muV_patat_paranal(D):
    """
    Paranal(≈743 hPa)에서의 황혼 표면밝기 μV(D) [mag/arcsec^2]
    - Patat 2006 V-band 다항식: ζ=95..105°(D=5..15°) 유효
    - D>15°: Paranal 암야로 포화(부드럽게 clamp)
    - D<5°: 본 코드에서는 afterglow 자체가 D<6°에서 0 처리이므로 실사용 경로 아님
    """
    z = 90.0 + float(D)                # solar zenith angle ζ
    x = (max(95.0, min(105.0, z)) - 95.0)
    mu = PATAT_V_A0 + PATAT_V_A1*x + PATAT_V_A2*(x*x)

    # 상한 포화: D≥15°(ζ≥105°)에선 Paranal 암야보다 어두워지지 않게 clamp
    mu_dark_paranal = MU_DARK_SEA + delta_mu_press_vs_sea(PARANAL_ALT_M)
    if z >= 105.0:
        mu = min(mu, mu_dark_paranal)
    return float(mu)

def muV_patat_site(D, alt_m):
    mu_par   = muV_patat_paranal(D)
    alt_b    = _alt_for_bg(alt_m)
    p_site   = pressure_from_altitude_hpa(alt_b)
    p_par    = pressure_from_altitude_hpa(PARANAL_ALT_M)
    dmu_press = -2.5 * math.log10(max(1e-9, p_site / p_par))
    return mu_par + (0.0 if ALTITUDE_BIAS == 'kv_only' else dmu_press)

def muV_twilight_site(D, alt_m):
    alt_b = _alt_for_bg(alt_m)
    if TWILIGHT_MODEL == 'patat_poly':
        return muV_patat_site_ext(D, alt_b)
    return muV_md_site(D, alt_b)

def _interp1d_anchor(anchors, x):
    """Piecewise-linear interpolation on list[(x, y)], clamped to ends."""
    if not anchors:
        return None
    if x <= anchors[0][0]:
        return anchors[0][1]
    if x >= anchors[-1][0]:
        return anchors[-1][1]
    for i in range(len(anchors) - 1):
        x1, y1 = anchors[i]
        x2, y2 = anchors[i+1]
        if x1 <= x <= x2:
            t = (x - x1) / float(x2 - x1)
            return y1 + t * (y2 - y1)
    return anchors[-1][1]

def muV_md_sea(D):
    """Maryland sea-level μV(D) from anchors (mag/arcsec^2)."""
    return _interp1d_anchor(TWILIGHT_ANCHORS_MD_V, float(D))

def muV_md_site(D, alt_m):
    mu_sea = muV_md_sea(D)
    if ALTITUDE_BIAS == 'kv_only':
        dmu = 0.0
    else:
        dmu = delta_mu_press_vs_sea(alt_m)
    return mu_sea + dmu

INNER_PLANETS  = set([astrology.SE_MERCURY, astrology.SE_VENUS])
OUTER_PLANETS  = set([astrology.SE_MARS, astrology.SE_JUPITER, astrology.SE_SATURN])

# ==== Sea-level baseline & pressure (altitude) scaling for twilight ====
SEA_LEVEL_HPA    = 1013.25  # 해수면 표준기압
TWILIGHT_D_MIN   = 0.0      # 잔광 모델이 작동하는 D 범위
TWILIGHT_D_MAX   = 30.0
TWILIGHT_C       = 0.55     # 잔광 감점 스케일(안정적 디폴트)
AZ_WEIGHT_P      = 2.00     # 방위 가중 지수: w=(0.5*(1+cos dA))^p
TWILIGHT_PRESS_GAIN = 1.0   # 압력(고도) 보정이 잔광 감점에 주는 1:1 감쇠

def pressure_from_altitude_hpa(alt_m, p0=SEA_LEVEL_HPA):
    # 저층 대기 근사: p = p0 * (1 - 2.25577e-5*h)^5.25588
    h = float(max(0.0, alt_m))
    return p0 * (1.0 - 2.25577e-5*h)**5.25588

def delta_mu_press_vs_sea(alt_m):
    """
    해수면 대비 '딥 트와일라이트' 하늘밝기 차이(양수면 더 어둡다, mag/arcsec^2).
    Δμ = -2.5 log10(p_site / p_sea)
    """
    p_site = pressure_from_altitude_hpa(alt_m)
    return -2.5 * math.log10(max(1e-9, p_site / SEA_LEVEL_HPA))

def is_inner(ipl):
    return ipl in INNER_PLANETS

def is_outer(ipl):
    return ipl in OUTER_PLANETS

# --- Twilight time windows (hours from sunset/sunrise) ---
EVENING_WINDOW_HR = 6.0   # 일몰 후 스캔시간
MORNING_WINDOW_HR = 6.0   # 일출 전 스캔시간

# --- Near-horizon gating for heliacal phenomena ---
D_NEAR_MIN = 0.0   # 태양 침강각 하한
D_NEAR_MAX = 30.0   # 태양 침강각 상한
H_NEAR_MIN = 0.0    # 지평선 '위'만 잡고 싶으면 0.0
H_NEAR_MAX = 10.0    # 지평선 위 10도까지

PLANET_IDS = [
    astrology.SE_SATURN,
    astrology.SE_JUPITER,
    astrology.SE_MARS,
    astrology.SE_VENUS,
    astrology.SE_MERCURY,
]

PLANET_NAMES = {
    astrology.SE_SATURN: u"Saturn",
    astrology.SE_JUPITER: u"Jupiter",
    astrology.SE_MARS:   u"Mars",
    astrology.SE_VENUS:  u"Venus",
    astrology.SE_MERCURY:u"Mercury",
}

# Symbolic fallback thresholds for heliacal transition detection.
# Used only when the stricter physical-visibility gate finds no event in-window.
SYMBOLIC_HELIACAL_EPS = {
    astrology.SE_MERCURY: 10.0,
    astrology.SE_VENUS:   8.0,
    astrology.SE_MARS:   12.0,
    astrology.SE_JUPITER: 11.0,
    astrology.SE_SATURN: 10.0,
}

# Approx reference magnitudes for m = Href + 5*log10(r*Δ) + phase
HREF = {
    astrology.SE_MERCURY: -0.60,
    astrology.SE_VENUS:   -4.40,
    astrology.SE_MARS:    -1.52,
    astrology.SE_JUPITER: -9.40,
    astrology.SE_SATURN:  -8.88,
}

# --- Atmospheric extinction (V-band), altitude-only model ---
KV0_SEA = 0.30      # sea-level reference (mag per airmass)
H0_M    = 8000     # scale height in meters
KV_USED = 0.30
def kV_from_altitude(H_m, kv0_sea=KV0_SEA, h0_m=H0_M,
                     clamp_min=None, clamp_max=None):
    """
    Altitude-only model: kV(H) = KV0_SEA * exp(-H / H0_M)
    clamp_*: optional safety bounds (set to None to disable)
    """
    import math
    kv = float(kv0_sea) * math.exp(-float(H_m) / float(h0_m))
    if clamp_min is not None:
        kv = max(clamp_min, kv)
    if clamp_max is not None:
        kv = min(clamp_max, kv)
    return kv
# ==== AIRMASS backends (near-horizon ready) ====
# 사용 옵션: 'kivalov' | 'pickering' | 'kasten-young' | 'hybrid'
# 'hybrid' since 2 April 2026. The March value 'kivalov' gave 2.67 days on the
# Babylonian benchmark against 2.57 for 'hybrid' (see VISIBILITY_MODEL).
AIRMASS_MODEL = 'hybrid'          # Stellarium-like default: detailed only near horizon
AIRMASS_HYBRID_SWITCH_DEG = 3.0   # h <= 3° 에서는 Kivalov로 전환
AIRMASS_H_M     = 7640.0          # 단층 지수 대기 스케일 높이 [m]
AIRMASS_N0M1    = 2.9e-4          # (n0-1) at sea-level (가시광 근사)
AIRMASS_DR_M    = 200.0           # 적분 셸 두께 [m]
AIRMASS_CLAMP_MAX = None          # 안전상 X 상한(원하면 None 또는 더 크게)

def airmass_pickering2002(alt_deg):
    """Pickering (2002) 근사식: 수평선 근처에서 K-Y보다 안정적인 닫힌형."""
    h = max(0.0, float(alt_deg))
    # X = 1 / sin(h + 244/(165 + 47 h^1.1))
    return 1.0 / math.sin(math.radians(h + 244.0 / (165.0 + 47.0 * (h**1.1 + 1e-16))))

def _kivalov_raytrace_core(alt_deg, elev_m, R_earth_m=6371000.0,
                           H_m=AIRMASS_H_M, n0_minus1=AIRMASS_N0M1,
                           h_top_m=120000.0, dr_m=AIRMASS_DR_M):
    """
    Kivalov 스타일 레이-트레이싱: 구면 대기에서 스넬 불변량으로 광로 적분.
    반환: 상대 공기질량 X (sea-level ρ0 기준)
    """
    hdeg = float(alt_deg)
    if hdeg <= -1.0:
        return 0.0
    z = math.radians(90.0 - hdeg)           # apparent zenith angle
    r0 = R_earth_m + float(elev_m)

    def rho_ratio(h_m):
        return math.exp(-h_m / float(H_m))
    def n_of_r(r_m):
        h = r_m - R_earth_m
        return 1.0 + n0_minus1 * rho_ratio(h)

    n0_local = n_of_r(r0)               # 관측고도에서의 굴절률로 시드
    I = n0_local * r0 * math.sin(z)

    X = 0.0
    r = r0
    while r < (R_earth_m + h_top_m):
        n = n_of_r(r)
        s_sin = I / (n * r)
        if s_sin >= 1.0:
            s_sin = 0.999999999
        elif s_sin <= -1.0:
            s_sin = -0.999999999
        theta = math.asin(s_sin)
        cos_t = math.cos(theta)
        if cos_t <= 1e-12:
            break
        ds = dr_m / cos_t
        rr = rho_ratio(r - R_earth_m)
        X += rr * ds
        r += dr_m
        if rr < 1e-6 and r > r0 + 10000.0:
            break

    col_vert = float(H_m) * math.exp(-float(elev_m) / float(H_m))  # 관측 고도의 수직 기둥
    X /= max(1e-9, col_vert) 
    if AIRMASS_CLAMP_MAX is not None:
        X = min(X, float(AIRMASS_CLAMP_MAX))
    return max(0.0, X)

# 캐싱: alt(0.01°), 고도(0.1 m) 격자에 캐시해 반복 호출 속도 ↑
@lru_cache(maxsize=262144)
def _kivalov_cached(h_q, elev_q, H_m, n0m1, dr_m):
    return _kivalov_raytrace_core(h_q, elev_q, H_m=H_m, n0_minus1=n0m1, dr_m=dr_m)

def airmass_kivalov_raytrace(alt_deg, elev_m,
                             H_m=AIRMASS_H_M, n0_minus1=AIRMASS_N0M1, dr_m=AIRMASS_DR_M):
    h_q = round(max(0.0, float(alt_deg)), 2)   # 0.01°
    e_q = round(float(elev_m), 1)              # 0.1 m
    return _kivalov_cached(h_q, e_q, float(H_m), float(n0_minus1), float(dr_m))

def airmass_effective(alt_deg, elev_m, model=None):
    elev_eff = 0.0 if (SITE_INVARIANT or ALTITUDE_BIAS == 'kv_only') else float(elev_m)
    m = (AIRMASS_MODEL if model is None else model).lower()
    h = max(0.0, float(alt_deg))
    if m == 'hybrid':
        return airmass_kivalov_raytrace(h, elev_eff) if h <= AIRMASS_HYBRID_SWITCH_DEG else airmass_kasten_young(h)
    elif m == 'kivalov':
        return airmass_kivalov_raytrace(h, elev_eff)
    elif m == 'pickering':
        return airmass_pickering2002(h)
    else:
        return airmass_kasten_young(h)

def airmass_kasten_young(h_deg):
    z = max(0.0, 90.0 - h_deg)
    return 1.0 / (math.cos(math.radians(z)) + 0.50572 * (96.07995 - z)**-1.6364)

# 암야(천문박명 끝) 목표 맨눈 한계
TARGET_NELM_DARK = 6.0

def mlim_base(D, F=2.0):
    """
    박명 각도 D(°)를 하늘 표면밝기 μV(D)로 평가한 뒤,
    μV→맨눈 한계(NELM)로 직접 변환하는 연속 수식 버전.
    - TWILIGHT_MODEL == 'patat_poly'  : Patat 다항식(사이트=해수면) 확장 사용
    - TWILIGHT_MODEL == 'md_anchor'   : Maryland sea-level 앵커 보간 사용
    - 기타(ex. 'exp_simple')          : 기존 선형 보간 폴백 유지
    매개변수:
      F : field factor(관측 조건 계수). 평균 2.0 정도.
    반환:
      NELM [mag] (2.0..TARGET_NELM_DARK로 클램프)
    """
    d = float(D)

    # μV(D): sea-level 기준
    if TWILIGHT_MODEL == 'patat_poly':
        mu = muV_patat_site_ext(d, 0.0)      # sea-level(0 m)로 강제
    elif TWILIGHT_MODEL == 'md_anchor':
        # 앵커는 6..18°만 정의되어 있으므로 구간 밖은 가장자리로 클램프
        mu = muV_md_sea(max(6.0, min(18.0, d)))
    else:
        # 폴백: 기존 선형 보간(이하 그대로 유지)
        if d <= 6.0:
            return 2.0
        if d >= 18.0:
            return TARGET_NELM_DARK
        if d <= 9.0:
            t = (d - 6.0) / 3.0
            return 2.0 + t * (4.5 - 2.0)
        if d <= 12.0:
            t = (d - 9.0) / 3.0
            return 4.5 + t * (6.0 - 4.5)
        t = (d - 12.0) / 6.0
        return 6.0 + t * (TARGET_NELM_DARK - 6.0)

    # μV → NELM 변환
    # m_lim ≈ 0.426·μV − 2.365 − 2.5·log10(F)
    m_lim = 0.426 * float(mu) - 2.365 - 2.5 * math.log10(max(1e-6, float(F)))

    # 상/하한 클램프
    if d >= 18.0:
        return min(TARGET_NELM_DARK, m_lim)
    return max(6.0, min(m_lim, TARGET_NELM_DARK))

def afterglow(D, dA_deg, is_evening, alt_m):
    if D < 0.0 or D > 18.0:
        return 0.0
    d = float(D)

    base = 0.5 * (1.0 + math.cos(math.radians(dA_deg)))
    w_az = base ** AZ_WEIGHT_P

    if TWILIGHT_MODEL == 'md_anchor':
        mu_site = muV_md_site(d, _alt_for_bg(alt_m))
        MU_DARK = MU_DARK_SEA  
        dmu = max(0.0, MU_DARK - mu_site)
        return C_MU2NELM * TWILIGHT_C * dmu * w_az

    elif TWILIGHT_MODEL == 'patat_poly':
        mu_site = muV_patat_site(d, _alt_for_bg(alt_m))
        MU_DARK = MU_DARK_SEA  
        dmu = max(0.0, MU_DARK - mu_site)
        return C_MU2NELM * TWILIGHT_C * dmu * w_az

    else:
        D0, gamma = 5.0, 1.2
        x = math.exp(- (d / D0) ** gamma)
        ag0 = TWILIGHT_C * x * w_az
        dmu = delta_mu_press_vs_sea(_alt_for_bg(alt_m))  
        ag  = max(0.0, ag0 - _press_gain_for_afterglow() * dmu)
        return ag

# --- helpers ---
def _smoothstep01(t):  # 0..1 -> S-curve
    t = max(0.0, min(1.0, t))
    return t*t*(3.0 - 2.0*t)

def _patat_poly_mu_slope_paranal(D):
    """Paranal 기준 Patat 다항식의 μ와 dμ/dD [mag/deg]"""
    z = 90.0 + float(D)             # solar zenith angle
    x = z - 95.0
    mu = PATAT_V_A0 + PATAT_V_A1*x + PATAT_V_A2*(x*x)
    slope = PATAT_V_A1 + 2.0*PATAT_V_A2*x  # dμ/dD
    return mu, slope

# --- extended Patat μV(D) for any D (we care about ~5..18) ---
PATAT_MIN_DEPRESSION_DEG = 5.0
BRIGHT_TWILIGHT_MAG_PER_DEG = 1.0
def muV_patat_site_ext(D, alt_m):
    D = float(D)
    alt_b = _alt_for_bg(alt_m)

    if D >= 15.0:
        mu15_par, slope15 = _patat_poly_mu_slope_paranal(15.0)
        dmu_press = 0.0 if ALTITUDE_BIAS == 'kv_only' else -2.5 * math.log10(
            pressure_from_altitude_hpa(alt_b) / pressure_from_altitude_hpa(PARANAL_ALT_M)
        )
        mu15_site   = mu15_par + dmu_press
        mu_dark_site = MU_DARK_SEA if ALTITUDE_BIAS == 'kv_only' \
                        else (MU_DARK_SEA + delta_mu_press_vs_sea(alt_b))

        tau = max(0.2, (mu_dark_site - mu15_site) / max(1e-6, slope15))
        mu_tail = mu15_site + (mu_dark_site - mu15_site) * (1.0 - math.exp(-(D - 15.0)/tau))
        return mu_tail if D < 18.0 else mu_dark_site

    if D < PATAT_MIN_DEPRESSION_DEG:
        # Patat's polynomial ends at 5 degrees of solar depression. Above that
        # the sky brightens by about 1 magnitude per degree up to sunrise
        # (Schaefer 2000, the Btwi term of swehel.c). Without this the sky at
        # sunrise counted as dark as the sky at 5 degrees.
        return muV_patat_site(PATAT_MIN_DEPRESSION_DEG, alt_b) \
            - BRIGHT_TWILIGHT_MAG_PER_DEG * (PATAT_MIN_DEPRESSION_DEG - max(0.0, D))

    return muV_patat_site(D, alt_b)

# --- Swiss Ephemeris exact-output wrappers ---
@lru_cache(maxsize=262144)
def _swe_calc_ut_cached(jd_ut, ipl, flags):
    serr, xx = astrology.swe_calc_ut(
        float(jd_ut),
        int(ipl),
        int(flags)
    )
    # rflag는 Morinus 래퍼가 튜플을 줄 수 있으므로 그대로 보존한다.
    return 1, (float(xx[0]), float(xx[1]), float(xx[2])), ("" if serr is None else str(serr))

def swe_calc_ut_ex(jd_ut, ipl, flags):
    rflag, txx, serr = _swe_calc_ut_cached(jd_ut, ipl, flags)
    return 1, [txx[0], txx[1], txx[2]], serr

@lru_cache(maxsize=131072)
def _swe_pheno_ut_cached(jd_ut, ipl, flags):
    rflag, attr, serr = astrology.swe_pheno_ut(float(jd_ut), int(ipl), int(flags))
    # rflag 그대로 보존
    return rflag, tuple(float(a) for a in attr), ("" if serr is None else str(serr))

def swe_pheno_ut_ex(jd_ut, ipl, flags):
    rflag, tattr, serr = _swe_pheno_ut_cached(jd_ut, ipl, flags)
    return rflag, list(tattr), serr
def planet_magnitude(ipl, jd_ut):
    """
    Return (mV, {'r':..., 'Delta':..., 'R':..., 'elong':None, 'alpha':...})
    - Mercury/Venus/Mars/Jupiter: Mallama & Hilton 2018 (AA2018) V-band 근거식
    - Saturn: 링 효과 때문에 Swiss Ephemeris swe_pheno_ut의 V등급 사용
    """

    # 공통: Δ(지구-행성), R(지구-태양), r(행성-태양), 위상각 α
    rflag, pl_geo, serr = swe_calc_ut_ex(jd_ut, ipl, astrology.SEFLG_SWIEPH)
    Delta = pl_geo[2]

    rflag, sun_geo, serr = swe_calc_ut_ex(jd_ut, astrology.SE_SUN, astrology.SEFLG_SWIEPH)
    R = sun_geo[2]  # ≈1 AU

    rflag, pl_hel, serr = swe_calc_ut_ex(
        jd_ut, ipl,
        astrology.SEFLG_SWIEPH + astrology.SEFLG_HELCTR + astrology.SEFLG_TRUEPOS
    )
    r = pl_hel[2]

    # 위상각 α (law of cosines)
    cos_a = (r*r + Delta*Delta - R*R) / max(1e-9, 2.0*r*Delta)
    cos_a = max(-1.0, min(1.0, cos_a))
    alpha = math.degrees(math.acos(cos_a))

    def dist_term(r_AU, d_AU):
        return 5.0 * math.log10(max(1e-9, r_AU * d_AU))

    if ipl == astrology.SE_MERCURY:
        # Mallama 2018: V = H + 5log(rΔ) + Σ c_k α^k (k=1..6)
        a = alpha
        H = -0.613
        phase = ( 6.328e-2)*a + (-1.6336e-3)*a**2 + (3.3644e-5)*a**3 \
                + (-3.4265e-7)*a**4 + (1.6893e-9)*a**5 + (-3.0334e-12)*a**6
        mV = H + dist_term(r, Delta) + phase

    elif ipl == astrology.SE_VENUS:
        a = alpha
        H = -4.384
        if a <= 163.7:
            phase = (-1.044e-3)*a + (3.687e-4)*a**2 + (-2.814e-6)*a**3 + (8.938e-9)*a**4
        else:
            # cusp brightening 보정 구간
            phase = 240.44228 + (-2.81914)*a + (8.39034e-3)*a**2
        mV = H + dist_term(r, Delta) + phase

    elif ipl == astrology.SE_MARS:
        a = alpha
        H = -1.601
        if a <= 50.0:
            phase = (2.267e-2)*a + (-1.302e-4)*a**2
        else:
            phase = 1.234 + (-2.573e-2)*a + (3.445e-4)*a**2
        mV = H + dist_term(r, Delta) + phase

    elif ipl == astrology.SE_JUPITER:
        a = alpha
        H = -9.395
        if a <= 12.0:
            phase = (-3.7e-4)*a + (6.16e-4)*a**2
        else:
            x = a/180.0
            phase = -0.033 - 2.5*math.log10(
                max(1e-9, 1 - 1.507*x - 0.363*x**2 - 0.062*x**3 + 2.809*x**4 - 1.876*x**5)
            )
        mV = H + dist_term(r, Delta) + phase

    elif ipl == astrology.SE_SATURN:
        # 링 효과 반영: Swiss Ephemeris의 광도 그대로 사용
        try:
            rflag, ph, serr = swe_pheno_ut_ex(jd_ut, ipl, astrology.SEFLG_SWIEPH)
            # swe_pheno_ut: [phase_angle, phase_fraction, elongation, apparent_diam, magnitude, ...]
            mV = ph[4]
        except Exception:
            # 폴백: 간단한 위상 2차식 (정밀도 낮음)
            a = alpha
            H = -8.914
            phase = 2.446e-4*a + 2.672e-4*a**2 - 1.505e-6*a**3 + 4.767e-9*a**4
            mV = H + dist_term(r, Delta) + phase

    else:
        # 기타: 이전 테이블 유지(거의 사용 안 함)
        H0 = HREF.get(ipl, -1.0)
        mV = H0 + dist_term(r, Delta)

    return mV, {'r': r, 'Delta': Delta, 'R': R, 'elong': None, 'alpha': alpha}

def angular_sep_equ(ra1_deg, dec1_deg, ra2_deg, dec2_deg):
    a1 = math.radians(ra1_deg); d1 = math.radians(dec1_deg)
    a2 = math.radians(ra2_deg); d2 = math.radians(dec2_deg)
    cossep = math.sin(d1)*math.sin(d2) + math.cos(d1)*math.cos(d2)*math.cos(a1-a2)
    cossep = max(-1.0, min(1.0, cossep))
    return math.degrees(math.acos(cossep))

def elongation_deg(jd_ut, ipl):
    sra, sdec, _ = equ_coords(jd_ut, astrology.SE_SUN)
    pra, pdec, _ = equ_coords(jd_ut, ipl)
    return angular_sep_equ(pra, pdec, sra, sdec)

def altaz_of_body(jd_ut, ipl, lon, lat, alt_m):
    alt, az = altaz_cached(jd_ut, ipl, float(lon), float(lat), float(alt_m))
    return alt, az

def _find_crossing(jd0, jd1, target_alt_deg, lon, lat, alt_m):
    for _ in range(40):
        mid = 0.5*(jd0+jd1)
        # ★ 여기 교체
        alt = sun_altaz(mid, lon, lat, alt_m)[0]   # 고도만
        if alt > target_alt_deg:
            jd0 = mid
        else:
            jd1 = mid
    return 0.5*(jd0+jd1)

def _hemisphere_from_az(az_deg):
    # SwissEph az: 0=S, 90=W, 180=N, 270=E
    # E-hemisphere: within ±90° of 270°, W-hemisphere: 나머지
    d = ((az_deg - 270.0 + 540.0) % 360.0) - 180.0
    return 'E' if abs(d) <= 90.0 else 'W'

def _above_horizon_at(jd_ut, ipl, lon, lat, alt_m, eps=0.0):
    alt, az = altaz_of_body(jd_ut, ipl, lon, lat, alt_m)
    return (alt >= eps), alt, az

def _same_hemisphere_as_sun_at(jd_ut, ipl, lon, lat, alt_m):
    alt_s, az_s = sun_altaz(jd_ut, lon, lat, alt_m)
    alt_p, az_p = altaz_of_body(jd_ut, ipl, lon, lat, alt_m)
    return (_hemisphere_from_az(az_s) == _hemisphere_from_az(az_p))

@lru_cache(maxsize=262144)
def sun_altaz(jd_ut, lon, lat, alt_m):
    return altaz_of_body(jd_ut, astrology.SE_SUN, lon, lat, alt_m)

def _elong_side(jd_ut, ipl):
    pl = ecl_coords(jd_ut, ipl)               # (λ, β, Δ)
    sun = ecl_coords(jd_ut, astrology.SE_SUN)
    dlon = ((float(pl[0]) - float(sun[0]) + 540.0) % 360.0) - 180.0
    return 'E' if dlon > 0.0 else 'W'


def _visibility_side_ok(jd_ut, ipl, is_evening, az_sun, az_body):
    """Side condition of one sample of the Astronomical predicate.

    A planet must stand on the evening side (east of the Sun in ecliptic
    longitude) in the evening window and on the morning side in the morning
    window. A fixed star must stand in the Sun's half of the sky: west of the
    meridian in the evening window, east of it in the morning window. The
    ecliptic side means nothing for a star far from the ecliptic.
    """
    if isinstance(ipl, FixstarVisibilityBody):
        want = 'W' if is_evening else 'E'
        return _hemisphere_from_az(az_sun) == want and _hemisphere_from_az(az_body) == want
    return _elong_side(jd_ut, ipl) == ('E' if is_evening else 'W')


def _visibility_gate_ok(jd_ut, ipl, is_evening, lon, lat, alt_m):
    """Side condition at sunset (evening) or sunrise (morning) of one day."""
    if isinstance(ipl, FixstarVisibilityBody):
        _alt, az = altaz_of_body(jd_ut, ipl, lon, lat, alt_m)
        return _hemisphere_from_az(az) == ('W' if is_evening else 'E')
    return _elong_side(jd_ut, ipl) == ('E' if is_evening else 'W')


def _visibility_magnitude(ipl, jd_ut):
    """Visual magnitude of the body: the planet model, or the star's catalogue value."""
    if isinstance(ipl, FixstarVisibilityBody):
        return ipl.magnitude
    m0, _ = planet_magnitude(ipl, jd_ut)
    return m0


def visible_window_for_day(ch, jd_day_ut, lon, lat, alt_m, ipl, is_evening, hmin=0.0):
    """Return (any_visible, eps_min, near_horizon_flag, qual_twilight_visible)
       for that civil day's evening/morning window.
       qual_twilight_visible = 황혼-근지평-가시성(전이 검출용)"""
    return _visible_window_scan_for_day(ch, jd_day_ut, lon, lat, alt_m, ipl, is_evening, hmin)[:4]


def _visible_window_scan_for_day(ch, jd_day_ut, lon, lat, alt_m, ipl, is_evening, hmin=0.0):
    """The scan behind visible_window_for_day, with the moments of sight.

    Returns (any_visible, eps_min, near_horizon_flag, qual_twilight_visible,
    first_sight_jd, last_sight_jd). The two moments are the UT times of the
    first and the last visible sample of the window, or None when no sample
    is visible. Samples are 4 minutes apart.
    """
    sunset  = None
    sunrise = None
    # --- sunset/sunrise (Swiss Ephemeris) ---
    # 표준 일몰/일출을 스위스에페머리스로 구함(굴절 포함하려면 atpress/attemp 세팅)
    def _sun_event(jd0, lon, lat, alt_m, event):
        a = _alt_eff_geom(alt_m)
        key = (int(jd0), round(lon,12), round(lat,12), round(a,3),
            'disc_bottom' if SE_USE_DISC_BOTTOM else 'disc_center',
            'refract' if SE_USE_REFRACTION else 'no_refract', event)
        hit = _SUN_EVENT_CACHE.get(key)
        if hit is not None:
            return hit

        tjd_ut = _f(jd0 + 0.5)   # 하루 중간에서 시작(수렴성↑)
        lon    = _f(lon)
        lat    = _f(lat)
        alt_m  = _f(alt_m, 0.0)

        epheflag = astrology.SEFLG_SWIEPH | astrology.SEFLG_TOPOCTR
        rsmi = (astrology.SE_CALC_SET if event == 'set' else astrology.SE_CALC_RISE)
        rsmi |= (astrology.SE_BIT_DISC_BOTTOM if SE_USE_DISC_BOTTOM
                else astrology.SE_BIT_DISC_CENTER)
        if SE_USE_REFRACTION:
            atpress, attemp = _refr_params(REFRACTION_MODE, alt_m)
        else:
            atpress, attemp = 0.0, 0.0
        athum   = SE_ATHUM if SE_USE_REFRACTION else 0.0
        if not SE_USE_REFRACTION:
            rsmi |= astrology.SE_BIT_NO_REFRACTION

        geopos = (lon, lat, alt_m)
        horhgt = 0.0  # 로컬 지평선 고도(°)

        # 래퍼 호환: (tret, rflag) 또는 (rc, tret)
        rflag, jdev, serr = astrology.swe_rise_trans(
            float(tjd_ut), astrology.SE_SUN, "",
            int(epheflag), int(rsmi),
            float(lon), float(lat), float(a),      
            float(atpress), float(attemp))
        out = float(jdev) if astrology.signed_swe_ret(rflag) >= 0 else None
        _SUN_EVENT_CACHE[key] = out    
        return out
    # === LOCAL-DAY ALIGNMENT: pick sunrise/sunset that belong to the chart's local date ===
    y0, m0, d0, calflag = _local_date_tuple(ch, jd_day_ut)

    def _pick_local_event(event):
        """
        Choose the first event within the chart's local civil day (y0/m0/d0).
        We probe two anchors: (jd_day_ut-1) and (jd_day_ut), each with 'next-after-noon'.
        """
        cands = []
        c1 = _sun_event(jd_day_ut - 1.0, lon, lat, alt_m, event)
        if c1 is not None:
            cands.append(c1)
        c2 = _sun_event(jd_day_ut, lon, lat, alt_m, event)
        if c2 is not None:
            cands.append(c2)

        for c in cands:
            y, m, d, _ = astrology.swe_revjul(c + _local_offset_days(ch, c), calflag)
            if int(y) == y0 and int(m) == m0 and int(d) == d0:
                return float(c)
        return None  # (극지 등: 그 로컬-데이에 해당 이벤트 없음)

    # sunset/sunrise for this local day
    if is_evening:
        sunset  = _pick_local_event('set')
        sunrise = _pick_local_event('rise')  # 경계 계산용(있으면 사용)
    else:
        sunrise = _pick_local_event('rise')
        sunset  = _pick_local_event('set')   # 경계 계산용(있으면 사용)

    # --- 스캔 루프 (근지평/가시성/ε 동시 추적) ---
    def _scan(t_start, t_end, is_evening_flag, boundary_ok):
        if not boundary_ok:
            return False, 999.0, False, False, None, None
        step_min    = 4.0
        any_visible = False
        eps_min     = 999.0
        near_hz     = False
        qual_vis    = False
        first_sight = None
        last_sight  = None
        t           = t_start
        # 창 제한시간은 각각의 설정을 따르도록
        limit_hours = (EVENING_WINDOW_HR if is_evening_flag else MORNING_WINDOW_HR)

        while t <= t_end and (t - t_start) <= (limit_hours/24.0):
            # 태양 고도/방위, 침강각
            alt_sun, az_sun = sun_altaz(t, lon, lat, alt_m)
            D = -alt_sun
            if is_evening_flag and (D > D_NEAR_MAX):
                break   # 저녁 창: 박명 범위를 지나 더 깊은 밤으로 가면 더는 볼 게 없음
            if (not is_evening_flag) and (D < D_NEAR_MIN):
                break   # 아침 창: 박명 범위 위로 올라오면 더는 볼 게 없음
            if D >= 0.0:  # 태양이 지평선 아래일 때만 검사
                # Twilight-range gate: skip heavy calc when sun depression outside [D_NEAR_MIN, D_NEAR_MAX]
                if not (D_NEAR_MIN <= D <= D_NEAR_MAX):
                    t += step_min/1440.0
                    continue
                # 행성 고도/방위
                alt_pl, az_pl = altaz_of_body(t, ipl, lon, lat, alt_m)

                # (A) 지평선 위?
                above_horizon_ok = (alt_pl >= 0.0)

                # (B) 태양과 같은 반구? (아침=E, 저녁=W)
                hemi_req = 'W' if is_evening_flag else 'E'
                hemi_ok  = (_hemisphere_from_az(az_sun) == hemi_req) and (_hemisphere_from_az(az_pl) == hemi_req)

                # ε(이각) 최소값 추적
                eps = elongation_deg(t, ipl)
                if eps < eps_min:
                    eps_min = eps

                # 근지평(황혼 장면 존재 여부)
                if above_horizon_ok and hemi_ok and (D_NEAR_MIN <= D <= D_NEAR_MAX) and (H_NEAR_MIN <= alt_pl <= H_NEAR_MAX):
                    near_hz = True

                # 가시성(밝기/잔광/지평선/소광)
                side_ok = _visibility_side_ok(t, ipl, is_evening_flag, az_sun, az_pl)
                if alt_pl >= hmin and side_ok:
                    dA = abs((az_pl - az_sun + 540.0) % 360.0 - 180.0)
                    kv = kV_from_altitude(alt_m)   # 고도 H에 따라 kV(H)=KV0_SEA*exp(-H/H0_M)
                    X  = airmass_effective(max(0.0, alt_pl), alt_m)
                    m0 = _visibility_magnitude(ipl, t)
                    m_obs = m0 + kv * (X - 1.0)
                    # --- A안: Koomen(잔광) + HG 오레올(근태양 방향성) ---
                    m_lim_magA  = mlim_base(D) \
                                - afterglow(D, dA, is_evening_flag, alt_m) \
                                - aureole_penalty_mag(D, eps, g=AUREOLE_G, A0=AUREOLE_A0, D0=AUREOLE_D0) 

                    # --- 모드 선택 ---
                    if   VISIBILITY_MODEL == 'legacy':
                        m_lim_eff = mlim_base(D) - afterglow(D, dA, is_evening_flag, alt_m)
                    elif VISIBILITY_MODEL == 'mag_aureole':
                        m_lim_eff = m_lim_magA
                    elif VISIBILITY_MODEL == 'contrast':
                        L_moon = moon_luminance_cd_m2(t, lon, lat, alt_m, alt_pl, az_pl, kv)
                        m_lim_contr = mlim_from_contrast(D, dA, eps, alt_m, L_moon)
                        m_lim_eff = m_lim_contr
                    elif VISIBILITY_MODEL == 'unified':
                        L_moon = moon_luminance_cd_m2(t, lon, lat, alt_m, alt_pl, az_pl, kv)
                        m_lim_eff = mlim_unified(D, dA, eps, alt_m, L_moon_cd_m2=L_moon)
                    else:  # 'hybrid'
                        L_moon = moon_luminance_cd_m2(t, lon, lat, alt_m, alt_pl, az_pl, kv)
                        m_lim_contr = mlim_from_contrast(D, dA, eps, alt_m, L_moon)
                        m_lim_eff = min(m_lim_magA, m_lim_contr)

                    if above_horizon_ok and (m_obs <= m_lim_eff):
                        any_visible = True
                        qual_vis = True
                        if first_sight is None:
                            first_sight = t
                        last_sight = t

            t += step_min/1440.0

        return any_visible, eps_min, near_hz, qual_vis, first_sight, last_sight
    # 일몰/일출 시각 계산(실패하면 폴백 18:00/06:00)
    if sunset  is None: sunset  = _sun_event(jd_day_ut, lon, lat, alt_m, 'set')
    if sunrise is None: sunrise = _sun_event(jd_day_ut, lon, lat, alt_m, 'rise')
    if sunset  is None: sunset  = jd_day_ut + 0.75   # 최종 폴백(약 18:00)
    if sunrise is None: sunrise = jd_day_ut + 0.25   # 최종 폴백(약 06:00)

    # --- boundary gate: 경계 시점(일몰/일출)에서 '지평선 위' + '태양과 같은 동/서 반구'인지 확인 ---
    if is_evening:
        side_ok = _visibility_gate_ok(sunset, ipl, True, lon, lat, alt_m)   # 동이각=저녁
        return _scan(sunset, sunset + (EVENING_WINDOW_HR/24.0), True, side_ok)
    else:
        side_ok = _visibility_gate_ok(sunrise, ipl, False, lon, lat, alt_m)  # 서이각=아침
        return _scan(sunrise - (MORNING_WINDOW_HR/24.0), sunrise, False, side_ok)

def _normalize_phasis_mode(mode):
    if mode in (PHASIS_MODE_HELLENISTIC, 'hellenistic', 'classical', 'Hellenistic', 'Classical'):
        return PHASIS_MODE_HELLENISTIC
    if mode in (PHASIS_MODE_SIMPLE_SWEP, 'simple_swe', 'simple_swep', 'simple swe', 'swe', 'SWEP', 'Simple SWEP', 'Swiss Ephemeris', 'Call Swiss Ephemeris'):
        return PHASIS_MODE_SIMPLE_SWEP
    if mode in (PHASIS_MODE_ARCUS_VISIONIS, 'arcus', 'Arcus visionis'):
        return PHASIS_MODE_ARCUS_VISIONIS
    return PHASIS_MODE_ASTRONOMICAL

def _first_last_from_flags(flags):
    offs = sorted(flags.keys())
    if not offs:
        return None, None
    first = last = None
    prev = bool(flags[offs[0]])
    if prev:
        first = offs[0]
    for idx in range(1, len(offs)):
        cur = bool(flags[offs[idx]])
        if (not prev) and cur and first is None:
            first = offs[idx]
        if prev and (not cur):
            last = offs[idx - 1]
        prev = cur
    if first is None and prev:
        first = offs[0]
    if last is None and prev:
        last = offs[-1]
    return first, last


def _transition_offsets_from_flags(flags):
    offs = sorted(flags.keys())
    if not offs:
        return None, None
    first = last = None
    prev = bool(flags[offs[0]])
    for idx in range(1, len(offs)):
        cur = bool(flags[offs[idx]])
        if (not prev) and cur and first is None:
            first = offs[idx]
        if prev and (not cur):
            last = offs[idx - 1]
        prev = cur
    return first, last

def _signed_elongation_deg(jd_ut, ipl):
    sun_lon = ecl_coords(jd_ut, astrology.SE_SUN)[0]
    pl_lon = ecl_coords(jd_ut, ipl)[0]
    return ((pl_lon - sun_lon + 180.0) % 360.0) - 180.0


def _threshold_crossed(val_a, val_b, threshold, want_rising):
    if abs(float(val_b) - float(val_a)) >= 180.0:
        return False
    if want_rising:
        return float(val_a) < float(threshold) <= float(val_b)
    return float(val_a) >= float(threshold) > float(val_b)


def _bisect_signed_elongation_threshold(ipl, left_jd, right_jd, threshold):
    try:
        left_jd = float(left_jd)
        right_jd = float(right_jd)
        threshold = float(threshold)
    except Exception:
        return None
    if right_jd < left_jd:
        left_jd, right_jd = right_jd, left_jd
    def fn(jd_ut):
        return _signed_elongation_deg(float(jd_ut), int(ipl)) - threshold
    try:
        f_left = fn(left_jd)
        f_right = fn(right_jd)
    except Exception:
        return None
    if abs(f_left) < 1e-12:
        return left_jd
    if abs(f_right) < 1e-12:
        return right_jd
    if f_left * f_right > 0.0:
        return None
    lo, hi = left_jd, right_jd
    f_lo = f_left
    for _ in range(80):
        mid = 0.5 * (lo + hi)
        if hi - lo <= HELIACAL_SEARCH_ROOT_TOLERANCE_DAYS:
            return mid
        try:
            f_mid = fn(mid)
        except Exception:
            return None
        if abs(f_mid) < 1e-12:
            return mid
        if f_lo * f_mid <= 0.0:
            hi = mid
        else:
            lo = mid
            f_lo = f_mid
    return 0.5 * (lo + hi)


def iter_elongation_threshold_heliacal_events(
    chrt,
    ipl,
    start_jd,
    end_jd,
    codes=None,
    threshold_deg=None,
    method=HELIACAL_METHOD_ARCUS_VISIONIS,
    method_label='Arcus visionis',
    mode=None,
):
    """Yield schematic signed-elongation threshold events for one planet."""
    try:
        ipl = int(ipl)
        start_jd = float(start_jd)
        end_jd = float(end_jd)
    except Exception:
        return
    if end_jd < start_jd or ipl not in PLANET_IDS:
        return
    if threshold_deg is None:
        threshold_deg = symbolic_heliacal_elongation_deg(ipl)
    if threshold_deg is None:
        return
    threshold_deg = float(threshold_deg)
    if threshold_deg <= 0.0:
        return
    allowed = set(swe_heliacal_event_codes_for_planet(ipl))
    if codes is None:
        event_codes = tuple(code for code in ('MF', 'ML', 'EF', 'EL') if code in allowed)
    else:
        event_codes = tuple(code for code in codes if code in allowed)
    if not event_codes:
        return

    code_defs = {
        'EF': (threshold_deg, True),
        'EL': (threshold_deg, False),
        'MF': (-threshold_deg, False),
        'ML': (-threshold_deg, True),
    }
    seen = set()
    prev_jd = start_jd
    try:
        prev_signed = _signed_elongation_deg(prev_jd, ipl)
    except Exception:
        prev_signed = None
    scan_jd = min(start_jd + 1.0, end_jd)
    while prev_jd < end_jd - 1e-12:
        cur_jd = scan_jd
        try:
            cur_signed = _signed_elongation_deg(cur_jd, ipl)
        except Exception:
            cur_signed = None
        if prev_signed is not None and cur_signed is not None:
            for code in event_codes:
                threshold, want_rising = code_defs[code]
                if not _threshold_crossed(prev_signed, cur_signed, threshold, want_rising):
                    continue
                root = _bisect_signed_elongation_threshold(ipl, prev_jd, cur_jd, threshold)
                if root is None or root < start_jd - 1e-9 or root > end_jd + 1e-9:
                    continue
                key = (code, int(round(root * 86400.0)))
                if key in seen:
                    continue
                seen.add(key)
                yield {
                    'planet': ipl,
                    'code': code,
                    'event_type': int(SWEP_HELIOCAL_EVENT_TYPES.get(code, 0)),
                    'event_jd': float(root),
                    'optimum_jd': None,
                    'end_jd': None,
                    'duration_minutes': None,
                    'retflag': 0,
                    'serr': '',
                    'atmospheric_extinction': None,
                    'signed_elongation': _signed_elongation_deg(root, ipl),
                    'heliacal_method': str(method),
                    'heliacal_method_label': mtexts.txts.get(str(method_label), str(method_label)),
                    'heliacal_threshold_deg': float(threshold_deg),
                    'phasis_mode': int(_normalize_phasis_mode(mode)) if mode is not None else None,
                    'phasis_mode_label': phasis_mode_label(mode) if mode is not None else None,
                }
        prev_jd = cur_jd
        prev_signed = cur_signed
        scan_jd = min(cur_jd + 1.0, end_jd)
        if cur_jd >= end_jd:
            break


# Planetary arcus visionis in degrees: the Sun's depression below the horizon
# when the planet is on the horizon at first or last visibility.
# Source: C. Schoch, in S. Langdon, J. K. Fotheringham and C. Schoch,
# "The Venus Tablets of Ammizaduga", Oxford University Press, 1928, p. 103
# (HathiTrust mdp.39015017647572, scan 115). Values as printed there.
SCHOCH_1928_PLANETARY_ARCUS_VISIONIS_DEG = {
    astrology.SE_SATURN: {'MF': 13.0, 'EL': 10.0},
    astrology.SE_JUPITER: {'MF': 9.0, 'EL': 7.5},
    astrology.SE_MARS: {'MF': 14.5, 'EL': 13.2},
    astrology.SE_VENUS: {'MF': 5.7, 'ML': 6.0, 'EF': 6.0, 'EL': 5.2},
    astrology.SE_MERCURY: {'MF': 13.0, 'ML': 9.5, 'EF': 10.5, 'EL': 11.0},
}


def _horizon_event_on_local_day(chrt, jd_anchor_ut, ipl, event):
    """Return the geometric body rise/set belonging to one local civil day."""
    lon = float(getattr(chrt.place, 'lon', 0.0))
    lat = float(getattr(chrt.place, 'lat', 0.0))
    alt_m = float(getattr(chrt.place, 'altitude', 0.0))
    y0, m0, d0, calflag = _local_date_tuple(chrt, float(jd_anchor_ut))
    rsmi = astrology.SE_CALC_RISE if event == 'rise' else astrology.SE_CALC_SET
    rsmi |= astrology.SE_BIT_DISC_CENTER | astrology.SE_BIT_NO_REFRACTION
    search_jd = float(jd_anchor_ut) - 1.25
    for _ in range(4):
        try:
            rflag, jdev, _serr = astrology.swe_rise_trans(
                search_jd, int(ipl), '',
                int(astrology.SEFLG_SWIEPH | astrology.SEFLG_TOPOCTR), int(rsmi),
                lon, lat, alt_m, 0.0, 0.0,
            )
        except Exception:
            return None
        if astrology.signed_swe_ret(rflag) < 0:
            return None
        event_jd = float(jdev)
        y, m, d, _ = _local_date_tuple(chrt, event_jd)
        if (y, m, d) == (y0, m0, d0):
            return event_jd
        if event_jd > float(jd_anchor_ut) + 1.25:
            break
        search_jd = event_jd + 1.0 / 1440.0
    return None


@lru_cache(maxsize=262144)
def _topocentric_true_altitude(jd_ut, ipl, lon, lat, alt_m):
    astrology.swe_set_topo(float(lon), float(lat), float(alt_m))
    _ret, equ, _serr = astrology.swe_calc_ut_ex(
        float(jd_ut),
        int(ipl),
        int(astrology.SEFLG_SWIEPH | astrology.SEFLG_EQUATORIAL | astrology.SEFLG_TOPOCTR),
    )
    xaz = astrology.swe_azalt(
        float(jd_ut), astrology.SE_EQU2HOR,
        float(lon), float(lat), float(alt_m),
        0.0, 0.0,
        float(equ[0]), float(equ[1]), 1.0,
    )
    return float(xaz[1])


# --- Synodic-cycle search for the Arcus visionis and Astronomical finders ---
#
# Both finders evaluate a per-day visibility predicate on local civil days
# inside one half of the planet's synodic cycle. A half runs from one
# boundary to the next. For Mercury and Venus the boundaries are the inferior
# and superior conjunctions with the Sun. The morning half runs from the
# inferior to the superior conjunction and holds MF and ML. The evening half
# runs from the superior to the inferior conjunction and holds EF and EL. For
# Mars, Jupiter and Saturn the boundaries are the conjunction and the
# opposition. The morning half runs from the conjunction to the opposition
# and holds MF. The evening half runs from the opposition to the conjunction
# and holds EL. Conjunctions and oppositions are geocentric, in ecliptic
# longitude, from engine.synodic_cycle.
#
# The days of a half are the local dates from the date of its first boundary
# to the date of its last boundary. MF and EF are the first visible day of
# the half. ML and EL are the last visible day of the half. Visibility may
# flicker inside a half (visible, invisible, visible). The first or last
# visible day is the event all the same. A half without a visible day has no
# event for that code. A half of Mercury or Venus without a first visibility
# (MF, EF) has no last visibility (ML, EL) either. This matters in Arcus
# visionis mode, where each code has its own value.
#
# The search steps from the conjunction side of each code through the days
# of the half on a grid (see _day_grid_step). At the first visible grid day
# it walks back day by day to the previous grid day, which was not visible,
# and tests every day between the two. The event is the visible day nearest
# the conjunction side among them. There is no bisection, because a
# visibility model is not a threshold that changes one way. With a grid step
# of 1 every day is tested and the search is exact. With a larger step a
# visible run shorter than the step can be missed when it lies wholly
# between two grid days that are not visible.
#
# The results of each half are cached per observer, planet, mode and half.
# An event therefore does not depend on the searched range.

# Grid step in local days for the Astronomical predicate, which costs one to
# two milliseconds per day. Every planet is tested on every day, so the search is exact and no short visible run is missed.
# The Arcus visionis predicate is tested on every day as well.
HELIACAL_ASTRONOMICAL_GRID_STEP_DAYS = {
    astrology.SE_MERCURY: 1,
    astrology.SE_VENUS: 1,
    astrology.SE_MARS: 1,
    astrology.SE_JUPITER: 1,
    astrology.SE_SATURN: 1,
}
# Conjunctions and oppositions are found per block of this many UT days.
HELIACAL_BOUNDARY_BLOCK_DAYS = 128
_BOUNDARY_EXTENSION_BLOCKS = 8
HELIACAL_HALF_CYCLE_CACHE_MAX = 2048
_HALF_MORNING = 'morning'
_HALF_EVENING = 'evening'
_INNER_HALF_CODES = {_HALF_MORNING: ('MF', 'ML'), _HALF_EVENING: ('EF', 'EL')}
_OUTER_HALF_CODES = {_HALF_MORNING: ('MF',), _HALF_EVENING: ('EL',)}
# A half never starts or ends more than this many days from its events.
_HALF_EDGE_MARGIN_DAYS = 2.0


@lru_cache(maxsize=1024)
def _solar_boundaries_in_block(ipl, block):
    """Sun conjunctions (and oppositions of outer planets) in one UT block.

    Each item is (jd_ut, code) with a code of engine.synodic_cycle. The scan
    grid starts on an integer JD, so two blocks bracket a root on the same
    day pair and agree on it.
    """
    from engine import synodic_cycle
    start = float(block) * HELIACAL_BOUNDARY_BLOCK_DAYS
    end = start + HELIACAL_BOUNDARY_BLOCK_DAYS
    found = []
    for event in synodic_cycle._conjunction_events(0, int(ipl), start - 1.0, end + 1.0):
        if start <= event.jd_ut < end:
            found.append((float(event.jd_ut), str(event.code)))
    found.sort()
    return tuple(found)


def _half_kind(ipl, first_code, last_code):
    if ipl in (astrology.SE_MERCURY, astrology.SE_VENUS):
        if (first_code, last_code) == ('inferior_conjunction', 'superior_conjunction'):
            return _HALF_MORNING
        if (first_code, last_code) == ('superior_conjunction', 'inferior_conjunction'):
            return _HALF_EVENING
        return None
    if (first_code, last_code) == ('solar_conjunction', 'opposition'):
        return _HALF_MORNING
    if (first_code, last_code) == ('opposition', 'solar_conjunction'):
        return _HALF_EVENING
    return None


def _solar_half_cycles(ipl, start_jd, end_jd):
    """Halves of the synodic cycle whose events can lie in [start_jd, end_jd].

    Each item is (first_jd, last_jd, kind), in time order.
    """
    ipl = int(ipl)
    lo = float(start_jd) - _HALF_EDGE_MARGIN_DAYS
    hi = float(end_jd) + _HALF_EDGE_MARGIN_DAYS
    block_size = HELIACAL_BOUNDARY_BLOCK_DAYS
    first_block = int(math.floor(lo / block_size))
    last_block = int(math.floor(hi / block_size))
    bounds = []
    for block in range(first_block, last_block + 1):
        bounds.extend(_solar_boundaries_in_block(ipl, block))
    # Extend until one boundary lies on each side of the range. A half lasts
    # at most about 430 days (Mars), so a few blocks are enough.
    for _ in range(_BOUNDARY_EXTENSION_BLOCKS):
        if bounds and bounds[0][0] <= lo:
            break
        first_block -= 1
        bounds = list(_solar_boundaries_in_block(ipl, first_block)) + bounds
    for _ in range(_BOUNDARY_EXTENSION_BLOCKS):
        if bounds and bounds[-1][0] >= hi:
            break
        last_block += 1
        bounds.extend(_solar_boundaries_in_block(ipl, last_block))
    for (first_jd, first_code), (last_jd, last_code) in zip(bounds, bounds[1:]):
        if last_jd < lo or first_jd > hi:
            continue
        kind = _half_kind(ipl, first_code, last_code)
        if kind is not None:
            yield (first_jd, last_jd, kind)


class _HeliacalObserverChart:
    """The place and zone fields of an observer key, as a chart-like object."""

    __slots__ = ('place', 'time')

    class _Place:
        __slots__ = ('lon', 'lat', 'altitude')

    class _Time:
        __slots__ = ('cal', 'zt', 'zh', 'zm', 'plus', 'daylightsaving')

    def __init__(self, key):
        lon, lat, alt_m, cal, zt, zh, zm, plus, daylightsaving = key
        self.place = self._Place()
        self.place.lon, self.place.lat, self.place.altitude = lon, lat, alt_m
        self.time = self._Time()
        self.time.cal, self.time.zt, self.time.zh, self.time.zm = cal, zt, zh, zm
        self.time.plus, self.time.daylightsaving = plus, daylightsaving


def _heliacal_observer_key(chrt):
    """Everything the Arcus and Astronomical predicates read from a chart."""
    place = chrt.place
    t = chrt.time
    return (
        float(getattr(place, 'lon', 0.0)),
        float(getattr(place, 'lat', 0.0)),
        float(getattr(place, 'altitude', 0.0)),
        int(t.cal),
        int(t.zt),
        float(getattr(t, 'zh', 0.0) or 0.0),
        float(getattr(t, 'zm', 0.0) or 0.0),
        bool(getattr(t, 'plus', False)),
        bool(getattr(t, 'daylightsaving', False)),
    )


def _arcus_horizon_sample(chrt, anchor_jd, ipl, horizon_event):
    """The planet's rise or set on one local day and the Sun's depression then.

    Returns None when the planet has no such horizon event on that day.
    """
    lon = float(getattr(chrt.place, 'lon', 0.0))
    lat = float(getattr(chrt.place, 'lat', 0.0))
    alt_m = float(getattr(chrt.place, 'altitude', 0.0))
    event_jd = _horizon_event_on_local_day(chrt, anchor_jd, ipl, horizon_event)
    if event_jd is None:
        return None
    signed_elongation = _signed_elongation_deg(event_jd, ipl)
    correct_side = signed_elongation < 0.0 if horizon_event == 'rise' else signed_elongation > 0.0
    sun_altitude = _topocentric_true_altitude(event_jd, astrology.SE_SUN, lon, lat, alt_m)
    return (float(event_jd), bool(correct_side), float(sun_altitude), float(signed_elongation))


def _arcus_sample_visible(sample, threshold):
    """Arcus visionis predicate of one day's horizon sample."""
    if sample is None:
        return False
    _event_jd, correct_side, sun_altitude, _signed = sample
    return bool(correct_side and sun_altitude < 0.0 and -sun_altitude >= float(threshold))


def _observational_day_sight(chrt, anchor_jd, ipl, is_evening):
    """Astronomical predicate of one local day, with the moments of sight.

    Returns None when the body is not visible in that day's morning or
    evening twilight. Otherwise (first_sight_jd, last_sight_jd), the UT times
    of the first and the last visible sample of the twilight scan.
    """
    lon = float(getattr(chrt.place, 'lon', 0.0))
    lat = float(getattr(chrt.place, 'lat', 0.0))
    alt_m = float(getattr(chrt.place, 'altitude', 0.0))
    _visible, _eps, _near, qualifies, first_sight, last_sight = _visible_window_scan_for_day(
        chrt, anchor_jd, lon, lat, alt_m, ipl, is_evening=is_evening,
    )
    if not qualifies or first_sight is None:
        return None
    return (float(first_sight), float(last_sight))


def _observational_day_visible(chrt, anchor_jd, ipl, is_evening):
    """Astronomical predicate of one local day (qualifying twilight visibility)."""
    return _observational_day_sight(chrt, anchor_jd, ipl, is_evening) is not None


def _day_grid_step(mode, ipl):
    if mode == PHASIS_MODE_ASTRONOMICAL:
        return HELIACAL_ASTRONOMICAL_GRID_STEP_DAYS.get(int(ipl), 1)
    return 1


def _first_true_index(count, test, step):
    """Smallest index in range(count) where test is true, searched on a grid.

    Grid indices 0, step, 2 step and the last index are tested in order. At
    the first true grid index the search walks back index by index to the
    previous grid index and tests every index between the two. The result is
    the smallest true index among them, so it is exact from the previous grid
    index on. None when no grid index is true.
    """
    step = max(1, int(step))
    previous = -1
    index = 0
    while count > 0:
        index = min(index, count - 1)
        if test(index):
            first = index
            for earlier in range(index - 1, previous, -1):
                if test(earlier):
                    first = earlier
            return first
        if index >= count - 1:
            return None
        previous = index
        index += step
    return None


def _half_cycle_days(chrt, first_jd, last_jd):
    """Local-noon UT anchors of the local dates from first_jd to last_jd."""
    y, m, d, calflag = _local_date_tuple(chrt, float(first_jd))
    y1, m1, d1, _ = _local_date_tuple(chrt, float(last_jd))
    count = int(round(
        astrology.swe_julday(y1, m1, d1, 12.0, calflag) - astrology.swe_julday(y, m, d, 12.0, calflag)
    )) + 1
    anchors = []
    for offset in range(count):
        yy, mm, dd = _ymd_plus_days_local(y, m, d, offset, calflag)
        anchors.append(_jd_ut_from_local_noon(chrt, yy, mm, dd, calflag))
    return anchors


@lru_cache(maxsize=HELIACAL_HALF_CYCLE_CACHE_MAX)
def _half_cycle_hits(observer_key, ipl, mode, first_jd, last_jd, kind):
    """The event day of each code of one half-cycle, as a tuple of (code, hit).

    For Arcus visionis a hit is the day's horizon sample (event_jd,
    correct_side, sun_altitude, signed_elongation). For Astronomical it is
    the moment of sight on the event day in UT: the first visible sample of
    the twilight scan for MF and EF, the last visible sample for ML and EL.
    A code without a visible day is absent.
    """
    chrt = _HeliacalObserverChart(observer_key)
    inner = ipl in (astrology.SE_MERCURY, astrology.SE_VENUS)
    codes = (_INNER_HALF_CODES if inner else _OUTER_HALF_CODES)[kind]
    anchors = _half_cycle_days(chrt, first_jd, last_jd)
    count = len(anchors)
    step = _day_grid_step(mode, ipl)
    is_evening = kind == _HALF_EVENING
    samples = {}

    if mode == PHASIS_MODE_ARCUS_VISIONIS:
        thresholds = SCHOCH_1928_PLANETARY_ARCUS_VISIONIS_DEG[ipl]
        horizon_event = 'set' if is_evening else 'rise'

        def sample(day):
            if day not in samples:
                samples[day] = _arcus_horizon_sample(chrt, anchors[day], ipl, horizon_event)
            return samples[day]

        def visible_for(code):
            threshold = thresholds[code]
            return lambda day: _arcus_sample_visible(sample(day), threshold)

        def hit_of(day, _code):
            return sample(day)
    else:
        def sight(day):
            if day not in samples:
                samples[day] = _observational_day_sight(chrt, anchors[day], ipl, is_evening)
            return samples[day]

        def visible_for(_code):
            return lambda day: sight(day) is not None

        def hit_of(day, code):
            first_sight, last_sight = sight(day)
            return first_sight if code in ('MF', 'EF') else last_sight

    hits = []
    for code in codes:
        test = visible_for(code)
        if code in ('MF', 'EF'):
            day = _first_true_index(count, test, step)
        else:
            reverse = _first_true_index(count, lambda index: test(count - 1 - index), step)
            day = None if reverse is None else count - 1 - reverse
        if day is not None:
            hits.append((code, hit_of(day, code)))
    # A last visibility belongs to an apparition that began with a first
    # visibility. Schoch's Mercury values are 13.0 degrees for MF and 9.5
    # for ML, so a morning apparition can pass the ML test on some days and
    # the MF test on none. Such a half has no ML.
    if len(codes) == 2 and hits and hits[0][0] != codes[0]:
        return ()
    return tuple(hits)


def clear_heliacal_cycle_cache():
    """Drop every cached half-cycle result of the Arcus and Astronomical finders."""
    _half_cycle_hits.cache_clear()


def heliacal_cycle_cache_info():
    """lru_cache statistics of the half-cycle cache."""
    return _half_cycle_hits.cache_info()


def _iter_half_cycle_hits(chrt, ipl, mode, start_jd, end_jd, event_codes):
    """Yield (code, hit) per code in event_codes order, by time within a code."""
    observer_key = _heliacal_observer_key(chrt)
    halves = tuple(_solar_half_cycles(ipl, start_jd, end_jd))
    by_code = {}
    for first_jd, last_jd, kind in halves:
        for code, hit in _half_cycle_hits(observer_key, ipl, mode, first_jd, last_jd, kind):
            by_code.setdefault(code, []).append(hit)
    for code in event_codes:
        for hit in by_code.get(code, ()):
            yield code, hit


def iter_arcus_visionis_heliacal_events(chrt, ipl, start_jd, end_jd, codes=None):
    """Yield Schoch 1928 planetary arcus-visionis events for the chart place.

    Arcus visionis is the Sun's geometric depression when the planet is on its
    geometric horizon. It is deliberately distinct from ecliptic elongation.
    Events come from the synodic half-cycles described above. The event time
    is the planet's rise (MF, ML) or set (EF, EL) on the event day.
    """
    try:
        ipl = int(ipl)
        start_jd = float(start_jd)
        end_jd = float(end_jd)
    except Exception:
        return
    thresholds = SCHOCH_1928_PLANETARY_ARCUS_VISIONIS_DEG.get(ipl)
    if end_jd < start_jd or not thresholds:
        return
    allowed = set(swe_heliacal_event_codes_for_planet(ipl))
    event_codes = tuple(thresholds) if codes is None else tuple(code for code in codes if code in thresholds)
    event_codes = tuple(code for code in event_codes if code in allowed)
    if not event_codes:
        return
    seen = set()
    for code, hit in _iter_half_cycle_hits(chrt, ipl, PHASIS_MODE_ARCUS_VISIONIS, start_jd, end_jd, event_codes):
        event_jd, _correct_side, sun_altitude, signed_elongation = hit
        if event_jd < start_jd - 1e-9 or event_jd > end_jd + 1e-9:
            continue
        key = (code, int(round(event_jd * 86400.0)))
        if key in seen:
            continue
        seen.add(key)
        yield {
            'planet': ipl,
            'code': code,
            'event_type': int(SWEP_HELIOCAL_EVENT_TYPES.get(code, 0)),
            'event_jd': float(event_jd),
            'optimum_jd': None,
            'end_jd': None,
            'duration_minutes': None,
            'retflag': 0,
            'serr': '',
            'atmospheric_extinction': None,
            'signed_elongation': float(signed_elongation),
            'heliacal_arcus_visionis_deg': float(-sun_altitude),
            'heliacal_threshold_deg': float(thresholds[code]),
            'heliacal_arcus_source': 'schoch_1928',
            'heliacal_method': HELIACAL_METHOD_ARCUS_VISIONIS,
            'heliacal_method_label': mtexts.txts.get('Arcus visionis', 'Arcus visionis'),
            'phasis_mode': PHASIS_MODE_ARCUS_VISIONIS,
            'phasis_mode_label': phasis_mode_label(PHASIS_MODE_ARCUS_VISIONIS),
        }


def iter_observational_heliacal_events(chrt, ipl, start_jd, end_jd, codes=None):
    """Yield the events of Aries's physical visibility model.

    Events come from the synodic half-cycles described above. The event time
    is the moment of sight on the event day: the first visible sample of the
    morning or evening twilight scan for MF and EF, the last visible sample
    for ML and EL. Samples are 4 minutes apart.
    """
    try:
        ipl = int(ipl)
        start_jd = float(start_jd)
        end_jd = float(end_jd)
    except Exception:
        return
    if end_jd < start_jd or ipl not in PLANET_IDS:
        return
    allowed = swe_heliacal_event_codes_for_planet(ipl)
    event_codes = allowed if codes is None else tuple(code for code in codes if code in allowed)
    if not event_codes:
        return
    alt_m = float(getattr(chrt.place, 'altitude', 0.0))
    seen = set()
    for code, sight_jd in _iter_half_cycle_hits(chrt, ipl, PHASIS_MODE_ASTRONOMICAL, start_jd, end_jd, event_codes):
        if sight_jd < start_jd - 1e-9 or sight_jd > end_jd + 1e-9:
            continue
        key = (code, int(round(sight_jd * 86400.0)))
        if key in seen:
            continue
        seen.add(key)
        yield {
            'planet': ipl,
            'code': code,
            'event_type': int(SWEP_HELIOCAL_EVENT_TYPES.get(code, 0)),
            'event_jd': float(sight_jd),
            'optimum_jd': None,
            'end_jd': None,
            'duration_minutes': None,
            'retflag': 0,
            'serr': '',
            'atmospheric_extinction': kV_from_altitude(alt_m),
            'heliacal_method': HELIACAL_METHOD_ASTRONOMICAL,
            'heliacal_method_label': mtexts.txts.get('Astronomical', 'Astronomical'),
            'phasis_mode': PHASIS_MODE_ASTRONOMICAL,
            'phasis_mode_label': phasis_mode_label(PHASIS_MODE_ASTRONOMICAL),
        }


# --- Fixed stars per phasis mode ---
#
# A fixed star has two heliacal events here: morning first (MF, heliacal
# rising) and evening last (EL, heliacal setting). Each star year is anchored
# on two crossings of the Sun in ecliptic longitude at the observer's
# latitude. The co-rising degree is the ecliptic degree on the eastern
# horizon at the moment the star rises. The co-setting degree is the ecliptic
# degree on the western horizon at the moment the star sets. Both use the
# star's position of date from the Swiss star catalogue (precession, proper
# motion, nutation and aberration), the true obliquity of date, the
# geometric horizon (altitude 0) and no refraction. The Hellenistic planet
# finder reads no horizon at all, so there is no other convention to follow.
# The Sun stands on the co-rising degree on the day the star rises with the
# Sun (true cosmical rising). It stands on the co-setting degree on the day
# the star sets with the Sun. A star that never rises or never sets at the
# latitude has no such degree and no event in any mode.
#
# Hellenistic. MF is the instant the Sun stands 15 degrees of ecliptic
# longitude past the co-rising degree. EL is the instant the Sun stands 15
# degrees before the co-setting degree.
#
# Astronomical and Arcus visionis. MF is the first visible morning from the
# local date of the true cosmical rising up to, not including, the local date
# of the next one. EL is the last visible evening from the local date on
# which the star sets with the Sun back to, not including, the local date of
# the previous one. Every local day is tested (a daily grid). On the anchor
# day the star is on the horizon with the Sun, so it is not visible there.
# Each MF has its own anchor and each EL its own, so a star that is visible
# in the morning and in the evening in the same weeks keeps one MF and one EL
# per year.

# Visual magnitude at and above which a catalogue entry carries no magnitude
# (the Swiss catalogue writes 999.99, for example for the Galactic Center).
FIXSTAR_MAGNITUDE_MISSING_MIN = 99.0
# Mean tropical year in days, the step from one anchor to the next.
FIXSTAR_TROPICAL_YEAR_DAYS = 365.2422
# Mean daily motion of the Sun in ecliptic longitude, the slope of the
# crossing iteration.
_SUN_MEAN_MOTION_DEG_PER_DAY = 0.9856
_FIXSTAR_CROSSING_TOLERANCE_DEG = 1e-7
_FIXSTAR_HORIZON_RISE = 'rise'
_FIXSTAR_HORIZON_SET = 'set'

# Arcus visionis of fixed stars in degrees of the Sun's depression, by visual
# magnitude, as rows (magnitude, EL "Lasts", MF "Firsts").
# Source: K. Schoch, "The 'Arcus Visionis' of the Planets in the Babylonian
# Observations", Monthly Notices of the Royal Astronomical Society 84 (1924),
# Supplement, pp. 731-734, table on p. 734 (archive.org item
# monthly-notices-of-the-royal-astronomical-society_1924_84_9, leaf n69).
# Values as printed there. Schoch recommends them for places with a very
# clear sky such as Babylon and Athens, for stars near the ecliptic, with the
# azimuth difference A between star and Sun not greater than 25 degrees. His
# definition (p. 731) is the depression of the Sun at the moment the body
# rises (morning first) or sets (evening last), refraction ignored, as for
# the planets. Values between two rows are interpolated linearly in
# magnitude. The table has no row fainter than +3.0 or brighter than -3.0.
SCHOCH_1924_STAR_ARCUS_VISIONIS_DEG = (
    (-3.0, 5.8, 6.5),
    (-2.0, 7.0, 8.0),
    (-1.0, 8.5, 9.5),
    (0.0, 9.5, 10.5),
    (1.0, 10.5, 11.5),
    (2.0, 12.5, 13.5),
    (3.0, 15.0, 16.0),
)
# Stars fainter than this catalogue magnitude are unsupported in Arcus
# visionis mode, because the table ends there.
SCHOCH_1924_STAR_FAINTEST_MAGNITUDE = 3.0
SCHOCH_1924_STAR_BRIGHTEST_MAGNITUDE = -3.0
# Schoch's azimuth condition. An event with a larger azimuth difference
# between star and Sun is still computed and carries a flag.
SCHOCH_1924_STAR_AZIMUTH_LIMIT_DEG = 25.0

_FIXSTAR_MAGNITUDES = {}


def fixstar_catalogue_magnitude(code):
    """The star's visual magnitude from the Swiss catalogue, or None when unknown."""
    code = str(code or '').strip().lstrip(',')
    if not code:
        return None
    if code in _FIXSTAR_MAGNITUDES:
        return _FIXSTAR_MAGNITUDES[code]
    try:
        ret, _name, mag, _serr = astrology.swe_fixstar_mag(',' + code)
    except Exception:
        return None
    if astrology.signed_swe_ret(ret) is None or astrology.signed_swe_ret(ret) < 0:
        return None
    if isinstance(mag, (tuple, list)):
        mag = mag[0] if mag else None
    try:
        mag = float(mag)
    except Exception:
        return None
    # Only successful lookups are kept, so a call before the ephemeris path
    # is set does not stick.
    _FIXSTAR_MAGNITUDES[code] = mag
    return mag


def schoch_1924_star_arcus_visionis_deg(magnitude, code):
    """Interpolated Schoch 1924 arcus visionis for a star magnitude and MF or EL, or None."""
    if magnitude is None:
        return None
    magnitude = float(magnitude)
    if magnitude > SCHOCH_1924_STAR_FAINTEST_MAGNITUDE or magnitude < SCHOCH_1924_STAR_BRIGHTEST_MAGNITUDE:
        return None
    column = 1 if code == 'EL' else 2 if code == 'MF' else None
    if column is None:
        return None
    rows = SCHOCH_1924_STAR_ARCUS_VISIONIS_DEG
    for lower, upper in zip(rows, rows[1:]):
        if lower[0] <= magnitude <= upper[0]:
            fraction = (magnitude - lower[0]) / (upper[0] - lower[0])
            return float(lower[column] + fraction * (upper[column] - lower[column]))
    return None


def fixstar_heliacal_capability(code, mode):
    """'supported' or 'unsupported(reason)' for a fixed star's heliacal events in a mode."""
    mode = _normalize_phasis_mode(mode)
    magnitude = fixstar_catalogue_magnitude(code)
    if magnitude is None:
        return 'unsupported(unknown_fixed_star)'
    if mode == PHASIS_MODE_SIMPLE_SWEP:
        return 'supported'
    if magnitude >= FIXSTAR_MAGNITUDE_MISSING_MIN:
        return 'unsupported(no_catalogue_magnitude)'
    if mode == PHASIS_MODE_ARCUS_VISIONIS:
        if magnitude > SCHOCH_1924_STAR_FAINTEST_MAGNITUDE:
            return 'unsupported(fainter_than_schoch_1924_table)'
        if magnitude < SCHOCH_1924_STAR_BRIGHTEST_MAGNITUDE:
            return 'unsupported(brighter_than_schoch_1924_table)'
    return 'supported'


def _true_obliquity_deg(jd_ut):
    _ret, nut, _serr = swe_calc_ut_ex(float(jd_ut), astrology.SE_ECL_NUT, astrology.SEFLG_SWIEPH)
    return float(nut[0])


def _ecliptic_longitude_on_east_horizon(armc_deg, lat_deg, eps_deg):
    """The ecliptic longitude rising in the east for a sidereal angle (ARMC)."""
    theta = math.radians(armc_deg)
    phi = math.radians(lat_deg)
    eps = math.radians(eps_deg)
    lon = math.degrees(math.atan2(
        math.cos(theta),
        -(math.sin(theta) * math.cos(eps) + math.tan(phi) * math.sin(eps)),
    ))
    return lon % 360.0


def fixstar_horizon_longitude(jd_ut, star_code, lat_deg, horizon):
    """The star's co-rising (horizon 'rise') or co-setting ('set') ecliptic degree.

    None when the star is unknown or never rises or never sets at the latitude.
    """
    equ = _fixstar_equatorial(jd_ut, star_code)
    if equ is None:
        return None
    ra_deg, dec_deg = equ
    if abs(float(lat_deg)) >= 90.0:
        return None
    cos_h0 = -math.tan(math.radians(lat_deg)) * math.tan(math.radians(dec_deg))
    if cos_h0 <= -1.0 or cos_h0 >= 1.0:
        return None
    semi_arc = math.degrees(math.acos(cos_h0))
    eps = _true_obliquity_deg(jd_ut)
    if horizon == _FIXSTAR_HORIZON_RISE:
        return _ecliptic_longitude_on_east_horizon(ra_deg - semi_arc, lat_deg, eps)
    rising = _ecliptic_longitude_on_east_horizon(ra_deg + semi_arc, lat_deg, eps)
    return (rising + 180.0) % 360.0


def _sun_offset_from_horizon_degree(jd_ut, star_code, lat_deg, horizon, offset_deg):
    """Signed Sun longitude minus (horizon degree plus offset), in (-180, 180]."""
    degree = fixstar_horizon_longitude(jd_ut, star_code, lat_deg, horizon)
    if degree is None:
        return None
    sun_lon = ecl_coords(float(jd_ut), astrology.SE_SUN)[0]
    return ((sun_lon - degree - offset_deg + 180.0) % 360.0) - 180.0


def _fixstar_sun_crossing_near(jd_guess, star_code, lat_deg, horizon, offset_deg):
    """The Sun's crossing of the horizon degree plus offset nearest jd_guess, or None.

    The iteration steps by the signed longitude difference over the Sun's
    mean motion. The Sun's true motion differs from the mean by less than 4
    percent, so each step cuts the error by a factor of 25 or more.
    """
    jd = float(jd_guess)
    for _ in range(20):
        diff = _sun_offset_from_horizon_degree(jd, star_code, lat_deg, horizon, offset_deg)
        if diff is None:
            return None
        if abs(diff) < _FIXSTAR_CROSSING_TOLERANCE_DEG:
            return jd
        jd -= diff / _SUN_MEAN_MOTION_DEG_PER_DAY
    return jd


def fixstar_sun_crossings(star_code, lat_deg, horizon, offset_deg, start_jd, end_jd):
    """The Sun's crossings of a star's horizon degree plus offset in [start_jd, end_jd).

    The first crossing is found from start_jd and each later one from the
    previous one plus a tropical year, so the same start gives the same
    crossings.
    """
    start_jd = float(start_jd)
    end_jd = float(end_jd)
    diff = _sun_offset_from_horizon_degree(start_jd, star_code, lat_deg, horizon, offset_deg)
    if diff is None:
        return ()
    guess = start_jd + ((-diff) % 360.0) / _SUN_MEAN_MOTION_DEG_PER_DAY
    found = []
    crossing = _fixstar_sun_crossing_near(guess, star_code, lat_deg, horizon, offset_deg)
    if crossing is not None and crossing < start_jd:
        crossing = _fixstar_sun_crossing_near(
            crossing + FIXSTAR_TROPICAL_YEAR_DAYS, star_code, lat_deg, horizon, offset_deg,
        )
    while crossing is not None and crossing < end_jd:
        if crossing >= start_jd:
            found.append(float(crossing))
        crossing = _fixstar_sun_crossing_near(
            crossing + FIXSTAR_TROPICAL_YEAR_DAYS, star_code, lat_deg, horizon, offset_deg,
        )
    return tuple(found)


def _fixstar_event_base(star_code, code, event_jd, method, label, mode):
    return {
        'fixstar_code': star_code,
        'code': code,
        'event_type': int(SWEP_HELIOCAL_EVENT_TYPES.get(code, 0)),
        'event_jd': float(event_jd),
        'optimum_jd': None,
        'end_jd': None,
        'duration_minutes': None,
        'retflag': 0,
        'serr': '',
        'atmospheric_extinction': None,
        'heliacal_method': method,
        'heliacal_method_label': mtexts.txts.get(label, label),
        'phasis_mode': mode,
        'phasis_mode_label': phasis_mode_label(mode),
    }


def _fixstar_horizon_for_code(code):
    return _FIXSTAR_HORIZON_RISE if code == 'MF' else _FIXSTAR_HORIZON_SET


def fixstar_hellenistic_events(star_code, lat_deg, code, start_jd, end_jd):
    """Hellenistic MF or EL events of a star with event_jd in [start_jd, end_jd)."""
    if code not in ('MF', 'EL'):
        return []
    horizon = _fixstar_horizon_for_code(code)
    offset = PHASIS_CLASSICAL_ELONGATION_DEG if code == 'MF' else -PHASIS_CLASSICAL_ELONGATION_DEG
    events = []
    for jd in fixstar_sun_crossings(star_code, lat_deg, horizon, offset, start_jd, end_jd):
        event = _fixstar_event_base(
            star_code, code, jd,
            HELIACAL_METHOD_HELLENISTIC, 'Hellenistic 15 degrees', PHASIS_MODE_HELLENISTIC,
        )
        event['heliacal_threshold_deg'] = float(PHASIS_CLASSICAL_ELONGATION_DEG)
        event['heliacal_horizon_longitude'] = fixstar_horizon_longitude(jd, star_code, lat_deg, horizon)
        events.append(event)
    return events


def _local_day_anchor(chrt, y, m, d, offset, calflag):
    yy, mm, dd = _ymd_plus_days_local(y, m, d, offset, calflag)
    return _jd_ut_from_local_noon(chrt, yy, mm, dd, calflag)


def _local_day_count(chrt, first_jd, last_jd):
    """Local dates of last_jd minus first_jd, in whole days."""
    y, m, d, calflag = _local_date_tuple(chrt, float(first_jd))
    y1, m1, d1, _ = _local_date_tuple(chrt, float(last_jd))
    return int(round(
        astrology.swe_julday(y1, m1, d1, 12.0, calflag) - astrology.swe_julday(y, m, d, 12.0, calflag)
    ))


# Sidereal angle per UT day in degrees.
_SIDEREAL_DEG_PER_DAY = 360.98564736629
_SIDEREAL_DAY_DAYS = 360.0 / _SIDEREAL_DEG_PER_DAY


def _fixstar_hour_angle_event(jd_guess, star_code, lon_deg, lat_deg, event):
    """The star's geometric rise or set nearest jd_guess, or None.

    The star is on the true horizon (altitude 0, no refraction) when its
    hour angle is minus (rise) or plus (set) its semi-diurnal arc. The
    iteration recomputes the position of date and the apparent sidereal time.
    Swiss swe_rise_trans is not used for stars, because the extension passes
    the star name buffer to Swiss, which writes the full star name into it.
    """
    jd = float(jd_guess)
    for _ in range(6):
        equ = _fixstar_equatorial(jd, star_code)
        if equ is None:
            return None
        ra_deg, dec_deg = equ
        cos_h0 = -math.tan(math.radians(lat_deg)) * math.tan(math.radians(dec_deg))
        if cos_h0 <= -1.0 or cos_h0 >= 1.0:
            return None
        semi_arc = math.degrees(math.acos(cos_h0))
        target = -semi_arc if event == 'rise' else semi_arc
        hour_angle = float(astrology.swe_sidtime(jd)) * 15.0 + float(lon_deg) - ra_deg
        diff = ((target - hour_angle + 180.0) % 360.0) - 180.0
        step = diff / _SIDEREAL_DEG_PER_DAY
        jd += step
        if abs(step) < 0.1 / 86400.0:
            return jd
    return jd


def _fixstar_horizon_event_on_local_day(chrt, jd_anchor_ut, star_code, event):
    """The star's geometric rise or set belonging to one local civil day, or None."""
    lon = float(getattr(chrt.place, 'lon', 0.0))
    lat = float(getattr(chrt.place, 'lat', 0.0))
    y0, m0, d0, _calflag = _local_date_tuple(chrt, float(jd_anchor_ut))
    found = []
    for shift in (-1, 0, 1):
        event_jd = _fixstar_hour_angle_event(
            float(jd_anchor_ut) + shift * _SIDEREAL_DAY_DAYS, star_code, lon, lat, event,
        )
        if event_jd is None:
            return None
        y, m, d, _ = _local_date_tuple(chrt, event_jd)
        if (y, m, d) == (y0, m0, d0) and all(abs(event_jd - other) > 0.01 for other in found):
            found.append(event_jd)
    # A sidereal day is shorter than a solar day, so a local day holds one
    # rise or set, or rarely two. The first one is taken, as for planets.
    return min(found) if found else None


def _fixstar_arcus_sample(chrt, anchor_jd, star, horizon_event):
    """The star's rise or set on one local day with the Sun's altitude and azimuth then."""
    lon = float(getattr(chrt.place, 'lon', 0.0))
    lat = float(getattr(chrt.place, 'lat', 0.0))
    alt_m = float(getattr(chrt.place, 'altitude', 0.0))
    event_jd = _fixstar_horizon_event_on_local_day(chrt, anchor_jd, star.code, horizon_event)
    if event_jd is None:
        return None
    sun_equ = _topocentric_planet_equatorial(event_jd, astrology.SE_SUN, lon, lat, alt_m)
    if sun_equ is None:
        return None
    sun_az, sun_alt = _true_altaz_from_equatorial(event_jd, sun_equ[0], sun_equ[1], lon, lat, alt_m)
    return (float(event_jd), float(sun_alt), float(sun_az))


def _fixstar_arcus_visible(sample, threshold, horizon_event):
    """Arcus visionis predicate of a star on one day.

    The Sun stands below the horizon, its depression reaches the threshold,
    and it stands east of the meridian at a rise (morning) or west of it at a
    set (evening).
    """
    if sample is None:
        return False
    _event_jd, sun_alt, sun_az = sample
    if horizon_event == 'rise':
        side_ok = 180.0 < sun_az < 360.0
    else:
        side_ok = 0.0 < sun_az < 180.0
    return bool(side_ok and sun_alt < 0.0 and -sun_alt >= float(threshold))


def fixstar_visibility_day_test(chrt, star, mode, code):
    """The per-day predicate of a star for one code, as a function of a local-noon anchor."""
    if mode == PHASIS_MODE_ARCUS_VISIONIS:
        threshold = schoch_1924_star_arcus_visionis_deg(star.magnitude, code)
        horizon_event = 'rise' if code == 'MF' else 'set'

        def test(anchor_jd):
            sample = _fixstar_arcus_sample(chrt, anchor_jd, star, horizon_event)
            return _fixstar_arcus_visible(sample, threshold, horizon_event), sample
        return test

    is_evening = code == 'EL'

    def test(anchor_jd):
        sight = _observational_day_sight(chrt, anchor_jd, star, is_evening)
        return sight is not None, sight
    return test


def fixstar_visibility_hit(chrt, star, mode, code, anchor_jd, bound_jd):
    """The event day of one star year for MF or EL, as (local-noon anchor, sample) or None.

    The sample is the Arcus visionis horizon sample, or in Astronomical mode
    the day's (first_sight_jd, last_sight_jd).

    MF: the first visible local day from the date of anchor_jd forward to the
    date before bound_jd. EL: the last visible local day from the date of
    anchor_jd back to the date after bound_jd. Every day is tested.
    """
    test = fixstar_visibility_day_test(chrt, star, mode, code)
    y, m, d, calflag = _local_date_tuple(chrt, float(anchor_jd))
    count = abs(_local_day_count(chrt, anchor_jd, bound_jd))
    direction = 1 if code == 'MF' else -1
    for index in range(count):
        day_anchor = _local_day_anchor(chrt, y, m, d, direction * index, calflag)
        visible, sample = test(day_anchor)
        if visible:
            return day_anchor, sample
    return None


def fixstar_visibility_events(observer_key, star_code, mode, code, start_jd, end_jd):
    """Astronomical or Arcus visionis events of a star whose anchor lies in [start_jd, end_jd).

    The anchor of MF is the true cosmical rising, the anchor of EL the day
    the star sets with the Sun. The returned events can lie outside the
    anchor range: MF up to a year after its anchor, EL up to a year before.
    """
    if code not in ('MF', 'EL'):
        return []
    mode = _normalize_phasis_mode(mode)
    if fixstar_heliacal_capability(star_code, mode) != 'supported':
        return []
    magnitude = fixstar_catalogue_magnitude(star_code)
    star = FixstarVisibilityBody(star_code, magnitude)
    chrt = _HeliacalObserverChart(observer_key)
    lat = float(observer_key[1])
    alt_m = float(observer_key[2])
    horizon = _fixstar_horizon_for_code(code)
    year = FIXSTAR_TROPICAL_YEAR_DAYS
    events = []
    for anchor in fixstar_sun_crossings(star_code, lat, horizon, 0.0, start_jd, end_jd):
        bound = _fixstar_sun_crossing_near(
            anchor + (year if code == 'MF' else -year), star_code, lat, horizon, 0.0,
        )
        if bound is None:
            continue
        hit = fixstar_visibility_hit(chrt, star, mode, code, anchor, bound)
        if hit is None:
            continue
        day_anchor, sample = hit
        if mode == PHASIS_MODE_ARCUS_VISIONIS:
            event_jd, sun_alt, sun_az = sample
            event = _fixstar_event_base(
                star_code, code, event_jd,
                HELIACAL_METHOD_ARCUS_VISIONIS, 'Arcus visionis', PHASIS_MODE_ARCUS_VISIONIS,
            )
            star_equ = _fixstar_equatorial(event_jd, star_code)
            azimuth_difference = None
            if star_equ is not None:
                star_az, _star_alt = _true_altaz_from_equatorial(
                    event_jd, star_equ[0], star_equ[1], chrt.place.lon, chrt.place.lat, alt_m,
                )
                azimuth_difference = abs(((star_az - sun_az + 180.0) % 360.0) - 180.0)
            event['heliacal_arcus_visionis_deg'] = float(-sun_alt)
            event['heliacal_threshold_deg'] = float(schoch_1924_star_arcus_visionis_deg(magnitude, code))
            event['heliacal_arcus_source'] = 'schoch_1924'
            event['heliacal_star_magnitude'] = float(magnitude)
            event['heliacal_arcus_azimuth_difference_deg'] = azimuth_difference
            event['heliacal_arcus_azimuth_beyond_limit'] = bool(
                azimuth_difference is not None and azimuth_difference > SCHOCH_1924_STAR_AZIMUTH_LIMIT_DEG
            )
        else:
            # The moment of sight: first sight at dawn for MF, last sight
            # at dusk for EL.
            first_sight, last_sight = sample
            event = _fixstar_event_base(
                star_code, code, first_sight if code == 'MF' else last_sight,
                HELIACAL_METHOD_ASTRONOMICAL, 'Astronomical', PHASIS_MODE_ASTRONOMICAL,
            )
            event['atmospheric_extinction'] = kV_from_altitude(alt_m)
            event['heliacal_star_magnitude'] = float(magnitude)
        event['heliacal_star_anchor_jd'] = float(anchor)
        events.append(event)
    return events


def iter_heliacal_planet_events(chrt, ipl, start_jd, end_jd, codes=None, mode=PHASIS_MODE_ASTRONOMICAL):
    """Yield heliacal planet events using the chart's global phasis mode."""
    mode = _normalize_phasis_mode(mode)
    if mode == PHASIS_MODE_HELLENISTIC:
        yield from iter_elongation_threshold_heliacal_events(
            chrt,
            ipl,
            start_jd,
            end_jd,
            codes=codes,
            threshold_deg=PHASIS_CLASSICAL_ELONGATION_DEG,
            method=HELIACAL_METHOD_HELLENISTIC,
            method_label='Hellenistic 15 degrees',
            mode=mode,
        )
        return
    if mode == PHASIS_MODE_ARCUS_VISIONIS:
        yield from iter_arcus_visionis_heliacal_events(chrt, ipl, start_jd, end_jd, codes=codes)
        return
    if mode == PHASIS_MODE_ASTRONOMICAL:
        yield from iter_observational_heliacal_events(chrt, ipl, start_jd, end_jd, codes=codes)
        return
    for event in iter_swe_heliacal_events(chrt, ipl, start_jd, end_jd, codes=codes):
        yield _with_heliacal_method(event, HELIACAL_METHOD_SWISS, 'Swiss Ephemeris', mode=mode)
