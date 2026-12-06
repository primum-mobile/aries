# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

"""Daemon-side inspector payload — the FLAGSHIP faithful translation.

The inspector's core content is built by
``chartinspector.build_payload(region, options)`` (chartinspector.py:922), which
already computes position, house, motion, declination, phasis, lunar
phase/tithi/mansion, essential-dignity rows, joy, mutual reception, last/next
aspect, and the aspect list — with glyphs and colours. ``chartinspector`` is
wx-free (verified: it imports cleanly daemon-side), so the daemon calls it
directly. The one extension is the Moon-only ``lunar_conditions`` block, which
serializes the canonical current-state calculation from ``engine.lunar_cycle``;
the daemon does not re-derive that state.

What this module DOES do is reproduce the ``region`` dict that the wx renderer
(graphchart.py) hands to ``build_payload`` — specifically ``region['data']`` —
using the same engine accessors graphchart uses. The construction below is a
faithful port of graphchart's hover-region ``data`` dicts:

    planet  → graphchart.py:2160-2195
    fortune → graphchart.py:2149-2150 (region_kind branch) + :2184-2195
    angle   → graphchart.py:1869-1877
    house   → graphchart.py:2018-2064
    sign    → graphchart.py:1787

For supplementary / comparison docs the hover identity follows the LIVE
ChartSession view mode, not the launcher kind:
  - supplementary CHART view (e.g. Solar Return singleton, morin.py:18060) ->
    visible chart = derived chart, no partner ring;
  - supplementary COMPOUND view (e.g. Transit biwheel, morin.py:17945) ->
    visible chart = radix, partner ring = derived chart;
  - comparison CHART view -> visible chart only;
  - comparison COMPOUND view -> visible chart + partner ring.
The React hit-test forwards that live view mode so the daemon resolves the same
chart object the wx renderer registered in its hover region.
"""
from __future__ import annotations

import math
import sys
import threading
from pathlib import Path
from typing import Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from webapp.daemon.chart_service import chart_snapshot_service
from webapp.daemon.fixed_star_inspector import conjunction_facts, constellation_identity
from webapp.daemon.supplementary_service import (
    SUPPLEMENTARY_KINDS,
    parse_when,
    supplementary_service,
)
from webapp.frontend.scripts import export_chart_json

import lots
import astrology
import chart
import chart_bodies
import chartinspector
import common
import eclipses
from engine import harmonic_chart, lunar_cycle, orb_policy
import fixedstar_natures
import fixstars as fixstars_mod
import fortune as fortune_mod
import houses
import interchartaspects
import mtexts
import planets
import radixsignals
import untimed_chart
import util
from webapp.daemon import term_inspector
from webapp.daemon import decan_inspector
from webapp.daemon import ascensional_inspector


# Region object_id for an angle → the key chartinspector / graphchart expect
# (chartinspector._ANGLE_LABELS uses 'asc'/'desc'/'mc'/'ic'; the React canvas
# emits 'asc'/'mc'/'dsc'/'ic'). Normalise 'dsc' → 'desc'.
_ANGLE_OBJECT_ID = {"asc": "asc", "mc": "mc", "dc": "desc", "dsc": "desc", "desc": "desc", "ic": "ic"}

# ascmc index per angle, for the angle longitude (mirrors graphchart angle_lons).
_ANGLE_ASCMC = {
    "asc": houses.Houses.ASC,
    "mc": houses.Houses.MC,
}

_ANGLE_HOUSE = {
    "asc": 1,
    "mc": 10,
    "desc": 7,
    "ic": 4,
}


def _body_obj(chrt, body_id):
    """graphchart._get_body_obj — None for Fortune/Vertex pseudo-bodies."""
    if body_id in (common.CHART_OBJECT_FORTUNE, common.CHART_OBJECT_VERTEX):
        return None
    return common.common.get_chart_planet(chrt, body_id)


def _body_lon(chrt, body_id):
    if body_id == common.CHART_OBJECT_FORTUNE:
        return chrt.fortune.fortune[fortune_mod.Fortune.LON]
    if body_id == common.CHART_OBJECT_VERTEX:
        return chrt.houses.ascmc[houses.Houses.VERTEX]
    obj = _body_obj(chrt, body_id)
    return None if obj is None else obj.data[planets.Planet.LONG]


def _body_speed_lon(chrt, body_id):
    if body_id in (common.CHART_OBJECT_FORTUNE, common.CHART_OBJECT_VERTEX):
        return None
    obj = _body_obj(chrt, body_id)
    return None if obj is None else obj.data[planets.Planet.SPLON]


def _ecliptic_declination(chrt, longitude):
    """Equatorial declination of a zodiacal point in the chart's frame."""
    tropical_lon = util.to_tropical_lon(longitude, getattr(chrt, "ayanamsha_offset", 0.0))
    return astrology.swe_cotrans(tropical_lon, 0.0, 1.0, -chrt.obl[0])[1]


def _body_declination(chrt, body_id):
    if body_id == common.CHART_OBJECT_FORTUNE:
        return chrt.fortune.fortune[fortune_mod.Fortune.DECL]
    if body_id == common.CHART_OBJECT_VERTEX:
        return _ecliptic_declination(chrt, _body_lon(chrt, body_id))
    obj = _body_obj(chrt, body_id)
    return None if obj is None else obj.dataEqu[planets.Planet.DECLEQU]


def _body_colour(chrt, body_id, options):
    """Port of graphchart._get_body_color (round-wheel, non-bw, non-outer path).

    Returns the accent (r,g,b) the inspector tints the glyph with.
    """
    if body_id == common.CHART_OBJECT_FORTUNE:
        if getattr(options, "useplanetcolors", False):
            idx = min(astrology.SE_PLUTO + 2, len(options.clrindividual) - 1)
            return tuple(options.clrindividual[idx])
        return tuple(options.clrperegrin)
    if body_id == common.CHART_OBJECT_VERTEX:
        return tuple(options.clrperegrin)
    if getattr(options, "useplanetcolors", False):
        color_idx = min(common.common.get_planet_color_index(body_id), len(options.clrindividual) - 1)
        return tuple(options.clrindividual[color_idx])
    if body_id in (astrology.SE_CHIRON, astrology.SE_MEAN_APOG, astrology.SE_OSCU_APOG):
        return tuple(options.clrperegrin)
    try:
        from .display_palette import chart_dignity_color

        return tuple(chart_dignity_color(chrt, options, body_id))
    except Exception:
        return tuple(options.clrperegrin)


def _motion_marker(chrt, body_id, speed_lon, options, has_partner):
    """Port of the marker logic at graphchart.py:2160-2168.

    Station marker (within 1 day) wins; else 'S' (stationary, speed<=0) or 'R'
    (retrograde, speed<0). Station signals are suppressed on biwheels (chart2).
    """
    if not has_partner:
        try:
            sm = radixsignals.get_station_marker(chrt, body_id, within_days=1.0, options=options)
        except Exception:
            sm = None
        if sm is not None:
            return sm
    if speed_lon is not None and speed_lon <= 0.0:
        return "R" if speed_lon < 0.0 else "S"
    return ""


def _house_index(chrt, lon, options):
    # Birth time unknown: no house position of any point (untimed_chart).
    if untimed_chart.point_unsupported_reason(chrt, "house"):
        return None
    try:
        return int(chrt.houses.getHousePos(lon, options, False)) + 1
    except Exception:
        return None


def _planet_region(chrt, partner_chart, options, body_id, chart_role="primary"):
    """Reproduce graphchart.py:2174-2196 planet hover-region data.

    For an OUTER-ring body the caller passes the comparison chart as ``chrt`` and
    the radix as ``partner_chart``, plus chart_role='outer' — exactly the swap
    graphchart does (partner_chart = self.chart if outer else self.chart2,
    graphchart.py:2157-2159)."""
    lon = _body_lon(chrt, body_id)
    if lon is None:
        raise SystemExit(f"body {body_id} not present in chart")
    speed_lon = _body_speed_lon(chrt, body_id)
    display_lon = lon
    from .display_palette import chart_body_color_role

    colour = _body_colour(chrt, body_id, options)
    data = {
        "chart": chrt,
        "partner_chart": partner_chart,
        "planet_index": body_id,
        "longitude": lon,
        "display_lon": display_lon,
        "house_index": _house_index(chrt, lon, options),
        "motion_marker": _motion_marker(chrt, body_id, speed_lon, options, partner_chart is not None),
        "speed_lon": speed_lon,
        "declination": _body_declination(chrt, body_id),
        "colour": colour,
        "colour_role": chart_body_color_role(options, chrt, body_id, resolved_color=colour),
    }
    return {"kind": "planet", "object_id": int(body_id), "chart_role": chart_role, "data": data}


def _declination_region(chrt, options, object_id: str, partner_chart=None):
    """Chart dashboard declination hover: ``seId`` lists that body's
    parallels and contraparallels in orb; ``seId:partner`` one pair (a grid
    cell's parallel mark); ``interchart:seId:partner`` a biwheel cross-grid
    pair, inner body against the outer chart's body. Same engine flags as the
    grid marks."""
    from . import chart_dashboard, tables_service

    parts = str(object_id).split(":")
    interchart = parts[0] == "interchart"
    if interchart:
        parts = parts[1:]
        if len(parts) != 2:
            raise SystemExit(f"malformed declination objectId {object_id!r}")
        if partner_chart is None:
            raise SystemExit("interchart declination hover requires comparison chart")
    try:
        body_id = int(parts[0])
        partner = int(parts[1]) if len(parts) > 1 else None
    except ValueError as exc:
        raise SystemExit(f"malformed declination objectId {object_id!r}") from exc
    if interchart:
        contacts = [
            {"partner": int(b), "kind": kind, "orb": float(orb)}
            for _a, b, kind, orb in chart_dashboard.cross_declination_contacts(chrt, partner_chart, [body_id], [partner])
        ]
    else:
        body_ids = [entry["planet"] for entry in tables_service._aspects(
            chrt, tables_service.effective_display_options(options), planet_matrix_only=True,
        )["planets"]]
        contacts = chart_dashboard.declination_contacts(chrt, body_ids, body_id, partner).get(body_id, [])
    colour = _body_colour(chrt, body_id, options)
    from .display_palette import chart_body_color_role

    data = {
        "chart": chrt,
        "planet_index": body_id,
        "declination": _body_declination(chrt, body_id),
        "contacts": contacts,
        "pair": partner is not None,
        "colour": colour,
        "colour_role": chart_body_color_role(options, chrt, body_id, resolved_color=colour),
    }
    return {"kind": "declination", "object_id": body_id, "chart_role": "primary", "data": data}


def _lunar_conditions_payload(region) -> Optional[dict]:
    """Serialize the canonical lunar-condition state for a Moon region.

    The state itself belongs to ``engine.lunar_cycle``.  Keeping this adapter
    next to the region builder means inner- and outer-ring Moon inspectors use
    the exact chart object and Julian date that the hovered glyph represents.
    """
    if region.get("kind") != "planet" or int(region.get("object_id", -1)) != astrology.SE_MOON:
        return None
    chrt = region.get("data", {}).get("chart")
    if chrt is None:
        return None
    state = lunar_cycle.lunar_condition_snapshot(chrt, float(chrt.time.jd))
    return {
        "increasing_in_light": bool(state.increasing_in_light),
        "increasing_in_latitude": bool(state.increasing_in_latitude),
        "increasing_in_number": bool(state.increasing_in_number),
        "swift": bool(state.swift),
        "longitude_speed": float(state.longitude_speed),
        "longitude_acceleration": float(state.longitude_acceleration),
        "latitude": float(state.latitude),
        "latitude_speed": float(state.latitude_speed),
        "elongation": float(state.elongation),
        "exact_states": list(state.exact_states),
    }


def _vertex_region(chrt, partner_chart, options, chart_role):
    """Reproduce graphchart's Vertex hover-region data (graphchart.py:2174-2196,
    body_id == common.CHART_OBJECT_VERTEX). The Vertex is drawn via
    _iter_draw_body_ids with object_id = CHART_OBJECT_VERTEX and registered as a
    'planet' region carrying a 'title' of mtexts.txts['Vertex']. We hand
    chartinspector.build_flag_payload a kind='planet' region with that object_id;
    build_flag_payload calls _planet_name(CHART_OBJECT_VERTEX) → 'Vertex' and
    _planet_glyph(CHART_OBJECT_VERTEX) → the Vertex glyph (common.py:404,425).
    This is the fix for the prior bug where the Vertex resolved to sign 0."""
    body_id = common.CHART_OBJECT_VERTEX
    lon = _body_lon(chrt, body_id)
    if lon is None:
        raise SystemExit("vertex not present in chart")
    display_lon = lon
    data = {
        "chart": chrt,
        "partner_chart": partner_chart,
        "planet_index": body_id,
        "longitude": lon,
        "display_lon": display_lon,
        "house_index": _house_index(chrt, lon, options),
        "motion_marker": "",
        "speed_lon": None,
        "declination": _body_declination(chrt, body_id),
        "colour": _body_colour(chrt, body_id, options),
        "title": mtexts.txts.get("Vertex", "Vertex"),
    }
    return {"kind": "planet", "object_id": int(body_id), "chart_role": chart_role, "data": data}


def _fortune_region(chrt, options, chart_role="primary", partner_chart=None):
    lon = _body_lon(chrt, common.CHART_OBJECT_FORTUNE)
    display_lon = lon
    data = {
        "chart": chrt,
        "partner_chart": partner_chart,
        "longitude": lon,
        "display_lon": display_lon,
        "declination": _body_declination(chrt, common.CHART_OBJECT_FORTUNE),
        "house_index": _house_index(chrt, lon, options),
        "colour": _body_colour(chrt, common.CHART_OBJECT_FORTUNE, options),
    }
    return {"kind": "fortune", "object_id": "fortune", "chart_role": chart_role, "data": data}


def _syzygy_region(chrt, options, chart_role="primary", partner_chart=None):
    syz = getattr(chrt, "syzygy", None)
    try:
        lon = float(syz.lon)
    except Exception:
        raise SystemExit("syzygy not present in chart")
    display_lon = lon
    data = {
        "chart": chrt,
        "partner_chart": partner_chart,
        "longitude": lon,
        "display_lon": display_lon,
        "declination": syz.speculum[3],
        "house_index": _house_index(chrt, lon, options),
        "colour": tuple(getattr(options, "clrsigns", ())),
        "title": export_chart_json.prenatal_syzygy_label(chrt),
    }
    return {"kind": "syzygy", "object_id": "syzygy", "chart_role": chart_role, "data": data}


def _eclipse_region(chrt, options, chart_role="primary", partner_chart=None):
    try:
        event, _exact_jd, lon = eclipses.selected_prenatal_eclipse_point(chrt, options)
    except Exception:
        raise SystemExit("recent eclipse longitude unavailable")
    if getattr(event, "saros", None) in (None, "", eclipses._SAROS_UNSET):
        eclipses._assign_saros(event)
    is_solar = bool(getattr(event, "is_solar", False))
    eclipse_type = radixsignals._eclipse_kind_label(event)
    eclipse_kind = mtexts.txts.get("Solar2" if is_solar else "Lunar2", "Solar" if is_solar else "Lunar")
    title = mtexts.txts.get("EclipseLabelFormat", "{kind} {luminary} Eclipse").format(
        kind=eclipse_type,
        luminary=mtexts.txts.get(
            "EclipseSolar" if is_solar else "EclipseLunar",
            eclipse_kind,
        ),
    )
    title = export_chart_json.prenatal_eclipse_label(event, chrt, title)
    data = {
        "chart": chrt,
        "partner_chart": partner_chart,
        "longitude": lon,
        "display_lon": lon,
        "declination": _ecliptic_declination(chrt, lon),
        "house_index": _house_index(chrt, lon, options),
        "colour": tuple(getattr(options, "clrsigns", ())),
        "title": str(title),
        "eclipse_kind": str(eclipse_kind),
        "eclipse_type": str(eclipse_type),
        "saros": str(getattr(event, "saros", eclipses._SAROS_UNSET) or eclipses._SAROS_UNSET),
        "event_jd": float(getattr(event, "jdut", _exact_jd)),
        "is_solar": is_solar,
    }
    return {"kind": "eclipse", "object_id": "eclipse", "chart_role": chart_role, "data": data}


def _angle_region(chrt, partner_chart, options, angle_key, chart_role="primary"):
    object_id = _ANGLE_OBJECT_ID.get(angle_key, angle_key)
    ascmc = chrt.houses.ascmc
    if object_id == "asc":
        lon = chart.semantic_angle_longitude(chrt, "asc")
        declination = chrt.houses.ascmc2[houses.Houses.ASC][houses.Houses.DECL]
    elif object_id == "mc":
        lon = chart.semantic_angle_longitude(chrt, "mc")
        declination = chrt.houses.ascmc2[houses.Houses.MC][houses.Houses.DECL]
    elif object_id == "desc":
        lon = chart.semantic_angle_longitude(chrt, "dsc")
        declination = -chrt.houses.ascmc2[houses.Houses.ASC][houses.Houses.DECL]
    elif object_id == "ic":
        lon = chart.semantic_angle_longitude(chrt, "ic")
        declination = -chrt.houses.ascmc2[houses.Houses.MC][houses.Houses.DECL]
    else:
        raise SystemExit(f"unknown angle {angle_key}")
    display_lon = lon
    data = {
        "chart": chrt,
        "partner_chart": partner_chart,
        "longitude": lon,
        "display_lon": display_lon,
        "house_index": _ANGLE_HOUSE[object_id],
        "declination": declination,
        "colour": tuple(options.clrAscMC),
    }
    return {"kind": "angle", "object_id": object_id, "chart_role": chart_role, "data": data}


def _house_region(chrt, options, house_index, chart_role="primary"):
    house_index = max(1, int(house_index))
    lon = chrt.houses.cusps[house_index]
    display_lon = lon
    data = {"chart": chrt, "longitude": lon, "display_lon": display_lon,
            "declination": _ecliptic_declination(chrt, lon)}
    return {"kind": "house", "object_id": house_index, "chart_role": chart_role, "data": data}


def _sign_region(chrt, options, sign_index):
    sign_index = int(sign_index) % chart.Chart.SIGN_NUM
    return {"kind": "sign", "object_id": sign_index, "chart_role": "primary", "data": {"chart": chrt}}


# ---------------------------------------------------------------------------
# secondary_ring — outer-ring item hover (fixed star / lot / midpoint /
# asteroid / antiscia / contra / dodecatemoria). Faithful port of the
# graphchart ``data`` dicts (graphchart.py:3879-3897 fixstar, :4440-4453 lot,
# :4241-4257 midpoint, :4692-4710 antiscia/contra/dodec) consumed by
# chartinspector._build_secondary_ring_payload (chartinspector.py:1297). The
# React canvas emits the frontend OuterRingItem family ('fixstar', 'arabic_part',
# 'midpoint', 'asteroid', 'antiscia', 'contra_antiscia', 'dodecatemoria'); the
# daemon owns the meaning — re-deriving nature/formula/title from engine data.
# ---------------------------------------------------------------------------

# Frontend OuterRingItem.family → the family chartinspector keys on.
_RING_FAMILY_MAP = {
    "fixstar": "fixed_star",
    "fixed_star": "fixed_star",
    "arabic_part": "lot",
    "lot": "lot",
    "midpoint": "midpoint",
    "asteroid": "asteroid",
    "antiscia": "antiscia",
    "contra_antiscia": "contra_antiscia",
    "dodecatemoria": "dodecatemoria",
    "hybrid_hit": "secondary_ring",
    "parallel_transits": "parallel_transits",
}

# Overlay-family glyphs come from the planet that generated the projected point.
_OVERLAY_FAMILIES = {"antiscia", "contra_antiscia", "dodecatemoria"}


def _overlay_source_se_id(label):
    """Resolve an overlay source label back to its planet id when possible."""
    text = str(label or "").strip()
    if not text:
        return None
    normalized = text
    stripped = True
    while stripped:
        stripped = False
        for suffix in ("(12th)", "(D12)", "(d12)", "(T)"):
            if normalized.endswith(suffix):
                normalized = normalized[: -len(suffix)].strip()
                stripped = True
                break
    key = normalized.lower()
    if key in _PLANET_NAME_TO_SE:
        return _PLANET_NAME_TO_SE[key]
    for se_id in export_chart_json.PLANET_ID_MAP:
        try:
            if export_chart_json.planet_display_label(se_id).lower() == key:
                return int(se_id)
        except Exception:
            continue
    aliases = {
        "asc. node": astrology.SE_MEAN_NODE,
        "ascending node": astrology.SE_MEAN_NODE,
        "north node": astrology.SE_MEAN_NODE,
        "dsc. node": astrology.SE_TRUE_NODE,
        "descending node": astrology.SE_TRUE_NODE,
        "south node": astrology.SE_TRUE_NODE,
    }
    return aliases.get(key)


def _display_lon(chrt, options, lon):
    return util.normalize(lon)


def _find_fixstar(chrt, lon):
    """Nearest star in chrt.fixstars.data to *lon* (ecliptic). graphchart keys
    the hover by index; the daemon keys by longitude (the shared snapshot field)
    then reads the same NOMNAME/NAME slots."""
    fsdata = getattr(getattr(chrt, "fixstars", None), "data", None)
    if not fsdata:
        return None
    best = None
    best_diff = None
    for row in fsdata:
        diff = abs(util.normalize(row[fixstars_mod.FixStars.LON] - lon + 180.0) - 180.0)
        if best_diff is None or diff < best_diff:
            best_diff = diff
            best = row
    # Tolerate the rounding the snapshot longitude went through.
    if best is None or best_diff is None or best_diff > 0.05:
        return None
    return best


def _fill_asteroid_data(data, chrt, options, asteroid, outer):
    """Hover facts of a resolved asteroid ring item from its live body."""
    body_id = int(asteroid["bodyId"])
    data["body_id"] = body_id
    data["speed_lon"] = float(asteroid.get("speed", 0.0) or 0.0)
    data["declination"] = None
    for body in getattr(getattr(chrt, "asteroids", None), "asteroids", ()) or ():
        if int(getattr(body, "aId", -1)) != body_id:
            continue
        body_data = getattr(body, "data", ()) or ()
        if len(body_data) > 3:
            data["declination"] = float(body_data[3])
        if getattr(body, "number", None) is not None:
            data["asteroid_number"] = int(body.number)
        break
    data["motion_marker"] = _motion_marker(chrt, body_id, data["speed_lon"], options, outer)


def _find_asteroid(chrt, options, lon, label=""):
    """Resolve a rendered asteroid label back to its live ephemeris body."""
    try:
        items = common.collect_asteroid_ring_items(chrt, options, filter_hits=False)
    except Exception:
        return None
    best = None
    best_key = None
    wanted_label = str(label or "").strip().casefold()
    for item in items:
        try:
            diff = abs(util.normalize(float(item["lon"]) - float(lon) + 180.0) - 180.0)
        except (KeyError, TypeError, ValueError):
            continue
        label_penalty = int(
            bool(wanted_label)
            and str(item.get("name") or "").strip().casefold() != wanted_label
        )
        key = (label_penalty, diff)
        if best_key is None or key < best_key:
            best_key = key
            best = item
    if best is None or best_key is None or best_key[1] > 0.05:
        return None
    return best


def _secondary_ring_region(
    chrt,
    options,
    object_id,
    chart_role="primary",
    partner_chart=None,
):
    """Rebuild graphchart's secondary-ring ``data`` dict from the objectId
    ``family|longitude|label`` the React canvas emits for an outer-ring item.
    Astrolabe stars append their catalog code to resolve an exact star outside
    the chart's configured fixed-star selection."""
    parts = str(object_id).split("|")
    raw_family = parts[0] if parts else ""
    family = _RING_FAMILY_MAP.get(raw_family, raw_family or "secondary_ring")
    try:
        longitude = float(parts[1]) if len(parts) > 1 and parts[1] != "" else None
    except (TypeError, ValueError):
        longitude = None
    label = parts[2] if len(parts) > 2 else ""
    star_code = parts[3] if len(parts) > 3 and parts[3] else None
    display_lon = _display_lon(chrt, options, longitude) if longitude is not None else None

    data = {
        "chart": chrt,
        "partner_chart": partner_chart,
        "family": family,
        "title": label or None,
        "longitude": longitude,
        "display_lon": display_lon,
    }

    if family == "fixed_star" and (longitude is not None or star_code):
        selected_rows = getattr(getattr(chrt, "fixstars", None), "data", None) or ()
        if star_code:
            star = next(
                (row for row in selected_rows
                 if row[fixstars_mod.FixStars.NOMNAME] == star_code), None,
            )
        else:
            star = _find_fixstar(chrt, longitude)
        selected = star is not None
        if star is None and star_code:
            from webapp.daemon.astrolabe_service import astrolabe_star_rows
            star = next(iter(astrolabe_star_rows(chrt, (star_code,))), None)
        if star is not None:
            data["declination"] = star[fixstars_mod.FixStars.DECL]
            code = star[fixstars_mod.FixStars.NOMNAME]
            name = star[fixstars_mod.FixStars.NAME]
            data["fixstar_code"] = code
            data["fixstar_name"] = name
            data["fixstar_display_name"] = astrology.display_fixstar_name(code, options, name)
            data["fixstar_nature"] = fixedstar_natures.as_payload(code)
            data["fixstar_constellation"] = constellation_identity(code)
            if selected:
                data["fixstar_conjunctions"] = conjunction_facts(chrt, star, options)
        if not data.get("title"):
            data["title"] = label or data.get("fixstar_name") or "Fixed star"
    elif family == "asteroid" and longitude is not None:
        asteroid = _find_asteroid(chrt, options, longitude, label)
        if asteroid is not None:
            _fill_asteroid_data(data, chrt, options, asteroid, partner_chart is not None)
            data["title"] = str(asteroid.get("name") or label or "Asteroid")
        elif not data.get("title"):
            data["title"] = label or "Asteroid"
    elif family == "lot":
        # The formula this chart's sect and sex select; Fortune by its setting.
        sky = lots.ChartSky(chrt)
        if label == mtexts.txts.get("LotOfFortune", "Fortuna"):
            lot = lots.fortune_lot(getattr(options, "lotoffortune", lots.FORTUNE_MOON_SUN))
        else:
            lot = next((lot for lot in lots.catalog(options) if lot.name == label), None)
        formula_text = None
        if lot is not None:
            formula_text = lots.formula_text(lots.active_formula(lot, sky.day, sky.male)[0], options)
        data["formula"] = formula_text
        if not data.get("title"):
            data["title"] = label or "Lot"
    elif family in _OVERLAY_FAMILIES:
        # graphchart registers glyph + source_name for the projected point. The
        # label the canvas carries is the source body's name/glyph text.
        source_se_id = _overlay_source_se_id(label)
        if source_se_id is not None:
            source_name = export_chart_json.overlay_source_display_label(source_se_id, family, options)
            data["source_name"] = source_name
            data["title"] = source_name
            data["glyph"] = common.common.get_planet_glyph(source_se_id)
            data["glyph_font"] = "morinus"
        else:
            data["source_name"] = label or None
            data["glyph"] = ""
            data["glyph_font"] = "text"
            if not data.get("title"):
                data["title"] = label or family
    elif family == "parallel_transits":
        # With a partner, chrt is the transit chart the ring draws
        # (InspectorService.parallel_transit_partner): bodies and asteroids
        # take their own equatorial declination from it.
        transit_resolved = partner_chart is not None
        source_se_id = _overlay_source_se_id(label)
        if source_se_id is not None:
            data["source_name"] = export_chart_json.planet_display_label(source_se_id, options)
            data["glyph"] = common.common.get_planet_glyph(source_se_id)
            data["glyph_font"] = "morinus"
            if transit_resolved:
                data["declination"] = _body_declination(chrt, source_se_id)
        elif label == mtexts.txts.get("LotOfFortune", "Fortuna"):
            data["source_name"] = label
            data["glyph"] = common.common.fortune
            data["glyph_font"] = "morinus"
            if transit_resolved:
                data["declination"] = _body_declination(chrt, common.CHART_OBJECT_FORTUNE)
        else:
            data["source_name"] = label or None
            asteroid = (
                _find_asteroid(chrt, options, longitude, label)
                if transit_resolved and longitude is not None else None
            )
            if asteroid is not None:
                _fill_asteroid_data(data, chrt, options, asteroid, True)
        data["title"] = label or "Parallel Transit"
    else:
        if not data.get("title"):
            data["title"] = label or "Ring item"

    if longitude is not None and family in (
        "lot", "midpoint", "antiscia", "contra_antiscia", "dodecatemoria",
        "parallel_transits", "surveil", "secondary_ring",
    ) and not (family == "parallel_transits" and data.get("declination") is not None):
        data["declination"] = _ecliptic_declination(chrt, longitude)

    return {"kind": "secondary_ring", "object_id": object_id, "chart_role": chart_role, "data": data}


# ---------------------------------------------------------------------------
# aspect — aspect-glyph / aspect-line hover. Faithful port of
# graphchart._aspect_hover_data (graphchart.py:734) + the body-info builders
# (:776 planet, :789 angle, :805 fortune), consumed by the chartinspector
# 'aspect' branch (chartinspector.py:1099). The React canvas emits the same
# endpoint encoding the snapshot uses (export_chart_json.export_aspects:357):
# planet name strings + 'asc'/'mc'/'fortune'. objectId = 'p1:p2:type'.
# ---------------------------------------------------------------------------

# Inverse of export_chart_json.PLANET_ID_MAP (planet string id → SE id).
_PLANET_NAME_TO_SE = {name: se for se, name in export_chart_json.PLANET_ID_MAP.items()}


def _key_se(chrt, key):
    """Ephemeris id of a body key in this chart.

    PLANET_ID_MAP names both apogees "apogee", so the inverted map alone
    cannot tell them apart; the chart's mean/true apogee choice does.
    """
    if key == "apogee" and chrt is not None:
        return chart_bodies.apogee_id(getattr(chrt, "options", None))
    return _PLANET_NAME_TO_SE.get(key)


def _aspect_angle_lon(chrt, key):
    try:
        if key in ("asc", "mc", "dc", "dsc", "desc", "ic"):
            return float(chart.semantic_angle_longitude(chrt, key))
    except Exception:
        return None
    return None


def _aspect_angle_label(key):
    if key == "asc":
        return "Asc"
    if key == "mc":
        return "MC"
    if key in ("dc", "dsc", "desc"):
        return "DC"
    if key == "ic":
        return "IC"
    return "Angle"


def _aspect_point_lon(key):
    if not str(key).startswith("point:"):
        return None
    try:
        return float(str(key).rsplit(":", 1)[1])
    except Exception:
        return None


def _parse_aspect_object_id(object_id):
    parts = str(object_id).split(":")
    if len(parts) < 3:
        raise SystemExit(f"malformed aspect objectId {object_id!r}")
    type_str = parts[-1]
    endpoint_parts = parts[:-1]
    if endpoint_parts[0] == "point" and len(endpoint_parts) >= 6:
        p1_key = ":".join(endpoint_parts[:5])
        p2_key = ":".join(endpoint_parts[5:])
    elif len(endpoint_parts) >= 6 and endpoint_parts[1] == "point":
        p1_key = endpoint_parts[0]
        p2_key = ":".join(endpoint_parts[1:6])
    else:
        p1_key = endpoint_parts[0]
        p2_key = ":".join(endpoint_parts[1:])
    if not p1_key or not p2_key:
        raise SystemExit(f"malformed aspect objectId {object_id!r}")
    return p1_key, p2_key, type_str


def _aspect_cusp_lon(chrt, key):
    if not str(key).startswith("cusp"):
        return None
    try:
        index = int(key[4:])
        return float(chrt.houses.cusps[index]) if 1 <= index <= 12 else None
    except (ValueError, IndexError, AttributeError, TypeError):
        return None


def _aspect_body_info(chrt, key, role="primary"):
    """Mirror graphchart._planet_body_info / _angle_body_info / _fortune_body_info
    for a single aspect endpoint string."""
    cusp_lon = _aspect_cusp_lon(chrt, key)
    if cusp_lon is not None:
        return {"kind": "point", "label": str(int(key[4:])), "lon": cusp_lon, "role": role}
    angle_lon = _aspect_angle_lon(chrt, key)
    if angle_lon is not None:
        return {
            "kind": "angle",
            "label": _aspect_angle_label(key),
            "lon": float(angle_lon),
        }
    if key == "fortune":
        try:
            lon = chrt.fortune.fortune[fortune_mod.Fortune.LON]
        except Exception:
            lon = None
        return {
            "kind": "fortune",
            "label": mtexts.txts.get("Fortune", "Fortune"),
            "glyph": common.common.fortune,
            "lon": float(lon) if lon is not None else None,
        }
    if key == "vertex":
        try:
            lon = chrt.houses.ascmc[houses.Houses.VERTEX]
        except Exception:
            lon = None
        return {
            "kind": "vertex",
            "label": mtexts.txts.get("Vertex", "Vertex"),
            "lon": float(lon) if lon is not None else None,
        }
    if key == "syzygy":
        try:
            lon = chrt.syzygy.lon
        except Exception:
            lon = None
        return {
            "kind": "syzygy",
            "label": mtexts.txts.get("PrenatalSyzygy", "Syzygy"),
            "lon": float(lon) if lon is not None else None,
        }
    if key == "eclipse":
        _event, _jd, lon = eclipses.selected_prenatal_eclipse_point(chrt)
        return {"kind": "point", "label": eclipses.prenatal_eclipse_point_label(), "lon": lon, "role": role}
    point_lon = _aspect_point_lon(key)
    if point_lon is not None:
        return {
            "kind": "point",
            "label": mtexts.txts.get("Point", "Point"),
            "lon": float(point_lon),
        }
    se = _key_se(chrt, key)
    if se is None:
        return None
    obj = _body_obj(chrt, se)
    if obj is None:
        return None
    lon = obj.data[planets.Planet.LONG]
    speed = obj.data[planets.Planet.SPLON]
    return {
        "kind": "planet",
        "index": int(se),
        "lon": float(lon),
        "speed": float(speed) if speed is not None else None,
        "role": role,
    }


def _aspect_endpoint_motion(chrt, key):
    cusp_lon = _aspect_cusp_lon(chrt, key)
    if cusp_lon is not None:
        return (cusp_lon, 0.0, None)
    angle_lon = _aspect_angle_lon(chrt, key)
    if angle_lon is not None:
        return (float(angle_lon), 0.0, None)
    if key == "fortune":
        try:
            return (float(chrt.fortune.fortune[fortune_mod.Fortune.LON]), 0.0, None)
        except Exception:
            return (None, None, None)
    if key == "vertex":
        try:
            return (float(chrt.houses.ascmc[houses.Houses.VERTEX]), 0.0, None)
        except Exception:
            return (None, None, None)
    if key == "syzygy":
        try:
            return (float(chrt.syzygy.lon), 0.0, None)
        except Exception:
            return (None, None, None)
    if key == "eclipse":
        _event, _jd, lon = eclipses.selected_prenatal_eclipse_point(chrt)
        return (lon, 0.0, None)
    point_lon = _aspect_point_lon(key)
    if point_lon is not None:
        return (float(point_lon), 0.0, None)
    se = _key_se(chrt, key)
    if se is None:
        return (None, None, None)
    obj = _body_obj(chrt, se)
    if obj is None:
        return (None, None, None)
    try:
        return (
            float(obj.data[planets.Planet.LONG]),
            float(obj.data[planets.Planet.SPLON]),
            int(se),
        )
    except Exception:
        return (None, None, int(se))


def _aspect_endpoint_orbs(chrt, key, aspect_type):
    se = _key_se(chrt, key)
    if se is not None:
        try:
            return float(orb_policy.contributions(chrt.options)[chrt.get_planet_orb_index(se)][aspect_type])
        except Exception:
            return 0.0
    if _aspect_angle_lon(chrt, key) is not None or _aspect_cusp_lon(chrt, key) is not None:
        try:
            return float(chrt.options.orbisAscMC[aspect_type])
        except Exception:
            return 0.0
    return 0.0


# Aspect endpoint key -> untimed_chart point family (angles, Lots, Vertex and
# house cusps of an untimed chart are unsupported endpoints).
_ASPECT_KEY_FAMILIES = {
    "asc": "asc", "mc": "mc", "dc": "dsc", "dsc": "dsc", "desc": "dsc", "ic": "ic",
    "fortune": "fortune", "vertex": "vertex",
}


def _aspect_key_unsupported_reason(chrt, key):
    """``UNSUPPORTED_REASON`` when aspect endpoint *key* is an unsupported
    point of *chrt* (birth time unknown), else None."""
    key = str(key or "")
    family = _ASPECT_KEY_FAMILIES.get(key.lower())
    if family is None and _aspect_cusp_lon(chrt, key) is not None:
        family = "cusp"
    if family is None:
        return None
    return untimed_chart.point_unsupported_reason(chrt, family)


def _aspect_unsupported_reason(chrt, partner_chart, object_id):
    """Untimed reason for an aspect region whose endpoint is an unsupported
    point: same-chart keys answer for *chrt*; an interchart region's outer key
    answers for *partner_chart* (a transit's own angles stay supported)."""
    text = str(object_id)
    if text.startswith("interchart:"):
        parts = text.split(":")
        if len(parts) != 4:
            return None
        return (
            _aspect_key_unsupported_reason(chrt, parts[1])
            or (_aspect_key_unsupported_reason(partner_chart, parts[2]) if partner_chart is not None else None)
        )
    try:
        p1_key, p2_key, _type = _parse_aspect_object_id(text)
    except SystemExit:
        return None
    return _aspect_key_unsupported_reason(chrt, p1_key) or _aspect_key_unsupported_reason(chrt, p2_key)


def _aspect_from_region_type(chrt, p1_key, p2_key, aspect_type):
    try:
        aspect_type = int(aspect_type)
    except Exception:
        return None
    if aspect_type < 0 or aspect_type >= chart.Chart.ASPECT_NUM:
        return None
    lon1, speed1, se1 = _aspect_endpoint_motion(chrt, p1_key)
    lon2, speed2, se2 = _aspect_endpoint_motion(chrt, p2_key)
    if lon1 is None or lon2 is None:
        return None
    asp = chart.Asp()
    asp.typ = int(aspect_type)
    asp.dif = chart.Chart._aspect_distance_static(lon1, lon2)
    asp.aspdif = abs(asp.dif - chart.Chart.Aspects[int(aspect_type)])
    asp.exact = asp.aspdif <= float(getattr(chrt.options, "exact", 0.0))
    asp.max_orb = orb_policy.combiner(chrt.options)(
        _aspect_endpoint_orbs(chrt, p1_key, int(aspect_type)),
        _aspect_endpoint_orbs(chrt, p2_key, int(aspect_type)),
    )
    if asp.max_orb > 0.0 and asp.aspdif > asp.max_orb:
        return None
    try:
        asp.appl = bool(chrt._is_applying_dynamic(lon1, speed1 or 0.0, lon2, speed2 or 0.0, int(aspect_type)))
    except Exception:
        asp.appl = False
    return asp


def _interchart_aspect_from_region_type(inner_chart, outer_chart, options, inner_key, outer_key, aspect_type):
    try:
        aspect_type = int(aspect_type)
    except Exception:
        return None
    if aspect_type < 0 or aspect_type >= chart.Chart.ASPECT_NUM:
        return None
    inner_lon, inner_speed, inner_se = _aspect_endpoint_motion(inner_chart, inner_key)
    outer_lon, outer_speed, outer_se = _aspect_endpoint_motion(outer_chart, outer_key)
    if inner_lon is None or outer_lon is None:
        return None

    asp = chart.Asp()
    asp.typ = int(aspect_type)
    delta, distance = interchartaspects._aspect_delta(inner_lon, outer_lon, int(aspect_type))
    asp.dif = distance
    asp.aspdif = delta
    asp.exact = delta <= float(getattr(options, "exact", 0.0))
    asp.max_orb = orb_policy.combiner(options)(
        _aspect_endpoint_orbs(inner_chart, inner_key, int(aspect_type)),
        _aspect_endpoint_orbs(outer_chart, outer_key, int(aspect_type)),
    )
    if asp.max_orb > 0.0 and asp.aspdif > asp.max_orb:
        return None
    try:
        asp.appl = bool(
            chart.Chart.directed_aspect_state_from_motion(
                int(inner_se) if inner_se is not None else -1,
                int(outer_se) if outer_se is not None else -2,
                inner_lon,
                inner_speed or 0.0,
                outer_lon,
                outer_speed or 0.0,
                int(aspect_type),
            ).get("is_applying")
        )
    except Exception:
        asp.appl = False
    return asp


def _resolve_aspect(chrt, p1_key, p2_key, aspect_type=None):
    """Recompute the Asp object the renderer drew, via the same accessors
    export_chart_json.export_aspects used."""
    a = _key_se(chrt, p1_key)
    b = _key_se(chrt, p2_key)
    asp = None
    if a is not None and b is not None:
        asp = chrt.get_planetary_aspect(a, b)
    elif a is not None and p2_key in ("asc", "mc"):
        angle_idx = houses.Houses.ASC if p2_key == "asc" else houses.Houses.MC
        asp = chrt.get_ascmc_aspect(angle_idx, a)
    elif b is not None and p1_key in ("asc", "mc"):
        angle_idx = houses.Houses.ASC if p1_key == "asc" else houses.Houses.MC
        asp = chrt.get_ascmc_aspect(angle_idx, b)
    elif a is not None and p2_key == "fortune":
        asp = chrt.get_lof_aspect(a)
    elif b is not None and p1_key == "fortune":
        asp = chrt.get_lof_aspect(b)
    try:
        desired = int(aspect_type) if aspect_type is not None else None
    except Exception:
        desired = None
    if asp is not None and desired is not None:
        asp = asp.nearest(lambda typ: typ == desired)
    if asp is not None and asp.typ != chart.Chart.NONE:
        return asp
    fallback = _aspect_from_region_type(chrt, p1_key, p2_key, desired)
    if fallback is not None:
        return fallback
    return asp


def _aspect_hover_data(chrt, options, asp, body_a, body_b):
    """Faithful port of graphchart._aspect_hover_data (graphchart.py:734)."""
    clr = (0, 0, 0)
    try:
        clr = tuple(options.clraspect[asp.typ])
    except Exception:
        pass
    data = {
        "chart": chrt,
        "aspect_type": asp.typ,
        "colour": clr,
        "orb": float(getattr(asp, "aspdif", 0.0)),
        "exact": bool(getattr(asp, "exact", False)),
        "applying": bool(getattr(asp, "appl", False)),
    }
    if not isinstance(body_a, dict) or not isinstance(body_b, dict):
        return data
    actor, target = body_a, body_b
    a_speed = body_a.get("speed")
    b_speed = body_b.get("speed")
    if (
        body_a.get("kind") == "planet"
        and body_b.get("kind") == "planet"
        and a_speed is not None
        and b_speed is not None
    ):
        try:
            cross_role = body_a.get("role") != body_b.get("role")
            if cross_role:
                state = chartinspector.relative_cross_chart_aspect_state(body_a, body_b, int(asp.typ))
            else:
                state = chart.Chart.directed_aspect_state_from_motion(
                    int(body_a["index"]), int(body_b["index"]),
                    float(body_a["lon"]), float(a_speed),
                    float(body_b["lon"]), float(b_speed),
                    int(asp.typ),
                )
            # Same-chart aspects already carry the engine's canonical phase in
            # asp.appl.  Only a cross-ring relation needs role-relative motion.
            if state is not None and cross_role:
                data["applying"] = bool(state.get("is_applying"))
            if state is not None and state.get("actor_side") == "other":
                actor, target = body_b, body_a
            elif state is not None and state.get("actor_id") == int(body_b["index"]):
                actor, target = body_b, body_a
        except Exception:
            pass
    elif body_a.get("kind") != "planet" and body_b.get("kind") == "planet":
        actor, target = body_b, body_a
    data["actor"] = actor
    data["target"] = target
    # Whole-orb rules (Morin): both bodies within each other's orb, or one.
    if body_a.get("kind") == "planet" and body_b.get("kind") == "planet":
        try:
            cells = orb_policy.contributions(chrt.options)
            a_cell = float(cells[chrt.get_planet_orb_index(int(body_a["index"]))][int(asp.typ)])
            b_cell = float(cells[chrt.get_planet_orb_index(int(body_b["index"]))][int(asp.typ)])
            complete = orb_policy.contact_is_complete(chrt.options, a_cell, b_cell, float(asp.aspdif))
        except (AttributeError, IndexError, KeyError, TypeError, ValueError):
            complete = None
        if complete is not None:
            data["contact_complete"] = complete
    return data


def _aspect_region(chrt, options, object_id):
    p1_key, p2_key, type_str = _parse_aspect_object_id(object_id)
    try:
        aspect_type = int(type_str)
    except (TypeError, ValueError):
        aspect_type = chart.Chart.NONE
    asp = _resolve_aspect(chrt, p1_key, p2_key, aspect_type)
    if asp is None or asp.typ == chart.Chart.NONE:
        raise SystemExit(f"no aspect for {p1_key}/{p2_key}")
    body_a = _aspect_body_info(chrt, p1_key)
    body_b = _aspect_body_info(chrt, p2_key)
    data = _aspect_hover_data(chrt, options, asp, body_a, body_b)
    return {"kind": "aspect", "object_id": int(aspect_type), "chart_role": "primary", "data": data}


def _drishti_region(chrt, options, object_id):
    relations = harmonic_chart.varga_drishti_relations(
        chrt,
        getattr(options, "varga_drishti_mode", harmonic_chart.DEFAULT_DRISHTI_MODE),
        include_node_special=bool(
            getattr(options, "varga_node_special_drishti", False)
        ),
    )
    relation = next(
        (row for row in relations if str(row.get("id")) == str(object_id)),
        None,
    )
    if relation is None:
        raise SystemExit(f"no dṛṣṭi relation for {object_id}")
    actor_id = relation.get("actor_id")
    if actor_id is None:
        colour = tuple(common.get_sign_color(options, int(relation["actor_sign"])))
    else:
        colour = _body_colour(chrt, int(actor_id), options)
    return {
        "kind": "drishti",
        "object_id": str(object_id),
        "chart_role": "primary",
        "data": {
            "chart": chrt,
            "colour": colour,
            **relation,
        },
    }


def _interchart_aspect_region(chrt, partner_chart, options, object_id):
    parts = str(object_id).split(":")
    if len(parts) != 4 or parts[0] != "interchart":
        raise SystemExit(f"malformed interchart aspect objectId {object_id!r}")
    if partner_chart is None:
        raise SystemExit("interchart aspect hover requires comparison chart")
    _, inner_key, outer_key, type_str = parts
    try:
        aspect_type = int(type_str)
    except (TypeError, ValueError):
        aspect_type = chart.Chart.NONE
    inner_idx = _key_se(chrt, inner_key)
    outer_idx = _key_se(partner_chart, outer_key)

    asp = None
    if inner_idx is not None and outer_idx is not None:
        for candidate_outer, candidate_inner, candidate_asp in interchartaspects.calc_planetary_interchart_aspects(
            chrt,
            partner_chart,
            options,
        ):
            if (
                int(candidate_inner) == int(inner_idx)
                and int(candidate_outer) == int(outer_idx)
                and int(getattr(candidate_asp, "typ", chart.Chart.NONE)) == int(aspect_type)
            ):
                asp = candidate_asp
                break
    if asp is None:
        asp = _interchart_aspect_from_region_type(chrt, partner_chart, options, inner_key, outer_key, aspect_type)
    if asp is None or asp.typ == chart.Chart.NONE:
        raise SystemExit(f"no interchart aspect for {inner_key}/{outer_key}")

    body_a = _aspect_body_info(chrt, inner_key, role="primary")
    body_b = _aspect_body_info(partner_chart, outer_key, role="outer")
    data = _aspect_hover_data(chrt, options, asp, body_a, body_b)
    return {"kind": "aspect", "object_id": int(aspect_type), "chart_role": "primary", "data": data}


def _attach_multiwheel_ring_context(region: dict, context: Optional[dict]) -> None:
    """Attach the visible ring identities consumed by inspector formatters."""
    if not context:
        return
    data = region.setdefault("data", {})
    data["multiwheel_ring_numeral"] = context.get("currentNumeral")
    data["multiwheel_partner_numeral"] = context.get("partnerNumeral")
    endpoints = [
        data.get(endpoint_name)
        for endpoint_name in ("actor", "target")
    ]
    for endpoint_name in ("actor", "target"):
        endpoint = data.get(endpoint_name)
        if not isinstance(endpoint, dict):
            continue
        role = endpoint.get("role")
        if role not in ("primary", "outer"):
            other = endpoints[1] if endpoint is endpoints[0] else endpoints[0]
            other_role = other.get("role") if isinstance(other, dict) else None
            role = "outer" if other_role == "primary" else (
                "primary" if other_role == "outer" else None
            )
        if role == "outer":
            endpoint["ring_numeral"] = context.get("comparisonNumeral")
        elif role == "primary":
            endpoint["ring_numeral"] = context.get("primaryNumeral")


def _apply_multiwheel_payload_title(
    payload: Optional[dict],
    region: dict,
    context: Optional[dict],
) -> Optional[dict]:
    if not payload or not context or region.get("kind") == "aspect":
        return payload
    title = str(payload.get("title") or "").strip()
    numeral = str(context.get("currentNumeral") or "").strip()
    if title and numeral:
        payload["title"] = f"{numeral} {title}"
    return payload


# Region kinds that can sit on the outer ring (resolved against the comparison
# chart with the radix as partner, see ``_build_region``).
_OUTER_RING_KINDS = frozenset((
    "planet", "vertex", "fortune", "syzygy", "eclipse", "angle", "house", "secondary_ring",
))

# Region kind -> untimed_chart point family (birth time unknown).
_UNTIMED_REGION_FAMILIES = {"vertex": "vertex", "fortune": "fortune", "house": "cusp"}


class InspectorService:
    """Rebuilds the hovered chart and returns chartinspector.build_payload(...)."""

    def __init__(self) -> None:
        self._lock = threading.RLock()

    @staticmethod
    def _presentation_options(options):
        """Apply the active profile's color-only layer to inspector rendering.

        The resolved chart objects remain the live session objects.  Style
        profiles are deliberately non-mutating, so the inspector needs the
        same shallow presentation adapter as retained chart exporters to keep
        glyph, dignity, and aspect colors aligned with the visible wheel.
        Import lazily to keep the daemon service graph acyclic at startup.
        """
        from webapp.daemon.options_service import options_service

        return options_service.get_effective_style_chart_options(options)

    def resolve_chart(
        self,
        *,
        doc_id: Optional[str] = None,
        source: Optional[str] = None,
        name: str = "Morinus",
        here_now: bool = False,
        supplementary_kind: Optional[str] = None,
        comparison_name: Optional[str] = None,
        when_iso: Optional[str] = None,
        binding_payload: Optional[dict] = None,
        view_mode: Optional[int] = None,
        ring_index: Optional[int] = None,
        at_jd: Optional[float] = None,
    ):
        """Rebuild the hovered chart and its optional biwheel partner.

        Factored out of ``payload`` so sibling services (Zone B passages +
        pack alerts) reuse the exact same chart identity → chart object path.
        Returns ``(options, chrt, partner_chart)``.

        When ``doc_id`` is given, the chart pair is taken from the LIVE session
        document (the same objects the wheel is drawing) instead of reloading by
        ``name`` from a .jsonl file. This is the only path that works for a
        session-only chart — edited/unsaved, here-now, or derived — whose
        ``fpath`` is empty so name-based file lookup 404s. Lazy import keeps the
        service layering acyclic.
        """
        with self._lock:
            if doc_id and at_jd is not None:
                # A view that hovers a moment (Graphic Ephemeris): the transit
                # sky at that JD over the live radix, radix as partner.
                from webapp.daemon.workspace_service import workspace_service
                return workspace_service.inspector_charts_at_jd(doc_id, at_jd)
            if doc_id:
                from webapp.daemon.workspace_service import workspace_service
                return workspace_service.inspector_charts(
                    doc_id,
                    ring_index=ring_index,
                )
            opts = chart_snapshot_service.options
            source_path = str(Path(source).expanduser()) if source else str(export_chart_json.DEFAULT_SOURCE)
            if here_now:
                radix = chart_snapshot_service._build_here_now_chart(opts, when_iso=when_iso)
            else:
                radix, _ = export_chart_json.load_chart(source_path, opts, name=name)

            chrt = radix
            partner_chart = None
            if comparison_name:
                comparison, _ = export_chart_json.load_chart(source_path, opts, name=comparison_name)
                if view_mode is not None and int(view_mode) == 0:
                    chrt = radix
                    partner_chart = None
                else:
                    partner_chart = comparison
            elif supplementary_kind:
                if supplementary_kind not in SUPPLEMENTARY_KINDS:
                    raise SystemExit(f"unsupported supplementary kind {supplementary_kind!r}")
                derived = supplementary_service.build_chart(
                    radix=radix,
                    kind=supplementary_kind,
                    when=parse_when(when_iso),
                    binding_payload=binding_payload,
                )
                if derived is None:
                    raise SystemExit(f"could not build {supplementary_kind!r}")
                if view_mode is not None and int(view_mode) == 0:
                    chrt = derived
                    partner_chart = None
                else:
                    partner_chart = derived
            return opts, chrt, partner_chart

    @staticmethod
    def _ring_context(
        doc_id: Optional[str],
        ring_index: Optional[int],
    ) -> Optional[dict]:
        if not doc_id or ring_index is None:
            return None
        from webapp.daemon.workspace_service import workspace_service
        return workspace_service.inspector_ring_context(doc_id, ring_index)

    @staticmethod
    def _live_pd_context(doc_id: Optional[str]) -> Optional[dict]:
        if not doc_id:
            return None
        from webapp.daemon.workspace_service import workspace_service
        return workspace_service.inspector_pd_direction_context(str(doc_id))

    @staticmethod
    def parallel_transit_partner(doc_id, kind, object_id, chart_role, partner_chart):
        """The transit chart as the outer partner for a Parallel Transit ring
        item, so the item resolves against the sky the ring draws. Every other
        hover keeps the partner it had."""
        if (
            partner_chart is not None
            or not doc_id
            or kind != "secondary_ring"
            or chart_role != "outer"
            or str(object_id).split("|", 1)[0] != "parallel_transits"
        ):
            return partner_chart
        from webapp.daemon.workspace_service import workspace_service
        return workspace_service.inspector_parallel_transit_chart(str(doc_id))

    def build_region(self, chrt, partner_chart, options, kind: str, object_id: str, chart_role: str = "primary"):
        """Public alias for ``_build_region`` so sibling services can build the
        identical region dict Zone A hovers."""
        return self._build_region(chrt, partner_chart, options, kind, object_id, chart_role)

    def payload(
        self,
        *,
        kind: str,
        object_id: str,
        doc_id: Optional[str] = None,
        source: Optional[str] = None,
        name: str = "Morinus",
        here_now: bool = False,
        chart_role: str = "primary",
        supplementary_kind: Optional[str] = None,
        comparison_name: Optional[str] = None,
        when_iso: Optional[str] = None,
        binding_payload: Optional[dict] = None,
        view_mode: Optional[int] = None,
        ring_index: Optional[int] = None,
        defer_signals: bool = False,
        at_jd: Optional[float] = None,
    ) -> Optional[dict]:
        pd_context = self._live_pd_context(doc_id)
        # Resolve the chart the user is hovering (inner ring) + its biwheel
        # partner (outer ring), matching what the React hit-test hovers.
        opts, chrt, partner_chart = self.resolve_chart(
            doc_id=doc_id,
            source=source,
            name=name,
            here_now=here_now,
            supplementary_kind=supplementary_kind,
            comparison_name=comparison_name,
            when_iso=when_iso,
            binding_payload=binding_payload,
            view_mode=view_mode,
            ring_index=ring_index,
            at_jd=at_jd,
        )
        opts = self._presentation_options(opts)
        if pd_context is not None and kind == "aspect":
            raise SystemExit("ordinary aspect phase is unavailable in a PD-in-chart document")
        coordinate_context = ascensional_inspector.context(doc_id, kind, object_id, chart_role, ring_index)
        coordinate_payload = ascensional_inspector.special_payload(coordinate_context, compact=False)
        if coordinate_payload is not None:
            return coordinate_payload
        partner_chart = self.parallel_transit_partner(doc_id, kind, object_id, chart_role, partner_chart)
        region = self._build_region(chrt, partner_chart, opts, kind, object_id, chart_role)
        if kind == "term":
            return term_inspector.payload(region, opts, chrt=chrt)
        if kind == "decan":
            return decan_inspector.payload(region, opts, chrt=chrt)
        ring_context = self._ring_context(doc_id, ring_index)
        _attach_multiwheel_ring_context(region, ring_context)
        if pd_context is not None:
            region.setdefault("data", {})["pd_direction_context"] = True
        if defer_signals:
            payload = chartinspector.build_payload(region, opts, defer_signals=True)
        else:
            payload = chartinspector.build_payload(region, opts)
        payload = _apply_multiwheel_payload_title(payload, region, ring_context)
        lunar_conditions = _lunar_conditions_payload(region)
        if lunar_conditions is not None:
            payload["lunar_conditions"] = lunar_conditions
        return ascensional_inspector.decorate(payload, coordinate_context, compact=False)

    def flag_payload(
        self,
        *,
        kind: str,
        object_id: str,
        doc_id: Optional[str] = None,
        source: Optional[str] = None,
        name: str = "Morinus",
        here_now: bool = False,
        chart_role: str = "primary",
        supplementary_kind: Optional[str] = None,
        comparison_name: Optional[str] = None,
        when_iso: Optional[str] = None,
        binding_payload: Optional[dict] = None,
        view_mode: Optional[int] = None,
        ring_index: Optional[int] = None,
        defer_signals: bool = False,
        at_jd: Optional[float] = None,
    ) -> Optional[dict]:
        """Compact on-chart hover-flag payload — the OTHER chartinspector entry
        point (chartinspector.build_flag_payload, chartinspector.py:1148). The wx
        driver (workspace_shell._update_hover_flag, workspace_shell.py:5307) feeds
        it the SAME renderer hover region build_payload gets; the only difference
        is the builder. We reuse resolve_chart + _build_region verbatim so the
        chart identity / region dict is byte-for-byte what Zone A hovers, then
        call the real brain. No reimplementation — the daemon ships its JSON."""
        pd_context = self._live_pd_context(doc_id)
        opts, chrt, partner_chart = self.resolve_chart(
            doc_id=doc_id,
            source=source,
            name=name,
            here_now=here_now,
            supplementary_kind=supplementary_kind,
            comparison_name=comparison_name,
            when_iso=when_iso,
            binding_payload=binding_payload,
            view_mode=view_mode,
            ring_index=ring_index,
            at_jd=at_jd,
        )
        opts = self._presentation_options(opts)
        if pd_context is not None and kind == "aspect":
            raise SystemExit("ordinary aspect phase is unavailable in a PD-in-chart document")
        coordinate_context = ascensional_inspector.context(doc_id, kind, object_id, chart_role, ring_index)
        coordinate_payload = ascensional_inspector.special_payload(coordinate_context, compact=True)
        if coordinate_payload is not None:
            return coordinate_payload
        partner_chart = self.parallel_transit_partner(doc_id, kind, object_id, chart_role, partner_chart)
        region = self._build_region(chrt, partner_chart, opts, kind, object_id, chart_role)
        if kind == "term":
            return term_inspector.payload(region, opts, chrt=chrt, compact=True)
        if kind == "decan":
            return decan_inspector.payload(region, opts, chrt=chrt, compact=True)
        ring_context = self._ring_context(doc_id, ring_index)
        _attach_multiwheel_ring_context(region, ring_context)
        if pd_context is not None:
            region.setdefault("data", {})["pd_direction_context"] = True
        if defer_signals:
            payload = chartinspector.build_flag_payload(
                region,
                opts,
                defer_signals=True,
            )
        else:
            payload = chartinspector.build_flag_payload(region, opts)
        payload = _apply_multiwheel_payload_title(payload, region, ring_context)
        return ascensional_inspector.decorate(payload, coordinate_context, compact=True)

    def region_unsupported_reason(
        self, chrt, partner_chart, kind: str, object_id: str, chart_role: str = "primary",
    ) -> Optional[str]:
        """``untimed_chart.UNSUPPORTED_REASON`` when the hovered region is an
        unsupported point of its own chart (birth time unknown: angles, Vertex,
        Fortune, Lots, house cusps, or an aspect to one of them), else None.
        Resolves the ring exactly as ``_build_region`` does, so a transit
        ring's own angles over an untimed radix stay inspectable."""
        if chart_role == "outer" and partner_chart is not None and kind in _OUTER_RING_KINDS:
            chrt, partner_chart = partner_chart, chrt
        if kind == "aspect":
            return _aspect_unsupported_reason(chrt, partner_chart, object_id)
        family = _UNTIMED_REGION_FAMILIES.get(kind)
        if kind == "planet":
            try:
                family = "vertex" if int(object_id) == common.CHART_OBJECT_VERTEX else None
            except (TypeError, ValueError):
                family = None
        elif kind == "angle":
            family = _ASPECT_KEY_FAMILIES.get(str(object_id).lower(), "asc")
        elif kind == "secondary_ring":
            raw_family = str(object_id).split("|", 1)[0]
            family = "lot" if _RING_FAMILY_MAP.get(raw_family) == "lot" else None
        if family is None:
            return None
        return untimed_chart.point_unsupported_reason(chrt, family)

    def _build_region(self, chrt, partner_chart, options, kind: str, object_id: str, chart_role: str = "primary"):
        reason = self.region_unsupported_reason(chrt, partner_chart, kind, object_id, chart_role)
        if reason is not None:
            # Same 404 contract as a point the chart does not carry.
            raise SystemExit(f"{kind} {object_id} unsupported: {reason}")
        # OUTER-ring body → resolve against the comparison chart, with the radix
        # as the partner. graphchart does this exact swap (partner_chart =
        # self.chart if outer else self.chart2, graphchart.py:2157-2159). Only the
        # body kinds plus role-bearing secondary-ring labels can sit on the
        # outer ring, including cusp targets; sign / aspect stay primary.
        if chart_role == "outer" and partner_chart is not None and kind in _OUTER_RING_KINDS:
            chrt, partner_chart = partner_chart, chrt
        if kind == "planet":
            return _planet_region(chrt, partner_chart, options, int(object_id), chart_role)
        if kind == "vertex":
            return _vertex_region(chrt, partner_chart, options, chart_role)
        if kind == "fortune":
            return _fortune_region(chrt, options, chart_role, partner_chart=partner_chart)
        if kind == "syzygy":
            return _syzygy_region(chrt, options, chart_role, partner_chart=partner_chart)
        if kind == "eclipse":
            return _eclipse_region(chrt, options, chart_role, partner_chart=partner_chart)
        if kind == "angle":
            return _angle_region(chrt, partner_chart, options, str(object_id), chart_role)
        if kind == "house":
            return _house_region(chrt, options, int(object_id), chart_role)
        if kind == "sign":
            return _sign_region(chrt, options, int(object_id))
        if kind == "term":
            return term_inspector.build_region(getattr(chrt, "options", options), object_id)
        if kind == "decan":
            return decan_inspector.build_region(getattr(chrt, "options", options), object_id)
        if kind == "secondary_ring":
            return _secondary_ring_region(
                chrt,
                options,
                str(object_id),
                chart_role,
                partner_chart=partner_chart,
            )
        if kind == "aspect":
            if str(object_id).startswith("interchart:"):
                return _interchart_aspect_region(chrt, partner_chart, options, str(object_id))
            return _aspect_region(chrt, options, str(object_id))
        if kind == "drishti":
            return _drishti_region(chrt, options, str(object_id))
        if kind == "declination":
            return _declination_region(chrt, options, str(object_id), partner_chart)
        # Unknown kind → build_payload returns the empty-state payload.
        return {"kind": kind, "object_id": object_id, "chart_role": "primary", "data": {}}


inspector_service = InspectorService()
