// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Zodiacal parallels: Grid; each body's two parallel and two contraparallel longitudes.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "zodpars",
  span: { min: 1, preferred: 1 },
  // A frame line between the parallel pair and the contraparallel pair; each pair has one heading.
  build: (p) => [
    grid(p, {
      body: "lead",
      parallel: { atom: "position", frame: "parallel" },
      parallel_2: { atom: "position", frame: "parallel", heading: "" },
      contra: { atom: "position", frame: "contra", headingKey: "bottomPane.doc.contra" },
      contra_2: { atom: "position", frame: "contra", heading: "" },
    }),
  ],
};

export default tile;
