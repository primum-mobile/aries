// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Fixed stars parallels: Grid of the points that have a star, in groups with a hanging lead.
import { grid, isBlank, type TileDef } from "../kit";

const tile: TileDef = {
  id: "fixed_stars_parallels",
  span: { min: 1, preferred: 1 },
  build: (p) => {
    const star = p.columns.findIndex((column) => column.id === "star");
    return [grid(p, {
      // Point, its declination, the star, the star's declination (as aspects: point, aspect, star, orb).
      point: "lead", pdecl: { atom: "angle", headingKey: "bottomPane.doc.pointDeclination" }, star: "text", sdecl: { atom: "angle", headingKey: "bottomPane.doc.starDeclination" },
    }, {
      groupBy: true, hanging: true, filter: (row) => !isBlank(row.cells[star]),
    })];
  },
};

export default tile;
