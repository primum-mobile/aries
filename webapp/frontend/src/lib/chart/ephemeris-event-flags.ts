// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The radix's saved events as flags on the Graphic Ephemeris plot: a
// full-height line at each event's moment and, right of it, the title, the
// date and the first lines of the note in the colour of the event's first
// tag, straight on the plot (no backing, no legend). Ported from the design
// mockup (design-lab/paint/ephemeris-events.ts, its prototype look with the
// plot-label refinements: a stable height per event, overlap avoidance,
// folding to the room before the next event). The date is a link (hitPart
// tells it from the rest of the text). A flag unfolds to its whole note by
// itself once the room before the next event's line reaches its full label
// width (times unfoldRoom), keeping that width so its line breaks stay. Every
// flag's text has a translucent backing in the plate colour (a halo round
// the letters and a rounded panel). `unfolded` forces one flag open, placed
// first and painted last, with its own backing (the design mockups use it).
//
// Hidden tags hide their events (an event shows while one of its tags is
// on); a hidden event takes no room, and every event keeps the height of its
// place in the full list. Colours: ephemeris-event-colors.
//
// Layout is in camera-free coordinates (x relative to the first event), so a
// pan only translates it; it is redone when the marks, the tune, the font,
// the plot height or the zoom (px per day) change. Word widths are measured
// once per event and font, and wrapping is arithmetic on them.

import type { EphemerisCamera } from "./ephemeris-camera";
import { drawUiText, measureUiText, NO_UI_TEXT_SPACING, uiTextSpacingKey, type UiTextSpacing } from "./canvas-typography";
import type { EphemerisGeometry } from "./ephemeris-geometry";
import type { EphemerisRenderStyle } from "./ephemeris-render-style";
import type { EphemerisChartNames, EphemerisEventMark } from "@/lib/daemon/client";
import { ephemerisEventShown, type EphemerisEventColoring } from "./ephemeris-event-colors";

export type EphemerisEventFlagsTune = Readonly<{
  /** Title size in CSS px; date and note at 0.95 of it. */
  textPx: number;
  lineWidth: number;
  /** Line opacity, percent. */
  lineOpacity: number;
  /** Note lines under the title and date (0 = title and date only). */
  noteLines: number;
  /** Label width as a multiple of the text size. */
  labelWidth: number;
  /** OKLCH lightness of tag colours (percent) on dark and on light plates. */
  tagLightDark: number;
  tagLightLight: number;
  /** OKLCH chroma × 100 of tag colours. */
  tagChroma: number;
  /** Share of the plot height the flags scatter over, percent (0 = packed at the top). */
  spread: number;
  /** A flag takes the free place nearest its own height, so texts never cover each other. */
  avoidOverlaps: boolean;
  /** A label is only as wide as the room up to the next event's line. */
  fold: boolean;
  /** Timeline lane: title rows under the marker line. */
  laneRows: number;
  /** Timeline marker diameter as a multiple of the text size. */
  markerSize: number;
  /** The event line continued faintly across the date axis to its marker, percent (0 off). */
  bridgeOpacity: number;
  /** Timeline titles carry their date. */
  laneDates: boolean;
  /** Crowded timeline events as one bar over their span: its height and
   * shortest width as multiples of the marker, and the count on it. */
  clusterBarHeight: number;
  clusterBarMin: number;
  clusterCount: boolean;
  /** Line width of the hovered event (flag line, timeline stem and bridge) as a multiple. */
  hoverLineScale: number;
  /** The hovered event's title one weight step heavier. */
  hoverBold: boolean;
  /** Note lines of an unfolded flag, at most. */
  unfoldLines: number;
  /** A flag unfolds to its whole note once the room before the next event's
   * line is this multiple of its label width (1 = as soon as it reaches its
   * full width). */
  unfoldRoom: number;
  /** The camera slide to an event clicked in the Events pane, ms (0 = a jump). */
  focusSlideMs: number;
  /** The point crosshair's label: text size (0 hides it), opacity percent, at the plot's right end. */
  crosshairLabelPx: number;
  crosshairLabelOpacity: number;
  crosshairLabelRight: boolean;
  /** Every flag's backing in the plate colour, translucent so lines and
   * curves show through: a halo round each letter (px, 0 off) and its
   * opacity, percent; a rounded panel behind the text, opacity percent
   * (0 off), corner radius and room round the text in px. */
  flagHalo: number;
  flagHaloOpacity: number;
  flagPanel: number;
  flagPanelRadius: number;
  flagPanelPad: number;
  /** The same backing for the clicked (unfolded) flag. */
  unfoldHalo: number;
  unfoldHaloOpacity: number;
  unfoldPanel: number;
  unfoldPanelRadius: number;
  unfoldPanelPad: number;
  /** Primary direction hits share the events row: their glyph pair (aspect,
   * promissor) on the marker line, a stem from the plot down to it, and the
   * directions lane a strip of `pdStripHeight` with the exact-date ticks. */
  pdInEventRow: boolean;
  pdHitPx: number;
  pdStemWidth: number;
  /** Stem opacity, percent. */
  pdStemOpacity: number;
  pdStripHeight: number;
  /** Term lord glyph size in the directions strip, as a share of its height. */
  pdLordGlyphScale: number;
  /** Hit stems rise from the directions strip to the glyph pair (on), or
   * hang from the plot down to it (off). */
  pdStemsFromLane: boolean;
  /** An event marker that collides with a hit steps down out of its way. */
  pdEventsYield: boolean;
  /** Time lord lanes: the px gap at lane height 100 % between adjacent levels
   * of a technique (profections year and month, ZR chapter and L2 ...) and
   * between two techniques (PD, profections, ZR). Both scale with the bands
   * at other lane heights; at 0 levels share one edge rule. */
  laneLevelGap: number;
  laneTechniqueGap: number;
  /** The lanes with 495f65df's row gaps (2 / 3 / 5 / 4 / 2 px at 100 %,
   * scaled with the lane height); the two gap values are ignored, not changed. */
  laneOriginalGaps: boolean;
}>;

export const EPHEMERIS_EVENT_FLAGS_DEFAULT: EphemerisEventFlagsTune = Object.freeze({
  textPx: 10.5,
  lineWidth: 1.5,
  lineOpacity: 100,
  noteLines: 6,
  labelWidth: 14,
  tagLightDark: 79,
  tagLightLight: 52,
  tagChroma: 22,
  spread: 100,
  avoidOverlaps: true,
  fold: true,
  laneRows: 2,
  markerSize: 0.62,
  bridgeOpacity: 35,
  laneDates: true,
  clusterBarHeight: 0.6,
  clusterBarMin: 1.5,
  clusterCount: true,
  hoverLineScale: 2,
  hoverBold: true,
  unfoldLines: 24,
  unfoldRoom: 1,
  focusSlideMs: 120,
  crosshairLabelPx: 10,
  crosshairLabelOpacity: 75,
  crosshairLabelRight: true,
  // The default backing appears on every flag. The clicked flag starts
  // from the same values.
  flagHalo: 3.5,
  flagHaloOpacity: 20,
  flagPanel: 20,
  flagPanelRadius: 14,
  flagPanelPad: 0,
  unfoldHalo: 3.5,
  unfoldHaloOpacity: 35,
  unfoldPanel: 35,
  unfoldPanelRadius: 14,
  unfoldPanelPad: 0,
  // Design round 3 (22 Nov, PD lane flip-book "shared row refined").
  pdInEventRow: true,
  pdHitPx: 17,
  pdStemWidth: 1.5,
  pdStemOpacity: 70,
  pdStripHeight: 22,
  pdLordGlyphScale: 0.85,
  pdStemsFromLane: true,
  pdEventsYield: true,
  // Default edge and stem sizes at full scale.
  laneLevelGap: 2,
  laneTechniqueGap: 2.5,
  laneOriginalGaps: false,
});

/** The live frame's pointer state for the events (absent on Save as image):
 * the painters record where they put each event, for hit testing, and the
 * hovered one paints a little heavier. */
export type EphemerisEventHover = Readonly<{
  id: string | null;
  /** The pointer is on the flag's date, a link to the event's chart: it paints underlined. */
  onDate?: boolean;
  /** The event clicked on the plate (or in the Events pane): it stays highlighted as if hovered. */
  selected?: string | null;
}>;

/** Where on a flag a point lies: its date (the link), its text, or its line. */
export type EphemerisEventFlagPart = "date" | "text" | "line";
export type EphemerisEventFlagHit = Readonly<{ id: string; part: EphemerisEventFlagPart }>;

/** Extra px around a flag's line that still hits it. */
const LINE_SLOP = 3;

/** What a right-click on the plate acts on: the event under the pointer
 * (flag or timeline item), whose own moment the timed opens use; else a plot
 * point (station, lunation disc, natal crossing, contact) at its exact
 * moment; else the pointer's plot moment with no event or point. */
export function ephemerisMenuTarget(
  marks: readonly EphemerisEventMark[],
  eventId: string | null,
  pointerJd: number | null,
  onPoint = false,
): { event: EphemerisEventMark | null; point: boolean; jd: number | null } {
  const event = eventId != null ? marks.find((mark) => mark.id === eventId) ?? null : null;
  if (event) return { event, point: false, jd: event.jd };
  return { event: null, point: onPoint && pointerJd != null, jd: pointerJd };
}

/** The name a chart opened from a plot point takes, as its list row names
 * it: an eclipse its engine name, a New or Full Moon and a planet's station
 * by the daemon's Synodic naming; other points (contacts, crossings,
 * declination turns) open unnamed, as in the transit lists. */
export function ephemerisPointChartName(
  hit: { planet?: number; lunation?: { kind: "new" | "full"; eclipseLabel?: string }; info: { stationCode?: string } } | null,
  names: EphemerisChartNames | undefined,
): string | null {
  if (!hit || hit.planet == null) return null;
  if (hit.lunation) return hit.lunation.eclipseLabel || names?.lunations[hit.lunation.kind] || null;
  const code = hit.info.stationCode?.toUpperCase();
  if (code === "SR" || code === "SD") return names?.stations[String(hit.planet)]?.[code] ?? null;
  return null;
}

const NOTE_SCALE = 0.95;
const LINE_GAP = 4;
const ELLIPSIS = "…";

/** Px between an event's line and the next one's that a flag spends on
 * other things than its text: the gap after its line, its padding, a margin. */
const flagChromePx = (font: number) => LINE_GAP + Math.round(font * 0.35) * 2 + font * 0.4;

/** Px between an event's line and the next shown event's line at which its
 * flag unfolds to the whole note. */
export function ephemerisFlagUnfoldGapPx(tune: Pick<EphemerisEventFlagsTune, "textPx" | "labelWidth" | "unfoldRoom">): number {
  return tune.textPx * tune.labelWidth * Math.max(1, tune.unfoldRoom) + flagChromePx(tune.textPx);
}

type Words = { words: string[]; widths: number[]; space: number };
type Measured = { key: string; title: Words; note: Words; date: number };
type Placed = {
  shown: boolean;
  /** Line x relative to the first mark. */
  rx: number;
  color: string | null;
  /** Text block, or null when no free place was left for it. */
  y: number | null;
  w: number;
  h: number;
  titleLines: string[];
  noteLines: string[];
  /** Width of the date line (the link). */
  dateW: number;
};
type Layout = { inputs: readonly unknown[]; jd0: number; placed: Placed[]; unfolded: number };
/** Where the last live paint put the flags: the hit test reads it as is. */
type HitFrame = { layout: Layout; ids: readonly string[]; origin: number; lineWidth: number; pad: number; lineH: number;
  clip: { left: number; right: number; top: number; bottom: number } };

const fontSpec = (size: number, family: string, weight: number) => `normal ${weight} ${size}px ${family}`;

export class EphemerisEventFlags {
  private measured = new Map<string, Measured>();
  private layout: Layout | null = null;
  private hitFrame: HitFrame | null = null;

  /** The event whose flag is under (x, y) in plate px, from the last live
   * paint: its text block, else the nearest line within a few px. Texts are
   * painted over the lines, the later flag over the earlier. */
  hitTest(x: number, y: number): string | null {
    return this.hitPart(x, y)?.id ?? null;
  }

  /** As hitTest, with the part of the flag: the date line (the link to the
   * event's chart), the rest of its text, or its line. The unfolded flag is
   * painted last, over the others. */
  hitPart(x: number, y: number): EphemerisEventFlagHit | null {
    const frame = this.hitFrame;
    if (!frame) return null;
    const { clip, origin, layout, ids, pad, lineH } = frame;
    if (x < clip.left || x > clip.right || y < clip.top || y > clip.bottom) return null;
    const placed = layout.placed;
    const order = paintOrder(placed.length, layout.unfolded).reverse();
    for (const i of order) {
      const p = placed[i];
      if (p.y == null) continue;
      const left = origin + p.rx + LINE_GAP;
      if (x >= left && x <= left + p.w && y >= p.y && y <= p.y + p.h) {
        const dateTop = p.y + pad + lineH * p.titleLines.length;
        const onDate = y >= dateTop && y < dateTop + lineH && x >= left + pad - 2 && x <= left + pad + p.dateW + 2;
        return { id: ids[i], part: onDate ? "date" : "text" };
      }
    }
    let best: string | null = null;
    let bestDistance = frame.lineWidth / 2 + LINE_SLOP;
    placed.forEach((p, i) => {
      const distance = Math.abs(x - (origin + p.rx));
      if (p.shown && distance <= bestDistance) {
        best = ids[i];
        bestDistance = distance;
      }
    });
    return best != null ? { id: best, part: "line" } : null;
  }

  /** Typography panel values for the UI font, from the style being painted. */
  private spacing: UiTextSpacing = NO_UI_TEXT_SPACING;

  private words(ctx: CanvasRenderingContext2D, text: string, spec: string, size: number): Words {
    ctx.font = spec;
    const words = text.split(/\s+/).filter(Boolean);
    const spacing = this.spacing;
    return {
      words,
      widths: words.map((word) => measureUiText(ctx, word, size, spacing)),
      space: measureUiText(ctx, " ", size, spacing),
    };
  }

  private measure(ctx: CanvasRenderingContext2D, mark: EphemerisEventMark, family: string, size: number): Measured {
    const key = `${family}${uiTextSpacingKey(this.spacing)}\n${size}\n${mark.name}\n${mark.date}\n${mark.note}`;
    const cached = this.measured.get(mark.id);
    if (cached?.key === key) return cached;
    const noteSpec = fontSpec(size * NOTE_SCALE, family, 400);
    const note = this.words(ctx, mark.note, noteSpec, size * NOTE_SCALE);
    ctx.font = noteSpec;
    const date = measureUiText(ctx, mark.date, size * NOTE_SCALE, this.spacing);
    const next = { key, title: this.words(ctx, mark.name, fontSpec(size, family, 600), size), note, date };
    this.measured.set(mark.id, next);
    return next;
  }

  private relayout(
    ctx: CanvasRenderingContext2D,
    marks: readonly EphemerisEventMark[],
    tune: EphemerisEventFlagsTune,
    geo: EphemerisGeometry,
    pxPerDay: number,
    family: string,
    coloring: EphemerisEventColoring,
    unfoldedId: string | null,
  ): Layout {
    const inputs = [marks, tune, family, this.spacing, pxPerDay, geo.yTop, geo.yBottom, coloring, unfoldedId];
    const last = this.layout;
    if (last && last.inputs.length === inputs.length && last.inputs.every((v, i) => v === inputs[i])) return last;
    ctx.save();
    const font = tune.textPx;
    const lineH = Math.round(font * 1.3 * this.spacing.leading);
    const pad = Math.round(font * 0.35);
    const maxW = font * tune.labelWidth;
    const minW = font * 7;
    const spread = tune.spread / 100;
    const shown = marks.map((mark) => ephemerisEventShown(mark, coloring.hidden));
    const nextShown: (EphemerisEventMark | undefined)[] = new Array(marks.length);
    for (let i = marks.length - 1, next: EphemerisEventMark | undefined; i >= 0; i--) {
      nextShown[i] = next;
      if (shown[i]) next = marks[i];
    }
    const ids = new Set<string>();
    const boxes: { x: number; y: number; w: number; h: number }[] = [];
    const jd0 = marks[0]?.jd ?? 0;
    const found = unfoldedId != null ? marks.findIndex((mark) => mark.id === unfoldedId) : -1;
    const unfolded = found >= 0 && shown[found] ? found : -1;
    // The unfolded flag takes its place first; the others make room for it.
    const placeOne = (mark: EphemerisEventMark, index: number): Placed => {
      ids.add(mark.id);
      const rx = Math.round((mark.jd - jd0) * pxPerDay);
      if (!shown[index]) return { shown: false, rx, color: null, y: null, w: 0, h: 0, titleLines: [], noteLines: [], dateW: 0 };
      const m = this.measure(ctx, mark, family, font);
      const forced = index === unfolded;
      const next = nextShown[index];
      const free = next ? (next.jd - mark.jd) * pxPerDay - flagChromePx(font) : Number.POSITIVE_INFINITY;
      // With room for its full width (times unfoldRoom) a flag shows its whole
      // note at that width: the lines it showed keep their breaks and only the
      // rest of the note is added below them. A forced-open flag that had
      // folded to title and date showed no note: its note takes the full width.
      const open = forced || free >= maxW * Math.max(1, tune.unfoldRoom);
      const cramped = tune.fold && free < minW;
      const folded = !open && cramped;
      const width = tune.fold ? Math.max(minW, Math.min(maxW, free)) : maxW;
      const noteWidth = open && cramped ? maxW : width;
      const title = wrapWords(m.title, width);
      // The unfolded note stops at its own line count, or where the plot ends.
      const roomLines = Math.max(1, Math.floor((geo.yBottom - geo.yTop - pad * 4) / lineH) - title.lines.length - 1);
      const maxLines = open ? Math.min(Math.max(tune.noteLines, tune.unfoldLines), roomLines) : tune.noteLines;
      let note = !folded && maxLines > 0 ? wrapWords(m.note, noteWidth) : { lines: [], widths: [] };
      if (note.lines.length > maxLines) {
        const lines = note.lines.slice(0, maxLines);
        const widths = note.widths.slice(0, maxLines);
        const end = `${lines[lines.length - 1].replace(/[\s,.;:]+$/, "")}${ELLIPSIS}`;
        ctx.font = fontSpec(font * NOTE_SCALE, family, 400);
        lines[lines.length - 1] = end;
        widths[widths.length - 1] = measureUiText(ctx, end, font * NOTE_SCALE, this.spacing);
        note = { lines, widths };
      }
      const w = Math.ceil(Math.max(m.date, ...title.widths, ...note.widths)) + pad * 2;
      const h = lineH * (title.lines.length + 1 + note.lines.length) + pad * 2;
      // Each event keeps its own share of the plot height, the same at every
      // zoom and pan (a golden-ratio sequence on its place in the date order).
      const top = geo.yTop + pad;
      const travel = Math.max(0, geo.yBottom - pad - h - top);
      const wanted = top + ((index * 0.618034 + 0.12) % 1) * travel * spread;
      const x = rx + LINE_GAP;
      let y: number | null = wanted;
      if (tune.avoidOverlaps) {
        const taken = (cand: number) => boxes.some((b) => b.x < x + w && x < b.x + b.w && b.y < cand + h && cand < b.y + b.h);
        // Its own height when free, else the free row nearest to it.
        if (taken(wanted)) {
          y = null;
          for (let cand = top; cand <= top + travel; cand += lineH) {
            if ((y == null || Math.abs(cand - wanted) < Math.abs(y - wanted)) && !taken(cand)) y = cand;
          }
        }
        if (y != null) boxes.push({ x, y, w, h });
      }
      return { shown: true, rx, color: coloring.colorOf(mark), y, w, h, titleLines: title.lines, noteLines: note.lines, dateW: m.date };
    };
    const placed: Placed[] = new Array(marks.length);
    if (unfolded >= 0) placed[unfolded] = placeOne(marks[unfolded], unfolded);
    marks.forEach((mark, index) => { if (index !== unfolded) placed[index] = placeOne(mark, index); });
    ctx.restore();
    for (const id of this.measured.keys()) if (!ids.has(id)) this.measured.delete(id);
    this.layout = { inputs, jd0, placed, unfolded };
    return this.layout;
  }

  /** Lines and text of the events in view, inside the plot clip. With
   * `hover` (the live frame) the placement is kept for hitTest and the
   * hovered flag paints heavier; the layout never depends on it.
   * `unfolded` is the clicked event, shown with its whole note. */
  paint(
    ctx: CanvasRenderingContext2D,
    geo: EphemerisGeometry,
    camera: EphemerisCamera,
    style: EphemerisRenderStyle,
    marks: readonly EphemerisEventMark[],
    tune: EphemerisEventFlagsTune,
    coloring: EphemerisEventColoring,
    hover?: EphemerisEventHover,
    unfolded: string | null = null,
  ): void {
    if (hover) this.hitFrame = null;
    if (!marks.length || geo.plotWidth <= 0 || camera.spanDays <= 0) return;
    // A plate too small for its plot paints none (paintEphemerisPlot).
    if (geo.w < style.layout.minCanvasWidth || geo.h < style.layout.minCanvasHeight) return;
    const pxPerDay = geo.plotWidth / camera.spanDays;
    const family = style.typography.fontUi;
    this.spacing = style.typography.uiSpacing ?? NO_UI_TEXT_SPACING;
    const ink = style.colors.ink;
    const layout = this.relayout(ctx, marks, tune, geo, pxPerDay, family, coloring, unfolded);
    const origin = Math.round(geo.xOrig + (layout.jd0 - camera.startJd) * pxPerDay) + 0.5;
    const font = tune.textPx;
    const lineH = Math.round(font * 1.3 * this.spacing.leading);
    const pad = Math.round(font * 0.35);
    const hoverIndex = hover?.id != null ? marks.findIndex((mark) => mark.id === hover.id) : -1;
    const selectedId = hover?.selected ?? null;
    // The selected and the forced-open flag stay highlighted as if hovered.
    const hot = (index: number) => index === hoverIndex || index === layout.unfolded || (selectedId != null && marks[index].id === selectedId);
    if (hover) {
      this.hitFrame = { layout, ids: marks.map((mark) => mark.id), origin, lineWidth: tune.lineWidth, pad, lineH,
        clip: { left: geo.xOrig, right: geo.plotRight, top: geo.yTop, bottom: geo.yBottom } };
    }
    ctx.save();
    ctx.beginPath();
    ctx.rect(geo.xOrig, geo.yTop - 0.5, geo.plotWidth, geo.plotHeight + 1);
    ctx.clip();
    const inView = (p: Placed) => {
      const x = origin + p.rx;
      return x + LINE_GAP + p.w >= geo.xOrig && x - tune.lineWidth <= geo.plotRight;
    };
    ctx.globalAlpha = Math.max(0, Math.min(1, tune.lineOpacity / 100));
    layout.placed.forEach((p, index) => {
      const x = origin + p.rx;
      if (!p.shown || x < geo.xOrig - tune.lineWidth || x > geo.plotRight + tune.lineWidth) return;
      ctx.lineWidth = hot(index) ? tune.lineWidth * tune.hoverLineScale : tune.lineWidth;
      ctx.strokeStyle = p.color ?? ink;
      ctx.beginPath();
      ctx.moveTo(x, geo.yTop);
      ctx.lineTo(x, geo.yBottom);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
    // The backing in the plate colour, between the lines and the text,
    // translucent so lines and curves still show through; the clicked flag
    // has its own values.
    const paper = style.colors.paper;
    const backingOf = (index: number) => backing(tune, index === layout.unfolded);
    ctx.fillStyle = paper;
    for (const index of paintOrder(layout.placed.length, layout.unfolded)) {
      const p = layout.placed[index];
      const b = backingOf(index);
      if (p.y == null || b.panel <= 0 || !inView(p)) continue;
      ctx.globalAlpha = Math.min(1, b.panel / 100);
      ctx.beginPath();
      ctx.roundRect(origin + p.rx + LINE_GAP + pad - b.pad, p.y + pad - b.pad, p.w - pad * 2 + b.pad * 2, p.h - pad * 2 + b.pad * 2, b.radius);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    ctx.lineJoin = "round";
    const spacing = this.spacing;
    const fillLine = (text: string, x: number, y: number, b: Backing, size: number) => {
      if (b.halo > 0 && b.haloOpacity > 0) {
        ctx.globalAlpha = Math.min(1, b.haloOpacity / 100);
        ctx.lineWidth = b.halo * 2;
        ctx.strokeStyle = paper;
        drawUiText(ctx, "stroke", text, x, y, size, spacing);
        ctx.globalAlpha = 1;
      }
      drawUiText(ctx, "fill", text, x, y, size, spacing);
    };
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const titleFont = fontSpec(font, family, 600);
    const hoverTitleFont = tune.hoverBold ? fontSpec(font, family, 700) : titleFont;
    const noteFont = fontSpec(font * NOTE_SCALE, family, 400);
    for (const index of paintOrder(layout.placed.length, layout.unfolded)) {
      const p = layout.placed[index];
      if (p.y == null || !inView(p)) continue;
      const x = origin + p.rx + LINE_GAP + pad;
      let y = p.y + pad + lineH / 2;
      const color = p.color ?? ink;
      const withHalo = backingOf(index);
      ctx.fillStyle = color;
      ctx.font = hot(index) ? hoverTitleFont : titleFont;
      for (const line of p.titleLines) {
        fillLine(line, x, y, withHalo, font);
        y += lineH;
      }
      ctx.font = noteFont;
      fillLine(marks[index].date, x, y, withHalo, font * NOTE_SCALE);
      // The date is a link to the event's chart: underlined under the pointer, as in the lists.
      if (index === hoverIndex && hover?.onDate) {
        const under = Math.round(y + font * NOTE_SCALE * 0.55) + 0.5;
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, under);
        ctx.lineTo(x + p.dateW, under);
        ctx.stroke();
      }
      y += lineH;
      for (const line of p.noteLines) {
        fillLine(line, x, y, withHalo, font * NOTE_SCALE);
        y += lineH;
      }
    }
    ctx.restore();
  }
}

type Backing = { halo: number; haloOpacity: number; panel: number; radius: number; pad: number };

/** A flag's backing values: the clicked flag's own, else every flag's. */
function backing(tune: EphemerisEventFlagsTune, open: boolean): Backing {
  return open
    ? { halo: tune.unfoldHalo, haloOpacity: tune.unfoldHaloOpacity, panel: tune.unfoldPanel, radius: tune.unfoldPanelRadius, pad: tune.unfoldPanelPad }
    : { halo: tune.flagHalo, haloOpacity: tune.flagHaloOpacity, panel: tune.flagPanel, radius: tune.flagPanelRadius, pad: tune.flagPanelPad };
}

/** Flag indices in paint order: date order, the unfolded flag last (on top). */
function paintOrder(count: number, unfolded: number): number[] {
  const order: number[] = [];
  for (let i = 0; i < count; i++) if (i !== unfolded) order.push(i);
  if (unfolded >= 0 && unfolded < count) order.push(unfolded);
  return order;
}

/** Greedy word wrap on measured word widths. */
function wrapWords({ words, widths, space }: Words, maxWidth: number): { lines: string[]; widths: number[] } {
  const lines: string[] = [];
  const lineWidths: number[] = [];
  let line = "";
  let width = 0;
  for (let i = 0; i < words.length; i++) {
    const next = line ? width + space + widths[i] : widths[i];
    if (line && next > maxWidth) {
      lines.push(line);
      lineWidths.push(width);
      line = words[i];
      width = widths[i];
    } else {
      line = line ? `${line} ${words[i]}` : words[i];
      width = next;
    }
  }
  if (line) {
    lines.push(line);
    lineWidths.push(width);
  }
  return { lines, widths: lineWidths };
}
