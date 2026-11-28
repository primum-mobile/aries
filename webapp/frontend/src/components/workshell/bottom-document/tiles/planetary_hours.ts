// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Planetary hours: Grid in two blocks (day, night); End is the next Start, so it is not shown.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "planetary_hours",
  span: { min: 1, preferred: 1 },
  blocks: 2,
  build: (p) => [grid(p, { idx: "lead", ruler: "glyph", start: "time" })],
};

export default tile;
