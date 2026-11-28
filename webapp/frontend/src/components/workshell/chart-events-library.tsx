// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n/i18n";
import type { ChartPickerRow } from "@/lib/daemon/client";
import { getCachedChartPickerRows, loadChartPickerRows, shouldRefreshChartPickerRows, subscribeChartPickerRows,
  CHART_PICKER_ROWS_REFRESH_MIN_INTERVAL_MS } from "@/lib/chart-picker/rows-cache";
import { matchesTagFilter, type TagFilter } from "@/lib/tags";
import { useChartEventsStore } from "@/stores/chart-events-store";
import { LibraryTagNames, LibraryTagsButton, TagFilterMenu, useLiveLibraryRows } from "./library-tags";
import { LIST_BUTTON_PROPS, LIST_PANE_CLASSES, LIST_ROW_CLASSES, useListRowHeight } from "@/lib/list-tokens";
import { EMPTY_LIST_SELECTION, clickSelection, hasSelectionModifier, keyboardSelection, listMoveForKey, moveIndex,
  selectAll, visibleSelection, type ListSelection } from "@/lib/list-selection";
import { perfNow, recordChartPerf } from "@/lib/chart/perf";
import { buildStableRowKeys } from "./stitched-list-harness";
import { SidebarListTable, SidebarListBody, SidebarListRow, SidebarListCell, SidebarListDateCell,
  SidebarListTimeCell, SidebarListSpacerRow } from "./sidebar-list-table";

const ALL = "";

/** Library charts to add to Events as references: the Open chart rows, as a retained sidebar list. */
export function ChartEventsLibrary({ query, collection, tagFilter, onQuery, onCollection, onTagFilter, onAdd }: {
  query: string;
  collection: string;
  tagFilter: TagFilter;
  onQuery: (query: string) => void;
  onCollection: (collection: string) => void;
  onTagFilter: (filter: TagFilter) => void;
  onAdd: (rows: ChartPickerRow[]) => Promise<void>;
}) {
  const t = useT();
  const [sourceRows, setRows] = React.useState<ChartPickerRow[]>(() => getCachedChartPickerRows()?.rows ?? []);
  const rows = useLiveLibraryRows(sourceRows);
  const [tagsOpen, setTagsOpen] = React.useState(false);
  // Any cache replacement (a tag edit here or in Open chart, a refresh) swaps rows in place.
  React.useEffect(() => subscribeChartPickerRows((payload) => {
    useChartEventsStore.getState().applyTagCatalog(payload.tagCatalog ?? [], payload.catalogVersion);
    setRows(payload.rows);
  }), []);
  const [loaded, setLoaded] = React.useState(() => Boolean(getCachedChartPickerRows()));
  const [selection, setSelection] = React.useState<ListSelection>(EMPTY_LIST_SELECTION);
  const [adding, setAdding] = React.useState(false);
  const openedAt = React.useRef(perfNow());
  React.useEffect(() => {
    // Cached rows paint at once; a stale cache refreshes quietly in place.
    if (loaded && !shouldRefreshChartPickerRows(CHART_PICKER_ROWS_REFRESH_MIN_INTERVAL_MS)) return;
    let live = true;
    void loadChartPickerRows(loaded).then((payload) => {
      if (!live) return;
      useChartEventsStore.getState().applyTagCatalog(payload.tagCatalog ?? [], payload.catalogVersion);
      setRows(payload.rows); setLoaded(true);
    }).catch((error) => { console.error("[chart-events-library]", error); if (live) setLoaded(true); });
    return () => { live = false; };
  }, [loaded]);
  React.useEffect(() => {
    if (!loaded) return;
    const frame = requestAnimationFrame(() => recordChartPerf("chart-events-library-paint", {
      rowCount: rows.length, openToPaintMs: perfNow() - openedAt.current,
    }));
    return () => cancelAnimationFrame(frame);
  // Only the first useful paint is measured.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);

  const collections = React.useMemo(() => Array.from(new Set(rows.map((row) => row.collection))).sort(
    (a, b) => a.localeCompare(b)), [rows]);
  const deferredQuery = React.useDeferredValue(query);
  const visible = React.useMemo(() => {
    const needle = deferredQuery.trim().toLocaleLowerCase();
    return rows.filter((row) => row.chartId && (!collection || row.collection === collection)
      && matchesTagFilter(row.tags ?? [], tagFilter)
      && (!needle || [row.name, row.place, ...(row.tags ?? []).map((tag) => tag.name)]
        .some((text) => text.toLocaleLowerCase().includes(needle))))
      // Recently opened charts first, as Open chart ranks them.
      .sort((a, b) => a.recentRank - b.recentRank || a.name.localeCompare(b.name));
  }, [rows, collection, deferredQuery, tagFilter]);
  const order = React.useMemo(() => visible.map((row) => row.key), [visible]);
  const selectedIds = React.useMemo(() => visibleSelection(order, selection.ids), [order, selection.ids]);
  const selectedSet = React.useMemo(() => new Set(selectedIds), [selectedIds]);

  const add = async (targets: ChartPickerRow[]) => {
    if (!targets.length || adding) return;
    setAdding(true);
    try { await onAdd(targets); setSelection(EMPTY_LIST_SELECTION); }
    finally { setAdding(false); }
  };
  const selectedRows = React.useMemo(() => visible.filter((row) => selectedSet.has(row.key)), [visible, selectedSet]);
  const addSelected = () => void add(selectedRows);

  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const rowHeight = useListRowHeight("symbolic");
  const virtual = useMeasuredWindow(scrollerRef, visible, rowHeight);
  const rendered = visible.slice(virtual.start, virtual.end);
  const keys = buildStableRowKeys(rendered, (row) => row.key);

  const focusRow = (index: number) => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const top = virtual.offsetOf(index);
    if (top < scroller.scrollTop || top + rowHeight > scroller.scrollTop + scroller.clientHeight) {
      scroller.scrollTop = Math.max(0, top - scroller.clientHeight / 3);
    }
    requestAnimationFrame(() => scroller.querySelector<HTMLElement>(`[data-library-row="${CSS.escape(order[index])}"]`)
      ?.focus({ preventScroll: true }));
  };
  const keyDown = (event: React.KeyboardEvent<HTMLElement>, key: string | null) => {
    if (event.target instanceof HTMLInputElement) return;
    const consume = () => { event.preventDefault(); event.stopPropagation(); };
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "a") { consume(); setSelection(selectAll(order, key)); return; }
    if (event.key === "Escape" && selectedIds.length) { consume(); setSelection(EMPTY_LIST_SELECTION); return; }
    if (event.key === "Enter" && selectedIds.length && !event.repeat) { consume(); addSelected(); return; }
    const move = listMoveForKey(event.key);
    if (!move || event.altKey || event.metaKey || event.ctrlKey) return;
    consume();
    const target = moveIndex(order.length, key ? order.indexOf(key) : -1, move,
      { viewport: scrollerRef.current?.clientHeight ?? 0, topOf: virtual.offsetOf });
    if (target < 0) return;
    const base = selection.anchor || !key ? selection : { ids: selection.ids, anchor: key };
    setSelection(keyboardSelection(order, base, order[target], event.shiftKey));
    focusRow(target);
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className={`${LIST_PANE_CLASSES.controlRow} shrink-0 px-[var(--aries-pane-header-padding-x)] py-[var(--aries-pane-header-padding-y)]`}>
        <Input className="min-w-0 flex-1" value={query} placeholder={t("picker.quickFilter")} aria-label={t("picker.quickFilter")}
          onChange={(event) => onQuery(event.target.value)} onKeyDown={(event) => {
            if (event.key === "ArrowDown" && order.length) { event.preventDefault(); setSelection(keyboardSelection(order, selection, order[0], false)); focusRow(0); }
          }} />
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button type="button" {...LIST_BUTTON_PROPS.command} />}>
            {t("picker.collectionFilter")}: {collection || t("picker.allCollections")}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuRadioGroup value={collection}>
              {[ALL, ...collections].map((name) => <DropdownMenuRadioItem key={name || "all"} value={name} closeOnClick
                onClick={() => onCollection(name)}>{name || t("picker.allCollections")}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <TagFilterMenu rows={rows} value={tagFilter} onChange={onTagFilter} />
      </div>
      <div ref={scrollerRef} tabIndex={-1} className={`${LIST_PANE_CLASSES.scroller} outline-none`}
        onKeyDown={(event) => { if (event.target === event.currentTarget) keyDown(event, null); }}>
        <SidebarListTable profile="directions-titled" aria-label={t("chartEvents.library")} aria-multiselectable aria-busy={!loaded || adding}>
          <SidebarListBody>
            {virtual.before > 0 ? <SidebarListSpacerRow colSpan={3} height={virtual.before} /> : null}
            {rendered.map((row, index) => (
              <SidebarListRow key={keys[index]} data-library-row={row.key} tabIndex={-1} aria-selected={selectedSet.has(row.key)}
                data-state={selectedSet.has(row.key) ? "selected" : undefined}
                className={`${LIST_ROW_CLASSES.hover} aries-desktop-focus`}
                onMouseDown={(event) => { if (event.shiftKey) event.preventDefault(); }}
                onClick={(event) => { setSelection(clickSelection(order, selection, row.key, event)); event.currentTarget.focus({ preventScroll: true }); }}
                onDoubleClick={(event) => { if (!hasSelectionModifier(event)) void add([row]); }}
                onKeyDown={(event) => keyDown(event, row.key)}>
                <SidebarListCell className="whitespace-normal [overflow-wrap:anywhere]">{row.name}<LibraryTagNames tags={row.tags} /></SidebarListCell>
                <SidebarListDateCell>{row.date}</SidebarListDateCell>
                <SidebarListTimeCell>{row.time.slice(0, 5)}</SidebarListTimeCell>
              </SidebarListRow>
            ))}
            {virtual.after > 0 ? <SidebarListSpacerRow colSpan={3} height={virtual.after} /> : null}
            {!visible.length ? <SidebarListRow><SidebarListCell colSpan={3} className="whitespace-normal">
              {t(loaded ? "picker.noChartsFound" : "picker.loadingCharts")}
            </SidebarListCell></SidebarListRow> : null}
          </SidebarListBody>
        </SidebarListTable>
      </div>
      {selectedIds.length ? <div className={`${LIST_PANE_CLASSES.controlRow} shrink-0 border-t border-border px-[var(--aries-pane-header-padding-x)] py-[var(--aries-pane-header-padding-y)]`}>
        <span className="aries-list-secondary-text tabular-nums">{t("chartEvents.selectedCount", { count: selectedIds.length })}</span>
        <LibraryTagsButton rows={selectedRows} open={tagsOpen} onOpenChange={setTagsOpen} />
        <Button type="button" {...LIST_BUTTON_PROPS.command} className="ml-auto" disabled={adding} onClick={addSelected}>
          {t("chartEvents.addReferences")}
        </Button>
      </div> : null}
    </div>
  );
}

/** Visible rows plus 16 overscan, from measured native row heights (names may wrap). */
function useMeasuredWindow(scroller: React.RefObject<HTMLDivElement | null>, rows: ChartPickerRow[], estimate: number) {
  const [scrollTop, setScrollTop] = React.useState(0);
  const [viewport, setViewport] = React.useState(400);
  const [heights, setHeights] = React.useState<Record<string, number>>({});
  React.useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    const read = () => { frame = 0; setScrollTop(el.scrollTop); setViewport(el.clientHeight); };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(read); };
    read();
    el.addEventListener("scroll", schedule, { passive: true });
    const observer = new ResizeObserver(() => { setHeights({}); schedule(); });
    observer.observe(el);
    return () => { el.removeEventListener("scroll", schedule); observer.disconnect(); if (frame) cancelAnimationFrame(frame); };
  }, [scroller]);
  const offsets = React.useMemo(() => {
    const result = [0];
    for (const row of rows) result.push(result[result.length - 1] + (heights[row.key] ?? estimate));
    return result;
  }, [rows, heights, estimate]);
  let first = 0;
  while (first < rows.length && offsets[first + 1] < scrollTop) first++;
  const start = Math.max(0, first - 16);
  let end = first;
  while (end < rows.length && offsets[end] < scrollTop + viewport) end++;
  end = Math.min(rows.length, end + 16);
  React.useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const nodes = Array.from(el.querySelectorAll<HTMLElement>("[data-library-row]"));
    const measure = () => {
      const next: Record<string, number> = {};
      let changed = false;
      for (const node of nodes) {
        const height = node.getBoundingClientRect().height;
        const key = node.dataset.libraryRow!;
        if (height > 0 && heights[key] !== height) { next[key] = height; changed = true; }
      }
      if (changed) setHeights((current) => ({ ...current, ...next }));
    };
    const observer = new ResizeObserver(measure);
    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [scroller, start, end, rows, heights]);
  const offsetOf = React.useCallback((index: number) => offsets[index] ?? 0, [offsets]);
  return { start, end, offsetOf, before: offsets[start], after: offsets[rows.length] - offsets[end] };
}
