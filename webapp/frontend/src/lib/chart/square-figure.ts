// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Chart, ChartPlanet } from "./types";
import {
  squareLegacyRow,
  squareFigureRowType,
  type SquareLegacyDecorate,
  type SquareLegacyDignity,
  type SquareLegacyMeasure,
  type SquareLegacyRun,
} from "./square-figure-legacy-row";
import { squareLook, type SquareFigureStyle } from "./square-figure-render-style";
import type { WheelRenderPalette } from "./wheel-render-style";

/**
 * Geometry of the medieval square horoscope figure. The frame of side S holds a
 * diamond through its side midpoints, an inner square of side S/2 and a
 * diagonal from each outer corner to the nearest inner corner: twelve
 * congruent right-isosceles cells (hypotenuse S/2), house 1 left of the inner
 * square, counter-clockwise. Every size is a fixed fraction of S.
 *
 * A cell holds one block: the cusp as its muted first line, then one row per
 * body in zodiacal order from the cusp, in tabular columns. Its scale comes
 * from a fixed table per row count and cell orientation (`squareFitTable`),
 * computed from worst-case row widths (widest digits, a motion mark present),
 * never from the rows of the moment: stepping time changes a block's size
 * only when a house gains or loses a row. Nothing here measures text; the
 * caller passes the type metrics of its faces (`SquareTypeMetrics`).
 */

export type Pt = readonly [number, number];
export type SquareRect = { x: number; y: number; w: number; h: number };
export type SquareFrame = { x0: number; y0: number; S: number };
/** "wide": the cell's hypotenuse (its long side) is horizontal; "tall": vertical. */
export type SquareCellOrientation = "wide" | "tall";
export type SquareStrokeWeight = "frame" | "mid" | "diagonal";

/**
 * Motion mark as the wheel draws it (draw-chart.ts `resolveMotionMarkerBounds`,
 * `motionMarkerSize`): the daemon's text (R, S, SR, SD) in the text face,
 * `markScale` × the planet glyph size, SR and SD 4/3 of that, from the glyph's
 * right edge with its foot on the glyph's lowest ink.
 */
export const SQUARE_STATION_MARK_SCALE = 4 / 3;
export const squareMarkSize = (mark: string, base: number) => (mark === "SR" || mark === "SD" ? base * SQUARE_STATION_MARK_SCALE : base);
/**
 * Minor-dignity markers (wheel-render-style.ts `resolveMinorDignityDecoration`)
 * in units of the glyph's ink height H: gap H/16; term ✱ 0.45 H high and face
 * 𝑭 0.4 H in the upper right; triplicity △ 0.4 H (plus a 0.1 stroke) right of
 * the motion mark, its foot 0.33 × its height below the glyph's ink. Ink
 * widths from the bundled fonts (✱ 1.037, 𝑭 1.046, △ 1.166 × height), with
 * 10% for the resolver's whole-pixel font sizes. The square asks the resolver
 * for no pixel floors (markers scale with the glyph) and gives it the row's
 * glyph band as the glyph's height, so H = (glyphAsc + glyphDesc) × glyph size
 * for every planet. `unitPx` is px per unit of the call (S units in the fit,
 * 1 in px), for the pixel of rounding.
 */
const DIGNITY_SAFETY = 1.1;
function dignityExtent(inkH: number, unitPx: number, scale: number) {
  const px = (v: number) => (unitPx > 0 ? v / unitPx : 0);
  const gap = inkH / 16;
  const star = 0.45 * inkH * scale;
  const small = 0.4 * inkH * scale;
  // Plus a pixel each way, two across (the glyph's ink and the markers' fonts are each taken at whole pixels).
  const round = px(1);
  return {
    gap: gap * DIGNITY_SAFETY,
    upper: (gap + star * 1.037 + gap + small * 1.046) * DIGNITY_SAFETY + 2 * round,
    triangle: (gap + small * 1.166 + small * 0.1) * DIGNITY_SAFETY + 2 * round,
    // ✱'s and 𝑭's foot 0.82 × the ✱'s height below the glyph band's top (exact: the resolver hangs them from it);
    // △'s foot 0.33 × its height below the band's foot.
    upperFoot: 0.82 * star,
    above: 0.18 * star * DIGNITY_SAFETY + round,
    below: small * 0.33 * DIGNITY_SAFETY + round,
  };
}
const GLYPH_GAP = 0.42;
/** Degree first (13° ♌ 39′): degree–sign and sign–minutes spaces / degree size. */
const DEGREE_SIGN_GAP = 0.2;
const SIGN_MINUTES_GAP = 0.14;
const COLUMN_GAP = 1.1;
/** Row spacing "glyph": least clear space between one row's ink and the next / degree size. */
export const SQUARE_ROW_INK_GAP = 0.15;
/** Minutes raised to the degree's cap line. */
const MINUTES_RAISE = 0.72;
const MIN_DESCENT = 0.02;
/** Roman numerals' cap height and widest numeral (VIII), in em: fixed, so they never feed measured text into S. */
export const SQUARE_NUMERAL_CAP_EM = 0.72;
export const SQUARE_NUMERAL_WIDTH_EM = 1.6;

/** Crowded blocks: the largest rung that fits (the smallest tiers are 0.73 and 0.71). */
export const SQUARE_FIT_LADDER: readonly number[] = [1, 0.9, 0.8, 0.73, 0.71, 0.64, 0.58, 0.52, 0.46, 0.4];
/** Row counts the table covers; larger houses use the same rule past the ladder. */
export const SQUARE_FIT_TABLE_ROWS = 24;

/**
 * Type metrics in em of their own face. `glyph*`: the symbol face over the
 * chart's body and sign glyphs; `markText`: the widest motion mark (R, S, SR, SD) in the text face;
 * `textGlyph`: the widest text-face body glyph (Sy, Ec).
 */
export type SquareTypeMetrics = {
  digit: number;
  degree: number;
  prime: number;
  digitAsc: number;
  glyph: number;
  glyphAsc: number;
  glyphDesc: number;
  markText: number;
  textGlyph: number;
};

/** The app's chart text face (Hershey Simplex) and AriesMorinus (fontTools, widest of each set). */
export const REFERENCE_SQUARE_TYPE_METRICS: Readonly<SquareTypeMetrics> = Object.freeze({
  digit: 0.667,
  degree: 0.3,
  prime: 0.2,
  digitAsc: 0.735,
  glyph: 1.0625,
  glyphAsc: 0.8,
  glyphDesc: 0.252,
  markText: 1.367,
  textGlyph: 1.2,
});

/**
 * Cells in units of a = S/4: hypotenuse midpoint and the unit normal from the
 * hypotenuse to the right-angle apex, houses 1–12 counter-clockwise from the
 * left of the inner square.
 */
const CELLS: ReadonlyArray<readonly [number, number, number, number]> = [
  [1, 2, -1, 0], [0, 3, 1, 0], [1, 4, 0, -1], [2, 3, 0, 1], [3, 4, 0, -1], [4, 3, -1, 0],
  [3, 2, 1, 0], [4, 1, -1, 0], [3, 0, 0, 1], [2, 1, 0, -1], [1, 0, 0, 1], [0, 1, 1, 0],
];

export type SquareCellGeometry = {
  house: number;
  orientation: SquareCellOrientation;
  /** a-units. */
  apex: Pt;
  ends: readonly [Pt, Pt];
  mid: Pt;
  normal: Pt;
  strokes: { hyp: SquareStrokeWeight; legs: readonly [SquareStrokeWeight, SquareStrokeWeight] };
};

const onFrame = (v: number) => v === 0 || v === 4;
function strokeWeight(p: Pt, q: Pt): SquareStrokeWeight {
  if ((p[0] === q[0] && onFrame(p[0])) || (p[1] === q[1] && onFrame(p[1]))) return "frame";
  const corner = (r: Pt) => onFrame(r[0]) && onFrame(r[1]);
  return corner(p) || corner(q) ? "diagonal" : "mid";
}

export const SQUARE_CELLS: readonly SquareCellGeometry[] = CELLS.map(([mx, my, nx, ny], i) => {
  const apex: Pt = [mx + nx, my + ny];
  const ends: readonly [Pt, Pt] = [[mx + ny, my - nx], [mx - ny, my + nx]];
  return {
    house: i + 1,
    orientation: nx !== 0 ? "tall" : "wide",
    apex, ends, mid: [mx, my], normal: [nx, ny],
    strokes: { hyp: strokeWeight(ends[0], ends[1]), legs: [strokeWeight(apex, ends[0]), strokeWeight(apex, ends[1])] },
  };
});

export function squareStrokeWidth(weight: SquareStrokeWeight, style: SquareFigureStyle, S: number): number {
  const diagonal = squareLook(style).equalInnerLines ? style.midStrokeShare : style.diagonalStrokeShare;
  const share = weight === "frame" ? style.frameStrokeShare : weight === "mid" ? style.midStrokeShare : diagonal;
  return share * S;
}

export type SquareSegment = { from: Pt; to: Pt; weight: SquareStrokeWeight };

/** Figure lines in px, lightest first (the heaviest paints on top). */
export function squareFigureSegments(frame: SquareFrame): SquareSegment[] {
  const { x0, y0, S } = frame;
  const a = S / 4;
  const P = (x: number, y: number): Pt => [x0 + x * a, y0 + y * a];
  const ring = (points: Array<[number, number]>) => points.map((p, i) => [p, points[(i + 1) % points.length]] as const);
  const out: SquareSegment[] = [];
  for (const [cx, cy, ix, iy] of [[0, 0, 1, 1], [4, 0, 3, 1], [4, 4, 3, 3], [0, 4, 1, 3]]) {
    out.push({ from: P(cx, cy), to: P(ix, iy), weight: "diagonal" });
  }
  for (const poly of [[[2, 0], [4, 2], [2, 4], [0, 2]], [[1, 1], [3, 1], [3, 3], [1, 3]]] as Array<Array<[number, number]>>) {
    for (const [p, q] of ring(poly)) out.push({ from: P(...p), to: P(...q), weight: "mid" });
  }
  for (const [p, q] of ring([[0, 0], [4, 0], [4, 4], [0, 4]])) out.push({ from: P(...p), to: P(...q), weight: "frame" });
  return out;
}

/** Bands the Roman numerals take outside the frame, in units of S (fixed em ratios). */
export function squareNumeralBands(style: SquareFigureStyle): { top: number; side: number } {
  if (style.numerals === false) return { top: 0, side: 0 };
  const size = style.numeralScale * style.degreeShare;
  return { top: style.numeralGapShare + size * SQUARE_NUMERAL_CAP_EM, side: style.numeralGapShare + size * SQUARE_NUMERAL_WIDTH_EM };
}

const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI", "XII"];

export type SquareNumeral = { house: number; text: string; x: number; y: number; align: "left" | "center" | "right"; size: number };

/** Kepler's numerals: top XI X IX, bottom III IV V, left XII I II, right VIII VII VI (baselines). */
export function squareNumerals(frame: SquareFrame, style: SquareFigureStyle): SquareNumeral[] {
  if (style.numerals === false) return [];
  const { x0, y0, S } = frame;
  const size = style.numeralScale * style.degreeShare * S;
  const gap = style.numeralGapShare * S;
  const cap = SQUARE_NUMERAL_CAP_EM * size;
  const q = S / 4;
  const put = (house: number, x: number, y: number, align: SquareNumeral["align"]): SquareNumeral => ({ house, text: ROMAN[house - 1], x, y, align, size });
  return [
    ...[11, 10, 9].map((h, k) => put(h, x0 + q * (k + 1), y0 - gap, "center")),
    ...[3, 4, 5].map((h, k) => put(h, x0 + q * (k + 1), y0 + S + gap + cap, "center")),
    ...[12, 1, 2].map((h, k) => put(h, x0 - gap, y0 + q * (k + 1) + cap / 2, "right")),
    ...[8, 7, 6].map((h, k) => put(h, x0 + S + gap, y0 + q * (k + 1) + cap / 2, "left")),
  ];
}

// ---------------------------------------------------------------- blocks

/** A position run (13° ♌ 39′) at one size: the sizes and the widths of its parts. */
export type SquarePositionType = { d: number; g: number; sg: number; mn: number; degW: number; signW: number; gap2: number; minW: number; posW: number; asc: number; desc: number };

export type SquareBlockMetrics = SquarePositionType & {
  lead: number; mark: number;
  glyphW: number; markW: number; glyphGap: number;
  colW: number; colGap: number; cuspGap: number;
  /** The cusp line as the block's heading (its own size), or null when the cusp stands on its line. */
  cusp: SquarePositionType | null;
  perCol: number; w: number; h: number;
};

/**
 * Widths of the rows of the moment, per degree size (`"One size"` fit and
 * stepped cusps measure real text; the table never does).
 */
export type SquareMeasuredWidths = { glyph: number; mark: number; deg: number; sign: number; min: number };

/** Text advance in em of a face (`ui` text face, `symbols` the glyph face). */
export type SquareMeasure = (text: string, face: "ui" | "symbols") => number;

function positionType(d: number, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean, widths: SquareMeasuredWidths | undefined, body: boolean): SquarePositionType {
  const g = style.glyphScale * d;
  const sg = squareLook(style).signGlyphScale * d;
  const mn = style.minutesScale * d;
  const degW = widths ? widths.deg * d : (2 * metrics.digit + metrics.degree) * d;
  const signW = widths ? widths.sign * d : metrics.glyph * sg;
  const gap2 = minutes ? SIGN_MINUTES_GAP * d : 0;
  const minW = minutes ? (widths ? widths.min * d : (2 * metrics.digit + metrics.prime) * mn) : 0;
  const posW = degW + DEGREE_SIGN_GAP * d + signW + gap2 + minW;
  const tall = Math.max(sg, body ? g : 0);
  const asc = Math.max(metrics.digitAsc * d, metrics.glyphAsc * tall);
  const desc = Math.max(metrics.glyphDesc * tall, MIN_DESCENT * d);
  return { d, g, sg, mn, degW, signW, gap2, minW, posW, asc, desc };
}

/**
 * A block's columns and extent at degree size `d` (px or any unit of S).
 * With a heading, the cusp line comes first at `cuspScale` × d; the block's
 * width is the wider of the columns and that line. Worst-case widths unless
 * `widths` gives the rows' measured ones.
 */
export function squareBlockMetrics(
  rows: number, columns: 1 | 2, d: number, metrics: SquareTypeMetrics, style: SquareFigureStyle,
  opts: { minutes: boolean; mark: boolean; heading?: boolean; widths?: SquareMeasuredWidths; unitPx?: number },
): SquareBlockMetrics {
  const unitPx = opts.unitPx ?? style.pxPerS ?? 0;
  const look = squareLook(style);
  const pos = positionType(d, metrics, style, opts.minutes, opts.widths, rows > 0);
  const { g } = pos;
  // The motion mark's base size (R, S); SR and SD 4/3 of it (`squareMarkSize`).
  const mark = look.markScale * g;
  const lead = rows && look.rowSpacing === "glyph"
    ? Math.max(style.rowLineHeight * d, squareRowInk(d, metrics, style, unitPx).height + SQUARE_ROW_INK_GAP * d)
    : style.rowLineHeight * d;
  const glyphW = rows ? (opts.widths ? opts.widths.glyph * d : Math.max(metrics.glyph * g, metrics.textGlyph * d)) : 0;
  // The slot right of the glyph for its companions, as the wheel lays them out: the motion mark
  // then the triplicity △ (lower right). The term ✱ and face 𝑭 (upper right) ride above the position
  // run where its pieces are low enough; a piece that reaches up into them starts after them.
  const inkH = (metrics.glyphAsc + metrics.glyphDesc) * g;
  const markTextW = opts.mark ? (opts.widths ? opts.widths.mark * d : metrics.markText * mark * SQUARE_STATION_MARK_SCALE) : 0;
  const dignity = look.dignityMarks ? dignityExtent(inkH, unitPx, look.dignityMarkScale) : null;
  const lower = (opts.mark ? (dignity?.gap ?? inkH / 16) + markTextW : 0) + (dignity?.triangle ?? 0);
  const glyphGap = rows ? GLYPH_GAP * d : 0;
  let markW = rows ? lower : 0;
  if (rows && dignity) {
    // Height of the markers' foot above the baseline, less a gap; pieces of the run (left edge, top).
    const foot = metrics.glyphAsc * g - dignity.upperFoot - dignity.gap;
    const signLeft = pos.degW + DEGREE_SIGN_GAP * d;
    const minLeft = signLeft + pos.signW + pos.gap2;
    const minTop = (d - pos.mn) * MINUTES_RAISE + metrics.digitAsc * pos.mn;
    const pieces: Array<[left: number, top: number]> = [[0, metrics.digitAsc * d], [signLeft, metrics.glyphAsc * pos.sg], ...(pos.minW ? [[minLeft, minTop] as [number, number]] : [])];
    for (const [left, top] of pieces) if (top > foot) markW = Math.max(markW, dignity.upper - glyphGap - left);
  }
  if (rows) {
    const ink = squareRowInk(d, metrics, style, unitPx);
    pos.asc = Math.max(pos.asc, ink.above);
    pos.desc = Math.max(pos.desc, ink.below);
  }
  const colW = glyphW + markW + glyphGap + Math.max(pos.posW, (dignity?.upper ?? 0) - markW - glyphGap);
  const colGap = COLUMN_GAP * d;
  const perCol = Math.ceil(rows / columns);
  const columnsW = columns === 2 ? 2 * colW + colGap : colW;
  const heading = opts.heading !== false;
  const k = look.cuspScale;
  const cusp = heading ? positionType(k * d, metrics, style, opts.minutes, opts.widths, false) : null;
  const cuspGap = rows && heading ? style.cuspGapFactor * lead : 0;
  let h: number;
  if (cusp) {
    // Cusp baseline to the first row's: the mean of the two line heights.
    h = rows ? cusp.asc + cuspGap + (lead * (1 + k)) / 2 + (perCol - 1) * lead + pos.desc : cusp.asc + cusp.desc;
  } else {
    h = rows ? pos.asc + (perCol - 1) * lead + pos.desc : 0;
  }
  const w = cusp ? Math.max(rows ? columnsW : 0, cusp.posW) : rows ? columnsW : 0;
  return { ...pos, lead, mark, glyphW, markW, glyphGap, colW, colGap, cuspGap, cusp, perCol, w, h };
}

/**
 * A body row's ink above and below its baseline at degree size `d`: the body
 * glyph (symbol face, or a text glyph at degree size), the degree digits, the
 * sign glyph, the motion mark (its foot on the glyph's lowest ink, so within
 * it) and, when the chart shows them, the minor-dignity markers (✱ above the
 * glyph's top, △ below its foot).
 */
export function squareRowInk(d: number, metrics: SquareTypeMetrics, style: SquareFigureStyle, unitPx = style.pxPerS ?? 0): { above: number; below: number; height: number } {
  const look = squareLook(style);
  const g = style.glyphScale * d;
  const sg = look.signGlyphScale * d;
  const inkH = (metrics.glyphAsc + metrics.glyphDesc) * g;
  const dignity = look.dignityMarks ? dignityExtent(inkH, unitPx, look.dignityMarkScale) : { above: 0, below: 0 };
  const above = Math.max(metrics.glyphAsc * g + dignity.above, metrics.glyphAsc * sg, metrics.digitAsc * d);
  const below = Math.max(metrics.glyphDesc * g + dignity.below, metrics.glyphDesc * sg);
  return { above, below, height: above + below };
}

/**
 * Distance from the hypotenuse to the near side of a block of extent
 * `along` (parallel to the hypotenuse) by `depth`, centred on the cell's axis
 * in a cell of height h: on the centroid (h/3) when it fits there with the
 * margin, otherwise in the middle of the room the margins leave. Null when
 * the block does not fit. Legs meet the hypotenuse at 45°, so a corner at
 * lateral u and depth v is clear of a leg when (h − u − v)/√2 ≥ margin.
 */
export function squareBlockDepth(h: number, along: number, depth: number, margin: number, hypStroke: number, legStroke: number): number | null {
  const near = margin + hypStroke / 2;
  const far = h - along / 2 - depth - Math.SQRT2 * (margin + legStroke / 2);
  if (far < near - 1e-9) return null;
  const want = h / 3 - depth / 2;
  return want >= near && want <= far ? want : (near + far) / 2;
}

/** The heaviest strokes among the cells of one orientation (the table's worst case). */
function worstStrokes(orientation: SquareCellOrientation, style: SquareFigureStyle) {
  const w = (weight: SquareStrokeWeight) => squareStrokeWidth(weight, style, 1);
  const cells = SQUARE_CELLS.filter((cell) => cell.orientation === orientation);
  return {
    hyp: Math.max(...cells.map((cell) => w(cell.strokes.hyp))),
    leg: Math.max(...cells.map((cell) => Math.max(w(cell.strokes.legs[0]), w(cell.strokes.legs[1])))),
  };
}

// ---------------------------------------------------------------- stepped cusps

/**
 * House n's cusp line in a-units, outer end first: the leg of cell n shared
 * with cell n−1 (the mockup's "Stepped cusps", rounds.md round 02). Cusps 3,
 * 6, 9 and 12 lie on the corner diagonals, the rest on half-sides of the
 * diamond; every one runs at 45°.
 */
export const SQUARE_CUSP_LINES: ReadonlyArray<readonly [Pt, Pt]> = [
  [[0, 2], [1, 1]], [[0, 2], [1, 3]], [[0, 4], [1, 3]], [[2, 4], [1, 3]], [[2, 4], [3, 3]], [[4, 4], [3, 3]],
  [[4, 2], [3, 3]], [[4, 2], [3, 1]], [[4, 0], [3, 1]], [[2, 0], [3, 1]], [[2, 0], [1, 1]], [[0, 0], [1, 1]],
];

const samePt = (p: Pt, q: Pt) => Math.abs(p[0] - q[0]) + Math.abs(p[1] - q[1]) < 1e-9;

/** Which leg of a cell (0 or 1, by `ends`) is its cusp line. */
export function squareCuspLeg(house: number): 0 | 1 {
  const cell = SQUARE_CELLS[house - 1];
  const [p, q] = SQUARE_CUSP_LINES[house - 1];
  return samePt(cell.ends[1], p) || samePt(cell.ends[1], q) ? 1 : 0;
}

/**
 * Stepped cusp sizes in units of S, from worst-case pieces (two-digit
 * degree and minutes, the widest sign): every piece stands off its line by
 * the cell margin (`off`, the line from the pieces' centres), and the bodies'
 * room loses `cut` across the cusp leg (the pieces' far side plus the margin).
 * Upright boxes against a 45° line reach (w + h) / (2√2) across it, the same
 * in every house.
 */
export function squareSteppedBand(metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): { off: number; cut: number } {
  const dc = squareLook(style).cuspScale * style.degreeShare;
  const gc = squareLook(style).signGlyphScale * dc;
  const mnc = style.minutesScale * dc;
  const pieces: Array<[number, number]> = [
    [(2 * metrics.digit + metrics.degree) * dc, metrics.digitAsc * dc],
    [metrics.glyph * gc, (metrics.glyphAsc + metrics.glyphDesc) * gc],
    ...(minutes ? [[(2 * metrics.digit + metrics.prime) * mnc, metrics.digitAsc * mnc] as [number, number]] : []),
  ];
  const reach = Math.max(...pieces.map(([w, h]) => (w + h) / (2 * Math.SQRT2)));
  const line = Math.max(squareStrokeWidth("mid", style, 1), squareStrokeWidth("diagonal", style, 1));
  const off = reach + style.cellMarginShare + line / 2;
  return { off, cut: off + reach + style.cellMarginShare };
}

// ---------------------------------------------------------------- fit

export type SquareFitEntry = { scale: number; columns: 1 | 2 };

/** The room a block has in its cell: the triangle's height (units of S or px) and the strokes it keeps clear of. */
type SquareRoom = { h: number; hyp: number; leg: number };

function blockFits(rows: number, columns: 1 | 2, d: number, orientation: SquareCellOrientation, room: SquareRoom, margin: number, metrics: SquareTypeMetrics, style: SquareFigureStyle, opts: { minutes: boolean; mark: boolean; heading: boolean; widths?: SquareMeasuredWidths }): boolean {
  const block = squareBlockMetrics(rows, columns, d, metrics, style, opts);
  const along = orientation === "wide" ? block.w : block.h;
  const depth = orientation === "wide" ? block.h : block.w;
  return squareBlockDepth(room.h, along, depth, margin, room.hyp, room.leg) != null;
}

/** The table's room (units of S): the whole cell, less the stepped cusp's band when the cusp stands on its line. */
function tableRoom(orientation: SquareCellOrientation, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): SquareRoom {
  const strokes = worstStrokes(orientation, style);
  const line = squareLook(style).cuspPlacement === "line";
  return { h: line ? 0.25 - squareSteppedBand(metrics, style, minutes).cut / Math.SQRT2 : 0.25, ...strokes };
}

// ---------------------------------------------------------------- cusp room "around the steps"

/** Stepped cusps with room "steps": the bodies keep clear only of the steps' own boxes. */
const stepsRoom = (style: SquareFigureStyle) => {
  const look = squareLook(style);
  return look.cuspPlacement === "line" && look.cuspRoom === "steps";
};

/** A block's place in its cell: `x` along the hypotenuse from its midpoint (tangent (−n_y, n_x)), `t` from the hypotenuse to the block's near side. */
export type SquareBlockPlace = { x: number; t: number };

/**
 * Where a block of extent `along` (parallel to the hypotenuse) by `depth`
 * sits in a cell of height h whose hypotenuse midpoint is `mid` (same units
 * as the obstacles, figure coordinates): on the axis at the centroid when
 * that place is clear of the lines (margin, half strokes) and of every
 * obstacle by the margin; otherwise the clear place nearest it, from
 * candidates on the obstacles' edges. Null when none is clear.
 */
export function squarePlaceBlock(
  mid: Pt, normal: Pt, h: number, along: number, depth: number, margin: number, hypStroke: number, legStroke: number, obstacles: readonly SquareRect[],
): SquareBlockPlace | null {
  const tangent: Pt = [-normal[1], normal[0]];
  const near = margin + hypStroke / 2;
  const legRoom = Math.SQRT2 * (margin + legStroke / 2);
  const far = (x: number) => h - Math.abs(x) - along / 2 - depth - legRoom;
  const want = Math.max(near, h / 3 - depth / 2);
  const local = obstacles.map((r) => {
    const corners: Pt[] = [[r.x, r.y], [r.x + r.w, r.y], [r.x, r.y + r.h], [r.x + r.w, r.y + r.h]];
    const xs = corners.map((c) => vdot(vsub(c, mid), tangent));
    const ts = corners.map((c) => vdot(vsub(c, mid), normal));
    return { x0: Math.min(...xs), x1: Math.max(...xs), t0: Math.min(...ts), t1: Math.max(...ts) };
  });
  const eps = 1e-9;
  const clear = (x: number, t: number) => t >= near - eps && t <= far(x) + eps && local.every((o) =>
    x + along / 2 + margin <= o.x0 + eps || x - along / 2 - margin >= o.x1 - eps || t + depth + margin <= o.t0 + eps || t - margin >= o.t1 - eps);
  const xs = [0, ...local.flatMap((o) => [o.x1 + margin + along / 2, o.x0 - margin - along / 2])];
  let best: SquareBlockPlace | null = null;
  let cost = Infinity;
  for (const x of xs) {
    for (const t of [want, near, far(x), ...local.flatMap((o) => [o.t1 + margin, o.t0 - margin - depth])]) {
      const c = Math.abs(x) + Math.abs(t - want);
      if (c < cost && clear(x, t)) { best = { x, t }; cost = c; }
    }
  }
  return best;
}

const WORST_CUSP = (house: number): SquareCuspRow => ({ house, deg: "28", min: "58", sign: 0, lon: 0 });
const stepsMemo = new Map<string, SquareRect[][]>();

/** Every house's stepped cusp boxes for worst-case text (two-digit degree and minutes, widest sign), units of S: placement never moves with the cusp of the moment. */
function worstStepBoxes(metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): SquareRect[][] {
  const key = JSON.stringify([metrics, style, minutes]);
  let boxes = stepsMemo.get(key);
  if (!boxes) {
    const off = squareSteppedBand(metrics, style, minutes).off;
    boxes = SQUARE_CELLS.map((cell) => placeSteppedCusp(cell, WORST_CUSP(cell.house), { x0: 0, y0: 0, S: 1 }, metrics, style, minutes, off).steps ?? []);
    if (stepsMemo.size > 8) stepsMemo.clear();
    stepsMemo.set(key, boxes);
  }
  return boxes;
}

/** A block's place in `cell` with room "steps", in units of S (null: it does not fit). */
function placeInCellS(cell: SquareCellGeometry, along: number, depth: number, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): SquareBlockPlace | null {
  const w = (weight: SquareStrokeWeight) => squareStrokeWidth(weight, style, 1);
  return squarePlaceBlock([cell.mid[0] / 4, cell.mid[1] / 4], cell.normal, 0.25, along, depth, style.cellMarginShare,
    w(cell.strokes.hyp), Math.max(w(cell.strokes.legs[0]), w(cell.strokes.legs[1])), worstStepBoxes(metrics, style, minutes)[cell.house - 1]);
}

const blockExtent = (block: SquareBlockMetrics, orientation: SquareCellOrientation) =>
  orientation === "wide" ? { along: block.w, depth: block.h } : { along: block.h, depth: block.w };

/** Largest step k (scale k × 0.005, 1..200) at which `fits` holds, by bisection (fits shrink monotonically); 0 when none. */
function bestStep(fits: (scale: number) => boolean): number {
  const scaleOf = (k: number) => Math.round(k * 0.005 * 1000) / 1000;
  if (fits(1)) return 200;
  let lo = 0, hi = 200;
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (fits(scaleOf(m))) lo = m; else hi = m;
  }
  return lo;
}

/** "Fine" steps: the largest scale in 0.005 steps that fits; two columns only when one column falls below the ladder's floor and two do better. */
function fineEntry(rows: number, fits: (columns: 1 | 2, scale: number) => boolean): SquareFitEntry {
  const scaleOf = (k: number) => Math.round(Math.max(1, k) * 0.005 * 1000) / 1000;
  const one = bestStep((scale) => fits(1, scale));
  if (rows >= 2 && scaleOf(one) < SQUARE_FIT_LADDER[SQUARE_FIT_LADDER.length - 1]) {
    const two = bestStep((scale) => fits(2, scale));
    if (two > one) return { scale: scaleOf(two), columns: 2 };
  }
  return { scale: scaleOf(one), columns: 1 };
}

function fitsAt(rows: number, columns: 1 | 2, scale: number, orientation: SquareCellOrientation, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): boolean {
  const heading = squareLook(style).cuspPlacement !== "line";
  if (stepsRoom(style)) {
    const { along, depth } = blockExtent(squareBlockMetrics(rows, columns, scale * style.degreeShare, metrics, style, { minutes, mark: rows > 0, heading }), orientation);
    // A block that fits beside the strip is clear of the steps too: room "steps" is never smaller than "band".
    const band = blockFits(rows, columns, scale * style.degreeShare, orientation, tableRoom(orientation, metrics, style, minutes), style.cellMarginShare, metrics, style, { minutes, mark: rows > 0, heading });
    return band || SQUARE_CELLS.every((cell) => cell.orientation !== orientation || placeInCellS(cell, along, depth, metrics, style, minutes) != null);
  }
  return blockFits(rows, columns, scale * style.degreeShare, orientation, tableRoom(orientation, metrics, style, minutes), style.cellMarginShare, metrics, style, { minutes, mark: rows > 0, heading });
}

/**
 * Scale and columns for a block of `rows` body rows (plus its cusp line) in a
 * cell of `orientation`, from worst-case rows: full size where it fits, else
 * the largest ladder rung that fits; two columns only when one column does
 * not fit at the ladder's floor; past the floor, the largest scale that fits
 * (in 0.005 steps).
 */
export function squareFitEntry(rows: number, orientation: SquareCellOrientation, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): SquareFitEntry {
  if (squareLook(style).scaleSteps === "fine") return fineEntry(rows, (columns, scale) => fitsAt(rows, columns, scale, orientation, metrics, style, minutes));
  for (const scale of SQUARE_FIT_LADDER) if (fitsAt(rows, 1, scale, orientation, metrics, style, minutes)) return { scale, columns: 1 };
  if (rows >= 2) for (const scale of SQUARE_FIT_LADDER) if (fitsAt(rows, 2, scale, orientation, metrics, style, minutes)) return { scale, columns: 2 };
  const floor = SQUARE_FIT_LADDER[SQUARE_FIT_LADDER.length - 1];
  for (let step = Math.floor(floor / 0.005) - 1; step >= 1; step--) {
    const scale = Math.round(step * 0.005 * 1000) / 1000;
    if (fitsAt(rows, 1, scale, orientation, metrics, style, minutes)) return { scale, columns: 1 };
    if (rows >= 2 && fitsAt(rows, 2, scale, orientation, metrics, style, minutes)) return { scale, columns: 2 };
  }
  return { scale: 0.005, columns: 1 };
}

export type SquareFitTable = Readonly<Record<SquareCellOrientation, readonly SquareFitEntry[]>>;

/** The fit table for row counts 0..SQUARE_FIT_TABLE_ROWS. */
export function squareFitTable(metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): SquareFitTable {
  const build = (orientation: SquareCellOrientation) =>
    Array.from({ length: SQUARE_FIT_TABLE_ROWS + 1 }, (_, rows) => squareFitEntry(rows, orientation, metrics, style, minutes));
  return { wide: build("wide"), tall: build("tall") };
}

/**
 * The table rows' ladder table at the decided tokens with heading cusps (the
 * table-row figure before the 2026-11-26 bake) and the reference faces,
 * minutes shown (tests/square-figure.spec.ts proves every entry fits its cell
 * and equals `squareFitTable`). Index = body rows in the house.
 */
export const SQUARE_FIT_TABLE: SquareFitTable = {
  wide: [
    { scale: 1, columns: 1 }, { scale: 1, columns: 1 }, { scale: 0.9, columns: 1 }, { scale: 0.8, columns: 1 },
    { scale: 0.71, columns: 1 }, { scale: 0.58, columns: 1 }, { scale: 0.52, columns: 1 }, { scale: 0.46, columns: 1 },
    { scale: 0.4, columns: 1 }, { scale: 0.4, columns: 1 }, { scale: 0.4, columns: 2 }, { scale: 0.4, columns: 2 },
    { scale: 0.4, columns: 2 }, { scale: 0.385, columns: 2 }, { scale: 0.385, columns: 2 }, { scale: 0.355, columns: 2 },
    { scale: 0.355, columns: 2 }, { scale: 0.335, columns: 2 }, { scale: 0.335, columns: 2 }, { scale: 0.31, columns: 2 },
    { scale: 0.31, columns: 2 }, { scale: 0.295, columns: 2 }, { scale: 0.295, columns: 2 }, { scale: 0.28, columns: 2 },
    { scale: 0.28, columns: 2 },
  ],
  tall: [
    { scale: 1, columns: 1 }, { scale: 0.8, columns: 1 }, { scale: 0.73, columns: 1 }, { scale: 0.71, columns: 1 },
    { scale: 0.64, columns: 1 }, { scale: 0.58, columns: 1 }, { scale: 0.58, columns: 1 }, { scale: 0.52, columns: 1 },
    { scale: 0.52, columns: 1 }, { scale: 0.46, columns: 1 }, { scale: 0.46, columns: 1 }, { scale: 0.46, columns: 1 },
    { scale: 0.4, columns: 1 }, { scale: 0.4, columns: 1 }, { scale: 0.4, columns: 1 }, { scale: 0.39, columns: 1 },
    { scale: 0.375, columns: 1 }, { scale: 0.36, columns: 1 }, { scale: 0.35, columns: 1 }, { scale: 0.335, columns: 1 },
    { scale: 0.325, columns: 1 }, { scale: 0.315, columns: 1 }, { scale: 0.305, columns: 1 }, { scale: 0.295, columns: 1 },
    { scale: 0.29, columns: 1 },
  ],
};

const tableMemo = new Map<string, SquareFitTable>();

/** The fit table for these faces and style (memoised; one per face pair in practice). */
export function squareFitTableFor(metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): SquareFitTable {
  const key = JSON.stringify([metrics, style, minutes]);
  let table = tableMemo.get(key);
  if (!table) {
    table = squareFitTable(metrics, style, minutes);
    if (tableMemo.size > 8) tableMemo.clear();
    tableMemo.set(key, table);
  }
  return table;
}

const entryMemo = new Map<string, SquareFitEntry>();

/** One table entry on demand (fine steps and room "steps" search finely: only the row counts a chart has are computed). */
function lazyFitEntry(rows: number, orientation: SquareCellOrientation, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean, styleKey: string): SquareFitEntry {
  const key = `${styleKey}|${rows}|${orientation}`;
  let entry = entryMemo.get(key);
  if (!entry) {
    entry = squareFitEntry(rows, orientation, metrics, style, minutes);
    if (entryMemo.size > 256) entryMemo.clear();
    entryMemo.set(key, entry);
  }
  return entry;
}

/** Body size "capped": the rows whose fit sets the figure's one full scale. */
export const SQUARE_CAPPED_ROWS = 3;

/**
 * Body size "capped": the figure's one full body scale, the smaller of
 * `SQUARE_CAPPED_ROWS` worst-case rows' fit in a wide and in a tall cell.
 * From the style and faces alone (never the chart's bodies), so it holds
 * while time steps; memoised with the fit entries.
 */
export function squareCappedScale(metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean, styleKey = JSON.stringify([metrics, style, minutes])): number {
  const entry = (orientation: SquareCellOrientation) => lazyFitEntry(SQUARE_CAPPED_ROWS, orientation, metrics, style, minutes, styleKey).scale;
  return Math.min(entry("wide"), entry("tall"));
}

function fitFor(table: SquareFitTable, rows: number, orientation: SquareCellOrientation, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean): SquareFitEntry {
  return table[orientation][rows] ?? squareFitEntry(rows, orientation, metrics, style, minutes);
}

/**
 * "One size": the house at the degree size when its rows fit there, else
 * the largest scale (0.005 steps) at which they fit, one column first. From
 * the house's own row count and measured widths, in units of S.
 */
export function squareOneSizeEntry(rows: number, orientation: SquareCellOrientation, room: SquareRoom, metrics: SquareTypeMetrics, style: SquareFigureStyle, opts: { minutes: boolean; mark: boolean; heading: boolean; widths?: SquareMeasuredWidths }): SquareFitEntry {
  for (let step = 200; step >= 1; step--) {
    const scale = Math.round(step * 0.005 * 1000) / 1000;
    const d = scale * style.degreeShare;
    if (blockFits(rows, 1, d, orientation, room, style.cellMarginShare, metrics, style, opts)) return { scale, columns: 1 };
    if (rows >= 2 && blockFits(rows, 2, d, orientation, room, style.cellMarginShare, metrics, style, opts)) return { scale, columns: 2 };
  }
  return { scale: 0.005, columns: 1 };
}

const oneSizeMemo = new Map<string, { widths?: SquareMeasuredWidths; fit: SquareFitEntry }>();

/** The rows' widths per degree size, measured with the faces (glyph, mark, degree, minutes; sign from the type metrics). */
function measuredWidths(rows: readonly SquareRow[], cusp: SquareCuspRow | null, measure: SquareMeasure, metrics: SquareTypeMetrics, style: SquareFigureStyle): SquareMeasuredWidths {
  const look = squareLook(style);
  const max = (values: number[]) => values.reduce((a, b) => Math.max(a, b), 0);
  const texts = [...rows, ...(cusp ? [cusp] : [])];
  return {
    glyph: max(rows.map((r) => r.glyphFace === "symbol" ? measure(r.glyph, "symbols") * style.glyphScale : measure(r.glyph, "ui"))),
    mark: max(rows.filter((r) => r.mark).map((r) => measure(r.mark, "ui") * squareMarkSize(r.mark, look.markScale * style.glyphScale))),
    deg: max(texts.map((r) => measure(`${r.deg}°`, "ui"))),
    sign: metrics.glyph * look.signGlyphScale,
    min: max(texts.map((r) => measure(`${r.min}′`, "ui"))) * style.minutesScale,
  };
}

// ---------------------------------------------------------------- rows

export type SquareRowSource =
  | { kind: "planet"; planet: ChartPlanet }
  | { kind: "fortune" | "vertex" | "syzygy" | "eclipse" };

export type SquareRow = {
  key: string;
  source: SquareRowSource;
  glyph: string;
  glyphFace: "symbol" | "text";
  color?: string;
  /** "" | "R" | "S" | "SR" | "SD" (daemon motion marker). */
  mark: string;
  deg: string;
  min: string;
  sign: number;
  lon: number;
};

export type SquareCuspRow = { house: number; deg: string; min: string; sign: number; lon: number };

const norm = (v: number) => ((v % 360) + 360) % 360;
const signOf = (lon: number) => Math.floor(norm(lon) / 30);

/**
 * Every body the wheel shows, in its house (the daemon's house position), in
 * zodiacal order from the cusp: planets, nodes and dynamic bodies, the Lot of
 * Fortune, the Vertex, the prenatal syzygy and eclipse when shown.
 */
export function squareHouseRows(chart: Chart): SquareRow[][] {
  const rows: SquareRow[][] = Array.from({ length: 12 }, () => []);
  const add = (house: number | undefined, row: SquareRow) => {
    if (house && house >= 1 && house <= 12 && Number.isFinite(row.lon)) rows[house - 1].push(row);
  };
  const point = (p: { longitude: number; degText?: string; minText?: string }) => ({
    lon: p.longitude, sign: signOf(p.longitude),
    deg: p.degText ?? String(Math.floor(norm(p.longitude) % 30)),
    min: p.minText ?? String(Math.floor((norm(p.longitude) % 1) * 60)).padStart(2, "0"),
  });
  for (const planet of chart.planets) {
    if (!planet.glyph) continue;
    add(planet.house, { key: `planet:${planet.seId}`, source: { kind: "planet", planet }, glyph: planet.glyph, glyphFace: "symbol", color: planet.color, mark: planet.motion ?? "", ...point(planet) });
  }
  const f = chart.fortune;
  if (f?.glyph) add(f.house, { key: "fortune", source: { kind: "fortune" }, glyph: f.glyph, glyphFace: "symbol", color: f.color, mark: "", ...point(f) });
  const v = chart.vertex;
  if (v?.glyph) add(v.house, { key: "vertex", source: { kind: "vertex" }, glyph: v.glyph, glyphFace: "symbol", color: v.color, mark: "", ...point(v) });
  // The wheel shows the eclipse in place of a syzygy at the same longitude.
  const s = chart.syzygy;
  if (s && !chart.eclipse?.coincidesWithSyzygy) {
    add(s.house, { key: "syzygy", source: { kind: "syzygy" }, glyph: s.glyph ?? "Sy", glyphFace: s.glyphFont === "morinus" ? "symbol" : "text", color: s.color, mark: "", ...point(s) });
  }
  const e = chart.eclipse;
  if (e) add(e.house, { key: "eclipse", source: { kind: "eclipse" }, glyph: e.glyph ?? "Ec", glyphFace: e.glyphFont === "morinus" ? "symbol" : "text", color: e.color, mark: "", ...point(e) });
  const cusps = chart.houses.cusps;
  rows.forEach((list, i) => list.sort((a, b) => norm(a.lon - cusps[i]) - norm(b.lon - cusps[i]) || a.key.localeCompare(b.key)));
  return rows;
}

export function squareCuspRows(chart: Chart): SquareCuspRow[] {
  return chart.houses.cusps.slice(0, 12).map((lon, i) => {
    const dm = chart.houses.cuspDegMin?.[i];
    return {
      house: i + 1, lon, sign: signOf(lon),
      deg: dm?.degText ?? String(Math.floor(norm(lon) % 30)),
      min: dm?.minText ?? String(Math.floor((norm(lon) % 1) * 60)).padStart(2, "0"),
    };
  });
}

/** What the cell layout reads from the rows (the layout memo key). */
export function squareRowsSignature(rows: readonly SquareRow[][], cusps: readonly SquareCuspRow[]): string {
  return JSON.stringify([
    rows.map((list) => list.map((r) => [r.key, r.glyph, r.glyphFace, r.color ?? "", r.mark, r.deg, r.min, r.sign])),
    cusps.map((c) => [c.deg, c.min, c.sign]),
  ]);
}

// ---------------------------------------------------------------- placement

export type SquarePlacedPosition = {
  degRight: number; signCenter: number; minLeft: number; baseline: number; minBaseline: number;
  /** Stepped cusps: the sign's own baseline (otherwise `baseline`). */
  signBaseline?: number;
};

export type SquarePlacedRow = SquarePlacedPosition & {
  row: SquareRow;
  glyphCenter: number;
  /** The motion mark: fallback left (the glyph column's right; paint hangs it on the measured glyph) and baseline. */
  markLeft: number;
  markBaseline: number;
  /** Hover box: the row's column, ascent to descent. */
  box: SquareRect;
  /**
   * Row style "legacy": the old square's runs (top baselines) and markers, which the paint draws instead;
   * the fields above then name the same pieces with every baseline a top line, and `box` includes the markers.
   */
  legacy?: { runs: SquareLegacyRun[]; dignity?: SquareLegacyDignity };
};

/** `g`: body glyph size; `sg`: sign glyph size. */
export type SquareTextSizes = { d: number; g: number; sg: number; mn: number };

export type SquareCellLayout = {
  house: number;
  orientation: SquareCellOrientation;
  fit: SquareFitEntry;
  block: SquareBlockMetrics;
  box: SquareRect;
  /** `box` is the hover box; a stepped cusp also gives each step's own box (degree, sign, minutes). */
  cusp: SquarePlacedPosition & { row: SquareCuspRow; box: SquareRect; size: SquareTextSizes; placement: "heading" | "line"; steps?: SquareRect[] };
  rows: SquarePlacedRow[];
};

function placePosition(type: SquarePositionType, x: number, baseline: number): SquarePlacedPosition {
  const degRight = x + type.degW;
  const signCenter = degRight + DEGREE_SIGN_GAP * type.d + type.signW / 2;
  return {
    degRight, signCenter,
    minLeft: signCenter + type.signW / 2 + type.gap2,
    baseline,
    minBaseline: baseline - (type.d - type.mn) * MINUTES_RAISE,
  };
}

const vsub = (p: Pt, q: Pt): Pt => [p[0] - q[0], p[1] - q[1]];
const vadd = (p: Pt, q: Pt): Pt => [p[0] + q[0], p[1] + q[1]];
const vmul = (p: Pt, k: number): Pt => [p[0] * k, p[1] * k];
const vdot = (p: Pt, q: Pt) => p[0] * q[0] + p[1] * q[1];
const vunit = (p: Pt): Pt => vmul(p, 1 / Math.hypot(p[0], p[1]));

/**
 * The stepped cusp of house `cell.house` in px: degree, sign and minutes
 * stepping left to right along the cusp line (centre to centre `steppedStep`
 * × S, the sign `steppedAlong` × S from the line's outer end), upright,
 * standing off the line into the house by `off` (squareSteppedBand).
 */
function placeSteppedCusp(cell: SquareCellGeometry, cusp: SquareCuspRow, frame: SquareFrame, metrics: SquareTypeMetrics, style: SquareFigureStyle, minutes: boolean, off: number, measure?: SquareMeasure): SquareCellLayout["cusp"] {
  const { x0, y0, S } = frame;
  const a = S / 4;
  const P = (p: Pt): Pt => [x0 + p[0] * a, y0 + p[1] * a];
  const look = squareLook(style);
  const [outerA, innerA] = SQUARE_CUSP_LINES[cell.house - 1];
  const outer = P(outerA);
  const along = vunit(vsub(P(innerA), outer));
  const lr: Pt = along[0] >= 0 ? along : vmul(along, -1);
  const centroid = P([(cell.apex[0] + cell.ends[0][0] + cell.ends[1][0]) / 3, (cell.apex[1] + cell.ends[0][1] + cell.ends[1][1]) / 3]);
  let into: Pt = [-along[1], along[0]];
  if (vdot(into, vsub(centroid, outer)) < 0) into = vmul(into, -1);
  const d = look.cuspScale * style.degreeShare * S;
  const g = style.glyphScale * d;
  const sg = look.signGlyphScale * d;
  const mn = style.minutesScale * d;
  const text = (value: string, size: number) => (measure ? measure(value, "ui") : (value.length - 1) * metrics.digit + (value.endsWith("°") ? metrics.degree : metrics.prime)) * size;
  const pieces = [
    { w: text(`${cusp.deg}°`, d), asc: metrics.digitAsc * d, desc: 0 },
    { w: metrics.glyph * sg, asc: metrics.glyphAsc * sg, desc: metrics.glyphDesc * sg },
    ...(minutes ? [{ w: text(`${cusp.min}′`, mn), asc: metrics.digitAsc * mn, desc: 0 }] : []),
  ];
  const mid = vadd(vadd(outer, vmul(along, look.steppedAlong * S)), vmul(into, off * S));
  const boxes = pieces.map((piece, k) => {
    const c = vadd(mid, vmul(lr, (k - 1) * look.steppedStep * S));
    const h = piece.asc + piece.desc;
    return { x: c[0] - piece.w / 2, y: c[1] - h / 2, w: piece.w, h, baseline: c[1] - h / 2 + piece.asc };
  });
  const minBox = boxes[2] ?? boxes[1];
  const x = Math.min(...boxes.map((b) => b.x));
  const y = Math.min(...boxes.map((b) => b.y));
  return {
    row: cusp, placement: "line", size: { d, g, sg, mn },
    degRight: boxes[0].x + boxes[0].w, baseline: boxes[0].baseline,
    signCenter: boxes[1].x + boxes[1].w / 2, signBaseline: boxes[1].baseline,
    minLeft: minBox.x, minBaseline: minBox.baseline,
    box: { x, y, w: Math.max(...boxes.map((b) => b.x + b.w)) - x, h: Math.max(...boxes.map((b) => b.y + b.h)) - y },
    steps: boxes.map(({ x: bx, y: by, w, h }) => ({ x: bx, y: by, w, h })),
  };
}

/**
 * Every cell's block in px. Scale by the fit policy (the fixed table; "One
 * size" from the house's own measured rows; "Off" none); the block centred
 * on the cell's axis (`squareBlockDepth`). The cusp is the block's first line,
 * or stands stepped on its cusp line with the block centred in the room it
 * leaves. `measure` (em advances of the faces) feeds "One size" and stepped
 * cusps; without it they use the type metrics.
 */
export function layoutSquareCells(
  rowsByHouse: readonly SquareRow[][],
  cusps: readonly SquareCuspRow[],
  frame: SquareFrame,
  metrics: SquareTypeMetrics,
  style: SquareFigureStyle,
  minutes: boolean,
  measure?: SquareMeasure,
  legacy?: SquareLegacyRowInput,
): SquareCellLayout[] {
  if (squareLook(style).rowStyle === "legacy") return layoutLegacyRowCells(rowsByHouse, cusps, frame, metrics, style, minutes, measure, legacy);
  const { x0, y0, S } = frame;
  const a = S / 4;
  const look = squareLook(style);
  const line = look.cuspPlacement === "line";
  // The ladder table is built whole; fine steps, room "steps" and dignity markers (their pixel floors follow S) build only the entries a chart needs.
  const lazy = look.fit === "table" && (look.scaleSteps === "fine" || stepsRoom(style) || look.dignityMarks);
  const table = look.fit === "table" && !lazy ? squareFitTableFor(metrics, style, minutes) : null;
  const styleKey = lazy ? JSON.stringify([metrics, style, minutes]) : "";
  const steps = stepsRoom(style);
  const stepped = line ? squareSteppedBand(metrics, style, minutes) : null;
  // Room "steps": the whole cell, clear of the steps' worst-case boxes; "band": the cell less a strip along the cusp leg.
  const band = steps ? null : stepped;
  const obstacles = steps ? worstStepBoxes(metrics, style, minutes).map((list) => list.map((r) => ({ x: x0 + r.x * S, y: y0 + r.y * S, w: r.w * S, h: r.h * S }))) : null;
  const margin = style.cellMarginShare * S;
  const sized = SQUARE_CELLS.map((cell, i) => {
    const rows = rowsByHouse[i] ?? [];
    const mark = rows.some((r) => r.mark);
    const hyp = squareStrokeWidth(cell.strokes.hyp, style, S);
    const cuspLeg = squareCuspLeg(cell.house);
    const otherLeg = squareStrokeWidth(cell.strokes.legs[1 - cuspLeg], style, S);
    const leg = band ? otherLeg : Math.max(squareStrokeWidth(cell.strokes.legs[0], style, S), squareStrokeWidth(cell.strokes.legs[1], style, S));
    // The room in a-units of height: the cell, or the cell less the stepped cusp's band.
    const cut = band ? band.cut * S : 0;
    const roomH = a - cut / Math.SQRT2;
    // Does this house's block fit at `scale` (room "steps": a clear place exists; "band": the 1-D room rule)?
    const fitsHere = (columns: 1 | 2, scale: number, w: SquareMeasuredWidths | undefined) => {
      const opts = { minutes, mark, heading: !line, widths: w };
      if (!steps) return blockFits(rows.length, columns, scale * style.degreeShare, cell.orientation, { h: roomH / S, hyp: hyp / S, leg: leg / S }, style.cellMarginShare, metrics, style, opts);
      const { along, depth } = blockExtent(squareBlockMetrics(rows.length, columns, scale * style.degreeShare, metrics, style, opts), cell.orientation);
      // Never smaller than room "band": a block beside the strip is clear of the steps too.
      return placeInCellS(cell, along, depth, metrics, style, minutes) != null
        || blockFits(rows.length, columns, scale * style.degreeShare, cell.orientation, { h: (a - stepped!.cut * S / Math.SQRT2) / S, hyp: hyp / S, leg: otherLeg / S }, style.cellMarginShare, metrics, style, opts);
    };
    let fit: SquareFitEntry;
    let widths: SquareMeasuredWidths | undefined;
    if (look.fit === "off") fit = { scale: 1, columns: 1 };
    else if (look.fit === "one") {
      const key = JSON.stringify([
        rows.map((r) => [r.glyph, r.glyphFace, r.mark, r.deg, r.min]), line ? null : [cusps[i]?.deg, cusps[i]?.min],
        // Room "steps" differs house by house (the steps' places), so the house is part of the key.
        cell.orientation, steps ? cell.house : 0, roomH / S, hyp / S, leg / S, metrics, style, minutes, Boolean(measure),
      ]);
      let hit = oneSizeMemo.get(key);
      if (!hit) {
        const w = measure ? measuredWidths(rows, line ? null : cusps[i] ?? null, measure, metrics, style) : undefined;
        hit = {
          widths: w,
          fit: steps || look.scaleSteps === "fine"
            ? fineEntry(rows.length, (columns, scale) => fitsHere(columns, scale, w))
            : squareOneSizeEntry(rows.length, cell.orientation, { h: roomH / S, hyp: hyp / S, leg: leg / S }, metrics, style, { minutes, mark, heading: !line, widths: w }),
        };
        if (oneSizeMemo.size > 96) oneSizeMemo.clear();
        oneSizeMemo.set(key, hit);
      }
      fit = hit.fit;
      widths = hit.widths;
    } else fit = lazy ? lazyFitEntry(rows.length, cell.orientation, metrics, style, minutes, styleKey) : fitFor(table!, rows.length, cell.orientation, metrics, style, minutes);
    return { cell, i, rows, mark, hyp, cuspLeg, leg, cut, roomH, fit, widths, fitsHere };
  });
  // "One for the figure": every house at the most crowded house's scale; one column where it fits there.
  if (look.bodySize === "figure" && look.fit !== "off") {
    const crowded = sized.filter((entry) => entry.rows.length);
    const scale = crowded.length ? Math.min(...crowded.map((entry) => entry.fit.scale)) : 1;
    for (const entry of sized) {
      if (entry.fit.scale === scale) continue;
      const one = entry.fitsHere(1, scale, entry.widths);
      entry.fit = { scale, columns: one ? 1 : entry.fit.columns };
    }
  }
  // "Capped": every house (an empty one's heading cusp too, as "figure") at the figure's one full scale; only a house that cannot fit there keeps its own, smaller one.
  if (look.bodySize === "capped" && look.fit !== "off") {
    const cap = squareCappedScale(metrics, style, minutes, styleKey || undefined);
    for (const entry of sized) {
      if (entry.fit.scale <= cap) continue;
      const one = entry.fitsHere(1, cap, entry.widths);
      entry.fit = { scale: cap, columns: one ? 1 : entry.fit.columns };
    }
  }
  return sized.map(({ cell, i, rows, mark, hyp, cuspLeg, leg, cut, roomH, fit, widths }) => {
    const block = squareBlockMetrics(rows.length, fit.columns, fit.scale * style.degreeShare * S, metrics, style, {
      unitPx: 1,
      minutes, mark, heading: !line, widths,
    });
    const wide = cell.orientation === "wide";
    const along = wide ? block.w : block.h;
    const depth = wide ? block.h : block.w;
    // The table guarantees a fit for worst-case rows; the depth floor keeps
    // the block against the hypotenuse if a face is wider than measured.
    // Room "steps": the clear place nearest the centroid, on the cell's own axis when it is free.
    const place = obstacles
      ? squarePlaceBlock([x0 + cell.mid[0] * a, y0 + cell.mid[1] * a], cell.normal, a, along, depth, margin, hyp, leg, obstacles[i])
      : null;
    // Room "steps" with no clear place found: the strip's placement (clear of the steps as well).
    const strip = obstacles && !place ? stepped!.cut * S : null;
    const roomCut = strip ?? cut;
    const t = place ? place.t : strip != null
      ? squareBlockDepth(a - strip / Math.SQRT2, along, depth, margin, hyp, squareStrokeWidth(cell.strokes.legs[1 - cuspLeg], style, S)) ?? margin + hyp / 2
      : squareBlockDepth(roomH, along, depth, margin, hyp, leg) ?? margin + hyp / 2;
    // The room's hypotenuse midpoint: the cell's, or (stepped cusps) moved
    // away from the cusp leg by half the band along the hypotenuse.
    let mid: Pt = [x0 + cell.mid[0] * a, y0 + cell.mid[1] * a];
    if (band || strip != null) {
      const cut = roomCut;
      const apex: Pt = [x0 + cell.apex[0] * a, y0 + cell.apex[1] * a];
      const P = (p: Pt): Pt => [x0 + p[0] * a, y0 + p[1] * a];
      const uOther = vunit(vsub(P(cell.ends[1 - cuspLeg]), apex));
      const uCusp = vunit(vsub(P(cell.ends[cuspLeg]), apex));
      const apex2 = vadd(apex, vmul(uOther, cut));
      const end2 = vadd(apex2, vmul(uCusp, Math.SQRT2 * a - cut));
      mid = vmul(vadd(end2, P(cell.ends[1 - cuspLeg])), 0.5);
    }
    if (place) mid = vadd(mid, vmul([-cell.normal[1], cell.normal[0]], place.x));
    const cx = mid[0] + cell.normal[0] * (t + depth / 2);
    const cy = mid[1] + cell.normal[1] * (t + depth / 2);
    const box = { x: cx - block.w / 2, y: cy - block.h / 2, w: block.w, h: block.h };
    const glyphCol = block.glyphW + block.markW + block.glyphGap;
    const lineBox = (x: number, w: number, baseline: number, type: { asc: number; desc: number }): SquareRect => ({ x, y: baseline - type.asc, w, h: type.asc + type.desc });
    let cusp: SquareCellLayout["cusp"];
    let rowTop: number;
    if (block.cusp) {
      const heading = block.cusp;
      const first = box.y + heading.asc;
      const headingX = box.x + (!rows.length ? 0 : fit.columns === 2 ? (block.w - heading.posW) / 2 : heading.posW <= block.posW ? glyphCol : Math.max(0, block.w - heading.posW));
      cusp = {
        row: cusps[i], placement: "heading", size: { d: heading.d, g: heading.g, sg: heading.sg, mn: heading.mn },
        ...placePosition(heading, headingX, first), box: lineBox(headingX, heading.posW, first, heading),
      };
      rowTop = first + block.cuspGap + (block.lead * (1 + look.cuspScale)) / 2;
    } else {
      cusp = placeSteppedCusp(cell, cusps[i], frame, metrics, style, minutes, stepped!.off, measure);
      rowTop = box.y + block.asc;
    }
    const placed: SquarePlacedRow[] = rows.map((row, k) => {
      const column = Math.floor(k / block.perCol);
      const x = box.x + column * (block.colW + block.colGap);
      const baseline = rowTop + (k % block.perCol) * block.lead;
      return {
        row,
        glyphCenter: x + block.glyphW / 2,
        markLeft: x + block.glyphW,
        markBaseline: baseline + metrics.glyphDesc * block.g,
        ...placePosition(block, x + glyphCol, baseline),
        box: lineBox(x, block.colW, baseline, block),
      };
    });
    return { house: cell.house, orientation: cell.orientation, fit, block, box, cusp, rows: placed };
  });
}

// ---------------------------------------------------------------- legacy rows

/** What the old square's row needs beyond the layout: faces (run fonts), sign variant, the chart's minor-dignity markers. */
export type SquareLegacyRowInput = { fonts?: { ui: string; symbols: string }; variant?: 1 | 2; decorate?: SquareLegacyDecorate };

/**
 * Row style "legacy": a house's scales, the old square's full size first. A
 * house whose stack does not fit takes the largest step that fits, so a
 * figure has only these sizes; the last holds whatever the count.
 */
export const SQUARE_LEGACY_ROW_STEPS: readonly number[] = [1, 0.85, 0.72, 0.6, 0.5, 0.42, 0.35, 0.3];
/** Frame side (px) at which every house's step is decided; the step then holds at every pane size. */
export const SQUARE_STEP_REFERENCE_S = 800;

/** Px advances from the type metrics, when the caller does not measure (tests, no canvas). */
function metricsLegacyMeasure(metrics: SquareTypeMetrics): SquareLegacyMeasure {
  return (text, face, size) => {
    if (face === "symbols") return Array.from(text).length * metrics.glyph * size;
    let em = 0;
    for (const ch of text) em += /[0-9]/.test(ch) ? metrics.digit : ch === "°" ? metrics.degree : ch === "'" || ch === "′" ? metrics.prime : ch === " " ? 0.3 : metrics.markText / 2;
    return em * size;
  };
}

/**
 * Row style "legacy": the new figure's cells (lines, stepped cusps as the
 * cusp placement sets them) with the old square's rows, left-aligned in one
 * column per house. Full size is the old square's share of the frame
 * (unrounded, so a house's step never depends on the pane size) for every
 * house, whatever the chart. Each house is fitted on its own actual rows
 * (their measured widths and markers) against its triangle and its cusp's
 * own step boxes, by the margin: the first of `SQUARE_LEGACY_ROW_STEPS` at
 * which a clear place exists (`squarePlaceBlock`, the centroid when free).
 * No house reads another.
 */
function layoutLegacyRowCells(
  rowsByHouse: readonly SquareRow[][], cusps: readonly SquareCuspRow[], frame: SquareFrame, metrics: SquareTypeMetrics,
  style: SquareFigureStyle, minutes: boolean, measure: SquareMeasure | undefined, legacy: SquareLegacyRowInput | undefined,
  /** Each house's step, decided at the reference frame; omitted: decide them there first. */
  steps?: readonly number[],
): SquareCellLayout[] {
  const { x0, y0, S } = frame;
  // Steps come from the reference frame, so a house's size is a share of S that its own rows alone set:
  // never another house, never the pane (whole-px marker sizes and floors made fits flip with S).
  const decided = steps ?? (S === SQUARE_STEP_REFERENCE_S ? undefined
    : layoutLegacyRowCells(rowsByHouse, cusps, { x0: 0, y0: 0, S: SQUARE_STEP_REFERENCE_S }, metrics, style, minutes, measure, legacy)
      .map((c) => c.fit.scale));
  const a = S / 4;
  const look = squareLook(style);
  const line = look.cuspPlacement === "line";
  const fonts = legacy?.fonts ?? { ui: "sans-serif", symbols: "sans-serif" };
  const variant = legacy?.variant ?? 1;
  const px: SquareLegacyMeasure = measure ? (text, face, size) => measure(text, face) * size : metricsLegacyMeasure(metrics);
  const off = line ? squareSteppedBand(metrics, style, minutes).off : 0;
  const margin = style.cellMarginShare * S;
  const heading = line ? null : positionType(look.cuspScale * style.degreeShare * S, metrics, style, minutes, undefined, false);
  const headingH = heading ? heading.asc + heading.desc : 0;
  return SQUARE_CELLS.map((cell, i) => {
    const rows = rowsByHouse[i] ?? [];
    const hyp = squareStrokeWidth(cell.strokes.hyp, style, S);
    const leg = Math.max(squareStrokeWidth(cell.strokes.legs[0], style, S), squareStrokeWidth(cell.strokes.legs[1], style, S));
    const stepped = line ? placeSteppedCusp(cell, cusps[i], frame, metrics, style, minutes, off, measure) : null;
    const obstacles = stepped?.steps ?? [];
    const mid: Pt = [x0 + cell.mid[0] * a, y0 + cell.mid[1] * a];
    // The stack with its glyphs' left at x and the heading's (or first row's) top at y.
    const stack = (scale: number, x: number, y: number) => {
      const type = squareFigureRowType(S, scale);
      const top = y + headingH;
      const placed = rows.map((row, k) => squareLegacyRow(row, x, top + k * type.fontSize, type, fonts, variant, px, legacy?.decorate));
      const boxes = [...placed.map((p) => p.ink), ...(heading ? [{ x, y, w: heading.posW, h: headingH }] : [])];
      const bx = Math.min(x, ...boxes.map((b) => b.x)), by = Math.min(y, ...boxes.map((b) => b.y));
      const union = { x: bx, y: by, w: Math.max(x, ...boxes.map((b) => b.x + b.w)) - bx, h: Math.max(y, ...boxes.map((b) => b.y + b.h)) - by };
      return { type, placed, union };
    };
    const wide = cell.orientation === "wide";
    const placeAt = (scale: number) => {
      const { union } = stack(scale, 0, 0);
      const along = wide ? union.w : union.h;
      const depth = wide ? union.h : union.w;
      const place = squarePlaceBlock(mid, cell.normal, a, along, depth, margin, hyp, leg, obstacles);
      return place ? { scale, union, place, depth } : null;
    };
    const last = SQUARE_LEGACY_ROW_STEPS[SQUARE_LEGACY_ROW_STEPS.length - 1];
    const forced = decided?.[i];
    let chosen = null as ReturnType<typeof placeAt>;
    for (const scale of forced !== undefined ? [forced] : rows.length ? SQUARE_LEGACY_ROW_STEPS : [1]) if ((chosen = placeAt(scale))) break;
    if (!chosen) {
      // Nothing clear at this step (past the last, or a sub-px difference from the reference): on the axis against the hypotenuse.
      const scale = forced ?? last;
      const { union } = stack(scale, 0, 0);
      chosen = { scale, union, place: { x: 0, t: margin + hyp / 2 }, depth: wide ? union.h : union.w };
    }
    const { scale, union, place, depth } = chosen;
    const tangent: Pt = [-cell.normal[1], cell.normal[0]];
    const centre = vadd(vadd(mid, vmul(tangent, place.x)), vmul(cell.normal, place.t + depth / 2));
    const box = { x: centre[0] - union.w / 2, y: centre[1] - union.h / 2, w: union.w, h: union.h };
    const final = stack(scale, box.x - union.x, box.y - union.y);
    const sx = box.x - union.x, sy = box.y - union.y;
    const fit: SquareFitEntry = { scale, columns: 1 };
    const t = final.type;
    let cusp: SquareCellLayout["cusp"];
    if (stepped) cusp = stepped;
    else {
      const baseline = sy + heading!.asc;
      cusp = {
        row: cusps[i], placement: "heading", size: { d: heading!.d, g: heading!.g, sg: heading!.sg, mn: heading!.mn },
        ...placePosition(heading!, sx, baseline), box: { x: sx, y: sy, w: heading!.posW, h: headingH },
      };
    }
    const placed: SquarePlacedRow[] = final.placed.map((p, k) => {
      const row = rows[k];
      const [deg, sign, min] = p.runs.slice(-3);
      const mark = row.mark ? p.runs[1] : undefined;
      const glyphW = px(row.glyph, row.glyphFace === "symbol" ? "symbols" : "ui", t.smallSymbolSize);
      return {
        row,
        glyphCenter: p.box.x + glyphW / 2,
        markLeft: mark?.x ?? p.box.x + glyphW,
        markBaseline: mark?.y ?? p.box.y,
        degRight: sign.x, signCenter: sign.x + px(sign.text, "symbols", t.smallSymbolSize) / 2, minLeft: min.x,
        baseline: deg.y, minBaseline: min.y,
        box: p.ink,
        legacy: { runs: p.runs, dignity: p.dignity },
      };
    });
    // The block's metrics at the row's degree size (the old row has no tabular columns; nothing paints from them).
    const block = squareBlockMetrics(rows.length, 1, t.smallTextSize, metrics, style, { minutes, mark: rows.some((r) => r.mark), heading: false, unitPx: 1 });
    return { house: cell.house, orientation: cell.orientation, fit, block, box, cusp, rows: placed };
  });
}

/** A body row's ink: its payload colour, else the wheel's role for its kind. */
export function squareBodyInk(row: SquareRow, palette: WheelRenderPalette): string {
  if (row.color) return row.color;
  return row.source.kind === "planet" ? palette.positions : row.source.kind === "vertex" ? palette.peregrin : palette.fortune;
}

/** Least clearance (px) of a box from a cell's three lines, half strokes included; negative when it crosses one. */
export function squareCellClearance(cell: SquareCellGeometry, frame: SquareFrame, style: SquareFigureStyle, box: SquareRect): number {
  const a = frame.S / 4;
  const P = (p: Pt): Pt => [frame.x0 + p[0] * a, frame.y0 + p[1] * a];
  const v = [P(cell.apex), P(cell.ends[0]), P(cell.ends[1])];
  const weights = [cell.strokes.legs[0], cell.strokes.hyp, cell.strokes.legs[1]];
  const centroid: Pt = [(v[0][0] + v[1][0] + v[2][0]) / 3, (v[0][1] + v[1][1] + v[2][1]) / 3];
  const corners: Pt[] = [[box.x, box.y], [box.x + box.w, box.y], [box.x, box.y + box.h], [box.x + box.w, box.y + box.h]];
  let best = Infinity;
  for (let k = 0; k < 3; k++) {
    const p = v[k], q = v[(k + 1) % 3];
    const len = Math.hypot(q[0] - p[0], q[1] - p[1]);
    let nx = -(q[1] - p[1]) / len, ny = (q[0] - p[0]) / len;
    if (nx * (centroid[0] - p[0]) + ny * (centroid[1] - p[1]) < 0) { nx = -nx; ny = -ny; }
    const half = squareStrokeWidth(weights[k], style, frame.S) / 2;
    for (const c of corners) best = Math.min(best, nx * (c[0] - p[0]) + ny * (c[1] - p[1]) - half);
  }
  return best;
}
