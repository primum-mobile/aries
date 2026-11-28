# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Revisioned style-profile drafts for the browser Style Lab.

Drafts deliberately sit beside, rather than inside, ``StyleProfileStore``.
Pointer moves can therefore publish paint-only previews without writing the
options directory. Dirty working copies are journaled after the interaction
settles, on a background timer, so they survive an Aries restart without
placing file I/O on a gesture or response path. Every candidate state is still
normalized by the same profile validator used for imports and persisted
profiles.
"""
from __future__ import annotations

import hashlib
import json
import os
import re
import tempfile
import threading
import time
import unicodedata
import uuid
from copy import deepcopy
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Mapping, Optional

import mtexts

from webapp.daemon.file_transaction import exclusive_file_transaction

from webapp.daemon.style_profile_catalog_generated import (
    STYLE_PROFILE_RELATIONS,
    STYLE_PROFILE_TOKENS,
    TOKEN_SCHEMA_VERSION,
)
from webapp.daemon.style_profile_service import (
    PROFILE_KIND,
    PROFILE_SCHEMA_VERSION,
    StyleProfileError,
    normalize_imported_style_profile,
    validate_style_profile,
    validate_style_token_value,
    appearance_style_profile,
)
from webapp.daemon.app_style_authoring_service import (
    apply_app_authoring_patch,
)
from webapp.daemon.style_authoring_service import (
    apply_authoring_patch,
    build_chart_style_profile_v2,
)


DRAFT_KIND = "aries.style-draft"
DRAFT_SCHEMA_VERSION = 2
MAX_OPEN_DRAFTS = 64
DRAFT_STORE_KIND = "aries.style-draft-store"
DRAFT_STORE_SCHEMA_VERSION = 2
DRAFT_STORE_FILENAME = "style-drafts-v2.json"
_LEGACY_DRAFT_STORE_FILENAME = "style-drafts.json"
DRAFT_PERSIST_DELAY_SECONDS = 0.45

_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]{0,63}$")


_KEEP_VISIBILITY = object()


def _document_wheel(profile: Mapping[str, Any]) -> dict:
    """The theme's complete wheel: all five layouts, factory where unsaved."""
    from webapp.daemon.wheel_preset_service import complete_theme_geometry, factory_theme_geometry
    if profile.get("scope") == "app":
        raise StyleDraftError("an application theme has no wheel")
    saved = profile.get("wheelGeometry")
    return deepcopy(complete_theme_geometry(saved) if saved else factory_theme_geometry())


def _patched_wheel(
    profile: Mapping[str, Any],
    geometry: Mapping[str, Any],
    compositions: Mapping[str, Any],
) -> tuple[Optional[dict], list[str]]:
    """Apply a wheel delta: per layout, geometry key -> value (null clears)
    and whole-composition replacement. Returns the new wheel and the layouts
    that actually changed."""
    if not geometry and not compositions:
        return None, []
    from webapp.daemon.wheel_preset_service import validate_theme_geometry
    from webapp.daemon.wheel_geometry_ownership import is_geometry_key
    if not isinstance(geometry, Mapping) or not isinstance(compositions, Mapping):
        raise StyleDraftError("wheel patch must be an object")
    wheel = _document_wheel(profile)
    designs = wheel["designs"]
    for layout in (*geometry, *compositions):
        if layout not in designs:
            raise StyleDraftError("unknown wheel layout")
    for layout, delta in geometry.items():
        if not isinstance(delta, Mapping):
            raise StyleDraftError("wheel geometry patch must be an object")
        overrides = dict(designs[layout]["overrides"])
        for key, value in delta.items():
            if not isinstance(key, str) or not is_geometry_key(key):
                raise StyleDraftError("wheel patch accepts geometry only")
            if value is None:
                overrides.pop(key, None)
            else:
                overrides[key] = value
        designs[layout] = {**designs[layout], "overrides": overrides}
    for layout, composition in compositions.items():
        designs[layout] = {**designs[layout], "composition": composition}
    # Revalidates every value through the same rules a saved theme obeys.
    try:
        patched = validate_theme_geometry(wheel)
    except StyleDraftError:
        raise
    except ValueError as exc:
        raise StyleDraftError(str(exc)) from exc
    before = _document_wheel(profile)["designs"]
    changed = [layout for layout in patched["designs"]
               if patched["designs"][layout] != before[layout]]
    return (patched if changed else None), changed


def _flagged_design(layout: str, design: Mapping[str, Any], flags: Optional[Mapping[str, Any]]) -> dict:
    """A copied wheel design with ring on/off ``flags`` written into its rings.

    ``flags`` are archetype -> enabled laid over the factory flags (``None``:
    the factory flags), as a copied style's switches always were; a ring
    shows only where its projection allows it.
    """
    from webapp.daemon.wheel_composition import ARCHETYPES
    from webapp.daemon.wheel_preset_service import WheelPresetStore, factory_theme_visibility
    if flags is not None and (not isinstance(flags, Mapping) or any(
            kind not in ARCHETYPES or type(enabled) is not bool or (kind == "hub" and not enabled)
            for kind, enabled in flags.items())):
        raise StyleDraftError("invalid wheel visibility")
    resolved = {**factory_theme_visibility()[layout], **dict(flags or {})}
    return {**design, "composition": WheelPresetStore._visible_composition(
        {"visibility": {layout: resolved}}, layout, design["composition"])}


class StyleDraftError(ValueError):
    """A draft request was malformed or could not be completed."""


class StyleDraftNotFoundError(StyleDraftError):
    """The requested draft (or the current alias) does not exist."""


class StyleDraftConflictError(StyleDraftError):
    """The caller tried to mutate a stale revision."""

    def __init__(self, current: dict) -> None:
        super().__init__(mtexts.txts.get("StyleDraftRevisionStale", "The style draft changed elsewhere."))
        self.current = current


class StyleDraftRejectedError(StyleDraftError):
    """Named edits were refused; nothing in the patch was applied.

    ``rejected`` maps every refused semantic id to its reason, so the editor
    can undo exactly those edits and resend the rest.
    """

    def __init__(self, rejected: Mapping[str, str]) -> None:
        super().__init__(next(iter(rejected.values())))
        self.rejected = dict(rejected)


def _rejected_patch_ids(
    overrides: Mapping[str, Any],
    authoring_overrides: Mapping[str, Any],
    app_authoring_overrides: Mapping[str, Any],
) -> dict[str, str]:
    """Check every edit on its own, so one bad value names itself."""
    rejected: dict[str, str] = {}
    def check_token(key: str, value: Any) -> None:
        if value is not None or key not in STYLE_PROFILE_TOKENS:
            validate_style_token_value(key, value)

    checks = (
        (overrides, check_token),
        (authoring_overrides, lambda key, value: apply_authoring_patch({}, {key: value})),
        (app_authoring_overrides, lambda key, value: apply_app_authoring_patch({}, {key: value})),
    )
    for channel, check in checks:
        for raw_id, value in channel.items():
            try:
                check(str(raw_id), value)
            except ValueError as exc:
                rejected[str(raw_id)] = str(exc)
    return rejected


def _utc_timestamp(timestamp: float) -> str:
    return datetime.fromtimestamp(timestamp, timezone.utc).isoformat(timespec="milliseconds").replace(
        "+00:00", "Z"
    )


def _draft_etag(draft_id: str, revision: int, profile: Mapping[str, Any]) -> str:
    source = json.dumps(
        {
            "draftId": draft_id,
            "revision": revision,
            "profileHash": profile.get("contentHash"),
        },
        sort_keys=True,
        separators=(",", ":"),
    )
    return "style-draft-" + hashlib.sha256(source.encode("utf-8")).hexdigest()[:24]


def _clean_etag(value: str) -> str:
    cleaned = value.strip()
    if cleaned.startswith("W/"):
        cleaned = cleaned[2:].strip()
    if len(cleaned) >= 2 and cleaned[0] == cleaned[-1] == '"':
        cleaned = cleaned[1:-1]
    return cleaned


def _normalized_search_text(value: Any) -> str:
    """Flatten catalog metadata into word-searchable, camel-case-aware text."""
    if isinstance(value, Mapping):
        raw = " ".join(
            f"{_normalized_search_text(key)} {_normalized_search_text(item)}"
            for key, item in value.items()
        )
    elif isinstance(value, (list, tuple, set)):
        raw = " ".join(_normalized_search_text(item) for item in value)
    else:
        raw = str(value or "")
    raw = re.sub(r"([a-z0-9])([A-Z])", r"\1 \2", raw)
    return " ".join(re.sub(r"[^a-z0-9]+", " ", raw.lower()).split())


def _new_profile_id(name: str) -> str:
    ascii_name = unicodedata.normalize("NFKD", name).encode("ascii", "ignore").decode("ascii")
    slug = re.sub(r"[^a-z0-9]+", "-", ascii_name.lower()).strip("-")[:48] or "theme"
    return f"{slug}-{uuid.uuid4().hex[:8]}"


class StyleDraftService:
    """Thread-safe drafts with CAS mutations and an idle-time recovery journal."""

    def __init__(self, directory: str | os.PathLike[str] | None = None) -> None:
        self._lock = threading.RLock()
        self._drafts: dict[str, dict[str, Any]] = {}
        self._current_id: Optional[str] = None
        self._store_path: Optional[Path] = None
        self._persist_timer: Optional[threading.Timer] = None
        self._pending_persist_keys: set[str] = set()
        # Copy-on-write, read without the lock: the options service renders the
        # active theme's wheel from it while holding its own lock, and this
        # service calls into the options service while holding this lock.
        self._wheel_index: dict[str, dict[str, Any]] = {}
        # Same copy-on-write rule: each theme draft's interface typeface, for
        # the options service's Settings font readers.
        self._typeface_index: dict[str, dict[str, Any]] = {}
        if directory is not None:
            self.configure_directory(directory)

    def _reindex_locked(self) -> None:
        index: dict[str, dict[str, Any]] = {}
        typefaces: dict[str, dict[str, Any]] = {}
        for record in sorted(self._drafts.values(), key=lambda item: float(item["updatedAt"])):
            source = record.get("sourceThemeName")
            profile = record["profile"]
            if source and profile.get("scope") in ("app", "combined"):
                value = (profile.get("overrides") or {}).get("app.type.familyUi")
                typefaces[str(source)] = {
                    "draftId": str(record["draftId"]),
                    "uiTypeface": value.strip() if isinstance(value, str) and value.strip() else None,
                }
            if not source or profile.get("scope") == "app":
                continue
            baseline = record.get("baselineProfile") or profile
            index[str(source)] = {
                "draftId": str(record["draftId"]),
                "revision": int(record["revision"]),
                "wheelGeometry": deepcopy(profile.get("wheelGeometry")),
                "baselineWheelGeometry": deepcopy(baseline.get("wheelGeometry")),
                "wheelVisibility": deepcopy(profile.get("wheelVisibility")),
                "baselineWheelVisibility": deepcopy(baseline.get("wheelVisibility")),
            }
        self._wheel_index = index
        self._typeface_index = typefaces

    def ui_typeface_for_source(self, source_theme_name: Optional[str]) -> Optional[dict]:
        """The theme draft's interface typeface (``uiTypeface``, None when it
        sets none), or None without a draft. Lock-free; never blocks."""
        entry = self._typeface_index.get(str(source_theme_name or ""))
        return dict(entry) if entry else None

    def wheel_for_source(self, source_theme_name: Optional[str]) -> Optional[dict]:
        """The theme draft's wheel, or None. Lock-free; never blocks."""
        entry = self._wheel_index.get(str(source_theme_name or ""))
        return deepcopy(entry) if entry else None

    @staticmethod
    def _record_key(record: Mapping[str, Any]) -> str:
        source = str(record.get("sourceThemeName") or "").strip()
        return f"source:{source}" if source else f"draft:{record.get('draftId')}"

    @staticmethod
    def _record_is_dirty(record: Mapping[str, Any]) -> bool:
        profile = record.get("profile") or {}
        baseline = record.get("baselineProfile") or profile
        return profile.get("contentHash") != baseline.get("contentHash")

    @classmethod
    def _needs_recovery(cls, record: Mapping[str, Any]) -> bool:
        # A theme predating geometry snapshots needs its opening wheel baseline
        # across restart even when only the independent wheel draft was edited.
        return cls._record_is_dirty(record) or bool(record.get('capturedWheelBaseline'))

    @staticmethod
    def _stored_record(record: Mapping[str, Any]) -> dict[str, Any]:
        return {
            "draftId": str(record["draftId"]),
            "revision": int(record["revision"]),
            "profile": deepcopy(record["profile"]),
            "baselineProfile": deepcopy(record.get("baselineProfile") or record["profile"]),
            "sourceThemeName": record.get("sourceThemeName"),
            "capturedWheelBaseline": bool(record.get("capturedWheelBaseline")),
            "createdAt": float(record["createdAt"]),
            "updatedAt": float(record["updatedAt"]),
        }

    @staticmethod
    def _validated_stored_record(payload: Any) -> dict[str, Any]:
        if not isinstance(payload, Mapping):
            raise StyleDraftError("stored style draft must be an object")
        draft_id = str(payload.get("draftId") or "")
        if not _ID_RE.fullmatch(draft_id) or draft_id == "current":
            raise StyleDraftError("stored style draft id is invalid")
        profile = validate_style_profile(payload.get("profile"))
        baseline = validate_style_profile(payload.get("baselineProfile") or profile)
        if baseline["id"] != profile["id"]:
            raise StyleDraftError("stored style draft baseline identity does not match")
        revision = int(payload.get("revision") or 0)
        if revision < 1:
            raise StyleDraftError("stored style draft revision is invalid")
        source = payload.get("sourceThemeName")
        if source is not None:
            source = str(source).strip()
            if not source:
                source = None
        now = time.time()
        return {
            "draftId": draft_id,
            "revision": revision,
            "profile": profile,
            "baselineProfile": baseline,
            "sourceThemeName": source,
            "capturedWheelBaseline": bool(payload.get("capturedWheelBaseline")),
            "createdAt": float(payload.get("createdAt") or now),
            "updatedAt": float(payload.get("updatedAt") or now),
        }

    @classmethod
    def _read_store_file(cls, path: Path) -> tuple[dict[str, dict[str, Any]], Optional[str]]:
        if not path.is_file():
            return {}, None
        try:
            payload = json.loads(path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return {}, None
        if not isinstance(payload, Mapping):
            return {}, None
        if (
            payload.get("kind") != DRAFT_STORE_KIND
            or payload.get("storeSchemaVersion") not in (1, DRAFT_STORE_SCHEMA_VERSION)
        ):
            return {}, None
        records: dict[str, dict[str, Any]] = {}
        for raw in payload.get("drafts") or []:
            try:
                record = cls._validated_stored_record(raw)
            except (StyleDraftError, StyleProfileError, TypeError, ValueError):
                continue
            if not cls._needs_recovery(record):
                continue
            key = cls._record_key(record)
            previous = records.get(key)
            if previous is None or float(record["updatedAt"]) > float(previous["updatedAt"]):
                records[key] = record
        current_id = str(payload.get("currentDraftId") or "") or None
        return records, current_id

    @staticmethod
    def recovery_store_path(directory: str | os.PathLike[str]) -> Path:
        """Import once into a journal older binaries cannot overwrite.

        Old journal readers treat unknown versions as empty and subsequently
        rewrite them, so a version bump alone cannot protect recovery drafts.
        Keep the original file untouched and never import it over the new one.
        """
        path = Path(directory) / DRAFT_STORE_FILENAME
        legacy = path.with_name(_LEGACY_DRAFT_STORE_FILENAME)
        if not path.exists() and legacy.is_file():
            with exclusive_file_transaction(path):
                if not path.exists():
                    fd, temporary = tempfile.mkstemp(prefix=f'.{path.name}.', dir=path.parent)
                    try:
                        with os.fdopen(fd, 'wb') as output:
                            output.write(legacy.read_bytes())
                            output.flush()
                            os.fsync(output.fileno())
                        os.replace(temporary, path)
                    finally:
                        if os.path.exists(temporary):
                            os.unlink(temporary)
        return path

    def configure_directory(self, directory: str | os.PathLike[str]) -> None:
        """Attach the durable recovery journal and load it once.

        The daemon calls this lazily after options are available. Tests may
        continue to use a purely in-memory service by omitting ``directory``.
        """
        path = self.recovery_store_path(directory)
        # Unlocked fast path: the options service checks this while holding its
        # own lock, and must never wait on this one.
        if self._store_path == path:
            return
        with self._lock:
            if self._store_path == path:
                return
            self._store_path = path
            stored, current_id = self._read_store_file(path)
            for record in stored.values():
                if len(self._drafts) >= MAX_OPEN_DRAFTS:
                    break
                self._drafts.setdefault(str(record["draftId"]), record)
            self._reindex_locked()
            if current_id in self._drafts:
                self._current_id = current_id
            elif stored:
                newest = max(stored.values(), key=lambda item: float(item["updatedAt"]))
                self._current_id = str(newest["draftId"])

    def migrate_wheel_geometry(self, migrate: Callable[[dict, str], dict]) -> None:
        """Separate recovered legacy drafts after committing their wheel copies.

        Runs only at initialization. The original journal is archived before
        changing either baseline or working appearance, including parked drafts.
        """
        with self._lock:
            records = [record for record in self._drafts.values() if any(
                (record.get(field) or record['profile']).get('scope') != 'app'
                and 'wheelGeometry' not in (record.get(field) or record['profile'])
                for field in ('profile', 'baselineProfile')
            )]
            if not records:
                return
            if self._store_path is not None and self._store_path.is_file():
                archive = self._store_path.with_name('style-drafts.pre-wheel-presets-v1.json')
                try:
                    with archive.open('xb') as output:
                        output.write(self._store_path.read_bytes())
                except FileExistsError:
                    pass
            for record in records:
                candidate = deepcopy(record)
                for field in ('profile', 'baselineProfile'):
                    profile = record.get(field) or record['profile']
                    migrated = migrate(deepcopy(profile), f"draft:{record['draftId']}:{field}")
                    candidate[field] = validate_style_profile(migrated)
                candidate['revision'] += 1
                self._drafts[str(record['draftId'])] = candidate
                self._schedule_persist_locked(candidate)

    def _schedule_persist_locked(self, *records: Mapping[str, Any]) -> None:
        self._reindex_locked()
        if self._store_path is None:
            return
        self._pending_persist_keys.update(self._record_key(record) for record in records)
        if not self._pending_persist_keys:
            return
        if self._persist_timer is not None:
            self._persist_timer.cancel()
        timer = threading.Timer(DRAFT_PERSIST_DELAY_SECONDS, self.flush_persistence)
        timer.daemon = True
        self._persist_timer = timer
        timer.start()

    def flush_persistence(self) -> None:
        """Flush settled dirty drafts; never called inline by a draft mutation."""
        with self._lock:
            path = self._store_path
            keys = set(self._pending_persist_keys)
            if path is None or not keys:
                return
            local_by_key = {
                self._record_key(record): self._stored_record(record)
                for record in self._drafts.values()
                if self._needs_recovery(record)
            }
            current_id = self._current_id
            self._pending_persist_keys.difference_update(keys)
            self._persist_timer = None
        try:
            path.parent.mkdir(parents=True, exist_ok=True)
            with exclusive_file_transaction(path):
                stored, stored_current_id = self._read_store_file(path)
                for key in keys:
                    stored.pop(key, None)
                    local = local_by_key.get(key)
                    if local is not None:
                        stored[key] = local
                stored_ids = {str(record["draftId"]) for record in stored.values()}
                persisted_current_id = (
                    current_id if current_id in stored_ids
                    else stored_current_id if stored_current_id in stored_ids
                    else None
                )
                rendered = json.dumps({
                    "kind": DRAFT_STORE_KIND,
                    "storeSchemaVersion": DRAFT_STORE_SCHEMA_VERSION,
                    "currentDraftId": persisted_current_id,
                    "drafts": sorted(
                        (self._stored_record(record) for record in stored.values()),
                        key=lambda item: float(item["updatedAt"]),
                        reverse=True,
                    )[:MAX_OPEN_DRAFTS],
                }, ensure_ascii=False, sort_keys=True, indent=2) + "\n"
                descriptor, temp_name = tempfile.mkstemp(
                    prefix=f".{path.name}.", suffix=".tmp", dir=str(path.parent)
                )
                try:
                    with os.fdopen(descriptor, "w", encoding="utf-8") as handle:
                        handle.write(rendered)
                        handle.flush()
                        os.fsync(handle.fileno())
                    os.replace(temp_name, path)
                except Exception:
                    try:
                        os.unlink(temp_name)
                    except OSError:
                        pass
                    raise
        except Exception:
            # Recovery persistence is best-effort and must never destabilize
            # the live editor. Retry quietly after the next settled mutation.
            with self._lock:
                self._pending_persist_keys.update(keys)

    def _resolve_id(self, draft_id: str) -> str:
        if draft_id == "current":
            if self._current_id is None:
                raise StyleDraftNotFoundError("no current style draft")
            return self._current_id
        if not _ID_RE.fullmatch(draft_id):
            raise StyleDraftError("draft id must be a lowercase stable id")
        return draft_id

    @staticmethod
    def _profile_from_record(record: Mapping[str, Any]) -> dict:
        return deepcopy(record["profile"])

    @staticmethod
    def _public(record: Mapping[str, Any]) -> dict:
        profile = record["profile"]
        baseline_profile = record.get("baselineProfile") or profile
        chart_style_profile = (
            profile.get("chartStyleProfileV2")
            or build_chart_style_profile_v2(
                profile.get("authoringOverrides") or {}
            )
        )
        draft_id = str(record["draftId"])
        revision = int(record["revision"])
        return {
            "kind": DRAFT_KIND,
            "draftSchemaVersion": DRAFT_SCHEMA_VERSION,
            "tokenSchemaVersion": TOKEN_SCHEMA_VERSION,
            # ``id`` is the convenient browser identity; ``profileId`` is the
            # eventual persisted profile identity.
            "id": draft_id,
            "draftId": draft_id,
            "revision": revision,
            "etag": _draft_etag(draft_id, revision, profile),
            "profileId": profile["id"],
            "name": profile["name"],
            "scope": profile["scope"],
            "basePresetId": profile["basePresetId"],
            "sourceThemeName": record.get("sourceThemeName"),
            "modifiedFromBaseline": (
                profile.get("contentHash") != baseline_profile.get("contentHash")
            ),
            "overrides": deepcopy(profile["overrides"]),
            "authoringOverrides": deepcopy(
                profile.get("authoringOverrides") or {}
            ),
            "appAuthoringOverrides": deepcopy(
                profile.get("appAuthoringOverrides") or {}
            ),
            "chartStyleProfileV2": deepcopy(chart_style_profile),
            **({"wheelCompositions": deepcopy(profile["wheelCompositions"])} if "wheelCompositions" in profile else {}),
            **({"wheelLayout": profile["wheelLayout"]} if "wheelLayout" in profile else {}),
            **({key: deepcopy(profile[key]) for key in ('wheelPresetRefs', 'wheelVisibility') if key in profile}),
            # The theme's complete wheel (factory where unsaved): the editor's
            # document, so it never reads a second store to fill a layout.
            **({"wheelGeometry": _document_wheel(profile)} if profile.get("scope") != "app" else {}),
            "wheelBaseline": {
                **({'geometry': deepcopy(baseline_profile['wheelGeometry'])} if 'wheelGeometry' in baseline_profile else {}),
                **({'visibility': deepcopy(baseline_profile['wheelVisibility'])} if 'wheelVisibility' in baseline_profile else {}),
            },
            "profileContentHash": profile["contentHash"],
            "createdAt": _utc_timestamp(float(record["createdAt"])),
            "updatedAt": _utc_timestamp(float(record["updatedAt"])),
        }

    @staticmethod
    def _summary(record: Mapping[str, Any], *, current: bool) -> dict:
        draft = StyleDraftService._public(record)
        return {
            "id": draft["id"],
            "draftId": draft["draftId"],
            "revision": draft["revision"],
            "etag": draft["etag"],
            "profileId": draft["profileId"],
            "name": draft["name"],
            "scope": draft["scope"],
            "basePresetId": draft["basePresetId"],
            "sourceThemeName": draft["sourceThemeName"],
            "overrideCount": len(draft["overrides"]),
            "authoringOverrideCount": len(draft["authoringOverrides"]),
            "appAuthoringOverrideCount": len(draft["appAuthoringOverrides"]),
            "modifiedFromBaseline": draft["modifiedFromBaseline"],
            "current": current,
            "createdAt": draft["createdAt"],
            "updatedAt": draft["updatedAt"],
        }

    def _record(self, draft_id: str) -> dict[str, Any]:
        resolved = self._resolve_id(draft_id)
        record = self._drafts.get(resolved)
        if record is None:
            raise StyleDraftNotFoundError(f"unknown style draft: {resolved}")
        return record

    def _assert_expected(self, record: Mapping[str, Any], expected: str | int) -> None:
        if isinstance(expected, bool):
            raise StyleDraftError("style draft revision precondition is invalid")
        if isinstance(expected, int):
            matches = expected == int(record["revision"])
        else:
            candidate = _clean_etag(str(expected))
            matches = candidate == "*" or candidate == self._public(record)["etag"]
        if not matches:
            raise StyleDraftConflictError(self._public(record))

    @staticmethod
    def _new_profile(
        *,
        profile_id: Optional[str],
        name: Optional[str],
        scope: str,
        base_preset_id: Optional[str],
    ) -> dict:
        target_id = profile_id or f"chart-style-{uuid.uuid4().hex[:8]}"
        return validate_style_profile({
            "kind": PROFILE_KIND,
            "profileSchemaVersion": PROFILE_SCHEMA_VERSION,
            "tokenSchemaVersion": TOKEN_SCHEMA_VERSION,
            "id": target_id,
            "name": name or mtexts.txts.get("UntitledChartStyle", "Untitled chart style"),
            "scope": scope,
            "basePresetId": base_preset_id,
            "overrides": {},
            "authoringOverrides": {},
            "appAuthoringOverrides": {},
            "chartStyleProfileV2": build_chart_style_profile_v2({}),
        })

    def list_drafts(self) -> dict:
        with self._lock:
            ordered = sorted(self._drafts.values(), key=lambda item: float(item["updatedAt"]), reverse=True)
            return {
                "currentDraftId": self._current_id,
                "drafts": [
                    self._summary(record, current=record["draftId"] == self._current_id)
                    for record in ordered
                ],
            }

    def create_draft(
        self,
        *,
        draft_id: Optional[str] = None,
        profile: Optional[Mapping[str, Any]] = None,
        profile_id: Optional[str] = None,
        name: Optional[str] = None,
        scope: Optional[str] = None,
        base_preset_id: Optional[str] = None,
        source_theme_name: Optional[str] = None,
    ) -> dict:
        with self._lock:
            if source_theme_name is not None:
                source_theme_name = str(source_theme_name).strip()
                if not source_theme_name:
                    raise StyleDraftError("source theme name must not be empty")
                for record in self._drafts.values():
                    if record.get("sourceThemeName") == source_theme_name:
                        self._current_id = str(record["draftId"])
                        if self._record_is_dirty(record):
                            self._schedule_persist_locked(record)
                        return self._public(record)
            if len(self._drafts) >= MAX_OPEN_DRAFTS:
                raise StyleDraftError(f"at most {MAX_OPEN_DRAFTS} style drafts may be open")
            resolved_id = draft_id or f"draft-{uuid.uuid4().hex[:12]}"
            if not _ID_RE.fullmatch(resolved_id) or resolved_id == "current":
                raise StyleDraftError("draft id must be a lowercase stable id other than current")
            if resolved_id in self._drafts:
                raise StyleDraftError(f"style draft already exists: {resolved_id}")
            if profile is not None:
                source = validate_style_profile(profile)
                source_id = str(source["id"])
                generated_id = f"{source_id}-copy-{uuid.uuid4().hex[:8]}"
                if len(generated_id) > 64:
                    generated_id = f"chart-style-{uuid.uuid4().hex[:12]}"
                normalized = validate_style_profile({
                    **source,
                    "id": profile_id or generated_id,
                    "name": name or source["name"],
                    "scope": scope or source["scope"],
                    "basePresetId": (
                        base_preset_id
                        if base_preset_id is not None
                        else source["basePresetId"]
                    ),
                    "chartStyleProfileV2": source.get("chartStyleProfileV2")
                    or build_chart_style_profile_v2({}),
                    "authoringOverrides": source.get("authoringOverrides") or {},
                    "appAuthoringOverrides": (
                        source.get("appAuthoringOverrides") or {}
                    ),
                })
            else:
                normalized = self._new_profile(
                    profile_id=profile_id,
                    name=name,
                    scope=scope or "chart",
                    base_preset_id=base_preset_id,
                )
            now = time.time()
            record = {
                "draftId": resolved_id,
                "revision": 1,
                "profile": normalized,
                "baselineProfile": deepcopy(normalized),
                "sourceThemeName": source_theme_name,
                "createdAt": now,
                "updatedAt": now,
            }
            self._drafts[resolved_id] = record
            self._current_id = resolved_id
            self._reindex_locked()
            return self._public(record)

    def find_draft_for_source(self, source_theme_name: str) -> Optional[dict]:
        """The open or parked draft of a theme, modified or not; None if absent."""
        source = str(source_theme_name or "").strip()
        with self._lock:
            candidates = [record for record in self._drafts.values()
                          if source and record.get("sourceThemeName") == source]
            if not candidates:
                return None
            current = next((record for record in candidates
                            if record["draftId"] == self._current_id), None)
            return self._public(current or max(candidates, key=lambda item: float(item["updatedAt"])))

    def get_draft_for_source(self, source_theme_name: str) -> dict:
        """Return a parked dirty draft without changing the current selection."""
        source = str(source_theme_name or "").strip()
        if not source:
            raise StyleDraftNotFoundError("style draft source theme is required")
        with self._lock:
            candidates = [
                record
                for record in self._drafts.values()
                if record.get("sourceThemeName") == source
                and self._record_is_dirty(record)
            ]
            if not candidates:
                raise StyleDraftNotFoundError(f"no modified style draft for theme: {source}")
            return self._public(max(candidates, key=lambda item: float(item["updatedAt"])))

    def ensure_wheel_baseline(self, draft_id: str, capture: Callable[[], dict]) -> dict:
        """Seed only old themes without a saved wheel; never move an existing baseline."""
        with self._lock:
            record = self._record(draft_id)
            baseline = record.get('baselineProfile') or record['profile']
            if baseline.get('scope') != 'app' and 'wheelGeometry' not in baseline:
                wheel = capture()
                for field in ('profile', 'baselineProfile'):
                    record[field] = validate_style_profile({**record[field], **wheel})
                record['capturedWheelBaseline'] = True
                record['revision'] += 1
                record['updatedAt'] = time.time()
                self._schedule_persist_locked(record)
            return self._public(record)

    def get_draft(self, draft_id: str) -> dict:
        with self._lock:
            return self._public(self._record(draft_id))

    def export_profile(self, draft_id: str, *, source_theme_name: Optional[str] = None) -> dict:
        """Return the exact validated profile behind a draft for serialization."""
        with self._lock:
            record = self._record(draft_id)
            if source_theme_name is not None and record.get('sourceThemeName') != source_theme_name:
                raise StyleDraftConflictError(self._public(record))
            return validate_style_profile(
                self._profile_from_record(record)
            )

    @staticmethod
    def _candidate_profile(
        record: Mapping[str, Any],
        overrides: Mapping[str, Any],
        authoring_overrides: Optional[Mapping[str, Any]] = None,
        app_authoring_overrides: Optional[Mapping[str, Any]] = None,
    ) -> tuple[
        dict,
        list[str],
        list[str],
        list[str],
        list[str],
        list[str],
        list[str],
    ]:
        if not isinstance(overrides, Mapping):
            raise StyleDraftError("draft overrides patch must be an object")
        rejected = _rejected_patch_ids(
            overrides, authoring_overrides or {}, app_authoring_overrides or {})
        if rejected:
            raise StyleDraftRejectedError(rejected)
        current = record["profile"]
        merged = deepcopy(current["overrides"])
        changed: list[str] = []
        removed: list[str] = []
        for raw_id, value in overrides.items():
            semantic_id = str(raw_id)
            if semantic_id not in STYLE_PROFILE_TOKENS:
                raise StyleProfileError(f"unknown or non-editable style token: {semantic_id}")
            if value is None:
                if semantic_id in merged:
                    del merged[semantic_id]
                    removed.append(semantic_id)
            elif merged.get(semantic_id) != value:
                merged[semantic_id] = value
                changed.append(semantic_id)
        current_authoring = current.get("authoringOverrides") or {}
        current_chart_style = (
            current.get("chartStyleProfileV2")
            or build_chart_style_profile_v2(current_authoring)
        )
        merged_authoring, authoring_changed, authoring_removed = apply_authoring_patch(
            current_authoring,
            authoring_overrides or {},
        )
        (
            merged_app_authoring,
            app_authoring_changed,
            app_authoring_removed,
        ) = apply_app_authoring_patch(
            current.get("appAuthoringOverrides") or {},
            app_authoring_overrides or {},
        )
        candidate = validate_style_profile({
            **({"wheelCompositions": current["wheelCompositions"]} if "wheelCompositions" in current else {}),
            **({"wheelLayout": current["wheelLayout"]} if "wheelLayout" in current else {}),
            **({key: deepcopy(current[key]) for key in ('wheelPresetRefs', 'wheelVisibility', 'wheelGeometry') if key in current}),
            "kind": PROFILE_KIND,
            "profileSchemaVersion": PROFILE_SCHEMA_VERSION,
            "tokenSchemaVersion": TOKEN_SCHEMA_VERSION,
            "id": current["id"],
            "name": current["name"],
            "scope": current["scope"],
            "basePresetId": current["basePresetId"],
            "overrides": merged,
            "authoringOverrides": merged_authoring,
            "appAuthoringOverrides": merged_app_authoring,
            "chartStyleProfileV2": build_chart_style_profile_v2(
                merged_authoring,
                base=current_chart_style["base"],
                reference_space=current_chart_style["referenceSpace"],
            ),
        })
        return (
            candidate,
            sorted(changed),
            sorted(removed),
            authoring_changed,
            authoring_removed,
            app_authoring_changed,
            app_authoring_removed,
        )

    def patch_draft(
        self,
        draft_id: str,
        overrides: Mapping[str, Any],
        *,
        authoring_overrides: Optional[Mapping[str, Any]] = None,
        app_authoring_overrides: Optional[Mapping[str, Any]] = None,
        wheel_geometry: Optional[Mapping[str, Any]] = None,
        wheel_compositions: Optional[Mapping[str, Any]] = None,
        expected: str | int,
    ) -> dict:
        with self._lock:
            record = self._record(draft_id)
            self._assert_expected(record, expected)
            wheel, wheel_changed = _patched_wheel(
                record["profile"], wheel_geometry or {}, wheel_compositions or {})
            (
                candidate,
                changed,
                removed,
                authoring_changed,
                authoring_removed,
                app_authoring_changed,
                app_authoring_removed,
            ) = self._candidate_profile(
                record,
                overrides,
                authoring_overrides,
                app_authoring_overrides,
            )
            if wheel_changed:
                candidate = validate_style_profile({**candidate, "wheelGeometry": wheel})
            any_change = bool(
                changed
                or removed
                or authoring_changed
                or authoring_removed
                or app_authoring_changed
                or app_authoring_removed
                or wheel_changed
            )
            if any_change:
                record["profile"] = candidate
                record["revision"] = int(record["revision"]) + 1
                record["updatedAt"] = time.time()
                self._schedule_persist_locked(record)
            draft = self._public(record)
            return {
                **draft,
                "draft": deepcopy(draft),
                "changedTokenIds": changed,
                "removedTokenIds": removed,
                "changedAuthoringIds": authoring_changed,
                "removedAuthoringIds": authoring_removed,
                "changedAppAuthoringIds": app_authoring_changed,
                "removedAppAuthoringIds": app_authoring_removed,
                "changedWheelLayouts": wheel_changed,
                "changed": any_change,
                "refreshMode": "display-overlay" if any_change else None,
            }

    def apply_wheel_design(
        self,
        draft_id: str,
        layout: str,
        design: Mapping[str, Any],
        *,
        visibility: Any = _KEEP_VISIBILITY,
        origin: Any = None,
        expected: str | int,
    ) -> dict:
        """Copy a wheel style into this theme's wheel for one layout.

        Named wheel styles are templates: the theme receives its own copy, so
        later edits to the style never reach the theme and vice versa.
        ``visibility`` sets the copy's ring on/off (``None``: the factory
        flags), written into its rings: a theme's rings own their on/off.
        ``origin`` ({styleId, design}) records which style the wheel now
        comes from, in the same write; ``REMOVE_WHEEL_ORIGIN`` removes the
        record; left out, the record is kept (a Revert returns to the origin
        it has).
        """
        from webapp.daemon.wheel_preset_service import (KEEP_WHEEL_ORIGIN, REMOVE_WHEEL_ORIGIN, validate_theme_geometry,
                                                        wheel_origin, with_wheel_origin)
        if origin is None:
            origin = KEEP_WHEEL_ORIGIN
        with self._lock:
            record = self._record(draft_id)
            self._assert_expected(record, expected)
            wheel = _document_wheel(record["profile"])
            if layout not in wheel["designs"]:
                raise StyleDraftError("unknown wheel layout")
            try:
                copied = validate_theme_geometry({"schemaVersion": 1, "layout": None,
                                                  "designs": {layout: design}})["designs"][layout]
            except ValueError as exc:
                raise StyleDraftError(str(exc)) from exc
            if visibility is not _KEEP_VISIBILITY:
                copied = validate_theme_geometry({"schemaVersion": 1, "layout": None, "designs": {
                    layout: _flagged_design(layout, copied, visibility)}})["designs"][layout]
            changed = wheel["designs"][layout] != copied
            origin = None if origin is REMOVE_WHEEL_ORIGIN else origin
            # A style whose wheel equals the theme's still becomes its origin
            # (a record-only write: nothing drawn changes).
            recorded = origin is not KEEP_WHEEL_ORIGIN and wheel_origin(wheel, layout) != origin
            if changed or recorded:
                wheel["designs"][layout] = copied
                if recorded:
                    wheel = with_wheel_origin(wheel, layout, origin)
                record["profile"] = validate_style_profile({
                    **record["profile"], "wheelGeometry": wheel})
                record["revision"] = int(record["revision"]) + 1
                record["updatedAt"] = time.time()
                self._schedule_persist_locked(record)
            draft = self._public(record)
            return {
                **draft,
                "draft": deepcopy(draft),
                "changedWheelLayouts": [layout] if changed else [],
                "changed": changed or recorded,
                "refreshMode": "display-overlay" if changed else None,
            }

    def reset_wheels_to_baseline(self, saved_wheel: Callable[[Optional[str]], dict]) -> list[str]:
        """One-time move: every theme draft's wheel becomes its baseline's.

        Wheels parked in drafts before the chart drew them were captured at
        arbitrary times; the move discards them so each theme shows exactly
        its saved wheel. A baseline without a wheel is seeded from
        ``saved_wheel(sourceThemeName)``. Appearance edits stay. Returns the
        ids of drafts whose wheel changed; only those get a new revision.
        """
        wheel_fields = ("wheelGeometry", "wheelVisibility")
        changed_ids = []
        with self._lock:
            for record in self._drafts.values():
                if record["profile"].get("scope") == "app":
                    continue
                baseline = record.get("baselineProfile") or record["profile"]
                if "wheelGeometry" not in baseline:
                    seed = saved_wheel(record.get("sourceThemeName"))
                    baseline = validate_style_profile({**baseline, **{
                        field: deepcopy(seed[field]) for field in wheel_fields if field in seed}})
                    record["capturedWheelBaseline"] = True
                wheel = {field: deepcopy(baseline[field]) for field in wheel_fields if field in baseline}
                profile = {key: value for key, value in record["profile"].items() if key not in wheel_fields}
                profile = validate_style_profile({**profile, **wheel})
                previous = record.get("baselineProfile") or record["profile"]
                if (profile["contentHash"] == record["profile"]["contentHash"]
                        and baseline["contentHash"] == previous["contentHash"]):
                    continue
                # updatedAt stays: a move is not an edit and must not reorder drafts.
                record["profile"], record["baselineProfile"] = profile, baseline
                record["revision"] = int(record["revision"]) + 1
                changed_ids.append(str(record["draftId"]))
                self._schedule_persist_locked(record)
            return changed_ids

    def persist_theme_wheels(self) -> list[str]:
        """Wheel document move version 4: write every theme draft as loaded.

        Loading already folded each draft's legacy ``wheelVisibility`` into its
        rings (profile and baseline alike, so no modified star appears); this
        writes that form. Revisions and updatedAt stay: a move is not an edit.
        """
        with self._lock:
            records = [record for record in self._drafts.values() if record["profile"].get("scope") != "app"]
            if records:
                self._schedule_persist_locked(*records)
            return [str(record["draftId"]) for record in records]

    def migrate_theme_wheels(self, migrate: Callable[[dict], dict]) -> list[str]:
        """One-time move step: rewrite every theme draft's wheel with ``migrate``.

        ``migrate`` is a pure profile transform; it is applied to the working
        profile and the baseline alike, so a draft's dirty state (its modified
        star) is what it was. Returns the ids of drafts that changed; only
        those get a new revision. updatedAt stays: a move is not an edit.
        """
        changed_ids = []
        with self._lock:
            for record in self._drafts.values():
                if record["profile"].get("scope") == "app":
                    continue
                touched = False
                for field in ("profile", "baselineProfile"):
                    profile = record.get(field)
                    if not profile:
                        continue
                    migrated = validate_style_profile(migrate(deepcopy(profile)))
                    if migrated["contentHash"] != profile.get("contentHash"):
                        record[field] = migrated
                        touched = True
                if touched:
                    record["revision"] = int(record["revision"]) + 1
                    changed_ids.append(str(record["draftId"]))
                    self._schedule_persist_locked(record)
        return changed_ids

    def validate_draft(
        self,
        draft_id: str,
        overrides: Optional[Mapping[str, Any]] = None,
        *,
        authoring_overrides: Optional[Mapping[str, Any]] = None,
        app_authoring_overrides: Optional[Mapping[str, Any]] = None,
        expected: Optional[str | int] = None,
    ) -> dict:
        with self._lock:
            record = self._record(draft_id)
            if expected is not None:
                self._assert_expected(record, expected)
            (
                candidate,
                changed,
                removed,
                authoring_changed,
                authoring_removed,
                app_authoring_changed,
                app_authoring_removed,
            ) = self._candidate_profile(
                record,
                overrides or {},
                authoring_overrides,
                app_authoring_overrides,
            )
            return {
                "valid": True,
                "revision": int(record["revision"]),
                "etag": self._public(record)["etag"],
                "wouldChange": bool(
                    changed
                    or removed
                    or authoring_changed
                    or authoring_removed
                    or app_authoring_changed
                    or app_authoring_removed
                ),
                "changedTokenIds": changed,
                "removedTokenIds": removed,
                "changedAuthoringIds": authoring_changed,
                "removedAuthoringIds": authoring_removed,
                "changedAppAuthoringIds": app_authoring_changed,
                "removedAppAuthoringIds": app_authoring_removed,
                "profile": candidate,
                "chartStyleProfileV2": deepcopy(candidate["chartStyleProfileV2"]),
                "appAuthoringOverrides": deepcopy(
                    candidate.get("appAuthoringOverrides") or {}
                ),
            }

    def discard_draft(self, draft_id: str, *, expected: str | int) -> dict:
        with self._lock:
            record = self._record(draft_id)
            self._assert_expected(record, expected)
            draft = self._public(record)
            del self._drafts[str(record["draftId"])]
            if self._current_id == record["draftId"]:
                self._current_id = None
            self._schedule_persist_locked(record)
            return {
                "discarded": True,
                "discardedDraftId": record["draftId"],
                "revision": draft["revision"],
                "etag": draft["etag"],
                "profileId": draft["profileId"],
            }

    def revert_draft(self, draft_id: str, *, expected: str | int, restore_wheel: Optional[Callable[[dict], dict]] = None,
                     source_theme_name: Optional[str] = None) -> dict:
        """Restore the immutable saved/source snapshot without persisting."""
        with self._lock:
            record = self._record(draft_id)
            self._assert_expected(record, expected)
            if source_theme_name is not None and record.get('sourceThemeName') != source_theme_name:
                raise StyleDraftConflictError(self._public(record))
            baseline = validate_style_profile(
                deepcopy(record.get("baselineProfile") or record["profile"])
            )
            wheel = restore_wheel(deepcopy(baseline)) if restore_wheel is not None else {}
            changed = baseline["contentHash"] != record["profile"]["contentHash"] or bool(wheel.get('changed'))
            if changed:
                record["profile"] = baseline
                record["revision"] = int(record["revision"]) + 1
                record["updatedAt"] = time.time()
                self._schedule_persist_locked(record)
            draft = self._public(record)
            return {
                **draft,
                "draft": deepcopy(draft),
                "reverted": True,
                **wheel,
                "changed": changed,
                "refreshMode": "display-overlay" if changed else None,
            }

    def restore_draft(
        self,
        draft_id: str,
        profile: Mapping[str, Any],
        *,
        expected: str | int,
        persist: Callable[[dict], Any],
        source_theme_name: Optional[str] = None,
    ) -> dict:
        """Replace and persist a draft with its daemon-owned factory profile."""
        with self._lock:
            record = self._record(draft_id)
            self._assert_expected(record, expected)
            if source_theme_name is not None and record.get('sourceThemeName') != source_theme_name:
                raise StyleDraftConflictError(self._public(record))
            restored = validate_style_profile(profile)
            if restored["id"] != record["profile"]["id"]:
                raise StyleDraftError("factory profile identity does not match the open theme")
            persistence = persist(deepcopy(restored))
            if isinstance(persistence, Mapping) and isinstance(persistence.get('profile'), Mapping):
                restored = validate_style_profile(persistence['profile'])
            changed = restored["contentHash"] != record["profile"]["contentHash"]
            if changed:
                record["profile"] = restored
                record["baselineProfile"] = deepcopy(restored)
                record["revision"] = int(record["revision"]) + 1
                record["updatedAt"] = time.time()
                self._schedule_persist_locked(record)
            draft = self._public(record)
            return {
                **draft,
                "draft": deepcopy(draft),
                "reverted": True,
                "factoryRestored": True,
                "changed": changed,
                "persistence": persistence,
                "refreshMode": "display-overlay" if changed else None,
            }

    def commit_draft(
        self,
        draft_id: str,
        *,
        expected: str | int,
        persist: Callable[[dict], Any],
        discard: bool = False,
        source_theme_name: Optional[str] = None,
    ) -> dict:
        """Persist exactly the revision checked while holding the draft lock.

        The persistence callback is intentionally injected by ``server.py`` so
        this module stays independent of the heavyweight options service.
        A failed store write leaves the draft untouched.
        """
        with self._lock:
            record = self._record(draft_id)
            self._assert_expected(record, expected)
            if source_theme_name is not None and record.get('sourceThemeName') != source_theme_name:
                raise StyleDraftConflictError(self._public(record))
            profile = validate_style_profile(self._profile_from_record(record))
            persistence = persist(deepcopy(profile))
            if not discard:
                if isinstance(persistence, Mapping) and isinstance(persistence.get('profile'), Mapping):
                    profile = validate_style_profile(persistence['profile'])
                    if profile['contentHash'] != record['profile']['contentHash']:
                        record['profile'] = deepcopy(profile)
                        record['revision'] += 1
                record["baselineProfile"] = deepcopy(profile)
                record.pop("capturedWheelBaseline", None)
                self._schedule_persist_locked(record)
            draft = self._public(record)
            if discard:
                del self._drafts[str(record["draftId"])]
                if self._current_id == record["draftId"]:
                    self._current_id = None
                self._schedule_persist_locked(record)
            return {
                **({} if discard else draft),
                "committed": True,
                "discarded": bool(discard),
                "draft": None if discard else draft,
                "draftId": draft["draftId"],
                "revision": draft["revision"],
                "etag": draft["etag"],
                "profile": profile,
                "persistence": persistence,
            }

    def rename_source(self, source_theme_name: str, name: str) -> list[dict]:
        """Carry a theme rename into its drafts so a later commit keeps it."""
        source = str(source_theme_name or "").strip()
        renamed = []
        with self._lock:
            for record in self._drafts.values():
                if not source or record.get("sourceThemeName") != source:
                    continue
                record["profile"] = validate_style_profile({**record["profile"], "name": name})
                if record.get("baselineProfile"):
                    record["baselineProfile"] = validate_style_profile(
                        {**record["baselineProfile"], "name": name})
                record["revision"] += 1
                record["updatedAt"] = time.time()
                self._schedule_persist_locked(record)
                renamed.append(self._public(record))
        return renamed

    def save_draft_as(
        self,
        draft_id: str,
        *,
        name: str,
        expected: str | int,
        overrides: Optional[Mapping[str, Any]] = None,
        authoring_overrides: Optional[Mapping[str, Any]] = None,
        app_authoring_overrides: Optional[Mapping[str, Any]] = None,
        persist: Callable[[dict], Any],
        clear_source: bool = False,
        source_theme_name: Optional[str] = None,
    ) -> dict:
        """Fork and persist the checked revision plus a pending editor patch.

        The source draft remains open and untouched unless an in-app promotion
        explicitly clears it. The fork becomes current so later ordinary saves
        update the new user theme. Persistence happens before publication,
        under the same CAS lock as a normal commit.
        """
        clean_name = str(name or "").strip()
        if not clean_name or len(clean_name) > 80:
            raise StyleDraftError("theme name must contain 1 to 80 characters")
        with self._lock:
            source_record = self._record(draft_id)
            self._assert_expected(source_record, expected)
            if source_theme_name is not None and source_record.get('sourceThemeName') != source_theme_name:
                raise StyleDraftConflictError(self._public(source_record))
            if len(self._drafts) >= MAX_OPEN_DRAFTS:
                raise StyleDraftError(f"at most {MAX_OPEN_DRAFTS} style drafts may be open")
            profile_id = _new_profile_id(clean_name)
            source_profile, _, _, _, _, _, _ = self._candidate_profile(
                source_record,
                overrides or {},
                authoring_overrides,
                app_authoring_overrides,
            )
            profile = validate_style_profile({
                **source_profile,
                "id": profile_id,
                "name": clean_name,
            })
            persistence = persist(deepcopy(profile))
            now = time.time()
            if isinstance(persistence, Mapping) and isinstance(persistence.get('profile'), Mapping):
                profile = validate_style_profile(persistence['profile'])
            new_draft_id = f"draft-{uuid.uuid4().hex[:12]}"
            new_record = {
                "draftId": new_draft_id,
                "revision": 1,
                "profile": profile,
                "baselineProfile": deepcopy(profile),
                "sourceThemeName": f"profile:{profile_id}",
                "createdAt": now,
                "updatedAt": now,
            }
            self._drafts[new_draft_id] = new_record
            self._current_id = new_draft_id
            self._reindex_locked()
            if clear_source:
                del self._drafts[str(source_record["draftId"])]
                self._schedule_persist_locked(source_record)
            draft = self._public(new_record)
            return {
                **draft,
                "savedAs": True,
                "committed": True,
                "draft": draft,
                "profile": profile,
                "themeSelector": new_record["sourceThemeName"],
                "persistence": persistence,
            }

    def import_profile(
        self,
        payload: Mapping[str, Any],
        *,
        persist: Callable[[dict], Any],
    ) -> dict:
        """Validate an exchange file, save it under a fresh id, and edit a clone."""
        with self._lock:
            if len(self._drafts) >= MAX_OPEN_DRAFTS:
                raise StyleDraftError(f"at most {MAX_OPEN_DRAFTS} style drafts may be open")
            source = normalize_imported_style_profile(payload)
            profile_id = _new_profile_id(str(source["name"]))
            profile = validate_style_profile({**source, "id": profile_id})
            persistence = persist(deepcopy(profile))
            now = time.time()
            if isinstance(persistence, Mapping) and isinstance(persistence.get('profile'), Mapping):
                profile = validate_style_profile(persistence['profile'])
            draft_id = f"draft-{uuid.uuid4().hex[:12]}"
            record = {
                "draftId": draft_id,
                "revision": 1,
                "profile": profile,
                "baselineProfile": deepcopy(profile),
                "sourceThemeName": f"profile:{profile_id}",
                "createdAt": now,
                "updatedAt": now,
            }
            self._drafts[draft_id] = record
            self._current_id = draft_id
            self._reindex_locked()
            draft = self._public(record)
            return {
                **draft,
                "draft": draft,
                "imported": True,
                "committed": True,
                "profile": profile,
                "themeSelector": record["sourceThemeName"],
                "persistence": persistence,
            }

    def catalog(
        self,
        *,
        query: Optional[str] = None,
        scope: Optional[str] = None,
        token_type: Optional[str] = None,
    ) -> dict:
        raw_needle = (query or "").strip().lower()
        query_terms = _normalized_search_text(query).split()
        exact_tokens = []
        word_tokens = []
        for semantic_id, raw_spec in sorted(STYLE_PROFILE_TOKENS.items()):
            spec = deepcopy(raw_spec)
            if scope and spec.get("scope") != scope:
                continue
            if token_type and spec.get("type") != token_type:
                continue
            token = {"semanticId": semantic_id, **spec}
            identifier_haystack = " ".join(
                (semantic_id, str(spec.get("cssVar") or ""))
            ).lower()
            if raw_needle and raw_needle in identifier_haystack:
                exact_tokens.append(token)
                continue
            haystack = _normalized_search_text({"semanticId": semantic_id, **spec})
            if query_terms and not all(term in haystack for term in query_terms):
                continue
            word_tokens.append(token)
        tokens = exact_tokens if exact_tokens else word_tokens
        return {
            "tokenSchemaVersion": TOKEN_SCHEMA_VERSION,
            "count": len(tokens),
            "tokens": tokens,
            "relations": deepcopy(STYLE_PROFILE_RELATIONS),
        }

    @staticmethod
    def catalog_token(semantic_id: str) -> dict:
        spec = STYLE_PROFILE_TOKENS.get(semantic_id)
        if spec is None:
            raise StyleDraftNotFoundError(f"unknown style token: {semantic_id}")
        return {
            "tokenSchemaVersion": TOKEN_SCHEMA_VERSION,
            "semanticId": semantic_id,
            **deepcopy(spec),
        }

    def clear(self) -> None:
        """Reset ephemeral state; intended for deterministic daemon tests."""
        with self._lock:
            if self._persist_timer is not None:
                self._persist_timer.cancel()
                self._persist_timer = None
            self._drafts.clear()
            self._current_id = None
            self._pending_persist_keys.clear()
            self._wheel_index = {}
            self._typeface_index = {}


style_draft_service = StyleDraftService()
