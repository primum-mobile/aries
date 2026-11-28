// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Fixed stars aspects: Grid in point groups with a hanging lead, two blocks at two tracks.
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "fixed_stars_aspects",
  span: { min: 1, preferred: 2 },
  blocks: 2,
  build: (p) => [grid(p, { body: "lead", aspect: "glyph", star: "text", orb: "angle" }, { groupBy: true, hanging: true })],
};

export default tile;
