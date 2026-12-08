// SPDX-FileCopyrightText: Morinus contributors
// SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
// SPDX-License-Identifier: GPL-3.0-or-later
// Modified for Aries in 2026 by Max Lange.

import { create } from "zustand";
import { changeAspectView, type AspectViewState } from "@/lib/chart/aspect-view-state";

import type {
  DignityKind,
  PlanetId,
  RingLabelSegment,
  SymbolicTimeReadout,
} from "@/lib/chart/types";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import {
  patchSidebarListPreferences,
  type SidebarListPreferencesPatch,
  type SidebarListPreferencesPayload,
  type DirectionCustomSignificator,
  type SupplementaryBindingPayload,
  type WorkspaceOpenResult,
  type EditorSession,
} from "@/lib/daemon/client";
import {
  sourceLiveFollowPolicy,
  type ListFollowPolicy,
} from "@/lib/list-follow-policy";
import { sameRetainedPaneActivation } from "@/lib/retained-pane-activation.mjs";
import { livePane, radixPaneOwner } from "@/lib/radix-pane-state";
import * as sidebarModel from "@/lib/sidebar-model";
import type { SidebarState, SidebarView } from "@/lib/sidebar-model";
import { mobileLayoutMatches } from "@/hooks/use-mobile-layout";
import { noteTouchPaneOpened, restoreTouchPane } from "@/stores/touch-pane-store";
import { rightPaneWidthPolicy, useFrameLayoutStore, type NotesFocusRequest } from "@/stores/frame-layout-store";
import { activeRightPaneModule } from "@/components/workshell/right-pane-layout";
import type { EclipseSarosRequest } from "@/lib/eclipse-saros";

export type HoverRegion = {
  viewDocumentId?: string;
  coordinateRevision?: number;
  coordinateMode?: "zodiacal" | "ascensional";
} & (
  | {
      kind: "planet";
      planetId: PlanetId;
      seId: number;
      longitude: number;
      latitude: number;
      speed: number;
      house?: number;
      dignity?: DignityKind;
      abovehorizon?: boolean;
      // 'outer' for a biwheel/synastry/transit OUTER-ring body, 'primary' for
      // the inner radix. Mirrors graphchart's region.chart_role (graphchart.py:
      // 2151) — the daemon resolves an outer body against the comparison chart,
      // not the inner one. Absent ⇒ 'primary'.
      chartRole?: "primary" | "outer";
      /** Zero-based chart index when the body belongs to a multi-wheel. */
      ringIndex?: number;
      /** Hovered moment (JD UT) of a view that plots time (Graphic Ephemeris):
       * the body in the transit sky at that moment over the view's radix. */
      atJd?: number;
    }
  // Vertex is its OWN region kind, not a planet — graphchart draws it via
  // _iter_draw_body_ids with object_id = CHART_OBJECT_VERTEX (graphchart.py:
  // 2879). Registering it as a distinct kind keeps build_flag_payload from
  // falling through to sign 0 (the prior bug: no vertex branch in hitToHover).
  | { kind: "vertex"; longitude: number; house?: number; chartRole?: "primary" | "outer"; ringIndex?: number }
  | { kind: "fortune"; longitude: number; chartRole?: "primary" | "outer"; ringIndex?: number }
  | { kind: "syzygy"; longitude: number; house?: number; label?: string; chartRole?: "primary" | "outer"; ringIndex?: number }
  | { kind: "eclipse"; longitude: number; house?: number; label?: string; chartRole?: "primary" | "outer"; ringIndex?: number }
  | { kind: "angle"; angleId: "asc" | "mc" | "dsc" | "ic"; longitude: number; chartRole?: "primary" | "outer"; ringIndex?: number }
  | { kind: "house"; houseIndex: number; longitude: number; chartRole?: "primary" | "outer" }
  | { kind: "sign"; signIndex: number; longitude: number }
  | { kind: "term"; signIndex: number; rulerSeId: number; longitude: number }
  | { kind: "decan"; signIndex: number; decanIndex: number; rulerSeId: number; longitude: number }
  | {
      kind: "secondary_ring";
      family: string;
      itemId: string;
      label: string;
      longitude: number;
      chartRole?: "primary" | "outer";
      searchObjectId?: string;
      /** Exact catalog identity for an astrolabe star outside the chart selection. */
      starCode?: string;
      segments?: RingLabelSegment[];
    }
  | { kind: "aspect"; p1: string; p2: string; aspectType: number; scope?: "primary" | "interchart"; method?: string; contactId?: string }
  | { kind: "drishti"; relationId: string; method: "parashari" | "jaimini" }
  /** Chart dashboard: a body's parallels / contraparallels in orb, or one pair. */
  | { kind: "declination"; seId: number; partner?: number; scope?: "interchart" });

export function hoverRegionKey(region: HoverRegion | null): string | null {
  const semantic = semanticHoverRegionKey(region);
  return semantic && region?.viewDocumentId
    ? `${region.viewDocumentId}:${region.coordinateMode ?? "zodiacal"}:${region.coordinateRevision ?? 0}:${semantic}` : semantic;
}

function semanticHoverRegionKey(region: HoverRegion | null): string | null {
  if (!region) return null;
  // chartRole disambiguates inner vs outer body in a biwheel so hovering the
  // outer Sun doesn't share a key with the inner Sun (graphchart keys hover by
  // (kind, object_id, chart_role)).
  const role = "chartRole" in region && region.chartRole === "outer" ? ":outer" : "";
  const ring = "ringIndex" in region && region.ringIndex != null
    ? `:ring:${region.ringIndex}`
    : "";
  switch (region.kind) {
    case "planet":
      return `planet:${region.seId}${role}${ring}${region.atJd != null ? `:at:${region.atJd}` : ""}`;
    case "vertex":
      return `vertex${role}${ring}`;
    case "fortune":
      return `fortune${role}${ring}`;
    case "syzygy":
      return `syzygy${role}${ring}`;
    case "eclipse":
      return `eclipse${role}${ring}`;
    case "angle":
      return `angle:${region.angleId}${role}${ring}`;
    case "house":
      return `house:${region.houseIndex}`;
    case "sign":
      return `sign:${region.signIndex}`;
    case "term":
      return `term:${region.signIndex}:${region.rulerSeId}`;
    case "decan":
      return `decan:${region.signIndex}:${region.decanIndex}`;
    case "secondary_ring":
      return `secondary_ring:${region.family}:${region.itemId}:${region.starCode ?? ""}:${region.searchObjectId ?? ""}:${region.label}${role}`;
    case "declination":
      return `declination:${region.scope ?? "primary"}:${region.seId}:${region.partner ?? ""}`;
    case "aspect":
      return region.contactId ? `aspect:${region.method}:${region.contactId}`
        : `aspect:${region.scope ?? "primary"}:${region.p1}:${region.p2}:${region.aspectType}`;
    case "drishti":
      return `drishti:${region.relationId}`;
  }
}

export type TransitSearchPaneState = {
  documentId: string;
  followPolicy?: ListFollowPolicy;
  significatorId?: string | null;
  chartRole?: "primary" | "outer" | null;
  customPoints?: Record<string, unknown>[];
  label?: string;
  glyph?: string;
};

export type TransitListPaneState = {
  documentId: string;
  sourceName: string;
  followPolicy?: ListFollowPolicy;
  openSeq?: number;
  focusDatetime?: string | null;
};

export type TransitListPreferences = SidebarListPreferencesPayload["transitList"];

/** The pane's selected technique tab and Primary surface. Part of the
 * retained pane object, so leaving and re-entering a radix restores it. */
export type DirectionsPaneView = {
  tab: "primary" | "secondary";
  surface: "directions" | "circumambulation" | "significators";
};

export type DirectionsPaneState = {
  documentId: string;
  followPolicy?: ListFollowPolicy;
  openSeq?: number;
  cursorDocumentId?: string;
  sourceName: string;
  source?: string;
  focusDatetime?: string;
  initialTab?: "primary" | "secondary" | "circumambulation";
  initialPrimaryMode?: "radix" | "sr" | "lr";
  initialPrimaryDirection?: number;
  secondaryMethod?: "secondary" | "minor" | "tertiary";
  customSignificator?: DirectionCustomSignificator | null;
  view?: DirectionsPaneView;
};

export type TimeLordTableId =
  | "firdaria"
  | "vimshottari"
  | "decennials"
  | "triplicity_directions"
  | "zodiacal_releasing"
  | "profections_table";

export type TimeLordPaneState = {
  documentId: string;
  sourceName: string;
  tableId: TimeLordTableId;
  followPolicy?: ListFollowPolicy;
};


// Zodiacal Releasing right pane — the webapp surface for the wx in-frame ZR
// table (zodiacalreleasingwnd.ZRWnd hosted by morin._workspace_table_zodiacal_releasing,
// morin.py:17129-17159). documentId is the radix document the pane is bound to.
export type ZodiacalReleasingPaneState = {
  documentId: string;
  sourceName: string;
  followPolicy?: ListFollowPolicy;
};

// Firdaria right pane — the webapp surface for the wx in-frame Firdaria table
// (firdariawnd.FirdariaWnd wrapped by firdariaframe.FirdariaFrame, hosted by
// morin._workspace_table_firdaria, morin.py:16764-16769). documentId is the
// radix document the pane is bound to.
export type FirdariaPaneState = {
  documentId: string;
  sourceName: string;
  followPolicy?: ListFollowPolicy;
};

// Decennials right pane — the webapp surface for the wx in-frame Decennials
// table (decennialswnd.DecWnd hosted by morin._workspace_table_decennials,
// morin.py:17161-17179, wrapped by decennialsframe.DecennialsFrame:6-26).
// documentId is the radix document the pane is bound to.
export type DecennialsPaneState = {
  documentId: string;
  sourceName: string;
  followPolicy?: ListFollowPolicy;
};

// Profections TABLE right pane — the webapp surface for the wx in-frame
// annual-profections table (profectionswnd.ProfectionsWnd hosted by
// morin._workspace_table_profections, morin.py:16991-17010, incl. the monthly
// drill profectionsmonwnd.ProfectionsMonWnd reached via onMonthly,
// profectionswnd.py:337-346). documentId is the radix document the pane is
// bound to.
export type ProfectionsPaneState = {
  documentId: string;
  sourceName: string;
  followPolicy?: ListFollowPolicy;
};

// Eclipses right pane — the webapp surface for the wx EclipsesFrame/EclipsesWnd
// range-scrolling consultation table (eclipsesframe.py / eclipseswnd.py).
// documentId is the radix document the pane is bound to.
export type EclipsesPaneState = {
  documentId: string;
  sourceName: string;
  followPolicy?: ListFollowPolicy;
  /** A Saros series to show once (eclipse-saros-actions.showSarosSeriesInEclipseList). */
  sarosRequest?: EclipseSarosRequest;
};

export type PdPositionsPaneState = {
  documentId: string;
  sourceName: string;
};

export type SynodicCyclesPaneState = {
  documentId: string;
  sourceName: string;
  focusDatetime?: string | null;
  followPolicy?: ListFollowPolicy;
  openSeq?: number;
};

export type SynodicListPreferences = {
  planetIds: number[];
  ingressesEnabled: boolean;
  synodicsEnabled: boolean;
  ingressPlanetIds: number[];
  synodicPlanetIds: number[];
  lunarCycleIds: string[];
  ingressDrawerOpen: boolean;
  synodicDrawerOpen: boolean;
  lunarDrawerOpen: boolean;
};

export type SecondaryProgressionsPreferences =
  SidebarListPreferencesPayload["secondaryProgressions"];

export type AspectListMode =
  | "primary"
  | "outer"
  | "outerToPrimary"
  | "primaryToOuter";

export type AspectListPaneState = {
  documentId: string;
  sourceName: string;
  focusDatetime?: string | null;
  followPolicy?: ListFollowPolicy;
  openSeq?: number;
};

export type AspectListPreferences = {
  mode: AspectListMode | null;
  maxOrb: number;
  sortBy: "body" | "orb" | "exact";
  sortDirection: "asc" | "desc";
  /** Display-only applying/separating phase projection; Both keeps every row. */
  phaseFilter: "applying" | "separating" | "both";
  /** Positive display focus; empty means every ordinary point. */
  focusedFilterIds: string[];
  /** Relationship rule for two or more focused endpoints. */
  focusMatchMode: "or" | "and";
  /** Motion constraint for rows with an R, SR, or SD endpoint. */
  rxFocusEnabled: boolean;
  /** Independent display inclusion for house cusp contacts. */
  includeHouseCusps: boolean;
  /** Display inclusion for minor-aspect rows (always calculated). */
  includeMinorAspects: boolean;
  /** Display inclusion for parallel/contraparallel rows (always calculated). */
  includeDeclination: boolean;
  /** Ascensional view's own orb choice, in arcminutes. */
  ascensionalMaxOrbArcmin: number;
  /** Retained inclusion overrides keyed by the active secondary-ring mode. */
  secondaryRingEnabledByMode: Record<string, boolean>;
  filterDrawerOpen: boolean;
};

const DEFAULT_SIDEBAR_LIST_PREFERENCES: SidebarListPreferencesPayload = {
  schemaVersion: 3,
  aspectList: {
    mode: null,
    maxOrb: 10,
    sortBy: "orb",
    sortDirection: "asc",
    phaseFilter: "both",
    focusedFilterIds: [],
    focusMatchMode: "or",
    rxFocusEnabled: false,
    includeHouseCusps: true,
    includeMinorAspects: false,
    includeDeclination: false,
    ascensionalMaxOrbArcmin: 25,
    secondaryRingEnabledByMode: {},
    filterDrawerOpen: false,
  },
  transitList: {
    pointFilterSide: "from",
    selectedPointIds: null,
    selectedAspectIds: null,
    filterDrawerOpen: false,
    direction: "direct",
  },
  synodicList: {
    planetIds: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15],
    ingressesEnabled: true,
    synodicsEnabled: true,
    ingressPlanetIds: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15],
    synodicPlanetIds: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 15],
    lunarCycleIds: ["draconic", "anomalistic", "void-course"],
    ingressDrawerOpen: false,
    synodicDrawerOpen: false,
    lunarDrawerOpen: false,
  },
  secondaryProgressions: {
    planetIds: null,
    angleIds: null,
    aspectIds: [0, 3, 5, 6, 10],
    filterDrawerOpen: false,
  },
  vimshottari: {
    anchor: "moon",
    startStar: "janma",
    yearDays: 365.25,
    ayanamsha: "follow_chart",
  },
};

let pendingSidebarListPreferencePatch: SidebarListPreferencesPatch | null = null;
let sidebarListPreferenceWrite: Promise<void> | null = null;

function mergeSidebarListPreferencePatches(
  current: SidebarListPreferencesPatch | null,
  patch: SidebarListPreferencesPatch,
): SidebarListPreferencesPatch {
  return {
    ...(current?.aspectList || patch.aspectList
      ? {
          aspectList: {
            ...current?.aspectList,
            ...patch.aspectList,
          },
        }
      : {}),
    ...(current?.transitList || patch.transitList
      ? {
          transitList: {
            ...current?.transitList,
            ...patch.transitList,
          },
        }
      : {}),
    ...(current?.synodicList || patch.synodicList
      ? {
          synodicList: {
            ...current?.synodicList,
            ...patch.synodicList,
          },
        }
      : {}),
    ...(current?.secondaryProgressions || patch.secondaryProgressions
      ? {
          secondaryProgressions: {
            ...current?.secondaryProgressions,
            ...patch.secondaryProgressions,
          },
        }
      : {}),
    ...(current?.vimshottari || patch.vimshottari
      ? {
          vimshottari: {
            ...current?.vimshottari,
            ...patch.vimshottari,
          },
        }
      : {}),
  };
}

async function drainSidebarListPreferenceWrites(): Promise<void> {
  while (pendingSidebarListPreferencePatch) {
    const patch = pendingSidebarListPreferencePatch;
    pendingSidebarListPreferencePatch = null;
    try {
      await patchSidebarListPreferences(patch);
    } catch (error) {
      pendingSidebarListPreferencePatch = mergeSidebarListPreferencePatches(
        patch,
        pendingSidebarListPreferencePatch ?? {},
      );
      throw error;
    }
  }
}

function startSidebarListPreferenceWrite(): Promise<void> {
  const write = drainSidebarListPreferenceWrites();
  sidebarListPreferenceWrite = write;
  const clearWrite = () => {
    if (sidebarListPreferenceWrite === write) {
      sidebarListPreferenceWrite = null;
    }
  };
  // Clear the active slot on either outcome without replacing the rejection
  // returned to callers. A pending patch is retained by the drain on failure.
  void write.then(clearWrite, clearWrite);
  return write;
}

/**
 * Await every queued retained-list preference write before native teardown.
 *
 * Recheck the queue after each active request settles. A user change can land
 * in the promise-reaction handoff after the drain's final empty check but
 * before its active slot clears; returning that old promise directly strands
 * the new patch and makes the following app launch appear to reset the flag.
 */
export async function flushSidebarListPreferenceWrites(): Promise<void> {
  while (pendingSidebarListPreferencePatch || sidebarListPreferenceWrite) {
    const write =
      sidebarListPreferenceWrite ?? startSidebarListPreferenceWrite();
    await write;
  }
}

function persistSidebarListPreferencePatch(
  patch: SidebarListPreferencesPatch,
): void {
  pendingSidebarListPreferencePatch = mergeSidebarListPreferencePatches(
    pendingSidebarListPreferencePatch,
    patch,
  );
  void flushSidebarListPreferenceWrites().catch((error) => {
    console.warn("[sidebar-list-preferences]", error);
  });
}

export type AstrocartControlsPaneState = {
  documentId: string;
};

/** The Graphic Ephemeris view controls for one ephemeris document. */
export type EphemerisControlsPaneState = {
  documentId: string;
};

export type CalendarPaneState = {
  documentId: string;
};

export type CalendarView = "month" | "week" | "day";

export type CalendarEventState = {
  id: string | number;
  title: string;
  start: string;
  end: string;
  allDay?: boolean;
  color?: string;
  backgroundColor?: string;
  description?: string;
  location?: string;
};

export type FeatureCatalogPaneState = {
  content: "features" | "help" | "license" | "notices" | "whats-new";
  openSeq: number;
  version?: string;
  notes?: string;
};

export type ChartEventsPaneState = { documentId: string };

export type RightInspectorPaneState =
  | { kind: "chart-events"; state: ChartEventsPaneState }
  | { kind: "transit-search"; state: TransitSearchPaneState }
  | { kind: "transit-list"; state: TransitListPaneState }
  | { kind: "directions"; state: DirectionsPaneState }
  | { kind: "time-lords"; state: TimeLordPaneState }
  | { kind: "zodiacal-releasing"; state: ZodiacalReleasingPaneState }
  | { kind: "firdaria"; state: FirdariaPaneState }
  | { kind: "decennials"; state: DecennialsPaneState }
  | { kind: "profections"; state: ProfectionsPaneState }
  | { kind: "eclipses"; state: EclipsesPaneState }
  | { kind: "pd-positions"; state: PdPositionsPaneState }
  | { kind: "synodic-cycles"; state: SynodicCyclesPaneState }
  | { kind: "aspect-list"; state: AspectListPaneState }
  | { kind: "calendar"; state: CalendarPaneState }
  | { kind: "astrocart-controls"; state: AstrocartControlsPaneState }
  | { kind: "ephemeris-controls"; state: EphemerisControlsPaneState }
  | { kind: "feature-catalog"; state: FeatureCatalogPaneState };

export type RightInspectorPaneKind = RightInspectorPaneState["kind"];

type RightPaneKey =
  | "transitSearchPane"
  | "transitListPane"
  | "directionsPane"
  | "timeLordPane"
  | "zodiacalReleasingPane"
  | "firdariaPane"
  | "decennialsPane"
  | "profectionsPane"
  | "eclipsesPane"
  | "pdPositionsPane"
  | "synodicCyclesPane"
  | "chartEventsPane"
  | "aspectListPane"
  | "calendarPane"
  | "astrocartControlsPane"
  | "ephemerisControlsPane"
  | "featureCatalogPane";

type SidebarListState = { list: { kind: string; pane: object } | null; shown: boolean };

const NO_SIDEBAR_LIST: SidebarListState = { list: null, shown: false };

export const RIGHT_PANE_KEYS = [
  "transitSearchPane",
  "transitListPane",
  "directionsPane",
  "timeLordPane",
  "zodiacalReleasingPane",
  "firdariaPane",
  "decennialsPane",
  "profectionsPane",
  "eclipsesPane",
  "pdPositionsPane",
  "synodicCyclesPane",
  "chartEventsPane",
  "aspectListPane",
  "calendarPane",
  "astrocartControlsPane",
  "ephemerisControlsPane",
  "featureCatalogPane",
] as const satisfies readonly RightPaneKey[];

// ---------------------------------------------------------------------------
// Workspace document tree — direct port of WorkspaceState (workspace_model.py).
//   • Each chart is a WorkspaceDocument.
//   • Supplementary charts (transit/SR/LR/progression/solar-arc/synastry)
//     attach to their parent radix via parentDocumentId. Lifetime tied to
//     the parent — closing a parent cascade-closes descendants
//     (matches morin.py:_handle_workspace_document_close).
//   • Sidebar renders the tree with depth-based indentation.
//   • Tabs reorder among siblings only (parent branch preserved).
// ---------------------------------------------------------------------------

export type SupplementaryKind =
  | "transits"
  | "converse-transits"
  | "solar-revolution"
  | "lunar-revolution"
  | "planetary-return"
  | "secondary-progression"
  | "tertiary-progression"
  | "minor-progression"
  | "solar-arc"
  | "solar-average"
  | "harmonic"
  | "profections"
  | "synastry";

export const SUPPLEMENTARY_KIND_LABELS: Record<SupplementaryKind, string> = {
  "transits": "Transits",
  "converse-transits": "Converse Transits",
  "solar-revolution": "Solar Revolution",
  "lunar-revolution": "Lunar Revolution",
  "planetary-return": "Planetary Return",
  "secondary-progression": "Secondary Progression",
  "tertiary-progression": "Tertiary Progression",
  "minor-progression": "Minor Progression",
  "solar-arc": "Solar Arc",
  "solar-average": "Average Returns",
  "harmonic": "Harmonic chart",
  "profections": "Profections",
  "synastry": "Synastry",
};

export type WorkspaceDocument = {
  id: string;
  parentDocumentId: string | null;
  /** This document's saved event identity; descendants may only inherit notes. */
  savedEventId?: string | null;
  /** Stable semantic title key for daemon documents (table.<id>, supplementary.*).
   * When present, chrome renders the live locale instead of a baked title. */
  titleKey?: string | null;
  /**
   * Radix = a chart loaded from disk by name.
   * Here-now = File -> Here and Now horary/current chart.
   * Supplementary = derived from a parent radix (transit/SR/LR/progression/arc/synastry).
   * Astrocart = a map view of the radix's planetary lines (iframe surface, not a wheel).
   * Directions = the Primary Directions list (a dated-directions table, not a wheel).
   * Astrolabe = the planispheric astrolabe (a Canvas2D projection surface, not a wheel).
   * Astrolog sphere = Astrolog-style chart sphere projection surface (not a wheel).
   * Ephemeris = the Graphic Ephemeris (a Canvas2D year plot, not a wheel).
   * Transit search = a result table/form surface backed by the Python search engine.
   * Ascensional transits = chart-backed AT child with a daemon-owned list payload.
   * Table = a generic embedded Morinus table whose rows come from the daemon.
   */
  kind:
    | "radix"
    | "here-now"
    | "supplementary"
    | "astrocart"
    | "directions"
    | "astrolabe"
    | "astrolog-sphere"
    | "ephemeris"
    | "transit-search"
    | "table";
  /** Hors.jsonl chart name for the root radix of this branch. */
  sourceName: string;
  /** Supplementary feature for derived docs. */
  supplementaryFeatureKind?: SupplementaryKind;
  /** Daemon-owned chart rendering layer. "zodiac" is the ordinary wheel. */
  chartVisualMode?: "zodiac" | "mdo" | "mundane" | "ascensional_transits" | string;
  chartPresentation?: import("@/lib/chart/types").ChartPresentation;
  /** Internal daemon launch route for chart-session specializations. */
  launcherKind?: string;
  /** For synastry: the second radix's source name (outer ring). */
  comparisonSourceName?: string;
  /** Daemon-owned relationship mode for synastry/composite documents. */
  compoundKind?: string | null;
  /** Daemon-owned composite variant, when compoundKind is composite_from_synastry. */
  compositeVariant?: string | null;
  /** Optional anchor datetime (ISO) — null/undefined means "now". Used for
   * time-stepped supplementary kinds (transit/SR/LR/progression/arc). */
  displayDatetime?: string;
  /** Signified real cursor for symbolic progression/PD children, daemon-owned. */
  symbolicTime?: SymbolicTimeReadout | null;
  /** Daemon-formatted wx-style runtime suffix for sidebar document rows. */
  tabSuffix?: string;
  /** Horary/here-now docs use the wx "Name (suffix)" tab format. */
  isHorary?: boolean;
  /** Saved horary lens (chrt.interpretation) — adopted into inspectorLens on
   * activation (morin.py:9073-9083). Horary docs only. */
  interpretation?: {
    discipline: string;
    theme: string;
    context?: Record<string, unknown> | null;
  } | null;
  supplementaryBinding?: SupplementaryBindingPayload;
  /** Transit-search tabs may be seeded from a clicked chart glyph. */
  searchInitialSignificatorId?: string | null;
  searchInitialLabel?: string;
  searchInitialGlyph?: string;
  directionsCustomSignificator?: DirectionCustomSignificator | null;
  directionsDefaultDirection?: number | null;
  tableId?: string | null;
  /** Astrocart docs opened via "Show Eclipse Path on Map" carry the solar
   * eclipse to overlay (wx AstrocartPanel eclipse_event, morin.py:16198-16227). */
  eclipseEvent?: { jdUt: number; retflag: number } | null;
  ascensionalApplyPrecession?: boolean | null;
  title: string;
  /** Daemon-reported unsaved-changes flag (slice 3). Drives the sidebar dirty
   * dot. Absent on client-overlay docs (synastry/astrocart never dirty). */
  dirty?: boolean;
  /** Daemon-reported backing file path (empty for ephemeral charts). Used to
   * mirror the close-prompt "file-backed" predicate (morin.py:11536). */
  fpath?: string;
  saveName?: string;
  /** Daemon runtime launcher gate for this document's session. View-only
   * children may have no chart session; callers can fall back to their parent
   * radix document's gate for sidebar/menu launchers. */
  enabledActions?: Record<string, boolean>;
  /** The bottom-pane tables this chart shows unavailable (daemon
   * bottomPaneUnavailable): left out of the pane's document, kept in its list. */
  bottomPaneUnavailable?: readonly string[];
};

/** Open the chart editor for a document, optionally with a session the
 * caller already fetched (the chart events pane checks its lane first). */
export type ChartEditorRequest = {
  documentId: string;
  intent?: "new-event";
  session?: EditorSession;
};

/** Resolve a daemon document's stable semantic title in the active locale.
 * Raw titles remain the fallback for user names and data-bearing titles. */
export function localizedWorkspaceDocumentTitle(
  doc: WorkspaceDocument,
  translate?: (key: string) => string,
): string {
  const raw = doc.title.replace(/\s*\*$/, "").trim();
  if (!translate || !doc.titleKey) return raw;
  const localized = translate(doc.titleKey);
  return localized && localized !== doc.titleKey ? localized : raw;
}

type WorkspaceState = {
  // Per-chart-canvas UX state (client-only)
  hoveredRegion: HoverRegion | null;
  inspectorActiveRegion: HoverRegion | null;
  transitSearchPane: TransitSearchPaneState | null;
  transitListPane: TransitListPaneState | null;
  transitListPreferencesByDocument: Record<string, TransitListPreferences>;
  sidebarListPreferenceDefaults: SidebarListPreferencesPayload | null;
  sidebarListPreferencesHydrated: boolean;
  directionsPane: DirectionsPaneState | null;
  secondaryProgressionsPreferencesByDocument: Record<string, SecondaryProgressionsPreferences>;
  timeLordPane: TimeLordPaneState | null;
  zodiacalReleasingPane: ZodiacalReleasingPaneState | null;
  firdariaPane: FirdariaPaneState | null;
  decennialsPane: DecennialsPaneState | null;
  profectionsPane: ProfectionsPaneState | null;
  eclipsesPane: EclipsesPaneState | null;
  pdPositionsPane: PdPositionsPaneState | null;
  synodicCyclesPane: SynodicCyclesPaneState | null;
  synodicListPreferencesByDocument: Record<string, SynodicListPreferences>;
  chartEventsPane: ChartEventsPaneState | null;
  aspectListPane: AspectListPaneState | null;
  aspectListPreferencesByDocument: Record<string, AspectListPreferences>;
  calendarPane: CalendarPaneState | null;
  calendarViewDate: string | null;
  calendarView: CalendarView;
  calendarEvents: CalendarEventState[] | null;
  astrocartControlsPane: AstrocartControlsPaneState | null;
  ephemerisControlsPane: EphemerisControlsPaneState | null;
  featureCatalogPane: FeatureCatalogPaneState | null;
  /** The titlebar List glyph: whether the active tab has a list, and whether it shows. */
  /** The tab's remembered list (null when it has none that fits) and whether a list shows. */
  sidebarList: SidebarListState;
  timedChartListRowLinkDocumentIds: Record<string, true>;

  // Click-to-toggle aspects selection state — PURE UI interaction state (the
  // desktop's morin._click_aspect_planet equivalent). The daemon owns the
  // option flags + aspect data; the skin owns which body is selected and
  // whether all aspects are hidden. Ephemeral (session-only).
  //   • selectedAspectBody: body/point key whose aspects render exclusively, or null.
  //   • hideAllAspects: the midband_empty / A "hide all" gate.
  //   • minorOnlyAspects: M's inner-wheel exception while that gate stays shut
  //     for comparison/transit aspects.
  // Selecting a target clears hideAllAspects and vice-versa (mutually exclusive,
  // mirroring morin._on_chart_click_for_aspects' single _click_aspect_planet).
  selectedAspectBody: string | null;
  hideAllAspects: boolean;
  minorOnlyAspects: boolean;
  aspectViews: Record<string, AspectViewState>;

  // Inspector Zone B — the active interpretation lens (discipline/theme/context)
  // that pack alerts evaluate against. PRESENTATION-only cursor: the daemon owns
  // the alert CONTENT (elections/horary rule-engine verdicts); the skin owns
  // only which lens is selected. Null == no lens → no alerts section (valid;
  // matches morin._refresh_pack_alerts clearing on no discipline/theme). A lens
  // picker surface can drive this later — it is not built here.
  inspectorLens: { discipline: string; theme: string; context?: Record<string, unknown> } | null;

  // Corpus rule-pack filter version. Bumped after a successful pack toggle
  // (POST /api/corpus/packs/active) so consumers of the daemon-side active-pack
  // filter (Zone B pack alerts) refetch — the web twin of wx re-firing the
  // interpretation callback in _on_pack_toggled (workspace_shell.py:2558-2569).
  // The filter ITSELF lives in the daemon (rule_engine); this is a cache nonce.
  packsVersion: number;

  // Corpus semantic-profile version. This is separate from packsVersion:
  // changing geometry/orb doctrine must re-evaluate visible alerts, but it
  // does not change which disciplines or themes the active packs provide.
  semanticProfileVersion: number;

  // Runtime state for timed-list row actions. The saved QuickCharts option only
  // seeds this default; the chart context-menu "Show Radix" item can flip it
  // during a work session without mutating chart/session truth.
  timedChartShowRadix: boolean;

  // Daemon-owned Options default for primary Aspect List perfection links.
  aspectListPerfectionLinkMode: "transits" | "secondary";

  // Synastry-partner picker bridge. The picker is a standalone Tauri window,
  // but the radix-wheel context menu still needs to trigger it without
  // prop-drilling through the chart-surface tree. home-client registers its
  // picker opener here; the menu calls requestSynastryPartner. Ephemeral.
  synastryPartnerRequester:
    | ((radix: WorkspaceDocument) => void)
    | null;

  // Chart editor bridge. The editor dialog is local React state in home-client;
  // the toolbar pencil, Chart > Data and the chart events pane open it through
  // the opener home-client registers here. Ephemeral (a function).
  chartEditorRequester: ((request: ChartEditorRequest) => void) | null;

  // UX-state actions
  setHoveredRegion: (region: HoverRegion | null) => void;
  setInspectorActiveRegion: (region: HoverRegion | null) => void;
  openTransitSearchPane: (state: TransitSearchPaneState) => void;
  closeTransitSearchPane: () => void;
  openTransitListPane: (state: TransitListPaneState) => void;
  closeTransitListPane: () => void;
  setTransitListPreferences: (
    documentId: string,
    patch: Partial<TransitListPreferences>,
  ) => void;
  hydrateSidebarListPreferences: (
    preferences: SidebarListPreferencesPayload,
  ) => void;
  openDirectionsPane: (state: DirectionsPaneState) => void;
  setDirectionsPaneView: (view: DirectionsPaneView) => void;
  closeDirectionsPane: () => void;
  setSecondaryProgressionsPreferences: (
    documentId: string,
    patch: Partial<SecondaryProgressionsPreferences>,
  ) => void;
  openTimeLordPane: (state: TimeLordPaneState) => void;
  closeTimeLordPane: () => void;
  openZodiacalReleasingPane: (state: ZodiacalReleasingPaneState) => void;
  closeZodiacalReleasingPane: () => void;
  openFirdariaPane: (state: FirdariaPaneState) => void;
  closeFirdariaPane: () => void;
  openDecennialsPane: (state: DecennialsPaneState) => void;
  closeDecennialsPane: () => void;
  openProfectionsPane: (state: ProfectionsPaneState) => void;
  closeProfectionsPane: () => void;
  openEclipsesPane: (state: EclipsesPaneState) => void;
  closeEclipsesPane: () => void;
  openPdPositionsPane: (state: PdPositionsPaneState) => void;
  closePdPositionsPane: () => void;
  openSynodicCyclesPane: (state: SynodicCyclesPaneState) => void;
  closeSynodicCyclesPane: () => void;
  setSynodicListPreferences: (
    documentId: string,
    patch: Partial<SynodicListPreferences>,
  ) => void;
  openChartEventsPane: (state: ChartEventsPaneState) => void;
  closeChartEventsPane: () => void;
  openAspectListPane: (state: AspectListPaneState) => void;
  closeAspectListPane: () => void;
  setAspectListPreferences: (
    documentId: string,
    patch: Partial<AspectListPreferences>,
  ) => void;
  openCalendarPane: (state: CalendarPaneState) => void;
  closeCalendarPane: () => void;
  setCalendarViewDate: (date: string) => void;
  setCalendarView: (view: CalendarView) => void;
  setCalendarEvents: (events: CalendarEventState[]) => void;
  openAstrocartControlsPane: (state: AstrocartControlsPaneState) => void;
  closeAstrocartControlsPane: () => void;
  openEphemerisControlsPane: (state: EphemerisControlsPaneState) => void;
  closeEphemerisControlsPane: () => void;
  openFeatureCatalogPane: () => void;
  openHelpPane: () => void;
  openLegalDocumentPane: (document: "license" | "notices") => void;
  openWhatsNewPane: (version: string, notes: string) => void;
  closeFeatureCatalogPane: () => void;
  /** I, the title-bar Inspector glyph, a map's Map button, the ephemeris controls button: show the home, or hide the sidebar from it. */
  toggleInspector: () => void;
  /** The title-bar List glyph: brings back the tab's last list, or closes the list showing. */
  toggleList: () => void;
  /** Inspector on top of the active tab's history (touch layout). */
  openInspector: () => void;
  closeInspector: () => void;
  /** The Notes toggle; Notes opens beside an Inspector on top. */
  toggleNotes: (focusRequest?: NotesFocusRequest) => void;
  closeNotes: () => void;
  openChartStyleLab: () => void;
  closeChartStyleLab: () => void;
  /** The sash dragged shut and the phone's chart changes: hides the sidebar, every tab's memory kept. Returns whether it was open. */
  closeSidebar: () => boolean;
  /** Esc: the view showing gives way to the tab's home (on the phone the sheet closes). Returns whether anything changed. */
  showSidebarHome: () => boolean;
  /** The sidebar's corner X: a view goes home, Notes closes, the home hides the sidebar. */
  closeShownView: () => void;
  /** A launcher that switches to `documentId` before the daemon confirms: its opens belong to that tab. */
  targetPanesAt: (documentId: string | null) => void;
  reconcileWorkspaceChrome: (documents: WorkspaceDocument[]) => void;
  applyWorkspaceOpenResult: (
    result: WorkspaceOpenResult,
    options?: { preserveRightPane?: boolean },
  ) => void;
  /** Apply a timed-chart open (list row link / row context menu). The retained
   * source pane stays open for both successful and unsuccessful opens. The
   * opened document id is marked so cursor-aware lists do not adopt its datetime as their focus.
   * Stepping the opened chart later clears the mark so source-live follow
   * resumes from its meaningful cursor. */
  applyTimedChartOpenResult: (result: WorkspaceOpenResult) => void;

  /** Toggle the exclusive-aspect click target for a body key. Same body → clear
   * (toggle off); different body → switch; either way clears hideAllAspects.
   * Port of morin._on_chart_click_for_aspects body branch (morin.py:4286-4293). */
  toggleSelectedAspectBody: (bodyKey: string, documentId?: string) => void;
  /** Toggle the midband_empty "hide all aspects" state; clears any body
   * selection. Port of the hide_all branch (morin.py:4257-4258). */
  toggleHideAllAspects: (documentId?: string) => void;
  /** Toggle M's inner-wheel minor-only exception without opening A's
   * comparison/transit gate. Has an effect only while hideAllAspects is set. */
  toggleMinorOnlyAspects: (documentId?: string) => void;
  /** Clear all click-aspect selection (back to normal render). */
  clearAspectSelection: (documentId?: string) => void;

  /** Set (or clear) the active Zone B interpretation lens. Presentation-only. */
  setInspectorLens: (
    lens: { discipline: string; theme: string; context?: Record<string, unknown> } | null,
  ) => void;

  /** Set the chart-context "Show Radix" comparison lens for timed opens. */
  setTimedChartShowRadix: (value: boolean) => void;
  setAspectListPerfectionLinkMode: (value: "transits" | "secondary") => void;

  /** Signal that the daemon-side active-pack filter changed (after a toggle)
   * so pack-alert consumers refetch. */
  bumpPacksVersion: () => void;

  /** Signal that corpus geometry/orb doctrine changed without invalidating
   * the active-pack-gated discipline/theme catalog. */
  bumpSemanticProfileVersion: () => void;

  /** Register (or clear) the synastry-partner picker opener. home-client sets
   * this to its setPicker-based opener on mount. */
  setSynastryPartnerRequester: (
    fn: ((radix: WorkspaceDocument) => void) | null,
  ) => void;
  /** Invoke the registered synastry-partner picker for a radix (no-op if none
   * registered). Called by the radix-wheel context menu's Synastry item. */
  requestSynastryPartner: (radix: WorkspaceDocument) => void;

  /** Register (or clear) the chart editor opener (home-client, on mount). */
  setChartEditorRequester: (fn: ((request: ChartEditorRequest) => void) | null) => void;
  /** Open the chart editor for a document; the daemon decides what it edits. */
  requestChartEditor: (request: ChartEditorRequest) => void;
};

const EMPTY_RIGHT_PANES = {
  transitSearchPane: null,
  transitListPane: null,
  directionsPane: null,
  timeLordPane: null,
  zodiacalReleasingPane: null,
  firdariaPane: null,
  decennialsPane: null,
  profectionsPane: null,
  eclipsesPane: null,
  pdPositionsPane: null,
  synodicCyclesPane: null,
  chartEventsPane: null,
  aspectListPane: null,
  calendarPane: null,
  astrocartControlsPane: null,
  ephemerisControlsPane: null,
  featureCatalogPane: null,
} satisfies Pick<WorkspaceState, RightPaneKey>;

// Every pane open is a sidebar command on the target tab. An open also brings
// a minimized touch-layout view back.
function openPane<K extends RightPaneKey>(
  key: K,
  requested: Exclude<WorkspaceState[K], null>,
  remountOnSemanticChange = false,
): void {
  restoreTouchPane();
  const tab = commandTab();
  const existing = sidebarModel.paneOf(sidebar, tab, key) as Record<string, unknown> | null;
  const next = (
    remountOnSemanticChange
      ? { ...requested, openSeq: Number(existing?.openSeq ?? 0) + 1 }
      : requested
  ) as Exclude<WorkspaceState[K], null>;
  if (existing && sameRetainedPaneActivation(existing, next as Record<string, unknown>)) {
    dispatchSidebar(sidebarModel.openView(sidebar, tab, { kind: key, pane: existing }));
    return;
  }
  noteTouchPaneOpened(next);
  dispatchSidebar(sidebarModel.openView(sidebar, tab, { kind: key, pane: next }));
}

function openFreshPane<K extends RightPaneKey>(key: K, value: Exclude<WorkspaceState[K], null>): void {
  restoreTouchPane();
  noteTouchPaneOpened(value);
  dispatchSidebar(sidebarModel.openView(sidebar, commandTab(), { kind: key, pane: value }));
}

// A view that must finish something before it closes (Notes flushes its
// editor) registers its own close; the corner X runs it instead of the model.
const sidebarCloseHandlers = new Map<string, () => void>();

/** Register the close the corner X runs while `kind` shows; returns the unregister. */
export function registerSidebarCloseHandler(kind: "notes", close: () => void): () => void {
  sidebarCloseHandlers.set(kind, close);
  return () => {
    if (sidebarCloseHandlers.get(kind) === close) sidebarCloseHandlers.delete(kind);
  };
}

/** Notes closed from outside its pane (the sash dragged shut): its editor flushes first, as with its own X. */
export function requestCloseSidebarNotes(): void {
  const handler = sidebarCloseHandlers.get("notes");
  if (handler) handler();
  else useWorkspaceStore.getState().closeNotes();
}

// A close gives way to the tab's home; on the phone, where views are sheets, it hides the sidebar.
function closePane(key: RightPaneKey | "inspector" | "notes" | "lab"): void {
  const tab = commandTab();
  dispatchSidebar(sidebarModel.closeView(sidebar, tab, key, viewFits, homeView(tab), mobileLayoutMatches()));
}

function nextOpenSeq(key: RightPaneKey): number {
  const pane = sidebarModel.paneOf(sidebar, commandTab(), key) as { openSeq?: number } | null;
  return (pane?.openSeq ?? 0) + 1;
}

function applyDaemonWorkspaceOpenResult(
  result: WorkspaceOpenResult,
  options?: { preserveRightPane?: boolean; incrementalDocuments?: boolean },
): Partial<WorkspaceState> {
  // A timed row open keeps its originating list: the destination tab gets it on top.
  if (options?.preserveRightPane) pendingInheritFrom = sidebarTab;
  const activeDocumentId = result.activeDocumentId ?? result.documentId ?? null;
  if (result.documents) {
    if (options?.incrementalDocuments) {
      useDaemonWorkspaceStore.getState()._applyOpenedDocument({
        documents: result.documents,
        documentId: result.documentId,
        activeDocumentId,
      });
    } else {
      useDaemonWorkspaceStore.getState()._applyState(result.documents, activeDocumentId);
    }
  }
  if (activeDocumentId && result.snapshot) {
    useDaemonWorkspaceStore.getState().pushCommandSnapshot(activeDocumentId, result.snapshot);
  }
  pendingInheritFrom = undefined;
  return {};
}

function defaultFollowPolicyForPane(
  documentId: string,
  cursorDocumentId?: string | null,
  focusDatetime?: string | null,
): ListFollowPolicy {
  return sourceLiveFollowPolicy({
    sourceDocumentId: documentId,
    cursorDocumentId: cursorDocumentId ?? documentId,
    focusDatetime: focusDatetime ?? null,
  });
}

function reconcileWorkspaceChromeState(
  state: WorkspaceState,
  documents: WorkspaceDocument[],
): Partial<WorkspaceState> {
  // Persistent workshell rule: the chart frame may activate any document, but
  // companion panes live until their owning document leaves the daemon tree.
  const documentIds = new Set(documents.map((doc) => doc.id));
  const next: Partial<WorkspaceState> = {};
  let changed = false;

  // Row-link marks for documents that left the tree are dead — prune them so
  // the map cannot grow across a long session.
  const staleLinkIds = Object.keys(state.timedChartListRowLinkDocumentIds).filter(
    (id) => !documentIds.has(id),
  );
  if (staleLinkIds.length > 0) {
    const pruned = { ...state.timedChartListRowLinkDocumentIds };
    for (const id of staleLinkIds) delete pruned[id];
    next.timedChartListRowLinkDocumentIds = pruned;
    changed = true;
  }

  const liveAspectViews = Object.fromEntries(Object.entries(state.aspectViews).filter(([id]) => documentIds.has(id)));
  if (Object.keys(liveAspectViews).length !== Object.keys(state.aspectViews).length) {
    next.aspectViews = liveAspectViews;
    changed = true;
  }
  return changed ? next : {};
}

export const useWorkspaceStore = create<WorkspaceState>()((set, get) => ({
  hoveredRegion: null,
  inspectorActiveRegion: null,
  transitSearchPane: null,
  transitListPane: null,
  transitListPreferencesByDocument: {},
  sidebarListPreferenceDefaults: null,
  sidebarListPreferencesHydrated: false,
  directionsPane: null,
  secondaryProgressionsPreferencesByDocument: {},
  timeLordPane: null,
  zodiacalReleasingPane: null,
  firdariaPane: null,
  decennialsPane: null,
  profectionsPane: null,
  eclipsesPane: null,
  pdPositionsPane: null,
  synodicCyclesPane: null,
  synodicListPreferencesByDocument: {},
  chartEventsPane: null,
  aspectListPane: null,
  aspectListPreferencesByDocument: {},
  calendarPane: null,
  calendarViewDate: null,
  calendarView: "month",
  calendarEvents: null,
  astrocartControlsPane: null,
  ephemerisControlsPane: null,
  featureCatalogPane: null,
  sidebarList: NO_SIDEBAR_LIST,
  timedChartListRowLinkDocumentIds: {},
  selectedAspectBody: null,
  hideAllAspects: false,
  minorOnlyAspects: false,
  aspectViews: {},
  inspectorLens: null,
  packsVersion: 0,
  semanticProfileVersion: 0,
  timedChartShowRadix: false,
  aspectListPerfectionLinkMode: "transits",
  synastryPartnerRequester: null,
  chartEditorRequester: null,

  setHoveredRegion: (region) => {
    if (hoverRegionKey(get().hoveredRegion) === hoverRegionKey(region)) return;
    set({ hoveredRegion: region });
  },
  setInspectorActiveRegion: (region) => set({ inspectorActiveRegion: region }),
  openTransitSearchPane: (state) =>
    openPane("transitSearchPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
        significatorId: state.significatorId ?? null,
        chartRole: state.chartRole ?? null,
        customPoints: state.customPoints ?? [],
      }),
  closeTransitSearchPane: () => closePane("transitSearchPane"),
  openTransitListPane: (state) =>
    openPane("transitListPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
        focusDatetime: state.focusDatetime ?? null,
      }, true),
  closeTransitListPane: () => closePane("transitListPane"),
  setTransitListPreferences: (documentId, patch) => {
    set((current) => {
      const defaults =
        current.sidebarListPreferenceDefaults ?? DEFAULT_SIDEBAR_LIST_PREFERENCES;
      const next = {
        ...(current.transitListPreferencesByDocument[documentId] ??
          defaults.transitList),
        ...patch,
      };
      return {
        transitListPreferencesByDocument: {
          ...current.transitListPreferencesByDocument,
          [documentId]: next,
        },
        sidebarListPreferenceDefaults: {
          ...defaults,
          transitList: {
            ...defaults.transitList,
            ...patch,
          },
        },
      };
    });
    persistSidebarListPreferencePatch({ transitList: patch });
  },
  hydrateSidebarListPreferences: (preferences) =>
    set((current) => ({
      sidebarListPreferenceDefaults:
        current.sidebarListPreferenceDefaults ?? preferences,
      sidebarListPreferencesHydrated: true,
    })),
  openDirectionsPane: (state) =>
    openPane("directionsPane", {
        ...state,
        followPolicy:
          state.followPolicy ??
          defaultFollowPolicyForPane(
            state.documentId,
            state.cursorDocumentId ?? state.documentId,
            state.focusDatetime ?? null,
          ),
      }, true),
  setDirectionsPaneView: (view) => {
    const pane = get().directionsPane;
    if (!pane || (pane.view?.tab === view.tab && pane.view?.surface === view.surface)) return;
    // A view patch, not a new activation: no openSeq bump or remount.
    dispatchSidebar(sidebarModel.patchView(sidebar, commandTab(), "directionsPane", { ...pane, view }));
  },
  closeDirectionsPane: () => closePane("directionsPane"),
  setSecondaryProgressionsPreferences: (documentId, patch) => {
    set((current) => {
      const defaults =
        current.sidebarListPreferenceDefaults ?? DEFAULT_SIDEBAR_LIST_PREFERENCES;
      const next = {
        ...(current.secondaryProgressionsPreferencesByDocument[documentId] ??
          defaults.secondaryProgressions),
        ...patch,
      };
      return {
        secondaryProgressionsPreferencesByDocument: {
          ...current.secondaryProgressionsPreferencesByDocument,
          [documentId]: next,
        },
        sidebarListPreferenceDefaults: {
          ...defaults,
          secondaryProgressions: {
            ...defaults.secondaryProgressions,
            ...patch,
          },
        },
      };
    });
    persistSidebarListPreferencePatch({ secondaryProgressions: patch });
  },
  openTimeLordPane: (state) =>
    openPane("timeLordPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
      }),
  closeTimeLordPane: () => closePane("timeLordPane"),
  openZodiacalReleasingPane: (state) =>
    openPane("zodiacalReleasingPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
      }),
  closeZodiacalReleasingPane: () => closePane("zodiacalReleasingPane"),
  openFirdariaPane: (state) =>
    openPane("firdariaPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
      }),
  closeFirdariaPane: () => closePane("firdariaPane"),
  openDecennialsPane: (state) =>
    openPane("decennialsPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
      }),
  closeDecennialsPane: () => closePane("decennialsPane"),
  openProfectionsPane: (state) =>
    openPane("profectionsPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
      }),
  closeProfectionsPane: () => closePane("profectionsPane"),
  openEclipsesPane: (state) =>
    openPane("eclipsesPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
      }),
  closeEclipsesPane: () => closePane("eclipsesPane"),
  openPdPositionsPane: (state) =>
    openPane("pdPositionsPane", state),
  closePdPositionsPane: () => closePane("pdPositionsPane"),
  openSynodicCyclesPane: (state) =>
    openPane("synodicCyclesPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
        focusDatetime: state.focusDatetime ?? null,
      }, true),
  closeSynodicCyclesPane: () => closePane("synodicCyclesPane"),
  setSynodicListPreferences: (documentId, patch) => {
    set((current) => {
      const defaults =
        current.sidebarListPreferenceDefaults ?? DEFAULT_SIDEBAR_LIST_PREFERENCES;
      const next = {
        ...(current.synodicListPreferencesByDocument[documentId] ??
          defaults.synodicList),
        ...patch,
      };
      return {
        synodicListPreferencesByDocument: {
          ...current.synodicListPreferencesByDocument,
          [documentId]: next,
        },
        sidebarListPreferenceDefaults: {
          ...defaults,
          synodicList: {
            ...defaults.synodicList,
            ...patch,
          },
        },
      };
    });
    persistSidebarListPreferencePatch({ synodicList: patch });
  },
  openChartEventsPane: (state) => openPane("chartEventsPane", state),
  closeChartEventsPane: () => closePane("chartEventsPane"),
  openAspectListPane: (state) =>
    openPane("aspectListPane", {
        ...state,
        followPolicy: state.followPolicy ?? defaultFollowPolicyForPane(state.documentId),
        focusDatetime: state.focusDatetime ?? null,
      }, true),
  closeAspectListPane: () => closePane("aspectListPane"),
  setAspectListPreferences: (documentId, patch) => {
    set((current) => {
      const defaults =
        current.sidebarListPreferenceDefaults ?? DEFAULT_SIDEBAR_LIST_PREFERENCES;
      const next = {
        ...(current.aspectListPreferencesByDocument[documentId] ??
          defaults.aspectList),
        ...patch,
      };
      return {
        aspectListPreferencesByDocument: {
          ...current.aspectListPreferencesByDocument,
          [documentId]: next,
        },
        sidebarListPreferenceDefaults: {
          ...defaults,
          aspectList: {
            ...defaults.aspectList,
            ...patch,
          },
        },
      };
    });
    persistSidebarListPreferencePatch({ aspectList: patch });
  },
  openCalendarPane: (state) =>
    openPane("calendarPane", state),
  closeCalendarPane: () => closePane("calendarPane"),
  setCalendarViewDate: (date) =>
    set((current) => (current.calendarViewDate === date ? current : { calendarViewDate: date })),
  setCalendarView: (view) =>
    set((current) => (current.calendarView === view ? current : { calendarView: view })),
  setCalendarEvents: (events) => set({ calendarEvents: events }),
  openAstrocartControlsPane: (state) => openFreshPane("astrocartControlsPane", state),
  closeAstrocartControlsPane: () => closePane("astrocartControlsPane"),
  openEphemerisControlsPane: (state) =>
    openPane("ephemerisControlsPane", state),
  closeEphemerisControlsPane: () => closePane("ephemerisControlsPane"),
  openFeatureCatalogPane: () =>
    openFreshPane("featureCatalogPane", { content: "features", openSeq: nextOpenSeq("featureCatalogPane") }),
  openHelpPane: () =>
    openFreshPane("featureCatalogPane", { content: "help", openSeq: nextOpenSeq("featureCatalogPane") }),
  openLegalDocumentPane: (document) =>
    openFreshPane("featureCatalogPane", { content: document, openSeq: nextOpenSeq("featureCatalogPane") }),
  openWhatsNewPane: (version, notes) =>
    openFreshPane("featureCatalogPane", { content: "whats-new", version, notes, openSeq: nextOpenSeq("featureCatalogPane") }),
  closeFeatureCatalogPane: () => closePane("featureCatalogPane"),
  toggleInspector: () => {
    const tab = commandTab();
    dispatchSidebar(sidebarModel.toggleInspector(sidebar, tab, viewFitsTab(tab), homeView(tab)));
  },
  toggleList: () => dispatchSidebar(sidebarModel.toggleList(sidebar, commandTab(), viewFits)),
  openInspector: () => dispatchSidebar(sidebarModel.showInspector(sidebar, commandTab(), viewFits)),
  closeInspector: () => closePane("inspector"),
  toggleNotes: (focusRequest) => {
    const tab = commandTab();
    const next = sidebarModel.toggleNotes(sidebar, tab, viewFits);
    const opening = next.open && sidebarModel.shownView(next, tab, viewFits)?.kind === "notes" &&
      !(sidebar.open && sidebarModel.shownView(sidebar, tab, viewFits)?.kind === "notes");
    if (opening) {
      restoreTouchPane();
      noteTouchPaneOpened("notes");
    }
    dispatchSidebar(next);
    if (opening && focusRequest) useFrameLayoutStore.setState({ notesFocusRequest: focusRequest });
  },
  closeNotes: () => closePane("notes"),
  openChartStyleLab: () => {
    restoreTouchPane();
    noteTouchPaneOpened("chart-style");
    dispatchSidebar(sidebarModel.openView(sidebar, commandTab(), { kind: "lab" }));
  },
  closeChartStyleLab: () => closePane("lab"),
  closeSidebar: () => {
    const wasOpen = sidebar.open;
    dispatchSidebar(sidebarModel.closeSidebar(sidebar));
    return wasOpen;
  },
  showSidebarHome: () => {
    const before = sidebar;
    if (mobileLayoutMatches()) dispatchSidebar(sidebarModel.closeSidebar(sidebar));
    else {
      const tab = commandTab();
      dispatchSidebar(sidebarModel.showHome(sidebar, tab, viewFitsTab(tab), homeView(tab)));
    }
    return sidebar !== before;
  },
  closeShownView: () => {
    const tab = commandTab();
    const fits = viewFitsTab(tab);
    const shown = sidebar.open ? sidebarModel.shownView(sidebar, tab, fits) : null;
    // Notes alone closes through its editor. Below the Inspector the X hides the sidebar instead.
    const notesBelowHome = shown?.kind === "notes" && "withInspector" in shown && shown.withInspector;
    const handler = shown && !notesBelowHome ? sidebarCloseHandlers.get(shown.kind) : undefined;
    if (handler) handler();
    else dispatchSidebar(sidebarModel.closeShownView(sidebar, tab, fits, homeView(tab)));
  },
  targetPanesAt: (documentId) => {
    paneTarget = documentId && documentId !== sidebarTab ? documentId : null;
  },
  reconcileWorkspaceChrome: (documents) => {
    const ids = new Set(documents.map((doc) => doc.id));
    dispatchSidebar(sidebarModel.pruneSidebar(sidebar, ids, (pane) => livePane(pane, ids)));
    set((state) => reconcileWorkspaceChromeState(state, documents));
  },
  applyWorkspaceOpenResult: (result, options) =>
    set(applyDaemonWorkspaceOpenResult(result, options)),
  applyTimedChartOpenResult: (result) => {
    const openedDocumentId = result.activeDocumentId ?? result.documentId ?? null;
    const workspaceOpenPatch = applyDaemonWorkspaceOpenResult(result, {
      preserveRightPane: true,
      incrementalDocuments: true,
    });
    set((state) => ({
      ...workspaceOpenPatch,
      ...(openedDocumentId && !state.timedChartListRowLinkDocumentIds[openedDocumentId]
        ? {
            timedChartListRowLinkDocumentIds: {
              ...state.timedChartListRowLinkDocumentIds,
              [openedDocumentId]: true as const,
            },
          }
        : {}),
    }));
  },
  toggleSelectedAspectBody: (bodyKey, documentId) =>
    set((state) => changeAspectView(state, documentId ?? useDaemonWorkspaceStore.getState().activeDocumentId, "body", bodyKey)),
  toggleHideAllAspects: (documentId) =>
    set((state) => changeAspectView(state, documentId ?? useDaemonWorkspaceStore.getState().activeDocumentId, "hide")),
  toggleMinorOnlyAspects: (documentId) =>
    set((state) => changeAspectView(state, documentId ?? useDaemonWorkspaceStore.getState().activeDocumentId, "minor")),
  clearAspectSelection: (documentId) =>
    set((state) => changeAspectView(state, documentId ?? useDaemonWorkspaceStore.getState().activeDocumentId, "clear")),
  setInspectorLens: (lens) => set({ inspectorLens: lens }),
  setTimedChartShowRadix: (value) => set({ timedChartShowRadix: value }),
  setAspectListPerfectionLinkMode: (value) => set({ aspectListPerfectionLinkMode: value }),
  bumpPacksVersion: () => set((state) => ({ packsVersion: state.packsVersion + 1 })),
  bumpSemanticProfileVersion: () => set((state) => ({
    semanticProfileVersion: state.semanticProfileVersion + 1,
  })),
  setSynastryPartnerRequester: (fn) => set({ synastryPartnerRequester: fn }),
  requestSynastryPartner: (radix) => {
    const fn = useWorkspaceStore.getState().synastryPartnerRequester;
    if (fn) fn(radix);
  },
  setChartEditorRequester: (fn) => set({ chartEditorRequester: fn }),
  requestChartEditor: (request) => {
    useWorkspaceStore.getState().chartEditorRequester?.(request);
  },
}));

// The right sidebar: one model in
// `src/lib/sidebar-model.ts`, changed only by the commands above, projected
// here onto the pane fields and the frame flags. Nothing else writes them.
let sidebarTab = useDaemonWorkspaceStore.getState().activeDocumentId;
let sidebarRadix = radixPaneOwner(useDaemonWorkspaceStore.getState().documents, sidebarTab);
let sidebar: SidebarState = startupSidebar();
// A launcher that activates another tab first: its opens belong to that tab
// while the daemon confirms the switch, and the sidebar already shows them.
let paneTarget: string | null = null;
// A timed row open in progress: the destination inherits this tab's view.
let pendingInheritFrom: string | null | undefined;

function startupSidebar(): SidebarState {
  const frame = useFrameLayoutStore.getState();
  const state = sidebarModel.initialSidebarState(frame.rightSidebarOpen);
  // A Notes pane open at quit comes back; any other view starts as Inspector.
  return frame.rightSidebarOpen && frame.notesPaneOpen
    ? sidebarModel.openView(state, sidebarTab, { kind: "notes", withInspector: frame.inspectorOpen })
    : state;
}

function commandTab(): string | null {
  return paneTarget ?? sidebarTab;
}

function activeSurfaces(tab: string | null) {
  const documents = useDaemonWorkspaceStore.getState().documents;
  const active = documents.find((doc) => doc.documentId === tab);
  // A daemon summary names a map by its launch route; its kind is always "chart".
  const map = active?.launcherKind === "astrocart" ? active : documents.find(
    (doc) => doc.documentId === active?.parentDocumentId && doc.launcherKind === "astrocart",
  );
  return {
    activeAstrocartDocumentId: map?.documentId ?? null,
    activeEphemerisDocumentId: active?.launcherKind === "ephemeris" ? active.documentId : null,
  };
}

/** The panes a map's own sidebar shows; anything else waits for a chart tab. */
const MAP_VIEWS = new Set(["astrocartControlsPane", "featureCatalogPane", "eclipsesPane"]);

/** Map and ephemeris controls show only on their own surface; a map shows only its own panes. */
function viewFitsTab(tab: string | null): sidebarModel.ViewFits {
  const surfaces = activeSurfaces(tab);
  return (view: SidebarView) => {
    if (surfaces.activeAstrocartDocumentId && !MAP_VIEWS.has(view.kind)) return false;
    if (!sidebarModel.isPaneView(view)) return true;
    const documentId = (view.pane as { documentId?: string }).documentId;
    if (view.kind === "astrocartControlsPane") return documentId === surfaces.activeAstrocartDocumentId;
    if (view.kind === "ephemerisControlsPane") return documentId === surfaces.activeEphemerisDocumentId;
    return true;
  };
}

// One home view object per surface document, so the projection keeps its identity.
const surfaceHomes = new Map<string, SidebarView>();

function surfaceHome(kind: "astrocartControlsPane" | "ephemerisControlsPane", documentId: string): SidebarView {
  const id = `${kind}:${documentId}`;
  let view = surfaceHomes.get(id);
  if (!view) {
    view = { kind, pane: { documentId } };
    surfaceHomes.set(id, view);
  }
  return view;
}

/** The tab's home: a map's or ephemeris's own controls, else the Inspector. */
function homeView(tab: string | null): SidebarView {
  const surfaces = activeSurfaces(tab);
  if (surfaces.activeAstrocartDocumentId) return surfaceHome("astrocartControlsPane", surfaces.activeAstrocartDocumentId);
  if (surfaces.activeEphemerisDocumentId) return surfaceHome("ephemerisControlsPane", surfaces.activeEphemerisDocumentId);
  return sidebarModel.INSPECTOR;
}

function viewFits(view: SidebarView): boolean {
  return viewFitsTab(commandTab())(view);
}

function dispatchSidebar(next: SidebarState): void {
  if (next === sidebar) return;
  sidebar = next;
  applySidebar();
}

/** Write the projection into the stores, by identity: an unchanged view writes nothing. */
function applySidebar(): void {
  const tab = commandTab();
  const fits = viewFitsTab(tab);
  const shown = sidebarModel.projectSidebar(sidebar, tab, fits, homeView(tab));
  const panes: Record<RightPaneKey, unknown> = { ...EMPTY_RIGHT_PANES };
  if (shown.paneKind) panes[shown.paneKind as RightPaneKey] = shown.pane;
  const current = useWorkspaceStore.getState();
  const frame = useFrameLayoutStore.getState();
  const panesChanged = RIGHT_PANE_KEYS.some((key) => current[key] !== panes[key]);
  const list = sidebarModel.listOf(sidebar, tab);
  const remembered = list !== null && "pane" in list && fits(list) ? list : null;
  const listShown = shown.paneKind !== null && sidebarModel.isListKind(shown.paneKind);
  const listChanged = current.sidebarList.list !== remembered || current.sidebarList.shown !== listShown;
  const frameChanged = frame.inspectorOpen !== shown.inspector || frame.notesPaneOpen !== shown.notes ||
    frame.styleEditorOpen !== shown.lab || frame.rightSidebarOpen !== sidebar.open;
  if (!panesChanged && !frameChanged && !listChanged) return;
  const kind = activeRightPaneModule({
    ...(panes as Pick<WorkspaceState, RightPaneKey>),
    inspectorOpen: shown.inspector,
    notesOpen: shown.notes,
    styleEditorOpen: shown.lab,
    ...activeSurfaces(tab),
  });
  if (kind) {
    const width = Math.max(frame.rightPaneWidth, rightPaneWidthPolicy(kind).minContentWidth);
    if (width !== frame.rightPaneWidth) frame.setRightPaneWidth(width);
  }
  if (frameChanged) {
    useFrameLayoutStore.setState({
      inspectorOpen: shown.inspector,
      notesPaneOpen: shown.notes,
      styleEditorOpen: shown.lab,
      rightSidebarOpen: sidebar.open,
      ...(shown.notes ? {} : { notesFocusRequest: null }),
    });
  }
  if (panesChanged || listChanged) {
    useWorkspaceStore.setState({
      ...(panesChanged ? (panes as Pick<WorkspaceState, RightPaneKey>) : {}),
      ...(listChanged ? { sidebarList: { list: remembered, shown: listShown } } : {}),
    });
  }
}

applySidebar();

useDaemonWorkspaceStore.subscribe((state, previous) => {
  if (state.documents === previous.documents && state.activeDocumentId === previous.activeDocumentId) return;
  let next = sidebar;
  const changedTab = state.activeDocumentId !== sidebarTab;
  const from = sidebarTab;
  const fromRadix = sidebarRadix;
  sidebarTab = state.activeDocumentId;
  sidebarRadix = radixPaneOwner(state.documents, sidebarTab);
  if (changedTab) {
    paneTarget = null;
    if (useFrameLayoutStore.getState().notesFocusRequest) useFrameLayoutStore.setState({ notesFocusRequest: null });
    next = sidebarModel.activateTab(next, {
      from,
      to: sidebarTab,
      owner: sidebarRadix,
      sameFamily: sidebarRadix !== null && sidebarRadix === fromRadix,
      inheritFrom: pendingInheritFrom,
      fits: viewFitsTab(sidebarTab),
      eventsFor: (owner) => ({ kind: "chartEventsPane", pane: { documentId: owner } }),
    });
    pendingInheritFrom = undefined;
  }
  // Prune after activation: a closed tab's history is still there to inherit.
  if (state.documents !== previous.documents) {
    const ids = new Set(state.documents.map((doc) => doc.documentId));
    next = sidebarModel.pruneSidebar(next, ids, (pane) => livePane(pane, ids));
    for (const [id, view] of surfaceHomes) {
      if (!ids.has((view as { pane: { documentId: string } }).pane.documentId)) surfaceHomes.delete(id);
    }
  }
  sidebar = next;
  applySidebar();
});

// A row-link mark freezes cursor-aware lists against the opened chart's
// datetime (list row link = chart command only). The moment the user steps that
// chart they are driving its meaningful cursor, so source-live follow resumes.
// The list remains retained; only its viewport anchor follows after step settle.
useDaemonWorkspaceStore.subscribe((state, prevState) => {
  const change = state.lastSessionChange;
  if (!change || change === prevState.lastSessionChange) return;
  if (change.changeReason !== "step") return;
  const marks = useWorkspaceStore.getState().timedChartListRowLinkDocumentIds;
  const steppedIds = [change.docId, ...change.rebuiltChildIds].filter(
    (id): id is string => typeof id === "string" && !!marks[id],
  );
  if (steppedIds.length === 0) return;
  const next = { ...marks };
  for (const id of steppedIds) delete next[id];
  useWorkspaceStore.setState({ timedChartListRowLinkDocumentIds: next });
});

/** Build a tree (root nodes + children) from the flat documents list. */
export type WorkspaceTreeNode = {
  doc: WorkspaceDocument;
  children: WorkspaceTreeNode[];
};

export function buildDocumentTree(docs: WorkspaceDocument[]): WorkspaceTreeNode[] {
  const childrenById = new Map<string | null, WorkspaceDocument[]>();
  for (const d of docs) {
    const k = d.parentDocumentId;
    if (!childrenById.has(k)) childrenById.set(k, []);
    childrenById.get(k)!.push(d);
  }
  const build = (parentId: string | null): WorkspaceTreeNode[] =>
    (childrenById.get(parentId) ?? []).map((doc) => ({
      doc,
      children: build(doc.id),
    }));
  return build(null);
}

/** Flatten the tree into ordered (node, depth) entries — for sidebar render. */
export function flattenDocumentTree(
  tree: WorkspaceTreeNode[],
  depth = 0,
): Array<{ node: WorkspaceTreeNode; depth: number }> {
  const out: Array<{ node: WorkspaceTreeNode; depth: number }> = [];
  for (const node of tree) {
    out.push({ node, depth });
    out.push(...flattenDocumentTree(node.children, depth + 1));
  }
  return out;
}
