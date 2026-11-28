// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { signGlyph } from "./glyphs";
import type { SquareRect, SquareRow } from "./square-figure";

/**
 * One body row of the old square (wx squarechart.py, ported in
 * square-figure-legacy.ts): glyph, motion mark, degree, sign and minutes,
 * every run on a top baseline, all in the body's ink. Shared by the Legacy
 * drawing and the new figure's legacy row style, so the row is painted from
 * one path. Sizes are px (`squareLegacyType`, or a step of it).
 */

export type SquareLegacyInk =
  | { role: "texts" }
  | { role: "positions" }
  | { role: "sign"; sign: number }
  | { role: "body"; row: SquareRow };

export type SquareLegacyRun = { text: string; x: number; y: number; font: string; ink: SquareLegacyInk };

export type SquareLegacyDignity = {
  row: SquareRow;
  glyph: { x: number; y: number; w: number; h: number };
  size: number;
  motion?: { x: number; y: number; w: number; h: number };
};

/** The old square's type sizes in px (`fontSize` is also the row pitch). */
export type SquareLegacyRowType = { fontSize: number; smallSymbolSize: number; smallTextSize: number; smallerTextSize: number };

// The old square-render-style tokens (all at their globals.css values).
/** The old frame: side 2r with r = 0.9 × canvas side / 2, so canvas side = S / 0.9. */
export const SQUARE_LEGACY_RADIUS_SCALE = 0.9;
const SYMBOL_FONT_DIVISOR = 16;
const SYMBOL_FONT_MIN = 8;
const SMALL_SYMBOL_FONT_DIVISOR = 18;
const SMALL_SYMBOL_FONT_MIN = 6;
const TEXT_FONT_MIN = 6;
const SMALL_TEXT_SCALE = 0.75;
const SMALLER_TEXT_SCALE = 0.5;
const SPACE_FONT_DIVISOR = 5;

/** The old type sizes from the canvas radius (rounded as it rounded them). */
export function squareLegacyType(maxRadius: number) {
  const symbolSize = Math.max(SYMBOL_FONT_MIN, maxRadius / SYMBOL_FONT_DIVISOR);
  const smallSymbol = Math.max(SMALL_SYMBOL_FONT_MIN, maxRadius / SMALL_SYMBOL_FONT_DIVISOR);
  const fontSize = Math.max(TEXT_FONT_MIN, Math.round(symbolSize));
  const space = fontSize / SPACE_FONT_DIVISOR;
  return {
    fontSize,
    smallSymbolSize: Math.max(TEXT_FONT_MIN, Math.round(smallSymbol)),
    smallTextSize: Math.max(TEXT_FONT_MIN, Math.round(SMALL_TEXT_SCALE * fontSize)),
    smallerTextSize: Math.max(TEXT_FONT_MIN, Math.round(SMALLER_TEXT_SCALE * fontSize)),
    lineHeight: space + fontSize + space,
  };
}

/** The old row's sizes for a frame of side S (the Legacy drawing's at the same frame), × `scale`. */
export function squareLegacyRowType(S: number, scale = 1): SquareLegacyRowType {
  const t = squareLegacyType(S / SQUARE_LEGACY_RADIUS_SCALE / 2);
  return { fontSize: t.fontSize * scale, smallSymbolSize: t.smallSymbolSize * scale, smallTextSize: t.smallTextSize * scale, smallerTextSize: t.smallerTextSize * scale };
}

/**
 * The new figure's rows: the old square's ratios to the frame, unrounded, × `scale`.
 * Proportional to S, so whether a house fits (and so its step) never depends on the
 * pane size: rounding to whole px moved the share by ±3 % and flipped houses
 * between steps, a smaller frame then drawing larger rows than a bigger one.
 */
export function squareFigureRowType(S: number, scale = 1): SquareLegacyRowType {
  const maxRadius = S / SQUARE_LEGACY_RADIUS_SCALE / 2;
  const fontSize = Math.max(TEXT_FONT_MIN, maxRadius / SYMBOL_FONT_DIVISOR);
  return {
    fontSize: fontSize * scale,
    smallSymbolSize: Math.max(TEXT_FONT_MIN, maxRadius / SMALL_SYMBOL_FONT_DIVISOR) * scale,
    smallTextSize: Math.max(TEXT_FONT_MIN, SMALL_TEXT_SCALE * fontSize) * scale,
    smallerTextSize: Math.max(TEXT_FONT_MIN, SMALLER_TEXT_SCALE * fontSize) * scale,
  };
}

/** Text advance in px of `face` at `size` px. */
export type SquareLegacyMeasure = (text: string, face: "ui" | "symbols", size: number) => number;

/** Minor-dignity markers of a row: the glyph's ink box and the markers' union, or nothing when none are shown. */
export type SquareLegacyDecorate = (
  row: SquareRow, x: number, y: number, type: SquareLegacyRowType, motion: SquareLegacyDignity["motion"],
) => { glyph: SquareLegacyDignity["glyph"]; bounds: SquareRect } | undefined;

/** Motion mark's top below the row's top, × font size (the old MOTION_BASELINE_SCALE). */
export const SQUARE_LEGACY_MOTION_DROP = 0.5;

export type SquareLegacyRowPlan = {
  runs: SquareLegacyRun[];
  dignity?: SquareLegacyDignity;
  /** The old hover box: glyph left to the minutes' right, one pitch tall from the row's top. */
  box: SquareRect;
  /** `box` with the minor-dignity markers' bounds. */
  ink: SquareRect;
};

/** A body row whose glyph's left and top are (x, y), as the old square laid it out. */
export function squareLegacyRow(
  row: SquareRow, x: number, y: number, type: SquareLegacyRowType, fonts: { ui: string; symbols: string },
  variant: 1 | 2, measure: SquareLegacyMeasure, decorate?: SquareLegacyDecorate,
): SquareLegacyRowPlan {
  const { fontSize, smallSymbolSize, smallTextSize, smallerTextSize } = type;
  const font = (face: "ui" | "symbols", size: number) => `${size}px ${face === "ui" ? fonts.ui : fonts.symbols}`;
  const ink: SquareLegacyInk = { role: "body", row };
  const runs: SquareLegacyRun[] = [];
  const run = (text: string, rx: number, ry: number, face: "ui" | "symbols", size: number) => runs.push({ text, x: rx, y: ry, font: font(face, size), ink });
  // The glyph slot: an "F" of the symbol face, an "R" of the smallest text and a space.
  const wpl = measure("F", "symbols", smallSymbolSize);
  const wr = measure("R", "ui", smallerTextSize);
  const wsp = measure(" ", "ui", smallTextSize);
  const glyphFace = row.glyphFace === "symbol" ? "symbols" : "ui";
  const wpl2 = measure(row.glyph, glyphFace, smallSymbolSize);
  const txtdeg = `${row.deg.padStart(2, "0")}°`;
  const txtmin = `${row.min.padStart(2, "0")}'`;
  const sign = signGlyph(row.sign, variant);
  const wdeg = measure(txtdeg, "ui", smallTextSize);
  const wsg = measure(sign, "symbols", smallSymbolSize);
  run(row.glyph, x, y, glyphFace, smallSymbolSize);
  const motion = row.mark
    ? { x: x + wpl2, y: y + fontSize * SQUARE_LEGACY_MOTION_DROP, w: measure(row.mark, "ui", smallerTextSize), h: fontSize * 0.5 }
    : undefined;
  if (row.mark) run(row.mark, motion!.x, motion!.y, "ui", smallerTextSize);
  // Minor-dignity marks after the glyph push the position right.
  let outlineRight = 0;
  let dignity: SquareLegacyDignity | undefined;
  let marks: SquareRect | undefined;
  if (decorate && row.source.kind === "planet" && row.glyphFace === "symbol" && row.source.planet.minorDignityCount) {
    const decoration = decorate(row, x, y, type, motion);
    if (decoration) {
      dignity = { row, glyph: decoration.glyph, size: fontSize, motion };
      marks = decoration.bounds;
      outlineRight = decoration.bounds.x + decoration.bounds.w + wsp;
    }
  }
  const positionX = Math.max(x + wpl + wr + wsp, outlineRight);
  run(txtdeg, positionX, y, "ui", smallTextSize);
  run(sign, positionX + wdeg, y, "symbols", smallSymbolSize);
  run(txtmin, positionX + wdeg + wsp + wsg, y, "ui", smallerTextSize);
  const right = positionX + wdeg + wsp + wsg + measure(txtmin, "ui", smallerTextSize);
  const box = { x, y, w: right - x, h: fontSize };
  let inkBox = box;
  if (marks) {
    const x0 = Math.min(box.x, marks.x), y0 = Math.min(box.y, marks.y);
    inkBox = { x: x0, y: y0, w: Math.max(box.x + box.w, marks.x + marks.w) - x0, h: Math.max(box.y + box.h, marks.y + marks.h) - y0 };
  }
  return { runs, dignity, box, ink: inkBox };
}
