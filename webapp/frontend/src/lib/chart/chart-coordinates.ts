// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Chart, ChartAngles, ChartRenderSnapshot } from "./types";
import { identityFrame, type WheelFrame } from "./wheel-projection";

export interface DrawingPoint {
  /** Absent in zodiacal scenes; null is an explicitly undefined projection. */
  drawingAngle?: number | null;
  mdo?: number;
  quadrant?: number;
}

/** Source longitude is never replaced by a projected coordinate. */
export function pointAngle(point: (DrawingPoint & { longitude: number }) | null | undefined): number {
  if (!point) return NaN;
  return point.drawingAngle === undefined ? point.longitude : point.drawingAngle ?? NaN;
}

export function drawingAngles(chart: Chart): ChartAngles {
  return chart.angles.drawing ? { ...chart.angles, ...chart.angles.drawing } : chart.angles;
}

export function drawingCusps(chart: Chart): number[] {
  return chart.houses.drawingCusps ?? chart.houses.cusps;
}

/**
 * An ascensional scene without equatorial signs uses the sign band as its
 * house band: twelve equal mundane sectors labelled by house, like the former
 * mundane chart view. Band radii are unchanged, so a mode switch never moves
 * the wheel.
 */
export function mundaneHouseBand(chart: Chart): boolean {
  return Boolean(chart.coordinateFrame) && !chart.coordinateFrame?.showEquatorialSigns;
}

/** Equatorial reference rays rotate with the RAMC; the house band follows the
 * structural mundane cross. */
export function referenceScaleFrame(chart: Chart, bodyFrame: WheelFrame): WheelFrame {
  return chart.coordinateFrame?.showEquatorialSigns ? identityFrame(chart.coordinateFrame.ramc + 90) : bodyFrame;
}

export function positionSignIndex(chart: Chart, drawingAngle: number): number | null {
  if (!chart.coordinateFrame) return Math.floor(((drawingAngle % 360 + 360) % 360) / 30);
  if (chart.coordinateFrame.readout !== 'equatorial-signs') return null;
  return Math.floor((((drawingAngle + chart.coordinateFrame.ramc + 90) % 360 + 360) % 360) / 30);
}

export function finitePointAngle(point: (DrawingPoint & { longitude: number }) | null | undefined): number | null {
  const angle = pointAngle(point);
  return Number.isFinite(angle) ? angle : null;
}

export function positionSignGlyph(chart: Chart, angle: number, glyph: (index: number, variant: 1 | 2) => string): string {
  const index = positionSignIndex(chart, angle);
  return index == null ? "" : glyph(index, chart.options.signVariant);
}

/** Capabilities are applied after live style drafts, leaving authored bands intact. */
export function constrainCoordinateChart(chart: Chart): Chart {
  const frame = chart.coordinateFrame;
  const housesOverride = chart.options.viewDisplayOverrides?.houses;
  if (!frame && housesOverride === undefined) return chart;
  const composition = chart.options.wheelComposition;
  const rings = composition?.rings.map(ring => ({...ring,
    enabled: ring.archetypeId === "houses" && housesOverride !== undefined ? housesOverride
      // Zodiac and degree bands keep their authored state: without equatorial
      // signs they become the house band and its mundane degree scale.
      : frame && (ring.archetypeId === "terms" || ring.archetypeId === "decans") ? false
      : ring.enabled,
  }));
  return {...chart, options: {...chart.options, ...(frame ? {showTerms: false, showDecans: false} : {}),
    ...(housesOverride !== undefined ? {showHouses: housesOverride} : {}),
    wheelComposition: composition && rings ? {...composition, rings} : composition}};
}

/** Only view-only/legacy snapshots, which carry no daemon presentation record
 * and no ascensional frame, still need the standalone mundane renderers. Chart
 * documents in either coordinate mode paint through the shared wheel. */
export function usesLegacyAscensionalRenderer(chart: ChartRenderSnapshot | null | undefined): boolean {
  return !chart?.document?.chartPresentation && !chart?.primaryChart.coordinateFrame;
}

/**
 * PDs-in-Chart terrestrial wheel: the Z ghosts of the zodiacal conjunctions
 * near the current arc (daemon `ascensional_scene.zodiacal_ghosts`). The
 * daemon sends only ghosts that stand apart from their body marker; each is
 * drawn at its exact angle as an index mark (`zodiacalGhostMarks`).
 */

export interface ZodiacalGhostInput {
  id: string;
  chartRole: string;
  semanticKey?: string;
  drawingAngle: number;
  glyph: string;
  glyphFont: "morinus" | "text";
}

export interface ZodiacalGhostPlacement {
  id: string;
  /** "inner" = fixed radix ring, "outer" = moving ring. */
  ring: "inner" | "outer";
  /** The exact tick angle: the point's drawing angle on the ring's scale. */
  angle: number;
  glyph: string;
  glyphFont: "morinus" | "text";
}

/** The ghosts the wheel paints: a finite angle, a known ring and a glyph;
 * one per point and degree (several list rows can share a promissor). */
export function zodiacalGhostPlacements(
  points: readonly ZodiacalGhostInput[] | undefined,
): ZodiacalGhostPlacement[] {
  const placements: ZodiacalGhostPlacement[] = [];
  const seen = new Set<string>();
  for (const point of points ?? []) {
    const ring = point.chartRole === "primary" ? "inner" : point.chartRole === "outer" ? "outer" : null;
    const glyph = point.glyph?.trim() ?? "";
    if (!ring || !glyph || !Number.isFinite(point.drawingAngle)) continue;
    const identity = `${ring}:${point.semanticKey ?? glyph}:${point.drawingAngle.toFixed(3)}`;
    if (seen.has(identity)) continue;
    seen.add(identity);
    placements.push({
      id: point.id,
      ring,
      angle: point.drawingAngle,
      glyph,
      glyphFont: point.glyphFont === "morinus" ? "morinus" : "text",
    });
  }
  return placements;
}

// Design "A — index line" (design-lab `paint/zodiacal-ghost.ts`).
/** Foot tick, as a share of the gap from the ring's scale to its glyph lane. */
export const ZODIACAL_GHOST_FOOT_FRACTION = 0.45;
/** Dot at the index line's end on the radix scale, × line width. */
export const ZODIACAL_GHOST_DOT_SCALE = 1.6;
/** Ghost glyph against the everyday outer glyph; the Z against the ghost glyph. */
export const ZODIACAL_GHOST_GLYPH_SCALE = 0.55;
export const ZODIACAL_GHOST_MARK_SCALE = 0.5;
/** Sideways shift of the glyph off its line, × glyph size. */
export const ZODIACAL_GHOST_GLYPH_SHIFT = 0.75;
/** Another ghost nearer than this (× glyph size) crowds the glyph's side. */
export const ZODIACAL_GHOST_CROWD_SPAN = 1.6;
/** Below this band (× glyph size) only the foot and index line are drawn. */
export const ZODIACAL_GHOST_MIN_BAND = 1.5;

export interface ZodiacalGhostGeometry {
  /** The moving ring's rim and the radix scale circle; the band lies between. */
  rim: number;
  radix: number;
  /** Rim to the inner edge of the everyday outer glyph lane. */
  outerLaneGap: number;
  /** Radix scale to the inner body leaders' glyph end. */
  innerLeaderGap: number;
  /** Everyday outer glyph size and the wheel's line width for the marks. */
  outerGlyphSize: number;
  lineWidth: number;
}

export interface ZodiacalGhostMark extends ZodiacalGhostPlacement {
  /** Radial foot tick at `angle`, from the ring's scale away from the band. */
  foot: readonly [number, number];
  /** Outer only: rim to radix scale at `angle`, ending in a dot there. */
  index: readonly [number, number] | null;
  dotRadius: number;
  /** Glyph centre in the band, beside the line; null when the band is too thin. */
  label: { radius: number; angle: number; size: number; markSize: number } | null;
}

const forwardDegrees = (from: number, to: number) => (((to - from) % 360) + 360) % 360;

/** Which side of its line a ghost's glyph takes: toward smaller angle (-1),
 * unless another ghost crowds that side and none the other. */
function crowdSide(angles: readonly number[], index: number, span: number): 1 | -1 {
  const angle = angles[index];
  const others = angles.filter((_other, at) => at !== index);
  const crowdedBefore = others.some((other) => { const d = forwardDegrees(other, angle); return d > 0 && d < span; });
  const crowdedAfter = others.some((other) => { const d = forwardDegrees(angle, other); return d > 0 && d < span; });
  return crowdedBefore && !crowdedAfter ? 1 : -1;
}

/** Pure geometry of the ghost marks: radii and angles only, in drawing degrees. */
export function zodiacalGhostMarks(
  ghosts: readonly ZodiacalGhostPlacement[],
  geometry: ZodiacalGhostGeometry,
): ZodiacalGhostMark[] {
  const { rim, radix, lineWidth } = geometry;
  const band = rim - radix;
  const size = geometry.outerGlyphSize * ZODIACAL_GHOST_GLYPH_SCALE;
  const midRadius = radix + band / 2;
  const hasBand = size > 0 && band >= size * ZODIACAL_GHOST_MIN_BAND;
  const degreesFor = (length: number) => (length / Math.max(1, midRadius)) * (180 / Math.PI);
  const span = degreesFor(size * ZODIACAL_GHOST_CROWD_SPAN);
  const shift = degreesFor(size * ZODIACAL_GHOST_GLYPH_SHIFT);
  const minFoot = lineWidth * 3;
  const outer = ghosts.filter((ghost) => ghost.ring === "outer").sort((a, b) => a.angle - b.angle);
  const inner = ghosts.filter((ghost) => ghost.ring === "inner").sort((a, b) => a.angle - b.angle);
  const outerAngles = outer.map((ghost) => ghost.angle);
  const innerAngles = inner.map((ghost) => ghost.angle);
  const outerSides = outer.map((_ghost, index) => crowdSide(outerAngles, index, span));
  const label = (angle: number, side: number) => (hasBand
    ? { radius: midRadius, angle: angle + shift * side, size, markSize: size * ZODIACAL_GHOST_MARK_SCALE }
    : null);
  const marks: ZodiacalGhostMark[] = outer.map((ghost, index) => ({
    ...ghost,
    foot: [rim, rim + Math.max(minFoot, geometry.outerLaneGap) * ZODIACAL_GHOST_FOOT_FRACTION],
    index: [rim, radix],
    dotRadius: lineWidth * ZODIACAL_GHOST_DOT_SCALE,
    label: label(ghost.angle, outerSides[index]),
  }));
  inner.forEach((ghost, index) => {
    // Mirrored across the band from a promissor ghost at (nearly) its angle.
    let partner = -1;
    let nearest = span;
    outer.forEach((other, at) => {
      const d = Math.min(forwardDegrees(other.angle, ghost.angle), forwardDegrees(ghost.angle, other.angle));
      if (d < nearest) { nearest = d; partner = at; }
    });
    const side = partner >= 0 ? -outerSides[partner] : crowdSide(innerAngles, index, span);
    marks.push({
      ...ghost,
      foot: [radix, radix - Math.max(minFoot, geometry.innerLeaderGap) * ZODIACAL_GHOST_FOOT_FRACTION],
      index: null,
      dotRadius: 0,
      label: label(ghost.angle, side),
    });
  });
  return marks;
}
