// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Fixed stars: Grid; ecliptic then equatorial coordinates, one block.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "fixed_stars",
  span: { min: 2, preferred: 2 },
  build: (p) => [grid(p, {
    name: "text",
    nomencl: "text",
    lon: { atom: "position", frame: "ecliptic" },
    house: { atom: "house", frame: "ecliptic" },
    lat: { atom: "angle", frame: "ecliptic" },
    ra: { atom: "angle", frame: "equator" },
    decl: { atom: "angle", frame: "equator" },
  })],
};

export default tile;
