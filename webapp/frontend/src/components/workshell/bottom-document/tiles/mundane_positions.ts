// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Mundane positions: Grid of house percentages, then Mundane Fortuna as a List.
// A one-row Grid of Fortuna (name + 5 value columns) overflows one track
// (~370 px needed vs 343), so the List stays: it fits at every span.
import { cellText, grid, sectionOf, type ListItem, type Section, type TileDef } from "../kit";

const ATOMS: Record<string, ListItem["atom"]> = { lon: "position", house: "house", lat: "angle", ra: "angle", decl: "angle" };

const tile: TileDef = {
  id: "mundane_positions",
  span: { min: 1, preferred: 1 },
  build: (p) => {
    const out: Section[] = [];
    const bodies = sectionOf(p, "grid");
    if (bodies) out.push(grid(bodies, { body: "lead", percent: "number" }));
    const fortune = sectionOf(p, "munfortune");
    const row = fortune?.rows[0];
    if (fortune && row) {
      // The point name labels its longitude; the other fields follow.
      const items: ListItem[] = fortune.columns.slice(1).map((column, i) => ({
        key: `mlof:${column.id}`,
        label: column.id === "lon" ? cellText(row.cells[0]) : column.label,
        atom: ATOMS[column.id] ?? "text",
        value: row.cells[i + 1],
      }));
      out.push({ archetype: "list", groups: [items] });
    }
    return out;
  },
};

export default tile;
