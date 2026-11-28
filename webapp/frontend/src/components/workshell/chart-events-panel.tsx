// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Library, Plus, ArrowDownWideNarrow, Search, Tag, Trash2, X } from "lucide-react";
import { Popover } from "@base-ui/react/popover";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuSeparator } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { ResizablePanel, ResizablePanelGroup, ResizableHandle } from "@/components/ui/resizable";
import { useContentFitPanel } from "./content-fit-panel";
import { DrawerCloseBar } from "./list-pane-split";
import { Input } from "@/components/ui/input";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuSeparator, ContextMenuTrigger } from "@/components/ui/context-menu";
import { useT } from "@/lib/i18n/i18n";
import { executeWorkspaceContextMenuAction, fetchEditorSession, workspaceApplyDragConversion, workspaceClose, type WorkspaceOpenResult } from "@/lib/daemon/client";
import { LIST_BUTTON_PROPS, LIST_PANE_CLASSES, useListRowHeight } from "@/lib/list-tokens";
import { EMPTY_LIST_SELECTION, clickSelection, hasSelectionModifier, keyboardSelection, listMoveForKey, moveIndex, selectAll,
  selectOnly, survivorAfterRemoval, visibleSelection, type ListSelection, type SelectionModifiers } from "@/lib/list-selection";
import { recordChartPerf, perfNow } from "@/lib/chart/perf";
import { applyImmediateWorkspaceCommandResult } from "@/stores/daemon-workspace-adapter";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { useWorkspaceStore } from "@/stores/workspace-store";
import { EMPTY_EVENT_VIEW, filteredChartEvents, rankedEventTags, useChartEventsStore, type EventTag, type SavedChartEvent } from "@/stores/chart-events-store";
import { EMPTY_EVENT_SEARCH, activeEventAspects, activeEventPlacements, useChartEventSearchStore } from "@/stores/chart-event-search-store";
import { ChartEventRow, EDITABLE_TARGET, noteTarget, type ChartEventRowActions } from "./chart-event-row";
import { useMeasuredRowWindow } from "./use-measured-row-window";
import { ChartEventRemoveDialog } from "./chart-event-remove-dialog";
import { useEphemerisEventFocusStore } from "@/stores/ephemeris-event-focus-store";
import { ChartEventsLibrary } from "./chart-events-library";
import { pasteChartEvents } from "./chart-events-actions";
import { useEventRowDrag } from "./event-row-drag";
import { EventDragGhostTuner } from "./event-drag-ghost-tuner";
import { EventRowLookTuner } from "./event-row-look-tuner";
import { DESIGN_TUNERS_ENABLED, useDesignTunerStore } from "@/stores/design-tuner-store";
import { useEventRowLookStore } from "@/stores/event-row-look-store";
import { eventNoteKey, useEventNotesStore } from "@/stores/event-notes-store";
import { EventTagPickerBody, EventTagPill, EventTagPopover, type EventTagState } from "./chart-event-tags";
import { ChartEventSearchControls } from "./chart-event-search-controls";
import { ListSegmentedControl } from "./list-controls";
import { RetainedPaneShell } from "./retained-pane-shell";
import { buildStableRowKeys, useEdgeExtend } from "./stitched-list-harness";
import { SidebarListTable, SidebarListBody,
  SidebarListRow, SidebarListCell, SidebarListSpacerRow } from "./sidebar-list-table";

const NO_SELECTION: string[] = [];
const NO_MEASURE = () => undefined;
const noop = () => undefined;
/** The drag ghost's row is inert (portalled, no pointer events): its actions do nothing. */
const GHOST_ROW_ACTIONS: ChartEventRowActions = {
  pointerDown: noop, consumeClick: () => false, click: noop, keyDown: noop, contextMenu: noop, open: noop, openOnly: noop,
  startRename: noop, renameText: noop, commitRename: noop, cancelRename: noop, endRename: noop, tagContext: noop,
  tagEditing: noop, noteEditing: noop,
};


export function ChartEventsPanel({ documentId }: { documentId: string }) {
  const t = useT();
  const view = useChartEventsStore((s) => s.views[documentId] ?? EMPTY_EVENT_VIEW);
  const {
    panelRef: tagFitPanelRef,
    contentRef: tagFitContentRef,
    footerRef: tagFitFooterRef,
    handleProps: tagFitHandleProps,
    minSize: tagFitMinSize,
    maxSize: tagFitMaxSize,
    resultsMinSize: tagFitResultsMinSize,
  } = useContentFitPanel(view.tagsOpen);
  const search = useChartEventSearchStore((s) => s.views[documentId] ?? EMPTY_EVENT_SEARCH);
  const optionsChange = useDaemonWorkspaceStore((s) => s.lastRetainedDataOptionsChange);
  const tagDrawerId = React.useId();
  const searchDrawerId = React.useId();
  const libraryDrawerId = React.useId();
  const catalog = React.useMemo(() => rankedEventTags(view.tagCatalog, view.tagCounts), [view.tagCatalog, view.tagCounts]);
  const libraryTagFilter = React.useMemo(() => ({ tagIds: view.libraryTagIds, match: view.libraryTagMatch, untagged: view.libraryUntagged }),
    [view.libraryTagIds, view.libraryTagMatch, view.libraryUntagged]);
  const visibleTags = React.useMemo(() => catalog.filter((tag) => tag.name.toLocaleLowerCase().includes(view.tagQuery.trim().toLocaleLowerCase())), [catalog, view.tagQuery]);
  const close = useWorkspaceStore((s) => s.closeChartEventsPane);
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const rowHeight = useListRowHeight("symbolic");
  const [selected, setSelected] = React.useState<SavedChartEvent | null>(null);
  // Finder-style selection: click, Command-click toggles, Shift-click/arrows extend from the anchor.
  const [selection, setSelection] = React.useState<ListSelection & { documentId: string }>(
    { documentId, ...EMPTY_LIST_SELECTION });
  const current: ListSelection = selection.documentId === documentId ? selection : EMPTY_LIST_SELECTION;
  const rawSelection = current.ids;
  const [deleting, setDeleting] = React.useState<SavedChartEvent[] | null>(null);
  // The bulk tag picker belongs to the selection it opened on; any new selection closes it.
  const [bulkTagFor, setBulkTagFor] = React.useState<typeof selection | null>(null);
  const bulkTagActive = bulkTagFor === selection;
  const [bulkTagAnchor, setBulkTagAnchor] = React.useState<HTMLElement | null>(null);
  const [bulkTagPending, setBulkTagPending] = React.useState(false);
  const [bulkTagError, setBulkTagError] = React.useState(false);
  // Event whose row takes focus when the delete dialog closes: the first target on cancel, the next survivor on delete.
  const deleteFocusIdRef = React.useRef<string | null>(null);
  const [renaming, setRenaming] = React.useState<SavedChartEvent | null>(null);
  const [selectedTag, setSelectedTag] = React.useState<EventTag | null>(null);
  const [renamingTag, setRenamingTag] = React.useState<EventTag | null>(null);
  const [editingNote, setEditingNote] = React.useState<string | null>(null);
  const onNoteEditing = React.useCallback((id: string, expanded: boolean) => {
    setEditingNote((current) => expanded ? id : current === id ? null : current);
  }, []);
  React.useEffect(() => {
    const flush = (event: Event) => {
      const promise = useEventNotesStore.getState().flushAll();
      (event as CustomEvent<{ awaitFlush?: Promise<unknown>[] }>).detail?.awaitFlush?.push(promise);
    };
    window.addEventListener("aries://flush-notes", flush);
    return () => { window.removeEventListener("aries://flush-notes", flush); void useEventNotesStore.getState().flushAll(); };
  }, []);
  const [editingEvent, setEditingEvent] = React.useState<string | null>(null);
  const [name, setName] = React.useState("");
  const [pending, setPending] = React.useState(false);
  // A chart dragged in from the sidebar: the list's wash and the spoken prompt switch in the
  // DOM directly, at once, with no render of this panel.
  const dropWashRef = React.useRef<HTMLDivElement>(null);
  const dropStatusRef = React.useRef<HTMLSpanElement>(null);
  const dropPrompt = t("chartEvents.dropChart");
  React.useEffect(() => {
    const onDrag = (event: Event) => {
      const over = Boolean((event as CustomEvent<{ over: boolean }>).detail.over);
      if (dropWashRef.current) dropWashRef.current.style.opacity = over ? "1" : "0";
      if (dropStatusRef.current) dropStatusRef.current.textContent = over ? dropPrompt : "";
    };
    window.addEventListener("aries:chart-event-drag", onDrag);
    return () => window.removeEventListener("aries:chart-event-drag", onDrag);
  }, [dropPrompt]);
  const openedAt = React.useRef(perfNow());
  const recordedPaint = React.useRef(false);

  React.useEffect(() => {
    void useChartEventsStore.getState().load(documentId);
  }, [documentId, view.revision]);

  React.useEffect(() => {
    if (search.open) void useChartEventSearchStore.getState().loadCatalog(documentId);
  }, [documentId, search.open]);
  React.useEffect(() => {
    if (search.open && optionsChange) void useChartEventSearchStore.getState().loadCatalog(documentId, true);
  }, [documentId, search.open, optionsChange]);
  React.useEffect(() => () => { useChartEventSearchStore.getState().pause(documentId); }, [documentId]);

  const searchInput = React.useMemo(() => ({
    includeAsteroids: search.includeAsteroids, stationWindowDays: search.stationWindowDays,
    placements: activeEventPlacements(search.placements), aspects: activeEventAspects(search.aspects),
    nameTagQuery: view.query, tagIds: view.tagIds, tagMatch: view.tagMatch,
    untagged: view.untagged, sort: view.sort, descending: view.descending,
  }), [search.includeAsteroids, search.stationWindowDays, search.placements, search.aspects,
    view.query, view.tagIds, view.tagMatch, view.untagged, view.sort, view.descending]);
  const searchKey = React.useMemo(() => JSON.stringify({ searchInput, eventRevision: view.revision,
    tags: view.tagCatalog, tagCounts: view.tagCounts, optionsSeq: optionsChange?.seq ?? 0 }),
  [searchInput, view.revision, view.tagCatalog, view.tagCounts, optionsChange?.seq]);
  React.useEffect(() => {
    if (!search.active || !searchInput.placements.length && !searchInput.aspects.length) return;
    const timer = window.setTimeout(() => {
      void useChartEventSearchStore.getState().start(documentId, searchKey, searchInput);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [documentId, search.active, searchKey, searchInput]);
  React.useEffect(() => {
    if (!search.active || search.loading || search.done || search.error) return;
    const timer = window.setTimeout(() => { void useChartEventSearchStore.getState().next(documentId); }, 0);
    return () => window.clearTimeout(timer);
  }, [documentId, search.active, search.loading, search.done, search.error, search.offset]);

  const { query, untagged, tagIds, tagMatch } = view;
  const rows = search.active && search.ready ? search.rows : view.rows;
  const filtered = React.useMemo(() => {
    const matches = new Set(filteredChartEvents({ rows, query, untagged, tagIds, tagMatch }).map((row) => row.id));
    // Rows being edited stay put even once they stop matching, including a selection being tagged.
    const held = new Set(bulkTagActive ? rawSelection : NO_SELECTION);
    return rows.filter((row) => matches.has(row.id) || row.id === editingEvent || row.id === editingNote || row.id === renaming?.id
      || held.has(row.id));
  }, [rows, query, untagged, tagIds, tagMatch, editingEvent, editingNote, renaming?.id, bulkTagActive, rawSelection]);
  const order = React.useMemo(() => filtered.map((row) => row.id), [filtered]);
  // Only resident, visible rows can be acted on; a filter change never tags or deletes hidden events.
  const selectedIds = React.useMemo(() => visibleSelection(order, rawSelection), [order, rawSelection]);
  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds]);
  const selectedRows = React.useMemo(() => filtered.filter((row) => selectedSet.has(row.id)), [filtered, selectedSet]);
  const many = selectedRows.length > 1;
  // Selected rows drag onto another chart's sidebar tab (copy; ⌘ moves).
  const look = useEventRowLookStore((state) => state.look);
  const rowDrag = useEventRowDrag({ documentId, selectedRows, scrollerRef, onOpenEvents: (targets, { synastry }) => void (synastry ? openEventsAsSynastry(targets) : openEvents(targets)),
    // The ghost is the row as the list draws it (no copied styles, nothing measured at drag start).
    renderGhost: (row, width) => (
      <SidebarListTable profile="directions-titled" style={{ width }}>
        <SidebarListBody>
          <ChartEventRow ghost row={row} documentId={documentId} recordId={view.recordId} catalog={catalog} look={look}
            selected={false} revealEmptyNote={false} noteExpanded={false} renaming={false} renameText="" pending={false}
            dragOpacity={undefined} measureRef={NO_MEASURE} actions={GHOST_ROW_ACTIONS} />
        </SidebarListBody>
      </SidebarListTable>
    ) });
  const tunerOpen = useDesignTunerStore((state) => state.open) && DESIGN_TUNERS_ENABLED;
  const bulkTagOpen = bulkTagActive && many;
  const select = (next: ListSelection) => setSelection({ documentId, ...next });
  const selectOne = (id: string | null) => select(selectOnly(id));
  // A primary click anywhere else in the app (chart, sidebar, other panes) clears
  // the selection, as focus moving on in Finder does. Menus, popovers and dialogs
  // are transient surfaces, often acting on this selection, so they never count.
  const hasSelection = rawSelection.length > 0;
  React.useEffect(() => {
    if (!hasSelection) return;
    const clearOnOutsidePress = (event: PointerEvent) => {
      if (event.button !== 0) return;
      const target = event.target instanceof Element ? event.target : null;
      const pane = scrollerRef.current?.closest("[data-aries-chart-events-drop]");
      if (!target || !pane || pane.contains(target) || target.closest("[data-aries-chart-event-press]")
        || target.closest('[data-aries-surface="popover"], [data-aries-surface="overlay"], [data-slot="dialog-overlay"]')) return;
      setSelection((state) => state.ids.length ? { ...state, ...EMPTY_LIST_SELECTION } : state);
    };
    document.addEventListener("pointerdown", clearOnOutsidePress, true);
    return () => document.removeEventListener("pointerdown", clearOnOutsidePress, true);
  }, [hasSelection]);
  const selectRow = (row: SavedChartEvent, event: SelectionModifiers) => select(clickSelection(order, current, row.id, event));
  const filtering = Boolean(view.query.trim() || view.tagIds.length || view.untagged || search.active);
  React.useEffect(() => {
    if (!search.active && filtering && view.loaded && !view.loading && !view.stale && !view.error && view.rows.length < view.total) {
      void useChartEventsStore.getState().load(documentId, true);
    }
  }, [documentId, search.active, filtering, view.loaded, view.loading, view.stale, view.error, view.rows.length, view.total]);


  React.useLayoutEffect(() => {
    if (!view.sortPending && scrollerRef.current && view.scrollTop === 0) scrollerRef.current.scrollTop = 0;
  }, [view.sortPending, view.scrollTop]);

  React.useEffect(() => {
    if (!view.loaded || recordedPaint.current) return;
    const frame = requestAnimationFrame(() => {
      recordedPaint.current = true;
      recordChartPerf("chart-events-useful-paint", {
        rowCount: view.rows.length, totalRows: view.total, openToPaintMs: perfNow() - openedAt.current,
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [view.loaded, view.rows.length, view.total]);

  const extend = React.useCallback(() => {
    if (!useChartEventSearchStore.getState().views[documentId]?.active) {
      void useChartEventsStore.getState().load(documentId, true);
    }
  }, [documentId]);
  useEdgeExtend({ scrollerRef, rowCount: filtered.length, thresholdPx: rowHeight * 16,
    canExtendBackward: false, canExtendForward: !search.active && !view.loading && !view.stale && !view.error && view.rows.length < view.total,
    onExtend: extend, recheckToken: view.loading });

  const openEvent = async (row: SavedChartEvent, edit = false) => {
    if (pending) return;
    setPending(true);
    try {
      const result = await executeWorkspaceContextMenuAction("workspace.open_event", { documentId, eventId: row.id });
      applyImmediateWorkspaceCommandResult(result as unknown as WorkspaceOpenResult, documentId);
      if (edit) {
        const key = eventNoteKey(noteTarget(view.recordId, row));
        await useEventNotesStore.getState().flush(key);
        const note = useEventNotesStore.getState().notes[key];
        if (note && note.text !== note.saved) {
          useChartEventsStore.getState().patch(documentId, { error: note.error ?? "notes.statusError" });
          return;
        }
        const eventDocumentId = String(result.documentId);
        const session = await fetchEditorSession(eventDocumentId);
        if (session.lane !== "cursor") {
          useChartEventsStore.getState().patch(documentId, { error: "chartEvents.editSourceRequired" });
          return;
        }
        useWorkspaceStore.getState().requestChartEditor({ documentId: eventDocumentId, session });
      }
      useChartEventsStore.getState().patch(documentId, { error: null });
    } catch (error) {
      console.error("[chart-events-open]", error);
      useChartEventsStore.getState().patch(documentId, { error: "chartEvents.openError" });
    } finally { setPending(false); }
  };

  /** Events dropped on the chart open one after another, as double-clicking each does. */
  const openEvents = async (targets: SavedChartEvent[]) => {
    for (const row of targets) {
      if (row.missing) continue;
      try {
        const result = await executeWorkspaceContextMenuAction("workspace.open_event", { documentId, eventId: row.id });
        applyImmediateWorkspaceCommandResult(result as unknown as WorkspaceOpenResult, documentId);
      } catch (error) {
        console.error("[chart-events-open]", error);
        useChartEventsStore.getState().patch(documentId, { error: "chartEvents.openError" });
        return;
      }
    }
  };

  /** ⌥-dropped on the chart: the chart on screen and the events become one synastry, as
   * ⌥-dropping a tab on another does (the daemon's drag conversion; several events chain into
   * one multiwheel). An event tab opened only for this closes again; one already open stays. */
  const openEventsAsSynastry = async (targets: SavedChartEvent[]) => {
    let center = useDaemonWorkspaceStore.getState().activeDocumentId;
    for (const row of targets) {
      if (row.missing || !center) continue;
      try {
        const before = new Set(useDaemonWorkspaceStore.getState().documents.map((doc) => doc.documentId));
        const opened = await executeWorkspaceContextMenuAction("workspace.open_event", { documentId, eventId: row.id });
        const partner = String(opened.documentId ?? "");
        if (!partner) continue;
        const result = await workspaceApplyDragConversion("synastry", partner, center);
        if (!before.has(partner)) await workspaceClose(partner, false);
        if (result.applied && result.documentId) center = result.documentId;
      } catch (error) {
        console.error("[chart-events-synastry]", error);
        useChartEventsStore.getState().patch(documentId, { error: "chartEvents.openError" });
        return;
      }
    }
  };

  const changeEvent = async (row: SavedChartEvent, remove: boolean) => {
    if (pending) return;
    setPending(true);
    try {
      await executeWorkspaceContextMenuAction(remove ? "workspace.remove_event" : "workspace.rename_event", {
        documentId, eventId: row.id, name,
      });
      setRenaming((current) => current?.id === row.id ? null : current);
      if (remove) {
        setDeleting(null);
        selectSurvivor([row.id]);
      }
      useChartEventsStore.getState().patch(documentId, { error: null });
      useChartEventsStore.getState().invalidate([documentId]);
    } catch (error) {
      console.error("[chart-events-change]", error);
      useChartEventsStore.getState().patch(documentId, { error: "chartEvents.changeError" });
    } finally { setPending(false); }
  };

  const changeTag = async (remove: boolean) => {
    const tag = remove ? selectedTag : renamingTag;
    if (!tag || pending) return;
    setPending(true);
    try {
      await useChartEventsStore.getState().changeTag(documentId, tag.id, remove ? undefined : name);
      setRenamingTag(null);
      useChartEventsStore.getState().patch(documentId, { error: null });
    } catch {
      useChartEventsStore.getState().patch(documentId, { error: "chartEvents.tagError" });
    } finally { setPending(false); }
  };
  // Read once per list: the window restores from it and hands its state back on pause and unmount.
  const [windowInitial] = React.useState(() => ({ heights: view.rowHeights, width: view.rowWidth, scrollTop: view.scrollTop }));
  const persistWindow = React.useCallback((state: { heights: Record<string, number>; width: number; scrollTop: number }) => {
    useChartEventsStore.getState().patch(documentId, { rowHeights: state.heights, rowWidth: state.width, scrollTop: state.scrollTop });
  }, [documentId]);
  // An event and its note row start at about three list rows.
  const virtual = useMeasuredRowWindow({ ids: order, scrollerRef, estimate: rowHeight * 3, initial: windowInitial, persist: persistWindow });
  // A just-added event opens straight into inline rename with its automatic
  // name selected. Extend the loaded span until the row is resident.
  const renameHint = search.active ? null : view.renameEventId;
  const hintRow = renameHint ? view.rows.find((item) => item.id === renameHint) : undefined;
  const [consumedRename, setConsumedRename] = React.useState<string | null>(null);
  if (hintRow && consumedRename !== hintRow.id) {
    setConsumedRename(hintRow.id);
    selectOne(hintRow.id);
    setRenamingTag(null); setRenaming(hintRow); setName(hintRow.name);
  } else if (!view.renameEventId && consumedRename) setConsumedRename(null);
  // An event sent here for its note (the Graphic Ephemeris flag menu) opens its note editor.
  const noteHint = search.active ? null : view.noteEventId;
  const noteHintRow = noteHint ? view.rows.find((item) => item.id === noteHint) : undefined;
  const [consumedNote, setConsumedNote] = React.useState<string | null>(null);
  if (noteHintRow && consumedNote !== noteHintRow.id) {
    setConsumedNote(noteHintRow.id);
    selectOne(noteHintRow.id);
    setEditingNote(noteHintRow.id);
  } else if (!view.noteEventId && consumedNote) setConsumedNote(null);
  // An event selected from its Graphic Ephemeris flag: selected and brought into view, nothing edited.
  const selectHint = search.active ? null : view.selectEventId;
  const selectHintRow = selectHint ? view.rows.find((item) => item.id === selectHint) : undefined;
  const [consumedSelect, setConsumedSelect] = React.useState<string | null>(null);
  if (selectHintRow && consumedSelect !== selectHintRow.id) {
    setConsumedSelect(selectHintRow.id);
    // Idempotent: the event already selected alone stays as it is (its note
    // editor too); another event takes the selection and closes an editor
    // open on a different row.
    const hintIds = view.selectEventIds?.length ? view.selectEventIds : [selectHintRow.id];
    if (hintIds.length > 1) {
      // Events just pasted: the whole set is selected, anchored on the one brought into view.
      select({ ids: hintIds, anchor: selectHintRow.id });
      if (editingNote && !hintIds.includes(editingNote)) setEditingNote(null);
    } else if (!(selectedIds.length === 1 && selectedIds[0] === selectHintRow.id)) {
      selectOne(selectHintRow.id);
      if (editingNote && editingNote !== selectHintRow.id) setEditingNote(null);
    }
  } else if (!view.selectEventId && consumedSelect) setConsumedSelect(null);
  React.useEffect(() => {
    const eventId = view.renameEventId ?? view.noteEventId ?? view.selectEventId;
    if (!eventId || !view.loaded || view.loading || view.stale) return;
    const resident = view.rows.some((item) => item.id === eventId);
    if (!resident && !search.active && !view.error && view.rows.length < view.total) {
      void useChartEventsStore.getState().load(documentId, true);
      return;
    }
    useChartEventsStore.getState().patch(documentId, { renameEventId: null, noteEventId: null, selectEventId: null, selectEventIds: null });
  }, [documentId, search.active, view.renameEventId, view.noteEventId, view.selectEventId, view.loaded, view.loading, view.stale, view.error, view.rows, view.total]);
  const renamingId = renaming?.id;
  const renameIndex = renamingId ? filtered.findIndex((row) => row.id === renamingId) : -1;
  const renameOffset = renameIndex >= 0 ? virtual.offsetOf(renameIndex) : null;
  // Reveal the row once when its rename starts; later measurements never move the view.
  const revealedRenameRef = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!renamingId) { revealedRenameRef.current = null; return; }
    if (!scroller || renameOffset === null || revealedRenameRef.current === renamingId) return;
    revealedRenameRef.current = renamingId;
    if (renameOffset < scroller.scrollTop || renameOffset + rowHeight > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = Math.max(0, renameOffset - scroller.clientHeight / 3);
    }
  }, [renamingId, renameOffset, rowHeight]);
  // Focus lands on an event's row once it is rendered; a jump past the
  // rendered window (End, a page) scrolls there first and focuses on arrival.
  const pendingFocusRef = React.useRef<{ id: string; until: number; focus: boolean; settle?: number } | null>(null);
  // `focus: false` only brings the row into view (its note editor keeps the caret).
  const focusRow = (id: string, index = order.indexOf(id), focus = true) => {
    pendingFocusRef.current = { id, until: perfNow() + 2000, focus };
    const scroller = scrollerRef.current;
    if (scroller && index >= 0 && (index < virtual.start || index >= virtual.end)) scroller.scrollTop = virtual.offsetOf(index);
    // Also chase it frame by frame: on the pane's first opening the list may
    // not be laid out or re-rendered yet when the row is asked for.
    if (!revealFrameRef.current) revealFrameRef.current = requestAnimationFrame(chaseReveal);
  };
  /** One attempt at the pending row: focus and reveal it when rendered, else
   * scroll to its estimated place. True when nothing is left to do. */
  const revealPending = (): boolean => {
    const pendingFocus = pendingFocusRef.current;
    const scroller = scrollerRef.current;
    if (!pendingFocus) return true;
    if (perfNow() > pendingFocus.until) { pendingFocusRef.current = null; return true; }
    if (!scroller) return false;
    const parts = eventRowParts(scroller, pendingFocus.id);
    if (!parts.length) {
      const index = order.indexOf(pendingFocus.id);
      if (index >= 0 && (index < virtual.start || index >= virtual.end)) scroller.scrollTop = virtual.offsetOf(index);
      return false;
    }
    if (pendingFocus.settle == null) {
      if (pendingFocus.focus) parts[0].focus({ preventScroll: true });
      // Keep it in view while the list settles (a pane just opened lays out,
      // measures its rows and grows the note editor after the first reveal);
      // revealing only scrolls a row that is out of view.
      pendingFocus.settle = perfNow() + REVEAL_SETTLE_MS;
    }
    revealEventRows(scroller, parts);
    if (perfNow() < pendingFocus.settle) return false;
    pendingFocusRef.current = null;
    return true;
  };
  // The person scrolling or pressing in the list ends the chase at once.
  React.useEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const stop = () => { if (pendingFocusRef.current?.settle != null) pendingFocusRef.current = null; };
    const options = { passive: true, capture: true } as const;
    scroller.addEventListener("wheel", stop, options);
    scroller.addEventListener("pointerdown", stop, options);
    scroller.addEventListener("keydown", stop, { capture: true });
    return () => {
      scroller.removeEventListener("wheel", stop, options);
      scroller.removeEventListener("pointerdown", stop, options);
      scroller.removeEventListener("keydown", stop, { capture: true });
    };
  }, []);
  const revealPendingRef = React.useRef(revealPending);
  React.useLayoutEffect(() => { revealPendingRef.current = revealPending; });
  const revealFrameRef = React.useRef(0);
  function chaseReveal() {
    revealFrameRef.current = 0;
    if (!revealPendingRef.current()) revealFrameRef.current = requestAnimationFrame(chaseReveal);
  }
  React.useEffect(() => () => { if (revealFrameRef.current) cancelAnimationFrame(revealFrameRef.current); }, []);
  // The selection bar takes its height from the list; keep the row being worked on in view.
  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    const active = document.activeElement;
    if (!many || !scroller || !(active instanceof HTMLElement) || !scroller.contains(active)) return;
    const id = active.closest<HTMLElement>("[data-event-row]")?.dataset.eventRow;
    if (id) revealEventRows(scroller, eventRowParts(scroller, id));
  }, [many]);
  React.useLayoutEffect(() => { revealPending(); });
  const revealedNoteRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!consumedNote) { revealedNoteRef.current = null; return; }
    if (revealedNoteRef.current === consumedNote) return;
    revealedNoteRef.current = consumedNote;
    focusRow(consumedNote, undefined, false);
  });
  const revealedSelectRef = React.useRef<string | null>(null);
  React.useEffect(() => {
    if (!consumedSelect) { revealedSelectRef.current = null; return; }
    if (revealedSelectRef.current === consumedSelect) return;
    revealedSelectRef.current = consumedSelect;
    focusRow(consumedSelect, undefined, false);
  });
  /** Clear the selection and keep the keyboard in the list, on the row the selection started from. */
  const clearSelection = () => {
    const id = current.anchor && order.includes(current.anchor) ? current.anchor : selectedIds[0];
    selectOne(null);
    scrollerRef.current?.focus({ preventScroll: true });
    if (id) focusRow(id);
  };
  /** After a delete, Mail-style: the next remaining event is selected and focused. */
  const selectSurvivor = (removed: string[]) => {
    const next = survivorAfterRemoval(order, removed);
    deleteFocusIdRef.current = next;
    selectOne(next);
    if (next) focusRow(next);
  };
  // Clicking the list's blank space clears the selection, as in Finder. Rows,
  // portaled popovers (React bubbles them here) and the scrollbar are not blank
  // space; a modifier click keeps the selection, and a right-click never reaches here.
  const clearOnBlankClick = (event: React.MouseEvent<HTMLDivElement>) => {
    const scroller = event.currentTarget;
    const target = event.target as Element;
    if (event.button !== 0 || hasSelectionModifier(event) || event.altKey || !rawSelection.length) return;
    if (!scroller.contains(target) || target.closest("[data-event-row]")) return;
    if (event.clientX >= scroller.getBoundingClientRect().left + scroller.clientLeft + scroller.clientWidth) return;
    selectOne(null);
  };
  const visibleRows = filtered.slice(virtual.start, virtual.end);
  // A chart just dropped in: its event row lights up once, as a chart tab does when events land on it.
  React.useLayoutEffect(() => {
    const id = view.landedEventId;
    const scroller = scrollerRef.current;
    if (!id || !scroller) return;
    const parts = eventRowParts(scroller, id);
    if (!parts.length) {
      // Not loaded or filtered out: nothing to light up once the list has settled.
      if (view.loaded && !view.loading && !view.stale && !order.includes(id)) useChartEventsStore.getState().patch(documentId, { landedEventId: null });
      return;
    }
    for (const part of parts) {
      part.removeAttribute("data-event-landed");
      void part.offsetWidth; // restart the animation
      part.setAttribute("data-event-landed", "");
    }
    window.setTimeout(() => parts.forEach((part) => part.removeAttribute("data-event-landed")), EVENT_LANDED_MS);
    useChartEventsStore.getState().patch(documentId, { landedEventId: null });
  }, [documentId, view.landedEventId, view.loaded, view.loading, view.stale, order, visibleRows]);
  const keys = buildStableRowKeys(visibleRows, (row) => row.id);
  const setTagContext = (tag: EventTag) => { setSelectedTag(tag); setSelected(null); };
  const rowActions = useStableActions<ChartEventRowActions>({
    pointerDown: (event, row) => rowDrag.onRowPointerDown(event, row),
    consumeClick: () => rowDrag.consumeClick(),
    click: (event, row) => {
      selectRow(row, event); event.currentTarget.focus({ preventScroll: true });
      // A plain click shows the event on an open Graphic Ephemeris of this chart.
      if (!event.metaKey && !event.ctrlKey && !event.shiftKey) useEphemerisEventFocusStore.getState().focus(documentId, row.id);
    },
    keyDown: (event, row) => listKeyDown(event, row),
    contextMenu: (row) => {
      // Right-clicking inside a selection acts on all of it.
      if (!selectedSet.has(row.id)) selectOne(row.id);
      setSelectedTag(null); setSelected(row);
    },
    open: (row, edit) => { void openEvent(row, edit); },
    openOnly: (row, edit) => { selectOne(row.id); void openEvent(row, edit); },
    startRename: (row) => { setRenamingTag(null); setRenaming(row); setName(row.name); },
    renameText: setName,
    commitRename: (row) => { if (name.trim() && !pending) void changeEvent(row, false); },
    cancelRename: () => setRenaming(null),
    endRename: (row) => setRenaming((current) => current?.id === row.id ? null : current),
    tagContext: setTagContext,
    tagEditing: setEditingEvent,
    noteEditing: onNoteEditing,
  });
  const filters = (patch: Partial<typeof view>) => useChartEventsStore.getState().patch(documentId, patch);
  const runSearch = () => {
    if (!searchInput.placements.length && !searchInput.aspects.length) return;
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    filters({ scrollTop: 0 });
    void useChartEventSearchStore.getState().start(documentId, searchKey, searchInput);
  };
  const showAll = () => {
    useChartEventSearchStore.getState().stop(documentId);
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
    filters({ scrollTop: 0 });
  };
  const clipboardCount = useChartEventsStore((s) => s.clipboardCount);
  const copyEvents = async (targets: SavedChartEvent[]) => {
    if (!targets.length) return;
    try {
      // The copy carries the events' notes, so save any typing first.
      await Promise.all(targets.map((row) => useEventNotesStore.getState().flush(eventNoteKey(noteTarget(view.recordId, row)))));
      const result = await executeWorkspaceContextMenuAction("workspace.copy_event", { documentId, eventIds: targets.map((row) => row.id) });
      useChartEventsStore.getState().setClipboardCount(Number(result.clipboardCount ?? targets.length));
      useChartEventsStore.getState().patch(documentId, { error: null });
    } catch (error) {
      console.error("[chart-events-copy]", error);
      useChartEventsStore.getState().patch(documentId, { error: "chartEvents.copyError" });
    }
  };
  const pasteEvents = () => { if (clipboardCount > 0 && !pending) void pasteChartEvents(documentId); };
  const pasteLabel = clipboardCount > 1 ? t("chartEvents.pasteCount", { count: clipboardCount }) : t("chartEvents.paste");
  const addReferences = async (charts: { source: string; chartId: string }[]) => {
    try {
      await useChartEventsStore.getState().addReferences(documentId, charts.map(({ source, chartId }) => ({ source, chartId })));
    } catch (error) {
      console.error("[chart-events-add-references]", error);
      useChartEventsStore.getState().patch(documentId, { error: "chartEvents.addReferencesError" });
    }
  };
  const confirmRemove = (targets: SavedChartEvent[]) => {
    if (!targets.length) return;
    deleteFocusIdRef.current = targets[0].id;
    filters({ error: null });
    setDeleting(targets);
  };
  const removeDeleting = async () => {
    if (!deleting || pending) return;
    if (deleting.length === 1) { void changeEvent(deleting[0], true); return; }
    setPending(true);
    try {
      await useChartEventsStore.getState().removeEvents(documentId, deleting.map((row) => row.id));
      setDeleting(null);
      selectSurvivor(deleting.map((row) => row.id));
    } catch (error) {
      console.error("[chart-events-remove]", error);
      useChartEventsStore.getState().patch(documentId, { error: "chartEvents.changeError" });
    } finally { setPending(false); }
  };
  const bulkTagState = (tag: EventTag): EventTagState => {
    const count = selectedRows.filter((row) => row.tags?.some((item) => item.id === tag.id)).length;
    return count === 0 ? "none" : count === selectedRows.length ? "all" : "some";
  };
  const bulkTag = async (edit: { add?: string[]; remove?: string[]; name?: string }) => {
    if (bulkTagPending) return false;
    setBulkTagPending(true); setBulkTagError(false);
    try {
      await useChartEventsStore.getState().editTags(documentId, selectedIds, edit);
      return true;
    } catch { setBulkTagError(true); return false; }
    finally { setBulkTagPending(false); }
  };
  /** List keys from a focused row, or from the list itself (`row` null) after a blank-space click. */
  const listKeyDown = (event: React.KeyboardEvent<HTMLElement>, row: SavedChartEvent | null) => {
    if ((event.target as HTMLElement).closest(EDITABLE_TARGET)) return;
    const key = event.key;
    const consume = () => { event.preventDefault(); event.stopPropagation(); };
    if ((event.metaKey || event.ctrlKey) && key.toLowerCase() === "a") {
      consume();
      select(selectAll(order, row?.id ?? current.anchor));
      return;
    }
    if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && (key.toLowerCase() === "c" || key.toLowerCase() === "v")) {
      consume();
      if (key.toLowerCase() === "v") pasteEvents();
      else if (!event.repeat) void copyEvents(selectedRows.length ? selectedRows : row ? [row] : []);
      return;
    }
    if (key === "Escape" && selectedIds.length) {
      consume();
      selectOne(null);
      return;
    }
    const move = listMoveForKey(key);
    if (move && !event.altKey && !event.metaKey && !event.ctrlKey) {
      consume();
      const index = row ? order.indexOf(row.id) : -1;
      const target = moveIndex(order.length, index, move,
        { viewport: scrollerRef.current?.clientHeight ?? 0, topOf: virtual.offsetOf });
      if (target < 0) return;
      // Shift extends from the anchor, or from the focused row when nothing is anchored.
      const base = current.anchor || !row ? current : { ids: current.ids, anchor: row.id };
      select(keyboardSelection(order, base, order[target], event.shiftKey));
      focusRow(order[target], target);
      return;
    }
    if (!row) return;
    if (key === "Enter" && event.target === event.currentTarget && !event.repeat) {
      consume();
      void openEvent(row);
      return;
    }
    if (key !== "Backspace" && key !== "Delete" || event.repeat || pending || deleting || !selectedSet.has(row.id)) return;
    consume();
    confirmRemove(many ? selectedRows : [row]);
  };

  return (
    <>
    <ContextMenu onOpenChange={(open) => { if (!open) { setSelected(null); setSelectedTag(null); } }}>
    <ContextMenuTrigger render={<div className="relative h-full min-h-0" data-aries-chart-events-drop={documentId} />}>
    <RetainedPaneShell title={t("chartEvents.title")} sourceName={view.sourceName}
      closeLabel={t("chartEvents.close")} onClose={close} closeAppearance="list" headerDensity="compact">
      <div className={`flex min-h-0 flex-1 flex-col ${search.open ? "overflow-y-auto" : ""}`}>
      <div className={LIST_PANE_CLASSES.compactHeader}>
        <Input value={view.query} placeholder={t("chartEvents.search")} aria-label={t("chartEvents.search")}
          onChange={(event) => {
            const cache = useChartEventsStore.getState();
            cache.patch(documentId, { query: event.target.value });
          }} />
        <div className={LIST_PANE_CLASSES.controlRow}>
          <Button type="button" {...LIST_BUTTON_PROPS.command} aria-expanded={view.libraryOpen} aria-controls={libraryDrawerId}
            onClick={() => filters({ libraryOpen: !view.libraryOpen })}>
            <Library aria-hidden="true" />{t("chartEvents.library")}
          </Button>
          <Button type="button" {...LIST_BUTTON_PROPS.command}
            variant={view.tagIds.length || view.untagged ? "default" : LIST_BUTTON_PROPS.command.variant}
            aria-expanded={view.tagsOpen} aria-controls={tagDrawerId}
            aria-pressed={view.tagIds.length > 0 || view.untagged}
            onClick={() => filters({ tagsOpen: !view.tagsOpen })}>{t("chartEvents.tags")}</Button>
          <Button type="button" {...LIST_BUTTON_PROPS.command}
            variant={search.active ? "default" : LIST_BUTTON_PROPS.command.variant}
            aria-expanded={search.open} aria-controls={searchDrawerId} aria-pressed={search.active}
            onClick={() => useChartEventSearchStore.getState().patch(documentId, { open: !search.open })}>
            <Search aria-hidden="true" />{t("picker.search")}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="icon-xs"
              aria-label={t("chartEvents.sort")} title={t("chartEvents.sort")} />}>
              <ArrowDownWideNarrow aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              <DropdownMenuRadioGroup value={view.sort}>
                {(["date", "added"] as const).map((sort) => <DropdownMenuRadioItem key={sort} value={sort} closeOnClick
                  onClick={() => useChartEventsStore.getState().sort(documentId, sort, view.descending)}>
                  {t(sort === "date" ? "chartEvents.date" : "chartEvents.dateAdded")}
                </DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuRadioGroup value={view.descending ? "newest" : "oldest"}>
                {([false, true] as const).map((descending) => <DropdownMenuRadioItem key={String(descending)}
                  value={descending ? "newest" : "oldest"} closeOnClick
                  onClick={() => useChartEventsStore.getState().sort(documentId, view.sort, descending)}>
                  {t(descending ? "chartEvents.newestFirst" : "chartEvents.oldestFirst")}
                </DropdownMenuRadioItem>)}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <Button type="button" variant="ghost" size="icon-xs" className="ml-auto"
            aria-label={t("chartEvents.save")} title={t("chartEvents.save")}
            onClick={() => useWorkspaceStore.getState().requestChartEditor({ documentId, intent: "new-event" })}>
            <Plus aria-hidden="true" />
          </Button>
        </div>
        {renamingTag ? (
          <form className={LIST_PANE_CLASSES.controlRow} onSubmit={(event) => {
            event.preventDefault();
            if (renamingTag) void changeTag(false);
          }}>
            <Input autoFocus value={name} aria-label={t(renamingTag ? "chartEvents.tags" : "chartEvents.name")}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Escape") { setRenaming(null); setRenamingTag(null); } }} />
            <Button {...LIST_BUTTON_PROPS.command} type="submit" disabled={pending || !name.trim()}>{t("chartEvents.rename")}</Button>
            <Button {...LIST_BUTTON_PROPS.command} type="button" onClick={() => { setRenaming(null); setRenamingTag(null); }}>{t("chartEvents.cancel")}</Button>
          </form>
        ) : null}
      </div>
      <div id={searchDrawerId} className="shrink-0">
        <ChartEventSearchControls documentId={documentId} onSearch={runSearch} onShowAll={showAll} />
      </div>
      {view.error ? <div role="alert" className={LIST_PANE_CLASSES.error}>{t(view.error)}</div> : null}
      {search.open && !search.catalog && search.error ? <div role="alert" className={LIST_PANE_CLASSES.error}>
        {t("picker.searchFailed")}
      </div> : null}
      {search.active ? <div role="status" className="flex flex-wrap gap-[var(--aries-control-gap)] px-[var(--aries-pane-header-padding-x)] py-[var(--aries-control-gap-compact)] aries-list-secondary-text">
        {search.error ? <span>{t("picker.searchFailed")}</span>
          : !search.done ? <span>{t("picker.searching")}</span> : null}
        {search.ready && (search.offset > 0 || search.done) ? <span>{t("chartEvents.searchSummary", {
          matches: search.rows.length, scanned: search.offset, total: search.total,
        })}</span> : null}
        {search.errors ? <span>{t("picker.skippedSuffix", { errors: search.errors })}</span> : null}
      </div> : null}
      <ResizablePanelGroup direction="vertical" id="aries.chart-events-tags-vs-results"
        className={search.open ? "min-h-[16rem] min-w-0 flex-1" : "min-h-0 min-w-0"}
        style={search.open ? { height: "auto" } : undefined}>
        {view.libraryOpen ? <>
          <ResizablePanel id="event-library" order={0} defaultSize={45} minSize={20} className="min-h-0 min-w-0">
            <div id={libraryDrawerId} role="group" aria-label={t("chartEvents.library")} className="flex h-full min-h-0 flex-col">
              <ChartEventsLibrary query={view.libraryQuery} collection={view.libraryCollection} onAdd={addReferences}
                tagFilter={libraryTagFilter}
                onQuery={(libraryQuery) => filters({ libraryQuery })}
                onCollection={(libraryCollection) => filters({ libraryCollection })}
                onTagFilter={(filter) => filters({ libraryTagIds: filter.tagIds, libraryTagMatch: filter.match, libraryUntagged: filter.untagged })} />
              <DrawerCloseBar onClose={() => filters({ libraryOpen: false })} />
            </div>
          </ResizablePanel>
          <ResizableHandle aria-label={t("chartEvents.library")} />
        </> : null}
        {view.tagsOpen ? <>
          <ResizablePanel ref={tagFitPanelRef} id="event-tags" order={1} defaultSize={40}
            minSize={tagFitMinSize ?? 10} maxSize={tagFitMaxSize} className="min-h-0 min-w-0">
            <div className="flex h-full min-h-0 flex-col">
            <div className="aries-list-scroller min-h-0 flex-1 overflow-auto">
            <div ref={tagFitContentRef} id={tagDrawerId} role="group" aria-label={t("chartEvents.tags")}
              className="px-[var(--aries-pane-header-padding-x)] py-[var(--aries-pane-header-padding-y)]">
              <Input value={view.tagQuery} placeholder={t("chartEvents.findTag")} aria-label={t("chartEvents.findTag")}
                onChange={(event) => filters({ tagQuery: event.target.value })} />
              <div className="mt-[var(--aries-control-gap)] flex flex-wrap gap-[var(--aries-control-gap)]" aria-label={t("chartEvents.tags")}>
                <EventTagPill active={!view.tagIds.length && !view.untagged}
                  onClick={() => filters({ tagIds: [], untagged: false })}>{t("chartEvents.all")}</EventTagPill>
                {visibleTags.map((tag) => (
                  <EventTagPill key={tag.id} data-event-tag={tag.id} active={view.tagIds.includes(tag.id)}
                    onContextMenu={() => setTagContext(tag)}
                    onClick={() => filters({ untagged: false, tagIds: view.tagIds.includes(tag.id)
                      ? view.tagIds.filter((id) => id !== tag.id) : [...view.tagIds, tag.id] })}>{tag.name}</EventTagPill>
                ))}
                <EventTagPill active={view.untagged} onClick={() => filters({ untagged: !view.untagged, tagIds: [] })}>
                  {t("chartEvents.untagged")}
                </EventTagPill>
                {view.tagIds.length > 1 ? <ListSegmentedControl label={t("chartEvents.match")}
                  options={[{ value: "any", label: t("chartEvents.any") }, { value: "all", label: t("chartEvents.all") }]}
                  value={view.tagMatch} onChange={(tagMatch) => filters({ tagMatch })} /> : null}
              </div>
            </div>
            </div>
            <DrawerCloseBar ref={tagFitFooterRef} onClose={() => filters({ tagsOpen: false })} />
            </div>
          </ResizablePanel>
          <ResizableHandle aria-label={t("chartEvents.tags")} {...tagFitHandleProps} />
        </> : null}
        <ResizablePanel id="event-results" order={2} minSize={tagFitResultsMinSize ?? 20} className="relative flex min-h-0 min-w-0 flex-col">
          {/* The list where the chart lands: a soft wash inside a quiet outline while a chart is over the pane. */}
          <div ref={dropWashRef} aria-hidden="true" style={{ opacity: 0 }}
            className="pointer-events-none absolute inset-1 z-50 rounded-[var(--morinus-row-radius)] border border-primary/40 bg-primary/10 transition-opacity duration-75 ease-out" />
          <div ref={scrollerRef} tabIndex={-1} data-aries-chart-events-list="" className={`${LIST_PANE_CLASSES.scroller} aries-list-scroller--native outline-none [container-type:inline-size]`}
            onClick={clearOnBlankClick} onKeyDown={(event) => { if (event.target === event.currentTarget) listKeyDown(event, null); }}
            // The Edit menu's Copy and Paste reach the list as clipboard events; text fields keep their own.
            onCopy={(event) => {
              if ((event.target as HTMLElement).closest(EDITABLE_TARGET) || !selectedRows.length) return;
              event.preventDefault(); void copyEvents(selectedRows);
            }}
            onPaste={(event) => {
              if ((event.target as HTMLElement).closest(EDITABLE_TARGET) || !clipboardCount) return;
              event.preventDefault(); pasteEvents();
            }}>
              <SidebarListTable profile="directions-titled" aria-busy={view.loading || search.loading || pending}>
                <SidebarListBody data-rendered-row-count={visibleRows.length} data-total-row-count={filtered.length}>
                  {virtual.before > 0 ? <SidebarListSpacerRow colSpan={3} height={virtual.before} /> : null}
                  {visibleRows.map((row, index) => (
                    <ChartEventRow key={keys[index]} row={row} documentId={documentId} recordId={view.recordId}
                      catalog={catalog} look={look} selected={selectedSet.has(row.id)}
                      revealEmptyNote={selectedRows.length === 1 && selectedSet.has(row.id)}
                      noteExpanded={editingNote === row.id}
                      renaming={renamingId === row.id} renameText={renamingId === row.id ? name : ""}
                      pending={pending} dragOpacity={rowDrag.draggingIds?.has(row.id) ? rowDrag.rowsDim : undefined}
                      measureRef={virtual.measureRef} actions={rowActions} />
                  ))}
                  {virtual.after > 0 ? <SidebarListSpacerRow colSpan={3} height={virtual.after} /> : null}
                  {filtered.length === 0 ? <SidebarListRow><SidebarListCell colSpan={3} className="whitespace-normal [overflow-wrap:anywhere]">
                    {search.active ? (search.error ? t("picker.searchFailed") : !search.done ? t("picker.searching") : t("chartEvents.noMatches"))
                      : (view.loading || view.rows.length < view.total) ? t("chartEvents.loading") : filtering ? t("chartEvents.noMatches") : t("chartEvents.empty")}
                  </SidebarListCell></SidebarListRow> : null}
                </SidebarListBody>
              </SidebarListTable>
          </div>
        </ResizablePanel>
      </ResizablePanelGroup>
      {many ? <div role="toolbar" aria-label={t("chartEvents.selectedCount", { count: selectedRows.length })}
        className={`${LIST_PANE_CLASSES.controlRow} shrink-0 border-t border-border px-[var(--aries-pane-header-padding-x)] py-[var(--aries-pane-header-padding-y)]`}>
        <span className="aries-list-secondary-text tabular-nums">{t("chartEvents.selectedCount", { count: selectedRows.length })}</span>
        <EventTagPopover open={bulkTagOpen} anchor={bulkTagAnchor} onOpenChange={(open) => {
          setBulkTagFor(open ? selection : null);
          if (!open) setBulkTagError(false);
        }} trigger={<Popover.Trigger ref={setBulkTagAnchor} render={<Button type="button" {...LIST_BUTTON_PROPS.command} />}>
          <Tag aria-hidden="true" />{t("chartEvents.tags")}
        </Popover.Trigger>}>
          <EventTagPickerBody catalog={catalog} pending={bulkTagPending} error={bulkTagError} stateOf={bulkTagState}
            onToggle={(tag, state) => void bulkTag(state === "all" ? { remove: [tag.id] } : { add: [tag.id] })}
            onCreate={(name) => bulkTag({ name })} />
        </EventTagPopover>
        <Button type="button" variant="ghost" size="icon-xs" className="ml-auto" disabled={pending}
          aria-label={t("chartEvents.removeSelected")} title={t("chartEvents.removeSelected")}
          onClick={() => confirmRemove(selectedRows)}><Trash2 aria-hidden="true" /></Button>
        <Button type="button" variant="ghost" size="icon-xs"
          aria-label={t("chartEvents.clearSelection")} title={t("chartEvents.clearSelection")}
          onClick={clearSelection}><X aria-hidden="true" /></Button>
      </div> : null}
      </div>
    </RetainedPaneShell>
    {/* A chart dragged in from the sidebar: a soft wash over the pane inside a quiet outline. */}
    <span ref={dropStatusRef} role="status" className="sr-only" />
    </ContextMenuTrigger>
        <ContextMenuContent>
          {selectedTag ? <>
            <ContextMenuItem disabled={pending} onClick={() => {
              setRenaming(null); setRenamingTag(selectedTag); setName(selectedTag.name);
            }}>{t("chartEvents.rename")}</ContextMenuItem>
            <ContextMenuItem disabled={pending} onClick={() => void changeTag(true)}>{t("chartEvents.deleteTag")}</ContextMenuItem>
          </> : selected && many && selectedSet.has(selected.id) ? <>
            {/* Let the menu close and restore focus before the bar's tag picker opens. */}
            <ContextMenuItem disabled={pending} onClick={() => { window.setTimeout(() => setBulkTagFor(selection), 0); }}>{t("chartEvents.tags")}</ContextMenuItem>
            <ContextMenuItem disabled={pending} onClick={() => void copyEvents(selectedRows)}>{t("chartEvents.copyCount", { count: selectedRows.length })}</ContextMenuItem>
            {clipboardCount ? <ContextMenuItem disabled={pending} onClick={pasteEvents}>{pasteLabel}</ContextMenuItem> : null}
            <ContextMenuSeparator />
            <ContextMenuItem disabled={pending} onClick={() => confirmRemove(selectedRows)}>{t("chartEvents.removeSelected")}</ContextMenuItem>
          </> : <>
          <ContextMenuItem disabled={!selected || pending || selected.missing} onClick={() => { if (selected) void openEvent(selected); }}>{t("chartEvents.open")}</ContextMenuItem>
          {selected?.reference ? null : <ContextMenuItem disabled={!selected || pending} onClick={() => { if (selected) void openEvent(selected, true); }}>{t("chartEvents.edit")}</ContextMenuItem>}
          <ContextMenuItem disabled={!selected || pending} onClick={() => { if (selected) onNoteEditing(selected.id, true); }}>{t("notes.title")}</ContextMenuItem>
          <ContextMenuItem disabled={!selected || pending} onClick={() => {
            if (selected) { setRenamingTag(null); setRenaming(selected); setName(selected.name); }
          }}>{t("chartEvents.rename")}</ContextMenuItem>
          <ContextMenuItem disabled={!selected || pending} onClick={() => { if (selected) void copyEvents([selected]); }}>{t("chartEvents.copy")}</ContextMenuItem>
          {clipboardCount ? <ContextMenuItem disabled={pending} onClick={pasteEvents}>{pasteLabel}</ContextMenuItem> : null}
          <ContextMenuSeparator />
          <ContextMenuItem disabled={!selected || pending} onClick={() => { if (selected) confirmRemove([selected]); }}>{t("chartEvents.remove")}</ContextMenuItem>
          </>}
        </ContextMenuContent>
      </ContextMenu>
      {rowDrag.layer}
      {tunerOpen ? <><EventDragGhostTuner /><EventRowLookTuner /></> : null}
      <ChartEventRemoveDialog targets={deleting} pending={pending} error={view.error}
        onCancel={() => setDeleting(null)} onConfirm={() => void removeDeleting()} finalFocus={() => {
          const scroller = scrollerRef.current;
          const id = deleteFocusIdRef.current;
          return (scroller && id ? eventRowParts(scroller, id)[0] : null) ?? scroller ?? true;
        }} />
    </>
  );
}

/** An event's rendered table rows: its main row first, then its note row. */
function eventRowParts(scroller: HTMLElement, id: string) {
  return Array.from(scroller.querySelectorAll<HTMLElement>(`[data-event-row="${CSS.escape(id)}"]`));
}

/** Scroll the least distance that shows the whole event, its top first when it is taller than the list. */
function revealEventRows(scroller: HTMLElement, parts: HTMLElement[]) {
  if (!parts.length) return;
  const viewTop = scroller.getBoundingClientRect().top + scroller.clientTop;
  const top = parts[0].getBoundingClientRect().top - viewTop;
  const bottom = parts[parts.length - 1].getBoundingClientRect().bottom - viewTop;
  if (top < 0) scroller.scrollTop += top;
  else if (bottom > scroller.clientHeight) scroller.scrollTop += Math.min(top, bottom - scroller.clientHeight);
}

/** The landed-row light (globals.css `aries-event-landed`), as long as the chart tab's. */
const EVENT_LANDED_MS = 420;

/** How long a revealed row is kept in view while a just-opened list settles. */
const REVEAL_SETTLE_MS = 600;

/** Holds the latest handlers behind methods whose identity never changes. */
class StableActions<T extends Record<string, (...args: never[]) => unknown>> {
  private handlers: T;
  readonly actions: T;
  constructor(handlers: T) {
    this.handlers = handlers;
    this.actions = Object.fromEntries(Object.keys(handlers).map((key) => [key,
      (...args: never[]) => this.handlers[key](...args)])) as T;
  }
  update(handlers: T) { this.handlers = handlers; }
}

/**
 * Handlers with a fixed identity for memoized rows: each method calls the
 * latest handler passed on the last render, so rows never re-render for it.
 */
function useStableActions<T extends Record<string, (...args: never[]) => unknown>>(handlers: T): T {
  const [box] = React.useState(() => new StableActions(handlers));
  React.useLayoutEffect(() => { box.update(handlers); });
  return box.actions;
}
