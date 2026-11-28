// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Paranatellonta: planet (lead), star, the two angles, then the time difference.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "paranatellonta",
  span: { min: 1, preferred: 1 },
  build: (p) => [grid(p, { planet: "lead", star: "text", angles: "text", dt: "angle" })],
};

export default tile;
