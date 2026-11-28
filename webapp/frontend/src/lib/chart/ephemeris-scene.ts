// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// What the Graphic Ephemeris shows, independent of time: mode, toggles,
// planets and labels. The painters, the hit test and the view share it.

import type { EphemerisEclipseHaloTune } from "./ephemeris-eclipse-halo";
import type { EphemerisDisplayMode } from "./ephemeris-geometry";

export type EphemerisModulus = 360 | 90 | 45 | 30;
/** tiers: two inks; planets: each body's theme colour; chart: dignity colours. */
export type EphemerisInkMode = "tiers" | "planets" | "dignity";
/** Time Lord period colours: chart = the ruler's radix glyph colour;
 * curve = its curve's ink on the plate under the ink mode. */
export type EphemerisTimeLordColors = "chart" | "curve";
export type EphemerisDignity = "domicile" | "exaltation" | "detriment" | "fall" | "peregrine";

/** A curve's body. An asteroid (`family`) has no Morinus glyph: the plate
 * marks it with its name (`label`) in the text font. */
export type EphemerisScenePlanet = Readonly<{ id: number; glyph: string; color: string; family?: "asteroid"; label?: string }>;

export function isEphemerisAsteroid(planet: Readonly<{ family?: string }>): boolean {
  return planet.family === "asteroid";
}

/** The shown asteroids' names, in scene order: the labels the plate lays
 * its gutter out for (an asteroid pick can widen it). */
export function ephemerisShownAsteroidLabels(scene: Pick<EphemerisScene, "planets" | "visible">): readonly string[] {
  const out: string[] = [];
  for (const planet of scene.planets ?? []) {
    if (isEphemerisAsteroid(planet) && scene.visible?.[planet.id]) out.push(planet.label ?? "");
  }
  return out;
}

export type EphemerisScene = Readonly<{
  mode: EphemerisDisplayMode;
  planets: readonly EphemerisScenePlanet[];
  visible: Readonly<Record<number, boolean>>;
  signGlyphs: readonly string[];
  signNames: readonly string[];
  monthLabels: readonly string[];
  showGrid: boolean;
  /** Longitude ingress/outgress sign glyphs on the curves. */
  showIngresses: boolean;
  /** Station letters (R/D in longitude, N/S at declination turns) and their
   * hover snap; absent reads as on. */
  showStations?: boolean;
  showLunations: boolean;
  lunationLabels: Readonly<{ new: string; full: string }>;
  /** Localized one-letter eclipse marks drawn on the lunation disc. */
  eclipseLetters?: Readonly<{ solar: string; lunar: string }>;
  /** The eclipse halo around each eclipse lunation (absent: none). */
  eclipseHalo?: EphemerisEclipseHaloTune;
  /** Build the halo pictures exactly now (Save as image); live frames build them asynchronously. */
  eclipseHaloExact?: boolean;
  outOfBoundsLabel: string;
  /** Localized one-letter marks at a declination turn (northern and
   * southern extremum); absent, the turns carry none. */
  declinationTurnLetters?: Readonly<{ north: string; south: string }>;
  /** Longitude mode only; declination ignores it. */
  modulus: EphemerisModulus;
  inkMode: EphemerisInkMode;
  /** Hovered curve, painted last in the signal colour. */
  highlightPlanetId: number | null;
  /** Twelve essential dignities per planet, sign 0..11. */
  dignityBySign: Readonly<Record<number, readonly EphemerisDignity[]>>;
  /** Theme/options: individual body colours instead of dignity colours. */
  usePlanetColors: boolean;
  /** Table and planet labels on the right, degree ruler on the left. */
  mirrored?: boolean;
  /** Declination: the dashed 0° equator through the plot, marked on both limbs. */
  showEquator?: boolean;
  /** Declination: the year's ±out-of-bounds limit ruled and tinted beyond. */
  showOutOfBoundsRange?: boolean;
  /** Declination: sign pairs between the sign-cusp declinations in the table. */
  showSignBands?: boolean;
  /** Longitude: the radix layer (Tab) — natal lines, their label column
   * beyond the degree ruler, and the exact-crossing rings. */
  showRadix?: boolean;
  /** Longitude: planet-to-planet contacts as aspect glyphs (Tab or not). */
  showPlanetContacts?: boolean;
  /** Longitude, radix on: each natal point's ± orb as a tint (Orb bands). */
  showRadixBands?: boolean;
  /** Longitude, radix and reading line on: each natal line's glyph at the
   * reading line (default on). */
  showRadixReadingGlyphs?: boolean;
  /** Longitude, radix on: the label column's natal marks in the ink mode's
   * colour; the lines stay in the one radix ink (default off). */
  colorRadixLabels?: boolean;
  /** Longitude, orb bands on: each band in its point's ink-mode colour
   * instead of the radix ink (default off). */
  colorRadixBands?: boolean;
  /** The bands' orb in degrees: the options' midpoint orb (ringorb_midpoints). */
  radixBandOrb?: number;
  /** The natal point under the pointer or pinned: forward; the rest recede
   * only when it is pinned (hover never dims). */
  radixFocusKey?: string | null;
  /** The focus is a click (pinned), not only the pointer: its glyphs move
   * from the date line to the sides and the other lines recede. */
  radixFocusPinned?: boolean;
  /** The reading line: a fixed signal hairline at the plot centre marking
   * the document's current moment (the camera centre), with its date tagged
   * on the time axis; the header then names that date. */
  showNowLine?: boolean;
  /** Localized date for the reading line's tag. */
  nowLineLabel?: (jd: number) => string;
  /** Localized day, month and year of a moment: the hover flag's date
   * (every hover kind). Absent: the hit test's own day-month-year label. */
  dateLabel?: (jd: number) => string;
  /** Localized technical header, composed by the view, for the date it
   * names: the reading line's when shown, else the left edge. */
  headerText: (jd: number) => string;
  /** The view's header controls (CSS px): set at the header band's
   * right end, the band's height; the band keeps their width clear of the
   * header text. Absent = no controls on the plate. */
  headerControls?: EphemerisHeaderControls;
}>;

export type EphemerisHeaderControls = Readonly<{ width: number }>;

/** One device-scaled 2D surface: CSS size plus pixels per CSS px. */
export type EphemerisSurface = Readonly<{
  ctx: CanvasRenderingContext2D;
  width: number;
  height: number;
  dpr: number;
}>;
