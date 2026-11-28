// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import type { GenericTableColumn, GenericTableRow, InspectorSpeculumPrecision } from "@/lib/daemon/client";
import { SYMBOL_FONT_CSS } from "@/lib/chart/symbol-font";
import { paneContentSignature } from "@/lib/table/pane-content-signature";
import { columnReserves, type ReserveForm } from "@/lib/table/pane-reserve";
import { usePaneScrolledFlag } from "@/lib/table/use-pane-scrolled-flag";
import { LIST_ROW_CLASSES } from "@/lib/list-tokens";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import { cn } from "@/lib/utils";
import { CellView, alignClass } from "./generic-table-view";
import { usePaneCorner } from "./pane-action-rail";
import { tableCellText } from "./table-text-export";

/*
 * The bottom pane uses plain tables at the list text size, which never
 * changes with the pane's width:
 *  - a short table sits centred with comfortable cell padding when its row
 *    of tables fits at that padding (`data-spread`);
 *  - otherwise tables fill the width with the list padding (native auto
 *    layout), sections flow side by side and wrap onto further rows, and
 *    names wrap at spaces;
 *  - a lone table whose rows would scroll continues in equal row blocks
 *    beside the first;
 *  - what is still wider than the pane scrolls sideways.
 * The pane's height is the one the user dragged, never its content's, so
 * nothing in here can resize the chart above it.
 *
 * Each table is measured once per content (its shape, value forms,
 * precision, text size, fonts; never per stepped value) on a copy in an
 * off-screen host: its natural width at both paddings and its row heights.
 * A resize frame only compares those numbers with the observer's size; a
 * React render happens only when a decision (blocks, corner, spread)
 * changes. Columns and rows hold still while values change: each value
 * column holds every width form of its values in one invisible row
 * (pane-reserve.ts), and every row is as tall as the tallest measured.
 */

/** One text table: its rows in groups with the same columns (a group title
 * row and a gap between groups), and an optional title above it. */
export type PaneTable = {
  id: string;
  title?: string;
  columns: readonly GenericTableColumn[];
  groups: readonly { id: string; title?: string; rows: readonly GenericTableRow[] }[];
  showHeader?: boolean;
};

export type PaneTableRenderers = {
  heading?: (column: GenericTableColumn, index: number) => React.ReactNode;
  cell?: (row: GenericTableRow, column: GenericTableColumn, index: number) => React.ReactNode;
  cellTitle?: (row: GenericTableRow, index: number) => string | undefined;
  cellClassName?: (column: GenericTableColumn, index: number) => string | undefined;
  rowClassName?: (row: GenericTableRow) => string | undefined;
};

type Entry =
  | { kind: "row"; key: string; row: GenericTableRow }
  | { kind: "gap"; key: string }
  | { kind: "title"; key: string; title: string };

/** Absent values stay blank. */
const BLANK = new Set(["—", "--"]);

function tableEntries(table: PaneTable): Entry[] {
  const entries: Entry[] = [];
  table.groups.forEach((group, index) => {
    if (index > 0) entries.push({ kind: "gap", key: `gap:${index}:${group.id}` });
    if (group.title && table.groups.length > 1) entries.push({ kind: "title", key: `title:${index}:${group.id}`, title: group.title });
    for (const row of group.rows) entries.push({ kind: "row", key: row.id, row });
  });
  return entries;
}

/** Columns of words (names, formulas) wrap at spaces; numbers, angles and
 * glyphs never do. */
function nameColumns(table: PaneTable): boolean[] {
  return table.columns.map((column, index) => {
    if (column.kind === "glyph") return false;
    let words = false;
    for (const group of table.groups) for (const row of group.rows) {
      const cell = row.cells[index];
      const texts = cell?.runs?.length ? cell.runs.filter((run) => !run.glyph).map((run) => run.text) : cell?.text ? [cell.text] : [];
      for (const text of texts) {
        if (/\d/.test(text)) return false;
        if (/\p{L}/u.test(text)) words = true;
      }
    }
    return words;
  });
}

/** Rows in k blocks, down then across. A cut prefers a group boundary, and
 * no block starts or ends with a gap or a lone group title. */
function splitBlocks(entries: readonly Entry[], k: number): Entry[][] {
  if (k <= 1) return [[...entries]];
  const per = Math.ceil(entries.filter((entry) => entry.kind === "row").length / k);
  const blocks: Entry[][] = [[]];
  let count = 0;
  for (const entry of entries) {
    if (blocks.length < k && ((entry.kind === "gap" && count >= per * 0.75) || (entry.kind === "row" && count >= per))) {
      blocks.push([]);
      count = 0;
    }
    const current = blocks[blocks.length - 1];
    if (entry.kind === "gap" && current.length === 0) continue;
    current.push(entry);
    if (entry.kind === "row") count += 1;
  }
  for (let index = 0; index < blocks.length - 1; index += 1) {
    while (blocks[index].length && blocks[index][blocks[index].length - 1].kind !== "row") {
      const entry = blocks[index].pop()!;
      if (entry.kind !== "gap") blocks[index + 1].unshift(entry);
    }
  }
  return blocks.filter((block) => block.length);
}

/** One table's numbers, measured once per content (without the corner column). */
type Metrics = {
  /** Natural width at the list padding, and at the comfortable padding. */
  natural: number;
  spread: number;
  headH: number;
  rowH: number;
  gapH: number;
  titleRowH: number;
  titleH: number;
  rows: number;
  gaps: number;
  titles: number;
};

/** Row blocks for a lone table: as many as its rows need under the pane's
 * height and its width holds, in equal blocks (24 rows in 7 → 6 blocks of
 * 4), the last with the corner column. */
function blockCount(m: Metrics, width: number, height: number, gap: number, reserve: number): number {
  if (m.natural + reserve > width + 0.5 || m.rowH <= 0) return 1;
  const units = m.rows + (m.gaps * m.gapH + m.titles * m.titleRowH) / m.rowH;
  const visible = Math.max(1, Math.floor((height - m.headH - m.titleH) / m.rowH));
  const want = Math.min(m.rows, Math.ceil(units / visible));
  const fit = Math.floor((width - reserve + gap) / (m.natural + gap));
  const k = Math.max(1, Math.min(want, fit));
  return Math.ceil(m.rows / Math.ceil(m.rows / k));
}

/** The tables on the first flow row at the given widths (as the browser
 * breaks a flex line), the corner column on the last; and that row's width. */
function firstLine(widths: readonly number[], width: number, gap: number, reserve: number): { last: number; used: number } {
  let used = 0;
  let last = 0;
  for (let index = 0; index < widths.length; index += 1) {
    const start = index ? used + gap : 0;
    if (index && start + Math.min(widths[index] + reserve, width) > width) break;
    last = index;
    used = start + Math.min(widths[index], width);
  }
  return { last, used };
}

type Layout = { count: number; corner: number; spread: boolean };
type Snapshot = Layout & { key: object | null; metrics: readonly Metrics[] };

/** The pane's decisions from numbers alone. */
function decideLayout(metrics: readonly Metrics[], width: number, height: number, gap: number, reserve: number): Layout {
  const fill = (count: number) => ({
    count,
    corner: reserve > 0 ? (count > 1 ? 0 : firstLine(metrics.map((m) => m.natural), width, gap, reserve).last) : -1,
    spread: false,
  });
  if (!metrics.length || width <= 0) return fill(1);
  const count = metrics.length === 1 ? blockCount(metrics[0], width, height, gap, reserve) : 1;
  if (count > 1) return fill(count);
  // Centred when every table fits on one row at the comfortable padding and
  // the slack beside the row holds the pane's actions in its corner.
  const used = metrics.reduce((sum, m, index) => sum + m.spread + (index ? gap : 0), 0);
  if (used + 2 * reserve <= width + 0.5) return { count, corner: -1, spread: true };
  return fill(count);
}

function height(element: Element | null | undefined) {
  return element ? element.getBoundingClientRect().height : 0;
}

function measureTable(item: HTMLElement, host: HTMLElement, entries: readonly Entry[]): Metrics {
  const copy = item.cloneNode(true) as HTMLElement;
  copy.removeAttribute("style");
  for (const cell of copy.querySelectorAll(".aries-pane-corner")) cell.remove();
  copy.dataset.paneMeasure = "base";
  host.append(copy);
  const natural = copy.getBoundingClientRect().width;
  let rowH = 0;
  for (const row of copy.querySelectorAll("tr[data-pane-row]")) rowH = Math.max(rowH, height(row));
  const metrics: Metrics = {
    natural,
    spread: natural,
    headH: height(copy.querySelector("thead")),
    rowH,
    gapH: height(copy.querySelector("tr[data-pane-gap]")),
    titleRowH: height(copy.querySelector("tr[data-pane-title]")),
    titleH: height(copy.querySelector(".aries-pane-item-title")),
    rows: entries.filter((entry) => entry.kind === "row").length,
    gaps: entries.filter((entry) => entry.kind === "gap").length,
    titles: entries.filter((entry) => entry.kind === "title").length,
  };
  copy.dataset.paneMeasure = "spread";
  metrics.spread = copy.getBoundingClientRect().width;
  copy.remove();
  return metrics;
}

/** Numbers in (the observer's size), decisions out (`useSyncExternalStore`). */
function createPaneEngine() {
  let snapshot: Snapshot = { key: null, metrics: [], count: 1, corner: 0, spread: false };
  const listeners = new Set<() => void>();
  let key: object | null = null;
  let metrics: Metrics[] = [];
  let reserve = 0;
  let gap = 0;
  let notes = 0;
  let width = 0;
  let paneHeight = 0;
  // The bottom pane's cap (its hidden probe) less the pane's own chrome: the
  // pane is as tall as its content, so blocks are decided against the cap.
  let capHeight = 0;
  let chrome = 0;

  const decide = () => {
    if (!key) return;
    const height = capHeight > 0 ? capHeight - chrome : paneHeight;
    const next = decideLayout(metrics, width, height - notes, gap, reserve);
    if (key === snapshot.key && next.count === snapshot.count && next.corner === snapshot.corner && next.spread === snapshot.spread) return;
    snapshot = { key, metrics, ...next };
    for (const listener of listeners) listener();
  };

  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    getSnapshot: () => snapshot,
    /** The content pass: every table measured once, then one decision. */
    measure(nextKey: object, element: HTMLElement, host: HTMLElement, entries: readonly Entry[][], corner: HTMLElement | null) {
      const items = [...element.querySelectorAll<HTMLElement>(":scope > .aries-pane-flow > .aries-pane-item")];
      metrics = items.map((item, index) => measureTable(item, host, entries[index] ?? []));
      reserve = corner ? corner.getBoundingClientRect().width : 0;
      const flow = element.querySelector(".aries-pane-flow");
      gap = flow ? parseFloat(getComputedStyle(flow).columnGap) || 0 : 0;
      const notesElement = element.querySelector(".aries-pane-notes");
      notes = notesElement ? height(notesElement) + (parseFloat(getComputedStyle(notesElement).marginTop) || 0) : 0;
      const style = getComputedStyle(element);
      width = element.clientWidth - (parseFloat(style.paddingLeft) || 0) - (parseFloat(style.paddingRight) || 0);
      paneHeight = element.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0);
      // Everything in the pane besides the scroller's content box (its border,
      // a controls row, the scroller's padding), plus 1px for rounding, so a
      // full pane's blocks never overflow it by a few pixels into a scroll bar.
      const pane = element.closest<HTMLElement>("[data-bottom-pane]");
      chrome = pane ? Math.ceil(pane.getBoundingClientRect().height - paneHeight) + 1 : 0;
      key = nextKey;
      decide();
    },
    /** The per-frame inputs: observer entries only, never a layout read. */
    attach(element: HTMLElement, probe: HTMLElement, onFonts: () => void) {
      let probeSize = -1;
      const cap = element.closest(".bottom-pane-column")?.querySelector(":scope > [data-bottom-pane-cap]") ?? null;
      const observer = new ResizeObserver((observed) => {
        for (const entry of observed) {
          if (entry.target === cap) {
            capHeight = entry.contentRect.height;
          } else if (entry.target === element) {
            width = entry.contentRect.width;
            paneHeight = entry.contentRect.height;
          } else if (entry.target === probe) {
            // The probe changes size only with the text size or a font.
            const size = entry.contentRect.width;
            if (probeSize >= 0 && Math.abs(size - probeSize) > 0.01) onFonts();
            probeSize = size;
          }
        }
        decide();
      });
      observer.observe(element);
      observer.observe(probe);
      if (cap) observer.observe(cap);
      document.fonts?.addEventListener("loadingdone", onFonts);
      return () => {
        observer.disconnect();
        document.fonts?.removeEventListener("loadingdone", onFonts);
      };
    },
  };
}

/** A note that repeats a cell (an unavailable message) or another note shows once. */
function paneNotes(notes: readonly string[] | undefined, tables: readonly PaneTable[], message?: string): string[] {
  if (!notes?.length) return [];
  const texts = new Set<string>(message ? [message.trim()] : []);
  for (const table of tables) for (const group of table.groups) for (const row of group.rows) {
    for (const cell of row.cells) {
      const text = tableCellText(cell).trim();
      if (text) texts.add(text);
    }
  }
  return [...new Set(notes)].filter((note) => !texts.has(note.trim()));
}

/**
 * The pane's scroller with its text tables, notes or message. The scroller
 * is the size container (`100cqi` is the content width) and the only
 * vertical scroller, so the pane is as tall as its content up to the cap.

/**
 * The pane's scroller with its text tables, notes or message. It fills the
 * pane and is its only scroller.
 */
export function PaneTextFlow({
  tables,
  notes,
  message,
  precision,
  renderers = {},
}: {
  tables: readonly PaneTable[];
  notes?: readonly string[];
  /** An unavailable table's one line, in place of the tables. */
  message?: string;
  precision: InspectorSpeculumPrecision;
  renderers?: PaneTableRenderers;
}) {
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const sentinelRef = React.useRef<HTMLSpanElement>(null);
  usePaneScrolledFlag(scrollerRef, sentinelRef);
  const measureRef = React.useRef<HTMLDivElement>(null);
  const probeRef = React.useRef<HTMLSpanElement>(null);
  const actionsProbeRef = React.useRef<HTMLSpanElement>(null);
  const claim = usePaneCorner();
  const [engine] = React.useState(createPaneEngine);
  const [fonts, setFonts] = React.useState(0);
  const shown = React.useMemo(() => (message ? [] : tables), [message, tables]);
  const entries = React.useMemo(() => shown.map(tableEntries), [shown]);
  const wraps = React.useMemo(() => shown.map(nameColumns), [shown]);
  const reserves = React.useMemo(() => shown.map((table) => columnReserves(table.columns, table.groups)), [shown]);
  const visibleNotes = React.useMemo(() => paneNotes(notes, tables, message), [message, notes, tables]);
  // A new content (tables, columns, rows, a column's longest text, notes,
  // precision, text size, fonts) is a new key and is measured once. A time
  // step changes only the numbers: same key, the cells swap in place.
  const structure = React.useMemo(() => paneContentSignature(shown, visibleNotes, reserves), [reserves, shown, visibleNotes]);
  const contentKey = React.useMemo(() => ({ structure, precision, fonts }), [structure, precision, fonts]);
  const entriesRef = React.useRef(entries);
  const snapshot = React.useSyncExternalStore(engine.subscribe, engine.getSnapshot, engine.getSnapshot);
  const settled = snapshot.key === contentKey;
  const count = settled ? snapshot.count : 1;
  const spread = settled && snapshot.spread;
  // A new content keeps the last corner until it is measured.
  const corner = !claim ? -1 : settled ? snapshot.corner : Math.max(0, Math.min(snapshot.corner, shown.length - 1));

  React.useLayoutEffect(() => {
    if (!scrollerRef.current || !probeRef.current) return;
    return engine.attach(scrollerRef.current, probeRef.current, () => setFonts((value) => value + 1));
  }, [engine]);
  React.useLayoutEffect(() => {
    entriesRef.current = entries;
  });
  React.useLayoutEffect(() => {
    if (!scrollerRef.current || !measureRef.current) return;
    engine.measure(contentKey, scrollerRef.current, measureRef.current, entriesRef.current, actionsProbeRef.current);
  }, [contentKey, engine]);

  // The current row (the Moon's mansion) in view once its table is laid out.
  const currentRowId = shown.flatMap((table) => table.groups.flatMap((group) => group.rows)).find((row) => row.current)?.id ?? null;
  const revealed = React.useRef<string | null>(null);
  React.useLayoutEffect(() => {
    if (!settled || !currentRowId || currentRowId === revealed.current) return;
    revealed.current = currentRowId;
    scrollerRef.current?.querySelector(`[data-row-id="${CSS.escape(currentRowId)}"]`)?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [currentRowId, settled]);

  const itemStyle = (index: number): React.CSSProperties | undefined => {
    const m = settled ? snapshot.metrics[index] : undefined;
    if (!m) return undefined;
    return {
      ...(m.rowH > 0 ? { "--aries-table-pane-row-height": `${m.rowH}px` } : null),
      // Filling: each table grows from its natural width in proportion to it.
      ...(spread ? null : { flex: `${Math.round(m.natural)} 0 min(${m.natural}px, 100%)` }),
    } as React.CSSProperties;
  };

  return (
    <>
      <div ref={scrollerRef} data-pane-scroller="" data-spread={spread ? "" : undefined} className="aries-pane-scroller">
        <span ref={sentinelRef} aria-hidden className="aries-pane-scroll-sentinel" />
        {message ? <div className="aries-pane-message">{message}</div> : (
          <div className="aries-pane-flow">
            {shown.map((table, index) => (
              <div key={table.id} className="aries-pane-item" style={itemStyle(index)}>
                {table.title ? <div className="aries-pane-item-title"><span>{table.title}</span></div> : null}
                {count > 1 && shown.length === 1 ? (
                  <div className="aries-pane-blocks">
                    {splitBlocks(entries[index], count).map((block, part, blocks) => {
                      const last = index === corner && part === blocks.length - 1;
                      return (
                        <div key={part} data-pane-corner-block={last ? "" : undefined}>
                          <PaneTableView table={table} entries={block} wraps={wraps[index]} reserves={reserves[index]} precision={precision} renderers={renderers} corner={last ? claim : null} />
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <PaneTableView table={table} entries={entries[index]} wraps={wraps[index]} reserves={reserves[index]} precision={precision} renderers={renderers} corner={index === corner ? claim : null} />
                )}
              </div>
            ))}
          </div>
        )}
        {visibleNotes.length ? (
          <div className="aries-pane-notes">
            {visibleNotes.map((note, index) => <div key={`${index}:${note}`}>{note}</div>)}
          </div>
        ) : null}
      </div>
      {/* Outside the scroller, so measuring never touches what is on screen. */}
      <div ref={measureRef} aria-hidden className="aries-pane-measure">
        <span ref={probeRef} className="aries-pane-probe" />
        {claim ? <span ref={actionsProbeRef} className="aries-pane-actions-probe" /> : null}
      </div>
    </>
  );
}


function PaneTableView({ table, entries, wraps, reserves, precision, renderers, corner }: {
  table: PaneTable;
  entries: readonly Entry[];
  wraps: readonly boolean[];
  reserves: readonly (readonly ReserveForm[] | null)[];
  precision: InspectorSpeculumPrecision;
  renderers: PaneTableRenderers;
  /** Set on the table holding the pane's actions: the ref of the cell they
   * sit in (the header row's last, else the first row's). */
  corner?: ReturnType<typeof usePaneCorner>;
}) {
  const { columns } = table;
  const showHeader = table.showHeader ?? columns.some((column) => column.label || column.headerGlyph);
  const span = columns.length + (corner ? 1 : 0);
  const firstRow = corner && !showHeader ? entries.find((entry) => entry.kind === "row")?.key : undefined;
  return (
    <table className="aries-pane-table">
      {showHeader ? (
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={column.id} title={column.exportLabel ?? column.label} className={alignClass(column.align)}>
                <span className="aries-pane-heading">
                  {renderers.heading ? renderers.heading(column, index) : (
                    <span style={{
                      color: semanticChartColor(column.colorRole, column.colorHex),
                      fontFamily: column.headerGlyph ? SYMBOL_FONT_CSS : undefined,
                    }}>{column.label}</span>
                  )}
                </span>
              </th>
            ))}
            {corner ? <th ref={corner} className="aries-pane-corner" /> : null}
          </tr>
        </thead>
      ) : null}
      <tbody>
        {entries.map((entry) => {
          if (entry.kind === "gap") return <tr key={entry.key} data-pane-gap="" aria-hidden><td colSpan={span} /></tr>;
          if (entry.kind === "title") {
            return <tr key={entry.key} data-pane-title=""><td colSpan={span}><span>{entry.title}</span></td></tr>;
          }
          const { row } = entry;
          return (
            <tr
              key={entry.key}
              data-pane-row=""
              data-row-id={row.id}
              className={cn(
                LIST_ROW_CLASSES.hover,
                row.current && "aries-list-row--current",
                row.emphasis === "strong" && "font-semibold",
                renderers.rowClassName?.(row),
              )}
            >
              {columns.map((column, index) => {
                const cell = row.cells[index];
                const blank = !cell || BLANK.has(tableCellText(cell).trim());
                return (
                  <td
                    key={column.id}
                    title={blank ? undefined : renderers.cellTitle?.(row, index)}
                    className={cn(
                      alignClass(cell?.align ?? column.align),
                      wraps[index] && "aries-pane-name",
                      cell?.fontRole === "arabic" && "aries-pane-arabic",
                      renderers.cellClassName?.(column, index),
                    )}
                  >
                    {blank ? null : renderers.cell ? renderers.cell(row, column, index) : <CellView cell={cell} precision={precision} />}
                  </td>
                );
              })}
              {corner ? (
                entry.key === firstRow ? <td ref={corner} className="aries-pane-corner" /> : <td aria-hidden className="aries-pane-corner" />
              ) : null}
            </tr>
          );
        })}
        <tr data-pane-reserve="" aria-hidden>
          {columns.map((column, index) => {
            const forms = reserves[index];
            return (
              <td key={column.id} className={cn(alignClass(column.align), wraps[index] && "aries-pane-name", renderers.cellClassName?.(column, index))}>
                {forms ? (
                  <span className="aries-pane-reserve">
                    {forms.map((form, formIndex) => {
                      const row = { id: "reserve", cells: columns.map((_, cellIndex) => (cellIndex === index ? form.cell : {})) } as GenericTableRow;
                      return (
                        <span key={formIndex} className={form.strong ? "font-semibold" : undefined}>
                          {renderers.cell ? renderers.cell(row, column, index) : <CellView cell={form.cell} precision={precision} />}
                        </span>
                      );
                    })}
                  </span>
                ) : null}
              </td>
            );
          })}
          {corner ? <td className="aries-pane-corner" /> : null}
        </tr>
      </tbody>
    </table>
  );
}
