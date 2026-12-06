// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Phasis: Grid, the planet, its heliacal phase, the day and that day's offset
// from the chart's day. Only planets with a phase in the window have a row.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "phasis",
  span: { min: 1, preferred: 1 },
  build: (p) => [grid(p, { body: "lead", phasis: "text", date: "date", days: "number" })],
};

export default tile;
