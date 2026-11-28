# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

from __future__ import annotations

import datetime
import os
import re
import tempfile
import threading
from pathlib import Path
from typing import Any

import astrology
import asteroids
import arabicparts
import chartcollectionsearchbackend
import chartcollectionsearchquery
import chartfile
import common
import mtexts
import note_storage
import platform_compat
import searchcatalog
import app_paths
from webapp.daemon import collection_tree
from webapp.daemon import tag_registry
from webapp.daemon.chart_picker_workbench import ChartPickerWorkbenchStore
from webapp.daemon.chart_service import chart_snapshot_service
from webapp.daemon.display_palette import effective_display_options, sign_color_role
from webapp.frontend.scripts import export_chart_json


class ChartPickerService:
    """File-backed chart picker rows and mutations.

    Mirrors macfiledialog.HoroscopeChoiceDialog: rows are JSONL records from the
    Hors directory, addressed by collection path + record index. The React/Tauri
    picker is only the window skin; parsing, rename, and delete stay here.
    """

    columns = [
        "Name",
        "Birth Date",
        "Time",
        "Type",
        "Location",
        "Gender",
        "Collection",
        "Modified",
        "Last Opened",
    ]

    def __init__(self) -> None:
        self._lock = threading.RLock()
        self.workbench = ChartPickerWorkbenchStore(lambda: Path(
            getattr(chart_snapshot_service.options, "optsdirtxt", None) or app_paths.user_opts_dir()
        ) / "chart_picker_workbench.json")

    def rows(self) -> dict[str, Any]:
        rows, _infos = self._rows_and_infos()
        return {
            "directory": str(self._hors_dir()),
            "columns": self.columns,
            "defaultSort": {"column": "lastOpened", "ascending": False},
            "rows": rows,
            **self._tag_metadata(rows),
        }

    @staticmethod
    def _tag_metadata(rows: list[dict[str, Any]]) -> dict[str, Any]:
        registry = tag_registry.shared()
        counts: dict[str, int] = {}
        refs = []
        for row in rows:
            for tag in row.get("tags") or ():
                counts[tag["id"]] = counts.get(tag["id"], 0) + 1
                refs.append(tag)
        return {"tagCatalog": registry.catalog(refs), "catalogVersion": registry.catalog_version,
                "tagCounts": counts}

    def set_tags(
        self,
        charts: list[dict[str, Any]],
        *,
        add: list[str] | None = None,
        remove: list[str] | None = None,
        name: str | None = None,
    ) -> dict[str, Any]:
        """Add/remove (or create and add) registry tags on library charts.

        Charts are addressed by stable chart ID, one atomic write per changed
        collection. Tagging is not a chart edit: ``modified_at`` is unchanged.
        """
        registry = tag_registry.shared()
        wanted: dict[Path, set[str]] = {}
        for item in charts or []:
            chart_id = str((item or {}).get("chartId") or "")
            if chart_id:
                wanted.setdefault(self._safe_collection_path(str(item.get("source") or "")), set()).add(chart_id)
        if not wanted:
            raise ValueError("no library charts selected")
        with self._lock:
            loaded = {path: chartfile.read_jsonl(str(path)) for path in wanted}
            present = {(path, str(record.get("id") or "")) for path, records in loaded.items() for record in records}
            if any((path, chart_id) not in present for path, ids in wanted.items() for chart_id in ids):
                raise ValueError("The chart is no longer in the library")
            seed = [ref for records in loaded.values() for record in records
                    for ref in record.get("tags") or () if isinstance(ref, dict) and ref.get("id") and ref.get("name")]
            add_ids = list(dict.fromkeys(str(tag_id) for tag_id in add or ()))
            remove_ids = [str(tag_id) for tag_id in remove or ()]
            if name is not None:
                tag = registry.change(name=name, refs=seed)
                if tag["id"] not in add_ids:
                    add_ids.append(tag["id"])
                remove_ids = [tag_id for tag_id in remove_ids if tag_id != tag["id"]]
            changed: dict[str, list[dict[str, str]]] = {}
            added: set[str] = set()
            for path, records in loaded.items():
                dirty = False
                for record in records:
                    chart_id = str(record.get("id") or "")
                    if chart_id not in wanted[path]:
                        continue
                    tags, new_ids = registry.edit(record.get("tags"), add=add_ids, remove=remove_ids, refs=seed)
                    added.update(new_ids)
                    if tags != (record.get("tags") or []):
                        if tags:
                            record["tags"] = tags
                        else:
                            record.pop("tags", None)
                        dirty = True
                    changed[chart_id] = tags
                if dirty:
                    self._write_collection_atomic(path, records)
            registry.touch(sorted(added), refs=registry.catalog(seed))
        return {"tags": changed, "tagCatalog": registry.catalog(seed), "catalogVersion": registry.catalog_version}

    def search_catalog(self, objects: list[searchcatalog.SearchObject] | None = None) -> dict[str, Any]:
        # Option labels resolve through mtexts at serve time, so the catalog
        # follows the active daemon language; values stay language-neutral.
        any_label = mtexts.txts.get("FilterAny", "Any")
        return {
            "objects": self._search_object_choices(objects),
            "signs": self._choices(
                (("", any_label),)
                + tuple(
                    (str(idx), label)
                    for idx, label in chartcollectionsearchbackend.SIGN_CHOICES
                )
            ),
            "houses": self._choices(
                (("", any_label),) + tuple((str(idx), str(idx)) for idx in range(1, 13))
            ),
            "motions": self._choices(
                (
                    ("", any_label),
                    (
                        chartcollectionsearchquery.ChartCollectionSearchQuery.MOTION_DIRECT,
                        mtexts.txts.get("ChartSearchMotionDirect", "Direct"),
                    ),
                    (
                        chartcollectionsearchquery.ChartCollectionSearchQuery.MOTION_RETROGRADE,
                        mtexts.txts.get("ChartSearchMotionRetrograde", "Retrograde"),
                    ),
                    (
                        chartcollectionsearchquery.ChartCollectionSearchQuery.MOTION_STATION_DIRECT,
                        mtexts.txts.get("ChartSearchMotionStationDirect", "Station direct"),
                    ),
                    (
                        chartcollectionsearchquery.ChartCollectionSearchQuery.MOTION_STATION_RETROGRADE,
                        mtexts.txts.get("ChartSearchMotionStationRetrograde", "Station retrograde"),
                    ),
                )
            ),
            "aspects": self._choices(
                ((str(-1), any_label),)
                + tuple(
                    (str(idx), label)
                    for idx, label in chartcollectionsearchbackend.ASPECT_CHOICES
                )
            ),
            "defaultStationWindowDays": chartcollectionsearchquery.ChartCollectionSearchQuery.DEFAULT_STATION_WINDOW_DAYS,
        }

    def search(self, payload: dict[str, Any]) -> dict[str, Any]:
        _rows, chart_infos = self._rows_and_infos()
        query = self.build_search_query(payload)
        if not query.is_active():
            raise ValueError("set at least one placement or aspect")
        canonical_options = chart_snapshot_service.options
        results, summary = chartcollectionsearchbackend.search_chart_infos(
            chart_infos,
            canonical_options,
            query,
            limit=1000,
            catalog_factory=self._semantic_catalog,
        )
        display_options = effective_display_options(canonical_options)
        return {
            "summary": {
                "scanned": summary.scanned,
                "matched": summary.matched,
                "errors": summary.errors,
                "truncated": summary.truncated,
            },
            "columns": ["Name", "Date", "Time", "Type", "Collection", "Place", "Matches"],
            "rows": [
                {
                    "key": f"{result.path}:{result.record_index}:{result.name}",
                    "source": result.path,
                    "recordIndex": result.record_index,
                    "name": result.name,
                    "date": result.date,
                    "time": result.time,
                    "type": result.type,
                    "chartType": _chart_type_id(result.type),
                    "collection": result.collection,
                    "place": result.place,
                    "matches": result.matches_text(),
                    "matchRuns": _match_runs(result.matches, display_options),
                    "matchSortValue": _first_match_longitude_sort(result.matches),
                }
                for result in results
            ],
        }

    def _rows_and_infos(self) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
        rows: list[dict[str, Any]] = []
        infos: list[dict[str, Any]] = []
        recent = self._recent_opened_map()
        registry = tag_registry.shared()
        for path in self._collection_paths():
            collection_name = path.stem
            try:
                records = chartfile.read_jsonl(str(path))
            except Exception:
                continue
            for record_index, record in enumerate(records):
                chart_id = record.get("id", "")
                row = {
                    "key": f"{path}:{record_index}:{chart_id or record.get('name', '')}",
                    "source": str(path),
                    "recordIndex": record_index,
                    "chartId": chart_id,
                    "name": record.get("name", f"Chart {record_index + 1}"),
                    "date": record.get("date", ""),
                    "time": record.get("time", ""),
                    # ``type``/``gender`` are English fallbacks; the picker
                    # localizes the stable ``chartType``/``male`` at render.
                    "type": str(record.get("type", "radix") or "radix").capitalize(),
                    "chartType": _chart_type_id(record.get("type")),
                    "place": record.get("place", ""),
                    "gender": self._gender_label(record),
                    "male": record.get("male") if isinstance(record.get("male"), bool) else None,
                    "collection": collection_name,
                    "modified": self._format_modified(record.get("modified_at", "")),
                    "lastOpened": self._last_opened_for_chart(
                        recent, str(path), chart_id=chart_id, record=record
                    ),
                    "recentRank": self._recent_rank_for_chart(
                        recent, str(path), chart_id=chart_id, record=record
                    ),
                }
                tags = registry.resolve(record.get("tags"))
                if tags:
                    row["tags"] = tags
                rows.append(row)
                infos.append({
                    "name": row["name"],
                    "date": row["date"],
                    "time": row["time"],
                    "type": row["type"],
                    "place": row["place"],
                    "collection": row["collection"],
                    "path": (str(path), record_index),
                    "record": record,
                })
        return rows, infos

    def rename(self, *, source: str, record_index: int, name: str) -> dict[str, Any]:
        new_name = name.strip()
        if not new_name:
            raise ValueError("name is required")
        path = self._safe_collection_path(source)
        records = chartfile.read_jsonl(str(path))
        if not 0 <= record_index < len(records):
            raise ValueError("record index out of range")
        records[record_index]["name"] = new_name
        records[record_index]["modified_at"] = self._timestamp()
        chartfile.write_jsonl(records, str(path))
        return {"ok": True, "rows": self.rows()["rows"]}

    def delete(self, selections: list[dict[str, Any]]) -> dict[str, Any]:
        grouped: dict[Path, set[int]] = {}
        for selection in selections:
            source = str(selection.get("source", ""))
            try:
                record_index = int(selection.get("recordIndex"))
            except (TypeError, ValueError):
                continue
            path = self._safe_collection_path(source)
            grouped.setdefault(path, set()).add(record_index)
        if not grouped:
            raise ValueError("no deletable chart records selected")

        deleted = 0
        collections_changed = False
        hors_dir = self._hors_dir().resolve()
        for path, indices in grouped.items():
            records = chartfile.read_jsonl(str(path))
            for record_index in sorted(indices, reverse=True):
                if 0 <= record_index < len(records):
                    del records[record_index]
                    deleted += 1
            if records:
                chartfile.write_jsonl(records, str(path))
            elif path.parent == hors_dir and collection_tree.has_children(hors_dir, path.name):
                # A collection holding sub-collections stays as an empty file.
                chartfile.write_jsonl(records, str(path))
                collections_changed = True
            else:
                if path.parent == hors_dir:
                    collection_tree.remove_file(hors_dir, path)
                else:
                    path.unlink(missing_ok=True)
                collections_changed = True
        return {
            "ok": True,
            "deleted": deleted,
            "rows": self.rows()["rows"],
            "_collectionsChanged": collections_changed,
        }

    def move(self, selections: list[dict[str, Any]], destination: str) -> dict[str, Any]:
        """Move selected records between collections without changing identity.

        The destination is atomically replaced before any source collection is
        changed. A write failure can therefore leave a duplicate, but can never
        lose the only copy of a selected chart.
        """

        with self._lock:
            destination_path = self._safe_collection_path(destination)
            records_by_path: dict[Path, list[dict[str, Any]]] = {}
            selected: list[tuple[Path, int, dict[str, Any]]] = []
            seen: set[tuple[Path, int]] = set()

            for selection in selections:
                source = str(selection.get("source", "") or "")
                try:
                    record_index = int(selection.get("recordIndex"))
                except (TypeError, ValueError) as exc:
                    raise ValueError("invalid chart record selection") from exc
                source_path = self._safe_collection_path(source)
                selection_key = (source_path, record_index)
                if selection_key in seen:
                    continue
                seen.add(selection_key)
                source_records = records_by_path.get(source_path)
                if source_records is None:
                    source_records = chartfile.read_jsonl(str(source_path))
                    records_by_path[source_path] = source_records
                if not 0 <= record_index < len(source_records):
                    raise ValueError("record index out of range")
                if source_path != destination_path:
                    selected.append((source_path, record_index, source_records[record_index]))

            if not seen:
                raise ValueError("no movable chart records selected")
            if not selected:
                return {"ok": True, "moved": 0, "rows": self.rows()["rows"], "_moves": []}

            destination_records = list(
                records_by_path.get(destination_path)
                or chartfile.read_jsonl(str(destination_path))
            )
            destination_id_indices = {
                str(record.get("id", "") or ""): index
                for index, record in enumerate(destination_records)
                if str(record.get("id", "") or "")
            }
            source_indices: dict[Path, set[int]] = {}
            moves: list[dict[str, Any]] = []
            for source_path, record_index, record in selected:
                source_indices.setdefault(source_path, set()).add(record_index)
                record_id = str(record.get("id", "") or "")
                existing_index = destination_id_indices.get(record_id) if record_id else None
                if existing_index is None:
                    destination_records.append(record)
                    if record_id:
                        destination_id_indices[record_id] = len(destination_records) - 1
                else:
                    destination_records[existing_index] = record
                moves.append(
                    {
                        "source": str(source_path),
                        "destination": str(destination_path),
                        "chartId": record_id,
                        "name": str(record.get("name", "") or ""),
                        "date": str(record.get("date", "") or ""),
                        "time": str(record.get("time", "") or ""),
                        "place": str(record.get("place", "") or ""),
                    }
                )

            self._write_collection_atomic(destination_path, destination_records)
            for source_path, indices in source_indices.items():
                remaining = [
                    record
                    for index, record in enumerate(records_by_path[source_path])
                    if index not in indices
                ]
                self._write_collection_atomic(source_path, remaining)
                for move in moves:
                    if move["source"] == str(source_path):
                        move["sourceRemainingCount"] = len(remaining)

            return {
                "ok": True,
                "moved": len(moves),
                "rows": self.rows()["rows"],
                "_moves": moves,
            }

    def move_to_new_collection(
        self,
        selections: list[dict[str, Any]],
        name: str,
    ) -> dict[str, Any]:
        """Create a collection and move the selected records into it."""

        with self._lock:
            destination_path = self._new_collection_path(name)
            self._write_collection_atomic(destination_path, [])
            try:
                result = self.move(selections, str(destination_path))
            except Exception:
                try:
                    if destination_path.exists() and not chartfile.read_jsonl(
                        str(destination_path)
                    ):
                        destination_path.unlink()
                except Exception:
                    pass
                raise
            result["collection"] = self._collection_payload(destination_path)
            return result

    def create_collection(self, name: str, parent: str | None = None) -> dict[str, Any]:
        """Create an empty named collection, optionally under ``parent``."""

        with self._lock:
            parent_path = self._safe_tree_collection_path(parent) if parent else None
            path = self._new_collection_path(name)
            self._write_collection_atomic(path, [])
            if parent_path is not None:
                collection_tree.set_parent(path.parent, path.name, parent_path.name)
            return {
                "ok": True,
                "collection": self._collection_payload(path),
                "rows": self.rows()["rows"],
            }

    def rename_collection(self, *, source: str, name: str) -> dict[str, Any]:
        """Rename a non-default collection while preserving every chart id."""

        with self._lock:
            source_path = self._safe_collection_path(source)
            default_path = Path(export_chart_json.DEFAULT_SOURCE).expanduser().resolve()
            renaming_default = source_path == default_path

            destination_path = self._new_collection_path(name, current=source_path)
            if destination_path == source_path:
                return {
                    "ok": True,
                    "source": str(source_path),
                    "destination": str(source_path),
                    "collection": self._collection_payload(source_path),
                    "rows": self.rows()["rows"],
                    "_moves": [],
                }

            records = chartfile.read_jsonl(str(source_path))
            tree_root = destination_path.parent
            with collection_tree.tree_lock(tree_root):
                raw = collection_tree.raw_parents(tree_root)
                os.replace(source_path, destination_path)
                if renaming_default:
                    # Aries always keeps a canonical save target. Renaming the
                    # default extracts its charts into the requested collection
                    # and leaves a valid empty default slot instead of allowing the
                    # factory seed to be recreated implicitly on the next listing.
                    self._write_collection_atomic(source_path, [])
                # The renamed file keeps the tree place (parent and children).
                collection_tree.write_renamed(tree_root, raw, source_path.name, destination_path.name)
            self._rewrite_workbench_paths(str(source_path), str(destination_path))
            moves = [
                {
                    "source": str(source_path),
                    "destination": str(destination_path),
                    "chartId": str(record.get("id", "") or ""),
                    "name": str(record.get("name", "") or ""),
                    "date": str(record.get("date", "") or ""),
                    "time": str(record.get("time", "") or ""),
                    "place": str(record.get("place", "") or ""),
                    "sourceRemainingCount": 0,
                }
                for record in records
            ]
            return {
                "ok": True,
                "source": str(source_path),
                "destination": str(destination_path),
                "collection": self._collection_payload(destination_path),
                "rows": self.rows()["rows"],
                "_moves": moves,
            }

    def nest_collection(self, *, source: str, parent: str | None) -> dict[str, Any]:
        """Place ``source`` under ``parent`` (None = top level); files never move."""

        with self._lock:
            source_path = self._safe_tree_collection_path(source)
            parent_path = self._safe_tree_collection_path(parent) if parent else None
            collection_tree.set_parent(
                source_path.parent,
                source_path.name,
                parent_path.name if parent_path is not None else None,
            )
            return {"ok": True}

    def _safe_tree_collection_path(self, source: str | None) -> Path:
        path = self._safe_collection_path(str(source or ""))
        if path.parent != self._hors_dir().resolve():
            raise ValueError("chart collection is outside the charts folder")
        return path

    def _rewrite_workbench_paths(self, old: str, new: str) -> None:
        state = self.workbench.get()
        patch: dict[str, Any] = {}
        for key in ("collectionPaths", "expandedCollectionPaths"):
            values = state.get(key)
            if not isinstance(values, list):
                continue
            rewritten: list[str] = []
            for value in values:
                value = new if self._same_path(value, old) else value
                if value not in rewritten:
                    rewritten.append(value)
            if rewritten != values:
                patch[key] = rewritten
        if patch:
            self.workbench.update(patch)

    @staticmethod
    def _same_path(a: Any, b: str) -> bool:
        try:
            return Path(str(a)).expanduser().resolve() == Path(b).expanduser().resolve()
        except Exception:
            return str(a) == b

    def _new_collection_path(self, name: str, *, current: Path | None = None) -> Path:
        clean_name = str(name or "").strip()
        if clean_name.lower().endswith(".jsonl"):
            clean_name = clean_name[:-6].rstrip()
        if not clean_name:
            raise ValueError("collection name is required")
        if clean_name in {".", ".."} or clean_name.startswith("."):
            raise ValueError("collection name is invalid")
        if re.search(r"[/\\:\x00-\x1f]", clean_name):
            raise ValueError("collection name contains unsupported characters")
        if platform_compat.IS_WINDOWS and platform_compat.windows_filename_problem(clean_name):
            raise ValueError("collection name contains unsupported characters")

        hors_dir = self._hors_dir().resolve()
        candidate = hors_dir / f"{clean_name}.jsonl"
        current_path = current.resolve() if current is not None else None
        for existing in hors_dir.glob("*.jsonl") if hors_dir.exists() else ():
            if existing.name.casefold() != candidate.name.casefold():
                continue
            if current_path is not None and existing.resolve() == current_path:
                break
            raise ValueError("a chart collection with that name already exists")
        if candidate.exists() and (
            current_path is None or candidate.resolve() != current_path
        ):
            raise ValueError("a chart collection with that name already exists")
        return candidate

    @staticmethod
    def _collection_payload(path: Path) -> dict[str, Any]:
        try:
            count = len(chartfile.read_jsonl_summaries(str(path)))
        except Exception:
            count = 0
        default = Path(export_chart_json.DEFAULT_SOURCE).expanduser().resolve()
        return {
            "path": str(path),
            "name": path.stem,
            "count": count,
            "isDefault": path.resolve() == default,
            "parentPath": collection_tree.parent_path_for(
                path, collection_tree.read_parents(path.parent)
            ),
        }

    @staticmethod
    def _write_collection_atomic(path: Path, records: list[dict[str, Any]]) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        temp_path: Path | None = None
        try:
            with tempfile.NamedTemporaryFile(
                prefix=f".{path.name}.",
                suffix=".tmp",
                dir=str(path.parent),
                delete=False,
            ) as temp_file:
                temp_path = Path(temp_file.name)
            chartfile.write_jsonl(records, str(temp_path))
            os.replace(temp_path, path)
            temp_path = None
        finally:
            if temp_path is not None:
                temp_path.unlink(missing_ok=True)

    def _collection_paths(self) -> list[Path]:
        hors_dir = self._hors_dir()
        seen: set[str] = set()
        out: list[Path] = []
        candidates: list[Path] = []
        if hors_dir.exists():
            candidates.extend(sorted(hors_dir.glob("*.jsonl")))
        if not candidates:
            candidates.append(Path(export_chart_json.DEFAULT_SOURCE).expanduser())
        for path in candidates:
            try:
                resolved = path.resolve()
            except Exception:
                resolved = path
            key = str(resolved)
            if key in seen or not path.exists():
                continue
            seen.add(key)
            out.append(path)
        return out

    def _hors_dir(self) -> Path:
        canonical = Path(note_storage.charts_directory()).expanduser()
        if canonical.is_dir():
            return canonical
        opts = chart_snapshot_service.options
        saved = Path(str(getattr(opts, "last_hor_dir", "") or "")).expanduser()
        if saved.is_dir():
            return saved
        return Path(export_chart_json.DEFAULT_SOURCE).expanduser().parent

    def _safe_collection_path(self, source: str) -> Path:
        path = Path(source).expanduser().resolve()
        default = Path(export_chart_json.DEFAULT_SOURCE).expanduser().resolve()
        hors_dir = self._hors_dir().resolve()
        if path.suffix.lower() != ".jsonl":
            raise ValueError("only JSONL chart collections are supported")
        if path != default and hors_dir not in path.parents:
            raise ValueError("chart collection is outside the Hors directory")
        if not path.exists():
            raise ValueError("chart collection does not exist")
        return path

    def _recent_opened_map(self) -> dict[str, dict[Any, Any]]:
        opts = chart_snapshot_service.options
        recent_refs = getattr(opts, "recent_chart_refs", []) or []
        by_chart_id: dict[tuple[str, str], str] = {}
        by_identity: dict[tuple[str, str, str, str, str], str] = {}
        rank_by_chart_id: dict[tuple[str, str], int] = {}
        rank_by_identity: dict[tuple[str, str, str, str, str], int] = {}
        for rank, ref in enumerate(recent_refs):
            if not isinstance(ref, dict):
                continue
            path = ref.get("path", "")
            last_opened = ref.get("last_opened", "")
            if not path or not last_opened:
                continue
            chart_id = ref.get("chart_id", "")
            if chart_id:
                by_chart_id[(path, chart_id)] = last_opened
                rank_by_chart_id[(path, chart_id)] = rank
            key = (
                path,
                ref.get("chart_name", ""),
                ref.get("chart_date", ""),
                ref.get("chart_time", ""),
                ref.get("chart_place", ""),
            )
            by_identity[key] = last_opened
            rank_by_identity[key] = rank
        return {
            "by_chart_id": by_chart_id,
            "by_identity": by_identity,
            "rank_by_chart_id": rank_by_chart_id,
            "rank_by_identity": rank_by_identity,
        }

    def _last_opened_for_chart(
        self,
        recent: dict[str, dict[Any, Any]],
        path: str,
        *,
        chart_id: str = "",
        record: dict[str, Any] | None = None,
    ) -> str:
        if chart_id:
            last_opened = recent["by_chart_id"].get((path, chart_id), "")
            if last_opened:
                return str(last_opened)
        record = record or {}
        key = (
            path,
            record.get("name", ""),
            record.get("date", ""),
            record.get("time", ""),
            record.get("place", ""),
        )
        return str(recent["by_identity"].get(key, ""))

    def _recent_rank_for_chart(
        self,
        recent: dict[str, dict[Any, Any]],
        path: str,
        *,
        chart_id: str = "",
        record: dict[str, Any] | None = None,
    ) -> int:
        missing_rank = 10**9
        if chart_id:
            rank = recent["rank_by_chart_id"].get((path, chart_id))
            if rank is not None:
                return int(rank)
        record = record or {}
        key = (
            path,
            record.get("name", ""),
            record.get("date", ""),
            record.get("time", ""),
            record.get("place", ""),
        )
        return int(recent["rank_by_identity"].get(key, missing_rank))

    def _format_modified(self, value: Any) -> str:
        text = str(value or "")
        if not text:
            return ""
        if "T" not in text:
            return text
        date_part, time_part = text.split("T", 1)
        return f"{date_part} {time_part[:5]}"

    def _gender_label(self, record: dict[str, Any]) -> str:
        if record.get("male") is True:
            return "Male"
        if record.get("male") is False:
            return "Female"
        return ""

    def _timestamp(self) -> str:
        return datetime.datetime.now().replace(microsecond=0).isoformat()

    @classmethod
    def build_search_query(cls, payload: dict[str, Any]) -> chartcollectionsearchquery.ChartCollectionSearchQuery:
        query = chartcollectionsearchquery.ChartCollectionSearchQuery()
        query.include_asteroids = payload.get("includeAsteroids", True) is True
        query.station_window_days = cls._float_value(
            payload.get("stationWindowDays"),
            query.DEFAULT_STATION_WINDOW_DAYS,
        )
        for raw in payload.get("placements", []) or []:
            if not isinstance(raw, dict):
                continue
            query.add_placement(
                chartcollectionsearchquery.PlacementClause(
                    object_ids=cls._list_value(raw.get("objectIds")),
                    sign_indices=cls._list_value(raw.get("signIndices")),
                    degree=raw.get("degree"),
                    degree_orb=raw.get("degreeOrb"),
                    house_numbers=cls._list_value(raw.get("houseNumbers")),
                    motion=raw.get("motion") or "",
                    motions=raw.get("motions"),
                    exclude=raw.get("exclude") is True,
                )
            )
        for raw in payload.get("aspects", []) or []:
            if not isinstance(raw, dict):
                continue
            query.add_aspect(
                chartcollectionsearchquery.AspectClause(
                    object_a_ids=cls._list_value(raw.get("objectAIds")),
                    aspect_type=raw.get("aspectType"),
                    object_b_ids=cls._list_value(raw.get("objectBIds")),
                    orb=raw.get("orb", 1.0),
                    aspect_types=raw.get("aspectTypes"),
                    exclude=raw.get("exclude") is True,
                )
            )
        return query

    @staticmethod
    def _semantic_catalog(chrt) -> searchcatalog.SearchCatalog:
        catalog = searchcatalog.SearchCatalog(chrt)
        allowed = {choice["value"] for choice in ChartPickerService._search_object_choices(catalog.objects, options=chrt.options)}
        catalog.objects = [obj for obj in catalog.objects if obj.id in allowed]
        catalog.objects_by_id = {obj.id: obj for obj in catalog.objects}
        return catalog

    @staticmethod
    def _search_object_choices(objects: list[searchcatalog.SearchObject] | None = None, *, options=None) -> list[dict[str, str]]:
        # Search availability follows semantic configuration, not wheel visibility.
        # Otherwise a saved selection becomes "unavailable" after hiding its glyph,
        # and full-chart queries silently lose candidates that the fast path keeps.
        opts = options if options is not None else chart_snapshot_service.options
        regular = dict(chartcollectionsearchbackend.OBJECT_CHOICES)
        part_family = regular.pop(chartcollectionsearchbackend.OBJECT_FAMILY_PART)
        regular.update({
            "angle:dsc": mtexts.txts["Dsc"],
            "angle:ic": mtexts.txts["IC"],
            "point:vertex": mtexts.txts["Vertex"],
            "point:syzygy": mtexts.txts["PrenatalSyzygy"],
        })
        asteroid_choices = {
            "asteroid:%s" % asteroids.asteroid_body_id(number):
                astrology.swe_get_planet_name(asteroids.asteroid_body_id(number))
            for number in asteroids.normalize_asteroid_numbers(getattr(opts, "asteroids", None))
            if asteroids.asteroid_body_id(number) != astrology.SE_CHIRON
        }
        active_parts = [part for part in getattr(opts, "arabicparts", ()) or ()
                        if arabicparts.ArabicParts.is_active_item(part)]
        part_choices = {chartcollectionsearchbackend.OBJECT_FAMILY_PART: part_family} if active_parts else {}
        part_choices.update({"part:%03d" % index: part[0] for index, part in enumerate(active_parts)})
        for obj in objects or ():
            if obj.id.startswith("asteroid:"):
                if obj.id in asteroid_choices:
                    asteroid_choices[obj.id] = obj.label
            elif obj.id in regular:
                regular[obj.id] = obj.label
            elif obj.id == "point:eclipse":
                regular[obj.id] = obj.label
        return [
            {"value": value, "label": str(label), "group": group}
            for group, choices in (("points", regular), ("asteroids", asteroid_choices), ("parts", part_choices))
            for value, label in choices.items()
        ]

    def _choices(self, values: tuple[Any, ...]) -> list[dict[str, str]]:
        return [{"value": str(value), "label": str(label)} for value, label in values]

    @staticmethod
    def _list_value(value: Any) -> list[Any]:
        if value is None:
            return []
        if isinstance(value, list):
            return value
        return [value]

    @staticmethod
    def _float_value(value: Any, default: float) -> float:
        try:
            return float(value)
        except (TypeError, ValueError):
            return default


_COMPACT_LONGITUDE_RE = re.compile(r"(\d{1,2})°(\d{2})\s+([^;,\s]+)")
_OBJECT_GLYPH_IDS = {
    "planet:sun": astrology.SE_SUN,
    "planet:moon": astrology.SE_MOON,
    "planet:mercury": astrology.SE_MERCURY,
    "planet:venus": astrology.SE_VENUS,
    "planet:mars": astrology.SE_MARS,
    "planet:jupiter": astrology.SE_JUPITER,
    "planet:saturn": astrology.SE_SATURN,
    "planet:uranus": astrology.SE_URANUS,
    "planet:neptune": astrology.SE_NEPTUNE,
    "planet:pluto": astrology.SE_PLUTO,
    "planet:chiron": astrology.SE_CHIRON,
    "planet:apogee": astrology.SE_MEAN_APOG,
}


def _chart_type_id(value: Any) -> str:
    """Canonical schema-v1 chart type; unknown or missing records read as radix."""
    text = str(value or "radix").strip().lower()
    return text if text in chartfile._STR_TO_HTYPE else "radix"


def _first_match_longitude_sort(matches: list[str]) -> float | None:
    signs = {str(label): idx for idx, label in enumerate(searchcatalog.SIGNS)}
    for match in matches:
        found = _COMPACT_LONGITUDE_RE.search(str(match))
        if not found:
            continue
        sign_idx = signs.get(found.group(3))
        if sign_idx is None:
            continue
        try:
            deg = int(found.group(1))
            minute = int(found.group(2))
        except Exception:
            continue
        return sign_idx * 30.0 + deg + minute / 60.0
    return None


def _match_runs(matches: list[Any], options: Any) -> list[list[dict[str, Any]]]:
    return [_match_run(str(match), options) for match in matches]


def _match_run(text: str, options: Any) -> list[dict[str, Any]]:
    token_specs = _match_token_specs(options)
    runs: list[dict[str, Any]] = []
    pos = 0
    while pos < len(text):
        best: tuple[int, int, Any, Any] | None = None
        for regex, build in token_specs:
            match = regex.search(text, pos)
            if match is None:
                continue
            start = match.start()
            length = match.end() - match.start()
            if best is None or start < best[0] or (start == best[0] and length > best[1]):
                best = (start, length, match, build)
        if best is None:
            _append_text_run(runs, text[pos:])
            break
        start, _length, match, build = best
        if start > pos:
            _append_text_run(runs, text[pos:start])
        built = build(match)
        if isinstance(built, list):
            runs.extend(built)
        else:
            runs.append(built)
        pos = match.end()
    return [run for run in runs if run.get("text")]


def _match_token_specs(options: Any) -> list[tuple[re.Pattern[str], Any]]:
    sign_labels = [str(label) for label in searchcatalog.SIGNS]
    sign_pattern = "|".join(re.escape(label) for label in sorted(sign_labels, key=len, reverse=True))

    object_tokens: dict[str, str] = {}
    for object_id, label in chartcollectionsearchbackend.OBJECT_CHOICES:
        glyph = ""
        if object_id in _OBJECT_GLYPH_IDS:
            glyph = common.common.get_planet_glyph(_OBJECT_GLYPH_IDS[object_id])
        elif object_id == "point:lof":
            glyph = common.common.fortune
        if glyph:
            object_tokens[str(label)] = glyph

    aspect_tokens: dict[str, str] = {}
    for aspect_id, label in chartcollectionsearchbackend.ASPECT_CHOICES:
        try:
            glyph, role = common.common.aspect_glyph(aspect_id)
        except Exception:
            glyph, role = "", "morinus"
        if glyph and role == "morinus":
            aspect_tokens[str(label).lower()] = glyph

    object_pattern = "|".join(re.escape(label) for label in sorted(object_tokens, key=len, reverse=True))
    aspect_pattern = "|".join(re.escape(label) for label in sorted(aspect_tokens, key=len, reverse=True))

    signs = common.common.Signs1 if getattr(options, "signs", True) else common.common.Signs2
    specs: list[tuple[re.Pattern[str], Any]] = []
    if sign_pattern:
        specs.append((
            re.compile(rf"(\d{{1,2}}°\d{{2}})\s+({sign_pattern})"),
            lambda match: [
                {"kind": "text", "text": match.group(1)},
                _sign_run(match.group(2), signs, options),
            ],
        ))
        specs.append((
            re.compile(rf"(?<![\w°])({sign_pattern})(?!\w)"),
            lambda match: _sign_run(match.group(1), signs, options),
        ))
    if object_pattern:
        specs.append((
            re.compile(rf"(?<!\w)({object_pattern})(?!\w)"),
            lambda match: {
                "kind": "glyph",
                "text": object_tokens.get(match.group(1), ""),
                "title": match.group(1),
            },
        ))
    if aspect_pattern:
        specs.append((
            re.compile(rf"(?<!\w)({aspect_pattern})(?!\w)"),
            lambda match: {
                "kind": "glyph",
                "text": aspect_tokens.get(match.group(1), ""),
                "title": match.group(1),
            },
        ))
    return specs


def _sign_run(label: str, signs: tuple[str, ...], options: Any) -> dict[str, Any]:
    sign_index = {str(name): idx for idx, name in enumerate(searchcatalog.SIGNS)}.get(str(label))
    if sign_index is None:
        return {"kind": "text", "text": label}
    color = common.get_sign_color(options, sign_index, force_element=True)
    return {
        "kind": "glyph",
        "text": signs[sign_index],
        "title": label,
        "color": _rgb_css(color),
        "colorRole": sign_color_role(
            options,
            sign_index,
            force_element=True,
            resolved_color=color,
        ),
    }


def _append_text_run(runs: list[dict[str, Any]], text: str) -> None:
    if not text:
        return
    if runs and runs[-1].get("kind") == "text":
        runs[-1]["text"] = runs[-1].get("text", "") + text
        return
    runs.append({"kind": "text", "text": text})


def _rgb_css(value: Any) -> str:
    try:
        r, g, b = list(value)[:3]
        return "#%02x%02x%02x" % (
            max(0, min(255, int(r))),
            max(0, min(255, int(g))),
            max(0, min(255, int(b))),
        )
    except Exception:
        return ""


chart_picker_service = ChartPickerService()
