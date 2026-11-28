// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import type {
  GenericTableCell,
  GenericTableColumn,
  GenericTableRow,
  InspectorSpeculumPrecision,
} from "@/lib/daemon/client";
import { observeInspectorSpeculumFit } from "@/lib/inspector-speculum-layout";
import { LIST_ROLE_CLASSES } from "@/lib/list-tokens";
import { formatTableAngleText } from "@/lib/table/angle-precision";
import { cn } from "@/lib/utils";
import { CellView, alignClass } from "./generic-table-view";
import { ColumnResizeHandle, useResizableTableColumns } from "./resizable-table-columns";
import { InspectorSpeculumAngle } from "./speculum-table-cells";
import { tableCellText } from "./table-text-export";

/** Names with a long word may hyphenate at the fit's name step
 * (8+ letters or 6+ CJK characters). */
export const LONG_WORD = /\p{L}{8,}|[\p{sc=Han}\p{sc=Hira}\p{sc=Kana}ー]{6,}/u;

/**
 * Column bands for a table that has nothing left to give: after every fit
 * step, the columns continue in consecutive bands below, each led by the
 * first (identifying) column. A band size splits at the width that forced
 * it and comes back once the space has that width again, so widening
 * restores the single table. `onFit` is the fit observer's callback.
 */
export function useFitBands(columnCount: number) {
  const [breaks, setBreaks] = React.useState<ReadonlyMap<number, number>>(() => new Map());
  const fullSize = Math.max(1, columnCount - 1);
  let bandSize = fullSize;
  while (bandSize > 1 && breaks.has(bandSize)) bandSize = Math.ceil(bandSize / 2);
  const onFit = React.useCallback((available: number, required: number) => {
    if (available <= 0) return;
    const split = bandSize > 1 && required > available + 0.5;
    if (!split && bandSize === fullSize) return;
    setBreaks((current) => {
      const restore = [...current].filter(([, width]) => available + 0.5 >= width);
      const update = split && required > (current.get(bandSize) ?? 0);
      if (!restore.length && !update) return current;
      const next = new Map(current);
      for (const [size] of restore) next.delete(size);
      if (update) next.set(bandSize, required);
      return next;
    });
  }, [bandSize, fullSize]);
  const bands: number[][] = [];
  for (let start = 1; start < columnCount; start += bandSize) {
    bands.push([0, ...Array.from({ length: Math.min(bandSize, columnCount - start) }, (_, offset) => start + offset)]);
  }
  if (!bands.length) bands.push([0]);
  return { bands, onFit, continued: bandSize < fullSize };
}

type ColumnRole = "angle" | "name" | "plain";

function cellTexts(cell?: GenericTableCell): string[] {
  if (!cell) return [];
  if (cell.runs?.length) return cell.runs.filter((run) => !run.glyph).map((run) => run.text);
  return cell.text ? [cell.text] : [];
}

/** What a column's values can give: angles drop seconds then minutes; words
 * wrap at spaces (names, formulas, messages); anything else stays whole. */
function columnRoles(columns: readonly GenericTableColumn[], rows: readonly GenericTableRow[]): ColumnRole[] {
  return columns.map((column, index) => {
    let angle = false;
    let words = false;
    let digits = false;
    for (const row of rows) {
      const cell = row.cells[index];
      for (const text of cellTexts(cell)) {
        if (formatTableAngleText(text, "minutes", cell?.angleTime === true) !== text) angle = true;
        if (/\p{L}/u.test(text)) words = true;
        if (/\d/.test(text)) digits = true;
      }
    }
    if (angle) return "angle";
    return column.kind !== "glyph" && words && !digits ? "name" : "plain";
  });
}

/** Least read first: the rightmost coordinates give way first, longitude last. */
function angleColumnOrder(ids: readonly string[]): string[] {
  const order = [...ids].reverse();
  const longitude = order.filter((id) => /lon/i.test(id));
  return [...order.filter((id) => !/lon/i.test(id)), ...longitude];
}

type FlowTableProps = {
  columns: readonly GenericTableColumn[];
  rows: readonly GenericTableRow[];
  precision: InspectorSpeculumPrecision;
  /** Column-width storage key (the table's user-resized column widths). */
  storageKey: string;
  /** Heading content; the default is the column label. */
  renderHeading?: (column: GenericTableColumn, index: number) => React.ReactNode;
  headerClassName?: (column: GenericTableColumn, index: number) => string | undefined;
  cellClassName?: (column: GenericTableColumn, index: number) => string | undefined;
  rowProps?: (row: GenericTableRow) => React.HTMLAttributes<HTMLTableRowElement> & Record<`data-${string}`, string | undefined>;
  /** A cell's hover title (the default is the full value of a shortened angle). */
  cellTitle?: (row: GenericTableRow, index: number) => string | undefined;
  showHeader?: boolean;
  stickyHeader?: boolean;
  unavailable?: boolean;
  /** Rows that would scroll continue in blocks beside the first (default on). */
  flowRows?: boolean;
};

/**
 * A table of the bottom pane that never hides, clips or scrolls sideways
 *: native auto width; when it would
 * overflow, the overflow-only fit steps (headings, seconds one column at a
 * time, long names, minutes), then column bands. Its bands are items of the
 * pane's wrapping flow: at natural width beside other tables while they fit,
 * the whole row once they give way. A resize frame reads no layout: the fit
 * measures its width ladder once per content and a frame picks a state.
 */
export function FlowTable({ title, ...props }: FlowTableProps & { title?: React.ReactNode }) {
  const { columns, rows } = props;
  const roles = React.useMemo(() => columnRoles(columns, rows), [columns, rows]);
  const { bands, onFit, continued } = useFitBands(columns.length);
  const group = React.useRef<HTMLDivElement>(null);
  const [rowBlocks, setRowBlocks] = React.useState(1);
  const flowRows = props.flowRows !== false && bands.length === 1;
  React.useLayoutEffect(() => {
    if (!flowRows || !group.current) {
      setRowBlocks(1);
      return;
    }
    return observeRowFlow(group.current, rows.length, setRowBlocks);
  }, [columns, flowRows, rows]);
  const blocks = flowRows ? Math.min(rowBlocks, Math.max(1, rows.length)) : 1;
  if (blocks > 1) {
    const perBlock = Math.ceil(rows.length / blocks);
    const indexes = bands[0];
    return (
      <div ref={group} className="aries-flow-group" data-flow-rows="">
        {title}
        <div className="aries-flow-row-blocks">
          {Array.from({ length: blocks }, (_, block) => (
            <FlowBand key={`rows:${block}`} {...props} rows={rows.slice(block * perBlock, (block + 1) * perBlock)}
              roles={roles} indexes={indexes} onFit={onFit} continued={false} />
          ))}
        </div>
      </div>
    );
  }
  return (
    <div ref={group} className="aries-flow-group">
      {title}
      {bands.map((indexes) => (
        <FlowBand key={indexes.join(":")} {...props} roles={roles} indexes={indexes} onFit={onFit} continued={continued} />
      ))}
    </div>
  );
}

/**
 * Rows that would scroll continue in a further block beside the first
 * (down, then across), while the pane has the width for another copy of the
 * columns: a three-column table becomes six. Each block keeps its header.
 * The table's natural width and row height are measured once per content;
 * a resize frame (the pane's width, the scroller's height, from the
 * observer's entries) only compares numbers and sets the block count at a
 * threshold. The flow row and the scroller are sized by the pane, never by
 * the table, so a block change cannot feed back into the next decision.
 */
function observeRowFlow(group: HTMLElement, rowCount: number, setBlocks: (count: number) => void) {
  const flowRow = group.parentElement ?? group;
  // Only a table alone in its flow: beside other tables (sections) it already
  // shares the row with them.
  if (flowRow.childElementCount > 1) {
    setBlocks(1);
    return undefined;
  }
  const scroller = group.closest<HTMLElement>("[data-flow-scroller]") ?? flowRow;
  let natural = 0;
  let header = 0;
  let row = 0;
  let gap = 0;
  // The natural width is the unshortened table's: while any fit step holds
  // (the pane was narrower), it stays unknown and the table one block.
  const stepped = () => group.querySelector('[data-fit-headings="true"]') !== null;
  const measure = () => {
    natural = 0;
    header = 0;
    row = 0;
    if (stepped()) return;
    // At its natural width no name wraps, so rows have their one-line height.
    for (const table of group.querySelectorAll<HTMLTableElement>(":scope table")) {
      const { width, maxWidth } = table.style;
      // Not capped by its band, which may be narrower than the table.
      table.style.width = "max-content";
      table.style.maxWidth = "none";
      natural = Math.max(natural, table.getBoundingClientRect().width);
      const body = table.tBodies[0];
      header = Math.max(header, table.tHead?.getBoundingClientRect().height ?? 0);
      if (body?.rows.length) row = Math.max(row, body.getBoundingClientRect().height / body.rows.length);
      table.style.width = width;
      table.style.maxWidth = maxWidth;
    }
    // The band's own inline padding belongs to its natural width.
    const band = group.querySelector<HTMLElement>(".aries-flow-table");
    if (band) {
      const style = getComputedStyle(band);
      natural += parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
    }
    gap = parseFloat(getComputedStyle(flowRow).columnGap) || 0;
  };
  let width = flowRow.clientWidth;
  let height = scroller.clientHeight;
  const decide = () => {
    if (natural <= 0) measure();
    if (natural <= 0 || row <= 0 || height <= 0) {
      setBlocks(1);
      return;
    }
    const fit = Math.floor((width + gap + 0.5) / (natural + gap));
    const visible = Math.max(1, Math.floor((height - header) / row));
    setBlocks(Math.max(1, Math.min(fit, rowCount, Math.ceil(rowCount / visible))));
  };
  measure();
  decide();
  const observer = new ResizeObserver((entries) => {
    for (const entry of entries) {
      if (entry.target === flowRow) width = entry.contentRect.width;
      if (entry.target === scroller) height = entry.contentRect.height;
    }
    decide();
  });
  observer.observe(flowRow);
  if (scroller !== flowRow) observer.observe(scroller);
  const remeasure = () => { measure(); decide(); };
  document.fonts.addEventListener("loadingdone", remeasure);
  return () => {
    observer.disconnect();
    document.fonts.removeEventListener("loadingdone", remeasure);
  };
}

function FlowBand({
  columns, rows, precision, storageKey, renderHeading, headerClassName, cellClassName, cellTitle, rowProps,
  showHeader = true, stickyHeader = false, unavailable, roles, indexes, onFit, continued,
}: FlowTableProps & {
  roles: readonly ColumnRole[];
  indexes: readonly number[];
  onFit: (available: number, required: number) => void;
  continued: boolean;
}) {
  const container = React.useRef<HTMLDivElement>(null);
  const table = React.useRef<HTMLTableElement>(null);
  const columnIds = indexes.map((index) => columns[index].id);
  const columnSignature = columnIds.join(":");
  const angleSignature = indexes.filter((index) => roles[index] === "angle").map((index) => columns[index].id).join(":");
  const tableResize = useResizableTableColumns({
    storageKey: `${storageKey}${continued ? `:${columnSignature}` : ""}`,
    columnIds,
    fitWidth: true,
  });
  React.useLayoutEffect(() => {
    if (!container.current || !table.current) return;
    const angleColumns = angleColumnOrder(angleSignature ? angleSignature.split(":") : []);
    return observeInspectorSpeculumFit(container.current, table.current, { angleColumns, onFit });
  }, [angleSignature, onFit, precision]);
  return (
    <div
      ref={container}
      data-speculum-dynamic
      data-flow-band={continued || undefined}
      className="aries-inspector-speculum aries-flow-table"
    >
      <table ref={table} className={cn(LIST_ROLE_CLASSES.standard, "w-full max-w-full table-auto border-collapse")}>
        {tableResize.colGroup}
        {showHeader ? (
          <thead className={stickyHeader ? "sticky top-0 z-10 bg-background" : undefined}>
            <tr>
              {indexes.map((index) => {
                const column = columns[index];
                return (
                  <th
                    key={column.id}
                    title={column.exportLabel ?? column.label}
                    className={cn(
                      "aries-list-head-cell relative border-b bg-background font-medium",
                      alignClass(column.align),
                      headerClassName?.(column, index),
                    )}
                  >
                    {renderHeading ? renderHeading(column, index) : (
                      <span className="aries-inspector-speculum-heading">{column.label}</span>
                    )}
                    <ColumnResizeHandle columnId={column.id} getResizeHandleProps={tableResize.getResizeHandleProps} />
                  </th>
                );
              })}
            </tr>
          </thead>
        ) : null}
        <tbody>
          {rows.map((row) => {
            const extra = rowProps?.(row);
            return (
            <tr
              key={row.id}
              {...extra}
              className={cn(
                "aries-list-row border-b border-x-0 border-t-0",
                row.current && "aries-list-row--current",
                row.emphasis === "strong" && "font-semibold",
                extra?.className,
              )}
            >
              {indexes.map((index) => {
                const column = columns[index];
                const cell = row.cells[index];
                const role = roles[index];
                const full = tableCellText(cell, { preserveAngleSeconds: true });
                return (
                  <td
                    key={column.id}
                    title={cellTitle?.(row, index) ?? (role === "angle" ? full || undefined : undefined)}
                    aria-label={role === "angle" ? full || undefined : undefined}
                    className={cn(
                      "aries-list-cell align-middle",
                      alignClass(cell?.align ?? column.align),
                      role !== "name" && "whitespace-nowrap tabular-nums",
                      unavailable && "text-[color:var(--aries-text-muted)]",
                      cellClassName?.(column, index),
                    )}
                  >
                    {role === "angle" ? (
                      <InspectorSpeculumAngle cell={cell} column={column.id} precision={precision} dynamicFit />
                    ) : role === "name" ? (
                      <span className="aries-inspector-speculum-body-label" data-long-word={LONG_WORD.test(full) || undefined}>
                        <CellView cell={cell} precision={precision} />
                      </span>
                    ) : (
                      <CellView cell={cell} precision={precision} />
                    )}
                  </td>
                );
              })}
            </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
