// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type {
  EphemerisTimeLordContact,
  EphemerisTimeLordFromPoint,
  EphemerisTimeLordMenu,
  EphemerisTimeLordPeriod,
  EphemerisTimeLordPlanetColors,
  EphemerisTimeLordRulerGlyphs,
  EphemerisTimeLordSubLevel,
  EphemerisTimeLordTechnique,
} from "@/lib/daemon/client";
import { drawUiText, measureUiText, uiTextSpacingKey, type UiTextSpacing } from "./canvas-typography";
import type { EphemerisCamera } from "./ephemeris-camera";
import type { EphemerisGeometry } from "./ephemeris-geometry";
import { ephemerisInkTable, legibleInk } from "./ephemeris-ink";
import { EPHEMERIS_BODY_COLOR_VARS, ephemerisPlanetColorIndex, type EphemerisRenderStyle } from "./ephemeris-render-style";
import type { EphemerisScene, EphemerisScenePlanet, EphemerisTimeLordColors } from "./ephemeris-scene";
import { createCachedSemanticChartColorResolver, type SemanticChartColorResolver } from "@/lib/theme/semantic-color";

export type EphemerisTimeLordLane = Readonly<{
  technique: EphemerisTimeLordTechnique;
  label: string;
  /** The side label's middle form, tried between the full and the short one. */
  middleLabel?: string;
  /** The side label's short form, used when the full label does not fit. */
  shortLabel?: string;
  periods: readonly EphemerisTimeLordPeriod[];
  subLevels?: readonly EphemerisTimeLordSubLevel[];
  contacts?: readonly EphemerisTimeLordContact[];
  planetColors?: EphemerisTimeLordPlanetColors;
  /** Glyphs of the rulers that are no plate curve (the node lords). */
  rulerGlyphs?: EphemerisTimeLordRulerGlyphs;
  /** The lane menu's current choices (the technique list's own truth). */
  menu?: EphemerisTimeLordMenu;
  /** The point the technique currently runs from (shown on the lane's far side). */
  fromPoint?: EphemerisTimeLordFromPoint | null;
  /** Paint one plain band (the contacts only) instead of the per-period bounds. */
  plainBand?: boolean;
  /** The contacts' glyph pairs live in the events row above the bands
   * (ephemeris-event-lane): this lane is a strip of `height` with only each
   * contact's exact-date ticks; `orbDays` either side of a hit is bracketed on
   * the time axis (0 = none). */
  hitRow?: Readonly<{ height: number; orbDays: number; lordGlyphScale: number;
    /** Exact-date ticks in the strip: only while the stems hang from the plot
     * (a stem from the lane already runs through the strip). */
    ticks: boolean }>;
}>;

/** A contact as the events row paints it: exact date, ink and glyph pair
 * (the promissor's list text when it has no glyph), and the contact itself
 * for the hover flag and the menu. */
export type EphemerisLaneHit = Readonly<{ jd: number; color: string; aspectGlyph: string; planetGlyph: string; planetText?: string;
  orbDays: number; contact: EphemerisTimeLordContact }>;

/** The lanes with the primary directions the view draws: the PD list's
 * direct rows, converse rows or both, of the lane's releaser only (its
 * significator id is the lane menu's `significatorId`; a releaser the list
 * does not direct to draws no marks) or of every significator. The payload
 * carries every row, so either choice is a display refresh of the lanes
 * already loaded, never a refetch. */
export function timeLordLanesForPdDirection(
  lanes: readonly EphemerisTimeLordLane[],
  direction: "direct" | "converse" | "both",
  significators: "releaser" | "all",
): readonly EphemerisTimeLordLane[] {
  if (direction === "both" && significators === "all") return lanes;
  const direct = direction === "direct";
  return lanes.map((lane) => {
    if (lane.technique !== "circumambulation" || !lane.contacts?.length) return lane;
    const releaser = significators === "releaser" ? lane.menu?.significatorId ?? null : undefined;
    return {
      ...lane,
      contacts: lane.contacts.filter((contact) =>
        (direction === "both" || (contact.direct ?? true) === direct)
        && (releaser === undefined || (releaser != null && contact.significatorId === releaser))),
    };
  });
}

/** A contact's ink: its promissor body's lane colour, else (a Lot, an
 * antiscion of an angle) the row's own colour role. */
function contactInk(style: EphemerisRenderStyle, colorOf: (id: number) => string, contact: EphemerisTimeLordContact): string {
  if (contact.planetId >= 0) return legibleInk(colorOf(contact.planetId), style);
  return legibleInk(resolverFor(style)(contact.colorRole, contact.colorHex) ?? style.colors.ink, style);
}

export type EphemerisTimeLordLayer = Readonly<{
  lanes: readonly EphemerisTimeLordLane[];
  planets: readonly EphemerisScenePlanet[];
  /** Period colours: chart (default) or the ruler's curve ink on the plate. */
  colors?: EphemerisTimeLordColors;
  /** Period fill, percent of each row's base fill alpha (absent = 100; 0 = frames only). */
  fill?: number;
  /** The View controls' lane height scale (absent = 1): the in-band glyph
   * size caps scale with it, so a taller band keeps its glyphs in proportion.
   * Side labels and the events row's glyph pairs never scale. */
  glyphScale?: number;
  /** Fixed px gaps between adjacent bands (dev panel tune; absent = the defaults below). */
  levelGap?: number;
  techniqueGap?: number;
  /** The live band (absent: every lane scaled so the lanes fill `height`,
   * as the design lab and older callers lay them out). With it every lane
   * keeps its own size: `rowScale` for a resting technique, at least 100 %
   * for an open one, a sliver for a collapsed one (at every row size) and
   * below TIME_LORD_SLIVER_BELOW_PX; `height` is
   * the band's own height, which clips the lanes and scrolls by `scroll` px. */
  band?: TimeLordBand;
  /** False for an export: no disclosure chevrons, no scroll thumb, and the
   * paint leaves the live hit-test state alone (absent = the live band). */
  chrome?: boolean;
  /** Live band only: the technique whose chevron shows (the lane under the
   * pointer, or the one whose chevron is pressed); absent = none. Paint only:
   * every hit region stays live whatever it is. */
  chevronLane?: EphemerisTimeLordTechnique | null;
  height: number;
}>;

/** The band's row size (one value for every technique, 1 = 100 %), the
 * techniques open at full size, those collapsed to a sliver and the scroll
 * offset in px (clamped by the layout): display state only. */
export type TimeLordBand = Readonly<{
  rowScale: number;
  open: readonly EphemerisTimeLordTechnique[];
  /** Slivers at every row size (absent = none); a collapsed technique is never open. */
  collapsed?: readonly EphemerisTimeLordTechnique[];
  scroll: number;
  /** Timeline only (the plot hidden): every technique that is no sliver gets
   * a row of period titles over its major periods (absent = none). */
  titles?: TimeLordPeriodTitles;
}>;

/** A major period's title, full ("Mars mahadasha") and the ruler's name
 * alone ("Mars"), both localized; one retained pair per name, never built
 * per frame. */
export type TimeLordPeriodTitle = readonly [full: string, name: string];
export type TimeLordPeriodTitles = Readonly<{
  /** A level 1 period's title, else undefined (no name known). */
  titleOf: (technique: EphemerisTimeLordTechnique, period: EphemerisTimeLordPeriod) => TimeLordPeriodTitle | undefined;
}>;

/** Each technique's title wording, read with `{ planet }` (`{ sign }` for
 * zodiacal releasing, whose level 1 period is a sign). */
export const TIME_LORD_TITLE_KEYS = {
  circumambulation: "ephem.periodTitleTerms",
  profections: "ephem.periodTitleProfectionYear",
  zodiacal_releasing: "ephem.periodTitleZrSign",
  vimshottari: "ephem.periodTitleMahadasha",
  decennials: "ephem.periodTitleDecennial",
  firdaria: "ephem.periodTitleFirdar",
} as const satisfies Record<EphemerisTimeLordTechnique, string>;
/** Period rulers' names by chart body id (the seven planets; 10 and 11 the
 * North and South Node, as the lanes' node lords): the app's localized
 * point names. */
const RULER_NAME_KEYS: Readonly<Record<number, string>> = {
  0: "astrocart.point.sun",
  1: "astrocart.point.moon",
  2: "astrocart.point.mercury",
  3: "astrocart.point.venus",
  4: "astrocart.point.mars",
  5: "astrocart.point.jupiter",
  6: "astrocart.point.saturn",
  10: "astrocart.point.northNode",
  11: "astrocart.point.southNode",
};

/** The period titles for one language: `t` the app's translator, `signNames`
 * the plate's localized sign names (the hover's). A zodiacal releasing
 * period is titled by its own sign, the payload's fourth period field
 * (the list row's sign); every other period by its ruler. Each pair is
 * built once and kept, so a frame never allocates one. */
export function createTimeLordPeriodTitles(
  t: (key: string, params?: Record<string, string>) => string,
  signNames: readonly string[],
): TimeLordPeriodTitles {
  const cache = new Map<string, TimeLordPeriodTitle | null>();
  return {
    titleOf: (technique, period) => {
      const bySign = technique === "zodiacal_releasing";
      const id = bySign ? period[3] : period[2];
      if (id === undefined) return undefined;
      const key = `${technique}\u0000${id}`;
      let title = cache.get(key);
      if (title === undefined) {
        const name = bySign ? signNames[id] : RULER_NAME_KEYS[id] ? t(RULER_NAME_KEYS[id]) : undefined;
        title = name ? [t(TIME_LORD_TITLE_KEYS[technique], bySign ? { sign: name } : { planet: name }), name] : null;
        cache.set(key, title);
      }
      return title ?? undefined;
    },
  };
}

/** Period title text: the app's micro text (--aries-font-size-micro), fixed
 * like the side labels; its row is the text plus 4 px, above the chapter band. */
export const TIME_LORD_TITLE_TEXT_PX = 9;
export const TIME_LORD_TITLE_ROW_PX = TIME_LORD_TITLE_TEXT_PX + 4;
/** A title starts this far inside its period (or the plot's left edge) and
 * needs its period's visible width less TITLE_ROOM_PAD. */
const TITLE_INSET = 2;
const TITLE_ROOM_PAD = 6;

/** Chart period colours are each ruler's glyph colour in the radix chart, as
 * the wheel and every list paint it: the daemon's role with its literal, read
 * from computed CSS once per style snapshot (a theme change builds a new
 * style, so the next paint resolves afresh); never the plate's ink mode. A
 * planet the payload lacks falls back to its global `--morinus-body-*` role.
 * Curve period colours are the ruler's curve ink on the plate, from the
 * scene's cached ink table: in dignity ink, the dignity of the sign the
 * daemon says the ruler is in at the period's start. A mark without a sign
 * (a contact) in dignity ink, or a ruler the plate has no curve for, keeps
 * its chart colour. A node lord (the payload's `rulerGlyphs`) is never a
 * plate curve (the plate's node ids are North Node curves only): it always
 * takes its chart colour, and the plate's ink when the payload lacks one. */
const colorResolvers = new WeakMap<EphemerisRenderStyle, SemanticChartColorResolver>();

function resolverFor(style: EphemerisRenderStyle): SemanticChartColorResolver {
  let resolve = colorResolvers.get(style);
  if (!resolve) {
    resolve = createCachedSemanticChartColorResolver();
    colorResolvers.set(style, resolve);
  }
  return resolve;
}

function laneColorOf(
  style: EphemerisRenderStyle,
  lane: EphemerisTimeLordLane,
  planets: readonly EphemerisScenePlanet[],
  curves: ReturnType<typeof ephemerisInkTable> | null,
  dignityInk: boolean,
): (id: number, sign?: number) => string {
  const resolve = resolverFor(style);
  const chartColorOf = (id: number) => {
    const chart = lane.planetColors?.[id];
    const fromChart = chart && resolve(chart.colorRole, chart.colorHex);
    if (fromChart) return fromChart;
    if (lane.rulerGlyphs?.[id]) return style.colors.ink;
    const planet = planets.find((p) => p.id === id);
    if (!planet) return style.colors.ink;
    return resolve(EPHEMERIS_BODY_COLOR_VARS[ephemerisPlanetColorIndex(planet.id)], planet.color) ?? style.colors.ink;
  };
  if (!curves) return chartColorOf;
  return (id, sign) => {
    if (lane.rulerGlyphs?.[id]) return chartColorOf(id);
    const ink = curves.get(id);
    if (!ink) return chartColorOf(id);
    if (!dignityInk) return ink.bySign[0];
    return sign !== undefined && ink.bySign[sign] ? ink.bySign[sign] : chartColorOf(id);
  };
}

const ROW_HEIGHT = 22;
/** Chapter row per technique: term lords (circumambulation) are the larger row. */
const CHAPTER_ROW_HEIGHT = {
  zodiacal_releasing: ROW_HEIGHT,
  profections: ROW_HEIGHT,
  circumambulation: 44,
  vimshottari: ROW_HEIGHT,
  decennials: ROW_HEIGHT,
  firdaria: ROW_HEIGHT,
} satisfies Record<EphemerisTimeLordTechnique, number>;
const SUB_LEVEL_HEIGHT = 16;
/** Cells thinner than this paint as a plain fill: no edge strokes, no glyph. */
const MIN_STROKED_CELL_PX = 3;
/** Every lane draws the same solid cell outline; lanes differ only in their label accent. */
const LANE_ACCENT = {
  zodiacal_releasing: "accent",
  profections: "ink",
  circumambulation: "signs",
  vimshottari: "ink",
  decennials: "ink",
  firdaria: "ink",
} satisfies Record<EphemerisTimeLordTechnique, "accent" | "ink" | "signs">;
const CHAPTER_STROKE_WIDTH = 1;
const SUB_LEVEL_STROKE_WIDTH = 0.75;

/** The inset of a chapter band from its row (the band heights below). */
const CHAPTER_BAND_INSET = 2;
/** The profections year band as painted: its chapter row less both insets. */
const PROFECTION_YEAR_BAND_HEIGHT = CHAPTER_ROW_HEIGHT.profections - 2 * CHAPTER_BAND_INSET;
/** A sub-level strip's band: its row less the 3 px it used to leave under it. */
const SUB_LEVEL_BAND_HEIGHT = SUB_LEVEL_HEIGHT - 3;
/** The gap between any two adjacent levels (profections year, month; ZR
 * chapter, L2, L3 ...): 2 px between band edges
 * (was 2.5, between 495f65df's 2 px chapter-to-strip and 3 px strip-to-strip
 * gaps), uniform.
 * The value at lane height 100 %: it scales with the bands (495f65df), so a
 * taller lane opens its gaps in proportion. At 0 the levels sit flush and
 * share one edge rule. */
export const TIME_LORD_LEVEL_GAP = 2;
/** The gap between techniques (PD, profections, ZR): 2.5 px (was 4.5, between 495f65df's 4 px chapter-to-technique and
 * 5 px strip-to-technique gaps); at 100 %, scaled like the level gap. */
export const TIME_LORD_TECHNIQUE_GAP = 2.5;

/** The two band gaps in px at scale 1: the layer's (dev panel tune), else
 * the defaults. `originalGaps` lays the lanes out with 495f65df's row gaps
 * instead, ignoring the two values. */
export type TimeLordGaps = Readonly<{ levelGap?: number; techniqueGap?: number; originalGaps?: boolean }>;

function gapPx(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? Math.max(0, value) : fallback;
}

function levelGapOf(gaps: TimeLordGaps | undefined): number {
  return gapPx(gaps?.levelGap, TIME_LORD_LEVEL_GAP);
}

function techniqueGapOf(gaps: TimeLordGaps | undefined): number {
  return gapPx(gaps?.techniqueGap, TIME_LORD_TECHNIQUE_GAP);
}

/** A lane's chapter band height before scaling. A hit-row directions strip is
 * exactly the profections year band, so the two stay equal at every lane
 * height (one scale for every band). */
function chapterBandHeight(lane: EphemerisTimeLordLane): number {
  return lane.hitRow ? PROFECTION_YEAR_BAND_HEIGHT : CHAPTER_ROW_HEIGHT[lane.technique] - 2 * CHAPTER_BAND_INSET;
}

/** A lane reserves one strip per sub-level, so zooming never resizes the plate. */
function stripCount(lane: EphemerisTimeLordLane): number {
  return lane.subLevels?.length ?? 0;
}

/** The bands' summed height before scaling, gaps excluded. */
function bandUnits(lanes: readonly EphemerisTimeLordLane[]): number {
  return lanes.reduce((height, lane) => height + chapterBandHeight(lane) + stripCount(lane) * SUB_LEVEL_BAND_HEIGHT, 0);
}

/** A lane's spacing at scale 1, in px: `lead` above its chapter band,
 * `firstStrip` between the band and its first strip, `strip` between
 * strips and `tail` under the lane, before the next lane's lead. */
type LaneSpacing = Readonly<{ lead: number; firstStrip: number; strip: number; tail: number }>;

/** 495f65df's rows (dev panel "Original gaps"): a chapter band 2 px inside
 * its 22 px row (the directions strip flush in its row), each 13 px strip at
 * the top of a 16 px row. Edge to edge: chapter to first strip 2, strip to
 * strip 3, strip to the next technique 5, chapter to the next technique 4,
 * directions band to the next technique 2; 2 px over a first chapter band and
 * 3 px under a last strip. */
const ORIGINAL_ROW_INSET = 2;
const ORIGINAL_STRIP_FOOT = SUB_LEVEL_HEIGHT - SUB_LEVEL_BAND_HEIGHT;

function laneSpacing(lane: EphemerisTimeLordLane, last: boolean, gaps: TimeLordGaps | undefined): LaneSpacing {
  if (gaps?.originalGaps) {
    const inset = lane.hitRow ? 0 : ORIGINAL_ROW_INSET;
    return { lead: inset, firstStrip: inset, strip: ORIGINAL_STRIP_FOOT, tail: stripCount(lane) ? ORIGINAL_STRIP_FOOT : inset };
  }
  const level = levelGapOf(gaps);
  return { lead: 0, firstStrip: level, strip: level, tail: last ? 0 : techniqueGapOf(gaps) };
}

/** Every gap at scale 1, in px: leads, gaps between levels, tails. */
function gapsHeight(lanes: readonly EphemerisTimeLordLane[], gaps?: TimeLordGaps): number {
  return lanes.reduce((height, lane, index) => {
    const spacing = laneSpacing(lane, index === lanes.length - 1, gaps);
    const strips = stripCount(lane);
    return height + spacing.lead + spacing.tail + (strips ? spacing.firstStrip + (strips - 1) * spacing.strip : 0);
  }, 0);
}

/** The scale for a layer `height`, shared by every band, every gap (in
 * proportion, as 495f65df's rows) and the in-band glyphs, so their fill
 * ratio holds: `height` over the natural height at scale 1, bands plus gaps.
 * Closed form, never circular: gaps × scale + bands × scale = height. */
export function timeLordBandScale(height: number, lanes: readonly EphemerisTimeLordLane[], gaps?: TimeLordGaps): number {
  const natural = bandUnits(lanes) + gapsHeight(lanes, gaps);
  return natural ? Math.max(0, height) / natural : 0;
}

/** The lanes as painted: the zodiacal releasing lane keeps its sub-levels up
 * to `zrDepth` (1 = L1 only), every other technique up to its `depths`
 * entry (absent = every level). The payload carries every level, so a depth
 * change is a display refresh of the lanes already loaded, never a refetch;
 * the band lays the visible levels out (heights, scroll, slivers). */
export function timeLordLanesAtDepth(
  lanes: readonly EphemerisTimeLordLane[],
  zrDepth: number,
  depths: Readonly<Partial<Record<EphemerisTimeLordTechnique, number>>> = {},
): readonly EphemerisTimeLordLane[] {
  return lanes.map((lane) => {
    const depth = lane.technique === "zodiacal_releasing" ? zrDepth : depths[lane.technique];
    if (depth === undefined || !lane.subLevels) return lane;
    const subLevels = lane.subLevels.filter((sub) => sub.level <= depth);
    return subLevels.length === lane.subLevels.length ? lane : { ...lane, subLevels };
  });
}

/** A sub-level strip never paints thinner than this (its band height,
 * `SUB_LEVEL_BAND_HEIGHT` scaled), while the band may grow to half the pane. */
const MIN_SUB_LEVEL_PAINT_PX = 10;

/** The band's height: its natural height (chapter bands plus one strip per
 * sub-level, and the gaps between them), capped at a third of the pane and scaled uniformly. When that
 * cap would paint a strip thinner than MIN_SUB_LEVEL_PAINT_PX, the cap rises
 * to the height that keeps strips at that floor, up to half the pane. It
 * depends on the pane and the lanes alone, never on the zoom. */
export function timeLordLaneHeight(paneHeight: number, lanes: readonly EphemerisTimeLordLane[], gapsPx?: TimeLordGaps): number {
  return Math.min(bandUnits(lanes) + gapsHeight(lanes, gapsPx), timeLordBandCap(paneHeight, lanes, gapsPx));
}

/** The cap on the lanes' natural height (timeLordLaneHeight, which sizes the
 * events row and the time axis, never the band itself): a third, rising
 * towards half as far as strips at MIN_SUB_LEVEL_PAINT_PX need it (the lanes'
 * natural height at 100 %). */
export function timeLordBandCap(paneHeight: number, lanes: readonly EphemerisTimeLordLane[], gapsPx?: TimeLordGaps): number {
  let cap = Math.floor(paneHeight / 3);
  if (lanes.some((lane) => stripCount(lane))) {
    // Gaps scale with the bands, so the floor scales the whole natural height.
    const natural = bandUnits(lanes) + gapsHeight(lanes, gapsPx);
    const floored = Math.ceil((natural * MIN_SUB_LEVEL_PAINT_PX) / SUB_LEVEL_BAND_HEIGHT);
    cap = Math.max(cap, Math.min(floored, Math.floor(paneHeight / 2)));
  }
  return cap;
}

/** A technique whose whole lane would be shorter than this rests as a
 * sliver: the same height, its form only (no label, no sub-rows). */
export const TIME_LORD_SLIVER_BELOW_PX = 12;
const SLIVER_MIN_PX = 6;
const SLIVER_GAP = 2;
/** The hovered sliver's lift: a faint wash of the palette ink over its strip
 * (live frame only) so the lane about to unfold is plain under the pointer. */
const SLIVER_HOVER_WASH = 0.1;
/** The hovered sliver's name in the side label column: the period-title size
 * (2 px under the lane label), in the muted text ink. */
const SLIVER_NAME_PX = TIME_LORD_TITLE_TEXT_PX;
/** The disclosure marker's centre from the label gutter's outer edge and its
 * half size for the click. */
const MARKER_X = 9;
const MARKER_HIT = 7;
/** The scroll bar as the app's shared ScrollBar draws one
 * (components/ui/scroll-area.tsx): a 10 px track (w-2.5) at the band's outer
 * right edge, its 1 px leading border and 1 px padding (p-px) around a fully
 * rounded thumb in the border colour (bg-border), no hover or drag change;
 * the whole track width is the hit area. The track sits in the plate's outer
 * inset, beyond every lane and from-point label. */
export const TIME_LORD_THUMB_TRACK = 10;
const THUMB_BORDER = 1;
const THUMB_INSET = 1;
const THUMB_MIN = 18;

/** The Time Lord strip settings: the plot's last sliver before timeline only, the timeline's room in
 * timeline only, the events row's title rows there, the current date
 * repeated at the now-line's foot, and the timeline-only hysteresis. Display
 * only: a change repaints the next frame, nothing refetches. */
export type TimeLordStripTune = Readonly<{
  /** The plot's height at its minimum (px), above the timeline-only header. */
  plotSliverPx: number;
  /** Timeline only: extra space above the dates (px). */
  axisTopPx: number;
  /** Timeline only: space between the dates and the events row (px). */
  axisEventGapPx: number;
  /** Timeline only: the events row's title rows. */
  eventTitleRows: number;
  /** Timeline only: how far the events (markers, cluster bars and title
   * rows, together) move up from today's place (px; negative: down toward
   * the strip), from just under the dates' labels to the last title row at
   * the row's foot (ephemerisEventLaneLift). The primary direction glyph
   * pairs stay where they are. */
  eventsLiftPx: number;
  /** Timeline only: the primary direction leaders' length, a glyph pair's
   * foot to the directions lane's top (px; 0 = today's), from a few px to
   * just under the dates' labels (ephemerisPdHitLineY). Independent of the
   * events lift. */
  pdLeaderPx: number;
  /** Timeline only: the pitch of the events' title rows (and from the
   * marker line to the first), percent of today's. */
  eventSpreadPct: number;
  /** Timeline only: the bottom date tag's gap under the last lane (px). */
  footDateGapPx: number;
  /** Timeline only: the bottom date tag's inset from the pane's foot when
   * the strip scrolls (px). */
  footDateInsetPx: number;
  /** The px the pointer must come back before timeline only ends. */
  hysteresisPx: number;
}>;

/** The few px the pointer must come back under the collapse point before
 * timeline only ends: a pointer resting on the line never flickers the plot
 * in and out. */
export const TIME_LORD_TIMELINE_HYSTERESIS_PX = 4;

/** Default Time Lord strip settings. */
export const TIME_LORD_STRIP_TUNE_DEFAULT: TimeLordStripTune = Object.freeze({
  plotSliverPx: 101,
  axisTopPx: 51,
  axisEventGapPx: 120,
  eventTitleRows: 4,
  eventsLiftPx: 99,
  pdLeaderPx: 45,
  eventSpreadPct: 125,
  footDateGapPx: 111,
  footDateInsetPx: 0,
  hysteresisPx: 0,
});

/** Timeline only: the events lift in whole pixels. Negative values lower it.
 * With the plot shown, it
 * is 0. The events row keeps its height; the lane clamps it between just
 * under the dates' labels and the row's foot (ephemerisEventLaneLift). */
export function timeLordEventsLift(o: Readonly<{ timelineOnly: boolean; lift: number }>): number {
  if (!o.timelineOnly || !Number.isFinite(o.lift)) return 0;
  return Math.round(o.lift);
}

const eventPlaces = new WeakMap<TimeLordStripTune, Readonly<{ lift: number; pdLeader: number; spread: number }>>();
/** Timeline only: the events row's placement from the tuner (events lift,
 * direction leaders, title pitch), one object per tune (a gesture allocates
 * nothing); with the plot shown, null (today's placement). */
export function timeLordEventPlace(tune: TimeLordStripTune, timelineOnly: boolean): Readonly<{ lift: number; pdLeader: number; spread: number }> | null {
  if (!timelineOnly) return null;
  let out = eventPlaces.get(tune);
  if (!out) {
    out = Object.freeze({
      lift: timeLordEventsLift({ timelineOnly, lift: tune.eventsLiftPx }),
      pdLeader: Math.max(0, Math.round(tune.pdLeaderPx)),
      spread: Math.max(0, tune.eventSpreadPct) / 100,
    });
    eventPlaces.set(tune, out);
  }
  return out;
}

/** The tallest the strip gets while the plot shows in pixels:
 * the pane less the plot at its minimum (`plotMinimum`: the timeline-only
 * header, timeLordTimelineOnlyLayout, plus the plot's sliver). Past it the
 * plot hides (timeline only). */
export function timeLordBandMax(paneHeight: number, plotMinimum: number): number {
  return Math.max(0, Math.floor(paneHeight - Math.max(0, plotMinimum)));
}

/** The strip's default height while the plot shows (no stored strip height,
 * or the sash's double-click): its lanes at a row size (`content`), never
 * taller than timeLordBandMax, in whole px. */
export function timeLordBandHeight(o: Readonly<{ paneHeight: number; plotMinimum: number; content: number }>): number {
  if (o.content <= 0 || o.paneHeight <= 0) return 0;
  return Math.round(Math.min(o.content, timeLordBandMax(o.paneHeight, o.plotMinimum)));
}

/** Timeline only (the plot hidden): what is left of the plate above the
 * strip is a header of fixed, derived height: the plate's own outer inset
 * above its rule (`rulerInset`), extra room above the dates (`axisTop`), its
 * time axis band at the size it has with the plot shown (`rulerHeight`, rule
 * to foot, of the plate laid out at `axisHeight`; the same font and size in
 * both states), room between the dates and the events row (`axisGap`; the
 * caller lays the plate out that much taller under its foot), then the
 * events row (`eventHeight`). The same header plus the plot's sliver is the
 * plot's minimum with the plot shown, so the switch moves the strip by the
 * sliver only. The strip fills the rest of the pane (`height`) and scrolls
 * beyond; the sash stays at the header's edge. Plate coordinates as the live
 * frame paints them: the plate shifts by `plateTop`; under the header the
 * strip starts at the plate's foot plus the events row (`timeLordsTop`
 * null). With the strip above (`above`) the order is the plot-shown one,
 * strip then plate then events row: the strip takes the pane's top
 * (`timeLordsTop`) and the header sits under it at the pane's foot. */
export function timeLordTimelineOnlyLayout(o: Readonly<{
  paneHeight: number;
  axisHeight: number;
  rulerHeight: number;
  rulerInset: number;
  eventHeight: number;
  above: boolean;
  axisTop?: number;
  axisGap?: number;
}>): Readonly<{ header: number; height: number; plateTop: number; timeLordsTop: number | null }> {
  const inset = Math.max(0, o.rulerInset) + Math.max(0, o.axisTop ?? 0);
  const header = inset + Math.max(0, o.rulerHeight) + Math.max(0, o.axisGap ?? 0) + Math.max(0, o.eventHeight);
  const height = Math.max(0, Math.round(o.paneHeight - header));
  const rulerY = Math.max(0, o.axisHeight) - o.rulerHeight;
  return o.above
    ? { header, height, plateTop: height + inset - rulerY, timeLordsTop: rulerY - inset - height }
    : { header, height, plateTop: inset - rulerY, timeLordsTop: null };
}

/** What a sash at strip height `wanted` (px, fractional: the strip's height
 * at the grab plus the pointer's movement since) sets the strip's own
 * height, never the row size (the layout derives that, timeLordStripRows).
 * It follows the pointer continuously down to `floor` (the lanes' height at
 * the smallest row size, or the strip's height at the grab when that is
 * already less: a sash never makes a strip scroll) and up to the
 * timeLordBandMax line (the plot at its minimum, `plotMinimum`); where it
 * stops, the edge stops and never jumps when the pointer comes back. Past
 * the line the share is 1, timeline only: the frame that
 * crosses keeps the strip at the line, so the lanes keep the row size they
 * had there, and while past (`share` already 1, as for a drag that starts in
 * timeline only from the collapse-point height) the height stays as it was
 * (`height`, the previous frame's); the share returns to 0 once the pointer
 * is `hysteresis` px back under the line, the strip then at the pointer (no
 * dead zone). Display layout only; without a pane the height stays. */
export function timeLordSashStrip(o: Readonly<{
  paneHeight: number;
  plotMinimum: number;
  wanted: number;
  height: number;
  floor: number;
  share?: number;
  hysteresis?: number;
}>): Readonly<{ height: number; share: 0 | 1 }> {
  if (o.paneHeight <= 0) return { height: o.height, share: 0 };
  const limit = timeLordBandMax(o.paneHeight, o.plotMinimum);
  const wasPast = (o.share ?? 0) >= 1;
  const hysteresis = Math.max(0, o.hysteresis ?? TIME_LORD_TIMELINE_HYSTERESIS_PX);
  const past = o.wanted > limit || (wasPast && o.wanted > limit - hysteresis);
  // Already timeline only: the strip stays as it was until the pointer is back.
  if (past && wasPast) return { height: o.height, share: 1 };
  if (past) return { height: limit, share: 1 };
  return { height: Math.min(Math.max(o.wanted, Math.min(o.floor, limit)), limit), share: 0 };
}

/** Timeline only, with the strip under the header: the top of the current
 * date's repeat at the now-line's foot, plate px. Just
 * under the last lane (`contentBottom`, scrolled) plus `gap` when that
 * leaves the tag (`tagHeight` tall) above the pane's foot less `inset`;
 * else (the strip scrolls, or no room) pinned there. */
export function timeLordFootTagTop(o: Readonly<{ contentBottom: number; gap: number; foot: number; inset: number; tagHeight: number }>): number {
  return Math.min(o.contentBottom + Math.max(0, o.gap), o.foot - Math.max(0, o.inset) - o.tagHeight);
}

/** The row size the lanes are drawn at in a strip `height` px tall: the largest one (fractional percent,
 * `min` to `max`) whose lanes are no taller than the strip, resting lanes
 * scaling, open ones at full size (above 100 % they follow) and collapsed
 * ones at their sliver height, with the period titles when given (timeline
 * only). The lanes then fill the strip; where even `max` cannot, they end
 * short and the rest of the strip is empty; where even `min` is too tall,
 * the strip scrolls (`content` > `height`). The size lands on the stored
 * 0.1 % grid when that keeps the lanes within half a pixel of the strip, so
 * a strip as tall as its lanes at 100 % reads back as exactly 100 %. Pure
 * and cheap (two dozen layouts of the retained lanes); the view memoises it
 * per lanes, open, collapsed, gaps, titles and height. */
export function timeLordStripRows(o: Readonly<{
  lanes: readonly EphemerisTimeLordLane[];
  open: readonly EphemerisTimeLordTechnique[];
  collapsed?: readonly EphemerisTimeLordTechnique[];
  gaps?: TimeLordGaps;
  titles?: TimeLordPeriodTitles;
  height: number;
  min: number;
  max: number;
}>): Readonly<{ rowPercent: number; content: number }> {
  const contentAt = (percent: number) => timeLordBandContentHeight(o.lanes, o.titles
    ? { rowScale: percent / 100, open: o.open, collapsed: o.collapsed, scroll: 0, titles: o.titles }
    : { rowScale: percent / 100, open: o.open, collapsed: o.collapsed, scroll: 0 }, o.gaps);
  const rowPercent = o.lanes.length ? rowPercentForContent(contentAt, Math.max(0, o.height), o.min, o.max) : 100;
  return { rowPercent, content: o.lanes.length ? contentAt(rowPercent) : 0 };
}

/** Row sizes land on this grid (0.1 %, the stored row size's old precision). */
const ROW_PERCENT_GRID = 10;

/** The largest row size (`min` to `max`) whose lanes are at most `target`
 * tall: `min` when even those are taller, `max` when even those are
 * shorter. The lanes' height never decreases with the row size, so a
 * bisection finds it. It then lands on the whole percent, else the 0.1 %
 * step, nearest it whose lanes are within half a pixel of `target` (a
 * difference no whole-pixel strip shows), so the strip a sash or the
 * default gives at 100 % reads back as exactly 100 %; else the 0.1 % step
 * under it. */
function rowPercentForContent(contentAt: (percent: number) => number, target: number, min: number, max: number): number {
  if (contentAt(min) > target) return min;
  if (contentAt(max) <= target) return max;
  let lo = min;
  let hi = max;
  for (let i = 0; i < SASH_BISECT_STEPS; i++) {
    const mid = (lo + hi) / 2;
    if (contentAt(mid) <= target) lo = mid;
    else hi = mid;
  }
  for (const step of [1, ROW_PERCENT_GRID]) {
    const near = Math.min(Math.max(Math.round(lo * step) / step, min), max);
    if (Math.abs(contentAt(near) - target) <= 0.5) return near;
  }
  const under = Math.max(Math.floor(lo * ROW_PERCENT_GRID) / ROW_PERCENT_GRID, min);
  return contentAt(under) <= target + 0.5 ? under : lo;
}

/** Bisection steps: 285 % / 2^40 is far below a pixel. */
const SASH_BISECT_STEPS = 40;

/** One lane's bands as painted: its chapter band from `top`, then its strips
 * down to `bottom`, bands and gaps all at `scale`: `firstStripGap` under the
 * chapter band, `stripGap` between strips (px, scaled). */
export type EphemerisTimeLordLaneRows = Readonly<{
  lane: EphemerisTimeLordLane;
  top: number;
  chapterHeight: number;
  bottom: number;
  scale: number;
  firstStripGap: number;
  stripGap: number;
  /** Live band only: a collapsed technique, or a resting one too small for
   * its rows, drawn as one strip of its major periods (`chapterHeight` tall,
   * no label, no levels). */
  sliver?: boolean;
  /** Live band only: the technique is open at full size. */
  open?: boolean;
  /** Live band only: the lane is big, drawn at 100 % or more (not collapsed,
   * and open or at a row size of 100 % or more); its chevron points down. */
  big?: boolean;
  /** Live band, timeline only: the top of the lane's period-title row
   * (TIME_LORD_TITLE_ROW_PX tall, above its chapter band); absent = no titles. */
  titleTop?: number;
}>;

/** The live band laid out from its `top`: every lane's rows (scrolled), the
 * band's own `height`, its lanes' whole height (`content`), the clamped
 * scroll and whether the disclosure chevrons are live (always on the live
 * band; painted on the hovered lane only, hit-tested on every lane). */
export type TimeLordBandLayout = Readonly<{
  rows: EphemerisTimeLordLaneRows[];
  top: number;
  height: number;
  content: number;
  scroll: number;
  maxScroll: number;
  markers: boolean;
}>;

/** A lane at scale 1: its lead, chapter band, strips and the gaps between them (no tail). */
function laneNaturalHeight(lane: EphemerisTimeLordLane, spacing: LaneSpacing): number {
  const strips = stripCount(lane);
  return spacing.lead + chapterBandHeight(lane)
    + (strips ? spacing.firstStrip + (strips - 1) * spacing.strip + strips * SUB_LEVEL_BAND_HEIGHT : 0);
}

/** The live band's rows from `origin` (the content's top, scroll applied),
 * and where the last lane ends. Closed form over the lanes. */
function bandRows(lanes: readonly EphemerisTimeLordLane[], band: TimeLordBand, gaps: TimeLordGaps | undefined, origin: number) {
  const rows: EphemerisTimeLordLaneRows[] = [];
  const last = lanes.length - 1;
  const rowScale = Math.max(0, band.rowScale);
  const titleRow = band.titles ? TIME_LORD_TITLE_ROW_PX : 0;
  let y = origin;
  lanes.forEach((lane, index) => {
    const collapsed = band.collapsed?.includes(lane.technique) ?? false;
    const open = !collapsed && band.open.includes(lane.technique);
    const big = !collapsed && (open || rowScale >= 1);
    const scale = open ? Math.max(1, rowScale) : rowScale;
    const spacing = laneSpacing(lane, index === last, gaps);
    const full = laneNaturalHeight(lane, spacing) * scale;
    // Small rows keep a 2 px gap between techniques (less only when the tune
    // asks for less); a resting sliver keeps the same gap, so the strip's
    // height never steps where a lane turns into a sliver.
    const tail = index === last ? 0
      : gaps?.originalGaps ? spacing.tail * scale : Math.max(Math.min(SLIVER_GAP, spacing.tail), spacing.tail * scale);
    // A collapsed lane is a sliver at every row size; the strip keeps its
    // height and the view's derived row size gives its room to the others.
    // A resting lane under TIME_LORD_SLIVER_BELOW_PX changes form only (no
    // label, no sub-rows): its height keeps shrinking with the row size down
    // to SLIVER_MIN_PX, so the strip's height is continuous and monotonic in
    // the row size.
    if (collapsed || full < TIME_LORD_SLIVER_BELOW_PX) {
      const height = collapsed ? SLIVER_MIN_PX : Math.max(SLIVER_MIN_PX, full);
      rows.push({ lane, top: y, chapterHeight: height, bottom: y + height, scale, firstStripGap: 0, stripGap: 0, sliver: true, open, big });
      y += height + (index === last ? 0 : collapsed ? SLIVER_GAP : tail);
      return;
    }
    // Timeline only: the title row first, then the lane's lead and bands.
    const titleTop = y;
    y += titleRow;
    const bandTop = y + spacing.lead * scale;
    const chapterHeight = chapterBandHeight(lane) * scale;
    const firstStripGap = spacing.firstStrip * scale;
    const stripGap = spacing.strip * scale;
    const strips = stripCount(lane);
    const bottom = bandTop + chapterHeight + (strips ? firstStripGap + (strips - 1) * stripGap + strips * SUB_LEVEL_BAND_HEIGHT * scale : 0);
    rows.push(titleRow
      ? { lane, top: bandTop, chapterHeight, bottom, scale, firstStripGap, stripGap, open, big, titleTop }
      : { lane, top: bandTop, chapterHeight, bottom, scale, firstStripGap, stripGap, open, big });
    y = bottom + tail;
  });
  return { rows, end: y };
}

/** The live band's lanes' whole height (what the band shows unclipped). */
export function timeLordBandContentHeight(lanes: readonly EphemerisTimeLordLane[], band: TimeLordBand, gaps?: TimeLordGaps): number {
  return lanes.length ? bandRows(lanes, band, gaps, 0).end : 0;
}

/** The live band's layout from its `top` (null without a live band). */
export function timeLordBandLayout(layer: EphemerisTimeLordLayer | undefined, top: number): TimeLordBandLayout | null {
  const band = layer?.band;
  if (!layer || !band || !layer.height || !layer.lanes.length) return null;
  const content = timeLordBandContentHeight(layer.lanes, band, layer);
  // The band's height is whole pixels: lanes less than a pixel taller do not overflow.
  const maxScroll = content - layer.height >= 1 ? content - layer.height : 0;
  const scroll = Math.min(Math.max(0, band.scroll), maxScroll);
  const { rows } = bandRows(layer.lanes, band, layer, top - scroll);
  return { rows, top, height: layer.height, content, scroll, maxScroll, markers: layer.chrome !== false };
}

/** The band's scroll that brings `technique`'s whole lane into view by the
 * smallest move (its top when the lane is taller than the band), or the
 * scroll unchanged when nothing overflows or it already shows; null while
 * the lane has no laid-out row yet. It never resizes anything (the strip
 * refills with the new lane; only where it scrolls is there a move). */
export function timeLordRevealScroll(layer: EphemerisTimeLordLayer | undefined, technique: EphemerisTimeLordTechnique): number | null {
  const layout = timeLordBandLayout(layer, 0);
  const row = layout?.rows.find((r) => r.lane.technique === technique);
  if (!layout || !row) return null;
  if (!layout.maxScroll) return layout.scroll;
  // Content coordinates: the layout's rows sit at -scroll.
  const top = (row.titleTop ?? row.top) + layout.scroll;
  const bottom = row.bottom + layout.scroll;
  let scroll = layout.scroll;
  if (top < scroll || bottom - top > layout.height) scroll = top;
  else if (bottom > scroll + layout.height) scroll = bottom - layout.height;
  return Math.min(Math.max(0, scroll), layout.maxScroll);
}

/** A row's disclosure marker centre. */
function markerCentre(geo: EphemerisGeometry, row: EphemerisTimeLordLaneRows) {
  const height = row.bottom - row.top;
  return { x: geo.mirrored ? geo.plateRight - MARKER_X : geo.outer + MARKER_X, y: row.top + (row.sliver ? height / 2 : Math.min(height / 2, 9)) };
}

const inBand = (layout: TimeLordBandLayout, y: number) => y >= layout.top && y < layout.top + layout.height;

/** The technique whose disclosure chevron is under (x, y), else null. */
export function timeLordMarkerAt(
  geo: EphemerisGeometry,
  layer: EphemerisTimeLordLayer | undefined,
  top: number,
  x: number,
  y: number,
): EphemerisTimeLordTechnique | null {
  const layout = timeLordBandLayout(layer, top);
  if (!layout?.markers || !inBand(layout, y)) return null;
  for (const row of layout.rows) {
    const c = markerCentre(geo, row);
    if (Math.abs(x - c.x) <= MARKER_HIT && Math.abs(y - c.y) <= MARKER_HIT) return row.lane.technique;
  }
  return null;
}

/** The lane whose chevron shows with the pointer at (x, y): the lane whose
 * chevron hit area is under it, else the lane under it anywhere across the
 * pane (its rows, its side label on either side); null outside the band. */
export function timeLordChevronLaneAt(
  geo: EphemerisGeometry,
  layer: EphemerisTimeLordLayer | undefined,
  top: number,
  x: number,
  y: number,
): EphemerisTimeLordTechnique | null {
  const marker = timeLordMarkerAt(geo, layer, top, x, y);
  if (marker) return marker;
  if (x < 0 || x > geo.w) return null;
  const left = geo.mirrored ? geo.xOrig : geo.outer;
  return timeLordRowAt(geo, layer, top, left, y)?.lane.technique ?? null;
}

/** The resting sliver under (x, y) (its strip across the plot and the label
 * gutter, plus its gap), else null. */
export function timeLordSliverAt(
  geo: EphemerisGeometry,
  layer: EphemerisTimeLordLayer | undefined,
  top: number,
  x: number,
  y: number,
): EphemerisTimeLordTechnique | null {
  const row = timeLordRowAt(geo, layer, top, x, y);
  return row?.sliver ? row.lane.technique : null;
}

/** The scroll bar while the lanes are taller than the band: its track (the
 * band's outer TIME_LORD_THUMB_TRACK px, `trackX`), the thumb drawn in it
 * (`x`, `width`) and `travel`, the track less the thumb's length. */
export function timeLordBandThumb(geo: EphemerisGeometry, layer: EphemerisTimeLordLayer | undefined, top: number) {
  const layout = timeLordBandLayout(layer, top);
  if (!layout || layout.maxScroll <= 0) return null;
  const track = Math.max(0, layout.height - 2 * THUMB_INSET);
  const height = Math.min(track, Math.max(THUMB_MIN, (track * layout.height) / layout.content));
  const travel = track - height;
  // Mirrored, the track sits at the pane's left edge (the chevrons are on the right).
  const trackX = geo.mirrored ? 0 : geo.w - TIME_LORD_THUMB_TRACK;
  return {
    trackX,
    x: trackX + THUMB_BORDER + THUMB_INSET,
    y: top + THUMB_INSET + (travel * layout.scroll) / layout.maxScroll,
    width: TIME_LORD_THUMB_TRACK - THUMB_BORDER - 2 * THUMB_INSET,
    height,
    travel,
    maxScroll: layout.maxScroll,
    scroll: layout.scroll,
  };
}

/** The scroll thumb is under (x, y): the track's whole width along the thumb. */
export function timeLordThumbAt(geo: EphemerisGeometry, layer: EphemerisTimeLordLayer | undefined, top: number, x: number, y: number): boolean {
  const thumb = timeLordBandThumb(geo, layer, top);
  return thumb != null && x >= thumb.trackX && x <= thumb.trackX + TIME_LORD_THUMB_TRACK && y >= thumb.y && y <= thumb.y + thumb.height;
}

/** The pointer is anywhere over the band (margins and lanes) while the band
 * overflows: there a vertical wheel scrolls the band. Without overflow it
 * zooms the time axis, as everywhere else. */
export function timeLordWheelScrolls(geo: EphemerisGeometry, layer: EphemerisTimeLordLayer | undefined, top: number, x: number, y: number): boolean {
  const layout = timeLordBandLayout(layer, top);
  return !!layout && layout.maxScroll > 0 && inBand(layout, y) && x >= 0 && x <= geo.w;
}

/** The technique a double-click on (x, y) folds or unfolds: its lanes or
 * side label (a sliver included), at every row size; null elsewhere and on
 * the from-point label (its click is the lane menu). */
export function timeLordFoldAt(geo: EphemerisGeometry, layer: EphemerisTimeLordLayer | undefined, top: number, x: number, y: number): EphemerisTimeLordTechnique | null {
  if (!timeLordBandLayout(layer, top)) return null;
  return timeLordRowAt(geo, layer, top, x, y)?.lane.technique ?? null;
}

/** Every lane's rows from the band's `top`: the one layout the paint and the
 * pointer share. It reads the pane and the lanes alone, never the camera. */
export function timeLordLaneRows(layer: EphemerisTimeLordLayer, top: number): EphemerisTimeLordLaneRows[] {
  if (!layer.height || !layer.lanes.length) return [];
  if (layer.band) return timeLordBandLayout(layer, top)?.rows ?? [];
  const scale = timeLordBandScale(layer.height, layer.lanes, layer);
  let rowTop = top;
  const last = layer.lanes.length - 1;
  return layer.lanes.map((lane, index) => {
    const spacing = laneSpacing(lane, index === last, layer);
    const bandTop = rowTop + spacing.lead * scale;
    const chapterHeight = chapterBandHeight(lane) * scale;
    const firstStripGap = spacing.firstStrip * scale;
    const stripGap = spacing.strip * scale;
    const strips = stripCount(lane);
    const stripsEnd = bandTop + chapterHeight + (strips ? firstStripGap + (strips - 1) * stripGap + strips * SUB_LEVEL_BAND_HEIGHT * scale : 0);
    // The last lane ends exactly at the layer foot (no float drift past it).
    const bottom = index === last ? top + layer.height : stripsEnd;
    rowTop = stripsEnd + spacing.tail * scale;
    return { lane, top: bandTop, chapterHeight, bottom, scale, firstStripGap, stripGap };
  });
}

/** The lane under (x, y): its chapter band or strips (and the gap under
 * them), across the plot and its side label; null outside the band. */
export function timeLordLaneAt(
  geo: EphemerisGeometry,
  layer: EphemerisTimeLordLayer | undefined,
  top: number,
  x: number,
  y: number,
): EphemerisTimeLordTechnique | null {
  return timeLordRowAt(geo, layer, top, x, y)?.lane.technique ?? null;
}

/** The lane rows under (x, y), as timeLordLaneAt finds them; inside the
 * live band's own height only. */
export function timeLordRowAt(
  geo: EphemerisGeometry,
  layer: EphemerisTimeLordLayer | undefined,
  top: number,
  x: number,
  y: number,
): EphemerisTimeLordLaneRows | null {
  if (!layer) return null;
  const left = geo.mirrored ? geo.xOrig : geo.outer;
  const right = geo.mirrored ? geo.plateRight : geo.plotRight;
  if (x < left || x > right) return null;
  if (layer.band && (y < top || y >= top + layer.height)) return null;
  const all = timeLordLaneRows(layer, top);
  // A lane owns its title row (timeline only); the first lane also owns any
  // lead above its band (original gaps).
  const start = (row: EphemerisTimeLordLaneRows) => row.titleTop ?? row.top;
  return all.find((row, i) => y >= (i ? start(row) : Math.min(top, start(row))) && y < (i + 1 < all.length ? start(all[i + 1]) : row.bottom)) ?? null;
}

const LABEL_INSET = 5;
/** Side and releaser label size (e434c9e9): the app's smallest legible UI
 * text (--aries-font-size-small). Fixed: it follows neither the band, the
 * lane height scale, the zoom nor the month labels. */
const LANE_TEXT_PX = 11;
const FROM_GAP = 3;

/** The margin opposite the technique label (right of the plot; left when
 * mirrored) where a lane's from-point sits, and the lane's text row: the one
 * layout the paint and the click share. */
function fromRegion(geo: EphemerisGeometry) {
  const width = (geo.mirrored ? geo.xOrig - geo.outer : geo.plateRight - geo.plotRight) - 2 * LABEL_INSET;
  const edge = geo.mirrored ? geo.xOrig - LABEL_INSET : geo.plotRight + LABEL_INSET;
  return { width, edge };
}

function fromRow(rows: EphemerisTimeLordLaneRows) {
  return { y: rows.top, bandHeight: rows.chapterHeight };
}

/** The exact-date ticks of contacts whose glyphs sit in the events row. */
function paintHitTicks(paint: LanePaint, contacts: readonly EphemerisTimeLordContact[], y: number, height: number) {
  const { ctx, startJd, endJd, xAt, colorOf, style } = paint;
  const tick = Math.min(4, height / 4);
  for (let index = firstVisible(contacts, (c) => c.jd < startJd); index < contacts.length; index++) {
    const contact = contacts[index];
    const { jd } = contact;
    if (jd >= endJd) break;
    const color = contactInk(style, colorOf, contact);
    const x = xAt(jd);
    ctx.fillStyle = color;
    ctx.fillRect(x - 0.75, y, 1.5, tick);
    ctx.fillRect(x - 0.75, y + height - tick, 1.5, tick);
  }
}

/** The glyph pairs the events row paints for every lane whose contacts live
 * there (`hitRow`), in date order, each in the lane's period colour of its
 * promissor, as the band would paint it. */
export function ephemerisTimeLordHits(
  style: EphemerisRenderStyle,
  layer: EphemerisTimeLordLayer | undefined,
  scene?: EphemerisScene,
): readonly EphemerisLaneHit[] {
  if (!layer?.height) return NO_HITS;
  // Lanes, planets, colours, style and scene are retained between frames; a
  // gesture repaints from the cache and allocates nothing.
  const cached = hitsCache;
  if (cached && cached.lanes === layer.lanes && cached.planets === layer.planets && cached.colors === layer.colors
    && cached.style === style && cached.scene === scene) return cached.hits;
  const hits: EphemerisLaneHit[] = [];
  const curves = layer.colors === "curve" && scene ? ephemerisInkTable(scene, style) : null;
  for (const lane of layer.lanes) {
    if (!lane.hitRow || !lane.contacts?.length) continue;
    const colorOf = laneColorOf(style, lane, layer.planets, curves, scene?.inkMode === "dignity");
    for (const contact of lane.contacts) {
      hits.push({ jd: contact.jd, color: contactInk(style, colorOf, contact), aspectGlyph: contact.aspectGlyph, planetGlyph: contact.planetGlyph,
        planetText: contact.planetText, orbDays: lane.hitRow.orbDays, contact });
    }
  }
  hits.sort((a, b) => a.jd - b.jd);
  hitsCache = { lanes: layer.lanes, planets: layer.planets, colors: layer.colors, style, scene, hits };
  return hits;
}

const NO_HITS: readonly EphemerisLaneHit[] = Object.freeze([]);
let hitsCache: {
  lanes: EphemerisTimeLordLayer["lanes"]; planets: EphemerisTimeLordLayer["planets"]; colors: EphemerisTimeLordLayer["colors"];
  style: EphemerisRenderStyle; scene: EphemerisScene | undefined; hits: readonly EphemerisLaneHit[];
} | null = null;

/** Painted from-point labels' x extents per plate geometry (the live frame
 * reuses its geometry; an export has its own), written by the paint that
 * fitted them (never a second fit): technique -> [left, right]. */
const fromLabelExtents = new WeakMap<EphemerisGeometry, Map<EphemerisTimeLordTechnique, readonly [number, number]>>();

/** The lane's menu offers a from-point choice (zodiacal releasing's releaser
 * and start sign, profections' point, primary directions' significator): only
 * then is its from-point label a click target. */
function laneHasFromChoice(lane: EphemerisTimeLordLane): boolean {
  const menu = lane.menu;
  return Boolean(menu && (menu.profectFromOptions?.length || menu.significators?.length
    || menu.options?.releaser?.length || menu.options?.sign?.length));
}

/** The lane whose from-point label is under (x, y): the text as last painted,
 * in its lane's chapter row; null elsewhere, where the label did not fit and
 * for a lane whose menu has no from-point choice. */
export function timeLordFromLabelAt(
  geo: EphemerisGeometry,
  layer: EphemerisTimeLordLayer | undefined,
  top: number,
  x: number,
  y: number,
): EphemerisTimeLordTechnique | null {
  const extents = fromLabelExtents.get(geo);
  if (!layer || !extents) return null;
  if (layer.band && (y < top || y >= top + layer.height)) return null;
  for (const rows of timeLordLaneRows(layer, top)) {
    if (rows.sliver || !laneHasFromChoice(rows.lane)) continue;
    const extent = extents.get(rows.lane.technique);
    if (!extent || x < extent[0] || x > extent[1]) continue;
    const { y: rowY, bandHeight } = fromRow(rows);
    if (y >= rowY && y <= rowY + bandHeight) return rows.lane.technique;
  }
  return null;
}

/** Label widths by font and text: measured once, not every frame. */
const labelWidths = new Map<string, number>();

function labelWidthOf(ctx: CanvasRenderingContext2D, label: string, sizePx = 0, spacing?: UiTextSpacing): number {
  const key = `${ctx.font}${uiTextSpacingKey(spacing)}\u0000${label}`;
  let width = labelWidths.get(key);
  if (width === undefined) {
    width = measureUiText(ctx, label, sizePx, spacing);
    if (labelWidths.size > 64) labelWidths.clear();
    labelWidths.set(key, width);
  }
  return width;
}

/** The side label at its own size, never compressed: the full label, else the
 * middle one, else the short one, else none (with the current `ctx.font`). */
export function fittingTimeLordLabel(ctx: CanvasRenderingContext2D, lane: EphemerisTimeLordLane, width: number, spacing?: UiTextSpacing, px: number = LANE_TEXT_PX): string | undefined {
  if (width <= 0) return undefined;
  for (const label of [lane.label, lane.middleLabel, lane.shortLabel]) {
    if (label && labelWidthOf(ctx, label, px, spacing) <= width) return label;
  }
  return undefined;
}

/** The disclosure marker's widest half (an open marker, pointing down). */
const MARKER_HALF = 3.5;

/** The side label's room: from LABEL_INSET off the plot to LABEL_INSET off
 * the pane's edge, or off the disclosure marker while the markers show (the
 * label never meets a marker nor leaves the pane). Mirrored, the label runs
 * towards the band's scroll bar and stops LABEL_INSET short of its track.
 * `x` is the label's anchor (its right end; its left end when mirrored). */
export function timeLordLabelRoom(geo: EphemerisGeometry, markers: boolean): Readonly<{ x: number; width: number }> {
  if (geo.mirrored) {
    const x = geo.plotRight + LABEL_INSET;
    const limit = (markers ? geo.plateRight - MARKER_X - MARKER_HALF : geo.plateRight) - LABEL_INSET;
    return { x, width: Math.max(0, limit - x) };
  }
  const x = geo.xOrig - LABEL_INSET;
  const limit = markers ? geo.outer + MARKER_X + MARKER_HALF + LABEL_INSET : LABEL_INSET;
  return { x, width: Math.max(0, x - limit) };
}

/** Title widths by font and text, measured once: a larger table than the
 * side labels' (every ruler and sign name, full and alone). */
const titleWidths = new Map<string, number>();

function titleWidthOf(ctx: CanvasRenderingContext2D, text: string, spacing?: UiTextSpacing): number {
  const key = `${ctx.font}${uiTextSpacingKey(spacing)}\u0000${text}`;
  let width = titleWidths.get(key);
  if (width === undefined) {
    width = measureUiText(ctx, text, TIME_LORD_TITLE_TEXT_PX, spacing);
    if (titleWidths.size > 512) titleWidths.clear();
    titleWidths.set(key, width);
  }
  return width;
}

/** A period title at its own size: the full title when it fits the
 * period's visible width less TITLE_ROOM_PAD, else the ruler's name alone,
 * else none (with the current `ctx.font`). */
export function fittingTimeLordTitle(
  ctx: CanvasRenderingContext2D,
  title: TimeLordPeriodTitle,
  visibleWidth: number,
  spacing?: UiTextSpacing,
): string | undefined {
  const room = visibleWidth - TITLE_ROOM_PAD;
  if (room <= 0) return undefined;
  for (const text of title) {
    if (text && titleWidthOf(ctx, text, spacing) <= room) return text;
  }
  return undefined;
}

/** One lane's period titles in its title row: each left-aligned TITLE_INSET
 * inside its period's start, clamped to the plot's left edge (the period
 * running there keeps its title), never over the previous title. */
function paintPeriodTitles(paint: LanePaint, titles: TimeLordPeriodTitles, lane: EphemerisTimeLordLane, y: number) {
  const { ctx, geo, style, startJd, endJd, xAt } = paint;
  const spacing = style.typography.uiSpacing;
  ctx.font = `${TIME_LORD_TITLE_TEXT_PX}px ${style.typography.fontUi}`;
  ctx.textAlign = "left";
  ctx.fillStyle = style.colors.muted;
  const periods = lane.periods;
  let lastRight = -Infinity;
  for (let index = firstVisible(periods, (period) => period[1] <= startJd); index < periods.length; index++) {
    const period = periods[index];
    if (period[0] >= endJd) break;
    const x0 = Math.max(xAt(period[0]), geo.xOrig);
    const x1 = Math.min(xAt(period[1]), geo.plotRight);
    if (x1 - x0 <= TITLE_ROOM_PAD) continue;
    const title = titles.titleOf(lane.technique, period);
    if (!title) continue;
    const text = fittingTimeLordTitle(ctx, title, x1 - x0, spacing);
    if (!text) continue;
    const x = x0 + TITLE_INSET;
    if (x < lastRight) continue;
    drawUiText(ctx, "fill", text, x, y, TIME_LORD_TITLE_TEXT_PX, spacing);
    lastRight = x + titleWidthOf(ctx, text, spacing);
  }
}

type FromLabel = Readonly<{ glyph?: string; text?: string; glyphWidth: number; textWidth: number; width: number }>;

/** The from-point at its own size, never compressed: glyph and full name, else
 * glyph and short name, else glyph alone, else a name alone, else none. The
 * caller sets the UI font; the glyph is measured in the symbol font. */
function fittingFromLabel(
  ctx: CanvasRenderingContext2D,
  point: EphemerisTimeLordFromPoint,
  symbolFont: string,
  uiFont: string,
  width: number,
  spacing?: UiTextSpacing,
): FromLabel | undefined {
  ctx.font = symbolFont;
  const glyphWidth = point.glyph ? labelWidthOf(ctx, point.glyph) : 0;
  ctx.font = uiFont;
  const gap = glyphWidth ? FROM_GAP : 0;
  for (const text of [point.label, point.shortLabel]) {
    if (!text) continue;
    const textWidth = labelWidthOf(ctx, text, LANE_TEXT_PX, spacing);
    if (glyphWidth + gap + textWidth <= width) {
      return { glyph: point.glyph, text, glyphWidth, textWidth, width: glyphWidth + gap + textWidth };
    }
  }
  if (glyphWidth && glyphWidth <= width) return { glyph: point.glyph, glyphWidth, textWidth: 0, width: glyphWidth };
  return undefined;
}

function firstVisible<T>(items: readonly T[], isBefore: (item: T) => boolean): number {
  let left = 0;
  let right = items.length;
  while (left < right) {
    const mid = (left + right) >>> 1;
    if (isBefore(items[mid])) left = mid + 1;
    else right = mid;
  }
  return left;
}

type LanePaint = Readonly<{
  ctx: CanvasRenderingContext2D;
  geo: EphemerisGeometry;
  style: EphemerisRenderStyle;
  startJd: number;
  endJd: number;
  xAt: (jd: number) => number;
  colorOf: (id: number, sign?: number) => string;
  glyphOf: (id: number) => string | undefined;
  /** Scale on every period and band fill alpha (0 = no fill; frames and glyphs keep theirs). */
  fillScale: number;
  /** Lane height scale on the glyph size caps. */
  glyphScale: number;
}>;

/** The lane without bounds: one neutral band across the plot, carrying only the contacts. */
function paintPlainBand(paint: LanePaint, y: number, height: number) {
  if (height < 3) return;
  const { ctx, geo, style, fillScale } = paint;
  if (fillScale > 0) {
    ctx.fillStyle = style.colors.ink;
    ctx.globalAlpha = 0.07 * fillScale;
    ctx.fillRect(geo.xOrig, y, geo.plotWidth, height);
  }
  ctx.globalAlpha = 0.5;
  ctx.strokeStyle = style.colors.ink;
  ctx.lineWidth = CHAPTER_STROKE_WIDTH;
  ctx.beginPath();
  ctx.moveTo(geo.xOrig, y);
  ctx.lineTo(geo.plotRight, y);
  ctx.moveTo(geo.xOrig, y + height);
  ctx.lineTo(geo.plotRight, y + height);
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function paintPeriods(
  paint: LanePaint,
  periods: readonly EphemerisTimeLordPeriod[],
  y: number,
  height: number,
  strokeWidth: number,
  opacity: number,
  marks?: readonly ContactMark[],
  glyphPx?: number,
  /** False when the band sits flush under its parent level: that band's foot rule is the shared edge. */
  topRule = true,
) {
  if (height < 3) return;
  const { ctx, geo, style, startJd, endJd, xAt, colorOf, glyphOf } = paint;
  const fillAlpha = opacity * paint.fillScale;
  // The lord glyph keeps its 100 % share of the band at every lane height.
  const glyphSize = glyphPx ? Math.min(glyphPx, height) : Math.min(14 * paint.glyphScale, height - 2 * paint.glyphScale);
  ctx.font = `${Math.max(1, glyphSize)}px ${style.typography.fontSymbols}`;
  ctx.textAlign = "center";
  ctx.lineWidth = strokeWidth;
  const first = firstVisible(periods, (period) => period[1] <= startJd);
  const glyphMinWidth = Math.max(16, glyphSize + 4);
  let lastColumn = Number.NaN;
  for (let index = first; index < periods.length; index++) {
    const [start, end, planetId, sign] = periods[index];
    if (start >= endJd) break;
    const left = xAt(start);
    const right = xAt(end);
    const x = Math.max(left, geo.xOrig);
    const xEnd = Math.min(right, geo.plotRight);
    const width = xEnd - x;
    if (width < 1) {
      // Sub-pixel cells share a pixel column: one fill per column, never thousands.
      const column = Math.floor(x);
      if (column === lastColumn) continue;
      lastColumn = column;
    }
    const color = colorOf(planetId, sign);
    if (fillAlpha > 0) {
      ctx.fillStyle = color;
      ctx.globalAlpha = fillAlpha;
      ctx.fillRect(x, y, Math.max(width, 1), height);
    }
    if (width < MIN_STROKED_CELL_PX) {
      ctx.globalAlpha = 1;
      continue;
    }
    ctx.globalAlpha = 0.92;
    ctx.strokeStyle = color;
    ctx.beginPath();
    if (topRule) {
      ctx.moveTo(x, y);
      ctx.lineTo(xEnd, y);
    }
    ctx.moveTo(x, y + height);
    ctx.lineTo(xEnd, y + height);
    ctx.stroke();
    ctx.beginPath();
    if (left >= geo.xOrig) {
      ctx.moveTo(left, y);
      ctx.lineTo(left, y + height);
    }
    if (right <= geo.plotRight) {
      ctx.moveTo(right, y);
      ctx.lineTo(right, y + height);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
    const glyph = glyphOf(planetId);
    if (glyph && glyphSize >= 8 && width >= glyphMinWidth) {
      ctx.fillStyle = legibleInk(color, style);
      ctx.fillText(glyph, marks?.length ? lordGlyphX(marks, x, xEnd, glyphSize / 2) : x + width / 2, y + height / 2);
    }
  }
}

/** One visible contact: its exact x, the glyph pair it always shows, and the
 * row (tier) it sits in: 0 is the band's centre line, -1 above it, 1 below. */
type ContactMark = {
  x: number;
  half: number;
  tier: -1 | 0 | 1;
  color: string;
  aspectGlyph: string;
  planetGlyph: string;
  planetText?: string;
  contact: EphemerisTimeLordContact;
};

/** Tier spacing: contact glyph size plus a gap, so three rows plus the lord glyph
 * between them stay clear of each other. */
const TIER_GAP = 3;

/** Every visible contact keeps its exact date and always shows its glyph pair.
 * Pairs that would collide stagger over three rows (centre, up, down); the rows
 * are filled greedily left to right, so layout is one pass over visible marks. */
function layoutContacts(paint: LanePaint, contacts: readonly EphemerisTimeLordContact[], glyphSize: number): ContactMark[] {
  const { style, startJd, endJd, xAt, colorOf } = paint;
  const marks: ContactMark[] = [];
  const half = glyphSize;
  const rowEnd: Record<-1 | 0 | 1, number> = { [-1]: -Infinity, 0: -Infinity, 1: -Infinity };
  const order: readonly (-1 | 0 | 1)[] = [0, -1, 1];
  for (let index = firstVisible(contacts, (contact) => contact.jd < startJd); index < contacts.length; index++) {
    const contact = contacts[index];
    const { jd, aspectGlyph, planetGlyph, planetText } = contact;
    if (jd >= endJd) break;
    const x = xAt(jd);
    let tier = order.find((t) => x - half >= rowEnd[t] + 1);
    if (tier === undefined) tier = order.reduce((best, t) => (rowEnd[t] < rowEnd[best] ? t : best), order[0]);
    rowEnd[tier] = x + half;
    marks.push({ x, half, tier, aspectGlyph, planetGlyph, planetText, contact, color: contactInk(style, colorOf, contact) });
  }
  return marks;
}

/** The ruler glyph's centre: the period's middle, moved to the nearest free spot
 * inside the period when a centre-row contact would overlap it. When the period
 * is too narrow to free it, the glyph stays centred and the blocking contacts
 * move to the rows above or below, so neither is ever hidden. */
function lordGlyphX(marks: readonly ContactMark[], x: number, xEnd: number, glyphHalf: number): number {
  const centre = x + (xEnd - x) / 2;
  const first = firstVisible(marks, (mark) => mark.x + mark.half + glyphHalf <= x);
  const blocked = (c: number, mark: ContactMark) => mark.tier === 0 && Math.abs(mark.x - c) < mark.half + glyphHalf;
  const near: ContactMark[] = [];
  for (let index = first; index < marks.length && marks[index].x - marks[index].half - glyphHalf < xEnd; index++) {
    near.push(marks[index]);
  }
  if (!near.some((mark) => blocked(centre, mark))) return centre;
  const lo = x + glyphHalf;
  const hi = xEnd - glyphHalf;
  let best = Number.NaN;
  for (const mark of near) {
    if (mark.tier !== 0) continue;
    for (const c of [mark.x - mark.half - glyphHalf, mark.x + mark.half + glyphHalf]) {
      if (c < lo || c > hi || near.some((other) => blocked(c, other))) continue;
      if (Number.isNaN(best) || Math.abs(c - centre) < Math.abs(best - centre)) best = c;
    }
  }
  if (!Number.isNaN(best)) return best;
  // No free spot: move the blocking contacts to whichever off-centre row is clear of neighbours.
  for (const mark of near) {
    if (!blocked(centre, mark)) continue;
    const clear = (tier: -1 | 1) => !near.some((other) => other !== mark && other.tier === tier && Math.abs(other.x - mark.x) < 2 * mark.half + 1);
    mark.tier = clear(-1) ? -1 : clear(1) ? 1 : mark.x < centre ? -1 : 1;
  }
  return centre;
}

/** Contacts are the lane's main marks: glyph pairs centred on the band's middle
 * (staggered rows when crowded), each with short edge ticks at its exact date. */
function paintContacts(paint: LanePaint, marks: readonly ContactMark[], y: number, height: number, glyphSize: number) {
  const { ctx, style } = paint;
  ctx.font = `${glyphSize}px ${style.typography.fontSymbols}`;
  ctx.textAlign = "center";
  const mid = y + height / 2;
  const tick = Math.min(3, height / 6);
  let lastTickX = -Infinity;
  for (const mark of marks) {
    ctx.fillStyle = mark.color;
    const baseline = mid + mark.tier * (glyphSize + TIER_GAP);
    if (mark.planetGlyph) ctx.fillText(mark.planetGlyph, mark.x + glyphSize / 2, baseline);
    else if (mark.planetText) {
      ctx.font = `${glyphSize * 0.8}px ${style.typography.fontUi}`;
      const planetTextSpacing = style.typography.uiSpacing;
      ctx.textAlign = "left";
      drawUiText(ctx, "fill", mark.planetText, mark.x + 1, baseline, glyphSize * 0.8, planetTextSpacing);
      ctx.font = `${glyphSize}px ${style.typography.fontSymbols}`;
      ctx.textAlign = "center";
    }
    if (mark.x - lastTickX >= 1.5) {
      ctx.fillRect(mark.x - 0.5, y, 1, tick);
      ctx.fillRect(mark.x - 0.5, y + height - tick, 1, tick);
      lastTickX = mark.x;
    }
    ctx.fillStyle = style.colors.ink;
    ctx.fillText(mark.aspectGlyph, mark.x - glyphSize / 2, baseline);
  }
}

/** The in-band glyph caps' scale for a row: the live band's per-lane scale
 * (never below 100 %: the caps are caps, the band height still bounds the
 * glyphs), else the layer's one scale. */
function rowGlyphScale(layer: EphemerisTimeLordLayer, row: EphemerisTimeLordLaneRows): number {
  return layer.band ? Math.max(1, row.scale) : layer.glyphScale ?? 1;
}

/** The primary direction mark under (x, y) on its band (its glyph pair as
 * the paint lays it out), else null. Marks whose glyphs sit in the events
 * row (`hitRow`) belong to the event lane (EphemerisEventLane.pdHitAt). */
export function timeLordContactAt(
  geo: EphemerisGeometry,
  layer: EphemerisTimeLordLayer | undefined,
  top: number,
  camera: EphemerisCamera,
  style: EphemerisRenderStyle,
  x: number,
  y: number,
): EphemerisTimeLordContact | null {
  if (!layer?.height || camera.spanDays <= 0 || geo.plotWidth <= 0 || x < geo.xOrig || x > geo.plotRight) return null;
  if (layer.band && (y < top || y >= top + layer.height)) return null;
  const row = timeLordLaneRows(layer, top).find((rows) => rows.lane.technique === "circumambulation");
  const contacts = row?.lane.contacts;
  if (!row || row.sliver || row.lane.hitRow || !contacts?.length) return null;
  const { y: bandY, bandHeight } = fromRow(row);
  if (bandHeight < 5 || y < bandY || y > bandY + bandHeight) return null;
  const glyphSize = Math.min(11 * rowGlyphScale(layer, row), bandHeight * 0.275);
  const pxPerDay = geo.plotWidth / camera.spanDays;
  const layout = {
    style,
    startJd: camera.startJd,
    endJd: camera.startJd + camera.spanDays,
    xAt: (jd: number) => geo.xOrig + (jd - camera.startJd) * pxPerDay,
    colorOf: () => style.colors.ink,
  } as unknown as LanePaint;
  const mid = bandY + bandHeight / 2;
  let best: ContactMark | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const mark of layoutContacts(layout, contacts, glyphSize)) {
    if (Math.abs(mark.x - x) > mark.half + 1) continue;
    const distance = Math.abs(mid + mark.tier * (glyphSize + TIER_GAP) - y) + Math.abs(mark.x - x) / 2;
    if (distance < bestDistance) {
      best = mark;
      bestDistance = distance;
    }
  }
  return best?.contact ?? null;
}

/** Each strip uses the plot camera's x transform and draws only visible
 * chapters. With the live band, the lanes are clipped to the band's own
 * height (scrolled), resting slivers draw their major periods alone, and
 * the disclosure chevron (on the hovered lane only) and the scroll thumb
 * (while the lanes overflow) paint over them. */
export function paintEphemerisTimeLords(
  ctx: CanvasRenderingContext2D,
  geo: EphemerisGeometry,
  camera: EphemerisCamera,
  style: EphemerisRenderStyle,
  layer: EphemerisTimeLordLayer,
  top: number,
  scene?: EphemerisScene,
) {
  if (!layer.height || !layer.lanes.length || geo.plotWidth <= 0 || geo.h < style.layout.minCanvasHeight) return;
  const layout = timeLordBandLayout(layer, top);
  const rows = layout ? layout.rows : timeLordLaneRows(layer, top);
  const pxPerDay = geo.plotWidth / camera.spanDays;
  // The side labels take the room really free beside the plot, up to the
  // pane's edge, on every lane: a hovered lane's chevron never shortens its
  // label.
  const { x: labelX, width: labelWidth } = timeLordLabelRoom(geo, false);
  const titles = layout ? layer.band?.titles : undefined;
  // Curve colours read the scene's ink table (built once per scene and style).
  const curves = layer.colors === "curve" && scene ? ephemerisInkTable(scene, style) : null;
  const plateGlyphOf = (id: number) => layer.planets.find((planet) => planet.id === id)?.glyph;
  const base: Omit<LanePaint, "colorOf" | "glyphOf" | "glyphScale"> = {
    ctx, geo, style,
    startJd: camera.startJd,
    endJd: camera.startJd + camera.spanDays,
    xAt: (jd) => geo.xOrig + (jd - camera.startJd) * pxPerDay,
    fillScale: Math.min(Math.max(layer.fill ?? 100, 0), 100) / 100,
  };
  const from = fromRegion(geo);
  const extents = new Map<EphemerisTimeLordTechnique, readonly [number, number]>();
  // An export keeps the live frame's hit-test state as it is.
  if (layer.chrome !== false) fromLabelExtents.set(geo, extents);
  ctx.save();
  if (layout) {
    // The band clips its lanes (labels and from-points included) to its own height.
    ctx.beginPath();
    ctx.rect(0, layout.top, geo.w, layout.height);
    ctx.clip();
  }
  ctx.textBaseline = "middle";
  ctx.setLineDash([]);
  for (const row of rows) {
    const { lane, top: laneTop, chapterHeight, scale, firstStripGap, stripGap } = row;
    if (layout && (row.bottom < layout.top || (row.titleTop ?? laneTop) > layout.top + layout.height)) continue;
    let rowTop = laneTop;
    const y = laneTop;
    const bandHeight = chapterHeight;
    const rulerGlyphs = lane.rulerGlyphs;
    const paint: LanePaint = {
      ...base,
      glyphScale: rowGlyphScale(layer, row),
      colorOf: laneColorOf(style, lane, layer.planets, curves, scene?.inkMode === "dignity"),
      // A node lord's glyph is the payload's (North or South Node), never the plate's node curve.
      glyphOf: rulerGlyphs ? (id) => rulerGlyphs[id] ?? plateGlyphOf(id) : plateGlyphOf,
    };
    const accent = LANE_ACCENT[lane.technique];
    if (row.sliver) {
      // A resting sliver: its major periods only, no label, levels or marks.
      ctx.save();
      ctx.beginPath();
      ctx.rect(geo.xOrig, y - CHAPTER_STROKE_WIDTH, geo.plotWidth, bandHeight + 2 * CHAPTER_STROKE_WIDTH);
      ctx.clip();
      if (lane.plainBand) paintPlainBand(paint, y, bandHeight);
      else paintPeriods(paint, lane.periods, y, bandHeight, SUB_LEVEL_STROKE_WIDTH, 0.2);
      if (layer.chrome !== false && layer.chevronLane === lane.technique) {
        ctx.globalAlpha = SLIVER_HOVER_WASH;
        ctx.fillStyle = style.colors.ink;
        ctx.fillRect(geo.xOrig, y, geo.plotWidth, bandHeight);
        ctx.globalAlpha = 1;
      }
      ctx.restore();
      if (layer.chrome !== false && layer.chevronLane === lane.technique && labelWidth > 0) {
        // The hovered sliver's name beside it, over the gutter (never clipped to the strip).
        ctx.font = `${SLIVER_NAME_PX}px ${style.typography.fontUi}`;
        ctx.textAlign = geo.mirrored ? "left" : "right";
        const name = fittingTimeLordLabel(ctx, lane, labelWidth, style.typography.uiSpacing, SLIVER_NAME_PX);
        if (name) {
          ctx.fillStyle = style.colors.muted;
          drawUiText(ctx, "fill", name, labelX, y + bandHeight / 2, SLIVER_NAME_PX, style.typography.uiSpacing);
        }
      }
      continue;
    }
    if (labelWidth > 0) {
      ctx.font = `${LANE_TEXT_PX}px ${style.typography.fontUi}`;
      ctx.textAlign = geo.mirrored ? "left" : "right";
      const label = fittingTimeLordLabel(ctx, lane, labelWidth, style.typography.uiSpacing);
      if (label) {
        ctx.fillStyle = legibleInk(style.colors[accent], style);
        drawUiText(ctx, "fill", label, labelX, y + bandHeight / 2, LANE_TEXT_PX, style.typography.uiSpacing);
      }
    }
    // A plain directions band paints no periods, so it names none.
    if (titles && row.titleTop !== undefined && !lane.plainBand) paintPeriodTitles(paint, titles, lane, row.titleTop + TIME_LORD_TITLE_ROW_PX / 2);
    if (lane.fromPoint && from.width > 0) {
      const uiFont = `${LANE_TEXT_PX}px ${style.typography.fontUi}`;
      const symbolFont = `${LANE_TEXT_PX}px ${style.typography.fontSymbols}`;
      const fitted = fittingFromLabel(ctx, lane.fromPoint, symbolFont, uiFont, from.width, style.typography.uiSpacing);
      if (fitted) {
        // Reading order glyph, name: from the plot outward, or ending at the plot's edge when mirrored.
        const startX = geo.mirrored ? from.edge - fitted.width : from.edge;
        ctx.textAlign = "left";
        ctx.fillStyle = legibleInk(style.colors[accent], style);
        const midY = y + bandHeight / 2;
        if (fitted.glyph) {
          ctx.font = symbolFont;
          ctx.fillText(fitted.glyph, startX, midY);
        }
        if (fitted.text) {
          ctx.font = uiFont;
          drawUiText(ctx, "fill", fitted.text, startX + (fitted.glyph ? fitted.glyphWidth + FROM_GAP : 0), midY, LANE_TEXT_PX, style.typography.uiSpacing);
        }
        extents.set(lane.technique, [startX, startX + fitted.width]);
      }
    }
    ctx.save();
    ctx.beginPath();
    // The clip keeps the band's edge strokes whole: a 1 px rule on the band's
    // top edge would otherwise lose its upper half and paint thinner.
    ctx.rect(geo.xOrig, rowTop - CHAPTER_STROKE_WIDTH, geo.plotWidth, row.bottom - rowTop + 2 * CHAPTER_STROKE_WIDTH);
    ctx.clip();
    const contacts = lane.contacts;
    const contactSize = Math.min(11 * paint.glyphScale, bandHeight * 0.275);
    const marks = contacts?.length && bandHeight >= 5 && !lane.hitRow ? layoutContacts(paint, contacts, contactSize) : undefined;
    if (lane.plainBand) paintPlainBand(paint, y, bandHeight);
    else paintPeriods(paint, lane.periods, y, bandHeight, CHAPTER_STROKE_WIDTH, 0.2, marks,
      lane.hitRow ? lane.hitRow.lordGlyphScale * bandHeight : undefined);
    if (marks) paintContacts(paint, marks, y, bandHeight, contactSize);
    if (lane.hitRow?.ticks && contacts?.length) paintHitTicks(paint, contacts, y, bandHeight);
    rowTop += chapterHeight;
    const subLevels = lane.subLevels ?? [];
    for (let i = 0; i < subLevels.length; i++) {
      const gap = i ? stripGap : firstStripGap;
      rowTop += gap;
      paintPeriods(paint, subLevels[i].periods, rowTop, SUB_LEVEL_BAND_HEIGHT * scale, SUB_LEVEL_STROKE_WIDTH, 0.13,
        undefined, undefined, gap > 0);
      rowTop += SUB_LEVEL_BAND_HEIGHT * scale;
    }
    ctx.restore();
  }
  if (layout?.markers) paintBandChrome(ctx, geo, style, layer, layout);
  ctx.restore();
}

/** The live band's disclosure chevron on the hovered lane only (down on a
 * big lane, right on a small one), in the muted text colour, and its
 * scroll thumb (inside the band's clip). */
function paintBandChrome(ctx: CanvasRenderingContext2D, geo: EphemerisGeometry, style: EphemerisRenderStyle, layer: EphemerisTimeLordLayer, layout: TimeLordBandLayout) {
  ctx.fillStyle = style.colors.muted;
  const chevronLane = layer.chevronLane ?? null;
  if (layout.markers && chevronLane) {
    for (const row of layout.rows) {
      if (row.lane.technique !== chevronLane) continue;
      if (row.bottom < layout.top || row.top > layout.top + layout.height) continue;
      const { x: cx, y: cy } = markerCentre(geo, row);
      ctx.beginPath();
      if (row.big) {
        // Big: pointing down.
        ctx.moveTo(cx - 3.5, cy - 2.5);
        ctx.lineTo(cx + 3.5, cy - 2.5);
        ctx.lineTo(cx, cy + 2.5);
      } else {
        // Small: pointing right, left when mirrored (a sliver's a little smaller).
        const half = row.sliver ? 2.5 : 3.5;
        const dir = geo.mirrored ? -1 : 1;
        ctx.moveTo(cx - 2.5 * dir, cy - half);
        ctx.lineTo(cx + 2.5 * dir, cy);
        ctx.lineTo(cx - 2.5 * dir, cy + half);
      }
      ctx.closePath();
      ctx.fill();
    }
  }
  const thumb = timeLordBandThumb(geo, layer, layout.top);
  if (thumb) {
    // The shared ScrollBar's thumb: fully rounded, in the border colour.
    ctx.fillStyle = style.colors.rule;
    if (typeof ctx.roundRect === "function") {
      ctx.beginPath();
      ctx.roundRect(thumb.x, thumb.y, thumb.width, thumb.height, thumb.width / 2);
      ctx.fill();
    } else ctx.fillRect(thumb.x, thumb.y, thumb.width, thumb.height);
  }
}
