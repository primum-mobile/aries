// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Classic and Hamburg bi-wheels (Settings → Appearance → Bi-wheel style).
 *
 * A port of the design-lab painters `paint/classic-biwheel.ts` (Classic,
 * round 04) and `paint/biwheel-hamburg.ts` (Hamburg 27 and 20). The ordinary
 * renderer builds the chart facts (`BiwheelInput`: payload colours, palette,
 * fonts, daemon degree texts) and calls this module for paint and for hit
 * geometry, so hover, click and the inspector keep their semantic targets.
 *
 * `layoutBiwheel` is pure: one layout per snapshot and size feeds the
 * geometry layer (frame, ruler, houses, cusp labels), the dynamic layer (both
 * charts' bodies) and the hit regions.
 */

import { polar } from "./canvas-draw";
import { RETROGRADE_GLYPH } from "./glyphs";
import type { BiwheelDesign, BiwheelParams } from "./biwheel-style-params";
import type { WheelFrame } from "./wheel-projection";

type Pt = [number, number];
export type BiwheelAngleId = "asc" | "dsc" | "mc" | "ic";

export type BiwheelBody = Readonly<{
  role: "primary" | "outer";
  /** Planet id, `__fortune` etc., or `__asc` / `__dsc` / `__mc` / `__ic`. */
  key: string;
  angleId?: BiwheelAngleId;
  lon: number;
  glyph: string;
  glyphIsText: boolean;
  color: string;
  degText?: string;
  minText?: string;
  signGlyph?: string;
  signColor: string;
  retro: boolean;
  /** An outer-ring item of the outer chart (asteroid, Lot): its name may be
   * wider than a glyph, so the band's spread makes room for it. */
  ring?: boolean;
}>;

/** Degrees a band's ring-item names need at radius r, beyond a glyph's own room. */
function ringNameSep(points: readonly BiwheelBody[], r: number, font: string, size: number, measure: BiwheelMeasure): number {
  let width = 0;
  for (const pt of points) if (pt.ring && pt.glyphIsText) width = Math.max(width, measure(pt.glyph, font, size) * 1.05);
  return width / r * (180 / Math.PI);
}

/** A Chart Style line paint, resolved by the renderer for one wheel role. */
export type BiwheelLinePaint = Readonly<{ color: string; width: number; dash?: readonly number[]; opacity: number; lineCap?: CanvasLineCap }>;

/**
 * Classic's frame: the rim of the chart's own singleton wheel, so switching
 * between the singleton and the Classic bi-wheel keeps one diameter, and the
 * cusp wheel's line and text paints. Everything inside the rim is a fixed
 * share of it, whatever geometry the singleton uses.
 */
export type BiwheelClassicFrame = Readonly<{
  /** The singleton wheel's rim radius. */
  rim: number;
  /** The cusp wheel's cusp tick length, as a share of the rim. */
  cuspTickScale: number;
  lines: Readonly<Record<"rim" | "cuspInner" | "bandSplit" | "hubOuter" | "hubInner" | "houseCusp" | "axis" | "cuspTick" | "bodyTick", BiwheelLinePaint>>;
  text: Readonly<Record<"houseNumber" | "cuspPosition" | "natalPosition" | "transitPosition", string>>;
}>;

export type BiwheelPosition = Readonly<{ lon: number; degText?: string; minText?: string; signGlyph?: string; signColor: string }>;

export type BiwheelInput = Readonly<{
  center: Pt;
  /** The radius the bi-wheel may paint to: the chart's outer paint envelope. */
  frameRadius: number;
  frame: WheelFrame;
  natal: readonly BiwheelBody[];
  transit: readonly BiwheelBody[];
  /** The natal angles (heavy Hamburg axes); empty for an untimed chart. */
  axes: ReadonlyArray<BiwheelPosition & { angleId: BiwheelAngleId; label: string }>;
  /** The natal house cusps, house 1 first; empty when houses are off. */
  cusps: ReadonlyArray<BiwheelPosition & { houseIndex: number }>;
  signs: ReadonlyArray<{ glyph: string; color: string }>;
  terms: ReadonlyArray<{ boundaryLon: number; rulerLon: number; glyph: string; color: string }> | null;
  decans: ReadonlyArray<{ rulerLon: number; glyph: string; color: string }> | null;
  showPositions: boolean;
  showMinutes: boolean;
  showOuterPositions: boolean;
  showOuterMinutes: boolean;
  fonts: Readonly<{ ui: string; symbols: string }>;
  /** Classic only: the singleton wheel's frame and paints. */
  classic?: BiwheelClassicFrame;
  colors: Readonly<{ frame: string; houses: string; positions: string; houseNums: string; angles: string; background: string }>;
}>;

export type BiwheelText = { s: string; x: number; y: number; font: string; size: number; color: string; ink: number; halo: boolean; w: number };
type Stroke = { pts: Pt[]; width: number; color: string; dash?: readonly number[]; alpha: number; cap?: CanvasLineCap };
type Circle = { r: number; width: number; color: string; alpha: number; dotted: boolean; dash?: readonly number[]; cap?: CanvasLineCap };
type Group = { circles: Circle[]; strokes: Stroke[]; texts: BiwheelText[] };
export type BiwheelBox = { x: number; y: number; w: number; h: number };

export type BiwheelLayout = Readonly<{
  geometry: Group;
  dynamic: Group;
  halo: { on: boolean; color: string; width: number };
  bodies: ReadonlyArray<{ role: "primary" | "outer"; key: string; angleId?: BiwheelAngleId; anchor: Pt; box: BiwheelBox; leader: Array<{ start: Pt; end: Pt }> }>;
  cusps: ReadonlyArray<{ houseIndex: number; start: Pt; end: Pt }>;
  houseNumbers: ReadonlyArray<{ houseIndex: number; anchor: Pt; box: BiwheelBox }>;
  axes: ReadonlyArray<{ angleId: BiwheelAngleId; start: Pt; end: Pt; label?: BiwheelBox }>;
  /** Classic: its band edges, for the singleton wheel's field fills. */
  fields?: Readonly<{ rim: number; cusp: number; hub: number; hubInner: number }>;
}>;

/** Text advance width for a font family at a pixel size. */
export type BiwheelMeasure = (text: string, font: string, size: number) => number;

/** The mockups paint R at 0.44 of the canvas side: R is 0.88 of the frame. */
const R_OF_FRAME = 0.88;
/** Line weights are pixels at the mockups' R (1000 px canvas). */
const REFERENCE_R = 440;

const norm = (deg: number) => ((deg % 360) + 360) % 360;
const pad2 = (text: string) => text.padStart(2, "0");

/** Spread display angles so neighbours keep `sep` degrees apart: crowded
 * clusters are laid out evenly, centred on their mean true longitude. */
export function spreadLongitudes(lons: readonly number[], sep: number): number[] {
  const n = lons.length;
  if (n === 0) return [];
  const sorted = lons.map((lon, i) => ({ lon: norm(lon), i })).sort((a, b) => a.lon - b.lon);
  // Start the sweep after the widest empty gap so no cluster straddles the seam.
  // Two points at one longitude (Moon and Syzygy at the syzygy) have no gap; only
  // a lone point's gap to itself is the whole circle.
  let start = 0;
  let widest = -1;
  for (let k = 0; k < n; k++) {
    const gap = n === 1 ? 360 : norm(sorted[(k + 1) % n].lon - sorted[k].lon);
    if (gap > widest) { widest = gap; start = (k + 1) % n; }
  }
  const base = sorted[start].lon;
  const order = sorted.map((_, k) => sorted[(start + k) % n]).map((o) => ({ ...o, lon: base + norm(o.lon - base) }));
  type Cluster = { members: typeof order; centre: number };
  const clusters: Cluster[] = order.map((o) => ({ members: [o], centre: o.lon }));
  const first = (c: Cluster) => c.centre - ((c.members.length - 1) * sep) / 2;
  const last = (c: Cluster) => c.centre + ((c.members.length - 1) * sep) / 2;
  for (let merged = true; merged;) {
    merged = false;
    for (let k = 0; k + 1 < clusters.length; k++) {
      if (first(clusters[k + 1]) - last(clusters[k]) < sep) {
        const members = [...clusters[k].members, ...clusters[k + 1].members];
        const centre = members.reduce((sum, o) => sum + o.lon, 0) / members.length;
        clusters.splice(k, 2, { members, centre });
        merged = true;
        break;
      }
    }
  }
  const result = new Array<number>(n);
  for (const c of clusters) c.members.forEach((o, k) => { result[o.i] = first(c) + k * sep; });
  return result;
}

type Builder = {
  at: (lon: number, r: number) => Pt;
  group: Group;
  text: (s: string, at: Pt, font: string, size: number, color: string, ink?: number, halo?: boolean) => BiwheelText;
  line: (pts: Pt[], width: number, color: string) => void;
  circle: (r: number, width: number, color: string, alpha?: number, dotted?: boolean) => void;
  /** A line in a resolved Chart Style paint. */
  paintLine: (pts: Pt[], paint: BiwheelLinePaint) => void;
  paintCircle: (r: number, paint: BiwheelLinePaint) => void;
};

function builder(input: BiwheelInput, group: Group, measure: BiwheelMeasure): Builder {
  const at = (lon: number, r: number) => polar(input.center, r, lon, input.frame);
  return {
    at,
    group,
    text: (s, [x, y], font, size, color, ink = 0, halo = true) => {
      const label = { s, x, y, font, size, color, ink, halo, w: measure(s, font, size) };
      group.texts.push(label);
      return label;
    },
    line: (pts, width, color) => { group.strokes.push({ pts, width, color, alpha: 1 }); },
    circle: (r, width, color, alpha = 1, dotted = false) => { group.circles.push({ r, width, color, alpha, dotted }); },
    paintLine: (pts, paint) => {
      group.strokes.push({ pts, width: paint.width, color: paint.color, dash: paint.dash, alpha: paint.opacity, cap: paint.lineCap });
    },
    paintCircle: (r, paint) => {
      group.circles.push({ r, width: paint.width, color: paint.color, alpha: paint.opacity, dotted: false, dash: paint.dash, cap: paint.lineCap });
    },
  };
}

const boxOf = (label: BiwheelText): BiwheelBox => ({ x: label.x - label.w / 2, y: label.y - label.size / 2, w: label.w, h: label.size });
const emptyGroup = (): Group => ({ circles: [], strokes: [], texts: [] });

export function layoutBiwheel(input: BiwheelInput, design: BiwheelDesign, params: BiwheelParams, measure: BiwheelMeasure): BiwheelLayout {
  return design === "classic" ? layoutClassic(input, params, measure) : layoutHamburg(input, params, measure);
}

function layoutClassic(input: BiwheelInput, p: BiwheelParams, measure: BiwheelMeasure): BiwheelLayout {
  const frame = input.classic;
  if (!frame) throw new Error("Classic bi-wheel needs the singleton wheel frame");
  const geometry = emptyGroup();
  const dynamic = emptyGroup();
  const g = builder(input, geometry, measure);
  const d = builder(input, dynamic, measure);
  const { fonts, colors } = input;
  const { lines, text } = frame;
  // The singleton wheel's rim; the cusp band, hub and both body bands are fixed shares of it.
  const R = frame.rim;
  const rRim = R;
  const rCusp = R * (1 - p["cusp-ring"]);
  const rHub = R * p.hub;
  const rHubIn = rHub - R * p["hub-ring"];
  const band = (rCusp - rHub) / 2;
  const rMid = rHub + band;

  g.paintCircle(rRim, lines.rim);
  g.paintCircle(rCusp, lines.cuspInner);
  g.paintCircle(rMid, lines.bandSplit);
  g.paintCircle(rHub, lines.hubOuter);
  g.paintCircle(rHubIn, lines.hubInner);
  // House lines: hub ring through both bands to the cusp band; the natal
  // angles are the singleton's heavier angle rays.
  const isAxis = (lon: number) => input.axes.some((axis) => Math.abs(((lon - axis.lon + 540) % 360) - 180) < 0.01);
  const cusps = input.cusps.map((cusp) => ({ houseIndex: cusp.houseIndex, start: g.at(cusp.lon, rHubIn), end: g.at(cusp.lon, rCusp) }));
  input.cusps.forEach((cusp, index) => {
    if (!isAxis(cusp.lon)) g.paintLine([cusps[index].start, cusps[index].end], lines.houseCusp);
  });
  const axes = input.axes.map((axis) => {
    const start = g.at(axis.lon, rHubIn);
    const end = g.at(axis.lon, rCusp);
    g.paintLine([start, end], lines.axis);
    return { angleId: axis.angleId, start, end };
  });
  // Cusp ticks past the rim, at the cusp wheel's length (capped by the cusp band).
  const tickEnd = rRim + Math.min(R * frame.cuspTickScale / 4, (rRim - rCusp) / 8);
  for (const cusp of input.cusps) g.paintLine([g.at(cusp.lon, rRim), g.at(cusp.lon, tickEnd)], lines.cuspTick);
  const houseNumbers = houseNumberLabels(g, input, (rHub + rHubIn) / 2, R * 0.042, text.houseNumber);

  // Cusp band: degree · sign · minute straddling each cusp.
  const ringR = (rCusp + rRim) / 2;
  const ringText = R * 0.03;
  const ringSign = R * 0.05;
  for (const cusp of input.cusps) cuspLabel(g, input, cusp, ringR, ringText, ringSign, p["ring-weight"], text.cuspPosition);

  // Positions: glyph at the band's outer edge, then degree, sign, minute inward.
  const glyphSize = R * p.glyph;
  const textSize = R * p.text;
  const signSize = R * p.sign;
  const bodies: Array<BiwheelLayout["bodies"][number]> = [];
  const paintBand = (points: readonly BiwheelBody[], rOut: number, positions: boolean, minutes: boolean, numColor: string) => {
    const rows = [rOut - band * 0.17, rOut - band * 0.4, rOut - band * 0.6, rOut - band * 0.8];
    const sep = Math.max(Math.max(glyphSize * 1.05 / rows[0], textSize * 1.9 / rows[3]) * (180 / Math.PI),
      ringNameSep(points, rows[0], fonts.ui, glyphSize * 0.62, measure));
    const shown = spreadLongitudes(points.map((pt) => pt.lon), sep);
    points.forEach((pt, i) => {
      const lon = shown[i];
      // Tick at the true longitude on the band's outer circle, in the singleton's leader paint.
      const tick = { start: d.at(pt.lon, rOut), end: d.at(pt.lon, rOut - band * 0.05) };
      d.paintLine([tick.start, tick.end], lines.bodyTick);
      const anchor = d.at(lon, rows[0]);
      const glyph = pt.glyphIsText
        ? d.text(pt.glyph, anchor, fonts.ui, glyphSize * 0.62, pt.color, pt.angleId ? p["angle-weight"] : 0)
        : d.text(pt.glyph, anchor, fonts.symbols, glyphSize, pt.color);
      if (positions) {
        if (pt.degText != null) d.text(`${pt.degText}°`, d.at(lon, rows[1]), fonts.ui, textSize, numColor, p["num-weight"]);
        if (pt.signGlyph) d.text(pt.signGlyph, d.at(lon, rows[2]), fonts.symbols, signSize, pt.signColor);
        if (minutes && pt.minText != null) d.text(`${pad2(pt.minText)}'`, d.at(lon, rows[3]), fonts.ui, textSize * 0.85, numColor, p["num-weight"]);
      }
      if (pt.retro) d.text(RETROGRADE_GLYPH, d.at(lon + sep * 0.42, rows[0] - glyphSize * 0.55), fonts.symbols, textSize * 0.8, numColor);
      bodies.push({ role: pt.role, key: pt.key, angleId: pt.angleId, anchor, box: boxOf(glyph), leader: [tick] });
    });
  };
  paintBand(input.natal, rMid, input.showPositions, input.showMinutes, text.natalPosition);
  paintBand(input.transit, rCusp, input.showOuterPositions, input.showOuterMinutes, text.transitPosition);
  return {
    geometry, dynamic, halo: { on: false, color: colors.background, width: 0 }, bodies, cusps, houseNumbers, axes,
    fields: { rim: rRim, cusp: rCusp, hub: rHub, hubInner: rHubIn },
  };
}

function houseNumberLabels(g: Builder, input: BiwheelInput, r: number, size: number, color = input.colors.houseNums): BiwheelLayout["houseNumbers"] {
  return input.cusps.map((cusp, i) => {
    const next = input.cusps[(i + 1) % input.cusps.length].lon;
    const anchor = g.at(cusp.lon + norm(next - cusp.lon) / 2, r);
    const label = g.text(String(cusp.houseIndex), anchor, input.fonts.ui, size, color);
    return { houseIndex: cusp.houseIndex, anchor, box: boxOf(label) };
  });
}

/** Degree · sign · minute centred on a cusp at radius r. */
function cuspLabel(g: Builder, input: BiwheelInput, cusp: BiwheelPosition, r: number, textSize: number, signSize: number, ink: number,
  color = input.colors.positions) {
  if (cusp.signGlyph) g.text(cusp.signGlyph, g.at(cusp.lon, r), input.fonts.symbols, signSize, cusp.signColor);
  const offset = (signSize * 0.75 + textSize * 1.1) / r * (180 / Math.PI);
  if (cusp.degText != null) g.text(`${pad2(cusp.degText)}°`, g.at(cusp.lon - offset, r), input.fonts.ui, textSize, color, ink);
  if (cusp.minText != null) g.text(`${pad2(cusp.minText)}'`, g.at(cusp.lon + offset, r), input.fonts.ui, textSize, color, ink);
}

/** Degree, sign and minute rows past the glyph, in text sizes. */
const STACK = [0.8, 2.0, 3.2];
/** Round 20's stack rows, kept for Hamburg 20. */
const STACK_R20 = [0.8, 2.05, 3.3];

function layoutHamburg(input: BiwheelInput, p: BiwheelParams, measure: BiwheelMeasure): BiwheelLayout {
  const geometry = emptyGroup();
  const dynamic = emptyGroup();
  const g = builder(input, geometry, measure);
  const d = builder(input, dynamic, measure);
  const { colors, fonts } = input;
  const r20 = p["r20-geom"] >= 0.5;
  const stackRows = r20 ? STACK_R20 : STACK;
  const R0 = input.frameRadius * R_OF_FRAME;
  const R = R0 * p.size;
  const px = R0 / REFERENCE_R;
  const stroke = p.stroke * px;
  const heavy = stroke * p.heavy;
  const medium = stroke * p.medium;
  const hair = stroke * p.hair;

  // Geometry, inside out: hub, natal band, ruler, transit band, open cusp labels.
  const rHub = R * p.hub;
  const rHubIn = rHub - R * p["hub-ring"];
  const labelBand = R * p["cusp-ring"];
  const scaleW = R * p.scale;
  const gap = R * p["c-gap"];
  // Bands are sized for at least the band leader, so a shorter leader moves only the glyphs.
  const bandGap = Math.max(gap, R * p["band-leader"]);
  const syncGlyphs = p["sync-glyphs"] >= 0.5;
  const natalGlyph = R * p.glyph;
  const outerGlyph = R * (syncGlyphs ? p.glyph : p["c-glyph"]);
  const outerBandGlyph = Math.max(outerGlyph, R * p["c-glyph"]);
  const stackDepth = R * p.text * (stackRows[2] + 0.5);
  const natalNeed = bandGap + natalGlyph + stackDepth;
  const rZ0 = r20 ? rHub + Math.max((R - labelBand - rHub - scaleW) / 2, natalNeed + R * 0.02) : rHub + natalNeed + R * p["hub-air"];
  const rZ1 = rZ0 + scaleW;
  const stackEnd = rZ1 + bandGap + outerBandGlyph + stackDepth;
  // Outer circle: None keeps the open ends, Circle ends the house lines on it,
  // Spikes lets each line poke out past it as a cusp spike.
  const outerMode = Math.round(p.outer);
  const spike = outerMode === 2 ? R * p.spike : 0;
  const reach = stackEnd + R * p.reach;
  const openReach = R - labelBand + R * p.reach;
  const rOuter = r20 ? Math.max(openReach - spike, stackEnd) : stackEnd + R * 0.004 + R * p["circle-air"];
  const lineEnd = r20 ? (outerMode === 0 ? openReach : Math.max(openReach, rOuter + spike)) : outerMode === 0 ? reach : rOuter + spike;
  const shortAxes = p["short-axes"] >= 0.5;
  const axisEnd = r20
    ? (shortAxes && outerMode !== 0 ? rOuter + spike * 1.3 : lineEnd)
    : outerMode === 0 ? reach : rOuter + spike * (shortAxes ? 1.3 : 1);

  // Ruler: decans strip, zodiac ruler, terms strip, inside out, in one fixed width.
  const terms = input.terms;
  const decans = input.decans;
  const subW = scaleW * p.sub;
  const zodiacW = scaleW - (terms ? subW : 0) - (decans ? subW : 0);
  const c0 = rZ0 + (decans ? subW : 0);
  const c1 = c0 + zodiacW;
  if (decans) {
    for (let k = 0; k < 36; k++) if (k % 3) g.line([g.at(k * 10, rZ0), g.at(k * 10, c0)], hair, colors.frame);
    for (const decan of decans) g.text(decan.glyph, g.at(decan.rulerLon, (rZ0 + c0) / 2), fonts.symbols, subW * 0.78, decan.color, 0, false);
    g.circle(c0, hair, colors.frame);
  }
  if (terms) {
    for (const term of terms) {
      if (norm(term.boundaryLon) % 30 > 1e-6) g.line([g.at(term.boundaryLon, c1), g.at(term.boundaryLon, rZ1)], hair, colors.frame);
      g.text(term.glyph, g.at(term.rulerLon, (c1 + rZ1) / 2), fonts.symbols, subW * 0.78, term.color, 0, false);
    }
  }
  // Degree ticks hang from the zodiac strip's outer edge (the Hamburg ruler).
  const tick10 = zodiacW * p.tick;
  const fine = p.fine >= 0.5;
  for (let deg = 0; deg < 360; deg += fine ? 1 : 5) {
    if (deg % 30 === 0) continue;
    const len = tick10 * (deg % 10 === 0 ? 1 : deg % 5 === 0 ? 0.7 : 0.4);
    g.line([g.at(deg, c1), g.at(deg, c1 - len)], hair, colors.frame);
  }
  const rulerSign = Math.min(R * p["scale-sign"], (zodiacW - tick10) * 0.82);
  const rulerSignR = c0 + (zodiacW - tick10) * 0.5;
  input.signs.forEach((sign, index) => g.text(sign.glyph, g.at(index * 30 + 15, rulerSignR), fonts.symbols, rulerSign, sign.color));
  for (let sign = 0; sign < 12; sign++) g.line([g.at(sign * 30, rZ0), g.at(sign * 30, rZ1)], medium, colors.frame);
  g.circle(rZ0, medium, colors.frame);
  g.circle(rZ1, medium, colors.frame);
  if (terms) g.circle(c1, medium, colors.frame);

  // Hub with house numbers.
  g.circle(rHub, medium, colors.frame);
  g.circle(rHubIn, medium, colors.frame);
  const houseNumbers = houseNumberLabels(g, input, (rHub + rHubIn) / 2, R * 0.042);

  // House lines: hairline, open past the transit band; the ruler stays clean.
  // The four axes are drawn heavy at the angles' own longitudes.
  const isAxis = (lon: number) => input.axes.some((axis) => Math.abs(((lon - axis.lon + 540) % 360) - 180) < 0.01);
  const cusps: Array<BiwheelLayout["cusps"][number]> = [];
  for (const cusp of input.cusps) {
    const inner = [g.at(cusp.lon, rHubIn), g.at(cusp.lon, rZ0)] as Pt[];
    const outer = [g.at(cusp.lon, rZ1), g.at(cusp.lon, isAxis(cusp.lon) ? axisEnd : lineEnd)] as Pt[];
    cusps.push({ houseIndex: cusp.houseIndex, start: outer[0], end: outer[1] });
    if (isAxis(cusp.lon)) continue;
    g.line(inner, hair, colors.houses);
    g.line(outer, hair, colors.houses);
  }
  const axes: Array<{ angleId: BiwheelLayout["axes"][number]["angleId"]; start: Pt; end: Pt; label?: BiwheelBox }> = [];
  for (const axis of input.axes) {
    g.line([g.at(axis.lon, rHubIn), g.at(axis.lon, rZ0)], heavy, colors.frame);
    const start = g.at(axis.lon, rZ1);
    const end = g.at(axis.lon, axisEnd);
    g.line([start, end], heavy, colors.frame);
    axes.push({ angleId: axis.angleId, start, end });
  }

  if (outerMode > 0) {
    const ink = p["circle-ink"];
    g.circle(rOuter, p["circle-heavy"] >= 0.5 ? medium : hair, colors.frame, ink >= 0.999 ? 1 : ink, p.dotted >= 0.5);
  }

  // Open cusp labels just past the axes' ends; quiet cusp digits: regular
  // weight, one type step under the planet degrees.
  const quiet = p["quiet-cusps"] >= 0.5;
  const ringInk = quiet ? 0 : p["ring-weight"];
  const ringText = r20 ? R * 0.03 : R * p.text * (quiet ? 0.85 : 1);
  const ringSign = R * 0.05;
  const labelR = r20
    ? Math.max(lineEnd + R * 0.04, R - labelBand / 2, stackEnd + R * 0.045)
    : axisEnd + ringSign * 0.5 + labelBand * 0.1;
  // The natal angles are named at their axis ends (Hamburg's "A 4°", "M 27°").
  input.axes.forEach((axis, index) => {
    const size = ringText * 1.1;
    const w = measure(axis.label, fonts.ui, size);
    // Clear the sign glyph by the name's own extent along the axis direction.
    const [ux, uy] = g.at(axis.lon, 1);
    const cosT = Math.abs(ux - input.center[0]);
    const sinT = Math.abs(uy - input.center[1]);
    const r = labelR + ringSign * 0.55 + R * 0.008 + cosT * w * 0.5 + sinT * size * 0.5;
    const label = g.text(axis.label, g.at(axis.lon, r), fonts.ui, size, colors.angles, p["angle-weight"]);
    axes[index].label = boxOf(label);
  });
  for (const cusp of input.cusps) if (!isAxis(cusp.lon)) cuspLabel(g, input, cusp, labelR, ringText, ringSign, ringInk);
  for (const axis of input.axes) cuspLabel(g, input, axis, labelR, ringText, ringSign, ringInk);

  // Positions on straight diagonal leaders: a short tick at the exact degree
  // on the ruler edge, then one straight line to the spread glyph; degree,
  // sign and minute continue away from the ruler. Natal inward, transits outward.
  const textSize = R * p.text;
  const signSize = R * p.sign;
  const bodies: Array<BiwheelLayout["bodies"][number]> = [];
  const paintBand = (points: readonly BiwheelBody[], from: number, dir: 1 | -1, size: number, positions: boolean, minutes: boolean) => {
    const rG = from + dir * (gap + size * 0.5);
    const stack = rG + dir * size * 0.5;
    const rows = [rG, ...stackRows.map((f) => stack + dir * textSize * f)];
    // Angular room each row needs at its own radius: glyph, degree, sign, minute.
    const widths = [size * 1.05, textSize * 1.7, signSize * 1.15, textSize * 1.5];
    const sep = Math.max(Math.max(...rows.map((r, k) => widths[k] / r)) * (180 / Math.PI),
      ringNameSep(points, rows[0], fonts.ui, size * 0.62, measure));
    const shown = spreadLongitudes(points.map((pt) => pt.lon), sep);
    const rEnd = rG - dir * size * 0.62;
    const tick0 = R * 0.02;
    points.forEach((pt, i) => {
      const lon = shown[i];
      const foot = d.at(pt.lon, from);
      const knee = d.at(pt.lon, from + dir * tick0);
      const tip = d.at(lon, rEnd);
      d.line([foot, knee, tip], stroke, pt.color);
      const anchor = d.at(lon, rows[0]);
      const glyph = pt.glyphIsText
        ? d.text(pt.glyph, anchor, fonts.ui, size * 0.62, pt.color, pt.angleId ? p["angle-weight"] : 0)
        : d.text(pt.glyph, anchor, fonts.symbols, size, pt.color);
      if (positions) {
        if (pt.degText != null) d.text(`${pt.degText}°`, d.at(lon, rows[1]), fonts.ui, textSize, colors.positions, p["num-weight"]);
        if (pt.signGlyph) d.text(pt.signGlyph, d.at(lon, rows[2]), fonts.symbols, signSize, pt.signColor);
        if (minutes && pt.minText != null) d.text(`${pad2(pt.minText)}'`, d.at(lon, rows[3]), fonts.ui, textSize * 0.85, colors.positions, p["num-weight"]);
      }
      if (pt.retro) d.text(RETROGRADE_GLYPH, d.at(lon + sep * 0.42, rows[0] + (dir > 0 ? -1 : 1) * size * 0.55), fonts.symbols, textSize * 0.8, colors.positions);
      bodies.push({ role: pt.role, key: pt.key, angleId: pt.angleId, anchor, box: boxOf(glyph), leader: [{ start: foot, end: knee }, { start: knee, end: tip }] });
    });
  };
  // The natal angles are the named axes, so the natal band carries bodies only.
  paintBand(input.natal.filter((pt) => !pt.angleId), rZ0, -1, natalGlyph, input.showPositions, input.showMinutes);
  paintBand(input.transit, rZ1, 1, outerGlyph, input.showOuterPositions, input.showOuterMinutes);
  return {
    geometry, dynamic,
    halo: { on: p.halo >= 0.5, color: colors.background, width: R * 0.0046 * 2 },
    bodies, cusps, houseNumbers, axes,
  };
}

/** Paint one layer's group: circles and lines first, then label halos, then the labels. */
export function paintBiwheelGroup(ctx: CanvasRenderingContext2D, input: BiwheelInput, layout: BiwheelLayout, layer: "geometry" | "dynamic"): void {
  const group = layout[layer];
  ctx.save();
  ctx.lineCap = "butt";
  ctx.lineJoin = "round";
  for (const circle of group.circles) {
    ctx.globalAlpha = circle.alpha;
    ctx.lineWidth = circle.width;
    ctx.strokeStyle = circle.color;
    ctx.setLineDash(circle.dash ? [...circle.dash] : []);
    // A dotted Chart Style pattern is zero-length dashes drawn with round caps.
    ctx.lineCap = circle.cap ?? "butt";
    if (circle.dotted) {
      // Round-capped dots, a gap of about four line widths between them.
      ctx.lineCap = "round";
      ctx.setLineDash([0.01, circle.width * 4]);
    }
    ctx.beginPath();
    ctx.arc(input.center[0], input.center[1], circle.r, 0, Math.PI * 2);
    ctx.stroke();
    if (circle.dotted) ctx.setLineDash([]);
  }
  ctx.globalAlpha = 1;
  // Batch lines that share a paint into one path.
  const batches = new Map<string, Stroke[]>();
  for (const stroke of group.strokes) {
    const key = `${stroke.width}|${stroke.color}|${stroke.alpha}|${stroke.dash?.join(",") ?? ""}|${stroke.cap ?? ""}`;
    const batch = batches.get(key);
    if (batch) batch.push(stroke);
    else batches.set(key, [stroke]);
  }
  for (const batch of batches.values()) {
    ctx.lineWidth = batch[0].width;
    ctx.strokeStyle = batch[0].color;
    ctx.globalAlpha = batch[0].alpha;
    ctx.setLineDash(batch[0].dash ? [...batch[0].dash] : []);
    ctx.lineCap = batch[0].cap ?? "butt";
    ctx.beginPath();
    for (const stroke of batch) {
      ctx.moveTo(stroke.pts[0][0], stroke.pts[0][1]);
      for (let k = 1; k < stroke.pts.length; k++) ctx.lineTo(stroke.pts[k][0], stroke.pts[k][1]);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  ctx.setLineDash([]);
  ctx.lineCap = "butt";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  const font = (label: BiwheelText) => `normal 400 ${label.size}px ${label.font}`;
  if (layout.halo.on) {
    // A background halo interrupts the lines under each label.
    ctx.strokeStyle = layout.halo.color;
    for (const label of group.texts) {
      if (!label.halo) continue;
      ctx.font = font(label);
      ctx.lineWidth = layout.halo.width + label.ink * label.size;
      ctx.strokeText(label.s, label.x, label.y);
    }
  }
  for (const label of group.texts) {
    ctx.font = font(label);
    ctx.fillStyle = label.color;
    if (label.ink > 0) {
      // Added ink: a same-colour outline gives UI-font numbers the glyphs' stroke weight.
      ctx.lineWidth = label.ink * label.size;
      ctx.strokeStyle = label.color;
      ctx.strokeText(label.s, label.x, label.y);
    }
    ctx.fillText(label.s, label.x, label.y);
  }
  ctx.restore();
}
