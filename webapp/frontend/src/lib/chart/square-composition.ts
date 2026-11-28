// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { moonRowHeight, type DashboardLayout, type DashRect } from "./dashboard-layout";
import { squareNumeralBands, type SquareFrame } from "./square-figure";
import { squareLook, type SquareFigureStyle } from "./square-figure-render-style";
import { solveSquareTiles } from "./square-tiles";
import type { ChartDashboardModules } from "./types";

/**
 * The square figure's composition "Four corners" (decided 2026-11-25; the dev
 * panel's Layout "Tiles" hands the dashboard to square-tiles.ts instead). The figure's centre sits on the
 * centre of the free area below the title-bar band, with equal wings left and
 * right and one gutter between neighbours. Left wing: the Moon list hanging
 * from the frame's top line (its heading above the line, the heading rule on
 * it) and the aspect grid with its bottom on the frame's bottom line. Right
 * wing: the signals list hanging from the top line the same way and the
 * declination strip below, its bottom on the frame's bottom line. Tall panes
 * stack the modules under the figure.
 *
 * S is the largest side that fits, from stable inputs only (pane size, the
 * modules shown, the numeral bands); no measured text feeds back into it. The
 * wide and the tall arrangement each give an S; the larger wins (ties: wide),
 * so S follows the pane continuously. Pure.
 */

export type SquareCompositionInput = {
  width: number;
  height: number;
  /** Bottom of the title-bar band (0 when none reaches into the pane). */
  top: number;
  /** Tiles: the pane inset (px) round the plate and inside it, the round wheel's edge inset; default 16. */
  inset?: number;
  style: SquareFigureStyle;
  /** null: the figure alone (dashboard off, or the phone layout). */
  dashboard: {
    modules: ChartDashboardModules;
    /** Aspect grid rows. */
    bodies: number;
    /** Moon list value rows. */
    moonRows: number;
    mirrored: boolean;
    /** Module text ascent / text size (heading rule placement only). */
    textAscent: number;
    /** Declination strip width for glyph size `g` (its widest label; placement only). */
    stripWidth: (g: number) => number;
    /** The dashboard's "declination horizontal" setting (Tiles: the bar wherever the strip would go). */
    declinationHorizontal?: boolean;
  } | null;
};

export type SquareSignalsBox = { x: number; w: number; ruleY: number; text: number };

export type SquareComposition = {
  arrangement: "alone" | "wide" | "tall";
  frame: SquareFrame;
  /** Dashboard modules in the app's layout type (painted by `paintDashboard`). */
  layout: DashboardLayout | null;
  signals: SquareSignalsBox | null;
  /** Line widths per module role ("Match figure"). */
  widths: SquareModuleWidths | null;
  /** Tiles: the plate rule's rectangle (px), the pane less its inset; absent: none. */
  plate?: { x: number; y: number; w: number; h: number } | null;
};

export type SquareModuleWidths = {
  grid: { rule: number; frame: number };
  scale: { rule: number; frame: number };
  moon: { rule: number; frame: number };
  signals: number;
};

/** Space a list heading takes above its rule, in units of the module text. */
const HEADING_ABOVE = 1.85;
/** Rows the tall arrangement reserves for the signals list (header pair and signals). */
const SIGNAL_ROWS = 6;
/** Declination bar height in glyphs (tall arrangement). */
const BAR_GLYPHS = 4;

/** A list's first baseline when its heading rule lies on `ruleY` (dashboard-paint `moonListPlan`). */
export function squareListFirstBaseline(ruleY: number, text: number, ascent: number): number {
  return ruleY + 0.75 * moonRowHeight(text) + (ascent * text) / 2;
}

/** A list's height below its rule, in units of its text, for `rows` rows. */
const listDepth = (rows: number) => (0.75 * 1.6 + (rows - 1) * 1.6 + 0.3);

const px = (v: number) => Math.round(v);

function moduleWidths(style: SquareFigureStyle, S: number): SquareModuleWidths {
  const frame = style.frameStrokeShare * S;
  const mid = style.midStrokeShare * S;
  const diagonal = style.diagonalStrokeShare * S;
  return { grid: { rule: diagonal, frame: mid }, scale: { rule: diagonal, frame: mid }, moon: { rule: frame, frame }, signals: frame };
}

function solveAlone(input: SquareCompositionInput): SquareComposition {
  const { width: W, height: H, top, style } = input;
  const bands = squareNumeralBands(style);
  const free = Math.max(0, H - top);
  const S = Math.max(0, Math.min(W / (1 + 2 * (bands.side + style.edgeShare)), free / (1 + 2 * (bands.top + style.edgeShare))));
  const side = px(S);
  return {
    arrangement: "alone",
    frame: { x0: px(W / 2 - side / 2), y0: px(top + free / 2 - side / 2), S: side },
    layout: null, signals: null, widths: null,
  };
}

type Dash = NonNullable<SquareCompositionInput["dashboard"]>;

function wideSide(input: SquareCompositionInput): number {
  const { width: W, height: H, top, style } = input;
  const bands = squareNumeralBands(style);
  const hR = 1 + 2 * Math.max(bands.top, HEADING_ABOVE * style.moduleTextShare) + 2 * style.edgeShare;
  const wR = 1 + 2 * (style.gutterShare + style.wingShare + style.edgeShare);
  return Math.max(0, Math.min(W / wR, (H - top) / hR));
}

function tallRatios(style: SquareFigureStyle, dash: Dash) {
  const bands = squareNumeralBands(style);
  const t = style.moduleTextShare;
  const row = Math.max(
    dash.modules.aspectGrid ? style.gridShare : 0,
    dash.modules.moon ? listDepth(dash.moonRows) * t : 0,
    listDepth(SIGNAL_ROWS) * t,
  );
  const bar = dash.modules.declination ? style.gutterShare + BAR_GLYPHS * style.scaleGlyphScale * t : 0;
  return {
    bands,
    lead: style.edgeShare + bands.top,
    height: style.edgeShare + bands.top + 1 + bands.top + style.gutterShare + HEADING_ABOVE * t + row + bar + style.edgeShare,
    width: 1 + 2 * bands.side + 2 * style.edgeShare,
  };
}

function tallSide(input: SquareCompositionInput, dash: Dash): number {
  const r = tallRatios(input.style, dash);
  return Math.max(0, Math.min(input.width / r.width, (input.height - input.top) / r.height));
}

function solveWide(input: SquareCompositionInput, dash: Dash, S0: number): SquareComposition {
  const { width: W, height: H, top, style } = input;
  const S = px(S0);
  const x0 = px(W / 2 - S / 2);
  const y0 = px(top + (H - top) / 2 - S / 2);
  const g = style.gutterShare * S;
  const wing = style.wingShare * S;
  const text = style.moduleTextShare * S;
  const glyph = style.scaleGlyphScale * text;
  const X1 = x0 + S;
  const Y1 = y0 + S;
  const leftX = x0 - g - wing;
  const n = Math.max(1, dash.bodies);
  const row = moonRowHeight(text);
  const moonBottom = squareListFirstBaseline(y0, text, dash.textAscent) + row * (dash.moonRows - 1);
  const stripH = style.stripShare * S;
  const stripW = dash.stripWidth(glyph);
  const layout: DashboardLayout = {
    cell: wing / n, gap: g, glyph, text,
    grid: dash.modules.aspectGrid ? { left: leftX, bottom: Y1, size: wing } : null,
    scale: dash.modules.declination
      ? { kind: "strip", rect: { x: X1 + g + wing / 2 - stripW / 2, y: Y1 - stripH, w: stripW, h: stripH } }
      : null,
    moon: dash.modules.moon ? { x: leftX, y: y0, w: wing, h: moonBottom - y0 } : null,
    wheel: null,
  };
  return {
    arrangement: "wide",
    frame: { x0, y0, S },
    layout,
    signals: { x: X1 + g, w: wing, ruleY: y0, text },
    widths: moduleWidths(style, S),
  };
}

function solveTall(input: SquareCompositionInput, dash: Dash, S0: number): SquareComposition {
  const { width: W, height: H, top, style } = input;
  const r = tallRatios(style, dash);
  const S = px(S0);
  const x0 = px(W / 2 - S / 2);
  const y0 = px(top + (H - top - r.height * S) / 2 + r.lead * S);
  const g = style.gutterShare * S;
  const text = style.moduleTextShare * S;
  const glyph = style.scaleGlyphScale * text;
  const X1 = x0 + S;
  const ruleY = y0 + S + r.bands.top * S + g + HEADING_ABOVE * text;
  const gridW = style.gridShare * S;
  const sigW = style.signalsShare * S;
  const moonX = x0 + gridW + g;
  const n = Math.max(1, dash.bodies);
  const row = moonRowHeight(text);
  const moonBottom = squareListFirstBaseline(ruleY, text, dash.textAscent) + row * (dash.moonRows - 1);
  const rowR = Math.max(
    dash.modules.aspectGrid ? style.gridShare : 0,
    dash.modules.moon ? listDepth(dash.moonRows) * style.moduleTextShare : 0,
    listDepth(SIGNAL_ROWS) * style.moduleTextShare,
  );
  const layout: DashboardLayout = {
    cell: gridW / n, gap: g, glyph, text,
    grid: dash.modules.aspectGrid ? { left: x0, bottom: ruleY + gridW, size: gridW } : null,
    scale: dash.modules.declination
      ? { kind: dash.mirrored ? "folded-bar" : "bar", rect: { x: x0, y: ruleY + rowR * S + g, w: S, h: BAR_GLYPHS * glyph } }
      : null,
    moon: dash.modules.moon ? { x: moonX, y: ruleY, w: X1 - sigW - g - moonX, h: moonBottom - ruleY } : null,
    wheel: null,
  };
  return {
    arrangement: "tall",
    frame: { x0, y0, S },
    layout,
    signals: { x: X1 - sigW, w: sigW, ruleY, text },
    widths: moduleWidths(style, S),
  };
}

/** One arithmetic solve (no text measured); cheap enough to run on every paint. */
export function solveSquareComposition(input: SquareCompositionInput): SquareComposition {
  const dash = input.dashboard;
  if (!dash) return solveAlone(input);
  // Dev panel "Layout": Tiles (on trial, square-tiles.ts) or the decided Four corners.
  const look = squareLook(input.style);
  if (look.layout === "tiles") return solveSquareTiles({ ...input, dashboard: dash }, moduleWidths, squareListFirstBaseline);
  const wide = wideSide(input);
  const tall = tallSide(input, dash);
  return wide >= tall ? solveWide(input, dash, wide) : solveTall(input, dash, tall);
}

/** The figure's frame as a rectangle (for obstacles and hit tests). */
export const squareFrameRect = (frame: SquareFrame): DashRect => ({ x: frame.x0, y: frame.y0, w: frame.S, h: frame.S });
