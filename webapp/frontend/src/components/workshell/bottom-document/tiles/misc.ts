// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Miscellaneous: List; the field pairs, then the prenatal syzygy.
import { cellText, sectionOf, textCell, type ListItem, type TileDef } from "../kit";

const ATOMS: Record<string, ListItem["atom"]> = { sidtime: "time", obl: "angle", jd: "text", vertex: "position", equasc: "position" };
const SYZYGY: Record<string, ListItem["atom"]> = { syzygy: "text", date: "date", lon: "position" };

const tile: TileDef = {
  id: "misc",
  span: { min: 1, preferred: 1 },
  build: (p) => {
    const pairs = sectionOf(p, "pairs");
    const syzygy = sectionOf(p, "syzygy");
    const first: ListItem[] = (pairs?.rows ?? []).map((row) => ({
      key: String(row.id), label: cellText(row.cells[0]), atom: ATOMS[String(row.id)] ?? "text", value: row.cells[1],
    }));
    const row = syzygy?.rows[0];
    const second: ListItem[] = row ? syzygy.columns.map((column, i) => ({
      key: `syz:${column.id}`, label: column.label, atom: SYZYGY[column.id] ?? "text", value: row.cells[i] ?? textCell(""),
    })) : [];
    return [{ archetype: "list", groups: [first, second].filter((group) => group.length) }];
  },
};

export default tile;
