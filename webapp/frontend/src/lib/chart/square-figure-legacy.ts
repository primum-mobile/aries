// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { paintTextMarker } from "./canvas-draw";
import { bundledGlyphInkBounds } from "./chart-fonts";
import { signGlyph } from "./glyphs";
import type { SquareCuspRow, SquareFrame, SquareRect, SquareRow } from "./square-figure";
import { squareBodyInk } from "./square-figure";
import {
  SQUARE_LEGACY_RADIUS_SCALE,
  squareLegacyRow,
  squareLegacyType,
  type SquareLegacyDecorate,
  type SquareLegacyDignity,
  type SquareLegacyInk,
  type SquareLegacyMeasure,
  type SquareLegacyRun,
} from "./square-figure-legacy-row";
import type { Chart } from "./types";
import { resolveMinorDignityDecoration, triplicityElementColor, type WheelRenderPalette } from "./wheel-render-style";

/**
 * DEV COMPARISON ONLY: the square chart as the app drew it before the
 * rebuild of 2026-11-25 (`git show a5f4239a:webapp/frontend/src/components/
 * workshell/square-chart-view.tsx`, itself a port of wx squarechart.py), so
 * the dev panel can switch to it for comparison. Its
 * geometry, line weights, type sizes, stepped cusps, row format and centre
 * list are the old painter's; its data is the wheel snapshot the new figure
 * reads (the old daemon payload is gone). Nothing here is decided and the
 * new figure never reads it.
 *
 * Old geometry: canvas side `side`, radius r = 0.9 × side/2, frame of side
 * 2r centred. Here the frame is the composition's frame S = 2r, so
 * side = S/0.9 and every old size follows from it unchanged.
 */

type LegacyInk = SquareLegacyInk;

export type { SquareLegacyDignity, SquareLegacyRun } from "./square-figure-legacy-row";

export type SquareLegacyPlan = {
  cx: number;
  cy: number;
  r: number;
  outerW: number;
  innerW: number;
  /** Every text, top baseline, in paint order. */
  runs: SquareLegacyRun[];
  dignity: SquareLegacyDignity[];
  /** Hover boxes (the wheel's region kinds are built from them). */
  bodies: Array<{ row: SquareRow; box: SquareRect }>;
  cusps: Array<{ house: number; box: SquareRect }>;
};

export type SquareLegacyInput = {
  chart: Chart;
  frame: SquareFrame;
  rows: readonly SquareRow[][];
  cusps: readonly SquareCuspRow[];
  fonts: { ui: string; symbols: string };
  variant: 1 | 2;
  /** Date, time and zone, place, coordinates, name, chart type, house system ("" keeps its line empty). */
  info: readonly string[];
  /** Planetary day and hour: glyph and word. */
  dayHour: ReadonlyArray<{ glyph: string; label: string }>;
};

type Point = [number, number];

// The old square-render-style tokens (all at their globals.css values); its type sizes live with the shared row.
const RADIUS_SCALE = SQUARE_LEGACY_RADIUS_SCALE;
const INFO_RADIUS_DIVISOR = 3;
const INNER_FRAME_PIXEL_ADJUSTMENT = 1;

/** The old stepped widths by canvas side: ≤ 400 px 2/1, ≤ 600 px 3/2, else 4/3. */
function frameWidths(side: number) {
  if (side <= 400) return { outer: 2, inner: 1 };
  if (side <= 600) return { outer: 3, inner: 2 };
  return { outer: 4, inner: 3 };
}

export { squareLegacyType };

// The old cusp table: degree, sign and minutes anchors (top-left) per house.
function cuspAnchors(cx: number, cy: number, r: number, f: number): Array<[Point, Point, Point]> {
  return [
    [[cx - 3 * r / 4 - 3 * f / 2, cy - r / 3 + f], [cx - 3 * r / 4 - f / 2, cy - r / 3], [cx - 3 * r / 4 + f / 2, cy - r / 3 - f / 2]],
    [[cx - 3 * r / 4 - f, cy + r / 3 - 3 * f], [cx - 3 * r / 4, cy + r / 3 - 2 * f - f / 4], [cx - 3 * r / 4 + f, cy + r / 3 - f]],
    [[cx - 3 * r / 4 - 5 * f / 2, cy + 3 * r / 4 + 4 * f / 5], [cx - 3 * r / 4 - 3 * f / 2, cy + 3 * r / 4 - f / 5], [cx - 3 * r / 4 - f / 2, cy + 3 * r / 4 - 4 * f / 5]],
    [[cx - r / 4 - 2 * f, cy + 3 * r / 4 - f], [cx - r / 4 - f, cy + 3 * r / 4 - f / 4], [cx - r / 4, cy + 3 * r / 4 + f]],
    [[cx + r / 4 - 5 * f / 2, cy + 3 * r / 4 + 4 * f / 5], [cx + r / 4 - 3 * f / 2, cy + 3 * r / 4 - f / 5], [cx + r / 4 - f / 2, cy + 3 * r / 4 - 4 * f / 5]],
    [[cx + 3 * r / 4 - 2 * f, cy + 3 * r / 4 - f], [cx + 3 * r / 4 - f, cy + 3 * r / 4 - f / 4], [cx + 3 * r / 4, cy + 3 * r / 4 + f]],
    [[cx + 3 * r / 4 - 3 * f / 4, cy + r / 3 - f / 2], [cx + 3 * r / 4 + f / 4, cy + r / 3 - 3 * f / 2], [cx + 3 * r / 4 + 5 * f / 4, cy + r / 3 - 9 * f / 4]],
    [[cx + 3 * r / 4 - 3 * f / 2, cy - r / 3 + f], [cx + 3 * r / 4 - f / 4, cy - r / 3 + 7 * f / 4], [cx + 3 * r / 4 + 3 * f / 4, cy - r / 3 + 11 * f / 4]],
    [[cx + 3 * r / 4 - f, cy - 3 * r / 4 + f], [cx + 3 * r / 4, cy - 3 * r / 4], [cx + 3 * r / 4 + f, cy - 3 * r / 4 - 3 * f / 4]],
    [[cx + r / 4 - f / 4, cy - 3 * r / 4 - f], [cx + r / 4 + 3 * f / 4, cy - 3 * r / 4 - f / 4], [cx + r / 4 + 7 * f / 4, cy - 3 * r / 4 + f]],
    [[cx - r / 4 - f, cy - 3 * r / 4 + f], [cx - r / 4, cy - 3 * r / 4], [cx - r / 4 + f, cy - 3 * r / 4 - 3 * f / 4]],
    [[cx - 3 * r / 4, cy - 3 * r / 4 - f], [cx - 3 * r / 4 + f, cy - 3 * r / 4], [cx - 3 * r / 4 + 2 * f, cy - 3 * r / 4 + 5 * f / 4]],
  ];
}

// The old body-stack anchors per house (the middle of each stack).
function planetAnchors(cx: number, cy: number, r: number, f: number): Point[] {
  return [
    [cx - 3 * r / 4 - 3 * f / 4, cy - f / 2],
    [cx - r + f / 2, cy + r / 2 - f / 2],
    [cx - 3 * r / 4 + f, cy + 3 * r / 4 + f],
    [cx - r / 5 + f, cy + r / 2 + 2 * f],
    [cx + r / 2 - 5 * f / 2, cy + 3 * r / 4 + f],
    [cx + 2 * r / 3 + f / 2, cy + r / 2 - f / 2],
    [cx + r / 2 + f / 2, cy - f / 2],
    [cx + 2 * r / 3 + f / 2, cy - r / 2 - f / 2],
    [cx + r / 2 - 2 * f, cy - r + 2 * f],
    [cx - r / 6 + f, cy - 3 * r / 4 + f / 2],
    [cx - 3 * r / 4 + 2 * f, cy - r + 2 * f],
    [cx - r + f / 2, cy - r / 2 - f / 2],
  ];
}

const norm = (v: number) => ((v % 360) + 360) % 360;
const shown = (value: string | undefined) => Boolean(value && value.trim() && value !== "—" && value !== "--");

/** The old order in a house: by longitude from 0° Aries, reversed in houses 6–11 (the lower hemisphere's reading direction). */
function legacyOrder(rows: readonly SquareRow[], house: number): SquareRow[] {
  const sorted = [...rows].sort((a, b) => norm(a.lon) - norm(b.lon) || a.key.localeCompare(b.key));
  return house >= 6 && house <= 11 ? sorted.reverse() : sorted;
}

/** The old square's draw plan in the composition's frame (measured with `ctx`). */
export function layoutSquareLegacy(ctx: CanvasRenderingContext2D, input: SquareLegacyInput): SquareLegacyPlan {
  const { frame, fonts, variant, chart } = input;
  const r = frame.S / 2;
  const cx = frame.x0 + r;
  const cy = frame.y0 + r;
  const side = frame.S / RADIUS_SCALE;
  const type = squareLegacyType(side / 2);
  const { fontSize, lineHeight } = type;
  const font = {
    text: `${fontSize}px ${fonts.ui}`,
    textSmall: `${type.smallTextSize}px ${fonts.ui}`,
    textSmaller: `${type.smallerTextSize}px ${fonts.ui}`,
    morinus: `${fontSize}px ${fonts.symbols}`,
    morinusSmall: `${type.smallSymbolSize}px ${fonts.symbols}`,
  };
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const width = (text: string, f: string) => { ctx.font = f; return ctx.measureText(text).width; };
  const runs: SquareLegacyRun[] = [];
  const dignity: SquareLegacyDignity[] = [];
  const bodies: SquareLegacyPlan["bodies"] = [];
  const cusps: SquareLegacyPlan["cusps"] = [];
  const run = (text: string, x: number, y: number, f: string, ink: LegacyInk) => runs.push({ text, x, y, font: f, ink });

  // Centre: the info lines from the inner square's top left third, day and hour below.
  const infoX = cx - r / INFO_RADIUS_DIVISOR;
  let infoY = cy - r / INFO_RADIUS_DIVISOR;
  if (input.dayHour.length) infoY -= lineHeight;
  input.info.forEach((line, i) => {
    if (shown(line)) run(line, infoX, infoY + i * lineHeight, font.text, { role: "texts" });
  });
  input.dayHour.slice(0, 2).forEach((line, i) => {
    const y = infoY + (input.info.length + i) * lineHeight;
    run(line.glyph, infoX, y, font.morinus, { role: "texts" });
    run(line.label, infoX + width(line.glyph, font.morinus) + width(" ", font.text), y, font.text, { role: "texts" });
  });

  const cuspAt = cuspAnchors(cx, cy, r, fontSize);
  const stackAt = planetAnchors(cx, cy, r, fontSize);
  const measure = squareLegacyCanvasMeasure(ctx, fonts);
  const decorate = squareLegacyDecorate(ctx, chart, fonts);
  for (let i = 0; i < 12; i++) {
    const c = input.cusps[i];
    if (c) {
      const pieces: Array<[string, string, LegacyInk, number]> = [
        [`${c.deg.padStart(2, " ")}°`, font.textSmall, { role: "positions" }, type.smallTextSize],
        [signGlyph(c.sign, variant), font.morinusSmall, { role: "sign", sign: c.sign }, type.smallSymbolSize],
        [`${c.min.padStart(2, "0")}'`, font.textSmaller, { role: "positions" }, type.smallerTextSize],
      ];
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      pieces.forEach(([text, f, ink, size], k) => {
        const [x, y] = cuspAt[i][k];
        run(text, x, y, f, ink);
        x0 = Math.min(x0, x); y0 = Math.min(y0, y);
        x1 = Math.max(x1, x + width(text, f)); y1 = Math.max(y1, y + size);
      });
      cusps.push({ house: i + 1, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } });
    }

    const planets = legacyOrder(input.rows[i] ?? [], i + 1);
    const lh = fontSize;
    let lhoff = 0;
    if (planets.length > 1 && planets.length % 2 === 0) lhoff -= lh / 2;
    if (planets.length > 2) {
      let shift = planets.length;
      if (shift % 2 === 0) shift -= 1;
      lhoff -= Math.trunc(shift / 2) * lh;
    }
    for (const row of planets) {
      const placed = squareLegacyRow(row, stackAt[i][0], stackAt[i][1] + lhoff, type, fonts, variant, measure, decorate);
      lhoff += lh;
      runs.push(...placed.runs);
      if (placed.dignity) dignity.push(placed.dignity);
      bodies.push({ row, box: placed.box });
    }
  }
  ctx.restore();
  const widths = frameWidths(side);
  return { cx, cy, r, outerW: widths.outer, innerW: widths.inner, runs, dignity, bodies, cusps };
}

/** Px advances on `ctx` with the old square's font strings. */
export function squareLegacyCanvasMeasure(ctx: CanvasRenderingContext2D, fonts: { ui: string; symbols: string }): SquareLegacyMeasure {
  return (text, face, size) => {
    ctx.font = `${size}px ${face === "ui" ? fonts.ui : fonts.symbols}`;
    return ctx.measureText(text).width;
  };
}

/** The old row's minor-dignity markers (measured on `ctx`, top baselines): the glyph's ink box and the markers' union. */
/** `pixelFloors` false: markers scale with the glyph alone (the new figure, whose rows are a share of S at every pane size). */
export function squareLegacyDecorate(ctx: CanvasRenderingContext2D, chart: Chart, fonts: { ui: string; symbols: string }, pixelFloors = true): SquareLegacyDecorate {
  return (row, x, y, type, motion) => {
    ctx.save();
    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = `${type.smallSymbolSize}px ${fonts.symbols}`;
    const m = ctx.measureText(row.glyph);
    const source = bundledGlyphInkBounds(row.glyph, fonts.symbols, type.smallSymbolSize);
    const glyph = {
      x: x + (source?.x ?? -m.actualBoundingBoxLeft), y: y - m.actualBoundingBoxAscent,
      w: source?.w ?? m.actualBoundingBoxLeft + m.actualBoundingBoxRight,
      h: source?.h ?? m.actualBoundingBoxAscent + m.actualBoundingBoxDescent,
    };
    const decoration = legacyDecoration(ctx, row, glyph, type.fontSize, motion, fonts.ui, chart, "#000", "#000", pixelFloors);
    ctx.restore();
    return decoration ? { glyph, bounds: decoration.bounds } : undefined;
  };
}

function legacyDecoration(
  ctx: CanvasRenderingContext2D, row: SquareRow, glyph: SquareLegacyDignity["glyph"], size: number,
  motion: SquareLegacyDignity["motion"], uiFont: string, chart: Chart, dignityColor: string, triplicityColor: string,
  pixelFloors = true,
) {
  if (row.source.kind !== "planet") return undefined;
  const seId = row.source.planet.seId;
  const planet = chart.planets.find((p) => p.seId === seId) ?? row.source.planet;
  return resolveMinorDignityDecoration(planet, glyph, size, {
    font: uiFont, dignityColor, triplicityColor, motionBounds: motion, pixelFloors,
    measure: (text, markerSize, f, weight) => {
      const source = bundledGlyphInkBounds(text, f, markerSize, weight);
      if (source) return [source.w, source.h];
      ctx.save();
      ctx.font = `${weight ?? 400} ${Math.round(markerSize)}px ${f}`;
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
      const m = ctx.measureText(text);
      ctx.restore();
      return [m.actualBoundingBoxLeft + m.actualBoundingBoxRight, m.actualBoundingBoxAscent + m.actualBoundingBoxDescent || markerSize];
    },
  }, chart.options);
}

/** Paint the old square: frame, centre list, stepped cusps, body rows (top baselines). */
export function paintSquareLegacy(ctx: CanvasRenderingContext2D, input: {
  plan: SquareLegacyPlan;
  chart: Chart;
  palette: WheelRenderPalette;
  fonts: { ui: string; symbols: string };
}): void {
  const { plan, chart, palette } = input;
  const { cx, cy, r } = plan;
  ctx.save();
  ctx.strokeStyle = palette.frame;
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.lineWidth = plan.outerW;
  ctx.strokeRect(cx - r, cy - r, 2 * r + plan.outerW, 2 * r + plan.outerW);
  ctx.lineWidth = plan.innerW;
  ctx.beginPath();
  ctx.moveTo(cx, cy - r);
  ctx.lineTo(cx - r, cy);
  ctx.lineTo(cx, cy + r);
  ctx.lineTo(cx + r, cy);
  ctx.lineTo(cx, cy - r);
  ctx.moveTo(cx - r, cy - r);
  ctx.lineTo(cx - r / 2, cy - r / 2);
  ctx.moveTo(cx - r, cy + r);
  ctx.lineTo(cx - r / 2, cy + r / 2);
  ctx.moveTo(cx + r, cy + r);
  ctx.lineTo(cx + r / 2, cy + r / 2);
  ctx.moveTo(cx + r, cy - r);
  ctx.lineTo(cx + r / 2, cy - r / 2);
  ctx.stroke();
  ctx.strokeRect(cx - r / 2, cy - r / 2, r + INNER_FRAME_PIXEL_ADJUSTMENT, r + INNER_FRAME_PIXEL_ADJUSTMENT);
  paintSquareLegacyRuns(ctx, { runs: plan.runs, dignity: plan.dignity, chart, palette, fonts: input.fonts });
  ctx.restore();
}

/** The old square's runs (top baselines) and minor-dignity markers, in their inks: the Legacy drawing's and the figure's legacy rows. */
export function paintSquareLegacyRuns(ctx: CanvasRenderingContext2D, input: {
  runs: readonly SquareLegacyRun[];
  dignity: readonly SquareLegacyDignity[];
  chart: Chart;
  palette: WheelRenderPalette;
  fonts: { ui: string; symbols: string };
  /** false: the new figure's rows (markers without the wheel's pixel floors, as laid out). */
  pixelFloors?: boolean;
}): void {
  const { chart, palette } = input;
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const fill = (ink: LegacyInk) => ink.role === "texts" ? palette.textBright
    : ink.role === "positions" ? palette.positions
      : ink.role === "sign" ? chart.options.signColors?.[ink.sign] ?? palette.signs
        : squareBodyInk(ink.row, palette);
  for (const item of input.runs) {
    ctx.font = item.font;
    ctx.fillStyle = fill(item.ink);
    ctx.fillText(item.text, item.x, item.y);
  }
  for (const mark of input.dignity) {
    const element = mark.row.source.kind === "planet" ? mark.row.source.planet.primaryTriplicityElement : undefined;
    const triplicity = triplicityElementColor(element, palette, Boolean(chart.options.useZodiacElementColors));
    const decoration = legacyDecoration(ctx, mark.row, mark.glyph, mark.size, mark.motion, input.fonts.ui, chart, palette.domicil, triplicity, input.pixelFloors ?? true);
    decoration?.markers.forEach((marker) => paintTextMarker(ctx, marker));
  }
  ctx.restore();
}
