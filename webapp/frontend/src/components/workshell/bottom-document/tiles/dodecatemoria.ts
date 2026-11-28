// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Dodecatemoria: Grid (one block: two do not fit a 340 px track).
import { grid, type TileDef } from "../kit";

const tile: TileDef = {
  id: "dodecatemoria",
  span: { min: 1, preferred: 1 },
  build: (p) => [grid(p, { body: "lead", dodec: "position", house: "house" })],
};

export default tile;
