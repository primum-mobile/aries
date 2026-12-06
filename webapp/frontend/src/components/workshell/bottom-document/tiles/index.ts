// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The bottom-pane document's tile definitions: the kit tiles of the design
// (one file per table; the design lab's bottom-pane-tiles/ re-export them),
// and the generic Grid tile for every other table. Almuten chart and Lunar
// mansions are custom tiles (`render`), with their kit tiles as the one-track
// fallback.
import type { TileDef } from "../kit";
import almuten_chart from "./almuten-chart-legacy";
import almuten_zodiacal from "./almuten_zodiacal";
import antiscia from "./antiscia";
import ascensional_times from "./ascensional_times";
import dodecatemoria from "./dodecatemoria";
import fixed_stars from "./fixed_stars";
import fixed_stars_aspects from "./fixed_stars_aspects";
import fixed_stars_parallels from "./fixed_stars_parallels";
import { genericTile } from "./generic";
import lunar_mansions from "./lunar-scale";
import midpoints from "./midpoints";
import misc from "./misc";
import mundane_positions from "./mundane_positions";
import paranatellonta from "./paranatellonta";
import phasis from "./phasis";
import planetary_hours from "./planetary_hours";
import planetary_years from "./planetary_years";
import rise_set from "./rise_set";
import speeds from "./speeds";
import zodpars from "./zodpars";

/** Tiles of their own, in the design's dense-packing order (the start of the
 * daemon's shipped order, table_catalog.BOTTOM_PANE_DOCUMENT_DEFAULT). */
export const KIT_TILES: TileDef[] = [
  fixed_stars, mundane_positions, fixed_stars_aspects, zodpars, planetary_hours, antiscia, rise_set,
  almuten_chart, lunar_mansions, dodecatemoria, almuten_zodiacal, speeds, misc, fixed_stars_parallels,
  paranatellonta,
];

/** Midpoints (group columns), Phasis, Ascensional times and Planetary years: their own tiles, after the design's order. */
const OWN = new Map([...KIT_TILES, midpoints, phasis, ascensional_times, planetary_years].map((def) => [def.id, def]));
const GENERIC = new Map<string, TileDef>();

/** The tile definition of a table: its own, else the generic Grid. */
export function tileDefFor(tableId: string): TileDef {
  const own = OWN.get(tableId);
  if (own) return own;
  let generic = GENERIC.get(tableId);
  if (!generic) {
    generic = genericTile(tableId);
    GENERIC.set(tableId, generic);
  }
  return generic;
}
