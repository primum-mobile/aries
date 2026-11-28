// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Speeds: Grid; the repeated "/d" moves into the headings.
import { cellText, grid, type TileDef } from "../kit";

const PER_DAY = /\/d$/;

const tile: TileDef = {
  id: "speeds",
  span: { min: 1, preferred: 1 },
  build: (p) => {
    const section = grid(p, { body: "lead", lon: "angle", lat: "angle", dist: "number" }, {
      cell: (id, cell) => (id !== "body" && cell?.text && PER_DAY.test(cell.text) ? { ...cell, text: cell.text.replace(PER_DAY, "") } : cell),
    });
    const perDay = new Set(["lon", "lat", "dist"].filter((id) => p.rows.some((row) => PER_DAY.test(cellText(row.cells[p.columns.findIndex((c) => c.id === id)])))));
    section.columns = section.columns.map((column) => (perDay.has(column.id) ? { ...column, heading: `${(column.heading ?? "").replace(/^In /, "")} /d` } : column));
    return [section];
  },
};

export default tile;
