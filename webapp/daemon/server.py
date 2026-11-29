# SPDX-FileCopyrightText: Morinus contributors
# SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
# SPDX-License-Identifier: GPL-3.0-or-later
# Modified for Aries in 2026 by Max Lange.

from __future__ import annotations

import base64
import gc
import hashlib
import json
import logging
import math
import os
import re
import struct
import sys
import threading
import time
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path, PurePosixPath
from typing import Any, Literal, Optional


def _daemon_base_dir() -> Path:
    override = os.environ.get("ARIES_DAEMON_BASE_DIR", "").strip()
    if override:
        return Path(override)
    if getattr(sys, "frozen", False):
        mei = getattr(sys, "_MEIPASS", None)
        if mei:
            return Path(mei)
    return Path(__file__).resolve().parents[2]


REPO_ROOT = _daemon_base_dir()
RES_DIR = REPO_ROOT / "Res"
os.environ.setdefault("ARIES_DAEMON_BASE_DIR", str(REPO_ROOT))

import astrology
import build_info
import eclipsepath
import mtexts

from fastapi import Body, FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.encoders import jsonable_encoder
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, HTMLResponse, PlainTextResponse

from pydantic import BaseModel, Field

from .interactive_qos import user_initiated
from .request_cancel import CANCELLED_STATUS_CODE, RequestCancelled, run_until_disconnected

try:  # Optional fast encoder; the standard library keeps every runtime working.
    import orjson
except ImportError:  # pragma: no cover - depends on the installed runtime
    orjson = None

FIND_TRANSITS_TECHNIQUES = ("transits",)


def _encoded_json_response(content: Any) -> Response:
    """Encode a hot-path payload once, skipping FastAPI's response validation
    and recursive ``jsonable_encoder`` copy. Types JSON cannot encode natively
    still fall back to ``jsonable_encoder``."""
    if orjson is not None:
        body = orjson.dumps(
            content,
            default=jsonable_encoder,
            option=orjson.OPT_NON_STR_KEYS | orjson.OPT_SERIALIZE_NUMPY,
        )
    else:
        body = json.dumps(
            content,
            ensure_ascii=False,
            allow_nan=False,
            separators=(",", ":"),
            default=jsonable_encoder,
        ).encode("utf-8")
    return Response(content=body, media_type="application/json")

_transit_search_service = None
_tables_service = None
_temporal_map_service = None
_aspect_list_service = None
_style_font_store = None
_style_font_store_directory = None
_style_font_store_lock = threading.Lock()


class _LazyDaemonService:
    def __init__(self, loader):
        object.__setattr__(self, "_loader", loader)
        object.__setattr__(self, "_service", None)
        object.__setattr__(self, "_lock", threading.Lock())

    def _get(self):
        service = object.__getattribute__(self, "_service")
        if service is not None:
            return service
        with object.__getattribute__(self, "_lock"):
            service = object.__getattribute__(self, "_service")
            if service is None:
                service = object.__getattribute__(self, "_loader")()
                object.__setattr__(self, "_service", service)
            return service

    def __getattr__(self, name):
        return getattr(self._get(), name)

    def __setattr__(self, name, value):
        if name.startswith("_"):
            object.__setattr__(self, name, value)
            return
        setattr(self._get(), name, value)

    def __delattr__(self, name):
        if name.startswith("_"):
            object.__delattr__(self, name)
            return
        delattr(self._get(), name)


def _load_about_service():
    from .about_service import about_service as service

    return service


def _load_ascensional_service():
    from .ascensional_service import ascensional_service as service

    return service


def _load_astrocart_service():
    from .astrocart_service import astrocart_service as service

    return service


def _load_astrolog_sphere_service():
    from .astrolog_sphere_service import astrolog_sphere_service as service

    return service


def _load_astrolabe_service():
    from .astrolabe_service import astrolabe_service as service

    return service


def _load_chart_picker_service():
    from .chart_picker_service import chart_picker_service as service

    return service


def _load_chart_snapshot_service():
    from .chart_service import chart_snapshot_service as service

    return service


def list_chart_names(source: Optional[str] = None):
    from .chart_service import list_chart_names as service

    return service(source)


def _load_circumambulation_service():
    from .directions_service import circumambulation_service as service

    return service


def _load_corpus_packs_service():
    from .corpus_packs_service import corpus_packs_service as service

    return service


def _load_directions_service():
    from .directions_service import directions_service as service

    return service


def _load_editor_service():
    from .editor_service import editor_service as service

    return service


def _load_ephemeris_service():
    from .ephemeris_service import ephemeris_service as service

    return service


def _load_inspector_service():
    from .inspector_service import inspector_service as service

    return service


def _load_inspector_zone_b_service():
    from .inspector_zone_b_service import inspector_zone_b_service as service

    return service


def _load_io_service():
    from .io_service import io_service as service

    return service


def _load_poster_export_service():
    from .poster_export_service import poster_export_service as service

    return service


def _load_manifest_service():
    from .manifest_service import manifest_service as service

    return service


def _load_mundane_chart_service():
    from .mundane_chart_service import mundane_chart_service as service

    return service


def _load_notes_service():
    import webapp.daemon.notes_service as service

    return service


def read_note_state(*args, **kwargs):
    return notes_service.read_note_state(*args, **kwargs)


def write_note_state(*args, **kwargs):
    return notes_service.write_note_state(*args, **kwargs)


def commit_scratch_note(*args, **kwargs):
    return notes_service.commit_scratch_note(*args, **kwargs)


def discard_scratch_note(*args, **kwargs):
    return notes_service.discard_scratch_note(*args, **kwargs)


def _load_options_service():
    from .options_service import options_service as service

    return service


def _load_secondary_directions_service():
    from .directions_service import secondary_directions_service as service

    return service


def _load_supplementary_service():
    from .supplementary_service import supplementary_service as service

    return service


def _load_synodic_service():
    from .synodic_service import synodic_service as service

    return service


def _load_style_draft_service():
    from .style_draft_service import style_draft_service as service

    try:
        options_directory = str(
            getattr(options_service.options, "optsdirtxt", "") or ""
        ).strip()
        if options_directory:
            service.configure_directory(options_directory)
            service.migrate_wheel_geometry(
                lambda profile, source_id: options_service.migrate_wheel_profile(
                    profile, source_id=source_id,
                )
            )
    except Exception:
        # Recovery is optional at boot. The live editor remains usable even
        # when its idle-time journal cannot reach the options directory.
        logging.getLogger(__name__).exception(
            "could not configure Style Lab draft recovery"
        )
    return service


def _supplementary_kinds() -> set[str]:
    from .supplementary_service import SUPPLEMENTARY_KINDS

    return set(SUPPLEMENTARY_KINDS)


def _load_table_export_service():
    from .table_export_service import table_export_service as service

    return service


def _load_workspace_service():
    from .workspace_service import workspace_service as service

    return service


def _load_spotlight_service():
    from .spotlight_service import spotlight_service as service

    return service


about_service = _LazyDaemonService(_load_about_service)
ascensional_service = _LazyDaemonService(_load_ascensional_service)
astrocart_service = _LazyDaemonService(_load_astrocart_service)
astrolog_sphere_service = _LazyDaemonService(_load_astrolog_sphere_service)
astrolabe_service = _LazyDaemonService(_load_astrolabe_service)
chart_picker_service = _LazyDaemonService(_load_chart_picker_service)
chart_snapshot_service = _LazyDaemonService(_load_chart_snapshot_service)
circumambulation_service = _LazyDaemonService(_load_circumambulation_service)
corpus_packs_service = _LazyDaemonService(_load_corpus_packs_service)
directions_service = _LazyDaemonService(_load_directions_service)
editor_service = _LazyDaemonService(_load_editor_service)
ephemeris_service = _LazyDaemonService(_load_ephemeris_service)
inspector_service = _LazyDaemonService(_load_inspector_service)
inspector_zone_b_service = _LazyDaemonService(_load_inspector_zone_b_service)
io_service = _LazyDaemonService(_load_io_service)
poster_export_service = _LazyDaemonService(_load_poster_export_service)
manifest_service = _LazyDaemonService(_load_manifest_service)
mundane_chart_service = _LazyDaemonService(_load_mundane_chart_service)
notes_service = _LazyDaemonService(_load_notes_service)
options_service = _LazyDaemonService(_load_options_service)
secondary_directions_service = _LazyDaemonService(_load_secondary_directions_service)
supplementary_service = _LazyDaemonService(_load_supplementary_service)
synodic_service = _LazyDaemonService(_load_synodic_service)
style_draft_service = _LazyDaemonService(_load_style_draft_service)
table_export_service = _LazyDaemonService(_load_table_export_service)
workspace_service = _LazyDaemonService(_load_workspace_service)
spotlight_service = _LazyDaemonService(_load_spotlight_service)


def transit_search_service():
    global _transit_search_service
    if _transit_search_service is None:
        from .search_service import transit_search_service as service

        _transit_search_service = service
    return _transit_search_service


def _transit_search_service_instance():
    service = transit_search_service
    return service() if callable(service) else service


def tables_service():
    global _tables_service
    if _tables_service is None:
        from .tables_service import tables_service as service

        _tables_service = service
    return _tables_service


def temporal_map_service():
    global _temporal_map_service
    if _temporal_map_service is None:
        from .temporal_map_service import temporal_map_service as service

        _temporal_map_service = service
    return _temporal_map_service


def aspect_list_service():
    global _aspect_list_service
    if _aspect_list_service is None:
        from .aspect_list_service import aspect_list_payload as service

        _aspect_list_service = service
    return _aspect_list_service


def style_font_store():
    """Return the font store for the current daemon options directory."""
    global _style_font_store, _style_font_store_directory
    from .style_font_service import StyleFontError, StyleFontStore

    options_directory = str(getattr(options_service.options, "optsdirtxt", "") or "").strip()
    if not options_directory:
        raise StyleFontError("options directory is unavailable")
    if _style_font_store is not None and _style_font_store_directory == options_directory:
        return _style_font_store
    with _style_font_store_lock:
        if _style_font_store is None or _style_font_store_directory != options_directory:
            _style_font_store = StyleFontStore(options_directory, REPO_ROOT)
            _style_font_store_directory = options_directory
        return _style_font_store


@asynccontextmanager
async def _daemon_lifespan(asgi_app: FastAPI):
    from .native_ipc import start_native_ipc_server

    native_ipc = await start_native_ipc_server(asgi_app)
    # Full garbage collections only while idle (gc_policy).
    from . import gc_policy

    gc_policy.install()
    try:
        yield
    finally:
        try:
            drafts = style_draft_service
            if isinstance(drafts, _LazyDaemonService):
                drafts = object.__getattribute__(drafts, "_service")
            if drafts is not None:
                drafts.flush_persistence()
        except Exception:
            # Shutdown recovery is best-effort and must not hold the native
            # process open if the options directory has become unavailable.
            logging.getLogger(__name__).exception(
                "could not flush Style Lab draft recovery during shutdown"
            )
        if native_ipc is not None:
            await native_ipc.stop()


app = FastAPI(title="Aries Web Daemon", lifespan=_daemon_lifespan)


_TAURI_CORS_ORIGINS = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
]

_DEV_CORS_ORIGINS = [
    "http://127.0.0.1:3000",
    "http://localhost:3000",
    "http://127.0.0.1:3010",
    "http://localhost:3010",
    *_TAURI_CORS_ORIGINS,
]


def _daemon_token() -> str:
    return os.environ.get("ARIES_DAEMON_TOKEN", "").strip()


def _cors_origins() -> list[str]:
    override = os.environ.get("ARIES_DAEMON_CORS_ORIGINS", "").strip()
    if override:
        return [origin.strip() for origin in override.split(",") if origin.strip()]
    if _daemon_token():
        return list(_TAURI_CORS_ORIGINS)
    return list(_DEV_CORS_ORIGINS)


app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins(),
    # Style profiles are daemon-owned CRUD data. Their DELETE endpoint is used
    # from the Tauri/WebView origin, so it must survive the browser preflight
    # just like the existing GET/POST options routes.
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type", "If-Match", "X-Aries-Token"],
    expose_headers=["ETag"],
)


def _request_token(request: Request) -> str:
    return request.headers.get("X-Aries-Token", "").strip() or request.query_params.get("token", "").strip()


def _websocket_token(websocket: WebSocket) -> str:
    return websocket.headers.get("X-Aries-Token", "").strip() or websocket.query_params.get("token", "").strip()


from . import gc_policy  # noqa: E402


class _RequireDaemonToken:
    """Gate ``/api/`` on the daemon token.

    A plain ASGI middleware rather than ``@app.middleware("http")``: Starlette's
    BaseHTTPMiddleware hides client disconnects from endpoints, so abandoned
    list requests could never stop (``request_cancel``).
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        request = Request(scope)
        token = _daemon_token()
        response = None
        if (
            token
            and request.method != "OPTIONS"
            and request.url.path.startswith("/api/")
            and _request_token(request) != token
        ):
            response = PlainTextResponse("unauthorized", status_code=401)
        if response is not None:
            await response(scope, receive, send)
            return
        # The idle garbage collector (gc_policy) waits for requests to finish.
        gc_policy.request_started()
        try:
            await self.app(scope, receive, send)
        finally:
            gc_policy.request_finished()


app.add_middleware(_RequireDaemonToken)


_RES_ROOT_ALLOWLIST = {
    "Morinus.ttf",
}

_RES_ASTROCART_ALLOWLIST = {
    "astrocart/map.html",
    "astrocart/ruler.js",
    "astrocart/ruler-geometry.js",
    "astrocart/curve-geometry.js",
    "astrocart/curve-worker.js",
    "astrocart/curve-refinement.js",
    "astrocart/vendor/geographiclib-geodesic.js",
    "astrocart/capitals.geojson",
    "astrocart/places.geojson",
    "astrocart/natural-earth-admin0-110m.geojson",
    "astrocart/vendor/maplibre-gl.css",
    "astrocart/vendor/maplibre-gl.js",
    "astrocart/vendor/pmtiles.js",
}

# Bundled MapLibre glyph ranges (scripts/fonts/build_astrocart_glyphs.py).
_ASTROCART_GLYPH_STACKS = frozenset({"Noto Sans Regular", "Noto Sans Bold", "Noto Sans Italic"})
_ASTROCART_GLYPH_RANGE = re.compile(r"astrocart/fonts/(?P<stack>[^/]+)/(?P<start>\d+)-(?P<end>\d+)\.pbf")

_RES_NOTES_ALLOWLIST = {
    "notes/index.html",
    "notes/assets/editor.css",
    "notes/assets/editor.js",
}

def _allowed_res_resource(resource_path: str) -> Optional[Path]:
    """Serve only the daemon-hosted assets the web shell actually loads.

    The old StaticFiles mount exposed the whole bundled Res tree, including
    factory option files and database artifacts. Astrocart and the notes editor
    need only small static surfaces, so keep that public surface explicit.
    """
    rel = PurePosixPath(resource_path)
    if rel.is_absolute() or any(part in {"", ".", ".."} for part in rel.parts):
        return None
    if any(part.startswith(".") for part in rel.parts):
        return None
    normalized = rel.as_posix()
    if normalized in _RES_ROOT_ALLOWLIST:
        pass
    elif normalized in _RES_ASTROCART_ALLOWLIST:
        pass
    elif normalized in _RES_NOTES_ALLOWLIST:
        pass
    else:
        return None

    path = (RES_DIR / Path(*rel.parts)).resolve()
    try:
        path.relative_to(RES_DIR.resolve())
    except ValueError:
        return None
    return path if path.is_file() else None


@lru_cache(maxsize=1)
def _astrocart_revision_for_files(files: tuple) -> str:
    digest = hashlib.sha256()
    for name, _mtime, _size in files:
        path = Path(name)
        digest.update(path.name.encode())
        digest.update(path.read_bytes())
    return digest.hexdigest()[:20]


def _astrocart_asset_revision() -> str:
    # Only map startup/metadata requests touch disk; gestures never do.
    files = []
    for resource in sorted(_RES_ASTROCART_ALLOWLIST):
        path = RES_DIR / resource
        if path.suffix in {".html", ".js", ".css"} and path.is_file():
            stat = path.stat()
            files.append((str(path), stat.st_mtime_ns, stat.st_size))
    return _astrocart_revision_for_files(tuple(files))


def _astrocart_glyph_range(resource_path: str) -> Optional[Response]:
    """Serve one offline-map glyph range, empty when the faces lack it.

    MapLibre drops every label in a tile when any glyph range it needs fails,
    so a range the bundled Noto Sans faces do not cover (Arabic, CJK, ...)
    answers with a valid, glyph-free fontstack rather than a 404.
    """
    match = _ASTROCART_GLYPH_RANGE.fullmatch(resource_path)
    if not match or match["stack"] not in _ASTROCART_GLYPH_STACKS:
        return None
    start, end = int(match["start"]), int(match["end"])
    if start % 256 or end != start + 255 or end > 0x10FFFF:
        return None
    headers = {"Cache-Control": "no-cache"}
    path = RES_DIR / "astrocart" / "fonts" / match["stack"] / f"{start}-{end}.pbf"
    if path.is_file():
        return FileResponse(path, media_type="application/x-protobuf", headers=headers)
    name = match["stack"].encode()
    glyph_range = f"{start}-{end}".encode()
    stack = b"\x0a" + bytes([len(name)]) + name + b"\x12" + bytes([len(glyph_range)]) + glyph_range
    return Response(b"\x0a" + bytes([len(stack)]) + stack, media_type="application/x-protobuf", headers=headers)


@app.get("/Res/{resource_path:path}")
def res_resource(resource_path: str):
    glyphs = _astrocart_glyph_range(resource_path)
    if glyphs is not None:
        return glyphs
    path = _allowed_res_resource(resource_path)
    if path is None:
        raise HTTPException(status_code=404, detail="resource not found")
    # Unversioned loopback URLs otherwise receive heuristic WKWebView caching
    # across native restarts. Version the complete embedded runtime together.
    if resource_path == "astrocart/map.html":
        revision = _astrocart_asset_revision()
        html = re.sub(
            r'((?:src|href)=")([^"?]+\.(?:js|css))"',
            lambda match: f'{match[1]}{match[2]}?revision={revision}"',
            path.read_text(encoding="utf-8"),
        )
        return HTMLResponse(html, headers={"Cache-Control": "no-cache"})
    return FileResponse(path, headers={"Cache-Control": "no-cache"})


@app.get("/astrocart/basemap.pmtiles")
def astrocart_local_basemap():
    """Stable same-daemon range URL for the installed offline world map.

    The previous metadata URL pointed at a second random loopback port.  That
    port died whenever Tauri restarted its daemon while the frontend kept the
    cached URL.  FileResponse provides byte ranges on the canonical daemon
    origin, so PMTiles remains valid for the whole daemon generation.
    """
    import astrocart_tiles

    path = astrocart_tiles.default_local_pmtiles()
    if not path or not Path(path).is_file():
        raise HTTPException(status_code=404, detail="offline basemap unavailable")
    return FileResponse(
        path,
        media_type="application/vnd.pmtiles",
        headers={"Cache-Control": "private, max-age=3600"},
    )


def _custom_significator_from_query(value: Optional[str]) -> Optional[dict[str, Any]]:
    if not value:
        return None
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="invalid customSignificator") from exc
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=400, detail="invalid customSignificator")
    return parsed


def _options_preview_from_query(value: Optional[str]) -> Optional[dict[str, Any]]:
    if not value:
        return None
    try:
        parsed = json.loads(value)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail="invalid optionsPreview") from exc
    if not isinstance(parsed, dict):
        raise HTTPException(status_code=400, detail="invalid optionsPreview")
    return parsed


def _raise_inspector_lookup_error(exc: ValueError) -> None:
    """Map live-session lookup misses to the inspector's empty-payload contract."""
    message = str(exc)
    raise HTTPException(status_code=404, detail=message) from exc


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/app/splash")
def app_splash() -> dict:
    """Return the startup splash text from the same source as wx MFrame.drawSplash."""
    release_version = (getattr(build_info, "RELEASE_VERSION", "") or "").strip() or "dev"
    beta_build_id = (getattr(build_info, "BETA_BUILD_ID", "") or "").strip()
    subtitle = f"Aries {release_version} (build {beta_build_id})" if beta_build_id else f"Aries {release_version}"
    description = mtexts.txts["Description"] + str(astrology.swe_version())
    return {
        "title": "ARIES",
        "subtitle": subtitle,
        "infoLines": [mtexts.txts["FreeSoft"]] + [line.strip() for line in description.split("\n")],
        "supportUrl": "https://buymeacoffee.com/primum.mobile",
        "supportText": "Support the Development of Aries",
    }


@app.get("/api/charts")
def chart_list(source: Optional[str] = None) -> dict:
    """List chart entries available in the Hors source jsonl."""
    try:
        return {"charts": list_chart_names(source)}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class ChartPickerRenamePayload(BaseModel):
    source: str
    recordIndex: int
    name: str


class ChartPickerDeletePayload(BaseModel):
    rows: list[dict]


class ChartPickerMovePayload(BaseModel):
    rows: list[dict]
    destination: str


class ChartPickerMoveToNewCollectionPayload(BaseModel):
    rows: list[dict]
    name: str


class ChartPickerRenameCollectionPayload(BaseModel):
    source: str
    name: str


class ChartPickerCreateCollectionPayload(BaseModel):
    name: str
    parent: str | None = None


class ChartPickerNestCollectionPayload(BaseModel):
    source: str
    parent: str | None = None


class ChartPickerSearchPayload(BaseModel):
    includeAsteroids: bool = False
    stationWindowDays: float | None = None
    placements: list[dict] = []
    aspects: list[dict] = []


class ChartEventSearchPayload(ChartPickerSearchPayload):
    documentId: str
    nameTagQuery: str = ""
    tagIds: list[str] = []
    tagMatch: str = "any"
    untagged: bool = False
    sort: str = "date"
    descending: bool = False
    offset: int = 0
    limit: int = 8


class SpotlightPreviewPayload(BaseModel):
    text: str = ""


class SpotlightChartSelectionPayload(BaseModel):
    source: str
    recordIndex: int | None = None
    name: str


class SpotlightPlaceSelectionPayload(BaseModel):
    name: str
    lon: float = Field(ge=-180, le=180)
    lat: float = Field(ge=-90, le=90)


class SpotlightExecutePayload(BaseModel):
    text: str = ""
    action: str = "default"
    chart: SpotlightChartSelectionPayload | None = None
    place: SpotlightPlaceSelectionPayload | None = None


class WorkspaceOpenTablePayload(BaseModel):
    parentRadixId: str
    tableId: str
    binding: dict | None = None


class WorkspaceOpenAscensionalTransitsPayload(BaseModel):
    parentRadixId: str
    sourceDocumentId: Optional[str] = None


class WorkspaceAscensionalMethodPayload(BaseModel):
    documentId: str
    applyPrecession: bool


class WorkspaceAscensionalEventPlacePayload(BaseModel):
    documentId: str
    place: dict


class WorkspaceAscensionalEventPlaceFromMapPayload(BaseModel):
    documentId: str
    lon: float
    lat: float
    placeName: str = ""


class WorkspaceRectifyRadixTimePayload(BaseModel):
    docId: str
    deltaSeconds: int


class WorkspaceTableBindingPayload(BaseModel):
    documentId: str
    binding: dict | None = None
    # Optional: a chart-owning document hosting a right-pane table (ZR pane)
    # names the table it is binding; plain table documents omit it.
    tableId: Optional[str] = None


class IoUploadedFile(BaseModel):
    name: str
    dataBase64: str
    relativePath: str | None = None


class IoImportPayload(BaseModel):
    kind: str
    paths: list[str] = Field(default_factory=list)
    files: list[IoUploadedFile] = Field(default_factory=list)
    text: Optional[str] = None
    collection: Optional[str] = None


class IoRenderedExportPayload(BaseModel):
    kind: str
    pngBase64: str
    width: int
    height: int
    title: str | None = None
    documentId: str | None = None
    pageFormat: str | None = None
    pageOrientation: str | None = None
    path: str


class IoRenderedExportBytesPayload(BaseModel):
    kind: str
    pngBase64: str
    width: int
    height: int
    title: str | None = None
    documentId: str | None = None
    pageFormat: str | None = None
    pageOrientation: str | None = None
    filename: str | None = None


class IoPosterBeginPayload(BaseModel):
    sheet: str
    width: int
    height: int


class IoPosterTilePayload(BaseModel):
    jobId: str
    x: int
    y: int
    pngBase64: str


class IoPosterFinishPayload(BaseModel):
    jobId: str
    kind: str
    title: str | None = None
    # Native shells pass the save-dialog path; browser shells omit it and
    # receive the file bytes for a download.
    path: str | None = None
    filename: str | None = None


class IoPosterCancelPayload(BaseModel):
    jobId: str


class IoTextExportPayload(BaseModel):
    path: str
    text: str = ""
    extension: str = "txt"


class TableExportPayload(BaseModel):
    """Structured table/list/pane PDF export."""

    path: str
    title: str = "Table"
    document: dict[str, Any]


class TableExportBytesPayload(BaseModel):
    title: str = "Table"
    filename: str | None = None
    document: dict[str, Any]


class RestoreOpenChartsPayload(BaseModel):
    enabled: bool


@app.get("/api/chart-picker/rows")
def chart_picker_rows() -> dict:
    """Rows for the system-chrome chart picker.

    Oracle: macfiledialog.HoroscopeChoiceDialog. Each row is a JSONL record
    addressed by collection path + record index; the frontend sorts/renders only.
    """
    try:
        return chart_picker_service.rows()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# --- Gesture rehearsal (make frame-rehearsal)
# The command-line script asks for a rehearsal; the module on screen plays it
# and reports its progress here, where the script reads it. Development tool:
# the frontend ignores the event unless the speed log is on.

class FrameRehearsalRequestPayload(BaseModel):
    module: str
    runId: str = Field(min_length=1, max_length=64)
    plan: dict = Field(default_factory=dict)


class FrameRehearsalStatusPayload(BaseModel):
    state: str
    phase: str | None = None
    detail: str | None = None


_FRAME_REHEARSAL_RUNS: dict[str, dict] = {}
_FRAME_REHEARSAL_KEEP = 16


@app.post("/api/dev/frame-rehearsal")
def frame_rehearsal_start(payload: FrameRehearsalRequestPayload) -> dict:
    _FRAME_REHEARSAL_RUNS[payload.runId] = {"state": "sent", "module": payload.module}
    while len(_FRAME_REHEARSAL_RUNS) > _FRAME_REHEARSAL_KEEP:
        _FRAME_REHEARSAL_RUNS.pop(next(iter(_FRAME_REHEARSAL_RUNS)))
    workspace_service.manager.broadcast_threadsafe({
        "type": "dev.frame-rehearsal",
        "module": payload.module,
        "runId": payload.runId,
        "plan": payload.plan,
    })
    return {"ok": True}


@app.post("/api/dev/frame-rehearsal/{run_id}/status")
def frame_rehearsal_status_report(run_id: str, payload: FrameRehearsalStatusPayload) -> dict:
    run = _FRAME_REHEARSAL_RUNS.get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="unknown rehearsal")
    run.update({key: value for key, value in payload.model_dump().items() if value is not None})
    if payload.phase:
        run.setdefault("phases", []).append(payload.phase)
    return {"ok": True}


@app.get("/api/dev/frame-rehearsal/{run_id}")
def frame_rehearsal_status(run_id: str) -> dict:
    run = _FRAME_REHEARSAL_RUNS.get(run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="unknown rehearsal")
    return dict(run)


@app.post("/api/spotlight/preview")
def spotlight_preview(payload: SpotlightPreviewPayload) -> dict:
    """Preview ambient spotlight text without mutating the workspace.

    This is the webapp twin of the wx spotlight parser/matcher path; execution
    remains a later route so typing never opens or changes a chart.
    """
    try:
        return spotlight_service.preview(payload.text)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/spotlight/execute")
def spotlight_execute(payload: SpotlightExecutePayload) -> dict:
    """Execute a confirmed ambient spotlight action.

    Preview is deliberately separate so routine typing never mutates the
    workspace.
    """
    try:
        return spotlight_service.execute(
            payload.text,
            payload.action,
            chart=payload.chart.model_dump() if payload.chart is not None else None,
            place=payload.place.model_dump() if payload.place is not None else None,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/import")
def io_import(payload: IoImportPayload) -> dict:
    """File -> Import backend.

    Tauri/native dialogs supply selected path strings; browser shells supply
    selected file bytes; AAF paste supplies text. The daemon performs all
    HOR/JSONL/SFcht/AAF reads, duplicate checks, conversions, and collection
    writes through the existing Python helpers.
    """
    try:
        return io_service.import_charts(
            kind=payload.kind,
            paths=payload.paths,
            files=[file.model_dump() for file in payload.files],
            text=payload.text,
            collection=payload.collection,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class IoSavePayload(BaseModel):
    documentId: str
    path: Optional[str] = None
    # In-app "Save to Collection" picker: a collection NAME (new or existing) or
    # path; resolved to <charts dir>/<name>.jsonl via the editor's canonical
    # resolver. A .jsonl is a multi-chart collection. Explicit Save As writes a
    # new record id while preserving every other chart in the target collection.
    # Takes precedence over ``path`` when given.
    collection: Optional[str] = None
    # Chart name from the wx-style name prompt (renames the live chart + record
    # before writing). Omit to keep the current name.
    name: Optional[str] = None


@app.post("/api/io/save")
def io_save(payload: IoSavePayload) -> dict:
    """File > Save Horoscope / Save As (DEF-007 core).

    No ``collection``/``path``: upsert into the document's bound collection.
    With ``collection`` (in-app picker, name or path): resolve to a collection
    .jsonl in the charts dir, write a fresh record id, then REBIND the document
    to that copy. ``path`` is the legacy direct-path form. A .jsonl is a
    multi-chart collection; saving never overwrites the others. 400 when the
    document owns no Record."""
    target = payload.path
    if payload.collection:
        target = str(editor_service._resolve_collection_path(payload.collection))
    try:
        return workspace_service.save_document(
            payload.documentId, path=target, name=payload.name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/export-rendered")
def io_export_rendered(payload: IoRenderedExportPayload) -> dict:
    """Write the PNG/PDF painted by the visible production chart renderer."""
    try:
        return io_service.export_rendered_chart(
            kind=payload.kind,
            path=payload.path,
            png_base64=payload.pngBase64,
            width=payload.width,
            height=payload.height,
            title=payload.title,
            document_id=payload.documentId,
            page_format=payload.pageFormat,
            page_orientation=payload.pageOrientation,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class IoLibraryExportPayload(BaseModel):
    # Native shells pass the save-dialog path; browser shells omit it and
    # receive the archive bytes for a download.
    path: Optional[str] = None


@app.post("/api/io/library/export")
def io_library_export(payload: IoLibraryExportPayload) -> dict:
    """Chart library backup: every collection plus notes as one .zip.
    Restore goes through POST /api/io/import with kind="library"."""
    try:
        result = io_service.export_library_bytes()
        data = result.pop("data")
        if payload.path:
            target = Path(payload.path).expanduser()
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)
            result["path"] = str(target)
        else:
            result["dataBase64"] = base64.b64encode(data).decode("ascii")
        return result
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/export-rendered-bytes")
def io_export_rendered_bytes(payload: IoRenderedExportBytesPayload) -> dict:
    try:
        result = io_service.export_rendered_chart_bytes(
            kind=payload.kind,
            png_base64=payload.pngBase64,
            width=payload.width,
            height=payload.height,
            title=payload.title,
            document_id=payload.documentId,
            filename=payload.filename,
            page_format=payload.pageFormat,
            page_orientation=payload.pageOrientation,
        )
        data = result.pop("data")
        result["dataBase64"] = base64.b64encode(data).decode("ascii")
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class IoPosterDashboardPayload(BaseModel):
    documentId: str


@app.post("/api/io/poster/dashboard")
def io_poster_dashboard(payload: IoPosterDashboardPayload) -> dict:
    """Dashboard module data (aspect grid, declination, Moon) for a poster."""
    try:
        return workspace_service.poster_dashboard(payload.documentId)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/poster/begin")
def io_poster_begin(payload: IoPosterBeginPayload) -> dict:
    """Open a poster sheet that the renderer fills tile by tile."""
    try:
        return poster_export_service.begin(
            sheet=payload.sheet,
            width=payload.width,
            height=payload.height,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/poster/tile")
def io_poster_tile(payload: IoPosterTilePayload) -> dict:
    try:
        return poster_export_service.add_tile(
            job_id=payload.jobId, x=payload.x, y=payload.y, png_base64=payload.pngBase64,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/poster/finish")
def io_poster_finish(payload: IoPosterFinishPayload) -> dict:
    try:
        if payload.path:
            return poster_export_service.finish(
                job_id=payload.jobId, kind=payload.kind, path=payload.path, title=payload.title,
            )
        result = poster_export_service.finish_bytes(
            job_id=payload.jobId, kind=payload.kind, title=payload.title, filename=payload.filename,
        )
        data = result.pop("data")
        result["dataBase64"] = base64.b64encode(data).decode("ascii")
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/poster/cancel")
def io_poster_cancel(payload: IoPosterCancelPayload) -> dict:
    return poster_export_service.cancel(job_id=payload.jobId)


@app.post("/api/io/export-text")
def io_export_text(payload: IoTextExportPayload) -> dict:
    try:
        return io_service.export_text_file(
            path=payload.path,
            text=payload.text,
            extension=payload.extension,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/table/export")
def table_export(payload: TableExportPayload) -> dict:
    """Render a selectable scientific PDF from the canonical table snapshot."""
    try:
        return table_export_service.export_table(
            path=payload.path,
            title=payload.title,
            document=payload.document,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/table/export-bytes")
def table_export_bytes(payload: TableExportBytesPayload) -> dict:
    """Browser rendered-table PDF export."""
    try:
        result = table_export_service.export_table_bytes(
            title=payload.title,
            filename=payload.filename,
            document=payload.document,
        )
        data = result.pop("data")
        result["dataBase64"] = base64.b64encode(data).decode("ascii")
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/io/startup")
def io_startup_state() -> dict:
    try:
        return workspace_service.startup_restore_state()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/startup/set-current")
def io_startup_set_current() -> dict:
    try:
        result = workspace_service.set_startup_chart_to_active()
        if not result.get("ok", False) and result.get("requires"):
            raise HTTPException(status_code=409, detail=result)
        return result
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/startup/clear")
def io_startup_clear() -> dict:
    try:
        return workspace_service.clear_startup_chart()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/startup/load")
def io_startup_load() -> dict:
    try:
        return workspace_service._load_startup_chart_if_configured()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/restore-open")
def io_restore_open_set(payload: RestoreOpenChartsPayload) -> dict:
    try:
        return workspace_service.set_restore_open_charts_enabled(payload.enabled)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/io/restore-open/save")
def io_restore_open_save() -> dict:
    try:
        return workspace_service.save_restore_open_charts()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/io/recent-charts")
def io_recent_charts() -> dict:
    """File > Recent Charts MRU for the native menu (morin.py:15716-15738).

    Labels/order are daemon truth (options.recent_chart_refs, cap 24, menu
    shows 12 like wx morin.py:15734); the skin renders verbatim."""
    try:
        return workspace_service.recent_charts()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class RecentChartOpenPayload(BaseModel):
    id: str = ""
    path: str
    chartId: str = ""
    label: str = ""


@app.post("/api/io/recent-charts/open")
def io_recent_charts_open(payload: RecentChartOpenPayload) -> dict:
    """Reopen a recent entry through the canonical workspace open door
    (morin.py:15740-15778). Stale paths remove the entry and 400 with a
    toast-able detail (wx FileHistory removal, morin.py:15710-15714)."""
    try:
        return workspace_service.open_recent_chart(
            recent_id=payload.id,
            path=payload.path,
            chart_id=payload.chartId,
            label=payload.label,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/chart-picker/search-catalog")
def chart_picker_search_catalog() -> dict:
    try:
        return workspace_service.chart_picker_search_catalog()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/chart-picker/workbench")
def chart_picker_workbench() -> dict:
    return chart_picker_service.workbench.get()


@app.patch("/api/chart-picker/workbench")
def chart_picker_update_workbench(payload: dict) -> dict:
    try:
        return chart_picker_service.workbench.update(payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chart-picker/search")
def chart_picker_search(payload: ChartPickerSearchPayload) -> dict:
    try:
        return chart_picker_service.search(payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chart-picker/rename")
def chart_picker_rename(payload: ChartPickerRenamePayload) -> dict:
    try:
        return chart_picker_service.rename(
            source=payload.source,
            record_index=payload.recordIndex,
            name=payload.name,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chart-picker/delete")
def chart_picker_delete(payload: ChartPickerDeletePayload) -> dict:
    try:
        result = chart_picker_service.delete(payload.rows)
        if result.pop("_collectionsChanged", False):
            _broadcast_collections_changed()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chart-picker/move")
def chart_picker_move(payload: ChartPickerMovePayload) -> dict:
    try:
        result = chart_picker_service.move(payload.rows, payload.destination)
        moves = result.pop("_moves", [])
        if moves:
            workspace_service.rebind_moved_chart_records(moves)
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chart-picker/collections/move-to-new")
def chart_picker_move_to_new_collection(
    payload: ChartPickerMoveToNewCollectionPayload,
) -> dict:
    try:
        result = chart_picker_service.move_to_new_collection(payload.rows, payload.name)
        moves = result.pop("_moves", [])
        if moves:
            workspace_service.rebind_moved_chart_records(moves)
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chart-picker/collections/create")
def chart_picker_create_collection(payload: ChartPickerCreateCollectionPayload) -> dict:
    try:
        result = chart_picker_service.create_collection(payload.name, payload.parent)
        _broadcast_collections_changed()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/chart-picker/collections/nest")
def chart_picker_nest_collection(payload: ChartPickerNestCollectionPayload) -> dict:
    try:
        chart_picker_service.nest_collection(source=payload.source, parent=payload.parent)
        _broadcast_collections_changed()
        return {"ok": True, "collections": editor_service.list_collections()}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _broadcast_collections_changed() -> None:
    try:
        workspace_service.manager.broadcast_threadsafe({"type": "library.collections.changed"})
    except Exception:
        pass


@app.post("/api/chart-picker/collections/rename")
def chart_picker_rename_collection(payload: ChartPickerRenameCollectionPayload) -> dict:
    try:
        result = chart_picker_service.rename_collection(
            source=payload.source,
            name=payload.name,
        )
        moves = result.pop("_moves", [])
        if moves:
            workspace_service.rebind_moved_chart_records(moves)
        _broadcast_collections_changed()
        return result
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/chart")
def chart_snapshot(
    source: Optional[str] = None,
    name: str = "Morinus",
    record_index: Optional[int] = Query(default=None, alias="recordIndex"),
    comparison_name: Optional[str] = Query(default=None, alias="comparisonName"),
    comparison_record_index: Optional[int] = Query(default=None, alias="comparisonRecordIndex"),
    radix_name: Optional[str] = Query(default=None, alias="radixName"),
    radix_record_index: Optional[int] = Query(default=None, alias="radixRecordIndex"),
    anchor_name: Optional[str] = Query(default=None, alias="anchorName"),
    anchor_record_index: Optional[int] = Query(default=None, alias="anchorRecordIndex"),
    overlay_render_mode: str = Query(default="full", alias="overlayRenderMode"),
) -> dict:
    try:
        return chart_snapshot_service.snapshot(
            source=source,
            name=name,
            record_index=record_index,
            comparison_name=comparison_name,
            comparison_record_index=comparison_record_index,
            radix_name=radix_name,
            radix_record_index=radix_record_index,
            anchor_name=anchor_name,
            anchor_record_index=anchor_record_index,
            overlay_render_mode=overlay_render_mode,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# Dead first-generation endpoints removed 2026-06-11 (zero frontend call sites):
# GET /api/chart/here-now            -> POST /api/workspace/open-here-now
# POST /api/chart/supplementary/step -> POST /api/workspace/navigate-key
# GET /api/chart/synastry            -> workspace open + chart-picker window
# POST /api/ascensional/snap         -> snap logic inside navigate-key


@app.get("/api/chart/supplementary")
def chart_supplementary(
    kind: str,
    name: str = "Morinus",
    source: Optional[str] = None,
    when: Optional[str] = Query(default=None, description="ISO datetime; defaults to now"),
    planet_type: Optional[int] = Query(default=None, alias="planetType"),
    binding: Optional[str] = Query(default=None, description="JSON SupplementaryBinding payload"),
) -> dict:
    supplementary_kinds = _supplementary_kinds()
    if kind not in supplementary_kinds:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported supplementary kind: {kind!r}. Allowed: {sorted(supplementary_kinds)}",
        )
    try:
        binding_payload = json.loads(binding) if binding else None
        return supplementary_service.snapshot(
            source=source,
            source_name=name,
            kind=kind,
            when_iso=when,
            binding_payload=binding_payload,
            planet_type=planet_type,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ascensional/snapshot")
def ascensional_snapshot(
    name: str = "Morinus",
    source: Optional[str] = None,
    document_id: Optional[str] = Query(default=None, alias="documentId"),
    record_index: Optional[int] = Query(default=None, alias="recordIndex"),
    event_jd: Optional[float] = Query(default=None, alias="eventJd"),
    when: Optional[str] = Query(default=None, description="Local wall-clock ISO datetime; defaults to now when eventJd is omitted"),
    place: Optional[str] = Query(default=None, description="JSON place override payload"),
    filter_to_active_moment: bool = Query(default=True, alias="filterToActiveMoment"),
    apply_precession: bool = Query(default=True, alias="applyPrecession"),
    include_near_misses: bool = Query(default=True, alias="includeNearMisses"),
    near_miss_max_orb_arcmin: float = Query(default=90.0, alias="nearMissMaxOrbArcmin"),
) -> dict:
    try:
        place_payload = json.loads(place) if place else None
        return ascensional_service.snapshot(
            source=source,
            name=name,
            document_id=document_id,
            record_index=record_index,
            event_jd=event_jd,
            when_iso=when,
            place_payload=place_payload,
            filter_to_active_moment=filter_to_active_moment,
            apply_precession=apply_precession,
            include_near_misses=include_near_misses,
            near_miss_max_orb_arcmin=near_miss_max_orb_arcmin,
        )
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid place JSON: {exc}") from exc
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Primary Directions list + directions-to-solar-revolution — canonical PD engine
# (primdirs.PrimDirs) via engine.symbolic_projection. Bare /api/directions =
# the standard full PD list (RANGEALL + DIRECT). /api/directions/annual runs the
# same pipeline over a solar-revolution chart (calcTimeRev + annual narrowing).
# ---------------------------------------------------------------------------


class DirectionsSecondaryChartPayload(BaseModel):
    directionsDocumentId: str
    whenIso: str
    sessionLabel: Optional[str] = None
    method: Literal['secondary', 'tertiary', 'minor'] = 'secondary'
    direction: Literal['direct', 'converse'] = 'direct'


def _primary_directions_call(**kwargs):
    # Resolved in the worker thread: the lazy service import must not block
    # the event loop on the first list request.
    return directions_service.primary_directions(**kwargs)


def _annual_directions_call(**kwargs):
    return directions_service.annual_directions(**kwargs)


@app.get("/api/directions")
async def directions_list(
    request: Request,
    name: str = "Morinus",
    source: Optional[str] = None,
    document_id: Optional[str] = Query(default=None, alias="documentId"),
    range_mode: int = Query(default=4, alias="range", description="0-25/25-50/50-75/75-100/All(4)/Rev(5)"),
    direction: int = Query(default=0, description="0=Direct, 1=Converse, 2=Both"),
    start_age: Optional[float] = Query(default=None, alias="startAge"),
    end_age: Optional[float] = Query(default=None, alias="endAge"),
    seek: str = Query(default="exact", description="exact/next/previous non-empty age window"),
    include_temporal: bool = Query(default=False, alias="includeTemporal"),
    focus_datetime: Optional[str] = Query(default=None, alias="focusDatetime"),
    focus_span_years: Optional[float] = Query(
        default=None, alias="focusSpanYears",
        description="Only rows this many years either side of the focus (first paint)",
    ),
    custom_significator_json: Optional[str] = Query(default=None, alias="customSignificator"),
    options_preview_json: Optional[str] = Query(default=None, alias="optionsPreview"),
) -> dict:
    """The full Primary Directions list for a radix (real dated-directions table).
    Bare call returns the standard list: full age range + direct directions.
    A request the app abandons (settings changed again) stops calculating."""
    try:
        return await run_until_disconnected(
            request,
            _primary_directions_call,
            source=source,
            name=name,
            document_id=document_id,
            range_mode=range_mode,
            direction=direction,
            start_age=start_age,
            end_age=end_age,
            seek=seek,
            include_temporal=include_temporal,
            focus_datetime=focus_datetime,
            focus_span_years=focus_span_years,
            custom_significator=_custom_significator_from_query(custom_significator_json),
            options_preview=_options_preview_from_query(options_preview_json),
        )
    except RequestCancelled:
        return Response(status_code=CANCELLED_STATUS_CODE)
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/directions/annual")
async def directions_annual(
    request: Request,
    name: str = "Morinus",
    source: Optional[str] = None,
    document_id: Optional[str] = Query(default=None, alias="documentId"),
    year: Optional[int] = Query(default=None, description="Solar-revolution year; defaults to focus/birth year"),
    return_kind: str = Query(default="solar", alias="kind", description="solar or lunar return directions"),
    reference_datetime: Optional[str] = Query(default=None, alias="referenceDatetime"),
    range_mode: int = Query(default=5, alias="range", description="defaults to Revolution(5) = full SR year"),
    direction: int = Query(default=0, description="0=Direct, 1=Converse, 2=Both"),
    include_temporal: bool = Query(default=False, alias="includeTemporal"),
    custom_significator_json: Optional[str] = Query(default=None, alias="customSignificator"),
    options_preview_json: Optional[str] = Query(default=None, alias="optionsPreview"),
) -> dict:
    """Directions to a solar/lunar revolution — the annual/monthly mode. Uses a
    live active return chart when supplied, otherwise builds the matching return
    around the focus date and runs the PD pipeline over that return chart."""
    try:
        return await run_until_disconnected(
            request,
            _annual_directions_call,
            source=source,
            name=name,
            document_id=document_id,
            year=year,
            return_kind=return_kind,
            reference_datetime=reference_datetime,
            range_mode=range_mode,
            direction=direction,
            include_temporal=include_temporal,
            custom_significator=_custom_significator_from_query(custom_significator_json),
            options_preview=_options_preview_from_query(options_preview_json),
        )
    except RequestCancelled:
        return Response(status_code=CANCELLED_STATUS_CODE)
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/directions/secondary")
async def directions_secondary(
    request: Request,
    name: str = "Morinus",
    source: Optional[str] = None,
    document_id: Optional[str] = Query(default=None, alias="documentId"),
    start_age: Optional[float] = Query(default=None, alias="startAge"),
    end_age: Optional[float] = Query(default=None, alias="endAge"),
    method: str = Query(default="secondary", description="secondary|minor|tertiary"),
    direction: str = Query(default="direct", description="direct|converse|both"),
    reference_datetime: Optional[str] = Query(default=None, alias="referenceDatetime"),
    include_temporal: bool = Query(default=False, alias="includeTemporal"),
    radix_identity: Optional[str] = Query(default=None, alias="radixIdentity"),
) -> dict:
    """Secondary/minor/tertiary directions list (secdirframe.py popup). Row math
    is the wx-free engine.secondary_directions search.

    The payload carries ``dataKey`` (content identity of the rows' world) and
    ``radixIdentity``. A ``radixIdentity`` that no longer matches the chart the
    document hosts answers 409 ``{"code": "radix-retarget", ...}``."""
    try:
        return await run_until_disconnected(
            request,
            secondary_directions_service.secondary_directions,
            source=source,
            name=name,
            document_id=document_id,
            start_age=start_age,
            end_age=end_age,
            method=method,
            direction=direction,
            reference_datetime=reference_datetime,
            include_temporal=include_temporal,
            radix_identity=radix_identity,
        )
    except RequestCancelled:
        return Response(status_code=CANCELLED_STATUS_CODE)
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        _raise_radix_retarget(exc)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/directions/secondary/data-key")
def directions_secondary_data_key(
    name: str = "Morinus",
    source: Optional[str] = None,
    document_id: Optional[str] = Query(default=None, alias="documentId"),
    radix_identity: Optional[str] = Query(default=None, alias="radixIdentity"),
) -> dict:
    """The secondary progression list's current ``dataKey`` without rows:
    ``{dataKey, optionsDataKey, radixIdentity}``."""
    try:
        return secondary_directions_service.secondary_data_key(
            source=source,
            name=name,
            document_id=document_id,
            radix_identity=radix_identity,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        _raise_radix_retarget(exc)
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _raise_radix_retarget(exc: BaseException) -> None:
    """Map ``RadixRetargetError`` to its typed 409 payload."""
    from .directions_service import RadixRetargetError

    if not isinstance(exc, RadixRetargetError):
        return
    raise HTTPException(status_code=409, detail=exc.payload()) from exc


@app.get("/api/directions/circumambulation")
def directions_circumambulation(
    name: str = "Morinus",
    source: Optional[str] = None,
    document_id: Optional[str] = Query(default=None, alias="documentId"),
    use_exact_oa: bool = Query(default=False, alias="useExactOa"),
    max_age: int = Query(default=150, alias="maxAge"),
    mode: str = Query(default="radix", description="radix|sr|lr"),
    year: Optional[int] = Query(default=None),
    return_kind: str = Query(default="solar", alias="kind"),
    reference_datetime: Optional[str] = Query(default=None, alias="referenceDatetime"),
    custom_significator_json: Optional[str] = Query(default=None, alias="customSignificator"),
    promissor_profile: Optional[int] = Query(default=None, alias="promissorProfile"),
    include_temporal: bool = Query(default=False, alias="includeTemporal"),
) -> dict:
    """Circumambulations through the bounds (circumambulationframe.py popup)."""
    try:
        return circumambulation_service.circumambulations(
            source=source,
            name=name,
            document_id=document_id,
            use_exact_oa=use_exact_oa,
            max_age=max_age,
            mode=mode,
            year=year,
            return_kind=return_kind,
            reference_datetime=reference_datetime,
            custom_significator=_custom_significator_from_query(custom_significator_json),
            promissor_profile=promissor_profile,
            include_temporal=include_temporal,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/directions/timed-chart")
def directions_timed_chart(body: dict = Body(...)) -> dict:
    """Open a real child chart for a direction-list event date (the Timed-chart
    context-menu actions: Solar Revolution / Transit / Chart)."""
    try:
        show_radix = bool(body.get("showRadix")) if "showRadix" in body else None
        return workspace_service.open_directions_timed_chart(
            directions_document_id=str(body.get("directionsDocumentId") or ""),
            action=str(body.get("action") or ""),
            when_iso=str(body.get("whenIso") or ""),
            event_jd=body.get("eventJd"),
            time_context=body.get("timeContext") if isinstance(body.get("timeContext"), dict) else None,
            session_label=body.get("sessionLabel") if isinstance(body.get("sessionLabel"), str) else None,
            show_radix=show_radix,
            source_technique=body.get("sourceTechnique") if isinstance(body.get("sourceTechnique"), str) else None,
            symbolic_when_iso=body.get("symbolicWhenIso") if isinstance(body.get("symbolicWhenIso"), str) else None,
            symbolic_event_jd=body.get("symbolicEventJd"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/timed-chart-show-radix-default")
def options_timed_chart_show_radix_default() -> dict:
    """Default checked state for timed-list row context menus."""
    try:
        return options_service.get_timed_chart_show_radix_default()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/eclipses/chart-moment")
def eclipses_chart_moment(body: dict = Body(...)) -> dict:
    """Persist the Options/Eclipses chart-moment radio state."""
    try:
        return workspace_service.set_eclipse_chart_moment(str(body.get("mode") or ""))
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/directions/pd-in-chart")
def directions_pd_in_chart(body: dict = Body(...)) -> dict:
    """Open a Primary-Directions row as a retained PD-in-Chart session.

    Source twin: PrimDirsListWnd._open_workspace_pd_tab
    (primdirslistwnd.py:1137-1185). The radix is advanced by the row's directed
    arc (engine.pd_in_chart.compute_pd_chart). The row's celestial/terrestrial
    class owns its projection; coordinateMode chooses zodiacal or ascensional
    presentation of the complete COMPOUND wheel.
    """
    try:
        return workspace_service.open_directions_pd_in_chart(
            directions_document_id=str(body.get("directionsDocumentId") or ""),
            arc=float(body.get("arc") or 0.0),
            mode=str(body.get("mode") or ("terrestrial" if body.get("terrestrial") else "celestial")),
            direct=bool(body.get("direct", True)),
            event_jd=float(body["eventJd"]) if body.get("eventJd") is not None else None,
            when_iso=body.get("whenIso") if isinstance(body.get("whenIso"), str) else None,
            session_label=body.get("sessionLabel") if isinstance(body.get("sessionLabel"), str) else None,
            direction_event=body.get("directionEvent") if isinstance(body.get("directionEvent"), dict) else None,
            coordinate_mode=body.get("coordinateMode"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/directions/secondary-chart")
def directions_secondary_chart(payload: DirectionsSecondaryChartPayload) -> dict:
    """Open the selected progression method from its list row."""
    try:
        return workspace_service.open_directions_secondary_chart(
            directions_document_id=payload.directionsDocumentId,
            when_iso=payload.whenIso,
            session_label=payload.sessionLabel,
            method=payload.method,
            direction=payload.direction,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/inspector")
def inspector_payload(
    kind: str = Query(..., description="region kind: planet|fortune|angle|house|sign|secondary_ring|aspect|drishti|declination"),
    object_id: str = Query(..., alias="objectId", description="planet SE id, angle key, house/sign index, secondary_ring 'family|longitude|label', or aspect 'p1:p2:type'"),
    doc_id: Optional[str] = Query(default=None, alias="docId", description="live session document id — resolves the chart from session truth instead of name+source"),
    name: str = "Morinus",
    source: Optional[str] = None,
    here_now: bool = Query(default=False, alias="hereNow"),
    chart_role: str = Query(default="primary", alias="chartRole"),
    ring_index: Optional[int] = Query(default=None, alias="ringIndex"),
    supplementary_kind: Optional[str] = Query(default=None, alias="supplementaryKind"),
    comparison_name: Optional[str] = Query(default=None, alias="comparisonName"),
    view_mode: Optional[int] = Query(default=None, alias="viewMode"),
    when: Optional[str] = Query(default=None, description="ISO datetime for supplementary; defaults to now"),
    binding: Optional[str] = Query(default=None, description="JSON SupplementaryBinding payload"),
    defer_signals: bool = Query(default=False, alias="deferSignals", description="defer expensive Phasis/station rows during step-fast"),
    at_jd: Optional[float] = Query(default=None, alias="atJd", description="hovered moment (JD UT) for a view that plots time, e.g. the Graphic Ephemeris"),
) -> dict:
    """Faithful inspector payload — calls chartinspector.build_payload over a
    daemon-rebuilt chart. Mirrors what the wx hover pushes (state-contract B.1):
    the renderer's hover region → build_payload → inspector pane. The React
    pane renders this verbatim; it must NOT re-derive any field."""
    try:
        binding_payload = json.loads(binding) if binding else None
        payload = inspector_service.payload(
            kind=kind,
            object_id=object_id,
            doc_id=doc_id,
            source=source,
            name=name,
            here_now=here_now,
            chart_role=chart_role,
            ring_index=ring_index,
            supplementary_kind=supplementary_kind,
            comparison_name=comparison_name,
            when_iso=when,
            binding_payload=binding_payload,
            view_mode=view_mode,
            defer_signals=defer_signals,
            at_jd=at_jd,
        )
        if payload is None:
            raise HTTPException(status_code=404, detail="no payload for region")
        return payload
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        _raise_inspector_lookup_error(exc)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/inspector/flag")
def inspector_flag_payload(
    kind: str = Query(..., description="region kind: planet|fortune|angle|house|sign|secondary_ring|aspect|drishti|declination"),
    object_id: str = Query(..., alias="objectId", description="same region object id as /api/inspector"),
    doc_id: Optional[str] = Query(default=None, alias="docId", description="live session document id — resolves the chart from session truth instead of name+source"),
    name: str = "Morinus",
    source: Optional[str] = None,
    here_now: bool = Query(default=False, alias="hereNow"),
    chart_role: str = Query(default="primary", alias="chartRole"),
    ring_index: Optional[int] = Query(default=None, alias="ringIndex"),
    supplementary_kind: Optional[str] = Query(default=None, alias="supplementaryKind"),
    comparison_name: Optional[str] = Query(default=None, alias="comparisonName"),
    view_mode: Optional[int] = Query(default=None, alias="viewMode"),
    when: Optional[str] = Query(default=None, description="ISO datetime for supplementary; defaults to now"),
    binding: Optional[str] = Query(default=None, description="JSON SupplementaryBinding payload"),
    defer_signals: bool = Query(default=False, alias="deferSignals", description="defer exact station rows during step-fast"),
    at_jd: Optional[float] = Query(default=None, alias="atJd", description="hovered moment (JD UT) for a view that plots time, e.g. the Graphic Ephemeris"),
) -> dict:
    """Compact on-chart hover-flag payload — chartinspector.build_flag_payload
    (chartinspector.py:1148), the second inspector entry point. The wx driver is
    workspace_shell._update_hover_flag (workspace_shell.py:5307): the renderer's
    hover region → build_flag_payload → the floating glyph card pinned to the
    symbol. The React canvas overlay renders this verbatim; it must NOT re-derive
    any field. Same region rebuild + error contract as /api/inspector."""
    try:
        binding_payload = json.loads(binding) if binding else None
        payload = inspector_service.flag_payload(
            kind=kind,
            object_id=object_id,
            doc_id=doc_id,
            source=source,
            name=name,
            here_now=here_now,
            chart_role=chart_role,
            ring_index=ring_index,
            supplementary_kind=supplementary_kind,
            comparison_name=comparison_name,
            when_iso=when,
            binding_payload=binding_payload,
            view_mode=view_mode,
            defer_signals=defer_signals,
            at_jd=at_jd,
        )
        if payload is None:
            raise HTTPException(status_code=404, detail="no flag payload for region")
        return payload
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        _raise_inspector_lookup_error(exc)
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Inspector Zone B — source-text passages + pack alerts.
# Oracles: chartinspector/corpus_bridge (passages) + morin._refresh_pack_alerts
# (alerts).
# ---------------------------------------------------------------------------


@app.get("/api/inspector/passages")
def inspector_passages(
    kind: str = Query(..., description="region kind: planet|fortune|angle|house|sign"),
    object_id: str = Query(..., alias="objectId", description="planet SE id, angle key, house/sign index"),
    doc_id: Optional[str] = Query(default=None, alias="docId", description="live session document id — resolves the chart from session truth instead of name+source"),
    name: str = "Morinus",
    source: Optional[str] = None,
    here_now: bool = Query(default=False, alias="hereNow"),
    chart_role: str = Query(default="primary", alias="chartRole"),
    ring_index: Optional[int] = Query(default=None, alias="ringIndex"),
    supplementary_kind: Optional[str] = Query(default=None, alias="supplementaryKind"),
    comparison_name: Optional[str] = Query(default=None, alias="comparisonName"),
    view_mode: Optional[int] = Query(default=None, alias="viewMode"),
    when: Optional[str] = Query(default=None),
    binding: Optional[str] = Query(default=None, description="JSON SupplementaryBinding payload"),
    max_results: int = Query(default=4, alias="maxResults"),
    at_jd: Optional[float] = Query(default=None, alias="atJd", description="hovered moment (JD UT) for a view that plots time, e.g. the Graphic Ephemeris"),
) -> dict:
    """Passive corpus-pack content for the hovered region (Zone B).
    Source text/citation passes through from CorpusDB verbatim; this endpoint
    does not evaluate an interpretation discipline. `maxResults` remains for
    compatibility with older web clients."""
    try:
        binding_payload = json.loads(binding) if binding else None
        return inspector_zone_b_service.passages(
            kind=kind,
            object_id=object_id,
            doc_id=doc_id,
            source=source,
            name=name,
            here_now=here_now,
            chart_role=chart_role,
            ring_index=ring_index,
            supplementary_kind=supplementary_kind,
            comparison_name=comparison_name,
            when_iso=when,
            binding_payload=binding_payload,
            view_mode=view_mode,
            max_results=max_results,
            at_jd=at_jd,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        _raise_inspector_lookup_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/inspector/ascensional-transits")
def inspector_ascensional_transits(
    doc_id: str = Query(..., alias="docId", description="live ascensional view document id"),
    view_side: str | None = Query(None, alias="viewSide"),
) -> dict | None:
    """Inspector section for an ascensional-transit event document: event
    time/RAMC, in-orb contacts linked to wheel contacts, approaching contacts
    and the two-transit cue. Rows are unfiltered; the cue marks, never hides.
    Null when the document has closed or the view has left ascensional mode."""
    try:
        from .ascensional_inspector import transits_section
        return transits_section(doc_id, view_side)
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/inspector/alerts")
def inspector_alerts(
    discipline: Optional[str] = Query(default=None, description="elections|horary"),
    theme: Optional[str] = Query(default=None, description="UI theme label, e.g. 'Traveling'"),
    context: Optional[str] = Query(default=None, description="JSON horary context (significator houses)"),
    doc_id: Optional[str] = Query(default=None, alias="docId", description="live session document id — resolves the chart from session truth instead of name+source"),
    name: str = "Morinus",
    source: Optional[str] = None,
    here_now: bool = Query(default=False, alias="hereNow"),
    supplementary_kind: Optional[str] = Query(default=None, alias="supplementaryKind"),
    view_mode: Optional[int] = Query(default=None, alias="viewMode"),
    when: Optional[str] = Query(default=None),
    binding: Optional[str] = Query(default=None, description="JSON SupplementaryBinding payload"),
) -> dict:
    """Pack alerts for the active lens (Zone B). Port of
    morin._refresh_pack_alerts: lens params in → discipline evaluate →
    Alert list out. Empty list is valid (lens yields no alerts)."""
    try:
        # Alert evaluation reads the global pack filter and semantic profile.
        # Restore their persisted daemon-owned state even when this endpoint
        # is the first corpus request after startup (before menus/catalogs).
        corpus_packs_service.ensure_restored()
        ctx = json.loads(context) if context else None
        binding_payload = json.loads(binding) if binding else None
        return inspector_zone_b_service.alerts(
            discipline=discipline,
            theme=theme,
            context=ctx,
            doc_id=doc_id,
            source=source,
            name=name,
            here_now=here_now,
            supplementary_kind=supplementary_kind,
            when_iso=when,
            binding_payload=binding_payload,
            view_mode=view_mode,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        _raise_inspector_lookup_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Corpus rule packs — list + active-pack toggle filter.
# Oracles: workspace_shell.py:2455/_populate_pack_toggles,
# workspace_shell.py:2558/_on_pack_toggled, morin.py:9005/_on_inspector_pack_change.
# ---------------------------------------------------------------------------


class CorpusPackActivePayload(BaseModel):
    pack_id: str
    active: bool
    # Optional discipline scope for the returned list (wx scopes the toggle
    # strip to the selected discipline, workspace_shell.py:2472).
    discipline: Optional[str] = None


class CorpusSemanticProfilePayload(BaseModel):
    profile_id: str


class CorpusSemanticProfileDefinitionPayload(BaseModel):
    profile_id: str
    name: Optional[str] = None
    semantics: dict[str, str] = Field(default_factory=dict)
    activate: bool = False


class CorpusDoctrinePreferencesPayload(BaseModel):
    # Sparse patch: concrete value sets one global override; null restores
    # every source theme's own authored default for that preference.
    preferences: dict[str, Optional[str]] = Field(default_factory=dict)


@app.get("/api/corpus/disciplines")
def corpus_disciplines() -> dict:
    """Discipline + theme catalog for the inspector lens picker — straight off
    rule_engine.registered_disciplines() / theme_labels_for()
    (workspace_shell.py:2441-2454 pickers). Horary themes include their
    default significator context (horary_rules.DEFAULT_SIGNIFICATORS,
    morin.py:9034) so the skin seeds lens context without computing it."""
    try:
        return corpus_packs_service.disciplines()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/corpus/packs")
def corpus_packs(discipline: Optional[str] = Query(default=None)) -> dict:
    """List corpus packs (manifest metadata verbatim) + the active filter.
    `active_pack_ids` null == all packs active (rule_engine.py:91-106)."""
    try:
        return corpus_packs_service.list_packs(discipline)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/corpus/packs/active")
def corpus_packs_set_active(payload: CorpusPackActivePayload) -> dict:
    """Flip one pack on/off (wx _on_pack_toggled semantics, persisted to the
    options dir like morin._on_inspector_pack_change)."""
    try:
        return corpus_packs_service.set_pack_active(
            payload.pack_id, payload.active, payload.discipline,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/corpus/semantics")
def corpus_semantic_profiles() -> dict:
    """List the selectable corpus geometry/orb profiles and active choice."""
    try:
        return corpus_packs_service.semantic_profiles()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/corpus/semantics/active")
def corpus_semantic_profile_set(payload: CorpusSemanticProfilePayload) -> dict:
    """Select and persist a built-in or validated custom semantic profile."""
    try:
        return corpus_packs_service.set_semantic_profile(payload.profile_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.put("/api/corpus/semantics/custom")
def corpus_semantic_profile_upsert(
        payload: CorpusSemanticProfileDefinitionPayload) -> dict:
    """Create/update a partial user semantic profile in daemon-owned state."""
    try:
        return corpus_packs_service.upsert_semantic_profile(
            payload.profile_id,
            payload.semantics,
            name=payload.name,
            activate=payload.activate,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.delete("/api/corpus/semantics/custom/{profile_id}")
def corpus_semantic_profile_delete(profile_id: str) -> dict:
    """Delete a custom profile; built-ins are immutable and current-chart is fallback."""
    try:
        return corpus_packs_service.delete_semantic_profile(profile_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.patch("/api/corpus/semantics/doctrine")
def corpus_doctrine_preferences_patch(
        payload: CorpusDoctrinePreferencesPayload) -> dict:
    """Atomically update sparse daemon-persisted doctrine preferences."""
    try:
        return corpus_packs_service.patch_doctrine_preferences(
            payload.preferences,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/corpus/packs/reload")
def corpus_packs_reload() -> dict:
    """Hot-reload packs from disk. Called by the aries-pack-author skill
    after changing the community pack root. This refreshes daemon evaluation;
    callers that add/remove menu rows must also refresh the workspace manifest
    (or restart the shell). Returns live ids and versions so pickup can be
    confirmed even when an existing pack id was replaced."""
    try:
        return corpus_packs_service.reload_packs()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# ---------------------------------------------------------------------------
# Chart editor + JSONL collections: canonical chart construction and save via
# chartfile + geonames; editor sessions via chart_editor_service.
# ---------------------------------------------------------------------------


class EditorBuildPayload(BaseModel):
    # The editor field set: DMS + direction radios or signed decimal lat/lon,
    # canonical type/cal/zt strings. See editor_service.editor_fields_to_record.
    fields: dict


class EditorSavePayload(BaseModel):
    collection: Optional[str] = None
    # Either a finished schema-v1 record or raw editor fields.
    record: dict


@app.get("/api/editor/meta")
def editor_meta() -> dict:
    """Enum catalogs (chart types / calendars / zone types) + canonical editor
    defaults (engine `now` + the saved Default Location). The skin renders the
    form from this and never hardcodes enum lists or seeds from the browser
    clock."""
    try:
        return editor_service.editor_meta()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/editor/load")
def editor_load(
    name: Optional[str] = Query(default=None, description="Chart name to load"),
    source: Optional[str] = Query(default=None, description="Collection .jsonl path"),
    record_id: Optional[str] = Query(default=None, alias="id"),
) -> dict:
    """Load an existing chart record (by id, else by name) from a .jsonl
    collection and return it in the editor's form-field shape PLUS the record
    `id` — so the editor prefills the form and a subsequent /api/editor/save
    overwrites by id rather than creating a duplicate."""
    try:
        return editor_service.load_chart_record(name, collection=source, record_id=record_id)
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/editor/build")
def editor_build(payload: EditorBuildPayload) -> dict:
    """Construct a chart from editor fields on the canonical path and return its
    export snapshot for live preview (no save)."""
    try:
        return editor_service.build_chart(payload.fields)
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/editor/resolve-timezone")
def editor_resolve_timezone(payload: EditorBuildPayload) -> dict:
    """Resolve the editor's automatic zone for its coordinates and civil date."""
    try:
        return editor_service.resolve_timezone(payload.fields)
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/editor/resolve-place")
def editor_resolve_place(
    q: str = Query(..., description="City name or geographic coordinates"),
    max_rows: int = Query(default=10, alias="maxRows"),
    coordinates_only: bool = Query(default=False, alias="coordinatesOnly"),
) -> dict:
    """Resolve a typed place or coordinates to form-shaped candidates."""
    try:
        return {"candidates": editor_service.resolve_place(
            q, max_rows=max_rows, coordinates_only=coordinates_only,
        )}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/editor/place-at")
def editor_place_at(
    lon: float = Query(...),
    lat: float = Query(...),
    name: str = Query(default=""),
) -> dict:
    """Form-shaped candidate for an exact point (address search pick)."""
    try:
        return {"candidate": editor_service.place_at(lon, lat, name)}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/editor/save")
def editor_save(payload: EditorSavePayload) -> dict:
    """Upsert a chart record into a .jsonl collection (canonical chartfile
    writer, matched by id)."""
    try:
        return editor_service.save_chart(payload.collection, payload.record)
    except (ValueError, KeyError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class EditorApplyPayload(BaseModel):
    docId: str
    fields: dict
    intent: str = "edit"
    eventId: Optional[str] = None


@app.get("/api/editor/session")
def editor_session(
    doc_id: str = Query(..., alias="docId", description="Document whose editor opens"),
    intent: str = Query(default="edit"),
) -> dict:
    """What the editor edits for this document: its lane (radix, cursor,
    event-create), the target document, the seed fields on the chart's own
    clock, the locked field groups and an optional caption."""
    try:
        return workspace_service.chart_editor.session(doc_id, intent)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/editor/apply")
def editor_apply(payload: EditorApplyPayload) -> dict:
    """Apply the editor form to the document's editor lane. Locked and
    unchanged field groups keep the chart's exact values; an unchanged form
    only writes the notes."""
    try:
        return workspace_service.chart_editor.apply(
            payload.docId, payload.fields, intent=payload.intent, event_id=payload.eventId,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/rectify-radix-time")
def workspace_rectify_radix_time(payload: WorkspaceRectifyRadixTimePayload) -> dict:
    """Nudge the owning radix time from a directions pane rectification strip.

    Direction/list docs are view-only children; the service resolves them to
    their parent radix before rebuilding and broadcasting.
    """
    try:
        return workspace_service.rectify_radix_time(payload.docId, payload.deltaSeconds)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/rectification-offset")
def workspace_rectification_offset(doc_id: str) -> dict:
    """The owning radix's shift from its saved birth time, in seconds
    (the Graphic Ephemeris Rect. readout); ``offsetSeconds`` absent when the
    radix has no saved anchor."""
    try:
        return workspace_service.rectification_offset_for_document(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/collections")
def collections_list() -> dict:
    """List the available .jsonl chart collections (default Hors source +
    siblings), each with an entry count."""
    try:
        return {"collections": editor_service.list_collections()}
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/astrocart")
def chart_astrocart(
    name: str = "Morinus",
    source: Optional[str] = None,
    mode: Optional[str] = None,
    precision: Optional[str] = None,
) -> dict:
    """ACG GeoJSON for a radix — planetary lines (MC/IC/ASC/DSC) and parans,
    with per-feature Morinus + Unicode glyph properties for map labels."""
    try:
        return astrocart_service.lines_geojson(
            source=source,
            source_name=name,
            mode=mode,
            precision=precision,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/astrocart/basemap")
def astrocart_basemap() -> dict:
    """Local PMTiles metadata for map.html.

    The frontend uses this only to pass the same optional ``tiles=`` fallback
    URL wx passes. map.html remains online-first unless launched with
    ``offline=1`` for debug/offline mode.
    """
    try:
        import astrocart_tiles

        path, installing = astrocart_tiles.default_install_state()
        return {
            "hasLocalTiles": bool(path),
            "tilesUrl": "/astrocart/basemap.pmtiles" if path else None,
            "installing": installing,
            "assetRevision": _astrocart_asset_revision(),
        }
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/astrocart/style")
def astrocart_display_style() -> dict:
    """Profile-aware map style for chartless/global Astrocart consumers."""
    try:
        return astrocart_service.display_style_for_default_location()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/astrocart/eclipse-path")
def astrocart_eclipse_path(jd: float, retflag: int = 0) -> dict:
    """Swiss Ephemeris solar-eclipse shadow-path GeoJSON for the astrocart map
    overlay. Wx twin: AstrocartPanel.set_eclipse_event (astrocartframe.py:326-342)
    calling eclipsepath.build_solar_eclipse_path_geojson; the React iframe pushes
    the result via the aries.setEclipseData postMessage bridge instead of
    RunScript."""
    try:
        return eclipsepath.build_solar_eclipse_path_geojson(float(jd), int(retflag) or None)
    except eclipsepath.EclipsePathError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/astrocart")
def workspace_document_astrocart(
    doc_id: str,
    mode: Optional[str] = None,
    modes: Optional[str] = None,
    precision: Optional[str] = None,
    dynamicOnly: bool = False,
) -> dict:
    """ACG GeoJSON for a workspace astrocart document, resolved from its live
    parent chart instead of a saved collection name."""
    try:
        return workspace_service.astrocart_geojson_for_document(
            doc_id,
            mode=mode,
            modes=None if modes is None else [part for part in modes.split(",") if part],
            precision=precision,
            dynamic_only=dynamicOnly,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/astrocart/style")
def workspace_document_astrocart_style(doc_id: str) -> dict:
    """Display-only ACG palette/glyph payload; never recalculates lines."""
    try:
        return workspace_service.astrocart_display_style_for_document(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/astrocart/asterisms")
def workspace_document_astrocart_asterisms(doc_id: str) -> dict:
    """Date-correct asterism figures for the retained ACG overlay."""
    try:
        return workspace_service.astrocart_asterisms_geojson_for_document(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/astrocart/spec")
def workspace_document_astrocart_spec(doc_id: str) -> dict:
    """Daemon-owned ACG feature configuration for the live parent radix."""
    try:
        return workspace_service.astrocart_spec_for_document(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class WorkspaceAstrocartSpecPayload(BaseModel):
    # ``Any`` is intentional: the route must preserve the complete nested
    # object before canonical normalization rather than letting Pydantic discard
    # future semantic fields.  The route below enforces the object boundary.
    spec: Any = Field(...)


@app.post("/api/workspace/document/{doc_id}/astrocart/spec")
def workspace_document_astrocart_store_spec(
    doc_id: str,
    payload: WorkspaceAstrocartSpecPayload,
) -> dict:
    if not isinstance(payload.spec, dict):
        raise HTTPException(status_code=400, detail="spec must be an object")
    try:
        return workspace_service.store_astrocart_spec_for_document(
            doc_id,
            payload.spec,
        )
    except ValueError as exc:
        # Input fields are normalized rather than rejected, so a ValueError
        # here is the established unknown-workspace-document failure.
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


_ASTROCART_PDF_PNG_DATA_URL_PREFIX = "data:image/png;base64,"
_ASTROCART_PDF_PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"
_ASTROCART_PDF_BASE64_PATTERN = re.compile(r"[A-Za-z0-9+/]*={0,2}\Z")
_ASTROCART_PDF_ATLAS_MIN_PAGES = 1
_ASTROCART_PDF_ATLAS_MAX_PAGES = 25
_ASTROCART_PDF_ATLAS_MAX_DIMENSION = 4096
_ASTROCART_PDF_ATLAS_MAX_PAGE_URL_CHARS = 32_000_000
_ASTROCART_PDF_ATLAS_MAX_PAGE_BYTES = 24_000_000
_ASTROCART_PDF_ATLAS_MAX_TOTAL_BYTES = 128_000_000


def _astrocart_pdf_atlas_error(detail: str) -> None:
    raise HTTPException(status_code=400, detail=detail)


def _astrocart_pdf_atlas_number(
    value: Any,
    *,
    name: str,
    low: float,
    high: float,
) -> float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(float(value))
        or not low <= float(value) <= high
    ):
        _astrocart_pdf_atlas_error(f"atlas {name} is invalid")
    return float(value)


def _astrocart_pdf_atlas_bounds(value: Any, *, page_number: int) -> None:
    if not isinstance(value, (list, tuple)):
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} bounds are invalid"
        )
    if (
        len(value) == 2
        and all(isinstance(corner, (list, tuple)) and len(corner) == 2 for corner in value)
    ):
        west, south = value[0]
        east, north = value[1]
    elif len(value) == 4:
        west, south, east, north = value
    else:
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} bounds are invalid"
        )
    _astrocart_pdf_atlas_number(
        west,
        name=f"page {page_number} west bound",
        low=-180,
        high=180,
    )
    south_number = _astrocart_pdf_atlas_number(
        south,
        name=f"page {page_number} south bound",
        low=-90,
        high=90,
    )
    _astrocart_pdf_atlas_number(
        east,
        name=f"page {page_number} east bound",
        low=-180,
        high=180,
    )
    north_number = _astrocart_pdf_atlas_number(
        north,
        name=f"page {page_number} north bound",
        low=-90,
        high=90,
    )
    if south_number >= north_number:
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} bounds are invalid"
        )


def _astrocart_pdf_png_data_url_bytes(
    data_url: Any,
    *,
    page_number: int,
) -> tuple[int, int, int]:
    prefix_length = len(_ASTROCART_PDF_PNG_DATA_URL_PREFIX)
    if (
        not isinstance(data_url, str)
        or not data_url.startswith(_ASTROCART_PDF_PNG_DATA_URL_PREFIX)
        or len(data_url) > _ASTROCART_PDF_ATLAS_MAX_PAGE_URL_CHARS
    ):
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} must be a bounded PNG data URL"
        )
    encoded_length = len(data_url) - prefix_length
    padding = (
        2 if data_url.endswith("==")
        else 1 if data_url.endswith("=")
        else 0
    )
    if (
        encoded_length < 32
        or encoded_length % 4 != 0
        or data_url.find("=", prefix_length, len(data_url) - padding) != -1
        or _ASTROCART_PDF_BASE64_PATTERN.fullmatch(
            data_url,
            prefix_length,
        ) is None
    ):
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} PNG encoding is invalid"
        )
    page_bytes = (encoded_length // 4) * 3 - padding
    if not 1 <= page_bytes <= _ASTROCART_PDF_ATLAS_MAX_PAGE_BYTES:
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} PNG is outside the size limit"
        )
    try:
        header = base64.b64decode(
            data_url[prefix_length:prefix_length + 32],
            validate=True,
        )
    except (ValueError, TypeError) as exc:
        raise HTTPException(
            status_code=400,
            detail=f"atlas page {page_number} PNG encoding is invalid",
        ) from exc
    if (
        len(header) < 24
        or header[:8] != _ASTROCART_PDF_PNG_SIGNATURE
        or header[12:16] != b"IHDR"
    ):
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} is not a PNG"
        )
    width, height = struct.unpack(">II", header[16:24])
    if (
        width < 1
        or height < 1
        or width > _ASTROCART_PDF_ATLAS_MAX_DIMENSION
        or height > _ASTROCART_PDF_ATLAS_MAX_DIMENSION
    ):
        _astrocart_pdf_atlas_error(
            f"atlas page {page_number} dimensions are invalid"
        )
    return page_bytes, width, height


def _validated_astrocart_pdf_atlas(payload: Any) -> dict[str, Any] | None:
    atlas = payload.get("atlas")
    if atlas is None:
        return None
    if not isinstance(atlas, dict):
        _astrocart_pdf_atlas_error("atlas must be an object")
    pages = atlas.get("pages")
    if (
        not isinstance(pages, list)
        or not _ASTROCART_PDF_ATLAS_MIN_PAGES
        <= len(pages)
        <= _ASTROCART_PDF_ATLAS_MAX_PAGES
    ):
        _astrocart_pdf_atlas_error("atlas must contain 1 to 25 pages")

    total_bytes = 0
    for index, page in enumerate(pages):
        page_number = index + 1
        if not isinstance(page, dict):
            _astrocart_pdf_atlas_error(
                f"atlas page {page_number} must be an object"
            )
        expected_role = "overview" if index == 0 else "detail"
        if page.get("role") != expected_role:
            _astrocart_pdf_atlas_error(
                "atlas must begin with one overview followed by detail pages"
            )
        if page.get("containsAstrology") is not True:
            _astrocart_pdf_atlas_error(
                "atlas pages must contain rendered astrology"
            )
        if page.get("projection") not in {"globe", "mercator"}:
            _astrocart_pdf_atlas_error(
                f"atlas page {page_number} projection is invalid"
            )

        page_bytes, png_width, png_height = _astrocart_pdf_png_data_url_bytes(
            page.get("dataUrl"),
            page_number=page_number,
        )
        total_bytes += page_bytes
        if total_bytes > _ASTROCART_PDF_ATLAS_MAX_TOTAL_BYTES:
            _astrocart_pdf_atlas_error("atlas exceeds the total size limit")
        for name, decoded in (("width", png_width), ("height", png_height)):
            declared = page.get(name)
            if (
                isinstance(declared, bool)
                or not isinstance(declared, int)
                or declared != decoded
            ):
                _astrocart_pdf_atlas_error(
                    f"atlas page {page_number} {name} does not match its PNG"
                )

        center = page.get("center")
        if not isinstance(center, (list, tuple)) or len(center) != 2:
            _astrocart_pdf_atlas_error(
                f"atlas page {page_number} center is invalid"
            )
        _astrocart_pdf_atlas_number(
            center[0],
            name=f"page {page_number} center longitude",
            low=-180,
            high=180,
        )
        _astrocart_pdf_atlas_number(
            center[1],
            name=f"page {page_number} center latitude",
            low=-90,
            high=90,
        )
        _astrocart_pdf_atlas_number(
            page.get("zoom"),
            name=f"page {page_number} zoom",
            low=-2,
            high=30,
        )
        _astrocart_pdf_atlas_number(
            page.get("bearing"),
            name=f"page {page_number} bearing",
            low=-360,
            high=360,
        )
        _astrocart_pdf_atlas_number(
            page.get("pitch"),
            name=f"page {page_number} pitch",
            low=0,
            high=85,
        )

        bounds = page.get("bounds")
        if expected_role == "detail" and bounds is None:
            _astrocart_pdf_atlas_error(
                f"atlas page {page_number} bounds are required"
            )
        if bounds is not None:
            _astrocart_pdf_atlas_bounds(bounds, page_number=page_number)
        scale_km = page.get("scaleKm")
        if expected_role == "detail" and scale_km is None:
            _astrocart_pdf_atlas_error(
                f"atlas page {page_number} scale is required"
            )
        if scale_km is not None:
            _astrocart_pdf_atlas_number(
                scale_km,
                name=f"page {page_number} scale",
                low=0.001,
                high=100_000,
            )

        for name, maximum in (("sheetId", 64), ("title", 256)):
            value = page.get(name)
            if value is not None and (
                not isinstance(value, str) or len(value) > maximum
            ):
                _astrocart_pdf_atlas_error(
                    f"atlas page {page_number} {name} is invalid"
                )
        neighbors = page.get("neighbors")
        if neighbors is not None:
            if not isinstance(neighbors, dict) or any(
                direction not in {"north", "east", "south", "west"}
                or (
                    neighbor is not None
                    and (
                        not isinstance(neighbor, str)
                        or len(neighbor) > 64
                    )
                )
                for direction, neighbor in neighbors.items()
            ):
                _astrocart_pdf_atlas_error(
                    f"atlas page {page_number} neighbors are invalid"
                )

    attribution = atlas.get("attribution")
    if (
        not isinstance(attribution, str)
        or not attribution.strip()
        or len(attribution) > 1024
    ):
        _astrocart_pdf_atlas_error("atlas attribution is invalid")
    return atlas


def _workspace_astrocart_pdf_options(
    payload: Any,
    *,
    require_path: bool,
) -> dict[str, Any]:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=400, detail="payload must be an object")

    def optional_text(name: str, *, maximum: int) -> str | None:
        value = payload.get(name)
        if value is None:
            return None
        if not isinstance(value, str):
            raise HTTPException(
                status_code=400,
                detail=f"{name} must be a string",
            )
        if len(value) > maximum:
            raise HTTPException(
                status_code=400,
                detail=f"{name} is too long",
            )
        return value

    path = optional_text("path", maximum=4096)
    if require_path and not str(path or "").strip():
        raise HTTPException(status_code=400, detail="path is required")

    filename = optional_text("filename", maximum=255)
    mode = optional_text("mode", maximum=64)
    modes = payload.get("modes")
    if modes is not None:
        if (
            not isinstance(modes, list)
            or len(modes) > 4
            or any(
                not isinstance(item, str)
                or not item.strip()
                or len(item) > 64
                for item in modes
            )
        ):
            raise HTTPException(
                status_code=400,
                detail="modes must be a string list of up to four modes",
            )
        modes = list(modes)
    if mode is not None and modes is not None:
        raise HTTPException(
            status_code=400,
            detail="provide either mode or modes",
        )

    selection = payload.get("selection")
    if selection is not None and not isinstance(selection, dict):
        raise HTTPException(
            status_code=400,
            detail="selection must be an object",
        )
    localized_labels = payload.get("localizedLabels")
    if localized_labels is not None and not isinstance(localized_labels, dict):
        raise HTTPException(
            status_code=400,
            detail="localizedLabels must be an object",
        )
    if "basemap" in payload:
        raise HTTPException(
            status_code=400,
            detail="basemap is no longer accepted; provide atlas",
        )
    atlas = _validated_astrocart_pdf_atlas(payload)

    page_format = (optional_text("pageFormat", maximum=8) or "A4").upper()
    if page_format not in {"A4", "A3"}:
        raise HTTPException(
            status_code=400,
            detail="pageFormat must be A4 or A3",
        )
    locale = optional_text("locale", maximum=64) or "en"
    return {
        "path": path if require_path else None,
        "filename": filename,
        "mode": mode,
        "modes": modes,
        "expected_spec_key": optional_text("expectedSpecKey", maximum=128),
        "selection": selection,
        "page_format": page_format,
        "locale": locale,
        "title": optional_text("title", maximum=512) or "",
        "subtitle": optional_text("subtitle", maximum=1024) or "",
        "chart_date": optional_text("chartDate", maximum=256) or "",
        "selection_summary": (
            optional_text("selectionSummary", maximum=4096) or ""
        ),
        "localized_labels": localized_labels,
        "atlas": atlas,
    }


@app.post("/api/workspace/document/{doc_id}/astrocart/export")
def workspace_document_astrocart_export_pdf(
    doc_id: str,
    payload: Any = Body(...),
) -> dict:
    """Write the daemon-owned retained ACG map to a native-selected PDF path."""
    options = _workspace_astrocart_pdf_options(payload, require_path=True)
    try:
        return workspace_service.export_astrocart_pdf_for_document(
            doc_id,
            **options,
        )
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/document/{doc_id}/astrocart/export-bytes")
def workspace_document_astrocart_export_pdf_bytes(
    doc_id: str,
    payload: Any = Body(...),
) -> dict:
    """Return the same print-map ACG PDF for a browser Blob download."""
    options = _workspace_astrocart_pdf_options(payload, require_path=False)
    try:
        result = workspace_service.export_astrocart_pdf_for_document(
            doc_id,
            **options,
        )
        data = result.pop("data")
        result["dataBase64"] = base64.b64encode(data).decode("ascii")
        return result
    except LookupError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except (TypeError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/astrocart/view-state")
def workspace_document_astrocart_view_state(doc_id: str) -> dict:
    """Global static ACG view preferences plus this radix's camera/timing state."""
    try:
        return workspace_service.astrocart_view_state_for_document(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class WorkspaceAstrocartViewStatePayload(BaseModel):
    state: dict
    scope: Literal["camera", "global", "all"] = "all"


@app.post("/api/workspace/document/{doc_id}/astrocart/view-state")
def workspace_document_astrocart_store_view_state(
    doc_id: str,
    payload: WorkspaceAstrocartViewStatePayload,
) -> dict:
    try:
        return workspace_service.store_astrocart_view_state_for_document(
            doc_id,
            payload.state,
            scope=payload.scope,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ephemeris/meta")
def graphic_ephemeris_meta() -> dict:
    """Time-free Graphic Ephemeris presentation: planets (glyph, label,
    colour, per-mode default visibility), sign glyphs/names, month labels,
    colours, plus ``dataKey`` (identity of all block/station data) and
    ``styleRevision`` (identity of the presentation)."""
    try:
        return ephemeris_service.meta()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ephemeris/blocks")
def graphic_ephemeris_blocks(
    year: int, month: int = 1, count: int = 1, series: bool = True, asteroids: str = "",
    converse: Optional[str] = None,
) -> dict:
    """``count`` (1-24) consecutive calendar-month blocks from (year, month):
    daily longitude/declination series (base64 little-endian Float64,
    planet-major) and the sign ingresses, declination turns/equator
    crossings, lunations and out-of-bounds peaks each month owns, at
    absolute JD. ``series=false`` omits the series (the marks alone);
    ``asteroids`` (comma-separated ids) adds those asteroids' rows.
    ``converse`` (the radix's natal-payload ``birthJd`` text) serves the
    converse plate: each date shows the bodies mirrored across the radix."""
    try:
        return ephemeris_service.blocks(year, month, count, series, asteroids, converse)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ephemeris/series")
def graphic_ephemeris_series(
    year: int, month: int = 1, count: int = 1, asteroids: str = "", planets: bool = True,
    converse: Optional[str] = None,
) -> dict:
    """The curves alone: ``count`` (1-24) calendar months of daily
    longitude/declination series from (year, month). The Graphic Ephemeris
    steps on these and loads each month's marks from the blocks route.
    ``asteroids`` (comma-separated ids) adds those asteroids' rows;
    ``planets=false`` serves the asteroid rows alone. ``converse`` serves
    the converse plate's curves, asteroid rows mirrored like the planets'."""
    try:
        return ephemeris_service.series(year, month, count, asteroids, planets, converse)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ephemeris/eclipses")
def graphic_ephemeris_eclipses(year: int, count: int = 10, converse: Optional[str] = None) -> dict:
    """The eclipse index: every eclipse lunation of ``count`` (1-50)
    calendar years from 1 January ``year``, each exactly the row its month's
    marks carry. The plate loads it ahead of the curves, so eclipses show
    before the marks land."""
    try:
        return ephemeris_service.eclipses(year, count, converse)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ephemeris/saros-first")
def graphic_ephemeris_saros_first(kind: str, series: int, member: int, eventJd: float) -> dict:
    """The first eclipse of an eclipse disc's Saros series (JD and date
    label), for the disc menu's "Go to first Saros eclipse". Empty when the
    series has no resolvable first member."""
    if kind not in ("solar", "lunar") or series <= 0 or member <= 0:
        raise HTTPException(status_code=400, detail="invalid Saros identity")
    try:
        from webapp.daemon.tables_service import eclipse_saros_first

        return eclipse_saros_first(
            options_service.options, is_solar=kind == "solar",
            series=series, member=member, event_jd=eventJd,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ephemeris/stations")
def graphic_ephemeris_stations(year: int, converse: Optional[str] = None) -> dict:
    """Longitude SR/SD stations of one calendar year, at absolute JD. wx
    builds snap targets after GraphEphemWnd.STATION_DEBOUNCE_MS; the camera
    view loads this slower layer after the month blocks."""
    try:
        return ephemeris_service.stations(year, converse)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/ephemeris/contacts")
def graphic_ephemeris_contacts(year: int) -> dict:
    """Planet-to-planet contacts of one calendar year: every crossing of two
    transit curves at a multiple of 45° or 30° (Moon excluded), absolute JD,
    compact parallel arrays. Chart-independent, like the blocks."""
    try:
        return ephemeris_service.planet_contacts(year)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class EphemerisStatePayload(BaseModel):
    state: dict


@app.get("/api/workspace/document/{doc_id}/ephemeris-state")
def workspace_ephemeris_state(doc_id: str) -> dict:
    """Per-radix Graphic Ephemeris view state (camera {startJd, spanDays}/
    display_mode/visible_planets/show_grid/show_ingresses/show_lunations —
    morin.ephemeris_state_for_radix twin)."""
    try:
        return {"state": workspace_service.ephemeris_state_for_document(doc_id)}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/ephemeris-natal")
def workspace_ephemeris_natal(doc_id: str) -> dict:
    """The parent radix's reference lines for the Graphic Ephemeris radix
    layer: planets, nodes, angles, points and personal-point midpoints with
    glyphs, names and Show-group defaults, plus ``radixKey``."""
    try:
        return workspace_service.ephemeris_natal_for_document(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/ephemeris-natal-crossings")
def workspace_ephemeris_natal_crossings(doc_id: str, year: int) -> dict:
    """One calendar year of transit crossings with the radix lines (aspects
    that are multiples of 45° or 30°, absolute JD, compact parallel arrays)."""
    try:
        return workspace_service.ephemeris_natal_crossings_for_document(doc_id, year)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/ephemeris-events")
def workspace_ephemeris_events(doc_id: str) -> dict:
    """The owning radix's saved events as flags on the plate: id, name,
    absolute JD, date text, tags and the first paragraph of the note."""
    try:
        return workspace_service.chart_events.ephemeris_marks(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/ephemeris-time-lords")
def workspace_ephemeris_time_lords(
    doc_id: str,
    technique: Literal[
        "zodiacal_releasing", "profections", "circumambulation", "vimshottari", "decennials", "firdaria",
    ],
) -> dict:
    from .ephemeris_time_lords import time_lord_timeline

    try:
        return time_lord_timeline(workspace_service, doc_id, technique)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@app.post("/api/workspace/document/{doc_id}/ephemeris-state")
def workspace_store_ephemeris_state(doc_id: str, payload: EphemerisStatePayload) -> dict:
    """morin.store_ephemeris_state_for_radix twin (morin.py:5421-5426)."""
    try:
        workspace_service.store_ephemeris_state_for_document(doc_id, payload.state)
        return {"ok": True}
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc



# MEASUREMENT ONLY (speed log): total garbage-collector pause time since start,
# so a request can report the collections that ran while it was handled.
_gc_pause = {"total": 0.0, "start": 0.0}


def _gc_callback(phase, _info):
    if phase == "start":
        _gc_pause["start"] = time.perf_counter()
    elif _gc_pause["start"]:
        _gc_pause["total"] += time.perf_counter() - _gc_pause["start"]
        _gc_pause["start"] = 0.0


gc.callbacks.append(_gc_callback)


def _gc_pause_ms() -> float:
    return _gc_pause["total"] * 1000.0


@app.get("/api/astrolabe")
def chart_astrolabe(
    name: str = "Morinus",
    source: Optional[str] = None,
    documentId: Optional[str] = None,
    delta: float = 0.0,
    projection: str = "stereographic",
    lattice: bool = False,
    fullSphere: bool = False,
    panorama: bool = False,
    asterisms: bool = False,
    starField: str = "settings",
    marked: Optional[str] = None,
    pdOverlay: bool = False,
    pdFocus: Optional[str] = None,
    reteFacts: bool = False,
    chartTime: bool = False,
    baseStarEpoch: Optional[float] = None,
    epochParts: bool = False,
    baseRing: Optional[str] = None,
) -> Response:
    """Planispheric astrolabe geometry for a radix — the fixed tympan (horizon,
    equator, tropics, meridian, Regiomontanus houses, almucantars, azimuths,
    unequal-hour lines), the rotating rete (eccentric ecliptic + sign divisions
    + bright-star pointers) and the projected body positions, all in normalized
    R_eq=1 projection space. ``delta`` rotates the rete (primary-directions arc,
    degrees of RA). Projection: astrolabe_projection (the wx-free math the
    desktop AstrolabeChart draws with). ``delta`` is clamped non-negative: the
    rete is forward-only, mirroring wx max(0.0, ...) (morin.py:19367,19377).
    ``projection=polarEquidistant`` returns Blackwell's polar azimuthal
    equidistant plate (polar_azimuthal_service) instead of the stereographic
    astrolabe, with the same rete arc and direction stepper; ``lattice`` adds
    its altitude/azimuth engraving and ``fullSphere`` keeps the plate out to
    the south pole instead of fitting it to the horizon and chart objects.
    ``epochParts`` (chart time, with ``reteFacts``): only the moment's star
    epoch furniture, for a plate whose ``baseStarEpoch`` is behind
    (astrolabe_rete_facts.epoch_parts); steps never carry it. ``baseRing``
    (a chart-time step): comma-separated ids of the client base's polar ring
    objects, which then ship only their moving fields (rete_facts)."""
    if projection not in ("stereographic", "polarEquidistant"):
        raise HTTPException(status_code=400, detail=f"unknown projection: {projection}")
    try:
        return _encoded_json_response(_astrolabe_payload(
            name=name, source=source, documentId=documentId, delta=delta, projection=projection,
            lattice=lattice, fullSphere=fullSphere, panorama=panorama, asterisms=asterisms,
            starField=starField, marked=marked, pdOverlay=pdOverlay, pdFocus=pdFocus,
            reteFacts=reteFacts, chartTime=chartTime, baseStarEpoch=baseStarEpoch, epochParts=epochParts,
            baseRing=baseRing,
        ))
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _astrolabe_payload(
    *, name: str, source: Optional[str], documentId: Optional[str], delta: float, projection: str,
    lattice: bool, fullSphere: bool, panorama: bool, asterisms: bool, starField: str,
    marked: Optional[str], pdOverlay: bool, pdFocus: Optional[str], reteFacts: bool, chartTime: bool,
    baseStarEpoch: Optional[float] = None, epochParts: bool = False, baseRing=None,
) -> dict:
    """The ``/api/astrolabe`` answer as a dict (also a chart-time key step's).
    ``baseStarEpoch``: the star epoch of the client plate's furniture; a step
    ships none of it, whatever its epoch. ``epochParts`` (chart time, with
    ``reteFacts``): the moment's epoch furniture alone, when it is not
    ``baseStarEpoch`` (astrolabe_rete_facts.epoch_parts). ``baseRing``: the
    client base's ring object ids (a list or comma-separated), None unknown."""
    epochParts = bool(epochParts and reteFacts and chartTime)
    if projection not in ("stereographic", "polarEquidistant"):
        raise ValueError(f"unknown projection: {projection}")
    started = time.perf_counter()
    cpu_started = time.thread_time()
    gc_before = _gc_pause_ms()
    # Encoded once (a rete drag asks for this every frame): FastAPI's own
    # jsonable_encoder walk of the ~150 KB payload took ~10 ms per step.
    payload = astrolabe_service.geometry(
        source=source,
        source_name=name,
        document_id=documentId,
        delta_deg=max(0.0, float(delta)),
        projection=projection,
        lattice=lattice,
        full_sphere=fullSphere,
        panorama=panorama,
        asterisms=asterisms,
        # Star layer field (settings / bright / catalogue) and the
        # comma-separated catalogue codes the user marked on the rim.
        star_field=starField,
        marked=[c for c in (marked or "").split(",") if c],
        # PD reprojection overlay layer (off until tuned); while off the
        # daemon builds none of it. A focused significator joins it.
        pd_overlay=pdOverlay,
        pd_focus=pdFocus or None,
        # Chart time: the Astrolabe's own chart at its own cursor (no rete arc);
        # the astrolabe's time preference, sent like the projection.
        rete_step=reteFacts,
        chart_time=chartTime,
        epoch_parts=epochParts,
        base_star_epoch=baseStarEpoch,
    )
    # A rete step ships only what the arc changes; the frontend turns the
    # rest of its last full payload (astrolabe_rete_facts.py).
    geometry_at = time.perf_counter()
    if reteFacts:
        from .astrolabe_rete_facts import epoch_parts, rete_facts

        if isinstance(baseRing, str):
            baseRing = [member for member in baseRing.split(",") if member]
        members = None if baseRing is None else frozenset(baseRing)
        payload = (epoch_parts(payload, baseStarEpoch) if epochParts
                   else rete_facts(payload, chart_time=chartTime, base_members=members))
    # Always-on and cheap: the speed log splits a rete step's daemon time
    # into this handler and the transport around it.
    payload["handlerMs"] = (time.perf_counter() - started) * 1000.0
    # MEASUREMENT ONLY: where the handler's time went, and the garbage
    # collector's pauses (any thread's) while it ran.
    parts = dict(getattr(astrolabe_service.step_timing, "parts", None) or {})
    parts["gcMs"] = _gc_pause_ms() - gc_before
    parts["geometryMs"] = (geometry_at - started) * 1000.0
    parts["factsMs"] = (time.perf_counter() - geometry_at) * 1000.0
    parts["cpuMs"] = (time.thread_time() - cpu_started) * 1000.0
    payload["handlerParts"] = parts
    return payload


class AstrolabeTimeDragPayload(BaseModel):
    documentId: str
    # The Astrolabe's own civil cursor when the drag began, and the minutes
    # the rete has turned since (one sidereal day per turn).
    anchor: list[int]
    minutes: int
    name: str = "Morinus"
    source: Optional[str] = None
    projection: str = "stereographic"
    lattice: bool = False
    fullSphere: bool = False
    panorama: bool = False
    asterisms: bool = False
    starField: str = "settings"
    marked: Optional[str] = None
    reteFacts: bool = True
    # The star epoch of the client's whole plate (astrolabe_rete_facts.py).
    baseStarEpoch: Optional[float] = None
    # The ids of the client base's polar ring objects (astrolabe_rete_facts.py).
    baseRing: Optional[list[str]] = None


@app.post("/api/astrolabe/time-drag")
def chart_astrolabe_time_drag(payload: AstrolabeTimeDragPayload) -> Response:
    """A chart-time rete drag frame: move the Astrolabe's own cursor to the
    drag's minute (its source chart is untouched), then answer with the plate at that moment (its facts, as a
    chart-time step of ``/api/astrolabe``), so the frame needs one round trip."""
    with user_initiated():
        try:
            workspace_service.astrolabe_time_drag(payload.documentId, payload.anchor, payload.minutes)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
    return chart_astrolabe(
        name=payload.name, source=payload.source, documentId=payload.documentId, delta=0.0,
        projection=payload.projection, lattice=payload.lattice, fullSphere=payload.fullSphere,
        panorama=payload.panorama, asterisms=payload.asterisms, starField=payload.starField,
        marked=payload.marked, pdOverlay=False, pdFocus=None, reteFacts=payload.reteFacts, chartTime=True,
        baseStarEpoch=payload.baseStarEpoch,
        baseRing=",".join(payload.baseRing) if payload.baseRing is not None else None,
    )


@app.get("/api/astrolabe/earth")
def chart_astrolabe_earth(
    name: str = "Morinus",
    source: Optional[str] = None,
    documentId: Optional[str] = None,
) -> dict:
    """Natural Earth land and coastlines in the polar azimuthal plate frame of
    the radix: every place lies under its own zenith. Fixed to the horizon
    frame, so it depends only on the chart longitude and is fetched once."""
    try:
        return astrolabe_service.earth(
            source=source,
            source_name=name,
            document_id=documentId,
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class AstrolabeViewStatePayload(BaseModel):
    state: dict


@app.get("/api/workspace/document/{doc_id}/astrolabe/view-state")
def workspace_astrolabe_view_state(doc_id: str) -> dict:
    """Per-radix Astrolabe rotation and visible-layer state."""
    try:
        return workspace_service.astrolabe_view_state_for_document(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/document/{doc_id}/astrolabe/view-state")
def workspace_store_astrolabe_view_state(
    doc_id: str,
    payload: AstrolabeViewStatePayload,
) -> dict:
    try:
        return workspace_service.store_astrolabe_view_state_for_document(
            doc_id,
            payload.state,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/mundane-chart")
def chart_mundane(name: str = "Morinus", source: Optional[str] = None, documentId: Optional[str] = None) -> dict:
    """Mundane Chart data for a radix: every visible body at its MUNDANE
    position (the Placidian mundane longitude PMP, not the zodiacal longitude),
    the 12 equal mundane house spokes + names, and the ASC/IC/Desc/MC axes — all
    in mundane degrees (0 at the ASC). The mundane positions are the engine's
    speculum values (mundanechart.py:702-715). documentId resolves live
    workspace charts such as unsaved Here-and-Now children."""
    try:
        return mundane_chart_service.data(source=source, source_name=name, document_id=documentId)
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/astrolog-sphere")
def chart_astrolog_sphere(
    name: str = "Morinus",
    source: Optional[str] = None,
    documentId: Optional[str] = None,
    rotation: float = 7.0,
    tilt: float = -7.0,
) -> dict:
    """Astrolog-style chart sphere geometry for a radix.

    The daemon owns the math: current Aries chart positions, house cusps, active
    decan rulers, and active terms/bounds are projected into normalized sphere
    space. The React view only paints the returned lines and glyph anchors.
    """
    try:
        return astrolog_sphere_service.geometry(
            source=source,
            source_name=name,
            document_id=documentId,
            rotation=float(rotation),
            tilt=float(tilt),
        )
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class NotesPayload(BaseModel):
    radix: str
    content: str
    documentId: Optional[str] = None
    scratch: bool = False
    eventId: Optional[str] = None
    recordId: Optional[str] = None
    revision: Optional[str] = None


class NotesScratchPayload(BaseModel):
    radix: str
    documentId: str


def _notes_record_context(
    radix: str,
    document_id: Optional[str],
    scratch: bool,
) -> tuple[str, Optional[str], Optional[str], bool, Optional[str]]:
    if scratch or not document_id:
        return radix, None, document_id, scratch, None
    context = workspace_service.note_record_context(document_id)
    source_name = str(context.get("sourceName") or radix or "")
    record_id = str(context.get("recordId") or "").strip() or None
    owner_document_id = str(context.get("documentId") or document_id).strip() or None
    return source_name, record_id, owner_document_id, bool(context.get("scratch")), context.get("eventId")


@app.get("/api/notes")
def notes_get(
    radix: str,
    document_id: Optional[str] = Query(default=None, alias="documentId"),
    scratch: bool = False,
    eventId: Optional[str] = None,
    recordId: Optional[str] = None,
) -> dict:
    if recordId or eventId:
        return read_note_state(radix, record_id=recordId, event_id=eventId)
    source_name, record_id, owner_document_id, resolved_scratch, event_id = _notes_record_context(
        radix, document_id, scratch,
    )
    return read_note_state(
        source_name,
        record_id=record_id,
        document_id=owner_document_id,
        scratch=resolved_scratch,
        **({'event_id': event_id} if event_id else {}),
    )


@app.post("/api/notes")
def notes_set(payload: NotesPayload) -> dict:
    if not payload.radix:
        raise HTTPException(status_code=400, detail="radix required")
    try:
        # A queued autosave keeps its stable event identity even if the chart
        # has closed or the user has switched to another document meanwhile.
        if payload.recordId or payload.eventId:
            return write_note_state(payload.radix, payload.content, record_id=payload.recordId,
                                    event_id=payload.eventId, expected_revision=payload.revision)
        source_name, record_id, owner_document_id, resolved_scratch, event_id = _notes_record_context(
            payload.radix,
            payload.documentId,
            payload.scratch,
        )
        return write_note_state(
            source_name,
            payload.content,
            record_id=record_id,
            document_id=owner_document_id,
            scratch=resolved_scratch,
            **({'event_id': event_id} if event_id else {}),
            expected_revision=payload.revision,
        )
    except notes_service.NoteConflict as exc:
        raise HTTPException(status_code=409, detail={
            'code': 'note_draft_preserved' if exc.draft_preserved else 'note_identity_conflict',
        }) from exc
    except OSError as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/notes/scratch/discard")
def notes_scratch_discard(payload: NotesScratchPayload) -> dict:
    if not payload.radix or not payload.documentId:
        raise HTTPException(status_code=400, detail="radix and documentId required")
    return discard_scratch_note(payload.radix, payload.documentId)


@app.post("/api/notes/scratch/commit")
def notes_scratch_commit(payload: NotesScratchPayload) -> dict:
    if not payload.radix or not payload.documentId:
        raise HTTPException(status_code=400, detail="radix and documentId required")
    source_name, record_id, owner_document_id, _resolved_scratch, _event_id = _notes_record_context(
        payload.radix,
        payload.documentId,
        scratch=False,
    )
    return commit_scratch_note(
        source_name,
        owner_document_id or payload.documentId,
        record_id=record_id,
    )


# ---------------------------------------------------------------------------
# Options + appearance — canonical options.py exposed for read/patch.
# Each group uses its cheapest valid invalidation; list-only policy must never
# re-render charts. Every accepted change broadcasts options.changed.
# ---------------------------------------------------------------------------


class OptionsPatchPayload(BaseModel):
    # Grouped partial patch, e.g. {"houseSystem": {"hsys": "R"}}.
    colors: Optional[dict] = None
    display: Optional[dict] = None
    # Global Aspect List calculation policy. Kept separate from chart display
    # so changing it can never alter or invalidate chart drawing.
    aspectList: Optional[dict] = None
    houseSystem: Optional[dict] = None
    ayanamsha: Optional[dict] = None
    orbs: Optional[dict] = None
    dignities: Optional[dict] = None
    symbols: Optional[dict] = None
    lunarMansions: Optional[dict] = None
    speculum: Optional[dict] = None
    defaultLocation: Optional[dict] = None
    # PDF chart export appearance. Keep declared here or Pydantic drops the
    # group before options_service._apply_export can persist it.
    export: Optional[dict] = None
    primaryDirections: Optional[dict] = None
    primaryDirectionPreset: Optional[dict] = None
    asteroidSelection: Optional[dict] = None
    # Annual-profection flags (zodprof / usezodprojsprof / profwholesign):
    # the Profections pane Mode select + UseZodProjs check write through here
    # (options_service._apply_profections; wx profectionswnd.py:256-281).
    profections: Optional[dict] = None
    revolutions: Optional[dict] = None
    quickCharts: Optional[dict] = None
    stepAlerts: Optional[dict] = None
    # Per-feature Options-menu dialogs migrated as their own groups:
    #   almutens           -> _apply_almutens (almutenchartdlg scoring weights)
    #   firdaria           -> _apply_firdaria (firdariadlg nocturnal order)
    #   eclipses           -> _apply_eclipses (eclipse chart-moment radio)
    #   relationshipCharts -> _apply_relationship_charts (compositeoptsdlg + launcher)
    #   languages          -> _apply_languages (langsdlg; persistence only)
    # Pydantic silently DROPS fields not declared here (the profections-table
    # lesson) — keep in sync with set_options' group branches.
    almutens: Optional[dict] = None
    firdaria: Optional[dict] = None
    timeLords: Optional[dict] = None
    eclipses: Optional[dict] = None
    #   fixedStars -> _apply_fixed_stars (which-stars SE-catalog picker:
    #   selectedCodes set; options.fixstars key set + alias map + rebuildFixStars)
    fixedStars: Optional[dict] = None
    asteroids: Optional[dict] = None
    relationshipCharts: Optional[dict] = None
    languages: Optional[dict] = None
    # Planets/Points group (Nodes / Fortuna / Syzygy / Arabic Parts):
    # options_service._apply_planets_points. Pydantic silently DROPS fields not
    # declared here (the profections-table lesson) — keep in sync with
    # set_options' group branches.
    planetsPoints: Optional[dict] = None


class AsteroidInstallPayload(BaseModel):
    number: int


class SidebarListPreferencesPatchPayload(BaseModel):
    aspectList: Optional[dict] = None
    transitList: Optional[dict] = None
    synodicList: Optional[dict] = None
    secondaryProgressions: Optional[dict] = None
    vimshottari: Optional[dict] = None


class ArabicPartSpecPayload(BaseModel):
    # One lot-formula calculator state (options_service.preview_arabic_part /
    # _build_part_from_fields). refdeg slots are ints, name strings, or
    # embedded-formula lists (arabicpartsdlg.py parts_refdeg shapes).
    name: Optional[str] = None
    codes: list
    refdeg: Optional[list] = None
    diurnal: bool = False
    gendered: bool = False
    femaleCodes: Optional[list] = None
    femaleRefdeg: Optional[list] = None
    nocturnalCodes: Optional[list] = None
    nocturnalRefdeg: Optional[list] = None


class ArabicPartsImportPayload(BaseModel):
    parts: list


class ThemePresetPayload(BaseModel):
    name: str


class StyleProfileUpsertPayload(BaseModel):
    profile: dict[str, Any]
    activate: bool = False


class StyleProfileActivatePayload(BaseModel):
    profileId: str | None = None


class LegacyStyleMigrationPayload(BaseModel):
    values: dict[str, Any]
    activate: bool = True


class StyleDraftCreatePayload(BaseModel):
    draftId: str | None = None
    sourceProfileId: str | None = None
    sourceThemeName: str | None = None
    profile: dict[str, Any] | None = None
    profileId: str | None = None
    name: str | None = None
    scope: str | None = None
    basePresetId: str | None = None


class StyleDraftPatchPayload(BaseModel):
    # Flat semantic-id delta. ``null`` removes an override and values are
    # normalized through the portable profile validator before publication.
    overrides: dict[str, Any] = Field(default_factory=dict)
    # Direct class-level profile-v2 values stay out of the legacy public token
    # catalog and use their own validated authoring channel.
    authoringOverrides: dict[str, Any] = Field(default_factory=dict)
    # Non-chart application materials use a separate closed class/property
    # grammar and never accept arbitrary CSS.
    appAuthoringOverrides: dict[str, Any] = Field(default_factory=dict)
    # The theme's wheel, per layout: geometry key -> value (null clears), and
    # whole ring compositions. One revision covers appearance and wheel.
    wheelGeometry: dict[str, dict[str, Any]] = Field(default_factory=dict)
    wheelCompositions: dict[str, Any] = Field(default_factory=dict)
    # The writing editor instance, echoed on the push so it recognises itself.
    clientId: str | None = Field(default=None, max_length=64)
    baseRevision: int | None = None


class StyleDraftWheelTemplatePayload(BaseModel):
    layout: str
    presetId: str = Field(max_length=128)
    clientId: str | None = Field(default=None, max_length=64)
    baseRevision: int | None = None


class StyleDraftValidatePayload(BaseModel):
    overrides: dict[str, Any] = Field(default_factory=dict)
    authoringOverrides: dict[str, Any] = Field(default_factory=dict)
    appAuthoringOverrides: dict[str, Any] = Field(default_factory=dict)
    baseRevision: int | None = None


class StyleDraftCommitPayload(BaseModel):
    baseRevision: int | None = None
    activate: bool = False
    discard: bool = False
    sourceThemeName: str | None = None
    expectedWheelRevision: int | None = None


class StyleDraftSaveAsPayload(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    baseRevision: int | None = None
    overrides: dict[str, Any] = Field(default_factory=dict)
    authoringOverrides: dict[str, Any] = Field(default_factory=dict)
    appAuthoringOverrides: dict[str, Any] = Field(default_factory=dict)
    activate: bool = False
    promoteWorkingCopy: bool = False
    sourceThemeName: str | None = None
    expectedWheelRevision: int | None = None


class StyleDraftRevertPayload(BaseModel):
    baseRevision: int | None = None
    factoryDefault: bool = False
    sourceThemeName: str | None = None
    expectedWheelRevision: int | None = None


class StyleLabThemeImportPayload(BaseModel):
    profile: dict[str, Any]


@app.get("/api/about")
def about_get() -> dict:
    """Aries-first About payload with release, license, and lineage metadata.

    Product identity and attribution stay daemon-owned; React localizes and
    renders the structured fields without treating historical credits as the
    product headline.
    """
    try:
        return about_service.get_about()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options")
def options_get() -> dict:
    """Current grouped options (colors / display / houseSystem / ayanamsha /
    orbs / dignities) + the available theme presets."""
    try:
        return options_service.get_options()
    except Exception as exc:
        logging.getLogger(__name__).exception("options-get-failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/options/recover")
def options_recover() -> dict:
    """Preserve saved settings for support and load factory state on restart."""
    try:
        from .settings_recovery import preserve_and_reset_settings

        return preserve_and_reset_settings(options_service.options)
    except Exception as exc:
        logging.getLogger(__name__).exception("options-recovery-failed")
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/wheel-factories")
def options_wheel_factories() -> dict:
    """Original layout templates, independent of active options or drafts."""
    from .wheel_factory import factory_wheel_catalog
    return factory_wheel_catalog()


@app.get("/api/options/wheel-presets")
def options_wheel_presets_get() -> dict:
    return options_service.get_wheel_presets()


@app.post("/api/options/wheel-presets")
def options_wheel_presets_mutate(payload: dict[str, Any]) -> dict:
    from .wheel_preset_service import WheelPresetConflict
    try:
        result = options_service.mutate_wheel_presets(payload)
    except WheelPresetConflict as exc:
        raise HTTPException(status_code=409, detail={
            'message': str(exc), 'current': exc.current,
        }) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if result.get('refreshMode') or result.get('changed'):
        workspace_service.broadcast_options_changed(
            result.get('refreshedDocumentIds'), result.get('refreshMode') or 'display-overlay',
            style_only=not bool(result.get('refreshMode')), list_data_changed=False,
        )
    return result


class WheelRingChoiceClearPayload(BaseModel):
    layout: str
    ring: str


@app.post("/api/options/wheel-ring-choices/clear")
def options_wheel_ring_choice_clear(payload: WheelRingChoiceClearPayload) -> dict:
    """Clear the user's houses/terms/decans choice for one wheel type, so the
    theme's own ring shows again (an options change, not a theme edit)."""
    try:
        result = options_service.clear_wheel_ring_choice(payload.layout, payload.ring)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if result.get("changed"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"), "display-overlay",
            style_only=False, list_data_changed=False,
        )
    return result


@app.get("/api/options/asteroids/catalog")
def options_asteroid_catalog(
    q: str = '',
    limit: int = 120,
) -> dict:
    try:
        return options_service.search_asteroid_catalog(q, limit)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/options/asteroids/install")
def options_asteroid_install(payload: AsteroidInstallPayload) -> dict:
    try:
        return options_service.install_asteroid_ephemeris(payload.number)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/asteroids/selections/export")
def options_asteroid_selections_export(id: Optional[str] = None) -> dict:
    try:
        return options_service.export_asteroid_selections(id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/sidebar-list-preferences")
def options_sidebar_list_preferences_get() -> dict:
    """Durable retained-list controls without chart/list invalidation."""
    try:
        return options_service.get_sidebar_list_preferences()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/options/sidebar-list-preferences")
def options_sidebar_list_preferences_set(
    payload: SidebarListPreferencesPatchPayload,
) -> dict:
    patch = {key: value for key, value in payload.model_dump().items() if value is not None}
    try:
        return options_service.set_sidebar_list_preferences(patch)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/theme-state")
def options_theme_state() -> dict:
    """Ready-to-apply shell/chart theme tokens plus version/hash metadata."""
    try:
        return options_service.get_theme_state()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/style-profiles")
def options_style_profiles() -> dict:
    """Named daemon-owned style profiles; localStorage is never authoritative."""
    try:
        return options_service.get_style_profiles()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/style-profiles/{profile_id}/export")
def options_style_profile_export(profile_id: str) -> dict:
    """Portable semantic-id profile payload suitable for a file export."""
    try:
        return options_service.get_style_profile_export(profile_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/options/style-profiles")
def options_style_profile_save(payload: StyleProfileUpsertPayload) -> dict:
    """Validate and atomically create/update a named portable style profile."""
    try:
        result = options_service.save_style_profile(payload.profile, activate=payload.activate)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if result.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"), result.get("refreshMode"),
            style_only=not result.get("geometryChanged", False), list_data_changed=False
        )
    return result


@app.post("/api/options/style-profiles/import")
def options_style_profile_import(payload: StyleProfileUpsertPayload) -> dict:
    """Import uses the same strict validation and atomic write as profile save."""
    return options_style_profile_save(payload)


@app.post("/api/options/style-profiles/activate")
def options_style_profile_activate(payload: StyleProfileActivatePayload) -> dict:
    """Activate a profile, or pass null to reset to the daemon base theme."""
    try:
        result = options_service.activate_style_profile(payload.profileId)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if result.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"), result.get("refreshMode"),
            style_only=not result.get("geometryChanged", False), list_data_changed=False
        )
    return result


@app.delete("/api/options/style-profiles/{profile_id}")
def options_style_profile_delete(profile_id: str) -> dict:
    try:
        result = options_service.delete_style_profile(profile_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if result.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"), result.get("refreshMode"),
            style_only=not result.get("geometryChanged", False), list_data_changed=False
        )
    return result


@app.post("/api/options/style-profiles/migrate-legacy")
def options_style_profile_migrate_legacy(payload: LegacyStyleMigrationPayload) -> dict:
    """Idempotently convert the quarantined 53-token browser payload."""
    try:
        result = options_service.migrate_legacy_style_tokens(
            payload.values, activate=payload.activate
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if result.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"), result.get("refreshMode"),
            style_only=not result.get("geometryChanged", False), list_data_changed=False
        )
    return result


# ---------------------------------------------------------------------------
# Chart Style Lab — ephemeral, revisioned profile authoring.
# Draft pointer moves never write options and never rebuild a ChartSession.
# The browser applies the published semantic delta to its retained canvas; an
# explicit commit is the only path into the persistent StyleProfileStore.
# ---------------------------------------------------------------------------


def _style_draft_expected(request: Request, base_revision: int | None) -> str | int:
    if_match = request.headers.get("If-Match", "").strip()
    if if_match:
        return if_match
    if base_revision is not None:
        return base_revision
    raise HTTPException(
        status_code=428,
        detail="style draft mutation requires If-Match or baseRevision",
    )


def _set_style_draft_etag(response: Response, payload: dict) -> None:
    etag = payload.get("etag")
    if isinstance(etag, str) and etag:
        response.headers["ETag"] = f'"{etag}"'
    response.headers["Cache-Control"] = "no-store"


def _raise_style_draft_error(exc: Exception) -> None:
    from .style_draft_service import (
        StyleDraftConflictError,
        StyleDraftNotFoundError,
        StyleDraftRejectedError,
    )

    if isinstance(exc, StyleDraftRejectedError):
        raise HTTPException(
            status_code=400,
            detail={"message": str(exc), "rejectedIds": sorted(exc.rejected)},
        ) from exc
    if isinstance(exc, StyleDraftConflictError):
        raise HTTPException(
            status_code=412,
            detail={
                "message": str(exc),
                "current": exc.current,
            },
        ) from exc
    if isinstance(exc, StyleDraftNotFoundError):
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    raise HTTPException(status_code=400, detail=str(exc)) from exc


def _with_wheel_revision(result: dict) -> dict:
    """The published wheel revision after this write's republish.

    Snapshots carry the same number, so the editor keeps painting its own
    acknowledged wheel until a snapshot that includes the write arrives.
    """
    try:
        result["wheelRevision"] = int(getattr(options_service.options, "wheel_preset_revision", 0) or 0)
    except Exception:
        logging.getLogger(__name__).exception("wheel revision read failed")
    return result


def _publish_style_draft(action: str, result: dict, client_id: str | None = None) -> None:
    draft = result.get("draft") if isinstance(result.get("draft"), dict) else None
    if draft is None and isinstance(result.get("overrides"), dict):
        draft = result
    try:
        workspace_service.manager.broadcast_threadsafe({
            "type": "style.draft.changed",
            "action": action,
            "draftId": result.get("draftId") or result.get("discardedDraftId"),
            "revision": result.get("revision"),
            "etag": result.get("etag"),
            "draft": draft,
            "changedTokenIds": list(result.get("changedTokenIds") or []),
            "removedTokenIds": list(result.get("removedTokenIds") or []),
            "changedAuthoringIds": list(result.get("changedAuthoringIds") or []),
            "removedAuthoringIds": list(result.get("removedAuthoringIds") or []),
            "changedAppAuthoringIds": list(
                result.get("changedAppAuthoringIds") or []
            ),
            "removedAppAuthoringIds": list(
                result.get("removedAppAuthoringIds") or []
            ),
            "changedWheelLayouts": list(result.get("changedWheelLayouts") or []),
            "clientId": client_id,
            "refreshMode": "display-overlay",
            "styleOnly": True,
        })
    except Exception:
        # Publication is advisory. The checked mutation already succeeded and
        # must not be reported as failed merely because a browser disconnected.
        logging.getLogger(__name__).exception("style draft event publication failed")
    if action == "patched" and not result.get("changedWheelLayouts"):
        return  # Appearance-only edits never move the wheel.
    # The theme's wheel lives in its draft: republish it for the chart. Runs
    # after the draft mutation returned, so the draft lock is not held.
    try:
        wheel = options_service.refresh_theme_wheel()
        if wheel.get("changed"):
            workspace_service.broadcast_options_changed(
                wheel.get("refreshedDocumentIds"), "display-overlay",
                style_only=False, list_data_changed=False,
            )
    except Exception:
        logging.getLogger(__name__).exception("theme wheel republication failed")


async def _read_limited_request_body(request: Request, maximum: int) -> bytes:
    content_length = request.headers.get("content-length", "").strip()
    if content_length:
        try:
            if int(content_length) > maximum:
                raise HTTPException(status_code=413, detail="font upload is too large")
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="invalid Content-Length") from exc
    body = bytearray()
    async for chunk in request.stream():
        body.extend(chunk)
        if len(body) > maximum:
            raise HTTPException(status_code=413, detail="font upload is too large")
    return bytes(body)


@app.get("/api/style-lab/catalog")
def style_lab_catalog(
    response: Response,
    q: str | None = None,
    scope: str | None = None,
    token_type: str | None = Query(default=None, alias="type"),
) -> dict:
    try:
        result = style_draft_service.catalog(query=q, scope=scope, token_type=token_type)
    except ValueError as exc:
        _raise_style_draft_error(exc)
    response.headers["Cache-Control"] = "no-store"
    return result


@app.get("/api/style-lab/theme-sources")
def style_lab_theme_sources(response: Response) -> dict:
    """Real Aries theme presets, resolved for isolated Style Lab preview."""
    try:
        result = options_service.get_style_lab_theme_sources()
        dirty_sources = {
            str(draft.get("sourceThemeName") or "")
            for draft in style_draft_service.list_drafts().get("drafts") or []
            if draft.get("modifiedFromBaseline") is True
        }
        result["sources"] = [
            {
                **source,
                "modified": str(source.get("name") or "") in dirty_sources,
            }
            for source in result.get("sources") or []
        ]
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    return result


@app.get("/api/style-lab/drafts/{draft_id}/export")
def style_lab_draft_export(draft_id: str, response: Response,
                           source_theme_name: str | None = Query(default=None, alias='sourceThemeName'),
                           expected_wheel_revision: int | None = Query(default=None, alias='expectedWheelRevision')) -> dict:
    """Return a self-contained profile whose appearance is portable."""
    try:
        _require_style_save_context(draft_id, StyleDraftCommitPayload(
            sourceThemeName=source_theme_name, expectedWheelRevision=expected_wheel_revision))
        profile = style_draft_service.export_profile(draft_id, source_theme_name=source_theme_name)
        binding = ({'source_theme_name': source_theme_name, 'expected_wheel_revision': expected_wheel_revision}
                   if source_theme_name is not None or expected_wheel_revision is not None else {})
        result = options_service.build_portable_style_profile_export(profile, **binding)
    except ValueError as exc:
        _raise_style_draft_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    return result


def _user_theme_source(profile_id: str, refusal: str) -> dict:
    sources = options_service.get_style_lab_theme_sources().get("sources") or []
    source = next(
        (
            candidate
            for candidate in sources
            if isinstance(candidate, dict)
            and candidate.get("profileId") == profile_id
            and candidate.get("deletable") is True
        ),
        None,
    )
    if source is None:
        raise ValueError(refusal)
    return source


class StyleThemeRenamePayload(BaseModel):
    name: str = Field(min_length=1, max_length=80)


@app.patch("/api/style-lab/themes/{profile_id}")
def style_lab_theme_rename(profile_id: str, payload: StyleThemeRenamePayload, response: Response) -> dict:
    """Rename one user-authored theme; its selector and drafts keep their identity."""
    name = payload.name.strip()
    try:
        if not name:
            raise ValueError("theme name must contain 1 to 80 characters")
        source = _user_theme_source(profile_id, "only saved user themes can be renamed")
        result = options_service.rename_style_profile(profile_id, name)
        drafts = style_draft_service.rename_source(str(source.get("name") or ""), name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if result.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"),
            result.get("refreshMode"),
            style_only=True,
            list_data_changed=False,
        )
    for draft in drafts:
        _publish_style_draft("renamed", {**draft, "draft": draft})
    response.headers["Cache-Control"] = "no-store"
    return {"renamed": True, "profileId": profile_id, "themeName": str(source.get("name") or ""), "label": name}


@app.delete("/api/style-lab/themes/{profile_id}")
def style_lab_theme_delete(profile_id: str, response: Response) -> dict:
    """Delete one user-authored theme while keeping bundled presets immutable."""
    try:
        source = _user_theme_source(profile_id, "only saved user themes can be deleted")
        result = options_service.delete_style_profile(profile_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if result.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"),
            result.get("refreshMode"),
            style_only=True,
            list_data_changed=False,
        )
    response.headers["Cache-Control"] = "no-store"
    return {
        **result,
        "deleted": True,
        "deletedProfileId": profile_id,
        "deletedThemeName": str(source.get("name") or ""),
    }


@app.get("/api/style-lab/authoring-schema")
def style_lab_authoring_schema(response: Response) -> dict:
    from .style_authoring_service import authoring_schema

    response.headers["Cache-Control"] = "no-store"
    return authoring_schema()


@app.get("/api/style-lab/app-authoring-schema")
def style_lab_app_authoring_schema(response: Response) -> dict:
    from .app_style_authoring_service import app_authoring_schema

    response.headers["Cache-Control"] = "no-store"
    return app_authoring_schema()


@app.get("/api/style-lab/catalog/{semantic_id}")
def style_lab_catalog_token(semantic_id: str, response: Response) -> dict:
    try:
        result = style_draft_service.catalog_token(semantic_id)
    except ValueError as exc:
        _raise_style_draft_error(exc)
    response.headers["Cache-Control"] = "no-store"
    return result


@app.get("/api/style-lab/fonts")
def style_lab_font_list(response: Response) -> dict:
    try:
        result = style_font_store().list_assets()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    return result


@app.post("/api/style-lab/fonts", status_code=201)
async def style_lab_font_add(
    request: Request,
    response: Response,
    file_name: str = Query(alias="fileName", min_length=1, max_length=240),
    role: str = Query(default="text"),
    license_note: str = Query(default="", alias="licenseNote", max_length=1000),
) -> dict:
    from .style_font_service import MAX_FONT_BYTES

    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if content_type != "application/octet-stream":
        raise HTTPException(
            status_code=415,
            detail="font upload requires application/octet-stream",
        )
    try:
        font_data = await _read_limited_request_body(request, MAX_FONT_BYTES)
        result = style_font_store().add(
            font_data,
            original_name=file_name,
            role=role,
            license_note=license_note,
        )
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    return result


@app.get("/api/style-lab/fonts/{asset_id}/file")
def style_lab_font_file(asset_id: str):
    try:
        store = style_font_store()
        asset = store.asset(asset_id)
        path = store.asset_path(asset_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return FileResponse(
        path,
        media_type=str(asset.get("mediaType") or "application/octet-stream"),
        headers={"Cache-Control": "private, max-age=31536000, immutable"},
    )


@app.get("/api/style-lab/drafts")
def style_lab_draft_list(response: Response) -> dict:
    result = style_draft_service.list_drafts()
    response.headers["Cache-Control"] = "no-store"
    return result


@app.get("/api/style-lab/working-draft")
def style_lab_working_draft(
    response: Response,
    source_theme_name: str = Query(alias="sourceThemeName"),
) -> dict:
    """Recover the modified working copy for one saved theme."""
    try:
        result = style_draft_service.get_draft_for_source(source_theme_name)
    except ValueError as exc:
        _raise_style_draft_error(exc)
    _set_style_draft_etag(response, result)
    return result


@app.post("/api/style-lab/drafts", status_code=201)
def style_lab_draft_create(payload: StyleDraftCreatePayload, response: Response) -> dict:
    try:
        source_count = sum((
            payload.profile is not None,
            payload.sourceProfileId is not None,
            payload.sourceThemeName is not None,
        ))
        if source_count > 1:
            raise ValueError("pass profile, sourceProfileId, or sourceThemeName, not more than one")
        source_profile = payload.profile
        if payload.sourceProfileId is not None:
            if payload.sourceProfileId == "active":
                source_profile = options_service.get_active_style_profile()
                if source_profile is None:
                    raise HTTPException(status_code=404, detail="there is no active style profile")
            else:
                source_profile = options_service.get_style_profile_export(payload.sourceProfileId)
        elif payload.sourceThemeName is not None:
            source_profile = options_service.get_style_lab_theme_profile(payload.sourceThemeName)
        if source_profile is not None:
            source_profile = options_service.migrate_wheel_profile(source_profile)
        resolved_base_preset_id = (
            payload.basePresetId
            if payload.basePresetId is not None
            else (source_profile or {}).get("basePresetId")
        )
        options_service.validate_style_profile_base({"basePresetId": resolved_base_preset_id})
        result = style_draft_service.create_draft(
            draft_id=payload.draftId,
            profile=source_profile,
            profile_id=(
                payload.profileId
                if payload.profileId is not None
                else (source_profile or {}).get("id")
                if payload.sourceThemeName is not None
                else None
            ),
            name=payload.name,
            scope=payload.scope,
            base_preset_id=payload.basePresetId,
            source_theme_name=payload.sourceThemeName,
        )
        result = style_draft_service.ensure_wheel_baseline(
            result['id'], options_service.capture_style_lab_wheel_baseline)
    except HTTPException:
        raise
    except ValueError as exc:
        _raise_style_draft_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    _set_style_draft_etag(response, result)
    _publish_style_draft("created", result)
    return result


@app.get("/api/style-lab/drafts/{draft_id}")
def style_lab_draft_get(draft_id: str, response: Response) -> dict:
    try:
        result = style_draft_service.ensure_wheel_baseline(
            draft_id, options_service.capture_style_lab_wheel_baseline)
    except ValueError as exc:
        _raise_style_draft_error(exc)
    _set_style_draft_etag(response, result)
    return result


def _require_theme_appearance_patch(*channels: dict) -> None:
    from .wheel_geometry_ownership import geometry_overrides
    if any(geometry_overrides(channel) for channel in channels):
        # Stable protocol code; the editor renders its localized error label.
        raise ValueError('wheel-geometry-requires-preset-draft')


def _require_style_save_context(draft_id: str, payload) -> None:
    """A sourced theme save must name the source and its checked wheel state."""
    from .style_draft_service import StyleDraftConflictError
    draft = style_draft_service.get_draft(draft_id)
    if draft.get('sourceThemeName') and (
            payload.sourceThemeName != draft['sourceThemeName'] or payload.expectedWheelRevision is None):
        raise StyleDraftConflictError(draft)


@app.patch("/api/style-lab/drafts/{draft_id}")
def style_lab_draft_patch(
    draft_id: str,
    payload: StyleDraftPatchPayload,
    request: Request,
    response: Response,
) -> dict:
    expected = _style_draft_expected(request, payload.baseRevision)
    try:
        _require_theme_appearance_patch(payload.overrides, payload.authoringOverrides)
        if payload.wheelGeometry or payload.wheelCompositions:
            # A draft parked before wheels joined the theme starts from its
            # saved wheel, so "modified" compares against that wheel.
            before = style_draft_service.get_draft(draft_id)
            seeded = style_draft_service.ensure_wheel_baseline(
                draft_id, options_service.capture_style_lab_wheel_baseline)
            # Seeding is not an edit: a write based on the revision before it
            # still applies.
            if seeded["revision"] != before["revision"] and expected in (before["revision"], before["etag"]):
                expected = seeded["revision"]
        result = style_draft_service.patch_draft(
            draft_id,
            payload.overrides,
            authoring_overrides=payload.authoringOverrides,
            app_authoring_overrides=payload.appAuthoringOverrides,
            wheel_geometry=payload.wheelGeometry,
            wheel_compositions=payload.wheelCompositions,
            expected=expected,
        )
    except ValueError as exc:
        _raise_style_draft_error(exc)
    _set_style_draft_etag(response, result)
    if result.get("changed"):
        _publish_style_draft("patched", result, payload.clientId)
    return _with_wheel_revision(result)


def _write_theme_wheel_choice(draft_id: str, choose, request: Request, response: Response,
                              base_revision: int | None, client_id: str | None) -> dict:
    """One wheel write to the theme being edited: ``choose()`` computes the
    design under the options lock (``None``: nothing to write), the draft is
    written outside it, then the wheel is republished. The window must hold
    the active theme's document (409 names the active theme otherwise)."""
    from .wheel_preset_service import WheelPresetError
    expected = _style_draft_expected(request, base_revision)
    try:
        choice = choose()
        current = style_draft_service.get_draft(draft_id)
        if current.get("sourceThemeName") != choice["sourceThemeName"]:
            # The window holds another theme's document; it loads the active one.
            raise HTTPException(status_code=409, detail={
                "message": "wheel-style-theme-changed",
                "sourceThemeName": choice["sourceThemeName"],
            })
        if choice["design"] is not None:
            # A copy records which style the wheel now comes from; Revert keeps it.
            result = style_draft_service.apply_wheel_design(
                draft_id, choice["layout"], choice["design"], expected=expected,
                **({"origin": choice["origin"]} if "origin" in choice else {}))
        else:
            result = {**current, "draft": current, "changedWheelLayouts": [],
                      "changed": False, "refreshMode": None}
        selected = options_service.select_wheel_style(
            choice["layout"], choice["selection"], copied=bool(result.get("changed")))
    except HTTPException:
        raise
    except WheelPresetError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except ValueError as exc:
        _raise_style_draft_error(exc)
    _set_style_draft_etag(response, result)
    if selected.get("changed"):
        workspace_service.broadcast_options_changed(
            selected.get("refreshedDocumentIds"), selected.get("refreshMode") or "display-overlay",
            style_only=not bool(selected.get("refreshMode")), list_data_changed=False,
        )
    if result.get("changed"):
        # The wheel was already republished above.
        _publish_style_draft("patched", {**result, "changedWheelLayouts": []}, client_id)
    return {**_with_wheel_revision(result), "wheelPresets": selected["wheelPresets"]}


@app.post("/api/style-lab/drafts/{draft_id}/wheel-template")
def style_lab_draft_wheel_template(
    draft_id: str,
    payload: StyleDraftWheelTemplatePayload,
    request: Request,
    response: Response,
) -> dict:
    """Choose a wheel style for the theme being edited (one undoable edit).

    Named styles are templates: the theme's draft receives its own copy. A
    wheel type's factory original resumes the theme's own wheel, so choosing
    it copies nothing and leaves the theme unedited. The reply is the draft
    plus ``wheelPresets`` (the labels). Switching the wheel type on screen is
    a separate options write.
    """
    return _write_theme_wheel_choice(
        draft_id, lambda: options_service.wheel_style_choice(payload.presetId, payload.layout),
        request, response, payload.baseRevision, payload.clientId)


class StyleDraftWheelRevertPayload(BaseModel):
    layout: str
    clientId: str | None = Field(default=None, max_length=64)
    baseRevision: int | None = None


@app.post("/api/style-lab/drafts/{draft_id}/wheel-revert")
def style_lab_draft_wheel_revert(
    draft_id: str,
    payload: StyleDraftWheelRevertPayload,
    request: Request,
    response: Response,
) -> dict:
    """One wheel type's Revert: the theme's wheel returns to what it was
    built from (its recorded origin, the shipped theme's wheel, or the
    factory wheel). The origin record stays."""
    return _write_theme_wheel_choice(
        draft_id, lambda: options_service.wheel_revert_choice(payload.layout),
        request, response, payload.baseRevision, payload.clientId)


@app.post("/api/style-lab/drafts/{draft_id}/validate")
def style_lab_draft_validate(
    draft_id: str,
    payload: StyleDraftValidatePayload,
    request: Request,
    response: Response,
) -> dict:
    expected = request.headers.get("If-Match", "").strip() or payload.baseRevision
    try:
        _require_theme_appearance_patch(payload.overrides, payload.authoringOverrides)
        result = style_draft_service.validate_draft(
            draft_id,
            payload.overrides,
            authoring_overrides=payload.authoringOverrides,
            app_authoring_overrides=payload.appAuthoringOverrides,
            expected=expected,
        )
        options_service.validate_style_profile_base(result.get("profile"))
    except ValueError as exc:
        _raise_style_draft_error(exc)
    _set_style_draft_etag(response, result)
    return result


@app.post("/api/style-lab/drafts/{draft_id}/commit")
def style_lab_draft_commit(
    draft_id: str,
    payload: StyleDraftCommitPayload,
    request: Request,
    response: Response,
) -> dict:
    expected = _style_draft_expected(request, payload.baseRevision)
    try:
        if payload.activate:
            raise ValueError(
                "Style Lab commits never activate application styles; activate a saved profile separately"
            )
        _require_style_save_context(draft_id, payload)
        result = style_draft_service.commit_draft(
            draft_id,
            expected=expected,
            source_theme_name=payload.sourceThemeName,
            persist=lambda profile: options_service.save_style_profile(
                profile,
                activate=False,
                capture_wheel_composition=True,
                **({'source_theme_name': payload.sourceThemeName,
                    'expected_wheel_revision': payload.expectedWheelRevision}
                   if payload.sourceThemeName is not None or payload.expectedWheelRevision is not None else {}),
            ),
            discard=payload.discard,
        )
    except ValueError as exc:
        _raise_style_draft_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    persistence = result.get("persistence") or {}
    if persistence.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            persistence.get("refreshedDocumentIds"),
            persistence.get("refreshMode"),
            style_only=True,
            list_data_changed=False,
        )
    _set_style_draft_etag(response, result)
    _publish_style_draft("committed", result)
    return result


@app.post("/api/style-lab/drafts/{draft_id}/save-as")
def style_lab_draft_save_as(
    draft_id: str,
    payload: StyleDraftSaveAsPayload,
    request: Request,
    response: Response,
) -> dict:
    expected = _style_draft_expected(request, payload.baseRevision)
    try:
        _require_theme_appearance_patch(payload.overrides, payload.authoringOverrides)
        _require_style_save_context(draft_id, payload)
        result = style_draft_service.save_draft_as(
            draft_id,
            name=payload.name,
            expected=expected,
            source_theme_name=payload.sourceThemeName,
            overrides=payload.overrides,
            authoring_overrides=payload.authoringOverrides,
            app_authoring_overrides=payload.appAuthoringOverrides,
            persist=lambda profile: options_service.save_style_profile(
                profile,
                activate=False,
                capture_wheel_composition=True,
                **({'source_theme_name': payload.sourceThemeName,
                    'expected_wheel_revision': payload.expectedWheelRevision}
                   if payload.sourceThemeName is not None or payload.expectedWheelRevision is not None else {}),
            ),
            clear_source=payload.promoteWorkingCopy,
        )
    except ValueError as exc:
        _raise_style_draft_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    if payload.activate:
        activation = options_service.apply_theme_preset(
            str(result.get("themeSelector") or "")
        )
        result["activation"] = activation
        workspace_service.broadcast_options_changed(
            activation.get("refreshedDocumentIds"),
            activation.get("refreshMode"),
            style_only=not bool(activation.get("wheelStateChanged")),
            list_data_changed=False,
        )
    _set_style_draft_etag(response, result)
    _publish_style_draft("saved-as", result)
    return result


@app.post("/api/style-lab/drafts/{draft_id}/revert")
def style_lab_draft_revert(
    draft_id: str,
    payload: StyleDraftRevertPayload,
    request: Request,
    response: Response,
) -> dict:
    expected = _style_draft_expected(request, payload.baseRevision)
    try:
        _require_style_save_context(draft_id, payload)
        binding = ({'source_theme_name': payload.sourceThemeName,
                    'expected_wheel_revision': payload.expectedWheelRevision}
                   if payload.sourceThemeName is not None or payload.expectedWheelRevision is not None else {})
        if payload.factoryDefault:
            draft = style_draft_service.get_draft(draft_id)
            source_theme_name = str(draft.get("sourceThemeName") or "")
            if not source_theme_name or source_theme_name.startswith("profile:"):
                raise ValueError("only system themes have factory defaults")
            factory = options_service.get_style_lab_factory_theme_profile(
                source_theme_name
            )
            result = style_draft_service.restore_draft(
                draft_id,
                factory,
                expected=expected,
                source_theme_name=payload.sourceThemeName,
                persist=lambda profile: options_service.restore_factory_style_profile(profile, **binding),
            )
        else:
            result = style_draft_service.revert_draft(
                draft_id,
                expected=expected,
                source_theme_name=payload.sourceThemeName,
                restore_wheel=lambda profile: options_service.restore_style_lab_wheel_baseline(profile, **binding),
            )
    except ValueError as exc:
        _raise_style_draft_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    persistence = result.get("persistence") or (result if result.get('wheelPresets') else {})
    if persistence.get('wheelPresets'):
        result['wheelPresets'] = persistence['wheelPresets']
    if persistence.get("refreshMode"):
        workspace_service.broadcast_options_changed(
            persistence.get("refreshedDocumentIds"),
            persistence.get("refreshMode"),
            style_only=not bool(persistence.get("geometryChanged")),
            list_data_changed=False,
        )
    _set_style_draft_etag(response, result)
    if result.get("changed"):
        _publish_style_draft("reverted", result)
        result['wheelPresets'] = options_service.get_wheel_presets()
    return result


@app.post("/api/style-lab/themes/import", status_code=201)
def style_lab_theme_import(
    payload: StyleLabThemeImportPayload,
    response: Response,
) -> dict:
    try:
        result = style_draft_service.import_profile(
            payload.profile,
            persist=lambda profile: options_service.save_style_profile(
                profile,
                activate=False,
            ),
        )
    except ValueError as exc:
        _raise_style_draft_error(exc)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    _set_style_draft_etag(response, result)
    _publish_style_draft("imported", result)
    return result


@app.delete("/api/style-lab/drafts/{draft_id}")
def style_lab_draft_discard(
    draft_id: str,
    request: Request,
    response: Response,
    base_revision: int | None = Query(default=None, alias="baseRevision"),
) -> dict:
    expected = _style_draft_expected(request, base_revision)
    try:
        result = style_draft_service.discard_draft(draft_id, expected=expected)
    except ValueError as exc:
        _raise_style_draft_error(exc)
    response.headers["Cache-Control"] = "no-store"
    _publish_style_draft("discarded", result)
    return result


@app.get("/api/options/quickcharts-prompt-predicate")
def options_quickcharts_prompt_predicate() -> dict:
    """Saved quick-chart prompt predicate (morin._should_prompt_quickcharts,
    morin.py:11607). Gates the profections source-datetime prompt; React reads
    this and never infers it locally."""
    try:
        return options_service.get_quickcharts_prompt_predicate()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/progression-launch-predicate")
def options_progression_launch_predicate() -> dict:
    """Saved progression launcher mode.

    Mirrors morin._secondary_progression_launch_mode (morin.py:11620) for the
    Chart/Table/Both branch shared by list-capable progression launches.
    """
    try:
        return options_service.get_progression_launch_predicate()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/primary-directions-launch-predicate")
def options_primary_directions_launch_predicate() -> dict:
    """Saved Primary Directions launcher mode (Chart/Table/Both)."""
    try:
        return options_service.get_primary_directions_launch_predicate()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/revolution-location-predicate")
def options_revolution_location_predicate(kind: str, planetType: Optional[int] = None) -> dict:
    """Saved Revolution location-mode predicate.

    The wx source prompts for Solar/Lunar/Planetary Return place only when the
    corresponding saved Revolution option is Ask (value 1). React uses this as
    the prompt gate and does not infer it locally.
    """
    try:
        return options_service.get_revolution_location_predicate(kind, planetType)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/options")
def options_set(payload: OptionsPatchPayload, origin: Optional[str] = None) -> dict:
    """Apply a partial grouped patch to the live canonical options object.

    ``origin`` is echoed on the resulting ``options.changed`` event so the
    window that already holds this response need not read options again.
    """
    patch = {k: v for k, v in payload.model_dump().items() if v is not None}
    try:
        result = options_service.set_options(patch)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    theme_draft = result.pop("styleDraft", None)
    if theme_draft is not None and theme_draft.get("changed"):
        # A Settings font choice edited the active theme's working copy: tell
        # every window holding it (the main window paints it).
        _publish_style_draft("patched", theme_draft, None)
    if result.get("refreshMode") or result.get("inspectorDataChanged"):
        workspace_service.broadcast_options_changed(
            result.get("refreshedDocumentIds"),
            result.get("refreshMode"),
            style_only=result.get("refreshMode") == "ui-style",
            list_data_changed=result.get("listDataChanged", True),
            retained_list_target=result.get("retainedListTarget"),
            list_data_domain=result.get("listDataDomain"),
            inspector_data_changed=result.get("inspectorDataChanged", False),
            origin=origin,
        )
    return result


@app.post("/api/options/arabic-parts/preview")
def options_arabic_parts_preview(payload: ArabicPartSpecPayload) -> dict:
    """Parse + format a candidate lot formula (the wx calculator's live
    Formula column, arabicpartsdlg.py:110-111). No options are written; the
    Python brain owns all formula semantics."""
    try:
        return options_service.preview_arabic_part(
            {k: v for k, v in payload.model_dump().items() if v is not None})
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/options/arabic-parts/export")
def options_arabic_parts_export() -> PlainTextResponse:
    """JSON export of all user-defined Arabic Parts — byte-compatible with the
    wx OnExport file (arabicpartsdlg.py:2426-2469), serialized by Python so the
    bytes match json.dump(..., ensure_ascii=False, indent=2)."""
    try:
        text = options_service.export_arabic_parts_text()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    return PlainTextResponse(text, media_type="application/json")


@app.post("/api/options/arabic-parts/import")
def options_arabic_parts_import(payload: ArabicPartsImportPayload) -> dict:
    """Append parts from a JSON export (wx OnImport semantics — duplicate/
    invalid items are skipped, name references resolved in a second pass,
    arabicpartsdlg.py:2478-2660), then refresh + broadcast like any options
    patch. Returns imported/skipped/unresolved counts."""
    try:
        result = options_service.import_arabic_parts(payload.parts)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode"),
    )
    return result


@app.post("/api/options/theme")
def options_theme(payload: ThemePresetPayload) -> dict:
    """Apply a colorsdlg palette preset, then re-render open charts and broadcast."""
    try:
        result = options_service.apply_theme_preset(payload.name)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode") or "display-overlay",
        list_data_changed=False,
    )
    return result


@app.post("/api/options/colors/defaults")
def options_colors_defaults() -> dict:
    """Restore colorsdlg's default color table, then re-render open charts."""
    try:
        result = options_service.reset_color_defaults()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode"),
        list_data_changed=False,
    )
    return result


@app.post("/api/options/defaults")
def options_reset_all_defaults() -> dict:
    """Restore Default — reset EVERY option to its factory default and delete the
    persisted user pickles (headless analogue of morin.onReload, morin.py:21034),
    then re-render every open chart and broadcast options.changed."""
    try:
        result = options_service.reset_all_defaults()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode"),
    )
    return result


@app.post("/api/options/cycle-secondary")
def options_cycle_secondary() -> dict:
    """Advance the radix secondary-view overlay one step (Ctrl+G — headless
    analogue of morin.onCycleNatalSecondaryRing, morin.py:1001), then re-render
    every open chart and broadcast options.changed."""
    try:
        result = options_service.cycle_radix_secondary()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode"),
        list_data_changed=result.get("listDataChanged", True),
        retained_list_target=result.get("retainedListTarget"),
        list_data_domain=result.get("listDataDomain"),
    )
    return result


@app.post("/api/options/toggle-houses")
def options_toggle_houses() -> dict:
    """Flip the "Houses" appearance option (H — headless analogue of
    morin.onToggleHouses, morin.py:19535), then re-render every open chart and
    broadcast options.changed."""
    try:
        result = options_service.toggle_houses(compact=True)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode"),
        list_data_changed=False,
        house_visibility=result["houses"],
        house_visibility_revision=result["wheelPresetRevision"],
    )
    return result


@app.post("/api/options/toggle-aspects")
def options_toggle_aspects() -> dict:
    """Flip the Appearance Aspects master option, then re-render every open
    chart and broadcast options.changed."""
    try:
        result = options_service.toggle_aspects()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode"),
        list_data_changed=result.get("listDataChanged", True),
        retained_list_target=result.get("retainedListTarget"),
        list_data_domain=result.get("listDataDomain"),
    )
    return result


@app.post("/api/options/toggle-minor-aspects")
def options_toggle_minor_aspects(exclusive: bool = False) -> dict:
    """Flip the global or exclusive-click minor aspect draw setting, then
    re-render every open chart and broadcast options.changed."""
    try:
        result = options_service.toggle_minor_aspects(exclusive=exclusive)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    workspace_service.broadcast_options_changed(
        result.get("refreshedDocumentIds"),
        result.get("refreshMode"),
        list_data_changed=result.get("listDataChanged", True),
        inspector_data_changed=True,
        retained_list_target=result.get("retainedListTarget"),
        list_data_domain=result.get("listDataDomain"),
    )
    return result


# ---------------------------------------------------------------------------
# Workspace — the daemon owns ONE WorkspaceSessionController (slice 2).
# Commands apply to the in-memory controller and trigger a WS broadcast.
# ---------------------------------------------------------------------------


class WorkspaceOpenPayload(BaseModel):
    kind: str = "chart"
    sourceName: str = "Morinus"
    source: Optional[str] = None
    recordIndex: Optional[int] = None
    parentDocumentId: Optional[str] = None
    featureKind: Optional[str] = None
    comparisonName: Optional[str] = None
    when: Optional[str] = None
    # planetary-return only: which body's return to build (revolutions.py
    # PLANETARY_SPECS ids: MERCURY=2 VENUS=3 MARS=4 JUPITER=5 SATURN=6 URANUS=7
    # NEPTUNE=8 PLUTO=9, revolutions.py:91-98). Ignored otherwise.
    planetType: Optional[int] = None
    binding: Optional[dict] = None
    reuseExisting: bool = False
    # Map-owned technique tab under an Astrocart document ("lewis_ccg").
    astrocartTechnique: Optional[str] = None


class AstrocartLayerOptionsPayload(BaseModel):
    progressedAnglesRa: bool


class SidebarSectionCollapsedPayload(BaseModel):
    sectionLabel: str
    collapsed: bool


class SidebarActionOrderPayload(BaseModel):
    sectionLabel: str
    actionId: str
    beforeId: Optional[str] = None


class SidebarActionsHiddenPayload(BaseModel):
    sectionLabel: str
    actionIds: list[str]
    hidden: bool


class BottomPaneDocumentPayload(BaseModel):
    tables: list[str]


class WorkspaceActivatePayload(BaseModel):
    docId: str


class WorkspaceClosePayload(BaseModel):
    docId: str
    cascade: bool = True


class WorkspaceOpenSynastryPayload(BaseModel):
    parentRadixId: str
    comparisonName: str
    comparisonSource: Optional[str] = None
    comparisonRecordIndex: Optional[int] = None


class WorkspaceOpenSynastryPairPayload(BaseModel):
    centerName: str
    centerSource: Optional[str] = None
    centerRecordIndex: Optional[int] = None
    comparisonName: str
    comparisonSource: Optional[str] = None
    comparisonRecordIndex: Optional[int] = None


class WorkspaceOpenAstrocartPayload(BaseModel):
    parentRadixId: str
    # Optional solar-eclipse path overlay request — the wx twin is
    # morin.show_eclipse_path_on_map (morin.py:16211-16227) passing the
    # eclipse event into AstrocartPanel.set_eclipse_event.
    eclipseJd: Optional[float] = None
    eclipseRetflag: Optional[int] = None


class WorkspaceOpenDirectionsPayload(BaseModel):
    parentRadixId: str
    customSignificator: Optional[dict[str, Any]] = None


class WorkspaceOpenTransitSearchPayload(BaseModel):
    parentDocumentId: str
    significatorId: Optional[str] = None
    chartRole: Optional[str] = None
    customPoints: list[dict] = Field(default_factory=list)


class WorkspaceOpenAstrolabePayload(BaseModel):
    parentRadixId: str


class WorkspaceOpenAstrologSpherePayload(BaseModel):
    parentRadixId: str





class WorkspaceOpenEphemerisPayload(BaseModel):
    parentRadixId: str


class WorkspaceMovePayload(BaseModel):
    docId: str
    beforeId: Optional[str] = None  # None -> move to end of sibling group


class WorkspaceDragContextPayload(BaseModel):
    docId: str


class WorkspacePreviewMoveIntentPayload(BaseModel):
    sourceDocumentId: str
    targetDocumentId: Optional[str] = None
    beforeId: Optional[str] = None
    rootBeforeId: Optional[str] = None
    preferAttach: bool = False


class WorkspaceApplyMoveIntentPayload(BaseModel):
    sourceDocumentId: str
    moveIntent: Optional[dict] = None


class WorkspaceApplyDragConversionPayload(BaseModel):
    sourceDocumentId: str
    targetDocumentId: str
    action: str


class WorkspaceNavigatePayload(BaseModel):
    docId: str
    unit: str = "day"
    delta: int = 1


class PdSpeculumMomentPayload(BaseModel):
    docId: str
    unit: Optional[str] = None
    delta: int = 0
    date: Optional[str] = None


class WorkspaceNavigateKeyPayload(BaseModel):
    docId: str
    key: str  # 'left' | 'right' | 'up' | 'down' | 'space'
    shift: bool = False
    alt: bool = False
    # workspace_service.NAVIGATE_MAX_REPEAT: the bar's largest step size.
    repeat: int = Field(default=1, ge=1, le=999)
    includeSnapshot: bool = True
    # False while the dashboard view is hidden: the step skips its module data.
    dashboardVisible: bool = True
    # Visible surfaces that follow the step (live_surface_service), in priority order.
    liveSurfaces: list["LiveSurfaceRequest"] = Field(default_factory=list, max_length=8)
    # A chart-time Astrolabe stepping its own cursor (docId is the Astrolabe):
    # the response carries the plate at the new moment instead of a wheel snapshot.
    astrolabe: Optional["AstrolabeStepQuery"] = None


class AstrolabeStepQuery(BaseModel):
    """The plate query of ``/api/astrolabe`` for a chart-time step."""
    documentId: str
    name: str = "Morinus"
    source: Optional[str] = None
    projection: str = "stereographic"
    lattice: bool = False
    fullSphere: bool = False
    panorama: bool = False
    asterisms: bool = False
    starField: str = "settings"
    marked: Optional[str] = None
    pdOverlay: bool = False
    pdFocus: Optional[str] = None
    reteFacts: bool = True
    # The star epoch of the client's whole plate (astrolabe_rete_facts.py).
    baseStarEpoch: Optional[float] = None
    # The ids of the client base's polar ring objects: those staying ship
    # their moving fields only (astrolabe_rete_facts.py); None ships them whole.
    baseRing: Optional[list[str]] = Field(default=None, max_length=512)


class LiveSurfaceRequest(BaseModel):
    key: str = Field(min_length=1, max_length=200)
    kind: Literal["table", "inspector", "inspector-flag"]
    documentId: str
    tableId: Optional[str] = None
    # "speculum-inspector": only what the Inspector's compact Speculum reads.
    view: Optional[Literal["speculum-inspector"]] = None
    regionKind: Optional[str] = None
    objectId: Optional[str] = None
    chartRole: str = "primary"
    ringIndex: Optional[int] = None


WorkspaceNavigateKeyPayload.model_rebuild()


class WorkspaceToggleComparisonPayload(BaseModel):
    docId: str
    viewSide: Optional[str] = None


class WorkspaceSynastryCompositePayload(BaseModel):
    docId: str
    variant: Optional[str] = None
    viewSide: Optional[str] = None


class WorkspaceOpenHereNowPayload(BaseModel):
    when: Optional[str] = None


class WorkspaceContextMenuPayload(BaseModel):
    docId: Optional[str] = None
    region: Optional[dict] = None


class WorkspaceContextMenuActionPayload(BaseModel):
    actionId: str
    payload: Optional[dict] = None


class WorkspaceDocumentContextMenuPayload(BaseModel):
    docId: str


class SurveilCreateStudyPayload(BaseModel):
    name: str


class SurveilSetActiveStudyPayload(BaseModel):
    name: str


class SurveilMarkEnabledPayload(BaseModel):
    study: str
    markId: str
    enabled: bool


class SurveilRemoveMarkPayload(BaseModel):
    study: str
    markId: str


class SurveilClearStudyPayload(BaseModel):
    name: str


class SurveilOpenSourcePayload(BaseModel):
    sourceRef: Optional[dict] = None
    sourceName: Optional[str] = None


class TransitSearchPayload(BaseModel):
    documentId: str
    fromDate: str
    toDate: str
    techniques: list[str] = Field(default_factory=list)
    promittorIds: list[str] = Field(default_factory=list)
    significatorIds: list[str] = Field(default_factory=list)
    aspects: list[str] = Field(default_factory=list)
    includeSignChanges: bool = False
    includeTemporal: bool = False
    includeOrbTemporal: bool = False
    partFilter: str = ""
    progressionMethod: Optional[int] = None
    objectMotionFilters: dict[str, str] = Field(default_factory=dict)
    promittorMotion: str = ""
    significatorMotion: str = ""
    moonPhase: str = ""
    lunationOrb: float = 3.0
    limit: int = 500
    persistSettings: bool = True
    ownerScope: str = "search"
    ownerGeneration: Optional[int] = None
    cursorDirection: Optional[str] = None
    cursorRowBudget: Optional[int] = None
    cursorAnchorDate: Optional[str] = None
    cursorRangeFrom: Optional[str] = None
    cursorRangeTo: Optional[str] = None


class TransitSearchContextPayload(BaseModel):
    documentId: str
    significatorId: Optional[str] = None
    chartRole: Optional[str] = None
    customPoints: list[dict] = Field(default_factory=list)


class TransitSearchContextRunPayload(TransitSearchContextPayload):
    fromDate: str
    toDate: str
    techniques: list[str] = Field(default_factory=list)
    promittorIds: list[str] = Field(default_factory=list)
    significatorIds: list[str] = Field(default_factory=list)
    aspects: list[str] = Field(default_factory=list)
    includeSignChanges: bool = False
    includeTemporal: bool = False
    includeOrbTemporal: bool = False
    partFilter: str = ""
    progressionMethod: Optional[int] = None
    objectMotionFilters: dict[str, str] = Field(default_factory=dict)
    promittorMotion: str = ""
    significatorMotion: str = ""
    moonPhase: str = ""
    lunationOrb: float = 3.0
    limit: int = 500
    persistSettings: bool = True
    ownerScope: str = "search"
    ownerGeneration: Optional[int] = None
    cursorDirection: Optional[str] = None
    cursorRowBudget: Optional[int] = None
    cursorAnchorDate: Optional[str] = None
    cursorRangeFrom: Optional[str] = None
    cursorRangeTo: Optional[str] = None


class TransitMonthExportPayload(TransitSearchContextPayload):
    year: int = Field(ge=1, le=9999)
    month: int = Field(ge=1, le=12)
    direction: Literal["direct", "converse", "both"] = "direct"
    promittorIds: list[str] = Field(default_factory=list)
    significatorIds: list[str] = Field(default_factory=list)
    aspects: list[str] = Field(default_factory=list)


class SearchDefaultRangePayload(BaseModel):
    documentId: str
    offsetMonths: int
    rangeMonths: int
    lifetimeYears: int = 100


class SearchContextDefaultRangePayload(TransitSearchContextPayload):
    offsetMonths: int
    rangeMonths: int
    lifetimeYears: int = 100


class SearchCancelPayload(BaseModel):
    sessionId: str


class SearchExportPayload(BaseModel):
    kind: str = "clipboard"
    rows: list[dict] = Field(default_factory=list)


class TemporalConcurrenceLanePayload(BaseModel):
    laneId: str
    sourceId: str
    rows: list[dict] = Field(default_factory=list)


class TemporalConcurrenceResolvePayload(BaseModel):
    lanes: list[TemporalConcurrenceLanePayload] = Field(default_factory=list)
    minimumLanes: int = 2


class TemporalMapFormatPayload(BaseModel):
    jds: list[float] = Field(default_factory=list, max_length=512)


class TemporalMapLanePayload(BaseModel):
    laneId: str
    sourceId: str
    spec: dict[str, Any] = Field(default_factory=dict)


class TemporalMapOpenPayload(BaseModel):
    documentId: str
    lanes: list[TemporalMapLanePayload] = Field(min_length=1, max_length=4)
    minimumLanes: int = Field(default=2, ge=2, le=4)
    viewportStartJdUt: Optional[float] = None
    viewportEndJdUt: Optional[float] = None


class TemporalMapTilesPayload(BaseModel):
    token: str
    startJdUt: float
    endJdUt: float
    binCount: Optional[int] = Field(default=None, ge=1, le=1024)
    level: Optional[int] = Field(default=None, ge=0, le=6)


class TemporalMapGroupsPayload(BaseModel):
    token: str
    startJdUt: float
    endJdUt: float
    minimumLanes: Optional[int] = Field(default=None, ge=2, le=4)
    offset: int = Field(default=0, ge=0)
    limit: int = Field(default=500, ge=1, le=2000)


class TemporalMapCancelPayload(BaseModel):
    token: str


@app.get("/api/workspace/manifest")
def workspace_manifest() -> dict:
    """The sidebar launcher catalog + keyboard-shortcut map, sourced from the
    canonical wx-free structures (workspace_model.DEFAULT_SECTIONS /
    DEFAULT_TOP_ACTIONS + shortcut_registry). The skin renders the sidebar and
    the shortcuts overlay from this — it owns neither catalog. Action ids are the
    exact dispatch ids the skin handles (new/open/now/synastry/astrocartography +
    supplementary public kinds); not-yet-built tabs are flagged enabled:false."""
    try:
        return manifest_service.manifest()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/sidebar-section-collapsed")
def workspace_sidebar_section_collapsed(payload: SidebarSectionCollapsedPayload) -> dict:
    """Persist one sidebar section's collapsed state through the daemon."""
    try:
        return manifest_service.set_section_collapsed(
            payload.sectionLabel,
            payload.collapsed,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/sidebar-action-order")
def workspace_sidebar_action_order(payload: SidebarActionOrderPayload) -> dict:
    """Persist launcher order within one sidebar section through the daemon."""
    try:
        return manifest_service.set_action_order(
            payload.sectionLabel,
            payload.actionId,
            payload.beforeId,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/sidebar-actions-hidden")
def workspace_sidebar_actions_hidden(payload: SidebarActionsHiddenPayload) -> dict:
    """Hide or show sidebar launchers in one section (display-only)."""
    try:
        return manifest_service.set_actions_hidden(
            payload.sectionLabel,
            payload.actionIds,
            payload.hidden,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/sidebar-actions-hidden/reset")
def workspace_sidebar_actions_hidden_reset() -> dict:
    """Show every sidebar launcher again."""
    try:
        return manifest_service.reset_hidden_actions()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/bottom-pane-document")
def workspace_bottom_pane_document(payload: BottomPaneDocumentPayload) -> dict:
    """The bottom-pane document's open tiles, in order (display-only)."""
    try:
        return manifest_service.set_bottom_pane_document(payload.tables)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/state")
def workspace_state() -> dict:
    """Full current tree + active id + per-doc summary (initial client sync)."""
    try:
        return workspace_service.state()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _localize_menu(result: dict) -> dict:
    """Attach stable labelKeys to a daemon-built menu tree; the FRONTEND renders
    them from the shared catalog (chartmenu.*). This is the "daemon emits keys,
    frontend renders" path — translations live in one place (the frontend), not
    the daemon. Language-neutral; dynamic labels / proper nouns pass through."""
    try:
        from webapp.daemon import label_i18n
        label_i18n.attach_label_keys(result)
    except Exception:
        pass
    return result


@app.post("/api/workspace/context-menu")
def workspace_context_menu(payload: WorkspaceContextMenuPayload) -> dict:
    """Chart right-click context menu, built daemon-side from the active
    workspace/session/options state. React renders the returned tree verbatim."""
    try:
        return _localize_menu(workspace_service.chart_context_menu(payload.docId, region=payload.region))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/context-menu/house-system")
def workspace_house_system_menu() -> dict:
    """The chart menu's House System submenu alone; its radios dispatch the
    same ``options.set_house_system`` action through the action route."""
    try:
        return _localize_menu(workspace_service.house_system_menu())
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/context-menu/action")
def workspace_context_menu_action(payload: WorkspaceContextMenuActionPayload) -> dict:
    """Execute a daemon-issued context-menu action id."""
    try:
        return workspace_service.run_context_menu_action(payload.actionId, payload.payload)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/events/search")
def workspace_event_search(payload: ChartEventSearchPayload) -> dict:
    try:
        return workspace_service.chart_events.search_batch(payload.documentId, payload.model_dump())
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/events/search-catalog/{document_id}")
def workspace_event_search_catalog(document_id: str) -> dict:
    try:
        return workspace_service.chart_events.search_catalog(document_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/document-context-menu")
def workspace_document_context_menu(payload: WorkspaceDocumentContextMenuPayload) -> dict:
    """Sidebar/tab document-row right-click menu, built daemon-side from the
    target document's workspace/session/options state. React renders the returned
    tree verbatim and dispatches returned action ids by document_id."""
    try:
        return _localize_menu(workspace_service.document_context_menu(payload.docId))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


# --- Surveil studies (the studies-dialog CRUD; surveil_service store) --------
# The marks themselves are mutated through the chart context-menu action route
# (surveil.toggle_mark / surveil.clear_study). These routes own the studies
# *management* surface (morin.py:1702-1834): list/create/activate studies,
# per-mark enable/remove, clear, and Open-Radix.


@app.get("/api/surveil/studies")
def surveil_studies() -> dict:
    try:
        return workspace_service.surveil_studies()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/surveil/marks")
def surveil_marks(study: Optional[str] = None) -> dict:
    try:
        return workspace_service.surveil_study_marks(study)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/surveil/studies/create")
def surveil_create_study(payload: SurveilCreateStudyPayload) -> dict:
    try:
        return workspace_service.surveil_create_study(payload.name)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/surveil/studies/activate")
def surveil_set_active_study(payload: SurveilSetActiveStudyPayload) -> dict:
    try:
        return workspace_service.surveil_set_active_study(payload.name)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/surveil/marks/enabled")
def surveil_set_mark_enabled(payload: SurveilMarkEnabledPayload) -> dict:
    try:
        return workspace_service.surveil_set_mark_enabled(payload.study, payload.markId, payload.enabled)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/surveil/marks/remove")
def surveil_remove_mark(payload: SurveilRemoveMarkPayload) -> dict:
    try:
        return workspace_service.surveil_remove_mark(payload.study, payload.markId)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/surveil/studies/clear")
def surveil_clear_study(payload: SurveilClearStudyPayload) -> dict:
    try:
        return workspace_service.surveil_clear_study(payload.name)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/surveil/open-source")
def surveil_open_source(payload: SurveilOpenSourcePayload) -> dict:
    try:
        return workspace_service.surveil_open_source(payload.sourceRef, payload.sourceName or "")
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/temporal-concurrence/resolve")
def temporal_concurrence_resolve(payload: TemporalConcurrenceResolvePayload) -> dict:
    """Intersect additive evidence from the four unchanged canonical lists."""
    from .temporal_correlation import resolve_concurrence

    try:
        return resolve_concurrence(
            [lane.model_dump() for lane in payload.lanes],
            minimum_lanes=payload.minimumLanes,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/temporal-map/context")
def temporal_map_context(doc_id: str) -> dict:
    """Macro lifetime axis and authoritative focus for a chart document."""
    try:
        return workspace_service.temporal_map_context(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/document/{doc_id}/temporal-map/format")
def temporal_map_format(doc_id: str, payload: TemporalMapFormatPayload) -> dict:
    """Calendar-safe batch labels for arbitrary temporal-map JDs."""
    try:
        return workspace_service.format_temporal_map_jds(doc_id, payload.jds)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/temporal-map/open")
def temporal_map_open(payload: TemporalMapOpenPayload) -> dict:
    """Open a progressive four-lane lifetime evidence world."""
    try:
        return temporal_map_service().open_map(
            document_id=payload.documentId,
            lanes=[lane.model_dump() for lane in payload.lanes],
            minimum_lanes=payload.minimumLanes,
            viewport_start_jd_ut=payload.viewportStartJdUt,
            viewport_end_jd_ut=payload.viewportEndJdUt,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/temporal-map/tiles")
def temporal_map_tiles(payload: TemporalMapTilesPayload) -> dict:
    """Aggregate known canonical evidence into one bounded JD viewport."""
    try:
        return temporal_map_service().tiles(
            token=payload.token,
            start_jd_ut=payload.startJdUt,
            end_jd_ut=payload.endJdUt,
            bin_count=payload.binCount,
            level=payload.level,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/temporal-map/groups")
def temporal_map_groups(payload: TemporalMapGroupsPayload) -> dict:
    """Page exact same-planet 2–4-lane groups for one JD viewport."""
    try:
        return temporal_map_service().groups(
            token=payload.token,
            start_jd_ut=payload.startJdUt,
            end_jd_ut=payload.endJdUt,
            minimum_lanes=payload.minimumLanes,
            offset=payload.offset,
            limit=payload.limit,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/temporal-map/progress")
def temporal_map_progress(token: str = Query(...)) -> dict:
    """Return a compact revision/coverage snapshot without polling rows."""
    try:
        return temporal_map_service().progress(token)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/temporal-map/cancel")
def temporal_map_cancel(payload: TemporalMapCancelPayload) -> dict:
    """Cancel queued work; the currently executing bounded chunk may finish."""
    try:
        return temporal_map_service().cancel(payload.token)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _search_request_chart(context: dict, payload: dict):
    """Reference chart for one search run; Lifetime resolves to the radix."""
    return _transit_search_service_instance().chart_for_request(
        context["chart"], context.get("radix"), payload)


@app.get("/api/search/catalog")
def transit_search_catalog(documentId: str) -> dict:
    """Catalog/defaults for a transit-search workspace document.

    Oracle: searchwnd.SearchWnd builds SearchCatalog from the reference chart
    and uses saved/default search options to seed Transits search controls.
    """
    try:
        context = workspace_service.search_context(documentId)
        return _transit_search_service_instance().catalog(
            context["chart"],
            custom_points=context.get("custom_points"),
            initial_significator_id=context.get("initial_significator_id"),
            initial_techniques=(
                FIND_TRANSITS_TECHNIQUES
                if context.get("initial_significator_id")
                else None
            ),
            point_options=context.get("point_options"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/transits")
def transit_search(payload: TransitSearchPayload) -> dict:
    """Run the existing Search backend for a search document."""
    try:
        context = workspace_service.search_context(payload.documentId)
        return _transit_search_service_instance().search(
            _search_request_chart(context, payload.model_dump()),
            payload.model_dump(),
            custom_points=context.get("custom_points"),
            persist=bool(payload.persistSettings) and not bool(context.get("custom_points")),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/settings")
def transit_search_settings(payload: TransitSearchPayload) -> dict:
    """Persist Search controls for a search document without forcing a result run."""
    try:
        context = workspace_service.search_context(payload.documentId)
        return _transit_search_service_instance().save_settings(
            _search_request_chart(context, payload.model_dump()),
            payload.model_dump(),
            custom_points=context.get("custom_points"),
            persist=bool(payload.persistSettings) and not bool(context.get("custom_points")),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/context/catalog")
def transit_search_context_catalog(payload: TransitSearchContextPayload) -> dict:
    """Catalog/defaults for the right-pane transit search.

    Unlike /api/search/catalog, this does not require or create a search
    workspace document. It resolves the reference chart from an existing chart
    document and keeps the active wheel visible.
    """
    try:
        context = workspace_service.search_context_for_document(
            payload.documentId,
            significator_id=payload.significatorId,
            chart_role=payload.chartRole,
            custom_points=payload.customPoints,
        )
        return _transit_search_service_instance().catalog(
            context["chart"],
            custom_points=context.get("custom_points"),
            initial_significator_id=context.get("initial_significator_id"),
            initial_techniques=(
                FIND_TRANSITS_TECHNIQUES
                if context.get("initial_significator_id")
                else None
            ),
            point_options=context.get("point_options"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/context/transits")
def transit_search_context(payload: TransitSearchContextRunPayload) -> dict:
    """Run Search for a chart document without activating a search tab."""
    try:
        context = workspace_service.search_context_for_document(
            payload.documentId,
            significator_id=payload.significatorId,
            chart_role=payload.chartRole,
            custom_points=payload.customPoints,
        )
        return _transit_search_service_instance().search(
            _search_request_chart(context, payload.model_dump()),
            payload.model_dump(),
            custom_points=context.get("custom_points"),
            persist=False,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/context/transit-month-export")
def transit_month_export_start(payload: TransitMonthExportPayload) -> dict:
    """Start a full-month transit report without changing the active list."""
    try:
        context = workspace_service.search_context_for_document(
            payload.documentId,
            significator_id=payload.significatorId,
            chart_role=payload.chartRole,
            custom_points=payload.customPoints,
        )
        return _transit_search_service_instance().start_month_export(
            context["chart"], payload.model_dump(),
            custom_points=context.get("custom_points"),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/context/settings")
def transit_search_context_settings(payload: TransitSearchContextRunPayload) -> dict:
    """Persist Search controls for a chart document without forcing a result run."""
    try:
        context = workspace_service.search_context_for_document(
            payload.documentId,
            significator_id=payload.significatorId,
            chart_role=payload.chartRole,
            custom_points=payload.customPoints,
        )
        return _transit_search_service_instance().save_settings(
            _search_request_chart(context, payload.model_dump()),
            payload.model_dump(),
            custom_points=context.get("custom_points"),
            persist=(
                bool(payload.persistSettings)
                and not bool(context.get("custom_points"))
                and not bool(context.get("initial_significator_id"))
            ),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/start")
def transit_search_start(payload: TransitSearchPayload) -> dict:
    """Start a retained Search job and return immediately with current rows."""
    try:
        context = workspace_service.search_context(payload.documentId)
        return _transit_search_service_instance().start_search(
            _search_request_chart(context, payload.model_dump()),
            payload.model_dump(),
            custom_points=context.get("custom_points"),
            persist=bool(payload.persistSettings) and not bool(context.get("custom_points")),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/context/start")
def transit_search_context_start(payload: TransitSearchContextRunPayload) -> dict:
    """Start right-pane Search without activating a search document."""
    try:
        context = workspace_service.search_context_for_document(
            payload.documentId,
            significator_id=payload.significatorId,
            chart_role=payload.chartRole,
            custom_points=payload.customPoints,
        )
        return _transit_search_service_instance().start_search(
            _search_request_chart(context, payload.model_dump()),
            payload.model_dump(),
            custom_points=context.get("custom_points"),
            persist=bool(payload.persistSettings) and not bool(context.get("custom_points")),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/search/progress")
async def transit_search_progress(
    request: Request,
    sessionId: str,
    afterRevision: Optional[int] = None,
    waitMs: int = 0,
) -> dict:
    try:
        return await _transit_search_service_instance().progress_after(
            sessionId,
            after_revision=afterRevision,
            wait_ms=waitMs,
            is_disconnected=request.is_disconnected,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/cancel")
def transit_search_cancel(payload: SearchCancelPayload) -> dict:
    try:
        return _transit_search_service_instance().cancel(payload.sessionId)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/default-range")
def search_default_range(payload: SearchDefaultRangePayload) -> dict:
    try:
        context = workspace_service.search_context(payload.documentId)
        return _transit_search_service_instance().update_default_range(
            context["chart"],
            payload.offsetMonths,
            payload.rangeMonths,
            payload.lifetimeYears,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/context/default-range")
def search_context_default_range(payload: SearchContextDefaultRangePayload) -> dict:
    """Persist Search range defaults for a retained chart-context pane."""
    try:
        context = workspace_service.search_context_for_document(
            payload.documentId,
            significator_id=payload.significatorId,
            chart_role=payload.chartRole,
            custom_points=payload.customPoints,
        )
        return _transit_search_service_instance().update_default_range(
            context["chart"],
            payload.offsetMonths,
            payload.rangeMonths,
            payload.lifetimeYears,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/search/export")
def search_export(payload: SearchExportPayload) -> dict:
    """Clipboard/ICS text for selected Search rows.

    The strings come from the existing Python brains
    (searchbackend.build_clipboard_text / build_ics) exactly as the wx context
    menu actions call them (searchwnd.py:3733-3756)."""
    try:
        return _transit_search_service_instance().export_rows(payload.rows, payload.kind)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/document/{doc_id}/snapshot")
def workspace_document_snapshot(
    doc_id: str,
    overlay_render_mode: str = "full",
    perf: bool = False,
    view_side: str | None = Query(None, alias="viewSide"),
) -> dict:
    """Render the LIVE in-memory document by id (session-truth render path).

    The skin renders whatever this returns; it never reconstructs a chart from
    name+kind+when. Replaces the /api/chart{,/supplementary,/synastry} render-by-
    parameter calls for any document the workspace already holds."""
    try:
        return workspace_service.document_snapshot(
            doc_id,
            overlay_render_mode=overlay_render_mode,
            include_perf=perf,
            view_side=view_side,
        )
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open")
def workspace_open(
    payload: WorkspaceOpenPayload,
    perf: bool = Query(default=False),
) -> dict:
    """open_document — root radix or derived child (auto-indented under parent)."""
    try:
        return workspace_service.open_document(
            kind=payload.kind,
            source_name=payload.sourceName,
            source=payload.source,
            record_index=payload.recordIndex,
            parent_document_id=payload.parentDocumentId,
            feature_kind=payload.featureKind,
            comparison_name=payload.comparisonName,
            when_iso=payload.when,
            planet_type=payload.planetType,
            binding_payload=payload.binding,
            reuse_existing=payload.reuseExisting,
            include_perf=perf,
            astrocart_technique=payload.astrocartTechnique,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-walkthrough-chart")
def workspace_open_walkthrough_chart() -> dict:
    try:
        return workspace_service.open_walkthrough_chart()
    except (ValueError, RuntimeError, OSError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/workspace/document/{doc_id}/astrocart-layer-options")
def workspace_document_astrocart_layer_options(
    doc_id: str,
    payload: AstrocartLayerOptionsPayload,
) -> dict:
    """Set a Lewis CCG tab's progressed-angles reading; returns its map spec."""
    try:
        return workspace_service.set_astrocart_layer_options(
            doc_id,
            progressed_angles=payload.progressedAnglesRa,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/activate")
def workspace_activate(payload: WorkspaceActivatePayload) -> dict:
    try:
        return workspace_service.activate_document(payload.docId)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/close-preflight")
def workspace_close_preflight(payload: WorkspaceClosePayload) -> dict:
    """Non-destructive: returns promptWorthyIds (the dirty + file-backed +
    owns-radix predicate, computed daemon-side) WITHOUT closing. The React modal
    is shown from this; then /api/workspace/close finalizes. The skin must never
    recompute the predicate."""
    try:
        return workspace_service.close_preflight(payload.docId, cascade=payload.cascade)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/workspace/quit-preflight")
def workspace_quit_preflight() -> dict:
    """App-quit guard (policy-chart-lifecycle §3): returns needsPrompt + the
    bound+dirty radix documents (with labels) the Save/Discard modal must
    confirm before quit. UNBOUND charts auto-persist silently and never prompt.
    Non-destructive — the native CloseRequested handler owns prevent_close."""
    try:
        return workspace_service.quit_preflight()
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/close")
def workspace_close(payload: WorkspaceClosePayload) -> dict:
    """close_document — returns closedIds + promptWorthyIds (the dirty +
    file-backed + owns-radix predicate, morin.py:11529-11551). The React modal
    owns the discard/save decision."""
    try:
        return workspace_service.close_document(payload.docId, cascade=payload.cascade)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-synastry")
def workspace_open_synastry(payload: WorkspaceOpenSynastryPayload) -> dict:
    """Open a synastry comparison as a root-level COMPOUND relationship doc
    (biwheel, not a client-side overlay). Mirrors morin.py:8543."""
    try:
        return workspace_service.open_synastry(
            payload.parentRadixId,
            payload.comparisonName,
            comparison_source=payload.comparisonSource,
            comparison_record_index=payload.comparisonRecordIndex,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-synastry-pair")
def workspace_open_synastry_pair(payload: WorkspaceOpenSynastryPairPayload) -> dict:
    """Open two stored charts atomically as one root-level relationship doc."""
    try:
        return workspace_service.open_synastry_pair(
            payload.centerName,
            payload.comparisonName,
            center_source=payload.centerSource,
            center_record_index=payload.centerRecordIndex,
            comparison_source=payload.comparisonSource,
            comparison_record_index=payload.comparisonRecordIndex,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except SystemExit as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class WorkspaceOpenLensHereNowPayload(BaseModel):
    discipline: str
    theme: Optional[str] = None


class WorkspaceLensMirrorPayload(BaseModel):
    documentId: str
    lens: Optional[dict] = None


@app.post("/api/workspace/lens-mirror")
def workspace_lens_mirror(payload: WorkspaceLensMirrorPayload) -> dict:
    """Mirror the skin's interpretation lens onto a horary document's chart
    (`chrt.interpretation`) so Save round-trips the question — wx
    morin._mirror_lens_to_horary_session (morin.py:9062-9071). No-op for
    non-horary documents; a null lens clears the slot."""
    try:
        return workspace_service.set_document_lens(payload.documentId, payload.lens)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-lens-here-now")
def workspace_open_lens_here_now(payload: WorkspaceOpenLensHereNowPayload) -> dict:
    """No-chart fallback for a Charts > Elections / Horary theme pick — builds
    the wx here-and-now TRANSIT (elections, morin.py:19082-19101) or HORARY
    (morin.py:19005-19029) chart as a real self-anchored document."""
    try:
        return workspace_service.open_lens_here_now(payload.discipline, payload.theme)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-here-now")
def workspace_open_here_now(payload: WorkspaceOpenHereNowPayload) -> dict:
    """Open Here-and-Now as a real self-anchored workspace document (its own
    daemon cursor), rendered by doc id — replaces the skin fabricating 'now'
    from the browser clock + the by-param /api/chart/here-now path."""
    try:
        return workspace_service.open_here_now(when_iso=payload.when)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-astrocart")
def workspace_open_astrocart(payload: WorkspaceOpenAstrocartPayload) -> dict:
    """Open astrocartography as a lightweight view-only child under the radix
    (no chart session; the map is fetched from /api/astrocart/lines). Mirrors the
    wx workspace table panel morin.py:16208."""
    try:
        return workspace_service.open_astrocart(
            payload.parentRadixId,
            eclipse_jd=payload.eclipseJd,
            eclipse_retflag=payload.eclipseRetflag,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-directions")
def workspace_open_directions(payload: WorkspaceOpenDirectionsPayload) -> dict:
    """Open the Primary Directions list as a lightweight view-only child under
    the radix (no chart session; the list is fetched from /api/directions). Like
    open-astrocart, this owns only the document lifecycle — the PD computation is
    the engine's (directions_service via engine.symbolic_projection)."""
    try:
        return workspace_service.open_directions(
            payload.parentRadixId,
            custom_significator=payload.customSignificator,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-transit-search")
def workspace_open_transit_search(payload: WorkspaceOpenTransitSearchPayload) -> dict:
    """Open the transit search engine as a lightweight view-only child under
    the active/reference chart. The search backend remains ``searchbackend``;
    this route only owns workspace document lifecycle."""
    try:
        return workspace_service.open_transit_search(
            payload.parentDocumentId,
            significator_id=payload.significatorId,
            chart_role=payload.chartRole,
            custom_points=payload.customPoints,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-astrolabe")
def workspace_open_astrolabe(payload: WorkspaceOpenAstrolabePayload) -> dict:
    """Open the planispheric astrolabe as a lightweight view-only child under
    the radix (no chart session; the geometry is fetched from /api/astrolabe).
    Like open-astrocart/open-directions, this owns only the document lifecycle —
    the projection geometry is the engine's (astrolabe_service via
    astrolabe_projection)."""
    try:
        return workspace_service.open_astrolabe(payload.parentRadixId)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-astrolog-sphere")
def workspace_open_astrolog_sphere(payload: WorkspaceOpenAstrologSpherePayload) -> dict:
    """Open the Astrolog-style sphere as a lightweight view-only child under
    the radix. It owns only document lifecycle; projection geometry is fetched
    from /api/astrolog-sphere."""
    try:
        return workspace_service.open_astrolog_sphere(payload.parentRadixId)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-ephemeris")
def workspace_open_ephemeris(payload: WorkspaceOpenEphemerisPayload) -> dict:
    """Open the Graphic Ephemeris as a lightweight view-only child under the
    radix (no chart session; the curves come from /api/ephemeris/blocks). wx twin:
    morin._workspace_table_ephemeris (morin.py:16180-16195)."""
    try:
        return workspace_service.open_ephemeris(payload.parentRadixId)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class WorkspaceAstrocartHerePayload(BaseModel):
    # The astrocart document the right-click happened on (its parent is the
    # radix the four actions derive from). lon/lat are the clicked coordinates;
    # placeName is the MapLibre label hint under the cursor (may be empty).
    astrocartDocumentId: str
    action: str
    lon: float
    lat: float
    placeName: str = ""


@app.post("/api/workspace/astrocart-here")
def workspace_astrocart_here(payload: WorkspaceAstrocartHerePayload) -> dict:
    """Right-click "here" action on the astrocartography map. Mirrors
    morin.on_astrocart_here_request (morin.py:16428), dispatched in wx from the
    map.html #acg-menu via astrocartframe._on_here_request (astrocartframe.py:591).
    Four chart-context actions act on the clicked lon/lat: relocation chart,
    solar revolution here, transit here, set place of birth. The engine builds
    every chart; this route owns only the workspace document lifecycle."""
    try:
        return workspace_service.astrocart_here(
            astrocart_document_id=payload.astrocartDocumentId,
            action=payload.action,
            lon=payload.lon,
            lat=payload.lat,
            place_name=payload.placeName,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class DefaultLocationFromMapPayload(BaseModel):
    # The lon/lat the user clicked on the Settings > Default Location map, plus
    # the MapLibre label hint under the cursor (may be empty — the daemon falls
    # back to the localcities nearest-city reverse geocode).
    lon: float
    lat: float
    placeName: str = ""


@app.post("/api/options/default-location/from-map")
def options_default_location_from_map(payload: DefaultLocationFromMapPayload) -> dict:
    """Write a map-clicked location into the saved default-location options.
    Mirrors morin._astrocart_set_default_location (morin.py:16664), reached in
    wx via the astrocart panel's ``default_location`` context menu "Set default
    location". The webapp launches the same map.html surface (in
    default_location mode) from the Settings > Default Location tab; this route
    handles the returned ``set_default_loc`` action. The Python brain resolves
    the place name + timezone and writes/persists the same ``defloc*`` group the
    Location tab patches, including the map's exact signed decimals, then
    broadcasts options.changed."""
    try:
        return workspace_service.set_default_location_from_map(
            lon=payload.lon,
            lat=payload.lat,
            place_name=payload.placeName,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/tables/{table_id}")
def generic_table_payload(
    table_id: str,
    documentId: str = Query(...),
    fromYear: Optional[int] = Query(None),
    toYear: Optional[int] = Query(None),
    focusDatetime: Optional[str] = Query(None),
    includeTemporal: bool = Query(False),
) -> dict:
    """Generic embedded table rows for Packet 05A.

    The route resolves the chart from daemon workspace memory, then asks the
    wx-free table service for rows. React renders the payload only; no
    astrology is computed in TypeScript.
    """
    try:
        return _document_table_payload(
            table_id,
            documentId,
            year_range=None if fromYear is None and toYear is None else (fromYear, toYear),
            focus_datetime=focusDatetime,
            include_temporal=includeTemporal,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _document_table_payload(
    table_id: str,
    document_id: str,
    *,
    year_range: Optional[tuple[Optional[int], Optional[int]]] = None,
    focus_datetime: Optional[str] = None,
    include_temporal: bool = False,
) -> dict:
    """One table document's rows: the route body, shared with live surfaces."""
    context = workspace_service.table_context(document_id, requested_table_id=table_id)
    resolved_id = context.get("table_id") or table_id
    if str(resolved_id) != str(table_id):
        raise ValueError(
            f"document {document_id!r} is table {resolved_id!r}, not {table_id!r}"
        )
    binding = context.get("binding")
    if year_range is not None:
        from_year, to_year = year_range
        if str(resolved_id) != "eclipses":
            raise ValueError("bounded year queries are only available for eclipses")
        if from_year is None or to_year is None:
            raise ValueError("fromYear and toYear must be supplied together")
        if from_year > to_year:
            raise ValueError("fromYear must not be after toYear")
        # Infinite-scroll reads are deliberately ephemeral. Crossing an
        # edge must not widen the canonical table binding, broadcast a
        # document change, or rebuild all previously loaded decades.
        binding = {
            **dict(binding or {}),
            "from": [from_year, 1, 1],
            "to": [to_year, 12, 31],
        }
    return tables_service().payload_for_chart(
        table_id,
        context["chart"],
        binding=binding,
        current_datetime=focus_datetime or context.get("current_datetime"),
        chart_anchor_datetime=context.get("chart_anchor_datetime"),
        include_temporal=include_temporal,
    )


@app.get("/api/aspect-list")
def aspect_list_payload(
    documentId: str = Query(...),
    mode: Optional[str] = Query(None),
) -> dict:
    """Current aspect relationships for the retained Aspect List."""
    try:
        context = workspace_service.table_context(
            documentId,
            requested_table_id="aspect_list",
        )
        if str(context.get("table_id") or "") != "aspect_list":
            raise ValueError(f"document {documentId!r} is not an Aspect List host")
        payload = aspect_list_service()(context, mode)
        payload["retainedListDataKey"] = options_service.get_retained_list_data_key()
        return payload
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/aspect-list/perfections")
def aspect_list_perfections_payload(
    documentId: str = Query(...),
    mode: Optional[str] = Query(None),
    maxOrb: float = Query(10.0, ge=0.0, le=30.0),
    contextKey: str = Query(...),
    rowIds: Optional[list[str]] = Query(None),
) -> dict:
    """Lazily resolve a bounded exact-instant viewport batch."""
    try:
        from .aspect_list_service import (
            aspect_list_context_key,
            aspect_list_perfections,
        )

        context = workspace_service.table_context(
            documentId,
            requested_table_id="aspect_list",
        )
        current_context_key = aspect_list_context_key(context, mode)
        if not contextKey or current_context_key != str(contextKey):
            raise HTTPException(
                status_code=409,
                detail="Aspect List context changed; refresh the list",
            )
        result = aspect_list_perfections(
            context,
            mode,
            maxOrb,
            row_ids=rowIds,
        )
        return result
    except HTTPException:
        raise
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/aspect-list/open-perfection")
def aspect_list_open_perfection(body: dict = Body(...)) -> dict:
    """Open the current row at exact 0°00′ with the required chart context."""
    try:
        from .aspect_list_service import (
            aspect_list_context_key,
            aspect_list_perfections,
        )

        document_id = str(body.get("documentId") or "")
        mode = str(body.get("mode") or "")
        row_id = str(body.get("rowId") or "")
        context_key = str(body.get("contextKey") or "")
        action = str(body.get("action") or "exact")
        show_radix = body.get("showRadix")
        if not context_key:
            raise ValueError("Aspect List context key is required")
        context = workspace_service.table_context(
            document_id,
            requested_table_id="aspect_list",
        )
        current_context_key = aspect_list_context_key(context, mode)
        if current_context_key != context_key:
            raise ValueError("Aspect List context changed; refresh the list")
        result = aspect_list_perfections(context, mode, 30.0, row_id=row_id)
        event = result["rows"][0]
        if event.get("status") != "ready":
            raise ValueError("This aspect has no available exact perfection")
        return workspace_service.open_aspect_perfection(
            document_id=document_id,
            mode=mode,
            event_jd=float(event["exactJd"]),
            expected_context_key=context_key,
            action=action,
            show_radix=(bool(show_radix) if show_radix is not None else None),
            preserve_source_frame=bool(event.get("sourceFrameRequired", False)),
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.get("/api/synodic/list")
def synodic_list_payload(
    documentId: str = Query(...),
    fromDate: Optional[str] = Query(None),
    toDate: Optional[str] = Query(None),
    planetIds: Optional[str] = Query(None),
    ingressPlanetIds: Optional[str] = Query(None),
    synodicPlanetIds: Optional[str] = Query(None),
    lunarCycleIds: Optional[str] = Query(None),
    includeStations: bool = Query(True),
    includeCazimis: bool = Query(True),
    includeIngresses: bool = Query(True),
    includeTemporal: bool = Query(False),
    cursorDirection: Optional[str] = Query(None),
    cursorRowBudget: Optional[int] = Query(None, ge=1, le=500),
    cursorAnchorDate: Optional[str] = Query(None),
) -> dict:
    try:
        context = workspace_service.table_context(documentId, requested_table_id="synodic_cycles")
        if str(context.get("table_id") or "") != "synodic_cycles":
            raise ValueError(f"document {documentId!r} is not a Synodic Cycles table")
        return synodic_service.payload_for_context(
            context,
            from_date=fromDate,
            to_date=toDate,
            planet_ids=planetIds,
            ingress_planet_ids=ingressPlanetIds,
            synodic_planet_ids=synodicPlanetIds,
            lunar_cycle_ids=lunarCycleIds,
            include_stations=includeStations,
            include_cazimis=includeCazimis,
            include_ingresses=includeIngresses,
            include_temporal=includeTemporal,
            cursor_direction=cursorDirection,
            cursor_row_budget=cursorRowBudget,
            cursor_anchor_date=cursorAnchorDate,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-table")
def workspace_open_table(payload: WorkspaceOpenTablePayload) -> dict:
    """Open a generic simple table as a view-only workspace child."""
    try:
        return workspace_service.open_table(
            payload.parentRadixId,
            payload.tableId,
            binding=payload.binding,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/open-ascensional-transits")
def workspace_open_ascensional_transits(payload: WorkspaceOpenAscensionalTransitsPayload) -> dict:
    """Toggle the active chart between its zodiac and Ascensional/MDO views."""
    try:
        return workspace_service.open_ascensional_transits(
            payload.parentRadixId,
            source_document_id=payload.sourceDocumentId,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/ascensional-method")
def workspace_ascensional_method(payload: WorkspaceAscensionalMethodPayload) -> dict:
    try:
        return workspace_service.set_ascensional_method(payload.documentId, payload.applyPrecession)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/workspace/ascensional-event-place")
def workspace_ascensional_event_place(payload: WorkspaceAscensionalEventPlacePayload) -> dict:
    """Session-bound Ascensional Transits event-place override.

    Source twin: morin.py:2660-2700 and ascensional_transit_wnd.py:1029-1062.
    The daemon mutates the AT session and rebuilds its event chart; React only
    forwards the chosen place payload.
    """
    try:
        return workspace_service.update_ascensional_event_place(
            payload.documentId,
            payload.place,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/ascensional-event-place/from-map")
def workspace_ascensional_event_place_from_map(
    payload: WorkspaceAscensionalEventPlaceFromMapPayload,
) -> dict:
    """Set an AT event place from the shared astrocart map surface.

    The daemon resolves the clicked lon/lat through the same localcities/name
    path used by default-location map clicks, then applies the ordinary
    session-bound AT place update.
    """
    try:
        return workspace_service.update_ascensional_event_place_from_map(
            payload.documentId,
            lon=payload.lon,
            lat=payload.lat,
            place_name=payload.placeName,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class WorkspaceCircumambulationSignificatorPayload(BaseModel):
    documentId: str
    significator: dict | None = None


@app.post("/api/workspace/circumambulation-significator")
def workspace_circumambulation_significator(payload: WorkspaceCircumambulationSignificatorPayload) -> dict:
    """Set the circumambulation significator on the radix owning the document."""
    try:
        return workspace_service.set_circumambulation_significator(payload.documentId, payload.significator)
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/workspace/table-binding")
def workspace_table_binding(payload: WorkspaceTableBindingPayload) -> dict:
    """Update a workspace table document binding and keep chart files clean."""
    try:
        return workspace_service.update_table_binding(
            payload.documentId,
            binding=payload.binding,
            table_id=payload.tableId,
        )
    except (ValueError, RuntimeError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/move")
def workspace_move(payload: WorkspaceMovePayload) -> dict:
    """Reorder a sibling document (DnD reorder). Sibling-only — the model rejects
    a move whose target has a different parent. ``beforeId`` None moves to the end
    of the sibling group. Broadcasts documents.changed with the new tree order."""
    try:
        return workspace_service.move_document(payload.docId, payload.beforeId)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/drag-context")
def workspace_drag_context(payload: WorkspaceDragContextPayload) -> dict:
    """Return daemon-owned DnD context for a workspace document row.

    Source twin: morin._handle_workspace_document_move('query_drag_context')
    (morin.py:10551-10553).
    """
    try:
        return workspace_service.drag_context(payload.docId)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/preview-move-intent")
def workspace_preview_move_intent(payload: WorkspacePreviewMoveIntentPayload) -> dict:
    """Resolve reorder/reparent/detach intent without mutating state."""
    try:
        return workspace_service.preview_move_intent(
            payload.sourceDocumentId,
            target_document_id=payload.targetDocumentId,
            before_id=payload.beforeId,
            root_before_id=payload.rootBeforeId,
            prefer_attach=payload.preferAttach,
        )
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/apply-move-intent")
def workspace_apply_move_intent(payload: WorkspaceApplyMoveIntentPayload) -> dict:
    """Apply daemon-resolved reorder/reparent/detach move intent.

    Packet 07C-A scope only: drag-to-synastry and drag-to-transit are not routed
    here.
    """
    try:
        return workspace_service.apply_move_intent(
            payload.sourceDocumentId,
            payload.moveIntent,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/apply-drag-conversion")
def workspace_apply_drag_conversion(payload: WorkspaceApplyDragConversionPayload) -> dict:
    """Apply modifier drag conversions.

    Source twin: morin._handle_workspace_document_move('synastry'/'transit')
    at morin.py:10566-10577; all chart/session construction stays in the
    daemon, not the React sidebar.
    """
    try:
        return workspace_service.apply_drag_conversion(
            payload.action,
            payload.sourceDocumentId,
            payload.targetDocumentId,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/navigate")
def workspace_navigate(payload: WorkspaceNavigatePayload) -> dict:
    """Cursor step -> cs.navigate_relative -> session.changed(change_reason='step')."""
    try:
        return workspace_service.navigate(payload.docId, payload.unit, payload.delta)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/pd-speculum/moment")
def workspace_pd_speculum_moment(payload: PdSpeculumMomentPayload) -> dict:
    """Step or set the directed speculum's moment (the directions cursor)."""
    try:
        return workspace_service.set_pd_speculum_moment(
            payload.docId, unit=payload.unit, delta=payload.delta, date=payload.date,
        )
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


class PdInChartLaunchPayload(BaseModel):
    docId: str


@app.post("/api/workspace/pd-in-chart/launch")
def workspace_pd_in_chart_launch(payload: PdInChartLaunchPayload) -> dict:
    """Primary Directions launcher's chart: recall the radix's PDs-in-Chart
    chart, or open one at the radix branch's PD time."""
    try:
        return workspace_service.launch_pd_in_chart(payload.docId)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


def _step_consistent_live_surfaces(
    document_id: str,
    step_display_datetime: Optional[str],
    requests: list[LiveSurfaceRequest],
    *,
    defer_signals: bool,
) -> dict:
    """Live surfaces for exactly the moment this step's snapshot shows.

    The step released the workspace lock before these are built, and a second
    request may mutate the document meanwhile. The step token must match the
    step's own datetime before building and be unchanged after; otherwise every
    surface is deferred to its ordinary refresh rather than mixing moments.
    Only the stepped document has that guarantee, so other documents defer too.
    """
    stepped = [request for request in requests if request.documentId == document_id]
    before = workspace_service.step_token(document_id)
    results: dict = {}
    if before is not None and before[0] == step_display_datetime and stepped:
        results = _live_surfaces(stepped, defer_signals=defer_signals)
        if workspace_service.step_token(document_id) != before:
            results = {}
    return {request.key: results.get(request.key, {"status": "deferred"}) for request in requests}


def _live_surfaces(requests: list[LiveSurfaceRequest], *, defer_signals: bool) -> dict:
    """Build the step's live surfaces through the same paths as their routes."""
    from .live_surface_service import Deferred, resolve
    from .table_catalog import step_live_table

    def table(request) -> dict:
        if not step_live_table(str(request["tableId"] or "")):
            raise Deferred()
        payload = _document_table_payload(str(request["tableId"] or ""), request["documentId"])
        if request["view"] == "speculum-inspector" and payload.get("speculumInspector"):
            # The full table rows (sent twice, as rows and sections) are about
            # three quarters of the payload and the Inspector never reads them.
            return {key: value for key, value in payload.items() if key not in ("rows", "sections")}
        return payload

    def region(builder):
        def build(request):
            return builder(
                kind=str(request["regionKind"] or ""),
                object_id=str(request["objectId"] or ""),
                doc_id=request["documentId"],
                chart_role=request["chartRole"],
                ring_index=request["ringIndex"],
                defer_signals=defer_signals,
            )
        return build

    return resolve(
        [request.model_dump() for request in requests],
        {
            "table": table,
            "inspector": region(inspector_service.payload),
            "inspector-flag": region(inspector_service.flag_payload),
        },
    )


def _attach_next_atmospheric(plate: dict, step: "WorkspaceNavigateKeyPayload", view_id: str) -> None:
    """``nextAtmospheric``: the plate's ``atmospheric`` at the moment one
    further identical key step reaches (workspace_service.peek_step_jd), for
    the view to prepare its next sky during a burst. Left out where the next
    step is no plain calendar step, or the plate has no sky."""
    if "projection" not in plate or plate.get("unavailable"):
        return
    try:
        from .astrolabe_service import predicted_atmospheric, workspace_chart_for_document

        jd = workspace_service.peek_step_jd(
            step.docId, step.key, shift=step.shift, alt=step.alt, repeat=step.repeat,
        )
        if jd is None:
            return
        chrt = workspace_chart_for_document(view_id, launcher_kinds=("astrolabe",), chart_time=True)
        if chrt is not None:
            plate["nextAtmospheric"] = predicted_atmospheric(chrt, jd)
    except Exception as exc:  # noqa: BLE001 - an optional prediction
        logging.getLogger(__name__).warning("astrolabe next sky failed: %s", exc)


@app.post("/api/workspace/navigate-key")
def workspace_navigate_key(
    payload: WorkspaceNavigateKeyPayload,
    perf: bool = Query(default=False),
) -> Response:
    """Canonical arrow-key navigation (wx-free twin of
    keyboard_layers.handle_transit_key_event). ``space`` resets; arrows route to
    ChartSession._navigate_intrinsically (transit/root: day/hour/minute/week/
    lunar-phase by modifier) or, for return/progression children, to the
    supplementary year/cycle stepper. Returns the new displayDatetime + stepped."""
    with user_initiated():
        try:
            handler_started_at = time.perf_counter()
            astrolabe = payload.astrolabe
            result = workspace_service.navigate_key(
                payload.docId,
                payload.key,
                shift=payload.shift,
                alt=payload.alt,
                repeat=payload.repeat,
                include_perf=perf,
                # A chart-time Astrolabe steps its own cursor and paints no
                # wheel: none is built.
                attach_snapshot=payload.includeSnapshot and astrolabe is None,
                include_dashboard=payload.dashboardVisible,
            )
            live_started_at = time.perf_counter()
            snapshot = result.get("snapshot")
            if payload.liveSurfaces and isinstance(snapshot, dict):
                snapshot["liveSurfaces"] = _step_consistent_live_surfaces(
                    payload.docId,
                    result.get("displayDatetime"),
                    payload.liveSurfaces,
                    defer_signals=snapshot.get("overlayRenderMode") == "step_fast",
                )
            elif payload.liveSurfaces and astrolabe is not None and result.get("stepped"):
                # No snapshot to carry them: the step's live surfaces ride beside it.
                result["liveSurfaces"] = _step_consistent_live_surfaces(
                    payload.docId,
                    result.get("displayDatetime"),
                    payload.liveSurfaces,
                    defer_signals=workspace_service._step_render_mode(payload.docId) == "step_fast",
                )
            if perf and payload.liveSurfaces:
                result.setdefault("debugTiming", {})["liveSurfacesMs"] = (
                    (time.perf_counter() - live_started_at) * 1000.0
                )
            if astrolabe is not None and result.get("stepped"):
                # The plate at the stepped moment, exactly as the Astrolabe's
                # own GET would answer it, in this same round trip. Should it
                # fail, the step stands and the Astrolabe asks on the echo.
                try:
                    result["astrolabe"] = _astrolabe_payload(
                        name=astrolabe.name, source=astrolabe.source, documentId=astrolabe.documentId,
                        delta=0.0, projection=astrolabe.projection, lattice=astrolabe.lattice,
                        fullSphere=astrolabe.fullSphere, panorama=astrolabe.panorama,
                        asterisms=astrolabe.asterisms, starField=astrolabe.starField,
                        marked=astrolabe.marked, pdOverlay=astrolabe.pdOverlay, pdFocus=astrolabe.pdFocus,
                        reteFacts=astrolabe.reteFacts, chartTime=True,
                        baseStarEpoch=astrolabe.baseStarEpoch, baseRing=astrolabe.baseRing,
                    )
                except Exception as exc:  # noqa: BLE001 - the step itself succeeded
                    logging.getLogger(__name__).warning("astrolabe step plate failed: %s", exc)
                else:
                    _attach_next_atmospheric(result["astrolabe"], payload, astrolabe.documentId)
            handler_finished_at = time.perf_counter()
            # Always-on and cheap: lets the native speed log split the step command
            # into daemon work and everything outside this handler (transport).
            result["stepTiming"] = {
                "navigateMs": (live_started_at - handler_started_at) * 1000.0,
                "liveSurfacesMs": (handler_finished_at - live_started_at) * 1000.0,
                "handlerMs": (handler_finished_at - handler_started_at) * 1000.0,
            }
            return _encoded_json_response(result)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        except Exception as exc:
            raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/document/{doc_id}/astrocart/layer-now")
def workspace_astrocart_layer_now(doc_id: str) -> dict:
    try:
        return workspace_service.astrocart_layer_now(doc_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/workspace/toggle-comparison")
def workspace_toggle_comparison(payload: WorkspaceToggleComparisonPayload) -> dict:
    """Toggle comparison (biwheel) <-> singleton view for a document (TAB —
    wx-free twin of keyboard_layers TAB -> toggleComparisonView). Flips
    cs.view_mode and returns the new viewMode + a full re-rendered snapshot."""
    try:
        return workspace_service.toggle_comparison(payload.docId, view_side=payload.viewSide)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.post("/api/workspace/synastry-composite")
def workspace_synastry_composite(payload: WorkspaceSynastryCompositePayload) -> dict:
    """Switch an existing synastry document to midpoint/Davison composite or
    back to synastry. The daemon owns composite construction/cache; the document
    id stays stable like morin._open_active_synastry_composite."""
    try:
        return workspace_service.set_synastry_composite(payload.docId, variant=payload.variant, view_side=payload.viewSide)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=str(exc)) from exc


@app.websocket("/ws/events")
async def websocket_events(websocket: WebSocket) -> None:
    """Register the socket with the workspace connection manager and keep it
    open so controller events (documents.changed / active_document.changed /
    session.changed) are pushed to this client."""
    token = _daemon_token()
    if token and _websocket_token(websocket) != token:
        await websocket.close(code=1008)
        return
    await workspace_service.manager.connect(websocket)
    await websocket.send_json({"type": "daemon.ready"})
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        return
    finally:
        workspace_service.manager.disconnect(websocket)
