// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Almuten zodiacal: Grid in point groups, the ledger column grammar, one block.
import { grid, type KCol, type TileDef } from "../kit";

const PLANETS = ["p0", "p1", "p2", "p3", "p4", "p5", "p6"];
const score: Partial<KCol> & { atom: "score" } = { atom: "score", frame: "scores" };

const tile: TileDef = {
  id: "almuten_zodiacal",
  span: { min: 2, preferred: 2 },
  // Shares its column widths with the other almuten tile, so the two align when stacked.
  family: "almuten",
  build: (p) => {
    const section = p.sections?.[0] ?? p;
    return [grid(section, {
      sig: { atom: "lead", frame: "subject" },
      lon: { atom: "position", frame: "subject" },
      ...Object.fromEntries(PLANETS.map((id) => [id, score])),
      almuten: { atom: "text", frame: "result" },
    }, { groupBy: true })];
  },
};

export default tile;
