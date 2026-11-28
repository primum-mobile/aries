# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Chart dashboard payload: module data for singleton charts.

Tab on a singleton (radix-only) chart switches the wheel to the dashboard,
where it yields space to three modules: the triangular aspect grid, the
declination scale and the Moon status list. Shift+Tab switches it on every
chart that has one (``dashboard_kind``): a biwheel shows a square cross grid
between its two rings, a composite or Davison chart the triangle grid. Those
charts have their own switch (``pair_dashboard``), off by default: they never
open in the dashboard until the user turns it on, and then it persists. The
declination scale and the Moon list stay with radix charts
(decisions 2026-11-26).
The mode, the module toggles and their settings are display options owned
here; React renders this payload and computes no astrology.

The aspect grid shares the Aspects table's cell truth
(``tables_service._aspects``). Declinations and obliquity come from the
engine chart; the Moon status from the same engine sources the Luna
inspector uses (lunar condition snapshot, void of course under the configured
policy, lunar day under the configured anchor, mansion in the configured
manazil frame).
"""
from __future__ import annotations

from typing import Any

import astrology
import chart as chart_mod
import common
import lunar
import manazil
import planets

MODULE_OPTIONS = (
    ("aspectGrid", "dashboard_aspect_grid"),
    ("declination", "dashboard_declination"),
    ("moon", "dashboard_moon"),
)


DashboardKind = str  # "radix" | "relationship" | "biwheel"


def dashboard_kind(session: dict, comparison, ring_charts, presentation: dict) -> DashboardKind | None:
    """Which dashboard a chart view has, if any.

    ``radix``: a singleton chart with no derived binding (every module).
    ``relationship``: a composite or Davison chart drawn on its own (the
    triangle grid). ``biwheel``: two rings, any technique (the cross grid
    between them). Multi-wheels, PD in chart, parallel transits and
    non-zodiacal coordinate modes have none."""
    if (
        session.get('launcher_kind') == 'pd_in_chart'
        or session.get('parallel_transits_enabled')
        or (presentation or {}).get('coordinateMode', 'zodiacal') != 'zodiacal'
    ):
        return None
    rings = len(ring_charts or ())
    if comparison is None and rings < 2:
        if session.get('supplementary_feature_kind') is not None:
            return None
        compound = session.get('compound_kind')
        if not compound:
            return 'radix'
        return 'relationship' if compound == 'composite_from_synastry' else None
    if comparison is not None and rings < 3:
        return 'biwheel'
    return None


def dashboard_eligible(session: dict, comparison, ring_charts, presentation: dict) -> bool:
    """Singleton (radix-only) charts: no derived binding, no second ring."""
    return dashboard_kind(session, comparison, ring_charts, presentation) == 'radix'


def dashboard_state(options, eligible: bool, force_modules: bool = False, kind: DashboardKind | None = None) -> dict[str, Any]:
    """``force_modules`` (poster export) turns every module on, whatever the
    screen's dashboard shows; the module settings stay the user's.
    ``kind`` (default: ``radix`` when eligible) sets the modules: a radix
    chart follows the module settings; every other kind shows the grid alone,
    whatever the radix dashboard's grid setting."""
    kind = kind if kind is not None else ('radix' if eligible else None)
    eligible = kind is not None
    modules = {key: bool(force_modules or getattr(options, attr, True)) for key, attr in MODULE_OPTIONS}
    if kind not in (None, 'radix'):
        # The grid is the whole dashboard there: Shift+Tab alone switches it;
        # the module settings belong to the radix dashboard.
        modules = {"aspectGrid": True, "declination": False, "moon": False}
    return {
        "eligible": bool(eligible),
        **({"kind": kind} if kind else {}),
        # A radix chart follows the Tab dashboard; biwheels, composite and
        # Davison have their own switch, off until the user turns it on.
        "enabled": bool(force_modules or (eligible and getattr(
            options, 'chart_dashboard' if kind == 'radix' else 'pair_dashboard', False))),
        "modules": modules,
        "gridOrbs": bool(getattr(options, 'dashboard_grid_orbs', True)),
        "gridLarge": bool(getattr(options, 'dashboard_grid_large', False)),
        # Grid turned 90 degrees into the top-left corner, chart data bottom left.
        # Heavy ∥ / # cell marks for declination parallels in orb.
        "gridParallels": bool(getattr(options, 'dashboard_grid_parallels', True)),
        "declinationMirrored": bool(getattr(options, 'dashboard_declination_mirrored', False)),
        "moonAllBodies": bool(getattr(options, 'dashboard_moon_all_bodies', False)),
        # Wide surfaces too keep the horizontal bar (placement A2).
        "declinationHorizontal": bool(getattr(options, 'dashboard_declination_horizontal', False)),
    }


MAJOR_ASPECTS = frozenset((
    chart_mod.Chart.CONJUNCTIO, chart_mod.Chart.SEXTIL, chart_mod.Chart.QUADRAT,
    chart_mod.Chart.TRIGON, chart_mod.Chart.OPPOSITIO,
))
# Moon Last/Next default to the traditional planets (Sun through Saturn).
TRADITIONAL_PLANETS = frozenset(range(astrology.SE_SUN, astrology.SE_SATURN + 1))


def wheel_draws_aspect_type(options, aspect_type: int) -> bool:
    """Minor aspect types appear only while the wheel draws them
    (export_chart_json.shown_aspect: master switch, per-type switch, and
    the traditional filter, which admits majors only)."""
    if aspect_type in MAJOR_ASPECTS:
        return True
    aspects = list(getattr(options, 'aspect', []) or [])
    return bool(
        getattr(options, 'aspects', True)
        and not getattr(options, 'traditionalaspects', False)
        and 0 <= aspect_type < len(aspects)
        and aspects[aspect_type]
    )


def dashboard_payload(
    chrt, options, eligible: bool, include_modules: bool = True, force_modules: bool = False,
    *, kind: DashboardKind | None = None, comparison=None, cross: dict[str, Any] | None = None,
    planet_body_ids: list[int] | None = None,
) -> dict[str, Any]:
    """Dashboard state plus, when the dashboard shows, its module data.

    ``force_modules=True`` returns every module's data for the chart even when
    the dashboard is off (the astrolabe poster's widget choices).

    ``include_modules=False`` (a time step while the dashboard view is hidden)
    marks the module data as omitted; the frontend refreshes once if the
    dashboard is then shown before a full snapshot has replaced the step.

    ``kind="biwheel"`` with ``comparison`` and ``cross`` (the snapshot's
    between-ring aspects and the two chart names, ``cross_grid_payload``)
    carries the cross grid in place of the triangle's cells."""
    state = dashboard_state(options, eligible, force_modules, kind)
    if not state["enabled"] or not any(state["modules"].values()):
        return state
    if not include_modules:
        state["dataOmitted"] = True
        return state
    from webapp.daemon import inspector_service, tables_service

    display_options = tables_service.effective_display_options(options)
    matrix = tables_service._aspects(
        chrt, display_options, planet_matrix_only=True,
        aspect_filter=lambda typ: wheel_draws_aspect_type(options, typ),
        planet_body_ids=planet_body_ids,
    )
    # Each body carries the wheel's own motion marker (R, SR/SD at a
    # station, or "") for the Moon rows and the declination strip.
    state["bodies"] = [
        {**entry, "motion": inspector_service._motion_marker(
            chrt, entry["planet"], float(body.data[planets.Planet.SPLON]),
            options if planet_body_ids is not None else chrt.options, False)}
        if (body := chrt.get_planet_body(entry["planet"])) is not None else entry
        for entry in matrix["planets"]
    ]
    if state["modules"]["aspectGrid"]:
        if state.get("kind") == "biwheel":
            if comparison is not None and cross is not None:
                state["cross"] = cross_grid_payload(chrt, comparison, options, display_options, state["bodies"], cross)
        else:
            state["grid"] = {"cells": matrix["cells"]}
    if state["modules"]["declination"]:
        state["declination"] = declination_payload(chrt, matrix["planets"])
    if state["modules"]["moon"]:
        # The Moon rows' palette is the chart's own options; when those are
        # the options just resolved, the one style lookup serves both.
        state["moon"] = moon_payload(
            chrt, options, matrix,
            display_options=display_options if chrt.options is options else None,
        )
    return state


def _truncated_orb(orb: float) -> str:
    """One decimal, truncated like the triangle grid (tables_service orb_text)."""
    whole, dot, frac = str(float(orb)).partition('.')
    return whole + dot + (frac[0] if frac else "")


def cross_grid_payload(
    chrt, comparison, options, display_options, inner_bodies: list[dict[str, Any]], cross: dict[str, Any],
) -> dict[str, Any]:
    """Square cross grid of a biwheel: the inner chart's grid bodies down the
    side (``inner_bodies``, the radix dashboard bodies), the outer chart's
    same bodies across the top (its own colours), and one cell per in-orb
    aspect between them. Cells are the wheel's own between-ring aspects
    (``cross["aspects"]``: snapshot ``interChartAspects``, keyed by snapshot
    planet ids), filtered to the aspect types the wheel draws. A cell also
    carries ``parallel`` for a between-chart parallel or contraparallel in
    orb (``cross_declination_contacts``), with or without an aspect."""
    from webapp.daemon import tables_service
    from webapp.frontend.scripts import export_chart_json

    planet_ids = export_chart_json.PLANET_ID_MAP
    outer_matrix = tables_service._aspects(
        comparison, display_options, planet_matrix_only=True,
        aspect_filter=lambda typ: wheel_draws_aspect_type(options, typ),
    )
    inner_set = {int(b["planet"]) for b in inner_bodies}
    outer = [entry for entry in outer_matrix["planets"] if int(entry["planet"]) in inner_set]
    by_id = {planet_ids.get(int(b["planet"])): int(b["planet"]) for b in inner_bodies}
    cells: dict[str, dict[str, Any]] = {}
    for aspect in cross.get("aspects") or ():
        a = by_id.get(aspect.get("inner"))
        b = by_id.get(aspect.get("outer"))
        typ = aspect.get("type")
        if a is None or b is None or typ is None or not wheel_draws_aspect_type(options, int(typ)):
            continue
        glyph, glyph_role = common.common.aspect_glyph(int(typ))
        color = tables_service._rgb_hex(display_options.clraspect[int(typ)])
        cell: dict[str, Any] = {
            "aspectType": int(typ),
            "glyph": glyph,
            "glyphFont": glyph_role,
            "orb": _truncated_orb(aspect.get("orb", 0.0)),
            "orbDegrees": float(aspect.get("orb", 0.0)),
        }
        tables_service._set_semantic_color(cell, color, tables_service.aspect_color_role(display_options, int(typ), resolved_color=color))
        if aspect.get("applying"):
            cell["applying"] = True
        cells[f"planet:{a}:planet:{b}"] = cell
    outer_ids = [int(entry["planet"]) for entry in outer]
    for a, b, kind, _orb in cross_declination_contacts(chrt, comparison, [int(x["planet"]) for x in inner_bodies], outer_ids):
        cells.setdefault(f"planet:{a}:planet:{b}", {})["parallel"] = kind
    return {
        "innerName": str(cross.get("innerName") or ""),
        "outerName": str(cross.get("outerName") or ""),
        "outer": outer,
        "cells": cells,
    }


def _declinations(chrt, body_ids) -> dict[int, float]:
    decl = {}
    for pid in body_ids:
        body = chrt.get_planet_body(pid) if pid != common.CHART_OBJECT_VERTEX else None
        data = getattr(body, 'dataEqu', None) if body is not None else None
        if data is not None:
            decl[int(pid)] = float(data[planets.Planet.DECLEQU])
    return decl


def _parallel_kind_and_orb(flag, d1: float, d2: float) -> tuple[str, float] | None:
    if flag == chart_mod.Chart.PARALLEL:
        return 'parallel', abs(d1 - d2)
    if flag == chart_mod.Chart.CONTRAPARALLEL:
        return 'contraparallel', abs(abs(d1) - abs(d2))
    return None


def cross_declination_contacts(inner, outer, inner_ids, outer_ids) -> list[tuple[int, int, str, float]]:
    """Between-chart parallels and contraparallels in orb of a biwheel:
    ``(inner body, outer body, kind, orb)`` from the engine's in-orb flag
    (``Chart.get_cross_chart_planetary_aspect(...).parallel``, the inner
    chart's declination orbs, as the between-ring aspects use its options)."""
    if inner is None or outer is None:
        return []
    inner_decl = _declinations(inner, inner_ids)
    outer_decl = _declinations(outer, outer_ids)
    out = []
    for a, da in inner_decl.items():
        for b, db in outer_decl.items():
            if {a, b} == {astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE}:
                continue
            try:
                flag = inner.get_cross_chart_planetary_aspect(a, outer, b).parallel
            except Exception:
                continue
            found = _parallel_kind_and_orb(flag, da, db)
            if found is not None:
                out.append((a, b, found[0], float(found[1])))
    return out


def declination_contacts(chrt, body_ids, se_id=None, partner=None) -> dict[int, list[dict[str, Any]]]:
    """Parallels and contraparallels in orb, per body: the engine's in-orb flag
    (``Asp.parallel``, the same source as the grid's cell marks) with the
    declination separation it tests as the orb (parallel |d1 - d2|,
    contraparallel ||d1| - |d2||). ``se_id``/``partner`` narrow the result."""
    decl = _declinations(chrt, body_ids)
    ids = list(decl)
    contacts: dict[int, list[dict[str, Any]]] = {pid: [] for pid in ids if se_id is None or pid == se_id}
    for i, a in enumerate(ids):
        for b in ids[i + 1:]:
            if se_id is not None and se_id not in (a, b):
                continue
            if partner is not None and partner not in (a, b):
                continue
            try:
                flag = chrt.get_planetary_aspect(a, b).parallel
            except Exception:
                continue
            found = _parallel_kind_and_orb(flag, decl[a], decl[b])
            if found is None:
                continue
            kind, orb = found
            for own, other in ((a, b), (b, a)):
                if own in contacts:
                    contacts[own].append({"partner": int(other), "kind": kind, "orb": float(orb)})
    for rows in contacts.values():
        rows.sort(key=lambda row: row["orb"])
    return contacts


def declination_payload(chrt, bodies: list[dict[str, Any]]) -> dict[str, Any]:
    """Engine declinations (planets.Planet.dataEqu) for the grid's bodies, with
    each body's parallels and contraparallels in orb (strip hover)."""
    points = []
    for entry in bodies:
        body = chrt.get_planet_body(entry["planet"])
        data = getattr(body, 'dataEqu', None) if body is not None else None
        if data is None:
            continue
        points.append({"planet": int(entry["planet"]), "declination": float(data[planets.Planet.DECLEQU])})
    contacts = declination_contacts(chrt, [entry["planet"] for entry in bodies])
    return {
        "obliquity": float(chrt.obl[0]),
        "points": points,
        "contacts": {str(pid): rows for pid, rows in contacts.items()},
    }


def _lunar_day(chrt, options) -> dict[str, Any]:
    anchor = getattr(options, 'lunar_day_anchor', lunar.ANCHOR_TRUE)
    true_day = int(lunar.lunation_day_true(chrt))
    mean_day = int(lunar.lunation_day_mean(chrt))
    if anchor == lunar.ANCHOR_MEAN:
        return {"day": mean_day, "meanDay": None}
    if anchor == lunar.ANCHOR_BOTH and mean_day != true_day:
        return {"day": true_day, "meanDay": mean_day}
    return {"day": true_day, "meanDay": None}


def _mansion(chrt, options, moon_lon: float, jd: float) -> dict[str, Any]:
    frame_lon = manazil.resolve_chart_lon(
        moon_lon,
        getattr(options, 'manazil_zodiac', manazil.ZODIAC_AUTO),
        float(getattr(chrt, 'ayanamsha_offset', 0.0) or getattr(chrt, 'ayanamsha', 0.0) or 0.0),
        jd,
        getattr(options, 'ayanamsha', 0) != 0,
    )
    index, _degree_in, entry = manazil.mansion_of(frame_lon)
    return {
        "number": index + 1,
        "arabic": entry["name_ar"],
        "transliteration": entry["name_translit"],
    }


def _moon_search_target(chrt, pid: int, angles: tuple[float, ...]):
    """(id, ephemeris code, shift, angles) for the lunar contact search.

    The north node follows the chart's mean/true choice; the south node is
    that node + 180. Other calculated points (apogees, Vertex) have no
    ephemeris trajectory here and are unsupported.
    """
    node = astrology.SE_MEAN_NODE if getattr(chrt.options, 'meannode', True) else astrology.SE_TRUE_NODE
    if pid == astrology.SE_MEAN_NODE:
        return pid, node, 0.0, angles[:1]
    if pid == astrology.SE_TRUE_NODE:
        return pid, node, 180.0, angles[:1]
    if astrology.SE_SUN <= pid <= astrology.SE_PLUTO or pid == astrology.SE_CHIRON:
        return pid, pid, 0.0, angles
    return None


_SKY_UNSET = object()


def moon_course(chrt, body_ids, all_bodies: bool = False, options=None, sky=_SKY_UNSET):
    """Last and next exact Moon contacts, in time order: ``(last, next)``
    ``void_of_course.LunarContact`` (body, angle, jd) or None each, plus the
    aspect type of each searched angle.

    The one Moon Last/Next rule, shared by the dashboard Moon list and the
    Inspector's Moon rows. Next is the earliest solved perfection and Last the
    most recent one, with the major aspects plus any minor types the wheel
    draws. Orbs and the Moon's sign do not limit them; a body moving toward
    the Moon can perfect before a nearer one moving away. Targets are the
    traditional planets unless ``all_bodies``. Unavailable outside the chart's
    own sky (symbolic charts). ``sky`` is a caller's
    ``void_of_course.chart_sky(chrt, TRADITIONAL)`` result (None when it was
    unavailable or failed), so one build checks the sky once.
    """
    from engine import void_of_course

    moon = astrology.SE_MOON
    options = options if options is not None else chrt.options
    types = [t for t in range(chart_mod.Chart.ASPECT_NUM) if wheel_draws_aspect_type(options, t)]
    angles = tuple(chart_mod.Chart.Aspects[t] for t in types)
    type_of = dict(zip(angles, types))
    targets = []
    for pid in body_ids:
        if pid == moon or not (all_bodies or pid in TRADITIONAL_PLANETS):
            continue
        target = _moon_search_target(chrt, pid, angles)
        if target is not None and chrt.get_planet_body(pid) is not None:
            targets.append(target)
    found = (None, None)
    try:
        if sky is _SKY_UNSET:
            sky = void_of_course.chart_sky(chrt, void_of_course.TRADITIONAL)
        if sky is not None and targets:
            jd, context = sky
            found = void_of_course.lunar_contacts(jd, tuple(targets), context)
    except (ValueError, RuntimeError):
        pass
    return found[0], found[1], type_of


def _moon_contacts(
    chrt, matrix: dict[str, Any], all_bodies: bool = False, options=None,
    sky=_SKY_UNSET, display_options=None,
) -> dict[str, Any]:
    """Dashboard rows for ``moon_course`` over the grid's bodies.

    ``display_options`` is ``effective_display_options(chrt.options)`` when
    the caller already holds it."""
    from webapp.daemon import tables_service

    moon = astrology.SE_MOON
    ids = [entry["planet"] for entry in matrix["planets"]]
    if moon not in ids:
        return {"last": None, "next": None}
    last, upcoming, type_of = moon_course(chrt, ids, all_bodies, options, sky)
    found = (last, upcoming)
    if display_options is None:
        display_options = tables_service.effective_display_options(chrt.options)
    moon_lon = chrt.get_planet_body(moon).data[planets.Planet.LONG]

    def row(contact, applying: bool):
        if contact is None:
            return None
        aspect_type = type_of[contact.angle]
        lon = chrt.get_planet_body(contact.body).data[planets.Planet.LONG]
        color = tables_service._rgb_hex(display_options.clraspect[aspect_type])
        result = {
            "planet": int(contact.body),
            "aspectType": int(aspect_type),
            "glyph": common.common.aspect_glyph(aspect_type)[0],
            "orb": float(chart_mod.Chart._aspect_orb_delta(moon_lon, lon, aspect_type)),
            "applying": applying,
        }
        tables_service._set_semantic_color(
            result, color,
            tables_service.aspect_color_role(display_options, aspect_type, resolved_color=color),
        )
        return result

    return {"last": row(found[0], False), "next": row(found[1], True)}


def _void_of_course(chrt, options, sky) -> bool | None:
    """``void_of_course.for_chart(chrt, options).is_void`` from the sky the
    build already checked for the traditional planets; the modern policy also
    checks the outer planets, exactly as for_chart's own sky check does."""
    from engine import void_of_course

    policy = void_of_course.normalize_policy(
        getattr(options, "voidcoursepolicy", void_of_course.HELLENISTIC))
    if policy == void_of_course.MODERN:
        outer = void_of_course.MODERN_PLANETS[len(void_of_course.TRADITIONAL):]
        sky = void_of_course.extend_sky(chrt, sky, outer)
    if sky is None:
        return None
    return void_of_course.is_void_at(sky[0], policy, sky[1])


def moon_payload(chrt, options, matrix: dict[str, Any], display_options=None) -> dict[str, Any]:
    from engine import lunar_cycle, void_of_course

    jd = float(chrt.time.jd)
    state = lunar_cycle.lunar_condition_snapshot(chrt, jd)
    moon = chrt.planets.planets[astrology.SE_MOON]
    # One sky check serves the void state and the Last/Next contacts.
    try:
        sky = void_of_course.chart_sky(chrt, void_of_course.TRADITIONAL)
    except (ValueError, RuntimeError):
        sky, void = None, {"isVoid": None}
    else:
        try:
            void = {"isVoid": _void_of_course(chrt, options, sky)}
        except (ValueError, RuntimeError):
            void = {"isVoid": None}
    return {
        "elongation": float(state.elongation),
        "increasingInLight": bool(state.increasing_in_light),
        "increasingInLatitude": bool(state.increasing_in_latitude),
        "swift": bool(state.swift),
        "longitudeSpeed": float(state.longitude_speed),
        # The Inspector's speed arrow: the engine's speed trend, none at the
        # exact slowest/fastest turning point.
        "speedTrend": (
            None if {lunar_cycle.LUNAR_EXACT_SLOWEST, lunar_cycle.LUNAR_EXACT_FASTEST} & set(state.exact_states)
            else ("up" if state.increasing_in_number else "down")
        ),
        # The chart's own Moon (topocentric when the chart is), as in the
        # positions table; rising/falling stays the geocentric condition.
        "latitude": float(moon.data[planets.Planet.LAT]),
        "lunarDay": _lunar_day(chrt, options),
        # Shown only where the Inspector shows lunar mansions.
        "mansion": (
            _mansion(chrt, options, float(moon.data[planets.Planet.LONG]), jd)
            if getattr(options, 'show_manzil_in_inspector', True) else None
        ),
        "voidOfCourse": void,
        **_moon_contacts(
            chrt, matrix, bool(getattr(options, 'dashboard_moon_all_bodies', False)), options,
            sky, display_options,
        ),
    }
