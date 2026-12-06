// SPDX-FileCopyrightText: Morinus contributors
// SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
// SPDX-License-Identifier: GPL-3.0-or-later
// Modified for Aries in 2026 by Max Lange.

"use client";

import { useUraniaTourStore } from "@/stores/urania-tour-store";
import { uraniaHoldsNavigationBar } from "@/lib/urania-tour";

import { coerceDateConvention, type DateConvention } from "@/lib/date-display";
import { sourceLiveFollowPolicy } from "@/lib/list-follow-policy";
import { activateWheelStyle } from "@/lib/daemon/wheel-preset-sync";
import { applyWheelTheme } from "@/lib/daemon/wheel-theme-transition";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
} from "react";
import dynamic from "next/dynamic";

import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Archive,
  ArchiveRestore,
  ClipboardPaste,
  Database,
  FileJson,
  FileText,
  FolderOpen,
  type LucideIcon,
} from "lucide-react";

import {
  navigationStepUnitForKey,
  WorkspaceContent,
  type ChartMomentControls,
  type ModeHintRailProps,
} from "@/components/workshell/workspace-content";
import { CHART_UPPER_NAVIGATION_BAR_ENABLED } from "@/components/workshell/chart-navigation-bar-flag";
import type { NavbarOptions, NavbarOptionsPatch } from "@/components/workshell/navbar-menu";
import { WorkspaceFrame } from "@/components/workshell/workspace-frame";
import { SettingsWindowBridge } from "@/components/workshell/settings-window-bridge";
import { prewarmToolWindows } from "@/lib/shell/tool-window-lifecycle";
import { openNativeSettings, hideNativeSettings } from "@/lib/shell/settings-window";
import { chartEventsPaneState, toggleChartEventsPane } from "@/components/workshell/chart-events-pane-toggle";
import { bottomPaneShows, findChartLaunchParent, hostsRightPanes, natalChartDocument, primaryDirectionsMayOpenChart } from "@/components/workshell/chart-launch-parent";
import { FALLBACK_WORKSPACE_MANIFEST } from "@/lib/daemon/fallback-workspace-manifest";
import type { EditTarget } from "@/components/workshell/chart-editor-dialog";
import { flushEditorNotes } from "@/lib/shell/chart-editor-window";
import {
  createLatestWinsWriteQueue,
  flushHoraryLensMirror,
  useHoraryLensPersistence,
  type LatestWinsWriteQueue,
} from "@/components/workshell/inspector-panel";
import { isSettingsTabId, type SettingsTabId } from "@/components/workshell/settings-dialog";
import { settingsTabForCommand } from "@/lib/settings-navigation";
import { useSurveilStore } from "@/stores/surveil-store";
import { useHelpAboutStore } from "@/stores/help-about-store";
import { useLicenseDialogStore } from "@/stores/license-dialog-store";
import { useThemeStore } from "@/stores/theme-store";
import { retainedHouseVisibility } from "@/lib/chart/document-snapshot-cache";
import { withHouseVisibility } from "@/lib/chart/house-visibility";
import { toggleRetainedHouseVisibility } from "@/lib/chart/house-visibility-command";
import { withDashboardView } from "@/lib/chart/dashboard-canvas";
import { useChartStyleEditorStore } from "@/stores/chart-style-editor-store";
import {
  AmbientSpotlight,
  useAmbientSpotlightTriggers,
} from "@/components/workshell/ambient-spotlight";
import { ThemeProvider } from "@/components/workshell/theme-provider";
import { LicenseStartupController } from "@/components/workshell/license-startup-controller";
import { VanillaModeController } from "@/components/workshell/vanilla-mode-controller";
import {
  ShellMenuListener,
  syncShellMenuEnablement,
  syncShellMenuChecked,
  syncShellMenuLabels,
  type AriesMenuCommand,
  type ShellMenuCheckedState,
  type ShellMenuLabelState,
  type ShellMenuEnabledState,
} from "@/components/workshell/shell-menu-listener";
import {
  FORTUNE_REVERSED_BY_NIGHT,
  FORTUNE_SAME_DAY_NIGHT,
  corpusDisciplinesCached,
  cycleSecondaryView,
  clearStartupChart,
  toggleHouses,
  toggleMinorAspects,
  patchOptions,
  workspaceToggleComparison,
  workspaceSynastryComposite,
  fetchOptions,
  fetchSidebarListPreferences,
  fetchWorkspaceManifest,
  fetchStartupRestoreState,
  fetchDocumentSnapshot,
  fetchEditorSession,
  type EditorSession,
  fetchRecentCharts,
  isUnknownDocumentSnapshotError,
  fetchRevolutionLocationPredicate,
  fetchTimedChartShowRadixDefault,
  fetchProgressionLaunchPredicate,
  fetchPrimaryDirectionsLaunchPredicate,
  workspaceLaunchPdInChart,
  fetchGenericTablePayload,
  ioSaveChart,
  quitPreflight,
  openRecentChart,
  decodeBase64Bytes,
  exportRenderedChart,
  exportRenderedChartBytes,
  executeWorkspaceContextMenuAction,
  importCharts,
  exportChartLibrary,
  listCollections,
  setCurrentAsStartupChart,
  setRestoreOpenCharts,
  workspaceActivate,
  workspaceClose,
  workspaceClosePreflight,
  workspaceMove,
  workspaceNavigateKey,
  workspaceAstrocartLayerNow,
  workspaceOpen,
  workspaceOpenTable,
  workspaceOpenSynastry,
  workspaceOpenSynastryPair,
  spotlightExecute,
  relocateActiveChart,
  waitForAstrolabeViewStateWrites,
  resolvePlace,
  fetchCorpusPacks,
  setCorpusPackActive,
  setCorpusSemanticProfile,
  type NativeMenuNode,
  type OptionsPayload,
  type OptionsPatch,
  type ExportKind,
  type ImportKind,
  type ImportSummary,
  type ChartCollection,
  type PlaceCandidate,
  type PlanetaryReturnBody,
  type RecentChartItem,
  type SpotlightActionId,
  type SpotlightChartMatch,
  type SpotlightPreview,
  type CorpusSemanticProfilesPayload,
  type SupplementaryBindingPayload,
  type QuitPreflightPrompt,
} from "@/lib/daemon/client";
import type { ChartRenderSnapshot } from "@/lib/chart/types";
import { getCachedGenericTablePayload } from "@/lib/table/payload-cache";
import { loadBottomPaneRows } from "@/lib/table/bottom-pane-rows";
import {
  fetchCachedDocumentSnapshot,
  getDocumentSnapshot,
  rememberDocumentSnapshot,
} from "@/lib/chart/document-snapshot-cache";
import {
  perfNow,
  recordChartPerf,
  recordChartStepInput,
  recordChartStepInputsWithoutBoundary,
  recordStartupPerfOnce,
  setChartStepBurstActive,
} from "@/lib/chart/perf";
import { ASTROLABE_NEXT_PROJECTION_EVENT, VIEW_DASHBOARD_COMMAND, VIEW_TAB_COMMAND, viewKeyState } from "@/lib/view-menu-keys";
import {
  flushGraphicEphemerisCamera,
  navigateGraphicEphemeris,
  releaseGraphicEphemerisNavigation,
  toggleGraphicEphemerisRadix,
  type GraphicEphemerisNavigationKey,
  type GraphicEphemerisStepKey,
} from "@/lib/chart/graphic-ephemeris-navigation.mjs";
import {
  astrolabeFollowsChartTime,
  beginAstrolabeChartStep,
  navigateAstrolabe,
  subscribeAstrolabeChartTime,
  type AstrolabeChartStep,
  type AstrolabeNavigationKey,
} from "@/lib/chart/astrolabe-navigation.mjs";
import { navigatePdList, usePdListOwnsNavigation } from "@/lib/chart/pd-list-navigation";
import { dispatchAstrolabeDisplayCommand } from "@/lib/chart/astrolabe-display-commands.mjs";
import {
  canReusePaintedDocumentCanvas,
  wasDocumentSnapshotPainted,
} from "@/lib/chart/painted-snapshot-registry";
import { aspectViewState } from "@/lib/chart/aspect-view-state";
import {
  flushSidebarListPreferenceWrites,
  localizedWorkspaceDocumentTitle,
  useWorkspaceStore,
  type SupplementaryKind,
  type WorkspaceDocument,
} from "@/stores/workspace-store";
import { minimizeTouchPane } from "@/stores/touch-pane-store";
import { mobileLayoutMatches } from "@/hooks/use-mobile-layout";
import {
  findDaemonRadixAncestor,
  useChartLaunchers,
  useDaemonWorkspaceActions,
  useDaemonWorkspaceConnection,
  useDaemonWorkspaceView,
  applyImmediateWorkspaceCommandResult,
} from "@/stores/daemon-workspace-adapter";
import {
  reconcileDaemonWorkspace,
  useDaemonWorkspaceStore,
} from "@/stores/daemon-workspace-store";
import {
  beginWorkspaceSnapshotCommand,
  hasPendingWorkspaceDocumentSnapshotCommand,
  hasPendingWorkspaceSnapshotCommand,
  runWorkspaceDocumentSnapshotCommand,
  waitForWorkspaceSnapshotCommands,
  waitForWorkspaceDocumentSnapshotCommands,
  workspaceDocumentSnapshotCommandGeneration,
} from "@/stores/workspace-command-snapshot-gate";
import {
  postWorkspaceCommandFailed,
  postWorkspaceCommandResult,
  postWorkspaceCommandStarted,
  subscribeWorkspaceCommandBus,
  type WorkspaceCommandBusMessage,
  type WorkspaceCommandRequestPayload,
} from "@/stores/workspace-command-bus";
import { warmChartFonts } from "@/lib/chart/draw-chart";
import {
  renderRegisteredChartExport,
  type ChartExportRenderRequest,
} from "@/lib/chart/chart-export-registry";
import { renderChartSurfaceExport } from "@/lib/chart/chart-export-renderer";
import { useShortcut } from "@/shortcuts/use-shortcut";
import { useDesignTunerShortcut } from "@/shortcuts/design-tuner-shortcut";
import { TypefaceTunerHost } from "@/components/workshell/typeface-tuner";
import { useManifestShortcutDispatch } from "@/shortcuts/manifest-shortcuts";
import { useInPageMenuAccelerators } from "@/shortcuts/menu-accelerators";
import { useBrowserHistoryKeyGuard } from "@/shortcuts/browser-history-guard";
import { APP_EXIT_COMMAND } from "./browser-menu-bar";
import { BugReportDialog } from "./bug-report-dialog";
import { DaemonStartupFailureDialog, SupportDiagnosticsDialog } from "./support-diagnostics-dialog";
import {
  SUPPORT_COMMANDS,
  SUPPORT_DIAGNOSTICS_COMMAND,
  SUPPORT_OPEN_LOGS_COMMAND,
  openLogsFolder,
} from "@/lib/shell/support-diagnostics";
import { useSupportDiagnosticsStore } from "@/stores/support-diagnostics-store";
import { noteSpotlightDismissed } from "@/shortcuts/spotlight-cooldown";
import {
  enabledActionIds,
  supplementaryActionIds,
  useWorkspaceManifest,
  refreshWorkspaceManifest,
} from "@/stores/use-workspace-manifest";
import {
  openChartPickerWindow,
  prewarmChartPickerWindowApi,
} from "@/lib/shell/chart-picker-window";
import { BrowserChartPicker } from "@/components/workshell/browser-chart-picker";
import { safeShellUnlisten } from "@/lib/shell/unlisten";
import { userWheelStyleMenuEntries, wheelStyleForCommand, wheelStyleMenuChecks } from "@/lib/chart/wheel-style-menu";
import { confirmQuit, resolveShellHost, type ShellOpenSelection } from "@/lib/shell-host";
import {
  buildTableExportDocument,
  exportTablePdfDocument,
} from "@/components/workshell/table-pdf-export";
import {
  CHART_PICKER_ROWS_REFRESH_MIN_INTERVAL_MS,
  prewarmChartPickerRows,
} from "@/lib/chart-picker/rows-cache";
import { isAbortError, isTransientDaemonFetchError } from "@/lib/abort-error";
import { liveSurfaceRequests, publishUnpaintedLiveSurfaces } from "@/lib/live-surfaces";
import { beginStepBurst, endStepBurst, noteStepBurstCursor } from "@/lib/chart/step-burst";
import {
  showWorkspaceSidebarHome,
  toggleWorkspaceInspector,
  toggleWorkspaceNotes,
} from "@/components/workshell/workspace-ui-commands";
import { frameDashboardView, useFrameLayoutStore } from "@/stores/frame-layout-store";
import { openBottomPaneTable } from "@/stores/bottom-pane-document-store";
import { greyUnavailableTableLaunchers } from "@/components/workshell/bottom-document/document-model";
import { usePosterExportStore } from "@/stores/poster-export-store";
import { PosterExportHost } from "./poster-export-host";
import { useSidebarVisibilityStore } from "@/stores/sidebar-visibility-store";
import { useT, useTFallback, useLocale } from "@/lib/i18n/i18n";

/** Layers that own Esc while focus is inside them: menus, lists, dialogs. */
const ESC_OWNING_LAYER = '[role="menu"],[role="listbox"],[role="dialog"],[role="alertdialog"]';

function recoverUnknownDocumentSnapshot(error: unknown): boolean {
  if (!isUnknownDocumentSnapshotError(error)) return false;
  void reconcileDaemonWorkspace();
  return true;
}

const SettingsDialog = dynamic(
  () => import("@/components/workshell/settings-dialog").then((mod) => mod.SettingsDialog),
  { loading: () => null },
);
const ChartEditorDialog = dynamic(
  () => import("@/components/workshell/chart-editor-dialog").then((mod) => mod.ChartEditorDialog),
  { loading: () => null },
);
const RelocateDialog = dynamic(
  () => import("@/components/workshell/relocate-dialog").then((mod) => mod.RelocateDialog),
  { loading: () => null },
);
const SaveToCollectionDialog = dynamic(
  () => import("@/components/workshell/save-to-collection-dialog").then((mod) => mod.SaveToCollectionDialog),
  { loading: () => null },
);
const SurveilStudiesDialog = dynamic(
  () => import("@/components/workshell/surveil-studies-dialog").then((mod) => mod.SurveilStudiesDialog),
  { loading: () => null },
);
const AboutDialog = dynamic(
  () => import("@/components/workshell/about-dialog").then((mod) => mod.AboutDialog),
  { loading: () => null },
);
const LicenseDialog = dynamic(
  () => import("@/components/workshell/license-dialog").then((mod) => mod.LicenseDialog),
  { loading: () => null },
);
type ReturnRelocationKind =
  | "solar-revolution"
  | "lunar-revolution"
  | "planetary-return";

type PickerState =
  | {
      mode: "planetary-return-body";
      parentRadixId: string;
      when?: string;
      bodies: PlanetaryReturnBody[];
    }
  | {
      mode: "revolution-location";
      parentRadixId: string;
      kind: ReturnRelocationKind;
      when?: string;
      planetType?: number;
      planetLabel?: string;
    }
  | null;

type RevolutionLocationRequest = Extract<
  NonNullable<PickerState>,
  { mode: "revolution-location" }
>;

const REPORT_BUG_COMMAND = "menu.help.report-bug";

const CHART_INDEPENDENT_COMMANDS = new Set([
  APP_EXIT_COMMAND,
  REPORT_BUG_COMMAND,
  ...SUPPORT_COMMANDS,
  "appearance.toggle",
  "menu.ayanamsha",
  "menu.import.charts",
  "menu.view.edit-sidebar",
  "menu.import.hor-folder",
  "menu.import.jsonl",
  "menu.import.sfcht",
  "menu.import.aaf",
  "menu.import.aaf-paste",
  "menu.colors",
  "menu.app.settings",
  "menu.help.about",
  "menu.help.features",
  "menu.help.help",
  "menu.help.find-setting",
  "menu.help.walkthrough",
  "menu.help.license",
  "menu.house-system",
  "menu.lunar-mansions",
  "menu.options.almutens",
  "menu.options.arabic-parts",
  "menu.options.default-location",
  "menu.options.dignities",
  "menu.options.eclipses",
  "menu.options.fixed-stars",
  "menu.options.asteroids",
  "menu.options.languages",
  "menu.options.nodes",
  "menu.options.orbs",
  "menu.options.primary-directions",
  "menu.options.quick-charts",
  "menu.options.solar-arc",
  "menu.options.relationship-charts",
  "menu.options.revolutions",
  "menu.options.speculum",
  "menu.options.step-alerts",
  "menu.options.syzygy",
  "menu.options.time-lords",
  "menu.restore-open-charts",
  "menu.startup.clear",
  "menu.symbols",
  "open-style-lab",
  "toggle-inspector",
  "new",
  "now",
  "open",
]);

const ROOT_RADIX_COMMANDS = new Set([
  "menu.data",
]);

const SAVE_CHART_COMMANDS = new Set([
  "menu.save",
  "menu.save.current",
  "menu.save.as",
]);

// Tables menu command id → daemon tables_service.TABLES id. Only rows whose
// daemon builder exists are mapped (the native-menu manifest marks exactly
// these rows status:"live"); unmapped rows stay deferred with their citations.
const TABLE_ID_BY_MENU_COMMAND: Record<string, string> = {
  "menu.table.positions": "positions",
  "menu.table.antiscia": "antiscia",
  "menu.table.zodiacal-parallels": "zodpars",
  "menu.table.speeds": "speeds",
  "menu.table.rise-set": "rise_set",
  "menu.table.planetary-hours": "planetary_hours",
  "menu.table.phasis": "phasis",
  "menu.table.midpoints": "midpoints",
  "menu.table.asteroids": "asteroids",
  "menu.table.arabic-parts": "arabic_parts",
  "menu.table.misc": "misc",
  "menu.table.almuten-chart": "almuten_chart",
  "menu.table.almuten-points": "almuten_zodiacal",
  "menu.table.almuten-topical": "almuten_topical",
  "menu.table.fixed-stars": "fixed_stars",
  "menu.table.fixed-star-aspects": "fixed_stars_aspects",
  "menu.table.fixed-star-parallels": "fixed_stars_parallels",
  "menu.table.eclipses": "eclipses",
  "menu.table.circumambulation": "circumambulation",
  "menu.table.paranatellonta": "paranatellonta",
  "menu.table.angle-at-birth": "angle_at_birth",
  "menu.table.profections": "profections_table",
  "menu.table.firdaria": "firdaria",
  "menu.table.decennials": "decennials",
  "menu.table.triplicity-directions": "triplicity_directions",
  "menu.table.zodiacal-releasing": "zodiacal_releasing",
  "menu.table.mundane-positions": "mundane_positions",
  "menu.table.dodecatemoria": "dodecatemoria",
  "menu.table.ascensional-times": "ascensional_times",
  "menu.table.planetary-years": "planetary_years",
  "menu.table.user-speculum": "user_speculum",
  "menu.table.fixed-star-angle-directions": "fixedstar_angle_directions",
  "menu.table.monthly-transits": "monthly_transits",
};

/** Whether a time step of `docId` carries dashboard module data: only while
 * the active chart's dashboard view shows (by default, the daemon's state). */
function stepDashboardVisible(chart: ChartRenderSnapshot | null, docId: string): boolean {
  const dashboard = chart?.document?.documentId === docId ? chart.dashboard : null;
  if (!dashboard?.eligible) return true;
  return frameDashboardView(useFrameLayoutStore.getState(), dashboard) ?? dashboard.enabled;
}

function exportBaseName(doc: WorkspaceDocument | null): string {
  const title = doc?.title.replace(/\s*\*$/, "").trim() || "aries-chart";
  const source = doc?.sourceName.trim() || "";
  const namedTitle = source && !title.toLowerCase().startsWith(source.toLowerCase())
    ? `${source} ${title}` : title;
  const suffix = doc?.tabSuffix?.trim();
  const raw = suffix && !namedTitle.includes(suffix) ? `${namedTitle} ${suffix}` : namedTitle;
  return raw.replace(/[\\/:*?"<>|]+/g, "_") || "aries-chart";
}

function runtimeActionIdForShellMenu(id: string): string {
  if (id.startsWith("planetary-return:")) return "planetary-return";
  return id;
}

const QUICK_OPTIONS_PREFIX = "quick.options.";
// Origins this window puts on its own option writes; unique across windows.
const NATIVE_OPTIONS_ORIGIN_PREFIX = `quick-${Math.random().toString(36).slice(2)}-`;
const MINOR_ASPECT_INDICES = new Set([1, 2, 4, 7, 8, 9, 11]);
const FIXED_STAR_SUBMODE_VALUES = new Set([1, 6, 7, 8]);

const NATIVE_QUICK_DISPLAY_TOGGLES = [
  "single_charts_open_square",
  "square_traditional_points",
  "houses",
  "housesystem",
  "showchiron",
  "showapogee",
  "showvertex",
  "shownodes",
  "showlof",
  "showprenatalsyzygy",
  "showprenataleclipse",
  "positions",
  "showdecans",
  "topocentric",
  "morin_antiscia",
  "aspects",
  "symbols",
  "showaspectstovertex",
  "aspectstonodes",
  "showaspectstolof",
  "aspect_opacity_mode",
  "showfixstarsnodes",
  "showfixstarshcs",
  "showfixstarslof",
  "extendedradixstations",
  "showcazimi",
  "showeclipseoverlay",
  "planetarydayhour",
  "information",
  "showseconds",
  "show_help_chip",
  "usetradfixstarnamespdlist",
] as const;

function quickCommandValue(command: string, prefix: string): string | null {
  return command.startsWith(prefix) ? command.slice(prefix.length) : null;
}

function nativeQuickOptionPatch(command: string, opts: OptionsPayload): OptionsPatch | null {
  const display = opts.display as Record<string, unknown>;
  const boolDisplay = (attr: string): OptionsPatch => {
    // Older native commands share the inner chart's canonical visibility.
    if (attr === "showfixstarsnodes") attr = "shownodes";
    if (attr === "showfixstarslof") attr = "showlof";
    const value = !Boolean(display[attr]);
    const patch: Record<string, unknown> = { [attr]: value };
    if (attr === "showvertex" && !value) patch.showaspectstovertex = false;
    if (attr === "shownodes" && !value) patch.aspectstonodes = false;
    if (attr === "showlof" && !value) {
      patch.showaspectstolof = false;
      patch.showlofouterring = false;
    }
    return { display: patch as Partial<OptionsPayload["display"]> };
  };

  if (command === "toggle-presentation-cursor") {
    return boolDisplay("presentation_cursor");
  }

  if (command === "quick.options.true-node") {
    return { planetsPoints: { meannode: !opts.planetsPoints.meannode } };
  }
  if (command === "quick.options.true-apogee") {
    return { display: { meanapogee: !opts.display.meanapogee } };
  }
  if (command === "quick.options.fortuna-reverse") {
    const reversed = opts.planetsPoints.lotoffortune !== FORTUNE_SAME_DAY_NIGHT;
    return { planetsPoints: { lotoffortune: reversed ? FORTUNE_SAME_DAY_NIGHT : FORTUNE_REVERSED_BY_NIGHT } };
  }

  let value = quickCommandValue(command, "quick.options.display:");
  if (value) return boolDisplay(value);

  value = quickCommandValue(command, "quick.options.node:");
  if (value !== null) return { planetsPoints: { meannode: value === "1" } };

  value = quickCommandValue(command, "quick.options.apogee:");
  if (value !== null) return { display: { meanapogee: value === "1" } };

  value = quickCommandValue(command, "quick.options.ayanamsha:");
  if (value !== null) return { ayanamsha: { ayanamsha: Number(value) } };

  value = quickCommandValue(command, "quick.options.house:");
  if (value === "next") return { houseSystem: { cycle: true } };
  if (value !== null) return { houseSystem: { hsys: value } };

  value = quickCommandValue(command, "quick.options.transcendental:");
  if (value !== null) {
    const index = Number(value);
    if (!Number.isInteger(index)) return null;
    const next = [...opts.display.transcendental];
    next[index] = !Boolean(next[index]);
    return { display: { transcendental: next } };
  }

  value = quickCommandValue(command, "quick.options.aspect:");
  if (value !== null) {
    const index = Number(value);
    if (!Number.isInteger(index)) return null;
    const next = [...opts.display.aspect];
    const enabled = !Boolean(next[index]);
    next[index] = enabled;
    return {
      display: {
        aspect: next,
        ...(enabled && MINOR_ASPECT_INDICES.has(index) ? { traditionalaspects: false } : {}),
      },
    };
  }

  if (command === "quick.options.terms") {
    const enabled = !Boolean(opts.display.showterms);
    return { display: { showterms: enabled }, dignities: { showterms: enabled } };
  }

  if (command === "quick.options.traditional-aspects") {
    const enabled = !Boolean(opts.display.traditionalaspects);
    const patch: Partial<OptionsPayload["display"]> = { traditionalaspects: enabled };
    if (enabled) {
      const next = [...opts.display.aspect];
      for (const index of MINOR_ASPECT_INDICES) next[index] = false;
      patch.aspect = next;
    }
    return { display: patch };
  }

  value = quickCommandValue(command, "quick.options.fixstars:");
  if (value !== null) {
    const mode = Number(value);
    return {
      display: {
        showfixstars: mode,
        ...(!FIXED_STAR_SUBMODE_VALUES.has(mode)
          ? { showfixstarsnodes: false, showfixstarshcs: false, showfixstarslof: false }
          : {}),
      },
    };
  }

  value = quickCommandValue(command, "quick.options.phasis:");
  if (value !== null) return { display: { phasismode: Number(value) } };
  value = quickCommandValue(command, "quick.options.cazimi:");
  if (value !== null) return { display: { cazimimode: Number(value) } };
  value = quickCommandValue(command, "quick.options.void-course:");
  if (value !== null) return { display: { voidcoursepolicy: Number(value) } };
  value = quickCommandValue(command, "quick.options.synodic:");
  if (value !== null) return { display: { synodicmode: Number(value) } };
  value = quickCommandValue(command, "quick.options.anglo-dense-label-layout:");
  if (
    value === "leader-columns" ||
    value === "routed-cusps" ||
    value === "sign-locked"
  ) {
    return { display: { anglo_dense_label_layout: value } };
  }

  value = quickCommandValue(command, "quick.options.syzygy:");
  if (value !== null) return { planetsPoints: { syzmoon: Number(value) } };

  value = quickCommandValue(command, "quick.options.quickcharts:");
  if (value !== null) {
    const current = Boolean((opts.quickCharts as Record<string, unknown>)[value]);
    return { quickCharts: { [value]: !current } as Partial<OptionsPayload["quickCharts"]> };
  }

  value = quickCommandValue(command, "quick.options.progressed-angle:");
  if (value !== null && Number.isFinite(Number(value))) {
    return { quickCharts: { progressed_angle_method: Number(value) } };
  }
  value = quickCommandValue(command, "quick.options.solar-arc-angle:");
  if (value !== null && Number.isFinite(Number(value))) {
    return { quickCharts: { solar_arc_angle_method: Number(value) } };
  }
  value = quickCommandValue(command, "quick.options.solar-arc-mode:");
  if (value === "zodiacal" || value === "progressed") {
    return { quickCharts: { solar_arc_angle_mode: value } };
  }
  value = quickCommandValue(command, "quick.options.progression-day:");
  if (value !== null) return { quickCharts: { progression_day_type: Number(value) } };
  value = quickCommandValue(command, "quick.options.launch-mode:");
  if (value !== null) return { quickCharts: { secondary_progression_launch_mode: Number(value) } };
  value = quickCommandValue(command, "quick.options.pd-launch-mode:");
  if (value !== null) return { quickCharts: { primary_directions_launch_mode: Number(value) } };

  value = quickCommandValue(command, "quick.options.supplementary-location:");
  if (value === "radix" || value === "default") return { quickCharts: { supplementary_location: value } };

  value = quickCommandValue(command, "quick.options.solar-year:");
  if (value !== null) return { revolutions: { revolutions_solaryearmode: Number(value) } };
  value = quickCommandValue(command, "quick.options.solar-location:");
  if (value !== null) return { revolutions: { revolutions_solarlocationmode: Number(value) } };
  value = quickCommandValue(command, "quick.options.lunar-location:");
  if (value !== null) return { revolutions: { revolutions_lunarlocationmode: Number(value) } };
  value = quickCommandValue(command, "quick.options.planetary-location:");
  if (value !== null) return { revolutions: { revolutions_planetslocationmode: Number(value) } };
  value = quickCommandValue(command, "quick.options.return-mode:");
  if (value === "tithi_pravesha") {
    const current = opts.revolutions.revolutions_solarreturnmode === value;
    return { revolutions: { revolutions_solarreturnmode: current ? "standard" : value } };
  }
  if (value === "soli_lunar" || value === "jonas_arc") {
    const current = opts.revolutions.revolutions_lunarreturnmode === value;
    return { revolutions: { revolutions_lunarreturnmode: current ? "lunar" : value } };
  }
  value = quickCommandValue(command, "quick.options.revolutions:");
  if (value !== null) {
    const current = Boolean((opts.revolutions as Record<string, unknown>)[value]);
    return { revolutions: { [value]: !current } as Partial<OptionsPayload["revolutions"]> };
  }

  value = quickCommandValue(command, "quick.options.profections:");
  if (value !== null) {
    const current = Boolean((opts.profections as Record<string, unknown>)[value]);
    return { profections: { [value]: !current } };
  }

  value = quickCommandValue(command, "quick.options.firdaria:");
  if (value !== null) return { firdaria: { isfirbonatti: value === "1" } };

  value = quickCommandValue(command, "quick.options.stepalerts:");
  if (value !== null) {
    const current = Boolean((opts.stepAlerts as Record<string, unknown>)[value]);
    return { stepAlerts: { [value]: !current } as Partial<OptionsPayload["stepAlerts"]> };
  }

  value = quickCommandValue(command, "quick.options.mansions:");
  if (value !== null) return { lunarMansions: { manazil_zodiac: value } };

  value = quickCommandValue(command, "quick.options.eclipse:");
  if (value !== null) return { eclipses: { eclipse_chart_moment: value } };

  value = quickCommandValue(command, "quick.options.relationship:");
  if (value !== null) {
    return { relationshipCharts: { synastry_opens_composite_first: value === "1" } };
  }

  value = quickCommandValue(command, "quick.options.colors:");
  if (value === "follow_os_theme") {
    return { colors: { follow_os_theme: !opts.colors.follow_os_theme } };
  }

  return null;
}

function nativeQuickOptionCheckedStates(
  opts: OptionsPayload,
  timeUnknown: boolean,
  layerChecks: Record<string, boolean> | null,
): ShellMenuCheckedState[] {
  const states: ShellMenuCheckedState[] = [];
  const check = (id: string, checked: boolean) => states.push({ id, checked: layerChecks?.[id] ?? checked });
  const radio = (prefix: string, values: Array<string | number | boolean>, selected: string | number | boolean) => {
    for (const value of values) check(`${prefix}:${String(value)}`, String(value) === String(selected));
  };

  check("quick.options.true-node", !opts.planetsPoints.meannode);
  check("quick.options.true-apogee", !opts.display.meanapogee);
  radio("quick.options.ayanamsha", opts.ayanamsha.available.map((entry) => entry.index), opts.ayanamsha.ayanamsha);
  // An untimed chart always draws the "None" wheel; the global hsys stays.
  radio("quick.options.house", opts.houseSystem.available.map((entry) => entry.code), timeUnknown ? "Z" : opts.houseSystem.hsys);

  for (const attr of NATIVE_QUICK_DISPLAY_TOGGLES) {
    check(`quick.options.display:${attr}`, Boolean(opts.display[attr]));
  }
  for (const section of opts.settingsRegistry.mirroredSections) {
    for (const setting of section.settings) {
      if (setting.group !== "display" || setting.kind !== "boolean") continue;
      check(
        `quick.options.${setting.group}:${setting.field}`,
        Boolean(opts.display[setting.field]),
      );
    }
  }
  check("quick.options.terms", Boolean(opts.display.showterms));
  check("quick.options.traditional-aspects", Boolean(opts.display.traditionalaspects));

  opts.display.transcendental.forEach((enabled, index) => {
    check(`quick.options.transcendental:${index}`, Boolean(enabled));
  });
  opts.display.aspect.forEach((enabled, index) => {
    check(`quick.options.aspect:${index}`, Boolean(enabled));
  });
  check("quick.options.display:showfixstarsnodes", opts.display.shownodes);
  check("quick.options.display:showfixstarslof", opts.display.showlof);

  radio("quick.options.fixstars", opts.catalog.fixstarsModes.map((entry) => entry.value), opts.display.showfixstars);
  radio("quick.options.phasis", opts.catalog.phasisModes.map((entry) => entry.value), opts.display.phasismode);
  radio("quick.options.cazimi", opts.catalog.cazimiModes.map((entry) => entry.value), opts.display.cazimimode);
  check("quick.options.display:showvoidcourse", opts.display.showvoidcourse);
  radio("quick.options.void-course", opts.catalog.voidCoursePolicies.map((entry) => entry.value), opts.display.voidcoursepolicy);
  radio("quick.options.synodic", opts.catalog.synodicModes.map((entry) => entry.value), opts.display.synodicmode);
  states.push(...wheelStyleMenuChecks(opts));
  radio(
    "quick.options.anglo-dense-label-layout",
    opts.catalog.angloDenseLabelLayouts.map((entry) => entry.value),
    opts.display.anglo_dense_label_layout,
  );
  check("quick.options.fortuna-reverse", opts.planetsPoints.lotoffortune !== FORTUNE_SAME_DAY_NIGHT);
  radio("quick.options.syzygy", opts.catalog.syzygyModes.map((entry) => entry.value), opts.planetsPoints.syzmoon);

  check(
    "quick.options.quickcharts:subcharts_open_compound_default",
    Boolean(opts.quickCharts.subcharts_open_compound_default),
  );
  check(
    "quick.options.quickcharts:timed_chart_show_radix_default",
    Boolean(opts.quickCharts.timed_chart_show_radix_default),
  );
  radio("quick.options.progressed-angle", opts.catalog.progressionAngleMethods.map((entry) => entry.value), opts.quickCharts.progressed_angle_method);
  radio("quick.options.solar-arc-angle", opts.catalog.progressionAngleMethods.map((entry) => entry.value), opts.quickCharts.solar_arc_angle_method);
  radio("quick.options.solar-arc-mode", ["progressed", "zodiacal"], opts.quickCharts.solar_arc_angle_mode);
  check("quick.options.quickcharts:aspectlist_prebirth_secondary_converse", opts.quickCharts.aspectlist_prebirth_secondary_converse);
  radio("quick.options.progression-day", opts.catalog.progressionDayTypes.map((entry) => entry.value), opts.quickCharts.progression_day_type);
  radio("quick.options.launch-mode", opts.catalog.secondaryLaunchModes.map((entry) => entry.value), opts.quickCharts.secondary_progression_launch_mode);
  radio("quick.options.pd-launch-mode", opts.catalog.secondaryLaunchModes.map((entry) => entry.value), opts.quickCharts.primary_directions_launch_mode);

  radio("quick.options.supplementary-location", ["radix", "default"], opts.quickCharts.supplementary_location);
  radio("quick.options.solar-year", [0, 1], opts.revolutions.revolutions_solaryearmode);
  radio("quick.options.solar-location", [0, 1], opts.revolutions.revolutions_solarlocationmode);
  radio("quick.options.lunar-location", [0, 1], opts.revolutions.revolutions_lunarlocationmode);
  radio("quick.options.planetary-location", [0, 1], opts.revolutions.revolutions_planetslocationmode);
  check("quick.options.return-mode:tithi_pravesha", opts.revolutions.revolutions_solarreturnmode === "tithi_pravesha");
  check("quick.options.return-mode:soli_lunar", opts.revolutions.revolutions_lunarreturnmode === "soli_lunar");
  check("quick.options.return-mode:jonas_arc", opts.revolutions.revolutions_lunarreturnmode === "jonas_arc");
  check("quick.options.revolutions:revsidereal_marr_solar", Boolean(opts.revolutions.revsidereal_marr_solar));
  check("quick.options.revolutions:revsidereal_marr_lunar", Boolean(opts.revolutions.revsidereal_marr_lunar));
  check("quick.options.revolutions:revsidereal_marr_planet", Boolean(opts.revolutions.revsidereal_marr_planet));

  check("quick.options.profections:wholeSign", Boolean(opts.profections.wholeSign));
  check("quick.options.profections:zodiacal", Boolean(opts.profections.zodiacal));
  check("quick.options.profections:useZodProjs", Boolean(opts.profections.useZodProjs));
  check("quick.options.profections:solarReturnSnap", Boolean(opts.profections.solarReturnSnap));
  radio("quick.options.firdaria", [1, 0], opts.firdaria.isfirbonatti ? 1 : 0);
  check("quick.options.stepalerts:stepalerts_enabled", Boolean(opts.stepAlerts.stepalerts_enabled));

  radio("quick.options.mansions", opts.catalog.mansionZodiacModes.map((entry) => entry.value), opts.lunarMansions.manazil_zodiac);
  radio("quick.options.eclipse", opts.catalog.eclipseModes.map((entry) => entry.value), opts.eclipses.eclipse_chart_moment);
  radio("quick.options.relationship", [0, 1], opts.relationshipCharts.synastry_opens_composite_first ? 1 : 0);
  for (const preset of opts.themePresets) {
    check(`quick.options.theme-preset:${preset.name}`, Boolean(preset.selected));
  }
  check("quick.options.colors:follow_os_theme", Boolean(opts.colors.follow_os_theme));
  return states;
}

const RADIX_SIBLING_LAUNCHER_IDS = new Set([
  "table:eclipses",
  "transits",
  "solar-revolution",
  "lunar-revolution",
  "planetary-return",
  "secondary-progression",
  "tertiary-progression",
  "solar-arc",
  "minor-progression",
  "profections",
  "solar-average",
  "harmonic",
  // Both draw the branch radix: the launcher opens them under it, on its
  // time. A subchart tab's context menu opens them at that tab's moment.
  "astrolabe",
  "ephemeris",
]);

const KEY_HINT_VISIBLE_MS = 1000;

function isRadixSiblingLauncherId(id: string): boolean {
  return RADIX_SIBLING_LAUNCHER_IDS.has(runtimeActionIdForShellMenu(id));
}

function harmonicNumberFromBinding(binding: unknown): number | null {
  if (!binding || typeof binding !== "object") return null;
  const retained = (binding as { retained_state?: unknown }).retained_state;
  if (!retained || typeof retained !== "object") return null;
  const value = Number((retained as { harmonic_number?: unknown }).harmonic_number);
  return Number.isFinite(value) && value >= 1 && value <= 360 ? value : null;
}

function harmonicProjectionModeFromBinding(binding: unknown): "harmonic" | "varga" {
  if (!binding || typeof binding !== "object") return "harmonic";
  const retained = (binding as { retained_state?: unknown }).retained_state;
  if (!retained || typeof retained !== "object") return "harmonic";
  return (retained as { projection_mode?: unknown }).projection_mode === "varga"
    ? "varga"
    : "harmonic";
}

function vargaNumberFromBinding(binding: unknown): number | null {
  if (!binding || typeof binding !== "object") return null;
  const retained = (binding as { retained_state?: unknown }).retained_state;
  if (!retained || typeof retained !== "object") return null;
  const value = Number((retained as { varga_number?: unknown }).varga_number);
  return [1, 2, 3, 4, 7, 9, 10, 12, 16, 20, 24, 27, 30, 40, 45, 60].includes(value)
    ? value
    : null;
}

function chartLauncherParentForAction(
  actionId: string,
  activeLaunchParent: WorkspaceDocument | null,
  activeRadix: WorkspaceDocument | null,
): WorkspaceDocument | null {
  if (!activeLaunchParent) return null;
  if (
    isRadixSiblingLauncherId(actionId) &&
    activeLaunchParent.compoundKind !== "composite_from_synastry"
  ) {
    return activeRadix ?? activeLaunchParent;
  }
  return activeLaunchParent;
}

function isReturnRelocationKind(id: string): id is ReturnRelocationKind {
  return (
    id === "solar-revolution" ||
    id === "lunar-revolution" ||
    id === "planetary-return"
  );
}

function placePayloadFromCandidate(candidate: PlaceCandidate): Record<string, unknown> {
  return {
    place: candidate.name,
    deglon: candidate.lonDeg,
    minlon: candidate.lonMin,
    seclon: candidate.isCoordinate ? candidate.lonSec : 0,
    east: candidate.east,
    deglat: candidate.latDeg,
    minlat: candidate.latMin,
    seclat: candidate.isCoordinate ? candidate.latSec : 0,
    north: candidate.north,
    altitude: candidate.altitude,
    ...(candidate.isCoordinate ? { lon: candidate.lon, lat: candidate.lat } : {}),
  };
}

function isChartSaveTarget(doc: WorkspaceDocument | null): boolean {
  if (!doc) return false;
  if (doc.compoundKind) return false;
  return doc.kind === "radix" || doc.kind === "here-now" || doc.kind === "supplementary";
}

function chartSaveTarget(
  activeDoc: WorkspaceDocument | null,
  activeRadix: WorkspaceDocument | null,
): WorkspaceDocument | null {
  if (isChartSaveTarget(activeDoc)) return activeDoc;
  return activeRadix;
}

function chartSaveName(doc: WorkspaceDocument, untitled: string): string {
  return doc.saveName?.trim() || untitled;
}

type SemanticProfileWriteQueue = LatestWinsWriteQueue<
  string,
  CorpusSemanticProfilesPayload
>;

const semanticProfileWriteQueue: SemanticProfileWriteQueue =
  createLatestWinsWriteQueue(setCorpusSemanticProfile);

/** Monotonic selection revision used to keep slower custom-profile mutations
 * from reactivating themselves after a newer Settings choice. */
export function semanticProfileSelectionRevision(): number {
  return semanticProfileWriteQueue.revision();
}

/** Publish alert state only for the final canonical Settings response. */
export async function runSemanticProfileSelection(
  profileId: string,
  onCanonical: (payload: CorpusSemanticProfilesPayload) => void | Promise<void>,
  queue: SemanticProfileWriteQueue = semanticProfileWriteQueue,
): Promise<boolean> {
  const result = await queue.enqueue(profileId);
  if (!result.committed || queue.revision() !== result.revision) return false;
  await onCanonical(result.output);
  return true;
}

/** Save only after the active horary question has reached daemon chart truth. */
export async function runChartSaveAfterLensMirror<T>(
  documentId: string,
  save: () => Promise<T>,
  flush: (documentId: string) => Promise<void> = flushHoraryLensMirror,
): Promise<T> {
  await flush(documentId);
  return save();
}

function returnBindingFromCandidate(candidate: PlaceCandidate): SupplementaryBindingPayload {
  return {
    retained_state: {
      place_payload: placePayloadFromCandidate(candidate),
      plus: candidate.plus,
      zh: candidate.zoneHour,
      zm: candidate.zoneMin,
      daylight: Boolean(candidate.daylightSaving ?? false),
      tzid: candidate.tzid,
      tzauto: Boolean(candidate.tzid),
    },
  };
}

function birthplaceReturnBinding(): SupplementaryBindingPayload {
  return { retained_state: {} };
}

type Translator = (key: string, fallback: string) => string;

async function selectImportSelection(
  kind: ImportKind,
  tf: Translator,
): Promise<ShellOpenSelection> {
  return resolveShellHost().selectOpenFiles({
    title:
      kind === "hor_folder"
        ? tf("home.importDialogHorFolder", "Select folder containing .hor files")
        : kind === "jsonl"
          ? tf("home.importDialogJsonl", "Import JSONL Collection")
          : kind === "library"
            ? tf("home.importDialogLibrary", "Restore chart library backup")
          : kind === "sfcht"
            ? tf("home.importDialogSfcht", "Import Solar Fire / Astro Gold .SFcht")
            : tf("home.importDialogAaf", "Import Astrological Exchange Format"),
    directory: kind === "hor_folder",
    multiple: kind === "sfcht" || kind === "aaf",
    filters:
      kind === "jsonl"
        ? [{ name: tf("home.filterJsonlCollections", "JSONL collections"), extensions: ["jsonl"] }]
        : kind === "library"
          ? [{ name: tf("home.filterChartLibrary", "Aries chart library backup"), extensions: ["zip"] }]
        : kind === "sfcht"
          ? [{ name: tf("home.filterSolarFireAstroGold", "Solar Fire / Astro Gold"), extensions: ["sfcht", "SFcht"] }]
          : kind === "aaf"
            ? [{ name: tf("home.filterAaf", "Astrological Exchange Format"), extensions: ["aaf", "AAF", "txt"] }]
        : undefined,
  });
}

async function selectNativeExportPath(
  activeDoc: WorkspaceDocument | null,
  tf: Translator,
): Promise<string | null> {
  return resolveShellHost().selectSavePath({
    title: tf("home.exportDialogTitle", "Export..."),
    defaultPath: `${exportBaseName(activeDoc)}.pdf`,
    filters: [
      { name: tf("home.filterPdf", "PDF Files"), extensions: ["pdf"] },
      { name: tf("home.filterPng", "PNG Files"), extensions: ["png"] },
    ],
  });
}

// "Save As" in Aries means "save this chart INTO a collection" — a .jsonl is a
// multi-chart collection (one record per line), never a single-chart file. The
// daemon writes a new record id for explicit Save As, preserving every other
// chart in the target collection. So the dialog defaults to the chart's CURRENT
// collection (or, for an unbound chart, the default collection), framed as a
// collection — never a chart-named file. Picking an existing collection adds a
// copy; typing a new name creates a new collection.
function exportKindFromPath(path: string): ExportKind {
  const lower = path.toLowerCase();
  if (lower.endsWith(".png")) return "png";
  if (lower.endsWith(".pdf")) return "pdf";
  return "auto";
}

async function exportTableDocument(
  activeDoc: WorkspaceDocument,
  tf: Translator,
): Promise<boolean> {
  if (!activeDoc.tableId) return false;
  const payload = await fetchGenericTablePayload(activeDoc.tableId, activeDoc.id);
  const stem = exportBaseName(activeDoc);
  const document = await buildTableExportDocument(payload, payload.rows, { fileStem: stem });
  return exportTablePdfDocument(document, {
    title: tf("home.exportDialogTitle", "Export..."),
    pdfFiles: tf("home.filterPdf", "PDF Files"),
    textFiles: tf("home.filterText", "Text Files"),
  });
}

type PrimaryDirectionsMode = "radix" | "sr" | "lr";
type ChartListLaunchMode = 0 | 1 | 2;

function normalizeChartListLaunchMode(mode: number | null | undefined): ChartListLaunchMode {
  return mode === 1 || mode === 2 ? mode : 0;
}

function primaryDirectionsModeForDocument(doc: WorkspaceDocument | null): PrimaryDirectionsMode {
  if (doc?.kind !== "supplementary") return "radix";
  if (doc.supplementaryFeatureKind === "solar-revolution") return "sr";
  if (doc.supplementaryFeatureKind === "lunar-revolution") return "lr";
  return "radix";
}

function primaryDirectionsTargetForActiveDocument(
  activeDoc: WorkspaceDocument | null,
  radix: WorkspaceDocument,
): { doc: WorkspaceDocument; mode: PrimaryDirectionsMode } {
  const mode = primaryDirectionsModeForDocument(activeDoc);
  return mode === "radix" || activeDoc === null
    ? { doc: radix, mode: "radix" }
    : { doc: activeDoc, mode };
}

function findSupplementaryChildByKind(
  documents: WorkspaceDocument[],
  parentDocumentId: string,
  kind: SupplementaryKind,
): WorkspaceDocument | null {
  return documents.find(
    (doc) =>
      doc.parentDocumentId === parentDocumentId &&
      doc.kind === "supplementary" &&
      doc.supplementaryFeatureKind === kind,
  ) ?? null;
}

function planetaryBodyByType(
  manifest: ReturnType<typeof useWorkspaceManifest>,
  planetType: number,
): PlanetaryReturnBody | undefined {
  return manifest?.groups
    .flatMap((g) => g.actions)
    .find((a) => a.id === "planetary-return")
    ?.bodies?.find((body) => body.planetType === planetType);
}

function shellMenuActiveChartCommandIds(nodes: NativeMenuNode[]): Set<string> {
  const ids = new Set<string>();
  const visit = (node: NativeMenuNode) => {
    if (node.type === "separator") return;
    if (node.runtimeEnablement === "active-chart") {
      ids.add(node.id);
      ids.add(node.runtimeActionId ?? runtimeActionIdForShellMenu(node.id));
    }
    if (node.type === "submenu") {
      for (const child of node.children) visit(child);
    }
  };
  for (const node of nodes) visit(node);
  return ids;
}

function shortcutActiveChartCommandIds(
  manifest: ReturnType<typeof useWorkspaceManifest>,
): Set<string> {
  const ids = new Set<string>();
  for (const row of manifest?.shortcuts ?? []) {
    if (
      row.bound &&
      row.commandId &&
      row.group === "CHART MODES"
    ) {
      ids.add(row.commandId);
      ids.add(runtimeActionIdForShellMenu(row.commandId));
    }
  }
  return ids;
}

function shellMenuRuntimeStates(
  nodes: NativeMenuNode[],
  hasActiveChart: boolean,
  hasCopyableActiveChart: boolean,
  hasActiveRadix: boolean,
  hasActiveSaveTarget: boolean,
  runtimeEnabledActions: Record<string, boolean>,
  radixEnabledActions: Record<string, boolean>,
): ShellMenuEnabledState[] {
  const states: ShellMenuEnabledState[] = [];
  const visit = (node: NativeMenuNode) => {
    if (node.type === "separator") return;
    if (node.runtimeEnablement === "active-chart") {
      const actionId = node.runtimeActionId ?? runtimeActionIdForShellMenu(node.id);
      const gate = isRadixSiblingLauncherId(actionId)
        ? radixEnabledActions
        : runtimeEnabledActions;
      const hasRequiredContext = SAVE_CHART_COMMANDS.has(node.id)
        ? hasActiveSaveTarget
        : node.id === "menu.copy-chart-png"
        ? hasCopyableActiveChart
        : ROOT_RADIX_COMMANDS.has(node.id)
        ? hasActiveRadix
        : hasActiveChart;
      const enabled =
        hasRequiredContext &&
        (actionId in gate ? gate[actionId] : true);
      states.push({ id: node.id, enabled });
    } else if (node.runtimeEnablement === "chart-scoped") {
      // Daemon-gated per active chart (birth time unknown greys the angle,
      // Lot and house quick options); enabled without a chart or a key.
      const actionId = node.runtimeActionId ?? node.id;
      states.push({ id: node.id, enabled: runtimeEnabledActions[actionId] ?? true });
    }
    if (node.type === "submenu") {
      for (const child of node.children) visit(child);
    }
  };
  for (const node of nodes) visit(node);
  return states;
}

function usesParentRuntimeGate(doc: WorkspaceDocument | null): boolean {
  return (
    doc?.kind === "astrocart" ||
    doc?.kind === "directions" ||
    doc?.kind === "astrolabe" ||
    doc?.kind === "astrolog-sphere" ||
    doc?.kind === "ephemeris" ||
    doc?.kind === "transit-search" ||
    doc?.kind === "table"
  );
}

const EMPTY_ENABLED_ACTIONS: Record<string, boolean> = Object.freeze({});
const CHART_PICKER_STARTUP_PREWARM_DELAY_MS = 2_000;
const FIRST_STARTUP_HELP_STORAGE_KEY = "aries.help.opened-on-first-startup.v1";

function enabledActionsSignature(actions: Record<string, boolean>): string {
  return Object.entries(actions)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, enabled]) => `${key}:${enabled ? 1 : 0}`)
    .join("|");
}

function recentChartsMenuSignature(documents: WorkspaceDocument[]): string {
  return documents
    .map((doc) =>
      [
        doc.id,
        doc.parentDocumentId ?? "",
        doc.kind,
        doc.title,
        doc.sourceName,
        doc.fpath ?? "",
      ].join("\u001f"),
    )
    .join("\u001e");
}

export function HomeClient() {
  // The daemon owns the canonical workspace tree (slice 3). React mirrors it.
  useDaemonWorkspaceConnection();
  const t = useT();
  const tf = useTFallback();
  const daemonConnection = useDaemonWorkspaceStore((state) => state.connection);
  const nativeQuickOptionsSeq = useDaemonWorkspaceStore((state) => state.lastOptionsChange?.seq ?? 0);
  const applyRetainedListDisplay = useDaemonWorkspaceStore(
    (state) => state._applyRetainedListDisplay,
  );
  useEffect(() => {
    recordStartupPerfOnce("home-client-mounted");
    const frame = window.requestAnimationFrame(() => {
      recordStartupPerfOnce("shell-first-frame");
    });
    warmChartFonts();
    return () => window.cancelAnimationFrame(frame);
  }, []);
  useEffect(() => {
    if (daemonConnection !== "open") return;
    let idleHandle: number | null = null;
    const timer = window.setTimeout(() => {
      const prewarm = () => {
        // Keep picker first-use fast, but do not create its hidden webview during the
        // initial shell/daemon readiness race.
        void prewarmToolWindows(t("settings.title"), t("editor.titleEdit"))
          .catch(error => console.error("[tool-window-prewarm]", error));
        prewarmChartPickerWindowApi(t("picker.windowTitleOpen"));
        prewarmChartPickerRows(CHART_PICKER_ROWS_REFRESH_MIN_INTERVAL_MS);
      };
      if ("requestIdleCallback" in window) {
        idleHandle = window.requestIdleCallback(prewarm, { timeout: 1_500 });
        return;
      }
      prewarm();
    }, CHART_PICKER_STARTUP_PREWARM_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      if (idleHandle != null && "cancelIdleCallback" in window) {
        window.cancelIdleCallback(idleHandle);
      }
    };
  }, [daemonConnection, t]);
  useEffect(() => {
    let disposed = false;
    let stop: (() => void) | null = null;
    void resolveShellHost()
      .listenChartPickerWindowEvents((payload) => {
        recordChartPerf("tauri-chart-picker-window", payload);
      })
      .then((unsubscribe) => {
        if (disposed) {
          safeShellUnlisten(unsubscribe);
        } else {
          stop = unsubscribe;
        }
      })
      .catch((error) => {
        console.warn("[tauri-chart-picker-window]", error);
      });
    return () => {
      disposed = true;
      safeShellUnlisten(stop);
    };
  }, []);
  useEffect(() => {
    const pending = new Map<string, { finish: () => void; timer: number }>();
    const finishPending = (id: string) => {
      const entry = pending.get(id);
      if (!entry) return;
      window.clearTimeout(entry.timer);
      entry.finish();
      pending.delete(id);
    };
    const runRequestedCommand = async (
      payload: WorkspaceCommandRequestPayload,
    ) => {
      if (payload.kind === "open-radix") {
        return workspaceOpen({
          sourceName: payload.row.name,
          source: payload.row.source,
          recordIndex: payload.row.recordIndex,
        });
      }
      if (payload.kind === "open-synastry-partner") {
        return workspaceOpenSynastry(
          payload.parentRadixId,
          payload.row.name,
          payload.row.source,
          payload.row.recordIndex,
        );
      }
      return workspaceOpenSynastryPair(
        payload.center.name,
        payload.partner.name,
        payload.center.source,
        payload.center.recordIndex,
        payload.partner.source,
        payload.partner.recordIndex,
      );
    };
    const handleCommandRequest = (
      message: Extract<WorkspaceCommandBusMessage, { type: "workspace-command-request" }>,
    ) => {
      const startedAt = perfNow();
      recordChartPerf("workspace-command-main-received", {
        id: message.id,
        kind: message.payload.kind,
      });
      postWorkspaceCommandStarted(message.id);
      const finish = beginWorkspaceSnapshotCommand();
      void runRequestedCommand(message.payload)
        .then((result) => {
          applyImmediateWorkspaceCommandResult(result, result.documentId);
          postWorkspaceCommandResult(message.id, result, result.documentId);
          recordChartPerf("workspace-command-main-result", {
            id: message.id,
            kind: message.payload.kind,
            docId: result.documentId ?? null,
            activeDocumentId: result.activeDocumentId ?? null,
            overlayRenderMode: result.snapshot?.overlayRenderMode ?? null,
            ms: perfNow() - startedAt,
          });
        })
        .catch((error) => {
          postWorkspaceCommandFailed(message.id, error);
          recordChartPerf("workspace-command-main-result", {
            id: message.id,
            kind: message.payload.kind,
            failed: true,
            error: error instanceof Error ? error.message : String(error),
            ms: perfNow() - startedAt,
          });
        })
        .finally(finish);
    };
    const unsubscribe = subscribeWorkspaceCommandBus((message) => {
      if (message.type === "workspace-command-request") {
        handleCommandRequest(message);
        return;
      }
      if (message.type === "workspace-command-started") {
        finishPending(message.id);
        const finish = beginWorkspaceSnapshotCommand();
        const timer = window.setTimeout(() => finishPending(message.id), 1200);
        pending.set(message.id, { finish, timer });
        return;
      }
      if (message.type === "workspace-command-result") {
        applyImmediateWorkspaceCommandResult(message.result, message.fallbackDocumentId);
        finishPending(message.id);
        return;
      }
      finishPending(message.id);
    });
    return () => {
      unsubscribe();
      for (const entry of pending.values()) {
        window.clearTimeout(entry.timer);
        entry.finish();
      }
      pending.clear();
    };
  }, []);
  // The daemon also owns the sidebar launcher catalog + shortcut map. The skin
  // renders both from this manifest and derives its dispatch sets from it — it
  // holds no hardcoded catalog ("stupid skin").
  const manifest = useWorkspaceManifest();
  const {
    documents,
    activeDocument: activeDoc,
    activeEnabledActions,
  } = useDaemonWorkspaceView();
  useHoraryLensPersistence(activeDoc);
  const {
    activate: activateDocument,
    openSupplementaryChild,
    closeDocument: closeDocumentCommand,
  } = useDaemonWorkspaceActions();
  // The active chart is lifted here so titlebar text, launch anchors, and the
  // chart surface all read the same retained snapshot. During pure self-step we
  // intentionally do not rewrite the document tree just to carry datetime.
  const { chart: activeChart } = useActiveDocumentChart(activeDoc);
  // Layer choices are stable across steps. Sync the menu only when a choice
  // or the active drawing changes.
  const squareLayerChecks = JSON.stringify(activeChart?.squareChart?.layerChecks ?? null);
  // Birth time unknown: the active wheel's inner chart is untimed.
  const activeChartTimeUnknown = activeChart?.primaryChart.options.timeUnknown === true;
  const activeDocRef = useRef<WorkspaceDocument | null>(activeDoc);
  // A chart-time Astrolabe steps its own cursor by its source chart's step
  // grammar: the navbar's keys and stride describe that chart's kind.
  const activeAstrolabeChartTime = useSyncExternalStore(
    subscribeAstrolabeChartTime,
    () => activeDoc?.kind === "astrolabe" && astrolabeFollowsChartTime(activeDoc.id),
    () => false,
  );
  const navigationDoc = useMemo(
    () => (activeAstrolabeChartTime && activeDoc?.parentDocumentId
      ? documents.find((doc) => doc.id === activeDoc.parentDocumentId) ?? activeDoc
      : activeDoc),
    [activeAstrolabeChartTime, activeDoc, documents],
  );
  const navigationDocRef = useRef<WorkspaceDocument | null>(navigationDoc);
  useLayoutEffect(() => {
    navigationDocRef.current = navigationDoc;
  }, [navigationDoc]);
  const astrocartLayerDocumentIdsRef = useRef<Set<string>>(new Set());
  const activeChartRef = useRef(activeChart);
  const recoveredSynodicTableDocumentRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    activeChartRef.current = activeChart;
  }, [activeChart]);
  useLayoutEffect(() => {
    activeDocRef.current = activeDoc;
  }, [activeDoc]);
  useLayoutEffect(() => {
    const mapIds = new Set(documents.filter((doc) => doc.kind === "astrocart").map((doc) => doc.id));
    astrocartLayerDocumentIdsRef.current = new Set(
      documents.filter((doc) => doc.parentDocumentId && mapIds.has(doc.parentDocumentId))
        .map((doc) => doc.id),
    );
  }, [documents]);

  // Synastry / astrocart / here-now are REAL daemon documents (open-synastry /
  // open-astrocart / open-here-now). These launch handlers are shared with the
  // radix-wheel context menu via useChartLaunchers so both surfaces dispatch
  // identically — neither owns its own launch logic.
  const {
    openHereNow,
    openLensHereNow,
    openAstrocartChild,
    openAstrolabeChild,
    openAstrologSphereChild,
    openEphemerisChild,
    openTableChild,
  } = useChartLaunchers();

  // The radix-wheel context menu's Synastry item opens THIS picker (same flow
  // as the sidebar). Register the opener in the workspace store so the menu can
  // trigger it without prop-drilling through the chart-surface tree.
  const setSynastryPartnerRequester = useWorkspaceStore(
    (s) => s.setSynastryPartnerRequester,
  );
  const setChartEditorRequester = useWorkspaceStore((s) => s.setChartEditorRequester);
  const requestChartEditor = useWorkspaceStore((s) => s.requestChartEditor);
  const openTransitSearchPane = useWorkspaceStore((s) => s.openTransitSearchPane);
  const openTransitListPane = useWorkspaceStore((s) => s.openTransitListPane);
  const openDirectionsPane = useWorkspaceStore((s) => s.openDirectionsPane);
  const openTimeLordPane = useWorkspaceStore((s) => s.openTimeLordPane);
  const openSynodicCyclesPane = useWorkspaceStore((s) => s.openSynodicCyclesPane);
  const openAspectListPane = useWorkspaceStore((s) => s.openAspectListPane);
  const openCalendarPane = useWorkspaceStore((s) => s.openCalendarPane);
  const surveilStudiesDialogOpen = useSurveilStore((s) => s.studiesDialogOpen);
  const openSurveilStudiesDialog = useSurveilStore((s) => s.openStudiesDialog);
  const aboutDialogOpen = useHelpAboutStore((s) => s.aboutOpen);
  const supportDiagnosticsOpen = useSupportDiagnosticsStore((s) => s.diagnosticsOpen);
  const openAboutDialog = useHelpAboutStore((s) => s.openAbout);
  const licenseDialogOpen = useLicenseDialogStore((s) => s.open);
  const openLicenseDialog = useLicenseDialogStore((s) => s.openDialog);
  const [bugReportOpen, setBugReportOpen] = useState(false);
  const openEclipsesPane = useWorkspaceStore((s) => s.openEclipsesPane);
  const openPdPositionsPane = useWorkspaceStore((s) => s.openPdPositionsPane);
  const pdPositionsOpenPendingRef = useRef(false);
  const openFeatureCatalogPane = useWorkspaceStore((s) => s.openFeatureCatalogPane);
  const openHelpPane = useWorkspaceStore((s) => s.openHelpPane);
  const reconcileWorkspaceChrome = useWorkspaceStore((s) => s.reconcileWorkspaceChrome);
  const hydrateSidebarListPreferences = useWorkspaceStore(
    (s) => s.hydrateSidebarListPreferences,
  );
  const sidebarListPreferencesHydrated = useWorkspaceStore(
    (s) => s.sidebarListPreferencesHydrated,
  );
  const clearAspectSelection = useWorkspaceStore((s) => s.clearAspectSelection);
  const toggleHideAllAspects = useWorkspaceStore((s) => s.toggleHideAllAspects);
  const toggleMinorOnlyAspects = useWorkspaceStore((s) => s.toggleMinorOnlyAspects);
  const setTimedChartShowRadix = useWorkspaceStore((s) => s.setTimedChartShowRadix);
  const setAspectListPerfectionLinkMode = useWorkspaceStore(
    (s) => s.setAspectListPerfectionLinkMode,
  );

  useEffect(() => {
    // Transit waits for these preferences before opening its first stream.
    // A pre-startup fetch can fail permanently; use connection readiness and
    // retry on reconnect until the saved settings have actually arrived.
    if (daemonConnection !== "open" || sidebarListPreferencesHydrated) return;
    const controller = new AbortController();
    fetchSidebarListPreferences(controller.signal)
      .then((preferences) => {
        if (!controller.signal.aborted) hydrateSidebarListPreferences(preferences);
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        console.warn("[sidebar-list-preferences]", error);
      });
    return () => controller.abort();
  }, [daemonConnection, hydrateSidebarListPreferences, sidebarListPreferencesHydrated]);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(FIRST_STARTUP_HELP_STORAGE_KEY) === "1") return;
      window.localStorage.setItem(FIRST_STARTUP_HELP_STORAGE_KEY, "1");
      openHelpPane();
      // Touch layouts keep the first chart in front; the guide waits on its
      // bar ("Back to …") instead of covering the screen.
      if (mobileLayoutMatches()) minimizeTouchPane(useWorkspaceStore.getState().featureCatalogPane);
    } catch (error) {
      console.warn("[first-startup-help]", error);
    }
  }, [openHelpPane]);

  // Early Synodic wiring briefly created generic table children. They are not
  // a valid center surface: recover an already-open legacy tab into the
  // canonical retained right pane before it can request generic table rows.
  useEffect(() => {
    if (
      activeDoc?.kind !== "table" ||
      activeDoc.tableId !== "synodic_cycles" ||
      !activeDoc.parentDocumentId
    ) {
      recoveredSynodicTableDocumentRef.current = null;
      return;
    }
    if (recoveredSynodicTableDocumentRef.current === activeDoc.id) return;
    const parent = documents.find((document) => document.id === activeDoc.parentDocumentId);
    if (!parent) return;
    recoveredSynodicTableDocumentRef.current = activeDoc.id;
    useWorkspaceStore.getState().targetPanesAt(parent.id);
    openSynodicCyclesPane({
      documentId: parent.id,
      sourceName: parent.sourceName,
      focusDatetime: activeDoc.displayDatetime ?? parent.displayDatetime ?? null,
    });
    activateDocument(parent.id);
  }, [activeDoc, activateDocument, documents, openSynodicCyclesPane]);

  const [picker, setPicker] = useState<PickerState>(null);
  const [savePicker, setSavePicker] = useState<{
    documentId: string;
    chartName: string;
    currentCollectionPath: string | null;
  } | null>(null);

  const [editorOpen, setEditorOpen] = useState(false);
  const [editorMounted, setEditorMounted] = useState(false);
  if (editorOpen && !editorMounted) setEditorMounted(true);
  // Chart editor target: null → New chart; set → the daemon's editor session.
  const [editTarget, setEditTarget] = useState<EditTarget | null>(null);
  const [keyHintsVisible, setKeyHintsVisible] = useState(true);
  const [keyHintsPlacement, setKeyHintsPlacement] = useState<"top" | "bottom">("bottom");
  const [keyHintsAllowed, setKeyHintsAllowed] = useState(true);
  const [keyHintsAutoAllowed, setKeyHintsAutoAllowed] = useState(true);
  const [keyHintsRevealToken, setKeyHintsRevealToken] = useState(0);
  const tourHoldsNavigationBar = useUraniaTourStore((state) => uraniaHoldsNavigationBar(state.step));
  const lastBiwheelHintKeyRef = useRef<string | null>(null);
  const [spotlight, setSpotlight] = useState({
    open: false,
    initialText: "",
    version: 0,
  });
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsMounted, setSettingsMounted] = useState(false);
  const [settingsTabIntent, setSettingsTabIntent] = useState<{ tab?: SettingsTabId; focusSearch?: boolean; generation: number }>({ generation: 0 });
  const [nativeQuickOptions, setNativeQuickOptionsState] = useState<OptionsPayload | null>(null);
  const nativeQuickOptionsSerialRef = useRef(0);
  // Rapid writes can answer out of order; never replace a newer daemon read.
  const setNativeQuickOptions = useCallback((next: OptionsPayload): boolean => {
    const serial = next.payloadSerial ?? 0;
    if (serial > 0 && serial < nativeQuickOptionsSerialRef.current) return false;
    nativeQuickOptionsSerialRef.current = serial;
    setNativeQuickOptionsState(next);
    return true;
  }, []);
  const ownOptionOriginsRef = useRef(new Set<string>());
  const nativeOptionOriginSeqRef = useRef(0);
  const handledOptionsSeqRef = useRef(0);
  const [importResult, setImportResult] = useState<{
    summary: ImportSummary | null;
    error: string | null;
    errorTitle?: string;
  } | null>(null);
  const [pasteImportKind, setPasteImportKind] = useState<PasteImportKind | null>(null);
  const [importDrawerOpen, setImportDrawerOpen] = useState(false);
  const [relocateOpen, setRelocateOpen] = useState(false);
  const runImportKind = useCallback((importKind: ImportKind) => {
    void selectImportSelection(importKind, tf)
      .then((selection) => {
        if (selection.paths.length === 0 && selection.files.length === 0) return null;
        return importCharts({
          kind: importKind,
          paths: selection.paths,
          files: selection.files,
        });
      })
      .then((summary) => {
        if (summary) setImportResult({ summary, error: null });
      })
      .catch((err) => {
        setImportResult({
          summary: null,
          error: err instanceof Error ? err.message : String(err),
        });
      });
  }, [tf]);
  // Chart library backup: the browser build downloads the archive; native
  // shells let the daemon write it to the save-dialog path.
  const runLibraryBackup = useCallback(() => {
    const host = resolveShellHost();
    const task = host.capabilities.nativeFileDialogs
      ? host.selectSavePath({
        title: t("home.exportDialogLibrary"),
        defaultPath: `Aries-library-${new Date().toISOString().slice(0, 10)}.zip`,
        filters: [{ name: t("home.filterChartLibrary"), extensions: ["zip"] }],
      }).then((path) => (path ? exportChartLibrary({ path }) : null))
      : exportChartLibrary().then((result) => {
        if (!result.dataBase64) throw new Error("chart library archive missing");
        return host.downloadBytes(result.filename, decodeBase64Bytes(result.dataBase64), result.mimeType);
      });
    void task.catch((err) => {
      setImportResult({
        summary: null,
        error: err instanceof Error ? err.message : String(err),
        errorTitle: t("home.chartLibraryBackupFailed"),
      });
    });
  }, [t]);
  const openSettings = useCallback((tab?: SettingsTabId, focusSearch = false) => {
    void openNativeSettings(tab, t("settings.title"), focusSearch).then((native) => {
      if (native) return;
      setSettingsMounted(true);
      setSettingsTabIntent(current => ({ tab, focusSearch, generation: current.generation + 1 }));
      setSettingsOpen(true);
    }).catch(error => console.error("[settings-window-open]", error));
  }, [t]);
  const selectSemanticProfileFromSettings = useCallback(async (profileId: string) => {
    let canonicalPayload: CorpusSemanticProfilesPayload | null = null;
    const committed = await runSemanticProfileSelection(profileId, (payload) => {
      canonicalPayload = payload;
      useWorkspaceStore.getState().bumpSemanticProfileVersion();
    });
    return committed ? canonicalPayload : null;
  }, []);
  const publishSemanticProfilesFromSettings = useCallback(
    () => {
      useWorkspaceStore.getState().bumpSemanticProfileVersion();
    },
    [],
  );
  const openStyleLab = useCallback(() => {
    setSettingsOpen(false);
    void hideNativeSettings().catch(error => console.error("[settings-window-hide]", error));
    useWorkspaceStore.getState().openChartStyleLab();
  }, []);
  const setSpotlightOpen = useCallback((open: boolean) => {
    if (!open) noteSpotlightDismissed();
    setSpotlight((current) => ({ ...current, open }));
  }, []);
  const openSpotlight = useCallback((initialText = "") => {
    setSpotlight((current) => ({
      open: true,
      initialText: current.open && /^[0-9]$/.test(initialText)
        ? current.initialText + initialText
        : initialText,
      version: current.version + 1,
    }));
  }, []);
  const applyCursorCommandResult = useCallback((result: Awaited<ReturnType<typeof spotlightExecute>>) => {
    applyImmediateWorkspaceCommandResult(result, result.documentId);
    // Linked maps refresh moving geometry from the acknowledged cursor.
    if (result.stepped && result.documentId &&
        astrocartLayerDocumentIdsRef.current.has(result.documentId)) {
      window.dispatchEvent(new CustomEvent("aries:chart-step-published", {
        detail: { documentId: result.documentId, burstOpen: false },
      }));
      window.dispatchEvent(new CustomEvent("aries:chart-step-settle", {
        detail: { documentId: result.documentId },
      }));
    }
  }, []);
  const executeSpotlightAction = useCallback(
    async (
      text: string,
      action: "open-chart" | SpotlightActionId,
      chart?: SpotlightChartMatch,
      place?: SpotlightPreview["geocodedPlace"],
      { quietRejection = false }: { quietRejection?: boolean } = {},
    ): Promise<boolean> => {
      const finish = beginWorkspaceSnapshotCommand();
      try {
        const activeDocument = activeDocRef.current;
        const documentId = activeDocument?.id;
        const command = async () => {
          if (activeDocument?.kind === "astrolabe") {
            await waitForAstrolabeViewStateWrites(activeDocument.id);
          }
          if (activeDocument?.kind === "ephemeris") {
            // Merge the typed date into the camera on screen, not a stale write.
            await flushGraphicEphemerisCamera(activeDocument.id);
          }
          return spotlightExecute(text, action, chart, place);
        };
        const result = action === "current" && documentId &&
          astrocartLayerDocumentIdsRef.current.has(documentId)
          ? (await runWorkspaceDocumentSnapshotCommand(documentId, command)).result
          : await command();
        applyCursorCommandResult(result);
        return true;
      } catch (err) {
        // A typed moment the parser rejects (400) is an answer, not a fault.
        if (!(quietRejection && err instanceof Error && / failed: 400\b/.test(err.message))) {
          console.error("[spotlight-execute]", err);
        }
        return false;
      } finally {
        finish();
      }
    },
    [applyCursorCommandResult],
  );
  const handleSpotlightCommit = useCallback(
    async (
      action: "open-chart" | SpotlightActionId,
      preview: SpotlightPreview,
      text: string,
    ) => {
      const chart = preview.kind === "chart" ? preview.chart : undefined;
      if (await executeSpotlightAction(text, action, chart, preview.geocodedPlace, { quietRejection: true })) {
        setSpotlightOpen(false);
      }
    },
    [executeSpotlightAction, setSpotlightOpen],
  );
  // Charts > Relocate: the active chart moves to the typed place, same moment.
  const relocateChart = useCallback(
    async (place: PlaceCandidate): Promise<boolean> => {
      const finish = beginWorkspaceSnapshotCommand();
      try {
        const activeDocument = activeDocRef.current;
        const documentId = activeDocument?.id;
        const command = async () => {
          if (activeDocument?.kind === "astrolabe") {
            await waitForAstrolabeViewStateWrites(activeDocument.id);
          }
          return relocateActiveChart(place.label, { name: place.label, lon: place.lon, lat: place.lat });
        };
        const result = documentId && astrocartLayerDocumentIdsRef.current.has(documentId)
          ? (await runWorkspaceDocumentSnapshotCommand(documentId, command)).result
          : await command();
        applyCursorCommandResult(result);
        return true;
      } catch (err) {
        // A place the daemon cannot use (400) is an answer, not a fault.
        if (!(err instanceof Error && / failed: 400\b/.test(err.message))) {
          console.error("[relocate]", err);
        }
        return false;
      } finally {
        finish();
      }
    },
    [applyCursorCommandResult],
  );
  // Spotlight "current": a typed moment for the active chart's cursor (the
  // Astrocart layer field and pane time controls such as the Speculum).
  const setAstrocartCursorMoment = useCallback(
    (moment: string) => executeSpotlightAction(moment, "current"),
    [executeSpotlightAction],
  );
  // The navbar date field types moments freely; an unreadable one just fails.
  const setChartMomentTyped = useCallback(
    (moment: string) => executeSpotlightAction(moment, "current", undefined, undefined, { quietRejection: true }),
    [executeSpotlightAction],
  );
  const setAstrocartCursorNow = useCallback(async (): Promise<boolean> => {
    const documentId = activeDocRef.current?.id;
    if (!documentId || !astrocartLayerDocumentIdsRef.current.has(documentId)) return false;
    const finish = beginWorkspaceSnapshotCommand();
    try {
      // A field may commit on blur just before Now is clicked. Keep those
      // mutations ordered so the older edit cannot overwrite wall-clock time.
      const { result } = await runWorkspaceDocumentSnapshotCommand(
        documentId, () => workspaceAstrocartLayerNow(documentId),
      );
      applyCursorCommandResult(result);
      return true;
    } catch (err) {
      console.error("[astrocart-now]", err);
      return false;
    } finally {
      finish();
    }
  }, [applyCursorCommandResult]);
  useAmbientSpotlightTriggers({
    open: spotlight.open,
    onOpen: openSpotlight,
  });

  useEffect(() => {
    reconcileWorkspaceChrome(documents);
  }, [documents, reconcileWorkspaceChrome]);

  // Close-cascade discard prompt (step C): when a daemon close reports
  // promptWorthyIds, hold the pending close here until the user confirms.
  const [pendingClose, setPendingClose] = useState<{
    docId: string;
    names: string[];
  } | null>(null);
  // App-quit Save/Discard/Cancel modal (policy-chart-lifecycle §3; wx onClose
  // dirty-check, morin.py:15615-15617). Populated from quit-preflight's
  // bound+dirty radix list when the native shell emits aries://quit-requested.
  // Null while no quit is pending. `busy` gates the buttons while saves/flush run.
  const [quitPrompt, setQuitPrompt] = useState<{
    prompts: QuitPreflightPrompt[];
    busy: boolean;
  } | null>(null);
  const steppingRef = useRef(false);
  // Accumulated intents for rapid arrow salvos. Adjacent equal arrows share one
  // compact queue entry, but each intent is still applied and painted on its
  // own presentation frame so the wheel never jumps multiple positions.
  const pendingStepsRef = useRef<Array<{
    documentId: string;
    paintsSnapshot: boolean;
    key: string;
    shift: boolean;
    alt: boolean;
    /** Envelope this intent was born under; 0 for non-envelope keys (Space). */
    envelopeId: number;
    intentAt: number;
    intentTimes: number[];
    inputIds: number[];
    repeat: number;
    /** Steps per press (the letter bar's custom count); one request moves repeat × stride. */
    stride: number;
  }>>([]);
  // A queued request may overlap the preceding snapshot's presentation, but
  // its result cannot publish until that snapshot has had a frame boundary.
  // This removes request + frame serialization without merging two steps into
  // one paint.
  const stepQueueFrameRef = useRef<number | null>(null);
  const settleFrameRef = useRef<number | null>(null);
  // Settle: after the burst CLOSES, refetch full semantic overlay truth. The
  // step_fast frame already owns current, collision-validated wheel geometry;
  // settle updates state without repainting Canvas layers.
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleRequestRef = useRef<AbortController | null>(null);
  // -- burst envelope ------------------------------------------------------
  // A held arrow is ONE transport burst with explicit edges: keydown opens,
  // keyup / blur / visibility loss closes. Burst state is never inferred from
  // elapsed time. Inferring it from a quiet window is what made stepping
  // stutter: a 32 ms window expired between real 80-100 ms key repeats, so a
  // held key looked like dozens of finished bursts and each false completion
  // launched a full authoritative snapshot that then blocked the next step.
  //
  // One envelope per PHYSICAL KEY (T1 / D6). Holding Right and Left at once is
  // two envelopes; releasing Right and immediately pressing it again is two
  // envelopes. Each is identified by a monotonic id, and a queued intent
  // remembers the id it was born under — so "has my envelope closed?" is
  // answered per intent, not by asking whether SOME key happens to be down.
  // A global held-key test made direction reversal replay the released key's
  // backlog one paint at a time while the opposite key was down.
  const heldStepEnvelopesRef = useRef<Map<string, number>>(new Map());
  const stepEnvelopeSeqRef = useRef(0);
  // The last completed step leaves its settle trigger here so the close edge
  // can fire it, whichever of the two happens second.
  const armSettleRef = useRef<(() => void) | null>(null);
  // Safety net ONLY for a lost keyup (OS-swallowed release, dropped focus event
  // with no blur). Never the normal detector, and deliberately far longer than
  // any plausible key-repeat interval so it cannot fire mid-burst.
  const burstSafetyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stepGenerationRef = useRef(0);
  const pushSteppedSnapshot = useDaemonWorkspaceStore((s) => s.pushSteppedSnapshot);
  const pushCommandSnapshot = useDaemonWorkspaceStore((s) => s.pushCommandSnapshot);
  const supersedePendingStepSettle = useCallback(() => {
    stepGenerationRef.current += 1;
    if (settleFrameRef.current != null) {
      window.cancelAnimationFrame(settleFrameRef.current);
      settleFrameRef.current = null;
    }
    if (settleTimerRef.current != null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
    settleRequestRef.current?.abort();
    settleRequestRef.current = null;
  }, []);

  // Charts > Alternative Charts > Square: the active chart's square drawing,
  // flipped in place like the terrestrial view; never a tab of its own.
  const toggleSquareDrawing = useCallback(() => {
    const snapshot = activeChartRef.current;
    const documentId = snapshot?.document?.documentId;
    if (!snapshot || !documentId) return;
    const next = snapshot.document?.chartPresentation?.chartDrawing === "square" ? "wheel" : "square";
    supersedePendingStepSettle();
    void runWorkspaceDocumentSnapshotCommand(documentId, () => executeWorkspaceContextMenuAction(
      "workspace.set_chart_presentation", {documentId, patch: {chartDrawing: next}},
    )).then(({result, isLatest}) => {
      if (isLatest && result.snapshot) useDaemonWorkspaceStore.getState().pushCommandSnapshot(documentId, result.snapshot as unknown as ChartRenderSnapshot);
    }).catch((err) => console.error("[square-drawing]", err));
  }, [supersedePendingStepSettle]);
  // Close edge for the burst envelope. Idempotent: a keyup, a blur and the lost
  // keyup safety net may all arrive, and only the first does work.
  // The settle waits for EVERY envelope to close, so this is the one place a
  // global "nothing is held" test is correct.
  const settleWhenFullyIdle = useCallback(() => {
    if (heldStepEnvelopesRef.current.size > 0) return;
    // If a request is still in flight or intents remain queued, the drain owns
    // the close: its `finally` arms the settle once, after the last commit.
    // Only when the pipeline is already idle must the close edge trigger it.
    if (steppingRef.current || pendingStepsRef.current.length > 0) return;
    endStepBurst();
    const armSettle = armSettleRef.current;
    armSettleRef.current = null;
    armSettle?.();
  }, []);
  // Full close: every envelope at once (Space barrier, blur, visibility loss,
  // lost-keyup safety net). Idempotent — several of these may arrive together.
  const closeStepBurst = useCallback(() => {
    if (burstSafetyTimerRef.current != null) {
      clearTimeout(burstSafetyTimerRef.current);
      burstSafetyTimerRef.current = null;
    }
    if (heldStepEnvelopesRef.current.size === 0) return;
    heldStepEnvelopesRef.current.clear();
    setChartStepBurstActive(false);
    settleWhenFullyIdle();
  }, [settleWhenFullyIdle]);
  // Close ONE envelope. Its queued backlog becomes collapsible immediately,
  // even while another arrow is still held.
  const releaseStepKey = useCallback((key: string) => {
    if (!heldStepEnvelopesRef.current.delete(key)) return;
    if (heldStepEnvelopesRef.current.size === 0 && burstSafetyTimerRef.current != null) {
      clearTimeout(burstSafetyTimerRef.current);
      burstSafetyTimerRef.current = null;
    }
    if (heldStepEnvelopesRef.current.size === 0) {
      setChartStepBurstActive(false);
    }
    settleWhenFullyIdle();
  }, [settleWhenFullyIdle]);
  // Returns the envelope id this intent belongs to. Re-pressing a key that is
  // already down keeps its envelope (that is autorepeat, not a new press).
  const openStepBurst = useCallback((key: string) => {
    let envelopeId = heldStepEnvelopesRef.current.get(key);
    if (envelopeId === undefined) {
      stepEnvelopeSeqRef.current += 1;
      envelopeId = stepEnvelopeSeqRef.current;
      heldStepEnvelopesRef.current.set(key, envelopeId);
      setChartStepBurstActive(true);
    }
    if (burstSafetyTimerRef.current != null) {
      clearTimeout(burstSafetyTimerRef.current);
    }
    burstSafetyTimerRef.current = setTimeout(() => {
      burstSafetyTimerRef.current = null;
      closeStepBurst();
    }, BURST_LOST_KEYUP_SAFETY_MS);
    return envelopeId;
  }, [closeStepBurst]);
  // Real close edges. `keyup` is the canonical one; blur and visibility loss
  // cover the cases where the OS never delivers it.
  useEffect(() => {
    const onKeyUp = (event: KeyboardEvent) => {
      const key = normalizeStepKey(event.key);
      if (key == null) return;
      releaseStepKey(key);
    };
    const onLostInput = () => closeStepBurst();
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onLostInput);
    document.addEventListener("visibilitychange", onLostInput);
    return () => {
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onLostInput);
      document.removeEventListener("visibilitychange", onLostInput);
    };
  }, [closeStepBurst, releaseStepKey]);
  useEffect(() => {
    const controller = new AbortController();
    let retryTimer: ReturnType<typeof setTimeout> | null = null;

    const load = (attempt = 0) => {
      fetchTimedChartShowRadixDefault(controller.signal)
        .then((result) => setTimedChartShowRadix(Boolean(result.showRadix)))
        .catch((err) => {
          if (isAbortError(err, controller.signal)) return;
          if (isTransientDaemonFetchError(err)) {
            if (attempt < 4) {
              retryTimer = setTimeout(() => load(attempt + 1), 250 * (attempt + 1));
            }
            return;
          }
          console.error("[timed-chart-show-radix-default]", err);
        });
    };

    load();
    return () => {
      controller.abort();
      if (retryTimer != null) clearTimeout(retryTimer);
    };
  }, [setTimedChartShowRadix]);

  const applyKeyPromptOptions = useCallback((next?: OptionsPayload) => {
    const display = next?.display;
    if (!display) return;
    const allowed = display.showkeyprompts !== false;
    const autoAllowed = display.show_help_chip !== false;
    setKeyHintsAutoAllowed((wasAutoAllowed) => {
      if (allowed && autoAllowed && !wasAutoAllowed) {
        setKeyHintsVisible(true);
      }
      return autoAllowed;
    });
    setKeyHintsAllowed((wasAllowed) => {
      if (!allowed || !autoAllowed) {
        setKeyHintsVisible(false);
      } else if (!wasAllowed) {
        setKeyHintsVisible(true);
      }
      return allowed;
    });
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchOptions(controller.signal)
      .then((next) => {
        if (!setNativeQuickOptions(next)) return;
        applyRetainedListDisplay(next.retainedListDisplay);
        useDaemonWorkspaceStore.getState()._applySecondaryProgressionsDataKey(next.secondaryProgressionsDataKey);
        applyKeyPromptOptions(next);
        setAspectListPerfectionLinkMode(next.aspectList.perfectionLinkMode);
      })
      .catch((err) => {
        if (isAbortError(err, controller.signal) || isTransientDaemonFetchError(err)) {
          return;
        }
        console.error("[key-hints-options]", err);
      });
    return () => controller.abort();
  }, [applyKeyPromptOptions, applyRetainedListDisplay, setAspectListPerfectionLinkMode, setNativeQuickOptions]);

  useEffect(() => {
    // A restarted daemon counts payload serials from zero again.
    if (daemonConnection !== "open") nativeQuickOptionsSerialRef.current = 0;
  }, [daemonConnection]);

  useEffect(() => {
    if (daemonConnection !== "open") return undefined;
    const previousSeq = handledOptionsSeqRef.current;
    handledOptionsSeqRef.current = nativeQuickOptionsSeq;
    // This window's own write already returned the options it caused; reading
    // them again rebuilt the whole Settings payload on every quick toggle.
    const origin = useDaemonWorkspaceStore.getState().lastOptionsChange?.origin;
    if (origin && ownOptionOriginsRef.current.delete(origin) && nativeQuickOptionsSeq === previousSeq + 1) {
      return undefined;
    }
    const controller = new AbortController();
    fetchOptions(controller.signal)
      .then((next) => {
        if (!setNativeQuickOptions(next)) return;
        applyRetainedListDisplay(next.retainedListDisplay);
        useDaemonWorkspaceStore.getState()._applySecondaryProgressionsDataKey(next.secondaryProgressionsDataKey);
        applyKeyPromptOptions(next);
        setAspectListPerfectionLinkMode(next.aspectList.perfectionLinkMode);
      })
      .catch((err) => {
        if (isAbortError(err, controller.signal) || isTransientDaemonFetchError(err)) {
          return;
        }
        console.error("[native-quick-options-sync]", err);
      });
    return () => controller.abort();
  }, [
    applyKeyPromptOptions,
    applyRetainedListDisplay,
    daemonConnection,
    nativeQuickOptionsSeq,
    setAspectListPerfectionLinkMode,
    setNativeQuickOptions,
  ]);

  useEffect(() => {
    if (!nativeQuickOptions) return;
    const checks = JSON.parse(squareLayerChecks) as Record<string, boolean> | null;
    void syncShellMenuChecked(nativeQuickOptionCheckedStates(nativeQuickOptions, activeChartTimeUnknown, checks));
  }, [nativeQuickOptions, activeChartTimeUnknown, squareLayerChecks]);

  const wheelMenuEntries = nativeQuickOptions ? JSON.stringify(userWheelStyleMenuEntries(nativeQuickOptions)) : null;
  const wheelMenuCatalog = nativeQuickOptions ? JSON.stringify(nativeQuickOptions.catalog.wheelStyles ?? []) : null;
  useEffect(() => {
    if (daemonConnection !== 'open' || wheelMenuEntries == null) return;
    void resolveShellHost().syncWheelStyles(JSON.parse(wheelMenuEntries))
      .catch(error => console.error('[wheel-style-menu]', error));
  }, [daemonConnection, wheelMenuEntries]);
  useEffect(() => {
    if (daemonConnection !== 'open' || wheelMenuCatalog == null) return;
    void refreshWorkspaceManifest().catch(error => console.error('[wheel-style-catalog]', error));
  }, [daemonConnection, wheelMenuCatalog]);

  const revealKeyHints = useCallback(
    (options: { manual?: boolean; placement?: "top" | "bottom" } = {}) => {
      if (!CHART_UPPER_NAVIGATION_BAR_ENABLED && options.placement === "top") return;
      if (!options.manual && (!keyHintsAllowed || !keyHintsAutoAllowed)) return;
      if (options.placement) setKeyHintsPlacement(options.placement);
      setKeyHintsVisible(true);
      setKeyHintsRevealToken((token) => token + 1);
    },
    [keyHintsAllowed, keyHintsAutoAllowed],
  );
  const revealKeyHintsAtEdge = useCallback(
    (placement: "top" | "bottom") => {
      revealKeyHints({ placement });
    },
    [revealKeyHints],
  );
  const renewKeyHints = useCallback(() => {
    revealKeyHints({ manual: true });
  }, [revealKeyHints]);

  const activeChartDocumentId = activeChart?.document?.documentId ?? activeDoc?.id ?? "";
  const activeMapLayer = Boolean(activeDoc?.parentDocumentId && documents.some(
    (doc) => doc.id === activeDoc.parentDocumentId && doc.kind === "astrocart",
  ));
  const activeChartViewMode = activeChart?.document?.viewMode ?? null;
  const activeChartPresent = activeChart != null;
  const activeChartHasComparison = activeChart?.comparisonChart != null;
  const activeChartComparisonName =
    activeDoc?.comparisonSourceName ?? activeChart?.document?.comparisonName ?? null;
  const activeDocKindForKeyHints = activeDoc?.kind;
  const hasBiwheelHintTarget = Boolean(
    activeChartPresent &&
    activeDocKindForKeyHints &&
    isChartBearingDocumentKind(activeDocKindForKeyHints),
  );

  useEffect(() => {
    if (!keyHintsAllowed || !keyHintsAutoAllowed) return;
    const biwheelKey =
      hasBiwheelHintTarget && activeChartDocumentId
        ? `${activeChartDocumentId}:comparison-toggle:${activeChartViewMode ?? "unknown"}`
        : null;
    if (!biwheelKey) {
      lastBiwheelHintKeyRef.current = null;
      return;
    }
    if (lastBiwheelHintKeyRef.current === biwheelKey) return;
    lastBiwheelHintKeyRef.current = biwheelKey;
    revealKeyHints();
  }, [
    activeChartDocumentId,
    activeChartViewMode,
    hasBiwheelHintTarget,
    keyHintsAutoAllowed,
    keyHintsAllowed,
    revealKeyHints,
  ]);

  const handleOptionsPatched = useCallback((next?: OptionsPayload) => {
    supersedePendingStepSettle();
    if (next) {
      if (!setNativeQuickOptions(next)) return;
      applyRetainedListDisplay(next.retainedListDisplay);
      useDaemonWorkspaceStore.getState()._applySecondaryProgressionsDataKey(next.secondaryProgressionsDataKey);
      setAspectListPerfectionLinkMode(next.aspectList.perfectionLinkMode);
    }
    applyKeyPromptOptions(next);
    if (next?.quickCharts) {
      setTimedChartShowRadix(Boolean(next.quickCharts.timed_chart_show_radix_default));
    }
    // options.changed is the single canonical snapshot invalidation channel.
    // Starting another GET here raced that event and produced duplicate paints.
  }, [
    applyKeyPromptOptions,
    applyRetainedListDisplay,
    setAspectListPerfectionLinkMode,
    setNativeQuickOptions,
    setTimedChartShowRadix,
    supersedePendingStepSettle,
  ]);

  // Live language switch → relabel the native menu bar in place. The daemon
  // localizes menu labels by the active language (manifest_service), and the
  // Rust shell builds the bar localized at startup; on a runtime change we
  // re-fetch the (now switched) manifest and push the fresh labels, preserving
  // the enablement / checked / recent state a full rebuild would reset. Chrome
  // rendered in React (menus, dialogs) follows the same live locale provider.
  const tfMenu = useTFallback();
  const locale = useLocale();
  const relabelNativeMenuForLanguage = useCallback(async () => {
    try {
      const manifest = await fetchWorkspaceManifest();
      const labels: ShellMenuLabelState[] = [];
      const visit = (node: NativeMenuNode) => {
        if (node.type === "separator") return;
        // The Options submenu emits stable labelKeys (optmenu.*); translate them
        // from the shared catalog here so the native menu draws from one source.
        // Other nodes carry their (mtexts-localized) label verbatim.
        // View > Tab names the active view's action; its own effect labels it.
        if (node.label && node.id !== VIEW_TAB_COMMAND) {
          const text = node.labelKey ? tfMenu(node.labelKey, node.label) : node.label;
          labels.push({ id: node.id, label: text });
        }
        if (node.type === "submenu") node.children.forEach(visit);
      };
      for (const node of manifest.nativeMenu?.menus ?? []) visit(node);
      // Fixed native items the Rust menu builds outside the manifest (app-menu
      // About, and the Edit/Window submenu titles). macOS localizes predefined
      // ITEMS but not these custom TITLES, so relabel them from the catalog too.
      labels.push({ id: "menu.app.about", label: tfMenu("nativeMenu.about", "About Aries") });
      labels.push({ id: "menu.app.settings", label: tfMenu("nativeMenu.settings", "Settings…") });
      labels.push({ id: "menu.edit", label: tfMenu("nativeMenu.edit", "Edit") });
      labels.push({ id: "menu.window", label: tfMenu("nativeMenu.window", "Window") });
      await syncShellMenuLabels(labels);
      // Same language switch also re-localizes the daemon-served sidebar labels;
      // push a fresh manifest to the (otherwise immutable-cached) sidebar hook.
      await refreshWorkspaceManifest();
    } catch (err) {
      if (isTransientDaemonFetchError(err)) return;
      console.error("[native-menu-relabel]", err);
    }
  }, [tfMenu]);

  // Relabel the native menu on the active locale (initial load + every switch):
  // the Rust-built menu comes up with the Options submenu in English (keys), and
  // this pushes the catalog-translated labels. Nested submenu → no visible flash.
  useEffect(() => {
    if (daemonConnection !== "open") return;
    void relabelNativeMenuForLanguage();
  }, [daemonConnection, locale, relabelNativeMenuForLanguage]);

  const runNativeQuickOptionCommand = useCallback((command: string) => {
    supersedePendingStepSettle();
    const chart = activeChartRef.current;
    const documentId = chart?.document?.documentId;
    const layerChecked = chart?.squareChart?.layerChecks?.[command];
    if (documentId && documentId === activeDocRef.current?.id && layerChecked !== undefined) {
      void runWorkspaceDocumentSnapshotCommand(documentId, () => executeWorkspaceContextMenuAction(
        "workspace.set_chart_presentation", {
          documentId, patch: { squareLayerOverrides: { [command]: !layerChecked } },
        },
      )).then(({ result, isLatest }) => {
        if (isLatest && result.snapshot) pushCommandSnapshot(documentId, result.snapshot as unknown as ChartRenderSnapshot);
      }).catch((err) => console.error("[square-chart-layers]", err));
      return;
    }
    const current = nativeQuickOptions;
    const load = current ? Promise.resolve(current) : fetchOptions();
    void load
      .then((opts) => {
        const presetName = quickCommandValue(command, "quick.options.theme-preset:");
        if (presetName !== null) return applyWheelTheme(presetName);
        const wheel = wheelStyleForCommand(command, opts);
        if (wheel) return activateWheelStyle(wheel.id, wheel.layout).then(() => fetchOptions());
        const patch = nativeQuickOptionPatch(command, opts);
        if (!patch) return null;
        const origin = `${NATIVE_OPTIONS_ORIGIN_PREFIX}${++nativeOptionOriginSeqRef.current}`;
        ownOptionOriginsRef.current.add(origin);
        return patchOptions(patch, undefined, origin).catch((err: unknown) => {
          ownOptionOriginsRef.current.delete(origin);
          throw err;
        });
      })
      .then((next) => {
        if (!next) return;
        if (command === "toggle-presentation-cursor") {
          if (!setNativeQuickOptions(next)) return;
          useThemeStore.getState().applyThemeState(next.themeState);
          return;
        }
        if (
          command.startsWith("quick.options.theme-preset:")
          || command === "quick.options.colors:follow_os_theme"
        ) {
          // Theme actions outside Style Lab intentionally park its working
          // preview. Unrelated quick options must not affect the draft.
          useChartStyleEditorStore.getState().setLiveAppThemePreview(false);
          useThemeStore.getState().applyThemeState(next.themeState);
        }
        handleOptionsPatched(next);
      })
      .catch((err) => console.error("[native-quick-options]", err));
  }, [handleOptionsPatched, nativeQuickOptions, pushCommandSnapshot, setNativeQuickOptions, supersedePendingStepSettle]);

  // Sidebar DnD reorder → the daemon move command (POST /api/workspace/move).
  // The tree order is DAEMON-owned: we forward the drop as (docId, beforeId) and
  // let the controller reorder + broadcast documents.changed, which re-seeds the
  // React mirror. The controller is sibling-only — a cross-parent drop is
  // rejected and the tree is left unchanged, so the dragged row snaps back. We
  // never mutate the client tree here.
  const reorderSibling = useCallback(
    (docId: string, beforeId: string | null): void => {
      void workspaceMove(docId, beforeId)
        .then((result) => applyImmediateWorkspaceCommandResult(result, docId))
        .catch((err) => console.error("[ws-move]", err));
    },
    [],
  );

  // Close-cascade discard prompt. The dirty + file-backed + owns-radix predicate
  // (morin.py:11529-11551) is DAEMON-owned: ask the daemon (non-destructively)
  // which docs need a discard prompt, then finalize — never recompute it here.
  // promptWorthyIds -> display names is pure presentation off the authoritative
  // daemon tree (derived children + ephemeral no-fpath charts close silently).
  const closeDocument = useCallback(
    (id: string) => {
      void workspaceClosePreflight(id)
        .then((res) => {
          const promptIds = res.promptWorthyIds ?? [];
          if (promptIds.length === 0) {
            void closeDocumentCommand(id);
            return;
          }
          const names = promptIds.map(
            (pid) =>
              documents.find((d) => d.id === pid)?.title.replace(/\s*\*$/, "") ?? pid,
          );
          setPendingClose({ docId: id, names });
        })
        .catch((err) => {
          console.error("[close-preflight]", err);
          void closeDocumentCommand(id);
        });
    },
    [documents, closeDocumentCommand],
  );

  // Esc, in order: dialogs and sheets above the window, then anything that
  // handled the key itself (menus, popovers, a pinned or selected mark), a
  // text field (Esc leaves it), and only then the sidebar, which goes back to
  // its home and never hides.
  const closeTransientWorkspaceUI = useCallback((event?: KeyboardEvent) => {
    if (pendingClose !== null) {
      setPendingClose(null);
      return;
    }
    if (picker !== null) {
      setPicker(null);
      return;
    }
    if (editorOpen) {
      setEditorOpen(false);
      setEditTarget(null);
      return;
    }
    if (importResult !== null) {
      setImportResult(null);
      return;
    }
    if (settingsOpen) {
      setSettingsOpen(false);
      return;
    }
    if (spotlight.open) {
      setSpotlightOpen(false);
      return;
    }
    if (event?.defaultPrevented) return;
    const target = event?.target instanceof HTMLElement ? event.target : null;
    if (target?.closest(ESC_OWNING_LAYER)) return;
    if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT" || target.isContentEditable)) {
      target.blur();
      return;
    }
    showWorkspaceSidebarHome();
  }, [
    editorOpen,
    importResult,
    pendingClose,
    picker,
    settingsOpen,
    setSpotlightOpen,
    spotlight.open,
  ]);

  // Dispatch sets derived from the daemon manifest (not a hardcoded catalog):
  // every enabled launcher id, and the subset that maps to supplementary
  // children (the Charts group minus synastry/astrocart).
  const enabledIds = useMemo(() => enabledActionIds(manifest), [manifest]);
  const supplementaryIds = useMemo(
    () => supplementaryActionIds(manifest),
    [manifest],
  );
  const hasActiveRadix = useMemo(
    () => findDaemonRadixAncestor(documents, activeDoc?.id ?? null) !== null,
    [documents, activeDoc?.id],
  );
  const activeRadix = useMemo(
    () => findDaemonRadixAncestor(documents, activeDoc?.id ?? null),
    [documents, activeDoc?.id],
  );
  const activeSaveTarget = useMemo(
    () => chartSaveTarget(activeDoc, activeRadix),
    [activeDoc, activeRadix],
  );
  const activeLaunchParent = useMemo(
    () => findChartLaunchParent(documents, activeDoc?.id ?? null),
    [documents, activeDoc?.id],
  );
  const hasActiveChart = activeLaunchParent !== null;
  const hasCopyableActiveChart = Boolean(
    activeDoc &&
      activeDoc.kind !== "directions" &&
      activeDoc.kind !== "transit-search" &&
      activeDoc.kind !== "table",
  );
  const activeDocUsesParentRuntimeGate = usesParentRuntimeGate(activeDoc);
  const activeLaunchParentEnabledActions = activeLaunchParent?.enabledActions ?? EMPTY_ENABLED_ACTIONS;
  const activeRadixEnabledActions = activeRadix?.enabledActions ?? activeLaunchParentEnabledActions;
  const launcherEnabledActions = activeDocUsesParentRuntimeGate
    ? activeLaunchParentEnabledActions
    : activeEnabledActions;
  const launcherEnabledActionsSignature = useMemo(
    () => enabledActionsSignature(launcherEnabledActions),
    [launcherEnabledActions],
  );
  const activeLaunchDatetime =
    (activeMapLayer ? activeDoc?.symbolicTime?.signifiedDatetime ?? activeDoc?.displayDatetime : null) ??
    activeChart?.document?.symbolicTime?.signifiedDatetime ??
    activeDoc?.symbolicTime?.signifiedDatetime ??
    activeChart?.document?.displayDatetime ??
    activeChart?.displayDatetime ??
    activeDoc?.displayDatetime ??
    activeLaunchParent?.displayDatetime ??
    activeRadix?.displayDatetime;
  const activeLaunchDatetimeRef = useRef(activeLaunchDatetime);
  useLayoutEffect(() => {
    activeLaunchDatetimeRef.current = activeLaunchDatetime;
  }, [activeLaunchDatetime]);
  const ensureChartSurfaceForPaneLauncher = useCallback(
    (launchParent: WorkspaceDocument) => {
      const doc = activeDoc;
      // Tabs that show right panes (charts, the Astrolabe, the Graphic
      // Ephemeris) keep the pane beside them; other tabs return to their
      // chart first.
      if (doc && !hostsRightPanes(doc) && doc.id !== launchParent.id) {
        // The pane opened next belongs to the chart tab being activated.
        useWorkspaceStore.getState().targetPanesAt(launchParent.id);
        activateDocument(launchParent.id);
      }
    },
    [activeDoc, activateDocument],
  );
  const activeChartCommandIds = useMemo(() => {
    const ids = shellMenuActiveChartCommandIds(manifest?.nativeMenu?.menus ?? []);
    for (const id of shortcutActiveChartCommandIds(manifest)) ids.add(id);
    for (const id of supplementaryIds) ids.add(id);
    return ids;
  }, [manifest, supplementaryIds]);
  const runtimeGateForAction = useCallback(
    (actionId: string): Record<string, boolean> =>
      isRadixSiblingLauncherId(actionId)
        ? activeRadixEnabledActions
        : launcherEnabledActions,
    [activeRadixEnabledActions, launcherEnabledActions],
  );
  const launcherIsRuntimeEnabled = useCallback(
    (actionId: string): boolean => {
      const gate = runtimeGateForAction(actionId);
      return actionId in gate ? gate[actionId] : true;
    },
    [runtimeGateForAction],
  );

  const commandIsRuntimeEnabled = useCallback(
    (command: string): boolean => {
      if (command === "workspace.close-active") return activeDoc !== null;
      if (command === "ascensional-view" || command === "menu.chart.mundane" || command === "menu.view.mundane") return hasActiveChart && !activeChartTimeUnknown;
      // A wheel to print, or an astrolabe on screen.
      if (command === "export-poster") return hasActiveChart || activeDoc?.kind === "astrolabe";
      if (command === "toggle-notes") return activeDoc?.kind !== "astrocart";
      if (command === "toggle-events") return chartEventsPaneState(activeDoc, activeLaunchParent).owner !== null;
      // The key acts where the List glyph shows: the chart tab has a list.
      if (command === "toggle-list") return useWorkspaceStore.getState().sidebarList.list !== null;
      if (command === "toggle-speculum-pane") return bottomPaneShows(activeLaunchParent, "positions");
      if (command === "relocate") return hasActiveChart;
      if (CHART_INDEPENDENT_COMMANDS.has(command)) return true;
      if (settingsTabForCommand(command)) return true;
      if (command === "menu.copy-chart-png") return hasCopyableActiveChart;
      if (SAVE_CHART_COMMANDS.has(command)) return activeSaveTarget !== null;
      if (ROOT_RADIX_COMMANDS.has(command)) return activeRadix !== null;
      if (!manifest) return false;
      const actionId = runtimeActionIdForShellMenu(command);
      const requiresActiveChart =
        activeChartCommandIds.has(command) ||
        activeChartCommandIds.has(actionId) ||
        enabledIds.has(command) ||
        enabledIds.has(actionId) ||
        supplementaryIds.has(actionId);
      if (requiresActiveChart && !hasActiveChart) return false;
      return launcherIsRuntimeEnabled(actionId);
    },
    [
      activeChartTimeUnknown,
      activeDoc,
      activeLaunchParent,
      activeRadix,
      activeSaveTarget,
      activeChartCommandIds,
      enabledIds,
      hasActiveChart,
      hasCopyableActiveChart,
      launcherIsRuntimeEnabled,
      manifest,
      supplementaryIds,
    ],
  );

  useEffect(() => {
    const states = shellMenuRuntimeStates(
      manifest?.nativeMenu?.menus ?? [],
      hasActiveChart,
      hasCopyableActiveChart,
      hasActiveRadix,
      activeSaveTarget !== null,
      launcherEnabledActions,
      activeRadixEnabledActions,
    );
    void syncShellMenuEnablement(states);
  }, [
    manifest,
    hasActiveChart,
    hasCopyableActiveChart,
    hasActiveRadix,
    activeSaveTarget,
    launcherEnabledActions,
    launcherEnabledActionsSignature,
    activeRadixEnabledActions,
  ]);

  // Charts > Elections / Horary checkmark sync — the wx twin is
  // _refresh_pack_lens_menu_checks (morin.py:18963-18977): exactly the theme
  // matching the active lens is checked; clearing the lens unchecks all.
  const inspectorLens = useWorkspaceStore((s) => s.inspectorLens);
  useEffect(() => {
    const states: ShellMenuCheckedState[] = [];
    const visit = (node: NativeMenuNode) => {
      if (node.type === "separator") return;
      if (
        node.type === "check" &&
        (node.id.startsWith("elections:") || node.id.startsWith("horary:"))
      ) {
        const sep = node.id.indexOf(":");
        states.push({
          id: node.id,
          checked:
            inspectorLens?.discipline === node.id.slice(0, sep) &&
            inspectorLens?.theme === node.id.slice(sep + 1),
        });
      }
      if (node.type === "submenu") {
        for (const child of node.children) visit(child);
      }
    };
    for (const node of manifest?.nativeMenu?.menus ?? []) visit(node);
    void syncShellMenuChecked(states);
  }, [manifest, inspectorLens]);

  // Charts > Alternative Charts checkmark sync — these are radio-like check
  // items in wx (onSquareChart/onAstrolabe, morin.py:14298-14300):
  // exactly the active document's alternative-chart kind is checked, all others
  // unchecked. Without this the native CheckMenuItems auto-toggle on click and
  // get stuck (both Square + Astrolabe showing checked).
  const activeDocKind = activeDoc?.kind ?? null;
  const activeChartTerrestrial = activeChart?.document?.chartPresentation?.coordinateMode === "ascensional";
  const activeChartSquare = activeChart?.document?.chartPresentation?.chartDrawing === "square";
  useEffect(() => {
    const states: ShellMenuCheckedState[] = [
      { id: "astrolabe", checked: activeDocKind === "astrolabe" },
      // Terrestrial and Square are the active chart's own drawing (Option+A,
      // the chart menu checkbox), not document kinds.
      { id: "menu.chart.mundane", checked: activeChartTerrestrial },
      { id: "menu.chart.square", checked: activeChartSquare },
      // View twins (⌥A / ⌥M), the same chart views.
      { id: "menu.view.mundane", checked: activeChartTerrestrial },
      { id: "menu.view.square", checked: activeChartSquare },
    ];
    void syncShellMenuChecked(states);
  }, [activeDocKind, activeChartTerrestrial, activeChartSquare]);

  // Corpus Packs submenu checkmark sync — the daemon-generated "Corpus Packs"
  // menu (manifest_service._corpus_packs_submenu) carries one check item per
  // installed pack; the checked state mirrors the active-pack filter
  // (rule_engine, None == all on). Fetch the live filter and push the checks
  // to the shell menu so a toggle here matches the wx inspector pack strip
  // (workspace_shell.py:2455 _populate_pack_toggles). `corpusPackSyncTick` is
  // bumped after each toggle so the checks re-sync from the daemon truth.
  const [corpusPackSyncTick, setCorpusPackSyncTick] = useState(0);
  useEffect(() => {
    if (daemonConnection !== "open" || !manifest) return;
    let cancelled = false;
    void fetchCorpusPacks()
      .then((payload) => {
        if (cancelled) return;
        const states: ShellMenuCheckedState[] = payload.packs.map((pack) => ({
          id: `corpus.pack:${pack.id}`,
          checked: pack.active,
        }));
        void syncShellMenuChecked(states);
      })
      .catch((err) => {
        if (isTransientDaemonFetchError(err)) return;
        console.error("[corpus-pack-sync]", err);
      });
    return () => {
      cancelled = true;
    };
  }, [daemonConnection, manifest, corpusPackSyncTick]);

  // File > Recent Charts — wx's dynamic submenu (morin.py:15716-15738). The
  // daemon owns labels/order; the skin only carries the fetched list into the
  // native submenu (set_recent_charts) and back out on click. Refresh only when
  // the open-document identity/path/title shape changes. Time stepping updates
  // displayDatetime in the same mirror, but must not poll Recent Charts.
  const recentChartsRef = useRef<RecentChartItem[]>([]);
  const [recentChartsMenuItems, setRecentChartsMenuItems] = useState<RecentChartItem[]>([]);
  const recentChartsSignature = useMemo(() => recentChartsMenuSignature(documents), [documents]);
  const refreshRecentChartsMenu = useCallback(() => {
    if (useDaemonWorkspaceStore.getState().connection !== "open") return;
    void fetchRecentCharts()
      .then(async (items) => {
        recentChartsRef.current = items;
        setRecentChartsMenuItems(items);
        try {
          await resolveShellHost().syncRecentCharts(
            items.map((item, index) => ({
              id: `menu.recent-charts.entry:${index}`,
              label: item.label,
            })),
          );
        } catch {
          // Browser preview has no host-provided menu; the shell submenu is the
          // only Recent Charts surface (DEF-006 deliverable 3).
        }
      })
      .catch((err) => {
        if (isTransientDaemonFetchError(err)) return;
        console.error("[recent-charts]", err);
      });
  }, []);
  useEffect(() => {
    if (daemonConnection !== "open") return;
    refreshRecentChartsMenu();
  }, [daemonConnection, recentChartsSignature, refreshRecentChartsMenu]);

  const openReturnWithSavedLocationMode = useCallback(
    (request: RevolutionLocationRequest) => {
      void fetchRevolutionLocationPredicate(request.kind, request.planetType ?? null)
        .then((predicate) => {
          if (predicate.shouldPrompt) {
            setPicker(request);
            return;
          }
          setPicker(null);
          openSupplementaryChild(request.parentRadixId, request.kind, {
            planetType: request.planetType ?? null,
            binding: birthplaceReturnBinding(),
            when: request.when ?? null,
          });
        })
        .catch((err) => {
          console.error("[revolution-location-predicate]", err);
        });
    },
    [openSupplementaryChild],
  );

  // Plain tables open in the bottom pane, like an editor's terminal panel:
  // one document of the active chart tab, the Speculum and then the open
  // tables as tiles (the daemon's table catalog lists which). Opening a table
  // adds it to the document if it is not there and scrolls the pane to it,
  // activating `chartDoc`; the Speculum scrolls to the top. Uncached Speculum
  // rows (the tab's, and the natal chart's the sidebar then shows) load
  // first, so the pane and sidebar open with their rows; a tile loads itself.
  const bottomPaneTableIds = useMemo(
    () => new Set(manifest?.bottomPaneTables ?? FALLBACK_WORKSPACE_MANIFEST.bottomPaneTables),
    [manifest],
  );
  // A bottom-pane table the active chart shows unavailable (its daemon gate)
  // is greyed in the sidebar like any launcher that cannot open.
  const sidebarManifest = useMemo(
    () => {
      if (!manifest) return manifest;
      const groups = greyUnavailableTableLaunchers(manifest.groups, bottomPaneTableIds, launcherEnabledActions);
      return groups === manifest.groups ? manifest : { ...manifest, groups: [...groups] };
    },
    [manifest, bottomPaneTableIds, launcherEnabledActions],
  );
  const openBottomPane = useCallback((chartDoc: WorkspaceDocument, tableId: string) => {
    if (activeDoc?.id !== chartDoc.id) activateDocument(chartDoc.id);
    const natalId = natalChartDocument(documents, chartDoc)?.id ?? null;
    const rows = [chartDoc.id, natalId].flatMap((rowsDocumentId) =>
      !rowsDocumentId || getCachedGenericTablePayload("positions", rowsDocumentId)
        ? []
        : [loadBottomPaneRows("positions", rowsDocumentId)]);
    if (tableId !== "positions") void loadBottomPaneRows(tableId, chartDoc.id);
    const show = () => openBottomPaneTable(tableId);
    if (rows.length && !useFrameLayoutStore.getState().bottomPaneOpen) void Promise.all(rows).then(show);
    else show();
  }, [activeDoc?.id, activateDocument, documents]);
  // Cmd+J: the document opens on the Speculum, or closes.
  const toggleBottomPane = useCallback((chartDoc: WorkspaceDocument) => {
    const layout = useFrameLayoutStore.getState();
    if (layout.bottomPaneOpen && activeDoc?.id === chartDoc.id) {
      layout.closeBottomPane();
      return;
    }
    openBottomPane(chartDoc, "positions");
  }, [activeDoc?.id, openBottomPane]);

  const handleSelect = useCallback(
    (id: string) => {
      // Snapshot the live cursor once per launcher action. Keeping the changing
      // chart datetime in a ref leaves this callback stable during arrow-key
      // stepping, so retained sidebar chrome does not reconcile every frame.
      const launchDatetime = activeLaunchDatetimeRef.current;
      // Document click → activate.
      const isDoc = documents.some((d) => d.id === id);
      if (isDoc) {
        activateDocument(id);
        return;
      }
      const harmonicPreset = /^harmonic:(harmonic|varga):(\d+(?:\.\d+)?)$/.exec(id);
      if (harmonicPreset) {
        if (!enabledIds.has("harmonic")) return;
        const launchParent = chartLauncherParentForAction(
          "harmonic",
          activeLaunchParent,
          activeRadix,
        );
        if (!launchParent || !launcherIsRuntimeEnabled("harmonic")) return;
        openSupplementaryChild(launchParent.id, "harmonic", {
          binding: {
            retained_state: {
              projection_mode: harmonicPreset[1],
              [harmonicPreset[1] === "varga" ? "varga_number" : "harmonic_number"]:
                Number(harmonicPreset[2]),
            },
          },
        });
        return;
      }
      // Only manifest-enabled launchers dispatch (disabled ones are inert in
      // the sidebar; this guards programmatic calls too).
      if (!enabledIds.has(id)) return;
      // Top actions.
      if (id === "open") {
        void openChartPickerWindow({ mode: "open-radix", title: t("picker.windowTitleOpen") });
        return;
      }
      if (id === "now") {
        openHereNow();
        return;
      }
      if (id === "new") {
        // Chart editor (Personal Data) form — build/save a new chart on the
        // canonical daemon path, then open it as a workspace radix. Clear any
        // edit target so the dialog opens in CREATE mode (defaults seed).
        setEditTarget(null);
        setEditorOpen(true);
        return;
      }
      // Chart launchers need the wx launch parent: the root chart for ordinary
      // derived tabs, or the nearest relationship-composite document.
      // For relationship composites, wx assigns cs.radix to the composite chart
      // itself, so Davison/midpoint launch from that document rather than the
      // original radix tab.
      const launchParent = chartLauncherParentForAction(id, activeLaunchParent, activeRadix);
      if (!launchParent) return;
      // RUNTIME session gate (daemon-owned): the active document's
      // enabledActions encodes has_chart / return availability (BC charts can
      // get solar returns, but not lunar returns) / the composite gate (midpoint composites
      // forbid non-transit children). When the gate names this launcher and
      // it is false, the action is inert for this session — the wx
      // morin._workspace_navigation_state behaviour, not recomputed in TS.
      if (!launcherIsRuntimeEnabled(id)) return;
      // A map layer tab (a chart child of an Astrocart document) keeps its map
      // as the launch context, exactly like the Astrocart tab itself.
      const mapDocumentId = activeDoc?.kind === "astrocart"
        ? activeDoc.id
        : activeMapLayer
          ? activeDoc?.parentDocumentId ?? null
          : null;
      if (id.startsWith("table:")) {
        // Tables / Time Lords sidebar rows — daemon-owned dispatch ids
        // ("table:<tables_service id>") for the embedded generic table child
        // (wx _show_simple_table_in_workspace, morin.py:15898-15915).
        const launchedTableId = id.slice("table:".length);
        if (bottomPaneTableIds.has(launchedTableId) && bottomPaneShows(launchParent, launchedTableId)) {
          openBottomPane(launchParent, launchedTableId);
          return;
        }
        if (
          launchedTableId === "zodiacal_releasing" ||
          launchedTableId === "firdaria" ||
          launchedTableId === "vimshottari" ||
          launchedTableId === "decennials" ||
          launchedTableId === "triplicity_directions" ||
          launchedTableId === "profections_table"
        ) {
          // Time Lords live in the same retained right-pane ontology as the
          // Directions list: the chart stays active, and the pane fetches a
          // daemon-owned collapsible period tree for the chosen table id.
          ensureChartSurfaceForPaneLauncher(launchParent);
          openTimeLordPane({
            documentId: launchParent.id,
            sourceName: launchParent.sourceName,
            tableId: launchedTableId,
          });
          return;
        }
        if (launchedTableId === "eclipses") {
          // A map tab shows the Eclipses list beside the map, like the Astrolabe.
          if (!mapDocumentId) ensureChartSurfaceForPaneLauncher(launchParent);
          openEclipsesPane({ documentId: launchParent.id, sourceName: launchParent.sourceName });
          return;
        }
        if (launchedTableId === "pd_positions") {
          if (launchParent.launcherKind === "pd_in_chart") {
            ensureChartSurfaceForPaneLauncher(launchParent);
            openPdPositionsPane({ documentId: launchParent.id, sourceName: launchParent.sourceName });
          } else {
            if (pdPositionsOpenPendingRef.current) return;
            pdPositionsOpenPendingRef.current = true;
            const finishSnapshotCommand = beginWorkspaceSnapshotCommand();
            void workspaceOpenTable(launchParent.id, launchedTableId)
              .then((result) => {
                if (!result.documentId) throw new Error(t("dirview.pdsInChartNoDocument"));
                useWorkspaceStore.getState().applyWorkspaceOpenResult(result);
                openPdPositionsPane({ documentId: result.documentId, sourceName: launchParent.sourceName });
              })
              .catch((error: unknown) => {
                console.error("[pd-positions-open]", error);
                // Keep the chart visible and expose the retained pane's
                // localized failure state, rather than losing the click.
                openPdPositionsPane({ documentId: launchParent.id, sourceName: launchParent.sourceName });
              })
              .finally(() => {
                pdPositionsOpenPendingRef.current = false;
                finishSnapshotCommand();
              });
          }
          return;
        }
        if (launchedTableId === "synodic_cycles") {
          ensureChartSurfaceForPaneLauncher(launchParent);
          openSynodicCyclesPane({
            documentId: launchParent.id,
            sourceName: launchParent.sourceName,
            focusDatetime: launchDatetime ?? launchParent.displayDatetime ?? null,
          });
          return;
        }
        if (launchedTableId === "aspect_list") {
          ensureChartSurfaceForPaneLauncher(launchParent);
          openAspectListPane({
            documentId: launchParent.id,
            sourceName: launchParent.sourceName,
            focusDatetime: launchDatetime ?? launchParent.displayDatetime ?? null,
          });
          return;
        }
        if (launchedTableId === "calendar") {
          ensureChartSurfaceForPaneLauncher(launchParent);
          openCalendarPane({ documentId: launchParent.id });
          return;
        }
        openTableChild(launchParent.id, launchedTableId);
        return;
      }
      if (id === "synastry") {
        void openChartPickerWindow({
          mode: "synastry-partner",
          title: t("picker.windowTitleSynastryPartner"),
          parentRadixId: launchParent.id,
          excludeNames: [launchParent.sourceName],
        });
        return;
      }
      if (id === "astrocartography") {
        openAstrocartChild(launchParent.id);
        return;
      }
      if (id === "directions") {
        const target = primaryDirectionsTargetForActiveDocument(activeDoc, launchParent);
        // A list opened with its chart takes that chart as cursor and opens on it.
        const openList = (chartId?: string) => {
          if (target.mode === "radix" && !chartId) ensureChartSurfaceForPaneLauncher(launchParent);
          openDirectionsPane({
            documentId: target.doc.id,
            cursorDocumentId: chartId ?? activeDoc?.id ?? launchParent.id,
            sourceName: target.doc.sourceName,
            source: target.doc.fpath ?? launchParent.fpath,
            focusDatetime:
              launchDatetime ?? target.doc.displayDatetime ?? launchParent.displayDatetime,
            initialTab: "primary",
            initialPrimaryMode: target.mode,
          });
        };
        // The PDs-in-Chart chart is the radix's: SR/LR directions stay
        // list-only, and so does a launch over a view of the chart (the
        // Astrolabe, the Graphic Ephemeris): the list opens beside it.
        if (target.mode !== "radix" || !primaryDirectionsMayOpenChart(activeDoc, launchParent)) {
          openList();
          return;
        }
        const openChart = (withList: boolean) => {
          const finishSnapshotCommand = beginWorkspaceSnapshotCommand();
          void workspaceLaunchPdInChart(launchParent.id)
            .then((result) => {
              useWorkspaceStore.getState().applyWorkspaceOpenResult(result);
              const chartId = result.documentId ?? result.activeDocumentId ?? null;
              if (withList && chartId) openList(chartId);
            })
            .catch((err) => console.error("[pd-in-chart-launch]", err))
            .finally(finishSnapshotCommand);
        };
        void fetchPrimaryDirectionsLaunchPredicate()
          .then((predicate) => {
            const mode = normalizeChartListLaunchMode(predicate.mode);
            if (mode === 1) openList();
            if (mode === 0 || mode === 2) openChart(mode === 2);
          })
          .catch((err) => {
            console.error("[primary-directions-launch-predicate]", err);
            openList();
          });
        return;
      }
      if (id === "directions:circumambulation") {
        const target = primaryDirectionsTargetForActiveDocument(activeDoc, launchParent);
        if (target.mode === "radix") ensureChartSurfaceForPaneLauncher(launchParent);
        openDirectionsPane({
          documentId: target.doc.id,
          cursorDocumentId: activeDoc?.id ?? launchParent.id,
          sourceName: target.doc.sourceName,
          source: target.doc.fpath ?? launchParent.fpath,
          focusDatetime:
            launchDatetime ?? target.doc.displayDatetime ?? launchParent.displayDatetime,
          initialTab: "circumambulation",
          initialPrimaryMode: target.mode,
        });
        return;
      }
      if (id === "astrolabe") {
        openAstrolabeChild(launchParent.id);
        return;
      }
      if (id === "astrolog-sphere") {
        openAstrologSphereChild(launchParent.id);
        return;
      }
      if (id === "square-chart") {
        toggleSquareDrawing();
        return;
      }
      if (id === "ephemeris") {
        // Graphic Ephemeris — view-only daemon child (wx
        // _workspace_table_ephemeris, morin.py:16180-16195).
        openEphemerisChild(launchParent.id);
        return;
      }
      if (id === "transits") {
        const chartParentId = mapDocumentId ?? launchParent.id;
        const existingChild = findSupplementaryChildByKind(
          documents,
          chartParentId,
          "transits",
        );
        // A list opened with its transit chart takes that chart as cursor, so
        // closing the chart closes the list. A list-only launch keeps the radix.
        const openList = (chartId?: string) => {
          const focusDatetime =
            existingChild?.displayDatetime ??
            launchDatetime ??
            launchParent.displayDatetime ??
            null;
          openTransitListPane({
            documentId: launchParent.id,
            sourceName: launchParent.sourceName,
            focusDatetime,
            ...(chartId
              ? {
                  followPolicy: sourceLiveFollowPolicy({
                    sourceDocumentId: launchParent.id,
                    cursorDocumentId: chartId,
                    focusDatetime,
                  }),
                }
              : {}),
          });
        };
        const openChart = (withList: boolean) => {
          const finishSnapshotCommand = beginWorkspaceSnapshotCommand();
          void workspaceOpen({
            parentDocumentId: chartParentId,
            featureKind: "transits",
            reuseExisting: true,
          })
            .then((result) => {
              applyImmediateWorkspaceCommandResult(result, result.documentId);
              const chartId = result.documentId ?? result.activeDocumentId ?? null;
              if (withList && chartId) openList(chartId);
            })
            .catch((err) => console.error("[ws-open-transits]", err))
            .finally(finishSnapshotCommand);
        };
        if (mapDocumentId) {
          openChart(false);
          return;
        }
        void fetchProgressionLaunchPredicate()
          .then((predicate) => {
            const mode = normalizeChartListLaunchMode(predicate.mode);
            if (mode === 1) {
              openList();
              return;
            }
            if (mode === 0 && existingChild) openList(existingChild.id);
            openChart(mode === 2);
          })
          .catch((err) => {
            console.error("[transit-launch-predicate]", err);
            openChart(true);
          });
        return;
      }
      if (id === "transit-search") {
        ensureChartSurfaceForPaneLauncher(launchParent);
        openTransitSearchPane({ documentId: launchParent.id });
        return;
      }
      if (id === "planetary-return") {
        // Needs a body choice before opening — pop the
        // body-picker; the bodies come from the daemon manifest action.
        const action = manifest?.groups
          .flatMap((g) => g.actions)
          .find((a) => a.id === "planetary-return");
        const bodies = action?.bodies ?? [];
        if (bodies.length === 0) return;
        setPicker({
          mode: "planetary-return-body",
          parentRadixId: launchParent.id,
          bodies,
        });
        return;
      }
      if (isReturnRelocationKind(id)) {
        openReturnWithSavedLocationMode({
          mode: "revolution-location",
          parentRadixId: launchParent.id,
          kind: id,
        });
        return;
      }
      if (id === "profections") {
        setPicker(null);
        openSupplementaryChild(launchParent.id, "profections");
        return;
      }
      if (supplementaryIds.has(id)) {
        if (mapDocumentId && [
          "secondary-progression", "minor-progression", "tertiary-progression", "solar-arc",
        ].includes(id)) {
          openSupplementaryChild(mapDocumentId, id as SupplementaryKind);
          return;
        }
        const secondaryMethod = progressionDirectionsMethod(id);
        if (secondaryMethod) {
          void fetchProgressionLaunchPredicate()
            .then((predicate) => {
              const mode = normalizeChartListLaunchMode(predicate.mode);
              const existingChild = findSupplementaryChildByKind(
                documents,
                launchParent.id,
                id as SupplementaryKind,
              );
              const openList = (cursorDocumentId: string) =>
                openDirectionsPane({
                  documentId: launchParent.id,
                  cursorDocumentId,
                  sourceName: launchParent.sourceName,
                  source: launchParent.fpath,
                  focusDatetime: launchDatetime ?? launchParent.displayDatetime,
                  initialTab: "secondary",
                  secondaryMethod,
                });
              if (mode === 2) {
                // List and chart together: the list opens on the chart once it
                // exists, with it as cursor, so closing the chart closes the list.
                void openSupplementaryChild(launchParent.id, id as SupplementaryKind).then((result) => {
                  const chartId = result?.documentId ?? result?.activeDocumentId ?? null;
                  if (chartId) openList(chartId);
                });
                return;
              }
              if (mode === 1) {
                ensureChartSurfaceForPaneLauncher(launchParent);
                openList(activeDoc?.id ?? launchParent.id);
              } else if (existingChild) {
                openDirectionsPane({
                  documentId: launchParent.id,
                  cursorDocumentId: existingChild.id,
                  sourceName: launchParent.sourceName,
                  source: launchParent.fpath,
                  focusDatetime:
                    existingChild.symbolicTime?.signifiedDatetime ??
                    existingChild.displayDatetime ??
                    launchDatetime ??
                    launchParent.displayDatetime,
                  initialTab: "secondary",
                  secondaryMethod,
                });
              }
              if (mode === 0) {
                openSupplementaryChild(launchParent.id, id as SupplementaryKind);
              }
            })
            .catch((err) => {
              console.error("[progression-launch-predicate]", err);
              openSupplementaryChild(launchParent.id, id as SupplementaryKind);
            });
          return;
        }
        openSupplementaryChild(launchParent.id, id as SupplementaryKind);
        return;
      }
      // Any other enabled action with no client surface yet: no-op.
    },
    [
      t,
      documents,
      activeDoc,
      activeMapLayer,
      activeLaunchParent,
      activeRadix,
      activateDocument,
      openHereNow,
      openSupplementaryChild,
      openAstrocartChild,
      openTableChild,
      openAstrolabeChild,
      openAstrologSphereChild,
      toggleSquareDrawing,
        openEphemerisChild,
      openTransitSearchPane,
      openTransitListPane,
      openDirectionsPane,
      openTimeLordPane,
      openSynodicCyclesPane,
      openAspectListPane,
      openCalendarPane,
      openEclipsesPane,
      openPdPositionsPane,
      openReturnWithSavedLocationMode,
      ensureChartSurfaceForPaneLauncher,
      bottomPaneTableIds,
      openBottomPane,
      enabledIds,
      supplementaryIds,
      manifest,
      launcherIsRuntimeEnabled,
    ],
  );

  const handleSolarAverageWindowSelect = useCallback(
    (maxBirthday: number, returnKind: "solar" | "lunar") => {
      const launchParent = chartLauncherParentForAction(
        "solar-average",
        activeLaunchParent,
        activeRadix,
      );
      if (!launchParent) return;
      if ("solar-average" in launcherEnabledActions && !launcherEnabledActions["solar-average"]) {
        return;
      }
      openSupplementaryChild(launchParent.id, "solar-average", {
        binding: {
          retained_state: {
            solar_average_max_birthday: maxBirthday,
            return_average_kind: returnKind,
          },
        },
      });
    },
    [activeLaunchParent, activeRadix, launcherEnabledActions, openSupplementaryChild],
  );

  // After the editor saves, open the new chart as a root radix. The save route
  // returns the record index in the target collection, so reopen uses the stable
  // JSONL row instead of a name lookup (names are not unique).
  const handleEditorSaved = useCallback(
    (chartName: string, collectionPath: string, recordIndex: number | null) => {
      const wasEdit = editTarget !== null;
      setEditTarget(null);
      const existing = documents.find(
        (d) =>
          d.kind === "radix" &&
          d.parentDocumentId === null &&
          d.sourceName === chartName &&
          (d.fpath ?? "") === collectionPath,
      );
      const openFresh = () =>
        void workspaceOpen({ sourceName: chartName, source: collectionPath, recordIndex })
          .then((res) => {
            if (res.documentId) void workspaceActivate(res.documentId);
          })
          .catch((err) => console.error("[editor-open]", err));

      if (existing) {
        if (wasEdit) {
          // The record changed but the daemon still holds the radix built from
          // the OLD record. Close it (cascade its re-derivable children) and
          // re-open from the saved collection so it renders the edited data —
          // _load_radix re-reads the file at open time.
          void workspaceClose(existing.id, true)
            .then(openFresh)
            .catch((err) => console.error("[editor-reopen]", err));
        } else {
          activateDocument(existing.id);
        }
        return;
      }
      openFresh();
    },
    [documents, activateDocument, editTarget],
  );

  // Register the synastry-partner picker opener so the radix-wheel context menu
  // can trigger the SAME picker the sidebar uses. Cleared on unmount.
  useEffect(() => {
    setSynastryPartnerRequester((radix) =>
      void openChartPickerWindow({
        mode: "synastry-partner",
        title: t("picker.windowTitleSynastryPartner"),
        parentRadixId: radix.id,
        excludeNames: [radix.sourceName],
      }),
    );
    return () => setSynastryPartnerRequester(null);
  }, [setSynastryPartnerRequester, t]);

  // One chart editor opener: the daemon decides what a document's editor edits
  // (its radix, the tab's own moment, or a new saved event). Notes flush first
  // so the session seed carries the latest note.
  useEffect(() => {
    setChartEditorRequester(({ documentId, intent, session }) => {
      const doc = documents.find((item) => item.id === documentId);
      const targetId = doc?.kind === "astrolabe" && doc.parentDocumentId ? doc.parentDocumentId : documentId;
      const open = (resolved: EditorSession) => {
        const tab = documents.find((item) => item.id === resolved.documentId);
        setEditTarget({
          documentId: targetId,
          intent,
          session: resolved,
          label: tab ? localizedWorkspaceDocumentTitle(tab, t) : undefined,
        });
        setEditorOpen(true);
      };
      if (session) {
        open(session);
        return;
      }
      void flushEditorNotes()
        .then(() => fetchEditorSession(targetId, intent))
        .then(open)
        .catch((err) => {
          setEditTarget({ documentId: targetId, intent, error: String((err as Error).message ?? err) });
          setEditorOpen(true);
        });
    });
    return () => setChartEditorRequester(null);
  }, [setChartEditorRequester, documents, t]);

  // Canonical arrow-key time stepping. The frontend forwards the raw keypress +
  // modifiers; canonical Python (ChartSession._navigate_intrinsically, or the
  // year/cycle stepper for return/progression children) decides the unit — NO
  // unit ladder in JS.
  //
  // Active doc must either be a live chart-session document or a view-only
  // child. Square and a chart-time Astrolabe step a cursor of their
  // own, by their source chart's grammar, never the parent's; Graphic
  // Ephemeris owns both its arrow navigation and Space reset locally.
  const navigateKeyWithModifiers = useCallback(
    (
      key: string,
      modifiers: { shift?: boolean; alt?: boolean } = {},
      stride = 1,
    ) => {
      const activeDoc = activeDocRef.current;
      if (!activeDoc) return;
      // A custom step (3 days) is one move of repeat × stride, never three moves.
      const pressStride = Math.max(1, Math.min(NAVIGATE_MAX_REPEAT, Math.round(stride)));
      const target = navigateTargetForDocument(activeDoc);
      if (!target) return;
      const docId = target.documentId;
      // An Astrocart child displays the retained map. Its ChartSession still
      // owns the cursor, but no wheel snapshot is useful during this step.
      const paintsSnapshot = target.paintsSnapshot &&
        !astrocartLayerDocumentIdsRef.current.has(docId);
      const shift = Boolean(modifiers.shift);
      const alt = Boolean(modifiers.alt);
      const intentAt = perfNow();

      // Open this key's envelope on the leading edge (T1). Space is a barrier,
      // not a burst: it resets the cursor, so it closes every open envelope
      // instead of joining one.
      const envelopeId = isStepEnvelopeKey(key) ? openStepBurst(key) : 0;
      if (envelopeId === 0) {
        closeStepBurst();
      }
      const inputId = recordChartStepInput(
        docId,
        key,
        shift,
        alt,
        paintsSnapshot,
        intentAt,
      );
      const inputIds = inputId == null ? [] : [inputId];

      // Coalesce equal repeatable intents, but retain their full delta. Classical
      // phase jumps (Shift+Up/Down) stay individually ordered because they are
      // event searches rather than a linear calendar displacement.
      if (steppingRef.current) {
        const pending = pendingStepsRef.current;
        const latest = pending.at(-1);
        const repeatable = !(shift && !alt && (key === "up" || key === "down"));
        if (
          repeatable &&
          latest?.documentId === docId &&
          latest.paintsSnapshot === paintsSnapshot &&
          latest?.key === key &&
          latest.shift === shift &&
          latest.alt === alt &&
          latest.stride === pressStride &&
          // Never merge across envelopes: a release and re-press is two
          // presses, and only the closed one may collapse.
          latest.envelopeId === envelopeId
        ) {
          latest.repeat += 1;
          latest.intentTimes.push(intentAt);
          if (inputId != null) latest.inputIds.push(inputId);
        } else {
          pending.push({
            documentId: docId,
            paintsSnapshot,
            key,
            shift,
            alt,
            envelopeId,
            intentAt,
            intentTimes: [intentAt],
            inputIds,
            repeat: 1,
            stride: pressStride,
          });
        }
        return;
      }

      const fire = (
        targetDocId: string,
        paintsSnapshot: boolean,
        k: string,
        shift: boolean,
        alt: boolean,
        stepIntentAt: number,
        repeat: number,
        stepInputIds: number[],
        priorPresentation?: Promise<void>,
      ) => {
        steppingRef.current = true;
        beginStepBurst();
        const stepGeneration = ++stepGenerationRef.current;
        const mapTarget = astrocartLayerDocumentIdsRef.current.has(targetDocId);
        if (mapTarget) {
          window.dispatchEvent(new CustomEvent("aries:chart-step-start", {
            detail: { documentId: targetDocId },
          }));
        }
        let documentCommandGenerationAtRequest: number | null = null;
        let publishedStepSnapshot: ChartRenderSnapshot | null = null;
        let mapStepCursor: { displayDatetime: string | null; tabSuffix: string | null } | null = null;
        // Activation may have queued a first-full-overlay completion for this
        // same document. The step now owns its partial -> full lifecycle, so
        // prevent that older scheduler from starting a competing snapshot GET.
        cancelDeferredFullRefresh(targetDocId);
        // Cancel any queued settle refetch — we are mid-burst again.
        if (settleTimerRef.current != null) {
          clearTimeout(settleTimerRef.current);
          settleTimerRef.current = null;
        }
        if (settleFrameRef.current != null) {
          window.cancelAnimationFrame(settleFrameRef.current);
          settleFrameRef.current = null;
        }
        // A settle GET may already have started when the next key repeat lands.
        // It is now obsolete and must neither contend with nor overwrite the
        // newer step response.
        settleRequestRef.current?.abort();
        settleRequestRef.current = null;
        let requestStartAt: number | null = null;
        // A chart-time Astrolabe on screen: this step answers with its plate
        // (one trip) instead of the source chart's wheel, which nothing paints.
        let astrolabeStep: AstrolabeChartStep | null = null;
        const startNavigationRequest = () => {
          requestStartAt = perfNow();
          documentCommandGenerationAtRequest =
            workspaceDocumentSnapshotCommandGeneration(targetDocId);
          astrolabeStep = mapTarget ? null : chartTimeAstrolabeStep(activeDocRef.current, targetDocId);
          // With an Astrolabe query the daemon answers its plate, never the wheel.
          return workspaceNavigateKey(
            targetDocId,
            k,
            shift,
            alt,
            repeat,
            !mapTarget,
            // The Astrolabe's step paints no wheel: only the surfaces that read
            // its unpainted publication (Inspector, hover flag) are asked.
            mapTarget ? [] : liveSurfaceRequests(targetDocId, { unpainted: astrolabeStep != null }),
            stepDashboardVisible(activeChartRef.current, targetDocId),
            undefined,
            astrolabeStep?.query,
          );
        };
        const navigationRequest = hasPendingWorkspaceDocumentSnapshotCommand(targetDocId)
          ? waitForWorkspaceDocumentSnapshotCommands(targetDocId).then(startNavigationRequest)
          : startNavigationRequest();
        void navigationRequest
          .then(async (res) => {
            const responseAt = perfNow();
            // Start transport as soon as the preceding response is published,
            // then hold only this publication until the preceding snapshot has
            // had a presentation boundary. Requests and frames overlap while
            // daemon mutations and visible snapshots remain strictly ordered.
            await priorPresentation;
            if (
              stepGeneration !== stepGenerationRef.current ||
              documentCommandGenerationAtRequest !==
                workspaceDocumentSnapshotCommandGeneration(targetDocId)
            ) {
              recordChartStepInputsWithoutBoundary(stepInputIds, "superseded");
              astrolabeStep?.settle(undefined, null);
              return;
            }
            astrolabeStep?.settle(
              res.stepped ? res.astrolabe : undefined,
              { documentId: res.documentId, displayDatetime: res.displayDatetime ?? null },
            );
            // PAINT from the POST result — the daemon attached the freshly
            // rendered chart (step_fast overlay mode), so we skip the second
            // snapshot GET entirely. The step_fast frame still repaints live
            // wheel geometry plus moving bodies from this stepped snapshot.
            if (paintsSnapshot && res.stepped && res.snapshot) {
              recordChartPerf("chart-step-intent", {
                docId: targetDocId,
                key: k,
                shift,
                alt,
                repeat: res.appliedSteps ?? repeat,
                intentAt: stepIntentAt,
                inputIds: stepInputIds,
                requestStartAt,
                responseAt,
                daemonNavigateMs: res.stepTiming?.navigateMs,
                daemonLiveSurfacesMs: res.stepTiming?.liveSurfacesMs,
                daemonHandlerMs: res.stepTiming?.handlerMs,
                displayDatetime:
                  res.snapshot.document?.displayDatetime ?? res.snapshot.displayDatetime,
              });
              pushSteppedSnapshot(targetDocId, res.snapshot);
              publishedStepSnapshot = res.snapshot;
            } else {
              recordChartStepInputsWithoutBoundary(
                stepInputIds,
                paintsSnapshot ? "missing-step-snapshot" : "no-canvas-target",
              );
              if (!paintsSnapshot && res.stepped) {
                publishUnpaintedLiveSurfaces(res.snapshot?.liveSurfaces ?? res.liveSurfaces);
              }
            }
            if (res.stepped) {
              noteStepBurstCursor(targetDocId, res.displayDatetime ?? null);
            }
            if (mapTarget && res.stepped) {
              mapStepCursor = {
                displayDatetime: res.displayDatetime,
                tabSuffix: res.tabSuffix ?? null,
              };
              window.dispatchEvent(new CustomEvent("aries:chart-step-published", {
                detail: {
                  documentId: targetDocId,
                  burstOpen: heldStepEnvelopesRef.current.size > 0,
                },
              }));
            }
          })
          .catch((err) => {
            recordChartStepInputsWithoutBoundary(stepInputIds, "command-error");
            astrolabeStep?.settle(undefined, null);
            console.error("[ws-navigate-key]", err);
          })
          .finally(() => {
            if (pendingStepsRef.current.length > 0) {
              // Consume queued input now so its daemon request overlaps the
              // current snapshot's presentation. The promise gates only
              // publication of that response.
              const priorPresentation = new Promise<void>((resolve) => {
                stepQueueFrameRef.current = window.requestAnimationFrame(() => {
                  stepQueueFrameRef.current = null;
                  resolve();
                });
              });
              const pending = pendingStepsRef.current[0];
              if (!pending) {
                stepQueueFrameRef.current = null;
                steppingRef.current = false;
                return;
              }
              // T3a. While THIS INTENT'S OWN key is still held, drain one intent
              // per response so every true moment gets its own frame. Once that
              // envelope has closed the user has already released it, and
              // replaying its backlog frame by frame would keep stepping the
              // wheel after the finger stopped — so the remaining run collapses
              // into one commit. Scoped per envelope, not to "is anything held":
              // a global test let a direction reversal keep the released key
              // replaying while the opposite arrow was down.
              //
              // This folds PAINTS, never transitions: each daemon route applies
              // `repeat` under its own declared fold policy (civil units are
              // fold-safe; supplementary and PD-in-Chart loop one transition at
              // a time).
              const envelopeStillOpen =
                pending.envelopeId !== 0 &&
                heldStepEnvelopesRef.current.get(pending.key) === pending.envelopeId;
              const take = envelopeStillOpen
                ? 1
                : Math.min(pending.repeat, Math.max(1, Math.floor(NAVIGATE_MAX_REPEAT / pending.stride)));
              const pendingIntentTimes = pending.intentTimes.splice(0, take);
              const pendingIntentAt = pendingIntentTimes[0] ?? pending.intentAt;
              const pendingInputIds = pending.inputIds.splice(0, take);
              pending.repeat -= take;
              if (pending.repeat <= 0) {
                pendingStepsRef.current.shift();
              } else {
                pending.intentAt = pending.intentTimes[0] ?? pendingIntentAt;
              }
              fire(
                pending.documentId,
                pending.paintsSnapshot,
                pending.key,
                pending.shift,
                pending.alt,
                pendingIntentAt,
                take * pending.stride,
                pendingInputIds,
                priorPresentation,
              );
              return;
            }
            steppingRef.current = false;
            // Completion edge for every non-wheel surface (T6): released and
            // drained. A key still held keeps the burst open.
            if (heldStepEnvelopesRef.current.size === 0) endStepBurst();
            // Preserve the just-painted step for two presentation boundaries,
            // then ask for full semantic truth. Frame-critical rows already
            // arrived in step_fast; retained term/signal slots stay visible
            // until the authoritative settle swaps them atomically.
            //
            // T1/T6: this runs ONCE per burst, gated on the close edge — never
            // on a quiet-window timer. If the key is still held, the settle
            // trigger is parked and the close edge fires it.
            if (!paintsSnapshot && !mapTarget) {
              return;
            }
            if (
              documentCommandGenerationAtRequest !==
              workspaceDocumentSnapshotCommandGeneration(targetDocId)
            ) {
              return;
            }
            const armSettle = () => {
              if (settleFrameRef.current != null) {
                window.cancelAnimationFrame(settleFrameRef.current);
              }
              if (settleTimerRef.current != null) {
                clearTimeout(settleTimerRef.current);
                settleTimerRef.current = null;
              }
              settleFrameRef.current = window.requestAnimationFrame(() => {
                settleFrameRef.current = window.requestAnimationFrame(() => {
                  settleFrameRef.current = null;
                  if (
                    stepGeneration !== stepGenerationRef.current ||
                    documentCommandGenerationAtRequest !==
                      workspaceDocumentSnapshotCommandGeneration(targetDocId) ||
                    steppingRef.current ||
                    pendingStepsRef.current.length > 0 ||
                    heldStepEnvelopesRef.current.size > 0
                  ) return;
                  if (mapTarget) {
                    if (mapStepCursor) {
                      useDaemonWorkspaceStore.getState().commitMapStepCursor(
                        targetDocId,
                        mapStepCursor.displayDatetime,
                        mapStepCursor.tabSuffix,
                      );
                    }
                    window.dispatchEvent(new CustomEvent("aries:chart-step-settle", {
                      detail: { documentId: targetDocId },
                    }));
                    return;
                  }
                  const controller = new AbortController();
                  settleRequestRef.current = controller;
                  recordChartPerf("chart-step-settle-start", {
                    docId: targetDocId,
                    generation: stepGeneration,
                    trigger: "burst-close",
                  });
                  void fetchDocumentSnapshot(targetDocId, controller.signal)
                    .then((fetchedSnapshot) => {
                      if (
                        controller.signal.aborted ||
                        stepGeneration !== stepGenerationRef.current ||
                        steppingRef.current ||
                        pendingStepsRef.current.length > 0
                      ) return;
                      const houseVisibility = retainedHouseVisibility();
                      const snapshot = houseVisibility === null ? fetchedSnapshot
                        : withHouseVisibility(fetchedSnapshot, houseVisibility);
                      // H can replace a painted step with its display projection
                      // while this completion is in flight. Reuse only the exact
                      // current object from the same immutable semantic frame.
                      const current = useDaemonWorkspaceStore.getState().steppedSnapshot;
                      const visibleStep = publishedStepSnapshot && current?.docId === targetDocId
                        && current.snapshot.primaryChart.planets === publishedStepSnapshot.primaryChart.planets
                        && current.snapshot.primaryChart.houses === publishedStepSnapshot.primaryChart.houses
                        ? current.snapshot : publishedStepSnapshot;
                      const paintedPublishedStep = wasDocumentSnapshotPainted(
                        targetDocId,
                        visibleStep,
                      );
                      const overlayOnly = canReusePaintedDocumentCanvas(
                        targetDocId,
                        visibleStep,
                        snapshot,
                      );
                      if (!overlayOnly) {
                        recordChartPerf("chart-step-settle-recovery", {
                          docId: targetDocId,
                          generation: stepGeneration,
                          hadPublishedStep: publishedStepSnapshot !== null,
                          hadPaintedStep: paintedPublishedStep,
                        });
                      }
                      pushSteppedSnapshot(
                        targetDocId,
                        overlayOnly
                          ? {
                              ...snapshot,
                              settleOverlayOnly: true,
                              renderInvalidation: {
                                geometry: false,
                                dynamic: false,
                                outerLabel: false,
                                deferredOuterLabel: false,
                              },
                            }
                          : snapshot,
                      );
                    })
                    .catch((err) => {
                      if (isAbortError(err, controller.signal)) return;
                      if (recoverUnknownDocumentSnapshot(err)) return;
                      console.error("[ws-navigate-settle]", err);
                    })
                    .finally(() => {
                      if (settleRequestRef.current === controller) {
                        settleRequestRef.current = null;
                      }
                    });
                });
              });
            };
            if (heldStepEnvelopesRef.current.size > 0) {
              // A key is still held. Park the trigger — the close edge owns it,
              // so exactly one settle runs per burst no matter how many
              // responses land while the finger is down.
              armSettleRef.current = armSettle;
              return;
            }
            armSettleRef.current = null;
            armSettle();
          });
      };

      fire(docId, paintsSnapshot, key, shift, alt, intentAt, pressStride, inputIds);
    },
    [pushSteppedSnapshot, closeStepBurst, openStepBurst],
  );
  const routeNavigationKey = useCallback(
    (
      key: string,
      modifiers: {
        shift?: boolean;
        alt?: boolean;
        ctrl?: boolean;
        meta?: boolean;
      } = {},
      stride = 1,
    ) => {
      const activeDocument = activeDocRef.current;
      if (
        activeDocument?.kind === "ephemeris" &&
        // Shift steps a day on left/right (month without it).
        (!modifiers.shift || key === "left" || key === "right") &&
        !modifiers.alt &&
        !modifiers.ctrl &&
        !modifiers.meta &&
        (isStepEnvelopeKey(key) || key === "space")
      ) {
        const handled = navigateGraphicEphemeris(
          activeDocument.id,
          key as GraphicEphemerisNavigationKey,
          { shift: modifiers.shift },
        );
        if (!handled) {
          console.warn(
            `[graphic-ephemeris-navigation] navigator unavailable for ${activeDocument.id}`,
          );
        }
        return;
      }
      if (
        activeDocument?.kind === "astrolabe" &&
        !astrolabeFollowsChartTime(activeDocument.id) &&
        !modifiers.ctrl &&
        !modifiers.meta &&
        (isStepEnvelopeKey(key) || key === "space")
      ) {
        navigateAstrolabe(activeDocument.id, key as AstrolabeNavigationKey, {
          shift: modifiers.shift,
          alt: modifiers.alt,
        });
        return;
      }
      if (
        activeDocument &&
        !modifiers.ctrl &&
        !modifiers.meta &&
        navigatePdList(activeDocument.id, key, {
          shift: modifiers.shift,
          alt: modifiers.alt,
        })
      ) {
        return;
      }
      navigateKeyWithModifiers(key, {
        shift: modifiers.shift,
        alt: modifiers.alt,
      }, stride);
    },
    [navigateKeyWithModifiers],
  );
  // The bar's options from its right-click menu (step sizes, shown units,
  // date and time) are daemon display options. A change shows at once from
  // `pendingNavbar` and gives way to the daemon's copy when the newest patch
  // has landed, so the bar never waits on a round trip.
  const daemonDisplay = nativeQuickOptions?.display;
  const [pendingNavbar, setPendingNavbar] = useState<{ options: NavbarOptions; seq: number } | null>(null);
  const navbarOptions = useMemo<NavbarOptions>(
    () => pendingNavbar?.options ?? {
      counts: daemonDisplay?.navbar_step_counts ?? {},
      units: daemonDisplay?.navbar_units ?? {},
      showDate: daemonDisplay?.navbar_show_date === true,
    },
    [daemonDisplay?.navbar_show_date, daemonDisplay?.navbar_step_counts, daemonDisplay?.navbar_units, pendingNavbar],
  );
  const navbarOptionsRef = useRef<NavbarOptions>(navbarOptions);
  const navbarSeqRef = useRef(0);
  useEffect(() => {
    navbarOptionsRef.current = navbarOptions;
  }, [navbarOptions]);
  const changeNavbarOptions = useCallback((patch: NavbarOptionsPatch) => {
    const current = navbarOptionsRef.current;
    const next: NavbarOptions = {
      counts: patch.counts ?? current.counts,
      units: patch.units ?? current.units,
      showDate: patch.showDate ?? current.showDate,
    };
    const display: Record<string, unknown> = {};
    if (JSON.stringify(next.counts) !== JSON.stringify(current.counts)) display.navbar_step_counts = next.counts;
    if (JSON.stringify(next.units) !== JSON.stringify(current.units)) display.navbar_units = next.units;
    if (next.showDate !== current.showDate) display.navbar_show_date = next.showDate;
    if (Object.keys(display).length === 0) return;
    navbarOptionsRef.current = next;
    const seq = ++navbarSeqRef.current;
    setPendingNavbar({ options: next, seq });
    const origin = `${NATIVE_OPTIONS_ORIGIN_PREFIX}${++nativeOptionOriginSeqRef.current}`;
    ownOptionOriginsRef.current.add(origin);
    void patchOptions({ display }, undefined, origin)
      .then((result) => handleOptionsPatched(result))
      .catch((err: unknown) => {
        ownOptionOriginsRef.current.delete(origin);
        console.error("[navbar-options]", err);
      })
      .finally(() => {
        // Only the newest patch hands the bar back to the daemon's copy.
        setPendingNavbar((pending) => (pending?.seq === seq ? null : pending));
      });
  }, [handleOptionsPatched]);
  // A unit's key steps by that unit's custom size too, so the key and the
  // bar's arrows always agree (one move of the whole size).
  const navigateKey = useCallback(
    (key: string, event: KeyboardEvent) => {
      const activeDocument = navigationDocRef.current;
      const unit = activeDocument && !event.ctrlKey && !event.metaKey
        ? navigationStepUnitForKey({
          chartVisualMode: activeDocument.chartVisualMode,
          launcherKind: activeDocument.launcherKind,
          compoundKind: activeDocument.compoundKind,
          kind: activeDocument.kind,
          supplementaryFeatureKind: activeDocument.supplementaryFeatureKind,
        }, key, { shift: event.shiftKey, alt: event.altKey })
        : null;
      routeNavigationKey(key, {
        shift: event.shiftKey,
        alt: event.altKey,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
      }, unit ? navbarOptionsRef.current.counts[unit] ?? 1 : 1);
    },
    [routeNavigationKey],
  );
  const releaseNavigationHint = useCallback(
    (key: GraphicEphemerisStepKey) => {
      // Chart buttons share the keyboard burst envelope; Graphic Ephemeris has
      // its own held-key state. Both releases are idempotent, so closing both
      // also remains correct if the active document changes mid-pointer burst.
      releaseStepKey(key);
      const activeDocument = activeDocRef.current;
      if (activeDocument?.kind === "ephemeris") {
        releaseGraphicEphemerisNavigation(activeDocument.id, key);
      }
    },
    [releaseStepKey],
  );

  // Drop any pending settle refetch on unmount.
  useEffect(
    () => () => {
      setChartStepBurstActive(false);
      endStepBurst();
      if (settleTimerRef.current != null) clearTimeout(settleTimerRef.current);
      if (stepQueueFrameRef.current != null) {
        window.cancelAnimationFrame(stepQueueFrameRef.current);
      }
      if (settleFrameRef.current != null) {
        window.cancelAnimationFrame(settleFrameRef.current);
      }
      settleRequestRef.current?.abort();
    },
    [],
  );

  // allowAlt: true — the shortcut hook drops alt-modified keys by default, but
  // alt+arrow is a canonical unit (minute). Modifiers are forwarded verbatim.
  // ignoreRepeat: false so hold-to-step repeats while the key is held.
  const arrowOpts = { allowAlt: true, ignoreRepeat: false } as const;
  useDesignTunerShortcut();
  useShortcut("arrowleft", "chart", (event) => navigateKey("left", event), arrowOpts);
  useShortcut("arrowright", "chart", (event) => navigateKey("right", event), arrowOpts);
  useShortcut("arrowup", "chart", (event) => navigateKey("up", event), arrowOpts);
  useShortcut("arrowdown", "chart", (event) => navigateKey("down", event), arrowOpts);
  useShortcut(" ", "chart", (event) => navigateKey("space", event));
  useShortcut("escape", "any", closeTransientWorkspaceUI, { allowTextInput: true });
  useShortcut("?", "any", () => {
    revealKeyHints({ manual: true });
  });

  const toggleComparisonView = useCallback(() => {
    const activeDoc = activeDocRef.current;
    if (!activeDoc) return;
    if (!isChartBearingDocumentKind(activeDoc.kind)) return;
    const docId = activeDoc.id;
    const snapshot = activeChartRef.current;
    const viewSide = snapshot?.sideBySide?.enabled ? snapshot.viewSide : undefined;
    void runWorkspaceDocumentSnapshotCommand(docId, () => workspaceToggleComparison(docId, undefined, viewSide))
      .then(({ result, isLatest }) => {
        if (isLatest) applyImmediateWorkspaceCommandResult(result, docId);
      })
      .catch((err) => console.error("[ws-toggle-comparison]", err));
  }, []);

  // TAB — toggle comparison (biwheel) <-> singleton view. Wx-free twin of
  // keyboard_layers TAB -> frame.toggleComparisonView (keyboard_layers.py:123).
  // The daemon flips cs.view_mode and returns a FULL re-rendered snapshot (the
  // toggle adds/removes an entire ring); paint from the POST result. View-only
  // docs have no ChartSession, so skip them — same guard as navigateKey.
  // Singleton (radix-only) charts have no comparison to toggle: there Tab
  // switches the local dashboard layout over the same daemon-owned data.
  // Shift+Tab switches the dashboard on every chart that has one (biwheels,
  // composite and Davison too); there plain Tab keeps toggling the comparison.
  // The snapshot says which applies (chart_dashboard.dashboard_kind). Those
  // charts keep their own choice (pair_dashboard, off until switched on once),
  // so the radix dashboard never opens them in the dashboard.
  const dashboardPreparationRef = useRef<Promise<void> | null>(null);
  const toggleTabView = useCallback((event?: KeyboardEvent) => {
    // On the Graphic Ephemeris, Tab shows or hides the radix layer.
    const activeDoc = activeDocRef.current;
    if (activeDoc?.kind === "ephemeris") {
      toggleGraphicEphemerisRadix(activeDoc.id);
      return;
    }
    const dashboard = activeChartRef.current?.dashboard;
    const kind = dashboard?.eligible ? dashboard.kind ?? "radix" : null;
    if (event?.shiftKey ? !kind : kind !== "radix") {
      if (!event?.shiftKey) toggleComparisonView();
      return;
    }
    if (!dashboard) return;
    const pair = kind !== "radix";
    useFrameLayoutStore.getState().toggleDashboardView(dashboard.enabled, pair);
    if (!frameDashboardView(useFrameLayoutStore.getState(), dashboard) || dashboardPreparationRef.current) return;
    // Prepare daemon-owned module data once. Subsequent view changes only redraw.
    if (!dashboard.enabled) {
      dashboardPreparationRef.current = patchOptions({ display: pair ? { pair_dashboard: true } : { chart_dashboard: true } })
        .then((next) => handleOptionsPatched(next))
        .catch((err) => console.error("[ws-toggle-dashboard]", err))
        .finally(() => { dashboardPreparationRef.current = null; });
      return;
    }
    // Steps taken while the view was hidden left the module data out (before a
    // full snapshot replaced them): fetch the current frame's data once.
    const docId = activeChartRef.current?.document?.documentId;
    if (dashboard.dataOmitted && docId) {
      dashboardPreparationRef.current = fetchDocumentSnapshot(docId)
        .then((snapshot) => {
          // A newer step (now with the dashboard showing) supersedes this.
          if (steppingRef.current || !activeChartRef.current?.dashboard?.dataOmitted) return;
          pushSteppedSnapshot(docId, snapshot);
        })
        .catch((err) => console.error("[ws-toggle-dashboard]", err))
        .finally(() => { dashboardPreparationRef.current = null; });
    }
  }, [handleOptionsPatched, pushSteppedSnapshot, toggleComparisonView]);
  useShortcut("tab", "chart", toggleTabView);

  // View menu: name what Tab does here, grey what it cannot (lib/view-menu-keys).
  const activeDashboardView = useFrameLayoutStore((state) => frameDashboardView(state, activeChart?.dashboard));
  const viewKeys = viewKeyState({
    documentKind: activeDoc?.kind,
    dashboard: activeChart?.dashboard,
    tabAction: activeChart?.tabAction,
    dashboardView: activeDashboardView,
  });
  const viewTabLabel = tfMenu(viewKeys.tab.labelKey, viewKeys.tab.labelKey);
  const viewDashboardLabel = tfMenu("view.dashboard", "Dashboard");
  useEffect(() => {
    // Put the Tab row back (or take it out) first, then name and gate it: a
    // hidden row would miss its new label.
    void (async () => {
      await resolveShellHost().syncViewTabVisible(viewKeys.tab.visible).catch(() => undefined);
      await resolveShellHost().syncViewDashboardAccelerator(viewKeys.dashboard.accelerator).catch(() => undefined);
      await syncShellMenuLabels([
        { id: VIEW_TAB_COMMAND, label: viewTabLabel },
        { id: VIEW_DASHBOARD_COMMAND, label: viewDashboardLabel },
      ]);
      await syncShellMenuEnablement([
        { id: VIEW_TAB_COMMAND, enabled: viewKeys.tab.enabled },
        { id: VIEW_DASHBOARD_COMMAND, enabled: viewKeys.dashboard.enabled },
      ]);
      await syncShellMenuChecked([{ id: VIEW_DASHBOARD_COMMAND, checked: viewKeys.dashboard.checked }]);
    })();
  }, [viewTabLabel, viewDashboardLabel, viewKeys.tab.visible, viewKeys.tab.enabled, viewKeys.dashboard.enabled, viewKeys.dashboard.checked, viewKeys.dashboard.accelerator, locale]);

  // File > Exit (desktop without a native menu bar) runs the same quit
  // preflight as closing the window; the handler is declared further down.
  const quitRequestRef = useRef<() => void>(() => {});
  const dispatchManifestCommand = useCallback(
    (command: AriesMenuCommand) => {
      if (command === APP_EXIT_COMMAND) {
        quitRequestRef.current();
        return;
      }
      if (command === REPORT_BUG_COMMAND) {
        setBugReportOpen(true);
        return;
      }
      // Windows Help menu support tools (browser-menu-bar withDesktopSupport).
      if (command === SUPPORT_DIAGNOSTICS_COMMAND) {
        useSupportDiagnosticsStore.getState().setDiagnosticsOpen(true);
        return;
      }
      if (command === SUPPORT_OPEN_LOGS_COMMAND) {
        void openLogsFolder().catch((error) => console.error("[open-logs-folder]", error));
        return;
      }
      // Recent Charts entries are runtime-built native items, not manifest
      // rows — resolve through the daemon reopen door before the manifest
      // gate (wx onRecentChartMenu, morin.py:15740-15744).
      if (command.startsWith("menu.recent-charts.entry:")) {
        const index = Number(command.slice("menu.recent-charts.entry:".length));
        const item = recentChartsRef.current[index];
        if (!item) return;
        void openRecentChart({
          id: item.id,
          path: item.path,
          chartId: item.chartId,
          label: item.label,
        })
          .catch((err) => {
            // Stale entries were already removed daemon-side (wx FileHistory
            // removal, morin.py:15710-15714); surface the detail and re-sync.
            console.error("[recent-charts-open]", err);
            refreshRecentChartsMenu();
          });
        return;
      }
      // Corpus Packs submenu — daemon-generated check items (one per installed
      // pack). Toggling flips the global active-pack filter via the SAME door
      // the wx inspector pack strip uses (_on_pack_toggled,
      // workspace_shell.py:2558 -> /api/corpus/packs/active), persists daemon-
      // side, then re-syncs the native check state from the returned filter.
      // Handled before the runtime gate because pack toggles are chart-
      // independent (the filter is global, like the wx inspector strip).
      if (command.startsWith("corpus.pack:")) {
        const packId = command.slice("corpus.pack:".length);
        if (!packId) return;
        // Read the live filter to know which way to flip, then persist the
        // toggle and bump the sync tick so the native checks re-pull daemon
        // truth (the active filter, not the click order — wx collapses an
        // all-on set back to None, workspace_shell.py:2490).
        void fetchCorpusPacks()
          .then((payload) => {
            const current = payload.packs.find((pack) => pack.id === packId);
            const nextActive = current ? !current.active : true;
            return setCorpusPackActive(packId, nextActive);
          })
          .then(() => {
            setCorpusPackSyncTick((tick) => tick + 1);
            // Bump packsVersion so the lens picker re-pulls its (pack-gated)
            // discipline/theme catalog AND the active alerts re-evaluate —
            // unison with the title-bar Corpus Packs toggle.
            useWorkspaceStore.getState().bumpPacksVersion();
          })
          .catch((err) => console.error("[corpus-pack-toggle]", err));
        return;
      }
      if (command.startsWith(QUICK_OPTIONS_PREFIX)) {
        // A chart-scoped option greyed by the daemon gate (birth time
        // unknown) never writes the global option, from a menu or a key.
        if (launcherEnabledActions[command] === false) return;
        runNativeQuickOptionCommand(command);
        return;
      }
      if (command === "toggle-presentation-cursor") {
        runNativeQuickOptionCommand(command);
        return;
      }
      if (!commandIsRuntimeEnabled(command)) return;
      if (command === "toggle-speculum-pane") {
        if (bottomPaneShows(activeLaunchParent, "positions")) toggleBottomPane(activeLaunchParent);
        return;
      }
      if (command === "toggle-events") {
        toggleChartEventsPane(activeDocRef.current, activeLaunchParent, activateDocument);
        return;
      }
      if (command === "toggle-list") {
        useWorkspaceStore.getState().toggleList();
        return;
      }
      if (command === "toggle-notes") {
        const documentId = activeDocRef.current?.id;
        toggleWorkspaceNotes(documentId ? { opener: document.activeElement, documentId } : undefined);
        return;
      }
      if (command === "open-style-lab") {
        openStyleLab();
        return;
      }
      if (command === "export-poster") {
        usePosterExportStore.getState().request();
        return;
      }
      if (command === "toggle-inspector") {
        // Everywhere (maps and the ephemeris too), I hides the sidebar or shows it as it was.
        toggleWorkspaceInspector();
        return;
      }
      if (command === "menu.data") {
        if (activeRadix && activeDoc) requestChartEditor({ documentId: activeDoc.id });
        return;
      }
      if (command === "relocate") {
        if (hasActiveChart) setRelocateOpen(true);
        return;
      }
      if (command === "menu.import.charts") {
        setImportDrawerOpen(true);
        return;
      }
      // View > Tab / Dashboard: the same handlers as the keys (lib/view-menu-keys).
      if (command === VIEW_TAB_COMMAND) {
        const doc = activeDocRef.current;
        if (doc?.kind === "astrolabe") {
          window.dispatchEvent(new CustomEvent(ASTROLABE_NEXT_PROJECTION_EVENT, { detail: { documentId: doc.id } }));
        }
        else toggleTabView();
        return;
      }
      if (command === VIEW_DASHBOARD_COMMAND) {
        toggleTabView({ shiftKey: true } as KeyboardEvent);
        return;
      }
      if (command === "menu.view.edit-sidebar") {
        useFrameLayoutStore.getState().setSidebarOpen(true);
        useSidebarVisibilityStore.getState().setEditing(true);
        return;
      }
      // Charts > Elections / Horary theme picks — wx _on_election_theme /
      // _on_horary_theme (morin.py:18910-18915, 18946-18951): picking the
      // already-active theme toggles the lens OFF; otherwise the lens is set
      // (horary themes seed the catalog's default significator context,
      // morin.py:18992) and, with no chart open, the here-and-now fallback
      // door supplies one (morin.py:19057-19114, 19005-19029).
      if (command.startsWith("elections:") || command.startsWith("horary:")) {
        const sep = command.indexOf(":");
        const discipline = command.slice(0, sep);
        const theme = command.slice(sep + 1);
        const store = useWorkspaceStore.getState();
        const lens = store.inspectorLens;
        if (lens && lens.discipline === discipline && lens.theme === theme) {
          store.setInspectorLens(null);
          return;
        }
        void corpusDisciplinesCached()
          .then((catalog) => {
            const themeRow = catalog.disciplines
              .find((d) => d.slug === discipline)
              ?.themes.find((t) => t.label === theme);
            store.setInspectorLens({
              discipline,
              theme,
              context: themeRow?.defaultContext ?? undefined,
            });
          })
          .catch((err) => {
            console.error("[lens-dispatch]", err);
            store.setInspectorLens({ discipline, theme });
          })
          .finally(() => {
            if (!hasActiveRadix) openLensHereNow(discipline, theme);
          });
        return;
      }
      const importKindByCommand: Record<string, ImportKind> = {
        "menu.import.hor-folder": "hor_folder",
        "menu.import.jsonl": "jsonl",
        "menu.import.sfcht": "sfcht",
        "menu.import.aaf": "aaf",
      };
      const importKind = importKindByCommand[command];
      if (importKind) {
        runImportKind(importKind);
        return;
      }
      if (command === "menu.import.aaf-paste") {
        setPasteImportKind("aaf");
        return;
      }
      if (SAVE_CHART_COMMANDS.has(command)) {
        // File > Save Horoscope / Save As (DEF-007). Save targets the active
        // chart-bearing document. Root radix docs can silently upsert into
        // their bound collection; unbound charts ask for a name and collection.
        // Saved children update their own record just like saved root charts.
        const target = chartSaveTarget(activeDoc, activeRadix);
        if (!target) return;
        const openPicker = () =>
          setSavePicker({
            documentId: target.id,
            chartName: chartSaveName(target, tf("home.untitled", "Untitled")),
            currentCollectionPath: target.fpath ?? null,
          });
        if (command === "menu.save.as" || !target.fpath) {
          openPicker();
          return;
        }
        // ⌘S: silent in-place upsert into the bound collection; if unbound,
        // fall through to the picker.
        void runChartSaveAfterLensMirror(
          target.id,
          () => ioSaveChart({ documentId: target.id }),
        )
          .then((result) => applyImmediateWorkspaceCommandResult(result, target.id))
          .catch((err) => {
            if (String(err).includes("no file binding")) {
              openPicker();
              return;
            }
            console.error("[io-save]", err);
          });
        return;
      }
      if (command === "menu.export" || command === "menu.copy-chart-png") {
        const host = resolveShellHost();
        if (activeDoc?.kind === "table" && activeDoc.tableId) {
          if (command === "menu.copy-chart-png") return;
          void exportTableDocument(activeDoc, tf)
            .catch((err) => console.error("[export-table]", err));
          return;
        }
        const currentActiveChart = activeChartRef.current;
        // View documents register their own retained renderer under the view
        // document id even though useActiveDocumentChart resolves their parent
        // wheel for runtime/menu context.
        const documentId = activeDoc?.id ?? currentActiveChart?.document?.documentId;
        if (!documentId) return;
        const renderProfileWheelFallback = (request: ChartExportRenderRequest) => {
          if (
            !currentActiveChart
            || currentActiveChart.document?.documentId !== documentId
          ) {
            throw new Error("visible chart renderer unavailable");
          }
          const aspectState = aspectViewState(useWorkspaceStore.getState(), activeDoc?.id);
          return renderChartSurfaceExport(
            withDashboardView(currentActiveChart, frameDashboardView(useFrameLayoutStore.getState(), currentActiveChart.dashboard)),
            useThemeStore.getState().theme,
            {
              width: Math.max(1, document.documentElement.clientWidth),
              height: Math.max(1, document.documentElement.clientHeight),
            },
            request,
            {
              selectedBody: aspectState.selectedAspectBody,
              hideAll: aspectState.hideAllAspects,
              minorOnly: aspectState.minorOnlyAspects,
            },
            undefined,
            t,
          );
        };
        const renderExport = async (
          kind: "pdf" | "png",
          output: ChartExportRenderRequest["output"] = "base64",
        ) => {
          const request: ChartExportRenderRequest = kind === "png"
            ? {
                kind,
                watermarkLabel: nativeQuickOptions?.export.pngWatermarkText || tf("chartExport.watermark", "aries.sh"),
                watermarkStyle: nativeQuickOptions?.export.pngWatermarkStyle ?? "kosugi",
                output,
                clipboard: command === "menu.copy-chart-png",
                colorMode: nativeQuickOptions?.export.pngChartAppearance ?? "screen",
                rasterPreset: "clean",
                pageFormat: nativeQuickOptions?.export.pngPageFormat ?? "A4",
                includeOverlays: nativeQuickOptions?.export.pngIncludeOverlays ?? true,
                dignityHighlights:
                  nativeQuickOptions?.dignities.dignitylabelcolors ?? false,
                individualBodyColors:
                  nativeQuickOptions?.colors.useplanetcolors ?? false,
              }
            : await fetchOptions().then((opts) => ({
                kind,
                watermarkLabel: opts.export.pngWatermarkText || tf("chartExport.watermark", "aries.sh"),
                watermarkStyle: opts.export.pngWatermarkStyle,
                output,
                colorMode: opts.export.pdfChartColorMode,
                rasterPreset: opts.export.pdfChartRasterPreset,
                pageFormat: opts.export.pdfPageFormat,
                includeOverlays: opts.export.pdfIncludeOverlays,
                dignityHighlights: opts.dignities.dignitylabelcolors,
                individualBodyColors: opts.colors.useplanetcolors,
              }));
          // The PDF page the pixels were painted for travels with them.
          const pageFormat = request.kind === "pdf" && (request.pageFormat === "A4" || request.pageFormat === "A3")
            ? request.pageFormat
            : undefined;
          try {
            return { ...await renderRegisteredChartExport(documentId, request), pageFormat };
          } catch (err) {
            if (!String(err).includes("visible chart renderer unavailable")) throw err;
            return { ...await renderProfileWheelFallback(request), pageFormat };
          }
        };
        const requireBase64 = (rendered: Awaited<ReturnType<typeof renderExport>>) => {
          if (!rendered.pngBase64) {
            throw new Error("chart export did not return encoded PNG data");
          }
          return {
            pngBase64: rendered.pngBase64,
            width: rendered.width,
            height: rendered.height,
            pageFormat: rendered.pageFormat,
            pageOrientation: rendered.pageOrientation,
          };
        };
        if (command === "menu.copy-chart-png") {
          return renderExport("png", "bytes")
            .then((rendered) => {
              if (!rendered.pngBytes) {
                throw new Error("chart copy did not return PNG bytes");
              }
              return host.copyImage(rendered.pngBytes, "image/png");
            })
            .then(() => true)
            .catch((err) => {
              console.error("[copy-chart-png]", err);
              return false;
            });
        }
        if (!host.capabilities.nativeFileDialogs) {
          void renderExport("pdf")
            .then((rendered) => exportRenderedChartBytes({
              kind: "pdf",
              filename: `${exportBaseName(activeDoc)}.pdf`,
              documentId,
              title: exportBaseName(activeDoc),
              ...requireBase64(rendered),
            }))
            .then((result) =>
              host.downloadBytes(
                result.filename,
                decodeBase64Bytes(result.dataBase64),
                result.mimeType,
              ),
            )
            .catch((err) => console.error("[export-chart]", err));
          return;
        }
        void selectNativeExportPath(activeDoc, tf)
          .then((path) => {
            if (!path) return null;
            const kind = exportKindFromPath(path) === "png" ? "png" : "pdf";
            return renderExport(kind)
              .then((rendered) => exportRenderedChart({
                kind,
                path,
                documentId,
                title: exportBaseName(activeDoc),
                ...requireBase64(rendered),
              }));
          })
          .catch((err) => console.error("[export-chart]", err));
        return;
      }
      if (command === "menu.startup.set") {
        void setCurrentAsStartupChart()
          .then(() => fetchStartupRestoreState())
          .catch((err) => console.error("[startup-set]", err));
        return;
      }
      if (command === "menu.startup.clear") {
        void clearStartupChart().catch((err) => console.error("[startup-clear]", err));
        return;
      }
      if (command === "menu.restore-open-charts") {
        void fetchStartupRestoreState()
          .then((state) => setRestoreOpenCharts(!state.restoreOpenCharts.enabled))
          .catch((err) => console.error("[restore-open-toggle]", err));
        return;
      }
      const registeredTab = settingsTabForCommand(command) ?? manifest?.settingsRegistry?.tabs.find((tab) =>
        tab.menuCommands.includes(command),
      )?.id;
      const settingsTab = registeredTab && isSettingsTabId(registeredTab)
        ? registeredTab
        : null;
      if (settingsTab) {
        openSettings(settingsTab);
        return;
      }
      if (command === "workspace.close-active") {
        if (activeDoc) closeDocument(activeDoc.id);
        return;
      }
      if (command === "cycle-secondary-view") {
        if (activeDoc) {
          supersedePendingStepSettle();
          cycleSecondaryView().catch((err) => console.error("[cycle-secondary]", err));
        }
        return;
      }
      if (command === "ascensional-view" || command === "menu.chart.mundane" || command === "menu.view.mundane") {
        // Option+A and Charts > Alternative Charts > Terrestrial chart flip
        // the active chart's terrestrial (ascensional) coordinate view in
        // place — the chart context-menu checkbox, not a new sub-chart.
        const snapshot = activeChartRef.current;
        const documentId = snapshot?.document?.documentId;
        if (!snapshot || !documentId) return;
        const next =
          snapshot.document?.chartPresentation?.coordinateMode === "ascensional"
            ? "zodiacal"
            : "ascensional";
        supersedePendingStepSettle();
        void runWorkspaceDocumentSnapshotCommand(documentId, () => executeWorkspaceContextMenuAction(
          "workspace.set_chart_presentation", {documentId, patch: {coordinateMode: next}},
        )).then(({result, isLatest}) => {
          if (isLatest && result.snapshot) useDaemonWorkspaceStore.getState().pushCommandSnapshot(documentId, result.snapshot as unknown as ChartRenderSnapshot);
        }).catch((err) => console.error("[ascensional-view]", err));
        return;
      }
      if (
        activeDoc?.kind === "astrolabe" &&
        dispatchAstrolabeDisplayCommand(activeDoc.id, command)
      ) return;
      if (command === "toggle-houses") {
        const snapshot = activeChartRef.current;
        if (snapshot) toggleRetainedHouseVisibility(snapshot);
        else void toggleHouses().catch((err) => console.error("[toggle-houses]", err));
        return;
      }
      if (command === "toggle-aspects") {
        // A and an empty-band chart click operate the same transient wheel
        // gate. One input can therefore always undo the other without changing
        // the persisted Appearance > Aspects preference or rebuilding a chart.
        // Restore snapshots left hidden by the former persisted A shortcut so
        // the first press after this fix is reversible too.
        if (activeChartRef.current?.primaryChart.options.showAspects === false) {
          clearAspectSelection();
          supersedePendingStepSettle();
          const documentId = activeChartRef.current.document?.documentId;
          if (documentId) void runWorkspaceDocumentSnapshotCommand(documentId, () => executeWorkspaceContextMenuAction(
            "workspace.set_chart_presentation", {documentId, patch: {displayOverrides: {drawAspects: true}}},
          )).then(({result, isLatest}) => {
            if (isLatest && result.snapshot) useDaemonWorkspaceStore.getState().pushCommandSnapshot(documentId, result.snapshot as unknown as ChartRenderSnapshot);
          }).catch((err) => console.error("[toggle-aspects-restore]", err));
          return;
        }
        toggleHideAllAspects();
        return;
      }
      if (command === "toggle-minor-aspects") {
        const aspectState = aspectViewState(useWorkspaceStore.getState(), activeDoc?.id);
        if (aspectState.hideAllAspects) {
          // A remains the comparison/transit master. M adds or removes only an
          // inner-wheel minor exception; ensure the daemon's minor set is
          // available before revealing it.
          if (aspectState.minorOnlyAspects) {
            toggleMinorOnlyAspects();
            return;
          }
          if (activeChartRef.current?.primaryChart.options.showMinorAspects) {
            toggleMinorOnlyAspects();
            return;
          }
          supersedePendingStepSettle();
          void toggleMinorAspects()
            .then((result) => {
              const current = useWorkspaceStore.getState();
              const view = aspectViewState(current, activeDoc?.id);
              if (
                result.minorAspects &&
                view.hideAllAspects &&
                !view.minorOnlyAspects
              ) {
                current.toggleMinorOnlyAspects(activeDoc?.id);
              }
            })
            .catch((err) => console.error("[toggle-minor-aspects]", err));
          return;
        }
        // Preserve the selected body; its minor filter is independent of the
        // global aspect vector and is resolved by the daemon.
        const snapshot = activeChartRef.current;
        const exclusive = Boolean(aspectState.selectedAspectBody && (
          snapshot?.clickAspectFlags?.exclusiveOnClick
          ?? snapshot?.primaryChart.clickAspectFlags?.exclusiveOnClick
        ));
        supersedePendingStepSettle();
        void toggleMinorAspects(undefined, exclusive).catch((err) => console.error("[toggle-minor-aspects]", err));
        return;
      }
      const tableId = TABLE_ID_BY_MENU_COMMAND[command];
      if (tableId) {
        // Tables menu → embedded generic table child (wx
        // _show_simple_table_in_workspace, morin.py:15898-15915). The daemon
        // builds rows from the live parent chart; workspace-content renders
        // kind:"table" via GenericTableView. ZR routes through handleSelect's
        // dedicated right-pane launcher instead.
        if (tableId === "zodiacal_releasing") {
          handleSelect("table:zodiacal_releasing");
          return;
        }
        if (tableId === "firdaria") {
          handleSelect("table:firdaria");
          return;
        }
        if (tableId === "decennials") {
          handleSelect("table:decennials");
          return;
        }
        if (tableId === "triplicity_directions") {
          handleSelect("table:triplicity_directions");
          return;
        }
        if (tableId === "profections_table") {
          handleSelect("table:profections_table");
          return;
        }
        if (tableId === "eclipses") {
          handleSelect("table:eclipses");
          return;
        }
        if (tableId === "circumambulation") {
          // Circumambulation is a Directions-companion pane tab, not a generic
          // table child — route to the same launcher the sidebar uses.
          handleSelect("directions:circumambulation");
          return;
        }
        const launchParent = findChartLaunchParent(documents, activeDoc?.id ?? null);
        if (bottomPaneTableIds.has(tableId) && bottomPaneShows(launchParent, tableId)) {
          openBottomPane(launchParent, tableId);
          return;
        }
        if (launchParent) openTableChild(launchParent.id, tableId);
        return;
      }
      if (command === "menu.table.surveil-studies") {
        // wx onSurveilStudies (morin.py:1702-1834) — the studies manager dialog.
        // The mark/clear actions live on the chart context menu; this menu item
        // opens the management dialog (retained chrome, surveil-store flag).
        openSurveilStudiesDialog();
        return;
      }
      if (command === "menu.app.settings") {
        // Aries > Settings… (Cmd+,): reopen the retained window on its last tab.
        openSettings();
        return;
      }
      if (command === "menu.help.about") {
        // wx onAbout (morin.py) — the About dialog (aboutdlg.AboutDialog).
        openAboutDialog();
        return;
      }
      if (command === "menu.help.features") {
        openFeatureCatalogPane();
        return;
      }
      if (command === "menu.help.walkthrough") {
        useUraniaTourStore.getState().start();
        return;
      }
      if (command === "menu.help.help") {
        openHelpPane();
        return;
      }
      if (command === "menu.help.find-setting") {
        openSettings(undefined, true);
        return;
      }
      if (command === "menu.help.license") {
        openLicenseDialog();
        return;
      }
      if (command.startsWith("planetary-return:")) {
        const planetType = Number(command.split(":")[1]);
        const launchParent = chartLauncherParentForAction(
          "planetary-return",
          findChartLaunchParent(documents, activeDoc?.id ?? null),
          activeRadix,
        );
        if (
          launchParent &&
          Number.isFinite(planetType)
        ) {
          const body = planetaryBodyByType(manifest, planetType);
          openReturnWithSavedLocationMode({
            mode: "revolution-location",
            parentRadixId: launchParent.id,
            kind: "planetary-return",
            planetType,
            planetLabel: body?.label,
          });
        }
        return;
      }
      // Alternative-chart check items (Charts > Alternative Charts) are
      // native-menu-only commands — NOT sidebar launchers — so handleSelect's
      // enabledIds guard would reject them. Dispatch directly (commandIsRuntime-
      // Enabled above already gated on an active chart). Square flips the
      // active chart's drawing in place.
      if (command === "menu.chart.square" || command === "menu.view.square") {
        toggleSquareDrawing();
        return;
      }
      handleSelect(command);
    },
    [
      activeDoc,
      activateDocument,
      activeLaunchParent,
      bottomPaneTableIds,
      openBottomPane,
      toggleBottomPane,
      activeRadix,
      clearAspectSelection,
      closeDocument,
      commandIsRuntimeEnabled,
      documents,
      handleSelect,
      hasActiveChart,
      hasActiveRadix,
      launcherEnabledActions,
      manifest,
      nativeQuickOptions,
      openAboutDialog,
      openFeatureCatalogPane,
      openHelpPane,
      openLicenseDialog,
      openLensHereNow,
        openReturnWithSavedLocationMode,
      openSettings,
      openStyleLab,
      toggleSquareDrawing,
      openSurveilStudiesDialog,
      openTableChild,
      refreshRecentChartsMenu,
      requestChartEditor,
      runImportKind,
      runNativeQuickOptionCommand,
      t,
      tf,
      toggleHideAllAspects,
      toggleMinorOnlyAspects,
      toggleTabView,
      supersedePendingStepSettle,
    ],
  );

  // Live shortcut rows with commandId dispatch from manifest.shortcuts, so the
  // overlay truth and key bindings cannot diverge. Reference-only/deferred rows
  // remain bound:false and do not register here.
  useManifestShortcutDispatch(manifest, dispatchManifestCommand, commandIsRuntimeEnabled);
  useInPageMenuAccelerators(manifest, dispatchManifestCommand, commandIsRuntimeEnabled);
  useBrowserHistoryKeyGuard();

  useShortcut("r", "any", (event) => {
    if (event.ctrlKey || event.metaKey) openHereNow();
  }, { allowMeta: true, allowCtrl: true });
  // Cycle secondary view (Ctrl+G / Cmd+G) — menu morin.py:14367, handler
  // onCycleNatalSecondaryRing morin.py:1001. The daemon advances the radix
  // secondary-view overlay (options.showfixstars cycle) and broadcasts
  // options.changed, which re-renders open charts; this handler only fires the
  // intent. No-op when no chart is active (matches the desktop splash/horoscope
  // guard, morin.py:979).
  useShortcut("g", "any", (event) => {
    if ((event.ctrlKey || event.metaKey) && activeDoc) {
      supersedePendingStepSettle();
      cycleSecondaryView().catch((err) => console.error("[cycle-secondary]", err));
    }
  }, { allowMeta: true, allowCtrl: true });

  // Native window caption — the wx handleCaption twin (morin.py:21496):
  // horary main-frame titles use "Name • Horary • date", while sidebar tabs
  // keep "Name (date)" through activeDoc.tabSuffix.
  useEffect(() => {
    let suffix = "";
    const liveTitleSuffix = activeMapLayer ? null : activeChart?.document?.titleSuffix ?? null;
    if (activeDoc?.isHorary) {
      suffix = liveTitleSuffix
        ? ` • ${liveTitleSuffix}`
        : activeDoc.tabSuffix
          ? ` (${activeDoc.tabSuffix})`
          : "";
    } else if (liveTitleSuffix || activeDoc?.tabSuffix) {
      suffix = ` • ${liveTitleSuffix ?? activeDoc?.tabSuffix}`;
    }
    const title = activeDoc
      ? `${localizedWorkspaceDocumentTitle(activeDoc, t)}${activeDoc.dirty ? " *" : ""}${suffix} — Aries`
      : "Aries";
    let cancelled = false;
    void resolveShellHost()
      .setWindowTitle(title, () => !cancelled)
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeChart?.document?.titleSuffix, activeDoc, activeMapLayer, t]);

  // App-quit notes flush (DEF-003; wx onExit _flush_notes_if_dirty,
  // morin.py:15638-15645). The notes pane debounce-saves; on quit we force any
  // dirty sidecar buffer (saved or scratch .md, never the chart file) to write
  // now and wait for the in-flight writes before tearing the daemon down.
  const flushDirtyNotes = useCallback(async () => {
    const awaitFlush: Promise<unknown>[] = [];
    window.dispatchEvent(
      new CustomEvent("aries://flush-notes", { detail: { awaitFlush } }),
    );
    if (awaitFlush.length > 0) {
      await Promise.allSettled(awaitFlush);
    }
  }, []);

  const flushQuitPersistence = useCallback(async () => {
    const results = await Promise.allSettled([
      flushDirtyNotes(),
      flushSidebarListPreferenceWrites(),
    ]);
    for (const result of results) {
      if (result.status === "rejected") {
        console.error("[quit-persistence]", result.reason);
      }
    }
  }, [flushDirtyNotes]);

  // App-quit guard entry (wx onClose, morin.py:15615). The native shell holds
  // the close and emits aries://quit-requested; we run quit-preflight and, if any
  // BOUND+DIRTY radix needs confirmation, raise the Save/Discard/Cancel modal.
  // Nothing dirty (or preflight failed) → flush notes and retained-list
  // preferences, then confirm quit straight through (UNBOUND charts
  // auto-persist daemon-side, never prompted).
  const handleQuitRequested = useCallback(async () => {
    let result;
    try {
      result = await quitPreflight();
    } catch (err) {
      console.error("[quit-preflight]", err);
      await flushQuitPersistence();
      await confirmQuit();
      return;
    }
    if (result.needsPrompt && result.prompts.length > 0) {
      setQuitPrompt({ prompts: result.prompts, busy: false });
      return;
    }
    await flushQuitPersistence();
    await confirmQuit();
  }, [flushQuitPersistence]);
  useEffect(() => {
    quitRequestRef.current = () => void handleQuitRequested();
  }, [handleQuitRequested]);

  // Save → write each bound+dirty radix into its bound collection (reuse the
  // shipped POST /api/io/save; in-place save never forks), flush quit
  // persistence, then confirm quit (wx _do_save per dirty session,
  // morin.py:12141, 12146-12172).
  const handleQuitSave = useCallback(async () => {
    const prompts = quitPrompt?.prompts ?? [];
    setQuitPrompt((prev) => (prev ? { ...prev, busy: true } : prev));
    try {
      for (const prompt of prompts) {
        // Bound docs (preflight only lists bound+dirty) upsert in place; if a
        // doc somehow lacks a binding the daemon raises and we surface it
        // rather than silently dropping the save.
        await runChartSaveAfterLensMirror(
          prompt.documentId,
          () => ioSaveChart({ documentId: prompt.documentId }),
        );
      }
      await flushQuitPersistence();
    } catch (err) {
      console.error("[quit-save]", err);
      setQuitPrompt((prev) => (prev ? { ...prev, busy: false } : prev));
      return;
    }
    setQuitPrompt(null);
    await confirmQuit();
  }, [flushQuitPersistence, quitPrompt]);

  // Discard → flush notes and retained-list preferences (sidecar lifecycle is
  // decoupled from the chart Record; notes are never discarded by discarding
  // chart edits), then confirm quit (wx "No", morin.py:12143).
  const handleQuitDiscard = useCallback(async () => {
    setQuitPrompt((prev) => (prev ? { ...prev, busy: true } : prev));
    await flushQuitPersistence();
    setQuitPrompt(null);
    await confirmQuit();
  }, [flushQuitPersistence]);

  // Cancel → abort the quit, leave everything open (wx onClose early return,
  // morin.py:15616-15617). Native close was already prevented; not calling
  // confirm_quit leaves the window alive.
  const handleQuitCancel = useCallback(() => {
    setQuitPrompt(null);
  }, []);

  useEffect(() => {
    let unlisten: (() => void) | null = null;
    let cancelled = false;
    void resolveShellHost()
      .listenQuitRequested(() => {
        void handleQuitRequested();
      })
      .then((stop) => {
        if (cancelled) {
          safeShellUnlisten(stop);
          return;
        }
        unlisten = stop;
      })
      .catch(() => {
        // Hosts without native quit events can ignore this listener.
      });
    return () => {
      cancelled = true;
      safeShellUnlisten(unlisten);
    };
  }, [handleQuitRequested]);

  const browserDirtySignature = useMemo(
    () => documents.map((doc) => `${doc.id}:${doc.dirty ? 1 : 0}`).join("|"),
    [documents],
  );
  useEffect(() => {
    const hasDirtyDocuments = () => documents.some((doc) => doc.dirty);
    return resolveShellHost().installBeforeUnloadGuard(hasDirtyDocuments);
  }, [browserDirtySignature, documents]);

  const activeHarmonicProjectionMode = activeDoc?.supplementaryFeatureKind === "harmonic"
    ? harmonicProjectionModeFromBinding(activeChart?.document?.binding)
    : null;
  const activeDocPdListNavigation = usePdListOwnsNavigation(activeDoc?.id);
  const activeHarmonicNumber = activeHarmonicProjectionMode === "varga"
    ? vargaNumberFromBinding(activeChart?.document?.binding) ?? 9
    : activeHarmonicProjectionMode === "harmonic"
      ? harmonicNumberFromBinding(activeChart?.document?.binding) ?? 9
      : null;
  const activeHarmonicDocumentId = activeDoc?.id;
  const activeHarmonicFeatureKind = activeDoc?.supplementaryFeatureKind;
  const handleHarmonicNumberChange = useCallback((harmonicNumber: number) => {
    const documentId = activeHarmonicDocumentId;
    if (!documentId || activeHarmonicFeatureKind !== "harmonic") return;
    const projectionMode = activeHarmonicProjectionMode;
    if (!projectionMode) return;
    void runWorkspaceDocumentSnapshotCommand(
      documentId,
      () => executeWorkspaceContextMenuAction("workspace.set_harmonic_number", {
        documentId,
        projectionMode,
        harmonicNumber,
      }),
    )
      .then(({ result, isLatest }) => {
        if (!isLatest) return;
        const snapshot = result.snapshot as ChartRenderSnapshot | undefined;
        if (snapshot) pushCommandSnapshot(documentId, snapshot);
      })
      .catch((err) => console.error("[harmonic-number]", err));
  }, [
    activeHarmonicDocumentId,
    activeHarmonicFeatureKind,
    activeHarmonicProjectionMode,
    pushCommandSnapshot,
  ]);
  const harmonicNavbarVisible = activeHarmonicNumber != null;
  const relationshipNavbarVisible =
    activeDoc?.compoundKind === "synastry" ||
    activeDoc?.compoundKind === "composite_from_synastry";
  const activeRelationshipDocumentId = activeDoc?.id;
  const handleRelationshipModeChange = useCallback((
    variant: "midpoint" | "davison" | "synastry",
  ) => {
    if (!activeRelationshipDocumentId) return;
    const finishSnapshotCommand = beginWorkspaceSnapshotCommand();
    void workspaceSynastryComposite(activeRelationshipDocumentId, variant)
      .then((result) => {
        if (result.snapshot) {
          pushCommandSnapshot(activeRelationshipDocumentId, result.snapshot);
        }
      })
      .catch((err) => console.error("[relationship-navbar]", err))
      .finally(finishSnapshotCommand);
  }, [activeRelationshipDocumentId, pushCommandSnapshot]);
  const activeMapCursorDatetime =
    activeDoc?.displayDatetime ??
    activeChart?.document?.symbolicTime?.signifiedDatetime ??
    activeChart?.document?.displayDatetime ??
    activeChart?.displayDatetime ??
    activeDoc?.symbolicTime?.signifiedDatetime;
  // The navbar date reads the stepped snapshot first, so it follows a burst.
  // (An Astrolabe's tab carries no moment: its navbar reads its own cursor
  // from its step answers, workspace-content useAstrolabeChartInputs.)
  const activeChartCursorDatetime =
    activeChart?.document?.displayDatetime ??
    activeChart?.displayDatetime ??
    (activeDoc?.kind === "astrolabe" ? undefined : activeDoc?.displayDatetime);
  const titleDateConvention = nativeQuickOptions?.display.dateconvention ?? "current";
  // Double-clicking the title's date retypes the chart's moment: the same
  // field, parser and step path as the chevron bar. The title always shows the
  // real time cursor; for a progression, Solar Arc or PD chart that is the
  // signified date, which Spotlight current sets directly.
  const titleCursorDatetime =
    activeChart?.document?.symbolicTime?.signifiedDatetime ?? activeChartCursorDatetime;
  // A Graphic Ephemeris has no chart cursor: the title bar supplies its
  // reading-line date, typed text goes to Spotlight current (its camera).
  const titleMomentIsEphemeris = activeDoc?.kind === "ephemeris";
  const titleChartMoment = useMemo<ChartMomentControls | null>(
    () => titleCursorDatetime || titleMomentIsEphemeris
      ? {
        cursorIso: titleCursorDatetime,
        dateConvention: titleDateConvention,
        onSetMoment: setChartMomentTyped,
        onStep: routeNavigationKey,
        onStepEnd: releaseNavigationHint,
      }
      : null,
    [titleCursorDatetime, titleMomentIsEphemeris, releaseNavigationHint, routeNavigationKey, setChartMomentTyped, titleDateConvention],
  );
  const chartNavbar: ModeHintRailProps = {
    visible:
      harmonicNavbarVisible ||
      relationshipNavbarVisible ||
      // Like the manual "?" reveal, the walkthrough shows it even when key
      // hints are turned off in Settings; releasing the step hides it again.
      tourHoldsNavigationBar ||
      (keyHintsVisible &&
        (CHART_UPPER_NAVIGATION_BAR_ENABLED || keyHintsPlacement !== "top")),
    held: tourHoldsNavigationBar,
    // Chart navigation is a single, predictable rail below the chart across
    // timed, harmonic, synastry, and composite surfaces.
    placement: "bottom",
    revealToken: keyHintsRevealToken,
    autoHideMs: harmonicNavbarVisible || relationshipNavbarVisible ? 0 : KEY_HINT_VISIBLE_MS,
    overlay: false,
    hasChart: activeChartPresent || activeDoc?.kind === "ephemeris" || activeDoc?.kind === "astrolabe",
    hasComparisonChart: activeChartHasComparison,
    parentDocumentId: activeDoc?.parentDocumentId,
    comparisonSourceName: activeChartComparisonName,
    viewMode: activeChartViewMode,
    chartVisualMode: navigationDoc?.chartVisualMode,
    // A radix whose PD list owns the arrows steps PD time: show those keys.
    launcherKind: activeDocPdListNavigation ? "pd_in_chart" : navigationDoc?.launcherKind,
    compoundKind: navigationDoc?.compoundKind,
    compositeVariant: navigationDoc?.compositeVariant,
    kind: navigationDoc?.kind,
    supplementaryFeatureKind: navigationDoc?.supplementaryFeatureKind,
    harmonicNumber: activeHarmonicNumber,
    harmonicProjectionMode: activeHarmonicProjectionMode,
    chartCursorDatetime: activeChartCursorDatetime,
    navbarStepCounts: navbarOptions.counts,
    navbarUnits: navbarOptions.units,
    navbarShowDate: navbarOptions.showDate,
    onNavbarChange: changeNavbarOptions,
    dateConvention: nativeQuickOptions?.display.dateconvention ?? "current",
    ...(activeMapLayer ? {
      cursorDatetime: activeMapCursorDatetime,
      onSetCursorMoment: setAstrocartCursorMoment,
      onSetCursorNow: setAstrocartCursorNow,
      onResetCursor: () => routeNavigationKey("space"),
    } : {}),
    onToggleComparison: toggleComparisonView,
    onSwitchRelationshipMode: handleRelationshipModeChange,
    onHintInteraction: renewKeyHints,
    onNavigateHint: routeNavigationKey,
    onNavigateHintEnd: releaseNavigationHint,
    onSetChartMoment: setChartMomentTyped,
    onResetNavigation: () => routeNavigationKey("space"),
    onHarmonicNumberChange: handleHarmonicNumberChange,
  };

  return (
    <ThemeProvider mainWindow>
      <>
        <LicenseStartupController />
        <VanillaModeController />
        <TypefaceTunerHost />
        <ShellMenuListener onCommand={dispatchManifestCommand} />
        <WorkspaceFrame
          chart={activeChart}
          activeDocument={activeDoc}
          manifest={sidebarManifest}
          documents={documents}
          onSelect={handleSelect}
          onCloseDocument={closeDocument}
          onReorder={reorderSibling}
          onSolarAverageWindowSelect={handleSolarAverageWindowSelect}
          harmonicChartMode={nativeQuickOptions?.quickCharts.harmonic_chart_mode ?? "harmonic"}
          onOpenSettings={openSettings}
          onMenuCommand={dispatchManifestCommand}
          isMenuCommandEnabled={commandIsRuntimeEnabled}
          recentCharts={recentChartsMenuItems}
          onRevealKeyHints={
            keyHintsAllowed && keyHintsAutoAllowed ? revealKeyHintsAtEdge : undefined
          }
          dateConvention={coerceDateConvention(nativeQuickOptions?.display.dateconvention)}
          chartMoment={titleChartMoment}
        >
          <ActiveDocumentSurface
            dateConvention={coerceDateConvention(nativeQuickOptions?.display.dateconvention)}
            doc={activeDoc}
            chart={activeChart}
            navbar={chartNavbar}
            onOpenSettings={openSettings}
          />
        </WorkspaceFrame>
        <AmbientSpotlight
          key={spotlight.version}
          open={spotlight.open}
          initialText={spotlight.initialText}
          onOpenChange={setSpotlightOpen}
          onCommit={handleSpotlightCommit}
        />
        {relocateOpen ? (
          <RelocateDialog open={relocateOpen} onOpenChange={setRelocateOpen} onRelocate={relocateChart} />
        ) : null}
        <SettingsWindowBridge onOptionsPatched={handleOptionsPatched}
          onSemanticProfileSelect={selectSemanticProfileFromSettings}
          onSemanticProfilesCommitted={publishSemanticProfilesFromSettings} />
        {settingsMounted ? (
          <SettingsDialog
            open={settingsOpen}
            onOpenChange={setSettingsOpen}
            initialTab={settingsTabIntent.tab}
            tabRequestGeneration={settingsTabIntent.generation}
            focusSearch={settingsTabIntent.focusSearch}
            onOptionsPatched={handleOptionsPatched}
            onSemanticProfileSelect={selectSemanticProfileFromSettings}
            onSemanticProfilesCommitted={publishSemanticProfilesFromSettings}
            getSemanticProfileRevision={semanticProfileSelectionRevision}
          />
        ) : null}
        <BrowserChartPicker />
        <ImportResultDialog
          result={importResult}
          onClose={() => setImportResult(null)}
        />
        <ImportChartsDrawer
          open={importDrawerOpen}
          onOpenChange={setImportDrawerOpen}
          onImport={runImportKind}
          onBackupLibrary={() => {
            setImportDrawerOpen(false);
            runLibraryBackup();
          }}
          onPasteImport={(kind) => {
            setImportDrawerOpen(false);
            setPasteImportKind(kind);
          }}
        />
        <PasteImportDialog
          kind={pasteImportKind}
          onOpenChange={(open) => {
            if (!open) setPasteImportKind(null);
          }}
          onImported={(summary) => setImportResult({ summary, error: null })}
          onError={(error) => setImportResult({ summary: null, error })}
        />
        {editorOpen || editorMounted ? (
          <ChartEditorDialog
            open={editorOpen}
            onOpenChange={(open) => {
              setEditorOpen(open);
              if (!open) setEditTarget(null);
            }}
            onSaved={handleEditorSaved}
            editTarget={editTarget}
          />
        ) : null}
        <PlanetaryReturnBodyDialog
          open={picker?.mode === "planetary-return-body"}
          bodies={picker?.mode === "planetary-return-body" ? picker.bodies : []}
          onPick={(body) => {
            if (picker?.mode !== "planetary-return-body") return;
            openReturnWithSavedLocationMode({
              mode: "revolution-location",
              parentRadixId: picker.parentRadixId,
              kind: "planetary-return",
              when: picker.when,
              planetType: body.planetType,
              planetLabel: body.label,
            });
          }}
          onOpenChange={(open) => {
            if (!open) setPicker(null);
          }}
        />
        <RevolutionLocationDialog
          key={
            picker?.mode === "revolution-location"
              ? `${picker.parentRadixId}:${picker.kind}:${picker.planetType ?? ""}`
              : "revolution-location-closed"
          }
          request={picker?.mode === "revolution-location" ? picker : null}
          onOpen={(request, binding) => {
            openSupplementaryChild(request.parentRadixId, request.kind, {
              planetType: request.planetType ?? null,
              binding,
              when: request.when ?? null,
            });
            setPicker(null);
          }}
          onOpenChange={(open) => {
            if (!open) setPicker(null);
          }}
        />
        <PosterExportHost activeDoc={activeDoc} activeChart={activeChart} />
        {savePicker !== null ? (
          <SaveToCollectionDialog
            key={savePicker ? `save:${savePicker.documentId}:${savePicker.chartName}` : "save-closed"}
            open={savePicker !== null}
            initialName={savePicker?.chartName ?? ""}
            currentCollectionPath={savePicker?.currentCollectionPath ?? null}
            onConfirm={(name, collection) => {
              const target = savePicker;
              setSavePicker(null);
              if (!target) return;
              void runChartSaveAfterLensMirror(
                target.documentId,
                async () => {
                  await flushDirtyNotes();
                  return ioSaveChart({ documentId: target.documentId, collection, name });
                },
              )
                .then((result) => applyImmediateWorkspaceCommandResult(result, target.documentId))
                .catch((err) => console.error("[io-save]", err));
            }}
            onOpenChange={(open) => {
              if (!open) setSavePicker(null);
            }}
          />
        ) : null}
        <DiscardCloseDialog
          pending={pendingClose}
          onCancel={() => setPendingClose(null)}
          onConfirm={() => {
            if (pendingClose) void closeDocumentCommand(pendingClose.docId);
            setPendingClose(null);
          }}
        />
        <QuitConfirmDialog
          prompt={quitPrompt}
          onSave={() => void handleQuitSave()}
          onDiscard={() => void handleQuitDiscard()}
          onCancel={handleQuitCancel}
        />
        {surveilStudiesDialogOpen ? <SurveilStudiesDialog /> : null}
        {aboutDialogOpen ? <AboutDialog /> : null}
        {licenseDialogOpen ? <LicenseDialog /> : null}
        {bugReportOpen ? <BugReportDialog onClose={() => setBugReportOpen(false)} /> : null}
        {supportDiagnosticsOpen ? <SupportDiagnosticsDialog /> : null}
        <DaemonStartupFailureDialog />
      </>
    </ThemeProvider>
  );
}

function progressionDirectionsMethod(id: string): "secondary" | "minor" | "tertiary" | null {
  if (id === "secondary-progression") return "secondary";
  if (id === "minor-progression") return "minor";
  if (id === "tertiary-progression") return "tertiary";
  return null;
}

/**
 * Planetary-return body picker. The desktop's Revolutions menu offers a
 * discrete Mercury/Venus/Mars/Jupiter/Saturn Return; the daemon ships that body
 * list on the planetary-return manifest action. Picking a body opens the
 * planetary-return child for that body's planet_type (threaded through
 * /api/workspace/open). A compact menu, not a chart-list picker.
 */
function PlanetaryReturnBodyDialog({
  open,
  bodies,
  onPick,
  onOpenChange,
}: {
  open: boolean;
  bodies: PlanetaryReturnBody[];
  onPick: (body: PlanetaryReturnBody) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent size="compact">
        <DialogHeader>
          <DialogTitle>{t("home.planetaryReturnTitle")}</DialogTitle>
          <DialogDescription>{t("home.planetaryReturnDescription")}</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1">
          {bodies.map((body) => (
            <Button
              key={body.planetType}
              variant="ghost"
              className="justify-start"
              onClick={() => onPick(body)}
            >
              {body.label}
            </Button>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}

function RevolutionLocationDialog({
  request,
  onOpen,
  onOpenChange,
}: {
  request: RevolutionLocationRequest | null;
  onOpen: (
    request: RevolutionLocationRequest,
    binding: SupplementaryBindingPayload,
  ) => void;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const [locationMode, setLocationMode] = useState<"birthplace" | "relocated">("birthplace");
  const [query, setQuery] = useState("");
  const [candidates, setCandidates] = useState<PlaceCandidate[] | null>(null);
  const [selected, setSelected] = useState<PlaceCandidate | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(() => {
    const q = query.trim();
    if (q.length < 3) {
      setError(t("home.searchMinChars"));
      return;
    }
    setBusy(true);
    setError(null);
    setCandidates(null);
    resolvePlace(q)
      .then((rows) => {
        if (rows.length === 0) {
          setError(t("home.noMatchingPlace"));
          return;
        }
        setCandidates(rows);
        if (rows.length === 1) {
          setSelected(rows[0]);
          setQuery(rows[0].label || rows[0].name);
        }
      })
      .catch((err) => setError(err instanceof Error ? err.message : String(err)))
      .finally(() => setBusy(false));
  }, [query, t]);

  const openDisabled = !request || (locationMode === "relocated" && selected === null);
  const title = request
    ? request.kind === "solar-revolution"
      ? t("home.solarRevolutionTitle")
      : request.kind === "lunar-revolution"
        ? t("home.lunarRevolutionTitle")
        : request.planetLabel
          ? t("home.namedReturnTitle", { planetLabel: request.planetLabel })
          : t("home.planetaryReturnTitle")
    : t("home.returnTitle");

  return (
    <Dialog open={request !== null} onOpenChange={onOpenChange}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3 text-[length:var(--aries-font-size-small)]">
          <div className="grid grid-cols-2 gap-1 rounded border border-border/60 p-1">
            <button
              type="button"
              onClick={() => setLocationMode("birthplace")}
              className={
                "rounded px-2 py-1.5 text-left " +
                (locationMode === "birthplace"
                  ? "bg-foreground/85 text-background"
                  : "text-foreground/75 hover:bg-muted")
              }
            >
              {t("home.birthplace")}
            </button>
            <button
              type="button"
              onClick={() => setLocationMode("relocated")}
              className={
                "rounded px-2 py-1.5 text-left " +
                (locationMode === "relocated"
                  ? "bg-foreground/85 text-background"
                  : "text-foreground/75 hover:bg-muted")
              }
            >
              {t("home.relocate")}
            </button>
          </div>
          {locationMode === "relocated" ? (
            <form
              className="grid gap-2"
              onSubmit={(event) => {
                event.preventDefault();
                search();
              }}
            >
              <div className="flex gap-2">
                <input
                  data-aries-control-appearance="local"
                  value={query}
                  onChange={(event) => {
                    setQuery(event.currentTarget.value);
                    setSelected(null);
                  }}
                  placeholder={t("home.searchCityPlaceholder")}
                  className="min-w-0 flex-1 rounded-[var(--aries-radius-control-compact)] border border-border/60 bg-transparent px-[var(--aries-control-padding-x-compact)] py-[var(--aries-control-padding-y)] text-foreground outline-none focus:border-border"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded border border-border/60 px-3 py-1 text-foreground/85 disabled:opacity-50"
                >
                  {busy ? "..." : t("home.search")}
                </button>
              </div>
              {error ? <div className="text-[length:var(--aries-font-size-small)] text-foreground/55">{error}</div> : null}
              {candidates && candidates.length > 0 ? (
                <div className="max-h-40 overflow-y-auto rounded border border-border/50">
                  {candidates.map((candidate, index) => {
                    const active = selected === candidate;
                    return (
                      <button
                        key={`${candidate.label}-${candidate.countryCode}-${index}`}
                        type="button"
                        onClick={() => {
                          setSelected(candidate);
                          setQuery(candidate.label || candidate.name);
                        }}
                        className={
                          "flex w-full items-center justify-between gap-3 border-b border-border/40 px-2 py-1.5 text-left last:border-b-0 hover:bg-muted " +
                          (active ? "bg-muted" : "")
                        }
                      >
                        <span className="min-w-0 truncate text-foreground/90">
                          {candidate.label}
                        </span>
                        <span className="shrink-0 truncate text-[length:var(--aries-font-size-small)] text-foreground/50">
                          {candidate.countryName}
                        </span>
                      </button>
                    );
                  })}
                </div>
              ) : null}
              {selected ? (
                <div className="truncate text-[length:var(--aries-font-size-small)] text-foreground/60">
                  {selected.name} - GMT {selected.plus ? "+" : "-"}
                  {selected.zoneHour}:{String(selected.zoneMin).padStart(2, "0")}
                </div>
              ) : null}
            </form>
          ) : null}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            {t("home.cancel")}
          </Button>
          <Button
            disabled={openDisabled}
            onClick={() => {
              if (!request) return;
              onOpen(
                request,
                locationMode === "relocated" && selected
                  ? returnBindingFromCandidate(selected)
                  : birthplaceReturnBinding(),
              );
            }}
          >
            {t("home.open")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportResultDialog({
  result,
  onClose,
}: {
  result: { summary: ImportSummary | null; error: string | null; errorTitle?: string } | null;
  onClose: () => void;
}) {
  const t = useT();
  const summary = result?.summary ?? null;
  const error = result?.error ?? null;
  const duplicatePreview = summary?.skippedDuplicates.slice(0, 6) ?? [];
  const errorPreview = summary?.errors.slice(0, 4) ?? [];
  return (
    <Dialog open={result !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent size="md">
        <DialogHeader>
          <DialogTitle>{error ? (result?.errorTitle ?? t("home.importFailedTitle")) : t("home.importCompleteTitle")}</DialogTitle>
          {summary ? (
            <DialogDescription>
              {t("home.importedSummary", {
                count: summary.importedCount,
                destination: summary.kind === "library"
                  ? t("home.chartLibraryDestination")
                  : summary.destinationCollectionName || t("home.chartCollectionFallback"),
              })}
            </DialogDescription>
          ) : error ? (
            <DialogDescription>{error}</DialogDescription>
          ) : null}
        </DialogHeader>
        {summary ? (
          <div className="grid gap-2 text-[length:var(--aries-font-size-small)] text-foreground/75">
            <div>{t("home.filesChecked", { count: summary.filesConsidered })}</div>
            <div>{t("home.skippedDuplicates", { count: summary.skippedDuplicateCount })}</div>
            {duplicatePreview.length > 0 ? (
              <div className="rounded border border-border/50 p-2">
                {duplicatePreview.map((item) => (
                  <div key={item} className="truncate">{item}</div>
                ))}
                {summary.skippedDuplicates.length > duplicatePreview.length ? (
                  <div>{t("home.andMore", { count: summary.skippedDuplicates.length - duplicatePreview.length })}</div>
                ) : null}
              </div>
            ) : null}
            {errorPreview.length > 0 ? (
              <div className="rounded border border-border/50 p-2">
                {errorPreview.map((item) => (
                  <div key={`${item.path}:${item.message}`} className="truncate">
                    {item.path}: {item.message}
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
        <DialogFooter>
          <Button onClick={onClose}>{t("home.ok")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ImportChartsDrawer({
  open,
  onOpenChange,
  onImport,
  onBackupLibrary,
  onPasteImport,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onImport: (kind: ImportKind) => void;
  onBackupLibrary: () => void;
  onPasteImport: (kind: PasteImportKind) => void;
}) {
  const t = useT();
  const browserLibrary = !resolveShellHost().capabilities.nativeFileDialogs;
  const importFromFile = (kind: ImportKind) => {
    onOpenChange(false);
    onImport(kind);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" size="sm">
        <SheetHeader className="border-b border-border/60 pr-12">
          <SheetTitle>{t("home.importChartsTitle")}</SheetTitle>
          <SheetDescription className="sr-only">
            {t("home.importChartsDescription")}
          </SheetDescription>
        </SheetHeader>
        <div className="grid gap-1 px-3 pb-4">
          <ImportChartsDrawerButton
            icon={FolderOpen}
            label={t("home.importHorFolder")}
            onClick={() => importFromFile("hor_folder")}
          />
          <ImportChartsDrawerButton
            icon={FileJson}
            label={t("home.importJsonl")}
            onClick={() => importFromFile("jsonl")}
          />
          <ImportChartsDrawerButton
            icon={Database}
            label={t("home.importSfcht")}
            onClick={() => importFromFile("sfcht")}
          />
          <ImportChartsDrawerButton
            icon={FileText}
            label={t("home.importAaf")}
            onClick={() => importFromFile("aaf")}
          />
          <div className="my-2 border-t border-border/60" />
          <ImportChartsDrawerButton
            icon={ClipboardPaste}
            label={t("home.importPasteAaf")}
            onClick={() => onPasteImport("aaf")}
          />
          <ImportChartsDrawerButton
            icon={ClipboardPaste}
            label={t("home.importPasteZet")}
            onClick={() => onPasteImport("zet")}
          />
          <ImportChartsDrawerButton
            icon={ClipboardPaste}
            label={t("home.importPasteZeus")}
            onClick={() => onPasteImport("zeus")}
          />
          <div className="my-2 border-t border-border/60" />
          <div className="px-2.5 pb-1 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-text-muted)]">
            {t("home.chartLibrarySection")}
          </div>
          {browserLibrary ? (
            <p className="px-2.5 pb-1 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-text-muted)]">
              {t("home.chartLibraryBackupHint")}
            </p>
          ) : null}
          <ImportChartsDrawerButton
            icon={Archive}
            label={t("home.chartLibraryBackup")}
            onClick={onBackupLibrary}
          />
          <ImportChartsDrawerButton
            icon={ArchiveRestore}
            label={t("home.chartLibraryRestore")}
            onClick={() => importFromFile("library")}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}

function ImportChartsDrawerButton({
  icon: Icon,
  label,
  onClick,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      className="h-10 w-full justify-start rounded-md px-2.5 text-left"
      onClick={onClick}
    >
      <Icon data-icon="inline-start" className="size-4" />
      <span className="truncate">{label}</span>
    </Button>
  );
}

type PasteImportKind = "aaf" | "zet" | "zeus";

/** Dialog copy and new-collection placeholder per pasted text format. */
const PASTE_IMPORT_COPY: Record<
  PasteImportKind,
  { titleKey: string; descriptionKey: string; collectionPlaceholder: string }
> = {
  aaf: {
    titleKey: "home.pasteAafTitle",
    descriptionKey: "home.pasteAafDescription",
    collectionPlaceholder: "Astro-Seek",
  },
  zet: {
    titleKey: "home.importPasteZet",
    descriptionKey: "home.pasteZetDescription",
    collectionPlaceholder: "Zet",
  },
  zeus: {
    titleKey: "home.importPasteZeus",
    descriptionKey: "home.pasteZeusDescription",
    collectionPlaceholder: "Zeus",
  },
};

function PasteImportDialog({
  kind,
  onOpenChange,
  onImported,
  onError,
}: {
  kind: PasteImportKind | null;
  onOpenChange: (open: boolean) => void;
  onImported: (summary: ImportSummary) => void;
  onError: (error: string) => void;
}) {
  const t = useT();
  const open = kind !== null;
  // Keep the last format's copy while the dialog animates closed.
  const [shownKind, setShownKind] = useState<PasteImportKind>("aaf");
  if (kind !== null && kind !== shownKind) setShownKind(kind);
  const copy = PASTE_IMPORT_COPY[shownKind];
  const [text, setText] = useState("");
  const [collections, setCollections] = useState<ChartCollection[]>([]);
  const [selectedCollection, setSelectedCollection] = useState("");
  const [newCollectionName, setNewCollectionName] = useState("");
  const [pending, setPending] = useState(false);
  const creatingNew = selectedCollection === "__new__";
  const collectionValue = creatingNew ? newCollectionName.trim() : selectedCollection;
  const canImport = text.trim().length > 0 && collectionValue.length > 0 && !pending;

  useEffect(() => {
    if (!open) return;
    const ctrl = new AbortController();
    listCollections(ctrl.signal)
      .then((list) => {
        setCollections(list);
        const preferred = list.find((collection) => collection.isDefault) ?? list[0] ?? null;
        setSelectedCollection(preferred ? preferred.path : "__new__");
      })
      .catch((err) => {
        if ((err as { name?: string }).name === "AbortError") return;
        setCollections([]);
        setSelectedCollection("__new__");
      });
    return () => ctrl.abort();
  }, [open]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const rawText = text.trim();
    if (!rawText || !collectionValue) return;
    setPending(true);
    try {
      const summary = await importCharts({
        kind: shownKind,
        paths: [],
        text: rawText,
        collection: collectionValue,
      });
      setText("");
      setNewCollectionName("");
      onOpenChange(false);
      onImported(summary);
    } catch (err) {
      onOpenChange(false);
      onError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  function changeOpen(nextOpen: boolean) {
    if (!nextOpen && !pending) {
      setText("");
      setNewCollectionName("");
    }
    onOpenChange(nextOpen);
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent size="reading" className="h-[min(44rem,calc(100vh-3rem))] overflow-hidden">
        <form onSubmit={submit} className="grid h-full min-h-0 grid-rows-[auto_minmax(12rem,1fr)_auto_auto_auto] gap-4">
          <DialogHeader>
            <DialogTitle>{t(copy.titleKey)}</DialogTitle>
            <DialogDescription>
              {t(copy.descriptionKey)}
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={text}
            onChange={(event) => setText(event.target.value)}
            className="h-full min-h-0 resize-none overflow-auto font-mono text-[length:var(--aries-font-size-small)]"
            spellCheck={false}
            autoFocus
          />
          <label className="flex flex-col gap-1 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-text-primary)]">
            <span className="text-[color:var(--aries-text-muted)]">{t("home.collection")}</span>
            <select
              data-aries-control-appearance="local"
              value={selectedCollection}
              onChange={(event) => setSelectedCollection(event.currentTarget.value)}
              className="rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-border-subtle)] bg-[color:var(--aries-surface)] px-[var(--aries-control-padding-x-compact)] py-[var(--aries-control-gap)] text-[color:var(--aries-text-primary)] outline-none focus:border-[color:var(--aries-focus-ring)]"
            >
              {collections.map((collection) => (
                <option key={collection.path} value={collection.path}>
                  {collection.name} ({collection.count})
                </option>
              ))}
              <option value="__new__">{t("home.newCollectionOption")}</option>
            </select>
          </label>
          {creatingNew ? (
            <label className="flex flex-col gap-1 text-[length:var(--aries-font-size-small)]">
              <span className="text-[color:var(--aries-text-muted)]">{t("home.newCollectionName")}</span>
              <input
                data-aries-control-appearance="local"
                value={newCollectionName}
                placeholder={copy.collectionPlaceholder}
                onChange={(event) => setNewCollectionName(event.currentTarget.value)}
                className="rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-border-subtle)] bg-transparent px-[var(--aries-control-padding-x-compact)] py-[var(--aries-control-gap)] text-[color:var(--aries-text-primary)] outline-none focus:border-[color:var(--aries-focus-ring)]"
              />
            </label>
          ) : null}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => changeOpen(false)} disabled={pending}>
              {t("home.cancel")}
            </Button>
            <Button type="submit" disabled={!canImport}>
              {pending ? t("home.importing") : t("home.import")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Close-cascade discard confirmation. Mirrors wx
 * _confirm_discard_or_save_current_chart (morin.py:11544): closing a dirty,
 * file-backed, radix-owning tab asks before discarding. Only shown when the
 * daemon-derived predicate (promptWorthyNames) yields names.
 */
function DiscardCloseDialog({
  pending,
  onCancel,
  onConfirm,
}: {
  pending: { docId: string; names: string[] } | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT();
  const names = pending?.names ?? [];
  const label = names.length === 1 ? names[0] : names.join(", ");
  return (
    <Dialog open={pending !== null} onOpenChange={(open) => { if (!open) onCancel(); }}>
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{t("home.discardTitle")}</DialogTitle>
          <DialogDescription>
            {names.length > 0
              ? t("home.discardNamedBody", { label })
              : t("home.discardTitle")}
          </DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel}>
            {t("home.keepOpen")}
          </Button>
          <Button variant="destructive" onClick={onConfirm}>
            {t("home.discard")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// App-quit Save/Discard/Cancel modal (policy-chart-lifecycle §3; wx
// _confirm_discard_or_save_all_dirty_sessions, morin.py:12146-12172). Lists the
// BOUND+DIRTY radixes that need a decision before quit. Save writes each into its
// bound collection; Discard quits without saving; Cancel aborts the quit. UNBOUND
// charts never reach here — they auto-persist daemon-side.
function QuitConfirmDialog({
  prompt,
  onSave,
  onDiscard,
  onCancel,
}: {
  prompt: { prompts: QuitPreflightPrompt[]; busy: boolean } | null;
  onSave: () => void;
  onDiscard: () => void;
  onCancel: () => void;
}) {
  const t = useT();
  const prompts = prompt?.prompts ?? [];
  const busy = prompt?.busy ?? false;
  const names = prompts.map((p) => p.label || t("home.untitled"));
  return (
    <Dialog
      open={prompt !== null}
      onOpenChange={(open) => {
        if (!open && !busy) onCancel();
      }}
    >
      <DialogContent size="sm">
        <DialogHeader>
          <DialogTitle>{t("home.quitTitle")}</DialogTitle>
          <DialogDescription>
            {names.length === 1
              ? t("home.quitSingleBody", { name: names[0] })
              : t("home.quitMultiBody", { count: names.length })}
          </DialogDescription>
        </DialogHeader>
        {names.length > 1 ? (
          <ul className="list-disc pl-5 text-sm">
            {names.map((name, i) => (
              <li key={`${name}:${i}`}>{name}</li>
            ))}
          </ul>
        ) : null}
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} disabled={busy}>
            {t("home.cancel")}
          </Button>
          <Button variant="destructive" onClick={onDiscard} disabled={busy}>
            {t("home.discard")}
          </Button>
          <Button onClick={onSave} disabled={busy}>
            {busy ? t("home.saving") : t("home.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ActiveDocumentSurface({
  dateConvention,
  doc,
  chart,
  navbar,
  onOpenSettings,
}: {
  dateConvention: DateConvention;
  doc: WorkspaceDocument | null;
  chart: ChartRenderSnapshot | null;
  navbar?: ModeHintRailProps | null;
  onOpenSettings: (tab?: SettingsTabId) => void;
}) {
  return <WorkspaceContent dateConvention={dateConvention} chart={chart} activeDoc={doc} navbar={navbar} onOpenSettings={onOpenSettings} />;
}

type ActiveDocumentChart = {
  chart: ChartRenderSnapshot | null;
};

// Mirrors the daemon's `repeat` bound (WorkspaceNavigateKeyPayload, ge=1
// le=999: the navigation bar's largest step size, e.g. 100 years). A
// close-edge collapse must never exceed it or the request is rejected.
const NAVIGATE_MAX_REPEAT = 999;

// Safety net for a LOST keyup only (see T1). Not a burst detector: it is an
// order of magnitude longer than any real key-repeat interval (macOS repeat is
// `KeyRepeat x ~15 ms`, commonly 80-100 ms), so it can never fire mid-burst and
// resurrect the false-settle stutter it replaced.
const BURST_LOST_KEYUP_SAFETY_MS = 2_000;

/** Internal step keys that own a burst envelope. Space is a barrier, not one. */
const STEP_ENVELOPE_KEYS: ReadonlySet<string> = new Set(["left", "right", "up", "down"]);

function isStepEnvelopeKey(key: string): boolean {
  return STEP_ENVELOPE_KEYS.has(key);
}

/** Arrow `KeyboardEvent.key` -> the internal step key, or null if not a step key. */
function normalizeStepKey(key: string): string | null {
  switch (key) {
    case "ArrowLeft":
      return "left";
    case "ArrowRight":
      return "right";
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    default:
      return null;
  }
}
// The step-fast overlay keeps every visible slot populated. Two presentation
// boundaries prevent obsolete full exports from contending with a held-key
// stream while preserving a prompt single-step authoritative refresh.
const DEFERRED_FULL_REFRESH_SETTLE_MS = 0;
const deferredFullRefreshInFlight = new Set<string>();
type DeferredFullRefreshSchedule = {
  raf1: number | null;
  raf2: number | null;
  timeout: number | null;
};
const deferredFullRefreshSchedules = new Map<string, DeferredFullRefreshSchedule>();

function cancelDeferredFullRefresh(docId: string): void {
  const schedule = deferredFullRefreshSchedules.get(docId);
  if (!schedule) return;
  if (schedule.raf1 != null) window.cancelAnimationFrame(schedule.raf1);
  if (schedule.raf2 != null) window.cancelAnimationFrame(schedule.raf2);
  if (schedule.timeout != null) window.clearTimeout(schedule.timeout);
  deferredFullRefreshSchedules.delete(docId);
}

function scheduleDeferredFullRefresh(docId: string, callback: () => void): void {
  cancelDeferredFullRefresh(docId);
  const schedule: DeferredFullRefreshSchedule = {
    raf1: null,
    raf2: null,
    timeout: null,
  };
  deferredFullRefreshSchedules.set(docId, schedule);

  const startSettleTimer = () => {
    if (deferredFullRefreshSchedules.get(docId) !== schedule) return;
    schedule.timeout = window.setTimeout(() => {
      if (deferredFullRefreshSchedules.get(docId) !== schedule) return;
      deferredFullRefreshSchedules.delete(docId);
      callback();
    }, DEFERRED_FULL_REFRESH_SETTLE_MS);
  };

  schedule.raf1 = window.requestAnimationFrame(() => {
    schedule.raf1 = null;
    schedule.raf2 = window.requestAnimationFrame(() => {
      schedule.raf2 = null;
      startSettleTimer();
    });
  });
}

function isChartBearingDocumentKind(kind: WorkspaceDocument["kind"] | undefined): boolean {
  return (
    kind !== undefined &&
    kind !== "astrocart" &&
    kind !== "directions" &&
    kind !== "astrolabe" &&
    kind !== "astrolog-sphere" &&
    kind !== "ephemeris" &&
    kind !== "transit-search" &&
    kind !== "table"
  );
}

/** The step of the chart-time Astrolabe on screen when it steps `targetDocId`,
 * its source chart; null for every other step. */
function chartTimeAstrolabeStep(
  doc: WorkspaceDocument | null,
  targetDocId: string,
): AstrolabeChartStep | null {
  if (doc?.kind !== "astrolabe" || doc.id !== targetDocId || !astrolabeFollowsChartTime(doc.id)) {
    return null;
  }
  return beginAstrolabeChartStep(doc.id);
}

function navigateTargetForDocument(
  doc: WorkspaceDocument,
): { documentId: string; paintsSnapshot: boolean } | null {
  if (isChartBearingDocumentKind(doc.kind)) {
    return { documentId: doc.id, paintsSnapshot: true };
  }
  if (doc.kind === "astrolabe" && astrolabeFollowsChartTime(doc.id)) {
    // A chart-time Astrolabe owns its cursor, like any sub-chart; its step
    // answers its plate (chartTimeAstrolabeStep), never a wheel.
    return { documentId: doc.id, paintsSnapshot: false };
  }
  return null;
}

function useActiveDocumentChart(
  doc: WorkspaceDocument | null,
): ActiveDocumentChart {
  const [chart, setChart] = useState<ChartRenderSnapshot | null>(null);
  const retainedDocIdRef = useRef<string | null>(null);
  const selectedDocId = doc?.id ?? null;
  const lastSessionChange = useDaemonWorkspaceStore((state) => {
    const change = state.lastSessionChange;
    if (
      change?.changeReason === "step" &&
      !(selectedDocId && change.rebuiltChildIds.includes(selectedDocId))
    ) {
      // A step that did not rebuild the selected document needs nothing here:
      // the navigate POST's steppedSnapshot paints a pure self-step, and another
      // document's step (a chart-time Astrolabe's own cursor) is not this chart.
      // One stable value keeps the echo from re-rendering HomeClient per step.
      return null;
    }
    return change;
  });
  const steppedSnapshot = useDaemonWorkspaceStore((s) => s.steppedSnapshot);
  const commandSnapshot = useDaemonWorkspaceStore((s) => s.commandSnapshot);
  const pushCommandSnapshot = useDaemonWorkspaceStore((s) => s.pushCommandSnapshot);

  // Tracking individual fields so unrelated doc mutations (e.g. closing a
  // sibling tab) don't trigger a refetch on the active tab. displayDatetime is
  // daemon-owned, but a pure self-step already paints from the navigate POST
  // snapshot below; including displayDatetime here would turn every step's
  // session.changed event into a second full snapshot GET.
  const docId = selectedDocId;
  const docKind = doc?.kind;
  const chartBearingDoc = docId && isChartBearingDocumentKind(docKind);

  useEffect(() => {
    if (chartBearingDoc) return;
    retainedDocIdRef.current = null;
    const timer = window.setTimeout(() => setChart(null), 0);
    return () => window.clearTimeout(timer);
  }, [chartBearingDoc]);

  // Live-refresh on session.changed. Cases that force a refetch:
  //   1. OPTIONS — a settings change re-rendered every chart (changeReason
  //      'options'); refetch the visible wheel against the mutated options.
  //   2. CHILD-REBUILD (mirrors morin._refresh_workspace_child_sessions): when a
  //      parent's cursor moves the controller rebuilds its children and lists
  //      them in rebuiltChildIds. If the active doc is one of those, refetch.
  //   3. SELF non-step (e.g. 'normal' / reset) — refetch the snapshot.
  //
  // A pure SELF-STEP ('step' on this doc) is DELIBERATELY excluded: the navigate
  // POST already returned the rendered snapshot and we painted it via the
  // steppedSnapshot channel (see the effect below). Refetching here would be the
  // exact second round-trip ISSUE 1 eliminated and would also clobber the cheap
  // step_fast paint with a full GET mid-burst.
  const isSelfStep =
    !!docId &&
    !!lastSessionChange &&
    lastSessionChange.changeReason === "step" &&
    lastSessionChange.docId === docId &&
    !lastSessionChange.rebuiltChildIds.includes(docId);
  const sessionRefreshTick =
    docId &&
    lastSessionChange &&
    !isSelfStep &&
    (lastSessionChange.docId === docId ||
      lastSessionChange.rebuiltChildIds.includes(docId))
      ? lastSessionChange.seq
      : 0;
  // A display-only command on this document already published its own
  // authoritative snapshot; its deferred session.changed echo needs no GET.
  const selfCommandEchoRefresh =
    sessionRefreshTick !== 0 &&
    lastSessionChange?.commandEcho === true &&
    lastSessionChange.docId === docId;
  useEffect(() => {
    if (!docId || !isChartBearingDocumentKind(docKind)) {
      return;
    }
    // View-only daemon documents have no chart session; their own surfaces fetch
    // their own payloads and must not ask for a document snapshot.
    const controller = new AbortController();
    const cleanup = () => {
      cancelDeferredFullRefresh(docId);
      controller.abort();
    };
    const activatedAt = perfNow();
    const retainedDocId = retainedDocIdRef.current;
    // EVERY chart-bearing doc renders by document id from the LIVE daemon
    // session — no name+kind+when rebuild. here-now, synastry (COMPOUND
    // biwheel), supplementary children + root radix all resolve through this one
    // path, so a stepped chart shows the daemon's actual stepped chart. This is
    // the "stupid skin" contract: the skin draws what the session holds and
    // computes nothing. (Astrocart is excluded above — it has no chart session
    // and renders via the iframe surface in workspace-content.tsx.)
    const applyReadySnapshot = (
      snapshot: ChartRenderSnapshot,
      source: string,
      extra: Record<string, unknown> = {},
    ) => {
      retainedDocIdRef.current = docId;
      recordChartPerf("chart-activation-ready", {
        docId,
        source,
        cacheHit: true,
        retainedDocId,
        ms: perfNow() - activatedAt,
        ...extra,
      });
      recordStartupPerfOnce("first-chart-ready", {
        docId,
        source,
        cacheHit: true,
        ms: Math.round(perfNow() - activatedAt),
      });
      setChart(snapshot);
      if (snapshot.overlayRenderMode !== "full" && sessionRefreshTick === 0) {
        scheduleDeferredFullRefresh(docId, () => {
          if (controller.signal.aborted) return;
          if (getDocumentSnapshot(docId)?.overlayRenderMode === "full") return;
          if (deferredFullRefreshInFlight.has(docId)) return;
          deferredFullRefreshInFlight.add(docId);
          const refreshStartedAt = perfNow();
          void fetchDocumentSnapshot(docId)
            .then((fullSnapshot) => {
              if (controller.signal.aborted) return;
              // A newer command/step snapshot owns the document now. Do not let
              // this activation-tail request overwrite it; that newer path will
              // schedule its own authoritative completion.
              if (getDocumentSnapshot(docId) !== snapshot) return;
              recordChartPerf("chart-deferred-full-ready", {
                docId,
                source,
                ms: perfNow() - activatedAt,
                fetchMs: perfNow() - refreshStartedAt,
              });
              // Publish through the same canonical channel as the initial
              // command snapshot. Merely setting local chart state cannot win
              // while commandSnapshot has render priority, which left phasis,
              // cazimi and eclipse rows permanently stuck in deferred mode.
              // Deferred activation still owes one outer-label paint; an
              // activated step_fast cache already painted every canvas layer.
              const paintedActivationSnapshot = wasDocumentSnapshotPainted(
                docId,
                snapshot,
              );
              const overlayOnly = canReusePaintedDocumentCanvas(
                docId,
                snapshot,
                fullSnapshot,
              );
              if (!overlayOnly) {
                recordChartPerf("chart-activation-settle-recovery", {
                  docId,
                  source,
                  hadPaintedSnapshot: paintedActivationSnapshot,
                });
              }
              pushCommandSnapshot(
                docId,
                overlayOnly
                  ? {
                      ...fullSnapshot,
                      settleOverlayOnly: snapshot.overlayRenderMode === "step_fast",
                      renderInvalidation: {
                        geometry: false,
                        dynamic: false,
                        outerLabel: snapshot.overlayRenderMode === "deferred",
                        deferredOuterLabel: false,
                      },
                    }
                  : fullSnapshot,
              );
            })
            .catch((err) => {
              if (isAbortError(err, controller.signal)) return;
              if (recoverUnknownDocumentSnapshot(err)) return;
              console.error(`[chart-full-overlay] ${docId}`, err);
            })
            .finally(() => {
              deferredFullRefreshInFlight.delete(docId);
            });
        });
      }
    };
    const fetchAndApply = () => {
      if (selfCommandEchoRefresh
        && useDaemonWorkspaceStore.getState().commandSnapshot?.docId === docId) return;
      const sourceStore = useDaemonWorkspaceStore.getState();
      const sourceStepped =
        sourceStore.steppedSnapshot?.docId === docId ? sourceStore.steppedSnapshot : null;
      const sourceCommand =
        sourceStore.commandSnapshot?.docId === docId ? sourceStore.commandSnapshot : null;
      const request = sessionRefreshTick === 0
        ? fetchCachedDocumentSnapshot(docId)
        : fetchDocumentSnapshot(docId, controller.signal);
      request
        .then((snapshot) => {
          if (controller.signal.aborted) return;
          retainedDocIdRef.current = docId;
          recordChartPerf("chart-activation-ready", {
            docId,
            source: "fetch",
            cacheHit: false,
            retainedDocId,
            ms: perfNow() - activatedAt,
          });
          recordStartupPerfOnce("first-chart-ready", {
            docId,
            source: "fetch",
            cacheHit: false,
            ms: Math.round(perfNow() - activatedAt),
          });
          if (sessionRefreshTick !== 0) {
            const currentStore = useDaemonWorkspaceStore.getState();
            const currentStepped =
              currentStore.steppedSnapshot?.docId === docId
                ? currentStore.steppedSnapshot
                : null;
            const currentCommand =
              currentStore.commandSnapshot?.docId === docId
                ? currentStore.commandSnapshot
                : null;
            // A step or newer command that arrived while this refresh was in
            // flight already owns the visible frame. Its own snapshot carries
            // the current options, so an older options completion must not win.
            if (currentStepped !== sourceStepped || currentCommand !== sourceCommand) {
              return;
            }
            // Swap the retained frame and refreshed frame in one store update.
            // pushCommandSnapshot also clears the same-doc stepped frame, so
            // React can never fall through to the pre-step local chart.
            pushCommandSnapshot(docId, snapshot);
            return;
          }
          setChart(snapshot);
        })
        .catch((err) => {
          if (isAbortError(err, controller.signal)) return;
          if (recoverUnknownDocumentSnapshot(err)) return;
          console.error(`[chart] ${docId}`, err);
        });
    };
    const cached = getDocumentSnapshot(docId);
    if (cached) {
      applyReadySnapshot(cached, "cache");
      if (sessionRefreshTick === 0) {
        return cleanup;
      }
    } else {
      const commandPushed = useDaemonWorkspaceStore.getState().commandSnapshot;
      if (sessionRefreshTick === 0 && commandPushed?.docId === docId) {
        rememberDocumentSnapshot(docId, commandPushed.snapshot);
        applyReadySnapshot(commandPushed.snapshot, "command-pushed", {
          commandSnapshot: true,
        });
        return cleanup;
      }
      const pushed = useDaemonWorkspaceStore.getState().steppedSnapshot;
      if (sessionRefreshTick === 0 && pushed?.docId === docId) {
        rememberDocumentSnapshot(docId, pushed.snapshot);
        applyReadySnapshot(pushed.snapshot, "pushed", { pushedSnapshot: true });
        return cleanup;
      }
    }
    if (!cached && retainedDocId) {
      recordChartPerf("chart-activation-retained", {
        docId,
        retainedDocId,
      });
    }
    if (!cached && sessionRefreshTick === 0 && hasPendingWorkspaceSnapshotCommand()) {
      void waitForWorkspaceSnapshotCommands().then(() => {
        if (controller.signal.aborted) return;
        const commandCached = getDocumentSnapshot(docId);
        if (commandCached) {
          applyReadySnapshot(commandCached, "command-cache", { waitedForCommand: true });
          return;
        }
        const openedCommandPushed = useDaemonWorkspaceStore.getState().commandSnapshot;
        if (openedCommandPushed?.docId === docId) {
          rememberDocumentSnapshot(docId, openedCommandPushed.snapshot);
          applyReadySnapshot(openedCommandPushed.snapshot, "command-pushed", {
            commandSnapshot: true,
            waitedForCommand: true,
          });
          return;
        }
        const commandPushed = useDaemonWorkspaceStore.getState().steppedSnapshot;
        if (commandPushed?.docId === docId) {
          rememberDocumentSnapshot(docId, commandPushed.snapshot);
          applyReadySnapshot(commandPushed.snapshot, "pushed", {
            pushedSnapshot: true,
            waitedForCommand: true,
          });
          return;
        }
        fetchAndApply();
      });
      return cleanup;
    }
    fetchAndApply();
    return cleanup;
  }, [docId, docKind, pushCommandSnapshot, selfCommandEchoRefresh, sessionRefreshTick]);

  const commandSeq = commandSnapshot?.seq ?? 0;
  useEffect(() => {
    if (!docId || !commandSnapshot || commandSnapshot.docId !== docId) {
      return;
    }
    retainedDocIdRef.current = docId;
    // pushCommandSnapshot remembers/normalizes before publishing; this effect
    // only tracks which retained document is currently presented.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, commandSeq]);

  // Paint from a navigate-POST-pushed snapshot (step_fast during a burst, full
  // on settle) without a snapshot GET. Both this hook's instances (wheel +
  // status bar) subscribe to the same steppedSnapshot, so they stay coherent. A
  // step is NEVER options-driven, but the visible wheel still has to repaint
  // coherently: signs, houses, ASC/MC arrows, bodies, and hover regions all use
  // the stepped snapshot. Only expensive non-frame overlay facts are settled
  // later by the full repaint.
  const steppedSeq = steppedSnapshot?.seq ?? 0;
  useEffect(() => {
    if (!docId || !steppedSnapshot || steppedSnapshot.docId !== docId) {
      return;
    }
    retainedDocIdRef.current = docId;
    // pushSteppedSnapshot remembers/normalizes before publishing, so React can
    // never observe the raw partial overlay for an intermediate frame.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [docId, steppedSeq]);

  if (!docId || !isChartBearingDocumentKind(docKind)) {
    return { chart: null };
  }
  if (steppedSnapshot?.docId === docId) {
    return { chart: steppedSnapshot.snapshot };
  }
  if (commandSnapshot?.docId === docId) {
    return { chart: commandSnapshot.snapshot };
  }
  const cachedSnapshot = getDocumentSnapshot(docId);
  if (cachedSnapshot) {
    return { chart: cachedSnapshot };
  }
  if (chart?.document?.documentId === docId) {
    return { chart };
  }
  if (chart) {
    return { chart };
  }
  return { chart: null };
}
