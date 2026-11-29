# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

"""Daemon-side options + appearance backend.

Exposes the canonical ``options.py`` settings (the single source of truth) so the
web app can read and change the chart-affecting + appearance options, and makes a
change re-render every open chart — the headless analogue of
``morin._refresh_current_views`` (morin.py:3393).

This service mutates the *same* live options instance the rest of the daemon
shares (``chart_snapshot_service.options``, chart_service.py:58), which is also
the instance every loaded chart is constructed with. So a patch is reflected
everywhere: the next ``/api/chart`` snapshot reloads against the mutated options,
and ``WorkspaceSessionController.refresh_all_sessions`` recomputes every open
document's chart in place.

wx-free: ``colorsdlg.py`` owns the full palette preset behavior, including
body/aspect colors, "System (auto)", "My Colors", and the OS-follow flag. The
daemon mirrors that contract here because it may not import wx/theme/colorsdlg.
"""
from __future__ import annotations

import hashlib
import datetime
import json
import copy
from engine import fixed_star_orbs, orb_policy
import logging
from types import SimpleNamespace
import os
import re
import subprocess
import sys
import tempfile
import threading
import urllib.error
import urllib.request
from contextlib import nullcontext
from pathlib import Path
from typing import Any, Mapping, Optional

REPO_ROOT = Path(os.environ.get("ARIES_DAEMON_BASE_DIR", "").strip() or Path(__file__).resolve().parents[2])
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import arabicparts  # wx-free Arabic-part slot readers + formula formatter
import astrology  # wx-free swe_fixstar_ut for the PD fixed-star picker catalog
import asteroids as asteroid_model
import pd_point_selection
import chart  # wx-free Place/Time data model used by default-location timezone lookup
import dateformat
import default_location as default_location_model
import fontprofiles
import geonames  # wx-free timezone resolver backed by bundled localcities/zoneinfo
import houses  # canonical house-system code list (houses.Houses.hsystems)
import mtexts  # canonical ayanamsha label list (mtexts.ayanamshalist)
from options import MIDNIGHT_BODY_COLORS
from .side_by_side import SIDE_BY_SIDE_RELATIONSHIP_COUNTERPARTS, side_by_side_relationship_counterpart
from options import BIWHEEL_STYLES, normalize_biwheel_style
from options import SETTINGS_COLOR_OVERRIDES_KEY as _SETTINGS_COLOR_OVERRIDES_KEY
import posfordate  # progression angle-method / day-type enums + labels
import untimed_chart  # "Birth time unknown" cast moment (noon / sunrise)
import revolutions  # Revolution option cache invalidation
from engine import harmonic_chart, solilunar
from webapp.daemon.speculum_speed import (
    SPEED_DISPLAY_CATALOG,
    SPEED_DISPLAY_DAILY,
    SPEED_DISPLAY_MODES,
    normalize_speed_display_mode,
)
from webapp.daemon.speculum_schema import (
    PLACIDIAN as _SPECULUM_PLACIDIAN,
    PLACIDIAN_COLUMNS as _SPECULUM_PLACIDIAN_COLS,
    REGIOMONTAN as _SPECULUM_REGIOMONTAN,
    REGIOMONTAN_COLUMNS as _SPECULUM_REGIOMONTAN_COLS,
    family_for_house_system,
)

from webapp.daemon.chart_service import chart_snapshot_service
from webapp.daemon import glyph_set_service, settings_registry
from webapp.daemon.release_languages import RELEASE_LANG_IDS, release_langid
from webapp.daemon.network_tls import download_context
from webapp.daemon.builtin_style_profiles import (
    BUILTIN_STYLE_PRESET_NAMES,
    BUILTIN_STYLE_PROFILE_IDS,
    NASA_ATLAS_PRESET_NAME,
    SUSAN_MILLER_PRESET_NAME,
    builtin_style_profile,
    builtin_style_profile_id,
    THEME_SIGNAL_COLORS,
    THEME_SURFACE_COLORS,
    ASTROLABE_COLOURS_MIGRATION_ID,
    ASTROLABE_OVERRIDE_PREFIX,
    nasa_atlas_upgrade_for,
    shipped_astrolabe_overrides,
    susan_miller_upgrade_for,
)
from webapp.daemon.event_time import (
    EVENT_TABLE_TIME_BASIS_VALUES,
    EVENT_TABLE_TIME_DEFAULT_LOCATION,
    EVENT_TABLE_TIME_UT,
    event_table_time_basis,
)
from webapp.daemon.chart_rings import (
    CHART_RING_COUNT_MAX,
    CHART_RING_COUNT_MIN,
    CHART_RING_ZODIAC_VALUES,
    chart_ring_count,
    chart_ring_zodiac,
)
from webapp.daemon.style_profile_service import (
    PROFILE_KIND,
    PROFILE_SCHEMA_VERSION,
    StyleProfileError,
    StyleProfileStore,
    split_style_profile_css_overrides,
    validate_style_profile,
    appearance_style_profile,
)
from webapp.daemon.wheel_composition import (
    DISPLAY_RING_FIELDS,
    active_layout as _active_wheel_layout,
    all_compositions,
    display_ring_availability,
    resolve_display_rings,
    ring_choices,
    validate_compositions,
    with_ring_choice,
)
from webapp.daemon.wheel_preset_service import (
    WheelPresetConflict,
    WheelPresetError,
    WheelPresetStore,
    _appearance_roles as _wheel_appearance_roles,
    _layout as _wheel_layout,
    _shape as _wheel_shape,
    factory_theme_geometry,
    factory_theme_visibility,
    KEEP_WHEEL_ORIGIN,
    REMOVE_WHEEL_ORIGIN,
    theme_wheel_geometry,
    wheel_origin,
    with_anglo_terms_on,
    with_wheel_origin,
)
from webapp.daemon.wheel_factory import PROFILES
from webapp.daemon.wheel_geometry_ownership import geometry_overrides
from webapp.daemon.style_authoring_service import build_chart_style_profile_v2
from webapp.daemon.style_profile_catalog_generated import TOKEN_SCHEMA_VERSION
from webapp.daemon.style_authoring_service import authoring_color_alias_target
from webapp.daemon.style_profile_service import color_alias_target


logger = logging.getLogger(__name__)

# Version of the one-time move into the theme document (wheel-presets.json).
WHEEL_DOCUMENT_MIGRATION = 4

THEME_STATE_SCHEMA_VERSION = 2
_ACTIVE_PROFILE_UNSET = object()
_STYLE_PROFILE_THEME_PREFIX = "profile:"
_RETIRED_BUILTIN_STYLE_PROFILE_IDS = frozenset({
    "chrome-glass-light",
    "chrome-glass-dark",
})
# One-time store migration (2026-11): saved copies of these palettes used to
# get their window-background pane surface from their id. Surface is now
# ordinary theme data, so those stored copies receive the surface they already
# render (Sirius' clrsidebar equals its background, so it needs no table entry,
# but a saved copy with its own background override still does).
_THEME_SURFACE_MIGRATION_ID = "theme-surface-explicit-2026-11"
_THEME_SURFACE_MIGRATION_PRESETS = frozenset({
    "Midnight", "Daylight", "Diurnal", "Taurus", "Nocturne", "Sirius",
})


def primary_directions_launch_mode(options: Any) -> int:
    """Primary Directions launcher mode, normalized to 0/1/2 (both by default)."""
    try:
        mode = int(getattr(options, 'primary_directions_launch_mode', 2))
    except (TypeError, ValueError):
        return 2
    return mode if mode in (0, 1, 2) else 2


def _visible_wheel_composition(layout, composition, flags):
    """The theme's rings with its on/off flags laid over them (never the hub;
    a ring shows only where its projection allows it)."""
    return WheelPresetStore._visible_composition({'visibility': {layout: flags}}, layout, composition)


def _wheel_flags(composition) -> dict:
    """A composition's ring on/off as theme visibility (the hub always shows)."""
    return {ring['archetypeId']: bool(ring['enabled']) for ring in composition['rings']
            if ring['archetypeId'] != 'hub'}




def _wheel_differs(design, target):
    """A wheel differs from another in what it draws: geometry, rings, their
    on/off or its own paint."""
    return (design['overrides'] != target['overrides']
            or _wheel_shape(design['composition']) != _wheel_shape(target['composition'])
            or _ring_flags(design['composition']) != _ring_flags(target['composition'])
            or design.get('appearance', {}) != target.get('appearance', {}))


def _ring_flags(composition) -> dict:
    """A composition's ring on/off by ring identity (the theme's own on/off)."""
    return {ring['instanceId']: bool(ring['enabled']) for ring in composition['rings']}


def _display_ring_patch(fields) -> dict:
    """Houses/terms/decans on/off sent as their old option names -> ring kinds."""
    return {kind: bool(fields[field]) for field, kind in DISPLAY_RING_FIELDS.items() if field in fields}


def _style_profile_theme_name(profile_id: str) -> str:
    return f"{_STYLE_PROFILE_THEME_PREFIX}{profile_id}"


def _style_profile_id_from_theme_name(name: str) -> Optional[str]:
    if not str(name).startswith(_STYLE_PROFILE_THEME_PREFIX):
        return None
    profile_id = str(name)[len(_STYLE_PROFILE_THEME_PREFIX):].strip()
    if not profile_id:
        raise StyleProfileError("saved theme selector is missing its profile id")
    return profile_id


def _style_lab_system_profile_id(name: str) -> str:
    builtin_id = builtin_style_profile_id(name)
    if builtin_id is not None:
        return builtin_id
    slug = ''.join(
        character.lower() if character.isalnum() else '-'
        for character in str(name)
    ).strip('-')
    while '--' in slug:
        slug = slug.replace('--', '-')
    return f'theme-source-{slug}'


def _style_lab_system_preset_name(profile: Any) -> Optional[str]:
    if not isinstance(profile, Mapping):
        return None
    profile_id = str(profile.get('id') or '')
    for name in PALETTE_PRESET_NAMES:
        if profile_id == _style_lab_system_profile_id(name):
            return name
    return None


def _jsonable_refdeg(trip) -> list:
    """JSON-safe copy of a refdeg triplet: slots are ints, name strings, or
    embedded-formula tuples (arabicpartsdlg.py parts_refdeg shapes) — tuples
    become lists recursively so they survive the wire and round-trip back
    through arabicparts._normalize_refdeg_value."""
    out = []
    for v in list(trip or (0, 0, 0))[:3]:
        if isinstance(v, (list, tuple)):
            packed = list(v[:3])
            if len(v) > 3 and isinstance(v[3], (list, tuple)):
                packed.append(_jsonable_refdeg(v[3]))
            out.append(packed)
        elif isinstance(v, str):
            out.append(v)
        else:
            try:
                out.append(int(v))
            except Exception:
                out.append(0)
    while len(out) < 3:
        out.append(0)
    return out


def _ensure_arabic_part_tokens() -> None:
    """Port of ArabicPartsDlg._ensure_extra_tokens (arabicpartsdlg.py:1001-1028):
    guarantee DE/RE/node labels exist in mtexts.partstxts + mtexts.conv before
    the calculator catalog is built (defensive for older language tables)."""
    if 'DE' not in mtexts.txts:
        mtexts.txts['DE'] = u'DE'
    if 'RE' not in mtexts.txts:
        mtexts.txts['RE'] = u'RE'
    need = [
        (mtexts.txts['DE'], arabicparts.ArabicParts.DEG),
        (mtexts.txts['DE'] + u'!', arabicparts.ArabicParts.DEGLORD),
        (mtexts.txts['RE'], arabicparts.ArabicParts.RE),
        (mtexts.txts['RE'] + u'!', arabicparts.ArabicParts.REFLORD),
        (mtexts.txts['AscNode'], arabicparts.ArabicParts.ASCNODE),
        (mtexts.txts['DescNode'], arabicparts.ArabicParts.DESCNODE),
    ]
    pts = list(mtexts.partstxts)
    for label, _code in need:
        if label not in pts:
            pts.append(label)
    mtexts.partstxts = tuple(pts)
    for label, code in need:
        if label not in mtexts.conv:
            mtexts.conv[label] = code
    try:
        delattr(mtexts, '_conv_rev_cache')
    except Exception:
        pass


def _txt(key: str, fallback: str) -> str:
    """Resolve a user-facing label through mtexts at CALL time so it follows the
    active language. Module-level option catalogs are built at import (before
    ``mtexts.setLang``), so any label they carry must be re-resolved when the
    payload is served — this is the same call-time pattern as
    ``_fixstars_mode_catalog``/``_slider_catalog``."""
    return str(mtexts.txts.get(key, fallback))


def _localized(catalog) -> list:
    """Serve-time copy of a dict catalog with each entry's ``labelKey`` resolved
    through mtexts into ``label`` (English ``label`` is the fallback). The
    ``labelKey`` field is dropped from the payload; entries without one pass
    through unchanged. Keeps the module tables as the structural source of truth
    (value/attr/idx/glyph) while the visible label localizes by langid."""
    out = []
    for row in catalog:
        item = dict(row)
        key = item.pop('labelKey', None)
        if key is not None:
            item['label'] = _txt(key, item.get('label', ''))
        out.append(item)
    return out


# ---------------------------------------------------------------------------
# Theme presets — wx-free mirror of theme.BUILTIN_SPECS.
#
# Each spec's seven chrome slots map onto options.clr* exactly as
# theme.write_through_to_options does (theme.py:516-522):
#   clrbackground <- surface        clrsidebar  <- surface_subtle
#   clrtexts      <- text_primary    clrtable    <- chart_bg
#   clrhouses     <- chart_grid      clrexil     <- danger
#   clrdomicil    <- success
# clrindividual / clraspect / useplanetcolors / zodiac element target flags are
# DELIBERATELY untouched (theme.py:508-512) so user customizations survive a
# preset apply.
#
# Daylight resolves through native Cocoa semantic colours on a real GUI session
# (theme.native_day_theme_spec, theme.py:269); headless we use its documented
# wx-free fallback RGBs. See options.md "Gaps".
# ---------------------------------------------------------------------------

THEME_PRESETS: dict[str, dict[str, tuple]] = {
    'Midnight': {
        'surface': (35, 36, 40), 'surface_subtle': (29, 30, 33),
        'text_primary': (255, 255, 255), 'chart_bg': (0, 0, 0),
        'chart_grid': (138, 139, 141), 'danger': (255, 0, 0), 'success': (2, 191, 2),
        'mode': 'dark',
    },
    'Daylight': {
        'surface': (255, 255, 255), 'surface_subtle': (242, 242, 242),
        'text_primary': (17, 17, 17), 'chart_bg': (255, 255, 255),
        'chart_grid': (88, 88, 88), 'danger': (17, 17, 17), 'success': (17, 17, 17),
        'mode': 'light',
    },
    'Diurnal': {
        'surface': (255, 255, 255), 'surface_subtle': (242, 242, 242),
        'text_primary': (17, 17, 17), 'chart_bg': (251, 250, 247),
        'chart_grid': (139, 134, 118), 'danger': (161, 69, 58), 'success': (61, 122, 79),
        'mode': 'light',
    },
    'Classic Morinus': {
        'surface': (192, 192, 192), 'surface_subtle': (192, 192, 192),
        'text_primary': (0, 0, 0), 'chart_bg': (0, 0, 0),
        'chart_grid': (0, 0, 255), 'danger': (255, 0, 0), 'success': (2, 191, 2),
        'mode': 'light',
    },
    'Taurus': {
        'surface': (36, 36, 40), 'surface_subtle': (28, 28, 32),
        'text_primary': (217, 249, 245), 'chart_bg': (36, 36, 40),
        'chart_grid': (221, 206, 245), 'danger': (236, 175, 175), 'success': (185, 230, 180),
        'mode': 'dark',
    },
    'Nocturne': {
        'surface': (21, 24, 27), 'surface_subtle': (16, 18, 21),
        'text_primary': (245, 248, 250), 'chart_bg': (8, 10, 12),
        'chart_grid': (96, 119, 130), 'danger': (255, 96, 120), 'success': (67, 220, 150),
        'mode': 'dark',
    },
    'Sirius': {
        'surface': (29, 30, 33), 'surface_subtle': (29, 30, 33),
        'text_primary': (235, 229, 242), 'chart_bg': (0, 0, 0),
        'chart_grid': (119, 112, 139), 'danger': (229, 105, 117), 'success': (91, 188, 145),
        'mode': 'dark',
    },
}

# spec slot -> options.clr* attribute (theme.write_through_to_options mapping).
# Settings' House system list renders these through the frontend i18n catalog;
# the two "no houses" choices share the chart menu's wording.
_HOUSE_SYSTEM_LABEL_KEYS = {
    'F': 'chartmenu.hsFortuneWholeSign',
    'H': 'chartmenu.hsHorizontal',
    'N': 'chartmenu.hsNone',
    'Z': 'chartmenu.hsFixedZodiac',
}

_PRESET_CHROME_MAP = {
    'surface': 'clrbackground',
    'surface_subtle': 'clrsidebar',
    'text_primary': 'clrtexts',
    'chart_bg': 'clrtable',
    'chart_grid': 'clrhouses',
    'danger': 'clrexil',
    'success': 'clrdomicil',
}

_SYSTEM_AUTO_NAME = 'System (auto)'
_MY_COLORS_NAME = 'My Colors'
# The palette `name` is a stable identity (selection key + patch lookup), so it is
# NOT translated. The two worded presets get a separate localized display `label`
# via mtexts; the remaining presets are proper product names (label == name).
_PALETTE_LABEL_KEYS = {
    definition['name']: definition['mtextKey']
    for definition in settings_registry.THEME_PRESET_DEFINITIONS
    if definition.get('mtextKey')
}
PALETTE_PRESET_NAMES = settings_registry.THEME_PRESET_NAMES

_PALETTE_ATTR_NAMES = (
    'clrframe', 'clrsigns',
    'clrsignelementfire', 'clrsignelementearth', 'clrsignelementair', 'clrsignelementwater',
    'clrAscMC', 'clrhouses', 'clrhousenumbers', 'clrpositions', 'clrperegrin',
    'clrdomicil', 'clrexil', 'clrexal', 'clrcasus',
    'clrbackground', 'clrsidebar', 'clrsidebartext',
    'clrtable', 'clrtexts', 'clrappbackground', 'clrapptexts',
)

_PD_IN_CHART_FIELDS = {
    'pdincharttyp',
    # Accepted only to retire old clients/saved state without changing the
    # historical pickle slot. It is no longer emitted as a public option.
    'pdinchartsecmotion',
    'pdinchartterrsecmotion',
    'pdinchartreverse',
}

# Paint-only Directions list controls. They reach resident rows through the
# retained list display projection, never through a list or chart refresh.
_PD_LIST_DISPLAY_FIELDS = frozenset({'pdlistglyphcolors'})

# Directions settings' Promissors, Aspects and Significators sections; their
# Default control restores these fields.
_PD_POINT_DEFAULT_FIELDS = (
    'promplanets', 'pdantiscia', 'pdmorinpromittorset', 'pdmidpoints', 'promlof',
    'pdterms', 'pdfixstars', 'pdfixstarssel', 'pdpromchiron', 'pdpromapogee',
    'pdpromarabicparts', 'pdpromarabicpartnames', 'pdpromarabicpartname',
    'pdpromasteroids', 'pdpromasteroidnumbers', 'pdcustomer', 'pdsecmotion',
    'pdaspects', 'pdparallels',
    'sigangles', 'sighouses', 'sigplanets', 'siglof', 'pdsyzygy', 'pdsigvertex',
    'pdsigchiron', 'pdsigapogee', 'pdsigarabicparts', 'pdsigarabicpartnames',
    'pdsigarabicpartname', 'pdsigasteroids', 'pdsigasteroidnumbers', 'pdcustomer2',
)

_PD_RETAINED_LIST_FIELDS = {
    'pdcircumoa',
    'pdcircumprommode',
    'pdrevshownatalpromissors',
}


def _normalize_pd_in_chart_projection(opts, value: Any) -> int:
    normalizer = getattr(opts, 'normalize_pdincharttyp', None)
    if callable(normalizer):
        return int(normalizer(value))
    try:
        projection = int(value)
    except (TypeError, ValueError, OverflowError):
        return 0
    if (
        isinstance(value, bool)
        or (isinstance(value, float) and not value.is_integer())
        or projection not in (0, 1)
    ):
        return 0
    return projection


_DARK_THEME_ASPECTS = [
    (246, 0, 206), (40, 232, 232), (246, 0, 206), (34, 255, 154),
    (255, 242, 0), (246, 0, 206), (34, 255, 154), (246, 0, 206),
    (255, 122, 0), (0, 0, 251), (246, 0, 206), (138, 43, 226),
]

# Sirius keeps the user's exact major-aspect anchors (pink for conjunction,
# square, and opposition; light blue for sextile and trine). Minor aspects
# retain Midnight's colour families at calmer, space-toned values.
_SIRIUS_ASPECTS = [
    (246, 0, 206),   # conjunction — user pink
    (80, 206, 224),  # semisextile — Midnight cyan, softened
    (219, 43, 179),  # semisquare — nebula rose
    (0, 199, 252),   # sextile — user light blue
    (229, 190, 88),  # quintile — star gold
    (246, 0, 206),   # square — user pink
    (0, 199, 252),   # trine — user light blue
    (205, 48, 171),  # sesquisquare — deeper nebula rose
    (238, 139, 65),  # biquintile — stellar amber
    (88, 96, 214),   # quincunx — deep-space indigo
    (246, 0, 206),   # opposition — user pink
    (162, 83, 220),  # septile — Sirius violet
]

# Classic Astro-Seek aspect families on the otherwise monochrome Daylight
# wheel: conjunction/hard aspects red, flowing aspects blue, and the
# semisextile/quincunx family green. The remaining minor harmonics use vivid,
# darker orange/gold/purple hues so they stay categorical on a white field.
_ASTRO_SEEK_ASPECT_RED = (255, 0, 0)
_ASTRO_SEEK_ASPECT_BLUE = (0, 0, 255)
_ASTRO_SEEK_ASPECT_GREEN = (0, 128, 0)
_DAYLIGHT_ASPECT_ORANGE = (214, 96, 0)
_DAYLIGHT_ASPECT_GOLD = (179, 122, 0)
_DAYLIGHT_ASPECT_PURPLE = (128, 0, 160)
_DAYLIGHT_ASPECTS = [
    _ASTRO_SEEK_ASPECT_RED,    # conjunction
    _ASTRO_SEEK_ASPECT_GREEN,  # semisextile
    _DAYLIGHT_ASPECT_ORANGE,   # semisquare
    _ASTRO_SEEK_ASPECT_BLUE,   # sextile
    _DAYLIGHT_ASPECT_GOLD,     # quintile
    _ASTRO_SEEK_ASPECT_RED,    # square
    _ASTRO_SEEK_ASPECT_BLUE,   # trine
    _DAYLIGHT_ASPECT_ORANGE,   # sesquisquare
    _DAYLIGHT_ASPECT_GOLD,     # biquintile
    _ASTRO_SEEK_ASPECT_GREEN,  # quincunx
    _ASTRO_SEEK_ASPECT_RED,    # opposition
    _DAYLIGHT_ASPECT_PURPLE,   # septile
]

_ASTRO_SEEK_SIGN_ELEMENTS = {
    'clrsignelementfire': (255, 0, 0),
    'clrsignelementearth': (74, 141, 0),
    'clrsignelementair': (232, 130, 0),
    'clrsignelementwater': (17, 43, 205),
}

_ZODIAC_ELEMENT_DEFAULTS = {
    'clrsignelementfire': (214, 82, 60),
    'clrsignelementearth': (118, 146, 74),
    'clrsignelementair': (88, 138, 214),
    'clrsignelementwater': (68, 164, 172),
}

_CURRENT_COLOR_NIGHT_PRESET = {
    'clrframe': (220, 220, 221),
    'clrsigns': (215, 215, 217),
    'clrAscMC': (205, 205, 209),
    'clrhouses': (138, 139, 141),
    'clrhousenumbers': (59, 59, 60),
    'clrpositions': (255, 255, 255),
    'clrperegrin': (205, 205, 209),
    'clrdomicil': (2, 191, 2),
    'clrexil': (255, 0, 0),
    'clrexal': (255, 215, 0),
    'clrcasus': (205, 92, 92),
    'clrbackground': (35, 36, 40),
    'clrsidebar': (29, 30, 33),
    'clrsidebartext': (255, 255, 255),
    'clrtable': (0, 0, 0),
    'clrtexts': (255, 255, 255),
    'clrindividual': list(MIDNIGHT_BODY_COLORS),
    'clraspect': _DARK_THEME_ASPECTS[:],
    'useplanetcolors': False,
}

_CURRENT_COLOR_DAY_PRESET = {
    'clrframe': (17, 17, 17),
    'clrsigns': (17, 17, 17),
    **_ASTRO_SEEK_SIGN_ELEMENTS,
    'clrAscMC': (17, 17, 17),
    'clrhouses': (88, 88, 88),
    'clrhousenumbers': (45, 45, 45),
    'clrpositions': (17, 17, 17),
    'clrperegrin': (17, 17, 17),
    'clrdomicil': (17, 17, 17),
    'clrexil': (17, 17, 17),
    'clrexal': (17, 17, 17),
    'clrcasus': (17, 17, 17),
    'clrbackground': (255, 255, 255),
    'clrsidebar': (242, 242, 242),
    'clrsidebartext': (17, 17, 17),
    'clrtable': (255, 255, 255),
    'clrtexts': (17, 17, 17),
    'clrindividual': [(17, 17, 17)] * 13,
    'clraspect': _DAYLIGHT_ASPECTS[:],
    'useplanetcolors': False,
}

# Warm-white daylight palette with a strict luminance hierarchy. Aspect colors
# are the 76% warm-background composites of the intended equal-lightness OKLCH
# families because the persisted palette contract stores opaque RGB values.
_DIURNAL_PRESET = {
    'clrframe': (95, 92, 83),
    'clrsigns': (95, 92, 83),
    'clrsignelementfire': (128, 87, 83),
    'clrsignelementearth': (86, 107, 75),
    'clrsignelementair': (114, 97, 62),
    'clrsignelementwater': (65, 105, 125),
    'clrAscMC': (95, 92, 83),
    'clrhouses': (139, 134, 118),
    'clrhousenumbers': (95, 92, 83),
    'clrpositions': (38, 36, 31),
    'clrperegrin': (38, 36, 31),
    'clrdomicil': (61, 122, 79),
    'clrexil': (161, 69, 58),
    'clrexal': (140, 108, 31),
    'clrcasus': (139, 80, 80),
    'clrbackground': (251, 250, 247),
    'clrsidebar': (242, 242, 242),
    'clrsidebartext': (17, 17, 17),
    'clrtable': (255, 255, 252),
    'clrtexts': (38, 36, 31),
    'clrappbackground': (255, 255, 255),
    'clrapptexts': (17, 17, 17),
    'clrindividual': [
        (143, 107, 9), (64, 98, 122), (94, 71, 132), (43, 99, 57),
        (136, 57, 46), (43, 86, 139), (94, 84, 63), (28, 97, 115),
        (58, 83, 141), (107, 68, 116), (116, 73, 49), (122, 63, 92),
        (97, 71, 125),
    ],
    'clraspect': [
        (186, 118, 165), (132, 144, 182), (186, 118, 165), (97, 160, 130),
        (132, 144, 182), (186, 118, 165), (97, 160, 130), (186, 118, 165),
        (132, 144, 182), (132, 144, 182), (186, 118, 165), (132, 144, 182),
    ],
    'useplanetcolors': False,
    'usezodiacelementcolors': True,
}

_CLASSIC_MORINUS_PRESET = {
    'clrframe': (0, 0, 255),
    'clrsigns': (0, 0, 255),
    'clrAscMC': (0, 0, 0),
    'clrhouses': (0, 0, 255),
    'clrhousenumbers': (0, 0, 255),
    'clrpositions': (0, 0, 128),
    'clrperegrin': (0, 0, 128),
    'clrdomicil': (2, 191, 2),
    'clrexil': (255, 0, 0),
    'clrexal': (255, 215, 0),
    'clrcasus': (205, 92, 92),
    'clrbackground': (192, 192, 192),
    'clrsidebar': (192, 192, 192),
    'clrsidebartext': (0, 0, 0),
    'clrtable': (0, 0, 0),
    'clrtexts': (0, 0, 0),
    'clrindividual': [
        (255, 215, 0), (0, 191, 255), (138, 43, 226), (0, 128, 0),
        (178, 34, 34), (0, 0, 255), (0, 0, 0), (0, 0, 128),
        (0, 0, 128), (0, 0, 128), (139, 54, 38), (205, 96, 144),
        (128, 0, 128),
    ],
    'clraspect': [
        (0, 0, 128), (0, 128, 0), (128, 0, 0), (0, 128, 0),
        (0, 128, 0), (128, 0, 0), (0, 128, 0), (128, 0, 0),
        (0, 128, 0), (128, 0, 0), (128, 0, 0), (0, 128, 0),
    ],
    'useplanetcolors': False,
}

_TAURUS_PRESET = {
    'clrframe': (221, 206, 245),
    'clrsigns': (217, 249, 245),
    'clrAscMC': (219, 246, 217),
    'clrhouses': (221, 206, 245),
    'clrhousenumbers': (221, 206, 245),
    'clrpositions': (217, 249, 245),
    'clrperegrin': (217, 249, 245),
    'clrdomicil': (185, 230, 180),
    'clrexil': (236, 175, 175),
    'clrexal': (236, 220, 175),
    'clrcasus': (210, 170, 170),
    'clrbackground': (36, 36, 40),
    'clrsidebar': (28, 28, 32),
    'clrsidebartext': (217, 249, 245),
    'clrtable': (36, 36, 40),
    'clrtexts': (217, 249, 245),
    'clrindividual': [(217, 249, 245)] * 13,
    'clraspect': [
        (217, 249, 245), (168, 166, 190), (228, 191, 233), (168, 166, 190),
        (168, 166, 190), (228, 191, 233), (168, 166, 190), (228, 191, 233),
        (168, 166, 190), (168, 166, 190), (228, 191, 233), (168, 166, 190),
    ],
    'useplanetcolors': True,
}

_NOCTURNE_PRESET = {
    'clrframe': (164, 182, 190),
    'clrsigns': (238, 242, 245),
    'clrAscMC': (125, 218, 205),
    'clrhouses': (96, 119, 130),
    'clrhousenumbers': (164, 182, 190),
    'clrpositions': (255, 255, 255),
    'clrperegrin': (238, 242, 245),
    'clrdomicil': (67, 220, 150),
    'clrexil': (255, 96, 120),
    'clrexal': (244, 198, 92),
    'clrcasus': (220, 104, 126),
    'clrbackground': (21, 24, 27),
    'clrsidebar': (16, 18, 21),
    'clrsidebartext': (245, 248, 250),
    'clrtable': (8, 10, 12),
    'clrtexts': (245, 248, 250),
    'clrindividual': [
        (244, 198, 92), (185, 219, 240), (180, 145, 255), (67, 220, 150),
        (255, 96, 120), (110, 168, 255), (180, 190, 195), (130, 145, 205),
        (130, 145, 205), (130, 145, 205), (165, 120, 88), (240, 130, 178),
        (178, 120, 210),
    ],
    'clraspect': [
        (125, 218, 205), (67, 220, 150), (255, 96, 120), (67, 220, 150),
        (244, 198, 92), (255, 96, 120), (67, 220, 150), (255, 96, 120),
        (244, 198, 92), (255, 174, 92), (255, 96, 120), (67, 220, 150),
    ],
    'useplanetcolors': False,
}

_SIRIUS_PRESET = {
    'clrframe': (190, 55, 243),
    'clrsigns': (226, 220, 235),
    'clrsignelementfire': (224, 111, 82),
    'clrsignelementearth': (139, 160, 101),
    'clrsignelementair': (101, 158, 204),
    'clrsignelementwater': (75, 166, 174),
    'clrAscMC': (248, 103, 1),
    'clrhouses': (119, 112, 139),
    'clrhousenumbers': (168, 157, 188),
    'clrpositions': (255, 170, 1),
    'clrperegrin': (204, 199, 213),
    'clrdomicil': (91, 188, 145),
    'clrexil': (229, 105, 117),
    'clrexal': (226, 181, 87),
    'clrcasus': (190, 103, 126),
    'clrbackground': (29, 30, 33),
    'clrsidebar': (29, 30, 33),
    'clrsidebartext': (224, 215, 236),
    'clrtable': (0, 0, 0),
    'clrtexts': (235, 229, 242),
    'clrindividual': [
        (226, 181, 87), (190, 211, 226), (183, 146, 219), (115, 188, 157),
        (229, 105, 117), (103, 155, 216), (170, 166, 174), (84, 181, 196),
        (111, 126, 190), (155, 104, 179), (173, 112, 83), (207, 116, 158),
        (174, 119, 201),
    ],
    'clraspect': _SIRIUS_ASPECTS[:],
    'useplanetcolors': False,
}

# Profile-only compatibility for style profiles authored while the token branch
# exposed Aries and Solar as selectable bases. Those presets were intentionally
# retired from the current product in favour of the current Sirius/Daylight
# palette work, but a stored portable profile must not silently lose its base
# layer after this merge. Keep the historical values exact and reachable only
# through ``basePresetId`` resolution; neither id belongs in
# ``PALETTE_PRESET_NAMES`` or any user-visible preset catalog.
_LEGACY_STYLE_PROFILE_BASE_PRESETS = {
    'Aries': {
        'clrframe': (238, 168, 92),
        'clrsigns': (248, 239, 220),
        **_ZODIAC_ELEMENT_DEFAULTS,
        'clrAscMC': (255, 116, 92),
        'clrhouses': (120, 94, 82),
        'clrhousenumbers': (238, 168, 92),
        'clrpositions': (255, 255, 255),
        'clrperegrin': (248, 239, 220),
        'clrdomicil': (80, 210, 125),
        'clrexil': (255, 92, 84),
        'clrexal': (255, 214, 102),
        'clrcasus': (218, 110, 96),
        'clrbackground': (34, 32, 32),
        'clrsidebar': (28, 26, 26),
        'clrsidebartext': (255, 255, 255),
        'clrtable': (22, 20, 20),
        'clrtexts': (255, 255, 255),
        'clrappbackground': (34, 32, 32),
        'clrapptexts': (255, 255, 255),
        'clrindividual': [
            (255, 214, 102), (226, 232, 240), (169, 121, 255), (80, 210, 125),
            (255, 92, 84), (96, 165, 250), (170, 160, 145), (112, 126, 194),
            (112, 126, 194), (112, 126, 194), (186, 124, 76), (236, 126, 170),
            (186, 110, 210),
        ],
        'clraspect': [
            (248, 239, 220), (80, 210, 125), (255, 92, 84), (80, 210, 125),
            (255, 214, 102), (255, 92, 84), (80, 210, 125), (255, 92, 84),
            (255, 214, 102), (238, 168, 92), (255, 92, 84), (80, 210, 125),
        ],
        'useplanetcolors': False,
        'usezodiacelementcolors': True,
    },
    'Solar': {
        'clrframe': (52, 75, 94),
        'clrsigns': (35, 40, 45),
        **_ZODIAC_ELEMENT_DEFAULTS,
        'clrAscMC': (198, 122, 42),
        'clrhouses': (122, 140, 154),
        'clrhousenumbers': (86, 100, 112),
        'clrpositions': (26, 30, 34),
        'clrperegrin': (35, 40, 45),
        'clrdomicil': (35, 135, 95),
        'clrexil': (202, 70, 70),
        'clrexal': (194, 134, 36),
        'clrcasus': (178, 96, 90),
        'clrbackground': (252, 252, 250),
        'clrsidebar': (244, 246, 248),
        'clrsidebartext': (26, 30, 34),
        'clrtable': (255, 255, 252),
        'clrtexts': (26, 30, 34),
        'clrappbackground': (252, 252, 250),
        'clrapptexts': (26, 30, 34),
        'clrindividual': [
            (194, 134, 36), (70, 110, 140), (116, 76, 166), (35, 135, 95),
            (202, 70, 70), (52, 92, 170), (62, 70, 78), (68, 82, 142),
            (68, 82, 142), (68, 82, 142), (122, 82, 56), (176, 78, 124),
            (116, 64, 138),
        ],
        'clraspect': [
            (52, 75, 94), (35, 135, 95), (202, 70, 70), (35, 135, 95),
            (194, 134, 36), (202, 70, 70), (35, 135, 95), (202, 70, 70),
            (194, 134, 36), (198, 122, 42), (202, 70, 70), (35, 135, 95),
        ],
        'useplanetcolors': False,
        'usezodiacelementcolors': True,
    },
}

for _preset, _enabled in (
    (_CURRENT_COLOR_NIGHT_PRESET, False),
    (_CURRENT_COLOR_DAY_PRESET, True),
    (_DIURNAL_PRESET, True),
    (_CLASSIC_MORINUS_PRESET, False),
    (_TAURUS_PRESET, False),
    (_NOCTURNE_PRESET, False),
    (_SIRIUS_PRESET, False),
):
    for _attr, _rgb_value in _ZODIAC_ELEMENT_DEFAULTS.items():
        _preset.setdefault(_attr, _rgb_value)
    _preset['usezodiacelementcolors'] = _enabled
    # Existing presets predate coloured zodiac fields. Keep their established
    # appearance until the user explicitly enables that independent target.
    _preset['usezodiacelementfieldcolors'] = False
    _preset['zodiacelementfieldopacity'] = 0.2
    # Existing presets continue to produce the exact same app and chart colors;
    # the two authorities diverge only after an explicit app-only edit.
    _preset['clrappbackground'] = _preset['clrbackground']
    _preset['clrapptexts'] = _preset['clrtexts']

# Diurnal is deliberately a chart reskin over the established light chrome,
# rather than a second app-chrome palette.
_DIURNAL_PRESET['clrappbackground'] = _CURRENT_COLOR_DAY_PRESET['clrappbackground']
_DIURNAL_PRESET['clrapptexts'] = _CURRENT_COLOR_DAY_PRESET['clrapptexts']


# ---------------------------------------------------------------------------
# Catalogued option fields, grouped as the wx dialogs group them.
# ---------------------------------------------------------------------------

# Chrome + chart-glyph colour slots (RGB tuples). onColors (morin.py:19720).
_COLOR_RGB_FIELDS = (
    'clrbackground', 'clrsidebar', 'clrsidebartext', 'clrtable', 'clrtexts',
    'clrappbackground', 'clrapptexts',
    'clrframe', 'clrsigns', 'clrAscMC', 'clrhouses', 'clrhousenumbers',
    'clrpositions', 'clrperegrin', 'clrdomicil', 'clrexil', 'clrexal',
    'clrcasus',
    'clrsignelementfire', 'clrsignelementearth', 'clrsignelementair',
    'clrsignelementwater',
)
_COLOR_LIST_FIELDS = ('clrindividual', 'clraspect')  # list[RGB]
_COLOR_FLOAT_FIELDS = ('zodiacelementfieldopacity',)
_COLOR_BOOL_FIELDS = (
    'useplanetcolors',
    'blendminordignities',
    'showdignityglyphs',
    'showtermglyphs',
    'useplanetcolorsforsubdivisions',
    'showfaceglyphs',
    'usezodiacelementcolors',
    'usezodiacelementfieldcolors',
    'follow_os_theme',
)


def _settings_color_override_attrs(opts) -> set[str]:
    """Saved Settings edits that take precedence over the selected style."""
    preset = getattr(opts, 'custom_color_preset', None)
    values = preset.get(_SETTINGS_COLOR_OVERRIDES_KEY, ()) if isinstance(preset, dict) else ()
    allowed = set(_COLOR_RGB_FIELDS + _COLOR_LIST_FIELDS + ('useplanetcolors',))
    return set(values) & allowed if isinstance(values, (list, tuple, set)) else set()


def _record_settings_color_overrides(opts, attrs) -> None:
    if not attrs:
        return
    preset = dict(getattr(opts, 'custom_color_preset', None) or {})
    preset[_SETTINGS_COLOR_OVERRIDES_KEY] = sorted(_settings_color_override_attrs(opts) | set(attrs))
    opts.custom_color_preset = preset


def _clear_settings_color_overrides(opts) -> bool:
    preset = getattr(opts, 'custom_color_preset', None)
    if isinstance(preset, dict):
        return preset.pop(_SETTINGS_COLOR_OVERRIDES_KEY, None) is not None
    return False

# Display / Appearance. onAppearance1 (morin.py:19463), onToggleHouses (19545).
# showvertex / showaspectstovertex are the Vertex toggles (options.py:145-146);
# the wheel draws the Vertex body when showvertex and aspects-to-Vertex when
# both are set (graphchart.py:1315, :2534). The remaining body/header/aesthetic
# toggles mirror appearance1dlg.fill()/check() (appearance1dlg.py:805-889) +
# their options.py defaults (options.py:110-160). The legacy `bw` display toggle
# is intentionally not exported in the webapp; PDF monochrome is an export
# setting. `showkeyprompts` gates keyboard learning hints (:129).
_DISPLAY_BOOL_FIELDS = (
    'houses', 'showouterhouselines', 'housesystem', 'topocentric', 'morin_antiscia',
    'showvertex', 'showaspectstovertex',
    # Aspect drawing master + sub-toggles (appearance1dlg.py:805/818-819).
    'aspects', 'symbols', 'traditionalaspects',
    'showaspectstoasc', 'showaspectstomc', 'showaspectstodsc', 'showaspectstoic',
	# Body show-toggles (appearance1dlg.py:855-871).
	'showchiron', 'showapogee', 'meanapogee', 'shownodes', 'aspectstonodes',
	'showlof', 'showaspectstolof', 'showlofouterring', 'showprenatalsyzygy',
	'showprenataleclipse',
    # Header (appearance1dlg.py:845-848).
    'planetarydayhour', 'information', 'showradixnameincanvas', 'showseconds',
    # Aesthetic / chrome (appearance1dlg.py:849-850, options.py:118).
    'show_help_chip',
    # Hidden Tauri-only presentation cursor. It is intentionally absent from
    # the settings catalog/UI and reaches React only through ThemeState.
    'presentation_cursor',
    # Master key-prompt toggle (options.py:129). Distinct from keyprompts_style
    # (which presentation) and show_help_chip (the transient hint affordance):
    # this is the on/off switch for the key-prompt UI as a whole.
    'showkeyprompts',
    # Dignity ring display lives on this dialog too (appearance1dlg.py:879-880).
    'showterms', 'showdecans',
    'showanglearrowheads', 'showcusplessascmclabels',
    # Independent multi-wheel presentation controls. These are renderer-only
    # and intentionally do not change ordinary wheel appearance.
    'multiwheel_show_positions', 'multiwheel_show_minutes',
    'multiwheel_sign_colors', 'multiwheel_show_angle_labels',
    'ascensional_equatorial_signs', 'square_traditional_points', 'single_charts_open_square',
    # --- Appearance-menu parity adds (appearance1dlg.py control delta) ---
    # Modern Planets / extended station radices (appearance1dlg.py:332-333 build,
    # :889 fill, :1126-1128 check) -> options.py:144.
    'extendedradixstations',
    # Radix overlay event rows. These are display-only toggles: disabling them
    # also prevents the full-overlay Cazimi/eclipse scans from running.
    'showcazimi', 'showeclipseoverlay', 'showvoidcourse',
    # Chart dashboard (Tab on singleton charts) and its per-module toggles and
    # settings. Renderer-only: modules yield space around the same wheel.
    # pair_dashboard: the dashboard on biwheels, composite and Davison charts.
    'chart_dashboard', 'pair_dashboard', 'dashboard_aspect_grid', 'dashboard_declination',
    'dashboard_moon', 'dashboard_grid_orbs', 'dashboard_grid_large', 'dashboard_grid_parallels',
    'dashboard_declination_mirrored',
    'dashboard_moon_all_bodies', 'dashboard_declination_horizontal',
    # Display-only celestial reference circles on Astrocartography maps.
    'astrocart_show_ecliptic', 'astrocart_show_equator',
    'astrocart_show_asc_circle', 'astrocart_show_mc_circle',
    'astrocart_show_house_lines', 'astrocart_show_zodiac_lines',
    'astrocart_show_country_labels',
    # Aspect orb shown via line thickness (appearance1dlg.py:98-99/864/1069-1071)
    # -> options.py:400.
    'aspect_thickness_mode',
    'aspect_opacity_mode',
    # FixStars sub-toggles: conjunctions to Nodes / intermediate house cusps / Lot
    # of Fortune (appearance1dlg.py:180-185 build, :921-923 fill, :1174-1184 check)
    # -> options.py:161-163. The chart snapshot reads hcs/lof at
    # export_chart_json.py:917-918/:1103-1113.
    'showfixstarsnodes', 'showfixstarshcs', 'showfixstarslof',
    # Exclusive-aspects-on-click group (appearance1dlg.py:89-96 build, :861-863
    # fill, :1054-1067 check) -> options.py:149-151. The two subs are write-gated
    # in wx (only True when the master is on); the skin disables them when the
    # master is off, and each field still round-trips independently.
    'exclusive_aspects_on_click', 'exclusive_aspects_on_click_show_minor',
    'exclusive_aspects_on_click_traditional',
    # Positions + In Tables display toggles (appearance1dlg.py:151-153 build,
    # :820-821/:867 fill, :985-987/:1075-1077 check) -> options.py:116-117.
    'positions', 'positionsminutes', 'showouterpositions', 'showouterminutes', 'intables',
    # Traditional fixstar names in the PD list (appearance1dlg.py:252-253/927/
    # 1190-1192) -> options.py:168.
    'usetradfixstarnamespdlist',
)
# showfixstars enum. transcendental[3] / aspect[12] are bool vectors handled
# separately (their per-index labels come from the catalog). theme is the wheel
# LAYOUT choice (Classic/Compact/Anglo/House/Cusp Wheel, int 0/1/2/3/4 —
# DISTINCT from color themes;
# appearance1dlg.py:41-44/271/825-828/989-991 -> options.py:119). phasismode is
# the Phasis enum (PHASIS_MODE_* 0/1/2/3). cazimimode is the radix overlay Cazimi
# enum: Hellenistic 1 deg, Abu Ma'shar 16' longitude, al-Qabisi 16' longitude
# plus latitude. synodicmode controls planetary-return Shift+Arrow event
# filtering: Station+Cazimi vs full Sun-planet cycle. solarconditionmode is a
# separate source profile for inspector/hover solar-condition semantics.
_DISPLAY_INT_FIELDS = (
    'voidcoursepolicy',
    'showfixstars',
    'theme',
    'phasismode',
    'cazimimode',
    'synodicmode',
    'solarconditionmode',
)
_DISPLAY_BOOL_VECTOR_FIELDS = ('transcendental', 'aspect')  # list[bool]
# Non-Ptolemaic aspect draw toggles in chart.Chart aspect-index order
# (chart.py:458-469; appearance1dlg.py:806-817).
_MINOR_ASPECT_INDICES = (1, 2, 4, 7, 8, 9, 11)
_DISPLAY_OVERLAY_ONLY_FIELDS = {
    'square_traditional_points',
    'single_charts_open_square',
    'showvoidcourse',
    'chart_dashboard',
    'pair_dashboard',
    'dashboard_aspect_grid',
    'dashboard_declination',
    'dashboard_moon',
    'dashboard_grid_orbs',
    'dashboard_grid_large',
    'dashboard_grid_parallels',
    'dashboard_declination_mirrored',
    'dashboard_moon_all_bodies',
    'dashboard_declination_horizontal',
    'voidcoursepolicy',
    'astrocart_distance_units',
    'astrocart_line_weight',
    'astrocart_line_labels',
    'astrocart_local_space_bearings',
    'wheel_compositions',
    'wheel_preset_revision',
    'wheel_preset_id',
    'wheel_preset_style_id',
    'houses',
    'showouterhouselines',
    'housesystem',
    'theme',
    'anglo_dense_label_layout',
    # Body visibility changes the retained list projection, never the
    # canonical point universe or its calculated aspect rows.
    'transcendental',
    'showchiron',
    'showapogee',
    'shownodes',
    'showlof',
    'showvertex',
    'showprenatalsyzygy',
    'showprenataleclipse',
    'aspectstonodes',
    'showaspectstolof',
    'showaspectstovertex',
    'showlofouterring',
    'showfixstars',
    'aspects',
    'symbols',
    'traditionalaspects',
    'aspect',
    'showaspectstoasc',
    'showaspectstomc',
    'showaspectstodsc',
    'showaspectstoic',
    'exclusive_aspects_on_click',
    'exclusive_aspects_on_click_show_minor',
    'exclusive_aspects_on_click_traditional',
    'aspect_thickness_mode',
    'aspect_opacity_mode',
    'fontfamily',
    # App-wide glyph sets: only the symbol font stack changes.
    'glyphplanets',
    'glyphzodiac',
    'phasismode',
    'cazimimode',
    'showcazimi',
    'showeclipseoverlay',
    'showterms',
    'showdecans',
    'planetarydayhour',
    'information',
    'showradixnameincanvas',
    'showseconds',
    'positions',
    'positionsminutes',
    'showouterpositions',
    'showouterminutes',
    'intables',
    'extendedradixstations',
    'showfixstarsnodes',
    'showfixstarshcs',
    'showfixstarslof',
    'usetradfixstarnamespdlist',
    'ascmcsize',
    'chartringthickness',
    'showanglearrowheads',
    'showcusplessascmclabels',
    'multiwheel_show_positions',
    'multiwheel_show_minutes',
    'multiwheel_sign_colors',
    'multiwheel_show_angle_labels',
    'ascensional_equatorial_signs',
    'astrocart_show_ecliptic',
    'astrocart_show_equator',
    'astrocart_show_asc_circle',
    'astrocart_show_mc_circle',
    'astrocart_show_house_lines',
    'astrocart_show_zodiac_lines',
    'astrocart_show_country_labels',
    'synodicmode',
    'solarconditionmode',
    'ascensional_readout',
    'biwheel_style',
    # Moves the corrected ascensional frame: a cheap redraw without rebuilding
    # sessions, but retained AT rows change (excluded from list-neutral below).
    'ascensional_precession_measure',
}
_DISPLAY_TEXT_ONLY_FIELDS = {'dateconvention'}
_DISPLAY_UI_STYLE_ONLY_FIELDS = {
    'presentation_cursor', 'astrocart_distance_units', 'inspector_text_size',
    'inspector_speculum_precision', 'table_font', 'navbar_step_counts', 'navbar_units',
    'navbar_show_date', 'rectification_step_seconds',
}
# These options repaint chart chrome/overlays but do not alter any retained
# list query or row semantics.  Keep this separate from refreshMode: a few
# display-overlay fields (notably phasis/cazimi modes) genuinely do affect
# daemon list payloads.
_LIST_NEUTRAL_DISPLAY_FIELDS = (
    _DISPLAY_OVERLAY_ONLY_FIELDS
    - {
        'showfixstars',
        'phasismode',
        'cazimimode',
        'synodicmode',
        'usetradfixstarnamespdlist',
        # The chart's configured aspect set is also the Aspect List's row gate.
        # It remains a display-only chart refresh, but retained list data changes.
        'aspects',
        'aspect',
        'traditionalaspects',
        'ascensional_precession_measure',
        # The policy decides the Synodic list's void of course rows.
        'voidcoursepolicy',
    }
) | _DISPLAY_UI_STYLE_ONLY_FIELDS
_RETAINED_LIST_DATA_IGNORED_PAYLOAD_GROUPS = {
    'primaryDirectionsContextKey',
    'primaryDirectionsDataKey',
    'secondaryProgressionsDataKey',
    'colors',
    'export',
    'retainedListDisplay',
    'themePresets',
    'themeState',
    'catalog',
    'settingsRegistry',
}
# Single-group patches that name their input domain on ``listDataDomain`` so
# lists that never read that input keep their rows (quiet refresh).  Lists that do read it treat any domain other than one they
# declare independence from as a change, exactly like an unnamed patch.
_LIST_DATA_DOMAIN_GROUPS = frozenset({
    'primaryDirections',
    'orbs',
    'profections',
    'revolutions',
    'firdaria',
    'timeLords',
    'eclipses',
    'lunarMansions',
    'stepAlerts',
    'relationshipCharts',
})
# Numeric sliders (appearance1dlg.py:287-304). The legacy wx tablesize slider is
# intentionally not exported in the webapp: current web table surfaces do not
# consume it, and table density will get a separate retained-table sizing model.
_DISPLAY_INT_SLIDER_FIELDS = ('ascmcsize', 'chartringthickness')
_DISPLAY_FLOAT_SLIDER_FIELDS = ()
# Enum string fields persisted by their canonical option names.
_DISPLAY_ENUM_STR_FIELDS = (
    'keyprompts_style', 'dateconvention', 'anglo_dense_label_layout', 'ascensional_readout',
    'inspector_text_size', 'inspector_speculum_precision', 'table_font', 'ascensional_precession_measure',
    'biwheel_style',
)
_INSPECTOR_SPECULUM_PRECISIONS = ('degrees', 'minutes', 'seconds')
# Tables in the app's text face or the system monospace face.
_TABLE_FONTS = ('standard', 'mono')
# The bar's calendar units that take a custom step size, and the largest
# size one press may take (workspace_service.NAVIGATE_MAX_REPEAT).
_NAVBAR_STEP_UNITS = ('year', 'month', 'week', 'day', 'hour', 'minute', 'second')
_NAVBAR_STEP_COUNT_MAX = 999
# The bar's own options, written straight from the bar (saved like the other
# direct presentation commands, whatever the autosave setting).
_NAVBAR_DIRECT_FIELDS = frozenset({'navbar_step_counts', 'navbar_units', 'navbar_show_date'})
# The rectification step menus (Primary Directions strip, Graphic Ephemeris
# Rect.): one shared step in seconds, set on the control itself (no Apply).
RECTIFICATION_STEP_SECONDS = (1, 5, 10, 60, 300, 600)
_RECTIFICATION_STEP_DEFAULT = 60
_RECTIFICATION_DIRECT_FIELDS = frozenset({'rectification_step_seconds'})


def _rectification_step_seconds(opts) -> int:
    value = getattr(opts, 'rectification_step_seconds', _RECTIFICATION_STEP_DEFAULT)
    if isinstance(value, bool) or value not in RECTIFICATION_STEP_SECONDS:
        return _RECTIFICATION_STEP_DEFAULT
    return int(value)
# Bar families (the frontend's navigationStepCatalog) and every unit a bar
# can show; which units a family offers is the frontend's key catalog.
_NAVBAR_FAMILIES = (
    'civil', 'synastry', 'progression', 'profection', 'solar-revolution',
    'lunar-revolution', 'planetary-return', 'mundane', 'pd-in-chart',
    'ephemeris', 'astrolabe',
)
_NAVBAR_UNITS = _NAVBAR_STEP_UNITS + (
    'degree', 'oneDegree', 'thirtyDegrees', 'cycle', 'event',
)


def _navbar_step_counts(value) -> dict:
    """Valid custom counts only: known units, whole numbers 2..999."""
    if not isinstance(value, dict):
        return {}
    out = {}
    for unit in _NAVBAR_STEP_UNITS:
        count = value.get(unit)
        if isinstance(count, bool) or not isinstance(count, (int, float)):
            continue
        count = int(count)
        if count == value.get(unit) and 2 <= count <= _NAVBAR_STEP_COUNT_MAX:
            out[unit] = count
    return out


def _navbar_units(value) -> dict:
    """Shown units per known bar family: known unit names, each once, in the
    order given; an empty or invalid list leaves the family's defaults."""
    if not isinstance(value, dict):
        return {}
    out = {}
    for family in _NAVBAR_FAMILIES:
        units = value.get(family)
        if not isinstance(units, (list, tuple)):
            continue
        shown = []
        for unit in units:
            if isinstance(unit, str) and unit in _NAVBAR_UNITS and unit not in shown:
                shown.append(unit)
        if shown:
            out[family] = shown
    return out


def _inspector_speculum_precision(opts) -> str:
    value = getattr(opts, 'inspector_speculum_precision', 'seconds')
    return value if value in _INSPECTOR_SPECULUM_PRECISIONS else 'seconds'


def _table_font(opts) -> str:
    value = getattr(opts, 'table_font', 'standard')
    return value if value in _TABLE_FONTS else 'standard'


_ASCENSIONAL_PRECESSION_MEASURES = ('ecliptic', 'equatorial')
_DATE_CONVENTION_CATALOG = (
    {'value': dateformat.DATE_CONVENTION_CURRENT, 'label': 'YYYY-MM-DD'},
    {'value': dateformat.DATE_CONVENTION_DMY, 'label': 'DD.MM.YYYY'},
    {'value': dateformat.DATE_CONVENTION_MDY, 'label': 'MM/DD/YYYY'},
)
_PDF_CHART_COLOR_MODE_CATALOG = (
    {'value': 'monochrome', 'label': 'Monochrome', 'labelKey': 'Monochrome'},
    {'value': 'colored-details', 'label': 'Colored details', 'labelKey': 'ColoredDetails'},
)
_PDF_CHART_COLOR_MODE_VALUES = {item['value'] for item in _PDF_CHART_COLOR_MODE_CATALOG}
_PDF_CHART_RASTER_PRESET_CATALOG = (
    {'value': 'clean', 'labelKey': 'settings.pdfRasterClean'},
    {'value': 'atkinson', 'labelKey': 'settings.pdfRasterAtkinson'},
    {'value': 'blue-noise', 'labelKey': 'settings.pdfRasterBlueNoise'},
    {'value': 'newsprint', 'labelKey': 'settings.pdfRasterNewsprint'},
)
_PDF_CHART_RASTER_PRESET_VALUES = {item['value'] for item in _PDF_CHART_RASTER_PRESET_CATALOG}
# Portrait ISO pages for printed chart PDFs (`io_service._write_rendered_chart_pdf`).
_PDF_PAGE_FORMAT_CATALOG = (
    {'value': 'A4', 'labelKey': 'settings.pdfPageA4'},
    {'value': 'A3', 'labelKey': 'settings.pdfPageA3'},
)
_PDF_PAGE_FORMAT_VALUES = {item['value'] for item in _PDF_PAGE_FORMAT_CATALOG}
# Dashboard-view PNG shape (`chart-export-renderer.ts`): the PDF's portrait pages,
# or "viewport", the chart area as shown. Every other PNG stays square.
_PNG_PAGE_FORMAT_CATALOG = (
    {'value': 'square', 'labelKey': 'settings.pngSquare'},
    *_PDF_PAGE_FORMAT_CATALOG,
    {'value': 'viewport', 'labelKey': 'settings.pngAsShown'},
)
_PNG_PAGE_FORMAT_VALUES = {item['value'] for item in _PNG_PAGE_FORMAT_CATALOG}
_PNG_CHART_APPEARANCE_CATALOG = (
    {'value': 'screen', 'labelKey': 'settings.pngAppearanceScreen'},
    {'value': 'monochrome', 'labelKey': 'settings.pngAppearanceMonochrome'},
    {'value': 'colored-details', 'labelKey': 'settings.pngAppearanceColoredDetails'},
)
_PNG_CHART_APPEARANCE_VALUES = {item['value'] for item in _PNG_CHART_APPEARANCE_CATALOG}
_PNG_WATERMARK_STYLE_CATALOG = (
    {'value': 'kosugi', 'labelKey': 'settings.watermarkTypography'},
    {'value': 'flame', 'labelKey': 'settings.watermarkFlame'},
)
_PNG_WATERMARK_STYLE_VALUES = {item['value'] for item in _PNG_WATERMARK_STYLE_CATALOG}
_EVENT_TABLE_TIME_BASIS_CATALOG = (
    {'value': EVENT_TABLE_TIME_DEFAULT_LOCATION, 'label': 'Default Location', 'labelKey': 'DefaultLocation'},
    {'value': EVENT_TABLE_TIME_UT, 'label': 'UT', 'labelKey': 'UT'},
)

# Orbs. onOrbs (morin.py:19881). The Asc/MC + Houses aspect-orb vectors and the
# parallel/contraparallel pairs mirror orbisdlg's per-target editor
# (orbisdlg.py:27-29, :337-346). orbiscuspAscMC / exact are scalars there
# (orbisdlg.py:401-411); options.py:391-399.
_ORB_MATRIX_FIELDS = ('orbis', 'orbisplanetspar')  # list[list[float]]
_ORB_VECTOR_FIELDS = ('orbisH', 'orbisAscMC', 'orbisparH', 'orbisparAscMC')  # list[float]
_ORB_SCALAR_FIELDS = ('orbiscuspH', 'orbiscuspAscMC', 'exact')

# Dignities. onDignities (morin.py:19610).
_DIGNITY_BOOL_FIELDS = ('showterms', 'dignitylabelcolors')
# selterm selects the active term-set (index into options.terms; the wx
# TermsDlg ComboBox over mtexts.termList — termsdlg.py:95-96, check() :325-326).
_DIGNITY_INT_FIELDS = ('selterm',)
_DIGNITY_LIST_FIELDS = ('dignityscores',)
_DIGNITY_TABLE_FIELDS = ('dignities', 'terms')

# Glyph-variant settings. Uranus retains its two astrology glyphs and Pluto
# retains the two standard glyphs at the canonical common.Pluto indices 2/3.
# Zodiac signs always use the Aries Morinus sign set.
_SYMBOL_BOOL_FIELDS = ('uranus',)
_SYMBOL_INT_FIELDS = ('pluto',)

# Default Location (defaultlocdlg.py / options.py:543-556). The saved
# "Here-and-Now" place: chart_service._build_here_now_chart (chart_service.py:141)
# reads these to construct the current-moment chart's Place + timezone. Field
# names mirror the options.py def* attributes verbatim; the desktop editor is
# defaultlocdlg.DefaultLocDlg (fill()/check() at :562/:590).
_DEFLOC_STR_FIELDS = ('deflocname', 'defloctzid')
_DEFLOC_FLOAT_FIELDS = ('defloclon', 'defloclat')
_DEFLOC_INT_FIELDS = (
    'defloclondeg', 'defloclonmin', 'defloclatdeg', 'defloclatmin',
    'deflocalt', 'defloczhour', 'defloczminute',
)
_DEFLOC_BOOL_FIELDS = (
    'defloceast', 'deflocnorth', 'deflocplus', 'deflocdst', 'defloctzauto',
)

# ---------------------------------------------------------------------------
# Field-metadata catalog. The single source of truth for WHICH option fields
# exist, their labels, control grouping and enum choices — derived from
# options.py + the wx settings dialogs (the oracle). The React skin renders
# generic controls from this; it must not hardcode any of these tables.
#
# Morinus glyph chars are the engine font map (Morinus.ttf). They are supplied
# here wx-free: common.py:368-413 owns the canonical mapping but imports wx, so
# the codepoints are mirrored verbatim (same chars as glyphs.ts PLANET_GLYPHS /
# ASPECT_GLYPHS, which already mirror common.py).
# ---------------------------------------------------------------------------

# Morinus.ttf planet/point glyph chars by SE id (common.py:390 / glyphs.ts).
_MORINUS_GLYPHS_BY_SEID: dict[int, str] = {
    0: 'A', 1: 'B', 2: 'C', 3: 'D', 4: 'E', 5: 'F', 6: 'G', 7: 'H',
    8: 'I', 9: 'J', 10: 'K', 11: 'L', 15: '}',
}
_MORINUS_FORTUNE_GLYPH = '4'   # FORTUNE_GLYPH (glyphs.ts:46)

# Morinus.ttf aspect glyph chars in engine aspect order (common.py:368 /
# glyphs.ts ASPECT_GLYPHS). 12 base aspects (par/contrapar are 12/13).
_MORINUS_ASPECT_GLYPHS = (
    'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', '[',
)

# Colour field metadata: {attr, label, group}. group ∈ chrome|chart|element|
# dignity. Labels mirror the wx colorsdlg notebook pages.
_COLOR_FIELD_CATALOG = (
    # Chart page (colorsdlg.py:684-689).
    {'attr': 'clrframe', 'label': 'Frame', 'group': 'chart', 'labelKey': 'Frame'},
    {'attr': 'clrsigns', 'label': 'Signs', 'group': 'chart', 'labelKey': 'Signs'},
    {'attr': 'clrAscMC', 'label': 'Asc / MC', 'group': 'chart', 'labelKey': 'AscMC'},
    {'attr': 'clrhouses', 'label': 'Houses', 'group': 'chart', 'labelKey': 'Houses'},
    {'attr': 'clrhousenumbers', 'label': 'House numbers', 'group': 'chart', 'labelKey': 'HouseNumbers'},
    {'attr': 'clrpositions', 'label': 'Positions', 'group': 'chart', 'labelKey': 'ChartPositions'},
    # Zodiac element colours (colorsdlg.py:702-713).
    {'attr': 'clrsignelementfire', 'label': 'Fire', 'group': 'element', 'labelKey': 'Fire'},
    {'attr': 'clrsignelementearth', 'label': 'Earth', 'group': 'element', 'labelKey': 'Earth'},
    {'attr': 'clrsignelementair', 'label': 'Air', 'group': 'element', 'labelKey': 'Air'},
    {'attr': 'clrsignelementwater', 'label': 'Water', 'group': 'element', 'labelKey': 'Water'},
    # Dignities colour grid (colorsdlg.py:721-730). Labels reuse the canonical
    # dignity keys (Domicil/Exal/Peregrin/Casus/Exil) so they inherit the
    # 9-language dignity vocabulary.
    {'attr': 'clrdomicil', 'label': 'Domicil', 'group': 'dignity', 'labelKey': 'Domicil'},
    {'attr': 'clrexal', 'label': 'Exaltation', 'group': 'dignity', 'labelKey': 'Exal'},
    {'attr': 'clrperegrin', 'label': 'Peregrine', 'group': 'dignity', 'labelKey': 'Peregrin'},
    {'attr': 'clrcasus', 'label': 'Fall', 'group': 'dignity', 'labelKey': 'Casus'},
    {'attr': 'clrexil', 'label': 'Exile', 'group': 'dignity', 'labelKey': 'Exil'},
    # General / chrome page (colorsdlg.py:871-875).
    {'attr': 'clrbackground', 'label': 'Background', 'group': 'chrome', 'labelKey': 'Background'},
    {'attr': 'clrsidebar', 'label': 'Sidebar', 'group': 'chrome', 'labelKey': 'Sidebar'},
    {'attr': 'clrsidebartext', 'label': 'Sidebar text', 'group': 'chrome', 'labelKey': 'SidebarText'},
    {'attr': 'clrtable', 'label': 'Canvas', 'group': 'chrome', 'labelKey': 'Canvas'},
    {'attr': 'clrtexts', 'label': 'Text', 'group': 'chrome', 'labelKey': 'Text'},
)

# Individual bodies — SE-id-indexed clrindividual rows (colorsdlg.py:745-770).
# {index, label, glyph}. index 10 = Nodes, 11 = Fortune, 12 = Chiron (the wx
# row order; glyph for 10 is the node glyph, 12 the chiron glyph).
_INDIVIDUAL_COLOR_CATALOG = (
    {'index': 0, 'label': 'Sun', 'glyph': _MORINUS_GLYPHS_BY_SEID[0], 'labelKey': 'Sun'},
    {'index': 1, 'label': 'Moon', 'glyph': _MORINUS_GLYPHS_BY_SEID[1], 'labelKey': 'Moon'},
    {'index': 2, 'label': 'Mercury', 'glyph': _MORINUS_GLYPHS_BY_SEID[2], 'labelKey': 'Mercury'},
    {'index': 3, 'label': 'Venus', 'glyph': _MORINUS_GLYPHS_BY_SEID[3], 'labelKey': 'Venus'},
    {'index': 4, 'label': 'Mars', 'glyph': _MORINUS_GLYPHS_BY_SEID[4], 'labelKey': 'Mars'},
    {'index': 5, 'label': 'Jupiter', 'glyph': _MORINUS_GLYPHS_BY_SEID[5], 'labelKey': 'Jupiter'},
    {'index': 6, 'label': 'Saturn', 'glyph': _MORINUS_GLYPHS_BY_SEID[6], 'labelKey': 'Saturn'},
    {'index': 7, 'label': 'Uranus', 'glyph': _MORINUS_GLYPHS_BY_SEID[7], 'labelKey': 'Uranus'},
    {'index': 8, 'label': 'Neptune', 'glyph': _MORINUS_GLYPHS_BY_SEID[8], 'labelKey': 'Neptune'},
    {'index': 9, 'label': 'Pluto', 'glyph': _MORINUS_GLYPHS_BY_SEID[9], 'labelKey': 'Pluto'},
    {'index': 10, 'label': 'Nodes', 'glyph': _MORINUS_GLYPHS_BY_SEID[10], 'labelKey': 'Nodes'},
    {'index': 11, 'label': 'Fortune', 'glyph': _MORINUS_FORTUNE_GLYPH, 'labelKey': 'Fortune'},
    {'index': 12, 'label': 'Chiron', 'glyph': _MORINUS_GLYPHS_BY_SEID[15], 'labelKey': 'Chiron'},
)

# Aspect names in engine order (colorsdlg.py:801-812). 12 entries; the glyph at
# each index is _MORINUS_ASPECT_GLYPHS[i]. (mtexts key, English fallback) — labels
# resolve at call time in _aspect_label_catalog() so they follow the language.
_ASPECT_LABEL_KEYS = (
    ('Conjunctio', 'Conjunction'),
    ('Semisextil', 'Semisextile'),
    ('Semiquadrat', 'Semisquare'),
    ('Sextil', 'Sextile'),
    ('Quintile', 'Quintile'),
    ('Quadrat', 'Square'),
    ('Trigon', 'Trine'),
    ('Sesquiquadrat', 'Sesquisquare'),
    ('Biquintile', 'Biquintile'),
    ('Quinqunx', 'Quinqunx'),
    ('Oppositio', 'Opposition'),
    ('Septile', 'Septile'),
)


def _aspect_label_catalog() -> list:
    return [str(mtexts.txts.get(key, fallback)) for key, fallback in _ASPECT_LABEL_KEYS]

# Outer-ring / showfixstars mode selector. The wx dialog lists modes in widget
# tab order (appearance1dlg.py:891-915), but the engine stores an integer enum
# (options.py:47-68) whose values do NOT follow that tab order. Each entry must
# therefore carry its real options.Options value grepped from options.py — never
# the list position: selecting "Asteroids" has to send ASTEROIDS=6, not its row
# index. Display order below preserves the wx tab order for familiarity.
# (enum value, mtexts key, English fallback). Labels are resolved at CALL time in
# _fixstars_mode_catalog() so they follow the active language; a module-level list
# of resolved mtexts strings would freeze at the import-time language.
_FIXSTARS_MODE_KEYS = (
    (0, 'None', 'None'),                    # Options.NONE
    (1, 'FixStars', 'Fixed Stars'),         # Options.FIXSTARS
    (6, 'Asteroids', 'Asteroids'),          # Options.ASTEROIDS
    (7, 'Midpoints', 'Midpoints'),          # Options.MIDPOINTS
    (8, 'HybridHits', 'Hybrid Hits'),       # Options.HYBRID_HITS
    (4, 'Dodecatemoria', 'Dodecatemoria'),  # Options.DODECATEMORIA
    (2, 'Antiscia', 'Antiscia'),            # Options.ANTIS
    (3, 'ContraAntiscia', 'Contraantiscia'),  # Options.CANTIS
    (5, 'ArabicParts', 'Arabic Parts'),     # Options.ARABICPARTS
)


def _fixstars_mode_catalog() -> list:
    return [
        {'value': value, 'label': str(mtexts.txts.get(key, fallback))}
        for value, key, fallback in _FIXSTARS_MODE_KEYS
    ]

# Phasis (heliacal) mode selector. Values are the engine's options.Options
# PHASIS_MODE_* integer enum — NOT a list index.
_PHASIS_MODE_CATALOG = (
    {'value': 0, 'label': 'Astronomical', 'labelKey': 'Astronomical'},      # PHASIS_MODE_ASTRONOMICAL
    {'value': 1, 'label': 'Hellenistic', 'labelKey': 'Hellenistic'},       # PHASIS_MODE_HELLENISTIC
    {'value': 2, 'label': 'Swiss Ephemeris', 'labelKey': 'SwissEphemeris'},   # PHASIS_MODE_SIMPLE_SWEP
    {'value': 3, 'label': 'Arcus visionis', 'labelKey': 'Arcus visionis'}, # PHASIS_MODE_ARCUS_VISIONIS
)

_CAZIMI_MODE_CATALOG = (
    {'value': 0, 'label': 'Hellenistic · 1°', 'labelKey': 'CazimiHellenistic'},
    {'value': 2, 'label': "Abu Maʿshar · 16′", 'labelKey': 'CazimiAbuMashar'},
    {'value': 1, 'label': "al-Qabisi · 16′ + latitude", 'labelKey': 'CazimiAlQabisi'},
)

_SOLAR_CONDITION_MODE_CATALOG = (
    {
        'value': 0,
        'label': 'Rhetorius (late Hellenistic)',
        'labelKey': 'settings.solarConditionLateHellenistic',
        'descriptionKey': 'settings.combustionRhetoriusDescription',
    },
    {
        'value': 1,
        'label': 'al-Qabisi + Sahl',
        'labelKey': 'settings.solarConditionAlQabisi',
        'descriptionKey': 'settings.combustionAlQabisiDescription',
    },
    {
        'value': 2,
        'label': 'Ibn Ezra',
        'labelKey': 'settings.solarConditionIbnEzra',
        'descriptionKey': 'settings.combustionIbnEzraDescription',
    },
    {
        'value': 3,
        'label': 'William Lilly (1647)',
        'labelKey': 'settings.solarConditionWilliamLilly',
        'descriptionKey': 'settings.combustionWilliamLillyDescription',
    },
    {
        'value': 4,
        'label': 'Morin (1661)',
        'labelKey': 'settings.solarConditionMorin',
        'descriptionKey': 'settings.combustionMorinDescription',
    },
)
_SOLAR_CONDITION_MODE_VALUES = frozenset(
    int(item['value']) for item in _SOLAR_CONDITION_MODE_CATALOG
)
_SOLAR_CONDITION_MODE_DEFAULT = 4

_SYNODIC_MODE_CATALOG = (
    {'value': 0, 'label': 'Station+Cazimi', 'labelKey': 'StationCazimi'},
    {'value': 1, 'label': 'All', 'labelKey': 'All'},
)


def _primary_directions_default_direction(opts) -> int:
    """Default list filter for doctrine presets that need both D/C rows.

    The list filter is UI state, but the condition comes from the canonical
    options object. React consumes this value instead of correcting Direct ->
    Both after first paint.
    """
    import primdirs as _primdirs
    if (
        int(getattr(opts, 'primarydir', -1)) == _primdirs.PrimDirs.TOPOCENTRIC
        or bool(getattr(opts, 'pdmorinpromittorset', False))
    ):
        return _primdirs.PrimDirs.BOTHDC
    return _primdirs.PrimDirs.DIRECT


# Wheel LAYOUT choice (`theme`, int 0/1/2/3/4). DISTINCT from colour presets:
# this is the radix wheel layout. Labels verbatim from appearance1dlg._theme_labels
# (appearance1dlg.py:41-44 — mtexts 'ClassicWheel'/'CompactWheel' fallbacks). The
# value is the choice index, which is exactly what check() stores (appearance1dlg.py:990).
_THEME_LAYOUT_CATALOG = (
    {'value': 0, 'label': 'Classic Wheel', 'labelKey': 'ClassicWheel'},   # _theme_labels[0]
    {'value': 1, 'label': 'Compact Wheel', 'labelKey': 'CompactWheel'},   # _theme_labels[1]
    # Tauri-native house-centred layout inspired by the established Anglo /
    # American wheel grammar. This is renderer geometry only; it must never
    # imply a house system, zodiac, object set, aspect set, or colour preset.
    {'value': 2, 'label': 'Anglo Wheel', 'labelKey': 'AngloWheel'},
    # House-fixed wheel: every house drawn at 30 deg, zodiac stretched or
    # compressed to follow, cusp degrees carried as text. Shipped elsewhere as
    # Astrodienst's "Huber House Chart" and Solar Fire's "Proportional Houses"
    # switched off. Renderer geometry only — it implies no house system.
    {'value': 3, 'label': 'House Wheel', 'labelKey': 'HouseWheel'},
    # Same no-zodiac cusp-band form as House Wheel, but with the ordinary
    # identity longitude projection so unequal house spans remain visible.
    {'value': 4, 'label': 'Cusp Wheel', 'labelKey': 'CuspWheel'},
)

_ANGLO_DENSE_LABEL_LAYOUT_CATALOG = (
    {'value': 'leader-columns', 'label': 'Straight house lines'},
    {'value': 'routed-cusps', 'label': 'Routed house lines'},
    {'value': 'sign-locked', 'label': 'Broken lines, planets stay in sign'},
)
_ANGLO_DENSE_LABEL_LAYOUT_VALUES = {
    item['value'] for item in _ANGLO_DENSE_LABEL_LAYOUT_CATALOG
}

# Lunar Mansions zodiac mode (manazil_zodiac, options.py:318). Values are the
# manazil.ZODIAC_MODES strings verbatim (manazil.py:50-54); labels are verbatim
# from mtexts.txts (mtexts.py:322 — ManzilZodiacAuto/Sidereal/Tropical). The wx
# MansionsDlg lists them in this order (mansionsdlg.py:13 _MODE_ORDER).
_MANSION_ZODIAC_CATALOG = (
    {'value': 'auto', 'label': 'Follow chart zodiac', 'labelKey': 'ManzilZodiacAuto'},   # ZODIAC_AUTO / ManzilZodiacAuto
    {'value': 'sidereal', 'label': 'Always sidereal', 'labelKey': 'ManzilZodiacSidereal'},   # ZODIAC_SIDEREAL / ManzilZodiacSidereal
    {'value': 'tropical', 'label': 'Always tropical', 'labelKey': 'ManzilZodiacTropical'},   # ZODIAC_TROPICAL / ManzilZodiacTropical
)
_MANSION_ZODIAC_VALUES = tuple(m['value'] for m in _MANSION_ZODIAC_CATALOG)

# Speculum column-visibility settings (appearance2dlg.Appearance2Dlg). The wx
# dialog toggles options.speculums[PLACIDIAN|REGIOMONTAN][planets.Planet.<col>]
# (a 2-row bool matrix) + options.speculumdodecat[2] + options.intime. The column
# indices are the planets.Planet attribute constants (planets.py:25-56); the
# labels are verbatim from the mtexts keys the dialog uses (mtexts.py:237-241/
# 391-392). `attr` here is the speculum row key + column index pair the daemon
# read/apply uses; the React skin renders one toggle per entry.
#
# The concrete column schema and house-system family selector live in
# speculum_schema so Settings and the table payload cannot drift apart.
_SPECULUM_SPEED_MODE_CATALOG = SPEED_DISPLAY_CATALOG

# Orb target rows (orbisdlg) — 0..10 planets/Nodes, then Houses pseudo-target.
_ORB_TARGET_CATALOG = (
    'Sun', 'Moon', 'Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn',
    'Uranus', 'Neptune', 'Pluto', 'Nodes',
)

# dignityscores labels in canonical order (options.py:299): domicil,
# exaltation, triplicity, term, face. (mtexts key, English fallback) — resolved
# at call time in _dignity_score_labels() so they follow the active language.
_DIGNITY_SCORE_LABEL_KEYS = (
    ('Domicil', 'Domicile'), ('Exal', 'Exaltation'),
    ('Triplicity', 'Triplicity'), ('Term', 'Term'), ('Face', 'Face'),
)


def _dignity_score_labels() -> list:
    return [_txt(key, fallback) for key, fallback in _DIGNITY_SCORE_LABEL_KEYS]

# Term-set selector choices (selterm). The wx TermsDlg ComboBox lists
# mtexts.termList = (Egyptian, Ptolemaic) — termsdlg.py:95, mtexts.py:3683/3805.
# value == index into options.terms, the engine's selterm semantics.
_TERM_SET_CATALOG = (
    {'value': 0, 'label': 'Egyptian', 'labelKey': 'Egyptian'},
    {'value': 1, 'label': 'Ptolemaic', 'labelKey': 'Ptolemaic'},
)

# Row labels for the essential-dignities grid (DignitiesDlg planet RadioButtons,
# dignitiesdlg.py:48-67). The grid is options.dignities[planet][type][sign] over
# the first PLANETS_NUM-NODES = 10 planets (Sun..Pluto; nodes excluded — the wx
# check() loop is range(PLANETS_NUM-NODES), dignitiesdlg.py:249). mtexts keys are
# the wx-free oracle for the labels.
_DIGNITY_PLANET_KEYS = (
    'Sun', 'Moon', 'Mercury', 'Venus', 'Mars',
    'Jupiter', 'Saturn', 'Uranus', 'Neptune', 'Pluto',
)
# The two dignity-type columns the wx grid edits (DignitiesDlg domicile/exaltatio
# RadioButtons, dignitiesdlg.py:74-77; the inner type index 0/1).
_DIGNITY_TYPE_KEYS = ('Domicil', 'Exal')
# Term-ruler combo choices (TermsDlg per-cell ComboBox over mtexts.pls2 =
# Mercury..Saturn, termsdlg.py:111). value == the stored planet code, which is
# the pls2 index + TermsDlg.OFFS (=2): Mercury=2..Saturn=6 (termsdlg.py:184).
_TERM_PLANET_OFFS = 2
_TERM_PLANET_KEYS = ('Mercury', 'Venus', 'Mars', 'Jupiter', 'Saturn')

# Glyph-variant selector choices. Glyph chars are mirrored verbatim from
# common.py (common.Uranus/common.Pluto, common.py:372-373). Pluto indices 0/1
# and the alternate sign set are retired from the Tauri product.
_SYMBOL_URANUS_GLYPHS = ('H', '6')
_SYMBOL_PLUTO_GLYPHS = ('J', '7', '8', '9')
_SYMBOL_URANUS_CATALOG = (
    {'value': True, 'glyph': _SYMBOL_URANUS_GLYPHS[0]},   # common.Uranus[0]
    {'value': False, 'glyph': _SYMBOL_URANUS_GLYPHS[1]},  # common.Uranus[1]
)
_SYMBOL_PLUTO_CATALOG = tuple(
    {'value': i, 'glyph': _SYMBOL_PLUTO_GLYPHS[i]} for i in (2, 3)
)

# Step alert bodies in the same order as common.STEP_ALERT_BODY_IDS and
# options.stepalerts_* vectors. Mean Node is the ascending node label in the wx
# dialog; True Node is used as the descendant-node slot by that same dialog.
_STEP_ALERT_BODY_CATALOG = (
    {'id': 0, 'label': 'Sun', 'glyph': _MORINUS_GLYPHS_BY_SEID[0], 'labelKey': 'Sun'},
    {'id': 1, 'label': 'Moon', 'glyph': _MORINUS_GLYPHS_BY_SEID[1], 'labelKey': 'Moon'},
    {'id': 2, 'label': 'Mercury', 'glyph': _MORINUS_GLYPHS_BY_SEID[2], 'labelKey': 'Mercury'},
    {'id': 3, 'label': 'Venus', 'glyph': _MORINUS_GLYPHS_BY_SEID[3], 'labelKey': 'Venus'},
    {'id': 4, 'label': 'Mars', 'glyph': _MORINUS_GLYPHS_BY_SEID[4], 'labelKey': 'Mars'},
    {'id': 5, 'label': 'Jupiter', 'glyph': _MORINUS_GLYPHS_BY_SEID[5], 'labelKey': 'Jupiter'},
    {'id': 6, 'label': 'Saturn', 'glyph': _MORINUS_GLYPHS_BY_SEID[6], 'labelKey': 'Saturn'},
    {'id': 7, 'label': 'Uranus', 'glyph': _MORINUS_GLYPHS_BY_SEID[7], 'labelKey': 'Uranus'},
    {'id': 8, 'label': 'Neptune', 'glyph': _MORINUS_GLYPHS_BY_SEID[8], 'labelKey': 'Neptune'},
    {'id': 9, 'label': 'Pluto', 'glyph': _MORINUS_GLYPHS_BY_SEID[9], 'labelKey': 'Pluto'},
    {'id': 10, 'label': 'Asc. Node', 'glyph': _MORINUS_GLYPHS_BY_SEID[10], 'labelKey': 'AscNode'},
    {'id': 11, 'label': 'Dsc. Node', 'glyph': _MORINUS_GLYPHS_BY_SEID[11], 'labelKey': 'DescNode'},
    {'id': 15, 'label': 'Chiron', 'glyph': _MORINUS_GLYPHS_BY_SEID[15], 'labelKey': 'Chiron'},
    {'id': 12, 'label': 'Apogee', 'glyph': '⚸', 'labelKey': 'Apogee'},
)

_STEP_ALERT_ANGLE_CATALOG = (
    {'value': 'Asc', 'label': 'Asc', 'labelKey': 'Asc'},
    {'value': 'Dsc', 'label': 'Dsc', 'labelKey': 'Dsc'},
    {'value': 'MC', 'label': 'MC', 'labelKey': 'MC'},
    {'value': 'IC', 'label': 'IC', 'labelKey': 'IC'},
)
_STEP_ALERT_PROMPLANET_DEFAULTS = tuple(True for _ in _STEP_ALERT_BODY_CATALOG)
_STEP_ALERT_SIGPLANET_DEFAULTS = tuple(False for _ in _STEP_ALERT_BODY_CATALOG)
_STEP_ALERT_SIGANGLE_DEFAULTS = (True, False, False, False)

# Numeric-slider metadata (appearance1dlg.py:287-304). _tokens ring-thickness
# bounds (aries/ui/tokens.py:133-135) mirrored wx-free as literals — importing
# the dialog is forbidden by verify_wiring_imports. The wx Table Size slider is
# decommissioned for the webapp until table sizing has a real web table contract.
# (attr, mtexts key, English fallback, min, max, step, kind). Labels resolved at
# call time in _slider_catalog() so they follow the active language.
_SLIDER_KEYS = (
    ('ascmcsize', 'AscMCWidth', 'Asc, MC Width', 2, 5, 1, 'int'),
    ('chartringthickness', 'RingThickness', 'Ring Thickness', 1, 3, 1, 'int'),
)


def _slider_catalog() -> list:
    return [
        {'attr': attr, 'label': str(mtexts.txts.get(key, fallback)),
         'min': lo, 'max': hi, 'step': step, 'kind': kind}
        for attr, key, fallback, lo, hi, step, kind in _SLIDER_KEYS
    ]

# Key-prompt presentation style enum (options.py:136/1384 accepted values).
_KEYPROMPT_STYLE_CATALOG = ('overlay', 'native', 'strip', 'off')

# Tauri application typefaces. Keep this catalog narrower than the legacy wx
# font comparison picker: these are the supported app-wide UI choices.
def _font_profile_catalog() -> list[dict]:
    return [
        {'value': 'freesans', 'label': 'FreeSans'},
        {
            'value': 'kosugi_aries',
            'label': _txt('TypefaceKosugiAries', 'Kosugi Aries'),
        },
        {'value': 'dot_gothic16', 'label': 'DotGothic16'},
        {'value': 'mplus1_code', 'label': 'M PLUS 1 Code'},
        {'value': 'hershey_simplex', 'label': 'Hershey Simplex'},
        {
            'value': 'system',
            'label': _txt('TypefaceSystemFont', 'System font'),
            'labelKey': 'settings.systemFont',
        },
    ]

# Settings value shown while the active theme's typeface is none of the
# catalog profiles. Choosing it again is a no-op; it never reaches options.
_THEME_FONT_PROFILE = 'theme'

_WEB_FONT_PROFILE_FAMILIES = {
    'freesans': 'FreeSans',
    'kosugi_aries': 'Kosugi Aries',
    'dot_gothic16': 'DotGothic16',
    'mplus1_code': 'M PLUS 1 Code',
    'hershey_simplex': 'Hershey Simplex',
}
_WEB_FONT_LANGUAGE_FAMILIES = {
    6: 'Noto Sans SC',
    7: 'Noto Sans TC',
    8: 'Noto Sans KR',
    # Kosugi is a Japanese Gothic face; the bundled Aries respacing covers kana
    # and the JIS kanji set, so Japanese needs no extra font resource.
    10: 'Kosugi Aries',
}
# Generic families resolve to the platform face, which covers every UI script.
_GENERIC_FONT_FAMILIES = frozenset({
    'system-ui', 'ui-sans-serif', 'ui-serif', 'ui-monospace', 'sans-serif',
    'serif', 'monospace', '-apple-system',
})


def _coerce_font_profile(value: Any) -> str:
    profile = str(value or '')
    if profile == 'system' or profile in _WEB_FONT_PROFILE_FAMILIES:
        return profile
    return fontprofiles.PROFILE_DEFAULT


def _font_profile_stack(profile: Optional[str]) -> str:
    """Language-independent stack for one Settings typeface profile.

    Bundled faces fall back to FreeSans, which carries the arc-minute and
    arc-second marks some display faces (M PLUS 1 Code) lack.
    """
    profile = _coerce_font_profile(profile)
    if profile == 'system':
        return 'system-ui, sans-serif'
    family = _WEB_FONT_PROFILE_FAMILIES[profile]
    if family == 'FreeSans':
        return "'FreeSans', ui-sans-serif, system-ui, sans-serif"
    return f"'{family}', 'FreeSans', ui-sans-serif, system-ui, sans-serif"


def _font_stack_families(stack: str) -> list[str]:
    return [
        part.strip().strip('"\'').strip()
        for part in str(stack or '').split(',')
        if part.strip()
    ]


def _font_profile_for_stack(stack: str) -> Optional[str]:
    normalized = _font_stack_families(stack)
    for entry in _font_profile_catalog():
        if _font_stack_families(_font_profile_stack(entry['value'])) == normalized:
            return entry['value']
    return None


# Single-stroke faces whose tables take the monospaced Hershey cut (the
# Speculum's mono table font), like a plotter's fixed-pitch lettering.
_HERSHEY_UI_FAMILIES = frozenset({'Hershey Simplex'})
_HERSHEY_TABLE_MONO_STACK = "'Hershey Simplex Mono', var(--aries-font-mono)"


def _table_mono_stack(ui_stack: str) -> str:
    """Face for tables set in mono (data-table-font="mono").

    The system monospace stack, unless the effective UI face is a Hershey
    face; then the monospaced Hershey Simplex, so a mono Speculum keeps the
    same lettering. Always emitted so a theme switch never leaves a stale face.
    """
    families = _font_stack_families(ui_stack)
    if families and families[0] in _HERSHEY_UI_FAMILIES:
        return _HERSHEY_TABLE_MONO_STACK
    return 'var(--aries-font-mono)'


def _with_language_font(stack: str, opts) -> str:
    """Add the UI language's script face to a typeface stack.

    The chosen typeface stays first wherever it has the glyphs. FreeSans has no
    CJK coverage, so the language face leads it (FreeSans then only covers what
    the language face lacks); any other named face keeps its place with the
    language face right behind it. Generic system families cover every script.
    """
    try:
        langid = int(getattr(opts, 'langid', 0) or 0)
    except Exception:
        langid = 0
    family = _WEB_FONT_LANGUAGE_FAMILIES.get(langid)
    families = _font_stack_families(stack)
    if not family or not families or family in families:
        return stack
    parts = [part.strip() for part in str(stack).split(',') if part.strip()]
    if families[0] in _GENERIC_FONT_FAMILIES:
        return stack
    insert_at = 0 if families[0] == 'FreeSans' else 1
    parts.insert(insert_at, f"'{family}'")
    return ', '.join(parts)


def _web_text_font_stack(opts) -> str:
    return _with_language_font(_font_profile_stack(getattr(opts, 'fontfamily', None)), opts)


def _theme_ui_typeface(profile: Optional[dict]) -> Optional[str]:
    """The UI typeface an app/combined theme sets, or None when it inherits."""
    if not profile or profile.get('scope') not in ('app', 'combined'):
        return None
    value = (profile.get('overrides') or {}).get('app.type.familyUi')
    return value.strip() if isinstance(value, str) and value.strip() else None

def _theme_font_profile_catalog(profile: Optional[dict]) -> list[dict]:
    """Settings typeface choices, led by the active theme's own face when it
    is none of the catalog profiles (so Settings never claims another font)."""
    catalog = _font_profile_catalog()
    typeface = _theme_ui_typeface(profile)
    if typeface is None or _font_profile_for_stack(typeface) is not None:
        return catalog
    families = _font_stack_families(typeface)
    label = families[0] if families else typeface
    return [{'value': _THEME_FONT_PROFILE, 'label': label}, *catalog]

# Default-location field metadata — labels + control kinds the skin renders
# generic controls from. The wx oracle is defaultlocdlg.py:69-231, whose
# StaticText/RadioButton labels come from mtexts.txts keys (Long, Deg, Min, E, W,
# N, S, GMT, Daylight, Altitude). The labels below are PARAPHRASED for the web
# skin (e.g. "Longitude (deg)" for the Long+Deg pair, "E / W" for the E/W radio,
# "GMT +/-" for the GMT sign) — NOT verbatim mtexts text. Labels are skin
# presentation only; the behaviour-bearing data is `attr` (the options.py def*
# key) + `kind`. kind ∈ name|int|sign|bool|text. `sign` fields carry the pair of
# radio labels (positive,negative); the place name + tzid are handled by the
# custom place-search control on the frontend but still catalogued here so the
# daemon stays the field oracle.
_DEFLOC_FIELD_CATALOG = (
    {'attr': 'deflocname', 'label': 'Place', 'kind': 'name', 'labelKey': 'Place'},
    {'attr': 'defloclondeg', 'label': 'Longitude (deg)', 'kind': 'int',
     'min': 0, 'max': 180, 'labelKey': 'LongitudeDeg'},
    {'attr': 'defloclonmin', 'label': 'Longitude (min)', 'kind': 'int',
     'min': 0, 'max': 59, 'labelKey': 'LongitudeMin'},
    {'attr': 'defloceast', 'label': 'E / W', 'kind': 'sign',
     'positive': 'E', 'negative': 'W'},
    {'attr': 'defloclatdeg', 'label': 'Latitude (deg)', 'kind': 'int',
     'min': 0, 'max': 90, 'labelKey': 'LatitudeDeg'},
    {'attr': 'defloclatmin', 'label': 'Latitude (min)', 'kind': 'int',
     'min': 0, 'max': 59, 'labelKey': 'LatitudeMin'},
    {'attr': 'deflocnorth', 'label': 'N / S', 'kind': 'sign',
     'positive': 'N', 'negative': 'S'},
    {'attr': 'deflocalt', 'label': 'Altitude (m)', 'kind': 'int',
     'min': 0, 'max': 10000, 'labelKey': 'AltitudeM'},
    {'attr': 'defloctzauto', 'label': 'Auto DST/TZ', 'kind': 'bool', 'labelKey': 'AutoDstTz'},
    {'attr': 'deflocplus', 'label': 'GMT +/-', 'kind': 'sign',
     'positive': '+', 'negative': '-'},
    {'attr': 'defloczhour', 'label': 'Zone (hour)', 'kind': 'int',
     'min': 0, 'max': 12, 'labelKey': 'ZoneHour'},
    {'attr': 'defloczminute', 'label': 'Zone (min)', 'kind': 'int',
     'min': 0, 'max': 59, 'labelKey': 'ZoneMin'},
    {'attr': 'deflocdst', 'label': 'Daylight saving', 'kind': 'bool', 'labelKey': 'Daylight'},
    {'attr': 'defloctzid', 'label': 'Timezone id', 'kind': 'text', 'labelKey': 'TimezoneId'},
)


def _rgb(value: Any) -> Optional[list]:
    try:
        r, g, b = (int(c) for c in tuple(value)[:3])
    except Exception:
        return None
    return [max(0, min(255, r)), max(0, min(255, g)), max(0, min(255, b))]


def _coerce_rgb(value: Any) -> Optional[tuple]:
    rgb = _rgb(value)
    return tuple(rgb) if rgb is not None else None


def _rgb_or(value: Any, fallback: tuple[int, int, int]) -> tuple[int, int, int]:
    rgb = _coerce_rgb(value)
    return rgb if rgb is not None else fallback


def _unit_interval(value: Any, fallback: float = 0.2) -> float:
    try:
        normalized = float(value)
    except (TypeError, ValueError):
        normalized = fallback
    if normalized != normalized:
        normalized = fallback
    return min(1.0, max(0.0, normalized))


def _css_rgb(value: tuple[int, int, int]) -> str:
    return f'rgb({value[0]} {value[1]} {value[2]})'


def _mix_rgb(a: tuple[int, int, int], b: tuple[int, int, int], t: float) -> tuple[int, int, int]:
    return (
        round(a[0] + (b[0] - a[0]) * t),
        round(a[1] + (b[1] - a[1]) * t),
        round(a[2] + (b[2] - a[2]) * t),
    )


_PROFILE_BODY_COLOR_ROLES = (
    ('chart.color.body.sun', '--morinus-body-sun', 0),
    ('chart.color.body.moon', '--morinus-body-moon', 1),
    ('chart.color.body.mercury', '--morinus-body-mercury', 2),
    ('chart.color.body.venus', '--morinus-body-venus', 3),
    ('chart.color.body.mars', '--morinus-body-mars', 4),
    ('chart.color.body.jupiter', '--morinus-body-jupiter', 5),
    ('chart.color.body.saturn', '--morinus-body-saturn', 6),
    ('chart.color.body.uranus', '--morinus-body-uranus', 7),
    ('chart.color.body.neptune', '--morinus-body-neptune', 8),
    ('chart.color.body.pluto', '--morinus-body-pluto', 9),
    ('chart.color.body.nodes', '--morinus-body-nodes', 10),
    ('chart.color.body.fortune', '--morinus-body-fortune', 11),
    ('chart.color.body.chiron', '--morinus-body-chiron', 12),
)

_PROFILE_ASPECT_COLOR_ROLES = (
    ('chart.color.aspect.conjunction', '--morinus-aspect-conjunction', 0),
    ('chart.color.aspect.semisextile', '--morinus-aspect-semisextile', 1),
    ('chart.color.aspect.semisquare', '--morinus-aspect-semisquare', 2),
    ('chart.color.aspect.sextile', '--morinus-aspect-sextile', 3),
    ('chart.color.aspect.quintile', '--morinus-aspect-quintile', 4),
    ('chart.color.aspect.square', '--morinus-aspect-square', 5),
    ('chart.color.aspect.trine', '--morinus-aspect-trine', 6),
    ('chart.color.aspect.sesquisquare', '--morinus-aspect-sesquisquare', 7),
    ('chart.color.aspect.biquintile', '--morinus-aspect-biquintile', 8),
    ('chart.color.aspect.quincunx', '--morinus-aspect-quincunx', 9),
    ('chart.color.aspect.opposition', '--morinus-aspect-opposition', 10),
    ('chart.color.aspect.septile', '--morinus-aspect-septile', 11),
    ('chart.color.aspect.parallel', '--morinus-aspect-parallel', 12),
    ('chart.color.aspect.contraparallel', '--morinus-aspect-contraparallel', 13),
)

_PROFILE_ELEMENT_COLOR_ROLES = (
    ('chart.color.element.fire', '--morinus-element-fire', 'clrsignelementfire'),
    ('chart.color.element.earth', '--morinus-element-earth', 'clrsignelementearth'),
    ('chart.color.element.air', '--morinus-element-air', 'clrsignelementair'),
    ('chart.color.element.water', '--morinus-element-water', 'clrsignelementwater'),
)


_PROFILE_CHART_BASE_ATTRS = {
    'chart.color.background': 'clrbackground',
    'chart.color.textBright': 'clrtexts',
    'chart.color.frame': 'clrframe',
    'chart.color.signs': 'clrsigns',
    'chart.color.angles': 'clrAscMC',
    'chart.color.houses': 'clrhouses',
    'chart.color.houseNumbers': 'clrhousenumbers',
    'chart.color.positions': 'clrpositions',
    'chart.color.peregrine': 'clrperegrin',
    'chart.color.dignity.domicile': 'clrdomicil',
    'chart.color.dignity.exile': 'clrexil',
    'chart.color.dignity.exaltation': 'clrexal',
    'chart.color.dignity.fall': 'clrcasus',
    'chart.color.element.fire': 'clrsignelementfire',
    'chart.color.element.earth': 'clrsignelementearth',
    'chart.color.element.air': 'clrsignelementair',
    'chart.color.element.water': 'clrsignelementwater',
}

_PROFILE_APP_BASE_ATTRS = {
    'app.color.background': 'clrappbackground',
    'app.color.textPrimary': 'clrapptexts',
    'app.color.surface': 'clrsidebar',
    'app.sidebar.foreground': 'clrsidebartext',
}

_PROFILE_CHART_BASE_EXTRA_ATTRS = (
    'clrtable',
    'clrindividual',
    'clraspect',
    # These switches are part of the palette contract, not geometry. Without
    # them a saved system-theme profile inherits the previously selected
    # theme's colour mode (for example Daylight's per-body colours).
    'useplanetcolors',
    'usezodiacelementcolors',
    'usezodiacelementfieldcolors',
    'zodiacelementfieldopacity',
)


def _effective_body_color_list(options) -> list[tuple[int, int, int]]:
    fallback = _rgb_or(
        getattr(options, 'clrperegrin', None),
        _rgb_or(getattr(options, 'clrtexts', None), (205, 205, 209)),
    )
    result = []
    for value in list(getattr(options, 'clrindividual', ()) or ())[:13]:
        result.append(_rgb_or(value, fallback))
    while len(result) < 13:
        result.append(fallback)
    return result


def _effective_aspect_color_list(options) -> list[tuple[int, int, int]]:
    text_fallback = _rgb_or(getattr(options, 'clrtexts', None), (205, 205, 209))
    frame_fallback = _rgb_or(getattr(options, 'clrframe', None), text_fallback)
    result = []
    for value in list(getattr(options, 'clraspect', ()) or ())[:14]:
        fallback = frame_fallback if len(result) == 13 else text_fallback
        result.append(_rgb_or(value, fallback))
    while len(result) < 12:
        result.append(text_fallback)
    if len(result) < 13:
        result.append(text_fallback)
    if len(result) < 14:
        result.append(frame_fallback)
    return result


def _profile_indexed_color_overrides(
    explicit: dict,
    roles,
) -> dict[int, tuple[int, int, int]]:
    result = {}
    for semantic_id, _css_var, index in roles:
        if semantic_id not in explicit:
            continue
        rgb = _coerce_rgb(explicit[semantic_id])
        if rgb is not None:
            result[index] = rgb
    return result


def _style_profile_base_values(opts, profile: Optional[dict]) -> tuple[dict, bool, bool]:
    """Resolve a profile base as a non-mutating effective palette layer.

    A named style profile must never rewrite the user's underlying options.
    Scope controls which half of a legacy preset participates: an app profile
    cannot recolor charts, and a chart profile cannot recolor app chrome.
    """
    base_preset_id = (profile or {}).get('basePresetId')
    scope = (profile or {}).get('scope')
    legacy_values = _LEGACY_STYLE_PROFILE_BASE_PRESETS.get(base_preset_id)
    if legacy_values is not None:
        values = copy.deepcopy(legacy_values)
    elif base_preset_id in PALETTE_PRESET_NAMES:
        values = _resolve_palette_preset_values(opts, base_preset_id)
    else:
        return {}, False, False
    return values, scope in ('app', 'combined'), scope in ('chart', 'combined')


def _profile_base_chart_semantic_overrides(opts, profile: Optional[dict]) -> dict[str, list[int]]:
    values, _, use_chart_base = _style_profile_base_values(opts, profile)
    if not use_chart_base:
        return {}
    result: dict[str, list[int]] = {}
    for semantic_id, attr in _PROFILE_CHART_BASE_ATTRS.items():
        rgb = _rgb(values.get(attr))
        if rgb is not None:
            result[semantic_id] = rgb
    base_only_profile = {
        'scope': (profile or {}).get('scope'),
        'basePresetId': (profile or {}).get('basePresetId'),
        'overrides': {},
    }
    effective_base = _effective_style_chart_options(opts, base_only_profile)
    bodies = _effective_body_color_list(effective_base)
    aspects = _effective_aspect_color_list(effective_base)
    for semantic_id, _css_var, index in _PROFILE_BODY_COLOR_ROLES:
        result[semantic_id] = list(bodies[index])
    for semantic_id, _css_var, index in _PROFILE_ASPECT_COLOR_ROLES:
        result[semantic_id] = list(aspects[index])
    return result


def _profile_base_app_semantic_overrides(opts, profile: Optional[dict]) -> dict[str, list[int]]:
    values, use_app_base, _ = _style_profile_base_values(opts, profile)
    if not use_app_base:
        return {}
    result: dict[str, list[int]] = {}
    for semantic_id, attr in _PROFILE_APP_BASE_ATTRS.items():
        rgb = _rgb(values.get(attr))
        if rgb is not None:
            result[semantic_id] = rgb
    return result


def _profile_color_beneath(semantic_id: str, beneath) -> Optional[tuple]:
    """The colour a token carries underneath the profile's own overrides.

    A reference may name a token the profile does not override, in which case
    the colour it lands on is whatever the options and the chart base already
    say. Reading it here is what makes "same as the planet glyphs" keep meaning
    the planet glyphs rather than only the ones the profile happens to repaint.
    """
    attr = _PROFILE_CHART_BASE_ATTRS.get(semantic_id)
    if attr is not None:
        return _coerce_rgb(getattr(beneath, attr, None))
    for role_id, _css_var, index in _PROFILE_BODY_COLOR_ROLES:
        if role_id == semantic_id:
            return _effective_body_color_list(beneath)[index]
    for role_id, _css_var, index in _PROFILE_ASPECT_COLOR_ROLES:
        if role_id == semantic_id:
            return _effective_aspect_color_list(beneath)[index]
    for role_id, _css_var, element_attr in _PROFILE_ELEMENT_COLOR_ROLES:
        if role_id == semantic_id:
            return _coerce_rgb(getattr(beneath, element_attr, None))
    return None


def _resolved_alias_rgb(semantic_id: str, explicit: dict, beneath) -> Optional[tuple]:
    seen = {semantic_id}
    current = explicit.get(semantic_id)
    while True:
        target = color_alias_target(current)
        if target is None:
            return _coerce_rgb(current)
        if target in seen:
            return None
        seen.add(target)
        if target in explicit:
            current = explicit[target]
            continue
        return _profile_color_beneath(target, beneath)


def _flatten_profile_color_aliases(explicit: dict, beneath) -> dict:
    """Replace every colour reference with the colour it lands on.

    Done once, at the door into the retained Python renderers, so nothing
    downstream has to know references exist. A reference that resolves to
    nothing is dropped rather than passed on: leaving it in would hand a brace
    string to a painter, and dropping it lands the token on the value it would
    have had anyway.
    """
    resolved = dict(explicit)
    for semantic_id, value in explicit.items():
        if color_alias_target(value) is None:
            continue
        rgb = _resolved_alias_rgb(semantic_id, explicit, beneath)
        if rgb is None:
            resolved.pop(semantic_id, None)
        else:
            resolved[semantic_id] = list(rgb)
    return resolved


def _effective_style_chart_options(opts, profile: Optional[dict]):
    """Copy chart color state through the active profile without persistence.

    Retained Python renderers (Astrocart and PNG/PDF GraphChart) cannot consume
    CSS. They receive this shallow options adapter, including a chart-scoped
    base preset's individual/aspect/element arrays and final explicit semantic
    chart-color overrides. Calculation and display-option fields are untouched.
    """
    base_values, _, use_chart_base = _style_profile_base_values(opts, profile)
    typed_overrides = (profile or {}).get('overrides')
    explicit = typed_overrides if isinstance(typed_overrides, dict) else {}
    if any(color_alias_target(value) is not None for value in explicit.values()):
        # References resolve against the layer beneath this profile, so the
        # chart base is applied before they are followed and never after.
        beneath = copy.copy(opts)
        if use_chart_base:
            for attr in (*_PROFILE_CHART_BASE_ATTRS.values(), *_PROFILE_CHART_BASE_EXTRA_ATTRS):
                if attr in base_values:
                    setattr(beneath, attr, copy.deepcopy(base_values[attr]))
        explicit = _flatten_profile_color_aliases(explicit, beneath)
    semantic_overrides = {
        attr: explicit[semantic_id]
        for semantic_id, attr in _PROFILE_CHART_BASE_ATTRS.items()
        if semantic_id in explicit
    }
    body_overrides = _profile_indexed_color_overrides(explicit, _PROFILE_BODY_COLOR_ROLES)
    aspect_overrides = _profile_indexed_color_overrides(explicit, _PROFILE_ASPECT_COLOR_ROLES)
    if not use_chart_base and not semantic_overrides and not body_overrides and not aspect_overrides:
        return opts
    resolved = copy.copy(opts)
    if use_chart_base:
        for attr in (*_PROFILE_CHART_BASE_ATTRS.values(), *_PROFILE_CHART_BASE_EXTRA_ATTRS):
            if attr in base_values:
                setattr(resolved, attr, copy.deepcopy(base_values[attr]))
    for attr, value in semantic_overrides.items():
        rgb = _coerce_rgb(value)
        if rgb is not None:
            setattr(resolved, attr, rgb)
    if use_chart_base or body_overrides:
        body_colors = _effective_body_color_list(resolved)
        for index, rgb in body_overrides.items():
            body_colors[index] = rgb
        resolved.clrindividual = body_colors
    if use_chart_base or aspect_overrides:
        aspect_colors = _effective_aspect_color_list(resolved)
        for index, rgb in aspect_overrides.items():
            aspect_colors[index] = rgb
        resolved.clraspect = aspect_colors
    # Settings edits made after theme activation are a separate, saved palette
    # layer. Keep the portable theme unchanged and give Python renderers the
    # same effective colors as the live wheel.
    for attr in _settings_color_override_attrs(opts):
        setattr(resolved, attr, copy.deepcopy(getattr(opts, attr)))
    # Match the frontend's zodiac mode: the theme supplies colors, while the
    # current Settings choice decides whether sign glyphs use element colors.
    resolved.usezodiacelementcolors = bool(getattr(opts, 'usezodiacelementcolors', False))
    return resolved


def _profile_chart_data_overrides(opts, profile: Optional[dict]) -> dict[str, Any]:
    """Non-scalar palette data needed to beat retained frontend snapshots."""
    _, _, use_chart_base = _style_profile_base_values(opts, profile)
    typed_overrides = (profile or {}).get('overrides')
    explicit = typed_overrides if isinstance(typed_overrides, dict) else {}
    body_requested = use_chart_base or any(
        semantic_id in explicit for semantic_id, _css_var, _index in _PROFILE_BODY_COLOR_ROLES
    )
    aspect_requested = use_chart_base or any(
        semantic_id in explicit for semantic_id, _css_var, _index in _PROFILE_ASPECT_COLOR_ROLES
    )
    sign_requested = (
        use_chart_base
        or 'chart.color.signs' in explicit
        or any(semantic_id in explicit for semantic_id, _css_var, _attr in _PROFILE_ELEMENT_COLOR_ROLES)
    )
    result: dict[str, Any] = {
        'blendMinorDignities': bool(getattr(opts, 'blendminordignities', False)),
        'showDignityGlyphs': bool(getattr(opts, 'showdignityglyphs', False)),
        'showTermGlyphs': bool(getattr(opts, 'showtermglyphs', False)),
        'usePlanetColorsForSubdivisions': bool(getattr(opts, 'useplanetcolorsforsubdivisions', True)),
        'showFaceGlyphs': bool(getattr(opts, 'showfaceglyphs', False)),
        'useZodiacElementColors': bool(getattr(opts, 'usezodiacelementcolors', False)),
    }
    if not body_requested and not aspect_requested and not sign_requested:
        return result
    effective = _effective_style_chart_options(opts, profile)

    if use_chart_base:
        result['usePlanetColors'] = bool(getattr(effective, 'useplanetcolors', False))
    if body_requested:
        result['planets'] = [_css_rgb(value) for value in _effective_body_color_list(effective)]
    if aspect_requested:
        result['aspects'] = [_css_rgb(value) for value in _effective_aspect_color_list(effective)]

    # The Settings switch is the user's current display intent. A style
    # profile supplies the four colors, but its saved base preset must not
    # silently turn element-colored glyphs back on after Settings turns them off.
    if sign_requested and result['useZodiacElementColors']:
        element_colors = [
            _css_rgb(_rgb_or(getattr(effective, attr, None), (255, 255, 255)))
            for _semantic_id, _css_var, attr in _PROFILE_ELEMENT_COLOR_ROLES
        ]
        result['signColors'] = [element_colors[index % 4] for index in range(12)]
    elif sign_requested:
        sign_color = _css_rgb(_rgb_or(getattr(effective, 'clrsigns', None), (255, 255, 255)))
        result['signColors'] = [sign_color] * 12
    return result


def _relative_luminance(rgb: tuple[int, int, int]) -> float:
    def channel(v: int) -> float:
        c = v / 255.0
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4

    r, g, b = rgb
    return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b)


def _style_signal_color(opts, active_profile: Optional[dict] = None) -> tuple[int, int, int]:
    """Resolve the attention role shared by app chrome and map overlays."""
    profile = active_profile or {}
    authored = _coerce_rgb(profile.get('overrides', {}).get('app.color.signal'))
    if authored is not None:
        return authored
    name = (_style_lab_system_preset_name(profile)
            or profile.get('basePresetId') or _current_palette_preset_name(opts))
    if name in THEME_SIGNAL_COLORS:
        return THEME_SIGNAL_COLORS[name]
    # Auto and unbased custom palettes still get an explicit chromatic signal.
    background = _rgb_or(getattr(opts, 'clrappbackground', None), (35, 36, 40))
    dark = _system_is_dark() if name == _SYSTEM_AUTO_NAME else _relative_luminance(background) < 0.5
    return THEME_SIGNAL_COLORS['Midnight' if dark else 'Daylight']


def _theme_option_rgb(opts, base_values: dict, settings_colors, attr: str,
                      fallback: tuple[int, int, int], use_base: bool) -> tuple[int, int, int]:
    source = (base_values.get(attr) if use_base and attr in base_values and attr not in settings_colors
              else getattr(opts, attr, None))
    return _rgb_or(source, fallback)


def _theme_typed_rgb(opts, typed_overrides, settings_colors, semantic_id: str,
                     fallback: tuple[int, int, int]) -> tuple[int, int, int]:
    attr = _PROFILE_APP_BASE_ATTRS.get(semantic_id) or _PROFILE_CHART_BASE_ATTRS.get(semantic_id)
    if attr in settings_colors:
        return _rgb_or(getattr(opts, attr, None), fallback)
    value = typed_overrides.get(semantic_id) if isinstance(typed_overrides, dict) else None
    return _rgb_or(value, fallback)


def _theme_mode(opts, profile: Optional[dict]) -> str:
    """The ``mode`` of ``_theme_state_payload`` without building its tokens.

    The Settings theme list needs only light/dark for every saved profile;
    resolving each profile's full CSS contract made every options payload pay
    for all of them.
    """
    base_values, use_app_base, use_chart_base = _style_profile_base_values(opts, profile)
    settings_colors = _settings_color_override_attrs(opts)
    chart_bg = _theme_option_rgb(opts, base_values, settings_colors, 'clrbackground', (35, 36, 40), use_chart_base)
    app_bg = _theme_option_rgb(opts, base_values, settings_colors, 'clrappbackground', chart_bg, use_app_base)
    typed_overrides = (profile or {}).get('overrides', {})
    background = _theme_typed_rgb(opts, typed_overrides, settings_colors, 'app.color.background', app_bg)
    return 'dark' if _relative_luminance(background) < 0.5 else 'light'


def _theme_state_payload(opts, active_profile: Optional[dict] = None) -> dict:
    """Ready-to-apply web theme state derived once from options.py clr* fields.

    React consumes the semantic CSS-variable contract below; it does not know
    about wx option field names.
    """
    base_values, use_app_base, use_chart_base = _style_profile_base_values(opts, active_profile)
    settings_colors = _settings_color_override_attrs(opts)

    def option_rgb(attr: str, fallback: tuple[int, int, int], *, use_base: bool) -> tuple[int, int, int]:
        return _theme_option_rgb(opts, base_values, settings_colors, attr, fallback, use_base)

    chart_bg = option_rgb('clrbackground', (35, 36, 40), use_base=use_chart_base)
    chart_text = option_rgb('clrtexts', (255, 255, 255), use_base=use_chart_base)
    app_bg = option_rgb('clrappbackground', chart_bg, use_base=use_app_base)
    app_text = option_rgb('clrapptexts', chart_text, use_base=use_app_base)
    sidebar = option_rgb('clrsidebar', app_bg, use_base=use_app_base)
    sidebar_text = option_rgb('clrsidebartext', app_text, use_base=use_app_base)
    frame = option_rgb('clrframe', chart_text, use_base=use_chart_base)
    houses = option_rgb('clrhouses', (138, 139, 141), use_base=use_chart_base)
    table = option_rgb('clrtable', chart_bg, use_base=use_chart_base)
    explicit_app_tokens, explicit_chart_tokens = split_style_profile_css_overrides(active_profile)
    typed_overrides = (active_profile or {}).get('overrides', {})

    def typed_rgb(semantic_id: str, fallback: tuple[int, int, int]) -> tuple[int, int, int]:
        return _theme_typed_rgb(opts, typed_overrides, settings_colors, semantic_id, fallback)

    # Root app colors affect all derived semantics, so resolve their typed
    # overrides before calculating mode, muted text, borders, and accents.
    effective_app_bg = typed_rgb('app.color.background', app_bg)
    effective_app_text = typed_rgb('app.color.textPrimary', app_text)
    is_dark = _relative_luminance(effective_app_bg) < 0.5
    # Pane surface is theme data (app.color.surface), never inferred from the
    # theme's identity. Without an active profile, a palette that matches a
    # preset by value takes that preset's authored surface from the table.
    palette_name = _current_palette_preset_name(opts) if not active_profile else None
    authored_surface = (
        _coerce_rgb(typed_overrides.get('app.color.surface')) if isinstance(typed_overrides, dict) else None
    )
    if authored_surface is None and active_profile is None and palette_name in THEME_SURFACE_COLORS:
        authored_surface = THEME_SURFACE_COLORS[palette_name]
    # A theme whose surface is its own background keeps that relation when
    # Settings repaints only the background; a Settings surface still wins.
    theme_app_bg = (
        _coerce_rgb(typed_overrides.get('app.color.background')) if isinstance(typed_overrides, dict) else None
    )
    if theme_app_bg is None and use_app_base:
        theme_app_bg = _coerce_rgb(base_values.get('clrappbackground'))
    surface_follows_background = (
        'clrappbackground' in settings_colors
        and 'clrsidebar' not in settings_colors
        and authored_surface is not None
        and authored_surface == theme_app_bg
    )
    effective_sidebar = (
        effective_app_bg if surface_follows_background
        else typed_rgb('app.color.surface', authored_surface or sidebar)
    )
    toward_text = effective_app_text if is_dark else (0, 0, 0)
    surface_subtle = _mix_rgb(effective_sidebar, toward_text, 0.10 if is_dark else 0.06)
    accent = _mix_rgb(effective_sidebar, toward_text, 0.18 if is_dark else 0.11)
    border = _mix_rgb(effective_sidebar, toward_text, 0.20 if is_dark else 0.18)
    muted_text = _mix_rgb(effective_app_text, effective_app_bg, 0.34 if is_dark else 0.28)
    dim_text = _mix_rgb(effective_app_text, effective_app_bg, 0.50 if is_dark else 0.42)
    titlebar_text = _mix_rgb(effective_app_text, effective_app_bg, 0.16)

    text_font_stack = _web_text_font_stack(opts)
    glyph_sets, symbol_font_stack = glyph_set_service.glyph_sets_state(opts)
    app_tokens = {
        '--aries-font-ui': text_font_stack,
        '--aries-font-symbols': symbol_font_stack,
        '--font-ui': 'var(--aries-font-ui)',
        '--aries-text-primary': _css_rgb(effective_app_text),
        '--aries-text-muted': _css_rgb(muted_text),
        '--aries-text-dim': _css_rgb(dim_text),
        '--aries-sidebar-text': _css_rgb(sidebar_text),
        '--aries-background': _css_rgb(effective_app_bg),
        '--aries-surface': _css_rgb(effective_sidebar),
        '--aries-surface-subtle': _css_rgb(surface_subtle),
        '--aries-accent': _css_rgb(accent),
        '--aries-signal': _css_rgb(_style_signal_color(opts, active_profile)),
        '--aries-accent-foreground': 'var(--aries-text-primary)',
        '--aries-border-subtle': _css_rgb(border),
        '--aries-sidebar-background': 'var(--aries-surface)',
        '--aries-sidebar-accent-foreground': 'var(--aries-accent-foreground)',
        '--aries-titlebar-background': 'var(--aries-background)',
        '--aries-titlebar-text': _css_rgb(titlebar_text),
        '--aries-statusbar-background': 'var(--aries-background)',
        '--aries-panel-background': 'var(--aries-surface)',
        '--aries-panel-text': 'var(--aries-text-primary)',
        '--aries-overlay-background': 'var(--aries-surface)',
        '--aries-overlay-text': 'var(--aries-text-primary)',
        '--aries-popover-background': 'var(--aries-background)',
        '--aries-popover-text': 'var(--aries-text-primary)',
        '--aries-control-background': 'var(--aries-surface-subtle)',
        '--aries-control-text': 'var(--aries-text-primary)',
        '--aries-data-body-background': 'var(--aries-background)',
        '--aries-data-body-text': 'var(--aries-text-primary)',
        '--aries-data-header-background': 'var(--aries-surface)',
        '--aries-data-header-text': 'var(--aries-text-primary)',

        # Compatibility aliases are references, not a second concrete palette.
        # This keeps shadcn/Tailwind consumers synchronized with Aries semantic
        # tokens when a future profile or transient design preview overrides one.
        '--background': 'var(--aries-background)',
        '--foreground': 'var(--aries-text-primary)',
        '--card': 'var(--aries-panel-background)',
        '--card-foreground': 'var(--aries-panel-text)',
        '--popover': 'var(--aries-popover-background)',
        '--popover-foreground': 'var(--aries-popover-text)',
        '--primary': 'var(--aries-text-primary)',
        '--primary-foreground': 'var(--aries-surface)',
        '--secondary': 'var(--aries-accent)',
        '--secondary-foreground': 'var(--aries-accent-foreground)',
        '--muted': 'var(--aries-surface-subtle)',
        '--muted-foreground': 'var(--aries-text-dim)',
        '--accent': 'var(--aries-accent)',
        '--accent-foreground': 'var(--aries-accent-foreground)',
        '--destructive': 'var(--aries-destructive)',
        '--border': 'var(--aries-border-subtle)',
        '--input': 'var(--aries-border-subtle)',
        '--ring': 'var(--aries-text-muted)',

        '--sidebar': 'var(--aries-sidebar-background)',
        '--sidebar-foreground': 'var(--aries-sidebar-text)',
        '--sidebar-primary': 'var(--aries-text-primary)',
        '--sidebar-primary-foreground': 'var(--aries-surface)',
        '--sidebar-accent': 'var(--aries-accent)',
        '--sidebar-accent-foreground': 'var(--aries-sidebar-accent-foreground)',
        '--sidebar-border': 'var(--aries-border-subtle)',
        '--sidebar-ring': 'var(--aries-text-muted)',
    }
    chart_palette = {
        '--morinus-background': _css_rgb(chart_bg),
        '--morinus-text-bright': _css_rgb(chart_text),
        '--morinus-frame': _css_rgb(frame),
        '--morinus-signs': _css_rgb(option_rgb('clrsigns', frame, use_base=use_chart_base)),
        '--morinus-angles': _css_rgb(option_rgb('clrAscMC', frame, use_base=use_chart_base)),
        '--morinus-houses': _css_rgb(houses),
        '--morinus-housenums': _css_rgb(option_rgb('clrhousenumbers', houses, use_base=use_chart_base)),
        '--morinus-peregrin': _css_rgb(option_rgb('clrperegrin', frame, use_base=use_chart_base)),
        '--morinus-positions': _css_rgb(option_rgb('clrpositions', chart_text, use_base=use_chart_base)),
        '--morinus-table': _css_rgb(table),
        '--morinus-dignity-domicil': _css_rgb(option_rgb('clrdomicil', (2, 191, 2), use_base=use_chart_base)),
        '--morinus-dignity-exil': _css_rgb(
            option_rgb('clrexil', (255, 85, 75), use_base=use_chart_base)
        ),
        '--morinus-dignity-exal': _css_rgb(option_rgb('clrexal', (255, 215, 0), use_base=use_chart_base)),
        '--morinus-dignity-casus': _css_rgb(option_rgb('clrcasus', (205, 92, 92), use_base=use_chart_base)),
    }
    if use_chart_base:
        base_chart_options = _effective_style_chart_options(opts, {
            'scope': (active_profile or {}).get('scope'),
            'basePresetId': (active_profile or {}).get('basePresetId'),
            'overrides': {},
        })
    else:
        base_chart_options = opts
    body_colors = _effective_body_color_list(base_chart_options)
    aspect_colors = _effective_aspect_color_list(base_chart_options)
    for _semantic_id, css_var, index in _PROFILE_BODY_COLOR_ROLES:
        chart_palette[css_var] = _css_rgb(body_colors[index])
    for _semantic_id, css_var, index in _PROFILE_ASPECT_COLOR_ROLES:
        chart_palette[css_var] = _css_rgb(aspect_colors[index])
    for _semantic_id, css_var, attr in _PROFILE_ELEMENT_COLOR_ROLES:
        chart_palette[css_var] = _css_rgb(
            option_rgb(attr, frame, use_base=use_chart_base)
        )
    # A base preset participates in the active profile layer so it wins over a
    # retained chart snapshot, but it never mutates the saved options beneath
    # the profile. Explicit semantic overrides remain the final authority.
    profile_app_tokens = dict(app_tokens) if use_app_base else {}
    profile_chart_tokens = dict(chart_palette) if use_chart_base else {}
    profile_app_tokens.update(explicit_app_tokens)
    profile_chart_tokens.update(explicit_chart_tokens)
    app_tokens.update(explicit_app_tokens)
    chart_palette.update(explicit_chart_tokens)
    # A theme typeface is language-independent; the UI language's script face
    # joins it here so a theme never strips CJK coverage from the interface.
    for tokens in (app_tokens, profile_app_tokens):
        if '--aries-font-ui' in tokens:
            tokens['--aries-font-ui'] = _with_language_font(tokens['--aries-font-ui'], opts)
    app_tokens['--aries-font-table-mono'] = _table_mono_stack(app_tokens.get('--aries-font-ui', ''))
    # The glyph sets are an app option, never theme data: no profile token can
    # replace the composed symbol stack.
    app_tokens['--aries-font-symbols'] = symbol_font_stack
    if '--aries-font-symbols' in profile_app_tokens:
        profile_app_tokens['--aries-font-symbols'] = symbol_font_stack
    # The profile stays portable and unchanged. A color picked in Settings is
    # the final paint for that role until another theme/preset is selected.
    chart_setting_tokens = {**_CHART_TOKEN_TO_PALETTE_ATTR, '--morinus-text-bright': 'clrtexts'}
    for css_var, attr in chart_setting_tokens.items():
        if attr in settings_colors:
            chart_palette[css_var] = profile_chart_tokens[css_var] = _css_rgb(getattr(opts, attr))
    for roles, attr in ((_PROFILE_BODY_COLOR_ROLES, 'clrindividual'),
                        (_PROFILE_ASPECT_COLOR_ROLES, 'clraspect')):
        if attr in settings_colors:
            colors = getattr(opts, attr)
            for _semantic_id, css_var, index in roles:
                if index < len(colors):
                    chart_palette[css_var] = profile_chart_tokens[css_var] = _css_rgb(colors[index])
    app_setting_tokens = {
        'clrappbackground': '--aries-background',
        'clrapptexts': '--aries-text-primary',
        'clrsidebar': '--aries-surface',
        'clrsidebartext': '--aries-sidebar-text',
    }
    for attr, css_var in app_setting_tokens.items():
        if attr in settings_colors:
            app_tokens[css_var] = profile_app_tokens[css_var] = _css_rgb(getattr(opts, attr))
    if surface_follows_background:
        # The explicit surface token above still names the theme's own
        # background; paint the background Settings chose instead.
        app_tokens['--aries-surface'] = _css_rgb(effective_sidebar)
        if '--aries-surface' in profile_app_tokens:
            profile_app_tokens['--aries-surface'] = app_tokens['--aries-surface']
    active_profile_summary = None
    from .display_palette import minor_dignity_color

    effective_colors = _effective_style_chart_options(opts, active_profile)
    for count in (1, 2, 3):
        chart_palette[f'--morinus-minor-dignity-{count}'] = _css_rgb(
            minor_dignity_color(effective_colors, count)
        )
    if active_profile:
        active_profile_summary = {
            key: active_profile.get(key)
            for key in ('id', 'name', 'scope', 'basePresetId', 'contentHash')
        }
    builtin_preset_name = _style_lab_system_preset_name(active_profile)
    return {
        'activePreset': (
            builtin_preset_name
            if builtin_preset_name is not None
            else _style_profile_theme_name(str(active_profile['id']))
            if active_profile
            else palette_name
        ),
        'mode': 'dark' if is_dark else 'light',
        'presentationCursor': bool(getattr(opts, 'presentation_cursor', False)),
        'inspectorTextSize': (
            getattr(opts, 'inspector_text_size', 'normal')
            if getattr(opts, 'inspector_text_size', 'normal') in ('normal', 'larger', 'extra-large')
            else 'normal'
        ),
        'inspectorSpeculumPrecision': _inspector_speculum_precision(opts),
        'tableFont': _table_font(opts),
        # The shared rectification step (seconds): PD strip and Graphic Ephemeris Rect.
        'rectificationStepSeconds': _rectification_step_seconds(opts),
        'appTokens': app_tokens,
        # The Settings typeface a theme without its own face inherits, before
        # the UI language's script face is added (that is effective-only).
        'uiTypefaceDefault': _font_profile_stack(getattr(opts, 'fontfamily', None)),
        # App-wide glyph sets per kind (Chart Style > Application > Glyphs).
        'glyphSets': glyph_sets,
        'chartPalette': chart_palette,
        'activeProfile': active_profile_summary,
        'profileOverrides': {
            'appTokens': profile_app_tokens,
            'chartPalette': profile_chart_tokens,
            'chartData': _profile_chart_data_overrides(opts, active_profile),
            'wheelAuthoring': _resolved_authoring_color_aliases(
                copy.deepcopy((active_profile or {}).get('authoringOverrides') or {}),
                chart_palette,
            ),
            'wheelColorRoleAliases': {
                semantic_id: css_var
                for semantic_id, value in ((active_profile or {}).get('authoringOverrides') or {}).items()
                if (role := authoring_color_alias_target(value))
                if (css_var := _profile_color_role_css_vars().get(role))
            },
            'appAuthoring': copy.deepcopy(
                (active_profile or {}).get('appAuthoringOverrides') or {}
            ),
        },
    }


def _profile_color_role_css_vars() -> dict:
    """Which chart CSS token each colour role publishes itself as.

    Built on first use rather than at import: the structural half is derived
    from the reverse map defined further down this module, and deriving it
    keeps one direction authoritative instead of two lists that can drift.
    """
    global _PROFILE_COLOR_ROLE_CSS_VARS_CACHE
    if _PROFILE_COLOR_ROLE_CSS_VARS_CACHE is None:
        attr_to_css = {
            attr: css_var
            for css_var, attr in _CHART_TOKEN_TO_PALETTE_ATTR.items()
        }
        mapping = {
            semantic_id: css_var
            for semantic_id, css_var, _index in _PROFILE_BODY_COLOR_ROLES
        }
        mapping.update({
            semantic_id: css_var
            for semantic_id, css_var, _index in _PROFILE_ASPECT_COLOR_ROLES
        })
        mapping.update({
            semantic_id: css_var
            for semantic_id, css_var, _attr in _PROFILE_ELEMENT_COLOR_ROLES
        })
        for semantic_id, attr in _PROFILE_CHART_BASE_ATTRS.items():
            css_var = attr_to_css.get(attr)
            if css_var is not None:
                mapping.setdefault(semantic_id, css_var)
        mapping.setdefault('chart.color.textBright', '--morinus-text-bright')
        _PROFILE_COLOR_ROLE_CSS_VARS_CACHE = mapping
    return _PROFILE_COLOR_ROLE_CSS_VARS_CACHE


_PROFILE_COLOR_ROLE_CSS_VARS_CACHE = None


def _resolved_authoring_color_aliases(authoring: dict, chart_palette: dict) -> dict:
    """Replace each class colour that follows a role with the role's colour.

    A saved profile reaches the wheel through this payload with the editor
    closed, so a reference has to be gone by the time it arrives: the renderer
    receives colours, and only the profile on disk remembers that one of them is
    tied to a role. `chart_palette` is the finished palette, base and explicit
    overrides already applied, so a class lands on the colour the role really
    carries in this theme.
    """
    css_vars = _profile_color_role_css_vars()
    resolved = {}
    for semantic_id, value in authoring.items():
        alias = authoring_color_alias_target(value)
        if alias is None:
            resolved[semantic_id] = value
            continue
        css_var = css_vars.get(alias)
        rgb = _rgb_from_css_token(chart_palette.get(css_var)) if css_var else None
        # A role with no colour in this theme leaves the class unauthored,
        # which paints it the way it would paint with no override at all.
        if rgb is not None:
            resolved[semantic_id] = list(rgb)
    return resolved


def _theme_payload_hash(payload: dict) -> str:
    body = json.dumps(payload, sort_keys=True, separators=(',', ':'))
    return hashlib.sha256(body.encode('utf-8')).hexdigest()[:16]


def _system_is_dark() -> bool:
    """wx-free best effort for colorsdlg's theme.system_is_dark()."""
    if sys.platform == 'win32':
        return _windows_apps_use_dark_theme()
    if sys.platform != 'darwin':
        # `defaults` is macOS-only; elsewhere this would only spawn a failure.
        return False
    try:
        proc = subprocess.run(
            ['defaults', 'read', '-g', 'AppleInterfaceStyle'],
            check=False,
            capture_output=True,
            text=True,
            encoding='utf-8',
            errors='replace',
            timeout=0.5,
        )
        return proc.returncode == 0 and proc.stdout.strip().lower() == 'dark'
    except Exception:
        return False


_WINDOWS_PERSONALIZE_KEY = r'Software\Microsoft\Windows\CurrentVersion\Themes\Personalize'


def _windows_apps_use_dark_theme() -> bool:
    """Windows "Choose your app mode": AppsUseLightTheme = 0 means dark.

    A missing value (Windows 10 before 1809, policy-stripped profiles) means
    light, the Windows default."""
    try:
        import winreg

        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, _WINDOWS_PERSONALIZE_KEY) as key:
            value, _kind = winreg.QueryValueEx(key, 'AppsUseLightTheme')
        return int(value) == 0
    except Exception:
        return False


def _normalize_clrindividual(opts, values: Any) -> list:
    if hasattr(opts, '_normalize_clrindividual'):
        try:
            return list(opts._normalize_clrindividual(values))
        except Exception:
            pass
    return [tuple(v) for v in (values or [])]


def _coerce_rgb_list(values: Any, fallback: list | tuple, expected: Optional[int] = None) -> list:
    fallback_values = [tuple(v) for v in fallback]
    count = expected if expected is not None else len(fallback_values)
    source = list(values) if isinstance(values, (list, tuple)) else []
    out = []
    for i in range(count):
        fallback_rgb = fallback_values[i] if i < len(fallback_values) else fallback_values[-1]
        rgb = _coerce_rgb(source[i]) if i < len(source) else None
        out.append(rgb if rgb is not None else fallback_rgb)
    return out


def _bool_or(value: Any, fallback: bool) -> bool:
    return value if isinstance(value, bool) else fallback


def _resolve_palette_preset_values(opts, name: str) -> dict:
    if name == _SYSTEM_AUTO_NAME:
        return dict(_CURRENT_COLOR_NIGHT_PRESET if _system_is_dark() else _CURRENT_COLOR_DAY_PRESET)
    if name == _MY_COLORS_NAME:
        if hasattr(opts, 'get_custom_color_preset'):
            return dict(opts.get_custom_color_preset())
        return _capture_palette_state(opts)
    if name == 'Midnight':
        return dict(_CURRENT_COLOR_NIGHT_PRESET)
    if name == 'Daylight':
        return dict(_CURRENT_COLOR_DAY_PRESET)
    if name == NASA_ATLAS_PRESET_NAME:
        return dict(_CURRENT_COLOR_DAY_PRESET)
    if name == SUSAN_MILLER_PRESET_NAME:
        return dict(_CURRENT_COLOR_DAY_PRESET)
    if name == 'Diurnal':
        return dict(_DIURNAL_PRESET)
    if name == 'Classic Morinus':
        return dict(_CLASSIC_MORINUS_PRESET)
    if name == 'Taurus':
        return dict(_TAURUS_PRESET)
    if name == 'Nocturne':
        return dict(_NOCTURNE_PRESET)
    if name == 'Sirius':
        return dict(_SIRIUS_PRESET)
    profile = builtin_style_profile(name)
    if profile and profile.get('basePresetId') and profile['basePresetId'] != name:
        return _resolve_palette_preset_values(opts, profile['basePresetId'])
    raise ValueError(f'unknown palette preset: {name!r}')


def _capture_palette_state(opts) -> dict:
    state = {'follow_os_theme': bool(getattr(opts, 'follow_os_theme', True))}
    for attr in _PALETTE_ATTR_NAMES:
        state[attr] = getattr(opts, attr, None)
    state['usezodiacelementcolors'] = bool(getattr(opts, 'usezodiacelementcolors', False))
    state['usezodiacelementfieldcolors'] = bool(
        getattr(opts, 'usezodiacelementfieldcolors', False)
    )
    state['zodiacelementfieldopacity'] = _unit_interval(
        getattr(opts, 'zodiacelementfieldopacity', 0.2)
    )
    state['clrindividual'] = list(getattr(opts, 'clrindividual', []) or [])
    state['clraspect'] = list(getattr(opts, 'clraspect', []) or [])
    state['useplanetcolors'] = bool(getattr(opts, 'useplanetcolors', False))
    state['blendminordignities'] = bool(getattr(opts, 'blendminordignities', False))
    state['showdignityglyphs'] = bool(getattr(opts, 'showdignityglyphs', False))
    state['showtermglyphs'] = bool(getattr(opts, 'showtermglyphs', False))
    state['useplanetcolorsforsubdivisions'] = bool(getattr(opts, 'useplanetcolorsforsubdivisions', True))
    state['showfaceglyphs'] = bool(getattr(opts, 'showfaceglyphs', False))
    return state


def _factory_default_palette_state(opts) -> dict:
    # Factory/user colors.opt may be older than the current saved layout. Treat
    # def_* values as untrusted here so Restore Default never installs shifted
    # fields such as a bool in an RGB slot.
    shifted_tail = not isinstance(getattr(opts, 'def_usezodiacelementcolors', None), bool)
    state = {}
    for attr in _PALETTE_ATTR_NAMES:
        fallback = _CURRENT_COLOR_NIGHT_PRESET.get(attr, (0, 0, 0))
        if shifted_tail and attr in _ZODIAC_ELEMENT_DEFAULTS:
            state[attr] = _ZODIAC_ELEMENT_DEFAULTS[attr]
            continue
        state[attr] = _rgb_or(getattr(opts, f'def_{attr}', None), fallback)
    state['usezodiacelementcolors'] = _bool_or(
        getattr(opts, 'def_usezodiacelementcolors', None),
        False,
    )
    state['usezodiacelementfieldcolors'] = _bool_or(
        getattr(opts, 'def_usezodiacelementfieldcolors', None),
        False,
    )
    state['zodiacelementfieldopacity'] = _unit_interval(
        getattr(opts, 'def_zodiacelementfieldopacity', None),
        0.2,
    )
    state['clrindividual'] = _normalize_clrindividual(
        opts,
        _coerce_rgb_list(
            getattr(opts, 'def_clrindividual', None),
            _CURRENT_COLOR_NIGHT_PRESET['clrindividual'],
        ),
    )
    state['clraspect'] = _coerce_rgb_list(
        getattr(opts, 'def_clraspect', None),
        _DARK_THEME_ASPECTS,
        expected=len(_DARK_THEME_ASPECTS),
    )
    state['useplanetcolors'] = _bool_or(
        getattr(opts, 'def_useplanetcolors', None),
        False,
    )
    state['blendminordignities'] = bool(getattr(opts, 'def_blendminordignities', False))
    state['showdignityglyphs'] = bool(getattr(opts, 'def_showdignityglyphs', False))
    state['showtermglyphs'] = bool(getattr(opts, 'def_showtermglyphs', False))
    state['useplanetcolorsforsubdivisions'] = bool(getattr(opts, 'def_useplanetcolorsforsubdivisions', True))
    state['showfaceglyphs'] = bool(getattr(opts, 'def_showfaceglyphs', False))
    return state


def _preset_identity_snapshot(state: dict) -> dict:
    snap = dict(state or {})
    snap.pop(_SETTINGS_COLOR_OVERRIDES_KEY, None)
    snap.pop('usemacsystemcolors', None)
    snap.pop('usezodiacelementcolors', None)
    snap.pop('usezodiacelementfieldcolors', None)
    snap.pop('zodiacelementfieldopacity', None)
    snap.pop('follow_os_theme', None)
    snap.pop('blendminordignities', None)
    snap.pop('showdignityglyphs', None)
    snap.pop('showtermglyphs', None)
    snap.pop('useplanetcolorsforsubdivisions', None)
    snap.pop('showfaceglyphs', None)
    return snap


def _current_palette_preset_name(opts) -> str:
    if bool(getattr(opts, 'follow_os_theme', True)):
        return _SYSTEM_AUTO_NAME
    current = _preset_identity_snapshot(_capture_palette_state(opts))
    for name in ('Midnight', 'Daylight', 'Diurnal', 'Classic Morinus', 'Taurus', 'Nocturne', 'Sirius'):
        if current == _preset_identity_snapshot(_resolve_palette_preset_values(opts, name)):
            return name
    if hasattr(opts, 'get_custom_color_preset'):
        if current == _preset_identity_snapshot(opts.get_custom_color_preset()):
            return _MY_COLORS_NAME
    return _MY_COLORS_NAME


def _set_color_list_attr(opts, attr: str, values: Any) -> bool:
    coerced = [_coerce_rgb(v) for v in (values or [])]
    if not coerced or any(v is None for v in coerced):
        return False
    normalized = _normalize_clrindividual(opts, coerced) if attr == 'clrindividual' else list(coerced)
    existing = getattr(opts, attr, None)
    if isinstance(existing, list):
        if list(existing) == list(normalized):
            return False
        existing[:] = normalized
    else:
        if list(existing or []) == list(normalized):
            return False
        setattr(opts, attr, normalized)
    return True


# Reverse of the ``chart_palette`` construction above: which saved colour
# option each chart CSS token corresponds to. A Style Lab theme carries its
# palette as CSS tokens, and Settings stores RGB option attributes, so applying
# such a theme needs this direction to write Settings the way a built-in preset
# does.
_CHART_TOKEN_TO_PALETTE_ATTR = {
    '--morinus-background': 'clrbackground',
    '--morinus-frame': 'clrframe',
    '--morinus-signs': 'clrsigns',
    '--morinus-angles': 'clrAscMC',
    '--morinus-houses': 'clrhouses',
    '--morinus-housenums': 'clrhousenumbers',
    '--morinus-peregrin': 'clrperegrin',
    '--morinus-positions': 'clrpositions',
    '--morinus-table': 'clrtable',
    '--morinus-dignity-domicil': 'clrdomicil',
    '--morinus-dignity-exil': 'clrexil',
    '--morinus-dignity-exal': 'clrexal',
    '--morinus-dignity-casus': 'clrcasus',
    **{css_var: attr for _sid, css_var, attr in _PROFILE_ELEMENT_COLOR_ROLES},
}


def _rgb_from_css_token(value: Any) -> Optional[tuple]:
    """Parse a chart palette CSS token back into an RGB triple.

    ``_css_rgb`` emits ``rgb(R G B)`` with spaces, which ``_coerce_rgb`` does
    not read, so the value has to be parsed rather than coerced. Comma form is
    accepted too because hand-authored profiles use it.
    """
    if isinstance(value, (list, tuple)):
        return _coerce_rgb(value)
    if not isinstance(value, str):
        return None
    text = value.strip()
    if text.startswith('rgb'):
        inner = text[text.find('(') + 1:text.rfind(')')]
        parts = [part for part in inner.replace(',', ' ').replace('/', ' ').split() if part]
        if len(parts) >= 3:
            try:
                channels = tuple(int(round(float(part))) for part in parts[:3])
            except ValueError:
                return None
            if all(0 <= channel <= 255 for channel in channels):
                return channels
        return None
    if text.startswith('#') and len(text) in (4, 7):
        digits = text[1:]
        if len(digits) == 3:
            digits = ''.join(ch * 2 for ch in digits)
        try:
            return tuple(int(digits[i:i + 2], 16) for i in (0, 2, 4))
        except ValueError:
            return None
    return _coerce_rgb(value)


def _palette_values_from_chart_tokens(tokens: dict) -> dict:
    """Translate a theme's chart CSS tokens into saved palette option values.

    A Style Lab theme is two layers: colours and toggles that Settings owns,
    and the CSS/geometry layer Settings has no vocabulary for. Only the first
    layer belongs here; the second stays in the style profile.
    """
    values: dict = {}
    for css_var, attr in _CHART_TOKEN_TO_PALETTE_ATTR.items():
        rgb = _rgb_from_css_token(tokens.get(css_var))
        if rgb is not None:
            values[attr] = rgb
    body = [None] * len(_PROFILE_BODY_COLOR_ROLES)
    for _sid, css_var, index in _PROFILE_BODY_COLOR_ROLES:
        rgb = _rgb_from_css_token(tokens.get(css_var))
        if rgb is not None and index < len(body):
            body[index] = rgb
    if body and all(entry is not None for entry in body):
        values['clrindividual'] = body
    aspects = [None] * len(_PROFILE_ASPECT_COLOR_ROLES)
    for _sid, css_var, index in _PROFILE_ASPECT_COLOR_ROLES:
        rgb = _rgb_from_css_token(tokens.get(css_var))
        if rgb is not None and index < len(aspects):
            aspects[index] = rgb
    if aspects and all(entry is not None for entry in aspects):
        values['clraspect'] = aspects
    return values


def _apply_palette_values(opts, name: str, values: dict) -> bool:
    changed = _clear_settings_color_overrides(opts)
    follow = (name == _SYSTEM_AUTO_NAME)
    if bool(getattr(opts, 'follow_os_theme', True)) != follow:
        opts.follow_os_theme = follow
        changed = True
    for attr in _PALETTE_ATTR_NAMES:
        if attr not in values:
            continue
        rgb = _coerce_rgb(values[attr])
        if rgb is not None and getattr(opts, attr, None) != rgb:
            setattr(opts, attr, rgb)
            changed = True
    if 'clrindividual' in values:
        changed |= _set_color_list_attr(opts, 'clrindividual', values['clrindividual'])
    if 'clraspect' in values:
        changed |= _set_color_list_attr(opts, 'clraspect', values['clraspect'])
    if 'useplanetcolors' in values:
        new = bool(values['useplanetcolors'])
        if bool(getattr(opts, 'useplanetcolors', False)) != new:
            opts.useplanetcolors = new
            changed = True
    if 'blendminordignities' in values:
        new = bool(values['blendminordignities'])
        if bool(getattr(opts, 'blendminordignities', False)) != new:
            opts.blendminordignities = new
            changed = True
    for attr in ('showdignityglyphs', 'showtermglyphs', 'showfaceglyphs', 'useplanetcolorsforsubdivisions'):
        if attr in values:
            new = bool(values[attr])
            if bool(getattr(opts, attr, False)) != new:
                setattr(opts, attr, new)
                changed = True
    # The element toggle belongs to every complete palette so it cannot leak
    # from Daylight into the next fixed or system preset.
    if 'usezodiacelementcolors' in values:
        new = bool(values['usezodiacelementcolors'])
        if bool(getattr(opts, 'usezodiacelementcolors', False)) != new:
            opts.usezodiacelementcolors = new
            changed = True
    if 'usezodiacelementfieldcolors' in values:
        new = bool(values['usezodiacelementfieldcolors'])
        if bool(getattr(opts, 'usezodiacelementfieldcolors', False)) != new:
            opts.usezodiacelementfieldcolors = new
            changed = True
    if 'zodiacelementfieldopacity' in values:
        new = _unit_interval(values['zodiacelementfieldopacity'])
        if _unit_interval(getattr(opts, 'zodiacelementfieldopacity', 0.2)) != new:
            opts.zodiacelementfieldopacity = new
            changed = True
    return changed


def _maybe_update_custom_palette(opts) -> bool:
    if not hasattr(opts, 'get_custom_color_preset') or not hasattr(opts, 'set_custom_color_preset'):
        return False
    state = _capture_palette_state(opts)
    overrides = _settings_color_override_attrs(opts)
    if overrides:
        state[_SETTINGS_COLOR_OVERRIDES_KEY] = sorted(overrides)
    state['follow_os_theme'] = False
    if _preset_identity_snapshot(state) == _preset_identity_snapshot(_factory_default_palette_state(opts)):
        return False
    for name in ('Midnight', 'Daylight', 'Diurnal', 'Classic Morinus', 'Taurus', 'Nocturne', 'Sirius'):
        if _preset_identity_snapshot(state) == _preset_identity_snapshot(_resolve_palette_preset_values(opts, name)):
            return False
    if state == opts.get_custom_color_preset():
        return False
    opts.set_custom_color_preset(state)
    return True


# ---------------------------------------------------------------------------
# Fixed-star SE-catalog reader — wx-free port of fixstarsdlg.FixStarCatalog
# (fixstarsdlg.py:26-114). The wx module imports wx so it can't be imported
# here; the catalog logic itself only uses astrology/chart/util (wx-free) and is
# transcribed from the catalog reader. Swiss Ephemeris includes cultural and
# spelling aliases as separate rows that share one nomenclature code. Aries
# exposes one selectable row per physical star/code; the first catalog record
# is the canonical fallback name and the preferred-name map may override it.
# The source catalog is enumerated once and cached, since each row is a
# swe_fixstar_ut call.
# ---------------------------------------------------------------------------

_FIXSTAR_EPHE_PATH = str(REPO_ROOT / 'SWEP' / 'Ephem')  # common.py:313 derives this
_FIXSTAR_CATALOG_CANDIDATES = (
    REPO_ROOT / 'SWEP' / 'Ephem' / 'sefstars.txt',
    REPO_ROOT / 'SWEP' / 'Ephem' / 'fixstars.cat',
    REPO_ROOT / 'SWEP' / 'Ephem' / 'fixedstars.cat',
)
_FIXSTAR_ALIAS_JSON = REPO_ROOT / 'SWEP' / 'Ephem' / 'fixstar_aliases.json'
_FIXSTAR_SIGN_KEYS = (
    'Ari', 'Tau', 'Gem', 'Can', 'Leo2', 'Vir',
    'Lib', 'Sco', 'Sag', 'Cap', 'Aqu', 'Pis',
)
_fixstar_catalog_cache: Optional[list] = None

# Swiss Ephemeris mixes non-stellar entries into sefstars.txt and writes 0.0
# where they have no magnitude, which would read as a very bright star. The file
# carries no machine-readable marker, so the strata are named here from its
# comments. ``reference`` = test records and coordinate directions; ``deepSky``
# = galaxies, clusters, nebulae, the galactic centre and extragalactic masses.
FIXSTAR_KINDS = ('star', 'deepSky', 'reference')
_FIXSTAR_REFERENCE_CODES = frozenset({
    'ZE200', 'ZL200', 'GCRS00', 'AA11', 'Test',      # SE test/zero-point records
    'GPol', 'GP1958', 'GPPlan', 'GEqu',              # galactic pole and equator
    'SunPole', 'Apex',                               # solar pole, solar apex
})
_FIXSTAR_DEEP_SKY_CODES = frozenset({
    'SgrA*', 'GCLiu', 'GA', 'VC', 'ACO3558', 'IDrag',
})
_FIXSTAR_MAGNITUDE_SENTINEL = 99.0  # SE writes 999.99 for "no magnitude"


def fixstar_kind(code: str) -> str:
    code = str(code or '').strip()
    if code in _FIXSTAR_REFERENCE_CODES:
        return 'reference'
    if code in _FIXSTAR_DEEP_SKY_CODES or re.fullmatch(r'(M|NGC)\d+', code):
        return 'deepSky'
    return 'star'


def _fixstar_catalog_magnitude(astrology_module, code: str, kind: str) -> Optional[float]:
    """Visual magnitude, or ``None`` where the catalogue has no real value."""
    if kind == 'reference':
        return None
    try:
        ret, _name, mag, _serr = astrology_module.swe_fixstar_mag(',' + code)
        value = float(mag[0] if isinstance(mag, (tuple, list)) else mag)
    except Exception:
        return None
    if ret < 0 or value >= _FIXSTAR_MAGNITUDE_SENTINEL:
        return None
    if kind == 'deepSky' and value == 0.0:
        return None
    return value


def _fixstar_catalog_path() -> Optional[Path]:
    for cand in _FIXSTAR_CATALOG_CANDIDATES:
        if cand.is_file():
            return cand
    return None


def _fixstar_count_rows(path: Path) -> int:
    # fixstarsdlg.FixStarCatalog._count_catalog_rows (fixstarsdlg.py:55-65).
    with open(path, 'r', encoding='utf-8', errors='ignore') as handle:
        count = 0
        for line in handle:
            if not line:
                continue
            if line[0] == '#' and line.find('example') != -1:
                break
            if line[0] != '#':
                count += 1
    return count


def _fixstar_format_longitude(value: float) -> str:
    # fixstarsdlg.FixStarCatalog._format_longitude (fixstarsdlg.py:67-74).
    import chart as _chart
    import mtexts as _mtexts
    import util as _util
    deg, minute, second = _util.decToDeg(value)
    sign = int(deg / _chart.Chart.SIGN_DEG)
    lon = deg % _chart.Chart.SIGN_DEG
    sign_txt = str(_mtexts.txts[_FIXSTAR_SIGN_KEYS[sign]])
    return f"{lon}{sign_txt} {str(minute).zfill(2)}' {str(second).zfill(2)}\""


def _fixstar_format_latitude(value: float) -> str:
    # fixstarsdlg.FixStarCatalog._format_latitude (fixstarsdlg.py:76-79).
    import util as _util
    deg, minute, second = _util.decToDeg(value)
    sign = '-' if value < 0.0 else ''
    return f"{sign}{deg} {str(minute).zfill(2)}' {str(second).zfill(2)}\""


def _fixstar_split_name(raw_name) -> tuple:
    # fixstarsdlg.FixStarCatalog._split_star_name (fixstarsdlg.py:81-92).
    name = raw_name[0].strip()
    code = ''
    if ',' in name:
        parts = name.split(',', 1)
        name = parts[0].strip()
        code = parts[1].strip()
    if code == 'laSco' or name == 'Mula':
        name = 'Shaula'
    return name, code


def _read_fixstar_catalog() -> list:
    """Enumerate the full SE fixed-star catalog (cached).

    Verbatim port of fixstarsdlg.FixStarCatalog.read (fixstarsdlg.py:94-114):
    the row count comes from sefstars.txt, then swe_fixstar_ut(str(index), ...)
    resolves each star. swisseph only finds the catalog after swe_set_ephe_path
    (morin.py:14753 sets it in wx; the daemon never does, so set it here)."""
    global _fixstar_catalog_cache
    if _fixstar_catalog_cache is not None:
        return _fixstar_catalog_cache

    import astrology as _astrology
    path = _fixstar_catalog_path()
    if path is None:
        _fixstar_catalog_cache = []
        return _fixstar_catalog_cache

    try:
        _astrology.swe_set_ephe_path(_FIXSTAR_EPHE_PATH)
    except Exception:
        pass

    jd = _astrology.swe_julday(1950, 1, 1, 0.0, _astrology.SE_GREG_CAL)
    try:
        count = _fixstar_count_rows(path)
    except OSError:
        _fixstar_catalog_cache = []
        return _fixstar_catalog_cache

    rows = []
    seen_codes: set[str] = set()
    for index in range(1, count + 1):
        try:
            ret, raw_name, dat, _serr = _astrology.swe_fixstar_ut(str(index), jd, 0)
        except Exception:
            continue
        name, code = _fixstar_split_name(raw_name)
        # The catalog repeats codes for aliases, for example Algorab/Hasta
        # (deCrv), Regulus/Magha (alLeo), and Algol twice (bePer). Selection and
        # chart identity are code-based, so duplicate rows make one checkbox
        # toggle several visible rows and let the final alias overwrite the
        # preferred name. Preserve the first canonical record only.
        if not code or code in seen_codes:
            continue
        seen_codes.add(code)
        kind = fixstar_kind(code)
        rows.append({
            'index': index - 1,
            'name': name,
            'code': code,
            'kind': kind,
            'mag': _fixstar_catalog_magnitude(_astrology, code, kind),
            'lon': _fixstar_format_longitude(dat[0]),
            'lat': _fixstar_format_latitude(dat[1]),
            'lonValue': float(dat[0]),
            'latValue': float(dat[1]),
        })
    _fixstar_catalog_cache = rows
    return _fixstar_catalog_cache


def _read_fixstar_alias_map(opts) -> dict:
    """Alias map (code -> display name), seeded from disk like the wx dialog
    (fixstarsdlg._ensure_alias_map_loaded, fixstarsdlg.py:340-354)."""
    alias = getattr(opts, 'fixstarAliasMap', None)
    if not isinstance(alias, dict):
        alias = {}
        try:
            opts.fixstarAliasMap = alias
        except Exception:
            pass
    if _FIXSTAR_ALIAS_JSON.is_file():
        try:
            with open(_FIXSTAR_ALIAS_JSON, 'r', encoding='utf-8') as handle:
                data = json.load(handle)
            if isinstance(data, dict):
                alias.update({k: v for k, v in data.items() if isinstance(k, str)})
        except Exception:
            pass
    return alias


# Compact named-asteroid index generated from Swiss Ephemeris' astlistn.md.
# The full numbered universe remains addressable by MPC number, including
# provisionally designated/unnamed objects that are not in this name index.
_ASTEROID_NAME_CATALOG = REPO_ROOT / 'SWEP' / 'Ephem' / 'asteroid_names.tsv'
_ASTEROID_DOWNLOAD_ROOT = 'https://ephe.scryr.io/ephe'
_ASTEROID_DOWNLOAD_MAX_BYTES = 8 * 1024 * 1024
_asteroid_catalog_cache: Optional[list[tuple[int, str]]] = None
_asteroid_name_cache: Optional[dict[int, str]] = None


def _read_asteroid_name_catalog() -> list[tuple[int, str]]:
    global _asteroid_catalog_cache, _asteroid_name_cache
    if _asteroid_catalog_cache is not None:
        return _asteroid_catalog_cache
    rows: list[tuple[int, str]] = []
    names: dict[int, str] = {}
    try:
        with _ASTEROID_NAME_CATALOG.open('r', encoding='utf-8') as handle:
            for line in handle:
                if not line or line.startswith('#'):
                    continue
                raw_number, separator, raw_name = line.rstrip('\n').partition('\t')
                if not separator:
                    continue
                try:
                    number = int(raw_number)
                except (TypeError, ValueError):
                    continue
                name = raw_name.strip()
                if not name or not 1 <= number <= 999999 or number == 134340:
                    continue
                names[number] = name
                rows.append((number, name))
    except OSError:
        rows = []
        names = {}
    rows.sort(key=lambda row: row[0])
    _asteroid_catalog_cache = rows
    _asteroid_name_cache = names
    return rows


def _asteroid_catalog_name(number: int) -> str:
    _read_asteroid_name_catalog()
    name = (_asteroid_name_cache or {}).get(int(number))
    return name or f'Asteroid {int(number)}'


def _asteroid_file_stem(number: int) -> str:
    number = int(number)
    if number > 99999:
        return f's{number:06d}'
    return f'se{number:05d}'


def _asteroid_ephemeris_candidates(root: Path, number: int) -> tuple[Path, Path]:
    directory = root / f'ast{int(number) // 1000}'
    stem = _asteroid_file_stem(number)
    return directory / f'{stem}.se1', directory / f'{stem}s.se1'


def _asteroid_ephemeris_bundled(number: int) -> bool:
    if int(number) in asteroid_model.MAIN_BODY_ID_BY_ASTEROID_NUMBER:
        return True
    bundled_root = REPO_ROOT / 'SWEP' / 'Ephem'
    return any(
        path.is_file()
        for path in _asteroid_ephemeris_candidates(bundled_root, number)
    )


def _asteroid_ephemeris_installed(opts, number: int) -> bool:
    if _asteroid_ephemeris_bundled(number):
        return True
    raw_root = str(getattr(opts, 'asteroid_ephe_path', '') or '').strip()
    if not raw_root:
        return False
    root = Path(raw_root)
    return any(path.is_file() for path in _asteroid_ephemeris_candidates(root, number))


def _asteroid_catalog_row(opts, number: int) -> dict:
    number = int(number)
    bundled = _asteroid_ephemeris_bundled(number)
    return {
        'number': number,
        'name': _asteroid_catalog_name(number),
        'bodyId': int(asteroid_model.asteroid_body_id(number)),
        'installed': _asteroid_ephemeris_installed(opts, number),
        'bundled': bundled,
    }


class OptionsService:
    """Read/patch the live canonical options object and drive a re-render."""

    _published_wheel: Any = None
    _published_wheel_flags: Any = None

    def __init__(self) -> None:
        self._lock = threading.RLock()
        # The controller is bound by the workspace service after both modules
        # import (avoids an import cycle: workspace_service imports chart_service
        # + supplementary_service; this service only needs the controller for
        # the refresh fan-out). Set via set_controller().
        self._controller = None
        self._theme_hash: Optional[str] = None
        self._theme_version = 0
        self._payload_serial = 0
        self._style_profile_store: Optional[StyleProfileStore] = None
        self._wheel_preset_store: Optional[WheelPresetStore] = None
        self._primary_direction_preset_store = None
        self._asteroid_selection_store = None
        self._retained_list_data_key: Optional[str] = None

    def set_controller(self, controller) -> None:
        self._controller = controller
        # Publish geometry before the workspace constructs its first snapshot.
        # Startup never fails on the wheel: a failed move is logged and retried
        # next start; a failed publish falls back to the factory wheel.
        try:
            with self._lock:
                self._wheel_presets()
        except Exception:
            logger.exception('wheel-publish-failed; drawing the factory wheel')
            self._publish_factory_wheel()
            return
        try:
            self.migrate_wheel_document()
        except Exception:
            logger.exception('wheel-document-migration-failed; will retry next start')
            try:
                self.refresh_theme_wheel()
            except Exception:
                logger.exception('wheel-publish-failed; drawing the factory wheel')
                self._publish_factory_wheel()

    def _publish_factory_wheel(self):
        """Last-resort startup wheel: the memory-only factory preset store."""
        with self._lock:
            opts = self.options
            WheelPresetStore(None).hydrate_options(opts)
            self._published_wheel = None

    @property
    def options(self):
        return chart_snapshot_service.options

    # -- READ --------------------------------------------------------------

    @staticmethod
    def _legacy_wheel_geometry(profile):
        profile = profile or {}
        base = builtin_style_profile(profile.get('basePresetId')) or {}
        values = {**(base.get('overrides') or {}), **(base.get('authoringOverrides') or {}),
                  **(profile.get('overrides') or {}), **(profile.get('authoringOverrides') or {})}
        return geometry_overrides(values)

    def _style_drafts(self):
        """The style draft service; wheel reads use its lock-free index."""
        from webapp.daemon.style_draft_service import style_draft_service
        directory = str(getattr(self.options, 'optsdirtxt', '') or '').strip()
        if directory:
            style_draft_service.configure_directory(directory)
        return style_draft_service

    def _theme_wheel_document(self):
        """The active theme's wheel: its draft's when open, else the saved theme's.

        Reads the draft index without taking the draft lock (the draft service
        calls into this service while holding it).
        """
        source = self._active_wheel_theme_source()
        try:
            profile = self._style_lab_theme_profile(source) if source else None
        except (KeyError, ValueError):
            profile = None
        wheel_profile = profile if (profile or {}).get('scope') != 'app' else None
        # A theme's rings own their on/off (a legacy visibility record is
        # folded on the fly; see wheel_preset_service.theme_wheel_geometry).
        saved = theme_wheel_geometry(wheel_profile)
        entry = self._style_drafts().wheel_for_source(source) if source else None
        working = (theme_wheel_geometry({'wheelGeometry': entry['wheelGeometry'],
                                         'wheelVisibility': entry.get('wheelVisibility')})
                   if entry and entry.get('wheelGeometry') else saved)
        baseline = (theme_wheel_geometry({'wheelGeometry': entry['baselineWheelGeometry'],
                                          'wheelVisibility': entry.get('baselineWheelVisibility')})
                    if entry and entry.get('baselineWheelGeometry') else saved)
        return {'source': source, 'profile': profile, 'working': working, 'baseline': baseline,
                'draftId': entry['draftId'] if entry else None}

    def _hydrate_wheel_options(self, store, opts):
        """Publish the active theme's wheel as the bounded render snapshot.

        Chart snapshot/render readers consume these plain values without any
        store access. Returns whether the published wheel changed; a change
        advances the wheel revision the frontend orders its updates by.
        """
        if not str(getattr(opts, 'optsdirtxt', '') or '').strip():
            # Standalone options (no directory, no themes): the memory-only
            # preset store draws the wheel, as before the theme document.
            store.hydrate_options(opts)
            published = (copy.deepcopy(opts.wheel_compositions),
                         {layout: (entry['overrides'], entry.get('appearance'), None)
                          for layout, entry in opts.wheel_geometry_presets.items()})
            changed = self._published_wheel is not None and self._published_wheel != published
            self._published_wheel = copy.deepcopy(published)
            self._published_wheel_flags = self._wheel_display_flags(opts)
            return changed
        document = self._theme_wheel_document()
        selected = ({layout: f'factory.{layout}' for layout in PROFILES} if store.load_error
                    else self._theme_wheel_labels(document, {preset['id'] for preset in store.catalog_presets()}))
        compositions, presets = {}, {}
        for layout in PROFILES:
            design = document['working']['designs'][layout]
            # The theme's base wheel; houses/terms/decans resolve over it
            # (wheel_composition.effective_composition).
            compositions[layout] = copy.deepcopy(design['composition'])
            entry = {'id': selected[layout], 'overrides': copy.deepcopy(design['overrides']),
                     'sourceThemeName': document['source']}
            if 'appearance' in design:
                entry.update(_wheel_appearance_roles({'appearance': copy.deepcopy(design['appearance'])}))
            presets[layout] = entry
        # Only what the chart draws counts as a change: a style label or a
        # catalog save alone must not repaint charts.
        published = (compositions, {layout: (entry['overrides'], entry.get('appearance'), entry['sourceThemeName'])
                                    for layout, entry in presets.items()})
        previous = self._published_wheel
        changed = previous != published
        if changed and previous is not None and not store.load_error:
            store.bump()
        self._published_wheel = copy.deepcopy(published)
        self._published_wheel_flags = self._wheel_display_flags(opts)
        for entry in presets.values():
            entry['revision'] = store.revision
        opts.wheel_compositions = compositions
        opts.wheel_geometry_presets = presets
        opts.wheel_style_catalog = store.public_catalog()
        opts.wheel_presets_active = True
        opts.wheel_preset_revision = store.revision
        return changed

    def refresh_theme_wheel(self):
        """Republish after a style draft changed the theme's wheel."""
        with self._lock:
            store = self._wheel_presets()
            changed = self._hydrate_wheel_options(store, self.options)
            refreshed = self._refresh_all('display-overlay') if changed else []
            return {'changed': changed, 'refreshedDocumentIds': refreshed,
                    'refreshMode': 'display-overlay' if changed else None}

    def _wheel_presets(self):
        opts = self.options
        opts_dir = str(getattr(opts, 'optsdirtxt', '') or '')
        store = getattr(self, '_wheel_preset_store', None)
        if store is not None and (str(store.path.parent) if store.path else '') == opts_dir:
            if (not getattr(opts, 'wheel_presets_active', False) or getattr(opts, 'wheel_preset_revision', None) != store.revision
                    or self._published_wheel is None):
                self._hydrate_wheel_options(store, opts)
            return store
        store = WheelPresetStore(opts_dir or None)
        self._wheel_preset_store = store
        if store.load_error:
            # Do not detach or migrate legacy sources while their destination
            # is unavailable. The read-only fallback still opens the charts.
            self._hydrate_wheel_options(store, opts)
            return store
        if opts_dir:
            profiles = self._style_profiles()
            payload = profiles.payload()
            originals = payload['profiles']
            active = next((profile for profile in originals if profile['id'] == payload['activeProfileId']), None)
            from webapp.daemon.style_draft_service import StyleDraftService
            parked, current_draft_id = StyleDraftService._read_store_file(
                StyleDraftService.recovery_store_path(opts_dir))
            active_source = (_style_lab_system_preset_name(active)
                             or (_style_profile_theme_name(active['id']) if active else _current_palette_preset_name(opts)))
            working = next((record['profile'] for record in parked.values()
                            if record['draftId'] == current_draft_id and record.get('sourceThemeName') == active_source), None)
            # Capture active geometry before detaching it from appearance.
            store.migrate_current(opts, self._legacy_wheel_geometry(working or active), (working or active or {}).get('name'))
            for profile in originals:
                if profile.get('scope') == 'app' or 'wheelGeometry' in profile:
                    continue
                recovered = self._separate_wheel_profile(profile, store)
                profiles.detach_wheel_geometry(profile['id'], recovered.get('wheelPresetRefs', {}),
                                               recovered['wheelGeometry'])
            profiles.upgrade_store_format()
            for record in parked.values():
                for field in ('profile', 'baselineProfile'):
                    source = record.get(field) or record['profile']
                    geometry = self._legacy_wheel_geometry(source)
                    if geometry or source.get('wheelCompositions') or 'wheelLayout' in source:
                        store.ensure_migrated_profile(f"draft:{record['draftId']}:{field}", source['name'],
                            source.get('wheelCompositions'), geometry, source.get('wheelLayout'))
        else:
            store.migrate_current(opts)
        self._hydrate_wheel_options(store, opts)
        return store

    def _separate_wheel_profile(self, profile, store, *, source_id=None):
        """Recover legacy geometry without sampling the currently selected wheel.

        Older writers could strip both recall fields after migration. The
        immutable receipt still owns that theme's dimensions. Themes without
        authored dimensions used the factory baseline before preset separation.
        A newer explicit snapshot always wins over any historical receipt.
        """
        if profile.get('scope') == 'app' or 'wheelGeometry' in profile:
            return profile
        theme_source = f"theme:{profile['id']}"
        source = source_id or theme_source
        refs = dict(profile.get('wheelPresetRefs') or {})
        geometry = self._legacy_wheel_geometry(profile)
        if geometry or profile.get('wheelCompositions') or 'wheelLayout' in profile:
            refs.update(store.ensure_migrated_profile(source, profile['name'],
                profile.get('wheelCompositions'), geometry, profile.get('wheelLayout')))
        return validate_style_profile({**appearance_style_profile(profile, refs),
            'wheelGeometry': store.migrated_theme_geometry(source, refs,
                profile.get('wheelLayout'), fallback_source_id=theme_source)})

    def migrate_wheel_profile(self, profile, *, source_id=None):
        """Move legacy imported/parked-draft geometry into an independent copy."""
        with self._lock:
            store = self._wheel_presets()
            separated = self._separate_wheel_profile(profile, store, source_id=source_id)
            self._hydrate_wheel_options(store, self.options)
            return separated

    def _wheel_choice(self, store, layout, preset_id, document):
        """What choosing a wheel style means for the active theme.

        Returns the design its draft copies for ``layout`` (``None``: nothing
        to copy), the label the choice selects and the origin the copy
        records (``KEEP_WHEEL_ORIGIN``: unchanged). A layout's factory
        original resumes the theme's own wheel (``_resume_theme_wheel``) and
        its saved origin; a copied style brings its rings' on/off and becomes
        the wheel's origin. Reads only; caller holds this lock.
        """
        if not isinstance(preset_id, str):
            raise WheelPresetError('unknown wheel preset')
        by_id = {preset['id']: preset for preset in store.catalog_presets()}
        preset_id = self._resume_theme_wheel(layout, preset_id, by_id, document)
        design, origin = None, KEEP_WHEEL_ORIGIN
        if preset_id != self._theme_wheel_labels(document, by_id)[layout]:
            if preset_id == f'working.{layout}':
                design = copy.deepcopy(document['baseline']['designs'][layout])
                origin = wheel_origin(document['baseline'], layout) or REMOVE_WHEEL_ORIGIN
            else:
                reference = self._wheel_reference(layout, preset_id, by_id, document) \
                    if preset_id in by_id else None
                design = store.template_design(preset_id, layout)
                visibility = reference['visibility'] if reference else _wheel_flags(design['composition'])
                design = {**design, 'composition': _visible_wheel_composition(
                    layout, design['composition'], {**factory_theme_visibility()[layout], **(visibility or {})})}
                origin = {'styleId': preset_id, 'design': copy.deepcopy(design)}
        if design == document['working']['designs'][layout] and (
                origin is KEEP_WHEEL_ORIGIN or origin == wheel_origin(document['working'], layout)
                or (origin is REMOVE_WHEEL_ORIGIN and wheel_origin(document['working'], layout) is None)):
            # Nothing drawn or recorded changes. (A style whose wheel equals
            # the theme's still becomes its origin: the label follows.)
            design, origin = None, KEEP_WHEEL_ORIGIN
        return design, preset_id, origin

    def wheel_style_choice(self, preset_id, layout):
        """Choosing a wheel style in Settings, the Options menu or the Style
        Lab: the design the active theme's draft copies and the label chosen.

        Reads only. The caller writes the draft (outside this lock: the draft
        service calls into this service while holding its own) and then
        labels the choice with ``select_wheel_style``.
        """
        with self._lock:
            store = self._wheel_presets()
            if store.load_error:
                raise WheelPresetError(store.load_error)
            layout = _wheel_layout(layout)
            document = self._theme_wheel_document()
            design, selection, origin = self._wheel_choice(store, layout, preset_id, document)
            return {'layout': layout, 'design': design, 'selection': selection,
                    'sourceThemeName': document['source'],
                    **({'origin': origin} if origin is not KEEP_WHEEL_ORIGIN else {})}

    def wheel_revert_choice(self, layout):
        """One wheel type's Revert for the active theme: the design its draft
        returns to (its recorded origin, the shipped theme's wheel, or the
        factory wheel; ``None`` when the wheel already is that). Reads only;
        the caller writes the draft outside this lock (origin record kept)."""
        with self._lock:
            store = self._wheel_presets()
            if store.load_error:
                raise WheelPresetError(store.load_error)
            layout = _wheel_layout(layout)
            document = self._theme_wheel_document()
            design = self._wheel_revert_target(layout, document)
            if design == document['working']['designs'][layout]:
                design = None
            return {'layout': layout, 'design': design, 'selection': None,
                    'sourceThemeName': document['source']}

    def clear_wheel_ring_choice(self, layout, ring):
        """The Style Lab's reset for a ring the chart setting overrides: clears
        the user's houses/terms/decans choice for one wheel type so the
        theme's value shows again. An options change, never a theme edit."""
        if ring not in DISPLAY_RING_FIELDS.values():
            raise WheelPresetError('unknown display ring')
        with self._lock:
            store = self._wheel_presets()
            opts = self.options
            changed = self.set_display_ring(ring, None, layout=_wheel_layout(layout))
            if changed:
                opts.saveAppearance1()
            flags_changed = self._wheel_display_flags(opts) != self._published_wheel_flags
            if flags_changed and not store.load_error:
                store.bump()  # orders the repaint like a display toggle
            published = self._hydrate_wheel_options(store, opts)
            changed = changed or flags_changed or published
            refreshed = self._refresh_all('display-overlay') if changed else []
            result = self.get_wheel_presets()
            result.update(changed=changed, refreshMode='display-overlay' if changed else None,
                          refreshedDocumentIds=refreshed, listDataChanged=False)
            return result

    def select_wheel_style(self, layout, selection, *, copied=False):
        """After choosing a style's draft write: republish the theme's wheel
        (its label follows the origin the draft recorded). Never touches drafts."""
        with self._lock:
            store = self._wheel_presets()
            layout = _wheel_layout(layout)
            before = store.revision
            if copied:
                self.options.saveAppearance1()
            published = self._hydrate_wheel_options(store, self.options)
            refreshed = self._refresh_all('display-overlay') if published else []
            return {'changed': published or store.revision != before,
                    'refreshMode': 'display-overlay' if published else None,
                    'refreshedDocumentIds': refreshed,
                    'wheelPresets': self.get_wheel_presets()}

    def migrate_wheel_document(self, drafts=None):
        """Versioned one-time move into the theme document; runs once per folder.

        Version 2: every theme's wheel is its saved wheel. The old preset
        store's leftover working wheel is ignored; every theme draft's wheel
        is reset to its baseline (seeded from the saved theme when the
        baseline has none); appearance edits stay.

        Version 3: the Anglo wheel shows the terms ring. Every saved theme and
        every theme draft (working profile and baseline alike, so no draft
        gains a modified star) that records Anglo terms off gets it on; with
        Anglo on screen the terms display option follows.

        Version 4: a theme's rings own their on/off. Loading already folds each
        theme's and draft's legacy ``wheelVisibility`` into ring ``enabled``
        (the drawn wheel is unchanged); this step writes that form to disk.
        Houses/terms/decans become the three-tier choice
        (wheel_composition.resolve_display_rings): the user starts with no
        choices, except where the old global houses/showterms/showdecans
        value differs from the active theme's value for the wheel type on
        screen, which is recorded as a choice for that wheel type only.

        Each step runs once, in order, and is marked done as it completes.
        Profiles are rewritten under this service's lock, drafts outside it,
        and the wheel republished under it.
        """
        with self._lock:
            store = self._wheel_presets()
            if store.load_error or store.path is None:
                return None
            version = store.document_migration()
            if version >= WHEEL_DOCUMENT_MIGRATION:
                return None
        drafts = drafts or self._style_drafts()
        reset = []
        if version < 2:
            reset = drafts.reset_wheels_to_baseline(self._saved_theme_wheel)
            with self._lock:
                store.mark_document_migration(2)
        with self._lock:
            profiles = self._style_profiles()
            # A damaged catalog is left untouched; the step reruns next start
            # (it is idempotent) once the catalog loads again.
            catalog_ok = not profiles._load_error
            switched_profiles = []
            for profile in profiles.payload()['profiles'] if catalog_ok and version < 3 else ():
                migrated = with_anglo_terms_on(profile)
                if migrated != profile:
                    migrated.pop('contentHash', None)
                    profiles.upsert(migrated)
                    switched_profiles.append(str(profile['id']))
        switched_drafts = drafts.migrate_theme_wheels(with_anglo_terms_on) if version < 3 else []
        with self._lock:
            opts = self.options
            if version < 3 and catalog_ok:
                store.mark_document_migration(3)
            folded_profiles = profiles.persist_normalized() if catalog_ok else False
        folded_drafts = drafts.persist_theme_wheels()
        with self._lock:
            self._hydrate_wheel_options(store, opts)
            document = self._theme_wheel_document()
            terms_shown = False
            if version < 3 and _active_wheel_layout(opts) == 'anglo' and not getattr(opts, 'showterms', False):
                # Version 3 showed the theme's Anglo terms with Anglo on screen;
                # the old global follows so the step below records no choice.
                theme_terms = resolve_display_rings(SimpleNamespace(
                    theme=opts.theme, wheel_compositions=opts.wheel_compositions), 'anglo')['terms']
                if theme_terms:
                    opts.showterms = True
                    terms_shown = True
            recorded = self._record_initial_ring_choices(opts) if catalog_ok else {}
            if catalog_ok:
                store.mark_document_migration(WHEEL_DOCUMENT_MIGRATION)
            if recorded and self._wheel_display_flags(opts) != self._published_wheel_flags:
                store.bump()
            self._hydrate_wheel_options(store, opts)
            if recorded or terms_shown:
                opts.saveAppearance1()
        return {'resetDraftIds': reset, 'sourceThemeName': document['source'],
                'termsProfileIds': switched_profiles, 'termsDraftIds': switched_drafts,
                'showTerms': terms_shown, 'foldedProfiles': folded_profiles,
                'foldedDraftIds': folded_drafts, 'ringChoices': recorded}

    @staticmethod
    def _record_initial_ring_choices(opts):
        """Version 4: an old global ring toggle that differs from the active
        theme's value for the wheel type on screen becomes that type's choice."""
        layout = _active_wheel_layout(opts)
        base = resolve_display_rings(SimpleNamespace(theme=getattr(opts, 'theme', 0),
                                                     wheel_compositions=getattr(opts, 'wheel_compositions', {})), layout)
        available = display_ring_availability(opts, layout)
        choices = ring_choices(opts)
        recorded = {}
        for field, kind in DISPLAY_RING_FIELDS.items():
            if not available[kind] or kind in choices.get(layout, {}):
                continue
            value = bool(getattr(opts, field, kind == 'houses'))
            if value != base[kind]:
                choices = with_ring_choice(choices, layout, kind, value)
                recorded[kind] = value
        opts.wheel_ring_choices = choices
        return {layout: recorded} if recorded else {}

    def _saved_theme_wheel(self, source):
        """A saved theme's wheel; factory when it saved none. Called under the draft lock."""
        with self._lock:
            try:
                saved = (self._style_lab_theme_profile(source) if source else None) or {}
            except (KeyError, ValueError):
                saved = {}
        if saved.get('scope') == 'app':
            saved = {}
        return {'wheelGeometry': theme_wheel_geometry(saved)}

    def _capture_theme_wheel(self):
        """The active theme's working wheel, as a theme saves it."""
        document = self._theme_wheel_document()
        layout = PROFILES[max(0, min(4, int(getattr(self.options, 'theme', 0))))]
        return {**copy.deepcopy(document['working']), 'layout': layout}

    def capture_style_lab_wheel_baseline(self):
        with self._lock:
            return {'wheelGeometry': self._capture_theme_wheel()}

    def restore_style_lab_wheel_baseline(self, profile, *, source_theme_name=None, expected_wheel_revision=None):
        """Draft revert restores the wheel with the rest of the theme document.

        Called while the draft service holds its lock, so nothing here may
        touch drafts; the revert route republishes the wheel afterwards.
        """
        with self._lock:
            self._validate_style_lab_wheel_context(source_theme_name, expected_wheel_revision)
            return {'changed': False}

    def _replace_theme_wheel(self, profile):
        """A theme became active: publish its wheel (labels follow the theme).

        The theme's wheel is read from its document (parked draft or saved
        theme); unsaved wheel edits stay parked with that theme. Its rings
        carry their own on/off; houses, terms and decans then resolve over it
        (the user's choice for the wheel type wins), so activation never
        writes an option.
        """
        store = self._wheel_presets()
        return self._hydrate_wheel_options(store, self.options)

    def _sync_menu_wheel_visibility(self, opts, fields):
        """Houses/terms/decans are display choices: when what they resolve to
        changed (a choice, the wheel type), advance the wheel revision so
        overlapping toggles confirm in order. Never a recalc."""
        if not getattr(opts, 'wheel_presets_active', False):
            return
        if not any(field in fields for field in (*DISPLAY_RING_FIELDS, 'theme', 'wheel_ring_choices')):
            return
        store = self._wheel_presets()
        if self._wheel_display_flags(opts) == self._published_wheel_flags:
            return
        if not store.load_error:
            store.bump()
        self._hydrate_wheel_options(store, opts)

    @staticmethod
    def _wheel_display_flags(opts):
        """What houses/terms/decans resolve to, per wheel type, and the type on screen."""
        return (_active_wheel_layout(opts),
                tuple(tuple(resolve_display_rings(opts, layout).values()) for layout in PROFILES))

    def set_display_ring(self, kind, value, *, layout=None, opts=None):
        """The user's houses/terms/decans choice for one wheel type (default:
        the one on screen); ``None`` clears it so the theme's value shows.

        A wheel type that cannot draw the ring stores nothing. Returns whether
        the choice changed. Caller holds this service's lock and persists.
        """
        opts = self.options if opts is None else opts
        layout = layout or _active_wheel_layout(opts)
        if value is not None and not display_ring_availability(opts, layout)[kind]:
            return False
        before = ring_choices(opts)
        after = with_ring_choice(before, layout, kind, value)
        if after == before:
            return False
        opts.wheel_ring_choices = after
        return True

    def _apply_display_rings(self, opts, fields) -> bool:
        """Menu, shortcut and Settings writes of houses/showterms/showdecans:
        the user's choice for the wheel type on screen."""
        changed = False
        for kind, value in _display_ring_patch(fields).items():
            changed |= self.set_display_ring(kind, value, opts=opts)
        return changed

    def get_wheel_presets(self):
        """The wheel-style payload, built from the theme document."""
        with self._lock:
            store = self._wheel_presets()
            opts = self.options
            document = self._theme_wheel_document()
            catalog = store.catalog_presets()
            by_id = {preset['id']: preset for preset in catalog}
            selected = ({layout: f'factory.{layout}' for layout in PROFILES} if store.load_error
                        else self._theme_wheel_labels(document, by_id))
            active, drafts = {}, {}
            for layout in PROFILES:
                design = document['working']['designs'][layout]
                identity = selected[layout]
                active[layout] = by_id.get(identity) or store.theme_entry(layout, document['baseline']['designs'][layout])
                reference = self._wheel_reference(layout, identity, by_id, document)
                target = self._wheel_revert_target(layout, document)
                # What the Style Lab's wheel-style row reads: the theme's
                # overrides and paint (save as style), dirty (the picker's
                # star: the theme's own rings vs what they came from) and
                # revertable (the wheel differs from what its one Revert
                # returns to). The user's houses/terms/decans choices count for
                # neither. The rings themselves travel in the theme document.
                drafts[layout] = _wheel_appearance_roles({
                    'overrides': copy.deepcopy(design['overrides']),
                    **({'appearance': copy.deepcopy(design['appearance'])} if 'appearance' in design else {}),
                    'dirty': (design['overrides'] != reference['overrides']
                              or _wheel_shape(design['composition']) != _wheel_shape(reference['composition'])
                              or _ring_flags(design['composition']) != _ring_flags(reference['resolved'])),
                    'revertable': _wheel_differs(design, target),
                })
            resolved = resolve_display_rings(opts)
            payload = {'schemaVersion': 1, 'revision': store.revision, 'presets': catalog,
                       'activePresets': active, 'selected': selected, 'drafts': drafts,
                       'loadError': store.load_error,
                       'ringChoices': ring_choices(opts),
                       'display': {'theme': int(getattr(opts, 'theme', 0)),
                                   **{field: resolved[kind] for field, kind in DISPLAY_RING_FIELDS.items()}}}
            if not store.load_error:
                payload['context'] = {'sourceThemeName': document['source'], 'revision': store.revision}
            return payload

    @staticmethod
    def _wheel_reference(layout, identity, by_id, document):
        """What "unedited" means for a layout: the style it came from, or the saved theme.

        Carries the rings it draws (``resolved``) and the ring on/off a copy
        of it brings (``visibility``).
        """
        preset = by_id.get(identity)
        baseline = document['baseline']['designs'][layout]
        if preset is None or (identity == f'factory.{layout}'
                              and baseline == factory_theme_geometry()['designs'][layout]):
            # The theme's own wheel (labelled factory when it is the factory design).
            reference = copy.deepcopy(baseline)
            reference['resolved'] = copy.deepcopy(baseline['composition'])
            reference['visibility'] = _wheel_flags(baseline['composition'])
            return reference
        reference = {field: copy.deepcopy(preset[field]) for field in ('overrides', 'composition', 'appearance')
                     if field in preset}
        # A saved named style keeps the switches it was saved with.
        reference['resolved'] = _visible_wheel_composition(layout, preset['composition'], preset.get('visibility') or {})
        reference['visibility'] = _wheel_flags(reference['resolved'])
        return reference

    @staticmethod
    def _theme_wheel_labels(document, catalog_ids):
        """Which style each wheel type of the active theme is labelled with:
        the style its wheel was copied from (its recorded origin, while the
        style is in the catalog), otherwise the factory original when the
        theme's saved wheel is the factory one, otherwise the theme's own."""
        factory = factory_theme_geometry()['designs']
        labels = {}
        for layout in PROFILES:
            origin = wheel_origin(document['working'], layout)
            if origin is not None and origin['styleId'] in catalog_ids:
                labels[layout] = origin['styleId']
            elif document['baseline']['designs'][layout] == factory[layout]:
                labels[layout] = f'factory.{layout}'
            else:
                labels[layout] = f'working.{layout}'
        return labels

    def _wheel_revert_target(self, layout, document):
        """What one wheel type's Revert returns to: the style the theme's
        wheel was taken from (its recorded origin), otherwise for a shipped
        theme that theme's shipped wheel, otherwise the factory wheel."""
        origin = wheel_origin(document['working'], layout)
        if origin is not None:
            return copy.deepcopy(origin['design'])
        source = document['source']
        if source and _style_profile_id_from_theme_name(source) is None:
            try:
                shipped = theme_wheel_geometry(self._style_lab_factory_theme_profile(source))
            except (KeyError, ValueError):
                shipped = None
            if shipped is not None:
                return copy.deepcopy(shipped['designs'][layout])
        return copy.deepcopy(factory_theme_geometry()['designs'][layout])

    # The factory originals a wheel type is chosen by (Settings wheel type,
    # Options menu); Compact/Traditional and Cusps/Vintage share a layout but
    # stay distinct choices through their presentation.
    _FACTORY_ORIGINALS = ('factory.traditional-morinus', 'factory.vintage-magazine', 'factory.theorem')

    @classmethod
    def _resume_theme_wheel(cls, layout, preset_id, by_id, document):
        """Choosing a layout's factory original resumes the theme's own wheel.

        When the theme has its own wheel for ``layout`` (it differs from the
        factory design) with the same presentation as the chosen original,
        the choice means "this wheel type", not "replace my wheel with the
        factory one": it resolves to ``working.<layout>``, so nothing is
        copied and the theme stays unedited (as before the theme document).
        """
        preset = by_id.get(preset_id)
        if (preset_id != f'factory.{layout}' and preset_id not in cls._FACTORY_ORIGINALS) or preset is None \
                or preset.get('layout') != layout:
            return preset_id
        own = document['baseline']['designs'][layout]
        if own == factory_theme_geometry()['designs'][layout]:
            return preset_id
        working = document['working']['designs'][layout]
        if (preset.get('overrides') or {}).get('wheel.presentation') != working['overrides'].get('wheel.presentation'):
            return preset_id
        return f'working.{layout}'

    def _active_wheel_theme_source(self):
        """Identity of the theme whose working wheel is currently being edited."""
        if not str(getattr(self.options, 'optsdirtxt', '') or '').strip():
            return None  # standalone options have no themes
        active = self._style_profiles().active_profile()
        return (_style_lab_system_preset_name(active)
                or (_style_profile_theme_name(active['id']) if active else _current_palette_preset_name(self.options)))

    def get_wheel_style_catalog(self):
        with self._lock:
            return self._wheel_presets().public_catalog()

    def mutate_wheel_presets(self, payload):
        """The wheel-style endpoint: the named-style catalog only (save the
        theme's wheel as a style, delete a style).

        Choosing a style, Revert and every wheel edit are writes to the
        theme's draft (``/api/style-lab/drafts``); the ring-choice reset is an
        options change (``/api/options/wheel-ring-choices/clear``). Neither
        catalog action touches a theme or its draft.
        """
        action = payload.get('action')
        if type(payload.get('baseRevision')) is not int:
            raise WheelPresetConflict(self.get_wheel_presets())
        if payload.get('appearance') is not None and action != 'save':
            raise WheelPresetError('wheel appearance capture requires save')
        with self._lock:
            store = self._wheel_presets()
            if store.load_error:
                raise WheelPresetError(store.load_error)
            layout = _wheel_layout(payload.get('layout'))
            before_revision = store.revision
            document = self._theme_wheel_document()
            by_id = {preset['id']: preset for preset in store.catalog_presets()}
            label = self._theme_wheel_labels(document, by_id)[layout]
            preset_id = payload.get('presetId')
            saved_id = None
            if action == 'save':
                # "Save wheel as style": the catalog gains a copy of the
                # theme's own wheel (user choices are not part of it; they
                # apply over any wheel) with the paint the editor captured.
                # A copy, never a link: the theme, its draft and the style
                # its wheel came from stay as they are.
                saved_id = store.save_style(layout, copy.deepcopy(document['working']['designs'][layout]),
                                            name=payload.get('name'),
                                            preset_id=None if payload.get('name') is not None else (preset_id or label),
                                            appearance=payload.get('appearance'))
            elif action == 'delete':
                # The catalog loses the style; no theme changes (themes hold
                # copies). A wheel labelled with it is labelled as its own.
                store.delete_style(layout, preset_id or label)
            else:
                raise WheelPresetError('unknown wheel preset action')
            published = self._hydrate_wheel_options(store, self.options)
            refreshed = self._refresh_all('display-overlay') if published else []
            result = self.get_wheel_presets()
            result.update(changed=store.revision != before_revision or published,
                          refreshMode='display-overlay' if published else None,
                          refreshedDocumentIds=refreshed, listDataChanged=False)
            if saved_id is not None:
                result['savedPresetId'] = saved_id
            return result

    def _primary_direction_presets(self):
        from .primary_direction_preset_service import PrimaryDirectionPresetStore
        directory = str(self.options.optsdirtxt)
        store = self._primary_direction_preset_store
        if store is None or str(store.path.parent) != directory:
            store = PrimaryDirectionPresetStore(directory)
            self._primary_direction_preset_store = store
        return store

    def _primary_direction_snapshot(self):
        from .primary_direction_preset_service import snapshot
        return snapshot(self._read_primary_directions(self.options), self.options)

    def _asteroid_selections(self):
        from .asteroid_selection_service import AsteroidSelectionStore
        directory = str(getattr(self.options, 'optsdirtxt', '') or '')
        if not directory:
            return None
        store = self._asteroid_selection_store
        if store is None or str(store.path.parent) != directory:
            store = AsteroidSelectionStore(directory)
            self._asteroid_selection_store = store
        return store

    def export_asteroid_selections(self, selection_id=None):
        with self._lock:
            store = self._asteroid_selections()
            if store is None:
                raise ValueError('Options directory is unavailable')
            return store.export(selection_id)

    def get_options(self) -> dict:
        with self._lock:
            opts = self.options
            self._wheel_presets()
            if self._normalize_symbol_variants(opts):
                try:
                    opts.saveSymbols()
                except Exception:
                    pass
            active_style_profile = self._style_profiles().active_profile()
            # Heal historical Auto-TZ records whose name/coordinates were
            # changed while an older city's tzid remained saved.  Frontend
            # boot always reads this payload, so canonical in-memory state and
            # deflocation.opt are repaired once instead of only masking the
            # stale value in list presentation.
            if self._apply_defloc_auto_timezone(opts):
                try:
                    opts.saveDefLocation()
                except Exception:
                    pass
            payload = {
                'colors': self._read_colors(opts),
                'display': self._read_display(opts, active_style_profile),
                'aspectList': self._read_aspect_list(opts),
                'houseSystem': self._read_house_system(opts),
                'ayanamsha': self._read_ayanamsha(opts),
                'orbs': self._read_orbs(opts),
                'dignities': self._read_dignities(opts),
                'symbols': self._read_symbols(opts),
                'lunarMansions': self._read_lunar_mansions(opts),
                'speculum': self._read_speculum(opts),
                'defaultLocation': self._read_defloc(opts),
                'export': self._read_export(opts),
                'primaryDirections': self._read_primary_directions(opts),
                'profections': self._read_profections(opts),
                'revolutions': self._read_revolutions(opts),
                'quickCharts': self._read_quick_charts(opts),
                'stepAlerts': self._read_step_alerts(opts),
                'almutens': self._read_almutens(opts),
                'firdaria': self._read_firdaria(opts),
                'timeLords': self._read_time_lords(opts),
                'eclipses': self._read_eclipses(opts),
                'fixedStars': self._read_fixed_stars(opts),
                'asteroids': self._read_asteroids(opts),
                'relationshipCharts': self._read_relationship_charts(opts),
                'languages': self._read_languages(opts),
                'planetsPoints': self._read_planets_points(opts),
                'retainedListDisplay': self._read_retained_list_display(opts),
                'themePresets': self._read_theme_presets(opts, active_style_profile),
                'themeState': self._read_theme_state(opts, active_style_profile),
                'catalog': self._read_catalog(opts, active_style_profile),
                'settingsRegistry': settings_registry.registry_payload(),
            }
            from .primary_direction_preset_service import snapshot
            payload['primaryDirections']['userPresets'] = self._primary_direction_presets().state(
                snapshot(payload['primaryDirections'], opts), opts)
            payload['primaryDirections']['pointDefaults'] = self._primary_direction_point_defaults(opts)
            retained_list_data_key = self._retained_list_data_key_from_payload(payload)
            self._retained_list_data_key = retained_list_data_key
            payload['retainedListDataKey'] = retained_list_data_key
            payload['primaryDirectionsContextKey'] = self._primary_directions_context_key(payload)
            payload['primaryDirectionsDataKey'] = self._primary_directions_data_key(payload)
            payload['secondaryProgressionsDataKey'] = self.secondary_progressions_data_key(opts)
            # Built under the options lock, so a higher serial reflects every
            # mutation a lower one does; clients drop late, older responses.
            self._payload_serial += 1
            payload['payloadSerial'] = self._payload_serial
            return payload

    @staticmethod
    def _primary_directions_data_key(payload: Mapping[str, Any]) -> str:
        """Content identity of every option a PD-engine list reads.

        Circumambulation requests read the saved PD options, so its world is
        the PD context plus the saved PD fields. Like the PD list, it ignores
        the displayed house system and the chart's own node.
        """
        context = OptionsService._primary_directions_context(payload)
        context['primaryDirections'] = payload.get('primaryDirections', {})
        return OptionsService._retained_list_data_key_from_payload(context)

    @staticmethod
    def _primary_directions_context_key(payload: Mapping[str, Any]) -> str:
        """Options outside the PD list's explicit live-preview patch.

        Saving a previewed PD edit must not calculate the same rows again.
        """
        return OptionsService._retained_list_data_key_from_payload(
            OptionsService._primary_directions_context(payload))

    @staticmethod
    def _primary_directions_context(payload: Mapping[str, Any]) -> dict:
        """Option groups a PD-engine list reads, outside its own PD fields.

        The chart's node and Moon parallax correction stay in: the PD engine
        directs those bodies.  The chart's displayed house system is left out,
        with the Speculum family derived from it: every PD system directs its
        own P/R/C/T house geometry (``PrimDirs.house_system_for_primarydir``).
        Other canonical inputs (zodiac, points, etc.) still invalidate the list
        even when its primary-direction controls are unchanged.
        """
        context = {key: value for key, value in payload.items()
                   if key not in {'primaryDirections', 'retainedListDataKey', 'houseSystem'}}
        context['speculum'] = {
            key: value for key, value in payload.get('speculum', {}).items()
            if key != 'activeFamily'
        }
        return context

    def secondary_progressions_data_key(self, opts=None) -> str:
        """Current secondary-progression options key for ``opts`` (default:
        the live options): the engine-owned allowlist of every option the
        progression rows read (``secondary_directions.secondary_rows_options_key``)."""
        from engine import secondary_directions as _secondary_directions

        with self._lock:
            opts = self.options if opts is None else opts
            return _secondary_directions.secondary_rows_options_key(opts)

    @staticmethod
    def _retained_list_data_key_from_payload(payload: Mapping[str, Any]) -> str:
        """Content identity for option state that can alter retained data.

        Event sequence numbers authorize request ordering but cannot identify a
        reusable data world. Keep this key content-derived and omit projection,
        style, export and catalog data that retained lists never query.
        """
        semantic: dict[str, Any] = {}
        for group, value in payload.items():
            if group in _RETAINED_LIST_DATA_IGNORED_PAYLOAD_GROUPS:
                continue
            if group == 'primaryDirections' and isinstance(value, Mapping):
                semantic[group] = {
                    key: item for key, item in value.items()
                    if key not in ('userPresets', 'pointDefaults') and key not in _PD_LIST_DISPLAY_FIELDS
                }
                continue
            if group == 'asteroids' and isinstance(value, Mapping):
                semantic[group] = {key: item for key, item in value.items() if key != 'userSelections'}
                continue
            if group == 'display' and isinstance(value, Mapping):
                semantic[group] = {
                    key: item
                    for key, item in value.items()
                    if key not in _LIST_NEUTRAL_DISPLAY_FIELDS
                }
                continue
            if group == 'dignities' and isinstance(value, Mapping):
                semantic[group] = {
                    key: item
                    for key, item in value.items()
                    if key != 'showterms'
                }
                continue
            if group == 'eclipses' and isinstance(value, Mapping):
                semantic[group] = {
                    key: item
                    for key, item in value.items()
                    if key != 'prenatal_eclipse_mode'
                }
                continue
            semantic[group] = value
        encoded = json.dumps(
            semantic,
            sort_keys=True,
            separators=(',', ':'),
            ensure_ascii=True,
        ).encode('utf-8')
        return f"retained-v1:{hashlib.sha256(encoded).hexdigest()}"

    def get_retained_list_data_key(self) -> str:
        with self._lock:
            if self._retained_list_data_key is None:
                self.get_options()
            return str(self._retained_list_data_key)

    @staticmethod
    def _read_retained_list_display(opts) -> dict:
        """Projection-only body visibility shared by resident list renderers.

        These ids address rows already present in each list's canonical source
        universe. They must never participate in calculation/cache identity.
        """
        hidden: list[str] = []
        transcendental = list(getattr(opts, 'transcendental', ()) or ())
        for index, key in enumerate(('uranus', 'neptune', 'pluto')):
            if index >= len(transcendental) or not bool(transcendental[index]):
                hidden.append(f'planet:{key}')
        if not bool(getattr(opts, 'showapogee', True)):
            hidden.append('planet:apogee')
        if not bool(getattr(opts, 'showchiron', True)):
            hidden.append('planet:chiron')
        if not bool(getattr(opts, 'shownodes', True)):
            hidden.extend(('planet:nnode', 'planet:snode'))
        if not bool(getattr(opts, 'showlof', True)):
            hidden.append('point:fortune')
        if not bool(getattr(opts, 'showvertex', True)):
            hidden.append('point:vertex')
        if not bool(getattr(opts, 'showprenatalsyzygy', False)):
            hidden.append('point:syzygy')
        if not bool(getattr(opts, 'showprenataleclipse', False)):
            hidden.append('point:eclipse')
        return {
            'hiddenObjectIds': hidden,
            'directionGlyphColors': bool(getattr(opts, 'pdlistglyphcolors', False)),
        }

    def get_retained_list_display(self) -> dict:
        with self._lock:
            return self._read_retained_list_display(self.options)

    def get_sidebar_list_preferences(self) -> dict:
        """Small durable preference payload for retained sidebar lists.

        This deliberately bypasses the chart-options refresh fan-out: chooser,
        sorting, and drawer controls are presentation state and must not
        recalculate charts or invalidate retained list data.
        """
        with self._lock:
            opts = self.options
            normalized = opts._normalize_sidebar_list_preferences(
                getattr(opts, 'sidebar_list_preferences', None)
            )
            opts.sidebar_list_preferences = copy.deepcopy(normalized)
            return copy.deepcopy(normalized)

    def set_sidebar_list_preferences(self, patch: dict) -> dict:
        if not isinstance(patch, dict):
            raise ValueError('patch must be an object')
        with self._lock:
            opts = self.options
            current = opts._normalize_sidebar_list_preferences(
                getattr(opts, 'sidebar_list_preferences', None)
            )
            candidate = copy.deepcopy(current)
            for group in ('aspectList', 'transitList', 'synodicList', 'secondaryProgressions', 'vimshottari'):
                fields = patch.get(group)
                if not isinstance(fields, dict):
                    continue
                candidate[group] = {
                    **candidate.get(group, {}),
                    **fields,
                }
                if group == 'synodicList' and not any(
                    field in fields for field in ('planetIds', 'ingressesEnabled', 'synodicsEnabled')
                ) and any(field in fields for field in ('ingressPlanetIds', 'synodicPlanetIds')):
                    # Older callers author per-family sources; migrate their new
                    # choice instead of letting the saved shared planets mask it.
                    for field in ('planetIds', 'ingressesEnabled', 'synodicsEnabled'):
                        candidate[group].pop(field, None)
            normalized = opts._normalize_sidebar_list_preferences(candidate)
            if normalized != current:
                opts.sidebar_list_preferences = copy.deepcopy(normalized)
                if not opts.saveSidebarListPreferences():
                    raise RuntimeError('could not persist sidebar list preferences')
            return copy.deepcopy(normalized)

    def preview_options(self, patch: dict):
        """Return an in-memory options clone with a live-preview patch applied.

        This mirrors the wx PrimDirsLiveFrame path: settings controls mutate a
        preview copy for the visible list calculation, while persistence and
        global workspace refresh happen later through set_options().
        """
        if not isinstance(patch, dict) or not patch:
            return self.options
        with self._lock:
            opts = copy.deepcopy(self.options)
            for group, fields in patch.items():
                if not isinstance(fields, dict):
                    continue
                if group == 'primaryDirections':
                    self._apply_primary_directions(opts, fields)
                elif group == 'planetsPoints':
                    self._apply_planets_points(opts, fields)
                elif group == 'houseSystem':
                    self._apply_house_system(opts, fields)
                elif group == 'ayanamsha':
                    self._apply_ayanamsha(opts, fields)
            return opts

    def get_theme_state(self) -> dict:
        with self._lock:
            return self._read_theme_state(self.options)

    def get_style_profiles(self) -> dict:
        with self._lock:
            return self._style_profiles().payload()

    def get_style_profile_export(self, profile_id: str) -> dict:
        with self._lock:
            return self._style_profiles().profile(profile_id)

    def build_portable_style_profile_export(self, profile: dict, *, source_theme_name=None, expected_wheel_revision=None) -> dict:
        """Freeze a draft's local palette base into portable semantic values."""
        with self._lock:
            self._validate_style_lab_wheel_context(source_theme_name, expected_wheel_revision)
            source = self.migrate_wheel_profile(profile)
            if source.get('scope') != 'app':
                # The theme's own wheel (its base); user choices are not theme content.
                source = validate_style_profile({**{key: value for key, value in source.items() if key != 'wheelVisibility'},
                                                'wheelGeometry': self._capture_theme_wheel()})
            if source.get('basePresetId') is None:
                return source
            overrides = _profile_base_app_semantic_overrides(self.options, source)
            overrides.update(_profile_base_chart_semantic_overrides(self.options, source))
            overrides.update(source.get('overrides') or {})
            return validate_style_profile({
                **source,
                'basePresetId': None,
                'overrides': overrides,
            })

    def get_active_style_profile(self) -> Optional[dict]:
        with self._lock:
            return self._style_profiles().active_profile()

    @staticmethod
    def _style_lab_factory_theme_profile(name: str) -> dict:
        """Portable factory profile for one real Aries theme preset."""
        profile_id = _style_profile_id_from_theme_name(name)
        if profile_id is not None:
            raise StyleProfileError("saved user themes do not have factory profiles")
        if name not in PALETTE_PRESET_NAMES:
            raise StyleProfileError(f"unknown palette preset: {name!r}")
        builtin_profile = builtin_style_profile(name)
        if builtin_profile is not None:
            return builtin_profile
        overrides = {}
        if name in THEME_SIGNAL_COLORS:
            overrides['app.color.signal'] = list(THEME_SIGNAL_COLORS[name])
        if name in THEME_SURFACE_COLORS:
            overrides['app.color.surface'] = list(THEME_SURFACE_COLORS[name])
        return validate_style_profile({
            'kind': PROFILE_KIND,
            'profileSchemaVersion': PROFILE_SCHEMA_VERSION,
            'tokenSchemaVersion': TOKEN_SCHEMA_VERSION,
            'id': _style_lab_system_profile_id(name),
            'name': name,
            'scope': 'combined',
            'basePresetId': name,
            'overrides': overrides,
            'authoringOverrides': {},
            'appAuthoringOverrides': {},
            'chartStyleProfileV2': build_chart_style_profile_v2({}),
        })

    def _style_lab_theme_profile(self, name: str) -> dict:
        """Editable source profile for one real Aries theme preset.

        User themes and saved system-theme overrides retain their persistence
        identity. A system theme without a saved override resolves to its
        factory profile.
        """
        profile_id = _style_profile_id_from_theme_name(name)
        if profile_id is not None:
            return self._style_profiles().profile(profile_id)
        factory = self._style_lab_factory_theme_profile(name)
        try:
            return self._style_profiles().profile(str(factory['id']))
        except StyleProfileError:
            return factory

    def get_style_lab_theme_profile(self, name: str) -> dict:
        """Return an editable source without changing active app options."""
        with self._lock:
            return self._style_lab_theme_profile(name)

    def get_style_lab_factory_theme_profile(self, name: str) -> dict:
        """Return the immutable shipped definition for a system theme."""
        with self._lock:
            return self._style_lab_factory_theme_profile(name)

    def get_style_lab_theme_sources(self) -> dict:
        """Actual Theme presets plus their fully resolved preview tokens."""
        with self._lock:
            opts = self.options
            presets = self._read_theme_presets(opts, self._style_profiles().active_profile())
            sources = []
            for preset in presets:
                name = str(preset['name'])
                profile_id = _style_profile_id_from_theme_name(name)
                profile = self._style_lab_theme_profile(name)
                system = profile_id is None
                factory = (
                    self._style_lab_factory_theme_profile(name)
                    if system
                    else None
                )
                theme = _theme_state_payload(opts, profile)
                sources.append({
                    'name': name,
                    'label': str(preset.get('label') or name),
                    'profileId': profile_id,
                    'deletable': profile_id is not None,
                    'system': system,
                    'factoryModified': bool(
                        factory
                        and profile.get('contentHash') != factory.get('contentHash')
                    ),
                    'mode': theme['mode'],
                    'selected': bool(preset.get('selected')),
                    'basePresetId': profile.get('basePresetId'),
                    'appTokens': copy.deepcopy(theme['appTokens']),
                    'chartPalette': copy.deepcopy(theme['chartPalette']),
                    'chartData': copy.deepcopy(
                        theme['profileOverrides']['chartData']
                    ),
                    'appAuthoring': copy.deepcopy(
                        theme['profileOverrides']['appAuthoring']
                    ),
                })
            return {'sources': sources}

    def get_theme_presets(self) -> list:
        """Return the current built-in and user-authored app theme selectors."""
        with self._lock:
            return copy.deepcopy(
                self._read_theme_presets(
                    self.options,
                    self._style_profiles().active_profile(),
                )
            )

    def validate_style_profile_base(self, profile: Optional[dict]) -> dict:
        """Validate daemon-owned preset references without persisting a profile."""
        self._validate_style_profile_base(profile)
        return {'valid': True}

    def get_effective_style_chart_options(self, source_options=None):
        """Chart-color adapter for retained non-CSS renderer processes."""
        _, effective = self.get_style_chart_render_context(source_options)
        return effective

    def get_style_chart_render_context(self, source_options=None) -> tuple[Optional[dict], Any]:
        """Atomically pair the active profile with effective chart options."""
        with self._lock:
            profile = self._style_profiles().active_profile()
            effective = _effective_style_chart_options(source_options or self.options, profile)
            return profile, effective

    def get_active_style_profile_for_chart_render(self) -> Optional[dict]:
        """Return an isolated profile with its chart base resolved for export.

        The portable stored profile remains unchanged. The retained wx export
        renderer receives a semantic override map because it cannot consume
        ThemeState/CSS, and must match the effective on-screen chart palette.
        """
        with self._lock:
            profile = self._style_profiles().active_profile()
            if not profile:
                return None
            resolved = copy.deepcopy(profile)
            overrides = _profile_base_chart_semantic_overrides(self.options, profile)
            overrides.update(resolved.get('overrides') or {})
            resolved['overrides'] = overrides
            # This is an internal resolved render payload, not the portable
            # stored profile. Its stored content hash must not describe a body
            # after effective base values have been injected.
            resolved.pop('contentHash', None)
            return resolved

    def _validate_style_lab_wheel_context(self, source_theme_name, expected_wheel_revision):
        if source_theme_name is None and expected_wheel_revision is None:
            return
        # The wheel is part of the theme document and saved under the draft's
        # own revision; only the source theme identity is still checked here.
        wheel = self._wheel_presets()
        context = {'sourceThemeName': self._active_wheel_theme_source(), 'revision': wheel.revision}
        if source_theme_name is not None and source_theme_name != context['sourceThemeName']:
            from .style_draft_service import StyleDraftConflictError
            raise StyleDraftConflictError({'wheelContext': context})

    def restore_factory_style_profile(self, profile, *, source_theme_name=None, expected_wheel_revision=None):
        """Recall the factory wheel before persisting the restored theme's appearance."""
        with self._lock:
            self._validate_style_lab_wheel_context(source_theme_name, expected_wheel_revision)
            # A factory source lacking an authored wheel means pristine factory
            # recipes, never the migration receipt of its later saved edits.
            if profile.get('scope') != 'app' and 'wheelGeometry' not in profile:
                profile = {**profile, 'wheelGeometry': factory_theme_geometry()}
            profile = self.migrate_wheel_profile(profile)
            # Save first: the published wheel is read from the saved theme.
            result = self.save_style_profile(profile)
            wheel_changed = self._replace_theme_wheel(profile)
            if wheel_changed:
                self.options.saveAppearance1()
                result.update(geometryChanged=True, refreshedDocumentIds=self._refresh_all('display-overlay'),
                              refreshMode='display-overlay', listDataChanged=False)
            result['wheelPresets'] = self.get_wheel_presets()
            return result

    def save_style_profile(self, profile: dict, *, activate: bool = False, capture_wheel_composition: bool = False,
                           source_theme_name: Optional[str] = None, expected_wheel_revision: Optional[int] = None) -> dict:
        with self._lock:
            self._validate_style_lab_wheel_context(source_theme_name, expected_wheel_revision)
            profile = self.migrate_wheel_profile(profile)
            store = self._style_profiles()
            self._validate_style_profile_base(profile)
            before = store.active_profile()
            if capture_wheel_composition and profile.get('scope') != 'app':
                # Saves the theme's own wheel (its base), never the drawn
                # houses/terms/decans, so a user choice never becomes theme content.
                profile = {**{key: value for key, value in profile.items() if key != 'wheelVisibility'},
                           'wheelGeometry': self._capture_theme_wheel()}
            saved = store.upsert(profile, activate=activate)
            after = store.active_profile()
            result = self._style_profile_mutation_result(
                changed=self._active_style_profile_changed(before, after),
                profile=after,
                recall_geometry=activate,
            )
            result['profile'] = saved
            return result

    def activate_style_profile(self, profile_id: Optional[str]) -> dict:
        with self._lock:
            self._wheel_presets()
            store = self._style_profiles()
            before = store.active_profile()
            candidate = store.profile(profile_id) if profile_id is not None else None
            self._validate_style_profile_base(candidate)
            active = store.activate(profile_id)
            return self._style_profile_mutation_result(
                changed=self._active_style_profile_changed(before, active),
                profile=active,
                recall_geometry=True,
            )

    def rename_style_profile(self, profile_id: str, name: str) -> dict:
        with self._lock:
            profile = self._style_profiles().profile(profile_id)
            return self.save_style_profile({**profile, 'name': name})

    def delete_style_profile(self, profile_id: str) -> dict:
        with self._lock:
            store = self._style_profiles()
            before = store.active_profile()
            store.delete(profile_id)
            after = store.active_profile()
            return self._style_profile_mutation_result(
                changed=self._active_style_profile_changed(before, after),
                profile=after,
            )

    def migrate_legacy_style_tokens(self, values: dict, *, activate: bool = True) -> dict:
        with self._lock:
            store = self._style_profiles()
            before = store.active_profile()
            migration = store.migrate_legacy(values, activate=activate)
            after = store.active_profile()
            result = self._style_profile_mutation_result(
                changed=self._active_style_profile_changed(before, after),
                profile=after,
            )
            result['migration'] = migration
            return result

    def _style_profiles(self) -> StyleProfileStore:
        opts_dir = str(getattr(self.options, 'optsdirtxt', '') or '')
        if not opts_dir:
            raise StyleProfileError('options directory is unavailable')
        if self._style_profile_store is None or str(self._style_profile_store.path.parent) != opts_dir:
            self._style_profile_store = StyleProfileStore(opts_dir)
            self._style_profile_store.discard_profiles(
                _RETIRED_BUILTIN_STYLE_PROFILE_IDS
            )
            replacement = nasa_atlas_upgrade_for(
                self._style_profile_store.active_profile()
            )
            if replacement is None:
                replacement = susan_miller_upgrade_for(
                    self._style_profile_store.active_profile()
                )
            if replacement is not None:
                self._validate_style_profile_base(replacement)
                self._style_profile_store.upsert(replacement, activate=True)
            if not self._style_profile_store._load_error:
                self._style_profile_store.apply_override_migration(
                    ASTROLABE_COLOURS_MIGRATION_ID,
                    ASTROLABE_OVERRIDE_PREFIX,
                    shipped_astrolabe_overrides(),
                )
                self._migrate_theme_surfaces(self._style_profile_store)
        return self._style_profile_store

    def _migrate_theme_surfaces(self, store: StyleProfileStore) -> bool:
        """Give stored copies of the unified-surface palettes their surface.

        Each fill is what that stored profile already paints: its own
        background override, else its base preset's app background. Profiles
        with an authored surface, and every other profile, are left alone.
        """
        fills: dict[str, dict[str, Any]] = {}
        for summary in store.profile_summaries():
            profile_id = str(summary.get('id') or '')
            name = _style_lab_system_preset_name(summary)
            overrides = summary.get('overrides') or {}
            if name not in _THEME_SURFACE_MIGRATION_PRESETS or 'app.color.surface' in overrides:
                continue
            background = overrides.get('app.color.background')
            if background is None:
                base_values, use_app_base, _ = _style_profile_base_values(self.options, summary)
                background = _rgb(base_values.get('clrappbackground')) if use_app_base else None
            if background is not None:
                fills[profile_id] = {'app.color.surface': copy.deepcopy(background)}
        return store.fill_missing_overrides(_THEME_SURFACE_MIGRATION_ID, fills)

    @staticmethod
    def _active_style_profile_changed(before: Optional[dict], after: Optional[dict]) -> bool:
        before_identity = None if not before else (before.get('id'), before.get('contentHash'))
        after_identity = None if not after else (after.get('id'), after.get('contentHash'))
        return before_identity != after_identity

    @staticmethod
    def _validate_style_profile_base(profile: Optional[dict]) -> None:
        base_preset_id = (profile or {}).get('basePresetId')
        if (
            base_preset_id is not None
            and base_preset_id not in PALETTE_PRESET_NAMES
            and base_preset_id not in _LEGACY_STYLE_PROFILE_BASE_PRESETS
        ):
            raise StyleProfileError(f'unknown style profile base preset: {base_preset_id}')

    def _style_profile_mutation_result(self, *, changed: bool, profile: Optional[dict], recall_geometry=False) -> dict:
        refresh_mode = 'display-overlay'
        geometry_changed = False
        if recall_geometry:
            geometry_changed = self._replace_theme_wheel(profile)
            changed |= geometry_changed
            if geometry_changed:
                self.options.saveAppearance1()
        elif changed and getattr(self.options, 'wheel_presets_active', False):
            # Appearance activation/deletion can change source identity while
            # leaving the selected wheel preset and dimensions intact.
            self._hydrate_wheel_options(self._wheel_presets(), self.options)
        refreshed = self._refresh_all(refresh_mode) if changed else []
        return {
            'styleProfiles': self._style_profiles().payload(),
            'activeProfile': profile,
            'geometryChanged': geometry_changed,
            'themeState': self._read_theme_state(self.options),
            'refreshedDocumentIds': refreshed,
            'refreshMode': refresh_mode if changed else None,
        }

    def get_quickcharts_prompt_predicate(self) -> dict:
        """Saved quick-chart prompt predicate.

        Source twin: morin._should_prompt_quickcharts (morin.py:11607-11608)
        reads ``options.quickcharts_prompt`` (default True, options.py:576).
        wx quick-chart launchers (profections 'P', morin.py:19172-19178) prompt
        for the source datetime — defaulting to now — only when this is True;
        otherwise they open against the current launch context directly.
        """
        with self._lock:
            should = bool(getattr(self.options, 'quickcharts_prompt', True))
        return {'shouldPrompt': should}

    def get_timed_chart_show_radix_default(self) -> dict:
        """Default state for the timed-list ``Show Radix`` context-menu lens."""
        with self._lock:
            value = bool(getattr(self.options, 'timed_chart_show_radix_default', False))
        return {'showRadix': value}

    def get_progression_launch_predicate(self) -> dict:
        """Saved progression chart/list launcher mode.

        Source twin: morin._secondary_progression_launch_mode
        (morin.py:11620-11635) normalizes ``options.secondary_progression_launch_mode``
        to the QuickChartsOptDlg Chart/Table/Both enum. The wx launcher applies
        this mode to secondary, minor, and tertiary progression launches; solar
        arc remains chart-only because the source list builder returns no table.
        """
        with self._lock:
            try:
                mode = int(getattr(self.options, 'secondary_progression_launch_mode', 0))
            except Exception:
                mode = 0
        if mode not in (0, 1, 2):
            mode = 0
        return {'mode': mode}

    def get_primary_directions_launch_predicate(self) -> dict:
        """Saved Primary Directions launcher mode: 0 PDs-in-Chart chart,
        1 list, 2 both (default) — the progressions Chart/Table/Both enum."""
        with self._lock:
            return {'mode': primary_directions_launch_mode(self.options)}

    def get_revolution_location_predicate(self, kind: str, planet_type: Optional[int] = None) -> dict:
        """Return the saved wx Revolution location-mode predicate.

        Source twin: revolutionsoptdlg.RevolutionsOptDlg.check writes the three
        ``revolutions_*locationmode`` fields, and morin.py only prompts when the
        selected field is ``1`` (Ask).
        """
        normalized = str(kind or '').strip().lower().replace('_', '-')
        if normalized in ('solar', 'solar-return', 'solar-revolution'):
            attr = 'revolutions_solarlocationmode'
            public_kind = 'solar-revolution'
        elif normalized in ('lunar', 'lunar-return', 'lunar-revolution'):
            attr = 'revolutions_lunarlocationmode'
            public_kind = 'lunar-revolution'
        elif normalized in ('planetary', 'planetary-return', 'planetary-revolution'):
            attr = 'revolutions_planetslocationmode'
            public_kind = 'planetary-return'
        else:
            raise ValueError('unknown revolution kind')

        with self._lock:
            mode_value = int(getattr(self.options, attr, 0) or 0)
            shared_mode = getattr(self.options, 'supplementary_location', 'radix')
        mode = {0: 'default' if shared_mode == 'default' else 'natal',
                1: 'ask'}.get(mode_value, 'natal')
        return {
            'kind': public_kind,
            'planetType': planet_type,
            'optionAttr': attr,
            'locationMode': mode,
            'locationModeValue': mode_value,
            'shouldPrompt': mode == 'ask',
        }

    def _read_theme_state(self, opts, active_profile: Any = _ACTIVE_PROFILE_UNSET) -> dict:
        if active_profile is _ACTIVE_PROFILE_UNSET:
            active_profile = self._style_profiles().active_profile()
        payload = _theme_state_payload(opts, active_profile)
        palette_hash = _theme_payload_hash(payload)
        if palette_hash != self._theme_hash:
            self._theme_hash = palette_hash
            self._theme_version += 1
        return {
            **payload,
            'schemaVersion': THEME_STATE_SCHEMA_VERSION,
            'version': self._theme_version,
            'styleRevision': self._theme_version,
            'paletteHash': palette_hash,
            'styleHash': palette_hash,
        }

    @staticmethod
    def _normalized_pd_fixstars_sel(opts) -> list:
        """pdfixstarssel as a parallel-bool list the length of options.fixstars.

        Mirrors options._normalized_pdfixstarssel (options.py) so the React
        picker always sees one checkbox per catalog star, even if a stale pickle
        had a shorter/longer list."""
        fixstars_map = getattr(opts, 'fixstars', None) or {}
        length = len(fixstars_map)
        values = list(getattr(opts, 'pdfixstarssel', None) or [])
        out = [bool(v) for v in values[:length]]
        if len(out) < length:
            out.extend([False] * (length - len(out)))
        return out

    def _primary_direction_point_defaults(self, opts) -> dict:
        """Shipped promissor, significator and aspect choices.

        Directions settings' Default restores these when neither a saved
        preset nor a shipped engine preset owns the section. The fixed-star
        choice is carried by star code onto the current star catalog.
        """
        shipped = copy.copy(opts)
        for name in list(vars(opts)):
            attr = name[4:]
            if name.startswith('def_') and attr.startswith(('pd', 'prom', 'sig')):
                setattr(shipped, attr, copy.deepcopy(getattr(opts, name)))
        default_selection = list(getattr(opts, 'def_pdfixstarssel', None) or [])
        default_codes = {
            code for index, code in enumerate(getattr(opts, 'def_fixstars', None) or {})
            if index < len(default_selection) and default_selection[index]
        }
        shipped.pdfixstarssel = [code in default_codes for code in (getattr(opts, 'fixstars', None) or {})]
        fields = self._read_primary_directions(shipped)
        return {key: fields[key] for key in _PD_POINT_DEFAULT_FIELDS if key in fields}

    @staticmethod
    def _normalize_pd_in_chart_options(opts) -> bool:
        """Retire pseudo mode while preserving the old option object's slots."""
        projection = _normalize_pd_in_chart_projection(
            opts,
            getattr(opts, 'pdincharttyp', 0),
        )
        changed = getattr(opts, 'pdincharttyp', 0) != projection
        if changed:
            opts.pdincharttyp = projection
        if bool(getattr(opts, 'pdinchartsecmotion', False)):
            opts.pdinchartsecmotion = False
            changed = True
        return changed

    @staticmethod
    def _pd_fixstar_catalog(opts) -> list:
        """The candidate fixed stars for the PD selection picker.

        Transcribes fixstarspddlg.FixStarPDCatalog.read (fixstarspddlg.py:42-60):
        for each star code in options.fixstars, read the Swiss-Ephemeris display
        name (swe_fixstar_ut at JD 1950-01-01), apply the Shaula/Mula special
        case and the user alias map. Each entry's ``ordinal`` is its index in
        options.fixstars, matching the pdfixstarssel index contract."""
        fixstars_map = getattr(opts, 'fixstars', None) or {}
        jd = astrology.swe_julday(1950, 1, 1, 0.0, astrology.SE_GREG_CAL)
        catalog = []
        for ordinal, code in enumerate(fixstars_map.keys()):
            display = code
            try:
                ret, raw_name, dat, serr = astrology.swe_fixstar_ut(',' + code, jd, 0)
                star_name = raw_name[0].strip()
                parsed_code = ''
                if ',' in star_name:
                    parts = star_name.split(',', 1)
                    star_name = parts[0].strip()
                    parsed_code = parts[1].strip()
                if parsed_code == 'laSco' or star_name == 'Mula':
                    star_name = 'Shaula'
                display = star_name or code
            except Exception:
                display = code
            display = astrology.display_fixstar_name(code, opts, display)
            catalog.append({'ordinal': ordinal, 'code': code, 'name': display})
        return catalog

    def _read_primary_directions(self, opts) -> dict:
        """Live PrimDirs settings the desktop PrimDirsLiveFrame commits
        (primarydirsdlg.py fill()/check(), :1312-1761). EVERY control the wx
        PrimDirsPanel reads/writes is round-tripped here so the React settings
        panel renders the full surface. No OK/Cancel: set_options commits live
        exactly like the desktop's onLivePreviewControl path.

        The desktop key-block also derives a read-only coefficient
        (primarydirsdlg.py:907-917): for a Customer key it is 1/(deg+min/60+
        sec/3600); for a preset it is PrimDirs.staticData[sel][COEFF]. We expose
        it as a display-only field so the React Keys block can show it without
        recomputing anything in TS."""
        import primdirs as _primdirs
        self._normalize_pd_in_chart_options(opts)
        pdkeys = int(getattr(opts, 'pdkeys', 0))
        pdkeydeg = int(getattr(opts, 'pdkeydeg', 0))
        pdkeymin = int(getattr(opts, 'pdkeymin', 0))
        pdkeysec = int(getattr(opts, 'pdkeysec', 0))
        if pdkeys == _primdirs.PrimDirs.CUSTOMER:
            val = pdkeydeg + pdkeymin / 60.0 + pdkeysec / 3600.0
            pdkeycoeff = 1.0 / val if val != 0.0 else 0.0
        else:
            try:
                pdkeycoeff = _primdirs.PrimDirs.staticData[pdkeys][_primdirs.PrimDirs.COEFF]
            except (IndexError, TypeError):
                pdkeycoeff = 0.0
        return {
            # House system + sub-mode
            'primarydir': int(getattr(opts, 'primarydir', 0)),
            'pddefaultdirection': _primary_directions_default_direction(opts),
            'subprimarydir': int(getattr(opts, 'subprimarydir', 0)),
            # Latitude (Use SZ) + Bianchini / Morin excentric / Morin antiscia
            'subzodiacal': int(getattr(opts, 'subzodiacal', 0)),
            'bianchini': bool(getattr(opts, 'bianchini', False)),
            'morin_excentric': bool(getattr(opts, 'morin_excentric', False)),
            'morin_antiscia': bool(getattr(opts, 'morin_antiscia', False)),
            # Zodiacal options (2 bools + asc/mc as proms)
            'zodpromsigasps': [bool(v) for v in getattr(opts, 'zodpromsigasps', [])],
            'ascmchcsasproms': bool(getattr(opts, 'ascmchcsasproms', False)),
            'pdcusppromissors': bool(getattr(opts, 'pdcusppromissors', False)),
            # Promissor grid
            'promplanets': [bool(v) for v in getattr(opts, 'promplanets', [])],
            'pdantiscia': bool(getattr(opts, 'pdantiscia', False)),
            'pdmorinpromittorset': bool(getattr(opts, 'pdmorinpromittorset', False)),
            'pdmidpoints': bool(getattr(opts, 'pdmidpoints', False)),
            'pdterms': bool(getattr(opts, 'pdterms', False)),
            'pdfixstars': bool(getattr(opts, 'pdfixstars', False)),
            # Per-star PD selection list (the fixstarspddlg sub-dialog,
            # fixstarspddlg.py; option pdfixstarssel). Parallel-bool list indexed
            # by the star order in options.fixstars; consumed by
            # primdirs._pd_fixstar_selected (primdirs.py:497-511).
            'pdfixstarssel': self._normalized_pd_fixstars_sel(opts),
            'pdFixStarCatalog': self._pd_fixstar_catalog(opts),
            'pdFixStarMaxSelected': 200,  # FixStarPDSelectionModel.MAX_SELECTED
            'pdsecmotion': bool(getattr(opts, 'pdsecmotion', False)),
            'pdsecmotioniter': int(getattr(opts, 'pdsecmotioniter', 0)),
            'pdpromapogee': bool(getattr(opts, 'pdpromapogee', True)),
            'pdpromchiron': bool(getattr(opts, 'pdpromchiron', True)),
            'pdpromarabicparts': bool(getattr(opts, 'pdpromarabicparts', False)),
            'pdpromarabicpartname': str(getattr(opts, 'pdpromarabicpartname', '')),
            'pdpromarabicpartnames': pd_point_selection.arabic_part_names(opts, True),
            'pdpromasteroids': bool(getattr(opts, 'pdpromasteroids', False)),
            'pdpromasteroidnumbers': pd_point_selection.asteroid_numbers(opts, True),
            'pdcustomer': bool(getattr(opts, 'pdcustomer', False)),
            'pdcustomerlon': [int(v) for v in getattr(opts, 'pdcustomerlon', [0, 0, 0])[:3]],
            'pdcustomerlat': [int(v) for v in getattr(opts, 'pdcustomerlat', [0, 0, 0])[:3]],
            'pdcustomersouthern': bool(getattr(opts, 'pdcustomersouthern', False)),
            # pdlof[0] = promissor LoF, pdlof[1] = significator LoF
            'promlof': bool(getattr(opts, 'pdlof', [False, False])[0]),
            # Aspect grid (12 aspects + 2 parallels)
            'pdaspects': [bool(v) for v in getattr(opts, 'pdaspects', [])],
            'pdparallels': [bool(v) for v in getattr(opts, 'pdparallels', [])],
            # Significator grid
            'sigangles': [bool(v) for v in getattr(opts, 'sigangles', [])],
            'sighouses': bool(getattr(opts, 'sighouses', False)),
            'sigplanets': [bool(v) for v in getattr(opts, 'sigplanets', [])],
            'siglof': bool(getattr(opts, 'pdlof', [False, False])[1]),
            'pdsyzygy': bool(getattr(opts, 'pdsyzygy', False)),
            'pdsigapogee': bool(getattr(opts, 'pdsigapogee', True)),
            'pdsigchiron': bool(getattr(opts, 'pdsigchiron', True)),
            'pdsigvertex': bool(getattr(opts, 'pdsigvertex', False)),
            'pdcustomer2': bool(getattr(opts, 'pdcustomer2', False)),
            'pdcustomer2lon': [int(v) for v in getattr(opts, 'pdcustomer2lon', [0, 0, 0])[:3]],
            'pdcustomer2lat': [int(v) for v in getattr(opts, 'pdcustomer2lat', [0, 0, 0])[:3]],
            'pdcustomer2southern': bool(getattr(opts, 'pdcustomer2southern', False)),
            'pdsigarabicparts': bool(getattr(opts, 'pdsigarabicparts', False)),
            'pdsigarabicpartname': str(getattr(opts, 'pdsigarabicpartname', '')),
            'pdsigarabicpartnames': pd_point_selection.arabic_part_names(opts, False),
            'pdsigasteroids': bool(getattr(opts, 'pdsigasteroids', False)),
            'pdsigasteroidnumbers': pd_point_selection.asteroid_numbers(opts, False),
            # Circumambulation method
            'pdcircumoa': int(getattr(opts, 'pdcircumoa', 0)),
            'pdcircumprommode': int(getattr(opts, 'pdcircumprommode', 0)),
            # Revolutions / annual / list view
            'pdrevsunyearmode': int(getattr(opts, 'pdrevsunyearmode', 0)),
            'pdrevannualmode': int(getattr(opts, 'pdrevannualmode', 0)),
            'pdrevshownatalpromissors': bool(getattr(opts, 'pdrevshownatalpromissors', False)),
            'pdlistmode': int(getattr(opts, 'pdlistmode', 1)),
            'pdlistglyphcolors': bool(getattr(opts, 'pdlistglyphcolors', False)),
            # PDs-in-Chart options. These live beside the main PD settings in
            # React but retain their separate persistence file. The celestial
            # chart is Morinus' directed-significator frame and has no option.
            'pdinchartterrsecmotion': bool(getattr(opts, 'pdinchartterrsecmotion', False)),
            # Keys block
            'pdkeydyn': bool(getattr(opts, 'pdkeydyn', False)),
            'pdkeyd': int(getattr(opts, 'pdkeyd', 0)),
            'pdkeys': pdkeys,
            'pdkeydeg': pdkeydeg,
            'pdkeymin': pdkeymin,
            'pdkeysec': pdkeysec,
            'pdkeycoeff': float(pdkeycoeff),
            'useregressive': bool(getattr(opts, 'useregressive', False)),
            # 0 modern converse (sky turned back), 1 traditional converse
            # (significator carried to the promissor), 2 both.
            'pdconverse': int(getattr(opts, 'pdconverse', 0)),
            # Active Arabic-part names so the significator picker can list them.
            'arabicPartNames': self._active_arabic_part_names(opts),
            'pdAsteroidCatalog': self._pd_asteroid_catalog(opts),
        }

    @staticmethod
    def _pd_asteroid_catalog(opts) -> list:
        return [
            {'number': number, 'name': astrology.swe_get_planet_name(asteroid_model.asteroid_body_id(number))}
            for number in asteroid_model.normalize_asteroid_numbers(getattr(opts, 'asteroids', None))
        ]

    def _active_arabic_part_names(self, opts) -> list:
        """Mirror primarydirsdlg._get_active_arabic_part_names (:804-813):
        every Arabic part flagged active (item[4] truthy)."""
        names = []
        for item in getattr(opts, 'arabicparts', []) or []:
            try:
                if len(item) > 4 and not bool(item[4]):
                    continue
                names.append(item[0])
            except Exception:
                continue
        return names

    def _sync_pd_arabic_part_selection(self, opts, enabled_attr: str, name_attr: str) -> None:
        choices = self._active_arabic_part_names(opts)
        current = str(getattr(opts, name_attr, '') or '')
        if not bool(getattr(opts, enabled_attr, False)):
            return
        if current not in choices:
            setattr(opts, name_attr, choices[0] if choices else '')

    def _read_profections(self, opts) -> dict:
        """Annual-profection mode flags (the wx ProfectionsWnd radio submenu,
        profectionswnd.py:48-60). ``wholeSign`` is the Aries-added Hellenistic
        whole-sign ("by sign") vs continuous toggle; ``zodiacal``/``mundane``
        mirror the wx Zodiacal/Placidian radio."""
        return {
            'wholeSign': bool(getattr(opts, 'profwholesign', True)),
            'zodiacal': bool(getattr(opts, 'zodprof', True)),
            'useZodProjs': bool(getattr(opts, 'usezodprojsprof', False)),
            'solarReturnSnap': bool(getattr(opts, 'profections_solar_return_snap', False)),
        }

    def _apply_profections(self, opts, fields: dict) -> bool:
        changed = False
        if 'wholeSign' in fields:
            value = bool(fields['wholeSign'])
            if bool(getattr(opts, 'profwholesign', True)) != value:
                opts.profwholesign = value
                changed = True
        if 'zodiacal' in fields:
            value = bool(fields['zodiacal'])
            if bool(getattr(opts, 'zodprof', True)) != value:
                opts.zodprof = value
                changed = True
        if 'useZodProjs' in fields:
            value = bool(fields['useZodProjs'])
            if bool(getattr(opts, 'usezodprojsprof', False)) != value:
                opts.usezodprojsprof = value
                changed = True
        if 'solarReturnSnap' in fields:
            value = bool(fields['solarReturnSnap'])
            if bool(getattr(opts, 'profections_solar_return_snap', False)) != value:
                opts.profections_solar_return_snap = value
                changed = True
        return changed

    def _read_revolutions(self, opts) -> dict:
        """RevolutionsOptDlg fields (revolutionsoptdlg.py:7-168).

        The three location-mode values are consumed by
        ``get_revolution_location_predicate`` and the return launchers; lunar
        parent and Marr flags are consumed by the supplementary return builders
        and return-session rebuild paths.
        """
        solar_return_mode = str(getattr(opts, 'revolutions_solarreturnmode', 'standard') or 'standard')
        if solar_return_mode != solilunar.RETURN_MODE_TITHI_PRAVESHA:
            solar_return_mode = 'standard'
        lunar_return_mode = solilunar.normalize_return_mode(
            getattr(opts, 'revolutions_lunarreturnmode', solilunar.RETURN_MODE_LUNAR)
        )
        return {
            'revolutions_solaryearmode': int(getattr(opts, 'revolutions_solaryearmode', 0) or 0),
            'revolutions_solarlocationmode': int(getattr(opts, 'revolutions_solarlocationmode', 0) or 0),
            'revolutions_lunarlocationmode': int(getattr(opts, 'revolutions_lunarlocationmode', 0) or 0),
            'revolutions_planetslocationmode': int(getattr(opts, 'revolutions_planetslocationmode', 0) or 0),
            'revolutions_lunarparentmode': int(getattr(opts, 'revolutions_lunarparentmode', 0) or 0),
            'revolutions_solarreturnmode': solar_return_mode,
            'revolutions_lunarreturnmode': lunar_return_mode,
            'revsidereal_marr_solar': bool(getattr(opts, 'revsidereal_marr_solar', False)),
            'revsidereal_marr_lunar': bool(getattr(opts, 'revsidereal_marr_lunar', False)),
            'revsidereal_marr_planet': bool(getattr(opts, 'revsidereal_marr_planet', False)),
        }

    def _apply_revolutions(self, opts, fields: dict) -> bool:
        changed = False

        for attr in (
            'revolutions_solaryearmode',
            'revolutions_solarlocationmode',
            'revolutions_lunarlocationmode',
            'revolutions_planetslocationmode',
            'revolutions_lunarparentmode',
        ):
            if attr not in fields:
                continue
            try:
                value = 1 if int(fields[attr]) == 1 else 0
            except (TypeError, ValueError):
                continue
            if int(getattr(opts, attr, 0) or 0) != value:
                setattr(opts, attr, value)
                changed = True

        if 'revolutions_solarreturnmode' in fields:
            value = str(fields.get('revolutions_solarreturnmode') or 'standard')
            if value != solilunar.RETURN_MODE_TITHI_PRAVESHA:
                value = 'standard'
            if str(getattr(opts, 'revolutions_solarreturnmode', 'standard') or 'standard') != value:
                opts.revolutions_solarreturnmode = value
                changed = True
            if value == solilunar.RETURN_MODE_TITHI_PRAVESHA and bool(getattr(opts, 'revsidereal_marr_solar', False)):
                opts.revsidereal_marr_solar = False
                changed = True

        if 'revolutions_lunarreturnmode' in fields:
            value = solilunar.normalize_return_mode(fields.get('revolutions_lunarreturnmode'))
            if solilunar.normalize_return_mode(getattr(opts, 'revolutions_lunarreturnmode', None)) != value:
                opts.revolutions_lunarreturnmode = value
                changed = True
            if value != solilunar.RETURN_MODE_LUNAR and bool(getattr(opts, 'revsidereal_marr_lunar', False)):
                opts.revsidereal_marr_lunar = False
                changed = True

        for attr in (
            'revsidereal_marr_solar',
            'revsidereal_marr_lunar',
            'revsidereal_marr_planet',
        ):
            if attr not in fields:
                continue
            value = bool(fields[attr])
            if bool(getattr(opts, attr, False)) != value:
                setattr(opts, attr, value)
                changed = True
            if attr == 'revsidereal_marr_solar' and value:
                if getattr(opts, 'revolutions_solarreturnmode', 'standard') != 'standard':
                    opts.revolutions_solarreturnmode = 'standard'
                    changed = True
            elif attr == 'revsidereal_marr_lunar' and value:
                if solilunar.normalize_return_mode(getattr(opts, 'revolutions_lunarreturnmode', None)) != solilunar.RETURN_MODE_LUNAR:
                    opts.revolutions_lunarreturnmode = solilunar.RETURN_MODE_LUNAR
                    changed = True

        if changed:
            try:
                revolutions._LUNAR_MONTH_HIT_CACHE.clear()
                revolutions._PLANETARY_MONTH_HIT_CACHE.clear()
            except Exception:
                pass
        return changed

    def _read_almutens(self, opts) -> dict:
        """Chart-Almuten scoring weights (almutenchartdlg.AlmutenChartDlg
        fill()/check(), almutenchartdlg.py:331-415). Every control the wx dialog
        edits is round-tripped: the triplicity-ruler radio (oneruler), the
        day/night-orb toggle, the five essential-dignity weights, the accidental
        toggle, the twelve house-place weights, three Sun-phase weights, the
        day/hour-ruler weights, and the Mercury-in-Virgo exaltation toggle. A
        change recalculates every chart's almuten (Chart.recalc fan-out subsumes
        the desktop horoscope.recalcAlmutens, morin.py:20876)."""
        return {
            'oneruler': bool(getattr(opts, 'oneruler', True)),
            'usedaynightorb': bool(getattr(opts, 'usedaynightorb', False)),
            'dignityscores': [int(v) for v in (getattr(opts, 'dignityscores', None) or [])],
            'useaccidental': bool(getattr(opts, 'useaccidental', True)),
            'housescores': [int(v) for v in (getattr(opts, 'housescores', None) or [])],
            'sunphases': [int(v) for v in (getattr(opts, 'sunphases', None) or [])],
            'dayhourscores': [int(v) for v in (getattr(opts, 'dayhourscores', None) or [])],
            'useexaltationmercury': bool(getattr(opts, 'useexaltationmercury', False)),
        }

    def _apply_almutens(self, opts, fields: dict) -> bool:
        """Write AlmutenChartDlg.check() fields (almutenchartdlg.py:369-415).
        Bool scalars set directly; the four int vectors are clamped per the wx
        IntValidator ranges (dignity/sun/dayhour 0..5/0..10, houses 0..12) and
        written IN PLACE to preserve options.py list identity. dignityscores is
        also read-only-exposed in the dignities group; here it is the editable
        owner (the wx AlmutenChartDlg and DignitiesDlg share opts.dignityscores)."""
        changed = False
        for attr in ('oneruler', 'usedaynightorb', 'useaccidental', 'useexaltationmercury'):
            if attr in fields:
                value = bool(fields[attr])
                if bool(getattr(opts, attr, False)) != value:
                    setattr(opts, attr, value)
                    changed = True
        # (attr, length, min, max) — wx IntValidator bounds.
        for attr, length, lo, hi in (
            ('dignityscores', 5, 0, 5),
            ('housescores', 12, 0, 12),
            ('sunphases', 3, 0, 5),
            ('dayhourscores', 2, 0, 10),
        ):
            if attr not in fields or not isinstance(fields[attr], (list, tuple)):
                continue
            current = getattr(opts, attr, None)
            if not isinstance(current, list) or len(current) < length:
                continue
            for i in range(length):
                if i >= len(fields[attr]):
                    continue
                try:
                    value = int(fields[attr][i])
                except (TypeError, ValueError):
                    continue
                value = max(lo, min(hi, value))
                if current[i] != value:
                    current[i] = value
                    changed = True
        return changed

    def _read_firdaria(self, opts) -> dict:
        """Firdaria nocturnal order (firdariadlg.FirdariaDlg, firdariadlg.py:74-85):
        ``isfirbonatti`` True = Bonatus order, False = Al-Biruni."""
        return {'isfirbonatti': bool(getattr(opts, 'isfirbonatti', True))}

    def _apply_firdaria(self, opts, fields: dict) -> bool:
        changed = False
        if 'isfirbonatti' in fields:
            value = bool(fields['isfirbonatti'])
            if bool(getattr(opts, 'isfirbonatti', True)) != value:
                opts.isfirbonatti = value
                changed = True
        return changed

    def _read_time_lords(self, opts) -> dict:
        """The Time Lord list choices every chart shares
        (tables_service.TIME_LORD_SHARED_BINDING_OPTIONS, and Vimshottari's
        saved list preferences), with the choices Settings offers."""
        import zodiacalreleasing
        import common

        from . import tables_service as ts

        def planet_name(body_id: int) -> str:
            key = common._PLANET_NAME_KEYS[body_id]
            return mtexts.txts.get(key, key)

        vimshottari = opts._normalize_sidebar_list_preferences(
            getattr(opts, 'sidebar_list_preferences', None)
        )['vimshottari']
        releaser = str(getattr(opts, 'zr_releaser', zodiacalreleasing.RELEASER_SPIRIT))
        releasers = [
            {'value': zodiacalreleasing.RELEASER_SPIRIT, 'label': ts._txt('ZRReleaserSpirit', 'Spirit (Daimon)')},
            {'value': zodiacalreleasing.RELEASER_FORTUNE, 'label': ts._txt('ZRReleaserFortune', 'Fortune')},
            {'value': zodiacalreleasing.RELEASER_SIGN, 'label': ts._txt('ZRReleaserManual', 'Manual sign')},
        ]
        if releaser not in zodiacalreleasing.VALID_RELEASERS:
            name = zodiacalreleasing.arabic_part_name_from_releaser(releaser)
            if name:
                releasers.insert(2, {'value': releaser, 'label': name})
        profect_from = str(getattr(opts, 'profections_profect_from', 'asc') or 'asc')
        profect_choices = [
            {'value': 'asc', 'label': mtexts.txts.get('Asc', 'Asc')},
            {'value': 'mc', 'label': mtexts.txts.get('MC', 'MC')},
            *(
                {'value': f'body:{body_id}', 'label': planet_name(body_id)}
                for body_id in range(7)
            ),
            {'value': 'fortune', 'label': mtexts.txts.get('LotOfFortune', 'Fortuna')},
        ]
        if profect_from not in {choice['value'] for choice in profect_choices} and profect_from.startswith('body:'):
            try:
                profect_choices.insert(-1, {
                    'value': profect_from,
                    'label': planet_name(int(profect_from[5:])),
                })
            except (TypeError, ValueError, IndexError, KeyError):
                pass

        def choices(pairs):
            return [{'value': token, 'label': label} for token, label in pairs]

        return {
            'vimshottariAnchor': vimshottari['anchor'],
            'vimshottariStartStar': vimshottari['startStar'],
            'vimshottariYearDays': vimshottari['yearDays'],
            'vimshottariAyanamsha': vimshottari['ayanamsha'],
            'firdariaBonatti': bool(getattr(opts, 'isfirbonatti', True)),
            'decennialStartToken': str(getattr(opts, 'decennial_start_token', 'valens_apheta')),
            'decennialAphetaHouseSystem': str(getattr(opts, 'decennial_apheta_house_system', 'whole_sign')),
            'decennialOverlapResolution': str(getattr(opts, 'decennial_overlap_resolution', 'table')),
            'decennialLowerLevelMethod': str(getattr(opts, 'decennial_lower_level_method', 'proportional')),
            'triplicityExtendedDepth': bool(getattr(opts, 'triplicity_extended_depth', False)),
            'zrReleaser': releaser,
            'zrApplySpiritShift': bool(getattr(opts, 'zr_apply_spirit_shift', True)),
            'profectionsMainsigs': bool(getattr(opts, 'profections_mainsigs', True)),
            'profectionsMonthlySteps12': bool(getattr(opts, 'profections_monthly_steps12', True)),
            'profectionsProfectFrom': profect_from,
            'choices': {
                'decennialStart': choices(ts._DECENNIAL_START_OPTIONS),
                'decennialAphetaHouseSystem': choices(ts._DECENNIAL_HOUSE_SYSTEM_OPTIONS),
                'decennialOverlapResolution': choices(ts._DECENNIAL_OVERLAP_OPTIONS),
                'decennialLowerLevelMethod': choices(ts._DECENNIAL_LOWER_LEVEL_METHOD_OPTIONS),
                'zrReleaser': releasers,
                'profectFrom': profect_choices,
                'vimshottariAyanamsha': [
                    {'value': int(index), 'label': str(label)}
                    for index, label in mtexts.ayanamsha_display_entries()
                ],
                'profectionsDisplay': [
                    {'value': True, 'label': ts._txt('ProfsMainSignificatorsOnly', 'Main significators only')},
                    {'value': False, 'label': ts._txt('ProfsAll', 'All')},
                ],
                'profectionsMonthly': [
                    {'value': True, 'label': ts._txt('Steps12', '12 steps')},
                    {'value': False, 'label': ts._txt('Steps13', '13 steps')},
                ],
            },
            'labels': {
                'zrSpiritShift': ts._txt('ZRApplySpiritShift', 'Apply Spirit↔Fortune shift'),
            },
        }

    # timeLords field -> (options attribute, allowed values or a type).
    _TIME_LORD_OPTION_FIELDS = {
        'firdariaBonatti': ('isfirbonatti', bool),
        'decennialStartToken': ('decennial_start_token', frozenset({
            'valens_apheta', 'sect', 'sun', 'moon', 'mercury', 'venus', 'mars', 'jupiter', 'saturn',
            'asc', 'mc', 'prenatal_new_moon', 'fortune',
        })),
        'decennialAphetaHouseSystem': ('decennial_apheta_house_system', frozenset({'whole_sign', 'porphyry'})),
        'decennialOverlapResolution': ('decennial_overlap_resolution', frozenset({'table', 'sun_ray', 'moon_ray'})),
        'decennialLowerLevelMethod': ('decennial_lower_level_method', frozenset({'proportional', 'repeating_cycles'})),
        'triplicityExtendedDepth': ('triplicity_extended_depth', bool),
        'zrReleaser': ('zr_releaser', str),
        'zrApplySpiritShift': ('zr_apply_spirit_shift', bool),
        'profectionsMainsigs': ('profections_mainsigs', bool),
        'profectionsMonthlySteps12': ('profections_monthly_steps12', bool),
        'profectionsProfectFrom': ('profections_profect_from', str),
    }
    _TIME_LORD_VIMSHOTTARI_FIELDS = {
        'vimshottariAnchor': 'anchor',
        'vimshottariStartStar': 'startStar',
        'vimshottariYearDays': 'yearDays',
        'vimshottariAyanamsha': 'ayanamsha',
    }

    def _apply_time_lords(self, opts, fields: dict) -> bool:
        """Write the shared Time Lord choices. Returns whether any changed;
        Vimshottari's are its saved list preferences (persisted here)."""
        import zodiacalreleasing

        changed = False
        for field, (attr, allowed) in self._TIME_LORD_OPTION_FIELDS.items():
            if field not in fields:
                continue
            raw = fields[field]
            if allowed is bool:
                value = bool(raw)
            else:
                raw_str = str(raw or '').strip()
                if attr == 'profections_profect_from':
                    value = raw_str
                elif attr == 'zr_releaser':
                    value = raw_str if zodiacalreleasing.is_arabic_part_releaser_token(raw_str) else raw_str.lower()
                else:
                    value = raw_str.lower()
                if isinstance(allowed, frozenset) and value not in allowed:
                    continue
                if attr == 'zr_releaser' and (
                    value not in zodiacalreleasing.VALID_RELEASERS
                    and not zodiacalreleasing.is_arabic_part_releaser_token(value)
                ):
                    continue
                if attr == 'profections_profect_from' and not (
                    value in {'asc', 'mc', 'fortune'} or re.fullmatch(r'body:\d+', value)
                ):
                    continue
            if getattr(opts, attr, None) != value:
                setattr(opts, attr, value)
                changed = True
        vimshottari_patch = {
            key: fields[field]
            for field, key in self._TIME_LORD_VIMSHOTTARI_FIELDS.items()
            if field in fields
        }
        if vimshottari_patch:
            current = opts._normalize_sidebar_list_preferences(
                getattr(opts, 'sidebar_list_preferences', None)
            )
            candidate = copy.deepcopy(current)
            candidate['vimshottari'] = {**candidate.get('vimshottari', {}), **vimshottari_patch}
            normalized = opts._normalize_sidebar_list_preferences(candidate)
            if normalized != current:
                opts.sidebar_list_preferences = copy.deepcopy(normalized)
                if not opts.saveSidebarListPreferences():
                    raise RuntimeError('could not persist sidebar list preferences')
                changed = True
        return changed

    def _read_eclipses(self, opts) -> dict:
        """Eclipse chart-moment radio (morin._set_eclipse_chart_moment_mode,
        morin.py:958-976). ``eclipse_chart_moment`` is one of the two string
        enums options.Options.ECLIPSE_CHART_MOMENT_* (options.py:57-58) and is
        persisted by saveQuickCharts (options.py:2734)."""
        import options as _options
        mode = str(getattr(opts, 'eclipse_chart_moment',
                           _options.Options.ECLIPSE_CHART_MOMENT_EXACT))
        if mode not in (_options.Options.ECLIPSE_CHART_MOMENT_EXACT,
                        _options.Options.ECLIPSE_CHART_MOMENT_MAXIMUM):
            mode = _options.Options.ECLIPSE_CHART_MOMENT_EXACT
        prenatal_mode = str(getattr(
            opts,
            'prenatal_eclipse_mode',
            _options.Options.PRENATAL_ECLIPSE_SOLAR_AND_LUNAR,
        ))
        if prenatal_mode not in (
                _options.Options.PRENATAL_ECLIPSE_SOLAR_ONLY,
                _options.Options.PRENATAL_ECLIPSE_SOLAR_AND_LUNAR):
            prenatal_mode = _options.Options.PRENATAL_ECLIPSE_SOLAR_AND_LUNAR
        return {
            'eclipse_chart_moment': mode,
            'prenatal_eclipse_mode': prenatal_mode,
        }

    def _apply_eclipses(self, opts, fields: dict) -> bool:
        import options as _options
        changed = False
        if 'eclipse_chart_moment' in fields:
            value = str(fields['eclipse_chart_moment'])
            if value not in (_options.Options.ECLIPSE_CHART_MOMENT_EXACT,
                             _options.Options.ECLIPSE_CHART_MOMENT_MAXIMUM):
                value = _options.Options.ECLIPSE_CHART_MOMENT_EXACT
            if getattr(opts, 'eclipse_chart_moment',
                       _options.Options.ECLIPSE_CHART_MOMENT_EXACT) != value:
                opts.eclipse_chart_moment = value
                changed = True
        if 'prenatal_eclipse_mode' in fields:
            value = str(fields['prenatal_eclipse_mode'])
            if value not in (
                    _options.Options.PRENATAL_ECLIPSE_SOLAR_ONLY,
                    _options.Options.PRENATAL_ECLIPSE_SOLAR_AND_LUNAR):
                value = _options.Options.PRENATAL_ECLIPSE_SOLAR_AND_LUNAR
            if getattr(
                    opts,
                    'prenatal_eclipse_mode',
                    _options.Options.PRENATAL_ECLIPSE_SOLAR_AND_LUNAR) != value:
                opts.prenatal_eclipse_mode = value
                changed = True
        return changed

    def _read_fixed_stars(self, opts) -> dict:
        """Fixed-stars which-stars picker (fixstarsdlg.FixStarsDlg).

        ``options.fixstars`` is a {code: orb} dict (options.py:525); its KEYS are
        the active stars. The Orbs tab already edits the per-star orbs; this group
        exposes the full SE catalog so the skin can choose the active set. The
        alias map carries the standard display name per code
        (fixstarsdlg.py:340-354). The catalog itself is identity-deduplicated
        and uses the shared naming resolver so the picker, tables, and wheel
        agree. Indian catalog aliases are opt-in and off by default."""
        catalog = _read_fixstar_catalog()
        alias_map = _read_fixstar_alias_map(opts)
        selected = list((getattr(opts, 'fixstars', None) or {}).keys())
        defaults = list((getattr(opts, 'def_fixstars', None) or {}).keys())
        return {
            'catalog': [
                {
                    **row,
                    'name': str(astrology.display_fixstar_name(
                        str(row['code']), opts, row['name'])),
                }
                for row in catalog
            ],
            'selectedCodes': [str(c) for c in selected],
            'aliasMap': {str(k): str(v) for k, v in alias_map.items()},
            'useIndianFixstarNames': bool(
                getattr(opts, 'useIndianFixstarNames', False)),
            # FixStarSelectionModel.MAX_SELECTED (fixstarsdlg.py:118).
            'maxSelected': 200,
            'defaultCodes': [str(c) for c in defaults],
        }

    def search_asteroid_catalog(self, query: str = '', limit: int = 120) -> dict:
        """Search the compact named catalogue; exact MPC numbers always work."""
        try:
            limit = max(1, min(200, int(limit)))
        except (TypeError, ValueError):
            limit = 120
        normalized = str(query or '').strip().casefold()
        numeric = None
        if normalized.isdigit():
            candidate = int(normalized)
            if 1 <= candidate <= 999999 and candidate != 134340:
                numeric = candidate

        matches: list[int] = []
        seen: set[int] = set()
        if numeric is not None:
            matches.append(numeric)
            seen.add(numeric)
        elif not normalized:
            matches.extend(asteroid_model.POPULAR_ASTEROID_NUMBERS)
            seen.update(asteroid_model.POPULAR_ASTEROID_NUMBERS)
        for number, name in _read_asteroid_name_catalog():
            if normalized and normalized not in str(number) and normalized not in name.casefold():
                continue
            if number in seen:
                continue
            seen.add(number)
            matches.append(number)
            if len(matches) >= limit:
                break
        return {
            'rows': [_asteroid_catalog_row(self.options, number) for number in matches[:limit]],
            'query': str(query or ''),
            'truncated': len(matches) >= limit,
        }

    def install_asteroid_ephemeris(self, number: int) -> dict:
        """Install one selected Swiss asteroid file outside the options lock."""
        try:
            number = int(number)
        except (TypeError, ValueError) as exc:
            raise ValueError('invalid asteroid number') from exc
        if not 1 <= number <= 999999 or number == 134340:
            raise ValueError('asteroid number out of range')
        opts = self.options
        if _asteroid_ephemeris_installed(opts, number):
            return _asteroid_catalog_row(opts, number)

        raw_root = str(getattr(opts, 'asteroid_ephe_path', '') or '').strip()
        if not raw_root:
            raise ValueError('asteroid ephemeris directory unavailable')
        root = Path(raw_root)
        long_path, short_path = _asteroid_ephemeris_candidates(root, number)
        long_path.parent.mkdir(parents=True, exist_ok=True)
        context = download_context()
        for target in (long_path, short_path):
            url = f'{_ASTEROID_DOWNLOAD_ROOT}/ast{number // 1000}/{target.name}'
            temp_name = ''
            try:
                request = urllib.request.Request(url, headers={'User-Agent': 'Aries/1 asteroid installer'})
                with urllib.request.urlopen(request, timeout=30, context=context) as response:
                    declared = response.headers.get('Content-Length')
                    if declared and int(declared) > _ASTEROID_DOWNLOAD_MAX_BYTES:
                        raise ValueError('asteroid ephemeris file is too large')
                    with tempfile.NamedTemporaryFile(
                            mode='wb', delete=False, dir=target.parent,
                            prefix=f'.{target.name}.') as handle:
                        temp_name = handle.name
                        total = 0
                        prefix = b''
                        while True:
                            chunk = response.read(64 * 1024)
                            if not chunk:
                                break
                            if not prefix:
                                prefix = chunk[:32]
                            total += len(chunk)
                            if total > _ASTEROID_DOWNLOAD_MAX_BYTES:
                                raise ValueError('asteroid ephemeris file is too large')
                            handle.write(chunk)
                if not prefix.startswith(b'SWISSEPH'):
                    raise ValueError('invalid asteroid ephemeris response')
                os.replace(temp_name, target)
                return _asteroid_catalog_row(opts, number)
            except (OSError, ValueError, urllib.error.URLError) as exc:
                logger.warning('asteroid %s download failed from %s: %s', number, url, exc)
                if temp_name:
                    try:
                        Path(temp_name).unlink(missing_ok=True)
                    except OSError:
                        pass
        raise ValueError(
            f'asteroid {number} is not available from the Swiss Ephemeris mirror'
        )

    def _read_asteroids(self, opts) -> dict:
        selected = asteroid_model.normalize_asteroid_numbers(
            getattr(opts, 'asteroids', None),
            getattr(opts, 'def_asteroids', asteroid_model.DEFAULT_ASTEROID_NUMBERS),
        )
        defaults = asteroid_model.normalize_asteroid_numbers(
            getattr(opts, 'def_asteroids', None),
            asteroid_model.DEFAULT_ASTEROID_NUMBERS,
        )
        selections = self._asteroid_selections()
        return {
            'userSelections': selections.state(selected) if selections else None,
            'selectedNumbers': selected,
            'selectedRows': [_asteroid_catalog_row(opts, number) for number in selected],
            'defaultNumbers': defaults,
            'maxSelected': asteroid_model.MAX_SELECTED_ASTEROIDS,
            'conjunctionOrb': float(getattr(opts, 'asteroid_orb_conjunction', 1.5)),
            'oppositionOrb': float(getattr(opts, 'asteroid_orb_opposition', 1.5)),
            'outerRingAll': bool(getattr(opts, 'asteroid_outer_ring_all', False)),
        }

    @staticmethod
    def _apply_asteroids(opts, fields: dict) -> tuple[bool, bool]:
        selection_changed = False
        orb_changed = False
        if 'selectedNumbers' in fields and isinstance(fields['selectedNumbers'], (list, tuple)):
            selected = asteroid_model.normalize_asteroid_numbers(
                fields['selectedNumbers'],
                getattr(opts, 'def_asteroids', asteroid_model.DEFAULT_ASTEROID_NUMBERS),
            )
            for number in selected:
                if not _asteroid_ephemeris_installed(opts, number):
                    raise ValueError(f'asteroid {number} ephemeris is not installed')
            current = asteroid_model.normalize_asteroid_numbers(
                getattr(opts, 'asteroids', None),
                getattr(opts, 'def_asteroids', asteroid_model.DEFAULT_ASTEROID_NUMBERS),
            )
            if selected != current:
                opts.asteroids = selected
                selection_changed = True
        for field, attr in (
            ('conjunctionOrb', 'asteroid_orb_conjunction'),
            ('oppositionOrb', 'asteroid_orb_opposition'),
        ):
            if field not in fields:
                continue
            try:
                value = float(fields[field])
            except (TypeError, ValueError):
                continue
            if not 0.0 <= value <= 6.0:
                continue
            if float(getattr(opts, attr, 1.5)) != value:
                setattr(opts, attr, value)
                orb_changed = True
        if 'outerRingAll' in fields:
            value = bool(fields['outerRingAll'])
            if bool(getattr(opts, 'asteroid_outer_ring_all', False)) != value:
                opts.asteroid_outer_ring_all = value
                orb_changed = True
        return selection_changed, orb_changed

    def _sync_asteroids_on_open_charts(self, *, rebuild: bool) -> None:
        """Sync detached options and rematerialize selected rows before paint."""
        for obj in self._open_chart_objects():
            chart_opts = getattr(obj, 'options', None)
            if chart_opts is None or chart_opts is self.options:
                continue
            chart_opts.asteroids = list(getattr(self.options, 'asteroids', ()))
            chart_opts.asteroid_orb_conjunction = float(
                getattr(self.options, 'asteroid_orb_conjunction', 1.5))
            chart_opts.asteroid_orb_opposition = float(
                getattr(self.options, 'asteroid_orb_opposition', 1.5))
            chart_opts.asteroid_outer_ring_all = bool(
                getattr(self.options, 'asteroid_outer_ring_all', False))
            chart_opts.asteroid_ephe_path = str(
                getattr(self.options, 'asteroid_ephe_path', ''))
            rebuild_method = getattr(obj, 'rebuildAsteroids', None)
            if rebuild and callable(rebuild_method):
                rebuild_method()

    def _apply_fixed_stars(self, opts, fields: dict) -> tuple[bool, bool]:
        """Apply the which-stars selection (fixstarsdlg.FixStarsDlg.check,
        fixstarsdlg.py:501-549).

        ``selectedCodes`` is the new active set. An empty list is a real
        selection (Deselect all) and clears every star; the wx fallback to
        ``def_fixstars`` (fixstarsdlg.py:507-508) reset Deselect all at once. A
        non-empty list with no catalog code is ignored. The resulting ``options.fixstars``
        keeps each retained code's existing orb and assigns ``def_fixstarsorb``
        (chart.py:501 = 1.5) to newly added codes (fixstarsdlg.py:536-544). The
        preferred-name map is independent of selection and is never rewritten
        by a checkbox click. Returns ``(selection_changed, naming_changed)`` so
        a naming-only change never rebuilds or recalculates chart objects."""
        naming_changed = False
        if 'useIndianFixstarNames' in fields:
            value = bool(fields.get('useIndianFixstarNames'))
            if bool(getattr(opts, 'useIndianFixstarNames', False)) != value:
                opts.useIndianFixstarNames = value
                naming_changed = True

        if 'selectedCodes' not in fields:
            return False, naming_changed
        raw = fields.get('selectedCodes')
        if not isinstance(raw, (list, tuple)):
            return False, naming_changed

        import chart as _chart

        current = getattr(opts, 'fixstars', None) or {}
        valid_codes = {str(row['code']) for row in _read_fixstar_catalog() if row['code']}

        # Preserve catalog/selection order, dedupe, honour the 200 cap and the
        # catalog membership (FixStarSelectionModel limits + validity).
        selected: list[str] = []
        seen: set[str] = set()
        for code in raw:
            code = str(code)
            if not code or code in seen:
                continue
            if valid_codes and code not in valid_codes:
                continue
            seen.add(code)
            selected.append(code)
            if len(selected) >= 200:
                break

        if raw and not selected:
            return False, naming_changed

        # Did the active key set change? (order-insensitive, matching check()).
        changed = set(selected) != set(current.keys())
        if not changed:
            return False, naming_changed

        new_fixstars: dict = {}
        for code in selected:
            if code in current:
                new_fixstars[code] = current[code]
            else:
                new_fixstars[code] = _chart.Chart.def_fixstarsorb
        saved_orbs = fixed_star_orbs.individual_orbs(opts)
        for code in new_fixstars:
            if code not in current and code in saved_orbs:
                new_fixstars[code] = saved_orbs[code]
        opts.fixstars = new_fixstars
        fixed_star_orbs.sync(opts)

        # morin.onFixStarsOpt clears the PD fixed-star selection vector after a
        # key-set change (morin.py:20073; options.clearPDFSSel options.py:2901).
        try:
            opts.clearPDFSSel()
        except Exception:
            pass

        return True, naming_changed

    def _rebuild_fixstars_on_open_charts(self) -> None:
        """Rebuild the in-memory fixstars set on every open chart object.

        ``Chart.recalc`` only re-runs ``calcFixStarAspMatrix`` on an existing
        fixstars object (chart.py:1883) — it does NOT pick up a changed key set.
        The wx handler therefore calls ``self.horoscope.rebuildFixStars()`` after
        mutating ``options.fixstars`` (morin.py:20080; chart.py:616). Mirror that
        here over the same chart-object set the controller refresh walks
        (workspace_session_controller.py:463-472), so live table sessions track
        the new selection. Fresh ``/api/chart`` snapshots reload a new Chart and
        pick up the change regardless."""
        controller = self._controller
        if controller is None:
            return
        seen: set[int] = set()
        try:
            documents = list(controller.documents())
        except Exception:
            return
        for document in documents:
            document_id = getattr(document, 'document_id', None)
            if not document_id:
                continue
            try:
                session = controller.session(document_id)
            except Exception:
                session = None
            if not session:
                continue
            cs = session.get('chart_session')
            for obj in (
                session.get('chart'),
                session.get('comparison_chart'),
                getattr(cs, 'chart', None) if cs is not None else None,
                getattr(cs, 'radix', None) if cs is not None else None,
                getattr(cs, '_initial_chart', None) if cs is not None else None,
                getattr(cs, 'display_anchor_chart', None) if cs is not None else None,
            ):
                if obj is None:
                    continue
                key = id(obj)
                if key in seen:
                    continue
                seen.add(key)
                rebuild = getattr(obj, 'rebuildFixStars', None)
                if callable(rebuild):
                    try:
                        rebuild()
                    except Exception:
                        pass

    def _open_chart_objects(self):
        """Every chart object the open sessions own, deduplicated.

        Same walk as ``_rebuild_fixstars_on_open_charts`` plus the cached
        synastry composite variants, which are live render sources even when
        they are not the session's current chart.
        """
        controller = self._controller
        if controller is None:
            return []
        seen: set[int] = set()
        charts: list = []
        try:
            documents = list(controller.documents())
        except Exception:
            return []
        for document in documents:
            document_id = getattr(document, 'document_id', None)
            if not document_id:
                continue
            try:
                session = controller.session(document_id)
            except Exception:
                session = None
            if not session:
                continue
            cs = session.get('chart_session')
            variants = session.get('composite_variants')
            candidates = [
                session.get('chart'),
                session.get('comparison_chart'),
                getattr(cs, 'chart', None) if cs is not None else None,
                getattr(cs, 'radix', None) if cs is not None else None,
                getattr(cs, '_initial_chart', None) if cs is not None else None,
                getattr(cs, 'display_anchor_chart', None) if cs is not None else None,
            ]
            if isinstance(variants, dict):
                candidates.extend(variants.values())
            for obj in candidates:
                if obj is None:
                    continue
                key = id(obj)
                if key in seen:
                    continue
                seen.add(key)
                charts.append(obj)
        return charts

    def _sync_detached_chart_options(self, patch: dict) -> None:
        """Mirror a just-applied options patch onto charts that own a private
        options copy.

        Symbolic relationship charts (midpoint composite / Davison) are built
        with ``copy.deepcopy(options)`` so construction can never mutate the
        global object (compositechart.py:584,683). That copy then never sees a
        later option change, and because those charts cannot be rebuilt by the
        generic ``Chart.recalc`` fan-out, presentation-only toggles like
        Planetary hour / Chart information / House system label appeared dead
        inside a composite. Copy the changed attributes across by name so a
        detached chart renders with the same switches as every other chart.
        """
        live = self.options
        attrs = {
            attr
            for fields in patch.values() if isinstance(fields, dict)
            for attr in fields
            if hasattr(live, attr)
        }
        orb_fields = patch.get('orbs')
        if isinstance(orb_fields, dict) and any(
            key in orb_fields for key in ('fixstarsOrbMode', 'fixstarsOrbAll', 'fixstarsOrb')
        ):
            attrs.update({
                'fixstars', 'fixstar_orb_mode', 'fixstar_orb_uniform',
                'fixstar_orb_individual',
            })
        if not attrs:
            return
        for chrt in self._open_chart_objects():
            chart_opts = getattr(chrt, 'options', None)
            if chart_opts is None or chart_opts is live:
                continue
            for attr in attrs:
                try:
                    setattr(chart_opts, attr, copy.deepcopy(getattr(live, attr)))
                except Exception:
                    pass

    def _read_relationship_charts(self, opts) -> dict:
        """Relationship-chart settings (morin.onRelChartsCompositeMethod +
        onRelChartsLauncherToggle, morin.py:20167-20228). ``composite_method`` is
        the CompositeOptsDlg ASC-method radio (options.Options.COMPOSITE_ASC_*,
        options.py:74-76); ``synastry_opens_composite_first`` is the launcher
        radio. Both persist via saveComposite (options.py:2844-2849)."""
        import options as _options
        method = int(getattr(opts, 'composite_method',
                             _options.Options.COMPOSITE_ASC_MIDPOINT) or 0)
        if method not in (0, 1, 2):
            method = _options.Options.COMPOSITE_ASC_MIDPOINT
        return {
            'composite_method': method,
            'synastry_opens_composite_first': bool(
                getattr(opts, 'synastry_opens_composite_first', False)),
            'side_by_side_relationship_counterpart': side_by_side_relationship_counterpart(opts),
        }

    def _apply_relationship_charts(self, opts, fields: dict) -> bool:
        changed = False
        if 'composite_method' in fields:
            try:
                value = int(fields['composite_method'])
            except (TypeError, ValueError):
                value = None
            if value in (0, 1, 2) and int(getattr(opts, 'composite_method', 0) or 0) != value:
                opts.composite_method = value
                changed = True
        if 'synastry_opens_composite_first' in fields:
            value = bool(fields['synastry_opens_composite_first'])
            if bool(getattr(opts, 'synastry_opens_composite_first', False)) != value:
                opts.synastry_opens_composite_first = value
                changed = True
        if 'side_by_side_relationship_counterpart' in fields:
            value = str(fields['side_by_side_relationship_counterpart'] or '')
            if value in SIDE_BY_SIDE_RELATIONSHIP_COUNTERPARTS and side_by_side_relationship_counterpart(opts) != value:
                opts.side_by_side_relationship_counterpart = value
                changed = True
        return changed

    def _read_languages(self, opts) -> dict:
        """Release language selection. IDs still index the mtexts tables.

        NOTE: daemon-served labels ARE localized — export_chart_json
        .activate_language() binds mtexts to opts.langid at boot and
        _apply_languages re-binds on change, so mtexts-sourced strings
        (planet/house/aspect/part names, table headers, chart-type names, ...)
        follow the selection. React mirrors this same langid through its catalog
        provider, so daemon labels and interface chrome switch together."""
        return {
            'langid': release_langid(getattr(opts, 'langid', 0)),
            'available': self._language_catalog(),
        }

    @staticmethod
    def _language_catalog() -> list:
        """Release languages in product order, preserving canonical langids."""
        try:
            names = list(getattr(mtexts, 'langtexts', None) or [])
        except Exception:
            names = []
        return [
            {'value': langid, 'label': str(names[langid])}
            for langid in RELEASE_LANG_IDS
            if langid < len(names)
        ]

    def _apply_languages(self, opts, fields: dict) -> bool:
        """Persist the chosen langid and rebind mtexts' active string tables so
        every daemon-served label (planet/house/aspect/part names, table
        headers, chart-type names, ...) re-localizes live — the wx analogue is
        morin.onLanguages reloading the language table (morin.py:20240-20272).
        The text-only refresh that follows re-reads the now-switched labels,
        titles, dates, and font profile without rebuilding chart semantics.
        Restricted to known indices."""
        changed = False
        if 'langid' in fields:
            try:
                value = int(fields['langid'])
            except (TypeError, ValueError):
                value = None
            catalog = self._language_catalog()
            valid = {entry['value'] for entry in catalog}
            if value is not None and value in valid:
                if int(getattr(opts, 'langid', 0) or 0) != value:
                    opts.langid = value
                    changed = True
        # Always re-assert the active language via the single entry point, so a
        # first-touch of this tab (or a stale binding) converges even when the
        # value did not change. activate_language() switches mtexts AND rebuilds
        # common.common's month/day tables (captured by value), so dates follow
        # the language live, not just at boot.
        target = release_langid(getattr(opts, 'langid', 0))
        opts.langid = target
        try:
            from webapp.frontend.scripts import export_chart_json
            active = export_chart_json.activate_language(target)
            if active != target:
                logger.error(
                    "Requested language id %d could not be activated; language id %d is active",
                    target,
                    active,
                )
        except Exception:
            logger.exception(
                "Canonical language activation failed for id %d; trying the direct mtexts path",
                target,
            )
            try:
                mtexts.setLang(target)
            except Exception:
                logger.exception(
                    "Direct language activation failed for id %d; falling back to English",
                    target,
                )
                try:
                    mtexts.setLang(0)
                except Exception:
                    logger.exception("Failed to activate the English localization fallback")
                    raise
        return changed

    def _read_quick_charts(self, opts) -> dict:
        """QuickChartsOptDlg fields (quickchartsoptdlg.py:96-126 fill()).

        ``progressed_angle_method`` / ``progression_day_type`` are the
        progression CALC options consumed by posfordate's builders
        (posfordate.py:374,448-449), the secondary adapter defaults
        (engine/supplementary_adapter.py:195-203) and searchbackend
        (searchbackend.py:1077,2872). The other fields are launcher behaviours
        persisted to the same quickcharts.opt file (options.saveQuickCharts,
        options.py:2725-2736); the webapp consumes quickcharts_prompt via
        get_quickcharts_prompt_predicate and the progression launch mode via
        get_progression_launch_predicate."""
        return {
            'quickcharts_prompt': bool(getattr(opts, 'quickcharts_prompt', True)),
            'supplementary_location': (
                'default' if getattr(opts, 'supplementary_location', 'radix') == 'default' else 'radix'),
            'untimedcast': untimed_chart.cast_mode(opts),
            'quickcharts_anchor_to_radix': 1 if int(getattr(opts, 'quickcharts_anchor_to_radix', 0) or 0) == 1 else 0,
            'timed_chart_show_radix_default': bool(
                getattr(opts, 'timed_chart_show_radix_default', False)),
            'event_table_time_basis': event_table_time_basis(opts),
            'subcharts_open_compound_default': bool(
                getattr(opts, 'subcharts_open_compound_default', False)),
            'multiwheel_open_at_three': bool(
                getattr(opts, 'multiwheel_open_at_three', False)),
            'chart_ring_count': chart_ring_count(opts),
            'chart_ring_zodiac': chart_ring_zodiac(opts),
            'secondary_progression_launch_mode': int(getattr(opts, 'secondary_progression_launch_mode', 0) or 0),
            'primary_directions_launch_mode': primary_directions_launch_mode(opts),
            'aspectlist_prebirth_secondary_converse': bool(
                getattr(opts, 'aspectlist_prebirth_secondary_converse', True)),
            'at_reclick_behavior': str(getattr(opts, 'at_reclick_behavior', 'focus_only') or 'focus_only'),
            'progressed_angle_method': posfordate.progression_angle_method(
                getattr(opts, 'progressed_angle_method', posfordate.TRUE_SOLAR_ARC_LON)),
            'solar_arc_angle_method': posfordate.technique_angle_method(opts, posfordate.SOLAR_ARC),
            'solar_arc_angle_mode': posfordate.solar_arc_angle_mode(
                getattr(
                    opts,
                    'solar_arc_angle_mode',
                    posfordate.SOLAR_ARC_ANGLES_PROGRESSED,
                )
            ),
            'progression_day_type': posfordate.progression_day_type(
                getattr(opts, 'progression_day_type', posfordate.PROGRESSION_DAY_TYPE_Q2)),
            'harmonic_chart_mode': harmonic_chart.normalize_projection_mode(
                getattr(opts, 'harmonic_chart_mode', harmonic_chart.PROJECTION_MODE_HARMONIC)),
            'varga_drishti_mode': harmonic_chart.normalize_drishti_mode(
                getattr(opts, 'varga_drishti_mode', harmonic_chart.DEFAULT_DRISHTI_MODE)),
            'varga_node_special_drishti': bool(
                getattr(opts, 'varga_node_special_drishti', False)),
        }

    def _apply_quick_charts(self, opts, fields: dict) -> tuple[bool, bool]:
        """Write QuickChartsOptDlg.check fields (quickchartsoptdlg.py:128-155),
        normalized exactly as the wx dialog normalizes them. Returns
        ``(changed, calc_changed)`` — ``calc_changed`` is True when the two
        progression CALC fields changed, so the caller can push the new values
        into open progression bindings before the recalc fan-out (the headless
        analogue of morin.onQuickChartsOpt -> _refresh_active_progression_session,
        morin.py:20126-20143)."""
        changed = False
        calc_changed = False

        if 'quickcharts_prompt' in fields:
            value = bool(fields['quickcharts_prompt'])
            if bool(getattr(opts, 'quickcharts_prompt', True)) != value:
                opts.quickcharts_prompt = value
                changed = True

        if 'supplementary_location' in fields:
            value = str(fields['supplementary_location'])
            if value in ('radix', 'default') and getattr(opts, 'supplementary_location', 'radix') != value:
                opts.supplementary_location = value
                changed = True

        if 'untimedcast' in fields:
            value = str(fields['untimedcast'])
            if value in untimed_chart.CAST_MODES and untimed_chart.cast_mode(opts) != value:
                opts.untimedcast = value
                changed = True

        if 'quickcharts_anchor_to_radix' in fields:
            try:
                value = 1 if int(fields['quickcharts_anchor_to_radix']) == 1 else 0
            except (TypeError, ValueError):
                value = None
            if value is not None and int(getattr(opts, 'quickcharts_anchor_to_radix', 0) or 0) != value:
                opts.quickcharts_anchor_to_radix = value
                changed = True

        if 'timed_chart_show_radix_default' in fields:
            value = bool(fields['timed_chart_show_radix_default'])
            if bool(getattr(opts, 'timed_chart_show_radix_default', False)) != value:
                opts.timed_chart_show_radix_default = value
                changed = True

        if 'event_table_time_basis' in fields:
            value = str(fields['event_table_time_basis'] or '')
            if value in EVENT_TABLE_TIME_BASIS_VALUES and event_table_time_basis(opts) != value:
                opts.event_table_time_basis = value
                changed = True

        if 'subcharts_open_compound_default' in fields:
            value = bool(fields['subcharts_open_compound_default'])
            if bool(getattr(opts, 'subcharts_open_compound_default', False)) != value:
                opts.subcharts_open_compound_default = value
                changed = True

        if 'multiwheel_open_at_three' in fields:
            value = bool(fields['multiwheel_open_at_three'])
            if bool(getattr(opts, 'multiwheel_open_at_three', False)) != value:
                opts.multiwheel_open_at_three = value
                changed = True

        if 'chart_ring_count' in fields:
            try:
                value = int(fields['chart_ring_count'])
            except (TypeError, ValueError):
                value = None
            if value is not None and CHART_RING_COUNT_MIN <= value <= CHART_RING_COUNT_MAX:
                if chart_ring_count(opts) != value:
                    opts.chart_ring_count = value
                    changed = True

        if 'chart_ring_zodiac' in fields:
            value = str(fields['chart_ring_zodiac'] or '')
            if value in CHART_RING_ZODIAC_VALUES and chart_ring_zodiac(opts) != value:
                opts.chart_ring_zodiac = value
                changed = True

        if 'secondary_progression_launch_mode' in fields:
            try:
                value = int(fields['secondary_progression_launch_mode'])
            except (TypeError, ValueError):
                value = None
            if value not in (0, 1, 2):
                value = None
            if value is not None and int(getattr(opts, 'secondary_progression_launch_mode', 0) or 0) != value:
                opts.secondary_progression_launch_mode = value
                changed = True

        if 'primary_directions_launch_mode' in fields:
            try:
                value = int(fields['primary_directions_launch_mode'])
            except (TypeError, ValueError):
                value = None
            if value in (0, 1, 2) and primary_directions_launch_mode(opts) != value:
                opts.primary_directions_launch_mode = value
                changed = True

        if 'aspectlist_prebirth_secondary_converse' in fields:
            value = bool(fields['aspectlist_prebirth_secondary_converse'])
            if bool(getattr(opts, 'aspectlist_prebirth_secondary_converse', True)) != value:
                opts.aspectlist_prebirth_secondary_converse = value
                changed = True

        if 'at_reclick_behavior' in fields:
            value = str(fields['at_reclick_behavior'])
            if value in ('focus_only', 'focus_and_snap_now', 'new_tab') and \
                    getattr(opts, 'at_reclick_behavior', 'focus_only') != value:
                opts.at_reclick_behavior = value
                changed = True

        # Freeze the legacy fallback before changing the old shared setting.
        if not hasattr(opts, 'solar_arc_angle_method'):
            opts.solar_arc_angle_method = posfordate.technique_angle_method(opts, posfordate.SOLAR_ARC)
        if 'solar_arc_angle_method' in fields:
            value = posfordate.progression_angle_method(fields['solar_arc_angle_method'])
            if opts.solar_arc_angle_method != value:
                opts.solar_arc_angle_method = value
                changed = True
                calc_changed = True

        if 'progressed_angle_method' in fields:
            value = posfordate.progression_angle_method(fields['progressed_angle_method'])
            if posfordate.progression_angle_method(
                    getattr(opts, 'progressed_angle_method', posfordate.TRUE_SOLAR_ARC_LON)) != value:
                opts.progressed_angle_method = value
                changed = True
                calc_changed = True

        if 'solar_arc_angle_mode' in fields:
            value = posfordate.solar_arc_angle_mode(fields['solar_arc_angle_mode'])
            if posfordate.solar_arc_angle_mode(
                getattr(
                    opts,
                    'solar_arc_angle_mode',
                    posfordate.SOLAR_ARC_ANGLES_PROGRESSED,
                )
            ) != value:
                opts.solar_arc_angle_mode = value
                changed = True
                calc_changed = True

        if 'progression_day_type' in fields:
            value = posfordate.progression_day_type(fields['progression_day_type'])
            if posfordate.progression_day_type(
                    getattr(opts, 'progression_day_type', posfordate.PROGRESSION_DAY_TYPE_Q2)) != value:
                opts.progression_day_type = value
                changed = True
                calc_changed = True

        if 'harmonic_chart_mode' in fields:
            value = harmonic_chart.normalize_projection_mode(fields['harmonic_chart_mode'])
            if harmonic_chart.normalize_projection_mode(
                    getattr(opts, 'harmonic_chart_mode', harmonic_chart.PROJECTION_MODE_HARMONIC)) != value:
                opts.harmonic_chart_mode = value
                changed = True

        if 'varga_drishti_mode' in fields:
            value = harmonic_chart.normalize_drishti_mode(fields['varga_drishti_mode'])
            if harmonic_chart.normalize_drishti_mode(
                    getattr(opts, 'varga_drishti_mode', harmonic_chart.DEFAULT_DRISHTI_MODE)) != value:
                opts.varga_drishti_mode = value
                changed = True

        if 'varga_node_special_drishti' in fields:
            value = bool(fields['varga_node_special_drishti'])
            if bool(getattr(opts, 'varga_node_special_drishti', False)) != value:
                opts.varga_node_special_drishti = value
                changed = True

        return changed, calc_changed

    def _apply_primary_directions(self, opts, fields: dict) -> bool:
        """Write every PrimDirsPanel.check() field (primarydirsdlg.py:1469-1761).
        Scalars set directly; fixed-length bool vectors written IN PLACE
        (promplanets[:] = ...) to preserve options.py list identity. pdlof is a
        2-vector split across promlof/siglof to match the wx promissor/
        significator placement. sigascmc is kept in sync from sigangles exactly
        as check() does (:1559-1563)."""
        changed = self._normalize_pd_in_chart_options(opts)

        # -- scalar ints -----------------------------------------------------
        for attr in (
            'primarydir', 'subprimarydir', 'subzodiacal',
            'pdsecmotioniter', 'pdcircumoa', 'pdcircumprommode', 'pdrevsunyearmode',
            'pdrevannualmode', 'pdlistmode',
            'pdkeyd', 'pdkeys', 'pdkeydeg', 'pdkeymin', 'pdkeysec',
        ):
            if attr in fields:
                try:
                    setattr(opts, attr, int(fields[attr]))
                    changed = True
                except (TypeError, ValueError):
                    pass

        # Changes the converse arcs themselves, so it is a semantic recalc
        # (not in any display-only field set below).
        if 'pdconverse' in fields:
            try:
                converse = int(fields['pdconverse'])
            except (TypeError, ValueError):
                converse = None
            if converse in (0, 1, 2) and not isinstance(fields['pdconverse'], bool):
                opts.pdconverse = converse
                changed = True

        # -- scalar bools ----------------------------------------------------
        for attr in (
            'bianchini', 'morin_excentric', 'morin_antiscia',
            'ascmchcsasproms', 'pdcusppromissors', 'pdantiscia', 'pdmorinpromittorset', 'pdmidpoints', 'pdterms',
            'pdfixstars', 'pdsecmotion', 'pdpromchiron', 'pdpromapogee', 'pdpromarabicparts',
            'pdpromasteroids', 'pdsigasteroids',
            'pdcustomer', 'pdcustomersouthern',
            'sighouses', 'pdsyzygy', 'pdsigchiron', 'pdsigapogee', 'pdsigvertex',
            'pdcustomer2', 'pdcustomer2southern', 'pdsigarabicparts',
            'pdkeydyn', 'pdlistglyphcolors', 'pdrevshownatalpromissors', 'useregressive',
            'pdinchartterrsecmotion', 'pdinchartreverse',
        ):
            if attr in fields:
                setattr(opts, attr, bool(fields[attr]))
                changed = True

        if 'pdincharttyp' in fields:
            projection = _normalize_pd_in_chart_projection(
                opts,
                fields['pdincharttyp'],
            )
            if getattr(opts, 'pdincharttyp', 0) != projection:
                opts.pdincharttyp = projection
                changed = True

        for role_fields in pd_point_selection.ROLE_FIELDS.values():
            enabled_attr = role_fields['partsEnabled']
            legacy_attr = role_fields['legacyName']
            names_attr = role_fields['partNames']
            if names_attr in fields and isinstance(fields[names_attr], (list, tuple)):
                choices = self._active_arabic_part_names(opts)
                names = list(dict.fromkeys(name for name in fields[names_attr]
                                           if isinstance(name, str) and name in choices))
                setattr(opts, names_attr, names)
                # The scalar slot remains byte-compatible for older clients.
                if legacy_attr not in fields:
                    setattr(opts, legacy_attr, names[0] if names else '')
                else:
                    setattr(opts, legacy_attr, str(fields[legacy_attr]))
                changed = True
            elif legacy_attr in fields:
                setattr(opts, legacy_attr, str(fields[legacy_attr]))
                setattr(opts, names_attr, None)
                changed = True
            if enabled_attr in fields or legacy_attr in fields:
                if getattr(opts, names_attr, None) is None:
                    self._sync_pd_arabic_part_selection(opts, enabled_attr, legacy_attr)
            numbers_attr = role_fields['asteroidNumbers']
            if numbers_attr in fields and isinstance(fields[numbers_attr], (list, tuple)):
                available = asteroid_model.normalize_asteroid_numbers(getattr(opts, 'asteroids', None))
                numbers = asteroid_model.normalize_asteroid_numbers(fields[numbers_attr], defaults=())
                setattr(opts, numbers_attr, [number for number in numbers if number in available])
                changed = True

        # -- pdfixstarssel (the fixstarspddlg sub-dialog selection list) -------
        # Variable-length parallel-bool list keyed by the options.fixstars order.
        # Normalize to the catalog length so a partial patch from the picker
        # writes the whole list (savePrimaryDirs persists it, options.py:2451).
        if 'pdfixstarssel' in fields and isinstance(fields['pdfixstarssel'], (list, tuple)):
            length = len(getattr(opts, 'fixstars', None) or {})
            incoming = [bool(v) for v in fields['pdfixstarssel'][:length]]
            if len(incoming) < length:
                incoming.extend([False] * (length - len(incoming)))
            existing = getattr(opts, 'pdfixstarssel', None)
            if isinstance(existing, list) and len(existing) == length:
                existing[:] = incoming
            else:
                opts.pdfixstarssel = incoming
            changed = True

        # -- fixed-length bool vectors (in-place writes) ---------------------
        for attr in (
            ('promplanets', 12), ('sigplanets', 12), ('sigangles', 4),
            ('pdaspects', 12), ('pdparallels', 2), ('zodpromsigasps', 2),
        ):
            name, _count = attr
            if name in fields and isinstance(fields[name], (list, tuple)):
                incoming = [bool(v) for v in fields[name]]
                existing = getattr(opts, name, None)
                if existing is not None and len(incoming) == len(existing):
                    existing[:] = incoming
                    changed = True

        # -- CustomerDlg coordinate triples (lon deg/min/sec, lat deg/min/sec) -
        for attr, limits in (
            ('pdcustomerlon', (359, 59, 59)),
            ('pdcustomerlat', (90, 59, 59)),
            ('pdcustomer2lon', (359, 59, 59)),
            ('pdcustomer2lat', (90, 59, 59)),
        ):
            if attr not in fields or not isinstance(fields[attr], (list, tuple)):
                continue
            existing = getattr(opts, attr, None)
            if existing is None or len(existing) < 3:
                continue
            incoming = []
            for i, max_value in enumerate(limits):
                try:
                    value = int(fields[attr][i])
                except (IndexError, TypeError, ValueError):
                    value = int(existing[i])
                incoming.append(max(0, min(max_value, value)))
            if list(existing[:3]) != incoming:
                existing[:3] = incoming
                changed = True

        # -- pdlof[0]=promissor LoF, pdlof[1]=significator LoF ----------------
        pdlof = getattr(opts, 'pdlof', None)
        if pdlof is not None and len(pdlof) == 2:
            if 'promlof' in fields:
                pdlof[0] = bool(fields['promlof'])
                changed = True
            if 'siglof' in fields:
                pdlof[1] = bool(fields['siglof'])
                changed = True

        # -- sigascmc back-compat sync (check() :1559-1563) ------------------
        sigangles = getattr(opts, 'sigangles', None)
        sigascmc = getattr(opts, 'sigascmc', None)
        if sigangles is not None and len(sigangles) >= 4 and isinstance(sigascmc, list):
            asc_group = bool(sigangles[0] or sigangles[1])
            mc_group = bool(sigangles[2] or sigangles[3])
            if [asc_group, mc_group] != sigascmc:
                opts.sigascmc = [asc_group, mc_group]
                changed = True

        return changed

    def _selected_planet_glyph(self, opts, body_id: int) -> str:
        """Mirror common.common.update(options) for body glyph variants without
        importing wx-bound common.py."""
        if body_id == 7:
            if bool(getattr(opts, 'uranus', True)):
                return _SYMBOL_URANUS_GLYPHS[0]
            return _SYMBOL_URANUS_GLYPHS[1]
        if body_id == 9:
            try:
                pluto_idx = int(getattr(opts, 'pluto', 0))
            except Exception:
                pluto_idx = 0
            if pluto_idx < 0 or pluto_idx >= len(_SYMBOL_PLUTO_GLYPHS):
                pluto_idx = 0
            return _SYMBOL_PLUTO_GLYPHS[pluto_idx]
        return _MORINUS_GLYPHS_BY_SEID.get(body_id, '')

    def _read_individual_color_catalog(self, opts) -> list[dict]:
        rows: list[dict] = []
        for item in _localized(_INDIVIDUAL_COLOR_CATALOG):
            index = int(item['index'])
            if index in (7, 9):
                item['glyph'] = self._selected_planet_glyph(opts, index)
            rows.append(item)
        return rows

    def _read_transcendental_label_catalog(self, opts) -> list[dict]:
        return [
            {'label': _txt('Uranus', 'Uranus'), 'glyph': self._selected_planet_glyph(opts, 7)},
            {'label': _txt('Neptune', 'Neptune'), 'glyph': _MORINUS_GLYPHS_BY_SEID[8]},
            {'label': _txt('Pluto', 'Pluto'), 'glyph': self._selected_planet_glyph(opts, 9)},
        ]

    def _read_step_alert_body_catalog(self, opts) -> list[dict]:
        rows: list[dict] = []
        for item in _localized(_STEP_ALERT_BODY_CATALOG):
            body_id = int(item['id'])
            if body_id in (7, 9):
                item['glyph'] = self._selected_planet_glyph(opts, body_id)
            rows.append(item)
        return rows

    def _read_catalog(self, opts, active_profile: Optional[dict] = None) -> dict:
        """Field-metadata catalog the dialog renders generic controls from —
        the daemon-owned option-field oracle (see catalog tables above)."""
        return {
            'colorFields': _localized(_COLOR_FIELD_CATALOG),
            'individualColors': self._read_individual_color_catalog(opts),
            'aspectLabels': _aspect_label_catalog(),
            'aspectGlyphs': list(_MORINUS_ASPECT_GLYPHS),
            'fixstarsModes': _fixstars_mode_catalog(),
            'phasisModes': _localized(_PHASIS_MODE_CATALOG),
            'cazimiModes': _localized(_CAZIMI_MODE_CATALOG),
            'solarConditionModes': [dict(item) for item in _SOLAR_CONDITION_MODE_CATALOG],
            'voidCoursePolicies': [
                {'value': value, 'labelKey': 'voc.' + key, 'descriptionKey': 'voc.' + key + 'Description'}
                for value, key in enumerate(('hellenistic', 'lilly', 'modern'))
            ],
            'synodicModes': _localized(_SYNODIC_MODE_CATALOG),
            'eventTableTimeModes': _localized(_EVENT_TABLE_TIME_BASIS_CATALOG),
            'themeLayouts': _localized(_THEME_LAYOUT_CATALOG),
            'wheelStyles': copy.deepcopy(getattr(opts, 'wheel_style_catalog', [])),
            'angloDenseLabelLayouts': [dict(item) for item in _ANGLO_DENSE_LABEL_LAYOUT_CATALOG],
            'mansionZodiacModes': _localized(_MANSION_ZODIAC_CATALOG),
            'speculumPlacidianCols': _localized(_SPECULUM_PLACIDIAN_COLS),
            'speculumRegiomontanCols': _localized(_SPECULUM_REGIOMONTAN_COLS),
            'speculumSpeedModes': _localized(_SPECULUM_SPEED_MODE_CATALOG),
            'orbTargets': [
                {'value': i, 'label': _txt(lbl, lbl)}
                for i, lbl in enumerate(_ORB_TARGET_CATALOG)
            ],
            'dignityScoreLabels': _dignity_score_labels(),
            'termSets': _localized(_TERM_SET_CATALOG),
            # Essential-dignities grid axes (DignitiesDlg). Planets = the 10 the
            # wx check() loop edits (Sun..Pluto); types = Domicile/Exaltation.
            # signs are shared with zodiacSigns below.
            'dignityPlanets': [str(mtexts.txts[k]) for k in _DIGNITY_PLANET_KEYS],
            'dignityTypes': [str(mtexts.txts[k]) for k in _DIGNITY_TYPE_KEYS],
            # Term-ruler combo choices (TermsDlg per-cell planet picker). value is
            # the stored term-planet code (pls2 index + OFFS, Mercury=2..Saturn=6).
            'termPlanets': [
                {'value': i + _TERM_PLANET_OFFS, 'label': str(mtexts.txts[k])}
                for i, k in enumerate(_TERM_PLANET_KEYS)
            ],
            'symbolUranus': [dict(f) for f in _SYMBOL_URANUS_CATALOG],
            'symbolPluto': [dict(f) for f in _SYMBOL_PLUTO_CATALOG],
            'defaultLocationFields': _localized(_DEFLOC_FIELD_CATALOG),
            'transcendentalLabels': self._read_transcendental_label_catalog(opts),
            'stepAlertBodies': self._read_step_alert_body_catalog(opts),
            'stepAlertAngles': _localized(_STEP_ALERT_ANGLE_CATALOG),
            'sliders': _slider_catalog(),
            'keypromptStyles': list(_KEYPROMPT_STYLE_CATALOG),
            'dateConventions': [dict(f) for f in _DATE_CONVENTION_CATALOG],
            'fontProfiles': _theme_font_profile_catalog(active_profile),
            # QuickChartsOptDlg choice catalogs — values/labels verbatim from
            # the wx surface (quickchartsoptdlg.py:17-65; posfordate.py:39-59).
            'progressionAngleMethods': [
                {'value': v, 'label': posfordate.progression_angle_method_label(v)}
                for v in sorted(posfordate.ANGLE_METHOD_NAMES)
            ],
            'progressionDayTypes': [
                {'value': v, 'label': posfordate.progression_day_type_label(v)}
                for v in sorted(posfordate.PROGRESSION_DAY_TYPE_NAMES)
            ],
            'quickchartsAnchorModes': [
                {'value': 0, 'label': _txt('Auto', 'Auto')},
                {'value': 1, 'label': _txt('Parent', 'Parent')},
            ],
            'secondaryLaunchModes': [
                {'value': 0, 'label': _txt('LaunchModeBiwheel', 'Biwheel')},
                {'value': 1, 'label': _txt('LaunchModeList', 'List')},
                {'value': 2, 'label': _txt('LaunchModeBiwheelAndList', 'Biwheel and list')},
            ],
            'atReclickModes': [
                {'value': 'focus_only', 'label': _txt('AtReclickFocusOnly', 'Focus existing tab (keep stepped position)')},
                {'value': 'focus_and_snap_now', 'label': _txt('AtReclickFocusSnap', 'Focus + snap cursor to now')},
                {'value': 'new_tab', 'label': _txt('AtReclickNewTab', 'Always open a new tab')},
            ],
            # Planets/Points choice catalogs — labels verbatim from mtexts
            # (the wx oracle). Node labels strip the wx accelerator suffix
            # (mtexts.py:83 'Mean Node\tAlt+M'); meannode is stored as the
            # bool morin.onNodes writes (True=Mean — morin.py:19851-19855).
            'nodeModes': [
                {'value': 1, 'label': str(mtexts.menutxts['OMNMean']).split('\t')[0]},
                {'value': 0, 'label': str(mtexts.menutxts['OMNTrue']).split('\t')[0]},
            ],
            # syzygydlg radio order = options.Options MOON/ABOVEHOR/
            # ABOVEHORNATAL (options.py:78-80; syzygydlg.py:70-92).
            'syzygyModes': [
                {'value': 0, 'label': mtexts.txts['SyzMoon']},
                {'value': 1, 'label': mtexts.txts['SyzAboveAtFullMoon']},
                {'value': 2, 'label': mtexts.txts['SyzAboveBirthHorizon']},
            ],
            # Lot-formula calculator catalogs. Term list = mtexts.partstxts in
            # combo order with the wx integer code from mtexts.conv (the A/B/C
            # pickers, arabicpartsdlg.py:1040-1056); `kind` marks the tokens
            # that unlock the inline RE / DE sub-controls
            # (_update_inline_refdeg_enabled, arabicpartsdlg.py:1491-1504).
            'arabicPartTerms': self._arabic_part_terms(),
            # DE sign picker labels (FormulaEditorDlg._signs,
            # arabicpartsdlg.py:1065-1067).
            'zodiacSigns': [
                str(mtexts.txts[k]) for k in (
                    'Aries', 'Taurus', 'Gemini', 'Cancer', 'Leo', 'Virgo',
                    'Libra', 'Scorpio', 'Sagittarius', 'Capricornus',
                    'Aquarius', 'Pisces')
            ],
            # Synthetic LoF row title + RE picker row-0 label
            # (arabicpartsdlg.py:914/1230).
            'lotOfFortuneName': str(mtexts.txts.get('LotOfFortune', u'Fortuna')),
            # Composite ASC-method radio (compositeoptsdlg.py:31-44). value ==
            # options.Options.COMPOSITE_ASC_* (options.py:74-76). The MC note and
            # ASC group label come from mtexts (compositeoptsdlg.py:20/24).
            'compositeMethods': [
                {'value': 0, 'label': str(mtexts.txts.get('CompositeASCMidpoint', 'ASC is taken as short-arc midpoint'))},
                {'value': 1, 'label': str(mtexts.txts.get('CompositeASCDerivedRef', 'ASC is derived from Reference place'))},
                {'value': 2, 'label': str(mtexts.txts.get('CompositeASCDerivedGeo', 'ASC is derived from (A+B)/2 coordinates'))},
            ],
            'compositeMCNote': str(mtexts.txts.get('CompositeMCShortArc', 'MC is taken as short-arc midpoint')),
            'compositeASCLabel': str(mtexts.txts.get('CompositeASCLabel', 'ASC calculation method:')),
            # Synastry launcher radio (morin.py:14452-14453). value == the bool
            # synastry_opens_composite_first (False = Synastry first).
            'relationshipLauncherModes': [
                {'value': False, 'label': _txt('OpenSynastryFirst', 'Open Synastry first')},
                {'value': True, 'label': _txt('OpenCompositeFirst', 'Open Composite first')},
            ],
            # Eclipse chart-moment radio (morin.py:14431-14442). value == the
            # ECLIPSE_CHART_MOMENT_* string enum (options.py:57-58).
            'eclipseModes': [
                {'value': 'exact_conjunction', 'label': _txt('ExactConjunction', 'Exact conjunction')},
                {'value': 'eclipse_maximum', 'label': _txt('EclipseMaximum', 'Eclipse maximum')},
            ],
            # Firdaria nocturnal-order radio (firdariadlg.py:42-44). value == the
            # isfirbonatti bool (True = Bonatus).
            'firdariaModes': [
                {'value': True, 'label': str(mtexts.txts.get('Bonatus', 'Bonatus'))},
                {'value': False, 'label': str(mtexts.txts.get('AlBiruni', 'Al-Biruni'))},
            ],
            # Almuten scoring weight row labels (almutenchartdlg.py). Dignity +
            # sun-phase + day/hour labels from mtexts where available.
            'almutenDignityLabels': _dignity_score_labels(),
        }

    @staticmethod
    def _arabic_part_terms() -> list:
        _ensure_arabic_part_tokens()
        ap = arabicparts.ArabicParts
        terms = []
        for label in mtexts.partstxts:
            try:
                code = int(mtexts.conv[label])
            except Exception:
                continue
            kind = ''
            if code in (ap.RE, ap.REFLORD):
                kind = 'RE'
            elif code in (ap.DEG, ap.DEGLORD):
                kind = 'DE'
            terms.append({'value': code, 'label': str(label), 'kind': kind})
        return terms

    def _read_colors(self, opts) -> dict:
        out: dict[str, Any] = {}
        for attr in _COLOR_RGB_FIELDS:
            out[attr] = _rgb(getattr(opts, attr, None))
        for attr in _COLOR_LIST_FIELDS:
            seq = getattr(opts, attr, None) or []
            out[attr] = [_rgb(v) for v in seq]
        for attr in _COLOR_FLOAT_FIELDS:
            out[attr] = _unit_interval(getattr(opts, attr, 0.2))
        for attr in _COLOR_BOOL_FIELDS:
            out[attr] = bool(getattr(opts, attr, False))
        return out

    def _read_display(self, opts, active_profile: Optional[dict] = None) -> dict:
        out: dict[str, Any] = {}
        preferences = getattr(opts, 'astrocartography_preferences', {}) or {}
        units = (preferences.get('view') or {}).get('distanceUnits', 'metric')
        out['astrocart_distance_units'] = units if units in ('metric', 'miles') else 'metric'
        from .astrocart_service import normalized_astrocart_line_weight
        out['astrocart_line_weight'] = normalized_astrocart_line_weight(
            (preferences.get('view') or {}).get('lineWeight')
        )
        from .astrocart_service import normalized_astrocart_line_labels
        out['astrocart_line_labels'] = normalized_astrocart_line_labels(
            (preferences.get('view') or {}).get('lineLabels')
        )
        from .astrocart_service import normalized_astrocart_local_space_bearings
        out['astrocart_local_space_bearings'] = normalized_astrocart_local_space_bearings(
            (preferences.get('view') or {}).get('localSpaceBearings')
        )
        for attr in _DISPLAY_BOOL_FIELDS:
            out[attr] = bool(getattr(opts, attr, False))
        # What the chart draws for the wheel type on screen: the user's
        # choice, else the theme's (menu ticks and Settings read these).
        resolved = resolve_display_rings(opts)
        out.update({field: resolved[kind] for field, kind in DISPLAY_RING_FIELDS.items()})
        for attr in _DISPLAY_INT_FIELDS:
            default = _SOLAR_CONDITION_MODE_DEFAULT if attr == 'solarconditionmode' else 0
            value = getattr(opts, attr, default)
            out[attr] = int(value if value is not None else default)
        for attr in _DISPLAY_BOOL_VECTOR_FIELDS:
            out[attr] = [bool(v) for v in (getattr(opts, attr, None) or [])]
        for attr in _DISPLAY_INT_SLIDER_FIELDS:
            out[attr] = int(getattr(opts, attr, 0) or 0)
        for attr in _DISPLAY_FLOAT_SLIDER_FIELDS:
            out[attr] = float(getattr(opts, attr, 0.0) or 0.0)
        # The chart navigation bar's right-click menu.
        out['navbar_step_counts'] = _navbar_step_counts(getattr(opts, 'navbar_step_counts', {}))
        out['navbar_units'] = _navbar_units(getattr(opts, 'navbar_units', {}))
        out['navbar_show_date'] = getattr(opts, 'navbar_show_date', False) is True
        out['rectification_step_seconds'] = _rectification_step_seconds(opts)
        for attr in _DISPLAY_ENUM_STR_FIELDS:
            if attr == 'dateconvention':
                out[attr] = dateformat.date_convention_from_options(opts)
            elif attr == 'inspector_text_size':
                value = getattr(opts, attr, 'normal')
                out[attr] = value if value in ('normal', 'larger', 'extra-large') else 'normal'
            elif attr == 'inspector_speculum_precision':
                out[attr] = _inspector_speculum_precision(opts)
            elif attr == 'table_font':
                out[attr] = _table_font(opts)
            elif attr == 'ascensional_readout':
                value = getattr(opts, attr, 'mdo-quadrant')
                out[attr] = value if value in ('mdo-quadrant', 'absolute', 'equatorial-signs') else 'mdo-quadrant'
            elif attr == 'biwheel_style':
                out[attr] = normalize_biwheel_style(getattr(opts, attr, None))
            elif attr == 'ascensional_precession_measure':
                value = getattr(opts, attr, 'ecliptic')
                out[attr] = value if value in _ASCENSIONAL_PRECESSION_MEASURES else 'ecliptic'
            elif attr == 'anglo_dense_label_layout':
                value = str(getattr(opts, attr, 'leader-columns') or 'leader-columns')
                out[attr] = value if value in _ANGLO_DENSE_LABEL_LAYOUT_VALUES else 'routed-cusps'
            else:
                out[attr] = str(getattr(opts, attr, '') or '')
        # fontfamily — a theme that brings its own typeface shows it (its
        # working copy's, unsaved edits included), so Settings reports it and
        # a choice there edits that theme; otherwise the stored profile, with
        # unknown stored values coerced to the default.
        theme_typeface = self._effective_theme_typeface(active_profile)
        out['fontfamily_from_theme'] = theme_typeface is not None
        if theme_typeface is not None:
            out['fontfamily'] = (
                _font_profile_for_stack(theme_typeface) or _THEME_FONT_PROFILE
            )
        else:
            out['fontfamily'] = _coerce_font_profile(getattr(opts, 'fontfamily', None))
        out.update({
            glyph_set_service.GLYPH_SET_OPTION_FOR_KIND[kind]: value
            for kind, value in glyph_set_service.selected_glyph_sets(opts).items()
        })
        out['wheel_compositions'] = all_compositions(opts)
        out['wheel_preset_revision'] = getattr(opts, 'wheel_preset_revision', 0)
        layout = PROFILES[max(0, min(4, int(getattr(opts, 'theme', 0))))]
        selected = getattr(opts, 'wheel_geometry_presets', {}).get(layout, {})
        out['wheel_preset_id'] = selected.get('id', f'factory.{layout}')
        out['wheel_preset_style_id'] = (
            'factory.traditional-morinus' if layout == 'compact'
            and selected.get('overrides', {}).get('wheel.presentation') == 'traditional-morinus'
            else 'factory.vintage-magazine' if layout == 'cusps'
            and selected.get('overrides', {}).get('wheel.presentation') == 'vintage-magazine'
            else 'factory.theorem' if layout == 'anglo'
            and selected.get('overrides', {}).get('wheel.presentation') == 'theorem'
            else f'factory.{layout}'
        ) if out['wheel_preset_id'].startswith('working.') else out['wheel_preset_id']
        return out

    @staticmethod
    def _read_aspect_list(opts) -> dict:
        """List-only aspect policy; never part of the chart display contract."""
        return {
            'showAspectsForDerivedPoints': bool(
                getattr(opts, 'showaspectsforderivedpoints', False)
            ),
            'perfectionLinkMode': (
                str(getattr(opts, 'aspectlist_perfection_link_mode', 'transits'))
                if str(getattr(opts, 'aspectlist_perfection_link_mode', 'transits'))
                in ('transits', 'secondary')
                else 'transits'
            ),
        }

    def _read_export(self, opts) -> dict:
        mode = str(getattr(opts, 'pdf_chart_color_mode', 'monochrome') or 'monochrome')
        if mode not in _PDF_CHART_COLOR_MODE_VALUES:
            mode = 'monochrome'
        raster_preset = str(getattr(opts, 'pdf_chart_raster_preset', 'clean') or 'clean')
        if raster_preset not in _PDF_CHART_RASTER_PRESET_VALUES:
            raster_preset = 'clean'
        page_format = str(getattr(opts, 'pdf_page_format', 'A4') or 'A4')
        if page_format not in _PDF_PAGE_FORMAT_VALUES:
            page_format = 'A4'
        png_page_format = str(getattr(opts, 'png_page_format', 'A4') or 'A4')
        if png_page_format not in _PNG_PAGE_FORMAT_VALUES:
            png_page_format = 'A4'
        png_appearance = str(getattr(opts, 'png_chart_appearance', 'screen') or 'screen')
        if png_appearance not in _PNG_CHART_APPEARANCE_VALUES:
            png_appearance = 'screen'
        watermark_style = getattr(opts, 'png_watermark_style', 'kosugi')
        if watermark_style not in _PNG_WATERMARK_STYLE_VALUES:
            watermark_style = 'kosugi'
        return {
            'pngWatermarkStyle': watermark_style,
            'pngWatermarkText': str(getattr(opts, 'png_watermark_text', '') or '').strip(),
            'pngWatermarkStyleChoices': [dict(item) for item in _PNG_WATERMARK_STYLE_CATALOG],
            'pngChartAppearance': png_appearance,
            'pngIncludeOverlays': bool(getattr(opts, 'png_include_overlays', True)),
            'pngPageFormat': png_page_format,
            'pngPageFormatChoices': [dict(item) for item in _PNG_PAGE_FORMAT_CATALOG],
            'pngChartAppearanceChoices': [dict(item) for item in _PNG_CHART_APPEARANCE_CATALOG],
            'pdfChartColorMode': mode,
            'pdfChartRasterPreset': raster_preset,
            'pdfPageFormat': page_format,
            'pdfIncludeOverlays': bool(getattr(opts, 'pdf_include_overlays', True)),
            'listExportAspectSymbols': bool(
                getattr(opts, 'list_export_aspect_symbols', False)
            ),
            'pdfChartColorModeChoices': _localized(_PDF_CHART_COLOR_MODE_CATALOG),
            'pdfChartRasterPresetChoices': [dict(item) for item in _PDF_CHART_RASTER_PRESET_CATALOG],
            'pdfPageFormatChoices': [dict(item) for item in _PDF_PAGE_FORMAT_CATALOG],
        }

    def _read_house_system(self, opts) -> dict:
        codes = list(houses.Houses.hsystems)
        # Person-named systems (Placidus/Koch/Regiomontanus/Campanus/Morinus/
        # Alcabitius/Porphyry) are proper nouns kept untranslated; the descriptive
        # ones localize through mtexts.
        labels = {
            'P': 'Placidus', 'K': 'Koch', 'R': 'Regiomontanus', 'C': 'Campanus',
            'E': _txt('Equal', 'Equal'), 'W': _txt('WholeSign', 'Whole Sign'),
            'F': _txt('HSFortuneWholeSign', 'Fortune Houses'),
            'X': _txt('AxialRotation', 'Axial Rotation'),
            'Q': _txt('TrueAscendant', 'True Ascendant'), 'M': 'Morinus',
            'H': _txt('HSHorizontal', 'Horizontal'), 'T': 'Polich-Page (Topocentric)', 'B': 'Alcabitius',
            'O': 'Porphyry', 'N': 'Angles only (no house lines)', 'Z': 'None (15° Aries left)',
        }
        return {
            'hsys': str(getattr(opts, 'hsys', 'P')),
            'housesystem': bool(getattr(opts, 'housesystem', False)),
            'available': [
                {
                    'code': c,
                    'label': labels.get(c, c),
                    **({'labelKey': _HOUSE_SYSTEM_LABEL_KEYS[c]} if c in _HOUSE_SYSTEM_LABEL_KEYS else {}),
                }
                for c in codes
            ],
        }

    def _read_ayanamsha(self, opts) -> dict:
        try:
            entries = list(mtexts.ayanamsha_display_entries())
        except Exception:
            entries = []
        idx = int(getattr(opts, 'ayanamsha', 0) or 0)
        return {
            'ayanamsha': idx,
            'available': [{'index': i, 'label': str(label)} for i, label in entries],
        }

    def _read_orbs(self, opts) -> dict:
        out: dict[str, Any] = {}
        for attr in _ORB_MATRIX_FIELDS:
            out[attr] = [[float(v) for v in row] for row in (getattr(opts, attr, None) or [])]
        # The selected base, its own cells and the user's edits on top;
        # Settings shows each edited cell with a reset.
        base = orb_policy.base(opts)
        effective = orb_policy.contributions(opts)
        base_rows = orb_policy.base_rows(opts)
        out['orbPolicy'] = base
        out['effectiveOrbis'] = [[float(v) for v in row] for row in effective]
        out['orbEdited'] = [
            [r, a] for r, row in enumerate(effective) for a, value in enumerate(row)
            if r < len(base_rows) and a < len(base_rows[r]) and float(value) != float(base_rows[r][a])
        ]
        out['orbPresets'] = list(orb_policy.PRESETS)
        for attr in _ORB_VECTOR_FIELDS:
            out[attr] = [float(v) for v in (getattr(opts, attr, None) or [])]
        for attr in _ORB_SCALAR_FIELDS:
            out[attr] = float(getattr(opts, attr, 0.0) or 0.0)
        # Fixed-star conjunction orbs. options.fixstars is a per-star {code: orb}
        # dict (options.py:525); fixstarsorbdlg.py edits one selected star and
        # also has an "All" bulk setter (fixstarsorbdlg.py:118, :138-155).
        out['fixstarsOrbMode'] = fixed_star_orbs.mode(opts)
        out['fixstarsOrbAll'] = fixed_star_orbs.uniform_orb(opts)
        out['fixstarsOrbMax'] = fixed_star_orbs.MAX_ORB
        out['fixstarsOrbScale'] = [
            {'magnitude': magnitude, 'orb': orb}
            for magnitude, orb in fixed_star_orbs.TRADITIONAL_ORBS.items()
        ]
        catalog_names = {row['code']: row['name'] for row in _read_fixstar_catalog()}
        _read_fixstar_alias_map(opts)
        out['fixstarsOrbs'] = [
            {
                # Keep the persisted code as the mutation identity. Labels use
                # the same preferred/catalog name as the fixed-star picker.
                'name': str(name),
                'displayName': str(astrology.display_fixstar_name(
                    str(name), opts, catalog_names.get(str(name)))),
                'orb': float(value),
                'magnitude': fixed_star_orbs.TRADITIONAL_MAGNITUDES.get(str(name)),
            }
            for name, value in (getattr(opts, 'fixstars', None) or {}).items()
        ]
        return out

    def _read_dignities(self, opts) -> dict:
        out: dict[str, Any] = {}
        for attr in _DIGNITY_BOOL_FIELDS:
            out[attr] = bool(getattr(opts, attr, False))
        out['showterms'] = resolve_display_rings(opts)['terms']
        for attr in _DIGNITY_INT_FIELDS:
            out[attr] = int(getattr(opts, attr, 0) or 0)
        for attr in _DIGNITY_LIST_FIELDS:
            out[attr] = [int(v) for v in (getattr(opts, attr, None) or [])]
        # Big nested matrices: passthrough (read-only-ish; the daemon does not
        # reproduce the per-cell wx grid editor — see options.md "Gaps").
        for attr in _DIGNITY_TABLE_FIELDS:
            out[attr] = getattr(opts, attr, None)
        return out

    def _read_symbols(self, opts) -> dict:
        """Supported Uranus and Pluto glyph variants."""
        out: dict[str, Any] = {}
        for attr in _SYMBOL_BOOL_FIELDS:
            out[attr] = bool(getattr(opts, attr, True))
        for attr in _SYMBOL_INT_FIELDS:
            out[attr] = int(getattr(opts, attr, 0) or 0)
        return out

    @staticmethod
    def _normalize_symbol_variants(opts) -> bool:
        """Retire non-Aries signs and the two nonstandard Pluto variants."""
        changed = False
        if not bool(getattr(opts, 'signs', True)):
            opts.signs = True
            changed = True
        if int(getattr(opts, 'pluto', 3) or 0) not in (2, 3):
            opts.pluto = 3
            changed = True
        if changed:
            try:
                from webapp.frontend.scripts import export_chart_json
                export_chart_json.common.common.update(opts)
            except Exception:
                pass
        return changed

    def _read_lunar_mansions(self, opts) -> dict:
        """Lunar Mansions (manazil) zodiac mode (mansionsdlg.MansionsDlg.fill,
        mansionsdlg.py:59-63). `manazil_zodiac` is a string in
        manazil.ZODIAC_MODES (options.py:318)."""
        mode = str(getattr(opts, 'manazil_zodiac', 'auto') or 'auto')
        if mode not in _MANSION_ZODIAC_VALUES:
            mode = 'auto'
        return {
            'manazil_zodiac': mode,
            'show_manzil_in_inspector': bool(
                getattr(opts, 'show_manzil_in_inspector', True)),
        }

    def _read_speculum(self, opts) -> dict:
        """Read the one chart-owned Speculum and its two stored field families.

        The active family follows ``options.hsys``.  Both rows remain persisted
        so switching house systems restores that family's chosen columns.
        """
        specs = getattr(opts, 'speculums', None) or []
        placidian = specs[_SPECULUM_PLACIDIAN] if len(specs) > _SPECULUM_PLACIDIAN else []
        regio = specs[_SPECULUM_REGIOMONTAN] if len(specs) > _SPECULUM_REGIOMONTAN else []
        dodecat = getattr(opts, 'speculumdodecat', None) or []
        return {
            'activeFamily': family_for_house_system(getattr(opts, 'hsys', 'P')),
            'placidian': {
                str(c['idx']): bool(placidian[c['idx']]) if c['idx'] < len(placidian) else False
                for c in _SPECULUM_PLACIDIAN_COLS
            },
            'regiomontan': {
                str(c['idx']): bool(regio[c['idx']]) if c['idx'] < len(regio) else False
                for c in _SPECULUM_REGIOMONTAN_COLS
            },
            'placidianDodec': bool(dodecat[_SPECULUM_PLACIDIAN]) if len(dodecat) > _SPECULUM_PLACIDIAN else False,
            'regiomontanDodec': bool(dodecat[_SPECULUM_REGIOMONTAN]) if len(dodecat) > _SPECULUM_REGIOMONTAN else False,
            'intime': bool(getattr(opts, 'intime', False)),
            'speedMode': normalize_speed_display_mode(
                getattr(opts, 'speculum_speed_mode', SPEED_DISPLAY_DAILY)),
        }

    def _read_defloc(self, opts, *, when: Optional[datetime.datetime] = None) -> dict:
        """Saved default ("Here-and-Now") location — the def* fields the
        Here-and-Now chart is built from (chart_service.py:141)."""
        out: dict[str, Any] = {}
        for attr in _DEFLOC_STR_FIELDS:
            out[attr] = str(getattr(opts, attr, '') or '')
        for attr in _DEFLOC_INT_FIELDS:
            out[attr] = int(getattr(opts, attr, 0) or 0)
        for attr in _DEFLOC_FLOAT_FIELDS:
            value = getattr(opts, attr, None)
            out[attr] = None if value is None else float(value)
        for attr in _DEFLOC_BOOL_FIELDS:
            out[attr] = bool(getattr(opts, attr, False))
        info = self._resolve_defloc_auto_timezone(opts, when=when)
        if info is not None:
            out['deflocplus'] = bool(info['plus'])
            out['defloczhour'] = int(info['zh'])
            out['defloczminute'] = int(info['zm'])
            out['deflocdst'] = bool(info['daylightsaving'])
            out['defloctzid'] = str(info['tzid'] or '')
        return out

    @staticmethod
    def _defloc_place(opts):
        try:
            return default_location_model.place_from_options(opts)
        except Exception:
            return None

    def _resolve_defloc_auto_timezone(
        self,
        opts,
        *,
        place=None,
        when: Optional[datetime.datetime] = None,
    ) -> Optional[dict]:
        """Resolve default-location zone fields for the actual Here-and-Now
        clock, not a winter standard-time anchor."""
        if not bool(getattr(opts, 'defloctzauto', True)):
            return None
        has_name = bool(str(getattr(opts, 'deflocname', '') or '').strip())
        has_coords = default_location_model.has_coordinates(opts)
        if not has_name and not has_coords:
            return None
        place = place or self._defloc_place(opts)
        if place is None:
            return None
        if when is None:
            when = datetime.datetime.now()
        try:
            saved_tzid = str(getattr(opts, 'defloctzid', '') or '')
            # Auto DST/TZ is coordinate-owned.  The saved tzid can belong to
            # the previously selected default city when only name/coordinates
            # were patched, so resolve the current coordinates first.
            coordinate_tzid = (
                geonames.Geonames.get_timezone_name(place.lon, place.lat)
                if has_coords
                else None
            )
            return geonames.Geonames.resolve_zone_fields(
                int(when.year), int(when.month), int(when.day),
                int(when.hour), int(when.minute), int(when.second),
                place,
                str(coordinate_tzid or saved_tzid),
            )
        except Exception:
            return None

    def _apply_defloc_auto_timezone(
        self,
        opts,
        *,
        place=None,
        when: Optional[datetime.datetime] = None,
    ) -> bool:
        info = self._resolve_defloc_auto_timezone(opts, place=place, when=when)
        if info is None:
            return False
        changed = False
        updates = {
            'deflocplus': bool(info['plus']),
            'defloczhour': int(info['zh']),
            'defloczminute': int(info['zm']),
            'deflocdst': bool(info['daylightsaving']),
            'defloctzid': str(info['tzid'] or ''),
            'defloctzauto': True,
        }
        for attr, value in updates.items():
            if getattr(opts, attr, None) != value:
                setattr(opts, attr, value)
                changed = True
        return changed

    def _read_step_alerts(self, opts) -> dict:
        """Step conjunction sound alerts (stepalertsdlg.StepAlertsDlg.fill).

        ChartSession.change_chart -> _handle_chart_alerts already runs the
        canonical chartalerts brain and calls soundfx.play_sound. This options
        group only exposes the wx dialog's configuration vectors so the Tauri
        app can edit the same sound-transit alert set."""
        prom = [bool(v) for v in getattr(opts, 'stepalerts_promplanets', [])]
        sigp = [bool(v) for v in getattr(opts, 'stepalerts_sigplanets', [])]
        siga = [bool(v) for v in getattr(opts, 'stepalerts_sigangles', [])]
        return {
            'stepalerts_enabled': bool(getattr(opts, 'stepalerts_enabled', True)),
            'stepalerts_promplanets': self._fit_bool_vector(prom, _STEP_ALERT_PROMPLANET_DEFAULTS),
            'stepalerts_sigplanets': self._fit_bool_vector(sigp, _STEP_ALERT_SIGPLANET_DEFAULTS),
            'stepalerts_sigangles': self._fit_bool_vector(siga, _STEP_ALERT_SIGANGLE_DEFAULTS),
        }

    @staticmethod
    def _fit_bool_vector(values: list[bool], defaults: tuple[bool, ...]) -> list[bool]:
        fitted = list(values[:len(defaults)])
        if len(fitted) < len(defaults):
            fitted.extend(bool(v) for v in defaults[len(fitted):])
        return fitted

    def _read_planets_points(self, opts) -> dict:
        """Options > Planets/Points remainder (Nodes / Fortuna / Syzygy /
        Arabic Parts). Scalars mirror the wx writers verbatim:
        morin.onNodes (morin.py:19846-19868), fortunedlg.check (:92-101),
        syzygydlg.check (:79-92), arabicpartsdlg.check (:2368-2381).
        The parts list is read through the wx-free arabicparts.ArabicParts
        slot helpers — the same readers PartsListCtrl.load uses
        (arabicpartsdlg.py:396-446)."""
        parts_payload = []
        ap = arabicparts.ArabicParts
        parts = list(getattr(opts, 'arabicparts', None) or [])
        ref_names = arabicparts.make_ref_name_resolver(
            parts,
            lof_name=str(mtexts.txts.get('LotOfFortune', u'Fortuna')),
        )
        for index, item in enumerate(parts):
            try:
                name = str(item[ap.NAME])
            except Exception:
                continue
            codes = arabicparts.normalize_formula_codes(
                item[ap.FORMULA] if len(item) > ap.FORMULA else None)
            trip = arabicparts.normalize_refdeg_triplet(ap.get_refdeg_triplet_base(item))
            female_codes = None
            female_trip = None
            if ap.has_female_formula(item):
                female_codes = list(arabicparts.normalize_formula_codes(item[ap.FEMALE_FORMULA]))
                try:
                    female_trip = _jsonable_refdeg(arabicparts.normalize_refdeg_triplet(item[ap.FEMALE_REFDEG]))
                except Exception:
                    female_trip = [0, 0, 0]
            nocturnal_codes = None
            nocturnal_trip = None
            nocturnal_formula = None
            if ap.has_nocturnal_formula(item):
                n_codes, n_trip = ap.get_nocturnal_formula_triplet(item, codes, trip)
                nocturnal_codes = [int(c) for c in arabicparts.normalize_formula_codes(n_codes)]
                nocturnal_trip = _jsonable_refdeg(arabicparts.normalize_refdeg_triplet(n_trip))
                nocturnal_formula = arabicparts.ArabicParts.format_formula_text(
                    item,
                    abovehorizon=False,
                    ref_names=ref_names,
                ) or ''
            parts_payload.append({
                'index': index,
                'name': name,
                # Base (male, diurnal-form) formula text, matching the wx
                # dialog's Formula column (arabicpartsdlg.py:442).
                'formula': arabicparts.ArabicParts.format_formula_text(
                    item,
                    ref_names=ref_names,
                ) or '',
                'diurnal': bool(arabicparts.ArabicParts.get_diurnal_flag(item)),
                'active': bool(arabicparts.ArabicParts.is_active_item(item)),
                'gendered': bool(arabicparts.ArabicParts.is_gendered_item(item)),
                'hasFemaleFormula': bool(arabicparts.ArabicParts.has_female_formula(item)),
                'hasNocturnalFormula': bool(arabicparts.ArabicParts.has_nocturnal_formula(item)),
                # Raw calculator state, so the skin's editor can prefill
                # without re-deriving anything (PartsListCtrl.load keeps the
                # same per-row maps — arabicpartsdlg.py:396-446).
                'codes': [int(c) for c in codes],
                'refdeg': _jsonable_refdeg(trip),
                'femaleCodes': female_codes,
                'femaleRefdeg': female_trip,
                'nocturnalCodes': nocturnal_codes,
                'nocturnalRefdeg': nocturnal_trip,
                'nocturnalFormula': nocturnal_formula,
                # The embedded-formula pack other lots' RE pickers reference
                # this row by (arabicpartsdlg.py:1453-1457).
                'embed': list(arabicparts.embedded_formula_pack(codes, trip)[:3]) + [_jsonable_refdeg(trip)],
            })
        return {
            'meannode': bool(getattr(opts, 'meannode', True)),
            'lotoffortune': int(getattr(opts, 'lotoffortune', 0) or 0),
            'syzmoon': int(getattr(opts, 'syzmoon', 0) or 0),
            'daynightorbdeg': int(getattr(opts, 'daynightorbdeg', 0) or 0),
            'daynightorbmin': int(getattr(opts, 'daynightorbmin', 0) or 0),
            'parts': parts_payload,
        }

    def _apply_planets_points(self, opts, fields: dict) -> tuple[bool, bool]:
        """Apply the Planets/Points group. Returns (changed, parts_removed).

        parts_removed mirrors morin.onArabicParts' `rem` flag
        (morin.py:19946-19953): a removed part invalidates options.topicals."""
        changed = False
        removed = False

        if 'meannode' in fields:
            value = bool(fields['meannode'])
            if bool(getattr(opts, 'meannode', True)) != value:
                opts.meannode = value
                changed = True
        if 'lotoffortune' in fields:
            # Two rules only: Asc + Moon − Sun always (Ptolemy) or reversed
            # by night. Anything else is the reversed rule.
            value = int(fields['lotoffortune'])
            if value != chart.Chart.LFMOONSUN:
                value = chart.Chart.LFDMOONSUN
            if int(getattr(opts, 'lotoffortune', 0) or 0) != value:
                opts.lotoffortune = value
                changed = True
        if 'syzmoon' in fields:
            value = max(0, min(2, int(fields['syzmoon'])))
            if int(getattr(opts, 'syzmoon', 0) or 0) != value:
                opts.syzmoon = value
                changed = True
        if 'daynightorbdeg' in fields:
            # IntValidator(0, 6) — arabicpartsdlg.py:980.
            value = max(0, min(6, int(fields['daynightorbdeg'])))
            if int(getattr(opts, 'daynightorbdeg', 0) or 0) != value:
                opts.daynightorbdeg = value
                changed = True
        if 'daynightorbmin' in fields:
            # IntValidator(0, 59) — arabicpartsdlg.py:992.
            value = max(0, min(59, int(fields['daynightorbmin'])))
            if int(getattr(opts, 'daynightorbmin', 0) or 0) != value:
                opts.daynightorbmin = value
                changed = True

        parts_active = fields.get('partsActive')
        if isinstance(parts_active, list):
            parts = list(getattr(opts, 'arabicparts', None) or [])
            for entry in parts_active:
                if not isinstance(entry, dict):
                    continue
                try:
                    index = int(entry['index'])
                    active = bool(entry['active'])
                except Exception:
                    continue
                if not (0 <= index < len(parts)):
                    continue
                if bool(arabicparts.ArabicParts.is_active_item(parts[index])) == active:
                    continue
                parts[index] = self._rebuild_part_with_active(parts[index], active)
                changed = True
            if changed:
                opts.arabicparts = parts

        if 'removeIndex' in fields and fields['removeIndex'] is not None:
            parts = list(getattr(opts, 'arabicparts', None) or [])
            try:
                index = int(fields['removeIndex'])
            except Exception:
                index = -1
            if 0 <= index < len(parts):
                parts.pop(index)
                opts.arabicparts = parts if parts else None
                changed = True
                removed = True

        if isinstance(fields.get('addPart'), dict):
            # OnAdd (arabicpartsdlg.py:1783-1828): max-count gate, then the
            # same row build PartsListCtrl.save serializes.
            parts = list(getattr(opts, 'arabicparts', None) or [])
            if 1 + len(parts) >= arabicparts.MAX_ARABICPARTS_NUM:
                # MaxArabicPartsNum guard (:1785-1792); count includes LoF row.
                raise ValueError(
                    str(mtexts.txts.get('MaxArabicPartsNum', 'Maximum number of parts is ')) +
                    str(arabicparts.MAX_ARABICPARTS_NUM) + '!')
            parts.append(self._build_part_from_fields(opts, fields['addPart']))
            opts.arabicparts = parts
            changed = True

        if isinstance(fields.get('updatePart'), dict):
            # OnModify (arabicpartsdlg.py:1830-1932) / _onLiveEdit (:2302-2353):
            # rewrite the selected row from the full editor state.
            spec = fields['updatePart']
            parts = list(getattr(opts, 'arabicparts', None) or [])
            try:
                index = int(spec.get('index'))
            except Exception:
                index = -1
            if 0 <= index < len(parts):
                parts[index] = self._build_part_from_fields(opts, spec, exclude_index=index)
                opts.arabicparts = parts
                changed = True

        if fields.get('removeAll'):
            # OnRemoveAll (arabicpartsdlg.py:2170-2217): delete every user part
            # (LoF is synthetic and survives); marks the removed flag so
            # topicals invalidate like single remove.
            if getattr(opts, 'arabicparts', None):
                opts.arabicparts = None
                changed = True
                removed = True

        if isinstance(fields.get('importParts'), list):
            # OnImport (arabicpartsdlg.py:2478-2660) via the extracted brain
            # parser; appends to the existing list.
            _ensure_arabic_part_tokens()
            parts = list(getattr(opts, 'arabicparts', None) or [])
            new_items, added, skipped, unresolved = arabicparts.parse_parts_json(
                fields['importParts'], parts,
                lof_name=str(mtexts.txts.get('LotOfFortune', u'Fortuna')))
            self._last_import_summary = {
                'imported': added, 'skipped': skipped, 'unresolved': unresolved,
            }
            if new_items:
                opts.arabicparts = parts + new_items
                changed = True

        if removed and getattr(opts, 'topicals', None) is not None:
            # morin.py:19950-19953 — removing a part invalidates topicals.
            opts.topicals = None

        return changed, removed

    def _build_part_from_fields(self, opts, spec: dict, exclude_index: Optional[int] = None):
        """Validate + build one options.arabicparts row from editor fields,
        enforcing the wx calculator's rules: non-empty name (PartsListCtrl.OnAdd
        arabicpartsdlg.py:276-278), 20-char cap (name ctrl SetMaxLength :1036),
        unique name across every list row including the LoF title (checkName
        :311-316; OnModify allows keeping its own name :1844-1850)."""
        _ensure_arabic_part_tokens()
        name = str(spec.get('name', '') or '').strip()[:20]
        if not name:
            raise ValueError(str(mtexts.txts.get('ArabicPartNameEmpty', 'The name must not be empty!')))
        parts = list(getattr(opts, 'arabicparts', None) or [])
        ap = arabicparts.ArabicParts
        taken = {str(mtexts.txts.get('LotOfFortune', u'Fortuna'))}
        for i, item in enumerate(parts):
            if exclude_index is not None and i == exclude_index:
                continue
            try:
                taken.add(str(item[ap.NAME]))
            except Exception:
                continue
        if name in taken:
            raise ValueError(str(mtexts.txts.get('ArabicPartAlreadyExists', 'This Arabic Part already exists!')))

        codes = self._coerce_part_codes(spec.get('codes'))
        female_codes = spec.get('femaleCodes')
        if female_codes is not None:
            female_codes = self._coerce_part_codes(female_codes)
        nocturnal_codes = spec.get('nocturnalCodes')
        if nocturnal_codes is not None:
            nocturnal_codes = self._coerce_part_codes(nocturnal_codes)
        return arabicparts.build_part_tuple(
            name, codes,
            bool(spec.get('diurnal', False)),
            spec.get('refdeg', (0, 0, 0)),
            active=bool(spec.get('active', True)),
            gendered=bool(spec.get('gendered', False)),
            female_codes=female_codes,
            female_refdeg=spec.get('femaleRefdeg', (0, 0, 0)),
            nocturnal_codes=nocturnal_codes,
            nocturnal_refdeg=spec.get('nocturnalRefdeg', (0, 0, 0)),
        )

    @staticmethod
    def _coerce_part_codes(codes) -> list:
        if not isinstance(codes, (list, tuple)) or len(codes) != 3:
            raise ValueError('codes must be a 3-item list')
        out = [int(c) for c in codes]
        for c in out:
            if c not in arabicparts.CODE_TO_NAME:
                raise ValueError('unknown formula code: %r' % (c,))
        return out

    def preview_arabic_part(self, spec: dict) -> dict:
        """Parse + format a candidate formula without writing options — the
        headless twin of the dialog's live Formula column
        (PartsListCtrl._format_formula_text, arabicpartsdlg.py:110-111; the wx
        dialog shows no computed longitude, so neither do we)."""
        _ensure_arabic_part_tokens()
        codes = self._coerce_part_codes(spec.get('codes'))
        female_codes = spec.get('femaleCodes')
        if female_codes is not None:
            female_codes = self._coerce_part_codes(female_codes)
        nocturnal_codes = spec.get('nocturnalCodes')
        if nocturnal_codes is not None:
            nocturnal_codes = self._coerce_part_codes(nocturnal_codes)
        item = arabicparts.build_part_tuple(
            str(spec.get('name', '') or 'Preview').strip() or 'Preview',
            codes,
            bool(spec.get('diurnal', False)),
            spec.get('refdeg', (0, 0, 0)),
            gendered=bool(spec.get('gendered', False)),
            female_codes=female_codes,
            female_refdeg=spec.get('femaleRefdeg', (0, 0, 0)),
            nocturnal_codes=nocturnal_codes,
            nocturnal_refdeg=spec.get('nocturnalRefdeg', (0, 0, 0)),
        )
        ap = arabicparts.ArabicParts
        ref_names = arabicparts.make_ref_name_resolver(
            getattr(self.options, 'arabicparts', None) or [],
            lof_name=str(mtexts.txts.get('LotOfFortune', u'Fortuna')),
        )
        female_text = None
        if ap.has_female_formula(item):
            female_text = ap.format_formula_text(item, male=False, ref_names=ref_names)
        nocturnal_text = None
        if ap.has_nocturnal_formula(item):
            nocturnal_text = ap.format_formula_text(item, abovehorizon=False, ref_names=ref_names)
        return {
            'formulaText': ap.format_formula_text(item, ref_names=ref_names) or '',
            'femaleFormulaText': female_text,
            'nocturnalFormulaText': nocturnal_text,
        }

    def export_arabic_parts_text(self) -> str:
        """JSON export text, byte-compatible with the wx OnExport file
        (arabicpartsdlg.py:2426-2469) via arabicparts.parts_json_text."""
        with self._lock:
            _ensure_arabic_part_tokens()
            return arabicparts.parts_json_text(
                getattr(self.options, 'arabicparts', None) or [],
                lof_name=str(mtexts.txts.get('LotOfFortune', u'Fortuna')))

    def import_arabic_parts(self, data: list) -> dict:
        """Apply a JSON import through the normal planetsPoints patch path so
        autosave + recalc fan-out behave like any other parts edit, then attach
        the wx-style imported/skipped/unresolved summary (OnImport :2652-2660)."""
        self._last_import_summary = {'imported': 0, 'skipped': 0, 'unresolved': 0}
        result = self.set_options({'planetsPoints': {'importParts': data}})
        result.update(self._last_import_summary)
        return result

    @staticmethod
    def _rebuild_part_with_active(item, active: bool):
        """Rewrite one stored Arabic-part tuple with a new ACTIVE slot,
        normalizing legacy 4-slot rows to the current 6/8-slot row exactly the
        way PartsListCtrl.save rebuilds rows (arabicpartsdlg.py:462-474)."""
        ap = arabicparts.ArabicParts
        name = item[ap.NAME]
        codes = ap._normalize_formula_triplet(
            item[ap.FORMULA] if len(item) > ap.FORMULA else None)
        diurnal = bool(ap.get_diurnal_flag(item))
        trip = ap.get_refdeg_triplet_base(item)
        try:
            gendered = bool(item[ap.GENDERED]) if (
                not ap.is_legacy_item(item) and len(item) > ap.GENDERED) else False
        except Exception:
            gendered = False
        rebuilt = [name, tuple(codes), diurnal, tuple(trip), bool(active), gendered]
        if ap.has_female_formula(item):
            female_codes = ap._normalize_formula_triplet(item[ap.FEMALE_FORMULA])
            try:
                female_trip = ap._normalize_ref_triplet(item[ap.FEMALE_REFDEG])
            except Exception:
                female_trip = (0, 0, 0)
            rebuilt.extend([tuple(female_codes), tuple(female_trip)])
        if ap.has_nocturnal_formula(item):
            while len(rebuilt) < ap.NOCTURNAL_FORMULA:
                rebuilt.append(None if len(rebuilt) == ap.FEMALE_FORMULA else (0, 0, 0))
            nocturnal_codes, nocturnal_trip = ap.get_nocturnal_formula_triplet(item, codes, trip)
            rebuilt.extend([tuple(nocturnal_codes), tuple(nocturnal_trip)])
        return tuple(rebuilt)

    def _read_theme_presets(self, opts=None, active_profile: Any = _ACTIVE_PROFILE_UNSET) -> list:
        presets = []
        if opts is not None and active_profile is _ACTIVE_PROFILE_UNSET:
            active_profile = self._style_profiles().active_profile()
        elif active_profile is _ACTIVE_PROFILE_UNSET:
            active_profile = None
        selected = _style_lab_system_preset_name(active_profile)
        if selected is None and active_profile is None and opts is not None:
            selected = _current_palette_preset_name(opts)
        modes = {
            _SYSTEM_AUTO_NAME: 'system',
            _MY_COLORS_NAME: 'custom',
            'Midnight': 'dark',
            'Daylight': 'light',
            NASA_ATLAS_PRESET_NAME: 'light',
            SUSAN_MILLER_PRESET_NAME: 'light',
            'Diurnal': 'light',
            'Classic Morinus': 'light',
            'Taurus': 'dark',
            'Nocturne': 'dark',
            'Sirius': 'dark',
            'Astro Zone': 'light',
            'Neo Tokyo': 'light',
            'Neo Tokyo Night': 'dark',
            'Starved Rock': 'light',
        }
        visible_names = list(settings_registry.SHIPPING_THEME_PRESET_NAMES)
        stored_profiles = []
        if opts is not None:
            stored_profiles = self._style_profiles().profile_summaries()
            saved_ids = {profile['id'] for profile in stored_profiles}
            visible_names.extend(name for name in PALETTE_PRESET_NAMES if name not in visible_names
                                 and _style_lab_system_profile_id(name) in saved_ids)
        for name in visible_names:
            values = _resolve_palette_preset_values(opts, name) if opts is not None else (
                _CURRENT_COLOR_NIGHT_PRESET if name == 'Midnight' else
                _CURRENT_COLOR_DAY_PRESET if name in (
                    _SYSTEM_AUTO_NAME,
                    'Daylight',
                    NASA_ATLAS_PRESET_NAME,
                    SUSAN_MILLER_PRESET_NAME,
                ) else
                _DIURNAL_PRESET if name == 'Diurnal' else
                _CLASSIC_MORINUS_PRESET if name == 'Classic Morinus' else
                _TAURUS_PRESET if name == 'Taurus' else
                _NOCTURNE_PRESET if name == 'Nocturne' else
                _SIRIUS_PRESET if name == 'Sirius' else {}
            )
            presets.append({
                'name': name,
                'label': _txt(_PALETTE_LABEL_KEYS[name], name) if name in _PALETTE_LABEL_KEYS else name,
                'mode': modes[name],
                'selected': name == selected,
                'chrome': {
                    attr: _rgb(values.get(attr))
                    for attr in _PALETTE_ATTR_NAMES
                    if attr in values
                },
            })
        if opts is not None:
            for profile in sorted(
                (
                    profile
                    for profile in stored_profiles
                    if (
                        isinstance(profile, dict)
                        and profile.get('id') not in BUILTIN_STYLE_PROFILE_IDS
                        and not str(profile.get('id') or '').startswith('theme-source-')
                    )
                ),
                key=lambda profile: (
                    str(profile.get('name') or '').casefold(),
                    str(profile.get('id') or ''),
                ),
            ):
                profile_id = str(profile.get('id') or '')
                if not profile_id:
                    continue
                presets.append({
                    'name': _style_profile_theme_name(profile_id),
                    'label': str(profile.get('name') or profile_id),
                    'mode': _theme_mode(opts, profile),
                    'selected': bool(
                        active_profile
                        and active_profile.get('id') == profile_id
                    ),
                    'chrome': {},
                })
        return presets

    # -- PATCH -------------------------------------------------------------

    @staticmethod
    def _display_refresh_mode(fields: dict) -> str:
        """Classify display-option fan-out.

        Overlay-only display controls update live options and redraw without
        rebuilding symbolic relationship charts.
        """
        # Chrome-only fields cannot promote a mixed display patch to recalc.
        keys = set(fields.keys()) - _DISPLAY_UI_STYLE_ONLY_FIELDS
        if not keys:
            return 'ui-style'
        if keys.issubset({'solarconditionmode'}):
            return 'inspector-data'
        if keys.issubset(_DISPLAY_TEXT_ONLY_FIELDS):
            return 'display-text'
        if keys.issubset(_DISPLAY_OVERLAY_ONLY_FIELDS):
            return 'display-overlay'
        return 'recalc'

    @staticmethod
    def _patch_affects_list_data(patch: dict) -> bool:
        """Whether an options patch can change retained list rows/queries."""
        for group, fields in patch.items():
            if not isinstance(fields, dict):
                continue
            if group in {'colors', 'primaryDirectionPreset', 'asteroidSelection'} or not fields:
                continue
            if group == 'display' and set(fields).issubset(_LIST_NEUTRAL_DISPLAY_FIELDS):
                continue
            if group == 'asteroids' and set(fields).issubset({'outerRingAll'}):
                continue
            if group == 'revolutions' and set(fields).issubset({
                    'revolutions_solarlocationmode', 'revolutions_lunarlocationmode',
                    'revolutions_planetslocationmode'}):
                continue
            if group == 'quickCharts' and set(fields).issubset({
                    'supplementary_location', 'primary_directions_launch_mode',
                    'multiwheel_open_at_three', 'chart_ring_count', 'chart_ring_zodiac'}):
                continue
            # The same stored flag is mirrored through Appearance and
            # Dignities. Showing the terms ring does not alter any list row.
            if group == 'dignities' and set(fields).issubset({'showterms'}):
                continue
            # ``housesystem`` is the small on-wheel house-system label.  It is
            # presentation even when written through the historical
            # houseSystem group rather than the display group.
            if group == 'houseSystem' and set(fields).issubset({'housesystem'}):
                continue
            if (
                group == 'speculum'
                and set(fields).issubset({'speedMode'})
                and str(fields.get('speedMode')) not in SPEED_DISPLAY_MODES
            ):
                continue
            if group == 'aspectList' and set(fields).issubset({'perfectionLinkMode'}):
                continue
            if group == 'primaryDirections' and set(fields).issubset(_PD_LIST_DISPLAY_FIELDS):
                continue
            if group == 'eclipses' and set(fields).issubset({'prenatal_eclipse_mode'}):
                continue
            return True
        return False

    @staticmethod
    def _patch_list_data_domain(patch: dict) -> Optional[str]:
        """The one chart input a list-changing patch alters, when it is known.

        ``'houses'`` marks a patch that only switches the house system: lists
        that never read houses or cusps keep their rows and do not refetch.
        ``None`` means any list may depend on the change.

        A patch confined to one technique-owned group (``primaryDirections``,
        ``orbs``, ``profections`` ...) names that group, so lists whose rows
        never read it (the secondary progression list reads none of
        ``_LIST_DATA_DOMAIN_GROUPS``) can keep their rows.
        """
        if set(patch) == {'houseSystem'}:
            fields = patch.get('houseSystem')
            if isinstance(fields, dict) and fields and set(fields).issubset({'hsys', 'housesystem'}):
                return 'houses'
        groups = {
            group for group, fields in patch.items()
            if isinstance(fields, dict) and fields
        }
        if len(groups) == 1:
            (group,) = groups
            if group in _LIST_DATA_DOMAIN_GROUPS:
                return group
        return None

    @staticmethod
    def _patch_retained_list_target(patch: dict) -> Optional[str]:
        """Narrow list invalidation when a patch has one known consumer."""
        if set(patch) == {'speculum'}:
            fields = patch.get('speculum')
            if isinstance(fields, dict) and fields:
                return 'speculum'
        # 'outer-ring': the ring's points changed, which the Aspect List and
        # the Speculum (its outer-ring section) both read.
        if set(patch) == {'asteroids'}:
            fields = patch.get('asteroids')
            if isinstance(fields, dict) and fields and not set(fields).issubset({'outerRingAll'}):
                return 'outer-ring'
        if set(patch) == {'display'}:
            fields = patch.get('display')
            if (
                isinstance(fields, dict) and
                bool(fields) and
                set(fields).issubset({
                    'showfixstars', 'aspects', 'aspect', 'traditionalaspects'
                })
            ):
                return 'outer-ring' if 'showfixstars' in fields else 'aspect-list'
        return None

    def set_options(self, patch: dict) -> dict:
        """Apply a partial, grouped update to the live options object, coercing
        each field, then apply the cheapest valid refresh for the changed group.

        ``patch`` mirrors the ``get_options`` group shape, e.g.
        ``{"houseSystem": {"hsys": "R"}, "colors": {"clrtexts": [10,20,30]}}``.
        Unknown keys are ignored. Returns the resulting ``get_options()`` plus a
        ``refreshedDocumentIds`` list.
        """
        if not isinstance(patch, dict):
            raise ValueError('patch must be an object')
        selection_command = patch.get('asteroidSelection')
        if isinstance(selection_command, dict) and selection_command.get('action') == 'select':
            with self._lock:
                store = self._asteroid_selections()
                if store is None:
                    raise ValueError('Options directory is unavailable')
                selected_numbers = store.numbers_for_command(selection_command)
            # Shared selections can refer to uninstalled bodies. Finish their
            # downloads outside the options lock, then validate the same revision
            # again before replacing the live chart.
            for number in selected_numbers:
                if not _asteroid_ephemeris_installed(self.options, number):
                    self.install_asteroid_ephemeris(number)
        with self._lock:
            opts = self.options
            patch = copy.deepcopy(patch)
            house_system = patch.get('houseSystem')
            if isinstance(house_system, dict) and house_system.pop('cycle', False):
                # Resolve against daemon truth under the options lock so rapid
                # shortcuts advance once each, even before React receives it.
                codes = houses.Houses.hsystems
                current = str(getattr(opts, 'hsys', codes[0]))
                index = codes.index(current) if current in codes else -1
                house_system['hsys'] = codes[(index + 1) % len(codes)]
            asteroid_selection_command = patch.pop('asteroidSelection', None)
            if asteroid_selection_command is not None:
                if not isinstance(asteroid_selection_command, dict) or not asteroid_selection_command:
                    raise ValueError('Invalid asteroid selection command')
                selection_store = self._asteroid_selections()
                if selection_store is None:
                    raise ValueError('Options directory is unavailable')
                if asteroid_selection_command.get('action') != 'save':
                    saved_numbers = selection_store.mutate(
                        asteroid_selection_command,
                        self._read_asteroids(opts)['selectedNumbers'],
                        lambda numbers: self._apply_asteroids(copy.copy(opts), {'selectedNumbers': numbers}),
                    )
                    if saved_numbers is not None:
                        patch['asteroids'] = {**patch.get('asteroids', {}), 'selectedNumbers': saved_numbers}
            preset_command = patch.pop('primaryDirectionPreset', None)
            if preset_command is not None and not isinstance(preset_command, dict):
                raise ValueError('Invalid primary-direction preset command')
            if preset_command and preset_command.get('action') != 'save':
                from .primary_direction_preset_service import options_patch
                saved = self._primary_direction_presets().mutate(preset_command, self._primary_direction_snapshot())
                if saved is not None:
                    for group, fields in options_patch(saved, opts).items():
                        patch[group] = {**patch.get(group, {}), **fields}
            patch = {group: fields for group, fields in patch.items() if fields}
            changed = False
            theme_font = None
            refresh_mode: Optional[str] = None
            inspector_data_changed = False

            def request_refresh(mode: str) -> None:
                nonlocal refresh_mode
                # A full chart recompute subsumes a house-only geometry refresh.
                # Inspector-only invalidation is the cheapest mode and must
                # never suppress a chart repaint requested by another group in
                # the same atomic options patch.
                if (
                    mode == 'recalc'
                    or refresh_mode is None
                    or refresh_mode in {'ui-style', 'inspector-data'}
                ):
                    refresh_mode = mode

            for group, fields in patch.items():
                if not isinstance(fields, dict):
                    continue
                if group == 'colors':
                    group_changed = self._apply_colors(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh('display-overlay')
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'display':
                    previous_solar_condition_mode = getattr(
                        opts,
                        'solarconditionmode',
                        _SOLAR_CONDITION_MODE_DEFAULT,
                    )
                    previous_precession_measure = getattr(opts, 'ascensional_precession_measure', 'ecliptic')
                    previous_void_course_policy = getattr(opts, 'voidcoursepolicy', 0)
                    if 'fontfamily' in fields:
                        theme_font = self._settings_theme_font(fields['fontfamily'])
                        if theme_font is not None:
                            # The active theme brings its own font: the choice
                            # edits that theme (written after this lock).
                            fields = {key: value for key, value in fields.items() if key != 'fontfamily'}
                            patch[group] = fields
                    group_changed = self._apply_display(opts, fields)
                    inspector_data_changed |= (
                        getattr(opts, 'voidcoursepolicy', 0) != previous_void_course_policy
                    )
                    # The Inspector shows the corrected frame's measure and arc.
                    inspector_data_changed |= (
                        getattr(opts, 'ascensional_precession_measure', 'ecliptic') != previous_precession_measure
                    )
                    appearance_keys = []
                    if fields.get('ascensional_readout') in ('mdo-quadrant', 'absolute', 'equatorial-signs'):
                        appearance_keys.append('readout')
                    if 'ascensional_equatorial_signs' in fields:
                        appearance_keys.append('showEquatorialSigns')
                    if appearance_keys and self._controller is not None:
                        for document in self._controller.documents():
                            session = self._controller.session(document.document_id)
                            state = session.get('chart_presentation') if session else None
                            if isinstance(state, dict) and any(key in state for key in appearance_keys):
                                session['chart_presentation'] = {
                                    **{key: value for key, value in state.items() if key not in appearance_keys},
                                    'revision': state.get('revision', 0) + 1,
                                }
                    if 'solarconditionmode' in fields:
                        inspector_data_changed |= (
                            getattr(
                                opts,
                                'solarconditionmode',
                                _SOLAR_CONDITION_MODE_DEFAULT,
                            )
                            != previous_solar_condition_mode
                        )
                    changed |= group_changed
                    if group_changed:
                        request_refresh(self._display_refresh_mode(fields))
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'aspectList':
                    group_changed = self._apply_aspect_list(opts, fields)
                    changed |= group_changed
                    if group_changed and any(
                        key != 'perfectionLinkMode' for key in fields
                    ):
                        request_refresh('retained-data')
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'houseSystem':
                    group_changed = self._apply_house_system(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh(
                            'display-overlay'
                            if set(fields).issubset({'housesystem'})
                            else 'house-system'
                        )
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'ayanamsha':
                    group_changed = self._apply_ayanamsha(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'orbs':
                    group_changed = self._apply_orbs(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'dignities':
                    group_changed = self._apply_dignities(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh(
                            'display-overlay'
                            if set(fields).issubset({'showterms'})
                            else 'recalc'
                        )
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'symbols':
                    group_changed = self._apply_symbols(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'lunarMansions':
                    group_changed = self._apply_lunar_mansions(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh('display-overlay')
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'speculum':
                    previous_speed_mode = normalize_speed_display_mode(
                        getattr(opts, 'speculum_speed_mode', SPEED_DISPLAY_DAILY))
                    group_changed = self._apply_speculum(opts, fields)
                    speed_mode_changed = (
                        'speedMode' in fields
                        and normalize_speed_display_mode(
                            getattr(opts, 'speculum_speed_mode', SPEED_DISPLAY_DAILY))
                        != previous_speed_mode
                    )
                    inspector_data_changed |= speed_mode_changed
                    changed |= group_changed
                    if group_changed:
                        # These options alter only the retained Speculum table
                        # and compact inspector formatting. Both coordinate
                        # families already exist on the current chart bodies.
                        request_refresh('retained-data')
                    self._autosave_group(opts, group, fields, group_changed)
                elif group == 'defaultLocation':
                    group_changed = self._apply_defloc(opts, fields)
                    changed |= group_changed
                    if group_changed:
                        request_refresh('recalc')
                elif group == 'export':
                    export_changed = self._apply_export(opts, fields)
                    changed |= export_changed
                    self._autosave_group(opts, group, fields, export_changed)
                elif group == 'primaryDirections':
                    pd_changed = self._apply_primary_directions(opts, fields)
                    changed |= pd_changed
                    if pd_changed:
                        if set(fields).issubset(_PD_LIST_DISPLAY_FIELDS):
                            # Rows already carry their colours; the switch only
                            # decides whether resident lists paint them.
                            request_refresh('ui-style')
                        elif set(fields).issubset(_PD_RETAINED_LIST_FIELDS):
                            # These controls replace only the retained
                            # circumambulation row world. The visible chart and
                            # every other retained surface stay untouched.
                            request_refresh('retained-data')
                        elif any(key not in _PD_IN_CHART_FIELDS for key in fields):
                            request_refresh('recalc')
                        else:
                            # Projection-only controls rebuild only open PD chart
                            # tabs through their retained binding/hook.  Radix,
                            # list and unrelated supplementary sessions stay put.
                            request_refresh('pd-in-chart')
                    self._autosave_group(opts, group, fields, pd_changed)
                elif group == 'profections':
                    prof_changed = self._apply_profections(opts, fields)
                    changed |= prof_changed
                    if prof_changed:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, prof_changed)
                elif group == 'revolutions':
                    rev_changed = self._apply_revolutions(opts, fields)
                    changed |= rev_changed
                    if rev_changed:
                        request_refresh('ui-style' if set(fields).issubset({
                            'revolutions_solarlocationmode', 'revolutions_lunarlocationmode',
                            'revolutions_planetslocationmode',
                        }) else 'recalc')
                    self._autosave_group(opts, group, fields, rev_changed)
                elif group == 'quickCharts':
                    qc_changed, qc_calc_changed = self._apply_quick_charts(opts, fields)
                    changed |= qc_changed
                    if qc_changed and 'supplementary_location' in fields:
                        request_refresh('ui-style')
                    if qc_changed and 'untimedcast' in fields:
                        # Untimed charts move to the new cast moment
                        # (Chart.recalc recasts them): positions change.
                        request_refresh('recalc')
                    if qc_changed and 'event_table_time_basis' in fields:
                        request_refresh('display-text')
                    if qc_changed and any(key in fields for key in (
                            'varga_drishti_mode', 'varga_node_special_drishti')):
                        request_refresh('display-overlay')
                    if qc_changed and any(key in fields for key in (
                            'multiwheel_open_at_three', 'chart_ring_count',
                            'chart_ring_zodiac')):
                        request_refresh('display-overlay')
                    if qc_calc_changed:
                        # Push the new progression calc values into open
                        # progression bindings BEFORE the recalc fan-out, so the
                        # rebuild uses them instead of the chart-retained ones
                        # (secdirui._on_calc passes the new value explicitly and
                        # writes the option, morin.py:18719-18737; the dialog OK
                        # then re-derives the open progression session,
                        # morin.py:20140).
                        if self._controller is not None:
                            try:
                                self._controller.apply_progression_calc_options(
                                    posfordate.progression_angle_method(
                                        getattr(opts, 'progressed_angle_method', posfordate.TRUE_SOLAR_ARC_LON)),
                                    posfordate.progression_day_type(
                                        getattr(opts, 'progression_day_type', posfordate.PROGRESSION_DAY_TYPE_Q2)),
                                    posfordate.solar_arc_angle_mode(
                                        getattr(
                                            opts,
                                            'solar_arc_angle_mode',
                                            posfordate.SOLAR_ARC_ANGLES_PROGRESSED,
                                        )
                                    ),
                                    changed_fields=set(fields),
                                )
                            except Exception:
                                logger.exception("Failed to update technique bindings")
                                raise
                        request_refresh(
                            'solar-arc'
                            if set(fields) <= {'solar_arc_angle_mode', 'solar_arc_angle_method'}
                            else 'recalc'
                        )
                    self._autosave_group(opts, group, fields, qc_changed)
                elif group == 'stepAlerts':
                    step_changed = self._apply_step_alerts(opts, fields)
                    changed |= step_changed
                    if step_changed:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, step_changed)
                elif group == 'almutens':
                    alm_changed = self._apply_almutens(opts, fields)
                    changed |= alm_changed
                    if alm_changed:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, alm_changed)
                elif group == 'firdaria':
                    fir_changed = self._apply_firdaria(opts, fields)
                    changed |= fir_changed
                    if fir_changed:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, fir_changed)
                elif group == 'timeLords':
                    tl_changed = self._apply_time_lords(opts, fields)
                    changed |= tl_changed
                    if tl_changed:
                        # Only the Time Lord lists, their ephemeris lanes and
                        # the confluence read these: their rows reload through
                        # the retained list data key; no chart recalculates.
                        request_refresh('retained-data')
                    self._autosave_group(opts, group, fields, tl_changed)
                elif group == 'eclipses':
                    ecl_changed = self._apply_eclipses(opts, fields)
                    changed |= ecl_changed
                    if ecl_changed:
                        if set(fields) <= {'prenatal_eclipse_mode'}:
                            request_refresh('display-overlay')
                        else:
                            request_refresh('recalc')
                    self._autosave_group(opts, group, fields, ecl_changed)
                elif group == 'fixedStars':
                    fs_selection_changed, fs_naming_changed = self._apply_fixed_stars(
                        opts, fields)
                    fs_changed = fs_selection_changed or fs_naming_changed
                    changed |= fs_changed
                    if fs_selection_changed:
                        # Mirror morin.onFixStarsOpt: rebuild the in-memory
                        # fixstars set on every open chart object BEFORE the
                        # recalc fan-out, since Chart.recalc alone keeps the stale
                        # star set (morin.py:20080; chart.py:616,1883).
                        self._rebuild_fixstars_on_open_charts()
                        request_refresh('recalc')
                    elif fs_naming_changed:
                        # Names are payload/render text.  Refresh snapshots and
                        # retained rows without rebuilding chart semantics.
                        request_refresh('display-text')
                    self._autosave_group(opts, group, fields, fs_changed)
                elif group == 'asteroids':
                    asteroid_selection_changed, asteroid_orb_changed = self._apply_asteroids(
                        opts, fields)
                    asteroid_changed = asteroid_selection_changed or asteroid_orb_changed
                    changed |= asteroid_changed
                    if asteroid_changed:
                        self._sync_asteroids_on_open_charts(
                            rebuild=asteroid_selection_changed)
                        request_refresh(
                            'recalc' if asteroid_selection_changed else 'display-overlay')
                    self._autosave_group(opts, group, fields, asteroid_changed)
                elif group == 'relationshipCharts':
                    rel_changed = self._apply_relationship_charts(opts, fields)
                    changed |= rel_changed
                    # The side-by-side counterpart only steers the next pane
                    # placement; nothing on screen is recalculated for it.
                    if rel_changed and set(fields) - {'side_by_side_relationship_counterpart'}:
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, rel_changed)
                elif group == 'languages':
                    lang_changed = self._apply_languages(opts, fields)
                    changed |= lang_changed
                    if lang_changed:
                        # Language changes affect labels, dates, titles and the
                        # selected font profile, not positions/houses/bindings.
                        # A full recalc can reset derived/comparison cursors;
                        # display-text emits fresh session metadata and causes
                        # every text-bearing frontend surface to refetch.
                        request_refresh('display-text')
                    self._autosave_group(opts, group, fields, lang_changed)
                elif group == 'planetsPoints':
                    pp_changed, _pp_removed = self._apply_planets_points(opts, fields)
                    changed |= pp_changed
                    if pp_changed:
                        # wx refreshes each writer with full recomputes
                        # (setNodes/calcFortune/calcSyzygy/calcArabicParts +
                        # aspect/almuten recalcs, morin.py:19862-19999); the
                        # daemon's Chart.recalc fan-out subsumes all of them.
                        request_refresh('recalc')
                    self._autosave_group(opts, group, fields, pp_changed)
            if preset_command and preset_command.get('action') == 'save':
                self._primary_direction_presets().mutate(preset_command, self._primary_direction_snapshot())
            if asteroid_selection_command and asteroid_selection_command.get('action') == 'save':
                selection_store.mutate(asteroid_selection_command, self._read_asteroids(opts)['selectedNumbers'])
            if changed:
                self._sync_detached_chart_options(patch)
            resolved_refresh_mode = refresh_mode or 'recalc'
            with self._list_neutral_session_ticks(patch):
                refreshed = (
                    []
                    if resolved_refresh_mode in {
                        'ui-style', 'retained-data', 'inspector-data',
                    }
                    else self._refresh_all(resolved_refresh_mode) if refresh_mode else []
                )
        # Outside the options lock: the draft service calls into this service
        # while holding its own.
        theme_draft = self._write_settings_theme_font(theme_font) if theme_font else None
        result = self.get_options()
        if theme_draft is not None:
            result['styleDraft'] = theme_draft
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = resolved_refresh_mode if refresh_mode else ('ui-style' if preset_command or asteroid_selection_command else None)
        result['listDataChanged'] = self._patch_affects_list_data(patch)
        result['retainedListTarget'] = self._patch_retained_list_target(patch)
        result['listDataDomain'] = self._patch_list_data_domain(patch)
        result['inspectorDataChanged'] = inspector_data_changed
        return result

    @staticmethod
    def _theme_typeface_source(profile):
        """The theme name a profile's drafts are kept under."""
        source = _style_lab_system_preset_name(profile)
        return source if source is not None else _style_profile_theme_name(str(profile['id']))

    def _effective_theme_typeface(self, profile):
        """The interface typeface an app/combined theme shows: its working
        copy's when it has one (unsaved edits included), else its saved one;
        None when the theme brings no font (your Settings font shows).
        Reads the draft index lock-free (safe under this service's lock)."""
        if not profile or profile.get('scope') not in ('app', 'combined'):
            return None
        entry = self._style_drafts().ui_typeface_for_source(self._theme_typeface_source(profile))
        return entry['uiTypeface'] if entry is not None else _theme_ui_typeface(profile)

    def _settings_theme_font(self, value):
        """Settings' typeface choice when the active theme brings its own
        font: an edit to that theme, returned as what to write into its
        working copy. None when the theme brings no font (the choice is then
        your setting). Caller holds this service's lock; nothing is written."""
        profile = self._style_profiles().active_profile()
        if self._effective_theme_typeface(profile) is None:
            return None
        if value == _THEME_FONT_PROFILE:
            # The theme's own face, listed first when it is no catalog font.
            stack = _theme_ui_typeface(profile) or self._effective_theme_typeface(profile)
        else:
            stack = _font_profile_stack(_coerce_font_profile(value))
        return {'source': self._theme_typeface_source(profile), 'stack': stack}

    def _write_settings_theme_font(self, edit):
        """Write a theme-owned font choice into that theme's working copy
        (opened from the saved theme on first edit). The saved theme stays as
        it is until Save; choosing its own font again clears the edit. Never
        under this service's lock. Returns the draft write's result."""
        from webapp.daemon.style_draft_service import StyleDraftConflictError
        drafts = self._style_drafts()
        source = edit['source']
        entry = drafts.ui_typeface_for_source(source)
        if entry is not None:
            draft_id = entry['draftId']
        else:
            profile = self.migrate_wheel_profile(self.get_style_lab_theme_profile(source))
            draft_id = drafts.create_draft(profile=profile, profile_id=profile.get('id'),
                                           source_theme_name=source)['draftId']
        for attempt in range(3):
            try:
                return drafts.patch_draft(draft_id, {'app.type.familyUi': edit['stack']},
                                          expected=drafts.get_draft(draft_id)['revision'])
            except StyleDraftConflictError:
                # Another writer moved the draft between read and write; the
                # one-key edit applies to the newer revision as well.
                if attempt == 2:
                    raise

    def set_revolutions_scoped(self, fields: dict) -> dict:
        """Apply Revolutions options without the global open-document refresh.

        The sidebar/tab Marr row follows ``morin._toggle_session_marr_flag``:
        write the option, clear Revolution caches, then rebuild the clicked return
        session in place. Settings still use ``set_options({"revolutions": ...})``
        for full fan-out.
        """
        if not isinstance(fields, dict):
            raise ValueError('fields must be an object')
        with self._lock:
            changed = self._apply_revolutions(self.options, fields)
            self._autosave_group(self.options, 'revolutions', fields, changed)
        result = self.get_options()
        result['changed'] = changed
        result['refreshedDocumentIds'] = []
        return result

    def _autosave_group(self, opts, group: str, fields: dict, changed: bool) -> None:
        """Persist the same option file(s) the wx handler persists."""
        if not changed:
            return
        # Direct presentation commands have no Apply/Save control.
        force_presentation_save = (
            group == 'display' and (
                'presentation_cursor' in fields or set(fields) <= {'inspector_speculum_precision', 'table_font'}
                or {'square_traditional_points', 'single_charts_open_square'}.intersection(fields)
                # The Glyphs pickers write through like the other direct
                # Style Lab commands; there is no Apply.
                or set(fields) <= glyph_set_service.GLYPH_SET_OPTION_FIELDS
                # The navigation bar's step sizes, units and date field are
                # set on the bar itself (its menu, a double-click): no Apply.
                or set(fields) <= _NAVBAR_DIRECT_FIELDS
                or set(fields) <= _RECTIFICATION_DIRECT_FIELDS
            )
        ) or (group == 'asteroids' and 'outerRingAll' in fields) or (
            # Set on the lists, lane menus and Settings alike (no Apply).
            group == 'timeLords'
        )
        if not force_presentation_save and not getattr(opts, 'autosave', False):
            return

        savers: list[str] = []
        if group == 'colors':
            savers.append('saveColors')
        elif group == 'display':
            # Map units and line weight persist through the shared Astrocart
            # preferences writer.
            if set(fields) - {
                'astrocart_distance_units', 'astrocart_line_weight', 'astrocart_line_labels',
                'astrocart_local_space_bearings',
            }:
                savers.append('saveAppearance1')
            if 'fontfamily' in fields:
                savers.append('saveLanguages')
        elif group == 'aspectList':
            savers.append('saveAppearance1')
        elif group == 'export':
            savers.append('saveAppearance1')
        elif group == 'houseSystem':
            savers.append('saveHouseSystem')
        elif group in ('ayanamsha', 'lunarMansions'):
            savers.append('saveAyanamsa')
        elif group == 'orbs':
            if any(attr in fields for attr in (
                    *_ORB_MATRIX_FIELDS, *_ORB_VECTOR_FIELDS, *_ORB_SCALAR_FIELDS,
                    'orbPolicy', 'orbCell', 'orbCellReset', 'orbResetAll')):
                savers.append('saveOrbs')
            if any(key in fields for key in ('fixstarsOrbAll', 'fixstarsOrb', 'fixstarsOrbMode')):
                savers.append('saveFixstars')
        elif group == 'dignities':
            if any(attr in fields for attr in _DIGNITY_BOOL_FIELDS):
                savers.append('saveAppearance1')
            if 'dignityscores' in fields:
                savers.append('saveChartAlmuten')
            if 'dignities' in fields:
                savers.append('saveDignities')
            if 'selterm' in fields or 'terms' in fields:
                savers.append('saveTerms')
        elif group == 'symbols':
            savers.append('saveSymbols')
        elif group == 'speculum':
            savers.append('saveAppearance2')
        elif group == 'primaryDirections':
            if any(key not in _PD_IN_CHART_FIELDS for key in fields):
                savers.extend(('savePrimaryDirs', 'savePrimaryKeys'))
            if any(key in _PD_IN_CHART_FIELDS for key in fields):
                savers.append('savePDsInChart')
        elif group == 'profections':
            savers.append('saveProfections')
        elif group == 'revolutions':
            savers.append('saveRevolutions')
        elif group == 'quickCharts':
            savers.append('saveQuickCharts')
        elif group == 'stepAlerts':
            savers.append('saveStepAlerts')
        elif group == 'almutens':
            savers.append('saveChartAlmuten')
        elif group == 'firdaria':
            savers.append('saveFirdaria')
        elif group == 'timeLords':
            if 'firdariaBonatti' in fields:
                savers.append('saveFirdaria')
            savers.append('saveTimeLords')
        elif group == 'eclipses':
            # eclipse_chart_moment persists inside the quickcharts.opt pickle
            # (options.saveQuickCharts, options.py:2734).
            savers.append('saveQuickCharts')
        elif group == 'fixedStars':
            # FixStarsDlg.check persists the active star set via saveFixstars
            # (fixstarsdlg.py:546-547; options.saveFixstars options.py:2586).
            savers.append('saveFixstars')
        elif group == 'asteroids':
            savers.append('saveAsteroids')
        elif group == 'relationshipCharts':
            savers.append('saveComposite')
        elif group == 'languages':
            savers.append('saveLanguages')
        elif group == 'planetsPoints':
            # Per-field saver parity with the four wx handlers
            # (morin.py:19859/19916/19956/19992).
            if 'meannode' in fields:
                savers.append('saveNodes')
            if 'lotoffortune' in fields:
                savers.append('saveFortune')
            if 'syzmoon' in fields:
                savers.append('saveSyzygy')
            if any(attr in fields for attr in (
                    'daynightorbdeg', 'daynightorbmin',
                    'partsActive', 'removeIndex', 'addPart', 'updatePart',
                    'removeAll', 'importParts')):
                savers.append('saveTopicalandParts')

        if group == 'primaryDirections' and any(key in fields for key in ('pdpromapogee', 'pdsigapogee')):
            savers.append('saveAppearance1')
        self._run_autosave_methods(opts, savers)

    def _run_autosave_methods(self, opts, method_names: list[str]) -> None:
        seen: set[str] = set()
        for name in method_names:
            if name in seen:
                continue
            seen.add(name)
            saver = getattr(opts, name, None)
            if saver is None:
                continue
            try:
                saver()
            except Exception:
                pass

    def _apply_colors(self, opts, fields: dict) -> bool:
        changed = False
        manual_palette_change = False
        edited_colors: set[str] = set()
        follow_requested = bool(fields.get('follow_os_theme')) if 'follow_os_theme' in fields else False
        for attr in _COLOR_RGB_FIELDS:
            if attr in fields:
                rgb = _coerce_rgb(fields[attr])
                if rgb is not None and getattr(opts, attr, None) != rgb:
                    setattr(opts, attr, rgb)
                    changed = True
                    manual_palette_change = True
                    edited_colors.add(attr)
        for attr in _COLOR_LIST_FIELDS:
            if attr in fields and isinstance(fields[attr], (list, tuple)):
                list_changed = _set_color_list_attr(opts, attr, fields[attr])
                changed |= list_changed
                manual_palette_change |= list_changed
                if list_changed:
                    edited_colors.add(attr)
        for attr in _COLOR_FLOAT_FIELDS:
            if attr not in fields:
                continue
            new = _unit_interval(fields[attr])
            if _unit_interval(getattr(opts, attr, 0.2)) != new:
                setattr(opts, attr, new)
                changed = True
                manual_palette_change = True
        for attr in _COLOR_BOOL_FIELDS:
            if attr not in fields:
                continue
            if attr == 'follow_os_theme':
                if follow_requested:
                    changed |= _apply_palette_values(
                        opts,
                        _SYSTEM_AUTO_NAME,
                        _resolve_palette_preset_values(opts, _SYSTEM_AUTO_NAME),
                    )
                elif bool(getattr(opts, attr, True)):
                    setattr(opts, attr, False)
                    changed = True
                continue
            new = bool(fields[attr])
            if bool(getattr(opts, attr, False)) != new:
                setattr(opts, attr, new)
                changed = True
                manual_palette_change |= attr not in ('blendminordignities', 'showdignityglyphs', 'showtermglyphs', 'showfaceglyphs', 'useplanetcolorsforsubdivisions')
                if attr == 'useplanetcolors':
                    edited_colors.add(attr)
        if manual_palette_change and not follow_requested:
            if bool(getattr(opts, 'follow_os_theme', True)):
                opts.follow_os_theme = False
                changed = True
            _maybe_update_custom_palette(opts)
            _record_settings_color_overrides(opts, edited_colors)
        return changed

    def _apply_display(self, opts, fields: dict) -> bool:
        compositions = validate_compositions(fields['wheel_compositions']) if 'wheel_compositions' in fields else None
        changed = False
        if 'astrocart_distance_units' in fields:
            from .workspace_service import workspace_service
            changed |= workspace_service.set_astrocart_distance_units(fields['astrocart_distance_units'])
        if 'astrocart_line_weight' in fields:
            from .workspace_service import workspace_service
            changed |= workspace_service.set_astrocart_line_weight(fields['astrocart_line_weight'])
        if 'astrocart_line_labels' in fields:
            from .workspace_service import workspace_service
            changed |= workspace_service.set_astrocart_line_labels(fields['astrocart_line_labels'])
        if 'astrocart_local_space_bearings' in fields:
            from .workspace_service import workspace_service
            changed |= workspace_service.set_astrocart_local_space_bearings(
                fields['astrocart_local_space_bearings']
            )
        if compositions is not None:
            if getattr(opts, 'wheel_presets_active', False):
                # Ring layout belongs to the theme document; it is edited through
                # the wheel-style endpoint, which can write the theme's draft.
                raise ValueError('wheel ring layout is edited through /api/options/wheel-presets')
            else:
                for composition in compositions.values():
                    composition['customized'] = True
                opts.wheel_compositions = {**getattr(opts, 'wheel_compositions', {}), **compositions}
            changed = True
        for attr in _DISPLAY_BOOL_FIELDS:
            # Houses/terms/decans are the user's choice per wheel type
            # (_apply_display_rings), never these stored options.
            if attr in fields and attr not in DISPLAY_RING_FIELDS:
                setattr(opts, attr, bool(fields[attr]))
                changed = True
        for attr in _DISPLAY_INT_FIELDS:
            if attr in fields:
                try:
                    if attr == 'solarconditionmode' and isinstance(fields[attr], bool):
                        continue
                    value = int(fields[attr])
                    if attr == 'voidcoursepolicy':
                        if type(fields[attr]) is not int or value not in (0, 1, 2):
                            continue
                        if getattr(opts, attr, 0) == value:
                            continue
                    if attr == 'synodicmode' and value not in (0, 1):
                        continue
                    if attr == 'theme' and value not in (0, 1, 2, 3, 4):
                        continue
                    if attr == 'solarconditionmode':
                        if value not in _SOLAR_CONDITION_MODE_VALUES:
                            continue
                        if int(getattr(opts, attr, _SOLAR_CONDITION_MODE_DEFAULT)) == value:
                            continue
                    setattr(opts, attr, value)
                    changed = True
                except (TypeError, ValueError):
                    pass
        # Fixed-length bool vectors (aspect[12] / transcendental[3]): assign
        # element-wise so per-index draw toggles round-trip; ignore length drift.
        for attr in _DISPLAY_BOOL_VECTOR_FIELDS:
            if attr in fields and isinstance(fields[attr], (list, tuple)):
                existing = getattr(opts, attr, None)
                incoming = [bool(v) for v in fields[attr]]
                if isinstance(existing, list) and len(existing) == len(incoming):
                    for i, v in enumerate(incoming):
                        existing[i] = v
                else:
                    setattr(opts, attr, incoming)
                changed = True
        if bool(getattr(opts, 'traditionalaspects', False)) and (
            'traditionalaspects' in fields or 'aspect' in fields
        ):
            aspects = getattr(opts, 'aspect', None)
            if isinstance(aspects, list):
                for i in _MINOR_ASPECT_INDICES:
                    if i < len(aspects) and bool(aspects[i]):
                        aspects[i] = False
                        changed = True
        for attr in _DISPLAY_INT_SLIDER_FIELDS:
            if attr in fields:
                try:
                    setattr(opts, attr, int(round(float(fields[attr]))))
                    changed = True
                except (TypeError, ValueError):
                    pass
        for attr in _DISPLAY_FLOAT_SLIDER_FIELDS:
            if attr in fields:
                try:
                    setattr(opts, attr, float(fields[attr]))
                    changed = True
                except (TypeError, ValueError):
                    pass
        for attr in _DISPLAY_ENUM_STR_FIELDS:
            if attr in fields:
                val = str(fields[attr])
                if attr == 'inspector_text_size' and (
                    val not in ('normal', 'larger', 'extra-large')
                    or val == getattr(opts, attr, 'normal')
                ):
                    continue
                if attr == 'inspector_speculum_precision' and (
                    val not in _INSPECTOR_SPECULUM_PRECISIONS or val == _inspector_speculum_precision(opts)
                ):
                    continue
                if attr == 'table_font' and (val not in _TABLE_FONTS or val == _table_font(opts)):
                    continue
                if attr == 'keyprompts_style' and val not in _KEYPROMPT_STYLE_CATALOG:
                    continue
                if attr == 'dateconvention':
                    val = dateformat.coerce_date_convention(val)
                if attr == 'ascensional_readout' and val not in ('mdo-quadrant', 'absolute', 'equatorial-signs'):
                    continue
                if attr == 'biwheel_style' and (
                    val not in BIWHEEL_STYLES or val == getattr(opts, attr, None)
                ):
                    continue
                if attr == 'ascensional_precession_measure' and (
                    val not in _ASCENSIONAL_PRECESSION_MEASURES or val == getattr(opts, attr, 'ecliptic')
                ):
                    continue
                if attr == 'anglo_dense_label_layout' and val not in _ANGLO_DENSE_LABEL_LAYOUT_VALUES:
                    continue
                setattr(opts, attr, val)
                changed = True
        if 'navbar_step_counts' in fields and isinstance(fields['navbar_step_counts'], dict):
            counts = _navbar_step_counts(fields['navbar_step_counts'])
            if counts != _navbar_step_counts(getattr(opts, 'navbar_step_counts', {})):
                opts.navbar_step_counts = counts
                changed = True
        if 'navbar_units' in fields and isinstance(fields['navbar_units'], dict):
            units = _navbar_units(fields['navbar_units'])
            if units != _navbar_units(getattr(opts, 'navbar_units', {})):
                opts.navbar_units = units
                changed = True
        if 'navbar_show_date' in fields and isinstance(fields['navbar_show_date'], bool):
            if fields['navbar_show_date'] != (getattr(opts, 'navbar_show_date', False) is True):
                opts.navbar_show_date = fields['navbar_show_date']
                changed = True
        if 'rectification_step_seconds' in fields:
            step = fields['rectification_step_seconds']
            if (
                not isinstance(step, bool) and step in RECTIFICATION_STEP_SECONDS
                and int(step) != _rectification_step_seconds(opts)
            ):
                opts.rectification_step_seconds = int(step)
                changed = True
        if 'fontfamily' in fields and fields['fontfamily'] != _THEME_FONT_PROFILE:
            opts.fontfamily = _coerce_font_profile(fields['fontfamily'])
            changed = True
        for kind, attr in glyph_set_service.GLYPH_SET_OPTION_FOR_KIND.items():
            if attr not in fields:
                continue
            value = glyph_set_service.coerce_glyph_set(opts, kind, fields[attr])
            if value is not None and value != getattr(opts, attr, None):
                setattr(opts, attr, value)
                changed = True
        changed |= self._apply_display_rings(opts, fields)
        self._sync_menu_wheel_visibility(opts, fields)
        return changed

    @staticmethod
    def _apply_aspect_list(opts, fields: dict) -> bool:
        changed = False
        if 'showAspectsForDerivedPoints' in fields:
            value = bool(fields['showAspectsForDerivedPoints'])
            if bool(getattr(opts, 'showaspectsforderivedpoints', False)) != value:
                opts.showaspectsforderivedpoints = value
                changed = True
        if 'perfectionLinkMode' in fields:
            value = str(fields['perfectionLinkMode'])
            if value in ('transits', 'secondary') and str(getattr(
                    opts, 'aspectlist_perfection_link_mode', 'transits')) != value:
                opts.aspectlist_perfection_link_mode = value
                changed = True
        return changed

    def _apply_export(self, opts, fields: dict) -> bool:
        changed = False
        if isinstance(fields.get('pngWatermarkText'), str):
            text = fields['pngWatermarkText'].strip()
            if getattr(opts, 'png_watermark_text', '') != text:
                opts.png_watermark_text = text
                changed = True
        if 'pngWatermarkStyle' in fields:
            style = str(fields['pngWatermarkStyle'] or '')
            if style in _PNG_WATERMARK_STYLE_VALUES and getattr(opts, 'png_watermark_style', 'kosugi') != style:
                opts.png_watermark_style = style
                changed = True
        if 'pngChartAppearance' in fields:
            appearance = str(fields['pngChartAppearance'] or '')
            if (
                appearance in _PNG_CHART_APPEARANCE_VALUES
                and str(getattr(opts, 'png_chart_appearance', 'screen')) != appearance
            ):
                opts.png_chart_appearance = appearance
                changed = True
        if 'pngPageFormat' in fields:
            page_format = str(fields['pngPageFormat'] or '')
            if page_format in _PNG_PAGE_FORMAT_VALUES and str(getattr(opts, 'png_page_format', 'A4')) != page_format:
                opts.png_page_format = page_format
                changed = True
        if 'pngIncludeOverlays' in fields:
            include = bool(fields['pngIncludeOverlays'])
            if bool(getattr(opts, 'png_include_overlays', True)) != include:
                opts.png_include_overlays = include
                changed = True
        if 'pdfChartColorMode' in fields:
            mode = str(fields['pdfChartColorMode'] or '')
            if mode in _PDF_CHART_COLOR_MODE_VALUES and str(getattr(opts, 'pdf_chart_color_mode', 'monochrome')) != mode:
                opts.pdf_chart_color_mode = mode
                changed = True
        if 'pdfChartRasterPreset' in fields:
            preset = str(fields['pdfChartRasterPreset'] or '')
            if preset in _PDF_CHART_RASTER_PRESET_VALUES and str(getattr(opts, 'pdf_chart_raster_preset', 'clean')) != preset:
                opts.pdf_chart_raster_preset = preset
                changed = True
        if 'pdfPageFormat' in fields:
            page_format = str(fields['pdfPageFormat'] or '')
            if page_format in _PDF_PAGE_FORMAT_VALUES and str(getattr(opts, 'pdf_page_format', 'A4')) != page_format:
                opts.pdf_page_format = page_format
                changed = True
        if 'pdfIncludeOverlays' in fields:
            include = bool(fields['pdfIncludeOverlays'])
            if bool(getattr(opts, 'pdf_include_overlays', True)) != include:
                opts.pdf_include_overlays = include
                changed = True
        if 'listExportAspectSymbols' in fields:
            include = bool(fields['listExportAspectSymbols'])
            if bool(getattr(opts, 'list_export_aspect_symbols', False)) != include:
                opts.list_export_aspect_symbols = include
                changed = True
        return changed

    def _apply_house_system(self, opts, fields: dict) -> bool:
        changed = False
        if 'hsys' in fields:
            code = str(fields['hsys'])
            if code in houses.Houses.hsystems:
                opts.hsys = code
                # The label overlay and the houses ring are independent display
                # choices; a system selection never rewrites either.
                changed = True
            else:
                raise ValueError(f'unknown house system code: {code!r}')
        if 'housesystem' in fields:
            opts.housesystem = bool(fields['housesystem'])
            changed = True
        return changed

    def _apply_ayanamsha(self, opts, fields: dict) -> bool:
        if 'ayanamsha' in fields:
            try:
                idx = int(fields['ayanamsha'])
            except (TypeError, ValueError):
                raise ValueError('ayanamsha must be an integer index')
            try:
                count = len(mtexts.ayanamshalist)
            except Exception:
                count = idx + 1
            if not (0 <= idx < count):
                raise ValueError(f'ayanamsha index out of range: {idx}')
            opts.ayanamsha = idx
            return True
        return False

    def _apply_orbs(self, opts, fields: dict) -> bool:
        changed = False
        if 'orbPolicy' in fields and fields['orbPolicy'] in orb_policy.POLICIES:
            changed = getattr(opts, 'orb_policy', orb_policy.CUSTOM) != fields['orbPolicy']
            opts.orb_policy = fields['orbPolicy']
        changed = self._apply_orb_edits(opts, fields) or changed
        for attr in _ORB_MATRIX_FIELDS:
            if attr in fields and isinstance(fields[attr], (list, tuple)):
                try:
                    setattr(opts, attr, [[float(v) for v in row] for row in fields[attr]])
                    changed = True
                except (TypeError, ValueError):
                    pass
        for attr in _ORB_VECTOR_FIELDS:
            if attr in fields and isinstance(fields[attr], (list, tuple)):
                try:
                    setattr(opts, attr, [float(v) for v in fields[attr]])
                    changed = True
                except (TypeError, ValueError):
                    pass
        for attr in _ORB_SCALAR_FIELDS:
            if attr in fields:
                try:
                    setattr(opts, attr, float(fields[attr]))
                    changed = True
                except (TypeError, ValueError):
                    pass
        return fixed_star_orbs.apply(opts, fields) or changed

    @staticmethod
    def _apply_orb_edits(opts, fields: dict) -> bool:
        """Cell edits and resets, kept per base.

        The Default base edits ``options.orbis`` itself (reset = ``def_orbis``);
        a preset keeps its edits in ``orb_overrides[base]``. Nothing a preset
        defines is ever overwritten, so every edit can be reset.
        """
        base = orb_policy.base(opts)
        overrides = dict(getattr(opts, 'orb_overrides', None) or {})
        own = {str(r): dict(a) for r, a in (overrides.get(base) or {}).items()}
        changed = False

        def cell(spec):
            try:
                row, aspect = int(spec['row']), int(spec['aspect'])
            except (KeyError, TypeError, ValueError):
                return None
            if 0 <= row < len(opts.orbis) and 0 <= aspect < len(opts.orbis[row]):
                return row, aspect
            return None

        edit = fields.get('orbCell')
        if isinstance(edit, dict) and (target := cell(edit)) is not None:
            try:
                value = max(0.0, float(edit['value']))
            except (KeyError, TypeError, ValueError):
                value = None
            if value is not None:
                row, aspect = target
                if base == orb_policy.CUSTOM:
                    opts.orbis = [list(r) for r in opts.orbis]
                    opts.orbis[row][aspect] = value
                else:
                    own.setdefault(str(row), {})[str(aspect)] = value
                changed = True
        reset = fields.get('orbCellReset')
        if isinstance(reset, dict) and (target := cell(reset)) is not None:
            row, aspect = target
            if base == orb_policy.CUSTOM:
                opts.orbis = [list(r) for r in opts.orbis]
                opts.orbis[row][aspect] = float(opts.def_orbis[row][aspect])
            else:
                own.get(str(row), {}).pop(str(aspect), None)
                if not own.get(str(row)):
                    own.pop(str(row), None)
            changed = True
        if fields.get('orbResetAll'):
            if base == orb_policy.CUSTOM:
                opts.orbis = copy.deepcopy(opts.def_orbis)
            own = {}
            changed = True
        if base != orb_policy.CUSTOM:
            if own:
                overrides[base] = own
            else:
                overrides.pop(base, None)
            opts.orb_overrides = overrides
        return changed

    def _apply_dignities(self, opts, fields: dict) -> bool:
        changed = False
        for attr in _DIGNITY_BOOL_FIELDS:
            if attr in fields and attr not in DISPLAY_RING_FIELDS:
                setattr(opts, attr, bool(fields[attr]))
                changed = True
        for attr in _DIGNITY_INT_FIELDS:
            if attr in fields:
                try:
                    setattr(opts, attr, int(fields[attr]))
                    changed = True
                except (TypeError, ValueError):
                    pass
        for attr in _DIGNITY_LIST_FIELDS:
            if attr in fields and isinstance(fields[attr], (list, tuple)):
                try:
                    setattr(opts, attr, [int(v) for v in fields[attr]])
                    changed = True
                except (TypeError, ValueError):
                    pass
        for attr in _DIGNITY_TABLE_FIELDS:
            if attr in fields and isinstance(fields[attr], list):
                setattr(opts, attr, fields[attr])
                changed = True
        changed |= self._apply_display_rings(opts, fields)
        self._sync_menu_wheel_visibility(opts, fields)
        return changed

    def _apply_symbols(self, opts, fields: dict) -> bool:
        """Patch the glyph-variant settings (symbolsdlg.SymbolsDlg.check), then
        resync ``common.common`` so the live glyph map reflects the new variant.

        symbolsdlg's OK handler calls ``common.common.update(options)``
        (symbolsdlg.py:173) to rebuild ``common.Planets`` after a variant change
        (the Uranus/Pluto glyph chars come from there — common.py:388-393). The
        chart snapshot only re-runs ``update`` at process init
        (export_chart_json.py:139), so a runtime variant change would not take
        effect on re-render unless we resync here. Pluto accepts only the
        supported standard choices 2/3."""
        changed = False
        for attr in _SYMBOL_BOOL_FIELDS:
            if attr in fields:
                setattr(opts, attr, bool(fields[attr]))
                changed = True
        for attr in _SYMBOL_INT_FIELDS:
            if attr in fields:
                try:
                    val = int(fields[attr])
                except (TypeError, ValueError):
                    continue
                if attr == 'pluto' and val not in (2, 3):
                    continue
                setattr(opts, attr, val)
                changed = True
        if changed:
            # Rebuild common.Planets from the new variant choices — the headless
            # analogue of symbolsdlg's common.common.update(options). Reached via
            # the already-imported export_chart_json (chart_service.py:14) so the
            # daemon needn't import the wx-laden common module directly.
            try:
                from webapp.frontend.scripts import export_chart_json
                export_chart_json.common.common.update(opts)
            except Exception:
                pass
        return changed

    def _apply_lunar_mansions(self, opts, fields: dict) -> bool:
        """Patch mansion frame and inspector visibility display options."""
        changed = False
        if 'manazil_zodiac' in fields:
            val = str(fields['manazil_zodiac'])
            if (
                val in _MANSION_ZODIAC_VALUES
                and str(getattr(opts, 'manazil_zodiac', 'auto')) != val
            ):
                opts.manazil_zodiac = val
                changed = True
        if 'show_manzil_in_inspector' in fields:
            visible = bool(fields['show_manzil_in_inspector'])
            if bool(getattr(opts, 'show_manzil_in_inspector', True)) != visible:
                opts.show_manzil_in_inspector = visible
                changed = True
        return changed

    def _apply_speculum(self, opts, fields: dict) -> bool:
        """Patch the speculum column-visibility settings (appearance2dlg.check,
        appearance2dlg.py:288-348). Assigns element-wise into the existing
        options.speculums[row][col] bool matrix + speculumdodecat[2] + intime so
        the engine's speculum tables (which read these flags) reflect the change."""
        changed = False
        specs = getattr(opts, 'speculums', None)
        dodecat = getattr(opts, 'speculumdodecat', None)
        placidian = fields.get('placidian')
        if isinstance(placidian, dict) and isinstance(specs, list) and len(specs) > _SPECULUM_PLACIDIAN:
            row = specs[_SPECULUM_PLACIDIAN]
            for c in _SPECULUM_PLACIDIAN_COLS:
                key = str(c['idx'])
                if key in placidian and c['idx'] < len(row):
                    new = bool(placidian[key])
                    if bool(row[c['idx']]) != new:
                        row[c['idx']] = new
                        changed = True
        regio = fields.get('regiomontan')
        if isinstance(regio, dict) and isinstance(specs, list) and len(specs) > _SPECULUM_REGIOMONTAN:
            row = specs[_SPECULUM_REGIOMONTAN]
            for c in _SPECULUM_REGIOMONTAN_COLS:
                key = str(c['idx'])
                if key in regio and c['idx'] < len(row):
                    new = bool(regio[key])
                    if bool(row[c['idx']]) != new:
                        row[c['idx']] = new
                        changed = True
        if isinstance(dodecat, list):
            if 'placidianDodec' in fields and len(dodecat) > _SPECULUM_PLACIDIAN:
                new = bool(fields['placidianDodec'])
                if bool(dodecat[_SPECULUM_PLACIDIAN]) != new:
                    dodecat[_SPECULUM_PLACIDIAN] = new
                    changed = True
            if 'regiomontanDodec' in fields and len(dodecat) > _SPECULUM_REGIOMONTAN:
                new = bool(fields['regiomontanDodec'])
                if bool(dodecat[_SPECULUM_REGIOMONTAN]) != new:
                    dodecat[_SPECULUM_REGIOMONTAN] = new
                    changed = True
        if 'intime' in fields:
            new = bool(fields['intime'])
            if bool(getattr(opts, 'intime', False)) != new:
                opts.intime = new
                changed = True
        if 'speedMode' in fields:
            new = str(fields['speedMode'])
            if (
                new in SPEED_DISPLAY_MODES
                and normalize_speed_display_mode(
                    getattr(opts, 'speculum_speed_mode', SPEED_DISPLAY_DAILY)) != new
            ):
                opts.speculum_speed_mode = new
                changed = True
        return changed

    def _apply_defloc(self, opts, fields: dict) -> bool:
        """Patch the saved default-location def* fields, then persist to
        ``deflocation.opt`` via ``options.saveDefLocation`` (the same writer the
        wx dialog's OK uses — wx-free on the success path). Keep place names
        in full, independently of the display width.
        When Auto DST/TZ is enabled, normalize the saved zone fields against
        the current Here-and-Now clock so summer locations do not stay on a
        winter no-DST anchor."""
        changed = False
        coordinate_fields_changed = False
        for attr in _DEFLOC_STR_FIELDS:
            if attr in fields:
                val = str(fields[attr] or '')
                setattr(opts, attr, val)
                changed = True
        for attr in _DEFLOC_INT_FIELDS:
            if attr in fields:
                try:
                    setattr(opts, attr, int(fields[attr]))
                    changed = True
                    if attr in {
                        'defloclondeg', 'defloclonmin',
                        'defloclatdeg', 'defloclatmin',
                    }:
                        coordinate_fields_changed = True
                except (TypeError, ValueError):
                    pass
        for attr in _DEFLOC_BOOL_FIELDS:
            if attr in fields:
                setattr(opts, attr, bool(fields[attr]))
                changed = True
                if attr in {'defloceast', 'deflocnorth'}:
                    coordinate_fields_changed = True
        exact_updates = {}
        for attr in _DEFLOC_FLOAT_FIELDS:
            if attr not in fields:
                continue
            try:
                exact_updates[attr] = float(fields[attr])
            except (TypeError, ValueError):
                continue
        if exact_updates:
            current_lon, current_lat = default_location_model.coordinates(opts)
            default_location_model.apply_exact_coordinates(
                opts,
                exact_updates.get('defloclon', current_lon),
                exact_updates.get('defloclat', current_lat),
            )
            changed = True
        elif coordinate_fields_changed:
            default_location_model.apply_legacy_coordinates(opts)
        if self._apply_defloc_auto_timezone(opts):
            changed = True
        if changed:
            # Persist like the desktop dialog's OK handler (morin saves
            # deflocation.opt after DefaultLocDlg accepts). Best-effort; a write
            # failure must not break the in-memory patch / re-render.
            try:
                opts.saveDefLocation()
            except Exception:
                pass
        return changed

    def _apply_step_alerts(self, opts, fields: dict) -> bool:
        """Patch StepAlertsDlg.check fields (stepalertsdlg.py:96-113).

        The vectors are fixed to the daemon catalog lengths. Assign into the
        existing option lists where possible so any existing references held by
        ChartSession/chartalerts continue to observe the updated values."""
        changed = False
        if 'stepalerts_enabled' in fields:
            new = bool(fields['stepalerts_enabled'])
            if bool(getattr(opts, 'stepalerts_enabled', True)) != new:
                opts.stepalerts_enabled = new
                changed = True

        for attr, defaults in (
            ('stepalerts_promplanets', _STEP_ALERT_PROMPLANET_DEFAULTS),
            ('stepalerts_sigplanets', _STEP_ALERT_SIGPLANET_DEFAULTS),
            ('stepalerts_sigangles', _STEP_ALERT_SIGANGLE_DEFAULTS),
        ):
            if attr not in fields or not isinstance(fields[attr], (list, tuple)):
                continue
            count = len(defaults)
            incoming = self._fit_bool_vector([bool(v) for v in fields[attr]], defaults)
            existing = getattr(opts, attr, None)
            if isinstance(existing, list):
                if existing[:count] != incoming or len(existing) != count:
                    existing[:] = incoming
                    changed = True
            else:
                setattr(opts, attr, incoming)
                changed = True
        return changed

    # -- THEME -------------------------------------------------------------

    def _write_profile_palette_to_options(self, opts, profile: dict, name: str) -> bool:
        """Write an activated style theme's colours into the saved options.

        A style theme and a built-in preset share one selector, so they must
        leave the app in comparable states. Only the preset branch used to
        write Settings, so a style theme's palette was applied at render time
        while Settings kept whatever the last preset had written.

        The colours are resolved through the profile's own base preset, not
        from the live options. Resolving against the live options made a theme
        relative to whatever was selected before it: choosing Sirius and then
        Noisy2 wrote Sirius's colours back out under Noisy2's name, because a
        theme storing few explicit chart tokens inherits the rest from
        whatever is already there. A theme has to mean the same thing however
        you arrived at it.

        Only the colour layer is written. The CSS and geometry layer has no
        representation in Settings and stays in the profile, which is what
        lets one theme carry both.
        """
        try:
            # Theme selection replaces prior Settings overrides. Resolve from
            # the portable theme before the eventual palette write clears the
            # previous Settings priority marker.
            source = copy.copy(opts)
            source.custom_color_preset = dict(getattr(opts, 'custom_color_preset', None) or {})
            source.custom_color_preset.pop(_SETTINGS_COLOR_OVERRIDES_KEY, None)
            effective = _effective_style_chart_options(source, profile)
        except Exception:
            return False
        if effective is None:
            return False
        values = _capture_palette_state(effective)
        values.pop('follow_os_theme', None)
        if not values:
            return False
        return _apply_palette_values(opts, name, values)

    def apply_theme_preset(self, name: str) -> dict:
        """Apply a complete built-in or saved theme, then redraw charts."""
        profile_id = _style_profile_id_from_theme_name(name)
        if profile_id is None and name not in PALETTE_PRESET_NAMES:
            raise ValueError(f'unknown palette preset: {name!r}')
        with self._lock:
            opts = self.options
            self._wheel_presets()
            store = self._style_profiles()
            before_profile = store.active_profile()
            palette_changed = False
            if profile_id is not None:
                profile = store.profile(profile_id)
                self._validate_style_profile_base(profile)
                store.activate(profile_id)
                palette_changed = self._write_profile_palette_to_options(opts, profile, name)
            elif name in BUILTIN_STYLE_PRESET_NAMES:
                profile = self.migrate_wheel_profile(self._style_lab_theme_profile(name))
                self._validate_style_profile_base(profile)
                store.upsert(profile, activate=True)
                palette_changed = _apply_palette_values(
                    opts, name, _resolve_palette_preset_values(opts, profile.get('basePresetId') or name))
                palette_changed |= self._write_profile_palette_to_options(opts, profile, name)
            else:
                try:
                    profile = store.profile(_style_lab_system_profile_id(name))
                except StyleProfileError:
                    profile = None
                if profile is not None:
                    self._validate_style_profile_base(profile)
                    store.activate(str(profile['id']))
                    # Restore the system palette before its sparse saved edits;
                    # canonical app colors must not inherit the previous theme.
                    palette_changed = _apply_palette_values(
                        opts, name, _resolve_palette_preset_values(opts, name),
                    )
                    palette_changed |= self._write_profile_palette_to_options(
                        opts,
                        profile,
                        name,
                    )
                else:
                    if before_profile is not None:
                        store.activate(None)
                    palette_changed = _apply_palette_values(
                        opts,
                        name,
                        _resolve_palette_preset_values(opts, name),
                    )
                    if name != _SYSTEM_AUTO_NAME and palette_changed:
                        _maybe_update_custom_palette(opts)
            self._autosave_group(opts, 'colors', {}, palette_changed)
            after_profile = store.active_profile()
            wheel_state_changed = self._replace_theme_wheel(after_profile)
            geometry_changed = wheel_state_changed
            visibility_changed = wheel_state_changed
            if wheel_state_changed:
                opts.saveAppearance1()
            changed = (
                palette_changed or visibility_changed or geometry_changed
                or self._active_style_profile_changed(before_profile, after_profile)
            )
            refresh_mode = 'display-overlay'
            refreshed = self._refresh_all(refresh_mode) if changed else []
        result = self.get_options()
        result['appliedPreset'] = name
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = refresh_mode if changed else None
        result['geometryChanged'] = geometry_changed
        result['visibilityChanged'] = visibility_changed
        result['wheelStateChanged'] = wheel_state_changed
        return result

    def reset_color_defaults(self) -> dict:
        """Restore the colorsdlg Restore Default palette and redraw charts."""
        with self._lock:
            opts = self.options
            values = _factory_default_palette_state(opts)
            changed = False
            if bool(getattr(opts, 'follow_os_theme', True)):
                opts.follow_os_theme = False
                changed = True
            for attr in _PALETTE_ATTR_NAMES:
                if attr in values and getattr(opts, attr, None) != values[attr]:
                    setattr(opts, attr, values[attr])
                    changed = True
            if 'clrindividual' in values:
                changed |= _set_color_list_attr(opts, 'clrindividual', values['clrindividual'])
            if 'clraspect' in values:
                changed |= _set_color_list_attr(opts, 'clraspect', values['clraspect'])
            for attr in (
                'useplanetcolors',
                'blendminordignities',
                'showdignityglyphs',
                'showtermglyphs',
                'useplanetcolorsforsubdivisions',
                'showfaceglyphs',
                'usezodiacelementcolors',
                'usezodiacelementfieldcolors',
            ):
                if attr in values:
                    new = bool(values[attr])
                    if bool(getattr(opts, attr, False)) != new:
                        setattr(opts, attr, new)
                        changed = True
            if 'zodiacelementfieldopacity' in values:
                new = _unit_interval(values['zodiacelementfieldopacity'])
                if _unit_interval(getattr(opts, 'zodiacelementfieldopacity', 0.2)) != new:
                    opts.zodiacelementfieldopacity = new
                    changed = True
            self._autosave_group(opts, 'colors', {}, changed)
            refresh_mode = 'display-overlay'
            refreshed = self._refresh_all(refresh_mode) if changed else []
        result = self.get_options()
        result['resetColors'] = True
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = refresh_mode if changed else None
        return result

    def reset_all_defaults(self) -> dict:
        """Restore Default — headless analogue of morin.onReload (morin.py:21034).

        Delete the persisted user option pickles (options.removeOptsFiles),
        clear personal/session-only values through ``options.reload``, then load
        the bundled ``Res/Opts`` files so Restore Default and a fresh install
        share one factory baseline. Finally resync the live glyph map (the
        headless twin of common.common.update, reached through the
        already-imported export_chart_json so the daemon needn't import wx) and
        re-render every open chart with a full recalc. Returns the resulting
        options + refreshedDocumentIds."""
        with self._lock:
            opts = self.options
            try:
                self._style_profiles().activate(None)
            except StyleProfileError:
                # A preserved corrupt optional profile file must not block the
                # canonical options reset or chart recovery path.
                pass
            try:
                if opts.checkOptsFiles():
                    opts.removeOptsFiles()
            except Exception:
                pass
            opts.reload()
            opts.load()
            try:
                from webapp.frontend.scripts import export_chart_json
                export_chart_json.common.common.update(opts)
            except Exception:
                pass
            refresh_mode = 'recalc'
            refreshed = self._refresh_all(refresh_mode)
        result = self.get_options()
        result['resetAll'] = True
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = refresh_mode
        return result

    # -- RADIX SECONDARY-VIEW CYCLE ----------------------------------------

    # Cycle order verbatim from morin._cycle_natal_secondary_ring
    # (morin.py:983-993). Values are the options.Options secondary-view enum ints
    # (options.py:47-68), mirrored wx-free. Advancing `showfixstars` to the next
    # member and re-rendering IS the headless cycle: Chart.recalc()->create()
    # (chart.py:1883-1904) dels+rebuilds fixstars/midpoints/antiscia from the new
    # showfixstars, exactly what _apply_radix_overlay_mode does eagerly
    # (morin.py:754-780) before drawBkg/Refresh.
    _RADIX_SECONDARY_CYCLE = (
        4,  # Options.DODECATEMORIA
        5,  # Options.ARABICPARTS
        1,  # Options.FIXSTARS
        6,  # Options.ASTEROIDS
        7,  # Options.MIDPOINTS
        8,  # Options.HYBRID_HITS
        2,  # Options.ANTIS
        3,  # Options.CANTIS
        0,  # Options.NONE
    )

    def cycle_radix_secondary(self) -> dict:
        """Advance the radix secondary-view overlay one step and re-render —
        headless analogue of morin.onCycleNatalSecondaryRing (morin.py:1001) /
        _cycle_natal_secondary_ring (:978-999). Reads the current global
        ``options.showfixstars``, finds it in the cycle order, sets the next
        member, then refreshes all open charts (the recalc rebuilds the overlay).
        Returns the resulting options + refreshedDocumentIds + the new mode."""
        with self._lock:
            opts = self.options
            current = int(getattr(opts, 'showfixstars', 0) or 0)
            try:
                index = self._RADIX_SECONDARY_CYCLE.index(current)
            except ValueError:
                index = 0
            new_value = self._RADIX_SECONDARY_CYCLE[
                (index + 1) % len(self._RADIX_SECONDARY_CYCLE)
            ]
            opts.showfixstars = new_value
            self._autosave_group(opts, 'display', {'showfixstars': new_value}, True)
            refresh_mode = 'display-overlay'
            refreshed = self._refresh_all(refresh_mode)
        result = self.get_options()
        result['showfixstars'] = new_value
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = refresh_mode
        result['listDataChanged'] = True
        result['retainedListTarget'] = 'outer-ring'
        return result

    def toggle_houses(self, *, compact: bool = False) -> dict:
        """Flip the houses ring (house cusps / division lines) for the wheel
        type on screen: the user's choice, which wins over the theme's in
        every theme. Persists via ``saveAppearance1`` when autosave is on,
        then repaints open charts without rebuilding chart semantics.
        Returns the resulting options + the new value + refreshedDocumentIds."""
        with self._lock:
            opts = self.options
            new_value = not resolve_display_rings(opts)['houses']
            self.set_display_ring('houses', new_value)
            new_value = resolve_display_rings(opts)['houses']
            self._sync_menu_wheel_visibility(opts, {'houses': new_value})
            if getattr(opts, 'autosave', False):
                try:
                    opts.saveAppearance1()
                except Exception:
                    pass
            refresh_mode = 'display-overlay'
            refreshed = self._refresh_all(refresh_mode)
            revision = int(getattr(opts, 'wheel_preset_revision', 0))
        result = {'wheelPresetRevision': revision} if compact else self.get_options()
        result['houses'] = new_value
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = refresh_mode
        return result

    def toggle_aspects(self) -> dict:
        """Flip the Appearance1 "Aspects" draw master without changing prefs."""
        with self._lock:
            opts = self.options
            new_value = not bool(getattr(opts, 'aspects', True))
            opts.aspects = new_value
            self._autosave_group(
                opts,
                'display',
                {'aspects': opts.aspects},
                True,
            )
            refresh_mode = 'display-overlay'
            refreshed = self._refresh_all(refresh_mode)
        result = self.get_options()
        result['aspects'] = new_value
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = refresh_mode
        result['listDataChanged'] = True
        result['retainedListTarget'] = 'aspect-list'
        return result

    def toggle_minor_aspects(self, *, exclusive: bool = False) -> dict:
        """Flip the visible minor-aspect state as one group.

        Minor aspects are the non-Ptolemaic aspect slots in ``options.aspect``:
        semisextile, semisquare, quintile, sesquisquare, biquintile, quincunx,
        and septile. Turning them on also enables the Aspects master and exits
        Traditional mode, because Traditional mode suppresses every minor aspect
        regardless of the vector state. Major aspect slots are left unchanged.
        With an exclusive body selected, toggle its independent click filter
        instead. The global vector and draw master remain unchanged.
        """
        if exclusive:
            with self._lock:
                opts = self.options
                new_value = not (
                    bool(getattr(opts, 'exclusive_aspects_on_click_show_minor', True))
                    and not bool(getattr(opts, 'exclusive_aspects_on_click_traditional', False))
                )
                display = {'exclusive_aspects_on_click_show_minor': new_value}
                if new_value:
                    display['exclusive_aspects_on_click_traditional'] = False
                result = self.set_options({'display': display})
            result['minorAspects'] = new_value
            return result
        with self._lock:
            opts = self.options
            aspects = getattr(opts, 'aspect', None)
            if not isinstance(aspects, list):
                aspects = list(aspects or [])
                opts.aspect = aspects
            visible_now = (
                bool(getattr(opts, 'aspects', True)) and
                not bool(getattr(opts, 'traditionalaspects', False)) and
                all(
                    i < len(aspects) and bool(aspects[i])
                    for i in _MINOR_ASPECT_INDICES
                )
            )
            new_value = not visible_now
            changed = False
            if new_value and not bool(getattr(opts, 'aspects', True)):
                opts.aspects = True
                changed = True
            if new_value and bool(getattr(opts, 'traditionalaspects', False)):
                opts.traditionalaspects = False
                changed = True
            for i in _MINOR_ASPECT_INDICES:
                if i >= len(aspects):
                    continue
                if bool(aspects[i]) != new_value:
                    aspects[i] = new_value
                    changed = True
            self._autosave_group(
                opts,
                'display',
                {'aspects': opts.aspects, 'traditionalaspects': opts.traditionalaspects, 'aspect': aspects},
                changed,
            )
            refresh_mode = 'display-overlay'
            refreshed = self._refresh_all(refresh_mode) if changed else []
        result = self.get_options()
        result['minorAspects'] = new_value
        result['refreshedDocumentIds'] = refreshed
        result['refreshMode'] = refresh_mode if changed else None
        result['listDataChanged'] = changed
        result['retainedListTarget'] = 'aspect-list'
        return result

    # -- RE-RENDER ---------------------------------------------------------

    def _refresh_all(self, mode: str = 'recalc') -> list:
        """Re-render every open chart — headless settings refresh fan-out.

        ``mode='house-system'`` mirrors morin.py:9257 by using
        ``Chart.setHouseSystem`` where possible. ``mode='recalc'`` mirrors the
        ayanamsha/global path at morin.py:9154 with full ``Chart.recalc``. Option
        autosave remains above in ``_autosave_group``; this runtime refresh never
        marks or writes chart documents.
        """
        if self._controller is None:
            return []
        try:
            return list(self._controller.refresh_all_sessions(mode=mode))
        except Exception:
            return []

    def _list_neutral_session_ticks(self, patch: dict):
        """Make a patch's refresh ticks repaint-only when lists follow its event.

        An untargeted list-changing patch updates every retained-list slice
        through its ``options.changed`` event, so per-session ticks asking the
        same lists to refetch would calculate each one twice (the Directions
        list a third time, after previewing PD edits). The ticks still repaint
        every chart, including PD-in-chart, astrolabe and mundane positions.
        Targeted and list-neutral patches keep list-refreshing ticks: lists
        outside the target still learn about them only from those ticks.
        """
        list_neutral = getattr(self._controller, 'list_neutral_option_refresh', None)
        if (
            list_neutral is None
            or not self._patch_affects_list_data(patch)
            or self._patch_retained_list_target(patch) is not None
        ):
            return nullcontext()
        return list_neutral()


options_service = OptionsService()
