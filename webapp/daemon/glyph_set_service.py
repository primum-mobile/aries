# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""App-wide astrology glyph sets (Chart Style > Application > Glyphs).

A glyph set is one font source supplying one kind of Aries Morinus slots:
``planets`` or ``zodiac``. The app symbol font is never a combined font. It is
the CSS stack ``"<planets set>", "<zodiac set>", "AriesMorinus"``, and every
set face is registered with its kind's ``unicode-range``, so any
Morinus-compatible font can supply just its planets or just its signs while
each glyph it lacks falls back to AriesMorinus per character.

The choice is two app options (``glyphplanets``, ``glyphzodiac``) holding
glyph-set ids. Themes never carry it, so it survives theme switches.

Ids: ``morinus`` (built in, no face), ``nasa`` (bundled, planets only),
``hershey`` (bundled, planets and zodiac: Hershey's own astrology symbols) and
``asset:<assetId>`` for every symbol-role font in the Style Lab font store,
offered for each kind it draws (its manifest ``glyphKinds``; an older asset
without that field was imported with complete coverage and offers both). An id that is unknown or whose font was removed
reads as ``morinus``.
"""
from __future__ import annotations

import json
import re
import threading
from pathlib import Path
from typing import Any, Optional

GLYPH_SET_KINDS = ('planets', 'zodiac')
DEFAULT_GLYPH_SET = 'morinus'
GLYPH_SET_OPTION_FOR_KIND = {'planets': 'glyphplanets', 'zodiac': 'glyphzodiac'}
GLYPH_SET_OPTION_FIELDS = frozenset(GLYPH_SET_OPTION_FOR_KIND.values())

# Aries Morinus slots each kind owns (common.py Planets/Uranus/Pluto/Chiron and
# Signs1/Signs2; webapp/frontend/src/lib/chart/glyphs.ts).
GLYPH_SET_SLOTS = {
    'planets': 'ABCDEFGHIJKL6789}',
    'zodiac': 'abcdefghijklmnopqrstuvwx',
}
GLYPH_SET_UNICODE_RANGES = {
    'planets': 'U+36-39, U+41-4C, U+7D',
    'zodiac': 'U+61-78',
}

MORINUS_FAMILY = 'AriesMorinus'
MORINUS_LABEL_KEY = 'styleLab.app.glyphs.default'
SYMBOL_STACK_TAIL = 'ui-sans-serif'
ASSET_PREFIX = 'asset:'

# Bundled sets. ``url`` is the public path of the face; globals.css declares the
# same @font-face with the same family and unicode-range.
_BUNDLED_SETS = (
    {
        'id': 'nasa',
        'kind': 'planets',
        # A proper name, shown untranslated like other font names.
        'label': 'NASA',
        'family': 'AriesGlyphs NASA Planets',
        'url': '/fonts/glyphs/NASAPlanets.ttf',
    },
    # Hershey's astrology symbols in the Hershey Simplex pen
    # (scripts/fonts/build_hershey_glyphs.py); one face per kind.
    {
        'id': 'hershey',
        'kind': 'planets',
        'labelKey': 'styleLab.app.glyphs.hershey',
        'family': 'AriesGlyphs Hershey Planets',
        'url': '/fonts/glyphs/HersheyPlanets.ttf',
    },
    {
        'id': 'hershey',
        'kind': 'zodiac',
        'labelKey': 'styleLab.app.glyphs.hershey',
        'family': 'AriesGlyphs Hershey Zodiac',
        'url': '/fonts/glyphs/HersheyZodiac.ttf',
    },
)

_FONT_STORE_MANIFEST = Path('style-fonts') / 'manifest.json'
_manifest_cache: dict[str, tuple[Optional[tuple[int, int]], list[dict]]] = {}
_manifest_lock = threading.Lock()


def asset_set_family(asset_id: str, kind: str) -> str:
    """CSS family an imported glyph set registers under."""
    return f"AriesGlyphs_{re.sub(r'[^A-Za-z0-9]', '_', asset_id)}_{kind}"


def _symbol_assets(options_directory: str) -> list[dict]:
    """Symbol-role fonts in the Style Lab font store, with the kinds they draw.

    Read-only, from the store's atomically replaced manifest; cached on its
    mtime so the theme payload costs one stat per build.
    """
    if not options_directory:
        return []
    path = Path(options_directory) / _FONT_STORE_MANIFEST
    try:
        stat = path.stat()
        revision: Optional[tuple[int, int]] = (stat.st_mtime_ns, stat.st_size)
    except OSError:
        revision = None
    with _manifest_lock:
        cached = _manifest_cache.get(str(path))
        if cached is not None and cached[0] == revision:
            return cached[1]
    assets: list[dict] = []
    if revision is not None:
        try:
            payload = json.loads(path.read_text(encoding='utf-8'))
            raw_assets = payload.get('assets') if isinstance(payload, dict) else None
        except (OSError, ValueError):
            raw_assets = None
        if isinstance(raw_assets, dict):
            for asset_id, meta in sorted(raw_assets.items()):
                if not (
                    isinstance(asset_id, str)
                    and isinstance(meta, dict)
                    and meta.get('role') == 'symbols'
                ):
                    continue
                raw_kinds = meta.get('glyphKinds')
                if isinstance(raw_kinds, list):
                    kinds = tuple(kind for kind in GLYPH_SET_KINDS if kind in raw_kinds)
                elif meta.get('symbolCoverage') == 'complete':
                    kinds = GLYPH_SET_KINDS
                else:
                    kinds = ()
                if kinds:
                    label = str(meta.get('family') or meta.get('originalName') or asset_id).strip()
                    assets.append({'assetId': asset_id, 'label': label or asset_id, 'kinds': kinds})
    with _manifest_lock:
        _manifest_cache[str(path)] = (revision, assets)
    return assets


def _options_directory(opts) -> str:
    return str(getattr(opts, 'optsdirtxt', '') or '').strip()


def available_glyph_sets(opts) -> list[dict]:
    """Every glyph set the Glyphs pickers offer, grouped by kind."""
    assets = _symbol_assets(_options_directory(opts))
    result: list[dict] = []
    for kind in GLYPH_SET_KINDS:
        unicode_range = GLYPH_SET_UNICODE_RANGES[kind]
        result.append({
            'id': DEFAULT_GLYPH_SET,
            'kind': kind,
            'labelKey': MORINUS_LABEL_KEY,
            'family': None,
            'unicodeRange': unicode_range,
            'source': {'kind': 'builtin'},
        })
        for bundled in _BUNDLED_SETS:
            if bundled['kind'] != kind:
                continue
            label = (
                {'labelKey': bundled['labelKey']} if 'labelKey' in bundled
                else {'label': bundled['label']}
            )
            result.append({
                'id': bundled['id'],
                'kind': kind,
                **label,
                'family': bundled['family'],
                'unicodeRange': unicode_range,
                'source': {'kind': 'bundled', 'url': bundled['url']},
            })
        for asset in assets:
            if kind not in asset['kinds']:
                continue
            result.append({
                'id': f"{ASSET_PREFIX}{asset['assetId']}",
                'kind': kind,
                'label': asset['label'],
                'family': asset_set_family(asset['assetId'], kind),
                'unicodeRange': unicode_range,
                'source': {'kind': 'asset', 'assetId': asset['assetId']},
            })
    return result


def _available_by_kind(available: list[dict]) -> dict[str, dict[str, dict]]:
    by_kind: dict[str, dict[str, dict]] = {kind: {} for kind in GLYPH_SET_KINDS}
    for entry in available:
        by_kind[entry['kind']][entry['id']] = entry
    return by_kind


def selected_glyph_sets(opts, available: Optional[list[dict]] = None) -> dict[str, str]:
    """The stored choice per kind; an unknown or removed set reads as Morinus."""
    by_kind = _available_by_kind(available if available is not None else available_glyph_sets(opts))
    selected = {}
    for kind, attr in GLYPH_SET_OPTION_FOR_KIND.items():
        value = str(getattr(opts, attr, DEFAULT_GLYPH_SET) or DEFAULT_GLYPH_SET)
        selected[kind] = value if value in by_kind[kind] else DEFAULT_GLYPH_SET
    return selected


def coerce_glyph_set(opts, kind: str, value: Any) -> Optional[str]:
    """A writable glyph-set id for ``kind``, or None when it is not offered."""
    if kind not in GLYPH_SET_KINDS or not isinstance(value, str):
        return None
    by_kind = _available_by_kind(available_glyph_sets(opts))
    return value if value in by_kind[kind] else None


def symbol_font_stack(opts, available: Optional[list[dict]] = None) -> str:
    """``--aries-font-symbols``: planets set, zodiac set, then AriesMorinus."""
    available = available if available is not None else available_glyph_sets(opts)
    by_kind = _available_by_kind(available)
    selected = selected_glyph_sets(opts, available)
    families = []
    for kind in GLYPH_SET_KINDS:
        family = by_kind[kind][selected[kind]].get('family')
        if family:
            families.append(family)
    families.append(MORINUS_FAMILY)
    return ', '.join([*(f'"{family}"' for family in families), SYMBOL_STACK_TAIL])


def glyph_sets_state(opts) -> tuple[dict, str]:
    """Theme-state ``glyphSets`` payload and the composed symbol stack."""
    available = available_glyph_sets(opts)
    payload = {
        'selected': selected_glyph_sets(opts, available),
        'available': available,
    }
    return payload, symbol_font_stack(opts, available)


def reset_manifest_cache() -> None:
    with _manifest_lock:
        _manifest_cache.clear()


__all__ = [
    'ASSET_PREFIX', 'DEFAULT_GLYPH_SET', 'GLYPH_SET_KINDS', 'GLYPH_SET_OPTION_FIELDS',
    'GLYPH_SET_OPTION_FOR_KIND', 'GLYPH_SET_SLOTS', 'GLYPH_SET_UNICODE_RANGES',
    'MORINUS_FAMILY', 'asset_set_family', 'available_glyph_sets', 'coerce_glyph_set',
    'glyph_sets_state', 'reset_manifest_cache', 'selected_glyph_sets', 'symbol_font_stack',
]
