# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""In-app nesting of chart collections.

Collections stay flat ``.jsonl`` files in the charts root; the tree lives only
in ``<charts root>/collections.json`` as child-file-name -> parent-file-name.
Siblings sort alphabetically in the UI, so no order is stored.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

from webapp.daemon.file_transaction import exclusive_file_transaction
from webapp.daemon.research_library import atomic_text

TREE_FILE_NAME = "collections.json"
SCHEMA = "aries-collections/v1"


def tree_path(root: Path) -> Path:
    return Path(root) / TREE_FILE_NAME


def _existing_names(root: Path) -> set[str]:
    root = Path(root)
    if not root.is_dir():
        return set()
    return {path.name for path in root.glob("*.jsonl") if path.is_file()}


def _read_raw(root: Path) -> dict[str, str]:
    try:
        data = json.loads(tree_path(root).read_text(encoding="utf-8"))
    except (OSError, ValueError):
        return {}
    parents = data.get("parents") if isinstance(data, dict) else None
    if not isinstance(parents, dict):
        return {}
    return {
        str(child): str(parent)
        for child, parent in parents.items()
        if isinstance(child, str) and isinstance(parent, str) and child and parent
    }


def reconcile(parents: dict[str, str], existing: set[str]) -> dict[str, str]:
    """Drop missing files, self-parents and cycle members (they become top level)."""
    clean = {
        child: parent
        for child, parent in parents.items()
        if child in existing and parent in existing and child != parent
    }
    out: dict[str, str] = {}
    for child in clean:
        seen = {child}
        node = clean[child]
        cyclic = False
        while node in clean:
            if node in seen:
                cyclic = True
                break
            seen.add(node)
            node = clean[node]
        if not cyclic and node not in seen:
            out[child] = clean[child]
    return out


def read_parents(root: Path) -> dict[str, str]:
    return reconcile(_read_raw(root), _existing_names(root))


def _write(root: Path, parents: dict[str, str]) -> None:
    payload = {"schema": SCHEMA, "parents": dict(sorted(parents.items()))}
    atomic_text(tree_path(root), json.dumps(payload, ensure_ascii=False, indent=2) + "\n")


def update(root: Path, mutate: Callable[[dict[str, str], set[str]], dict[str, str] | None]) -> dict[str, str]:
    """Locked read-reconcile-mutate-write. ``mutate`` edits the mapping in place
    (or returns a replacement) and may raise ValueError to abort."""
    root = Path(root)
    path = tree_path(root)
    with exclusive_file_transaction(path):
        existing = _existing_names(root)
        parents = reconcile(_read_raw(root), existing)
        result = mutate(parents, existing)
        if result is not None:
            parents = result
        parents = reconcile(parents, _existing_names(root))
        _write(root, parents)
        return parents


def descendants(parents: dict[str, str], name: str) -> set[str]:
    out: set[str] = set()
    frontier = [name]
    while frontier:
        current = frontier.pop()
        for child, parent in parents.items():
            if parent == current and child not in out:
                out.add(child)
                frontier.append(child)
    return out


def has_children(root: Path, name: str) -> bool:
    return name in read_parents(root).values()


def set_parent(root: Path, source: str, parent: str | None) -> dict[str, str]:
    def mutate(parents: dict[str, str], existing: set[str]) -> None:
        if source not in existing:
            raise ValueError("chart collection does not exist")
        if parent is None:
            parents.pop(source, None)
            return
        if parent not in existing:
            raise ValueError("parent collection does not exist")
        if parent == source:
            raise ValueError("a collection cannot contain itself")
        if parent in descendants(parents, source):
            raise ValueError("a collection cannot be placed inside its own sub-collection")
        parents[source] = parent

    return update(root, mutate)


@contextmanager
def tree_lock(root: Path) -> Iterator[None]:
    """Hold the tree lock around a file operation plus its tree rewrite."""
    with exclusive_file_transaction(tree_path(root)):
        yield


def write_renamed(root: Path, raw_before: dict[str, str], old: str, new: str) -> dict[str, str]:
    """Carry the tree over a file rename. Caller holds ``tree_lock`` and has
    already renamed the file; ``raw_before`` was read before the rename."""
    renamed = {
        (new if child == old else child): (new if parent == old else parent)
        for child, parent in raw_before.items()
    }
    parents = reconcile(renamed, _existing_names(root))
    _write(root, parents)
    return parents


def remove_file(root: Path, path: Path) -> dict[str, str]:
    """Unlink a collection file and move its children up to its parent."""
    root = Path(root)
    name = Path(path).name
    with tree_lock(root):
        raw = _read_raw(root)
        Path(path).unlink(missing_ok=True)
        grand = raw.get(name)
        out: dict[str, str] = {}
        for child, parent in raw.items():
            if child == name:
                continue
            if parent == name:
                if grand and grand != child:
                    out[child] = grand
                continue
            out[child] = parent
        parents = reconcile(out, _existing_names(root))
        _write(root, parents)
        return parents


def raw_parents(root: Path) -> dict[str, str]:
    return _read_raw(root)


def merge_import(root: Path, imported: dict[str, str]) -> dict[str, str]:
    """Apply imported parents only to existing files without an assignment."""

    def mutate(parents: dict[str, str], existing: set[str]) -> None:
        for child, parent in imported.items():
            if child in parents or child not in existing or parent not in existing:
                continue
            if child == parent or child in _chain(parents, parent):
                continue
            parents[child] = parent

    return update(root, mutate)


def _chain(parents: dict[str, str], name: str) -> set[str]:
    out = {name}
    while name in parents and parents[name] not in out:
        name = parents[name]
        out.add(name)
    return out


def parse_tree_text(text: str) -> dict[str, str]:
    try:
        data = json.loads(text)
    except ValueError:
        return {}
    parents = data.get("parents") if isinstance(data, dict) else None
    if not isinstance(parents, dict):
        return {}
    return {
        str(c): str(p)
        for c, p in parents.items()
        if isinstance(c, str) and isinstance(p, str) and "/" not in c and "/" not in p
    }


def parent_path_for(path: Path, parents: dict[str, str]) -> str | None:
    parent = parents.get(Path(path).name)
    return str(Path(path).parent / parent) if parent else None
