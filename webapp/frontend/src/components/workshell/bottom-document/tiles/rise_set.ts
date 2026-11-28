// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Rise and set: Grid, the body and its four transit times.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "rise_set",
  span: { min: 1, preferred: 1 },
  build: (p) => [grid(p, { body: "lead", rise: "time", mc: "time", set: "time", ic: "time" })],
};

export default tile;
