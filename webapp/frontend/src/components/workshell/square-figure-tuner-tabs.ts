// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Tab layout of the Square figure dev panel (Shift+Cmd+D on a square chart):
// one tab per element of the figure; within a tab the mode choices first,
// then sizes largest to smallest, then spacing and position. Labels name the
// thing and end in its unit: "(S)" a fraction of the frame side, "(× degree)"
// or "(× centre text)" a multiple. A control that does not apply (Legacy
// drawing, stepped-cusp spacing on a heading cusp, numeral sizes with the
// numerals off) is hidden, not disabled. Pure model: no React.

import { SQUARE_CENTRE_MODES, SQUARE_DRAWINGS } from "@/lib/chart/square-figure-paint";
import {
  SQUARE_BODY_SIZES,
  SQUARE_CUSP_PLACEMENTS,
  SQUARE_CUSP_ROOMS,
  SQUARE_FIT_POLICIES,
  SQUARE_LAYOUTS,
  SQUARE_ROW_SPACINGS,
  SQUARE_ROW_STYLES,
  SQUARE_SCALE_STEPS,
  type SquareFigureTune,
  type SquareTuneValueKey,
} from "@/lib/chart/square-figure-tune";

export type SquareTunerControl =
  | { kind: "slider"; key: SquareTuneValueKey; label: string; when?: (tune: SquareFigureTune) => boolean }
  | { kind: "toggle"; key: "numerals" | "equalInnerLines" | "lineSnap" | "plate"; label: string; when?: (tune: SquareFigureTune) => boolean }
  | { kind: "choice"; key: "drawing" | "fit" | "bodySize" | "scaleSteps" | "rowStyle" | "rowSpacing" | "cuspPlacement" | "cuspRoom" | "centre" | "layout"; label: string; options: readonly string[]; labels: Record<string, string>; when?: (tune: SquareFigureTune) => boolean }
  /** The centre's line height: the title block's or the classic list's, by the centre shown. */
  | { kind: "centreLead"; label: string };
export type SquareTunerTabId = "figure" | "lines" | "planets" | "cusps" | "numerals" | "centre" | "layout";
export type SquareTunerTab = { id: SquareTunerTabId; label: string; controls: readonly SquareTunerControl[] };

const slider = (key: SquareTuneValueKey, label: string, when?: (tune: SquareFigureTune) => boolean): SquareTunerControl => ({ kind: "slider", key, label, when });
/**
 * The figure's tabular rows: the old square's row (row style "legacy") has its own body sizes, spacing and
 * fit; degree, sign and minutes sizes stay, as they also size the cusps and numerals.
 */
const tableRows = (tune: SquareFigureTune) => tune.rowStyle !== "legacy";
const tableSlider = (key: SquareTuneValueKey, label: string) => slider(key, label, tableRows);

export const SQUARE_TUNER_TABS: readonly SquareTunerTab[] = [
  {
    id: "figure",
    label: "chart.squareTuner.tabFigure",
    controls: [
      { kind: "choice", key: "drawing", label: "chart.squareTuner.drawing", options: SQUARE_DRAWINGS, labels: { figure: "chart.squareTuner.drawingFigure", legacy: "chart.squareTuner.drawingLegacy" } },
      { kind: "choice", key: "fit", label: "chart.squareTuner.fit", options: SQUARE_FIT_POLICIES, labels: { table: "chart.squareTuner.fitTable", one: "chart.squareTuner.fitOne", off: "chart.squareTuner.fitOff" }, when: tableRows },
      { kind: "choice", key: "bodySize", label: "chart.squareTuner.bodySize", options: SQUARE_BODY_SIZES, labels: { house: "chart.squareTuner.bodySizeHouse", figure: "chart.squareTuner.bodySizeFigure", capped: "chart.squareTuner.bodySizeCapped" }, when: tableRows },
      { kind: "choice", key: "scaleSteps", label: "chart.squareTuner.scaleSteps", options: SQUARE_SCALE_STEPS, labels: { ladder: "chart.squareTuner.scaleStepsLadder", fine: "chart.squareTuner.scaleStepsFine" }, when: tableRows },
    ],
  },
  {
    id: "lines",
    label: "chart.squareTuner.tabLines",
    controls: [
      { kind: "toggle", key: "equalInnerLines", label: "chart.squareTuner.equalInnerLines" },
      { kind: "toggle", key: "lineSnap", label: "chart.squareTuner.lineSnap" },
      slider("frameStrokeShare", "chart.squareTuner.lineFrameWidth"),
      slider("midStrokeShare", "chart.squareTuner.lineMidWidth"),
      slider("diagonalStrokeShare", "chart.squareTuner.lineDiagonalWidth"),
    ],
  },
  {
    id: "planets",
    label: "chart.squareTuner.tabPlanets",
    controls: [
      { kind: "choice", key: "rowStyle", label: "chart.squareTuner.rowStyle", options: SQUARE_ROW_STYLES, labels: { table: "chart.squareTuner.rowStyleTable", legacy: "chart.squareTuner.rowStyleLegacy" } },
      { kind: "choice", key: "rowSpacing", label: "chart.squareTuner.rowSpacing", options: SQUARE_ROW_SPACINGS, labels: { line: "chart.squareTuner.rowSpacingLine", glyph: "chart.squareTuner.rowSpacingGlyph" }, when: tableRows },
      slider("degreeShare", "chart.squareTuner.degreeSizeS"),
      tableSlider("glyphScale", "chart.squareTuner.planetGlyphSizeDeg"),
      slider("signGlyphScale", "chart.squareTuner.signGlyphSizeDeg"),
      slider("minutesScale", "chart.squareTuner.minutesSizeDeg"),
      tableSlider("markScale", "chart.squareTuner.markSizeGlyph"),
      tableSlider("dignityMarkScale", "chart.squareTuner.dignitySizeWheel"),
      tableSlider("rowLineHeight", "chart.squareTuner.lineHeightDeg"),
    ],
  },
  {
    id: "cusps",
    label: "chart.squareTuner.tabCusps",
    controls: [
      { kind: "choice", key: "cuspPlacement", label: "chart.squareTuner.cuspPlacement", options: SQUARE_CUSP_PLACEMENTS, labels: { heading: "chart.squareTuner.cuspHeading", line: "chart.squareTuner.cuspLine" } },
      { kind: "choice", key: "cuspRoom", label: "chart.squareTuner.cuspRoom", options: SQUARE_CUSP_ROOMS, labels: { band: "chart.squareTuner.cuspRoomBand", steps: "chart.squareTuner.cuspRoomSteps" }, when: (tune) => tune.cuspPlacement === "line" && tableRows(tune) },
      slider("cuspScale", "chart.squareTuner.cuspTextSizeDeg"),
      slider("steppedAlong", "chart.squareTuner.cuspAlongS", (tune) => tune.cuspPlacement === "line"),
      slider("steppedStep", "chart.squareTuner.cuspStepS", (tune) => tune.cuspPlacement === "line"),
    ],
  },
  {
    id: "numerals",
    label: "chart.squareTuner.tabNumerals",
    controls: [
      { kind: "toggle", key: "numerals", label: "chart.squareTuner.numerals" },
      slider("numeralScale", "chart.squareTuner.numeralSizeDeg", (tune) => tune.numerals),
      slider("numeralGapShare", "chart.squareTuner.numeralGapS", (tune) => tune.numerals),
    ],
  },
  {
    id: "centre",
    label: "chart.squareTuner.centre",
    controls: [
      { kind: "choice", key: "centre", label: "chart.squareTuner.centre", options: SQUARE_CENTRE_MODES, labels: { title: "chart.squareTuner.centreTitle", list: "chart.squareTuner.centreList" } },
      slider("centreShare", "chart.squareTuner.centreTextSizeS"),
      slider("centreGlyphScale", "chart.squareTuner.centreGlyphSizeText"),
      { kind: "centreLead", label: "chart.squareTuner.lineHeightCentre" },
    ],
  },
  {
    id: "layout",
    label: "chart.squareTuner.tabLayout",
    controls: [
      { kind: "choice", key: "layout", label: "chart.squareTuner.layout", options: SQUARE_LAYOUTS, labels: { tiles: "chart.squareTuner.layoutTiles", corners: "chart.squareTuner.layoutCorners" } },
      { kind: "toggle", key: "plate", label: "chart.squareTuner.plate", when: (tune) => tune.layout === "tiles" },
    ],
  },
];

/** The tabs on show: the Legacy drawing has only the Figure tab, with only its Drawing control. */
export function squareTunerTabs(tune: SquareFigureTune): readonly SquareTunerTab[] {
  if (tune.drawing !== "legacy") return SQUARE_TUNER_TABS;
  const figure = SQUARE_TUNER_TABS[0];
  return [{ ...figure, controls: figure.controls.filter((control) => control.kind === "choice" && control.key === "drawing") }];
}

/** A tab's controls that apply to this tune. */
export function squareTunerControls(tab: SquareTunerTab, tune: SquareFigureTune): readonly SquareTunerControl[] {
  return tab.controls.filter((control) => !("when" in control) || !control.when || control.when(tune));
}
