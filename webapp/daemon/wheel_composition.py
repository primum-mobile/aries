# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Canonical semantic wheel recipes and validated persistent composition.

Loaded once at startup. Render exports only copy this bounded in-memory state;
no profile or disk reads belong to a chart frame.
"""
from copy import deepcopy
import json
from pathlib import Path
import re
from webapp.daemon.wheel_factory import PROFILES, factory_wheel_composition

ARCHETYPES = json.loads((Path(__file__).parents[1] / 'frontend' / 'src' / 'lib' / 'chart' / 'wheel-ring-archetypes.json').read_text(encoding='utf-8'))
_ID = re.compile(r'^[a-zA-Z][a-zA-Z0-9_-]{0,63}$')


def builtin_composition(profile, *, terms=False, decans=False, houses=True):
    composition = factory_wheel_composition(profile)
    cusp = profile in ('houses', 'cusps')
    enabled = {'terms': terms and not cusp, 'decans': decans and not cusp, 'houses': houses}
    for ring in composition['rings']:
        if ring['archetypeId'] in enabled:
            ring['enabled'] = enabled[ring['archetypeId']]
    return composition


# The comparison chart's points (outer planets) show chart data whenever a
# chart has a second chart. They are not a style choice: every wheel carries
# them, switched on, outside the primary rings. Outer houses stay a visual
# choice like the radix houses.
COMPARISON_POINTS = 'outerBodies'


def _with_comparison_points(rings, ids):
    """``rings`` with the comparison points ring present and enabled.

    An enabled ring keeps its place. A ring that was off or missing goes
    just inside the other comparison rings, outside every primary ring, as
    the factory wheels place it. Older styles saved with it off or removed
    therefore draw it again.
    """
    current = next((ring for ring in rings if ring['archetypeId'] == COMPARISON_POINTS), None)
    if current is not None and current['enabled']:
        return rings
    if current is None:
        identity, suffix = COMPARISON_POINTS, 2
        while identity in ids:
            identity, suffix = f'{COMPARISON_POINTS}-{suffix}', suffix + 1
        ids.add(identity)
        current = {'instanceId': identity, 'archetypeId': COMPARISON_POINTS, 'chartRole': 'outer'}
    others = [ring for ring in rings if ring['archetypeId'] != COMPARISON_POINTS]
    index = next((i for i, ring in enumerate(others) if ring['chartRole'] == 'primary'), len(others))
    return others[:index] + [{**current, 'enabled': True}] + others[index:]


def validate_composition(value):
    if not isinstance(value, dict) or value.get('schemaVersion') != 1:
        raise ValueError('invalid wheel composition schema')
    projection = value.get('projection')
    if projection not in ('zodiac', 'houses'):
        raise ValueError('invalid wheel projection')
    rings = value.get('rings')
    if not isinstance(rings, list) or not 1 <= len(rings) <= len(ARCHETYPES):
        raise ValueError('invalid wheel ring count')
    ids, kinds, normalized = set(), set(), []
    for ring in rings:
        if not isinstance(ring, dict):
            raise ValueError('invalid wheel ring')
        identity, kind = ring.get('instanceId'), ring.get('archetypeId')
        if not isinstance(identity, str) or not _ID.fullmatch(identity) or identity in ids:
            raise ValueError('invalid or duplicate wheel ring identity')
        if kind not in ARCHETYPES or kind in kinds:
            raise ValueError('invalid or repeated wheel archetype')
        spec = ARCHETYPES[kind]
        enabled = ring.get('enabled')
        if type(enabled) is not bool or (enabled and projection not in spec['projections']):
            raise ValueError('wheel ring incompatible with projection')
        if ring.get('chartRole', spec['chartRole']) != spec['chartRole']:
            raise ValueError('wheel ring has invalid chart role')
        ids.add(identity)
        kinds.add(kind)
        normalized.append({'instanceId': identity, 'archetypeId': kind,
                           'enabled': enabled, 'chartRole': spec['chartRole']})
    normalized = _with_comparison_points(normalized, ids)
    if normalized[-1]['archetypeId'] != 'hub' or not normalized[-1]['enabled']:
        raise ValueError('aspect core must remain enabled and innermost')
    positions = {ring['archetypeId']: i for i, ring in enumerate(normalized) if ring['enabled']}
    body = positions.get('bodies')
    if body is not None:
        for key, index in positions.items():
            constraint = ARCHETYPES[key]['containment']
            if constraint in ('outside-points', 'comparison-outside-primary') and index > body:
                raise ValueError('wheel ring must remain outside chart points')
            if constraint == 'inside-points' and index < body:
                raise ValueError('wheel ring must remain inside chart points')
    outer = [index for key, index in positions.items() if ARCHETYPES[key]['chartRole'] == 'outer']
    primary = [index for key, index in positions.items() if ARCHETYPES[key]['chartRole'] == 'primary']
    if outer and primary and max(outer) > min(primary):
        raise ValueError('comparison rings must remain outside primary rings')
    return {'schemaVersion': 1, 'customized': bool(value.get('customized', True)), 'projection': projection, 'rings': normalized}


def validate_compositions(value):
    if not isinstance(value, dict) or any(key not in PROFILES for key in value):
        raise ValueError('invalid wheel recipes')
    result = {key: validate_composition(composition) for key, composition in value.items()}
    for profile, composition in result.items():
        if composition['projection'] != ('houses' if profile == 'houses' else 'zodiac'):
            raise ValueError('wheel projection incompatible with layout')
        for ring in composition['rings']:
            if ring['enabled'] and profile not in ARCHETYPES[ring['archetypeId']]['layouts']:
                raise ValueError('wheel archetype incompatible with layout')
    return result


# Houses, terms and decans: the three rings whose on/off is a chart display
# choice (menus, shortcuts). Three tiers decide what the chart draws for the
# wheel type on screen: the user's own choice for that wheel type (sparse,
# daemon-owned ``opts.wheel_ring_choices``), else the active theme's base
# value (its ring ``enabled``), else the shipped factory wheel. The legacy
# ``houses``/``showterms``/``showdecans`` options are no longer read.
DISPLAY_RINGS = ('houses', 'terms', 'decans')
# Request field names the menus, shortcuts and Settings still send.
DISPLAY_RING_FIELDS = {'houses': 'houses', 'showterms': 'terms', 'showdecans': 'decans'}


def active_layout(opts):
    """The wheel type on screen."""
    try:
        theme = int(getattr(opts, 'theme', 0))
    except (TypeError, ValueError):
        theme = 0
    return PROFILES[max(0, min(len(PROFILES) - 1, theme))]


def normalize_ring_choices(value):
    """Sparse ``{layout: {ring: bool}}``; anything else is dropped."""
    result = {}
    if not isinstance(value, dict):
        return result
    for layout, flags in value.items():
        if layout not in PROFILES or not isinstance(flags, dict):
            continue
        kept = {kind: flag for kind, flag in flags.items() if kind in DISPLAY_RINGS and type(flag) is bool}
        if kept:
            result[layout] = kept
    return result


def ring_choices(opts):
    return normalize_ring_choices(getattr(opts, 'wheel_ring_choices', None))


def base_composition(opts, layout):
    """The theme's wheel for ``layout`` as published (factory when none)."""
    stored = (getattr(opts, 'wheel_compositions', None) or {}).get(layout)
    return stored if stored is not None else factory_wheel_composition(layout)


def ring_drawable(composition, layout, kind):
    """Whether ``layout``'s wheel can draw ``kind`` at all."""
    spec = ARCHETYPES[kind]
    return (composition['projection'] in spec['projections'] and layout in spec['layouts']
            and any(ring['archetypeId'] == kind for ring in composition['rings']))


def resolve_display_rings(opts, layout=None, composition=None):
    """What the chart draws for houses, terms and decans on ``layout``.

    Pure: the user's choice, else the theme's base value, ANDed with what the
    wheel type can draw. Biwheels, exports, menus and tables all read this.
    """
    layout = layout or active_layout(opts)
    composition = composition if composition is not None else base_composition(opts, layout)
    choices = ring_choices(opts).get(layout, {})
    base = {ring['archetypeId']: bool(ring['enabled']) for ring in composition['rings']}
    return {kind: bool(choices.get(kind, base.get(kind, False))) and ring_drawable(composition, layout, kind)
            for kind in DISPLAY_RINGS}


def display_ring_availability(opts, layout=None):
    layout = layout or active_layout(opts)
    composition = base_composition(opts, layout)
    return {kind: ring_drawable(composition, layout, kind) for kind in DISPLAY_RINGS}


def with_ring_choice(choices, layout, kind, value):
    """``choices`` with one choice set (bool) or cleared (None); a new dict."""
    result = {key: dict(flags) for key, flags in normalize_ring_choices(choices).items()}
    flags = result.setdefault(layout, {})
    if value is None:
        flags.pop(kind, None)
    else:
        flags[kind] = bool(value)
    if not flags:
        result.pop(layout, None)
    return result


def effective_composition(opts, profile=None):
    """The wheel the chart draws: the theme's rings with the three display
    rings resolved through :func:`resolve_display_rings`."""
    profile = profile or active_layout(opts)
    composition = deepcopy(base_composition(opts, profile))
    resolved = resolve_display_rings(opts, profile, composition)
    for ring in composition['rings']:
        if ring['archetypeId'] in resolved:
            ring['enabled'] = resolved[ring['archetypeId']]
    return composition


def all_compositions(opts):
    return {profile: effective_composition(opts, profile) for profile in PROFILES}
