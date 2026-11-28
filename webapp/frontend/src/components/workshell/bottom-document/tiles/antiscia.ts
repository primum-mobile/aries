// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Antiscia: Grid; antiscion and contra-antiscion longitudes with their houses.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "antiscia",
  span: { min: 1, preferred: 1 },
  build: (p) => [
    grid(p, {
      body: "lead",
      ant_lon: { atom: "position", frame: "antiscion" },
      ant_house: { atom: "house", frame: "antiscion" },
      contra_lon: { atom: "position", frame: "contra", headingKey: "bottomPane.doc.contra" },
      contra_house: { atom: "house", frame: "contra" },
    }),
  ],
};

export default tile;
