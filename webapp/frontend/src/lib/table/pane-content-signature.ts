// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { GenericTableCell, GenericTableColumn, GenericTableRow } from "@/lib/daemon/client";
import { columnReserves, reserveSignature, type ReserveForm } from "./pane-reserve";

/** The shape the bottom pane measures (pane-text-flow.tsx `PaneTable`). */
export type PaneContentShape = {
  id: string;
  title?: string;
  columns: readonly GenericTableColumn[];
  groups: readonly { id: string; title?: string; rows: readonly GenericTableRow[] }[];
  showHeader?: boolean;
};

function cellLength(cell: GenericTableCell | undefined): number {
  if (!cell) return 0;
  if (cell.runs?.length) return cell.runs.reduce((sum, run) => sum + (run.text?.length ?? 0), 0);
  return cell.text?.length ?? 0;
}

/**
 * What the pane's layout depends on: tables, columns, groups, row ids, notes,
 * each value column's width forms (pane-reserve.ts) and each other column's
 * longest text. A time step that only changes the numbers keeps the
 * signature, so the pane swaps the cell text in place without measuring or
 * re-laying out: a value column holds the width of every form its values
 * take. A new form (a suffix, another notation) or a longer name measures.
 */
export function paneContentSignature(
  tables: readonly PaneContentShape[],
  notes: readonly string[],
  /** Each table's `columnReserves`, when the caller has them already. */
  tableReserves?: readonly (readonly (readonly ReserveForm[] | null)[])[],
): string {
  const parts: string[] = [];
  for (const [tableIndex, table] of tables.entries()) {
    const reserves = reserveSignature(tableReserves?.[tableIndex] ?? columnReserves(table.columns, table.groups));
    const longest = table.columns.map(() => 0);
    const groups: string[] = [];
    for (const group of table.groups) {
      groups.push(`${group.id}\u0002${group.title ?? ""}\u0002${group.rows.map((row) => row.id).join("\u0003")}`);
      for (const row of group.rows) {
        for (let index = 0; index < longest.length; index += 1) {
          longest[index] = Math.max(longest[index], cellLength(row.cells[index]));
        }
      }
    }
    parts.push([
      table.id,
      table.title ?? "",
      table.showHeader ? "h" : "",
      table.columns.map((column) => `${column.id}\u0002${column.label}`).join("\u0003"),
      longest.map((length, index) => reserves[index] ?? length).join("\u0007"),
      groups.join("\u0004"),
    ].join("\u0001"));
  }
  parts.push(notes.join("\u0003"));
  return parts.join("\u0005");
}
