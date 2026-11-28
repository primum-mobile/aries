// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Zodiacal parallels: Grid; parallel and contraparallel longitudes with their houses.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "zodpars",
  span: { min: 1, preferred: 1 },
  // Same structure as antiscia: a frame line between the parallel pair and the contraparallel pair.
  build: (p) => [
    grid(p, {
      body: "lead",
      parallel: { atom: "position", frame: "parallel" },
      parallel_house: { atom: "house", frame: "parallel" },
      contra: { atom: "position", frame: "contra", headingKey: "bottomPane.doc.contra" },
      contra_house: { atom: "house", frame: "contra" },
    }),
  ],
};

export default tile;
