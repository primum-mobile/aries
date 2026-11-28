// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Lunar mansions: Grid in quarter groups (the one-track form of the scale tile).
import type { GenericTableCell, GenericTableRow } from "@/lib/daemon/client";

import { grid, type TileDef } from "../kit";

/** A name's other spellings (the daemon's `meta.aliasesAr` / `aliasesTranslit`) as its hover. */
export function withAliases(cell: GenericTableCell | undefined, row: GenericTableRow, key: "aliasesAr" | "aliasesTranslit") {
  const value = row.meta?.[key];
  return cell && Array.isArray(value) && value.length ? { ...cell, fullText: value.join(" \u00b7 ") } : cell;
}

const tile: TileDef = {
  id: "lunar_mansions",
  span: { min: 2, preferred: 2 },
  build: (p) => [grid(p, {
    number: "lead",
    transliteration: "text",
    arabic: { atom: "text", rtl: true, arabic: true },
    start: "position",
    stars: "text",
  }, {
    groupBy: true,
    cell: (id, cell, row) => (id === "arabic" ? withAliases(cell, row, "aliasesAr") : id === "transliteration" ? withAliases(cell, row, "aliasesTranslit") : cell),
  })],
};

export default tile;
