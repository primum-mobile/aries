// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { SQUARE_CENTRE_MODES, SQUARE_DRAWINGS, type SquareCentreMode, type SquareDrawing } from "./square-figure-paint";
import {
  DEFAULT_SQUARE_FIGURE_STYLE,
  SQUARE_FIGURE_LOOK_DEFAULTS,
  squareCentreGlyphScale,
  type SquareBodySize,
  type SquareCuspPlacement,
  type SquareCuspRoom,
  type SquareFigureStyle,
  type SquareLayout,
  type SquareFitPolicy,
  type SquareRowSpacing,
  type SquareRowStyle,
  type SquareScaleSteps,
} from "./square-figure-render-style";

/**
 * The square figure's dev panel values (Shift+Cmd+D on a square chart):
 * overrides on top of the resolved tokens, never written to CSS. Every
 * default is today's figure, so a tune at its defaults draws the decided
 * figure exactly. Selected settings become renderer
 * tokens. Stored (only what differs from a default) under
 * `aries.designTuner.squareFigure` as `SquareFigureTuneStored`.
 */

export type SquareTuneValueKey =
  | "degreeShare" | "glyphScale" | "signGlyphScale" | "minutesScale" | "rowLineHeight" | "markScale" | "dignityMarkScale"
  | "cuspScale" | "steppedAlong" | "steppedStep"
  | "numeralScale" | "numeralGapShare"
  | "frameStrokeShare" | "midStrokeShare" | "diagonalStrokeShare"
  | "centreShare" | "centreGlyphScale" | "centreLineHeight" | "listLineHeight";

export type SquareFigureTune = Readonly<{
  drawing: SquareDrawing;
  centre: SquareCentreMode;
  cuspPlacement: SquareCuspPlacement;
  fit: SquareFitPolicy;
  numerals: boolean;
  equalInnerLines: boolean;
  rowSpacing: SquareRowSpacing;
  rowStyle: SquareRowStyle;
  bodySize: SquareBodySize;
  lineSnap: boolean;
  cuspRoom: SquareCuspRoom;
  scaleSteps: SquareScaleSteps;
  /** The dashboard around the figure (Tiles is on trial). */
  layout: SquareLayout;
  plate: boolean;
  /** Only values moved away from their default. */
  values: Readonly<Partial<Record<SquareTuneValueKey, number>>>;
}>;

/** The stored JSON: every field optional, present only when it differs from its default. */
export type SquareFigureTuneStored = Partial<Omit<SquareFigureTune, "values">> & {
  /** `centreScale` is the old key (centre text size / degree size): read once into `centreShare`, never written. */
  values?: Partial<Record<SquareTuneValueKey | "centreScale", number>>;
};

export const SQUARE_CUSP_PLACEMENTS: readonly SquareCuspPlacement[] = ["heading", "line"];
export const SQUARE_FIT_POLICIES: readonly SquareFitPolicy[] = ["table", "one", "off"];
export const SQUARE_ROW_SPACINGS: readonly SquareRowSpacing[] = ["line", "glyph"];
export const SQUARE_ROW_STYLES: readonly SquareRowStyle[] = ["table", "legacy"];
export const SQUARE_BODY_SIZES: readonly SquareBodySize[] = ["house", "figure", "capped"];
export const SQUARE_CUSP_ROOMS: readonly SquareCuspRoom[] = ["band", "steps"];
export const SQUARE_SCALE_STEPS: readonly SquareScaleSteps[] = ["ladder", "fine"];
export const SQUARE_LAYOUTS: readonly SquareLayout[] = ["tiles", "corners"];

export const SQUARE_TUNE_DEFAULT: SquareFigureTune = Object.freeze({
  drawing: "figure",
  centre: "title",
  cuspPlacement: SQUARE_FIGURE_LOOK_DEFAULTS.cuspPlacement,
  fit: SQUARE_FIGURE_LOOK_DEFAULTS.fit,
  numerals: SQUARE_FIGURE_LOOK_DEFAULTS.numerals,
  equalInnerLines: SQUARE_FIGURE_LOOK_DEFAULTS.equalInnerLines,
  rowSpacing: SQUARE_FIGURE_LOOK_DEFAULTS.rowSpacing,
  rowStyle: SQUARE_FIGURE_LOOK_DEFAULTS.rowStyle,
  bodySize: SQUARE_FIGURE_LOOK_DEFAULTS.bodySize,
  lineSnap: SQUARE_FIGURE_LOOK_DEFAULTS.lineSnap,
  cuspRoom: SQUARE_FIGURE_LOOK_DEFAULTS.cuspRoom,
  scaleSteps: SQUARE_FIGURE_LOOK_DEFAULTS.scaleSteps,
  layout: SQUARE_FIGURE_LOOK_DEFAULTS.layout,
  plate: SQUARE_FIGURE_LOOK_DEFAULTS.plate,
  values: Object.freeze({}),
});

/** The degree size an old stored `centreScale` (× degree) was read against: the decided value before the 2026-11-26 bake. */
const SQUARE_PRE_BAKE_DEGREE_SHARE = 0.035;

export type SquareTuneSlider = Readonly<{ min: number; max: number; step: number; digits: number }>;

/** Slider ranges; sizes are shares of the frame side S or multiples of the degree size. */
export const SQUARE_TUNE_SLIDERS: Readonly<Record<SquareTuneValueKey, SquareTuneSlider>> = Object.freeze({
  degreeShare: { min: 0.02, max: 0.05, step: 0.0005, digits: 4 },
  glyphScale: { min: 0.8, max: 2, step: 0.01, digits: 2 },
  signGlyphScale: { min: 0.6, max: 2, step: 0.01, digits: 2 },
  minutesScale: { min: 0.4, max: 1, step: 0.01, digits: 2 },
  rowLineHeight: { min: 1, max: 2, step: 0.01, digits: 2 },
  markScale: { min: 0.15, max: 0.5, step: 0.01, digits: 2 },
  dignityMarkScale: { min: 0.4, max: 1.2, step: 0.01, digits: 2 },
  cuspScale: { min: 0.4, max: 1.3, step: 0.01, digits: 2 },
  steppedAlong: { min: 0.02, max: 0.3, step: 0.001, digits: 4 },
  steppedStep: { min: 0.02, max: 0.09, step: 0.001, digits: 4 },
  numeralScale: { min: 0.5, max: 2, step: 0.01, digits: 2 },
  numeralGapShare: { min: 0.004, max: 0.08, step: 0.001, digits: 4 },
  frameStrokeShare: { min: 0.0005, max: 0.012, step: 0.0001, digits: 4 },
  midStrokeShare: { min: 0.0005, max: 0.012, step: 0.0001, digits: 4 },
  diagonalStrokeShare: { min: 0.0003, max: 0.012, step: 0.0001, digits: 4 },
  centreShare: { min: 0.015, max: 0.06, step: 0.0005, digits: 4 },
  centreGlyphScale: { min: 0.6, max: 2, step: 0.01, digits: 2 },
  centreLineHeight: { min: 1, max: 2, step: 0.01, digits: 2 },
  listLineHeight: { min: 1, max: 2, step: 0.01, digits: 2 },
});

const KEYS = Object.keys(SQUARE_TUNE_SLIDERS) as SquareTuneValueKey[];

/** A value's default: the decided token value, or today's look. */
export function squareTuneDefaultValue(key: SquareTuneValueKey, style: SquareFigureStyle = DEFAULT_SQUARE_FIGURE_STYLE, centre: SquareCentreMode = "title"): number {
  switch (key) {
    case "centreGlyphScale": return squareCentreGlyphScale(style, centre);
    case "signGlyphScale": case "markScale": case "dignityMarkScale": case "cuspScale": case "steppedAlong": case "steppedStep": case "listLineHeight":
      return SQUARE_FIGURE_LOOK_DEFAULTS[key];
    default:
      return style[key];
  }
}

const pick = <T extends string>(options: readonly T[], value: unknown, fallback: T): T =>
  options.includes(value as T) ? (value as T) : fallback;

/** A tune from stored or edited input: unknown fields dropped, values clamped to their slider, defaults left out. */
export function cleanSquareTune(raw: SquareFigureTuneStored | null | undefined): SquareFigureTune {
  const values: Partial<Record<SquareTuneValueKey, number>> = {};
  for (const key of KEYS) {
    const value = raw?.values?.[key];
    if (typeof value !== "number" || !Number.isFinite(value)) continue;
    const { min, max } = SQUARE_TUNE_SLIDERS[key];
    const clamped = Math.min(max, Math.max(min, value));
    // The centre glyph ratio's default depends on the centre shown: a stored value stays.
    if (key === "centreGlyphScale" || clamped !== squareTuneDefaultValue(key)) values[key] = clamped;
  }
  // The old centre size (× degree size) becomes a share of S once, with the degree size it was read against.
  const oldCentre = raw?.values?.centreScale;
  if (raw?.values && typeof oldCentre === "number" && Number.isFinite(oldCentre) && raw.values.centreShare === undefined) {
    const degree = raw.values.degreeShare;
    const against = typeof degree === "number" && Number.isFinite(degree)
      ? Math.min(SQUARE_TUNE_SLIDERS.degreeShare.max, Math.max(SQUARE_TUNE_SLIDERS.degreeShare.min, degree))
      : SQUARE_PRE_BAKE_DEGREE_SHARE;
    const { min, max } = SQUARE_TUNE_SLIDERS.centreShare;
    const share = Math.min(max, Math.max(min, oldCentre * against));
    if (Math.abs(share - squareTuneDefaultValue("centreShare")) > 1e-9) values.centreShare = share;
  }
  return Object.freeze({
    drawing: pick(SQUARE_DRAWINGS, raw?.drawing, SQUARE_TUNE_DEFAULT.drawing),
    centre: pick(SQUARE_CENTRE_MODES, raw?.centre, SQUARE_TUNE_DEFAULT.centre),
    cuspPlacement: pick(SQUARE_CUSP_PLACEMENTS, raw?.cuspPlacement, SQUARE_TUNE_DEFAULT.cuspPlacement),
    fit: pick(SQUARE_FIT_POLICIES, raw?.fit, SQUARE_TUNE_DEFAULT.fit),
    numerals: typeof raw?.numerals === "boolean" ? raw.numerals : SQUARE_TUNE_DEFAULT.numerals,
    equalInnerLines: typeof raw?.equalInnerLines === "boolean" ? raw.equalInnerLines : SQUARE_TUNE_DEFAULT.equalInnerLines,
    rowSpacing: pick(SQUARE_ROW_SPACINGS, raw?.rowSpacing, SQUARE_TUNE_DEFAULT.rowSpacing),
    rowStyle: pick(SQUARE_ROW_STYLES, raw?.rowStyle, SQUARE_TUNE_DEFAULT.rowStyle),
    bodySize: pick(SQUARE_BODY_SIZES, raw?.bodySize, SQUARE_TUNE_DEFAULT.bodySize),
    lineSnap: typeof raw?.lineSnap === "boolean" ? raw.lineSnap : SQUARE_TUNE_DEFAULT.lineSnap,
    cuspRoom: pick(SQUARE_CUSP_ROOMS, raw?.cuspRoom, SQUARE_TUNE_DEFAULT.cuspRoom),
    scaleSteps: pick(SQUARE_SCALE_STEPS, raw?.scaleSteps, SQUARE_TUNE_DEFAULT.scaleSteps),
    layout: pick(SQUARE_LAYOUTS, raw?.layout, SQUARE_TUNE_DEFAULT.layout),
    plate: typeof raw?.plate === "boolean" ? raw.plate : SQUARE_TUNE_DEFAULT.plate,
    values: Object.freeze(values),
  });
}

/** What persists: only the fields and values away from their defaults (null when nothing is). */
export function storedSquareTune(tune: SquareFigureTune): SquareFigureTuneStored | null {
  const out: SquareFigureTuneStored = {};
  for (const key of ["drawing", "centre", "cuspPlacement", "fit", "numerals", "equalInnerLines", "rowSpacing", "rowStyle", "bodySize", "lineSnap", "cuspRoom", "scaleSteps", "layout", "plate"] as const) {
    if (tune[key] !== SQUARE_TUNE_DEFAULT[key]) (out as Record<string, unknown>)[key] = tune[key];
  }
  if (Object.keys(tune.values).length) out.values = { ...tune.values };
  return Object.keys(out).length ? out : null;
}

/** The figure's style with the tune on top of the resolved tokens. */
export function applySquareFigureTune(style: SquareFigureStyle, tune: SquareFigureTune): SquareFigureStyle {
  return Object.freeze({
    ...style,
    cuspPlacement: tune.cuspPlacement,
    fit: tune.fit,
    numerals: tune.numerals,
    equalInnerLines: tune.equalInnerLines,
    rowSpacing: tune.rowSpacing,
    rowStyle: tune.rowStyle,
    bodySize: tune.bodySize,
    lineSnap: tune.lineSnap,
    cuspRoom: tune.cuspRoom,
    scaleSteps: tune.scaleSteps,
    layout: tune.layout,
    plate: tune.plate,
    ...tune.values,
  });
}

/**
 * Whole tunes the panel switches between (every slider moves with them).
 * "fallback": the earlier fixed-row layout.
 * "proposal": the same values with rows spaced by their glyphs, one body size
 * for the figure, and one line weight in whole device pixels.
 * "proposal2": the proposal with every block centred in its whole cell, clear
 * of the stepped cusp's own boxes only, and scales in fine steps.
 * "proposal3": proposal 2 with body size "capped" (one fixed size, only a
 * house that cannot fit there smaller).
 * "proposal4": proposal 3 with the old square's body rows (row style
 * "legacy": its sizes, tight row and pitch, each house fitted on its own rows
 * in fixed steps). Used as the default layout,
 * so it is also the empty tune; the final settings (cusp text, step,
 * centre glyphs and lines) baked on top of it.
 */
export type SquareTunePresetId = "fallback" | "proposal" | "proposal2" | "proposal3" | "proposal4";

/** The figure's choices before the 2026-11-26 bake, spelled out so the presets keep their look whatever the defaults are. */
const PRE_BAKE_CHOICES: SquareFigureTuneStored = {
  drawing: "figure", centre: "title", fit: "table", numerals: true, equalInnerLines: false, rowSpacing: "line",
  rowStyle: "table", bodySize: "house", lineSnap: false, cuspRoom: "band", scaleSteps: "ladder",
};

const FALLBACK_STORED: SquareFigureTuneStored = {
  ...PRE_BAKE_CHOICES,
  cuspPlacement: "line",
  values: {
    degreeShare: 0.034, glyphScale: 1.72, signGlyphScale: 1.13, minutesScale: 0.63, cuspScale: 0.58, steppedStep: 0.029,
    frameStrokeShare: 0.0028, midStrokeShare: 0.0028, diagonalStrokeShare: 0.0021,
  },
};

const PROPOSAL_STORED: SquareFigureTuneStored = { ...FALLBACK_STORED, rowSpacing: "glyph", bodySize: "figure", lineSnap: true, equalInnerLines: true };
const PROPOSAL2_STORED: SquareFigureTuneStored = { ...PROPOSAL_STORED, cuspRoom: "steps", scaleSteps: "fine" };

export const SQUARE_TUNE_PRESETS: Readonly<Record<SquareTunePresetId, SquareFigureTune>> = Object.freeze({
  fallback: cleanSquareTune(FALLBACK_STORED),
  proposal: cleanSquareTune(PROPOSAL_STORED),
  proposal2: cleanSquareTune(PROPOSAL2_STORED),
  proposal3: cleanSquareTune({ ...PROPOSAL2_STORED, bodySize: "capped" }),
  // Default settings (cusp text 0.78, step 0.031, centre glyphs 1.16, centre lines 1.17) on top: baked, so still the empty tune.
  proposal4: cleanSquareTune({
    ...PROPOSAL2_STORED, bodySize: "capped", rowStyle: "legacy",
    values: { ...PROPOSAL2_STORED.values, cuspScale: 0.78, steppedStep: 0.031 },
  }),
});

export const SQUARE_TUNE_PRESET_IDS = Object.keys(SQUARE_TUNE_PRESETS) as SquareTunePresetId[];

/** The preset this tune is, if it is exactly one. */
export function squareTunePreset(tune: SquareFigureTune): SquareTunePresetId | null {
  const key = JSON.stringify(storedSquareTune(tune));
  return SQUARE_TUNE_PRESET_IDS.find((id) => JSON.stringify(storedSquareTune(SQUARE_TUNE_PRESETS[id])) === key) ?? null;
}
