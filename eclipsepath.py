# -*- coding: utf-8 -*-
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Solar eclipse map GeoJSON in the style of the NASA/Espenak global figure.

The output is plain WGS84 GeoJSON for the MapLibre/OpenStreetMap view. Swiss
Ephemeris locates the event (``swe_sol_eclipse_when_glob``); the shadow
geometry (central line, umbral limits, umbra outlines, magnitude curves,
penumbral limits, isochrones of maximum, sunrise/sunset curves, contacts) comes
from the Besselian-element modules ``eclipsegeometry`` and ``eclipsecurves``.
This module splits those curves for the map (antimeridian, Mercator polar fill
limit) and assembles the FeatureCollection.
"""

from __future__ import annotations

from functools import lru_cache
import math

import astrology
import eclipsecurves


SEFLG = astrology.SEFLG_SWIEPH
DEFAULT_SAMPLE_SECONDS = 120
POLAR_FILL_LAT_LIMIT = 82.0
COORD_DIGITS = 4


class EclipsePathError(Exception):
    pass


def _flag_int(value) -> int:
    if isinstance(value, (list, tuple)):
        for item in value:
            try:
                return int(item)
            except Exception:
                continue
        return 0
    try:
        return int(value)
    except Exception:
        return 0


def _is_finite_number(value) -> bool:
    try:
        return math.isfinite(float(value))
    except Exception:
        return False


def _normalize_lon(lon: float) -> float:
    value = (float(lon) + 180.0) % 360.0 - 180.0
    if value == -180.0:
        return 180.0
    return value


def _parse_when_glob_result(result):
    if not isinstance(result, tuple):
        return 0, ()
    retflag = 0
    tret = ()
    for item in result:
        if isinstance(item, (int, float)) and not retflag:
            retflag = int(item)
        elif isinstance(item, (list, tuple)) and len(item) == 1 and not retflag:
            retflag = _flag_int(item)
        elif (
            isinstance(item, (list, tuple)) and
            len(item) >= 10 and
            all(isinstance(v, (int, float)) for v in item[:10])
        ):
            tret = tuple(float(v) for v in item[:10])
    return retflag, tret


def _parse_where_result(result):
    if not isinstance(result, tuple):
        return 0, None, None
    retflag = 0
    geopos = None
    attr = None
    for item in result:
        if isinstance(item, (int, float)) and not retflag:
            retflag = int(item)
        elif isinstance(item, (list, tuple)) and len(item) == 1 and not retflag:
            retflag = _flag_int(item)
        elif isinstance(item, (list, tuple)) and len(item) >= 11 and isinstance(item[0], (int, float)):
            attr = tuple(float(v) for v in item)
        elif isinstance(item, (list, tuple)) and len(item) >= 2 and isinstance(item[0], (int, float)):
            if geopos is None:
                geopos = (float(item[0]), float(item[1]))
    return retflag, geopos, attr


def _sol_when_glob(jdut: float):
    try:
        result = astrology.swe_sol_eclipse_when_glob(float(jdut), SEFLG, 0, 0)
    except TypeError:
        result = astrology.swe_sol_eclipse_when_glob(float(jdut), SEFLG, 0)
    return _parse_when_glob_result(result)


def _sol_where(jdut: float):
    result = astrology.swe_sol_eclipse_where(float(jdut), SEFLG)
    return _parse_where_result(result)


def _find_event_near(jdut: float):
    target = float(jdut)
    cursor = target - 40.0
    closest = None
    for _ in range(12):
        retflag, tret = _sol_when_glob(cursor)
        if not retflag or not tret or not _is_finite_number(tret[0]):
            break
        tmax = float(tret[0])
        if closest is None or abs(tmax - target) < abs(float(closest[1][0]) - target):
            closest = (retflag, tret)
        if abs(tmax - target) <= 2.0:
            return retflag, tret
        if tmax > target + 2.0:
            break
        cursor = tmax + 0.01
    if closest is not None and abs(float(closest[1][0]) - target) <= 5.0:
        return closest
    raise EclipsePathError("Swiss Ephemeris could not locate the matching solar eclipse.")


def _event_interval(tret, fallback_jdut: float) -> tuple[float, float]:
    def pair(a, b):
        if len(tret) <= max(a, b):
            return None
        start = float(tret[a])
        end = float(tret[b])
        if _is_finite_number(start) and _is_finite_number(end) and end > start:
            return start, end
        return None

    for indices in ((6, 7), (4, 5), (2, 3)):
        found = pair(*indices)
        if found is not None:
            return found
    return float(fallback_jdut) - 0.08, float(fallback_jdut) + 0.08


def _solar_kind(retflag: int) -> str:
    retflag = int(retflag)
    if retflag & astrology.SE_ECL_ANNULAR_TOTAL:
        return "hybrid"
    if retflag & astrology.SE_ECL_TOTAL:
        return "total"
    if retflag & astrology.SE_ECL_ANNULAR:
        return "annular"
    if retflag & astrology.SE_ECL_PARTIAL:
        return "partial"
    return "solar"


def _utc_label(jdut: float) -> str:
    y, m, d, h = astrology.swe_revjul(float(jdut), astrology.SE_GREG_CAL)
    hh = int(h)
    mm = int((h - hh) * 60.0)
    ss = int(round((((h - hh) * 60.0) - mm) * 60.0))
    if ss == 60:
        ss = 0
        mm += 1
    if mm == 60:
        mm = 0
        hh += 1
    return "%04d-%02d-%02d %02d:%02d:%02d UT" % (int(y), int(m), int(d), hh, mm, ss)


def _split_antimeridian(coords):
    if len(coords) < 2:
        return []
    segments = []
    current = [coords[0]]
    for coord in coords[1:]:
        prev = current[-1]
        prev_lon = _normalize_lon(float(prev[0]))
        cur_lon = _normalize_lon(float(coord[0]))
        delta = cur_lon - prev_lon
        if abs(delta) > 180.0:
            if delta > 0.0:
                boundary = -180.0
                cur_unwrapped = cur_lon - 360.0
            else:
                boundary = 180.0
                cur_unwrapped = cur_lon + 360.0
            denom = cur_unwrapped - prev_lon
            ratio = 0.0 if abs(denom) < 1e-12 else (boundary - prev_lon) / denom
            ratio = max(0.0, min(1.0, ratio))
            boundary_lat = float(prev[1]) + (float(coord[1]) - float(prev[1])) * ratio
            current.append([boundary, boundary_lat])
            if len(current) > 1:
                segments.append(current)
            opposite = 180.0 if boundary < 0.0 else -180.0
            current = [[opposite, boundary_lat], [_normalize_lon(cur_lon), float(coord[1])]]
        else:
            current.append([cur_lon, float(coord[1])])
    if len(current) > 1:
        segments.append(current)
    return segments


def _has_antimeridian_jump(coords) -> bool:
    if len(coords) < 2:
        return False
    for prev, cur in zip(coords, coords[1:]):
        if abs(float(cur[0]) - float(prev[0])) > 180.0:
            return True
    return False


def _path_coord_is_renderable(coord) -> bool:
    try:
        return abs(float(coord[1])) <= POLAR_FILL_LAT_LIMIT
    except Exception:
        return False


def _ring_for_span(left, right, start: int, end: int):
    if end - start < 1:
        return None
    ring = [list(coord) for coord in left[start:end + 1]]
    ring.extend(list(coord) for coord in reversed(right[start:end + 1]))
    if any(not _path_coord_is_renderable(coord) for coord in ring):
        return None
    if ring[0] != ring[-1]:
        ring.append(list(ring[0]))
    return ring


def _clip_polygon_longitude(coords, boundary: float, keep_greater: bool):
    if len(coords) < 3:
        return []
    output = []
    previous = coords[-1]
    previous_inside = previous[0] >= boundary if keep_greater else previous[0] <= boundary
    for current in coords:
        current_inside = current[0] >= boundary if keep_greater else current[0] <= boundary
        if current_inside != previous_inside:
            span = current[0] - previous[0]
            if abs(span) > 1e-12:
                fraction = (boundary - previous[0]) / span
                output.append([
                    boundary,
                    previous[1] + (current[1] - previous[1]) * fraction,
                ])
        if current_inside:
            output.append(list(current))
        previous = current
        previous_inside = current_inside
    return output


def _ring_area(coords) -> float:
    if len(coords) < 3:
        return 0.0
    return 0.5 * sum(
        a[0] * b[1] - b[0] * a[1]
        for a, b in zip(coords, coords[1:] + coords[:1])
    )


def _split_ring_antimeridian(ring):
    """Split one narrow unwrapped path ring into dateline-safe polygons."""
    if len(ring) < 4:
        return []
    source = [list(coord) for coord in ring]
    if source[0] == source[-1]:
        source.pop()
    if len(source) < 3:
        return []

    unwrapped = [[_normalize_lon(float(source[0][0])), float(source[0][1])]]
    for coord in source[1:]:
        lon = _normalize_lon(float(coord[0]))
        previous_lon = unwrapped[-1][0]
        while lon - previous_lon > 180.0:
            lon -= 360.0
        while lon - previous_lon < -180.0:
            lon += 360.0
        unwrapped.append([lon, float(coord[1])])

    min_lon = min(coord[0] for coord in unwrapped)
    max_lon = max(coord[0] for coord in unwrapped)
    first_band = math.floor((min_lon + 180.0) / 360.0)
    last_band = math.floor((max_lon + 180.0) / 360.0)
    if first_band == last_band:
        shifted = [[coord[0] - 360.0 * first_band, coord[1]] for coord in unwrapped]
        shifted.append(list(shifted[0]))
        return [shifted]
    pieces = []
    for band in range(first_band, last_band + 1):
        west = -180.0 + 360.0 * band
        east = 180.0 + 360.0 * band
        clipped = _clip_polygon_longitude(unwrapped, west, True)
        clipped = _clip_polygon_longitude(clipped, east, False)
        if len(clipped) < 3 or abs(_ring_area(clipped)) < 1e-9:
            continue
        shifted = [[coord[0] - 360.0 * band, coord[1]] for coord in clipped]
        if shifted[0] != shifted[-1]:
            shifted.append(list(shifted[0]))
        pieces.append(shifted)
    return pieces


def _segment_rings_for_span(left, right, start: int, end: int):
    rings = []
    for index in range(start, end):
        ring = _ring_for_span(left, right, index, index + 1)
        if ring is None:
            continue
        rings.extend(_split_ring_antimeridian(ring))
    return rings


def _path_polygons(left, right):
    if len(left) < 2 or len(right) < 2 or len(left) != len(right):
        return []
    polygons = []
    span_start = None
    count = len(left)

    def close_span(end_index: int) -> None:
        nonlocal span_start
        if span_start is None:
            return
        ring = _ring_for_span(left, right, span_start, end_index)
        if ring is not None:
            polygons.extend([[piece] for piece in _split_ring_antimeridian(ring)])
        else:
            polygons.extend([[r] for r in _segment_rings_for_span(left, right, span_start, end_index)])
        span_start = None

    for index in range(count):
        safe = _path_coord_is_renderable(left[index]) and _path_coord_is_renderable(right[index])
        if safe:
            if span_start is None:
                span_start = index
        else:
            close_span(index - 1)
    close_span(count - 1)
    return polygons


def _polar_path_polygons(left, right):
    """Return small true-coordinate strip pieces omitted from Mercator fill.

    The normal path polygons deliberately stop before the Web Mercator ceiling
    so MapLibre cannot turn a polar/antimeridian crossing into a world-sized
    fill.  These segment quads are retained in the payload for the globe's
    polar canvas only; they are never handed to MapLibre's GeoJSON renderer.
    """
    if len(left) < 2 or len(right) < 2 or len(left) != len(right):
        return []
    polygons = []
    for index in range(len(left) - 1):
        segment = (left[index], left[index + 1], right[index + 1], right[index])
        if not any(abs(float(coord[1])) > POLAR_FILL_LAT_LIMIT for coord in segment):
            continue
        ring = [list(coord) for coord in segment]
        ring.append(list(ring[0]))
        polygons.append([ring])
    return polygons


def _path_polygon(left, right):
    polygons = _path_polygons(left, right)
    if len(polygons) == 1 and polygons[0]:
        return polygons[0][0]
    return None


def _feature(kind: str, geometry_type: str, coordinates, properties=None):
    props = dict(properties or {})
    props["kind"] = kind
    return {
        "type": "Feature",
        "geometry": {
            "type": geometry_type,
            "coordinates": coordinates,
        },
        "properties": props,
    }




def _iso_utc(jdut: float) -> str:
    """ISO 8601 UTC instant, to the second."""
    label = _utc_label(jdut)  # "YYYY-MM-DD HH:MM:SS UT"
    return label[:10] + "T" + label[11:19] + "Z"


def _hour_minute(jdut: float) -> tuple[int, int]:
    minutes = int(round(((float(jdut) - 0.5) % 1.0) * 1440.0)) % 1440
    return minutes // 60, minutes % 60


def _run_coords(run) -> list[list[float]]:
    return [[round(_normalize_lon(p[1]), COORD_DIGITS), round(p[2], COORD_DIGITS)] for p in run]


def _multiline(runs) -> list:
    segments = []
    for run in runs:
        segments.extend(_split_antimeridian(_run_coords(run)))
    return [segment for segment in segments if len(segment) >= 2]


def _encloses_pole(ring) -> bool:
    total = 0.0
    for a, b in zip(ring, ring[1:]):
        total += _normalize_lon(float(b[0]) - float(a[0]))
    return abs(total) > 180.0


def _outline_geometry(ring):
    coords = [[round(c[0], COORD_DIGITS), round(c[1], COORD_DIGITS)] for c in ring]
    if _encloses_pole(coords) or any(not _path_coord_is_renderable(c) for c in coords):
        return None
    pieces = _split_ring_antimeridian(coords)
    if not pieces:
        return None
    if len(pieces) == 1:
        return "Polygon", [pieces[0]]
    return "MultiPolygon", [[piece] for piece in pieces]


def _rounded_pair(lon: float, lat: float) -> list[float]:
    return [round(_normalize_lon(lon), COORD_DIGITS), round(lat, COORD_DIGITS)]


@lru_cache(maxsize=16)
def _eclipse_geometry(jd_max: float, jd_begin: float, jd_end: float, step_seconds: int):
    return eclipsecurves.compute_eclipse_geometry(
        jd_max, jd_begin, jd_end, step_days=step_seconds / 86400.0,
    )


def _line_feature(features: list, kind: str, runs, properties) -> None:
    coords = _multiline(runs)
    if coords:
        features.append(_feature(kind, "MultiLineString", coords, properties))


def build_solar_eclipse_path_geojson(event_or_jdut, retflag=None, sample_seconds=DEFAULT_SAMPLE_SECONDS):
    """Return the GeoJSON FeatureCollection of a solar eclipse's shadow geometry.

    ``event_or_jdut`` can be an ``eclipses.EclipseEvent`` or a Julian Day UT.
    Central eclipses carry the umbral/antumbral path; every solar eclipse,
    partial ones included, carries the penumbral curves, isochrones,
    sunrise/sunset curves, contacts and greatest eclipse.
    """
    if hasattr(event_or_jdut, "jdut"):
        jdut = float(getattr(event_or_jdut, "jdut"))
        if retflag is None:
            retflag = getattr(event_or_jdut, "retflag", 0)
        if not bool(getattr(event_or_jdut, "is_solar", False)):
            raise EclipsePathError("Only solar eclipses have terrestrial shadow paths.")
    else:
        jdut = float(event_or_jdut)
    event_retflag, tret = _find_event_near(jdut)
    retflag = _flag_int(retflag) or int(event_retflag)

    jdut_max = float(tret[0]) if tret and _is_finite_number(tret[0]) else jdut
    begin, end = _event_interval(tret, jdut_max)
    if len(tret) > 3 and _is_finite_number(tret[2]) and _is_finite_number(tret[3]) and tret[3] > tret[2]:
        begin, end = float(tret[2]), float(tret[3])
    step_seconds = max(30, int(sample_seconds))
    try:
        geo = _eclipse_geometry(round(jdut_max, 8), round(begin, 8), round(end, 8), step_seconds)
    except eclipsecurves.EclipseGeometryError as exc:
        raise EclipsePathError(str(exc)) from exc

    kind = _solar_kind(retflag)
    base_props = {
        "event_type": kind,
        "label": "%s solar eclipse path" % kind.title(),
        "jd_ut": geo.jd_ge,
        "utc": _utc_label(geo.jd_ge),
        "source": "Besselian elements from Swiss Ephemeris apparent Sun and Moon",
        "sample_seconds": step_seconds,
        "width_source": "Northern and southern umbral/antumbral limits from Besselian elements",
        "precision_note": (
            "Smooth-limb shadow cones on the WGS84 ellipsoid at sea level; lunar limb profile, "
            "refraction and topography are not applied. Maximum is the least distance from the shadow axis."
        ),
        "delta_t_seconds": round(geo.delta_t_seconds, 1),
        "gamma": round(geo.gamma, 5),
    }
    event_props = {"event_type": kind}
    features: list = []

    polygons = _path_polygons(geo.path_north, geo.path_south)
    polar_polygons = _polar_path_polygons(geo.path_north, geo.path_south)
    center = _multiline(geo.center)
    if polygons:
        features.append(_feature(
            "ECLIPSE_PATH",
            "Polygon" if len(polygons) == 1 else "MultiPolygon",
            polygons[0] if len(polygons) == 1 else polygons,
            dict(base_props, display="core-shadow", segment_count=len(polygons)),
        ))
    elif center:
        features.append(_feature("ECLIPSE_SHADOW", "MultiLineString", center, dict(base_props, display="soft-ribbon")))
    if polar_polygons:
        features.append(_feature(
            "ECLIPSE_POLAR_PATH",
            "MultiPolygon",
            polar_polygons,
            dict(
                base_props,
                display="polar-core-shadow",
                polar_fill_lat_limit=POLAR_FILL_LAT_LIMIT,
                segment_count=len(polar_polygons),
            ),
        ))
    if center:
        features.append(_feature("ECLIPSE_CENTER", "MultiLineString", center, base_props))
    for edge, side in (("north", "left"), ("south", "right")):
        _line_feature(features, "ECLIPSE_LIMIT", geo.limits.get(edge) or [], dict(base_props, side=side, edge=edge))

    for t, ring in geo.outlines:
        shape = _outline_geometry(ring)
        if shape is not None:
            features.append(_feature(
                "ECLIPSE_UMBRA_OUTLINE", shape[0], shape[1],
                dict(event_props, jd_ut=t, utc=_iso_utc(t), interval_minutes=geo.outline_interval_min),
            ))
    for level, side, runs in geo.magnitude_isolines:
        _line_feature(features, "ECLIPSE_MAGNITUDE_ISOLINE", runs, dict(event_props, magnitude=level, side=side))
    for side in ("north", "south"):
        _line_feature(features, "ECLIPSE_PENUMBRA_LIMIT", geo.penumbra_limits.get(side) or [], dict(event_props, side=side))
    for t, runs in geo.isochrones:
        hour, minute = _hour_minute(t)
        _line_feature(features, "ECLIPSE_ISOCHRONE", runs, dict(
            event_props, jd_ut=t, utc=_iso_utc(t), hour=hour, minute=minute,
        ))
    for phase in eclipsecurves.RISE_SET_PHASES:
        _line_feature(features, "ECLIPSE_RISE_SET", geo.rise_set.get(phase) or [], dict(event_props, phase=phase))
    for contact in geo.contacts:
        features.append(_feature("ECLIPSE_CONTACT", "Point", _rounded_pair(contact.lon, contact.lat), dict(
            event_props, contact=contact.name, jd_ut=contact.jd_ut, utc=_iso_utc(contact.jd_ut),
        )))

    max_props = dict(
        base_props,
        label="%s maximum eclipse" % kind.title(),
        magnitude=round(geo.magnitude, 5),
        obscuration=round(geo.obscuration, 5),
    )
    if geo.width_km is not None:
        max_props["width_km"] = round(geo.width_km, 1)
    features.append(_feature("ECLIPSE_MAX", "Point", _rounded_pair(geo.ge_lon, geo.ge_lat), max_props))
    features.append(_feature("ECLIPSE_SUBSOLAR", "Point", _rounded_pair(*geo.subsolar), dict(
        event_props, jd_ut=geo.jd_ge, utc=_iso_utc(geo.jd_ge),
    )))

    return {
        "type": "FeatureCollection",
        "features": features,
        "properties": base_props,
    }
