// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Renderer tokens for the square figure. Every size is a share of the
 * frame side S or a ratio of the degree size, so the figure and its
 * composition scale continuously; nothing switches at a size threshold.
 * Colours are not here: the figure paints with the wheel style's palette.
 */

/** The decided token values (every key has a `--aries-square-*` token). */
export type SquareFigureTokenStyle = {
  /** Stroke widths / S: outer frame; diamond and inner square; corner diagonals. */
  frameStrokeShare: number;
  midStrokeShare: number;
  diagonalStrokeShare: number;
  /** Roman numerals: size / degree size; frame-to-numeral gap / S. */
  numeralScale: number;
  numeralGapShare: number;
  /** Least space from a cell's text to its lines / S (half the strokes come on top). */
  cellMarginShare: number;
  /** Degree text size / S; glyphs, line height and minutes against it. */
  degreeShare: number;
  glyphScale: number;
  rowLineHeight: number;
  /** Extra space under the cusp line, in lines. */
  cuspGapFactor: number;
  minutesScale: number;
  /** Centre: text size / S (independent of the bodies and cusps); chart name / centre size; line height; classic list inset / S. */
  centreShare: number;
  titleScale: number;
  centreLineHeight: number;
  listInsetShare: number;
  /** Four corners composition, shares of S. */
  wingShare: number;
  gutterShare: number;
  moduleTextShare: number;
  /** Declination glyph / module text. */
  scaleGlyphScale: number;
  stripShare: number;
  gridShare: number;
  signalsShare: number;
  edgeShare: number;
};

export type SquareCuspPlacement = "heading" | "line";
export type SquareFitPolicy = "table" | "one" | "off";
/** Body row pitch: the line height alone, or at least the row's tallest ink (glyph, sign, mark) plus a gap. */
export type SquareRowSpacing = "line" | "glyph";
/**
 * Body scale: each house its own, one for the whole figure (the most crowded
 * house's), or "capped": one fixed scale for the figure (three rows' fit, from
 * the style alone), only a house that cannot fit there smaller.
 */
export type SquareBodySize = "house" | "figure" | "capped";
/** Stepped cusps: the bodies keep clear of a strip along the whole cusp line, or only of the steps themselves (the block centred in the whole cell). */
export type SquareCuspRoom = "band" | "steps";
/** Crowded-house scales: the ladder's rungs, or the largest that fits in 0.005 steps. */
export type SquareScaleSteps = "ladder" | "fine";
/**
 * Body rows: the figure's tabular columns, or the old square's row (glyph,
 * degree, sign and minutes tight on one top line, in the body's ink, at the
 * old square's sizes; square-figure-legacy-row.ts), each house fitted on its
 * own rows in a few fixed steps (`SQUARE_LEGACY_ROW_STEPS`).
 */
export type SquareRowStyle = "table" | "legacy";
/** The dashboard around the figure: the decided "Four corners", or "Tiles" on the figure's own grid (on trial; square-tiles.ts). */
export type SquareLayout = "corners" | "tiles";

/**
 * Looks the square figure's dev panel compares (square-figure-tune.ts). They
 * have no token: nothing here is decided. Absent, the figure is the decided
 * one; `SQUARE_FIGURE_LOOK_DEFAULTS` spells those values out.
 */
export type SquareFigureLook = {
  /** Centre day and hour glyphs / centre text size; absent: the decided ratio of the mode (squareCentreGlyphScale). */
  centreGlyphScale?: number;
  /** Sign glyph size / degree size (body rows and cusps); `glyphScale` is the body glyph's. */
  signGlyphScale?: number;
  /** Motion mark (R, S; SR and SD 4/3 of it) size / planet glyph size, as the wheel (0.25). */
  markScale?: number;
  /** Cusp text size / body degree size (both placements). */
  cuspScale?: number;
  /** "heading": the first line of the block; "line": stepped along the cusp line. */
  cuspPlacement?: SquareCuspPlacement;
  /** Stepped cusp: its sign's distance from the line's outer end / S; centre-to-centre step / S. */
  steppedAlong?: number;
  steppedStep?: number;
  /** Crowded houses: the fit table, one size (only an overfull house scales), or no scaling. */
  fit?: SquareFitPolicy;
  numerals?: boolean;
  /** Corner diagonals at the diamond's width. */
  equalInnerLines?: boolean;
  /** Classic list centre: line height / centre size. */
  listLineHeight?: number;
  rowSpacing?: SquareRowSpacing;
  rowStyle?: SquareRowStyle;
  bodySize?: SquareBodySize;
  /** Figure line widths in whole device pixels (at least one), lines on the pixel grid. */
  lineSnap?: boolean;
  cuspRoom?: SquareCuspRoom;
  scaleSteps?: SquareScaleSteps;
  /** Minor-dignity markers' size × the wheel's (✱ 0.45, 𝑭 and △ 0.4 of the glyph's height). */
  dignityMarkScale?: number;
  layout?: SquareLayout;
  /** Tiles: a rule at the corner diagonals' weight, the pane less its inset, round the composition. */
  plate?: boolean;
  /** Set by the figure's plan from the chart's options (not a tune): minor-dignity markers are shown, so rows keep room for them. */
  dignityMarks?: boolean;
  /** Set with `dignityMarks`: the frame side in px, so the markers' pixel floors hold in the fit. */
  pxPerS?: number;
};

/** Every look value with a single default (`centreGlyphScale` has one per centre mode). */
type SquareFigureLookFilled = Required<Omit<SquareFigureLook, "centreGlyphScale" | "pxPerS">>;

/** Default square figure appearance. */
export const SQUARE_FIGURE_LOOK_DEFAULTS: Readonly<SquareFigureLookFilled> = Object.freeze({
  signGlyphScale: 1.13,
  markScale: 0.25,
  cuspScale: 0.78,
  cuspPlacement: "line",
  steppedAlong: 0.165,
  steppedStep: 0.031,
  fit: "table",
  numerals: true,
  equalInnerLines: true,
  listLineHeight: 1.4,
  rowSpacing: "glyph",
  rowStyle: "legacy",
  bodySize: "capped",
  lineSnap: true,
  cuspRoom: "steps",
  scaleSteps: "fine",
  dignityMarks: false,
  dignityMarkScale: 1,
  layout: "tiles",
  plate: true,
});

/** Centre glyph size / centre text size: today's ratio per mode (1.16 title block, 1 classic list) unless tuned. */
export const squareCentreGlyphScale = (style: SquareFigureStyle, mode: "title" | "list"): number =>
  style.centreGlyphScale ?? (mode === "list" ? 1 : 1.16);

/** The look with every value filled in. */
export const squareLook = (style: SquareFigureStyle): SquareFigureLookFilled => ({
  signGlyphScale: style.signGlyphScale ?? SQUARE_FIGURE_LOOK_DEFAULTS.signGlyphScale,
  markScale: style.markScale ?? SQUARE_FIGURE_LOOK_DEFAULTS.markScale,
  cuspScale: style.cuspScale ?? SQUARE_FIGURE_LOOK_DEFAULTS.cuspScale,
  cuspPlacement: style.cuspPlacement ?? SQUARE_FIGURE_LOOK_DEFAULTS.cuspPlacement,
  steppedAlong: style.steppedAlong ?? SQUARE_FIGURE_LOOK_DEFAULTS.steppedAlong,
  steppedStep: style.steppedStep ?? SQUARE_FIGURE_LOOK_DEFAULTS.steppedStep,
  fit: style.fit ?? SQUARE_FIGURE_LOOK_DEFAULTS.fit,
  numerals: style.numerals ?? SQUARE_FIGURE_LOOK_DEFAULTS.numerals,
  equalInnerLines: style.equalInnerLines ?? SQUARE_FIGURE_LOOK_DEFAULTS.equalInnerLines,
  listLineHeight: style.listLineHeight ?? SQUARE_FIGURE_LOOK_DEFAULTS.listLineHeight,
  rowSpacing: style.rowSpacing ?? SQUARE_FIGURE_LOOK_DEFAULTS.rowSpacing,
  rowStyle: style.rowStyle ?? SQUARE_FIGURE_LOOK_DEFAULTS.rowStyle,
  bodySize: style.bodySize ?? SQUARE_FIGURE_LOOK_DEFAULTS.bodySize,
  lineSnap: style.lineSnap ?? SQUARE_FIGURE_LOOK_DEFAULTS.lineSnap,
  cuspRoom: style.cuspRoom ?? SQUARE_FIGURE_LOOK_DEFAULTS.cuspRoom,
  scaleSteps: style.scaleSteps ?? SQUARE_FIGURE_LOOK_DEFAULTS.scaleSteps,
  dignityMarks: style.dignityMarks ?? SQUARE_FIGURE_LOOK_DEFAULTS.dignityMarks,
  dignityMarkScale: style.dignityMarkScale ?? SQUARE_FIGURE_LOOK_DEFAULTS.dignityMarkScale,
  layout: style.layout ?? SQUARE_FIGURE_LOOK_DEFAULTS.layout,
  plate: style.plate ?? SQUARE_FIGURE_LOOK_DEFAULTS.plate,
});

/** What the figure, its layout and its composition read: the tokens, plus any dev-panel look. */
export type SquareFigureStyle = SquareFigureTokenStyle & SquareFigureLook;

type SquareFigureTokenSpecs = {
  readonly [K in keyof SquareFigureTokenStyle]: readonly [cssVar: string, fallback: number];
};

function freezeSpecs(specs: SquareFigureTokenSpecs): Readonly<SquareFigureTokenSpecs> {
  for (const spec of Object.values(specs)) Object.freeze(spec);
  return Object.freeze(specs);
}

export const SQUARE_FIGURE_RENDER_TOKEN_SPECS = freezeSpecs({
  frameStrokeShare: ["--aries-square-frame-stroke-share", 0.0028],
  midStrokeShare: ["--aries-square-mid-stroke-share", 0.0028],
  diagonalStrokeShare: ["--aries-square-diagonal-stroke-share", 0.0021],
  numeralScale: ["--aries-square-numeral-scale", 1.3],
  numeralGapShare: ["--aries-square-numeral-gap-share", 0.04],
  cellMarginShare: ["--aries-square-cell-margin-share", 0.005],
  degreeShare: ["--aries-square-degree-share", 0.034],
  glyphScale: ["--aries-square-glyph-scale", 1.72],
  rowLineHeight: ["--aries-square-row-line-height", 1.34],
  cuspGapFactor: ["--aries-square-cusp-gap-factor", 0],
  minutesScale: ["--aries-square-minutes-scale", 0.63],
  centreShare: ["--aries-square-centre-share", 0.035],
  titleScale: ["--aries-square-title-scale", 1],
  centreLineHeight: ["--aries-square-centre-line-height", 1.17],
  listInsetShare: ["--aries-square-list-inset-share", 0.03],
  wingShare: ["--aries-square-wing-share", 0.36],
  gutterShare: ["--aries-square-gutter-share", 0.04],
  moduleTextShare: ["--aries-square-module-text-share", 0.022],
  scaleGlyphScale: ["--aries-square-scale-glyph-scale", 1.8],
  stripShare: ["--aries-square-strip-share", 0.81],
  gridShare: ["--aries-square-grid-share", 0.4],
  signalsShare: ["--aries-square-signals-share", 0.18],
  edgeShare: ["--aries-square-edge-share", 0.041],
});

/** Values that may be zero; every other one must be positive. */
const ZERO_ALLOWED = new Set<keyof SquareFigureTokenStyle>(["cuspGapFactor"]);

function fallbackStyle(): Readonly<SquareFigureTokenStyle> {
  const style = {} as SquareFigureTokenStyle;
  for (const key of Object.keys(SQUARE_FIGURE_RENDER_TOKEN_SPECS) as Array<keyof SquareFigureTokenStyle>) {
    style[key] = SQUARE_FIGURE_RENDER_TOKEN_SPECS[key][1];
  }
  return Object.freeze(style);
}

export const DEFAULT_SQUARE_FIGURE_STYLE = fallbackStyle();

/** Resolve the declared tokens once per style revision (invalid values keep the decided value). */
export function resolveSquareFigureStyle(readCssValue: (cssVar: string) => string = () => ""): Readonly<SquareFigureTokenStyle> {
  const style = {} as SquareFigureTokenStyle;
  for (const key of Object.keys(SQUARE_FIGURE_RENDER_TOKEN_SPECS) as Array<keyof SquareFigureTokenStyle>) {
    const [cssVar, fallback] = SQUARE_FIGURE_RENDER_TOKEN_SPECS[key];
    const value = Number.parseFloat(readCssValue(cssVar).trim());
    const valid = Number.isFinite(value) && (ZERO_ALLOWED.has(key) ? value >= 0 : value > 0);
    style[key] = valid ? value : fallback;
  }
  return Object.freeze(style);
}

export function readSquareFigureStyle(host: HTMLElement | null): Readonly<SquareFigureTokenStyle> {
  const computed = host ? window.getComputedStyle(host) : null;
  return resolveSquareFigureStyle((cssVar) => computed?.getPropertyValue(cssVar) ?? "");
}
