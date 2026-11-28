// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// One plate paint for the live frame and for Save as image / chart export:
// the same geometry call, scene, style and painters, so an exported PNG is
// the plate on screen.

import type { EphemerisCamera } from "./ephemeris-camera";
import { paintEphemerisCrosshair, type EphemerisCrosshair, type EphemerisCrosshairLabelTune } from "./ephemeris-crosshair";
import { paintEphemerisChrome } from "./ephemeris-chrome-paint";
import { computeEphemerisGeometry, PlateRules, type EphemerisGeometry, type TextMeasure } from "./ephemeris-geometry";
import type { EphemerisFrameData } from "./ephemeris-block-store";
import type { EphemerisEventColoringMemo } from "./ephemeris-event-colors";
import type { EphemerisEventFlags, EphemerisEventFlagsTune, EphemerisEventHover } from "./ephemeris-event-flags";
import type { EphemerisEventLane, EphemerisEventLanePlace } from "./ephemeris-event-lane";
import { ephemerisNowLineTagHeight, ephemerisNowLineX, paintEphemerisNowLineTagAt, paintEphemerisPlot, paintEphemerisTimeRuler, type EphemerisPlotGpuCurves } from "./ephemeris-plot-paint";
import type { EphemerisPaintMarks } from "./ephemeris-provisional";
import { paintEphemerisContacts, paintEphemerisRadix, paintEphemerisRadixBands, type EphemerisRadixLayer } from "./ephemeris-radix";
import type { EphemerisRadixRecede } from "./ephemeris-recede-fade";
import type { EphemerisRenderStyle } from "./ephemeris-render-style";
import { ephemerisShownAsteroidLabels, isEphemerisAsteroid, type EphemerisScene, type EphemerisSurface } from "./ephemeris-scene";
import { ephemerisTimeLordHits, paintEphemerisTimeLords, timeLordBandLayout, timeLordFootTagTop, timeLordLaneRows, type EphemerisTimeLordLayer } from "./ephemeris-time-lords";
import type { EphemerisEventMark } from "@/lib/daemon/client";

/** `axisHeight`: the plate's height with the lanes at 100 %, when taller
 * lanes take some of it; the time axis keeps the size it has there. */
/** `foot`: timeline only, room laid out under the plate's foot (between its
 * dates and the events row, px): the plate's `h` grows by it, its rule,
 * time axis and fonts stay as at `h` alone. */
export type EphemerisPlateSize = Readonly<{ w: number; h: number; dpr: number; axisHeight?: number; foot?: number }>;

/** Everything the chrome layer reads: it repaints only when one of these
 * changes (by identity). */
export function ephemerisChromeInputs(size: EphemerisPlateSize, style: EphemerisRenderStyle, scene: EphemerisScene): readonly unknown[] {
  return [size.w, size.h, size.dpr, size.axisHeight ?? 0, size.foot ?? 0, style, scene.mode, scene.showGrid, scene.signGlyphs, scene.planets, scene.modulus, scene.mirrored, scene.showEquator, scene.showSignBands, scene.showRadix, scene.headerControls?.width ?? 0,
    ephemerisShownAsteroidLabels(scene).join("\u0000")];
}

export function sameEphemerisChromeInputs(a: readonly unknown[] | null, b: readonly unknown[]): boolean {
  return a != null && a.length === b.length && b.every((v, i) => v === a[i]);
}

/** The plate geometry for this size, scene and style. The natal label column is always reserved (radix on or off), so
 * toggling the radix layer never moves the plot. */
export function ephemerisPlateGeometry(
  size: EphemerisPlateSize,
  scene: EphemerisScene,
  style: EphemerisRenderStyle,
  measure: TextMeasure,
): EphemerisGeometry {
  const geo = computeEphemerisGeometry(size.w, size.h, scene.mode, measure, style, scene.modulus, scene.mirrored ?? false, scene.showSignBands ?? false, true, {
    planets: scene.planets.filter((planet) => !isEphemerisAsteroid(planet)).map((planet) => planet.glyph),
    signs: scene.signGlyphs,
    texts: ephemerisShownAsteroidLabels(scene),
  }, scene.headerControls, size.axisHeight);
  const foot = Math.max(0, size.foot ?? 0);
  return foot ? { ...geo, h: geo.h + foot } : geo;
}

/** The scene an exported plate paints: the live scene, every heavy field by
 * identity, without the pointer's highlight or natal-line focus (hovered or
 * pinned). */
export function ephemerisExportScene(scene: EphemerisScene): EphemerisScene {
  return scene.highlightPlanetId == null && scene.radixFocusKey == null
    ? scene
    : { ...scene, highlightPlanetId: null, radixFocusKey: null, radixFocusPinned: false };
}

const NO_MARKS: readonly EphemerisEventMark[] = Object.freeze([]);

export type EphemerisEventsLayer = Readonly<{
  painters: Readonly<{ flags: EphemerisEventFlags; lane: EphemerisEventLane; coloring: EphemerisEventColoringMemo }>;
  marks: readonly EphemerisEventMark[];
  tune: EphemerisEventFlagsTune;
  /** Hidden tag ids (and the untagged entry), ephemeris-event-colors. */
  hiddenTags: readonly string[];
  showFlags: boolean;
  /** 0 = no timeline. */
  laneHeight: number;
  /** Timeline only: the events lift, the direction leaders and the title
   * pitch (the Time Lord strip tuner's); absent = today's. */
  place?: EphemerisEventLanePlace;
  /** The event timeline is on; off, the lane (kept for primary direction
   * hits) carries the hits alone and the events stay flags in the plot.
   * Absent = on. */
  showTimeline?: boolean;
  /** The live frame's hovered event; absent on Save as image and chart export. */
  hover?: EphemerisEventHover;
  /** The clicked event, its flag unfolded to the whole note (kept on Save as image). */
  unfolded?: string | null;
}>;

export type EphemerisPlateLayers = Readonly<{
  geo: EphemerisGeometry;
  camera: EphemerisCamera;
  data: EphemerisFrameData;
  scene: EphemerisScene;
  style: EphemerisRenderStyle;
  measure: TextMeasure;
  radix: EphemerisRadixLayer;
  /** The live frame's ingress glyphs and station letters, provisional ones
   * included (ephemeris-provisional); absent = the daemon's rows alone. */
  marks?: EphemerisPaintMarks;
  /** The live pin fade (frame only); absent = settled from the scene, as an
   * export paints. */
  recede?: EphemerisRadixRecede;
  /** The radix's saved events: flags over everything in the plot and the
   * timeline in the strip of `laneHeight` under the plate; absent when both
   * are off. */
  events?: EphemerisEventsLayer;
  timeLords?: EphemerisTimeLordLayer;
  /** The Time Lord band's top in plate coordinates when it sits above the
   * plate (negative: the caller shifts the plate down by the band's height);
   * absent = under the events row. */
  timeLordsTop?: number | null;
  /** The Time Lord band takes the whole pane (the sash dragged past the
   * plot's minimum): the plot is not drawn, only the plate's time axis as a
   * ruler (the caller shifts the plate so its axis band is on screen), the
   * events row and the band. */
  timelineOnly?: boolean;
  /** The live frame's GPU curve layer is painting the curves (ephemeris-gl-curves);
   * absent on Save as image, chart export and the 2D fallback. */
  gpuCurves?: EphemerisPlotGpuCurves;
  /** The double-clicked point's dotted crosshair (view state; kept on Save as image). */
  crosshair?: EphemerisCrosshair | null;
  /** Its label's look (dev panel), independent of the events layer. */
  crosshairTune?: EphemerisCrosshairLabelTune;
  /** Live frame, timeline only, strip under the header: the current date
   * repeated at the now-line's foot, the tag's top from
   * `under` (just under the last lane plus its gap) and `foot` (the pane's
   * foot less its inset), plate px (timeLordFootTagTop). Never in export. */
  nowFoot?: Readonly<{ under: number; foot: number }>;
}>;

const TIMELINE_CURSOR_DASH = [2.5, 3];
const TIMELINE_CURSOR_WIDTH_SCALE = 1.6;
const TIMELINE_CURSOR_OPACITY_SCALE = 0.85;

/** Resume the reading line below its date tag (the `height` strip under the
 * plate) and, with the Time Lord band above the plate, through that band
 * (`aboveHeight`, plate coordinates -aboveHeight..0), behind event and period
 * marks: the same dash, colour and width in both. */
export function paintEphemerisTimelineCursor(
  surface: EphemerisSurface,
  geo: EphemerisGeometry,
  style: EphemerisRenderStyle,
  height: number,
  aboveHeight = 0,
  /** The band's top above the plate (plate coordinates); absent = -aboveHeight, ending at the plate's top. */
  aboveTop = -aboveHeight,
): void {
  const below = height > 4;
  const above = aboveHeight > 4;
  if ((!below && !above) || geo.plotWidth <= 0 || geo.h < style.layout.minCanvasHeight || geo.w < style.layout.minCanvasWidth) return;
  const { ctx, dpr } = surface;
  ctx.save();
  ctx.globalAlpha = style.now.nowLineOpacity * TIMELINE_CURSOR_OPACITY_SCALE;
  const rules = new PlateRules(ctx, style.colors.accent, dpr);
  const x = ephemerisNowLineX(geo);
  const width = style.now.nowLineWidth * TIMELINE_CURSOR_WIDTH_SCALE;
  if (below) rules.vertical(x, geo.h + 1, geo.h + height - 3, width, TIMELINE_CURSOR_DASH);
  if (above) rules.vertical(x, aboveTop + 3, aboveTop + aboveHeight - 1, width, TIMELINE_CURSOR_DASH);
  ctx.restore();
}

/** The reading line through the timeline strips: under the plate through
 * the events row and the Time Lord band; with the band above the plate
 * (`timeLordsTop`, negative) through the events row below and the band above. */
export function paintEphemerisLaneCursor(
  surface: EphemerisSurface,
  geo: EphemerisGeometry,
  style: EphemerisRenderStyle,
  eventHeight: number,
  timeLords: EphemerisTimeLordLayer | undefined,
  timeLordsTop: number | null | undefined,
): void {
  const band = timeLords?.height ?? 0;
  if (timeLordsTop == null) paintEphemerisTimelineCursor(surface, geo, style, eventHeight + band);
  else paintEphemerisTimelineCursor(surface, geo, style, eventHeight, band, timeLordsTop);
}

/** Chrome under (skipped when null: the retained chrome is still current),
 * then the plot, the radix layer and the event flags over it. */
export function paintEphemerisPlate(
  chrome: EphemerisSurface | null,
  plot: EphemerisSurface,
  { geo, camera, data, scene, style, measure, radix, marks, recede, events, timeLords, timeLordsTop, timelineOnly, gpuCurves, crosshair, crosshairTune, nowFoot }: EphemerisPlateLayers,
): void {
  if (timelineOnly) {
    paintEphemerisTimeRuler(plot, geo, camera, scene, style, measure);
    // The date repeated at the now-line's foot: the live frame only (never
    // an export, whose layer has no chrome), the strip under the header.
    const footTop = scene.showNowLine && nowFoot && timeLordsTop == null && timeLords && timeLords.chrome !== false
      ? timeLordFootTagTop({ contentBottom: nowFoot.under, gap: 0, foot: nowFoot.foot, inset: 0, tagHeight: ephemerisNowLineTagHeight(geo, style) })
      : null;
    if (scene.showNowLine) {
      if (footTop != null) paintEphemerisTimelineCursor(plot, geo, style, footTop - geo.h + 3);
      else paintEphemerisLaneCursor(plot, geo, style, events?.laneHeight ?? 0, timeLords, timeLordsTop);
    }
    // No plot, so no event flags over it: the events row stays.
    paintEphemerisTimelineBands(plot.ctx, geo, camera, style, scene, events?.showFlags ? { ...events, showFlags: false } : events, timeLords, timeLordsTop);
    if (footTop != null) paintEphemerisNowLineTagAt(plot, geo, camera, scene, style, measure, footTop);
    return;
  }
  if (chrome) paintEphemerisChrome(chrome, geo, scene, style);
  const bands = scene.showRadix && scene.showRadixBands
    ? (ctx: CanvasRenderingContext2D) => paintEphemerisRadixBands(ctx, geo, radix, scene, style, recede)
    : undefined;
  paintEphemerisPlot(plot, geo, camera, data, scene, style, measure, bands, marks, gpuCurves);
  if (scene.showRadix) paintEphemerisRadix(plot, geo, camera, radix, scene, style, recede);
  if (scene.showPlanetContacts) paintEphemerisContacts(plot, geo, camera, radix, scene, style);
  paintEphemerisCrosshair(plot, geo, camera, scene.mode, style, crosshair, crosshairTune ?? events?.tune);
  if (scene.showNowLine) paintEphemerisLaneCursor(plot, geo, style, events?.laneHeight ?? 0, timeLords, timeLordsTop);
  paintEphemerisTimelineBands(plot.ctx, geo, camera, style, scene, events, timeLords, timeLordsTop);
}

/** Each events tune with its direction stems hanging from the plot instead
 * of the directions strip, built once per tune (a gesture allocates nothing). */
const stemsFromPlotTunes = new WeakMap<EphemerisEventFlagsTune, EphemerisEventFlagsTune>();
function stemsFromPlot(tune: EphemerisEventFlagsTune): EphemerisEventFlagsTune {
  let out = stemsFromPlotTunes.get(tune);
  if (!out) {
    out = { ...tune, pdStemsFromLane: false };
    stemsFromPlotTunes.set(tune, out);
  }
  return out;
}

/** The directions lane's top in the band laid out at `bandTop`, as it sits
 * unscrolled (plate px); null without one. */
function directionsLaneTop(timeLords: EphemerisTimeLordLayer, bandTop: number): number | null {
  const band = timeLordBandLayout(timeLords, bandTop);
  const row = (band?.rows ?? timeLordLaneRows(timeLords, bandTop)).find((r) => r.lane.hitRow);
  return row ? row.top + (band?.scroll ?? 0) : null;
}

/** The events flags and timeline row, the Time Lord band (under the events
 * row, or above the plate at `timeLordsTop`) and the direction leaders that
 * join each glyph pair in the events row to its date. Under the plate a
 * leader rises from the directions strip's foot (pdStemsFromLane) or from
 * the plot; with the band above the plate the strip is not under the glyph
 * pairs, so every leader hangs from the plot and the strip keeps its ticks. */
export function paintEphemerisTimelineBands(
  ctx: CanvasRenderingContext2D,
  geo: EphemerisGeometry,
  camera: EphemerisCamera,
  style: EphemerisRenderStyle,
  scene: EphemerisScene,
  events: EphemerisEventsLayer | undefined,
  timeLords: EphemerisTimeLordLayer | undefined,
  timeLordsTop: number | null | undefined,
): void {
  const eventHeight = events?.laneHeight ?? 0;
  const lanesAbove = timeLordsTop != null;
  if (events) {
    const coloring = events.painters.coloring.get(events.marks, events.tune, style.colors.paper, events.hiddenTags);
    if (events.showFlags) events.painters.flags.paint(ctx, geo, camera, style, events.marks, events.tune, coloring, events.hover, events.unfolded ?? null);
    if (events.laneHeight > 0) {
      const hits = ephemerisTimeLordHits(style, timeLords, scene);
      const laneMarks = events.showTimeline === false ? NO_MARKS : events.marks;
      const laneTune = lanesAbove && events.tune.pdStemsFromLane ? stemsFromPlot(events.tune) : events.tune;
      // Timeline only: the directions lane's top (unscrolled), which the
      // tuner's leader length is measured to.
      const pdLaneTop = events.place && timeLords && !lanesAbove && hits.length ? directionsLaneTop(timeLords, geo.h + eventHeight) : null;
      events.painters.lane.paint(ctx, geo, camera, style, laneMarks, laneTune, coloring, events.laneHeight, events.hover, events.unfolded ?? null, hits,
        events.place, pdLaneTop);
    }
  }
  if (timeLords) paintEphemerisTimeLords(ctx, geo, camera, style, timeLords, timeLordsTop ?? geo.h + eventHeight, scene);
  // Direction hit stems: one line from each glyph pair down through the whole
  // directions strip (the strip's foot is the hit's exact date on the lane).
  if (events && timeLords && !lanesAbove && events.laneHeight > 0 && events.tune.pdStemsFromLane) {
    const bandTop = geo.h + eventHeight;
    const strip = timeLordLaneRows(timeLords, bandTop).find((row) => row.lane.hitRow);
    // A scrolled band: the stems stop at its edge where the strip is out of view.
    const band = timeLordBandLayout(timeLords, bandTop);
    const foot = strip ? strip.top + strip.chapterHeight : 0;
    if (strip) events.painters.lane.paintStemsFrom(ctx, ephemerisTimeLordHits(style, timeLords, scene),
      band ? Math.min(Math.max(foot, band.top), band.top + band.height) : foot, events.tune);
  }
}
