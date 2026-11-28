# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

"""Daemon-side planispheric astrolabe geometry.

Canonical projection owner: ``astrolabe_projection`` (the wx-free stereographic
math module the desktop ``astrolabechart.AstrolabeChart`` draws with). This
service does NOT reimplement that math and does NOT import the wx frame
(``astrolabechart.py`` ``import wx``) — it lifts the *layout* arithmetic from
``AstrolabeChart.__init__`` (astrolabechart.py:137-166) and the body / ecliptic
projection from ``_draw_ecliptic`` / ``_draw_planets`` / ``_iter_visible_bodies``
(astrolabechart.py:241-275, 860-982), computing everything in a NORMALIZED
projection space (``R_eq = 1.0``) so the Canvas2D skin can scale freely.

Projection (astrolabe_projection.py): polar stereographic onto the equatorial
plane from the pole below the horizon. The visible pole is at the centre of the
diagram (the NCP for northern charts, the SCP for southern ones), MC at 12
o'clock, west to the right, east to the left, all coords (x right, y down)
relative to the centre. A southern plate is the northern plate for |lat| with
the sky reflected through the equator; its rim (``tropicCapricorn``, the outer
tropic) is the Tropic of Cancer and ``tropicCancer`` (the inner one) is the
Tropic of Capricorn.

Output shape (all radii/coords in units of ``R_eq`` unless noted):
  {
    "name": str, "lat": float, "lon": float,
    "pole": "north" | "south",                # celestial pole at the centre
    "plateLat": float,                        # latitude the tympan is drawn for (> 0)
    "obliquity": deg, "ramc": deg, "delta": deg, "eramc": deg,
    "jd": float,                              # chart moment (UT Julian day)
    "center": {"horizonOffset": ..},          # NCP→horizon-centre on screen (+y down)
    "radii": {"equator","cancer","capricorn"},
    "tympan": {
      "horizon": {cx,cy,r}, "equator": {..}, "tropicCancer": {..},
      "tropicCapricorn": {..}, "meridian": {x1,y1,x2,y2},
      "houseLines": [{house,longitude,construction,paths:[[{x,y}, ..]]}, ..],
      "almucantars": [{alt,cx,cy,r}, ..],      # altitude circles every 5°
      "azimuths": [{az,cx,cy,r,toZenith}, ..], # great circles through the zenith, every 5°
      "azimuthStop": {alt,cx,cy,r},            # where azimuths off 15° bearings stop (85°)
      "hourLines": [{hour,period,paths:[[{x,y}, ..]]}, ..],  # unequal hours, day and night
    },
    "rete": {
      "ecliptic": {cx,cy,r},                   # eccentric gold circle
      "signBoundaries": [{sign,x,y}, ..],      # 12 cusp points on the ecliptic
      "signGlyphLabels": [{sign,glyph,x,y}, ..],
      "stars": [{name,nom,ra,decl,x,y}, ..],   # bright-star pointers
    },
    "bodies": [{id,glyph,color,ra,decl,lon,
                sphere:{x,y}, ecliptic:{x,y}, above:bool, isSun:bool}, ..],
  }
"""
from __future__ import annotations

import datetime
import copy
import math
import sys
import threading
import time
from pathlib import Path
from typing import Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import arabicparts
import astrology
import astrolabe_projection as proj  # wx-free stereographic math
from webapp.daemon import astrolabe_plate_lines as plate_lines
from webapp.daemon import polar_azimuthal_service
from webapp.daemon.astrolabe_contacts import contact_orb_deg, rete_contact_arcs, rete_contacts
from webapp.daemon.astrolabe_rete_facts import epoch_parts_due
from webapp.daemon.astrolabe_house_geometry import CONSTRUCTIONS, RAMC_FREE, house_paths
import chart as chart_mod
import common
import fixstars
import fortune
import houses
import planets
import untimed_chart
import util
import dateformat
import mtexts
import pd_point_selection
import pdsinchart
import symbolic_time
import primdirs
from primdirs import PrimDirs
from engine import pd_in_chart, symbolic_projection
from webapp.daemon.astrolabe_pd_geometry import (
    attach_display_loci, build_focus as build_pd_focus, build_overlay as build_pd_overlay,
    build_significators as build_pd_significators,
)
from webapp.daemon.chart_service import chart_snapshot_service
from webapp.daemon.display_palette import (
    minor_dignity_display_facts,
    chart_body_color_role,
    effective_display_options,
    sign_color_role,
)
from webapp.daemon.directions_service import _prom_label, _sig_label
from webapp.daemon.surveil_service import format_zodiac_position
from webapp.daemon.primdir_points import primdir_point_glyph
from webapp.frontend.scripts import export_chart_json

_DEG = math.pi / 180.0

# Normalized projection: every circle/point is expressed in units of R_eq, so
# the skin chooses the on-screen scale. Matches astrolabechart's R_eq-relative
# proj.* outputs (astrolabe_projection returns coords already divided by R_eq
# when R_eq=1.0).
_R_EQ = 1.0

# Plate projections. Stereographic is the classical planispheric astrolabe;
# polar equidistant is Blackwell's PA (see polar_azimuthal_service).
PROJECTION_STEREOGRAPHIC = "stereographic"
PROJECTION_POLAR_EQUIDISTANT = "polarEquidistant"
PROJECTIONS = (PROJECTION_STEREOGRAPHIC, PROJECTION_POLAR_EQUIDISTANT)

# Circle palette — verbatim port of astrolabechart.py:28-30, used for the
# Equator / Horizon / Ecliptic text-label colours the daemon ships.
_CLR_HORIZON = (62, 130, 196)
_CLR_ECLIPTIC = (198, 138, 34)
_CLR_EQUATOR = (120, 130, 145)

# Atmospheric sky color ramp — directed Sun altitude (deg) -> RGB. Verbatim port
# of astrolabechart._SKY_STOPS (astrolabechart.py:33-37) so the React skin paints
# the same sun-altitude-driven sky/ground the desktop renderer does.
_SKY_STOPS = [
    (30, (136, 180, 220)), (10, (120, 168, 212)), (0, (232, 150, 90)),
    (-3, (188, 96, 96)), (-6, (92, 80, 128)), (-12, (36, 44, 88)),
    (-18, (14, 18, 40)), (-90, (6, 8, 18)),
]

# Window (years of life either side of the rete arc) within which a primary
# direction is listed in the nearby-events overlay. Mirrors
# _AstrolabeStepper.NEARBY_PD_WINDOW_YEARS (morin.py:19307).
_NEARBY_PD_WINDOW_YEARS = 0.5


def _sky_color_for_altitude(alt_deg):
    """Interpolate sky RGB from directed Sun altitude.

    Verbatim port of astrolabechart._sky_color_for_altitude
    (astrolabechart.py:40-50).
    """
    if alt_deg >= _SKY_STOPS[0][0]:
        return _SKY_STOPS[0][1]
    for i in range(len(_SKY_STOPS) - 1):
        a1, c1 = _SKY_STOPS[i]
        a2, c2 = _SKY_STOPS[i + 1]
        if a1 >= alt_deg >= a2:
            t = (a1 - alt_deg) / max(a1 - a2, 1e-9)
            return tuple(int(c1[j] + (c2[j] - c1[j]) * t) for j in range(3))
    return _SKY_STOPS[-1][1]


def _pd_years_per_degree(options):
    """Years of life per degree of directed arc for the active PD key.

    Inlined port of chart_context_view._pd_years_per_degree
    (chart_context_view.py:96-108); that module imports chart_context which
    pulls in wx transitively, so the daemon ports the tiny arithmetic here.
    """
    if options is None:
        return 1.0
    if getattr(options, "pdkeydyn", False):
        coeff = PrimDirs.staticData[PrimDirs.NAIBOD][PrimDirs.COEFF]
        return coeff if coeff > 0.0 else 1.0
    if options.pdkeys == PrimDirs.CUSTOMER:
        deg_per_year = options.pdkeydeg + options.pdkeymin / 60.0 + options.pdkeysec / 3600.0
        if deg_per_year <= 0.0:
            return 1.0
        return 1.0 / deg_per_year
    coeff = PrimDirs.staticData[options.pdkeys][PrimDirs.COEFF]
    return coeff if coeff > 0.0 else 1.0


def _directed_sun_altitude(chrt, latitude, eramc):
    """Altitude (deg) of the Sun at the current rete orientation.

    Verbatim port of AstrolabeChart._directed_sun_altitude
    (astrolabechart.py:343-355).
    """
    return _directed_sun_horizontal(chrt, latitude, eramc)[0]


def _directed_sun_horizontal(chrt, latitude, eramc):
    """True (unrefracted) altitude and azimuth (deg, from north through east)
    of the Sun at the current rete orientation. RA/declination are the
    tropical equatorial ones in every zodiac (planets.Planet), so sidereal
    charts get the same sky."""
    sun = chrt.planets.planets[astrology.SE_SUN]
    if sun is None:
        return 0.0, 180.0
    return _sun_horizontal(sun.dataEqu[planets.Planet.RAEQU], sun.dataEqu[planets.Planet.DECLEQU], latitude, eramc)


def _sun_horizontal(ra, dec, latitude, eramc):
    """``_directed_sun_horizontal`` for the Sun at (``ra``, ``dec``)."""
    ha = (eramc - ra) * _DEG
    dec_rad = dec * _DEG
    lat_rad = latitude * _DEG
    sin_alt = (math.sin(lat_rad) * math.sin(dec_rad)
               + math.cos(lat_rad) * math.cos(dec_rad) * math.cos(ha))
    east = -math.cos(dec_rad) * math.sin(ha)
    north = (math.sin(dec_rad) * math.cos(lat_rad)
             - math.cos(dec_rad) * math.cos(ha) * math.sin(lat_rad))
    altitude = math.degrees(math.asin(max(-1.0, min(1.0, sin_alt))))
    return altitude, math.degrees(math.atan2(east, north)) % 360.0


def _rgb_to_hex(rgb) -> str:
    try:
        r, g, b = int(rgb[0]), int(rgb[1]), int(rgb[2])
    except Exception:
        return "#cdcdd1"
    return f"#{max(0, min(255, r)):02x}{max(0, min(255, g)):02x}{max(0, min(255, b)):02x}"


def _body_color_hex(chrt, options, body_id) -> str:
    """Mirror AstrolabeChart._get_body_color (astrolabechart.py:195-208)."""
    if body_id == common.CHART_OBJECT_FORTUNE:
        if getattr(options, "useplanetcolors", False):
            idx = min(astrology.SE_PLUTO + 2, len(options.clrindividual) - 1)
            return _rgb_to_hex(options.clrindividual[idx])
        return _rgb_to_hex(options.clrperegrin)
    if getattr(options, "useplanetcolors", False):
        idx = min(common.common.get_planet_color_index(body_id), len(options.clrindividual) - 1)
        return _rgb_to_hex(options.clrindividual[idx])
    if body_id == astrology.SE_CHIRON:
        return _rgb_to_hex(options.clrperegrin)
    try:
        from .display_palette import chart_dignity_color

        return _rgb_to_hex(chart_dignity_color(chrt, options, body_id))
    except Exception:
        return _rgb_to_hex(options.clrperegrin)


_ASTROLABE_STAR_CACHE: dict[tuple, list] = {}
_ASTROLABE_STAR_CACHE_SIZE = 8
# Chart time (the plate follows its chart's own moment): star-field epoch grid.
CHART_TIME_STAR_EPOCH_DAYS = 30.0
# Mean sidereal day in minutes of civil time (23 h 56 min 4.09 s).
_SIDEREAL_DAY_MINUTES = 1436.068174
ASTROLABE_MAX_STARS = 200  # FixStarSelectionModel.MAX_SELECTED (fixstarsdlg.py:118)
# Star field drawn by the "Show fixed stars" layer: the Settings list, the
# classic bright rete stars, or the whole Swiss Ephemeris catalogue. Catalogue
# fields hold real stars only; deep-sky objects and reference points appear
# when the Settings list or Marked stars name them.
STAR_FIELDS = ("settings", "bright", "catalogue")
BRIGHT_STAR_MAGNITUDE = 2.5


_STAR_CATALOGUE_FACTS: Optional[tuple[int, dict[str, float], tuple]] = None


def _star_catalogue_facts() -> tuple[dict[str, float], tuple]:
    """Magnitudes and real-star codes, cached per catalogue read."""
    global _STAR_CATALOGUE_FACTS
    from webapp.daemon.options_service import _read_fixstar_catalog

    catalog = _read_fixstar_catalog()
    if _STAR_CATALOGUE_FACTS is None or _STAR_CATALOGUE_FACTS[0] != id(catalog):
        mags = {
            str(row["code"]): float(row["mag"])
            for row in catalog if row.get("code") and row.get("mag") is not None
        }
        stars = tuple(
            (str(row["code"]), row.get("mag"))
            for row in catalog if row.get("code") and row.get("kind") == "star"
        )
        _STAR_CATALOGUE_FACTS = (id(catalog), mags, stars)
    return _STAR_CATALOGUE_FACTS[1], _STAR_CATALOGUE_FACTS[2]


def star_magnitudes() -> dict[str, float]:
    """Visual magnitude per catalogue code that has a real one."""
    return _star_catalogue_facts()[0]


def star_field_codes(field: str) -> Optional[tuple[str, ...]]:
    """Codes for a star field; ``None`` is the chart's Settings list."""
    if field == "bright":
        return tuple(sorted(
            code for code, mag in _star_catalogue_facts()[1]
            if mag is not None and mag < BRIGHT_STAR_MAGNITUDE
        ))
    if field == "catalogue":
        return tuple(sorted(code for code, _mag in _star_catalogue_facts()[1]))
    return None


def normalized_star_codes(codes) -> tuple[str, ...]:
    """Astrolabe-only star selection: catalogue codes, deduplicated, capped."""
    from webapp.daemon.options_service import _read_fixstar_catalog

    valid = {str(row["code"]) for row in _read_fixstar_catalog() if row.get("code")}
    out: list[str] = []
    for code in codes or ():
        code = str(code).strip()
        if code in valid and code not in out:
            out.append(code)
        if len(out) >= ASTROLABE_MAX_STARS:
            break
    return tuple(out)


def chart_time_star_epoch(jd: float) -> float:
    """The star-field epoch for a chart-time plate: the chart's JD on a
    ``CHART_TIME_STAR_EPOCH_DAYS`` grid, so stepping the chart by days reuses
    one catalogue computation. Over the bucket a star's apparent place moves by
    a few arc seconds of precession and aberration, far below a plate pixel."""
    step = CHART_TIME_STAR_EPOCH_DAYS
    return round(float(jd) / step) * step


_EPOCH_OBLIQUITY: dict[float, float] = {}


def plate_zodiac(chrt, epoch_jd: Optional[float] = None) -> tuple[float, float]:
    """(obliquity, ayanamsha) the plate furniture is drawn at: the zodiac
    (ecliptic, ring, ticks, signs, terms and decans), the tropics, the hour
    lines and the star rows. PD time (``epoch_jd`` None): the chart's own.
    Chart time: the star epoch's (``chart_time_star_epoch``), so every moment
    of one epoch has the same rigid furniture, which the frontend turns. Half
    an epoch from its date the true values have moved by at most ~0.6"
    (obliquity) and ~3.3" (effective ayanamsha): thousandths of a plate pixel.
    Bodies, houses and angles keep the chart's own values."""
    if epoch_jd is None:
        return float(chrt.obl[0]), float(getattr(chrt, "ayanamsha_offset", 0.0) or 0.0)
    epoch_jd = float(epoch_jd)
    obliquity = _EPOCH_OBLIQUITY.get(epoch_jd)
    if obliquity is None:
        # As chart.Chart computes its own: true obliquity, ephemeris time.
        _serr, obl = astrology.swe_calc(epoch_jd + astrology.swe_deltat(epoch_jd), astrology.SE_ECL_NUT, 0)
        if len(_EPOCH_OBLIQUITY) >= 64:
            _EPOCH_OBLIQUITY.pop(next(iter(_EPOCH_OBLIQUITY)))
        obliquity = _EPOCH_OBLIQUITY[epoch_jd] = float(obl[0])
    index = int(getattr(chrt.options, "ayanamsha", 0) or 0)
    ayanamsha = float(astrology.effective_ayanamsha_ut(epoch_jd, index)) if index else 0.0
    return obliquity, ayanamsha


def astrolabe_star_rows(chrt, star_codes: Optional[tuple[str, ...]], *, epoch_jd: Optional[float] = None) -> list:
    """FixStars rows for the astrolabe.

    ``None`` follows the chart's own fixed-star selection; a tuple is the
    astrolabe's independent selection, computed by the same FixStars engine at
    the chart moment (or ``epoch_jd``, chart_time_star_epoch) and zodiac. The
    rete arc does not move stars, so rows are cached across drag steps.
    """
    if star_codes is None:
        return list(getattr(getattr(chrt, "fixstars", None), "data", None) or ())
    if not star_codes:
        return []
    common.ensure_swe_ready()
    _pflag, _hflag, fsflag, _astflag = chrt._zodiac_flags()
    # On the epoch's grid: the epoch's obliquity and ayanamsha (plate_zodiac).
    obliquity, ayanamsha = plate_zodiac(chrt, epoch_jd)
    key = (
        float(chrt.time.jd if epoch_jd is None else epoch_jd), int(fsflag), obliquity, ayanamsha, star_codes,
    )
    rows = _ASTROLABE_STAR_CACHE.get(key)
    if rows is None:
        swiss_codes = tuple(code for code in star_codes if not code.startswith("HIP "))
        rows = fixstars.FixStars(
            key[0], key[1], {code: 0.0 for code in swiss_codes}, key[2], key[3],
        ).data
        if len(swiss_codes) != len(star_codes):
            from webapp.daemon.astrolabe_asterisms import fallback_star_rows

            rows.extend(fallback_star_rows(
                (code for code in star_codes if code.startswith("HIP ")),
                jd=key[0], obliquity=key[2], ayanamsha=key[3],
            ))
        if len(_ASTROLABE_STAR_CACHE) >= _ASTROLABE_STAR_CACHE_SIZE:
            _ASTROLABE_STAR_CACHE.pop(next(iter(_ASTROLABE_STAR_CACHE)))
        _ASTROLABE_STAR_CACHE[key] = rows
    return list(rows)


def _star_display_name(row, opts) -> str:
    code = str(row[fixstars.FixStars.NOMNAME])
    return str(astrology.display_fixstar_name(code, opts, row[fixstars.FixStars.NAME]))


def star_facts(row, opts) -> dict:
    """Magnitude and Settings-list membership; the skin picks labels from these."""
    code = str(row[fixstars.FixStars.NOMNAME])
    mag = star_magnitudes().get(code)
    return {
        "mag": None if mag is None else round(mag, 2),
        "inSettings": code in (getattr(opts, "fixstars", None) or {}),
    }


def _rete_stars(rows, opts, eramc, pole, obliquity) -> list:
    """The stereographic rete's star pointers for FixStars ``rows``."""
    r_capricorn = proj.tropic_capricorn_radius(obliquity, _R_EQ)
    out = []
    for row in rows:
        try:
            name = _star_display_name(row, opts)
            nom = row[fixstars.FixStars.NOMNAME]
            ra = float(row[fixstars.FixStars.RA])
            decl = float(row[fixstars.FixStars.DECL])
            lon = float(row[fixstars.FixStars.LON])
        except Exception:
            continue
        sx, sy = proj.equatorial_to_xy(ra, decl, eramc, _R_EQ, pole)
        # Cull by the TRUE outer-tropic radius (proj.tropic_capricorn_radius),
        # not a fabricated 1.25x multiplier: stars outside the outermost
        # plate circle are not on the astrolabe.
        if math.hypot(sx, sy) > r_capricorn:
            continue
        out.append({
            "name": name, "nom": nom, "ra": ra, "decl": decl, "lon": lon,
            "position": format_zodiac_position(lon),
            **star_facts(row, opts),
            "x": sx, "y": sy,
        })
    return out


def _body_name(body_id) -> str:
    """Localized hover name for an astrolabe body or the Lot of Fortune."""
    if body_id == common.CHART_OBJECT_FORTUNE:
        return mtexts.txts.get("LoF", "LoF")
    return common.common.get_planet_name(body_id)


def _tropical(chrt, lon: float) -> float:
    """Chart-zodiac longitude -> tropical (sidereal charts store sidereal)."""
    return util.to_tropical_lon(float(lon), float(getattr(chrt, "ayanamsha_offset", 0.0) or 0.0))


def _division_segments(opts) -> tuple[list, list]:
    """The active terms and decans as ``(sign, index, ruler, start, end)``."""
    def active(rows, selected):
        rows = rows or []
        idx = int(selected or 0)
        return rows[idx] if 0 <= idx < len(rows) else (rows[0] if rows else [])

    terms = []
    for sign, segments in enumerate(active(getattr(opts, "terms", None), getattr(opts, "selterm", 0))[:12]):
        cursor = sign * 30.0
        for index, segment in enumerate((segments or [])[:5]):
            try:
                pid, span = int(segment[0]), float(segment[1])
            except Exception:
                continue
            terms.append((sign, index, pid, cursor, cursor + span))
            cursor += span
    decans = []
    for sign, rulers in enumerate(active(getattr(opts, "decans", None), getattr(opts, "seldecan", 0))[:12]):
        for index, pid in enumerate((rulers or [])[:3]):
            try:
                start = sign * 30.0 + index * 10.0
                decans.append((sign, index, int(pid), start, start + 10.0))
            except Exception:
                continue
    return terms, decans


def division_rulers(chrt, opts) -> dict[str, dict]:
    """Each term and decan ruler's ink at the chart's moment, by planet id:
    its dignity colour follows the ruler's own place, so it is a fact of the
    moment (astrolabe_rete_facts.py), unlike the divisions' geometry."""
    terms, decans = _division_segments(opts)
    out: dict[str, dict] = {}
    for _sign, _index, pid, _start, _end in (*terms, *decans):
        if str(pid) in out:
            continue
        color = _body_color_hex(chrt, opts, pid)
        out[str(pid)] = {
            "color": color,
            "colorRole": chart_body_color_role(
                opts, chrt, pid, is_fortune=pid == common.CHART_OBJECT_FORTUNE, resolved_color=color,
            ),
        }
    return out


def _zodiac_divisions(chrt, opts, place) -> dict:
    """Active term and decan (face) divisions in chart-zodiac longitude.

    ``place(lon)`` projects a chart-zodiac degree on the ecliptic; the skin
    only draws. Each entry starts at its boundary; index 0 shares the sign
    boundary the zodiac band already engraves. ``rulers`` holds each ruler's
    ink, which every entry repeats.
    """
    rulers = division_rulers(chrt, opts)

    def entry(sign: int, index: int, pid: int, start: float, end: float) -> dict:
        try:
            glyph = common.common.get_planet_glyph(pid) or ""
        except Exception:
            glyph = ""
        return {
            "sign": sign,
            "index": index,
            "start": start,
            "end": end,
            "planetId": pid,
            "glyph": glyph,
            **rulers[str(pid)],
            "boundary": place(start),
            "mid": place((start + end) / 2.0),
        }

    terms, decans = _division_segments(opts)
    return {
        "terms": [entry(*segment) for segment in terms],
        "decans": [entry(*segment) for segment in decans],
        "rulers": rulers,
        # The chart wheel's subdivision ink: ruler colours, or the sign colour.
        "inheritPlanetColors": bool(getattr(opts, "useplanetcolorsforsubdivisions", True)),
    }


def _polar_ecliptic_place(eramc: float, obliquity: float, ayanamsha: float):
    """Polar plate point and unit tangent (increasing longitude) of a
    chart-zodiac degree, for ticks drawn across the ecliptic path, on the
    plate's zodiac (``plate_zodiac``)."""
    def at(lon: float) -> tuple[float, float]:
        ra, dec = polar_azimuthal_service.ecliptic_to_equatorial(
            util.to_tropical_lon(float(lon), ayanamsha), 0.0, obliquity)
        return polar_azimuthal_service.project(eramc - ra, dec)

    def place(lon: float) -> dict:
        x, y = at(lon)
        bx, by = at(lon - 0.25)
        ax, ay = at(lon + 0.25)
        d = math.hypot(ax - bx, ay - by) or 1.0
        return {"x": x, "y": y, "tx": (ax - bx) / d, "ty": (ay - by) / d}

    return place


# The last few house-line sets, by every input of their geometry. Spatial and
# time systems stand on the radix RAMC, so every rete step of a radix asks for
# the same set (zodiacal meridians turn with the arc and rarely repeat); the
# systems fixed on the plate (``house_lines_fixed``) stand on no moment at all,
# so every chart-time step of a place asks for the same set too.
_HOUSE_LINES_KEPT = 8
_house_lines_kept: "dict[tuple, list[dict]]" = {}
# Placidus falls back to Porphyry inside the polar circle (and may fail to
# converge just outside it), and near it the semi-arc curves of Placidus and
# Topocentric end between their samples, where the moment's cusp vertex would
# lengthen them: both are fixed only well clear of it, at any obliquity.
_SEMIARC_FIXED_LATITUDE = 64.0


def house_lines_fixed(system: str, latitude: float) -> bool:
    """Whether a system's lines are the same curves on the plate at every
    moment of a place (``astrolabe_house_geometry.RAMC_FREE``): a chart-time
    step never builds or ships them (astrolabe_rete_facts.py)."""
    if system in ("P", "T"):
        return abs(float(latitude)) < _SEMIARC_FIXED_LATITUDE
    return system in RAMC_FREE


def _house_lines(chrt, ramc, R_eq, eramc=None, pole=1, *, project_equatorial=None, plate_obliquity=None):
    """Project the selected system's radix house boundaries.

    Spatial and time systems are the radix mundane frame: fixed on the plate at
    the radix RAMC. Zodiacal cusps are ecliptic degrees, so their meridians are
    rete objects and turn with the directed RAMC, staying on their degrees.
    Systems fixed on the plate at every moment (``house_lines_fixed``) are
    drawn at RAMC 0 (the plate is drawn relative to the RAMC), clipped to the
    plate's rim (``plate_obliquity``), without the moment's cusp vertex, so
    their paths depend only on the place and the plate.
    A set already projected for the same inputs is reused: each line is a new
    dict sharing the kept (read-only) paths.
    """
    eramc = ramc if eramc is None else eramc
    system = getattr(chrt.houses, "ui_hsys", chrt.houses.hsys)
    if system in houses.Houses.NO_CUSP_SYSTEMS:
        return []
    if system in ("P", "K"):
        # Match the existing engine's Porphyry fallback at polar latitudes or
        # failed cusp convergence; never draw a different system over its cusps.
        status, _cusps, _angles = astrology.swe_houses_armc(
            ramc, chrt.place.lat, chrt.obl[0], ord(system),
        )
        if astrology._unwrap_1tuple(status) < 0:
            system = "O"
    numbers = range(1, houses.Houses.HOUSE_NUM + 1)
    longitudes = tuple(float(chrt.houses.cusps[house]) for house in numbers)
    tropical = tuple(_tropical(chrt, chrt.houses.cusps[house]) for house in numbers)
    fixed = house_lines_fixed(system, chrt.place.lat)
    if fixed:
        # The polar plate's lines are not clipped to a tropic.
        obliquity = float(chrt.obl[0] if plate_obliquity is None else plate_obliquity)
        line_ramc = 0.0
        key = ("fixed", system, chrt.place.lat, None if project_equatorial else obliquity, R_eq, pole,
               project_equatorial)
    else:
        obliquity = chrt.obl[0]
        line_ramc = eramc if CONSTRUCTIONS[system] == "zodiacal-meridians" else ramc
        key = (system, longitudes, tropical, chrt.place.lat, obliquity, line_ramc, R_eq, pole, project_equatorial)
    kept = _house_lines_kept.pop(key, None)
    if kept is None:
        kept = [
            {
                "house": house,
                "longitude": longitudes[house - 1],
                "construction": CONSTRUCTIONS[system],
                "paths": [
                    [{"x": round(x, 8), "y": round(y, 8)} for x, y in path]
                    for path in house_paths(
                        system, house, tropical[house - 1], chrt.place.lat, obliquity, line_ramc, R_eq, pole,
                        project_equatorial=project_equatorial, cusp_vertex=not fixed,
                    )
                ],
            }
            for house in numbers
        ]
        while len(_house_lines_kept) >= _HOUSE_LINES_KEPT:
            _house_lines_kept.pop(next(iter(_house_lines_kept)))
    _house_lines_kept[key] = kept
    return [{**line, "longitude": longitudes[line["house"] - 1]} for line in kept]


# Angle marks on the turned rete: id, short label key, hover name key.
_ANGLE_POINTS = (
    ("angle:asc", "Asc", "Asc"),
    ("angle:dsc", "Dsc", "Desc"),
    ("angle:mc", "MC", "MC"),
    ("angle:ic", "IC", "IC"),
)


def _angle_points(chrt, eramc, obliquity, latitude, R_eq, pole=1):
    """Where the turned ecliptic meets the horizon (Asc/Dsc) and the meridian
    (MC/IC): the directed angles of the current rete arc, on the ecliptic."""
    asc = polar_azimuthal_service.directed_asc_lon(eramc, obliquity, latitude)
    mc = polar_azimuthal_service.directed_mc_lon(eramc, obliquity)
    ayanamsha = float(getattr(chrt, "ayanamsha_offset", 0.0) or 0.0)
    out = []
    for (point_id, label_key, name_key), lon in zip(
        _ANGLE_POINTS, (asc, asc + 180.0, mc, mc + 180.0),
    ):
        lon %= 360.0
        x, y = proj.ecliptic_degree_xy(lon, obliquity, R_eq, eramc, pole)
        out.append({
            "id": point_id,
            "label": str(mtexts.txts.get(label_key, label_key)),
            "name": str(mtexts.txts.get(name_key, name_key)),
            "position": format_zodiac_position((lon - ayanamsha) % 360.0),
            "x": x,
            "y": y,
        })
    return out


def _disk_radius(chrt, body_id, sx, sy):
    """Sun/Moon apparent semi-diameter in plate units at the projected sphere
    (stereographic local scale (1 + r^2) / 2 per radian, R_eq = 1)."""
    if body_id not in (astrology.SE_SUN, astrology.SE_MOON):
        return None
    try:
        _flag, attr, _err = astrology.swe_pheno_ut(float(chrt.time.jd), int(body_id), astrology.SEFLG_SWIEPH)
        semi = math.radians(float(attr[3])) / 2.0
    except Exception:
        return None
    if not math.isfinite(semi) or semi <= 0:
        return None
    return semi * (1.0 + sx * sx + sy * sy) / 2.0


def _iter_visible_bodies(chrt, options):
    """Port of AstrolabeChart._iter_visible_bodies (astrolabechart.py:241-275).

    Yields (body_id, ra, decl, lon, glyph, color_hex) for every visible body
    plus the Lot of Fortune when enabled. ra/decl are true equatorial degrees.
    """
    obliquity = chrt.obl[0]
    for body_id in common.common.get_visible_chart_planet_ids(
        chrt, options, include_descnode=True, include_chiron=True,
    ):
        body = common.common.get_chart_planet(chrt, body_id)
        if body is None:
            continue
        glyph = common.common.get_planet_glyph(body_id)
        if not glyph:
            continue
        try:
            ra = body.dataEqu[planets.Planet.RAEQU]
            decl = body.dataEqu[planets.Planet.DECLEQU]
            lon = body.data[planets.Planet.LONG]
        except Exception:
            continue
        yield (body_id, ra, decl, lon, glyph, _body_color_hex(chrt, options, body_id))

    if getattr(options, "showlof", False) and chrt.fortune is not None:
        try:
            lon = chrt.fortune.fortune[fortune.Fortune.LON]
            fra, fdec = proj.ecl_lon_to_ra_dec(_tropical(chrt, lon), obliquity)
            yield (
                common.CHART_OBJECT_FORTUNE, fra, fdec, lon,
                common.common.fortune,
                _body_color_hex(chrt, options, common.CHART_OBJECT_FORTUNE),
            )
        except Exception:
            pass


def _pd_event_row(pds, pd, offset_years):
    """One PD-exact overlay row with daemon-resolved glyphs + prom/sig text
    fallbacks (for ids the 12-planet glyph tuple can't render).

    Shape mirrors what AstrolabeChart._getPDExactOverlayRow consumes
    (astrolabechart.py:1120-1163). Direction marker D/C and the M/Z mundane
    marker follow the wx _pdDirectionMarker / mundane_marker logic
    (astrolabechart.py:1115-1118, 1160).
    """
    return {
        "prom": int(pd.prom),
        "prom2": int(pd.prom2),
        "promasp": int(pd.promasp),
        "sig": int(pd.sig),
        "sigasp": int(pd.sigasp),
        "promGlyph": primdir_point_glyph(pd.prom),
        "prom2Glyph": primdir_point_glyph(pd.prom2),
        "sigGlyph": primdir_point_glyph(pd.sig),
        "mundane": bool(pd.mundane),
        "direct": bool(pd.direct),
        "arc": round(float(pd.arc), 6),
        # Daemon-rendered text fallbacks for non-planet promissor/significator
        # (angles, house cusps, LoF, Syzygy, terms, fixstars).
        "promText": _prom_label(pds, pd),
        "sigText": _sig_label(pds, pd),
        "offsetYears": round(float(offset_years), 4),
    }


def _pd_sky(chrt, options):
    """The radix bodies the PD rows were directed from (PD node and Moon
    parallax), for the PD overlay's rays and significator marks."""
    return pd_in_chart.pd_positions(chrt, options)


def _build_pd_directions(chrt, options):
    """Project the radix primary directions wx-free and return the
    PrimDirs object + the arc-sorted [(abs(arc), pd), ..] snap list.

    Reuses the SAME engine path the desktop stepper uses
    (_install_astrolabe_stepper, morin.py:19287-19299): the engine
    symbolic_projection PRIMARY_DIRECTIONS table. No directional math here.
    """
    try:
        abort = primdirs.AbortPD()
        projection = symbolic_projection.project_symbolic_table(
            symbolic_projection.PRIMARY_DIRECTIONS, chrt, options, abort=abort,
        )
        pds = projection.get("content")
        if pds is None or not hasattr(pds, "pds"):
            return None, []
        entries = sorted(
            [(abs(pd.arc), pd) for pd in pds.pds if pd.arc != 0],
            key=lambda item: item[0],
        )
        return pds, entries
    except Exception:
        return None, []


# Option fields that select, show or label the drawn house ring, plus save
# bookkeeping. Primary directions use the P/R/C/T geometry of their own engine;
# only Lots (whose formulas may read cusps) and the private displayed-cusp
# significator path see the ring.
_HOUSE_DISPLAY_OPTIONS = frozenset({"hsys", "housesystem", "houses", "_legacy_hashes"})


def _house_neutral_options(values: dict) -> dict:
    return {key: value for key, value in values.items() if key not in _HOUSE_DISPLAY_OPTIONS}


def _pd_lot_names(options) -> set:
    """Lots the PD table directs, in either role."""
    names = set()
    for promissor, fields in pd_point_selection.ROLE_FIELDS.items():
        if getattr(options, fields["partsEnabled"], False):
            names.update(pd_point_selection.arabic_part_names(options, promissor))
            names.add(getattr(options, fields["legacyName"], ""))
    return names


class _ReteDirectionsCache:
    """One retained PD table; the rete arc is deliberately not a cache input.

    Compare all option values, including nested/custom PD settings, rather than
    maintaining a second list of calculation options. Chart dependency objects
    are retained by identity so a rebuilt source invalidates even at the same JD.
    Capture them *after* PD construction, which materializes chart dependencies.

    Switching the drawn house system rebuilds every chart dependency object,
    but leaves the table unchanged unless a Lot moved: that switch reuses it.
    """

    def __init__(self):
        self._lock = threading.RLock()
        self._chart = None
        self._dependencies = ()
        self._source = None
        self._house = None
        self._house_inputs = None
        self._options = None
        self._result = None
        self._derived = {}

    @staticmethod
    def _state(chrt):
        dependencies = tuple(getattr(chrt, name, None) for name in (
            "time", "place", "houses", "planets", "chiron", "apogee", "fortune",
            "syzygy", "parts", "fixstars", "antiscia", "zodpars", "antzodpars",
            "asteroids", "cpd", "cpd2", "midpoints", "munfortune",
            "pd_arabic_part_prom", "pd_arabic_part_sig",
        ))
        source = (
            # Include civil date/calendar and place metadata too: PD keys can
            # use civil-year boundaries even when the UT instant is unchanged.
            tuple((key, value) for key, value in vars(chrt.time).items()
                  if isinstance(value, (str, int, float, bool, type(None)))),
            tuple((key, value) for key, value in vars(chrt.place).items()
                  if isinstance(value, (str, int, float, bool, type(None)))),
            chrt.htype, chrt.male, getattr(chrt, "nolat", False),
            tuple(chrt.obl), chrt.raequasc, chrt.ayanamsha, getattr(chrt, "ayanamsha_offset", 0),
        )
        house = (tuple(chrt.houses.cusps), chrt.houses.hsys)
        return dependencies, source, house

    @staticmethod
    def _house_switch_inputs(chrt, options):
        """What a PD table can read from the drawn houses, or None if it may
        read their cusps directly."""
        if getattr(options, "_pd_use_display_house_cusp_significators", False):
            return None
        names = _pd_lot_names(options)
        if names and getattr(chrt, "parts", None) is None:
            # The PD engine computes its directed lots on its own copy of the
            # chart; without the chart's lots a house switch cannot be shown
            # to leave them in place.
            return None
        lots = getattr(getattr(chrt, "parts", None), "parts", None) or () if names else ()
        return (
            tuple(tuple(row) for row in chrt.houses.ascmc2),
            tuple((lot[arabicparts.ArabicParts.NAME], lot[arabicparts.ArabicParts.LONG])
                  for lot in lots if lot[arabicparts.ArabicParts.NAME] in names),
        )

    def _store(self, chrt, options):
        self._derived = {}
        self._chart = chrt
        self._dependencies, self._source, self._house = self._state(chrt)
        self._house_inputs = self._house_switch_inputs(chrt, options)

    def get(self, chrt, options):
        with self._lock:
            dependencies, source, house = self._state(chrt)
            if self._chart is chrt and self._source == source:
                if (house == self._house
                        and all(a is b for a, b in zip(self._dependencies, dependencies))
                        and self._options == vars(options)):
                    return self._result
                if (house != self._house and self._house_inputs is not None
                        and self._house_switch_inputs(chrt, options) == self._house_inputs
                        and _house_neutral_options(self._options) == _house_neutral_options(vars(options))):
                    self._store(chrt, options)
                    self._options.update({key: copy.deepcopy(value) for key, value in vars(options).items()
                                          if key in _HOUSE_DISPLAY_OPTIONS})
                    return self._result
            result = _build_pd_directions(chrt, options)
            # Failed/aborted construction is retryable, never a retained table.
            if result[0] is None or getattr(getattr(result[0], "abort", None), "abort", False):
                self._chart = None
                return result
            self._store(chrt, options)
            self._options = copy.deepcopy(vars(options))
            self._result = result
            return result

    def derived(self, key, build):
        """An arc-independent value of the retained table, built once per key
        and dropped with the table (or a drawn-house switch that reuses it)."""
        with self._lock:
            if key not in self._derived:
                self._derived[key] = build()
            return self._derived[key]


def _nearby_pd_events(pds, entries, current_arc, years_per_deg):
    """PD events within +/- NEARBY window of the current rete arc, sorted by
    time offset. Mirrors _AstrolabeStepper._compute_nearby_pd_events
    (morin.py:19313-19333)."""
    if not entries or years_per_deg <= 0:
        return []
    cur_years = float(current_arc) * years_per_deg
    out = []
    for arc, pd in entries:
        pd_years = float(arc) * years_per_deg
        offset = pd_years - cur_years
        if abs(offset) <= _NEARBY_PD_WINDOW_YEARS:
            out.append(_pd_event_row(pds, pd, offset))
    out.sort(key=lambda e: e["offsetYears"])
    return out


def _snap_arcs(entries):
    """The forward-only sorted unique arcs the rete snaps to (UP/DOWN jump and
    drag-release snapping). Mirrors _AstrolabeStepper._jump_pd
    (morin.py:19381-19394)."""
    return [round(float(arc), 6) for (arc, _pd) in entries]


def _atmospheric_payload(chrt, latitude, eramc) -> dict:
    """Sun-altitude-driven sky and darkened ground for the filled plate
    (astrolabechart._draw_atmospheric, astrolabechart.py:310-456; ground =
    darkened sky, astrolabechart.py:406-409). The skin paints; nothing is
    recomputed in TypeScript. The Sun's true altitude and azimuth drive the
    frontend's physical sky; sky/ground are its flat fallback."""
    return _atmospheric_for_sun(*_directed_sun_horizontal(chrt, latitude, eramc))


def predicted_atmospheric(chrt, jd: float) -> dict:
    """The chart-time ``atmospheric`` of ``chrt``'s place, options and house
    system at UT ``jd`` without building a chart: the Sun and the RAMC as
    chart.Chart computes them (its Swiss context and flags, true obliquity,
    planets.Planet for the Sun, houses.Houses for the MC's RA), then the
    horizon transform. Two planet calculations and one house calculation;
    equal to the chart's own (tests/test_astrolabe_chart_time_step.py)."""
    from aries.astrology.ephemeris_context import EphemerisContext

    jd = float(jd)
    context = EphemerisContext.for_chart(chrt, ephe_path=common.get_ephe_path())
    with context.activate():
        common.ensure_swe_ready(getattr(chrt.options, "asteroid_ephe_path", None))
        _serr, obl = astrology.swe_calc(jd + astrology.swe_deltat(jd), astrology.SE_ECL_NUT, 0)
        pflag, hflag, _fsflag, _astflag = chrt._zodiac_flags()
        index = int(getattr(chrt.options, "ayanamsha", 0) or 0)
        offset = astrology.effective_ayanamsha_ut(jd, index) if index else 0.0
        mc = houses.Houses(
            jd, hflag, chrt.place.lat, chrt.place.lon, chrt._house_system_code(), obl[0], index, offset,
        ).ascmc2[houses.Houses.MC]
        sun = planets.Planet(jd, astrology.SE_SUN, pflag, nolat=getattr(chrt, "nolat", False), obl=obl[0])
    ra, dec = sun.dataEqu[planets.Planet.RAEQU], sun.dataEqu[planets.Planet.DECLEQU]
    return _atmospheric_for_sun(*_sun_horizontal(ra, dec, float(chrt.place.lat), mc[houses.Houses.RA]))


def _atmospheric_for_sun(sun_alt, sun_az) -> dict:
    """``_atmospheric_payload`` for the Sun at this altitude and azimuth."""
    sky_rgb = _sky_color_for_altitude(sun_alt)
    return {
        "sunAltitude": float(sun_alt),
        "sunAzimuth": float(sun_az),
        "sky": _rgb_to_hex(sky_rgb),
        "ground": _rgb_to_hex(_ground_color_for_altitude(sky_rgb, sun_alt)),
    }


# Night ground: the sky mixed this share toward black in OKLab, ramped in
# linearly through dusk so the dark earth stays clearly below the night sky.
_NIGHT_GROUND_DARKEN = 0.45
_DUSK_START_ALT = -6.0
_NIGHT_FULL_ALT = -12.0


def _srgb_to_oklab(rgb):
    def linear(c):
        c /= 255.0
        return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = (linear(float(c)) for c in rgb)
    l = (0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b) ** (1 / 3)
    m = (0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b) ** (1 / 3)
    s = (0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b) ** (1 / 3)
    return (
        0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s,
        1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s,
        0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s,
    )


def _oklab_to_srgb(lab):
    def gamma(c):
        c = max(0.0, min(1.0, c))
        return 255.0 * (12.92 * c if c <= 0.0031308 else 1.055 * c ** (1 / 2.4) - 0.055)

    L, a, b = lab
    l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3
    m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3
    s = (L - 0.0894841775 * a - 1.2914855480 * b) ** 3
    return tuple(int(round(gamma(v))) for v in (
        4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
        -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
        -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s,
    ))


def _mix_oklab(a_rgb, b_rgb, share_b):
    a, b = _srgb_to_oklab(a_rgb), _srgb_to_oklab(b_rgb)
    return _oklab_to_srgb(tuple(a[i] + (b[i] - a[i]) * share_b for i in range(3)))


def _ground_color_for_altitude(sky_rgb, sun_alt):
    """Ground below the horizon: the darkened sky (astrolabechart.py:406-409)
    by day and sunset; from Sun -6 deg it moves toward the sky mixed 45 %
    toward black, reaching it at -12 deg, so night ground never rivals the
    night sky."""
    dayness = max(0.0, min(1.0, (sun_alt + 6.0) / 12.0))
    darken = 0.18 + dayness * 0.22
    ground_rgb = tuple(int(sky_rgb[j] * (1 - darken)) for j in range(3))
    night = max(0.0, min(1.0, (_DUSK_START_ALT - sun_alt) / (_DUSK_START_ALT - _NIGHT_FULL_ALT)))
    if night <= 0.0:
        return ground_rgb
    night_ground = _mix_oklab(sky_rgb, (0, 0, 0), _NIGHT_GROUND_DARKEN)
    return _mix_oklab(ground_rgb, night_ground, night)


def wall_clock_arc(radix, now: Optional[datetime.datetime] = None) -> float:
    """Rete arc whose signified moment is the wall clock under the active PD
    key: the inverse of ``_pd_signified_jd``, clamped forward-only like every
    rete arc (a radix born in the future opens at 0)."""
    now = (now or datetime.datetime.now(datetime.timezone.utc)).astimezone(datetime.timezone.utc)
    ut = now.hour + now.minute / 60.0 + (now.second + now.microsecond / 1e6) / 3600.0
    jd = astrology.swe_julday(now.year, now.month, now.day, ut, astrology.SE_GREG_CAL)
    opts = effective_display_options(chart_snapshot_service.options)
    return max(0.0, float(pd_in_chart.arc_for_event_jd(radix, jd, opts)))


def _pd_signified_jd(radix, opts, arc_deg: float) -> float:
    """Real (signified) event JD for a direct rete arc under the active PD key.

    Inverts the engine's ``pd_in_chart.arc_for_event_jd`` (the PD-in-Chart
    stepper key), so static, custom and solar keys date the arc exactly like
    the PD list and PD-in-Chart. The arc grows monotonically with age at
    roughly 1° per year for every key, so a secant solve converges quickly.
    """
    jd0 = float(radix.time.jd)
    if arc_deg <= 0.0:
        return jd0
    year = pd_in_chart.TROPICAL_YEAR_DAYS

    def arc_at(age: float) -> float:
        return float(pd_in_chart.arc_for_event_jd(radix, jd0 + age * year, opts))

    age_a = arc_deg * float(_pd_years_per_degree(opts))
    err_a = arc_deg - arc_at(age_a)
    age_b = age_a + err_a
    for _ in range(40):
        if abs(err_a) < 1e-9:
            return jd0 + age_a * year
        err_b = arc_deg - arc_at(age_b)
        if abs(err_b) < 1e-9 or age_b == age_a:
            return jd0 + age_b * year
        slope = (err_a - err_b) / (age_b - age_a)
        step = err_b / slope if slope > 1e-6 else err_b
        age_a, err_a, age_b = age_b, err_b, max(0.0, age_b + step)
    return jd0 + age_b * year


def _radix_local_datetime(radix, jd: float) -> tuple[tuple[int, ...], bool]:
    """``jd`` as a civil datetime in the radix's own zone, by the rule the PD
    list shows dates with (``moment.utc_to_chart_local``; read back by
    ``pd_in_chart.event_jd_for_display_datetime``); returns
    (y, m, d, h, mi, s) with a BC flag."""
    from engine import moment

    calendar = 1 if symbolic_time._calflag_from_chart(radix) == astrology.SE_JUL_CAL else 0
    utc = moment.jd_to_civil_tuple(jd, calendar=calendar)
    value = tuple(moment.utc_to_chart_local(radix.time, utc, place=radix.place) or utc)
    if value[0] <= 0:
        return (1 - value[0],) + tuple(value[1:]), True
    return tuple(value), False


def _radix_zone_suffix(radix) -> str:
    zt = radix.time.zt
    if zt == chart_mod.Time.ZONE:
        return mtexts.txts["ZN"]
    if zt in (chart_mod.Time.LOCALMEAN, chart_mod.Time.LOCALAPPARENT):
        return mtexts.txts["LC"]
    return ""


def _corner_datetime_lines(radix, opts, value, bc) -> list[str]:
    """Date + time lines formatted like the chart wheel's top-left corner."""
    date_txt, time_txt = export_chart_json.format_datetime_tuple(value, bc=bc, options=opts)
    zone = _radix_zone_suffix(radix)
    return [date_txt, f"{time_txt}, {zone}" if zone else time_txt]


def _iso(value, bc) -> str:
    y, m, d, h, mi, s = value
    return "%s%04d-%02d-%02dT%02d:%02d:%02d" % ("-" if bc else "", y, m, d, h, mi, s)


def _chart_information_payload(radix, opts, arc_deg: float) -> dict:
    """Wheel-style corner text and the symbolic-time readout for the rete arc.

    Top-left matches every chart corner but carries the REAL (signified)
    moment of the directed arc; bottom-left is the SYMBOLIC moment, the real
    sky turned by the arc after birth (``pdsinchart``, as PD-in-Chart);
    bottom-right is the chart's house-system block.
    """
    real_jd = _pd_signified_jd(radix, opts, arc_deg)
    real, real_bc = _radix_local_datetime(radix, real_jd)
    rotation = pdsinchart.PDsInChart(radix, arc_deg)
    symbolic_jd = astrology.swe_julday(
        int(rotation.yz), int(rotation.mz), int(rotation.dz), float(rotation.tz),
        astrology.SE_GREG_CAL,
    )
    symbolic, symbolic_bc = _radix_local_datetime(radix, symbolic_jd)

    top_left = _corner_datetime_lines(radix, opts, real, real_bc)
    name = str(getattr(radix, "name", "") or "").strip()
    if getattr(opts, "showradixnameincanvas", False) and name:
        top_left = [name, *top_left]
    age_years = max(0.0, (real_jd - float(radix.time.jd)) / pd_in_chart.TROPICAL_YEAR_DAYS)
    real_date_text = dateformat.date_text(real[0], real[1], real[2], opts, bc=real_bc)
    real_datetime_text = dateformat.date_time_text(real, opts, show_seconds=True)
    symbolic_datetime_text = dateformat.date_time_text(symbolic, opts, show_seconds=True)
    real_date_display, real_time_display = export_chart_json.format_datetime_tuple(real, bc=real_bc, options=opts)
    return {
        "information": {
            "showInformation": bool(getattr(opts, "information", True)),
            "showHouseSystem": bool(getattr(opts, "housesystem", False)),
            "wheelTheme": int(getattr(opts, "theme", 0)),
            "topLeft": top_left,
            "bottomLeft": _corner_datetime_lines(radix, opts, symbolic, symbolic_bc),
            "houseSystemLines": export_chart_json._export_house_system_lines(radix),
        },
        # Same shape as the PD-in-Chart readout (workspace_service).
        "symbolicTime": {
            "method": "primary_direction",
            "signifiedDatetime": _iso(real, real_bc),
            "signifiedDateText": real_date_text,
            "signifiedDateDisplay": real_date_display,
            "signifiedTimeDisplay": real_time_display,
            "progressedDatetime": _iso(symbolic, symbolic_bc),
            "ageYears": float(age_years),
            "ageYearsInt": int(age_years),
            "ageText": mtexts.txts.get("AgeColonFmt", "Age: %d") % int(age_years),
            "realText": mtexts.txts.get("RealColonFmt", "Real: %s") % real_date_text,
            "symbolicRealText": mtexts.txts.get("SymbolicRealFmt", "Symbolic: %s - Real: %s") % (
                symbolic_datetime_text, real_datetime_text,
            ),
        },
    }


def _chart_time_payload(chrt, opts) -> dict:
    """Chart time: the plate is the chart at its own moment, no rete arc. The
    corners carry that moment as the wheel does; the primary-direction parts
    (arc label, signified/symbolic time, snap arcs, PD rows, contacts) are
    left out, never shown with stale arc values."""
    value = tuple(int(v) for v in export_chart_json.chart_datetime_tuple(chrt))
    bc = bool(getattr(chrt.time, "bc", False))
    top_left = _corner_datetime_lines(chrt, opts, value, bc)
    name = str(getattr(chrt, "name", "") or "").strip()
    if getattr(opts, "showradixnameincanvas", False) and name:
        top_left = [name, *top_left]
    return {
        "timeMode": "chart",
        # A rete drag's time: one turn of the rete is one sidereal day.
        "minutesPerDegree": _SIDEREAL_DAY_MINUTES / 360.0,
        "chartDateText": dateformat.date_text(value[0], value[1], value[2], opts, bc=bc),
        "yearsPerDegree": float(_pd_years_per_degree(opts)),
        "information": {
            "showInformation": bool(getattr(opts, "information", True)),
            "showHouseSystem": bool(getattr(opts, "housesystem", False)),
            "wheelTheme": int(getattr(opts, "theme", 0)),
            "topLeft": top_left,
            "bottomLeft": [],
            "houseSystemLines": export_chart_json._export_house_system_lines(chrt),
        },
        "pd": {"snapArcs": [], "nearbyEvents": []},
        "contacts": [],
    }


def _time_payload(chrt, opts, delta_deg: float, directions_cache, chart_time: bool) -> dict:
    """The plate's time facts: the chart's own moment, or the rete arc's."""
    if chart_time:
        return _chart_time_payload(chrt, opts)
    return _direction_stepper_payload(chrt, opts, delta_deg, directions_cache)


def _direction_stepper_payload(chrt, opts, delta_deg: float, directions_cache=None) -> dict:
    """Rete arc facts shared by both projections: the PD key, the arc label,
    the chart-information corners and symbolic/real time, and the engine PD
    list's snap arcs + nearby-event overlay rows."""
    years_per_deg = float(_pd_years_per_degree(opts))
    pds_obj, pd_entries = (directions_cache.get(chrt, opts) if directions_cache is not None
                           else _build_pd_directions(chrt, opts))
    arc_deg = abs(float(delta_deg))
    d_whole = int(arc_deg)
    rem = (arc_deg - d_whole) * 60.0
    m_whole = int(rem)
    s_whole = int((rem - m_whole) * 60.0)
    information = _chart_information_payload(chrt, opts, arc_deg)
    return {
        "yearsPerDegree": years_per_deg,
        "infoLabel": {
            "arc": u"%s %d°%02d'%02d\"" % (
                mtexts.txts.get("Arc", "Arc"), d_whole, m_whole, s_whole,
            ),
            # The localized word before the arc, for a rete turn's local preview.
            "prefix": mtexts.txts.get("Arc", "Arc"),
            "deltaDeg": float(delta_deg),
            "ageYears": information["symbolicTime"]["ageYears"],
        },
        **information,
        "pd": {
            "snapArcs": _snap_arcs(pd_entries),
            "nearbyEvents": _nearby_pd_events(pds_obj, pd_entries, delta_deg, years_per_deg),
        },
        # Rete contacts read off the same PD list, within the two-month orb.
        "contactOrbDeg": contact_orb_deg(years_per_deg),
        "contacts": rete_contacts(pd_entries, delta_deg, years_per_deg),
        # The same contacts at their exact arcs, so a rete drag can light them
        # locally between the commits (arc-independent: built once per table).
        "contactArcs": (directions_cache.derived("reteContactArcs", lambda: rete_contact_arcs(pd_entries))
                        if directions_cache is not None and pds_obj is not None
                        else rete_contact_arcs(pd_entries)),
    }


def workspace_chart_for_document(
    document_id: Optional[str], *, launcher_kinds: tuple[str, ...] = (), chart_time: bool = False,
):
    """Resolve a live workspace chart for view-only children. A chart-time
    Astrolabe draws its own chart at its own cursor; in primary-direction time
    it draws the source chart the rete directs."""
    if not document_id:
        return None
    from webapp.daemon.workspace_service import workspace_service

    session = workspace_service._controller.session(str(document_id))
    if not session:
        return None
    own = session.get("chart_session") if session.get("launcher_kind") == "astrolabe" else None
    if chart_time and own is not None and own.chart is not None:
        return own.chart
    if session.get("launcher_kind") in launcher_kinds and session.get("parent_document_id"):
        parent = workspace_service._controller.session(str(session.get("parent_document_id")))
        if parent:
            session = parent
    cs = session.get("chart_session")
    chrt = getattr(cs, "chart", None) if cs is not None else None
    if chrt is not None:
        return chrt
    return session.get("chart")


def workspace_cursor_for_document(document_id: Optional[str]) -> Optional[tuple[int, ...]]:
    """The civil cursor of a chart-time Astrolabe (its own ChartSession's
    display datetime), the moment a chart-time drag measures minutes from."""
    if not document_id:
        return None
    from webapp.daemon.workspace_service import workspace_service

    session = workspace_service._controller.session(str(document_id))
    cs = (session or {}).get("chart_session")
    value = getattr(cs, "display_datetime", None) if cs is not None else None
    if not value or len(value) < 6:
        return None
    return tuple(int(v) for v in tuple(value)[:6])


class AstrolabeService:
    def __init__(self) -> None:
        self._lock = threading.RLock()
        self._directions_cache = _ReteDirectionsCache()
        # MEASUREMENT ONLY (speed log): the last geometry call's split on this
        # thread, ms: waiting for the lock, options + radix, the plate build.
        self.step_timing = threading.local()

    def geometry(
        self,
        *,
        source: Optional[str] = None,
        source_name: str = "Morinus",
        document_id: Optional[str] = None,
        delta_deg: float = 0.0,
        projection: str = PROJECTION_STEREOGRAPHIC,
        lattice: bool = False,
        full_sphere: bool = False,
        panorama: bool = False,
        asterisms: bool = False,
        star_field: str = "settings",
        marked: Optional[list[str]] = None,
        pd_overlay: bool = False,
        pd_focus: Optional[str] = None,
        rete_step: bool = False,
        chart_time: bool = False,
        epoch_parts: bool = False,
        base_star_epoch: Optional[float] = None,
    ) -> dict:
        """``rete_step``: the caller ships only the arc's facts
        (astrolabe_rete_facts.py), so either plate builds only those (not with
        the PD overlay, whose loci depend on the whole payload).

        ``chart_time``: the plate shows its chart at the chart's own moment,
        stepped by that chart's cursor. No rete arc or PD overlay applies; a
        ``rete_step`` ships the moment's facts, the frontend turning its last
        whole plate by the change in RAMC (astrolabe_rete_facts.py).
        A step never builds the epoch furniture; ``epoch_parts`` (with
        ``rete_step``, chart time) asks for it alone, off the step path, built
        only when the moment's star epoch is not ``base_star_epoch``, the
        client plate's (``epoch_parts_due``)."""
        if chart_time:
            delta_deg, pd_overlay, pd_focus = 0.0, False, None
        field = star_field if star_field in STAR_FIELDS else "settings"
        codes = star_field_codes(field)
        marked_codes = normalized_star_codes(marked or ())
        timing = self.step_timing
        asked = time.perf_counter()
        with self._lock:
            locked = time.perf_counter()
            timing.parts = {"lockMs": (locked - asked) * 1000.0}
            canonical_opts = chart_snapshot_service.options
            display_opts = effective_display_options(canonical_opts)
            radix = self._radix(document_id, source, source_name, canonical_opts, chart_time=chart_time)
            built = time.perf_counter()
            timing.parts["setupMs"] = (built - locked) * 1000.0
            # The rete turns on the chart's RAMC and horizon: off for an
            # untimed chart ('mundane_view'); the view shows why.
            unavailable = untimed_chart.unavailable_payload("mundane_view", radix, projection=projection)
            if unavailable is not None:
                return unavailable
            # Forward-only rete: directions are forward in time. wx clamps the
            # arc to max(0.0, ...) (morin.py:19367,19377,19427); the daemon holds
            # the same clamp regardless of what the skin sends.
            delta = max(0.0, float(delta_deg))
            star_epoch = chart_time_star_epoch(radix.time.jd) if chart_time else None
            epoch_parts = bool(rete_step and chart_time and epoch_parts
                               and epoch_parts_due(star_epoch, base_star_epoch))
            cursor = workspace_cursor_for_document(document_id) if chart_time else None
            plate = dict(
                projection=projection, lattice=lattice, full_sphere=full_sphere, panorama=panorama,
                asterisms=asterisms, codes=codes, marked_codes=marked_codes, pd_overlay=pd_overlay,
                pd_focus=pd_focus, rete_step=rete_step, chart_time=chart_time, star_epoch=star_epoch,
                epoch_parts=epoch_parts, cursor=cursor, timing=timing, built=built,
            )
            if not epoch_parts:
                return self._plate(radix, display_opts, delta, **plate)
        # The epoch furniture (~10-20 ms) is built outside the lock a step
        # takes, from the snapshot taken under it: the chart object (a step
        # replaces it, never changes it), the display options and the epoch.
        # It needs no step's state, and its answer names the moment and place
        # it was drawn for (``eramc``, ``starEpoch``, ``lat``, ``lon``), so
        # the frontend turns it to its own plate or discards it
        # (astrolabe-rete-facts.ts applyEpochParts).
        return self._plate(radix, display_opts, delta, **plate)

    def _plate(
        self, radix, display_opts, delta, *, projection, lattice, full_sphere, panorama, asterisms, codes,
        marked_codes, pd_overlay, pd_focus, rete_step, chart_time, star_epoch, epoch_parts, cursor, timing, built,
    ) -> dict:
        """``geometry``'s plate for one snapshot of its inputs."""
        if projection == PROJECTION_POLAR_EQUIDISTANT:
            payload = self._build_polar(
                radix, display_opts, delta, lattice=lattice, full_sphere=full_sphere or panorama, panorama=panorama,
                star_codes=codes, marked_codes=marked_codes, pd_overlay=pd_overlay,
                facts_only=rete_step and not pd_overlay,
                chart_time=chart_time, star_epoch_jd=star_epoch, epoch_parts=epoch_parts,
            )
        else:
            payload = self._build(
                radix, display_opts, delta, star_codes=codes, marked_codes=marked_codes,
                pd_overlay=pd_overlay, facts_only=rete_step and not pd_overlay,
                chart_time=chart_time, star_epoch_jd=star_epoch, epoch_parts=epoch_parts,
            )
        timing.parts["buildMs"] = (time.perf_counter() - built) * 1000.0
        # A rete step turns the last full plate's asterisms (astrolabe_rete_facts.py);
        # the PD overlay's loci also reach asterism stars, so it keeps them. In
        # chart time they are epoch furniture: drawn at the star epoch, shipped
        # by whole plates and epoch parts.
        if asterisms and (not rete_step or pd_overlay or epoch_parts):
            from webapp.daemon.astrolabe_asterisms import geometry

            polar = payload["projection"] == PROJECTION_POLAR_EQUIDISTANT
            payload["asterisms"] = geometry(
                radix, display_opts, payload["eramc"], payload["projection"],
                payload["radii"].get("rim", payload["radii"]["capricorn"]),
                epoch_jd=star_epoch, rim_declination=payload.get("rimDeclination") if polar else None,
            )
        if pd_focus and payload.get("pdReprojection"):
            # A focused PD significator adds its next contacts (view state
            # from the skin; rows and geometry stay engine-owned).
            payload["pdReprojection"]["focus"] = build_pd_focus(
                _pd_sky(radix, display_opts), display_opts, self._directions_cache.get(radix, display_opts)[1], pd_focus,
                delta, payload["projection"], payload["yearsPerDegree"],
            )
        attach_display_loci(radix, payload)
        if chart_time and "projection" in payload:
            # A step turns the last whole plate only on the same star epoch.
            payload["starEpoch"] = star_epoch
            payload["cursorDatetime"] = list(
                cursor or (int(v) for v in export_chart_json.chart_datetime_tuple(radix))
            )
        return payload

    def earth(
        self,
        *,
        source: Optional[str] = None,
        source_name: str = "Morinus",
        document_id: Optional[str] = None,
    ) -> dict:
        """Terrestrial layer for the polar azimuthal plate of this radix."""
        with self._lock:
            radix = self._radix(document_id, source, source_name, chart_snapshot_service.options)
            place_lon = float(radix.place.lon)
        return polar_azimuthal_service.earth_geometry(place_lon)

    @staticmethod
    def _radix(document_id, source, source_name, canonical_opts, *, chart_time: bool = False):
        radix = workspace_chart_for_document(document_id, launcher_kinds=("astrolabe",), chart_time=chart_time)
        if radix is not None:
            return radix
        source_path = (
            str(Path(source).expanduser()) if source
            else str(export_chart_json.DEFAULT_SOURCE)
        )
        radix, _ = export_chart_json.load_chart(
            source_path, canonical_opts, name=source_name
        )
        return radix

    def _build_polar(
        self, chrt, opts, delta_deg: float, *, lattice: bool = False, full_sphere: bool = False,
        panorama: bool = False,
        star_codes: Optional[tuple[str, ...]] = None,
        marked_codes: tuple[str, ...] = (),
        pd_overlay: bool = True,
        facts_only: bool = False,
        chart_time: bool = False,
        star_epoch_jd: Optional[float] = None,
        epoch_parts: bool = False,
    ) -> dict:
        """The polar plate. ``facts_only`` (a rete step, astrolabe_rete_facts.py)
        builds only what the arc changes: the fixed frame, the rotating ecliptic,
        zodiac and stars are left out; the objects, the moving frame lines and
        points, the house lines and the time facts are built as the whole plate
        builds them, and in chart time the rim the objects fit and the term and
        decan rulers' ink. ``epoch_parts`` (a chart-time ``epochParts``
        request, never a step) adds everything drawn on the epoch's zodiac (``plate_zodiac``):
        the star pointers, ecliptic, signs, degrees, divisions and hour lines."""
        ramc = chrt.houses.ascmc2[houses.Houses.MC][houses.Houses.RA]
        eramc = ramc + float(delta_deg)
        plate_obl, plate_ayan = plate_zodiac(chrt, star_epoch_jd)
        marked_rows = astrolabe_star_rows(chrt, marked_codes, epoch_jd=star_epoch_jd)
        frame = {
            "name": getattr(chrt, "name", ""),
            "lat": float(chrt.place.lat),
            "lon": float(chrt.place.lon),
            "obliquity": plate_obl,
            "ramc": float(ramc),
            "delta": float(delta_deg),
            "eramc": float(eramc),
            "jd": float(chrt.time.jd),
            "atmospheric": _atmospheric_payload(chrt, float(chrt.place.lat), eramc),
        }
        if facts_only:
            payload = polar_azimuthal_service.build_polar_facts(
                chrt, opts, eramc, marked_rows=marked_rows, full_sphere=full_sphere,
                plate_obliquity=plate_obl if chart_time else None,
            )
            payload.update({**frame, **_time_payload(chrt, opts, delta_deg, self._directions_cache, chart_time)})
            if chart_time:
                payload["zodiacDivisions"] = {"rulers": division_rulers(chrt, opts)}
            if panorama:
                payload["viewProjection"] = "miller"
                payload["houseLines"] = _house_lines(
                    chrt, ramc, 1.0, eramc, project_equatorial=polar_azimuthal_service.project,
                )
            if epoch_parts:
                # A chart-time epochParts request: the epoch's furniture.
                payload["stars"] = polar_azimuthal_service._star_pointers(
                    astrolabe_star_rows(chrt, star_codes, epoch_jd=star_epoch_jd), opts, eramc,
                )
                payload["ecliptic"] = polar_azimuthal_service.ecliptic_paths(eramc, plate_obl, plate_ayan)
                payload.update(self._polar_zodiac(chrt, opts, eramc, plate_obl, plate_ayan, panorama))
            return payload
        payload = polar_azimuthal_service.build_polar_geometry(
            chrt, opts, eramc, lattice=lattice, full_sphere=full_sphere,
            star_rows=astrolabe_star_rows(chrt, star_codes, epoch_jd=star_epoch_jd),
            marked_rows=marked_rows, plate_obliquity=plate_obl, zodiac_offset=plate_ayan,
        )
        payload.update({
            **frame,
            **self._polar_zodiac(chrt, opts, eramc, plate_obl, plate_ayan, panorama),
            **_time_payload(chrt, opts, delta_deg, self._directions_cache, chart_time),
        })
        if panorama:
            payload["viewProjection"] = "miller"
            payload["houseLines"] = _house_lines(
                chrt, ramc, 1.0, eramc, project_equatorial=polar_azimuthal_service.project,
            )
        if pd_overlay:
            payload["pdReprojection"] = build_pd_overlay(
                _pd_sky(chrt, opts), opts, delta_deg, PROJECTION_POLAR_EQUIDISTANT,
                self._directions_cache.get(chrt, opts)[1], payload["yearsPerDegree"],
            )
            payload["pdReprojection"]["significators"] = self._pd_significators(
                chrt, opts, PROJECTION_POLAR_EQUIDISTANT)
        return payload

    @staticmethod
    def _polar_zodiac(chrt, opts, eramc, obliquity, ayanamsha, panorama) -> dict:
        """The polar plate's zodiac (signs, degrees, divisions) on the plate's
        zodiac (``plate_zodiac``), and the Miller view's hour lines."""
        place = _polar_ecliptic_place(eramc, obliquity, ayanamsha)
        signs = common.common.Signs1 if getattr(opts, "signs", True) else common.common.Signs2
        bw = bool(getattr(opts, "bw", False))

        def sign_ink(sign: int) -> dict:
            # The stereographic rete's per-sign element tint, for the Miller band.
            color = _rgb_to_hex(common.get_sign_color(opts, sign, bw=bw))
            return {"color": color, "colorRole": sign_color_role(opts, sign, resolved_color=color)}

        out = {
            "zodiacSigns": [
                {"sign": sign, "glyph": signs[sign], **sign_ink(sign), **place(sign * 30.0)}
                for sign in range(12)
            ],
            "zodiacDegrees": [
                {"sign": sign, "degree": degree, "label": f"{degree}°", **place(sign * 30.0 + degree)}
                for sign in range(12) for degree in (0, 10, 20)
            ],
            "zodiacDivisions": _zodiac_divisions(chrt, opts, place),
        }
        if panorama:
            out["hourLines"] = plate_lines.unequal_hour_lines(
                chrt.place.lat, obliquity, project_equatorial=polar_azimuthal_service.project,
            )
        return out

    def _pd_significators(self, chrt, opts, projection):
        entries = self._directions_cache.get(chrt, opts)[1]
        return self._directions_cache.derived(
            ("significators", projection), lambda: build_pd_significators(_pd_sky(chrt, opts), opts, entries, projection))

    @staticmethod
    def _plate_frame(chrt, delta_deg, latitude, obliquity, eramc, pole, plate_lat, h_cy) -> dict:
        """The stereographic payload's scalar frame: chart, arc, plate and radii."""
        return {
            "name": getattr(chrt, "name", ""),
            "lat": float(latitude),
            "lon": float(chrt.place.lon),
            "pole": "north" if pole > 0 else "south",
            "plateLat": float(plate_lat),
            "obliquity": float(obliquity),
            "ramc": float(chrt.houses.ascmc2[houses.Houses.MC][houses.Houses.RA]),
            "delta": float(delta_deg),
            "eramc": float(eramc),
            "jd": float(chrt.time.jd),
            "projection": PROJECTION_STEREOGRAPHIC,
            "center": {"horizonOffset": float(h_cy)},
            "radii": {
                "equator": float(_R_EQ),
                "cancer": float(proj.tropic_cancer_radius(obliquity, _R_EQ)),
                "capricorn": float(proj.tropic_capricorn_radius(obliquity, _R_EQ)),
            },
        }

    @staticmethod
    def _stereo_bodies(chrt, opts, eramc, obliquity, latitude, pole) -> list:
        """Bodies on the stereographic plate: true RA/Dec sphere and
        ecliptic-degree foot, filled when above the horizon."""
        R_eq = _R_EQ
        bodies = []
        for (bid, ra, decl, lon, glyph, color) in _iter_visible_bodies(chrt, opts):
            sx, sy = proj.equatorial_to_xy(ra, decl, eramc, R_eq, pole)
            ex, ey = proj.ecliptic_degree_xy(_tropical(chrt, lon), obliquity, R_eq, eramc, pole)
            # Filled (above) or hollow sphere: the body's true altitude, which
            # on the plate is inside the horizon circle.
            above = polar_azimuthal_service.altitude(eramc - ra, decl, latitude) > 0.0
            bodies.append({
                "id": int(bid),
                **minor_dignity_display_facts(chrt, bid),
                "glyph": glyph,
                "name": _body_name(bid),
                "position": format_zodiac_position(lon),
                "color": color,
                "colorRole": chart_body_color_role(
                    opts,
                    chrt,
                    bid,
                    is_fortune=bid == common.CHART_OBJECT_FORTUNE,
                    resolved_color=color,
                ),
                "ra": ra,
                "decl": decl,
                "lon": lon,
                "sphere": {"x": sx, "y": sy},
                "ecliptic": {"x": ex, "y": ey},
                "above": bool(above),
                "isSun": bool(bid == astrology.SE_SUN),
                "diskRadius": _disk_radius(chrt, bid, sx, sy),
            })
        return bodies

    @staticmethod
    def _stereo_rete(chrt, opts, eramc, pole, plate_obl, plate_ayan, star_rows) -> dict:
        """The stereographic rete, zodiac band and divisions on the plate's
        zodiac (``plate_zodiac``): everything that turns rigidly with the RAMC
        within one star epoch. ``star_rows``: ``(stars, marked)`` FixStars rows."""
        R_eq = _R_EQ
        _, ecl_r = proj.ecliptic_circle(plate_obl, R_eq)
        ecx, ecy = proj.ecliptic_center_xy(plate_obl, R_eq, eramc, pole)

        def at(lon: float) -> tuple[float, float]:
            # The eccentric ecliptic circle is tropical frame geometry; zodiac
            # degrees (signs, ticks) are chart-zodiac and are converted so
            # sidereal signs sit ayanamsa-rotated on the rete.
            return proj.ecliptic_degree_xy(util.to_tropical_lon(float(lon), plate_ayan), plate_obl, R_eq, eramc, pole)

        signs = common.common.Signs1 if getattr(opts, "signs", True) else common.common.Signs2
        bw = bool(getattr(opts, "bw", False))
        sign_boundaries = []
        sign_glyphs = []
        for i in range(12):
            # Real per-sign element tint from the engine — common.get_sign_color
            # (astrolabechart.py:679,900). Replaces the invented flat grey.
            sign_clr = _rgb_to_hex(common.get_sign_color(opts, i, bw=bw))
            sign_role = sign_color_role(opts, i, resolved_color=sign_clr)
            bx, by = at(i * 30)
            sign_boundaries.append({"sign": i, "x": bx, "y": by, "color": sign_clr, "colorRole": sign_role})
            # Glyph anchor at the sign midpoint, on the ecliptic circle.
            mx, my = at(i * 30.0 + 15.0)
            sign_glyphs.append({
                "sign": i, "glyph": signs[i], "x": mx, "y": my, "color": sign_clr, "colorRole": sign_role,
            })
        rete = {
            "ecliptic": {"cx": ecx, "cy": ecy, "r": ecl_r},
            "signBoundaries": sign_boundaries,
            "signGlyphLabels": sign_glyphs,
            "stars": _rete_stars(star_rows[0], opts, eramc, pole, plate_obl),
            "markedStars": _rete_stars(star_rows[1], opts, eramc, pole, plate_obl),
        }
        # --- Graduated zodiac wheel band (1/5/10/30 ticks + glyphs) ----------
        # astrolabechart._draw_zodiac_wheel_band (astrolabechart.py:613-680).
        # Ship the 360 tick anchor points (each with its level) + the 12 glyph
        # anchors at sign midpoints; the skin draws the radial strokes inward.
        zodiac_ticks = []
        for deg in range(360):
            tx, ty = at(deg)
            level = 30 if deg % 30 == 0 else 10 if deg % 10 == 0 else 5 if deg % 5 == 0 else 1
            zodiac_ticks.append({"deg": deg, "x": tx, "y": ty, "level": level})

        def _rete_place(lon: float) -> dict:
            x, y = at(lon)
            return {"x": x, "y": y}

        return {
            "rete": rete,
            "zodiacBand": {"ecliptic": {"cx": ecx, "cy": ecy, "r": ecl_r}, "ticks": zodiac_ticks, "glyphs": sign_glyphs},
            "zodiacDivisions": _zodiac_divisions(chrt, opts, _rete_place),
        }

    def _build(
        self, chrt, opts, delta_deg: float, *, star_codes: Optional[tuple[str, ...]] = None,
        marked_codes: tuple[str, ...] = (),
        pd_overlay: bool = True,
        facts_only: bool = False,
        chart_time: bool = False,
        star_epoch_jd: Optional[float] = None,
        epoch_parts: bool = False,
    ) -> dict:
        """The stereographic plate. ``facts_only`` (a rete step,
        astrolabe_rete_facts.py) builds only what the arc changes: the fixed
        tympan and the rotating rete, zodiac and body geometry are left out,
        each body keeps its id and ``above``; in chart time the bodies are
        whole, with the term and decan rulers' ink. ``epoch_parts`` (a
        chart-time ``epochParts`` request, never a step) adds everything drawn on the
        epoch's zodiac (``plate_zodiac``): rete, zodiac band, divisions,
        tropics, meridian and hour lines."""
        R_eq = _R_EQ
        # Bodies and angles: the chart's own obliquity. Plate furniture: the
        # plate's zodiac (the chart's own in PD time, the epoch's in chart time).
        obliquity = chrt.obl[0]
        plate_obl, plate_ayan = plate_zodiac(chrt, star_epoch_jd)
        latitude = chrt.place.lat
        ramc = chrt.houses.ascmc2[houses.Houses.MC][houses.Houses.RA]
        eramc = ramc + float(delta_deg)
        # The plate is cut for the visible pole: sky points take pole * dec,
        # the tympan the (nudged) plate latitude (astrolabe_projection).
        pole = proj.plate_pole(latitude)
        plate_lat = proj.plate_latitude(latitude)

        # --- Plate radii (astrolabechart.py:146-166, R_eq=1) ----------------
        r_cancer = proj.tropic_cancer_radius(plate_obl, R_eq)
        r_capricorn = proj.tropic_capricorn_radius(plate_obl, R_eq)
        r_equator = R_eq

        # Horizon: proj.horizon_circle returns center as a POSITIVE magnitude.
        # astrolabechart draws the horizon centre at SCREEN y = cy - h_off
        # (astrolabechart.py:473) — i.e. ABOVE the NCP, toward S / the zenith —
        # so in NCP-relative space (y down) the centre offset is -h_off, NOT
        # +h_off. Shipping +h_off mirrored the horizon to the wrong side.
        h_off, h_rad = proj.horizon_circle(plate_lat, R_eq)
        h_cy = -h_off  # NCP-relative horizon-centre y (matches wx cy - h_off)

        # --- Tympan (fixed plate) -------------------------------------------
        tympan = {
            "horizon": {"cx": 0.0, "cy": h_cy, "r": h_rad},
            "equator": {"cx": 0.0, "cy": 0.0, "r": r_equator},
            "tropicCancer": {"cx": 0.0, "cy": 0.0, "r": r_cancer},
            "tropicCapricorn": {"cx": 0.0, "cy": 0.0, "r": r_capricorn},
            # Meridian: vertical through the NCP, spanning the Capricorn disk.
            "meridian": {"x1": 0.0, "y1": -r_capricorn, "x2": 0.0, "y2": r_capricorn},
            "houseLines": _house_lines(chrt, ramc, R_eq, eramc, pole, plate_obliquity=plate_obl),
        }
        full = not facts_only
        if full or epoch_parts:
            tympan["hourLines"] = plate_lines.unequal_hour_lines(plate_lat, plate_obl, R_eq)
        if full:
            # Almucantars and azimuths at the plate's 5° division; azimuths are
            # great circles the renderer clips to the sky, those not reaching the
            # zenith also outside ``azimuthStop`` (astrolabe_plate_lines).
            grid = plate_lines.plate_grid(plate_lat, R_eq)
            tympan["almucantars"] = grid["almucantars"]
            tympan["azimuths"] = grid["azimuths"]
            tympan["azimuthStop"] = grid["azimuthStop"]

        # --- Rete (rotating: ecliptic + signs + star pointers) --------------
        rete = {}
        if full or epoch_parts:
            rete = self._stereo_rete(chrt, opts, eramc, pole, plate_obl, plate_ayan, (
                astrolabe_star_rows(chrt, star_codes, epoch_jd=star_epoch_jd),
                astrolabe_star_rows(chrt, marked_codes, epoch_jd=star_epoch_jd),
            ))
        elif chart_time:
            rete = {"zodiacDivisions": {"rulers": division_rulers(chrt, opts)}}

        if full or chart_time:
            bodies = self._stereo_bodies(chrt, opts, eramc, obliquity, latitude, pole)
        else:
            # A PD rete step: the bodies keep their place, only ``above`` changes.
            bodies = [
                {"id": int(bid), "above": bool(polar_azimuthal_service.altitude(eramc - ra, decl, latitude) > 0.0)}
                for (bid, ra, decl, _lon, _glyph, _color) in _iter_visible_bodies(chrt, opts)
            ]

        # --- Circle text labels (Equator / Horizon / Ecliptic) ---------------
        # astrolabechart._draw_circle_labels (astrolabechart.py:1007-1032). Anchor
        # points in projection space; the skin places the text.
        _, ecl_r = proj.ecliptic_circle(plate_obl, R_eq)
        ecx, ecy = proj.ecliptic_center_xy(plate_obl, R_eq, eramc, pole)
        circle_labels = {
            "equator": {"x": 0.0, "y": -r_equator, "color": _rgb_to_hex(_CLR_EQUATOR)},
            "horizon": {"x": 0.0, "y": h_cy + h_rad, "color": _rgb_to_hex(_CLR_HORIZON)},
            "ecliptic": {"x": ecx, "y": ecy - ecl_r, "color": _rgb_to_hex(_CLR_ECLIPTIC)},
        }

        stepper = _time_payload(chrt, opts, delta_deg, self._directions_cache, chart_time)

        return {
            **self._plate_frame(chrt, delta_deg, latitude, plate_obl, eramc, pole, plate_lat, h_cy),
            "tympan": tympan,
            **rete,
            "bodies": bodies,
            **({"pdReprojection": {
                **build_pd_overlay(
                    _pd_sky(chrt, opts), opts, delta_deg, PROJECTION_STEREOGRAPHIC,
                    self._directions_cache.get(chrt, opts)[1], stepper["yearsPerDegree"],
                ),
                "significators": self._pd_significators(chrt, opts, PROJECTION_STEREOGRAPHIC),
            }} if pd_overlay and full else {}),
            "angles": _angle_points(chrt, eramc, obliquity, latitude, R_eq, pole),
            # Filled plate: ground below horizon, sky above, sun-altitude-driven
            # sky colour (astrolabechart._draw_atmospheric, astrolabechart.py:310-456).
            "atmospheric": _atmospheric_payload(chrt, latitude, eramc),
            "circleLabels": circle_labels,
            **stepper,
        }


astrolabe_service = AstrolabeService()
