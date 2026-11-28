// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris view settings, one record per ephemeris document: the
// single owner every surface reads and writes (the plate's context menu, the
// view-controls pane, later Settings rows). The plate seeds a document's
// record from the daemon's view state (ephemeris_service.state_for_radix) and
// registers a persister; `update` merges a patch and hands the fresh record
// to that persister, which writes the daemon state (global view preferences
// in options.graphic_ephemeris_view, camera and natal picks per radix). The
// camera is not here: it moves every frame and stays with the plate.

import { create } from "zustand";

import type { EphemerisDisplayMode } from "@/lib/chart/ephemeris-geometry";
import type { EphemerisInkMode, EphemerisModulus, EphemerisTimeLordColors } from "@/lib/chart/ephemeris-scene";
import type { EphemerisEventTagRow } from "@/lib/chart/ephemeris-event-colors";
import type { EphemerisTimeLordTechnique, EphemerisViewState } from "@/lib/daemon/client";

export const EPHEMERIS_MODULI: readonly EphemerisModulus[] = [360, 90, 45, 30];
export const DEFAULT_EPHEMERIS_MODULUS: EphemerisModulus = 45;
export const EPHEMERIS_INK_MODES: readonly EphemerisInkMode[] = ["tiers", "planets", "dignity"];
export const DEFAULT_EPHEMERIS_INK_MODE: EphemerisInkMode = "planets";
export const EPHEMERIS_TIME_LORD_COLORS: readonly EphemerisTimeLordColors[] = ["chart", "curve"];
export const DEFAULT_EPHEMERIS_TIME_LORD_COLORS: EphemerisTimeLordColors = "chart";
export const EPHEMERIS_TIME_LORD_COLOR_LABEL_KEYS: Readonly<Record<EphemerisTimeLordColors, string>> = {
  chart: "ephem.periodColorsChart",
  curve: "ephem.periodColorsCurve",
};
/** Zodiacal releasing levels the lane paints: 1 = L1 only, n = L1 through Ln.
 * The lane payload carries every level, so a depth change only repaints. */
export type EphemerisZrDepth = 1 | 2 | 3 | 4;
export const EPHEMERIS_ZR_DEPTHS: readonly EphemerisZrDepth[] = [1, 2, 3, 4];
export const DEFAULT_EPHEMERIS_ZR_DEPTH: EphemerisZrDepth = 2;
/** The other techniques with sub-levels and their deepest level: the lane
 * shows levels 1 through its depth (absent = every level). Like the
 * releasing depth, a display choice over the levels the payload carries. */
export type EphemerisTimeLordDepthTechnique = "profections" | "vimshottari" | "decennials" | "firdaria";
export const EPHEMERIS_TIME_LORD_LEVELS: Readonly<Record<EphemerisTimeLordDepthTechnique, number>> = Object.freeze({
  profections: 2,
  vimshottari: 3,
  decennials: 3,
  firdaria: 2,
});
/** Each technique's levels drawer, worded as the releasing lane's. */
export const EPHEMERIS_TIME_LORD_DEPTH_MENU_KEYS: Readonly<Record<EphemerisTimeLordDepthTechnique, string>> = Object.freeze({
  profections: "ephem.profectionSubPeriods",
  vimshottari: "ephem.vimshottariSubPeriods",
  decennials: "ephem.decennialSubPeriods",
  firdaria: "ephem.firdariaSubPeriods",
});
export type EphemerisTimeLordDepths = Readonly<Partial<Record<EphemerisTimeLordDepthTechnique, number>>>;

export function isEphemerisTimeLordDepthTechnique(technique: string): technique is EphemerisTimeLordDepthTechnique {
  return Object.prototype.hasOwnProperty.call(EPHEMERIS_TIME_LORD_LEVELS, technique);
}

/** The depths 1 .. deepest a technique's drawer offers. */
export function ephemerisTimeLordDepthChoices(technique: EphemerisTimeLordDepthTechnique): readonly number[] {
  return Array.from({ length: EPHEMERIS_TIME_LORD_LEVELS[technique] }, (_, index) => index + 1);
}

/** A technique's depth shown: its stored choice, else every level. */
export function ephemerisTimeLordDepthOf(depths: EphemerisTimeLordDepths, technique: EphemerisTimeLordDepthTechnique): number {
  return depths[technique] ?? EPHEMERIS_TIME_LORD_LEVELS[technique];
}
/** Primary direction orb on the time axis, months either side of a hit (0 = none). */
export const EPHEMERIS_PD_ORB_MONTHS_MAX = 12;
export const DEFAULT_EPHEMERIS_PD_ORB_MONTHS = 2;
/** Primary directions on the timeline: the PD list's direct rows, converse rows or both. */
export type EphemerisPdDirection = "direct" | "converse" | "both";
export const EPHEMERIS_PD_DIRECTIONS: readonly EphemerisPdDirection[] = ["direct", "converse", "both"];
export const DEFAULT_EPHEMERIS_PD_DIRECTION: EphemerisPdDirection = "both";
/** Whose directions the lane draws: the releaser's rows only (its marks match
 * its term periods) or every list significator's. */
export type EphemerisPdSignificators = "releaser" | "all";
export const EPHEMERIS_PD_SIGNIFICATORS: readonly EphemerisPdSignificators[] = ["releaser", "all"];
export const DEFAULT_EPHEMERIS_PD_SIGNIFICATORS: EphemerisPdSignificators = "releaser";
export const EPHEMERIS_PD_SIGNIFICATORS_LABEL_KEYS: Readonly<Record<EphemerisPdSignificators, string>> = {
  releaser: "ephem.pdReleaserOnly",
  all: "ephem.pdAllSignificators",
};
/** Each choice's label: the Primary Directions list's own direction choices. */
export const EPHEMERIS_PD_DIRECTION_LABEL_KEYS: Readonly<Record<EphemerisPdDirection, string>> = {
  direct: "dirview.direct",
  converse: "dirview.converse",
  both: "dirview.both",
};
/** Time Lord period fill, percent of the lanes' base fill alpha (0 = frames only). */
export const EPHEMERIS_TIME_LORD_FILL_MAX = 100;
export const DEFAULT_EPHEMERIS_TIME_LORD_FILL = 100;
/** Time Lord row size, percent of each lane's natural height (one value for
 * every technique; an open technique draws at least at 100 %). */
export const EPHEMERIS_TIME_LORD_HEIGHT_MIN = 15;
export const EPHEMERIS_TIME_LORD_HEIGHT_MAX = 300;
export const DEFAULT_EPHEMERIS_TIME_LORD_HEIGHT = 100;
/** Stored steps per percent of row size (0.1 %): one step moves a six-lane
 * strip by well under a pixel, so the sash's release lands where it was. */
export const EPHEMERIS_TIME_LORD_HEIGHT_STEPS_PER_PERCENT = 10;

/** A row size as stored: 15–300 %, to 0.1 %. The sash rounds once, here, at release. */
export function storedEphemerisTimeLordHeight(percent: number): number {
  const clamped = Math.min(Math.max(percent, EPHEMERIS_TIME_LORD_HEIGHT_MIN), EPHEMERIS_TIME_LORD_HEIGHT_MAX);
  return Math.round(clamped * EPHEMERIS_TIME_LORD_HEIGHT_STEPS_PER_PERCENT) / EPHEMERIS_TIME_LORD_HEIGHT_STEPS_PER_PERCENT;
}
/** The stored height of the Time Lord strip: a fraction of the Graphic Ephemeris pane, so a window resize keeps
 * it in proportion; 0 = none stored yet (the strip starts as its lanes at
 * the old row size, `timeLordHeight`, capped). Steps per unit: 10⁻⁶ of a
 * pane is far under a pixel, so the sash's release lands where it was. */
export const EPHEMERIS_TIME_LORD_STRIP_STEPS = 1_000_000;

/** A strip height as stored: 0 (none), else (0, 1] to 10⁻⁶. The sash rounds once, here, at release. */
export function storedEphemerisTimeLordStripHeight(fraction: number): number {
  if (!Number.isFinite(fraction) || fraction <= 0) return 0;
  return Math.max(1, Math.round(Math.min(fraction, 1) * EPHEMERIS_TIME_LORD_STRIP_STEPS)) / EPHEMERIS_TIME_LORD_STRIP_STEPS;
}
/** Each depth's label, read with `{ level: depth }`: "L1", then "L1–L2" .. "L1–L4". */
export const EPHEMERIS_ZR_DEPTH_LABEL_KEYS: Readonly<Record<EphemerisZrDepth, string>> = {
  1: "timelord.zrLevelToken",
  2: "ephem.zrDepthRange",
  3: "ephem.zrDepthRange",
  4: "ephem.zrDepthRange",
};
/** Lane order under the plate (each lane's side label: its full name, a
 * middle form where the full one is long and the short one very short, the
 * short form; the band paints the longest that fits): primary directions first (their hit stems
 * rise into the events row without crossing another lane), profections right
 * below, zodiacal releasing, then Vimshottari, decennials and firdaria. A
 * lane that is off is skipped. */
export const EPHEMERIS_TIME_LORDS = [
  {
    technique: "circumambulation", setting: "showCircumambulation",
    labelKey: "ephem.timeLordPrimaryDirections", shortLabelKey: "ephem.laneShortPrimaryDirections",
  },
  {
    technique: "profections", setting: "showProfections",
    labelKey: "table.profections_table", shortLabelKey: "ephem.laneShortProfections",
  },
  {
    technique: "zodiacal_releasing", setting: "showZodiacalReleasing",
    labelKey: "table.zodiacal_releasing", middleLabelKey: "ephem.laneMiddleZodiacalReleasing", shortLabelKey: "ephem.laneShortZodiacalReleasing",
  },
  {
    technique: "vimshottari", setting: "showVimshottari",
    labelKey: "table.vimshottari", middleLabelKey: "ephem.laneMiddleVimshottari", shortLabelKey: "ephem.laneShortVimshottari",
  },
  {
    technique: "decennials", setting: "showDecennials",
    labelKey: "table.decennials", shortLabelKey: "ephem.laneShortDecennials",
  },
  {
    technique: "firdaria", setting: "showFirdaria",
    labelKey: "table.firdaria", shortLabelKey: "ephem.laneShortFirdaria",
  },
] as const satisfies readonly {
  technique: EphemerisTimeLordTechnique; setting: string; labelKey: string; middleLabelKey?: string; shortLabelKey: string;
}[];

export type EphemerisViewSettings = Readonly<{
  mode: EphemerisDisplayMode;
  showGrid: boolean;
  showIngresses: boolean;
  /** Station letters: R/D at longitude stations, N/S at declination turns. */
  showStations: boolean;
  showLunations: boolean;
  mirrored: boolean;
  showEquator: boolean;
  showOutOfBoundsRange: boolean;
  showSignBands: boolean;
  showRadix: boolean;
  showFastContacts: boolean;
  showPlanetContacts: boolean;
  hoverLineColors: boolean;
  showNowLine: boolean;
  showRadixBands: boolean;
  showRadixReadingGlyphs: boolean;
  colorRadixLabels: boolean;
  colorRadixBands: boolean;
  /** The radix's saved events as flags on the plot (default on). */
  showChartEvents: boolean;
  /** The events timeline under the plate (default off). */
  showEventTimeline: boolean;
  showZodiacalReleasing: boolean;
  showProfections: boolean;
  showCircumambulation: boolean;
  showVimshottari: boolean;
  showDecennials: boolean;
  showFirdaria: boolean;
  /** The primary-directions lane as term-lord bounds (default) or one plain band of contacts (display only). */
  circumBounds: boolean;
  /** Tag ids whose events the plate hides (EPHEMERIS_UNTAGGED_EVENTS for
   * untagged events); a new tag shows. Per radix. */
  hiddenEventTags: readonly string[];
  modulus: EphemerisModulus;
  inkMode: EphemerisInkMode;
  /** Time Lord period colours (display only; never a refetch). */
  timeLordColors: EphemerisTimeLordColors;
  /** Zodiacal releasing levels shown (display only; never a refetch). */
  zrDepth: EphemerisZrDepth;
  /** Levels shown by profections, Vimshottari, decennials and firdaria
   * (absent = every level; display only; never a refetch). */
  timeLordDepths: EphemerisTimeLordDepths;
  /** Primary direction orb on the time axis, whole months 0–12 (display only; never a refetch). */
  pdOrbMonths: number;
  /** Primary directions drawn: direct, converse or both (display only; never a refetch). */
  pdDirection: EphemerisPdDirection;
  /** Primary directions of the releaser only, or of every significator (display only; never a refetch). */
  pdSignificators: EphemerisPdSignificators;
  /** Time Lord period fill, percent 0–100 of the base fill (display only; never a refetch). */
  timeLordFill: number;
  /** The old stored Time Lord row size, percent 15–300 (to 0.1 %): read only
   * as the migration while no strip height is stored (the strip starts as
   * its lanes at this size); the row size drawn is derived from the strip's
   * height each layout. Display only; never a refetch. */
  timeLordHeight: number;
  /** The Time Lord strip's height, a fraction of the pane (0 = none stored;
   * see storedEphemerisTimeLordStripHeight): the sash's one number, the
   * lanes fill it. Display only; never a refetch. */
  timeLordStripHeight: number;
  /** Techniques open at full size while the others rest at the row size (display only). */
  timeLordsOpen: readonly EphemerisTimeLordTechnique[];
  /** Techniques collapsed to a sliver at every row size (display only; never also open). */
  timeLordsCollapsed: readonly EphemerisTimeLordTechnique[];
  /** The Time Lord band's sash state: 0 = the plot shows and the band is as
   * tall as its lanes (up to the plot at its minimum); 1 = timeline only; display only. */
  timeLordBandShare: number;
  /** The Time Lord band sits above the plate instead of under it (display only). */
  timeLordsAbove: boolean;
  /** Converse transits: the plate's curves and marks are the bodies at the
   * date mirrored across the radix moment (a series change: its own blocks
   * under its own data key, never a display refresh). Default off. */
  converseTransits: boolean;
  /** Stored planet choices; a planet without one follows its mode default. */
  visibleOverrides: Readonly<Record<number, boolean>>;
  /** The Asteroids drawer's picks by body id, one set for both modes; an
   * asteroid without one is off. */
  visibleAsteroids: Readonly<Record<number, boolean>>;
  /** Stored natal point choices; absent keys follow the point's default. */
  radixPointOverrides: Readonly<Record<string, boolean>>;
}>;

export const DEFAULT_EPHEMERIS_VIEW_SETTINGS: EphemerisViewSettings = Object.freeze({
  mode: "longitude",
  showGrid: true,
  showIngresses: false,
  showStations: true,
  showLunations: true,
  mirrored: false,
  showEquator: true,
  showOutOfBoundsRange: false,
  showSignBands: false,
  showRadix: false,
  showFastContacts: false,
  showPlanetContacts: false,
  hoverLineColors: false,
  showNowLine: true,
  showRadixBands: false,
  showRadixReadingGlyphs: true,
  colorRadixLabels: false,
  colorRadixBands: false,
  showChartEvents: true,
  showEventTimeline: false,
  showZodiacalReleasing: false,
  showProfections: false,
  showCircumambulation: false,
  showVimshottari: false,
  showDecennials: false,
  showFirdaria: false,
  circumBounds: true,
  hiddenEventTags: Object.freeze([]),
  modulus: DEFAULT_EPHEMERIS_MODULUS,
  inkMode: DEFAULT_EPHEMERIS_INK_MODE,
  timeLordColors: DEFAULT_EPHEMERIS_TIME_LORD_COLORS,
  zrDepth: DEFAULT_EPHEMERIS_ZR_DEPTH,
  timeLordDepths: Object.freeze({}),
  pdOrbMonths: DEFAULT_EPHEMERIS_PD_ORB_MONTHS,
  pdDirection: DEFAULT_EPHEMERIS_PD_DIRECTION,
  pdSignificators: DEFAULT_EPHEMERIS_PD_SIGNIFICATORS,
  timeLordFill: DEFAULT_EPHEMERIS_TIME_LORD_FILL,
  timeLordHeight: DEFAULT_EPHEMERIS_TIME_LORD_HEIGHT,
  timeLordStripHeight: 0,
  timeLordsOpen: Object.freeze([]),
  timeLordsCollapsed: Object.freeze([]),
  timeLordBandShare: 0,
  timeLordsAbove: false,
  converseTransits: false,
  visibleOverrides: Object.freeze({}),
  visibleAsteroids: Object.freeze({}),
  radixPointOverrides: Object.freeze({}),
});

/** Boolean settings and their daemon view-state field. */
const BOOLEAN_FIELDS = [
  ["showGrid", "show_grid"],
  ["showIngresses", "show_ingresses"],
  ["showStations", "show_stations"],
  ["showLunations", "show_lunations"],
  ["mirrored", "mirrored"],
  ["showEquator", "show_equator"],
  ["showOutOfBoundsRange", "show_oob_range"],
  ["showSignBands", "show_sign_bands"],
  ["showRadix", "show_radix"],
  ["showFastContacts", "show_fast_contacts"],
  ["showPlanetContacts", "show_planet_contacts"],
  ["hoverLineColors", "hover_line_colors"],
  ["showNowLine", "show_now_line"],
  ["showRadixBands", "show_radix_bands"],
  ["showRadixReadingGlyphs", "show_radix_reading_glyphs"],
  ["colorRadixLabels", "color_radix_labels"],
  ["colorRadixBands", "color_radix_bands"],
  ["showChartEvents", "show_chart_events"],
  ["showEventTimeline", "show_event_timeline"],
  ["showZodiacalReleasing", "show_zodiacal_releasing"],
  ["showProfections", "show_profections"],
  ["showCircumambulation", "show_circumambulation"],
  ["showVimshottari", "show_vimshottari"],
  ["showDecennials", "show_decennials"],
  ["showFirdaria", "show_firdaria"],
  ["circumBounds", "circumambulation_bounds"],
  ["timeLordsAbove", "time_lords_above"],
  ["converseTransits", "converse_transits"],
] as const satisfies readonly (readonly [keyof EphemerisViewSettings, keyof EphemerisViewState])[];

type BooleanSetting = (typeof BOOLEAN_FIELDS)[number][0];

export function seededEphemerisModulus(state: EphemerisViewState | undefined): EphemerisModulus {
  const value = Number(state?.modulus);
  return EPHEMERIS_MODULI.find((m) => m === value) ?? DEFAULT_EPHEMERIS_MODULUS;
}

export function seededEphemerisInkMode(state: EphemerisViewState | undefined): EphemerisInkMode {
  return EPHEMERIS_INK_MODES.find((m) => m === state?.ink_mode) ?? DEFAULT_EPHEMERIS_INK_MODE;
}

export function seededEphemerisTimeLordColors(state: EphemerisViewState | undefined): EphemerisTimeLordColors {
  return EPHEMERIS_TIME_LORD_COLORS.find((m) => m === state?.time_lord_colors) ?? DEFAULT_EPHEMERIS_TIME_LORD_COLORS;
}

export function seededEphemerisZrDepth(state: EphemerisViewState | undefined): EphemerisZrDepth {
  return EPHEMERIS_ZR_DEPTHS.find((d) => d === state?.zr_depth) ?? DEFAULT_EPHEMERIS_ZR_DEPTH;
}

export function seededEphemerisTimeLordDepths(state: EphemerisViewState | undefined): EphemerisTimeLordDepths {
  const stored = state?.time_lord_depths;
  const depths: Partial<Record<EphemerisTimeLordDepthTechnique, number>> = {};
  if (stored && typeof stored === "object" && !Array.isArray(stored)) {
    for (const [technique, deepest] of Object.entries(EPHEMERIS_TIME_LORD_LEVELS) as [EphemerisTimeLordDepthTechnique, number][]) {
      const value = stored[technique];
      if (typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= deepest) depths[technique] = value;
    }
  }
  return Object.freeze(depths);
}

/** One technique's depth set; every level drops the stored choice. */
export function ephemerisTimeLordDepthPatch(
  depths: EphemerisTimeLordDepths,
  technique: EphemerisTimeLordDepthTechnique,
  depth: number,
): Partial<EphemerisViewSettings> {
  const next: Partial<Record<EphemerisTimeLordDepthTechnique, number>> = { ...depths };
  if (depth >= EPHEMERIS_TIME_LORD_LEVELS[technique]) delete next[technique];
  else next[technique] = Math.max(1, Math.round(depth));
  return { timeLordDepths: Object.freeze(next) };
}

export function seededEphemerisPdOrbMonths(state: EphemerisViewState | undefined): number {
  const value = state?.pd_orb_months;
  return Number.isInteger(value) && value! >= 0 && value! <= EPHEMERIS_PD_ORB_MONTHS_MAX ? value! : DEFAULT_EPHEMERIS_PD_ORB_MONTHS;
}

export function seededEphemerisPdDirection(state: EphemerisViewState | undefined): EphemerisPdDirection {
  return EPHEMERIS_PD_DIRECTIONS.find((d) => d === state?.pd_direction) ?? DEFAULT_EPHEMERIS_PD_DIRECTION;
}

export function seededEphemerisPdSignificators(state: EphemerisViewState | undefined): EphemerisPdSignificators {
  return EPHEMERIS_PD_SIGNIFICATORS.find((d) => d === state?.pd_significators) ?? DEFAULT_EPHEMERIS_PD_SIGNIFICATORS;
}

export function seededEphemerisTimeLordFill(state: EphemerisViewState | undefined): number {
  const value = state?.time_lord_fill;
  return Number.isInteger(value) && value! >= 0 && value! <= EPHEMERIS_TIME_LORD_FILL_MAX ? value! : DEFAULT_EPHEMERIS_TIME_LORD_FILL;
}

export function seededEphemerisTimeLordHeight(state: EphemerisViewState | undefined): number {
  const value = state?.time_lord_height;
  return typeof value === "number" && Number.isFinite(value) && value >= EPHEMERIS_TIME_LORD_HEIGHT_MIN && value <= EPHEMERIS_TIME_LORD_HEIGHT_MAX
    ? storedEphemerisTimeLordHeight(value)
    : DEFAULT_EPHEMERIS_TIME_LORD_HEIGHT;
}

/** The stored strip height: (0, 1] read back on the stored grid, else 0 (none). */
export function seededEphemerisTimeLordStripHeight(state: EphemerisViewState | undefined): number {
  const value = state?.time_lord_strip_height;
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= 1 ? storedEphemerisTimeLordStripHeight(value) : 0;
}

export function seededEphemerisTimeLordsOpen(state: EphemerisViewState | undefined): readonly EphemerisTimeLordTechnique[] {
  const open = new Set(Array.isArray(state?.time_lords_open) ? state.time_lords_open : []);
  return Object.freeze(EPHEMERIS_TIME_LORDS.map((entry) => entry.technique).filter((technique) => open.has(technique)));
}

/** The band's stored state: 1 timeline only, else 0 (the plot shows). A share
 * between the two (an older sash height) reads as 0: the band is its lanes. */
export function seededEphemerisTimeLordBandShare(state: EphemerisViewState | undefined): number {
  return state?.time_lord_band_share === 1 ? 1 : 0;
}

/** Stored collapsed techniques: known ones, in lane order, never one also open. */
export function seededEphemerisTimeLordsCollapsed(state: EphemerisViewState | undefined): readonly EphemerisTimeLordTechnique[] {
  const collapsed = new Set(Array.isArray(state?.time_lords_collapsed) ? state.time_lords_collapsed : []);
  const open = new Set(seededEphemerisTimeLordsOpen(state));
  return Object.freeze(EPHEMERIS_TIME_LORDS.map((entry) => entry.technique).filter((t) => collapsed.has(t) && !open.has(t)));
}

const inLaneOrder = (set: ReadonlySet<EphemerisTimeLordTechnique>) =>
  Object.freeze(EPHEMERIS_TIME_LORDS.map((entry) => entry.technique).filter((t) => set.has(t)));

/** A lane is big when it is drawn at 100 % or more: not collapsed, and the
 * row size is at least 100 % or it is open. Otherwise it is small. */
export function ephemerisTimeLordLaneIsBig(
  lanes: Readonly<{ open: readonly EphemerisTimeLordTechnique[]; collapsed: readonly EphemerisTimeLordTechnique[]; rowPercent: number }>,
  technique: EphemerisTimeLordTechnique,
): boolean {
  if (lanes.collapsed.includes(technique)) return false;
  return lanes.rowPercent >= 100 || lanes.open.includes(technique);
}

/** The one lane toggle (its chevron, a sliver, a double-click, the lane
 * menu): it flips this one lane between small and big, pinning as little as
 * possible. At a row size of 100 % or more a lane is big by itself, so
 * collapsing pins it collapsed and expanding drops that pin; below 100 %
 * expanding pins it open and collapsing drops that pin. `solo` (Option-click)
 * makes this lane big and every other shown lane small, or clears both lists
 * when it is already the only big one. It never writes a size: the strip
 * keeps its height and the layout's derived row size refills it. */
export function ephemerisTimeLordLanePatch(
  lanes: Readonly<{
    open: readonly EphemerisTimeLordTechnique[];
    collapsed: readonly EphemerisTimeLordTechnique[];
    rowPercent: number;
    /** The techniques shown in the strip (solo collapses the others). */
    shown: readonly EphemerisTimeLordTechnique[];
  }>,
  technique: EphemerisTimeLordTechnique,
  next: "toggle" | "solo",
): Partial<EphemerisViewSettings> {
  const open = new Set(lanes.open);
  const collapsed = new Set(lanes.collapsed);
  const full = lanes.rowPercent >= 100;
  if (next === "solo") {
    const onlyBig = ephemerisTimeLordLaneIsBig(lanes, technique)
      && lanes.shown.every((t) => t === technique || !ephemerisTimeLordLaneIsBig(lanes, t));
    if (onlyBig) return { timeLordsOpen: inLaneOrder(new Set()), timeLordsCollapsed: inLaneOrder(new Set()) };
    return full
      ? { timeLordsOpen: inLaneOrder(new Set()), timeLordsCollapsed: inLaneOrder(new Set(lanes.shown.filter((t) => t !== technique))) }
      : { timeLordsOpen: inLaneOrder(new Set([technique])), timeLordsCollapsed: inLaneOrder(new Set()) };
  }
  if (ephemerisTimeLordLaneIsBig(lanes, technique)) {
    open.delete(technique);
    if (full) collapsed.add(technique);
  } else {
    collapsed.delete(technique);
    if (!full) open.add(technique);
  }
  return { timeLordsOpen: inLaneOrder(open), timeLordsCollapsed: inLaneOrder(collapsed) };
}

/** Settings read from a daemon view state. A boolean the state lacks keeps
 * `base`'s value; mode, modulus, ink and the planet and natal choices read
 * back from the state itself (defaulted when absent). */
export function ephemerisViewSettingsFromState(
  state: EphemerisViewState | undefined,
  base: EphemerisViewSettings = DEFAULT_EPHEMERIS_VIEW_SETTINGS,
): EphemerisViewSettings {
  const booleans = {} as Record<BooleanSetting, boolean>;
  for (const [setting, field] of BOOLEAN_FIELDS) {
    const value = state?.[field];
    booleans[setting] = typeof value === "boolean" ? value : base[setting];
  }
  const visibleOverrides: Record<number, boolean> = {};
  for (const [k, v] of Object.entries(state?.visible_planets ?? {})) visibleOverrides[Number(k)] = Boolean(v);
  const visibleAsteroids: Record<number, boolean> = {};
  for (const [k, v] of Object.entries(state?.visible_asteroids ?? {})) visibleAsteroids[Number(k)] = Boolean(v);
  const radixPointOverrides: Record<string, boolean> = {};
  for (const [k, v] of Object.entries(state?.radix_points ?? {})) radixPointOverrides[k] = Boolean(v);
  return Object.freeze({
    ...booleans,
    mode: state?.display_mode === "declination" ? "declination" : "longitude",
    modulus: seededEphemerisModulus(state),
    inkMode: seededEphemerisInkMode(state),
    timeLordColors: seededEphemerisTimeLordColors(state),
    zrDepth: seededEphemerisZrDepth(state),
    timeLordDepths: seededEphemerisTimeLordDepths(state),
    pdOrbMonths: seededEphemerisPdOrbMonths(state),
    pdDirection: seededEphemerisPdDirection(state),
    pdSignificators: seededEphemerisPdSignificators(state),
    timeLordFill: seededEphemerisTimeLordFill(state),
    timeLordHeight: seededEphemerisTimeLordHeight(state),
    timeLordStripHeight: seededEphemerisTimeLordStripHeight(state),
    timeLordsOpen: seededEphemerisTimeLordsOpen(state),
    timeLordsCollapsed: seededEphemerisTimeLordsCollapsed(state),
    timeLordBandShare: seededEphemerisTimeLordBandShare(state),
    visibleOverrides: Object.freeze(visibleOverrides),
    visibleAsteroids: Object.freeze(visibleAsteroids),
    radixPointOverrides: Object.freeze(radixPointOverrides),
    hiddenEventTags: Object.freeze([...new Set((state?.hidden_event_tags ?? []).filter((id) => typeof id === "string"))]),
  });
}

/** The daemon view-state fields of `settings` (no camera; the planets as
 * their effective visibility, which the caller supplies). */
export function ephemerisViewStateFields(
  settings: EphemerisViewSettings,
  visiblePlanets: Readonly<Record<number, boolean>>,
): EphemerisViewState {
  const state: Record<string, unknown> = {
    display_mode: settings.mode,
    modulus: settings.modulus,
    ink_mode: settings.inkMode,
    time_lord_colors: settings.timeLordColors,
    zr_depth: settings.zrDepth,
    pd_orb_months: settings.pdOrbMonths,
    pd_direction: settings.pdDirection,
    pd_significators: settings.pdSignificators,
    time_lord_fill: settings.timeLordFill,
    time_lord_height: settings.timeLordHeight,
    time_lord_strip_height: settings.timeLordStripHeight,
    time_lords_open: [...settings.timeLordsOpen],
    time_lords_collapsed: [...settings.timeLordsCollapsed],
    time_lord_band_share: settings.timeLordBandShare,
    time_lord_depths: { ...settings.timeLordDepths },
    radix_points: { ...settings.radixPointOverrides },
    hidden_event_tags: [...settings.hiddenEventTags],
    visible_planets: Object.fromEntries(Object.entries(visiblePlanets).map(([k, v]) => [k, Boolean(v)])),
    visible_asteroids: Object.fromEntries(Object.entries(settings.visibleAsteroids).map(([k, v]) => [k, Boolean(v)])),
  };
  for (const [setting, field] of BOOLEAN_FIELDS) state[field] = settings[setting];
  return state as EphemerisViewState;
}

/** Each planet's visibility: its stored choice, else its mode default. */
export function effectiveEphemerisVisibility(
  planets: readonly { id: number; defaultVisible: Readonly<Record<EphemerisDisplayMode, boolean>> }[],
  mode: EphemerisDisplayMode,
  overrides: Readonly<Record<number, boolean>>,
): Record<number, boolean> {
  const next: Record<number, boolean> = {};
  for (const planet of planets) {
    next[planet.id] = Object.prototype.hasOwnProperty.call(overrides, planet.id)
      ? Boolean(overrides[planet.id])
      : planet.defaultVisible[mode];
  }
  return next;
}

/** Each asteroid's visibility: its pick, else off. */
export function ephemerisAsteroidVisibility(
  asteroids: readonly { id: number }[],
  picks: Readonly<Record<number, boolean>>,
): Record<number, boolean> {
  const next: Record<number, boolean> = {};
  for (const asteroid of asteroids) next[asteroid.id] = Boolean(picks[asteroid.id]);
  return next;
}

/** The planets' and the asteroids' drawers: one catalog, split by family. */
export function splitEphemerisBodies<T extends { family?: string }>(bodies: readonly T[]): { planets: T[]; asteroids: T[] } {
  const planets: T[] = [];
  const asteroids: T[] = [];
  for (const body of bodies) (body.family === "asteroid" ? asteroids : planets).push(body);
  return { planets, asteroids };
}

/** Mode switch with the factory-reset rule (graphephemwnd.set_display_mode):
 * a planet set still equal to the old mode's defaults resets to the new
 * mode's; a customised set is kept. */
export function ephemerisModePatch(
  planets: readonly { id: number; defaultVisible: Readonly<Record<EphemerisDisplayMode, boolean>> }[],
  settings: EphemerisViewSettings,
  next: EphemerisDisplayMode,
): Partial<EphemerisViewSettings> {
  if (next === settings.mode) return {};
  const visible = effectiveEphemerisVisibility(planets, settings.mode, settings.visibleOverrides);
  const isFactory = planets.every((p) => Boolean(visible[p.id]) === Boolean(p.defaultVisible[settings.mode]));
  const visibleOverrides = isFactory
    ? Object.fromEntries(planets.map((p) => [p.id, p.defaultVisible[next]]))
    : visible;
  return { mode: next, visibleOverrides };
}

/** What a document's controls can pick from: the plate's planets and its
 * natal points, published by the plate as they load. */
export type EphemerisViewCatalogPlanet = Readonly<{
  id: number;
  /** "asteroid": a row of the Asteroids drawer (no glyph; its name marks it). */
  family?: "asteroid";
  glyph: string;
  label: string;
  color: string;
  defaultVisible: Readonly<Record<EphemerisDisplayMode, boolean>>;
}>;
export type EphemerisViewCatalogPoint = Readonly<{
  key: string;
  kind: string;
  /** The mark as runs of one font each (ephemeris-radix radixPointParts). */
  parts: readonly Readonly<{ text: string; font: "morinus" | "text" }>[];
  label: string;
  defaultVisible: boolean;
}>;
export type EphemerisViewCatalog = Readonly<{
  planets: readonly EphemerisViewCatalogPlanet[];
  radixPoints: readonly EphemerisViewCatalogPoint[];
  /** The tags of the radix's events in colour order, then the untagged
   * entry when there are untagged events; empty without events. */
  eventTags: readonly EphemerisEventTagRow[];
}>;
export const EMPTY_EPHEMERIS_VIEW_CATALOG: EphemerisViewCatalog = Object.freeze({
  planets: Object.freeze([]),
  radixPoints: Object.freeze([]),
  eventTags: Object.freeze([]),
});

/** Show or hide the events of one tag (or the untagged entry). */
export function ephemerisEventTagPatch(hidden: readonly string[], tagId: string, shown: boolean): Partial<EphemerisViewSettings> {
  const next = hidden.filter((id) => id !== tagId);
  return { hiddenEventTags: Object.freeze(shown ? next : [...next, tagId]) };
}

/** A tag row's pick, shared by the controls popover and the plate's menu:
 * `solo` (option-click) shows only that tag, else it toggles the one tag. */
export function ephemerisEventTagPickPatch(
  hidden: readonly string[],
  tags: readonly Pick<EphemerisEventTagRow, "id">[],
  tagId: string,
  shown: boolean,
  solo: boolean,
): Partial<EphemerisViewSettings> {
  return solo
    ? { hiddenEventTags: Object.freeze(tags.map((row) => row.id).filter((id) => id !== tagId)) }
    : ephemerisEventTagPatch(hidden, tagId, shown);
}

/** A natal point's stored choice, else its default. */
export function ephemerisRadixPointShown(
  point: Pick<EphemerisViewCatalogPoint, "key" | "defaultVisible">,
  overrides: Readonly<Record<string, boolean>>,
): boolean {
  return Object.prototype.hasOwnProperty.call(overrides, point.key) ? Boolean(overrides[point.key]) : point.defaultVisible;
}

type DefaultedPlanet = { id: number; defaultVisible: Readonly<Record<EphemerisDisplayMode, boolean>> };

/** The planets shown already equal the mode's daemon defaults. */
export function ephemerisPlanetsAtDefault(
  planets: readonly DefaultedPlanet[],
  mode: EphemerisDisplayMode,
  overrides: Readonly<Record<number, boolean>>,
): boolean {
  const visible = effectiveEphemerisVisibility(planets, mode, overrides);
  return planets.every((p) => Boolean(visible[p.id]) === Boolean(p.defaultVisible[mode]));
}

/** Every planet follows its daemon default again. */
export function ephemerisPlanetsResetPatch(): Partial<EphemerisViewSettings> {
  return { visibleOverrides: {} };
}

/** No planet shown: an empty plate to fill with a few picks. */
export function ephemerisNoPlanetsPatch(planets: readonly Pick<DefaultedPlanet, "id">[]): Partial<EphemerisViewSettings> {
  return { visibleOverrides: Object.fromEntries(planets.map((p) => [p.id, false])) };
}

/** The natal points shown already equal their defaults. */
export function ephemerisRadixPointsAtDefault(
  points: readonly Pick<EphemerisViewCatalogPoint, "key" | "defaultVisible">[],
  overrides: Readonly<Record<string, boolean>>,
): boolean {
  return points.every((p) => ephemerisRadixPointShown(p, overrides) === Boolean(p.defaultVisible));
}

/** Every natal point follows its default again. */
export function ephemerisRadixPointsResetPatch(): Partial<EphemerisViewSettings> {
  return { radixPointOverrides: {} };
}

/** No natal line shown. */
export function ephemerisNoRadixPointsPatch(points: readonly Pick<EphemerisViewCatalogPoint, "key">[]): Partial<EphemerisViewSettings> {
  return { radixPointOverrides: Object.fromEntries(points.map((p) => [p.key, false])) };
}

/** Option-click shows only `key`; a plain click flips it. */
export function ephemerisPickPatch<K extends string | number>(
  all: readonly K[],
  current: Readonly<Record<K, boolean>>,
  key: K,
  checked: boolean,
  solo: boolean,
): Record<K, boolean> {
  if (solo) return Object.fromEntries(all.map((k) => [k, k === key])) as Record<K, boolean>;
  return { ...current, [key]: checked };
}

type Persister = (settings: EphemerisViewSettings) => void;
const persisters = new Map<string, Persister>();

type EphemerisViewStore = {
  views: Readonly<Record<string, EphemerisViewSettings>>;
  catalogs: Readonly<Record<string, EphemerisViewCatalog>>;
  publishCatalog: (documentId: string, catalog: EphemerisViewCatalog) => void;
  /** Replace a document's record from the daemon (no write back). */
  seed: (documentId: string, settings: EphemerisViewSettings) => void;
  /** Merge a change and write it through the document's persister. */
  update: (documentId: string, patch: Partial<EphemerisViewSettings>) => void;
};

export const useEphemerisViewStore = create<EphemerisViewStore>((set, get) => ({
  views: {},
  catalogs: {},
  publishCatalog: (documentId, catalog) =>
    set((state) => {
      const current = state.catalogs[documentId];
      if (current && current.planets === catalog.planets && current.radixPoints === catalog.radixPoints && current.eventTags === catalog.eventTags) return state;
      return { catalogs: { ...state.catalogs, [documentId]: catalog } };
    }),
  seed: (documentId, settings) =>
    set((state) => (state.views[documentId] === settings ? state : { views: { ...state.views, [documentId]: settings } })),
  update: (documentId, patch) => {
    const current = get().views[documentId] ?? DEFAULT_EPHEMERIS_VIEW_SETTINGS;
    const changed = (Object.keys(patch) as (keyof EphemerisViewSettings)[]).some((key) => patch[key] !== current[key]);
    if (!changed) return;
    const next: EphemerisViewSettings = Object.freeze({ ...current, ...patch });
    set((state) => ({ views: { ...state.views, [documentId]: next } }));
    persisters.get(documentId)?.(next);
  },
}));

/** The plate's writer for its document; returns the unregister. */
export function registerEphemerisViewPersister(documentId: string, persist: Persister): () => void {
  persisters.set(documentId, persist);
  return () => {
    if (persisters.get(documentId) === persist) persisters.delete(documentId);
  };
}
