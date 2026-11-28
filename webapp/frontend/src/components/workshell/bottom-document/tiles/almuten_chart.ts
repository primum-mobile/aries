// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Almuten chart: Ledger. Significators, Essential scores (sum), Shares; gap;
// House / Phase / Day ruler / Hour ruler scores, Accidental scores (sum); gap;
// Grand scores (sum). Labels as the payload sends them.
import type { GenericTableCell, GenericTableRow } from "@/lib/daemon/client";

import { cellText, sectionOf, textCell, type KCol, type KGroup, type KRow, type TileDef } from "../kit";

const PLANETS = ["p0", "p1", "p2", "p3", "p4", "p5", "p6"];
// Sentence case from the payload's own words ("House Scores" -> "House scores"),
// in English only (German nouns keep their capitals).
// Short labels from the payload's words: the day and hour rulers keep "ruler".
const SHORT: Record<string, string> = { "Total Shares": "Shares" };

const tile: TileDef = {
  id: "almuten_chart",
  span: { min: 2, preferred: 2 },
  // Shares its column widths with the other almuten tile, so the two align when stacked.
  family: "almuten",
  build: (p, { locale }) => {
    const sentence = (text: string) => (locale === "en" ? text.charAt(0) + text.slice(1).toLowerCase() : text);
    const ess = sectionOf(p, "essentials");
    const totals = sectionOf(p, "totals");
    if (!ess) return [];
    const columns: KCol[] = ess.columns.map((column) => ({
      id: column.id,
      heading: column.id === "degwins" ? sentence(column.label) : column.label,
      headingGlyph: column.headerGlyph,
      headingColorRole: column.colorRole,
      headingColorHex: column.colorHex,
      atom: column.id === "sig" ? "lead" : column.id === "lon" ? "position" : column.id === "degwins" ? "text" : "score",
      frame: column.id === "sig" || column.id === "lon" ? "subject" : column.id === "degwins" ? "result" : "scores",
    }));
    const at = (id: string) => columns.findIndex((column) => column.id === id);
    const scoreRow = (key: string, label: string, byPlanet: Record<string, GenericTableCell | undefined>, sum: boolean): KRow => {
      const cells: (GenericTableCell | undefined)[] = columns.map(() => undefined);
      for (const id of PLANETS) cells[at(id)] = byPlanet[id];
      return { key, label: textCell(sentence(locale === "en" ? SHORT[label] ?? label : label)), cells, sum };
    };
    const essRow = (suffix: string) => ess.rows.find((row) => String(row.id).endsWith(suffix));
    const byPlanetOf = (row?: GenericTableRow) => (row ? Object.fromEntries(PLANETS.map((id) => [id, row.cells[at(id)]])) : {});
    const totalRow = (id: string) => totals?.rows.find((row) => row.id === id);
    const fromTotals = (id: string) => {
      const row = totalRow(id);
      return row ? Object.fromEntries(PLANETS.map((pid, i) => [pid, row.cells[i + 1]])) : {};
    };
    const significators: KRow[] = ess.rows
      .filter((row) => !String(row.id).endsWith(":shares") && !String(row.id).endsWith(":scores"))
      .map((row) => ({ key: String(row.id), cells: row.cells }));
    const essential: KGroup = {
      key: "essential",
      rows: [
        ...significators,
        scoreRow("ess", cellText(totalRow("tot:ess")?.cells[0]) || cellText(essRow(":scores")?.cells[0]), byPlanetOf(essRow(":scores")), true),
        scoreRow("shares", cellText(essRow(":shares")?.cells[0]), byPlanetOf(essRow(":shares")), false),
      ],
    };
    const accidental: KGroup = { key: "accidental", rows: [] };
    // Accidental sections are optional (the option can be off): without them only the essential block shows.
    for (const id of ["acc-houses", "acc-phases", "acc-day", "acc-hour"]) {
      const section = sectionOf(p, id);
      if (!section) continue;
      const byPlanet: Record<string, GenericTableCell | undefined> = {};
      section.columns.forEach((column, i) => { byPlanet[column.id.replace(`${id}-`, "")] = section.rows[0]?.cells[i]; });
      accidental.rows.push(scoreRow(id, section.title ?? id, byPlanet, false));
    }
    if (!accidental.rows.length) return [{ archetype: "ledger", columns, groups: [essential] }];
    accidental.rows.push(scoreRow("acc", cellText(totalRow("tot:acc")?.cells[0]), fromTotals("tot:acc"), true));
    const grand: KGroup = { key: "grand", rows: [scoreRow("grand", cellText(totalRow("tot:grand")?.cells[0]), fromTotals("tot:grand"), true)] };
    return [{ archetype: "ledger", columns, groups: [essential, accidental, grand] }];
  },
};

export default tile;
