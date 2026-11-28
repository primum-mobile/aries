// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { paintTextMarker } from "./canvas-draw";
import { bundledGlyphInkBounds } from "./chart-fonts";
import type { ChartHitRegion } from "./draw-chart";
import { SIGN_GLYPHS_1, SIGN_GLYPHS_2, signGlyph } from "./glyphs";
import { fitOuterLabelPrefix } from "./outer-label-names";
import type { SquareSignalsBox } from "./square-composition";
import { layoutSquareLegacy, paintSquareLegacy, paintSquareLegacyRuns, squareLegacyDecorate, type SquareLegacyPlan } from "./square-figure-legacy";
import type { SquareLegacyDignity, SquareLegacyRun } from "./square-figure-legacy-row";
import {
  layoutSquareCells,
  squareBodyInk,
  squareCuspRows,
  squareFigureSegments,
  squareHouseRows,
  squareMarkSize,
  squareNumerals,
  squareRowsSignature,
  squareStrokeWidth,
  type SquareCellLayout,
  type SquareFrame,
  type SquareMeasure,
  type SquareNumeral,
  type SquarePlacedPosition,
  type SquareRect,
  type SquareRow,
  type SquareSegment,
  type SquareTextSizes,
  type SquareTypeMetrics,
} from "./square-figure";
import { squareCentreGlyphScale, squareLook, type SquareFigureStyle } from "./square-figure-render-style";
import type { Chart, OverlayInfoRow } from "./types";
import {
  resolveMinorDignityDecoration,
  resolveWheelTypographyPaint,
  triplicityElementColor,
  type WheelAuthoringTypographyClass,
  type WheelRenderPalette,
  type WheelRenderStyle,
} from "./wheel-render-style";

/**
 * Canvas paint of the square figure (`square-figure.ts` lays it out). One
 * plan per (rows, frame, style revision, centre mode, faces): a time step
 * that leaves every row unchanged repaints without laying out again.
 */

/** Centre of the inner square: the title block, or the old square's plain list. */
export type SquareCentreMode = "title" | "list";
export const SQUARE_CENTRE_MODES: readonly SquareCentreMode[] = ["title", "list"];

/** The figure drawn: the new one, or the old square for comparison (dev panel only). */
export type SquareDrawing = "figure" | "legacy";
export const SQUARE_DRAWINGS: readonly SquareDrawing[] = ["figure", "legacy"];

export type SquareFonts = { ui: string; symbols: string };

type CentreRun = { text: string; role: "primary" | "glyph"; glyph?: OverlayInfoRow["glyphs"][number] };
/** `glyphScale`: glyph runs' size / line size (the classic list writes them at text size). */
type CentreLine = { runs: CentreRun[]; size: number; glyphScale: number; weight: number; x: number; baseline: number; align: "left" | "center" };

export type SquareFigurePlan = {
  frame: SquareFrame;
  segments: SquareSegment[];
  numerals: SquareNumeral[];
  cells: SquareCellLayout[];
  centre: CentreLine[];
  metrics: SquareTypeMetrics;
  variant: 1 | 2;
  minutes: boolean;
  /** The old square (dev comparison): its own plan; `cells`, `numerals` and `centre` are empty. */
  legacy?: SquareLegacyPlan;
};

// ---------------------------------------------------------------- metrics

const metricsMemo = new Map<string, SquareTypeMetrics>();

/**
 * The faces' type metrics over fixed strings and the chart's own glyph set
 * (bodies and signs), measured once per face pair and glyph set: never the
 * rows of the moment, so stepping time leaves them unchanged.
 */
export function measureSquareTypeMetrics(ctx: CanvasRenderingContext2D, fonts: SquareFonts, glyphs: readonly string[], textGlyphs: readonly string[]): SquareTypeMetrics {
  const fontsState = typeof document !== "undefined" && document.fonts ? `${document.fonts.status}:${document.fonts.size}` : "";
  const key = JSON.stringify([fonts, glyphs, textGlyphs, fontsState]);
  const hit = metricsMemo.get(key);
  if (hit) return hit;
  ctx.save();
  const em = 100;
  ctx.font = `${em}px ${fonts.ui}`;
  const adv = (text: string) => ctx.measureText(text).width / em;
  const digit = Math.max(...Array.from("0123456789", adv));
  const degree = adv("°");
  const prime = adv("′");
  const digitAsc = (ctx.measureText("0123456789°").actualBoundingBoxAscent || 0.72 * em) / em;
  const markText = Math.max(adv("R"), adv("S"), adv("SR"), adv("SD"));
  const textGlyph = textGlyphs.length ? Math.max(...textGlyphs.map(adv)) : 0;
  ctx.font = `${em}px ${fonts.symbols}`;
  let glyph = 0, glyphAsc = 0, glyphDesc = 0;
  for (const g of glyphs) {
    const m = ctx.measureText(g);
    glyph = Math.max(glyph, m.width / em);
    glyphAsc = Math.max(glyphAsc, m.actualBoundingBoxAscent / em);
    glyphDesc = Math.max(glyphDesc, m.actualBoundingBoxDescent / em);
  }
  ctx.restore();
  const out: SquareTypeMetrics = { digit, degree, prime, digitAsc, glyph: glyph || 1, glyphAsc: glyphAsc || 0.75, glyphDesc, markText, textGlyph };
  if (metricsMemo.size > 16) metricsMemo.clear();
  metricsMemo.set(key, out);
  return out;
}

const measureMemo = new Map<string, number>();

/** Em advances of the faces, memoised per face and text (stepping re-measures nothing it has seen). */
function squareMeasure(ctx: CanvasRenderingContext2D, fonts: SquareFonts): SquareMeasure {
  return (text, face) => {
    const family = face === "ui" ? fonts.ui : fonts.symbols;
    const key = `${family}\u0000${text}`;
    let em = measureMemo.get(key);
    if (em === undefined) {
      ctx.save();
      ctx.font = `100px ${family}`;
      em = ctx.measureText(text).width / 100;
      ctx.restore();
      if (measureMemo.size > 4096) measureMemo.clear();
      measureMemo.set(key, em);
    }
    return em;
  };
}

// ---------------------------------------------------------------- plan

const shown = (value: string | undefined): value is string => Boolean(value && value.trim() && value !== "—" && value !== "--");

type CentreInput = { chart: Chart; frame: SquareFrame; style: SquareFigureStyle; mode: SquareCentreMode; metrics: SquareTypeMetrics; fonts: SquareFonts };

function centreFacts(chart: Chart) {
  const meta = chart.meta;
  const lines = meta.centerLines ?? [];
  const at = lines.indexOf(meta.name ?? "");
  const kind = at >= 0 ? lines[at + 1] : undefined;
  // centerLines end with the house system (export_chart_json; composites keep the tail).
  const house = at >= 0 && lines.length >= at + 4 ? lines[lines.length - 1] : meta.houseSystemLines?.[0];
  const dayhour = (chart.overlay?.rows ?? []).filter((row) => row.group === "dayhour" && row.glyphs[0]);
  return { meta, kind, house, dayhour };
}

/**
 * Centre lines: the title block (name, date, time and zone, place,
 * coordinates, the chart type and house system line, then day and hour)
 * centred in the inner square, or the classic list (equal lines from a fixed
 * inset at the inner square's top left). Empty values are never shown; a
 * line wider than the inner square shortens to a prefix and a full stop.
 */
function layoutCentre(ctx: CanvasRenderingContext2D, input: CentreInput): CentreLine[] {
  const { chart, frame, style, mode, metrics, fonts } = input;
  const { meta, kind, house, dayhour } = centreFacts(chart);
  const S = frame.S;
  const c = style.centreShare * S;
  const glyphRatio = squareCentreGlyphScale(style, mode);
  const lead = (mode === "list" ? squareLook(style).listLineHeight : style.centreLineHeight) * c;
  type Draft = { runs: CentreRun[]; size: number; weight: number; before: number };
  const out: Draft[] = [];
  const text = (value: string | undefined, role: CentreRun["role"], size = c, weight = 400, before = 0) => {
    if (shown(value)) out.push({ runs: [{ text: value, role }], size, weight, before });
  };
  if (mode === "list") {
    for (const value of [meta.dateDisplay, meta.timeDisplay, meta.place, meta.placeCoords, meta.name, kind, house]) text(value, "primary");
    // Day and hour as the old square wrote them: the glyph at text size, one space, the word.
    for (const row of dayhour) out.push({ runs: [{ text: row.glyphs[0].char, role: "glyph", glyph: row.glyphs[0] }, { text: ` ${row.label}`, role: "primary" }], size: c, weight: 400, before: 0 });
  } else {
    text(meta.name, "primary", c * style.titleScale, 700);
    const first = out.length;
    for (const value of [meta.dateDisplay, meta.timeDisplay, meta.place, meta.placeCoords]) text(value, "primary");
    if (out[first] && first > 0) out[first].before = lead * 0.3;
    text([kind, house].filter(shown).join(" · "), "primary", c, 400, out.length ? lead * 0.3 : 0);
    if (dayhour.length) {
      const runs: CentreRun[] = [];
      dayhour.forEach((row, i) => {
        if (i) runs.push({ text: "  ·  ", role: "primary" });
        runs.push({ text: `${row.label} `, role: "primary" });
        runs.push({ text: row.glyphs[0].char, role: "glyph", glyph: row.glyphs[0] });
      });
      out.push({ runs, size: c, weight: 400, before: 0 });
    }
  }
  if (!out.length) return [];
  const side = S / 2;
  // Classic list, measured on the old square: S/12 in from the inner
  // square's left edge, the first line's caps 0.037 S below its top.
  const listLeft = S / 12;
  const listCapTop = LIST_CAP_TOP_SHARE * S;
  const margin = CENTRE_MARGIN_SHARE * S;
  const room = mode === "list" ? side - listLeft - style.listInsetShare * S : side - 2 * margin;
  const runFont = (run: CentreRun, line: Draft) => run.role === "glyph"
    ? `${line.size * glyphRatio}px ${fonts.symbols}`
    : `${line.weight} ${line.size}px ${fonts.ui}`;
  ctx.save();
  const width = (line: Draft) => line.runs.reduce((sum, run) => { ctx.font = runFont(run, line); return sum + ctx.measureText(run.text).width; }, 0);
  for (const line of out) {
    if (line.runs.length !== 1 || width(line) <= room) continue;
    const run = line.runs[0];
    ctx.font = runFont(run, line);
    const { prefix } = fitOuterLabelPrefix(run.text, (p) => ctx.measureText(`${p}.`).width <= room);
    run.text = prefix ? `${prefix}.` : "";
  }
  const asc = (size: number) => metrics.digitAsc * size;
  let y = asc(out[0].size);
  const baselines = out.map((line, i) => {
    if (i) y += lead + line.before + (out[i - 1].size - c) * 0.4;
    return y;
  });
  const left = frame.x0 + S / 4;
  const top = frame.y0 + S / 4;
  const top0 = mode === "list" ? top + listCapTop : top + side / 2 - (baselines[baselines.length - 1] + c * 0.22) / 2;
  const lines = out.map((line, i): CentreLine => ({
    runs: line.runs, size: line.size, glyphScale: glyphRatio, weight: line.weight,
    x: mode === "list" ? left + listLeft : left + side / 2 - width(line) / 2,
    baseline: top0 + baselines[i],
    align: mode === "list" ? "left" : "center",
  }));
  ctx.restore();
  return lines;
}

/**
 * The title block's own inner margin / S: the decided cell margin plus half the
 * decided diamond stroke (0.005 + 0.0061 / 2). A centre constant: the figure's
 * cell margin and line widths no longer move the centre.
 */
const CENTRE_MARGIN_SHARE = 0.00805;

/** Classic list: cap top of its first line below the inner square's top / S (old square, measured). */
const LIST_CAP_TOP_SHARE = 0.037;

let planMemo: { key: string; plan: SquareFigurePlan } | null = null;

/** The figure's draw plan for `chart` in `frame` (memoised on everything it reads). */
export function squareFigurePlan(ctx: CanvasRenderingContext2D, input: {
  chart: Chart;
  frame: SquareFrame;
  style: SquareFigureStyle;
  styleRevision: string;
  centreMode: SquareCentreMode;
  fonts: SquareFonts;
  /** The old square instead of the figure (dev comparison); default the figure. */
  drawing?: SquareDrawing;
}): SquareFigurePlan {
  const { chart, frame, style, centreMode, fonts } = input;
  const drawing = input.drawing ?? "figure";
  const rows = squareHouseRows(chart);
  const cusps = squareCuspRows(chart);
  const variant: 1 | 2 = chart.options.signVariant === 2 ? 2 : 1;
  const minutes = chart.options.showPositionMinutes !== false;
  // Rows keep room for the minor-dignity markers whenever the chart shows them.
  const dignityMarks = Boolean(chart.options.showDignityGlyphs || chart.options.showTermGlyphs || chart.options.showFaceGlyphs);
  const layoutStyle: SquareFigureStyle = dignityMarks ? { ...style, dignityMarks, pxPerS: frame.S } : style;
  const all = rows.flat();
  const glyphs = [...new Set([...all.filter((r) => r.glyphFace === "symbol").map((r) => r.glyph),
    ...chart.planets.map((p) => p.glyph ?? "").filter(Boolean), ...(variant === 2 ? SIGN_GLYPHS_2 : SIGN_GLYPHS_1)])].sort();
  const textGlyphs = [...new Set(all.filter((r) => r.glyphFace === "text").map((r) => r.glyph))].sort();
  const metrics = measureSquareTypeMetrics(ctx, fonts, glyphs, textGlyphs);
  const centre = centreFacts(chart);
  const legacyRows = drawing === "figure" && squareLook(style).rowStyle === "legacy";
  const key = JSON.stringify([
    // The old row's markers read the planets' minor dignities (and push the position by them).
    legacyRows ? chart.planets.map((p) => [p.seId, p.minorDignityCount, p.hasTermDignity, p.hasFaceDignity, p.primaryTriplicityElement]) : null,
    squareRowsSignature(rows, cusps), frame, input.styleRevision, layoutStyle, centreMode, drawing, fonts, metrics, variant, minutes,
    centre.meta.name, centre.meta.dateDisplay, centre.meta.timeDisplay, centre.meta.place, centre.meta.placeCoords,
    centre.kind, centre.house, centre.dayhour.map((row) => [row.label, row.glyphs[0]]),
  ]);
  if (planMemo?.key === key) return planMemo.plan;
  const plan: SquareFigurePlan = drawing === "legacy" ? {
    frame, segments: [], numerals: [], cells: [], centre: [], metrics, variant, minutes,
    legacy: layoutSquareLegacy(ctx, {
      chart, frame, rows, cusps, fonts, variant,
      info: [centre.meta.dateDisplay, centre.meta.timeDisplay, centre.meta.place, centre.meta.placeCoords, centre.meta.name, centre.kind, centre.house].map((v) => v ?? ""),
      dayHour: centre.dayhour.map((row) => ({ glyph: row.glyphs[0].char, label: row.label })),
    }),
  } : {
    frame,
    segments: squareFigureSegments(frame),
    numerals: squareNumerals(frame, style),
    cells: layoutSquareCells(rows, cusps, frame, metrics, layoutStyle, minutes, squareMeasure(ctx, fonts),
      legacyRows ? { fonts, variant, decorate: squareLegacyDecorate(ctx, chart, fonts, false) } : undefined),
    centre: layoutCentre(ctx, { chart, frame, style, mode: centreMode, metrics, fonts }),
    metrics, variant, minutes,
  };
  planMemo = { key, plan };
  return plan;
}

// ---------------------------------------------------------------- paint

export type SquarePaintInput = {
  plan: SquareFigurePlan;
  chart: Chart;
  style: SquareFigureStyle;
  /** The wheel style: its palette and the Chart Style's per-class text colours. */
  wheel: WheelRenderStyle;
  fonts: SquareFonts;
  /** Resolve a CSS colour expression (var(), color-mix()) in the chart's theme scope. */
  color: (expression: string) => string;
};

const glyphInk = (glyph: OverlayInfoRow["glyphs"][number], color: SquarePaintInput["color"], fallback: string) =>
  glyph.colorRole ? color(`var(${glyph.colorRole}, ${glyph.color ?? "currentColor"})`) : glyph.color ?? fallback;

/**
 * Degree and minute ink of a cusp or body position: the wheel's own path
 * (`layoutDegMinPair` / `layoutAngloLongitudeRun` in draw-chart.ts), i.e.
 * `palette.positions` unless the Chart Style authors a colour for the class.
 */
function positionInk(wheel: WheelRenderStyle, classId: WheelAuthoringTypographyClass, font: string): string {
  return resolveWheelTypographyPaint(wheel, wheel.authoringTargetProfile, classId, wheel.authoringTargetRadius, {
    font, size: 1, color: wheel.palette.positions,
  }).color;
}

/** Minor-dignity marks beside a body glyph, as the wheel paints them. */
function paintDignityMarks(ctx: CanvasRenderingContext2D, input: SquarePaintInput, row: SquareRow, x: number, baseline: number, size: number, motionBounds?: SquareRect) {
  if (row.source.kind !== "planet") return;
  const seId = row.source.planet.seId;
  const planet = input.chart.planets.find((p) => p.seId === seId) ?? row.source.planet;
  const options = input.chart.options;
  if (!planet.minorDignityCount || !(options.showDignityGlyphs || options.showTermGlyphs || options.showFaceGlyphs)) return;
  const ink = bundledGlyphInkBounds(row.glyph, input.fonts.symbols, size);
  ctx.font = `${size}px ${input.fonts.symbols}`;
  const m = ink ? null : ctx.measureText(row.glyph);
  // Across: the glyph's own ink. Up and down: the row's glyph band (tallest ascent to deepest descent
  // of the chart's glyphs), so every planet's markers share one size and one height, as the layout reserves.
  const { glyphAsc, glyphDesc } = input.plan.metrics;
  const across = ink ? { x: x + ink.x, w: ink.w } : { x: x - m!.actualBoundingBoxLeft, w: m!.actualBoundingBoxLeft + m!.actualBoundingBoxRight };
  const bounds = { ...across, y: baseline - glyphAsc * size, h: (glyphAsc + glyphDesc) * size };
  const decoration = resolveMinorDignityDecoration(planet, bounds, size, {
    font: input.fonts.ui,
    dignityColor: input.wheel.palette.domicil,
    triplicityColor: triplicityElementColor(planet.primaryTriplicityElement, input.wheel.palette, Boolean(options.useZodiacElementColors)),
    motionBounds,
    pixelFloors: false,
    markerScale: squareLook(input.style).dignityMarkScale,
    measure: (text, markerSize, font, weight) => {
      const source = bundledGlyphInkBounds(text, font, markerSize, weight);
      if (source) return [source.w, source.h];
      ctx.save();
      ctx.font = `${weight ?? 400} ${Math.round(markerSize)}px ${font}`;
      const mt = ctx.measureText(text);
      ctx.restore();
      return [mt.actualBoundingBoxLeft + mt.actualBoundingBoxRight, mt.actualBoundingBoxAscent + mt.actualBoundingBoxDescent || markerSize];
    },
  }, options);
  decoration?.markers.forEach((marker) => paintTextMarker(ctx, marker));
}

/** Paint the figure: lines (lightest first), numerals, cell blocks, centre. */
export function paintSquareFigure(ctx: CanvasRenderingContext2D, input: SquarePaintInput): void {
  const { plan, chart, style, wheel, fonts } = input;
  const { palette } = wheel;
  if (plan.legacy) {
    paintSquareLegacy(ctx, { plan: plan.legacy, chart, palette, fonts });
    return;
  }
  const S = plan.frame.S;
  // textDim is the Roman numerals' ink only (they recede; decisions.md).
  const numeralInk = palette.textDim;
  const cuspInk = { degree: positionInk(wheel, "houses.inner.position.degree", fonts.ui), minute: positionInk(wheel, "houses.inner.position.minute", fonts.ui) };
  const bodyPositionInk = { degree: positionInk(wheel, "bodies.inner.position.degree", fonts.ui), minute: positionInk(wheel, "bodies.inner.position.minute", fonts.ui) };
  const signInk = (sign: number) => chart.options.signColors?.[sign] ?? palette.signs;
  ctx.save();
  ctx.lineCap = "butt";
  ctx.lineJoin = "miter";
  ctx.strokeStyle = palette.frame;
  // "Whole device pixels": widths rounded to device pixels (at least one), ends on the pixel grid
  // (pixel centres for odd widths), so every line is crisp at its weight.
  const snap = squareLook(style).lineSnap;
  const t = ctx.getTransform();
  const sx = Math.abs(t.a) || 1, sy = Math.abs(t.d) || 1;
  for (const weight of ["diagonal", "mid", "frame"] as const) {
    const width = squareStrokeWidth(weight, style, S);
    const device = Math.max(1, Math.round(width * sx));
    const o = snap && device % 2 ? 0.5 : 0;
    const at = (v: number, k: number, e: number) => snap ? (Math.round(v * k + e - o) + o - e) / k : v;
    ctx.lineWidth = snap ? device / sx : width;
    ctx.beginPath();
    for (const seg of plan.segments) {
      if (seg.weight !== weight) continue;
      ctx.moveTo(at(seg.from[0], sx, t.e), at(seg.from[1], sy, t.f));
      ctx.lineTo(at(seg.to[0], sx, t.e), at(seg.to[1], sy, t.f));
    }
    ctx.stroke();
  }
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = numeralInk;
  for (const numeral of plan.numerals) {
    ctx.font = `${numeral.size}px ${fonts.ui}`;
    ctx.textAlign = numeral.align;
    ctx.fillText(numeral.text, numeral.x, numeral.y);
  }
  const position = (size: SquareTextSizes, p: { deg: string; min: string; sign: number }, at: SquarePlacedPosition, ink: { degree: string; minute: string }) => {
    const { d, sg, mn } = size;
    ctx.font = `${d}px ${fonts.ui}`;
    ctx.textAlign = "right";
    ctx.fillStyle = ink.degree;
    ctx.fillText(`${p.deg}°`, at.degRight, at.baseline);
    ctx.font = `${sg}px ${fonts.symbols}`;
    ctx.textAlign = "center";
    ctx.fillStyle = signInk(p.sign);
    ctx.fillText(signGlyph(p.sign, plan.variant), at.signCenter, at.signBaseline ?? at.baseline);
    if (plan.minutes) {
      ctx.font = `${mn}px ${fonts.ui}`;
      ctx.textAlign = "left";
      ctx.fillStyle = ink.minute;
      ctx.fillText(`${p.min}′`, at.minLeft, at.minBaseline);
    }
  };
  // Row style "legacy": the old square's runs and markers, painted as the Legacy drawing paints them.
  const legacyRuns: SquareLegacyRun[] = [];
  const legacyDignity: SquareLegacyDignity[] = [];
  for (const cell of plan.cells) {
    position(cell.cusp.size, cell.cusp.row, cell.cusp, cuspInk);
    for (const placed of cell.rows) {
      const { row } = placed;
      if (placed.legacy) {
        legacyRuns.push(...placed.legacy.runs);
        if (placed.legacy.dignity) legacyDignity.push(placed.legacy.dignity);
        continue;
      }
      const { d, g } = cell.block;
      const ink = squareBodyInk(row, palette);
      ctx.fillStyle = ink;
      ctx.textAlign = "center";
      ctx.font = row.glyphFace === "symbol" ? `${g}px ${fonts.symbols}` : `${d}px ${fonts.ui}`;
      ctx.fillText(row.glyph, placed.glyphCenter, placed.baseline);
      // As the wheel: the mark from the glyph's right edge, its foot on the glyph's lowest ink;
      // its box goes to the dignity markers, which keep clear of it.
      const advance = ctx.measureText(row.glyph).width;
      const left = placed.glyphCenter - advance / 2;
      let motion: SquareRect | undefined;
      if (row.mark) {
        ctx.textAlign = "left";
        ctx.font = `${squareMarkSize(row.mark, cell.block.mark)}px ${fonts.ui}`;
        const m = ctx.measureText(row.mark);
        const x = Math.min(left + advance, placed.markLeft);
        ctx.fillText(row.mark, x, placed.markBaseline);
        motion = { x, y: placed.markBaseline - m.actualBoundingBoxAscent, w: m.width, h: m.actualBoundingBoxAscent + m.actualBoundingBoxDescent };
      }
      if (row.glyphFace === "symbol") paintDignityMarks(ctx, input, row, left, placed.baseline, g, motion);
      position(cell.block, row, placed, bodyPositionInk);
    }
  }
  if (legacyRuns.length) paintSquareLegacyRuns(ctx, { runs: legacyRuns, dignity: legacyDignity, chart, palette, fonts, pixelFloors: false });
  for (const line of plan.centre) {
    let x = line.x;
    for (const run of line.runs) {
      ctx.textAlign = "left";
      ctx.font = run.role === "glyph" ? `${line.size * line.glyphScale}px ${fonts.symbols}` : `${line.weight} ${line.size}px ${fonts.ui}`;
      // Every centre line in textBright; glyphs keep their own role.
      ctx.fillStyle = run.role === "glyph" && run.glyph ? glyphInk(run.glyph, input.color, palette.textBright) : palette.textBright;
      ctx.fillText(run.text, x, line.baseline);
      x += ctx.measureText(run.text).width;
    }
  }
  ctx.restore();
}

/** The Tiles plate: a rectangle at the corner diagonals' weight in the figure's line ink, on the device pixel grid as the figure's lines. */
export function paintSquarePlate(ctx: CanvasRenderingContext2D, input: { rect: { x: number; y: number; w: number; h: number }; style: SquareFigureStyle; S: number; ink: string }): void {
  const { rect, style, S } = input;
  const snap = squareLook(style).lineSnap;
  const t = ctx.getTransform();
  const k = Math.abs(t.a) || 1;
  const width = squareStrokeWidth("diagonal", style, S);
  const device = Math.max(1, Math.round(width * k));
  const o = snap && device % 2 ? 0.5 : 0;
  const at = (v: number, e: number) => snap ? (Math.round(v * k + e - o) + o - e) / k : v;
  const x0 = at(rect.x, t.e), y0 = at(rect.y, t.f), x1 = at(rect.x + rect.w, t.e), y1 = at(rect.y + rect.h, t.f);
  ctx.save();
  ctx.strokeStyle = input.ink;
  ctx.lineWidth = snap ? device / k : width;
  ctx.lineJoin = "miter";
  ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
  ctx.restore();
}

// ---------------------------------------------------------------- signals

/**
 * The signals list (term lord, lord of the year, station, phasis, cazimi,
 * eclipse and void rows: the overlay rows less the day/hour pair) as a
 * module in the Moon list's style, hanging from its heading rule.
 */
export function paintSquareSignals(ctx: CanvasRenderingContext2D, input: {
  box: SquareSignalsBox;
  rows: readonly OverlayInfoRow[];
  /** Heading above the rule (future list slots); the signals list has none, only its rule. */
  heading?: string;
  ruleWidth: number;
  textAscent: number;
  chart: Chart;
  palette: WheelRenderPalette;
  fonts: SquareFonts;
  color: (expression: string) => string;
}): void {
  const { box, rows, fonts, palette, chart } = input;
  const size = box.text;
  const row = size * 1.6;
  const first = box.ruleY + 0.75 * row + (input.textAscent * size) / 2;
  const primary = input.color("var(--aries-text-primary)");
  const muted = input.color("var(--aries-text-muted)");
  const signs: readonly string[] = chart.options.signVariant === 2 ? SIGN_GLYPHS_2 : SIGN_GLYPHS_1;
  const ink = (g: OverlayInfoRow["glyphs"][number]) => {
    if (g.kind === "sign") {
      const i = signs.indexOf(g.char);
      return chart.options.signColors?.[i] ?? palette.signs;
    }
    return glyphInk(g, input.color, muted);
  };
  ctx.save();
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.font = `500 ${Math.round(size * 1.05)}px ${fonts.ui}`;
  ctx.fillStyle = primary;
  if (input.heading) ctx.fillText(input.heading, box.x, first - 1.5 * row);
  // The heading rule takes the figure's line ink, as the other square modules do.
  ctx.strokeStyle = palette.frame;
  ctx.lineWidth = input.ruleWidth;
  ctx.beginPath();
  ctx.moveTo(box.x, box.ruleY);
  ctx.lineTo(box.x + box.w, box.ruleY);
  ctx.stroke();
  const glyphSize = Math.round(size * 1.15);
  const gap = size * 0.3;
  rows.forEach((r, i) => {
    const y = first + i * row;
    // Values right-aligned: glyphs, then the trailing text.
    const runs = r.glyphs.map((g) => ({ text: g.char, font: `${glyphSize}px ${fonts.symbols}`, fill: ink(g) }));
    if (r.trailing) runs.push({ text: r.trailing, font: `${size}px ${fonts.ui}`, fill: primary });
    const widths = runs.map((run) => { ctx.font = run.font; return ctx.measureText(run.text).width; });
    let x = box.x + box.w - widths.reduce((sum, w) => sum + w, 0) - gap * Math.max(0, runs.length - 1);
    // A label wider than its room shortens to a prefix and a full stop, as outer-ring names.
    ctx.font = `${size}px ${fonts.ui}`;
    const room = x - box.x - size * 0.6;
    let label = r.label;
    if (ctx.measureText(label).width > room) {
      const { prefix } = fitOuterLabelPrefix(label, (p) => ctx.measureText(`${p}.`).width <= room);
      label = prefix ? `${prefix}.` : "";
    }
    ctx.fillStyle = muted;
    ctx.fillText(label, box.x, y);
    runs.forEach((run, k) => {
      ctx.font = run.font;
      ctx.fillStyle = run.fill;
      ctx.fillText(run.text, x, y);
      x += widths[k] + gap;
    });
  });
  ctx.restore();
}

/** The overlay rows the signals list shows (everything but the planetary day and hour). */
export const squareSignalRows = (chart: Chart): OverlayInfoRow[] =>
  (chart.overlay?.rows ?? []).filter((row) => row.group === "header" || row.group === "signal");

// ---------------------------------------------------------------- hover

// Hover priorities as the wheel's: bodies above cusps.
const BODY_PRIORITY = 40;
const CUSP_PRIORITY = 20;

/**
 * The figure's hover zones: the region kinds the wheel registers for its
 * bodies and cusps, on the figure's painted rows, so the same hover flag,
 * inspector and pinning answer them.
 */
export function squareFigureHitRegions(plan: SquareFigurePlan, chart: Chart): ChartHitRegion[] {
  const regions: ChartHitRegion[] = [];
  // The plan may be retained from an earlier snapshot with the same rows:
  // region facts come from the chart being painted.
  const planets = new Map(chart.planets.map((p) => [p.seId, p]));
  const rect = (box: { x: number; y: number; w: number; h: number }) => ({
    left: box.x, top: box.y, width: box.w, height: box.h, x: box.x + box.w / 2, y: box.y + box.h / 2, r: 0,
  });
  const bodies: Array<{ row: SquareRow; box: SquareRect }> = plan.legacy?.bodies ?? plan.cells.flatMap((cell) => cell.rows.map((placed) => ({ row: placed.row, box: placed.box })));
  const cusps: Array<{ house: number; box: SquareRect }> = plan.legacy?.cusps ?? plan.cells.map((cell) => ({ house: cell.house, box: cell.cusp.box }));
  {
    for (const placed of bodies) {
      const { row } = placed;
      const zone = { ...rect(placed.box), priority: BODY_PRIORITY, chartRole: "primary" as const };
      const source = row.source;
      if (source.kind === "planet") {
        const planet = planets.get(source.planet.seId);
        if (!planet) continue;
        regions.push({
          kind: "planet", planetId: planet.id, seId: planet.seId,
          longitude: planet.longitude, latitude: planet.latitude, speed: planet.speed,
          house: planet.house, dignity: planet.dignity, minorDignityCount: planet.minorDignityCount,
          primaryTriplicityElement: planet.primaryTriplicityElement,
          blendMinorDignities: chart.options.blendMinorDignities, ...zone,
        });
      } else if (source.kind === "fortune" && chart.fortune) {
        regions.push({ kind: "fortune", longitude: chart.fortune.longitude, ...zone });
      } else if (source.kind === "vertex" && chart.vertex) {
        regions.push({ kind: "vertex", longitude: chart.vertex.longitude, house: chart.vertex.house, ...zone });
      } else if (source.kind === "syzygy" && chart.syzygy) {
        regions.push({ kind: "syzygy", longitude: chart.syzygy.longitude, house: chart.syzygy.house, label: chart.syzygy.label, ...zone });
      } else if (source.kind === "eclipse" && chart.eclipse) {
        regions.push({ kind: "eclipse", longitude: chart.eclipse.longitude, house: chart.eclipse.house, label: chart.eclipse.label, ...zone });
      }
    }
  }
  for (const cusp of cusps) {
    const longitude = chart.houses.cusps[cusp.house - 1];
    if (!Number.isFinite(longitude)) continue;
    const box = rect(cusp.box);
    regions.push({
      kind: "cusp", houseIndex: cusp.house, chartRole: "primary", longitude,
      x: box.x, y: box.y, r: 0, shape: "line", x1: box.x, y1: box.y, x2: box.x, y2: box.y, tolerance: 0,
      left: box.left, top: box.top, width: box.width, height: box.height, priority: CUSP_PRIORITY,
    });
  }
  return regions;
}
