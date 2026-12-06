// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { formatTableDegrees } from "@/lib/table/angle-precision";
import { TablePrecisionChoices, useTablePrecision } from "./table-precision-menu";
import * as React from "react";

import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Clipboard, ListFilter, Maximize2, Minimize2, RotateCcw, Search, Settings2, X } from "lucide-react";
import { ListSegmentedControl, useCalendarBurst, type ListCalendarJumpOptions } from "./list-controls";

import { Button } from "@/components/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  cancelTransitSearch,
  fetchTransitSearchCatalog,
  fetchTransitSearchContextCatalog,
  followTransitSearchProgress,
  openDirectionsTimedChart,
  patchOptions,
  saveTransitSearchContextSettings,
  saveTransitSearchSettings,
  startTransitSearch,
  startTransitSearchContext,
  type EventTimeDisplayMeta,
  type OptionsSearch,
  type MoonPhaseFilter,
  type TimedChartAction,
  type TransitSearchCatalog,
  type TransitSearchMotionFilter,
  type TransitSearchProgressResult,
  type TransitSearchCursorState,
  type TransitSearchRequest,
  type TransitSearchTechnique,
  type TransitSearchObject,
  type TransitSearchObjectSegment,
  type TransitSearchRow,
  exportSearchRows,
  updateSearchContextDefaultRange,
  updateSearchDefaultRange,
} from "@/lib/daemon/client";
import {
  coerceDateConvention,
  type DateConvention,
} from "@/lib/date-display";
import { shiftIsoDateRange } from "@/lib/date-segments";
import { useDelayedFlag } from "@/hooks/use-delayed-flag";
import { useMobileLayout } from "@/hooks/use-mobile-layout";
import { isAbortError } from "@/lib/abort-error";
import { SEARCH_CALENDAR_CONTENTS, transitCalendarQuery, type TransitCalendarField } from "@/lib/transit-calendar";
import { eventListBodyViewportHeight } from "@/lib/event-list-time";
import {
  LIST_ROLE_CLASSES,
  useFixedRowHeightAnchor,
  useListRowHeight,
} from "@/lib/list-tokens";
import { useT, useTFallback, type TFunc } from "@/lib/i18n/i18n";
import {
  getCachedListPayload,
  rememberListPayload,
} from "@/lib/table/payload-cache";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import { radixPaneOwner } from "@/lib/radix-pane-state";
import { cn } from "@/lib/utils";
import { type ListFollowPolicy } from "@/lib/list-follow-policy";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { useFrameLayoutStore, type SearchFiltersDock } from "@/stores/frame-layout-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { beginWorkspaceSnapshotCommand } from "@/stores/workspace-command-snapshot-gate";
import {
  ListLayoutPresetControl,
  listKeyDisplayOrder,
  useListLayoutPreset,
} from "./list-column-layout";
import { ColumnResizeHandle, useResizableTableColumns } from "./resizable-table-columns";
import { useEdgeExtend } from "./stitched-list-harness";
import { SegmentedDateInput } from "./segmented-date-input";
import { SYMBOL_FONT_CSS } from "@/lib/chart/symbol-font";

type SearchForm = {
  fromDate: string;
  toDate: string;
  techniques: string[];
  promittorIds: string[];
  significatorIds: string[];
  aspects: string[];
  includeSignChanges: boolean;
  /** Parts of Ingress/Synodic: sign ingresses, and stations and cazimi. */
  signChangeIngresses: boolean;
  signChangeSynodic: boolean;
  promittorMotion: TransitSearchMotionFilter;
  significatorMotion: TransitSearchMotionFilter;
  moonPhase: MoonPhaseFilter;
  lunationOrb: number;
  /** Off for the Transit Calendar: lunations and eclipses list the sky event only. */
  lunationContacts: boolean;
  partFilter: string;
  limit: number;
};

type SelectionKey = "techniques" | "promittorIds" | "significatorIds" | "aspects";
type SearchColumnKey = "date" | "time" | "aspect" | "mz" | "dc" | "from" | "to" | "technique";
type SearchSortState = {
  column: SearchColumnKey;
  ascending: boolean;
};
type SearchDisplay = TransitSearchRow["promDisplay"];
type TransitSearchCacheEntry = {
  ui?: {
    sort: SearchSortState | null;
    selectedRowKeys: string[];
    filtersOpen: boolean;
    settingsOpen: boolean;
    scrollTop: number;
  };
  pending?: boolean;
  optionsSeq: number;
  catalog: TransitSearchCatalog;
  form: SearchForm;
  rows: TransitSearchRow[];
  summary: string;
  timeDisplay: EventTimeDisplayMeta | null;
  rangeStream: SearchRangeStream | null;
};
type SearchRangeStream = {
  queryKey: string;
  queryForm?: SearchForm;
  rangeFrom: string;
  rangeTo: string;
  coverageFrom: string;
  coverageTo: string;
  exhaustedNext: boolean;
  // A narrow query can cover decades while the wider retained source covers
  // only weeks. Never promote that coverage to unsearched combinations.
  facetCoverage?: Record<string, { coverageFrom: string; coverageTo: string }>;
  queryCoverage?: SearchQueryCoverageProof[];
};
type SearchQueryCoverageProof = Omit<SearchRangeStream, "facetCoverage" | "queryCoverage"> & {
  queryForm: SearchForm;
};
type RetainedSearchDeltaPlan = {
  universeForm: SearchForm;
  deltaForms: SearchForm[];
  rangeForms: SearchForm[];
  extendsRangeBefore: boolean;
  extendsRangeAfter: boolean;
};
type SearchObjectFilterAnchor = {
  rowKey: string;
  eventDate: string;
  eventJd: number | null;
  sourceIndex: number;
  withinRowOffset: number;
};
type SearchOpenTimedChart = (row: TransitSearchRow, action: TimedChartAction) => void;

const TRANSIT_SEARCH_CACHE = "transit-search";
const EMPTY_SEARCH_ROWS: TransitSearchRow[] = [];
const SEARCH_VIRTUAL_OVERSCAN_ROWS = 12;
const SEARCH_VIRTUAL_SCROLL_SYNC_EVENT = "aries:search-virtual-scroll-sync";
const SEARCH_INITIAL_MIN_ROWS = 96;
const SEARCH_EDGE_MIN_ROWS = 48;
// The viewport anchor for a list of new dates: its first row.
const SEARCH_TOP_ANCHOR: SearchObjectFilterAnchor = {
  rowKey: "", eventDate: "", eventJd: null, sourceIndex: 0, withinRowOffset: 0,
};
// The header dots appear only for a search that runs longer than this.
const SEARCH_BUSY_DELAY_MS = 400;
const SEARCH_LUNAR_TECHNIQUES = new Set(["lunations", "eclipses"]);
const SEARCH_NON_ASPECT_TECHNIQUES = new Set(["heliacal_phases"]);

const SEARCH_COLUMNS: Record<SearchColumnKey, { labelKey: string; headClass: string }> = {
  date: { labelKey: "search.date", headClass: "text-center" },
  time: { labelKey: "search.time", headClass: "text-left" },
  aspect: { labelKey: "search.fromTo", headClass: "text-center" },
  mz: { labelKey: "search.mz", headClass: "text-center" },
  dc: { labelKey: "search.dc", headClass: "text-center" },
  from: { labelKey: "search.from", headClass: "text-center" },
  to: { labelKey: "search.to", headClass: "text-center" },
  technique: { labelKey: "search.tech", headClass: "text-left" },
};

const TECHNIQUE_DISPLAY_LABEL_KEYS: Record<string, string> = {
  transits: "search.techTransits",
  converse_transits: "search.techConverseTransits",
  profections: "search.techProfections",
  secondary_directions: "search.techSecondaryProgressions",
  primary_directions: "search.techPrimaryDirections",
  mundane_weather: "search.techCelestialWeather",
  heliacal_phases: "search.techHeliacalPhases",
  lunations: "search.techLunations",
  eclipses: "search.techEclipses",
  sign_changes: "search.techIngressSynodic",
};

type TransitSearchViewProps =
  | {
      mode?: "document";
      documentId: string;
      sourceName: string;
      followPolicy?: ListFollowPolicy;
      onClose?: () => void;
    }
  | {
      mode: "context";
      documentId: string;
      sourceName?: string;
      significatorId?: string | null;
      chartRole?: "primary" | "outer" | null;
      customPoints?: Record<string, unknown>[];
      label?: string;
      glyph?: string;
      followPolicy?: ListFollowPolicy;
      onClose?: () => void;
    };

export function TransitSearchView(props: TransitSearchViewProps) {
  const t = useT();
  const tf = useTFallback();
  const {
    documentId,
    onClose,
  } = props;
  const contextMode = props.mode === "context";
  const sourceName = props.sourceName ?? "";
  const searchDocuments = useDaemonWorkspaceStore((state) => state.documents);
  const radixName = React.useMemo(() => {
    const rootId = radixPaneOwner(searchDocuments, documentId);
    const root = searchDocuments.find((doc) => doc.documentId === rootId);
    return root?.sourceName || root?.subtitle || "";
  }, [searchDocuments, documentId]);
  const significatorId = contextMode ? props.significatorId ?? null : null;
  const chartRole = contextMode ? props.chartRole ?? null : null;
  const rawCustomPoints = contextMode ? props.customPoints : undefined;
  const customPointsKey = React.useMemo(() => JSON.stringify(rawCustomPoints ?? []), [rawCustomPoints]);
  const customPoints = React.useMemo<Record<string, unknown>[]>(() => {
    try {
      const parsed = JSON.parse(customPointsKey) as unknown;
      return Array.isArray(parsed) ? parsed.filter(isRecord) : [];
    } catch {
      return [];
    }
  }, [customPointsKey]);
  const catalogContextKey = React.useMemo(
    () => JSON.stringify({ contextMode, documentId, significatorId, chartRole, customPointsKey }),
    [chartRole, contextMode, customPointsKey, documentId, significatorId],
  );
  const cachedForContext = React.useMemo(
    () => getCachedListPayload<TransitSearchCacheEntry>(TRANSIT_SEARCH_CACHE, catalogContextKey),
    [catalogContextKey],
  );
  // Chart layers (modern planets, Chiron, Vertex) shape only the Transit
  // Calendar preset. A wheel writes them as display options, which never bump
  // the retained-data revision; a square chart writes its own presentation.
  // Both feed this key, refreshed by the effect after runTransitCalendar.
  const displayOptionsSeq = useDaemonWorkspaceStore((state) => state.lastOptionsChange?.seq ?? 0);
  const chartLayerKey = React.useMemo(() => {
    const rootId = radixPaneOwner(searchDocuments, documentId);
    const doc = searchDocuments.find((item) => item.documentId === documentId)
      ?? searchDocuments.find((item) => item.documentId === rootId);
    const presentation = doc?.chartPresentation;
    return JSON.stringify([
      displayOptionsSeq, presentation?.chartDrawing ?? null, presentation?.squareLayerOverrides ?? {},
    ]);
  }, [displayOptionsSeq, searchDocuments, documentId]);
  const optionsSeq = useTransitSearchOptionsSeq(cachedForContext?.optionsSeq ?? 0);
  const initialCache = React.useMemo(
    () => cachedForContext?.optionsSeq === optionsSeq ? cachedForContext : null,
    [cachedForContext, optionsSeq],
  );
  const [catalog, setCatalog] = React.useState<TransitSearchCatalog | null>(() => initialCache?.catalog ?? null);
  const [form, setForm] = React.useState<SearchForm | null>(() => initialCache?.form ?? null);
  const [rows, setRows] = React.useState<TransitSearchRow[]>(() => initialCache?.rows ?? []);
  const [timeDisplay, setTimeDisplay] = React.useState<EventTimeDisplayMeta | null>(
    () => initialCache?.timeDisplay ?? initialCache?.catalog.timeDisplay ?? null,
  );
  const [rangeStream, setRangeStream] = React.useState<SearchRangeStream | null>(
    () => initialCache?.rangeStream ?? null,
  );
  const [sort, setSort] = React.useState<SearchSortState | null>(() => initialCache?.ui?.sort ?? null);
  // The From–To dates the rows on screen were searched for. New dates (a
  // chevron, Enter, a year button) take over only when their rows swap in, so
  // the old list never empties first. Null: nothing searched yet in this list.
  const [listDates, setListDates] = React.useState<SearchListDates | null>(
    () => initialCache?.rangeStream?.coverageTo ? searchListDates(initialCache.form) : null,
  );
  const [selectedRowKeys, setSelectedRowKeys] = React.useState<Set<string>>(() => new Set(initialCache?.ui?.selectedRowKeys));
  const [contextRowKey, setContextRowKey] = React.useState<string | null>(null);
  const [summary, setSummary] = React.useState(initialCache?.summary ?? t("search.noResults"));
  const [catalogOptionsSeq, setCatalogOptionsSeq] = React.useState(() => (initialCache ? optionsSeq : -1));
  const [catalogLoading, setCatalogLoading] = React.useState(false);
  const [searchLoading, setSearchLoading] = React.useState(false);
  // How far the running search has got: shown above the list once the
  // search runs long enough for the header dots.
  const [searchProgress, setSearchProgress] = React.useState<TransitSearchCursorState | null>(null);
  // Each new form starts the wait again, so rapid clicks never show the dots.
  const showSearchBusy = useDelayedFlag(searchLoading, SEARCH_BUSY_DELAY_MS, form);
  const [invalidDateDrafts, setInvalidDateDrafts] = React.useState({ from: false, to: false });
  const datesReady = !invalidDateDrafts.from && !invalidDateDrafts.to;
  const setFromDateValidity = React.useCallback((valid: boolean) => {
    setInvalidDateDrafts((current) => current.from === !valid ? current : { ...current, from: !valid });
  }, []);
  const setToDateValidity = React.useCallback((valid: boolean) => {
    setInvalidDateDrafts((current) => current.to === !valid ? current : { ...current, to: !valid });
  }, []);
  const [error, setError] = React.useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = React.useState(initialCache?.ui?.settingsOpen ?? false);
  const [filtersOpen, setFiltersOpen] = React.useState(initialCache?.ui?.filtersOpen ?? true);
  // The Search pane can fill the chart frame; it keeps its own filter dock
  // and split there.
  const paneFull = useFrameLayoutStore((state) => state.searchPaneFull) && Boolean(onClose);
  const setPaneFull = useFrameLayoutStore((state) => state.setSearchPaneFull);
  // Desktop: the sidebar's corner X closes Search; the phone keeps its own.
  const mobile = useMobileLayout();
  const paneFiltersDock = useFrameLayoutStore((state) => state.searchFiltersDock);
  const fullFiltersDock = useFrameLayoutStore((state) => state.searchFullFiltersDock);
  const filtersDock = paneFull ? fullFiltersDock : paneFiltersDock;
  const setPaneFiltersDock = useFrameLayoutStore((state) => state.setSearchFiltersDock);
  const setFullFiltersDock = useFrameLayoutStore((state) => state.setSearchFullFiltersDock);
  const setFiltersDock = paneFull ? setFullFiltersDock : setPaneFiltersDock;
  const [rangeDraft, setRangeDraft] = React.useState(() => ({
    offsetMonths: initialCache?.catalog.defaults.defaultOffsetMonths ?? -2,
    rangeMonths: initialCache?.catalog.defaults.defaultRangeMonths ?? 12,
    lifetimeYears: initialCache?.catalog.defaults.lifetimeYears ?? 100,
  }));
  const catalogRef = React.useRef<TransitSearchCatalog | null>(initialCache?.catalog ?? null);
  const searchControllerRef = React.useRef<AbortController | null>(null);
  const rangeExtendControllerRef = React.useRef<AbortController | null>(null);
  const rangeExtendInFlightRef = React.useRef(false);
  const rangeStreamRef = React.useRef<SearchRangeStream | null>(initialCache?.rangeStream ?? null);
  const formRef = React.useRef<SearchForm | null>(initialCache?.form ?? null);
  const rowsRef = React.useRef<TransitSearchRow[]>(initialCache?.rows ?? []);
  const [edgeCheckNonce, setEdgeCheckNonce] = React.useState(0);
  const currentSearchSessionRef = React.useRef<string | null>(null);
  const searchRequestSeqRef = React.useRef(0);
  const settingsControllerRef = React.useRef<AbortController | null>(null);
  const lastAutoRequestKeyRef = React.useRef(initialCache && !initialCache.pending
    ? buildAutoRequestKey({ contextMode, significatorId, chartRole, customPointsKey, optionsSeq, form: initialCache.form })
    : "");
  const lastCatalogContextKeyRef = React.useRef("");
  const searchScrollerRef = React.useRef<HTMLDivElement | null>(null);
  const searchRowHeightRef = React.useRef(28);
  const retainedScrollTopRef = React.useRef(initialCache?.ui?.scrollTop ?? 0);
  const objectFilterAnchorRef = React.useRef<SearchObjectFilterAnchor | null>(null);
  const preserveSearchViewportRef = React.useRef<() => void>(() => undefined);
  const applyTimedChartOpenResult = useWorkspaceStore((s) => s.applyTimedChartOpenResult);
  const showRadix = useWorkspaceStore((s) => s.timedChartShowRadix);

  const rememberSearchState = React.useCallback(
    (entry: TransitSearchCacheEntry) => {
      rememberListPayload(TRANSIT_SEARCH_CACHE, catalogContextKey, {
        ...entry, optionsSeq,
        pending: searchLoading || lastAutoRequestKeyRef.current !== buildAutoRequestKey({
          contextMode, significatorId, chartRole, customPointsKey, optionsSeq, form: entry.form,
        }),
        ui: { sort, selectedRowKeys: [...selectedRowKeys], filtersOpen, settingsOpen, scrollTop: retainedScrollTopRef.current },
      });
    },
    [catalogContextKey, optionsSeq, searchLoading, sort, selectedRowKeys, filtersOpen, settingsOpen, contextMode, significatorId, chartRole, customPointsKey],
  );

  React.useEffect(() => {
    catalogRef.current = catalog;
  }, [catalog]);
  const synchronizeSearchForm = React.useCallback((nextForm: SearchForm | null) => {
    const previousForm = formRef.current;
    formRef.current = nextForm;
    if (previousForm && nextForm && JSON.stringify(searchSemanticQuery(previousForm)) === JSON.stringify(searchSemanticQuery(nextForm))) return;
    // A retained projection can need no replacement request. Stop the old
    // producer on intent anyway, before the debounced auto-search decision.
    lastAutoRequestKeyRef.current = "";
    searchRequestSeqRef.current += 1;
    const sessionId = currentSearchSessionRef.current;
    currentSearchSessionRef.current = null;
    if (sessionId) void cancelTransitSearch(sessionId).catch(() => undefined);
    searchControllerRef.current?.abort();
    searchControllerRef.current = null;
    rangeExtendControllerRef.current?.abort();
    rangeExtendControllerRef.current = null;
    rangeExtendInFlightRef.current = false;
    setSearchLoading(false);
    setSearchProgress(null);
    setEdgeCheckNonce((value) => value + 1);
  }, []);
  React.useLayoutEffect(() => {
    synchronizeSearchForm(datesReady ? form : null);
  }, [datesReady, form, synchronizeSearchForm]);

  React.useEffect(() => {
    if (!catalog || !form) return;
    rememberSearchState({ optionsSeq, catalog, form, rows, summary, timeDisplay, rangeStream });
  }, [catalog, form, optionsSeq, rangeStream, rememberSearchState, rows, summary, timeDisplay]);

  const buildRequest = React.useCallback(
    (nextForm: SearchForm, persistSettings = true) => ({
      documentId,
      fromDate: nextForm.fromDate,
      toDate: nextForm.toDate,
      techniques: nextForm.techniques,
      promittorIds: nextForm.promittorIds,
      significatorIds: nextForm.significatorIds,
      aspects: nextForm.aspects,
      includeSignChanges: nextForm.includeSignChanges,
      signChangeIngresses: nextForm.signChangeIngresses !== false,
      signChangeSynodic: nextForm.signChangeSynodic !== false,
      promittorMotion: nextForm.promittorMotion,
      significatorMotion: nextForm.significatorMotion,
      moonPhase: nextForm.moonPhase,
      lunationOrb: nextForm.lunationOrb,
      lunationContacts: nextForm.lunationContacts !== false,
      partFilter: nextForm.partFilter,
      limit: nextForm.limit,
      persistSettings,
    }),
    [documentId],
  );

  const startSearchRequest = React.useCallback(
    (request: TransitSearchRequest, signal: AbortSignal) =>
      contextMode
        ? startTransitSearchContext(
            {
              ...request,
              significatorId,
              chartRole,
              customPoints,
            },
            signal,
          )
        : startTransitSearch(request, signal),
    [chartRole, contextMode, customPoints, significatorId],
  );

  const executeSearch = React.useCallback(
    (nextForm: SearchForm, options?: { persistSettings?: boolean; displayForm?: SearchForm }) => {
      const requestSeq = searchRequestSeqRef.current + 1;
      searchRequestSeqRef.current = requestSeq;
      lastAutoRequestKeyRef.current = buildAutoRequestKey({
        contextMode,
        significatorId,
        chartRole,
        customPointsKey,
        optionsSeq,
        form: options?.displayForm ?? nextForm,
      });
      const previousSessionId = currentSearchSessionRef.current;
      if (previousSessionId) {
        currentSearchSessionRef.current = null;
        void cancelTransitSearch(previousSessionId).catch(() => undefined);
      }
      searchControllerRef.current?.abort();
      rangeExtendControllerRef.current?.abort();
      rangeExtendControllerRef.current = null;
      rangeExtendInFlightRef.current = false;
      const controller = new AbortController();
      searchControllerRef.current = controller;
      setSearchLoading(true);
      setSearchProgress(null);
      setError(null);
      const retainedStream = rangeStreamRef.current;
      const retainedRows = retainedStream?.coverageTo ? rowsRef.current : EMPTY_SEARCH_ROWS;
      const displayForm = options?.displayForm ?? nextForm;
      const hasRetainedViewport = projectCoveredSearchRows(rowsRef.current, displayForm, retainedStream).length > 0;
      // Only a list that has never shown anything paints partial batches.
      // Any list on screen (other dates, or a certified empty list) stays
      // until the new search is ready, then swaps once.
      const coldList = rowsRef.current.length === 0 && !retainedStream?.coverageTo;
      const seed = searchSeedRange(nextForm.fromDate, nextForm.toDate);
      const nextRangeStream = seed
        ? {
            queryKey: searchRangeQueryKey(nextForm),
            queryForm: nextForm,
            rangeFrom: nextForm.fromDate,
            rangeTo: nextForm.toDate,
            coverageFrom: seed.fromDate,
            coverageTo: "",
            exhaustedNext: false,
          }
        : null;
      if (!retainedStream?.coverageTo) {
        rangeStreamRef.current = nextRangeStream;
        setRangeStream(nextRangeStream);
      }
      const request: TransitSearchRequest = {
        ...buildRequest(nextForm, options?.persistSettings ?? true),
        ...(seed
          ? {
              fromDate: seed.fromDate,
              toDate: seed.toDate,
              ownerScope: "search:range",
              cursorDirection: "next" as const,
              cursorRowBudget: SEARCH_INITIAL_MIN_ROWS,
              cursorAnchorDate: seed.fromDate,
              cursorRangeFrom: nextForm.fromDate,
              cursorRangeTo: nextForm.toDate,
            }
          : {}),
      };
      let lastProgressKey = "";
      let swappedRangeRows = false;
      let startedSessionId = "";
      let progressSessionId: string | null = null;
      let preparedRows: TransitSearchRow[] = [];
      let preparedCoverageTo = "";
      let preparedCoverageStartJdUt: number | undefined;
      const applyProgress = (result: TransitSearchProgressResult) => {
        if (controller.signal.aborted || searchRequestSeqRef.current !== requestSeq) return;
        if (result.sessionId && result.sessionId !== progressSessionId) return;
        if (result.error) {
          throw new Error(result.error);
        }
        if (result.cancelled || result.truncated) return;
        const previousPreparedRowCount = preparedRows.length;
        preparedRows = mergeSearchStreamRows(preparedRows, result.rows);
        const incomingCursor = result.cursor;
        if (preparedCoverageStartJdUt === undefined && incomingCursor?.coverageStartJdUt !== undefined) {
          preparedCoverageStartJdUt = incomingCursor.coverageStartJdUt;
        }
        if (incomingCursor?.coverageTo && incomingCursor.coverageTo > preparedCoverageTo) {
          preparedCoverageTo = incomingCursor.coverageTo;
        }
        const cursor = incomingCursor ? {
          ...incomingCursor, coverageFrom: seed?.fromDate ?? incomingCursor.coverageFrom,
          coverageTo: preparedCoverageTo,
          coverageStartJdUt: preparedCoverageStartJdUt ?? incomingCursor.coverageStartJdUt,
          rowCount: preparedRows.length, newRows: preparedRows.length - previousPreparedRowCount,
        } : undefined;
        if (cursor) setSearchProgress((current) =>
          !controller.signal.aborted && searchRequestSeqRef.current === requestSeq ? cursor : current);
        if (result.rows.length === 0 && !result.cursor && !result.complete) return;
        // New dates open at the top; anything else keeps the row in view.
        const opensAtTop = !swappedRangeRows && !hasRetainedViewport;
        if (!opensAtTop) preserveSearchViewportRef.current();
        const anchorDate = objectFilterAnchorRef.current?.eventDate;
        const retainedCoverage = searchActiveRangeStream(retainedStream, displayForm);
        const needsAnchorCoverage = hasRetainedViewport && anchorDate
          && anchorDate >= displayForm.fromDate && anchorDate <= displayForm.toDate
          && (!retainedCoverage || retainedCoverage.coverageTo < anchorDate);
        const adequateRows = searchCursorPayloadReadyForSwap(result, coldList)
          || preparedRows.length >= SEARCH_INITIAL_MIN_ROWS;
        const coversWarmViewport = !needsAnchorCoverage || (cursor && cursor.coverageTo >= anchorDate
          && (cursor.exhaustedNext || projectTransitSearchRows(preparedRows, displayForm)
            .filter((row) => row.eventDate >= anchorDate).length
            >= searchViewportRowCount(searchScrollerRef.current, searchRowHeightRef.current)));
        if (!swappedRangeRows && (!adequateRows || !coversWarmViewport)) return;
        const progressKey = [
          result.phase,
          preparedRows.length,
          result.truncated ? "1" : "0",
          result.complete ? "1" : "0",
          result.summary,
          result.timeDisplay?.columnLabel ?? "",
          result.timeDisplay?.offsetsMinutes.join(",") ?? "",
          cursor?.coverageFrom ?? "",
          cursor?.coverageTo ?? "",
        ].join(":");
        if (progressKey === lastProgressKey) return;
        lastProgressKey = progressKey;
        const nextTimeDisplay = result.timeDisplay ?? catalogRef.current?.timeDisplay ?? null;
        const nextRows = mergeSearchStreamRows(retainedRows, preparedRows);
        const nextRowKeys = new Set(nextRows.map((row) => row.key));
        const stream = cursor
          ? retainSearchQueryCoverage(rangeStreamRef.current, {
              queryKey: searchRangeQueryKey(nextForm),
              queryForm: nextForm,
              rangeFrom: cursor.rangeFrom,
              rangeTo: cursor.rangeTo,
              coverageFrom: cursor.coverageFrom,
              coverageTo: cursor.coverageTo,
              exhaustedNext: cursor.exhaustedNext,
            })
          : nextRangeStream;
        rowsRef.current = nextRows;
        rangeStreamRef.current = stream;
        swappedRangeRows = true;
        // Scrolls in the same commit that swaps the rows in.
        if (opensAtTop) objectFilterAnchorRef.current = SEARCH_TOP_ANCHOR;
        React.startTransition(() => {
          setRows((current) => (
            searchRequestSeqRef.current === requestSeq ? nextRows : current
          ));
          setSelectedRowKeys((current) => searchRequestSeqRef.current === requestSeq
            ? new Set([...current].filter((key) => nextRowKeys.has(key)))
            : current);
          setSummary((current) => {
            if (searchRequestSeqRef.current !== requestSeq) return current;
            const visibleCount = projectCoveredSearchRows(nextRows, displayForm, stream).length;
            return t("search.resultCount").replace("{count}", String(visibleCount));
          });
          setTimeDisplay((current) => (
            searchRequestSeqRef.current === requestSeq ? nextTimeDisplay : current
          ));
          setRangeStream((current) => (
            searchRequestSeqRef.current === requestSeq ? stream : current
          ));
          setListDates((current) => (
            searchRequestSeqRef.current === requestSeq ? searchListDates(displayForm) : current
          ));
        });
      };
      const startPromise = startSearchRequest(request, controller.signal);
      void startPromise
        .then(async (initial) => {
          let current = initial;
          while (true) {
            if (controller.signal.aborted || searchRequestSeqRef.current !== requestSeq) {
              void cancelTransitSearch(current.sessionId).catch(() => undefined);
              return;
            }
            startedSessionId = current.sessionId;
            progressSessionId = current.sessionId;
            currentSearchSessionRef.current = current.sessionId;
            const final = await followTransitSearchProgress(current, controller.signal, applyProgress);
            progressSessionId = null;
            if (controller.signal.aborted || searchRequestSeqRef.current !== requestSeq
              || final.cancelled || final.truncated || swappedRangeRows || !hasRetainedViewport
              || !preparedCoverageTo || preparedCoverageTo >= nextForm.toDate) return;
            const following = nextIsoDate(preparedCoverageTo);
            const nextSeed = following ? searchSeedRange(following, nextForm.toDate) : null;
            if (!nextSeed) return;
            current = await startSearchRequest({
              ...request, persistSettings: false,
              fromDate: nextSeed.fromDate, toDate: nextSeed.toDate,
              cursorAnchorDate: nextSeed.fromDate,
            }, controller.signal);
          }
        })
        .catch((err) => {
          if (isAbortError(err, controller.signal) || searchRequestSeqRef.current !== requestSeq) return;
          setError((err as Error).message);
          setSelectedRowKeys(new Set());
          setSummary(t("search.searchFailed"));
        })
        .finally(() => {
          // The list takes new dates only in the transition that swaps their
          // rows in. Setting them here, urgently, would paint the old rows
          // through the new dates first: an empty "No results" frame. Loading
          // ends in a transition too, so the progress line and the dots leave
          // in the same paint as the rows (pending transitions render together).
          if (searchControllerRef.current === controller) {
            React.startTransition(() => setSearchLoading((current) => (
              searchControllerRef.current === controller ? false : current
            )));
          }
          if (startedSessionId && currentSearchSessionRef.current === startedSessionId) {
            currentSearchSessionRef.current = null;
          }
        });
    },
    [buildRequest, chartRole, contextMode, customPointsKey, optionsSeq, significatorId, startSearchRequest, t],
  );

  const saveSettings = React.useCallback(
    (nextForm: SearchForm) => {
      settingsControllerRef.current?.abort();
      const controller = new AbortController();
      settingsControllerRef.current = controller;
      const request = buildRequest(nextForm);
      const promise = contextMode
        ? saveTransitSearchContextSettings(
            {
              ...request,
              significatorId,
              chartRole,
              customPoints,
            },
            controller.signal,
          )
        : saveTransitSearchSettings(request, controller.signal);
      void promise
        .catch((err) => {
          if (isAbortError(err, controller.signal)) return;
          setError((err as Error).message);
        })
        .finally(() => {
          if (settingsControllerRef.current === controller) {
            settingsControllerRef.current = null;
          }
        });
    },
    [buildRequest, chartRole, contextMode, customPoints, significatorId],
  );

  const extendRetainedSearchUniverse = React.useCallback(
    (activeForm: SearchForm, plan: RetainedSearchDeltaPlan) => {
      if (!rangeStreamRef.current?.coverageTo
        || (plan.deltaForms.length === 0 && plan.rangeForms.length === 0)) return false;
      // A new facet is a separate certified query world. Solve only the active
      // demand; revisiting an older world keeps its rows and coverage proof.
      saveSettings(activeForm);
      executeSearch(retainedSearchSourceForm(activeForm), {
        persistSettings: false,
        displayForm: activeForm,
      });
      return true;
    },
    [executeSearch, saveSettings],
  );

  const refreshRetainedSearch = React.useCallback(
    (activeForm: SearchForm, options?: { persistSettings?: boolean }) => {
      synchronizeSearchForm(activeForm);
      const currentStream = rangeStreamRef.current;
      const activeStream = searchActiveRangeStream(currentStream, activeForm);
      // Searched dates inside the range (the list on screen, or dates from
      // From) are shown as they are. The rest loads at the list's edges.
      if (activeStream?.coverageTo) {
        // A failed edge load blocks the edge loader until the error clears.
        setError(null);
        if (options?.persistSettings ?? true) saveSettings(activeForm);
        setSummary(t("search.resultCount").replace(
          "{count}", String(projectTransitSearchRows(rowsRef.current, activeForm).length),
        ));
        setRows(rowsRef.current);
        setRangeStream(currentStream);
        setListDates(searchListDates(activeForm));
        return;
      }
      const plan = retainedSearchDeltaPlan(currentStream?.queryForm ?? null, activeForm);
      if (plan && extendRetainedSearchUniverse(activeForm, plan)) return;
      if (options?.persistSettings ?? true) saveSettings(activeForm);
      executeSearch(retainedSearchSourceForm(activeForm), {
        persistSettings: false,
        displayForm: activeForm,
      });
    },
    [executeSearch, extendRetainedSearchUniverse, saveSettings, synchronizeSearchForm, t],
  );
  // The Search button always searches again. Retained rows and cached dates
  // never stand in for it; the list on screen stays until the new rows swap in.
  const searchNow = React.useCallback(() => {
    if (!form || !canRunSearch(form)) return;
    synchronizeSearchForm(form);
    saveSettings(form);
    executeSearch(retainedSearchSourceForm(form), { persistSettings: false, displayForm: form });
  }, [executeSearch, form, saveSettings, synchronizeSearchForm]);

  React.useEffect(() => {
    const controller = new AbortController();
    const cachedEntry = getCachedListPayload<TransitSearchCacheEntry>(TRANSIT_SEARCH_CACHE, catalogContextKey);
    const cached = cachedEntry?.optionsSeq === optionsSeq ? cachedEntry : null;
    if (cached && catalogOptionsSeq === optionsSeq) {
      // A warm return uses the retained query and catalog immediately. The
      // auto-request effect resumes an interrupted query when necessary.
      lastCatalogContextKeyRef.current = catalogContextKey;
      return () => controller.abort();
    }
    searchRequestSeqRef.current += 1;
    searchControllerRef.current?.abort();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      setCatalogLoading(true);
      setError(null);
      if (cached) {
        catalogRef.current = cached.catalog;
        formRef.current = cached.form;
        rangeStreamRef.current = cached.rangeStream ?? null;
        setCatalog(cached.catalog);
        setForm(cached.form);
        rowsRef.current = cached.rows;
        setRows(cached.rows);
        setRangeStream(cached.rangeStream ?? null);
        setListDates(cached.rangeStream?.coverageTo ? searchListDates(cached.form) : null);
        setSummary(cached.summary);
        const cachedTimeDisplay = cached.timeDisplay ?? cached.catalog.timeDisplay ?? null;
        setTimeDisplay(cachedTimeDisplay);
      } else {
        const sameContext = lastCatalogContextKeyRef.current === catalogContextKey;
        if (!sameContext) {
          formRef.current = null;
          rowsRef.current = [];
          setRows([]);
          setListDates(null);
        }
        // New semantic options invalidate coverage, while current-context
        // selections and rows remain available until the replacement is ready.
        rangeStreamRef.current = null;
        setRangeStream(null);
        setTimeDisplay(null);
        setSummary(catalogOptionsSeq === optionsSeq ? t("search.noResults") : t("search.updatingSearch"));
      }
      setSelectedRowKeys(new Set());
    });
    const promise = contextMode
      ? fetchTransitSearchContextCatalog(
          {
            documentId,
            significatorId,
            chartRole,
            customPoints,
          },
          controller.signal,
        )
      : fetchTransitSearchCatalog(documentId, controller.signal);
    promise
      .then((data) => {
        if (controller.signal.aborted) return;
        setCatalogLoading(false);
        const workbenchRange = data.defaults.hasSavedState
          && data.defaults.workbenchFromDate
          && data.defaults.workbenchToDate
          ? {
              fromDate: data.defaults.workbenchFromDate,
              toDate: data.defaults.workbenchToDate,
            }
          : {
              fromDate: data.defaults.fromDate,
              toDate: data.defaults.toDate,
            };
        const defaults = {
          ...workbenchRange,
          techniques: data.defaults.techniques,
          promittorIds: data.defaults.promittorIds,
          significatorIds: data.defaults.significatorIds,
          aspects: data.defaults.aspects,
          includeSignChanges: data.defaults.includeSignChanges,
          signChangeIngresses: data.defaults.signChangeIngresses !== false,
          signChangeSynodic: data.defaults.signChangeSynodic !== false,
          promittorMotion: data.defaults.promittorMotion,
          significatorMotion: data.defaults.significatorMotion,
          moonPhase: data.defaults.moonPhase,
          lunationOrb: data.defaults.lunationOrb,
          lunationContacts: data.defaults.lunationContacts !== false,
          partFilter: data.defaults.partFilter,
          limit: data.defaults.limit,
        };
        catalogRef.current = data;
        setCatalog(data);
        setTimeDisplay(cached?.timeDisplay ?? data.timeDisplay ?? null);
        setCatalogOptionsSeq(optionsSeq);
        const sameCatalogContext = lastCatalogContextKeyRef.current === catalogContextKey;
        lastCatalogContextKeyRef.current = catalogContextKey;
        const previousForm = formRef.current;
        const retainedForm = (cached || sameCatalogContext) && previousForm
          ? preserveCatalogSelections(defaults, previousForm, data)
          : defaults;
        const resolvedForm = data.initialSignificatorId
          ? {
              ...retainedForm,
              techniques: defaults.techniques,
              significatorIds: defaults.significatorIds,
            }
          : retainedForm;
        formRef.current = resolvedForm;
        setForm(resolvedForm);
        setRangeDraft({
          offsetMonths: data.defaults.defaultOffsetMonths,
          rangeMonths: data.defaults.defaultRangeMonths,
          lifetimeYears: data.defaults.lifetimeYears,
        });
        if (contextMode && data.initialSignificatorId && canRunSearch(resolvedForm)) {
          lastAutoRequestKeyRef.current = buildAutoRequestKey({
            contextMode,
            significatorId,
            chartRole,
            customPointsKey,
            optionsSeq,
            form: resolvedForm,
          });
          refreshRetainedSearch(resolvedForm, { persistSettings: false });
        }
      })
      .catch((err) => {
        if (isAbortError(err, controller.signal)) return;
        setError((err as Error).message);
      })
      .finally(() => {
        if (!controller.signal.aborted) setCatalogLoading(false);
      });
    return () => controller.abort();
  }, [
    catalogContextKey,
    catalogOptionsSeq,
    chartRole,
    contextMode,
    customPoints,
    customPointsKey,
    documentId,
    refreshRetainedSearch,
    optionsSeq,
    significatorId,
    t,
  ]);

  React.useEffect(() => {
    return () => {
      searchRequestSeqRef.current += 1;
      const sessionId = currentSearchSessionRef.current;
      if (sessionId) {
        currentSearchSessionRef.current = null;
        void cancelTransitSearch(sessionId).catch(() => undefined);
      }
      searchControllerRef.current?.abort();
      rangeExtendControllerRef.current?.abort();
      settingsControllerRef.current?.abort();
    };
  }, []);

  React.useEffect(() => {
    if (!catalog || !form || !datesReady) return;
    if (catalogOptionsSeq !== optionsSeq) return;
    const key = buildAutoRequestKey({
      contextMode,
      significatorId,
      chartRole,
      customPointsKey,
      optionsSeq,
      form,
    });
    if (lastAutoRequestKeyRef.current === key) return;
    const timer = window.setTimeout(() => {
      lastAutoRequestKeyRef.current = key;
      if (canRunSearch(form)) {
        refreshRetainedSearch(form);
      } else {
        saveSettings(form);
        setSummary(t("search.noValidCombinations"));
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [
    catalog,
    datesReady,
    catalogOptionsSeq,
    contextMode,
    customPointsKey,
    refreshRetainedSearch,
    form,
    saveSettings,
    significatorId,
    chartRole,
    optionsSeq,
    t,
  ]);

  const objectsById = React.useMemo(() => {
    const map = new Map<string, TransitSearchObject>();
    for (const obj of catalog?.objects ?? []) map.set(obj.id, obj);
    return map;
  }, [catalog]);

  const promittors = React.useMemo(
    () => (catalog?.promittorIds ?? []).map((id) => objectsById.get(id)).filter(isObject),
    [catalog, objectsById],
  );
  const techniques = catalog?.techniques ?? [];
  const significators = React.useMemo(
    () => (catalog?.significatorIds ?? []).map((id) => objectsById.get(id)).filter(isObject),
    [catalog, objectsById],
  );
  const partObjects = React.useMemo(
    () => (catalog?.partIds ?? []).map((id) => objectsById.get(id)).filter(isObject),
    [catalog, objectsById],
  );
  const builtinSignificators = React.useMemo(() => {
    const builtinSet = new Set(catalog?.builtinSignificatorIds ?? []);
    return significators.filter((obj) => builtinSet.has(obj.id));
  }, [catalog, significators]);
  const createdSignificators = React.useMemo(() => {
    const builtinSet = new Set(catalog?.builtinSignificatorIds ?? []);
    const partSet = new Set(catalog?.partIds ?? []);
    return significators.filter((obj) => !builtinSet.has(obj.id) && !partSet.has(obj.id));
  }, [catalog, significators]);
  const filteredPartObjects = React.useMemo(() => {
    const filter = (form?.partFilter ?? "").trim().toLowerCase();
    if (!filter) return partObjects;
    return partObjects.filter((obj) => obj.label.toLowerCase().includes(filter));
  }, [form?.partFilter, partObjects]);
  // Deselect all / Default act on the ordinary points; asteroid and fixed-star
  // families keep their picks and have their own group actions.
  const promittorSectionIds = React.useMemo(
    () => promittors.filter((obj) => !searchFamilyOf(obj)).map((obj) => obj.id),
    [promittors],
  );
  const builtinSectionIds = React.useMemo(
    () => builtinSignificators.filter((obj) => !searchFamilyOf(obj)).map((obj) => obj.id),
    [builtinSignificators],
  );
  const createdSectionIds = React.useMemo(() => createdSignificators.map((obj) => obj.id), [createdSignificators]);
  const promittorSection = sectionSelection(form?.promittorIds ?? [], promittorSectionIds, catalog?.presets.promittors.listDefault ?? []);
  const builtinSection = sectionSelection(form?.significatorIds ?? [], builtinSectionIds, catalog?.presets.significators.listDefault ?? []);
  const createdSection = sectionSelection(form?.significatorIds ?? [], createdSectionIds, []);
  const partSection = sectionSelection(form?.significatorIds ?? [], catalog?.partIds ?? [], []);

  const layoutPreset = useListLayoutPreset();
  const searchRowHeight = useListRowHeight("dense");
  const activeRangeStream = React.useMemo(
    () => form ? searchActiveRangeStream(rangeStream, form) : null,
    [form, rangeStream],
  );
  const sortedSourceRows = React.useMemo(() => sortTransitSearchRows(rows, sort), [rows, sort]);
  const listForm = React.useMemo(
    () => form && listDates ? { ...form, ...listDates } : form,
    [form, listDates],
  );
  const sortedRows = React.useMemo(
    () => projectCoveredSearchRows(sortedSourceRows, listForm, rangeStream),
    [listForm, rangeStream, sortedSourceRows],
  );

  const prepareObjectFilterChange = React.useCallback(() => {
    const scroller = searchScrollerRef.current;
    if (!scroller || sortedRows.length === 0) {
      objectFilterAnchorRef.current = null;
      return;
    }
    const sourceIndex = Math.max(
      0,
      Math.min(sortedRows.length - 1, Math.floor(scroller.scrollTop / searchRowHeight)),
    );
    const row = sortedRows[sourceIndex];
    objectFilterAnchorRef.current = {
      rowKey: row.key,
      eventDate: row.eventDate,
      eventJd: row.eventJd,
      sourceIndex,
      withinRowOffset: scroller.scrollTop - sourceIndex * searchRowHeight,
    };
  }, [searchRowHeight, sortedRows]);
  React.useLayoutEffect(() => {
    searchRowHeightRef.current = searchRowHeight;
    preserveSearchViewportRef.current = prepareObjectFilterChange;
  }, [prepareObjectFilterChange, searchRowHeight]);

  const updateForm = React.useCallback((patch: Partial<SearchForm>) => {
    setForm((prev) => (prev ? { ...prev, ...patch } : prev));
  }, []);

  const changeFiltersDock = React.useCallback(
    (dock: SearchFiltersDock) => {
      setFiltersDock(dock);
      setFiltersOpen(true);
    },
    [setFiltersDock],
  );

  const setSelected = React.useCallback((key: SelectionKey, ids: string[]) => {
    if (!form) return;
    const next = { ...form, [key]: ids };
    prepareObjectFilterChange();
    setForm(next);
    saveSettings(next);
  }, [form, prepareObjectFilterChange, saveSettings]);

  const toggleSelected = React.useCallback((key: SelectionKey, id: string, checked: boolean) => {
    if (!form) return;
    const current = new Set(form[key]);
    if (checked) current.add(id);
    else current.delete(id);
    const next = { ...form, [key]: Array.from(current) };
    prepareObjectFilterChange();
    setForm(next);
    saveSettings(next);
  }, [form, prepareObjectFilterChange, saveSettings]);

  const togglePromittor = React.useCallback((id: string, checked: boolean) => {
    if (!form) return;
    const selected = new Set(form.promittorIds);
    if (checked) selected.add(id);
    else selected.delete(id);
    const next = {
      ...form,
      promittorIds: Array.from(selected),
    };
    prepareObjectFilterChange();
    setForm(next);
    saveSettings(next);
  }, [form, prepareObjectFilterChange, saveSettings]);

  const changePartFilter = React.useCallback((partFilter: string) => {
    if (!form) return;
    const next = { ...form, partFilter };
    setForm(next);
    saveSettings(next);
  }, [form, saveSettings]);

  const changeMotionFilter = React.useCallback(
    (key: "promittorMotion" | "significatorMotion", value: TransitSearchMotionFilter) => {
      if (!form) return;
      const next = { ...form, [key]: value };
      prepareObjectFilterChange();
      setForm(next);
      if (canRunSearch(next)) refreshRetainedSearch(next);
      else saveSettings(next);
    },
    [form, prepareObjectFilterChange, refreshRetainedSearch, saveSettings],
  );

  const changeMoonPhase = React.useCallback(
    (moonPhase: MoonPhaseFilter) => {
      if (!form) return;
      const promittorIds = moonPhase && !form.promittorIds.includes("planet:moon")
        ? [...form.promittorIds, "planet:moon"]
        : form.promittorIds;
      const next = { ...form, moonPhase, promittorIds };
      prepareObjectFilterChange();
      setForm(next);
      if (canRunSearch(next)) refreshRetainedSearch(next);
      else saveSettings(next);
    },
    [form, prepareObjectFilterChange, refreshRetainedSearch, saveSettings],
  );

  const changeIncludeSignChanges = React.useCallback((includeSignChanges: boolean) => {
    if (!form) return;
    // The filter switches both parts; only the Transit Calendar narrows them.
    const next = { ...form, includeSignChanges, signChangeIngresses: true, signChangeSynodic: true };
    prepareObjectFilterChange();
    setForm(next);
    saveSettings(next);
  }, [form, prepareObjectFilterChange, saveSettings]);

  const changeLunationOrb = React.useCallback((lunationOrb: number) => {
    if (!form) return;
    const next = { ...form, lunationOrb };
    prepareObjectFilterChange();
    setForm(next);
    saveSettings(next);
  }, [form, prepareObjectFilterChange, saveSettings]);

  const runDateRangeSearch = React.useCallback(
    (fromDate: string, toDate: string) => {
      if (!form) return;
      prepareObjectFilterChange();
      const next = { ...form, fromDate, toDate };
      setForm(next);
      if (canRunSearch(next)) refreshRetainedSearch(next);
    },
    [form, prepareObjectFilterChange, refreshRetainedSearch],
  );

  const runYearSearch = React.useCallback(
    (year: number) => runDateRangeSearch(`${year}-01-01`, `${year}-12-31`),
    [runDateRangeSearch],
  );

  const runThisMonthSearch = React.useCallback(() => {
    const { fromDate, toDate } = searchMonthRange(new Date());
    runDateRangeSearch(fromDate, toDate);
  }, [runDateRangeSearch]);

  // The chevrons beside the date fields page the From–To range by its own
  // length: a month to the next month, a year to the next year. Held, they
  // repeat like the list calendar chevrons: the press searches at once, the
  // held steps move only the date fields, and the release searches the range
  // they landed on. One search per hold, however long.
  const heldRangeRef = React.useRef<{ fromDate: string; toDate: string; moved: boolean } | null>(null);
  const shiftRange = React.useCallback((months: number, options?: ListCalendarJumpOptions) => {
    if (!form) return;
    const held = heldRangeRef.current;
    const base = held ?? form;
    const next = shiftIsoDateRange(base.fromDate, base.toDate, months < 0 ? -1 : 1);
    if (!next) return;
    if (held) {
      heldRangeRef.current = { fromDate: next.fromDate, toDate: next.toDate, moved: true };
      updateForm({ fromDate: next.fromDate, toDate: next.toDate });
      return;
    }
    if (options?.deferLoad) heldRangeRef.current = { fromDate: next.fromDate, toDate: next.toDate, moved: false };
    runDateRangeSearch(next.fromDate, next.toDate);
  }, [form, runDateRangeSearch, updateForm]);
  const settleRange = React.useCallback(() => {
    const held = heldRangeRef.current;
    heldRangeRef.current = null;
    if (held?.moved) runDateRangeSearch(held.fromDate, held.toDate);
  }, [runDateRangeSearch]);
  const rangeBurst = useCalendarBurst(shiftRange, settleRange);

  // Enter in a date field searches with that field's date.
  const submitFromDate = React.useCallback(
    (fromDate: string) => { if (form) runDateRangeSearch(fromDate, form.toDate); },
    [form, runDateRangeSearch],
  );
  const submitToDate = React.useCallback(
    (toDate: string) => { if (form) runDateRangeSearch(form.fromDate, toDate); },
    [form, runDateRangeSearch],
  );

  const runTransitCalendar = React.useCallback(() => {
    if (!form || !catalog?.presets.transitCalendar?.length) return;
    // What the calendar lists is the daemon's `search` options group.
    const contents = transitCalendarQuery(catalog.searchOptions);
    if (contents.techniques.length === 0 && !contents.includeSignChanges) return;
    const next: SearchForm = {
      ...form,
      ...calendarSwitchRange(form, catalog),
      ...contents,
      promittorIds: catalog.presets.transitCalendar,
      significatorIds: catalog.presets.transitCalendar,
      lunationContacts: false,
      aspects: catalog.presets.aspects.major,
      promittorMotion: "",
      significatorMotion: "",
      moonPhase: "",
      partFilter: "",
    };
    prepareObjectFilterChange();
    setForm(next);
    refreshRetainedSearch(next);
  }, [catalog, form, prepareObjectFilterChange, refreshRetainedSearch]);

  const runNatalTransits = React.useCallback(() => {
    if (!form || !catalog) return;
    const next: SearchForm = {
      ...form,
      ...calendarSwitchRange(form, catalog),
      ...natalTransitsQuery(catalog),
    };
    prepareObjectFilterChange();
    setForm(next);
    refreshRetainedSearch(next);
  }, [catalog, form, prepareObjectFilterChange, refreshRetainedSearch]);
  const activeSearchPreset = catalog && form ? searchPresetOnScreen(form, catalog) : null;
  const searchPresetOptions = React.useMemo(() => [
    { value: "natal" as const, label: t("search.calendarNatal") },
    { value: "calendar" as const, label: t("search.calendarMundane") },
  ], [t]);

  // A chart layer change swaps in the new Transit Calendar preset without
  // touching coverage or rows. A list showing the old preset reruns with the
  // new one, quietly, over its resident rows.
  const catalogLayerKeyRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (catalogLoading || !catalog) return;
    if (catalogLayerKeyRef.current === null && !initialCache) {
      catalogLayerKeyRef.current = chartLayerKey;
      return;
    }
    if (catalogLayerKeyRef.current === chartLayerKey) return;
    catalogLayerKeyRef.current = chartLayerKey;
    const controller = new AbortController();
    const promise = contextMode
      ? fetchTransitSearchContextCatalog({ documentId, significatorId, chartRole, customPoints }, controller.signal)
      : fetchTransitSearchCatalog(documentId, controller.signal);
    promise
      .then((data) => {
        if (controller.signal.aborted) return;
        const previous = catalogRef.current?.presets.transitCalendar ?? [];
        const preset = data.presets.transitCalendar ?? [];
        if (sameIds(previous, preset)) return;
        const patched = catalogRef.current
          ? { ...catalogRef.current, presets: { ...catalogRef.current.presets, transitCalendar: preset } }
          : data;
        catalogRef.current = patched;
        setCatalog(patched);
        const current = formRef.current;
        if (current && preset.length
            && sameIds(current.promittorIds, previous) && sameIds(current.significatorIds, previous)) {
          const next: SearchForm = { ...current, promittorIds: preset, significatorIds: preset };
          prepareObjectFilterChange();
          setForm(next);
          refreshRetainedSearch(next);
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) console.error("[search-chart-layers]", err);
      });
    return () => controller.abort();
  }, [catalog, catalogLoading, chartLayerKey, chartRole, contextMode, customPoints, documentId,
    initialCache, prepareObjectFilterChange, refreshRetainedSearch, significatorId]);

  // The Transit Calendar contents and the default range are daemon options
  // (`search` group), shared with Settings. A change patches only the catalog
  // fields that read them; rows, coverage and the scroll position stay.
  const searchOptionsPatchRef = React.useRef<Promise<unknown>>(Promise.resolve());
  const searchOptionsPendingRef = React.useRef(0);
  const changeCalendarContent = React.useCallback((field: TransitCalendarField, value: boolean) => {
    setCatalog((prev) => prev ? { ...prev, searchOptions: { ...prev.searchOptions, [field]: value } } : prev);
    const patch: Partial<OptionsSearch> = { [field]: value };
    searchOptionsPendingRef.current += 1;
    searchOptionsPatchRef.current = searchOptionsPatchRef.current
      .then(() => patchOptions({ search: patch }))
      .catch((err) => setError((err as Error).message))
      .finally(() => { searchOptionsPendingRef.current -= 1; });
  }, []);
  const searchOptionsSeq = useDaemonWorkspaceStore((state) => state.lastSearchOptionsChange?.seq ?? 0);
  const searchOptionsSeqRef = React.useRef(searchOptionsSeq);
  React.useEffect(() => {
    if (searchOptionsSeqRef.current === searchOptionsSeq) return;
    searchOptionsSeqRef.current = searchOptionsSeq;
    const controller = new AbortController();
    const promise = contextMode
      ? fetchTransitSearchContextCatalog({ documentId, significatorId, chartRole, customPoints }, controller.signal)
      : fetchTransitSearchCatalog(documentId, controller.signal);
    promise
      .then((data) => {
        if (controller.signal.aborted) return;
        // A menu toggle still in flight already shows its own value.
        const ownPatchPending = searchOptionsPendingRef.current > 0;
        setCatalog((prev) => prev
          ? {
              ...prev,
              searchOptions: ownPatchPending ? prev.searchOptions : data.searchOptions,
              defaults: {
                ...prev.defaults,
                defaultOffsetMonths: data.defaults.defaultOffsetMonths,
                defaultRangeMonths: data.defaults.defaultRangeMonths,
                lifetimeYears: data.defaults.lifetimeYears,
              },
              lifetimeFrom: data.lifetimeFrom,
              lifetimeTo: data.lifetimeTo,
            }
          : prev);
      })
      .catch((err) => {
        if (!isAbortError(err, controller.signal)) console.error("[search-options]", err);
      });
    return () => controller.abort();
  }, [chartRole, contextMode, customPoints, documentId, searchOptionsSeq, significatorId]);

  const runThisYearSearch = React.useCallback(() => {
    const year = new Date().getFullYear();
    runYearSearch(year);
  }, [runYearSearch]);

  const runLifetimeSearch = React.useCallback(() => {
    if (!catalog?.lifetimeFrom || !catalog.lifetimeTo) return;
    runDateRangeSearch(catalog.lifetimeFrom, catalog.lifetimeTo);
  }, [catalog, runDateRangeSearch]);

  const saveDefaultRange = React.useCallback(() => {
    setError(null);
    const request = contextMode
      ? updateSearchContextDefaultRange({
          documentId,
          significatorId,
          chartRole,
          customPoints,
          ...rangeDraft,
        })
      : updateSearchDefaultRange({ documentId, ...rangeDraft });
    void request
      .then((result) => {
        setRangeDraft({
          offsetMonths: result.defaultOffsetMonths,
          rangeMonths: result.defaultRangeMonths,
          lifetimeYears: result.lifetimeYears,
        });
        setCatalog((prev) =>
          prev
            ? {
                ...prev,
                defaults: {
                  ...prev.defaults,
                  defaultOffsetMonths: result.defaultOffsetMonths,
                  defaultRangeMonths: result.defaultRangeMonths,
                  lifetimeYears: result.lifetimeYears,
                  fromDate: result.fromDate,
                  toDate: result.toDate,
                },
                lifetimeFrom: result.lifetimeFrom,
                lifetimeTo: result.lifetimeTo,
              }
            : prev,
        );
        setSettingsOpen(false);
      })
      .catch((err) => setError((err as Error).message));
  }, [chartRole, contextMode, customPoints, documentId, rangeDraft, significatorId]);

  const resetStandardSettings = React.useCallback(() => {
    if (!catalog || !form) return;
    const next: SearchForm = {
      ...form,
      fromDate: catalog.defaults.fromDate,
      toDate: catalog.defaults.toDate,
      promittorIds: catalog.presets.promittors.listDefault,
      significatorIds: catalog.presets.significators.listDefault,
      aspects: catalog.presets.aspects.major,
      includeSignChanges: false,
      signChangeIngresses: true,
      signChangeSynodic: true,
      promittorMotion: "",
      significatorMotion: "",
      moonPhase: "",
      lunationOrb: 3,
      lunationContacts: true,
      partFilter: "",
    };
    prepareObjectFilterChange();
    setForm(next);
    saveSettings(next);
  }, [catalog, form, prepareObjectFilterChange, saveSettings]);

  /** Replaces one section's picks and keeps every other section's. */
  const replaceSectionSelection = React.useCallback(
    (key: SelectionKey, sectionIds: readonly string[], nextIds: readonly string[]) => {
      if (!form) return;
      const section = new Set(sectionIds);
      setSelected(key, uniqueIds([
        ...form[key].filter((id) => !section.has(id)),
        ...nextIds.filter((id) => section.has(id)),
      ]));
    },
    [form, setSelected],
  );

  const filtersAtDefault = Boolean(catalog && form)
    && sameIdSet(form?.promittorIds ?? [], catalog?.presets.promittors.listDefault ?? [])
    && sameIdSet(form?.significatorIds ?? [], catalog?.presets.significators.listDefault ?? [])
    && sameIdSet(form?.aspects ?? [], catalog?.presets.aspects.major ?? [])
    && !form?.promittorMotion && !form?.significatorMotion && !form?.moonPhase && !form?.partFilter;

  /** Reset filters: points, aspects and motion back to the defaults; dates stay. */
  const resetFilters = React.useCallback(() => {
    if (!catalog || !form) return;
    const next: SearchForm = {
      ...form,
      promittorIds: catalog.presets.promittors.listDefault,
      significatorIds: catalog.presets.significators.listDefault,
      aspects: catalog.presets.aspects.major,
      promittorMotion: "",
      significatorMotion: "",
      moonPhase: "",
      partFilter: "",
    };
    prepareObjectFilterChange();
    setForm(next);
    saveSettings(next);
  }, [catalog, form, prepareObjectFilterChange, saveSettings]);

  const currentYear = React.useMemo(() => {
    const value = Number((form?.fromDate ?? "").slice(0, 4));
    return Number.isFinite(value) && value > 0 ? value : new Date().getFullYear();
  }, [form?.fromDate]);
  const extendRange = React.useCallback(
    (direction: "previous" | "next") => {
      if (!form || !datesReady || !canRunSearch(form) || rangeExtendInFlightRef.current) return;
      const backward = direction === "previous";
      const source = rangeStreamRef.current;
      const current = searchActiveRangeStream(source, form);
      if (
        !source
        || searchLoading
        || !current
        || (backward ? current.coverageFrom <= form.fromDate : current.exhaustedNext)
        || !current.coverageTo
        || !retainedSearchSourceCoversForm(current.queryForm ?? form, form)
      ) return;
      // Scrolling up searches the dates before the list, scrolling down those after it.
      const nextFrom = nextIsoDate(current.coverageTo);
      if (!backward && (!nextFrom || nextFrom > form.toDate)) return;
      const seed = backward
        ? searchSeedRangeBefore(current.coverageFrom, form.fromDate)
        : searchSeedRange(nextFrom ?? "", form.toDate);
      if (!seed) return;

      const controller = new AbortController();
      rangeExtendInFlightRef.current = true;
      rangeExtendControllerRef.current = controller;
      setSearchLoading(true);
      setError(null);
      const sourceForm = current.queryForm ?? form;
      const requestSeq = searchRequestSeqRef.current;
      const request: TransitSearchRequest = {
        ...buildRequest(sourceForm, false),
        fromDate: seed.fromDate,
        toDate: seed.toDate,
        ownerScope: "search:range",
        cursorDirection: backward ? "previous" : "next",
        cursorRowBudget: Math.max(
          SEARCH_EDGE_MIN_ROWS,
          searchViewportRowCount(searchScrollerRef.current, searchRowHeight) * 2,
        ),
        cursorAnchorDate: backward ? seed.toDate : seed.fromDate,
        cursorRangeFrom: backward ? form.fromDate : current.rangeFrom,
        cursorRangeTo: form.toDate,
      };
      let startedSessionId = "";
      const applyProgress = (result: TransitSearchProgressResult) => {
        if (controller.signal.aborted || result.cancelled || searchRequestSeqRef.current !== requestSeq) return;
        if (result.error) throw new Error(result.error);
        if (!result.cursor || result.truncated) return;
        const live = rangeStreamRef.current;
        if (!live || live.queryKey !== source.queryKey) return;
        if (!formRef.current || searchRangeQueryKey(retainedSearchSourceForm(formRef.current)) !== current.queryKey) {
          controller.abort();
          return;
        }
        const nextRows = mergeSearchStreamRows(rowsRef.current, result.rows);
        const nextStream = backward
          ? mergeSearchRangeCoverage(live, current, current.coverageTo, result.cursor.coverageFrom)
          : mergeSearchRangeCoverage(live, current, result.cursor.coverageTo);
        preserveSearchViewportRef.current();
        rowsRef.current = nextRows;
        rangeStreamRef.current = nextStream;
        React.startTransition(() => {
          const isCurrent = () => !controller.signal.aborted && searchRequestSeqRef.current === requestSeq;
          setRows((currentRows) => isCurrent() ? nextRows : currentRows);
          setSummary((currentSummary) => isCurrent() ? t("search.resultCount").replace(
            "{count}", String(projectTransitSearchRows(nextRows, formRef.current).length),
          ) : currentSummary);
          setTimeDisplay((currentDisplay) => isCurrent() ? result.timeDisplay ?? catalogRef.current?.timeDisplay ?? null : currentDisplay);
          setRangeStream((currentStream) => isCurrent() ? nextStream : currentStream);
        });
      };

      void startSearchRequest(request, controller.signal)
        .then(async (initial) => {
          if (controller.signal.aborted) {
            void cancelTransitSearch(initial.sessionId).catch(() => undefined);
            return;
          }
          startedSessionId = initial.sessionId;
          currentSearchSessionRef.current = initial.sessionId;
          const final = await followTransitSearchProgress(initial, controller.signal, applyProgress);
          if (controller.signal.aborted || searchRequestSeqRef.current !== requestSeq || final.cancelled) return;
          const reached = backward
            ? Boolean(final.cursor?.coverageFrom && final.cursor.coverageFrom <= seed.toDate)
            : Boolean(final.cursor?.coverageTo && nextFrom && final.cursor.coverageTo >= nextFrom);
          if (final.truncated || !reached) {
            throw new Error(t("search.searchFailed"));
          }
        })
        .catch((err) => {
          if (isAbortError(err, controller.signal) || searchRequestSeqRef.current !== requestSeq) return;
          setError((err as Error).message);
        })
        .finally(() => {
          if (rangeExtendControllerRef.current === controller) {
            rangeExtendControllerRef.current = null;
            rangeExtendInFlightRef.current = false;
            setSearchLoading(false);
            setEdgeCheckNonce((value) => value + 1);
          }
          if (controller.signal.aborted && startedSessionId) {
            void cancelTransitSearch(startedSessionId).catch(() => undefined);
          }
          if (currentSearchSessionRef.current === startedSessionId) {
            currentSearchSessionRef.current = null;
          }
        });
    },
    [buildRequest, datesReady, form, searchLoading, searchRowHeight, startSearchRequest, t],
  );
  useFixedRowHeightAnchor(searchScrollerRef, sortedRows.length, searchRowHeight, {
    syncEvent: SEARCH_VIRTUAL_SCROLL_SYNC_EVENT,
  });
  const hasSearchForm = Boolean(catalog && form);
  React.useLayoutEffect(() => {
    const scroller = searchScrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = retainedScrollTopRef.current;
    scroller.dispatchEvent(new Event(SEARCH_VIRTUAL_SCROLL_SYNC_EVENT));
    const rememberScroll = () => {
      retainedScrollTopRef.current = scroller.scrollTop;
      const entry = getCachedListPayload<TransitSearchCacheEntry>(TRANSIT_SEARCH_CACHE, catalogContextKey);
      if (entry?.ui) entry.ui.scrollTop = scroller.scrollTop;
    };
    scroller.addEventListener("scroll", rememberScroll, { passive: true });
    return () => scroller.removeEventListener("scroll", rememberScroll);
  }, [catalogContextKey, hasSearchForm]);
  React.useLayoutEffect(() => {
    const anchor = objectFilterAnchorRef.current;
    if (!anchor) return;
    const scroller = searchScrollerRef.current;
    if (!scroller) return;
    objectFilterAnchorRef.current = null;
    if (sortedRows.length === 0) {
      scroller.scrollTop = 0;
      scroller.dispatchEvent(new Event(SEARCH_VIRTUAL_SCROLL_SYNC_EVENT));
      return;
    }
    const survivingIndex = sortedRows.findIndex((row) => row.key === anchor.rowKey);
    const targetIndex = survivingIndex >= 0
      ? survivingIndex
      : nearestTransitSearchRowIndex(sortedRows, anchor.eventJd, anchor.sourceIndex);
    const viewportHeight = eventListBodyViewportHeight(scroller, searchRowHeight * 12);
    const maxTop = Math.max(0, sortedRows.length * searchRowHeight - viewportHeight);
    scroller.scrollTop = Math.max(
      0,
      Math.min(maxTop, targetIndex * searchRowHeight + anchor.withinRowOffset),
    );
    scroller.dispatchEvent(new Event(SEARCH_VIRTUAL_SCROLL_SYNC_EVENT));
  }, [searchRowHeight, sortedRows]);
  const canExtendForward = Boolean(
    activeRangeStream?.coverageTo
    && form
    && datesReady
    && canRunSearch(form)
    && !searchLoading
    && !error
    && activeRangeStream.coverageTo < form.toDate
    && !activeRangeStream.exhaustedNext,
  );
  const canExtendBackward = Boolean(
    activeRangeStream?.coverageTo
    && form
    && datesReady
    && canRunSearch(form)
    && !searchLoading
    && !error
    && activeRangeStream.coverageFrom > form.fromDate,
  );
  // Finish a range that fits in a single seed even when its first rows fill
  // the viewport. Longer searches still load additional dates at the edge.
  const shouldFinishShortRange = Boolean(canExtendForward && form
    && searchSeedRange(form.fromDate, form.toDate)?.toDate === form.toDate);
  React.useEffect(() => {
    if (shouldFinishShortRange) extendRange("next");
  }, [edgeCheckNonce, extendRange, shouldFinishShortRange]);
  useEdgeExtend({
    scrollerRef: searchScrollerRef,
    rowCount: sortedRows.length,
    thresholdPx: searchRowHeight * 6,
    canExtendBackward,
    canExtendForward: canExtendForward && !shouldFinishShortRange,
    onExtend: extendRange,
    recheckToken: edgeCheckNonce,
    fillViewport: true,
  });
  const sourceQueryForm = rangeStream?.queryForm ?? form;
  const visibleColumns = React.useMemo(
    () =>
      listKeyDisplayOrder(getVisibleColumns(rows, sourceQueryForm, t), layoutPreset, {
        dateKeys: ["date"],
        timeKeys: ["time"],
        eventKeys: ["aspect"],
      }),
    [layoutPreset, rows, sourceQueryForm, t],
  );
  const tableResize = useResizableTableColumns({
    storageKey: "transit-search",
    columnIds: visibleColumns,
  });
  const selectedRows = React.useMemo(
    () => sortedRows.filter((row) => selectedRowKeys.has(row.key)),
    [selectedRowKeys, sortedRows],
  );
  const selectRow = React.useCallback((row: TransitSearchRow, event?: React.MouseEvent) => {
    setSelectedRowKeys((prev) => {
      if (event?.metaKey || event?.ctrlKey) {
        const next = new Set(prev);
        if (next.has(row.key)) {
          next.delete(row.key);
        } else {
          next.add(row.key);
        }
        return next;
      }
      return new Set([row.key]);
    });
  }, []);
  const selectRowForContextMenu = React.useCallback((row: TransitSearchRow) => {
    setContextRowKey(row.key);
    setSelectedRowKeys((prev) => (prev.has(row.key) ? prev : new Set([row.key])));
  }, []);
  const selectAllRows = React.useCallback(() => {
    setSelectedRowKeys(new Set(sortedRows.map((row) => row.key)));
  }, [sortedRows]);
  const openTimedChart = React.useCallback<SearchOpenTimedChart>(
    (row, action) => {
      if (!row.canOpenChart || !row.openDatetime) return;
      setError(null);
      // The chart opens into the chart frame, so full screen ends with the click.
      setPaneFull(false);
      const finishSnapshotCommand = beginWorkspaceSnapshotCommand();
      void openDirectionsTimedChart(
        documentId,
        action,
        row.openDatetime,
        row.technique === "converse_transits" ? null : row.eventJd,
        null,
        null,
        showRadix,
        row.technique === "converse_transits"
          ? {
              sourceTechnique: row.technique,
              symbolicWhenIso: row.displayDatetime,
              symbolicEventJd: row.eventJd,
            }
          : null,
      )
        .then((result) => {
          applyTimedChartOpenResult(result);
          if (!result.documentId) {
            throw new Error(tf("search.timedChartNoDocument", "Timed chart action did not open a document."));
          }
        })
        .catch((err) => {
          const message = (err as Error).message || tf("search.timedChartFailed", "Timed chart action failed");
          setError(message);
          console.error("[search-timed-chart]", err);
        })
        .finally(finishSnapshotCommand);
    },
    [applyTimedChartOpenResult, documentId, setPaneFull, showRadix, tf],
  );

  if (!catalog || !form) {
    return (
      <div className="relative flex h-full min-h-0 w-full items-center justify-center bg-background">
        <span className="text-sm text-muted-foreground">
          {catalogLoading ? <LoadingLabel label={t("search.loadingSearch")} /> : error ?? <LoadingLabel label={t("search.loadingSearch")} />}
        </span>
      </div>
    );
  }

  const canSearch = datesReady && canRunSearch(form);
  const dateConvention = coerceDateConvention(catalog.dateConvention);
  // The status line is the result count. A search that runs long enough for
  // the header dots counts its own rows as they arrive; a quick one never
  // changes the line before its rows swap in.
  const searchInFlight = showSearchBusy ? searchProgress : null;
  const projectedSummary = searchInFlight
    ? t("search.resultCount").replace("{count}", String(searchInFlight.rowCount))
    : sortedRows.length === rows.length
      ? summary
      : t("search.resultCount").replace("{count}", String(sortedRows.length));
  const validDateRange = datesReady && searchDatesValid(form);
  const searchStatus = !validDateRange
    ? t("search.searchPausedInvalidDates")
    : projectedSummary;
  // What the chevrons page by, named on their hover.
  const rangePage = validDateRange ? shiftIsoDateRange(form.fromDate, form.toDate, 1) : null;
  const rangePageLabels = rangePage?.months === 1
    ? { previous: t("search.previousMonth"), next: t("search.nextMonth") }
    : rangePage?.months === 12
      ? { previous: t("search.previousYear"), next: t("search.nextYear") }
      : { previous: t("search.previousPeriod"), next: t("search.nextPeriod") };
  const paneSeedGlyph = props.mode === "context" ? (props.glyph ?? "") : "";
  const paneSeedLabel = props.mode === "context" ? (props.label ?? "") : "";
  const seedGlyph = catalog.initialSignificatorGlyph || paneSeedGlyph;
  const seedGlyphFont = catalog.initialSignificatorGlyph
    ? catalog.initialSignificatorGlyphFont
    : "morinus";
  const seedLabel = catalog.initialSignificatorLabel || paneSeedLabel;
  // Docked at the bottom the rail reads left to right: setup (Techniques,
  // Aspects), From, then To and its families, in three independent columns
  // when wide; narrower, setup becomes a shared top row and From | To sit side
  // by side below it. Docked right everything stacks in that order until the
  // filters are as wide as the bottom dock (Search full screen).
  const filterSetup = (
    <>
      <TechniqueGroup
        techniques={techniques}
        selected={form.techniques}
        includeSignChanges={form.includeSignChanges}
        onToggle={(id, checked) => toggleSelected("techniques", id, checked)}
        onIncludeSignChanges={changeIncludeSignChanges}
      />
      <AspectGroup
        selected={form.aspects}
        catalog={catalog}
        lunationOrb={form.lunationOrb}
        lunarEventsEnabled={form.techniques.includes("lunations") || form.techniques.includes("eclipses")}
        onToggle={(id, checked) => toggleSelected("aspects", id, checked)}
        onSetAll={() => setSelected("aspects", catalog.presets.aspects.all)}
        onSetMajor={() => setSelected("aspects", catalog.presets.aspects.major)}
        onClear={() => setSelected("aspects", catalog.presets.aspects.clear)}
        onLunationOrbChange={changeLunationOrb}
      />
    </>
  );
  const filterFrom = (
    <>
      <SelectionGroup
        title={t("search.fromPoints")}
        selected={form.promittorIds}
        items={promittors}
        motionFilter={form.promittorMotion}
        moonPhase={form.moonPhase}
        onMotionFilterChange={(value) => changeMotionFilter("promittorMotion", value)}
        onMoonPhaseChange={changeMoonPhase}
        onToggle={togglePromittor}
        onReplaceFamily={(ids, next) => replaceSectionSelection("promittorIds", ids, next)}
        actions={[
          { label: t("listFilters.deselectAll"), disabled: promittorSection.noneSelected,
            onClick: () => replaceSectionSelection("promittorIds", promittorSectionIds, []) },
          { label: t("listFilters.default"), disabled: promittorSection.isDefault,
            onClick: () => replaceSectionSelection("promittorIds", promittorSectionIds, promittorSection.defaults) },
        ]}
      />
    </>
  );
  const filterTargets = (
    <>
      <SelectionGroup
        title={t("search.toPoints")}
        selected={form.significatorIds}
        items={builtinSignificators}
        motionFilter={form.significatorMotion}
        onMotionFilterChange={(value) => changeMotionFilter("significatorMotion", value)}
        onToggle={(id, checked) => toggleSelected("significatorIds", id, checked)}
        onReplaceFamily={(ids, next) => replaceSectionSelection("significatorIds", ids, next)}
        actions={[
          { label: t("listFilters.deselectAll"), disabled: builtinSection.noneSelected,
            onClick: () => replaceSectionSelection("significatorIds", builtinSectionIds, []) },
          { label: t("listFilters.default"), disabled: builtinSection.isDefault,
            onClick: () => replaceSectionSelection("significatorIds", builtinSectionIds, builtinSection.defaults) },
        ]}
      />
      {createdSignificators.length > 0 ? (
        <SelectionGroup
          title={t("search.createdPoints")}
          selected={form.significatorIds}
          items={createdSignificators}
            onToggle={(id, checked) => toggleSelected("significatorIds", id, checked)}
          actions={[
            { label: t("listFilters.deselectAll"), disabled: createdSection.noneSelected,
              onClick: () => replaceSectionSelection("significatorIds", createdSectionIds, []) },
            { label: t("listFilters.selectAll"), disabled: createdSection.allSelected,
              onClick: () => replaceSectionSelection("significatorIds", createdSectionIds, createdSectionIds) },
          ]}
        />
      ) : null}
      {partObjects.length > 0 ? (
        <SelectionGroup
          title={t("search.arabicParts")}
          selected={form.significatorIds}
          items={filteredPartObjects}
          wideRows
          filterValue={form.partFilter}
          onFilterChange={changePartFilter}
          onToggle={(id, checked) => toggleSelected("significatorIds", id, checked)}
          actions={[
            { label: t("listFilters.deselectAll"), disabled: partSection.noneSelected,
              onClick: () => replaceSectionSelection("significatorIds", catalog.partIds, []) },
            { label: t("listFilters.selectAll"), disabled: partSection.allSelected,
              onClick: () => replaceSectionSelection("significatorIds", catalog.partIds, catalog.partIds) },
          ]}
        />
      ) : null}
    </>
  );

  return (
    <div className="flex h-full min-h-0 w-full flex-col bg-background">
      <div className="grid gap-[var(--aries-control-gap)] border-b border-border px-[var(--aries-pane-header-compact-padding-x)] py-[var(--aries-pane-header-padding-y)]">
        <div className="flex flex-wrap items-center justify-between gap-[var(--aries-control-gap)]">
          <div className="aries-search-panel-heading break-words text-sm">
            {radixName || sourceName || catalog.sourceName}
          </div>
          <div className="ml-auto flex items-center gap-[var(--aries-control-gap)]">
            {showSearchBusy ? <span className="shrink-0 aries-list-secondary-text text-muted-foreground">
              <LoadingLabel label={t("search.searching")} />
            </span> : null}
            {/* Neither half is selected when the query on screen is neither preset. */}
            <ListSegmentedControl
              label={t("search.calendarSwitch")}
              labelPlacement="inline"
              options={searchPresetOptions}
              value={activeSearchPreset ?? ""}
              onChange={(preset) => (preset === "calendar" ? runTransitCalendar() : runNatalTransits())}
            />
          </div>
        </div>
        <div className="flex min-w-0 items-end gap-[var(--aries-control-gap)]">
          {onClose && mobile ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={onClose}
              aria-label={t("search.closeSearch")}
              className="mb-0.5"
            >
              <X className="size-[var(--aries-control-icon-size)]" />
            </Button>
          ) : null}
          {onClose ? (
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              onClick={() => setPaneFull(!paneFull)}
              aria-label={t(paneFull ? "search.exitFullScreen" : "search.fullScreen")}
              aria-pressed={paneFull}
              title={t(paneFull ? "search.exitFullScreen" : "search.fullScreen")}
              className="mb-0.5"
            >
              {paneFull
                ? <Minimize2 className="size-[var(--aries-control-icon-size)]" />
                : <Maximize2 className="size-[var(--aries-control-icon-size)]" />}
            </Button>
          ) : null}
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-[var(--aries-control-gap)]">
            <DateField
              label={t("search.from")}
              value={form.fromDate}
              convention={dateConvention}
              onValidityChange={setFromDateValidity}
              onChange={(fromDate) => updateForm({ fromDate })}
              onSubmit={submitFromDate}
            />
            <DateField
              label={t("search.to")}
              value={form.toDate}
              convention={dateConvention}
              onValidityChange={setToDateValidity}
              onChange={(toDate) => updateForm({ toDate })}
              onSubmit={submitToDate}
            />
          </div>
          <div className="mb-0.5 flex shrink-0 items-center">
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={!validDateRange || !rangePage}
              aria-label={rangePageLabels.previous}
              title={rangePageLabels.previous}
              {...rangeBurst(-1)}
            >
              <ChevronLeft className="size-[var(--aries-control-icon-size)]" />
            </Button>
            <Button
              type="button"
              size="icon-xs"
              variant="ghost"
              disabled={!validDateRange || !rangePage}
              aria-label={rangePageLabels.next}
              title={rangePageLabels.next}
              {...rangeBurst(1)}
            >
              <ChevronRight className="size-[var(--aries-control-icon-size)]" />
            </Button>
          </div>
          <Button
            type="button"
            size="xs"
            className="mb-0.5 shrink-0"
            disabled={!canSearch}
            onClick={searchNow}
          >
            <Search className="size-[var(--aries-control-icon-size)]" />
            {t("search.search")}
          </Button>
        </div>
        <div className="flex min-w-0 items-center justify-between gap-[var(--aries-form-field-gap)]">
          <div className="flex min-w-0 flex-1 items-center gap-[var(--aries-form-field-gap)] overflow-hidden text-[length:var(--aries-font-size-small)] text-muted-foreground">
            {contextMode && seedGlyph ? (
              <span className="inline-flex min-w-0 shrink-0 items-center gap-[var(--aries-control-gap-compact)]">
                <Glyph ch={seedGlyph} font={seedGlyphFont} className="text-sm" title={seedLabel} />
                {seedLabel ? <span className="max-w-20 truncate">{seedLabel}</span> : null}
              </span>
            ) : null}
            <span className="min-w-0 flex-1 truncate" role="status" aria-live="polite" aria-atomic="true" title={searchStatus}>
              {searchStatus}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-[var(--aries-control-gap-compact)]">
            <ListLayoutPresetControl />
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="px-[var(--aries-control-gap)] text-[length:var(--aries-font-size-small)] tabular-nums whitespace-nowrap"
              onClick={runThisMonthSearch}
            >
              {t("search.thisMonth")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="px-[var(--aries-control-gap)] text-[length:var(--aries-font-size-small)] tabular-nums whitespace-nowrap"
              onClick={runThisYearSearch}
            >
              {t("search.thisYear")}
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              className="px-[var(--aries-control-gap)] text-[length:var(--aries-font-size-small)] whitespace-nowrap"
              disabled={!catalog.lifetimeFrom || !catalog.lifetimeTo}
              onClick={runLifetimeSearch}
              title={t("search.lifetimeTooltip").replace("{years}", String(catalog.defaults.lifetimeYears))}
            >
              {t("search.lifetime")}
            </Button>
            {[currentYear - 1, currentYear, currentYear + 1].map((year) => (
              <Button
                key={year}
                type="button"
                size="xs"
                variant="ghost"
                className="px-[var(--aries-control-gap)] text-[length:var(--aries-font-size-small)] tabular-nums"
                onClick={() => runYearSearch(year)}
              >
                {year}
              </Button>
            ))}
            <Button
              type="button"
              size="xs"
              variant={filtersOpen ? "default" : "outline"}
              aria-pressed={filtersOpen}
              aria-label={t("search.filters")}
              title={t("search.filters")}
              className="px-[var(--aries-control-gap)]"
              onClick={() => setFiltersOpen((open) => !open)}
            >
              <ListFilter className="size-[var(--aries-control-icon-size)]" />
            </Button>
            <Button
              type="button"
              size="xs"
              variant="ghost"
              aria-label={t("listFilters.resetFilters")}
              title={t("listFilters.resetFilters")}
              className="px-[var(--aries-control-gap)]"
              disabled={filtersAtDefault}
              onClick={resetFilters}
            >
              <RotateCcw className="size-[var(--aries-control-icon-size)]" />
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={
                  <Button
                    type="button"
                    size="xs"
                    variant="outline"
                    aria-label={t("search.searchSettingsAria")}
                    title={t("search.searchSettingsAria")}
                    className="px-[var(--aries-control-gap)]"
                  />
                }
              >
                <Settings2 className="size-[var(--aries-control-icon-size)]" />
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-56">
                <DropdownMenuItem onClick={resetStandardSettings}>
                  {t("search.resetToStandard")}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{t("search.transitCalendar")}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    {SEARCH_CALENDAR_CONTENTS.map(({ field, labelKey }) => (
                      <DropdownMenuCheckboxItem
                        key={field}
                        checked={catalog.searchOptions[field]}
                        closeOnClick={false}
                        onCheckedChange={(checked) => changeCalendarContent(field, checked === true)}
                      >
                        {t(labelKey)}
                      </DropdownMenuCheckboxItem>
                    ))}
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSub>
                  <DropdownMenuSubTrigger>{t("search.filtersPane")}</DropdownMenuSubTrigger>
                  <DropdownMenuSubContent>
                    <DropdownMenuRadioGroup
                      value={filtersDock}
                      onValueChange={(value) => {
                        if (value === "right" || value === "bottom") changeFiltersDock(value);
                      }}
                    >
                      <DropdownMenuRadioItem value="right">
                        {t("search.filtersPaneRight")}
                      </DropdownMenuRadioItem>
                      <DropdownMenuRadioItem value="bottom">
                        {t("search.filtersPaneBottom")}
                      </DropdownMenuRadioItem>
                    </DropdownMenuRadioGroup>
                  </DropdownMenuSubContent>
                </DropdownMenuSub>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
                  {t("search.searchSettingsItem")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      <div className="relative flex min-h-0 flex-1">
        <ResizablePanelGroup
          autoSaveId={`aries.search-results-vs-filters-${paneFull ? "full-" : ""}${filtersDock}`}
          direction={filtersDock === "right" ? "horizontal" : "vertical"}
          className="min-h-0 min-w-0"
        >
          <ResizablePanel id="search-results" order={1} defaultSize={paneFull ? 50 : 55} minSize={20} className="min-h-0 min-w-0">
            <div className="flex h-full min-h-0 min-w-0 flex-col">
              {error ? (
                <div className="border-b border-border px-[var(--aries-pane-content-padding)] py-[var(--aries-pane-header-padding-y)] text-xs text-destructive">
                  {error}
                </div>
              ) : null}
              <div ref={searchScrollerRef} aria-busy={searchLoading || catalogLoading} className="aries-search-results-scroller flex-1 min-h-0 overflow-y-auto">
                <table
                  className={cn(LIST_ROLE_CLASSES.dense, "border-collapse leading-tight", tableResize.tableClassName)}
                  style={tableResize.tableStyle}
                >
                  {tableResize.colGroup}
                  <thead className="sticky top-0 z-10 bg-background">
                    <tr className="aries-list-row border-b">
                      {visibleColumns.map((column) => (
                        <th
                          key={column}
                          className={cn(
                            "aries-list-head-cell relative border-0 font-medium",
                            column === "mz" || column === "dc" ? "px-0.5" : "",
                            SEARCH_COLUMNS[column].headClass,
                          )}
                        >
                          <button
                            type="button"
                            className="inline-flex items-center gap-[var(--aries-control-gap-compact)]"
                            onClick={() =>
                              setSort((current) => ({
                                column,
                                ascending: current?.column === column ? !current.ascending : true,
                              }))
                            }
                          >
                            <span>{searchColumnLabel(t, column, visibleColumns, timeDisplay?.columnLabel)}</span>
                            {sort?.column === column ? (
                              sort.ascending ? (
                                <ArrowUp className="size-3 shrink-0" />
                              ) : (
                                <ArrowDown className="size-3 shrink-0" />
                              )
                            ) : null}
                          </button>
                          {column === "technique"
                            ? techniqueColumnVocabulary(sourceQueryForm, t).map((label) => (
                                // The column holds its widest possible label, so a
                                // label that comes and goes moves nothing.
                                <span key={label} aria-hidden className="invisible block h-0 overflow-hidden whitespace-nowrap">
                                  {label}
                                </span>
                              ))
                            : null}
                          <ColumnResizeHandle
                            columnId={column}
                            getResizeHandleProps={tableResize.getResizeHandleProps}
                          />
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <VirtualizedSearchRows
                    rows={sortedRows}
                    loading={searchLoading && listDates === null}
                    emptyLabel={validDateRange ? t("search.noResultsSetRange") : t("search.searchPausedInvalidDates")}
                    loadingLabel={t("search.searchingEmpty")}
                    loadingHint={t("search.searchingEmptyHint")}
                    colSpan={visibleColumns.length}
                    scrollerRef={searchScrollerRef}
                    rowHeight={searchRowHeight}
                    renderRow={(row) => (
                        <SearchRow
                          key={row.key}
                          row={row}
                          rowHeight={searchRowHeight}
                          selected={selectedRowKeys.has(row.key)}
                          contextMenuActive={contextRowKey === row.key}
                          contextMenuRows={contextRowKey === row.key ? selectedRows : EMPTY_SEARCH_ROWS}
                          visibleColumns={visibleColumns}
                          onSelect={selectRow}
                          onContextSelect={selectRowForContextMenu}
                          onSelectAll={selectAllRows}
                          onOpenTimedChart={openTimedChart}
                          onActionError={setError}
                        />
                    )}
                  />
                </table>
              </div>
            </div>
          </ResizablePanel>
          {filtersOpen ? (
            <>
              <ResizableHandle />
              <ResizablePanel
                id={`search-filters-${filtersDock}`}
                order={2}
                defaultSize={paneFull ? 50 : 45}
                minSize={filtersDock === "right" ? 30 : 20}
                className="min-h-0 min-w-0"
              >
                <div data-aries-surface="panel" className="flex h-full min-h-0 flex-col bg-background">
                  <div className="flex shrink-0 items-center justify-between px-[var(--aries-pane-header-compact-padding-x)] py-[var(--aries-control-gap-compact)]">
                    <h2 className="aries-search-panel-heading text-xs">{t("search.filters")}</h2>
                    <Button type="button" size="icon-xs" variant="ghost" onClick={() => setFiltersOpen(false)} aria-label={t("search.closeFilters")}>
                      <X className="size-[var(--aries-control-icon-size)]" />
                    </Button>
                  </div>
                  <div className="min-h-0 flex-1 overflow-auto px-[var(--aries-pane-header-compact-padding-x)] pb-[var(--aries-pane-title-gap)]">
                    {filtersDock === "bottom" ? (
                      <div className="@container">
                        <div className={SEARCH_FILTER_BOTTOM_GRID}>
                          <div className={SEARCH_FILTER_SETUP}>{filterSetup}</div>
                          <div className={SEARCH_FILTER_COLUMN}>{filterFrom}</div>
                          <div className={SEARCH_FILTER_COLUMN}>{filterTargets}</div>
                        </div>
                      </div>
                    ) : (
                      <div className="@container">
                        <div className={SEARCH_FILTER_RIGHT_GRID}>
                          <div className={SEARCH_FILTER_RIGHT_SETUP}>{filterSetup}</div>
                          <div className={SEARCH_FILTER_COLUMN}>{filterFrom}</div>
                          <div className={SEARCH_FILTER_COLUMN}>{filterTargets}</div>
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </ResizablePanel>
            </>
          ) : null}
        </ResizablePanelGroup>
      </div>
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("search.searchSettingsTitle")}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-[var(--aries-form-row-gap)]">
            <label className="grid gap-[var(--aries-control-gap-compact)]">
              <span className="text-xs text-muted-foreground">{t("search.offsetMonths")}</span>
              <Input
                type="number"
                min={-120}
                max={120}
                defaultValue={rangeDraft.offsetMonths}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setRangeDraft((prev) => ({
                    ...prev,
                    offsetMonths: clampInteger(value, -120, 120, prev.offsetMonths),
                  }));
                }}
              />
            </label>
            <label className="grid gap-[var(--aries-control-gap-compact)]">
              <span className="text-xs text-muted-foreground">{t("search.rangeMonths")}</span>
              <Input
                type="number"
                min={1}
                max={120}
                value={rangeDraft.rangeMonths}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setRangeDraft((prev) => ({
                    ...prev,
                    rangeMonths: clampInteger(value, 1, 120, prev.rangeMonths),
                  }));
                }}
              />
            </label>
            <label className="grid gap-[var(--aries-control-gap-compact)]">
              <span className="text-xs text-muted-foreground">{t("search.lifetimeRangeYears")}</span>
              <Input
                type="number"
                min={1}
                max={500}
                value={rangeDraft.lifetimeYears}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setRangeDraft((prev) => ({
                    ...prev,
                    lifetimeYears: clampInteger(value, 1, 500, prev.lifetimeYears),
                  }));
                }}
              />
            </label>
          </div>
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>
              {t("search.cancel")}
            </DialogClose>
            <Button type="button" onClick={saveDefaultRange}>
              {t("search.apply")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function sortTransitSearchRows(
  rows: TransitSearchRow[],
  sort: SearchSortState | null,
): TransitSearchRow[] {
  if (!sort) return rows;
  return rows
    .map((row, originalIndex) => ({ row, originalIndex }))
    .sort((a, b) => {
      const cmp = compareSearchValues(
        transitSearchSortValue(a.row, sort.column),
        transitSearchSortValue(b.row, sort.column),
      );
      if (cmp !== 0) return sort.ascending ? cmp : -cmp;
      return a.originalIndex - b.originalIndex;
    })
    .map(({ row }) => row);
}

function VirtualizedSearchRows({
  rows,
  loading,
  emptyLabel,
  loadingLabel,
  loadingHint,
  colSpan,
  scrollerRef,
  rowHeight,
  renderRow,
}: {
  rows: readonly TransitSearchRow[];
  loading: boolean;
  emptyLabel: string;
  loadingLabel: string;
  loadingHint: string;
  colSpan: number;
  scrollerRef: React.RefObject<HTMLDivElement | null>;
  rowHeight: number;
  renderRow: (row: TransitSearchRow, index: number) => React.ReactNode;
}) {
  const virtual = useSearchVirtualRows(scrollerRef, rows.length, rowHeight);
  const visibleRows = rows.slice(virtual.startIndex, virtual.endIndex);

  if (rows.length === 0) {
    return (
      <tbody data-rendered-row-count={0} data-total-row-count={0}>
        <tr>
          <td
            className="px-[var(--aries-control-padding-x-compact)] py-[var(--aries-pane-title-gap)] text-center text-muted-foreground"
            colSpan={colSpan}
            style={{ height: Math.max(rowHeight * 6, virtual.viewportHeight) }}
          >
            <div className="flex h-full flex-col items-center justify-center gap-[var(--aries-control-gap)]">
              <span>{loading ? <LoadingLabel label={loadingLabel} /> : emptyLabel}</span>
              {loading ? <span className="aries-list-secondary-text">{loadingHint}</span> : null}
            </div>
          </td>
        </tr>
      </tbody>
    );
  }

  return (
    <tbody
      data-rendered-row-count={visibleRows.length}
      data-total-row-count={rows.length}
    >
      {virtual.paddingTop > 0 ? (
        <SearchVirtualSpacerRow colSpan={colSpan} height={virtual.paddingTop} />
      ) : null}
      {visibleRows.map((row, offset) => renderRow(row, virtual.startIndex + offset))}
      {virtual.paddingBottom > 0 ? (
        <SearchVirtualSpacerRow colSpan={colSpan} height={virtual.paddingBottom} />
      ) : null}
    </tbody>
  );
}

function SearchVirtualSpacerRow({ colSpan, height }: { colSpan: number; height: number }) {
  return (
    <tr
      aria-hidden="true"
      data-virtual-spacer
      className="border-0 hover:bg-transparent"
      style={{ height }}
    >
      <td colSpan={colSpan} className="border-0 p-0" style={{ height }} />
    </tr>
  );
}

function useSearchVirtualRows(
  scrollerRef: React.RefObject<HTMLDivElement | null>,
  rowCount: number,
  rowHeight: number,
) {
  const [viewport, setViewport] = React.useState({ scrollTop: 0, height: 0 });

  const measureNow = React.useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const next = {
      scrollTop: scroller.scrollTop,
      height: eventListBodyViewportHeight(scroller),
    };
    setViewport((previous) =>
      previous.scrollTop === next.scrollTop && previous.height === next.height
        ? previous
        : next,
    );
  }, [scrollerRef]);

  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return undefined;

    let frame = 0;
    const measure = () => {
      frame = 0;
      measureNow();
    };
    const measureSync = () => {
      if (frame) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
      measureNow();
    };
    const scheduleMeasure = () => {
      if (frame) return;
      frame = requestAnimationFrame(measure);
    };

    scheduleMeasure();
    scroller.addEventListener("scroll", scheduleMeasure, { passive: true });
    scroller.addEventListener(SEARCH_VIRTUAL_SCROLL_SYNC_EVENT, measureSync);
    const resizeObserver =
      typeof ResizeObserver !== "undefined" ? new ResizeObserver(scheduleMeasure) : null;
    resizeObserver?.observe(scroller);

    return () => {
      scroller.removeEventListener("scroll", scheduleMeasure);
      scroller.removeEventListener(SEARCH_VIRTUAL_SCROLL_SYNC_EVENT, measureSync);
      resizeObserver?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, [measureNow, rowCount, scrollerRef]);

  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const maxTop = Math.max(
      0,
      rowCount * rowHeight - eventListBodyViewportHeight(scroller),
    );
    if (scroller.scrollTop <= maxTop) return;
    scroller.scrollTop = maxTop;
    scroller.dispatchEvent(new Event(SEARCH_VIRTUAL_SCROLL_SYNC_EVENT));
    measureNow();
  }, [measureNow, rowCount, rowHeight, scrollerRef]);

  return React.useMemo(() => {
    if (rowCount <= 0) {
      return {
        startIndex: 0,
        endIndex: 0,
        paddingTop: 0,
        paddingBottom: 0,
        viewportHeight: viewport.height,
      };
    }
    const visibleCount = Math.max(1, Math.ceil(viewport.height / rowHeight));
    const rawVisibleStart =
      viewport.height > 0 ? Math.floor(viewport.scrollTop / rowHeight) : 0;
    const maxVisibleStart = Math.max(0, rowCount - visibleCount);
    const visibleStart = Math.max(0, Math.min(rawVisibleStart, maxVisibleStart));
    const startIndex = Math.min(
      rowCount,
      Math.max(0, visibleStart - SEARCH_VIRTUAL_OVERSCAN_ROWS),
    );
    const endIndex = Math.max(
      startIndex,
      Math.min(
        rowCount,
        visibleStart + visibleCount + SEARCH_VIRTUAL_OVERSCAN_ROWS,
      ),
    );
    return {
      startIndex,
      endIndex,
      paddingTop: startIndex * rowHeight,
      paddingBottom: (rowCount - endIndex) * rowHeight,
      viewportHeight: viewport.height,
    };
  }, [rowCount, rowHeight, viewport.height, viewport.scrollTop]);
}

function LoadingLabel({ label }: { label: string }) {
  return (
    <span className="inline-flex items-baseline gap-0.5">
      <span>{label}</span>
      <LoadingDots />
    </span>
  );
}

function LoadingDots() {
  return (
    <span className="inline-flex w-4 justify-start" aria-hidden="true">
      {[0, 1, 2].map((index) => (
        <span
          key={index}
          className="inline-block animate-bounce"
          style={{ animationDelay: `${index * 120}ms` }}
        >
          .
        </span>
      ))}
    </span>
  );
}

function transitSearchSortValue(row: TransitSearchRow, column: SearchColumnKey): string | number {
  switch (column) {
    case "date":
      return typeof row.eventJd === "number" ? row.eventJd : sortableDateTime(row.eventDate, row.eventTime);
    case "time":
      return sortableTime(row.displayTime);
    case "aspect":
      return `${row.promittorLabel} ${row.aspectLabel} ${row.significatorLabel}`;
    case "from":
      return displayLongitudeSortValue(row.promDisplay);
    case "to":
      return displayLongitudeSortValue(row.sigDisplay);
    case "technique":
      return row.techniqueLabel;
    case "mz":
      return row.primaryMode;
    case "dc":
      return row.primaryDirection;
  }
}

function displayLongitudeSortValue(display: SearchDisplay): string | number {
  const raw = display.display_longitude;
  if (typeof raw === "number" && Number.isFinite(raw)) return raw;
  if (typeof raw === "string") {
    const value = Number(raw);
    if (Number.isFinite(value)) return value;
  }
  return String(display.lon_text ?? "");
}

function compareSearchValues(a: string | number, b: string | number): number {
  if (typeof a === "number" && typeof b === "number") return a - b;
  return String(a ?? "").localeCompare(String(b ?? ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

function sortableDateTime(date: string, time = ""): number | string {
  const dateParts = String(date).match(/-?\d+/g)?.map(Number) ?? [];
  if (dateParts.length < 3) return `${date} ${time}`;
  const timeParts = String(time).match(/\d+/g)?.map(Number) ?? [];
  const [year, month, day] = dateParts;
  const [hour = 0, minute = 0, second = 0] = timeParts;
  return (((year * 13 + month) * 32 + day) * 24 + hour) * 3600 + minute * 60 + second;
}

function sortableTime(time: string): number | string {
  const parts = String(time).match(/\d+/g)?.map(Number) ?? [];
  if (!parts.length) return time;
  const [hour = 0, minute = 0, second = 0] = parts;
  return hour * 3600 + minute * 60 + second;
}

/** A From or To date: the shared segmented field (click a part, ↑/↓ to
 * step it). Enter searches with the date the field holds. */
function DateField({
  label,
  value,
  convention,
  onChange,
  onSubmit,
  onValidityChange,
}: {
  label: string;
  value: string;
  convention: DateConvention;
  onChange: (value: string) => void;
  onSubmit: (value: string) => void;
  onValidityChange: (valid: boolean) => void;
}) {
  return (
    <label className="grid min-w-0 gap-[calc(var(--aries-control-gap-compact)/2)]">
      <span className="truncate text-[length:var(--aries-font-size-small)] text-muted-foreground">
        {label}
      </span>
      <SegmentedDateInput
        value={value}
        convention={convention}
        onChange={onChange}
        onSubmit={onSubmit}
        onValidityChange={onValidityChange}
        className="h-[var(--aries-control-height-small)] min-w-0 px-[var(--aries-control-padding-x-compact)] text-xs"
      />
    </label>
  );
}

function SelectionGroup({
  title,
  selected,
  items,
  motionFilter,
  moonPhase,
  onMotionFilterChange,
  onMoonPhaseChange,
  filterValue,
  onFilterChange,
  onToggle,
  onReplaceFamily,
  actions,
  wideRows = false,
}: {
  title: string;
  selected: string[];
  items: TransitSearchObject[];
  motionFilter?: TransitSearchMotionFilter;
  moonPhase?: MoonPhaseFilter;
  onMotionFilterChange?: (value: TransitSearchMotionFilter) => void;
  onMoonPhaseChange?: (value: MoonPhaseFilter) => void;
  filterValue?: string;
  onFilterChange?: (value: string) => void;
  onToggle: (id: string, checked: boolean) => void;
  /** Replaces one family's picks (asteroids, fixed stars) and keeps the rest. */
  onReplaceFamily?: (familyIds: string[], nextIds: string[]) => void;
  actions: readonly SectionAction[];
  /** Long names (Arabic Parts) flow in wider columns. */
  wideRows?: boolean;
}) {
  const t = useT();
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);
  const { ordinary, cusps, families } = React.useMemo(() => {
    const ordinaryItems: TransitSearchObject[] = [];
    const cuspItems: TransitSearchObject[] = [];
    const familyItems = new Map<SearchFamilyId, TransitSearchObject[]>();
    for (const object of items) {
      const family = searchFamilyOf(object);
      if (family) familyItems.set(family, [...(familyItems.get(family) ?? []), object]);
      else if (object.family === "house_cusp" && onReplaceFamily) cuspItems.push(object);
      else ordinaryItems.push(object);
    }
    return {
      ordinary: ordinaryItems,
      cusps: cuspItems,
      families: SEARCH_FAMILIES.filter((family) => familyItems.has(family))
        .map((family) => [family, familyItems.get(family) ?? []] as const),
    };
  }, [items, onReplaceFamily]);
  const sectionCount = ordinary.length + cusps.length;
  const sectionPicked = ordinary.filter((obj) => selectedSet.has(obj.id)).length
    + cusps.filter((obj) => selectedSet.has(obj.id)).length;
  const renderRow = (obj: TransitSearchObject) => {
    const moonPhaseRow = obj.id === "planet:moon" && onMoonPhaseChange;
    return (
      <CheckRow
        key={obj.id}
        checked={selectedSet.has(obj.id)}
        label={obj.label}
        glyph={obj.glyph}
        glyphFont={obj.glyphFont}
        marker={obj.displayMarker}
        segments={obj.displaySegments}
        className={moonPhaseRow ? "@min-[18rem]:col-span-2" : undefined}
        inlineControl={moonPhaseRow ? (
          <MoonPhaseToggle value={moonPhase ?? ""} onChange={onMoonPhaseChange} />
        ) : null}
        onChange={(checked) => onToggle(obj.id, checked)}
      />
    );
  };
  const rowGrid = wideRows ? SEARCH_WIDE_POINT_GRID : SEARCH_POINT_GRID;
  return (
    <section className={SEARCH_FILTER_SECTION}>
      <GroupHeader
        title={title}
        selected={sectionPicked}
        total={sectionCount}
        actions={actions}
        headingControl={
          onMotionFilterChange ? (
            <MotionFilterToggle
              label={title}
              value={motionFilter ?? ""}
              onChange={onMotionFilterChange}
            />
          ) : null
        }
      >
        {onFilterChange ? (
          <Input
            value={filterValue ?? ""}
            onChange={(event) => onFilterChange(event.currentTarget.value)}
            placeholder={t("search.filter")}
            className="h-[var(--aries-control-height-small)] text-xs"
          />
        ) : null}
      </GroupHeader>
      {ordinary.length ? <div className={rowGrid}>{ordinary.map(renderRow)}</div> : null}
      {cusps.length && onReplaceFamily ? (
        <CuspChooser cusps={cusps} selectedSet={selectedSet} onToggle={onToggle} onReplace={onReplaceFamily} />
      ) : null}
      {families.map(([family, members]) => (
        <SearchFamilyGroup
          key={family}
          label={family === "asteroid" ? t("chartmenu.asteroids") : t("table.fixed_stars")}
          members={members}
          selectedSet={selectedSet}
          onReplace={onReplaceFamily}
          renderRow={renderRow}
        />
      ))}
    </section>
  );
}

/**
 * House cusps as one compact family, as in the Circumambulations chooser: a
 * quiet caption that toggles every cusp, then one small button per cusp.
 */
function CuspChooser({ cusps, selectedSet, onToggle, onReplace }: {
  cusps: readonly TransitSearchObject[];
  selectedSet: ReadonlySet<string>;
  onToggle: (id: string, checked: boolean) => void;
  onReplace: (familyIds: string[], nextIds: string[]) => void;
}) {
  const t = useT();
  const caption = t("styleLab.variant.cusps");
  const ids = cusps.map((obj) => obj.id);
  const picked = ids.filter((id) => selectedSet.has(id)).length;
  return (
    <div role="group" aria-label={caption}
      className="flex min-w-0 flex-wrap items-center gap-[var(--aries-control-gap-compact)] px-[var(--aries-control-gap)]">
      <button type="button"
        aria-pressed={picked === 0 ? false : picked === ids.length ? true : "mixed"}
        onClick={() => onReplace(ids, picked === ids.length ? [] : ids)}
        className="mr-[var(--aries-control-gap)] text-left text-[length:var(--aries-font-size-section)] text-muted-foreground hover:text-foreground">
        {caption}
      </button>
      {cusps.map((obj) => {
        const checked = selectedSet.has(obj.id);
        return (
          <Button key={obj.id} type="button" size="xs" variant={checked ? "default" : "outline"}
            aria-pressed={checked} onClick={() => onToggle(obj.id, !checked)}
            className="h-6 px-2 text-[length:var(--aries-font-size-small)] tabular-nums">
            {obj.label}
          </Button>
        );
      })}
    </div>
  );
}

/**
 * Asteroids or fixed stars within a From/To section: a collapsed group with its
 * own count and Deselect all / Select all (its default is empty), so a long
 * family never crowds the ordinary points. Opens by itself while it has picks;
 * its bulk actions show only while it is open, so closed groups stay one quiet line.
 */
function SearchFamilyGroup({ label, members, selectedSet, onReplace, renderRow }: {
  label: string;
  members: readonly TransitSearchObject[];
  selectedSet: ReadonlySet<string>;
  onReplace?: (familyIds: string[], nextIds: string[]) => void;
  renderRow: (obj: TransitSearchObject) => React.ReactNode;
}) {
  const t = useT();
  const picked = members.filter((obj) => selectedSet.has(obj.id)).length;
  const [openChoice, setOpenChoice] = React.useState<boolean | null>(null);
  const open = openChoice ?? picked > 0;
  const ids = members.map((obj) => obj.id);
  const Chevron = open ? ChevronDown : ChevronRight;
  return (
    <div className="flex flex-col gap-[var(--aries-control-gap-compact)]">
      <div className="flex min-h-[var(--aries-control-height-compact)] min-w-0 items-center justify-between gap-[var(--aries-control-gap)] border-t border-border/40 pt-[var(--aries-control-gap-compact)]">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpenChoice(!open)}
          className="flex min-w-0 items-center gap-[var(--aries-control-gap-compact)] text-left text-[length:var(--aries-font-size-section)] text-muted-foreground hover:text-foreground"
        >
          <Chevron aria-hidden className="size-3 shrink-0" />
          <span className="truncate">{label}</span>
          <span className="shrink-0 tabular-nums">{picked}/{members.length}</span>
        </button>
        {open && onReplace ? (
          <div className="flex shrink-0 items-center gap-[var(--aries-control-gap-compact)]">
            <Button type="button" size="xs" variant="ghost" className="px-[var(--aries-control-gap)]"
              disabled={picked === 0} onClick={() => onReplace(ids, [])}>
              {t("listFilters.deselectAll")}
            </Button>
            <Button type="button" size="xs" variant="ghost" className="px-[var(--aries-control-gap)]"
              disabled={picked === members.length} onClick={() => onReplace(ids, ids)}>
              {t("listFilters.selectAll")}
            </Button>
          </div>
        ) : null}
      </div>
      {open ? <div className={SEARCH_POINT_GRID}>{members.map(renderRow)}</div> : null}
    </div>
  );
}

function TechniqueGroup({
  techniques,
  selected,
  includeSignChanges,
  onToggle,
  onIncludeSignChanges,
}: {
  techniques: TransitSearchTechnique[];
  selected: string[];
  includeSignChanges: boolean;
  onToggle: (id: string, checked: boolean) => void;
  onIncludeSignChanges: (checked: boolean) => void;
}) {
  const t = useT();
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);
  const byId = React.useMemo(() => {
    const map = new Map<string, TransitSearchTechnique>();
    for (const item of techniques) map.set(item.id, item);
    return map;
  }, [techniques]);
  const orderedRows: Array<SearchTechniqueChoice | { id: "sign_changes"; label: string }> = [
    byId.get("transits"),
    byId.get("converse_transits"),
    { id: "sign_changes", label: t("search.techIngressSynodic") },
    byId.get("profections"),
    byId.get("mundane_weather"),
    byId.get("heliacal_phases"),
    byId.get("lunations"),
    byId.get("eclipses"),
    byId.get("secondary_directions"),
    byId.get("primary_directions"),
  ].filter(Boolean) as Array<SearchTechniqueChoice | { id: "sign_changes"; label: string }>;
  return (
    <section className={SEARCH_FILTER_SECTION}>
      <h2 className={cn(SEARCH_FILTER_HEADING, "aries-search-panel-heading text-xs")}>{t("search.events")}</h2>
      <div className="grid grid-cols-2 gap-x-[var(--aries-pane-content-padding)] gap-y-[var(--aries-control-gap-compact)]">
        {orderedRows.map((item) => {
          // A technique the chart cannot run (birth time unknown) stays
          // visible and greyed with its reason; the daemon never runs it.
          const unavailable = "unavailable" in item && item.unavailable === true;
          return (
            <CheckRow
              key={item.id}
              checked={item.id === "sign_changes" ? includeSignChanges : selectedSet.has(item.id)}
              label={techniqueFilterLabel(item, t)}
              disabledReason={unavailable ? t("untimed.unavailable") : undefined}
              onChange={(checked) =>
                item.id === "sign_changes" ? onIncludeSignChanges(checked) : onToggle(item.id, checked)
              }
            />
          );
        })}
      </div>
    </section>
  );
}

function AspectGroup({
  selected,
  catalog,
  lunationOrb,
  lunarEventsEnabled,
  onToggle,
  onSetAll,
  onSetMajor,
  onClear,
  onLunationOrbChange,
}: {
  selected: string[];
  catalog: TransitSearchCatalog;
  lunationOrb: number;
  lunarEventsEnabled: boolean;
  onToggle: (id: string, checked: boolean) => void;
  onSetAll: () => void;
  onSetMajor: () => void;
  onClear: () => void;
  onLunationOrbChange: (orb: number) => void;
}) {
  const t = useT();
  const selectedSet = React.useMemo(() => new Set(selected), [selected]);
  return (
    <section className={SEARCH_FILTER_SECTION}>
      <GroupHeader
        title={t("search.aspects")}
        selected={selected.length}
        total={catalog.aspects.length}
        actions={[
          { label: t("search.all"), onClick: onSetAll },
          { label: t("search.major"), onClick: onSetMajor },
          { label: t("search.clear"), onClick: onClear },
        ]}
      />
      <div className="grid grid-cols-6 overflow-hidden rounded-md border border-border">
        {catalog.aspects.map((aspect, index) => (
          <Tooltip key={aspect.id}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  aria-label={aspect.label}
                  aria-pressed={selectedSet.has(aspect.id)}
                  onClick={() => onToggle(aspect.id, !selectedSet.has(aspect.id))}
                  className={cn(
                    "flex h-[var(--aries-control-height)] items-center justify-center text-[16px] hover:bg-muted/70",
                    index % 6 !== 5 && "border-r border-border",
                    index >= 6 && "border-t border-border",
                    selectedSet.has(aspect.id) && "bg-primary/20 text-primary",
                  )}
                />
              }
            >
              <Glyph ch={aspect.glyph} />
            </TooltipTrigger>
            <TooltipContent side="bottom">{aspect.label}</TooltipContent>
          </Tooltip>
        ))}
      </div>
      <label className="mt-[var(--aries-control-gap)] flex items-center gap-[var(--aries-form-field-gap)] text-xs text-muted-foreground">
        <span className="min-w-0">{t("search.lunationOrb")}</span>
        <span className="inline-flex shrink-0 items-center gap-0.5">
          <input
            data-aries-control-appearance="local"
            type="number"
            min={0}
            max={15}
            step={0.5}
            value={lunationOrb}
            disabled={!lunarEventsEnabled}
            aria-label={t("search.lunationOrb")}
            className="h-[var(--aries-control-height-micro)] w-14 rounded-[var(--aries-radius-xs)] border border-border/60 bg-transparent px-[var(--aries-control-gap-compact)] text-right text-xs tabular-nums text-foreground outline-none focus:border-border disabled:opacity-50"
            onChange={(event) => {
              const parsed = Number.parseFloat(event.currentTarget.value);
              if (Number.isFinite(parsed)) onLunationOrbChange(Math.min(15, Math.max(0, parsed)));
            }}
          />
          <span aria-hidden="true">°</span>
        </span>
      </label>
    </section>
  );
}

function GroupHeader({
  title,
  selected,
  total,
  actions,
  headingControl,
  children,
}: {
  title: string;
  selected: number;
  total: number;
  actions: readonly SectionAction[];
  headingControl?: React.ReactNode;
  /** Section controls that stay with the sticky heading (the Arabic Parts filter). */
  children?: React.ReactNode;
}) {
  return (
    <div className={cn(SEARCH_FILTER_HEADING, "flex flex-col gap-[var(--aries-control-gap-compact)]")}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-[var(--aries-control-gap)] gap-y-[var(--aries-control-gap-compact)]">
        <h2 className="aries-search-panel-heading min-w-0 truncate text-xs">{title}</h2>
        {headingControl}
        <span className="text-[length:var(--aries-font-size-small)] tabular-nums text-muted-foreground">
          {selected}/{total}
        </span>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-[var(--aries-control-gap-compact)]">
          {actions.map(({ label, onClick, disabled }) => (
            <Button key={label} type="button" size="xs" variant="ghost" className="px-[var(--aries-control-gap)]" disabled={disabled} onClick={onClick}>
              {label}
            </Button>
          ))}
        </div>
      </div>
      {children}
    </div>
  );
}

function MotionFilterToggle({
  label,
  value,
  onChange,
}: {
  label: string;
  value: TransitSearchMotionFilter;
  onChange: (value: TransitSearchMotionFilter) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="inline-flex shrink-0 overflow-hidden rounded-md border border-border"
    >
      {(["rx", "d"] as const).map((motion) => {
        const active = value === motion;
        return (
          <button
            key={motion}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? "" : motion)}
            className={cn(
              "h-[var(--aries-control-height-small)] border-r border-border px-[var(--aries-control-gap)] text-[length:var(--aries-font-size-small)] last:border-r-0 hover:bg-muted/70",
              active && "bg-primary/20 text-primary",
            )}
          >
            {motion === "rx" ? "Rx" : "D"}
          </button>
        );
      })}
    </div>
  );
}

function MoonPhaseToggle({
  value,
  onChange,
}: {
  value: MoonPhaseFilter;
  onChange: (value: MoonPhaseFilter) => void;
}) {
  const t = useT();
  return (
    <div
      role="group"
      aria-label={t("search.moonPhase")}
      className="inline-flex shrink-0 overflow-hidden rounded-md border border-border"
    >
      {(["waxing", "waning"] as const).map((phase) => {
        const active = value === phase;
        return (
          <button
            key={phase}
            type="button"
            aria-pressed={active}
            title={phase === "waxing" ? t("search.moonWaxing") : t("search.moonWaning")}
            onClick={() => onChange(active ? "" : phase)}
            className={cn(
              "h-[var(--aries-control-height-small)] border-r border-border px-[var(--aries-control-gap)] text-[length:var(--aries-font-size-small)] last:border-r-0 hover:bg-muted/70",
              active && "bg-primary/20 text-primary",
            )}
          >
            {phase === "waxing" ? t("search.moonWaxingShort") : t("search.moonWaningShort")}
          </button>
        );
      })}
    </div>
  );
}

function CheckRow({
  checked,
  label,
  glyph,
  glyphFont,
  marker,
  segments,
  meta,
  inlineControl,
  className,
  disabledReason,
  onChange,
}: {
  checked: boolean;
  label: string;
  /** Greys the row (disabled, still visible) with this reason as its tooltip. */
  disabledReason?: string;
  glyph?: string;
  glyphFont?: "morinus" | "text";
  marker?: string;
  segments?: TransitSearchObjectSegment[];
  meta?: string;
  inlineControl?: React.ReactNode;
  className?: string;
  onChange: (checked: boolean) => void;
}) {
  const hasSegments = Boolean(segments?.length);
  if (inlineControl) {
    return (
      <div className={cn("flex min-w-0 flex-wrap items-center gap-x-[var(--aries-form-field-gap)] gap-y-[var(--aries-control-gap-compact)] rounded-md px-[var(--aries-control-gap)] py-[var(--aries-control-gap-compact)] text-xs hover:bg-muted/60", className)}>
        <label className="flex shrink-0 cursor-pointer items-center gap-[var(--aries-form-field-gap)]">
          <input
            type="checkbox"
            checked={checked}
            onChange={(event) => onChange(event.currentTarget.checked)}
            className="size-[var(--aries-control-icon-size)] shrink-0 accent-primary"
          />
          {glyph ? <Glyph ch={glyph} font={glyphFont} className="aries-search-glyph w-4 text-center" /> : null}
          <span className="shrink-0">{label}</span>
        </label>
        {inlineControl}
        {marker ? <span className="aries-search-marker shrink-0 text-muted-foreground">{marker}</span> : null}
        {meta ? <span className="ml-auto shrink-0 tabular-nums text-muted-foreground">{meta}</span> : null}
      </div>
    );
  }
  const disabled = disabledReason != null;
  return (
    <label
      title={disabledReason}
      aria-disabled={disabled || undefined}
      className={cn(
        "flex min-w-0 cursor-pointer items-center gap-[var(--aries-form-field-gap)] rounded-md px-[var(--aries-control-gap)] py-[var(--aries-control-gap-compact)] text-xs hover:bg-muted/60",
        disabled && "cursor-default opacity-50 hover:bg-transparent",
        className,
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.currentTarget.checked)}
        className="size-[var(--aries-control-icon-size)] shrink-0 accent-primary"
      />
      {hasSegments ? (
        <SegmentToken segments={segments ?? []} className="min-w-0 flex-1" />
      ) : (
        <>
          {glyph ? <Glyph ch={glyph} font={glyphFont} className="aries-search-glyph w-4 text-center" /> : null}
          <span className="min-w-0 flex-1 truncate" title={disabledReason ?? label}>{label}</span>
        </>
      )}
      {marker ? <span className="aries-search-marker shrink-0 text-muted-foreground">{marker}</span> : null}
      {meta ? <span className="shrink-0 tabular-nums text-muted-foreground">{meta}</span> : null}
    </label>
  );
}

const SearchRow = React.memo(function SearchRow({
  row,
  rowHeight,
  selected,
  contextMenuActive,
  contextMenuRows,
  visibleColumns,
  onSelect,
  onContextSelect,
  onSelectAll,
  onOpenTimedChart,
  onActionError,
}: {
  row: TransitSearchRow;
  rowHeight: number;
  selected: boolean;
  contextMenuActive: boolean;
  contextMenuRows: TransitSearchRow[];
  visibleColumns: SearchColumnKey[];
  onSelect: (row: TransitSearchRow, event?: React.MouseEvent) => void;
  onContextSelect: (row: TransitSearchRow) => void;
  onSelectAll: () => void;
  onOpenTimedChart: SearchOpenTimedChart;
  onActionError: (message: string | null) => void;
}) {
  return (
    <SearchRowContextMenu
      row={row}
      active={contextMenuActive}
      selectedRows={contextMenuRows}
      onSelectAll={onSelectAll}
      onOpenTimedChart={onOpenTimedChart}
      onActionError={onActionError}
    >
      <tr
        data-state={selected ? "selected" : undefined}
        className="aries-list-row aries-list-row--hover aries-list-row--selected cursor-context-menu border-b"
        style={{ height: rowHeight }}
        onClick={(event) => onSelect(row, event)}
        onContextMenu={() => onContextSelect(row)}
      >
        {renderSearchCells(row, visibleColumns, onOpenTimedChart)}
      </tr>
    </SearchRowContextMenu>
  );
});

function SearchCell({
  column,
  row,
  colSpan,
  onOpenTimedChart,
}: {
  column: SearchColumnKey;
  row: TransitSearchRow;
  colSpan?: number;
  onOpenTimedChart: SearchOpenTimedChart;
}) {
  const t = useT();
  switch (column) {
    case "date":
      return (
        <td className="aries-list-cell aries-search-date-text border-0 text-center tabular-nums" colSpan={colSpan}>
          <SearchDateTransitLink row={row} onOpenTimedChart={onOpenTimedChart} />
        </td>
      );
    case "time":
      return (
        <td className="aries-list-cell aries-search-time-text border-0 text-left tabular-nums" title={row.displayTime} colSpan={colSpan}>
          {shortDisplayTime(row)}
        </td>
      );
    case "aspect":
      return (
        <td className="aries-list-cell border-0 text-center" colSpan={colSpan}>
          <AspectCell row={row} />
        </td>
      );
    case "mz":
      return <td className="aries-list-cell border-0 text-center text-muted-foreground" colSpan={colSpan}>{row.primaryMode}</td>;
    case "dc":
      return <td className="aries-list-cell border-0 text-center text-muted-foreground" colSpan={colSpan}>{row.primaryDirection}</td>;
    case "from": {
      const fromDisplay = signChangeDisplay(row, "from");
      return (
        <td className="aries-list-cell border-0 text-center tabular-nums" title={fromDisplay.lon_text ?? ""} colSpan={colSpan}>
          <LongitudeValue display={fromDisplay} />
        </td>
      );
    }
    case "to": {
      const toDisplay = signChangeDisplay(row, "to");
      return (
        <td className="aries-list-cell border-0 text-center tabular-nums" title={toDisplay.lon_text ?? ""} colSpan={colSpan}>
          <LongitudeValue display={toDisplay} />
        </td>
      );
    }
    case "technique": {
      const displayLabel = techniqueDisplayLabel(row, t);
      return (
        <td className="aries-list-cell border-0 text-left text-muted-foreground" title={row.techniqueLabel} colSpan={colSpan}>
          {displayLabel}
        </td>
      );
    }
  }
}

function renderSearchCells(
  row: TransitSearchRow,
  visibleColumns: SearchColumnKey[],
  onOpenTimedChart: SearchOpenTimedChart,
) {
  const singleObject = isSingleObjectSearchRow(row);
  const spansTargetTrack = singleObject && visibleColumns.includes("from") && visibleColumns.includes("to");
  return visibleColumns.flatMap((column) => {
    if (singleObject && column === "to") return [];
    const colSpan = spansTargetTrack && column === "from" ? 2 : undefined;
    return (
      <SearchCell
        key={column}
        column={column}
        row={row}
        colSpan={colSpan}
        onOpenTimedChart={onOpenTimedChart}
      />
    );
  });
}

function SearchDateTransitLink({
  row,
  onOpenTimedChart,
}: {
  row: TransitSearchRow;
  onOpenTimedChart: SearchOpenTimedChart;
}) {
  const disabled = !row.canOpenChart || !row.openDatetime;
  const openTransit = React.useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      event.preventDefault();
      event.stopPropagation();
      if (disabled || !row.openDatetime) return;
      onOpenTimedChart(row, "transits");
    },
    [disabled, onOpenTimedChart, row],
  );
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={openTransit}
      className="aries-search-date-text inline-flex justify-end tabular-nums underline-offset-2 hover:text-primary hover:underline disabled:pointer-events-none"
    >
      {row.displayDate}
    </button>
  );
}

/** Every From / To cell shares three slots: the moving body right-aligned,
 * a glyph-wide middle slot, the target left-aligned. Glyphs line up down the
 * column whatever the row kind; event names live in the Tech column. Each side
 * slot reserves a glyph and a marker, so a marker never runs into the date. */
const SEARCH_SLOT_GRID =
  "grid w-full grid-cols-[minmax(var(--aries-search-side-slot-min),1fr)_var(--aries-search-glyph-size)_minmax(var(--aries-search-side-slot-min),1fr)] items-center gap-[var(--aries-control-gap-compact)] whitespace-nowrap";

function AspectCell({ row }: { row: TransitSearchRow }) {
  const t = useT();
  const aspectColor = semanticChartColor(
    stringValue(row.metadata.aspect_color_role),
    stringValue(row.metadata.aspect_color),
  );
  const isStation = Boolean(row.metadata.station);
  const code = stringValue(row.metadata.station_code);
  const stationMarker = code === "SR" || code === "SD" ? code : "";
  const lunationEvent = row.metadata.lunation_event === true;
  const singleObject = isSingleObjectSearchRow(row);
  const eventGlyphLabel = row.eventGlyph ? techniqueDisplayLabel(row, t) : row.promittorLabel;
  if (row.isSignChange) {
    const toDisplay = signChangeDisplay(row, "to");
    const targetGlyph = stringValue(toDisplay.sign_glyph);
    const targetColor = semanticChartColor(
      stringValue(toDisplay.sign_color_role),
      stringValue(toDisplay.sign_color),
    );
    return (
      <span className={SEARCH_SLOT_GRID}>
        <ObjectToken
          glyph={row.promittorGlyph}
          glyphFont={row.promittorGlyphFont}
          label={row.promittorLabel}
          marker={row.promittorMarker}
          segments={row.promittorSegments}
          display={row.promDisplay}
          className="justify-self-end"
        />
        <span className="aries-search-ingress-arrow justify-self-center" aria-hidden="true">→</span>
        {targetGlyph ? (
          <Glyph ch={targetGlyph} className="aries-search-glyph justify-self-start" color={targetColor} title={row.significatorLabel.replace(/\|/g, " / ")} />
        ) : (
          <span className="justify-self-start">{row.significatorLabel.replace(/\|/g, "/")}</span>
        )}
      </span>
    );
  }
  if (lunationEvent) {
    // A lunation or eclipse on its own sits in the aspect slot, centred.
    return (
      <span className={SEARCH_SLOT_GRID}>
        <ObjectToken
          glyph={row.eventGlyph || row.promittorGlyph}
          glyphFont={row.eventGlyph ? row.eventGlyphFont : row.promittorGlyphFont}
          label={eventGlyphLabel}
          marker={row.promittorMarker}
          segments={row.promittorSegments}
          display={row.promDisplay}
          className="col-start-2 justify-self-center"
        />
      </span>
    );
  }
  return (
    <span className={SEARCH_SLOT_GRID}>
      <ObjectToken
        glyph={row.eventGlyph || row.promittorGlyph}
        glyphFont={row.eventGlyph ? row.eventGlyphFont : row.promittorGlyphFont}
        label={eventGlyphLabel}
        marker={row.promittorMarker}
        segments={row.promittorSegments}
        display={row.promDisplay}
        suppressStateMarker={isStation}
        className="justify-self-end"
      />
      {singleObject ? (
        <span className="col-span-2 justify-self-start text-muted-foreground" title={heliacalRowTitle(row, t)}>
          {row.aspectLabel}
        </span>
      ) : isStation ? (
        stationMarker ? (
          <span className="aries-search-marker justify-self-center text-muted-foreground" title={techniqueDisplayLabel(row, t)}>
            {stationMarker}
          </span>
        ) : null
      ) : lunationEvent ? null : row.aspectGlyph ? (
        <Glyph ch={row.aspectGlyph} title={row.aspectLabel} className="aries-search-glyph justify-self-center" color={aspectColor} />
      ) : (
        <span className="justify-self-center text-muted-foreground">{row.aspectLabel}</span>
      )}
      {singleObject || isStation || lunationEvent ? null : (
        <ObjectToken
          glyph={row.significatorGlyph}
          glyphFont={row.significatorGlyphFont}
          label={row.significatorLabel}
          marker={row.significatorMarker}
          segments={row.significatorSegments}
          display={row.sigDisplay}
          className="col-start-3 justify-self-start"
        />
      )}
    </span>
  );
}

function ObjectToken({
  glyph,
  glyphFont,
  label,
  marker,
  segments,
  display,
  suppressStateMarker,
  className,
}: {
  glyph: string;
  glyphFont?: "morinus" | "text";
  label: string;
  marker?: string;
  segments?: TransitSearchObjectSegment[];
  display: SearchDisplay;
  suppressStateMarker?: boolean;
  className?: string;
}) {
  const suffix = label.match(/\s\(([^)]+)\)$/)?.[1] ?? "";
  const hasSegments = Boolean(segments?.length);
  const objectGlyph = glyph;
  const color = semanticChartColor(
    stringValue(display.glyph_color_role),
    stringValue(display.glyph_color_css),
  );
  const motionMarker = stringValue(display.motion_marker);
  const stateMarker = suppressStateMarker ? "" : suffix || motionMarker;
  const baseLabel = suffix ? label.replace(/\s\([^)]+\)$/, "") : label;
  const labelText = hasSegments ? "" : !objectGlyph ? baseLabel : "";
  return (
    <span className={cn("inline-flex items-center gap-[var(--aries-control-gap-compact)]", className)} title={label}>
      {hasSegments ? (
        <SegmentToken segments={segments ?? []} color={color} normalizeGlyphs />
      ) : objectGlyph ? (
        <Glyph ch={objectGlyph} font={glyphFont} className="aries-search-glyph aries-search-object-glyph" color={color} />
      ) : null}
      {labelText ? <span>{labelText}</span> : null}
      {marker ? <span className="aries-search-marker shrink-0 text-muted-foreground">{marker}</span> : null}
      {stateMarker ? <span className="aries-search-marker shrink-0 text-muted-foreground">{stateMarker}</span> : null}
    </span>
  );
}

function SegmentToken({
  segments,
  color,
  className,
  normalizeGlyphs = false,
}: {
  segments: TransitSearchObjectSegment[];
  color?: string;
  className?: string;
  normalizeGlyphs?: boolean;
}) {
  return (
    <span className={cn("inline-flex items-center gap-[calc(var(--aries-control-gap-compact)/2)]", className)}>
      {segments.map((segment, index) =>
        segment.kind === "planet" || segment.kind === "glyph" ? (
          <Glyph
            key={`${index}:${segment.text}`}
            ch={segment.text}
            className={cn("aries-search-glyph", normalizeGlyphs && "aries-search-object-glyph")}
            color={color}
          />
        ) : (
          <span key={`${index}:${segment.text}`} className="shrink-0">
            {segment.text}
          </span>
        ),
      )}
    </span>
  );
}

function LongitudeValue({ display }: { display: SearchDisplay }) {
  const precision = useTablePrecision();
  const longitude = typeof display.display_longitude === "number" && Number.isFinite(display.display_longitude)
    ? Math.min(display.display_longitude % 30, 30 - 1 / 3600)
    : null;
  const degreeText = longitude === null ? stringValue(display.degree_text) : formatTableDegrees(longitude, precision);
  const signGlyph = stringValue(display.sign_glyph);
  const signColor = semanticChartColor(
    stringValue(display.sign_color_role),
    stringValue(display.sign_color),
  );
  if (degreeText && signGlyph) {
    return (
      <span className="inline-flex items-center gap-[var(--aries-control-gap-compact)]">
        <span title={longitude === null ? undefined : formatTableDegrees(longitude, "seconds")}>{degreeText}</span>
        <Glyph ch={signGlyph} className="aries-search-sign-glyph shrink-0" color={signColor} />
      </span>
    );
  }
  return <>{display.lon_text ?? ""}</>;
}

function SearchRowContextMenu({
  row,
  active,
  selectedRows,
  onSelectAll,
  onOpenTimedChart,
  onActionError,
  children,
}: {
  row: TransitSearchRow;
  active: boolean;
  selectedRows: TransitSearchRow[];
  onSelectAll: () => void;
  onOpenTimedChart: SearchOpenTimedChart;
  onActionError: (message: string | null) => void;
  children: React.ReactElement;
}) {
  const t = useT();
  const tf = useTFallback();
  const menuRows = React.useMemo(
    () => (active && selectedRows.some((selected) => selected.key === row.key) ? selectedRows : [row]),
    [active, row, selectedRows],
  );
  const singleTimedRow = React.useMemo(
    () => (menuRows.length === 1 ? menuRows[0] : null),
    [menuRows],
  );
  const openChart = React.useCallback(
    (action: TimedChartAction) => {
      if (!singleTimedRow?.canOpenChart || !singleTimedRow.openDatetime) return;
      onActionError(null);
      onOpenTimedChart(singleTimedRow, action);
    },
    [onActionError, onOpenTimedChart, singleTimedRow],
  );
  // Clipboard/ICS strings come from the Python brains via /api/search/export
  // (searchbackend.build_clipboard_text / build_ics) — never assembled here.
  const copyTime = React.useCallback(() => {
    onActionError(null);
    void exportSearchRows(menuRows, "clipboard")
      .then((result) => copyText(result.text))
      .catch((err) => {
        const message = (err as Error).message || tf("search.copyFailed", "Copy failed");
        onActionError(message);
      });
  }, [menuRows, onActionError, tf]);
  const exportIcs = React.useCallback(() => {
    onActionError(null);
    void exportSearchRows(menuRows, "ics")
      .then((result) =>
        downloadTextFile(result.filename ?? "search.ics", "text/calendar;charset=utf-8", result.text),
      )
      .catch((err) => {
        const message = (err as Error).message || tf("search.icsExportFailed", "ICS export failed");
        onActionError(message);
      });
  }, [menuRows, onActionError, tf]);
  const timedDisabled = !singleTimedRow?.canOpenChart || !singleTimedRow.openDatetime;
  // wx gates: enabled only when EVERY selected row supports the action
  // (searchwnd._can_copy_selected_time:3248 / _can_export_selected_ics:3238).
  const copyDisabled = menuRows.length === 0 || !menuRows.every((selected) => selected.canExportTime);
  const icsDisabled = menuRows.length === 0 || !menuRows.every((selected) => selected.canExportIcs);
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      {active ? (
        <ContextMenuContent className="w-64">
          <ContextMenuItem onClick={onSelectAll}>{t("search.selectAll")}</ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={timedDisabled} onClick={() => openChart("solar")}>
            {t("search.openContainingSolarRevolution")}
          </ContextMenuItem>
          <ContextMenuItem disabled={timedDisabled} onClick={() => openChart("transits")}>
            {t("search.openAsTransit")}
          </ContextMenuItem>
          <ContextMenuItem disabled={timedDisabled} onClick={() => openChart("chart")}>
            {t("search.openAsChart")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem disabled={copyDisabled} onClick={copyTime}>
            <Clipboard className="size-[var(--aries-control-icon-size)]" />
            {t("search.copyTimeDate")}
          </ContextMenuItem>
          <ContextMenuItem disabled={icsDisabled} onClick={exportIcs}>
            {t("search.exportSelectedToIcs")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <TablePrecisionChoices />
        </ContextMenuContent>
      ) : null}
    </ContextMenu>
  );
}

async function copyText(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    // Fall through to the textarea path; Chromium can reject clipboard writes
    // in localhost/Tauri focus edge cases even when the menu action is valid.
  }
  const textarea = document.createElement("textarea");
  textarea.value = text;
  textarea.setAttribute("readonly", "true");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  document.body.appendChild(textarea);
  textarea.select();
  const ok = document.execCommand("copy");
  textarea.remove();
  if (!ok) {
    throw new Error("Clipboard write was blocked");
  }
}

function downloadTextFile(filename: string, type: string, content: string) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

function useTransitSearchOptionsSeq(cachedSeq: number): number {
  const lastOptionsChange = useDaemonWorkspaceStore(
    (state) => state.lastRetainedDataOptionsChange,
  );
  const [seq, setSeq] = React.useState(() =>
    lastOptionsChange &&
    lastOptionsChange.styleOnly !== true &&
    lastOptionsChange.listDataChanged !== false
      ? lastOptionsChange.seq
      : cachedSeq,
  );

  React.useEffect(() => {
    if (
      !lastOptionsChange ||
      lastOptionsChange.styleOnly === true ||
      lastOptionsChange.listDataChanged === false
    ) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) setSeq(lastOptionsChange.seq);
    });
    return () => {
      cancelled = true;
    };
  }, [lastOptionsChange]);

  return seq;
}

function Glyph({
  ch,
  className,
  title,
  color,
  font = "morinus",
}: {
  ch: string;
  className?: string;
  title?: string;
  color?: string;
  font?: "morinus" | "text";
}) {
  return (
    <span
      style={{ fontFamily: font === "morinus" ? SYMBOL_FONT_CSS : undefined, color: color || undefined }}
      className={className}
      title={title}
      aria-hidden={!title}
    >
      {ch}
    </span>
  );
}

function getVisibleColumns(rows: TransitSearchRow[], form: SearchForm | null | undefined, t: TFunc): SearchColumnKey[] {
  // What happens, then when (the shared event-date order moves date and time
  // here), then the positions, then the technique.
  const columns: SearchColumnKey[] = ["aspect"];
  const hasPrimaryMode = rows.some((row) => row.primaryMode);
  const hasPrimaryDirection = rows.some((row) => row.primaryDirection);
  if (hasPrimaryMode) columns.push("mz");
  if (hasPrimaryDirection) columns.push("dc");
  columns.push("from");
  if (searchCanProduceTargetColumn(form) || rows.some(rowHasTargetBody)) {
    columns.push("to");
  }
  const techniqueLabels = new Set(rows.map((row) => techniqueDisplayLabel(row, t)).filter(Boolean));
  if (techniqueLabels.size > 1) columns.push("technique");
  columns.push("date", "time");
  return columns;
}

function searchColumnLabel(
  t: TFunc,
  column: SearchColumnKey,
  visibleColumns: SearchColumnKey[],
  timeColumnLabel?: string,
): string {
  const singleObjectLayout = !visibleColumns.includes("to");
  // The Event column names the event wherever it shows; two headers never share the word.
  if (singleObjectLayout && column === "aspect" && !visibleColumns.includes("technique")) return t("search.event");
  if (singleObjectLayout && column === "from") return t("search.position");
  if (column === "time" && timeColumnLabel) return timeColumnLabel;
  return t(SEARCH_COLUMNS[column].labelKey);
}

function searchCanProduceTargetColumn(form?: SearchForm | null): boolean {
  if (!form) return true;
  if (form.includeSignChanges) return true;
  const nonHeliacalTechniques = form.techniques.filter((technique) => technique !== "heliacal_phases");
  if (nonHeliacalTechniques.length === 0) return false;
  return form.aspects.length > 0 && form.significatorIds.length > 0;
}

function rowHasTargetBody(row: TransitSearchRow): boolean {
  if (isSingleObjectSearchRow(row)) return false;
  return Boolean(
    row.significatorId ||
      row.significatorLabel ||
      row.significatorGlyph ||
      row.significatorSegments.length ||
      row.sigDisplay.lon_text,
  );
}

function isSingleObjectSearchRow(row: TransitSearchRow): boolean {
  return Boolean(row.metadata.heliacal);
}

function heliacalRowTitle(row: TransitSearchRow, t: TFunc): string {
  const parts = [row.aspectLabel].filter(Boolean);
  const method = stringValue(row.metadata.heliacal_method_label);
  if (method) parts.push(method);
  const threshold = numberValue(row.metadata.heliacal_threshold_deg);
  if (threshold != null) parts.push(t("search.heliacalThreshold", { value: threshold.toFixed(1) }));
  const place = row.metadata.heliacal_calculation_place;
  if (isRecord(place)) {
    const name = stringValue(place.name);
    const lon = numberValue(place.longitude);
    const lat = numberValue(place.latitude);
    if (name) parts.push(t("search.heliacalChartPlace", { name }));
    else if (lon != null && lat != null) parts.push(t("search.heliacalChartPlaceCoords", { lon: lon.toFixed(2), lat: lat.toFixed(2) }));
  }
  return parts.join(" · ");
}

function stringValue(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function numberValue(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function shortDisplayTime(row: TransitSearchRow): string {
  const match = row.displayTime.match(/^(\d{1,2}:\d{2})/);
  return match?.[1] ?? row.displayTime;
}

function signChangeDisplay(row: TransitSearchRow, side: "from" | "to"): SearchDisplay {
  if (!row.isSignChange) return side === "from" ? row.promDisplay : row.sigDisplay;
  const key = side === "from" ? "sign_change_from_display" : "sign_change_to_display";
  const value = row.metadata[key];
  return isRecord(value) ? (value as SearchDisplay) : side === "from" ? row.promDisplay : row.sigDisplay;
}

function techniqueDisplayLabel(row: TransitSearchRow, t: TFunc): string {
  if (row.technique === "lunations" || row.technique === "eclipses") {
    if (row.metadata.eclipse_kind === "solar") return t("search.solarEclipse");
    if (row.metadata.eclipse_kind === "lunar") return t("search.lunarEclipse");
    if (row.metadata.lunation_kind === "new") return t("search.newMoon");
    if (row.metadata.lunation_kind === "full") return t("search.fullMoon");
  }
  if (row.metadata.station) {
    const code = stringValue(row.metadata.station_code);
    if (code === "SD") return t("search.stationDirect");
    if (code === "SR") return t("search.stationRetrograde");
  }
  if (row.metadata.cazimi) return t("search.cazimi");
  if (row.isSignChange) return t("search.ingress");
  const key = TECHNIQUE_DISPLAY_LABEL_KEYS[row.technique];
  const base = key ? t(key) : row.techniqueLabel;
  if (row.isSignChange || row.metadata.station || row.metadata.cazimi || row.metadata.heliacal || row.technique === "mundane_weather") {
    return base;
  }
  return row.techniqueLabel || base;
}

/** Every label the Tech column of this search can show. The header reserves
 * the widest one (table-fit-policy.md, rule 5.1). */
function techniqueColumnVocabulary(form: SearchForm | null | undefined, t: TFunc): string[] {
  if (!form) return [];
  const labels = new Set<string>();
  for (const technique of form.techniques) {
    const key = TECHNIQUE_DISPLAY_LABEL_KEYS[technique];
    if (key && !SEARCH_LUNAR_TECHNIQUES.has(technique)) labels.add(t(key));
  }
  if (form.techniques.includes("lunations")) {
    labels.add(t("search.newMoon"));
    labels.add(t("search.fullMoon"));
  }
  if (form.techniques.includes("eclipses")) {
    labels.add(t("search.solarEclipse"));
    labels.add(t("search.lunarEclipse"));
  }
  if (form.includeSignChanges) {
    labels.add(t("search.ingress"));
    labels.add(t("search.stationDirect"));
    labels.add(t("search.stationRetrograde"));
    labels.add(t("search.cazimi"));
  }
  return [...labels];
}

/** A Search technique as the daemon serves it: an untimed chart marks its
 * clock-bound techniques with the shared untimed unavailable shape. */
type SearchTechniqueChoice = TransitSearchTechnique;

function techniqueFilterLabel(item: TransitSearchTechnique | { id: "sign_changes"; label: string }, t: TFunc): string {
  const key = TECHNIQUE_DISPLAY_LABEL_KEYS[item.id];
  return key ? t(key) : item.label;
}

function isObject(value: TransitSearchObject | undefined): value is TransitSearchObject {
  return value != null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value);
}

type SectionAction = { label: string; onClick: () => void; disabled?: boolean };

/** One filter column; its sections stack inside the filter pane's one scroll surface. */
const SEARCH_FILTER_COLUMN = "flex min-w-0 flex-col gap-[var(--aries-pane-content-padding)]";
/** Bottom dock: From | To side by side under a shared setup row; three columns when wide. */
const SEARCH_FILTER_BOTTOM_GRID = "grid grid-cols-2 items-start gap-x-[var(--aries-pane-content-padding)] gap-y-[var(--aries-pane-content-padding)] @5xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)_minmax(0,5fr)]";
/** Right dock: one stacked column; From | To under a shared setup row once
 * the filters are wide (Search full screen); three columns wider still. */
const SEARCH_FILTER_RIGHT_GRID = "grid grid-cols-1 items-start gap-[var(--aries-pane-content-padding)] @3xl:grid-cols-2 @6xl:grid-cols-[minmax(0,4fr)_minmax(0,5fr)_minmax(0,5fr)]";
const SEARCH_FILTER_RIGHT_SETUP = "flex min-w-0 flex-col gap-[var(--aries-pane-content-padding)] @3xl:col-span-2 @3xl:grid @3xl:grid-cols-2 @3xl:items-start @3xl:gap-x-[var(--aries-pane-content-padding)] @6xl:col-span-1 @6xl:flex @6xl:flex-col";
/** Techniques and Aspects: a two-up top row when narrow, a stacked first column when wide. */
const SEARCH_FILTER_SETUP = "col-span-2 grid grid-cols-2 items-start gap-x-[var(--aries-pane-content-padding)] @5xl:col-span-1 @5xl:flex @5xl:flex-col @5xl:gap-[var(--aries-pane-content-padding)]";
/** A flex (not grid) section, so its sticky heading stays up while the section scrolls. */
const SEARCH_FILTER_SECTION = "flex min-w-0 flex-col gap-[var(--aries-control-gap-compact)]";
/** Section heading that stays visible while its section scrolls under it. */
const SEARCH_FILTER_HEADING = "sticky top-0 z-10 bg-background py-[var(--aries-control-gap-compact)]";
/** Short point rows flow into as many columns as the width allows. */
const SEARCH_POINT_GRID = "@container grid grid-cols-[repeat(auto-fill,minmax(min(100%,8.5rem),1fr))] gap-x-[var(--aries-control-gap)]";
const SEARCH_WIDE_POINT_GRID = "@container grid grid-cols-[repeat(auto-fill,minmax(min(100%,13rem),1fr))] gap-x-[var(--aries-control-gap)]";
type SearchFamilyId = "asteroid" | "fixed_star";
const SEARCH_FAMILIES: readonly SearchFamilyId[] = ["asteroid", "fixed_star"];

/** Asteroids and fixed stars get their own collapsed group in a From/To section. */
function searchFamilyOf(obj: TransitSearchObject): SearchFamilyId | null {
  if (obj.id.startsWith("asteroid:")) return "asteroid";
  return obj.family === "fixed_star" ? "fixed_star" : null;
}

/** Natal transits: the moving planets to the chart's default points. */
function natalTransitsQuery(catalog: TransitSearchCatalog): Partial<SearchForm> {
  return {
    techniques: ["transits"],
    includeSignChanges: false,
    signChangeIngresses: true,
    signChangeSynodic: true,
    promittorIds: catalog.presets.promittors.listDefault,
    significatorIds: catalog.presets.significators.listDefault,
    aspects: catalog.presets.aspects.major,
    lunationContacts: true,
    promittorMotion: "",
    significatorMotion: "",
    moonPhase: "",
    partFilter: "",
  };
}

/**
 * The dates a Calendar switch press searches: switching between Natal and
 * Mundane keeps the dates on screen; coming from any other search starts at
 * this month.
 */
function calendarSwitchRange(form: SearchForm, catalog: TransitSearchCatalog): Partial<SearchForm> {
  return searchPresetOnScreen(form, catalog) ? {} : searchMonthRange(new Date());
}

/** Which header preset the form on screen is, whatever its dates. */
function searchPresetOnScreen(form: SearchForm, catalog: TransitSearchCatalog): "natal" | "calendar" | null {
  if (form.promittorMotion || form.significatorMotion || form.moonPhase || form.partFilter) return null;
  if (!sameIdSet(form.aspects, catalog.presets.aspects.major)) return null;
  const natal = natalTransitsQuery(catalog);
  if (
    sameIdSet(form.techniques, natal.techniques ?? [])
    && !form.includeSignChanges
    && form.lunationContacts !== false
    && sameIdSet(form.promittorIds, natal.promittorIds ?? [])
    && sameIdSet(form.significatorIds, natal.significatorIds ?? [])
  ) return "natal";
  const calendarPoints = catalog.presets.transitCalendar ?? [];
  const calendar = transitCalendarQuery(catalog.searchOptions);
  if (
    calendarPoints.length > 0
    && form.lunationContacts === false
    && sameIdSet(form.techniques, calendar.techniques)
    && form.includeSignChanges === calendar.includeSignChanges
    && (!calendar.includeSignChanges || (
      (form.signChangeIngresses !== false) === calendar.signChangeIngresses
      && (form.signChangeSynodic !== false) === calendar.signChangeSynodic
    ))
    && sameIdSet(form.promittorIds, calendarPoints)
    && sameIdSet(form.significatorIds, calendarPoints)
  ) return "calendar";
  return null;
}

function sameIdSet(left: readonly string[], right: readonly string[]): boolean {
  const a = new Set(left);
  const b = new Set(right);
  return a.size === b.size && [...a].every((id) => b.has(id));
}

/**
 * One point section's state for its bulk actions, as in the list filters:
 * Deselect all is off when nothing is picked, Default when the section
 * already matches the default, Select all when everything is picked.
 */
function sectionSelection(selected: readonly string[], sectionIds: readonly string[], defaultIds: readonly string[]) {
  const section = new Set(sectionIds);
  const picked = selected.filter((id) => section.has(id));
  const defaults = defaultIds.filter((id) => section.has(id));
  return {
    defaults,
    noneSelected: picked.length === 0,
    allSelected: new Set(picked).size === section.size,
    isDefault: sameIdSet(picked, defaults),
  };
}

function uniqueIds(ids: string[]): string[] {
  const out: string[] = [];
  for (const id of ids) {
    if (!out.includes(id)) out.push(id);
  }
  return out;
}

function searchRangeQueryKey(form: SearchForm): string {
  return JSON.stringify({
    techniques: [...form.techniques].sort(),
    promittorIds: [...form.promittorIds].sort(),
    significatorIds: [...form.significatorIds].sort(),
    aspects: [...form.aspects].sort(),
    includeSignChanges: form.includeSignChanges,
    promittorMotion: form.promittorMotion,
    significatorMotion: form.significatorMotion,
    moonPhase: form.moonPhase,
    lunationOrb: form.lunationOrb,
    lunationContacts: form.lunationContacts !== false,
    partFilter: form.partFilter,
  });
}

function searchCoverageProofs(stream: SearchRangeStream): SearchQueryCoverageProof[] {
  const proofs = [...(stream.queryCoverage ?? [])];
  if (stream.queryForm && stream.coverageFrom && stream.coverageTo) {
    proofs.push({
      queryKey: stream.queryKey, queryForm: stream.queryForm,
      rangeFrom: stream.rangeFrom, rangeTo: stream.rangeTo,
      coverageFrom: stream.coverageFrom, coverageTo: stream.coverageTo,
      exhaustedNext: stream.exhaustedNext,
    });
    for (const [queryKey, coverage] of Object.entries(stream.facetCoverage ?? {})) {
      try {
        const queryForm: SearchForm = { ...stream.queryForm, ...JSON.parse(queryKey) };
        proofs.push({ queryKey, queryForm, rangeFrom: stream.rangeFrom, rangeTo: stream.rangeTo,
          ...coverage, exhaustedNext: coverage.coverageTo >= stream.rangeTo });
      } catch {
        // Ignore an obsolete cache entry that is not a serialized query key.
      }
    }
  }
  return proofs;
}

function searchProofCoversQuery(proof: SearchQueryCoverageProof, form: SearchForm): boolean {
  return retainedSearchSourceCoversForm({
    ...proof.queryForm, fromDate: form.fromDate, toDate: form.toDate,
  }, form);
}

function searchActiveRangeStream(stream: SearchRangeStream | null, form: SearchForm): SearchRangeStream | null {
  if (!stream) return null;
  const queryForm = retainedSearchSourceForm(form);
  const queryKey = searchRangeQueryKey(queryForm);
  const covering = searchCoverageProofs(stream).filter((proof) => searchProofCoversQuery(proof, queryForm));
  // The dates of the list on screen come first, wherever they lie in the
  // range: a wider range keeps that list and grows from both of its ends.
  // Without one, the searched dates that begin at From.
  const onScreen = stream.coverageTo
    ? covering.filter((proof) =>
        proof.coverageFrom <= form.toDate && proof.coverageTo >= form.fromDate
        && proof.coverageFrom <= stream.coverageTo && proof.coverageTo >= stream.coverageFrom)
    : [];
  const candidates = onScreen.length > 0
    ? onScreen
    : covering.filter((proof) => proof.coverageFrom <= form.fromDate && proof.coverageTo >= form.fromDate);
  const proof = candidates.sort((left, right) => right.coverageTo.localeCompare(left.coverageTo))[0];
  if (!proof) {
    if (stream.queryKey !== queryKey || stream.rangeFrom !== form.fromDate || stream.coverageTo) return null;
    return stream;
  }
  return {
    ...stream, queryKey, queryForm,
    rangeFrom: form.fromDate, rangeTo: form.toDate,
    coverageFrom: proof.coverageFrom, coverageTo: proof.coverageTo,
    exhaustedNext: proof.coverageTo >= form.toDate,
  };
}

function rememberSearchQueryCoverage(
  stream: SearchRangeStream,
  incoming: SearchQueryCoverageProof,
): SearchRangeStream {
  let proof = incoming;
  const bySpan = new Map<string, SearchQueryCoverageProof>();
  for (const current of searchCoverageProofs(stream)) {
    bySpan.set(`${current.queryKey}\u0000${current.coverageFrom}\u0000${current.coverageTo}`, current);
  }
  let candidates = [...bySpan.values()];
  let merged = true;
  while (merged) {
    merged = false;
    const remaining: SearchQueryCoverageProof[] = [];
    for (const current of candidates) {
      const adjacent = current.queryKey === proof.queryKey
        && current.coverageFrom <= (nextIsoDate(proof.coverageTo) ?? proof.coverageTo)
        && proof.coverageFrom <= (nextIsoDate(current.coverageTo) ?? current.coverageTo);
      if (!adjacent) {
        remaining.push(current);
        continue;
      }
      const rangeFrom = current.rangeFrom < proof.rangeFrom ? current.rangeFrom : proof.rangeFrom;
      const rangeTo = current.rangeTo > proof.rangeTo ? current.rangeTo : proof.rangeTo;
      const coverageFrom = current.coverageFrom < proof.coverageFrom ? current.coverageFrom : proof.coverageFrom;
      const coverageTo = current.coverageTo > proof.coverageTo ? current.coverageTo : proof.coverageTo;
      proof = { ...proof, rangeFrom, rangeTo, coverageFrom, coverageTo,
        queryForm: { ...proof.queryForm, fromDate: rangeFrom, toDate: rangeTo },
        exhaustedNext: coverageTo >= rangeTo };
      merged = true;
    }
    candidates = remaining;
  }
  return { ...stream, queryCoverage: [...candidates, proof].slice(-32) };
}

function retainSearchQueryCoverage(previous: SearchRangeStream | null, next: SearchRangeStream): SearchRangeStream {
  let retained: SearchRangeStream = { ...next, queryCoverage: previous?.queryCoverage ?? [] };
  for (const proof of previous ? searchCoverageProofs(previous) : []) {
    retained = rememberSearchQueryCoverage(retained, proof);
  }
  return retained;
}

function mergeSearchRangeCoverage(
  source: SearchRangeStream,
  active: SearchRangeStream,
  coverageTo: string,
  /** Set when the scan grew the start of the covered dates (scrolling up). */
  earlierFrom?: string,
): SearchRangeStream {
  const queryForm = active.queryForm;
  if (!queryForm) return source;
  const coverageFrom = earlierFrom ?? active.coverageFrom;
  const proof: SearchQueryCoverageProof = {
    queryKey: active.queryKey, queryForm,
    rangeFrom: active.rangeFrom, rangeTo: active.rangeTo,
    coverageFrom, coverageTo,
    exhaustedNext: coverageTo >= active.rangeTo,
  };
  const retained = rememberSearchQueryCoverage(source, proof);
  const adjacentToSource = source.coverageFrom <= (nextIsoDate(coverageTo) ?? coverageTo)
    && coverageFrom <= (nextIsoDate(source.coverageTo) ?? source.coverageTo);
  if (source.queryKey === active.queryKey && adjacentToSource) {
    const nextTo = source.coverageTo > coverageTo ? source.coverageTo : coverageTo;
    const nextFrom = earlierFrom && earlierFrom < source.coverageFrom ? earlierFrom : source.coverageFrom;
    return { ...retained, coverageFrom: nextFrom, coverageTo: nextTo, exhaustedNext: nextTo >= source.rangeTo };
  }
  const facets = { ...source.facetCoverage };
  delete facets[active.queryKey];
  facets[active.queryKey] = { coverageFrom, coverageTo };
  return { ...retained, facetCoverage: Object.fromEntries(Object.entries(facets).slice(-32)) };
}

function projectCoveredSearchRows(
  sourceRows: readonly TransitSearchRow[],
  form: SearchForm | null,
  stream: SearchRangeStream | null,
): TransitSearchRow[] {
  const rows = projectTransitSearchRows(sourceRows, form);
  const active = form ? searchActiveRangeStream(stream, form) : null;
  if (!active?.coverageTo) return rows;
  return rows.filter((row) => row.eventDate >= active.coverageFrom && row.eventDate <= active.coverageTo);
}

type SearchListDates = { fromDate: string; toDate: string };

function searchListDates(form: SearchForm): SearchListDates {
  return { fromDate: form.fromDate, toDate: form.toDate };
}

function searchMonthRange(date: Date): { fromDate: string; toDate: string } {
  const year = date.getFullYear();
  const month = date.getMonth();
  return {
    fromDate: isoDate(year, month + 1, 1),
    toDate: isoDate(year, month + 1, new Date(year, month + 1, 0).getDate()),
  };
}

function searchSeedRange(
  fromDate: string,
  rangeTo: string,
): { fromDate: string; toDate: string } | null {
  if (!isIsoDate(fromDate) || !isIsoDate(rangeTo) || fromDate > rangeTo) return null;
  const candidateTo = addIsoDays(fromDate, 30);
  if (!candidateTo) return null;
  return { fromDate, toDate: candidateTo < rangeTo ? candidateTo : rangeTo };
}

/** The seed that ends the day before `coverageFrom`, at most 30 days long. */
function searchSeedRangeBefore(
  coverageFrom: string,
  rangeFrom: string,
): { fromDate: string; toDate: string } | null {
  const toDate = previousIsoDate(coverageFrom);
  if (!toDate || !isIsoDate(rangeFrom) || toDate < rangeFrom) return null;
  const [year, month, day] = toDate.split("-").map(Number);
  const start = new Date(0);
  start.setUTCFullYear(year, month - 1, day - 30);
  const candidateFrom = start.getUTCFullYear() < 1
    ? rangeFrom
    : isoDate(start.getUTCFullYear(), start.getUTCMonth() + 1, start.getUTCDate());
  return { fromDate: candidateFrom > rangeFrom ? candidateFrom : rangeFrom, toDate };
}

function nextIsoDate(value: string): string | null {
  return addIsoDays(value, 1);
}

function previousIsoDate(value: string): string | null {
  if (!isIsoDate(value)) return null;
  let [year, month, day] = value.split("-").map(Number);
  day -= 1;
  if (day < 1) {
    month -= 1;
    if (month < 1) {
      month = 12;
      year -= 1;
    }
    if (year < 1) return null;
    day = new Date(Date.UTC(year, month, 0)).getUTCDate();
  }
  return isoDate(year, month, day);
}

function addIsoDays(value: string, days: number): string | null {
  if (!isIsoDate(value)) return null;
  let [year, month, day] = value.split("-").map(Number);
  for (let index = 0; index < days; index += 1) {
    day += 1;
    const monthDays = new Date(Date.UTC(year, month, 0)).getUTCDate();
    if (day <= monthDays) continue;
    day = 1;
    month += 1;
    if (month <= 12) continue;
    month = 1;
    year += 1;
  }
  if (year < 1 || year > 9999) return null;
  return isoDate(year, month, day);
}

function isIsoDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value);
}

function searchStreamRowKey(row: TransitSearchRow): string {
  const instant = row.eventJd == null
    ? `${row.eventDate}T${row.eventTime}`
    : String(Math.round(row.eventJd * 86400));
  return [
    instant,
    SEARCH_LUNAR_TECHNIQUES.has(row.technique) && row.metadata.eclipse === true
      ? "eclipses"
      : row.technique,
    row.aspect,
    row.promittorId,
    row.significatorId,
    row.notes,
  ].join("\u0000");
}

function normalizeSearchStreamRows(rows: readonly TransitSearchRow[]): TransitSearchRow[] {
  const byKey = new Map<string, TransitSearchRow>();
  for (const row of rows) {
    const key = searchStreamRowKey(row);
    byKey.set(key, row.key === key ? row : { ...row, key });
  }
  return [...byKey.values()].sort(compareSearchStreamRows);
}

function mergeSearchStreamRows(
  currentRows: readonly TransitSearchRow[],
  incomingRows: readonly TransitSearchRow[],
): TransitSearchRow[] {
  return normalizeSearchStreamRows([...currentRows, ...incomingRows]);
}

function compareSearchStreamRows(left: TransitSearchRow, right: TransitSearchRow): number {
  const leftJd = left.eventJd ?? Number.POSITIVE_INFINITY;
  const rightJd = right.eventJd ?? Number.POSITIVE_INFINITY;
  if (leftJd !== rightJd) return leftJd - rightJd;
  return searchStreamRowKey(left).localeCompare(searchStreamRowKey(right));
}

function searchCursorPayloadReadyForSwap(payload: TransitSearchProgressResult, emptyViewport = false): boolean {
  if (payload.cancelled || payload.error || payload.truncated) return false;
  return (
    payload.complete
    || payload.cursor?.satisfied === true
    || payload.cursor?.exhausted === true
    || (emptyViewport && Boolean(payload.cursor?.coverageFrom && payload.cursor.coverageTo))
  );
}

function searchViewportRowCount(scroller: HTMLDivElement | null, rowHeight: number): number {
  const height = eventListBodyViewportHeight(scroller, rowHeight * 12);
  return Math.max(1, Math.ceil(height / rowHeight));
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function preserveCatalogSelections(
  defaults: SearchForm,
  previous: SearchForm,
  catalog: TransitSearchCatalog,
): SearchForm {
  const techniqueIds = new Set(catalog.techniques.map((technique) => technique.id));
  const promittorIds = new Set(catalog.promittorIds);
  const significatorIds = new Set(catalog.significatorIds);
  const aspectIds = new Set(catalog.aspects.map((aspect) => aspect.id));
  return {
    ...defaults,
    ...previous,
    techniques: previous.techniques.filter((id) => techniqueIds.has(id)),
    promittorIds: previous.promittorIds.filter((id) => promittorIds.has(id)),
    significatorIds: previous.significatorIds.filter((id) => significatorIds.has(id)),
    aspects: previous.aspects.filter((id) => aspectIds.has(id)),
  };
}

function buildAutoRequestKey(params: {
  contextMode: boolean;
  significatorId: string | null;
  chartRole: "primary" | "outer" | null;
  customPointsKey: string;
  optionsSeq: number;
  form: SearchForm;
}): string {
  const { form, ...context } = params;
  return JSON.stringify({ ...context, query: searchSemanticQuery(form) });
}

function searchSemanticQuery(form: SearchForm) {
  return {
    fromDate: form.fromDate,
    toDate: form.toDate,
    techniques: form.techniques,
    promittorIds: form.promittorIds,
    significatorIds: form.significatorIds,
    aspects: form.aspects,
    includeSignChanges: form.includeSignChanges,
    signChangeIngresses: form.signChangeIngresses !== false,
    signChangeSynodic: form.signChangeSynodic !== false,
    promittorMotion: form.promittorMotion,
    significatorMotion: form.significatorMotion,
    moonPhase: form.moonPhase,
    lunationOrb: form.lunationOrb,
    lunationContacts: form.lunationContacts !== false,
    limit: form.limit,
  };
}

function retainedSearchSourceForm(form: SearchForm): SearchForm {
  // The selected lunation orb stays in the source query. The daemon's row
  // budget counts the rows it returns; widening the orb here would fill that
  // budget with contacts the active orb hides, so a narrow orb (0°) crawled
  // the whole range in budget-sized hops. A wider retained proof still
  // certifies a narrower orb (`retainedSearchSourceCoversForm`).
  return {
    ...form,
    promittorMotion: "",
    significatorMotion: "",
    moonPhase: "",
  };
}

function retainedSearchSourceCoversForm(source: SearchForm, active: SearchForm): boolean {
  const coveredTechniques = source.techniques.includes("lunations")
    ? [...source.techniques, "eclipses"]
    : source.techniques;
  return source.fromDate <= active.fromDate
    && source.toDate >= active.toDate
    && isIdSubset(active.techniques, coveredTechniques)
    && isIdSubset(active.promittorIds, source.promittorIds)
    && isIdSubset(active.significatorIds, source.significatorIds)
    && isIdSubset(active.aspects, source.aspects)
    && signChangePartsCovered(source, active)
    && (!source.promittorMotion || source.promittorMotion === active.promittorMotion)
    && (!source.significatorMotion || source.significatorMotion === active.significatorMotion)
    && (!source.moonPhase || source.moonPhase === active.moonPhase)
    && source.lunationOrb >= active.lunationOrb
    // Rows without chart contacts cannot stand in for a run that lists them.
    && (source.lunationContacts !== false || active.lunationContacts === false);
}

function retainedSearchDeltaPlan(
  currentSource: SearchForm | null,
  activeForm: SearchForm,
): RetainedSearchDeltaPlan | null {
  if (!currentSource) return null;
  const source = retainedSearchSourceForm(currentSource);
  const active = retainedSearchSourceForm(activeForm);
  const universeForm: SearchForm = {
    ...active,
    fromDate: source.fromDate < active.fromDate ? source.fromDate : active.fromDate,
    toDate: source.toDate > active.toDate ? source.toDate : active.toDate,
    techniques: unionIds(source.techniques, active.techniques),
    promittorIds: unionIds(source.promittorIds, active.promittorIds),
    significatorIds: unionIds(source.significatorIds, active.significatorIds),
    aspects: unionIds(source.aspects, active.aspects),
    includeSignChanges: source.includeSignChanges || active.includeSignChanges,
    ...unionSignChangeParts(source, active),
    limit: Math.max(source.limit, active.limit),
  };
  const coveredTechniques = source.techniques.includes("lunations")
    ? [...source.techniques, "eclipses"]
    : source.techniques;
  const newTechniques = differenceIds(active.techniques, coveredTechniques);
  const newPromittors = differenceIds(active.promittorIds, source.promittorIds);
  const newSignificators = differenceIds(active.significatorIds, source.significatorIds);
  const newAspects = differenceIds(active.aspects, source.aspects);
  const oldNonLunarTechniques = source.techniques.filter(
    (technique) => !SEARCH_LUNAR_TECHNIQUES.has(technique),
  );
  const oldAspectTechniques = source.techniques.filter(
    (technique) => !SEARCH_NON_ASPECT_TECHNIQUES.has(technique),
  );
  const deltaForms = [
    newTechniques.length > 0
      ? { ...universeForm, techniques: newTechniques, includeSignChanges: false }
      : null,
    newPromittors.length > 0
      ? {
          ...universeForm,
          techniques: oldNonLunarTechniques,
          promittorIds: newPromittors,
          includeSignChanges: source.includeSignChanges,
        }
      : null,
    newSignificators.length > 0
      ? {
          ...universeForm,
          techniques: oldAspectTechniques,
          promittorIds: source.promittorIds,
          significatorIds: newSignificators,
          includeSignChanges: false,
        }
      : null,
    newAspects.length > 0
      ? {
          ...universeForm,
          techniques: oldAspectTechniques,
          promittorIds: source.promittorIds,
          significatorIds: source.significatorIds,
          aspects: newAspects,
          includeSignChanges: false,
        }
      : null,
    !signChangePartsCovered(source, active)
      ? {
          ...universeForm,
          techniques: [],
          promittorIds: active.promittorIds,
          significatorIds: [],
          aspects: [],
          includeSignChanges: true,
          signChangeIngresses: active.signChangeIngresses !== false,
          signChangeSynodic: active.signChangeSynodic !== false,
        }
      : null,
  ].filter((form): form is SearchForm => form != null && canRunSearch(form));

  const extendsRangeBefore = active.fromDate < source.fromDate;
  const extendsRangeAfter = active.toDate > source.toDate;
  const beforeTo = extendsRangeBefore ? previousIsoDate(source.fromDate) : null;
  const rangeForms = beforeTo && active.fromDate <= beforeTo
    ? [{ ...universeForm, fromDate: active.fromDate, toDate: beforeTo }]
    : [];
  return { universeForm, deltaForms, rangeForms, extendsRangeBefore, extendsRangeAfter };
}

/** The Ingress/Synodic parts a form lists. */
function signChangeParts(form: SearchForm): { ingresses: boolean; synodic: boolean } {
  return {
    ingresses: form.includeSignChanges && form.signChangeIngresses !== false,
    synodic: form.includeSignChanges && form.signChangeSynodic !== false,
  };
}

function signChangePartsCovered(source: SearchForm, active: SearchForm): boolean {
  const have = signChangeParts(source);
  const want = signChangeParts(active);
  return (!want.ingresses || have.ingresses) && (!want.synodic || have.synodic);
}

function unionSignChangeParts(
  source: SearchForm,
  active: SearchForm,
): Pick<SearchForm, "signChangeIngresses" | "signChangeSynodic"> {
  const left = signChangeParts(source);
  const right = signChangeParts(active);
  const ingresses = left.ingresses || right.ingresses;
  const synodic = left.synodic || right.synodic;
  // Neither part listed: both stay on, the neutral value.
  return ingresses || synodic
    ? { signChangeIngresses: ingresses, signChangeSynodic: synodic }
    : { signChangeIngresses: true, signChangeSynodic: true };
}

function unionIds(left: readonly string[], right: readonly string[]): string[] {
  return uniqueIds([...left, ...right]);
}

function differenceIds(values: readonly string[], known: readonly string[]): string[] {
  const knownSet = new Set(known);
  return values.filter((value) => !knownSet.has(value));
}

function isIdSubset(values: readonly string[], universe: readonly string[]): boolean {
  const universeSet = new Set(universe);
  return values.every((value) => universeSet.has(value));
}

/** All Search controls are projections over a monotonically growing source.
 * Unknown combinations are fetched as deltas and merged into that source. */
function projectTransitSearchRows(
  sourceRows: readonly TransitSearchRow[],
  form: SearchForm | null,
): TransitSearchRow[] {
  if (!form) return sourceRows.slice();
  const techniques = new Set(form.techniques);
  const promittors = new Set(form.promittorIds);
  const significators = new Set(form.significatorIds);
  const aspects = new Set(form.aspects);
  const filterDates = searchDatesValid(form);
  const shown = sourceRows.filter((row) => {
    if (filterDates && (row.eventDate < form.fromDate || row.eventDate > form.toDate)) return false;
    const lunarEvent = SEARCH_LUNAR_TECHNIQUES.has(row.technique);
    // A lunation or eclipse sky event has no radix point and no aspect filter.
    const lunationEvent = lunarEvent && row.metadata.lunation_event === true;
    if (row.technique === "sign_changes") {
      if (!form.includeSignChanges) return false;
      if (row.metadata.sign_change === true && form.signChangeIngresses === false) return false;
      if ((row.metadata.station === true || row.metadata.cazimi === true) && form.signChangeSynodic === false) {
        return false;
      }
    } else if (lunarEvent) {
      const eclipse = row.technique === "eclipses" || row.metadata.eclipse === true;
      if (!techniques.has("lunations") && !(eclipse && techniques.has("eclipses"))) return false;
      // A lunation or eclipse on its own is a mundane sky event: listed in the
      // Transit Calendar or with Mundane on. A natal run without Mundane lists
      // only the lunations and eclipses that fall on its chart points.
      if (lunationEvent && form.lunationContacts !== false && !techniques.has("mundane_weather")) return false;
    } else if (!techniques.has(row.technique)) {
      return false;
    }
    const signIngress = row.metadata.sign_change === true;
    // Each mundane transit pair appears once in catalog order, which
    // can be the reverse of the selected From/To roles.
    if (row.technique === "mundane_weather" && row.promittorId && row.significatorId) {
      const selectedPair = promittors.has(row.promittorId) && significators.has(row.significatorId);
      const selectedReversePair = promittors.has(row.significatorId) && significators.has(row.promittorId);
      if (!selectedPair && !selectedReversePair) return false;
    } else {
      if (!lunarEvent && row.promittorId && !promittors.has(row.promittorId)) return false;
      if (!signIngress && row.significatorId && !significators.has(row.significatorId)) return false;
    }
    if (
      row.technique !== "sign_changes"
      && !SEARCH_NON_ASPECT_TECHNIQUES.has(row.technique)
      && !lunationEvent
      && row.aspect
      && !aspects.has(row.aspect)
    ) return false;
    if (!searchRowMatchesMotion(row.promittorMarker, row.promDisplay, form.promittorMotion)) {
      return false;
    }
    if (
      !signIngress
      && !(lunarEvent && form.significatorMotion === "rx")
      && !lunationEvent
      && !searchRowMatchesMotion(row.significatorMarker, row.sigDisplay, form.significatorMotion)
    ) {
      return false;
    }
    if (
      form.moonPhase
      && row.promittorId === "planet:moon"
      && !lunarEvent
      && row.metadata.moon_phase !== form.moonPhase
    ) return false;
    const lunationContactOrb = numberValue(row.metadata.lunation_contact_orb);
    if (
      lunarEvent
      && lunationContactOrb != null
      && (form.lunationContacts === false || lunationContactOrb > form.lunationOrb)
    ) return false;
    return true;
  });
  return withoutConjunctionsNamedCazimi(shown);
}

function searchPairKey(row: TransitSearchRow): string {
  return [row.promittorId, row.significatorId].sort().join("|");
}

/** A cazimi is the Mundane conjunction of a planet with the Sun, named more
 * exactly. When both are listed, the cazimi row stands for the event. */
function withoutConjunctionsNamedCazimi(rows: TransitSearchRow[]): TransitSearchRow[] {
  // Within an hour a Mundane conjunction and a cazimi of the pair are one event.
  const sameEventDays = 1 / 24;
  const cazimiJds = new Map<string, number[]>();
  for (const row of rows) {
    if (row.metadata.cazimi !== true || row.technique !== "sign_changes" || row.eventJd == null) continue;
    const key = searchPairKey(row);
    cazimiJds.set(key, [...(cazimiJds.get(key) ?? []), row.eventJd]);
  }
  if (cazimiJds.size === 0) return rows;
  return rows.filter((row) => {
    if (row.technique !== "mundane_weather" || row.aspect !== "conjunction" || row.eventJd == null) return true;
    const eventJd = row.eventJd;
    return !cazimiJds.get(searchPairKey(row))?.some((jd) => Math.abs(jd - eventJd) <= sameEventDays);
  });
}

function searchRowMatchesMotion(
  markerValue: string,
  display: SearchDisplay,
  filter: TransitSearchMotionFilter,
): boolean {
  if (!filter) return true;
  if (filter === "rx") {
    const motion = stringValue(display.motion_marker).toUpperCase();
    return motion === "R" || motion === "SR" || motion === "SD";
  }
  const marker = markerValue.toUpperCase();
  const speed = numberValue(display.speed_lon);
  return marker === "" && speed != null && speed > 0;
}

function nearestTransitSearchRowIndex(
  rows: readonly TransitSearchRow[],
  eventJd: number | null,
  fallbackIndex: number,
): number {
  if (eventJd == null) return Math.max(0, Math.min(rows.length - 1, fallbackIndex));
  let nearestIndex = 0;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (let index = 0; index < rows.length; index += 1) {
    const rowJd = rows[index].eventJd;
    if (rowJd == null) continue;
    const distance = Math.abs(rowJd - eventJd);
    if (distance >= nearestDistance) continue;
    nearestDistance = distance;
    nearestIndex = index;
  }
  return nearestIndex;
}

function searchDatesValid(form: SearchForm): boolean {
  const valid = (value: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [year, month, day] = value.split("-").map(Number);
    const date = new Date(0);
    date.setUTCFullYear(year, month - 1, day);
    return year > 0 && date.getUTCFullYear() === year
      && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  };
  return valid(form.fromDate) && valid(form.toDate) && form.fromDate <= form.toDate;
}

function canRunSearch(form: SearchForm): boolean {
  if (!searchDatesValid(form)) return false;
  // Lunations and eclipses list their sky events with no points or aspects.
  const supportsLunarEvents = form.techniques.includes("lunations") || form.techniques.includes("eclipses");
  const hasPromittors = form.promittorIds.length > 0;
  const hasAspectTechnique = form.techniques.some(
    (technique) => technique !== "heliacal_phases" && technique !== "lunations" && technique !== "eclipses",
  );
  const hasAspectCombinations =
    hasPromittors && hasAspectTechnique && form.aspects.length > 0 && form.significatorIds.length > 0;
  const supportsHeliacal = hasPromittors && form.techniques.includes("heliacal_phases");
  return hasAspectCombinations || (hasPromittors && form.includeSignChanges) || supportsHeliacal || supportsLunarEvents;
}

function clampInteger(value: string, min: number, max: number, fallback: number): number {
  const parsed = Number.parseInt(value, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(max, Math.max(min, parsed));
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
