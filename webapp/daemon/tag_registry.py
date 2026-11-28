# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""The app-wide tag registry shared by library charts, events and research.

Assignments stay portable in the tagged records themselves: a collection chart
record or a saved event stores ``tags: [{id, name}]``. The registry gives those
IDs their current name, recency and deletion, so rename/delete apply
everywhere without scanning collections. Deleted IDs remain tombstones so old
embedded names cannot resurrect a tag. Reads use the in-memory catalog; only
explicit edits touch disk.

``Opts/tags.json`` supersedes the events-only ``Opts/event-tags.json``. The
first start imports that file with the same IDs, so event records that already
reference them need no rewrite; the old file is left in place.
"""
from __future__ import annotations

import json
import os
import tempfile
import threading
import time
import unicodedata
import uuid
from pathlib import Path

import app_paths
from webapp.daemon.file_transaction import exclusive_file_transaction

FILE_NAME = 'tags.json'
LEGACY_FILE_NAME = 'event-tags.json'


def clean_name(value):
    name = ' '.join(unicodedata.normalize('NFC', str(value or '')).split())
    if not name or len(name) > 64:
        raise ValueError('Tag names must contain 1–64 characters')
    return name


class TagRegistry:
    def __init__(self, path=None, legacy_path=None):
        self.path = Path(path) if path else Path(app_paths.user_opts_dir()) / FILE_NAME
        self.legacy_path = Path(legacy_path) if legacy_path else self.path.with_name(LEGACY_FILE_NAME)
        self.catalog_version = 0
        self._migrate()
        self.tags = self._read()

    def _migrate(self):
        if self.path.exists() or not self.legacy_path.exists():
            return
        with exclusive_file_transaction(self.path):
            if self.path.exists():
                return
            data = json.loads(self.legacy_path.read_text(encoding='utf-8'))
            if data.get('v') != 1 or not isinstance(data.get('tags'), dict):
                raise ValueError('Invalid event tag catalog')
            self.catalog_version = int(data.get('catalogVersion', 0))
            self._write(data['tags'])

    def _read(self):
        if not self.path.exists():
            return {}
        data = json.loads(self.path.read_text(encoding='utf-8'))
        if data.get('v') != 2 or not isinstance(data.get('tags'), dict):
            raise ValueError('Invalid tag registry')
        self.catalog_version = int(data.get('catalogVersion', 0))
        return data['tags']

    def resolve(self, refs):
        """Current, alphabetical ``[{id, name}]`` for embedded refs; deleted tags drop out."""
        found = {}
        for ref in refs or []:
            if not isinstance(ref, dict) or not ref.get('id') or not ref.get('name'):
                continue
            tag = self.tags.get(ref['id'], ref)
            if not tag.get('deleted'):
                found[tag['id']] = {'id': tag['id'], 'name': tag['name']}
        return sorted(found.values(), key=lambda tag: (tag['name'].casefold(), tag['id']))

    def catalog(self, refs=()):
        return [{**tag, 'lastUsed': self.tags.get(tag['id'], {}).get('lastUsed', 0)}
                for tag in self.resolve([*refs, *self.tags.values()])]

    def _write(self, tags):
        self.catalog_version = max(self.catalog_version + 1, time.time_ns() // 1000)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        descriptor, temporary = tempfile.mkstemp(prefix='.tags-', dir=self.path.parent)
        try:
            with os.fdopen(descriptor, 'w', encoding='utf-8') as handle:
                json.dump({'v': 2, 'tags': tags, 'catalogVersion': self.catalog_version}, handle, ensure_ascii=False)
                handle.flush()
                os.fsync(handle.fileno())
            os.replace(temporary, self.path)
        finally:
            if os.path.exists(temporary):
                os.unlink(temporary)
        self.tags = tags

    def touch(self, tag_ids, *, refs=()):
        """Record explicit assignments, never reads or filter toggles."""
        if not tag_ids:
            return
        with exclusive_file_transaction(self.path):
            tags = self._read()
            for ref in refs:
                tags.setdefault(ref['id'], dict(ref))
            stamp = time.time_ns() // 1000
            for tag_id in tag_ids:
                if tag_id in tags and not tags[tag_id].get('deleted'):
                    tags[tag_id] = {**tags[tag_id], 'lastUsed': stamp}
            self._write(tags)

    def change(self, *, name=None, tag_id=None, remove=False, refs=()):
        """Create (or reuse by name), rename or delete one tag."""
        with exclusive_file_transaction(self.path):
            tags = self._read()
            for ref in refs:
                tags.setdefault(ref['id'], dict(ref))
            if tag_id:
                if tag_id not in tags or tags[tag_id].get('deleted'):
                    raise ValueError('Unknown tag')
                if remove:
                    tags[tag_id] = {**tags[tag_id], 'deleted': True}
                else:
                    label = clean_name(name)
                    if any(t['id'] != tag_id and not t.get('deleted') and t['name'].casefold() == label.casefold()
                           for t in tags.values()):
                        raise ValueError('A tag already has that name')
                    tags[tag_id] = {**tags[tag_id], 'name': label}
            else:
                label = clean_name(name)
                existing = next((t for t in tags.values() if not t.get('deleted')
                                 and t['name'].casefold() == label.casefold()), None)
                tag_id = existing['id'] if existing else str(uuid.uuid4())
                if existing is None:
                    tags[tag_id] = {'id': tag_id, 'name': label}
            self._write(tags)
            return dict(tags[tag_id])

    def edit(self, current_refs, *, add=(), remove=(), name=None, refs=()):
        """Apply one add/remove/create edit to a record's refs.

        Returns ``(tags, added_ids)``; *refs* seeds embedded tags the catalog
        has not seen (a collection copied from another machine).
        """
        available = {tag['id']: tag for tag in self.catalog([*refs, *(current_refs or [])])}
        add_ids = list(dict.fromkeys(add or []))
        remove_ids = set(remove or [])
        if any(tag_id not in available for tag_id in [*add_ids, *remove_ids]):
            raise ValueError('Unknown tag')
        ids = [tag['id'] for tag in self.resolve(current_refs)]
        ids = [tag_id for tag_id in ids if tag_id not in remove_ids]
        added = [tag_id for tag_id in add_ids if tag_id not in ids]
        ids.extend(added)
        return self.resolve([available[tag_id] for tag_id in ids]), added


_shared = None
_shared_lock = threading.Lock()


def shared():
    """The daemon's one registry; services read it at call time so tests can swap it."""
    global _shared
    with _shared_lock:
        if _shared is None:
            _shared = TagRegistry()
        return _shared


def use(registry):
    """Install *registry* as the shared instance (tests, alternate opts dirs)."""
    global _shared
    with _shared_lock:
        _shared = registry
    return registry
