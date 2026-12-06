// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { create } from "zustand";
import { persist } from "zustand/middleware";

// Global desktop frame geometry. Chart and right-pane changes never override
// the left sidebar; collapse is separate from its remembered expanded width.
export const SIDEBAR_MIN_WIDTH = 148;
export const SIDEBAR_MAX_WIDTH = 520;
export const SIDEBAR_STARTUP_WIDTH = 272;
export const SIDEBAR_COLLAPSE_THRESHOLD = 96;
export const RIGHT_PANE_MIN_WIDTH = 300;
export const RIGHT_PANE_STARTUP_WIDTH = 360;
export const RIGHT_PANE_COLLAPSE_THRESHOLD = SIDEBAR_COLLAPSE_THRESHOLD;
/** The bottom table pane under the chart, like an editor's terminal panel.
 * Its height cap: null is the default, 219 px (CSS; the header and five rows),
 * never above 30% of the chart area; a drag stores a height in px, persisted
 * (`bottomPaneCap`) through closing, full screen and relaunch. The pane is its
 * table's height up to the cap. */
export const BOTTOM_PANE_MIN_HEIGHT = 120;
/** Dragged below this, the pane closes (its height stays as it was). */
export const BOTTOM_PANE_COLLAPSE_THRESHOLD = 60;
/** A sash drag above this share of the chart area takes the pane full screen. */
export const BOTTOM_PANE_FULL_THRESHOLD = 0.5;

export function clampBottomPaneHeight(height: number): number {
  return Math.max(BOTTOM_PANE_MIN_HEIGHT, Math.round(height));
}
const RIGHT_PANE_COMPACT_LIST_MIN_WIDTH = 360;
const RIGHT_PANE_DENSE_LIST_MIN_WIDTH = RIGHT_PANE_COMPACT_LIST_MIN_WIDTH;
const RIGHT_PANE_DIRECTIONS_MIN_WIDTH = 330;
const RIGHT_PANE_SYNODIC_MIN_WIDTH = 420;
const RIGHT_PANE_STANDARD_TABLE_MIN_WIDTH = RIGHT_PANE_COMPACT_LIST_MIN_WIDTH;
const RIGHT_PANE_TIME_LORD_LIST_MIN_WIDTH = RIGHT_PANE_COMPACT_LIST_MIN_WIDTH;

export type RightPaneModuleKind =
  | "hover-inspector"
  | "chart-style"
  | "notes"
  | "inspector-notes"
  | "transit-search"
  | "directions"
  | "synodic-cycles"
  | "zodiacal-releasing"
  | "firdaria"
  | "decennials"
  | "profections"
  | "eclipses"
  | "pd-positions"
  | "chart-events"
  | "aspect-list"
  | "calendar"
  | "astrocart-controls"
  | "ephemeris-controls"
  | "feature-catalog";

export type RightPaneModuleRole =
  | "hover-inspector"
  | "text-pane"
  | "dense-event-list"
  | "symbolic-directions-list"
  | "standard-inspector-table"
  | "time-lord-table"
  | "calendar"
  | "configuration-pane";

export type RightPaneWidthPolicy = {
  kind: RightPaneModuleKind;
  role: RightPaneModuleRole;
  minContentWidth: number;
  preferredWidth: number;
};

export type SearchFiltersDock = "right" | "bottom";
export type PrimaryDirectionsSettingsDock = SearchFiltersDock;
export type LeftSidebarSize = "normal" | "larger" | "extra-large";
export type NotesFocusRequest = { opener: Element | null; documentId: string };

const RIGHT_PANE_WIDTH_POLICIES: Record<RightPaneModuleKind, RightPaneWidthPolicy> = {
  "hover-inspector": {
    kind: "hover-inspector",
    role: "hover-inspector",
    minContentWidth: 360,
    preferredWidth: 390,
  },
  "chart-style": {
    kind: "chart-style",
    role: "hover-inspector",
    minContentWidth: 360,
    preferredWidth: 390,
  },
  notes: {
    kind: "notes",
    role: "text-pane",
    minContentWidth: 360,
    preferredWidth: 420,
  },
  "inspector-notes": {
    kind: "inspector-notes",
    role: "text-pane",
    minContentWidth: 420,
    preferredWidth: 460,
  },
  "transit-search": {
    kind: "transit-search",
    role: "dense-event-list",
    minContentWidth: RIGHT_PANE_DENSE_LIST_MIN_WIDTH,
    preferredWidth: 640,
  },
  directions: {
    kind: "directions",
    role: "symbolic-directions-list",
    minContentWidth: RIGHT_PANE_DIRECTIONS_MIN_WIDTH,
    preferredWidth: 600,
  },
  "synodic-cycles": {
    kind: "synodic-cycles",
    role: "symbolic-directions-list",
    minContentWidth: RIGHT_PANE_SYNODIC_MIN_WIDTH,
    preferredWidth: 600,
  },
  "zodiacal-releasing": {
    kind: "zodiacal-releasing",
    role: "time-lord-table",
    minContentWidth: RIGHT_PANE_TIME_LORD_LIST_MIN_WIDTH,
    preferredWidth: 560,
  },
  firdaria: {
    kind: "firdaria",
    role: "time-lord-table",
    minContentWidth: RIGHT_PANE_TIME_LORD_LIST_MIN_WIDTH,
    preferredWidth: 520,
  },
  decennials: {
    kind: "decennials",
    role: "time-lord-table",
    minContentWidth: RIGHT_PANE_TIME_LORD_LIST_MIN_WIDTH,
    preferredWidth: 540,
  },
  profections: {
    kind: "profections",
    role: "time-lord-table",
    minContentWidth: RIGHT_PANE_TIME_LORD_LIST_MIN_WIDTH,
    preferredWidth: 540,
  },
  eclipses: {
    kind: "eclipses",
    role: "standard-inspector-table",
    minContentWidth: RIGHT_PANE_STANDARD_TABLE_MIN_WIDTH,
    preferredWidth: 640,
  },
  "pd-positions": {
    kind: "pd-positions",
    role: "standard-inspector-table",
    minContentWidth: 480,
    preferredWidth: 600,
  },
  "chart-events": {
    kind: "chart-events",
    role: "dense-event-list",
    minContentWidth: 360,
    preferredWidth: 390,
  },
  "aspect-list": {
    kind: "aspect-list",
    role: "standard-inspector-table",
    minContentWidth: RIGHT_PANE_STANDARD_TABLE_MIN_WIDTH,
    preferredWidth: 520,
  },
  calendar: {
    kind: "calendar",
    role: "calendar",
    minContentWidth: 420,
    preferredWidth: 680,
  },
  "astrocart-controls": {
    kind: "astrocart-controls",
    role: "configuration-pane",
    minContentWidth: 360,
    preferredWidth: 390,
  },
  "ephemeris-controls": {
    kind: "ephemeris-controls",
    role: "configuration-pane",
    minContentWidth: 280,
    preferredWidth: 320,
  },
  "feature-catalog": {
    kind: "feature-catalog",
    role: "text-pane",
    minContentWidth: 340,
    preferredWidth: 420,
  },
};

export function clampSidebarWidth(width: number): number {
  if (!Number.isFinite(width)) return SIDEBAR_STARTUP_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, width));
}

export function rightPaneWidthPolicy(kind: RightPaneModuleKind | null): RightPaneWidthPolicy {
  return kind ? RIGHT_PANE_WIDTH_POLICIES[kind] : RIGHT_PANE_WIDTH_POLICIES["hover-inspector"];
}

export function clampRightPaneWidth(
  width: number,
  policy?: Pick<RightPaneWidthPolicy, "minContentWidth">,
): number {
  if (!Number.isFinite(width)) return RIGHT_PANE_STARTUP_WIDTH;
  const minWidth = policy?.minContentWidth ?? RIGHT_PANE_MIN_WIDTH;
  return Math.max(minWidth, width);
}

type FrameLayoutState = {
  sidebarOpen: boolean;
  sidebarWidth: number;
  leftSidebarSize: LeftSidebarSize;
  sidebarDragging: boolean;
  rightPaneWidth: number;
  rightPaneDragging: boolean;
  /** The bottom pane's document (the Speculum, then its tiles) is open for
   * the active chart tab. */
  bottomPaneOpen: boolean;
  /** The section last scrolled to (the rail's active tab), restored on open. */
  bottomPaneSection: string | null;
  /** A request to scroll the document to a section (opening a table); `seq`
   * makes a repeated request for the same section a new one. Not persisted. */
  bottomPaneJump: { id: string; seq: number } | null;
  bottomPaneHeight: number | null;
  bottomPaneDragging: boolean;
  /** The document fills the chart frame (not persisted; closing the pane ends it). */
  bottomPaneFull: boolean;
  /** Right sidebar open (window state, persisted). The sidebar model in
   * workspace-store owns it and the three flags below; nothing else writes them. */
  rightSidebarOpen: boolean;
  inspectorOpen: boolean;
  notesPaneOpen: boolean;
  notesFocusRequest: NotesFocusRequest | null;
  styleEditorOpen: boolean;
  searchFiltersDock: SearchFiltersDock;
  /** Search fills the chart frame (not persisted; closing Search ends it). */
  searchPaneFull: boolean;
  /** Where the filters sit while Search fills the chart frame. */
  searchFullFiltersDock: SearchFiltersDock;
  primaryDirectionsSettingsDock: PrimaryDirectionsSettingsDock;
  /** Local chart presentation; null adopts the daemon's initial view. */
  dashboardView: boolean | null;
  /** The same for biwheels, composite and Davison charts (Shift+Tab): their
   * own choice, so the radix dashboard never opens them in the dashboard. */
  pairDashboardView: boolean | null;
  /** `pair`: switch the biwheel/composite/Davison view instead of the radix one. */
  toggleDashboardView: (initial: boolean, pair?: boolean) => void;

  setSidebarOpen: (open: boolean) => void;
  toggleSidebar: () => void;
  setSidebarWidth: (width: number) => void;
  setLeftSidebarSize: (size: LeftSidebarSize) => void;
  resetSidebarWidth: () => void;
  setSidebarDragging: (dragging: boolean) => void;
  setRightPaneWidth: (width: number) => void;
  resetRightPaneWidth: () => void;
  setRightPaneDragging: (dragging: boolean) => void;
  /** Open the document (if closed) and scroll it to `section`. */
  openBottomPane: (section: string) => void;
  closeBottomPane: () => void;
  setBottomPaneSection: (section: string) => void;
  setBottomPaneHeight: (height: number) => void;
  resetBottomPaneHeight: () => void;
  setBottomPaneDragging: (dragging: boolean) => void;
  setBottomPaneFull: (full: boolean) => void;
  setSearchFiltersDock: (dock: SearchFiltersDock) => void;
  setSearchPaneFull: (full: boolean) => void;
  setSearchFullFiltersDock: (dock: SearchFiltersDock) => void;
  setPrimaryDirectionsSettingsDock: (dock: PrimaryDirectionsSettingsDock) => void;
};

function persistedBool(value: unknown, fallback: boolean): boolean {
  return typeof value === "boolean" ? value : fallback;
}

function persistedNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function persistedPaneDock(value: unknown, fallback: SearchFiltersDock): SearchFiltersDock {
  return value === "right" || value === "bottom" ? value : fallback;
}

function persistedLeftSidebarSize(value: unknown): LeftSidebarSize {
  return value === "larger" || value === "extra-large" ? value : "normal";
}

export const useFrameLayoutStore = create<FrameLayoutState>()(
  persist(
    (set) => ({
      sidebarOpen: true,
      sidebarWidth: SIDEBAR_STARTUP_WIDTH,
      leftSidebarSize: "normal",
      sidebarDragging: false,
      rightPaneWidth: RIGHT_PANE_STARTUP_WIDTH,
      rightPaneDragging: false,
      bottomPaneOpen: false,
      bottomPaneSection: null,
      bottomPaneJump: null,
      bottomPaneHeight: null,
      bottomPaneDragging: false,
      bottomPaneFull: false,
      rightSidebarOpen: false,
      inspectorOpen: false,
      notesPaneOpen: false,
      notesFocusRequest: null,
      styleEditorOpen: false,
      searchFiltersDock: "bottom",
      searchPaneFull: false,
      searchFullFiltersDock: "right",
      primaryDirectionsSettingsDock: "bottom",
      dashboardView: null,
      pairDashboardView: null,
      toggleDashboardView: (initial, pair = false) => set((state) => (pair
        ? { pairDashboardView: !(state.pairDashboardView ?? initial) }
        : { dashboardView: !(state.dashboardView ?? initial) })),

      setSidebarOpen: (open) => set({ sidebarOpen: open }),
      toggleSidebar: () => set((state) => ({ sidebarOpen: !state.sidebarOpen })),
      setSidebarWidth: (width) => set({ sidebarWidth: clampSidebarWidth(width) }),
      setLeftSidebarSize: (size) => set({ leftSidebarSize: size }),
      resetSidebarWidth: () => set({ sidebarWidth: SIDEBAR_STARTUP_WIDTH }),
      setSidebarDragging: (dragging) => set({ sidebarDragging: dragging }),
      setRightPaneWidth: (width) => set({ rightPaneWidth: clampRightPaneWidth(width) }),
      resetRightPaneWidth: () => set({ rightPaneWidth: RIGHT_PANE_STARTUP_WIDTH }),
      setRightPaneDragging: (dragging) => set({ rightPaneDragging: dragging }),
      openBottomPane: (section) => set((state) => ({
        bottomPaneOpen: true,
        bottomPaneSection: section,
        bottomPaneJump: { id: section, seq: (state.bottomPaneJump?.seq ?? 0) + 1 },
      })),
      closeBottomPane: () => set({ bottomPaneOpen: false, bottomPaneFull: false, bottomPaneJump: null }),
      setBottomPaneSection: (section) => set((state) => (state.bottomPaneSection === section ? state : { bottomPaneSection: section })),
      setBottomPaneFull: (full) => set({ bottomPaneFull: full }),
      setBottomPaneHeight: (height) => set({ bottomPaneHeight: clampBottomPaneHeight(height) }),
      resetBottomPaneHeight: () => set({ bottomPaneHeight: null }),
      setBottomPaneDragging: (dragging) => set({ bottomPaneDragging: dragging }),
      setSearchFiltersDock: (dock) => set({ searchFiltersDock: dock }),
      setSearchPaneFull: (full) => set({ searchPaneFull: full }),
      setSearchFullFiltersDock: (dock) => set({ searchFullFiltersDock: dock }),
      setPrimaryDirectionsSettingsDock: (dock) => set({ primaryDirectionsSettingsDock: dock }),
    }),
    {
      name: "aries.frame-layout",
      partialize: (state) => ({
        sidebarOpen: state.sidebarOpen,
        sidebarWidth: state.sidebarWidth,
        leftSidebarSize: state.leftSidebarSize,
        rightPaneWidth: state.rightPaneWidth,
        bottomPaneOpen: state.bottomPaneOpen,
        bottomPaneSection: state.bottomPaneSection,
        // A new key: heights stored before the 30% default are not restored.
        bottomPaneCap: state.bottomPaneHeight,
        rightSidebarOpen: state.rightSidebarOpen,
        inspectorOpen: state.inspectorOpen,
        notesPaneOpen: state.notesPaneOpen,
        searchFiltersDock: state.searchFiltersDock,
        searchFullFiltersDock: state.searchFullFiltersDock,
        primaryDirectionsSettingsDock: state.primaryDirectionsSettingsDock,
        dashboardView: state.dashboardView,
        pairDashboardView: state.pairDashboardView,
      }),
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<FrameLayoutState> & { bottomPaneCap?: unknown; bottomPaneTableId?: unknown };
        // Before the document a layout stored one table id: open on that table.
        const legacyTable = typeof saved.bottomPaneTableId === "string" ? saved.bottomPaneTableId : null;
        return {
          ...current,
          dashboardView: typeof saved.dashboardView === "boolean" ? saved.dashboardView : null,
          pairDashboardView: typeof saved.pairDashboardView === "boolean" ? saved.pairDashboardView : null,
          sidebarOpen: persistedBool(saved.sidebarOpen, current.sidebarOpen),
          sidebarWidth: clampSidebarWidth(
            persistedNumber(saved.sidebarWidth, current.sidebarWidth),
          ),
          leftSidebarSize: persistedLeftSidebarSize(saved.leftSidebarSize),
          rightPaneWidth: clampRightPaneWidth(
            persistedNumber(saved.rightPaneWidth, current.rightPaneWidth),
          ),
          bottomPaneOpen: typeof saved.bottomPaneOpen === "boolean" ? saved.bottomPaneOpen : legacyTable !== null,
          bottomPaneSection: typeof saved.bottomPaneSection === "string" ? saved.bottomPaneSection : legacyTable,
          bottomPaneHeight: typeof saved.bottomPaneCap === "number" && Number.isFinite(saved.bottomPaneCap)
            ? clampBottomPaneHeight(saved.bottomPaneCap)
            : null,
          inspectorOpen: persistedBool(saved.inspectorOpen, current.inspectorOpen),
          notesPaneOpen: persistedBool(saved.notesPaneOpen, current.notesPaneOpen),
          // Before the sidebar model, an open Inspector or Notes stood for an open sidebar.
          rightSidebarOpen: persistedBool(
            saved.rightSidebarOpen,
            persistedBool(saved.inspectorOpen, false) || persistedBool(saved.notesPaneOpen, false),
          ),
          searchFiltersDock: persistedPaneDock(
            saved.searchFiltersDock,
            current.searchFiltersDock,
          ),
          searchFullFiltersDock: persistedPaneDock(
            saved.searchFullFiltersDock,
            current.searchFullFiltersDock,
          ),
          primaryDirectionsSettingsDock: persistedPaneDock(
            saved.primaryDirectionsSettingsDock,
            current.primaryDirectionsSettingsDock,
          ),
        };
      },
    },
  ),
);

/** The frame's dashboard view for this chart's kind (null: the daemon's
 * `enabled`): radix charts follow `dashboardView`, every other kind
 * (biwheel, composite, Davison) `pairDashboardView`. */
export function frameDashboardView(
  state: Pick<FrameLayoutState, "dashboardView" | "pairDashboardView">,
  dashboard: { kind?: string } | null | undefined,
): boolean | null {
  return (dashboard?.kind ?? "radix") === "radix" ? state.dashboardView : state.pairDashboardView;
}
