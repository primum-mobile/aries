// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Ascensional times: Grid, the sign, its rising time (the age reading), years
// per degree, clock time and the cumulative oblique ascension, in that order.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "ascensional_times",
  span: { min: 1, preferred: 1 },
  build: (p) => [grid(p, { sign: "lead", rising: "number", per_degree: "number", hours: "time", oblique: "number" })],
};

export default tile;
