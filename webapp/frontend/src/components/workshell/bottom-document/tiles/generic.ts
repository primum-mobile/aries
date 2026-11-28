// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// A plain kit Grid built from a table's own payload columns, for the tables
// without a tile of their own (Almuten topical, User speculum, Angle at
// birth; Asteroids and Arabic parts until they join the Speculum).
// Each column's atom is read from its cells' form: a sign glyph after a
// number is a longitude, "house" a house, a number with degree marks an
// angle, a clock time a time, a glyph-only first column the lead; the rest
// is text. Sections with the same columns are one grid in groups.
import type { GenericTableCell, GenericTableColumn, GenericTablePayload, GenericTableRow } from "@/lib/daemon/client";

import { cellText, grid, isBlank, type Atom, type GridSection, type TileDef } from "../kit";

const TIME = /^\d{1,2}:\d{2}(:\d{2})?$/;
const ANGLE = /\d\s*°|\d+'|^[A-Z][  ]*\d/;

const hasGlyph = (cell: GenericTableCell) => Boolean(cell.glyph) || Boolean(cell.runs?.some((run) => run.glyph));
const glyphOnly = (cell: GenericTableCell) =>
  (Boolean(cell.glyph) && !cell.text) || Boolean(cell.runs?.length && cell.runs.every((run) => run.glyph));
const position = (cell: GenericTableCell) =>
  Boolean(cell.runs?.some((run) => run.glyph) && cell.runs?.some((run) => !run.glyph && /\d/.test(run.text)));

export function atomOf(column: GenericTableColumn, index: number, rows: readonly GenericTableRow[]): Atom {
  if (column.id === "house") return "house";
  const cells = rows.map((row) => row.cells[index]).filter((cell): cell is GenericTableCell => !isBlank(cell));
  if (!cells.length) return "text";
  if (index === 0 && cells.every(glyphOnly)) return "lead";
  if (cells.every(position)) return "position";
  const texts = cells.map(cellText);
  if (texts.every((text) => TIME.test(text))) return "time";
  if (!cells.some(hasGlyph) && texts.every((text) => ANGLE.test(text))) return "angle";
  return "text";
}

function gridOf(columns: GenericTableColumn[], rows: GenericTableRow[], grouped: boolean): GridSection {
  const spec = Object.fromEntries(columns.map((column, i) => [column.id, atomOf(column, i, rows)]));
  return grid({ columns, rows }, spec, { groupBy: grouped });
}

/** Tracks the wider generic tables take (their columns at the 12 px base:
 * Arabic parts about 1040 px, Asteroids about 490); every other one takes one
 * track. A table wider than its tracks scrolls sideways inside its frame. */
const SPANS: Readonly<Record<string, number>> = { arabic_parts: 3, asteroids: 2 };

/** The Grid tile of `id`. */
export function genericTile(id: string): TileDef {
  const span = SPANS[id] ?? 1;
  return {
    id,
    span: { min: 1, preferred: span },
    build: (p: GenericTablePayload) => {
      const sections = p.sections ?? [];
      if (!sections.length) return [gridOf(p.columns, p.rows, p.rows.some((row) => row.meta?.group !== undefined))];
      const shape = (columns: GenericTableColumn[]) => columns.map((column) => column.id).join("|");
      if (new Set(sections.map((section) => shape(section.columns))).size === 1) {
        // One grid, each section a group.
        const rows = sections.flatMap((section) => section.rows.map((row) => ({ ...row, meta: { ...row.meta, group: section.id } })));
        return [gridOf(sections[0].columns, rows, true)];
      }
      return sections.filter((section) => section.rows.length).map((section) => gridOf(section.columns, section.rows, false));
    },
  };
}
