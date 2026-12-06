// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { astrolabeFollowsChartTime, subscribeAstrolabeChartTime } from "@/lib/chart/astrolabe-navigation.mjs";
import { aspectViewState } from "@/lib/chart/aspect-view-state";

import * as React from "react";
import { createPortal } from "react-dom";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";

import { Bell, CalendarDays, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Coffee, Ellipsis, IceCreamCone, Map as MapIcon, RotateCcw, Search, Settings, type LucideIcon } from "lucide-react";
import { radixPaneOwner } from "@/lib/radix-pane-state";
import { toggleChartEventsPane } from "./chart-events-pane-toggle";
import { shouldRestoreWorkspaceKeyboardFocus } from "./workspace-keyboard-focus";
import { attachTitlebarFieldRow, publishTitlebarRightTrack, rightTrackWidth } from "@/lib/titlebar-field";
import { SideBySideCharts, useSideBySideCommand } from "./side-by-side-charts";
import { SpeculumSourceContext } from "./speculum-source-context";
import { aspectListViewContext } from "@/lib/chart/aspect-list-context";

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type {
  ChartPalette,
  ChartRenderSnapshot,
  OverlayInfoRow,
} from "@/lib/chart/types";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import { usesLegacyAscensionalRenderer } from "@/lib/chart/chart-coordinates";
import { createParentSnapshotRefreshGate } from "@/lib/chart/astrolabe-parent-refresh";
import { fetchCachedDocumentSnapshot, getDocumentSnapshot } from "@/lib/chart/document-snapshot-cache";
import { isStepBurstActive, subscribeStepBurst } from "@/lib/chart/step-burst";
import { morinusTextFontFromTokens } from "@/lib/chart/chart-fonts";
import { hasRelationshipCornerInformation, informationDisplayChart, informationCornerClass, radixOverlayTopLeftLines } from "@/lib/chart/chart-overlay-lines";
import { CornerLines, overlayTypographyCss } from "@/components/workshell/chart-corner-lines";
import { dashboardShown, dashboardSplitsData, withDashboardView } from "@/lib/chart/dashboard-canvas";
import { useCrossGridTuneStore } from "@/stores/cross-grid-tune-store";
import { dashboardTextSize, dashboardTopLeftLines } from "@/lib/chart/dashboard-layout";
import { useMobileNavSlot } from "@/components/workshell/mobile-nav-slot";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useAstrolabeStore } from "@/stores/astrolabe-store";
import {
  readPaletteFromTheme,
  readPaletteProfileOverrides,
} from "@/lib/chart/palette";
import {
  projectWheelAuthoringStyle,
  resolveWheelOverlayMetrics,
  resolveWheelRenderStyleFromTokens,
  type WheelChartOverlayClass,
  type WheelRenderStyle,
  type WheelTypographyProfile,
  wheelTypographyProfileForTheme,
} from "@/lib/chart/wheel-render-style";
import {
  registerChartExportRenderer,
  type ChartExportRenderRequest,
} from "@/lib/chart/chart-export-registry";
import { ChartCopyControl } from "@/components/workshell/chart-copy-control";
import { renderChartSurfaceExport } from "@/lib/chart/chart-export-renderer";
import { assembleWheelGeometryPreview } from "@/lib/chart/wheel-geometry-preset";
import { useChartStyleEditorStore } from "@/stores/chart-style-editor-store";
import type { WheelVerticalAlignment } from "@/lib/chart/outer-glyph-lane";
import {
  ASTROCART_TITLEBAR_SAFE_TOP,
  createAstrocartStyleMessage,
} from "@/lib/chart/astrocart-style";
import { appSymbolFontStack, appUiFontStack, collectUiFontFaces } from "@/lib/chart/astrocart-ui-font";
import { STYLE_FONT_ASSETS_READY_EVENT } from "@/lib/style-lab/fonts";
import { useT, useTFallback, useLocale, type TFunc } from "@/lib/i18n/i18n";
import { EventChartDropOverlay } from "./event-row-drag";
import { requestVanillaToggle, useVanillaMode } from "@/components/workshell/vanilla-mode-controller";
import {
  coerceDateConvention,
  formatIsoDateDisplay,
  formatIsoDateTimeDisplay,
  parseDateDisplayInput,
  type DateConvention,
} from "@/lib/date-display";
import {
  adjacentMomentSegment,
  momentSegmentAtCaret,
  momentSegmentRange,
  textOffsetAtPointer,
  typeMomentDigit,
  WHEEL_STEP_PX,
  type MomentSegment,
} from "@/lib/date-segments";
import { resolveListFocusDatetime } from "@/lib/list-follow-policy";
import { LIST_PANE_CLASSES } from "@/lib/list-tokens";
import { cn } from "@/lib/utils";
import { UntimedUnavailableNotice, untimedUnavailableModes } from "@/lib/untimed-unavailable";

import { ChartCanvas } from "./chart-canvas";
import { ContextMenu, ContextMenuTrigger } from "@/components/ui/context-menu";
import {
  isNavbarStepUnit,
  NavigationBarMenu,
  parseStepCount,
  stepCountLabel,
  withStepCount,
  type NavbarOptionsPatch,
} from "./navbar-menu";
import { bottomPaneDocumentHead, bottomPaneShows, hostsRightPanes } from "./chart-launch-parent";
import { BOTTOM_PANE_COLUMN_CLASS, BottomPaneSash, BottomTablePane, useBottomPaneShown } from "./bottom-table-pane";
import { bottomPaneDocumentTiles, openBottomPaneTable } from "@/stores/bottom-pane-document-store";
import { useWorkspaceManifest } from "@/stores/use-workspace-manifest";
import type { GraphicEphemerisDisplayMode } from "./graph-ephemeris-view";
import { EphemerisViewControls } from "./ephemeris-view-controls";
import {
  graphicEphemerisCentreDate,
  subscribeGraphicEphemerisCentreDates,
} from "@/lib/chart/graphic-ephemeris-navigation.mjs";
import {
  AstrocartControls,
  dynamicLayerDrawsProgressions,
  dynamicLayerDrawsTransits,
  type AstrocartConfigurationChange,
  type AstrocartParanIntent,
} from "./astrocart-controls";
import { activeRightPaneModule } from "./right-pane-layout";
import {
  hideWorkspaceSidebar,
  toggleWorkspaceInspector,
  toggleWorkspaceNotes,
} from "./workspace-ui-commands";
import {
  localizedWorkspaceDocumentTitle,
  requestCloseSidebarNotes,
  useWorkspaceStore,
  type FeatureCatalogPaneState,
  type TimeLordTableId,
  type WorkspaceDocument,
} from "@/stores/workspace-store";
import { runAstrocartHereCommand } from "@/stores/astrocart-here-command";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { useDaemonWorkspaceActions } from "@/stores/daemon-workspace-adapter";
import { useThemeStore } from "@/stores/theme-store";
import { useUpdateNotificationStore } from "@/stores/update-notification-store";
import { useAstrocartMapUrl } from "@/hooks/use-astrocart-map-url";
import {
  useDraggableOverlay,
  type OverlayOffset,
} from "@/hooks/use-draggable-overlay";
import { useStyleRevision } from "@/hooks/use-style-revision";
import { EMBEDDED_MANIFEST_SHORTCUT_EVENT } from "@/shortcuts/manifest-shortcuts";
import { TitlebarOptionsMenu } from "./titlebar-options-menu";
import { BrowserAppMenu } from "./browser-menu-bar";
import {
  formatShortcutKeys,
  primaryModifierHeld,
  useAppleShortcuts,
  useShortcutModifierLabels,
} from "@/lib/shortcut-display";
import {
  RIGHT_PANE_COLLAPSE_THRESHOLD,
  SIDEBAR_STARTUP_WIDTH,
  clampRightPaneWidth,
  frameDashboardView,
  rightPaneWidthPolicy,
  useFrameLayoutStore,
  type RightPaneModuleKind,
} from "@/stores/frame-layout-store";
import {
  daemonBaseUrl,
  daemonFetch,
  fetchAstrocartViewState,
  patchOptions,
  fetchAppSplash,
  storeAstrocartViewState,
  setDefaultLocationFromMap,
  type AppSplashPayload,
  type AstrocartConfigurationPayload,
  type AstrocartMapSpec,
  type AstrocartLineMode,
  type AstrocartPdfPageFormat,
  type AstrocartPdfSelection,
  type AstrocartPdfScope,
  type AstrocartPrintAtlas,
  type AstrocartViewState,
  type AstrocartViewStateScope,
  type DaemonDocumentSummary,
  type NavbarFamily,
  type NavbarStepCounts,
  type NavbarStepUnit,
  type NavbarUnits,
  type RecentChartItem,
  type ThemeState,
  type WorkspaceManifest,
} from "@/lib/daemon/client";
import { isAbortError, isTransientDaemonFetchError } from "@/lib/abort-error";
import {
  resolveNativeShellPlatform,
  resolveShellHost,
  resolveWindowsCaptionInset,
  subscribeWindowsCaptionInset,
} from "@/lib/shell-host";
import { frameRecord, relayMapFrameRecord } from "@/lib/graphics/frame-record";
import { useMobileLayout } from "@/hooks/use-mobile-layout";
import {
  RetainedPaneVisibleContext,
  TouchPaneBackRow,
  TouchPaneRestoreBar,
  useTouchPanePresentation,
} from "./touch-pane-chrome";
import type { ImperativePanelHandle } from "react-resizable-panels";
import { SidebarListCorner } from "./sidebar-list-corner";
import { TitlebarGlyph } from "./titlebar-glyphs";
import { SidebarBandTunerHost } from "./sidebar-band-tuner";
import { useSidebarBandAttribute, useSidebarBandStore } from "@/stores/sidebar-band-store";
import type { SettingsTabId } from "./settings-dialog";
import {
  chartNavbarHoverZoneFromRect,
  setChartNavbarHoverZone,
} from "./chart-navbar-hover-zone";
import { SYMBOL_FONT_CSS, resolveSymbolFont } from "@/lib/chart/symbol-font";

/** The sash's open: the pane's document on the Speculum, as Cmd+J opens it. */
const openSpeculum = () => openBottomPaneTable("positions");

/** The bottom pane's tiles before the daemon's open list is known. */
const NO_BOTTOM_PANE_TILES: readonly string[] = [];

const AstrolabeView = dynamic(
  () => import("./astrolabe-view").then((mod) => mod.AstrolabeView),
  { loading: () => null },
);
const CalendarPrototypeView = dynamic(
  () =>
    import("./calendar-prototype-view").then(
      (mod) => mod.CalendarPrototypeView,
    ),
  { loading: () => null },
);
const AstrologSphereView = dynamic(
  () => import("./astrolog-sphere-view").then((mod) => mod.AstrologSphereView),
  { loading: () => null },
);
const MundaneChartView = dynamic(
  () => import("./mundane-chart-view").then((mod) => mod.MundaneChartView),
  { loading: () => null },
);
const DirectionsView = dynamic(
  () => import("./directions-view").then((mod) => mod.DirectionsView),
  { loading: () => null },
);
const GenericTableView = dynamic(
  () => import("./generic-table-view").then((mod) => mod.GenericTableView),
  { loading: () => null },
);
const TemporalConfluenceView = dynamic(
  () => import("./temporal-confluence-view").then((mod) => mod.TemporalConfluenceView),
  { loading: () => null },
);
const GraphEphemerisView = dynamic(
  () => import("./graph-ephemeris-view").then((mod) => mod.GraphEphemerisView),
  { loading: () => null },
);
const InspectorPanel = dynamic(
  () => import("./inspector-panel").then((mod) => mod.InspectorPanel),
  { loading: () => null },
);
const ChartStylePanel = dynamic(
  () => import("./chart-style-panel").then((mod) => mod.ChartStylePanel),
  { loading: () => null },
);
const NotesPanel = dynamic(
  () => import("./notes-panel").then((mod) => mod.NotesPanel),
  { loading: () => null },
);
const TransitSearchView = dynamic(
  () => import("./transit-search-view").then((mod) => mod.TransitSearchView),
  { loading: () => null },
);
const TransitListView = dynamic(
  () => import("./transit-list-view").then((mod) => mod.TransitListView),
  { loading: () => null },
);
const SynodicCycleListView = dynamic(
  () => import("./synodic-cycle-list-view").then((mod) => mod.SynodicCycleListView),
  { loading: () => null },
);
const ChartEventsPanel = dynamic(
  () => import("./chart-events-panel").then((mod) => mod.ChartEventsPanel),
  { ssr: false },
);

const AspectListPanel = dynamic(
  () => import("./aspect-list-panel").then((mod) => mod.AspectListPanel),
  { loading: () => null },
);
const EclipsesView = dynamic(
  () => import("./eclipses-view").then((mod) => mod.EclipsesView),
  { loading: () => null },
);
const PdPositionsView = dynamic(
  () => import("./pd-positions-view").then((mod) => mod.PdPositionsView),
  { ssr: false },
);

const TimeLordPaneView = dynamic(
  () => import("./time-lord-pane-view").then((mod) => mod.TimeLordPaneView),
  { loading: () => null },
);
const FeatureCatalogView = dynamic(
  () => import("./feature-catalog-view").then((mod) => mod.FeatureCatalogView),
  { loading: () => null },
);
const HelpView = dynamic(
  () => import("./help-dialog").then((mod) => mod.HelpView),
  { loading: () => null },
);
const LegalDocumentView = dynamic(
  () => import("./legal-document-view").then((mod) => mod.LegalDocumentView),
  { loading: () => null },
);
const WhatsNewView = dynamic(
  () => import("./whats-new-view").then((mod) => mod.WhatsNewView),
  { loading: () => null },
);

type Props = {
  dateConvention?: DateConvention;
  chart: ChartRenderSnapshot | null;
  activeDoc: WorkspaceDocument | null;
  navbar?: ModeHintRailProps | null;
  onOpenSettings?: (tab?: SettingsTabId) => void;
};

function isTimeLordTableId(value: string | null | undefined): value is TimeLordTableId {
  return (
    value === "firdaria" ||
    value === "vimshottari" ||
    value === "decennials" ||
    value === "zodiacal_releasing" ||
    value === "profections_table"
  );
}

function isMdoVisualMode(mode: string | null | undefined): boolean {
  return mode === "mdo" || mode === "mundane" || mode === "ascensional_transits";
}

function isChartBearingSurfaceDocument(doc: WorkspaceDocument | null | undefined): boolean {
  return isChartBearingSurfaceKind(doc?.kind);
}

function isAspectListQueryHostDocument(
  doc: WorkspaceDocument | null | undefined,
): doc is WorkspaceDocument {
  // Aspect List follows every live chart-session document; the exclusions
  // are view-only documents with no chart session to query.
  return isChartBearingSurfaceDocument(doc);
}

function isChartBearingSurfaceKind(kind: WorkspaceDocument["kind"] | null | undefined): boolean {
  if (!kind) return false;
  return ![
    "astrocart",
    "directions",
    "astrolabe",
    "astrolog-sphere",
    "ephemeris",
    "transit-search",
    "table",
  ].includes(kind);
}

const ASTROCART_LINE_MODES: ReadonlyArray<{ id: AstrocartLineMode }> = [
  { id: "standard" },
  { id: "geodetic_greenwich" },
  { id: "geodetic_giza" },
  { id: "local_space" },
];
const ASTROCART_GEODETIC_MODES = new Set<AstrocartLineMode>([
  "geodetic_greenwich",
  "geodetic_giza",
]);
const ASTROCART_PRIMARY_MODES = new Set<AstrocartLineMode>([
  "standard",
  ...ASTROCART_GEODETIC_MODES,
]);
function needsIndependentAstrocartOverlay(modes: readonly AstrocartLineMode[]): boolean {
  return !modes.some((mode) => ASTROCART_PRIMARY_MODES.has(mode));
}
const ASTROCART_DEFAULT_LINE_MODES: AstrocartLineMode[] = ["standard"];
const ASTROCART_REFINEMENT_DELAY_MS = 220;
const ASTROCART_ASPECT_IDS = [
  "semisextile",
  "semisquare",
  "septile",
  "sextile",
  "quintile",
  "square",
  "trine",
  "sesquisquare",
  "biquintile",
  "quincunx",
  "opposition",
] as const;
const ASTROCART_DYNAMIC_TECHNIQUE_IDS = [
  "transit",
  "secondary_progression",
  "minor_progression",
  "tertiary_progression",
  "solar_arc",
] as const;

type AstrocartGeoJsonMeta = {
  lat?: number;
  lon?: number;
  theme?: string;
  pageBg?: string;
  [key: string]: unknown;
};

type AstrocartGeoJsonPayload = {
  type: "FeatureCollection";
  features: unknown[];
  meta?: AstrocartGeoJsonMeta;
};

type AstrocartGeoJsonFeature = {
  id?: unknown;
  geometry?: unknown;
  properties?: Record<string, unknown>;
  [key: string]: unknown;
};

type AstrocartModeSpecKeys = Partial<Record<AstrocartLineMode, string>>;

type AstrocartGeometryPrecision = "preview" | "interactive" | "precise";
type AstrocartRetainedPrecision = Exclude<AstrocartGeometryPrecision, "precise">;
const ASTROCART_RETAINED_TERMINAL_PRECISION: AstrocartRetainedPrecision =
  "interactive";

type AstrocartModeCacheEntry = {
  sessionRevision: number;
  modeSpecKey: string | null;
  precision: AstrocartGeometryPrecision;
  payload: AstrocartGeoJsonPayload;
};

type AstrocartRetainedModeCacheEntry = Omit<
  AstrocartModeCacheEntry,
  "precision"
> & {
  precision: AstrocartRetainedPrecision;
};

type AstrocartModeRequest = {
  sessionRevision: number;
  modeSpecKey: string | null;
  controller: AbortController;
};

type AstrocartMetaRequest = {
  sessionRevision: number;
  configurationRevision: number;
  controller: AbortController;
};

type AstrocartEmptyModeCacheEntry = {
  sessionRevision: number;
  configurationRevision: number;
  precision: AstrocartRetainedPrecision;
  payload: AstrocartGeoJsonPayload;
};

type AstrocartPrintAtlasRequest = {
  resolve: (atlas: AstrocartPrintAtlas | null) => void;
  dataGenerationKey: string;
  timeoutId: number;
  signal: AbortSignal;
  controller: AbortController;
  abortListener: () => void;
  cancelChild: () => void;
};

type AstrocartPhysicalOverlayAccumulator = {
  featureIndex: number;
  modes: Set<AstrocartLineMode>;
  displayLineSystemByMode: Partial<Record<AstrocartLineMode, string>>;
};

async function fetchAstrocartModePayload(
  documentId: string,
  mode: AstrocartLineMode | null,
  precision: AstrocartGeometryPrecision,
  signal: AbortSignal,
): Promise<AstrocartGeoJsonPayload> {
  const params = new URLSearchParams({ modes: mode ?? "", precision });
  const response = await daemonFetch(
    `${daemonBaseUrl()}/api/workspace/document/${encodeURIComponent(documentId)}/astrocart?${params.toString()}`,
    { cache: "no-store", signal },
  );
  if (!response.ok) {
    throw new Error(`astrocart fetch failed: ${response.status}`);
  }
  const raw = await response.json() as Partial<AstrocartGeoJsonPayload>;
  return {
    type: "FeatureCollection",
    features: Array.isArray(raw.features) ? raw.features : [],
    meta: raw.meta,
  };
}

async function fetchAstrocartMovingPayload(
  documentId: string,
  modes: readonly AstrocartLineMode[],
  precision: AstrocartRetainedPrecision,
  signal: AbortSignal,
): Promise<AstrocartGeoJsonPayload> {
  const params = new URLSearchParams({
    modes: modes.join(","),
    precision,
    dynamicOnly: "true",
  });
  const response = await daemonFetch(
    `${daemonBaseUrl()}/api/workspace/document/${encodeURIComponent(documentId)}/astrocart?${params.toString()}`,
    { cache: "no-store", signal },
  );
  if (!response.ok) throw new Error(`astrocart moving fetch failed: ${response.status}`);
  const raw = await response.json() as Partial<AstrocartGeoJsonPayload>;
  return {
    type: "FeatureCollection",
    features: Array.isArray(raw.features) ? raw.features : [],
    meta: raw.meta,
  };
}

function astrocartFeatureProperties(
  feature: unknown,
): Record<string, unknown> | null {
  if (typeof feature !== "object" || feature == null || Array.isArray(feature)) {
    return null;
  }
  const properties = (feature as AstrocartGeoJsonFeature).properties;
  if (
    typeof properties !== "object" ||
    properties == null ||
    Array.isArray(properties)
  ) {
    return null;
  }
  return properties;
}

function astrocartPropertyText(
  properties: Record<string, unknown>,
  key: string,
): string {
  const value = properties[key];
  return typeof value === "string" ? value : "";
}

function isAstrocartMovingFeature(feature: unknown): boolean {
  const properties = astrocartFeatureProperties(feature);
  return properties != null &&
    astrocartPropertyText(properties, "astrocart_technique").length > 0;
}

function appendUniqueAstrocartStrings(target: string[], value: unknown): void {
  const values = Array.isArray(value) ? value : [value];
  for (const candidate of values) {
    if (
      typeof candidate === "string" &&
      candidate.length > 0 &&
      !target.includes(candidate)
    ) {
      target.push(candidate);
    }
  }
}

function astrocartDisplayLineSystemForMode(
  properties: Record<string, unknown>,
  mode: AstrocartLineMode,
  meta?: AstrocartGeoJsonMeta,
): string {
  const explicitByMode = properties.display_line_system_by_mode;
  if (
    typeof explicitByMode === "object" &&
    explicitByMode != null &&
    !Array.isArray(explicitByMode)
  ) {
    const explicit = (explicitByMode as Record<string, unknown>)[mode];
    if (typeof explicit === "string" && explicit.length > 0) return explicit;
  }
  return (
    astrocartPropertyText(properties, "display_line_system") ||
    (typeof meta?.lineSystem === "string" ? meta.lineSystem : "")
  );
}

function astrocartPhysicalOverlayIdentity(
  feature: unknown,
  mode: AstrocartLineMode,
): string | null {
  const properties = astrocartFeatureProperties(feature);
  if (!properties) return null;
  const kind = astrocartPropertyText(properties, "kind").toUpperCase();
  if (kind !== "PARAN" && kind !== "ZENITH") return null;
  if (!ASTROCART_PRIMARY_MODES.has(mode)) return null;

  const layer = astrocartPropertyText(properties, "astrocart_layer") || "natal";
  const layerId =
    astrocartPropertyText(properties, "astrocart_layer_id") || layer;
  const technique = astrocartPropertyText(properties, "astrocart_technique");
  const cursor = astrocartPropertyText(properties, "astrocart_cursor_iso");
  let semantic: string | string[][];
  if (kind === "ZENITH") {
    const point = astrocartPropertyText(properties, "point");
    if (!point) return null;
    semantic = point;
  } else {
    const endpoints = [
      [
        astrocartPropertyText(properties, "a_point"),
        astrocartPropertyText(properties, "a_angle"),
      ],
      [
        astrocartPropertyText(properties, "b_point"),
        astrocartPropertyText(properties, "b_angle"),
      ],
    ];
    if (endpoints.some(([point, angle]) => !point || !angle)) return null;
    semantic = endpoints.sort((left, right) => (
      left[0].localeCompare(right[0]) || left[1].localeCompare(right[1])
    ));
  }

  const geometry = (feature as AstrocartGeoJsonFeature).geometry;
  if (geometry == null) return null;
  try {
    return JSON.stringify([
      layerId,
      layer,
      technique,
      cursor,
      kind,
      semantic,
      geometry,
    ]);
  } catch {
    return null;
  }
}

function astrocartModeSpecKey(
  modeSpecKeys: AstrocartModeSpecKeys,
  mode: AstrocartLineMode,
): string | null {
  const value = modeSpecKeys[mode];
  return typeof value === "string" && value.length > 0 ? value : null;
}

/** Mode cache identity the daemon stamped on a payload: `modeSpecKey` for a
 * single-mode response, or the per-mode `modeSpecKeys` map of a composite. */
function astrocartPayloadModeSpecKey(
  payload: AstrocartGeoJsonPayload,
  mode: AstrocartLineMode,
): string | null {
  const meta = payload.meta;
  if (!meta) return null;
  const composite = meta.modeSpecKeys;
  if (composite && typeof composite === "object" && !Array.isArray(composite)) {
    const value = (composite as Record<string, unknown>)[mode];
    if (typeof value === "string" && value.length > 0) return value;
  }
  const single = meta.modeSpecKey;
  return typeof single === "string" && single.length > 0 && meta.mode === mode
    ? single
    : null;
}

function composeAstrocartModePayload(
  modes: AstrocartLineMode[],
  sessionRevision: number,
  modeSpecKeys: AstrocartModeSpecKeys,
  cache: ReadonlyMap<AstrocartLineMode, AstrocartModeCacheEntry>,
  fallbackMeta?: AstrocartGeoJsonMeta,
  canonicalSpec?: Pick<
    AstrocartConfigurationPayload,
    "spec" | "specKey" | "specRevision" | "cacheKey"
  > | null,
  emptyModePayload?: AstrocartGeoJsonPayload,
): { payload: AstrocartGeoJsonPayload; complete: boolean } {
  const orderedModes = normalizeAstrocartLineModes(modes);
  const features: unknown[] = [];
  const physicalOverlays = new Map<string, AstrocartPhysicalOverlayAccumulator>();
  let meta = { ...(fallbackMeta ?? {}) };
  let complete = true;
  if (needsIndependentAstrocartOverlay(orderedModes) && emptyModePayload) {
    features.push(...emptyModePayload.features);
    meta = { ...meta, ...(emptyModePayload.meta ?? {}) };
  }
  for (const mode of orderedModes) {
    const entry = cache.get(mode);
    const expectedModeSpecKey = astrocartModeSpecKey(modeSpecKeys, mode);
    if (
      !entry ||
      entry.sessionRevision !== sessionRevision ||
      (
        expectedModeSpecKey != null &&
        entry.modeSpecKey !== expectedModeSpecKey
      )
    ) {
      complete = false;
      continue;
    }
    for (const feature of entry.payload.features) {
      const identity = astrocartPhysicalOverlayIdentity(feature, mode);
      if (identity == null) {
        features.push(feature);
        continue;
      }
      const existing = physicalOverlays.get(identity);
      if (existing) {
        existing.modes.add(mode);
        const properties = astrocartFeatureProperties(
          features[existing.featureIndex],
        );
        const incomingProperties = astrocartFeatureProperties(feature);
        if (properties && incomingProperties) {
          const incomingDisplaySystem = astrocartDisplayLineSystemForMode(
            incomingProperties,
            mode,
            entry.payload.meta,
          );
          if (incomingDisplaySystem) {
            existing.displayLineSystemByMode[mode] = incomingDisplaySystem;
          }
          properties.astrocart_modes = orderedModes.filter(
            (candidate) => existing.modes.has(candidate),
          );
          const displayLineSystems: string[] = [];
          const displayLineSystemByMode: Record<string, string> = {};
          for (const candidate of orderedModes) {
            const system = existing.displayLineSystemByMode[candidate];
            if (!existing.modes.has(candidate) || !system) continue;
            displayLineSystemByMode[candidate] = system;
            appendUniqueAstrocartStrings(displayLineSystems, system);
          }
          if (displayLineSystems.length > 0) {
            properties.display_line_systems = displayLineSystems;
            properties.display_line_system_by_mode = displayLineSystemByMode;
          }
        }
        continue;
      }

      const properties = astrocartFeatureProperties(feature);
      const featureCopy: AstrocartGeoJsonFeature = {
        ...(feature as AstrocartGeoJsonFeature),
        properties: { ...(properties ?? {}) },
      };
      features.push(featureCopy);
      const displayLineSystem = astrocartDisplayLineSystemForMode(
        featureCopy.properties ?? {},
        mode,
        entry.payload.meta,
      );
      physicalOverlays.set(identity, {
        featureIndex: features.length - 1,
        modes: new Set([mode]),
        displayLineSystemByMode: displayLineSystem
          ? { [mode]: displayLineSystem }
          : {},
      });
    }
    meta = { ...meta, ...(entry.payload.meta ?? {}) };
  }
  meta = {
    ...meta,
    composite: true,
    modes: [...orderedModes],
    localSpaceAdditive: orderedModes.includes("local_space"),
  };
  if (canonicalSpec) {
    meta = {
      ...meta,
      specKey: canonicalSpec.specKey,
      specRevision: canonicalSpec.specRevision,
      cacheKey: canonicalSpec.cacheKey,
      coordinateSystem: canonicalSpec.spec.coordinateSystem,
    };
  }
  return {
    payload: { type: "FeatureCollection", features, meta },
    complete,
  };
}

function normalizeAstrocartLineModes(value: unknown): AstrocartLineMode[] {
  if (!Array.isArray(value)) return [...ASTROCART_DEFAULT_LINE_MODES];
  const requested = new Set(value.filter(
    (mode): mode is AstrocartLineMode => ASTROCART_LINE_MODES.some((item) => item.id === mode),
  ));
  return ASTROCART_LINE_MODES.map((item) => item.id).filter((mode) => requested.has(mode));
}

function toggleAstrocartLineMode(
  current: AstrocartLineMode[],
  mode: AstrocartLineMode,
  allowPrimaryOverlay: boolean,
): AstrocartLineMode[] {
  const next = new Set(current);
  if (next.has(mode)) {
    next.delete(mode);
  } else {
    if (mode !== "local_space" && !allowPrimaryOverlay) {
      for (const primaryMode of ASTROCART_PRIMARY_MODES) next.delete(primaryMode);
    }
    next.add(mode);
  }
  return ASTROCART_LINE_MODES.map((item) => item.id).filter((item) => next.has(item));
}

/**
 * Workspace shell — header + chart canvas + corner labels + (optional) inspector.
 * Chart fetch lifecycle is owned by HomeClient; this shell keeps the scene/pane
 * tree stable so activation updates the relevant leaf instead of remounting the
 * whole workspace.
 */
export function WorkspaceContent({ chart, activeDoc, navbar, onOpenSettings, dateConvention }: Props) {
  // The header is now the global UnifiedTitleBar (rendered once by HomeClient,
  // spanning sidebar + content); the content surface only renders the chart.
  return (
    <OpenSettingsContext.Provider value={onOpenSettings}>
      <SurfaceArea dateConvention={dateConvention} chart={chart} activeDoc={activeDoc} navbar={navbar} onOpenSettings={onOpenSettings} />
    </OpenSettingsContext.Provider>
  );
}

/** Opens Settings on a tab, for surfaces deep in the chart area (the bottom
 * table pane's Asteroids settings glyph). */
const OpenSettingsContext = React.createContext<((tab?: SettingsTabId) => void) | undefined>(undefined);

function SurfaceArea({
  dateConvention = "current",
  chart,
  activeDoc,
  navbar,
  onOpenSettings,
}: Props) {
  const t = useT();
  const daemonDocuments = useDaemonWorkspaceStore((state) => state.documents);
  const [retainedAstrocartIds, setRetainedAstrocartIds] = React.useState<string[]>([]);
  const activeAstrocartId = activeDoc?.kind === "astrocart"
    ? activeDoc.id
    : daemonDocuments.find((document) =>
        document.documentId === activeDoc?.parentDocumentId &&
        document.launcherKind === "astrocart"
      )?.documentId ?? null;
  React.useEffect(() => {
    const openIds = new Set(
      daemonDocuments
        .filter((document) => document.launcherKind === "astrocart")
        .map((document) => document.documentId),
    );
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setRetainedAstrocartIds((current) => {
        const next = current.filter(
          (documentId) => openIds.has(documentId) && documentId !== activeAstrocartId,
        );
        if (activeAstrocartId && openIds.has(activeAstrocartId)) next.push(activeAstrocartId);
        // Keep recent maps warm without eagerly allocating one WebGL context and
        // two line calculations for every restored astrocart tab.
        const bounded = next.slice(-3);
        return bounded.length === current.length && bounded.every((id, index) => id === current[index])
          ? current
          : bounded;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [activeAstrocartId, daemonDocuments]);
  const mountedAstrocartIds = React.useMemo(() => {
    const ids = new Set(retainedAstrocartIds);
    if (activeAstrocartId) ids.add(activeAstrocartId);
    return ids;
  }, [activeAstrocartId, retainedAstrocartIds]);
  const astrocartDocuments = React.useMemo(
    () => daemonDocuments.filter(
      (document) => document.launcherKind === "astrocart" && mountedAstrocartIds.has(document.documentId),
    ),
    [daemonDocuments, mountedAstrocartIds],
  );

  return (
    <div className="relative flex min-h-0 flex-1">
      {astrocartDocuments.map((document) => {
        const active = document.documentId === activeAstrocartId;
        return (
          <div
            key={document.documentId}
            className={cn(
              "absolute inset-0 min-h-0",
              active ? "z-10 flex" : "pointer-events-none hidden",
            )}
            aria-hidden={!active}
          >
            <AstrocartSurface
              chartTitle={(astrocartTitleParts(daemonDocuments, document.documentId, dateConvention, t) ?? [document.sourceName])
                .map((part) => typeof part === "string" ? part : part.text).join(" · ")}
              documentId={document.documentId}
              parentDocumentId={document.parentDocumentId}
              active={active}
              layerDocumentIds={daemonDocuments
                .filter((child) => child.parentDocumentId === document.documentId &&
                  ["transits", "secondary", "minor", "tertiary", "solar_arc"].includes(
                    child.featureKind ?? "",
                  ))
                .map((child) => child.documentId)}
              selectedLayerDocumentId={activeDoc?.parentDocumentId === document.documentId
                ? activeDoc.id : null}
              navbar={active && activeDoc?.parentDocumentId === document.documentId
                ? navbar : null}
              eclipseEvent={document.eclipseEvent ?? null}
            />
          </div>
        );
      })}
      {activeAstrocartId == null ? (
        <ActiveSurfaceArea chart={chart} activeDoc={activeDoc} navbar={navbar} onOpenSettings={onOpenSettings} />
      ) : null}
    </div>
  );
}

function ActiveSurfaceArea({
  chart,
  activeDoc,
  navbar,
  onOpenSettings,
}: Props) {
  const astrolabe = useAstrolabeChartInputs(activeDoc?.kind === "astrolabe" ? activeDoc : null);
  if (chart?.sideBySide?.enabled && activeDoc &&
      [chart.sideBySide.leftDocumentId, chart.sideBySide.rightDocumentId].includes(activeDoc.id)) {
    return <ChartArea chart={chart} activeDoc={activeDoc} navbar={navbar} />;
  }
  if (activeDoc?.kind === "directions") {
    return (
      <WorkspaceDocumentSurface>
        <DirectionsView
          key={activeDoc.id}
          sourceName={activeDoc.sourceName}
          source={activeDoc.fpath}
          documentId={activeDoc.id}
          cursorDocumentId={activeDoc.parentDocumentId ?? activeDoc.id}
          focusDatetime={activeDoc.displayDatetime}
          customSignificator={activeDoc.directionsCustomSignificator ?? null}
          initialPrimaryDirection={activeDoc.directionsDefaultDirection ?? undefined}
        />
      </WorkspaceDocumentSurface>
    );
  }
  if (activeDoc?.kind === "astrolabe") {
    // ChartArea stays at the same tree position as every other chart surface,
    // so the wheel chrome and retained right panes survive a switch.
    return (
      <ChartArea
        chart={astrolabe.inspectorChart}
        activeDoc={activeDoc}
        navbar={astrolabe.chartTime && navbar ? {
          ...navbar,
          // Chart time: the bar steps the Astrolabe's own cursor and shows it.
          chartCursorDatetime: astrolabe.chartCursorDatetime ?? navbar.chartCursorDatetime,
        } : navbar}
        keyboardFocusTarget={astrolabe.keyboardFocusTarget}
        surface={(
          <AstrolabeView
            key={activeDoc.id}
            onKeyboardFocusTarget={astrolabe.setKeyboardFocusTarget}
            documentId={activeDoc.id}
            inspectorDocumentId={astrolabe.inspectorDocumentId}
            inspectorChart={astrolabe.inspectorChart}
            sourceName={activeDoc.sourceName}
            source={activeDoc.fpath}
          />
        )}
      />
    );
  }
  if (activeDoc?.kind === "astrolog-sphere") {
    return (
      <AstrologSphereView
        key={activeDoc.id}
        documentId={activeDoc.id}
        sourceName={activeDoc.sourceName}
        source={activeDoc.fpath}
      />
    );
  }
  if (activeDoc?.kind === "ephemeris") {
    return (
      <GraphicEphemerisArea
        chart={chart}
        activeDoc={activeDoc}
        navbar={navbar}
      />
    );
  }
  if (activeDoc?.kind === "transit-search") {
    return (
      <WorkspaceDocumentSurface>
        <TransitSearchView
          key={activeDoc.id}
          documentId={activeDoc.id}
          sourceName={activeDoc.sourceName}
        />
      </WorkspaceDocumentSurface>
    );
  }
  if (activeDoc?.kind === "table" && isTimeLordTableId(activeDoc.tableId)) {
    return (
      <WorkspaceDocumentSurface>
        <TimeLordPaneView
          key={activeDoc.id}
          documentId={activeDoc.id}
          parentDocumentId={activeDoc.parentDocumentId}
          tableId={activeDoc.tableId}
          sourceName={activeDoc.sourceName}
        />
      </WorkspaceDocumentSurface>
    );
  }
  if (activeDoc?.kind === "table" && activeDoc.tableId === "eclipses") {
    return (
      <WorkspaceDocumentSurface>
        <EclipsesView
          key={activeDoc.id}
          documentId={activeDoc.id}
          parentDocumentId={activeDoc.parentDocumentId}
          sourceName={activeDoc.sourceName}
        />
      </WorkspaceDocumentSurface>
    );
  }
  if (activeDoc?.kind === "table" && activeDoc.tableId === "synodic_cycles") {
    return (
      <WorkspaceDocumentSurface>
        <SynodicCycleListView
          key={activeDoc.id}
          documentId={activeDoc.id}
          parentDocumentId={activeDoc.parentDocumentId}
          sourceName={activeDoc.sourceName}
        />
      </WorkspaceDocumentSurface>
    );
  }
  if (activeDoc?.kind === "table" && activeDoc.tableId === "temporal_confluence") {
    return (
      <WorkspaceDocumentSurface>
        <TemporalConfluenceView
          key={activeDoc.id}
          documentId={activeDoc.id}
          parentDocumentId={activeDoc.parentDocumentId}
          sourceName={activeDoc.sourceName}
          focusDatetime={activeDoc.displayDatetime}
        />
      </WorkspaceDocumentSurface>
    );
  }
  if (activeDoc?.kind === "table" && activeDoc.tableId) {
    return (
      <WorkspaceDocumentSurface>
        <GenericTableView
          key={activeDoc.id}
          documentId={activeDoc.id}
          parentDocumentId={activeDoc.parentDocumentId}
          tableId={activeDoc.tableId}
          onOpenAsteroidSettings={onOpenSettings ? () => onOpenSettings("asteroids") : undefined}
        />
      </WorkspaceDocumentSurface>
    );
  }
  if (
    activeDoc &&
    isChartBearingSurfaceDocument(activeDoc) &&
    isMdoVisualMode(activeDoc.chartVisualMode) && usesLegacyAscensionalRenderer(chart)
  ) {
    return (
      <ChartArea
        chart={chart}
        activeDoc={activeDoc}
        navbar={navbar}
        surface={
          <MundaneChartView
            key={`${activeDoc.id}:${activeDoc.chartVisualMode}`}
            documentId={activeDoc.id}
            parentDocumentId={activeDoc.parentDocumentId}
            sourceName={activeDoc.sourceName}
            source={activeDoc.fpath}
            refreshKey={activeDoc.displayDatetime ?? activeDoc.chartVisualMode}
            renderSnapshot={chart}
            snapshotData={chart?.mundaneChart}
          />
        }
      />
    );
  }
  return (
    <ChartArea chart={chart} activeDoc={activeDoc} navbar={navbar} />
  );
}

/** The Astrolabe's inspector chart and keyboard focus target: in chart time
 * its own chart at its own cursor, in primary-direction time its radix. */
function useAstrolabeChartInputs(activeDoc: WorkspaceDocument | null) {
  const chartTime = React.useSyncExternalStore(
    subscribeAstrolabeChartTime,
    () => Boolean(activeDoc && astrolabeFollowsChartTime(activeDoc.id)),
    () => false,
  );
  const inspectorDocumentId = activeDoc
    ? chartTime ? activeDoc.id : activeDoc.parentDocumentId ?? activeDoc.id
    : null;
  const [keyboardFocusTarget, setKeyboardFocusTarget] = React.useState<HTMLDivElement | null>(null);
  const [fetched, setFetched] = React.useState<{ documentId: string; chart: ChartRenderSnapshot | null; seq: number } | null>(null);
  // The cursor from the inspector document's step echoes (no fetch), so the
  // navbar moment moves per step while the snapshot waits for the burst's
  // completion edge.
  const [stepCursor, setStepCursor] = React.useState<{ documentId: string; displayDatetime: string | null; seq: number } | null>(null);
  React.useEffect(() => {
    if (!inspectorDocumentId) return;
    let active = true;
    const refresh = () => {
      const seq = useDaemonWorkspaceStore.getState().lastSessionChange?.seq ?? 0;
      void fetchCachedDocumentSnapshot(inspectorDocumentId)
        .then((snapshot) => { if (active) setFetched({ documentId: inspectorDocumentId, chart: snapshot, seq }); })
        .catch((error) => { if (active) console.error("[astrolabe:inspector-chart]", error); });
    };
    const gate = createParentSnapshotRefreshGate(inspectorDocumentId, refresh, isStepBurstActive, (displayDatetime) => {
      const seq = useDaemonWorkspaceStore.getState().lastSessionChange?.seq ?? 0;
      setStepCursor({ documentId: inspectorDocumentId, displayDatetime, seq });
    });
    refresh();
    const unsubscribeStore = useDaemonWorkspaceStore.subscribe((state, previous) => {
      const change = state.lastSessionChange;
      if (change && change !== previous.lastSessionChange) gate.sessionChange(change);
    });
    const unsubscribeBurst = subscribeStepBurst(() => gate.burstChange(isStepBurstActive()));
    return () => { active = false; unsubscribeStore(); unsubscribeBurst(); };
  }, [inspectorDocumentId]);
  const inspectorChart = !inspectorDocumentId
    ? null
    : fetched?.documentId === inspectorDocumentId
      ? fetched.chart
      : getDocumentSnapshot(inspectorDocumentId) ?? null;
  const chartCursorDatetime = stepCursor?.documentId === inspectorDocumentId
    && (fetched?.documentId !== inspectorDocumentId || stepCursor.seq > fetched.seq)
    ? stepCursor.displayDatetime
    : inspectorChart?.document?.displayDatetime ?? null;
  return {
    inspectorDocumentId: inspectorDocumentId ?? "", inspectorChart, chartCursorDatetime, keyboardFocusTarget,
    setKeyboardFocusTarget, chartTime,
  };
}

export function graphicEphemerisModeButtonLabelKey(
  mode: GraphicEphemerisDisplayMode,
): "ephem.modeLonDecl" | "ephem.modeDeclLon" {
  return mode === "longitude" ? "ephem.modeLonDecl" : "ephem.modeDeclLon";
}

function GraphicEphemerisArea({
  chart,
  activeDoc,
  navbar,
}: {
  chart: ChartRenderSnapshot | null;
  activeDoc: WorkspaceDocument;
  navbar?: ModeHintRailProps | null;
}) {
  const t = useT();
  const [displayMode, setDisplayMode] = React.useState<
    GraphicEphemerisDisplayMode | null
  >(null);
  const displayModeToggleRef = React.useRef<(() => void) | null>(null);
  const handleDisplayModeChange = React.useCallback(
    (next: GraphicEphemerisDisplayMode) => {
      setDisplayMode(next);
    },
    [],
  );
  const registerDisplayModeToggle = React.useCallback((toggle: () => void) => {
    displayModeToggleRef.current = toggle;
    return () => {
      if (displayModeToggleRef.current === toggle) {
        displayModeToggleRef.current = null;
      }
    };
  }, []);
  const requestAlternateDisplayMode = React.useCallback(() => {
    displayModeToggleRef.current?.();
  }, []);
  const modeButtonLabel = displayMode
    ? t(graphicEphemerisModeButtonLabelKey(displayMode))
    : null;
  // The navbar lives in the plate's header row beside Birth/Current (the
  // events timeline took the room under the plate), always shown there.
  const [navbarSlot, setNavbarSlot] = React.useState<HTMLElement | null>(null);
  const ephemerisNavbar: ModeHintRailProps | null | undefined = navbar
    ? {
        ...navbar,
        visible: true,
        autoHideMs: 0,
        slot: navbarSlot,
        modeHintLabel: modeButtonLabel,
        modeHintTitle: displayMode
          ? t(displayMode === "longitude" ? "ephem.switchToDeclination" : "ephem.switchToLongitude")
          : null,
        onToggleModeHint: displayMode ? requestAlternateDisplayMode : undefined,
      }
    : navbar;

  return (
    <ChartArea
      chart={chart}
      activeDoc={activeDoc}
      navbar={ephemerisNavbar}
      surface={
        <GraphEphemerisView
          key={activeDoc.id}
          documentId={activeDoc.id}
          registerDisplayModeToggle={registerDisplayModeToggle}
          onDisplayModeChange={handleDisplayModeChange}
          navbarSlotRef={setNavbarSlot}
        />
      }
    />
  );
}

function WorkspaceDocumentSurface({ children }: { children: React.ReactNode }) {
  return (
    <div
      data-aries-surface="canvas"
      className="relative box-border flex h-full w-full min-h-0 min-w-0 flex-1 pt-[var(--titlebar-h)] [&>*]:min-w-0 [&>*]:bg-transparent"
    >
      {children}
    </div>
  );
}

/**
 * Branded splash for an empty workspace — the web port of wx drawSplash
 * (morin.py:21558) / CentralChartHost._paint_splash (workspace_shell.py:4831).
 * The empty workspace shows the splash artwork, the "ARIES" wordmark, and the info lines
 * (mtexts 'FreeSoft' / 'Description') centred in the chart pane whenever no
 * chart is open (e.g. after closing the last document). This mirrors that
 * behaviour instead of the bare "No chart open" text.
 */
function EmptyWorkspace() {
  const t = useT();
  const deferredUpdate = useUpdateNotificationStore((state) => state.deferred);
  const requestUpdateOffer = useUpdateNotificationStore((state) => state.requestOffer);
  const [splash, setSplash] = React.useState<AppSplashPayload>({
    title: "ARIES",
    subtitle: "Aries dev",
    infoLines: [
      "Open Source Software",
      "An easy to use, highly accurate astrology program.",
      "Swiss Ephemeris Version:",
    ],
    supportUrl: "https://buymeacoffee.com/primum.mobile",
    supportText: "Support the Development of Aries",
  });
  const daemonConnection = useDaemonWorkspaceStore((state) => state.connection);

  React.useEffect(() => {
    if (daemonConnection !== "open") return;
    const controller = new AbortController();
    fetchAppSplash(controller.signal)
      .then((payload) => setSplash(payload))
      .catch((error) => {
        if (isTransientDaemonFetchError(error)) return;
        if (!controller.signal.aborted) {
          console.error("[app-splash]", error);
        }
      });
    return () => controller.abort();
  }, [daemonConnection]);

  const handleSupportClick = React.useCallback(
    async (event: React.MouseEvent<HTMLAnchorElement>) => {
      event.preventDefault();
      const shellHost = resolveShellHost();
      try {
        await shellHost.openExternal(splash.supportUrl);
      } catch (error) {
        console.error("[app-splash-support]", error);
        window.open(splash.supportUrl, "_blank", "noopener,noreferrer");
      }
    },
    [splash.supportUrl],
  );

  return (
    <div className="relative flex h-full w-full flex-1 min-h-0 items-center justify-center bg-transparent">
      <div className="flex flex-col items-center px-8 text-center text-[color:var(--aries-text-primary)]">
        <div
          aria-hidden="true"
          className="mb-[10px] shrink-0 select-none"
          style={{
            width: "min(40vh, 335px)",
            height: "min(40vh, 335px)",
            backgroundColor: "var(--aries-text-primary)",
            WebkitMaskImage: 'url("/aries-splash-chart-only.svg")',
            maskImage: 'url("/aries-splash-chart-only.svg")',
            WebkitMaskRepeat: "no-repeat",
            maskRepeat: "no-repeat",
            WebkitMaskPosition: "center",
            maskPosition: "center",
            WebkitMaskSize: "contain",
            maskSize: "contain",
          }}
        />
        {/* "ARIES" wordmark — wx shears the A 19deg from its lower edge, then
            positions RIES from measured text width plus a small kern. */}
        <div
          className="whitespace-nowrap text-[26px] font-normal leading-none tracking-normal"
          aria-label={splash.title}
        >
          <span aria-hidden className="inline-block origin-bottom-left skew-x-[-19deg]">
            {splash.title.slice(0, 1)}
          </span>
          <span aria-hidden className="ml-[0.18em]">
            {splash.title.slice(1)}
          </span>
        </div>
        <div className="aries-splash-text mt-[5px] text-[length:var(--aries-font-size-reading)]">{splash.subtitle}</div>
        {/* Info lines — faithful to wx's mtexts 'FreeSoft' + 'Description'. */}
        <div className="aries-splash-text mt-[10px] flex flex-col text-[length:var(--aries-font-size-micro)] text-[color:var(--aries-text-muted)]">
          {splash.infoLines.map((line, index) => (
            <span key={`${index}:${line}`}>{line}</span>
          ))}
        </div>
        <a
          href={splash.supportUrl}
          onClick={handleSupportClick}
          className="aries-splash-text mt-[10px] inline-flex items-center gap-1 text-[length:var(--aries-font-size-micro)] text-[color:var(--aries-text-muted)] opacity-80 hover:underline"
        >
          <Coffee aria-hidden className="size-3" strokeWidth={1.6} />
          {splash.supportText}
        </a>
        {deferredUpdate ? (
          <button
            type="button"
            className="mt-[var(--aries-pane-title-gap)] inline-flex h-[var(--aries-control-height-small)] items-center gap-[var(--aries-control-gap)] rounded-[var(--aries-radius-control)] border border-border/70 bg-muted/40 px-[var(--aries-control-padding-x)] text-[length:var(--aries-font-size-section)] text-foreground hover:bg-muted/70"
            onClick={requestUpdateOffer}
          >
            <Bell aria-hidden className="size-[var(--aries-control-icon-size)]" />
            {t("license.splashUpdateAvailable", { version: deferredUpdate.version })}
          </button>
        ) : null}
      </div>
    </div>
  );
}

const AstrocartSurface = React.memo(function AstrocartSurface({
  chartTitle,
  documentId,
  parentDocumentId,
  active,
  layerDocumentIds,
  selectedLayerDocumentId,
  navbar,
  eclipseEvent,
}: {
  chartTitle: string;
  documentId: string;
  parentDocumentId: string | null;
  active: boolean;
  layerDocumentIds: string[];
  selectedLayerDocumentId: string | null;
  navbar?: ModeHintRailProps | null;
  // Solar-eclipse shadow-path overlay request, set when the doc was opened
  // via "Show Eclipse Path on Map" (wx morin.show_eclipse_path_on_map ->
  // AstrocartPanel.set_eclipse_event, morin.py:16211-16227 /
  // astrocartframe.py:326-342).
  eclipseEvent?: { jdUt: number; retflag: number } | null;
}) {
  // Loads Res/astrocart/map.html from the daemon (same origin so the
  // Morinus.ttf @font-face resolves cleanly via /Res/Morinus.ttf). On
  // iframe load: fetch ACG GeoJSON through the workspace document route and
  // push it + recenter the map on the birthplace via the postMessage bridge
  // baked into map.html (window.addEventListener('message', …)).
  const t = useT();
  const tf = useTFallback();
  const sidebarBand = useSidebarBandAttribute();
  // A retained hidden map must not re-render for every active chart time step.
  // On reactivation the selector immediately exposes the latest event and the
  // existing sequence/relevance logic performs one coherent refresh.
  const lastSessionChange = useDaemonWorkspaceStore((state) =>
    active ? state.lastSessionChange : null,
  );
  const lastOptionsChange = useDaemonWorkspaceStore((state) =>
    active ? state.lastOptionsChange : null,
  );
  const iframeRef = React.useRef<HTMLIFrameElement>(null);
  const navbarRef = React.useRef(navbar);
  React.useLayoutEffect(() => {
    navbarRef.current = navbar;
  }, [navbar]);
  const printAtlasRequestSequenceRef = React.useRef(0);
  const printAtlasRequestsRef =
    React.useRef(new Map<string, AstrocartPrintAtlasRequest>());
  const latestViewStateRef = React.useRef<AstrocartViewState | null>(null);
  const locale = useLocale();
  const [rulerEnabled, setRulerEnabled] = React.useState(false);
  const [distanceUnits, setDistanceUnits] = React.useState<"metric" | "miles">("metric");
  const [distanceUnitsFailed, setDistanceUnitsFailed] = React.useState(false);
  const distanceSaveRef = React.useRef<Promise<void>>(Promise.resolve());
  const viewStateIntentRevisionRef = React.useRef(0);
  const mapHostActiveRef = React.useRef(active);
  const saveViewStateTimerRefs = React.useRef<
    Record<AstrocartViewStateScope, number | null>
  >({
    camera: null,
    global: null,
    all: null,
  });
  const paranIntentSequenceRef = React.useRef(0);
  const configurationActivationGenerationRef = React.useRef(0);
  const completedEclipseKeyRef = React.useRef<string | null>(null);
  const completedAsterismKeyRef = React.useRef<string | null>(null);
  const asterismDataCacheRef = React.useRef<{
    documentId: string;
    sessionRevision: number;
    referenceGeometryRevision: number;
    payload: unknown;
  } | null>(null);
  const completedDisplayStyleKeyRef = React.useRef<string | null>(null);
  const completedDirectThemeKeyRef = React.useRef<string | null>(null);
  const latestDisplayStyleRef = React.useRef<unknown>(null);
  const displayStyleRequestRef = React.useRef<AbortController | null>(null);
  const handledSessionChangeSeqRef = React.useRef(lastSessionChange?.seq ?? 0);
  const linkedDocumentsKey = layerDocumentIds.join(":");
  const pendingSessionRefreshRef = React.useRef(false);
  const handledOptionsChangeSeqRef = React.useRef(lastOptionsChange?.seq ?? 0);
  const activeLineModesRef = React.useRef<AstrocartLineMode[]>(ASTROCART_DEFAULT_LINE_MODES);
  const modeSpecKeysRef = React.useRef<AstrocartModeSpecKeys>({});
  const activeDataContextRef = React.useRef<{
    dataGenerationKey: string;
    lineModes: AstrocartLineMode[];
    modeSpecKeys: AstrocartModeSpecKeys;
    sessionRevision: number;
    configurationRevision: number;
  } | null>(null);
  const modeDataCacheRef = React.useRef(
    new Map<AstrocartLineMode, AstrocartRetainedModeCacheEntry>(),
  );
  const modeDataRequestsRef = React.useRef(new Map<AstrocartLineMode, AstrocartModeRequest>());
  const astrocartMetaCacheRef = React.useRef<{
    sessionRevision: number;
    configurationRevision: number;
    meta: AstrocartGeoJsonMeta;
  } | null>(null);
  const emptyModeDataCacheRef =
    React.useRef<AstrocartEmptyModeCacheEntry | null>(null);
  const emptyMetaRequestRef = React.useRef<AstrocartMetaRequest | null>(null);
  const movingLayerRequestRef = React.useRef<AbortController | null>(null);
  const modeDataDocumentRef = React.useRef(documentId);
  const lastRenderedDataGenerationRef = React.useRef<string | null>(null);
  const lastRenderedDataSignatureRef = React.useRef<string | null>(null);
  const canonicalAstrocartSpecRef = React.useRef<AstrocartMapSpec | null>(null);
  const lastCanonicalAstrocartSpecKeyRef = React.useRef<string | null>(null);
  const astrocartConfigurationRef =
    React.useRef<AstrocartConfigurationPayload | null>(null);
  const lastVisibilitySignatureRef = React.useRef<string | null>(null);
  const lastUiLabelsSignatureRef = React.useRef<string | null>(null);
  const initialCenterAppliedRef = React.useRef(false);
  const [readyUrl, setReadyUrl] = React.useState<string | null>(null);
  const [presentedMapUrl, setPresentedMapUrl] = React.useState<string | null>(null);
  const [iframeLoadRevision, setIframeLoadRevision] = React.useState(0);
  const [linesPushedFor, setLinesPushedFor] = React.useState<string | null>(null);
  const [sessionRevision, setSessionRevision] = React.useState(0);
  const [configurationRevision, setConfigurationRevision] = React.useState(0);
  const [displayStyleRevision, setDisplayStyleRevision] = React.useState(1);
  const [astrocartLabelRevision, setAstrocartLabelRevision] = React.useState(0);
  const [paranIntent, setParanIntent] =
    React.useState<AstrocartParanIntent | null>(null);
  const [lineModes, setLineModes] = React.useState<AstrocartLineMode[]>(ASTROCART_DEFAULT_LINE_MODES);
  // Untimed chart: line modes the pushed map meta reports unavailable
  // (standard, local space; astrocart_spec.untimed_unavailable_payload).
  const [untimedModes, setUntimedModes] = React.useState<string[]>([]);
  const [natalLayerVisible, setNatalLayerVisible] = React.useState(true);
  const [dynamicLayerVisible, setDynamicLayerVisible] = React.useState(true);
  const [hiddenLayerIds, setHiddenLayerIds] = React.useState<string[]>([]);
  const [linkedCursorState, setLinkedCursorState] = React.useState<{
    key: string;
    cursors: Record<string, string>;
  }>(() => ({ key: linkedDocumentsKey, cursors: {} }));
  const linkedCursorIsoByDocumentId = linkedCursorState.key === linkedDocumentsKey
    ? linkedCursorState.cursors : {};
  const [navbarDock, setNavbarDock] = React.useState<AstrocartNavbarDock | null>(null);
  const sentUiFontKeyRef = React.useRef<string | null>(null);
  const viewportCaptureRequestsRef = React.useRef(new Map<string, {
    resolve: (capture: { bytes: Uint8Array; width: number; height: number }) => void;
    reject: (error: Error) => void;
    timer: number;
  }>());
  const [uiFontAssetsRevision, setUiFontAssetsRevision] = React.useState(0);
  const [steppingLayerCursor, setSteppingLayerCursor] = React.useState(false);
  const [viewStateReadyFor, setViewStateReadyFor] = React.useState<string | null>(null);
  const astrocartControlsPane = useWorkspaceStore((state) => state.astrocartControlsPane);
  // The map controls are the map's sidebar home: the Map button acts as I, the sash hides the sidebar.
  const toggleMapSidebar = useWorkspaceStore((state) => state.toggleInspector);
  const hideMapSidebar = useWorkspaceStore((state) => state.closeSidebar);
  const closeAstrocartControlsPane = useWorkspaceStore(
    (state) => state.closeAstrocartControlsPane,
  );
  const featureCatalogPane = useWorkspaceStore((state) => state.featureCatalogPane);
  const closeFeatureCatalogPane = useWorkspaceStore((state) => state.closeFeatureCatalogPane);
  // The Eclipses list opens beside the map (E), as it does beside the Astrolabe.
  const eclipsesPane = useWorkspaceStore((state) => state.eclipsesPane);
  const closeEclipsesPane = useWorkspaceStore((state) => state.closeEclipsesPane);
  const rightPaneWidth = useFrameLayoutStore((state) => state.rightPaneWidth);
  const theme = useThemeStore((s) => s.theme);
  const bootTheme = theme?.mode === "light" ? "light" : "dark";
  const bootPageBg = bootTheme === "light" ? "#d9dde1" : "#1a1d21";
  const themeStyleKey = `${theme?.styleRevision ?? "pending"}:${theme?.styleHash ?? "pending"}`;
  // Pass the cached app theme immediately in the URL so map.html's first paint
  // is not the browser/provider default. The daemon still sends the authoritative
  // theme from the cheap display-style endpoint, mirroring
  // astrocartframe._is_dark_theme without coupling style to line geometry.
  // The surface is full-bleed: the map fills under the floating title bar (no
  // opaque bar, no status bar — see WorkspaceFrame `fullBleed`). Pass
  // titlebarSafeTop = --titlebar-h (34px, globals.css) so map.html insets its
  // top-left zoom control, legend and mode buttons below the traffic lights —
  // the wx-free twin of astrocartframe._load_map_html's `titlebarSafeTop` query.
  // Online keeps the provider's established label hierarchy; places=auto adds
  // bundled Aries labels only when the local/minimal offline basemap is active.
  // Keep the URL's boot theme stable and push later theme changes live so the
  // iframe never remounts just for colors.
  // titlebarSafeTop=34 mirrors astrocartframe._load_map_html's titlebar inset.
  const [mapBootOptions] = React.useState(() => ({
    theme: bootTheme,
    pageBg: bootPageBg,
    places: "auto",
    titlebarSafeTop: ASTROCART_TITLEBAR_SAFE_TOP,
  } as const));
  const url = useAstrocartMapUrl(mapBootOptions, { allowTileAdoption: !active });
  const lineModesKey = lineModes.join(",");
  // WKWebView can discard and reload a retained map after several WebGL-backed
  // chart surfaces have been visited. The URL and React component stay the
  // same, so include the actual iframe load generation in every replay key.
  // Otherwise the new page is empty while the parent still thinks data/style
  // were completed for the previous iframe document.
  const mapInstanceKey = `${documentId}:${url ?? "pending"}:${iframeLoadRevision}`;
  const dataGenerationKey =
    `${mapInstanceKey}:${linkedDocumentsKey}:${lineModesKey}:${sessionRevision}:${configurationRevision}`;
  const viewStateKey = mapInstanceKey;
  const iframeReady = !!url && readyUrl === url;
  const viewStateReady = iframeReady && viewStateReadyFor === viewStateKey;
  React.useEffect(() => {
    if (!iframeReady) return;
    iframeRef.current?.contentWindow?.postMessage({
      type: "aries.setKeyboardNavigation",
      enabled: active && !!selectedLayerDocumentId && !!navbar?.onNavigateHint,
    }, "*");
  }, [active, iframeReady, mapInstanceKey, navbar?.onNavigateHint, selectedLayerDocumentId]);
  const linesPushed = linesPushedFor === dataGenerationKey;
  const controlsOpen =
    active && astrocartControlsPane?.documentId === documentId;
  const activePaneKind = active && featureCatalogPane
    ? "feature-catalog"
    : controlsOpen ? "astrocart-controls"
    : active && eclipsesPane ? "eclipses" : null;
  const activePanePolicy = rightPaneWidthPolicy(activePaneKind);
  const effectivePaneWidth = activePaneKind
    ? clampRightPaneWidth(rightPaneWidth, activePanePolicy)
    : 0;
  const paneTrack = useCoherentRightPaneTrack(
    activePaneKind !== null,
    effectivePaneWidth,
  );
  // The titlebar title sits over the map field: the active map tells it where
  // its sidebar track ends, in the frame the track changes.
  useLayoutEffect(() => {
    if (!active) return;
    publishTitlebarRightTrack(rightTrackWidth(paneTrack.open, paneTrack.width), paneTrack.transitioning);
  }, [active, paneTrack.open, paneTrack.transitioning, paneTrack.width]);
  // View-only Astrocartography documents are not themselves rebuilt by a
  // global house-system change, even though their reference geometry depends
  // on the parent radix's new houses. Include that option event explicitly so
  // the retained map replaces its house planes without requiring a retoggle.
  const referenceGeometryRevision =
    lastOptionsChange?.refreshMode === "house-system" ? lastOptionsChange.seq : 0;
  const catalogRevision =
    lastOptionsChange &&
    lastOptionsChange.styleOnly !== true &&
    lastOptionsChange.listDataChanged !== false &&
    lastOptionsChange.refreshedDocumentIds.some(
      (id) => id === documentId || id === parentDocumentId,
    )
      ? `${lastOptionsChange.seq}:${linkedDocumentsKey}:${sessionRevision}`
      : `${linkedDocumentsKey}:${sessionRevision}`;

  const settlePrintAtlasRequest = React.useCallback((
    requestId: string,
    atlas: AstrocartPrintAtlas | null,
    failure?: string,
  ) => {
    const request = printAtlasRequestsRef.current.get(requestId);
    if (!request) return;
    printAtlasRequestsRef.current.delete(requestId);
    window.clearTimeout(request.timeoutId);
    request.signal.removeEventListener("abort", request.abortListener);
    request.controller.abort();
    const current =
      mapHostActiveRef.current &&
      activeDataContextRef.current?.dataGenerationKey ===
        request.dataGenerationKey;
    const reason = failure ?? (atlas && !current ? "map changed during capture" : null);
    if (reason && !request.signal.aborted) {
      console.error("[acg-print] atlas capture unavailable:", reason);
    }
    request.resolve(atlas && current ? atlas : null);
  }, []);

  const requestPrintAtlas = React.useCallback(async (
    pageFormat: AstrocartPdfPageFormat,
    selection: AstrocartPdfSelection,
    signal: AbortSignal,
    scope: AstrocartPdfScope,
  ): Promise<AstrocartPrintAtlas | null> => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!active || !iframeReady || !targetWindow || signal.aborted) {
      return null;
    }
    const activeContext = activeDataContextRef.current;
    const captureConfiguration = astrocartConfigurationRef.current;
    if (!activeContext || !captureConfiguration) return null;
    const captureContext = {
      ...activeContext,
      lineModes: [...activeContext.lineModes],
      modeSpecKeys: { ...captureConfiguration.modeSpecKeys },
    };
    const captureSpecKey = captureConfiguration.specKey;

    printAtlasRequestSequenceRef.current += 1;
    const requestId =
      `${mapInstanceKey}:atlas:${printAtlasRequestSequenceRef.current}`;
    return new Promise((resolve) => {
      const controller = new AbortController();
      let capturePosted = false;
      const cancelChild = () => {
        if (!capturePosted) return;
        targetWindow.postMessage({
          type: "aries.cancelPrintAtlas",
          requestId,
        }, "*");
      };
      const abortListener = () => {
        controller.abort();
        cancelChild();
        settlePrintAtlasRequest(requestId, null);
      };
      const timeoutId = window.setTimeout(
        () => {
          cancelChild();
          settlePrintAtlasRequest(requestId, null, "capture timed out");
        },
        240_000,
      );
      printAtlasRequestsRef.current.set(requestId, {
        resolve,
        dataGenerationKey: captureContext.dataGenerationKey,
        timeoutId,
        signal,
        controller,
        abortListener,
        cancelChild,
      });
      signal.addEventListener("abort", abortListener, { once: true });
      if (signal.aborted) {
        abortListener();
        return;
      }

      const requestIsCurrent = () => (
        !controller.signal.aborted &&
        mapHostActiveRef.current &&
        iframeRef.current?.contentWindow === targetWindow &&
        printAtlasRequestsRef.current.get(requestId)?.controller === controller &&
        activeDataContextRef.current?.dataGenerationKey ===
          captureContext.dataGenerationKey &&
        astrocartConfigurationRef.current?.specKey === captureSpecKey
      );
      const STALE_CAPTURE = "map changed during capture";
      /** Null when the payload belongs to this capture, else the mismatch. */
      const captureMismatch = (
        payload: AstrocartGeoJsonPayload,
        mode: AstrocartLineMode | null,
      ): string | null => {
        const label = mode ?? "overlay";
        if (payload.meta?.precision !== "precise") {
          return `${label} geometry is not precise`;
        }
        if (payload.meta.specKey !== captureSpecKey) {
          return `${label} spec key does not match the capture`;
        }
        if (mode == null) return null;
        const expectedModeSpecKey = astrocartModeSpecKey(
          captureContext.modeSpecKeys,
          mode,
        );
        if (expectedModeSpecKey == null) {
          return `${mode} has no canonical mode spec key`;
        }
        return astrocartPayloadModeSpecKey(payload, mode) === expectedModeSpecKey
          ? null
          : `${mode} mode spec key does not match the capture`;
      };

      void (async () => {
        try {
          const preciseModeCache = new Map<
            AstrocartLineMode,
            AstrocartModeCacheEntry
          >();
          let preciseEmptyModePayload: AstrocartGeoJsonPayload | undefined;
          if (needsIndependentAstrocartOverlay(captureContext.lineModes)) {
            const payload = await fetchAstrocartModePayload(
              documentId,
              null,
              "precise",
              controller.signal,
            );
            const mismatch = requestIsCurrent()
              ? captureMismatch(payload, null)
              : STALE_CAPTURE;
            if (mismatch) {
              settlePrintAtlasRequest(requestId, null, mismatch);
              return;
            }
            preciseEmptyModePayload = payload;
          }
          for (const mode of captureContext.lineModes) {
            if (!requestIsCurrent()) {
              settlePrintAtlasRequest(requestId, null, STALE_CAPTURE);
              return;
            }
            const payload = await fetchAstrocartModePayload(
              documentId,
              mode,
              "precise",
              controller.signal,
            );
            const mismatch = requestIsCurrent()
              ? captureMismatch(payload, mode)
              : STALE_CAPTURE;
            if (mismatch) {
              settlePrintAtlasRequest(requestId, null, mismatch);
              return;
            }
            preciseModeCache.set(mode, {
              sessionRevision: captureContext.sessionRevision,
              modeSpecKey: astrocartModeSpecKey(
                captureContext.modeSpecKeys,
                mode,
              ),
              precision: "precise",
              payload,
            });
          }
          if (!requestIsCurrent()) {
            settlePrintAtlasRequest(requestId, null, STALE_CAPTURE);
            return;
          }
          const fallbackMeta =
            preciseEmptyModePayload?.meta ??
            captureContext.lineModes
              .map((mode) => preciseModeCache.get(mode)?.payload.meta)
              .find((meta): meta is AstrocartGeoJsonMeta => meta != null);
          const composed = composeAstrocartModePayload(
            captureContext.lineModes,
            captureContext.sessionRevision,
            captureContext.modeSpecKeys,
            preciseModeCache,
            fallbackMeta,
            captureConfiguration,
            preciseEmptyModePayload,
          );
          const composedMismatch = !requestIsCurrent()
            ? STALE_CAPTURE
            : !composed.complete
              ? "composed geometry is incomplete"
              : captureMismatch(composed.payload, null);
          if (composedMismatch) {
            settlePrintAtlasRequest(requestId, null, composedMismatch);
            return;
          }
          capturePosted = true;
          targetWindow.postMessage({
            type: "aries.capturePrintAtlas",
            requestId,
            pageFormat,
            scope,
            selection,
            geojson: composed.payload,
          }, "*");
        } catch (err) {
          settlePrintAtlasRequest(
            requestId,
            null,
            isAbortError(err, controller.signal) ? undefined : String(err),
          );
        }
      })();
    });
  }, [
    active,
    documentId,
    iframeReady,
    mapInstanceKey,
    settlePrintAtlasRequest,
  ]);

  const cancelPrintAtlasRequests = React.useCallback(() => {
    for (const [requestId, request] of printAtlasRequestsRef.current) {
      request.controller.abort();
      request.cancelChild();
      settlePrintAtlasRequest(requestId, null);
    }
  }, [settlePrintAtlasRequest]);

  React.useEffect(() => {
    if (!active) cancelPrintAtlasRequests();
    return cancelPrintAtlasRequests;
  }, [
    active,
    cancelPrintAtlasRequests,
    dataGenerationKey,
  ]);

  React.useLayoutEffect(() => {
    const wasActive = mapHostActiveRef.current;
    mapHostActiveRef.current = active;
    if (wasActive === active) return;
    configurationActivationGenerationRef.current += 1;
    // Geometry stays painted, but its preference snapshot is no longer safe
    // as a write base: another retained map may change the global static spec
    // before this one is used again.
    canonicalAstrocartSpecRef.current = null;
    astrocartConfigurationRef.current = null;
    modeSpecKeysRef.current = {};
  }, [active]);

  const applyAstrocartSpecVisibility = React.useCallback((
    spec: AstrocartMapSpec,
    force = false,
  ) => {
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    const enabledDynamicLayers = spec.dynamicLayers.filter((layer) => layer.enabled);
    const enabledAspects = spec.aspects.definitions
      .filter((definition) => definition.enabled)
      .map((definition) => definition.id);
    const previousOverlays = latestViewStateRef.current?.overlays;
    const natalVisible = previousOverlays?.layers?.natal ?? true;
    const dynamicVisible = previousOverlays?.layers?.dynamic ?? true;
    const layers = {
      natal: natalVisible,
      dynamic: dynamicVisible,
      transit: dynamicVisible && enabledDynamicLayers.some(dynamicLayerDrawsTransits),
      progression: dynamicVisible && enabledDynamicLayers.some(dynamicLayerDrawsProgressions),
    };
    const overlays = {
      ...(previousOverlays ?? {}),
      parans: spec.paran.enabled,
      aspects: enabledAspects.length > 0,
      zeniths: spec.zenithEnabled,
      localSpaceOppositions: spec.localSpace.oppositionEnabled,
      layers,
      filters: {
        ...(previousOverlays?.filters ?? {}),
        aspects: enabledAspects,
        techniques: null,
      },
    };
    const nextViewState: AstrocartViewState = {
      ...(latestViewStateRef.current ?? {}),
      overlays,
    };
    latestViewStateRef.current = nextViewState;
    const filters = {
      parans: spec.paran.enabled,
      aspects: enabledAspects.length > 0,
      aspectNames: enabledAspects,
      techniques: null,
      zeniths: spec.zenithEnabled,
      localSpaceOppositions: spec.localSpace.oppositionEnabled,
      layers,
    };
    const visibilitySignature = `${mapInstanceKey}:${JSON.stringify(filters)}`;
    if (!force && lastVisibilitySignatureRef.current === visibilitySignature) return;
    lastVisibilitySignatureRef.current = visibilitySignature;
    // Keep view-only filtering instant while a new daemon geometry snapshot is
    // prepared. This bridge updates chrome only: a first-open map has no saved
    // camera yet, so it must never be routed through the camera restore path.
    targetWindow.postMessage(
      {
        type: "aries.setVisibilityFilters",
        filters,
      },
      "*",
    );
  }, [mapInstanceKey]);

  const handleAstrocartConfigurationPreview = React.useCallback((
    spec: AstrocartMapSpec,
  ) => {
    canonicalAstrocartSpecRef.current = spec;
    applyAstrocartSpecVisibility(spec);
  }, [applyAstrocartSpecVisibility]);

  const handleAstrocartConfigurationChange = React.useCallback((
    change: AstrocartConfigurationChange,
  ) => {
    const previousSpecKey = lastCanonicalAstrocartSpecKeyRef.current;
    astrocartConfigurationRef.current = change.payload;
    lastCanonicalAstrocartSpecKeyRef.current = change.payload.specKey;
    modeSpecKeysRef.current = change.payload.modeSpecKeys;
    setAstrocartLabelRevision((revision) => revision + 1);
    canonicalAstrocartSpecRef.current = change.payload.spec;
    applyAstrocartSpecVisibility(change.payload.spec);
    if (previousSpecKey != null && previousSpecKey !== change.payload.specKey) {
      setConfigurationRevision((revision) => revision + 1);
    }
  }, [applyAstrocartSpecVisibility]);

  const queueAstrocartParanIntent = React.useCallback((enabled: boolean) => {
    const optimisticBase =
      canonicalAstrocartSpecRef.current ?? astrocartConfigurationRef.current?.spec;
    if (optimisticBase) {
      const optimisticSpec: AstrocartMapSpec = {
        ...optimisticBase,
        paran: {
          ...optimisticBase.paran,
          enabled,
        },
      };
      canonicalAstrocartSpecRef.current = optimisticSpec;
      applyAstrocartSpecVisibility(optimisticSpec);
    }
    paranIntentSequenceRef.current += 1;
    setParanIntent({
      revision: paranIntentSequenceRef.current,
      enabled,
    });
  }, [applyAstrocartSpecVisibility]);

  React.useEffect(() => {
    if (!iframeReady) return;
    const targetWindow = iframeRef.current?.contentWindow;
    targetWindow?.postMessage({ type: "aries.setActive", active }, "*");
    if (!active) {
      // A delayed camera-state notification must not wake the daemon after the
      // retained map has become invisible. Cancel both sides of the debounce:
      // map.html's pending postMessage and this surface's pending persistence.
      targetWindow?.postMessage(
        { type: "aries.setStatePersistence", enabled: false },
        "*",
      );
      for (const scope of ["camera", "global", "all"] as const) {
        const timer = saveViewStateTimerRefs.current[scope];
        if (timer == null) continue;
        window.clearTimeout(timer);
        saveViewStateTimerRefs.current[scope] = null;
      }
      // Static map preferences are global. Mark this retained copy stale while
      // hidden so reactivation quietly merges the latest global view with this
      // document's own camera and dynamic timing state.
      queueMicrotask(() => {
        if (!mapHostActiveRef.current) setViewStateReadyFor(null);
      });
    }
  }, [active, iframeReady]);

  React.useEffect(() => {
    const documentChanged = modeDataDocumentRef.current !== documentId;
    const modeDataRequests = modeDataRequestsRef.current;
    modeDataDocumentRef.current = documentId;
    for (const request of modeDataRequests.values()) {
      request.controller.abort();
    }
    modeDataRequests.clear();
    emptyMetaRequestRef.current?.controller.abort();
    emptyMetaRequestRef.current = null;
    modeDataCacheRef.current.clear();
    astrocartMetaCacheRef.current = null;
    emptyModeDataCacheRef.current = null;
    if (documentChanged) {
      lastRenderedDataGenerationRef.current = null;
      canonicalAstrocartSpecRef.current = null;
      lastCanonicalAstrocartSpecKeyRef.current = null;
      astrocartConfigurationRef.current = null;
      modeSpecKeysRef.current = {};
      initialCenterAppliedRef.current = false;
    }
    return () => {
      for (const request of modeDataRequests.values()) {
        request.controller.abort();
      }
      emptyMetaRequestRef.current?.controller.abort();
    };
  }, [documentId, linkedDocumentsKey, sessionRevision]);

  React.useEffect(() => {
    activeLineModesRef.current = lineModes;
    activeDataContextRef.current = {
      dataGenerationKey,
      lineModes,
      modeSpecKeys: modeSpecKeysRef.current,
      sessionRevision,
      configurationRevision,
    };
  }, [configurationRevision, dataGenerationKey, lineModes, sessionRevision]);

  React.useEffect(() => {
    if (active) return;
    // Deactivation is a scheduling boundary: retained map state and completed
    // caches remain, but unfinished map work must not compete with the active
    // chart's key-repeat path.
    displayStyleRequestRef.current?.abort();
    displayStyleRequestRef.current = null;
    for (const request of modeDataRequestsRef.current.values()) {
      request.controller.abort();
    }
    modeDataRequestsRef.current.clear();
    emptyMetaRequestRef.current?.controller.abort();
    emptyMetaRequestRef.current = null;
  }, [active]);

  React.useEffect(() => {
    const change = lastSessionChange;
    if (change && handledSessionChangeSeqRef.current !== change.seq) {
      handledSessionChangeSeqRef.current = change.seq;
      // Linked chart key repeats use the navigate POST's published cursor.
      // The direct step event below updates only their moving map geometry.
      const linkedSelfStep = change.changeReason === "step" &&
        change.rebuiltChildIds.length === 0 &&
        layerDocumentIds.includes(change.docId ?? "");
      if (change.changeReason !== "display-overlay" && !linkedSelfStep) {
        const relevantIds = [documentId, parentDocumentId, ...layerDocumentIds].filter(
          (value): value is string => typeof value === "string" && value.length > 0,
        );
        const relevant =
          relevantIds.includes(change.docId ?? "") ||
          change.rebuiltChildIds.some((id) => relevantIds.includes(id));
        if (relevant) pendingSessionRefreshRef.current = true;
      }
    }
    // Retained maps stay mounted for an immediate tab return, but an invisible
    // WebGL iframe must not churn React state or discard large GeoJSON caches on
    // every parent-chart key repeat. Collapse all hidden session changes into a
    // single refresh when the map becomes active again.
    if (!active || !pendingSessionRefreshRef.current) return;
    pendingSessionRefreshRef.current = false;
    queueMicrotask(() => setSessionRevision((revision) => revision + 1));
  }, [active, documentId, lastSessionChange, parentDocumentId, linkedDocumentsKey]);

  React.useEffect(() => {
    if (layerDocumentIds.length === 0) return;
    const belongsToMap = (event: Event) =>
      layerDocumentIds.includes((event as CustomEvent<{ documentId: string }>).detail?.documentId);
    let requestedVersion = 0;
    let completedVersion = 0;
    let refreshFrame: number | null = null;
    let disposed = false;
    let settled = true;
    const onStepStart = (event: Event) => {
      if (!active || !belongsToMap(event)) return;
      settled = false;
      setSteppingLayerCursor(true);
      for (const request of modeDataRequestsRef.current.values()) request.controller.abort();
      modeDataRequestsRef.current.clear();
      emptyMetaRequestRef.current?.controller.abort();
      emptyMetaRequestRef.current = null;
    };
    const scheduleMovingRefresh = () => {
      if (disposed || !active || !viewStateReady || linesPushedFor !== dataGenerationKey ||
          movingLayerRequestRef.current || refreshFrame !== null ||
          requestedVersion <= completedVersion) return;
      // Let the stepped chart publish first. At most one moving-line request
      // runs while a hold is open; subsequent committed cursors coalesce here.
      refreshFrame = window.requestAnimationFrame(() => {
        refreshFrame = null;
        if (disposed || movingLayerRequestRef.current) return;
        const launchedVersion = requestedVersion;
        const controller = new AbortController();
        movingLayerRequestRef.current = controller;
        const modes = [...activeLineModesRef.current];
        const precision = settled ? ASTROCART_RETAINED_TERMINAL_PRECISION : "preview";
        void fetchAstrocartMovingPayload(documentId, modes, precision, controller.signal)
        .then((payload) => {
          if (controller.signal.aborted || movingLayerRequestRef.current !== controller ||
              !mapHostActiveRef.current || activeDataContextRef.current?.dataGenerationKey !== dataGenerationKey ||
              (settled && launchedVersion !== requestedVersion)) return;
          const movingByMode = new Map<string, unknown[]>();
          for (const feature of payload.features) {
            const mode = astrocartPropertyText(astrocartFeatureProperties(feature) ?? {}, "astrocart_mode");
            const features = movingByMode.get(mode) ?? [];
            features.push(feature);
            movingByMode.set(mode, features);
          }
          for (const [mode, entry] of modeDataCacheRef.current) {
            if (entry.sessionRevision !== sessionRevision) continue;
            modeDataCacheRef.current.set(mode, {
              ...entry,
              payload: {
                ...entry.payload,
                features: [
                  ...entry.payload.features.filter((feature) => !isAstrocartMovingFeature(feature)),
                  ...(movingByMode.get(mode) ?? []),
                ],
                meta: { ...entry.payload.meta, dynamicLayers: payload.meta?.dynamicLayers },
              },
            });
          }
          const emptyEntry = emptyModeDataCacheRef.current;
          if (emptyEntry?.sessionRevision === sessionRevision) {
            emptyModeDataCacheRef.current = {
              ...emptyEntry,
              payload: {
                ...emptyEntry.payload,
                features: [
                  ...emptyEntry.payload.features.filter((feature) => !isAstrocartMovingFeature(feature)),
                  ...(movingByMode.get("standard") ?? []),
                ],
                meta: { ...emptyEntry.payload.meta, dynamicLayers: payload.meta?.dynamicLayers },
              },
            };
          }
          const nextCursors: Record<string, string> = {};
          for (const layer of Array.isArray(payload.meta?.dynamicLayers) ? payload.meta.dynamicLayers : []) {
            if (typeof layer !== "object" || layer == null || Array.isArray(layer)) continue;
            const value = layer as Record<string, unknown>;
            if (typeof value.source_document_id === "string" && typeof value.cursor_iso === "string") {
              nextCursors[value.source_document_id] = value.cursor_iso;
            }
          }
          setLinkedCursorState((current) => {
            const keys = Object.keys(nextCursors);
            return current.key === linkedDocumentsKey &&
              keys.length === Object.keys(current.cursors).length &&
              keys.every((key) => current.cursors[key] === nextCursors[key])
              ? current : { key: linkedDocumentsKey, cursors: nextCursors };
          });
          iframeRef.current?.contentWindow?.postMessage(
            { type: "aries.setDynamicData", payload }, "*",
          );
        })
        .catch((error) => {
          if (!isAbortError(error, controller.signal)) console.error("[acg:moving]", error);
        })
        .finally(() => {
          if (movingLayerRequestRef.current === controller) movingLayerRequestRef.current = null;
          completedVersion = launchedVersion;
          scheduleMovingRefresh();
        });
      });
    };
    const onStepPublished = (event: Event) => {
      if (!active || !belongsToMap(event)) return;
      settled = !(event as CustomEvent<{ burstOpen?: boolean }>).detail?.burstOpen;
      requestedVersion += 1;
      scheduleMovingRefresh();
    };
    const onStepSettle = (event: Event) => {
      if (!belongsToMap(event)) return;
      setSteppingLayerCursor(false);
      if (!active) {
        pendingSessionRefreshRef.current = true;
        return;
      }
      if (!viewStateReady || linesPushedFor !== dataGenerationKey) {
        setSessionRevision((revision) => revision + 1);
        return;
      }
      if (!settled) {
        settled = true;
        requestedVersion += 1;
        scheduleMovingRefresh();
      }
    };
    window.addEventListener("aries:chart-step-start", onStepStart);
    window.addEventListener("aries:chart-step-published", onStepPublished);
    window.addEventListener("aries:chart-step-settle", onStepSettle);
    return () => {
      disposed = true;
      window.removeEventListener("aries:chart-step-start", onStepStart);
      window.removeEventListener("aries:chart-step-published", onStepPublished);
      window.removeEventListener("aries:chart-step-settle", onStepSettle);
      if (refreshFrame !== null) window.cancelAnimationFrame(refreshFrame);
      movingLayerRequestRef.current?.abort();
      movingLayerRequestRef.current = null;
    };
  }, [active, dataGenerationKey, documentId, linkedDocumentsKey, linesPushedFor, sessionRevision, viewStateReady]);

  React.useEffect(() => {
    const change = lastOptionsChange;
    if (!change || handledOptionsChangeSeqRef.current === change.seq) return;
    handledOptionsChangeSeqRef.current = change.seq;
    if (change.refreshMode !== "display-overlay") return;
    const relevantIds = [documentId, parentDocumentId].filter(
      (value): value is string => typeof value === "string" && value.length > 0,
    );
    if (!change.refreshedDocumentIds.some((id) => relevantIds.includes(id))) return;
    // A line-mode request started before this options event may still complete
    // with the old palette. Do not let its subsequent data push replay the last
    // display-style payload while the authoritative replacement is in flight.
    displayStyleRequestRef.current?.abort();
    displayStyleRequestRef.current = null;
    latestDisplayStyleRef.current = null;
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      setDisplayStyleRevision((revision) => revision + 1);
    });
    return () => {
      cancelled = true;
    };
  }, [documentId, lastOptionsChange, parentDocumentId]);

  React.useEffect(() => {
    latestViewStateRef.current = null;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "aries.setStatePersistence", enabled: false },
      "*",
    );
  }, [documentId]);

  React.useEffect(() => {
    if (!active || !iframeReady) return;
    const directThemeKey = `${mapInstanceKey}:${themeStyleKey}:${bootTheme}:${bootPageBg}`;
    if (completedDirectThemeKeyRef.current === directThemeKey) return;
    // The direct mode message restores the old immediate theme behavior while
    // the authoritative versioned map style is fetched. Never replay a full
    // renderer from the previous theme over that new mode in the meantime.
    displayStyleRequestRef.current?.abort();
    displayStyleRequestRef.current = null;
    latestDisplayStyleRef.current = null;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "aries.setTheme", theme: bootTheme, pageBg: bootPageBg, resetStyle: true },
      "*",
    );
    completedDirectThemeKeyRef.current = directThemeKey;
  }, [active, bootPageBg, bootTheme, iframeReady, mapInstanceKey, themeStyleKey]);

  React.useEffect(() => {
    if (!active || !iframeReady) return;
    const pointLabels: Record<string, string> = {};
    for (const point of astrocartConfigurationRef.current?.catalog.points ?? []) {
      const label = point.labelKey ? tf(point.labelKey, point.label) : point.label;
      pointLabels[point.semanticId] = label;
      if (point.point?.id) pointLabels[point.point.id] = label;
    }
    const labels = {
      defaultLocation: t("astrocart.menu.defaultLocation"),
      birthplaceMarker: t("astrocart.birthplaceMarker.title"),
      asterisms: t("astrocart.overlay.asterisms"),
      aspect: t("astrocart.overlay.aspect"),
      zenith: t("astrocart.overlay.zenith"),
      localSpaceOpposition: t("astrocart.overlay.localSpaceOpposition"),
      natalLayer: t("astrocart.overlay.natalLayer"),
      transitLayer: t("astrocart.overlay.transitLayer"),
      progressionLayer: t("astrocart.overlay.progressionLayer"),
      eclipseGreatest: t("astrocart.eclipse.greatest"),
      eclipseSubsolar: t("astrocart.eclipse.subsolar"),
      eclipseTimeUt: t("astrocart.eclipse.timeUt"),
      eclipseContactLabels: {
        P1: t("astrocart.eclipse.contactP1"),
        P2: t("astrocart.eclipse.contactP2"),
        P3: t("astrocart.eclipse.contactP3"),
        P4: t("astrocart.eclipse.contactP4"),
      },
      numberLocale: locale,
      techniqueLabels: Object.fromEntries(
        ASTROCART_DYNAMIC_TECHNIQUE_IDS.map((technique) => [
          technique,
          t(`astrocart.dynamic.${technique}`),
        ]),
      ),
      pointLabels,
      aspectLabels: Object.fromEntries(ASTROCART_ASPECT_IDS.flatMap((aspectId) => {
        const labelKey = `optmenu.${aspectId}`;
        const label = t(labelKey);
        return [
          [aspectId, label],
          [labelKey, label],
        ];
      })),
    };
    const labelsSignature = `${mapInstanceKey}:${JSON.stringify(labels)}`;
    if (lastUiLabelsSignatureRef.current === labelsSignature) return;
    lastUiLabelsSignatureRef.current = labelsSignature;
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: "aries.setUiLabels",
        labels,
      },
      "*",
    );
  }, [active, astrocartLabelRevision, iframeReady, locale, mapInstanceKey, t, tf]);

  React.useEffect(() => {
    if (!active || !iframeReady || !url || viewStateReadyFor === viewStateKey) return;
    const controller = new AbortController();
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    const intentRevision = viewStateIntentRevisionRef.current;
    targetWindow.postMessage(
      { type: "aries.setStatePersistence", enabled: false },
      "*",
    );
    fetchAstrocartViewState(documentId, controller.signal)
      .then((viewState) => {
        if (controller.signal.aborted || iframeRef.current?.contentWindow !== targetWindow) return;
        // An explicit map-chrome click made while this quiet restore was in
        // flight wins over its older snapshot.
        if (viewStateIntentRevisionRef.current !== intentRevision) {
          setViewStateReadyFor(viewStateKey);
          return;
        }
        const restoredViewState = viewState ? {
          ...viewState,
          overlays: {
            ...(viewState.overlays ?? {}),
            filters: {
              ...(viewState.overlays?.filters ?? {}),
              techniques: null,
            },
          },
        } : null;
        latestViewStateRef.current = restoredViewState;
        setDistanceUnits(restoredViewState?.distanceUnits ?? "metric");
        setNatalLayerVisible(
          restoredViewState?.overlays?.layers?.natal ?? true,
        );
        setDynamicLayerVisible(
          restoredViewState?.overlays?.layers?.dynamic ?? true,
        );
        setHiddenLayerIds(restoredViewState?.overlays?.filters?.hiddenLayerIds ?? []);
        const restoredModes = normalizeAstrocartLineModes(restoredViewState?.lineModes);
        activeLineModesRef.current = restoredModes;
        setLineModes(restoredModes);
        if (restoredViewState) {
          targetWindow.postMessage(
            { type: "aries.applyState", state: restoredViewState },
            "*",
          );
        }
        setViewStateReadyFor(viewStateKey);
      })
      .catch((err) => {
        if (isAbortError(err, controller.signal)) return;
        console.error("[acg-view-state]", err);
        const retainedState = latestViewStateRef.current;
        const fallbackModes = retainedState
          ? [...activeLineModesRef.current]
          : [...ASTROCART_DEFAULT_LINE_MODES];
        activeLineModesRef.current = fallbackModes;
        setLineModes(fallbackModes);
        setNatalLayerVisible((current) => retainedState ? current : true);
        setDynamicLayerVisible((current) => retainedState ? current : true);
        setViewStateReadyFor(viewStateKey);
      });
    return () => controller.abort();
  }, [active, documentId, iframeReady, url, viewStateKey, viewStateReadyFor]);

  React.useEffect(() => {
    if (!active || !viewStateReady || !canonicalAstrocartSpecRef.current) return;
    applyAstrocartSpecVisibility(canonicalAstrocartSpecRef.current, true);
  }, [active, applyAstrocartSpecVisibility, viewStateReady]);

  React.useEffect(() => {
    if (!active || !iframeReady || !url) return;
    const styleKey = `${mapInstanceKey}:${displayStyleRevision}:${themeStyleKey}`;
    if (completedDisplayStyleKeyRef.current === styleKey) return;
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    const controller = new AbortController();
    displayStyleRequestRef.current = controller;
    daemonFetch(
      `${daemonBaseUrl()}/api/workspace/document/${encodeURIComponent(documentId)}/astrocart/style`,
      { cache: "no-store", signal: controller.signal },
    )
      .then((response) => {
        if (!response.ok) throw new Error(`astrocart style fetch failed: ${response.status}`);
        return response.json() as Promise<unknown>;
      })
      .then((payload) => {
        if (controller.signal.aborted || iframeRef.current?.contentWindow !== targetWindow) return;
        const styleMessage = createAstrocartStyleMessage(payload, {
          fontUi: appUiFontStack(),
          fontSymbols: appSymbolFontStack(),
        });
        // A request that crossed a preset transition must not install the
        // previous full renderer after the new direct light/dark paint.
        if (styleMessage.payload.mode !== bootTheme) return;
        latestDisplayStyleRef.current = styleMessage.payload;
        targetWindow.postMessage(styleMessage, "*");
        completedDisplayStyleKeyRef.current = styleKey;
        // The style names the app's UI font and glyph stack; hand the map the
        // faces they name once per map instance, font stacks and uploaded-font
        // revision.
        const fontUi = styleMessage.payload.chrome.fontUi;
        const fontSymbols = styleMessage.payload.chrome.fontSymbols;
        const fontKey = `${mapInstanceKey}:${uiFontAssetsRevision}:${fontUi}:${fontSymbols}`;
        if (sentUiFontKeyRef.current !== fontKey) {
          sentUiFontKeyRef.current = fontKey;
          void collectUiFontFaces(`${fontUi}, ${fontSymbols}`).then((faces) => {
            if (iframeRef.current?.contentWindow !== targetWindow || !faces.length) return;
            targetWindow.postMessage({ type: "aries.setUiFontFaces", payload: { faces } }, "*");
          }).catch((error: unknown) => console.error("[acg-ui-font]", error));
        }
      })
      .catch((err) => {
        if (isAbortError(err, controller.signal)) return;
        console.error("[acg-style]", err);
      });
    return () => {
      controller.abort();
      if (displayStyleRequestRef.current === controller) {
        displayStyleRequestRef.current = null;
      }
    };
  }, [active, bootTheme, displayStyleRevision, documentId, iframeReady, mapInstanceKey, themeStyleKey, uiFontAssetsRevision, url]);

  // Copy chart as PNG (titlebar copy icon / menu) copies this map's live
  // viewport, from the map tab and from any layer tab stepping it.
  const layerDocumentIdsKey = layerDocumentIds.join(",");
  React.useEffect(() => {
    if (!active) return undefined;
    const requests = viewportCaptureRequestsRef.current;
    const renderViewport = async (request: ChartExportRenderRequest) => {
      const targetWindow = iframeRef.current?.contentWindow;
      if (!targetWindow) throw new Error("map viewport unavailable");
      const requestId = `viewport-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      const capture = await new Promise<{ bytes: Uint8Array; width: number; height: number }>(
        (resolve, reject) => {
          const timer = window.setTimeout(() => {
            requests.delete(requestId);
            reject(new Error("map viewport capture timed out"));
          }, 10_000);
          requests.set(requestId, { resolve, reject, timer });
          targetWindow.postMessage({ type: "aries.captureViewport", requestId }, "*");
        },
      );
      return request.output === "bytes"
        ? { pngBytes: capture.bytes, width: capture.width, height: capture.height }
        : { pngBase64: pngBytesToBase64(capture.bytes), width: capture.width, height: capture.height };
    };
    const ids = [documentId, ...layerDocumentIdsKey.split(",").filter(Boolean)];
    const unregister = ids.map((id) => registerChartExportRenderer(id, renderViewport));
    return () => {
      for (const release of unregister) release();
    };
  }, [active, documentId, layerDocumentIdsKey]);

  React.useEffect(() => {
    // Uploaded (Style Lab) UI fonts register after startup; resend the style
    // so the map picks up the face once its bytes exist.
    const onFontAssetsReady = () => {
      completedDisplayStyleKeyRef.current = null;
      setUiFontAssetsRevision((revision) => revision + 1);
    };
    document.addEventListener(STYLE_FONT_ASSETS_READY_EVENT, onFontAssetsReady);
    return () => document.removeEventListener(STYLE_FONT_ASSETS_READY_EVENT, onFontAssetsReady);
  }, []);

  React.useEffect(() => {
    if (!active || !viewStateReady) return;
    const asterismKey = `${mapInstanceKey}:${sessionRevision}:${referenceGeometryRevision}`;
    if (completedAsterismKeyRef.current === asterismKey) return;
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    const cached = asterismDataCacheRef.current;
    if (
      cached?.documentId === documentId &&
      cached.sessionRevision === sessionRevision &&
      cached.referenceGeometryRevision === referenceGeometryRevision
    ) {
      targetWindow.postMessage({ type: "aries.setAsterismData", payload: cached.payload }, "*");
      completedAsterismKeyRef.current = asterismKey;
      return;
    }

    const controller = new AbortController();
    void (async () => {
      let lastError: unknown = null;
      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          const response = await daemonFetch(
            `${daemonBaseUrl()}/api/workspace/document/${encodeURIComponent(documentId)}/astrocart/asterisms`,
            { cache: "no-store", signal: controller.signal },
          );
          if (!response.ok) {
            throw new Error(`astrocart asterisms fetch failed: ${response.status}`);
          }
          const payload = await response.json() as unknown;
          if (controller.signal.aborted || iframeRef.current?.contentWindow !== targetWindow) return;
          asterismDataCacheRef.current = {
            documentId,
            sessionRevision,
            referenceGeometryRevision,
            payload,
          };
          targetWindow.postMessage({ type: "aries.setAsterismData", payload }, "*");
          completedAsterismKeyRef.current = asterismKey;
          return;
        } catch (err) {
          if (isAbortError(err, controller.signal)) return;
          lastError = err;
          if (attempt < 2) {
            await new Promise<void>((resolve) => {
              window.setTimeout(resolve, 120 * (attempt + 1));
            });
            if (controller.signal.aborted) return;
          }
        }
      }
      console.error("[acg-asterisms]", lastError);
    })();
    return () => controller.abort();
  }, [
    active,
    documentId,
    mapInstanceKey,
    referenceGeometryRevision,
    sessionRevision,
    viewStateReady,
  ]);

  const persistViewState = React.useCallback((
    state: AstrocartViewState,
    immediate = false,
    scope: AstrocartViewStateScope = "all",
  ) => {
    latestViewStateRef.current = state;
    const pendingTimer = saveViewStateTimerRefs.current[scope];
    if (pendingTimer != null) {
      window.clearTimeout(pendingTimer);
      saveViewStateTimerRefs.current[scope] = null;
    }
    const save = () => {
      saveViewStateTimerRefs.current[scope] = null;
      const current = latestViewStateRef.current;
      if (!current) return;
      void storeAstrocartViewState(documentId, current, scope).catch((err) => {
        console.error("[acg-view-state]", err);
      });
    };
    if (immediate) {
      save();
      return;
    }
    saveViewStateTimerRefs.current[scope] = window.setTimeout(save, 240);
  }, [documentId]);

  const handleDistanceUnitsChange = React.useCallback((units: "metric" | "miles") => {
    const previous = latestViewStateRef.current?.distanceUnits ?? "metric";
    viewStateIntentRevisionRef.current += 1;
    const revision = viewStateIntentRevisionRef.current;
    latestViewStateRef.current = { ...(latestViewStateRef.current ?? {}), distanceUnits: units };
    setDistanceUnits(units);
    setDistanceUnitsFailed(false);
    // Serialize preference writes; pointer movement never enters this path.
    distanceSaveRef.current = distanceSaveRef.current.then(async () => {
      try {
        await patchOptions({ display: { astrocart_distance_units: units } });
      } catch {
        if (viewStateIntentRevisionRef.current !== revision) return;
        latestViewStateRef.current = { ...(latestViewStateRef.current ?? {}), distanceUnits: previous };
        setDistanceUnits(previous);
        setDistanceUnitsFailed(true);
      }
    });
  }, []);

  React.useEffect(() => {
    if (!active || !lastOptionsChange) return;
    const controller = new AbortController();
    const revision = viewStateIntentRevisionRef.current;
    void fetchAstrocartViewState(documentId, controller.signal).then((state) => {
      if (controller.signal.aborted || revision !== viewStateIntentRevisionRef.current) return;
      const units = state?.distanceUnits ?? "metric";
      latestViewStateRef.current = { ...(latestViewStateRef.current ?? {}), distanceUnits: units };
      setDistanceUnits(units);
      setDistanceUnitsFailed(false);
    }).catch((err) => {
      if (!isAbortError(err, controller.signal)) console.error("[acg-distance-units]", err);
    });
    return () => controller.abort();
  }, [active, documentId, lastOptionsChange]);

  React.useEffect(() => {
    if (!active || !iframeReady) return;
    iframeRef.current?.contentWindow?.postMessage({
      type: "aries.setRuler",
      options: {
        enabled: rulerEnabled,
        ready: viewStateReady,
        diagnostics: window.__ARIES_NATIVE_PERF__ === true,
        units: distanceUnits,
        locale,
        hint: t("astrocart.ruler.hint"),
        title: t("astrocart.ruler.title"),
        tokens: theme?.appTokens ?? {},
      },
    }, "*");
  }, [active, iframeReady, mapInstanceKey, rulerEnabled, viewStateReady, distanceUnits, locale, t, theme]);

  const applyAstrocartLineModes = React.useCallback((
    nextModes: AstrocartLineMode[],
  ) => {
    const currentModes = activeLineModesRef.current;
    if (
      currentModes.length === nextModes.length &&
      nextModes.every((mode, index) => currentModes[index] === mode)
    ) {
      return;
    }
    for (const [requestedMode, request] of modeDataRequestsRef.current) {
      if (nextModes.includes(requestedMode)) continue;
      request.controller.abort();
      modeDataRequestsRef.current.delete(requestedMode);
    }
    if (!needsIndependentAstrocartOverlay(nextModes)) {
      emptyMetaRequestRef.current?.controller.abort();
      emptyMetaRequestRef.current = null;
    }
    activeLineModesRef.current = nextModes;
    setLineModes(nextModes);
    viewStateIntentRevisionRef.current += 1;
    setViewStateReadyFor(viewStateKey);
    persistViewState(
      { ...(latestViewStateRef.current ?? {}), lineModes: nextModes },
      true,
      "global",
    );
  }, [persistViewState, viewStateKey]);

  const handleLineModeClick = React.useCallback((
    mode: AstrocartLineMode,
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    applyAstrocartLineModes(
      // ⌘-click on Apple, Ctrl-click elsewhere, adds a primary line family.
      toggleAstrocartLineMode(lineModes, mode, primaryModifierHeld(event)),
    );
  }, [applyAstrocartLineModes, lineModes]);

  const handleAstrocartNatalLayerVisibility = React.useCallback((
    natal: boolean,
  ) => {
    const current = latestViewStateRef.current ?? {};
    const overlays = current.overlays ?? {};
    const nextViewState: AstrocartViewState = {
      ...current,
      overlays: {
        ...overlays,
        layers: {
          ...(overlays.layers ?? {}),
          natal,
        },
      },
    };
    latestViewStateRef.current = nextViewState;
    setNatalLayerVisible(natal);
    viewStateIntentRevisionRef.current += 1;
    setViewStateReadyFor(viewStateKey);
    lastVisibilitySignatureRef.current = null;
    iframeRef.current?.contentWindow?.postMessage(
      {
        type: "aries.setVisibilityFilters",
        filters: { layers: { natal } },
      },
      "*",
    );
    persistViewState(nextViewState, true, "global");
  }, [persistViewState, viewStateKey]);

  const handleAstrocartDynamicLayerVisibility = React.useCallback((
    dynamic: boolean,
  ) => {
    const current = latestViewStateRef.current ?? {};
    const overlays = current.overlays ?? {};
    const enabledLayers = canonicalAstrocartSpecRef.current?.dynamicLayers.filter(
      (layer) => layer.enabled,
    ) ?? [];
    const layers = {
      ...(overlays.layers ?? {}),
      dynamic,
      transit: dynamic && enabledLayers.some(dynamicLayerDrawsTransits),
      progression: dynamic && enabledLayers.some(dynamicLayerDrawsProgressions),
    };
    const nextViewState: AstrocartViewState = {
      ...current,
      overlays: { ...overlays, layers },
    };
    latestViewStateRef.current = nextViewState;
    setDynamicLayerVisible(dynamic);
    viewStateIntentRevisionRef.current += 1;
    setViewStateReadyFor(viewStateKey);
    lastVisibilitySignatureRef.current = null;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "aries.setVisibilityFilters", filters: { layers } },
      "*",
    );
    persistViewState(nextViewState, true, "global");
  }, [persistViewState, viewStateKey]);

  const previousLayerDocumentIdsRef = React.useRef<string[]>(layerDocumentIds);
  React.useEffect(() => {
    if (!active || !viewStateReady) return;
    const previous = previousLayerDocumentIdsRef.current;
    previousLayerDocumentIdsRef.current = layerDocumentIds;
    if (layerDocumentIds.some((id) => !previous.includes(id))) {
      handleAstrocartDynamicLayerVisibility(true);
    }
    const removed = previous.filter((id) => !layerDocumentIds.includes(id));
    if (removed.length === 0) return;
    const current = latestViewStateRef.current;
    const hiddenLayerIds = current?.overlays?.filters?.hiddenLayerIds?.filter(
      (id) => !removed.includes(id),
    );
    if (!current || hiddenLayerIds?.length === current.overlays?.filters?.hiddenLayerIds?.length) return;
    const nextViewState: AstrocartViewState = {
      ...current,
      overlays: {
        ...current.overlays,
        filters: { ...current.overlays?.filters, hiddenLayerIds },
      },
    };
    latestViewStateRef.current = nextViewState;
    setHiddenLayerIds(hiddenLayerIds ?? []);
    iframeRef.current?.contentWindow?.postMessage(
      { type: "aries.setVisibilityFilters", filters: { hiddenLayerIds } },
      "*",
    );
    persistViewState(nextViewState, true, "all");
  }, [active, handleAstrocartDynamicLayerVisibility, linkedDocumentsKey,
    persistViewState, viewStateReady]);

  const handleAstrocartLinkedLayerVisibility = React.useCallback((
    sourceDocumentId: string,
    visible: boolean,
  ) => {
    const current = latestViewStateRef.current ?? {};
    const overlays = current.overlays ?? {};
    const hidden = new Set(overlays.filters?.hiddenLayerIds ?? []);
    if (visible) hidden.delete(sourceDocumentId);
    else hidden.add(sourceDocumentId);
    const hiddenLayerIds = [...hidden];
    const nextViewState: AstrocartViewState = {
      ...current,
      overlays: {
        ...overlays,
        filters: { ...overlays.filters, hiddenLayerIds },
      },
    };
    latestViewStateRef.current = nextViewState;
    setHiddenLayerIds(hiddenLayerIds);
    viewStateIntentRevisionRef.current += 1;
    lastVisibilitySignatureRef.current = null;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "aries.setVisibilityFilters", filters: { hiddenLayerIds } },
      "*",
    );
    persistViewState(nextViewState, true, "all");
  }, [persistViewState]);

  const lastSelectedLayerDocumentIdRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!active || !viewStateReady) return;
    if (lastSelectedLayerDocumentIdRef.current === selectedLayerDocumentId) return;
    lastSelectedLayerDocumentIdRef.current = selectedLayerDocumentId;
    if (!selectedLayerDocumentId) return;
    if (latestViewStateRef.current?.overlays?.layers?.dynamic === false) {
      handleAstrocartDynamicLayerVisibility(true);
    }
    if (latestViewStateRef.current?.overlays?.filters?.hiddenLayerIds?.includes(
      selectedLayerDocumentId,
    )) {
      handleAstrocartLinkedLayerVisibility(selectedLayerDocumentId, true);
    }
  }, [active, handleAstrocartDynamicLayerVisibility,
    handleAstrocartLinkedLayerVisibility, selectedLayerDocumentId, viewStateReady]);

  const handleAstrocartStandardViewReset = React.useCallback(() => {
    const standardModes = [...ASTROCART_DEFAULT_LINE_MODES];
    for (const [requestedMode, request] of modeDataRequestsRef.current) {
      if (standardModes.includes(requestedMode)) continue;
      request.controller.abort();
      modeDataRequestsRef.current.delete(requestedMode);
    }
    const current = latestViewStateRef.current ?? {};
    const nextViewState: AstrocartViewState = {
      ...current,
      projection: "globe",
      lineModes: standardModes,
      overlays: {
        ...(current.overlays ?? {}),
        parans: false,
        asterisms: false,
        aspects: false,
        zeniths: false,
        localSpaceOppositions: false,
        layers: {
          natal: true,
          transit: false,
          progression: false,
        },
        filters: {
          points: null,
          kinds: null,
          aspects: null,
          techniques: null,
        },
      },
      legend: {
        collapsed: true,
        userSet: false,
      },
    };
    activeLineModesRef.current = standardModes;
    latestViewStateRef.current = nextViewState;
    setLineModes(standardModes);
    setNatalLayerVisible(true);
    viewStateIntentRevisionRef.current += 1;
    setViewStateReadyFor(viewStateKey);
    lastVisibilitySignatureRef.current = null;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "aries.applyState", state: nextViewState },
      "*",
    );
    persistViewState(nextViewState, true, "all");
  }, [persistViewState, viewStateKey]);

  const handleAstrocartMapViewReset = React.useCallback(() => {
    if (!active || !viewStateReady) return;
    iframeRef.current?.contentWindow?.postMessage(
      { type: "aries.resetView" },
      "*",
    );
  }, [active, viewStateReady]);

  React.useEffect(() => {
    const timerRefs = saveViewStateTimerRefs.current;
    return () => {
      for (const scope of ["camera", "global", "all"] as const) {
        const timer = timerRefs[scope];
        if (timer == null) continue;
        window.clearTimeout(timer);
        timerRefs[scope] = null;
      }
      const current = latestViewStateRef.current;
      if (current) {
        void storeAstrocartViewState(documentId, current, "camera")
          .catch(() => undefined);
      }
    };
  }, [documentId]);

  const pushCachedModeData = React.useCallback(() => {
    const context = activeDataContextRef.current;
    const targetWindow = iframeRef.current?.contentWindow;
    if (!mapHostActiveRef.current || !context || !targetWindow) return;

    const needsOverlay = needsIndependentAstrocartOverlay(context.lineModes);
    const emptyModeEntry =
      needsOverlay &&
      emptyModeDataCacheRef.current?.sessionRevision === context.sessionRevision &&
      emptyModeDataCacheRef.current.configurationRevision ===
        context.configurationRevision
        ? emptyModeDataCacheRef.current
        : null;
    let fallbackMeta =
      emptyModeEntry?.payload.meta ??
      (
        astrocartMetaCacheRef.current?.sessionRevision === context.sessionRevision &&
        astrocartMetaCacheRef.current.configurationRevision ===
          context.configurationRevision
          ? astrocartMetaCacheRef.current.meta
          : undefined
      );
    if (!fallbackMeta) {
      for (const [mode, entry] of modeDataCacheRef.current) {
        const expectedModeSpecKey = astrocartModeSpecKey(
          context.modeSpecKeys,
          mode,
        );
        if (
          entry.sessionRevision === context.sessionRevision &&
          (
            expectedModeSpecKey == null ||
            entry.modeSpecKey === expectedModeSpecKey
          ) &&
          entry.payload.meta
        ) {
          fallbackMeta = entry.payload.meta;
          break;
        }
      }
    }
    const composed = composeAstrocartModePayload(
      context.lineModes,
      context.sessionRevision,
      context.modeSpecKeys,
      modeDataCacheRef.current,
      fallbackMeta,
      astrocartConfigurationRef.current,
      emptyModeEntry?.payload,
    );
    const readyForRevision = composed.complete &&
      (!needsOverlay || emptyModeEntry != null);
    const previousGeneration = lastRenderedDataGenerationRef.current;
    if (
      !readyForRevision &&
      previousGeneration != null &&
      previousGeneration !== context.dataGenerationKey
    ) {
      // A session/spec rebuild keeps its previous coherent map until all
      // selected previews are ready. Removing a mode can reuse the remaining
      // independent caches immediately; adding one waits for that preview.
      setLinesPushedFor(null);
      return;
    }

    const dataSignature = [
      context.dataGenerationKey,
      ...context.lineModes.map((mode) => {
        const entry = modeDataCacheRef.current.get(mode);
        return `${mode}:${entry?.precision ?? "missing"}`;
      }),
      needsOverlay
        ? `dynamic-only:${emptyModeEntry?.precision ?? "missing"}`
        : "",
    ].join("|");
    if (lastRenderedDataSignatureRef.current === dataSignature) {
      setLinesPushedFor(readyForRevision ? context.dataGenerationKey : null);
      return;
    }

    const meta = composed.payload.meta;
    const nextUntimedModes = untimedUnavailableModes(meta);
    setUntimedModes((previous) => (
      previous.join("|") === nextUntimedModes.join("|") ? previous : nextUntimedModes
    ));
    // Line payloads are geometry snapshots and can finish out of order (Local
    // Space is intentionally independent). Theme ownership stays with the live
    // theme store + display-style endpoint so stale geometry cannot roll it back.
    targetWindow.postMessage({ type: "aries.setData", payload: composed.payload }, "*");
    if (latestDisplayStyleRef.current) {
      targetWindow.postMessage(
        { type: "aries.setDisplayStyle", payload: latestDisplayStyleRef.current },
        "*",
      );
    }
    const savedCenter = latestViewStateRef.current?.center;
    const hasSavedCenter = typeof savedCenter?.lng === "number" && typeof savedCenter.lat === "number";
    if (
      !initialCenterAppliedRef.current &&
      !hasSavedCenter &&
      typeof meta?.lat === "number" &&
      typeof meta.lon === "number"
    ) {
      targetWindow.postMessage({ type: "aries.setCenter", lat: meta.lat, lon: meta.lon }, "*");
      initialCenterAppliedRef.current = true;
    }
    targetWindow.postMessage({ type: "aries.setStatePersistence", enabled: true }, "*");
    lastRenderedDataGenerationRef.current = context.dataGenerationKey;
    lastRenderedDataSignatureRef.current = dataSignature;
    setLinesPushedFor(readyForRevision ? context.dataGenerationKey : null);
  }, []);

  React.useEffect(() => {
    if (!active || !viewStateReady) return;
    pushCachedModeData();

    const payloadMatchesCurrentSpec = (
      payload: AstrocartGeoJsonPayload,
      mode: AstrocartLineMode | null = null,
    ): boolean => {
      if (mode) {
        const expectedModeSpecKey = astrocartModeSpecKey(
          modeSpecKeysRef.current,
          mode,
        );
        const receivedModeSpecKey = astrocartPayloadModeSpecKey(payload, mode);
        if (expectedModeSpecKey != null && receivedModeSpecKey != null) {
          return expectedModeSpecKey === receivedModeSpecKey;
        }
      }
      const expected = astrocartConfigurationRef.current?.specKey;
      const received = payload.meta?.specKey;
      return (
        typeof expected !== "string" ||
        typeof received !== "string" ||
        expected === received
      );
    };

    const ensureModeData = (mode: AstrocartLineMode) => {
      const expectedModeSpecKey = astrocartModeSpecKey(
        modeSpecKeysRef.current,
        mode,
      );
      const cached = modeDataCacheRef.current.get(mode);
      if (
        cached?.sessionRevision === sessionRevision &&
        (
          expectedModeSpecKey == null ||
          cached.modeSpecKey === expectedModeSpecKey
        ) &&
        cached.precision === ASTROCART_RETAINED_TERMINAL_PRECISION
      ) return;
      const existing = modeDataRequestsRef.current.get(mode);
      if (
        existing?.sessionRevision === sessionRevision &&
        (
          expectedModeSpecKey == null ||
          existing.modeSpecKey == null ||
          existing.modeSpecKey === expectedModeSpecKey
        )
      ) return;
      existing?.controller.abort();

      const request: AstrocartModeRequest = {
        sessionRevision,
        modeSpecKey: expectedModeSpecKey,
        controller: new AbortController(),
      };
      modeDataRequestsRef.current.set(mode, request);
      const requestIsCurrent = () => {
        const currentModeSpecKey = astrocartModeSpecKey(
          modeSpecKeysRef.current,
          mode,
        );
        return (
          !request.controller.signal.aborted &&
          modeDataRequestsRef.current.get(mode) === request &&
          mapHostActiveRef.current &&
          activeDataContextRef.current?.sessionRevision === sessionRevision &&
          (
            request.modeSpecKey == null ||
            currentModeSpecKey == null ||
            request.modeSpecKey === currentModeSpecKey
          )
        );
      };
      const responseModeSpecKey = (
        payload: AstrocartGeoJsonPayload,
      ): string | null => (
        astrocartPayloadModeSpecKey(payload, mode) ?? request.modeSpecKey
      );

      void (async () => {
        try {
          let entry = modeDataCacheRef.current.get(mode);
          if (
            !entry ||
            entry.sessionRevision !== sessionRevision ||
            (
              expectedModeSpecKey != null &&
              entry.modeSpecKey !== expectedModeSpecKey
            )
          ) {
            const preview = await fetchAstrocartModePayload(
              documentId,
              mode,
              "preview",
              request.controller.signal,
            );
            if (!requestIsCurrent() || !payloadMatchesCurrentSpec(preview, mode)) return;
            entry = {
              sessionRevision,
              modeSpecKey: responseModeSpecKey(preview),
              precision: "preview",
              payload: preview,
            };
            modeDataCacheRef.current.set(mode, entry);
            if (preview.meta) {
              astrocartMetaCacheRef.current = {
                sessionRevision,
                configurationRevision,
                meta: preview.meta,
              };
            }
            pushCachedModeData();
          }

          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, ASTROCART_REFINEMENT_DELAY_MS);
          });
          if (!requestIsCurrent()) return;
          if (!activeDataContextRef.current?.lineModes.includes(mode)) return;
          const interactive = await fetchAstrocartModePayload(
            documentId,
            mode,
            ASTROCART_RETAINED_TERMINAL_PRECISION,
            request.controller.signal,
          );
          if (
            !requestIsCurrent() ||
            !payloadMatchesCurrentSpec(interactive, mode)
          ) return;
          modeDataCacheRef.current.set(mode, {
            sessionRevision,
            modeSpecKey: responseModeSpecKey(interactive),
            precision: ASTROCART_RETAINED_TERMINAL_PRECISION,
            payload: interactive,
          });
          if (interactive.meta) {
            astrocartMetaCacheRef.current = {
              sessionRevision,
              configurationRevision,
              meta: interactive.meta,
            };
          }
          pushCachedModeData();
        } catch (err) {
          if (isAbortError(err, request.controller.signal)) return;
          console.error(`[acg:${mode}]`, err);
        } finally {
          if (modeDataRequestsRef.current.get(mode) === request) {
            modeDataRequestsRef.current.delete(mode);
          }
        }
      })();
    };

    const ensureEmptyMeta = () => {
      const cached = emptyModeDataCacheRef.current;
      if (
        cached?.sessionRevision === sessionRevision &&
        cached.configurationRevision === configurationRevision &&
        cached.precision === ASTROCART_RETAINED_TERMINAL_PRECISION
      ) return;
      const existing = emptyMetaRequestRef.current;
      if (
        existing?.sessionRevision === sessionRevision &&
        existing.configurationRevision === configurationRevision
      ) return;
      existing?.controller.abort();
      const request: AstrocartMetaRequest = {
        sessionRevision,
        configurationRevision,
        controller: new AbortController(),
      };
      emptyMetaRequestRef.current = request;
      const requestIsCurrent = () => (
        !request.controller.signal.aborted &&
        mapHostActiveRef.current &&
        emptyMetaRequestRef.current === request &&
        activeDataContextRef.current?.sessionRevision === sessionRevision &&
        activeDataContextRef.current.configurationRevision ===
          configurationRevision &&
        needsIndependentAstrocartOverlay(activeDataContextRef.current.lineModes)
      );
      void (async () => {
        try {
          let entry = emptyModeDataCacheRef.current;
          if (
            !entry ||
            entry.sessionRevision !== sessionRevision ||
            entry.configurationRevision !== configurationRevision
          ) {
            const preview = await fetchAstrocartModePayload(
              documentId,
              null,
              "preview",
              request.controller.signal,
            );
            if (!requestIsCurrent() || !payloadMatchesCurrentSpec(preview)) return;
            entry = {
              sessionRevision,
              configurationRevision,
              precision: "preview",
              payload: preview,
            };
            emptyModeDataCacheRef.current = entry;
            if (preview.meta) {
              astrocartMetaCacheRef.current = {
                sessionRevision,
                configurationRevision,
                meta: preview.meta,
              };
            }
            pushCachedModeData();
          }

          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, ASTROCART_REFINEMENT_DELAY_MS);
          });
          if (!requestIsCurrent()) return;
          const interactive = await fetchAstrocartModePayload(
            documentId,
            null,
            ASTROCART_RETAINED_TERMINAL_PRECISION,
            request.controller.signal,
          );
          if (
            !requestIsCurrent() ||
            !payloadMatchesCurrentSpec(interactive)
          ) return;
          emptyModeDataCacheRef.current = {
            sessionRevision,
            configurationRevision,
            precision: ASTROCART_RETAINED_TERMINAL_PRECISION,
            payload: interactive,
          };
          if (interactive.meta) {
            astrocartMetaCacheRef.current = {
              sessionRevision,
              configurationRevision,
              meta: interactive.meta,
            };
          }
          pushCachedModeData();
        } catch (err) {
          if (isAbortError(err, request.controller.signal)) return;
          console.error("[acg:dynamic-only]", err);
        } finally {
          if (emptyMetaRequestRef.current === request) emptyMetaRequestRef.current = null;
        }
      })();
    };

    if (needsIndependentAstrocartOverlay(lineModes)) ensureEmptyMeta();
    for (const mode of lineModes) ensureModeData(mode);
  }, [
    active,
    configurationRevision,
    dataGenerationKey,
    documentId,
    lineModes,
    pushCachedModeData,
    sessionRevision,
    viewStateReady,
  ]);

  // Eclipse shadow-path overlay — fetch the daemon-computed GeoJSON
  // (eclipsepath.build_solar_eclipse_path_geojson via /api/astrocart/
  // eclipse-path) and push it through the postMessage twin of wx's
  // RunScript setEclipseData (astrocartframe.py:442-456). Every solar
  // eclipse, partial ones included, returns a collection. map.html owns the
  // path and curve layers and frames a newly opened eclipse once.
  // ACG line-mode changes reuse that eclipse payload and preserve the camera.
  React.useEffect(() => {
    if (!active || !iframeReady || !linesPushed) return;
    if (!eclipseEvent) {
      // A reused map reopened without an eclipse drops the one it shows,
      // with its caption; the camera stays.
      if (completedEclipseKeyRef.current?.startsWith(`${mapInstanceKey}:`)) {
        iframeRef.current?.contentWindow?.postMessage({ type: "aries.setEclipseData", payload: null }, "*");
      }
      completedEclipseKeyRef.current = null;
      return;
    }
    const eclipseKey = `${mapInstanceKey}:${eclipseEvent.jdUt}:${eclipseEvent.retflag ?? 0}`;
    if (completedEclipseKeyRef.current === eclipseKey) return;
    const controller = new AbortController();
    const targetWindow = iframeRef.current?.contentWindow;
    if (!targetWindow) return;
    const search = new URLSearchParams({
      jd: String(eclipseEvent.jdUt),
      retflag: String(eclipseEvent.retflag ?? 0),
    });
    daemonFetch(`${daemonBaseUrl()}/api/astrocart/eclipse-path?${search.toString()}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then((r) => {
        if (!r.ok) throw new Error(`eclipse path fetch failed: ${r.status}`);
        return r.json();
      })
      .then((geojson) => {
        if (controller.signal.aborted || iframeRef.current?.contentWindow !== targetWindow) return;
        targetWindow.postMessage({ type: "aries.setEclipseData", payload: geojson }, "*");
        completedEclipseKeyRef.current = eclipseKey;
      })
      .catch((err) => {
        if (isAbortError(err, controller.signal)) return;
        console.error("[acg-eclipse]", err);
      });
    return () => controller.abort();
  }, [active, eclipseEvent, iframeReady, linesPushed, mapInstanceKey]);

  // Right-click "here" actions. map.html's #acg-menu posts outbound intents up
  // to this parent ({source:'aries-acg', payload:{type:'here', action, lon,
  // lat, placeName}}) — the iframe twin of wx's morinus://acg/ navigation
  // bridge (astrocartframe.py:534). The four 'here' actions route to the daemon
  // (runAstrocartHereCommand -> on_astrocart_here_request parity). The daemon
  // opens and activates the new child; the command commits the tree, active id
  // and first snapshot together so the new tab never shows the previous
  // chart's positions (relocation/solar_return/transit open a child; set_pob
  // mutates the radix in place while this retained map stays active and
  // refreshes from the daemon's session.changed event). Shortcut payloads re-enter workspace
  // keyboard dispatch so the same handlers work with iframe focus;
  // line-click payloads remain deferred.
  React.useEffect(() => {
    function onMessage(event: MessageEvent) {
      const win = iframeRef.current?.contentWindow;
      // Only trust messages from THIS map iframe's window.
      if (!win || event.source !== win) return;
      const data = event.data as
        | {
            source?: string;
            payload?: {
              type?: string;
              action?: string;
              enabled?: boolean;
              detail?: Record<string, unknown>;
              lon?: number;
              lat?: number;
              placeName?: string;
              state?: AstrocartViewState;
              reason?: string;
              eventType?: "keydown" | "keyup";
              key?: string;
              code?: string;
              shiftKey?: boolean;
              metaKey?: boolean;
              ctrlKey?: boolean;
              altKey?: boolean;
              repeat?: boolean;
              requestId?: string;
              ok?: boolean;
              atlas?: AstrocartPrintAtlas;
              data?: ArrayBuffer;
              width?: number;
              height?: number;
              error?: string;
            };
          }
        | undefined;
      if (!data || data.source !== "aries-acg") return;
      const payload = data.payload;
      if (!payload) return;
      if (payload.type === "ruler-diagnostic" && window.__ARIES_NATIVE_PERF__ === true) {
        void resolveShellHost().recordFrontendPerf({
          name: "astrocart-ruler-diagnostic",
          at: performance.now(),
          detail: payload.detail ?? {},
        }).catch(() => {});
        return;
      }
      if (payload.type === "print-atlas" && payload.requestId) {
        const atlas = payload.ok === true &&
          Array.isArray(payload.atlas?.pages) &&
          payload.atlas.pages.length >= 1 &&
          payload.atlas.pages.every((page) =>
            typeof page.dataUrl === "string" &&
            page.dataUrl.startsWith("data:image/png;base64,") &&
            page.containsAstrology === true
          )
          ? payload.atlas
          : null;
        settlePrintAtlasRequest(
          payload.requestId,
          atlas,
          atlas
            ? undefined
            : payload.error || (payload.ok === true
              ? "map returned an invalid atlas"
              : "map could not render the atlas"),
        );
        return;
      }
      if (payload.type === "ruler" && typeof payload.enabled === "boolean") {
        setRulerEnabled(payload.enabled);
        return;
      }
      if (payload.type === "viewport-capture" && payload.requestId) {
        const pending = viewportCaptureRequestsRef.current.get(payload.requestId);
        if (!pending) return;
        viewportCaptureRequestsRef.current.delete(payload.requestId);
        window.clearTimeout(pending.timer);
        if (payload.ok && payload.data instanceof ArrayBuffer) {
          pending.resolve({
            bytes: new Uint8Array(payload.data),
            width: Number(payload.width) || 0,
            height: Number(payload.height) || 0,
          });
        } else {
          pending.reject(new Error(payload.error || "map viewport capture failed"));
        }
        return;
      }
      if (payload.type === "top-controls-rect") {
        const dock = astrocartNavbarDockFromPayload(payload);
        if (dock) setNavbarDock(dock);
        return;
      }
      if (payload.type === "ambient-key") {
        window.dispatchEvent(
          new CustomEvent("aries://embedded-ambient-key", { detail: payload }),
        );
        return;
      }
      if (payload.type === "navigation-key" || payload.type === "navigation-blur") {
        const navigation = navbarRef.current;
        if (!active || !selectedLayerDocumentId || !navigation) return;
        if (payload.type === "navigation-blur") {
          for (const key of ["left", "right", "up", "down"] as const) {
            navigation.onNavigateHintEnd?.(key);
          }
          return;
        }
        if (payload.key === "space") {
          if (payload.eventType === "keydown" && !payload.shiftKey && !payload.altKey &&
              !payload.ctrlKey && !payload.metaKey) navigation.onResetCursor?.();
          return;
        }
        if (payload.key !== "left" && payload.key !== "right" &&
            payload.key !== "up" && payload.key !== "down") return;
        if (payload.ctrlKey || payload.metaKey) return;
        if (payload.eventType === "keydown") {
          navigation.onNavigateHint?.(payload.key, {
            shift: payload.shiftKey,
            alt: payload.altKey,
          });
        } else if (payload.eventType === "keyup") {
          navigation.onNavigateHintEnd?.(payload.key);
        }
        return;
      }
      if (payload.type === "shortcut") {
        window.dispatchEvent(
          new CustomEvent(EMBEDDED_MANIFEST_SHORTCUT_EVENT, {
            detail: payload,
          }),
        );
        return;
      }
      if (payload.type === "perf") {
        console.info("[acg-perf]", payload.reason ?? "snapshot", payload.state);
        return;
      }
      if (payload.type === "frame-record") {
        relayMapFrameRecord(payload);
        return;
      }
      if (payload.type === "ready") {
        if (url) setReadyUrl(url);
        // The speed log's gesture frame record also times the map's gestures.
        if (frameRecord.enabled()) win.postMessage({ type: "aries.setFrameRecord", enabled: true }, "*");
        const canonicalSpec = canonicalAstrocartSpecRef.current;
        if (mapHostActiveRef.current && canonicalSpec) {
          // The child emits ready only after MapLibre replays any queued
          // applyState payload. Reassert canonical spec visibility here so a
          // stale retained overlay snapshot can never win that final race.
          applyAstrocartSpecVisibility(canonicalSpec, true);
        }
        return;
      }
      if (payload.type === "presented") {
        if (url) setPresentedMapUrl(url);
        return;
      }
      if (payload.type === "state" && payload.state) {
        const reason = payload.reason ?? "state";
        const scope: AstrocartViewStateScope =
          reason === "moveend" || reason === "reset-view"
            ? "camera"
            : (
              reason === "projection" ||
              reason === "legend" ||
              reason === "overlay-parans" ||
              reason === "overlay-asterisms"
            )
              ? "global"
              : "all";
        if (!active && scope !== "global") return;
        const nextViewState: AstrocartViewState = {
          ...payload.state,
          distanceUnits: latestViewStateRef.current?.distanceUnits ?? payload.state.distanceUnits,
          lineModes: activeLineModesRef.current,
        };
        if (scope === "global") {
          viewStateIntentRevisionRef.current += 1;
          // Explicit chrome intent can arrive during first restore. It already
          // painted in the child, so let it become the current retained state
          // instead of waiting for an older GET to finish.
          if (active) setViewStateReadyFor(viewStateKey);
        }
        persistViewState(nextViewState, scope === "global", scope);
        if (
          reason === "overlay-parans" &&
          typeof payload.state.overlays?.parans === "boolean"
        ) {
          queueAstrocartParanIntent(payload.state.overlays.parans);
        }
        if (active) {
          setNatalLayerVisible((current) =>
            payload.state?.overlays?.layers?.natal ?? current
          );
        }
        return;
      }
      if (payload.type !== "here") return;
      const action = payload.action;
      if (typeof payload.lon !== "number" || typeof payload.lat !== "number") return;
      if (action === "set_default_loc") {
        void setDefaultLocationFromMap(payload.lon, payload.lat, payload.placeName ?? "")
          .catch((err) => console.error("[acg-default-location]", err));
        return;
      }
      if (
        action !== "relocation" &&
        action !== "solar_return" &&
        action !== "transit" &&
        action !== "set_pob"
      ) {
        return;
      }
      void runAstrocartHereCommand(
        documentId,
        action,
        payload.lon,
        payload.lat,
        payload.placeName ?? "",
      ).catch((err) => console.error("[acg-here]", err));
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [
    active,
    applyAstrocartSpecVisibility,
    documentId,
    persistViewState,
    queueAstrocartParanIntent,
    settlePrintAtlasRequest,
    selectedLayerDocumentId,
    url,
    viewStateKey,
  ]);

  return (
    <div
      className={cn(
        "right-pane-split relative grid flex-1 min-h-0 bg-transparent",
        paneTrack.transitioning &&
          "transition-[grid-template-columns] duration-[var(--aries-motion-shell-duration)] ease-[var(--aries-motion-shell-ease)]",
      )}
      onTransitionEnd={paneTrack.onTransitionEnd}
      style={{
        "--right-pane-width": `${paneTrack.width}px`,
        gridTemplateColumns: paneTrack.open
          ? "minmax(0, 1fr) min(var(--right-pane-width), 50vw)"
          : "minmax(0, 1fr) 0px",
      } as React.CSSProperties}
    >
      <div className="relative min-w-0 overflow-hidden bg-background">
        {url ? (
          <iframe
            key={url}
            ref={iframeRef}
            src={url}
            title={t("toolbar.astrocartography")}
            className="h-full w-full border-0 bg-background"
            style={{ backgroundColor: "var(--background, #232428)" }}
            onLoad={() => {
              setPresentedMapUrl(null);
              setIframeLoadRevision((revision) => revision + 1);
              iframeRef.current?.contentWindow?.postMessage(
                { type: "aries.getReady" },
                "*",
              );
            }}
          />
        ) : null}
        {url && presentedMapUrl !== url ? (
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-10 bg-background"
          />
        ) : null}
        {lineModes.some((mode) => untimedModes.includes(mode)) ? (
          // The basemap stays; the clock-bound natal lines say why they are absent.
          <UntimedUnavailableNotice className="pointer-events-none absolute inset-0 z-10" />
        ) : null}
        <div
          className={cn(
            LIST_PANE_CLASSES.segmented,
            "absolute bottom-[var(--aries-pane-title-gap)] left-1/2 z-20 -translate-x-1/2 bg-background text-[length:var(--aries-font-size-small)]",
          )}
          role="group"
          aria-label={t("toolbar.astrocartLineMode")}
        >
          {ASTROCART_LINE_MODES.map((mode) => {
            const selected = lineModes.includes(mode.id);
            return (
              <button
                key={mode.id}
                type="button"
                title={t(`astrocart.mode.${mode.id}.title`)}
                aria-pressed={selected}
                onClick={(event) => handleLineModeClick(mode.id, event)}
                className={cn(
                  LIST_PANE_CLASSES.segmentedButton,
                  "min-w-[var(--aries-segmented-control-item-min-width)] text-xs",
                  selected
                    ? "bg-secondary text-secondary-foreground"
                    : "text-muted-foreground hover:bg-muted",
                )}
              >
                {t(`astrocart.mode.${mode.id}.label`)}
              </button>
            );
          })}
          <span aria-hidden className="mx-0.5 h-4 w-px self-center bg-border" />

          <button
            type="button"
            aria-label={t("astrocart.config.open")}
            title={t("astrocart.config.open")}
            aria-pressed={controlsOpen}
            onClick={toggleMapSidebar}
            className={cn(
              LIST_PANE_CLASSES.segmentedButton,
              "flex w-[var(--aries-control-height-compact)] items-center justify-center px-0",
              controlsOpen
                ? "bg-secondary text-secondary-foreground"
                : "text-muted-foreground hover:bg-muted",
            )}
          >
            <MapIcon aria-hidden className="size-3.5" />
          </button>
        </div>
        {navbar ? (
          <ModeHintRail
            {...navbar}
            cursorDatetime={steppingLayerCursor && selectedLayerDocumentId
              ? linkedCursorIsoByDocumentId[selectedLayerDocumentId] ?? navbar.cursorDatetime
              : navbar.cursorDatetime ?? (
                  selectedLayerDocumentId
                    ? linkedCursorIsoByDocumentId[selectedLayerDocumentId]
                    : null
                )}
            hasChart
            autoHideMs={0}
            placement="top"
            appearance="astrocart"
            astrocartDock={navbarDock}
            onToggleComparison={undefined}
          />
        ) : null}
      </div>

      {activePaneKind ? (
        <RightPaneSash
          width={effectivePaneWidth}
          minWidth={activePanePolicy.minContentWidth}
          onResizeStart={paneTrack.stopTransition}
          onCollapse={hideMapSidebar}
        />
      ) : null}
      <aside
        hidden={!activePaneKind}
        aria-hidden={!activePaneKind}
        data-aries-surface="panel"
        data-right-pane-module={activePaneKind ?? undefined}
        data-right-pane-role={activePaneKind ? activePanePolicy.role : undefined}
        data-sidebar-band={sidebarBand}
        className="box-border min-w-0 overflow-hidden border-l border-[color:var(--aries-titlebar-seam-rule)] bg-[var(--aries-panel-background)] pt-[var(--titlebar-pane-pad-top)] text-[color:var(--aries-panel-text)] [&>*]:bg-transparent"
        style={
          {
            "--right-pane-min-content-width": `${activePanePolicy.minContentWidth}px`,
            "--right-pane-preferred-width": `${activePanePolicy.preferredWidth}px`,
          } as React.CSSProperties
        }
      >
        {activePaneKind ? <SidebarListCorner /> : null}
        <div hidden={!controlsOpen} className="h-full">
          <AstrocartControls
            chartTitle={chartTitle}
          documentId={documentId}
          active={active}
          visible={controlsOpen}
          catalogRevision={catalogRevision}
          optionsRevision={lastOptionsChange?.seq ?? 0}
          paranIntent={paranIntent}
          lineModes={lineModes}
          natalLayerVisible={natalLayerVisible}
          dynamicLayerVisible={dynamicLayerVisible}
          hiddenLayerIds={hiddenLayerIds}
          linkedCursorIsoByDocumentId={linkedCursorIsoByDocumentId}
          selectedLayerDocumentId={selectedLayerDocumentId}
          mapViewReady={viewStateReady}
          distanceUnits={distanceUnits}
          distanceUnitsFailed={distanceUnitsFailed}
          onDistanceUnitsChange={handleDistanceUnitsChange}
          onClose={closeAstrocartControlsPane}
          onMapViewReset={handleAstrocartMapViewReset}
          onPreviewChange={handleAstrocartConfigurationPreview}
          onCanonicalChange={handleAstrocartConfigurationChange}
          onNatalLayerVisibilityChange={handleAstrocartNatalLayerVisibility}
          onDynamicLayerVisibilityChange={handleAstrocartDynamicLayerVisibility}
          onLinkedLayerVisibilityChange={handleAstrocartLinkedLayerVisibility}
          onStandardViewReset={handleAstrocartStandardViewReset}
          onRequestPrintAtlas={requestPrintAtlas}
          />
        </div>
        {featureCatalogPane && active ? (
          <FeatureCatalogPaneContent pane={featureCatalogPane} onClose={closeFeatureCatalogPane} />
        ) : null}
        {activePaneKind === "eclipses" && eclipsesPane ? (
          <RightInspectorPaneFrame kind="eclipses">
            <EclipsesView
              documentId={eclipsesPane.documentId}
              sourceName={eclipsesPane.sourceName}
              sarosRequest={eclipsesPane.sarosRequest}
              onClose={closeEclipsesPane}
            />
          </RightInspectorPaneFrame>
        ) : null}
      </aside>
    </div>
  );
});

/**
 * The single unified macOS-style title bar — one full-width overlay holding the
 * window controls + the chart title, with the native traffic lights overlaid on
 * its left (Tauri `titleBarStyle: "Overlay"`). This matches the wx desktop's
 * unified titlebar and the standard modern desktop-app pattern: lights · sidebar
 * toggle · centred "Name · Kind · datetime · Age" · edit/inspector/notes. The
 * bar floats over the app grid, spanning sidebar + content. The shadcn sidebar
 * interior is padded below that compact plane in CSS.
 * `data-tauri-drag-region` makes the empty areas drag the window; the buttons
 * stay clickable. In a plain browser there are no lights — it's just the header.
 */
const NO_RECENT_CHARTS: RecentChartItem[] = [];

export function UnifiedTitleBar({
  chart,
  activeDoc,
  chartLaunchParent = null,
  manifest,
  overlay = false,
  onOpenSettings,
  onMenuCommand,
  isMenuCommandEnabled,
  recentCharts = NO_RECENT_CHARTS,
  canCopyChart = false,
  onCopyChart,
  dateConvention = "current",
  chartMoment,
}: {
  chart: ChartRenderSnapshot | null;
  activeDoc: WorkspaceDocument | null;
  /** The chart Search and Events act on: the tab itself, or the nearest chart
   * it derives from (an ephemeris, astrolabe or table opened from a chart). */
  chartLaunchParent?: WorkspaceDocument | null;
  manifest: WorkspaceManifest | null;
  // Full-bleed surfaces (astrocart map) want the title controls floating over
  // the content with no opaque bar — the wx WebView panel fills under the title
  // region (astrocartframe._titlebar_safe_top) and shows no separate bar. When
  // overlay, the bar is absolutely positioned and its shell background is
  // dropped; the centred title sits on its own backplate over the map.
  overlay?: boolean;
  onOpenSettings?: (tab?: SettingsTabId) => void;
  onMenuCommand: (command: string) => void;
  isMenuCommandEnabled: (command: string) => boolean;
  recentCharts?: RecentChartItem[];
  canCopyChart?: boolean;
  onCopyChart?: () => void | Promise<boolean>;
  dateConvention?: DateConvention;
  /** The active chart's moment: click its date in the title to retype it. */
  chartMoment?: ChartMomentControls | null;
}) {
  const toggleSidebar = useFrameLayoutStore((s) => s.toggleSidebar);
  const sidebarOpen = useFrameLayoutStore((s) => s.sidebarOpen);
  // The Inspector glyph lights only while the tab's home shows: the Inspector,
  // or on the Graphic Ephemeris its view controls.
  const inspectorOpen = useFrameLayoutStore((s) => s.inspectorOpen);
  const ephemerisHomeShown = useWorkspaceStore((s) => s.ephemerisControlsPane !== null);
  const homeShown = inspectorOpen || ephemerisHomeShown;
  const notesPaneOpen = useFrameLayoutStore((s) => s.notesPaneOpen);
  // The Inspector glyph's place is a band tuner trial; the outer end ships.
  const inspectorGlyphPlace = useSidebarBandStore((s) => s.inspectorPlace);
  const requestChartEditor = useWorkspaceStore((s) => s.requestChartEditor);
  const chartEventsPane = useWorkspaceStore((s) => s.chartEventsPane);
  const eventsOwner = useDaemonWorkspaceStore((s) => radixPaneOwner(s.documents, activeDoc?.id ?? null));
  const transitSearchPane = useWorkspaceStore((s) => s.transitSearchPane);
  const openTransitSearchPane = useWorkspaceStore((s) => s.openTransitSearchPane);
  const closeTransitSearchPane = useWorkspaceStore((s) => s.closeTransitSearchPane);
  // Phone layout: the bottom navigation owns the launcher and inspector toggles.
  const mobile = useMobileLayout();
  const vanillaMode = useVanillaMode().active;
  const captionActionsRef = useRef<HTMLDivElement>(null);
  // Desktop: the title sits over the chart field and keeps clear of the left
  // controls and the right glyph cluster (globals.css, titlebar-field.ts).
  const headerRef = useRef<HTMLElement>(null);
  const navigationRef = useRef<HTMLDivElement>(null);
  const titleRowRef = useRef<HTMLDivElement | null>(null);
  const measureTitleFieldRef = useRef<() => void>(() => {});
  const setTitleRow = React.useCallback((element: HTMLDivElement | null) => {
    titleRowRef.current = element;
    attachTitlebarFieldRow(element);
  }, []);
  const sideBySideCommand = useSideBySideCommand();
  const t = useT();
  const daemonDocuments = useDaemonWorkspaceStore((s) => s.documents);
  // The map (from its own tab or a layer tab stepping it) is titled by its
  // radix: name · Astrocartography · birth date/time, not a layer cursor.
  const mapTitleParts = React.useMemo(
    () => astrocartTitleParts(daemonDocuments, activeDoc?.id ?? null, dateConvention, t),
    [activeDoc?.id, daemonDocuments, dateConvention, t],
  );
  const astrolabeSuffix = useAstrolabeStore((s) =>
    activeDoc?.kind === "astrolabe" ? s.titleSuffix[activeDoc.id] ?? null : null);
  // A Graphic Ephemeris is titled with its reading-line date, published by
  // the plate's frame as it pans, zooms and steps.
  const ephemerisDate = React.useSyncExternalStore(
    subscribeGraphicEphemerisCentreDates,
    () => (activeDoc?.kind === "ephemeris" ? graphicEphemerisCentreDate(activeDoc.id) : null),
    () => null,
  );
  const ephemerisDateText = ephemerisDate ? formatIsoDateDisplay(ephemerisDate, dateConvention) : null;
  const titledParts = mapTitleParts ?? buildTitleParts(chart, activeDoc, t);
  const baseParts = ephemerisDateText ? [...titledParts, ephemerisDateText] : titledParts;
  // The field edits a positive-year ISO date; a BC plate date is shown only.
  const momentControls = React.useMemo<ChartMomentControls | null | undefined>(
    () => activeDoc?.kind === "ephemeris"
      ? (chartMoment && ephemerisDate && /^\d{4}-/.test(ephemerisDate)
        ? { ...chartMoment, cursorIso: ephemerisDate, steps: "ephemeris" }
        : null)
      : chartMoment,
    [activeDoc?.kind, chartMoment, ephemerisDate],
  );
  // The title's date and time is the chart's moment: a click retypes it.
  const titleMomentDate = !mapTitleParts && momentControls?.cursorIso
    ? formatIsoDateDisplay(momentControls.cursorIso.slice(0, 10), dateConvention)
    : null;
  const renderTitleText = React.useCallback((text: string): React.ReactNode => {
    const split = titleMomentDate ? splitTitleMoment(text, titleMomentDate) : null;
    if (!split || !momentControls?.cursorIso) return text;
    return (
      <>
        {split.before}
        <TitleMomentText text={split.moment} controls={momentControls} />
        {split.after}
      </>
    );
  }, [momentControls, titleMomentDate]);
  const parts = astrolabeSuffix ? [...baseParts, astrolabeSuffix] : baseParts;
  const transparentBackplate = overlay || isChartBearingSurfaceDocument(activeDoc);
  // Mark the native platform explicitly: macOS reserves the leading traffic
  // lights, while Windows reserves the measured trailing caption controls.
  useLayoutEffect(() => {
    if (!resolveShellHost().capabilities.nativeWindowChrome) return;
    const root = document.documentElement;
    const platform = resolveNativeShellPlatform();
    const captionActions = captionActionsRef.current;
    root.classList.add("is-tauri");
    if (platform) root.classList.add(`is-${platform}`);
    const setCaptionInset = (inset: number) => {
      captionActions?.style.setProperty("margin-right", `${inset}px`);
      measureTitleFieldRef.current();
    };
    let stopCaptionInset = () => {};
    if (platform === "windows") {
      setCaptionInset(resolveWindowsCaptionInset());
      stopCaptionInset = subscribeWindowsCaptionInset(setCaptionInset);
    }
    return () => {
      stopCaptionInset();
      root.classList.remove("is-tauri");
      if (platform) root.classList.remove(`is-${platform}`);
      captionActions?.style.removeProperty("margin-right");
    };
  }, []);
  // The reserves change only when a cluster or the window changes size; a
  // sidebar drag moves the field edges, never these.
  useLayoutEffect(() => {
    const header = headerRef.current;
    const navigation = navigationRef.current;
    const cluster = captionActionsRef.current;
    const row = titleRowRef.current;
    if (mobile || !header || !navigation || !cluster || !row) return;
    const measure = () => {
      row.style.setProperty("--titlebar-left-reserve", `${navigation.offsetLeft + navigation.offsetWidth}px`);
      row.style.setProperty("--titlebar-right-reserve", `${header.clientWidth - cluster.offsetLeft}px`);
      const rightReserve = row.style.getPropertyValue("--titlebar-right-reserve");
      // The right sidebar's band title reads the same reserve (globals.css,
      // [data-sidebar-band]). It changes only with the cluster's width, never
      // during a sash drag; an unchanged value is not rewritten.
      const root = document.documentElement;
      if (root.style.getPropertyValue("--titlebar-right-reserve") !== rightReserve) {
        root.style.setProperty("--titlebar-right-reserve", rightReserve);
      }
    };
    measure();
    measureTitleFieldRef.current = measure;
    const observer = new ResizeObserver(measure);
    for (const element of [header, navigation, cluster]) observer.observe(element);
    return () => {
      observer.disconnect();
      measureTitleFieldRef.current = () => {};
    };
  }, [mobile]);
  // Astrolabes edit their live source through the shared chart editor.
  const canEditAstrolabeSource = activeDoc?.kind === "astrolabe" &&
    daemonDocuments.some((doc) => doc.documentId === activeDoc.parentDocumentId && doc.hasChart);
  const canEdit =
    !!activeDoc &&
    activeDoc.kind !== "astrocart" &&
    activeDoc.kind !== "directions" &&
    activeDoc.kind !== "astrolabe" &&
    activeDoc.kind !== "astrolog-sphere" &&
    activeDoc.kind !== "ephemeris" &&
    activeDoc.kind !== "transit-search" &&
    activeDoc.kind !== "table";
  // Search and Events stay on every tab that has a chart behind it: a chart
  // tab searches itself, any other tab its chart (the pane opens beside the
  // tab when it shows right panes, otherwise back on that chart).
  const { activate: activateDocument } = useDaemonWorkspaceActions();
  const searchDocumentId = chartLaunchParent?.id ?? null;
  const canOpenSearch = searchDocumentId !== null && activeDoc?.kind !== "transit-search";
  const canOpenEvents = chartLaunchParent !== null && eventsOwner !== null;
  const showPaneForChart = () => {
    if (activeDoc && chartLaunchParent && !hostsRightPanes(activeDoc) && activeDoc.id !== chartLaunchParent.id) {
      // The pane opened next belongs to the chart tab being activated.
      useWorkspaceStore.getState().targetPanesAt(chartLaunchParent.id);
      activateDocument(chartLaunchParent.id);
    }
  };
  // A pane counts as shown only where this tab shows right panes.
  const panesShown = hostsRightPanes(activeDoc);
  const searchActive = panesShown && Boolean(
    searchDocumentId && transitSearchPane?.documentId === searchDocumentId,
  );
  const handleToggleSearchPane = () => {
    if (!searchDocumentId || !canOpenSearch) return;
    if (searchActive) {
      closeTransitSearchPane();
      return;
    }
    showPaneForChart();
    openTransitSearchPane({ documentId: searchDocumentId });
  };
  const eventsActive = panesShown && Boolean(eventsOwner && chartEventsPane?.documentId === eventsOwner);
  const handleToggleEventsPane = () => {
    if (!canOpenEvents) return;
    toggleChartEventsPane(activeDoc ?? null, chartLaunchParent, activateDocument);
  };
  const handleToggleInspector = () => {
    toggleWorkspaceInspector();
  };
  const inspectorButton = (
    <HeaderButton label={t("toolbar.toggleInspector")} onClick={handleToggleInspector} pressed={homeShown} shown={homeShown}>
      <TitlebarGlyph slot="inspector" className="size-[var(--morinus-header-icon-size)]" />
    </HeaderButton>
  );
  return (
    <header
      ref={headerRef}
      data-tauri-drag-region
      className={cn(
        "absolute inset-x-0 top-0 grid h-[var(--titlebar-h)] select-none items-center px-[var(--aries-titlebar-padding-x)] text-[color:var(--aries-header-text)]",
        mobile
          ? "aries-mobile-titlebar grid-cols-[auto_minmax(0,1fr)_auto]"
          : "grid-cols-[minmax(var(--titlebar-side-min-w),1fr)_minmax(0,2fr)_minmax(var(--titlebar-side-min-w),1fr)]",
      )}
    >
      <div
        data-tauri-drag-region
        data-aries-titlebar-backplate=""
        data-aries-surface={transparentBackplate ? undefined : "titlebar"}
        aria-hidden="true"
        className={cn(
          "absolute inset-0 z-[40]",
          transparentBackplate
            ? "bg-transparent"
            : "isolate bg-[var(--aries-titlebar-background)]",
        )}
      />
      {/* On macOS this starts after the native traffic lights; Windows uses the
          default leading inset and reserves its native controls on the right. */}
      <div
        ref={navigationRef}
        data-urania-target="navigation"
        data-tauri-drag-region
        className={mobile
          ? "relative z-[42] col-start-1 flex h-[var(--titlebar-h)] min-w-0 translate-y-[var(--titlebar-content-offset-y)] items-center justify-start gap-[var(--aries-titlebar-cluster-gap)]"
          : "absolute left-[var(--titlebar-left-controls-x)] top-0 z-[42] flex h-[var(--titlebar-h)] min-w-0 translate-y-[var(--titlebar-content-offset-y)] items-center justify-start gap-[var(--aries-titlebar-cluster-gap)]"}
      >
        {mobile ? null : (
          <HeaderButton label={t("toolbar.toggleSidebar")} onClick={toggleSidebar} pressed={sidebarOpen}>
            <TitlebarGlyph slot="sidebarToggle" className="size-[var(--morinus-header-icon-size)]" />
          </HeaderButton>
        )}
        {/* Browser host only: the native OS menu bar folds into one button.
            Phones reach the same menu from the bottom navigation sheet. */}
        {mobile ? null : (
          <BrowserAppMenu
            manifest={manifest}
            recentCharts={recentCharts}
            onCommand={onMenuCommand}
            isCommandEnabled={isMenuCommandEnabled}
          />
        )}
        {canEdit || canEditAstrolabeSource ? (
          <HeaderButton label={t("toolbar.editChartData")} onClick={() => { if (activeDoc) requestChartEditor({ documentId: activeDoc.id }); }}>
            <TitlebarGlyph slot="editChart" className="size-[var(--morinus-header-icon-size)]" />
          </HeaderButton>
        ) : null}
        {vanillaMode ? (
          <HeaderButton label={t("vanilla.badgeHint")} onClick={requestVanillaToggle} active>
            <IceCreamCone className="size-[var(--morinus-header-icon-size)]" />
          </HeaderButton>
        ) : null}
      </div>
      <div
        ref={setTitleRow}
        data-tauri-drag-region
        data-aries-titlebar-title-row=""
        data-title-over-field={mobile ? undefined : ""}
        className={cn(
          "z-[42] flex min-w-0 translate-y-[var(--titlebar-content-offset-y)] items-center justify-center px-[var(--aries-titlebar-title-padding-x)] text-[length:var(--aries-font-size-titlebar)] font-normal leading-none tracking-normal text-[color:var(--aries-titlebar-text)]",
          // Desktop: over the chart field, from the navigator's edge to the
          // right sidebar's edge; the phone keeps the centre column.
          mobile ? "relative col-start-2" : "absolute inset-y-0",
        )}
        style={mobile ? undefined : {
          "--titlebar-field-left": sidebarOpen ? "var(--sidebar-width)" : "0px",
        } as React.CSSProperties}
      >
        <div className="flex min-w-0 max-w-full">
          <ChartCopyControl
            label={mapTitleParts ? t("astrocart.copyMapAsPng") : undefined}
            enabled={canCopyChart && onCopyChart != null}
            onCopy={onCopyChart}
          >
            <TitleText parts={parts} twoLine={mobile} renderText={renderTitleText} />
          </ChartCopyControl>
        </div>
      </div>
      {/* Right cluster — chart options, search and right-pane toggles. */}
      <div
        ref={captionActionsRef}
        data-urania-target="toolbar"
        data-tauri-drag-region
        className="relative z-[42] col-start-3 flex min-w-0 justify-self-end translate-y-[var(--titlebar-content-offset-y)] items-center justify-end gap-[var(--aries-titlebar-cluster-gap)]"
      >
        <TitlebarOptionsMenu
          manifest={manifest}
          onCommand={onMenuCommand}
          isCommandEnabled={isMenuCommandEnabled}
          onOpenSettings={onOpenSettings}
        />
        {mobile ? (
          <MobileTitlebarOverflow
            items={[
              chart && isAspectListQueryHostDocument(activeDoc)
                ? { id: "side-by-side", label: t("chartview.sideBySide"), checked: Boolean(chart.sideBySide?.enabled),
                    run: () => sideBySideCommand({ enabled: !chart.sideBySide?.enabled }) }
                : null,
              canOpenSearch
                ? { id: "search", label: t("toolbar.search"), checked: searchActive, run: handleToggleSearchPane }
                : null,
              canOpenEvents
                ? { id: "events", label: t("chartEvents.title"), checked: eventsActive, run: handleToggleEventsPane }
                : null,
              activeDoc?.kind !== "astrocart"
                ? { id: "notes", label: t("toolbar.toggleNotes"), checked: notesPaneOpen, run: toggleWorkspaceNotes }
                : null,
            ]}
          />
        ) : (
          <>
          {chart && isAspectListQueryHostDocument(activeDoc) ? (
            <HeaderButton label={t("chartview.sideBySide")} pressed={chart.sideBySide?.enabled}
              onClick={() => sideBySideCommand({ enabled: !chart.sideBySide?.enabled })}>
              <TitlebarGlyph slot="sideBySide" className="size-[var(--morinus-header-icon-size)]" />
            </HeaderButton>
          ) : null}
          {/* The chart and sidebar glyphs share one pitch; the group gap sets
              Settings and the Inspector glyph apart from them. */}
          {canOpenSearch || canOpenEvents || activeDoc?.kind !== "astrocart" ? (
          <div
            data-tauri-drag-region
            className="flex items-center gap-[var(--aries-titlebar-cluster-gap)]"
          >
          {canOpenSearch ? (
            <HeaderButton label={t("toolbar.search")} onClick={handleToggleSearchPane} pressed={searchActive} shown={searchActive}>
              <TitlebarGlyph slot="search" className="size-[var(--morinus-header-icon-size)]" />
            </HeaderButton>
          ) : null}
          {canOpenEvents ? (
            <HeaderButton label={t("chartEvents.title")} pressed={eventsActive} shown={eventsActive} onClick={handleToggleEventsPane}>
              <TitlebarGlyph slot="events" className="size-[var(--morinus-header-icon-size)]" />
            </HeaderButton>
          ) : null}
          {activeDoc?.kind !== "astrocart" ? (
            <>
              {inspectorGlyphPlace === "inPlace" ? inspectorButton : null}
              {/* Like the N key: Notes opens with the caret in the editor. */}
              <HeaderButton label={t("toolbar.toggleNotes")} pressed={notesPaneOpen} shown={notesPaneOpen}
                onClick={() => toggleWorkspaceNotes(activeDoc ? { opener: document.activeElement, documentId: activeDoc.id } : undefined)}>
                <TitlebarGlyph slot="notes" className="size-[var(--morinus-header-icon-size)]" />
              </HeaderButton>
              {inspectorGlyphPlace === "groupEnd" ? inspectorButton : null}
            </>
          ) : null}
          </div>
          ) : null}
          {onOpenSettings ? (
            <div data-tauri-drag-region className="ml-[calc(var(--aries-titlebar-group-gap)_-_var(--aries-titlebar-cluster-gap))] flex items-center gap-[var(--aries-titlebar-cluster-gap)]">
              <HeaderButton label={t("toolbar.settings")} onClick={() => onOpenSettings()}>
                <TitlebarGlyph slot="settings" className="size-[var(--morinus-header-icon-size)]" />
              </HeaderButton>
              {/* Shipped: the panel sign sits at the outer end, on its panel's side, as the left sidebar glyph does. */}
              {inspectorGlyphPlace === "outer" && activeDoc?.kind !== "astrocart" ? inspectorButton : null}
            </div>
          ) : null}
          </>
        )}
      </div>
    </header>
  );
}

type TitlePart = string | { text: string; glyph?: boolean; title?: string };

function cleanDocumentTitle(doc: WorkspaceDocument | null, t?: TFunc): string {
  return doc ? localizedWorkspaceDocumentTitle(doc, t) : "";
}

/** Title for the Astrocart map surface: the map's radix name, the view name
 * and the radix birth date/time. Null when the active document is not the map
 * or one of its layer tabs. */
export function astrocartTitleParts(
  documents: readonly DaemonDocumentSummary[],
  activeDocumentId: string | null,
  dateConvention: DateConvention,
  t: TFunc,
): TitlePart[] | null {
  if (!activeDocumentId) return null;
  const byId = new Map(documents.map((document) => [document.documentId, document]));
  let map = byId.get(activeDocumentId);
  if (map && map.launcherKind !== "astrocart" && map.parentDocumentId) {
    map = byId.get(map.parentDocumentId);
  }
  if (!map || map.launcherKind !== "astrocart") return null;
  const radix = map.parentDocumentId ? byId.get(map.parentDocumentId) : undefined;
  const parts: TitlePart[] = [
    radix?.sourceName || map.sourceName,
    t("toolbar.astrocartography"),
  ];
  if (radix?.displayDatetime) {
    parts.push(formatIsoDateTimeDisplay(radix.displayDatetime, dateConvention));
  }
  return parts;
}

export function buildTitleParts(
  chart: ChartRenderSnapshot | null,
  activeDoc: WorkspaceDocument | null,
  t: TFunc,
): TitlePart[] {
  // Astrocart docs have no chart payload — title from the doc itself.
  if (activeDoc?.kind === "astrocart") {
    return [activeDoc.sourceName, t("toolbar.astrocartography")];
  }
  // Primary Directions docs are view-only too — title from the doc itself.
  if (activeDoc?.kind === "directions") {
    return [activeDoc.sourceName, t("toolbar.primaryDirections")];
  }
  // Astrolabe docs are view-only too — title from the doc itself.
  if (activeDoc?.kind === "astrolabe") {
    return [activeDoc.sourceName, t("toolbar.astrolabe")];
  }
  if (activeDoc?.kind === "astrolog-sphere") {
    return [activeDoc.sourceName, t("toolbar.astrologSphere")];
  }
  // Graphic Ephemeris docs are view-only too — title from the doc itself.
  if (activeDoc?.kind === "ephemeris") {
    return [activeDoc.sourceName, t("toolbar.graphicEphemeris")];
  }
  if (activeDoc?.kind === "transit-search") {
    const parts: TitlePart[] = [activeDoc.sourceName];
    if (activeDoc.searchInitialGlyph) {
      parts.push({
        text: activeDoc.searchInitialGlyph,
        glyph: true,
        title: activeDoc.searchInitialLabel,
      });
    } else if (activeDoc.searchInitialLabel) {
      parts.push(activeDoc.searchInitialLabel);
    }
    parts.push(t("toolbar.transitSearch"));
    return parts;
  }
  if (activeDoc?.kind === "table") {
    // Prefer the localized catalog name (table.<id>) over the baked English
    // "<Title> — <source>"; the source already renders as the first part.
    const tableTitle = activeDoc.titleKey ? t(activeDoc.titleKey) : activeDoc.title;
    return [activeDoc.sourceName, tableTitle || t("toolbar.table")];
  }
  if (!activeDoc) return [t("toolbar.noChartOpen")];
  if (!chart) return [cleanDocumentTitle(activeDoc, t) || activeDoc.sourceName || t("toolbar.chart")];
  const documentTitle = cleanDocumentTitle(activeDoc, t);
  if (activeDoc.isHorary) {
    const suffix = chart.document?.titleSuffix;
    if (chart.primaryChart.options.showRadixNameInCanvas) {
      return [suffix || t("toolbar.horary")];
    }
    return suffix ? [documentTitle || activeDoc.sourceName || t("toolbar.horary"), suffix] : [documentTitle || t("toolbar.horary")];
  }
  if (activeDoc.launcherKind === "pd_in_chart") {
    const parts: TitlePart[] = [documentTitle || activeDoc.sourceName || t("toolbar.chart")];
    const suffix = chart.document?.titleSuffix ?? supplementaryAnchorLabel(chart, activeDoc);
    if (suffix) parts.push(suffix);
    return parts;
  }
  // Supplementary chart document — daemon session title · daemon date/age
  // suffix. The chart object's name may intentionally remain the radix name
  // (wx event transits do this), so titlebar text must come from the document.
  if (activeDoc?.kind === "supplementary" && activeDoc.supplementaryFeatureKind) {
    const parts: TitlePart[] = [
      documentTitle || t(`supplementary.${activeDoc.supplementaryFeatureKind}`),
    ];
    const suffix = chart.document?.titleSuffix ?? supplementaryAnchorLabel(chart, activeDoc);
    if (suffix) {
      parts.push(suffix);
    }
    return parts;
  }
  if (
    (activeDoc.kind === "radix" || activeDoc.kind === "here-now") &&
    chart.primaryChart.options.showRadixNameInCanvas
  ) {
    const titleParts = chart.primaryChart.meta.titleParts ?? [chart.primaryChart.meta.name];
    return titleParts[0] === chart.primaryChart.meta.name
      ? titleParts.slice(1)
      : titleParts;
  }
  if (!chart.primaryChart.meta.name && documentTitle) {
    const suffix = chart.document?.titleSuffix;
    return suffix ? [documentTitle, suffix] : [documentTitle];
  }
  return chart.primaryChart.meta.titleParts ?? [chart.primaryChart.meta.name];
}

function supplementaryAnchorLabel(
  chart: ChartRenderSnapshot,
  activeDoc: WorkspaceDocument,
): string {
  // For a symbolic-progression child the meaningful anchor is the SIGNIFIED
  // real datetime + age (the desktop title shows Real-date/Age, derived via
  // symbolic_time — morin.py:5562). The daemon ships the prebuilt strings in
  // document.symbolicTime; prefer them so the title reads e.g. "2026-06-04 ·
  // Age 38" instead of the progressed ephemeris date.
  const symbolicTime = chart.document?.symbolicTime ?? null;
  if (symbolicTime) {
    return `${symbolicTime.signifiedDateText} · ${symbolicTime.ageText}`;
  }
  // The anchor label is the daemon-formatted comparison datetime. The daemon
  // ships meta.anchorDisplay (and dateDisplay/timeDisplay); the skin no longer
  // formats an ISO string itself.
  if (isPlainSynastryBiwheel(chart)) {
    return (
      chart.primaryChart.meta.anchorDisplay ??
      `${chart.primaryChart.meta.dateDisplay} ${chart.primaryChart.meta.timeDisplay}`
    );
  }
  if (chart.comparisonChart) {
    return (
      chart.comparisonChart.meta.anchorDisplay ??
      `${chart.comparisonChart.meta.dateDisplay} ${chart.comparisonChart.meta.timeDisplay}`
    );
  }
  return activeDoc.displayDatetime ?? chart.displayDatetime;
}

function isPlainSynastryBiwheel(chart: ChartRenderSnapshot): boolean {
  return chart.document?.compoundKind === "synastry" && Boolean(chart.comparisonChart);
}

type NavigationHintKey = "left" | "right" | "up" | "down";

type NavigationHintGroup = {
  id: string;
  unit: NavigationHintUnit;
  label: string;
  /** Units per press: the unit's custom step size (one daemon move). */
  stride?: number;
  modifiers?: { shift?: boolean; alt?: boolean };
  backwardKey: NavigationHintKey;
  forwardKey: NavigationHintKey;
  backwardLabel: string;
  forwardLabel: string;
};

export type KeyHintPlacement = "top" | "bottom";

function pngBytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (let index = 0; index < bytes.length; index += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000));
  }
  return btoa(binary);
}

/** The Astrocart map toolbar the time navbar docks under (map.html report). */
export type AstrocartNavbarDock = {
  left: number;
  right: number;
  top: number;
  bottom: number;
  limit: number;
  edge: number;
  gap: number;
  controlSize: number;
  radius: string;
  background: string;
  border: string;
};

function astrocartNavbarDockFromPayload(payload: Record<string, unknown>): AstrocartNavbarDock | null {
  const numbers = ["left", "right", "top", "bottom", "limit", "edge", "gap", "controlSize"] as const;
  const strings = ["radius", "background", "border"] as const;
  if (!numbers.every((key) => Number.isFinite(payload[key]))) return null;
  if (!strings.every((key) => typeof payload[key] === "string")) return null;
  return {
    left: payload.left as number,
    right: payload.right as number,
    top: payload.top as number,
    bottom: payload.bottom as number,
    limit: payload.limit as number,
    edge: payload.edge as number,
    gap: payload.gap as number,
    controlSize: payload.controlSize as number,
    radius: payload.radius as string,
    background: payload.background as string,
    border: payload.border as string,
  };
}

function astrocartNavbarDockStyle(
  dock: AstrocartNavbarDock,
  naturalWidth: number,
): React.CSSProperties {
  // The navbar is the toolbar's next item, laid out like flex-wrap: in the row
  // one toolbar gap after the last box while its natural width fits before the
  // Legend, otherwise on a second row under the toolbar's left edge. It keeps
  // the toolbar's box height, radius, fill and outline, is never squeezed, and
  // CSS fades whatever still exceeds the room (only on very narrow panes).
  const rowLeft = dock.right + dock.gap;
  const fitsRow = naturalWidth > 0 && naturalWidth <= dock.limit - rowLeft;
  const left = fitsRow ? rowLeft : dock.left;
  const top = fitsRow ? dock.top : dock.bottom + dock.gap;
  const room = (fitsRow ? dock.limit : dock.edge) - left;
  return {
    "--aries-navbar-dock-top": `${top}px`,
    "--aries-navbar-dock-left": `${left}px`,
    "--aries-navbar-dock-room": `${Math.max(0, room)}px`,
    "--aries-navbar-dock-height": `${dock.controlSize}px`,
    "--aries-navbar-dock-radius": dock.radius,
    "--aries-navbar-dock-bg": dock.background,
    "--aries-navbar-dock-border": dock.border,
  } as React.CSSProperties;
}

export type ModeHintRailProps = {
  visible: boolean;
  placement?: KeyHintPlacement;
  appearance?: "astrocart";
  /** Map toolbar geometry/style the Astrocart navbar docks under. */
  astrocartDock?: AstrocartNavbarDock | null;
  /** A slot in the surface's own control row (the Graphic Ephemeris header,
   * beside Birth/Current): the rail renders there, in flow, at that row's
   * height, never hidden or dragged; null while the slot mounts renders nothing. */
  slot?: HTMLElement | null;
  bottomOffset?: string;
  revealToken?: number;
  autoHideMs?: number;
  /** Shown as if hovered (the walkthrough's time step); releasing it lets auto-hide resume. */
  held?: boolean;
  overlay: boolean;
  hasChart: boolean;
  hasComparisonChart?: boolean;
  parentDocumentId?: string | null;
  comparisonSourceName?: string | null;
  viewMode?: number | null;
  chartVisualMode: WorkspaceDocument["chartVisualMode"] | null | undefined;
  launcherKind: WorkspaceDocument["launcherKind"] | null | undefined;
  compoundKind: WorkspaceDocument["compoundKind"] | null | undefined;
  compositeVariant?: WorkspaceDocument["compositeVariant"] | null;
  kind: WorkspaceDocument["kind"] | null | undefined;
  supplementaryFeatureKind: WorkspaceDocument["supplementaryFeatureKind"] | null | undefined;
  harmonicNumber?: number | null;
  harmonicProjectionMode?: "harmonic" | "varga" | null;
  cursorDatetime?: string | null;
  dateConvention?: string;
  onSetCursorMoment?: (moment: string) => Promise<boolean>;
  onSetCursorNow?: () => Promise<boolean>;
  onResetCursor?: () => void;
  /** Canonical cursor reset (the Space shortcut); a long press on the phone's step unit runs it. */
  onResetNavigation?: () => void;
  /** Phone layout: always visible in the bottom navigation bar, one selectable unit. */
  mobile?: boolean;
  modeHintLabel?: string | null;
  modeHintTitle?: string | null;
  onToggleModeHint?: () => void;
  onToggleComparison?: () => void;
  onSwitchRelationshipMode?: (variant: "midpoint" | "davison" | "synastry") => void;
  onNavigateHint?: (
    key: NavigationHintKey,
    modifiers?: { shift?: boolean; alt?: boolean },
    /** Units per press (the unit's custom step size); one move of that size. */
    stride?: number,
  ) => void;
  onNavigateHintEnd?: (key: NavigationHintKey) => void;
  /** Spotlight "current" on the active chart, for pane time controls. */
  onSetChartMoment?: (moment: string) => Promise<boolean>;
  /** The active chart's cursor (ISO), read by the navbar date stepper. */
  chartCursorDatetime?: string | null;
  /** Custom step sizes by unit, from the bar's menu (daemon display option). */
  navbarStepCounts?: NavbarStepCounts;
  /** Units the bar shows per bar family (daemon display option). */
  navbarUnits?: NavbarUnits;
  /** The editable date and time at the end of the bar (daemon display option). */
  navbarShowDate?: boolean;
  /** Writes the bar's options from its right-click menu. */
  onNavbarChange?: (patch: NavbarOptionsPatch) => void;
  onHarmonicNumberChange?: (harmonicNumber: number) => void;
  onHintInteraction?: () => void;
};

const STEP_HINT_HOLD_DELAY_MS = 260;
const STEP_HINT_HOLD_KEEPALIVE_MS = 700;
const STEP_HINT_HOLD_REPEAT_MS = 95;

export const ModeHintRail = React.memo(function ModeHintRail({
  visible,
  placement = "top",
  appearance,
  astrocartDock,
  slot,
  bottomOffset,
  revealToken = 0,
  autoHideMs = 0,
  held = false,
  overlay,
  hasChart,
  hasComparisonChart,
  parentDocumentId,
  comparisonSourceName,
  viewMode,
  chartVisualMode,
  launcherKind,
  compoundKind,
  compositeVariant,
  kind,
  supplementaryFeatureKind,
  harmonicNumber,
  harmonicProjectionMode,
  cursorDatetime,
  dateConvention,
  onSetCursorMoment,
  onSetCursorNow,
  modeHintLabel,
  modeHintTitle,
  onToggleModeHint,
  onToggleComparison,
  onSwitchRelationshipMode,
  onNavigateHint,
  onNavigateHintEnd,
  onSetChartMoment,
  chartCursorDatetime,
  navbarStepCounts,
  navbarUnits,
  navbarShowDate = false,
  onNavbarChange,
  onHarmonicNumberChange,
  onHintInteraction,
  onResetNavigation,
  mobile = false,
}: ModeHintRailProps) {
  const t = useT();
  const navSlot = useMobileNavSlot();
  const [hiddenRevealToken, setHiddenRevealToken] = React.useState<number | null>(null);
  const [pointerInside, setPointerInside] = React.useState(false);
  const [wasHeld, setWasHeld] = React.useState(held);
  if (wasHeld !== held) {
    setWasHeld(held);
    // Releasing a hold is the pointer leaving the bar: it lingers for the
    // normal auto-hide delay instead of vanishing on an older timeout.
    if (!held) setHiddenRevealToken(null);
  }
  // Typing a date keeps the bar up even after the pointer leaves it, and so
  // does its open menu or a step size being typed.
  const [editingInside, setEditingInside] = React.useState(false);
  const [menuOpen, setMenuOpen] = React.useState(false);
  // The unit a right-click landed on (its Step section); null elsewhere.
  const [menuUnit, setMenuUnit] = React.useState<NavbarStepUnit | null>(null);
  // "Other…": the unit's name becomes a field for any size up to the cap.
  const [stepEntry, setStepEntry] = React.useState<{ unit: NavbarStepUnit; draft: string; initial: string } | null>(null);
  const stepEntryOpenedAtRef = React.useRef(0);
  const pendingStepTimerRef = React.useRef<number | null>(null);
  React.useEffect(() => () => {
    if (pendingStepTimerRef.current !== null) window.clearTimeout(pendingStepTimerRef.current);
  }, []);
  // "Set step size…" opens the field only once its menu is gone.
  const pendingStepEntryRef = React.useRef<NavbarStepUnit | null>(null);
  const stepEntryOpenRef = React.useRef(false);
  React.useEffect(() => {
    stepEntryOpenRef.current = stepEntry !== null;
  }, [stepEntry]);
  const hovered = pointerInside || held || editingInside || menuOpen || stepEntry !== null;
  React.useEffect(() => {
    if (!visible || autoHideMs <= 0 || hovered) return;
    const token = revealToken;
    const timer = window.setTimeout(() => setHiddenRevealToken(token), autoHideMs);
    return () => window.clearTimeout(timer);
  }, [autoHideMs, hovered, revealToken, visible]);
  const autoVisible = Boolean(
    visible && (hovered || autoHideMs <= 0 || hiddenRevealToken !== revealToken),
  );
  const showCustomModeHint = Boolean(hasChart && modeHintLabel && onToggleModeHint);
  const showComparisonModeHint = Boolean(
    hasChart &&
    onToggleComparison &&
    canToggleSingleBiwheel({
      kind,
      parentDocumentId,
      supplementaryFeatureKind,
      comparisonSourceName,
      compoundKind,
      hasComparisonChart,
      viewMode,
    }),
  );
  const showModeHint = showCustomModeHint || showComparisonModeHint;
  const showRelationshipControls = Boolean(
    hasChart &&
    onSwitchRelationshipMode &&
    (compoundKind === "synastry" || compoundKind === "composite_from_synastry"),
  );
  const chartTargetModeLabel = viewMode === 1
    ? t("toolbar.viewSingle")
    : t("toolbar.viewBiwheel");
  const targetModeLabel = showCustomModeHint && modeHintLabel
    ? modeHintLabel
    : chartTargetModeLabel;
  const targetModeTitle = showCustomModeHint
    ? (modeHintTitle ?? targetModeLabel)
    : t("toolbar.switchToView", { mode: targetModeLabel });
  const stepCatalog = React.useMemo(
    () => navigationStepCatalog({
      chartVisualMode,
      launcherKind,
      compoundKind,
      kind,
      supplementaryFeatureKind,
    }),
    [chartVisualMode, launcherKind, compoundKind, kind, supplementaryFeatureKind],
  );
  const familyUnits = stepCatalog ? navbarUnits?.[stepCatalog.family] : undefined;
  // The units the bar's menu shows (or the family's defaults), each named
  // and stepping by its custom size ("3 days").
  const stepHintGroups = React.useMemo(
    () => countedStepGroups(
      navigationHintGroups({
        chartVisualMode,
        launcherKind,
        compoundKind,
        kind,
        supplementaryFeatureKind,
      }, t, familyUnits),
      stepCatalog?.localNavigator ? null : navbarStepCounts,
      t,
    ),
    [chartVisualMode, launcherKind, compoundKind, kind, supplementaryFeatureKind, t, familyUnits, stepCatalog, navbarStepCounts],
  );
  // "Date and time" (the bar's menu) ends a civil clock chart's bar with the
  // editable moment; the text is read by Spotlight current's parser.
  const chartCursorDate = chartCursorDatetime?.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  const dateFieldSupported = Boolean(
    chartCursorDate &&
    onSetChartMoment &&
    supportsNavbarDate({
      mobile,
      appearance,
      chartVisualMode,
      launcherKind,
      compoundKind,
      kind,
      supplementaryFeatureKind,
    }),
  );
  const showChartDateField = dateFieldSupported && navbarShowDate;
  const showHarmonicControls = Boolean(
    hasChart &&
    supplementaryFeatureKind === "harmonic" &&
    harmonicNumber != null &&
    onNavigateHint &&
    onHarmonicNumberChange,
  );
  const harmonicHintGroup = React.useMemo(
    () => ({
      ...buildNavigationHintGroup("harmonic", "left", "right", undefined, t),
      label: harmonicProjectionMode === "varga"
        ? t("toolbar.navbar.unit.vargas")
        : t("toolbar.navbar.unit.harmonic"),
    }),
    [harmonicProjectionMode, t],
  );
  const [editingHarmonic, setEditingHarmonic] = React.useState(false);
  const [harmonicDraft, setHarmonicDraft] = React.useState("");
  const commitHarmonicDraft = React.useCallback(() => {
    const parsed = Number(harmonicDraft.trim());
    const allowed = harmonicProjectionMode === "varga"
      ? [1, 2, 3, 4, 7, 9, 10, 12, 16, 20, 24, 27, 30, 40, 45, 60].includes(parsed)
      : Number.isFinite(parsed) && parsed >= 1 && parsed <= 360;
    if (allowed) {
      onHarmonicNumberChange?.(parsed);
    }
    setEditingHarmonic(false);
  }, [harmonicDraft, harmonicProjectionMode, onHarmonicNumberChange]);
  const canSetStepSize = (unit: string): unit is NavbarStepUnit =>
    Boolean(onNavbarChange) && !mobile && !stepCatalog?.localNavigator && isNavbarStepUnit(unit);
  const openStepEntry = (unit: NavbarStepUnit) => {
    onHintInteraction?.();
    const initial = String(navbarStepCounts?.[unit] ?? 1);
    stepEntryOpenedAtRef.current = performance.now();
    // Set now, not in the effect: the menu's close-complete opens the field
    // in the same synchronous commit that unmounts the menu, and the menu
    // reads finalFocus in that commit's cleanup, before any effect runs.
    stepEntryOpenRef.current = true;
    setStepEntry({ unit, draft: initial, initial });
  };
  // "Set step size…": the field opens once the menu has closed (its
  // close-complete), or after the close animation's time if that signal
  // never comes, whichever is first.
  const openPendingStepEntry = () => {
    if (pendingStepTimerRef.current !== null) {
      window.clearTimeout(pendingStepTimerRef.current);
      pendingStepTimerRef.current = null;
    }
    const unit = pendingStepEntryRef.current;
    pendingStepEntryRef.current = null;
    if (unit) openStepEntry(unit);
  };
  const commitStepEntry = () => {
    if (!stepEntry) return;
    // A cleared field is back to one step.
    const count = stepEntry.draft.trim() === "" ? 1 : parseStepCount(stepEntry.draft);
    if (count !== null) {
      onNavbarChange?.({ counts: withStepCount(navbarStepCounts, stepEntry.unit, count) });
    }
    setStepEntry(null);
  };
  const showNavigationHints = Boolean(
    hasChart && onNavigateHint && (stepHintGroups.length > 0 || showHarmonicControls),
  );
  const active = Boolean(
    (mobile || autoVisible) &&
    !overlay &&
    (showModeHint || showRelationshipControls || showNavigationHints),
  );
  const tooltipSide = placement === "bottom" ? "top" : "bottom";
  const handlePositionSettled = React.useCallback((
    element: HTMLDivElement,
    offset: OverlayOffset,
  ) => {
    setChartNavbarHoverZone(chartNavbarHoverZoneFromRect(
      element.getBoundingClientRect(),
      offset,
      placement,
    ));
  }, [placement]);
  const docked = appearance === "astrocart" && astrocartDock != null;
  const {
    overlayRef,
    handlePointerDown: handleOverlayPointerDown,
    handlePointerMove: handleOverlayPointerMove,
    handlePointerUp: handleOverlayPointerUp,
    handlePointerCancel: handleOverlayPointerCancel,
    handleLostPointerCapture: handleOverlayLostPointerCapture,
    handleDoubleClick: handleOverlayDoubleClick,
  } = useDraggableOverlay({
    disabled: !active || mobile || slot !== undefined,
    anchored: docked,
    resetKey: placement,
    isBlockedTarget: isInteractivePointerTarget,
    onInteraction: onHintInteraction,
    onPositionSettled: handlePositionSettled,
  });
  // Docked layout needs the bar's natural (max-content) width to decide row
  // vs. wrap; the mask/clip never change layout, so offsetWidth is intrinsic.
  const [dockedNaturalWidth, setDockedNaturalWidth] = React.useState(0);
  React.useLayoutEffect(() => {
    const element = overlayRef.current;
    if (!docked || !element || typeof ResizeObserver === "undefined") return;
    const measure = () => setDockedNaturalWidth(element.offsetWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [docked, overlayRef]);
  const handleModeHintClick = React.useCallback(() => {
    onHintInteraction?.();
    if (showCustomModeHint) onToggleModeHint?.();
    else onToggleComparison?.();
  }, [onHintInteraction, onToggleComparison, onToggleModeHint, showCustomModeHint]);
  const handlePointerEnter = React.useCallback(() => {
    setPointerInside(true);
    onHintInteraction?.();
  }, [onHintInteraction]);
  const handlePointerLeave = React.useCallback(() => {
    setPointerInside(false);
  }, []);
  const handleNavigateHintClick = React.useCallback(
    (
      key: NavigationHintKey,
      modifiers?: { shift?: boolean; alt?: boolean },
      stride?: number,
    ) => {
      onHintInteraction?.();
      onNavigateHint?.(key, modifiers, stride);
    },
    [onHintInteraction, onNavigateHint],
  );
  const handleNavigateHintEnd = React.useCallback(
    (key: NavigationHintKey) => {
      onNavigateHintEnd?.(key);
    },
    [onNavigateHintEnd],
  );
  // The bar's right-click menu: one lazy menu for the whole bar, fed the
  // unit the click landed on. Not on the phone bar (no right-click there).
  const menuEnabled = Boolean(
    onNavbarChange && stepCatalog && !mobile && onNavigateHint &&
    stepHintGroups.length > 0 && !showHarmonicControls && !showRelationshipControls,
  );
  const shownUnits = new Set<string>(stepHintGroups.map((group) => group.unit));
  const handleRailContextMenu = (event: React.MouseEvent<HTMLDivElement>) => {
    // This bar's menu only, never a surface menu behind it.
    event.stopPropagation();
    const unit = (event.target as HTMLElement | null)
      ?.closest<HTMLElement>("[data-step-unit]")?.dataset.stepUnit;
    setMenuUnit(unit && canSetStepSize(unit) ? unit : null);
  };
  // Pressing a name starts the bar's drag, which captures the pointer, so
  // the double-click lands on the bar itself: what is under the pointer
  // decides. A unit's name opens its step size field and never moves the
  // bar; the bar's empty space resets its position, as before.
  const handleRailDoubleClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const under = typeof document === "undefined" ? null : document.elementFromPoint(event.clientX, event.clientY);
    const unit = stepNameAt(under);
    if (unit !== null) {
      event.preventDefault();
      if (canSetStepSize(unit)) openStepEntry(unit);
      return;
    }
    handleOverlayDoubleClick(event);
  };
  const toggleShownUnit = (unit: string, shown: boolean) => {
    if (!stepCatalog) return;
    const next = stepCatalog.entries
      .filter((entry) => (entry.unit === unit ? shown : shownUnits.has(entry.unit)))
      .map((entry) => entry.unit);
    if (next.length === 0) return;
    const defaults = stepCatalog.entries.filter((entry) => !entry.extra).map((entry) => entry.unit);
    const units: NavbarUnits = { ...navbarUnits };
    // The family's own defaults are stored as no choice at all.
    if (next.join("|") === defaults.join("|")) delete units[stepCatalog.family];
    else units[stepCatalog.family] = next;
    onNavbarChange?.({ units });
  };
  const rail = (
    <div
      ref={overlayRef}
      className={cn(
        "aries-mode-hint",
        placement === "bottom" ? "aries-mode-hint--bottom" : "aries-mode-hint--top",
        appearance === "astrocart" && "aries-mode-hint--astrocart",
        docked && "aries-mode-hint--docked",
        slot !== undefined && "aries-mode-hint--inline",
        mobile && "aries-mode-hint--mobile",
        !active && "aries-mode-hint--hidden",
      )}
      style={
        docked && astrocartDock
          ? astrocartNavbarDockStyle(astrocartDock, dockedNaturalWidth)
          : placement === "bottom" && bottomOffset ? { bottom: bottomOffset } : undefined
      }
      role="group"
      aria-label={kind === "ephemeris" ? t("toolbar.timeNavigationControls") : t("toolbar.chartNavbar")}
      aria-hidden={!active}
      onPointerDown={handleOverlayPointerDown}
      onPointerMove={handleOverlayPointerMove}
      onPointerUp={handleOverlayPointerUp}
      onPointerCancel={handleOverlayPointerCancel}
      onLostPointerCapture={handleOverlayLostPointerCapture}
      onDoubleClick={handleRailDoubleClick}
      onPointerEnter={handlePointerEnter}
      onPointerLeave={handlePointerLeave}
      onContextMenu={menuEnabled ? handleRailContextMenu : undefined}
    >
      {showModeHint ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="aries-mode-hint-button aries-mode-hint-main"
                onClick={handleModeHintClick}
                onPointerEnter={onHintInteraction}
                aria-label={targetModeTitle}
              />
            }
          >
            <span className="aries-mode-hint-label">{targetModeLabel}</span>
          </TooltipTrigger>
          <TooltipContent side={tooltipSide} className="aries-mode-hint-flag">
            {showCustomModeHint ? (
              <span>{targetModeTitle}</span>
            ) : (
              <ShortcutFlag label={targetModeTitle} shortcut="Tab" />
            )}
          </TooltipContent>
        </Tooltip>
      ) : null}
      {showRelationshipControls && onSwitchRelationshipMode ? (
        <div className="aries-step-hints" aria-label={t("toolbar.navbar.relationshipControls")}>
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="aries-mode-hint-button aries-mode-hint-main"
                  onClick={() => {
                    onHintInteraction?.();
                    onSwitchRelationshipMode(
                      compoundKind === "synastry" ? "midpoint" : "synastry",
                    );
                  }}
                  aria-label={t("toolbar.switchToView", {
                    mode: compoundKind === "synastry"
                      ? t("toolbar.navbar.composite")
                      : t("toolbar.navbar.synastry"),
                  })}
                >
                  <span className="aries-mode-hint-label">
                    {compoundKind === "synastry"
                      ? t("toolbar.navbar.composite")
                      : t("toolbar.navbar.synastry")}
                  </span>
                </button>
              }
            >
            </TooltipTrigger>
            <TooltipContent side={tooltipSide} className="aries-mode-hint-flag">
              {t("toolbar.switchToView", {
                mode: compoundKind === "synastry"
                  ? t("toolbar.navbar.composite")
                  : t("toolbar.navbar.synastry"),
              })}
            </TooltipContent>
          </Tooltip>
          {compoundKind === "composite_from_synastry" ? (
            <Tooltip>
              <TooltipTrigger
                render={
                  <button
                    type="button"
                    className="aries-mode-hint-button aries-mode-hint-main"
                    onClick={() => {
                      onHintInteraction?.();
                      onSwitchRelationshipMode(
                        compositeVariant === "davison" ? "midpoint" : "davison",
                      );
                    }}
                    aria-label={t("toolbar.switchToView", {
                      mode: compositeVariant === "davison"
                        ? t("toolbar.navbar.midpoint")
                        : t("toolbar.navbar.davison"),
                    })}
                  >
                    <span className="aries-mode-hint-label">
                      {compositeVariant === "davison"
                        ? t("toolbar.navbar.midpoint")
                        : t("toolbar.navbar.davison")}
                    </span>
                  </button>
                }
              >
              </TooltipTrigger>
              <TooltipContent side={tooltipSide} className="aries-mode-hint-flag">
                {t("toolbar.switchToView", {
                  mode: compositeVariant === "davison"
                    ? t("toolbar.navbar.midpoint")
                    : t("toolbar.navbar.davison"),
                })}
              </TooltipContent>
            </Tooltip>
          ) : null}
        </div>
      ) : showHarmonicControls && onNavigateHint ? (
        <div className="aries-step-hints" aria-label={t("toolbar.timeNavigationControls")}>
          <div className="aries-step-hint-group aries-harmonic-stepper">
            <span className="aries-step-unit">{harmonicHintGroup.label}</span>
            <span className="aries-step-arrows aries-harmonic-stepper-controls">
              <StepHintArrowButton
                action="backward"
                navigationKey="left"
                group={harmonicHintGroup}
                tooltipSide={tooltipSide}
                onPointerEnter={onHintInteraction}
                onClick={handleNavigateHintClick}
                onEnd={handleNavigateHintEnd}
              />
              {editingHarmonic ? (
                <input
                  className="aries-harmonic-input"
                  data-aries-control-appearance="local"
                  type="text"
                  inputMode={harmonicProjectionMode === "varga" ? "numeric" : "decimal"}
                  value={harmonicDraft}
                  aria-label={harmonicProjectionMode === "varga"
                    ? t("toolbar.navbar.vargaInput")
                    : t("toolbar.navbar.harmonicInput")}
                  autoFocus
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(event) => setHarmonicDraft(event.target.value)}
                  onBlur={commitHarmonicDraft}
                  onKeyDown={(event) => {
                    event.stopPropagation();
                    if (event.key === "Enter") {
                      event.preventDefault();
                      commitHarmonicDraft();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      setEditingHarmonic(false);
                    }
                  }}
                />
              ) : (
                <button
                  type="button"
                  className="aries-harmonic-value"
                  aria-label={harmonicProjectionMode === "varga"
                    ? t("toolbar.navbar.editVarga")
                    : t("toolbar.navbar.editHarmonic")}
                  title={harmonicProjectionMode === "varga"
                    ? t("toolbar.navbar.editVarga")
                    : t("toolbar.navbar.editHarmonic")}
                  onClick={() => {
                    onHintInteraction?.();
                    setHarmonicDraft(formatHarmonicNumber(harmonicNumber));
                    setEditingHarmonic(true);
                  }}
                >
                  {harmonicProjectionMode === "varga" ? "D" : "H"}{formatHarmonicNumber(harmonicNumber)}
                </button>
              )}
              <StepHintArrowButton
                action="forward"
                navigationKey="right"
                group={harmonicHintGroup}
                tooltipSide={tooltipSide}
                onPointerEnter={onHintInteraction}
                onClick={handleNavigateHintClick}
                onEnd={handleNavigateHintEnd}
              />
            </span>
          </div>
        </div>
      ) : onNavigateHint && stepHintGroups.length > 0 && mobile ? (
        <MobileStepControls
          groups={stepHintGroups}
          onClick={handleNavigateHintClick}
          onEnd={handleNavigateHintEnd}
          onReset={onResetNavigation}
        />
      ) : onNavigateHint && stepHintGroups.length > 0 ? (
        <div className="aries-step-hints" aria-label={t("toolbar.timeNavigationControls")}>
          {stepHintGroups.map((group) => (
            <div className="aries-step-hint-group" key={group.id} data-step-unit={group.unit}>
              {stepEntry?.unit === group.unit ? (
                // The field lies over the name it replaces and takes exactly
                // its box (the hidden name holds the width), so the bar never
                // changes width while a size is typed.
                <span className="aries-step-unit aries-step-size-entry">
                  <span className="aries-step-size-reserve" aria-hidden>{group.label}</span>
                  <input
                    className="aries-step-size-input"
                    data-aries-control-appearance="local"
                    type="text"
                    inputMode="numeric"
                    value={stepEntry.draft}
                    aria-label={t("toolbar.navbar.stepSizeInput", {
                      unit: navigationHintUnitLabel(stepEntry.unit, t),
                    })}
                    autoFocus
                    onFocus={(event) => event.currentTarget.select()}
                    onChange={(event) => {
                      const draft = event.target.value;
                      setStepEntry((entry) => (entry ? { ...entry, draft } : entry));
                    }}
                    onBlur={(event) => {
                      // Focus taken away as the field opens (a closing menu,
                      // a focus restore), not by the user: keep the field.
                      const input = event.currentTarget;
                      const opening = performance.now() - stepEntryOpenedAtRef.current < STEP_ENTRY_SETTLE_MS;
                      if (opening && event.relatedTarget === null && stepEntry?.draft === stepEntry?.initial) {
                        window.requestAnimationFrame(() => {
                          if (input.isConnected) input.focus();
                        });
                        return;
                      }
                      commitStepEntry();
                    }}
                    onKeyDown={(event) => {
                      event.stopPropagation();
                      if (event.key === "Enter") {
                        event.preventDefault();
                        commitStepEntry();
                      } else if (event.key === "Escape") {
                        event.preventDefault();
                        setStepEntry(null);
                      }
                    }}
                  />
                </span>
              ) : (
                // Double-click the name to type its step size (the bar's
                // handleRailDoubleClick finds it under the pointer).
                <span className="aries-step-unit" data-step-name={group.unit}>
                  {group.label}
                </span>
              )}
              <span className="aries-step-arrows">
                <StepHintArrowButton
                  action="backward"
                  navigationKey={group.backwardKey}
                  group={group}
                  tooltipSide={tooltipSide}
                  onPointerEnter={onHintInteraction}
                  onClick={handleNavigateHintClick}
                  onEnd={handleNavigateHintEnd}
                />
                <StepHintArrowButton
                  action="forward"
                  navigationKey={group.forwardKey}
                  group={group}
                  tooltipSide={tooltipSide}
                  onPointerEnter={onHintInteraction}
                  onClick={handleNavigateHintClick}
                  onEnd={handleNavigateHintEnd}
                />
              </span>
            </div>
          ))}
          {showChartDateField && chartCursorDate && onSetChartMoment ? (
            <div className="aries-step-hint-group">
              <ChartMomentField
                cursorIso={chartCursorDatetime ?? chartCursorDate}
                dateConvention={dateConvention}
                tooltipSide={tooltipSide}
                onSetMoment={onSetChartMoment}
                onStep={handleNavigateHintClick}
                onStepEnd={handleNavigateHintEnd}
                onEditingChange={setEditingInside}
                onPointerEnter={onHintInteraction}
              />
            </div>
          ) : null}
        </div>
      ) : null}
      {appearance === "astrocart" && cursorDatetime && onSetCursorMoment ? (
        <AstrocartCursorDateTime
          cursorDatetime={cursorDatetime}
          dateConvention={dateConvention}
          onSetMoment={onSetCursorMoment}
        />
      ) : null}
      {appearance === "astrocart" && onSetCursorNow ? (
        <Tooltip>
          <TooltipTrigger
            render={
              <button
                type="button"
                className="aries-step-arrow-button"
                aria-label={t("toolbar.navbar.goToCurrentTime")}
                title={t("toolbar.navbar.goToCurrentTime")}
                onPointerEnter={onHintInteraction}
                onClick={() => { void onSetCursorNow(); }}
              />
            }
          >
            <RotateCcw aria-hidden />
          </TooltipTrigger>
          <TooltipContent side={tooltipSide} className="aries-mode-hint-flag">
            {t("toolbar.navbar.goToCurrentTime")}
          </TooltipContent>
        </Tooltip>
      ) : null}
    </div>
  );
  // Phone: the rail is the centre of the bottom navigation bar, so the wheel
  // keeps the height a rail above the navigation would take. The reset glyph sits in the chart pane's top-right corner, where the
  // round wheel leaves its square empty.
  // In the surface's own control row: the same rail and menu, portalled there.
  const placed = (element: React.ReactElement) => (slot === undefined ? element : slot ? createPortal(element, slot) : null);
  if (mobile && !docked && slot === undefined) {
    const mobileStepping = active && !showRelationshipControls && !showHarmonicControls
      && Boolean(onNavigateHint) && stepHintGroups.length > 0;
    const resetLabel = t("toolbar.navbar.resetToChartTime");
    return (
      <>
        {navSlot ? createPortal(rail, navSlot) : null}
        {mobileStepping && onResetNavigation ? (
          <button
            type="button"
            className="aries-mobile-chart-reset"
            aria-label={resetLabel}
            title={resetLabel}
            onClick={onResetNavigation}
          >
            <RotateCcw aria-hidden />
          </button>
        ) : null}
      </>
    );
  }
  if (!menuEnabled) return placed(rail);
  return placed(
    <ContextMenu
      onOpenChange={setMenuOpen}
      onOpenChangeComplete={(open) => {
        if (!open) openPendingStepEntry();
      }}
    >
      <ContextMenuTrigger render={rail} />
      <NavigationBarMenu
        stepUnit={menuUnit}
        units={(stepCatalog?.entries ?? []).map((entry) => ({
          unit: entry.unit,
          label: navigationHintUnitLabel(entry.unit, t),
          shown: shownUnits.has(entry.unit),
        }))}
        showDate={dateFieldSupported ? navbarShowDate : null}
        onEditStep={() => {
          // Armed here, whatever order the menu closes in: the field opens
          // on the menu's close-complete or after its fade, whichever is first.
          pendingStepEntryRef.current = menuUnit;
          if (pendingStepTimerRef.current === null) {
            pendingStepTimerRef.current = window.setTimeout(openPendingStepEntry, STEP_ENTRY_MENU_CLOSE_MS);
          }
        }}
        // A step size field (waiting for the menu or open) keeps focus.
        finalFocus={() => pendingStepEntryRef.current === null && !stepEntryOpenRef.current}
        onToggleUnit={toggleShownUnit}
        onShowDate={(showDate) => onNavbarChange?.({ showDate })}
        onReset={() => onNavbarChange?.({ counts: {}, units: {}, showDate: false })}
      />
    </ContextMenu>,
  );
});

const LIVE_MONTH_TOKEN = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?$/;
/** Typed text that reads as a date or time only (digits, month names, am/pm):
 * safe to apply while typing. Anything else, such as a place, waits for Enter. */
export function isLiveMomentText(text: string): boolean {
  const tokens = text.trim().toLowerCase().split(/[\s,]+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((token) =>
    (/\d/.test(token) && /^[\d:./\-t]+(st|nd|rd|th|am|pm)?$/.test(token)) ||
    // Offsets: "+3d", "-2h", "+1d2h", or a further "2h" after one.
    /^[+-]?(\d+[a-z]{1,7})+$/.test(token) ||
    token === "am" || token === "pm" ||
    LIVE_MONTH_TOKEN.test(token));
}

/** "+3d", "-2h", "+1mo 2d": text that moves the moment from where it was. */
export function isRelativeMomentText(text: string): boolean {
  return /^[+-]\s*\d/.test(text.trim());
}

/** The cursor's HH:MM. Seconds are never shown, though typed seconds are read. */
export function chartCursorTimeLabel(iso: string | null | undefined): string | null {
  return iso?.match(/[T ](\d{2}:\d{2})/)?.[1] ?? null;
}

// The segment rules live in date-segments; these stay importable from here.
export { momentSegmentAtCaret, momentSegmentRange, typeMomentDigit };

/** Hover time before the date field names how to change it. */
const CHART_DATE_HINT_DELAY_MS = 700;

/** Each part steps through the chart's own keys, as the chevrons and arrows do. */
const SEGMENT_STEP: Record<MomentSegment, {
  forward: NavigationHintKey;
  backward: NavigationHintKey;
  modifiers?: { shift?: boolean; alt?: boolean };
}> = {
  year: { forward: "up", backward: "down", modifiers: { alt: true, shift: true } },
  month: { forward: "up", backward: "down", modifiers: { alt: true } },
  day: { forward: "right", backward: "left" },
  hour: { forward: "right", backward: "left", modifiers: { shift: true } },
  minute: { forward: "right", backward: "left", modifiers: { alt: true } },
  second: { forward: "right", backward: "left", modifiers: { alt: true, shift: true } },
};

/** The Graphic Ephemeris' own keys: ↑/↓ a year, ←/→ a month, shift ←/→ a
 * day. Its moment is a date; a time part steps by the day too. */
const EPHEMERIS_SEGMENT_STEP: typeof SEGMENT_STEP = {
  year: { forward: "up", backward: "down" },
  month: { forward: "right", backward: "left" },
  day: { forward: "right", backward: "left", modifiers: { shift: true } },
  hour: { forward: "right", backward: "left", modifiers: { shift: true } },
  minute: { forward: "right", backward: "left", modifiers: { shift: true } },
  second: { forward: "right", backward: "left", modifiers: { shift: true } },
};

/** The step key for the part under the caret, on that document's own keys. */
export function momentSegmentStep(
  segment: MomentSegment,
  steps: ChartMomentSteps = "chart",
): (typeof SEGMENT_STEP)[MomentSegment] {
  return (steps === "ephemeris" ? EPHEMERIS_SEGMENT_STEP : SEGMENT_STEP)[segment];
}

/** The chart's moment as one editable text: the bar's date and time (its
 * menu) and the titlebar date (one click). Typed date/time text is read by Spotlight
 * current's parser and moves the chart as you type; ↑/↓ step the part under
 * the caret through the chart's own step keys. */
export function ChartMomentField({
  cursorIso,
  dateConvention,
  onSetMoment,
  onStep,
  onStepEnd,
  onEditingChange,
  onPointerEnter,
  autoFocus = false,
  variant = "navbar",
  displayText,
  steps = "chart",
  initialPointerX,
  tooltipSide = "top",
}: {
  /** The chart's cursor (ISO), restored by Esc after live typing. */
  cursorIso: string;
  dateConvention?: string;
  onSetMoment: (moment: string) => Promise<boolean>;
  onStep: (key: NavigationHintKey, modifiers?: { shift?: boolean; alt?: boolean }) => void;
  onStepEnd: (key: NavigationHintKey) => void;
  onEditingChange?: (editing: boolean) => void;
  onPointerEnter?: () => void;
  autoFocus?: boolean;
  variant?: "navbar" | "title";
  /** The text already on screen for this moment (the title's own date and
   * time), so starting to edit changes nothing but the caret. */
  displayText?: string;
  /** Whose keys ↑/↓ step the part under the caret through. */
  steps?: ChartMomentSteps;
  /** Where the click that opened the field landed, so its part is selected. */
  initialPointerX?: number;
  tooltipSide?: "top" | "bottom";
}) {
  const t = useT();
  const cursorDate = cursorIso.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? cursorIso;
  const cursorTime = chartCursorTimeLabel(cursorIso);
  const formattedDate = formatIsoDateDisplay(cursorDate, coerceDateConvention(dateConvention));
  const formatted = displayText ?? (cursorTime ? `${formattedDate} ${cursorTime}` : formattedDate);
  const [draft, setDraft] = React.useState(formatted);
  const [editing, setEditing] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  // A blur this component causes (Enter accepted, Esc) must not commit again.
  const skipBlurRef = React.useRef(false);
  // The chart follows the field as you type. One request at a time; the
  // newest text replaces anything still waiting (no timers).
  const originRef = React.useRef<string | null>(null);
  const acceptedRef = React.useRef<string | null>(null);
  const queuedRef = React.useRef<{ text: string; commit: boolean } | null>(null);
  const inflightRef = React.useRef(false);
  // Until something is typed, the field follows the chart (↑/↓ steps keep the caret).
  const [typed, setTyped] = React.useState(false);
  const caretRef = React.useRef<number | null>(null);
  // Digits typed into a selected part (see typeMomentDigit): the text shown
  // until the chart catches up, the part's digits so far, and the selection
  // to put back once that text is on screen.
  // `known` holds the chart's text when typing began and each text sent since,
  // so a step from elsewhere (chevron, key) shows the chart again at once.
  const [segment, setSegment] = React.useState<{ text: string; known: string[] } | null>(null);
  const entryRef = React.useRef<{ start: number; digits: string; sent: boolean } | null>(null);
  const segmentSelectionRef = React.useRef<[number, number] | null>(null);
  const segmentText = segment && segment.known.includes(formatted) ? segment.text : null;
  const shown = editing && typed ? draft : segmentText ?? formatted;
  React.useLayoutEffect(() => {
    const selection = segmentSelectionRef.current;
    const input = inputRef.current;
    if (!selection || !input || document.activeElement !== input) return;
    input.setSelectionRange(selection[0], selection[1]);
  }, [shown]);
  React.useEffect(() => {
    const caret = caretRef.current;
    const input = inputRef.current;
    if (caret === null || !input || document.activeElement !== input) return;
    // The stepped part stays selected as one block.
    const range = momentSegmentRange(formatted, caret);
    if (range) input.setSelectionRange(range[0], range[1]);
    else input.setSelectionRange(caret, caret);
  }, [formatted]);
  // A click selects the whole number under it (year, month, day, hour or
  // minute), never the separators; typing then replaces that part.
  const pointerFocusRef = React.useRef(false);
  const selectSegmentAt = (input: HTMLInputElement, caret: number) => {
    const range = momentSegmentRange(input.value, caret);
    if (range) input.setSelectionRange(range[0], range[1]);
  };
  React.useEffect(() => {
    const input = inputRef.current;
    if (initialPointerX === undefined || !input) return;
    selectSegmentAt(input, textOffsetAtPointer(input, input.value, initialPointerX));
    // Only the click that opened the field.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Scrolling over a part steps it on the same keys as ↑/↓ (no focus needed).
  // Native listener: React's wheel handler is passive and cannot keep the
  // page from scrolling. Pixel deltas (trackpads) accumulate to one step per
  // WHEEL_STEP_PX; line/page deltas step once per event.
  const wheelRef = React.useRef(0);
  React.useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onWheel = (event: WheelEvent) => {
      if (typed || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      let notches: number;
      if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
        wheelRef.current += event.deltaY;
        notches = Math.trunc(wheelRef.current / WHEEL_STEP_PX);
        wheelRef.current -= notches * WHEEL_STEP_PX;
      } else {
        wheelRef.current = 0;
        notches = Math.sign(event.deltaY);
      }
      if (!notches) return;
      entryRef.current = null;
      segmentSelectionRef.current = null;
      setSegment(null);
      const caret = textOffsetAtPointer(input, formatted, event.clientX);
      if (document.activeElement === input) caretRef.current = caret;
      const step = momentSegmentStep(momentSegmentAtCaret(formatted, caret, dateConvention), steps);
      // Scrolling up (content moving down) goes later, as ↑ does.
      const key = notches < 0 ? step.forward : step.backward;
      for (let i = 0; i < Math.abs(notches); i += 1) onStep(key, step.modifiers);
      onStepEnd(key);
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    return () => input.removeEventListener("wheel", onWheel);
  }, [dateConvention, formatted, onStep, onStepEnd, steps, typed]);
  // Offsets count from where the chart stood when typing began.
  const momentText = (text: string) =>
    isRelativeMomentText(text) && originRef.current ? `${originRef.current} ${text}` : text;

  // Leaving a part sends what was typed into it if it has not gone yet (a
  // year of fewer than four digits), then forgets the part's digits.
  const flushSegmentEntry = () => {
    const entry = entryRef.current;
    if (entry && !entry.sent && segmentText !== null && entry.digits && Number(entry.digits) > 0) {
      send(segmentText, false);
    }
    entryRef.current = null;
  };
  const clearSegmentEntry = () => {
    entryRef.current = null;
    segmentSelectionRef.current = null;
    setSegment(null);
  };
  const stopEditing = () => {
    setEditing(false);
    onEditingChange?.(false);
    if (document.activeElement === inputRef.current) {
      skipBlurRef.current = true;
      inputRef.current?.blur();
    }
  };
  const resetDisplay = () => {
    clearSegmentEntry();
    setDraft(formatted);
    setTyped(false);
    setInvalid(false);
    stopEditing();
  };
  const send = (text: string, commit: boolean) => {
    queuedRef.current = { text, commit };
    if (inflightRef.current) return;
    inflightRef.current = true;
    void (async () => {
      while (queuedRef.current) {
        const next = queuedRef.current;
        queuedRef.current = null;
        const accepted = await onSetMoment(momentText(next.text)).catch(() => false);
        if (accepted) acceptedRef.current = next.text;
        if (next.commit && !queuedRef.current) {
          if (accepted) resetDisplay();
          else setInvalid(true);
        }
      }
      inflightRef.current = false;
    })();
  };
  const commit = () => {
    if (!typed && segmentText !== null) {
      // Digits typed into the parts: send the whole text once more, as Enter.
      entryRef.current = null;
      if (segmentText === acceptedRef.current) resetDisplay();
      else send(segmentText, true);
      return;
    }
    const text = draft.trim();
    if (!text || text === formatted || text === acceptedRef.current) {
      resetDisplay();
      return;
    }
    // Spotlight current parses and validates; a rejected entry stays for editing.
    send(text, true);
  };
  const cancel = () => {
    // Esc puts the chart back where it was before typing.
    if (acceptedRef.current !== null && originRef.current) send(originRef.current, false);
    resetDisplay();
  };
  // The hidden copy of the text sizes the field, so date and time always fit.
  // Hovering names how to change it, never while editing; the title shows
  // that hint on its own text instead.
  return (
    <Tooltip disabled={editing || variant === "title"}>
      <TooltipTrigger
        delay={CHART_DATE_HINT_DELAY_MS}
        render={
          <span
            className={cn("aries-chart-date-field", variant === "title" && "aries-chart-date-field--title")}
            data-value={shown}
          />
        }
      >
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        className="aries-chart-date-input"
        data-aries-control-appearance="local"
        type="text"
        value={shown}
        aria-label={t("toolbar.navbar.chartDate")}
        aria-invalid={invalid || undefined}
        onPointerEnter={onPointerEnter}
        onFocus={(event) => {
          if (!editing) {
            setDraft(formatted);
            setTyped(false);
            caretRef.current = null;
            originRef.current = cursorIso ?? null;
            acceptedRef.current = null;
          }
          setEditing(true);
          onEditingChange?.(true);
          // Keyboard focus takes the whole text; a click picks its part on mouse-up.
          if (!pointerFocusRef.current && initialPointerX === undefined) event.currentTarget.select();
          pointerFocusRef.current = false;
        }}
        onPointerDown={(event) => {
          if (document.activeElement !== event.currentTarget) pointerFocusRef.current = true;
        }}
        onMouseUp={(event) => {
          const input = event.currentTarget;
          // A drag keeps its own selection; a plain click takes the part.
          if (typed || input.selectionStart !== input.selectionEnd) return;
          flushSegmentEntry();
          selectSegmentAt(input, input.selectionStart ?? 0);
        }}
        onChange={(event) => {
          const text = event.target.value;
          entryRef.current = null;
          segmentSelectionRef.current = null;
          setDraft(text);
          setTyped(true);
          caretRef.current = null;
          setInvalid(false);
          if (isLiveMomentText(text)) send(text.trim(), false);
        }}
        onBlur={() => {
          if (skipBlurRef.current) {
            skipBlurRef.current = false;
            return;
          }
          if (!editing) return;
          flushSegmentEntry();
          const text = draft.trim();
          // A place or other non-live entry still applies on leaving the field.
          if (text && text !== formatted && text !== acceptedRef.current && !isLiveMomentText(text)) {
            commit();
            return;
          }
          resetDisplay();
        }}
        onKeyDown={(event) => {
          // Typing in the field never steps the chart.
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            commit();
          } else if (event.key === "Escape") {
            event.preventDefault();
            cancel();
          } else if (
            (event.key === "ArrowLeft" || event.key === "ArrowRight") &&
            !event.shiftKey && !event.metaKey && !event.altKey && !event.ctrlKey
          ) {
            // With a whole part selected, ←/→ select the part beside it.
            const input = event.currentTarget;
            const start = input.selectionStart ?? 0;
            const end = input.selectionEnd ?? 0;
            const range = momentSegmentRange(input.value, start);
            if (!range || range[0] !== start || range[1] !== end) return;
            const next = adjacentMomentSegment(input.value, start, event.key === "ArrowLeft" ? -1 : 1);
            event.preventDefault();
            flushSegmentEntry();
            if (next) {
              segmentSelectionRef.current = next;
              input.setSelectionRange(next[0], next[1]);
            }
          } else if (
            !typed && !event.metaKey && !event.ctrlKey && !event.altKey &&
            (/^\d$/.test(event.key) || /^[.\-/: ]$/.test(event.key))
          ) {
            // A whole part selected: digits fill it, a separator moves on.
            const input = event.currentTarget;
            const start = input.selectionStart ?? 0;
            const end = input.selectionEnd ?? 0;
            const range = momentSegmentRange(input.value, start);
            if (!range || range[0] !== start || range[1] !== end) return;
            event.preventDefault();
            if (!/^\d$/.test(event.key)) {
              flushSegmentEntry();
              const next = adjacentMomentSegment(input.value, start, 1);
              if (next) {
                segmentSelectionRef.current = next;
                input.setSelectionRange(next[0], next[1]);
              }
              return;
            }
            const entry = entryRef.current?.start === start ? entryRef.current.digits : "";
            const result = typeMomentDigit(
              input.value, range, entry, event.key,
              momentSegmentAtCaret(input.value, start, dateConvention),
            );
            entryRef.current = result.complete ? null : { start, digits: result.entry, sent: result.send };
            segmentSelectionRef.current = result.selection;
            caretRef.current = result.selection[0];
            setSegment({ text: result.text, known: [...(segmentText !== null && segment ? segment.known : [formatted]), result.text] });
            if (result.send) send(result.text, false);
          } else if (
            (event.key === "ArrowUp" || event.key === "ArrowDown") &&
            !typed && !event.metaKey && !event.ctrlKey
          ) {
            // ↑/↓ step the part under the caret on the chart's step path.
            event.preventDefault();
            clearSegmentEntry();
            const caret = event.currentTarget.selectionStart ?? formatted.length;
            caretRef.current = caret;
            const step = momentSegmentStep(momentSegmentAtCaret(formatted, caret, dateConvention), steps);
            const key = event.key === "ArrowUp" ? step.forward : step.backward;
            onStep(key, step.modifiers);
            onStepEnd(key);
          }
        }}
      />
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} className="aries-mode-hint-flag">
        {t("toolbar.navbar.chartDateHint")}
      </TooltipContent>
    </Tooltip>
  );
}

function AstrocartCursorDateTime({
  cursorDatetime,
  dateConvention,
  onSetMoment,
}: {
  cursorDatetime: string;
  dateConvention?: string;
  onSetMoment: (moment: string) => Promise<boolean>;
}) {
  const t = useT();
  const convention = coerceDateConvention(dateConvention);
  const cursorDate = cursorDatetime.match(/^\d{4}-\d{2}-\d{2}/)?.[0] ?? null;
  // Native date controls use the proleptic Gregorian calendar. Keep a valid
  // Julian cursor visible in the text field, and let Spotlight validate edits.
  const nativePickerDate = cursorDate
    ? parseDateDisplayInput(cursorDate, "current") ?? ""
    : "";
  const dateLabel = cursorDate ? formatIsoDateDisplay(cursorDate, convention) : cursorDatetime;
  const [draft, setDraft] = React.useState(dateLabel);
  const [editing, setEditing] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const [pendingDate, setPendingDate] = React.useState<string | null>(null);
  const pickerRef = React.useRef<HTMLInputElement>(null);
  const skipBlurCommitRef = React.useRef(false);
  const pickerPointerRef = React.useRef(false);
  const effectivePendingDate = pendingDate === cursorDate ? null : pendingDate;
  const displayedDraft = editing || effectivePendingDate ? draft : dateLabel;

  const setDate = (nextDate: string) => {
    setDraft(formatIsoDateDisplay(nextDate, convention));
    setInvalid(false);
    setEditing(false);
    if (nextDate === cursorDate) return;
    setPendingDate(nextDate);
    void onSetMoment(nextDate).then((accepted) => {
      setPendingDate(null);
      if (accepted) return;
      setDraft(dateLabel);
    }).catch(() => {
      setPendingDate(null);
      setDraft(dateLabel);
    });
  };
  const commitDraft = () => {
    const nextDate = astrocartDateInputIso(draft, convention);
    if (!nextDate) {
      setInvalid(true);
      return false;
    }
    setDate(nextDate);
    return true;
  };

  return (
    <span className="aries-mode-hint-date">
      <input
        className="aries-mode-hint-date-input"
        data-aries-control-appearance="local"
        type="text"
        inputMode="numeric"
        value={displayedDraft}
        aria-label={t("astrocart.config.mapDateTime")}
        aria-invalid={invalid}
        onFocus={(event) => {
          setDraft(displayedDraft);
          setEditing(true);
          event.currentTarget.select();
        }}
        onChange={(event) => {
          setDraft(event.target.value);
          setInvalid(false);
        }}
        onBlur={() => {
          if (pickerPointerRef.current) {
            pickerPointerRef.current = false;
            setDraft(dateLabel);
            setEditing(false);
            return;
          }
          if (skipBlurCommitRef.current) {
            skipBlurCommitRef.current = false;
            return;
          }
          if (editing && !commitDraft()) {
            setDraft(dateLabel);
            setInvalid(false);
            setEditing(false);
          }
        }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") {
            event.preventDefault();
            if (commitDraft()) {
              skipBlurCommitRef.current = true;
              event.currentTarget.blur();
            }
          } else if (event.key === "Escape") {
            event.preventDefault();
            setDraft(dateLabel);
            setInvalid(false);
            setEditing(false);
            skipBlurCommitRef.current = true;
            event.currentTarget.blur();
          }
        }}
      />
      <button
        type="button"
        className="aries-mode-hint-date-picker"
        aria-label={t("editor.calendar")}
        title={t("editor.calendar")}
        onPointerDown={() => { pickerPointerRef.current = true; }}
        onClick={() => {
          pickerPointerRef.current = false;
          const picker = pickerRef.current;
          if (!picker) return;
          try {
            if (picker.showPicker) picker.showPicker();
            else picker.click();
          } catch {
            picker.click();
          }
        }}
      >
        <CalendarDays aria-hidden />
      </button>
      <input
        ref={pickerRef}
        className="aries-mode-hint-native-date"
        data-aries-control-appearance="local"
        type="date"
        tabIndex={-1}
        aria-hidden
        value={effectivePendingDate
          ? parseDateDisplayInput(effectivePendingDate, "current") ?? ""
          : nativePickerDate}
        onChange={(event) => {
          if (event.target.value) setDate(event.target.value);
        }}
      />
      <AstrocartCursorTime cursorDatetime={cursorDatetime} onSetMoment={onSetMoment} />
    </span>
  );
}

function AstrocartCursorTime({
  cursorDatetime,
  onSetMoment,
}: {
  cursorDatetime: string;
  onSetMoment: (moment: string) => Promise<boolean>;
}) {
  const t = useT();
  const rawCursorTime = cursorDatetime.match(/[T ](\d{2}:\d{2}(?::\d{2})?)/)?.[1] ?? "";
  const cursorTime = rawCursorTime && rawCursorTime.length === 5
    ? `${rawCursorTime}:00`
    : rawCursorTime;
  const [draft, setDraft] = React.useState(cursorTime);
  const [editing, setEditing] = React.useState(false);
  const [invalid, setInvalid] = React.useState(false);
  const [pendingTime, setPendingTime] = React.useState<string | null>(null);
  const skipBlurCommitRef = React.useRef(false);
  const effectivePendingTime = pendingTime === cursorTime ? null : pendingTime;
  const displayedDraft = editing || effectivePendingTime ? draft : cursorTime;

  const commitDraft = () => {
    const match = draft.trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
    if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] ?? 0) > 59) {
      setInvalid(true);
      return false;
    }
    const nextTime = `${match[1].padStart(2, "0")}:${match[2]}:${match[3] ?? "00"}`;
    setDraft(nextTime);
    setInvalid(false);
    setEditing(false);
    if (nextTime === cursorTime) return true;
    setPendingTime(nextTime);
    void onSetMoment(nextTime).then((accepted) => {
      setPendingTime(null);
      if (accepted) return;
      setDraft(cursorTime);
    }).catch(() => {
      setPendingTime(null);
      setDraft(cursorTime);
    });
    return true;
  };

  return (
    <input
      className="aries-mode-hint-date-input aries-mode-hint-time-input"
      data-aries-control-appearance="local"
      type="text"
      inputMode="numeric"
      value={displayedDraft}
      aria-label={t("inspector.time")}
      aria-invalid={invalid}
      onFocus={(event) => {
        setDraft(displayedDraft);
        setEditing(true);
        event.currentTarget.select();
      }}
      onChange={(event) => {
        setDraft(event.target.value);
        setInvalid(false);
      }}
      onBlur={() => {
        if (skipBlurCommitRef.current) {
          skipBlurCommitRef.current = false;
          return;
        }
        if (editing && !commitDraft()) {
          setDraft(cursorTime);
          setInvalid(false);
          setEditing(false);
        }
      }}
      onKeyDown={(event) => {
        event.stopPropagation();
        if (event.key === "Enter") {
          event.preventDefault();
          if (commitDraft()) {
            skipBlurCommitRef.current = true;
            event.currentTarget.blur();
          }
        } else if (event.key === "Escape") {
          event.preventDefault();
          setDraft(cursorTime);
          setInvalid(false);
          setEditing(false);
          skipBlurCommitRef.current = true;
          event.currentTarget.blur();
        }
      }}
    />
  );
}

function astrocartDateInputIso(value: string, convention: DateConvention): string | null {
  const text = value.trim();
  const current = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
  const yearLast = convention === "current"
    ? null
    : text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  const european = convention === "dmy" ? yearLast : null;
  const us = convention === "mdy" ? yearLast : null;
  const year = current?.[1] ?? european?.[3] ?? us?.[3];
  const month = current?.[2] ?? european?.[2] ?? us?.[1];
  const day = current?.[3] ?? european?.[1] ?? us?.[2];
  if (!year || !month || !day) return null;
  return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
}

function canToggleSingleBiwheel({
  kind,
  parentDocumentId,
  supplementaryFeatureKind,
  comparisonSourceName,
  compoundKind,
  hasComparisonChart,
  viewMode,
}: {
  kind: WorkspaceDocument["kind"] | null | undefined;
  parentDocumentId?: string | null;
  supplementaryFeatureKind: WorkspaceDocument["supplementaryFeatureKind"] | null | undefined;
  comparisonSourceName?: string | null;
  compoundKind: WorkspaceDocument["compoundKind"] | null | undefined;
  hasComparisonChart?: boolean;
  viewMode?: number | null;
}): boolean {
  if (!isChartBearingSurfaceKind(kind)) return false;
  if (compoundKind) return false;
  if (kind === "supplementary") {
    if (supplementaryFeatureKind === "synastry") return false;
    return Boolean(parentDocumentId && supplementaryFeatureKind);
  }
  if (viewMode === 1) return Boolean(hasComparisonChart || comparisonSourceName);
  return Boolean(comparisonSourceName);
}

function StepHintArrowButton({
  action,
  navigationKey,
  group,
  icon,
  tooltipSide,
  onPointerEnter,
  onClick,
  onEnd,
}: {
  action: "backward" | "forward";
  navigationKey: NavigationHintKey;
  group: NavigationHintGroup;
  /** Overrides the arrow glyph the key implies. */
  icon?: LucideIcon;
  tooltipSide: "top" | "bottom";
  onPointerEnter?: () => void;
  onClick: (
    key: NavigationHintKey,
    modifiers?: { shift?: boolean; alt?: boolean },
    stride?: number,
  ) => void;
  onEnd: (key: NavigationHintKey) => void;
}) {
  const label = action === "backward" ? group.backwardLabel : group.forwardLabel;
  const stepName = group.label;
  const count = group.stride ?? 1;
  const modifiers = group.modifiers;
  const holdDelayRef = React.useRef<number | null>(null);
  const holdKeepAliveRef = React.useRef<number | null>(null);
  const holdIntervalRef = React.useRef<number | null>(null);
  const holdActiveRef = React.useRef(false);
  const suppressNextClickRef = React.useRef(false);
  const buttonRef = React.useRef<HTMLButtonElement | null>(null);
  const capturedPointerIdRef = React.useRef<number | null>(null);
  const clearHold = React.useCallback(() => {
    if (holdDelayRef.current != null) {
      window.clearTimeout(holdDelayRef.current);
      holdDelayRef.current = null;
    }
    if (holdIntervalRef.current != null) {
      window.clearInterval(holdIntervalRef.current);
      holdIntervalRef.current = null;
    }
    if (holdKeepAliveRef.current != null) {
      window.clearInterval(holdKeepAliveRef.current);
      holdKeepAliveRef.current = null;
    }
  }, []);
  const fireStep = React.useCallback(() => {
    onClick(navigationKey, modifiers, count);
  }, [count, modifiers, navigationKey, onClick]);
  const stopHold = React.useCallback(() => {
    const wasHolding = holdActiveRef.current;
    holdActiveRef.current = false;
    clearHold();
    const pointerId = capturedPointerIdRef.current;
    capturedPointerIdRef.current = null;
    if (pointerId !== null && buttonRef.current?.hasPointerCapture(pointerId)) {
      buttonRef.current.releasePointerCapture(pointerId);
    }
    if (wasHolding) {
      onEnd(navigationKey);
      onPointerEnter?.();
    }
  }, [clearHold, navigationKey, onEnd, onPointerEnter]);
  const handlePointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLButtonElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      suppressNextClickRef.current = true;
      holdActiveRef.current = true;
      clearHold();
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
        capturedPointerIdRef.current = event.pointerId;
      } catch {
        capturedPointerIdRef.current = null;
      }
      onPointerEnter?.();
      fireStep();
      holdKeepAliveRef.current = window.setInterval(
        () => onPointerEnter?.(),
        STEP_HINT_HOLD_KEEPALIVE_MS,
      );
      holdDelayRef.current = window.setTimeout(() => {
        holdDelayRef.current = null;
        fireStep();
        holdIntervalRef.current = window.setInterval(fireStep, STEP_HINT_HOLD_REPEAT_MS);
      }, STEP_HINT_HOLD_DELAY_MS);
    },
    [clearHold, fireStep, onPointerEnter],
  );
  const handleClick = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        event.preventDefault();
        return;
      }
      fireStep();
      onEnd(navigationKey);
    },
    [fireStep, navigationKey, onEnd],
  );
  React.useEffect(() => () => {
    const wasHolding = holdActiveRef.current;
    holdActiveRef.current = false;
    clearHold();
    if (wasHolding) onEnd(navigationKey);
  }, [clearHold, navigationKey, onEnd]);
  React.useEffect(() => {
    window.addEventListener("blur", stopHold);
    return () => window.removeEventListener("blur", stopHold);
  }, [stopHold]);
  const ArrowIcon = icon ?? (navigationKey === "left"
    ? ChevronLeft
    : navigationKey === "right"
      ? ChevronRight
      : navigationKey === "up"
        ? ChevronUp
        : ChevronDown);
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            ref={buttonRef}
            type="button"
            className="aries-step-arrow-button"
            onClick={handleClick}
            onPointerDown={handlePointerDown}
            onPointerUp={stopHold}
            onPointerCancel={stopHold}
            onPointerLeave={() => {
              if (capturedPointerIdRef.current === null) stopHold();
            }}
            onPointerEnter={onPointerEnter}
            onBlur={() => {
              if (capturedPointerIdRef.current === null) stopHold();
            }}
            onLostPointerCapture={stopHold}
            aria-label={label}
          />
        }
      >
        <ArrowIcon />
      </TooltipTrigger>
      <TooltipContent side={tooltipSide} className="aries-mode-hint-flag">
        {/* Hover names the step and its key; the button's accessible name keeps the direction. */}
        <ShortcutFlag
          label={stepName}
          shortcut={shortcutTextForStep(navigationKey, modifiers)}
        />
      </TooltipContent>
    </Tooltip>
  );
}

/** Hold time on the phone's step unit that resets to the chart time. */
const MOBILE_STEP_RESET_HOLD_MS = 500;

/**
 * Phone stepping controls in the bottom bar: the same step groups and arrow
 * buttons as the desktop navbar (identical keyboard-equivalent navigation
 * intents), reduced to one selectable unit, with the canonical Space reset on
 * a long press of that unit, so they share a phone-width bar with the tabs.
 */
function MobileStepControls({
  groups,
  onClick,
  onEnd,
  onReset,
}: {
  groups: NavigationHintGroup[];
  onClick: (
    key: NavigationHintKey,
    modifiers?: { shift?: boolean; alt?: boolean },
  ) => void;
  onEnd: (key: NavigationHintKey) => void;
  onReset?: () => void;
}) {
  const t = useT();
  const groupsKey = groups.map((group) => group.id).join("|");
  // The unmodified arrow unit (last group) is the keyboard's default step.
  const [selection, setSelection] = React.useState({ key: groupsKey, index: groups.length - 1 });
  const index = selection.key === groupsKey
    ? Math.min(selection.index, groups.length - 1)
    : groups.length - 1;
  const group = groups[index];
  const unitLabel = onReset
    ? t("toolbar.navbar.changeStepUnitHoldReset", { unit: group.label })
    : t("toolbar.navbar.changeStepUnit", { unit: group.label });
  // The unit button cycles the step unit on tap; holding it resets to the
  // chart time (the Space shortcut), so the bar needs no separate reset button.
  const resetTimerRef = React.useRef<number | null>(null);
  const resetFiredRef = React.useRef(false);
  const cancelResetHold = React.useCallback(() => {
    if (resetTimerRef.current === null) return;
    window.clearTimeout(resetTimerRef.current);
    resetTimerRef.current = null;
  }, []);
  React.useEffect(() => cancelResetHold, [cancelResetHold]);
  const startResetHold = React.useCallback(() => {
    resetFiredRef.current = false;
    cancelResetHold();
    if (!onReset) return;
    resetTimerRef.current = window.setTimeout(() => {
      resetTimerRef.current = null;
      resetFiredRef.current = true;
      onReset();
    }, MOBILE_STEP_RESET_HOLD_MS);
  }, [cancelResetHold, onReset]);
  const handleUnitClick = React.useCallback(() => {
    if (resetFiredRef.current) {
      resetFiredRef.current = false;
      return;
    }
    if (groups.length < 2) return;
    setSelection({ key: groupsKey, index: (index + 1) % groups.length });
  }, [groups.length, groupsKey, index]);
  return (
    <div className="aries-step-hints" aria-label={t("toolbar.timeNavigationControls")}>
      <StepHintArrowButton
        action="backward"
        navigationKey={group.backwardKey}
        group={group}
        tooltipSide="top"
        onClick={onClick}
        onEnd={onEnd}
      />
      <button
        type="button"
        className="aries-mode-hint-button aries-mobile-step-unit"
        aria-label={unitLabel}
        title={unitLabel}
        aria-disabled={groups.length < 2 && !onReset ? true : undefined}
        onPointerDown={startResetHold}
        onPointerUp={cancelResetHold}
        onPointerCancel={cancelResetHold}
        onPointerLeave={cancelResetHold}
        onContextMenu={(event) => event.preventDefault()}
        onClick={handleUnitClick}
      >
        <span className="aries-step-unit">{group.label}</span>
      </button>
      <StepHintArrowButton
        action="forward"
        navigationKey={group.forwardKey}
        group={group}
        tooltipSide="top"
        onClick={onClick}
        onEnd={onEnd}
      />
    </div>
  );
}

function ShortcutFlag({ label, shortcut }: { label: string; shortcut: string }) {
  const appleShortcuts = useAppleShortcuts();
  const modifierLabels = useShortcutModifierLabels();
  return (
    <>
      <span>{label}</span>
      <kbd data-slot="kbd">{formatShortcutKeys(shortcut, appleShortcuts, modifierLabels)}</kbd>
    </>
  );
}

export function shortcutTextForStep(
  direction: NavigationHintKey,
  modifiers?: { shift?: boolean; alt?: boolean },
): string {
  const parts: string[] = [];
  if (modifiers?.alt) parts.push("⌥");
  if (modifiers?.shift) parts.push("⇧");
  parts.push({ left: "←", right: "→", up: "↑", down: "↓" }[direction]);
  return parts.join(" + ");
}

type NavigationHintUnit =
  | "second"
  | "minute"
  | "hour"
  | "day"
  | "week"
  | "month"
  | "year"
  | "degree"
  | "oneDegree"
  | "thirtyDegrees"
  | "cycle"
  | "event"
  | "harmonic";

/** Charts on the civil clock ladder (minute/hour/day) whose up/down keys also
 * step a month (⌥) and a year (⌥⇧): radix, Here and Now, transits and
 * converse transits. */
export function hasCivilDateStepper({
  chartVisualMode,
  launcherKind,
  compoundKind,
  kind,
  supplementaryFeatureKind,
}: {
  chartVisualMode: WorkspaceDocument["chartVisualMode"] | null | undefined;
  launcherKind: WorkspaceDocument["launcherKind"] | null | undefined;
  compoundKind: WorkspaceDocument["compoundKind"] | null | undefined;
  kind: WorkspaceDocument["kind"] | null | undefined;
  supplementaryFeatureKind: WorkspaceDocument["supplementaryFeatureKind"] | null | undefined;
}): boolean {
  if (kind === "ephemeris" || kind === "astrolabe" || !isChartBearingSurfaceKind(kind)) return false;
  if (launcherKind === "pd_in_chart" || compoundKind) return false;
  if (
    chartVisualMode === "mdo" ||
    chartVisualMode === "mundane" ||
    chartVisualMode === "ascensional_transits"
  ) {
    return false;
  }
  return (
    !supplementaryFeatureKind ||
    supplementaryFeatureKind === "transits" ||
    supplementaryFeatureKind === "converse-transits"
  );
}

/** The bar's "Date and time" field (its menu) fits a desktop civil clock
 * chart: the field's ↑/↓ step through that chart's keys. */
export function supportsNavbarDate({
  mobile,
  appearance,
  ...chart
}: Parameters<typeof hasCivilDateStepper>[0] & {
  mobile: boolean;
  appearance: string | null | undefined;
}): boolean {
  return !mobile && appearance !== "astrocart" && hasCivilDateStepper(chart);
}

/** The bar's right-click menu closes in 100 ms (its fade); "Set step size…"
 * opens its field no later than this after the menu starts closing. */
const STEP_ENTRY_MENU_CLOSE_MS = 180;
/** While the step size field is this new, losing focus to nothing in
 * particular is the opening itself, not the user leaving the field. */
const STEP_ENTRY_SETTLE_MS = 400;

/** The unit whose name on the navigation bar is (or holds) this element,
 * or null when the element is not a unit's name. */
export function stepNameAt(element: Element | null): string | null {
  return element?.closest<HTMLElement>("[data-step-name]")?.dataset.stepName ?? null;
}

/** One step a bar can offer: its unit and the chart's own keys for it. */
type NavigationStepEntry = {
  unit: NavigationHintUnit;
  backwardKey: NavigationHintKey;
  forwardKey: NavigationHintKey;
  modifiers?: { shift?: boolean; alt?: boolean };
  /** Off the bar until shown from its menu; its key steps it either way. */
  extra?: boolean;
};

/** Every step a chart's bar can show, finest first, and the bar family whose
 * shown units the daemon keeps (`navbar_units`). */
export type NavigationStepCatalog = {
  family: NavbarFamily;
  entries: NavigationStepEntry[];
  /** Stepped by the view's own navigator, one unit per press: no step sizes. */
  localNavigator?: boolean;
};

type NavigationStepChart = {
  chartVisualMode: WorkspaceDocument["chartVisualMode"] | null | undefined;
  launcherKind: WorkspaceDocument["launcherKind"] | null | undefined;
  compoundKind: WorkspaceDocument["compoundKind"] | null | undefined;
  kind: WorkspaceDocument["kind"] | null | undefined;
  supplementaryFeatureKind: WorkspaceDocument["supplementaryFeatureKind"] | null | undefined;
};

function step(
  unit: NavigationHintUnit,
  backwardKey: NavigationHintKey,
  forwardKey: NavigationHintKey,
  modifiers?: { shift?: boolean; alt?: boolean },
  extra?: boolean,
): NavigationStepEntry {
  return { unit, backwardKey, forwardKey, modifiers, extra };
}

function leftRightSteps(
  entries: Array<[unit: NavigationHintUnit, modifiers: { shift?: boolean; alt?: boolean } | undefined]>,
): NavigationStepEntry[] {
  return entries.map(([unit, modifiers]) => step(unit, "left", "right", modifiers));
}

export function navigationStepCatalog({
  chartVisualMode,
  launcherKind,
  compoundKind,
  kind,
  supplementaryFeatureKind,
}: NavigationStepChart): NavigationStepCatalog | null {
  if (kind === "ephemeris") {
    return {
      family: "ephemeris",
      localNavigator: true,
      entries: [
        step("day", "left", "right", { shift: true }),
        step("month", "left", "right"),
        step("year", "down", "up"),
      ],
    };
  }
  if (kind === "astrolabe") {
    // The rete arc steps like PD-in-Chart; up/down jump between PD events.
    return {
      family: "astrolabe",
      localNavigator: true,
      entries: [
        ...leftRightSteps([
          ["week", { alt: true }],
          ["month", { shift: true }],
          ["year", undefined],
        ]),
        step("event", "down", "up"),
      ],
    };
  }
  if (!isChartBearingSurfaceKind(kind)) return null;
  if (launcherKind === "pd_in_chart") {
    return {
      family: "pd-in-chart",
      entries: leftRightSteps([
        ["week", { alt: true }],
        ["month", { shift: true }],
        ["year", undefined],
      ]),
    };
  }
  if (compoundKind) return null;
  if (
    chartVisualMode === "mdo" ||
    chartVisualMode === "mundane" ||
    chartVisualMode === "ascensional_transits"
  ) {
    return {
      family: "mundane",
      entries: leftRightSteps([
        ["second", { alt: true }],
        ["minute", { shift: true }],
        ["degree", undefined],
      ]),
    };
  }

  const featureKind = supplementaryFeatureKind;
  if (!featureKind || featureKind === "transits" || featureKind === "converse-transits") {
    // The civil clock (ChartSession._navigate_intrinsically): ⌥⇧ ←/→ a
    // second, ↑/↓ a week, ⌥ ↑/↓ a month, ⌥⇧ ↑/↓ a year, all off the bar
    // until shown from its menu.
    return {
      family: "civil",
      entries: [
        step("second", "left", "right", { alt: true, shift: true }, true),
        ...leftRightSteps([
          ["minute", { alt: true }],
          ["hour", { shift: true }],
          ["day", undefined],
        ]),
        step("week", "down", "up", undefined, true),
        step("month", "down", "up", { alt: true }, true),
        step("year", "down", "up", { alt: true, shift: true }, true),
      ],
    };
  }
  if (featureKind === "synastry") {
    return {
      family: "synastry",
      entries: leftRightSteps([
        ["minute", { alt: true }],
        ["hour", { shift: true }],
        ["day", undefined],
      ]),
    };
  }
  if (
    featureKind === "secondary-progression" ||
    featureKind === "tertiary-progression" ||
    featureKind === "minor-progression" ||
    featureKind === "solar-arc"
  ) {
    return {
      family: "progression",
      entries: leftRightSteps([
        ["day", { alt: true }],
        ["week", { shift: true }],
        ["month", undefined],
      ]),
    };
  }
  if (featureKind === "profections") {
    return {
      family: "profection",
      entries: leftRightSteps([
        ["day", { alt: true }],
        ["month", { shift: true }],
        ["year", undefined],
      ]),
    };
  }
  if (featureKind === "solar-revolution") {
    return {
      family: "solar-revolution",
      entries: leftRightSteps([
        ["oneDegree", { alt: true }],
        ["thirtyDegrees", { shift: true }],
        ["year", undefined],
      ]),
    };
  }
  if (featureKind === "lunar-revolution") {
    return { family: "lunar-revolution", entries: leftRightSteps([["cycle", undefined]]) };
  }
  if (featureKind === "planetary-return") {
    return {
      family: "planetary-return",
      entries: leftRightSteps([
        ["event", { shift: true }],
        ["cycle", undefined],
      ]),
    };
  }
  return null;
}

/** The catalog's units on the bar: the family's chosen units (from the bar's
 * menu), or its default ones when none is chosen or none applies. */
export function shownStepEntries(
  catalog: NavigationStepCatalog,
  shownUnits?: readonly string[] | null,
): NavigationStepEntry[] {
  const chosen = shownUnits ? catalog.entries.filter((entry) => shownUnits.includes(entry.unit)) : [];
  return chosen.length > 0 ? chosen : catalog.entries.filter((entry) => !entry.extra);
}

export function navigationHintGroups(
  chart: NavigationStepChart,
  t: TFunc,
  shownUnits?: readonly string[] | null,
): NavigationHintGroup[] {
  const catalog = navigationStepCatalog(chart);
  if (!catalog) return [];
  return shownStepEntries(catalog, shownUnits).map((entry) =>
    buildNavigationHintGroup(entry.unit, entry.backwardKey, entry.forwardKey, entry.modifiers, t));
}

/** Groups carrying their unit's custom step size: named by it ("3 days")
 * and stepping by it, on the bar and its tooltips. */
export function countedStepGroups(
  groups: NavigationHintGroup[],
  counts: NavbarStepCounts | null | undefined,
  t: TFunc,
): NavigationHintGroup[] {
  if (!counts) return groups;
  return groups.map((group) => {
    const count = isNavbarStepUnit(group.unit) ? counts[group.unit] ?? 1 : 1;
    if (count <= 1 || !isNavbarStepUnit(group.unit)) return group;
    const label = stepCountLabel(group.unit, count, t);
    return {
      ...group,
      label,
      stride: count,
      backwardLabel: t("toolbar.navbar.stepBackward", { unit: label }),
      forwardLabel: t("toolbar.navbar.stepForward", { unit: label }),
    };
  });
}

/** The unit a chart's key steps, so its custom size applies to the key as to
 * its arrows; null for keys outside the catalog (Space, classical phase
 * jumps) and for views that step on their own navigator. */
export function navigationStepUnitForKey(
  chart: NavigationStepChart,
  key: string,
  modifiers: { shift?: boolean; alt?: boolean },
): NavbarStepUnit | null {
  const catalog = navigationStepCatalog(chart);
  if (!catalog || catalog.localNavigator) return null;
  const shift = Boolean(modifiers.shift);
  const alt = Boolean(modifiers.alt);
  const entry = catalog.entries.find((candidate) =>
    (key === candidate.backwardKey || key === candidate.forwardKey) &&
    Boolean(candidate.modifiers?.shift) === shift &&
    Boolean(candidate.modifiers?.alt) === alt);
  return entry && isNavbarStepUnit(entry.unit) ? entry.unit : null;
}

function buildNavigationHintGroup(
  unit: NavigationHintUnit,
  backwardKey: NavigationHintKey,
  forwardKey: NavigationHintKey,
  modifiers: { shift?: boolean; alt?: boolean } | undefined,
  t: TFunc,
): NavigationHintGroup {
  const label = navigationHintUnitLabel(unit, t);
  return {
    id: `${unit}:${backwardKey}:${forwardKey}:${modifiers?.shift ? "shift" : ""}:${modifiers?.alt ? "alt" : ""}`,
    unit,
    label,
    modifiers,
    backwardKey,
    forwardKey,
    backwardLabel: t("toolbar.navbar.stepBackward", { unit: label }),
    forwardLabel: t("toolbar.navbar.stepForward", { unit: label }),
  };
}

export function navigationHintUnitLabel(unit: NavigationHintUnit, t: TFunc): string {
  switch (unit) {
    case "second": return t("toolbar.navbar.unit.second");
    case "minute": return t("toolbar.navbar.unit.minute");
    case "hour": return t("toolbar.navbar.unit.hour");
    case "day": return t("toolbar.navbar.unit.day");
    case "week": return t("toolbar.navbar.unit.week");
    case "month": return t("toolbar.navbar.unit.month");
    case "year": return t("toolbar.navbar.unit.year");
    case "degree": return t("toolbar.navbar.unit.degree");
    case "oneDegree": return t("toolbar.navbar.unit.oneDegree");
    case "thirtyDegrees": return t("toolbar.navbar.unit.thirtyDegrees");
    case "cycle": return t("toolbar.navbar.unit.cycle");
    case "event": return t("toolbar.navbar.unit.event");
    case "harmonic": return t("toolbar.navbar.unit.harmonic");
  }
}

function formatHarmonicNumber(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value)) return "9";
  return Number(value.toFixed(6)).toString();
}

/** Which document's step keys the moment field's ↑/↓ use. */
export type ChartMomentSteps = "chart" | "ephemeris";

export type ChartMomentControls = {
  /** The active chart's cursor (ISO). */
  cursorIso: string | null | undefined;
  steps?: ChartMomentSteps;
  dateConvention?: string;
  onSetMoment: (moment: string) => Promise<boolean>;
  onStep: (key: NavigationHintKey, modifiers?: { shift?: boolean; alt?: boolean }) => void;
  onStepEnd: (key: NavigationHintKey) => void;
};

/** Splits a title part around the chart's date and the time after it. */
export function splitTitleMoment(
  text: string,
  formattedDate: string,
): { before: string; moment: string; after: string } | null {
  const start = text.indexOf(formattedDate);
  if (!formattedDate || start < 0) return null;
  const rest = text.slice(start + formattedDate.length);
  const time = rest.match(/^\s+\d{1,2}:\d{2}(?::\d{2})?/)?.[0] ?? "";
  const end = start + formattedDate.length + time.length;
  return { before: text.slice(0, start), moment: text.slice(start, end), after: text.slice(end) };
}

/** The titlebar's date and time; a click turns it into the live field with
 * the clicked part selected. */
function TitleMomentText({ text, controls }: { text: string; controls: ChartMomentControls }) {
  const t = useT();
  // The x of the click that opened the field; null while showing the text.
  const [clickX, setClickX] = React.useState<number | null>(null);
  if (clickX !== null && controls.cursorIso) {
    return (
      <ChartMomentField
        cursorIso={controls.cursorIso}
        dateConvention={controls.dateConvention}
        onSetMoment={controls.onSetMoment}
        onStep={controls.onStep}
        onStepEnd={controls.onStepEnd}
        steps={controls.steps}
        onEditingChange={(next) => {
          if (!next) setClickX(null);
        }}
        autoFocus
        variant="title"
        displayText={text}
        initialPointerX={clickX}
      />
    );
  }
  return (
    <Tooltip>
      <TooltipTrigger
        delay={CHART_DATE_HINT_DELAY_MS}
        render={
          <span
            className="pointer-events-auto cursor-text"
            onClick={(event) => {
              event.preventDefault();
              event.stopPropagation();
              setClickX(event.clientX);
            }}
          />
        }
      >
        {text}
      </TooltipTrigger>
      <TooltipContent side="bottom" className="aries-mode-hint-flag">
        {t("toolbar.navbar.chartDateHint")}
      </TooltipContent>
    </Tooltip>
  );
}

function TitleText({
  parts,
  twoLine = false,
  renderText,
}: {
  parts: TitlePart[];
  twoLine?: boolean;
  /** Renders a plain text part (the titlebar date becomes editable here). */
  renderText?: (text: string) => React.ReactNode;
}) {
  const compact = parts.slice(0, Math.min(2, parts.length));
  const partText = (part: TitlePart) => (typeof part === "string" ? part : part.text);
  const partTitle = (part: TitlePart) => (typeof part === "string" ? undefined : part.title);
  const partStyle = (part: TitlePart): React.CSSProperties | undefined =>
    typeof part === "string" || !part.glyph ? undefined : { fontFamily: SYMBOL_FONT_CSS };
  const renderRun = (runParts: TitlePart[], keyPrefix: string) =>
    runParts.map((part, i) => (
      <React.Fragment key={`${keyPrefix}-${i}`}>
        {i > 0 ? (
          <span className="text-[color:var(--aries-titlebar-text)]" aria-hidden>
            {" • "}
          </span>
        ) : null}
        <span
          className="font-normal text-[color:var(--aries-titlebar-text)]"
          style={partStyle(part)}
          title={partTitle(part)}
        >
          {renderText && (typeof part === "string" || !part.glyph) ? renderText(partText(part)) : partText(part)}
        </span>
      </React.Fragment>
    ));
  if (twoLine) {
    // Phone: the name on the first line, kind and date on a defined second one.
    return (
      <span className="pointer-events-none flex min-w-0 max-w-full flex-col items-center leading-tight">
        <span className="block max-w-full truncate whitespace-nowrap">{renderRun(parts.slice(0, 1), "name")}</span>
        {parts.length > 1 ? (
          <span className="block max-w-full truncate whitespace-nowrap text-[length:var(--aries-font-size-small)]">
            {renderRun(parts.slice(1), "detail")}
          </span>
        ) : null}
      </span>
    );
  }
  return (
    <>
      <span className="pointer-events-none block min-w-0 max-w-full truncate whitespace-nowrap sm:hidden">
        {renderRun(compact, "compact")}
      </span>
      <span className="pointer-events-none hidden min-w-0 max-w-full truncate whitespace-nowrap sm:block">
        {renderRun(parts, "full")}
      </span>
    </>
  );
}

type TitlebarOverflowItem = { id: string; label: string; checked: boolean; run: () => void };

/** Phone title bar: the secondary toggles share one overflow menu so the
 * remaining direct actions keep 44 px targets and the title keeps its room. */
function MobileTitlebarOverflow({ items }: { items: readonly (TitlebarOverflowItem | null)[] }) {
  const t = useT();
  const visible = items.filter((item): item is TitlebarOverflowItem => item !== null);
  if (!visible.length) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label={t("toolbar.moreActions")}
        className="flex h-[var(--morinus-header-btn-h)] w-[var(--morinus-header-btn-w)] items-center justify-center rounded-[var(--morinus-header-btn-radius)] text-[color:var(--aries-titlebar-icon)] outline-none data-[popup-open]:bg-sidebar-accent data-[popup-open]:text-[color:var(--aries-titlebar-icon-active)]"
      >
        <Ellipsis className="size-[var(--morinus-header-icon-size)]" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-max max-w-(--available-width)">
        {visible.map((item) => (
          <DropdownMenuCheckboxItem
            key={item.id}
            checked={item.checked}
            onCheckedChange={() => item.run()}
            className="min-h-11"
          >
            {item.label}
          </DropdownMenuCheckboxItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function HeaderButton({
  label,
  onClick,
  active,
  pressed = active,
  shown,
  children,
}: {
  label: string;
  onClick?: () => void;
  active?: boolean;
  pressed?: boolean;
  /** A sidebar view button whose view is showing: its glyph is lit. */
  shown?: boolean;
  children: React.ReactNode;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={pressed}
            onClick={onClick}
            className={cn(
              "flex h-[var(--morinus-header-btn-h)] w-[var(--morinus-header-btn-w)] items-center justify-center rounded-[var(--morinus-header-btn-radius)] text-[color:var(--aries-titlebar-icon)] transition-colors duration-[var(--aries-motion-shell-duration)] ease-[var(--aries-motion-shell-ease)] hover:bg-sidebar-accent hover:text-[color:var(--aries-titlebar-icon-hover)]",
              active && "bg-sidebar-accent text-[color:var(--aries-titlebar-icon-active)]",
              shown && "text-[color:var(--aries-titlebar-icon-active)]",
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

function isInteractivePointerTarget(target: EventTarget | null): boolean {
  // Pointer targets inside icon buttons are often SVGElement/path nodes rather
  // than HTMLElement. Treat every DOM Element as eligible for closest() so a
  // button's pointer sequence can never leak into parent drag/focus handling.
  const element = target instanceof Element ? target : null;
  if (!element) return false;
  return Boolean(
    element.closest(
      'button, input, textarea, select, a[href], [role="button"], [contenteditable="true"]',
    ),
  );
}

function ChartArea({
  chart,
  activeDoc,
  surface,
  navbar,
  keyboardFocusTarget,
}: {
  chart: ChartRenderSnapshot | null;
  activeDoc: WorkspaceDocument | null;
  surface?: React.ReactNode;
  navbar?: ModeHintRailProps | null;
  keyboardFocusTarget?: HTMLElement | null;
}) {
  const onOpenSettings = React.useContext(OpenSettingsContext);
  const inspectorOpen = useFrameLayoutStore((s) => s.inspectorOpen);
  const notesOpen = useFrameLayoutStore((s) => s.notesPaneOpen);
  const styleEditorOpen = useFrameLayoutStore((s) => s.styleEditorOpen);
  const rightPaneWidth = useFrameLayoutStore((s) => s.rightPaneWidth);
  const transitSearchPane = useWorkspaceStore((s) => s.transitSearchPane);
  const transitListPane = useWorkspaceStore((s) => s.transitListPane);
  const directionsPane = useWorkspaceStore((s) => s.directionsPane);
  const timeLordPane = useWorkspaceStore((s) => s.timeLordPane);
  const zodiacalReleasingPane = useWorkspaceStore((s) => s.zodiacalReleasingPane);
  const firdariaPane = useWorkspaceStore((s) => s.firdariaPane);
  const decennialsPane = useWorkspaceStore((s) => s.decennialsPane);
  const profectionsPane = useWorkspaceStore((s) => s.profectionsPane);
  const eclipsesPane = useWorkspaceStore((s) => s.eclipsesPane);
  const pdPositionsPane = useWorkspaceStore((s) => s.pdPositionsPane);
  const synodicCyclesPane = useWorkspaceStore((s) => s.synodicCyclesPane);
  const chartEventsPane = useWorkspaceStore((s) => s.chartEventsPane);
  const aspectListPane = useWorkspaceStore((s) => s.aspectListPane);
  const calendarPane = useWorkspaceStore((s) => s.calendarPane);
  const ephemerisControlsPane = useWorkspaceStore((s) => s.ephemerisControlsPane);
  const featureCatalogPane = useWorkspaceStore((s) => s.featureCatalogPane);
  const activeRightPane = activeRightPaneModule({
    inspectorOpen,
    notesOpen,
    styleEditorOpen,
    transitSearchPane,
    transitListPane,
    directionsPane,
    timeLordPane,
    zodiacalReleasingPane,
    firdariaPane,
    decennialsPane,
    profectionsPane,
    eclipsesPane,
    pdPositionsPane,
    synodicCyclesPane,
    chartEventsPane,
    aspectListPane,
    calendarPane,
    ephemerisControlsPane,
    activeEphemerisDocumentId: activeDoc?.kind === "ephemeris" ? activeDoc.id : null,
    featureCatalogPane,
  });
  const rightPaneOpen = activeRightPane !== null;
  const rightPanePolicy = rightPaneWidthPolicy(activeRightPane);
  const effectiveRightPaneWidth = activeRightPane
    ? clampRightPaneWidth(rightPaneWidth, rightPanePolicy)
    : rightPaneWidth;
  const rightPaneTrack = useCoherentRightPaneTrack(
    rightPaneOpen,
    effectiveRightPaneWidth,
  );
  const closeRightPane = React.useCallback(() => {
    hideWorkspaceSidebar();
  }, []);
  // Touch layout: the Inspector becomes a sheet under the wheel, every other
  // pane a full-screen view that Back minimizes to a bar (still mounted), and
  // the stepping rail docks in flow under the wheel.
  const mobile = useMobileLayout();
  const sidebarBand = useSidebarBandAttribute();
  const touchPane = useTouchPanePresentation(mobile, activeRightPane);
  // The bottom table pane belongs to the window; it shows its table for the
  // active chart tab (none on a touch layout or a tab without a chart).
  // It is one document: the Speculum, then the open tiles (daemon-owned list).
  const bottomPaneOpen = useFrameLayoutStore((s) => s.bottomPaneOpen);
  const bottomPaneHeight = useFrameLayoutStore((s) => s.bottomPaneHeight);
  const bottomPaneTiles = bottomPaneDocumentTiles(useWorkspaceManifest());
  const bottomPaneHead = bottomPaneOpen ? bottomPaneDocumentHead(activeDoc, bottomPaneTiles) : null;
  const bottomPane = useBottomPaneShown(mobile ? null : activeDoc, bottomPaneHead);
  // The pane's sash stays on the chart frame's bottom edge while the pane is closed.
  const speculumDocument = !mobile && bottomPaneShows(activeDoc, "positions") ? activeDoc : null;
  // Which chart the pane's table belongs to: the status line's name and type
  // fields (statusFields[0] is the build). Kept by value, so a time step,
  // which changes only the date field, re-renders nothing.
  const sourceFields = chart ? (chart.comparisonChart?.meta.statusFields ?? chart.primaryChart.meta.statusFields) : undefined;
  const sourceName = sourceFields?.[1];
  const sourceKind = sourceFields?.[2];
  const speculumSource = React.useMemo(() => ({ name: sourceName, kind: sourceKind }), [sourceName, sourceKind]);
  // Stable, so the memoized pane does not re-render on a chart pane resize.
  const openAsteroidSettings = React.useMemo(
    () => (onOpenSettings ? () => onOpenSettings("asteroids") : undefined),
    [onOpenSettings],
  );
  const touchPresentation = touchPane.presentation;
  // Search can fill the chart frame; leaving Search ends it.
  const searchPaneFull = useFrameLayoutStore((s) => s.searchPaneFull);
  const setSearchPaneFull = useFrameLayoutStore((s) => s.setSearchPaneFull);
  const rightPaneFull = searchPaneFull && activeRightPane === "transit-search" && !mobile;
  // The titlebar title sits over the chart field: this surface tells it where
  // its sidebar track ends, in the frame the track changes. Search in full
  // screen covers the chart frame, so the title centres over it.
  useLayoutEffect(() => {
    publishTitlebarRightTrack(
      rightTrackWidth(rightPaneTrack.open && !mobile && !rightPaneFull, rightPaneTrack.width),
      rightPaneTrack.transitioning,
    );
  }, [mobile, rightPaneFull, rightPaneTrack.open, rightPaneTrack.transitioning, rightPaneTrack.width]);
  useEffect(() => {
    if (searchPaneFull && activeRightPane !== "transit-search") {
      useFrameLayoutStore.getState().setSearchPaneFull(false);
    }
  }, [activeRightPane, searchPaneFull]);
  const [chartPaneElement, setChartPaneElement] = useState<HTMLDivElement | null>(null);
  const focusTarget = keyboardFocusTarget ?? chartPaneElement;
  const focusChart = React.useCallback(() => {
    focusTarget?.focus({ preventScroll: true });
  }, [focusTarget]);
  const chartPaneViewport = useElementSize(chartPaneElement);
  const chartPaneSize = Math.min(chartPaneViewport.width, chartPaneViewport.height);
  const navbarScale = chartNavbarScaleForPane(chartPaneSize);
  const focusKey = [
    chart?.document?.documentId ?? activeDoc?.id ?? (chart ? "chart" : "empty"),
    chart?.displayDatetime ?? "",
  ].join(":");

  useEffect(() => {
    if (!focusTarget) return;
    const canRestore = () => !document.activeElement?.matches("iframe[data-notes-editor]") &&
      shouldRestoreWorkspaceKeyboardFocus(focusTarget);
    if (!canRestore()) return;
    const frame = window.requestAnimationFrame(() => {
      if (canRestore()) {
        focusChart();
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [focusChart, focusTarget, focusKey]);

  const focusChartPane = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (isInteractivePointerTarget(event.target)) return;
    if (!focusTarget || !shouldRestoreWorkspaceKeyboardFocus(focusTarget)) return;
    focusChart();
  }, [focusChart, focusTarget]);

  return (
    <div
      className={cn(
        "right-pane-split relative grid flex-1 min-h-0 bg-transparent",
        rightPaneTrack.transitioning &&
          "transition-[grid-template-columns] duration-[var(--aries-motion-shell-duration)] ease-[var(--aries-motion-shell-ease)]",
      )}
      onTransitionEnd={rightPaneTrack.onTransitionEnd}
      style={{
        "--right-pane-width": `${rightPaneTrack.width}px`,
        // Phone: the open pane is a second row, so the wheel shrinks into the
        // space above it instead of being covered (the canvas keeps its
        // centred-square resize contract).
        gridTemplateRows: mobile
          ? touchPresentation === "sheet" || touchPresentation === "minimized"
            ? "minmax(0, 1fr) auto"
            : "minmax(0, 1fr)"
          : undefined,
        gridTemplateColumns: mobile
          ? "minmax(0, 1fr)"
          : rightPaneTrack.open
            ? "minmax(0, 1fr) min(var(--right-pane-width), 50vw)"
            : "minmax(0, 1fr) 0px",
      } as React.CSSProperties}
    >
      <div
        className={cn(BOTTOM_PANE_COLUMN_CLASS, "relative flex min-h-0 min-w-0 flex-col")}
        // A dragged cap; without one, CSS caps the pane at 30% of this column.
        style={bottomPaneHeight === null ? undefined : { "--bottom-pane-height": `${bottomPaneHeight}px` } as React.CSSProperties}
      >
        <div
          ref={setChartPaneElement}
          tabIndex={-1}
          data-workspace-focus-anchor=""
          // Events dragged from an Events pane open as their charts when dropped here.
          data-aries-event-drop-chart=""
          className="relative min-h-0 min-w-0 flex-1 overflow-hidden outline-none"
          onPointerDown={focusChartPane}
          style={{ "--aries-navbar-scale": navbarScale.toFixed(3) } as React.CSSProperties}
        >
          <EventChartDropOverlay />
          {surface ?? (chart ? (
            chart.sideBySide?.enabled ? (
              <SideBySideCharts chart={chart} view={chart.sideBySide} Surface={SplitChartSurface} />
            ) : <ChartSurface chart={chart} />
          ) : (
            <WorkspaceDocumentSurface>
              <EmptyWorkspace />
            </WorkspaceDocumentSurface>
          ))}
          {navbar ? <ModeHintRail {...navbar} mobile={mobile} /> : null}
        </div>
        {speculumDocument ? (
          <BottomPaneSash documentId={speculumDocument.id} shown={Boolean(bottomPane)} onOpen={openSpeculum} />
        ) : null}
        {bottomPane ? <div aria-hidden data-bottom-pane-cap="" /> : null}
        {bottomPane ? (
          <SpeculumSourceContext.Provider value={speculumSource}>
          <BottomTablePane
            doc={bottomPane.doc}
            tableId={bottomPane.tableId}
            pending={bottomPane.pending}
            chart={chart}
            onOpenAsteroidSettings={openAsteroidSettings}
            // The Speculum alone until the daemon's open list is known.
            documentTiles={bottomPaneTiles ?? NO_BOTTOM_PANE_TILES}
          />
          </SpeculumSourceContext.Provider>
        ) : null}
      </div>
      {rightPaneOpen && !mobile ? (
        <RightPaneSash
          width={effectiveRightPaneWidth}
          minWidth={rightPanePolicy.minContentWidth}
          onResizeStart={rightPaneTrack.stopTransition}
          onCollapse={closeRightPane}
          full={rightPaneFull}
          onFullChange={activeRightPane === "transit-search" ? setSearchPaneFull : undefined}
        />
      ) : null}
      {touchPresentation === "minimized" ? (
        <TouchPaneRestoreBar activeRightPane={activeRightPane} onClose={closeRightPane} />
      ) : null}
      <aside
        aria-hidden={!rightPaneOpen || touchPresentation === "minimized"}
        data-right-pane-module={activeRightPane ?? undefined}
        data-right-pane-role={rightPaneOpen ? rightPanePolicy.role : undefined}
        data-right-pane-full={rightPaneFull ? "" : undefined}
        data-sidebar-band={sidebarBand}
        data-touch-pane={touchPresentation ?? undefined}
        inert={touchPresentation === "minimized" || undefined}
        className={cn(
          // The mounted pane owns the one material boundary: Inspector/Notes
          // paint themselves, while other retained panes use
          // RightInspectorPaneFrame. An opaque shell here would block their
          // authored alpha and backdrop filter.
          "box-border min-w-0 overflow-hidden border-l border-[color:var(--aries-titlebar-seam-rule)] bg-transparent pt-[var(--titlebar-pane-pad-top)] text-[color:var(--aries-panel-text)]",
          !rightPaneOpen && "pointer-events-none",
          mobile && touchPresentation !== "fullscreen" && touchPresentation !== "minimized" && "aries-mobile-pane-sheet",
          // A minimized view keeps its full-screen box (hidden), so its list
          // keeps its viewport and scroll position for the way back.
          (touchPresentation === "fullscreen" || touchPresentation === "minimized") && "aries-touch-pane-fullscreen",
          touchPresentation === "minimized" && "aries-touch-pane-minimized",
          mobile && !rightPaneOpen && "hidden",
        )}
        style={
          {
            "--right-pane-min-content-width": `${rightPanePolicy.minContentWidth}px`,
            "--right-pane-preferred-width": `${rightPanePolicy.preferredWidth}px`,
          } as React.CSSProperties
        }
      >
        {rightPaneOpen && !mobile ? <SidebarListCorner /> : null}
        {mobile ? null : <SidebarBandTunerHost />}
        {touchPresentation === "fullscreen" || touchPresentation === "minimized" ? (
          <>
            <TouchPaneBackRow token={touchPane.token} />
            <div className="aries-touch-pane-body">
              <RetainedPaneVisibleContext value={touchPresentation !== "minimized"}>
                <RightPaneStack chart={chart} activeDoc={activeDoc} focusChart={focusChart} />
              </RetainedPaneVisibleContext>
            </div>
          </>
        ) : (
          rightPaneOpen ? <RightPaneStack chart={chart} activeDoc={activeDoc} focusChart={focusChart} /> : null
        )}
      </aside>
    </div>
  );
}

const CHART_NAVBAR_SCALE_REFERENCE = 760;
const CHART_NAVBAR_MIN_SCALE = 0.78;

function chartNavbarScaleForPane(chartPaneSize: number): number {
  if (!Number.isFinite(chartPaneSize) || chartPaneSize <= 0) return 1;
  return Math.max(
    CHART_NAVBAR_MIN_SCALE,
    Math.min(1, chartPaneSize / CHART_NAVBAR_SCALE_REFERENCE),
  );
}

const RIGHT_PANE_RESIZING_ATTR = "data-right-pane-resizing";

/**
 * Synchronize right-pane reveal/conceal with the left sidebar's existing CSS
 * width transition. The desired pane mounts immediately, but the grid retains
 * its previously painted track until this layout effect advances both tracks
 * in the same pre-paint browser update.
 *
 * Transition styling exists only for that visibility handoff. Once it ends,
 * window resizing and direct sash writes remain completely fluid and do not
 * inherit a persistent `grid-template-columns` transition.
 */
function useCoherentRightPaneTrack(open: boolean, width: number) {
  const [layoutOpen, setLayoutOpen] = useState(open);
  const [transitioning, setTransitioning] = useState(false);

  useLayoutEffect(() => {
    if (open === layoutOpen) return;
    // This is the deliberate pre-paint handoff between the two grid tracks;
    // deferring it would expose one frame with mismatched chart/pane widths.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setTransitioning(true);
    setLayoutOpen(open);
  }, [layoutOpen, open]);

  const onTransitionEnd = React.useCallback(
    (event: React.TransitionEvent<HTMLDivElement>) => {
      if (
        event.currentTarget !== event.target ||
        event.propertyName !== "grid-template-columns"
      ) {
        return;
      }
      setTransitioning(false);
    },
    [],
  );

  const stopTransition = React.useCallback(() => {
    setTransitioning(false);
  }, []);

  return {
    open: layoutOpen,
    width,
    transitioning,
    onTransitionEnd,
    stopTransition,
  };
}

/** The right pane's sash. Pulled below the collapse threshold the pane
 * closes. A pane that can fill the chart frame (Search) does so when pulled
 * past its widest by the same distance, as the bottom pane's sash does; in
 * full screen the sash lies on the frame's left edge and a pull back docks it. */
function RightPaneSash({
  width,
  minWidth,
  onResizeStart,
  onCollapse,
  full = false,
  onFullChange,
}: {
  width: number;
  minWidth: number;
  onResizeStart?: () => void;
  onCollapse: () => void;
  full?: boolean;
  onFullChange?: (full: boolean) => void;
}) {
  const t = useT();
  const setRightPaneWidth = useFrameLayoutStore((s) => s.setRightPaneWidth);
  const resetRightPaneWidth = useFrameLayoutStore((s) => s.resetRightPaneWidth);
  const setRightPaneDragging = useFrameLayoutStore((s) => s.setRightPaneDragging);
  const dragging = useFrameLayoutStore((s) => s.rightPaneDragging);
  const activeRef = useRef(false);
  const collapseInProgressRef = useRef(false);
  const splitRef = useRef<HTMLElement | null>(null);
  const containerRightRef = useRef(0);
  const maxWidthRef = useRef(Number.POSITIVE_INFINITY);
  const fullRef = useRef(full);
  const lastWidthRef = useRef(width);
  const dragStartWidthRef = useRef(width);
  const windowMoveHandlerRef = useRef<((event: PointerEvent) => void) | null>(null);
  const windowEndHandlerRef = useRef<((event: PointerEvent) => void) | null>(null);

  const setLiveRightPaneWidth = React.useCallback((nextWidth: number) => {
    splitRef.current?.style.setProperty("--right-pane-width", `${nextWidth}px`);
    // The title over the chart field follows the track in the same frame.
    publishTitlebarRightTrack(rightTrackWidth(true, nextWidth));
  }, []);

  const removeWindowDragListeners = React.useCallback(() => {
    if (windowMoveHandlerRef.current) {
      window.removeEventListener("pointermove", windowMoveHandlerRef.current);
      windowMoveHandlerRef.current = null;
    }
    if (windowEndHandlerRef.current) {
      window.removeEventListener("pointerup", windowEndHandlerRef.current);
      window.removeEventListener("pointercancel", windowEndHandlerRef.current);
      windowEndHandlerRef.current = null;
    }
  }, []);

  const finishCollapse = React.useCallback(() => {
    if (!activeRef.current) return;
    activeRef.current = false;
    removeWindowDragListeners();
    setLiveRightPaneWidth(dragStartWidthRef.current);
    setRightPaneWidth(dragStartWidthRef.current);
    collapseInProgressRef.current = true;
    onCollapse();
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => {
        collapseInProgressRef.current = false;
        setRightPaneDragging(false);
        splitRef.current = null;
        document.documentElement.removeAttribute(RIGHT_PANE_RESIZING_ATTR);
      });
    });
  }, [
    onCollapse,
    removeWindowDragListeners,
    setLiveRightPaneWidth,
    setRightPaneDragging,
    setRightPaneWidth,
  ]);

  const updateDragWidth = React.useCallback(
    (clientX: number) => {
      if (!activeRef.current) return;
      const raw = containerRightRef.current - clientX;
      if (raw < RIGHT_PANE_COLLAPSE_THRESHOLD) {
        finishCollapse();
        return;
      }
      if (onFullChange) {
        const nextFull = raw > maxWidthRef.current + RIGHT_PANE_COLLAPSE_THRESHOLD;
        if (nextFull !== fullRef.current) {
          fullRef.current = nextFull;
          onFullChange(nextFull);
        }
        if (nextFull) return;
      }
      const clamped = Math.min(
        maxWidthRef.current,
        clampRightPaneWidth(raw, { minContentWidth: minWidth }),
      );
      lastWidthRef.current = clamped;
      setLiveRightPaneWidth(clamped);
    },
    [finishCollapse, minWidth, onFullChange, setLiveRightPaneWidth],
  );

  const endDrag = React.useCallback(
    (pointerId?: number, handle?: HTMLElement | null) => {
      if (!activeRef.current) return;
      activeRef.current = false;
      removeWindowDragListeners();
      document.documentElement.removeAttribute(RIGHT_PANE_RESIZING_ATTR);
      setRightPaneWidth(lastWidthRef.current);
      setRightPaneDragging(false);
      splitRef.current = null;
      if (pointerId != null && handle) {
        try {
          handle.releasePointerCapture(pointerId);
        } catch {
          /* already released */
        }
      }
    },
    [removeWindowDragListeners, setRightPaneDragging, setRightPaneWidth],
  );

  const onPointerDown = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      event.preventDefault();
      onResizeStart?.();
      const handle = event.currentTarget;
      const pointerId = event.pointerId;
      const split = handle.closest<HTMLElement>(".right-pane-split");
      if (!split) return;
      const rect = split.getBoundingClientRect();
      const maxWidth = window.innerWidth * 0.5;
      const visibleWidth = Math.min(width, maxWidth);
      splitRef.current = split;
      containerRightRef.current = rect.right;
      maxWidthRef.current = maxWidth;
      fullRef.current = full;
      lastWidthRef.current = visibleWidth;
      dragStartWidthRef.current = visibleWidth;
      activeRef.current = true;
      document.documentElement.setAttribute(RIGHT_PANE_RESIZING_ATTR, "");
      setRightPaneDragging(true);

      const onWindowMove = (moveEvent: PointerEvent) => {
        if (moveEvent.pointerId !== pointerId) return;
        moveEvent.preventDefault();
        updateDragWidth(moveEvent.clientX);
      };
      const onWindowEnd = (endEvent: PointerEvent) => {
        if (endEvent.pointerId !== pointerId) return;
        endEvent.preventDefault();
        endDrag(endEvent.pointerId, handle);
      };
      windowMoveHandlerRef.current = onWindowMove;
      windowEndHandlerRef.current = onWindowEnd;
      window.addEventListener("pointermove", onWindowMove, { passive: false });
      window.addEventListener("pointerup", onWindowEnd, { passive: false });
      window.addEventListener("pointercancel", onWindowEnd, { passive: false });

      try {
        handle.setPointerCapture(pointerId);
      } catch {
        /* synthetic events may lack a real pointer to capture */
      }
    },
    [endDrag, full, onResizeStart, setRightPaneDragging, updateDragWidth, width],
  );

  useEffect(() => {
    return () => {
      removeWindowDragListeners();
      if (!collapseInProgressRef.current) {
        document.documentElement.removeAttribute(RIGHT_PANE_RESIZING_ATTR);
        setRightPaneDragging(false);
      }
    };
  }, [removeWindowDragListeners, setRightPaneDragging]);

  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={t("toolbar.resizeRightSidebar")}
      onPointerDown={onPointerDown}
      onDoubleClick={resetRightPaneWidth}
      className={cn(
        "absolute inset-y-0 z-50 w-3 cursor-col-resize touch-none select-none outline-none pointer-coarse:w-8",
        "after:absolute after:inset-y-0 after:w-[var(--aries-sash-rule-size)] after:bg-[color:var(--aries-sash-idle-color)] after:content-['']",
        // In full screen, inside the frame's left edge (clear of the sidebar's sash).
        full ? "after:left-0" : "-translate-x-1/2 after:left-1/2 after:-translate-x-1/2",
        dragging && "after:bg-[color:var(--aries-sash-active-color)]",
      )}
      style={{ left: full ? 0 : "calc(100% - min(var(--right-pane-width), 50vw))" }}
    />
  );
}

/**
 * The chart canvas plus its four corner-overlay clusters. Hosts the sizing
 * element so the canvas re-measures when the panel is dragged (the
 * ResizeObserver in useElementSize fires on width change automatically).
 */
function SplitChartSurface(props: React.ComponentProps<typeof ChartSurface>) {
  const document = props.chart.document;
  if (document && isMdoVisualMode(document.chartVisualMode) && usesLegacyAscensionalRenderer(props.chart)) {
    return <MundaneChartView
      key={document.documentId}
      documentId={document.documentId}
      parentDocumentId={null}
      sourceName={props.chart.primaryChart.meta.name}
      refreshKey={document.displayDatetime}
      renderSnapshot={props.chart}
      snapshotData={props.chart.mundaneChart}
      exportRegistrationEnabled={props.exportRegistrationEnabled}
    />;
  }
  return <ChartSurface {...props} />;
}

export function ChartSurface({
  chart: sourceChart,
  appControlsEnabled = true,
  inheritAppTheme = true,
  resolvedTheme,
  exportRegistrationEnabled = true,
  wheelVerticalAlignment = "center",
  hiddenCornerEdge = null,
}: {
  chart: ChartRenderSnapshot;
  appControlsEnabled?: boolean;
  inheritAppTheme?: boolean;
  resolvedTheme?: ThemeState | null;
  exportRegistrationEnabled?: boolean;
  wheelVerticalAlignment?: WheelVerticalAlignment;
  /** Side by side, one chart in two views: the pane leaves out the corners
   * on its inner edge, which the other pane already shows. */
  hiddenCornerEdge?: "left" | "right" | null;
}) {
  const dashboardView = useFrameLayoutStore((state) => frameDashboardView(state, sourceChart.dashboard));
  const crossGridSide = useCrossGridTuneStore((state) => state.side);
  const chart = React.useMemo(
    () => withDashboardView(sourceChart, dashboardView),
    [sourceChart, dashboardView],
  );
  const [hostElement, setHostElement] = useState<HTMLDivElement | null>(null);
  const viewport = useElementSize(hostElement);
  const viewportWidth = viewport.width;
  const viewportHeight = viewport.height;
  const appTheme = useThemeStore((state) => state.theme);
  const appStyleRevision = useStyleRevision();
  const selectedAspectBody = useWorkspaceStore((state) => aspectViewState(state, chart.document?.documentId).selectedAspectBody);
  const hideAllAspects = useWorkspaceStore((state) => aspectViewState(state, chart.document?.documentId).hideAllAspects);
  const minorOnlyAspects = useWorkspaceStore((state) => aspectViewState(state, chart.document?.documentId).minorOnlyAspects);
  const theme = resolvedTheme === undefined ? appTheme : resolvedTheme;
  const t = useT();
  const styleRevision = resolvedTheme === undefined
    ? appStyleRevision
    : `${theme?.schemaVersion ?? 0}:${theme?.styleRevision ?? 0}:${theme?.styleHash ?? "none"}`;

  useEffect(() => {
    if (!exportRegistrationEnabled) return;
    if (chart.squareChart || (chart.rings?.length ?? 0) >= 3) return;
    const documentId = chart.document?.documentId;
    if (!documentId || viewportWidth <= 0 || viewportHeight <= 0) return;
    return registerChartExportRenderer(documentId, (request) => {
      const geometryDraft = useChartStyleEditorStore.getState();
      return renderChartSurfaceExport(
        chart,
        theme,
        { width: viewportWidth, height: viewportHeight },
        request,
        {
          selectedBody: selectedAspectBody,
          hideAll: hideAllAspects,
          minorOnly: minorOnlyAspects,
        },
        assembleWheelGeometryPreview(geometryDraft),
        t,
      );
    });
  }, [
    chart,
    exportRegistrationEnabled,
    hideAllAspects,
    minorOnlyAspects,
    selectedAspectBody,
    t,
    theme,
    viewportHeight,
    viewportWidth,
  ]);

  const primaryChart = chart.primaryChart;
  const isMultiwheel = (chart.rings?.length ?? 0) >= 3;
  const displayChart = informationDisplayChart(chart);
  // The square drawing carries the chart facts in its centre (date, time,
  // place, coordinates, name, house system, day and hour), as the
  // traditional Morinus wheel does: the corners do not repeat them.
  const squareInformation = !isMultiwheel && Boolean(chart.squareChart);
  const centerInformation = squareInformation || !isMultiwheel && primaryChart.options.theme === 1
    && primaryChart.options.wheelGeometryPresets?.compact?.overrides["wheel.presentation"] === "traditional-morinus"
    && primaryChart.options.showInformation && !hasRelationshipCornerInformation(primaryChart);
  const primaryCornerLines = primaryChart.meta.cornerLines;
  const cornerChart =
    primaryCornerLines?.topLeft?.length || primaryCornerLines?.bottomLeft?.length
      ? primaryChart
      : displayChart;
  // Every stepped snapshot is a new chart object with the same daemon palette.
  // Key on the palette's content so a time step does not re-resolve both wheel
  // styles; a real palette change still produces a new key.
  const chartPaletteKey = JSON.stringify(primaryChart.palette ?? null);
  const palette = React.useMemo(
    () => ({
      ...readPaletteFromTheme(theme),
      ...resolvePalette(JSON.parse(chartPaletteKey)),
      ...readPaletteProfileOverrides(theme),
    }),
    [chartPaletteKey, theme],
  );
  const chartTextFont = morinusTextFontFromTokens(theme?.appTokens);
  const chartSymbolFont = resolveSymbolFont(theme?.appTokens);
  const wheelStyle = React.useMemo(
    () =>
      resolveWheelRenderStyleFromTokens(
        (cssVar) => theme?.chartPalette?.[cssVar],
        {
          palette,
          revision: styleRevision,
          fontSymbols: chartSymbolFont,
          fontUi: chartTextFont,
        },
      ),
    [chartSymbolFont, chartTextFont, palette, styleRevision, theme?.chartPalette],
  );
  const overlayStyle = wheelStyle.overlays;
  // Partial overlay modes keep the live wheel cheap while the snapshot cache
  // retains previous stable rows until the next full overlay replaces them.
  const mobile = useMobileLayout();
  // The square figure's "Four corners" composition carries the top-right
  // rows itself (its signals list; day and hour in its centre).
  const squareComposition = squareInformation && dashboardShown(chart.dashboard) && !mobile;
  const overlayRows = squareComposition ? [] : (displayChart.overlay?.rows ?? [])
    .filter((row) => !(squareInformation && row.group === "dayhour"));
  const overlaySections = splitOverlayRows(overlayRows);
  const hasOverlayRows = overlayRows.length > 0;
  const overlayMetrics = resolveWheelOverlayMetrics(overlayStyle, viewport);
  const {
    infoFontSize,
    iconSize: overlayIconSize,
    labelSize: overlayLabelSize,
    lineHeight: overlayLineHeight,
    gapAfterDayHour: overlayGapAfterDayHour,
    gapBetweenGroups: overlayGapBetweenGroups,
    columnGap: overlayColumnGap,
    edgeInset,
    topEdgeInset,
    maxWidth: overlayMaxWidth,
  } = overlayMetrics;
  const wheelProfile: WheelTypographyProfile =
    wheelTypographyProfileForTheme(primaryChart.options.theme);
  const projectedOverlayStyle = projectWheelAuthoringStyle(
    wheelStyle,
    overlayMetrics.chartSize / 2,
    wheelProfile,
  );

  const canvas = (
    <ChartCanvas
      chart={chart}
      appControlsEnabled={appControlsEnabled}
      inheritAppTheme={inheritAppTheme}
      exportRegistrationEnabled={exportRegistrationEnabled}
      wheelVerticalAlignment={wheelVerticalAlignment}
    />
  );
  const showInformationCorners =
    !isMultiwheel && !centerInformation && cornerChart.options.showInformation;
  const showHouseSystemCorner = !isMultiwheel && !squareInformation && displayChart.options.showHouseSystem;
  const informationTopLines = radixOverlayTopLeftLines(cornerChart, chart.radixChart);
  const informationPlaceLines =
    cornerChart.meta.cornerLines?.bottomLeft ??
    [cornerChart.meta.place, cornerChart.meta.placeCoords];
  const houseSystemCornerLines = displayChart.meta.houseSystemLines ?? [];
  // Chart dashboard: one top-left chart-data block at the module text size;
  // the bottom corners stay empty (lib/chart/dashboard-layout.ts).
  const dashboardCorners = !mobile && dashboardShown(chart.dashboard);
  // Biwheel dashboard: the second data block (the other chart's identity, or
  // the place) sits in the bottom corner opposite the grid (dashboard-layout
  // computeCrossLayout reserves it there).
  const biwheelDashboard = dashboardCorners && dashboardSplitsData(chart.dashboard, hasRelationshipCornerInformation(cornerChart));
  const dashboardTopLines = dashboardCorners
    ? dashboardTopLeftLines(
      showInformationCorners ? informationTopLines : [],
      showInformationCorners && !biwheelDashboard ? informationPlaceLines : [],
      showHouseSystemCorner ? houseSystemCornerLines : [],
    )
    : [];
  const dashboardOtherLines = biwheelDashboard && showInformationCorners
    ? informationPlaceLines.filter((line): line is string => Boolean(line))
    : [];
  const overlayCorner = (sections: ReturnType<typeof splitOverlayRows>, style: React.CSSProperties) => (
    <OverlayCorner
      wheelStyle={projectedOverlayStyle}
      sections={sections}
      palette={palette}
      labelSize={overlayLabelSize}
      iconSize={overlayIconSize}
      lineHeight={overlayLineHeight}
      gapAfterDayHour={overlayGapAfterDayHour}
      gapBetweenGroups={overlayGapBetweenGroups}
      columnGap={overlayColumnGap}
      glyphLineHeight={overlayStyle.glyphLineHeight}
      maxWidth={mobile ? undefined : overlayMaxWidth}
      inFlow={mobile}
      style={style}
    />
  );
  const showLeftCorners = hiddenCornerEdge !== "left";
  const showRightCorners = hiddenCornerEdge !== "right";
  const topLeftLines = !showLeftCorners ? null : dashboardCorners ? (
    <CornerLines
      semanticClassId="chartOverlay.information.topLeft"
      corner="topLeft"
      wheelStyle={projectedOverlayStyle}
      lines={dashboardTopLines}
      color={palette.textDim}
      fontSize={dashboardTextSize(viewportWidth, viewportHeight)}
      gap={overlayStyle.infoGap}
      lineHeight={overlayStyle.cornerLineHeight}
      style={{ top: topEdgeInset, left: edgeInset, textAlign: "left" }}
    />
  ) : showInformationCorners ? (
    <CornerLines
      semanticClassId="chartOverlay.information.topLeft"
      corner="topLeft"
      wheelStyle={projectedOverlayStyle}
      lines={informationTopLines}
      color={palette.textDim}
      fontSize={infoFontSize}
      gap={overlayStyle.infoGap}
      lineHeight={overlayStyle.cornerLineHeight}
      inFlow={mobile}
      style={mobile ? FLOW_TEXT_START : { top: topEdgeInset, left: edgeInset, textAlign: "left" }}
    />
  ) : null;
  const bottomLeftLines = showLeftCorners && showInformationCorners && !dashboardCorners ? (
    <CornerLines
      semanticClassId={informationCornerClass(cornerChart, "bottomLeft")}
      corner="bottomLeft"
      wheelStyle={projectedOverlayStyle}
      lines={informationPlaceLines}
      color={palette.textDim}
      fontSize={infoFontSize}
      gap={overlayStyle.infoGap}
      lineHeight={overlayStyle.cornerLineHeight}
      inFlow={mobile}
      style={mobile ? FLOW_TEXT_START : { bottom: edgeInset, left: edgeInset, textAlign: "left" }}
    />
  ) : null;
  const houseSystemLines = showRightCorners && showHouseSystemCorner && !dashboardCorners ? (
    <CornerLines
      semanticClassId="chartOverlay.houseSystem.bottomRight"
      corner="bottomRight"
      wheelStyle={projectedOverlayStyle}
      lines={houseSystemCornerLines}
      color={palette.textDim}
      fontSize={infoFontSize}
      gap={overlayStyle.infoGap}
      lineHeight={overlayStyle.cornerLineHeight}
      inFlow={mobile}
      style={mobile ? FLOW_TEXT_START : { right: edgeInset, bottom: edgeInset, textAlign: "right" }}
    />
  ) : null;

  // Only a biwheel's grid changes side; a composite's triangle stays bottom left.
  const otherDataOnLeft = chart.dashboard?.kind === "biwheel" && crossGridSide === "right";
  const dashboardOtherCorner = dashboardOtherLines.length && (otherDataOnLeft ? showLeftCorners : showRightCorners) ? (
    <CornerLines
      semanticClassId={informationCornerClass(cornerChart, "bottomLeft")}
      corner={otherDataOnLeft ? "bottomLeft" : "bottomRight"}
      wheelStyle={projectedOverlayStyle}
      lines={dashboardOtherLines}
      color={palette.textDim}
      fontSize={dashboardTextSize(viewportWidth, viewportHeight)}
      gap={overlayStyle.infoGap}
      lineHeight={overlayStyle.cornerLineHeight}
      style={otherDataOnLeft
        ? { bottom: edgeInset, left: edgeInset, textAlign: "left" }
        : { bottom: edgeInset, right: edgeInset, textAlign: "right" }}
    />
  ) : null;

  if (mobile) {
    // Phone: the wheel is the largest square the pane allows (its full width
    // in portrait) and never shrinks for the chart facts. They follow it in
    // flow as wrapping blocks, below it in portrait or beside it when the pane
    // is wide, and the pane scrolls when they do not fit (globals.css
    // .aries-mobile-chart). Event facts lead; the title bar already names the
    // chart, its date and place.
    return (
      <div ref={setHostElement} className="aries-mobile-chart font-morinus-text">
        <div className="aries-mobile-chart-wheel">{canvas}</div>
        <div className="aries-mobile-chart-facts">
          {showRightCorners && !isMultiwheel && hasOverlayRows ? (
            <>
              {overlayCorner({ ...NO_OVERLAY_SECTIONS, dayhour: overlaySections.dayhour }, FLOW_TEXT_START)}
              {overlayCorner({ ...NO_OVERLAY_SECTIONS, header: overlaySections.header }, FLOW_TEXT_START)}
              {overlayCorner({ ...NO_OVERLAY_SECTIONS, signal: overlaySections.signal }, FLOW_TEXT_START)}
            </>
          ) : null}
          {topLeftLines}
          {bottomLeftLines}
          {houseSystemLines}
        </div>
      </div>
    );
  }

  return (
    <div ref={setHostElement} className="font-morinus-text relative flex h-full w-full min-w-0 overflow-hidden">
      {canvas}
      {topLeftLines}
      {showRightCorners && !isMultiwheel && hasOverlayRows
        ? overlayCorner(overlaySections, { top: topEdgeInset, right: edgeInset })
        : null}
      {bottomLeftLines}
      {houseSystemLines}
      {dashboardOtherCorner}
    </div>
  );
}

const FLOW_TEXT_START: React.CSSProperties = { textAlign: "start" };
const NO_OVERLAY_SECTIONS: ReturnType<typeof splitOverlayRows> = {
  dayhour: [],
  header: [],
  signal: [],
};

/**
 * Right-side pane stack. Only mounted when the parent decides a right pane is
 * open. When BOTH inspector and notes are open they share the column as a
 * draggable vertical split; when only one is open it fills the column.
 */
function FeatureCatalogPaneContent({
  pane,
  onClose,
}: {
  pane: FeatureCatalogPaneState;
  onClose: () => void;
}) {
  return (
    <RightInspectorPaneFrame kind="feature-catalog">
      {pane.content === "help" ? (
        <HelpView key={pane.openSeq} onClose={onClose} />
      ) : pane.content === "whats-new" ? (
        <WhatsNewView key={pane.openSeq} version={pane.version ?? ""} notes={pane.notes ?? ""} onClose={onClose} />
      ) : pane.content === "license" || pane.content === "notices" ? (
        <LegalDocumentView key={pane.openSeq} document={pane.content} onClose={onClose} />
      ) : (
        <FeatureCatalogView key={pane.openSeq} onClose={onClose} />
      )}
    </RightInspectorPaneFrame>
  );
}

function RightPaneStack({
  chart,
  activeDoc,
  focusChart,
}: {
  chart: ChartRenderSnapshot | null;
  activeDoc: WorkspaceDocument | null;
  focusChart: () => void;
}) {
  const inspectorOpen = useFrameLayoutStore((s) => s.inspectorOpen);
  const notesOpen = useFrameLayoutStore((s) => s.notesPaneOpen);
  const styleEditorOpen = useFrameLayoutStore((s) => s.styleEditorOpen);
  const closeChartStyleLab = useWorkspaceStore((s) => s.closeChartStyleLab);
  const transitSearchPane = useWorkspaceStore((s) => s.transitSearchPane);
  const closeTransitSearchPane = useWorkspaceStore((s) => s.closeTransitSearchPane);
  const transitListPane = useWorkspaceStore((s) => s.transitListPane);
  const closeTransitListPane = useWorkspaceStore((s) => s.closeTransitListPane);
  const directionsPane = useWorkspaceStore((s) => s.directionsPane);
  const closeDirectionsPane = useWorkspaceStore((s) => s.closeDirectionsPane);
  const setDirectionsPaneView = useWorkspaceStore((s) => s.setDirectionsPaneView);
  const timeLordPane = useWorkspaceStore((s) => s.timeLordPane);
  const closeTimeLordPane = useWorkspaceStore((s) => s.closeTimeLordPane);
  const synodicCyclesPane = useWorkspaceStore((s) => s.synodicCyclesPane);
  const closeSynodicCyclesPane = useWorkspaceStore((s) => s.closeSynodicCyclesPane);
  const chartEventsPane = useWorkspaceStore((s) => s.chartEventsPane);
  const aspectListPane = useWorkspaceStore((s) => s.aspectListPane);
  const closeAspectListPane = useWorkspaceStore((s) => s.closeAspectListPane);
  const timedChartListRowLinkDocumentIds = useWorkspaceStore(
    (s) => s.timedChartListRowLinkDocumentIds,
  );
  const daemonDocuments = useDaemonWorkspaceStore((s) => s.documents);
  const eclipsesPane = useWorkspaceStore((s) => s.eclipsesPane);
  const closeEclipsesPane = useWorkspaceStore((s) => s.closeEclipsesPane);
  const pdPositionsPane = useWorkspaceStore((s) => s.pdPositionsPane);
  const closePdPositionsPane = useWorkspaceStore((s) => s.closePdPositionsPane);
  const calendarPane = useWorkspaceStore((s) => s.calendarPane);
  const closeCalendarPane = useWorkspaceStore((s) => s.closeCalendarPane);
  const featureCatalogPane = useWorkspaceStore((s) => s.featureCatalogPane);
  const closeFeatureCatalogPane = useWorkspaceStore((s) => s.closeFeatureCatalogPane);
  const ephemerisControlsPane = useWorkspaceStore((s) => s.ephemerisControlsPane);
  const closeEphemerisControlsPane = useWorkspaceStore((s) => s.closeEphemerisControlsPane);

  // --- Directions focus resolution (hooks stay above the early returns). ---
  // List row link = chart command only: a chart the user opened FROM a list row
  // must not feed its datetime back into that list's focus (the list would
  // scroll to the row that was just clicked). Once the user steps the chart,
  // source-live follow resumes from its meaningful/signified cursor; the list
  // rows stay retained and only the viewport anchor moves after step settle.
  const directionsCursorDocumentId = directionsPane
    ? directionsPane.cursorDocumentId ?? directionsPane.documentId
    : null;
  const directionsActiveDocFromListRow =
    directionsPane != null &&
    activeDoc?.id != null &&
    activeDoc.id !== directionsPane.documentId &&
    activeDoc.id !== directionsCursorDocumentId &&
    Boolean(timedChartListRowLinkDocumentIds[activeDoc.id]);
  const directionsActiveDocBelongs =
    directionsPane != null &&
    !directionsActiveDocFromListRow &&
    (activeDoc?.id === directionsPane.documentId ||
      activeDoc?.id === directionsCursorDocumentId ||
      activeDoc?.parentDocumentId === directionsPane.documentId);
  // Over its own radix the list's cursor is the radix branch's PD time once a
  // step (arrow keys, speculum, a PDs-in-Chart chart) has moved it.
  const directionsRadixPdMoment = useDaemonWorkspaceStore((s) =>
    directionsPane ? s.pdBranchMoments[directionsPane.documentId] ?? null : null,
  );
  const directionsLiveFocusDatetime = directionsActiveDocBelongs
    ? (activeDoc?.id === directionsPane?.documentId ? directionsRadixPdMoment : null) ??
      (chart?.document?.documentId === activeDoc?.id
        ? chart?.document?.symbolicTime?.signifiedDatetime ?? chart?.document?.displayDatetime
        : null) ??
      activeDoc?.symbolicTime?.signifiedDatetime ??
      activeDoc?.displayDatetime ??
      null
    : null;
  const transitListActiveDocFromListRow =
    transitListPane != null &&
    activeDoc?.id != null &&
    activeDoc.id !== transitListPane.documentId &&
    Boolean(timedChartListRowLinkDocumentIds[activeDoc.id]);
  const transitListActiveDocBelongs =
    transitListPane != null &&
    !transitListActiveDocFromListRow &&
    activeDoc?.parentDocumentId === transitListPane.documentId &&
    (
      activeDoc?.supplementaryFeatureKind === "transits" ||
      activeDoc?.supplementaryFeatureKind === "converse-transits"
    );
  const transitListLiveFocusDatetime = transitListActiveDocBelongs
    ? (chart?.document?.documentId === activeDoc?.id
        ? chart?.document?.symbolicTime?.signifiedDatetime ?? chart?.document?.displayDatetime
        : null) ??
      activeDoc?.symbolicTime?.signifiedDatetime ??
      activeDoc?.displayDatetime ??
      null
    : null;
  const synodicCyclesActiveDocFromListRow =
    synodicCyclesPane != null &&
    activeDoc?.id != null &&
    activeDoc.id !== synodicCyclesPane.documentId &&
    Boolean(timedChartListRowLinkDocumentIds[activeDoc.id]);
  const synodicCyclesActiveDocBelongs =
    synodicCyclesPane != null &&
    !synodicCyclesActiveDocFromListRow &&
    (activeDoc?.id === synodicCyclesPane.documentId ||
      activeDoc?.parentDocumentId === synodicCyclesPane.documentId);
  const synodicCyclesLiveFocusDatetime = synodicCyclesActiveDocBelongs
    ? (chart?.document?.documentId === activeDoc?.id
        ? chart?.document?.symbolicTime?.signifiedDatetime ?? chart?.document?.displayDatetime
        : null) ??
      activeDoc?.symbolicTime?.signifiedDatetime ??
      activeDoc?.displayDatetime ??
      null
    : null;
  const aspectListActiveDocFromListRow =
    aspectListPane != null &&
    activeDoc?.id != null &&
    Boolean(timedChartListRowLinkDocumentIds[activeDoc.id]);
  const aspectListLiveContextDocument =
    aspectListPane != null &&
    !aspectListActiveDocFromListRow &&
    isAspectListQueryHostDocument(activeDoc)
      ? activeDoc
      : null;
  const aspectListLiveFocusDatetime = aspectListLiveContextDocument
    ? (chart?.document?.documentId === aspectListLiveContextDocument.id
        ? chart?.document?.symbolicTime?.signifiedDatetime ?? chart?.document?.displayDatetime
        : null) ??
      aspectListLiveContextDocument.symbolicTime?.signifiedDatetime ??
      aspectListLiveContextDocument.displayDatetime ??
      null
    : null;
  // Presentation memory of the last live focus. A row-link open must not move
  // the list AT ALL — including snapping back to the pane's open-time focus
  // after live follow has drifted (stepping). Hold whatever the list was
  // following just before the click; reset when the pane itself is reopened.
  const [lastDirectionsLiveFocus, setLastDirectionsLiveFocus] = useState<string | null>(null);
  const [lastTransitListLiveFocus, setLastTransitListLiveFocus] = useState<string | null>(null);
  const [lastSynodicCyclesLiveFocus, setLastSynodicCyclesLiveFocus] = useState<string | null>(null);
  const lastAspectListLiveFocusRef = useRef<{
    paneIdentity: string | null;
    focusDatetime: string | null;
  }>({ paneIdentity: null, focusDatetime: null });
  const [retainedAspectListFocus, setRetainedAspectListFocus] = useState<{
    paneIdentity: string;
    focusDatetime: string | null;
  } | null>(null);
  const [lastAspectListContext, setLastAspectListContext] = useState<{
    paneIdentity: string;
    documentId: string;
  } | null>(null);
  const directionsPaneIdentity = directionsPane
    ? `${directionsPane.documentId}:${directionsPane.openSeq ?? 0}`
    : null;
  const transitListPaneIdentity = transitListPane
    ? `${transitListPane.documentId}:${transitListPane.openSeq ?? 0}`
    : null;
  const synodicCyclesPaneIdentity = synodicCyclesPane
    ? `${synodicCyclesPane.documentId}:${synodicCyclesPane.openSeq ?? 0}`
    : null;
  const aspectListPaneIdentity = aspectListPane
    ? `${aspectListPane.documentId}:${aspectListPane.openSeq ?? 0}`
    : null;
  useEffect(() => {
    queueMicrotask(() => setLastDirectionsLiveFocus(null));
  }, [directionsPaneIdentity]);
  useEffect(() => {
    queueMicrotask(() => setLastTransitListLiveFocus(null));
  }, [transitListPaneIdentity]);
  useEffect(() => {
    queueMicrotask(() => setLastSynodicCyclesLiveFocus(null));
  }, [synodicCyclesPaneIdentity]);
  useEffect(() => {
    if (!directionsLiveFocusDatetime) return;
    queueMicrotask(() =>
      setLastDirectionsLiveFocus((prev) =>
        prev === directionsLiveFocusDatetime ? prev : directionsLiveFocusDatetime,
      ),
    );
  }, [directionsLiveFocusDatetime]);
  useEffect(() => {
    if (!transitListLiveFocusDatetime) return;
    queueMicrotask(() =>
      setLastTransitListLiveFocus((prev) =>
        prev === transitListLiveFocusDatetime ? prev : transitListLiveFocusDatetime,
      ),
    );
  }, [transitListLiveFocusDatetime]);
  useEffect(() => {
    if (!synodicCyclesLiveFocusDatetime) return;
    queueMicrotask(() =>
      setLastSynodicCyclesLiveFocus((prev) =>
        prev === synodicCyclesLiveFocusDatetime ? prev : synodicCyclesLiveFocusDatetime,
      ),
    );
  }, [synodicCyclesLiveFocusDatetime]);
  useLayoutEffect(() => {
    const tracked = lastAspectListLiveFocusRef.current;
    if (tracked.paneIdentity !== aspectListPaneIdentity) {
      lastAspectListLiveFocusRef.current = {
        paneIdentity: aspectListPaneIdentity,
        focusDatetime: aspectListLiveFocusDatetime,
      };
      return;
    }
    if (aspectListLiveFocusDatetime) {
      tracked.focusDatetime = aspectListLiveFocusDatetime;
    }
  }, [aspectListLiveFocusDatetime, aspectListPaneIdentity]);
  useEffect(() => {
    let cancelled = false;
    const retainCurrentFocus = aspectListPaneIdentity && !aspectListLiveContextDocument;
    const tracked = lastAspectListLiveFocusRef.current;
    const focusDatetime =
      tracked.paneIdentity === aspectListPaneIdentity
        ? tracked.focusDatetime
        : aspectListPane?.focusDatetime ?? null;
    queueMicrotask(() => {
      if (cancelled) return;
      setRetainedAspectListFocus((current) => {
        if (!retainCurrentFocus) return current === null ? current : null;
        if (
          current?.paneIdentity === aspectListPaneIdentity &&
          current.focusDatetime === focusDatetime
        ) {
          return current;
        }
        return { paneIdentity: aspectListPaneIdentity, focusDatetime };
      });
    });
    return () => {
      cancelled = true;
    };
  }, [aspectListLiveContextDocument, aspectListPane?.focusDatetime, aspectListPaneIdentity]);
  useEffect(() => {
    if (!aspectListPaneIdentity || !aspectListLiveContextDocument) return;
    queueMicrotask(() =>
      setLastAspectListContext((previous) =>
        previous?.paneIdentity === aspectListPaneIdentity &&
        previous.documentId === aspectListLiveContextDocument.id
          ? previous
          : {
              paneIdentity: aspectListPaneIdentity,
              documentId: aspectListLiveContextDocument.id,
            },
      ),
    );
  }, [aspectListLiveContextDocument, aspectListPaneIdentity]);

  if (featureCatalogPane) {
    return <FeatureCatalogPaneContent pane={featureCatalogPane} onClose={closeFeatureCatalogPane} />;
  }

  if (ephemerisControlsPane && activeDoc?.kind === "ephemeris" && activeDoc.id === ephemerisControlsPane.documentId) {
    return (
      <RightInspectorPaneFrame kind="ephemeris-controls">
        <EphemerisViewControls documentId={ephemerisControlsPane.documentId} onClose={closeEphemerisControlsPane} />
      </RightInspectorPaneFrame>
    );
  }

  if (calendarPane) {
    return (
      <RightInspectorPaneFrame kind="calendar">
        <CalendarPrototypeView onClose={closeCalendarPane} />
      </RightInspectorPaneFrame>
    );
  }

  if (transitSearchPane) {
    const searchDocument = daemonDocuments.find(
      (doc) => doc.documentId === transitSearchPane.documentId,
    );
    const transitSearchPaneKey = JSON.stringify({
      documentId: transitSearchPane.documentId,
      significatorId: transitSearchPane.significatorId ?? null,
      chartRole: transitSearchPane.chartRole ?? null,
      customPoints: transitSearchPane.customPoints ?? [],
    });
    return (
      <RightInspectorPaneFrame kind="transit-search">
        <TransitSearchView
          key={transitSearchPaneKey}
          mode="context"
          documentId={transitSearchPane.documentId}
          sourceName={searchDocument?.sourceName ?? searchDocument?.subtitle ?? ""}
          significatorId={transitSearchPane.significatorId}
          chartRole={transitSearchPane.chartRole}
          customPoints={transitSearchPane.customPoints}
          label={transitSearchPane.label}
          glyph={transitSearchPane.glyph}
          followPolicy={transitSearchPane.followPolicy}
          onClose={closeTransitSearchPane}
        />
      </RightInspectorPaneFrame>
    );
  }

  if (transitListPane) {
    const transitListFocusDatetime = resolveListFocusDatetime(
      transitListPane.followPolicy,
      transitListLiveFocusDatetime,
      lastTransitListLiveFocus ?? transitListPane.focusDatetime,
    );
    return (
      <RightInspectorPaneFrame kind="directions">
        <TransitListView
          key={`${transitListPane.documentId}:${transitListPane.openSeq ?? 0}`}
          documentId={transitListPane.documentId}
          sourceName={transitListPane.sourceName}
          focusDatetime={transitListFocusDatetime ?? undefined}
          onClose={closeTransitListPane}
        />
      </RightInspectorPaneFrame>
    );
  }

  if (synodicCyclesPane) {
    const synodicCyclesFocusDatetime = resolveListFocusDatetime(
      synodicCyclesPane.followPolicy,
      synodicCyclesLiveFocusDatetime,
      lastSynodicCyclesLiveFocus ?? synodicCyclesPane.focusDatetime,
    );
    return (
      <RightInspectorPaneFrame kind="directions">
        <SynodicCycleListView
          key={`${synodicCyclesPane.documentId}:${synodicCyclesPane.openSeq ?? 0}`}
          documentId={synodicCyclesPane.documentId}
          sourceName={synodicCyclesPane.sourceName}
          focusDatetime={synodicCyclesFocusDatetime ?? undefined}
          onClose={closeSynodicCyclesPane}
        />
      </RightInspectorPaneFrame>
    );
  }

  if (chartEventsPane) {
    return (
      <RightInspectorPaneFrame kind="chart-events">
        <ChartEventsPanel key={chartEventsPane.documentId} documentId={chartEventsPane.documentId} />
      </RightInspectorPaneFrame>
    );
  }

  if (aspectListPane) {
    const retainedContextDocumentId =
      lastAspectListContext?.paneIdentity === aspectListPaneIdentity
        ? lastAspectListContext.documentId
        : null;
    const contextDocumentId =
      aspectListLiveContextDocument?.id ??
      retainedContextDocumentId ??
      aspectListPane.documentId;
    const contextDocument =
      aspectListLiveContextDocument?.id === contextDocumentId
        ? aspectListLiveContextDocument
        : daemonDocuments.find((document) => document.documentId === contextDocumentId);
    const retainedAspectListLiveFocus =
      retainedAspectListFocus?.paneIdentity === aspectListPaneIdentity
        ? retainedAspectListFocus.focusDatetime
        : null;
    const aspectListFocusDatetime = resolveListFocusDatetime(
      aspectListPane.followPolicy,
      aspectListLiveFocusDatetime,
      retainedAspectListLiveFocus ?? aspectListPane.focusDatetime,
    );
    const viewContext = aspectListViewContext(chart, contextDocumentId);
    const queryDocumentId = viewContext?.queryDocumentId ?? contextDocumentId;
    const queryDocument = daemonDocuments.find((document) => document.documentId === queryDocumentId);
    const comparisonDocument = daemonDocuments.find(
      (document) => document.documentId === viewContext?.comparisonDocumentId,
    );
    return (
      <RightInspectorPaneFrame kind="aspect-list">
        <AspectListPanel
          key={`${aspectListPane.documentId}:${aspectListPane.openSeq ?? 0}`}
          documentId={queryDocumentId}
          parentDocumentId={queryDocument ? queryDocument.parentDocumentId ?? null : contextDocument?.parentDocumentId ?? null}
          preferencesDocumentId={aspectListPane.documentId}
          sourceName={contextDocument?.sourceName ?? aspectListPane.sourceName}
          focusDatetime={aspectListFocusDatetime ?? undefined}
          contextRevision={viewContext?.revision}
          comparisonVisible={viewContext?.comparisonVisible}
          comparisonDocumentId={viewContext?.comparisonDocumentId}
          comparisonFocusDatetime={comparisonDocument?.displayDatetime}
          splitSelection={viewContext?.selection}
          relatedDocumentIds={viewContext?.relatedDocumentIds}
          sourceCursorIdentity={viewContext?.cursorIdentity}
          onClose={closeAspectListPane}
        />
      </RightInspectorPaneFrame>
    );
  }

  if (directionsPane) {
    const cursorDocumentId = directionsPane.cursorDocumentId ?? directionsPane.documentId;
    const directionsFocusDatetime = resolveListFocusDatetime(
      directionsPane.followPolicy,
      directionsLiveFocusDatetime,
      lastDirectionsLiveFocus ?? directionsPane.focusDatetime,
    );
    return (
      <RightInspectorPaneFrame kind="directions">
        <DirectionsView
          sourceName={directionsPane.sourceName}
          source={directionsPane.source}
          documentId={directionsPane.documentId}
          cursorDocumentId={cursorDocumentId}
          focusDatetime={directionsFocusDatetime ?? undefined}
          followStepBursts={
            directionsActiveDocBelongs && activeDoc?.launcherKind === "pd_in_chart"
          }
          openSeq={directionsPane.openSeq}
          initialTab={directionsPane.initialTab}
          initialPrimaryMode={directionsPane.initialPrimaryMode}
          initialPrimaryDirection={directionsPane.initialPrimaryDirection}
          secondaryMethod={directionsPane.secondaryMethod}
          customSignificator={directionsPane.customSignificator ?? null}
          followPolicy={directionsPane.followPolicy}
          significatorsDocumentId={
            directionsActiveDocBelongs && activeDoc ? activeDoc.id : cursorDocumentId
          }
          chart={chart}
          retainedView={directionsPane.view}
          onViewChange={setDirectionsPaneView}
          onClose={closeDirectionsPane}
        />
      </RightInspectorPaneFrame>
    );
  }

  if (timeLordPane) {
    return (
      <RightInspectorPaneFrame kind="directions">
        <TimeLordPaneView
          documentId={timeLordPane.documentId}
          sourceName={timeLordPane.sourceName}
          tableId={timeLordPane.tableId}
          followPolicy={timeLordPane.followPolicy}
          onClose={closeTimeLordPane}
        />
      </RightInspectorPaneFrame>
    );
  }

  if (eclipsesPane) {
    return (
      <RightInspectorPaneFrame kind="eclipses">
        <EclipsesView
          documentId={eclipsesPane.documentId}
          sourceName={eclipsesPane.sourceName}
          sarosRequest={eclipsesPane.sarosRequest}
          onClose={closeEclipsesPane}
        />
      </RightInspectorPaneFrame>
    );
  }

  if (pdPositionsPane) {
    return (
      <RightInspectorPaneFrame kind="pd-positions">
        <PdPositionsView documentId={pdPositionsPane.documentId} sourceName={pdPositionsPane.sourceName}
          chart={chart} onClose={closePdPositionsPane} />
      </RightInspectorPaneFrame>
    );
  }

  if (styleEditorOpen) {
    return (
      <RightInspectorPaneFrame kind="chart-style">
        <ChartStylePanel onClose={closeChartStyleLab} />
      </RightInspectorPaneFrame>
    );
  }

  if (!inspectorOpen && !notesOpen) return null;

  // The daemon resolves saved-event note ownership, including event children.
  const eventNote = daemonDocuments.find((doc) => doc.documentId === activeDoc?.id)?.eventNoteContext;
  const notesSourceName = eventNote?.sourceName ?? chart?.primaryChart.meta.name ?? null;
  const showNotes = notesOpen && notesSourceName !== null;
  const notesDocumentId = eventNote?.documentId ?? activeDoc?.parentDocumentId ?? activeDoc?.id;
  const notesScratch = !eventNote && Boolean(activeDoc && activeDoc.parentDocumentId === null && !activeDoc.fpath);

  if (inspectorOpen && showNotes) {
    return (
      <InspectorNotesSplit inspector={<InspectorPanel chart={chart} />}>
        <NotesPanel
          sourceName={notesSourceName}
          chart={chart}
          documentId={notesDocumentId}
          scratch={notesScratch}
          eventId={eventNote?.eventId}
          recordId={eventNote?.recordId}
          focusChart={focusChart}
          ownClose
        />
      </InspectorNotesSplit>
    );
  }

  return (
    <div className="h-full w-full min-w-0">
      {inspectorOpen ? <InspectorPanel chart={chart} /> : null}
      {showNotes ? (
        <NotesPanel
          sourceName={notesSourceName}
          chart={chart}
          documentId={notesDocumentId}
          scratch={notesScratch}
          eventId={eventNote?.eventId}
          recordId={eventNote?.recordId}
          focusChart={focusChart}
        />
      ) : null}
    </div>
  );
}

const NOTES_SPLIT_DEFAULT_SIZE = 45;

/**
 * The Inspector over Notes. Dragging the sash to the bottom closes Notes, as
 * its X does. The stored split never keeps the collapsed size: the next open
 * starts from the default share.
 */
function InspectorNotesSplit({ inspector, children }: { inspector: React.ReactNode; children: React.ReactNode }) {
  const notesPanel = React.useRef<ImperativePanelHandle>(null);
  React.useEffect(() => {
    if (notesPanel.current?.isCollapsed()) notesPanel.current.resize(NOTES_SPLIT_DEFAULT_SIZE);
  }, []);
  const closeFromSash = React.useCallback(() => {
    notesPanel.current?.resize(NOTES_SPLIT_DEFAULT_SIZE);
    requestCloseSidebarNotes();
  }, []);
  return (
    <ResizablePanelGroup autoSaveId="aries.inspector-vs-notes" direction="vertical" className="h-full">
      <ResizablePanel defaultSize={100 - NOTES_SPLIT_DEFAULT_SIZE} minSize={20} className="min-h-0">
        {inspector}
      </ResizablePanel>
      <ResizableHandle />
      <ResizablePanel ref={notesPanel} defaultSize={NOTES_SPLIT_DEFAULT_SIZE} minSize={20} collapsible collapsedSize={0}
        onCollapse={closeFromSash} className="min-h-0">
        {children}
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}

function RightInspectorPaneFrame({
  kind,
  children,
}: {
  kind: RightPaneModuleKind;
  children: React.ReactNode;
}) {
  const policy = rightPaneWidthPolicy(kind);
  return (
    <div
      data-aries-surface="panel"
      data-right-inspector-pane={kind}
      data-right-pane-role={policy.role}
      className="h-full w-full min-w-0 overflow-hidden [&>*]:bg-transparent"
      style={
        {
          "--right-pane-min-content-width": `${policy.minContentWidth}px`,
          "--right-pane-preferred-width": `${policy.preferredWidth}px`,
        } as React.CSSProperties
      }
    >
      {children}
    </div>
  );
}

function useElementSize(element: HTMLElement | null) {
  const [size, setSize] = useState({ width: 0, height: 0 });

  useLayoutEffect(() => {
    if (!element) {
      return;
    }

    const update = () => {
      const rect = element.getBoundingClientRect();
      setSize({ width: rect.width, height: rect.height });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);

  return size;
}

function resolvePalette(chartPalette: ChartRenderSnapshot["primaryChart"]["palette"] | null): ChartPalette {
  const chart = { palette: chartPalette };
  return {
    background: chart.palette?.background ?? "rgb(35 36 40)",
    frame: chart.palette?.frame ?? "rgb(220 220 221)",
    signs: chart.palette?.signs ?? "rgb(215 215 217)",
    angles: chart.palette?.angles ?? "rgb(205 205 209)",
    houses: chart.palette?.houses ?? "rgb(138 139 141)",
    houseNums: chart.palette?.houseNums ?? "rgb(59 59 60)",
    positions: chart.palette?.positions ?? "rgb(255 255 255)",
    peregrin: chart.palette?.peregrin ?? "rgb(205 205 209)",
    domicil: chart.palette?.domicil ?? "rgb(2 191 2)",
    exil: chart.palette?.exil ?? "rgb(255 0 0)",
    exal: chart.palette?.exal ?? "rgb(255 215 0)",
    casus: chart.palette?.casus ?? "rgb(205 92 92)",
    textDim: chart.palette?.textDim ?? "rgb(153 154 156)",
    textBright: chart.palette?.textBright ?? "rgb(220 220 221)",
    fortune: chart.palette?.fortune ?? "rgb(205 205 209)",
    planets: chart.palette?.planets ?? [],
    aspects: chart.palette?.aspects ?? [],
  };
}

function splitOverlayRows(rows: OverlayInfoRow[]) {
  // The daemon ALWAYS tags `group` on overlay rows (export_chart_json
  // .export_overlay), so the skin consumes row.group directly — no inference.
  return {
    dayhour: rows.filter((row) => row.group === "dayhour"),
    header: rows.filter((row) => row.group === "header"),
    signal: rows.filter((row) => row.group === "signal"),
  };
}

function OverlayCorner({
  wheelStyle,
  sections,
  palette,
  labelSize,
  iconSize,
  lineHeight,
  gapAfterDayHour,
  gapBetweenGroups,
  columnGap,
  glyphLineHeight,
  maxWidth,
  inFlow = false,
  style,
}: {
  wheelStyle: WheelRenderStyle;
  sections: ReturnType<typeof splitOverlayRows>;
  palette: ChartPalette;
  labelSize: number;
  iconSize: number;
  lineHeight: number;
  gapAfterDayHour: number;
  gapBetweenGroups: number;
  columnGap: number;
  glyphLineHeight: number;
  maxWidth?: string;
  /** Phone: a block in the chart facts flow instead of the top-right corner. */
  inFlow?: boolean;
  style: React.CSSProperties;
}) {
  const hasRows = sections.dayhour.length || sections.header.length || sections.signal.length;
  if (!hasRows || labelSize <= 0 || iconSize <= 0) {
    return null;
  }

  const rows: Array<OverlayInfoRow | { spacer: true; height: number; key: string }> = [];
  rows.push(...sections.dayhour);
  if (sections.dayhour.length && sections.header.length) {
    rows.push({ spacer: true, height: gapAfterDayHour, key: "gap-dayhour-header" });
  }
  rows.push(...sections.header);
  if ((sections.dayhour.length || sections.header.length) && sections.signal.length) {
    rows.push({ spacer: true, height: gapBetweenGroups, key: "gap-header-signal" });
  }
  rows.push(...sections.signal);

  return (
    <div
      data-aries-chart-corner={inFlow ? undefined : "topRight"}
      className={cn("pointer-events-none select-none font-ui", !inFlow && "absolute z-[41]")}
      style={{ ...style, maxWidth }}
    >
      <div
        className={cn("grid items-center", inFlow ? "justify-start" : "justify-end")}
        style={{
          gridTemplateColumns: "max-content max-content max-content",
          columnGap,
        }}
      >
        {rows.map((row, index) => {
          if ("spacer" in row) {
            return (
              <div
                key={row.key}
                style={{ gridColumn: "1 / -1", height: row.height }}
              />
            );
          }
          return (
            <OverlayRow
              key={`${overlayRowIdentity(row)}-${index}`}
              wheelStyle={wheelStyle}
              row={row}
              palette={palette}
              labelSize={labelSize}
              iconSize={iconSize}
              lineHeight={lineHeight}
              glyphLineHeight={glyphLineHeight}
            />
          );
        })}
      </div>
    </div>
  );
}

function overlayRowIdentity(row: OverlayInfoRow): string {
  const glyphs = row.glyphs
    .map((glyph) => `${glyph.kind ?? ""}:${glyph.seId ?? ""}:${glyph.char}`)
    .join("|");
  return `${row.group ?? "row"}:${row.label}:${glyphs}`;
}

function overlayEventClass(
  group: OverlayInfoRow["group"],
  component: "label" | "glyph" | "trailing",
): WheelChartOverlayClass {
  if (group === "dayhour") {
    return `chartOverlay.events.dayHour.${component}`;
  }
  if (group === "header") {
    return `chartOverlay.events.header.${component}`;
  }
  return `chartOverlay.events.signal.${component}`;
}

function OverlayRow({
  wheelStyle,
  row,
  palette,
  labelSize,
  iconSize,
  lineHeight,
  glyphLineHeight,
}: {
  wheelStyle: WheelRenderStyle;
  row: OverlayInfoRow;
  palette: ChartPalette;
  labelSize: number;
  iconSize: number;
  lineHeight: number;
  glyphLineHeight: number;
}) {
  const firstGlyph = row.glyphs[0] ?? null;
  const secondGlyph = row.group === "header" ? (row.glyphs[1] ?? null) : null;
  const trailingText = row.group === "header" ? "" : (row.trailing ?? "");
  const labelClass = overlayEventClass(row.group, "label");
  const glyphClass = overlayEventClass(row.group, "glyph");
  const trailingClass = overlayEventClass(row.group, "trailing");
  const rowBoxStyle: React.CSSProperties = {
    height: lineHeight,
    lineHeight: `${lineHeight}px`,
    display: "flex",
    alignItems: "center",
  };
  return (
    <>
      <div
        className="justify-self-start whitespace-nowrap"
        data-aries-style-class={labelClass}
        style={{
          ...rowBoxStyle,
          ...overlayTypographyCss(wheelStyle, labelClass, {
            font: wheelStyle.typography.families.ui,
            size: labelSize,
            color: palette.textDim,
          }),
        }}
      >
        {row.label}
      </div>
      <div
        className="justify-self-start whitespace-nowrap font-symbols leading-none"
        style={rowBoxStyle}
      >
        {firstGlyph ? (
          <span
            data-aries-style-class={glyphClass}
            style={{
              ...overlayTypographyCss(wheelStyle, glyphClass, {
                font: wheelStyle.typography.families.symbols,
                size: iconSize,
                color: overlayGlyphColor(firstGlyph, palette),
              }),
              lineHeight: glyphLineHeight,
            }}
          >
            {firstGlyph.char}
          </span>
        ) : null}
      </div>
      <div
        className="justify-self-start whitespace-nowrap"
        data-aries-style-class={
          secondGlyph || trailingText ? trailingClass : undefined
        }
        style={{
          ...rowBoxStyle,
          ...overlayTypographyCss(wheelStyle, trailingClass, {
            font: secondGlyph
              ? wheelStyle.typography.families.symbols
              : wheelStyle.typography.families.ui,
            size: secondGlyph ? iconSize : labelSize,
            color: secondGlyph
              ? overlayGlyphColor(secondGlyph, palette)
              : palette.textDim,
          }),
        }}
      >
        {secondGlyph ? (
          <span
            className="font-symbols leading-none"
            data-aries-style-class={trailingClass}
            style={{
              lineHeight: glyphLineHeight,
            }}
          >
            {secondGlyph.char}
          </span>
        ) : (
          trailingText
        )}
      </div>
    </>
  );
}

function overlayGlyphColor(
  glyph: OverlayInfoRow["glyphs"][number],
  palette: ChartPalette,
) {
  // The daemon's live role first, so a theme or palette change repaints the
  // Day, Hour and lord glyphs as it repaints the wheel and the tables.
  return semanticChartColor(glyph.colorRole, glyph.color) ?? (
    glyph.kind === "planet" && glyph.seId != null
      ? (palette.planets[glyph.seId] ?? palette.textDim)
      : palette.textDim
  );
}

export function StatusBar({
  chart,
}: {
  chart: ChartRenderSnapshot | null;
}) {
  const t = useT();
  const sidebarOpen = useFrameLayoutStore((s) => s.sidebarOpen);
  const baseFields = chart
    ? (chart.comparisonChart?.meta.statusFields ?? chart.primaryChart.meta.statusFields ?? [t("toolbar.loadingChart")])
    : [];
  // Signified-real-time + age readout for an open progression/PD child. The daemon
  // derives these from the live symbolic chart/session (workspace_service
  // _symbolic_time_readout, matching morin.py:5562 "Real:"/chart_context_view
  // age status) so the skin only appends the prebuilt strings — no symbolic math
  // in TS. Mirrors the desktop status line which shows Real-date + Age for an
  // active progression session (chart_context_view.py:266-279).
  const symbolicTime = chart?.document?.symbolicTime ?? null;
  const fields = symbolicTime
    ? [...baseFields, symbolicTime.realText, symbolicTime.ageText]
    : baseFields;
  const buildField = fields[0] ?? "";
  const contentFields = fields.length > 1 ? fields.slice(1) : fields;
  const [nameField = "", typeField = "", datetimeField = "", longitudeField = "", latitudeField = "", ...extraFields] =
    contentFields;
  const coordinateField = [longitudeField, latitudeField].filter(Boolean).join(", ");
  const detailField = [coordinateField, ...extraFields].filter(Boolean).join("  ");
  // Status-bar sizing lives in INLINE STYLES, deliberately — not Tailwind
  // utilities and not a CSS grid. The previous grid used `var(--sidebar-width)
  // minmax(0,1fr)` columns plus inner `minmax(0,3fr) minmax(0,2fr)` fractional
  // tracks. That collapsed intermittently on cold start, verified live in
  // Tauri's WKWebView: (1) fr grid tracks are sized against the container width
  // at the first-paint frame and are not reliably recomputed when the window
  // reaches full size — the fields stayed pinned at ~12px until a style
  // mutation (e.g. moving the sidebar, which rewrites `--sidebar-width`) forced
  // a recalc; (2) the widths were arbitrary Tailwind values (`w-[160px]`,
  // `3fr/2fr` tracks) and the CSS pipeline can fail to emit newly-added
  // arbitrary utilities, leaving the tracks with no width at all. Inline flex
  // sidesteps both: flex main-size reflows on every resize, and inline style
  // always applies with zero dependency on class generation. The
  // `var(--sidebar-width, …)` fallback keeps the leader cell from collapsing if
  // the custom property is momentarily unresolved at first paint.
  const leftCellWidth = sidebarOpen
    ? `var(--sidebar-width, ${SIDEBAR_STARTUP_WIDTH}px)`
    : "0px";
  return (
    <footer
      data-aries-surface="statusbar"
      className="relative z-20 flex h-[var(--morinus-status-height)] w-full shrink-0 select-none overflow-hidden bg-[color:var(--aries-statusbar-background)] text-[length:var(--aries-font-size-statusbar)] font-normal leading-none text-[color:var(--aries-statusbar-text)]"
    >
      <div
        className="flex h-full shrink-0 items-center gap-[var(--aries-statusbar-gap)] overflow-hidden bg-transparent px-[var(--morinus-nav-side-margin)]"
        style={{ width: leftCellWidth }}
      >
        {sidebarOpen && buildField ? <StatusText>{buildField}</StatusText> : null}
      </div>
      <div
        className="flex h-full items-center overflow-hidden bg-transparent"
        style={{ flex: "1 1 0%", minWidth: 0 }}
      >
        <StatusField style={{ flex: "0 0 var(--aries-statusbar-name-width)" }}>{nameField}</StatusField>
        <StatusField style={{ flex: "0 0 var(--aries-statusbar-kind-width)" }}>{typeField}</StatusField>
        <StatusField style={{ flex: "var(--aries-statusbar-datetime-grow) 1 0%" }}>{datetimeField}</StatusField>
        <StatusField style={{ flex: "var(--aries-statusbar-detail-grow) 1 0%" }}>{detailField}</StatusField>
      </div>
    </footer>
  );
}

function StatusField({
  children,
  style,
}: {
  children: React.ReactNode;
  style?: React.CSSProperties;
}) {
  // Sizing (flex-basis / grow) arrives via inline `style` so it never depends on
  // Tailwind emitting an arbitrary width/flex class. `minWidth: 0` lets the
  // growable fields shrink below content width so their text truncates.
  return (
    <span
      className="flex h-full items-center overflow-hidden px-[var(--aries-statusbar-field-padding-x)] leading-none"
      style={{ minWidth: 0, ...style }}
    >
      <StatusText>{children}</StatusText>
    </span>
  );
}

function StatusText({ children }: { children: React.ReactNode }) {
  return (
    <span className="block h-[var(--aries-statusbar-line-box)] w-full min-w-0 truncate leading-[var(--aries-statusbar-line-box)]">
      {children}
    </span>
  );
}
