# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

"""Daemon-side chart editor — construct / preview / save a chart and manage
JSONL collections, all on the canonical Python path.

This service does NOT reimplement chart math or hand-roll JSON. It:

  * build_chart(fields)  -> normalise editor fields into a schema-v1 dict, then
    chart_factory.chart_from_record(dict, opts) to construct Place/Time/Chart,
    and return export_snapshot(chrt) for preview. (Timezone auto-resolution
    happens inside chart.Time when tzauto is set, so offsets are never
    re-derived here.)
  * resolve_place(query) -> geonames candidates for the editor's place search.
  * save_chart(collection, record) -> chartfile.update_jsonl upsert by id.
  * list_collections() -> the .jsonl collections in the Hors dir, with counts.

Stays wx-free; constructs charts
via the ChartFactory (engine layer), never a direct Chart construction (wiring
guard).
"""
from __future__ import annotations

import datetime
import sys
import threading
import uuid
from pathlib import Path
from typing import Any, Optional

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

import chart  # engine layer, wx-free — canonical enum constants
import chartfile
import default_location as default_location_model
import note_storage
from engine import calendar_policy
from engine import chart_factory  # engine layer, wx-free
from engine.geo_coordinates import parse_coordinate_pair
import geonames  # wx-free
import mtexts  # canonical enum label lists (wx-free, see options_service)
from webapp.daemon.chart_service import chart_snapshot_service
from webapp.daemon import collection_tree
from webapp.daemon import notes_service
from webapp.daemon.event_time import DefaultLocationClock
from webapp.frontend.scripts import export_chart_json


_VALID_TYPES = set(chartfile._STR_TO_HTYPE)
_VALID_CALS = set(chartfile._STR_TO_CAL)
_VALID_ZTS = set(chartfile._STR_TO_ZT)


def _coord_signed(deg: int, minute: int, sec: float, positive: bool) -> float:
    """DMS + direction -> signed decimal degrees (E/N positive), 6dp — the same
    reconstruction chartfile.chart_to_dict performs (chartfile.py:123)."""
    value = abs(int(deg)) + abs(int(minute)) / 60.0 + abs(float(sec)) / 3600.0
    return round(value if positive else -value, 6)


def _dms_display(value: float) -> tuple[int, int, int]:
    """Signed decimal degrees -> (deg, min, sec) for the editor's DMS *display*,
    with whole-arcsecond rounding and proper 60-carry (so 0 ≤ sec ≤ 59 and a
    rounded 60 promotes into the minute). The authoritative coordinate stays the
    full-precision signed decimal; this is only the human-editable view, kept
    integer so the Sec field never shows a fractional second."""
    total_sec = int(round(abs(value) * 3600.0))
    deg, rem = divmod(total_sec, 3600)
    minute, sec = divmod(rem, 60)
    return deg, minute, sec


def _norm_type(value: Any) -> str:
    return value if isinstance(value, str) and value in _VALID_TYPES else "radix"


def _norm_cal(value: Any) -> str:
    return value if isinstance(value, str) and value in _VALID_CALS else "gregorian"


def _norm_zt(value: Any) -> str:
    return value if isinstance(value, str) and value in _VALID_ZTS else "zone"


def _build_tz_string(plus: bool, zh: int, zm: int, dst: bool) -> str:
    """(plus, zh, zm, dst) -> ISO offset string, folding DST into the total —
    the encoding chartfile expects (chartfile.py:99). The standard-offset
    fields the editor carries become a total offset incl. +60 when dst."""
    total = int(zh) * 60 + int(zm)
    if dst:
        total += 60
    if total == 0:
        return "Z"
    sign = "+" if plus else "-"
    return f"{sign}{total // 60:02d}:{total % 60:02d}"


def _editor_coordinates(fields: dict[str, Any]) -> tuple[float, float]:
    # Picks and loaded charts keep their exact decimals until manual DMS edits.
    if fields.get("lat") is not None and fields.get("lon") is not None:
        return round(float(fields["lon"]), 6), round(float(fields["lat"]), 6)
    return (
        _coord_signed(fields.get("lonDeg", 0), fields.get("lonMin", 0),
                      fields.get("lonSec", 0), bool(fields.get("east", True))),
        _coord_signed(fields.get("latDeg", 0), fields.get("latMin", 0),
                      fields.get("latSec", 0), bool(fields.get("north", True))),
    )


def editor_timezone_fields(fields: dict[str, Any], lon: float, lat: float) -> dict[str, Any]:
    """Resolve automatic editor zones from coordinates and the local civil date.

    A stored tzid belongs to the previous location and must never override an
    edited point. Use the normal Time constructor for Julian dates, historical
    offsets and DST folds; manual offsets and non-zone clocks stay untouched.
    """
    zone = {
        "tzid": str(fields.get("tzid") or ""),
        "plus": bool(fields.get("plus", True)),
        "zoneHour": int(fields.get("zoneHour", fields.get("zh", 0))),
        "zoneMin": int(fields.get("zoneMin", fields.get("zm", 0))),
        "daylightSaving": bool(fields.get("daylightSaving", fields.get("dst", False))),
    }
    if not bool(fields.get("tzauto", True)) or _norm_zt(fields.get("zt", "zone")) != "zone":
        return zone
    # BC dates have no IANA civil clock. Do not advertise the old location's ID.
    zone["tzid"] = ""
    if bool(fields.get("bc", False)):
        return zone
    lon_d, lon_m, lon_s = _dms_display(lon)
    lat_d, lat_m, lat_s = _dms_display(lat)
    place = chart.Place("", lon_d, lon_m, lon_s, lon >= 0,
                        lat_d, lat_m, lat_s, lat >= 0, 0)
    place.lon, place.lat = lon, lat
    time = chart_factory.build_time(
        fields.get("year", 2000), fields.get("month", 1), fields.get("day", 1),
        fields.get("hour", 0), fields.get("minute", 0), fields.get("second", 0),
        place=place, cal=chartfile._STR_TO_CAL[_norm_cal(fields.get("cal", "gregorian"))],
        plus=zone["plus"], zh=zone["zoneHour"], zm=zone["zoneMin"],
        daylight=zone["daylightSaving"], full=False, tzauto=True,
    )
    return {
        "tzid": time.tzid,
        "plus": time.plus,
        "zoneHour": time.zh,
        "zoneMin": time.zm,
        "daylightSaving": time.daylightsaving,
    }


def editor_fields_to_record(fields: dict[str, Any]) -> dict[str, Any]:
    """Normalise the editor field set into a schema-v1 JSONL dict
    (chartfile.py:12): DMS + E/W + N/S radios, plus/zh/zm standard offset,
    tzauto + tzid.

    Lat/lon are accepted either as signed decimals (``lat``/``lon``) or as the
    DMS+direction set (``lonDeg``/``lonMin``/``east`` …) the form shows.
    """
    f = fields

    lon, lat = _editor_coordinates(f)

    bc = bool(f.get("bc", False))
    year = int(f.get("year", 2000))
    month = int(f.get("month", 1))
    day = int(f.get("day", 1))
    hour = int(f.get("hour", 0))
    minute = int(f.get("minute", 0))
    second = int(f.get("second", 0))

    date_str = (f"-{abs(year):04d}" if bc else f"{year:04d}") + f"-{month:02d}-{day:02d}"
    # Birth time unknown: the record keeps the schema placeholder clock and the
    # chart is cast at the options.untimedcast moment (chartfile.dict_to_chart).
    time_unknown = f.get("timeUnknown") is True
    time_str = "12:00:00" if time_unknown else f"{hour:02d}:{minute:02d}:{second:02d}"

    zone = editor_timezone_fields(f, lon, lat)
    plus = zone["plus"]
    zh = zone["zoneHour"]
    zm = zone["zoneMin"]
    dst = zone["daylightSaving"]

    male = f.get("male", True)  # True/False/None all preserved

    record = {
        "v": 1,
        "id": str(f.get("id") or uuid.uuid4()),
        "name": str(f.get("name", "") or ""),
        "type": _norm_type(f.get("type", "radix")),
        "male": male,
        "date": date_str,
        "time": time_str,
        "tz": _build_tz_string(plus, zh, zm, dst),
        "tz_name": f.get("tzName", "") or "",
        "tzid": zone["tzid"],
        "tzauto": bool(f.get("tzauto", True)),
        "cal": _norm_cal(f.get("cal", "gregorian")),
        "zt": _norm_zt(f.get("zt", "zone")),
        "bc": bc,
        "dst": dst,
        "place": editor_service.resolve_place_name(f),
        "country": f.get("country", "") or "",
        "lat": lat,
        "lon": lon,
        "alt": float(f.get("altitude", f.get("alt", 0)) or 0),
        "notes": f.get("notes", "") or "",
        "modified_at": f.get("modifiedAt", "") or "",
    }
    if time_unknown:
        record["time_unknown"] = True
    elif float(f.get("secondFraction") or 0):
        # Derived and rectified charts keep their sub-second remainder.
        record["second_fraction"] = float(f["secondFraction"])
    return record


def record_to_editor_fields(d: dict[str, Any]) -> dict[str, Any]:
    """Inverse of :func:`editor_fields_to_record`: a stored schema-v1 JSONL dict
    (chartfile.py:12) → the editor's form-field shape (the same set
    ``editor_meta().defaults`` + ``resolve_place`` candidates carry), PLUS the
    record ``id`` so a subsequent save overwrites in place.

    Reuses the canonical chartfile reversers (``_parse_tz``, ``_decimal_to_dms``)
    rather than re-deriving — these are exactly the splits dict_to_chart performs
    (chartfile.py:234-250), so a loaded record round-trips to the same chart.
    The date/time strings are parsed the same way dict_to_chart does
    (chartfile.py:212-227): a leading "-" marks BC.
    """
    # Date — leading "-" marks BC (matches dict_to_chart, chartfile.py:212).
    date_str = str(d.get("date", "2000-01-01"))
    if date_str.startswith("-"):
        bc = True
        date_str = date_str[1:]
    else:
        bc = bool(d.get("bc", False))
    dparts = date_str.split("-")
    year = int(dparts[0]) if dparts and dparts[0] else 2000
    month = int(dparts[1]) if len(dparts) > 1 and dparts[1] else 1
    day = int(dparts[2]) if len(dparts) > 2 and dparts[2] else 1

    # Time.
    tparts = str(d.get("time", "00:00:00")).split(":")
    hour = int(tparts[0]) if tparts and tparts[0] else 0
    minute = int(tparts[1]) if len(tparts) > 1 and tparts[1] else 0
    second = int(tparts[2]) if len(tparts) > 2 and tparts[2] else 0

    # Timezone offset → plus / standard hour+min, peeling DST back out the same
    # way dict_to_chart does (chartfile.py:234-239) so the form shows the
    # standard offset with the DST checkbox separate.
    plus, total_min = chartfile._parse_tz(d.get("tz", "Z"))
    dst = bool(d.get("dst", False))
    if dst:
        total_min = max(0, total_min - 60)
    zone_hour = total_min // 60
    zone_min = total_min % 60

    # Coordinates: signed decimal → DMS + direction (chartfile.py:244-250).
    lon = float(d.get("lon", 0.0) or 0.0)
    lat = float(d.get("lat", 0.0) or 0.0)
    east = lon >= 0.0
    north = lat >= 0.0
    lon_d, lon_m, lon_s = _dms_display(lon)
    lat_d, lat_m, lat_s = _dms_display(lat)

    place = d.get("place", "") or ""

    return {
        "id": d.get("id", "") or "",
        "name": d.get("name", "") or "",
        "male": d.get("male", True),  # True/False/None preserved
        "type": _norm_type(d.get("type", "radix")),
        "bc": bc,
        "year": year,
        "month": month,
        "day": day,
        "hour": hour,
        "minute": minute,
        "second": second,
        "secondFraction": float(d.get("second_fraction") or 0),
        "lonDeg": lon_d,
        "lonMin": lon_m,
        "lonSec": lon_s,
        "east": east,
        "latDeg": lat_d,
        "latMin": lat_m,
        "latSec": lat_s,
        "north": north,
        # Authoritative signed decimals so editing + saving a stored chart keeps
        # its full 6dp precision instead of round-tripping through deg/min only.
        "lat": round(lat, 6),
        "lon": round(lon, 6),
        "place": place,
        "cal": _norm_cal(d.get("cal", "gregorian")),
        "zt": _norm_zt(d.get("zt", "zone")),
        "plus": plus,
        "zoneHour": zone_hour,
        "zoneMin": zone_min,
        "daylightSaving": dst,
        "tzauto": bool(d.get("tzauto", False)),
        "tzid": d.get("tzid", "") or "",
        "altitude": float(d.get("alt", 0) or 0),
        "timeUnknown": d.get("time_unknown") is True,
        "notes": d.get("notes", "") or "",
    }


class EditorService:
    """Chart construction / save + JSONL collection management for the editor."""

    def __init__(self) -> None:
        self._lock = threading.RLock()

    # -- options ----------------------------------------------------------
    @property
    def _opts(self):
        return chart_snapshot_service.options

    def _hors_dir(self) -> Path:
        return Path(note_storage.charts_directory()).expanduser()

    def _default_collection(self) -> Path:
        return Path(note_storage.default_chart_collection_path()).expanduser()

    def _resolve_collection_path(self, collection: Optional[str]) -> Path:
        if not collection:
            return self._default_collection()
        path = Path(collection).expanduser()
        if not path.is_absolute():
            path = self._hors_dir() / path
        if path.suffix.lower() != ".jsonl":
            path = path.with_suffix(".jsonl")
        return path

    def _default_location_fields(self, when: datetime.datetime) -> dict[str, Any]:
        """Saved Default Location in the chart-editor field contract."""
        opts = self._opts
        if not default_location_model.has_default_location(opts):
            return {}
        try:
            place = default_location_model.place_from_options(
                opts, require_present=True,
            )
        except Exception:
            return {}
        if place is None:
            return {}
        lon = float(place.lon)
        lat = float(place.lat)
        lon_d, lon_m, lon_s = _dms_display(lon)
        lat_d, lat_m, lat_s = _dms_display(lat)
        zone = DefaultLocationClock(opts).local_zone_fields((
            when.year, when.month, when.day,
            when.hour, when.minute, when.second,
        ))
        return {
            "lonDeg": lon_d,
            "lonMin": lon_m,
            "lonSec": lon_s,
            "east": lon >= 0.0,
            "latDeg": lat_d,
            "latMin": lat_m,
            "latSec": lat_s,
            "north": lat >= 0.0,
            "lon": round(lon, 6),
            "lat": round(lat, 6),
            "place": str(getattr(place, "place", "") or ""),
            "plus": bool(zone["plus"]),
            "zoneHour": int(zone["zh"]),
            "zoneMin": int(zone["zm"]),
            "daylightSaving": bool(zone["daylightsaving"]),
            "tzauto": bool(zone["tzauto"]),
            "tzid": str(zone["tzid"] or ""),
            "altitude": int(getattr(place, "altitude", 0) or 0),
        }

    @staticmethod
    def _location_is_unspecified(fields: dict[str, Any]) -> bool:
        # Explicit coordinates include the valid unnamed location at 0°, 0°.
        if fields.get("lat") is not None and fields.get("lon") is not None:
            return False
        if str(fields.get("place", "") or "").strip():
            return False
        if str(fields.get("tzid", "") or "").strip():
            return False
        for key in (
            "lon", "lat", "lonDeg", "lonMin", "lonSec",
            "latDeg", "latMin", "latSec",
        ):
            try:
                if float(fields.get(key, 0) or 0) != 0.0:
                    return False
            except (TypeError, ValueError):
                return False
        return True

    def _new_chart_fields_with_default_location(
        self, fields: dict[str, Any], *, when: Optional[datetime.datetime] = None,
    ) -> dict[str, Any]:
        """Fill only a new chart's wholly unspecified location.

        Existing records carry an id and must preserve even unusual blank or
        zero-coordinate data exactly. An explicit new location likewise wins.
        """
        prepared = dict(fields)
        if prepared.get("id") or not self._location_is_unspecified(prepared):
            return prepared
        defaults = self._default_location_fields(when or datetime.datetime.now())
        if defaults:
            prepared.update(defaults)
        return prepared

    # -- build / preview --------------------------------------------------
    def resolve_timezone(self, fields: dict[str, Any]) -> dict:
        """Lightweight form synchronization through the same save normalizer."""
        lon, lat = _editor_coordinates(fields)
        return editor_timezone_fields(fields, lon, lat)

    def build_chart(self, fields: dict[str, Any]) -> dict:
        """Normalise fields -> schema-v1 dict -> Chart via chartfile, then return
        the export snapshot (the same payload /api/chart returns)."""
        record = editor_fields_to_record(
            self._new_chart_fields_with_default_location(fields),
        )
        with self._lock:
            chrt = chart_factory.chart_from_record(record, self._opts)
            snapshot = export_chart_json.export_snapshot(chrt, overlay_render_mode="full")
        result = {"record": record, "snapshot": snapshot}
        if getattr(chrt, "time_unknown", False):
            # The editor shows the cast moment in its disabled time fields.
            result["castTime"] = {
                "hour": int(chrt.time.hour),
                "minute": int(chrt.time.minute),
                "second": int(chrt.time.second),
            }
        return result

    # -- load existing record (edit) --------------------------------------
    def load_chart_record(
        self, name: Optional[str], collection: Optional[str] = None,
        record_id: Optional[str] = None,
    ) -> dict:
        """Read a stored chart record from a .jsonl collection and return it in
        the editor's form-field shape PLUS its record ``id`` (so save overwrites).

        Resolution mirrors export_chart_json.load_chart (export_chart_json.py:153)
        — match by ``id`` first (stable), else the first record whose ``name``
        equals ``name``. Reads via the canonical chartfile.read_jsonl; the
        record→form mapping is record_to_editor_fields (the inverse of the build
        path). Raises ValueError if no record matches.
        """
        path = self._resolve_collection_path(collection)
        with self._lock:
            records = chartfile.read_jsonl(str(path))
        match = None
        if record_id:
            for rec in records:
                if rec.get("id", "") == record_id:
                    match = rec
                    break
        if match is None and name:
            for rec in records:
                if rec.get("name") == name:
                    match = rec
                    break
        if match is None:
            raise ValueError(f"chart record {record_id or name!r} not found in {path}")
        # Embedded JSONL/HOR notes are migration input only.  Lift them once,
        # scrub the stored record, then seed the editor from the canonical
        # Markdown sidecar used by NotesPanel.
        legacy_notes = str(match.get("notes") or "")
        notes_service.lift_legacy_record_notes(match)
        if legacy_notes:
            with self._lock:
                chartfile.update_jsonl(match, str(path))
        fields = record_to_editor_fields(match)
        fields["notes"] = str(notes_service.read_note_state(
            str(match.get("name") or ""),
            record_id=str(match.get("id") or "").strip() or None,
        ).get("content") or "")
        return {"fields": fields, "collection": str(path)}

    # -- place resolution -------------------------------------------------
    def resolve_place_name(self, fields: dict[str, Any]) -> str:
        """Manual coordinate edits infer a label; explicit names remain owned by the user."""
        name = str(fields.get("place") or "")
        if name.strip() or not fields.get("inferPlace"):
            return name
        lon, lat = _editor_coordinates(fields)
        return self.place_at(lon, lat)["name"]

    def resolve_place(self, query: str, max_rows: int = 10, *, coordinates_only: bool = False) -> list[dict]:
        """Coordinate or Geonames candidates, returned already in editor-form-field shape
        — the daemon splits coordinates and clamps altitude so the skin only
        assigns the fields. Place names are preserved in full.

        Each candidate carries:
          name (the full persisted place value), lonDeg/lonMin/lonSec/east,
          latDeg/latMin/latSec/north, the full-precision signed decimals lat/lon,
          altitude (≥0), plus/zoneHour/zoneMin (GMT offset), tzid, and
          display-only label/countryName for the picker list.
        The DMS split uses chartfile._decimal_to_dms (sign→E/W·N/S), matching the
        record→form path; the signed decimals carry geonames' native precision so
        a search-pick reconstructs to the same chart as a map-pick.
        """
        query = (query or "").strip()
        try:
            point = parse_coordinate_pair(query)
        except ValueError:
            return []
        if point is not None:
            return [self.coordinate_place(query, point)]
        if coordinates_only or len(query) < 3:
            return []
        langid = int(getattr(self._opts, "langid", 0) or 0)
        geo = geonames.Geonames(query, max_rows, langid)
        if not geo.get_location_info() or not geo.li:
            return []
        out: list[dict] = []
        for item in geo.li:
            out.append(self._candidate_from_geo(item))
        return out

    def coordinate_place(self, query: str, point: tuple[float, float]) -> dict:
        candidate = self.place_at(*point, query, normalize=False)
        return {**candidate, "isCoordinate": True}

    def place_at(self, lon: float, lat: float, name: str = "", *, normalize: bool = True) -> dict:
        """One form-shaped candidate for an exact point (an address or map pick
        from the type-ahead place search). Same shape and timezone path as
        ``resolve_place``; the supplied name is kept in full. Country and
        altitude come from the offline nearest city, altitude only when that
        city lies within ~10 km of the point (else 0, like a map pick)."""
        if normalize:
            lon = ((float(lon) + 180.0) % 360.0) - 180.0
            lat = max(-89.999, min(89.999, float(lat)))
        try:
            import localcities  # wx-free; offline DB
            near = localcities.nearest(lon, lat)
        except Exception:
            near = None
        country_code = ""
        country_name = ""
        altitude = None
        fallback_name = ""
        if near is not None:
            fallback_name = str(near[geonames.Geonames.NAME] or "")
            country_code = str(near[geonames.Geonames.COUNTRYCODE] or "")
            country_name = str(near[geonames.Geonames.COUNTRYNAME] or "")
            near_lon = float(near[geonames.Geonames.LON])
            near_lat = float(near[geonames.Geonames.LAT])
            if abs(near_lon - lon) <= 0.1 and abs(near_lat - lat) <= 0.1:
                altitude = near[geonames.Geonames.ALTITUDE]
        label = (name or "").strip() or fallback_name
        if not label:
            label = "%.4f°, %.4f°" % (lat, lon)
        item = (label, lon, lat, country_code, country_name, altitude, None, "", "")
        return self._candidate_from_geo(item)

    @staticmethod
    def _candidate_from_geo(item) -> dict:
        """A single geonames row → editor-form fields (DMS split + direction +
        full name + alt≥0 + GMT offset)."""
        raw_name = item[geonames.Geonames.NAME] or ""

        # Longitude → deg/min/sec + E/W. _dms_display gives the same integer
        # DMS view the record→form path uses, so a search-pick and an
        # edit-existing-chart show identical DMS for the same coordinate; the
        # authoritative full-precision value rides in the signed decimals below.
        lon = item[geonames.Geonames.LON]
        east = lon >= 0.0
        lon_d, lon_m, lon_s = _dms_display(lon)

        # Latitude → deg/min/sec + N/S.
        lat = item[geonames.Geonames.LAT]
        north = lat >= 0.0
        lat_d, lat_m, lat_s = _dms_display(lat)

        # Altitude: clamp to ≥0, else 0 (the dialog's alt='0' fallback).
        alt_raw = item[geonames.Geonames.ALTITUDE]
        altitude = int(alt_raw) if (alt_raw is not None and int(alt_raw) >= 0) else 0

        # Timezone id (best effort) for the auto-DST/TZ path.
        try:
            tzid = geonames.Geonames.get_timezone_name(lon, lat)
        except Exception:
            tzid = None

        # GMT standard offset → plus / hour / minute (decToDeg parity with the
        # dialog's fetch.apply: h = int(|off|), m = round(frac*60)).
        gmt = item[geonames.Geonames.GMTOFFS]
        plus = True
        zone_hour = 0
        zone_min = 0
        if gmt is not None:
            off = float(gmt)
            plus = off >= 0
            v = abs(off)
            zone_hour = int(v)
            zone_min = int(round((v - zone_hour) * 60.0))

        country_name = (
            item[geonames.Geonames.COUNTRYNAME]
            if len(item) > geonames.Geonames.COUNTRYNAME
            else ""
        )
        country_code = (
            item[geonames.Geonames.COUNTRYCODE]
            if len(item) > geonames.Geonames.COUNTRYCODE
            else ""
        )

        return {
            # form fields — assigned verbatim by the skin
            "name": raw_name,
            "lonDeg": lon_d,
            "lonMin": lon_m,
            "lonSec": lon_s,
            "east": east,
            "latDeg": lat_d,
            "latMin": lat_m,
            "latSec": lat_s,
            "north": north,
            # Full-precision signed decimals (geonames' native resolution) so a
            # search-pick lands at the same accuracy as a map-pick — the form
            # forwards these and editor_fields_to_record prefers them over DMS.
            "lat": round(float(lat), 6),
            "lon": round(float(lon), 6),
            "altitude": altitude,
            "plus": plus,
            "zoneHour": zone_hour,
            "zoneMin": zone_min,
            "tzid": tzid or "",
            # display-only metadata for the candidate picker
            "label": raw_name,
            "countryCode": country_code,
            "countryName": country_name,
        }

    # -- editor meta (enums + defaults) -----------------------------------
    def editor_meta(self) -> dict:
        """Enum catalogs + canonical editor defaults so the skin renders the form
        without hardcoding option lists or seeding from the browser clock.

        Enums come from mtexts.{typeList,calList,zoneList}, keyed by the
        canonical schema-v1 strings (chartfile's maps). Identity and time come
        from the engine clock; place and zone from Aries' saved Default
        Location. The daemon owns both, never the browser clock.
        """
        chart_types = [
            {"value": chartfile._HTYPE_TO_STR[i], "label": label}
            for i, label in enumerate(mtexts.typeList)
            if i in chartfile._HTYPE_TO_STR
        ]
        calendars = [
            {"value": chartfile._CAL_TO_STR[i], "label": label}
            for i, label in enumerate(mtexts.calList)
            if i in chartfile._CAL_TO_STR
        ]
        zone_types = [
            {"value": chartfile._ZT_TO_STR[i], "label": label}
            for i, label in enumerate(mtexts.zoneList)
            if i in chartfile._ZT_TO_STR
        ]

        now = datetime.datetime.now()
        defaults = {
            "name": "",
            "male": True,
            "type": chartfile._HTYPE_TO_STR[chart.Chart.RADIX],
            "bc": False,
            "year": now.year,
            "month": now.month,
            "day": now.day,
            "hour": now.hour,
            "minute": now.minute,
            "second": now.second,
            "lonDeg": 0,
            "lonMin": 0,
            "lonSec": 0,
            "east": True,
            "latDeg": 0,
            "latMin": 0,
            "latSec": 0,
            "north": True,
            "place": "",
            "cal": chartfile._CAL_TO_STR[chart.Time.GREGORIAN],
            "zt": chartfile._ZT_TO_STR[chart.Time.ZONE],
            "plus": True,
            "zoneHour": 1,
            "zoneMin": 0,
            "daylightSaving": False,
            "tzauto": True,
            "tzid": "",
            "altitude": 100,
            "timeUnknown": False,
            "notes": "",
        }
        defaults.update(self._default_location_fields(now))
        return {
            "chartTypes": chart_types,
            "calendars": calendars,
            "zoneTypes": zone_types,
            "calendarAutoPolicy": {
                "cutover": {
                    "year": calendar_policy.GREGORIAN_CUTOVER[0],
                    "month": calendar_policy.GREGORIAN_CUTOVER[1],
                    "day": calendar_policy.GREGORIAN_CUTOVER[2],
                },
                "before": calendar_policy.CALENDAR_JULIAN,
                "from": calendar_policy.CALENDAR_GREGORIAN,
            },
            "defaults": defaults,
        }

    # -- save -------------------------------------------------------------
    def save_chart(self, collection: Optional[str], record_or_fields: dict[str, Any]) -> dict:
        """Upsert a chart record into a .jsonl collection via the canonical
        chartfile.update_jsonl writer (matched by id, appended if new)."""
        # Accept either a finished schema-v1 record or raw editor fields.
        if record_or_fields.get("v") == 1 and "date" in record_or_fields and "time" in record_or_fields:
            record = dict(record_or_fields)
            if not record.get("id"):
                record["id"] = str(uuid.uuid4())
        else:
            record = editor_fields_to_record(
                self._new_chart_fields_with_default_location(record_or_fields),
            )
        markdown = str(record.get("notes") or "")
        record["notes"] = ""
        path = self._resolve_collection_path(collection)
        path.parent.mkdir(parents=True, exist_ok=True)
        with self._lock:
            self._reject_duplicate_name(path, record)
            chartfile.update_jsonl(record, str(path))
            record_index = self._record_index_by_id(path, str(record.get("id", "") or ""))
        notes_service.write_note_state(
            str(record.get("name") or ""),
            markdown,
            record_id=str(record.get("id") or "").strip() or None,
        )
        return {
            "ok": True,
            "id": record["id"],
            "collection": str(path),
            "recordIndex": record_index,
        }

    @staticmethod
    def _normalized_name(value: Any) -> str:
        return str(value or "").strip().casefold()

    def _reject_duplicate_name(self, path: Path, record: dict[str, Any]) -> None:
        name = self._normalized_name(record.get("name"))
        if not name or not path.exists():
            return
        record_id = str(record.get("id", "") or "")
        for existing in chartfile.read_jsonl(str(path)):
            if record_id and str(existing.get("id", "") or "") == record_id:
                continue
            if self._normalized_name(existing.get("name")) == name:
                display_name = str(record.get("name", "") or "").strip()
                raise ValueError(
                    f'A chart named "{display_name}" already exists in {path.name}.'
                )

    @staticmethod
    def _record_index_by_id(path: Path, record_id: str) -> int | None:
        if not record_id:
            return None
        try:
            records = chartfile.read_jsonl(str(path))
        except Exception:
            return None
        for idx, existing in enumerate(records):
            if str(existing.get("id", "") or "") == record_id:
                return idx
        return None

    # -- collections ------------------------------------------------------
    def list_collections(self) -> list[dict]:
        """The .jsonl chart collections available — the default Hors source plus
        any sibling .jsonl files in the same directory, each with an entry
        count from chartfile.read_jsonl_summaries."""
        hors_dir = self._hors_dir()
        seen: set[str] = set()
        out: list[dict] = []
        candidates: list[Path] = []
        default = self._default_collection()
        if default.exists():
            candidates.append(default)
        if hors_dir.exists():
            candidates.extend(sorted(hors_dir.glob("*.jsonl")))
        parents = collection_tree.read_parents(hors_dir)
        for path in candidates:
            key = str(path.resolve())
            if key in seen:
                continue
            seen.add(key)
            try:
                count = len(chartfile.read_jsonl_summaries(str(path)))
            except Exception:
                count = 0
            out.append({
                "path": str(path),
                "name": path.stem,
                "count": count,
                "isDefault": path.resolve() == default.resolve(),
                "parentPath": (
                    str(hors_dir / parents[path.name])
                    if path.parent.resolve() == hors_dir.resolve() and path.name in parents
                    else None
                ),
            })
        return out


editor_service = EditorService()
