// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Layers } from "lucide-react";

import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuShortcut,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  registerChartExportRenderer,
  renderCanvasChartExport,
} from "@/lib/chart/chart-export-registry";
import {
  graphicEphemerisIsoDate,
  publishGraphicEphemerisCentreDate,
  registerGraphicEphemerisCamera,
  registerGraphicEphemerisNavigator,
  registerGraphicEphemerisRadixToggle,
  type GraphicEphemerisNavigationKey,
  type GraphicEphemerisNavigationModifiers,
  type GraphicEphemerisStepKey,
} from "@/lib/chart/graphic-ephemeris-navigation.mjs";
import { morinusTextFontFromTokens } from "@/lib/chart/chart-fonts";
import { awaitFonts } from "@/lib/chart/draw-chart";
import type { EphemerisBlockStore, EphemerisFrameData } from "@/lib/chart/ephemeris-block-store";
import {
  EphemerisStoreRegistry,
  ephemerisBaseDataKey,
  ephemerisSeriesVariant,
} from "@/lib/chart/ephemeris-store-registry";
import { EphemerisDerivedMarks } from "@/lib/chart/ephemeris-derived";
import { EphemerisEventColoringMemo, ephemerisEventTagRows, ephemerisPlateIsDark } from "@/lib/chart/ephemeris-event-colors";
import { EphemerisEventFlags, ephemerisMenuTarget, ephemerisPointChartName, type EphemerisEventFlagPart, type EphemerisEventHover } from "@/lib/chart/ephemeris-event-flags";
import { ephemerisPdfSize, printEphemerisPdfInk, type EphemerisPdfSize } from "@/lib/chart/ephemeris-pdf-export";
import { EphemerisEventLane, ephemerisClusterCamera, ephemerisEventLaneHeightFor, ephemerisPlateSizeWithLane, ephemerisTimelineOnlyEventTune } from "@/lib/chart/ephemeris-event-lane";
import { EphemerisProvisionalMarks, ephemerisExactMarks } from "@/lib/chart/ephemeris-provisional";
import {
  calendarOfJd,
  cameraCenterJd,
  cameraEndJd,
  cameraCenteredOn,
  camerasEqual,
  cameraTweenAt,
  clampCamera,
  defaultCameraAround,
  EPHEMERIS_TICK_MS,
  EPHEMERIS_TWEEN_MS,
  normalizeEphemerisCamera,
  panCamera,
  resetZoomCamera,
  resetZoomCameraCenter,
  stepCamera,
  stepCameraCenter,
  stepCameraDays,
  zoomCameraAround,
  type EphemerisCamera,
  type EphemerisCameraTween,
} from "@/lib/chart/ephemeris-camera";
import {
  createTextMeasure,
  ephemerisPlateInset,
  ephemerisTimeAxisBandHeight,
  lunationVisibility,
  type EphemerisDisplayMode,
  type EphemerisGeometry,
  type TextMeasure,
} from "@/lib/chart/ephemeris-geometry";
import { hitTestEphemeris, type EphemerisHit, type EphemerisHoverInfo } from "@/lib/chart/ephemeris-hit-test";
import {
  ephemerisHoverGlyphPaint,
  type EphemerisHoverGlyphPaint,
} from "@/lib/chart/ephemeris-hover-colors";
import { ephemerisInkTable } from "@/lib/chart/ephemeris-ink";
import {
  ephemerisInspectorRegion,
  ephemerisRadixInspectorRegion,
  nextEphemerisPin,
} from "@/lib/chart/ephemeris-inspector-region";
import { hitTestEphemerisBody } from "@/lib/chart/ephemeris-body-hit";
import {
  ephemerisNow,
  recordEphemerisFetch,
  recordEphemerisFirstPaint,
  recordEphemerisFrame,
} from "@/lib/chart/ephemeris-perf";
import { ephemerisFrameConfig, frameRecord } from "@/lib/graphics/frame-record";
import { createFrameScheduler, type FrameScheduler } from "@/lib/graphics/scheduler";
import {
  ephemerisChromeInputs,
  ephemerisExportScene,
  ephemerisPlateGeometry,
  paintEphemerisPlate,
  sameEphemerisChromeInputs,
  type EphemerisEventsLayer,
} from "@/lib/chart/ephemeris-plate-paint";
import { ephemerisCrosshairAt, ephemerisCrosshairLabel, type EphemerisCrosshair } from "@/lib/chart/ephemeris-crosshair";
import { EphemerisGlCurves, paintEphemerisGpuCurves } from "@/lib/chart/ephemeris-gl-curves";
import { canvasDrawOf } from "@/lib/chart/canvas-draw";
import { ephemerisRecedeAmount, ephemerisRecedeDone, retargetEphemerisRecede, type EphemerisRecedeFade } from "@/lib/chart/ephemeris-recede-fade";
import {
  decodeEphemerisRadixPoints,
  ephemerisRadixLayer,
  hitTestEphemerisRadixLine,
  radixPointParts,
  type EphemerisRadixLabelPart,
  type EphemerisRadixLayer,
  type EphemerisRadixPoint,
} from "@/lib/chart/ephemeris-radix";
import {
  applyEphemerisPlanetProfileColors,
  DEFAULT_EPHEMERIS_RENDER_PALETTE,
  resolveEphemerisRenderPalette,
  resolveEphemerisRenderStyle,
  type EphemerisRenderStyle,
} from "@/lib/chart/ephemeris-render-style";
import type {
  EphemerisDignity,
  EphemerisHeaderControls,
  EphemerisInkMode,
  EphemerisModulus,
  EphemerisScene,
  EphemerisSurface,
} from "@/lib/chart/ephemeris-scene";
import { useStyleRevision } from "@/hooks/use-style-revision";
import { useTypographyRevision } from "@/hooks/use-typography-revision";
import type { UiTextSpacing } from "@/lib/chart/canvas-typography";
import { splitNatalPoints } from "@/lib/chart/ephemeris-menu";
import {
  fetchEphemerisEventMarks,
  fetchEphemerisMarks,
  fetchEphemerisMeta,
  fetchEphemerisAsteroidRows,
  fetchEphemerisSeries,
  fetchEphemerisNatal,
  fetchEphemerisViewState,
  fetchEphemerisEclipses,
  fetchEphemerisSarosFirst,
  fetchEphemerisYearStations,
  openDirectionsTimedChart,
  workspaceActivate,
  workspaceOpenAstrocart,
  storeEphemerisViewState,
  type EphemerisColors,
  type EphemerisEventMark,
  type EphemerisMeta,
  type EphemerisViewState,
  type TimedChartAction,
} from "@/lib/daemon/client";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { useRadixListRevision } from "./step-refresh";
import { hoverRegionKey, useWorkspaceStore } from "@/stores/workspace-store";
import { useFrameLayoutStore } from "@/stores/frame-layout-store";
import { mobileLayoutMatches } from "@/hooks/use-mobile-layout";
import { beginWorkspaceSnapshotCommand } from "@/stores/workspace-command-snapshot-gate";
import { useThemeStore } from "@/stores/theme-store";
import { DESIGN_TUNERS_ENABLED, useDesignTunerStore } from "@/stores/design-tuner-store";
import { ephemerisEventMarksRevision, useEphemerisEventMarksRevisions } from "@/stores/ephemeris-event-marks-store";
import { onEclipseHaloPicture } from "@/lib/chart/ephemeris-eclipse-halo";
import { useEphemerisEclipseTuneStore } from "@/stores/ephemeris-eclipse-tune-store";
import { useEphemerisTimeLordStripLiveStore, useEphemerisTimeLordStripTuneStore } from "@/stores/ephemeris-time-lord-strip-tune-store";
import { useEphemerisEventsTuneStore } from "@/stores/ephemeris-events-tune-store";
import { useEphemerisEventFocusStore } from "@/stores/ephemeris-event-focus-store";
import { editSavedChartEventInPane, openSavedChartEvent, selectSavedChartEventInPane } from "./chart-events-actions";
import { EphemerisEventTagLabel } from "./ephemeris-view-controls";
import { EphemerisEventMenuGroup, EphemerisSarosItems, EphemerisTimedOpens } from "./ephemeris-event-menu";
import { showSarosSeriesInEclipseList } from "./eclipse-saros-actions";
import { findChartLaunchParent } from "./chart-launch-parent";
import { currentWorkspaceDocuments } from "@/stores/daemon-workspace-adapter";
import type { EclipseSarosSelection } from "@/lib/eclipse-saros";
import { EphemerisPdHoverFlag, EphemerisPdMarkMenuItems } from "./ephemeris-pd-mark";
import { EphemerisEclipseTuner } from "./ephemeris-eclipse-tuner";
import { EphemerisTimeLordStripTuner } from "./ephemeris-time-lord-strip-tuner";
import { EphemerisEventsTuner } from "./ephemeris-events-tuner";
import { useEphemerisTimeLords } from "./use-ephemeris-time-lords";
import { EphemerisRectificationControl } from "./ephemeris-rectification-control";
import {
  createTimeLordPeriodTitles, timeLordBandContentHeight, timeLordBandHeight, timeLordBandLayout, timeLordBandThumb, timeLordContactAt, timeLordFromLabelAt,
  timeLordBandMax, timeLordChevronLaneAt, timeLordFoldAt, timeLordLaneAt, timeLordLaneHeight, timeLordLanesAtDepth, timeLordLanesForPdDirection, timeLordWheelScrolls, timeLordMarkerAt,
  timeLordEventPlace, timeLordRevealScroll, timeLordSashStrip, timeLordSliverAt, timeLordStripRows, timeLordThumbAt, timeLordTimelineOnlyLayout, type EphemerisTimeLordLayer, type TimeLordGaps,
} from "@/lib/chart/ephemeris-time-lords";
import { EphemerisTimeLordLaneMenuItems } from "./ephemeris-time-lord-lane-menu";
import type { EphemerisTimeLordContact, EphemerisTimeLordTechnique } from "@/lib/daemon/client";
import {
  effectiveEphemerisVisibility,
  ephemerisAsteroidVisibility,
  splitEphemerisBodies,
  ephemerisViewSettingsFromState,
  ephemerisModePatch,
  ephemerisViewStateFields,
  EPHEMERIS_INK_MODES,
  EPHEMERIS_MODULI,
  EPHEMERIS_TIME_LORDS,
  registerEphemerisViewPersister,
  ephemerisTimeLordLanePatch,
  ephemerisEventTagPickPatch,
  useEphemerisViewStore,
  DEFAULT_EPHEMERIS_TIME_LORD_HEIGHT,
  EPHEMERIS_TIME_LORD_HEIGHT_MAX,
  EPHEMERIS_TIME_LORD_HEIGHT_MIN,
  storedEphemerisTimeLordStripHeight,
  type EphemerisViewSettings,
} from "@/stores/ephemeris-view-store";
import { useT } from "@/lib/i18n/i18n";
import { cn } from "@/lib/utils";
import { resolveSymbolFont } from "@/lib/chart/symbol-font";

// ---------------------------------------------------------------------------
// Graphic Ephemeris — daemon-owned view-only child (launcherKind "ephemeris").
// A continuous camera (left-edge JD + visible days) lives in refs; every pan,
// zoom or arrow step repaints the moving layer in requestAnimationFrame from
// the shared block store, with no React state change, fetch or remount. The
// static plate (frame, sign scale, degree ruler) is its own canvas, repainted
// only on resize, style, mode or grid changes. Nothing astrological is
// computed here: the daemon ships daily samples and exact events per month.
// Oracle: graphephemwnd.py drawBkg (plot semantics) + graphephemframe.py
// (context-menu model, stepping, per-radix state).
// ---------------------------------------------------------------------------

export type GraphicEphemerisDisplayMode = EphemerisDisplayMode;
type DisplayMode = GraphicEphemerisDisplayMode;

// Continuous time-axis zoom: pinch ratio, or ctrl/⌘ wheel distance (a
// trackpad pinch arrives as ctrl+wheel in Chromium).
const WHEEL_ZOOM_PER_PX = 0.01;
const MEAN_MONTH_DAYS = 365.2425 / 12;
const WHEEL_ZOOM_MAX_PX = 50;
const WHEEL_LINE_PX = 16;
const KEY_ZOOM_FACTOR = 1.5;
const DRAG_THRESHOLD_PX = 3;
const CAMERA_PERSIST_MS = 400;
const MOTION_SETTLE_MS = 140;
/** Longest a step waits for its months before it lands on whatever is there. */
const PENDING_STEP_MAX_WAIT_MS = 1500;
const EMPTY_EPHEMERIS_PROFILE_OVERRIDES: Readonly<Record<string, string>> = Object.freeze({});

/** One block store per series identity for every Graphic Ephemeris (the
 * forward plate, and the converse plate per radix moment): reopening is warm. */
const ephemerisStores = new EphemerisStoreRegistry(
  (variant) => ({
    fetchSeries: (year, month, count, signal, asteroids) =>
      fetchEphemerisSeries(year, month, count, signal, asteroids, variant),
    fetchAsteroidRows: (year, month, count, asteroids, signal) =>
      fetchEphemerisAsteroidRows(year, month, count, asteroids, signal, variant),
    fetchBlocks: (year, month, count, signal) => fetchEphemerisMarks(year, month, count, signal, variant),
    fetchStationYear: (year, signal) => fetchEphemerisYearStations(year, signal, variant),
    fetchEclipses: (year, count, signal) => fetchEphemerisEclipses(year, count, signal, variant),
  }),
  { onFetch: recordEphemerisFetch },
);
/** Whether the GPU curve layer's buffer for a month is still the store's block. */
const isEphemerisBlockResident = (dataKey: string, monthIndex: number, rows: unknown) =>
  ephemerisStores.peekBlock(dataKey, monthIndex)?.rows === rows;
/** Last meta per options revision and last view state per document, so a
 * warm reopen paints its first frame without waiting on the daemon. */
let ephemerisMetaCache: { revision: string; meta: EphemerisMeta } | null = null;
const ephemerisViewStateCache = new Map<string, EphemerisViewState>();
/** Radix lines per ephemeris document (warm reopen).
 * `revision` is the lines' identity on the frontend: the options payload key
 * plus the radix's own revision (a rebuilt parent radix keeps its
 * document id), so a warm reopen never paints an older radix's lines. */
/** Two clicks on one event closer than this are a double-click. */
const EVENT_DOUBLE_CLICK_MS = 500;

/** The event part under the pointer: a flag's date, text or line, or a timeline item. */
type EphemerisEventPointerHit = Readonly<{ id: string; part: EphemerisEventFlagPart | "lane" }>;

/** The radix's event flags per ephemeris document: a remounted plate shows
 * them at once and refetches only when their revision moved. */
const ephemerisEventMarkCache = new Map<string, { revision: string; ownerId: string; marks: readonly EphemerisEventMark[] }>();
const EMPTY_EVENT_MARKS: readonly EphemerisEventMark[] = Object.freeze([]);
const ephemerisRadixPointCache = new Map<string, { revision: string; radixKey: string; points: EphemerisRadixPoint[]; orb: number; birthJd: number | null }>();
/** Half a day: the camera centre counts as on the birth moment within it. */
const BIRTH_FOCUS_TOLERANCE_DAYS = 0.5;

function wallClockJd(): number {
  return Date.now() / 86400000 + 2440587.5;
}
/** Backoff for a failed radix-lines fetch (daemon reloading, dropped link). */
const RADIX_POINTS_RETRY_MS = 1000;
const RADIX_POINTS_RETRY_MAX_MS = 30000;
const EMPTY_RADIX_POINTS: readonly EphemerisRadixPoint[] = Object.freeze([]);
const EMPTY_RADIX_LAYER: EphemerisRadixLayer = Object.freeze({
  points: EMPTY_RADIX_POINTS,
  crossings: Object.freeze([]),
  contacts: Object.freeze([]),
});
/** A month outside the frame's range (the cubic's neighbour at its edges). */
const peekEphemerisBlock = (dataKey: string, monthIndex: number) => ephemerisStores.peekBlock(dataKey, monthIndex);

function useEphemerisDataKey(): string {
  return useDaemonWorkspaceStore(
    (state) => state.lastOptionsChange?.ephemerisDataKey ?? "ephemeris-startup",
  );
}

/** The parent radix's revision: moves when the radix itself is rebuilt
 * (edited, rebuilt, its moment stepped — once per burst), not on display
 * changes. The radix lines and their crossings key on it. */
function useEphemerisRadixRevision(documentId: string): number {
  const parentDocumentId = useDaemonWorkspaceStore(
    (state) => state.documents.find((doc) => doc.documentId === documentId)?.parentDocumentId ?? null,
  );
  return useRadixListRevision([documentId, parentDocumentId]);
}

/** The live radix document the plate's natal lines belong to: the parent's
 * radix (a derived parent names it), else the parent itself. A clicked natal
 * line opens that document's point, as its wheel glyph does. */
function useEphemerisRadixDocumentId(documentId: string): string | null {
  return useDaemonWorkspaceStore((state) => {
    const parentId = state.documents.find((doc) => doc.documentId === documentId)?.parentDocumentId ?? null;
    if (!parentId) return null;
    return state.documents.find((doc) => doc.documentId === parentId)?.radixDocumentId ?? parentId;
  });
}

function positive(value: number, fallback: number): number {
  return value > 0 ? value : fallback;
}

const EPHEMERIS_INK_LABEL_KEYS: Record<EphemerisInkMode, string> = {
  tiers: "ephem.inkTiers",
  planets: "ephem.inkPlanets",
  dignity: "ephem.inkDignity",
};
const EPHEMERIS_DIGNITIES: ReadonlySet<string> = new Set<EphemerisDignity>([
  "domicile",
  "exaltation",
  "detriment",
  "fall",
  "peregrine",
]);
const EMPTY_DIGNITY_BY_SIGN: Readonly<Record<number, readonly EphemerisDignity[]>> = Object.freeze({});

/** Meta's string-keyed dignity table as numeric planet ids, unknown names
 * read as peregrine. */
function dignityTable(raw: EphemerisMeta["dignityBySign"]): Readonly<Record<number, readonly EphemerisDignity[]>> {
  if (!raw) return EMPTY_DIGNITY_BY_SIGN;
  const table: Record<number, readonly EphemerisDignity[]> = {};
  for (const [id, signs] of Object.entries(raw)) {
    if (!Array.isArray(signs)) continue;
    table[Number(id)] = signs.map((d) => (EPHEMERIS_DIGNITIES.has(d) ? (d as EphemerisDignity) : "peregrine"));
  }
  return table;
}

/** Saved camera (the daemon centres it on the cursor at every open), else
 * the standard three-month span around the wall clock. */
function seededCamera(state: EphemerisViewState | undefined): EphemerisCamera {
  return normalizeEphemerisCamera(state?.camera) ?? defaultCameraAround(wallClockJd());
}

/** +/= zoom in, −/- zoom out, 0 resets the span (the astrolabe's zoom keys). */
function zoomKey(key: string): "in" | "out" | "reset" | null {
  if (key === "+" || key === "=") return "in";
  if (key === "-" || key === "_" || key === "−") return "out";
  if (key === "0") return "reset";
  return null;
}

function stepKeyOf(key: string): GraphicEphemerisStepKey | null {
  if (key === "ArrowLeft") return "left";
  if (key === "ArrowRight") return "right";
  if (key === "ArrowUp") return "up";
  if (key === "ArrowDown") return "down";
  return null;
}

type HoverState = { x: number; y: number; info: EphemerisHoverInfo; paint: EphemerisHoverGlyphPaint } | null;
/** A hovered primary direction mark: where the pointer met it (canvas px) and its PD list row. */
type PdHoverState = { x: number; y: number; contact: EphemerisTimeLordContact } | null;
type Size = { w: number; h: number; dpr: number };

/** Size a canvas's backing store for CSS size × dpr; true when it changed. */
/** The header controls inside the plate frame: the header band's height
 * at its right end (CSS px from the wrap's top and right). */
function placeHeaderControls(node: HTMLElement | null, geo: EphemerisGeometry, style: EphemerisRenderStyle) {
  if (!node) return;
  const band = geo.headerBottom - geo.headerControlsTop;
  node.style.top = `${geo.headerControlsTop}px`;
  node.style.right = `${geo.w - geo.headerControlsRight}px`;
  node.style.height = `${band}px`;
  // Set in the plate's own header type and ink, like the painted title.
  node.style.setProperty("--aries-ephemeris-header-font-size", `${geo.headerFontPx}px`);
  node.style.setProperty("--ephem-header-band-px", `${band}px`);
  node.style.setProperty("--ephem-header-ink", style.colors.ink);
  node.style.setProperty("--ephem-header-muted", style.colors.muted);
}

/** Puts the Time Lord band's sash on the band's plate-side edge (canvas y),
 * or hides it while no band shows. A DOM write only when it moves. */
function placeBandSash(node: HTMLDivElement | null, edgeY: number | null, rowPercent: number) {
  if (!node) return;
  const hidden = edgeY == null;
  if (node.hidden !== hidden) node.hidden = hidden;
  if (hidden) return;
  const top = `${edgeY}px`;
  if (node.style.top !== top) node.style.top = top;
  // The sash reports the row size the layout derived (to the 0.1 % grid).
  const now = String(Math.round(rowPercent * 10) / 10);
  if (node.getAttribute("aria-valuenow") !== now) node.setAttribute("aria-valuenow", now);
}

/** The size the plate is laid out at: above the events row and the band, or,
 * timeline only, at its height with the band at its default (`axisHeight`):
 * only its time axis shows, as the band's ruler, with the tuner's room
 * between its dates and the events row (`plateFoot`) laid out under it. */
function layoutPlateSize<S extends { w: number; h: number }>(
  size: S,
  layout: Readonly<{ timelineOnly: boolean; laneHeight: number; axisHeight: number; plateFoot: number }>,
): S & { axisHeight?: number; foot?: number } {
  return layout.timelineOnly ? { ...size, h: Math.max(0, layout.axisHeight), foot: layout.plateFoot } : ephemerisPlateSizeWithLane(size, layout.laneHeight, layout.axisHeight);
}

/** Timeline only, the strip under the header: where the current date repeats
 * at the now-line's foot (plate px; timeLordFootTagTop): under the last lane
 * (scrolled) plus the tuner's gap, else the pane's foot less its inset. */
function nowFootOf(
  layout: Readonly<{ timeLordsTop: number | null; eventHeight: number; plateTop: number; content: number; timeLordLayer?: EphemerisTimeLordLayer }>,
  geo: EphemerisGeometry,
  paneHeight: number,
  tune: Readonly<{ footDateGapPx: number; footDateInsetPx: number }>,
): Readonly<{ under: number; foot: number }> {
  const scroll = layout.timeLordLayer?.band?.scroll ?? 0;
  return {
    under: bandTopOf(layout, geo) + layout.content - scroll + Math.max(0, tune.footDateGapPx),
    foot: paneHeight - layout.plateTop - Math.max(0, tune.footDateInsetPx),
  };
}

/** The Time Lord band's top in plate coordinates: the layout's (above the
 * plate), else under the events row. */
function bandTopOf(layout: Readonly<{ timeLordsTop: number | null; eventHeight: number }>, geo: EphemerisGeometry): number {
  return layout.timeLordsTop ?? geo.h + layout.eventHeight;
}

function fitCanvas(canvas: HTMLCanvasElement, size: Size): boolean {
  const width = Math.max(1, Math.round(size.w * size.dpr));
  const height = Math.max(1, Math.round(size.h * size.dpr));
  if (canvas.width === width && canvas.height === height) return false;
  canvas.width = width;
  canvas.height = height;
  return true;
}

function surfaceOf(canvas: HTMLCanvasElement, size: Size): EphemerisSurface | null {
  const ctx = canvasDrawOf(canvas)?.ctx;
  if (!ctx) return null;
  ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  return { ctx, width: size.w, height: size.h, dpr: size.dpr };
}

export function GraphEphemerisView({
  documentId,
  registerDisplayModeToggle,
  onDisplayModeChange,
  navbarSlotRef,
}: {
  documentId: string;
  registerDisplayModeToggle?: (toggle: () => void) => () => void;
  onDisplayModeChange?: (mode: GraphicEphemerisDisplayMode) => void;
  /** The header row's slot for the chart navbar, beside Birth/Current. */
  navbarSlotRef?: (element: HTMLElement | null) => void;
}) {
  const t = useT();
  const outOfBoundsMarkerLabel = t("ephem.outOfBoundsMarker");
  const newMoonLabel = t("search.newMoon");
  const fullMoonLabel = t("search.fullMoon");
  const solarEclipseLetter = t("ephem.eclipseLetterSolar");
  const lunarEclipseLetter = t("ephem.eclipseLetterLunar");
  const declinationNorthLetter = t("dashboard.declination.north");
  const declinationSouthLetter = t("dashboard.declination.south");
  const wrapRef = React.useRef<HTMLDivElement>(null);
  const chromeCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const canvasRef = React.useRef<HTMLCanvasElement>(null);
  // GPU curve layer between the 2D under-layer and the plot canvas (ephemeris-gl-curves).
  const underCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const curveCanvasRef = React.useRef<HTMLCanvasElement>(null);
  const curveLayerRef = React.useRef<EphemerisGlCurves | null>(null);
  const applyTimedChartOpenResult = useWorkspaceStore((s) => s.applyTimedChartOpenResult);
  const controlsOpen = useWorkspaceStore((s) => s.ephemerisControlsPane?.documentId === documentId);
  const toggleViewControls = React.useCallback(() => {
    const workspace = useWorkspaceStore.getState();
    if (workspace.ephemerisControlsPane?.documentId === documentId) workspace.closeEphemerisControlsPane();
    else workspace.openEphemerisControlsPane({ documentId });
  }, [documentId]);
  const timedChartShowRadix = useWorkspaceStore((s) => s.timedChartShowRadix);

  const cachedState = ephemerisViewStateCache.get(documentId);
  // View settings: one record per document in the shared view store (the
  // context menu and the view-controls pane write it; the daemon seeds it).
  const [fallbackView] = React.useState<EphemerisViewSettings>(
    () => useEphemerisViewStore.getState().views[documentId] ?? ephemerisViewSettingsFromState(cachedState),
  );
  const view = useEphemerisViewStore((state) => state.views[documentId]) ?? fallbackView;
  const updateView = useEphemerisViewStore((state) => state.update);
  React.useLayoutEffect(() => {
    const store = useEphemerisViewStore.getState();
    if (!store.views[documentId]) store.seed(documentId, fallbackView);
  }, [documentId, fallbackView]);
  const {
    mode, showGrid, showIngresses, showStations, showLunations, mirrored, showEquator, showOutOfBoundsRange, showSignBands,
    showRadix, showFastContacts, showPlanetContacts, hoverLineColors, showNowLine, radixPointOverrides,
    showRadixBands, showRadixReadingGlyphs, colorRadixLabels, colorRadixBands, modulus, inkMode, visibleOverrides,
    showChartEvents, showEventTimeline, hiddenEventTags, timeLordColors, zrDepth, timeLordDepths, circumBounds, pdOrbMonths, timeLordFill,
    timeLordHeight, timeLordStripHeight, timeLordsAbove, timeLordsOpen, timeLordsCollapsed, timeLordBandShare, pdDirection, pdSignificators, visibleAsteroids, converseTransits,
  } = view;
  const [meta, setMeta] = React.useState<EphemerisMeta | null>(() => ephemerisMetaCache?.meta ?? null);
  const [metaNonce, setMetaNonce] = React.useState(0);
  const [fontsReadyFor, setFontsReadyFor] = React.useState<string | null>(null);
  const [blockError, setBlockError] = React.useState<string | null>(null);
  const [metaError, setMetaError] = React.useState<string | null>(null);
  const error = metaError ?? blockError;
  const [hasData, setHasData] = React.useState(() => ephemerisStores.hasBlocks());
  // Hover flag planets in their curve's colour, else the app's chart colours.
  // The reading line at the plot centre (the document's current moment).
  const [radixPoints, setRadixPoints] = React.useState<readonly EphemerisRadixPoint[]>(
    () => ephemerisRadixPointCache.get(documentId)?.points ?? EMPTY_RADIX_POINTS,
  );
  /** Orb bands' half-width (the options' midpoint orb, served with the lines). */
  const [radixOrb, setRadixOrb] = React.useState(() => ephemerisRadixPointCache.get(documentId)?.orb ?? 0);
  /** The radix moment (UT jd) for the Birth jump; the camera centre on it
   * turns the toggle to Current (the wall clock), as the lists' toggle does. */
  const [birthJd, setBirthJd] = React.useState<number | null>(() => ephemerisRadixPointCache.get(documentId)?.birthJd ?? null);
  const birthJdRef = React.useRef(birthJd);
  /** The series the plate wants (forward, or converse across the radix
   * moment) and the store it draws: the drawn store stays until the wanted
   * one covers the visible range (the frame swaps them), so switching
   * converse transits never blanks the plate. */
  const [openingStore] = React.useState(() => ephemerisStores.store(ephemerisSeriesVariant(converseTransits, birthJd)));
  const storeRef = React.useRef<EphemerisBlockStore>(openingStore);
  const wantedStoreRef = React.useRef<EphemerisBlockStore>(openingStore);
  const [focusedOnBirth, setFocusedOnBirth] = React.useState(false);
  /** Natal line under the pointer, or clicked (pinned until clicked again or
   * Escape): forward with its contour glyphs, the other lines receded. */
  const [hoverRadixKey, setHoverRadixKey] = React.useState<string | null>(null);
  const [pinnedRadixKey, setPinnedRadixKey] = React.useState<string | null>(null);
  /** Clicked curve: stays highlighted (its rings in front) until clicked again. */
  const [pinnedPlanetId, setPinnedPlanetId] = React.useState<number | null>(null);
  const [hover, setHover] = React.useState<HoverState>(null);
  const [pdHover, setPdHover] = React.useState<PdHoverState>(null);
  const pdHoverRef = React.useRef<PdHoverState>(null);
  // The curve under the pointer, merged into the scene after its heavy part so
  // hover repaints the plot layer only.
  const [highlightPlanetId, setHighlightPlanetId] = React.useState<number | null>(null);
  // Right-click moment for the timed-chart actions (greenwich jd; the daemon
  // converts to radix-local, workspace_service._timed_chart_when_iso).
  const [menuJd, setMenuJd] = React.useState<number | null>(null);
  /** The saved event a right-click landed on (flag or timeline item), else null. */
  const [menuEventId, setMenuEventId] = React.useState<string | null>(null);
  /** The event flag menu's tag picker (at the right-click point) and remove confirmation. */
  /** The right-click landed on a plot point (station, lunation disc, natal crossing, contact). */
  const [menuOnPoint, setMenuOnPoint] = React.useState(false);
  /** The right-clicked eclipse disc's Saros identity (its Eclipse list row's)
   * and the chart whose Eclipse list shows the series, else null. */
  const [menuSaros, setMenuSaros] = React.useState<{
    selection: EclipseSarosSelection;
    launchParent: { id: string; sourceName: string };
    /** A central solar eclipse's path request (the list row's path item). */
    path: { jdUt: number; retflag: number } | null;
  } | null>(null);
  /** The disc's Saros series' first eclipse, read when its menu opens (jd + list date label). */
  const [menuSarosFirst, setMenuSarosFirst] = React.useState<{ firstJd: number; label: string | null } | null>(null);
  /** Each right-click's turn: a first-Saros answer for an earlier disc is dropped. */
  const sarosFirstSeqRef = React.useRef(0);
  /** The name the opened chart takes: the event's, or the point's as its list row names it. */
  const [menuChartName, setMenuChartName] = React.useState<string | null>(null);
  /** The Time Lord lane a right-click landed on (its band rows or side label): its own menu. */
  const [menuLane, setMenuLane] = React.useState<EphemerisTimeLordTechnique | null>(null);
  /** The row size the layout derived when the lane menu opened (its one item's small/big). */
  const [menuRowPercent, setMenuRowPercent] = React.useState(100);
  /** The primary direction mark a right-click landed on: its own menu. */
  const [menuPdMark, setMenuPdMark] = React.useState<EphemerisTimeLordContact | null>(null);
  /** A lane menu opened from code (openTimeLordLaneMenu) names its lane here, ahead of the hit-test. */
  const forcedMenuLaneRef = React.useRef<EphemerisTimeLordTechnique | null>(null);

  // Camera and paint inputs live in refs: a frame reads them, never React.
  const [openingCamera] = React.useState<EphemerisCamera | null>(() => (cachedState ? seededCamera(cachedState) : null));
  const cameraRef = React.useRef<EphemerisCamera | null>(openingCamera);
  const initialCameraRef = React.useRef<EphemerisCamera | null>(openingCamera);
  const interactedRef = React.useRef(false);
  const tweenRef = React.useRef<EphemerisCameraTween | null>(null);
  const syncBirthFocus = React.useCallback((camera: EphemerisCamera | null) => {
    const birth = birthJdRef.current;
    setFocusedOnBirth(
      camera != null && birth != null && Math.abs(cameraCenterJd(camera) - birth) <= BIRTH_FOCUS_TOLERANCE_DAYS,
    );
  }, []);
  React.useLayoutEffect(() => {
    birthJdRef.current = birthJd;
    syncBirthFocus(tweenRef.current?.to ?? cameraRef.current);
  }, [birthJd, syncBirthFocus]);

  /** A step waiting for its months to become resident (see stepBy). */
  const pendingStepRef = React.useRef<EphemerisCamera | null>(null);
  const pendingStepTimerRef = React.useRef<number | null>(null);
  /** Lands the waiting step; read by the store subscription. */
  const stepLandedRef = React.useRef<() => void>(() => {});
  const stepResidentRef = React.useRef<(camera: EphemerisCamera) => boolean>(() => false);
  const panDirectionRef = React.useRef<-1 | 0 | 1>(0);
  const lastStartRef = React.useRef<number | null>(null);
  const sizeRef = React.useRef<Size | null>(null);
  const sceneRef = React.useRef<EphemerisScene | null>(null);
  const hoverGlyphColorsRef = React.useRef<EphemerisMeta["hoverGlyphColors"]>(undefined);
  const styleRef = React.useRef<EphemerisRenderStyle | null>(null);
  const geoRef = React.useRef<EphemerisGeometry | null>(null);
  const measureRef = React.useRef<{ font: string; spacing: UiTextSpacing; measure: TextMeasure } | null>(null);
  const chromeInputsRef = React.useRef<readonly unknown[] | null>(null);
  const fontsReadyRef = React.useRef(false);
  const frameRef = React.useRef<() => void>(() => {});
  const frameSchedulerRef = React.useRef<FrameScheduler | null>(null);
  const heldNavigationKeysRef = React.useRef(new Set<GraphicEphemerisStepKey>());
  const persistTimerRef = React.useRef<number | null>(null);
  const settleTimerRef = React.useRef<number | null>(null);
  const hoverRef = React.useRef<HoverState>(null);
  const pointerRef = React.useRef<{ x: number; y: number } | null>(null);
  const dragRef = React.useRef<{ pointerId: number; startX: number; camera: EphemerisCamera; moved: boolean } | null>(null);
  /** A drag on the Time Lord strip's plate-side edge sets the strip's
   * height: its height at the grab
   * plus the pointer's movement since (timeLordSashStrip; fractional while
   * dragging), down to `floor`, or, past the plot's minimum, timeline only
   * (share 1). `strip` is that height as a fraction of the pane; both ride
   * the inputs ref per frame (the layout derives the row size) and are
   * written once at release, rounded once. */
  const bandResizeRef = React.useRef<{ pointerId: number; startY: number; startHeight: number; height: number; floor: number; strip: number; share: number; moved: boolean } | null>(null);
  /** The row size the last layout derived for the lanes (percent): the lane
   * menu's and the toggle's small/big reads it. */
  const liveRowPercentRef = React.useRef(100);
  /** The plot-shown strip height of the last live layout, a fraction of the
   * pane: the height a lane change pins while no strip height is stored yet
   * (the migration), so the lanes refill it from then on. */
  const livePlotStripRef = React.useRef(0);
  /** The lane whose chevron shows: the one under the pointer (the hover
   * path), and the one whose chevron a press began on (until release).
   * Paint only, read by the next frame. */
  const chevronHoverRef = React.useRef<EphemerisTimeLordTechnique | null>(null);
  const chevronPressRef = React.useRef<EphemerisTimeLordTechnique | null>(null);
  /** The band's vertical scroll (px; frontend view state, clamped by every
   * layout) and a drag of its thumb. */
  const bandScrollRef = React.useRef(0);
  /** Techniques just turned on in this view (not the document's first load):
   * the first layout with their lane scrolls the band to show it, once. */
  const revealLanesRef = React.useRef(new Set<EphemerisTimeLordTechnique>());
  /** Off until the document's stored view state has seeded the store. */
  const revealArmedRef = React.useRef(false);
  const thumbDragRef = React.useRef<{ pointerId: number; startY: number; startScroll: number; perPx: number } | null>(null);
  /** The live frame is "timeline only": the plot is not drawn, so nothing of it is hit. */
  const plotHiddenRef = React.useRef(false);
  /** The app's horizontal sash on that edge, placed by each frame. */
  const bandSashRef = React.useRef<HTMLDivElement>(null);
  const [bandSashDragging, setBandSashDragging] = React.useState(false);
  const mountedAtRef = React.useRef(0);
  const warmOpenRef = React.useRef(false);
  const firstPaintRef = React.useRef(false);
  const hasDataRef = React.useRef(hasData);
  /** Rings and planet contacts, derived from the resident curves month by
   * month: on screen with the curves, forgotten with their blocks. */
  const derivedMarks = React.useMemo(() => new EphemerisDerivedMarks(peekEphemerisBlock), []);
  /** Ingress glyphs and station letters read off the resident curves until
   * the daemon's rows land: paint-only, never hit-tested (frameData holds
   * the daemon's rows alone). */
  const provisionalMarks = React.useMemo(() => new EphemerisProvisionalMarks(peekEphemerisBlock), []);
  /** Points, per-point choice and the fast-contacts toggle, readable per frame. */
  const radixInputsRef = React.useRef<{ points: readonly EphemerisRadixPoint[]; visible: (p: EphemerisRadixPoint) => boolean; fast: boolean }>({
    points: EMPTY_RADIX_POINTS,
    visible: () => false,
    fast: false,
  });
  const radixLayerRef = React.useRef<EphemerisRadixLayer>(EMPTY_RADIX_LAYER);
  const pinnedPlanetRef = React.useRef<number | null>(null);
  const pinnedRadixRef = React.useRef<string | null>(null);
  /** The pinned natal line's recede fade, sampled per plot frame. */
  const recedeFadeRef = React.useRef<EphemerisRecedeFade | null>(null);
  /** Inspector regions this view wrote: the hovered one, and the clicked one
   * it pinned (inspectorActiveRegion, the wheel's click pin). */
  const ownHoverKeyRef = React.useRef<string | null>(null);
  const ownPinKeyRef = React.useRef<string | null>(null);
  const radixDocumentId = useEphemerisRadixDocumentId(documentId);
  const radixRevision = useEphemerisRadixRevision(documentId);
  const viewId = React.useId();

  const theme = useThemeStore((s) => s.theme);
  const styleRevision = useStyleRevision();
  const typographyRevision = useTypographyRevision();
  const ephemerisDataKey = useEphemerisDataKey();
  const chartTextFont = morinusTextFontFromTokens(theme?.appTokens);
  const chartSymbolFont = resolveSymbolFont(theme?.appTokens);
  const chartFontKey = `${chartTextFont}\u0000${chartSymbolFont}`;
  const fontsReady = fontsReadyFor === chartFontKey;
  const chartProfileOverrides =
    theme?.profileOverrides.chartPalette ?? EMPTY_EPHEMERIS_PROFILE_OVERRIDES;
  const ephemerisPaletteOverrides = React.useMemo(() => {
    const outOfBounds = theme?.appTokens?.["--aries-destructive"]?.trim();
    return outOfBounds
      ? { ...chartProfileOverrides, "--aries-destructive": outOfBounds }
      : chartProfileOverrides;
  }, [chartProfileOverrides, theme?.appTokens]);
  const profilePlanetColors = theme?.profileOverrides.chartData.planets;
  const effectivePalette = React.useMemo(
    () => resolveEphemerisRenderPalette(
      meta?.colors ?? DEFAULT_EPHEMERIS_RENDER_PALETTE,
      ephemerisPaletteOverrides,
    ),
    [ephemerisPaletteOverrides, meta?.colors],
  );
  // The planets and the asteroids: one curve list (one series path, one
  // renderer), two drawers. Profile planet colours are the planets' alone.
  const metaBodies = React.useMemo(() => splitEphemerisBodies(meta?.planets ?? []), [meta]);
  const effectivePlanets = React.useMemo(
    () => (meta ? [...applyEphemerisPlanetProfileColors(metaBodies.planets, profilePlanetColors), ...metaBodies.asteroids] : []),
    [meta, metaBodies, profilePlanetColors],
  );
  const drawerBodies = React.useMemo(() => splitEphemerisBodies(effectivePlanets), [effectivePlanets]);
  const loadedTimeLords = useEphemerisTimeLords(documentId, radixDocumentId, radixRevision, view);
  // Period colours, the levels shown (releasing depth, every technique's
  // depth) and the directions drawn (direct, converse, both) are display
  // only: frame-read inputs, repainted at once with the lanes already loaded
  // (never a time-lord refetch). The depths alone resize the band.
  const timeLords = React.useMemo(
    () =>
      timeLordLanesForPdDirection(timeLordLanesAtDepth(loadedTimeLords, zrDepth, timeLordDepths), pdDirection, pdSignificators).map((lane) =>
        lane.technique === "circumambulation" && !circumBounds ? { ...lane, plainBand: true } : lane,
      ),
    [loadedTimeLords, zrDepth, timeLordDepths, circumBounds, pdDirection, pdSignificators],
  );
  // Strip height (sash), open techniques and placement are display state
  // too: the next frame lays the retained lanes out again and derives the
  // row size that fills the strip.
  // Period titles (timeline only): one retained resolver per language and
  // sign names; the frame reads it, never builds a title.
  const signNames = meta?.signNames;
  const timeLordTitles = React.useMemo(() => createTimeLordPeriodTitles(t, signNames ?? []), [t, signNames]);
  // `strip` is the stored strip height (a fraction of the pane; 0 = none
  // stored, the strip starts as its lanes at `migrationRows`, the old row size).
  const timeLordInputsRef = React.useRef({ lanes: timeLords, planets: effectivePlanets, colors: timeLordColors, pdOrbMonths, fill: timeLordFill,
    migrationRows: timeLordHeight, strip: timeLordStripHeight, above: timeLordsAbove, open: timeLordsOpen, collapsed: timeLordsCollapsed, bandShare: timeLordBandShare, titles: timeLordTitles });
  React.useLayoutEffect(() => {
    // A sash drag in progress owns the strip height and the timeline-only
    // flag until its release writes them: a re-render mid-drag never restores the stored ones.
    const resize = bandResizeRef.current;
    timeLordInputsRef.current = { lanes: timeLords, planets: effectivePlanets, colors: timeLordColors, pdOrbMonths, fill: timeLordFill,
      migrationRows: timeLordHeight, strip: resize ? resize.strip : timeLordStripHeight, above: timeLordsAbove, open: timeLordsOpen, collapsed: timeLordsCollapsed,
      bandShare: resize ? resize.share : timeLordBandShare, titles: timeLordTitles };
    requestFrameRef.current();
  }, [timeLords, effectivePlanets, timeLordColors, pdOrbMonths, timeLordFill, timeLordHeight, timeLordStripHeight, timeLordsAbove, timeLordsOpen, timeLordsCollapsed, timeLordBandShare, timeLordTitles]);
  // Planets without a stored choice follow the mode's factory default; an
  // asteroid without a pick is off.
  const visible = React.useMemo(
    () => ({
      ...effectiveEphemerisVisibility(metaBodies.planets, mode, visibleOverrides),
      ...ephemerisAsteroidVisibility(metaBodies.asteroids, visibleAsteroids),
    }),
    [metaBodies, mode, visibleOverrides, visibleAsteroids],
  );
  // The shown asteroids' rows load into the resident months (the store's
  // asteroid tier): a pick adds its curve, the plate stays as drawn. The
  // wants go to the wanted series' store (forward or converse), so a
  // converse switch asks the new store for the same asteroids.
  const shownAsteroidKey = metaBodies.asteroids.filter((a) => visible[a.id]).map((a) => a.id).join(",");
  const asteroidSeriesVariant = ephemerisSeriesVariant(converseTransits, birthJd);
  React.useEffect(() => {
    const store = ephemerisStores.store(asteroidSeriesVariant);
    store.setAsteroids(viewId, shownAsteroidKey ? shownAsteroidKey.split(",").map(Number) : null);
    return () => store.setAsteroids(viewId, null);
  }, [asteroidSeriesVariant, shownAsteroidKey, viewId]);
  const metaRef = React.useRef(meta);
  React.useLayoutEffect(() => {
    metaRef.current = meta;
  }, [meta]);

  const dignityBySign = React.useMemo(() => dignityTable(meta?.dignityBySign), [meta?.dignityBySign]);
  const zodiacLabel = meta?.zodiacLabel?.trim() ?? "";
  const monthLabels = meta?.monthLabels;
  // Calendar parts of a JD, the month capitalized like the hover flag's date
  // (ephemeris-hit-test).
  const dateParts = React.useCallback(
    (jd: number) => {
      const { year, month, day } = calendarOfJd(jd);
      const monthTxt = monthLabels?.[month - 1] ?? "";
      return { day, month: `${monthTxt.charAt(0).toUpperCase()}${monthTxt.slice(1)}`, year };
    },
    [monthLabels],
  );
  // Localized technical header: what the plate is (kind, zodiac, modulus).
  // The date lives in the reading-line tag and the ruler, not here.
  const headerText = React.useCallback(() => {
    const modulusTxt = `${modulus}°`;
    if (mode === "declination") return t("ephem.plateHeaderDeclination");
    return zodiacLabel
      ? t("ephem.plateHeaderLongitude", { zodiac: zodiacLabel, modulus: modulusTxt })
      : t("ephem.plateHeaderLongitudeNoZodiac", { modulus: modulusTxt });
  }, [modulus, mode, t, zodiacLabel]);
  const nowLineLabel = React.useCallback((jd: number) => t("ephem.nowLineDate", dateParts(jd)), [dateParts, t]);

  // The header controls' measured box: the plate reserves it at the right
  // end of its header band (ephemeris-geometry) and the frame places the
  // controls there.
  const headerControlsRef = React.useRef<HTMLDivElement>(null);
  const [headerControls, setHeaderControls] = React.useState<EphemerisHeaderControls | null>(null);
  React.useLayoutEffect(() => {
    const node = headerControlsRef.current;
    if (!node) return;
    // Width only: the cells take the band's height, so measuring it back
    // would feed the band its own size.
    const measureControls = () => {
      const width = node.offsetWidth;
      setHeaderControls((prev) => (prev?.width === width ? prev : width > 0 ? { width } : null));
    };
    measureControls();
    const ro = new ResizeObserver(measureControls);
    ro.observe(node);
    return () => ro.disconnect();
  }, []);

  const eclipseHalo = useEphemerisEclipseTuneStore((state) => state.tune);
  const stripTune = useEphemerisTimeLordStripTuneStore((state) => state.tune);
  const baseScene = React.useMemo<Omit<EphemerisScene, "highlightPlanetId"> | null>(
    () =>
      meta
        ? {
            mode,
            planets: effectivePlanets,
            visible,
            signGlyphs: meta.signGlyphs,
            signNames: meta.signNames,
            monthLabels: meta.monthLabels,
            showGrid,
            showIngresses,
            showStations,
            showLunations,
            lunationLabels: { new: newMoonLabel, full: fullMoonLabel },
            eclipseLetters: { solar: solarEclipseLetter, lunar: lunarEclipseLetter },
            eclipseHalo,
            outOfBoundsLabel: outOfBoundsMarkerLabel,
            declinationTurnLetters: { north: declinationNorthLetter, south: declinationSouthLetter },
            modulus,
            inkMode,
            mirrored,
            dignityBySign,
            usePlanetColors: meta.usePlanetColors ?? false,
            showEquator,
            showOutOfBoundsRange,
            showSignBands,
            showRadix: mode === "longitude" && showRadix,
            showPlanetContacts: mode === "longitude" && showPlanetContacts,
            showRadixBands,
            showRadixReadingGlyphs,
            colorRadixLabels,
            colorRadixBands,
            radixBandOrb: radixOrb,
            showNowLine,
            nowLineLabel,
            dateLabel: nowLineLabel,
            headerText,
            headerControls: headerControls ?? undefined,
          }
        : null,
    [colorRadixBands, colorRadixLabels, declinationNorthLetter, declinationSouthLetter, dignityBySign, eclipseHalo, effectivePlanets, fullMoonLabel, headerControls, headerText, inkMode, lunarEclipseLetter, meta, mirrored, mode, modulus, newMoonLabel, nowLineLabel, outOfBoundsMarkerLabel, radixOrb, solarEclipseLetter, showEquator, showGrid, showIngresses, showLunations, showNowLine, showStations, showOutOfBoundsRange, showPlanetContacts, showRadix, showRadixBands, showRadixReadingGlyphs, showSignBands, visible],
  );
  // Hover only re-spreads the finished scene: every heavy field keeps its
  // identity, so the chrome inputs stay equal and only the plot repaints.
  const scene = React.useMemo<EphemerisScene | null>(
    () =>
      baseScene
        ? { ...baseScene, highlightPlanetId: pinnedPlanetId ?? highlightPlanetId, radixFocusKey: pinnedRadixKey ?? hoverRadixKey, radixFocusPinned: pinnedRadixKey != null }
        : null,
    [baseScene, highlightPlanetId, hoverRadixKey, pinnedPlanetId, pinnedRadixKey],
  );

  React.useLayoutEffect(() => {
    radixInputsRef.current = {
      points: radixPoints,
      visible: (point) =>
        Object.prototype.hasOwnProperty.call(radixPointOverrides, point.key)
          ? Boolean(radixPointOverrides[point.key])
          : point.defaultVisible,
      fast: showFastContacts,
    };
    pinnedPlanetRef.current = pinnedPlanetId;
    pinnedRadixRef.current = pinnedRadixKey;
    requestFrameRef.current();
  }, [pinnedPlanetId, pinnedRadixKey, radixPointOverrides, radixPoints, showFastContacts]);

  // A natal-line pin fades the other lines down, its release back up, after
  // the style's short pause; the plot frame samples the fade (no React state
  // per frame). Reduced motion jumps. Hover never reaches this.
  React.useLayoutEffect(() => {
    const radix = styleRef.current?.radix;
    const reducedMotion = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches === true;
    recedeFadeRef.current = retargetEphemerisRecede(recedeFadeRef.current, pinnedRadixKey != null ? 1 : 0, pinnedRadixKey, ephemerisNow(), {
      delayMs: radix?.radixRecedeDelayMs ?? 0,
      durationMs: radix?.radixRecedeFadeMs ?? 0,
      reducedMotion,
    });
    requestFrameRef.current();
  }, [pinnedRadixKey]);

  // Everything the persisted state needs, readable from callbacks.
  const togglesRef = React.useRef({ ...view, visible });
  React.useLayoutEffect(() => {
    togglesRef.current = { ...view, visible };
  }, [view, visible]);

  // One paint per display frame, many requests merged (lib/graphics/scheduler).
  const requestFrame = React.useCallback(() => {
    frameSchedulerRef.current ??= createFrameScheduler(() => frameRef.current());
    frameSchedulerRef.current.request();
  }, []);
  const requestFrameRef = React.useRef(requestFrame);
  // A large eclipse-halo picture builds between frames; a frame follows each one.
  React.useEffect(() => onEclipseHaloPicture(() => requestFrameRef.current()), []);

  /** Whether a step to `camera` lands on resident curves. Rings, planet
   * contacts and provisional ingress glyphs and station letters are derived
   * from those curves, so they land with the step; the daemon's exact marks
   * and station years are overlays that never hold a step back and replace
   * the provisional ones once the burst stops (prefetched ahead while idle). */
  const stepResident = React.useCallback(
    (camera: EphemerisCamera) => storeRef.current.isResident(camera.startJd, cameraEndJd(camera), false),
    [],
  );
  React.useLayoutEffect(() => {
    stepResidentRef.current = stepResident;
  }, [stepResident]);
  const radixLayerMemoRef = React.useRef<{ inputs: readonly unknown[]; layer: EphemerisRadixLayer } | null>(null);

  /** The radix layer and planet contacts for this frame: derived from the
   * frame's resident curves, filtered by the scene's toggles. Derived rows
   * keep their identity while no curve landed, so an unchanged filter input
   * set reuses the last layer (no per-frame work during a tween). */
  const radixLayerFor = React.useCallback(
    (currentScene: EphemerisScene, data: EphemerisFrameData): EphemerisRadixLayer => {
      if (currentScene.mode !== "longitude" || (!currentScene.showRadix && !currentScene.showPlanetContacts)) {
        return EMPTY_RADIX_LAYER;
      }
      const inputs = radixInputsRef.current;
      const points = currentScene.showRadix ? inputs.points : EMPTY_RADIX_POINTS;
      const rows = currentScene.showRadix ? derivedMarks.crossings(data.blocks, points) : EMPTY_RADIX_LAYER.crossings;
      const contacts = currentScene.showPlanetContacts ? derivedMarks.contacts(data.blocks) : EMPTY_RADIX_LAYER.contacts;
      const memoInputs = [points, inputs.visible, rows, currentScene.visible, currentScene.modulus, inputs.fast, contacts];
      const memo = radixLayerMemoRef.current;
      if (memo && memo.inputs.length === memoInputs.length && memo.inputs.every((v, i) => v === memoInputs[i])) {
        return memo.layer;
      }
      const layer = ephemerisRadixLayer(points, inputs.visible, rows, currentScene, inputs.fast, contacts);
      radixLayerMemoRef.current = { inputs: memoInputs, layer };
      return layer;
    },
    [derivedMarks],
  );

  // --- Event flags: the owning radix's saved events, all fetched at once (a
  // chart has tens) and culled by the camera in the painter; refetched when
  // the daemon reports a change for that radix, the current flags staying on
  // screen meanwhile. Showing, hiding or tuning them only repaints the plot.
  const [eventMarks, setEventMarks] = React.useState(
    () => ephemerisEventMarkCache.get(documentId)?.marks ?? EMPTY_EVENT_MARKS,
  );
  const [eventMarksOwner, setEventMarksOwner] = React.useState(
    () => ephemerisEventMarkCache.get(documentId)?.ownerId ?? null,
  );
  const eventMarksRevision = useEphemerisEventMarksRevisions((state) => ephemerisEventMarksRevision(state, eventMarksOwner));
  React.useEffect(() => {
    const cached = ephemerisEventMarkCache.get(documentId);
    if (cached && cached.revision === eventMarksRevision) return;
    const controller = new AbortController();
    void fetchEphemerisEventMarks(documentId, controller.signal)
      .then((wire) => {
        const marks = Object.freeze(wire.marks ?? []);
        const revision = ephemerisEventMarksRevision(useEphemerisEventMarksRevisions.getState(), wire.ownerDocumentId);
        ephemerisEventMarkCache.set(documentId, { revision, ownerId: wire.ownerDocumentId, marks });
        setEventMarks(marks);
        setEventMarksOwner(wire.ownerDocumentId);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("[ephemeris-event-marks]", err);
      });
    return () => controller.abort();
  }, [documentId, eventMarksRevision]);
  const eventTune = useEphemerisEventsTuneStore((state) => state.tune);
  const eventPainters = React.useMemo(
    () => ({ flags: new EphemerisEventFlags(), lane: new EphemerisEventLane(), coloring: new EphemerisEventColoringMemo() }),
    [],
  );
  const eventInputsRef = React.useRef({ marks: eventMarks, show: showChartEvents, lane: showEventTimeline, hidden: hiddenEventTags, tune: eventTune });
  // The event under the pointer: a ref read by the frame, so hover repaints
  // the plot layer only (no React render, relayout or measuring).
  const eventHoverRef = React.useRef<EphemerisEventHover>({ id: null });
  // The selected event: a click on its flag or timeline item (or its row in
  // the Events pane) selects it and it stays highlighted; a click on empty
  // plate or Escape clears it. View state read by the frame, like hover.
  const eventSelectedRef = React.useRef<string | null>(null);
  const setSelectedEvent = React.useCallback((id: string | null) => {
    if (eventSelectedRef.current === id) return;
    eventSelectedRef.current = id;
    requestFrameRef.current();
  }, []);
  // The last click on an event: a second one inside the double-click time is
  // the double-click's own (WebKit's pointerup carries no click count).
  const lastEventClickRef = React.useRef<{ id: string; at: number } | null>(null);
  /** The double-clicked plot point's dotted crosshair (view state, like the pins). */
  const crosshairRef = React.useRef<EphemerisCrosshair | null>(null);
  /** The last click on a snapped plot point: its repeat (a double-click's second click) leaves the pin alone. */
  const lastPointClickRef = React.useRef<{ planet: number; jd: number; at: number } | null>(null);
  /** The last click that folded or unfolded a technique (marker or sliver):
   * a double-click there is already done by its first click, so neither its
   * second click nor the double-click toggles again. */
  const lastDisclosureClickRef = React.useRef<{ technique: EphemerisTimeLordTechnique; at: number } | null>(null);
  React.useLayoutEffect(() => {
    eventInputsRef.current = { marks: eventMarks, show: showChartEvents, lane: showEventTimeline, hidden: hiddenEventTags, tune: eventTune };
    requestFrameRef.current();
  }, [eventMarks, eventTune, hiddenEventTags, showChartEvents, showEventTimeline]);
  const liveEventHeightRef = React.useRef(0);
  /** The live frame's plate shift (the Time Lord band's height while it sits
   * above the plate, else 0): pointer y minus this is plate y. */
  const plateTopRef = React.useRef(0);
  // Lanes with primary direction hits moved to the events row (dev panel
  // "Directions in events row"): rebuilt only when the lanes or the tune
  // change, so a gesture reuses them and the hit colours stay cached.
  const hitRowLanesRef = React.useRef<{ lanes: unknown; tune: unknown; orb: number; above: boolean; out: typeof timeLords; hits: boolean; gaps: TimeLordGaps } | null>(null);
  /** The row size that fills the strip (timeLordStripRows), kept per lanes,
   * open, collapsed, gaps, titles and strip height: a static frame, a hit
   * test or an export at the same height never solves again. */
  const stripRowsRef = React.useRef<{ lanes: unknown; open: unknown; collapsed: unknown; gaps: unknown; titles: unknown; height: number;
    out: ReturnType<typeof timeLordStripRows> } | null>(null);
  /** The Time Lord strip tuner's values (dev panel; defaults in release
   * builds), read by every layout: a change repaints the next frame only. */
  const stripTuneRef = React.useRef(stripTune);
  React.useLayoutEffect(() => {
    stripTuneRef.current = stripTune;
    requestFrameRef.current();
  }, [stripTune]);
  const timelineLayout = React.useCallback((size: Readonly<{ w: number; h: number }>, forExport = false) => {
    const paneHeight = size.h;
    const inputs = timeLordInputsRef.current;
    const events = eventInputsRef.current;
    let memo = hitRowLanesRef.current;
    if (!memo || memo.lanes !== inputs.lanes || memo.tune !== events.tune || memo.orb !== inputs.pdOrbMonths || memo.above !== inputs.above) {
      const tune = events.tune;
      // The orb is a span on the time axis (view option, whole months), not an arc.
      const hitRow = tune.pdInEventRow
        ? { height: tune.pdStripHeight, orbDays: inputs.pdOrbMonths * MEAN_MONTH_DAYS, lordGlyphScale: tune.pdLordGlyphScale, ticks: !tune.pdStemsFromLane || inputs.above }
        : null;
      const out = hitRow
        ? inputs.lanes.map((lane) => (lane.technique === "circumambulation" && lane.contacts?.length ? { ...lane, hitRow } : lane))
        : inputs.lanes;
      memo = { lanes: inputs.lanes, tune, orb: inputs.pdOrbMonths, above: inputs.above, out, hits: out.some((lane) => lane.hitRow),
        gaps: { levelGap: tune.laneLevelGap, techniqueGap: tune.laneTechniqueGap, originalGaps: tune.laneOriginalGaps } };
      hitRowLanesRef.current = memo;
    }
    const lanes = memo.out;
    const { migrationRows, strip, above, open, collapsed, bandShare, titles, ...layerInputs } = inputs;
    const { gaps } = memo;
    // The lanes' natural height at 100 % (capped): it sizes the events row
    // and the time axis, never the strip itself.
    const natural = timeLordLaneHeight(paneHeight, lanes, gaps);
    // The events row (and the direction glyph pairs in it) is the event
    // timeline's: its room is set at the natural band height, so the row
    // size and the sash never resize it or move the pairs off the band's top.
    const plotEventHeight = ephemerisEventLaneHeightFor(paneHeight - 2 * natural, events.lane, events.marks.length, events.tune, memo.hits);
    // The strip has its own height
    // (the sash's, a fraction of the pane), up to the plot at its minimum
    // (the timeline-only header plus the plot's sliver). Share 1 is timeline only.
    // The lanes fill it: the row
    // size is derived (timeLordStripRows; open ones at full size, collapsed
    // ones slivers). Timeline only, the lanes keep the row size of the
    // stored, collapse-point strip (no refill, no jump at the switch), and
    // every technique that is no sliver carries a row of period titles.
    const timelineOnly = lanes.length > 0 && bandShare >= 1;
    const tuning = stripTuneRef.current;
    // Timeline only, the events row gets more title rows (the tuner's,
    // EPHEMERIS_TIMELINE_ONLY_EVENT_ROWS by default); without events it adds nothing.
    const timelineEventTune = ephemerisTimelineOnlyEventTune(events.tune, tuning.eventTitleRows);
    const timelineEventHeight = timelineEventTune === events.tune ? plotEventHeight
      : ephemerisEventLaneHeightFor(paneHeight - 2 * natural, events.lane, events.marks.length, timelineEventTune, memo.hits);
    const eventTune = timelineOnly ? timelineEventTune : events.tune;
    const eventHeight = timelineOnly ? timelineEventHeight : plotEventHeight;
    // The plate's height with the band at its default: a taller band shrinks
    // the plate, never its time axis (the reading line's date stays readable).
    // Timeline only too: the plot-shown events row, so the axis keeps the size it has with the plot.
    const axisHeight = paneHeight - plotEventHeight - Math.min(Math.round(natural), Math.floor(paneHeight * 0.75));
    const style = styleRef.current;
    // The timeline-only header (the plate's inset, room above the dates, its
    // time axis at the plot-shown size, room under the dates, the events
    // row); the strip the rest. Plus the plot's sliver it is the plot's
    // minimum, the plot-shown strip's limit.
    const header = timeLordTimelineOnlyLayout({
      paneHeight, axisHeight, eventHeight: timelineEventHeight, above,
      rulerHeight: style ? ephemerisTimeAxisBandHeight(size.w, Math.max(0, axisHeight), style) : 0,
      rulerInset: style ? ephemerisPlateInset(size.w, Math.max(0, axisHeight), style) : 0,
      axisTop: tuning.axisTopPx, axisGap: tuning.axisEventGapPx,
    });
    const timeline = timelineOnly ? header : null;
    const plotMinimum = header.header + tuning.plotSliverPx;
    // The plot-shown strip: the stored height, else (none stored yet) its
    // lanes at the old row size; whole px, capped at the plot's minimum.
    // Timeline only it is the collapse-point height the row size reads.
    const stripMax = timeLordBandMax(paneHeight, plotMinimum);
    const plotStrip = !lanes.length || paneHeight <= 0 ? 0
      : strip > 0 ? Math.max(1, Math.round(Math.min(strip * paneHeight, stripMax)))
        : timeLordBandHeight({ paneHeight, plotMinimum,
          content: timeLordBandContentHeight(lanes, { rowScale: migrationRows / 100, open, collapsed, scroll: 0 }, gaps) });
    const height = timeline ? timeline.height : plotStrip;
    const fillTitles = timelineOnly ? titles : undefined;
    let fill = stripRowsRef.current;
    if (!fill || fill.lanes !== lanes || fill.open !== open || fill.collapsed !== collapsed || fill.gaps !== gaps
      || fill.titles !== fillTitles || fill.height !== plotStrip) {
      const solved = timeLordStripRows({
        lanes, open, collapsed, gaps, height: plotStrip, min: EPHEMERIS_TIME_LORD_HEIGHT_MIN, max: EPHEMERIS_TIME_LORD_HEIGHT_MAX });
      // Timeline only: the same row size, the lanes' height with their titles.
      const out = fillTitles ? { rowPercent: solved.rowPercent, content: timeLordBandContentHeight(lanes,
        { rowScale: solved.rowPercent / 100, open, collapsed, scroll: 0, titles: fillTitles }, gaps) } : solved;
      fill = { lanes, open, collapsed, gaps, titles: fillTitles, height: plotStrip, out };
      stripRowsRef.current = fill;
    }
    const { rowPercent, content } = fill.out;
    const rowScale = rowPercent / 100;
    const rows = timelineOnly
      ? { rowScale, open, collapsed, scroll: forExport ? 0 : bandScrollRef.current, titles }
      : { rowScale, open, collapsed, scroll: forExport ? 0 : bandScrollRef.current };
    if (!forExport) {
      liveRowPercentRef.current = rowPercent;
      if (plotStrip) livePlotStripRef.current = plotStrip / paneHeight;
    }
    // The scroll stays inside this content and this band height.
    let scroll = forExport ? 0 : Math.min(Math.max(0, bandScrollRef.current), Math.max(0, content - height));
    // A lane just turned on refills the strip with the others; only where
    // the strip scrolls (lanes too tall at the smallest row size) is it
    // brought into view (the smallest scroll), once, as soon as it is laid out.
    if (!forExport && revealLanesRef.current.size && height) {
      for (const technique of [...revealLanesRef.current]) {
        const next = timeLordRevealScroll({ ...layerInputs, lanes, height, ...gaps, band: { ...rows, scroll } }, technique);
        if (next == null) continue;
        revealLanesRef.current.delete(technique);
        scroll = next;
      }
    }
    if (!forExport) bandScrollRef.current = scroll;
    // Plate coordinates. Above the plate the band's top is -height and the
    // plate (and the events row under it) paints shifted down by plateTop.
    // Timeline only, the plate shifts so its time axis band (its inset above
    // the rule, rulerY to its foot) is the ruler: at the pane's top with the
    // band under it, or with the band above, at the foot above the events row
    // (timeLordTimelineOnlyLayout).
    const plateTop = timeline ? timeline.plateTop : above && height ? height : 0;
    const timeLordsTop: number | null = timeline ? timeline.timeLordsTop : plateTop ? -height : null;
    const timeLordLayer: EphemerisTimeLordLayer | undefined = height
      ? { ...layerInputs, lanes, height, ...gaps, band: { ...rows, scroll },
        ...(forExport ? { chrome: false } : { chevronLane: chevronPressRef.current ?? chevronHoverRef.current }) }
      : undefined;
    return {
      laneHeight: eventHeight + height,
      axisHeight,
      eventHeight,
      plotEventHeight,
      eventTune,
      plateTop,
      timeLordsTop,
      timelineOnly,
      content,
      rowPercent,
      plotStrip,
      plotMinimum,
      plateFoot: timelineOnly ? tuning.axisEventGapPx : 0,
      // Timeline only: the events lifted towards the dates, the direction
      // glyph pairs on longer leaders and the title pitch (the lane clamps).
      eventPlace: timeLordEventPlace(tuning, timelineOnly),
      timeLordLayer,
    };
  }, []);
  /** This frame's events layer; absent while flags and timeline are off or
   * there are no events. Only the live frame carries the pointer's hover. */
  const eventsLayer = React.useCallback((laneHeight: number, live: boolean, tune?: EphemerisEventsLayer["tune"], place?: EphemerisEventsLayer["place"] | null): EphemerisEventsLayer | undefined => {
    const inputs = eventInputsRef.current;
    // Without events the layer still carries the marker row for direction hits.
    if (laneHeight <= 0 && (!inputs.marks.length || !inputs.show)) return undefined;
    // The layout's tune (timeline only: more title rows), else the view's.
    return { painters: eventPainters, marks: inputs.marks, tune: tune ?? inputs.tune, hiddenTags: inputs.hidden, showFlags: inputs.show, showTimeline: inputs.lane, laneHeight, ...(place ? { place } : {}),
      ...(live ? { hover: { ...eventHoverRef.current, selected: eventSelectedRef.current } } : {}) };
  }, [eventPainters]);
  /** The saved event whose flag or timeline item is under the pointer, from
   * the last live paint. */
  /** The event flag or timeline item under the pointer, drawn on top; the
   * plot's own interactive objects still take the pointer first (eventHitAt). */
  const eventFlagHitAt = React.useCallback((clientX: number, clientY: number): EphemerisEventPointerHit | null => {
    const canvas = canvasRef.current;
    const size = sizeRef.current;
    const inputs = eventInputsRef.current;
    if (!canvas || !size || !inputs.marks.length) return null;
    const rect = canvas.getBoundingClientRect();
    const x = clientX - rect.left;
    const y = clientY - rect.top - plateTopRef.current;
    const flag = inputs.show && !plotHiddenRef.current ? eventPainters.flags.hitPart(x, y) : null;
    if (flag) return flag;
    const laneId = inputs.lane && liveEventHeightRef.current > 0 ? eventPainters.lane.hitTest(x, y) : null;
    return laneId ? { id: laneId, part: "lane" } : null;
  }, [eventPainters]);
  const setHoverEvent = React.useCallback((hit: EphemerisEventPointerHit | null) => {
    const id = hit?.id ?? null;
    const onDate = hit?.part === "date";
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.style.cursor = onDate ? "pointer" : "";
      // Marks the press target for the Events pane's outside-press rule, which
      // runs in the capture phase before the canvas's own pointerdown.
      if (id != null) canvas.dataset.ariesChartEventPress = "";
      else delete canvas.dataset.ariesChartEventPress;
    }
    if (eventHoverRef.current.id === id && Boolean(eventHoverRef.current.onDate) === onDate) return;
    eventHoverRef.current = { id, onDate };
    requestFrameRef.current();
  }, []);
  /** The lane whose chevron shows under the pointer: a repaint of the next
   * frame only when it changes (no layout depends on it). */
  const setChevronHover = React.useCallback((technique: EphemerisTimeLordTechnique | null) => {
    if (chevronHoverRef.current === technique) return;
    chevronHoverRef.current = technique;
    requestFrameRef.current();
  }, []);
  const designTunerOpen = useDesignTunerStore((state) => state.open);
  // An event clicked in the Events pane: the camera slides to it (keeping the
  // zoom) when it is out of view; its flag unfolds when the zoom gives it room.
  const eventFocus = useEphemerisEventFocusStore((state) => state.request);
  const moveCameraRef = React.useRef<(next: EphemerisCamera, animate: boolean, durationMs?: number) => void>(() => {});
  const eventFocusSeqRef = React.useRef(eventFocus?.seq ?? 0);
  React.useEffect(() => {
    if (!eventFocus || eventFocus.seq === eventFocusSeqRef.current) return;
    eventFocusSeqRef.current = eventFocus.seq;
    if (eventFocus.ownerId !== eventMarksOwner) return;
    const mark = eventInputsRef.current.marks.find((m) => m.id === eventFocus.eventId);
    const camera = cameraRef.current;
    if (!mark || !camera) return;
    const inView = mark.jd >= camera.startJd && mark.jd <= camera.startJd + camera.spanDays;
    if (!inView) {
      const ms = eventInputsRef.current.tune.focusSlideMs;
      moveCameraRef.current(cameraCenteredOn(mark.jd, camera.spanDays), ms > 0, ms);
    }
    setSelectedEvent(mark.id);
  }, [eventFocus, eventMarksOwner, setSelectedEvent]);

  // --- One frame: advance the tween, repaint chrome when its inputs moved,
  // declare the visible range to the store and paint the moving layer.
  React.useLayoutEffect(() => {
    frameRef.current = () => {
      const started = ephemerisNow();
      const size = sizeRef.current;
      const currentScene = sceneRef.current;
      const style = styleRef.current;
      const chromeCanvas = chromeCanvasRef.current;
      const plotCanvas = canvasRef.current;
      let camera = cameraRef.current;
      if (!camera) return;
      const tween = tweenRef.current;
      if (tween) {
        const at = cameraTweenAt(tween, started);
        camera = at.camera;
        cameraRef.current = camera;
        if (at.done) tweenRef.current = null;
        else requestFrame();
      }
      // Declare the range before anything can stop the paint, so blocks load
      // in parallel with meta, fonts and style on a cold open.
      const lastStart = lastStartRef.current;
      if (lastStart != null && camera.startJd !== lastStart) {
        panDirectionRef.current = camera.startJd > lastStart ? 1 : -1;
      }
      lastStartRef.current = camera.startJd;
      // The titlebar date follows the reading line frame by frame.
      publishGraphicEphemerisCentreDate(documentId, graphicEphemerisIsoDate(calendarOfJd(cameraCenterJd(camera))));
      const endJd = cameraEndJd(camera);
      // While a step eases, ask for where the camera will stop: in a held
      // burst that is the range the step lands on, and the frames in between are
      // passing through it anyway.
      const heading = pendingStepRef.current ?? tweenRef.current?.to ?? camera;
      const interest = { startJd: heading.startJd, endJd: cameraEndJd(heading), panDirection: panDirectionRef.current };
      storeRef.current.setInterest(viewId, interest);
      const wantedStore = wantedStoreRef.current;
      if (wantedStore !== storeRef.current) {
        // The wanted series loads alongside; the plate swaps to it once its
        // curves cover what is on screen.
        wantedStore.setInterest(viewId, interest);
        if (wantedStore.isResident(camera.startJd, endJd, false)) {
          storeRef.current.setInterest(viewId, null);
          storeRef.current = wantedStore;
        }
      }
      if (!size || !currentScene || !style || !chromeCanvas || !plotCanvas || !fontsReadyRef.current) return;
      const resizedChrome = fitCanvas(chromeCanvas, size);
      fitCanvas(plotCanvas, size);
      const chrome = surfaceOf(chromeCanvas, size);
      const plot = surfaceOf(plotCanvas, size);
      if (!chrome || !plot) return;
      if (measureRef.current?.font !== style.typography.fontUi || measureRef.current.spacing !== style.typography.uiSpacing) {
        measureRef.current = {
          font: style.typography.fontUi,
          spacing: style.typography.uiSpacing,
          measure: createTextMeasure(chrome.ctx, style.typography.fontUi, style.typography.uiSpacing),
        };
      }
      const measure = measureRef.current.measure;
      // The timeline takes the strip under the plate: the plate is laid out above it.
      const layout = timelineLayout(size);
      const { eventHeight, plateTop, timeLordsTop, timeLordLayer, timelineOnly } = layout;
      const plateSize = layoutPlateSize(size, layout);
      const plotVisibilityChanged = plotHiddenRef.current !== timelineOnly;
      if (plotVisibilityChanged) {
        // Timeline only hides the plate's own layers (chrome, curves, header
        // controls); the plot canvas paints the ruler, events row and band.
        plotHiddenRef.current = timelineOnly;
        const visibility = timelineOnly ? "hidden" : "";
        for (const layer of [chromeCanvas, underCanvasRef.current, curveCanvasRef.current, headerControlsRef.current]) if (layer) layer.style.visibility = visibility;
      }
      const plateMoved = plateTopRef.current !== plateTop || plotVisibilityChanged;
      if (plateMoved) {
        plateTopRef.current = plateTop;
        // The plate's own canvases move as a whole; the plot canvas stays put
        // and paints the plate shifted, with the band above it.
        const shift = plateTop ? `translateY(${plateTop}px)` : "";
        for (const layer of [chromeCanvas, underCanvasRef.current, curveCanvasRef.current]) if (layer) layer.style.transform = shift;
        if (headerControlsRef.current) headerControlsRef.current.style.transform = shift;
      }
      plot.ctx.clearRect(0, 0, size.w, size.h);
      if (plateTop) plot.ctx.translate(0, plateTop);
      const chromeInputs = ephemerisChromeInputs(plateSize, style, currentScene);
      const chromeDirty = resizedChrome || plateMoved || !sameEphemerisChromeInputs(chromeInputsRef.current, chromeInputs);
      if (chromeDirty || !geoRef.current) {
        geoRef.current = ephemerisPlateGeometry(plateSize, currentScene, style, measure);
        placeHeaderControls(headerControlsRef.current, geoRef.current, style);
      }
      const geo = geoRef.current;
      const data = storeRef.current.frameData(camera.startJd, endJd);
      radixLayerRef.current = radixLayerFor(currentScene, data);
      const fade = recedeFadeRef.current;
      const recede = fade ? { amount: ephemerisRecedeAmount(fade, started), key: fade.key } : undefined;
      if (fade && !ephemerisRecedeDone(fade, started)) requestFrame();
      const gpuCurves = timelineOnly ? undefined : paintEphemerisGpuCurves(curveLayerRef.current, underCanvasRef.current,
        { size, geo, camera, data, scene: currentScene, style, lookup: peekEphemerisBlock }, isEphemerisBlockResident);
      paintEphemerisPlate(chromeDirty ? chrome : null, plot, {
        geo,
        camera,
        data,
        scene: currentScene,
        style,
        measure,
        radix: radixLayerRef.current,
        // Lunations only while the plate shows discs: otherwise none derive.
        marks: provisionalMarks.compose(data, currentScene.showLunations && lunationVisibility(geo, style, geo.plotWidth / camera.spanDays)),
        recede,
        events: eventsLayer(eventHeight, true, layout.eventTune, layout.eventPlace),
        timeLords: timeLordLayer,
        timeLordsTop,
        timelineOnly,
        gpuCurves,
        crosshair: crosshairRef.current,
        crosshairTune: eventInputsRef.current.tune,
        nowFoot: timelineOnly && timeLordLayer && timeLordsTop == null ? nowFootOf(layout, geo, size.h, stripTuneRef.current) : undefined,
      });
      liveEventHeightRef.current = eventHeight;
      // The tuner's readout of today's direction leader (changes only).
      if (DESIGN_TUNERS_ENABLED) useEphemerisTimeLordStripLiveStore.getState().setPdLeaderToday(eventPainters.lane.leaderToday);
      // The sash on the band's plate-side edge (its top under the plate, its
      // foot above it), in pane coordinates; timeline only, where the plot was.
      const bandPaneTop = bandTopOf(layout, geo) + plateTop;
      placeBandSash(bandSashRef.current, timeLordLayer ? (timeLordsTop != null ? bandPaneTop + timeLordLayer.height : bandPaneTop) : null, layout.rowPercent);
      if (chromeDirty) chromeInputsRef.current = chromeInputs;
      if (!firstPaintRef.current && storeRef.current.isResident(camera.startJd, endJd, false)) {
        firstPaintRef.current = true;
        recordEphemerisFirstPaint(warmOpenRef.current ? "warm" : "cold", mountedAtRef.current);
      }
      recordEphemerisFrame(started);
      frameRecord.paintEnd("ephemeris", started);
    };
  }, [timelineLayout, eventsLayer, eventPainters, provisionalMarks, radixLayerFor, requestFrame, viewId, documentId]);

  React.useEffect(() => {
    mountedAtRef.current = ephemerisNow();
    const curveCanvas = curveCanvasRef.current;
    const curveLayer = curveCanvas ? EphemerisGlCurves.create(curveCanvas, requestFrame) : null;
    curveLayerRef.current = curveLayer;
    warmOpenRef.current = storeRef.current.stats().blocks > 0;
    const unsubscribe = ephemerisStores.subscribe(() => {
      const pending = pendingStepRef.current;
      if (pending && stepResidentRef.current(pending)) stepLandedRef.current();
      requestFrame();
      const store = storeRef.current;
      // React state changes only here, when data lands, never in a frame.
      if (!hasDataRef.current && store.stats().blocks > 0) {
        hasDataRef.current = true;
        setHasData(true);
      }
      const storeError = store.error ?? wantedStoreRef.current.error;
      setBlockError(storeError && !hasDataRef.current ? storeError : null);
      // Blocks came back under a data key the meta does not know: refresh it.
      const key = store.dataKey ? ephemerisBaseDataKey(store.dataKey) : null;
      if (key && ephemerisMetaCache && ephemerisMetaCache.meta.dataKey !== key) {
        ephemerisMetaCache = null;
        setMetaNonce((n) => n + 1);
      }
    });
    return () => {
      unsubscribe();
      if (pendingStepTimerRef.current != null) window.clearTimeout(pendingStepTimerRef.current);
      pendingStepTimerRef.current = null;
      pendingStepRef.current = null;
      storeRef.current.setInterest(viewId, null);
      wantedStoreRef.current.setInterest(viewId, null);
      frameSchedulerRef.current?.cancel();
      curveLayer?.dispose();
      if (curveLayerRef.current === curveLayer) curveLayerRef.current = null;
    };
  }, [requestFrame, viewId]);

  // Converse transits switch the series: a classified data change (its own
  // blocks under its own data key). The wanted store loads behind the plate,
  // which keeps the drawn one until the frame finds the swap covered.
  const seriesVariant = ephemerisSeriesVariant(converseTransits, birthJd);
  React.useLayoutEffect(() => {
    const wanted = ephemerisStores.store(seriesVariant);
    const previous = wantedStoreRef.current;
    if (previous === wanted) return;
    if (previous !== storeRef.current) previous.setInterest(viewId, null);
    wantedStoreRef.current = wanted;
    requestFrame();
  }, [requestFrame, seriesVariant, viewId]);

  React.useLayoutEffect(() => {
    sceneRef.current = scene;
    requestFrame();
  }, [requestFrame, scene]);
  React.useLayoutEffect(() => {
    hoverGlyphColorsRef.current = meta?.hoverGlyphColors;
  }, [meta?.hoverGlyphColors]);

  React.useEffect(() => {
    let cancelled = false;
    void awaitFonts(chartTextFont, chartSymbolFont).then(() => {
      if (!cancelled) setFontsReadyFor(chartFontKey);
    });
    return () => {
      cancelled = true;
    };
  }, [chartFontKey, chartSymbolFont, chartTextFont]);

  // --- Resolved style: read once per style input change, not per frame.
  React.useLayoutEffect(() => {
    const wrap = wrapRef.current;
    fontsReadyRef.current = fontsReady;
    if (!wrap || !fontsReady) return;
    const renderStyle = resolveEphemerisRenderStyle(wrap, {
      revision: styleRevision,
      palette: effectivePalette,
      fontUi: chartTextFont,
      fontSymbols: chartSymbolFont,
      profileOverrides: chartProfileOverrides,
    });
    styleRef.current = renderStyle;
    requestFrame();
    // typographyRevision: the Typography panel's values (style.typography.uiSpacing).
  }, [chartProfileOverrides, chartSymbolFont, chartTextFont, effectivePalette, fontsReady, requestFrame, styleRevision, typographyRevision]);

  React.useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const measureSize = () => {
      const rect = wrap.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      sizeRef.current = {
        w: rect.width,
        h: rect.height,
        dpr: positive(window.devicePixelRatio || 1, 1),
      };
      requestFrame();
    };
    measureSize();
    const ro = new ResizeObserver(measureSize);
    ro.observe(wrap);
    return () => ro.disconnect();
  }, [requestFrame]);

  // --- Meta: refetched when the options revision moves (payload_revision_key);
  // the store keeps drawing old blocks until the new data key covers the view.
  React.useEffect(() => {
    const cached = ephemerisMetaCache;
    if (cached && cached.revision === ephemerisDataKey) {
      ephemerisStores.setMetaDataKey(cached.meta.dataKey);
      return;
    }
    const controller = new AbortController();
    void fetchEphemerisMeta(controller.signal)
      .then((next) => {
        ephemerisMetaCache = { revision: ephemerisDataKey, meta: next };
        ephemerisStores.setMetaDataKey(next.dataKey);
        setMetaError(null);
        setMeta(next);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("[ephemeris-meta]", err);
        setMetaError(String((err as Error).message ?? err));
      });
    return () => controller.abort();
  }, [ephemerisDataKey, metaNonce]);

  // --- Radix lines: refetched when the options revision or the parent
  // radix's revision moves and (with backoff) after a failed fetch. The
  // rings are derived from the lines and the resident curves, so a new
  // zodiac or a rebuilt radix redraws them with the frame; the current lines
  // stay until the new ones land.
  const [radixPointsNonce, setRadixPointsNonce] = React.useState(0);
  const radixPointsAttemptsRef = React.useRef(0);
  const radixPointsRevision = `${ephemerisDataKey}|${radixRevision}|${radixPointsNonce}`;
  React.useEffect(() => {
    // The state was seeded from this cache; only a new revision refetches.
    const cached = ephemerisRadixPointCache.get(documentId);
    if (cached && cached.revision === radixPointsRevision) return;
    const controller = new AbortController();
    let retry: ReturnType<typeof setTimeout> | null = null;
    void fetchEphemerisNatal(documentId, controller.signal)
      .then((wire) => {
        const decoded = decodeEphemerisRadixPoints(wire);
        radixPointsAttemptsRef.current = 0;
        ephemerisRadixPointCache.set(documentId, { revision: radixPointsRevision, ...decoded });
        setRadixPoints(decoded.points);
        setRadixOrb(decoded.orb);
        setBirthJd(decoded.birthJd);
      })
      .catch((err) => {
        if (err instanceof DOMException && err.name === "AbortError") return;
        console.error("[ephemeris-radix-points]", err);
        const attempts = ++radixPointsAttemptsRef.current;
        retry = setTimeout(
          () => setRadixPointsNonce((n) => n + 1),
          Math.min(RADIX_POINTS_RETRY_MAX_MS, RADIX_POINTS_RETRY_MS * 2 ** (attempts - 1)),
        );
      });
    return () => {
      controller.abort();
      if (retry != null) clearTimeout(retry);
    };
  }, [documentId, radixPointsRevision]);
  // --- Persisted per-radix view state (graphephemframe.apply_state twin).
  const lastWriteRef = React.useRef<Promise<void>>(Promise.resolve());
  const persistViewState = React.useCallback(
    (next: Partial<EphemerisViewState> = {}, settings?: EphemerisViewSettings) => {
      const current = settings ?? useEphemerisViewStore.getState().views[documentId] ?? togglesRef.current;
      const camera = tweenRef.current?.to ?? cameraRef.current;
      const planets = effectiveEphemerisVisibility(
        splitEphemerisBodies(metaRef.current?.planets ?? []).planets, current.mode, current.visibleOverrides);
      const state: EphemerisViewState = {
        ...(camera ? { camera: { startJd: camera.startJd, spanDays: camera.spanDays } } : {}),
        ...ephemerisViewStateFields(current, planets),
        ...next,
      };
      ephemerisViewStateCache.set(documentId, state);
      const write = storeEphemerisViewState(documentId, state).catch((err) =>
        console.error("[ephemeris-state-store]", err),
      );
      lastWriteRef.current = write;
      return write;
    },
    [documentId],
  );
  // Every view-store change for this document writes the daemon state.
  React.useLayoutEffect(
    () => registerEphemerisViewPersister(documentId, (settings) => void persistViewState({}, settings)),
    [documentId, persistViewState],
  );

  const flushCameraPersist = React.useCallback(async () => {
    if (persistTimerRef.current == null) {
      await lastWriteRef.current;
      return;
    }
    window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    await persistViewState({});
  }, [persistViewState]);

  const scheduleCameraPersist = React.useCallback(() => {
    if (persistTimerRef.current != null) window.clearTimeout(persistTimerRef.current);
    // A held arrow burst writes once, after it ends.
    const arm = () => {
      persistTimerRef.current = window.setTimeout(() => {
        persistTimerRef.current = null;
        if (heldNavigationKeysRef.current.size > 0) {
          arm();
          return;
        }
        persistViewState({});
      }, CAMERA_PERSIST_MS);
    };
    arm();
  }, [persistViewState]);

  React.useEffect(() => {
    let cancelled = false;
    revealArmedRef.current = false;
    void fetchEphemerisViewState(documentId)
      .then((state) => {
        if (cancelled) return;
        ephemerisViewStateCache.set(documentId, state);
        const camera = seededCamera(state);
        if (!interactedRef.current) {
          if (!camerasEqual(cameraRef.current, camera)) cameraRef.current = camera;
          initialCameraRef.current = camera;
          syncBirthFocus(camera);
          const store = useEphemerisViewStore.getState();
          store.seed(documentId, ephemerisViewSettingsFromState(state, store.views[documentId] ?? togglesRef.current));
        }
        revealArmedRef.current = true;
        requestFrame();
      })
      .catch((err) => {
        console.error("[ephemeris-state]", err);
        if (!cancelled) revealArmedRef.current = true;
        if (cancelled || cameraRef.current) return;
        cameraRef.current = seededCamera(undefined);
        initialCameraRef.current = cameraRef.current;
        requestFrame();
      });
    return () => {
      cancelled = true;
    };
  }, [documentId, requestFrame, syncBirthFocus]);

  React.useEffect(
    () => () => {
      void flushCameraPersist();
      if (settleTimerRef.current != null) window.clearTimeout(settleTimerRef.current);
    },
    [flushCameraPersist],
  );

  React.useEffect(() => {
    onDisplayModeChange?.(mode);
  }, [mode, onDisplayModeChange]);

  // --- Hover: hit test straight from the store at the pointer.
  const hitAt = React.useCallback((clientX: number, clientY: number): EphemerisHit | null => {
    const canvas = canvasRef.current;
    const geo = geoRef.current;
    const style = styleRef.current;
    const camera = cameraRef.current;
    const currentScene = sceneRef.current;
    if (!canvas || !geo || !style || !camera || !currentScene || plotHiddenRef.current) return null;
    const rect = canvas.getBoundingClientRect();
    const data = storeRef.current.frameData(camera.startJd, cameraEndJd(camera));
    const radix = currentScene.showRadix || currentScene.showPlanetContacts ? radixLayerRef.current : null;
    return hitTestEphemeris(clientX - rect.left, clientY - rect.top - plateTopRef.current, camera, geo, data, currentScene, style, radix);
  }, []);

  /** Inspector-only: a curve-head label or the nearest curve (ephemeris-body-hit). */
  const bodyAt = React.useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const geo = geoRef.current;
    const style = styleRef.current;
    const camera = cameraRef.current;
    const currentScene = sceneRef.current;
    if (!canvas || !geo || !style || !camera || !currentScene || plotHiddenRef.current) return null;
    const rect = canvas.getBoundingClientRect();
    const data = storeRef.current.frameData(camera.startJd, cameraEndJd(camera));
    return hitTestEphemerisBody(clientX - rect.left, clientY - rect.top - plateTopRef.current, camera, geo, data, currentScene, style);
  }, []);

  /** The natal line under the pointer (radix on, longitude), plot or label column. */
  const radixLineAt = React.useCallback((clientX: number, clientY: number): string | null => {
    const canvas = canvasRef.current;
    const geo = geoRef.current;
    const style = styleRef.current;
    const currentScene = sceneRef.current;
    if (!canvas || !geo || !style || !currentScene?.showRadix || plotHiddenRef.current) return null;
    const rect = canvas.getBoundingClientRect();
    return hitTestEphemerisRadixLine(clientX - rect.left, clientY - rect.top - plateTopRef.current, geo, radixLayerRef.current, currentScene, style.interaction.stationSnapY);
  }, []);

  /** The event under the pointer, unless a plot point is there too: event
   * text paints on top, but stations, lunation discs (eclipses included),
   * natal crossings and contacts (a snapped hit) stay reachable through it.
   * Curves and natal lines run under most flags and do not. */
  const eventHitAt = React.useCallback((clientX: number, clientY: number): EphemerisEventPointerHit | null => {
    const flag = eventFlagHitAt(clientX, clientY);
    if (!flag) return null;
    if (hitAt(clientX, clientY)?.planet != null) return null;
    return flag;
  }, [eventFlagHitAt, hitAt]);
  const eventAt = React.useCallback(
    (clientX: number, clientY: number): string | null => eventHitAt(clientX, clientY)?.id ?? null,
    [eventHitAt],
  );
  /** The moments of the events under a timeline cluster bar, else null. */
  const clusterAt = React.useCallback((clientX: number, clientY: number): number[] | null => {
    const canvas = canvasRef.current;
    const size = sizeRef.current;
    if (!canvas || !size || !eventInputsRef.current.lane || liveEventHeightRef.current <= 0) return null;
    const rect = canvas.getBoundingClientRect();
    return eventPainters.lane.clusterAt(clientX - rect.left, clientY - rect.top - plateTopRef.current);
  }, [eventPainters]);

  /** The flag for a hit, its glyph colours resolved now (ephemeris-hover-colors). */
  const hoverOf = React.useCallback((hit: EphemerisHit): NonNullable<HoverState> => {
    const style = styleRef.current;
    const currentScene = sceneRef.current;
    const paint = ephemerisHoverGlyphPaint(hit.info, {
      lineColors: togglesRef.current.hoverLineColors,
      app: hoverGlyphColorsRef.current,
      inks: style && currentScene ? ephemerisInkTable(currentScene, style) : null,
    });
    return { x: hit.x, y: hit.y + plateTopRef.current, info: hit.info, paint };
  }, []);

  const showHover = React.useCallback((next: HoverState) => {
    if (hoverRef.current === null && next === null) return;
    hoverRef.current = next;
    setHover(next);
  }, []);
  /** The flag stays where the pointer met the mark until another mark (or none) is under it. */
  const showPdHover = React.useCallback((next: PdHoverState) => {
    if ((pdHoverRef.current?.contact ?? null) === (next?.contact ?? null)) return;
    pdHoverRef.current = next;
    setPdHover(next);
  }, []);

  /** The hovered curve: the snapped body, else the curve under the pointer. */
  const highlightAt = React.useCallback(
    (hit: EphemerisHit | null, clientX: number | null, clientY: number | null) => {
      const planet =
        hit?.planet ?? (clientX != null && clientY != null ? bodyAt(clientX, clientY)?.planet : undefined) ?? null;
      setHighlightPlanetId((current) => (current === planet ? current : planet));
      // A natal line comes forward only where no curve is under the pointer.
      const radixKey = planet == null && clientX != null && clientY != null ? radixLineAt(clientX, clientY) : null;
      setHoverRadixKey((current) => (current === radixKey ? current : radixKey));
    },
    [bodyAt, radixLineAt],
  );

  /** The Inspector region of a plate target: a snapped body (or the curve
   * under the pointer) at its moment, else the natal point of the natal line
   * under the pointer (ephemeris-inspector-region). */
  const inspectorRegionAt = React.useCallback((hit: EphemerisHit | null, clientX?: number, clientY?: number) => {
    const mode = sceneRef.current?.mode ?? "longitude";
    const body = ephemerisInspectorRegion(
      hit?.planet != null || clientX == null || clientY == null ? hit : bodyAt(clientX, clientY),
      documentId,
      mode,
    );
    if (body || clientX == null || clientY == null) return body;
    const radixKey = radixLineAt(clientX, clientY);
    const point = radixKey != null ? radixLayerRef.current.points.find((p) => p.key === radixKey) : null;
    return ephemerisRadixInspectorRegion(point, radixDocumentId);
  }, [bodyAt, documentId, radixDocumentId, radixLineAt]);

  /** The open Inspector follows a plate target the way it follows wheel hover
   * (a pinned click target stays in front, inspector-panel). Writes only when
   * the target changes, and clears only a region this view set, so the plate's
   * own flag and other panes' hover stay untouched. */
  const followInspector = React.useCallback((hit: EphemerisHit | null, clientX?: number, clientY?: number) => {
    const workspace = useWorkspaceStore.getState();
    const region = useFrameLayoutStore.getState().inspectorOpen ? inspectorRegionAt(hit, clientX, clientY) : null;
    const current = workspace.hoveredRegion;
    const currentKey = hoverRegionKey(current);
    const key = hoverRegionKey(region);
    if (currentKey === key) return;
    const own = current?.viewDocumentId === documentId || (currentKey != null && currentKey === ownHoverKeyRef.current);
    if (region || own) {
      ownHoverKeyRef.current = key;
      workspace.setHoveredRegion(region);
    }
  }, [documentId, inspectorRegionAt]);
  React.useEffect(() => () => {
    const workspace = useWorkspaceStore.getState();
    const currentKey = hoverRegionKey(workspace.hoveredRegion);
    if (workspace.hoveredRegion?.viewDocumentId === documentId || (currentKey != null && currentKey === ownHoverKeyRef.current)) {
      workspace.setHoveredRegion(null);
    }
    ownHoverKeyRef.current = null;
  }, [documentId]);

  /** A click pins its target's region into the Inspector exactly as a wheel
   * click does (setInspectorActiveRegion, while the Inspector is open or on a
   * phone); releasing the plate pin releases it. */
  const pinInspector = React.useCallback((region: ReturnType<typeof inspectorRegionAt>, release: boolean) => {
    if (!useFrameLayoutStore.getState().inspectorOpen && !mobileLayoutMatches()) return;
    const workspace = useWorkspaceStore.getState();
    ownPinKeyRef.current = release ? null : hoverRegionKey(region);
    workspace.setInspectorActiveRegion(release ? null : region);
  }, []);
  // In sync both ways: a plate pin released elsewhere (Escape, radix layer
  // off) releases its Inspector pin, and an Inspector pin replaced or cleared
  // elsewhere (another target clicked, the Inspector closed) releases the plate.
  React.useEffect(() => {
    if (pinnedPlanetId != null || pinnedRadixKey != null || ownPinKeyRef.current == null) return;
    const workspace = useWorkspaceStore.getState();
    if (hoverRegionKey(workspace.inspectorActiveRegion) === ownPinKeyRef.current) workspace.setInspectorActiveRegion(null);
    ownPinKeyRef.current = null;
  }, [pinnedPlanetId, pinnedRadixKey]);
  React.useEffect(() => useWorkspaceStore.subscribe((state, previous) => {
    if (state.inspectorActiveRegion === previous.inspectorActiveRegion || ownPinKeyRef.current == null) return;
    if (hoverRegionKey(state.inspectorActiveRegion) === ownPinKeyRef.current) return;
    ownPinKeyRef.current = null;
    setPinnedPlanetId(null);
    setPinnedRadixKey(null);
  }), []);
  React.useEffect(() => () => {
    const workspace = useWorkspaceStore.getState();
    if (ownPinKeyRef.current != null && hoverRegionKey(workspace.inspectorActiveRegion) === ownPinKeyRef.current) {
      workspace.setInspectorActiveRegion(null);
    }
    ownPinKeyRef.current = null;
  }, [documentId]);

  /** The live frame's band at a client point: the layout, geometry and the
   * point in plate coordinates (every band hit test reads this one layout). */
  const bandAtClient = React.useCallback((clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    const size = sizeRef.current;
    const geo = geoRef.current;
    if (!canvas || !size || !geo) return null;
    const rect = canvas.getBoundingClientRect();
    const layout = timelineLayout(size);
    return { layout, geo, top: bandTopOf(layout, geo), x: clientX - rect.left, y: clientY - rect.top - layout.plateTop };
  }, [timelineLayout]);

  /** The Time Lord lane under a client point, from the live frame's own layout. */
  const timeLordLaneAtClient = React.useCallback((clientX: number, clientY: number): EphemerisTimeLordTechnique | null => {
    const at = bandAtClient(clientX, clientY);
    return at ? timeLordLaneAt(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y) : null;
  }, [bandAtClient]);

  /** The lane whose from-point label (the lane's far side) is under a client point. */
  const timeLordFromLabelAtClient = React.useCallback((clientX: number, clientY: number): EphemerisTimeLordTechnique | null => {
    const at = bandAtClient(clientX, clientY);
    return at ? timeLordFromLabelAt(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y) : null;
  }, [bandAtClient]);

  /** A disclosure chevron or a sliver under a client point: a click flips that lane between small and big. */
  const bandDisclosureAtClient = React.useCallback((clientX: number, clientY: number) => {
    const at = bandAtClient(clientX, clientY);
    if (!at) return null;
    const marker = timeLordMarkerAt(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y);
    if (marker) return { technique: marker, part: "marker" as const };
    const sliver = timeLordSliverAt(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y);
    return sliver ? { technique: sliver, part: "sliver" as const } : null;
  }, [bandAtClient]);

  /** The lane whose chevron shows with the pointer at a client point. */
  const chevronLaneAtClient = React.useCallback((clientX: number, clientY: number) => {
    const at = bandAtClient(clientX, clientY);
    return at ? timeLordChevronLaneAt(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y) : null;
  }, [bandAtClient]);

  /** The technique a double-click at a client point folds or unfolds (its
   * lanes or label, at every row size). */
  const bandFoldAtClient = React.useCallback((clientX: number, clientY: number) => {
    const at = bandAtClient(clientX, clientY);
    return at ? timeLordFoldAt(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y) : null;
  }, [bandAtClient]);

  /** The one lane toggle every route uses (chevron, sliver, double-click,
   * the lane menu): this lane between small and big (at the row size the
   * layout derives), or `solo`; display state only. It writes the lane
   * patch alone: the strip keeps its height and the next layout refills it. */
  const toggleTimeLordLane = React.useCallback((technique: EphemerisTimeLordTechnique, next: "toggle" | "solo") => {
    const inputs = timeLordInputsRef.current;
    const size = sizeRef.current;
    updateView(documentId, ephemerisTimeLordLanePatch({
      open: inputs.open, collapsed: inputs.collapsed, rowPercent: size ? timelineLayout(size).rowPercent : liveRowPercentRef.current,
      shown: inputs.lanes.map((lane) => lane.technique),
    }, technique, next));
  }, [documentId, timelineLayout, updateView]);

  /** The primary direction mark under a client point: its glyph pair in the
   * events row (the dev panel's "Directions in events row") or on its band,
   * from the live frame's own layout; null elsewhere. */
  const pdMarkAtClient = React.useCallback((clientX: number, clientY: number): EphemerisTimeLordContact | null => {
    const style = styleRef.current;
    const camera = cameraRef.current;
    const at = bandAtClient(clientX, clientY);
    if (!at || !style || !camera || !at.layout.timeLordLayer) return null;
    if (at.layout.eventHeight > 0) {
      const hit = eventPainters.lane.pdHitAt(at.x, at.y);
      if (hit) return hit.contact;
    }
    return timeLordContactAt(at.geo, at.layout.timeLordLayer, at.top, camera, style, at.x, at.y);
  }, [bandAtClient, eventPainters]);

  /** A vertical wheel anywhere over the band scrolls it while it overflows; true when it did (the time axis is
   * left alone). */
  const scrollBandAt = React.useCallback((clientX: number, clientY: number, delta: number): boolean => {
    const at = bandAtClient(clientX, clientY);
    if (!at || !timeLordWheelScrolls(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y)) return false;
    const band = timeLordBandLayout(at.layout.timeLordLayer, at.top);
    const next = Math.min(Math.max(0, bandScrollRef.current + delta), band?.maxScroll ?? 0);
    if (next !== bandScrollRef.current) {
      bandScrollRef.current = next;
      requestFrameRef.current();
    }
    return true;
  }, [bandAtClient]);

  /** Opens one lane's menu at a client point, as a right-click on that lane
   * does (the hook for a lane's own label button). */
  const openTimeLordLaneMenu = React.useCallback((technique: EphemerisTimeLordTechnique, clientX: number, clientY: number) => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    forcedMenuLaneRef.current = technique;
    wrap.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX, clientY, button: 2 }));
    forcedMenuLaneRef.current = null;
  }, []);

  /** Hover at the pointer: an event flag or timeline item is drawn over the
   * curves and wins; elsewhere the curve, natal line, hover flag and
   * Inspector follow as always. */
  const hoverAt = React.useCallback((clientX: number, clientY: number) => {
    // The hovered lane shows its chevron (paint only: the next frame).
    setChevronHover(chevronLaneAtClient(clientX, clientY));
    const eventHit = eventHitAt(clientX, clientY);
    const eventId = eventHit?.id ?? null;
    setHoverEvent(eventHit);
    // A primary direction mark shows its PD list row in its own flag.
    const pdMark = eventHit ? null : pdMarkAtClient(clientX, clientY);
    const rect = canvasRef.current?.getBoundingClientRect();
    showPdHover(pdMark && rect ? { x: clientX - rect.left, y: clientY - rect.top, contact: pdMark } : null);
    if (pdMark) {
      highlightAt(null, null, null);
      showHover(null);
      followInspector(null);
      return;
    }
    // A cluster bar is a click target (it zooms in): the pointing hand.
    if (!eventHit && canvasRef.current && (clusterAt(clientX, clientY) || timeLordFromLabelAtClient(clientX, clientY) || bandDisclosureAtClient(clientX, clientY))) {
      canvasRef.current.style.cursor = "pointer";
    }
    const hit = eventId ? null : hitAt(clientX, clientY);
    highlightAt(hit, eventId ? null : clientX, eventId ? null : clientY);
    showHover(hit ? hoverOf(hit) : null);
    if (eventId) followInspector(null);
    else followInspector(hit, clientX, clientY);
  }, [bandDisclosureAtClient, chevronLaneAtClient, clusterAt, eventHitAt, followInspector, highlightAt, hitAt, hoverOf, pdMarkAtClient, setChevronHover, setHoverEvent, showHover, showPdHover, timeLordFromLabelAtClient]);

  /** A camera move hides the hover flag; it returns at the pointer once the
   * motion settles, and the camera is written back (debounced). */
  const cameraMoved = React.useCallback(() => {
    showHover(null);
    showPdHover(null);
    highlightAt(null, null, null);
    setHoverEvent(null);
    scheduleCameraPersist();
    if (settleTimerRef.current != null) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      const pointer = pointerRef.current;
      if (pointer && !dragRef.current) hoverAt(pointer.x, pointer.y);
    }, EPHEMERIS_TWEEN_MS + MOTION_SETTLE_MS);
  }, [hoverAt, highlightAt, scheduleCameraPersist, setHoverEvent, showHover, showPdHover]);

  const moveCamera = React.useCallback(
    (next: EphemerisCamera, animate: boolean, durationMs: number = EPHEMERIS_TWEEN_MS) => {
      const current = cameraRef.current;
      if (!current) return;
      const target = clampCamera(next);
      interactedRef.current = true;
      // Any explicit move supersedes a step still waiting for its months.
      pendingStepRef.current = null;
      if (pendingStepTimerRef.current != null) window.clearTimeout(pendingStepTimerRef.current);
      pendingStepTimerRef.current = null;
      if (animate) {
        tweenRef.current = { from: current, to: target, startedAt: ephemerisNow(), durationMs };
      } else {
        tweenRef.current = null;
        cameraRef.current = target;
      }
      syncBirthFocus(target);
      cameraMoved();
      requestFrame();
    },
    [cameraMoved, requestFrame, syncBirthFocus],
  );

  /** Where the camera is heading (the tween target), for chained steps. */
  const targetCamera = React.useCallback(() => tweenRef.current?.to ?? cameraRef.current, []);

  const plotWidth = React.useCallback(() => geoRef.current?.plotWidth ?? 1, []);
  React.useLayoutEffect(() => { moveCameraRef.current = moveCamera; }, [moveCamera]);
  /** Plot x (0 = plot origin) under a client x; the plot centre without one. */
  const plotXAt = React.useCallback((clientX: number | null): number => {
    const geo = geoRef.current;
    const canvas = canvasRef.current;
    if (!geo || !canvas || clientX == null) return (geo?.plotWidth ?? 1) / 2;
    return clientX - canvas.getBoundingClientRect().left - geo.xOrig;
  }, []);

  // --- Stepping (graphephemframe.step_year/step_month): each step is a short clockwork tick.
  // A step lands only on resident months, so the plate never steps into a
  // blank: key repeat can outrun the daemon (≈30 years/s against ≈6 cold
  // years/s), so a step whose months are still loading waits for them, and
  // repeats that arrive meanwhile are dropped. A held burst therefore runs at
  // the speed data arrives. A step that cannot load in time lands anyway.
  const applyPendingStep = React.useCallback(() => {
    const pending = pendingStepRef.current;
    if (!pending) return;
    if (pendingStepTimerRef.current != null) window.clearTimeout(pendingStepTimerRef.current);
    pendingStepTimerRef.current = null;
    pendingStepRef.current = null;
    moveCamera(pending, true, EPHEMERIS_TICK_MS);
  }, [moveCamera]);
  React.useLayoutEffect(() => {
    stepLandedRef.current = applyPendingStep;
  }, [applyPendingStep]);

  const stepBy = React.useCallback(
    (key: GraphicEphemerisStepKey, byDay = false) => {
      if (pendingStepRef.current) return;
      const base = targetCamera();
      if (!base) return;
      // Shift+left/right steps one day. Otherwise, with the reading line the
      // centre (the current moment) steps by calendar months under the fixed
      // line; without it both edges do.
      const next = byDay && (key === "left" || key === "right")
        ? stepCameraDays(base, key)
        : clampCamera(togglesRef.current.showNowLine ? stepCameraCenter(base, key) : stepCamera(base, key));
      if (stepResident(next)) {
        moveCamera(next, true, EPHEMERIS_TICK_MS);
        return;
      }
      pendingStepRef.current = next;
      panDirectionRef.current = next.startJd > base.startJd ? 1 : -1;
      pendingStepTimerRef.current = window.setTimeout(applyPendingStep, PENDING_STEP_MAX_WAIT_MS);
      requestFrame();
    },
    [applyPendingStep, moveCamera, requestFrame, stepResident, targetCamera],
  );

  const resetToInitialCamera = React.useCallback(() => {
    const opening = initialCameraRef.current;
    if (!opening) return;
    // Space: the opening moment at the standard zoom, whatever span the
    // plate reopened at (a zoom kept from before the last close).
    const initial = defaultCameraAround(cameraCenterJd(opening));
    // Space is a barrier for an in-progress arrow burst.
    heldNavigationKeysRef.current.clear();
    moveCamera(initial, true, EPHEMERIS_TICK_MS);
    if (persistTimerRef.current != null) window.clearTimeout(persistTimerRef.current);
    persistTimerRef.current = null;
    persistViewState({ camera: { startJd: initial.startJd, spanDays: initial.spanDays } });
  }, [moveCamera, persistViewState]);

  /** Birth / Current: the camera centre travels to the radix moment or the
   * wall clock like a step, keeping the span; the opening camera (the
   * inherited cursor) stays the Space target. */
  const viewportToggleTarget = focusedOnBirth ? "current" : "birth";
  const jumpToViewportTarget = React.useCallback(() => {
    const base = targetCamera();
    const jd = viewportToggleTarget === "birth" ? birthJdRef.current : wallClockJd();
    if (!base || jd == null) return;
    heldNavigationKeysRef.current.clear();
    moveCamera(cameraCenteredOn(jd, base.spanDays), true, EPHEMERIS_TICK_MS);
  }, [moveCamera, targetCamera, viewportToggleTarget]);

  const zoomBy = React.useCallback(
    (direction: "in" | "out" | "reset", anchorX: number) => {
      const base = targetCamera();
      if (!base) return;
      const width = plotWidth();
      const line = togglesRef.current.showNowLine;
      const anchor = line ? width / 2 : anchorX;
      const next =
        direction === "reset"
          ? line
            ? resetZoomCameraCenter(base)
            : resetZoomCamera(base, width, anchor)
          : zoomCameraAround(base, width, anchor, direction === "in" ? 1 / KEY_ZOOM_FACTOR : KEY_ZOOM_FACTOR);
      if (!camerasEqual(next, base)) moveCamera(next, true);
    },
    [moveCamera, plotWidth, targetCamera],
  );

  const pressNavigationKey = React.useCallback(
    (key: GraphicEphemerisNavigationKey, modifiers?: GraphicEphemerisNavigationModifiers) => {
      if (!cameraRef.current) return;
      if (key === "space") {
        resetToInitialCamera();
        return;
      }
      heldNavigationKeysRef.current.add(key);
      stepBy(key, modifiers?.shift === true);
    },
    [resetToInitialCamera, stepBy],
  );

  const releaseNavigationKey = React.useCallback((key: GraphicEphemerisStepKey | null) => {
    if (key == null) heldNavigationKeysRef.current.clear();
    else heldNavigationKeysRef.current.delete(key);
  }, []);

  const navigationPressRef = React.useRef(pressNavigationKey);
  const navigationReleaseRef = React.useRef(releaseNavigationKey);
  React.useLayoutEffect(() => {
    navigationPressRef.current = pressNavigationKey;
    navigationReleaseRef.current = releaseNavigationKey;
  }, [pressNavigationKey, releaseNavigationKey]);

  React.useEffect(() => () => publishGraphicEphemerisCentreDate(documentId, null), [documentId]);
  // Spotlight "current": the daemon centred the stored camera on the typed
  // moment; travel there like a step, keeping the opening camera for Space.
  React.useLayoutEffect(() => {
    return registerGraphicEphemerisCamera(
      documentId,
      (camera) => {
        const next = normalizeEphemerisCamera(camera);
        if (next) moveCamera(next, true, EPHEMERIS_TICK_MS);
      },
      flushCameraPersist,
    );
  }, [documentId, flushCameraPersist, moveCamera]);

  React.useLayoutEffect(() => {
    return registerGraphicEphemerisNavigator(
      documentId,
      (key, modifiers) => navigationPressRef.current(key, modifiers),
      (key) => navigationReleaseRef.current(key),
    );
  }, [documentId]);

  React.useEffect(() => {
    const onKeyUp = (event: KeyboardEvent) => {
      const key = stepKeyOf(event.key);
      if (key) navigationReleaseRef.current(key);
    };
    const closeBurst = () => navigationReleaseRef.current(null);
    const onVisibilityChange = () => {
      if (document.visibilityState !== "visible") closeBurst();
    };
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", closeBurst);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", closeBurst);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      closeBurst();
    };
  }, [documentId]);

  // --- Map-style zoom, as on the astrolabe: vertical scroll, ctrl/⌘-scroll
  // and pinch zoom around the pointer; horizontal scroll pans. Continuous,
  // painted per frame.
  React.useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const zoomAnchorX = (clientX: number) => plotXAt(clientX);
    let gestureScale = 1;
    let gestureActive = false;
    const recordInput = (kind: "pan" | "zoom", camera: EphemerisCamera, timeStamp: number) => {
      if (frameRecord.enabled()) {
        frameRecord.begin("ephemeris", ephemerisFrameConfig(kind, sceneRef.current?.mode ?? "longitude", camera.spanDays));
      }
      frameRecord.input(timeStamp);
    };
    const onWheel = (e: WheelEvent) => {
      // A dev panel over the plate scrolls itself.
      if (e.target instanceof Element && e.target.closest("[data-design-tuner]")) return;
      // The plate owns every wheel event over it, as a map does: a swipe's
      // first events are often vertical-dominant, and a gesture whose first
      // event goes unprevented turns non-cancelable in WebKit and Chromium,
      // so the whole window content rubber-banded under a side swipe.
      e.preventDefault();
      const camera = cameraRef.current;
      if (!camera) return;
      const unit = e.deltaMode === 1 ? WHEEL_LINE_PX : e.deltaMode === 2 ? wrap.clientHeight : 1;
      // Anywhere over the Time Lord band (margins and lanes), while the band
      // overflows, a vertical wheel scrolls it; otherwise it zooms as
      // always (pinch and Ctrl/Cmd always zoom).
      if (!e.ctrlKey && !e.metaKey && !gestureActive && Math.abs(e.deltaY) >= Math.abs(e.deltaX)
        && scrollBandAt(e.clientX, e.clientY, e.deltaY * unit)) {
        showPdHover(null);
        return;
      }
      if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) >= Math.abs(e.deltaX)) {
        if (gestureActive) return;
        const delta = Math.max(-WHEEL_ZOOM_MAX_PX, Math.min(WHEEL_ZOOM_MAX_PX, (e.deltaY === 0 ? e.deltaX : e.deltaY) * unit));
        recordInput("zoom", camera, e.timeStamp);
        moveCamera(zoomCameraAround(camera, plotWidth(), zoomAnchorX(e.clientX), Math.exp(delta * WHEEL_ZOOM_PER_PX)), false);
        return;
      }
      recordInput("pan", camera, e.timeStamp);
      moveCamera(panCamera(camera, plotWidth(), -e.deltaX * unit), false);
    };
    type GestureEventLike = Event & { scale: number; clientX: number };
    const onGestureStart = (e: Event) => {
      e.preventDefault();
      gestureActive = true;
      gestureScale = 1;
    };
    const onGestureChange = (e: Event) => {
      e.preventDefault();
      const gesture = e as GestureEventLike;
      const camera = cameraRef.current;
      if (!camera || !Number.isFinite(gesture.scale) || gesture.scale <= 0) return;
      const factor = gestureScale / gesture.scale;
      gestureScale = gesture.scale;
      recordInput("zoom", camera, e.timeStamp);
      moveCamera(zoomCameraAround(camera, plotWidth(), zoomAnchorX(gesture.clientX), factor), false);
    };
    const onGestureEnd = (e: Event) => {
      e.preventDefault();
      frameRecord.end();
      gestureActive = false;
    };
    wrap.addEventListener("wheel", onWheel, { passive: false });
    wrap.addEventListener("gesturestart", onGestureStart);
    wrap.addEventListener("gesturechange", onGestureChange);
    wrap.addEventListener("gestureend", onGestureEnd);
    return () => {
      wrap.removeEventListener("wheel", onWheel);
      wrap.removeEventListener("gesturestart", onGestureStart);
      wrap.removeEventListener("gesturechange", onGestureChange);
      wrap.removeEventListener("gestureend", onGestureEnd);
    };
  }, [moveCamera, plotWidth, plotXAt, scrollBandAt, showPdHover]);

  const onPlotKeyDown = React.useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.altKey || e.ctrlKey) return;
      if (e.key === "Escape" && eventSelectedRef.current != null) {
        e.preventDefault();
        e.stopPropagation();
        setSelectedEvent(null);
        return;
      }
      if (e.key === "Escape" && (pinnedPlanetRef.current != null || pinnedRadixRef.current != null)) {
        e.preventDefault();
        e.stopPropagation();
        setPinnedPlanetId(null);
        setPinnedRadixKey(null);
        return;
      }
      const direction = zoomKey(e.key);
      if (!direction) return;
      e.preventDefault();
      e.stopPropagation();
      const pointer = pointerRef.current;
      zoomBy(direction, plotXAt(pointer?.x ?? null));
    },
    [plotXAt, setSelectedEvent, zoomBy],
  );

  // --- Drag pan + hover.
  // The focus moves on mousedown, which pointerdown's preventDefault does not stop.
  const onCanvasMouseDown = React.useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    if (e.button === 0 && eventHitAt(e.clientX, e.clientY) != null) e.preventDefault();
  }, [eventHitAt]);
  // --- The Time Lord strip's sash (the app's horizontal sash, as on the
  // bottom pane): a drag sets the strip's height and the lanes fill it (the layout derives the row size; open
  // techniques stay at full size), up to the plot at its minimum (the
  // timeline-only header plus the plot's sliver). Dragged
  // past that point, the plot hides (timeline only, share 1) and the lanes
  // keep their row size; back under it by the hysteresis, the plot returns
  // (share 0). It repaints per frame from the
  // inputs ref and writes the strip height and that state once at release; a
  // double-click resets both.
  const onBandSashPointerDown = React.useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const size = sizeRef.current;
    if (e.button !== 0 || !size) return;
    const start = timelineLayout(size);
    const startLayer = start.timeLordLayer;
    if (!startLayer || start.content <= 0) return;
    e.preventDefault();
    e.stopPropagation();
    const handle = e.currentTarget;
    const pointerId = e.pointerId;
    const inputs = timeLordInputsRef.current;
    // At the grab: the strip's height. Every move adds the pointer's movement since the grab: the
    // edge follows from where it is (no first-frame step). It stops at the
    // lanes' height at the smallest row size (plot shown, no titles), or at
    // the grab's height when the strip is already shorter: a drag never makes
    // the strip scroll. While timeline only lasts the plot-shown height stays.
    // Timeline only the drag starts from the collapse-point strip (the stored
    // one the row size reads), so the plot returns as soon as the pointer is
    // past the hysteresis: no dead zone.
    const startHeight = start.plotStrip;
    const floor = Math.min(startHeight, timeLordBandContentHeight(startLayer.lanes,
      { rowScale: EPHEMERIS_TIME_LORD_HEIGHT_MIN / 100, open: inputs.open, collapsed: inputs.collapsed, scroll: 0 }, startLayer));
    bandResizeRef.current = {
      pointerId, startY: e.clientY, startHeight, height: start.plotStrip, floor, strip: start.plotStrip / size.h,
      share: inputs.bandShare >= 1 ? 1 : 0, moved: false,
    };
    setChevronHover(null);
    setBandSashDragging(true);
    const onMove = (event: PointerEvent) => {
      const resize = bandResizeRef.current;
      const pane = sizeRef.current;
      if (!resize || event.pointerId !== pointerId || !pane) return;
      event.preventDefault();
      // Under the plate the strip grows as the pointer moves up; above it, down.
      const dy = event.clientY - resize.startY;
      const current = timeLordInputsRef.current;
      const move = current.above ? dy : -dy;
      const wanted = resize.startHeight + move;
      // The collapse point is the plot at its minimum, in either state.
      const next = timeLordSashStrip({
        paneHeight: pane.h, plotMinimum: timelineLayout(pane).plotMinimum, wanted,
        height: resize.height, floor: resize.floor, share: resize.share, hysteresis: stripTuneRef.current.hysteresisPx,
      });
      resize.moved = true;
      if (next.share === resize.share && next.height === resize.height) return;
      resize.share = next.share;
      resize.height = next.height;
      resize.strip = next.height / pane.h;
      timeLordInputsRef.current = { ...current, bandShare: next.share, strip: resize.strip };
      requestFrame();
    };
    const onEnd = (event: PointerEvent) => {
      const resize = bandResizeRef.current;
      if (!resize || event.pointerId !== pointerId) return;
      bandResizeRef.current = null;
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      try {
        handle.releasePointerCapture(pointerId);
      } catch {
        /* already released */
      }
      setBandSashDragging(false);
      if (!resize.moved) return;
      // The one rounding, to the stored precision (far under a pixel): the
      // frame after release (and after the store's echo) paints this value.
      const strip = storedEphemerisTimeLordStripHeight(resize.strip);
      timeLordInputsRef.current = { ...timeLordInputsRef.current, bandShare: resize.share, strip };
      requestFrame();
      updateView(documentId, { timeLordStripHeight: strip, timeLordBandShare: resize.share });
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onEnd);
    window.addEventListener("pointercancel", onEnd);
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      /* synthetic events may lack a real pointer to capture */
    }
  }, [documentId, requestFrame, setChevronHover, timelineLayout, updateView]);
  /** Double-click: the default strip height (its lanes at 100 %, capped as
   * by default) and the plot shown. */
  const onBandSashDoubleClick = React.useCallback(() => {
    const size = sizeRef.current;
    const layout = size ? timelineLayout(size) : null;
    const layer = layout?.timeLordLayer;
    const inputs = timeLordInputsRef.current;
    const height = size && layout && layer ? timeLordBandHeight({ paneHeight: size.h, plotMinimum: layout.plotMinimum,
      content: timeLordBandContentHeight(layer.lanes, { rowScale: DEFAULT_EPHEMERIS_TIME_LORD_HEIGHT / 100, open: inputs.open, collapsed: inputs.collapsed, scroll: 0 }, layer) }) : 0;
    // Without laid-out lanes: none stored, and the start (the migration) at 100 %.
    updateView(documentId, size && height
      ? { timeLordStripHeight: storedEphemerisTimeLordStripHeight(height / size.h), timeLordBandShare: 0 }
      : { timeLordStripHeight: 0, timeLordHeight: DEFAULT_EPHEMERIS_TIME_LORD_HEIGHT, timeLordBandShare: 0 });
  }, [documentId, timelineLayout, updateView]);

  /** The scroll thumb under a client point: dragging it scrolls the band. */
  const thumbAtClient = React.useCallback((clientX: number, clientY: number) => {
    const at = bandAtClient(clientX, clientY);
    if (!at || !timeLordThumbAt(at.geo, at.layout.timeLordLayer, at.top, at.x, at.y)) return null;
    return timeLordBandThumb(at.geo, at.layout.timeLordLayer, at.top);
  }, [bandAtClient]);

  const onPointerDown = React.useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    // A press on an event flag or timeline item belongs to that event in the
    // Events pane: it leaves the focus (an open note editor keeps its caret)
    // and the pane's selection alone (the hover marks the canvas with
    // data-aries-chart-event-press for the pane's outside-press rule), so
    // clicking the selected event again, or double-clicking it into its note,
    // never folds and reopens anything.
    if (!(e.button === 0 && eventHitAt(e.clientX, e.clientY) != null)) wrapRef.current?.focus();
    const camera = cameraRef.current;
    if (e.button !== 0 || !camera) return;
    // The band's scroll thumb: the drag scrolls the band, never the time axis.
    const thumb = thumbAtClient(e.clientX, e.clientY);
    if (thumb) {
      setChevronHover(null);
      thumbDragRef.current = { pointerId: e.pointerId, startY: e.clientY, startScroll: thumb.scroll, perPx: thumb.travel > 0 ? thumb.maxScroll / thumb.travel : 0 };
      e.currentTarget.setPointerCapture(e.pointerId);
      return;
    }
    dragRef.current = { pointerId: e.pointerId, startX: e.clientX, camera: tweenRef.current?.to ?? camera, moved: false };
    // A press that begins on a chevron keeps it showing until release.
    const pressed = bandDisclosureAtClient(e.clientX, e.clientY);
    chevronPressRef.current = pressed?.part === "marker" ? pressed.technique : null;
    if (chevronPressRef.current) requestFrame();
    if (frameRecord.enabled()) {
      frameRecord.begin("ephemeris", ephemerisFrameConfig("pan", sceneRef.current?.mode ?? "longitude", camera.spanDays));
    }
    e.currentTarget.setPointerCapture(e.pointerId);
  }, [bandDisclosureAtClient, eventHitAt, requestFrame, setChevronHover, thumbAtClient]);

  const onPointerMove = React.useCallback(
    (e: React.PointerEvent<HTMLCanvasElement>) => {
      pointerRef.current = { x: e.clientX, y: e.clientY };
      const thumbDrag = thumbDragRef.current;
      if (thumbDrag && thumbDrag.pointerId === e.pointerId) {
        // The next layout clamps it to the band's overflow.
        bandScrollRef.current = Math.max(0, thumbDrag.startScroll + (e.clientY - thumbDrag.startY) * thumbDrag.perPx);
        requestFrame();
        return;
      }
      const drag = dragRef.current;
      if (drag && drag.pointerId === e.pointerId) {
        const dx = e.clientX - drag.startX;
        if (!drag.moved && Math.abs(dx) < DRAG_THRESHOLD_PX) return;
        if (!drag.moved) {
          // A pan starts: no chevron shows while the time axis moves.
          chevronPressRef.current = null;
          setChevronHover(null);
        }
        drag.moved = true;
        frameRecord.input(e.timeStamp);
        moveCamera(panCamera(drag.camera, plotWidth(), dx), false);
        return;
      }
      if (tweenRef.current) return;
      hoverAt(e.clientX, e.clientY);
    },
    [hoverAt, moveCamera, plotWidth, requestFrame, setChevronHover],
  );

  const endDrag = React.useCallback((e: React.PointerEvent<HTMLCanvasElement>) => {
    const thumbDrag = thumbDragRef.current;
    if (thumbDrag && thumbDrag.pointerId === e.pointerId) {
      thumbDragRef.current = null;
      if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
      return;
    }
    const drag = dragRef.current;
    if (!drag || drag.pointerId !== e.pointerId) return;
    dragRef.current = null;
    if (chevronPressRef.current) {
      chevronPressRef.current = null;
      requestFrame();
    }
    frameRecord.end();
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    // A drag moved time under the line: the document's current moment is the
    // camera centre, so write the camera now rather than after the debounce.
    if (drag.moved && togglesRef.current.showNowLine) void flushCameraPersist();
    // A click (no drag) pins the curve under the pointer, off every curve the
    // natal line, with its Inspector info at the clicked moment; clicking it
    // again or empty plate releases both (nextEphemerisPin).
    if (e.type !== "pointerup") return;
    // A click on a technique's chevron flips it between small and big
    // (Option: it alone big); a click on a sliver (always small) opens it.
    const disclosure = drag.moved ? null : bandDisclosureAtClient(e.clientX, e.clientY);
    if (disclosure) {
      const now = performance.now();
      const last = lastDisclosureClickRef.current;
      // A double-click's second click on the same technique: the first one did it.
      if (last && last.technique === disclosure.technique && now - last.at < EVENT_DOUBLE_CLICK_MS) return;
      lastDisclosureClickRef.current = { technique: disclosure.technique, at: now };
      toggleTimeLordLane(disclosure.technique, e.altKey ? "solo" : "toggle");
      return;
    }
    // A click (no drag) on a lane's from-point label opens that lane's menu there.
    const fromLane = drag.moved ? null : timeLordFromLabelAtClient(e.clientX, e.clientY);
    if (fromLane) {
      openTimeLordLaneMenu(fromLane, e.clientX, e.clientY);
      return;
    }
    // Any click clears the point crosshair; a double-click on a point sets it again (onDoubleClick).
    if (!drag.moved && crosshairRef.current) {
      crosshairRef.current = null;
      requestFrame();
    }
    // A click on an event's date opens its chart (a link, as in the lists);
    // elsewhere on its flag or timeline item it selects the event in the
    // Events pane when that is open on the chart. The pins stay as they are.
    const eventHit = drag.moved ? null : eventHitAt(e.clientX, e.clientY);
    if (eventHit) {
      const now = performance.now();
      const last = lastEventClickRef.current;
      const repeat = last != null && last.id === eventHit.id && now - last.at < EVENT_DOUBLE_CLICK_MS;
      lastEventClickRef.current = repeat ? null : { id: eventHit.id, at: now };
      if (eventHit.part === "date") {
        if (eventMarksOwner && !repeat) void openSavedChartEvent(eventMarksOwner, eventHit.id);
      } else if (!repeat) {
        setSelectedEvent(eventHit.id);
        if (eventMarksOwner) selectSavedChartEventInPane(eventMarksOwner, eventHit.id);
      }
      return;
    }
    // A click on a timeline cluster bar zooms the plate just far enough that
    // its events stand apart, animated like a key zoom.
    const cluster = drag.moved ? null : clusterAt(e.clientX, e.clientY);
    if (cluster) {
      const tune = eventInputsRef.current.tune;
      moveCamera(ephemerisClusterCamera(cluster, plotWidth(), EphemerisEventLane.separationPx(tune)), true);
      return;
    }
    if (!drag.moved) setSelectedEvent(null);
    const hit = drag.moved ? null : hitAt(e.clientX, e.clientY);
    if (hit?.planet != null) {
      const now = performance.now();
      const last = lastPointClickRef.current;
      const repeat = last != null && last.planet === hit.planet && last.jd === hit.jd && now - last.at < EVENT_DOUBLE_CLICK_MS;
      lastPointClickRef.current = repeat ? null : { planet: hit.planet, jd: hit.jd, at: now };
      // The second click of a double-click on a point keeps the first click's pin.
      if (repeat) return;
    } else if (!drag.moved) {
      lastPointClickRef.current = null;
    }
    const planet = drag.moved ? null : hit?.planet ?? bodyAt(e.clientX, e.clientY)?.planet ?? null;
    const radixKey = drag.moved || planet != null ? null : radixLineAt(e.clientX, e.clientY);
    const next = nextEphemerisPin(
      { planet: pinnedPlanetRef.current, radixKey: pinnedRadixRef.current },
      { planet, radixKey },
      drag.moved,
    );
    if (!next) return;
    const release = next.planet == null && next.radixKey == null;
    pinInspector(release ? null : inspectorRegionAt(hit, e.clientX, e.clientY), release);
    pinnedPlanetRef.current = next.planet;
    pinnedRadixRef.current = next.radixKey;
    setPinnedPlanetId(next.planet);
    setPinnedRadixKey(next.radixKey);
  }, [bandDisclosureAtClient, bodyAt, clusterAt, eventHitAt, eventMarksOwner, flushCameraPersist, hitAt, inspectorRegionAt, moveCamera, pinInspector, plotWidth, radixLineAt, openTimeLordLaneMenu, requestFrame, setSelectedEvent, timeLordFromLabelAtClient, toggleTimeLordLane]);

  /** A double-click on an event flag or timeline item opens the Events
   * panel on that event with its note editor open, caret at the end; the
   * view stays where it is. On the date, its own click already opened the chart. */
  const onDoubleClick = React.useCallback((e: React.MouseEvent<HTMLCanvasElement>) => {
    // A double-click on a Time Lord technique's lanes or label flips it
    // between small and big, at every row size (a sliver, always small, opens).
    // Its first click may have done it already (chevron, sliver): not again.
    const fold = bandFoldAtClient(e.clientX, e.clientY);
    if (fold) {
      e.preventDefault();
      const last = lastDisclosureClickRef.current;
      lastDisclosureClickRef.current = null;
      if (last && last.technique === fold && performance.now() - last.at < EVENT_DOUBLE_CLICK_MS) return;
      toggleTimeLordLane(fold, "toggle");
      return;
    }
    // A double-click on a plot point (station, lunation, natal crossing,
    // contact) draws a dotted crosshair through its moment and its height.
    const hit = hitAt(e.clientX, e.clientY);
    const geo = geoRef.current;
    const currentScene = sceneRef.current;
    if (hit?.planet != null && geo && currentScene) {
      e.preventDefault();
      crosshairRef.current = { ...ephemerisCrosshairAt(geo, currentScene.mode, hit), label: ephemerisCrosshairLabel(hit.info) };
      requestFrame();
      return;
    }
    const eventHit = eventHitAt(e.clientX, e.clientY);
    if (!eventHit || eventHit.part === "date" || !eventMarksOwner) return;
    e.preventDefault();
    setSelectedEvent(eventHit.id);
    editSavedChartEventInPane(eventMarksOwner, eventHit.id, "note");
  }, [bandFoldAtClient, eventHitAt, eventMarksOwner, hitAt, requestFrame, setSelectedEvent, toggleTimeLordLane]);

  const onPointerLeave = React.useCallback(() => {
    pointerRef.current = null;
    setChevronHover(null);
    setHoverEvent(null);
    highlightAt(null, null, null);
    showHover(null);
    showPdHover(null);
    followInspector(null);
  }, [followInspector, highlightAt, setChevronHover, setHoverEvent, showHover, showPdHover]);

  const onContextCapture = React.useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      // On a primary direction mark, the menu is that row's timed opens at its
      // moment, named as its PD list row names the opened chart.
      const forced = forcedMenuLaneRef.current;
      const pdMark = forced ? null : pdMarkAtClient(e.clientX, e.clientY);
      setMenuPdMark(pdMark);
      if (pdMark) {
        setMenuLane(null);
        setMenuJd(pdMark.jd);
        setMenuChartName(pdMark.pd?.sessionLabel || null);
        return;
      }
      // On a Time Lord lane, the menu is that lane's own.
      const lane = forced ?? timeLordLaneAtClient(e.clientX, e.clientY);
      forcedMenuLaneRef.current = null;
      setMenuLane(lane);
      if (lane) {
        const size = sizeRef.current;
        setMenuRowPercent(size ? timelineLayout(size).rowPercent : liveRowPercentRef.current);
      }
      // The lane menu comes first in the menu; the plate's targets keep their last values.
      if (lane) return;
      // On an event or a plot point, the menu is its timed opens at its own moment.
      const hit = hitAt(e.clientX, e.clientY);
      const target = ephemerisMenuTarget(eventInputsRef.current.marks, eventAt(e.clientX, e.clientY),
        hit?.jd ?? null, hit?.planet != null);
      setMenuEventId(target.event?.id ?? null);
      setMenuOnPoint(target.point);
      const saros = target.point ? hit?.lunation?.saros ?? null : null;
      const launchParent = saros ? findChartLaunchParent(currentWorkspaceDocuments(), documentId) : null;
      setMenuSaros(saros && launchParent ? { selection: saros, launchParent, path: hit?.lunation?.path ?? null } : null);
      setMenuSarosFirst(null);
      const sarosSeq = ++sarosFirstSeqRef.current;
      if (saros && launchParent) {
        // The series search runs only for the disc right-clicked, never for the plate's index.
        void fetchEphemerisSarosFirst(saros)
          .then((first) => {
            if (sarosSeq !== sarosFirstSeqRef.current || typeof first.firstJd !== "number") return;
            setMenuSarosFirst({ firstJd: first.firstJd, label: first.label ?? null });
          })
          .catch((err) => console.error("[ephemeris-saros-first]", err));
      }
      setMenuJd(target.jd);
      setMenuChartName(target.event ? target.event.name || null
        : target.point ? ephemerisPointChartName(hit, meta?.chartNames) : null);
    },
    [documentId, eventAt, hitAt, meta?.chartNames, pdMarkAtClient, timeLordLaneAtClient, timelineLayout],
  );

  /** The plate travels to the Saros series' first eclipse, keeping its span (as Birth / Current do). */
  const goToSarosFirst = React.useCallback((jd: number) => {
    const base = targetCamera();
    if (!base) return;
    heldNavigationKeysRef.current.clear();
    moveCamera(cameraCenteredOn(jd, base.spanDays), true, EPHEMERIS_TICK_MS);
  }, [moveCamera, targetCamera]);

  /** The Eclipse list row's "Show eclipse path on map": the radix's
   * astrocartography child with the eclipse's central path. */
  const showEclipsePath = React.useCallback((radixId: string, path: { jdUt: number; retflag: number }) => {
    const finishSnapshotCommand = beginWorkspaceSnapshotCommand();
    void workspaceOpenAstrocart(radixId, path)
      .then(async (res) => {
        if (!res.documentId) return;
        const activated = await workspaceActivate(res.documentId);
        applyTimedChartOpenResult({
          documentId: res.documentId,
          activeDocumentId: activated.activeDocumentId ?? res.documentId,
          documents: activated.documents,
        });
      })
      .catch((err) => console.error("[ephemeris-eclipse-path]", err))
      .finally(finishSnapshotCommand);
  }, [applyTimedChartOpenResult]);

  const fireTimed = React.useCallback(
    (action: TimedChartAction) => {
      if (menuJd == null) return;
      const finishSnapshotCommand = beginWorkspaceSnapshotCommand();
      void openDirectionsTimedChart(documentId, action, "", menuJd, null, menuChartName, timedChartShowRadix)
        .then((result) => {
          applyTimedChartOpenResult(result);
        })
        .catch((err) => console.error("[ephemeris-timed-chart]", err))
        .finally(finishSnapshotCommand);
    },
    [applyTimedChartOpenResult, documentId, menuChartName, menuJd, timedChartShowRadix],
  );

  // Mode switch with the wx factory-reset rule (graphephemwnd.set_display_mode):
  // if the visibility set still equals the OLD mode's factory defaults, reset it
  // to the NEW mode's defaults; a customised set is preserved.
  const selectMode = React.useCallback(
    (next: DisplayMode) => {
      if (!meta || next === mode) return;
      onDisplayModeChange?.(next);
      updateView(documentId, ephemerisModePatch(metaBodies.planets, togglesRef.current, next));
    },
    [documentId, meta, metaBodies, mode, onDisplayModeChange, updateView],
  );

  React.useLayoutEffect(() => {
    if (!registerDisplayModeToggle) return;
    return registerDisplayModeToggle(() => {
      const next = togglesRef.current.mode === "longitude" ? "declination" : "longitude";
      selectMode(next);
    });
  }, [registerDisplayModeToggle, selectMode]);

  const setPlanetVisibility = React.useCallback(
    (next: Record<number, boolean>) => updateView(documentId, { visibleOverrides: next }),
    [documentId, updateView],
  );
  const setAsteroidVisibility = React.useCallback(
    (next: Record<number, boolean>) => updateView(documentId, { visibleAsteroids: next }),
    [documentId, updateView],
  );

  const toggleGrid = React.useCallback(
    (checked: boolean) => updateView(documentId, { showGrid: checked }),
    [documentId, updateView],
  );

  const toggleLunations = React.useCallback(
    (checked: boolean) => updateView(documentId, { showLunations: checked }),
    [documentId, updateView],
  );

  const toggleEquator = React.useCallback(
    (checked: boolean) => updateView(documentId, { showEquator: checked }),
    [documentId, updateView],
  );

  const toggleOutOfBoundsRange = React.useCallback(
    (checked: boolean) => updateView(documentId, { showOutOfBoundsRange: checked }),
    [documentId, updateView],
  );

  const toggleSignBands = React.useCallback(
    (checked: boolean) => updateView(documentId, { showSignBands: checked }),
    [documentId, updateView],
  );

  // Radix layer: display-only toggles (a frame repaint; crossings load per
  // visible year on first need).
  const toggleRadix = React.useCallback(
    (checked: boolean) => updateView(documentId, { showRadix: checked }),
    [documentId, updateView],
  );
  // A technique turned on (Show drawer, lane menu, any surface) after the
  // document's first load: its lane scrolls into view when it first lays out.
  React.useEffect(() => {
    revealLanesRef.current.clear();
    return useEphemerisViewStore.subscribe((state, prev) => {
      const next = state.views[documentId];
      const before = prev.views[documentId];
      if (!revealArmedRef.current || !next || !before || next === before) return;
      for (const { technique, setting } of EPHEMERIS_TIME_LORDS) {
        if (!next[setting]) revealLanesRef.current.delete(technique);
        else if (!before[setting]) revealLanesRef.current.add(technique);
      }
    });
  }, [documentId]);
  // The migration (step 1 of the 26 Nov 2026 model): while no strip height
  // is stored the strip starts as its lanes at the old row size; the first
  // change to the lanes (a technique on or off, a depth, a lane opened,
  // collapsed or soloed, from any surface) pins the height the strip had
  // just before, so from then on the lanes refill it and the strip stays.
  React.useEffect(() => useEphemerisViewStore.subscribe((state, prev) => {
    const next = state.views[documentId];
    const before = prev.views[documentId];
    const height = livePlotStripRef.current;
    if (!next || !before || next === before || next.timeLordStripHeight > 0 || height <= 0) return;
    const lanesChanged = next.timeLordsOpen !== before.timeLordsOpen || next.timeLordsCollapsed !== before.timeLordsCollapsed
      || next.zrDepth !== before.zrDepth || next.timeLordDepths !== before.timeLordDepths || next.pdDirection !== before.pdDirection
      || EPHEMERIS_TIME_LORDS.some(({ setting }) => next[setting] !== before[setting]);
    if (!lanesChanged) return;
    // After this update's listeners: one more view-state write, never a nested one.
    queueMicrotask(() => {
      const view = useEphemerisViewStore.getState().views[documentId];
      if (view && !(view.timeLordStripHeight > 0)) updateView(documentId, { timeLordStripHeight: storedEphemerisTimeLordStripHeight(height) });
    });
  }), [documentId, updateView]);
  // Hiding the radix (from any surface) drops its pins and hover.
  React.useEffect(
    () =>
      useEphemerisViewStore.subscribe((state, prev) => {
        if (!prev.views[documentId]?.showRadix || state.views[documentId]?.showRadix) return;
        setPinnedPlanetId(null);
        setPinnedRadixKey(null);
        setHoverRadixKey(null);
      }),
    [documentId],
  );

  const toggleHoverLineColors = React.useCallback(
    (checked: boolean) => updateView(documentId, { hoverLineColors: checked }),
    [documentId, updateView],
  );

  const togglePlanetContacts = React.useCallback(
    (checked: boolean) => updateView(documentId, { showPlanetContacts: checked }),
    [documentId, updateView],
  );

  // Display-only: the plot repaints with the bands under the curves.
  const toggleRadixBands = React.useCallback(
    (checked: boolean) => updateView(documentId, { showRadixBands: checked }),
    [documentId, updateView],
  );

  // Display-only: the radix layer repaints with or without the glyphs.
  const toggleRadixReadingGlyphs = React.useCallback(
    (checked: boolean) => updateView(documentId, { showRadixReadingGlyphs: checked }),
    [documentId, updateView],
  );

  // Display-only: the label column repaints in the ink mode's colours.
  const toggleColorRadixLabels = React.useCallback(
    (checked: boolean) => updateView(documentId, { colorRadixLabels: checked }),
    [documentId, updateView],
  );

  // Display-only: the orb bands repaint in the ink mode's colours.
  const toggleColorRadixBands = React.useCallback(
    (checked: boolean) => updateView(documentId, { colorRadixBands: checked }),
    [documentId, updateView],
  );

  const toggleFastContacts = React.useCallback(
    (checked: boolean) => updateView(documentId, { showFastContacts: checked }),
    [documentId, updateView],
  );

  const setRadixPointVisibility = React.useCallback(
    (key: string, checked: boolean) => {
      const current = useEphemerisViewStore.getState().views[documentId] ?? togglesRef.current;
      updateView(documentId, { radixPointOverrides: { ...current.radixPointOverrides, [key]: checked } });
    },
    [documentId, updateView],
  );

  // Tab (home-client toggleTabView) shows or hides the radix in longitude.
  React.useLayoutEffect(
    () =>
      registerGraphicEphemerisRadixToggle(documentId, () => {
        if (togglesRef.current.mode !== "longitude") return;
        toggleRadix(!togglesRef.current.showRadix);
      }),
    [documentId, toggleRadix],
  );

  // Display-only: the plot layer repaints; the camera stays where it is.
  const toggleNowLine = React.useCallback(
    (checked: boolean) => updateView(documentId, { showNowLine: checked }),
    [documentId, updateView],
  );

  const toggleMirrored = React.useCallback(
    (checked: boolean) => updateView(documentId, { mirrored: checked }),
    [documentId, updateView],
  );
  /** Converse transits: the time axis runs forward, each date showing the
   * bodies mirrored across the radix moment (a classified series change). */
  const toggleConverseTransits = React.useCallback(
    (checked: boolean) => updateView(documentId, { converseTransits: checked }),
    [documentId, updateView],
  );

  // Display-only: the scene memo repaints through requestFrame; no fetch, no
  // camera move.
  const selectModulus = React.useCallback(
    (next: EphemerisModulus) => updateView(documentId, { modulus: next }),
    [documentId, updateView],
  );

  const selectInkMode = React.useCallback(
    (next: EphemerisInkMode) => updateView(documentId, { inkMode: next }),
    [documentId, updateView],
  );

  const toggleStations = React.useCallback(
    (checked: boolean) => updateView(documentId, { showStations: checked }),
    [documentId, updateView],
  );
  const toggleIngresses = React.useCallback(
    (checked: boolean) => updateView(documentId, { showIngresses: checked }),
    [documentId, updateView],
  );

  /** Save as image and chart export: the plate on screen, painted fresh at
   * the live device-pixel size through the live frame's own plate paint,
   * geometry, scene, style and radix layer; only the pointer's highlight is
   * dropped. Lands on the camera's destination when a step is easing. */
  const composeImage = React.useCallback((pageSize?: EphemerisPdfSize): HTMLCanvasElement | null => {
    // A PDF page lays the plate out at the page's own size and density.
    const size = pageSize ?? sizeRef.current;
    const liveScene = sceneRef.current;
    const style = styleRef.current;
    const camera = targetCamera();
    const measure = measureRef.current?.font === style?.typography.fontUi && measureRef.current?.spacing === style?.typography.uiSpacing
      ? measureRef.current?.measure : undefined;
    if (!size || !liveScene || !style || !camera || !measure || !fontsReadyRef.current) return null;
    const currentScene = ephemerisExportScene(liveScene);
    // The band as on screen (row size, open techniques, height; timeline only too),
    // from scroll 0 and without chevrons or scroll thumb; the live scroll is left alone.
    const layout = timelineLayout(size, true);
    const { eventHeight, plateTop, timeLordsTop, timeLordLayer, timelineOnly } = layout;
    const plateSize = layoutPlateSize(size, layout);
    // The retained geometry when the chrome on screen was painted from these
    // inputs; otherwise the same call the next frame makes.
    const liveGeo = geoRef.current;
    const geo =
      liveGeo && sameEphemerisChromeInputs(chromeInputsRef.current, ephemerisChromeInputs(plateSize, style, currentScene))
        ? liveGeo
        : ephemerisPlateGeometry(plateSize, currentScene, style, measure);
    const out = document.createElement("canvas");
    const layer = document.createElement("canvas");
    fitCanvas(out, size);
    fitCanvas(layer, size);
    const base = surfaceOf(out, size);
    const top = surfaceOf(layer, size);
    if (!base || !top) return null;
    // Lanes above: the plate paints shifted down under the band.
    if (plateTop) {
      base.ctx.translate(0, plateTop);
      top.ctx.translate(0, plateTop);
    }
    const data = storeRef.current.frameData(camera.startJd, cameraEndJd(camera));
    // A saved image builds its eclipse halos at once.
    const imageScene: EphemerisScene = { ...currentScene, eclipseHaloExact: true };
    paintEphemerisPlate(base, top, {
      geo,
      camera,
      data,
      scene: imageScene,
      style,
      measure,
      radix: radixLayerFor(currentScene, data),
      // A saved image carries the daemon's marks alone, never provisional ones.
      marks: ephemerisExactMarks(data),
      events: eventsLayer(eventHeight, false, layout.eventTune, layout.eventPlace),
      timeLords: timeLordLayer,
      timeLordsTop,
      timelineOnly,
      // Save as image shows the crosshair, as on screen.
      crosshair: crosshairRef.current,
      crosshairTune: eventInputsRef.current.tune,
    });
    base.ctx.setTransform(1, 0, 0, 1, 0, 0);
    base.ctx.drawImage(layer, 0, 0);
    return out;
  }, [timelineLayout, eventsLayer, radixLayerFor, targetCamera]);

  /** The camera's blocks resident with their marks and station years (rings
   * and contacts derive from the curves), then the composed plate, which
   * paints the daemon's marks alone. */
  const composeSettledImage = React.useCallback(async (pageSize?: EphemerisPdfSize): Promise<HTMLCanvasElement | null> => {
    const camera = targetCamera();
    if (camera) {
      await storeRef.current.whenResident(camera.startJd, cameraEndJd(camera));
    }
    return composeImage(pageSize);
  }, [composeImage, targetCamera]);

  const hasScene = scene != null;
  React.useEffect(() => {
    if (!hasScene) return;
    return registerChartExportRenderer(documentId, async (request) => {
      // PDF: a landscape page at 300 dpi, laid out for the page rather than
      // the pane. PNG keeps the pane's shape at device pixels.
      const pdf = request.kind === "pdf";
      const image = await composeSettledImage(pdf ? ephemerisPdfSize(request.pageFormat) : undefined);
      const wrap = wrapRef.current;
      if (!image || !wrap) throw new Error("visible ephemeris renderer unavailable");
      // Black and white in every theme, whatever the PDF colour setting.
      if (pdf) printEphemerisPdfInk(image);
      // The exporter reads the surface background from computed style.
      image.style.display = "none";
      image.style.backgroundColor = styleRef.current?.palette.background ?? "";
      wrap.appendChild(image);
      try {
        const rendered = await renderCanvasChartExport(image, request, "source");
        return pdf ? { ...rendered, pageOrientation: "landscape" } : rendered;
      } finally {
        image.remove();
      }
    });
  }, [composeSettledImage, documentId, hasScene]);

  // Save as PNG (graphephemwnd.onSaveAsBitmap — Ephem<year>.png).
  const savePng = React.useCallback(async () => {
    const camera = targetCamera();
    const canvas = await composeSettledImage();
    if (!canvas || !camera) return;
    const year = calendarOfJd(camera.startJd).year;
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `Ephem${year}.png`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
    });
  }, [composeSettledImage, targetCamera]);

  const allPlanetsVisible = drawerBodies.planets.length > 0 && drawerBodies.planets.every((p) => visible[p.id]);
  const allAsteroidsVisible = drawerBodies.asteroids.length > 0 && drawerBodies.asteroids.every((a) => visible[a.id]);
  // The Radix menu names an angle in full (its mark already shows Asc, MC…),
  // midpoints too: Sun/MC reads Sun/Midheaven.
  const natalPointParts = React.useMemo(() => splitNatalPoints(radixPoints), [radixPoints]);
  const radixPointMenuLabel = React.useCallback(
    (point: EphemerisRadixPoint) => {
      const radixAngleNames: Record<string, string> = {
        asc: t("astrocart.point.ascendant"),
        mc: t("astrocart.point.midheaven"),
        dsc: t("astrocart.point.descendant"),
        ic: t("astrocart.point.imumCoeli"),
      };
      const keys = point.kind === "midpoint" ? point.key.split("/") : [point.key];
      const parts = point.kind === "midpoint" ? point.label.split("/") : [point.label];
      if (keys.length !== parts.length) return point.label;
      return keys.map((key, i) => radixAngleNames[key] ?? parts[i]).join("/");
    },
    [t],
  );
  const radixPointShown = (point: EphemerisRadixPoint) =>
    Object.prototype.hasOwnProperty.call(radixPointOverrides, point.key) ? Boolean(radixPointOverrides[point.key]) : point.defaultVisible;
  /** One natal point's checkbox in the Natal points drawer and its More / Midpoints drawers. */
  const natalPointItem = (point: EphemerisRadixPoint) => (
    <ContextMenuCheckboxItem
      key={point.key}
      checked={radixPointShown(point)}
      disabled={!showRadix}
      onCheckedChange={(checked) => setRadixPointVisibility(point.key, Boolean(checked))}
    >
      <span className="inline-flex items-center gap-2">
        <RadixPointMark parts={radixPointParts(point)} />
        {radixPointMenuLabel(point)}
      </span>
    </ContextMenuCheckboxItem>
  );
  // The view-controls pane picks from the same planets and natal points.
  const catalogRadixPoints = React.useMemo(
    () =>
      radixPoints.map((point) =>
        Object.freeze({
          key: point.key,
          kind: point.kind,
          parts: radixPointParts(point).map(({ text, font }) => ({ text, font })),
          label: radixPointMenuLabel(point),
          defaultVisible: point.defaultVisible,
        }),
      ),
    [radixPointMenuLabel, radixPoints],
  );
  // The events section's rows: the chart's tags in colour order, coloured as
  // the plate paints them (ephemeris-event-colors).
  const eventTags = React.useMemo(
    () => ephemerisEventTagRows(eventMarks, eventTune, ephemerisPlateIsDark(effectivePalette.background)),
    [effectivePalette.background, eventMarks, eventTune],
  );
  const tagSoloRef = React.useRef(false);
  React.useEffect(() => {
    useEphemerisViewStore.getState().publishCatalog(documentId, { planets: effectivePlanets, radixPoints: catalogRadixPoints, eventTags });
  }, [catalogRadixPoints, documentId, effectivePlanets, eventTags]);
  const timedDisabled = menuJd == null;
  const menuEvent = menuEventId != null ? eventMarks.find((mark) => mark.id === menuEventId) ?? null : null;
  const loading = !error && (!meta || !hasData);

  return (
    <div
      data-aries-true-color=""
      // The workspace titlebar is opaque over this view-only surface, so the
      // plate starts below it, like every other document surface.
      className="aries-graphic-ephemeris font-morinus-text relative box-border flex h-full w-full min-h-0 flex-1 flex-col bg-background pt-[var(--titlebar-h)]"
      style={meta?.colors?.background ? { backgroundColor: effectivePalette.background } : undefined}
    >
      <ContextMenu>
        <ContextMenuTrigger
          render={
            <div
              ref={wrapRef}
              tabIndex={0}
              onKeyDown={onPlotKeyDown}
              onContextMenuCapture={onContextCapture}
              className="relative flex-1 min-h-0 overflow-hidden outline-none"
            >
              <canvas ref={chromeCanvasRef} aria-hidden className="pointer-events-none absolute inset-0 block h-full w-full" />
              <canvas ref={underCanvasRef} aria-hidden className="pointer-events-none absolute inset-0 block h-full w-full" />
              <canvas ref={curveCanvasRef} aria-hidden className="pointer-events-none absolute inset-0 block h-full w-full" />
              <canvas
                ref={canvasRef}
                onPointerDown={onPointerDown}
                onMouseDown={onCanvasMouseDown}
                onPointerMove={onPointerMove}
                onPointerUp={endDrag}
                onPointerCancel={endDrag}
                onPointerLeave={onPointerLeave}
                onDoubleClick={onDoubleClick}
                className="absolute inset-0 block h-full w-full touch-none"
              />
              <div
                ref={bandSashRef}
                role="separator"
                aria-orientation="horizontal"
                aria-label={t("ephem.resizeTimeLords")}
                aria-valuemin={EPHEMERIS_TIME_LORD_HEIGHT_MIN}
                aria-valuemax={EPHEMERIS_TIME_LORD_HEIGHT_MAX}
                onPointerDown={onBandSashPointerDown}
                onDoubleClick={onBandSashDoubleClick}
                hidden
                className={cn(
                  "absolute inset-x-0 top-0 z-10 h-3 -translate-y-1/2 cursor-row-resize touch-none select-none outline-none pointer-coarse:h-8",
                  "after:absolute after:inset-x-0 after:top-1/2 after:h-[var(--aries-sash-rule-size)] after:-translate-y-1/2 after:bg-[color:var(--aries-sash-idle-color)] after:content-['']",
                  "hover:after:bg-[color:var(--aries-sash-hover-color)]",
                  bandSashDragging && "after:bg-[color:var(--aries-sash-active-color)]",
                )}
              />
              {hover ? (
                <HoverFlag
                  hover={hover}
                  colors={effectivePalette}
                />
              ) : null}
              {pdHover ? (
                <EphemerisPdHoverFlag x={pdHover.x} y={pdHover.y} contact={pdHover.contact} colors={effectivePalette} />
              ) : null}
              <div
                ref={headerControlsRef}
                data-aries-ephemeris-header-controls=""
                className="aries-ephem-header-cells absolute right-2 top-2 flex items-center"
              >
                {/* The header row's right end: the chart navbar's segments,
                    Birth/Current and the view-controls glyph in a square cell
                    at the frame, spaced by one gap, no rules. */}
                {/* Rect.: the PD rectification nudge, left of the
                    Longitude/Declination toggle while the PD lane is on. */}
                {view.showCircumambulation ? (
                  <EphemerisRectificationControl
                    documentId={documentId}
                    radixDocumentId={radixDocumentId}
                    radixRevision={radixRevision}
                  />
                ) : null}
                {navbarSlotRef ? <div ref={navbarSlotRef} data-aries-ephemeris-navbar-slot="" className="flex items-center" /> : null}
                {/* The navbar's own buttons: its hover box and flag, in the
                    header's face and size. */}
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        className="aries-ephem-header-control aries-mode-hint-button"
                        onClick={jumpToViewportTarget}
                        disabled={viewportToggleTarget === "birth" && birthJd == null}
                        aria-label={viewportToggleTarget === "birth" ? t("ephem.goToBirth") : t("ephem.goToCurrent")}
                      />
                    }
                  >
                    <span className="grid">
                      <span aria-hidden="true" className="invisible col-start-1 row-start-1">{t("ephem.navCurrent")}</span>
                      <span aria-hidden="true" className="invisible col-start-1 row-start-1">{t("ephem.navBirth")}</span>
                      <span aria-hidden="true" className="col-start-1 row-start-1">
                        {viewportToggleTarget === "birth" ? t("ephem.navBirth") : t("ephem.navCurrent")}
                      </span>
                    </span>
                  </TooltipTrigger>
                  <TooltipContent side="top" className="aries-mode-hint-flag">
                    {viewportToggleTarget === "birth" ? t("ephem.goToBirth") : t("ephem.goToCurrent")}
                  </TooltipContent>
                </Tooltip>
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <button
                        type="button"
                        className="aries-ephem-header-control aries-mode-hint-button aries-ephem-header-cell--square"
                        data-pressed={controlsOpen ? "" : undefined}
                        aria-pressed={controlsOpen}
                        aria-label={t("ephem.viewControls")}
                        onClick={toggleViewControls}
                      />
                    }
                  >
                    <Layers aria-hidden />
                  </TooltipTrigger>
                  <TooltipContent side="top" className="aries-mode-hint-flag">
                    {t("ephem.viewControls")}
                  </TooltipContent>
                </Tooltip>
              </div>
              {DESIGN_TUNERS_ENABLED && designTunerOpen ? <EphemerisEventsTuner /> : null}
              {DESIGN_TUNERS_ENABLED && designTunerOpen ? <EphemerisEclipseTuner /> : null}
              {DESIGN_TUNERS_ENABLED && designTunerOpen ? <EphemerisTimeLordStripTuner /> : null}
              {error ? (
                <div
                  className="absolute inset-0 flex items-center justify-center text-destructive"
                  style={{ fontSize: "var(--aries-ephem-state-font-size)" }}
                >
                  {t("ephem.failed")}: {error}
                </div>
              ) : loading ? (
                <div
                  className="absolute inset-0 flex items-center justify-center text-muted-foreground"
                  style={{ fontSize: "var(--aries-ephem-state-font-size)" }}
                >
                  {t("ephem.loadingEphemeris")}
                </div>
              ) : null}
            </div>
          }
        />
        <ContextMenuContent className="w-64">
          {menuPdMark ? (
            <EphemerisPdMarkMenuItems documentId={documentId} view={view} updateView={updateView} onTimed={fireTimed} />
          ) : menuLane ? (
            <EphemerisTimeLordLaneMenuItems
              documentId={documentId}
              technique={menuLane}
              menu={loadedTimeLords.find((lane) => lane.technique === menuLane)?.menu}
              view={view}
              rowPercent={menuRowPercent}
              timeLordColors={timeLordColors}
              zrDepth={zrDepth}
              updateView={updateView}
              onToggleLane={toggleTimeLordLane}
            />
          ) : menuEvent ? (
            <EphemerisEventMenuGroup mark={menuEvent} marks={eventMarks} ownerId={eventMarksOwner} onTimed={fireTimed} />
          ) : menuOnPoint ? (<>
            <EphemerisTimedOpens onTimed={fireTimed} disabled={timedDisabled} />
            {menuSaros ? <>
              {/* An eclipse disc: the Eclipse list row's own Saros commands. */}
              <ContextMenuSeparator />
              <EphemerisSarosItems
                firstLabel={menuSarosFirst?.label ?? null}
                onShowSeries={() => showSarosSeriesInEclipseList(menuSaros.launchParent, menuSaros.selection)}
                onGoToFirst={menuSarosFirst && menuSaros.selection.member > 1
                  ? () => goToSarosFirst(menuSarosFirst.firstJd) : null}
                onShowPath={menuSaros.path
                  ? () => { if (menuSaros.path) showEclipsePath(menuSaros.launchParent.id, menuSaros.path); } : null}
              />
            </> : null}
          </>
          ) : <>
          {/* The plate: the
              coordinate and its scale; what is plotted (planets, radix,
              contacts, time lords, events); the plate's furniture and colours;
              then its commands. The opens live on points, marks and flags. */}
          <ContextMenuRadioGroup
            value={mode}
            onValueChange={(value) => selectMode(value === "declination" ? "declination" : "longitude")}
          >
            <ContextMenuRadioItem value="longitude" disabled={!meta}>{t("ephem.longitude")}</ContextMenuRadioItem>
            <ContextMenuRadioItem value="declination" disabled={!meta}>{t("ephem.declination")}</ContextMenuRadioItem>
          </ContextMenuRadioGroup>
          {mode === "longitude" ? (
            <ContextMenuSub>
              <ContextMenuSubTrigger>{t("ephem.modulus")}</ContextMenuSubTrigger>
              <ContextMenuSubContent className="min-w-32">
                <ContextMenuRadioGroup
                  value={String(modulus)}
                  onValueChange={(value) => {
                    const next = EPHEMERIS_MODULI.find((m) => String(m) === String(value));
                    if (next != null) selectModulus(next);
                  }}
                >
                  {EPHEMERIS_MODULI.map((m) => (
                    <ContextMenuRadioItem key={m} value={String(m)}>{`${m}°`}</ContextMenuRadioItem>
                  ))}
                </ContextMenuRadioGroup>
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null}
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t("ephem.planets")}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-44">
              <ContextMenuCheckboxItem
                checked={allPlanetsVisible}
                disabled={drawerBodies.planets.length === 0}
                onCheckedChange={(checked) => setPlanetVisibility(
                  Object.fromEntries(drawerBodies.planets.map((p) => [p.id, checked])),
                )}
              >
                {t("search.all")}
              </ContextMenuCheckboxItem>
              <ContextMenuSeparator />
              {drawerBodies.planets.map((p) => (
                <ContextMenuCheckboxItem
                  key={p.id}
                  checked={Boolean(visible[p.id])}
                  onCheckedChange={(checked) => setPlanetVisibility({
                    ...effectiveEphemerisVisibility(metaBodies.planets, mode, visibleOverrides), [p.id]: checked,
                  })}
                >
                  <span className="inline-flex items-center gap-2">
                    <span className="font-symbols" style={{ color: p.color }}>{p.glyph}</span>
                    {p.label}
                  </span>
                </ContextMenuCheckboxItem>
              ))}
              <ContextMenuSeparator />
              <ContextMenuCheckboxItem checked={showLunations} onCheckedChange={(c) => toggleLunations(Boolean(c))}>
                {t("ephem.showLunations")}
              </ContextMenuCheckboxItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          {drawerBodies.asteroids.length > 0 ? (
            <ContextMenuSub>
              {/* Asteroids: their own drawer, never mixed into the planets. */}
              <ContextMenuSubTrigger>{t("chartmenu.asteroids")}</ContextMenuSubTrigger>
              <ContextMenuSubContent className="min-w-44">
                <ContextMenuCheckboxItem
                  checked={allAsteroidsVisible}
                  onCheckedChange={(checked) => setAsteroidVisibility(
                    Object.fromEntries(drawerBodies.asteroids.map((a) => [a.id, Boolean(checked)])),
                  )}
                >
                  {t("search.all")}
                </ContextMenuCheckboxItem>
                <ContextMenuSeparator />
                {drawerBodies.asteroids.map((a) => (
                  <ContextMenuCheckboxItem
                    key={a.id}
                    checked={Boolean(visible[a.id])}
                    onCheckedChange={(checked) => setAsteroidVisibility({ ...visibleAsteroids, [a.id]: Boolean(checked) })}
                  >
                    {a.label}
                  </ContextMenuCheckboxItem>
                ))}
              </ContextMenuSubContent>
            </ContextMenuSub>
          ) : null}
          {mode === "longitude" ? (
            <>
              <ContextMenuSub>
                <ContextMenuSubTrigger>{t("ephem.natalPoints")}</ContextMenuSubTrigger>
                <ContextMenuSubContent className="min-w-56">
                  <ContextMenuCheckboxItem checked={showRadix} onCheckedChange={(c) => toggleRadix(Boolean(c))}>
                    {t("ephem.radixLines")}
                    <ContextMenuShortcut>⇥</ContextMenuShortcut>
                  </ContextMenuCheckboxItem>
                  {natalPointParts.personal.length > 0 ? <ContextMenuSeparator /> : null}
                  {natalPointParts.personal.map(natalPointItem)}
                  {natalPointParts.more.length > 0 ? (
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>{t("ephem.morePoints")}</ContextMenuSubTrigger>
                      <ContextMenuSubContent className="min-w-56">{natalPointParts.more.map(natalPointItem)}</ContextMenuSubContent>
                    </ContextMenuSub>
                  ) : null}
                  {natalPointParts.midpoints.length > 0 ? (
                    <ContextMenuSub>
                      <ContextMenuSubTrigger>{t("ephem.pointsMidpoints")}</ContextMenuSubTrigger>
                      <ContextMenuSubContent className="min-w-56">{natalPointParts.midpoints.map(natalPointItem)}</ContextMenuSubContent>
                    </ContextMenuSub>
                  ) : null}
                  <ContextMenuSeparator />
                  <ContextMenuCheckboxItem
                    checked={showRadixBands}
                    disabled={!showRadix}
                    onCheckedChange={(c) => toggleRadixBands(Boolean(c))}
                  >
                    {t("ephem.radixOrbBands")}
                  </ContextMenuCheckboxItem>
                  <ContextMenuCheckboxItem
                    checked={colorRadixBands}
                    disabled={!showRadix || !showRadixBands}
                    onCheckedChange={(c) => toggleColorRadixBands(Boolean(c))}
                  >
                    {t("ephem.colorRadixBands")}
                  </ContextMenuCheckboxItem>
                  <ContextMenuCheckboxItem
                    checked={showRadixReadingGlyphs}
                    disabled={!showRadix || !showNowLine}
                    onCheckedChange={(c) => toggleRadixReadingGlyphs(Boolean(c))}
                  >
                    {t("ephem.radixReadingGlyphs")}
                  </ContextMenuCheckboxItem>
                  <ContextMenuCheckboxItem
                    checked={colorRadixLabels}
                    disabled={!showRadix}
                    onCheckedChange={(c) => toggleColorRadixLabels(Boolean(c))}
                  >
                    {t("ephem.colorRadixLabels")}
                  </ContextMenuCheckboxItem>
                </ContextMenuSubContent>
              </ContextMenuSub>
            </>
          ) : null}
          {/* Curves: how the plate's curves run and what they carry (converse
              transits in both modes; contacts and ingresses in longitude). */}
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t("ephem.menuCurves")}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-56">
              <ContextMenuCheckboxItem
                checked={converseTransits}
                disabled={birthJd == null}
                onCheckedChange={(c) => toggleConverseTransits(Boolean(c))}
              >
                {t("ephem.converseTransits")}
              </ContextMenuCheckboxItem>
              {mode === "longitude" ? (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuCheckboxItem checked={showPlanetContacts} onCheckedChange={(c) => togglePlanetContacts(Boolean(c))}>
                    {t("ephem.planetContacts")}
                  </ContextMenuCheckboxItem>
                  <ContextMenuCheckboxItem
                    checked={showFastContacts}
                    disabled={!showRadix && !showPlanetContacts}
                    onCheckedChange={(c) => toggleFastContacts(Boolean(c))}
                  >
                    {t("ephem.fastContacts")}
                  </ContextMenuCheckboxItem>
                  <ContextMenuCheckboxItem checked={showIngresses} onCheckedChange={(c) => toggleIngresses(Boolean(c))}>
                    {t("ephem.showIngresses")}
                  </ContextMenuCheckboxItem>
                </>
              ) : null}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t("settings.tabTimeLords")}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-48">
              {EPHEMERIS_TIME_LORDS.map(({ setting, labelKey }) => (
                <ContextMenuCheckboxItem
                  key={setting}
                  checked={view[setting]}
                  onCheckedChange={(checked) => updateView(documentId, { [setting]: Boolean(checked) })}
                >
                  {t(labelKey)}
                </ContextMenuCheckboxItem>
              ))}
            </ContextMenuSubContent>
          </ContextMenuSub>
          {/* Events: the same rows as the controls popover's events section. */}
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t("ephem.events")}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-48">
              <ContextMenuCheckboxItem
                checked={showChartEvents}
                onCheckedChange={(checked) => updateView(documentId, { showChartEvents: Boolean(checked) })}
              >
                {t("ephem.showEvents")}
              </ContextMenuCheckboxItem>
              <ContextMenuCheckboxItem
                checked={showEventTimeline}
                onCheckedChange={(checked) => updateView(documentId, { showEventTimeline: Boolean(checked) })}
              >
                {t("ephem.showTimeline")}
              </ContextMenuCheckboxItem>
              {eventTags.length > 0 ? (
                <>
                  <ContextMenuSeparator />
                  {eventTags.map((tag) => (
                    <ContextMenuCheckboxItem
                      key={tag.id}
                      checked={!hiddenEventTags.includes(tag.id)}
                      title={t("ephem.soloHint")}
                      onClick={(event) => { tagSoloRef.current = event.altKey; }}
                      onCheckedChange={(checked) => {
                        const solo = tagSoloRef.current;
                        tagSoloRef.current = false;
                        updateView(documentId, ephemerisEventTagPickPatch(hiddenEventTags, eventTags, tag.id, Boolean(checked), solo));
                      }}
                    >
                      <span className="flex min-w-0 items-center gap-1.5"><EphemerisEventTagLabel tag={tag} /></span>
                    </ContextMenuCheckboxItem>
                  ))}
                </>
              ) : null}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t("ephem.menuDisplay")}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-56">
              <ContextMenuCheckboxItem checked={showNowLine} onCheckedChange={(c) => toggleNowLine(Boolean(c))}>
                {t("ephem.showNowLine")}
              </ContextMenuCheckboxItem>
              <ContextMenuCheckboxItem checked={showGrid} onCheckedChange={(c) => toggleGrid(Boolean(c))}>
                {t("ephem.showGrid")}
              </ContextMenuCheckboxItem>
              <ContextMenuCheckboxItem checked={mirrored} onCheckedChange={(c) => toggleMirrored(Boolean(c))}>
                {t("ephem.labelsOnRight")}
              </ContextMenuCheckboxItem>
              <ContextMenuCheckboxItem checked={showStations} onCheckedChange={(c) => toggleStations(Boolean(c))}>
                {t("ephem.showStations")}
              </ContextMenuCheckboxItem>
              {mode === "declination" ? (
                <>
                  <ContextMenuSeparator />
                  <ContextMenuCheckboxItem checked={showEquator} onCheckedChange={(c) => toggleEquator(Boolean(c))}>
                    {t("ephem.showEquator")}
                  </ContextMenuCheckboxItem>
                  <ContextMenuCheckboxItem checked={showOutOfBoundsRange} onCheckedChange={(c) => toggleOutOfBoundsRange(Boolean(c))}>
                    {t("ephem.showOutOfBoundsRange")}
                  </ContextMenuCheckboxItem>
                  <ContextMenuCheckboxItem checked={showSignBands} onCheckedChange={(c) => toggleSignBands(Boolean(c))}>
                    {t("ephem.showSignBands")}
                  </ContextMenuCheckboxItem>
                </>
              ) : null}
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSub>
            <ContextMenuSubTrigger>{t("ephem.colors")}</ContextMenuSubTrigger>
            <ContextMenuSubContent className="min-w-44">
              <ContextMenuRadioGroup
                value={inkMode}
                onValueChange={(value) => {
                  const next = EPHEMERIS_INK_MODES.find((m) => m === value);
                  if (next) selectInkMode(next);
                }}
              >
                {EPHEMERIS_INK_MODES.map((m) => (
                  <ContextMenuRadioItem key={m} value={m}>{t(EPHEMERIS_INK_LABEL_KEYS[m])}</ContextMenuRadioItem>
                ))}
              </ContextMenuRadioGroup>
              <ContextMenuSeparator />
              <ContextMenuCheckboxItem checked={hoverLineColors} onCheckedChange={(c) => toggleHoverLineColors(Boolean(c))}>
                {t("ephem.hoverLineColors")}
              </ContextMenuCheckboxItem>
            </ContextMenuSubContent>
          </ContextMenuSub>
          <ContextMenuSeparator />
          <ContextMenuCheckboxItem checked={controlsOpen} onCheckedChange={toggleViewControls}>
            {t("ephem.viewControls")}
          </ContextMenuCheckboxItem>
          <ContextMenuItem onClick={() => void savePng()}>{t("ephem.saveAsImage")}</ContextMenuItem>
          </>}
        </ContextMenuContent>
      </ContextMenu>
    </div>
  );
}

/** Hover tooltip — the wx hover flag (graphephemwnd._draw_hover_flag) as a DOM
 * overlay: line 1 = date, line 2 = [planet glyph] [(code)] sign deg°min'. */
function HoverFlag({
  hover,
  colors,
}: {
  hover: NonNullable<HoverState>;
  colors: Pick<EphemerisColors, "background" | "frame" | "texts">;
}) {
  const { info, paint } = hover;
  const valueTxt = info.declination
    ? `${info.declSign ?? ""}${info.degree}°${String(info.minute).padStart(2, "0")}'`
    : `${info.degree}°${String(info.minute).padStart(2, "0")}'`;
  return (
    <div
      className="pointer-events-none absolute z-10 border border-border bg-popover text-popover-foreground"
      style={{
        left: `calc(${hover.x}px + var(--aries-ephem-hover-offset-x))`,
        top: `max(var(--aries-ephem-hover-edge-inset), calc(${hover.y}px - var(--aries-ephem-hover-offset-y)))`,
        padding: "var(--aries-ephem-hover-pad-y) var(--aries-ephem-hover-pad-x)",
        fontSize: "var(--aries-ephem-hover-font-size)",
        borderRadius: "var(--aries-ephem-hover-radius)",
        boxShadow: "var(--aries-ephem-hover-shadow)",
        backgroundColor: colors.background,
        borderColor: colors.frame,
        color: colors.texts,
      }}
    >
      <div>{info.date}</div>
      <div className="flex items-center" style={{ gap: "var(--aries-ephem-hover-gap)" }}>
        {info.planetGlyph ? (
          <span className="font-symbols" style={{ color: paint.planet }}>{info.planetGlyph}</span>
        ) : null}
        {info.contact ? (
          <>
            <span className="font-symbols" style={{ color: paint.aspect }}>{info.contact.aspectGlyph}</span>
            <RadixPointMark parts={info.contact.point} colors={paint.point} />
          </>
        ) : null}
        {info.stationCode ? <span>({info.stationCode})</span> : null}
        {info.eventLabel ? <span>{info.eventLabel}</span> : null}
        {!info.declination && info.sign ? (
          <span className="font-symbols" style={{ color: paint.sign }}>{info.sign}</span>
        ) : null}
        <span>{valueTxt}</span>
      </div>
    </div>
  );
}

/** A radix point's mark: Morinus glyphs, the angles written (Asc, MC);
 * `colors` per part in the hover flag. */
function RadixPointMark({
  parts,
  colors,
}: {
  parts: readonly EphemerisRadixLabelPart[];
  colors?: readonly (string | undefined)[];
}) {
  return (
    <span>
      {parts.map((part, i) => (
        <span
          key={i}
          className={part.font === "morinus" ? "font-symbols" : undefined}
          style={colors?.[i] ? { color: colors[i] } : undefined}
        >
          {part.text}
        </span>
      ))}
    </span>
  );
}
