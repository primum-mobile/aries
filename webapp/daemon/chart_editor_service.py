# Copyright (C) 2026 Max Lange
# SPDX-License-Identifier: AGPL-3.0-or-later

"""Chart editor sessions: the one daemon contract behind the Edit chart dialog.

The daemon decides, for any open document, what its editor edits:

* ``radix``: a plain radix (or Here and Now) edits itself; Solar Average,
  synastry, composite and every other launcher edit the radix they belong to.
* ``cursor``: a return, progression, solar arc, profections or transits tab
  edits its own moment and place through the same canonical "set this tab's
  moment" path Spotlight uses (``WorkspaceService.apply_spotlight_current``).
* ``event-create``: a new saved event under a chart.

It also decides which field groups are locked (greyed and ignored on apply),
seeds every form on the chart's own clock (``moment.chart_clock_at``), and
applies only the groups that actually changed: an unchanged Apply leaves the
chart exactly as it was.
"""

from __future__ import annotations

from typing import Any, Optional

import chartfile
import dateformat
from engine import moment
from engine import supplementary_adapter
from webapp.daemon import notes_service
from webapp.daemon.chart_service import chart_snapshot_service
from webapp.daemon.editor_service import (
    _editor_coordinates,
    editor_service,
    record_to_editor_fields,
)

RETURN_KINDS = ("solar_return", "lunar_return", "planetary_return")
SYMBOLIC_KINDS = ("secondary", "tertiary", "minor", "solar_arc", "profections")
TRANSIT_KINDS = ("transits",)
CURSOR_KINDS = RETURN_KINDS + SYMBOLIC_KINDS + TRANSIT_KINDS

# Field groups the editor form carries. ``place`` also covers the DMS view of
# the coordinates; ``time`` carries the sub-second remainder of derived charts.
FIELD_GROUPS: dict[str, tuple[str, ...]] = {
    "name": ("name",),
    "gender": ("male",),
    "type": ("type",),
    "time": ("bc", "year", "month", "day", "hour", "minute", "second", "secondFraction"),
    "calendar": ("cal",),
    "zone": ("zt", "plus", "zoneHour", "zoneMin", "daylightSaving", "tzauto", "tzid"),
    "place": (
        "place", "lon", "lat", "lonDeg", "lonMin", "lonSec", "east",
        "latDeg", "latMin", "latSec", "north", "altitude",
    ),
    "timeUnknown": ("timeUnknown",),
}
ALL_GROUPS = tuple(FIELD_GROUPS)

# Per kind: which groups stay editable on a cursor tab. Everything else locks.
_RETURN_EDITABLE = ("place",)
_SYMBOLIC_EDITABLE = ("time", "calendar")
_TRANSIT_EDITABLE = ("time", "calendar", "zone", "place")

_CAPTION_KEYS = {
    "secondary": "editor.captionProgressed",
    "tertiary": "editor.captionProgressed",
    "minor": "editor.captionProgressed",
    "solar_arc": "editor.captionDirected",
}


def is_plain_radix_session(session: Optional[dict]) -> bool:
    """A document whose chart is a radix of its own: no derived feature, no
    launcher route and no compound (synastry/composite) session."""
    if session is None:
        return False
    return not (
        session.get("supplementary_feature_kind")
        or session.get("launcher_kind")
        or session.get("compound_kind")
    )


def _session_chart(session: dict, *, radix_first: bool):
    cs = session.get("chart_session")
    order = ("radix", "chart") if radix_first else ("chart", "radix")
    for attr in order:
        chrt = getattr(cs, attr, None) if cs is not None else None
        if chrt is not None:
            return chrt
    return session.get("chart")


def _editable_groups(kind: str, saved_event: bool) -> tuple[str, ...]:
    if kind in RETURN_KINDS:
        editable = _RETURN_EDITABLE
        # A saved return event is a dated event: its date picks the return.
        if saved_event:
            editable = editable + ("time", "calendar")
    elif kind in SYMBOLIC_KINDS:
        editable = _SYMBOLIC_EDITABLE
    else:
        editable = _TRANSIT_EDITABLE
    if saved_event:
        editable = editable + ("name",)
    return editable


def _normalized(group: str, fields: dict[str, Any]) -> tuple:
    """Comparable form of one field group; ignores representation noise."""
    if group == "place":
        lon, lat = _editor_coordinates(fields)
        return (
            str(fields.get("place") or "").strip(),
            round(lon, 6), round(lat, 6),
            round(float(fields.get("altitude") or 0), 3),
        )
    if group == "time":
        return tuple(int(fields.get(key) or 0) for key in (
            "year", "month", "day", "hour", "minute", "second",
        )) + (bool(fields.get("bc")),)
    if group == "zone":
        return (
            str(fields.get("zt") or "zone"),
            bool(fields.get("plus", True)),
            int(fields.get("zoneHour") or 0), int(fields.get("zoneMin") or 0),
            bool(fields.get("daylightSaving")), bool(fields.get("tzauto")),
            str(fields.get("tzid") or ""),
        )
    if group == "name":
        return (str(fields.get("name") or "").strip(),)
    if group == "timeUnknown":
        return (fields.get("timeUnknown") is True,)
    return tuple(fields.get(key) for key in FIELD_GROUPS[group])


def changed_groups(seed: dict[str, Any], fields: dict[str, Any]) -> set[str]:
    return {
        group for group in ALL_GROUPS
        if _normalized(group, fields) != _normalized(group, seed)
    }


def merge_fields(
    seed: dict[str, Any], fields: dict[str, Any], locked: tuple[str, ...] | list[str],
) -> tuple[dict[str, Any], set[str]]:
    """Locked and unchanged groups take the seed's exact values; only edited,
    unlocked groups come from the form. Returns the merged fields and the set
    of groups that really changed."""
    changed = changed_groups(seed, fields) - set(locked)
    merged = dict(fields)
    for group in ALL_GROUPS:
        if group in changed:
            continue
        for key in FIELD_GROUPS[group]:
            if key in seed:
                merged[key] = seed[key]
            else:
                merged.pop(key, None)
    for key in ("id", "notes"):
        if key in seed and key not in fields:
            merged[key] = seed[key]
    return merged, changed


def _clock_fields(digits, context: dict[str, Any]) -> dict[str, Any]:
    y, m, d, h, mi, s = [int(v) for v in tuple(digits)[:6]]
    return {
        "bc": False,
        "year": y, "month": m, "day": d, "hour": h, "minute": mi, "second": s,
        "secondFraction": 0.0,
        "zt": chartfile._ZT_TO_STR.get(int(context.get("zt", 0) or 0), "zone"),
        "plus": bool(context.get("plus", True)),
        "zoneHour": int(context.get("zh", 0) or 0),
        "zoneMin": int(context.get("zm", 0) or 0),
        "daylightSaving": bool(context.get("daylightsaving", False)),
        "tzid": str(context.get("tzid") or ""),
        "tzauto": bool(context.get("tzauto", False)),
        "cal": chartfile._CAL_TO_STR.get(int(context.get("calendar", 0) or 0), "gregorian"),
    }


def _place_from_fields(fields: dict[str, Any]):
    lon, lat = _editor_coordinates(fields)
    return supplementary_adapter.payload_to_place({
        "place": editor_service.resolve_place_name(fields),
        "deglon": int(fields.get("lonDeg") or 0),
        "minlon": int(fields.get("lonMin") or 0),
        "seclon": int(float(fields.get("lonSec") or 0)),
        "east": lon >= 0.0,
        "deglat": int(fields.get("latDeg") or 0),
        "minlat": int(fields.get("latMin") or 0),
        "seclat": int(float(fields.get("latSec") or 0)),
        "north": lat >= 0.0,
        "altitude": int(float(fields.get("altitude") or 0)),
        "lon": lon,
        "lat": lat,
    })


class ChartEditorService:
    """Editor sessions over the workspace's open documents."""

    def __init__(self, workspace) -> None:
        self.workspace = workspace

    # -- resolution ---------------------------------------------------------

    def _controller(self):
        return self.workspace._controller

    def _owner_radix_id(self, document_id: str) -> str:
        controller = self._controller()
        current_id: Optional[str] = document_id
        seen: set[str] = set()
        while current_id and current_id not in seen:
            seen.add(current_id)
            session = controller.session(current_id)
            if session is None:
                break
            if is_plain_radix_session(session) and _session_chart(session, radix_first=True) is not None:
                return current_id
            current_id = session.get("parent_document_id")
        raise ValueError(f"document {document_id!r} has no chart to edit")

    @staticmethod
    def _cursor_kind(session: dict) -> Optional[str]:
        kind = session.get("supplementary_feature_kind")
        if kind not in CURSOR_KINDS:
            return None
        cs = session.get("chart_session")
        if cs is None or getattr(cs, "chart", None) is None:
            return None
        if kind not in TRANSIT_KINDS and getattr(cs, "display_datetime", None) is None:
            return None
        return kind

    # -- notes --------------------------------------------------------------

    def _note_args(self, document_id: str, *, name: str = "", record_id: str = "") -> dict:
        context = self.workspace.note_record_context(document_id)
        return {
            "source_name": str(context.get("sourceName") or name or ""),
            "record_id": str(context.get("recordId") or record_id or "").strip() or None,
            "document_id": str(context.get("documentId") or document_id).strip() or None,
            "scratch": bool(context.get("scratch")),
            "event_id": context.get("eventId"),
        }

    @staticmethod
    def _read_notes(note: dict, legacy: str) -> str:
        args = dict(note)
        source_name = args.pop("source_name")
        notes_service.merge_legacy_note_state(source_name, legacy, **args)
        return str(notes_service.read_note_state(source_name, **args).get("content") or "")

    @staticmethod
    def _write_notes(note: dict, markdown: str) -> None:
        args = dict(note)
        source_name = args.pop("source_name")
        notes_service.write_note_state(source_name, markdown, **args)

    # -- seeds --------------------------------------------------------------

    def _radix_seed(self, document_id: str, session: dict) -> dict:
        from webapp.daemon.workspace_service import _keep_untimed_record
        chrt = _session_chart(session, radix_first=True)
        chart_id = str(session.get("chart_id") or getattr(chrt, "chart_id", "") or "")
        record = chartfile.chart_to_dict(chrt, chart_id=chart_id or None)
        _keep_untimed_record(record, chrt)
        legacy = str(record.get("notes") or "")
        record["notes"] = ""
        try:
            chrt.notes = ""
        except Exception:
            pass
        fields = record_to_editor_fields(record)
        if session.get("implicit_horary") and fields.get("type") == "horary":
            # Here and Now is horary only by origin; the drawer offers radix.
            fields["type"] = "radix"
        note = self._note_args(document_id, name=str(record.get("name") or ""), record_id=chart_id)
        fields["notes"] = self._read_notes(note, legacy)
        return {
            "lane": "radix",
            "documentId": document_id,
            "fields": fields,
            "locked": [],
            "collection": str(session.get("fpath") or "").strip(),
        }

    def _cursor_seed(self, document_id: str, session: dict, kind: str) -> dict:
        cs = session["chart_session"]
        chrt = cs.chart
        radix = getattr(cs, "radix", None) or chrt
        fields = record_to_editor_fields(chartfile.chart_to_dict(chrt))
        if kind in SYMBOLIC_KINDS:
            # The target date is the cursor on the radix's civil clock; the
            # chart's own (progressed) moment is a caption, not a field.
            radix_fields = record_to_editor_fields(chartfile.chart_to_dict(radix))
            for key in FIELD_GROUPS["zone"] + FIELD_GROUPS["place"] + ("cal",):
                fields[key] = radix_fields[key]
            y, m, d, h, mi, s = [int(v) for v in tuple(cs.display_datetime)[:6]]
            fields.update({
                "bc": False, "year": y, "month": m, "day": d,
                "hour": h, "minute": mi, "second": s, "secondFraction": 0.0,
            })
        else:
            digits, context = moment.chart_clock_at(float(chrt.time.jd), chrt)
            fields.update(_clock_fields(digits, context))
        fields["id"] = ""
        fields["timeUnknown"] = False
        saved_event = bool(session.get("saved_event_id"))
        if saved_event and session.get("saved_event_name"):
            fields["name"] = str(session["saved_event_name"])
        legacy = str(fields.get("notes") or "")
        fields["notes"] = self._read_notes(self._note_args(document_id), legacy)
        editable = _editable_groups(kind, saved_event)
        payload = {
            "lane": "cursor",
            "documentId": document_id,
            "fields": fields,
            "locked": [group for group in ALL_GROUPS if group not in editable],
            # A target date is not the chart's own moment: no Asc/MC preview.
            "preview": kind not in SYMBOLIC_KINDS,
        }
        caption_key = _CAPTION_KEYS.get(kind)
        if caption_key:
            digits, _context = moment.chart_clock_at(float(chrt.time.jd), radix)
            payload["caption"] = {
                "labelKey": caption_key,
                "time": dateformat.date_time_text(
                    tuple(int(v) for v in tuple(digits)[:6]),
                    chart_snapshot_service.options,
                ),
            }
        return payload

    def _event_create_seed(self, owner_id: str) -> dict:
        defaults = dict(editor_service.editor_meta()["defaults"])
        fields = editor_service._new_chart_fields_with_default_location(
            {**defaults, "id": "", "name": "", "type": "transit"},
        )
        fields["type"] = "transit"
        return {
            "lane": "event-create",
            "documentId": owner_id,
            "fields": fields,
            "locked": ["type"],
        }

    def _seed(self, document_id: str, intent: str = "edit") -> dict:
        controller = self._controller()
        session = controller.session(document_id)
        if session is None:
            raise ValueError(f"unknown document {document_id!r}")
        if intent == "new-event":
            return self._event_create_seed(document_id)
        kind = self._cursor_kind(session)
        if kind is not None:
            return self._cursor_seed(document_id, session, kind)
        owner_id = self._owner_radix_id(document_id)
        return self._radix_seed(owner_id, controller.session(owner_id))

    def session(self, document_id: str, intent: str = "edit") -> dict:
        with self.workspace._lock:
            return self._seed(document_id, intent)

    # -- apply --------------------------------------------------------------

    def apply(self, document_id: str, fields: dict, *, intent: str = "edit",
              event_id: Optional[str] = None) -> dict:
        if intent == "new-event":
            created = self.workspace.chart_events.create(document_id, fields, event_id)
            return {"ok": True, "lane": "event-create", "documentId": document_id, "result": created}
        with self.workspace._lock:
            seed = self._seed(document_id)
        target_id = seed["documentId"]
        markdown = str(fields.get("notes") or "")
        merged, changed = merge_fields(seed["fields"], fields, seed["locked"])
        if seed["lane"] == "radix":
            return self._apply_radix(target_id, seed, merged, changed, markdown)
        return self._apply_cursor(target_id, merged, changed, markdown)

    def _apply_radix(self, document_id: str, seed: dict, merged: dict,
                     changed: set[str], markdown: str) -> dict:
        if changed:
            result = self.workspace.apply_chart_edit(document_id, {**merged, "notes": markdown})
            return {**result, "lane": "radix", "changed": sorted(changed)}
        fields = seed["fields"]
        note = self._note_args(document_id, name=str(fields.get("name") or ""),
                               record_id=str(fields.get("id") or ""))
        self._write_notes(note, markdown)
        return {"ok": True, "lane": "radix", "documentId": document_id, "changed": []}

    def _apply_cursor(self, document_id: str, merged: dict, changed: set[str],
                      markdown: str) -> dict:
        with self.workspace._lock:
            session = self._controller().session(document_id)
            if session is None:
                raise ValueError(f"unknown document {document_id!r}")
            kind = self._cursor_kind(session)
            note = self._note_args(document_id)
            moved = changed & {"time", "calendar", "zone", "place"}
            if moved:
                self.workspace.apply_spotlight_current(
                    document_id=document_id,
                    parsed=self._cursor_parsed(merged, moved),
                    location_context=self._cursor_location(kind, merged, moved),
                )
            if session.get("saved_event_id") and (moved or "name" in changed):
                # The saved recipe follows the edited chart (and its new name).
                self.workspace.chart_events.update_from_editor(document_id, merged.get("name"))
        self._write_notes(note, markdown)
        if moved or "name" in changed:
            self.workspace._manager.broadcast_threadsafe({
                "type": "documents.changed",
                "tree": self.workspace._tree_payload(),
            })
        return {"ok": True, "lane": "cursor", "documentId": document_id, "changed": sorted(changed)}

    @staticmethod
    def _cursor_parsed(fields: dict, moved: set[str]) -> dict:
        parsed: dict[str, Any] = {"calendar": str(fields.get("cal") or "gregorian")}
        if moved & {"time", "calendar"}:
            parsed.update({
                key: int(fields.get(key) or 0)
                for key in ("year", "month", "day", "hour", "minute", "second")
            })
            parsed.update({"hasDate": True, "hasTime": True})
        elif "place" in moved:
            # Same moment, new place: the location-only branch keeps the UT
            # instant (a return keeps its year or cycle).
            parsed["locationQuery"] = str(fields.get("place") or "") or "editor"
        return parsed

    @staticmethod
    def _cursor_location(kind: Optional[str], fields: dict, moved: set[str]) -> Optional[dict]:
        if not moved & {"place", "zone"}:
            return None
        prepared = dict(fields)
        if kind in RETURN_KINDS:
            # A relocated return reads its clock at the new place.
            prepared.update({"zt": "zone", "tzauto": True, "tzid": ""})
        zone = editor_service.resolve_timezone(prepared)
        zt = chartfile._STR_TO_ZT.get(str(prepared.get("zt") or "zone"), 0)
        return {
            "place": _place_from_fields(prepared),
            "zt": zt,
            "plus": bool(zone.get("plus", prepared.get("plus", True))),
            "zh": int(zone.get("zoneHour", prepared.get("zoneHour", 0)) or 0),
            "zm": int(zone.get("zoneMin", prepared.get("zoneMin", 0)) or 0),
            "daylightsaving": bool(zone.get("daylightSaving", prepared.get("daylightSaving", False))),
            "tzid": str(zone.get("tzid") or ""),
            "tzauto": bool(prepared.get("tzauto")),
        }
