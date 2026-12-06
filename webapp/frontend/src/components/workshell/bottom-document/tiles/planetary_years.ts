// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Planetary years: Grid, the planet and its minor, mean and major years.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "planetary_years",
  span: { min: 1, preferred: 1 },
  build: (p) => [grid(p, { planet: "lead", minor: "number", mean: "number", major: "number" })],
};

export default tile;
