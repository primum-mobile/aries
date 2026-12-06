# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

"""Wx-free generic embedded table payloads for workspace-hosted tables.

Packet 05A migrates the row payload contract for the simple Morinus table
family.  The wx owners still define the visual grid, but the webapp consumes
daemon-owned rows: React renders the supplied text/glyph cells and computes no
astrology.
"""
from __future__ import annotations

import copy
import datetime
import math
import re
import unicodedata
from collections import OrderedDict
from dataclasses import dataclass
from typing import Any, Callable

import astrology
import almutens
import asteroids
import chart_bodies
import chart
import chart_points
import common
import customerpd
import dateformat
import decennials
import eclipses
import firdaria
import fixstardirs
import fortune
import houses
import lots
import manazil
import mtexts
import munprofections
import node_mirror
import planets
import profections
import profectionsmonthly
import profectiontable
import primdirs
import radixsignals
import triplicitydirections
import transits
import untimed_chart
import util
import vimshottari
import zodiacalreleasing
from angleatbirth import compute_contacts
from engine import chart_factory, orb_policy
from engine import calendar_policy
from engine import paranatellonta
from engine import planetary_state
from engine import void_of_course
from webapp.daemon.chart_service import chart_snapshot_service
from engine.dignity_display import chart_dignity_color
from webapp.daemon.display_palette import (
    aspect_color_role,
    chart_body_color_role,
    effective_display_options,
    sign_color_role,
)
from webapp.daemon.event_time import EVENT_TABLE_TIME_UT, DefaultLocationClock, table_event_clock
from webapp.daemon.primdir_points import semantic_planet_point
from webapp.daemon.speculum_speed import (
    SPEED_DISPLAY_CATALOG,
    SPEED_DISPLAY_DAILY,
    SPEED_DISPLAY_PERCENT,
    SPEED_DISPLAY_WORDS,
    STATIONARY_MAX_PERCENT,
    motion_word,
    motion_word_text,
    motion_word_texts,
    normalize_speed_display_mode,
    relative_speed_percent,
)
from webapp.daemon.speculum_schema import (
    HOUSE_POSITION_FIELD_IDS as SPECULUM_HOUSE_POSITION_FIELD_IDS,
    PLACIDIAN as SPECULUM_PLACIDIAN,
    REGIO_HOURLY_DISTANCE_IDX as SPECULUM_REGIO_HOURLY_DISTANCE_IDX,
    REGIOMONTAN as SPECULUM_REGIOMONTAN,
    column_group as speculum_column_group,
    columns_for_index,
    index_for_house_system,
)
from webapp.daemon.table_catalog import TABLE_CATALOG


Cell = dict[str, Any]
Row = dict[str, Any]


@dataclass(frozen=True)
class TableDef:
    table_id: str
    title: str
    source: str
    builder: Callable[[Any, Any], dict[str, Any]]


def _txt(key: str, fallback: str) -> str:
    return str(mtexts.txts.get(key, fallback))


def _column(column_id: str, label: str, *, align: str = "left", kind: str = "text") -> dict:
    return {"id": column_id, "label": label, "align": align, "kind": kind}


def _object_house_cell(chrt, lon: float) -> Cell:
    """House membership for a longitude in the chart's selected zodiac."""
    try:
        house = int(chrt.houses.getHousePos(util.normalize(float(lon)), None)) + 1
        if 1 <= house <= 12:
            return _text(house, sort_value=house)
    except (AttributeError, TypeError, ValueError):
        pass
    return _text("")


def _text(
    value: Any = "",
    *,
    align: str | None = None,
    emphasis: str | None = None,
    sort_value: Any = None,
    font_role: str | None = None,
    direction: str | None = None,
) -> Cell:
    cell: Cell = {"text": "" if value is None else str(value)}
    if align:
        cell["align"] = align
    if emphasis:
        cell["emphasis"] = emphasis
    if sort_value is not None:
        cell["sortValue"] = sort_value
    if font_role:
        cell["fontRole"] = font_role
    if direction:
        cell["dir"] = direction
    return cell


def _glyph(
    value: Any = "",
    *,
    text: str = "",
    export_text: str | None = None,
    export_symbol_text: str | None = None,
    align: str | None = "center",
    emphasis: str | None = None,
) -> Cell:
    cell: Cell = {"glyph": "" if value is None else str(value)}
    if text:
        cell["text"] = text
    if export_text:
        cell["exportText"] = str(export_text)
    if export_symbol_text:
        cell["exportSymbolText"] = str(export_symbol_text)
    if align:
        cell["align"] = align
    if emphasis:
        cell["emphasis"] = emphasis
    return cell


def _runs(*runs: tuple[str, str | bool]) -> Cell:
    out = []
    for text, glyph in runs:
        if text:
            run = {"text": str(text), "glyph": bool(glyph)}
            if glyph:
                run["exportText"] = _glyph_export_text(text)
                export_symbol = _glyph_export_symbol_text(text)
                if export_symbol:
                    run["exportSymbolText"] = export_symbol
            out.append(run)
    cell = {"runs": out, "exportText": _plain_text_from_runs(out)}
    if any(run.get("exportSymbolText") for run in out):
        cell["exportSymbolText"] = _plain_text_from_runs(out, use_symbols=True)
    return cell


def _row(
    row_id: str,
    cells: list[Cell],
    *,
    meta: dict[str, Any] | None = None,
    temporal: dict[str, Any] | None = None,
    emphasis: str | None = None,
) -> Row:
    result: Row = {"id": row_id, "cells": cells}
    if meta:
        result["meta"] = meta
    if temporal:
        result["temporal"] = temporal
    if emphasis:
        result["emphasis"] = emphasis
    return result


def _rgb_hex(color: Any) -> str | None:
    # Options colors are (r, g, b) tuples; ship CSS hex so React never owns
    # palette resolution.
    try:
        r, g, b = (int(c) for c in tuple(color)[:3])
        return "#%02x%02x%02x" % (max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b)))
    except Exception:
        return None


def _set_semantic_color(
    target: dict[str, Any],
    color: str | None,
    role: str | None,
    *,
    color_key: str = "color",
    role_key: str = "colorRole",
) -> None:
    """Keep the historical literal while adding a live CSS paint role."""
    if color:
        target[color_key] = color
    if role:
        target[role_key] = role


def _planet_color_role(planet_id: Any, chrt, options, color: str | None) -> str | None:
    return chart_body_color_role(
        options,
        chrt,
        planet_id,
        is_vertex=planet_id == common.CHART_OBJECT_VERTEX,
        resolved_color=color,
    )


def _fortune_color_role(chrt, options, color: str | None) -> str | None:
    return chart_body_color_role(
        options,
        chrt,
        planets.Planets.PLANETS_NUM - 1,
        is_fortune=True,
        resolved_color=color,
    )


def _paint_fortune(target: dict[str, Any], chrt, options) -> dict[str, Any]:
    """The Lot of Fortune glyph's colour and live role, as on the wheel:
    useplanetcolors -> clrindividual[11], else peregrine."""
    color = (_rgb_hex((list(getattr(options, "clrindividual", None) or []) + [None] * 12)[11])
             if getattr(options, "useplanetcolors", False)
             else _rgb_hex(getattr(options, "clrperegrin", None)))
    _set_semantic_color(target, color, _fortune_color_role(chrt, options, color))
    return target


def _paint_fortune_run(cell: Cell, chrt, options) -> Cell:
    """`_paint_fortune` on a runs cell's glyph run."""
    for run in cell.get("runs") or []:
        if run.get("glyph"):
            _paint_fortune(run, chrt, options)
    return cell


def _planet_color(planet_id: int, chrt, options) -> str | None:
    # Faithful port of AspectsWnd._planet_color (aspectswnd.py:94-108): Vertex
    # is always peregrine-colored; useplanetcolors selects the per-planet
    # individual palette via get_planet_color_index; otherwise the dignity
    # palette (domicile/exaltation/peregrine/fall/exile, aspectswnd.py:72)
    # keyed by Chart.dignity, with peregrine as the failure fallback.
    if planet_id == common.CHART_OBJECT_VERTEX:
        return _rgb_hex(getattr(options, "clrperegrin", None))
    if getattr(options, "useplanetcolors", False):
        try:
            palette = list(getattr(options, "clrindividual", []) or [])
            color_idx = min(common.common.get_planet_color_index(int(planet_id)), len(palette) - 1)
            return _rgb_hex(palette[color_idx])
        except Exception:
            return None
    try:
        return _rgb_hex(chart_dignity_color(chrt, options, int(planet_id)))
    except Exception:
        return _rgb_hex(getattr(options, "clrperegrin", None))


def _planet_cell(planet_id: int, chrt, options, *, align: str | None = "center",
                 emphasis: str | None = None) -> Cell:
    # Cross-cutting planet-identity cell: glyph + stable planet id + the wx
    # resolved color channel so every table renders planets consistently.
    cell = _glyph(
        _planet_glyph(planet_id),
        export_text=_planet_export_name(planet_id),
        export_symbol_text=common.planet_text_export_mark(planet_id),
        align=align,
        emphasis=emphasis,
    )
    cell["planet"] = int(planet_id)
    color = _planet_color(planet_id, chrt, options)
    _set_semantic_color(cell, color, _planet_color_role(planet_id, chrt, options, color))
    return cell


def _planet_run(planet_id: int, chrt, options) -> dict[str, Any]:
    # Run-level planet identity for multi-planet cells: wx draws each glyph of
    # a pair with its own resolved color inside one cell (midpointswnd.py:
    # 202-228). Same color resolution as _planet_cell.
    run: dict[str, Any] = {
        "text": _planet_glyph(planet_id),
        "glyph": True,
        "planet": int(planet_id),
        "exportText": _planet_export_name(planet_id),
    }
    export_symbol = common.planet_text_export_mark(planet_id)
    if export_symbol:
        run["exportSymbolText"] = export_symbol
    color = _planet_color(planet_id, chrt, options)
    _set_semantic_color(run, color, _planet_color_role(planet_id, chrt, options, color))
    return run


def _empty(message: str | None = None) -> list[Row]:
    if message is None:
        message = _txt("NoRows", "No rows")
    return [_row("empty", [_text(message)])]


def _signs(options) -> tuple:
    return common.common.Signs1 if getattr(options, "signs", True) else common.common.Signs2


def _sign_color_hex(options, sign_index: int) -> str | None:
    try:
        element = common.get_sign_element_key(int(sign_index))
    except Exception:
        return None
    if element == "earth":
        return _rgb_hex(getattr(options, "clrsignelementearth", getattr(options, "clrsigns", None)))
    if element == "air":
        return _rgb_hex(getattr(options, "clrsignelementair", getattr(options, "clrsigns", None)))
    if element == "water":
        return _rgb_hex(getattr(options, "clrsignelementwater", getattr(options, "clrsigns", None)))
    return _rgb_hex(getattr(options, "clrsignelementfire", getattr(options, "clrsigns", None)))


def _sign_run(options, sign_index: int, sign: str | None = None) -> dict[str, Any]:
    if sign is None:
        signs = _signs(options)
        sign = signs[sign_index] if 0 <= sign_index < len(signs) else ""
    run: dict[str, Any] = {
        "text": sign,
        "glyph": True,
        "exportText": _sign_export_name(sign_index),
        "exportSymbolText": common.sign_text_export_mark(sign_index),
    }
    color = _sign_color_hex(options, sign_index)
    _set_semantic_color(
        run,
        color,
        sign_color_role(options, sign_index, force_element=True, resolved_color=color),
    )
    return run


def _sign_cell(options, sign_index: int, *, align: str = "center") -> Cell:
    signs = _signs(options)
    sign = signs[sign_index] if 0 <= sign_index < len(signs) else ""
    cell = _glyph(
        sign,
        export_text=_sign_export_name(sign_index),
        export_symbol_text=common.sign_text_export_mark(sign_index),
        align=align,
    )
    color = _sign_color_hex(options, sign_index)
    _set_semantic_color(
        cell,
        color,
        sign_color_role(options, sign_index, force_element=True, resolved_color=color),
    )
    return cell


def _planet_glyph(planet_id: int) -> str:
    try:
        return common.common.get_planet_glyph(int(planet_id)) or ""
    except Exception:
        try:
            return common.common.Planets[int(planet_id)]
        except Exception:
            return str(planet_id)


def _planet_export_name(planet_id: Any) -> str:
    try:
        pid = int(planet_id)
    except (TypeError, ValueError):
        return str(planet_id or "")
    try:
        return str(common.common.get_planet_name(pid))
    except Exception:
        try:
            return str(astrology.swe_get_planet_name(pid))
        except Exception:
            return str(planet_id or "")


def _sign_export_name(sign_index: Any) -> str:
    try:
        index = int(sign_index)
    except (TypeError, ValueError):
        return str(sign_index or "")
    if 0 <= index < len(mtexts.signs):
        return str(mtexts.signs[index])
    return str(sign_index or "")


def _aspect_export_name(aspect_index: Any) -> str:
    try:
        index = int(aspect_index)
    except (TypeError, ValueError):
        return str(aspect_index or "")
    if 0 <= index < len(_TRANSIT_ASPECT_KEYS):
        key = _TRANSIT_ASPECT_KEYS[index]
        return _txt(key, key)
    if index == chart.Chart.SEPTILE:
        return _txt("Septile", "Septile")
    if index == chart.Chart.PARALLEL:
        return _txt("Parallel", "Parallel")
    if index == chart.Chart.CONTRAPARALLEL:
        return _txt("Contraparallel", "Contraparallel")
    return str(aspect_index or "")


def _aspect_export_mark(aspect_index: Any) -> str:
    return str(common.aspect_text_export_mark(aspect_index))


def _glyph_export_text(value: Any) -> str:
    glyph = "" if value is None else str(value)
    if not glyph:
        return ""
    candidate_ids = list(range(astrology.SE_SUN, astrology.SE_TRUE_NODE + 1))
    candidate_ids.extend((astrology.SE_CHIRON, *chart_bodies.APOGEE_IDS, common.CHART_OBJECT_VERTEX))
    for planet_id in candidate_ids:
        if glyph == _planet_glyph(planet_id):
            return _planet_export_name(planet_id)
    if glyph == str(getattr(common.common, "fortune", "")):
        return _txt("LoF", "Lot of Fortune")
    try:
        sign_glyphs = tuple(common.common.Signs1) + tuple(common.common.Signs2)
    except (AttributeError, TypeError):
        sign_glyphs = ()
    for index, sign_glyph in enumerate(sign_glyphs):
        if glyph == str(sign_glyph):
            return _sign_export_name(index % 12)
    for index, aspect_glyph in enumerate(tuple(getattr(common.common, "Aspects", ()))):
        if glyph == str(aspect_glyph):
            return _aspect_export_name(index)
    angle_glyphs = getattr(common.common, "Angles", {})
    if isinstance(angle_glyphs, dict):
        for key, angle_glyph in angle_glyphs.items():
            if glyph == str(angle_glyph):
                return _txt(str(key).capitalize(), str(key).upper())
    return glyph


def _glyph_export_symbol_text(value: Any) -> str:
    glyph = "" if value is None else str(value)
    if not glyph:
        return ""
    candidate_ids = list(range(astrology.SE_SUN, astrology.SE_TRUE_NODE + 1))
    candidate_ids.extend((astrology.SE_CHIRON, *chart_bodies.APOGEE_IDS))
    for planet_id in candidate_ids:
        if glyph == _planet_glyph(planet_id):
            return common.planet_text_export_mark(planet_id)
    if glyph == str(getattr(common.common, "fortune", "")):
        return common.FORTUNE_TEXT_EXPORT_MARK
    try:
        sign_glyphs = tuple(common.common.Signs1) + tuple(common.common.Signs2)
    except (AttributeError, TypeError):
        sign_glyphs = ()
    for index, sign_glyph in enumerate(sign_glyphs):
        if glyph == str(sign_glyph):
            return common.sign_text_export_mark(index % 12)
    for index, aspect_glyph in enumerate(tuple(getattr(common.common, "Aspects", ()))):
        if glyph == str(aspect_glyph):
            return _aspect_export_mark(index)
    return ""


def _plain_text_from_runs(
    runs: list[dict[str, Any]],
    *,
    use_symbols: bool = False,
) -> str:
    values: list[str] = []
    for index, run in enumerate(runs):
        if run.get("glyph"):
            raw = (
                run.get("exportSymbolText")
                if use_symbols and run.get("exportSymbolText")
                else run.get("exportText")
            )
        else:
            raw = run.get("text")
        value = str(raw or "").strip()
        if not value:
            continue
        if run.get("glyph") and index + 1 < len(runs):
            next_run = runs[index + 1]
            if not next_run.get("glyph"):
                next_text = str(next_run.get("text") or "").strip()
                if next_text and value.casefold() in next_text.casefold():
                    continue
        values.append(value)
    return " ".join(values)


def _ensure_plain_text_export_contract(columns: list[dict], rows: list[Row]) -> None:
    for column in columns:
        if column.get("headerGlyph"):
            if not column.get("exportLabel"):
                column["exportLabel"] = _glyph_export_text(column.get("label"))
            export_symbol = _glyph_export_symbol_text(column.get("label"))
            if export_symbol:
                column["exportSymbolLabel"] = export_symbol
    for row in rows:
        for cell in row.get("cells", []):
            text = str(cell.get("text") or "")
            runs = cell.get("runs")
            if isinstance(runs, list) and runs:
                for run in runs:
                    if run.get("glyph") and run.get("exportText") is None:
                        planet_id = run.get("planet")
                        run["exportText"] = (
                            _planet_export_name(planet_id)
                            if planet_id is not None
                            else _glyph_export_text(run.get("text"))
                        )
                    if run.get("glyph") and run.get("exportSymbolText") is None:
                        export_symbol = _glyph_export_symbol_text(run.get("text"))
                        if export_symbol:
                            run["exportSymbolText"] = export_symbol
                if cell.get("exportText") is None:
                    cell["exportText"] = _plain_text_from_runs(runs)
                if any(run.get("exportSymbolText") for run in runs):
                    cell["exportSymbolText"] = _plain_text_from_runs(
                        runs,
                        use_symbols=True,
                    )
                continue
            if cell.get("glyph"):
                planet_id = cell.get("planet")
                if cell.get("exportText") is None:
                    cell["exportText"] = (
                        _planet_export_name(planet_id)
                        if planet_id is not None
                        else text or _glyph_export_text(cell.get("glyph"))
                    )
                export_symbol = _glyph_export_symbol_text(cell.get("glyph"))
                if export_symbol:
                    cell["exportSymbolText"] = export_symbol
                continue
            if text:
                continue


def _body_ids(chrt, options, *, aspects: bool = False, canonical: bool = False) -> list[int]:
    """Table body rows. ``canonical`` is every enabled body, never narrowed by
    the chart's display visibility (the "in tables" option)."""
    try:
        if aspects:
            return list(chrt.get_visible_aspect_planet_ids(include_chiron=True))
    except Exception:
        pass
    if not canonical and getattr(options, "intables", False):
        try:
            return list(common.common.get_visible_chart_planet_ids(
                chrt, options, include_descnode=False, include_chiron=True))
        except Exception:
            pass
    ids = list(range(astrology.SE_SUN, astrology.SE_MEAN_NODE + 1))
    ids.extend(pid for pid, _body in chart_bodies.iter_dynamic_bodies(chrt))
    return ids


def _dms(value: float, *, signed: bool = False, sec: bool = True) -> str:
    try:
        val = float(value)
    except Exception:
        return ""
    sign = ""
    if signed and val < 0.0:
        sign = "-"
    if sec:
        d, m, s = _rounded_sexagesimal_parts(abs(val) if signed else val)
    else:
        d, m, s = util.decToDeg(abs(val) if signed else val)
    if sec:
        return "%s%s°%02d'%02d\"" % (sign, str(d).rjust(2), m, s)
    return "%s%s°%02d'" % (sign, str(d).rjust(2), m)


def _rounded_sexagesimal_parts(
    value: float,
    *,
    cycle: int | None = None,
) -> tuple[int, int, int]:
    """Split degrees or hours at the nearest whole second with proper carry."""
    total_seconds = int(round(abs(float(value)) * 3600.0))
    if cycle is not None:
        total_seconds %= cycle * 3600
    degrees, remainder = divmod(total_seconds, 3600)
    minutes, seconds = divmod(remainder, 60)
    return degrees, minutes, seconds


def _longitude_speed_cell(value: float) -> Cell:
    """Compact degrees-per-day cell matching the existing Inspector format."""
    try:
        speed = float(value)
    except (TypeError, ValueError):
        return _text("", align="right")
    d, m, s = _rounded_sexagesimal_parts(speed)
    sign = "-" if speed < 0.0 and (d or m or s) else ""
    return _text(
        f"{sign}{d:02d}°{m:02d}'{s:02d}\"/d",
        align="right",
        sort_value=speed,
    )


def _position_speed_cell(body_id: int, value: float, options, chrt=None) -> Cell:
    """Format one Positions/Inspector speed from the selected Speculum mode."""
    try:
        speed = float(value)
    except (TypeError, ValueError):
        return _text("", align="right")
    mode = normalize_speed_display_mode(
        getattr(options, "speculum_speed_mode", SPEED_DISPLAY_DAILY))
    if mode == SPEED_DISPLAY_PERCENT:
        percent = relative_speed_percent(body_id, speed)
        if percent is not None:
            if abs(percent) < 0.5:
                percent = 0.0
            return _text(f"{percent:.0f}%", align="right", sort_value=speed)
    elif mode == SPEED_DISPLAY_WORDS:
        station_marker = None
        percent = relative_speed_percent(body_id, speed)
        if (
            chrt is not None
            and percent is not None
            and abs(percent) <= STATIONARY_MAX_PERCENT
        ):
            try:
                station_marker = radixsignals.get_station_marker(
                    chrt,
                    body_id,
                    within_days=1.0,
                    options=options,
                )
            except Exception:
                station_marker = None
        word = motion_word(body_id, speed, station_marker)
        if word is not None:
            label_key, suffix_key = word
            return _text(motion_word_text(label_key, suffix_key, _txt), align="right", sort_value=speed)
    return _longitude_speed_cell(speed)


def _ra(value: float, options, *, seconds: bool = True) -> str:
    try:
        val = float(value)
    except Exception:
        return ""
    if getattr(options, "intime", False):
        d, m, s = _rounded_sexagesimal_parts(val / 15.0, cycle=24)
        return "%s:%02d:%02d" % (str(d).rjust(2), m, s)
    return _dms(val, signed=False, sec=seconds)


def _ra_cell(value: float, options, **kwargs) -> Cell:
    cell = _text(_ra(value, options), **kwargs)
    if getattr(options, "intime", False):
        cell["angleTime"] = True
    return cell


def _new_chart(*args: Any, **kwargs: Any) -> Any:
    # Profections table rows mirror the wx source builder. Construction goes
    # through the ChartFactory choke point (policy-chart-lifecycle Invariant 1).
    return chart_factory.build_chart(*args, **kwargs)


def _lon_cell(value: float, chrt, options, *, seconds: bool = True) -> Cell:
    try:
        lon = util.normalize(float(value))
        if seconds:
            d, m, s = _rounded_sexagesimal_parts(lon, cycle=360)
        else:
            d, m, s = util.decToDeg(lon)
        sign_idx = int(d / chart.Chart.SIGN_DEG)
        pos = int(d % chart.Chart.SIGN_DEG)
        if seconds:
            text = "%s°%02d'%02d\" " % (str(pos).rjust(2), m, s)
        else:
            text = "%s°%02d' " % (str(pos).rjust(2), m)
        signs = _signs(options)
        sign = signs[sign_idx] if 0 <= sign_idx < len(signs) else ""
        return {"runs": [{"text": text, "glyph": False}, _sign_run(options, sign_idx, sign)], "sortValue": lon}
    except Exception:
        return _text("")


def _profection_lon_cell(value: float | None, reference_chart, options, sign_runs: dict[int, dict[str, Any]] | None = None) -> Cell:
    if value is None:
        return _text("-")
    try:
        lon = util.normalize(float(value))
        d, m, seconds = _rounded_sexagesimal_parts(lon, cycle=360)
        sign_idx = int(d / chart.Chart.SIGN_DEG)
        pos = int(d % chart.Chart.SIGN_DEG)
        if sign_runs is not None and sign_idx in sign_runs:
            sign_run = dict(sign_runs[sign_idx])
        else:
            signs = _signs(options)
            sign = signs[sign_idx] if 0 <= sign_idx < len(signs) else ""
            sign_run = _sign_run(options, sign_idx, sign)
            if sign_runs is not None:
                sign_runs[sign_idx] = dict(sign_run)
        return {
            "runs": [
                {"text": "%s°%02d'%02d\" " % (str(pos).rjust(2), m, seconds), "glyph": False},
                sign_run,
            ],
            "sortValue": lon,
        }
    except Exception:
        return _text("-")


def _time_from_day_fraction(value: float) -> str:
    try:
        hours = float(value) * 24.0
    except Exception:
        return ""
    hours %= 24.0
    h = int(hours)
    minutes = (hours - h) * 60.0
    m = int(minutes)
    s = int(round((minutes - m) * 60.0))
    if s >= 60:
        s -= 60
        m += 1
    if m >= 60:
        m -= 60
        h = (h + 1) % 24
    return "%02d:%02d:%02d" % (h, m, s)


def _time_from_local_julian_day(value: float) -> str:
    try:
        _year, _month, _day, local_hour = astrology.swe_revjul(
            float(value),
            astrology.SE_GREG_CAL,
        )
    except Exception:
        return ""
    return _time_from_day_fraction(float(local_hour) / 24.0)


def _date_ymd(dt: datetime.datetime | datetime.date | None) -> str:
    if dt is None:
        return "-"
    try:
        return dateformat.date_text(int(dt.year), int(dt.month), int(dt.day), chart_snapshot_service.options)
    except Exception:
        return str(dt)


def _date_iso(dt: datetime.datetime | datetime.date | None) -> str | None:
    if dt is None:
        return None
    try:
        return dt.isoformat()
    except Exception:
        return None


def _period_age_text(chrt, dt: datetime.datetime | datetime.date | None) -> str:
    if dt is None:
        return "-"
    try:
        birth = datetime.datetime(int(chrt.time.origyear), int(chrt.time.origmonth), int(chrt.time.origday), 0, 0, 0)
        if isinstance(dt, datetime.datetime):
            event_dt = dt
        else:
            event_dt = datetime.datetime(int(dt.year), int(dt.month), int(dt.day), 0, 0, 0)
        age = (event_dt - birth).total_seconds() / (365.2425 * 86400.0)
        return "%.1f" % age
    except Exception:
        return "-"


def _base_payload(table_id: str, chrt, options, columns: list[dict], rows: list[Row],
                  *, title: str, source: str, notes: list[str] | None = None) -> dict[str, Any]:
    _ensure_plain_text_export_contract(columns, rows)
    return {
        "tableId": table_id,
        "title": title,
        "sourceName": getattr(chrt, "name", "") or "Radix",
        "columns": columns,
        "rows": rows,
        "notes": list(notes or []),
        "capabilities": {
            "sorting": True,
            "copy": True,
            "export": ["pdf", "txt"],
            "currentRow": any(bool(row.get("current")) for row in rows),
            "rowActions": [],
            "dateConvention": dateformat.date_convention_from_options(options),
        },
        "source": source,
        "cellEncoding": "text-glyph-runs",
        "unavailable": False,
    }


def _parse_datetime(value: Any) -> datetime.datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime.datetime):
        return value
    if isinstance(value, datetime.date):
        return datetime.datetime(int(value.year), int(value.month), int(value.day))
    if isinstance(value, str):
        try:
            return datetime.datetime.fromisoformat(value)
        except Exception:
            return None
    try:
        parts = list(value)
    except Exception:
        return None
    if len(parts) >= 6:
        try:
            return datetime.datetime(
                int(parts[0]),
                int(parts[1]),
                int(parts[2]),
                int(parts[3]),
                int(parts[4]),
                int(parts[5]),
            )
        except Exception:
            return None
    return None


def _row_contains(row: dict[str, Any], dt: datetime.datetime | None) -> bool:
    if dt is None:
        return False
    try:
        return row["start"] <= dt < row["end"]
    except Exception:
        return False


def _chart_local_datetime(chrt) -> datetime.datetime:
    try:
        return chrt.time.getDatetime()
    except Exception:
        t = chrt.time
        return datetime.datetime(
            int(getattr(t, "origyear", getattr(t, "year"))),
            int(getattr(t, "origmonth", getattr(t, "month"))),
            int(getattr(t, "origday", getattr(t, "day"))),
            int(getattr(t, "hour", 0)),
            int(getattr(t, "minute", 0)),
            int(getattr(t, "second", 0)),
        )


_ECLIPSE_RANGE_YEARS = 10
_ECLIPSE_CACHE_CHUNK_YEARS = 10
_ECLIPSE_EDGE_TRIGGER_ROWS = 4
_ECLIPSE_MAX_VISIBLE_ROWS = 22
_ECLIPSE_CHUNK_CACHE_MAX = 256
_ECLIPSE_CHUNK_CACHE: OrderedDict[tuple[float, float], list] = OrderedDict()
_ECLIPSE_SAROS_FIRST_CACHE_MAX = 512
_ECLIPSE_SAROS_FIRST_CACHE: OrderedDict[tuple[bool, int], float | None] = OrderedDict()
_ECLIPSE_SAROS_SERIES_CACHE_MAX = 64
_ECLIPSE_SAROS_SERIES_CACHE: OrderedDict[tuple[bool, int], list] = OrderedDict()


def _eclipse_date_values_from_datetime(chrt, current_datetime: Any = None) -> tuple[int, int, int, int, int, int]:
    if isinstance(current_datetime, datetime.datetime):
        return (
            int(current_datetime.year),
            int(current_datetime.month),
            int(current_datetime.day),
            int(current_datetime.hour),
            int(current_datetime.minute),
            int(current_datetime.second),
        )
    if isinstance(current_datetime, datetime.date):
        return (int(current_datetime.year), int(current_datetime.month), int(current_datetime.day), 0, 0, 0)
    # EclipsesFrame opens around the consultation date, not the radix birth
    # date. If no explicit focus is supplied, use the wall clock so the nearest
    # current eclipse anchors the initial viewport.
    now = datetime.datetime.now()
    return (now.year, now.month, now.day, now.hour, now.minute, now.second)


def _eclipse_birth_date_values(chrt) -> tuple[int, int, int]:
    t = getattr(chrt, "time", None)
    if t is None:
        now = datetime.datetime.now()
        return (int(now.year), int(now.month), int(now.day))
    year = int(getattr(t, "origyear", getattr(t, "year", 0)))
    return (
        1 - year if bool(getattr(t, "bc", False)) else year,
        int(getattr(t, "origmonth", getattr(t, "month", 1))),
        int(getattr(t, "origday", getattr(t, "day", 1))),
    )


def _eclipse_chart_anchor_date_values(chrt, chart_anchor_datetime: Any = None) -> tuple[int, int, int]:
    if isinstance(chart_anchor_datetime, (datetime.datetime, datetime.date)):
        return _eclipse_date_values_from_datetime(chrt, chart_anchor_datetime)[:3]
    values = _eclipse_date_tuple(chart_anchor_datetime)
    if values is not None:
        return values
    return _eclipse_birth_date_values(chrt)


def _eclipse_date_tuple(value: Any) -> tuple[int, int, int] | None:
    if isinstance(value, dict):
        raw = (value.get("year"), value.get("month"), value.get("day"))
    else:
        raw = value
    try:
        y, m, d = tuple(raw)[:3]
        y, m, d = int(y), int(m), int(d)
        if not (1 <= m <= 12 and 1 <= d <= 31):
            return None
        return (y, m, d)
    except Exception:
        return None


def _eclipse_range_from_binding(
    chrt,
    binding: dict[str, Any] | None,
    current_datetime: Any = None,
) -> tuple[tuple[int, int, int], tuple[int, int, int], tuple[int, int, int, int, int, int]]:
    focus_values = _eclipse_date_values_from_datetime(chrt, current_datetime)
    cleaned = binding or {}
    # Explicit focus override — wx _rebuild_rows(focus_values=(year, 7, 1)) after
    # -10y/+10y or year entry (eclipsesframe.py:470, 536). Without it the focus
    # stays on the chart-cursor date (eclipsesframe.py:141-144 reference focus).
    focus_override = _eclipse_date_tuple(cleaned.get("focus"))
    if focus_override is not None:
        focus_values = (focus_override[0], focus_override[1], focus_override[2], 0, 0, 0)
    from_values = _eclipse_date_tuple(cleaned.get("from"))
    to_values = _eclipse_date_tuple(cleaned.get("to"))
    if from_values is not None and to_values is not None and from_values <= to_values:
        return from_values, to_values, focus_values
    try:
        center_year = int(cleaned.get("year"))
    except Exception:
        center_year = int(focus_values[0])
    return (
        (center_year - _ECLIPSE_RANGE_YEARS, 1, 1),
        (center_year + _ECLIPSE_RANGE_YEARS, 12, 31),
        focus_values,
    )


def _eclipse_center_year(binding: dict[str, Any] | None,
                         from_values: tuple[int, int, int],
                         to_values: tuple[int, int, int]) -> int:
    try:
        return int((binding or {}).get("year"))
    except Exception:
        return int(round((int(from_values[0]) + int(to_values[0])) / 2.0))


def _eclipse_chunk_key(year: int) -> int:
    return int(year) // _ECLIPSE_CACHE_CHUNK_YEARS


def _eclipse_chunk_bounds(chunk_key: int) -> tuple[tuple[int, int, int], tuple[int, int, int]]:
    start_year = int(chunk_key) * _ECLIPSE_CACHE_CHUNK_YEARS
    end_year = start_year + _ECLIPSE_CACHE_CHUNK_YEARS - 1
    return (start_year, 1, 1), (end_year, 12, 31)


def _eclipse_chunk_keys(from_values: tuple[int, int, int], to_values: tuple[int, int, int]) -> range:
    return range(_eclipse_chunk_key(from_values[0]), _eclipse_chunk_key(to_values[0]) + 1)


def _eclipse_jd_bounds(chrt, from_values: tuple[int, int, int], to_values: tuple[int, int, int]) -> tuple[float, float]:
    jd_from = _eclipse_display_day_bounds(chrt, from_values)[0]
    jd_to = _eclipse_display_day_bounds(chrt, to_values)[1]
    return float(jd_from), float(jd_to)


def _eclipse_display_calendar(values) -> int:
    return (
        chart.Time.JULIAN
        if calendar_policy.calendar_for_date(*values[:3]) == calendar_policy.CALENDAR_JULIAN
        else chart.Time.GREGORIAN
    )


def _eclipse_display_day_bounds(chrt, values):
    # Range/focus digits belong to the list's calendar, independently of the
    # natal record. Keep the source chart and its calculation calendar intact.
    calendar = _eclipse_display_calendar(values)
    if calendar != chrt.time.cal:
        chrt = copy.copy(chrt)
        chrt.time = copy.copy(chrt.time)
        chrt.time.cal = calendar
    return eclipses.local_day_bounds_to_jd(chrt, *values[:3])


def _eclipse_date_label(values, calendar, options):
    label = dateformat.date_text(*values[:3], options)
    return "%s (%s)" % (label, _txt("JulianAbbrev", "Jul")) if calendar == chart.Time.JULIAN else label


def _eclipse_anchor_display_date(chrt, values):
    source_flag = astrology.SE_JUL_CAL if chrt.time.cal == chart.Time.JULIAN else astrology.SE_GREG_CAL
    local_jd = astrology.swe_julday(*values[:3], 12.0, source_flag)
    target_flag = (
        astrology.SE_JUL_CAL
        if calendar_policy.calendar_for_jd(local_jd) == calendar_policy.CALENDAR_JULIAN
        else astrology.SE_GREG_CAL
    )
    return tuple(int(value) for value in astrology.swe_revjul(local_jd, target_flag)[:3])


def _eclipse_events_for_range(chrt, from_values: tuple[int, int, int], to_values: tuple[int, int, int]) -> list:
    jd_from, jd_to = _eclipse_jd_bounds(chrt, from_values, to_values)
    out = []
    for chunk_key in _eclipse_chunk_keys(from_values, to_values):
        chunk_from, chunk_to = _eclipse_chunk_bounds(chunk_key)
        chunk_jd_from, chunk_jd_to = _eclipse_jd_bounds(chrt, chunk_from, chunk_to)
        events = _cached_eclipse_chunk_events(chrt, chunk_jd_from, chunk_jd_to)
        for event in events:
            try:
                event_jd = float(getattr(event, "jdut"))
            except Exception:
                continue
            if jd_from <= event_jd <= jd_to:
                out.append(event)
    out.sort(key=lambda event: float(getattr(event, "jdut", 0.0)))
    return out


def _cached_eclipse_chunk_events(chrt, jd_from: float, jd_to: float) -> list:
    key = (round(float(jd_from), 6), round(float(jd_to), 6))
    cached = _ECLIPSE_CHUNK_CACHE.get(key)
    if cached is not None:
        _ECLIPSE_CHUNK_CACHE.move_to_end(key)
        return list(cached)
    try:
        events = eclipses.find_eclipses_in_range(chrt, jd_from, jd_to)
    except Exception:
        events = []
    _ECLIPSE_CHUNK_CACHE[key] = list(events)
    if len(_ECLIPSE_CHUNK_CACHE) > _ECLIPSE_CHUNK_CACHE_MAX:
        _ECLIPSE_CHUNK_CACHE.popitem(last=False)
    return list(events)


def _cached_eclipse_saros_first_jd(event) -> float | None:
    parsed = eclipses.saros_series_member(getattr(event, "saros", None))
    if parsed is None:
        return None
    series, _member = parsed
    key = (bool(getattr(event, "is_solar", False)), int(series))
    if key in _ECLIPSE_SAROS_FIRST_CACHE:
        _ECLIPSE_SAROS_FIRST_CACHE.move_to_end(key)
        return _ECLIPSE_SAROS_FIRST_CACHE[key]
    first_event = eclipses.first_saros_event(event)
    try:
        first_jd = float(getattr(first_event, "jdut"))
    except (AttributeError, TypeError, ValueError):
        return None
    _ECLIPSE_SAROS_FIRST_CACHE[key] = first_jd
    if len(_ECLIPSE_SAROS_FIRST_CACHE) > _ECLIPSE_SAROS_FIRST_CACHE_MAX:
        _ECLIPSE_SAROS_FIRST_CACHE.popitem(last=False)
    return first_jd


def eclipse_saros_first(options, *, is_solar: bool, series: int, member: int, event_jd: float) -> dict:
    """The first eclipse of a Saros series, as the Eclipse list row's "Go to
    first Saros eclipse" item names it: its JD and date label (the row's
    sarosFirstLabel). Read on demand by the Graphic Ephemeris disc menu, so the
    plate's eclipse index never pays for the series search."""
    seed = eclipses.EclipseEvent()
    seed.jdut = float(event_jd)
    seed.is_solar = bool(is_solar)
    seed.saros = "%d/%d" % (int(series), int(member))
    first_jd = _cached_eclipse_saros_first_jd(seed)
    if first_jd is None:
        return {}
    display = table_event_clock(options).display(
        eclipses._utc_tuple_from_jdut(first_jd), calendar="mixed_1582",
    )
    return {"firstJd": first_jd, "label": _eclipse_date_label(display.values, display.calendar, options)}


_ECLIPSE_MAP_CAPTION_KINDS = frozenset({"total", "annular", "hybrid", "partial"})


def eclipse_map_caption(options, *, kind: Any, jd_ut: Any) -> str:
    """The world map's eclipse caption: type, date and time of greatest
    eclipse in UT. The date follows the Eclipse list (date convention, the
    1582 calendar change with its Julian mark, BC years). An unknown type is
    left out; without an instant there is no caption."""
    try:
        jd = float(jd_ut)
    except (TypeError, ValueError):
        return ""
    if not math.isfinite(jd):
        return ""
    # UT needs no Default Location, so the clock reads no location options.
    display = DefaultLocationClock(None, basis=EVENT_TABLE_TIME_UT).display(
        eclipses._utc_tuple_from_jdut(jd), calendar="mixed_1582",
    )
    date = _eclipse_date_label(display.values, display.calendar, options)
    if not date:
        return ""
    time = "%02d:%02d" % tuple(display.values[3:5])
    token = str(kind or "").strip().lower()
    if token in _ECLIPSE_MAP_CAPTION_KINDS:
        word = eclipses.eclipse_kind_label_for_token(token)
        # The type word may open the name or follow the noun; the caption's
        # sentence case sets the first letter.
        word = word[:1].lower() + word[1:]
        name = _txt("EclipseMapCaptionName", "{kind} solar eclipse").format(kind=word)
        caption = _txt("EclipseMapCaption", "{name}, {date}, {time} UT").format(
            name=name, date=date, time=time,
        )
    else:
        caption = _txt("EclipseMapCaptionMoment", "{date}, {time} UT").format(date=date, time=time)
    return caption[:1].upper() + caption[1:]


def eclipse_path_geojson_with_caption(options, jd_ut: float, retflag: int | None = None) -> dict:
    """The map's eclipse collection (eclipsepath) with ``properties.caption``
    added when the caption has a value."""
    import eclipsepath

    geojson = eclipsepath.build_solar_eclipse_path_geojson(float(jd_ut), retflag or None)
    properties = geojson.setdefault("properties", {})
    caption = eclipse_map_caption(
        options, kind=properties.get("event_type"), jd_ut=properties.get("jd_ut"),
    )
    if caption:
        properties["caption"] = caption
    return geojson


def _cached_eclipse_saros_series_events(
    *, is_solar: bool, series: int, member: int, event_jd: float,
) -> list:
    key = (bool(is_solar), int(series))
    cached = _ECLIPSE_SAROS_SERIES_CACHE.get(key)
    if cached is not None:
        _ECLIPSE_SAROS_SERIES_CACHE.move_to_end(key)
        return list(cached)
    seed = eclipses.EclipseEvent()
    seed.jdut = float(event_jd)
    seed.is_solar = bool(is_solar)
    seed.saros = "%d/%d" % (int(series), int(member))
    events = eclipses.saros_series_events(seed)
    _ECLIPSE_SAROS_SERIES_CACHE[key] = list(events)
    if len(_ECLIPSE_SAROS_SERIES_CACHE) > _ECLIPSE_SAROS_SERIES_CACHE_MAX:
        _ECLIPSE_SAROS_SERIES_CACHE.popitem(last=False)
    return list(events)


def _eclipse_type_label(event) -> str:
    try:
        if bool(getattr(event, "is_solar", False)):
            token, _major, _priority = eclipses._classify_solar_from_retflag(int(getattr(event, "retflag", 0)))
        else:
            token, _major, _priority = eclipses._classify_lunar_from_retflag(int(getattr(event, "retflag", 0)))
    except Exception:
        token = "UNKNOWN"
    return {
        "TOTAL": _txt("Total2", "Total"),
        "ANNULAR": _txt("Annular", "Annular"),
        "HYBRID": _txt("Hybrid", "Hybrid"),
        "PARTIAL": _txt("Partial", "Partial"),
        "PENUMBRAL": _txt("Penumbral", "Penumbral"),
        "UNKNOWN": _txt("Unknown", "Unknown"),
    }.get(str(token), str(token))


def _eclipse_datetime_payload(event, chrt, mode: str) -> tuple[str | None, str | None, dict[str, Any] | None, float]:
    event_jd = eclipses.chart_moment_jdut_for_event(event, mode)
    try:
        values, time_context = eclipses.local_datetime_tuple_and_context(event_jd, chrt)
    except Exception:
        values = eclipses.local_datetime_tuple(event_jd, chrt)
        time_context = None
    if isinstance(time_context, dict):
        time_context = {**time_context, "calendar": int(chrt.time.cal), "eventJdUt": float(event_jd)}
    try:
        y, m, d, h, mi, s = [int(v) for v in tuple(values)[:6]]
        dt_iso = "%04d-%02d-%02dT%02d:%02d:%02d" % (y, m, d, h, mi, s)
        date_iso = "%04d-%02d-%02d" % (y, m, d)
    except Exception:
        dt_iso = None
        date_iso = None
    return dt_iso, date_iso, time_context if isinstance(time_context, dict) else None, float(event_jd)


def _eclipse_longitude(event, options, mode: str, moment_jd: float) -> float:
    """Catalog Moon longitude: selected moment and chart zodiac, geocentric."""
    longitude = (
        float(event.elon)
        if mode == eclipses.ECLIPSE_CHART_MOMENT_MAXIMUM
        else float(eclipses.eclipse_zodiac_longitude(event))
    )
    ayanamsha = int(getattr(options, "ayanamsha", 0) or 0)
    if ayanamsha:
        longitude -= astrology.effective_ayanamsha_ut(moment_jd, ayanamsha)
    return util.normalize(longitude)


def _eclipse_longitude_cell(longitude: float, options) -> Cell:
    try:
        lon = float(longitude) % 360.0
        d, m, seconds = _rounded_sexagesimal_parts(lon, cycle=360)
        sign_idx = int(d / chart.Chart.SIGN_DEG)
        pos = int(d % chart.Chart.SIGN_DEG)
        signs = _signs(options)
        sign = signs[sign_idx] if 0 <= sign_idx < len(signs) else ""
        return {
            "runs": [
                {"text": "%s°%02d'%02d\" " % (str(pos).rjust(2), m, seconds), "glyph": False},
                _sign_run(options, sign_idx, sign),
            ],
            "align": "right",
        }
    except Exception:
        return _text("-", align="right")


def _eclipses(chrt, options, *, binding: dict[str, Any] | None = None,
              current_datetime: Any = None,
              chart_anchor_datetime: Any = None) -> dict[str, Any]:
    source = "eclipsesframe.py; eclipseswnd.py; eclipses.py"
    from_values, to_values, focus_values = _eclipse_range_from_binding(chrt, binding, current_datetime)
    current_values = _eclipse_date_values_from_datetime(chrt, None)[:3]
    birth_values = _eclipse_anchor_display_date(
        chrt, _eclipse_chart_anchor_date_values(chrt, chart_anchor_datetime),
    )
    focus_jd = _eclipse_display_day_bounds(chrt, focus_values)[0]
    mode = str(
        getattr(
            options,
            "eclipse_chart_moment",
            getattr(eclipses, "ECLIPSE_CHART_MOMENT_EXACT", "exact_conjunction"),
        )
        or "exact_conjunction"
    )
    if mode not in {
        getattr(eclipses, "ECLIPSE_CHART_MOMENT_EXACT", "exact_conjunction"),
        getattr(eclipses, "ECLIPSE_CHART_MOMENT_MAXIMUM", "eclipse_maximum"),
    }:
        mode = getattr(eclipses, "ECLIPSE_CHART_MOMENT_EXACT", "exact_conjunction")
    cleaned_binding = binding or {}
    saros_kind = str(cleaned_binding.get("saros_kind") or "").strip().lower()
    try:
        selected_saros_series = int(cleaned_binding.get("saros_series"))
        selected_saros_member = int(cleaned_binding.get("saros_member"))
        saros_event_jd = float(cleaned_binding.get("saros_event_jd"))
    except (TypeError, ValueError):
        selected_saros_series = selected_saros_member = None
        saros_event_jd = None
    series_mode = (
        saros_kind in {"solar", "lunar"}
        and selected_saros_series is not None and selected_saros_series > 0
        and selected_saros_member is not None and selected_saros_member > 0
        and saros_event_jd is not None and math.isfinite(saros_event_jd)
    )
    if series_mode:
        events = _cached_eclipse_saros_series_events(
            is_solar=saros_kind == "solar",
            series=selected_saros_series,
            member=selected_saros_member,
            event_jd=saros_event_jd,
        )
        focus_jd = saros_event_jd
    else:
        events = _eclipse_events_for_range(chrt, from_values, to_values)
    saros_span_years = None
    saros_age_years = None
    if series_mode and events:
        first_jd = float(events[0].jdut)
        saros_span_years = (float(events[-1].jdut) - first_jd) / 365.2425
        now = datetime.datetime.now(datetime.timezone.utc)
        now_jd = astrology.swe_julday(
            now.year, now.month, now.day,
            now.hour + now.minute / 60.0 + now.second / 3600.0,
            astrology.SE_GREG_CAL,
        )
        saros_age_years = max(0.0, (now_jd - first_jd) / 365.2425)
    display_clock = table_event_clock(options)
    columns = [
        _column("date", _txt("Date", "Date"), align="center"),
        _column("time", _txt("Time", "Time"), align="center"),
        _column("kind", _txt("Kind", "Kind"), align="center"),
        _column("type", _txt("Type", "Type"), align="center"),
        _column("longitude", _txt("Longitude", "Longitude"), align="right"),
        _column("saros", _txt("Saros", "Saros"), align="right"),
    ]
    focus_row_id = None
    focus_row_index = None
    if events:
        focus_index = min(range(len(events)), key=lambda idx: abs(float(getattr(events[idx], "jdut", 0.0)) - float(focus_jd)))
        focus_row_index = int(focus_index)
    rows: list[Row] = []
    display_offsets: list[int] = []
    for index, event in enumerate(events):
        event_jd = float(getattr(event, "jdut", 0.0))
        row_id = "eclipse:%s:%s" % ("solar" if getattr(event, "is_solar", False) else "lunar", "%.6f" % event_jd)
        if index == focus_row_index:
            focus_row_id = row_id
        is_solar = bool(getattr(event, "is_solar", False))
        kind_label = _txt("Solar2", "Solar") if is_solar else _txt("Lunar2", "Lunar")
        session_label = _txt("SolarEclipse", "Solar Eclipse") if is_solar else _txt("LunarEclipse", "Lunar Eclipse")
        type_label = _eclipse_type_label(event)
        dt_iso, date_iso, time_context, chart_moment_jd = _eclipse_datetime_payload(event, chrt, mode)
        longitude = _eclipse_longitude(event, options, mode, chart_moment_jd)
        event_display = display_clock.display(
            eclipses._utc_tuple_from_jdut(chart_moment_jd), calendar="mixed_1582",
        )
        display_offsets.append(event_display.utc_offset_minutes)
        display_date_iso = "%04d-%02d-%02d" % event_display.values[:3]
        # Every solar eclipse has a map: central ones carry the umbral path,
        # partial ones the penumbral curves (eclipsepath.build_solar_eclipse_path_geojson).
        has_path = is_solar
        saros_raw = getattr(event, "saros", None)
        try:
            saros_meta = int(saros_raw)
        except Exception:
            saros_meta = None if saros_raw in (None, "") else str(saros_raw)
        saros_parsed = eclipses.saros_series_member(saros_raw)
        saros_series = saros_parsed[0] if saros_parsed else None
        saros_member = saros_parsed[1] if saros_parsed else None
        saros_first_date = None
        saros_first_label = None
        saros_first_jd = None
        if saros_series is not None:
            saros_first_jd = _cached_eclipse_saros_first_jd(event)
        if saros_first_jd is not None:
            first_display = display_clock.display(
                eclipses._utc_tuple_from_jdut(saros_first_jd), calendar="mixed_1582",
            )
            first_values = first_display.values
            saros_first_date = "%04d-%02d-%02d" % (first_values[0], first_values[1], first_values[2])
            saros_first_label = _eclipse_date_label(first_values, first_display.calendar, options)
        row_actions = [
            "open_containing_solar_revolution",
            "open_transit_for_date",
            "open_chart_for_date",
            "show_eclipse_path_on_map",
        ]
        if saros_series is not None and saros_member is not None:
            row_actions.append("show_saros_series")
        if saros_first_date is not None and (saros_member or 0) > 1:
            row_actions.append("go_to_first_saros_eclipse")
        meta = {
            "eventJd": event_jd,
            "eventJdMaximum": event_jd,
            "eventJdChartMoment": chart_moment_jd,
            "eventDatetime": dt_iso,
            "eventDate": date_iso,
            "displayDatetime": event_display.iso,
            "displayDate": display_date_iso,
            "displayDateLabel": _eclipse_date_label(event_display.values, event_display.calendar, options),
            "displayCalendar": "julian" if event_display.calendar == chart.Time.JULIAN else "gregorian",
            "eventDateLabel": _eclipse_date_label(
                tuple(int(value) for value in date_iso.rsplit('-', 2)), chrt.time.cal, options,
            ) if date_iso else None,
            "displayTime": event_display.time_text,
            "displayUtcOffsetMinutes": event_display.utc_offset_minutes,
            "timeContext": time_context,
            "kind": "solar" if is_solar else "lunar",
            "kindLabel": kind_label,
            "sessionLabel": session_label,
            "type": type_label,
            "retflag": int(getattr(event, "retflag", 0)),
            "isSolar": is_solar,
            "longitude": longitude,
            "longitudeFrame": "geocentric",
            "longitudeJd": chart_moment_jd,
            "saros": saros_meta,
            "sarosSeries": saros_series,
            "sarosMember": saros_member,
            "sarosFirstDate": saros_first_date,
            "sarosFirstLabel": saros_first_label,
            "sarosFirstJd": saros_first_jd,
            "hasEclipsePath": has_path,
            "eclipseChartMoment": mode,
            "rowActions": row_actions,
        }
        if time_context is None:
            meta.pop("timeContext", None)
        row = _row(
            row_id,
            [
                _text(
                    _eclipse_date_label(event_display.values, event_display.calendar, options),
                    align="center",
                ),
                _text("%02d:%02d" % event_display.values[3:5], align="center"),
                _text(kind_label, align="center"),
                _text(type_label, align="center"),
                _eclipse_longitude_cell(longitude, options),
                _text(saros_raw if saros_raw not in (None, "") else "-", align="right"),
            ],
            meta=meta,
            emphasis="strong" if bool(getattr(event, "bold", False)) else None,
        )
        if row_id == focus_row_id:
            row["current"] = True
            row.setdefault("meta", {})["focus"] = True
        rows.append(row)

    time_display = display_clock.metadata(
        _txt("Time", "Time"),
        offsets=display_offsets,
    )
    columns[1]["label"] = time_display["columnLabel"]

    payload = _base_payload(
        "eclipses",
        chrt,
        options,
        columns,
        rows or _empty(_txt("NoEclipses", "No eclipses in this range")),
        title=_txt("Eclipses", "Eclipses"),
        source=source,
        notes=[
            _txt("EclipseCalendarDisplayNote", "Gregorian dates from 15 October 1582; earlier dates are marked as Julian."),
            _txt("EclipseLongitudeNote", "Geocentric Moon longitude at the selected moment, using the chart's zodiac."),
            _txt("EclipseRangeNote", "Range: %s - %s.") % (
                _eclipse_date_label(from_values, _eclipse_display_calendar(from_values), options),
                _eclipse_date_label(to_values, _eclipse_display_calendar(to_values), options),
            ),
            "%s: %s." % (
                _txt("ChartMoment", "Chart moment"),
                _txt("EclipseMaximum", "Eclipse maximum")
                if mode == getattr(eclipses, "ECLIPSE_CHART_MOMENT_MAXIMUM", "eclipse_maximum")
                else _txt("ExactConjunction", "Exact conjunction"),
            ),
        ],
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "copy": True,
        "export": ["pdf", "txt"],
        "timeDisplay": time_display,
        "currentRow": focus_row_id is not None,
        "currentRowIds": [focus_row_id] if focus_row_id is not None else [],
        "rowActions": [
            {"id": "open_containing_solar_revolution", "deferred": False},
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
            {"id": "show_saros_series", "deferred": False},
            {
                "id": "show_eclipse_path_on_map",
                "deferred": False,
                "enabledWhen": "solar_eclipse",
            },
            {
                "id": "go_to_first_saros_eclipse",
                "deferred": False,
                "enabledWhen": "saros_member_after_first",
            },
        ],
        "eclipses": {
            "calendar": "mixed_1582",
            "calendarNote": _txt("EclipseCalendarDisplayNote", "Gregorian dates from 15 October 1582; earlier dates are marked as Julian."),
            "longitudeNote": _txt("EclipseLongitudeNote", "Geocentric Moon longitude at the selected moment, using the chart's zodiac."),
            "fromLabel": _eclipse_date_label(from_values, _eclipse_display_calendar(from_values), options),
            "toLabel": _eclipse_date_label(to_values, _eclipse_display_calendar(to_values), options),
            "seriesMode": series_mode,
            "sarosKind": saros_kind if series_mode else None,
            "sarosKindLabel": (
                _txt("Solar2", "Solar") if saros_kind == "solar" else _txt("Lunar2", "Lunar")
            ) if series_mode else None,
            "sarosSeries": selected_saros_series if series_mode else None,
            # Elapsed series lifetime in mean Gregorian years, independent of
            # the visible date range, display clock, and chart-moment setting.
            "sarosSpanYears": saros_span_years,
            # Age is elapsed time to today, not to the chart or selected row.
            "sarosAgeYears": saros_age_years,
            "rangeYears": _ECLIPSE_RANGE_YEARS,
            "chunkYears": _ECLIPSE_CACHE_CHUNK_YEARS,
            "edgeTriggerRows": _ECLIPSE_EDGE_TRIGGER_ROWS,
            "maxVisibleRows": _ECLIPSE_MAX_VISIBLE_ROWS,
            "from": list(from_values),
            "to": list(to_values),
            # The web toolbar switches between wall clock and the selected
            # chart session cursor. For a focused radix that cursor is the
            # radix birth date; for a focused transit/return child it is the
            # child chart's display cursor.
            "currentDate": list(current_values),
            "birthDate": list(birth_values),
            # wx keeps the year box value sticky across endless-scroll range
            # extension (eclipsesframe.py:407,412 update_year=False); only
            # -10y/+10y and year entry re-centre it. The binding 'year' carries
            # that sticky value; the midpoint is the fallback for fresh ranges
            # (eclipsesframe.py:154-155 _year_from_range_values).
            "centerYear": _eclipse_center_year(binding, from_values, to_values),
            "focusDate": list(focus_values[:3]),
            "focusRowId": focus_row_id,
            "focusRowIndex": focus_row_index,
            "chartMoment": mode,
            "chartMomentOptions": [
                {"value": getattr(eclipses, "ECLIPSE_CHART_MOMENT_EXACT", "exact_conjunction"), "label": "Exact conjunction"},
                {"value": getattr(eclipses, "ECLIPSE_CHART_MOMENT_MAXIMUM", "eclipse_maximum"), "label": "Eclipse maximum"},
            ],
            "noRowsLabel": _txt("NoEclipses", "No eclipses in this range"),
        },
    }
    payload["source"] = source
    return payload


def _period_meta(
    row: dict[str, Any],
    *,
    row_id: str,
    parent_id: str | None,
    current: bool,
    has_children: bool,
    extra: dict[str, Any] | None = None,
) -> dict[str, Any]:
    meta = {
        "level": int(row.get("level", 0)),
        "parentId": parent_id,
        "hasChildren": bool(has_children),
        "periodStart": _date_iso(row.get("start")),
        "periodEndExclusive": _date_iso(row.get("end")),
        "eventDate": _date_iso(row.get("start")),
        "rowActions": ["open_containing_solar_revolution", "open_transit_for_date", "open_chart_for_date"],
    }
    if extra:
        meta.update(extra)
    if current:
        meta["current"] = True
    return meta


def _period_bound_jd_ut(chrt, value: Any) -> float | None:
    """Project a daemon-owned period bound onto the shared Julian-day axis.

    Time-lord engines produce naive civil datetimes. Their existing table rows
    and containment logic treat those values as the authoritative period
    instants, so this projection deliberately preserves the same clock fields
    instead of applying a second location/timezone conversion.
    """
    dt = _parse_datetime(value)
    if dt is None:
        return None
    if dt.tzinfo is not None and dt.utcoffset() is not None:
        dt = dt.astimezone(datetime.timezone.utc).replace(tzinfo=None)
    hour = (
        int(dt.hour)
        + int(dt.minute) / 60.0
        + int(dt.second) / 3600.0
        + int(dt.microsecond) / 3_600_000_000.0
    )
    calflag = (
        astrology.SE_JUL_CAL
        if getattr(getattr(chrt, "time", None), "cal", chart.Time.GREGORIAN) == chart.Time.JULIAN
        else astrology.SE_GREG_CAL
    )
    try:
        return float(astrology.swe_julday(int(dt.year), int(dt.month), int(dt.day), hour, calflag))
    except Exception:
        return None


def _period_temporal(
    chrt,
    options,
    *,
    source_id: str,
    row_id: str,
    meta: dict[str, Any],
    activations: list[tuple[int, str]] | tuple[tuple[int, str], ...],
) -> dict[str, Any] | None:
    """Build synchronized-list evidence without changing the canonical row.

    Every activation owns its own window so a future canonical row can expose
    several independent period/instant facts without manufacturing one broad
    row-level tolerance. The half-open bounds exactly mirror `_period_meta`.
    """
    start_jd = _period_bound_jd_ut(chrt, meta.get("periodStart"))
    end_jd = _period_bound_jd_ut(chrt, meta.get("periodEndExclusive"))
    if start_jd is None or end_jd is None or end_jd <= start_jd:
        return None

    activation_rows: list[dict[str, Any]] = []
    seen: set[tuple[str, str]] = set()
    for raw_planet_id, raw_role in activations:
        try:
            planet_id = int(raw_planet_id)
        except (TypeError, ValueError):
            continue
        point = semantic_planet_point(planet_id)
        point_id = str(point.get("pointId") or "") if point else ""
        role = str(raw_role or "").strip()
        identity = (point_id or "", role)
        if not point_id or not role or identity in seen:
            continue
        seen.add(identity)
        activation = {
            "activationId": f"{source_id}:{row_id}:{role}:{point_id}",
            "pointId": point_id,
            "planetId": planet_id,
            "role": role,
            "basis": "period",
            "windows": [{
                "startJdUt": start_jd,
                "endJdUt": end_jd,
                "endExclusive": True,
            }],
        }
        color_hex = _planet_color(planet_id, chrt, options)
        color_role = _planet_color_role(planet_id, chrt, options, color_hex)
        if color_hex:
            activation["colorHex"] = color_hex
        if color_role:
            activation["colorRole"] = color_role
        activation_rows.append(activation)
    if not activation_rows:
        return None
    return {"rowId": row_id, "activations": activation_rows}


def _period_row(
    row_id: str,
    cells: list[Cell],
    *,
    chrt,
    options,
    source_id: str,
    source_row: dict[str, Any],
    parent_id: str | None,
    current: bool,
    has_children: bool,
    temporal_activations: list[tuple[int, str]] | tuple[tuple[int, str], ...],
    extra: dict[str, Any] | None = None,
) -> Row:
    meta = _period_meta(
        source_row,
        row_id=row_id,
        parent_id=parent_id,
        current=current,
        has_children=has_children,
        extra=extra,
    )
    return _row(
        row_id,
        cells,
        meta=meta,
        temporal=_period_temporal(
            chrt,
            options,
            source_id=source_id,
            row_id=row_id,
            meta=meta,
            activations=temporal_activations,
        ),
    )


# Start-selector tokens + labels in the wx radio-submenu order
# (DecWnd._start_selector_labels, decennialswnd.py:82-94).
_DECENNIAL_START_OPTIONS = (
    ("valens_apheta", _txt("DecennialValensApheta", "Valens apheta")),
    ("sect", _txt("SectLight", "Sect Light")),
    ("sun", _txt("Sun", "Sun")),
    ("moon", _txt("Moon", "Moon")),
    ("asc", _txt("DecennialFirstAfterAscendant", "First planet after Ascendant")),
    ("mc", _txt("DecennialFirstAfterMidheaven", "First planet after Midheaven")),
    ("prenatal_new_moon", _txt("DecennialFirstAfterPrenatalNewMoon", "First planet after prenatal New Moon")),
    ("fortune", _txt("LotOfFortune", "Lot of Fortune")),
    ("saturn", _txt("Saturn", "Saturn")),
    ("jupiter", _txt("Jupiter", "Jupiter")),
    ("mars", _txt("Mars", "Mars")),
    ("venus", _txt("Venus", "Venus")),
    ("mercury", _txt("Mercury", "Mercury")),
)

_DECENNIAL_HOUSE_SYSTEM_OPTIONS = (
    ("whole_sign", _txt("DecennialWholeSignHouses", "Whole-sign houses")),
    ("porphyry", _txt("DecennialPorphyryHouses", "Porphyry houses")),
)

_DECENNIAL_OVERLAP_OPTIONS = (
    ("table", _txt("DecennialOverlapDirectTable", "Direct predomination table")),
    ("sun_ray", _txt("DecennialOverlapSunRay", "Sun brings the first ray")),
    ("moon_ray", _txt("DecennialOverlapMoonRay", "Moon brings the first ray")),
)

_DECENNIAL_LOWER_LEVEL_METHOD_OPTIONS = (
    ("proportional", _txt("DecennialMethodProportional", "Proportional subdivisions")),
    ("repeating_cycles", _txt("DecennialMethodRepeatedCycles", "129-day/hour cycles")),
)

_DECENNIAL_APHETA_POINT_LABELS = {
    "ascendant": _txt("Ascendant", "Ascendant"),
    "midheaven": _txt("Midheaven", "Midheaven"),
    "prenatal_new_moon": _txt("DecennialPrenatalNewMoon", "Prenatal New Moon"),
    "fortune": _txt("LotOfFortune", "Lot of Fortune"),
}

_DECENNIAL_RULE_LABELS = {
    "both_lights_angular_new_moon": _txt("DecennialRuleAngularNewMoon", "Both lights in one angle: prenatal New Moon"),
    "both_lights_ninth_ascendant": _txt("DecennialRuleNinthAscendant", "Both lights in the ninth: Ascendant"),
    "both_lights_cadent_midheaven": _txt("DecennialRuleCadentMidheaven", "Both lights in the third or twelfth: Midheaven"),
    "table_sun": _txt("DecennialRuleTableSun", "Valens table: Sun predominates"),
    "table_moon": _txt("DecennialRuleTableMoon", "Valens table: Moon predominates"),
    "overlap_sun_ray": _txt("DecennialRuleSunRay", "Overlapping rule: Sun ray selected"),
    "overlap_moon_ray": _txt("DecennialRuleMoonRay", "Overlapping rule: Moon ray selected"),
    "general_house_sun": _txt("DecennialRuleGeneralHouse", "General house hierarchy"),
    "general_house_moon": _txt("DecennialRuleGeneralHouse", "General house hierarchy"),
    "general_sect_hierarchy": _txt("DecennialRuleGeneralSect", "General sect hierarchy"),
    "general_cadent_ascendant": _txt("DecennialRuleGeneralCadent", "Cadent fallback"),
    "general_cadent_midheaven": _txt("DecennialRuleGeneralCadent", "Cadent fallback"),
    "manual_sect_light": _txt("DecennialRuleManual", "Manual start"),
    "manual_planet": _txt("DecennialRuleManual", "Manual start"),
    "manual_point": _txt("DecennialRuleManual", "Manual start"),
}


def _dec_strip_year_zeros(text: str) -> str:
    """Port of DecWnd._strip_year_zeros_ymd (decennialswnd.py:138-154):
    strips the leading zeros of the year part of 'YYYY.MM.DD[ BC...]'."""
    try:
        suffix = ""
        core = text
        if " BC" in text:
            core, rest = text.split(" BC", 1)
            suffix = " BC" + rest
        parts = core.split(".", 1)
        if len(parts) >= 2:
            return "%d.%s%s" % (int(parts[0]), parts[1], suffix)
        return text
    except Exception:
        return text


def _dec_planet_color(chrt, options, planet_id: int) -> str:
    """Planet glyph colour — useplanetcolors -> clrindividual[p], else the
    dignity palette [domicil, exal, peregrin, casus, exil][chart.dignity(p)]
    (DecWnd._drawDC, decennialswnd.py:452-463; same rule for the info-row glyph,
    decennialswnd.py:374-385). decennials rows carry raw SE indices, which index
    common.common.Planets / options.clrindividual directly (no correction map)."""
    try:
        if getattr(options, "useplanetcolors", False):
            return _zr_hex(options.clrindividual[int(planet_id)])
        return _zr_hex(chart_dignity_color(chrt, options, int(planet_id)))
    except Exception:
        return "#888888"


_DECENNIAL_PARENT_ROW_ID = re.compile(r"l1:\d+(?::l2:\d+(?::l3:\d+)?)?")
_DECENNIAL_MAX_EXPANDED_ROWS = 256
# Internal binding flag for whole-universe consumers (the temporal map): the
# Decennials and Profections tables otherwise ship only the current branch and
# the rows the viewer opened. The workspace binding normalizer never persists it.
MATERIALIZE_ALL_LEVELS = "materialize_all_levels"


def _decennial_expanded_row_ids(binding: dict[str, Any]) -> list[str]:
    raw_expanded = binding.get("expanded_row_ids")
    if isinstance(raw_expanded, str):
        raw_expanded = [raw_expanded]
    if not isinstance(raw_expanded, (list, tuple)):
        return []
    return list(dict.fromkeys(
        item
        for item in raw_expanded
        if isinstance(item, str) and _DECENNIAL_PARENT_ROW_ID.fullmatch(item)
    ))[:_DECENNIAL_MAX_EXPANDED_ROWS]


def decennial_binding(chrt, binding: dict[str, Any] | None) -> dict[str, Any] | None:
    """The Decennials list's resolved choices for a stored binding (None when
    the chart supports no start): the one reading the list and the Graphic
    Ephemeris lane share."""
    binding = dict(binding or {})
    # An untimed chart offers only the starts it supports (no apheta, sect
    # light, angle or Lot start); an unsupported stored start reads as the
    # first supported one, and the stored binding is left as it is.
    start_options = [
        (token, label) for token, label in _DECENNIAL_START_OPTIONS
        if decennials.start_unsupported_reason(chrt, token) is None
    ]
    if not start_options:
        return None
    allowed = {token for token, _label in start_options}
    start_token = str(binding.get("start_token") or "valens_apheta").strip().lower()
    if start_token not in allowed:
        start_token = "valens_apheta" if "valens_apheta" in allowed else start_options[0][0]
    apheta_house_system = str(binding.get("apheta_house_system") or "whole_sign").strip().lower()
    if apheta_house_system not in {token for token, _label in _DECENNIAL_HOUSE_SYSTEM_OPTIONS}:
        apheta_house_system = "whole_sign"
    overlap_resolution = str(binding.get("overlap_resolution") or "table").strip().lower()
    if overlap_resolution not in {token for token, _label in _DECENNIAL_OVERLAP_OPTIONS}:
        overlap_resolution = "table"
    lower_level_method = str(binding.get("lower_level_method") or "proportional").strip().lower()
    if lower_level_method not in {token for token, _label in _DECENNIAL_LOWER_LEVEL_METHOD_OPTIONS}:
        lower_level_method = "proportional"
    return {
        "start_options": start_options,
        "start_token": start_token,
        "apheta_house_system": apheta_house_system,
        "overlap_resolution": overlap_resolution,
        "lower_level_method": lower_level_method,
        "lower_level_builder": (
            decennials.build_children_repeating_cycles
            if lower_level_method == "repeating_cycles"
            else decennials.build_children_valens
        ),
    }


def decennial_main_rows(chrt, options, resolved: dict[str, Any]) -> list[dict[str, Any]]:
    """The Decennials list's level 1 and 2 rows (two full cycles)."""
    return decennials.build_main(
        chrt,
        options,
        cycles=2,
        start_selector=resolved["start_token"],
        apheta_house_system=resolved["apheta_house_system"],
        overlap_resolution=resolved["overlap_resolution"],
    )


def _decennials(chrt, options, binding: dict[str, Any] | None = None, *, current_datetime: Any = None) -> dict[str, Any]:
    source = "Vettius Valens, Anthology III.1 and VI.6-VI.8; Fifth-Century Addition II.10.3; Demetra George, Ancient Astrology in Theory and Practice II, chapter 92, table 85, pp. 1052-1055; decennials.py"
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "decennials",
            chrt,
            title=_txt("Decennials", "Decennials"),
            source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )
    binding = dict(binding or {})
    resolved = decennial_binding(chrt, binding)
    if resolved is None:
        return _untimed_unavailable(
            "decennials", chrt, title=_txt("Decennials", "Decennials"), source=source,
            reason=untimed_chart.UNSUPPORTED_REASON,
        )
    start_options = resolved["start_options"]
    start_token = resolved["start_token"]
    apheta_house_system = resolved["apheta_house_system"]
    overlap_resolution = resolved["overlap_resolution"]
    lower_level_method = resolved["lower_level_method"]
    lower_level_builder = resolved["lower_level_builder"]
    materialize_all = bool(binding.get(MATERIALIZE_ALL_LEVELS))
    requested_expanded = set(_decennial_expanded_row_ids(binding))
    explicit_expanded: set[str] = set()
    now = _parse_datetime(current_datetime)
    start_info = decennials.resolve_start_info(
        chrt,
        options,
        start_token,
        apheta_house_system,
        overlap_resolution,
    )
    main_rows = decennial_main_rows(chrt, options, resolved)
    # Visible list columns. The level remains row structure/indent metadata in
    # the webapp, not a boxed data column.
    columns = [
        {**_column("age", _txt("Age", "Age"), align="right"), "widthFactor": 2},
        {**_column("planet", _txt("Ruler", "Ruler"), align="center", kind="glyph"), "widthFactor": 2},
        {**_column("date", _txt("Date", "Date"), align="center"), "widthFactor": 5},
        {**_column("length", _txt("Length", "Length"), align="right"), "widthFactor": 3},
    ]
    rows: list[Row] = []
    current_ids: list[str] = []
    expanded_ids: set[str] = set()
    planet_styles: dict[int, tuple[str, str | None]] = {}

    def is_open(row_id: str, is_current: bool) -> bool:
        if row_id in requested_expanded:
            explicit_expanded.add(row_id)
            return True
        return materialize_all or is_current

    def emit(row_id: str, source_row: dict[str, Any], parent_id: str | None, is_current: bool, has_children: bool) -> None:
        planet_id = int(source_row.get("planet", astrology.SE_SUN))
        if planet_id not in planet_styles:
            color = _dec_planet_color(chrt, options, planet_id)
            planet_styles[planet_id] = (color, _planet_color_role(planet_id, chrt, options, color))
        planet_color, planet_role = planet_styles[planet_id]
        planet_cell = _glyph(
            _planet_glyph(planet_id),
            export_text=_planet_export_name(planet_id),
        )
        planet_cell["planet"] = planet_id
        _set_semantic_color(planet_cell, planet_color, planet_role)
        rows.append(_period_row(
            row_id,
            [
                _text(_period_age_text(chrt, source_row.get("start")), align="right"),
                planet_cell,
                # Start text = fmt_date + year-zero strip (decennialswnd.py:449,666).
                _text(_dec_strip_year_zeros(decennials.fmt_date(source_row.get("start"))), align="center"),
                _text(decennials.fmt_length(source_row), align="right"),
            ],
            chrt=chrt,
            options=options,
            source_id="decennials",
            source_row=source_row,
            parent_id=parent_id,
            current=is_current,
            has_children=has_children,
            temporal_activations=[(planet_id, "period-ruler")],
            extra={
                "planet": planet_id,
                "colorHex": planet_color,
                "colorRole": planet_role,
            },
        ))
        if is_current:
            rows[-1]["current"] = True
            current_ids.append(row_id)

    # Every level is lazy (frontend immediacy rule: never ship the whole
    # period universe). All L1 rows ship; a row's children ship only when it
    # is on the current path or the viewer opened it (binding
    # expanded_row_ids). Closed rows keep hasChildren and unfold by refetch.
    l1_index = -1
    l2_index = -1
    l1_open = False
    for source_row in main_rows:
        if int(source_row.get("level", 0)) == 1:
            l1_index += 1
            l2_index = -1
            l1_id = f"l1:{l1_index}"
            l1_current = _row_contains(source_row, now)
            emit(l1_id, source_row, None, l1_current, True)
            l1_open = is_open(l1_id, l1_current)
            continue
        l2_index += 1
        if not l1_open:
            continue
        l2_id = f"{l1_id}:l2:{l2_index}"
        l2_current = _row_contains(source_row, now)
        if l2_current:
            expanded_ids.add(l1_id)
        emit(l2_id, source_row, l1_id, l2_current, True)
        if not is_open(l2_id, l2_current):
            continue
        for l3_index, l3 in enumerate(lower_level_builder(chrt, options, source_row, level=3)):
            l3_id = f"{l2_id}:l3:{l3_index}"
            l3_current = _row_contains(l3, now)
            if l3_current:
                expanded_ids.add(l2_id)
                expanded_ids.add(l3_id)
            emit(l3_id, l3, l2_id, l3_current, True)
            if not is_open(l3_id, l3_current):
                continue
            for l4_index, l4 in enumerate(lower_level_builder(chrt, options, l3, level=4)):
                emit(f"{l3_id}:l4:{l4_index}", l4, l3_id, _row_contains(l4, now), False)
    for row_id in explicit_expanded:
        # An opened row and all its ancestors start unfolded.
        parts = row_id.split(":")
        expanded_ids.update(":".join(parts[:end]) for end in range(2, len(parts) + 1, 2))

    payload = _base_payload(
        "decennials",
        chrt,
        options,
        columns,
        rows or _empty(),
        title=_txt("Decennials", "Decennials"),
        source=source,
        notes=[_txt("DecennialStartNote", "Start: %s") % dict(_DECENNIAL_START_OPTIONS).get(start_token, start_token)],
    )
    # Keep the resolved apheta distinct from the first planetary distributor:
    # a nonplanet apheta still starts the Decennial sequence with the first
    # planet following the Ascendant (Valens V.1 and VI.10).
    apheta_planet = start_info.get("apheta_planet")
    apheta_is_planet = apheta_planet is not None
    apheta_color = _dec_planet_color(chrt, options, apheta_planet) if apheta_is_planet else None
    first_ruler = int(start_info.get("start_planet", astrology.SE_SUN))
    first_ruler_color = _dec_planet_color(chrt, options, first_ruler)
    sun_house = start_info.get("sun_house")
    moon_house = start_info.get("moon_house")
    houses_text = ""
    if isinstance(sun_house, int) and isinstance(moon_house, int):
        houses_text = "%s %d · %s %d" % (
            _txt("Sun", "Sun"), sun_house, _txt("Moon", "Moon"), moon_house,
        )
    header = {
        "startLabel": _txt("DecennialApheta", "Apheta"),
        "startToken": start_token,
        "startIsPlanet": apheta_is_planet,
        "startGlyph": _planet_glyph(apheta_planet) if apheta_is_planet else "",
        "startText": "" if apheta_is_planet else _DECENNIAL_APHETA_POINT_LABELS.get(
            str(start_info.get("apheta_kind")),
            dict(_DECENNIAL_START_OPTIONS).get(start_token, start_token),
        ),
        "startColorHex": apheta_color,
        "startColorRole": _planet_color_role(apheta_planet, chrt, options, apheta_color) if apheta_is_planet else None,
        "firstRulerLabel": _txt("DecennialFirstRuler", "First ruler"),
        "firstRulerVisible": not apheta_is_planet,
        "firstRulerGlyph": _planet_glyph(first_ruler),
        "firstRulerColorHex": first_ruler_color,
        "firstRulerColorRole": _planet_color_role(first_ruler, chrt, options, first_ruler_color),
        "housesText": houses_text,
        "ruleText": _DECENNIAL_RULE_LABELS.get(str(start_info.get("rule")), ""),
        "ambiguous": bool(start_info.get("ambiguous")),
        "overlapApplicable": bool(start_info.get("overlap_applicable")),
        "houseSystemLabel": _txt("DecennialAphetaHouses", "Apheta houses"),
        "overlapLabel": _txt("DecennialOverlappingRule", "Overlapping rule"),
        "lowerLevelsLabel": _txt("DecennialLowerLevels", "Lower levels"),
    }
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "copy": True,
        "export": ["pdf", "txt"],
        "timeLord": True,
        "timeLordSystem": "decennials",
        "tree": True,
        "currentRow": bool(current_ids),
        "currentRowIds": current_ids,
        "initialExpandedRowIds": sorted(expanded_ids),
        "bindings": {
            "start_token": start_token,
            "apheta_house_system": apheta_house_system,
            "overlap_resolution": overlap_resolution,
            "lower_level_method": lower_level_method,
            "expanded_row_ids": sorted(explicit_expanded),
        },
        "bindingOptions": {
            "startToken": [{"value": token, "label": label} for token, label in start_options],
            "aphetaHouseSystem": [
                {"value": token, "label": label}
                for token, label in _DECENNIAL_HOUSE_SYSTEM_OPTIONS
            ],
            "overlapResolution": [
                {"value": token, "label": label}
                for token, label in _DECENNIAL_OVERLAP_OPTIONS
            ],
            "lowerLevelMethod": [
                {"value": token, "label": label}
                for token, label in _DECENNIAL_LOWER_LEVEL_METHOD_OPTIONS
            ],
        },
        "decennials": header,
        "rowActions": [
            {"id": "open_containing_solar_revolution", "deferred": False},
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
        ],
    }
    return payload


_TRIPLICITY_EAGER_LEVEL = 4
_TRIPLICITY_MAX_EXPANDED_ROWS = 256


def _triplicity_expanded_row_ids(binding: dict[str, Any]) -> list[str]:
    raw_expanded = binding.get("expanded_row_ids")
    values: list[str] = []
    if isinstance(raw_expanded, str):
        raw_expanded = [raw_expanded]
    if isinstance(raw_expanded, (list, tuple)):
        for item in raw_expanded:
            if isinstance(item, str) and item.startswith("cycle:"):
                values.append(item)
    drill_row_id = binding.get("drill_row_id")
    if isinstance(drill_row_id, str) and drill_row_id.startswith("cycle:"):
        values.append(drill_row_id)
    return list(dict.fromkeys(values))[:_TRIPLICITY_MAX_EXPANDED_ROWS]


def _triplicity_directions(chrt, options, binding: dict[str, Any] | None = None, *, current_datetime: Any = None) -> dict[str, Any]:
    source = "Research feature: Bonatti-style triplicity timing; triplicitydirections.py; sources: Tony Louis 2020 triplicity-lord overview, Astrology Courses Bonatti multiple-choice triplicity method"
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "triplicity_directions",
            chrt,
            title=_txt("TriplicityDirections", "Triplicity Directions"),
            source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )

    binding = dict(binding or {})
    extended_depth = bool(binding.get("extended_depth", False))
    max_level = triplicitydirections.EXTENDED_MAX_LEVEL if extended_depth else triplicitydirections.MAX_LEVEL
    base_sign = triplicitydirections.resolved_base_sign(chrt, options, binding.get("start_sign"))
    requested_expanded_ids = _triplicity_expanded_row_ids(binding)
    drill_row_id = binding.get("drill_row_id")
    drill_row_id = drill_row_id if isinstance(drill_row_id, str) else None
    now = _parse_datetime(current_datetime)
    current_rows = triplicitydirections.current_chain(chrt, options, now, max_level=max_level, base_sign=base_sign)
    current_ids_all = [str(row.get("id")) for row in current_rows]
    expanded_ids: set[str] = set()

    for row_id in current_ids_all[:-1]:
        expanded_ids.add(row_id)

    for row_id in requested_expanded_ids:
        if triplicitydirections.row_for_id(chrt, options, row_id, max_level=max_level, base_sign=base_sign) is None:
            continue
        expanded_ids.add(row_id)
        expanded_ids.update(triplicitydirections.ancestor_ids(row_id))

    rows_data = triplicitydirections.materialized_periods(
        chrt,
        options,
        max_level=max_level,
        eager_level=_TRIPLICITY_EAGER_LEVEL,
        expanded_ids=expanded_ids,
        base_sign=base_sign,
    )
    valid_requested_expanded_ids = [
        row_id for row_id in requested_expanded_ids
        if triplicitydirections.row_for_id(chrt, options, row_id, max_level=max_level, base_sign=base_sign) is not None
    ]
    total_rows = triplicitydirections.total_row_count(max_level=max_level)
    columns = [
        {**_column("planet", _txt("Ruler", "Ruler"), align="center", kind="glyph"), "widthFactor": 2},
        {**_column("start", _txt("Start", "Start"), align="center"), "widthFactor": 5},
        {**_column("age", _txt("Age", "Age"), align="right"), "widthFactor": 2},
        {**_column("length", _txt("Length", "Length"), align="right"), "widthFactor": 3},
        {**_column("triplicity", _txt("Triplicity", "Triplicity"), align="left"), "widthFactor": 4},
    ]
    rows: list[Row] = []
    current_ids: list[str] = []

    for source_row in rows_data:
        row_id = str(source_row.get("id") or "trip:%d" % len(rows))
        parent_id = source_row.get("parent_id")
        parent_id = str(parent_id) if parent_id else None
        is_current = row_id in current_ids_all
        if is_current:
            current_ids.append(row_id)
        planet_id = int(source_row.get("planet", astrology.SE_SUN))
        planet_color = _planet_color(planet_id, chrt, options) or "#888888"
        rows.append(_period_row(
            row_id,
            [
                _planet_cell(planet_id, chrt, options),
                _text(dateformat.date_text(source_row["start"].year, source_row["start"].month, source_row["start"].day, options), align="center"),
                _text(_period_age_text(chrt, source_row.get("start")), align="right"),
                _text(triplicitydirections.fmt_length(source_row), align="right"),
                _text(str(source_row.get("group_label") or ""), align="left"),
            ],
            chrt=chrt,
            options=options,
            source_id="triplicity_directions",
            source_row=source_row,
            parent_id=parent_id,
            current=is_current,
            has_children=int(source_row.get("level", 1)) < max_level,
            temporal_activations=[(planet_id, "period-ruler")],
            extra={
                "planet": planet_id,
                "colorHex": planet_color,
                "colorRole": _planet_color_role(planet_id, chrt, options, planet_color),
                "triplicityGroup": int(source_row.get("group", 0)),
                "triplicityGroupLabel": str(source_row.get("group_label") or ""),
                "parentPlanet": source_row.get("parent_planet"),
                "parentSign": source_row.get("parent_sign"),
                "eventDatetime": _date_iso(source_row.get("start")),
            },
        ))
        if is_current:
            rows[-1]["current"] = True

    base_group = triplicitydirections.group_for_sign(base_sign)
    signs = _signs(options)
    payload = _base_payload(
        "triplicity_directions",
        chrt,
        options,
        columns,
        rows or _empty(),
        title=_txt("TriplicityDirections", "Triplicity Directions"),
        source=source,
        notes=[
            _txt("TripStartSignNote", "Start sign: %s; %s triplicity.") % (
                triplicitydirections.sign_label(base_sign),
                triplicitydirections.group_label(base_group),
            ),
            _txt("TripRuleNote", "Rule: 30-year main spans; each child level is one third of its parent and uses the triplicity lords of the natal element occupied by the parent lord."),
        ],
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "copy": True,
        "export": ["pdf", "txt"],
        "timeLord": True,
        "timeLordSystem": "triplicity_directions",
        "tree": True,
        "currentRow": bool(current_ids),
        "currentRowIds": current_ids,
        "initialExpandedRowIds": sorted(expanded_ids),
        "bindings": {
            "extended_depth": extended_depth,
            "start_sign": int(base_sign),
            "drill_row_id": drill_row_id if triplicitydirections.row_for_id(chrt, options, drill_row_id or "", max_level=max_level, base_sign=base_sign) else None,
            "expanded_row_ids": valid_requested_expanded_ids,
        },
        "bindingOptions": {
            "sign": [
                {
                    "value": index,
                    "label": triplicitydirections.sign_label(index),
                    "glyph": signs[index % len(signs)] if signs else "",
                }
                for index in range(12)
            ],
        },
        "triplicityDirections": {
            "baseSign": int(base_sign),
            "baseSignGlyph": signs[int(base_sign) % len(signs)] if signs else "",
            "baseSignName": triplicitydirections.sign_label(base_sign),
            "baseGroup": int(base_group),
            "baseGroupLabel": triplicitydirections.group_label(base_group),
            "sectLabel": _txt("Diurnal", "Diurnal") if triplicitydirections.is_diurnal(chrt) else _txt("Nocturnal", "Nocturnal"),
            "schemeLabel": triplicitydirections.triplicity_scheme_label(options),
            "maxLevel": max_level,
            "defaultMaxLevel": triplicitydirections.MAX_LEVEL,
            "extendedMaxLevel": triplicitydirections.EXTENDED_MAX_LEVEL,
            "extendedDepth": extended_depth,
            "eagerLevel": _TRIPLICITY_EAGER_LEVEL,
            "rowCount": len(rows),
            "totalRowCount": total_rows,
        },
        "rowActions": [
            {"id": "open_containing_solar_revolution", "deferred": False},
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
        ],
    }
    return payload


# Port of zodiacalreleasingwnd._MONTH_ABBR (zodiacalreleasingwnd.py:55-56).
_ZR_MONTH_ABBR = ("Jan", "Feb", "Mar", "Apr", "May", "Jun",
                  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")


def _zr_period_label(row: dict[str, Any]) -> str:
    """Exact start date for the row's period."""
    start = row.get("start")
    return dateformat.date_text(int(start.year), int(start.month), int(start.day), chart_snapshot_service.options)


def _zr_hex(rgb: Any) -> str:
    try:
        return "#%02x%02x%02x" % (int(rgb[0]), int(rgb[1]), int(rgb[2]))
    except Exception:
        return "#888888"


def _zr_arabic_part_releaser_options(chrt) -> list[dict[str, Any]]:
    options: list[dict[str, Any]] = []
    for item in zodiacalreleasing.iter_arabic_part_releasers(chrt):
        try:
            token = str(item.get("token") or "")
            name = str(item.get("name") or "")
            if not token or not name:
                continue
            options.append({"value": token, "label": name})
        except Exception:
            continue
    return options


def _zr_releaser_label(label_token: str, releaser: str = "") -> str:
    """Port of ZRWnd._format_releaser_label (zodiacalreleasingwnd.py:409-417)."""
    if label_token == "fortune":
        return _txt("ZRReleaserFortune", "Fortune")
    if label_token == "spirit_shifted":
        return _txt("ZRReleaserSpiritShifted", "Spirit (shifted →)")
    if label_token == "sign":
        return _txt("ZRReleaserManual", "Manual sign…")
    if label_token == "arabic_part":
        name = zodiacalreleasing.arabic_part_name_from_releaser(releaser)
        return name or _txt("ArabicParts", "Arabic Parts")
    return _txt("ZRReleaserSpirit", "Spirit (Daimon)")


def _zr_degree_text(chrt, releaser: str, resolved_sign: int) -> str:
    """Port of ZRWnd._format_releaser_subtext degree math
    (zodiacalreleasingwnd.py:419-431). Uses the pre-shift releaser longitude,
    exactly as wx does."""
    lon = zodiacalreleasing.releaser_lon(chrt, releaser)
    if lon is None:
        return ""
    deg_in_sign = float(lon) - (int(resolved_sign) % 12) * 30.0
    return _dms(deg_in_sign, signed=True).strip()


def _zr_is_eros_releaser(releaser: str) -> bool:
    """Recognize the configured Lot of Eros without guessing from a formula.

    Arabic Parts are user-authored and their formula terms do not declare a
    general planetary affinity. The selected releaser name is the one existing
    semantic declaration we can safely use; parenthetical school/source labels
    such as ``Eros (Valens)`` do not change that identity.
    """
    name = zodiacalreleasing.arabic_part_name_from_releaser(releaser)
    if not name:
        return False
    normalized = re.sub(r"\s*\([^)]*\)\s*$", "", name).strip().casefold()
    normalized = re.sub(r"^lot\s+of\s+", "", normalized).strip()
    return normalized == "eros"


def _zr_resolution(chrt, options, binding: dict[str, Any] | None) -> dict[str, Any]:
    """The releaser, its resolved start sign and the peak reference for a ZR
    binding: the one resolution the table and the ephemeris lane share."""
    binding = dict(binding or {})
    releaser = str(binding.get("releaser") or getattr(options, "zr_releaser", zodiacalreleasing.RELEASER_SPIRIT))
    arabic_part_releaser_options = _zr_arabic_part_releaser_options(chrt)
    arabic_part_releaser_tokens = {str(option.get("value") or "") for option in arabic_part_releaser_options}
    if releaser not in zodiacalreleasing.VALID_RELEASERS and releaser not in arabic_part_releaser_tokens:
        releaser = zodiacalreleasing.RELEASER_SPIRIT
    apply_spirit_shift = bool(binding.get("apply_spirit_shift", getattr(options, "zr_apply_spirit_shift", True)))
    try:
        start_sign = int(binding.get("start_sign", getattr(options, "zr_start_sign", 0))) % 12
    except Exception:
        start_sign = 0
    resolved_sign, label_token = zodiacalreleasing.resolve_releaser_sign(
        chrt,
        options,
        releaser,
        apply_spirit_shift=apply_spirit_shift,
        manual_sign=start_sign,
    )
    peak_sign = zodiacalreleasing.resolve_peak_sign(chrt)
    if peak_sign is None:
        peak_sign = resolved_sign
    return {
        "binding": binding,
        "releaser": releaser,
        "arabic_part_releaser_options": arabic_part_releaser_options,
        "apply_spirit_shift": apply_spirit_shift,
        "start_sign": start_sign,
        "resolved_sign": resolved_sign,
        "label_token": label_token,
        "peak_sign": peak_sign,
    }


def zr_binding_options(arabic_part_releaser_options, options) -> dict[str, list[dict[str, Any]]]:
    """The releaser and manual-sign choices the ZR table and the ephemeris
    lane menu offer, from one list (labels resolved at serve time)."""
    signs = _signs(options)
    sign_names = zodiacalreleasing.sign_names()
    return {
        "releaser": [
            {"value": zodiacalreleasing.RELEASER_SPIRIT, "label": _txt("ZRReleaserSpirit", "Spirit (Daimon)")},
            {"value": zodiacalreleasing.RELEASER_FORTUNE, "label": _txt("ZRReleaserFortune", "Fortune"),
             "glyph": common.common.fortune},
            *arabic_part_releaser_options,
            {"value": zodiacalreleasing.RELEASER_SIGN, "label": _txt("ZRReleaserManual", "Manual sign")},
        ],
        "sign": [
            {"value": index, "label": sign_names[index], "glyph": signs[index] if index < len(signs) else ""}
            for index in range(12)
        ],
    }


def _zr_start_dt(chrt) -> datetime.datetime:
    # Anchor at MIDNIGHT of the birth date — ZRWnd._chart_dt
    # (zodiacalreleasingwnd.py:373-376) drops the time-of-day.
    t = chrt.time
    return datetime.datetime(int(t.origyear), int(t.origmonth), int(t.origday), 0, 0, 0)


ZR_MAX_LEVEL = 4


def zodiacal_releasing_levels(chrt, options, binding: dict[str, Any] | None = None, *, depth: int = ZR_MAX_LEVEL) -> list[list[dict[str, Any]]]:
    """Every ZR period of levels 1..depth over the table's 150-year horizon,
    one start-ordered list per level, from the engine the table drills with
    (`build_main` for L1/L2, `build_drill` for L3/L4 inside each L2), under
    the same releaser resolution as the table. Empty for BC charts."""
    if getattr(getattr(chrt, "time", None), "bc", False):
        return []
    resolution = _zr_resolution(chrt, options, binding)
    resolved_sign = resolution["resolved_sign"]
    peak_sign = resolution["peak_sign"]
    main_rows = zodiacalreleasing.build_main(
        _zr_start_dt(chrt), resolved_sign, releaser_sign=resolved_sign, years_horizon=150, peak_sign=peak_sign,
    )
    depth = max(1, min(ZR_MAX_LEVEL, int(depth)))
    levels: list[list[dict[str, Any]]] = [[] for _ in range(depth)]
    for row in main_rows:
        level = int(row.get("level", 0))
        if level > depth:
            continue
        levels[level - 1].append(row)
        if level == 2 and depth >= 3:
            l3_rows, l4_rows = zodiacalreleasing.build_drill(row, releaser_sign=resolved_sign, peak_sign=peak_sign)
            levels[2].extend(l3_rows)
            if depth >= 4:
                levels[3].extend(l4_rows)
    return levels


def _zodiacal_releasing(chrt, options, binding: dict[str, Any] | None = None, *, current_datetime: Any = None) -> dict[str, Any]:
    source = "morin.py:16033-16072,17129-17162,17682-17698,4119-4147; zodiacalreleasing.py:1-305; zodiacalreleasingframe.py:12-53; zodiacalreleasingwnd.py:55-75,80-967; commonwnd.py:63-85"
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "zodiacal_releasing",
            chrt,
            title=_txt("ZodiacalReleasing", "Zodiacal Releasing"),
            source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )
    resolution = _zr_resolution(chrt, options, binding)
    binding = resolution["binding"]
    releaser = resolution["releaser"]
    arabic_part_releaser_options = resolution["arabic_part_releaser_options"]
    apply_spirit_shift = resolution["apply_spirit_shift"]
    start_sign = resolution["start_sign"]
    resolved_sign = resolution["resolved_sign"]
    label_token = resolution["label_token"]
    peak_sign = resolution["peak_sign"]
    # Drill selection: the in-frame ZRWnd identifies the open drill panel by
    # its L2 row's start datetime (get_state/apply_state,
    # zodiacalreleasingwnd.py:249-292). The web side keeps the same on-demand
    # key, but allows multiple inline L2 branches in one retained side panel.
    drill_l2_start = binding.get("drill_l2_start")
    raw_expanded_l2_starts = binding.get("expanded_l2_starts")
    expanded_l2_start_values: list[str] = []
    if isinstance(raw_expanded_l2_starts, str):
        raw_expanded_l2_starts = [raw_expanded_l2_starts]
    if isinstance(raw_expanded_l2_starts, (list, tuple)):
        for item in raw_expanded_l2_starts:
            if isinstance(item, str) and item:
                expanded_l2_start_values.append(item)
    if isinstance(drill_l2_start, str) and drill_l2_start:
        expanded_l2_start_values.append(drill_l2_start)
    requested_l2_dts = {
        dt for dt in (_parse_datetime(item) for item in expanded_l2_start_values)
        if dt is not None
    }
    now = _parse_datetime(current_datetime)
    start_dt = _zr_start_dt(chrt)
    main_rows = zodiacalreleasing.build_main(
        start_dt,
        resolved_sign,
        releaser_sign=resolved_sign,
        years_horizon=150,
        peak_sign=peak_sign,
    )
    signs = _signs(options)
    zr_sign_names = zodiacalreleasing.sign_names()  # localized, resolved at serve time
    columns = [
        {**_column("sign", _txt("Signs", "Sign"), align="center", kind="glyph"), "widthFactor": 2},
        {**_column("start", _txt("Start", "Start"), align="center"), "widthFactor": 5},
        {**_column("age", _txt("Age", "Age"), align="right"), "widthFactor": 2},
        {**_column("length", _txt("Length", "Length"), align="right"), "widthFactor": 3},
        {**_column("ruler", _txt("Ruler", "Ruler"), align="center", kind="glyph"), "widthFactor": 2},
        {**_column("flags", ""), "widthFactor": 3},
    ]
    rows: list[Row] = []
    current_ids: list[str] = []
    expanded_ids: set[str] = set()
    current_l1_id: str | None = None
    current_l2_id: str | None = None
    eros_releaser = _zr_is_eros_releaser(releaser)

    def append_zr_row(row_id: str, source_row: dict[str, Any], parent_id: str | None, *, has_children: bool) -> None:
        sign_idx = int(source_row.get("sign", 0)) % 12
        ruler = int(source_row.get("ruler", astrology.SE_SUN))
        parent_sign = source_row.get("parent_sign")
        is_current = _row_contains(source_row, now)
        ruler_cell = _planet_cell(ruler, chrt, options)
        # Flags column — current rows are already highlighted; only exceptional
        # states need text/glyph markers.
        flags: list[str] = []
        if is_current:
            current_ids.append(row_id)
            if parent_id:
                expanded_ids.add(parent_id)
        if source_row.get("is_lob"):
            flags.append(_txt("ZRLoB", "LB"))
        if source_row.get("is_peak"):
            flags.append("*")
        if source_row.get("is_culmination"):
            flags.append(_txt("ZRCulmination", "Culm"))
        if source_row.get("is_completion"):
            flags.append(_txt("ZRCompletion", "Comp"))
        temporal_activations = [(ruler, "period-ruler")]
        # Eros is Venusian by the selected releaser's declared identity, but
        # emitting that affinity for every Eros period would make Venus appear
        # permanently active. Restrict it to the engine's exceptional peak
        # rows; all other rows retain only their direct sign ruler.
        if eros_releaser and bool(source_row.get("is_peak")):
            temporal_activations.append((astrology.SE_VENUS, "releaser-affinity"))
        rows.append(_period_row(
            row_id,
            [
                _sign_cell(options, sign_idx),
                _text(_zr_period_label(source_row), align="center"),
                _text(_period_age_text(chrt, source_row.get("start")), align="right"),
                _text(zodiacalreleasing.fmt_length(source_row), align="right"),
                ruler_cell,
                _text("·".join(flags)),
            ],
            chrt=chrt,
            options=options,
            source_id="zodiacal_releasing",
            source_row=source_row,
            parent_id=parent_id,
            current=is_current,
            has_children=has_children,
            temporal_activations=temporal_activations,
            extra={
                "sign": sign_idx,
                "ruler": ruler,
                "isPeak": bool(source_row.get("is_peak")),
                "peakKind": source_row.get("peak_kind"),
                "peakReferenceSign": source_row.get("peak_sign"),
                "isCulmination": bool(source_row.get("is_culmination")),
                "isCompletion": bool(source_row.get("is_completion")),
                "isLob": bool(source_row.get("is_lob")),
                # Chain identity for the left ribbon + the repeats-parent
                # sign/ruler hiding (zodiacalreleasingwnd.py:617-686).
                "parentSign": (int(parent_sign) % 12) if parent_sign is not None else None,
                "repeatsParent": bool(parent_sign is not None and sign_idx == int(parent_sign) % 12),
            },
        ))
        if is_current:
            rows[-1]["current"] = True

    l1_index = -1
    l2_index = -1
    active_l1_id: str | None = None
    drilled_l2_id: str | None = None
    for source_row in main_rows:
        level = int(source_row.get("level", 0))
        if level == 1:
            l1_index += 1
            l2_index = -1
            row_id = f"l1:{l1_index}"
            active_l1_id = row_id
            parent_id = None
            if _row_contains(source_row, now):
                current_l1_id = row_id
        else:
            l2_index += 1
            row_id = f"l1:{l1_index}:l2:{l2_index}"
            parent_id = active_l1_id
            if _row_contains(source_row, now):
                current_l2_id = row_id
        is_current_l2 = level == 2 and _row_contains(source_row, now)
        should_materialize_drill = (
            level == 2
            and source_row.get("start") is not None
            and (source_row.get("start") in requested_l2_dts or is_current_l2)
        )
        append_zr_row(row_id, source_row, parent_id, has_children=(level == 1 or level == 2))
        if should_materialize_drill:
            if drilled_l2_id is None:
                drilled_l2_id = row_id
            expanded_ids.add(row_id)
            l3_rows, l4_rows = zodiacalreleasing.build_drill(source_row, releaser_sign=resolved_sign, peak_sign=peak_sign)
            l4_index = 0
            for l3_index, l3 in enumerate(l3_rows):
                l3_id = f"{row_id}:l3:{l3_index}"
                l3_l4_count = sum(
                    1 for l4 in l4_rows[l4_index:]
                    if l4["start"] >= l3["start"] and l4["end"] <= l3["end"]
                )
                append_zr_row(l3_id, l3, row_id, has_children=l3_l4_count > 0)
                if _row_contains(l3, now):
                    expanded_ids.add(row_id)
                    expanded_ids.add(l3_id)
                while l4_index < len(l4_rows) and l4_rows[l4_index]["start"] >= l3["start"] and l4_rows[l4_index]["end"] <= l3["end"]:
                    l4 = l4_rows[l4_index]
                    append_zr_row(f"{l3_id}:l4:{l4_index}", l4, l3_id, has_children=False)
                    l4_index += 1

    if current_l1_id:
        expanded_ids.add(current_l1_id)
    if current_l2_id:
        expanded_ids.add(current_l2_id)
    requested_l2_start_labels = sorted({
        item.isoformat() for item in requested_l2_dts
    })

    payload = _base_payload(
        "zodiacal_releasing",
        chrt,
        options,
        columns,
        rows or _empty(),
        title=_txt("ZodiacalReleasing", "Zodiacal Releasing"),
        source=source,
        notes=[
            _txt("ZRReleaserNote", "Releaser: %s; resolved sign: %s.") % (label_token, zr_sign_names[int(resolved_sign) % 12]),
            "Spirit/Fortune same-sign shift: %s." % ("on" if apply_spirit_shift else "off"),
        ],
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "timeLord": True,
        "timeLordSystem": "zodiacal_releasing",
        "tree": True,
        "currentRow": bool(current_ids),
        "currentRowIds": current_ids,
        "initialExpandedRowIds": sorted(expanded_ids),
        "bindings": {
            "releaser": releaser,
            "apply_spirit_shift": apply_spirit_shift,
            "start_sign": start_sign,
            "resolved_sign": int(resolved_sign) % 12,
            "peak_sign": int(peak_sign) % 12,
            "label_token": label_token,
            "drill_l2_start": drill_l2_start if isinstance(drill_l2_start, str) else None,
            "expanded_l2_starts": requested_l2_start_labels,
            "drilled_row_id": drilled_l2_id,
        },
        "bindingOptions": zr_binding_options(arabic_part_releaser_options, options),
        # Releaser header model — the in-frame ZRWnd header line
        # "Releaser: <label> | in: <glyph> <sign name> <deg>" (the frontend
        # renders it from one localized template, zrview.releaserLine) plus the
        # element/planet colours the wx rows use
        # (zodiacalreleasingwnd.py:39-52,409-431,518-566).
        "zr": {
            "releaser": releaser,
            "labelToken": label_token,
            "releaserHeading": _txt("ZRReleaser", "Releaser"),
            "releaserLabel": _zr_releaser_label(label_token, releaser),
            "signIndex": int(resolved_sign) % 12,
            "signGlyph": signs[int(resolved_sign) % 12] if int(resolved_sign) % 12 < len(signs) else "",
            "signName": zr_sign_names[int(resolved_sign) % 12],
            "peakReferenceSign": int(peak_sign) % 12,
            "peakReferenceName": zr_sign_names[int(peak_sign) % 12],
            "signNames": [str(name) for name in zr_sign_names],
            "degreeText": _zr_degree_text(chrt, releaser, resolved_sign),
            "shiftLabel": _txt("ZRApplySpiritShift", "Apply Spirit↔Fortune shift"),
            # Per-sign element colours (common.get_sign_color force_element,
            # zodiacalreleasingwnd.py:47-52) and per-planet clrindividual
            # colours (zodiacalreleasingwnd.py:39-44).
            "signColors": [
                _zr_hex(common.get_sign_color(options, i, force_element=True)) for i in range(12)
            ],
            "signColorRoles": [
                sign_color_role(
                    options,
                    i,
                    force_element=True,
                    resolved_color=_zr_hex(common.get_sign_color(options, i, force_element=True)),
                )
                for i in range(12)
            ],
            "planetColors": [
                _planet_color(pid, chrt, options) or "#888888"
                for pid in range(7)
            ],
            "planetColorRoles": [
                _planet_color_role(
                    pid,
                    chrt,
                    options,
                    _planet_color(pid, chrt, options) or "#888888",
                )
                for pid in range(7)
            ],
        },
        "rowActions": [
            {"id": "open_containing_solar_revolution", "deferred": False},
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
        ],
    }
    return payload


def _profection_event_datetime(year: int, month: int, day: int, time_value: float) -> datetime.datetime:
    h, mi, s = util.decToDeg(float(time_value))
    return datetime.datetime(int(year), int(month), int(day), int(h), int(mi), int(s))


def _profection_wallclock_age_offset(radix, now: datetime.datetime | None) -> int:
    if now is None:
        return 0
    try:
        birth_year = int(getattr(radix.time, "origyear", getattr(radix.time, "year", 0)))
        birth_month = int(getattr(radix.time, "origmonth", getattr(radix.time, "month", 1)))
        birth_day = int(getattr(radix.time, "origday", getattr(radix.time, "day", 1)))
    except Exception:
        return 0
    if birth_month == 2 and birth_day == 29:
        birth_day = 28
    age = int(now.year) - birth_year
    if (int(now.month), int(now.day)) < (birth_month, birth_day):
        age -= 1
    age = max(0, min(144, age))
    return age - (age % 12)


def _profected_body_copy(body):
    clone = copy.copy(body)
    if isinstance(getattr(body, "speculums", None), list):
        clone.speculums = list(body.speculums)
    return clone


def _profection_chart_copy(base):
    """One row's zodiacal PROFECTION chart, cloned from the unprofected base.

    Every row chart is built from the radix time and place, so all twelve are
    identical until ``calcProfPos`` shifts them. That shift rebinds the
    data/cusp/angle/Fortune tuples and replaces speculum entries in their
    lists, so fresh containers over shared immutable values give each row an
    independent chart without re-running the ephemeris twelve times.
    """
    clone = copy.copy(base)
    clone.planets = copy.copy(base.planets)
    clone.planets.planets = [_profected_body_copy(body) for body in base.planets.planets]
    for attr in chart_bodies.DYNAMIC_BODY_ATTRS:
        body = getattr(base, attr, None)
        if body is not None:
            setattr(clone, attr, _profected_body_copy(body))
    clone.houses = copy.copy(base.houses)
    clone.fortune = copy.copy(base.fortune)
    clone.syzygy = None
    return clone


def _build_profection_charts(radix, options, *, age_offset: int = 0, proftype: int = chart.Chart.YEAR, count: int = 12) -> list[tuple[Any, int, int, int, float]]:
    source = "morin.py:17012-17033; profectiontablestepperdlg.py:80-125"
    base_year = int(getattr(radix.time, "year", getattr(radix.time, "origyear", 0)))
    base_month = int(getattr(radix.time, "month", getattr(radix.time, "origmonth", 1)))
    base_day = int(getattr(radix.time, "day", getattr(radix.time, "origday", 1)))
    base_time = float(getattr(radix.time, "time", 0.0))
    if base_month == 2 and base_day == 29:
        base_day -= 1
    pcharts = []
    base_chart = None
    mundane_source_chart = None
    for cyc in range(count):
        row_age = int(age_offset) + cyc
        row_year = base_year + row_age
        if getattr(options, "zodprof", True):
            prof = profections.Profections(radix, base_year, base_month, base_day, base_time, row_age)
            if base_chart is None:
                # Aspect tables stay lazy: the table never reads them.
                with chart.defer_aspect_matrices():
                    base_chart = _new_chart(
                        radix.name,
                        radix.male,
                        radix.time,
                        radix.place,
                        chart.Chart.PROFECTION,
                        "",
                        options,
                        False,
                        proftype,
                    )
            pchart = _profection_chart_copy(base_chart)
            # The table reads only angles, bodies and Fortune; the prenatal
            # lunation search (~60 ms per row) is never shown here.
            pchart.calcProfPos(prof, with_syzygy=False)
        else:
            if (
                not getattr(options, "usezodprojsprof", False)
                and (row_year == radix.time.year or (row_year - radix.time.year) % 12 == 0)
                and base_month == radix.time.month
                and base_day == radix.time.day
            ):
                pchart = radix
            else:
                # wx in-frame parity: morin._build_profections_table_rows
                # (morin.py:17024) anchors at the BASE year and advances by
                # whole solar years (cnt), unlike the popup stepper's
                # calendar-year variant (profectiontablestepperdlg.py:111) —
                # the two diverge by ~0.04 deg of fictitious longitude.
                prof = munprofections.MunProfections(radix, base_year, base_month, base_day, base_time, row_age)
                proflondeg, proflonmin, proflonsec = util.decToDeg(prof.lonZ)
                profplace = chart.Place(
                    mtexts.txts["Profections"],
                    proflondeg,
                    proflonmin,
                    proflonsec,
                    prof.east,
                    radix.place.deglat,
                    radix.place.minlat,
                    radix.place.seclat,
                    radix.place.north,
                    radix.place.altitude,
                )
                pchart = _new_chart(
                    radix.name,
                    radix.male,
                    radix.time,
                    profplace,
                    chart.Chart.PROFECTION,
                    "",
                    options,
                    False,
                    proftype,
                    getattr(options, "usezodprojsprof", False),
                )
                # The radix-place source chart is the same for every row and
                # apply_mundane_profection only reads it: build it once.
                if mundane_source_chart is None:
                    mundane_source_chart = _new_chart(
                        radix.name,
                        radix.male,
                        radix.time,
                        radix.place,
                        chart.Chart.PROFECTION,
                        "",
                        options,
                        False,
                        proftype,
                        getattr(options, "usezodprojsprof", False),
                    )
                pchart.apply_mundane_profection(mundane_source_chart, radix.place.lat, radix.obl[0])
        pcharts.append((pchart, row_year, base_month, base_day, base_time))
    if not pcharts:
        raise ValueError(f"no profection charts built from {source}")
    return pcharts


def _profection_hour_lord_cell(reference_chart, options, row_age: int) -> Cell:
    try:
        base_hl = int(reference_chart.time.ph.planetaryhour)
        chaldean = (6, 5, 4, 0, 3, 2, 1)
        pos_in_ch = chaldean.index(base_hl)
        pid = chaldean[(pos_in_ch + (int(row_age) % 7)) % 7]
        cell = _glyph(common.common.Planets[pid])
        # wx hour-lord glyph colour (profectionswnd.py:594-606; the monthly
        # window's second/winning block profectionsmonwnd.py:378-392):
        # useplanetcolors -> clrindividual[pid], else the dignity palette keyed
        # by the reference chart's dignity.
        color = None
        if getattr(options, "useplanetcolors", False):
            palette = list(getattr(options, "clrindividual", []) or [])
            if pid < len(palette):
                color = _rgb_hex(palette[pid])
        else:
            try:
                color = _rgb_hex(chart_dignity_color(reference_chart, options, pid))
            except Exception:
                color = _rgb_hex(getattr(options, "clrperegrin", None))
        cell["planet"] = pid
        _set_semantic_color(cell, color, _planet_color_role(pid, reference_chart, options, color))
        return cell
    except Exception:
        return _text("-")


def _profection_column(column: dict[str, Any], index: int, reference_chart, options) -> dict:
    kind = str(column.get("kind") or "")
    label = str(column.get("label") or "")
    column_id = kind or f"col{index}"
    if kind == profectiontable.KIND_BODY:
        column_id = f"body:{column.get('body_id', index)}"
    if kind in (profectiontable.KIND_BODY, profectiontable.KIND_FORTUNE, profectiontable.KIND_HOURLORD):
        col_kind = "glyph"
    else:
        col_kind = "text"
    col = _column(column_id, label, align="center", kind=col_kind)
    # Header font: Morinus for body glyph headers (is_body_column,
    # profectionswnd.py:383-395) and the Fortune glyph char (the wx PDF
    # exporter classifies KIND_FORTUNE labels as symbols,
    # profectionswnd.py:519-520; on-screen wx drew the raw char with the text
    # font — a defect we do not reproduce). Hour Lord's header is plain text.
    col["headerGlyph"] = kind in (profectiontable.KIND_BODY, profectiontable.KIND_FORTUNE)
    if kind == profectiontable.KIND_BODY:
        col["exportLabel"] = _planet_export_name(column.get("body_id", index))
    elif kind == profectiontable.KIND_FORTUNE:
        col["exportLabel"] = _txt("LoF", "Lot of Fortune")
    # wx column widths: Age = CELL_WIDTH (3*FONT_SIZE), everything else
    # BIG_CELL_WIDTH (7*FONT_SIZE) — profectiontable.get_column_width
    # (profectiontable.py:84-87, profectionswnd.py:131-137).
    col["widthFactor"] = int(profectiontable.get_column_width(column, 3, 7))
    if kind == profectiontable.KIND_BODY:
        # Body header colour brain — profectiontable.get_body_header_color
        # (profectiontable.py:106-124), called with bw=False; the daemon ships
        # hex so React never resolves palettes.
        hex_color = _rgb_hex(
            profectiontable.get_body_header_color(
                reference_chart, options, column.get("body_id"), False, None
            )
        )
        if hex_color:
            col["colorHex"] = hex_color
        role = _planet_color_role(column.get("body_id", index), reference_chart, options, hex_color)
        if role:
            col["colorRole"] = role
    return col


def _profection_row_cells(
    *,
    pchart_tuple: tuple[Any, int, int, int, float],
    columns: list[dict[str, Any]],
    reference_chart,
    options,
    row_age: int,
    date_override: tuple[int, int, int] | None = None,
    monthly_index: int | None = None,
    sign_runs: dict[int, dict[str, Any]] | None = None,
) -> list[Cell]:
    pchart, year, month, day, _time = pchart_tuple
    cells: list[Cell] = []
    for column in columns:
        kind = column.get("kind")
        if kind == profectiontable.KIND_AGE:
            # Monthly rows leave the Age column blank — wx draws a single age
            # label for the whole monthly window and skips KIND_AGE per row
            # (profectionsmonwnd.py:150-152,355); the tree nesting under the
            # annual row supersedes the single label.
            if monthly_index is None:
                cells.append(_text(str(row_age), align="center"))
            else:
                cells.append(_text("", align="center"))
        elif kind == profectiontable.KIND_DATE:
            if date_override is not None:
                y, m, d = date_override
            else:
                y, m, d = year, month, day
            # wx-verbatim date text: unpadded year, zero-filled month/day,
            # trailing dot (profectionswnd.py:576, profectionsmonwnd.py:352).
            cells.append(_text("%s.%s.%s." % (str(int(y)), str(int(m)).zfill(2), str(int(d)).zfill(2)), align="center"))
        elif kind == profectiontable.KIND_HOURLORD:
            hour_lord_age = row_age + int(monthly_index or 0)
            cells.append(_profection_hour_lord_cell(reference_chart, options, hour_lord_age))
        else:
            cells.append(_profection_lon_cell(profectiontable.get_column_lon(pchart, column), reference_chart, options, sign_runs))
    return cells


def _date_tuple_to_datetime(value: tuple[int, int, int], time_value: float = 0.0) -> datetime.datetime:
    h, mi, s = util.decToDeg(float(time_value))
    return datetime.datetime(int(value[0]), int(value[1]), int(value[2]), int(h), int(mi), int(s))


def _annual_profection_boundaries(pcharts):
    dates = [_profection_event_datetime(y, m, d, t) for _p, y, m, d, t in pcharts]
    _p, year, month, day, time = pcharts[-1]
    dates.append(_profection_event_datetime(year + 1, month, day, time))
    return dates


def _monthly_profection_rows(pcharts, annual_index, monthly_steps12, period_end):
    monthly = profectionsmonthly.ProfectionsMonthly(pcharts, monthly_steps12, annual_index)
    dates = [tuple(int(v) for v in date[:3]) for date in monthly.dates]
    time_value = pcharts[annual_index][4]
    starts = [_date_tuple_to_datetime(date, time_value) for date in dates]
    ends = starts[1:] + [period_end]
    for month_index, (date, start, end) in enumerate(zip(dates, starts, ends)):
        yield pcharts[(annual_index + month_index) % 12], date, start, end


PROFECT_FROM_DEFAULT = "asc"
# Point families the profected chart cannot carry (calcProfPos moves the
# angles, the bodies and Fortune only): declared, never silently dropped.
PROFECT_FROM_UNSUPPORTED = (
    {"family": "house_cusps", "reason": "profected-chart-moves-asc-mc-only"},
    {"family": "lots", "reason": "profected-chart-carries-fortune-only"},
    {"family": "fixed_stars", "reason": "profected-chart-carries-no-fixed-stars"},
    {"family": "midpoints", "reason": "profected-chart-carries-no-midpoints"},
)


def _profect_from_columns(chrt, options) -> dict[str, dict[str, Any]]:
    """Every point the profected chart carries, by binding token: the full
    table's own point columns (angles, every enabled body, Fortune)."""
    columns: dict[str, dict[str, Any]] = {}
    for column in profectiontable.build_columns(chrt, options, False):
        kind = column.get("kind")
        if kind == profectiontable.KIND_ASC:
            columns["asc"] = column
        elif kind == profectiontable.KIND_MC:
            columns["mc"] = column
        elif kind == profectiontable.KIND_FORTUNE:
            columns["fortune"] = column
        elif kind == profectiontable.KIND_BODY:
            columns[f"body:{int(column['body_id'])}"] = column
    return columns


def profect_from_options(chrt, options) -> list[dict[str, Any]]:
    """The Profect from choices the table and the ephemeris lane offer."""
    labels = {"asc": mtexts.txts.get("Asc", "Asc"), "mc": mtexts.txts.get("MC", "MC"),
              "fortune": mtexts.txts.get("LotOfFortune", "Fortuna")}
    choices = []
    for token, column in _profect_from_columns(chrt, options).items():
        if token.startswith("body:"):
            body_id = int(column["body_id"])
            choices.append({"value": token, "label": common.common.get_planet_name(body_id),
                            "glyph": common.common.get_planet_glyph(body_id)})
        else:
            choices.append({"value": token, "label": labels[token],
                            **({"glyph": common.common.fortune} if token == "fortune" else {})})
    return choices


def normalize_profect_from(chrt, options, token: Any) -> str:
    token = str(token or PROFECT_FROM_DEFAULT)
    return token if token in _profect_from_columns(chrt, options) else PROFECT_FROM_DEFAULT


def profection_periods(chrt, options, *, count: int, profect_from: Any = None):
    """Project the table's bounds and the profected point (the Ascendant by
    default) as the periods of its sign's domicile ruler."""
    annual_periods = []
    monthly_periods = []
    if count <= 0 or getattr(chrt.time, "bc", False) or _untimed_table_reason("profections_table", chrt):
        return annual_periods, monthly_periods
    # The monthly columns read the twelve charts of the corresponding list
    # page, including the final page when the requested horizon cuts it short.
    pcharts = _build_profection_charts(chrt, options, count=((count + 11) // 12) * 12)
    dates = _annual_profection_boundaries(pcharts)
    rulers = [
        next((pid for pid, dignity in enumerate(options.dignities[:7]) if dignity[0][sign]), None)
        for sign in range(12)
    ]

    column = _profect_from_columns(chrt, options)[normalize_profect_from(chrt, options, profect_from)]

    def ruler_for(profected):
        lon = profectiontable.get_column_lon(profected, column)
        return None if lon is None else rulers[int(util.normalize(lon) / chart.Chart.SIGN_DEG)]

    for page_start in range(0, count, 12):
        page = pcharts[page_start:page_start + 12]
        for index in range(page_start, min(page_start + 12, count)):
            annual_periods.append((dates[index], dates[index + 1], ruler_for(pcharts[index][0])))
            monthly_periods.extend(
                (start, end, ruler_for(profected[0]))
                for profected, _date, start, end in _monthly_profection_rows(page, index - page_start, True, dates[index + 1])
            )
    return annual_periods, monthly_periods


def _profections_table(chrt, options, binding: dict[str, Any] | None = None, *, current_datetime: Any = None) -> dict[str, Any]:
    source = "morin.py:16991-17033,17501-17530,4151-4178; profectionswnd.py:28-345,559-681; profectionsmonwnd.py:1-341; profectionsmonthly.py:1-49; profectiontable.py:1-108; profectiontablestepperdlg.py:1-125"
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "profections_table",
            chrt,
            title=_txt("Profections", "Profections"),
            source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )

    binding = dict(binding or {})
    mainsigs = bool(binding.get("mainsigs", True))
    monthly_steps12 = bool(binding.get("monthly_steps12", True))
    profect_from = normalize_profect_from(chrt, options, binding.get("profect_from"))
    now = _parse_datetime(current_datetime)
    if "age_offset" in binding:
        try:
            age_offset = int(binding.get("age_offset", 0))
        except Exception:
            age_offset = 0
        age_offset = max(0, min(144, age_offset - (age_offset % 12)))
    else:
        age_offset = _profection_wallclock_age_offset(chrt, now)
    pcharts = _build_profection_charts(chrt, options, age_offset=age_offset, proftype=chart.Chart.YEAR)
    source_columns = profectiontable.build_columns(pcharts[0][0], options, mainsigs)
    columns = [
        _profection_column(column, index, pcharts[0][0], options)
        for index, column in enumerate(source_columns)
    ]
    rows: list[Row] = []
    current_ids: list[str] = []
    expanded_ids: set[str] = set()
    sign_runs: dict[int, dict[str, Any]] = {}
    # Monthly rows are lazy per annual row (frontend immediacy rule): they
    # ship for the current year and the years the viewer opened (binding
    # expanded_row_ids); other annual rows keep hasChildren and unfold by
    # refetch. Month dates and currentness are still computed for every year
    # so the current path is exactly what the eager table reported.
    materialize_all = bool(binding.get(MATERIALIZE_ALL_LEVELS))
    raw_expanded = binding.get("expanded_row_ids")
    if isinstance(raw_expanded, str):
        raw_expanded = [raw_expanded]
    requested_expanded = {
        item
        for item in (raw_expanded if isinstance(raw_expanded, (list, tuple)) else ())
        if isinstance(item, str) and re.fullmatch(r"annual:\d+", item)
    }
    explicit_expanded: set[str] = set()

    def append_row(row: Row, *, current: bool) -> None:
        rows.append(row)
        if current:
            rows[-1]["current"] = True
            current_ids.append(str(row["id"]))

    annual_dates = _annual_profection_boundaries(pcharts)
    for annual_index, pchart_tuple in enumerate(pcharts):
        row_age = age_offset + annual_index
        row_id = f"annual:{annual_index}"
        period_start = annual_dates[annual_index]
        period_end = annual_dates[annual_index + 1]
        annual_current = bool(now and period_start <= now < period_end)
        append_row(
            _row(
                row_id,
                _profection_row_cells(
                    pchart_tuple=pchart_tuple,
                    columns=source_columns,
                    reference_chart=pcharts[0][0],
                    options=options,
                    row_age=row_age,
                    sign_runs=sign_runs,
                ),
                meta={
                    "level": 1,
                    "parentId": None,
                    "hasChildren": True,
                    "periodStart": _date_iso(period_start),
                    "periodEndExclusive": _date_iso(period_end),
                    "eventDate": _date_iso(period_start),
                    "rowActions": ["open_containing_solar_revolution", "open_transit_for_date", "open_chart_for_date"],
                    "annualIndex": annual_index,
                    "age": row_age,
                },
                temporal={
                    "rowId": row_id,
                    "activations": [],
                    "unsupportedReason": "no-single-activated-planet",
                },
            ),
            current=annual_current,
        )
        month_rows = [
            (month_chart, date, start, end, bool(now and start <= now < end))
            for month_chart, date, start, end in _monthly_profection_rows(pcharts, annual_index, monthly_steps12, period_end)
        ]
        if row_id in requested_expanded:
            explicit_expanded.add(row_id)
            expanded_ids.add(row_id)
        elif not (materialize_all or annual_current or any(row[4] for row in month_rows)):
            continue
        for month_index, (monthly_pchart, date_tuple, month_start, month_end, month_current) in enumerate(month_rows):
            if month_current:
                expanded_ids.add(row_id)
            month_id = f"{row_id}:month:{month_index}"
            append_row(
                _row(
                    month_id,
                    _profection_row_cells(
                        pchart_tuple=monthly_pchart,
                        columns=source_columns,
                        reference_chart=pcharts[0][0],
                        options=options,
                        row_age=row_age,
                        date_override=date_tuple,
                        monthly_index=month_index,
                        sign_runs=sign_runs,
                    ),
                    meta={
                        "level": 2,
                        "parentId": row_id,
                        "hasChildren": False,
                        "periodStart": _date_iso(month_start),
                        "periodEndExclusive": _date_iso(month_end),
                        "eventDate": _date_iso(month_start),
                        "rowActions": ["open_containing_solar_revolution", "open_transit_for_date", "open_chart_for_date"],
                        "annualIndex": annual_index,
                        "monthIndex": month_index,
                        "age": row_age,
                    },
                    temporal={
                        "rowId": month_id,
                        "activations": [],
                        "unsupportedReason": "no-single-activated-planet",
                    },
                ),
                current=month_current,
            )

    mode_label = _txt("ZodiacalAnnualProfection", "Zodiacal annual profection") if getattr(options, "zodprof", True) else _txt("PlacidianAnnualProfection", "Placidian annual profection")
    payload = _base_payload(
        "profections_table",
        chrt,
        options,
        columns,
        rows or _empty(),
        title=_txt("Profections", "Profections"),
        source=source,
        notes=[
            _txt("ProfModeNote", "Mode: %s%s.") % (mode_label, "" if getattr(options, "zodprof", True) else _txt("ProfUseZodProjsNote", "; use zodiacal projections=%s") % bool(getattr(options, "usezodprojsprof", False))),
            _txt("ProfDisplayNote", "Display: %s; monthly steps: %s; age offset: %d.") % (
                _txt("ProfsMainSignificatorsOnly", "Main significators only") if mainsigs else _txt("ProfsAll", "All"),
                "12" if monthly_steps12 else "13",
                age_offset,
            ),
        ],
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "timeLord": True,
        "timeLordSystem": "profections_table",
        "tree": True,
        "currentRow": bool(current_ids),
        "currentRowIds": current_ids,
        "initialExpandedRowIds": sorted(expanded_ids),
        "bindings": {
            "mainsigs": mainsigs,
            "monthly_steps12": monthly_steps12,
            "age_offset": age_offset,
            "profect_from": profect_from,
            "expanded_row_ids": sorted(explicit_expanded),
        },
        "bindingOptions": {
            # The profected point whose sign gives the lord of the year
            # (shared with the Graphic Ephemeris Profections lane).
            "profectFrom": profect_from_options(chrt, options),
            "profectFromUnsupported": list(PROFECT_FROM_UNSUPPORTED),
            "mainsigs": [
                {"value": True, "label": _txt("ProfsMainSignificatorsOnly", "Main significators only")},
                {"value": False, "label": _txt("ProfsAll", "All")},
            ],
            "monthlySteps": [
                {"value": True, "label": _txt("Steps12", "12 steps")},
                {"value": False, "label": _txt("Steps13", "13 steps")},
            ],
        },
        # Header model for the dedicated pane — the wx Profections context
        # submenu (Zodiacal/Placidian radio + UseZodProjs check,
        # profectionswnd.py:48-60,146-169). These are PERSISTENT options
        # (options.zodprof / options.usezodprojsprof via saveProfections,
        # profectionswnd.py:256-270); the pane writes them through the
        # canonical options path (options_service._apply_profections).
        "profections": {
            "zodprof": bool(getattr(options, "zodprof", True)),
            "useZodProjs": bool(getattr(options, "usezodprojsprof", False)),
            "zodLabel": _txt("ZodiacalAnnualProfection", "Zodiacal annual profection"),
            "munLabel": _txt("PlacidianAnnualProfection", "Placidian annual profection"),
            "useZodProjsLabel": _txt("UseZodProjs", "Use zodiacal projections"),
            "displayLabel": _txt("DisplayGroup", "Display"),
            "monthlyLabel": _txt("MonthlyProfections", "Monthly Profections"),
            "modeLabel": mode_label,
        },
        "rowActions": [
            {"id": "open_containing_solar_revolution", "deferred": False},
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
        ],
    }
    return payload


def _unavailable(table_id: str, chrt, *, title: str, source: str, reason: str) -> dict[str, Any]:
    return {
        "tableId": table_id,
        "title": title,
        "sourceName": getattr(chrt, "name", "") or "Radix",
        "columns": [_column("message", _txt("Message", "Message"))],
        "rows": _empty(reason),
        "notes": [reason],
        "capabilities": {
            "sorting": True,
            "copy": True,
            "export": ["pdf", "txt"],
            "currentRow": False,
            "rowActions": [],
        },
        "source": source,
        "cellEncoding": "text-glyph-runs",
        "unavailable": True,
    }


# ---------------------------------------------------------------------------
# Untimed charts ("Birth time unknown"): untimed_chart is the one rule. A point
# family it declares unsupported is omitted (row, axis entry or column), a
# technique it declares unsupported shows the table's unavailable state.
# ---------------------------------------------------------------------------

def _houses_shown(options) -> bool:
    """Whether the chart shows houses (the "in tables" filter follows it):
    the user's choice for the wheel type on screen, else the theme's."""
    from webapp.daemon.wheel_composition import resolve_display_rings
    return resolve_display_rings(options)["houses"]


def _point_supported(chrt, family: str) -> bool:
    return untimed_chart.point_unsupported_reason(chrt, family) is None


# Whole tables an untimed chart cannot compute: (rule kind, rule key).
_UNTIMED_TABLE_RULES: dict[str, tuple[str, str]] = {
    "profections_table": ("technique", "profections"),       # annual, monthly, mundane
    "firdaria": ("technique", "firdaria"),
    "zodiacal_releasing": ("technique", "zodiacal_releasing"),
    "triplicity_directions": ("technique", "sect"),           # lord order follows sect
    "mundane_positions": ("technique", "mundane_view"),       # house percentages
    "user_speculum": ("technique", "primary_directions"),     # the user PD point
    "pd_positions": ("technique", "primary_directions"),      # directed speculum
    "pd_speculum": ("technique", "primary_directions"),
    "arabic_parts": ("point", "lot"),
    "angle_at_birth": ("point", "asc"),
    "fixedstar_angle_directions": ("point", "asc"),
}


def _untimed_table_reason(table_id: str, chrt) -> str | None:
    rule = _UNTIMED_TABLE_RULES.get(table_id)
    if rule is None:
        return None
    kind, key = rule
    if kind == "technique":
        return untimed_chart.technique_unsupported_reason(chrt, key)
    return untimed_chart.point_unsupported_reason(chrt, key)


# Option-level gates: the tables whose unavailable state follows from the
# options alone (no chart feature, no rows built). Each builder opens with the
# same gate, and the document summary publishes them per chart as
# ``bottomPaneUnavailable`` (with the untimed rule above), so a table the
# summary leaves out is one its builder would show unavailable.
_FIXED_STAR_TABLES = frozenset({"fixed_stars", "fixed_stars_aspects", "fixed_stars_parallels", "paranatellonta"})


def _user_speculum_index(options) -> int:
    """The User Speculum's speculum: 0 Placidian, 1 Regiomontanian/Campanian
    (customerwnd.py:28-30)."""
    regio = getattr(options, "primarydir", None) in (primdirs.PrimDirs.REGIOMONTAN, primdirs.PrimDirs.CAMPANIAN)
    return 1 if regio else 0


def _user_speculum_selection(options) -> list:
    return list(getattr(options, "speculums", [[True] * 14, [True] * 14])[_user_speculum_index(options)])


def _table_gate_reason(table_id: str, options, chrt=None) -> str | None:
    """The mtexts key of an option-level reason ``table_id`` is unavailable.

    The topicals and the user PD point are built from the chart's own options
    (``chrt.options``), so those two inputs are read there, as the builders'
    chart data is."""
    chart_options = getattr(chrt, "options", None) or options
    if table_id in _FIXED_STAR_TABLES:
        return "NoSelFixStars" if len(getattr(options, "fixstars", []) or []) == 0 else None
    if table_id == "almuten_topical":
        # Topicals.names lists only topics with a longitude (almutens.py:386-398).
        return None if getattr(chart_options, "topicals", None) else "NoTopicalsCreated"
    if table_id == "user_speculum":
        if True not in _user_speculum_selection(options):
            return "SelectColumn"
        # The user PD point exists only while it is defined (chart.py:745-748);
        # a full chart holds it already, a lean one builds it on demand.
        if not (getattr(chart_options, "pdcustomer", False) or getattr(chart_options, "pdcustomer2", False)):
            return "CheckUser"
        if getattr(chrt, "full", False) and getattr(chrt, "cpd", None) is None and getattr(chrt, "cpd2", None) is None:
            return "CheckUser"
    return None


def bottom_pane_unavailable(chrt, options) -> list[str]:
    """The bottom-pane tables ``chrt`` shows unavailable, from the cheap gates
    only (untimed rule, option gates): the per-document filter of the pane's
    document and the greyed Tables menu rows."""
    from webapp.daemon.table_catalog import BOTTOM_PANE_DOCUMENT_HEAD, bottom_pane_table_ids

    return [
        table_id for table_id in bottom_pane_table_ids()
        if table_id != BOTTOM_PANE_DOCUMENT_HEAD
        and (_untimed_table_reason(table_id, chrt) is not None or _table_gate_reason(table_id, options, chrt) is not None)
    ]


def bottom_pane_gate_key(options) -> tuple:
    """The option-level gate inputs, as one comparable value: a change means
    the documents' ``bottomPaneUnavailable`` must be republished."""
    from webapp.daemon.table_catalog import bottom_pane_table_ids

    return tuple(_table_gate_reason(table_id, options) for table_id in bottom_pane_table_ids())


def _untimed_unavailable(table_id: str, chrt, *, title: str, source: str, reason: str) -> dict[str, Any]:
    """The table's unavailable state for an untimed chart.

    The reason travels as the machine token ``capabilities.unavailableReason``;
    the frontend renders it from its shared catalog (``untimed.unavailable``),
    and the time-lord panes fall back to their own unavailable text (no
    notes). The row's temporal entry gives the Temporal Confluence lane the
    same reason.
    """
    payload = _unavailable(table_id, chrt, title=title, source=source, reason="")
    payload["notes"] = []
    payload["rows"] = [_row("empty", [_text("")], temporal={
        "rowId": "empty",
        "activations": [],
        "unsupportedReason": reason,
    })]
    payload["capabilities"]["unavailableReason"] = reason
    return payload


# Column ids that hold a point's house position (every table builder below).
_HOUSE_COLUMN_IDS = frozenset({"house", "ant_house", "contra_house", "parallel_house"})


def _is_house_column(column: Any) -> bool:
    return isinstance(column, dict) and column.get("id") in _HOUSE_COLUMN_IDS


def _without_house_cells(columns: list[dict], rows: list[Row]) -> tuple[list[dict], list[Row]]:
    drop = {index for index, column in enumerate(columns) if _is_house_column(column)}
    if not drop:
        return columns, rows
    kept_rows: list[Row] = []
    for row in rows:
        cells = row.get("cells") if isinstance(row, dict) else None
        if isinstance(cells, list) and len(cells) == len(columns):
            row = {**row, "cells": [cell for index, cell in enumerate(cells) if index not in drop]}
        kept_rows.append(row)
    return [column for index, column in enumerate(columns) if index not in drop], kept_rows


def _omit_house_columns(payload: dict[str, Any]) -> dict[str, Any]:
    """Drop every House column (``_HOUSE_COLUMN_IDS``) with its cells.

    An untimed chart has no house position of any point (untimed_chart family
    ``house``). Removing the column keeps the table fit policy; nothing shows an
    absent value.
    """
    columns, rows = _without_house_cells(list(payload.get("columns") or []), list(payload.get("rows") or []))
    payload["columns"], payload["rows"] = columns, rows
    for owner in (payload, payload.get("speculumInspector")):
        if not isinstance(owner, dict):
            continue
        if isinstance(owner.get("columns"), list) and owner is not payload:
            owner["columns"] = [column for column in owner["columns"] if not _is_house_column(column)]
        sections = owner.get("sections")
        if not isinstance(sections, list):
            continue
        rebuilt = []
        for section in sections:
            if isinstance(section, dict) and isinstance(section.get("columns"), list):
                section_columns, section_rows = _without_house_cells(
                    section["columns"], list(section.get("rows") or []),
                )
                section = {**section, "columns": section_columns, "rows": section_rows}
            rebuilt.append(section)
        owner["sections"] = rebuilt
    return payload


def _dodecatemorion_lon_cell(
    value: float,
    chrt,
    options,
    *,
    seconds: bool = True,
) -> Cell:
    # Dodecatemorion longitude (positionswnd.py:147-151 _dodecatemoria_lon):
    # base = sign-floor(lon); pos_in_sign*12 mapped back. Rendered like any
    # longitude cell (degree + sign glyph). Ayanamsha is applied inside
    # _lon_cell which is fed the dodecatemorion longitude here.
    try:
        lon = util.normalize(float(value))
        base = int(lon / chart.Chart.SIGN_DEG) * chart.Chart.SIGN_DEG
        pos_in_sign = lon % chart.Chart.SIGN_DEG
        return _lon_cell(
            util.normalize(base + pos_in_sign * 12.0),
            chrt,
            options,
            seconds=seconds,
        )
    except Exception:
        return _text("")


def _speculum_moon_void(chrt, options) -> bool:
    """The chart Moon's void of course state under the selected policy."""
    try:
        return bool(void_of_course.for_chart(chrt, options).is_void)
    except (AttributeError, IndexError, KeyError, TypeError, ValueError, RuntimeError):
        # Unavailable ephemerides never certify a void Moon.
        return False


def _prenatal_point_rows(chrt, options) -> list[tuple[str, str, float]]:
    """Prenatal Syzygy and eclipse as (key, label, longitude), from the
    canonical chart-point registry, whatever their chart layers show."""
    from webapp.frontend.scripts import export_chart_json

    try:
        endpoints = export_chart_json.technique_aspect_endpoints(chrt, options)
    except Exception:
        return []
    labels = {
        "syzygy": lambda: str(mtexts.txts.get("Syzygy", "Syzygy")),
        "eclipse": eclipses.prenatal_eclipse_point_label,
    }
    return [
        (endpoint["key"], labels[endpoint["key"]](), float(endpoint["lon"]))
        for endpoint in endpoints if endpoint.get("key") in labels
    ]


def _outer_ring_points(chrt, options) -> tuple[str, list[tuple[str, Cell, float, float, Cell | None]]]:
    """The chart's active outer-ring points as Speculum rows: (title, rows of
    (row id, identity, longitude, latitude, speed)). The same items the wheel
    draws (aspect_list_service._active_outer_ring_items). Fixed stars stay
    out: they do not move with the chart's time."""
    from webapp.daemon import aspect_list_service as point_registry
    from webapp.frontend.scripts import export_chart_json

    mode, items = point_registry._active_outer_ring_items(chrt, "primary", options)
    if mode in ("none", "fixstars") or not items:
        return "", []
    rows: list[tuple[str, Cell, float, float, Cell | None]] = []
    for item in items:
        if str(item.get("family") or "") == "fixstar":
            continue  # A hybrid ring's star hits.
        try:
            lon = float(item["longitude"])
        except (KeyError, TypeError, ValueError):
            continue
        ref = item.get("motionRef") or {}
        lat = 0.0
        speed: Cell | None = None
        if ref.get("kind") == "ephemerisBody":
            body = asteroids.chart_asteroid(chrt, int(ref["bodyId"]))
            if body is None or not body.available:
                continue
            lat = float(body.data[1])
            # Percent and words compare with a mean speed; a body without one
            # stays blank there rather than falling back to a wider daily form.
            relative = normalize_speed_display_mode(
                getattr(options, "speculum_speed_mode", SPEED_DISPLAY_DAILY)) != SPEED_DISPLAY_DAILY
            if item.get("speed") is not None and not (
                relative and relative_speed_percent(int(ref["bodyId"]), float(item["speed"])) is None
            ):
                speed = _position_speed_cell(int(ref["bodyId"]), float(item["speed"]), options, chrt)
        label = str(item.get("listLabel") or item.get("label") or "")
        segments = export_chart_json.ring_item_display_segments(item)
        source = ref.get("source") or {}
        marker = export_chart_json.ring_item_display_marker(item)
        body_glyph = ""
        if ref.get("kind") == "ephemerisBody":
            body_glyph = common.common.get_ephemeris_body_glyph(int(ref["bodyId"]))
        if segments:
            identity = _runs(*((seg["text"], seg["kind"] != "text") for seg in segments))
        elif body_glyph:
            # An asteroid AriesMorinus draws (Chiron): its glyph, as in the bodies above.
            identity = _planet_cell(int(ref["bodyId"]), chrt, options)
        elif ref.get("kind") == "projection" and source.get("kind") == "planet":
            identity = _runs((_planet_glyph(int(source["bodyId"])), True), (f" {marker}" if marker else "", False))
        elif ref.get("kind") == "projection" and source.get("kind") == "fortune":
            identity = _runs((str(common.common.fortune), True), (f" {marker}" if marker else "", False))
        elif ref.get("kind") == "projection" and source.get("angle") in point_registry._ANGLE_LABEL_KEY_BY_ID:
            # An angle's projection: the angle written as text and its mark
            # ("Asc (A)"), never the bare angle name of the angle's own row.
            angle_key = point_registry._ANGLE_LABEL_KEY_BY_ID[source["angle"]]
            identity = _runs((_txt(angle_key, angle_key), False), (f" {marker}" if marker else "", False))
        else:
            identity = _text(label)
        identity.setdefault("exportText", label)
        semantic = str(item.get("semanticId") or item.get("id") or label)
        rows.append((f"ring:{semantic}", identity, lon, lat, speed))
    return point_registry._outer_ring_label(mode, mode), rows


# The Speculum's body column holds glyphs and names and reserves room for
# SPECULUM_NAME_CAP character
# widths (the pane's CSS reserve, in `ch`): Lots up to "Astrology", stars
# such as "Fomalhaut". A wide (CJK) character counts two. A longer name
# shows what fits of it and "…"; the full name stays the cell's hover,
# accessible label and export text. Glyph cells and glyph or mark runs keep
# their form.
SPECULUM_NAME_CAP = 9


def _speculum_cursor_text(chrt, options, moment: tuple | None = None) -> tuple[str, list[str]]:
    """The moment the Speculum's positions belong to, as the title bar writes
    a date ("Wed 2015-04-29 20:00"), from the table's own chart: the radix's
    birth time for a radix, the transit moment for transits. A directed
    speculum passes its PD moment (``moment``, a y-m-d-h-mi-s tuple).
    The title bar's runtime date is "now" and is not the table's cursor.

    Also its reserve: the same text with every weekday and every figure as
    "0", so the bottom pane's rail keeps one width for the date whatever a
    step brings. An untimed chart has no moment to show (both empty)."""
    try:
        import chart_context_view
        import common
        import dateformat
        import symbolic_time
        import untimed_chart
        from webapp.frontend.scripts import export_chart_json

        if untimed_chart.is_untimed(chrt):
            return "", []
        if moment is None:
            moment = export_chart_json.chart_datetime_tuple(chrt)
        text = chart_context_view._compact_context_datetime_text(
            moment,
            symbolic_time._calflag_from_chart(chrt),
            show_seconds=False,
            options=options,
        )
        days = [str(day).strip()[:3] for day in getattr(common.common, "days", ()) if str(day).strip()]
        forms = [dateformat.date_time_text(moment, options, show_seconds=False, weekday=day) for day in days] or [text]
        return text, list(dict.fromkeys(re.sub(r"\d", "0", form) for form in forms if form))
    except Exception:
        return "", []


def _speculum_name_units(text: str) -> int:
    return sum(2 if unicodedata.east_asian_width(char) in ("W", "F") else 1 for char in text)


def _speculum_short_identity(cell: Cell) -> Cell:
    text = cell.get("text")
    if cell.get("glyph") or cell.get("runs") or not isinstance(text, str) or _speculum_name_units(text) <= SPECULUM_NAME_CAP:
        return cell
    cut, units = "", 0
    for char in text:
        units += _speculum_name_units(char)
        if units > SPECULUM_NAME_CAP - 1:
            break
        cut += char
    return {
        **cell,
        "text": cut.rstrip() + "\u2026",
        "fullText": text,
        "exportText": cell.get("exportText") or text,
    }


def _speculum_menu_label(field: dict) -> str:
    """A Speculum column's name in the column-picker menu.

    The table header shows the attested abbreviation (DH, ADP, OA/OD ...),
    which a reader may not recognise from the full name alone, so the menu
    names both: "Hourlydist (DH)". A column without an abbreviation, or whose
    name already contains it ("AD (Lat)", "Astrl. Azimuth"), shows the name
    alone; a name that already ends in brackets takes it after a comma.
    """
    full = _txt(str(field["labelKey"]), str(field["label"]))
    if not field.get("shortKey"):
        return full
    short = _txt(str(field["shortKey"]), str(field["short"])).strip()
    words = {word.casefold() for word in re.findall(r"[\w/]+", full)}
    if not short or short.casefold() in words:
        return full
    if full.rstrip().endswith(")"):
        return f"{full}, {short}"
    return f"{full} ({short})"


def _speculum_body_reserve() -> list[str]:
    """The widest forms the body column can show, so it keeps one width
    whatever rows a ring mode or a step brings: the angles' projections with
    each mark ("Asc (12th)"). Every glyph, midpoint pair, glyph projection and
    short name is narrower."""
    from webapp.daemon import aspect_list_service as point_registry
    from webapp.frontend.scripts import export_chart_json

    marks = [export_chart_json.ring_item_display_marker({"family": family})
             for family in ("antiscia", "contra_antiscia", "dodecatemoria")]
    angles = [_txt(key, key) for key in (point_registry._ANGLE_LABEL_KEY_BY_ID[a] for a in ("asc", "mc"))]
    return list(dict.fromkeys(f"{angle} {mark}" for angle in angles for mark in marks if mark))


def _speculum_family_values(speculums, speculum: int) -> tuple[Any, ...]:
    """One point's values in the shown family, indexed by the schema ``idx``.

    A Regio/Camp tuple gains the point's Placidian hourly distance (DH) at
    ``REGIO_HOURLY_DISTANCE_IDX``: the engine's own ``hod``, so both families
    show one value."""
    values = tuple(speculums[speculum])
    if speculum != SPECULUM_REGIOMONTAN:
        return values
    try:
        hourly_distance = speculums[SPECULUM_PLACIDIAN][customerpd.CustomerPD.HOD]
    except (IndexError, TypeError):
        hourly_distance = None
    head = values[:SPECULUM_REGIO_HOURLY_DISTANCE_IDX]
    head += (None,) * (SPECULUM_REGIO_HOURLY_DISTANCE_IDX - len(head))
    return (*head, hourly_distance)


def _positions(chrt, options, *, directed: Callable[[tuple[Any, ...]], tuple[Any, ...]] | None = None,
               speculum_index: int | None = None,
               extra_points: list[tuple[str, Cell, Any]] | None = None,
               rule_chart: Any = None) -> dict[str, Any]:
    # The ordinary Speculum is a chart surface. Its coordinate family follows
    # the chart's current house system and is deliberately independent from the
    # Primary Directions method. Regiomontanus/Campanus use the Regio/Camp
    # tuple; the other house systems use the general Placidian tuple while the
    # House column follows the active cusps. ``directed`` rewrites each natal
    # value tuple into its directed-significator form (see _pd_positions).
    # Directed rows are the canonical significator universe: every enabled
    # body, Vertex and Fortune. The chart's visible layers are a display lens
    # the client applies, so a layer toggle never recalculates this table.
    # ``extra_points`` are (row id, identity, CustomerPD) significators beyond
    # the chart's own points; they form their own section.
    canonical = directed is not None
    # ``rule_chart`` answers the untimed rule (the radix of a directed table).
    rule_chart = chrt if rule_chart is None else rule_chart
    house_positions = _point_supported(rule_chart, "house")
    house_system = str(
        getattr(getattr(chrt, "houses", None), "ui_hsys", None)
        or getattr(getattr(chrt, "houses", None), "hsys", None)
        or getattr(options, "hsys", "P")
    ).upper()
    speculum = index_for_house_system(house_system) if speculum_index is None else int(speculum_index)
    regio = speculum == SPECULUM_REGIOMONTAN
    field_defs = list(columns_for_index(speculum))
    specs = list(getattr(options, "speculums", None) or [])
    selected = list(specs[speculum]) if speculum < len(specs) else [True] * len(field_defs)
    visible_fields = [
        field for field in field_defs
        if field["idx"] < len(selected) and bool(selected[field["idx"]])
        and (house_positions or field["id"] not in SPECULUM_HOUSE_POSITION_FIELD_IDS)
    ]
    dodecat = list(getattr(options, "speculumdodecat", None) or [])
    show_dodec = bool(dodecat[speculum]) if speculum < len(dodecat) else False
    has_longitude = any(field["id"] == "lon" for field in visible_fields)

    body_label = _txt("DirectedSpeculumSignificator", "Significator") if canonical else _txt("Bodies", "Body")
    body_column = _column("body", body_label, align="center", kind="glyph")

    def _value_column(column_id: str, label: str, *, kind: str = "text") -> dict:
        # Values right-align so degrees, minutes and seconds line up down a
        # column (with _figure_align_speculum's padding); ``group`` is the
        # column's coordinate frame, where the table draws its group line.
        return {**_column(column_id, label, align="right", kind=kind), "group": speculum_column_group(column_id)}

    # The radix speculum's point column carries no heading, as in the printed
    # speculum tables (Millard, Leo); the directed table names its significator.
    cols = [body_column if canonical else _column("body", "", align="center", kind="glyph")]
    if show_dodec and not has_longitude:
        cols.append(_value_column("dodec", _txt("Dodecatemorion", "Dodecatemorion"), kind="glyph"))
    for field in visible_fields:
        full_label = _txt(str(field["labelKey"]), str(field["label"]))
        column = _value_column(
            str(field["id"]),
            _txt(str(field["shortKey"]), str(field["short"])) if field.get("shortKey") else full_label,
            kind="glyph" if field["id"] == "lon" else "text",
        )
        if field.get("shortKey"):
            # The header shows the attested abbreviation; the full name stays
            # the tooltip and the text-export header.
            column["exportLabel"] = full_label
        cols.append(column)
        if show_dodec and field["id"] == "lon":
            cols.append(_value_column("dodec", _txt("Dodecatemorion", "Dodecatemorion"), kind="glyph"))
    # Speed and exact active-house membership are useful chart-level values and
    # remain available independently of the classical coordinate switches.
    cols.extend([
        _value_column("speed", _txt("Speed", "Speed")),
        _value_column("house", _txt("House", "House")),
    ])
    inspector_cols = [
        body_column,
        _column("lon", _txt("Longitude", "Longitude"), align="center", kind="glyph"),
        _column("lat", _txt("Latitude", "Latitude"), align="center"),
        _column("decl", _txt("Declination", "Declination"), align="center"),
        _column("speed", _txt("Speed", "Speed"), align="right"),
        _column("house", _txt("House", "House"), align="right"),
    ]
    # Compact field indices: lon/lat/decl, or lon/RA/decl for directed rows,
    # whose latitude, speed and house are natal by construction.
    inspector_fields = (0, 1, 3)
    if directed is not None:
        inspector_fields = (0, 2, 3)
        inspector_cols = [
            inspector_cols[0], inspector_cols[1],
            _column("ra", _txt("Rectascension", "Rectascension"), align="center"),
            inspector_cols[3],
        ]

    def _fallback_values(lon: float, lat: float, ra: float, decl: float) -> tuple[Any, ...]:
        values: list[Any] = [None] * len(field_defs)
        values[:4] = (lon, lat, ra, decl)
        return tuple(values)

    def _calculated_point_values(
        lon: float,
        lat: float,
        ra: float,
        decl: float,
    ) -> tuple[Any, ...]:
        """Give angles, cusps and Vertex the same full field universe."""
        try:
            obl = chrt.obl[0] if isinstance(chrt.obl, (list, tuple)) else chrt.obl
            point = customerpd.CustomerPD.from_ecliptic_longitude(
                lon,
                chrt.place.lat,
                chrt.houses.ascmc2,
                obl,
                chrt.raequasc,
                latitude=lat,
                ayanamsha_offset=float(getattr(chrt, "ayanamsha_offset", 0.0)),
            )
            return _speculum_family_values(point.speculums, speculum)
        except Exception:
            return _fallback_values(lon, lat, ra, decl)

    def _field_cells(values: tuple[Any, ...], lon: float) -> list[Cell]:
        cells: list[Cell] = []
        if show_dodec and not has_longitude:
            cells.append(_text("") if values[0] is None else _dodecatemorion_lon_cell(lon, chrt, options, seconds=True))
        for field in visible_fields:
            idx = int(field["idx"])
            value = values[idx] if idx < len(values) else None
            cells.append(
                _text("")
                if value is None
                else _user_speculum_value_cell(idx, float(value), chrt, options, regio=regio)
            )
            if show_dodec and field["id"] == "lon":
                cells.append(_text("") if values[0] is None else _dodecatemorion_lon_cell(lon, chrt, options, seconds=True))
        return cells

    def _point_row(
        row_id: str,
        identity: Cell,
        values: tuple[Any, ...],
        lon: float,
        *,
        speed: Cell | None = None,
        house: str = "",
        meta: dict[str, Any] | None = None,
        inspector_target: list[Row] | None = None,
    ) -> Row:
        if directed is not None:
            values = directed(values)
            lon = values[0] if values[0] is not None else lon
            speed = None
        speed_cell = speed or _text("", align="right")
        row = _row(
            row_id,
            [_speculum_short_identity(identity), *_field_cells(values, lon), speed_cell, _text(house, align="right")],
            meta=meta,
        )
        if inspector_target is not None:
            common_cells = []
            for idx in inspector_fields:
                value = values[idx] if idx < len(values) else None
                common_cells.append(
                    _text("")
                    if value is None
                    else _user_speculum_value_cell(idx, float(value), chrt, options, regio=regio)
                )
            trailing = [] if directed is not None else [speed_cell, _text(house, align="right")]
            inspector_target.append(_row(
                row_id,
                [identity, *common_cells, *trailing],
                meta=meta,
            ))
        return row

    # Section 1: chart angles.
    ascmc_rows: list[Row] = []
    inspector_ascmc_rows: list[Row] = []
    try:
        asc = chrt.houses.ascmc2[houses.Houses.ASC]
        mc = chrt.houses.ascmc2[houses.Houses.MC]
        if _point_supported(rule_chart, "asc"):
            ascmc_rows.append(_point_row(
                "asc", _text(_txt("Asc", "Asc")),
                _calculated_point_values(*asc[:4]), float(asc[houses.Houses.LON]), house="1",
                inspector_target=inspector_ascmc_rows,
            ))
        if _point_supported(rule_chart, "mc"):
            ascmc_rows.append(_point_row(
                "mc", _text(_txt("MC", "MC")),
                _calculated_point_values(*mc[:4]), float(mc[houses.Houses.LON]), house="10",
                inspector_target=inspector_ascmc_rows,
            ))
    except Exception:
        pass

    # Section 2: enabled chart bodies, Vertex and Lot of Fortune.
    planet_rows: list[Row] = []
    moon_void = directed is None and _speculum_moon_void(chrt, options)
    inspector_planet_rows: list[Row] = []
    for pid in _body_ids(chrt, options, canonical=canonical):
        body = chrt.get_planet_body(pid) if hasattr(chrt, "get_planet_body") else None
        if body is None:
            continue
        house = ""
        try:
            house = str(chrt.houses.getHousePos(body.data[planets.Planet.LONG], 0.0) + 1)
        except Exception:
            pass
        try:
            values = _speculum_family_values(body.speculums, speculum)
        except Exception:
            values = _fallback_values(
                body.data[planets.Planet.LONG],
                body.data[planets.Planet.LAT],
                body.dataEqu[planets.Planet.RAEQU],
                body.dataEqu[planets.Planet.DECLEQU],
            )
        out_of_bounds = planetary_state.classify_chart_body(chrt, pid).active
        identity = _planet_cell(pid, chrt, options)
        if pid == astrology.SE_MOON and moon_void:
            # Name suffix in the Speculum, present only while the Moon is void.
            identity["voidOfCourse"] = True
        planet_rows.append(_point_row(
            f"planet:{pid}",
            identity,
            values,
            float(body.data[planets.Planet.LONG]),
            speed=_position_speed_cell(pid, body.data[planets.Planet.SPLON], options, chrt),
            house=house,
            meta={"declinationOutOfBounds": True} if out_of_bounds else None,
            inspector_target=inspector_planet_rows,
        ))

    # Vertex, prenatal Syzygy and the prenatal eclipse are always sent; their
    # chart layers hide them client-side (``meta.layerId``), so a layer
    # toggle never needs this table again.
    if _point_supported(rule_chart, "vertex"):
        try:
            vertex_lon = float(chrt.houses.ascmc[houses.Houses.VERTEX])
            vertex_values = _calculated_point_values(vertex_lon, 0.0, 0.0, 0.0)
            vertex_house = str(chrt.houses.getHousePos(vertex_lon, 0.0) + 1)
            planet_rows.append(_point_row(
                "vertex",
                _planet_cell(common.CHART_OBJECT_VERTEX, chrt, options),
                vertex_values,
                vertex_lon,
                house=vertex_house,
                meta={"layerId": "point:vertex"},
                inspector_target=inspector_planet_rows,
            ))
        except Exception:
            pass

    if _point_supported(rule_chart, "fortune") and (
        canonical or not getattr(options, "intables", False) or getattr(options, "showlof", True)
    ):
        try:
            fortune_obj = chrt.fortune
            fort = fortune_obj.fortune
            fort_values = _speculum_family_values(
                (fortune_obj.speculum.speculum, fortune_obj.speculum2.speculum), speculum,
            )
            fort_house = str(chrt.houses.getHousePos(fort[0], 0.0) + 1)
            fortune_cell = _glyph(
                common.common.fortune,
                export_text=_txt("LoF", "Lot of Fortune"),
                export_symbol_text=common.FORTUNE_TEXT_EXPORT_MARK,
            )
            fortune_color = _rgb_hex(getattr(options, "clrperegrin", None))
            _set_semantic_color(fortune_cell, fortune_color, _fortune_color_role(chrt, options, fortune_color))
            planet_rows.append(_point_row(
                "fortune", fortune_cell, fort_values, float(fort[0]), house=fort_house,
                inspector_target=inspector_planet_rows,
            ))
        except Exception:
            pass

    for key, label, lon in _prenatal_point_rows(chrt, options):
        try:
            planet_rows.append(_point_row(
                key, _text(label), _calculated_point_values(lon, 0.0, 0.0, 0.0), lon,
                house=str(chrt.houses.getHousePos(lon, 0.0) + 1),
                meta={"layerId": f"point:{key}"},
                inspector_target=inspector_planet_rows,
            ))
        except Exception:
            pass

    # Section 3: quadrant cusps, with the same complete selected field set.
    house_rows: list[Row] = []
    if _point_supported(rule_chart, "cusp") and (
        not getattr(options, "intables", False) or _houses_shown(options)
    ):
        hidx = (1, 2, 3, 10, 11, 12)
        for h in hidx:
            try:
                lon = chrt.houses.cusps[h]
                cusp2 = chrt.houses.cusps2[h - 1]
                ra_val, decl_val = cusp2[0], cusp2[1]
                label = common.common.Housenames2[h - 1]
            except Exception:
                continue
            values = _calculated_point_values(float(lon), 0.0, float(ra_val), float(decl_val))
            house_rows.append(_point_row(
                f"house:{h}", _text(label), values, float(lon), house=str(h),
            ))

    # Section 4: extra significators (selected Lots, asteroids, the user point).
    extra_rows: list[Row] = []
    inspector_extra_rows: list[Row] = []
    for row_id, identity, point in extra_points or ():
        try:
            values = _speculum_family_values(point.speculums, speculum)
            lon = float(values[0])
            house = str(chrt.houses.getHousePos(lon, 0.0) + 1)
        except Exception:
            continue
        extra_rows.append(_point_row(
            row_id, identity, values, lon, house=house, inspector_target=inspector_extra_rows,
        ))

    # An untimed chart has no angle section at all (never an empty box).
    angles_section = _point_supported(rule_chart, "asc") or _point_supported(rule_chart, "mc")
    sections = [{"id": "ascmc", "columns": cols, "rows": ascmc_rows}] if angles_section else []
    sections.append({"id": "planets", "columns": cols, "rows": planet_rows})
    if house_rows:
        sections.append({"id": "houses", "columns": cols, "rows": house_rows})
    if extra_rows:
        sections.append({"id": "extra", "columns": cols, "rows": extra_rows})
    # Section 5: the chart's outer-ring points (asteroids, Lots, midpoints,
    # antiscia ...), the ones the wheel shows, so every moving point on
    # screen has its row. Not in a directed table, whose
    # significators are its own universe.
    ring_rows: list[Row] = []
    ring_title = ""
    if directed is None:
        try:
            ring_title, ring_points = _outer_ring_points(chrt, options)
        except Exception:
            ring_points = []
        for row_id, identity, lon, lat, speed in ring_points:
            try:
                house = str(chrt.houses.getHousePos(lon, 0.0) + 1) if house_positions else ""
            except Exception:
                house = ""
            ring_rows.append(_point_row(
                row_id, identity, _calculated_point_values(lon, lat, 0.0, 0.0), lon,
                speed=speed, house=house,
            ))
    if ring_rows:
        sections.append({"id": "ring", "title": ring_title, "columns": cols, "rows": ring_rows})
    flat_rows = ascmc_rows + planet_rows + house_rows + extra_rows + ring_rows
    title = _txt("Positions", "Speculum").split("\t", 1)[0].replace("&", "")
    payload = _base_payload(
        "positions", chrt, options, cols, flat_rows or _empty(),
        title=title,
        source="webapp/daemon/speculum_schema.py; planets.py; houses.py; customerpd.py",
    )
    # After the export contract: copy, TXT and PDF keep the ASCII text.
    _figure_align_speculum(cols, flat_rows)
    payload["sections"] = sections
    payload["speculumInspector"] = {
        "columns": inspector_cols,
        "sections": [
            *([{"id": "ascmc", "columns": inspector_cols, "rows": inspector_ascmc_rows}]
              if angles_section else []),
            {"id": "planets", "columns": inspector_cols, "rows": inspector_planet_rows},
            *([{"id": "extra", "columns": inspector_cols, "rows": inspector_extra_rows}]
              if inspector_extra_rows else []),
        ],
    }
    speed_mode = normalize_speed_display_mode(getattr(options, "speculum_speed_mode", SPEED_DISPLAY_DAILY))
    payload["speculum"] = {
        "houseSystem": house_system,
        "family": "regiomontan" if regio else "placidian",
        # Every choice of this family, for the table's right-click menu, so a
        # value can be shown or hidden without opening Settings.
        "choices": {
            "columns": [
                {
                    "idx": int(field["idx"]),
                    "label": _speculum_menu_label(field),
                    "on": field["idx"] < len(selected) and bool(selected[field["idx"]]),
                }
                for field in field_defs
            ],
            "dodecatemorion": show_dodec,
            "inTime": bool(getattr(options, "intime", False)),
            "speedMode": speed_mode,
            "speedModes": [
                {"value": mode["value"], "label": _txt(mode["labelKey"], mode["label"])}
                for mode in SPEED_DISPLAY_CATALOG
            ],
        },
    }
    payload["speculum"]["bodyReserve"] = _speculum_body_reserve()
    cursor_text, cursor_reserve = _speculum_cursor_text(chrt, options)
    if cursor_text:
        payload["speculum"]["cursorText"] = cursor_text
        payload["speculum"]["cursorReserve"] = cursor_reserve
    if speed_mode == SPEED_DISPLAY_WORDS:
        # The speed column holds the width of its widest word, so a body
        # moving from one word to another never moves the other columns.
        payload["speculum"]["speedWords"] = motion_word_texts(_txt)
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sections": True,
        "sorting": False,
        # Generic table chrome normally compacts DMS values to minutes. The
        # Speculum is a precision surface and explicitly retains arcseconds in
        # the live table, Inspector projection, copy/TXT, and PDF channels.
        "anglePrecision": "seconds",
    }
    return payload


def _pd_extra_significators(chrt, options) -> list[tuple[str, Cell, Any]]:
    """Significators the Primary Directions settings add beyond the chart's
    own points: the selected Lots and asteroids and the user significator,
    from the PD engine's own significator iterator. Chiron, Apogee and Vertex
    already have Speculum rows."""
    try:
        points = list(chrt.iter_pd_significator_points())
    except Exception:
        return []
    main_bodies = set(_body_ids(chrt, options, canonical=True))
    extra: list[tuple[str, Cell, Any]] = []
    for key, point in points:
        key = str(key)
        if key.startswith("asteroid:"):
            try:
                if asteroids.asteroid_body_id(int(key.split(":", 1)[1])) in main_bodies:
                    continue
            except ValueError:
                continue
        elif not (key.startswith("part:") or key in ("arabic_part_sig", "user_sig")):
            continue
        elif key != "user_sig" and not _point_supported(chrt, "lot"):
            continue
        try:
            label = str(chrt.get_pd_dynamic_point_label(key, False) or "")
        except Exception:
            label = ""
        if label:
            extra.append((f"extra:{key}", _text(label), point))
    return extra


def _pd_positions(chrt, options, *, binding: dict[str, Any] | None = None,
                  table_id: str = "pd_positions") -> dict[str, Any]:
    """Morinus' PDs-in-Chart Positions: the radix Speculum, significators directed.

    ``chrt`` is the radix and ``binding["signedArc"]`` the PD chart's current
    arc (Direct positive). Each significator keeps its natal mundane place, so
    every mundane column, latitude, declination and house stay natal. Primary
    motion changes two values: Longitude is the directed-significator degree
    the PDs-in-Chart wheel draws (``pd_in_chart.directed_significator_point``,
    one function for both), and RA is the natal RA plus the arc (the
    equal-declination point now in its place). The coordinate family, the
    houses (cusp rows, House column) and the natal positions are the PD list's
    (``pd_in_chart.pd_radix``), as Morinus did.
    """
    from engine import pd_in_chart

    signed_arc = float((binding or {}).get("signedArc", 0.0))
    system = int(getattr(options, "primarydir", primdirs.PrimDirs.PLACIDIANSEMIARC))

    def directed(values: tuple[Any, ...]) -> tuple[Any, ...]:
        lon, lat, ra = values[0], values[1], values[2]
        moved = None if lon is None else pd_in_chart.directed_significator_point(
            chrt, float(lon), float(lat or 0.0), signed_arc, options,
        )
        moved_ra = None if ra is None else util.normalize(float(ra) + signed_arc)
        return (moved, lat, moved_ra, *values[3:])

    regio = system in (primdirs.PrimDirs.REGIOMONTAN, primdirs.PrimDirs.CAMPANIAN)
    payload = _positions(
        pd_in_chart.pd_radix(chrt, options), options, directed=directed,
        speculum_index=SPECULUM_REGIOMONTAN if regio else SPECULUM_PLACIDIAN,
        extra_points=_pd_extra_significators(chrt, options),
        rule_chart=chrt,
    )
    payload.update(
        tableId=table_id,
        title=f"{_txt('PDsInChart', 'PDs in Chart')} · {_txt('Positions', 'Speculum')}",
        titleKey=f"table.{table_id}",
    )
    payload["pdPositions"] = {
        "signedArc": signed_arc, "system": system,
        "significatorLatitude": pd_in_chart.significator_ray_latitude(options, 1.0) != 0.0,
    }
    # Header metadata, the same technique · key labels the PD list header shows.
    from webapp.daemon.directions_service import _key_label, _system_label
    payload["pdPositions"].update(systemLabel=_system_label(options), keyLabel=_key_label(options))
    moment = (binding or {}).get("momentDatetime")
    if moment:
        payload["pdPositions"]["momentDatetime"] = str(moment)
    # The rows belong to the PD moment, not to the radix's birth time.
    speculum = payload.get("speculum") or {}
    speculum.pop("cursorText", None)
    speculum.pop("cursorReserve", None)
    try:
        when = datetime.datetime.fromisoformat(str(moment)) if moment else None
    except ValueError:
        when = None
    if when is not None:
        cursor_text, cursor_reserve = _speculum_cursor_text(
            chrt, options, (when.year, when.month, when.day, when.hour, when.minute, when.second),
        )
        if cursor_text:
            speculum["cursorText"] = cursor_text
            speculum["cursorReserve"] = cursor_reserve
    return payload


def _aspects(chrt, options, *, planet_matrix_only: bool = False, aspect_filter=None,
             planet_body_ids: list[int] | None = None) -> dict[str, Any]:
    # Structured port of the wx AspectsWnd matrix (aspectswnd.py:194-469):
    # the payload carries the layout semantics — Asc/MC × planets section,
    # planet × planet upper triangle with diagonal glyph headers, and the
    # optional houses × planets section — instead of a flattened pair list.
    source = "morin.py:16752-16766; aspectswnd.py:75-119,194-469,709-741,852-871"
    arsigndiff = (0, -1, -1, 2, -1, 3, 4, -1, -1, -1, 6)  # aspectswnd.py:73
    hidx = (1, 2, 3, 10, 11, 12)  # aspectswnd.py:74

    # AspectsWnd._get_table_body_ids (aspectswnd.py:111-119): visible aspect
    # bodies incl. Chiron, plus the Vertex pseudo-body behind its option pair.
    body_ids = _body_ids(chrt, options, aspects=True) if planet_body_ids is None else planet_body_ids
    if (
        getattr(options, "showvertex", False)
        and getattr(options, "showaspectstovertex", False)
        and _point_supported(chrt, "vertex")
    ):
        body_ids = [*body_ids, common.CHART_OBJECT_VERTEX]

    def planet_lon(pid: int) -> float | None:
        # AspectsWnd._planet_lon (aspectswnd.py:122-128)
        if pid == common.CHART_OBJECT_VERTEX:
            return chrt.houses.ascmc[houses.Houses.VERTEX]
        body = chrt.get_planet_body(pid)
        if body is None:
            return None
        return body.data[planets.Planet.LONG]

    def point_aspect(pid: int, lon: float) -> Any:
        # AspectsWnd._get_point_aspect (aspectswnd.py:131-144)
        body = chrt.get_planet_body(pid)
        if body is None:
            return chart.Asp()
        idx = chrt.get_planet_orb_index(pid)
        return chrt._build_dynamic_aspect(
            body.data[planets.Planet.LONG],
            lon,
            body.data[planets.Planet.SPLON],
            0.0,
            list(orb_policy.contributions(options)[idx]),
            node_only_conjunction=pid in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE),
        )

    def planetary_aspect(a: int, b: int) -> Any:
        # AspectsWnd._get_planetary_matrix_aspect (aspectswnd.py:147-154)
        if a == common.CHART_OBJECT_VERTEX and b == common.CHART_OBJECT_VERTEX:
            return chart.Asp()
        if a == common.CHART_OBJECT_VERTEX:
            return point_aspect(b, planet_lon(a))
        if b == common.CHART_OBJECT_VERTEX:
            return point_aspect(a, planet_lon(b))
        return chrt.get_planetary_aspect(a, b)

    def ascmc_aspect(angle_idx: int, pid: int) -> Any:
        # AspectsWnd._get_ascmc_matrix_aspect (aspectswnd.py:157-166)
        if pid != common.CHART_OBJECT_VERTEX:
            return chrt.get_ascmc_aspect(angle_idx, pid)
        return chrt._build_dynamic_aspect(
            chrt.houses.ascmc[angle_idx],
            chrt.houses.ascmc[houses.Houses.VERTEX],
            0.0,
            0.0,
            list(options.orbisAscMC),
        )

    def house_aspect(house_idx: int, pid: int) -> Any:
        # AspectsWnd._get_house_matrix_aspect (aspectswnd.py:169-187)
        if pid != common.CHART_OBJECT_VERTEX:
            return chrt.get_house_aspect(house_idx, pid)
        orb_by_aspect = []
        for a in range(chart.Chart.ASPECT_NUM):
            orb = options.orbisH[a]
            if house_idx in (0, 3) and chrt.houses.hsys in ('P', 'K', 'O', 'R', 'C', 'E', 'T', 'B'):
                orb = options.orbisAscMC[a]
            orb_by_aspect.append(orb)
        vertex_lon = chrt.houses.ascmc[houses.Houses.VERTEX]
        return chrt._build_dynamic_aspect(vertex_lon, chrt.houses.cusps[hidx[house_idx]], 0.0, 0.0, orb_by_aspect)

    def show_asp(typ: int, lon1: float | None, lon2: float | None, p: int = -1, p2: int = -1) -> bool:
        # AspectsWnd.isShowAsp (aspectswnd.py:709-741)
        if typ == chart.Chart.NONE or (getattr(options, "intables", False) and not options.aspect[typ]):
            return False
        val = True
        if getattr(options, "intables", False):
            if getattr(options, "traditionalaspects", False):
                if typ not in (chart.Chart.CONJUNCTIO, chart.Chart.SEXTIL, chart.Chart.QUADRAT, chart.Chart.TRIGON, chart.Chart.OPPOSITIO):
                    val = False
                elif lon1 is None or lon2 is None:
                    val = False
                else:
                    lona1, lona2 = lon1, lon2
                    signdiff = math.fabs(int(lona1 / chart.Chart.SIGN_DEG) - int(lona2 / chart.Chart.SIGN_DEG))
                    if signdiff > chart.Chart.SIGN_NUM / 2:
                        signdiff = chart.Chart.SIGN_NUM - signdiff
                    if arsigndiff[typ] != signdiff:
                        val = False
            nodes = (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE)
            if not getattr(options, "aspectstonodes", True) and (p in nodes or p2 in nodes):
                val = False
        return val

    def is_exact(exact: bool, lon1: float | None, lon2: float | None) -> bool:
        # AspectsWnd.isExact (aspectswnd.py:852-871): traditional-aspects mode
        # marks same in-sign degree as exact, otherwise the engine flag rules.
        if getattr(options, "intables", False) and getattr(options, "traditionalaspects", False):
            if lon1 is None or lon2 is None:
                return False
            lona1, lona2 = lon1, lon2
            return int(lona1 % chart.Chart.SIGN_DEG) == int(lona2 % chart.Chart.SIGN_DEG)
        return bool(exact)

    def orb_text(asp: Any, shown: bool) -> str:
        # wx truncates the separation to one decimal without rounding
        # (aspectswnd.py:299-303): shown cells print asp.aspdif (orb), hidden
        # cells print asp.dif (raw angular separation).
        txt = str(asp.aspdif if shown else asp.dif)
        whole, dot, frac = txt.partition('.')
        return whole + dot + (frac[0] if frac else "")

    def shown_aspect(asp: Any, lon1: float | None, lon2: float | None, p: int = -1, p2: int = -1) -> Any:
        # Select after the display gates: a hidden nearer aspect must not
        # displace an enabled one that is also within orb.
        return asp.nearest(lambda typ: show_asp(typ, lon1, lon2, p, p2)
                           and (aspect_filter is None or aspect_filter(typ)))

    def mirrored_node_pairs() -> set[frozenset[int]]:
        # A body's mirrored aspects to both lunar nodes show in one cell
        # (node_mirror); the other cell reads like an aspect-free one.
        def contacts():
            for ii, a in enumerate(body_ids):
                for b in body_ids[ii + 1:]:
                    if (a in node_mirror.NODES) == (b in node_mirror.NODES):
                        continue
                    try:
                        selected = shown_aspect(planetary_aspect(a, b), planet_lon(a), planet_lon(b), a, b)
                    except Exception:
                        continue
                    if selected is None:
                        continue
                    node, other = (a, b) if a in node_mirror.NODES else (b, a)
                    yield frozenset((a, b)), other, node, selected.typ

        return node_mirror.redundant_keys(contacts())

    # The dashboard grid already drops the South Node row (dashboard-canvas.ts),
    # so it keeps every North Node cell.
    suppressed_pairs = set() if planet_matrix_only else mirrored_node_pairs()

    def matrix_cell(asp: Any, lon1: float | None, lon2: float | None, p: int = -1, p2: int = -1) -> dict[str, Any]:
        suppressed = frozenset((p, p2)) in suppressed_pairs
        selected = None if suppressed else shown_aspect(asp, lon1, lon2, p, p2)
        shown = selected is not None
        if shown:
            asp = selected
        cell: dict[str, Any] = {
            "orb": orb_text(asp, shown),
            "orbDegrees": float(asp.aspdif if shown else asp.dif),
        }
        if shown:
            glyph, glyph_role = common.common.aspect_glyph(asp.typ)
            cell["aspectType"] = int(asp.typ)
            cell["glyph"] = glyph
            cell["glyphFont"] = glyph_role
            color = _rgb_hex(options.clraspect[asp.typ])
            _set_semantic_color(
                cell,
                color,
                aspect_color_role(options, asp.typ, resolved_color=color),
            )
            if asp.appl:
                cell["applying"] = True  # corner triangle, aspectswnd.py:280-281
            if is_exact(asp.exact, lon1, lon2):
                cell["exact"] = True  # inset border rectangle, aspectswnd.py:277-278
        # Parallel/contraparallel marks ('X'/'Y' Morinus glyphs) render even
        # when no zodiacal aspect is shown (aspectswnd.py:289-297).
        if asp.parallel == chart.Chart.PARALLEL:
            cell["parallel"] = "parallel"
        elif asp.parallel == chart.Chart.CONTRAPARALLEL:
            cell["parallel"] = "contraparallel"
        return cell

    planet_axis = []
    for pid in body_ids:
        entry: dict[str, Any] = {
            "id": f"planet:{pid}",
            "planet": int(pid),
            "glyph": _planet_glyph(pid),
            "label": common.common.get_planet_name(pid),
        }
        color = _planet_color(pid, chrt, options)
        _set_semantic_color(entry, color, _planet_color_role(pid, chrt, options, color))
        planet_axis.append(entry)

    cells: dict[str, dict[str, Any]] = {}

    if planet_matrix_only:
        # Chart dashboard grid (chart_dashboard.py): the planet triangle only,
        # with the same cell truth as the full matrix below.
        for ii, a in enumerate(body_ids):
            for b in body_ids[ii + 1:]:
                try:
                    asp = planetary_aspect(a, b)
                except Exception:
                    continue
                cells[f"planet:{a}:planet:{b}"] = matrix_cell(asp, planet_lon(a), planet_lon(b), a, b)
        return {"planets": planet_axis, "cells": cells}

    # Asc/MC × planets section, one column per angle (aspectswnd.py:265-320).
    # Angles are written (Asc, MC), as in lists, never the Morinus angle
    # glyph slots wx used (aspectswnd.py:256-263).
    # An untimed chart omits each unsupported angle from the axis.
    ascmc_axis = [
        entry for entry, family in (
            ({"id": "ascmc:0", "glyph": _txt("Asc", "Asc"), "glyphFont": "text", "label": _txt("Asc", "Asc")}, "asc"),
            ({"id": "ascmc:1", "glyph": _txt("MC", "MC"), "glyphFont": "text", "label": _txt("MC", "MC")}, "mc"),
        )
        if _point_supported(chrt, family)
    ]
    ar_ascmc = (chrt.houses.ascmc[houses.Houses.ASC], chrt.houses.ascmc[houses.Houses.MC])
    for position, entry in enumerate(ascmc_axis):
        # Cells are keyed by axis position (aspect-matrix-view.tsx).
        angle_idx = int(entry["id"].split(":", 1)[1])
        for pid in body_ids:
            try:
                asp = ascmc_aspect(angle_idx, pid)
            except Exception:
                continue
            cells[f"ascmc:{position}:planet:{pid}"] = matrix_cell(asp, ar_ascmc[angle_idx], planet_lon(pid), pid)

    # Planets × planets upper triangle, jj > ii (aspectswnd.py:333-391), with
    # the diagonal planet glyphs as column headers (aspectswnd.py:322-331).
    flat_rows: list[Row] = []
    for ii, a in enumerate(body_ids):
        for jj, b in enumerate(body_ids):
            if jj <= ii:
                continue
            try:
                asp = planetary_aspect(a, b)
            except Exception:
                continue
            lon1, lon2 = planet_lon(a), planet_lon(b)
            cells[f"planet:{a}:planet:{b}"] = matrix_cell(asp, lon1, lon2, a, b)
            asp = shown_aspect(asp, lon1, lon2, a, b)
            if asp is not None and frozenset((a, b)) not in suppressed_pairs:
                glyph, _glyph_role = common.common.aspect_glyph(asp.typ)
                aspect_cell = _glyph(glyph)
                color = _rgb_hex(options.clraspect[asp.typ])
                _set_semantic_color(
                    aspect_cell,
                    color,
                    aspect_color_role(options, asp.typ, resolved_color=color),
                )
                flat_rows.append(_row(f"{a}:{b}", [
                    _planet_cell(a, chrt, options),
                    _planet_cell(b, chrt, options),
                    aspect_cell,
                    _text(_dms(getattr(asp, "aspdif", 0.0), signed=False), align="right"),
                    _text("A" if getattr(asp, "appl", False) else "S", align="center"),
                ]))

    # Optional houses × planets section: gated exactly like wx
    # (aspectswnd.py:394) and labeled from Housenames2 (aspectswnd.py:398-399).
    house_axis: list[dict[str, Any]] = []
    if _point_supported(chrt, "cusp") and (
        not getattr(options, "intables", False) or _houses_shown(options)
    ):
        for col, cusp_idx in enumerate(hidx):
            house_axis.append({"id": f"house:{col}", "label": str(common.common.Housenames2[cusp_idx - 1])})
        house_count = len(getattr(chrt, "aspmatrixH", []) or hidx)
        for col in range(min(house_count, len(hidx))):
            for pid in body_ids:
                try:
                    asp = house_aspect(col, pid)
                except Exception:
                    continue
                cells[f"house:{col}:planet:{pid}"] = matrix_cell(asp, chrt.houses.cusps[hidx[col]], planet_lon(pid), pid)

    # Flat pair-list columns/rows stay populated for TSV/copy/JSON consumers.
    cols = [_column("a", "A", align="center", kind="glyph"), _column("b", "B", align="center", kind="glyph"), _column("aspect", _txt("Aspect", "Aspect"), align="center", kind="glyph"), _column("orb", _txt("Orb", "Orb"), align="right"), _column("phase", _txt("Phase", "Phase"), align="center")]
    payload = _base_payload("aspects", chrt, options, cols, flat_rows or _empty(_txt("NoAspects", "No aspects")), title="Aspects", source=source)
    payload["matrix"] = {
        "planets": planet_axis,
        "ascmc": ascmc_axis,
        "houses": house_axis,
        "cells": cells,
    }
    payload["capabilities"] = {**payload.get("capabilities", {}), "matrix": True, "sorting": False}
    return payload


def _rise_set(chrt, options) -> dict[str, Any]:
    cols = [_column("body", _txt("Bodies", "Body"), align="center", kind="glyph"), _column("rise", _txt("Rise", "Rise"), align="right"), _column("mc", _txt("MC", "MC"), align="right"), _column("set", _txt("Set", "Set"), align="right"), _column("ic", _txt("IC", "IC"), align="right")]
    rows = []
    for idx, times in enumerate(getattr(getattr(chrt, "riseset", None), "times", []) or []):
        glyph = _planet_glyph(idx) if idx < astrology.SE_MEAN_NODE + 1 else str(idx + 1)
        rows.append(_row(f"body:{idx}", [_planet_cell(idx, chrt, options) if idx < astrology.SE_MEAN_NODE + 1 else _glyph(glyph), *[_text(_time_from_day_fraction(v)) for v in list(times)[:4]]]))
    return _base_payload("rise_set", chrt, options, cols, rows or _empty(), title="Rise/Set", source="morin.py:16768-16769; risesetwnd.py:15-255")


def _planetary_hours(chrt, options) -> dict[str, Any]:
    cols = [_column("idx", "#", align="right"), _column("ruler", _txt("Planet", "Planet"), align="center", kind="glyph"), _column("start", _txt("Start", "Start"), align="right"), _column("end", _txt("End", "End"), align="right")]
    ph = getattr(getattr(chrt, "time", None), "ph", None)
    rows = []
    if ph is not None:
        start = float(getattr(ph, "risetime", getattr(chrt.time, "jd", 0.0)))
        hrlen = float(getattr(ph, "hrlen", 1.0 / 24.0))
        weekday = int(getattr(ph, "weekday", 0))
        rulers = getattr(ph, "PHs", ())
        seq = rulers[weekday] if 0 <= weekday < len(rulers) else []
        for idx, ruler in enumerate(list(seq)[:24]):
            s = start + (idx * hrlen)
            e = s + hrlen
            rows.append(_row(
                f"hour:{idx+1}",
                [
                    _text(idx + 1),
                    _planet_cell(int(ruler), chrt, options),
                    _text(_time_from_local_julian_day(s)),
                    _text(_time_from_local_julian_day(e)),
                ],
            ))
    notes = []
    try:
        notes.append("%s: %02d:%02d:%02d" % (_txt("TimeofBirth", "Time of Birth"), chrt.time.hour, chrt.time.minute, chrt.time.second))
    except Exception:
        pass
    return _base_payload("planetary_hours", chrt, options, cols, rows or _empty(), title=_txt("PlanetaryHours", "Planetary Hours"), source="morin.py:16770-16771; hourswnd.py:15-332", notes=notes)


def _lot_term_runs(term: str, chrt, options) -> list[dict[str, Any]]:
    # One formula term: planets as glyphs, a degree as text and sign glyph,
    # angles and other points as text, a ruler with a trailing "!".
    kind, _, rest = term.partition(":")
    if kind == "ruler":
        return _lot_term_runs(rest, chrt, options) + [{"text": "!", "glyph": False}]
    if kind == "degree":
        degree = int(float(rest)) % 360
        return [{"text": "%d°" % (degree % 30), "glyph": False}, _sign_run(options, degree // 30)]
    if kind == "lot":
        return [{"text": rest, "glyph": False}]
    body = chart_points.body_id(term, options)
    if body is not None:
        return [_planet_run(body, chrt, options)]
    return [{"text": chart_points.label(term, options) or term, "glyph": False}]


def _lot_formula_cell(lot, sky, chrt, options) -> Cell:
    # A + B - C with the terms this chart's sect and sex select.
    terms, _choices = lots.active_formula(lot, sky.day, sky.male)
    runs = _lot_term_runs(terms[0], chrt, options)
    runs += [{"text": " + ", "glyph": False}] + _lot_term_runs(terms[1], chrt, options)
    runs += [{"text": " - ", "glyph": False}] + _lot_term_runs(terms[2], chrt, options)
    return {"runs": runs}


def _arabic_decl_cell(lon: float, chrt) -> Cell:
    # Declination from longitude with lat=0 (arabicpartswnd._decl_from_longitude
    # _zero_lat:438-449): delta = asin(sin(eps)*sin(lambda)) using true
    # obliquity (chart.obl[0]).
    try:
        obl = chrt.obl[0] if isinstance(chrt.obl, (list, tuple)) else chrt.obl
        tropical_lon = util.to_tropical_lon(
            float(lon), float(getattr(chrt, "ayanamsha_offset", 0.0) or 0.0)
        )
        lam = math.radians(util.normalize(tropical_lon))
        eps = math.radians(float(obl))
        dec = math.degrees(math.asin(math.sin(eps) * math.sin(lam)))
        return _text(_dms(dec, signed=True))
    except Exception:
        return _text("")


def _lot_row_cells(lon: float, chrt, options) -> list[Cell]:
    return [
        _lon_cell(lon, chrt, options),
        _object_house_cell(chrt, lon),
        _dodecatemorion_lon_cell(lon, chrt, options),
        _arabic_decl_cell(lon, chrt),
        _almuten_degwinner_cell(almutens.degree_almuten(chrt, lon), chrt, options),
    ]


def _arabic_parts(chrt, options) -> dict[str, Any]:
    # Lots table: #, Name, Formula (glyph runs), Longitude, House,
    # Dodecatemorion, Declination, Almuten, Diurnal, M/F. Fortune is row 1;
    # every other lot keeps its settings position (+2).
    cols = [
        _column("idx", "#", align="right"),
        _column("name", _txt("Name", "Name")),
        _column("formula", _txt("Formula", "Formula"), kind="glyph"),
        _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"),
        _column("house", _txt("House", "House"), align="right"),
        _column("dodec", _txt("Dodecatemorion", "Dodecatemorion"), align="right", kind="glyph"),
        _column("decl", _txt("Declination", "Declination"), align="right"),
        _column("almuten", _txt("Almuten", "Almuten"), kind="glyph"),
        _column("diurnal", _txt("Diurnal", "Diurnal"), align="center"),
        _column("mf", _txt("MF", "M/F"), align="center"),
    ]
    rows: list[Row] = []
    sky = lots.ChartSky(chrt)
    fortune_lon = chart_points.longitude(chrt, "point:lof")
    if fortune_lon is not None:
        fortune_lot = lots.fortune_lot(getattr(options, "lotoffortune", lots.FORTUNE_MOON_SUN))
        rows.append(_row("fortune", [
            _text("1"),
            _paint_fortune_run(_runs((common.common.fortune, True), (" " + _txt("LotOfFortune", "Lot of Fortune"), False)), chrt, options),
            _lot_formula_cell(fortune_lot, sky, chrt, options),
            *_lot_row_cells(fortune_lon, chrt, options),
            _text(""),
            _text(""),
        ]))
    defs = lots.catalog(options)
    for idx, lot in enumerate(getattr(chrt, "lots", None) or ()):
        defn = defs[lot.index]
        rows.append(_row(f"part:{idx}", [
            _text(lot.index + 2),
            _text(lot.name),
            _lot_formula_cell(defn, sky, chrt, options),
            *_lot_row_cells(lot.lon, chrt, options),
            _text(_txt("Diurnal", "Diurnal") if defn.reverse_at_night or defn.night else ""),
            _text(_txt("MF", "M/F") if defn.reverse_for_female or defn.female else ""),
        ]))
    return _base_payload("arabic_parts", chrt, options, cols, rows or _empty(_txt("NoPartsConfigured", "No parts configured")), title=_txt("ArabicParts", "Arabic Parts"), source="lots.py")


def _misc(chrt, options) -> dict[str, Any]:
    # Two independent sections (miscwnd.py:106-194):
    #   1) 5-row label/value pairs: SidTime, OblEcl, JulianDay, Vertex(lon+sign),
    #      EquAsc(lon+sign).
    #   2) Syzygy 3-col block: header (Syzygy/Date/Longitude) + one data row
    #      (New/Full Moon, datetime, lon+sign).
    pair_cols = [_column("field", _txt("Field", "Field")), _column("value", _txt("Value", "Value"), align="right", kind="glyph")]
    pair_rows: list[Row] = []
    # An untimed chart omits the rows its cast moment would invent: sidereal
    # time (the RAMC), Vertex and the East Point (Equatorial Ascendant).
    if _point_supported(chrt, "mc"):
        try:
            armc = chrt.houses.ascmc[houses.Houses.ARMC]
            d, m, s = util.decToDeg(armc / 15.0)
            pair_rows.append(_row("sidtime", [_text(_txt("SidTime", "Sidereal time")),
                                              _text("%d:%02d:%02d" % (d, m, s))]))
        except Exception:
            pass
    try:
        obl = chrt.obl[0] if isinstance(chrt.obl, (list, tuple)) else chrt.obl
        pair_rows.append(_row("obl", [_text(_txt("OblEcl", "Obliquity")),
                                      _text(_dms(obl))]))
    except Exception:
        pass
    try:
        pair_rows.append(_row("jd", [_text(_txt("JulianDay", "Julian day")),
                                     _text(str(chrt.time.jd))]))
    except Exception:
        pass
    if _point_supported(chrt, "vertex"):
        try:
            pair_rows.append(_row("vertex", [_text(_txt("Vertex", "Vertex")),
                                             _lon_cell(chrt.houses.ascmc[houses.Houses.VERTEX], chrt, options)]))
        except Exception:
            pass
    if _point_supported(chrt, "eastpoint"):
        try:
            pair_rows.append(_row("equasc", [_text(_txt("EquAsc", "Equatorial Asc")),
                                             _lon_cell(chrt.houses.ascmc[houses.Houses.EQUASC], chrt, options)]))
        except Exception:
            pass

    syz_cols = [
        _column("syzygy", _txt("Syzygy", "Syzygy")),
        _column("date", _txt("Date2", "Date")),
        _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"),
    ]
    syz_rows: list[Row] = []
    syzygy = getattr(chrt, "syzygy", None)
    if not getattr(getattr(chrt, "time", None), "bc", False) and syzygy is not None:
        try:
            kind = _txt("NewMoon", "New Moon") if syzygy.newmoon else _txt("FullMoon", "Full Moon")
            t = syzygy.time
            hh, mm, ss = util.decToDeg(t.time)
            date_text = dateformat.date_time_text(
                (t.year, t.month, t.day, hh, mm, ss),
                options,
                show_seconds=True,
            )
            syz_rows.append(_row("syz", [_text(kind), _text(date_text), _lon_cell(syzygy.lon, chrt, options)]))
        except Exception:
            pass

    sections = [{"id": "pairs", "columns": pair_cols, "rows": pair_rows}]
    if syz_rows:
        sections.append({"id": "syzygy", "columns": syz_cols, "rows": syz_rows})
    # Flat fallback: pair rows are the canonical 2-col grid; syzygy lives in the
    # section payload (its 3-col shape would not align in a flat 2-col grid).
    payload = _base_payload("misc", chrt, options, pair_cols, pair_rows or _empty(),
                            title=_txt("Miscellaneous", "Miscellaneous"), source="morin.py:16862-16863; miscwnd.py:13-229")
    payload["sections"] = sections
    payload["capabilities"] = {**payload.get("capabilities", {}), "sections": True, "sorting": False}
    return payload


def _midpoints(chrt, options) -> dict[str, Any]:
    # Faithful port of the wx multi-panel layout (midpointswnd.py:44-87
    # geometry, 156-257 draw): one panel per first body (Sun..Pluto), each
    # holding that body's pairs with every later body, progressively one row
    # shorter (artmp/arln partition, midpointswnd.py:188-195). The partition
    # equals grouping mids by p1 in order — midpoints.py:30-74 appends each
    # i-block contiguously with Chiron last — so group rather than re-derive
    # the prefix sums; this also stays aligned when Chiron is absent. An extra
    # point that joins the list after Chiron (Apogee) appends its pairs at
    # the end: each joins its first body's panel, one panel per first body.
    mids = list(getattr(getattr(chrt, "midpoints", None), "mids", []) or [])
    # Panel header: only the wide longitude cell is labeled; the narrow
    # planet-pair cell has no header text (midpointswnd.py:167-186).
    cols = [
        _column("pair", "", align="center", kind="glyph"),
        _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"),
        _column("house", _txt("House", "House"), align="right"),
    ]

    panels: list[tuple[int, list[tuple[int, Any]]]] = []
    panel_of: dict[int, list[tuple[int, Any]]] = {}
    for idx, mid in enumerate(mids):
        if mid.p1 not in panel_of:
            panel_of[mid.p1] = []
            panels.append((mid.p1, panel_of[mid.p1]))
        panel_of[mid.p1].append((idx, mid))

    intables = getattr(options, "intables", False)
    transcendental = list(getattr(options, "transcendental", []) or [])

    def _trans(idx: int) -> bool:
        return bool(transcendental[idx]) if idx < len(transcendental) else True

    shownodes = getattr(options, "shownodes", True)
    # wx drops one trailing panel per hidden outer/node family
    # (midpointswnd.py:170-178).
    num = len(panels)
    if intables:
        if not _trans(chart.Chart.TRANSURANUS):
            num -= 1
        if not _trans(chart.Chart.TRANSNEPTUNE):
            num -= 1
        if not _trans(chart.Chart.TRANSPLUTO):
            num -= 1
        if not shownodes:
            num -= 1

    def _filtered(p2: int) -> bool:
        # Row filter mirrors midpointswnd.py:200 — second body only.
        if not intables:
            return False
        if p2 == astrology.SE_URANUS and not _trans(chart.Chart.TRANSURANUS):
            return True
        if p2 == astrology.SE_NEPTUNE and not _trans(chart.Chart.TRANSNEPTUNE):
            return True
        if p2 == astrology.SE_PLUTO and not _trans(chart.Chart.TRANSPLUTO):
            return True
        if p2 in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not shownodes:
            return True
        return False

    sections: list[dict[str, Any]] = []
    flat_rows: list[Row] = []
    for p1, entries in panels[:max(0, num)]:
        section_rows: list[Row] = []
        for idx, mid in entries:
            if _filtered(mid.p2):
                continue
            # Pair cell: p1 glyph + ' - ' + p2 glyph, each glyph in its own wx
            # color (midpointswnd.py:202-228); longitude with sign glyph
            # (midpointswnd.py:230-245).
            pair_cell: Cell = {
                "runs": [
                    _planet_run(mid.p1, chrt, options),
                    {"text": " - ", "glyph": False},
                    _planet_run(mid.p2, chrt, options),
                ],
            }
            row = _row(f"mid:{idx}", [pair_cell, _lon_cell(mid.m, chrt, options), _object_house_cell(chrt, mid.m)])
            section_rows.append(row)
            flat_rows.append(row)
        # wx draws the panel header box even when every row is filtered.
        # A body can head two panels (its pairs are not contiguous when an
        # extra point joins the list): each section id stays unique.
        section_id = f"panel:{p1}"
        taken = {section["id"] for section in sections}
        if section_id in taken:
            section_id = next(f"panel:{p1}:{n}" for n in range(2, len(sections) + 2) if f"panel:{p1}:{n}" not in taken)
        sections.append({"id": section_id, "columns": cols, "rows": section_rows})

    payload = _base_payload(
        "midpoints", chrt, options, cols, flat_rows or _empty(),
        title=_txt("Midpoints", "Midpoints"),
        source="morin.py:16864-16865; midpointswnd.py:44-87,156-257",
    )
    # Channel 4 (sections): flat columns/rows stay populated as the
    # concatenation of sections for TSV/copy/export.
    payload["sections"] = sections
    payload["capabilities"] = {**payload.get("capabilities", {}), "sections": True, "sorting": False}
    return payload


def _speeds(chrt, options) -> dict[str, Any]:
    cols = [_column("body", _txt("Bodies", "Body"), align="center", kind="glyph"), _column("lon", _txt("InLong", "In long."), align="right"), _column("lat", _txt("InLat", "In lat."), align="right"), _column("dist", _txt("InAU", "In AU"), align="right")]
    rows = []
    for pid in _body_ids(chrt, options):
        body = chrt.get_planet_body(pid) if hasattr(chrt, "get_planet_body") else None
        if body is None:
            continue
        # A speeds table shows the motion itself: longitude and latitude in
        # degrees per day (retrograde negative), never the Speculum's word or
        # percent speed mode; distance speed is AU per day at six decimals.
        dist_speed = float(body.data[planets.Planet.SPDIST])
        rows.append(_row(f"speed:{pid}", [
            _planet_cell(pid, chrt, options),
            _longitude_speed_cell(body.data[planets.Planet.SPLON]),
            _longitude_speed_cell(body.data[planets.Planet.SPLAT]),
            _text(f"{dist_speed:.6f}/d", align="right", sort_value=dist_speed),
        ]))
    return _base_payload("speeds", chrt, options, cols, rows or _empty(), title=_txt("Speeds", "Speeds"), source="morin.py:16866-16867; speedswnd.py:15-180")


def _mundane_positions(chrt, options) -> dict[str, Any]:
    # Two sections (munposwnd.py:144-300):
    #   1) Planet grid: glyph (per-planet color) + House% via swe_house_pos
    #      (munposwnd.drawline:310-341), intables-gated outers/nodes
    #      (munposwnd.py:167).
    #   2) Optional Mundane Fortuna block (lon+sign / house / lat / RA / decl),
    #      gated on not intables or (intables and showlof) (munposwnd.py:173,269).
    grid_cols = [
        _column("body", _txt("Bodies", "Body"), align="center", kind="glyph"),
        _column("percent", _txt("HousePercent", "House %"), align="right"),
    ]
    grid_rows: list[Row] = []
    intables = getattr(options, "intables", False)
    transcendental = list(getattr(options, "transcendental", []) or [])
    shownodes = getattr(options, "shownodes", True)
    for i in range(len(common.common.Planets) - 1):
        if intables and (
            (i == astrology.SE_URANUS and not (transcendental[chart.Chart.TRANSURANUS] if chart.Chart.TRANSURANUS < len(transcendental) else True))
            or (i == astrology.SE_NEPTUNE and not (transcendental[chart.Chart.TRANSNEPTUNE] if chart.Chart.TRANSNEPTUNE < len(transcendental) else True))
            or (i == astrology.SE_PLUTO and not (transcendental[chart.Chart.TRANSPLUTO] if chart.Chart.TRANSPLUTO < len(transcendental) else True))
            or (i == astrology.SE_MEAN_NODE and not shownodes)
        ):
            continue
        try:
            ret, _serr = astrology.swe_house_pos(
                chrt.houses.ascmc[1], chrt.place.lat,
                chrt.obl[0] if isinstance(chrt.obl, (list, tuple)) else chrt.obl,
                ord(chrt.houses.hsys),
                chrt.planets.planets[i].data[planets.Planet.LONG],
                chrt.planets.planets[i].data[planets.Planet.LAT])
            pct = "{:.10f}".format(ret)
        except Exception:
            pct = ""
        grid_rows.append(_row(f"mun:{i}", [_planet_cell(i, chrt, options), _text(pct)]))

    munf_cols = [
        _column("name", "", align="left"),
        _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"),
        _column("house", _txt("House", "House"), align="right"),
        _column("lat", _txt("Latitude", "Latitude"), align="right"),
        _column("ra", _txt("Rectascension", "RA"), align="right"),
        _column("decl", _txt("Declination", "Declination"), align="right"),
    ]
    munf_rows: list[Row] = []
    if not intables or getattr(options, "showlof", True):
        try:
            import munfortune
            try:
                abovehor = chrt.planets.planets[astrology.SE_SUN].abovehorizon
            except Exception:
                abovehor = getattr(chrt, "abovehorizonwithorb", getattr(chrt, "abovehorizon", False))
            mf = munfortune.MundaneFortune(
                getattr(options, "lotoffortune", 2),
                chrt.houses.ascmc2,
                chrt.planets,
                chrt.obl[0] if isinstance(chrt.obl, (list, tuple)) else chrt.obl,
                chrt.place.lat,
                abovehor,
            ).mfortune
            munf_rows.append(_row("mlof", [
                _text(_txt("MLoF", "Mundane Fortuna")),
                _lon_cell(mf[0], chrt, options),
                _object_house_cell(chrt, mf[0]),
                _text(_dms(mf[1], signed=True)),
                _ra_cell(mf[2], options),
                _text(_dms(mf[3], signed=True)),
            ]))
        except Exception:
            pass

    sections = [{"id": "grid", "columns": grid_cols, "rows": grid_rows}]
    if munf_rows:
        sections.append({"id": "munfortune", "columns": munf_cols, "rows": munf_rows})
    # Flat fallback: the planet grid is the canonical 2-col table; the Mundane
    # Fortuna 5-col block lives in the section payload only.
    payload = _base_payload("mundane_positions", chrt, options, grid_cols, grid_rows or _empty(),
                            title=_txt("MundanePositions", "Mundane Positions"), source="morin.py:16868-16869; munposwnd.py:144-454")
    payload["sections"] = sections
    payload["capabilities"] = {**payload.get("capabilities", {}), "sections": True, "sorting": False}
    return payload


def _antiscia(chrt, options) -> dict[str, Any]:
    cols = [_column("body", _txt("Bodies", "Body"), align="center", kind="glyph"), _column("ant_lon", _txt("Antiscion", "Antiscion"), align="right", kind="glyph"), _column("ant_house", _txt("House", "House"), align="right"), _column("contra_lon", _txt("Contraantiscion", "Contraantiscion"), align="right", kind="glyph"), _column("contra_house", _txt("House", "House"), align="right")]
    rows = []
    ant = getattr(getattr(chrt, "antiscia", None), "plantiscia", []) or []
    contra = getattr(getattr(chrt, "antiscia", None), "plcontraant", []) or []
    for idx, item in enumerate(ant):
        pid = idx if idx <= astrology.SE_MEAN_NODE else idx
        contra_item = contra[idx] if idx < len(contra) else None
        rows.append(_row(f"ant:{idx}", [_planet_cell(pid, chrt, options), _lon_cell(item.lon, chrt, options), _object_house_cell(chrt, item.lon), _lon_cell(contra_item.lon, chrt, options) if contra_item else _text(""), _object_house_cell(chrt, contra_item.lon) if contra_item else _text("")]))
    return _base_payload("antiscia", chrt, options, cols, rows or _empty(), title=_txt("Antiscia", "Antiscia"), source="morin.py:16870-16871; antisciawnd.py:16-206")


def _zodpars(chrt, options) -> dict[str, Any]:
    # Every point of the Antiscia table (planets and both nodes). The engine
    # (zodpars.py) skips the nodes; they lie on the ecliptic, so the table asks
    # its getEclPoints for them. Each body has up to two parallels and two
    # contraparallels, each tagged by the engine; a body beyond the obliquity
    # has none and its cells stay blank.
    cols = [
        _column("body", _txt("Bodies", "Body"), align="center", kind="glyph"),
        _column("parallel", _txt("Parallel", "Parallel"), align="right", kind="glyph"),
        _column("parallel_2", _txt("Parallel", "Parallel"), align="right", kind="glyph"),
        _column("contra", _txt("ContraParallel", "ContraParallel"), align="right", kind="glyph"),
        _column("contra_2", _txt("ContraParallel", "ContraParallel"), align="right", kind="glyph"),
    ]
    engine = getattr(chrt, "zodpars", None)
    pars = list(getattr(engine, "pars", []) or [])
    rows = []
    for idx in range(planets.Planets.PLANETS_NUM if engine is not None else 0):
        if idx < len(pars):
            pts = pars[idx]
        else:
            spec = chrt.planets.planets[idx].speculums[0]
            on_ecl = abs(spec[planets.Planet.LAT]) < 1e-8
            pts = engine.getEclPoints(spec[planets.Planet.LONG], spec[planets.Planet.DECL], on_ecl)
        found = list(getattr(pts, "pts", ())) if getattr(pts, "valid", False) else []
        par = [lon for lon, kind in found if kind == chart.Chart.PARALLEL]
        con = [lon for lon, kind in found if kind == chart.Chart.CONTRAPARALLEL]
        cells = [_planet_cell(idx, chrt, options)]
        for group in (par, con):
            for slot in range(2):
                cells.append(_lon_cell(group[slot], chrt, options) if slot < len(group) else _text(""))
        rows.append(_row(f"zod:{idx}", cells))
    return _base_payload("zodpars", chrt, options, cols, rows or _empty(), title=_txt("ZodPars", "Zodiacal Parallels"), source="morin.py:16872-16873; zodparswnd.py:17-214")


# The seven scored bodies in every almuten window are Sun..Saturn
# (range(astrology.SE_SATURN+1)); the dignity-letter matrices and totals never
# include the outer planets or nodes (almutens.py:43,85,262 etc.).
_ALMUTEN_PLANETS = tuple(range(astrology.SE_SUN, astrology.SE_SATURN + 1))


def _almuten_label_column(column_id: str, label: str, **kwargs: Any) -> dict:
    # The section title already names this column: the header cell stays blank
    # (one label, not two); export keeps the name via exportLabel.
    col = _column(column_id, "", **kwargs)
    col["exportLabel"] = label
    return col


def _almuten_group(row: Row, group: int) -> Row:
    # Row `meta.group`: the pane sets its group gap between groups.
    row.setdefault("meta", {})["group"] = group
    return row


def _almuten_planet_header_column(column_id: str, planet_id: int, chrt, options) -> dict:
    # Planet-glyph column header drawn in the Morinus font with the wx
    # per-planet color (useplanetcolors -> clrindividual[i], else dignity
    # palette[chart.dignity(i)]; almutenchartwnd.py:346-356,
    # almutenzodswnd.py:390-401, almutentopicalswnd.py:148-158).
    col = _column(column_id, _planet_glyph(planet_id), align="center", kind="glyph")
    col["headerGlyph"] = True
    col["exportLabel"] = _planet_export_name(planet_id)
    color = _planet_color(planet_id, chrt, options)
    _set_semantic_color(
        col,
        color,
        _planet_color_role(planet_id, chrt, options, color),
        color_key="colorHex",
    )
    return col


def _almuten_dignity_cell(value: Any) -> Cell:
    # Dignity-letter scoretext cell; blank when there is no dignity (wx drew an
    # em-dash there, almutenchartwnd.py:443, almutenzodswnd.py:408,
    # almutentopicalswnd.py:171).
    return _text(str(value) if value not in (None, "") else "")


def _almuten_total_cell(value: Any, *, winner: bool) -> Cell:
    # Shares/Scores totals; the dead-heat-free max winner is drawn in the big
    # bold font (almutenchartwnd.py:449-463,749-754;
    # almutentopicalswnd.py:204-219). emphasis="strong" carries the bold.
    return _text("" if value is None else str(value),
                 emphasis="strong" if winner else None)


def _almuten_lon_cell(lon: float, chrt, options) -> Cell:
    # Significator longitude with sign glyph (drawLong; ayanamsha-corrected),
    # shared by all three windows. _lon_cell already applies the ayanamsha
    # offset and emits the degree text + sign-glyph run.
    return _lon_cell(lon, chrt, options)


def _almuten_degwinner_cell(winners: Any, chrt, options) -> Cell:
    # Degree-winner cell: up to three tied planets, each glyph in its own wx
    # color, followed by the shared score "(N)" in text color. wx draws
    # "<glyph>(score)" per winner separated by a space, all winners sharing
    # degwinner[..][0][1] as the score (almutenchartwnd.py:467-509,
    # almutenzodswnd.drawDegWinner, almutentopicalswnd.py:224-266).
    try:
        entries = list(winners)
    except Exception:
        entries = []
    if not entries:
        return _text("")
    score = None
    try:
        score = entries[0][1]
    except Exception:
        score = None
    runs: list[dict[str, Any]] = []
    for slot in entries:
        try:
            pid = int(slot[0])
        except Exception:
            pid = -1
        if pid == -1:
            break
        if runs:
            runs.append({"text": " ", "glyph": False})
        runs.append(_planet_run(pid, chrt, options))
        runs.append({"text": "(%s)" % ("" if score is None else score), "glyph": False})
    if not runs:
        return _text("")
    return {"runs": runs}


def _almuten_essentials_section(chrt, options) -> dict[str, Any]:
    # Essentials matrix: 5 significator longitude rows (Sun, Moon, Asc, LoF,
    # Syzygy) x 7 planet columns + per-row degree winners, then Shares/Scores
    # totals (almutenchartwnd.py:362-509 left side + 438-463 cells + degwins).
    # The essentials collections order is (Sun, Moon, Asc, LoF, Syz)
    # (almutens.py:35); the wx essential block draws Sun..Moon as glyphs then
    # Asc/LoF/Syzygy as labels (almutenchartwnd.py:362-407).
    ess = getattr(getattr(chrt, "almutens", None), "essentials", None)
    cols = [
        _almuten_label_column("sig", _txt("Essential", "Essential"), align="left", kind="glyph"),
        _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"),
    ]
    for pid in _ALMUTEN_PLANETS:
        cols.append(_almuten_planet_header_column(f"p{pid}", pid, chrt, options))
    cols.append(_column("degwins", _txt("DegreeWins", "Degree Wins"), kind="glyph"))

    # (collection index in essentials tuple, significator descriptor, longitude)
    fortune_glyph = getattr(common.common, "fortune", "4")
    sig_specs = [
        (0, _planet_cell(astrology.SE_SUN, chrt, options, align="left"),
         chrt.planets.planets[astrology.SE_SUN].data[planets.Planet.LONG]),
        (1, _planet_cell(astrology.SE_MOON, chrt, options, align="left"),
         chrt.planets.planets[astrology.SE_MOON].data[planets.Planet.LONG]),
        (2, _glyph("", text=_txt("Asc", "Asc"), align="left"),
         chrt.houses.ascmc[houses.Houses.ASC]),
        (3, {"glyph": fortune_glyph, "align": "left"},
         chrt.fortune.fortune[fortune.Fortune.LON]),
        (4, _glyph("", text=_txt("Syzygy", "Syzygy"), align="left"),
         chrt.syzygy.lon),
    ]
    fortune_cell = sig_specs[3][1]
    fortune_color = (
        _rgb_hex(getattr(options, "clrindividual", [None] * 12)[11])
        if getattr(options, "useplanetcolors", False)
        else _rgb_hex(getattr(options, "clrperegrin", None))
    )
    _set_semantic_color(
        fortune_cell,
        fortune_color,
        _fortune_color_role(chrt, options, fortune_color),
    )
    degwinners = list(getattr(ess, "degwinner", []) or [])
    # An untimed chart has no Ascendant or Lot of Fortune significator row
    # (almutens.Essentials leaves both out of the scores).
    unsupported_sigs = {
        idx for idx, family in ((2, "asc"), (3, "fortune")) if not _point_supported(chrt, family)
    }
    rows: list[Row] = []
    for coll_idx, sig_cell, lon in sig_specs:
        if coll_idx in unsupported_sigs:
            continue
        cells = [sig_cell, _almuten_lon_cell(lon, chrt, options)]
        for pid in _ALMUTEN_PLANETS:
            try:
                value = ess.essentials[pid][coll_idx][0]
            except Exception:
                value = ""
            cells.append(_almuten_dignity_cell(value))
        dw = degwinners[coll_idx] if coll_idx < len(degwinners) else None
        cells.append(_almuten_degwinner_cell(dw, chrt, options))
        rows.append(_almuten_group(_row(f"alm-ess:{coll_idx}", cells), 1))

    shares = list(getattr(ess, "shares", []) or [])
    scores = list(getattr(ess, "scores", []) or [])
    maxshare = list(getattr(ess, "maxshare", [-1, -1, False]) or [-1, -1, False])
    maxscore = list(getattr(ess, "maxscore", [-1, -1, False]) or [-1, -1, False])

    def _totals_row(row_id: str, label: str, values: list, maxinfo: list) -> Row:
        # Summary row: its label and the winning total read strong; the totals
        # block sits after a group gap.
        cells = [_text(label, emphasis="strong"), _text("")]
        win_id = maxinfo[0] if len(maxinfo) > 0 else -1
        dead_heat = bool(maxinfo[2]) if len(maxinfo) > 2 else False
        for pid in _ALMUTEN_PLANETS:
            value = values[pid] if pid < len(values) else None
            cells.append(_almuten_total_cell(value, winner=(win_id != -1 and win_id == pid and not dead_heat)))
        cells.append(_text(""))
        return _almuten_group(_row(row_id, cells), 2)

    rows.append(_totals_row("alm-ess:shares", _txt("TotalShares", "Total Shares"), shares, maxshare))
    rows.append(_totals_row("alm-ess:scores", _txt("TotalScores", "Total Scores"), scores, maxscore))
    return {"id": "essentials", "title": _txt("Essential", "Essentials"), "columns": cols, "rows": rows}


def _almuten_accidentals_sections(chrt, options) -> list[dict[str, Any]]:
    # Accidentals block: four sub-grids — In Houses (7 planets), In Phases
    # (Mars..Saturn only), Day Ruler (7), Hour Ruler (7)
    # (almutenchartwnd.py:511-684). Each is a 7- or 3-column planet grid with a
    # single value row, rendered as its own panel.
    acc = getattr(getattr(chrt, "almutens", None), "accidentals", None)
    if acc is None:
        return []

    def _grid(section_id: str, title: str, planet_ids, values: list) -> dict[str, Any]:
        cols = [_almuten_planet_header_column(f"{section_id}-p{pid}", pid, chrt, options) for pid in planet_ids]
        cells = []
        for offset, pid in enumerate(planet_ids):
            value = values[offset] if offset < len(values) else None
            cells.append(_text("" if value is None else str(value)))
        return {"id": section_id, "title": title, "columns": cols, "rows": [_row(f"{section_id}:v", cells)]}

    inhouses = list(getattr(acc, "inhouses", []) or [])
    inphases = list(getattr(acc, "inphases", []) or [])
    dayruler = list(getattr(acc, "dayruler", []) or [])
    hourruler = list(getattr(acc, "hourruler", []) or [])
    phase_ids = tuple(range(astrology.SE_MARS, astrology.SE_SATURN + 1))
    # An untimed chart has no house scores and no day/hour ruler scores
    # (almutens.Accidentals leaves them out); those grids are omitted.
    houses_ok = _point_supported(chrt, "house")
    clock_ok = untimed_chart.sect_supported(chrt)
    grids = [
        ("acc-houses", _txt("HouseScores", "House Scores"), _ALMUTEN_PLANETS, inhouses, houses_ok),
        ("acc-phases", _txt("PhaseScores", "Phase Scores"), phase_ids, inphases, True),
        ("acc-day", _txt("DayRulerScores", "Day Ruler Scores"), _ALMUTEN_PLANETS, dayruler, clock_ok),
        ("acc-hour", _txt("HourRulerScores", "Hour Ruler Scores"), _ALMUTEN_PLANETS, hourruler, clock_ok),
    ]
    return [
        _grid(section_id, title, planet_ids, values)
        for section_id, title, planet_ids, values, supported in grids
        if supported
    ]


def _almuten_totals_section(chrt, options) -> dict[str, Any]:
    # Grand totals: 3 score rows (Essential, Accidental, Grand) x 7 planets;
    # the dead-heat-free grand-total winner is bold (almutenchartwnd.py:686-754).
    alm = getattr(chrt, "almutens", None)
    ess_scores = list(getattr(getattr(alm, "essentials", None), "scores", []) or []) if alm else []
    acc_scores = list(getattr(getattr(alm, "accidentals", None), "scores", []) or []) if alm else []
    grand = list(getattr(alm, "scores", []) or []) if alm else []
    maxscore = list(getattr(alm, "maxscore", [-1, -1, False]) or [-1, -1, False]) if alm else [-1, -1, False]
    win_id = maxscore[0] if len(maxscore) > 0 else -1
    dead_heat = bool(maxscore[2]) if len(maxscore) > 2 else False

    cols = [_almuten_label_column("kind", _txt("Total", "Total"))]
    for pid in _ALMUTEN_PLANETS:
        cols.append(_almuten_planet_header_column(f"tot-p{pid}", pid, chrt, options))

    def _score_row(row_id: str, label: str, values: list, *, grand: bool) -> Row:
        # Grand Scores is the strongest line: the whole row strong, after a
        # group gap. The component rows stay regular.
        cells = [_text(label)]
        for pid in _ALMUTEN_PLANETS:
            value = values[pid] if pid < len(values) else None
            cells.append(_almuten_total_cell(
                value, winner=(grand and win_id != -1 and win_id == pid and not dead_heat)))
        return _almuten_group(
            _row(row_id, cells, emphasis="strong" if grand else None), 2 if grand else 1)

    rows = [
        _score_row("tot:ess", _txt("EssentialScores", "Essential Scores"), ess_scores, grand=False),
        _score_row("tot:acc", _txt("AccidentalScores", "Accidental Scores"), acc_scores, grand=False),
        _score_row("tot:grand", _txt("GrandScores", "Grand Scores"), grand, grand=True),
    ]
    return {"id": "totals", "title": _txt("Total", "Total"), "columns": cols, "rows": rows}


def _almuten_chart(chrt, options) -> dict[str, Any]:
    # Three stacked sections (almutenchartwnd.py:300-757): essentials matrix,
    # the accidentals block (only when options.useaccidental,
    # almutenchartwnd.py:511), and grand totals. Sections channel carries the
    # per-section column headers (planet glyphs); the flat rows stay populated
    # as the concatenation for TSV/copy.
    source = "morin.py:16877-16878; almutenchartwnd.py:300-757; almutens.py:11-249,252-319,646-674"
    if getattr(chrt, "almutens", None) is None:
        return _unavailable("almuten_chart", chrt, title=_txt("AlmutenChart", "Almuten Chart"), source=source,
                            reason=_txt("AlmutensUnavailable", "Almutens unavailable for this chart."))
    sections = [_almuten_essentials_section(chrt, options)]
    # Without accidentals the essentials block is the whole table: its own
    # score rows are the totals, so no accidental or grand total row is sent.
    if getattr(options, "useaccidental", True):
        sections.extend(_almuten_accidentals_sections(chrt, options))
        sections.append(_almuten_totals_section(chrt, options))

    flat_cols = sections[0]["columns"]
    flat_rows: list[Row] = []
    for section in sections:
        flat_rows.extend(section["rows"])
    payload = _base_payload("almuten_chart", chrt, options, flat_cols, flat_rows or _empty(),
                            title=_txt("AlmutenChart", "Almuten Chart"), source=source)
    payload["sections"] = sections
    payload["capabilities"] = {**payload.get("capabilities", {}), "sections": True, "sorting": False}
    return payload


# Significator rows of the transposed Zodiacal/Points grid in wx draw order
# (almutenzodswnd.py:390-524): 7 planets, LoF, Syzygy, Asc, MC, 12 housecusps.
# Each tuple is (essentials source key, degwinner source key, row index in that
# source, longitude provider). The cell at (significator row, planet column j)
# is the dignity-letter scoretext of planet j against that significator.
def _almuten_zodiacal(chrt, options) -> dict[str, Any]:
    # Transposed planet x significator dignity grid + significator longitude
    # side column + degree-winner ("Almuten") column (almutenzodswnd.py:62-534).
    source = "morin.py:16875-16876; almutenzodswnd.py:18-534; almutens.py:11-249"
    ess = getattr(getattr(chrt, "almutens", None), "essentials", None)
    if ess is None:
        return _unavailable("almuten_zodiacal", chrt, title=_txt("AlmutenPoints", "Almuten Points"), source=source,
                            reason=_txt("AlmutensUnavailable", "Almutens unavailable for this chart."))
    cols = [
        _column("sig", _txt("Bodies", "Body"), align="left", kind="glyph"),
        _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"),
    ]
    for pid in _ALMUTEN_PLANETS:
        cols.append(_almuten_planet_header_column(f"p{pid}", pid, chrt, options))
    cols.append(_column("almuten", _txt("Almuten", "Almuten"), kind="glyph"))

    fortune_glyph = getattr(common.common, "fortune", "4")
    lof_color = (_rgb_hex(getattr(options, "clrindividual", [None] * 12)[11])
                 if getattr(options, "useplanetcolors", False)
                 else _rgb_hex(getattr(options, "clrperegrin", None)))
    lof_cell: Cell = {"glyph": fortune_glyph, "align": "left"}
    _set_semantic_color(lof_cell, lof_color, _fortune_color_role(chrt, options, lof_color))
    houses_cusps = getattr(chrt.houses, "cusps", [])
    hc_labels = [_txt("HC%d" % n, "HC%d" % n) for n in range(1, houses.Houses.HOUSE_NUM + 1)]

    # value(significator_index, planet_j) — dignity scoretext.
    # For the 7 planet significator rows wx splits Sun/Moon (essentials[j][i])
    # from Mercury..Saturn (essentials2[j][i-2]); LoF/Syzygy/Asc map to
    # essentials[j][3]/[4]/[2]; MC -> essentialsmc[j]; housecusps ->
    # essentialshcs[j][hc] (almutenzodswnd.py:406-430,505-517).
    rows: list[Row] = []

    def _planet_sig_cell(sig_pid: int, j: int) -> Cell:
        try:
            if sig_pid in (astrology.SE_SUN, astrology.SE_MOON):
                value = ess.essentials[j][sig_pid][0]
            else:
                value = ess.essentials2[j][sig_pid - astrology.SE_MERCURY][0]
        except Exception:
            value = ""
        return _almuten_dignity_cell(value)

    # 7 planet significator rows.
    degwinner2 = list(getattr(ess, "degwinner2", []) or [])
    degwinner = list(getattr(ess, "degwinner", []) or [])
    degwinnermc = getattr(ess, "degwinnermc", None)
    degwinnerhcs = list(getattr(ess, "degwinnerhcs", []) or [])
    for sig_pid in _ALMUTEN_PLANETS:
        cells = [
            _planet_cell(sig_pid, chrt, options, align="left"),
            _almuten_lon_cell(chrt.planets.planets[sig_pid].data[planets.Planet.LONG], chrt, options),
        ]
        for j in _ALMUTEN_PLANETS:
            cells.append(_planet_sig_cell(sig_pid, j))
        # Almuten column: degwinner for Sun/Moon (essentials.degwinner index 0/1),
        # degwinner2 for Mercury..Saturn (almutenzodswnd.py:440-447).
        if sig_pid in (astrology.SE_SUN, astrology.SE_MOON):
            dw = degwinner[sig_pid] if sig_pid < len(degwinner) else None
        else:
            dw_idx = sig_pid - astrology.SE_MERCURY
            dw = degwinner2[dw_idx] if dw_idx < len(degwinner2) else None
        cells.append(_almuten_degwinner_cell(dw, chrt, options))
        rows.append(_almuten_group(_row(f"almz:p{sig_pid}", cells), 1))

    # LoF / Syzygy / Asc / MC special significator rows. The cell source index
    # into essentials[j] is 3 (LoF), 4 (Syzygy), 2 (Asc); MC uses essentialsmc.
    def _special_row(row_id: str, sig_cell: Cell, lon: float,
                     ess_idx: int | None, mc: bool, dw: Any) -> Row:
        cells = [sig_cell, _almuten_lon_cell(lon, chrt, options)]
        for j in _ALMUTEN_PLANETS:
            try:
                if mc:
                    value = ess.essentialsmc[j][0]
                else:
                    value = ess.essentials[j][ess_idx][0]
            except Exception:
                value = ""
            cells.append(_almuten_dignity_cell(value))
        cells.append(_almuten_degwinner_cell(dw, chrt, options))
        return _almuten_group(_row(row_id, cells), 2)

    # degwinner for LoF/Syzygy/Asc are degwinner index 3/4/2; MC -> degwinnermc.
    # An untimed chart omits the Lot of Fortune, angle and house cusp rows.
    if _point_supported(chrt, "fortune"):
        rows.append(_special_row(
            "almz:lof",
            lof_cell,
            chrt.fortune.fortune[fortune.Fortune.LON], 3, False,
            degwinner[3] if len(degwinner) > 3 else None))
    rows.append(_special_row(
        "almz:syzygy", _glyph("", text=_txt("Syzygy", "Syzygy"), align="left"),
        chrt.syzygy.lon, 4, False,
        degwinner[4] if len(degwinner) > 4 else None))
    if _point_supported(chrt, "asc"):
        rows.append(_special_row(
            "almz:asc", _glyph("", text=_txt("Asc", "Asc"), align="left"),
            chrt.houses.ascmc[houses.Houses.ASC], 2, False,
            degwinner[2] if len(degwinner) > 2 else None))
    if _point_supported(chrt, "mc"):
        rows.append(_special_row(
            "almz:mc", _glyph("", text=_txt("MC", "MC"), align="left"),
            chrt.houses.ascmc[houses.Houses.MC], None, True, degwinnermc))

    # 12 housecusp significator rows.
    for hc in range(houses.Houses.HOUSE_NUM if _point_supported(chrt, "cusp") else 0):
        cusp_lon = houses_cusps[hc + 1] if hc + 1 < len(houses_cusps) else 0.0
        cells = [
            _glyph("", text=hc_labels[hc], align="left"),
            _almuten_lon_cell(cusp_lon, chrt, options),
        ]
        for j in _ALMUTEN_PLANETS:
            try:
                value = ess.essentialshcs[j][hc][0]
            except Exception:
                value = ""
            cells.append(_almuten_dignity_cell(value))
        dw = degwinnerhcs[hc] if hc < len(degwinnerhcs) else None
        cells.append(_almuten_degwinner_cell(dw, chrt, options))
        rows.append(_almuten_group(_row(f"almz:hc{hc + 1}", cells), 3))

    payload = _base_payload("almuten_zodiacal", chrt, options, cols, rows or _empty(),
                            title=_txt("AlmutenPoints", "Almuten Points"), source=source)
    payload["sections"] = [{"id": "zodiacal", "columns": cols, "rows": rows}]
    payload["capabilities"] = {**payload.get("capabilities", {}), "sections": True, "sorting": False}
    return payload


def _almuten_topical(chrt, options, binding: dict[str, Any] | None = None) -> dict[str, Any]:
    # Per-topic matrix: rows = the topic's significator longitudes, columns =
    # 7 planet dignity-letter scoretexts + degree winners, then Shares/Scores
    # totals (almutentopicalswnd.py:64-484). The topic is chosen by index from
    # almutens.topicals.names (almutentopicalsframe.py:21-27,74-82). When no
    # topicals exist the wx menu shows NoTopicalsCreated (morin.py:17214-17221).
    source = "morin.py:14263,14602,17208-17221; almutentopicalswnd.py:64-484; almutentopicalsframe.py:10-85; almutens.py:322-642"
    topicals = getattr(getattr(chrt, "almutens", None), "topicals", None)
    names = list(getattr(topicals, "names", []) or []) if topicals is not None else []
    if _table_gate_reason("almuten_topical", options, chrt) is not None or topicals is None or not names:
        return _unavailable("almuten_topical", chrt, title=_txt("AlmutenTopical", "Almuten Topical"), source=source,
                            reason=_txt("NoTopicalsCreated", "No topicals created"))
    binding = dict(binding or {})
    try:
        topic = int(binding.get("topic", 0))
    except Exception:
        topic = 0
    if not (0 <= topic < len(names)):
        topic = 0

    collections = list(getattr(topicals, "collections", []) or [])
    data = list(getattr(topicals, "data", []) or [])
    degwinner = list(getattr(topicals, "degwinner", []) or [])
    shares = list(getattr(topicals, "shares", []) or [])
    scores = list(getattr(topicals, "scores", []) or [])
    maxshare = list(getattr(topicals, "maxshare", []) or [])
    maxscore = list(getattr(topicals, "maxscore", []) or [])

    cols = [_column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph")]
    for pid in _ALMUTEN_PLANETS:
        cols.append(_almuten_planet_header_column(f"p{pid}", pid, chrt, options))
    cols.append(_column("degwins", _txt("DegreeWins", "Degree Wins"), kind="glyph"))

    topic_lons = list(collections[topic]) if topic < len(collections) else []
    topic_data = data[topic] if topic < len(data) else []
    topic_degwins = degwinner[topic] if topic < len(degwinner) else []
    rows: list[Row] = []
    for i, lon in enumerate(topic_lons):
        # collections carry pre-Ayanamsha longitudes (almutens.py:403); the
        # window applies the ayanamsha offset in drawLong, which _lon_cell does.
        cells = [_almuten_lon_cell(lon, chrt, options)]
        for j in _ALMUTEN_PLANETS:
            try:
                value = topic_data[j][i][0]
            except Exception:
                value = ""
            cells.append(_almuten_dignity_cell(value))
        dw = topic_degwins[i] if i < len(topic_degwins) else None
        cells.append(_almuten_degwinner_cell(dw, chrt, options))
        rows.append(_almuten_group(_row(f"almt:{topic}:{i}", cells), 1))

    topic_shares = shares[topic] if topic < len(shares) else []
    topic_scores = scores[topic] if topic < len(scores) else []
    topic_maxshare = list(maxshare[topic]) if topic < len(maxshare) else [-1, -1, False]
    topic_maxscore = list(maxscore[topic]) if topic < len(maxscore) else [-1, -1, False]

    def _totals_row(row_id: str, label: str, values: list, maxinfo: list) -> Row:
        # The label sits in the right-aligned longitude column: text stays leading.
        cells = [_text(label, align="left", emphasis="strong")]
        win_id = maxinfo[0] if len(maxinfo) > 0 else -1
        dead_heat = bool(maxinfo[2]) if len(maxinfo) > 2 else False
        for pid in _ALMUTEN_PLANETS:
            value = values[pid] if pid < len(values) else None
            cells.append(_almuten_total_cell(value, winner=(win_id != -1 and win_id == pid and not dead_heat)))
        cells.append(_text(""))
        return _almuten_group(_row(row_id, cells), 2)

    rows.append(_totals_row(f"almt:{topic}:shares", _txt("TotalShares", "Total Shares"), topic_shares, topic_maxshare))
    rows.append(_totals_row(f"almt:{topic}:scores", _txt("TotalScores", "Total Scores"), topic_scores, topic_maxscore))

    payload = _base_payload("almuten_topical", chrt, options, cols, rows or _empty(),
                            title=_txt("AlmutenTopical", "Almuten Topical"), source=source,
                            notes=[_txt("AlmutenTopicNote", "Topic: %s") % names[topic]])
    payload["sections"] = [{"id": f"topic:{topic}", "title": names[topic], "columns": cols, "rows": rows}]
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sections": True,
        "sorting": False,
        "bindings": {"topic": topic},
        # available topics for the skin's topic selector (id+label), mirroring
        # the wx ComboBox of topicals.names (almutentopicalsframe.py:21-27).
        "almutenTopical": {
            "topic": topic,
            "topics": [{"id": idx, "label": name} for idx, name in enumerate(names)],
        },
    }
    return payload


def _fixed_stars(chrt, options) -> dict[str, Any]:
    if _table_gate_reason("fixed_stars", options) is not None:
        return _unavailable("fixed_stars", chrt, title="Fixed Stars", source="morin.py:15883-15896; fixstarswnd.py:15-312", reason=_txt("NoSelFixStars", "No selected fixed stars"))
    cols = [_column("idx", "#", align="right"), _column("name", _txt("Name", "Name")), _column("nomencl", _txt("Nomencl", "Nomencl")), _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"), _column("house", _txt("House", "House"), align="right"), _column("lat", _txt("Latitude", "Latitude"), align="right"), _column("ra", _txt("Rectascension", "RA"), align="right"), _column("decl", _txt("Declination", "Declination"), align="right")]
    rows = []
    for idx, fs in enumerate(getattr(getattr(chrt, "fixstars", None), "data", []) or []):
        name = astrology.display_fixstar_name(fs[1], options, fs[0])
        rows.append(_row(f"fix:{idx}", [
            _text(idx + 1, sort_value=idx + 1),
            _text(name),
            _text(fs[1]),
            _lon_cell(fs[2], chrt, options),
            _object_house_cell(chrt, fs[2]),
            _text(_dms(fs[3], signed=True), sort_value=float(fs[3])),
            _ra_cell(fs[4], options, sort_value=float(fs[4])),
            _text(_dms(fs[5], signed=True), sort_value=float(fs[5])),
        ]))
    return _base_payload("fixed_stars", chrt, options, cols, rows or _empty(), title=_txt("FixStars", "Fixed Stars"), source="morin.py:15883-15896; fixstarswnd.py:15-312")


def _fixed_star_aspects(chrt, options) -> dict[str, Any]:
    # Structured port of the wx FixStarsAspectsWnd matrix
    # (fixstarsaspectswnd.py:184-841): rows = selected fixed stars (text name
    # labels in the left rail), columns = a flat sequence of Asc/Dsc/MC/IC
    # angles, the visible planets, the Lot of Fortune, and the option-gated
    # house cusps. Each cell carries the aspect glyph + aspect-type color + the
    # 1-decimal orb (fixstarsaspectswnd.py:251-270). The wx aspect test is a
    # fixed-star-specific orb model (getAsp/getOrb, fixstarsaspectswnd.py:
    # 436-473) over the per-star orb options.fixstars[code], NOT the planet
    # dynamic-aspect model — so it is ported here verbatim rather than reusing
    # _build_dynamic_aspect.
    source = "morin.py:16879-16882; fixstarsaspectswnd.py:184-841"
    if _table_gate_reason("fixed_stars_aspects", options) is not None:
        return _unavailable("fixed_stars_aspects", chrt, title=_txt("FixedStarAspects", "Fixed Star Aspects"), source=source, reason=_txt("NoSelFixStars", "No selected fixed stars"))

    stars = getattr(getattr(chrt, "fixstars", None), "data", []) or []

    # Aspect set: traditional five or the full conjunctio..oppositio run
    # (fixstarsaspectswnd.py:185-188).
    if getattr(options, "traditionalaspects", False):
        run_aspects = [chart.Chart.CONJUNCTIO, chart.Chart.SEXTIL, chart.Chart.QUADRAT, chart.Chart.TRIGON, chart.Chart.OPPOSITIO]
    else:
        run_aspects = list(range(chart.Chart.CONJUNCTIO, chart.Chart.OPPOSITIO + 1))

    def get_asp(typ_deg: float, lon1: float, lon2: float, orb: float) -> bool:
        # FixStarsAspectsWnd.getAsp (fixstarsaspectswnd.py:436-452)
        a1, a2 = lon1, lon2
        if not a1 > a2:
            a1, a2 = a2, a1
        diff = a1 - typ_deg
        return (a2 - orb) < diff and (a2 + orb) > diff

    def get_orb(typ_deg: float, lon1: float, lon2: float, orb: float):
        # FixStarsAspectsWnd.getOrb (fixstarsaspectswnd.py:454-473)
        a1, a2 = lon1, lon2
        if not a1 > a2:
            a1, a2 = a2, a1
        diff = a1 - typ_deg
        if (a2 - orb) < diff and (a2 + orb) > diff:
            return (diff - a2) if a2 < diff else (a2 - diff)
        return None

    def star_orb(fs) -> float:
        try:
            return options.fixstars[fs[1]]
        except Exception:
            return chart.Chart.def_fixstarsorb

    def cell_for(lon1: float, lon2: float, orb: float) -> dict[str, Any] | None:
        # First shown aspect wins (wx draws each in place but only one can
        # occupy a square; the run is ordered conjunctio..oppositio).
        for numasp in run_aspects:
            if not options.aspect[numasp]:
                continue
            typ_deg = chart.Chart.Aspects[numasp]
            if not get_asp(typ_deg, lon1, lon2, orb):
                continue
            o = get_orb(typ_deg, lon1, lon2, orb)
            if o is None:
                continue
            glyph, glyph_role = common.common.aspect_glyph(numasp)
            cell: dict[str, Any] = {
                "aspectType": int(numasp),
                "glyph": glyph,
                "glyphFont": glyph_role,
                "orb": "%0.1f" % o,
                "orbDegrees": float(o),
            }
            color = _rgb_hex(options.clraspect[numasp])
            _set_semantic_color(
                cell,
                color,
                aspect_color_role(options, numasp, resolved_color=color),
            )
            return cell
        return None

    # ---- Column axis (fixstarsaspectswnd.py:225-427 draw order) ----------
    intables = getattr(options, "intables", False)

    def planet_visible(p: int) -> bool:
        if not intables:
            return True
        if p == astrology.SE_URANUS and not options.transcendental[chart.Chart.TRANSURANUS]:
            return False
        if p == astrology.SE_NEPTUNE and not options.transcendental[chart.Chart.TRANSNEPTUNE]:
            return False
        if p == astrology.SE_PLUTO and not options.transcendental[chart.Chart.TRANSPLUTO]:
            return False
        if p in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not options.shownodes:
            return False
        return True

    ASC = chrt.houses.ascmc[houses.Houses.ASC]
    DESC = util.normalize(ASC + 180.0)
    MC = chrt.houses.ascmc[houses.Houses.MC]
    IC = util.normalize(MC + 180.0)
    # Asc/Dsc/MC/IC header columns with the longitude each represents,
    # written as in lists, never the Morinus angle glyph slots wx used
    # (fixstarsaspectswnd.py:228,561).
    ascmc_cols = [
        {"glyph": _txt("Asc", "Asc"), "label": _txt("Asc", "Asc"), "lon": ASC, "family": "asc"},
        {"glyph": _txt("Dsc", "Dsc"), "label": _txt("Dsc", "Dsc"), "lon": DESC, "family": "dsc"},
        {"glyph": _txt("MC", "MC"), "label": _txt("MC", "MC"), "lon": MC, "family": "mc"},
        {"glyph": _txt("IC", "IC"), "label": _txt("IC", "IC"), "lon": IC, "family": "ic"},
    ]
    # An untimed chart omits each unsupported angle column.
    ascmc_cols = [c for c in ascmc_cols if _point_supported(chrt, c["family"])]

    col_axis: list[dict[str, Any]] = []
    col_lons: list[float] = []
    for c in ascmc_cols:
        col_axis.append({"id": f"col:{len(col_axis)}", "glyph": c["glyph"], "glyphFont": "text", "label": c["label"]})
        col_lons.append(c["lon"])

    # Visible planets (fixstarsaspectswnd.py:273-305).
    for p in range(len(common.common.Planets)):
        if not planet_visible(p):
            continue
        body = chrt.get_planet_body(p) if hasattr(chrt, "get_planet_body") else None
        if body is None:
            continue
        entry: dict[str, Any] = {
            "id": f"col:{len(col_axis)}",
            "planet": int(p),
            "glyph": _planet_glyph(p),
            "glyphFont": "morinus",
            "label": common.common.get_planet_name(p),
        }
        color = _planet_color(p, chrt, options)
        _set_semantic_color(entry, color, _planet_color_role(p, chrt, options, color))
        col_axis.append(entry)
        col_lons.append(body.data[planets.Planet.LONG])

    # Lot of Fortune (fixstarsaspectswnd.py:342-384). wx LoF color uses the
    # individual palette slot SE_MEAN_NODE+1 under useplanetcolors, else
    # peregrine.
    show_lof = ((not intables) or getattr(options, "showlof", True)) and _point_supported(chrt, "fortune")
    if show_lof:
        lof_color = None
        try:
            if getattr(options, "useplanetcolors", False):
                lof_color = _rgb_hex(options.clrindividual[astrology.SE_MEAN_NODE + 1])
            else:
                lof_color = _rgb_hex(getattr(options, "clrperegrin", None))
        except Exception:
            lof_color = _rgb_hex(getattr(options, "clrperegrin", None))
        entry = {"id": f"col:{len(col_axis)}", "glyph": common.common.fortune, "glyphFont": "morinus", "label": _txt("Fortune", "Fortune")}
        _set_semantic_color(entry, lof_color, _fortune_color_role(chrt, options, lof_color))
        col_axis.append(entry)
        col_lons.append(chrt.fortune.fortune[fortune.Fortune.LON])

    # Houses (fixstarsaspectswnd.py:386-427): cusps [1,2,3,10,11,12] labelled
    # by Housenames2; text headers (no glyph).
    show_houses = ((not intables) or _houses_shown(options)) and _point_supported(chrt, "cusp")
    if show_houses:
        hidx = (1, 2, 3, 10, 11, 12)            # fixstarsaspectswnd.py:79
        cusps = [0, 1, 2, 9, 10, 11]            # fixstarsaspectswnd.py:397
        for h, cusp in zip(hidx, cusps):
            col_axis.append({"id": f"col:{len(col_axis)}", "glyphFont": "text", "label": str(common.common.Housenames2[h - 1])})
            col_lons.append(chrt.houses.cusps[cusp + 1])

    # ---- Cells + flat list ---------------------------------------------------
    row_axis: list[dict[str, Any]] = []
    cells: dict[str, dict[str, Any]] = {}
    flat_rows: list[Row] = []
    flat_cols = [
        _column("body", _txt("Bodies", "Body"), align="center", kind="glyph"),
        _column("aspect", _txt("Aspect", "Aspect"), align="center", kind="glyph"),
        _column("star", _txt("FixedStar", "Star")),
        _column("orb", _txt("Orb", "Orb"), align="right"),
    ]

    # (column index, orb, row index, star name, cell) for the flat list.
    found: list[tuple[int, float, int, str, dict[str, Any]]] = []
    for r, fs in enumerate(stars):
        name = astrology.display_fixstar_name(fs[1], options, fs[0])
        row_axis.append({"id": f"row:{r}", "label": name})
        lon1 = fs[2]
        orb = star_orb(fs)
        for c, lon2 in enumerate(col_lons):
            cell = cell_for(lon1, lon2, orb)
            if cell is None:
                continue
            cells[f"row:{r}:col:{c}"] = cell
            found.append((c, float(cell["orbDegrees"]), r, name, cell))

    # Aspect-list order: by chart point (matrix column order), then orb.
    found.sort(key=lambda item: (item[0], item[1], item[2]))
    group_of: dict[int, int] = {}
    for c, _orb, r, name, cell in found:
        axis_entry = col_axis[c]
        if axis_entry.get("planet") is not None:
            head = _planet_cell(int(axis_entry["planet"]), chrt, options)
        elif axis_entry.get("glyphFont") != "text":
            head = _glyph(axis_entry.get("glyph", ""), export_text=axis_entry.get("label", ""))
            _set_semantic_color(head, axis_entry.get("color"), axis_entry.get("colorRole"))
        else:
            head = _text(axis_entry.get("label", ""))
            _set_semantic_color(head, axis_entry.get("color"), axis_entry.get("colorRole"))
        asp_cell = _glyph(cell["glyph"])
        _set_semantic_color(asp_cell, cell.get("color"), cell.get("colorRole"))
        group = group_of.setdefault(c, len(group_of) + 1)
        flat_rows.append(_row(f"fsasp:{r}:{c}", [head, asp_cell, _text(name), _text(cell["orb"] + "\u00b0")], meta={"group": group}))

    payload = _base_payload("fixed_stars_aspects", chrt, options, flat_cols, flat_rows or _empty(_txt("NoFixedStarAspects", "No fixed star aspects")), title=_txt("FixedStarAspects", "Fixed Star Aspects"), source=source)
    payload["matrix"] = {
        # Distinct geometry from the planet aspect matrix: text row labels
        # (stars) on the left rail and a single flat glyph-header column axis;
        # no triangle, no diagonal headers. The "kind" discriminator lets the
        # shared AspectMatrixView branch to this layout.
        "kind": "fixedStar",
        "rows": row_axis,
        "cols": col_axis,
        "cells": cells,
        "planets": [],
        "ascmc": [],
        "houses": [],
    }
    payload["capabilities"] = {**payload.get("capabilities", {}), "matrix": False, "sorting": False}
    return payload


def _fixstar_parallel_mag(code: str, fallback_name: str | None) -> float | None:
    # Magnitude lookup (fixstarsparallelswnd._star_mag_from_sef_or_fallback:
    # 268-355): swe_fixstar_mag primary path, range-filtered. The sefstars.txt /
    # generic-catalog fallbacks are omitted (daemon-only, rarely needed); None
    # magnitude yields the conservative 5' orb in _fixstar_bold_orb_deg.
    for sid in (code, fallback_name):
        if not sid:
            continue
        try:
            _ret, _st, mag_val, _serr = astrology.swe_fixstar_mag("," + str(sid).replace("\x00", "").strip())
        except Exception:
            continue
        try:
            raw = mag_val[0] if isinstance(mag_val, (list, tuple)) else mag_val
            if raw is not None:
                cand = float(raw)
                if -15.0 < cand < 20.0 and cand < 998.0:
                    return cand
        except Exception:
            continue
    return None


def _fixstar_bold_orb_deg(mag: float | None) -> float:
    # Magnitude-tiered bold orb in degrees (fixstarsparallelswnd._bold_orb_deg:
    # 370-380): brighter stars get a wider close-parallel orb.
    if mag is None:
        return 5.0 / 60.0
    if mag < 0.0:
        return 10.0 / 60.0
    if 0.0 <= mag < 1.0:
        return 8.0 / 60.0
    if 1.0 <= mag <= 1.5:
        return 6.0 / 60.0
    return 5.0 / 60.0


def _fixstar_parallel_label_color(key, chrt, options) -> str | None:
    # Point-symbol color (fixstarsparallelswnd._label_color:688-715).
    indiv = list(getattr(options, "clrindividual", []) or [])
    use = getattr(options, "useplanetcolors", False)
    if key in (astrology.SE_CHIRON, *chart_bodies.APOGEE_IDS):
        return _planet_color(key, chrt, options)
    if isinstance(key, int) and astrology.SE_SUN <= key <= astrology.SE_PLUTO:
        return _planet_color(key, chrt, options)
    if key in ("NN", "SN"):
        if use and astrology.SE_PLUTO + 1 < len(indiv):
            return _rgb_hex(indiv[astrology.SE_PLUTO + 1])
        return _rgb_hex(getattr(options, "clrtexts", None))
    if key == "LOF":
        if use and astrology.SE_PLUTO + 2 < len(indiv):
            return _rgb_hex(indiv[astrology.SE_PLUTO + 2])
        return _rgb_hex(getattr(options, "clrtexts", None))
    return _rgb_hex(getattr(options, "clrtexts", None))


def _fixstar_parallel_label_color_role(key, chrt, options, color: str | None) -> str | None:
    if key in (astrology.SE_CHIRON, *chart_bodies.APOGEE_IDS) or (
        isinstance(key, int) and astrology.SE_SUN <= key <= astrology.SE_PLUTO
    ):
        return _planet_color_role(int(key), chrt, options, color)
    if key in ("NN", "SN") and getattr(options, "useplanetcolors", False):
        return _planet_color_role(astrology.SE_MEAN_NODE, chrt, options, color)
    if key == "LOF" and getattr(options, "useplanetcolors", False):
        return _fortune_color_role(chrt, options, color)
    return "--morinus-text-bright" if color == _rgb_hex(getattr(options, "clrtexts", None)) else None


def _fixed_star_parallels(chrt, options) -> dict[str, Any]:
    if _table_gate_reason("fixed_stars_parallels", options) is not None:
        return _unavailable("fixed_stars_parallels", chrt, title=_txt("FixedStarParallels", "Fixed Star Parallels"), source="morin.py:15883-15896; fixstarsparallelswnd.py:30-402", reason=_txt("NoSelFixStars", "No selected fixed stars"))
    # Point-major layout (fixstarsparallelswnd.py:193-266,545-655): each chart
    # point (Asc/Dsc/MC/IC, planets, Chiron, NN/SN, LoF) lists every fixstar
    # whose declination matches in sign within 15', stacked one row per match;
    # the point symbol + declination repeat on each stacked row. Rows where the
    # decl orb falls within the magnitude-tiered bold threshold carry
    # emphasis="strong" (fixstarsparallelswnd.py:576-577).
    decl_label = _txt("Declination", "Declination")
    star_label = _txt("FixedStar", "Star")
    cols = [
        _column("point", _txt("Bodies", "Body"), align="center", kind="glyph"),
        _column("pdecl", decl_label, align="right"),
        _column("star", star_label),
        _column("sdecl", decl_label, align="right"),
    ]

    try:
        obl = chrt.obl[0] if isinstance(chrt.obl, (list, tuple)) else chrt.obl
    except Exception:
        obl = 0.0

    # Collect point declinations (fixstarsparallelswnd._collect_points:205-266).
    points: list[tuple[Any, str, bool, float | None]] = []  # (key, label, is_glyph, decl)
    try:
        asc = chrt.houses.ascmc2[houses.Houses.ASC]
        mc = chrt.houses.ascmc2[houses.Houses.MC]
        ayanamsha_offset = float(getattr(chrt, "ayanamsha_offset", 0.0) or 0.0)
        _dsc_ra, dsc_decl, _z = astrology.swe_cotrans(
            util.to_tropical_lon(util.normalize(asc[houses.Houses.LON] + 180.0), ayanamsha_offset),
            0.0,
            1.0,
            -obl,
        )
        _ic_ra, ic_decl, _z2 = astrology.swe_cotrans(
            util.to_tropical_lon(util.normalize(mc[houses.Houses.LON] + 180.0), ayanamsha_offset),
            0.0,
            1.0,
            -obl,
        )
        for key, label, decl, family in (
            ("ASC", _txt("Asc", "Asc"), asc[houses.Houses.DECL], "asc"),
            ("DSC", _txt("Dsc", "Dsc"), dsc_decl, "dsc"),
            ("MC", _txt("MC", "MC"), mc[houses.Houses.DECL], "mc"),
            ("IC", _txt("IC", "IC"), ic_decl, "ic"),
        ):
            if _point_supported(chrt, family):
                points.append((key, label, False, decl))
    except Exception:
        pass
    for p in (astrology.SE_SUN, astrology.SE_MOON, astrology.SE_MERCURY, astrology.SE_VENUS,
              astrology.SE_MARS, astrology.SE_JUPITER, astrology.SE_SATURN,
              astrology.SE_URANUS, astrology.SE_NEPTUNE, astrology.SE_PLUTO):
        try:
            points.append((p, _planet_glyph(p), True, chrt.planets.planets[p].dataEqu[planets.Planet.DECLEQU]))
        except Exception:
            continue
    if getattr(chrt, "chiron", None) is not None and getattr(options, "showchiron", True):
        try:
            points.append((astrology.SE_CHIRON, _planet_glyph(astrology.SE_CHIRON), True, chrt.chiron.dataEqu[planets.Planet.DECLEQU]))
        except Exception:
            pass
    apogee = getattr(chrt, "apogee", None)
    if apogee is not None and common.is_planet_visible(options, apogee.pId):
        points.append((apogee.pId, _planet_glyph(apogee.pId), True, apogee.dataEqu[planets.Planet.DECLEQU]))
    try:
        node_decl = chrt.planets.planets[astrology.SE_PLUTO + 1].dataEqu[planets.Planet.DECLEQU]
        points.append(("NN", _planet_glyph(astrology.SE_MEAN_NODE), True, node_decl))
        points.append(("SN", common.common.descnode if hasattr(common.common, "descnode") else _planet_glyph(astrology.SE_MEAN_NODE), True, -node_decl))
    except Exception:
        pass
    if _point_supported(chrt, "fortune"):
        try:
            points.append(("LOF", common.common.fortune, True, chrt.fortune.fortune[3]))
        except Exception:
            pass

    fixstars_data = getattr(getattr(chrt, "fixstars", None), "data", []) or []
    rows: list[Row] = []
    for point_index, (key, label, is_glyph, pdecl) in enumerate(points):
        group = {"group": point_index + 1}
        color = _fixstar_parallel_label_color(key, chrt, options)
        point_cell = _glyph(label) if is_glyph else _text(label)
        _set_semantic_color(
            point_cell,
            color,
            _fixstar_parallel_label_color_role(key, chrt, options, color),
        )
        # Matches: sign-equal decl within 15' (fixstarsparallelswnd._compute
        # _matches:659-676), sorted by orb.
        matches: list[tuple[str, float, float | None]] = []
        if pdecl is not None:
            for fs in fixstars_data:
                try:
                    sdecl = fs[5]
                    if pdecl * sdecl < 0:
                        continue
                    if abs(pdecl - sdecl) <= (15.0 / 60.0):
                        code = fs[1]
                        disp = astrology.display_fixstar_name(code, options, fs[0])
                        mag = _fixstar_parallel_mag(code, fs[0])
                        matches.append((disp, sdecl, mag))
                except Exception:
                    continue
            matches.sort(key=lambda mm: abs(pdecl - mm[1]))
        pdecl_text = "" if pdecl is None else _dms(pdecl, signed=True)
        if not matches:
            rows.append(_row(f"fspar:{key}", [point_cell, _text(pdecl_text), _text(""), _text("")], meta=group))
            continue
        for mi, (disp, sdecl, mag) in enumerate(matches):
            bold = (pdecl is not None and (pdecl * sdecl) >= 0.0
                    and abs(pdecl - sdecl) <= _fixstar_bold_orb_deg(mag))
            emphasis = "strong" if bold else None
            # Repeat the point symbol + decl on each stacked row, matching wx.
            repeat_cell = dict(point_cell)
            rows.append(_row(
                f"fspar:{key}:{mi}",
                [repeat_cell,
                 _text(pdecl_text, emphasis=emphasis),
                 _text(disp, emphasis=emphasis),
                 _text(_dms(sdecl, signed=True), emphasis=emphasis)],
                emphasis=emphasis,
                meta=group,
            ))
    payload = _base_payload("fixed_stars_parallels", chrt, options, cols, rows or _empty(_txt("NoFixedStarParallels", "No fixed star parallels")), title=_txt("FixedStarParallels", "Fixed Star Parallels"), source="morin.py:16883-16884; fixstarsparallelswnd.py:193-715")
    # Rows stay in chart-point order, one group per point (the pane's group gap).
    payload["capabilities"] = {**payload.get("capabilities", {}), "sorting": False}
    return payload


def _asteroids(chrt, options) -> dict[str, Any]:
    cols = [_column("name", _txt("Name", "Name")), _column("lon", _txt("Longitude", "Longitude"), align="right", kind="glyph"), _column("house", _txt("House", "House"), align="right"), _column("lat", _txt("Latitude", "Latitude"), align="right"), _column("ra", _txt("Rectascension", "RA"), align="right"), _column("decl", _txt("Declination", "Declination"), align="right")]
    rows = []
    for idx, ast in enumerate(getattr(getattr(chrt, "asteroids", None), "asteroids", []) or []):
        data = getattr(ast, "data", ())
        name = str(getattr(ast, "name", ""))
        if getattr(ast, "available", True) and float(getattr(ast, "speed", 0.0)) < 0.0:
            name += " R"
        number = getattr(ast, "number", None)
        meta = {"asteroidNumber": int(number), "asteroidName": str(getattr(ast, "name", ""))} if number is not None else None
        rows.append(_row(f"asteroid:{idx}", [_text(name), _lon_cell(data[0], chrt, options) if len(data) > 0 else _text(""), _object_house_cell(chrt, data[0]) if len(data) > 0 else _text(""), _text(_dms(data[1], signed=True) if len(data) > 1 else ""), _ra_cell(data[2], options) if len(data) > 2 else _text(""), _text(_dms(data[3], signed=True) if len(data) > 3 else "")], meta=meta))
    return _base_payload("asteroids", chrt, options, cols, rows or _empty(), title=_txt("Asteroids", "Asteroids"), source="morin.py:17188-17190; asteroidswnd.py:13-294")


def _angle_at_birth(chrt, options, binding: dict[str, Any] | None = None) -> dict[str, Any]:
    binding = dict(binding or {})
    try:
        minutes = max(1, int(binding.get("minutes", 10)))
    except Exception:
        minutes = 10
    cols = [_column("dt", "ΔT", align="right"), _column("star", _txt("FixedStar", "Star")), _column("angle", _txt("Angles", "Angle")), _column("time", _txt("ExactTime", "Exact Time"), align="right")]
    rows = []
    for idx, r in enumerate(compute_contacts(chrt, options, minutes) or []):
        time_str = str(r.get("time_str", ""))
        m_all = re.findall(r"(\d{1,2})[:.](\d{1,2})(?:[:.](\d{1,2}))?", time_str)
        if m_all:
            h, mi, se = m_all[-1]
            time_str = "%02d:%02d:%02d" % (int(h), int(mi), int(se or 0))
        rows.append(_row(f"angle:{idx}", [_text("%.2f" % float(r.get("dt_min", 0.0))), _text(r.get("star", "")), _text(r.get("angle", "")), _text(time_str)]))
    return _base_payload(
        "angle_at_birth",
        chrt,
        options,
        cols,
        # No contacts: no rows (an absent value is never shown as a row).
        rows,
        title=_txt("AngleAtBirth", "Angle at Birth"),
        source="morin.py:16887-16898; angleatbirthwnd.py:12-93; angleatbirth.py:317",
        notes=[_txt("AngleWindowNote", "Window: %d minutes") % minutes],
    )


def _phasis(chrt, options) -> dict[str, Any]:
    try:
        import heliacal_events
        from phasiscalc import PLANET_IDS, kV_from_altitude, _local_date_tuple
    except Exception as exc:
        return _unavailable("phasis", chrt, title="Phasis", source="morin.py:17181-17183; phasiswnd.py:185-467", reason=str(exc))
    # The planet, its phase, the day it falls on and that day's offset from the
    # chart's day: text leads left, the date and the offset trail right.
    cols = [
        _column("body", _txt("TopicalPlanet", "Planet"), align="center", kind="glyph"),
        _column("phasis", _txt("Phasis", "Phasis")),
        _column("date", _txt("Date", "Date"), align="right"),
        _column("days", _txt("Days", "Days"), align="right"),
    ]
    labels = {"MF": _txt("MorningFirst", "Morning first"), "ML": _txt("MorningLast", "Morning last"), "EF": _txt("EveningFirst", "Evening first"), "EL": _txt("EveningLast", "Evening last")}
    mode = int(getattr(options, "phasismode", getattr(options, "PHASIS_MODE_SIMPLE_SWEP", 2)))
    jd0 = chrt.time.jd
    y0, m0, d0, calflag = _local_date_tuple(chrt, jd0)
    # Window view of the same events the search reports for this mode. Day
    # offsets are local dates. A planet without a finder event in the window
    # gets no row.
    try:
        observer = heliacal_events.ObserverContext.from_chart(chrt)
    except Exception:
        observer = None
    rows = []
    pref = {"MF": 0, "ML": 1, "EF": 2, "EL": 3}
    for ipl in PLANET_IDS:
        events = []
        if observer is not None:
            try:
                found = heliacal_events.window_events(
                    observer, heliacal_events.HeliacalBody.planet(ipl), jd0, 7, mode,
                )
            except Exception:
                found = ()
            events = [(event.code, int(off)) for off, event in found if event.code in pref]
        if not events:
            # No phase within the window: no row (an absent value is never a row).
            continue
        code, off = sorted(events, key=lambda t: (abs(t[1]), pref[t[0]]))[0]
        base = datetime.date(int(y0), int(m0), int(d0))
        when = base + datetime.timedelta(days=int(off))
        date_text = dateformat.date_text(when.year, when.month, when.day, options)
        days_text = "%+d" % int(off) if off else "0"
        # Per-planet colored body glyph (phasiswnd._apply_row_colors:410-417).
        rows.append(_row(f"phasis:{ipl}", [
            _planet_cell(ipl, chrt, options),
            _text(labels.get(code, code)),
            _text(date_text, sort_value=when.isoformat()),
            _text(days_text, sort_value=int(off)),
        ]))

    # Info lines (phasiswnd.py:476-492): "Heliacal Risings/Settings ±7 Days" then
    # "Atmospheric Extinction <k>". k is kV_from_altitude at the chart place,
    # the value every window scan row carried as 'AE' in every mode.
    days_word = _txt("Days", "days")
    info1 = "%s ±7 %s" % (_txt("HeliacalRisingsSettings", "Heliacal Risings/Settings"), days_word)
    try:
        k = float(kV_from_altitude(float(getattr(chrt.place, "altitude", 0.0) or 0.0)))
    except Exception:
        k = None
    notes = [info1]
    if k is not None:
        notes.append("%s %.4f" % (_txt("AtmosphericExtinction", "Atmospheric Extinction"), k))
    # The two info lines are notes, once; the planet grid is the table.
    payload = _base_payload("phasis", chrt, options, cols, rows, title="Phasis",
                            source="morin.py:15843-15850,17181-17183; phasiswnd.py:467-555",
                            notes=notes)
    payload["capabilities"] = {**payload.get("capabilities", {}), "sorting": False}
    return payload


def _paranatellonta(chrt, options) -> dict[str, Any]:
    # Paran rows now come from the wx-free solver in engine.paranatellonta
    # (relocated verbatim from paranwnd.py; the wx window re-imports it). Each row
    # is (ΔtTxt, ipl, StarDispName, AnglesTxt, same). The columns mirror the wx
    # ParanatellontaWnd grid: ΔT | Planet(glyph) | Fixed Star | Angles
    # (paranwnd.py:792,902). The whole row is bold when planet and star cross the
    # SAME angle (same = kindP == kindS, paranwnd.py:1216), carried here as the
    # row-level emphasis="strong" channel the generic table view already renders.
    source = "morin.py:17184-17185; paranwnd.py:659-1238; engine/paranatellonta.py"
    if _table_gate_reason("paranatellonta", options) is not None:
        return _unavailable(
            "paranatellonta",
            chrt,
            title=_txt("Paranatellonta", "Paranatellonta"),
            source=source,
            reason=_txt("NoSelFixStars", "No selected fixed stars"),
        )

    rows_data = paranatellonta.compute_paran_rows(chrt, options)

    cols = [
        _column("dt", "ΔT", align="right"),
        _column("planet", _txt("TopicalPlanet", "Planet"), align="center", kind="glyph"),
        _column("star", _txt("FixedStar", "Fixed Star")),
        _column("angles", _txt("Angles", "Angles")),
    ]

    rows: list[Row] = []
    for idx, row in enumerate(rows_data):
        dtxt, ipl, star_disp, angles_txt, same = row
        emphasis = "strong" if same else None
        rows.append(_row(
            f"paran:{idx}",
            [
                _text(dtxt, emphasis=emphasis),
                _planet_cell(int(ipl), chrt, options, emphasis=emphasis),
                _text(star_disp, emphasis=emphasis),
                _text(angles_txt, emphasis=emphasis),
            ],
            emphasis=emphasis,
        ))

    return _base_payload("paranatellonta", chrt, options, cols, rows or _empty(_txt("NoParanatellonta", "No parans")),
                         title=_txt("Paranatellonta", "Paranatellonta"), source=source)


def _firdaria_length_text(start: datetime.datetime, end: datetime.datetime) -> str:
    years = max(0.0, (end - start).total_seconds() / (365.2425 * 86400.0))
    rounded = round(years)
    if abs(years - rounded) < 0.05:
        value = str(int(rounded))
        singular = rounded == 1
    else:
        value = "%.1f" % years
        singular = abs(years - 1.0) < 0.05
    unit = _txt("Year", "Year") if singular else _txt("Years", "Years")
    return "%s %s" % (value, unit)


# Firdaria's internal ids are [Saturn, Jupiter, Mars, Sun, Venus, Mercury,
# Moon, North Node, South Node].  wx first maps those ids through
# planetseliascorrection into a shortened tuple where slots 7/8 are already
# common.common.Planets[10]/[11] (firdariawnd.py:382,398,491,511,580).
# The daemon needs the final chart body ids directly; using the wx
# correction list as common.common.Planets indices turns the node periods
# into Uranus/Neptune glyphs.  Chart body ids 10/11 are the North and South
# Node (common.common.Planets 'K'/'L').
FIRDARIA_BODY_IDS = (
    astrology.SE_SATURN,
    astrology.SE_JUPITER,
    astrology.SE_MARS,
    astrology.SE_SUN,
    astrology.SE_VENUS,
    astrology.SE_MERCURY,
    astrology.SE_MOON,
    astrology.SE_MEAN_NODE,
    astrology.SE_TRUE_NODE,
)


def firdaria_schedule(chrt, options, binding: dict[str, Any] | None = None):
    """The Firdaria list's periods: (engine, planetary-year table, nocturnal
    order, mains), each main {index, aindex, planet (internal id), start, end,
    subs: [(subrow, internal id, start, end)]}. The one producer the list and
    the Graphic Ephemeris lane share."""
    binding = dict(binding or {})
    isfirbonatti = bool(binding.get("isfirbonatti", getattr(options, "isfirbonatti", True)))
    # Anchor: midnight of the radix birth DATE — firdaria.Firdaria builds its
    # startdate from datetime(origyear, origmonth, origday) (firdaria.py:21),
    # the same midnight anchor the wx FirdariaWnd uses (firdariawnd.py:92-100).
    # Diurnal/nocturnal mode is AUTO from chart sect (chrt.abovehorizonwithorb,
    # chart.py:544/577); only the nocturnal ORDER (Bonatti vs al-Biruni) is the
    # user toggle (firdariawnd.py:69-76,126-135).
    fird = firdaria.Firdaria(
        int(chrt.time.origyear),
        int(chrt.time.origmonth),
        int(chrt.time.origday),
        options,
        bool(getattr(chrt, "abovehorizonwithorb", False)),
        isfirbonatti=isfirbonatti,
    )
    # Planetary-year table selection — FirdariaWnd._firdaria_rows
    # (firdariawnd.py:181-187) / drawBkg (494-500).
    if fird.isdaily:
        planetaryyears = fird.dailyplanetaryyears
    elif isfirbonatti:
        planetaryyears = fird.nightlyplanetaryyearsbonatti
    else:
        planetaryyears = fird.nightlyplanetaryyearsalbiruni
    mains: list[dict[str, Any]] = []
    starting = fird.startdate
    # Two full cycles (firdariawnd.py:190-207).
    for index in range(2 * len(planetaryyears)):
        aindex = index % len(planetaryyears)
        planet, years = planetaryyears[aindex]
        ending = datetime.datetime(starting.year + int(years), starting.month, starting.day)
        subs: list[tuple[int, int, datetime.datetime, datetime.datetime]] = []
        # Node main periods carry NO sub-periods (firdaria.isNode +
        # displaySubPeriods early return, firdaria.py:36-43 / firdariawnd.py:557-558).
        if not fird.isNode(aindex):
            subperiodstart = starting
            secs = (ending - starting).total_seconds()
            subindex = aindex
            for subrow in range(7):
                subplanet, _subyears = planetaryyears[subindex]
                # Last sub closes exactly on the main's end so the float
                # secs/7 chain leaves no containment gap (wx never tests containment,
                # it only prints starts — firdariawnd.py:576,609).
                subperiodend = ending if subrow == 6 else subperiodstart + datetime.timedelta(seconds=secs / 7.0)
                subs.append((subrow, subplanet, subperiodstart, subperiodend))
                subperiodstart = subperiodend
                subindex = fird.nextIndex(subindex)
        mains.append({"index": index, "aindex": aindex, "planet": planet, "start": starting, "end": ending, "subs": subs})
        starting = ending
    return fird, planetaryyears, isfirbonatti, mains


def _firdaria(chrt, options, binding: dict[str, Any] | None = None, *, current_datetime: Any = None) -> dict[str, Any]:
    source = "morin.py:15883-15888,16017-16020,16764-16769,17566-17570; firdaria.py:1-99; firdariaframe.py:6-15; firdariawnd.py:21-615; commonwnd.py:63-85"
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "firdaria",
            chrt,
            title=_txt("Firdaria", "Firdaria"),
            source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )

    fird, _planetaryyears, isfirbonatti, mains = firdaria_schedule(chrt, options, binding)
    if fird.isdaily:
        sect_label = _txt("Diurnal", "Diurnal")
    elif isfirbonatti:
        sect_label = "%s: %s" % (_txt("Nocturnal", "Nocturnal"), _txt("Bonatus", "Bonatus"))
    else:
        sect_label = "%s: %s" % (_txt("Nocturnal", "Nocturnal"), _txt("AlBiruni", "Al Biruni"))
    # Title text exactly as the wx table header (firdariawnd.py:370-377).
    title_text = "%s (%s)" % (_txt("Firdaria", "Firdaria"), sect_label)

    firdaria_body_ids = FIRDARIA_BODY_IDS
    # Dignity colour table self.clrs (firdariawnd.py:64).

    def planet_color(internal_pid: int) -> str:
        # Glyph colour — useplanetcolors → clrindividual (nodes mapped to the
        # shared Node colour slot 10), else the planet's dignity colour
        # (firdariawnd.py:403-411,517-525,586-594).
        objidx = firdaria_body_ids[int(internal_pid)]
        try:
            if getattr(options, "useplanetcolors", False):
                if objidx > astrology.SE_SATURN:
                    objidx = 10
                return _zr_hex(options.clrindividual[objidx])
            return _zr_hex(chart_dignity_color(chrt, options, objidx))
        except Exception:
            return "#888888"

    def planet_cell(internal_pid: int) -> Cell:
        pid = firdaria_body_ids[int(internal_pid)]
        cell = _glyph(_planet_glyph(pid))
        cell["planet"] = int(pid)
        color = planet_color(internal_pid)
        _set_semantic_color(cell, color, _planet_color_role(pid, chrt, options, color))
        return cell

    now = _parse_datetime(current_datetime)
    columns = [
        {**_column("age", _txt("Age", "Age"), align="right"), "widthFactor": 2},
        {**_column("body", _txt("Ruler", "Ruler"), align="center", kind="glyph"), "widthFactor": 2},
        {**_column("date", _txt("Date", "Date"), align="center"), "widthFactor": 5},
        {**_column("length", _txt("Length", "Length"), align="right"), "widthFactor": 3},
    ]
    rows: list[Row] = []
    current_ids: list[str] = []
    # Two full cycles, mains interleaved with their 7 sub-periods — the
    # FirdariaWnd row model (firdariawnd.py:190-207 / 393-428 + 556-615).
    for main in mains:
        index = main["index"]
        aindex = main["aindex"]
        planet = main["planet"]
        starting = main["start"]
        ending = main["end"]
        period_text = dateformat.date_text(starting.year, starting.month, starting.day, options)
        row_id = f"main:{index}"
        is_current = now is not None and starting <= now < ending
        main_color = planet_color(planet)
        main_role = _planet_color_role(
            int(firdaria_body_ids[int(planet)]), chrt, options, main_color,
        )
        if is_current:
            current_ids.append(row_id)
        main_planet_id = int(firdaria_body_ids[int(planet)])
        rows.append(_period_row(
            row_id,
            [
                _text(_period_age_text(chrt, starting), align="right"),
                planet_cell(planet),
                _text(period_text, align="center"),
                _text(_firdaria_length_text(starting, ending), align="right"),
            ],
            chrt=chrt,
            options=options,
            source_id="firdaria",
            source_row={"level": 1, "start": starting, "end": ending},
            parent_id=None,
            current=is_current,
            has_children=not fird.isNode(aindex),
            temporal_activations=[(main_planet_id, "period-ruler")],
            extra={
                "planet": main_planet_id,
                "firdariaPlanet": int(planet),
                "colorHex": main_color,
                "colorRole": main_role,
            },
        ))
        if is_current:
            rows[-1]["current"] = True
        for subrow, subplanet, subperiodstart, subperiodend in main["subs"]:
            sub_id = f"sub:{index}:{subrow}"
            sub_current = now is not None and subperiodstart <= now < subperiodend
            sub_color = planet_color(subplanet)
            sub_role = _planet_color_role(
                int(firdaria_body_ids[int(subplanet)]), chrt, options, sub_color,
            )
            if sub_current:
                current_ids.append(sub_id)
            sub_planet_id = int(firdaria_body_ids[int(subplanet)])
            rows.append(_period_row(
                sub_id,
                [
                    _text(_period_age_text(chrt, subperiodstart), align="right"),
                    planet_cell(subplanet),
                    # Sub rows show only the start date (firdariawnd.py:609).
                    _text(dateformat.date_text(subperiodstart.year, subperiodstart.month, subperiodstart.day, options), align="center"),
                    _text(_firdaria_length_text(subperiodstart, subperiodend), align="right"),
                ],
                chrt=chrt,
                options=options,
                source_id="firdaria",
                source_row={"level": 2, "start": subperiodstart, "end": subperiodend},
                parent_id=row_id,
                current=sub_current,
                has_children=False,
                temporal_activations=[(sub_planet_id, "period-ruler")],
                extra={
                    "planet": sub_planet_id,
                    "firdariaPlanet": int(subplanet),
                    "colorHex": sub_color,
                    "colorRole": sub_role,
                },
            ))
            if sub_current:
                rows[-1]["current"] = True

    payload = _base_payload(
        "firdaria",
        chrt,
        options,
        columns,
        rows or _empty(),
        title=_txt("Firdaria", "Firdaria"),
        source=source,
        notes=["%s" % title_text],
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "copy": True,
        "export": ["pdf", "txt"],
        "timeLord": True,
        "timeLordSystem": "firdaria",
        "tree": True,
        "currentRow": bool(current_ids),
        "currentRowIds": current_ids,
        "initialExpandedRowIds": sorted({str(row.get("meta", {}).get("parentId")) for row in rows if row.get("current") and row.get("meta", {}).get("parentId")}),
        "bindings": {
            "isfirbonatti": bool(isfirbonatti),
        },
        # Header model for the dedicated pane — the wx title cell text plus the
        # nocturnal-order toggle label (firdariawnd.py:69-70,370-377).
        "firdaria": {
            "titleText": title_text,
            "sectLabel": sect_label,
            "isDaily": bool(fird.isdaily),
            "isFirBonatti": bool(isfirbonatti),
            "bonattiToggleLabel": _txt("BonattiNocturnalOrder", "Use Bonatti nocturnal order"),
        },
        "rowActions": [
            {"id": "open_containing_solar_revolution", "deferred": False},
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
        ],
    }
    payload["source"] = source
    return payload


def _vimshottari_effective_binding(options, binding: dict[str, Any] | None) -> dict[str, Any]:
    """Overlay durable technique choices without globalizing tree disclosure."""
    effective = dict(binding or {})
    preferences = getattr(options, "sidebar_list_preferences", None)
    if not isinstance(preferences, dict):
        return effective
    saved = preferences.get("vimshottari")
    if not isinstance(saved, dict):
        return effective
    effective.update({
        "anchor": saved.get("anchor", effective.get("anchor")),
        "start_star": saved.get("startStar", effective.get("start_star")),
        "year_days": saved.get("yearDays", effective.get("year_days")),
        "ayanamsha": saved.get("ayanamsha", effective.get("ayanamsha")),
    })
    return effective


# The Time Lord choices every chart shares (options attributes): the list
# controls, the Graphic Ephemeris lane menus and Settings > Time Lords all
# write them through the ``timeLords`` options group. A list's own binding
# keeps only what belongs to one chart (start signs, the age page, opened rows).
TIME_LORD_SHARED_BINDING_OPTIONS: dict[str, tuple[tuple[str, str], ...]] = {
    "firdaria": (("isfirbonatti", "isfirbonatti"),),
    "decennials": (
        ("start_token", "decennial_start_token"),
        ("apheta_house_system", "decennial_apheta_house_system"),
        ("overlap_resolution", "decennial_overlap_resolution"),
        ("lower_level_method", "decennial_lower_level_method"),
    ),
    "triplicity_directions": (("extended_depth", "triplicity_extended_depth"),),
    "zodiacal_releasing": (
        ("releaser", "zr_releaser"),
        ("apply_spirit_shift", "zr_apply_spirit_shift"),
    ),
    "profections_table": (
        ("mainsigs", "profections_mainsigs"),
        ("monthly_steps12", "profections_monthly_steps12"),
        ("profect_from", "profections_profect_from"),
    ),
}


def time_lord_effective_binding(table_id: str, options, binding: dict[str, Any] | None) -> dict[str, Any]:
    """A Time Lord list binding with the shared technique choices laid over
    it: the one reading the list, its ephemeris lane and Settings share."""
    if table_id == "vimshottari":
        return _vimshottari_effective_binding(options, binding)
    effective = dict(binding or {})
    for key, attr in TIME_LORD_SHARED_BINDING_OPTIONS.get(table_id, ()):
        if hasattr(options, attr):
            effective[key] = getattr(options, attr)
    return effective


VIMSHOTTARI_DEPTH = 3


def vimshottari_timeline(chrt, options, binding: dict[str, Any]):
    """The Vimshottari list's period tree for an effective binding
    (`_vimshottari_effective_binding`), with the choices it resolved: the one
    producer the list and the Graphic Ephemeris lane share."""
    anchor = vimshottari.normalize_anchor(binding.get("anchor"))
    # An untimed chart has no Ascendant anchor: it reads as the Moon anchor,
    # and the stored choice is left as it is.
    anchors = vimshottari.supported_anchors(chrt)
    if anchor not in anchors:
        anchor = anchors[0]
    start_star = vimshottari.normalize_start_star(binding.get("start_star"))
    year_days = vimshottari.normalize_year_days(binding.get("year_days"))
    ayanamsha_choice = vimshottari.normalize_ayanamsha(binding.get("ayanamsha"))
    chart_ayanamsha_index = int(getattr(options, "ayanamsha", 0) or 0)
    resolved_ayanamsha_index = (
        chart_ayanamsha_index
        if ayanamsha_choice == vimshottari.AYANAMSHA_FOLLOW_CHART
        else int(ayanamsha_choice)
    )
    timeline = vimshottari.build_for_chart(
        chrt,
        anchor=anchor,
        start_star=start_star,
        year_days=year_days,
        depth=VIMSHOTTARI_DEPTH,
        ayanamsha=resolved_ayanamsha_index,
    )
    return timeline, {
        "anchor": anchor,
        "anchors": anchors,
        "start_star": start_star,
        "year_days": year_days,
        "ayanamsha_choice": ayanamsha_choice,
        "ayanamsha_index": resolved_ayanamsha_index,
    }


def _vimshottari(chrt, options, binding: dict[str, Any] | None = None, *, current_datetime: Any = None) -> dict[str, Any]:
    """Build the retained Vimshottari period tree from the radix chart.

    Nakshatras follow the chart's zodiac by default.  An explicit ayanamsha is
    a persisted Vimshottari binding and never mutates the chart/global option.
    """
    source = (
        "vimshottari.py; P.V.R. Narasimha Rao, Vedic Astrology: An Integrated "
        "Approach; Sanatan Veda, Calculation of Vimshottari Dasha; "
        "Shyamasundara Dasa, 360 vs. 365 Days"
    )
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "vimshottari",
            chrt,
            title=_txt("VimshottariDasha", "Vimshottari Dasha"),
            source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )

    binding = _vimshottari_effective_binding(options, binding)
    timeline, resolved = vimshottari_timeline(chrt, options, binding)
    anchor = resolved["anchor"]
    anchors = resolved["anchors"]
    start_star = resolved["start_star"]
    year_days = resolved["year_days"]
    ayanamsha_choice = resolved["ayanamsha_choice"]
    resolved_ayanamsha_index = resolved["ayanamsha_index"]
    now = _parse_datetime(current_datetime)
    all_current_ids = vimshottari.current_row_ids(timeline.rows, now)
    row_by_id = {str(row["id"]): row for row in timeline.rows}
    raw_expanded = binding.get("expanded_row_ids")
    if isinstance(raw_expanded, str):
        raw_expanded = [raw_expanded]
    requested_expanded = {
        str(row_id)
        for row_id in (raw_expanded if isinstance(raw_expanded, (list, tuple)) else ())
        if isinstance(row_id, str)
    }
    level_two_ids = {
        str(row["id"])
        for row in timeline.rows
        if int(row.get("level", 0)) == 2
    }
    explicit_expanded = requested_expanded & level_two_ids
    current_level_two_ids = {
        row_id
        for row_id in all_current_ids
        if int(row_by_id.get(row_id, {}).get("level", 0)) == 2
    }
    materialized_level_two_ids = explicit_expanded | current_level_two_ids
    source_rows = tuple(
        row
        for row in timeline.rows
        if int(row.get("level", 0)) <= 2
        or str(row.get("parent_id") or "") in materialized_level_two_ids
    )
    materialized_ids = {str(row["id"]) for row in source_rows}
    current_ids = [row_id for row_id in all_current_ids if row_id in materialized_ids]
    current_id_set = set(current_ids)

    columns = [
        {**_column("planet", _txt("Ruler", "Ruler"), align="center", kind="glyph"), "widthFactor": 2},
        {**_column("start", _txt("Start", "Start"), align="center"), "widthFactor": 5},
        {**_column("age", _txt("Age", "Age"), align="right"), "widthFactor": 2},
        {**_column("end", _txt("End", "End"), align="center"), "widthFactor": 5},
    ]
    rows: list[Row] = []
    for source_row in source_rows:
        row_id = str(source_row["id"])
        parent_id = source_row.get("parent_id")
        planet_id = int(source_row["planet"])
        lord_name = str(source_row["lord_name"])
        color = _planet_color(planet_id, chrt, options)
        color_role = _planet_color_role(planet_id, chrt, options, color)
        ruler_cell = _glyph(_planet_glyph(planet_id), export_text=lord_name)
        ruler_cell["planet"] = planet_id
        _set_semantic_color(ruler_cell, color, color_role)
        is_current = row_id in current_id_set
        row = _row(
            row_id,
            [
                ruler_cell,
                _text(_date_ymd(source_row["start"]), align="center"),
                _text(_period_age_text(chrt, source_row["start"]), align="right"),
                _text(_date_ymd(source_row["end"]), align="center"),
            ],
            meta=_period_meta(
                source_row,
                row_id=row_id,
                parent_id=str(parent_id) if parent_id is not None else None,
                current=is_current,
                has_children=bool(source_row.get("has_children")),
                extra={
                    "planet": planet_id,
                    "colorHex": color,
                    "colorRole": color_role,
                },
            ),
        )
        if is_current:
            row["current"] = True
        rows.append(row)

    ayanamsha_index = resolved_ayanamsha_index
    try:
        ayanamsha_entries = list(mtexts.ayanamsha_display_entries())
    except Exception:
        ayanamsha_entries = []
    ayanamsha_options = [
        {"value": int(index), "label": str(label)}
        for index, label in ayanamsha_entries
    ]
    ayanamsha_label = next(
        (str(entry["label"]) for entry in ayanamsha_options if int(entry["value"]) == ayanamsha_index),
        str(ayanamsha_index),
    )
    parent_row_ids = {
        str(row["id"])
        for row in source_rows
        if bool(row.get("has_children"))
    }
    initial_expanded_set = {
        row_id for row_id in current_ids if row_id in parent_row_ids
    } | materialized_level_two_ids
    for row_id in tuple(materialized_level_two_ids):
        parent_id = row_by_id.get(row_id, {}).get("parent_id")
        if parent_id is not None:
            initial_expanded_set.add(str(parent_id))
    initial_expanded = sorted(initial_expanded_set)
    payload = _base_payload(
        "vimshottari",
        chrt,
        options,
        columns,
        rows,
        title=_txt("VimshottariDasha", "Vimshottari Dasha"),
        source=source,
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "timeLord": True,
        "timeLordSystem": "vimshottari",
        "tree": True,
        "currentRow": bool(current_ids),
        "currentRowIds": current_ids,
        "initialExpandedRowIds": initial_expanded,
        "bindings": {
            "anchor": anchor,
            "start_star": start_star,
            "year_days": year_days,
            "ayanamsha": ayanamsha_choice,
            "expanded_row_ids": sorted(explicit_expanded),
        },
        "bindingOptions": {
            "ayanamsha": ayanamsha_options,
            "anchor": [{"value": token} for token in anchors],
        },
        "rowActions": [
            {"id": "open_containing_solar_revolution", "deferred": False},
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
        ],
        "vimshottari": {
            "anchorLongitude": timeline.anchor_longitude,
            "birthNakshatraKey": f"nakshatra.{timeline.birth_nakshatra_key}",
            "startNakshatraKey": f"nakshatra.{timeline.start_nakshatra_key}",
            "balanceYears": timeline.balance_years,
            "yearDays": timeline.year_days,
            "depth": timeline.depth,
            "totalRowCount": len(timeline.rows),
            "materializedRowCount": len(source_rows),
            "ayanamsha": ayanamsha_index,
            "ayanamshaLabel": ayanamsha_label,
            "ayanamshaSelection": ayanamsha_choice,
            "followsChartAyanamsha": ayanamsha_choice == vimshottari.AYANAMSHA_FOLLOW_CHART,
        },
    }
    return payload


def _strip(chrt, options) -> dict[str, Any]:
    # Structured port of the wx StripWnd (stripwnd.py:78-646). The wx surface
    # is a SINGLE graphical 0-30 axis (TABLE_WIDTH = SIGN_DEG*TICSTEP,
    # stripwnd.py:41) onto which every body is collapsed by its within-sign
    # degree (lon %= SIGN_DEG, stripwnd.py:214,398). It does NOT split per
    # occupied sign — all bodies from all signs overlay on one strip.
    #
    # The daemon emits the *semantic* data only: each body's within-sign degree
    # (0-30 float), its true longitude, its resolved per-body color, and its
    # glyph + font role. Pixel placement and the anti-overlap nudging
    # (arrange/doArrange/doShift, stripwnd.py:407-646) are layout concerns the
    # React view owns. Bodies are additionally grouped by occupied sign so the
    # web view can render one strip per sign (more legible than the wx overlay);
    # the wx single-overlay form is recoverable by merging all groups.
    source = "morin.py:14245,14620; stripwnd.py:78-646"
    def _within_sign(lon: float) -> tuple[int, float]:
        norm = util.normalize(float(lon))
        sign_idx = int(norm / chart.Chart.SIGN_DEG) % chart.Chart.SIGN_NUM
        return sign_idx, norm % float(chart.Chart.SIGN_DEG)

    def _minute_label(deg_in_sign: float) -> str:
        d, m, _s = util.decToDeg(deg_in_sign)
        return "%s°%02d'" % (str(d).rjust(2), m)

    signs = _signs(options)

    # Body collection mirrors StripWnd.arrange (stripwnd.py:417-461): visible
    # planets (intables gates for transcendentals + nodes, stripwnd.py:418),
    # Chiron when visible (stripwnd.py:428), Lot of Fortune unless hidden
    # (stripwnd.py:437), optional Vertex (stripwnd.py:445), then Asc + MC
    # (stripwnd.py:454, houses.Houses.MC+1 => indices 0..1).
    entries: list[tuple[int, float, str, str, str, str | None, str | None]] = []
    # tuple: (sign_idx, deg_in_sign, glyph, font, label, colorHex, colorRole)

    def _push(planet_id_for_color: int, lon: float, glyph: str, font: str, label: str,
              *, color_id: int | None = None, is_fortune: bool = False) -> None:
        sign_idx, deg = _within_sign(lon)
        color = None
        color_role = None
        cid = planet_id_for_color if color_id is None else color_id
        if cid is not None and cid >= 0:
            color = _planet_color(cid, chrt, options)
            color_role = (
                _fortune_color_role(chrt, options, color)
                if is_fortune
                else _planet_color_role(cid, chrt, options, color)
            )
        entries.append((sign_idx, deg, glyph, font, label, color, color_role))

    for i in range(planets.Planets.PLANETS_NUM - 1):
        if getattr(options, "intables", False) and (
            (i == astrology.SE_URANUS and not options.transcendental[chart.Chart.TRANSURANUS]) or
            (i == astrology.SE_NEPTUNE and not options.transcendental[chart.Chart.TRANSNEPTUNE]) or
            (i == astrology.SE_PLUTO and not options.transcendental[chart.Chart.TRANSPLUTO]) or
            (i == astrology.SE_MEAN_NODE and not options.shownodes)
        ):
            continue
        body = chrt.planets.planets[i]
        _push(i, body.data[planets.Planet.LONG], common.common.Planets[i], "morinus",
              common.common.get_planet_name(i))

    apogee = getattr(chrt, "apogee", None)
    if apogee is not None and common.is_planet_visible(options, apogee.pId):
        _push(apogee.pId, apogee.data[planets.Planet.LONG],
              common.common.get_planet_glyph(apogee.pId), "morinus",
              common.common.get_planet_name(apogee.pId))
    if getattr(chrt, "chiron", None) is not None and common.common.is_planet_visible(options, astrology.SE_CHIRON):
        _push(astrology.SE_CHIRON, chrt.chiron.data[planets.Planet.LONG],
              common.common.get_planet_glyph(astrology.SE_CHIRON), "morinus",
              common.common.get_planet_name(astrology.SE_CHIRON))

    if _point_supported(chrt, "fortune") and (
        not getattr(options, "intables", False) or getattr(options, "showlof", True)
    ):
        _push(planets.Planets.PLANETS_NUM - 1, chrt.fortune.fortune[fortune.Fortune.LON],
              common.common.fortune, "morinus", _txt("SurveilLotOfFortune", "Lot of Fortune"),
              is_fortune=True)

    if getattr(options, "showvertex", False) and _point_supported(chrt, "vertex"):
        _push(common.CHART_OBJECT_VERTEX, chrt.houses.ascmc[houses.Houses.VERTEX],
              common.common.get_planet_glyph(common.CHART_OBJECT_VERTEX), "morinus",
              _txt("Vertex", "Vertex"))

    # Asc / MC: wx draws text glyphs (StripAsc/StripMC, stripwnd.py:195-200) and
    # gives them the default black color (no per-planet entry). We keep them
    # uncolored (color_id=-1) so they render in the theme text color.
    if _point_supported(chrt, "asc"):
        _push(-1, chrt.houses.ascmc[houses.Houses.ASC], _txt("StripAsc", "A"), "text",
              _txt("Asc", "Asc"), color_id=-1)
    if _point_supported(chrt, "mc"):
        _push(-1, chrt.houses.ascmc[houses.Houses.MC], _txt("StripMC", "M"), "text",
              _txt("MC", "MC"), color_id=-1)

    # Group by occupied sign, in zodiac order, sorted within each sign by degree.
    by_sign: dict[int, list[tuple[int, float, str, str, str, str | None, str | None]]] = {}
    for entry in entries:
        by_sign.setdefault(entry[0], []).append(entry)

    strip_signs: list[dict[str, Any]] = []
    for sign_idx in sorted(by_sign):
        bucket = sorted(by_sign[sign_idx], key=lambda e: e[1])
        bodies = []
        for _s, deg, glyph, font, label, color, color_role in bucket:
            body_entry: dict[str, Any] = {
                "glyph": glyph,
                "glyphFont": font,
                "label": label,
                "degree": round(deg, 6),
                "minuteLabel": _minute_label(deg),
            }
            _set_semantic_color(
                body_entry,
                color,
                color_role,
                color_key="colorHex",
            )
            bodies.append(body_entry)
        strip_signs.append({
            "signId": sign_idx,
            "signGlyph": signs[sign_idx] if 0 <= sign_idx < len(signs) else "",
            "bodies": bodies,
        })

    # Flat fallback for TSV/copy/JSON: body, sign, degree-in-sign (sorted by the
    # within-sign degree, matching pdf_export_spec intent, stripwnd.py:228-292).
    cols = [
        _column("body", _txt("Bodies", "Body"), align="center", kind="glyph"),
        _column("sign", _txt("TopicalSign", "Sign"), align="center", kind="glyph"),
        _column("degree", _txt("Strip", "Position in sign"), align="right"),
    ]
    flat: list[Row] = []
    for sign in strip_signs:
        sign_glyph = sign["signGlyph"]
        for body in sign["bodies"]:
            glyph_cell = _glyph(body["glyph"]) if body["glyphFont"] == "morinus" else _text(body["glyph"], align="center")
            _set_semantic_color(
                glyph_cell,
                body.get("colorHex"),
                body.get("colorRole"),
            )
            flat.append(_row(f"{sign['signId']}:{body['label']}", [
                glyph_cell,
                _sign_cell(options, int(sign["signId"])),
                _text(body["minuteLabel"], align="right"),
            ]))

    payload = _base_payload("strip", chrt, options, cols, flat or _empty(_txt("NoBodies", "No bodies")),
                            title=_txt("Strip", "30° Strip"), source=source)
    payload["strip"] = {"signs": strip_signs}
    payload["capabilities"] = {**payload.get("capabilities", {}), "strip": True, "sorting": False}
    return payload


def _sidereal_lon_cell(value: float, options) -> Cell:
    # Longitude cell for points whose longitude is ALREADY in the chart's chosen
    # zodiac (no further ayanamsha rebase). DodecatemoriaWnd.drawline renders the
    # dodecatemoria longitude raw — antiscia.calcDodecatemoria already
    # siderealized it, so the wx draw applies NO ayanamsha (dodecatemoriawnd.py:
    # 347-362, comment 349-350). Degree-in-sign + sign glyph, like every lon cell.
    try:
        lon = util.normalize(float(value))
        d, m, seconds = _rounded_sexagesimal_parts(lon, cycle=360)
        sign_idx = int(d / chart.Chart.SIGN_DEG)
        pos = int(d % chart.Chart.SIGN_DEG)
        signs = _signs(options)
        sign = signs[sign_idx] if 0 <= sign_idx < len(signs) else ""
        return {
            "runs": [
                {"text": "%s°%02d'%02d\" " % (str(pos).rjust(2), m, seconds), "glyph": False},
                _sign_run(options, sign_idx, sign),
            ],
        }
    except Exception:
        return _text("")


def _dodecatemoria(chrt, options) -> dict[str, Any]:
    # Standalone Dodecatemoria table — port of DodecatemoriaWnd
    # (dodecatemoriawnd.py:152-372). Rows: 12 planets + Lot of Fortune + Asc + MC.
    # Columns: Body (glyph) | Dodecatemorion longitude (sign glyph) | House.
    # Data comes from chrt.antiscia.pldodecatemoria[].lon, .lofdodec, .ascmcdodec.
    source = "morin.py:14244,14632,17585-17599; dodecatemoriawnd.py:17-372; antiscia.py:69-153"
    ants = getattr(chrt, "antiscia", None)
    if ants is None or not getattr(ants, "pldodecatemoria", None):
        return _unavailable(
            "dodecatemoria",
            chrt,
            title=_txt("Dodecatemorion", "Dodecatemoria"),
            source=source,
            reason=_txt("DodecatemoriaUnavailable", "Dodecatemoria data unavailable for this chart."),
        )
    cols = [
        _column("body", _txt("Bodies", "Body"), align="center", kind="glyph"),
        _column("dodec", _txt("Dodecatemorion", "Dodecatemorion"), align="right", kind="glyph"),
        _column("house", _txt("House", "House"), align="right"),
    ]

    # DodecatemoriaWnd.drawline maps row index -> object glyph + colour
    # (dodecatemoriawnd.py:153,316-339): planets 0..11 use the dignity/individual
    # palette via Chart.dignity; Fortune uses the fortune glyph (peregrine fallback
    # has no special colour in wx — it draws clrtexts); Asc/MC use clrtexts.
    def _planet_dodec_color(planet_id: int) -> str | None:
        # objidx clamp mirrors dodecatemoriawnd.py:323-329 (>= len(Planets)-1 -> -1)
        try:
            objidx = int(planet_id)
            if objidx >= len(common.common.Planets) - 1:
                objidx -= 1
            if getattr(options, "useplanetcolors", False):
                return _rgb_hex(options.clrindividual[objidx])
            return _rgb_hex(chart_dignity_color(chrt, options, objidx))
        except Exception:
            return _rgb_hex(getattr(options, "clrperegrin", None))

    rows: list[Row] = []
    # 12 planets (Sun..Pluto, Node, Node) — wx draws Planets[0..11] which is
    # SE_SUN..SE_TRUE_NODE (dodecatemoriawnd.py:153).
    for j in range(12):
        # intables visibility gate (dodecatemoriawnd.py:166-167).
        if getattr(options, "intables", False):
            if (
                (j == astrology.SE_URANUS and not options.transcendental[chart.Chart.TRANSURANUS])
                or (j == astrology.SE_NEPTUNE and not options.transcendental[chart.Chart.TRANSNEPTUNE])
                or (j == astrology.SE_PLUTO and not options.transcendental[chart.Chart.TRANSPLUTO])
                or (j == astrology.SE_MEAN_NODE and not options.shownodes)
                or (j == astrology.SE_TRUE_NODE and not options.shownodes)
            ):
                continue
        try:
            point = ants.pldodecatemoria[j]
        except Exception:
            continue
        lon = getattr(point, "lon", 0.0)
        body_cell = _glyph(common.common.Planets[j])
        color = _planet_dodec_color(j)
        role_body_id = j - 1 if j >= len(common.common.Planets) - 1 else j
        _set_semantic_color(
            body_cell,
            color,
            _planet_color_role(role_body_id, chrt, options, color),
        )
        body_cell["planet"] = j
        rows.append(_row(f"planet:{j}", [
            body_cell,
            _sidereal_lon_cell(lon, options),
            _object_house_cell(chrt, lon),
        ]))

    # Lot of Fortune (dodecatemoriawnd.py:153 fortune glyph, j==12, lofdodec).
    if _point_supported(chrt, "fortune") and (
        not getattr(options, "intables", False) or getattr(options, "showlof", True)
    ):
        lof = getattr(ants, "lofdodec", None)
        if lof is not None:
            rows.append(_row("fortune", [
                _paint_fortune(_glyph(common.common.fortune), chrt, options),
                _sidereal_lon_cell(getattr(lof, "lon", 0.0), options),
                _object_house_cell(chrt, getattr(lof, "lon", 0.0)),
            ]))

    # Asc / MC (dodecatemoriawnd.py:153 '0'/'1' -> ascmcdodec[0]/[1], AscMC=True
    # uses clrtexts and the larger symbol font; labels are the Asc/MC text).
    ascmc = getattr(ants, "ascmcdodec", None) or []
    ascmc_labels = (_txt("Asc", "Asc"), _txt("MC", "MC"))
    for k in range(min(2, len(ascmc))):
        if not _point_supported(chrt, ("asc", "mc")[k]):
            continue
        pt = ascmc[k]
        rows.append(_row(f"ascmc:{k}", [
            _text(ascmc_labels[k]),
            _sidereal_lon_cell(getattr(pt, "lon", 0.0), options),
            _object_house_cell(chrt, getattr(pt, "lon", 0.0)),
        ]))

    payload = _base_payload(
        "dodecatemoria", chrt, options, cols, rows or _empty(),
        title=_txt("Dodecatemorion", "Dodecatemoria"), source=source,
    )
    payload["capabilities"] = {**payload.get("capabilities", {}), "sorting": False}
    return payload


def _oblique_ascension(tropical_lon: float, lat: float, obl: float) -> tuple[float, float]:
    """Right and oblique ascension (degrees) of an ecliptic point (beta = 0):
    OA = RA - AD, sin AD = tan(phi) tan(delta) (Almagest II.7-8)."""
    lam, phi, eps = math.radians(tropical_lon), math.radians(lat), math.radians(obl)
    ra = math.degrees(math.atan2(math.sin(lam) * math.cos(eps), math.cos(lam))) % 360.0
    dec = math.asin(math.sin(eps) * math.sin(lam))
    ad = math.degrees(math.asin(max(-1.0, min(1.0, math.tan(phi) * math.tan(dec)))))
    return ra, ra - ad


def _hours_text(time_degrees: float) -> str:
    # 15 time-degrees make one hour (Valens I.7).
    h, m, s = _rounded_sexagesimal_parts(time_degrees / 15.0)
    return "%d:%02d:%02d" % (h, m, s)


def _ascensional_times(chrt, options) -> dict[str, Any]:
    # Rising times of the twelve signs at the chart's latitude: the difference
    # of the oblique ascensions of each sign's first and last degree, with the
    # chart's own true obliquity (Almagest II.7-8). Signs are the chart's
    # zodiac. The main use is age: one time-degree counts as one year, each
    # degree of the sign as 1/30 of its rising time (Valens I.7; Paulus'
    # circumambulation). Columns in that order of importance: rising time,
    # years per degree, clock time (15 time-degrees an hour), and the
    # cumulative oblique ascension from 0 Aries (Almagest II.8 "aggregata
    # tempora"). Decimal degrees, as the age reading uses them.
    source = "tables_service.py:_ascensional_times; Almagest II.7-8"
    title = _txt("AscensionalTimes", "Ascensional times")
    obl = float(chrt.obl[0] if isinstance(chrt.obl, (list, tuple)) else chrt.obl)
    lat = float(chrt.place.lat)
    limit = 90.0 - obl
    if abs(lat) >= limit:
        return _unavailable(
            "ascensional_times", chrt, title=title, source=source,
            reason=_txt(
                "AscensionalTimesPolarErr",
                "Not every sign rises and sets at this latitude (absolute latitude {0:.2f}°, limit {1:.2f}°).",
            ).format(abs(lat), limit),
        )
    offset = float(getattr(chrt, "ayanamsha_offset", 0.0) or 0.0)
    cols = [
        _column("sign", _txt("AscensionalTimesSign", "Sign"), align="center", kind="glyph"),
        _column("rising", _txt("AscensionalTimesRising", "Rising time (°)"), align="right"),
        _column("per_degree", _txt("AscensionalTimesYearsPerDegree", "Years per degree"), align="right"),
        _column("hours", _txt("Hours", "Hours"), align="right"),
        _column("oblique", _txt("AscensionalTimesOblique", "Oblique ascension (°)"), align="right"),
    ]
    rows: list[Row] = []
    cumulative = 0.0
    for sign in range(12):
        start = util.to_tropical_lon(sign * 30.0, offset)
        end = util.to_tropical_lon(sign * 30.0 + 30.0, offset)
        rising = (_oblique_ascension(end, lat, obl)[1] - _oblique_ascension(start, lat, obl)[1]) % 360.0
        cumulative += rising
        rows.append(_row(f"sign:{sign}", [
            _sign_cell(options, sign),
            _text("%.2f" % rising, sort_value=rising),
            _text("%.3f" % (rising / 30.0), sort_value=rising / 30.0),
            _text(_hours_text(rising), sort_value=rising),
            _text("%.2f" % cumulative, sort_value=cumulative),
        ]))
    payload = _base_payload("ascensional_times", chrt, options, cols, rows, title=title, source=source)
    payload["capabilities"] = {**payload.get("capabilities", {}), "sorting": False}
    return payload


# Minor and major years of the planets (Valens III.15, IV.30; Lilly, Christian
# Astrology I, "Yeers"), in Chaldean order. All sources agree on these two.
_PLANETARY_YEARS = (
    (astrology.SE_SATURN, 30, 57),
    (astrology.SE_JUPITER, 12, 79),
    (astrology.SE_MARS, 15, 66),
    (astrology.SE_SUN, 19, 120),
    (astrology.SE_VENUS, 8, 82),
    (astrology.SE_MERCURY, 20, 76),
    (astrology.SE_MOON, 25, 108),
)
# A whole number keeps the width of ".5" after it (punctuation space + figure
# space), so every value stands on one decimal point.
_HALF_PLACEHOLDER = "\u2008\u2007"


def _years_cell(years: float) -> Cell:
    whole = float(years).is_integer()
    plain = "%d" % years if whole else "%.1f" % years
    cell = _text(plain + _HALF_PLACEHOLDER if whole else plain, sort_value=years)
    cell["exportText"] = plain
    return cell


def _planetary_years(chrt, options) -> dict[str, Any]:
    # Minor, mean and major years of the seven planets. The mean is half of
    # minor + major, as Valens computes it (III.15: Saturn 57 + 30 = 87, half
    # 43 1/2); Lilly's means round some of these down.
    cols = [
        _column("planet", _txt("Planet", "Planet"), align="center", kind="glyph"),
        _column("minor", _txt("PlanetaryYearsMinor", "Minor years"), align="right"),
        _column("mean", _txt("PlanetaryYearsMean", "Mean years"), align="right"),
        _column("major", _txt("PlanetaryYearsMajor", "Major years"), align="right"),
    ]
    rows: list[Row] = [
        _row(f"planet:{pid}", [
            _planet_cell(pid, chrt, options),
            _years_cell(minor),
            _years_cell((minor + major) / 2.0),
            _years_cell(major),
        ])
        for pid, minor, major in _PLANETARY_YEARS
    ]
    payload = _base_payload(
        "planetary_years", chrt, options, cols, rows,
        title=_txt("PlanetaryYears", "Planetary years"),
        source="tables_service.py:_planetary_years; Valens III.15, IV.30; Lilly CA I",
    )
    payload["capabilities"] = {**payload.get("capabilities", {}), "sorting": False}
    return payload


# Placidian speculum field labels in CustomerPD index order
# (customerwnd.py:157, CustomerPD.LONG..AODO; horizontal AZM/ELV at 14/15 are
# computed but wx draws only the 14 classical fields — speculums option has 14
# slots for placidian). Each label keys mtexts.txts.
_USER_SPECULUM_PLACIDIAN_FIELDS = (
    ("Longitude", customerpd.CustomerPD.LONG),
    ("Latitude", customerpd.CustomerPD.LAT),
    ("Rectascension", customerpd.CustomerPD.RA),
    ("Declination", customerpd.CustomerPD.DECL),
    ("AscDiffLat", customerpd.CustomerPD.ADLAT),
    ("Semiarcus", customerpd.CustomerPD.SA),
    ("Meridiandist", customerpd.CustomerPD.MD),
    ("Horizondist", customerpd.CustomerPD.HD),
    ("TemporalHour", customerpd.CustomerPD.TH),
    ("HourlyDist", customerpd.CustomerPD.HOD),
    ("PMP", customerpd.CustomerPD.PMP),
    ("AscDiffPole", customerpd.CustomerPD.ADPH),
    ("PoleHeight", customerpd.CustomerPD.POH),
    ("AODO", customerpd.CustomerPD.AODO),
)

# Regiomontanian/Campanian speculum field labels (customerwnd.py:249).
_USER_SPECULUM_REGIO_FIELDS = (
    ("Longitude", customerpd.CustomerPD.LONG),
    ("Latitude", customerpd.CustomerPD.LAT),
    ("Rectascension", customerpd.CustomerPD.RA),
    ("Declination", customerpd.CustomerPD.DECL),
    ("Meridiandist", customerpd.CustomerPD.RMD),
    ("Horizondist", customerpd.CustomerPD.RHD),
    ("HourlyDist", SPECULUM_REGIO_HOURLY_DISTANCE_IDX),
    ("ZD", customerpd.CustomerPD.ZD),
    ("Pole", customerpd.CustomerPD.POLE),
    ("Q", customerpd.CustomerPD.Q),
    ("WReg", customerpd.CustomerPD.W),
    ("CMP", customerpd.CustomerPD.CMP),
    ("RMP", customerpd.CustomerPD.RMP),
    ("AZM", customerpd.CustomerPD.AZM),
    ("ELV", customerpd.CustomerPD.ELV),
)


FIGURE_SPACE = "\u2007"
# A Speculum value: optional minus or side letter (N/D, M/I, A/D, Z/N), the
# whole degrees or hours (space-padded by the formatters), then the rest.
_SPECULUM_VALUE = re.compile(r"^ *([A-Z]|-)? *(\d+)(\D.*)?$", re.S)
_SPECULUM_UNPADDED_COLUMNS = frozenset({"body", "house"})
# Whole-degree digits each field can reach, so a column keeps one width while
# the chart steps (a meridian distance crossing 99° must not widen it). Fields
# within ±90° (or 30°, or hours) take two digits; the others reach 359° or 180°.
_SPECULUM_TWO_DIGIT_FIELDS = frozenset({
    "lon", "dodec", "lat", "decl", "adlat", "th", "hod", "adph", "poh", "pole", "q", "elv",
})


def _speculum_field_digits(column_id: object, cell: Cell) -> int:
    if column_id == "speed":
        return 3  # A relative speed reaches three digits (Mercury, 181%).
    if column_id == "ra" and cell.get("angleTime"):
        return 2
    return 2 if column_id in _SPECULUM_TWO_DIGIT_FIELDS else 3


def _speculum_value_slot(cell: Cell) -> tuple[dict, str] | None:
    """The dict and key holding a cell's number: its text or first text run."""
    runs = cell.get("runs")
    if isinstance(runs, list) and runs:
        for run in runs:
            if not run.get("glyph"):
                return run, "text"
        return None
    return (cell, "text") if isinstance(cell.get("text"), str) else None


def _figure_align_speculum(columns: list[dict], rows: list[Row]) -> None:
    """Pad each value's whole degrees to its field's full width (and never below
    the column's widest) with U+2007 FIGURE SPACE, one tabular digit wide, so a
    step never changes a column's width. Right-aligned, the degree signs then stand in
    one line, and so do the minus signs and side letters. The formatters pad
    with an ASCII space, about half a digit wide. A relative speed ("-45%")
    pads the same way; motion words and daily speeds keep their own widths.
    Export text keeps the ASCII form; set it first where the export contract
    has not."""
    indexes = [index for index, column in enumerate(columns)
               if column.get("id") not in _SPECULUM_UNPADDED_COLUMNS]
    found: list[tuple[int, Cell, dict, str, re.Match]] = []
    widths: dict[int, int] = {}
    for row in rows:
        cells = row.get("cells", [])
        for index in indexes:
            if index >= len(cells):
                continue
            slot = _speculum_value_slot(cells[index])
            if slot is None:
                continue
            holder, key = slot
            text = str(holder.get(key) or "")
            if columns[index].get("id") == "speed" and not text.endswith("%"):
                continue  # Only percentages vary in width; words and daily speeds keep theirs.
            match = _SPECULUM_VALUE.match(text)
            if match is None:
                continue
            found.append((index, cells[index], holder, key, match))
            widths[index] = max(
                widths.get(index, 0), len(match.group(2)),
                _speculum_field_digits(columns[index].get("id"), cells[index]),
            )
    for index, cell, holder, key, match in found:
        if cell.get("exportText") is None:
            cell["exportText"] = str(cell.get("text") or "")
        lead, whole, rest = match.group(1) or "", match.group(2), match.group(3) or ""
        pad = FIGURE_SPACE * (widths[index] - len(whole))
        holder[key] = f"{lead}{pad}{whole}{rest}"


def _hourly_distance_text(value: float) -> str:
    """``D 2.25``: diurnal (D) or nocturnal (N) side, then hours to two
    decimals, the whole hours space-padded like the degree formatters."""
    prefix = "N" if value < 0.0 else "D"
    return "%s%5.2f" % (prefix, abs(value))


def _user_speculum_value_cell(field_idx: int, value: float, chrt, options, *, regio: bool) -> Cell:
    # Faithful port of CustomerWnd.drawplacidian / drawregiomontan value
    # formatting (customerwnd.py:171-231 / 266-331). The same field index drives
    # the format branch in both apps.
    CPD = customerpd.CustomerPD
    if field_idx == CPD.LONG:
        # Longitude: degree-in-sign + sign glyph, ayanamsha rebased
        # (customerwnd.py:174-190 / 269-285).
        return _lon_cell(value, chrt, options, seconds=True)
    if not regio and field_idx in (CPD.LAT, CPD.DECL, CPD.ADLAT, CPD.PL_ELV):
        return _text(_dms(value, signed=True, sec=True))
    if regio and field_idx in (CPD.LAT, CPD.DECL, CPD.Q, CPD.ELV):
        return _text(_dms(value, signed=True, sec=True))
    # RA: in-time HH:MM:SS or 3-digit degrees (customerwnd.py:199-206 / 297-313).
    if field_idx == CPD.RA:
        return _ra_cell(value, options)
    # Hourly distance (DH) is a count of temporal hours, 0 to 6: decimal hours
    # with the D/N side letter, in both families.
    if field_idx == (SPECULUM_REGIO_HOURLY_DISTANCE_IDX if regio else CPD.HOD):
        return _text(_hourly_distance_text(value))
    # Placidian sign-coded magnitudes: SA(D/N), MD(M/I), HD(A/D), TH(D/N),
    # AODO(A/D) (customerwnd.py:210-228).
    if not regio and field_idx in (CPD.SA, CPD.MD, CPD.HD, CPD.TH, CPD.AODO):
        if field_idx in (CPD.SA, CPD.TH):
            prefix = "N" if value < 0.0 else "D"
        elif field_idx == CPD.MD:
            prefix = "I" if value < 0.0 else "M"
        else:  # HD, AODO
            prefix = "D" if value < 0.0 else "A"
        return _text(prefix + _dms(value, signed=False, sec=True))
    # Regio ZD carries a Z/N prefix (customerwnd.py:302-305); RMD M/I, RHD A/D
    # (customerwnd.py:317-326).
    if regio and field_idx == CPD.ZD:
        prefix = "N" if value < 0.0 else "Z"
        return _text(prefix + _dms(value, signed=False, sec=True))
    if regio and field_idx == CPD.RMD:
        prefix = "I" if value < 0.0 else "M"
        return _text(prefix + _dms(value, signed=False, sec=True))
    if regio and field_idx == CPD.RHD:
        prefix = "D" if value < 0.0 else "A"
        return _text(prefix + _dms(value, signed=False, sec=True))
    return _text(_dms(value, signed=False, sec=True))


def _user_speculum(chrt, options) -> dict[str, Any]:
    # Port of CustomerWnd (customerwnd.py:17-341) opened via onCustomerSpeculum
    # (morin.py:17537-17562). A 2-column field/value table over the user-defined
    # PD point chrt.cpd (or cpd2), showing only the speculum fields the user has
    # enabled in options.speculums[speculum]. The speculum index (0 Placidian /
    # 1 Regiomontanian) follows options.primarydir (customerwnd.py:28-30).
    source = "morin.py:14289,14634,17537-17562; customerwnd.py:17-341; customerpd.py:7-455; chart.py:603-606"
    speculum = _user_speculum_index(options)
    selected = _user_speculum_selection(options)
    # onCustomerSpeculum gate: at least one speculum column must be selected
    # (morin.py:17546,17559-17562).
    if _table_gate_reason("user_speculum", options, chrt) == "SelectColumn":
        return _unavailable(
            "user_speculum", chrt,
            title=_txt("Cpt", "User Speculum"), source=source,
            reason=_txt("SelectColumn", "Select column"),
        )
    # The user point: cpd preferred, else cpd2 (morin.py:17547-17558). When
    # neither is defined (options.pdcustomer/pdcustomer2 off), wx shows CheckUser.
    cpt = getattr(chrt, "cpd", None)
    if cpt is None:
        cpt = getattr(chrt, "cpd2", None)
    if cpt is None or _table_gate_reason("user_speculum", options, chrt) is not None:
        return _unavailable(
            "user_speculum", chrt,
            title=_txt("Cpt", "User Speculum"), source=source,
            reason=_txt("CheckUser", "Define a user PD point first."),
        )
    regio = speculum == 1
    field_defs = _USER_SPECULUM_REGIO_FIELDS if regio else _USER_SPECULUM_PLACIDIAN_FIELDS
    cols = [
        _column("field", _txt("Cpt", "User Speculum")),
        _column("value", _txt("Value", "Value"), align="right", kind="glyph"),
    ]
    try:
        speculum_values = _speculum_family_values(cpt.speculums, speculum)
    except Exception:
        speculum_values = ()
    rows: list[Row] = []
    # A field's visibility switch sits at its own index (speculum_schema).
    for label_key, field_idx in field_defs:
        if field_idx >= len(selected) or not selected[field_idx]:
            continue
        try:
            value = speculum_values[field_idx]
        except Exception:
            value = 0.0
        rows.append(_row(f"field:{field_idx}", [
            _text(_txt(label_key, label_key)),
            _user_speculum_value_cell(field_idx, value, chrt, options, regio=regio),
        ]))

    payload = _base_payload(
        "user_speculum", chrt, options, cols, rows or _empty(),
        title=_txt("Cpt", "User Speculum"), source=source,
        notes=[_txt("SpeculumNote", "Speculum: %s") % ("Regiomontanian/Campanian" if regio else "Placidian")],
    )
    payload["capabilities"] = {**payload.get("capabilities", {}), "sorting": False}
    return payload


# Aspect name keys (mtexts) in chart.Chart aspect-index order, used by the
# monthly-transit label/aspect cell (transitmwnd.py:249-254).
_TRANSIT_ASPECT_KEYS = (
    "Conjunctio", "Semisextil", "Semiquadrat", "Sextil", "Quintile",
    "Quadrat", "Trigon", "Sesquiquadrat", "Biquintile", "Quinqunx", "Oppositio",
)


def _transit_planet_color(planet_id: int, chrt, options, *, target: bool) -> str | None:
    # Transiting planet colour (transitmwnd.py:510-515): useplanetcolors ->
    # clrindividual[color_index]; else clrperegrin. Target planet colour
    # (transitmwnd.py:587-596): useplanetcolors -> clrindividual[color_index];
    # else Chiron->clrperegrin, otherwise the dignity palette via Chart.dignity.
    try:
        if getattr(options, "useplanetcolors", False):
            idx = common.common.get_planet_color_index(int(planet_id))
            return _rgb_hex(options.clrindividual[idx])
        if not target:
            return _rgb_hex(getattr(options, "clrperegrin", None))
        if int(planet_id) in (astrology.SE_CHIRON, *chart_bodies.APOGEE_IDS):
            return _rgb_hex(getattr(options, "clrperegrin", None))
        return _rgb_hex(chart_dignity_color(chrt, options, int(planet_id)))
    except Exception:
        return _rgb_hex(getattr(options, "clrperegrin", None))


def _transit_is_hidden(tr, options) -> bool:
    # Port of TransitMonthWnd._transit_is_hidden (transitmwnd.py:131-139).
    if getattr(options, "intables", False):
        for body, flag in (
            (astrology.SE_URANUS, chart.Chart.TRANSURANUS),
            (astrology.SE_NEPTUNE, chart.Chart.TRANSNEPTUNE),
            (astrology.SE_PLUTO, chart.Chart.TRANSPLUTO),
        ):
            if not options.transcendental[flag] and tr.objtype != transits.Transit.SIGN and (tr.plt == body or tr.obj == body):
                return True
    if not getattr(options, "showapogee", True):
        if tr.objtype != transits.Transit.SIGN and (tr.plt in chart_bodies.APOGEE_IDS or tr.obj in chart_bodies.APOGEE_IDS):
            return True
    if not getattr(options, "showchiron", True):
        if tr.objtype != transits.Transit.SIGN and (tr.plt == astrology.SE_CHIRON or tr.obj == astrology.SE_CHIRON):
            return True
    return False


def _transit_cell(tr, chrt, options) -> Cell:
    # Port of TransitMonthWnd.drawline transit-cell composition
    # (transitmwnd.py:508-659). Each objtype yields a different run sequence of
    # planet glyph + aspect glyph + target. Glyph runs carry per-run colour.
    runs: list[dict[str, Any]] = []
    plt = int(tr.plt)
    aspect_color = None
    plt_run = {
        "text": common.common.get_planet_glyph(plt),
        "glyph": True,
        "planet": plt,
        "exportText": _planet_export_name(plt),
        "exportSymbolText": common.planet_text_export_mark(plt),
    }
    c = _transit_planet_color(plt, chrt, options, target=False)
    # A transiting planet is peregrine-coloured unless planets have their own
    # colours; its live role follows that colour, not the natal dignity.
    role = _planet_color_role(plt, chrt, options, c)
    if role is None and not getattr(options, "useplanetcolors", False):
        role = "--morinus-peregrin"
    _set_semantic_color(plt_run, c, role)
    runs.append(plt_run)

    def _aspect_run(aspect_idx: int) -> dict[str, Any]:
        run = {
            "text": common.common.Aspects[aspect_idx],
            "glyph": True,
            "exportText": _aspect_export_name(aspect_idx),
            "exportSymbolText": _aspect_export_mark(aspect_idx),
        }
        try:
            col = _rgb_hex(options.clraspect[aspect_idx])
        except Exception:
            col = None
        _set_semantic_color(
            run,
            col,
            aspect_color_role(options, aspect_idx, resolved_color=col),
        )
        return run

    def _target_planet_run(target_id: int) -> dict[str, Any]:
        run = {
            "text": common.common.get_planet_glyph(int(target_id)),
            "glyph": True,
            "planet": int(target_id),
            "exportText": _planet_export_name(target_id),
            "exportSymbolText": common.planet_text_export_mark(target_id),
        }
        col = _transit_planet_color(int(target_id), chrt, options, target=True)
        _set_semantic_color(
            run,
            col,
            _planet_color_role(int(target_id), chrt, options, col),
        )
        return run

    objtype = tr.objtype
    signs = _signs(options)
    rs = ("R", "S")
    if objtype == transits.Transit.ASCMC:
        runs.append(_aspect_run(tr.aspect))
        ascmc_labels = (_txt("Asc", "Asc"), _txt("MC", "MC"))
        runs.append({"text": " " + ascmc_labels[tr.obj] if False else ascmc_labels[tr.obj], "glyph": False})
    elif objtype == transits.Transit.SIGN:
        # Left/right sign indices precomputed in transits.py (sign_left/right);
        # fallback mirrors transitmwnd.py:546-557.
        s_left = getattr(tr, "sign_left", chart.Chart.NONE)
        s_right = getattr(tr, "sign_right", chart.Chart.NONE)
        if s_left == chart.Chart.NONE or s_right == chart.Chart.NONE:
            s2 = tr.obj
            s_left = (s2 + 11) % 12
            s_right = s2
            if getattr(tr, "pltretr", 0):
                s_left = (s2 + 1) % 12
                s_right = s2
        runs.append(_sign_run(options, int(s_left), signs[s_left]))
        runs.append({"text": "|", "glyph": False})
        runs.append(_sign_run(options, int(s_right), signs[s_right]))
    elif objtype == transits.Transit.PLANET:
        runs.append(_aspect_run(tr.aspect))
        runs.append(_target_planet_run(tr.obj))
        if tr.objretr != transits.Transits.NONE:
            runs.append({"text": rs[tr.objretr], "glyph": False})
    elif objtype in (transits.Transit.ANTISCION, transits.Transit.CONTRAANTISCION):
        runs.append(_aspect_run(tr.aspect))
        anti = "CA" if objtype == transits.Transit.CONTRAANTISCION else "A"
        runs.append({"text": anti + " ", "glyph": False})
        runs.append(_target_planet_run(tr.obj))
        if tr.objretr != transits.Transits.NONE:
            runs.append({"text": rs[tr.objretr], "glyph": False})
    elif objtype == transits.Transit.LOF:
        runs.append(_aspect_run(tr.aspect))
        lof_run = {
            "text": common.common.fortune,
            "glyph": True,
            "exportText": _txt("LoF", "Lot of Fortune"),
            "exportSymbolText": common.FORTUNE_TEXT_EXPORT_MARK,
        }
        lof_color = None
        try:
            if getattr(options, "useplanetcolors", False):
                lof_color = _rgb_hex(options.clrindividual[planets.Planets.PLANETS_NUM - 1])
            else:
                lof_color = _rgb_hex(getattr(options, "clrperegrin", None))
        except Exception:
            pass
        _set_semantic_color(
            lof_run,
            lof_color,
            _fortune_color_role(chrt, options, lof_color),
        )
        runs.append(lof_run)
    return {
        "runs": runs,
        "exportText": _plain_text_from_runs(runs),
        "exportSymbolText": _plain_text_from_runs(runs, use_symbols=True),
    }


def _monthly_transits(chrt, options, binding: dict[str, Any] | None = None, *, current_datetime: Any = None) -> dict[str, Any]:
    # Port of the Exact (Monthly) Transits table — onExactTransits
    # (morin.py:17314-17332) + _build_exact_transits_month_rows (morin.py:
    # 16790-16793) + TransitMonthWnd (transitmwnd.py:17-666). Brain computes the
    # transit events for one (year, month) via transits.Transits().month().
    # Columns: Day | default-location civil time | Transit | House.  The exact
    # event tuple and row-action context remain Greenwich/UT.
    source = "morin.py:14293,14622,16790-16793,17314-17332; transits.py:36-401; transitmwnd.py:17-666; transitmframe.py:7-13"
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "monthly_transits", chrt,
            title=_txt("Transits", "Monthly Transits"), source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )
    binding = dict(binding or {})
    # Anchor: binding (year, month) if supplied; else the wall clock, mirroring
    # onCurrentMonth / _exact_transits_reference_datetime defaults
    # (transitmwnd.py:151-153).
    now = datetime.datetime.now()
    try:
        year = int(binding.get("year"))
    except Exception:
        year = now.year
    try:
        month = int(binding.get("month"))
    except Exception:
        month = now.month
    month = max(1, min(12, month))

    display_clock = table_event_clock(options)
    month_start = datetime.date(year, month, 1)
    if month == 12:
        next_month_start = datetime.date(year + 1, 1, 1)
    else:
        next_month_start = datetime.date(year, month + 1, 1)
    month_end = next_month_start - datetime.timedelta(days=1)
    display_offsets = display_clock.offsets_for_range(month_start, month_end)

    source_months = [(year, month)]
    # A positive offset pulls late events from the previous UT month into this
    # local month; a negative offset pulls early events from the next UT month.
    # Load only the needed neighbor, then filter by converted local year/month.
    if any(offset > 0 for offset in display_offsets):
        source_months.insert(0, (year - 1, 12) if month == 1 else (year, month - 1))
    if any(offset < 0 for offset in display_offsets):
        source_months.append((year + 1, 1) if month == 12 else (year, month + 1))

    trans: list[tuple[int, int, Any]] = []
    for source_year, source_month in source_months:
        engine = transits.Transits()
        engine.month(source_year, source_month, chrt)
        trans.extend(
            (source_year, source_month, event)
            for event in list(getattr(engine, "transits", []) or [])
        )
    trans.sort(
        key=lambda item: (
            item[0],
            item[1],
            int(getattr(item[2], "day", 0) or 0),
            float(getattr(item[2], "time", 0.0) or 0.0),
        )
    )

    time_display = display_clock.metadata(
        _txt("Time", "Time"),
        offsets=display_offsets,
    )

    cols = [
        _column("day", _txt("Day", "Day"), align="right"),
        _column("time", time_display["columnLabel"], align="right"),
        _column("transit", _txt("Transit", "Transit"), kind="glyph"),
        _column("house", _txt("House", "House"), align="right"),
    ]
    rows: list[Row] = []
    for source_year, source_month, tr in trans:
        if _transit_is_hidden(tr, options):
            continue
        try:
            day = int(tr.day)
            h, mi, s = util.decToDeg(tr.time)
            utc_tuple = (source_year, source_month, day, int(h), int(mi), int(s))
            display = display_clock.display(utc_tuple)
        except Exception:
            continue
        if display.values[0] != year or display.values[1] != month:
            continue
        time_txt = "%02d:%02d:%02d" % display.values[3:6]
        try:
            house_txt = common.common.Housenames[tr.house]
        except Exception:
            house_txt = ""
        event_iso = None
        try:
            event_iso = datetime.datetime(*utc_tuple).isoformat()
        except Exception:
            event_iso = None
        meta = {
            "eventDate": "%04d-%02d-%02d" % utc_tuple[:3],
            "eventDatetime": event_iso,
            "displayDatetime": display.iso,
            "displayDate": "%04d-%02d-%02d" % display.values[:3],
            "displayTime": display.time_text,
            "displayUtcOffsetMinutes": display.utc_offset_minutes,
            # GMT/Greenwich frame, mirroring the wx open_as_transit/chart
            # time_context (transitmwnd.py:318-326,337-345).
            "timeContext": {
                "zt": chart.Time.GREENWICH, "plus": True, "zh": 0, "zm": 0,
                "daylightsaving": False, "tzid": "", "tzauto": False,
            },
            "rowActions": ["open_transit_for_date", "open_chart_for_date"],
        }
        rows.append(_row(
            "transit:%04d-%02d-%02dT%02d:%02d:%02d:%d" % (*utc_tuple, len(rows)),
            [
                _text(str(display.values[2])),
                _text(time_txt),
                _transit_cell(tr, chrt, options),
                _text(house_txt),
            ],
            meta=meta,
        ))

    month_name = common.common.months[month - 1]
    title = "%s %s" % (
        _txt("Transits", "Transits"),
        dateformat.month_year_text(year, month_name, options, pad_year=False),
    )
    payload = _base_payload(
        "monthly_transits", chrt, options, cols,
        rows or _empty(_txt("NoTransits", "No transits this month")),
        title=title, source=source,
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": False,
        "monthlyTransits": {
            "year": year,
            "month": month,
            "frame": "default_location",
        },
        "timeDisplay": time_display,
        "rowActions": [
            {"id": "open_transit_for_date", "deferred": False},
            {"id": "open_chart_for_date", "deferred": False},
        ],
    }
    return payload


# PrimDirs range tokens -> RANGE constants (primdirsrangedlg radio set,
# morin.py:17653-17661); the angle-dirs handler reuses the PD range popup.
_FIXSTAR_DIRS_RANGE_TOKENS = {
    "25": primdirs.PrimDirs.RANGE25,
    "50": primdirs.PrimDirs.RANGE50,
    "75": primdirs.PrimDirs.RANGE75,
    "100": primdirs.PrimDirs.RANGE100,
    "all": primdirs.PrimDirs.RANGEALL,
}
_FIXSTAR_DIRS_DIRECTION_TOKENS = {
    "direct": primdirs.PrimDirs.DIRECT,
    "converse": primdirs.PrimDirs.CONVERSE,
    "both": primdirs.PrimDirs.BOTHDC,
}


def _fixstar_dirs_age_range(range_token: str) -> tuple[float, float]:
    # Map the PD range constant to a (lo_age, hi_age) window. compute_fixedstar_
    # angle_rows takes (lo, hi) in years; RANGE25/50/75/100 cap the upper age,
    # RANGEALL spans 0..LIMIT (fixstardirs.py:858-862; primdirs range semantics).
    limit = float(getattr(primdirs.PrimDirs, "LIMIT", 100.0))
    caps = {"25": 25.0, "50": 50.0, "75": 75.0, "100": 100.0}
    hi = caps.get(range_token, limit)
    return (0.0, min(hi, limit))


def _fixedstar_angle_directions(chrt, options, binding: dict[str, Any] | None = None) -> dict[str, Any]:
    # Port of the Angular Directions of Fixed Stars table — onFixStarAngleDirs
    # (morin.py:17628-17675) + FixedStarDirsFrame (fixstardirsframe.py) over the
    # wx-free brain fixstardirs.compute_fixedstar_angle_rows. Columns:
    # Age | Prom (star) | D/C | Sig (angle) | Arc | Date.
    source = "morin.py:14287,14641,17628-17675; fixstardirs.py:846-983; fixstardirsframe.py:1-60"
    if getattr(getattr(chrt, "time", None), "bc", False):
        return _unavailable(
            "fixedstar_angle_directions", chrt,
            title=_txt("FixStarAngleDirs", "Angular Directions of Fixed Stars"),
            source=source,
            reason=_txt("NotAvailable", "Not available for BC charts."),
        )
    binding = dict(binding or {})
    range_token = str(binding.get("range") or "all").strip().lower()
    if range_token not in _FIXSTAR_DIRS_RANGE_TOKENS:
        range_token = "all"
    direction_token = str(binding.get("direction") or "both").strip().lower()
    if direction_token not in _FIXSTAR_DIRS_DIRECTION_TOKENS:
        direction_token = "both"
    age_range = _fixstar_dirs_age_range(range_token)
    direction = _FIXSTAR_DIRS_DIRECTION_TOKENS[direction_token]

    try:
        rows_raw = fixstardirs.compute_fixedstar_angle_rows(
            chrt, options, age_range=age_range, direction=direction,
        )
    except Exception as exc:
        return _unavailable(
            "fixedstar_angle_directions", chrt,
            title=_txt("FixStarAngleDirs", "Angular Directions of Fixed Stars"),
            source=source,
            reason=_txt("FixedStarAngleDirsUnavailable", "Fixed-star angle directions unavailable: %s") % exc,
        )
    if not rows_raw:
        return _unavailable(
            "fixedstar_angle_directions", chrt,
            title=_txt("FixStarAngleDirs", "Angular Directions of Fixed Stars"),
            source=source,
            reason=_txt("NoSelFixStars", "No selected fixed stars."),
        )

    cols = [
        _column("age", _txt("Age", "Age"), align="right"),
        _column("prom", _txt("Promissor", "Promissor")),
        _column("dc", _txt("DC", "D/C"), align="center"),
        _column("sig", _txt("SZSignificator", "Significator")),
        _column("arc", _txt("Arc", "Arc"), align="right"),
        _column("date", _txt("Date", "Date")),
    ]
    angle_labels = {
        "ASC": _txt("Asc", "Asc"), "DSC": _txt("Dsc", "Dsc"),
        "MC": _txt("MC", "MC"), "IC": _txt("IC", "IC"),
    }
    rows: list[Row] = []
    for i, r in enumerate(rows_raw):
        arc = float(r.get("arc", 0.0))
        age_years = fixstardirs.arc_to_age_years_naibod(arc)
        sig = str(r.get("sig", ""))
        dc = str(r.get("dc", ""))
        rows.append(_row(
            f"fsd:{i}",
            [
                _text("%.1f" % age_years),
                _text(str(r.get("prom", ""))),
                _text(dc),
                _text(angle_labels.get(sig, sig)),
                _text(_dms(arc)),
                _text(str(r.get("date", ""))),
            ],
            meta={"jd": float(r.get("jd", 0.0)), "dc": dc, "sig": sig},
        ))

    payload = _base_payload(
        "fixedstar_angle_directions", chrt, options, cols, rows or _empty(),
        title=_txt("FixStarAngleDirs", "Angular Directions of Fixed Stars"),
        source=source,
        notes=[_txt("DirRangeNote", "Range: %s") % range_token, _txt("DirDirectionNote", "Direction: %s") % direction_token],
    )
    payload["capabilities"] = {
        **payload.get("capabilities", {}),
        "sorting": True,
        "bindings": {"range": range_token, "direction": direction_token},
        "bindingOptions": {
            "range": [{"value": t, "label": t.upper()} for t in ("25", "50", "75", "100", "all")],
            "direction": [
                {"value": "direct", "label": _txt("Direct", "Direct")},
                {"value": "converse", "label": _txt("Converse", "Converse")},
                {"value": "both", "label": _txt("BothDirections", "Both")},
            ],
        },
    }
    return payload


def _lunar_mansions(chrt, options) -> dict[str, Any]:
    """Academic 28-mansion reference with the chart Moon's current row."""
    mode = getattr(options, "manazil_zodiac", manazil.ZODIAC_AUTO)
    ayan = float(
        getattr(chrt, "ayanamsha_offset", 0.0)
        or getattr(chrt, "ayanamsha", 0.0)
        or 0.0
    )
    try:
        jd = float(chrt.time.jd)
    except (AttributeError, TypeError, ValueError):
        jd = 0.0
    moon = chrt.get_planet_body(astrology.SE_MOON)
    moon_lon = float(moon.data[planets.Planet.LONG]) if moon is not None else 0.0
    frame_lon = manazil.resolve_chart_lon(
        moon_lon,
        mode,
        ayan,
        jd,
        getattr(options, "ayanamsha", 0) != 0,
    )
    current_index, _degree_in, _entry = manazil.mansion_of(frame_lon)

    columns = [
        _column("number", "#", align="right"),
        _column("arabic", _txt("ManzilArabic", "Arabic"), align="right"),
        _column("transliteration", _txt("ManzilTransliteration", "Transliteration")),
        _column("start", _txt("ManzilBoundary", "Boundary"), align="right", kind="glyph"),
        _column("stars", _txt("ManzilStellarIndicators", "Stellar indicators")),
    ]
    rows: list[Row] = []
    for entry in manazil.MANAZIL:
        index = int(entry["index"])
        start = index * manazil.MANZIL_WIDTH
        degrees, minutes, seconds = _rounded_sexagesimal_parts(start, cycle=360)
        sign_index = int(degrees // chart.Chart.SIGN_DEG) % chart.Chart.SIGN_NUM
        start_cell: Cell = {
            "runs": [
                {"text": "%s°%02d'%02d\" " % (str(degrees % chart.Chart.SIGN_DEG).rjust(2), minutes, seconds), "glyph": False},
                _sign_run(options, sign_index),
            ],
            "sortValue": start,
        }
        row = _row(
            "manzil:%d" % (index + 1),
            [
                _text(index + 1, sort_value=index + 1),
                _text(entry["name_ar"], font_role="arabic", direction="rtl"),
                _text(entry["name_translit"]),
                start_cell,
                _text(entry["star"]),
            ],
            meta={
                "index": index + 1,
                # The four quarters of seven mansions: the pane sets a group
                # gap between them (PaneTable groups).
                "group": index // 7 + 1,
                "aliasesAr": list(entry.get("aliases_ar", ())),
                "aliasesTranslit": list(entry.get("aliases_translit", ())),
            },
        )
        if index == current_index:
            row["current"] = True
        rows.append(row)

    payload = _base_payload(
        "lunar_mansions",
        chrt,
        options,
        columns,
        rows,
        title=_txt("LunarMansions", "Lunar Mansions").rstrip(". …"),
        source="manazil.py; classical Arabic manāzil al-qamar nomenclature",
    )
    payload["capabilities"] = {
        **payload["capabilities"],
        "sorting": False,
        "manzilZodiac": mode,
        "currentManzilIndex": current_index + 1,
    }
    payload["manzilScale"] = _manzil_scale(
        chrt, options, mode, ayan, jd, getattr(options, "ayanamsha", 0) != 0, frame_lon,
    )
    return payload


def _manzil_arc_text(deg: float) -> str:
    # An arc in degrees and whole minutes (the Moon line's "in" and "to go").
    total = int(math.floor(max(0.0, deg) * 60.0 + 1e-6))
    return "%d°%02d'" % (total // 60, total % 60)


def _manzil_scale(chrt, options, mode, ayan, jd, chart_is_sidereal, moon_frame_lon) -> dict[str, Any]:
    """The Lunar mansions tile's scale, in the mansion frame (which can differ
    from the chart's: sidereal mansions on a tropical chart): the Moon's
    mansion with the arc into it and the arc left; the seven planets, Asc and
    MC at their place along the 28 mansions (a fraction of the circle from
    the first mansion's start) with their mansion number, in the Speculum's
    cells; and the twelve signs of the mansion frame in their extents."""

    def frame(lon_in_chart: float) -> float:
        return manazil.resolve_chart_lon(lon_in_chart, mode, ayan, jd, chart_is_sidereal)

    moon_index, moon_in, _entry = manazil.mansion_of(moon_frame_lon)
    moon_left = manazil.MANZIL_WIDTH - moon_in
    try:
        moon_cell = _planet_cell(astrology.SE_MOON, chrt, options)
    except Exception:
        moon_cell = _glyph(_planet_glyph(astrology.SE_MOON))

    bodies: list[dict[str, Any]] = []

    def add(body_id: str, kind: str, cell: Cell, lon_in_chart: float) -> None:
        lon = frame(lon_in_chart)
        index, _deg_in, _ = manazil.mansion_of(lon)
        bodies.append({
            "id": body_id,
            "kind": kind,
            "cell": cell,
            "index": index + 1,
            "fraction": (lon % 360.0) / 360.0,
        })

    for pid in range(astrology.SE_SUN, astrology.SE_SATURN + 1):
        body = chrt.get_planet_body(pid) if hasattr(chrt, "get_planet_body") else None
        if body is None:
            continue
        try:
            cell = _planet_cell(pid, chrt, options)
        except Exception:
            cell = _glyph(_planet_glyph(pid))
        add(f"planet:{pid}", "planet", cell, float(body.data[planets.Planet.LONG]))
    try:
        ascmc = chrt.houses.ascmc2
        for body_id, key, label in (("asc", houses.Houses.ASC, "Asc"), ("mc", houses.Houses.MC, "MC")):
            if _point_supported(chrt, body_id):
                add(body_id, "angle", _text(_txt(label, label)), float(ascmc[key][houses.Houses.LON]))
    except Exception:
        pass

    signs = [
        {
            "sign": s,
            "start": s / 12.0,
            "end": (s + 1) / 12.0,
            "cell": {"runs": [_sign_run(options, s)]},
        }
        for s in range(chart.Chart.SIGN_NUM)
    ]
    return {
        "moon": {
            "index": moon_index + 1,
            "cell": moon_cell,
            "degreesIn": moon_in,
            "degreesLeft": moon_left,
            "inText": _manzil_arc_text(moon_in),
            "leftText": _manzil_arc_text(moon_left),
        },
        "bodies": bodies,
        "signs": signs,
    }


# Legacy bottom-pane tables whose right-aligned numbers are padded with figure
# spaces (the Speculum and the postponed Strip/Aspects keep their own paths).
_FIGURE_PADDED_TABLES = frozenset({
    "rise_set", "planetary_hours", "lunar_mansions", "arabic_parts", "misc", "midpoints",
    "speeds", "mundane_positions", "antiscia", "zodpars", "almuten_zodiacal", "almuten_chart",
    "almuten_topical", "fixed_stars", "fixed_stars_aspects", "fixed_stars_parallels",
    "asteroids", "angle_at_birth", "phasis", "paranatellonta", "dodecatemoria",
    "ascensional_times", "planetary_years", "user_speculum", "monthly_transits", "fixedstar_angle_directions",
})
# Leading ASCII-space padding of a number, after an optional sign: "- 5°", " 5°".
_ASCII_NUMBER_PAD = re.compile(r"^([^\d\s]?)( +)(?=\d)")


def _figure_pad_cell(cell: Cell) -> None:
    runs = cell.get("runs")
    holder: dict | None = None
    if isinstance(runs, list) and runs:
        holder = next((run for run in runs if not run.get("glyph")), None)
    elif isinstance(cell.get("text"), str):
        holder = cell
    if holder is None:
        return
    text = str(holder.get("text") or "")
    match = _ASCII_NUMBER_PAD.match(text)
    if match is None:
        return
    if cell.get("exportText") is None:
        cell["exportText"] = text
    holder["text"] = match.group(1) + FIGURE_SPACE * len(match.group(2)) + text[match.end():]


def _tidy_legacy_rows(columns: list[dict], rows: list[Row]) -> None:
    """A cell inherits its column's alignment (a repeat is dropped, a real
    difference kept). Leading spaces of a right-aligned number become U+2007
    FIGURE SPACE (one tabular digit wide) so the digits line up; export text
    keeps ASCII."""
    for row in rows:
        for index, cell in enumerate(row.get("cells", [])):
            column_align = columns[index].get("align") if index < len(columns) else None
            if cell.get("align") == column_align:
                cell.pop("align", None)
            if (cell.get("align") or column_align) == "right":
                _figure_pad_cell(cell)


def _tidy_legacy_payload(payload: dict[str, Any]) -> None:
    _tidy_legacy_rows(payload.get("columns") or [], payload.get("rows") or [])
    for section in payload.get("sections") or []:
        if isinstance(section, dict):
            _tidy_legacy_rows(section.get("columns") or [], section.get("rows") or [])


_TABLE_BUILDERS = {
    "strip": _strip,
    "positions": _positions,
    "pd_positions": _pd_positions,
    "pd_speculum": _pd_positions,
    "aspects": _aspects,
    "rise_set": _rise_set,
    "planetary_hours": _planetary_hours,
    "firdaria": _firdaria,
    "vimshottari": _vimshottari,
    "decennials": _decennials,
    "triplicity_directions": _triplicity_directions,
    "zodiacal_releasing": _zodiacal_releasing,
    "profections_table": _profections_table,
    "eclipses": _eclipses,
    "arabic_parts": _arabic_parts,
    "misc": _misc,
    "midpoints": _midpoints,
    "speeds": _speeds,
    "mundane_positions": _mundane_positions,
    "antiscia": _antiscia,
    "zodpars": _zodpars,
    "almuten_zodiacal": _almuten_zodiacal,
    "almuten_chart": _almuten_chart,
    "almuten_topical": _almuten_topical,
    "fixed_stars": _fixed_stars,
    "fixed_stars_aspects": _fixed_star_aspects,
    "fixed_stars_parallels": _fixed_star_parallels,
    "asteroids": _asteroids,
    "angle_at_birth": _angle_at_birth,
    "phasis": _phasis,
    "paranatellonta": _paranatellonta,
    "dodecatemoria": _dodecatemoria,
    "ascensional_times": _ascensional_times,
    "planetary_years": _planetary_years,
    "user_speculum": _user_speculum,
    "monthly_transits": _monthly_transits,
    "fixedstar_angle_directions": _fixedstar_angle_directions,
    "lunar_mansions": _lunar_mansions,
}


# The optional chart tables each builder reads (chart.Chart.OPTIONAL_FEATURES).
# A stepped or derived chart is cast lean, without them; the table builds
# what it reads on that chart, so its rows are the current moment's, never an
# empty or vanished table after a step.
_TABLE_OPTIONAL_FEATURES: dict[str, tuple[str, ...]] = {
    "almuten_chart": ("almutens",),
    "almuten_topical": ("almutens",),
    "almuten_zodiacal": ("almutens",),
    "antiscia": ("antiscia",),
    "arabic_parts": ("lots",),
    "dodecatemoria": ("antiscia",),
    "fixed_stars": ("fixstars",),
    "fixed_stars_aspects": ("fixstars",),
    "fixed_stars_parallels": ("fixstars",),
    "midpoints": ("midpoints",),
    "misc": ("syzygy",),
    "monthly_transits": ("antiscia",),
    "mundane_positions": ("munfortune",),
    "paranatellonta": ("fixstars",),
    "planetary_hours": ("ph",),
    "rise_set": ("riseset",),
    "user_speculum": ("cpd",),
    "zodpars": ("zodpars",),
}


def _materialize_table_features(table_id: str, chrt) -> None:
    features = _TABLE_OPTIONAL_FEATURES.get(table_id)
    materialize = getattr(chrt, "materializeOptional", None)
    if features and callable(materialize):
        materialize(features)


TABLES: dict[str, TableDef] = {
    table_id: TableDef(entry.table_id, entry.title, entry.source, _TABLE_BUILDERS[table_id])
    for table_id, entry in TABLE_CATALOG.items()
    if table_id in _TABLE_BUILDERS
}


class TablesService:
    def table_ids(self) -> list[str]:
        return sorted(TABLES)

    def payload_for_chart(
        self,
        table_id: str,
        chrt,
        *,
        binding: dict[str, Any] | None = None,
        current_datetime: Any = None,
        chart_anchor_datetime: Any = None,
        include_temporal: bool = False,
    ) -> dict[str, Any]:
        spec = TABLES.get(str(table_id or ""))
        if spec is None:
            raise ValueError(f"unsupported table id {table_id!r}")
        # Table builders receive a presentation-only palette adapter. The
        # chart and canonical options retain their original calculation state.
        options = effective_display_options(chart_snapshot_service.options)
        if spec.table_id == "vimshottari" or spec.table_id in TIME_LORD_SHARED_BINDING_OPTIONS:
            binding = time_lord_effective_binding(spec.table_id, chart_snapshot_service.options, binding)
        untimed_reason = _untimed_table_reason(spec.table_id, chrt)
        try:
            if untimed_reason is None:
                _materialize_table_features(spec.table_id, chrt)
            if untimed_reason is not None:
                payload = _untimed_unavailable(
                    spec.table_id, chrt, title=spec.title, source=spec.source, reason=untimed_reason,
                )
            elif spec.table_id == "angle_at_birth":
                payload = _angle_at_birth(chrt, options, binding=binding)
            elif spec.table_id == "firdaria":
                payload = _firdaria(chrt, options, binding=binding, current_datetime=current_datetime)
            elif spec.table_id == "vimshottari":
                payload = _vimshottari(chrt, options, binding=binding, current_datetime=current_datetime)
            elif spec.table_id == "decennials":
                payload = _decennials(chrt, options, binding=binding, current_datetime=current_datetime)
            elif spec.table_id == "triplicity_directions":
                payload = _triplicity_directions(chrt, options, binding=binding, current_datetime=current_datetime)
            elif spec.table_id == "zodiacal_releasing":
                payload = _zodiacal_releasing(chrt, options, binding=binding, current_datetime=current_datetime)
            elif spec.table_id == "profections_table":
                payload = _profections_table(chrt, options, binding=binding, current_datetime=current_datetime)
            elif spec.table_id == "eclipses":
                payload = _eclipses(
                    chrt,
                    options,
                    binding=binding,
                    current_datetime=current_datetime,
                    chart_anchor_datetime=chart_anchor_datetime,
                )
            elif spec.table_id == "almuten_topical":
                payload = _almuten_topical(chrt, options, binding=binding)
            elif spec.table_id == "monthly_transits":
                payload = _monthly_transits(chrt, options, binding=binding, current_datetime=current_datetime)
            elif spec.table_id in ("pd_positions", "pd_speculum"):
                payload = _pd_positions(chrt, options, binding=binding, table_id=spec.table_id)
            elif spec.table_id == "fixedstar_angle_directions":
                payload = _fixedstar_angle_directions(chrt, options, binding=binding)
            else:
                payload = spec.builder(chrt, options)
        except Exception as exc:
            payload = _unavailable(spec.table_id, chrt, title=spec.title, source=spec.source, reason=f"{spec.title} unavailable: {exc}")
        if not payload.get("unavailable") and not _point_supported(chrt, "house"):
            payload = _omit_house_columns(payload)
        if not payload.get("unavailable") and spec.table_id in _FIGURE_PADDED_TABLES:
            _tidy_legacy_payload(payload)
        if not include_temporal:
            for row in payload.get("rows", ()):
                if isinstance(row, dict):
                    row.pop("temporal", None)
        payload.setdefault("tableId", spec.table_id)
        payload.setdefault("title", spec.title)
        # Stable i18n key for the catalog title; the frontend renders it from the
        # shared catalog (table.<id>), falling back to the English `title`.
        payload.setdefault("titleKey", f"table.{spec.table_id}")
        payload.setdefault("source", spec.source)
        return payload


tables_service = TablesService()
