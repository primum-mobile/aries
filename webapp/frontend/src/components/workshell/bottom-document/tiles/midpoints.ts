// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Midpoints: the full width, one column per first body (the daemon's
// sections, each one shorter than the last), left to right in reading order,
// each at its natural width (all the same, shared through the kit's reserve),
// as many per line as fit, then wrapped. The pair is written in the usual
// midpoint notation (Ebertin's ☉/☽) on every row, by the kit's pair atom
// (each glyph centred in its own column, so they align down a column); the
// pair's own words stay its hover. Pair and longitude only, as in Ebertin's
// tables: no house column and no heading row (the values speak for
// themselves). The slash and the sign glyph are set smaller (globals.css,
// data-doc-tile="midpoints").
import type { GenericTableCell, GenericTableColumn, GenericTableRow } from "@/lib/daemon/client";

import { grid, type TileDef } from "../kit";

/** The pair cell, its own words its hover (the kit writes first / second). */
const pairCell = (cell: GenericTableCell | undefined): GenericTableCell | undefined => (cell ? { ...cell, fullText: cell.exportText } : cell);

const tile: TileDef = {
  id: "midpoints",
  span: { min: 1, preferred: 1 },
  groupColumns: true,
  build: (p) => {
    const sections = (p.sections ?? []).filter((section) => section.rows.length);
    if (!sections.length) return [];
    const source = sections[0].columns;
    const pair = source.findIndex((column) => column.id === "pair");
    const columns: GenericTableColumn[] = source;
    const rows: GenericTableRow[] = sections.flatMap((section) => section.rows.map((row) => ({
      ...row,
      cells: row.cells.map((cell, i) => (i === pair ? pairCell(cell) : cell)) as GenericTableCell[],
      meta: { ...row.meta, group: section.id },
    })));
    return [grid({ columns, rows }, { pair: "pair", lon: "position" }, { groupBy: true, headless: true })];
  },
};

export default tile;
