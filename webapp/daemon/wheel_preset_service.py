# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Independent wheel designs, immutable factories, and revisioned working copies.

Only initialization and explicit mutations touch disk. Snapshot export consumes
the compact values hydrated onto options, never this store or a theme file.
"""
from __future__ import annotations

from contextlib import contextmanager
from copy import deepcopy
import hashlib
import json
import logging
import os
from pathlib import Path
import tempfile
import threading
from typing import Mapping
import uuid

from webapp.daemon.file_transaction import exclusive_file_transaction
from webapp.daemon.wheel_factory import PROFILES, factory_wheel_composition, factory_wheel_presentation
from webapp.daemon.wheel_composition import ARCHETYPES, validate_compositions
from webapp.daemon.wheel_geometry_ownership import geometry_for_layout, is_geometry_key
from webapp.daemon.style_authoring_service import strip_symbol_font_overrides, validate_authoring_override
from webapp.daemon.style_profile_service import _validate_token_value
from webapp.daemon.style_profile_catalog_generated import STYLE_PROFILE_TOKENS


SCHEMA_VERSION = 1
FILENAME = 'wheel-presets.json'
_NAME_KEYS = {'classic': 'ClassicWheel', 'compact': 'CompactWheel', 'anglo': 'AngloWheel',
              'houses': 'HouseWheel', 'cusps': 'CuspWheel'}
VISIBILITY_FIELDS = {'houses': 'houses', 'terms': 'showterms', 'decans': 'showdecans'}
RINGS_OWN_ON_OFF = 'ringsOwnOnOff'
# Per wheel type, the named style a theme's wheel was copied from: its id and
# a frozen copy of the wheel it brought, so Revert returns there even after
# the style is edited or deleted. Kept next to the designs, never in them.
WHEEL_ORIGINS = 'origins'
# Writing a wheel without naming an origin keeps the one recorded.
KEEP_WHEEL_ORIGIN = object()
REMOVE_WHEEL_ORIGIN = object()
logger = logging.getLogger(__name__)
_APPEARANCE_TOKENS = {spec['cssVar']: (key, spec) for key, spec in STYLE_PROFILE_TOKENS.items()
                      if key.startswith('renderer.wheel.') and not is_geometry_key(key)}


class WheelPresetError(ValueError):
    pass


class WheelPresetConflict(WheelPresetError):
    def __init__(self, current):
        super().__init__('wheel-preset-conflict')
        self.current = current


def _layout(value):
    if value not in PROFILES:
        raise WheelPresetError('unknown wheel layout')
    return value


def _factory(layout):
    return {'id': f'factory.{layout}', 'name': _name(layout), 'layout': layout,
            'factory': True, 'overrides': {}, 'composition': factory_wheel_composition(layout)}


def _traditional():
    import mtexts
    return {'id': 'factory.traditional-morinus',
            'name': str(mtexts.txts['TraditionalMorinusWheel']), 'layout': 'compact',
            'factory': True, 'overrides': {'wheel.presentation': 'traditional-morinus'},
            'composition': factory_wheel_composition('compact')}


def _vintage():
    import mtexts
    definition = factory_wheel_presentation('vintage-magazine')
    composition = factory_wheel_composition(definition['layout'])
    return {'id': 'factory.vintage-magazine', 'name': str(mtexts.txts[definition['nameKey']]),
            'layout': definition['layout'], 'factory': True,
            'overrides': {'wheel.presentation': 'vintage-magazine'},
            'composition': composition,
            'visibility': {ring['archetypeId']: ring['enabled'] for ring in composition['rings']}}


def _theorem():
    """The harmonic-proportion Anglo design: geometry here, its stroke and type
    tiers travel with the presentation (wheel-factory-v2.json) to the renderer."""
    import mtexts
    definition = factory_wheel_presentation('theorem')
    composition = factory_wheel_composition(definition['layout'])
    for ring in composition['rings']:
        if ring['archetypeId'] in definition['visibility']:
            ring['enabled'] = definition['visibility'][ring['archetypeId']]
    return {'id': 'factory.theorem', 'name': str(mtexts.txts[definition['nameKey']]),
            'layout': definition['layout'], 'factory': True,
            'overrides': _overrides({'wheel.presentation': 'theorem', **definition['overrides']}),
            'composition': composition,
            'visibility': {ring['archetypeId']: ring['enabled'] for ring in composition['rings']}}


def _apollo_11():
    """A shipped Anglo design carried like a saved wheel: its geometry, ring
    switches and wheel paint live in wheel-factory-v2.json. It sets no
    wheel.presentation, so the renderer treats it as plain Anglo."""
    import mtexts
    definition = factory_wheel_presentation('apollo-11')
    layout = definition['layout']
    composition = factory_wheel_composition(layout)
    for ring in composition['rings']:
        if ring['archetypeId'] in definition['visibility']:
            ring['enabled'] = definition['visibility'][ring['archetypeId']]
    return {'id': 'factory.apollo-11', 'name': str(mtexts.txts[definition['nameKey']]),
            'layout': layout, 'factory': True,
            'overrides': _overrides(definition['overrides']),
            'composition': composition,
            'appearance': _appearance(layout, definition['appearance']),
            'visibility': {ring['archetypeId']: ring['enabled'] for ring in composition['rings']}}


def _named_factories():
    return (_traditional(), _vintage(), _theorem(), _apollo_11())


def _name(layout):
    import mtexts
    return str(mtexts.txts.get(_NAME_KEYS[layout], layout))


def _overrides(value):
    if not isinstance(value, Mapping):
        raise WheelPresetError('wheel overrides must be an object')
    result = {}
    for key, item in value.items():
        if not isinstance(key, str) or not is_geometry_key(key):
            raise WheelPresetError('wheel preset accepts geometry only')
        if key == 'wheel.presentation':
            if item not in ('traditional-morinus', 'vintage-magazine', 'theorem'):
                raise WheelPresetError('unknown wheel presentation')
            result[key] = item
            continue
        result[key] = (validate_authoring_override(key, item)
                       if key.startswith('authoring.wheel.') else _validate_token_value(key, item))
    return result


def _composition(layout, value):
    return validate_compositions({layout: value})[layout]


def _appearance(layout, value):
    """Wheel-local paint only; never app chrome, chart palette or dimensions.

    Class values are frozen into the wheel's scope by the editor. Legacy wheel
    tokens retain their canonical CSS names so screen and export share one map.
    """
    if not isinstance(value, Mapping):
        raise WheelPresetError('wheel appearance must be an object')
    # Symbol glyph fonts are the app-wide Glyphs option, not wheel paint.
    cleaned, stripped = strip_symbol_font_overrides({'appearance': value})
    if stripped:
        logging.getLogger(__name__).info(
            'wheel %s appearance: dropped symbol font overrides %s', layout, ', '.join(stripped))
        value = cleaned['appearance']
    result = {}
    for key, item in value.items():
        if not isinstance(key, str) or is_geometry_key(key):
            raise WheelPresetError('invalid wheel appearance key')
        if key.startswith(f'authoring.wheel.{layout}.') or (layout == 'cusps' and key.startswith('authoring.wheel.vintage.')):
            result[key] = validate_authoring_override(key, item)
        elif key in _APPEARANCE_TOKENS:
            result[key] = _validate_token_value(_APPEARANCE_TOKENS[key][0], item)
        else:
            raise WheelPresetError('wheel appearance accepts wheel styling only')
    return result


def _appearance_roles(record):
    """Carry only referenced catalog routes, never another theme's colours."""
    roles = {}
    for value in record.get('appearance', {}).values():
        if isinstance(value, str) and value.startswith('{') and value.endswith('}'):
            target = value[1:-1]
            token = STYLE_PROFILE_TOKENS.get(target)
            if token and token.get('type') == 'color':
                roles[target] = token['cssVar']
    return {**record, **({'appearanceRoles': roles} if roles else {})}


def _shape(value):
    """Visibility and the compatibility marker do not define a wheel design."""
    return {'projection': value['projection'], 'rings': [
        {key: item for key, item in ring.items() if key != 'enabled'}
        for ring in value['rings']]}


def validate_theme_geometry(value):
    """Portable frozen geometry, private to a theme; never a collection entry."""
    if not isinstance(value, Mapping) or value.get('schemaVersion') != 1:
        raise WheelPresetError('invalid theme wheel geometry')
    layout = value.get('layout')
    if layout is not None:
        _layout(layout)
    designs = value.get('designs')
    if not isinstance(designs, Mapping) or not designs or any(key not in PROFILES for key in designs):
        raise WheelPresetError('invalid theme wheel designs')
    if layout is not None and layout not in designs:
        raise WheelPresetError('active theme wheel design is missing')
    result = {}
    for key, design in designs.items():
        if not isinstance(design, Mapping):
            raise WheelPresetError('invalid theme wheel design')
        result[key] = {'overrides': _overrides(design.get('overrides', {})),
                       'composition': _composition(key, design.get('composition')),
                       **({'appearance': _appearance(key, design['appearance'])} if 'appearance' in design else {})}
    # ``ringsOwnOnOff``: each ring's ``enabled`` is the theme's ring on/off
    # (no legacy wheelVisibility laid over it); see fold_wheel_visibility.
    origins = _wheel_origins(value.get(WHEEL_ORIGINS))
    return {'schemaVersion': 1, 'layout': layout, 'designs': result,
            **({RINGS_OWN_ON_OFF: True} if value.get(RINGS_OWN_ON_OFF) is True else {}),
            **({WHEEL_ORIGINS: origins} if origins else {})}


def _wheel_origins(value):
    if value is None:
        return {}
    if not isinstance(value, Mapping) or any(key not in PROFILES for key in value):
        raise WheelPresetError('invalid theme wheel origins')
    result = {}
    for layout, origin in value.items():
        if not isinstance(origin, Mapping) or not isinstance(origin.get('styleId'), str) \
                or not 1 <= len(origin['styleId']) <= 128 or not isinstance(origin.get('design'), Mapping):
            raise WheelPresetError('invalid theme wheel origin')
        design = origin['design']
        result[layout] = {'styleId': origin['styleId'], 'design': {
            'overrides': _overrides(design.get('overrides', {})),
            'composition': _composition(layout, design.get('composition')),
            **({'appearance': _appearance(layout, design['appearance'])} if 'appearance' in design else {})}}
    return result


def wheel_origin(geometry, layout):
    """The origin a theme recorded for one wheel type, or None."""
    return deepcopy(((geometry or {}).get(WHEEL_ORIGINS) or {}).get(layout))


def with_wheel_origin(geometry, layout, origin):
    """``geometry`` with ``layout``'s origin set (``None`` removes it)."""
    origins = dict((geometry or {}).get(WHEEL_ORIGINS) or {})
    if origin is None:
        origins.pop(layout, None)
    else:
        origins[layout] = deepcopy(origin)
    result = {key: value for key, value in geometry.items() if key != WHEEL_ORIGINS}
    return {**result, **({WHEEL_ORIGINS: origins} if origins else {})}


def factory_theme_geometry(layout=None):
    """A complete pristine wheel snapshot for a theme without saved geometry."""
    if layout is not None:
        _layout(layout)
    return validate_theme_geometry({'schemaVersion': 1, 'layout': layout, RINGS_OWN_ON_OFF: True, 'designs': {
        key: {'overrides': {}, 'composition': factory_wheel_composition(key)}
        for key in PROFILES
    }})


def with_anglo_terms_on(profile):
    """Wheel document move version 3: the Anglo wheel shows the terms ring.

    Returns a copy of ``profile`` whose recorded Anglo terms switch (its
    ``wheelVisibility.anglo.terms`` and the terms ring of its Anglo geometry)
    is on. Other layouts, other rings and every other field are untouched; a
    profile that records nothing for Anglo terms is returned unchanged.
    """
    result = deepcopy(profile)
    if not isinstance(result, dict) or result.get('scope') == 'app':
        return result
    visibility = result.get('wheelVisibility')
    anglo = visibility.get('anglo') if isinstance(visibility, dict) else None
    if isinstance(anglo, dict) and 'terms' in anglo and anglo['terms'] is not True:
        anglo['terms'] = True
    geometry = result.get('wheelGeometry')
    designs = geometry.get('designs') if isinstance(geometry, dict) else None
    design = designs.get('anglo') if isinstance(designs, dict) else None
    composition = design.get('composition') if isinstance(design, dict) else None
    for ring in (composition or {}).get('rings') or ():
        if isinstance(ring, dict) and ring.get('archetypeId') == 'terms' and ring.get('enabled') is not True:
            ring['enabled'] = True
    return result


def fold_wheel_visibility(geometry, visibility):
    """A theme's wheel with its legacy ``wheelVisibility`` folded into ring ``enabled``.

    One truth for a theme's ring on/off: each ring's ``enabled`` in
    ``designs[layout].composition``. Before, the drawn ring was the saved
    visibility (factory flags for anything it did not record) laid over the
    geometry; folding writes exactly that, so the published wheel is
    unchanged. ``geometry`` may be partial or None (factory). Returns
    ``(geometry, leftover)``: the folded geometry (a layout is added only when
    its folded design differs from the factory one) and the visibility of any
    layout whose folded rings would not validate (kept, never lost; readers
    still lay it over the geometry).
    """
    base = validate_theme_geometry(geometry) if geometry else {
        'schemaVersion': 1, 'layout': None, 'designs': {}}
    factory = factory_theme_geometry()['designs']
    defaults = factory_theme_visibility()
    raw = visibility if isinstance(visibility, Mapping) else {}
    designs, leftover = dict(base['designs']), {}
    for layout in PROFILES:
        design = designs.get(layout) or deepcopy(factory[layout])
        flags = {**defaults[layout], **dict(raw.get(layout) or {})}
        folded = WheelPresetStore._visible_composition({'visibility': {layout: flags}}, layout, design['composition'])
        try:
            folded = _composition(layout, folded)
        except ValueError:
            if layout in raw:
                leftover[layout] = deepcopy(dict(raw[layout]))
            continue
        candidate = {**design, 'composition': folded}
        if layout in designs or candidate != factory[layout]:
            designs[layout] = candidate
    if not designs:
        return None, leftover
    return validate_theme_geometry({**base, 'designs': designs, RINGS_OWN_ON_OFF: True}), leftover


def theme_wheel_geometry(profile):
    """A theme's complete wheel whose ring ``enabled`` is what it draws.

    Folds a legacy (unmarked) wheel on the fly; a layout whose fold could not
    validate keeps its visibility laid over the geometry, as before.
    """
    profile = profile or {}
    raw = profile.get('wheelGeometry')
    leftover = profile.get('wheelVisibility') if isinstance(profile.get('wheelVisibility'), Mapping) else {}
    if raw and not raw.get(RINGS_OWN_ON_OFF):
        raw, leftover = fold_wheel_visibility(raw, leftover)
    geometry = complete_theme_geometry(raw) if raw else factory_theme_geometry()
    defaults = factory_theme_visibility()
    for layout, flags in (leftover or {}).items():
        if layout in geometry['designs'] and isinstance(flags, Mapping):
            design = geometry['designs'][layout]
            geometry['designs'][layout] = {**design, 'composition': WheelPresetStore._visible_composition(
                {'visibility': {layout: {**defaults[layout], **dict(flags)}}}, layout, design['composition'])}
    return geometry


def factory_theme_visibility():
    """Complete factory ring visibility, independent of ambient working state."""
    return {
        layout: {
            ring['archetypeId']: ring['enabled']
            for ring in factory_wheel_composition(layout)['rings']
        }
        for layout in PROFILES
    }


def complete_theme_geometry(value):
    """Fill an older partial theme snapshot from immutable factory designs."""
    incoming = validate_theme_geometry(value)
    factory = factory_theme_geometry(incoming['layout'])
    result = {
        **factory,
        'designs': {**factory['designs'], **incoming['designs']},
        **({WHEEL_ORIGINS: incoming[WHEEL_ORIGINS]} if WHEEL_ORIGINS in incoming else {}),
    }
    if not incoming.get(RINGS_OWN_ON_OFF):
        result.pop(RINGS_OWN_ON_OFF, None)
    return result


class WheelPresetStore:
    def __init__(self, opts_dir=None):
        self.path = Path(opts_dir) / FILENAME if opts_dir else None
        self._lock = threading.RLock()
        self._load_error = None
        try:
            self._state = self._load()
        except WheelPresetError as exc:
            # Optional customization must not prevent charts from opening.
            # Keep the damaged file untouched and make the fallback read-only.
            self._state = self._empty()
            self._record_load_error(exc)

    @property
    def load_error(self):
        return self._load_error

    def _record_load_error(self, exc):
        self._load_error = 'wheel-preset-load-failed'
        logger.warning('wheel-preset-load-failed: %s (%s)', self.path, exc)

    @property
    def revision(self):
        return self._state['revision']

    @staticmethod
    def _legacy_fields():
        """Fields only builds before the theme document read (selection
        labels, parked working copies, visibility). Never read, validated or
        maintained here; a folder's values are kept verbatim as the backup of
        its pre-document wheels (an older build that finds a stale one opens
        the catalog read-only and keeps the file)."""
        return {'selected': {key: f'factory.{key}' for key in PROFILES},
                'workingCopies': {}, 'visibility': {}}

    @staticmethod
    def _empty():
        return {'schemaVersion': SCHEMA_VERSION, 'revision': 0, 'presets': {},
                **WheelPresetStore._legacy_fields(), 'migrationSources': {},
                'currentMigrated': False, 'documentMigrated': False}

    def _load(self):
        try:
            if self.path is None or not self.path.exists():
                return self._empty()
            state = json.loads(self.path.read_text(encoding='utf-8'))
            if (not isinstance(state, Mapping) or state.get('schemaVersion') != SCHEMA_VERSION
                    or type(state.get('revision')) is not int or state['revision'] < 0):
                raise WheelPresetError('unsupported wheel preset store')
            normalized = self._empty()
            normalized.update(state)
            if (any(not isinstance(normalized[key], Mapping) for key in ('presets', 'migrationSources'))
                    or type(normalized['currentMigrated']) is not bool):
                raise WheelPresetError('invalid wheel preset store structure')
            for identity, preset in normalized['presets'].items():
                layout = _layout(preset['layout'])
                if identity.startswith('factory.') or preset.get('factory') or preset['id'] != identity:
                    raise WheelPresetError('factory wheel presets cannot be replaced')
                preset['overrides'] = _overrides(preset['overrides'])
                preset['composition'] = _composition(layout, preset['composition'])
                if 'appearance' in preset:
                    preset['appearance'] = _appearance(layout, preset['appearance'])
                if 'visibility' in preset:
                    self._validate_visibility({layout: preset['visibility']})
                if 'themeVisibility' in preset:
                    self._validate_visibility({layout: preset['themeVisibility']})
            for source in normalized['migrationSources'].values():
                if not isinstance(source, Mapping) or not isinstance(source.get('refs'), Mapping):
                    raise WheelPresetError('invalid wheel preset migration source')
                for layout, identity in source['refs'].items():
                    _layout(layout)
                    # Archived source receipts outlive a user's later deletion
                    # of the migrated named copy.
                    if not isinstance(identity, str):
                        raise WheelPresetError('invalid wheel preset migration reference')
            return normalized
        except (OSError, KeyError, TypeError, ValueError, AttributeError) as exc:
            raise WheelPresetError('invalid wheel preset store; original file preserved') from exc

    @staticmethod
    def _preset(state, identity):
        if identity == 'factory.vintage-magazine':
            return _vintage()
        if identity == 'factory.theorem':
            return _theorem()
        if identity == 'factory.apollo-11':
            return _apollo_11()
        if identity == 'factory.traditional-morinus':
            return _traditional()
        if identity in {f'factory.{key}' for key in PROFILES}:
            return _factory(identity.split('.', 1)[1])
        if identity in state['presets']:
            return state['presets'][identity]
        raise WheelPresetError('unknown wheel preset')

    @staticmethod
    def _visible_composition(state, layout, composition):
        value = deepcopy(composition)
        flags = state['visibility'].get(layout, {})
        for ring in value['rings']:
            if ring['archetypeId'] in flags and ring['archetypeId'] != 'hub':
                ring['enabled'] = flags[ring['archetypeId']] and value['projection'] in ARCHETYPES[ring['archetypeId']]['projections']
        return value

    def public_catalog(self):
        """Compact picker metadata; private theme copies never become styles."""
        with self._lock:
            originals = [{'id': f'factory.{key}', 'name': _name(key), 'layout': key, 'factory': True}
                         for key in PROFILES]
            return originals + [{key: preset[key] for key in ('id', 'name', 'layout', 'factory')}
                for preset in _named_factories()] + [{key: preset[key] for key in ('id', 'name', 'layout', 'factory')}
                for identity, preset in self._state['presets'].items() if identity.startswith('user.')]

    @contextmanager
    def _transaction(self):
        with self._lock:
            if self._load_error:
                raise WheelPresetError(self._load_error)
            if self.path is None:
                yield deepcopy(self._state)
            else:
                with exclusive_file_transaction(self.path):
                    try:
                        self._state = self._load()
                    except WheelPresetError as exc:
                        self._record_load_error(exc)
                        raise WheelPresetError(self._load_error) from exc
                    yield deepcopy(self._state)

    def _commit(self, state):
        if self._load_error:
            raise WheelPresetError(self._load_error)
        if state == self._state:
            return
        state['revision'] = self._state['revision'] + 1
        if self.path is not None:
            self.path.parent.mkdir(parents=True, exist_ok=True)
            fd, temporary = tempfile.mkstemp(prefix='.wheel-presets-', suffix='.json', dir=self.path.parent)
            try:
                with os.fdopen(fd, 'w', encoding='utf-8') as handle:
                    json.dump(state, handle, ensure_ascii=False, sort_keys=True, separators=(',', ':'))
                    handle.flush()
                    os.fsync(handle.fileno())
                os.replace(temporary, self.path)
            except Exception:
                try:
                    os.unlink(temporary)
                except OSError:
                    pass
                raise
        self._state = state

    def document_migration(self):
        """Version of the one-time theme-document move this folder has run.

        The first move only set ``documentMigrated``; it counts as version 1.
        """
        with self._lock:
            version = self._state.get('documentMigration')
            if type(version) is int:
                return version
            return 1 if self._state.get('documentMigrated') is True else 0

    def mark_document_migration(self, version):
        with self._transaction() as state:
            state['documentMigration'] = int(version)
            # Older builds read only the boolean; keep them from rerunning
            # their own (adopting) move.
            state['documentMigrated'] = True
            self._commit(state)

    def bump(self):
        """Advance the published wheel revision; nothing else changes."""
        with self._transaction() as state:
            # Any difference makes _commit write; it then sets the next revision.
            state['revision'] = -1
            self._commit(state)
        return self.revision

    def catalog_presets(self):
        """Every named style as a full record: originals, named factories, user styles."""
        with self._lock:
            return deepcopy([_appearance_roles(preset) for preset in
                             [_factory(key) for key in PROFILES] + list(_named_factories())
                             + [preset for identity, preset in self._state['presets'].items()
                                if identity.startswith('user.')]])

    @staticmethod
    def theme_entry(layout, design):
        """The theme's own wheel for a layout, shown like a style entry."""
        layout = _layout(layout)
        return _appearance_roles({**_factory(layout), 'id': f'working.{layout}', 'factory': False,
                                  **{field: deepcopy(design[field]) for field in ('overrides', 'composition', 'appearance')
                                     if field in design}})

    def save_style(self, layout, design, *, name=None, preset_id=None, appearance=None):
        """Save a theme's wheel as a named style (new, or over a user style).

        Catalog only: no theme, draft or style label changes."""
        layout = _layout(layout)
        with self._transaction() as state:
            if name is not None:
                if not isinstance(name, str) or not 1 <= len(name.strip()) <= 80:
                    raise WheelPresetError('wheel preset name must contain 1 to 80 characters')
                target = f'user.{uuid.uuid4().hex}'
            else:
                if not isinstance(preset_id, str) or not preset_id.startswith('user.'):
                    raise WheelPresetError('save a factory wheel as a named user preset')
                if self._preset(state, preset_id)['layout'] != layout:
                    raise WheelPresetError('preset layout mismatch')
                target = preset_id
            previous = state['presets'].get(target, {})
            paint = appearance if appearance is not None else design.get('appearance')
            state['presets'][target] = {
                'id': target, 'name': name.strip() if name is not None else previous['name'],
                'layout': layout, 'factory': False,
                'overrides': _overrides(design['overrides']),
                'composition': _composition(layout, design['composition']),
                **({'appearance': _appearance(layout, paint)} if paint is not None else {}),
            }
            # A copy for reuse: the label of the style each wheel came from
            # stays (the theme's wheel was not taken from this one).
            self._commit(state)
            return target

    def delete_style(self, layout, preset_id):
        layout = _layout(layout)
        with self._transaction() as state:
            preset = self._preset(state, preset_id)
            if preset['factory']:
                raise WheelPresetError('factory wheel presets cannot be deleted')
            if preset['layout'] != layout:
                raise WheelPresetError('preset layout mismatch')
            if not preset_id.startswith('user.') and not preset_id.startswith('migrated.'):
                raise WheelPresetError('only saved wheel presets can be deleted')
            del state['presets'][preset_id]
            self._commit(state)

    def template_design(self, preset_id, layout):
        """A catalog wheel style as a design a theme copies; never a live link."""
        layout = _layout(layout)
        if not isinstance(preset_id, str) or preset_id.startswith('working.'):
            raise WheelPresetError('unknown wheel preset')
        with self._lock:
            preset = self._preset(self._state, preset_id)
            if preset['layout'] != layout:
                raise WheelPresetError('preset layout mismatch')
            return deepcopy({field: preset[field] for field in ('overrides', 'composition', 'appearance')
                             if field in preset})

    def migrated_theme_geometry(self, source_id, refs, layout=None, *, fallback_source_id=None):
        """Recover migration-time geometry even if its generated entry was deleted."""
        with self._lock:
            receipt = self._state['migrationSources'].get(source_id, {})
            if not receipt and fallback_source_id:
                receipt = self._state['migrationSources'].get(fallback_source_id, {})
            refs = refs or receipt.get('refs', {})
            source = receipt.get('source', {})
            if not source and refs:
                source = next((item.get('source', {}) for item in self._state['migrationSources'].values()
                               if item.get('refs') == refs and item.get('source')), {})
            stored_layout = source.get('layout', layout)
            active = PROFILES[stored_layout] if type(stored_layout) is int and stored_layout in range(5) else None
            if active is None and len(refs) == 1:
                active = next(iter(refs))
            designs = {}
            for key in PROFILES:
                # The receipt is immutable. Later collection edits must not
                # silently rewrite a theme's originally saved appearance.
                if source:
                    designs[key] = {'overrides': geometry_for_layout(source.get('overrides', {}), key),
                                    'composition': source.get('compositions', {}).get(key) or factory_wheel_composition(key)}
                else:
                    identity = refs.get(key, f'factory.{key}')
                    try:
                        preset = self._preset(self._state, identity)
                    except WheelPresetError:
                        # A legacy ref to a style deleted since: the factory baseline.
                        preset = _factory(key)
                    designs[key] = {field: preset[field] for field in ('overrides', 'composition', 'appearance') if field in preset}
            return validate_theme_geometry({'schemaVersion': 1, 'layout': active, 'designs': designs})

    @staticmethod
    def _validate_visibility(value):
        if not isinstance(value, Mapping):
            raise WheelPresetError('wheel visibility must be an object')
        for layout, flags in value.items():
            _layout(layout)
            if not isinstance(flags, Mapping) or any(kind not in ARCHETYPES or type(enabled) is not bool
                                                     or (kind == 'hub' and not enabled) for kind, enabled in flags.items()):
                raise WheelPresetError('invalid wheel visibility')

    def ensure_migrated_profile(self, profile_id, name, compositions, overrides, layout=None):
        """Archive a legacy geometry source once; never overwrite user edits."""
        source_id = str(profile_id)
        with self._transaction() as state:
            if source_id in state['migrationSources']:
                return deepcopy(state['migrationSources'][source_id]['refs'])
            compositions = validate_compositions(compositions or {})
            refs = {}
            for key in PROFILES:
                selected_overrides = _overrides(geometry_for_layout(overrides or {}, key))
                recipe = compositions.get(key) or factory_wheel_composition(key)
                if not selected_overrides and _shape(recipe) == _shape(factory_wheel_composition(key)):
                    continue
                suffix = hashlib.sha256(source_id.encode()).hexdigest()[:16]
                identity = f'migrated.{suffix}.{key}'
                state['presets'][identity] = {'id': identity, 'name': (f'{name} · {_name(key)}' if name else _name(key))[:80],
                                              'layout': key, 'factory': False,
                                              'overrides': selected_overrides, 'composition': recipe}
                refs[key] = identity
            state['migrationSources'][source_id] = {'refs': refs, 'source': {
                'name': name, 'layout': layout, 'compositions': deepcopy(compositions),
                'overrides': deepcopy(overrides or {})}}
            self._commit(state)
            return deepcopy(refs)

    def migrate_current(self, opts, overrides=None, name=None):
        """Archive the pre-catalog global wheel once (a migration receipt)."""
        if self._state['currentMigrated']:
            return
        recipes = deepcopy(getattr(opts, 'wheel_compositions', {}) or {})
        self.ensure_migrated_profile('legacy-current', name, recipes, overrides or {})
        with self._transaction() as state:
            if not state['currentMigrated']:
                state['currentMigrated'] = True
                self._commit(state)

    def hydrate_options(self, opts):
        """Standalone options (no settings folder, no themes): publish the
        factory wheels as bounded snapshot inputs, never a store handle."""
        with self._lock:
            opts.wheel_compositions = {layout: deepcopy(_factory(layout)['composition']) for layout in PROFILES}
            opts.wheel_geometry_presets = {layout: {'id': f'factory.{layout}', 'revision': self._state['revision'],
                                                    'overrides': {}} for layout in PROFILES}
            opts.wheel_style_catalog = self.public_catalog()
            opts.wheel_presets_active = True
            opts.wheel_preset_revision = self._state['revision']
