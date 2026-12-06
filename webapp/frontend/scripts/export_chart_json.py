#!/usr/bin/env python3
# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

import argparse
import datetime as dt
from functools import lru_cache
import json
import logging
import math
from engine.dignity_display import minor_dignity_palette
import os
import subprocess
import sys
import time
import unicodedata
from pathlib import Path


REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from webapp.daemon.wheel_composition import effective_composition, resolve_display_rings

import astrology
import build_info
import chart as chart_mod
import chart_context_view
import chartfile
import dateformat
import eclipses
import note_storage
from engine import chart_factory, harmonic_chart, orb_policy, void_of_course
import common
import fixstars
import fortune
import horfileio
import houses
import hours
import interchartaspects
import lordofyear
import mtexts
import options
import planets
import radixsignals
import symbolic_time
import untimed_chart
import util
from aries.ui import tokens as _tokens


logger = logging.getLogger(__name__)


DEFAULT_SOURCE = Path(note_storage.startup_chart_collection_path())

PLANET_ID_MAP = {
    astrology.SE_SUN: "sun",
    astrology.SE_MOON: "moon",
    astrology.SE_MERCURY: "mercury",
    astrology.SE_VENUS: "venus",
    astrology.SE_MARS: "mars",
    astrology.SE_JUPITER: "jupiter",
    astrology.SE_SATURN: "saturn",
    astrology.SE_URANUS: "uranus",
    astrology.SE_NEPTUNE: "neptune",
    astrology.SE_PLUTO: "pluto",
    astrology.SE_MEAN_NODE: "nnode",
    astrology.SE_TRUE_NODE: "snode",
    astrology.SE_CHIRON: "chiron",
    astrology.SE_MEAN_APOG: "apogee",
    astrology.SE_OSCU_APOG: "apogee",
}

# se_id -> mtexts key for outer-ring planet-source labels. Resolved at CALL time
# (not captured at import) so the label follows the active mtexts language. The
# North node ("NorthNode") is keyed; the mean/true "South Node" variant has no
# mtexts key, so it keeps its English literal (per-item fallback, not invented).
_PLANET_LABEL_KEYS = {
    astrology.SE_SUN: "Sun",
    astrology.SE_MOON: "Moon",
    astrology.SE_MERCURY: "Mercury",
    astrology.SE_VENUS: "Venus",
    astrology.SE_MARS: "Mars",
    astrology.SE_JUPITER: "Jupiter",
    astrology.SE_SATURN: "Saturn",
    astrology.SE_URANUS: "Uranus",
    astrology.SE_NEPTUNE: "Neptune",
    astrology.SE_PLUTO: "Pluto",
    astrology.SE_MEAN_NODE: "NorthNode",
    astrology.SE_MEAN_APOG: "Apogee",
    astrology.SE_OSCU_APOG: "Apogee",
}
_PLANET_LABEL_ENGLISH_FALLBACK = {
    astrology.SE_TRUE_NODE: "South Node",  # no mtexts key; stays English by design
}


def planet_display_label(se_id, opts=None):
    """Human-facing planet label for rendered secondary-ring source points.

    ``PLANET_ID_MAP`` is intentionally lowercase and machine-stable. Outer-ring
    overlays such as dodecatemoria need the same display names as planet hover
    flags, so keep that translation separate. Labels resolve against the active
    mtexts language on every call — never cached at import.
    """
    se_id = int(se_id)
    key = _PLANET_LABEL_KEYS.get(se_id)
    label = mtexts.txts.get(key) if key else None
    if not label:
        label = _PLANET_LABEL_ENGLISH_FALLBACK.get(se_id)
    if label:
        if se_id in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not bool(getattr(opts, "meannode", True)):
            return f"{label} (T)"
        return label
    try:
        name = common.common.get_planet_name(se_id)
        if name:
            return name
    except Exception:
        pass
    fallback = PLANET_ID_MAP.get(se_id, str(se_id))
    return fallback.replace("_", " ").title()


def overlay_source_display_label(se_id, family, opts=None):
    label = planet_display_label(se_id, opts)
    return overlay_list_display_label(label, family)


def overlay_list_display_label(label, family):
    if family == "dodecatemoria":
        return f"{label} {mtexts.txts.get('Dodeca12thMark', '(12th)')}"
    return label


def ring_item_display_marker(item):
    """Return the compact semantic qualifier shared by Search and sidebar lists."""
    family = str((item or {}).get("family") or "")
    if family == "antiscia":
        return "(A)"
    if family == "contra_antiscia":
        return "CA"
    if family == "dodecatemoria":
        return str(mtexts.txts.get("Dodeca12thMark", "(12th)"))
    return ""


def ring_item_display_segments(item):
    """Preserve composite glyph runs for point families that have no single glyph."""
    if str((item or {}).get("family") or "") != "midpoint":
        return []
    segments = []
    for segment in (item or {}).get("segments") or ():
        if not isinstance(segment, dict):
            continue
        text = str(segment.get("text") or "")
        kind = str(segment.get("kind") or "text")
        if not text or kind not in ("text", "planet", "glyph"):
            continue
        out = {"text": text, "kind": kind}
        if "seId" in segment:
            try:
                out["seId"] = int(segment.get("seId"))
            except (TypeError, ValueError):
                pass
        segments.append(out)
    return segments


DIGNITY_MAP = {
    chart_mod.Chart.DOMICIL: "domicil",
    chart_mod.Chart.EXIL: "exil",
    chart_mod.Chart.EXAL: "exal",
    chart_mod.Chart.CASUS: "casus",
    chart_mod.Chart.PEREGRIN: "peregrin",
}

# Engine chart-type constants (chart.py:427-439) → stable skin kind strings.
# All ten types are mapped so meta.kind reports the real derived-chart kind
# instead of silently collapsing to "radix" (the view label still comes from
# mtexts.typeList; this is the machine-readable kind).
KIND_MAP = {
    chart_mod.Chart.RADIX: "radix",
    chart_mod.Chart.HORARY: "horary",
    chart_mod.Chart.TRANSIT: "transit",
    chart_mod.Chart.SOLAR: "solar-return",
    chart_mod.Chart.LUNAR: "lunar-return",
    chart_mod.Chart.REVOLUTION: "revolution",
    chart_mod.Chart.PROFECTION: "profection",
    chart_mod.Chart.PDINCHART: "primary-direction",
    chart_mod.Chart.COMPOSITE: "composite",
    chart_mod.Chart.RELATIONSHIP: "relationship",
}

# House-system code -> mtexts key. Resolved at CALL time via hsystem_label() so
# the line follows the active language; a module-level dict of mtexts.txts[...]
# values would freeze at the import-time language and never switch.
_HSYSTEM_KEYS = {
    "P": "HSPlacidus", "K": "HSKoch", "R": "HSRegiomontanus", "C": "HSCampanus",
    "E": "HSEqual", "W": "HSWholeSign", "F": "HSFortuneWholeSign", "X": "HSAxial", "Q": "HSTrueAscendant", "M": "HSMorinus",
    "H": "HSHorizontal", "T": "HSPagePolich", "B": "HSAlcabitus", "O": "HSPorphyrius",
    "N": "HSNoHouses",
    "Z": "HSNoHouses",
}
_HSYSTEM_FALLBACKS = {
    "Q": "True Ascendant",
    "N": "Angles only",
    "Z": "None (15° Aries left)",
}


def hsystem_label(code) -> str:
    key = _HSYSTEM_KEYS.get(str(code))
    if not key:
        return str(code)
    default = _HSYSTEM_FALLBACKS.get(str(code), str(code))
    return str(mtexts.txts.get(key, default))


# UI index -> (mtexts key, English fallback). Uses the ABBREVIATED (…2-suffixed)
# ayanamsha keys the compact house-system overlay line wants — deliberately NOT
# mtexts.ayanamshalist, whose long names ("Galactic Center (Gil Brand)") are for
# the settings menu. Same UI-index order as mtexts.ayanamshalist / graphchart.py.
_AYANAMSHA_KEYS = {
    0: ("None", None), 1: ("FaganBradley", None), 2: ("Lahiri", None),
    3: ("TrueChitra", "True Chitra"), 4: ("Krishnamurti", None), 5: ("Raman", None),
    6: ("Yukteshwar", None), 7: ("Deluce", None), 8: ("JNBhasin", None),
    9: ("Ushashashi", None), 10: ("DjwhalKhul", None), 11: ("GalacticCenter0Sag2", None),
    12: ("GalacticGilBrand2", "Gil Brand"), 13: ("Aldebaran15Tau2", None),
    14: ("BabylonianKuglerI2", None), 15: ("BabylonianKuglerII2", None),
    16: ("BabylonianKuglerIII2", None), 17: ("BabylonianHuber2", None),
    18: ("BabylonianMercier2", None), 19: ("Hipparchos", None), 20: ("Sassanian", None),
    21: ("J2000", None), 22: ("J1900", None), 23: ("B1950", None),
    24: ("DhruvaWilhelm", "Dhruva/Galactic Center (Wilhelm)"),
}


def ayanamsha_label(index) -> str:
    """Abbreviated ayanamsha label for the given UI index, resolved against the
    active mtexts language on every call (never captured at import)."""
    try:
        i = int(index)
    except (TypeError, ValueError):
        return ""
    entry = _AYANAMSHA_KEYS.get(i)
    if not entry:
        return ""
    key, fallback = entry
    return str(mtexts.txts.get(key, fallback if fallback is not None else key))


OUTER_RING_MODE_MAP = {
    options.Options.NONE: "none",
    options.Options.FIXSTARS: "fixstars",
    options.Options.ASTEROIDS: "asteroids",
    options.Options.MIDPOINTS: "midpoints",
    options.Options.HYBRID_HITS: "hybrid_hits",
    options.Options.ANTIS: "antiscia",
    options.Options.DODECATEMORIA: "dodecatemoria",
    options.Options.CANTIS: "contra_antiscia",
    options.Options.ARABICPARTS: "arabic_parts",
}

# Outer-ring families that belong to the comparison chart in a bi- or
# multi-wheel: its own Lots, asteroids and projections of its own points.
# Fixed stars, midpoints and hybrid hits stay with the radix.
COMPARISON_RING_MODES = frozenset((
    "arabic_parts", "asteroids", "antiscia", "contra_antiscia", "dodecatemoria",
))


def init_environment():
    common.ensure_swe_ready()
    opts = options.Options()
    opts.load()
    from webapp.daemon.release_languages import release_langid
    opts.langid = release_langid(getattr(opts, 'langid', 0))
    activate_language(getattr(opts, 'langid', 0))
    common.common = common.Common()
    common.common.update(opts)
    return opts


def activate_language(langid):
    """Bind mtexts' active string tables to the saved language.

    The wx app did this once at startup (morinus.py:239 mtexts.setLang). The
    daemon never called it, so every mtexts-sourced label the daemon serves
    (planet/house/aspect/part names, table headers, chart-type names, ...) was
    frozen at the English import-time default regardless of options.langid.
    Invalid ids fall back to English rather than raising. Catalog activation
    failures are logged and return the language that is actually active, so a
    broken packaged catalog cannot degrade to English invisibly."""
    requested_langid = langid
    try:
        langid = int(langid or 0)
    except (TypeError, ValueError):
        logger.warning("Invalid language id %r; activating English", requested_langid)
        langid = 0
    if langid not in getattr(mtexts, 'langs', {0: None}):
        logger.warning("Unsupported language id %r; activating English", langid)
        langid = 0
    active_langid = langid
    try:
        mtexts.setLang(langid)
    except Exception:
        logger.exception(
            "Failed to activate language id %d; falling back to English",
            langid,
        )
        if langid == 0:
            raise
        active_langid = 0
        try:
            mtexts.setLang(0)
        except Exception:
            logger.exception("Failed to activate the English localization fallback")
            raise
    # mtexts.setLang rebinds mtexts globals, but common.common captured its
    # month/day tables by value at construction — rebuild them so dates follow
    # the language on a LIVE switch too (not just at boot).
    if getattr(common, 'common', None) is not None:
        try:
            common.common.reload_language_tables()
        except Exception:
            logger.exception(
                "Language id %d activated, but cached calendar tables could not be reloaded",
                active_langid,
            )
    return active_langid


def css_rgb(value):
    r, g, b = [int(v) for v in value]
    return f"rgb({r},{g},{b})"


def surveil_accent_rgb(opts):
    """Warm surveil/paran accent, picked by background luminance exactly as
    graphchart.drawSurveilMarks does (tokens.SURVEIL_ACCENT_*_RGB)."""
    bg = getattr(opts, "clrbackground", None)
    try:
        is_dark = (int(bg[0]) + int(bg[1]) + int(bg[2])) / 3 < 128
    except Exception:
        is_dark = False
    return _tokens.SURVEIL_ACCENT_DARK_RGB if is_dark else _tokens.SURVEIL_ACCENT_LIGHT_RGB


def parse_args():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", default=str(DEFAULT_SOURCE))
    parser.add_argument("--name", default="Morinus")
    parser.add_argument("--record-index", type=int, default=None)
    parser.add_argument("--comparison-name", default=None)
    parser.add_argument("--comparison-record-index", type=int, default=None)
    parser.add_argument("--radix-name", default=None)
    parser.add_argument("--radix-record-index", type=int, default=None)
    parser.add_argument("--anchor-name", default=None)
    parser.add_argument("--anchor-record-index", type=int, default=None)
    parser.add_argument("--overlay-render-mode", default="full", choices=("full", "step_fast", "deferred"))
    return parser.parse_args()


def load_chart(source_path, opts, name=None, record_index=None):
    path = Path(source_path)
    if path.suffix.lower() == ".jsonl":
        if record_index is not None:
            record = chartfile.read_jsonl_record(str(path), record_index)
            return chart_factory.chart_from_record(record, opts), record_index
        records = chartfile.read_jsonl(str(path))
        if name:
            for idx, record in enumerate(records):
                if record.get("name") == name:
                    return chart_factory.chart_from_record(record, opts), idx
            raise SystemExit(f'Chart "{name}" not found in {path}')
        idx = record_index if record_index is not None else 0
        return chart_factory.chart_from_record(records[idx], opts), idx
    return horfileio.read_chart(str(path), opts, record_index=record_index), record_index


def chart_datetime_tuple(chrt):
    return (
        chrt.time.origyear,
        chrt.time.origmonth,
        chrt.time.origday,
        chrt.time.hour,
        chrt.time.minute,
        chrt.time.second,
    )


def format_chart_datetime(chrt):
    yv, mv, dv, hv, miv, sv = [int(v) for v in chart_datetime_tuple(chrt)]
    try:
        month_name = common.common.months_day[mv - 1]
    except Exception:
        month_name = str(mv).zfill(2)
    date_txt = dateformat.date_text_named_month(
        yv, month_name, dv, getattr(chrt, "options", None), bc=chrt.time.bc)

    ztxt = ""
    if chrt.time.zt == chart_mod.Time.ZONE:
        ztxt = mtexts.txts["ZN"]
    elif chrt.time.zt in (chart_mod.Time.LOCALMEAN, chart_mod.Time.LOCALAPPARENT):
        ztxt = mtexts.txts["LC"]

    time_txt = f"{str(hv).zfill(2)}:{str(miv).zfill(2)}:{str(sv).zfill(2)}"
    if ztxt:
        time_txt = f"{time_txt}, {ztxt}"
    return date_txt, time_txt


def format_datetime_tuple(dt_tuple, bc=False, options=None):
    """Format a raw ``(y, m, d, h, mi, s)`` real-datetime tuple in the SAME
    active display-date convention as ``format_chart_datetime`` — used for the
    SIGNIFIED real date of a progression (which has no chart object of its own;
    the displayed chart is the progressed/ephemeris one). Returns
    (date_txt, time_txt)."""
    yv, mv, dv, hv, miv, sv = [int(v) for v in tuple(dt_tuple)[:6]]
    try:
        month_name = common.common.months_day[mv - 1]
    except Exception:
        month_name = str(mv).zfill(2)
    date_txt = dateformat.date_text_named_month(yv, month_name, dv, options, bc=bc)
    time_txt = f"{str(hv).zfill(2)}:{str(miv).zfill(2)}:{str(sv).zfill(2)}"
    return date_txt, time_txt


def format_numeric_date_tuple(dt_tuple, bc=False, options=None):
    """Compact numeric date for dense chart metadata such as multi-wheel corners."""
    yv, mv, dv = [int(v) for v in tuple(dt_tuple)[:3]]
    return dateformat.date_text(yv, mv, dv, options, bc=bc)


def compact_time_display(time_display):
    """Drop seconds from a formatted clock while retaining its zone marker."""
    clock, separator, suffix = str(time_display or "").partition(",")
    parts = clock.strip().split(":")
    compact_clock = ":".join(parts[:2]) if len(parts) >= 2 else clock.strip()
    return (
        f"{compact_clock}, {suffix.strip()}"
        if separator and suffix.strip()
        else compact_clock
    )


def display_tuple_iso(dt_tuple):
    try:
        yv, mv, dv, hv, miv, sv = [int(v) for v in tuple(dt_tuple)[:6]]
        return dt.datetime(yv, mv, dv, hv, miv, sv).isoformat()
    except Exception:
        return None


def sync_center_information_metadata(meta, view_label=None):
    """Keep centre information on the same daemon display labels as normal overlays."""
    if not isinstance(meta, dict):
        return
    if meta.get("kind") == "composite":
        return
    lines = meta.get("centerLines")
    if not isinstance(lines, list) or len(lines) < 2:
        return
    lines[0] = meta.get("dateDisplay", lines[0])
    lines[1] = meta.get("timeDisplay", lines[1])
    if view_label and len(lines) > 5:
        lines[5] = str(view_label)


def apply_display_datetime_to_chart_payload(chart_payload, display_dt, bc=False, options=None):
    """Replace visible chart metadata with the session's local display time.

    The footer/status fields intentionally stay sourced from the chart's real
    ``Time`` object, so UT remains visible there for sanity checking.
    """
    if not isinstance(chart_payload, dict) or display_dt is None:
        return
    meta = chart_payload.get("meta")
    if not isinstance(meta, dict):
        return
    try:
        date_display, time_display = format_datetime_tuple(display_dt, bc=bc, options=options)
        numeric_date_display = format_numeric_date_tuple(display_dt, bc=bc, options=options)
    except Exception:
        return
    meta["dateDisplay"] = date_display
    meta["numericDateDisplay"] = numeric_date_display
    meta["timeDisplay"] = time_display
    meta["compactTimeDisplay"] = compact_time_display(time_display)
    meta["anchorDisplay"] = f"{date_display} {time_display}"
    sync_center_information_metadata(meta)
    iso = display_tuple_iso(display_dt)
    if iso is not None:
        meta["datetime"] = iso


def format_coord_pair(place):
    dir_lon = mtexts.txts["E"] if place.east else mtexts.txts["W"]
    dir_lat = mtexts.txts["N"] if place.north else mtexts.txts["S"]
    lon_txt = f"{str(place.deglon).zfill(2)}°{str(place.minlon).zfill(2)}'{dir_lon}"
    lat_txt = f"{str(place.deglat).zfill(2)}°{str(place.minlat).zfill(2)}'{dir_lat}"
    return lon_txt, lat_txt


def format_status_datetime(chrt):
    date_txt, _time_txt = format_chart_datetime(chrt)
    t = chrt.time
    label = ""
    if t.zt == chart_mod.Time.ZONE:
        label = mtexts.txts["ZN"]
    elif t.zt == chart_mod.Time.GREENWICH:
        label = mtexts.txts["UT"]
    elif t.zt in (chart_mod.Time.LOCALMEAN, chart_mod.Time.LOCALAPPARENT):
        label = mtexts.txts["LC"]

    base = f"{date_txt}, {str(t.hour).zfill(2)}:{str(t.minute).zfill(2)}"
    if label:
        base += label

    if t.zt == chart_mod.Time.ZONE:
        sign = "+" if t.plus else "-"
        base += f" UTC{sign}{int(t.zh):02d}"
        if int(getattr(t, "zm", 0)):
            base += f":{int(t.zm):02d}"
        base += " DST" if t.daylightsaving else " STD"
    if t.cal == chart_mod.Time.JULIAN:
        base += f" · {mtexts.txts.get('Julian', 'Julian')}"
    return base


def format_runtime_title_parts(chrt, opts):
    if chrt.htype == chart_mod.Chart.COMPOSITE:
        return "", "", mtexts.txts["Composite"]
    now = dt.datetime.now()
    calflag = symbolic_time._calflag_from_chart(chrt)
    runtime_dt = (now.year, now.month, now.day, now.hour, now.minute, now.second)
    runtime_txt = chart_context_view._compact_context_datetime_text(
        runtime_dt,
        calflag,
        show_seconds=getattr(opts, "showseconds", True),
        options=opts,
    )
    ut_disp = float(now.hour) + float(now.minute) / 60.0 + float(now.second) / 3600.0
    disp_jd = astrology.swe_julday(now.year, now.month, now.day, ut_disp, calflag)
    age_years = max(0.0, (disp_jd - float(chrt.time.jd)) / 365.2425)
    view_label = KIND_MAP.get(chrt.htype, "radix").replace("-", " ").title()
    try:
        view_label = mtexts.typeList[chrt.htype]
    except Exception:
        pass
    if getattr(chrt, "_composite_variant", None) == "davison":
        view_label = mtexts.txts["Davison"]
    return runtime_txt, f"{mtexts.txts.get('Age', 'Age')}: {age_years:.2f}y", view_label


def chart_identity_lines(chrt):
    """Format a complete chart identity without constructing/exporting charts."""
    date_text, time_text = format_chart_datetime(chrt)
    lon_text, lat_text = format_coord_pair(chrt.place)
    return [
        str(chrt.name or "").strip(),
        date_text,
        time_text,
        str(chrt.place.place or ""),
        f"{lon_text}, {lat_text}",
    ]


def relationship_corner_lines(participants):
    """Format two complete source identities without constructing/exporting charts."""
    if len(participants) != 2:
        return None

    return {
        "topLeft": chart_identity_lines(participants[0]),
        "bottomLeft": chart_identity_lines(participants[1]),
        "pairedParticipants": True,
    }


def composite_corner_lines(chrt):
    """Midpoints show source identities; Davison shows its own real chart."""
    if getattr(chrt, "_composite_variant", None) == "davison":
        return {"topLeft": chart_identity_lines(chrt), "bottomLeft": [], "singleChart": True}
    pair = getattr(chrt, "_composite_source_pair", None)
    if isinstance(pair, (list, tuple)) and len(pair) == 2:
        return relationship_corner_lines(pair)
    if getattr(chrt, "notes", "") != "Composite chart":
        return None
    pair = getattr(chrt, "_composite_source_pair", None)
    names = []
    if isinstance(pair, (list, tuple)) and len(pair) >= 2:
        names = [
            str(getattr(participant, "name", "") or "").strip()
            for participant in pair[:2]
        ]
        names = [name for name in names if name]
    if not names:
        name = str(getattr(chrt, "name", "") or "").strip()
        if " • Composite" in name:
            name = name.split(" • Composite", 1)[0]
        elif " Composite" in name:
            name = name.split(" Composite", 1)[0]
        for sep in (" + ", " - "):
            if sep in name:
                names = [part.strip() for part in name.split(sep, 1) if part.strip()]
                break
        if not names:
            names = [name or "Composite"]
    return {
        "topLeft": names[:2],
        "bottomLeft": [
            str(mtexts.txts.get("Composite", "Composite")),
            "(%s)" % mtexts.txts.get("Midpoints", "Midpoints"),
        ],
    }


def iso_datetime_with_offset(chrt):
    tzinfo = None
    if chrt.time.zt == chart_mod.Time.ZONE:
        total_minutes = int(chrt.time.zh) * 60 + int(getattr(chrt.time, "zm", 0))
        if not chrt.time.plus:
            total_minutes *= -1
        # zh/zm hold the standard offset; Time applies DST as one extra hour,
        # so the civil clock's actual UTC offset includes it.
        if getattr(chrt.time, "daylightsaving", False):
            total_minutes += 60
        tzinfo = dt.timezone(dt.timedelta(minutes=total_minutes))
    return dt.datetime(
        int(chrt.time.origyear),
        int(chrt.time.origmonth),
        int(chrt.time.origday),
        int(chrt.time.hour),
        int(chrt.time.minute),
        int(chrt.time.second),
        tzinfo=tzinfo,
    ).isoformat()


def floor_deg_min_in_sign(lon):
    """Resolved degree/minute within sign (floor) — daemon-side port of the
    renderer's floorDegMinInSign so the skin only prints the strings."""
    sign_deg = (((float(lon) % 360.0) + 360.0) % 360.0) % 30.0
    deg = int(sign_deg)
    minute = int((sign_deg - deg) * 60.0)
    return deg, minute


def deg_min_payload(lon):
    deg, minute = floor_deg_min_in_sign(lon)
    return {"degText": str(deg), "minText": str(minute).zfill(2)}


def _point_supported(chrt, family):
    """The one untimed rule for a point family of *chrt* (untimed_chart).

    Asked per chart: a transit or return ring keeps its own angles while an
    untimed radix (or a chart derived from it) omits angles, Vertex, Fortune,
    Lots, house cusps and house positions."""
    return untimed_chart.point_unsupported_reason(chrt, family) is None


def _moon_day_range_option(chrt):
    """``{"moonDayRange": {"start", "end"}}`` for an own untimed chart, else
    ``{}`` (the key is omitted, never null)."""
    span = untimed_chart.moon_day_range(chrt)
    if span is None:
        return {}
    return {"moonDayRange": {"start": span[0], "end": span[1]}}


def _house_number(chrt, lon):
    """1-based house of *lon*, or None when unknown or unsupported."""
    if not _point_supported(chrt, "house"):
        return None
    try:
        house_idx = chrt.houses.getHousePos(
            lon,
            chrt.options,
            useorbs=bool(getattr(chrt.options, "traditionalaspects", False)),
        )
        return int(house_idx) + 1
    except Exception:
        return None


def wheel_planet_ids(chrt, point_options=None):
    """The bodies the wheel draws for *chrt*: the one visibility decision."""
    return (
        chrt.get_visible_aspect_planet_ids(include_chiron=True)
        if point_options is None else common.get_visible_chart_planet_ids(
            chrt, point_options, include_descnode=True, include_chiron=True
        )
    )


def wheel_shows_fortune(chrt):
    """Whether the wheel draws the Lot of Fortune for *chrt*."""
    return bool(
        getattr(chrt.options, "showlof", True)
        and getattr(chrt, "fortune", None) is not None
        and _point_supported(chrt, "fortune")
    )


def export_planets(chrt, *, point_options=None, planet_ids=None):
    from webapp.daemon import inspector_service
    from webapp.daemon.display_palette import minor_dignity_display_facts

    if planet_ids is None:
        planet_ids = wheel_planet_ids(chrt, point_options)
    houses_supported = _point_supported(chrt, "house")
    data = []
    for pid in planet_ids:
        body = chrt.get_planet_body(pid)
        if body is None:
            continue
        planet_data = body.data
        try:
            dignity = DIGNITY_MAP.get(chrt.dignity(pid), "peregrin")
        except Exception:
            dignity = "peregrin"
        house_num = _house_number(chrt, planet_data[0]) if houses_supported else None
        speed_lon = float(planet_data[3])
        # Resolved color/glyph/motion straight from the canonical daemon helpers
        # so the skin renders values rather than re-deriving them.
        #
        # `motion` carries the desktop retrograde-marker text exactly as
        # graphchart.py:2162-2168 / :2275-2280 resolve it: the station marker
        # ('SR' station-retrograde / 'SD' station-direct) WINS when
        # radixsignals.get_station_marker reports one within ±1 day, otherwise
        # the basic motion 'R'/'S' (or ''). So the SR/SD station distinction is
        # already part of this field — _motion_marker returns the station code
        # verbatim (inspector_service.py:130-145, radixsignals.get_station_marker
        # returns 'SR'/'SD'). No separate station field is emitted.
        color = css_rgb(inspector_service._body_colour(chrt, pid, chrt.options))
        glyph = common.common.get_planet_glyph(int(pid))
        motion = inspector_service._motion_marker(chrt, pid, speed_lon, point_options or chrt.options, False)
        entry = {
            "id": PLANET_ID_MAP[pid],
            "seId": int(pid),
            "longitude": float(planet_data[0]),
            "latitude": float(planet_data[1]),
            "speed": speed_lon,
            "house": house_num,
            **minor_dignity_display_facts(chrt, pid),
            "dignity": dignity,
            "color": color,
            "glyph": glyph,
            "motion": motion,
        }
        if not houses_supported:
            # Untimed chart: no house position, the key is omitted.
            entry.pop("house")
        entry.update(deg_min_payload(planet_data[0]))
        data.append(entry)
    return data


def export_vertex(chrt, *, point_options=None):
    """Vertex as a drawable body, gated by options.showvertex.

    Mirrors the desktop's CHART_OBJECT_VERTEX body handling
    (graphchart.py:2878-2928): longitude = ascmc[VERTEX], glyph =
    get_planet_glyph(CHART_OBJECT_VERTEX) (the '!' Morinus glyph), colour =
    clrperegrin, no speed / no motion marker. House via getHousePos like any
    point. Additive: returns None when showvertex is off so the payload shape is
    unchanged for callers that don't show the Vertex."""
    if not getattr(point_options or chrt.options, "showvertex", False):
        return None
    # The Vertex is angle-derived: none for an untimed chart (wheel included).
    if not _point_supported(chrt, "vertex"):
        return None
    try:
        lon = float(chrt.houses.ascmc[houses.Houses.VERTEX])
    except Exception:
        return None
    house_num = _house_number(chrt, lon)
    entry = {
        "id": "vertex",
        "seId": int(common.CHART_OBJECT_VERTEX),
        "longitude": lon,
        "house": house_num,
        # Desktop vertex colour is always clrperegrin (graphchart.py:2927-2928).
        "color": css_rgb(chrt.options.clrperegrin),
        "glyph": common.common.get_planet_glyph(common.CHART_OBJECT_VERTEX),
    }
    entry.update(deg_min_payload(lon))
    return entry


def _syzygy_lon(chrt):
    syz = getattr(chrt, "syzygy", None)
    if syz is None:
        return None
    try:
        return float(syz.lon)
    except Exception:
        return None


def _ensure_syzygy_lon(chrt):
    """Return the chart's prenatal Syzygy longitude, calculating it lazily."""
    lon = _syzygy_lon(chrt)
    if lon is not None:
        return lon
    try:
        chrt.calcSyzygy()
    except Exception:
        return None
    return _syzygy_lon(chrt)


def export_syzygy(chrt):
    if not getattr(chrt.options, "showprenatalsyzygy", False):
        return None
    lon = _ensure_syzygy_lon(chrt)
    if lon is None:
        return None
    house_num = _house_number(chrt, lon)
    entry = {
        "id": "syzygy",
        "longitude": lon,
        "house": house_num,
        "label": prenatal_syzygy_label(chrt),
        "glyph": "Sy",
        "glyphFont": "text",
        "color": css_rgb(chrt.options.clrsigns),
    }
    if not _point_supported(chrt, "house"):
        entry.pop("house")
    entry.update(deg_min_payload(lon))
    return entry


def prenatal_syzygy_label(chrt):
    label = str(mtexts.txts.get("PrenatalSyzygy", "Syzygy"))
    moment = getattr(getattr(chrt, "syzygy", None), "time", None)
    if moment is None:
        return label
    date = dateformat.date_text(moment.year, moment.month, moment.day, chrt.options,
                                bc=bool(getattr(moment, "bc", False)))
    return f"{label} · {date}" if date else label


def prenatal_eclipse_label(event, chrt, label=None):
    label = label if label is not None else eclipses.prenatal_eclipse_point_label()
    try:
        year, month, day, *_ = eclipses.local_datetime_tuple(event.jdut, chrt)
    except (AttributeError, TypeError, ValueError):
        year, month, day, _ = astrology.swe_revjul(event.jdut, astrology.SE_GREG_CAL)
    date = dateformat.date_text(year, month, day, getattr(chrt, "options", None), bc=int(year) <= 0)
    return f"{label} · {date}" if date else label


def export_recent_eclipse(chrt):
    """Export the most recent prenatal eclipse as a wheel point.

    Ec has its own chart-layer toggle and remains distinct from Sy unless their
    exact zodiacal longitudes coincide; the renderer then gives Ec visual
    precedence without removing Sy from the semantic/aspect payload.
    """
    if not getattr(chrt.options, "showprenataleclipse", False):
        return None
    try:
        event, exact_jd, lon = eclipses.selected_prenatal_eclipse_point(chrt)
    except Exception:
        return None
    house_num = _house_number(chrt, lon)

    syzygy_lon = _syzygy_lon(chrt)
    coincides = False
    if syzygy_lon is not None:
        coincides = abs(((lon - syzygy_lon + 180.0) % 360.0) - 180.0) <= 1e-3
    is_solar = bool(getattr(event, "is_solar", False))
    label = prenatal_eclipse_label(event, chrt)
    entry = {
        "id": "eclipse",
        "semanticId": "point:eclipse",
        "searchObjectId": "point:eclipse",
        "longitude": lon,
        "house": house_num,
        "label": str(label),
        "glyph": "Ec",
        "glyphFont": "text",
        "color": css_rgb(chrt.options.clrsigns),
        "eventJd": float(getattr(event, "jdut", exact_jd)),
        "isSolar": is_solar,
        "coincidesWithSyzygy": coincides,
    }
    if not _point_supported(chrt, "house"):
        entry.pop("house")
    entry.update(deg_min_payload(lon))
    return entry


def export_vertex_aspects(chrt):
    """Aspects from each visible body to the Vertex, gated by
    options.showvertex AND options.showaspectstovertex.

    Ports the desktop drawVertexAspectLines gate + aspect source
    (graphchart.py:1315, :2534-2562): the aspect is a point-aspect between the
    body longitude and the Vertex longitude, computed by the wx-free engine
    method chart._build_dynamic_aspect via the same orb row _get_point_aspect
    uses (graphchart.py:1071-1086). Emitted with `p2="vertex"`, matching the
    asc/mc aspect entry shape in export_aspects."""
    if not getattr(chrt.options, "aspects", True):
        return []
    if not getattr(chrt.options, "showvertex", False):
        return []
    if not getattr(chrt.options, "showaspectstovertex", False):
        return []
    if not _point_supported(chrt, "vertex"):
        return []
    try:
        vlon = float(chrt.houses.ascmc[houses.Houses.VERTEX])
    except Exception:
        return []

    aspects = []
    planet_ids = chrt.get_visible_aspect_planet_ids(include_chiron=True)
    for pid in planet_ids:
        if pid in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not getattr(chrt.options, "aspectstonodes", False):
            continue
        body = chrt.get_planet_body(pid)
        if body is None:
            continue
        lon = float(body.data[planets.Planet.LONG])
        idx = chrt.get_planet_orb_index(pid)
        orb_by_aspect = orb_policy.contributions(chrt.options)[idx][:]
        asp = chrt._build_dynamic_aspect(
            lon,
            vlon,
            body.data[planets.Planet.SPLON],
            0.0,
            orb_by_aspect,
            node_only_conjunction=pid in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE),
        )
        asp = shown_aspect(chrt, asp, lon, vlon)
        if asp is None:
            continue
        aspects.append(
            aspect_payload(PLANET_ID_MAP[pid], "vertex", asp)
        )
    return aspects


def aspect_payload(p1, p2, asp):
    return {
        "p1": p1,
        "p2": p2,
        "type": int(asp.typ),
        "orb": float(asp.aspdif),
        "maxOrb": float(getattr(asp, "max_orb", 0.0)),
        "exact": bool(asp.exact),
    }


def shown_aspect(chrt, asp, lon1, lon2):
    """The nearest in-orb aspect the wheel draws for this pair, or None.

    Selects after the enabled-type and Traditional gates, so a disabled
    nearer aspect (e.g. a quintile) cannot hide an enabled one in orb."""
    if asp is None or asp.typ == chart_mod.Chart.NONE:
        return None
    return asp.nearest(lambda typ: bool(chrt.options.aspect[typ])
                       and chrt._passes_traditional_aspect_filter(typ, lon1, lon2))


_ANGLE_ASPECT_DISPLAY_FIELDS = {
    "asc": "showaspectstoasc",
    "mc": "showaspectstomc",
    "dc": "showaspectstodsc",
    "ic": "showaspectstoic",
}


def should_draw_angle_aspects(chrt, angle_key):
    """Normal wheel visibility only; click adjacency remains complete."""
    field = _ANGLE_ASPECT_DISPLAY_FIELDS.get(angle_key)
    return field is not None and bool(getattr(chrt.options, field, True))


def export_aspects(chrt):
    if not getattr(chrt.options, "aspects", True):
        return []

    aspects = []
    planet_ids = chrt.get_visible_aspect_planet_ids(include_chiron=True)
    show_lof_aspects = bool(
        getattr(chrt.options, "showlof", True)
        and getattr(chrt.options, "showaspectstolof", False)
        and getattr(chrt, "fortune", None) is not None
        and _point_supported(chrt, "fortune")
    )
    for idx, p1 in enumerate(planet_ids):
        if p1 in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not getattr(chrt.options, "aspectstonodes", False):
            continue
        body1 = chrt.get_planet_body(p1)
        if body1 is None:
            continue
        lon1 = float(body1.data[0])
        for p2 in planet_ids[idx + 1 :]:
            if p2 in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not getattr(chrt.options, "aspectstonodes", False):
                continue
            body2 = chrt.get_planet_body(p2)
            if body2 is None:
                continue
            lon2 = float(body2.data[0])
            asp = shown_aspect(chrt, chrt.get_planetary_aspect(p1, p2), lon1, lon2)
            if asp is None:
                continue
            aspects.append(
                aspect_payload(PLANET_ID_MAP[p1], PLANET_ID_MAP[p2], asp)
            )

    for pid in planet_ids:
        if pid in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE) and not getattr(chrt.options, "aspectstonodes", False):
            continue
        body = chrt.get_planet_body(pid)
        if body is None:
            continue
        lon = float(body.data[0])
        for angle_key, angle_lon in _angle_longitudes(chrt):
            if not should_draw_angle_aspects(chrt, angle_key):
                continue
            asp = shown_aspect(chrt, _angle_aspect(chrt, pid, angle_key, angle_lon), lon, angle_lon)
            if asp is None:
                continue
            aspects.append(
                aspect_payload(PLANET_ID_MAP[pid], angle_key, asp)
            )

        if show_lof_aspects:
            lof_lon = float(chrt.fortune.fortune[fortune.Fortune.LON])
            asp = shown_aspect(chrt, chrt.get_lof_aspect(pid), lon, lof_lon)
            if asp is not None:
                aspects.append(
                    aspect_payload(PLANET_ID_MAP[pid], "fortune", asp)
                )

    return aspects


def export_varga_drishti(chrt, display_options=None):
    """Export the native Varga relationship layer, separate from aspects."""
    opts = display_options or chrt.options
    rows = harmonic_chart.varga_drishti_relations(
        chrt,
        getattr(opts, "varga_drishti_mode", harmonic_chart.DEFAULT_DRISHTI_MODE),
        include_node_special=bool(
            getattr(opts, "varga_node_special_drishti", False)
        ),
    )
    payload = []
    for row in rows:
        actor_id = row.get("actor_id")
        payload.append({
            "id": str(row["id"]),
            "method": str(row["method"]),
            "actorKind": str(row["actor_kind"]),
            "actorKey": PLANET_ID_MAP.get(actor_id) if actor_id is not None else None,
            "actorSeId": int(actor_id) if actor_id is not None else None,
            "actorSign": int(row["actor_sign"]),
            "targetSign": int(row["target_sign"]),
            "ordinal": int(row["ordinal"]) if row.get("ordinal") is not None else None,
            "special": bool(row.get("special", False)),
        })
    return payload


def _is_major_aspect_type(aspect_type):
    """Port of graphchart._is_major_aspect_type (graphchart.py:907-914)."""
    return aspect_type in (
        chart_mod.Chart.CONJUNCTIO,
        chart_mod.Chart.SEXTIL,
        chart_mod.Chart.QUADRAT,
        chart_mod.Chart.TRIGON,
        chart_mod.Chart.OPPOSITIO,
    )


def _click_traditional_pass(chrt, aspect_type, lon1, lon2):
    """Whole-sign traditional filter for the click force-show path — port of
    graphchart._passes_render_traditional_filter (graphchart.py:926-951).

    The sign indices are taken directly in the chart's chosen zodiac. Exported
    longitudes already carry the selected ayanamsha, so no display-stage shift
    is permitted here."""
    if aspect_type == chart_mod.Chart.CONJUNCTIO:
        diff = 0
    elif aspect_type == chart_mod.Chart.SEXTIL:
        diff = 2
    elif aspect_type == chart_mod.Chart.QUADRAT:
        diff = 3
    elif aspect_type == chart_mod.Chart.TRIGON:
        diff = 4
    elif aspect_type == chart_mod.Chart.OPPOSITIO:
        diff = 6
    else:
        return False
    lona1 = float(lon1)
    lona2 = float(lon2)
    sign1 = int(lona1 / chart_mod.Chart.SIGN_DEG)
    sign2 = int(lona2 / chart_mod.Chart.SIGN_DEG)
    signdiff = math.fabs(sign1 - sign2)
    if signdiff > chart_mod.Chart.SIGN_NUM / 2:
        signdiff = chart_mod.Chart.SIGN_NUM - signdiff
    return diff == signdiff


def _click_filter_pass(chrt, aspect_type, lon1, lon2):
    """Whether an aspect survives the click force-show sub-filters, decided in
    the engine's zodiac. Port of the click branch of
    graphchart._should_show_aspect (graphchart.py:979-986): the major-only gate
    (graphchart._click_aspects_major_only) plus, when enabled, the
    ayanamsha-correct whole-sign traditional filter. Both option flags are fixed
    at snapshot time, so the boolean is precomputed per bodyAspects entry and
    the skin never recomputes aspect meaning (closed-world rule)."""
    options = chrt.options
    major_only = not bool(getattr(options, "exclusive_aspects_on_click_show_minor", True))
    if major_only and not _is_major_aspect_type(aspect_type):
        return False
    if bool(getattr(options, "exclusive_aspects_on_click_traditional", False)):
        if not _click_traditional_pass(chrt, aspect_type, lon1, lon2):
            return False
    return True


def _asp_entry(other_key, asp, shows_on_click):
    """One engine-computed aspect record for the click force-show path.

    Mirrors the fields `_get_planetary_aspect` / `_should_show_aspect`
    (graphchart.py:974-1019) consult: type + resolved orb (`aspdif`) + exact
    flag + applying flag. `applying` comes straight off the matrix `appl`
    attribute (chart.py:411). `showsOnClick` is the engine's click force-show
    verdict (major-only + ayanamsha-correct traditional filter), precomputed so
    the skin reads a bit instead of recomputing aspect meaning."""
    return {
        "other": other_key,
        "type": int(asp.typ),
        "orb": float(asp.aspdif),
        "maxOrb": float(getattr(asp, "max_orb", 0.0)),
        "exact": bool(asp.exact),
        "applying": bool(getattr(asp, "appl", False)),
        "showsOnClick": bool(shows_on_click),
    }


def _click_point_key(point):
    role = str(point.get("role") or "primary")
    family = str(point.get("family") or "point")
    item_id = str(point.get("id") or point.get("label") or "point")
    lon = float(point["longitude"])
    return f"point:{role}:{family}:{item_id}:{lon:.6f}"


def _is_node_aspect_key(key):
    return key in ("nnode", "snode")


# Exported angle key -> untimed_chart point family.
_ANGLE_FAMILY_BY_KEY = {"asc": "asc", "mc": "mc", "dc": "dsc", "ic": "ic"}


def _angle_longitudes(chrt):
    """The chart's four angles as technique endpoints.

    Empty, never raising, when the angles cannot be read or the chart is
    untimed (untimed_chart): every aspect, click and technique consumer of
    this registry then omits them."""
    try:
        asc = float(chart_mod.semantic_angle_longitude(chrt, "asc"))
        mc = float(chart_mod.semantic_angle_longitude(chrt, "mc"))
        dc = float(chart_mod.semantic_angle_longitude(chrt, "dsc"))
        ic = float(chart_mod.semantic_angle_longitude(chrt, "ic"))
    except Exception:
        return ()
    return tuple(
        (key, lon)
        for key, lon in (("asc", asc), ("mc", mc), ("dc", dc), ("ic", ic))
        if _point_supported(chrt, _ANGLE_FAMILY_BY_KEY[key])
    )


def _cusp_longitudes(chrt):
    # House cusps count from the (unknown) Ascendant: none for an untimed chart.
    if not _point_supported(chrt, "cusp"):
        return ()
    cusps = getattr(getattr(chrt, "houses", None), "cusps", ())
    return tuple(
        (f"cusp{i}", float(cusps[i]))
        for i in range(1, min(13, len(cusps)))
        if math.isfinite(float(cusps[i]))
    )


def _opposite_angle_decl(chrt, angle_idx):
    try:
        return -float(chrt.houses.ascmc2[angle_idx][houses.Houses.DECL])
    except Exception:
        return None


def _angle_orbs(chrt, planet_id):
    idx = chrt.get_planet_orb_index(planet_id)
    row, combine = orb_policy.contributions(chrt.options)[idx], orb_policy.combiner(chrt.options)
    return [
        combine(chrt.options.orbisAscMC[a], row[a])
        for a in range(chart_mod.Chart.ASPECT_NUM)
    ]


def _angle_aspect(chrt, planet_id, angle_key, angle_lon):
    if angle_key == "asc":
        return chrt.get_ascmc_aspect(houses.Houses.ASC, planet_id)
    if angle_key == "mc":
        return chrt.get_ascmc_aspect(houses.Houses.MC, planet_id)
    body = chrt.get_planet_body(planet_id)
    if body is None or not hasattr(chrt, "_build_dynamic_aspect"):
        return None
    idx = chrt.get_planet_orb_index(planet_id)
    orb_by_aspect = _angle_orbs(chrt, planet_id)
    parallel_orbs = [
        chrt.options.orbisparAscMC[0] + chrt.options.orbisplanetspar[idx][0],
        chrt.options.orbisparAscMC[1] + chrt.options.orbisplanetspar[idx][1],
    ]
    decl2 = (
        _opposite_angle_decl(chrt, houses.Houses.ASC)
        if angle_key in ("dc", "dsc")
        else _opposite_angle_decl(chrt, houses.Houses.MC)
    )
    return chrt._build_dynamic_aspect(
        float(body.data[planets.Planet.LONG]),
        float(angle_lon),
        float(body.data[planets.Planet.SPLON]),
        0.0,
        orb_by_aspect,
        body.dataEqu[planets.Planet.DECLEQU],
        decl2,
        parallel_orbs,
        planet_id in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE),
    )


def _point_aspect(chrt, planet_id, point_lon):
    body = chrt.get_planet_body(planet_id)
    if body is None:
        return None
    idx = chrt.get_planet_orb_index(planet_id)
    return chrt._build_dynamic_aspect(
        float(body.data[planets.Planet.LONG]),
        float(point_lon),
        float(body.data[planets.Planet.SPLON]),
        0.0,
        orb_policy.contributions(chrt.options)[idx][:],
        node_only_conjunction=planet_id in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE),
    )


def export_body_aspects(chrt, click_point_items=None):
    """Per-body FULL engine aspect set, BEFORE the render-time type/visibility
    filter, so the skin's click force-show can reveal aspects the normal filter
    hid (desktop semantics: graphchart.py:974-1018, :2300-2317).

    Keyed exactly like `export_aspects` endpoints — planet ids plus the four
    chart angles (`asc`/`mc`/`dc`/`ic`), `cusp1`–`cusp12`,
    `fortune`/`vertex`/`syzygy`/`eclipse`, and active
    secondary-ring click points. Every non-NONE
    entry from the chart's aspect matrix (`get_planetary_aspect` /
    `get_ascmc_aspect` / angle dynamic aspects / `get_lof_aspect`) is listed
    for both endpoints, so `bodyAspects[X]` is the complete adjacency for X.
    Secondary-ring points
    intentionally list only point→planet entries, matching
    graphchart.drawClickedPointAspectLines: those point aspects appear only when
    the clicked target is the point itself, not when a planet is selected.

    This is additive and does not touch the existing filtered `aspects` list."""
    if not getattr(chrt.options, "aspects", True):
        return {}

    by_body = {}

    def _ensure(key):
        if key is not None:
            by_body.setdefault(key, [])

    def _key(pid):
        return PLANET_ID_MAP.get(pid)

    def _append(key, other_key, asp, shows):
        by_body.setdefault(key, []).append(_asp_entry(other_key, asp, shows))

    def _push(key_a, key_b, asp, lon_a, lon_b, *, allow_a=True, allow_b=True):
        if asp is None or asp.typ == chart_mod.Chart.NONE:
            return
        if key_a is None or key_b is None:
            return
        # showsOnClick is symmetric in the two endpoints (type-set membership +
        # |sign1-sign2|), so it is computed once and stamped on both directions.
        # Prefer the nearest aspect that passes; otherwise keep the pair's
        # nearest aspect as a hidden adjacency entry.
        passing = asp.nearest(lambda typ: _click_filter_pass(chrt, typ, lon_a, lon_b))
        shows = passing is not None
        asp = passing or asp
        if not getattr(chrt.options, "aspectstonodes", False) and (
            _is_node_aspect_key(key_a) or _is_node_aspect_key(key_b)
        ):
            allow_a = allow_a and _is_node_aspect_key(key_a)
            allow_b = allow_b and _is_node_aspect_key(key_b)
        if allow_a:
            _append(key_a, key_b, asp, shows)
        if allow_b:
            _append(key_b, key_a, asp, shows)

    planet_ids = chrt.get_visible_aspect_planet_ids(include_chiron=True)

    # Planet ↔ planet. Skip the mean/true-node degenerate pair exactly like the
    # engine matrix accessor (chart.py:1103) and the desktop draw loop. Endpoint
    # longitudes are the tropical body LONGs (data[0]) — same source as
    # export_aspects (export_chart_json:458) — so _click_traditional_pass can
    # rebase them by ayanamsha for the sidereal whole-sign test.
    for idx, p1 in enumerate(planet_ids):
        k1 = _key(p1)
        if k1 is None:
            continue
        body1 = chrt.get_planet_body(p1)
        if body1 is None:
            continue
        _ensure(k1)
        lon1 = float(body1.data[0])
        for p2 in planet_ids[idx + 1:]:
            if {p1, p2} == {astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE}:
                continue
            k2 = _key(p2)
            if k2 is None:
                continue
            body2 = chrt.get_planet_body(p2)
            if body2 is None:
                continue
            _ensure(k2)
            lon2 = float(body2.data[0])
            _push(k1, k2, chrt.get_planetary_aspect(p1, p2), lon1, lon2)

    # Planet ↔ chart angles and Planet ↔ Lot of Fortune. ASC/MC preserve the
    # chart's existing angle matrix; DSC/IC are computed against their own
    # opposite longitudes with the same Asc/MC orb row, so click-selecting a
    # planet on the DSC shows a conjunction to the DSC, not an opposition to ASC.
    has_lof = (
        getattr(chrt.options, "showlof", True)
        and getattr(chrt, "fortune", None) is not None
        and _point_supported(chrt, "fortune")
    )
    if has_lof:
        _ensure("fortune")
    syzygy_lon = _ensure_syzygy_lon(chrt) if getattr(chrt.options, "showprenatalsyzygy", False) else None
    has_syzygy = syzygy_lon is not None
    if has_syzygy:
        _ensure("syzygy")
    try:
        _eclipse_event, _eclipse_jd, eclipse_lon = (
            eclipses.selected_prenatal_eclipse_point(chrt)
            if getattr(chrt.options, "showprenataleclipse", False)
            else (None, None, None)
        )
    except Exception:
        eclipse_lon = None
    has_eclipse = eclipse_lon is not None
    if has_eclipse:
        _ensure("eclipse")
    angle_entries = _angle_longitudes(chrt)
    for angle_key, _angle_lon in angle_entries:
        _ensure(angle_key)
    cusp_entries = _cusp_longitudes(chrt)
    for cusp_key, _cusp_lon in cusp_entries:
        _ensure(cusp_key)
    for pid in planet_ids:
        k = _key(pid)
        if k is None:
            continue
        body = chrt.get_planet_body(pid)
        if body is None:
            continue
        _ensure(k)
        lon = float(body.data[0])
        for angle_key, angle_lon in angle_entries:
            _push(k, angle_key, _angle_aspect(chrt, pid, angle_key, angle_lon), lon, angle_lon)
        # Cusps are click-only points, using the very same angle + body orb
        # rows. Keep them out of planet selection and the normal aspect figure.
        if cusp_entries:
            cusp_orbs = _angle_orbs(chrt, pid)
            for cusp_key, cusp_lon in cusp_entries:
                asp = chrt._build_dynamic_aspect(
                    lon, cusp_lon, float(body.data[planets.Planet.SPLON]), 0.0,
                    cusp_orbs,
                    node_only_conjunction=pid in (astrology.SE_MEAN_NODE, astrology.SE_TRUE_NODE),
                )
                _push(k, cusp_key, asp, lon, cusp_lon, allow_a=False)
        if has_lof:
            lof_lon = float(chrt.fortune.fortune[fortune.Fortune.LON])
            _push(
                k,
                "fortune",
                chrt.get_lof_aspect(pid),
                lon,
                lof_lon,
                allow_a=bool(getattr(chrt.options, "showaspectstolof", False)),
                allow_b=True,
            )
        if has_syzygy:
            _push(
                k,
                "syzygy",
                _point_aspect(chrt, pid, syzygy_lon),
                lon,
                syzygy_lon,
                allow_a=True,
                allow_b=True,
            )
        if has_eclipse:
            _push(
                k,
                "eclipse",
                _point_aspect(chrt, pid, eclipse_lon),
                lon,
                eclipse_lon,
                allow_a=True,
                allow_b=True,
            )

    # Planet ↔ Vertex. In wx, selecting a planet force-draws its Vertex aspect
    # when the Vertex is visible, and selecting the Vertex force-draws all of its
    # point aspects (graphchart.py:2386-2405, :2534-2562).
    if getattr(chrt.options, "showvertex", False) and _point_supported(chrt, "vertex"):
        try:
            vertex_lon = float(chrt.houses.ascmc[houses.Houses.VERTEX])
        except Exception:
            vertex_lon = None
        if vertex_lon is not None:
            _ensure("vertex")
            for pid in chrt.get_visible_aspect_planet_ids(include_chiron=True):
                k = _key(pid)
                if k is None:
                    continue
                body = chrt.get_planet_body(pid)
                if body is None:
                    continue
                _ensure(k)
                lon = float(body.data[planets.Planet.LONG])
                _push(
                    k,
                    "vertex",
                    _point_aspect(chrt, pid, vertex_lon),
                    lon,
                    vertex_lon,
                    allow_a=bool(getattr(chrt.options, "showaspectstovertex", False)),
                    allow_b=True,
                )

    # Active secondary-ring points. This covers fixed stars, asteroids,
    # midpoints, lots, antiscia/contra/dodecatemoria, and hybrid-hit labels using
    # the daemon-exported ring item longitude. In comparison/biwheel snapshots,
    # outer-role items keep their `point:outer:*` key and are tested against the
    # primary chart's visible planets. Aspect meaning is still computed here
    # with the same point-aspect engine call as wx _get_point_aspect; the skin
    # only chooses a key and draws the returned entries.
    for point in click_point_items or ():
        try:
            point_lon = float(point["longitude"])
            point_key = _click_point_key(point)
        except Exception:
            continue
        _ensure(point_key)
        for pid in chrt.get_visible_aspect_planet_ids(include_chiron=True):
            k = _key(pid)
            if k is None:
                continue
            body = chrt.get_planet_body(pid)
            if body is None:
                continue
            _ensure(k)
            lon = float(body.data[planets.Planet.LONG])
            asp = _point_aspect(chrt, pid, point_lon)
            if asp is None or asp.typ == chart_mod.Chart.NONE:
                continue
            shows = _click_filter_pass(chrt, asp.typ, lon, point_lon)
            by_body.setdefault(point_key, []).append(_asp_entry(k, asp, shows))

    return by_body


def export_click_aspect_flags(chrt):
    """The meaning-owning option flags the skin reads to decide whether click
    selection is active and which sub-filters to apply (options.py:149-151;
    desktop helpers graphchart.py:904-924, :982). Daemon owns the flags; the
    skin owns the click selection state and which lines to draw."""
    options = chrt.options
    if getattr(chrt, "_varga_number", None) is not None:
        return {
            "exclusiveOnClick": False,
            "showMinor": False,
            "traditional": False,
        }
    return {
        "exclusiveOnClick": bool(getattr(options, "exclusive_aspects_on_click", False)),
        # show_minor True → minors allowed; major-only filter is the negation
        # (graphchart._click_aspects_major_only).
        "showMinor": bool(getattr(options, "exclusive_aspects_on_click_show_minor", True)),
        "traditional": bool(getattr(options, "exclusive_aspects_on_click_traditional", False)),
    }


def overlay_planet_glyph(planet_idx):
    return common.common.get_planet_glyph(int(planet_idx))


def overlay_planet_run(chrt, planet_idx, color_chart=None):
    from webapp.daemon import inspector_service
    from webapp.daemon.display_palette import chart_body_color_role
    color_source = color_chart if color_chart is not None else chrt
    rgb = inspector_service._body_colour(color_source, int(planet_idx), chrt.options)
    run = {
        "char": overlay_planet_glyph(planet_idx),
        "kind": "planet",
        "seId": int(planet_idx),
        "color": css_rgb(rgb),
    }
    # The live paint role beside the literal, as the Inspector and the tables
    # send it, so a theme or palette change repaints the overlay glyph too.
    role = chart_body_color_role(chrt.options, color_source, int(planet_idx), resolved_color=rgb)
    if role:
        run["colorRole"] = role
    return run


def _planetary_hours_for_overlay(chrt):
    time_obj = getattr(chrt, "time", None)
    place = getattr(chrt, "place", None)
    if time_obj is None or place is None:
        return None

    try:
        lon = float(getattr(place, "lon", 0.0))
        lat = float(getattr(place, "lat", 0.0))
        altitude = float(getattr(place, "altitude", 0.0))
        if getattr(time_obj, "zt", None) == chart_mod.Time.ZONE:
            tz_hours = (
                (1.0 if getattr(time_obj, "plus", True) else -1.0) *
                (float(getattr(time_obj, "zh", 0.0)) + float(getattr(time_obj, "zm", 0.0)) / 60.0)
            )
            if getattr(time_obj, "daylightsaving", False):
                tz_hours += 1.0
        elif getattr(time_obj, "zt", None) == chart_mod.Time.LOCALMEAN:
            tz_hours = lon / 15.0
        elif getattr(time_obj, "zt", None) == chart_mod.Time.LOCALAPPARENT:
            _ret, te, _serr = astrology.swe_time_equ(float(time_obj.jd))
            tz_hours = (lon / 15.0) + float(te) * 24.0
        else:
            tz_hours = lon / 15.0

        jd_local = float(time_obj.jd) + float(tz_hours) / 24.0
        weekday = int(math.floor(jd_local + 0.5)) % 7
        signature = (
            round(float(time_obj.jd), 6),
            round(lon, 6),
            round(lat, 6),
            round(altitude, 2),
            int(weekday),
            round(float(tz_hours), 6),
        )
        if getattr(time_obj, "ph", None) is None or getattr(time_obj, "_ph_signature", None) != signature:
            time_obj.ph = hours.PlanetaryHours(lon, lat, altitude, weekday, float(time_obj.jd), float(tz_hours))
            time_obj._ph_signature = signature
        return getattr(time_obj, "ph", None)
    except Exception:
        try:
            if getattr(time_obj, "ph", None) is None:
                time_obj.calcPHs(place)
            return getattr(time_obj, "ph", None)
        except Exception:
            return None


def export_overlay(chrt, overlay_render_mode="full", *, radix=None, display_datetime=None,
                   cursor_jd=None, sky=None, point_options=None):
    """Corner overlay rows.

    ``sky`` is the real sky at the displayed date for a chart whose own cast
    moment is symbolic (PDs in Chart). It exposes ``time``/``place`` for the
    planetary day and hour and a lazy ``chart()`` for the signal rows, so the
    step frame never casts a chart.
    """
    rows = []
    overlay_radix = radix if radix is not None else chrt
    header_color_chart = overlay_radix if overlay_radix is not None else chrt

    def signal_chart():
        return sky.chart() if sky is not None else chrt

    if getattr(chrt.options, "planetarydayhour", True) and chrt.htype != chart_mod.Chart.PROFECTION:
        ph = _planetary_hours_for_overlay(sky if sky is not None else chrt)
        if ph is not None:
            ar = (1, 4, 2, 5, 3, 6, 0)
            idx_day = ar[int(ph.weekday)]
            idx_hour = int(ph.planetaryhour)
            rows.append(
                {
                    "group": "dayhour",
                    "slot": "planetary-day",
                    "label": mtexts.txts["Day"],
                    "glyphs": [overlay_planet_run(chrt, idx_day)],
                }
            )
            rows.append(
                {
                    "group": "dayhour",
                    "slot": "planetary-hour",
                    "label": mtexts.txts["Hour"],
                    "glyphs": [overlay_planet_run(chrt, idx_hour)],
                }
            )

    # Keep the frame-critical overlay current without pulling the more expensive
    # term/signal pass into step_fast. The retained document snapshot supplies
    # the previous stable term row until the generation-guarded full settle.
    term_info = None
    if overlay_render_mode != "step_fast":
        term_info = lordofyear.get_term_lord(
            overlay_radix,
            chrt,
            chrt.options,
            display_datetime,
            cursor_jd=cursor_jd,
        )
    if term_info is not None:
        sign_idx, ruler_idx = term_info
        sign_table = common.common.Signs1 if getattr(chrt.options, "signs", True) else common.common.Signs2
        rows.append(
            {
                "group": "header",
                "slot": "term-lord",
                "label": str(mtexts.txts.get("TermLord", "Term lord")),
                "glyphs": [
                    {"char": sign_table[sign_idx], "kind": "sign"},
                    overlay_planet_run(chrt, ruler_idx, color_chart=header_color_chart),
                ],
            }
        )

    loy_info = lordofyear.get_lord_of_year(overlay_radix, chrt, chrt.options, display_datetime, cursor_jd=cursor_jd)
    if loy_info is not None:
        sign_idx, ruler_idx = loy_info
        sign_table = common.common.Signs1 if getattr(chrt.options, "signs", True) else common.common.Signs2
        rows.append(
            {
                "group": "header",
                "slot": "lord-of-year",
                "label": str(mtexts.txts.get("LordOfYear", "Lord of the year")),
                "glyphs": [
                    {"char": sign_table[sign_idx], "kind": "sign"},
                    overlay_planet_run(chrt, ruler_idx, color_chart=header_color_chart),
                ],
            }
        )

    # wx graphchart.drawOverlayInfoBlock uses three overlay modes:
    # step_fast -> no signal rows; deferred -> station-style signals; full ->
    # stations plus phasis/cazimi/eclipses. Keep Cazimi/eclipse scans out of
    # the stepping path; only the settled full snapshot computes them.
    signal_rows = []
    signal_options = point_options or chrt.options
    if overlay_render_mode == "deferred":
        signal_rows = radixsignals.get_radix_signal_display_rows(
            signal_chart(),
            options=signal_options,
        )
    elif overlay_render_mode == "full":
        signal_rows = radixsignals.get_radix_overlay_display_rows(
            signal_chart(),
            phasis_mode=int(getattr(chrt.options, "phasismode", 2)),
            cazimi_mode=int(getattr(chrt.options, "cazimimode", 0)),
            options=signal_options,
        )
    station_labels = None
    if overlay_render_mode == "full":
        station_labels = {
            str(mtexts.txts.get("RetroStation", "Retro station")),
            str(mtexts.txts.get("DirectStation", "Direct station")),
        }
    for planet_idx, label, offset_text in signal_rows:
        glyphs = [] if planet_idx is None else [overlay_planet_run(chrt, planet_idx)]
        # Deferred exports contain only live station rows. Full exports mix
        # stations with the expensive phasis/cazimi/eclipse rows retained while
        # stepping, so tag stations semantically instead of asking the frontend
        # to recognize an English display label.
        signal_slot = (
            "station-signal"
            if overlay_render_mode == "deferred"
            or (station_labels is not None and str(label) in station_labels)
            else "signal"
        )
        rows.append(
            {
                "group": "signal",
                "slot": signal_slot,
                "label": label,
                "glyphs": glyphs,
                "trailing": offset_text,
            }
        )

    # Like stations, the row exists only while the Moon is actually void.
    void_course_label = (
        void_of_course.display_text(signal_chart(), chrt.options)
        if overlay_render_mode == "full" and getattr(chrt.options, "showvoidcourse", False)
        else None
    )
    if void_course_label:
        rows.append({
            "group": "signal",
            "slot": "void-of-course",
            "label": void_course_label,
            "glyphs": [overlay_planet_run(chrt, astrology.SE_MOON)],
        })

    return {"rows": rows, "deferredSignals": overlay_render_mode == "step_fast"}


def _export_term_sign(sign_index, sign_terms):
    """Per-segment term data with resolved boundary + ruler longitudes and the
    resolved ruler glyph char, so the renderer only maps longitude→pixel."""
    out = []
    deg = sign_index * 30.0
    for segment in sign_terms:
        ruler = int(segment[0])
        size = int(segment[1])
        mid_lon = deg + size / 2.0
        deg += size
        out.append(
            {
                "rulerSeId": ruler,
                "size": size,
                "boundaryLon": float(deg),
                "rulerLon": float(mid_lon),
                "rulerGlyph": common.common.get_planet_glyph(ruler),
            }
        )
    return out


def _export_decan_sign(sign_index, sign_decans):
    out = []
    deg = sign_index * 30.0 + 5.0
    for pid in sign_decans:
        ruler = int(pid)
        out.append(
            {
                "rulerSeId": ruler,
                "rulerLon": float(deg),
                "rulerGlyph": common.common.get_planet_glyph(ruler),
            }
        )
        deg += 10.0
    return {"rulerSeIds": [int(pid) for pid in sign_decans], "rulers": out}


def _export_house_system_lines(chrt):
    house_system_lines = []
    if bool(getattr(chrt.options, "housesystem", False)):
        if int(getattr(chrt.options, "ayanamsha", 0)) != 0:
            house_system_lines.append(ayanamsha_label(int(chrt.options.ayanamsha)))
        if getattr(chrt, "htype", None) == chart_mod.Chart.PDINCHART:
            pd_system = int(getattr(chrt.options, "primarydir", -1))
            pd_labels = getattr(mtexts, "typeListDirs", ())
            if 0 <= pd_system < len(pd_labels):
                house_system_lines.append(str(pd_labels[pd_system]))
        else:
            house_system_lines.append(hsystem_label(getattr(chrt.houses, "ui_hsys", getattr(chrt.options, "hsys", "P"))))
        house_system_lines = [line for line in house_system_lines if line]
    return house_system_lines


def _export_house_system_code(chrt):
    chart_houses = getattr(chrt, "houses", None)
    return str(
        getattr(
            chart_houses,
            "ui_hsys",
            getattr(chart_houses, "hsys", getattr(chrt.options, "hsys", "P")),
        )
    )


def _resolve_build_stamp_label():
    stamped = (getattr(build_info, "BUILD_STAMP", "") or "").strip()
    if stamped:
        return stamped
    try:
        out = subprocess.check_output(
            [
                "git",
                "-C",
                str(REPO_ROOT),
                "log",
                "-1",
                "--format=%h %cd",
                "--date=format-local:%Y-%m-%d %H:%M",
            ],
            stderr=subprocess.DEVNULL,
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        ).decode("utf-8", "replace").strip()
        if out:
            return out
    except Exception:
        pass
    return ""


BUILD_STAMP_LABEL = _resolve_build_stamp_label()


def export_chart(
    chrt,
    overlay_render_mode="full",
    click_point_items=None,
	perf=None,
	perf_prefix="chart",
	overlay_radix=None,
	overlay_display_datetime=None,
	overlay_cursor_jd=None,
	overlay_sky=None,
	display_options=None,
	comparison_whole_sign=False,
	include_body_aspects=True,
    include_zodiacal_contacts=True,
    point_options=None,
):
    def phase(name, fn):
        return _timed_export(perf, f"{perf_prefix}.{name}", fn)

    render_options = display_options or chrt.options
    date_display, time_display = phase("format_datetime", lambda: format_chart_datetime(chrt))
    numeric_date_display = phase(
        "format_numeric_date",
        lambda: format_numeric_date_tuple(
            chart_datetime_tuple(chrt),
            bc=bool(getattr(chrt.time, "bc", False)),
            options=chrt.options,
        ),
    )
    lon_txt, lat_txt = phase("format_coords", lambda: format_coord_pair(chrt.place))
    runtime_txt, age_txt, view_label = phase("runtime_title", lambda: format_runtime_title_parts(chrt, chrt.options))
    build_stamp = BUILD_STAMP_LABEL
    house_system_lines = phase("house_system_lines", lambda: _export_house_system_lines(chrt))
    planets_payload = phase("planets", lambda: export_planets(chrt, point_options=point_options))
    aspects_payload = phase("aspects", lambda: export_aspects(chrt) + export_vertex_aspects(chrt)) if include_zodiacal_contacts else []
    drishti_payload = phase(
        "drishti",
        lambda: export_varga_drishti(chrt, render_options),
    )
    click_aspect_flags = phase("click_aspect_flags", lambda: export_click_aspect_flags(chrt))
    is_varga = getattr(chrt, "_varga_number", None) is not None
    body_aspects = (
        phase("body_aspects", lambda: export_body_aspects(chrt, click_point_items))
        if include_body_aspects and not is_varga
        else {}
    )
    house_system_code = _export_house_system_code(chrt)
    house_lines_available = bool(
        house_system_code not in houses.Houses.NO_CUSP_SYSTEMS
        or (comparison_whole_sign and house_system_code == houses.Houses.ANGLES_ONLY)
    )
    # Houses/terms/decans: the user's choice for the wheel type on screen,
    # else the theme's (wheel_composition.resolve_display_rings).
    display_rings = resolve_display_rings(render_options)
    show_houses = bool(display_rings["houses"] and house_lines_available)
    anglo_dense_label_layout = str(
        getattr(render_options, "anglo_dense_label_layout", "routed-cusps")
        or "leader-columns"
    )
    if anglo_dense_label_layout not in (
        "leader-columns",
        "routed-cusps",
        "sign-locked",
    ):
        anglo_dense_label_layout = "routed-cusps"
    overlay_payload = phase(
        "overlay",
        lambda: export_overlay(
            chrt,
            overlay_render_mode,
			radix=overlay_radix,
			display_datetime=overlay_display_datetime,
			cursor_jd=overlay_cursor_jd,
			sky=overlay_sky,
			point_options=point_options,
		),
	)
    palette_payload = phase("palette", lambda: {
        "background": css_rgb(chrt.options.clrbackground),
        "frame": css_rgb(chrt.options.clrframe),
        "signs": css_rgb(chrt.options.clrsigns),
        "angles": css_rgb(chrt.options.clrAscMC),
        "houses": css_rgb(chrt.options.clrhouses),
        "houseNums": css_rgb(chrt.options.clrhousenumbers),
        "positions": css_rgb(chrt.options.clrpositions),
        "peregrin": css_rgb(chrt.options.clrperegrin),
        "domicil": css_rgb(chrt.options.clrdomicil),
        "minorDignities": [css_rgb(color) for color in minor_dignity_palette(chrt.options)],
        "exil": css_rgb(chrt.options.clrexil),
        "exal": css_rgb(chrt.options.clrexal),
        "casus": css_rgb(chrt.options.clrcasus),
        "textDim": css_rgb(chrt.options.clrtexts),
        "textBright": css_rgb(chrt.options.clrtexts),
        "fortune": css_rgb(chrt.options.clrsigns),
        "planets": [css_rgb(value) for value in chrt.options.clrindividual],
        "aspects": [css_rgb(value) for value in chrt.options.clraspect],
        "surveilAccent": css_rgb(surveil_accent_rgb(chrt.options)),
    })
    options_payload = phase("options", lambda: {
        "uranus": bool(getattr(chrt.options, "uranus", True)),
        "pluto": int(getattr(chrt.options, "pluto", 0)),
        "signVariant": 1 if getattr(chrt.options, "signs", True) else 2,
        "useDignityColors": bool(getattr(chrt.options, "useplanetcolors", False)),
        "blendMinorDignities": bool(getattr(chrt.options, "blendminordignities", False)),
        "showDignityGlyphs": bool(getattr(chrt.options, "showdignityglyphs", False)),
        "showTermGlyphs": bool(getattr(chrt.options, "showtermglyphs", False)),
        "usePlanetColorsForSubdivisions": bool(getattr(chrt.options, "useplanetcolorsforsubdivisions", True)),
        "showFaceGlyphs": bool(getattr(chrt.options, "showfaceglyphs", False)),
        "useZodiacElementColors": bool(
            getattr(chrt.options, "usezodiacelementcolors", False)
        ),
        "useZodiacElementFieldColors": bool(
            getattr(chrt.options, "usezodiacelementfieldcolors", False)
        ),
        "zodiacElementFieldOpacity": max(
            0.0,
            min(1.0, float(getattr(chrt.options, "zodiacelementfieldopacity", 0.2))),
        ),
        "theme": int(getattr(chrt.options, "theme", 0)),
        "wheelComposition": effective_composition(chrt.options),
        "wheelGeometryPresets": getattr(chrt.options, "wheel_geometry_presets", {}),
        "angloDenseLabelLayout": anglo_dense_label_layout,
        "ascmcSize": int(getattr(chrt.options, "ascmcsize", 5)),
        "chartRingThickness": int(getattr(chrt.options, "chartringthickness", 3)),
        "showLoF": bool(getattr(chrt.options, "showlof", True)),
        "showVertex": bool(getattr(point_options or chrt.options, "showvertex", False)),
        "showPrenatalSyzygy": bool(getattr(chrt.options, "showprenatalsyzygy", False)),
        "showPrenatalEclipse": bool(getattr(chrt.options, "showprenataleclipse", False)),
        "showAspectsToVertex": bool(getattr(chrt.options, "showaspectstovertex", False)),
        "showFixstarsToHcs": bool(getattr(chrt.options, "showfixstarshcs", False)),
        "showFixstarsToLoF": bool(getattr(chrt.options, "showfixstarslof", False)),
        "showHouses": show_houses,
        "houseLinesAvailable": house_lines_available,
        # "None" house system: 15° Aries fixed on the left, no angles drawn.
        "fixedZodiacWheel": house_system_code == houses.Houses.FIXED_ZODIAC,
        # "Birth time unknown" (untimed_chart): chart-scoped greying reads this.
        "timeUnknown": untimed_chart.is_untimed(chrt),
        # The Moon's possible positions that local day (own untimed chart only).
        **_moon_day_range_option(chrt),
        "showOuterHouseLines": bool(
            getattr(render_options, "showouterhouselines", True)
        ),
        "showPositions": bool(getattr(chrt.options, "positions", False)),
        "showPositionMinutes": bool(getattr(chrt.options, "positionsminutes", True)),
        "showOuterPositions": bool(getattr(chrt.options, "showouterpositions", False)),
        "showOuterMinutes": bool(getattr(chrt.options, "showouterminutes", True)),
        "showInformation": bool(getattr(chrt.options, "information", True)),
        "showRadixNameInCanvas": bool(
            getattr(chrt.options, "showradixnameincanvas", False)
        ),
        "showHouseSystem": bool(getattr(chrt.options, "housesystem", False)),
        "showSymbols": bool(getattr(chrt.options, "symbols", False)),
        "showAspects": bool(
            getattr(chrt.options, "aspects", False)
            and getattr(chrt, "_varga_number", None) is None
        ),
        "showMinorAspects": (
            bool(getattr(chrt.options, "aspects", False))
            and not bool(getattr(chrt.options, "traditionalaspects", False))
            and all(
                index < len(getattr(chrt.options, "aspect", ()))
                and bool(chrt.options.aspect[index])
                for index in (1, 2, 4, 7, 8, 9, 11)
            )
        ),
        "aspectThicknessMode": bool(getattr(chrt.options, "aspect_thickness_mode", False)),
        "aspectOpacityMode": bool(getattr(chrt.options, "aspect_opacity_mode", False)),
        "showTerms": display_rings["terms"],
        "showAngleArrowheads": bool(getattr(chrt.options, "showanglearrowheads", True)),
        "showCusplessAscMcLabels": bool(getattr(chrt.options, "showcusplessascmclabels", True)),
        "multiwheelShowPositions": bool(
            getattr(chrt.options, "multiwheel_show_positions", True)
        ),
        "multiwheelShowMinutes": bool(
            getattr(chrt.options, "multiwheel_show_minutes", True)
        ),
        "multiwheelUseSignColors": bool(
            getattr(chrt.options, "multiwheel_sign_colors", False)
        ),
        "biwheelStyle": options.normalize_biwheel_style(getattr(chrt.options, "biwheel_style", None)),
        "multiwheelShowAngleLabels": bool(
            getattr(chrt.options, "multiwheel_show_angle_labels", True)
        ),
        "multiwheelSignColors": [
            css_rgb(common.get_sign_color(
                chrt.options,
                sign_index,
                force_element=True,
            ))
            for sign_index in range(chart_mod.Chart.SIGN_NUM)
        ],
        "selectedTermSet": int(getattr(chrt.options, "selterm", 0)),
        "terms": [
            _export_term_sign(sign_index, sign_terms)
            for sign_index, sign_terms in enumerate(
                chrt.options.terms[int(getattr(chrt.options, "selterm", 0))]
            )
        ],
        "showDecans": display_rings["decans"],
        "selectedDecanSet": int(getattr(chrt.options, "seldecan", 0)),
        "decans": [
            _export_decan_sign(sign_index, sign_decans)
            for sign_index, sign_decans in enumerate(
                chrt.options.decans[int(getattr(chrt.options, "seldecan", 0))]
            )
        ],
        "signColors": [
            css_rgb(common.get_sign_color(chrt.options, sign_index))
            for sign_index in range(chart_mod.Chart.SIGN_NUM)
        ],
    })

    payload = {
        "meta": {
            "name": chrt.name,
            "kind": KIND_MAP.get(chrt.htype, "radix"),
            "datetime": iso_datetime_with_offset(chrt),
            "dateDisplay": date_display,
            "numericDateDisplay": numeric_date_display,
            "timeDisplay": time_display,
            "compactTimeDisplay": compact_time_display(time_display),
            # Resolved anchor label the biwheel title consumes (skin no longer
            # formats an ISO string client-side).
            "anchorDisplay": f"{date_display} {time_display}",
            "place": chrt.place.place,
            "placeCoords": f"{lon_txt}, {lat_txt}",
            "latitude": float(chrt.place.lat),
            "longitude": float(chrt.place.lon),
            "obliquity": float(chrt.obl[0]),
            "buildStamp": build_stamp,
            "age": age_txt,
            "titleParts": [chrt.name, view_label, runtime_txt, age_txt],
            "statusFields": [
                build_stamp,
                chrt.name,
                view_label,
                format_status_datetime(chrt),
                f"{mtexts.txts.get('Longitude', 'Longitude')}: {lon_txt}",
                f"{mtexts.txts.get('Latitude', 'Latitude')}: {lat_txt}",
            ],
            "houseSystemLines": house_system_lines,
            # Display labels only; the renderer never reconstructs chart semantics.
            "centerLines": [date_display, time_display, chrt.place.place,
                            f"{lon_txt}, {lat_txt}", chrt.name, view_label,
                            (ayanamsha_label(int(chrt.options.ayanamsha)) if int(getattr(chrt.options, "ayanamsha", 0)) else mtexts.txts["WheelCenterTropical"]),
                            hsystem_label(getattr(chrt.houses, "ui_hsys", getattr(chrt.options, "hsys", "P")))],
        },
        "angles": {
            "asc": float(chart_mod.semantic_angle_longitude(chrt, "asc")),
            "mc": float(chart_mod.semantic_angle_longitude(chrt, "mc")),
            "armc": float(chrt.houses.ascmc[houses.Houses.ARMC]),
            "vertex": float(chrt.houses.ascmc[houses.Houses.VERTEX]),
            "dsc": float(chart_mod.semantic_angle_longitude(chrt, "dsc")),
            "ic": float(chart_mod.semantic_angle_longitude(chrt, "ic")),
            # Resolved deg/min-in-sign for the position labels the skin prints.
            "ascDegMin": deg_min_payload(chrt.houses.ascmc[houses.Houses.ASC]),
            "mcDegMin": deg_min_payload(chrt.houses.ascmc[houses.Houses.MC]),
        },
        "houses": {
            "system": str(getattr(chrt.houses, "hsys", getattr(chrt.options, "hsys", "P"))),
            "cusps": [float(chrt.houses.cusps[i]) for i in range(1, 13)],
            "cuspDegMin": [deg_min_payload(chrt.houses.cusps[i]) for i in range(1, 13)],
        },
        "planets": planets_payload,
        "aspects": aspects_payload,
        "drishti": drishti_payload,
        # Additive click-to-toggle data: option flags (meaning, daemon-owned) +
        # full per-body engine aspect set (force-show source). The skin owns the
        # click selection state and which lines to draw.
        "clickAspectFlags": click_aspect_flags,
        "overlay": overlay_payload,
        "palette": palette_payload,
        "options": options_payload,
    }
    if chrt.htype == chart_mod.Chart.COMPOSITE:
        meta = payload["meta"]
        meta["titleParts"] = [chrt.name]
        meta["statusFields"].pop(3)
        meta["centerLines"] = meta["centerLines"][4:]
    if include_body_aspects:
        payload["bodyAspects"] = body_aspects
    corner_lines = phase("composite_corner_lines", lambda: composite_corner_lines(chrt))
    harmonic_number = getattr(chrt, "_harmonic_number", None)
    varga_number = getattr(chrt, "_varga_number", None)
    if varga_number is not None:
        number = harmonic_chart.normalize_varga_number(varga_number)
        identity = mtexts.txts.get("VargaIdentityFmt", "Varga D%s · %s") % (
            number,
            mtexts.txts.get(
                harmonic_chart.varga_name_key(number),
                harmonic_chart.varga_name_key(number),
            ),
        )
        if corner_lines is None:
            corner_lines = {}
        corner_lines["bottomLeft"] = [identity]
    elif harmonic_number is not None:
        number_text = harmonic_chart.format_harmonic_number(harmonic_number)
        identity = mtexts.txts.get("HarmonicIdentityFmt", "Harmonic %s") % number_text
        if corner_lines is None:
            corner_lines = {}
        corner_lines["bottomLeft"] = [identity]
    if corner_lines is not None:
        payload["meta"]["cornerLines"] = corner_lines

    if wheel_shows_fortune(chrt):
        lof_lon = phase("fortune_lon", lambda: float(chrt.fortune.fortune[fortune.Fortune.LON]))
        payload["fortune"] = {
            "longitude": lof_lon,
            "glyph": common.common.fortune,
            "color": css_rgb(chrt.options.clrsigns),
        }
        # The engine's house position, as for every body (the square figure
        # places the Lot in its house).
        house_num = _house_number(chrt, lof_lon)
        if house_num is not None:
            payload["fortune"]["house"] = house_num
        payload["fortune"].update(deg_min_payload(lof_lon))

    vertex = phase("vertex", lambda: export_vertex(chrt, point_options=point_options))
    if vertex is not None:
        payload["vertex"] = vertex

    syzygy_payload = phase("syzygy", lambda: export_syzygy(chrt))
    if syzygy_payload is not None:
        payload["syzygy"] = syzygy_payload

    eclipse_payload = phase("recent_eclipse", lambda: export_recent_eclipse(chrt))
    if eclipse_payload is not None:
        payload["eclipse"] = eclipse_payload

    surveil = phase("surveil_marks", lambda: export_surveil_marks(chrt))
    if surveil:
        payload["surveilMarks"] = surveil

    return payload


def export_surveil_marks(chrt):
    """Serialize global Surveil study marks for the renderer (port of the
    fields graphchart.drawSurveilMarks consumes).

    The surveil *set* is owned by the desktop app's per-study store
    (MorinApp._surveil_store) and is NOT yet exposed by the daemon, so for
    headless/daemon charts this returns []. The renderer path is fully wired
    so marks draw the moment a source attaches `chrt.surveil_marks`."""
    raw = getattr(chrt, "surveil_marks", None)
    if not raw:
        return []
    out = []
    for mark in raw:
        if not isinstance(mark, dict):
            continue
        if not mark.get("enabled", True):
            continue
        try:
            lon = float(mark.get("longitude"))
        except (TypeError, ValueError):
            continue
        if not math.isfinite(lon):
            continue
        glyph = str(mark.get("glyph") or "").strip()
        item = {
            "id": str(mark.get("id") or mark.get("label") or lon),
            "longitude": lon % 360.0,
            "label": str(mark.get("label") or ""),
            "glyph": glyph,
            # 'morinus' -> symbols font, anything else -> UI/text font, matching
            # graphchart.drawSurveilMarks' marker_font selection.
            "glyphFont": "morinus" if mark.get("glyph_font") == "morinus" else "text",
            "sourceName": str(mark.get("source_name") or ""),
            "studyName": str(mark.get("study_name") or ""),
        }
        out.append(item)
    return out


def planet_id_from_se_id(se_id):
    return PLANET_ID_MAP.get(int(se_id))


def ensure_fixstars(chrt):
    fsdata = getattr(getattr(chrt, "fixstars", None), "data", None)
    if fsdata:
        return fsdata
    try:
        chrt.rebuildFixStars()
    except Exception:
        return []
    return getattr(getattr(chrt, "fixstars", None), "data", None) or []


def ensure_midpoints(chrt):
    mids = getattr(getattr(chrt, "midpoints", None), "mids", None)
    if mids:
        return mids
    try:
        chrt.calcMidPoints()
    except Exception:
        return []
    return getattr(getattr(chrt, "midpoints", None), "mids", None) or []


def ensure_lots(chrt):
    # Lots are unsupported for an untimed chart: never computed or exported.
    if not _point_supported(chrt, "lot"):
        return ()
    if getattr(chrt, "lots", None) is None:
        try:
            chrt.calcLots()
        except Exception:
            return ()
    return chrt.lots or ()


def collect_hybrid_ring_items(chrt, *, filter_hits=True, display_options=None):
    # Hybrid Hits combines lots, fixed stars, and the always-present asteroid
    # set. A Tauri step chart deliberately skips Chart(full=True), so populate
    # only the two optional families this selected ring actually consumes.
    ensure_lots(chrt)
    ensure_fixstars(chrt)
    opts = display_options if display_options is not None else chrt.options
    return common.collect_hybrid_ring_items(chrt, opts, filter_hits=filter_hits)


def _resolve_live_export_options(primary, explicit_options=None):
    if explicit_options is not None:
        return explicit_options
    try:
        from webapp.daemon.chart_service import chart_snapshot_service
        return chart_snapshot_service.options
    except Exception:
        return getattr(primary, "options", None)


def export_ring_item(
    item_id,
    family,
    lon,
    label,
    role="primary",
    segments=None,
    fit_policy=None,
    search_object_id=None,
    semantic_id=None,
    motion_ref=None,
):
    payload = {
        **deg_min_payload(lon),
        "id": item_id,
        "family": family,
        "longitude": float(lon),
        "label": label,
        "role": role,
    }
    if family == "arabic_part":
        short_name = lot_label_short_name(label)
        if short_name:
            payload["shortLabel"] = short_name
    if family == "asteroid":
        wheel_label = asteroid_wheel_label(label)
        if wheel_label is not None:
            payload["wheelLabel"] = wheel_label
    if segments:
        payload["segments"] = segments
    if fit_policy:
        payload["fitPolicy"] = fit_policy
    if search_object_id:
        payload["searchObjectId"] = search_object_id
    if semantic_id:
        payload["semanticId"] = semantic_id
    if motion_ref:
        payload["motionRef"] = motion_ref
    return payload


def _graphemes(text):
    """User-perceived characters of a proper name: a base character with its
    combining marks, variation selectors, emoji modifiers and ZWJ joins (the
    parts of Unicode text segmentation that occur in names)."""
    clusters = []
    for char in text:
        code = ord(char)
        joins = clusters and (
            unicodedata.combining(char)
            or unicodedata.category(char) in ("Mn", "Mc", "Me")
            or char == "‍"
            or clusters[-1].endswith("‍")
            or 0xFE00 <= code <= 0xFE0F
            or 0xE0100 <= code <= 0xE01EF
            or 0x1F3FB <= code <= 0x1F3FF
        )
        if joins:
            clusters[-1] += char
        else:
            clusters.append(char)
    return clusters


def asteroid_wheel_label(name):
    """The short asteroid label the Classic and Hamburg bi-wheels paint
    (item field ``wheelLabel``; every other wheel paints the full name): the
    name's first three letters and a period ("Maximiliandu" -> "Max."); a name
    of three letters or fewer stays whole. Shared prefixes are accepted; the
    full name stays in hover, the inspector, tables and lists. A numbered or provisional designation
    (a name starting with a digit) keeps today's label: returns None."""
    text = unicodedata.normalize("NFC", str(name or "")).strip()
    if not text or text[0].isdigit():
        return None
    letters = _graphemes(text)
    if len(letters) <= 3:
        return text
    return "".join(letters[:3]).rstrip() + "."


def _semantic_identity(*parts):
    """Build a stable internal identity without embedding presentation text."""
    return ":".join(str(part) for part in parts)


def shown_fixstar_indices(chrt, display_options=None):
    """Select stars against live visible inner objects, using each star's orb.

    The stored matrices describe construction-time contacts; display toggles
    must work without rebuilding charts or depending on a planet contact first.
    """
    opts = display_options if display_options is not None else chrt.options
    if not opts.aspect[chart_mod.Chart.CONJUNCTIO]:
        return set()
    targets = common.get_overlay_trigger_longitudes(chrt, opts)
    return {
        index
        for index, star in enumerate(chrt.fixstars.data)
        if common.chart_has_ring_direct_hit(
            chrt, opts, star[fixstars.FixStars.LON],
            opts.fixstars[star[fixstars.FixStars.NOMNAME]], targets=targets,
        )
    }


def export_fixstar_items(chrt, display_options=None, *, filter_hits=True):
    items = []
    fsdata = ensure_fixstars(chrt)
    shown = shown_fixstar_indices(chrt, display_options) if filter_hits else None
    configured_codes = list(getattr(chrt.options, "fixstars", {}).keys())
    naming_options = display_options or chrt.options
    for idx, star in enumerate(fsdata):
        if shown is not None and idx not in shown:
            continue
        name = astrology.display_fixstar_name(
            star[fixstars.FixStars.NOMNAME],
            naming_options,
            star[fixstars.FixStars.NAME],
        )
        display_lon = float(star[fixstars.FixStars.LON])
        d, m, s = util.decToDeg(display_lon)
        d, m = util.roundDeg(d % chart_mod.Chart.SIGN_DEG, m, s)
        label = f"{name} {d}\u00B0{str(m).zfill(2)}'"
        code = str(star[fixstars.FixStars.NOMNAME] or "")
        try:
            original_index = int(chrt.fixstars.mixed[idx])
            code = code or str(configured_codes[original_index])
        except Exception:
            pass
        item = export_ring_item(
            f"fixstar-{idx}",
            "fixstar",
            star[fixstars.FixStars.LON],
            label,
            segments=[{"text": label, "kind": "text"}],
            semantic_id=_semantic_identity("fixed-star", code or idx),
            motion_ref={"kind": "fixedStar", "code": code} if code else None,
        )
        # The wheel keeps the degree suffix, while compact semantic lists need
        # only the star's name.  Keep both representations in the payload.
        item["positionInLabel"] = True
        item["listLabel"] = name
        items.append(item)
    return items


def export_asteroid_items(chrt, role="primary", *, filter_hits=True, display_options=None):
    items = []
    # Coordinates belong to the chart; global ring eligibility belongs to the
    # current display options, even when this source owns a detached copy.
    opts = display_options if display_options is not None else chrt.options
    filter_hits = filter_hits and not bool(getattr(opts, "asteroid_outer_ring_all", False))
    for item in common.collect_asteroid_ring_items(chrt, opts, filter_hits=filter_hits):
        try:
            body_id = int(item["bodyId"])
            lon = float(item["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        label = str(item.get("name") or astrology.swe_get_planet_name(body_id))
        payload = export_ring_item(
            f"asteroid-{body_id}",
            "asteroid",
            lon,
            label,
            role=role,
            segments=[{"text": label, "kind": "text"}],
            semantic_id=_semantic_identity("ephemeris-body", body_id),
            motion_ref={"kind": "ephemerisBody", "bodyId": body_id},
        )
        speed = float(item.get("speed", 0.0) or 0.0)
        payload["speed"] = speed
        if speed < 0.0:
            payload["motion"] = "R"
        items.append(payload)
    return items


def export_hybrid_items(chrt, role="primary", *, filter_hits=True, display_options=None):
    items = []
    lots_supported = _point_supported(chrt, "lot")
    for index, item in enumerate(collect_hybrid_ring_items(chrt, filter_hits=filter_hits, display_options=display_options)):
        family = str(item.get("family") or "hybrid_hit")
        if family == "arabic_part" and not lots_supported:
            continue
        label = str(item.get("name") or family)
        try:
            lon = float(item["lon"])
        except (KeyError, TypeError, ValueError):
            continue
        motion_ref = None
        semantic_id = None
        if family == "asteroid" and item.get("bodyId") is not None:
            body_id = int(item["bodyId"])
            motion_ref = {"kind": "ephemerisBody", "bodyId": body_id}
            semantic_id = _semantic_identity("ephemeris-body", body_id)
        elif family == "fixstar" and item.get("starCode"):
            code = str(item["starCode"])
            motion_ref = {"kind": "fixedStar", "code": code}
            semantic_id = _semantic_identity("fixed-star", code)
        elif family == "arabic_part" and item.get("configIndex") is not None:
            config_index = int(item["configIndex"])
            motion_ref = {"kind": "arabicPart", "configIndex": config_index}
            semantic_id = _semantic_identity("arabic-part", config_index)
        elif family == "dodecatemoria" and item.get("bodyId") is not None:
            body_id = int(item["bodyId"])
            motion_ref = {
                "kind": "projection",
                "projection": "dodecatemoria",
                "source": {"kind": "planet", "bodyId": body_id},
            }
            semantic_id = _semantic_identity("dodecatemoria", "planet", body_id)
        payload = export_ring_item(
            f"hybrid-{family}-{semantic_id or index}",
            family,
            lon,
            label,
            role=role,
            segments=[{"text": label, "kind": "text"}],
            semantic_id=semantic_id or _semantic_identity("hybrid", family, index),
            motion_ref=motion_ref,
        )
        if family == "asteroid":
            speed = float(item.get("speed", 0.0) or 0.0)
            payload["speed"] = speed
            if speed < 0.0:
                payload["motion"] = "R"
        items.append(payload)
    return items


def export_row_ring_items(rows, family, role="primary"):
    items = []
    for idx, row in enumerate(rows):
        label = str(row[0])
        items.append(
            export_ring_item(
                f"{family}-{idx}",
                family,
                row[2],
                label,
                role=role,
                segments=[{"text": label, "kind": "text"}],
            )
        )
    return items


def export_midpoint_ring_items(chrt, *, filter_hits=True, display_options=None):
    items = []
    ensure_midpoints(chrt)
    opts = display_options if display_options is not None else chrt.options
    for idx, item in enumerate(common.collect_midpoint_ring_items(chrt, opts, filter_hits=filter_hits)):
        p1 = int(item["p1"])
        p2 = int(item["p2"])
        label = f"{common.common.get_planet_name(p1)}/{common.common.get_planet_name(p2)}"
        items.append(
            export_ring_item(
                f"midpoint-{idx}",
                "midpoint",
                item["lon"],
                label,
                segments=[
                    {"text": common.common.get_planet_glyph(p1), "kind": "planet", "seId": p1},
                    {"text": "/", "kind": "text"},
                    {"text": common.common.get_planet_glyph(p2), "kind": "planet", "seId": p2},
                ],
                semantic_id=_semantic_identity("midpoint", p1, p2),
                motion_ref={"kind": "midpoint", "p1": p1, "p2": p2},
            )
        )
    return items


@lru_cache(maxsize=512)
def lot_label_short_name(label):
    """Display alias in the name's own language; custom names keep their qualifiers."""
    for _menu, texts, _license in mtexts.langs.values():
        for source_key, short_key in (
            ("LotLabelMarriageName", "LotLabelMarriageShort"),
            ("LotLabelChildrenName", "LotLabelChildrenShort"),
            ("LotLabelJourneysName", "LotLabelJourneysShort"),
        ):
            source = texts.get(source_key)
            short = texts.get(short_key)
            if source and short and label.casefold() == source.casefold():
                return short
            if source and short and label.casefold().startswith(source.casefold() + " "):
                return short + label[len(source):]
    return None


def export_arabic_part_items(chrt, role="primary"):
    items = []
    part_entries = [
        (lot.lon, lot.name, "part:%03d" % idx, lot.index)
        for idx, lot in enumerate(ensure_lots(chrt))
    ]
    if (
        getattr(chrt, "fortune", None) is not None
        and bool(getattr(chrt.options, "showlof", False))
        and bool(getattr(chrt.options, "showlofouterring", False))
        and _point_supported(chrt, "fortune")
    ):
        try:
            part_entries.append((
                float(chrt.fortune.fortune[fortune.Fortune.LON]),
                mtexts.txts.get("LotOfFortune", "Fortuna"),
                "point:lof",
                None,
            ))
        except Exception:
            pass
    # Arabic Parts mode mirrors graphchart.drawChart's ARABICPARTS branch:
    # `apshow = range(len(parts_ap))`, so every computed part is drawn. The
    # direct-hit/conjunction filter belongs only to Hybrid Hits.
    for idx, (lon, label, search_object_id, config_index) in enumerate(part_entries):
        items.append(
            export_ring_item(
                f"arabic-part-{role}-{idx}",
                "arabic_part",
                lon,
                label,
                role=role,
                segments=[{"text": label, "kind": "text"}],
                search_object_id=search_object_id,
                semantic_id=(
                    "lot-of-fortune" if config_index is None
                    else _semantic_identity("arabic-part", int(config_index))
                ),
                motion_ref=(
                    {"kind": "fortune"} if config_index is None
                    else {"kind": "arabicPart", "configIndex": int(config_index)}
                ),
            )
        )
    return items


# Parallel Transit ring point-family matrix. The ring draws the transiting
# counterpart of every point the inner (radix) wheel draws, and nothing else.
# Membership comes from the inner wheel's own decisions (wheel_planet_ids,
# wheel_shows_fortune, export_vertex), so the two cannot drift.
#   supported: the inner wheel's bodies (planets, nodes, Chiron, apogee per
#     their Show switches), Asc and MC (as text), Vertex (as text, with Show
#     Vertex), Fortune (with Show Lot of Fortune).
#   asteroids: when the Asteroids outer-ring family is selected, the ring
#     also carries the transit chart's asteroids, exactly as a transit
#     biwheel's outer asteroid ring shows them: the same export_asteroid_items
#     call on the outer chart with the live display options (its contact
#     filter or "All active asteroids"). A biwheel draws them on their own
#     ring outside the outer bodies; this view has one ring, so they join it.
#   unsupported(reason):
#     Lots: the inner wheel draws them only in the outer-ring slot, which this
#       ring takes, so it draws none while the ring is on. The biwheel path
#       (export_arabic_part_items on the outer chart) would work the same way
#       as asteroids; it is left off because only asteroids were asked for.
#     Dsc, IC: the far ends of the Asc and MC axes the ring already marks.
#     house cusps: a house frame of the transit place, not transiting points.
#     prenatal syzygy, prenatal eclipse: birth-moment constructions; the
#       transit chart's own "prenatal" lunation is a different point.
#     fixed stars, midpoints, antiscia, contra-antiscia, dodecatemoria,
#       hybrid hits: outer-ring families, displaced by this ring like the
#       asteroids and Lots.


def _parallel_transit_text_item(item_id, lon, label, *, color=None):
    segment = {"text": label, "kind": "text"}
    if color:
        segment["color"] = color
    return export_ring_item(
        f"parallel-transit-{item_id}",
        "parallel_transits",
        lon,
        label,
        role="outer",
        segments=[segment],
        fit_policy="none",
    )


def export_parallel_transit_items(chrt, inner=None, point_options=None, asteroid_options=None):
    """The Parallel Transit ring: transiting points of transit chart *chrt*
    for exactly the points the inner wheel draws for chart *inner* (with the
    inner wheel's own *point_options*). Angles are written as text.

    *asteroid_options* (the live display options, passed only when the
    Asteroids family is selected) adds the transit chart's asteroids as a
    transit biwheel's outer ring would show them."""
    items = []
    if chrt is None:
        return items
    inner = inner if inner is not None else chrt
    for planet in export_planets(chrt, planet_ids=wheel_planet_ids(inner, point_options)):
        try:
            se_id = int(planet["seId"])
            lon = float(planet["longitude"])
        except Exception:
            continue
        label = planet_display_label(se_id, chrt.options)
        items.append(
            export_ring_item(
                f"parallel-transit-planet-{se_id}",
                "parallel_transits",
                lon,
                label,
                role="outer",
                segments=[{
                    "text": common.common.get_planet_glyph(se_id),
                    "kind": "planet",
                    "seId": se_id,
                    "color": planet.get("color"),
                }],
                fit_policy="none",
            )
        )
        if planet.get("motion"):
            items[-1]["motion"] = planet.get("motion")

    if _angle_longitudes(inner):
        angle_labels = {"asc": ("Asc", "Asc"), "mc": ("MC", "MC")}
        for key, lon in _angle_longitudes(chrt):
            if key in angle_labels:
                text_key, fallback = angle_labels[key]
                items.append(_parallel_transit_text_item(key, lon, mtexts.txts.get(text_key, fallback)))

    if export_vertex(inner, point_options=point_options) is not None and _point_supported(chrt, "vertex"):
        try:
            vertex_lon = float(chrt.houses.ascmc[houses.Houses.VERTEX])
        except Exception:
            vertex_lon = None
        if vertex_lon is not None:
            items.append(_parallel_transit_text_item(
                "vertex", vertex_lon, mtexts.txts.get("Vertex", "Vertex"),
                color=css_rgb(chrt.options.clrperegrin),
            ))

    if wheel_shows_fortune(inner) and getattr(chrt, "fortune", None) is not None:
        try:
            lof_lon = float(chrt.fortune.fortune[fortune.Fortune.LON])
        except Exception:
            lof_lon = None
        if lof_lon is not None:
            items.append(
                export_ring_item(
                    "parallel-transit-fortune",
                    "parallel_transits",
                    lof_lon,
                    mtexts.txts.get("LotOfFortune", "Fortuna"),
                    role="outer",
                    segments=[{
                        "text": common.common.fortune,
                        "kind": "glyph",
                        "color": css_rgb(chrt.options.clrsigns),
                    }],
                    fit_policy="none",
                )
            )

    if asteroid_options is not None:
        for asteroid in export_asteroid_items(chrt, role="outer", display_options=asteroid_options):
            item = _parallel_transit_text_item(asteroid["id"], asteroid["longitude"], asteroid["label"])
            for key in ("semanticId", "motionRef", "speed", "motion"):
                if key in asteroid:
                    item[key] = asteroid[key]
            items.append(item)

    return items


def _build_overlay_lon_helpers(chrt, antis=None):
    from antiscia import Antiscia

    target_chart = chrt
    ayanopt = getattr(chrt.options, "ayanamsha", 0)
    ayan = getattr(target_chart, "ayanamsha_offset", 0.0)
    if antis is None:
        # Classical/dodecatemoria callers retain the original standalone
        # helper behavior. Morin callers explicitly pass the chart's canonical
        # collection so latitude-bearing branches are never flattened here.
        antis = Antiscia(
            target_chart.planets.planets,
            target_chart.houses.ascmc,
            target_chart.fortune.fortune,
            getattr(target_chart, "obl", (0.0,))[0],
            ayanopt,
            ayan,
        )

    def antis_lon(lon):
        ant, _ = antis.calc(antis._to_tropical(lon))
        return ant

    def contra_lon(lon):
        _, cant = antis.calc(antis._to_tropical(lon))
        return cant

    def dodec_lon(lon):
        return antis.calcDodecatemoria(lon)

    return antis_lon, contra_lon, dodec_lon


def _ensure_chart_antiscia(chrt):
    """Return the chart's canonical antiscia collection for current options."""
    expected_morin = bool(getattr(chrt.options, "morin_antiscia", False))
    current = getattr(chrt, "antiscia", None)
    if current is not None and bool(getattr(current, "morin_antiscia", False)) == expected_morin:
        return current
    try:
        chrt.calcAntiscia()
        current = getattr(chrt, "antiscia", None)
    except Exception:
        current = None
    if current is not None and bool(getattr(current, "morin_antiscia", False)) == expected_morin:
        return current

    # Step/deferred charts may not have populated their optional technique
    # objects yet. Build the same canonical engine object Chart.calcAntiscia
    # uses, with the live doctrine option, rather than duplicating projection
    # geometry in the exporter.
    try:
        from antiscia import Antiscia

        return Antiscia(
            chrt.planets.planets,
            chrt.houses.ascmc,
            chrt.fortune.fortune,
            getattr(chrt, "obl", (0.0,))[0],
            getattr(chrt.options, "ayanamsha", 0),
            getattr(chrt, "ayanamsha_offset", 0.0),
            morin_antiscia=expected_morin,
        )
    except Exception:
        return None


def _morin_planet_projection_points(chrt, antis, kind, planet):
    """Yield ``(branch, longitude, direction)`` from canonical Morin math."""
    from antiscia import Antiscion

    direction_names = {
        Antiscion.UNDIRECTED: "undirected",
        Antiscion.SINISTER: "sinister",
        Antiscion.DEXTER: "dexter",
    }

    def direction_name(value):
        return direction_names.get(int(value or Antiscion.UNDIRECTED), "undirected")

    se_id = int(planet["seId"])
    if kind == "antiscia":
        primary = getattr(antis, "plantiscia", ()) or ()
        secondary = getattr(antis, "plantiscia_secondary", ()) or ()
        contra = False
    else:
        primary = getattr(antis, "plcontraant", ()) or ()
        secondary = getattr(antis, "plcontraant_secondary", ()) or ()
        contra = True

    # The chart-wide arrays are the source of truth for the ordinary planet
    # matrix. Chiron is an optional body outside that fixed matrix, so project
    # it through the same Antiscia engine helper when it is visible.
    if 0 <= se_id < len(primary):
        candidates = (
            ("primary", primary[se_id]),
            ("secondary", secondary[se_id] if se_id < len(secondary) else None),
        )
        for branch, point in candidates:
            if point is None or not bool(getattr(point, "valid", True)):
                continue
            yield (
                branch,
                float(point.lon),
                direction_name(getattr(point, "direction", 0)),
            )
        return

    from antiscia import Antiscia

    points = Antiscia.morin_projection_points(
        float(planet["longitude"]),
        float(planet.get("latitude", 0.0)),
        getattr(chrt, "obl", (0.0,))[0],
        getattr(chrt.options, "ayanamsha", 0),
        getattr(chrt, "ayanamsha_offset", 0.0),
        contra=contra,
    )
    for branch in ("primary", "secondary"):
        point = points.get(branch)
        if point is None or not bool(point.get("valid", True)):
            continue
        yield branch, float(point["lon"]), direction_name(point.get("direction", 0))


def _overlay_planet_segment(chrt, kind, se_id, longitude):
    segment = {
        "text": common.common.get_planet_glyph(se_id),
        "kind": "planet",
        "seId": se_id,
    }
    if kind == "dodecatemoria":
        from engine.dignity_display import minor_dignity_count

        # The projection is already in the selected zodiac. Paint its own
        # dignity, retaining the source body only for identity/individual colors.
        segment["dignity"] = DIGNITY_MAP.get(
            chart_mod.Chart.dignity(chrt, se_id, longitude), "peregrin"
        )
        segment["minorDignityCount"] = minor_dignity_count(chrt, se_id, longitude)
    return segment


def _export_varga_overlay_family_items(chrt, kind, role):
    """Export the radix-resolved projection factors retained by a Varga chart."""
    if getattr(chrt, "_varga_number", None) is None:
        return None
    cache = getattr(chrt, "_varga_overlay_longitudes", None)
    family = cache.get(kind) if isinstance(cache, dict) else None
    if not isinstance(family, dict):
        # Never reverse the documented operator order as a fallback. A Varga
        # without resolved source factors omits this optional Western overlay.
        return []

    if kind == "antiscia":
        suffix = "antiscia"
    elif kind == "contra_antiscia":
        suffix = "contra"
    else:
        suffix = "dodec"
    morin_planet_mode = (
        kind in ("antiscia", "contra_antiscia")
        and bool(getattr(chrt.options, "morin_antiscia", False))
    )
    projection = (
        "morin_antiscia" if kind == "antiscia" else "morin_contra_antiscia"
    ) if morin_planet_mode else kind
    direction_names = {1: "sinister", 2: "dexter"}
    planets_by_id = family.get("planets") if isinstance(family.get("planets"), dict) else {}
    items = []
    for index, planet in enumerate(export_planets(chrt)):
        se_id = int(planet["seId"])
        points = planets_by_id.get(se_id, ()) or ()
        branch_count = len(points)
        for point in points:
            try:
                projected_lon = float(point["longitude"])
            except (KeyError, TypeError, ValueError):
                continue
            branch = str(point.get("branch") or "primary")
            item_id = (
                f"{suffix}-planet-{se_id}-{branch}"
                if morin_planet_mode
                else f"{suffix}-planet-{index}"
            )
            semantic_id = (
                _semantic_identity(projection, "planet", se_id, branch)
                if morin_planet_mode
                else _semantic_identity(kind, "planet", se_id)
            )
            motion_ref = {
                "kind": "projection",
                "projection": projection,
                "source": {"kind": "planet", "bodyId": se_id},
            }
            if morin_planet_mode:
                motion_ref.update({
                    "branch": branch,
                    "branchCount": branch_count,
                    "branchDirection": direction_names.get(
                        int(point.get("direction", 0) or 0), "undirected"
                    ),
                })
            items.append(
                export_ring_item(
                    item_id,
                    kind,
                    projected_lon,
                    overlay_source_display_label(se_id, kind, chrt.options),
                    role=role,
                    segments=[_overlay_planet_segment(chrt, kind, se_id, projected_lon)],
                    semantic_id=semantic_id,
                    motion_ref=motion_ref,
                )
            )

    fortune_point = family.get("fortune")
    if (
        isinstance(fortune_point, dict)
        and getattr(chrt.options, "showlof", True)
        and getattr(chrt, "fortune", None) is not None
    ):
        fortune_label = str(mtexts.txts.get("LotOfFortune", "Fortuna"))
        item = export_ring_item(
            f"{suffix}-fortune",
            kind,
            float(fortune_point["longitude"]),
            fortune_label,
            role=role,
            segments=[{"text": common.common.fortune, "kind": "glyph"}],
            semantic_id=_semantic_identity(kind, "fortune"),
            motion_ref={
                "kind": "projection",
                "projection": kind,
                "source": {"kind": "fortune"},
            },
        )
        item["listLabel"] = overlay_list_display_label(fortune_label, kind)
        items.append(item)

    angle_points = family.get("angles") if isinstance(family.get("angles"), dict) else {}
    for angle_key, label in (
        ("asc", mtexts.txts.get("StripAsc", "A")),
        ("mc", mtexts.txts.get("StripMC", "M")),
    ):
        point = angle_points.get(angle_key)
        if not isinstance(point, dict):
            continue
        item = export_ring_item(
            f"{suffix}-{angle_key}",
            kind,
            float(point["longitude"]),
            label,
            role=role,
            segments=[{"text": label, "kind": "text"}],
            semantic_id=_semantic_identity(kind, angle_key),
            motion_ref={
                "kind": "projection",
                "projection": kind,
                "source": {"kind": "angleSource", "angle": angle_key},
            },
        )
        item["listLabel"] = overlay_list_display_label(
            str(mtexts.txts.get("Asc" if angle_key == "asc" else "MC", angle_key)),
            kind,
        )
        items.append(item)
    items.sort(key=lambda item: item["longitude"])
    return items


def export_overlay_family_items(chrt, kind, role="primary"):
    varga_items = _export_varga_overlay_family_items(chrt, kind, role)
    if varga_items is not None:
        return varga_items
    morin_planet_mode = (
        kind in ("antiscia", "contra_antiscia")
        and bool(getattr(chrt.options, "morin_antiscia", False))
    )
    chart_antiscia = _ensure_chart_antiscia(chrt) if morin_planet_mode else None
    antis_lon, contra_lon, dodec_lon = _build_overlay_lon_helpers(
        chrt,
        antis=chart_antiscia if morin_planet_mode else None,
    )
    if kind == "antiscia":
        calc_fn = antis_lon
        suffix = "antiscia"
    elif kind == "contra_antiscia":
        calc_fn = contra_lon
        suffix = "contra"
    else:
        calc_fn = dodec_lon
        suffix = "dodec"

    items = []
    exported_planets = export_planets(chrt)
    if morin_planet_mode and chart_antiscia is not None:
        projection = "morin_antiscia" if kind == "antiscia" else "morin_contra_antiscia"
        for planet in exported_planets:
            se_id = int(planet["seId"])
            projected_points = list(_morin_planet_projection_points(
                chrt,
                chart_antiscia,
                kind,
                planet,
            ))
            branch_count = len(projected_points)
            for branch, projected_lon, branch_direction in projected_points:
                items.append(
                    export_ring_item(
                        f"{suffix}-planet-{se_id}-{branch}",
                        kind,
                        projected_lon,
                        overlay_source_display_label(se_id, kind, chrt.options),
                        role=role,
                        segments=[{
                            "text": common.common.get_planet_glyph(se_id),
                            "kind": "planet",
                            "seId": se_id,
                        }],
                        semantic_id=_semantic_identity(projection, "planet", se_id, branch),
                        motion_ref={
                            "kind": "projection",
                            "projection": projection,
                            "branch": branch,
                            "branchCount": branch_count,
                            "branchDirection": branch_direction,
                            "source": {"kind": "planet", "bodyId": se_id},
                        },
                    )
                )
    elif not morin_planet_mode:
        for idx, planet in enumerate(exported_planets):
            se_id = int(planet["seId"])
            projected_lon = calc_fn(float(planet["longitude"]))
            items.append(
                export_ring_item(
                    f"{suffix}-planet-{idx}",
                    kind,
                    projected_lon,
                    overlay_source_display_label(se_id, kind, chrt.options),
                    role=role,
                    segments=[_overlay_planet_segment(chrt, kind, se_id, projected_lon)],
                    semantic_id=_semantic_identity(kind, "planet", se_id),
                    motion_ref={
                        "kind": "projection",
                        "projection": kind,
                        "source": {"kind": "planet", "bodyId": se_id},
                    },
                )
            )

    if (
        getattr(chrt.options, "showlof", True)
        and getattr(chrt, "fortune", None) is not None
        and _point_supported(chrt, "fortune")
    ):
        fortune_label = str(mtexts.txts.get("LotOfFortune", "Fortuna"))
        item = export_ring_item(
            f"{suffix}-fortune",
            kind,
            calc_fn(float(chrt.fortune.fortune[fortune.Fortune.LON])),
            fortune_label,
            role=role,
            # graphchart.drawAntis draws the Lot's Morinus glyph (common.common.fortune)
            # at the projected longitude, not a text label -> emit a symbols-font glyph
            # segment so the renderer matches the desktop.
            segments=[{"text": common.common.fortune, "kind": "glyph"}],
            semantic_id=_semantic_identity(kind, "fortune"),
            motion_ref={
                "kind": "projection",
                "projection": kind,
                "source": {"kind": "fortune"},
            },
        )
        item["listLabel"] = overlay_list_display_label(fortune_label, kind)
        items.append(item)

    # graphchart.drawAntis labels Asc/MC with the stripped single letters
    # (mtexts StripAsc='A' / StripMC='M') in the antis text font, not the
    # full "Asc"/"MC" words; mirror that for the projected glyph ring.
    for angle_key, angle_idx, label in (
        ("asc", houses.Houses.ASC, mtexts.txts.get("StripAsc", "A")),
        ("mc", houses.Houses.MC, mtexts.txts.get("StripMC", "M")),
    ):
        if not _point_supported(chrt, angle_key):
            continue
        item = export_ring_item(
            f"{suffix}-{angle_key}",
            kind,
            calc_fn(float(chrt.houses.ascmc[angle_idx])),
            label,
            role=role,
            segments=[{"text": label, "kind": "text"}],
            semantic_id=_semantic_identity(kind, angle_key),
            motion_ref={
                "kind": "projection",
                "projection": kind,
                "source": {"kind": "angleSource", "angle": angle_key},
            },
        )
        item["listLabel"] = overlay_list_display_label(
            str(mtexts.txts.get("Asc" if angle_key == "asc" else "MC", angle_key)),
            kind,
        )
        items.append(item)
    items.sort(key=lambda item: item["longitude"])
    return items


def _interchart_click_enabled_aspects(options):
    major_only = not bool(getattr(options, "exclusive_aspects_on_click_show_minor", True))
    return [
        (not major_only) or _is_major_aspect_type(aspect_type)
        for aspect_type in range(chart_mod.Chart.ASPECT_NUM)
    ]


def _interchart_point_aspect(
    primary,
    comparison,
    primary_lon,
    comparison_lon,
    primary_orbs,
    comparison_orbs,
    options,
    enabled_aspects,
    traditional_filter,
):
    best_asp = None
    best_delta = None
    best_distance = None
    combine = orb_policy.combiner(options)
    for aspect_type in range(chart_mod.Chart.ASPECT_NUM):
        if not enabled_aspects[aspect_type]:
            continue
        if not interchartaspects._passes_traditional_filter(
            aspect_type,
            primary_lon,
            comparison_lon,
            primary,
            comparison,
            options,
            enabled=traditional_filter,
        ):
            continue

        orb = combine(float(primary_orbs[aspect_type]), float(comparison_orbs[aspect_type]))
        delta, distance = interchartaspects._aspect_delta(primary_lon, comparison_lon, aspect_type)
        if delta > orb:
            continue
        if best_delta is None or delta < best_delta:
            asp = chart_mod.Asp()
            asp.typ = aspect_type
            asp.aspdif = delta
            asp.max_orb = orb
            asp.dif = distance
            asp.exact = delta <= getattr(options, "exact", 0.0)
            asp.appl = False
            best_asp = asp
            best_delta = delta
            best_distance = distance

    if best_asp is not None:
        best_asp.dif = best_distance if best_distance is not None else 0.0
    return best_asp


def _zero_orbs():
    return [0.0] * chart_mod.Chart.ASPECT_NUM


_TECHNIQUE_STANDARD_BODY_IDS = (
    *range(astrology.SE_SUN, astrology.SE_PLUTO + 1),
    astrology.SE_MEAN_NODE,
    astrology.SE_TRUE_NODE,
    astrology.SE_CHIRON,
    astrology.SE_MEAN_APOG,
    astrology.SE_OSCU_APOG,
)


def _technique_body(chrt, body_id):
    getter = getattr(chrt, "get_planet_body", None)
    if callable(getter):
        try:
            body = getter(body_id)
        except Exception:
            body = None
        if body is not None:
            return body
    try:
        return common.common.get_chart_planet(chrt, body_id)
    except Exception:
        return None


def _technique_body_orbs(chrt, options, body_id):
    try:
        orb_index = int(chrt.get_planet_orb_index(body_id))
    except Exception:
        if body_id in (astrology.SE_CHIRON, astrology.SE_MEAN_APOG, astrology.SE_OSCU_APOG):
            orb_index = astrology.SE_PLUTO
        elif body_id == astrology.SE_TRUE_NODE:
            orb_index = astrology.SE_MEAN_NODE
        else:
            orb_index = int(body_id)
    try:
        source = list(orb_policy.contributions(options)[orb_index])
    except Exception:
        return _zero_orbs()
    return [
        float(source[index]) if index < len(source) else 0.0
        for index in range(chart_mod.Chart.ASPECT_NUM)
    ]


def technique_aspect_endpoints(chrt, options=None):
    """Return every chart-computable standard endpoint used by techniques.

    This is deliberately a calculation registry, not a wheel-visibility
    registry. Display gates (including nodes, trans-Saturnians, Chiron,
    Fortune, Vertex, prenatal Syzygy, and prenatal Eclipse) never change membership. Active
    outer-ring families are separate typed sources and are not included here.
    """
    technique_options = options if options is not None else chrt.options
    endpoints = []

    for body_id in _TECHNIQUE_STANDARD_BODY_IDS:
        body = _technique_body(chrt, body_id)
        if body is None:
            continue
        key = planet_id_from_se_id(body_id)
        if key is None:
            continue
        try:
            lon = float(body.data[planets.Planet.LONG])
        except Exception:
            continue
        endpoints.append(
            {
                "key": key,
                "kind": "planet",
                "lon": lon,
                "orbs": _technique_body_orbs(chrt, technique_options, body_id),
            }
        )

    try:
        angle_orbs = [
            float(value)
            for value in list(technique_options.orbisAscMC)[:chart_mod.Chart.ASPECT_NUM]
        ]
    except Exception:
        angle_orbs = _zero_orbs()
    if len(angle_orbs) < chart_mod.Chart.ASPECT_NUM:
        angle_orbs.extend([0.0] * (chart_mod.Chart.ASPECT_NUM - len(angle_orbs)))
    for key, lon in _angle_longitudes(chrt):
        endpoints.append(
            {
                "key": key,
                "kind": "angle",
                "lon": float(lon),
                "orbs": angle_orbs[:],
            }
        )

    try:
        fortune_lon = (
            float(chrt.fortune.fortune[fortune.Fortune.LON])
            if _point_supported(chrt, "fortune")
            else None
        )
    except Exception:
        fortune_lon = None
    if fortune_lon is not None:
        endpoints.append(
            {
                "key": "fortune",
                "kind": "fortune",
                "lon": fortune_lon,
                "orbs": _zero_orbs(),
            }
        )

    try:
        vertex_lon = (
            float(chrt.houses.ascmc[houses.Houses.VERTEX])
            if _point_supported(chrt, "vertex")
            else None
        )
    except Exception:
        vertex_lon = None
    if vertex_lon is not None:
        endpoints.append(
            {
                "key": "vertex",
                "kind": "vertex",
                "lon": vertex_lon,
                "orbs": _zero_orbs(),
            }
        )

    syzygy_lon = _ensure_syzygy_lon(chrt)
    if syzygy_lon is not None:
        endpoints.append(
            {
                "key": "syzygy",
                "kind": "syzygy",
                "lon": float(syzygy_lon),
                "orbs": _zero_orbs(),
            }
        )

    try:
        _eclipse_event, _eclipse_jd, eclipse_lon = eclipses.selected_prenatal_eclipse_point(
            chrt, technique_options
        )
    except Exception:
        eclipse_lon = None
    if eclipse_lon is not None:
        endpoints.append(
            {
                "key": "eclipse",
                "kind": "eclipse",
                "lon": float(eclipse_lon),
                "orbs": _zero_orbs(),
            }
        )

    return endpoints


def _interchart_planet_endpoints(chrt, options):
    endpoints = []
    try:
        planet_ids = chrt.get_visible_aspect_planet_ids(include_chiron=True)
    except Exception:
        planet_ids = common.common.get_visible_chart_planet_ids(
            chrt,
            options,
            include_descnode=True,
            include_chiron=True,
        )
    for planet_id in planet_ids:
        key = planet_id_from_se_id(planet_id)
        if key is None:
            continue
        body = common.common.get_chart_planet(chrt, planet_id)
        if body is None:
            continue
        try:
            orbs = orb_policy.contributions(options)[chrt.get_planet_orb_index(planet_id)]
        except Exception:
            continue
        endpoints.append(
            {
                "key": key,
                "kind": "planet",
                "lon": float(body.data[planets.Planet.LONG]),
                "orbs": orbs,
            }
        )
    return endpoints


def _interchart_point_endpoints(chrt, options):
    endpoints = []
    angle_orbs = getattr(options, "orbisAscMC", None)
    if angle_orbs is not None:
        for key, lon in _angle_longitudes(chrt):
            endpoints.append(
                {
                    "key": key,
                    "kind": "angle",
                    "lon": float(lon),
                    "orbs": angle_orbs,
                }
            )
    if (
        getattr(options, "showlof", True)
        and getattr(chrt, "fortune", None) is not None
        and _point_supported(chrt, "fortune")
    ):
        try:
            endpoints.append(
                {
                    "key": "fortune",
                    "kind": "fortune",
                    "lon": float(chrt.fortune.fortune[fortune.Fortune.LON]),
                    "orbs": _zero_orbs(),
                }
            )
        except Exception:
            pass
    vertex = export_vertex(chrt)
    if vertex is not None:
        try:
            endpoints.append(
                {
                    "key": "vertex",
                    "kind": "vertex",
                    "lon": float(vertex["longitude"]),
                    "orbs": _zero_orbs(),
                }
            )
        except Exception:
            pass
    syzygy_payload = export_syzygy(chrt)
    if syzygy_payload is not None:
        try:
            endpoints.append(
                {
                    "key": "syzygy",
                    "kind": "syzygy",
                    "lon": float(syzygy_payload["longitude"]),
                    "orbs": _zero_orbs(),
                }
            )
        except Exception:
            pass
    eclipse_payload = export_recent_eclipse(chrt)
    if eclipse_payload is not None:
        try:
            endpoints.append(
                {
                    "key": "eclipse",
                    "kind": "eclipse",
                    "lon": float(eclipse_payload["longitude"]),
                    "orbs": _zero_orbs(),
                }
            )
        except Exception:
            pass
    return endpoints


def _interchart_click_endpoints(chrt, options, *, include_cusps=False):
    endpoints = _interchart_planet_endpoints(chrt, options) + _interchart_point_endpoints(chrt, options)
    if include_cusps:
        endpoints.extend(
            {"key": key, "kind": "cusp", "lon": lon, "orbs": options.orbisAscMC}
            for key, lon in _cusp_longitudes(chrt)
        )
    return endpoints


def _endpoint_selectable_for_pair(selected, other, options):
    selected_key = selected["key"]
    other_key = other["key"]
    # Adding cusp targets must not change existing body/angle selections.
    if other["kind"] == "cusp":
        return False
    if _is_node_aspect_key(selected_key):
        return True
    if _is_node_aspect_key(other_key) and not getattr(options, "aspectstonodes", False):
        return False
    if selected_key == "fortune":
        return True
    if other_key == "fortune" and not getattr(options, "showaspectstolof", False):
        return False
    if selected_key == "vertex":
        return True
    if other_key == "vertex" and not getattr(options, "showaspectstovertex", False):
        return False
    if selected_key in ("syzygy", "eclipse") or other_key in ("syzygy", "eclipse"):
        return True
    return True


def _interchart_selection_keys(inner_endpoint, outer_endpoint, options):
    keys = []
    if _endpoint_selectable_for_pair(inner_endpoint, outer_endpoint, options):
        keys.append(str(inner_endpoint["key"]))
    if _endpoint_selectable_for_pair(outer_endpoint, inner_endpoint, options):
        keys.append(f"outer:{outer_endpoint['key']}")
    return keys


def _is_pd_in_chart(chrt):
    """A celestial PDs-in-Chart chart (``pd_in_chart.compute_celestial_pd_chart``)."""
    return getattr(chrt, "_pd_natal_sky", None) is not None


def export_pd_row_interchart_aspect_data(primary, comparison):
    """A PD chart's lines to its radix: the PD list's rows near its arc.

    The list decides, never the drawn longitudes: the same rows, window and
    solid rule as the terrestrial wheel (``ascensional_scene.pd_row_lines``),
    between the markers this wheel draws.  Click selection filters them.
    """
    from webapp.daemon import ascensional_scene

    def keys(chrt):
        return {
            str(endpoint["key"])
            for endpoint in _interchart_click_endpoints(chrt, primary.options, include_cusps=True)
        }

    aspects = ascensional_scene.zodiac_pd_row_aspects(comparison, keys(primary), keys(comparison))
    aspects.sort(key=lambda row: (str(row["inner"]), str(row["outer"]), int(row["type"])))
    return {"aspects": aspects, "bodyAspects": {}}


def export_interchart_aspects(primary, comparison):
    return export_interchart_aspect_data(primary, comparison)["aspects"]


MULTIWHEEL_CONJUNCTION_ORB_SCALE = 0.5


def export_multiwheel_conjunctions(ring_charts, display_options):
    """Compact cross-ring conjunction verdicts for multi-wheel foot paint.

    This deliberately reuses the established inter-chart endpoint registry and
    point-aspect engine, including angles and visible chart points. It does not
    export an aspect web or click adjacency, and it never asks the renderer to
    decide aspect meaning.
    """
    if len(ring_charts) < 3 or display_options is None:
        return []
    enabled_aspects = [False] * chart_mod.Chart.ASPECT_NUM
    try:
        enabled_aspects[chart_mod.Chart.CONJUNCTIO] = bool(
            display_options.aspect[chart_mod.Chart.CONJUNCTIO]
        )
    except (AttributeError, IndexError, TypeError):
        return []
    if not enabled_aspects[chart_mod.Chart.CONJUNCTIO]:
        return []

    show_node_aspects = bool(getattr(display_options, "aspectstonodes", False))
    endpoints_by_ring = [
        _interchart_click_endpoints(chrt, display_options)
        for chrt in ring_charts
    ]
    rows = []
    for inner_ring in range(len(ring_charts) - 1):
        for outer_ring in range(inner_ring + 1, len(ring_charts)):
            inner_chart = ring_charts[inner_ring]
            outer_chart = ring_charts[outer_ring]
            inner_endpoints = endpoints_by_ring[inner_ring]
            outer_endpoints = endpoints_by_ring[outer_ring]
            for inner_endpoint in inner_endpoints:
                for outer_endpoint in outer_endpoints:
                    inner_key = inner_endpoint["key"]
                    outer_key = outer_endpoint["key"]
                    if _is_node_aspect_key(inner_key) and _is_node_aspect_key(outer_key):
                        continue
                    if not show_node_aspects and (
                        _is_node_aspect_key(inner_key) or _is_node_aspect_key(outer_key)
                    ):
                        continue
                    aspect = _interchart_point_aspect(
                        inner_chart,
                        outer_chart,
                        float(inner_endpoint["lon"]),
                        float(outer_endpoint["lon"]),
                        inner_endpoint["orbs"],
                        outer_endpoint["orbs"],
                        display_options,
                        enabled_aspects,
                        False,
                    )
                    if aspect is None or int(getattr(aspect, "typ", -1)) != chart_mod.Chart.CONJUNCTIO:
                        continue
                    orb = float(getattr(aspect, "aspdif", 0.0))
                    max_orb = (
                        float(getattr(aspect, "max_orb", 0.0))
                        * MULTIWHEEL_CONJUNCTION_ORB_SCALE
                    )
                    if max_orb <= 0.0 or orb > max_orb:
                        continue
                    rows.append({
                        "innerRing": inner_ring,
                        "outerRing": outer_ring,
                        "inner": inner_key,
                        "outer": outer_key,
                        "orb": orb,
                        "maxOrb": max_orb,
                    })
    return sorted(
        rows,
        key=lambda row: (
            row["innerRing"],
            row["outerRing"],
            row["inner"],
            row["outer"],
        ),
    )


def export_interchart_aspect_data(primary, comparison):
    if primary is None or comparison is None:
        return {"aspects": [], "bodyAspects": {}}

    rows = {}
    by_selector = {}

    def add_row(outer, inner, asp, field, selection_keys=()):
        if outer is None or inner is None:
            return
        if field == "showsNormally":
            if not getattr(primary.options, "aspectstonodes", False) and (
                _is_node_aspect_key(outer) or _is_node_aspect_key(inner)
            ):
                return
        key = (outer, inner, int(asp.typ))
        row = rows.setdefault(
            key,
            {
                "outer": outer,
                "inner": inner,
                "type": int(asp.typ),
                "orb": float(getattr(asp, "aspdif", 0.0)),
                "maxOrb": float(getattr(asp, "max_orb", 0.0)),
                "exact": bool(getattr(asp, "exact", False)),
                "applying": bool(getattr(asp, "appl", False)),
                "showsNormally": False,
                "showsOnClick": False,
            },
        )
        row[field] = True
        if field == "showsOnClick":
            for selection_key in selection_keys:
                by_selector.setdefault(selection_key, []).append(row)

    def add_rows(aspect_rows, field):
        for outer_idx, inner_idx, asp in aspect_rows:
            outer = planet_id_from_se_id(outer_idx)
            inner = planet_id_from_se_id(inner_idx)
            add_row(outer, inner, asp, field)

    add_rows(
        interchartaspects.calc_planetary_interchart_aspects(
            primary, comparison, primary.options,
            include_descnode=bool(getattr(primary.options, "aspectstonodes", False)),
        ),
        "showsNormally",
    )
    click_enabled_aspects = _interchart_click_enabled_aspects(primary.options)
    click_traditional_filter = bool(getattr(primary.options, "exclusive_aspects_on_click_traditional", False))
    inner_endpoints = _interchart_click_endpoints(primary, primary.options, include_cusps=True)
    outer_endpoints = _interchart_click_endpoints(comparison, primary.options, include_cusps=True)
    # Empty cusp buckets are authoritative too: the renderer must not fall
    # back to rows that belong to a different click selector.
    for prefix, endpoints in (("", inner_endpoints), ("outer:", outer_endpoints)):
        for endpoint in endpoints:
            if endpoint["kind"] == "cusp":
                by_selector[prefix + endpoint["key"]] = []
    for inner_endpoint in inner_endpoints:
        for outer_endpoint in outer_endpoints:
            selection_keys = _interchart_selection_keys(inner_endpoint, outer_endpoint, primary.options)
            if not selection_keys:
                continue
            if _is_node_aspect_key(inner_endpoint["key"]) and _is_node_aspect_key(outer_endpoint["key"]):
                continue
            asp = _interchart_point_aspect(
                primary,
                comparison,
                float(inner_endpoint["lon"]),
                float(outer_endpoint["lon"]),
                inner_endpoint["orbs"],
                outer_endpoint["orbs"],
                primary.options,
                click_enabled_aspects,
                click_traditional_filter,
            )
            if asp is None:
                continue
            add_row(
                outer_endpoint["key"],
                inner_endpoint["key"],
                asp,
                "showsOnClick",
                selection_keys=selection_keys,
            )
    aspects = sorted(
        rows.values(),
        key=lambda row: (str(row["inner"]), str(row["outer"]), int(row["type"])),
    )
    return {
        "aspects": aspects,
        "bodyAspects": {
            key: sorted(
                value,
                key=lambda row: (str(row["inner"]), str(row["outer"]), int(row["type"])),
            )
            for key, value in by_selector.items()
        },
    }


def render_invalidation_payload(overlay_render_mode):
    """Canvas layer invalidation contract, mirroring the wx drawBkg modes.

    full: normal drawBkg pass; all layers are current.
    deferred: chart paints now; outer overlay labels follow shortly.
    step_fast: arrow-key step burst; the full visible wheel geometry, moving
    bodies, chart-dependent outer-ring labels, and hover regions refresh from
    the stepped snapshot. Only expensive non-frame overlay facts are skipped by
    the exporter and filled by the settle/full pass.
    """
    if overlay_render_mode == "step_fast":
        return {
            "geometry": True,
            "dynamic": True,
            "outerLabel": True,
            "deferredOuterLabel": False,
        }
    if overlay_render_mode == "deferred":
        return {
            "geometry": True,
            "dynamic": True,
            "outerLabel": False,
            "deferredOuterLabel": True,
        }
    return {
        "geometry": True,
        "dynamic": True,
        "outerLabel": True,
        "deferredOuterLabel": False,
    }


def _record_perf_phase(perf, name, started_at):
    if perf is None:
        return
    perf.setdefault("phases", []).append({
        "name": name,
        "ms": (time.perf_counter() - started_at) * 1000.0,
    })


def _timed_export(perf, name, fn):
    started_at = time.perf_counter()
    result = fn()
    _record_perf_phase(perf, name, started_at)
    return result


def render_variant_for_theme(theme) -> str:
    """Map the persisted wheel-layout enum to the renderer contract."""
    try:
        value = int(theme)
    except (TypeError, ValueError):
        value = 0
    if value == 1:
        return "round-compact"
    if value == 2:
        return "round-anglo"
    if value == 3:
        return "round-houses"
    if value == 4:
        return "round-cusps"
    return "round-classic"


def export_snapshot(
    primary,
    comparison=None,
    radix=None,
    anchor=None,
    overlay_render_mode="full",
    live_options=None,
    perf=None,
    overlay_display_datetime=None,
    overlay_cursor_jd=None,
    overlay_sky=None,
    parallel_transit=None,
    rings=None,
    include_zodiacal_contacts=True,
    primary_point_options=None,
):
    # ``rings`` is the ordered multi-wheel membership, innermost first, and is
    # supplied only for three or more rings (webapp/daemon/chart_rings.py). The
    # two-chart wheel passes nothing and keeps this function's established
    # behaviour byte for byte. ``primaryChart``/``comparisonChart`` stay
    # populated as ring 1 and ring N so every existing consumer — tables,
    # inspector, corner labels — keeps working while the renderer is widened.
    ring_charts = [chrt for chrt in (rings or []) if chrt is not None]
    if len(ring_charts) < 3:
        ring_charts = []
    export_options = _timed_export(
        perf,
        "resolve_options",
        lambda: _resolve_live_export_options(primary, live_options),
    )
    option_outer_mode = _timed_export(
        perf,
        "resolve_outer_mode",
        lambda: OUTER_RING_MODE_MAP.get(
            int(getattr(export_options, "showfixstars", 0) or 0),
            "none",
        ),
    )
    parallel_transit_items = _timed_export(
        perf,
        "outer.parallel_transits",
        lambda: export_parallel_transit_items(
            parallel_transit, primary, primary_point_options,
            asteroid_options=export_options if option_outer_mode == "asteroids" else None,
        ),
    )
    active_outer_mode = "parallel_transits" if parallel_transit_items else option_outer_mode
    # A step frame can only draw the currently selected outer-ring family. The
    # previous snapshot remains retained in the frontend, so calculating and
    # serializing every inactive family here is pure latency (Arabic Parts alone
    # can cost ~10 ms). Full/deferred snapshots still populate the complete set.
    include_all_outer_modes = overlay_render_mode != "step_fast"
    outer_ring_items = {}

    def include_outer(mode, builder):
        if include_all_outer_modes or active_outer_mode == mode:
            outer_ring_items[mode] = _timed_export(perf, f"outer.{mode}", builder)

    include_outer("fixstars", lambda: export_fixstar_items(primary, export_options))
    include_outer("asteroids", lambda: (
            export_asteroid_items(comparison, role="outer", display_options=export_options)
            if comparison is not None
            else export_asteroid_items(primary, display_options=export_options)
        ))
    include_outer("midpoints", lambda: export_midpoint_ring_items(primary, display_options=export_options))
    include_outer("hybrid_hits", lambda: export_hybrid_items(primary, display_options=export_options))
    include_outer("antiscia", lambda: export_overlay_family_items(
            comparison if comparison is not None else primary,
            "antiscia",
            role="outer" if comparison is not None else "primary",
        ))
    include_outer("dodecatemoria", lambda: export_overlay_family_items(
            comparison if comparison is not None else primary,
            "dodecatemoria",
            role="outer" if comparison is not None else "primary",
        ))
    include_outer("contra_antiscia", lambda: export_overlay_family_items(
            comparison if comparison is not None else primary,
            "contra_antiscia",
            role="outer" if comparison is not None else "primary",
        ))
    include_outer("arabic_parts", lambda: (
            export_arabic_part_items(comparison, role="outer") if comparison is not None else export_arabic_part_items(primary)
        ))
    if include_all_outer_modes or active_outer_mode == "parallel_transits":
        outer_ring_items["parallel_transits"] = parallel_transit_items
    if perf is not None:
        perf["outerRingCounts"] = {
            key: len(value) if hasattr(value, "__len__") else 0
            for key, value in outer_ring_items.items()
        }
    active_click_points = outer_ring_items.get(active_outer_mode, ())
    overlay_radix = radix if radix is not None else primary
    include_auxiliary_body_aspects = overlay_render_mode != "step_fast" and include_zodiacal_contacts
    comparison_whole_sign = bool(
        comparison is not None and _export_house_system_code(primary) == "N"
    )
    # Three or more rings draw no ambient cross-ring aspect web at all: the
    # resting wheel shows ring 1's own figure, exactly like a single wheel, and
    # cross-ring aspects are answered per click. Measured, the precomputed
    # click adjacency is 85% of this call's cost (2.10 of 2.47 ms per pair, 441
    # endpoint probes), so skipping it here is also what makes N rings cheap —
    # one selected body against one other ring costs 0.091 ms on demand.
    interchart_aspect_data = (
        {"aspects": [], "bodyAspects": {}}
        if ring_charts or not include_zodiacal_contacts
        else _timed_export(
            perf,
            "interchart_aspect_data",
            # A PD chart's lines are its list rows, not chart-orb geometry.
            lambda: (export_pd_row_interchart_aspect_data(primary, comparison)
                     if _is_pd_in_chart(comparison) and not _is_pd_in_chart(primary)
                     else export_interchart_aspect_data(primary, comparison)),
        )
    )
    multiwheel_conjunctions = _timed_export(
        perf,
        "multiwheel_conjunctions",
        lambda: export_multiwheel_conjunctions(ring_charts, export_options),
    ) if ring_charts and include_zodiacal_contacts else []
    # A multi-wheel's primary and comparison charts are also its first and last
    # rings. Export every distinct chart once, then reuse those payload objects
    # for the compatibility slots below. JSON still exposes the established
    # fields, while chart export/click-adjacency work no longer runs twice on
    # every coordinated step.
    ring_payloads = [
        _timed_export(
            perf,
            "chart.ring%d" % (index + 1),
            lambda chrt=ring_chart, index=index: export_chart(
                chrt,
                overlay_render_mode,
                include_body_aspects=include_auxiliary_body_aspects,
                include_zodiacal_contacts=include_zodiacal_contacts,
                perf=perf,
                perf_prefix="chart.ring%d" % (index + 1),
                overlay_radix=overlay_radix,
                display_options=export_options,
                comparison_whole_sign=comparison_whole_sign,
            ),
        )
        for index, ring_chart in enumerate(ring_charts)
    ]
    ring_payload_by_identity = {
        id(ring_chart): payload
        for ring_chart, payload in zip(ring_charts, ring_payloads)
    }
    primary_payload = ring_payload_by_identity.get(id(primary))
    if primary_payload is None:
        primary_payload = _timed_export(
            perf,
            "chart.primary",
            lambda: export_chart(
                primary,
                overlay_render_mode,
                click_point_items=active_click_points,
                include_body_aspects=include_zodiacal_contacts,
                include_zodiacal_contacts=include_zodiacal_contacts,
                perf=perf,
                perf_prefix="chart.primary",
                overlay_radix=overlay_radix,
                overlay_display_datetime=overlay_display_datetime if comparison is None else None,
                overlay_cursor_jd=overlay_cursor_jd if comparison is None else None,
                overlay_sky=overlay_sky if comparison is None else None,
                display_options=export_options,
                comparison_whole_sign=comparison_whole_sign,
                point_options=primary_point_options,
            ),
        )
    comparison_payload = (
        ring_payload_by_identity.get(id(comparison))
        if comparison is not None
        else None
    )
    if comparison is not None and comparison_payload is None:
        comparison_payload = _timed_export(
            perf,
            "chart.comparison",
            lambda: export_chart(
                comparison,
                overlay_render_mode,
                include_body_aspects=include_auxiliary_body_aspects,
                include_zodiacal_contacts=include_zodiacal_contacts,
                perf=perf,
                perf_prefix="chart.comparison",
                overlay_radix=overlay_radix,
                overlay_display_datetime=overlay_display_datetime,
                overlay_cursor_jd=overlay_cursor_jd,
                overlay_sky=overlay_sky,
                display_options=export_options,
                comparison_whole_sign=comparison_whole_sign,
            ),
        )
    return {
        "primaryChart": primary_payload,
        # Click flags and adjacency already live on primaryChart, which is the
        # object the renderer consumes. Do not serialize a second identical
        # bodyAspects graph at snapshot root on every time step.
        # A step frame does not consume auxiliary intra-chart adjacency:
        # comparison clicks use interChartBodyAspects, while radix/anchor are
        # semantic context only. Keep full/deferred payload compatibility, but
        # leave this O(bodies x aspects) work off the input-to-paint path.
        "comparisonChart": comparison_payload,
        # The root/session-primary chart already carries the radix geometry and
        # is passed separately above as overlay_radix for semantic calculations.
        # Serializing the same object again added a second complete chart export
        # to every arrow step without giving the renderer any new information.
        "radixChart": _timed_export(
            perf,
            "chart.radix",
            lambda: export_chart(
                radix,
                overlay_render_mode,
                include_body_aspects=include_auxiliary_body_aspects,
                include_zodiacal_contacts=include_zodiacal_contacts,
                perf=perf,
                perf_prefix="chart.radix",
                display_options=export_options,
            ),
        ) if radix is not None and radix is not primary else None,
        "displayAnchorChart": _timed_export(
            perf,
            "chart.anchor",
            lambda: export_chart(
                anchor,
                overlay_render_mode,
                include_body_aspects=include_auxiliary_body_aspects,
                include_zodiacal_contacts=include_zodiacal_contacts,
                perf=perf,
                perf_prefix="chart.anchor",
                display_options=export_options,
            ),
        ) if anchor is not None else None,
        "displayDatetime": (
            display_tuple_iso(overlay_display_datetime) or iso_datetime_with_offset(primary)
            if comparison is None and parallel_transit is not None and overlay_display_datetime is not None
            else iso_datetime_with_offset(comparison if comparison is not None else primary)
        ),
        "renderVariant": render_variant_for_theme(getattr(primary.options, "theme", 0)),
        "overlayRenderMode": overlay_render_mode,
        "renderInvalidation": render_invalidation_payload(overlay_render_mode),
        "outerRingMode": active_outer_mode,
        # Standard comparison is the non-house overlay. Workspace sessions may
        # override this to ``with-houses`` for an explicit relationship/biwheel
        # layout; ordinary primary-house visibility must not select that mode.
        "comparisonLayout": "standard",
        "comparisonWholeSign": comparison_whole_sign,
        "interChartAspects": interchart_aspect_data["aspects"],
        "interChartBodyAspects": interchart_aspect_data["bodyAspects"],
        "multiwheelConjunctions": multiwheel_conjunctions,
        "outerRingItems": outer_ring_items,
        # Ordered ring bodies, innermost first, for three or more rings. Empty
        # for the singleton and the biwheel, which the two slots above already
        # describe completely.
        "rings": ring_payloads,
        "ringCount": len(ring_charts) if ring_charts else (2 if comparison is not None else 1),
    }


def main():
    args = parse_args()
    opts = init_environment()
    chrt, _record_index = load_chart(args.source, opts, name=args.name, record_index=args.record_index)
    comparison = None
    radix = None
    anchor = None
    if args.comparison_name or args.comparison_record_index is not None:
        comparison, _ = load_chart(args.source, opts, name=args.comparison_name, record_index=args.comparison_record_index)
    if args.radix_name or args.radix_record_index is not None:
        radix, _ = load_chart(args.source, opts, name=args.radix_name, record_index=args.radix_record_index)
    if args.anchor_name or args.anchor_record_index is not None:
        anchor, _ = load_chart(args.source, opts, name=args.anchor_name, record_index=args.anchor_record_index)
    json.dump(export_snapshot(chrt, comparison, radix, anchor, args.overlay_render_mode), sys.stdout, ensure_ascii=True)


if __name__ == "__main__":
    main()
