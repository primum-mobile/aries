// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import type { GenericTableCell, GenericTableColumn, GenericTablePayload, GenericTableRow, InspectorSpeculumPrecision } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { LIST_ROW_CLASSES } from "@/lib/list-tokens";
import { usePaneScrolledFlag } from "@/lib/table/use-pane-scrolled-flag";
import { cn } from "@/lib/utils";
import { DESIGN_TUNERS_ENABLED, useDesignTunerStore } from "@/stores/design-tuner-store";
import { useSpeculumLabelTuneStore } from "@/stores/speculum-label-tune-store";
import { CellView, alignClass } from "./generic-table-view";
import { usePaneCorner } from "./pane-action-rail";
import { SpeculumLabelTuner } from "./speculum-label-tuner";
import { SpeculumSourceContext } from "./speculum-source-context";
import { InspectorSpeculumSpeed } from "./speculum-table-cells";
import { tableCellText } from "./table-text-export";

/*
 * The Speculum in the bottom pane: a plain table that paints the daemon's
 * numbers and does nothing else. A time step brings new
 * rows, React swaps the cell text, the browser lays out one ordinary table:
 * no measuring, no observers, no fit steps, no row blocks. Columns line up
 * because the daemon right-aligns them and pads whole degrees with figure
 * spaces (tables_service._figure_align_speculum), so a step moves no column.
 * Wider than the pane, it scrolls sideways; taller, it scrolls down under its
 * sticky header. It uses the pane's own table look (`.aries-pane-*`).
 *
 * The pane's actions take no column: they sit in a compact
 * band of their own above the column names (the scroller's first child,
 * sticky to its top and leading edge, so neither scroll moves it), and the
 * column names stick beneath it, so no name ever runs under them. Rows run
 * the full width with no row rules, the hovered row lights, and a thin line
 * marks where each coordinate frame begins (column `group`). The side letter
 * of a value (N/D, M/I, A/D) and the longitude's sign glyph each take a narrow
 * column of their own under the value's heading, so the numbers align on the
 * degree sign. No gap after Asc and MC.
 *
 * The body glyph column stays put when the pane scrolls sideways, so a row's
 * numbers keep their planet in view using glyphs only. It is
 * the first column, so it is sticky at the leading edge and needs no offset.
 * It holds glyphs and the daemon's names (an overlong one ends in "…", full
 * name on hover), and its header stacks the daemon's widest body forms
 * invisibly (`speculum.bodyReserve`) over room for a long name, so ring rows
 * coming or going never change its width. That reserve is
 * its whole width: the column takes
 * none of the pane's spare width, and its names sit right-aligned against the
 * first value column.
 *
 * No title row breaks the table: a later section of other
 * points (the outer ring's, a directed table's extra significators) starts
 * with one thin rule across the row, the group line's colour, in the row's
 * own height. Its title names the section for assistive technology and in
 * the text export only.
 */

/** Sections of further points: their first row carries the section rule. */
const RULED_SECTIONS: ReadonlySet<string> = new Set(["extra", "ring"]);

/** Absent values stay blank. */
const BLANK = new Set(["—", "--"]);

/** The body cell: its glyph or name only. The void of course mark would change
 * the column's width on a step; it stays in the sidebar Speculum and the
 * Moon's dashboard module. */
function paneBodyCell(cell: GenericTableCell | undefined): GenericTableCell | undefined {
  return cell?.voidOfCourse ? { ...cell, voidOfCourse: false } : cell;
}

/** A value's side letter before its padded number ("N\u200776°59'"). */
const LEAD = /^([A-Z])(?=[\u2007 \d])/;

/** How a column's cells split: the sign glyph after the longitude, the side
 * letter before a value, or not at all. From the payload's text, never measured. */
type Split = "sign" | "lead" | null;

function columnSplits(columns: readonly GenericTableColumn[], rows: readonly GenericTableRow[]): Split[] {
  return columns.map((column, index) => {
    if (column.id === "body" || column.id === "speed" || column.id === "house") return null;
    for (const row of rows) {
      const cell = row.cells[index];
      if (cell?.runs?.some((run) => run.glyph)) return "sign";
      if (cell?.text && LEAD.test(cell.text)) return "lead";
    }
    return null;
  });
}

/** Where a coordinate frame begins (a thin line on its first cell). */
function groupStarts(columns: readonly GenericTableColumn[]): boolean[] {
  return columns.map((column, index) => Boolean(
    column.group && columns[index - 1]?.group && columns[index - 1].group !== column.group,
  ));
}

export function SpeculumPaneTable({
  payload,
  precision,
  renderHeading,
}: {
  payload: GenericTablePayload;
  precision: InspectorSpeculumPrecision;
  renderHeading: (column: GenericTableColumn) => React.ReactNode;
}) {
  const corner = usePaneCorner();
  // Body labels: alignment, names and gap from the design tuner; release builds keep the defaults.
  const label = useSpeculumLabelTuneStore((state) => state.tune);
  const tunerOpen = useDesignTunerStore((state) => state.open) && DESIGN_TUNERS_ENABLED;
  const t = useT();
  const source = React.useContext(SpeculumSourceContext);
  const bandParts = {
    off: [],
    table: [payload.title],
    tableChart: [payload.title, source.name],
    tableChartKind: [payload.title, source.name, source.kind],
    chartKind: [source.name, source.kind],
  }[label.band];
  // The date is the table's own cursor (the daemon's `cursorText`): the radix's
  // time for a radix, never the title bar's "now".
  const datedParts = label.bandDate && bandParts.length ? [...bandParts, payload.speculum?.cursorText] : bandParts;
  const bandTitle = datedParts.filter(Boolean).join(" \u00b7 ");
  const bodyHeader = {
    blank: undefined,
    point: t("tables.speculum.pointHeader"),
    chart: source.name,
    kind: source.kind,
  }[label.header];
  const reserve = payload.speculum?.bodyReserve;
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const sentinelRef = React.useRef<HTMLSpanElement>(null);
  usePaneScrolledFlag(scrollerRef, sentinelRef);
  const sections = payload.sections?.length
    ? payload.sections
    : [{ id: "rows", title: undefined, columns: payload.columns, rows: payload.rows }];
  const columns = sections[0].columns;
  const allRows = sections.flatMap((section) => section.rows);
  const splits = columnSplits(columns, allRows);
  const starts = groupStarts(columns);
  // Only the body glyph column stays put on a sideways scroll.
  const freeze = (index: number) => (index === 0 && columns[0]?.id === "body"
    ? { className: "aries-pane-frozen", "data-frozen": 0 }
    : { className: undefined, "data-frozen": undefined });
  const first = allRows[0]?.cells[0];
  const message = payload.unavailable ? tableCellText(first).trim() || payload.notes?.[0] : undefined;

  const valueCell = (column: GenericTableColumn, cell: GenericTableCell) => (
    column.id === "body" ? bodyCell(cell)
      : column.id === "house" ? <CellView cell={cell} />
        : column.id === "speed" ? <InspectorSpeculumSpeed cell={cell} precision={precision} />
          : <CellView cell={cell} precision={precision} muteMarks />
  );

  /** A glyph row names its body after the glyph when names are on; every
   * label then starts after the same glyph slot. */
  // The angles have no glyph: their slot stays empty and "Asc" / "MC" sit
  // in the name position.
  const bodyCell = (cell: GenericTableCell) => {
    const shown = <CellView cell={paneBodyCell(cell)} />;
    if (!label.names) return shown;
    return (
      <>
        <span className="aries-speculum-body-slot">{cell.glyph ? shown : null}</span>
        {cell.glyph ? cell.exportText : shown}
      </>
    );
  };

  /** The tuner's space before the body column's divider (null: cell padding). */
  const bodyGap = label.gap === null ? undefined : { paddingInlineEnd: `${label.gap}em` };

  const cells = (row: GenericTableRow) => columns.flatMap((column, index) => {
    const cell = row.cells[index];
    const blank = !cell || BLANK.has(tableCellText(cell).trim());
    const start = starts[index] ? "aries-pane-group-start" : undefined;
    const align = alignClass(column.id === "body" ? label.align : cell?.align ?? column.align);
    const a = freeze(index);
    const b = freeze(-1);
    if (splits[index] === "sign") {
      const number = cell?.runs ? { ...cell, runs: cell.runs.filter((run) => !run.glyph) } : cell;
      const sign = cell?.runs ? { ...cell, runs: cell.runs.filter((run) => run.glyph) } : undefined;
      return [
        <td key={column.id} data-frozen={a["data-frozen"]} className={cn(align, start, "aries-pane-before-sign", a.className)}>{blank || !number ? null : valueCell(column, number)}</td>,
        <td key={`${column.id}:sign`} data-frozen={b["data-frozen"]} className={cn("aries-pane-sign", b.className)}>{blank || !sign?.runs?.length ? null : <CellView cell={sign} />}</td>,
      ];
    }
    if (splits[index] === "lead") {
      const lead = cell?.text?.match(LEAD)?.[1];
      const number = lead && cell?.text ? { ...cell, text: cell.text.slice(lead.length) } : cell;
      return [
        <td key={`${column.id}:lead`} data-frozen={a["data-frozen"]} className={cn("aries-pane-lead", start, a.className)}>{blank ? null : lead}</td>,
        <td key={column.id} data-frozen={b["data-frozen"]} className={cn(align, "aries-pane-after-lead", b.className)}>{blank || !number ? null : valueCell(column, number)}</td>,
      ];
    }
    return [<td key={column.id} data-frozen={a["data-frozen"]} title={cell?.fullText} aria-label={cell?.fullText} style={column.id === "body" ? bodyGap : undefined} className={cn(align, start, column.id === "body" && "aries-speculum-body", a.className)}>{blank || !cell ? null : valueCell(column, cell)}</td>];
  });

  return (
    <>
    {tunerOpen ? <SpeculumLabelTuner /> : null}
    <div ref={scrollerRef} data-pane-scroller="" data-hscroll="" className="aries-pane-scroller">
      {!message && corner ? (
        <div ref={corner} data-pane-header-actions="" className="aries-pane-header-actions">
          {bandTitle ? <span className="aries-pane-band-title">{bandTitle}</span> : null}
        </div>
      ) : null}
      <span ref={sentinelRef} aria-hidden className="aries-pane-scroll-sentinel" />
      {message ? <div className="aries-pane-message">{message}</div> : (
        <div className="aries-pane-item" data-beyond="">
          <table
            className="aries-pane-table"
            data-body-align={label.align}
          >
            <thead>
              <tr>
                {columns.map((column, index) => {
                  const mark = freeze(index);
                  return (
                    <th
                      key={column.id}
                      colSpan={splits[index] ? 2 : undefined}
                      title={column.exportLabel ?? column.label}
                      data-frozen={mark["data-frozen"]}
                      style={column.id === "body" ? bodyGap : undefined}
                      className={cn(
                        alignClass(column.id === "body" ? label.align : column.align),
                        starts[index] && "aries-pane-group-start",
                        column.id === "body" && "aries-speculum-body",
                        mark.className,
                      )}
                    >
                      {column.id === "body" && reserve?.length ? (
                        <span className="aries-speculum-body-reserve">
                          {/* Drawn by CSS (`::before`), so the reserve never copies. */}
                          {reserve.map((form) => <span key={form} aria-hidden data-form={form} />)}
                          <span>{bodyHeader ?? renderHeading(column)}</span>
                        </span>
                      ) : renderHeading(column)}
                    </th>
                  );
                })}
              </tr>
            </thead>
            {sections.map((section, index) => (section.rows.length ? (
              <tbody
                key={section.id}
                aria-label={section.title || undefined}
                data-pane-section-rule={index > 0 && RULED_SECTIONS.has(section.id) ? "" : undefined}
              >
                {section.rows.map((row) => (
                  <tr
                    key={row.id}
                    data-pane-row=""
                    data-row-id={row.id}
                    className={cn(LIST_ROW_CLASSES.hover, row.emphasis === "strong" && "font-semibold")}
                  >
                    {cells(row)}
                  </tr>
                ))}
              </tbody>
            ) : null))}
          </table>
        </div>
      )}
      {!message && payload.notes?.length ? (
        <div className="aries-pane-notes">
          {payload.notes.map((note, index) => <div key={`${index}:${note}`}>{note}</div>)}
        </div>
      ) : null}
    </div>
    </>
  );
}
