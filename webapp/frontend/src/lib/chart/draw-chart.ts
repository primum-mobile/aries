import { drawingAngles, drawingCusps, finitePointAngle, mundaneHouseBand, pointAngle, positionSignGlyph, positionSignIndex, referenceScaleFrame, zodiacalGhostMarks, zodiacalGhostPlacements, type ZodiacalGhostGeometry } from "./chart-coordinates";
import { resolveWheelArrowGeometry } from "./wheel-render-style";
import { hasRelationshipCornerInformation, informationDisplayChart, informationCornerClass, traditionalCenterInformationGeometry } from "./chart-overlay-lines";
import { ringEnabled, type WheelRingArchetypeId } from "./wheel-composition";
// SPDX-FileCopyrightText: Morinus contributors
// SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
// SPDX-License-Identifier: GPL-3.0-or-later
// Modified for Aries in 2026 by Max Lange.

/**
 * Literal-ish port of the classic single-wheel path in graphchart.py.
 * Geometry, draw order, integer-ish placement, and overlap shifting follow the
 * desktop renderer closely enough for the web canvas to line up the same way.
 */

import { CanvasDraw, polar, type LineOpts, type TextOpts } from "./canvas-draw";
import { radialInkGapDistance, type InkContour } from "./text-ink-gap";
import { fitOuterLabelPrefix, outerLabelCandidates } from "./outer-label-names";
import { DEFAULT_MORINUS_TEXT_FONT } from "./chart-fonts";
import { DEFAULT_SYMBOL_FONT, SYMBOL_FONT_SAMPLE_TEXT, fontStackFamilies, glyphSetFaceSettled, isAssetGlyphSetFamily } from "./symbol-font";
import { layoutBiwheel, paintBiwheelGroup, type BiwheelAngleId, type BiwheelBody, type BiwheelClassicFrame, type BiwheelLinePaint, type BiwheelInput, type BiwheelLayout, type BiwheelMeasure } from "./biwheel-style-wheel";
import { normalizeBiwheelStyle, resolveBiwheelDesign, type BiwheelStyleId } from "./biwheel-style-params";
import { VINTAGE_LINE_CLASSES, VINTAGE_MAGAZINE, VINTAGE_TEXT_CLASSES, canvasInkMeasure, layoutVintageWheel, paintVintageDynamic, paintVintageGeometry, type VintageAspect, type VintageClassOverrides, type VintageLineClass, type VintageLineOverride, type VintageMeasure, type VintageTextClass, type VintageTextOverride, type VintageWheelInput, type VintageWheelLayout } from "./vintage-magazine-wheel";
import { mixPaletteColorsOklab, profiledPlanetColor } from "./palette";
import {
  fillTextureMipChain,
  selectFillTextureLevelIndex,
  type FillTextureMipChain,
} from "../render/fill-texture-mipmap";
import {
  resolveScaledWheelStroke,
  resolveMinorDignityDecoration,
  triplicityElementColor,
  type MinorDignityDecoration,
  projectWheelAuthoringStyle as projectWheelAuthoringStyleUncached,
  resolveWheelLinePaint,
  resolveWheelFillPaint,
  resolveWheelOverlayMetrics,
  resolveWheelRingSet as resolveWheelRingSetUncached,
  resolveWheelRenderStyle,
  resolveWheelContentSizingReference,
  resolveWheelBandGlyphSize,
  resolveWheelCuspTickLength,
  type WheelContentSizingReference,
  resolveWheelScale,
  wheelTypographyProfileForTheme,
  resolveWheelSecondaryRingClassIds,
  resolveWheelStrokeMetrics,
  resolveMorinusStroke,
  resolveWheelTypographyMetrics as resolveWheelTypographyMetricsUncached,
  resolveWheelTypographyPaint,
  subdivisionGlyphColor,
  type WheelRenderStyle,
  type WheelAuthoringFillClass,
  type WheelGeometryInput,
  type WheelAuthoringFillPaintOverride,
  type WheelAuthoringFillPattern,
  type WheelAuthoringLineClass,
  type WheelAuthoringTypographyClass,
  type WheelChartOverlayClass,
  type WheelLinePaintRole,
  WHEEL_PAINTED_RING_ROLES,
  type WheelRenderStyleSource,
  type WheelRingSet,
  type WheelTypographyProfile,
  type ResolvedWheelTypographyPaint,
  type ResolvedWheelTypographyMetrics,
} from "./wheel-render-style";
import {
  composedWheelLayout,
  TRADITIONAL_MORINUS_SINGLE_ZODIAC_RATIO,
  wheelDegreeTickEnds,
  wheelCuspRulerTickEnds,
  wheelHostedCuspRuler,
  wheelHasOuterDegreeRuler,
  wheelOuterAttachmentRadius,
  wheelOpenCuspLabelBand,
  wheelExteriorCuspTickRadii,
  resolveWheelBandFillRegions,
  wheelBandOuterBoundaryRole,
  resolveWheelBandLayout,
  resolvedWheelLayout,
  type ResolvedWheelBand,
} from "./wheel-layout-model";
import {
  identityFrame,
  wheelFrameForTheme,
  type WheelFrame,
} from "./wheel-projection";
import {
  resolveOuterGlyphLane,
  resolveOuterPaintEnvelopeScale as resolvePaintEnvelopeScale,
} from "./outer-glyph-lane";
import {
  FORTUNE_GLYPH,
  HOUSE_GLYPHS_ROMAN,
  aspectGlyph,
  signGlyph,
} from "./glyphs";
import type {
  Chart,
  ChartAspect,
  ChartDrishti,
  AspectBodyKey,
  ChartPalette,
  ChartPlanet,
  DignityKind,
  FixedStar,
  ChartRenderSnapshot,
  InterChartAspect,
  InterChartBodyAspectsMap,
  OuterRingItem,
  OverlayInfoRow,
  PlanetId,
  RingLabelSegment,
  SurveilMark,
} from "./types";

type Pt = [number, number];
export type OuterLabelCollisionBounds = {
  x: number;
  y: number;
  w: number;
  h: number;
  /**
   * Default: outer labels are nudged around the box (title bar). "abbreviate":
   * outer word labels shorten through their abbreviation chain, as at the
   * canvas edge, instead of crossing the box (chart dashboard modules).
   */
  fit?: "abbreviate";
};

const nudgeBounds = (bounds: readonly OuterLabelCollisionBounds[]) => bounds.filter((box) => box.fit !== "abbreviate");
const abbreviateBounds = (bounds: readonly OuterLabelCollisionBounds[] | undefined) =>
  (bounds ?? []).filter((box) => box.fit === "abbreviate");
type Bounds = OuterLabelCollisionBounds;
type PositionedText = Bounds & {
  text: string;
  font: string;
  size: number;
  fill: string;
  weight?: number;
  style?: string;
  tracking?: number;
  opacity?: number;
  /** Font bearing to subtract when x denotes the visible ink edge. */
  inkOffsetX?: number;
  classId: WheelAuthoringTypographyClass;
  signIndex?: number;
};
type BodyKey = PlanetId | "__fortune" | "__vertex" | "__syzygy" | "__eclipse";
type AngleLayoutKey = "__asc" | "__mc";
type LayoutKey = BodyKey | AngleLayoutKey;
type TextMeasurer = {
  textsize(text: string, opts?: TextOpts): Pt;
  textbounds?(text: string, opts?: TextOpts): Bounds;
  textcontour?(text: string, opts?: TextOpts): InkContour;
};
type BodyLayout = {
  bodyShifts: Map<LayoutKey, number>;
  labelYoffs: Map<LayoutKey, number>;
  componentBounds: Map<LayoutKey, Bounds[]>;
};
type BodyRingTrack = "inner" | "outer";
type BodyLayoutInputs = {
  includeAngles: boolean;
  includePositionStacks: boolean;
  includeSharedAngles: boolean;
  includeHouseCuspRays: boolean;
  outerTypography: boolean;
  usePrimaryGlyphSize: boolean;
};

/** Collision inputs for the outer (comparison) body ring, shared by paint and hit tests. */
function comparisonBodyLayoutInputs(
  comparisonChart: Chart,
  showOuterHouseCusps: boolean,
  restrainedAngloComparison: boolean,
): BodyLayoutInputs {
  return {
    includeAngles: isAngloWheel(comparisonChart),
    includePositionStacks: false,
    includeSharedAngles: true,
    includeHouseCuspRays: showOuterHouseCusps,
    outerTypography: true,
    usePrimaryGlyphSize: restrainedAngloComparison,
  };
}
export type DrawLayer = "fill" | "geometry" | "dynamic" | "outer-label";

interface DrawOptionsBase {
  width: number;
  height: number;
  chartSize?: number;
  /** Rigid wheel origin. Defaults to the host centre. */
  center?: readonly [number, number];
  /** Screen-only chrome rectangles that outer labels must bend around. */
  outerLabelCollisionBounds?: readonly OuterLabelCollisionBounds[];
  // Click-to-toggle aspect selection (owned by the workspace store). When the
  // chart's clickAspectFlags.exclusiveOnClick is false this is ignored and
  // aspects render as today. See resolveAspectsForDraw.
  clickAspectState?: ClickAspectState;
  /** Retained multi-canvas callers paint the opaque surface on the fill layer. */
  geometryOwnsBackground?: boolean;
  /** Export can omit information while retaining the wheel design. */
  includeCenterInformation?: boolean;
}

/**
 * Typed callers pass a complete renderStyle. Legacy website/export callers
 * omit it and must continue to provide palette (with optional font/revision).
 */
export type DrawOptions = DrawOptionsBase & WheelRenderStyleSource;

const PROJECTED_GLYPH_FAMILIES = new Set(["antiscia", "contra_antiscia", "dodecatemoria"]);
const OUTER_BODY_GLYPH_FAMILIES = new Set(["parallel_transits"]);

function isOuterGlyphFamily(family: string): boolean {
  return PROJECTED_GLYPH_FAMILIES.has(family)
    || OUTER_BODY_GLYPH_FAMILIES.has(family);
}
// Body collision layouts are keyed by chart content, not chart identity: a
// transit step brings a new radix object with identical content, and its
// spread must not be solved again. Outer map: body chart content, then the
// framework chart's content; inner map: the per-call geometry key.
type ChartContentCache<V> = Map<string, Map<string, Map<string, V>>>;
let bodyShiftCache: ChartContentCache<Map<LayoutKey, number>> = new Map();
let bodyLayoutCache: ChartContentCache<BodyLayout> = new Map();
const CHART_CONTENT_CACHE_BOUND = 16;

/** Chart fields body layout never reads (aspect, star, midpoint and caption
 * data). Every other field, including any added later, enters the key. */
const BODY_LAYOUT_IGNORED_CHART_FIELDS = new Set<string>([
  "aspects", "bodyAspects", "bodyAspectRefs", "clickAspectFlags", "drishti",
  "fixedStars", "midpoints", "surveilMarks", "arabicParts", "meta", "overlay",
]);
const bodyLayoutSignatures = new WeakMap<Chart, string>();

/** Exact content signature of everything body layout can read from a chart. */
function bodyLayoutChartSignature(chart: Chart): string {
  let signature = bodyLayoutSignatures.get(chart);
  if (signature === undefined) {
    const read: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(chart)) {
      if (!BODY_LAYOUT_IGNORED_CHART_FIELDS.has(field)) read[field] = value;
    }
    signature = exactKey(read);
    bodyLayoutSignatures.set(chart, signature);
  }
  return signature;
}

function chartContentCache<V>(
  caches: ChartContentCache<V>,
  chart: Chart,
  frameworkChart: Chart,
): Map<string, V> {
  const chartKey = bodyLayoutChartSignature(chart);
  // Most calls lay a chart out against itself; skip the second signature.
  const frameworkKey = frameworkChart === chart ? "" : bodyLayoutChartSignature(frameworkChart);
  let byFramework = caches.get(chartKey);
  if (!byFramework) {
    byFramework = new Map();
    boundedMapSet(caches, chartKey, byFramework, CHART_CONTENT_CACHE_BOUND);
  }
  let cache = byFramework.get(frameworkKey);
  if (!cache) {
    cache = new Map();
    boundedMapSet(byFramework, frameworkKey, cache, CHART_CONTENT_CACHE_BOUND);
  }
  return cache;
}
let bodyLeaderObstacles = new WeakMap<Map<LayoutKey, number>, Map<string, Bounds[]>>();
let outerNumberLayouts = new WeakMap<Map<LayoutKey, number>, Map<string, Map<BodyKey, OuterNumberLabel>>>();
let outerItemNumberLayouts = new WeakMap<object, Map<string, Map<OuterRingItem, OuterNumberLabel>>>();
let outerItemLayoutCache = new WeakMap<ChartRenderSnapshot, Map<string, ReturnType<typeof prepareOuterRingItems>>>();
let fixedStarLayoutCache = new WeakMap<Chart, Map<string, ReturnType<typeof prepareFixedStars>>>();
const wheelSizingReferenceCache = new WeakMap<WheelRenderStyle, Map<string, WheelContentSizingReference>>();

function wheelSizingReference(
  sourceStyle: WheelRenderStyle,
  projectedStyle: WheelRenderStyle,
  input: WheelGeometryInput,
): WheelContentSizingReference {
  // Paint layers and hit testing use the same immutable style and geometry.
  // Positions do not enter this recipe-only calculation. Key every geometry
  // input, including composition, so resizing and visibility undo immediately.
  if (!Object.isFrozen(sourceStyle)) return resolveWheelContentSizingReference(projectedStyle, input);
  let cache = wheelSizingReferenceCache.get(sourceStyle);
  if (!cache) {
    cache = new Map();
    wheelSizingReferenceCache.set(sourceStyle, cache);
  }
  const key = JSON.stringify(input);
  const cached = cache.get(key);
  if (cached) return cached;
  const result = resolveWheelContentSizingReference(projectedStyle, input);
  boundedMapSet(cache, key, result, 8);
  return result;
}

let cachedStyleRevision: DrawOptions["styleRevision"];
let hitTextMeasureCanvas: HTMLCanvasElement | null = null;
let hitTextInkMeasurer: CanvasDraw | null = null;

/** Exact cache key: numbers at full precision; NaN, ±Infinity and -0 stay distinct. */
function exactKey(value: unknown): string {
  return JSON.stringify(value, (_key, entry: unknown) =>
    typeof entry === "number" && (!Number.isFinite(entry) || Object.is(entry, -0))
      ? `\u0000num:${Object.is(entry, -0) ? "-0" : String(entry)}`
      : entry);
}

function freezeCachedInDev<T>(value: T): T {
  // Cached setup values are shared by every layer and step. Development
  // builds freeze them so an accidental mutation fails at its source.
  if (process.env.NODE_ENV === "production") return value;
  const visit = (entry: unknown) => {
    if (!entry || typeof entry !== "object" || Object.isFrozen(entry)) return;
    Object.freeze(entry);
    for (const child of Object.values(entry as Record<string, unknown>)) visit(child);
  };
  visit(value);
  return value;
}

/*
 * Per-layer wheel setup (projection, ring set, bands, typography) is a pure
 * function of the immutable resolved style and the geometry input. A time step
 * changes neither, so every layer, hit pass and step reuses one solve. The
 * style is keyed by identity only when frozen (resolved styles are deep-frozen
 * and memoized by the canvas); the geometry input, whose options arrive as a
 * new object each step, is keyed by content.
 */
const projectedStyleCache = new WeakMap<WheelRenderStyle, Map<string, WheelRenderStyle>>();
const wheelRingSetCache = new WeakMap<WheelRenderStyle, Map<string, {
  ringset: Readonly<WheelRingSet>;
  bands?: readonly ResolvedWheelBand[];
}>>();
const wheelTypographyCache = new WeakMap<WheelRenderStyle, Map<string, ResolvedWheelTypographyMetrics>>();
const WHEEL_SETUP_CACHE_BOUND = 8;

function styleScopedCache<V>(
  caches: WeakMap<WheelRenderStyle, Map<string, V>>,
  style: WheelRenderStyle,
): Map<string, V> {
  let cache = caches.get(style);
  if (!cache) {
    cache = new Map();
    caches.set(style, cache);
  }
  return cache;
}

export function cachedProjectedWheelStyle(
  style: WheelRenderStyle,
  targetWheelRadius: number,
  profile: WheelTypographyProfile,
): WheelRenderStyle {
  if (!Object.isFrozen(style)) return projectWheelAuthoringStyleUncached(style, targetWheelRadius, profile);
  const cache = styleScopedCache(projectedStyleCache, style);
  const key = exactKey([targetWheelRadius, profile]);
  const cached = cache.get(key);
  if (cached) return cached;
  const result = projectWheelAuthoringStyleUncached(style, targetWheelRadius, profile);
  boundedMapSet(cache, key, result, WHEEL_SETUP_CACHE_BOUND);
  return result;
}

function wheelRingSetEntry(style: WheelRenderStyle, input: WheelGeometryInput) {
  if (!Object.isFrozen(style)) return null;
  const cache = styleScopedCache(wheelRingSetCache, style);
  const key = exactKey(input);
  let entry = cache.get(key);
  if (!entry) {
    entry = {ringset: freezeCachedInDev(resolveWheelRingSetUncached(style, input))};
    boundedMapSet(cache, key, entry, WHEEL_SETUP_CACHE_BOUND);
  }
  return entry;
}

export function cachedWheelRingSet(style: WheelRenderStyle, input: WheelGeometryInput): Readonly<WheelRingSet> {
  return wheelRingSetEntry(style, input)?.ringset ?? resolveWheelRingSetUncached(style, input);
}

/** Bands of the cached ring set for the same style and input. */
export function cachedWheelBands(style: WheelRenderStyle, input: WheelGeometryInput): readonly ResolvedWheelBand[] {
  const entry = wheelRingSetEntry(style, input);
  if (!entry) return resolveWheelBandLayout(style, input, resolveWheelRingSetUncached(style, input)).bands;
  entry.bands ??= freezeCachedInDev(resolveWheelBandLayout(style, input, entry.ringset).bands);
  return entry.bands;
}

export function cachedWheelTypographyMetrics(
  style: WheelRenderStyle,
  profile: WheelTypographyProfile,
  maxRadius: number,
  geometryInput?: Pick<WheelGeometryInput, "mode" | "hasOuterRing" | "outerRingMode">,
): ResolvedWheelTypographyMetrics {
  if (!Object.isFrozen(style)) return resolveWheelTypographyMetricsUncached(style, profile, maxRadius, geometryInput);
  const cache = styleScopedCache(wheelTypographyCache, style);
  // The solver reads only mode and hasOuterRing from the geometry input.
  const key = exactKey([profile, maxRadius, geometryInput?.mode ?? null, geometryInput?.hasOuterRing ?? null]);
  const cached = cache.get(key);
  if (cached) return cached;
  const result = freezeCachedInDev(resolveWheelTypographyMetricsUncached(style, profile, maxRadius, geometryInput));
  boundedMapSet(cache, key, result, WHEEL_SETUP_CACHE_BOUND);
  return result;
}

// Every paint layer, hit pass and adapter in this file resolves setup through
// the cached forms under the shared production names.
const projectWheelAuthoringStyle = cachedProjectedWheelStyle;
const resolveWheelRingSet = cachedWheelRingSet;
const resolveWheelTypographyMetrics = cachedWheelTypographyMetrics;


function measuredInkBounds(draw: TextMeasurer, text: string, opts: TextOpts, origin: Bounds): Bounds {
  let ink = draw.textbounds?.(text, opts);
  if (!ink && typeof document !== "undefined") {
    hitTextMeasureCanvas ??= document.createElement("canvas");
    hitTextInkMeasurer ??= new CanvasDraw(hitTextMeasureCanvas);
    ink = hitTextInkMeasurer.textbounds(text, opts);
  }
  return ink && [ink.x, ink.y, ink.w, ink.h].every(Number.isFinite)
    ? { x: origin.x + ink.x, y: origin.y + ink.y, w: ink.w, h: ink.h }
    : origin;
}

function measuredInkContour(draw: TextMeasurer, text: string, opts: TextOpts): InkContour | undefined {
  if (draw.textcontour) return draw.textcontour(text, opts);
  if (typeof document === "undefined") return;
  hitTextMeasureCanvas ??= document.createElement("canvas");
  hitTextInkMeasurer ??= new CanvasDraw(hitTextMeasureCanvas);
  return hitTextInkMeasurer.textcontour(text, opts);
}

function applyStyleRevision(styleRevision: DrawOptions["styleRevision"]): void {
  if (styleRevision === undefined || styleRevision === cachedStyleRevision) return;
  cachedStyleRevision = styleRevision;
  bodyShiftCache = new Map();
  bodyLayoutCache = new Map();
  bodyLeaderObstacles = new WeakMap();
  outerNumberLayouts = new WeakMap();
  outerItemNumberLayouts = new WeakMap();
  outerItemLayoutCache = new WeakMap();
  fixedStarLayoutCache = new WeakMap();
}

function wheelStyleRevisionKey(style: WheelRenderStyle): string {
  return `${style.schemaVersion}:${style.revision}`;
}

function resolveDrawStyle(opts: DrawOptions): WheelRenderStyle {
  return resolveWheelRenderStyle(opts);
}

function cacheNumber(value: number): string {
  return Number.isFinite(value) ? value.toFixed(3) : "nan";
}

function cachePoint(point: Pt): string {
  return `${cacheNumber(point[0])},${cacheNumber(point[1])}`;
}

/** Full-precision key part, for caches that live across time steps. */
function exactCacheNumber(value: number): string {
  return Object.is(value, -0) ? "-0" : String(value);
}

function exactCachePoint(point: Pt): string {
  return `${exactCacheNumber(point[0])},${exactCacheNumber(point[1])}`;
}

function boundedMapSet<K, V>(map: Map<K, V>, key: K, value: V, max = 64): void {
  if (map.size >= max && !map.has(key)) {
    const first = map.keys().next().value as K | undefined;
    if (first !== undefined) map.delete(first);
  }
  map.set(key, value);
}

function fallbackTextsize(text: string, opts: TextOpts | undefined, widthScale: number): Pt {
  const size = Math.max(1, Math.round(opts?.size ?? 14));
  if (typeof document !== "undefined") {
    hitTextMeasureCanvas = hitTextMeasureCanvas ?? document.createElement("canvas");
    const ctx = hitTextMeasureCanvas.getContext("2d");
    if (ctx) {
      const family = opts?.font ?? "FreeSans, sans-serif";
      const weight = opts?.weight ?? 400;
      const requestedStyle = opts?.style?.trim().toLowerCase();
      const fontStyle =
        requestedStyle === "italic" || requestedStyle?.startsWith("oblique")
          ? requestedStyle
          : "normal";
      ctx.font = `${fontStyle} ${weight} ${size}px ${family}`;
      const metrics = ctx.measureText(text);
      const tracking = Number.isFinite(opts?.tracking)
        ? Number(opts?.tracking)
        : 0;
      const glyphs = Array.from(text);
      const width =
        tracking === 0 || glyphs.length < 2
          ? metrics.width
          : Math.max(
              0,
              glyphs.reduce(
                (sum, glyph) => sum + ctx.measureText(glyph).width,
                0,
              ) + (glyphs.length - 1) * tracking,
            );
      const h =
        (metrics.actualBoundingBoxAscent || 0) +
        (metrics.actualBoundingBoxDescent || 0) ||
        size;
      return [Math.round(width), Math.round(h)];
    }
  }
  const tracking = Number.isFinite(opts?.tracking)
    ? Number(opts?.tracking)
    : 0;
  const glyphCount = Array.from(String(text)).length;
  return [
    Math.round(
      glyphCount * size * widthScale
      + Math.max(0, glyphCount - 1) * tracking,
    ),
    size,
  ];
}

function normalize(lon: number): number {
  return ((lon % 360) + 360) % 360;
}

function sameLongitude(a: number, b: number, epsilon = 1e-4): boolean {
  const delta = Math.abs(normalize(a - b));
  return Math.min(delta, 360 - delta) <= epsilon;
}

function angleSharesHouseCusp(chart: Chart, key: AngleLayoutKey): boolean {
  const cuspIndex = key === "__asc" ? 0 : 9;
  const angle = key === "__asc" ? drawingAngles(chart).asc : drawingAngles(chart).mc;
  return sameLongitude(drawingCusps(chart)[cuspIndex], angle);
}

function hasCuspAnnotationRing(chart: Chart): boolean {
  return ringEnabled(chart.options.wheelComposition, "cuspLabels", isAngloWheel(chart));
}

function angleArrowheadsVisible(chart: Chart): boolean {
  return chart.options.showAngleArrowheads !== false;
}

function cusplessAscMcLabelsVisible(chart: Chart): boolean {
  return !fixedZodiacWheel(chart) && chart.options.showCusplessAscMcLabels !== false;
}

/** The "None" house system: 15° Aries fixed on the left and no angles drawn,
 * so stepping time moves only the bodies. House-built layouts (House Wheel,
 * Cusp Wheel, ascensional scenes) keep their own frame. */
/** Longitude a fixed-zodiac wheel seats at the left edge: mid-Aries keeps the
 * sign band symmetric about the horizontal (Aries above and below the axis). */
const FIXED_ZODIAC_LEFT_LONGITUDE = 15;

function fixedZodiacWheel(chart: Chart): boolean {
  return chart.options.fixedZodiacWheel === true && !chart.coordinateFrame && !isCuspBandWheel(chart);
}

// Continuous proportional scaling — port of graphchart.py:_scaled_line_w
// (commit e6f61bb, 2026-05-20). `requested` is the pen width intended at the
// reference chart side (720 px); the actual stroke scales linearly with
// chartSize/720, rounded to the nearest pixel, never below 1.
// Replaces the pre-fork stepwise PHONE/SMALL/MEDIUM buckets which produced
// abrupt thickening just below each threshold.
function scaledLineWidth(style: WheelRenderStyle, chartSize: number, requested: number): number {
  return resolveScaledWheelStroke(style, chartSize, requested);
}

function thickPenWidth(style: WheelRenderStyle, chartSize: number, base: number): number {
  return scaledLineWidth(style, chartSize, base);
}

function chartRingPenWidth(style: WheelRenderStyle, chart: Chart, chartSize: number): number {
  const ring = style.strokes.chartRing;
  const rawBase = Number.isFinite(chart.options.chartRingThickness)
    ? Number(chart.options.chartRingThickness)
    : ring.fallbackBase;
  const base = Math.min(ring.maxBase, Math.max(ring.minBase, Math.round(rawBase)));

  return !isAngloWheel(chart)
    ? resolveMorinusStroke(chartSize, base, "ring")
    : thickPenWidth(style, chartSize, base);
}

function mediumPenWidth(style: WheelRenderStyle, chartSize: number): number {
  return resolveMorinusStroke(chartSize, style.strokes.mediumBase, "medium");
}

function degreeTickPenWidth(style: WheelRenderStyle, chartSize: number): number {
  // graphchart.py:1694-1699 uses the old bucket for 10-degree wheel ticks:
  // 2 px above MEDIUM_SIZE, otherwise 1 px.
  return resolveWheelStrokeMetrics(style, chartSize).degreeTick;
}

function ascmcPenWidth(style: WheelRenderStyle, chart: Chart, chartSize: number): number {
  const rawBase = Number.isFinite(chart.options.ascmcSize)
    ? Number(chart.options.ascmcSize)
    : style.strokes.ascMcDefaultBase;
  const base = Math.max(1, Math.round(rawBase));

  // Classic/Compact use original wx size buckets; Anglo retains its existing
  // proportional stroke policy. Semantic authoring overrides apply at paint.
  return !isAngloWheel(chart)
    ? resolveMorinusStroke(chartSize, base, "angle")
    : scaledLineWidth(style, chartSize, base);
}

function bodyKeys(chart: Chart): BodyKey[] {
  const keys = chart.planets.filter(planet => Number.isFinite(pointAngle(planet))).map((planet) => planet.id as BodyKey);
  if (chart.fortune && Number.isFinite(pointAngle(chart.fortune))) {
    keys.push("__fortune");
  }
  // Vertex is a drawable body when the daemon shipped it (options.showvertex);
  // mirrors graphchart._iter_draw_body_ids appending CHART_OBJECT_VERTEX.
  if (chart.vertex && Number.isFinite(pointAngle(chart.vertex))) {
    keys.push("__vertex");
  }
  if (chart.syzygy && Number.isFinite(pointAngle(chart.syzygy)) && !chart.eclipse?.coincidesWithSyzygy) {
    keys.push("__syzygy");
  }
  if (chart.eclipse && Number.isFinite(pointAngle(chart.eclipse))) {
    keys.push("__eclipse");
  }
  return keys;
}

function layoutKeys(
  chart: Chart,
  includeAngles: boolean,
  includeSharedAngles = true,
  frameworkChart: Chart = chart,
): LayoutKey[] {
  const keys: LayoutKey[] = bodyKeys(chart);
  if (includeAngles && isAngloWheel(chart)) {
    if (
      frameworkChart.angles.ascDegMin &&
      (includeSharedAngles || !angleSharesHouseCusp(frameworkChart, "__asc"))
    ) {
      keys.push("__asc");
    }
    if (
      frameworkChart.angles.mcDegMin &&
      (includeSharedAngles || !angleSharesHouseCusp(frameworkChart, "__mc"))
    ) {
      keys.push("__mc");
    }
  }
  return keys;
}

function planetById(chart: Chart): Map<PlanetId, ChartPlanet> {
  return new Map(chart.planets.map((planet) => [planet.id, planet]));
}

function bodyLongitude(chart: Chart, planets: Map<PlanetId, ChartPlanet>, key: BodyKey): number | null {
  if (key === "__fortune") {
    return finitePointAngle(chart.fortune);
  }
  if (key === "__vertex") {
    return finitePointAngle(chart.vertex);
  }
  if (key === "__syzygy") {
    return finitePointAngle(chart.syzygy);
  }
  if (key === "__eclipse") {
    return finitePointAngle(chart.eclipse);
  }
  return finitePointAngle(planets.get(key));
}

function layoutLongitude(
  chart: Chart,
  planets: Map<PlanetId, ChartPlanet>,
  key: LayoutKey,
  frameworkChart: Chart = chart,
): number | null {
  if (key === "__asc") return drawingAngles(frameworkChart).asc;
  if (key === "__mc") return drawingAngles(frameworkChart).mc;
  return bodyLongitude(chart, planets, key);
}

function layoutGlyph(
  chart: Chart,
  planets: Map<PlanetId, ChartPlanet>,
  key: LayoutKey,
): string {
  if (key === "__asc") return "AC";
  if (key === "__mc") return "MC";
  return bodyGlyph(chart, planets, key);
}

function layoutGlyphFont(
  chart: Chart,
  key: LayoutKey,
  fontSymbols: string,
  fontUi: string,
): string {
  if (key === "__asc" || key === "__mc") return fontUi;
  return bodyGlyphFont(chart, key, fontSymbols, fontUi);
}

function layoutGlyphSize(
  key: LayoutKey,
  bodySize: number,
  angleLabelSize: number,
  syzygyScale: number,
): number {
  if (key === "__asc" || key === "__mc") {
    return angleLabelSize;
  }
  return bodyGlyphSize(key, bodySize, syzygyScale);
}

function layoutGlyphClassId(
  key: LayoutKey,
  outer: boolean,
): WheelAuthoringTypographyClass {
  if (key === "__asc" || key === "__mc") {
    return outer ? "angles.outer.label" : "angles.inner.label";
  }
  return bodyGlyphClassId(key, outer);
}

function bodyDegMin(
  chart: Chart,
  planets: Map<PlanetId, ChartPlanet>,
  key: BodyKey,
): [string, string] | null {
  // Resolved deg/min-in-sign strings ship from the daemon
  // (export_chart_json.deg_min_payload); the skin only prints them.
  if (key === "__fortune") {
    const f = chart.fortune;
    return f?.degText != null && f?.minText != null ? [f.degText, f.minText] : null;
  }
  if (key === "__vertex") {
    const v = chart.vertex;
    return v?.degText != null && v?.minText != null ? [v.degText, v.minText] : null;
  }
  if (key === "__syzygy") {
    const s = chart.syzygy;
    return s?.degText != null && s?.minText != null ? [s.degText, s.minText] : null;
  }
  if (key === "__eclipse") {
    const e = chart.eclipse;
    return e?.degText != null && e?.minText != null ? [e.degText, e.minText] : null;
  }
  const planet = planets.get(key);
  return planet?.degText != null && planet?.minText != null
    ? [planet.degText, planet.minText]
    : null;
}

function bodyGlyph(chart: Chart, planets: Map<PlanetId, ChartPlanet>, key: BodyKey): string {
  // Resolved glyph char ships from the daemon (ChartPlanet.glyph /
  // ChartFortune.glyph / ChartVertex.glyph). FORTUNE_GLYPH is the raw codepoint
  // fallback only; the Vertex glyph ('!') always ships resolved.
  if (key === "__fortune") {
    return chart.fortune?.glyph ?? FORTUNE_GLYPH;
  }
  if (key === "__vertex") {
    return chart.vertex?.glyph ?? "";
  }
  if (key === "__syzygy") {
    return chart.syzygy?.glyph ?? "Sy";
  }
  if (key === "__eclipse") {
    return chart.eclipse?.glyph ?? "Ec";
  }
  const planet = planets.get(key);
  return planet?.glyph ?? "";
}

function bodyGlyphFont(chart: Chart, key: BodyKey, fontSymbols: string, fontUi: string): string {
  if (
    (key === "__syzygy" && chart.syzygy?.glyphFont === "text") ||
    (key === "__eclipse" && chart.eclipse?.glyphFont === "text")
  ) {
    return fontUi;
  }
  return fontSymbols;
}

function bodyGlyphSize(key: BodyKey, symbolSize: number, syzygyScale: number): number {
  return key === "__syzygy" || key === "__eclipse"
    ? symbolSize * syzygyScale
    : symbolSize;
}

function bodyGlyphClassId(
  key: BodyKey,
  outer: boolean,
): WheelAuthoringTypographyClass {
  // Fortune, the Vertex and the syzygy are body glyphs: one class, one set of
  // typography, and their individual colours still come from `bodyColor` per
  // occurrence. `bodyGlyphSize` keeps the syzygy's own scale multiplier.
  return outer ? "bodies.outer.glyph" : "bodies.inner.glyph";
}

function bodyColor(
  chart: Chart,
  planets: Map<PlanetId, ChartPlanet>,
  key: BodyKey,
  palette: Readonly<{
    fortune: string;
    peregrin: string;
    positions: string;
    planets: readonly string[];
  }>,
): string {
  // Daemon ships a resolved per-body color (inspector_service._body_colour).
  if (key === "__fortune") {
    return chart.fortune?.color ?? palette.fortune;
  }
  if (key === "__vertex") {
    // Desktop vertex colour is clrperegrin (graphchart.py:2927-2928).
    return chart.vertex?.color ?? palette.peregrin;
  }
  if (key === "__syzygy") {
    return chart.syzygy?.color ?? palette.fortune;
  }
  if (key === "__eclipse") {
    return chart.eclipse?.color ?? palette.fortune;
  }
  const planet = planets.get(key);
  return planet?.color ?? palette.positions;
}

function bodyMinorDignityDecoration(
  chart: Chart,
  planet: ChartPlanet | undefined,
  bounds: Bounds,
  size: number,
  style: WheelRenderStyle,
  outer: boolean,
  draw: TextMeasurer,
  typography: ResolvedWheelTypographyMetrics,
  glyph: string,
  paintOpts: TextOpts,
): MinorDignityDecoration | undefined {
  if (!planet?.minorDignityCount || !(chart.options.showDignityGlyphs
    || chart.options.showTermGlyphs || chart.options.showFaceGlyphs)) return;
  const font = style.typography.families.ui;
  const motionBounds = planet.motion ? resolveMotionMarkerBounds(draw, planet.motion, font,
    motionMarkerSize(chart, planet.motion, outer ? typography.outerMotionSize : typography.motionSize, outer),
    style, outer ? "bodies.outer.motion" : "bodies.inner.motion", bounds, size) : undefined;
  const ink = measuredInkBounds(draw, glyph, paintOpts, bounds);
  return resolveMinorDignityDecoration(planet, ink, size,
    { font, dignityColor: style.palette.domicil,
      triplicityColor: triplicityElementColor(planet.primaryTriplicityElement, style.palette,
        Boolean(chart.options.useZodiacElementColors)),
      measure: (text, markerSize, markerFont, weight) => {
        const metrics = measuredInkBounds(draw, text, { font: markerFont, size: markerSize, weight, baseline: "alphabetic" },
          { x: 0, y: 0, w: markerSize, h: markerSize });
        return [metrics.w, metrics.h];
      }, motionBounds },
    chart.options,
  );
}

function overlap(
  x1: number,
  y1: number,
  w1: number,
  h1: number,
  x2: number,
  y2: number,
  w2: number,
  h2: number,
): boolean {
  const xOverlap = (x1 <= x2 && x2 <= x1 + w1) || (x2 <= x1 && x1 <= x2 + w2);
  const yOverlap = (y1 <= y2 && y2 <= y1 + h1) || (y2 <= y1 && y1 <= y2 + h2);
  return xOverlap && yOverlap;
}

function nudgeOuterLabelsAroundCollisionBounds(
  shifts: number[],
  yOffsets: number[],
  labelBounds: (index: number, shift: number, yOffset: number) => Bounds,
  collisionBounds: readonly OuterLabelCollisionBounds[],
  style: WheelRenderStyle,
): void {
  for (let index = 0; index < yOffsets.length; index += 1) {
    for (const obstacle of collisionBounds) {
      const intersects = (bounds: Bounds) => overlap(
        bounds.x,
        bounds.y,
        bounds.w,
        bounds.h,
        obstacle.x,
        obstacle.y,
        obstacle.w,
        obstacle.h,
      );
      let bounds = labelBounds(index, shifts[index], yOffsets[index]);
      if (!intersects(bounds)) continue;
      const minimumDiagonalShift =
        style.collision.shiftStepDegrees * 15;
      if (Math.abs(shifts[index]) < minimumDiagonalShift) {
        if (shifts[index] !== 0) {
          shifts[index] =
            Math.sign(shifts[index]) * minimumDiagonalShift;
        } else {
          const centerX = bounds.x + bounds.w / 2;
          const backward = labelBounds(
            index,
            -minimumDiagonalShift,
            yOffsets[index],
          );
          const forward = labelBounds(
            index,
            minimumDiagonalShift,
            yOffsets[index],
          );
          shifts[index] =
            Math.abs(backward.x + backward.w / 2 - centerX)
              <= Math.abs(forward.x + forward.w / 2 - centerX)
              ? -minimumDiagonalShift
              : minimumDiagonalShift;
        }
        bounds = labelBounds(index, shifts[index], yOffsets[index]);
      }
      if (intersects(bounds)) {
        yOffsets[index] += obstacle.y + obstacle.h - bounds.y + 1;
      }
    }
  }
}

function drawRotatedLines(
  draw: CanvasDraw,
  center: Pt,
  frame: number | WheelFrame,
  stepDeg: number,
  r1: number,
  r2: number,
  opts: LineOpts,
) {
  // The step is in ECLIPTIC degrees, so zodiac spokes and degree ticks follow
  // the wheel's angular model: uniform on a zodiac-fixed wheel, unevenly
  // spaced on a house wheel (which is exactly what a stretched zodiac means).
  for (let deg = 0; deg < 360; deg += stepDeg) {
    draw.line([polar(center, r1, deg, frame), polar(center, r2, deg, frame)], opts);
  }
}

function semanticLinePaint(
  style: WheelRenderStyle,
  role: WheelLinePaintRole,
  baseWidth: number,
  defaults: Omit<LineOpts, "fill" | "width"> = {},
  authoringClass?: WheelAuthoringLineClass,
  zodiacFurnitureOf?: Chart,
): ReturnType<typeof resolveWheelLinePaint> & Pick<LineOpts, "pixelSnap"> {
  const paint = resolveWheelLinePaint(style, role, baseWidth, defaults, authoringClass);
  // Glyph stability under steps: a ring
  // concentric with the wheel centre is fixed furniture and keeps the pixel
  // grid; every other line (cusp, angle, leader, tick, spoke, aspect) turns
  // with time and is stroked at its exact point, so it moves with its glyph.
  // Zodiac furniture names its chart: it is still on a fixed-zodiac wheel.
  if ((WHEEL_PAINTED_RING_ROLES as readonly string[]).includes(role)) return paint;
  return { ...paint, ...(zodiacFurnitureOf ? zodiacFurnitureSnap(zodiacFurnitureOf) : { pixelSnap: false }) };
}

/** Zodiac furniture (spokes, ticks, term/decan boundaries, sign/term/decan
 * glyphs) turns on a time step whenever the frame follows the Ascendant; on a
 * fixed-zodiac wheel it is still and keeps the pixel grid. */
function zodiacFurnitureSnap(chart: Chart): { pixelSnap: boolean } {
  return { pixelSnap: fixedZodiacWheel(chart) };
}

/** Text that moves with time is painted at its sub-pixel origin. */
const MOVING_TEXT = { pixelSnap: false } as const;

function roundedDegMinInSign(lon: number): [number, number] {
  const signDeg = normalize(lon) % 30;
  let deg = Math.floor(signDeg);
  let min = Math.round((signDeg - deg) * 60);
  if (min >= 60) {
    min = 0;
    deg += 1;
  }
  if (deg >= 30) {
    deg -= 30;
  }
  return [deg, min];
}

function buildFixedStarLabel(star: FixedStar): string {
  const [deg, min] = roundedDegMinInSign(pointAngle(star));
  return `${star.name} ${deg}\u00B0${String(min).padStart(2, "0")}'`;
}

function ensureTextOutsideOuterWheel(
  center: Pt,
  outerLineRadius: number,
  rad: number,
  x: number,
  y: number,
  w: number,
  h: number,
  rText: number,
  padPx: number,
): [number, number, number] {
  const corners: Pt[] = [
    [x, y - h / 2],
    [x + w, y - h / 2],
    [x, y + h / 2],
    [x + w, y + h / 2],
  ];
  const target = outerLineRadius + padPx;
  if (
    corners.every(
      ([px, py]) => Math.hypot(px - center[0], py - center[1]) >= target,
    )
  ) {
    return [x, y, rText];
  }

  // Translate the complete label rectangle along its radial leader. Solving
  // the circle intersection for every corner makes the outer-wheel clearance
  // exact even for long word labels and large projected glyphs. A simple
  // target-minus-nearest-corner offset is insufficient because a wide label's
  // nearest corner does not move parallel to its own radius.
  const unitX = Math.cos(rad);
  const unitY = Math.sin(rad);
  let delta = 0;
  for (const [px, py] of corners) {
    const relativeX = px - center[0];
    const relativeY = py - center[1];
    const distanceSquared =
      relativeX * relativeX + relativeY * relativeY;
    if (distanceSquared >= target * target) {
      continue;
    }
    const radialProjection = relativeX * unitX + relativeY * unitY;
    const discriminant =
      radialProjection * radialProjection
      - (distanceSquared - target * target);
    delta = Math.max(
      delta,
      -radialProjection + Math.sqrt(Math.max(0, discriminant)),
    );
  }
  const clearanceEpsilon = 0.01;
  const radialDelta = delta + clearanceEpsilon;
  return [
    x + unitX * radialDelta,
    y + unitY * radialDelta,
    rText + radialDelta,
  ];
}

type RingSet = WheelRingSet;

function isCompactWheel(chart: Chart): boolean {
  return chart.options.theme === 1;
}

/**
 * The house wheel (theme 3): every house drawn at exactly 30 degrees and NO
 * zodiac band at all. Its zodiac survives only as the position printed on each
 * cusp and on each body — the house-based chart form Solar Fire draws with
 * "Proportional Houses" switched off, and Astrodienst ships as the "Huber House
 * Chart". Geometry only — it must never imply a house system, object set,
 * aspect set, or colour preset.
 */
function isHouseWheel(chart: Chart): boolean {
  return chart.options.theme === 3;
}

/** The Cusp Wheel keeps the House Wheel's radial form and true house spans. */
function isCuspWheel(chart: Chart): boolean {
  return chart.options.theme === 4;
}

/** Both no-zodiac cusp-band layouts; only House Wheel normalizes angles. */
function isCuspBandWheel(chart: Chart): boolean {
  return isHouseWheel(chart) || isCuspWheel(chart);
}

/** The American quadrant wheel (theme 2), as distinct from the house wheel. */
function isAngloQuadrantWheel(chart: Chart): boolean {
  return chart.options.theme === 2;
}

/**
 * The angular model this chart is drawn in. Everything that turns a longitude
 * into an angle goes through this, so the house wheel remaps bodies, aspect
 * chords, ticks, cusps and sign boundaries with one consistent map.
 */
function wheelFrame(chart: Chart): WheelFrame {
  if (chart.coordinateFrame) return identityFrame(0);
  if (fixedZodiacWheel(chart)) return identityFrame(FIXED_ZODIAC_LEFT_LONGITUDE);
  return wheelFrameForTheme(
    chart.options.wheelComposition
      ? chart.options.wheelComposition.projection === "houses" ? 3 : 0
      : chart.options.theme,
    drawingCusps(chart),
    drawingAngles(chart).asc,
  );
}

/**
 * Both Anglo-family layouts.
 *
 * House Wheel and Cusp Wheel share the American wheel's whole ring stack,
 * hairline weights, cusp-run typography and all-twelve-cusp labelling. Both
 * omit the zodiac band; only House Wheel remaps longitudes by house.
 */
function isAngloWheel(chart: Chart): boolean {
  return isAngloQuadrantWheel(chart) || isCuspBandWheel(chart);
}


function hasWheelRing(chart: Chart, kind: WheelRingArchetypeId): boolean {
  if (chart.coordinateFrame) {
    // Sign band and degree ring keep their radii; without equatorial signs
    // they are the house band and its mundane degree scale.
    if (kind === "terms" || kind === "decans") return false;
  }
  const fallback = kind === "terms" ? Boolean(chart.options.showTerms) && !isCuspBandWheel(chart)
    : kind === "decans" ? Boolean(chart.options.showDecans) && !isCuspBandWheel(chart)
    : kind === "zodiac" || kind === "degree" || kind === "cuspRuler" ? !isCuspBandWheel(chart)
    : kind === "houses" ? Boolean(chart.options.showHouses) : true;
  // The composition's houses ring is the user's toggle; a house system without
  // cusp lines (Angles only, None) withholds them whatever the toggle says.
  if (kind === "houses" && chart.options.houseLinesAvailable === false) return false;
  return ringEnabled(chart.options.wheelComposition, kind, fallback);
}

function hasHousePositionBand(chart: Chart): boolean {
  return hasWheelRing(chart, isAngloWheel(chart) ? "cuspLabels" : "houses");
}

function anglePositionProvidedByCusp(chart: Chart, key: AngleLayoutKey): boolean {
  // Cusp annotations survive H independently of house rays. Their shared
  // AC/MC coordinates must not acquire a second, dedicated angle readout.
  return isAngloWheel(chart) && hasHousePositionBand(chart)
    && angleSharesHouseCusp(chart, key)
    && Boolean(chart.houses.cuspDegMin?.[key === "__asc" ? 0 : 9]);
}

function motionMarkerSize(
  chart: Chart,
  marker: string,
  baseSize: number,
  outer = false,
): number {
  if (marker !== "SR" && marker !== "SD") return baseSize;
  if (outer && !isCompactWheel(chart) && !isAngloWheel(chart)) return baseSize;
  if (!outer && isCompactWheel(chart)) return baseSize * (2 / 3);
  return baseSize * (4 / 3);
}

type AngloDenseLabelLayout = "leader-columns" | "routed-cusps" | "sign-locked";

function angloDenseLabelLayout(chart: Chart): AngloDenseLabelLayout {
  const requested = chart.options.angloDenseLabelLayout;
  return requested === "leader-columns" || requested === "sign-locked"
    ? requested
    : "routed-cusps";
}

/**
 * True when ordinary cusps yield paint to bodies instead of the reverse: the
 * cusp is broken across the label column and the sign boundary, not the cusp,
 * walls the body packer. This is the one presentation mode that also changes
 * body layout; `leader-columns` and `routed-cusps` remain layout-identical.
 */
/**
 * Sign-locked packing keeps a dense cluster inside its own sign. The house
 * wheel has no sign band to lock a glyph into, so the saved setting is ignored
 * there rather than silently packing bodies against boundaries the layout does
 * not draw.
 */
function usesSignLockedLayout(chart: Chart): boolean {
  return !chart.coordinateFrame && hasWheelRing(chart, "zodiac") && angloDenseLabelLayout(chart) === "sign-locked";
}

function usesColumnAwareCusps(chart: Chart): boolean {
  const layout = angloDenseLabelLayout(chart);
  return layout === "routed-cusps" || layout === "sign-locked";
}

function wheelTypographyProfile(chart: Chart): WheelTypographyProfile {
  return wheelTypographyProfileForTheme(chart.options.theme);
}

function comparisonShowsHouseCusps(snapshot: ChartRenderSnapshot, chart: Chart): boolean {
  return Boolean(
    snapshot.comparisonChart &&
    hasWheelRing(chart, "outerHouses") &&
    hasWheelRing(chart, "houses") &&
    chart.options.showOuterHouseLines !== false,
  );
}

function comparisonUsesOuterHouseBand(snapshot: ChartRenderSnapshot, chart: Chart): boolean {
  return comparisonShowsHouseCusps(snapshot, chart) && !isAngloWheel(chart);
}

function usesRestrainedAngloComparison(
  snapshot: ChartRenderSnapshot,
  chart: Chart,
): boolean {
  return Boolean(
    snapshot.comparisonChart &&
    isAngloWheel(chart) &&
    snapshot.document?.compoundKind === "synastry",
  );
}

/** One snapshot-to-layout contract for paint, hits, fitting, and native authoring. */
export function wheelGeometryInputForSnapshot(
  snapshot: ChartRenderSnapshot,
  maxRadius: number,
): WheelGeometryInput {
  const chart = snapshot.primaryChart;
  const comparison = Boolean(snapshot.comparisonChart);
  return {
    composition: chart.options.wheelComposition,
    profile: wheelTypographyProfile(chart),
    mode: comparison ? "comparison" : "single",
    maxRadius,
    hasOuterRing: comparison || snapshot.outerRingMode !== "none",
    outerRingMode: snapshot.outerRingMode,
    showTerms: hasWheelRing(chart, "terms"),
    showDecans: hasWheelRing(chart, "decans"),
    showHouses: hasWheelRing(chart, "houses"),
    showPositions: Boolean(chart.options.showPositions),
    comparisonWithOuterHouses: comparisonUsesOuterHouseBand(snapshot, chart),
    showOuterHouses: comparisonShowsHouseCusps(snapshot, chart),
    restrainedAngloComparison: usesRestrainedAngloComparison(snapshot, chart),
  };
}

function bodyTrackRings(ringset: RingSet, track: BodyRingTrack): RingSet {
  if (track === "inner") return ringset;
  const radius = ringset.rOuterPlanet ?? ringset.rPlanet;
  return {
    ...ringset,
    rPlanet: radius,
    rRetr: ringset.rOuterRetr ?? ringset.rRetr,
    rPos: radius,
  } as RingSet;
}

function drawCircles(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  chartSize: number,
  palette: ChartPalette,
  asc: WheelFrame,
  chart: Chart,
  hasOuterRing: boolean,
  showOuterHouseBand: boolean,
  style: WheelRenderStyle,
) {
  asc = referenceScaleFrame(chart, asc);
  const composed = composedWheelLayout(ringset);
  const profile = wheelTypographyProfile(chart);
  if (composed) {
    for (const band of composed.bands) {
      if (band.id === "margin" || !band.visible || (band.overlay && band.id !== "degree")) continue;
      const role = wheelBandOuterBoundaryRole(band, composed.bands);
      if (role) draw.circle(center, band.outer, {
        outline: style.elementColors[role as keyof typeof style.elementColors] ?? palette.frame, ...semanticLinePaint(style, role, style.strokes.hairline),
      });
      if (band.id === "zodiac") drawRotatedLines(draw, center, asc, 30, band.inner, band.outer, {
        fill: style.elementColors.zodiacSpoke,
        ...semanticLinePaint(style, "zodiacSpoke", style.strokes.hairline, {}, undefined, chart),
      });
      if (band.id === "degree") {
        const {base, tip} = wheelDegreeTickEnds(chart.options.wheelComposition, band.outer, band.inner);
        const tickFamily = profile === "anglo" ? "outer" : "inner";
        const tickClasses = tickFamily === "outer"
          ? ["zodiac.tick.outer.10deg", "zodiac.tick.outer.5deg", "zodiac.tick.outer.1deg"] as const
          : ["zodiac.tick.inner.10deg", "zodiac.tick.inner.5deg", "zodiac.tick.inner.1deg"] as const;
        for (let degree = 0; degree < 360; degree += 1) {
          const tickIndex = degree % 10 === 0 ? 0 : degree % 5 === 0 ? 1 : 2;
          const share = tickIndex === 0 ? 1 : tickIndex === 1 ? 2 / 3 : 1 / 3;
          draw.line([polar(center, base, degree, asc), polar(center,
            base + (tip - base) * share, degree, asc)], {
            fill: palette.frame, ...semanticLinePaint(style, "degreeTick", style.strokes.hairline, {}, tickClasses[tickIndex], chart),
          });
        }
      }
    }
    return;
  }
  // The Anglo sheet is deliberately hairline-led. Reusing Morinus' heavy
  // configurable ring pen makes the small central figure and subdivision
  // bands look like another classic wheel.
  const hairline = style.strokes.hairline;
  const thick = isAngloWheel(chart) ? hairline : chartRingPenWidth(style, chart, chartSize);
  const drawOuterDegreeRuler = wheelHasOuterDegreeRuler({
    profile, composition: chart.options.wheelComposition,
    hasOuterRing, comparisonWithOuterHouses: showOuterHouseBand,
  });

  // graphchart.py:1575-1583 draws the compound/biwheel outer house band
  // boundaries before the zodiac degree rings whenever houses are visible.
  if (showOuterHouseBand && ringset.rOuterMax && ringset.rOuterHouse) {
    draw.circle(center, ringset.rOuterMax, {
      outline: style.elementColors.outerMaximumRing,
      ...semanticLinePaint(style, "outerMaximumRing", hairline),
    });
    draw.circle(center, ringset.rOuterHouse, {
      outline: style.elementColors.outerHouseRing,
      ...semanticLinePaint(style, "outerHouseRing", hairline),
    });
  }

  draw.circle(center, ringset.r30, {
    outline: style.elementColors.zodiacOuterRing,
    ...semanticLinePaint(style, "zodiacOuterRing", thick),
  });
  if (drawOuterDegreeRuler && !(profile === "anglo" && chart.options.wheelComposition)) {
    draw.circle(center, ringset.rOuter10, {
      outline: style.elementColors.outerDegreeRing,
      ...semanticLinePaint(style, "outerDegreeRing", hairline),
    });
  }

  if (!isAngloWheel(chart) && hasWheelRing(chart, "degree")) {
    draw.circle(center, ringset.r10, {
      outline: style.elementColors.innerDegreeRing,
      ...semanticLinePaint(style, "innerDegreeRing", hairline),
    });
  }
  if ((hasWheelRing(chart, "terms") || hasWheelRing(chart, "decans"))) {
    draw.circle(center, ringset.r0, {
      outline: style.elementColors.zodiacInnerRing,
      ...semanticLinePaint(style, "zodiacInnerRing", hairline),
    });
    if (chart.options.showTerms) {
      draw.circle(center, ringset.rDecans, {
        outline: style.elementColors.termRing,
        ...semanticLinePaint(style, "termRing", hairline),
      });
    }
  }
  const deferAngloInnerBoundaries = isAngloWheel(chart) && hasWheelRing(chart, "houses");
  if (!deferAngloInnerBoundaries) {
    // A ruler hosted in Signs shares its existing rim, including in original order.
    if (isAngloWheel(chart) && ringset.rCuspOuter != null && !wheelHostedCuspRuler(ringset)) {
      draw.circle(center, ringset.rCuspOuter, {
        outline: style.elementColors.cuspOuterRing,
        ...semanticLinePaint(style, "cuspOuterRing", hairline),
      });
    }
    draw.circle(center, ringset.rInner, {
      outline: style.elementColors.innerBoundaryRing,
      ...semanticLinePaint(style, "innerBoundaryRing", thick),
    });
    if (!isCompactWheel(chart) && !isAngloWheel(chart)) {
      draw.circle(center, ringset.rAsp, {
        outline: style.elementColors.aspectBoundaryRing,
        ...semanticLinePaint(style, "aspectBoundaryRing", hairline),
      });
    }
    if (hasWheelRing(chart, "houses")) {
      draw.circle(center, ringset.rHouse, {
        outline: isAngloWheel(chart)
          ? style.elementColors.angloHouseBoundaryRing
          : style.elementColors.houseBoundaryRing,
        ...semanticLinePaint(style, "houseBoundaryRing", hairline),
      });
    }
    draw.circle(center, ringset.rBase, {
      outline: isAngloWheel(chart)
        ? style.elementColors.angloBaseRing
        : style.elementColors.baseRing,
      ...semanticLinePaint(
        style,
        "baseRing",
        isAngloWheel(chart) ? hairline : ascmcPenWidth(style, chart, chartSize),
      ),
    });
  }

  if (hasWheelRing(chart, "zodiac") && isAngloWheel(chart)) {
    for (let deg = 0; deg < 360; deg += 30) {
      draw.line(
        [
          polar(center, ringset.rDecansInner ?? ringset.rCuspOuter ?? ringset.rInner, deg, asc),
          polar(center, ringset.r30, deg, asc),
        ],
        { fill: style.elementColors.zodiacSpoke, ...semanticLinePaint(style, "zodiacSpoke", thick, {}, undefined, chart) },
      );
    }
  } else if (hasWheelRing(chart, "zodiac")) {
    drawRotatedLines(
      draw,
      center,
      asc,
      30,
      ringset.rInner,
      ringset.r30,
      { fill: style.elementColors.zodiacSpoke, ...semanticLinePaint(style, "zodiacSpoke", thick, {}, undefined, chart) },
    );
  }
  if (!isAngloWheel(chart) && hasWheelRing(chart, "degree")) {
    drawRotatedLines(draw, center, asc, 10, ringset.r0, ringset.r10, {
      fill: palette.frame,
      ...semanticLinePaint(
        style,
        "degreeTick",
        degreeTickPenWidth(style, chartSize),
        {},
        "zodiac.tick.inner.10deg",
        chart,
      ),
    });
    drawRotatedLines(draw, center, asc, 5, ringset.r0, ringset.r5, {
      fill: palette.frame,
      ...semanticLinePaint(style, "degreeTick", hairline, {}, "zodiac.tick.inner.5deg", chart),
    });
    drawRotatedLines(draw, center, asc, 1, ringset.r0, ringset.r1, {
      fill: palette.frame,
      ...semanticLinePaint(style, "degreeTick", hairline, {}, "zodiac.tick.inner.1deg", chart),
    });
  }

  if (drawOuterDegreeRuler) {
    if (isAngloWheel(chart)) {
      const attachedInside = profile === "anglo" && Boolean(chart.options.wheelComposition);
      for (let deg = 0; deg < 360; deg += 1) {
        const tipRadius =
          deg % 10 === 0
            ? attachedInside ? ringset.rOuter0 : ringset.rOuter10
            : deg % 5 === 0
              ? attachedInside ? ringset.rOuter1 : ringset.rOuter5
              : attachedInside ? ringset.rOuter5 : ringset.rOuter1;
        draw.line(
          [polar(center, attachedInside ? ringset.rOuter10 : ringset.rOuter0, deg, asc), polar(center, tipRadius, deg, asc)],
          {
            fill: palette.frame,
            ...semanticLinePaint(
              style,
              "degreeTick",
              hairline,
              {},
              deg % 10 === 0
                ? "zodiac.tick.outer.10deg"
                : deg % 5 === 0
                  ? "zodiac.tick.outer.5deg"
                  : "zodiac.tick.outer.1deg",
              chart,
            ),
          },
        );
      }
    } else {
      drawRotatedLines(
        draw,
        center,
        asc,
        10,
        ringset.rOuter0,
        ringset.rOuter10,
        {
          fill: palette.frame,
          ...semanticLinePaint(
            style,
            "degreeTick",
            degreeTickPenWidth(style, chartSize),
            {},
            "zodiac.tick.outer.10deg",
            chart,
          ),
        },
      );
      drawRotatedLines(draw, center, asc, 5, ringset.rOuter0, ringset.rOuter5, {
        fill: palette.frame,
        ...semanticLinePaint(style, "degreeTick", hairline, {}, "zodiac.tick.outer.5deg", chart),
      });
      drawRotatedLines(draw, center, asc, 1, ringset.rOuter0, ringset.rOuter1, {
        fill: palette.frame,
        ...semanticLinePaint(style, "degreeTick", hairline, {}, "zodiac.tick.outer.1deg", chart),
      });
    }
  }
}

type RoutedLinePaint = NonNullable<Parameters<CanvasDraw["line"]>[1]>;

type RoutedBodyColumn = {
  key: BodyKey;
  // The foot is immutable semantic truth: true longitude and therefore house.
  footLongitude: number;
  // The painted column may move for legibility, but it never changes the foot.
  displayedLongitude: number;
  components: readonly Bounds[];
};

type RoutedCuspContext = {
  columns: readonly RoutedBodyColumn[];
  previousCusp: number;
  nextCusp: number;
  structuralLongitudes: readonly number[];
  structuralLineWidth?: number;
  /**
   * Sign-locked paint: never route around a column, always break the cusp
   * across it. The rooted turn is reserved for the modes that own it.
   */
  breakAcrossColumns?: boolean;
  /** Extra clearance carved out of the cusp on each side of a column. */
  breakGapPx?: number;
};

function boundsTouchWithin(left: Bounds, right: Bounds, clearance: number): boolean {
  return (
    left.x <= right.x + right.w + clearance &&
    left.x + left.w + clearance >= right.x &&
    left.y <= right.y + right.h + clearance &&
    left.y + left.h + clearance >= right.y
  );
}

function longitudeOnForwardArc(
  longitude: number,
  start: number,
  end: number,
  epsilon = 1e-9,
): boolean {
  const span = normalize(end - start);
  const progress = normalize(longitude - start);
  return progress > epsilon && progress <= span + epsilon;
}

function footSideOfCusp(
  footLongitude: number,
  cusp: number,
  previousCusp: number,
  nextCusp: number,
): -1 | 1 | null {
  // A foot is the immutable semantic anchor. Resolve its side from the two
  // houses adjacent to this cusp, not from the displaced glyph column. The
  // existing exact-on-ray convention assigns a nanoscale equality to the
  // preceding house.
  if (sameLongitude(footLongitude, cusp, 1e-9)) return -1;
  if (longitudeOnForwardArc(footLongitude, cusp, nextCusp)) return 1;
  if (longitudeOnForwardArc(footLongitude, previousCusp, cusp)) return -1;
  // A body from a non-adjacent house cannot give this cusp a truthful side.
  // Keep the exact cusp and omit only its occupied span instead of guessing.
  return null;
}

function segmentBoundsInterval(
  from: Pt,
  to: Pt,
  box: Bounds,
): [number, number] | null {
  let entry = 0;
  let exit = 1;
  for (const axis of [0, 1] as const) {
    const origin = from[axis];
    const direction = to[axis] - origin;
    const minimum = axis === 0 ? box.x : box.y;
    const maximum = minimum + (axis === 0 ? box.w : box.h);
    if (Math.abs(direction) < 1e-9) {
      if (origin < minimum || origin > maximum) return null;
      continue;
    }
    const first = (minimum - origin) / direction;
    const second = (maximum - origin) / direction;
    entry = Math.max(entry, Math.min(first, second));
    exit = Math.min(exit, Math.max(first, second));
    if (entry > exit) return null;
  }
  return [entry, exit];
}

function segmentIntersectsBounds(from: Pt, to: Pt, box: Bounds): boolean {
  return segmentBoundsInterval(from, to, box) != null;
}

function segmentsIntersect(
  firstFrom: Pt,
  firstTo: Pt,
  secondFrom: Pt,
  secondTo: Pt,
): boolean {
  const cross = (left: Pt, right: Pt) => left[0] * right[1] - left[1] * right[0];
  const firstVector: Pt = [
    firstTo[0] - firstFrom[0],
    firstTo[1] - firstFrom[1],
  ];
  const secondVector: Pt = [
    secondTo[0] - secondFrom[0],
    secondTo[1] - secondFrom[1],
  ];
  const betweenStarts: Pt = [
    secondFrom[0] - firstFrom[0],
    secondFrom[1] - firstFrom[1],
  ];
  const denominator = cross(firstVector, secondVector);
  const epsilon = 1e-9;
  if (Math.abs(denominator) <= epsilon) {
    if (Math.abs(cross(betweenStarts, firstVector)) > epsilon) return false;
    const firstLengthSquared =
      firstVector[0] * firstVector[0] + firstVector[1] * firstVector[1];
    if (firstLengthSquared <= epsilon) return false;
    const startProjection =
      (betweenStarts[0] * firstVector[0] + betweenStarts[1] * firstVector[1]) /
      firstLengthSquared;
    const endProjection = startProjection +
      (secondVector[0] * firstVector[0] + secondVector[1] * firstVector[1]) /
      firstLengthSquared;
    return Math.max(Math.min(startProjection, endProjection), 0) <=
      Math.min(Math.max(startProjection, endProjection), 1) + epsilon;
  }
  const firstProgress = cross(betweenStarts, secondVector) / denominator;
  const secondProgress = cross(betweenStarts, firstVector) / denominator;
  return (
    firstProgress >= -epsilon &&
    firstProgress <= 1 + epsilon &&
    secondProgress >= -epsilon &&
    secondProgress <= 1 + epsilon
  );
}

function pointSegmentDistance(point: Pt, from: Pt, to: Pt): number {
  const dx = to[0] - from[0];
  const dy = to[1] - from[1];
  const lengthSquared = dx * dx + dy * dy;
  if (lengthSquared <= 1e-12) return Math.hypot(point[0] - from[0], point[1] - from[1]);
  const progress = Math.max(
    0,
    Math.min(1, ((point[0] - from[0]) * dx + (point[1] - from[1]) * dy) / lengthSquared),
  );
  return Math.hypot(
    point[0] - (from[0] + dx * progress),
    point[1] - (from[1] + dy * progress),
  );
}

function segmentDistance(firstFrom: Pt, firstTo: Pt, secondFrom: Pt, secondTo: Pt): number {
  if (segmentsIntersect(firstFrom, firstTo, secondFrom, secondTo)) return 0;
  return Math.min(
    pointSegmentDistance(firstFrom, secondFrom, secondTo),
    pointSegmentDistance(firstTo, secondFrom, secondTo),
    pointSegmentDistance(secondFrom, firstFrom, firstTo),
    pointSegmentDistance(secondTo, firstFrom, firstTo),
  );
}

function segmentWithinDistanceOfBounds(
  from: Pt,
  to: Pt,
  box: Bounds,
  distance: number,
): boolean {
  if (segmentIntersectsBounds(from, to, box)) return true;
  const topLeft: Pt = [box.x, box.y];
  const topRight: Pt = [box.x + box.w, box.y];
  const bottomRight: Pt = [box.x + box.w, box.y + box.h];
  const bottomLeft: Pt = [box.x, box.y + box.h];
  return [
    [topLeft, topRight],
    [topRight, bottomRight],
    [bottomRight, bottomLeft],
    [bottomLeft, topLeft],
  ].some(([edgeFrom, edgeTo]) =>
    segmentDistance(from, to, edgeFrom, edgeTo) <= distance + 1e-9
  );
}

function drawRoutedRadialLine(
  draw: CanvasDraw,
  center: Pt,
  asc: WheelFrame,
  longitude: number,
  radiusA: number,
  radiusB: number,
  paint: RoutedLinePaint,
  context?: RoutedCuspContext,
  onPolyline?: (points: readonly Pt[]) => void,
) {
  const innerRadius = Math.min(radiusA, radiusB);
  const outerRadius = Math.max(radiusA, radiusB);
  const snapPoint = ([x, y]: Pt): Pt => paint.pixelSnap === false ? [x, y] : [Math.round(x), Math.round(y)];
  const straightStart = snapPoint(polar(center, innerRadius, longitude, asc));
  const straightEnd = snapPoint(polar(center, outerRadius, longitude, asc));
  const paintLine = (points: [Pt, Pt, ...Pt[]]) => {
    draw.line(points, paint);
    onPolyline?.(points);
  };
  const straight = () => paintLine([straightStart, straightEnd]);
  if (!context?.columns.length) {
    straight();
    return;
  }

  const radialVector: Pt = [
    straightEnd[0] - straightStart[0],
    straightEnd[1] - straightStart[1],
  ];
  const rayLength = Math.hypot(radialVector[0], radialVector[1]);
  if (rayLength < 1e-9) {
    straight();
    return;
  }
  // Use the exact chord Canvas paints as the one geometry frame for
  // hit tests, projections, and route construction. In screen coordinates this
  // perpendicular points toward increasing zodiac longitude.
  const radialUnit: Pt = [radialVector[0] / rayLength, radialVector[1] / rayLength];
  const tangentUnit: Pt = [radialUnit[1], -radialUnit[0]];
  const corners = (box: Bounds): Pt[] => [
    [box.x, box.y],
    [box.x + box.w, box.y],
    [box.x, box.y + box.h],
    [box.x + box.w, box.y + box.h],
  ];
  const lineHalfWidth = Math.max(0.25, paint.width ?? 1) / 2;
  const breakHalfWidth = lineHalfWidth + Math.max(0, context.breakGapPx ?? 0);
  const expandBounds = (box: Bounds, amount: number): Bounds => ({
    x: box.x - amount,
    y: box.y - amount,
    w: box.w + amount * 2,
    h: box.h + amount * 2,
  });
  type ProjectedBox = Bounds & {
    sMin: number;
    sMax: number;
    tMin: number;
    tMax: number;
  };
  const projectBox = (box: Bounds): ProjectedBox => {
    const projected = corners(box).map(([x, y]) => {
      const dx = x - straightStart[0];
      const dy = y - straightStart[1];
      return {
        s: dx * radialUnit[0] + dy * radialUnit[1],
        t: dx * tangentUnit[0] + dy * tangentUnit[1],
      };
    });
    return {
      ...box,
      sMin: Math.min(...projected.map(({ s }) => s)),
      sMax: Math.max(...projected.map(({ s }) => s)),
      tMin: Math.min(...projected.map(({ t }) => t)),
      tMax: Math.max(...projected.map(({ t }) => t)),
    };
  };
  const columns = context.columns.filter(({ components }) => components.length);
  const boxes = columns.flatMap(({ components }) => components);
  const strokedBoxes = boxes.map((box) => expandBounds(box, breakHalfWidth));
  const seedIndices = columns
    .map((column, index) => ({ column, index }))
    .filter(({ column }) =>
      column.components.some((box) =>
        segmentWithinDistanceOfBounds(
          straightStart,
          straightEnd,
          box,
          breakHalfWidth,
        )
      )
    )
    .map(({ index }) => index);
  if (!seedIndices.length) {
    straight();
    return;
  }

  const drawSegmentedFallback = () => {
    const pointAt = (progress: number): Pt => [
      straightStart[0] + (straightEnd[0] - straightStart[0]) * progress,
      straightStart[1] + (straightEnd[1] - straightStart[1]) * progress,
    ];
    const gaps = strokedBoxes
      .map((box) => segmentBoundsInterval(straightStart, straightEnd, box))
      .filter((interval): interval is [number, number] => Boolean(interval))
      .filter(([start, end]) => end > start)
      .sort((left, right) => left[0] - right[0]);
    const merged: Array<[number, number]> = [];
    for (const gap of gaps) {
      const previous = merged[merged.length - 1];
      if (previous && gap[0] <= previous[1]) previous[1] = Math.max(previous[1], gap[1]);
      else merged.push([...gap]);
    }
    let cursor = 0;
    for (const [gapStart, gapEnd] of merged) {
      if (gapStart > cursor + 1e-6) {
        paintLine([pointAt(cursor), pointAt(gapStart)]);
      }
      cursor = Math.max(cursor, gapEnd);
    }
    if (cursor < 1 - 1e-6) {
      paintLine([pointAt(cursor), straightEnd]);
    }
  };

  // Sign-locked paint never bends a cusp: the body owns its column and the
  // cusp is the thing that yields, exactly where it crosses.
  if (context.breakAcrossColumns) {
    drawSegmentedFallback();
    return;
  }

  const visualClearancePx = 2;
  const routeClearancePx = visualClearancePx + lineHalfWidth;
  // Columns whose clearance halos touch are one current painted obstruction;
  // this is geometric and frame-local, never a historical collision group.
  const clusterGapPx = routeClearancePx * 2;
  const localPoint = (s: number, t: number): Pt => [
    straightStart[0] + radialUnit[0] * s + tangentUnit[0] * t,
    straightStart[1] + radialUnit[1] * s + tangentUnit[1] * t,
  ];
  const sides = columns.map(({ footLongitude }) =>
    footSideOfCusp(
      footLongitude,
      longitude,
      context.previousCusp,
      context.nextCusp,
    )
  );
  const connected = (leftIndex: number, rightIndex: number): boolean =>
    columns[leftIndex].components.some((left) =>
      columns[rightIndex].components.some((right) =>
        boundsTouchWithin(left, right, clusterGapPx)
      )
    );
  const expandLocalClosure = (indices: Set<number>) => {
    const queue = [...indices];
    while (queue.length) {
      const current = queue.shift()!;
      for (let candidate = 0; candidate < columns.length; candidate += 1) {
        if (indices.has(candidate) || !connected(current, candidate)) continue;
        indices.add(candidate);
        queue.push(candidate);
      }
    }
  };
  const routeIndices = new Set(seedIndices);
  expandLocalClosure(routeIndices);

  const structuralSegments = context.structuralLongitudes
    .filter((candidate, index, values) =>
      !sameLongitude(candidate, longitude) &&
      values.findIndex((value) => sameLongitude(value, candidate)) === index
    )
    .map((candidate) => [
      snapPoint(polar(center, innerRadius, candidate, asc)),
      snapPoint(polar(center, outerRadius, candidate, asc)),
    ] as [Pt, Pt]);

  // Each pass can add only a column hit by the candidate shaft. This makes the
  // search bounded by the app's finite body set and prevents collision-history
  // chains from changing an unrelated cusp.
  for (let pass = 0; pass <= columns.length; pass += 1) {
    const routeSides = new Set([...routeIndices].map((index) => sides[index]));
    if (routeSides.size !== 1 || routeSides.has(null)) {
      drawSegmentedFallback();
      return;
    }
    const footSide = [...routeSides][0]!;
    const routeSide = -footSide;
    const routeBoxes = [...routeIndices]
      .flatMap((index) => columns[index].components)
      .map(projectBox);
    const turnS = Math.max(
      0,
      Math.min(...routeBoxes.map((box) => box.sMin)) - routeClearancePx,
    );
    const routeT = routeSide < 0
      ? Math.min(...routeBoxes.map((box) => box.tMin)) - routeClearancePx
      : Math.max(...routeBoxes.map((box) => box.tMax)) + routeClearancePx;
    const rootFromCenter: Pt = [
      straightStart[0] - center[0],
      straightStart[1] - center[1],
    ];
    const rootS = rootFromCenter[0] * radialUnit[0] + rootFromCenter[1] * radialUnit[1];
    const rootT = rootFromCenter[0] * tangentUnit[0] + rootFromCenter[1] * tangentUnit[1];
    const outerS2 = outerRadius * outerRadius - (rootT + routeT) ** 2;
    if (outerS2 <= 0) {
      drawSegmentedFallback();
      return;
    }
    const outerS = -rootS + Math.sqrt(outerS2);
    if (outerS <= turnS + 0.5) {
      drawSegmentedFallback();
      return;
    }
    const candidate = [
      straightStart,
      snapPoint(localPoint(turnS, 0)),
      snapPoint(localPoint(turnS, routeT)),
      snapPoint(localPoint(outerS, routeT)),
    ].filter((point, index, points) =>
      index === 0 || point[0] !== points[index - 1][0] || point[1] !== points[index - 1][1]
    );
    if (candidate.length < 3) {
      drawSegmentedFallback();
      return;
    }
    const segments = candidate.slice(1).map((point, index) => [
      candidate[index],
      point,
    ] as [Pt, Pt]);
    const structuralHalfWidth = Math.max(
      0.25,
      context.structuralLineWidth ?? paint.width ?? 1,
    ) / 2;
    if (structuralSegments.some(([from, to]) =>
      segments.some(([candidateFrom, candidateTo]) =>
        segmentDistance(candidateFrom, candidateTo, from, to) <=
          lineHalfWidth + structuralHalfWidth + 1e-9
      )
    )) {
      drawSegmentedFallback();
      return;
    }
    const hitIndices = columns
      .map((column, index) => ({ column, index }))
      .filter(({ column }) =>
        column.components.some((box) =>
          segments.some(([from, to]) =>
            segmentWithinDistanceOfBounds(from, to, box, lineHalfWidth)
          )
        )
      )
      .map(({ index }) => index);
    if (!hitIndices.length) {
      paintLine(candidate as [Pt, Pt, ...Pt[]]);
      return;
    }
    if (hitIndices.some((index) => sides[index] !== footSide)) {
      drawSegmentedFallback();
      return;
    }
    const previousSize = routeIndices.size;
    hitIndices.forEach((index) => routeIndices.add(index));
    expandLocalClosure(routeIndices);
    if (routeIndices.size === previousSize) break;
  }
  drawSegmentedFallback();
}

function drawHouses(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
  bodyLayout?: BodyLayout,
  onCuspPolyline?: (houseIndex: number, points: readonly Pt[]) => void,
) {
  const angleLongitudes = [drawingAngles(chart).asc, drawingAngles(chart).dsc, drawingAngles(chart).mc, drawingAngles(chart).ic];
  const linePaint = {
    fill: style.elementColors.houseCusp,
    ...semanticLinePaint(
      style,
      "houseCusp" as const,
      style.strokes.hairline,
      {},
      "houses.inner.cusp",
    ),
  };
  const structuralLineWidth = Math.max(
    linePaint.width ?? 1,
    semanticLinePaint(
      style,
      "angle" as const,
      style.strokes.angloStructural,
    ).width ?? 1,
  );
  const routedLayout =
    isAngloWheel(chart) && usesColumnAwareCusps(chart) && bodyLayout;
  const breakAcrossColumns = usesSignLockedLayout(chart);
  const planets = planetById(chart);
  const routedColumns: RoutedBodyColumn[] = routedLayout
    ? bodyKeys(chart).flatMap((key) => {
        const footLongitude = bodyLongitude(chart, planets, key);
        const components = routedLayout.componentBounds.get(key);
        if (footLongitude == null || !components?.length) return [];
        return [{
          key,
          footLongitude,
          displayedLongitude: footLongitude + (routedLayout.bodyShifts.get(key) ?? 0),
          components,
        }];
      })
    : [];
  const structuralLongitudes = [...drawingCusps(chart), ...angleLongitudes];
  for (let i = 0; i < 12; i++) {
    const cusp = drawingCusps(chart)[i];
    if (isAngloWheel(chart) && angleLongitudes.some((angle) => sameLongitude(cusp, angle))) {
      continue;
    }
    const startRadius = Math.min(ringset.rBase, ringset.rInner);
    const endRadius = Math.max(ringset.rBase, ringset.rInner);
    if (!routedLayout) {
      const points: [Pt, Pt] = [
        polar(center, startRadius, cusp, asc),
        polar(center, endRadius, cusp, asc),
      ];
      draw.line(points, linePaint);
      onCuspPolyline?.(i + 1, points);
      continue;
    }

    drawRoutedRadialLine(
      draw,
      center,
      asc,
      cusp,
      startRadius,
      endRadius,
      linePaint,
      {
        columns: routedColumns,
        previousCusp: drawingCusps(chart)[(i + 11) % 12],
        nextCusp: drawingCusps(chart)[(i + 1) % 12],
        structuralLongitudes,
        structuralLineWidth,
        breakAcrossColumns,
        breakGapPx: breakAcrossColumns ? style.collision.cuspBreakGapPx : 0,
      },
      (points) => onCuspPolyline?.(i + 1, points),
    );
  }
}

function drawAngloHouseCuspTicks(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  if (!isAngloWheel(chart)) return;
  const exterior = hasWheelRing(chart, "cuspLabels")
    ? wheelExteriorCuspTickRadii(ringset, ringset.r30 * style.geometry.anglo.houseCuspTickScale) : undefined;
  // Cusp-only wheels seat their twelve markers in the annotation band. Anglo
  // seats them in the cusp ruler, so disabling that band removes its markers.
  if (!exterior && !hasWheelRing(chart, "cuspRuler")
    && !(isCuspBandWheel(chart) && hasWheelRing(chart, "cuspLabels"))) return;
  const layout = composedWheelLayout(ringset);
  const hosted = wheelHostedCuspRuler(ringset);
  const ruler = chart.options.wheelComposition
    ? resolvedWheelLayout(ringset)?.bands.find(band => band.id === "cuspRuler" && band.visible) ?? hosted
    : hosted;
  const rulerEnds = ruler ? wheelCuspRulerTickEnds(chart.options.wheelComposition, ruler) : null;
  const composed = layout != null;
  const preferredTick = ringset.r30 * style.geometry.anglo.houseCuspTickScale;
  const rulerTick = (ruler || composed) && hasWheelRing(chart, "cuspRuler")
    ? Math.min(preferredTick, ruler ? ruler.outer - ruler.inner
      : Math.max(0, (ringset.rCuspOuter ?? 0) - (ringset.rCuspRulerInner ?? 0)))
    : preferredTick;
  const rulerDirection = rulerEnds ? Math.sign(rulerEnds.tip - rulerEnds.base)
    : (composed || hasWheelRing(chart, "terms") || hasWheelRing(chart, "decans")) ? -1 : 1;
  const angleLongitudes = [drawingAngles(chart).asc, drawingAngles(chart).dsc, drawingAngles(chart).mc, drawingAngles(chart).ic];
  for (const cusp of drawingCusps(chart)) {
    // A shared angular cusp is already expressed by its heavier structural
    // ray; adding the ordinary inward cusp marker makes a false double tick.
    if (!exterior && angleLongitudes.some((angle) => sameLongitude(cusp, angle))) continue;
    const color = palette.angles;
    if (ringset.rCuspOuter != null) {
      draw.line(
        [
          polar(center, exterior?.[0] ?? rulerEnds?.base ?? ringset.rCuspOuter, cusp, asc),
          polar(center, exterior?.[1] ?? (rulerEnds?.base ?? ringset.rCuspOuter) + rulerDirection * rulerTick, cusp, asc),
        ],
        {
          fill: color,
          ...semanticLinePaint(
            style,
            "subdivision",
            style.strokes.angloStructural,
            {},
            "zodiac.tick.angloHouseCusp",
          ),
        },
      );
    }
  }
}

function redrawMainCircles(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  chartSize: number,
  palette: ChartPalette,
  chart: Chart,
  style: WheelRenderStyle,
) {
  if (composedWheelLayout(ringset)) return;
  draw.circle(center, ringset.rInner, {
    outline: style.elementColors.innerBoundaryRing,
    ...semanticLinePaint(
      style,
      "innerBoundaryRing",
      isAngloWheel(chart)
        ? style.strokes.hairline
        : chartRingPenWidth(style, chart, chartSize),
    ),
  });
  draw.circle(center, ringset.rBase, {
    outline: isAngloWheel(chart)
      ? style.elementColors.angloBaseRing
      : style.elementColors.baseRing,
    ...semanticLinePaint(
      style,
      "baseRing",
      isAngloWheel(chart)
        ? style.strokes.hairline
        : ascmcPenWidth(style, chart, chartSize),
    ),
  });
  if (isAngloWheel(chart) && hasWheelRing(chart, "houses")) {
    // Redraw the house-number boundary after cusp spokes so the intermediate
    // ring stays continuous and legible on dark themes.
    draw.circle(center, ringset.rHouse, {
      outline: style.elementColors.angloHouseBoundaryRing,
      ...semanticLinePaint(style, "houseBoundaryRing", style.strokes.hairline),
    });
  }
  if (isAngloWheel(chart) && ringset.rCuspOuter != null && !wheelHostedCuspRuler(ringset)) {
    draw.circle(center, ringset.rCuspOuter, {
      outline: style.elementColors.cuspOuterRing,
      ...semanticLinePaint(style, "cuspOuterRing", style.strokes.hairline),
    });
  }
}


function drawTermsLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  if (!hasWheelRing(chart, "terms") || !chart.options.terms?.length) {
    return;
  }
  for (let signIndex = 0; signIndex < chart.options.terms.length; signIndex += 1) {
    for (const segment of chart.options.terms[signIndex]) {
      // Boundary longitude resolved daemon-side (ChartTermSegment.boundaryLon).
      const deg = segment.boundaryLon ?? signIndex * 30 + segment.size;
      const p1 = polar(center, ringset.rTerms, deg, asc);
      const p2 = polar(center, ringset.rTermsInner ?? ringset.rDecans, deg, asc);
      draw.line([p1, p2], {
        fill: style.elementColors.termBoundary,
        ...semanticLinePaint(style, "termBoundary", style.strokes.hairline, {}, undefined, chart),
      });
    }
  }
}

function drawTerms(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  fontSymbols: string,
  smallSymbolSize: number,
  style: WheelRenderStyle,
) {
  if (!hasWheelRing(chart, "terms") || !chart.options.terms?.length) {
    return;
  }
  for (let signIndex = 0; signIndex < chart.options.terms.length; signIndex += 1) {
    for (const segment of chart.options.terms[signIndex]) {
      // Ruler longitude + glyph resolved daemon-side.
      const midDeg = segment.rulerLon ?? signIndex * 30 + segment.size / 2;
      const paint = fittedGlyphTypographyPaint(style, "subdivisions.term.glyph", {
        font: fontSymbols, size: smallSymbolSize,
        color: subdivisionGlyphColor(style, "term", chart.planets.find(p => p.seId === segment.rulerSeId)?.color ?? palette.planets[segment.rulerSeId] ?? palette.peregrin, chart.options.usePlanetColorsForSubdivisions !== false),
      });
      const pt = polar(center, ringset.rTermsPlanet, midDeg, asc);
      draw.text(
        [pt[0] - paint.size / 2, pt[1] - paint.size / 2],
        segment.rulerGlyph ?? "",
        {...typographyTextOpts(paint), ...zodiacFurnitureSnap(chart)},
      );
    }
  }
}

function drawDecanLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  if (!hasWheelRing(chart, "decans")) {
    return;
  }
  // graphchart.py:3765-3773 starts at the current sign boundary (0 degrees)
  // and then advances by 10-degree decans, so sign-boundary decan ticks overdraw
  // the existing 30-degree spokes.
  for (let deg = 0; deg < 360; deg += 10) {
    const p1 = polar(center, ringset.rDecansInner ?? ringset.rCuspOuter ?? ringset.rInner, deg, asc);
    const p2 = polar(center, ringset.rDecans, deg, asc);
    draw.line([p1, p2], {
      fill: style.elementColors.decanBoundary,
      ...semanticLinePaint(style, "decanBoundary", style.strokes.hairline, {}, undefined, chart),
    });
  }
}

function drawAngloCuspRuler(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  sizingReference: WheelContentSizingReference,
  bands: readonly ResolvedWheelBand[],
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  // A 360-degree 1/5/10 tick sweep is a ZODIAC instrument: it shows the whole
  // ecliptic as a continuous scale. The house wheel shows the zodiac only as
  // the position printed on each cusp and on each body, so it paints no ruler
  // at all — the twelve cusp ticks (drawAngloHouseCuspTicks) mark its divisions
  // instead, and this band is left as the standoff between rim and cusp runs.
  if (!hasWheelRing(chart, "cuspRuler")) return;
  if (!isAngloWheel(chart) || ringset.rCuspOuter == null) return;
  const layout = composedWheelLayout(ringset);
  const hosted = wheelHostedCuspRuler(ringset);
  const ruler = chart.options.wheelComposition
    ? resolvedWheelLayout(ringset)?.bands.find(band => band.id === "cuspRuler" && band.visible) ?? hosted
    : hosted;
  const rulerEnds = ruler ? wheelCuspRulerTickEnds(chart.options.wheelComposition, ruler) : null;
  const composed = layout != null;
  const inward = rulerEnds ? rulerEnds.tip < rulerEnds.base
    : composed || hasWheelRing(chart, "terms") || hasWheelRing(chart, "decans");
  const direction = inward ? -1 : 1;
  const base = rulerEnds?.base ?? ringset.rCuspOuter;
  const rulerTicks = style.geometry.anglo.cuspRulerTicks;
  const rulerBand = ruler ? ruler.outer - ruler.inner
    : (ringset.rCuspOuter ?? 0) - (ringset.rCuspRulerInner ?? ringset.rCuspLabelOuter ?? 0);
  const tickLength = (classId: string, scale: number) =>
    resolveWheelCuspTickLength(style, classId, scale, bands, sizingReference);
  const shortTick = tickLength("zodiac.tick.angloCuspRuler.1deg", rulerTicks.short);
  const mediumTick = tickLength("zodiac.tick.angloCuspRuler.5deg", rulerTicks.medium);
  const longTick = tickLength("zodiac.tick.angloCuspRuler.10deg", rulerTicks.long);
  for (let deg = 0; deg < 360; deg += 1) {
    if (!inward && deg % 30 === 0) continue;
    const preferred = deg % 10 === 0 ? longTick : deg % 5 === 0 ? mediumTick : shortTick;
    const length = ruler?.overlay ? Math.min(rulerBand, preferred) : preferred;
    draw.line(
      [
        polar(center, base, deg, asc),
        polar(center, base + direction * length, deg, asc),
      ],
      {
        fill: palette.frame,
        ...semanticLinePaint(
          style,
          "subdivision",
          style.strokes.hairline,
          {},
          deg % 10 === 0
            ? "zodiac.tick.angloCuspRuler.10deg"
            : deg % 5 === 0
              ? "zodiac.tick.angloCuspRuler.5deg"
              : "zodiac.tick.angloCuspRuler.1deg",
          chart,
        ),
      },
    );
  }
}

function drawDecans(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  fontSymbols: string,
  smallSymbolSize: number,
  style: WheelRenderStyle,
) {
  if (!hasWheelRing(chart, "decans") || !chart.options.decans?.length) {
    return;
  }
  // Ruler longitude + glyph resolved daemon-side (ChartDecanRuler).
  for (const signDecan of chart.options.decans) {
    for (const ruler of signDecan.rulers ?? []) {
      const paint = fittedGlyphTypographyPaint(style, "subdivisions.decan.glyph", {
        font: fontSymbols, size: smallSymbolSize,
        color: subdivisionGlyphColor(style, "decan", chart.planets.find(p => p.seId === ruler.rulerSeId)?.color ?? palette.planets[ruler.rulerSeId] ?? palette.peregrin, chart.options.usePlanetColorsForSubdivisions !== false),
      });
      const pt = polar(center, ringset.rDecansPlanet, ruler.rulerLon, asc);
      draw.text(
        [pt[0] - paint.size / 2, pt[1] - paint.size / 2],
        ruler.rulerGlyph,
        {...typographyTextOpts(paint), ...zodiacFurnitureSnap(chart)},
      );
    }
  }
}

function layoutHouseName(
  draw: TextMeasurer,
  center: Pt,
  radius: number,
  asc: WheelFrame,
  chart: Chart,
  houseIndex: number,
  fontUi: string,
  fontSize: number,
  layoutUnit: number,
  style: WheelRenderStyle,
  classId: "houses.inner.label" | "houses.outer.label",
): PositionedText {
  const cusp = drawingCusps(chart)[houseIndex];
  const nextCusp = drawingCusps(chart)[(houseIndex + 1) % 12];
  const width = ((nextCusp - cusp + 360) % 360) || 30;
  const pt = polar(center, radius, cusp + width / 2, asc);
  const paint = semanticTypographyPaint(style, classId, {
    font: fontUi,
    size: fontSize,
    color: isAngloWheel(chart)
      ? style.elementColors.angloHouseLabel
      : style.elementColors.houseLabel,
  });
  if (isAngloWheel(chart)) {
    const text = String(houseIndex + 1);
    const [w, h] = draw.textsize(text, typographyTextOpts(paint));
    return {
      x: pt[0] - w / 2,
      y: pt[1] - h / 2,
      w,
      h,
      text,
      ...positionedTextPaint(paint),
      classId,
    };
  }
  let xOffset = layoutUnit * style.labels.houseClassicOffsetScale;
  let yOffset = layoutUnit * style.labels.houseClassicOffsetScale;
  if (houseIndex === 0 || houseIndex === 1) {
    xOffset = 0;
    yOffset = layoutUnit * style.labels.houseClassicOffsetScale;
    if (houseIndex === 1) {
      xOffset = layoutUnit * style.labels.houseSecondOffsetScale;
    }
  }
  const text = HOUSE_GLYPHS_ROMAN[houseIndex];
  const [w, h] = draw.textsize(text, typographyTextOpts(paint));
  return {
    x: pt[0] - xOffset,
    y: pt[1] - yOffset,
    w,
    h,
    text,
    ...positionedTextPaint(paint),
    classId,
  };
}

function drawHouseNames(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  fontUi: string,
  fontSize: number,
  layoutUnit: number,
  style: WheelRenderStyle,
  classId: "houses.inner.label" | "houses.outer.label",
) {
  void palette;
  for (let i = 0; i < 12; i++) {
    paintPositionedText(draw, [
      layoutHouseName(
        draw,
        center,
        ringset.rHouseName,
        asc,
        chart,
        i,
        fontUi,
        fontSize,
        layoutUnit,
        style,
        classId,
      ),
    ]);
  }
}

function drawSigns(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  fontSymbols: string,
  signSize: number,
  style: WheelRenderStyle,
  fontUi: string,
) {
  asc = referenceScaleFrame(chart, asc);
  if (mundaneHouseBand(chart)) {
    drawMundaneHouseBandLabels(draw, center, ringset, asc, chart, fontUi, signSize, style);
    return;
  }
  for (let i = 0; i < 12; i++) {
    const pt = polar(center, ringset.rSign, i * 30 + 15, asc);
    const paint = fittedGlyphTypographyPaint(style, "zodiac.signGlyph", {
      font: fontSymbols,
      size: signSize,
      color: chart.options.signColors?.[i] ?? palette.signs,
    });
    draw.text(
      [pt[0] - paint.size / 2, pt[1] - paint.size / 2],
      signGlyph(i, chart.options.signVariant),
      {...typographyTextOpts(paint), ...zodiacFurnitureSnap(chart)},
    );
  }
}

/** House labels centred in the equal mundane sectors of the house band. They
 * keep the house-label colour and family, sized to the band they replace. */
function drawMundaneHouseBandLabels(
  draw: CanvasDraw, center: Pt, ringset: RingSet, asc: WheelFrame, chart: Chart,
  fontUi: string, signSize: number, style: WheelRenderStyle,
) {
  const paint = semanticTypographyPaint(style, "houses.inner.label", {
    font: fontUi, size: signSize * 0.72, color: style.elementColors.houseLabel,
  });
  const opts = typographyTextOpts(paint);
  for (let i = 0; i < 12; i++) {
    const pt = polar(center, ringset.rSign, drawingCusps(chart)[i] + 15, asc);
    const text = HOUSE_GLYPHS_ROMAN[i];
    const [w, h] = draw.textsize(text, opts);
    draw.text([pt[0] - w / 2, pt[1] - h / 2], text, {...opts, ...MOVING_TEXT});
  }
}

/**
 * A point on a fixed screen-space arrowhead.
 *
 * An arrowhead's half-width is a DRAWING shape, not a zodiacal offset, so the
 * longitude is projected once and the offset applied in drawing degrees after.
 * Offsetting the longitude first stretches the head by the local house scale on
 * the House Wheel — and an angle sits exactly on a cusp, so its two sides take
 * the scales of two different houses and the head comes out skewed.
 */
function arrowPoint(
  center: Pt,
  radius: number,
  longitude: number,
  offsetDegrees: number,
  asc: WheelFrame,
): Pt {
  return polar(
    center,
    radius,
    asc.projection.project(longitude) + offsetDegrees,
    asc.rotation,
  );
}

function angleArrowGeometry(
  style: WheelRenderStyle, ringset: RingSet, anglo: boolean, width: number,
  outer = false,
) {
  const classId = outer ? "angles.outer.arrowhead" : "angles.inner.arrowhead";
  const shaft = semanticLinePaint(style, "angle", width, {},
    outer ? "angles.outer.ray" : "angles.inner.ray");
  return resolveWheelArrowGeometry(style,
    anglo ? ringset.rInner - ringset.r30 * style.strokes.arrows.angloBaseInsetScale : ringset.rASCMC,
    anglo ? ringset.rInner : ringset.rArrow,
    anglo ? style.strokes.arrows.angloHalfAngleDegrees : style.strokes.arrows.halfAngleDegrees,
    shaft.width, classId, shaft.lineCap, anglo ? "filled" : "outlined", anglo);
}

function angleArrowVertices(
  center: Pt, lon: number, asc: WheelFrame,
  geometry: ReturnType<typeof resolveWheelArrowGeometry>,
): [Pt, Pt, Pt] {
  const base = arrowPoint(center, geometry.baseRadius, lon, 0, asc);
  const unit = arrowPoint([0, 0], 1, lon, 0, asc);
  const dx = -unit[1] * geometry.halfWidth, dy = unit[0] * geometry.halfWidth;
  return [[base[0] - dx, base[1] - dy], [base[0] + dx, base[1] + dy],
    arrowPoint(center, geometry.apexRadius, lon, 0, asc)];
}

function paintAngleArrow(
  draw: CanvasDraw, center: Pt, asc: WheelFrame, lon: number,
  geometry: ReturnType<typeof resolveWheelArrowGeometry>, color: string,
  width: number, style: WheelRenderStyle, authoringClass: WheelAuthoringLineClass,
) {
  const [left, right, apex] = angleArrowVertices(center, lon, asc, geometry);
  const paint = semanticLinePaint(style, "angle", width, {
    lineCap: style.strokes.arrows.lineCap,
    lineJoin: style.strokes.arrows.lineJoin,
  }, authoringClass);
  if (geometry.arrowStyle === "outlined" || geometry.arrowStyle === "open") {
    if (geometry.arrowStyle === "outlined") draw.line([left, right], { fill: color, ...paint });
    draw.line([right, apex], { fill: color, ...paint });
    draw.line([apex, left], { fill: color, ...paint });
    return;
  }
  const ctx = draw.ctx;
  ctx.save();
  ctx.fillStyle = paint.fill ?? color;
  ctx.globalAlpha = paint.opacity ?? 1;
  ctx.beginPath();
  ctx.moveTo(apex[0], apex[1]);
  ctx.lineTo(left[0], left[1]);
  if (geometry.arrowStyle === "stealth") {
    const notch = arrowPoint(center, geometry.notchRadius, lon, 0, asc);
    ctx.lineTo(notch[0], notch[1]);
  }
  ctx.lineTo(right[0], right[1]);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawArrow(
  draw: CanvasDraw, center: Pt, ringset: RingSet, asc: WheelFrame,
  lon: number, color: string, width: number, style: WheelRenderStyle,
  authoringClass: WheelAuthoringLineClass = "angles.inner.arrowhead",
) {
  paintAngleArrow(draw, center, asc, lon,
    angleArrowGeometry(style, ringset, false, width, authoringClass === "angles.outer.arrowhead"),
    color, width, style, authoringClass);
}

function drawAngloCuspArrow(
  draw: CanvasDraw, center: Pt, ringset: RingSet, asc: WheelFrame,
  lon: number, color: string, style: WheelRenderStyle,
) {
  paintAngleArrow(draw, center, asc, lon,
    angleArrowGeometry(style, ringset, true, style.strokes.angloStructural),
    color, style.strokes.angloStructural, style, "angles.inner.arrowhead");
}

function innerAngleShaftRadius(chart: Chart, ringset: RingSet, style: WheelRenderStyle,
  chartSize: number, arrow: boolean): number {
  const anglo = isAngloWheel(chart);
  if (!arrow || !angleArrowheadsVisible(chart)) return anglo ? ringset.rInner : ringset.rASCMC;
  return angleArrowGeometry(style, ringset, anglo,
    anglo ? style.strokes.angloStructural : ascmcPenWidth(style, chart, chartSize)).shaftRadius;
}

function drawAscMC(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  chartSize: number,
  palette: ChartPalette,
  style: WheelRenderStyle,
  bodyLayout?: BodyLayout,
) {
  if (fixedZodiacWheel(chart)) return;
  const width = isAngloWheel(chart)
    ? style.strokes.hairline
    : ascmcPenWidth(style, chart, chartSize);
  const lons = [drawingAngles(chart).asc, drawingAngles(chart).dsc, drawingAngles(chart).mc, drawingAngles(chart).ic];
  const anglePlanets = planetById(chart);
  const angleColumns: RoutedBodyColumn[] =
    isAngloWheel(chart) && usesSignLockedLayout(chart) && bodyLayout
      ? bodyKeys(chart).flatMap((key) => {
          const footLongitude = bodyLongitude(chart, anglePlanets, key);
          const components = bodyLayout.componentBounds.get(key);
          if (footLongitude == null || !components?.length) return [];
          return [{
            key,
            footLongitude,
            displayedLongitude: footLongitude + (bodyLayout.bodyShifts.get(key) ?? 0),
            // The glyph alone. A cusp yields to the whole column, but an angle
            // carrying its own arrowhead must stay legible as one line, so it
            // notches around the opaque glyph and passes behind the thin
            // numeric rows instead of opening a column-long hole.
            components: components.slice(0, 1),
          }];
        })
      : [];
  for (let index = 0; index < lons.length; index += 1) {
    const lon = lons[index];
    const shaftRadius = innerAngleShaftRadius(chart, ringset, style, chartSize, index === 0 || index === 2);
    if (isAngloWheel(chart)) {
      const isAscMc = index === 0 || index === 2;
      const axisPaint = {
        fill: style.elementColors.angleRay,
        ...semanticLinePaint(style, "angle" as const, style.strokes.angloStructural),
      };
      // Sign-locked lets a label stand on an angle, so the axis has to yield
      // exactly like an ordinary cusp does. Every other mode keeps angle ink
      // whole and unbroken.
      if (angleColumns.length) {
        drawRoutedRadialLine(
          draw,
          center,
          asc,
          lon,
          ringset.rBase,
          shaftRadius,
          axisPaint,
          {
            columns: angleColumns,
            previousCusp: lon - 90,
            nextCusp: lon + 90,
            structuralLongitudes: [],
            breakAcrossColumns: true,
            breakGapPx: style.collision.angleBreakGapPx,
          },
        );
      } else {
        draw.line(
          [polar(center, ringset.rBase, lon, asc), polar(center, shaftRadius, lon, asc)],
          axisPaint,
        );
      }
      if (isAscMc && angleArrowheadsVisible(chart)) {
        drawAngloCuspArrow(
          draw,
          center,
          ringset,
          asc,
          lon,
          style.elementColors.angleRay,
          style,
        );
      }
    } else {
      const p1 = polar(center, ringset.rBase, lon, asc);
      const p2 = polar(center, shaftRadius, lon, asc);
      draw.line([p1, p2], {
        fill: style.elementColors.angleRay,
        ...semanticLinePaint(style, "angle", width),
      });
    }
  }
  if (!isAngloWheel(chart) && angleArrowheadsVisible(chart)) {
    drawArrow(draw, center, ringset, asc, drawingAngles(chart).asc, style.elementColors.angleRay, width, style);
    drawArrow(draw, center, ringset, asc, drawingAngles(chart).mc, style.elementColors.angleRay, width, style);
  }
}

function arrangeBodies(
  draw: TextMeasurer,
  chart: Chart,
  center: Pt,
  asc: WheelFrame,
  rPlanet: number,
  fontSymbols: string,
  fontUi: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  includeAngles = false,
  includePositionStacks = false,
  includeSharedAngles = true,
  includeHouseCuspRays = Boolean(hasWheelRing(chart, "houses")),
  outerTypography = false,
  usePrimaryGlyphSize = false,
  motionMarkerRadius?: number,
  frameworkChart: Chart = chart,
): Map<LayoutKey, number> {
  // Retained in the established call contract, but ordinary cusp visibility
  // must never alter body packing; only hard angle sectors constrain it.
  void includeHouseCuspRays;
  includePositionStacks = includePositionStacks && Boolean(chart.options.showPositions);
  const bodySize =
    outerTypography && !usePrimaryGlyphSize
      ? typography.outerSize
      : typography.bodySize;
  const layoutUnit = outerTypography
    ? typography.outerLayoutUnit
    : typography.layoutUnit;
  const angleLabelSize = outerTypography
    ? typography.outerAngleLabelSize
    : typography.angleLabelSize;
  const planets = planetById(chart);
  const anglo = isAngloWheel(chart);
  const ordered = layoutKeys(
    chart, includeAngles, includeSharedAngles, frameworkChart,
  )
    .map((key) => ({
      key,
      longitude: layoutLongitude(chart, planets, key, frameworkChart),
    }))
    .filter((entry): entry is { key: LayoutKey; longitude: number } => entry.longitude != null)
    .sort((a, b) => a.longitude - b.longitude);

  const shifts = new Map<LayoutKey, number>(
    ordered.map((entry) => [entry.key, 0] as const),
  );
  const count = ordered.length;
  if (count < 2) {
    return shifts;
  }

  type LayoutRect = { x: number; y: number; w: number; h: number };
  const expandRect = (rect: LayoutRect, pad: number): LayoutRect => ({
    x: rect.x - pad,
    y: rect.y - pad,
    w: rect.w + pad * 2,
    h: rect.h + pad * 2,
  });
  const rawBoxCache = ordered.map(() => new Map<string, LayoutRect[]>());
  const rawBoxesAt = (idx: number): LayoutRect[] => {
    const entry = ordered[idx];
    const shift = shifts.get(entry.key) ?? 0;
    const cacheKey = `${shift}`;
    const cached = rawBoxCache[idx].get(cacheKey);
    if (cached) return cached;
    const remember = (boxes: LayoutRect[]) => {
      rawBoxCache[idx].set(cacheKey, boxes);
      return boxes;
    };
    const shiftedLon = entry.longitude + shift;
    const pt = polar(center, rPlanet, shiftedLon, asc);
    const glyph = layoutGlyph(chart, planets, entry.key);
    const angleLabel = entry.key === "__asc" || entry.key === "__mc";
    const glyphPaint = semanticTypographyPaint(
      style,
      layoutGlyphClassId(entry.key, outerTypography),
      {
        font: layoutGlyphFont(chart, entry.key, fontSymbols, fontUi),
        size: angleLabel ? angleLabelSize : bodySize,
        weight:
          angleLabel
            ? style.typography.ratios.angleLabelWeight
            : undefined,
        color:
          angleLabel
            ? style.elementColors.angleLabel
            : bodyColor(chart, planets, entry.key as BodyKey, style.palette),
      },
      layoutGlyphSize(entry.key, 1, 1, typography.syzygyScale),
    );
    const [w, h] = draw.textsize(
      glyph,
      typographyTextOpts(glyphPaint),
    );
    const glyphRect = angleLabel
      ? { x: pt[0] - w / 2, y: pt[1] - h / 2, w, h }
      : {
          x: pt[0] - glyphPaint.size / 2,
          y: pt[1] - glyphPaint.size / 2,
          w,
          h,
        };
    const position = style.typography.ratios.angloBodyPosition;
    // Degree readouts are fitted after the established glyph layout. Enabling
    // them must never move planets or change their existing tick lines.
    const boxes = [glyphRect];
    const minorOutline = !angleLabel ? bodyMinorDignityDecoration(chart,
      planets.get(entry.key as PlanetId), glyphRect, glyphPaint.size, style, outerTypography, draw, typography, glyph, typographyTextOpts(glyphPaint)) : undefined;
    if (minorOutline) boxes.push(minorOutline.bounds);
    if (!anglo) return remember(boxes);
    if (entry.key === "__asc" || entry.key === "__mc") {
      const degMin = entry.key === "__asc" ? frameworkChart.angles.ascDegMin : frameworkChart.angles.mcDegMin;
      if (!outerTypography && chart.options.showPositions && degMin
        && hasCuspAnnotationRing(chart) && !angleSharesHouseCusp(frameworkChart, entry.key)) {
        boxes.push(...layoutAngloBodyPosition(draw, center, { rPlanet }, entry.longitude,
          shiftedLon, asc, 0, degMin.degText, degMin.minText, chart, style.palette,
          fontUi, fontSymbols, typography, style, true));
      }
      return remember(boxes);
    }
    if (includePositionStacks && !outerTypography) {
      const bodyPosition = bodyDegMin(chart, planets, entry.key);
      if (bodyPosition) {
        const [degText, minText] = bodyPosition;
        const positionRows = [
          {
            text: `${degText}°`,
            radius: rPlanet - layoutUnit * position.degreeRadiusOffset,
            font: fontUi,
            size: typography.angloBodyPosition.degreeSize,
            classId: "bodies.inner.position.degree" as const,
          },
          {
            text: positionSignGlyph(chart, entry.longitude, signGlyph),
            radius: rPlanet - layoutUnit * position.signRadiusOffset,
            font: fontSymbols,
            size: typography.angloBodyPosition.signSize,
            classId: "bodies.inner.position.sign" as const,
          },
          {
            text: minText,
            radius: rPlanet - layoutUnit * position.minuteRadiusOffset,
            font: fontUi,
            size: typography.angloBodyPosition.minuteSize,
            classId: "bodies.inner.position.minute" as const,
          },
        ];
        for (const row of positionRows) {
          if (!showChartPositionMinutes(chart) && row.classId === "bodies.inner.position.minute") continue;
          const rowPt = polar(center, row.radius, shiftedLon, asc);
          const rowPaint = semanticTypographyPaint(style, row.classId, {
            font: row.font,
            size: row.size,
            color: style.palette.positions,
          });
          const [rowW, rowH] = draw.textsize(
            row.text,
            typographyTextOpts(rowPaint),
          );
          boxes.push({
            x: rowPt[0] - rowW / 2,
            y: rowPt[1] - rowH / 2,
            w: rowW,
            h: rowH,
          });
        }
      }
    }
    const marker =
      entry.key === "__fortune" || entry.key === "__vertex" || entry.key === "__syzygy" || entry.key === "__eclipse"
        ? ""
        : planets.get(entry.key)?.motion ?? "";
    if (marker && motionMarkerRadius != null) {
      boxes.push(
        resolveMotionMarkerBounds(
          draw,
          marker,
          fontUi,
          motionMarkerSize(
            chart,
            marker,
            outerTypography ? typography.outerMotionSize : typography.motionSize,
            outerTypography,
          ),
          style,
          outerTypography ? "bodies.outer.motion" : "bodies.inner.motion",
          glyphRect,
          glyphPaint.size,
        ),
      );
    }
    return remember(boxes);
  };
  const boxCache = ordered.map(() => new Map<string, LayoutRect[]>());
  const boxesAt = (idx: number): LayoutRect[] => {
    const shift = shifts.get(ordered[idx].key) ?? 0;
    const cacheKey = `${shift}`;
    const cached = boxCache[idx].get(cacheKey);
    if (cached) return cached;
    const collision = style.collision;
    const pad = anglo
      ? Math.max(collision.bodyPadMin, layoutUnit * collision.bodyPadScale)
      : 0;
    const boxes = rawBoxesAt(idx).map((box, boxIdx) =>
      expandRect(box, boxIdx === 0 ? pad : pad * collision.positionRowPadScale),
    );
    boxCache[idx].set(cacheKey, boxes);
    return boxes;
  };

  const boxSetsOverlap = (left: LayoutRect[], right: LayoutRect[], extraGap = 0) => {
    const halfGap = extraGap / 2;
    const expandedLeft = halfGap ? left.map((box) => expandRect(box, halfGap)) : left;
    const expandedRight = halfGap ? right.map((box) => expandRect(box, halfGap)) : right;
    return expandedLeft.some((a) =>
      expandedRight.some((b) => overlap(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h)),
    );
  };
  // Signed depth of the deepest box contact: ≥ 0 exactly when
  // `boxSetsOverlap` reports an overlap, negative by the clearance otherwise.
  const boxSetsPenetration = (left: LayoutRect[], right: LayoutRect[], extraGap = 0) => {
    let deepest = Number.NEGATIVE_INFINITY;
    for (const a of left) {
      for (const b of right) {
        const across = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) + extraGap;
        const along = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) + extraGap;
        deepest = Math.max(deepest, Math.min(across, along));
      }
    }
    return deepest;
  };

  // Angles are hard semantic boundaries. Ordinary house cusps are paint only:
  // they never perturb body placement, so showing/routing them cannot change
  // a stepped chart's label columns.
  const angleRayLongitudes = anglo
    ? [
        drawingAngles(frameworkChart).asc,
        drawingAngles(frameworkChart).dsc,
        drawingAngles(frameworkChart).mc,
        drawingAngles(frameworkChart).ic,
      ].filter(
        (lon, index, values) =>
          values.findIndex((candidate) => sameLongitude(candidate, lon)) === index,
      )
    : [];
  const fixedRayLongitudes = angleRayLongitudes;
  const fixedRays = fixedRayLongitudes.map((longitude) => {
    const rayPt = polar(center, 1, longitude, asc);
    const ux = rayPt[0] - center[0];
    const uy = rayPt[1] - center[1];
    return { longitude, ux, uy, nx: -uy, ny: ux };
  });
  const sortedSectorLongitudes = (longitudes: number[]) => longitudes
    .map((longitude) => normalize(longitude))
    .sort((left, right) => left - right);
  const hardSectorLongitudes = sortedSectorLongitudes(fixedRayLongitudes);
  // Sign-locked layout adds the twelve sign boundaries as *soft* sector walls.
  // The packer already distinguishes hard rays (angles, which reserve real
  // clearance) from soft ones, so a glyph may sit flush against a sign line but
  // never past it, and a stellium packs as one block inside its own sign.
  const signLocked = anglo && !outerTypography && usesSignLockedLayout(chart);
  // Sign-locked inverts which boundary is strict. The sign wall holds the whole
  // label column; an angle keeps only its centre line, which no body may cross,
  // while the ink itself yields and breaks. Without this the clearance an angle
  // reserves for its own label pins a dense cluster and forces it to spread
  // backwards, out of the very signs this mode exists to hold.
  const anglesArePermeable = signLocked;
  const signSectorLongitudes = signLocked
    ? sortedSectorLongitudes([
        ...fixedRayLongitudes,
        ...Array.from({ length: 12 }, (_, index) => index * 30).filter(
          (boundary) =>
            !fixedRayLongitudes.some((ray) => sameLongitude(ray, boundary)),
        ),
      ])
    : [];
  const isHardRay = (longitude: number) =>
    fixedRayLongitudes.some((ray) => sameLongitude(ray, longitude));
  // A sign whose members cannot fit inside it opens its walls rather than
  // returning the whole wheel to angle-only packing. Which wall opens is the
  // decision that matters visually: a cluster that must overflow should spill
  // in the direction that leaves the fewest bodies standing in a sign they do
  // not occupy, so opening one wall is always preferred to opening both.
  const withoutSoftWalls = (
    rays: number[],
    sectorIdx: number,
    side: "start" | "end" | "both",
  ): number[] => {
    const startIdx = sectorIdx;
    const endIdx = (sectorIdx + 1) % rays.length;
    return rays.filter((ray, index) => {
      const opened =
        (side !== "end" && index === startIdx) ||
        (side !== "start" && index === endIdx);
      return !opened || isHardRay(ray);
    });
  };
  const sectorIndexFor = (rays: number[], longitude: number): number => {
    const foot = normalize(longitude);
    let result = rays.length - 1;
    for (let idx = 0; idx < rays.length; idx += 1) {
      // Exact-on-ray belongs to the preceding sector. Use the same nanoscale
      // threshold in both the ordered packer and its bounded fallback so a
      // body can change sides only after its true longitude crosses the ray.
      if (rays[idx] < foot - 1e-9) result = idx;
      else break;
    }
    return result;
  };
  const sectorBoundsFor = (rays: number[], entry: { key: LayoutKey; longitude: number }) => {
    if (
      entry.key === "__asc" ||
      entry.key === "__mc" ||
      rays.length < 2
    ) {
      return { minimum: Number.NEGATIVE_INFINITY, maximum: Number.POSITIVE_INFINITY };
    }
    const foot = normalize(entry.longitude);
    const sectorIdx = sectorIndexFor(rays, foot);
    const start = rays[sectorIdx];
    const end = start + normalize(
      rays[(sectorIdx + 1) % rays.length] - start,
    );
    const ideal = start + normalize(foot - start);
    return { minimum: start - ideal, maximum: end - ideal };
  };
  const trueRaySectorBounds = ordered.map((entry) =>
    sectorBoundsFor(hardSectorLongitudes, entry)
  );
  const shiftStaysInTrueRaySector = (
    idx: number,
    candidateShift: number,
  ): boolean => {
    const bounds = trueRaySectorBounds[idx];
    return (
      candidateShift >= bounds.minimum - 1e-9 &&
      candidateShift <= bounds.maximum + 1e-9
    );
  };
  const boxIntersectsRay = (
    box: LayoutRect,
    ray: { ux: number; uy: number; nx: number; ny: number },
    padding = Math.max(
      style.collision.fixedRayPadMin,
      layoutUnit * style.collision.fixedRayPadScale,
    ),
  ): boolean => {
    const { ux, uy, nx, ny } = ray;
    const boxCenterX = box.x + box.w / 2;
    const boxCenterY = box.y + box.h / 2;
    const dx = boxCenterX - center[0];
    const dy = boxCenterY - center[1];
    const along = dx * ux + dy * uy;
    if (along <= 0) return false;
    const cross = Math.abs(dx * nx + dy * ny);
    const crossExtent = Math.abs(nx) * box.w / 2 + Math.abs(ny) * box.h / 2;
    return (
      cross <=
      crossExtent + padding
    );
  };
  // `infeasibleSector` names the one sector whose members could not fit, so a
  // sign-locked retry can relax exactly that sign. Audit failures report null:
  // they are not attributable to a single sector.
  type SectorPackResult =
    | { readonly ok: true }
    | { readonly ok: false; readonly infeasibleSector: number | null };
  const packFailed = (infeasibleSector: number | null): SectorPackResult => {
    ordered.forEach((entry) => shifts.set(entry.key, 0));
    return { ok: false, infeasibleSector };
  };
  const packAngloSectors = (rays: number[]): SectorPackResult => {
    if (!anglo || outerTypography || rays.length < 2) {
      return { ok: false, infeasibleSector: null };
    }

    const bodyIndices = ordered
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) => entry.key !== "__asc" && entry.key !== "__mc")
      .map(({ idx }) => idx);
    if (!bodyIndices.length) return { ok: false, infeasibleSector: null };

    // Anglo body rows are a polar typesetting problem: longitude supplies the
    // desired tangent coordinate while the selected structural boundaries
    // constrain label centres. Solve every sector once with ordered isotonic projection instead
    // of repeatedly jostling pairs. The solve is linear per sector, followed by
    // one exact bounded validation over the app's fixed body set; it returns
    // clear bodies to their true feet and has no density-dependent loop.
    const tangentGapPx = Math.max(1, layoutUnit * 0.02);
    const rayGapPx = tangentGapPx;
    const position = style.typography.ratios.angloBodyPosition;
    const minimumRowRadius = includePositionStacks
      ? Math.max(1, rPlanet - layoutUnit * position.minuteRadiusOffset)
      : Math.max(1, rPlanet);
    const rayGapDegrees = Math.atan2(rayGapPx, minimumRowRadius) * 180 / Math.PI;
    const signedDelta = (left: number, right: number) =>
      ((left - right + 540) % 360) - 180;
    const longitudeAt = (x: number, y: number) =>
      asc.projection.unproject(
        normalize(
          asc.rotation + Math.atan2(center[1] - y, x - center[0]) * 180 / Math.PI - 180,
        ),
      );
    const footprintAt = (
      idx: number,
      candidateLongitude: number,
      firstBox = 0,
    ): { left: number; right: number } => {
      const entry = ordered[idx];
      const saved = shifts.get(entry.key) ?? 0;
      shifts.set(entry.key, candidateLongitude - entry.longitude);
      let minimum = 0;
      let maximum = 0;
      for (const box of rawBoxesAt(idx).slice(firstBox)) {
        const padded = expandRect(box, tangentGapPx / 2);
        for (const [x, y] of [
          [padded.x, padded.y],
          [padded.x + padded.w, padded.y],
          [padded.x, padded.y + padded.h],
          [padded.x + padded.w, padded.y + padded.h],
        ] as Pt[]) {
          const delta = signedDelta(longitudeAt(x, y), normalize(candidateLongitude));
          minimum = Math.min(minimum, delta);
          maximum = Math.max(maximum, delta);
        }
      }
      shifts.set(entry.key, saved);
      return { left: -minimum, right: maximum };
    };
    const isotonicProjection = (values: number[]): number[] => {
      type Block = { start: number; end: number; sum: number; count: number; mean: number };
      const blocks: Block[] = [];
      for (let idx = 0; idx < values.length; idx += 1) {
        blocks.push({ start: idx, end: idx, sum: values[idx], count: 1, mean: values[idx] });
        while (
          blocks.length > 1 &&
          blocks[blocks.length - 2].mean > blocks[blocks.length - 1].mean
        ) {
          const right = blocks.pop()!;
          const left = blocks.pop()!;
          const sum = left.sum + right.sum;
          const count = left.count + right.count;
          blocks.push({
            start: left.start,
            end: right.end,
            sum,
            count,
            mean: sum / count,
          });
        }
      }
      const projected = new Array<number>(values.length);
      for (const block of blocks) {
        for (let idx = block.start; idx <= block.end; idx += 1) {
          projected[idx] = block.mean;
        }
      }
      return projected;
    };
    const angleObstacle = (longitude: number, side: "left" | "right") => {
      const angleIdx = ordered.findIndex(
        (entry) =>
          (entry.key === "__asc" || entry.key === "__mc") &&
          sameLongitude(entry.longitude, longitude),
      );
      if (angleIdx < 0) return 0;
      const footprint = footprintAt(angleIdx, longitude);
      return side === "left" ? footprint.right : footprint.left;
    };

    for (let sectorIdx = 0; sectorIdx < rays.length; sectorIdx += 1) {
      const start = rays[sectorIdx];
      const end = start + normalize(rays[(sectorIdx + 1) % rays.length] - start);
      const members = bodyIndices
        .filter((idx) => sectorIndexFor(rays, ordered[idx].longitude) === sectorIdx)
        .map((idx) => ({
          idx,
          ideal: start + normalize(ordered[idx].longitude - start),
        }))
        .sort((left, right) => {
          const angularOrder = left.ideal - right.ideal;
          if (angularOrder) return angularOrder;
          const leftKey = String(ordered[left.idx].key);
          const rightKey = String(ordered[right.idx].key);
          return leftKey < rightKey ? -1 : leftKey > rightKey ? 1 : 0;
        });
      if (!members.length) continue;

      const footprintsFor = (
        firstBox = 0,
        longitudes = members.map((member) => member.ideal),
      ) => members.map(({ idx }, memberIdx) =>
        footprintAt(idx, longitudes[memberIdx], firstBox)
      );
      const firstLayoutBox = 0;
      let footprints = footprintsFor(firstLayoutBox);
      const geometry = () => {
        const cumulative = new Array<number>(members.length).fill(0);
        for (let idx = 1; idx < members.length; idx += 1) {
          cumulative[idx] =
            cumulative[idx - 1] + footprints[idx - 1].right + footprints[idx].left;
        }
        const leftWall = footprintAt(members[0].idx, start, firstLayoutBox);
        const rightWall = footprintAt(
          members[members.length - 1].idx,
          end,
          firstLayoutBox,
        );
        // Three kinds of wall, not two. A guarded angle reserves room for its
        // own label and a visible gap. A permeable angle reserves nothing: the
        // centre still cannot be crossed, but a label may stand on the line and
        // notch it. A sign wall reserves the member's own footprint, so the
        // whole column stays inside the sign.
        const clearanceAt = (ray: number, side: "left" | "right", wall: number) => {
          if (fixedRayLongitudes.some((candidate) => sameLongitude(candidate, ray))) {
            return anglesArePermeable
              ? 1e-9
              : angleObstacle(ray, side) + rayGapDegrees + wall;
          }
          return wall + 1e-9;
        };
        return {
          cumulative,
          // A hard ray additionally reserves room for the angle's own label and
          // a visible gap. A soft ray reserves only the member's footprint, so
          // the whole column sits inside its sign and cannot collide with the
          // neighbouring sign's column across the boundary.
          lower: start + clearanceAt(start, "left", leftWall.left),
          upper:
            end -
            clearanceAt(end, "right", rightWall.right) -
            cumulative[cumulative.length - 1],
        };
      };
      let { cumulative, lower, upper } = geometry();
      if (lower > upper + 1e-9) return packFailed(sectorIdx);
      const project = () => {
        const projected = isotonicProjection(
          members.map((member, idx) => member.ideal - cumulative[idx]),
        );
        if (lower > upper) {
          // Angular envelopes are deliberately conservative unions of several
          // independent radial rows. When they exceed the sector by a sliver,
          // use the minimum-span centered projection and let the exact 2-D box
          // and ray audit below decide; no heuristic relaxation is retained.
          const centered = (lower + upper) / 2;
          return projected.map(() => centered);
        }
        return projected.map((value) => Math.min(upper, Math.max(lower, value)));
      };
      let projected = project();
      let displayedLongitudes = projected.map((value, idx) => value + cumulative[idx]);
      // Axis-aligned Canvas boxes change angular footprint slightly after the
      // projection. One fixed refinement at the projected coordinates keeps
      // the solve exact without an unbounded relaxation loop.
      footprints = footprintsFor(firstLayoutBox, displayedLongitudes);
      ({ cumulative, lower, upper } = geometry());
      if (lower > upper + 1e-9) return packFailed(sectorIdx);
      projected = project();
      displayedLongitudes = projected.map((value, idx) => value + cumulative[idx]);
      members.forEach((member, idx) => {
        const displayed = displayedLongitudes[idx];
        shifts.set(ordered[member.idx].key, displayed - member.ideal);
      });
    }

    const packedBoxes = ordered.map((_, idx) =>
      rawBoxesAt(idx).map((box) => expandRect(box, tangentGapPx / 2)),
    );
    for (let leftIdx = 0; leftIdx < count - 1; leftIdx += 1) {
      for (let rightIdx = leftIdx + 1; rightIdx < count; rightIdx += 1) {
        if (boxSetsOverlap(packedBoxes[leftIdx], packedBoxes[rightIdx])) {
          return packFailed(null);
        }
      }
    }
    const packedSectorBounds = ordered.map((entry) => sectorBoundsFor(rays, entry));
    for (const idx of bodyIndices) {
      const shift = shifts.get(ordered[idx].key) ?? 0;
      const bounds = packedSectorBounds[idx];
      if (
        shift < bounds.minimum - 1e-9 ||
        shift > bounds.maximum + 1e-9 ||
        (!anglesArePermeable &&
          fixedRays.some((ray) =>
            rawBoxesAt(idx).some((box) => boxIntersectsRay(box, ray, rayGapPx)),
          ))
      ) {
        return packFailed(null);
      }
    }
    return { ok: true };
  };
  // The packer minimizes displacement from true feet; it has no notion that
  // standing in the wrong sign costs anything. When a solved sector has room
  // left over, slide it as one rigid block toward the side that returns bodies
  // to their own sign. Order, spacing, and every true foot are untouched: only
  // the block's position inside its own sector changes.
  const improveSignResidency = (rays: number[]) => {
    if (rays.length < 2) return;
    const bodyIndices = ordered
      .map((entry, idx) => ({ entry, idx }))
      .filter(({ entry }) => entry.key !== "__asc" && entry.key !== "__mc")
      .map(({ idx }) => idx);
    if (!bodyIndices.length) return;
    const bounds = ordered.map((entry) => sectorBoundsFor(rays, entry));
    const signOf = (longitude: number) => Math.floor(normalize(longitude) / 30);
    // How far past its own sign a body stands. Two placements can strand the
    // same number of bodies while one keeps them hard against their own sign
    // and the other flings them a whole sign away; this is what separates them,
    // and it is what makes the block travel toward residency rather than
    // settling for the least movement.
    const exileOf = (foot: number, shift: number) => {
      const home = Math.floor(normalize(foot) / 30) * 30;
      const offset = ((normalize(foot + shift) - home + 540) % 360) - 180;
      if (offset >= 0 && offset < 30) return 0;
      return offset < 0 ? -offset : offset - 30;
    };
    // A rigid translation cannot change spacing inside the moved block, so only
    // the moved members can newly collide, leave their sector, or reach an
    // angle. Everything else is already known good from the solve.
    const stateIsLegal = (moved: readonly number[]): boolean => {
      const isMoved = new Set(moved);
      for (const idx of moved) {
        const boxes = rawBoxesAt(idx);
        const shift = shifts.get(ordered[idx].key) ?? 0;
        if (
          shift < bounds[idx].minimum - 1e-9 ||
          shift > bounds[idx].maximum + 1e-9 ||
          (!anglesArePermeable &&
            fixedRays.some((ray) => boxes.some((box) => boxIntersectsRay(box, ray))))
        ) {
          return false;
        }
        for (let other = 0; other < count; other += 1) {
          if (isMoved.has(other)) continue;
          if (boxSetsOverlap(boxes, rawBoxesAt(other))) return false;
        }
      }
      return true;
    };
    type Residency = { strays: number; exile: number; worst: number; travel: number };
    const score = (): Residency => {
      let strays = 0;
      let exile = 0;
      let worst = 0;
      let travel = 0;
      for (const idx of bodyIndices) {
        const shift = shifts.get(ordered[idx].key) ?? 0;
        travel += Math.abs(shift);
        const beyond = exileOf(ordered[idx].longitude, shift);
        if (beyond > 0) {
          strays += 1;
          exile += beyond;
          worst = Math.max(worst, beyond);
        }
      }
      return { strays, exile, worst, travel };
    };
    // An over-full sign has a flat optimum: every position that strands the
    // same bodies costs the same total exile, because one body's gain is
    // another's loss. Least travel picks the end of that plateau nearest the
    // solver's own starting point, which is how a cluster ends up flung a whole
    // sign backwards while an equally optimal placement sat beside its sign.
    // Settle the plateau on the smallest worst case instead, so no single body
    // is stranded far from the sign it occupies.
    const better = (candidate: Residency, incumbent: Residency) => {
      const ladder: ReadonlyArray<(value: Residency) => number> = [
        (value) => value.strays,
        (value) => value.exile,
        (value) => value.worst,
        (value) => value.travel,
      ];
      for (const rung of ladder) {
        const delta = rung(candidate) - rung(incumbent);
        if (delta < -1e-9) return true;
        if (delta > 1e-9) return false;
      }
      return false;
    };

    // Nothing to rescue on an ordinary chart, and this is the common case.
    if (score().strays === 0) return;

    for (let sectorIdx = 0; sectorIdx < rays.length; sectorIdx += 1) {
      const members = bodyIndices.filter(
        (idx) => sectorIndexFor(rays, ordered[idx].longitude) === sectorIdx,
      );
      if (!members.length) continue;
      const strayingHere = members.some((idx) => {
        const shift = shifts.get(ordered[idx].key) ?? 0;
        return signOf(ordered[idx].longitude + shift) !== signOf(ordered[idx].longitude);
      });
      if (!strayingHere) continue;
      const base = members.map((idx) => shifts.get(ordered[idx].key) ?? 0);
      // Two finite families of offers, and between them they contain every
      // position worth testing. Sign edges are where the stray count can
      // change; the crossings are where two bodies are exiled equally far,
      // which is where the worst case is smallest. Without the crossings the
      // search can only land on an edge and the balanced placement between two
      // edges is unreachable.
      const margin = style.collision.signResidencyMarginDegrees;
      const wrap = (value: number) => ((value + 540) % 360) - 180;
      const edges = members.map((idx, memberIdx) => {
        const home = signOf(ordered[idx].longitude) * 30;
        return {
          displayed: ordered[idx].longitude + base[memberIdx],
          lower: home + margin,
          upper: home + 30 - margin,
        };
      });
      // The block can only travel as far as its most constrained member allows.
      // Establishing that window first turns the candidate families into a
      // handful of real offers instead of a long list that is mostly rejected
      // by the audits one expensive validation at a time.
      let travelMin = Number.NEGATIVE_INFINITY;
      let travelMax = Number.POSITIVE_INFINITY;
      members.forEach((idx, memberIdx) => {
        travelMin = Math.max(travelMin, bounds[idx].minimum - base[memberIdx]);
        travelMax = Math.min(travelMax, bounds[idx].maximum - base[memberIdx]);
      });
      const deltas = new Set<number>();
      const offer = (value: number) => {
        const delta = wrap(value);
        if (delta < travelMin - 1e-9 || delta > travelMax + 1e-9) return;
        // Coarse enough to collapse duplicates, fine enough that the balanced
        // placement is not rounded away.
        deltas.add(Math.round(delta * 1000) / 1000);
      };
      for (const edge of edges) {
        offer(edge.lower - edge.displayed);
        offer(edge.upper - edge.displayed);
      }
      for (const below of edges) {
        for (const above of edges) {
          if (below === above) continue;
          offer((below.lower - below.displayed + above.upper - above.displayed) / 2);
        }
      }
      const apply = (delta: number) => {
        members.forEach((idx, memberIdx) => {
          shifts.set(ordered[idx].key, base[memberIdx] + delta);
        });
      };
      let incumbent = score();
      let bestDelta = 0;
      for (const delta of [...deltas].sort((left, right) => left - right)) {
        if (Math.abs(delta) < 1e-9) continue;
        apply(delta);
        if (stateIsLegal(members)) {
          const candidate = score();
          if (better(candidate, incumbent)) {
            incumbent = candidate;
            bestDelta = delta;
          }
        }
        apply(bestDelta);
      }
      apply(bestDelta);
    }
  };

  if (signLocked) {
    const readShifts = () => ordered.map((entry) => shifts.get(entry.key) ?? 0);
    const writeShifts = (values: readonly number[]) => {
      ordered.forEach((entry, idx) => shifts.set(entry.key, values[idx]));
    };
    // The objective a reader actually sees: a body standing in a sign it does
    // not occupy. Ties break on total travel, so an overflow stays as close to
    // its true feet as the walls allow.
    const displacementCost = (): { strays: number; travel: number } => {
      let strays = 0;
      let travel = 0;
      ordered.forEach((entry, idx) => {
        if (entry.key === "__asc" || entry.key === "__mc") return;
        const shift = shifts.get(entry.key) ?? 0;
        travel += Math.abs(shift);
        if (
          Math.floor(normalize(entry.longitude) / 30) !==
            Math.floor(normalize(entry.longitude + shift) / 30)
        ) {
          strays += 1;
        }
        void idx;
      });
      return { strays, travel };
    };
    // Bounded by the twelve sign walls: every retry strictly shrinks the ray
    // set and the worst case converges on the angle-only sectors below.
    let rays = signSectorLongitudes;
    for (let attempt = 0; rays.length >= 2 && attempt <= 12; attempt += 1) {
      const result = packAngloSectors(rays);
      if (result.ok) {
        improveSignResidency(rays);
        return shifts;
      }
      if (result.infeasibleSector == null) break;
      // Prefer spilling over exactly one wall. Both single-wall openings are
      // solved and scored; opening both walls is the last resort.
      let best: { rays: number[]; shifts: number[]; strays: number; travel: number } | null =
        null;
      for (const side of ["start", "end"] as const) {
        const candidateRays = withoutSoftWalls(rays, result.infeasibleSector, side);
        if (candidateRays.length === rays.length || candidateRays.length < 2) continue;
        if (!packAngloSectors(candidateRays).ok) continue;
        const { strays, travel } = displacementCost();
        if (
          !best ||
          strays < best.strays ||
          (strays === best.strays && travel < best.travel - 1e-9)
        ) {
          best = { rays: candidateRays, shifts: readShifts(), strays, travel };
        }
      }
      if (best) {
        writeShifts(best.shifts);
        improveSignResidency(best.rays);
        return shifts;
      }
      const opened = withoutSoftWalls(rays, result.infeasibleSector, "both");
      if (opened.length === rays.length) break;
      rays = opened;
    }
  }
  // The bounded shift search below is the degraded last resort and keeps the
  // angle-only walls in every mode; sign locking is a packer guarantee, not a
  // constraint the fallback can honour without risking an unsolvable frame.
  if (packAngloSectors(hardSectorLongitudes).ok) {
    if (signLocked) improveSignResidency(hardSectorLongitudes);
    return shifts;
  }

  const layoutIsCoherent = (): boolean => {
    const currentBoxes = ordered.map((_, idx) => boxesAt(idx));
    const boxesByLeft = currentBoxes
      .flatMap((boxes, owner) => boxes.map((box) => ({ box, owner })))
      .sort((left, right) => left.box.x - right.box.x);
    for (let leftIdx = 0; leftIdx < boxesByLeft.length - 1; leftIdx += 1) {
      const left = boxesByLeft[leftIdx];
      const leftEdge = left.box.x + left.box.w;
      for (let rightIdx = leftIdx + 1; rightIdx < boxesByLeft.length; rightIdx += 1) {
        const right = boxesByLeft[rightIdx];
        if (right.box.x >= leftEdge) break;
        if (
          left.owner !== right.owner &&
          overlap(
            left.box.x,
            left.box.y,
            left.box.w,
            left.box.h,
            right.box.x,
            right.box.y,
            right.box.w,
            right.box.h,
          )
        ) {
          return false;
        }
      }
    }
    return ordered.every((entry, idx) =>
      entry.key === "__asc" || entry.key === "__mc"
        ? true
        : shiftStaysInTrueRaySector(
            idx,
            shifts.get(entry.key) ?? 0,
          ) &&
          fixedRays.every((ray) =>
            currentBoxes[idx].every((box) => !boxIntersectsRay(box, ray)),
          ),
    );
  };
  const shiftPathCrossesBody = (
    idx: number,
    startShift: number,
    delta: number,
    excluded = new Set<number>([idx]),
  ): boolean => {
    const direction = Math.sign(delta);
    const distance = Math.abs(delta);
    if (!direction) return false;
    const start = normalize(ordered[idx].longitude + startShift);
    return ordered.some((other, otherIdx) => {
      if (excluded.has(otherIdx)) return false;
      const otherLongitude = normalize(
        other.longitude + (shifts.get(other.key) ?? 0),
      );
      const towardBody = direction > 0
        ? normalize(otherLongitude - start)
        : normalize(start - otherLongitude);
      return towardBody > 1e-9 && towardBody < distance - 1e-9;
    });
  };

  const releaseClearShift = (idx: number): boolean => {
    const entry = ordered[idx];
    const currentShift = shifts.get(entry.key) ?? 0;
    if (currentShift === 0) return false;

    shifts.set(entry.key, 0);
    const trueBoxes = boxesAt(idx);
    const clearsBodies = ordered.every(
      (_, otherIdx) =>
        otherIdx === idx || !boxSetsOverlap(trueBoxes, boxesAt(otherIdx)),
    );
    const clearsFixedRays =
      entry.key === "__asc" ||
      entry.key === "__mc" ||
      fixedRays.every((ray) =>
        trueBoxes.every((box) => !boxIntersectsRay(box, ray)),
      );
    if (clearsBodies && clearsFixedRays) return true;

    shifts.set(entry.key, currentShift);
    return false;
  };
  const collisionClusters = (): number[][] => {
    // Spacing may be necessary inside a dense group, but a shared translation
    // of that whole group is never semantic. Derive groups from collisions at
    // their true longitudes so independent bodies and clusters cannot pull one
    // another away from their own ticks. This graph is private to body
    // recentering; structural paint reads only current painted geometry.
    const savedShifts = ordered.map((entry) => shifts.get(entry.key) ?? 0);
    ordered.forEach((entry) => shifts.set(entry.key, 0));
    const trueBoxes = ordered.map((_, idx) => boxesAt(idx));
    ordered.forEach((entry, idx) => shifts.set(entry.key, savedShifts[idx]));

    const parents = ordered.map((_, idx) => idx);
    const find = (idx: number): number => {
      let root = idx;
      while (parents[root] !== root) root = parents[root];
      while (parents[idx] !== idx) {
        const parent = parents[idx];
        parents[idx] = root;
        idx = parent;
      }
      return root;
    };
    const unite = (leftIdx: number, rightIdx: number) => {
      const leftRoot = find(leftIdx);
      const rightRoot = find(rightIdx);
      if (leftRoot !== rightRoot) parents[rightRoot] = leftRoot;
    };
    for (let leftIdx = 0; leftIdx < count - 1; leftIdx += 1) {
      for (let rightIdx = leftIdx + 1; rightIdx < count; rightIdx += 1) {
        if (boxSetsOverlap(trueBoxes[leftIdx], trueBoxes[rightIdx])) {
          unite(leftIdx, rightIdx);
        }
      }
    }
    const byRoot = new Map<number, number[]>();
    for (let idx = 0; idx < count; idx += 1) {
      const root = find(idx);
      const cluster = byRoot.get(root) ?? [];
      cluster.push(idx);
      byRoot.set(root, cluster);
    }
    return [...byRoot.values()].filter((cluster) => cluster.length > 1);
  };
  // Every search that moves a body resolves to this fine resolution, never to
  // whole 0.1° ticks: a tick-resolution answer is a staircase of the inputs and
  // makes spread glyphs jump a tick at a time as a stepped chart turns.
  const clearRefinementIterations = 14;
  const fineShiftDegrees =
    style.collision.shiftStepDegrees / 2 ** clearRefinementIterations;
  const recenterCollisionClusters = (clusters: number[][]) => {
    if (!layoutIsCoherent()) return;
    for (const cluster of clusters) {
      const baseShifts = cluster.map((idx) => shifts.get(ordered[idx].key) ?? 0);
      const commonShift =
        baseShifts.reduce((sum, shift) => sum + shift, 0) / baseShifts.length;
      const targetDelta = -commonShift;
      if (Math.abs(targetDelta) < 1e-9) continue;

      const applyDelta = (delta: number) => {
        cluster.forEach((idx, clusterIdx) =>
          shifts.set(ordered[idx].key, baseShifts[clusterIdx] + delta),
        );
      };
      const crossesIndependentBody = (delta: number): boolean => {
        const clusterSet = new Set(cluster);
        return cluster.some((idx, clusterIdx) =>
          shiftPathCrossesBody(idx, baseShifts[clusterIdx], delta, clusterSet),
        );
      };
      const deltaIsClear = (delta: number): boolean => {
        if (
          cluster.some((idx, clusterIdx) =>
            !shiftStaysInTrueRaySector(
              idx,
              baseShifts[clusterIdx] + delta,
            ),
          )
        ) {
          return false;
        }
        applyDelta(delta);
        return (
          !crossesIndependentBody(delta) &&
          layoutIsCoherent()
        );
      };

      if (deltaIsClear(targetDelta)) continue;

      // A cusp, angle, or independent body can bound recentering. Move only
      // as far as the first valid side permits; never teleport the current
      // group across fixed structural geometry or another label.
      let clearDelta = 0;
      let blockedDelta = targetDelta;
      while (Math.abs(blockedDelta - clearDelta) > fineShiftDegrees) {
        const candidate = (clearDelta + blockedDelta) / 2;
        if (deltaIsClear(candidate)) clearDelta = candidate;
        else blockedDelta = candidate;
      }
      applyDelta(clearDelta);
    }
  };
  const tightenCollisionClusters = (clusters: number[][]) => {
    if (!layoutIsCoherent()) return;
    for (const cluster of clusters) {
      const baseShifts = cluster.map((idx) => shifts.get(ordered[idx].key) ?? 0);
      const maximumShift = Math.max(...baseShifts.map(Math.abs));
      if (maximumShift < fineShiftDegrees) continue;

      const applyScale = (scale: number) => {
        cluster.forEach((idx, clusterIdx) =>
          shifts.set(ordered[idx].key, baseShifts[clusterIdx] * scale),
        );
      };

      // A solved cluster can be collision-free yet wider than this frame
      // requires. First prove that one fine contraction is safe; an
      // already-tight cluster then stays as solved at the cost of one probe.
      // The contraction is fine, not a 0.1° tick, so the cluster's width
      // follows the geometry continuously instead of in tick-sized jumps.
      const oneStepScale = Math.max(
        0,
        1 - fineShiftDegrees / maximumShift,
      );
      applyScale(oneStepScale);
      if (!layoutIsCoherent()) {
        applyScale(1);
        continue;
      }

      let blockedScale = 0;
      let clearScale = oneStepScale;
      applyScale(blockedScale);
      if (layoutIsCoherent()) continue;
      while ((clearScale - blockedScale) * maximumShift > fineShiftDegrees) {
        const candidate = (blockedScale + clearScale) / 2;
        applyScale(candidate);
        if (layoutIsCoherent()) clearScale = candidate;
        else blockedScale = candidate;
      }
      applyScale(clearScale);
    }
  };
  const normalizedShifts = (): Map<LayoutKey, number> => {
    // A nonzero offset may survive only while the body's true longitude is
    // obstructed in this frame. Sweep both ways so releasing one body can free
    // its neighbor, then remove any non-semantic translation shared by a
    // collision cluster.
    // Members of a true-longitude collision cluster move as one group here:
    // releasing one member against the group's old translated positions can
    // manufacture a false "clear" result and tear the group apart. Isolated
    // bodies, by contrast, return directly to zero whenever their true tick is
    // clear; their historical path is not an obstruction.
    const clusters = collisionClusters();
    const clustered = new Set(clusters.flat());
    for (let idx = 0; idx < count; idx += 1) {
      if (!clustered.has(idx)) releaseClearShift(idx);
    }
    for (let idx = count - 1; idx >= 0; idx -= 1) {
      if (!clustered.has(idx)) releaseClearShift(idx);
    }
    recenterCollisionClusters(clusters);
    tightenCollisionClusters(clusters);
    // All write paths are sector-guarded. Keep a final fail-safe at the return
    // boundary so impossible geometry falls back to its truthful foot instead
    // of ever painting a body on the far side of a cusp or angle.
    ordered.forEach((entry, idx) => {
      const shift = shifts.get(entry.key) ?? 0;
      if (!shiftStaysInTrueRaySector(idx, shift)) shifts.set(entry.key, 0);
    });
    return shifts;
  };

  // The old solver advanced by 0.1° and remeasured every box at every tick,
  // turning a single dense conflict into thousands of Canvas text probes. Find
  // the first clear tick with exponential bracketing plus integer binary
  // search. Local angular separation is monotonic until these neighboring boxes
  // clear, so this brackets the 0.1° endpoint with logarithmic probe count.
  //
  // A whole-tick answer is a staircase of the inputs: as a stepped chart turns
  // by a fraction of a degree, true position + n·0.1° jumps a whole tick each
  // time n changes, and spread glyphs wiggle against the rest of the wheel.
  // The answer is therefore refined inside the last tick to the real-valued
  // attempt at which the boxes just clear, a fixed number of halvings that
  // always ends on the clear side. The result is a pure, continuous function
  // of this frame's geometry and never further than one tick from the old one.
  const firstClearAttempt = (
    collidesAt: (attempt: number) => boolean,
    maxAttempts = style.collision.maxShiftAttempts,
    // Optional signed depth of the collision at an attempt (≥ 0 overlapping,
    // < 0 clear), continuous in the attempt; enables a faster exact refinement.
    penetrationAt?: (attempt: number) => number,
  ): number => {
    if (maxAttempts <= 0) return 0;
    // Capacities are real (a sector wall need not sit on a tick); the integer
    // search runs to the next whole tick and probes the wall itself there.
    const ceiling = Math.ceil(maxAttempts - 1e-9);
    const collidesAtTick = (attempt: number) =>
      collidesAt(Math.min(attempt, maxAttempts));
    let low = 0;
    let high = Math.min(1, ceiling);
    while (high < ceiling && collidesAtTick(high)) {
      low = high;
      high = Math.min(ceiling, high * 2);
    }
    if (collidesAtTick(high)) return maxAttempts;
    while (low + 1 < high) {
      const mid = Math.floor((low + high) / 2);
      if (collidesAtTick(mid)) low = mid;
      else high = mid;
    }
    let blocked = low;
    let clear = Math.min(high, maxAttempts);
    if (!penetrationAt) {
      for (let iteration = 0; iteration < clearRefinementIterations; iteration += 1) {
        const mid = (blocked + clear) / 2;
        if (collidesAt(mid)) blocked = mid;
        else clear = mid;
      }
      return clear;
    }
    // Box penetration is piecewise linear in the attempt, so false position
    // (Illinois variant) lands on the contact point in a few probes where
    // halving needs fourteen; the spread runs on every step and cascades call
    // this many times. A point counts as clear only with a margin far below a
    // pixel, so the boolean overlap test agrees with it exactly.
    const clearMargin = 1e-9;
    const contactTolerancePx = 1e-4;
    const fineAttempts = fineShiftDegrees / style.collision.shiftStepDegrees;
    let blockedDepth = penetrationAt(blocked);
    let clearDepth = penetrationAt(clear);
    let retained = 0;
    for (let iteration = 0; iteration < 2 * clearRefinementIterations; iteration += 1) {
      if (clear - blocked <= fineAttempts || clearDepth > -contactTolerancePx) break;
      let candidate =
        clear - clearDepth * (clear - blocked) / (clearDepth - blockedDepth);
      if (!(candidate > blocked && candidate < clear)) candidate = (blocked + clear) / 2;
      const depth = penetrationAt(candidate);
      if (depth > -clearMargin) {
        blocked = candidate;
        blockedDepth = depth;
        if (retained === 1) clearDepth /= 2;
        retained = 1;
      } else {
        clear = candidate;
        clearDepth = depth;
        if (retained === -1) blockedDepth /= 2;
        retained = -1;
      }
    }
    return clear;
  };

  const maximumSectorSafeAttempts = (
    idx: number,
    baseShift: number,
    direction: -1 | 1,
  ): number => {
    const bounds = trueRaySectorBounds[idx];
    const available = direction > 0
      ? bounds.maximum - baseShift
      : baseShift - bounds.minimum;
    if (!Number.isFinite(available)) return style.collision.maxShiftAttempts;
    // Real-valued: flooring to whole ticks would freeze a body up to 0.1° short
    // of its wall and release it a whole tick at once as the wall moves.
    return Math.max(
      0,
      Math.min(
        style.collision.maxShiftAttempts,
        (available - 1e-9) / style.collision.shiftStepDegrees,
      ),
    );
  };

  const avoidFixedRays = (): boolean => {
    if (!fixedRays.length) return false;
    let shifted = false;
    for (let idx = 0; idx < count; idx += 1) {
      const key = ordered[idx].key;
      if (key === "__asc" || key === "__mc") continue;
      const collidingRayAtCurrentShift = () => {
        const boxes = boxesAt(idx);
        return fixedRays.find((ray) =>
          boxes.some((box) => boxIntersectsRay(box, ray)),
        );
      };
      if (collidingRayAtCurrentShift() == null) continue;

      const baseShift = shifts.get(key) ?? 0;
      const firstClearShift = (direction: -1 | 1): number | null => {
        let candidateShift = baseShift;
        shifts.set(key, candidateShift);
        for (let round = 0; round < fixedRays.length; round += 1) {
          const collidingRay = collidingRayAtCurrentShift();
          if (collidingRay == null) return candidateShift;
          const rayBaseShift = candidateShift;
          const applyAttempt = (attempt: number) => {
            candidateShift =
              rayBaseShift + direction * attempt * style.collision.shiftStepDegrees;
            shifts.set(key, candidateShift);
          };
          const maximumAttempts = maximumSectorSafeAttempts(
            idx,
            rayBaseShift,
            direction,
          );
          const attempts = firstClearAttempt(
            (attempt) => {
              applyAttempt(attempt);
              return boxesAt(idx).some((box) => boxIntersectsRay(box, collidingRay));
            },
            maximumAttempts,
          );
          applyAttempt(attempts);
          if (
            attempts === maximumAttempts &&
            boxesAt(idx).some((box) => boxIntersectsRay(box, collidingRay))
          ) {
            return null;
          }
        }
        return collidingRayAtCurrentShift() == null ? candidateShift : null;
      };

      const candidateOverlapCount = (candidateShift: number): number => {
        shifts.set(key, candidateShift);
        const candidateBoxes = boxesAt(idx);
        let overlaps = 0;
        for (let otherIdx = 0; otherIdx < count; otherIdx += 1) {
          if (otherIdx === idx) continue;
          if (boxSetsOverlap(candidateBoxes, boxesAt(otherIdx))) overlaps += 1;
        }
        return overlaps;
      };
      const candidates = [firstClearShift(-1), firstClearShift(1)]
        .filter((candidate): candidate is number => candidate != null)
        .filter((candidate) => shiftStaysInTrueRaySector(idx, candidate))
        .map((candidate) => ({
          shift: candidate,
          overlaps: candidateOverlapCount(candidate),
        }))
        .sort(
          (left, right) =>
            left.overlaps - right.overlaps ||
            Math.abs(left.shift) - Math.abs(right.shift) ||
            Math.abs(left.shift - baseShift) - Math.abs(right.shift - baseShift) ||
            left.shift - right.shift,
        );
      const resolvedShift = candidates[0]?.shift ?? baseShift;
      shifts.set(key, resolvedShift);
      shifted = shifted || resolvedShift !== baseShift;
    }
    return shifted;
  };

  const doShift = (
    leftIdx: number,
    rightIdx: number,
    forward = false,
    extraGap = 0,
  ): boolean => {
    const initialLeft = boxesAt(leftIdx);
    const initialRight = boxesAt(rightIdx);
    if (!boxSetsOverlap(initialLeft, initialRight, extraGap)) return false;
    const leftKey = ordered[leftIdx].key;
    const rightKey = ordered[rightIdx].key;
    const baseLeftShift = shifts.get(leftKey) ?? 0;
    const baseRightShift = shifts.get(rightKey) ?? 0;
    const leftCapacity = maximumSectorSafeAttempts(leftIdx, baseLeftShift, -1);
    const rightCapacity = maximumSectorSafeAttempts(rightIdx, baseRightShift, 1);
    const maximumAttempts = forward
      ? Math.min(
          style.collision.maxShiftAttempts,
          rightCapacity + leftCapacity,
        )
      : Math.max(leftCapacity, rightCapacity);
    const applyAttempt = (attempt: number) => {
      // Preserve the ordinary symmetric solve. At a sector boundary, freeze
      // only that side and let the other body absorb the remaining separation.
      // Forward cascades retain their historical right-first priority, using
      // the left side only after the right reaches its hard ray boundary.
      const rightAttempt = Math.min(attempt, rightCapacity);
      const leftAttempt = forward
        ? Math.min(Math.max(0, attempt - rightCapacity), leftCapacity)
        : Math.min(attempt, leftCapacity);
      shifts.set(
        leftKey,
        baseLeftShift - leftAttempt * style.collision.shiftStepDegrees,
      );
      shifts.set(
        rightKey,
        baseRightShift + rightAttempt * style.collision.shiftStepDegrees,
      );
    };
    const attempts = firstClearAttempt(
      (attempt) => {
        applyAttempt(attempt);
        return boxSetsOverlap(boxesAt(leftIdx), boxesAt(rightIdx), extraGap);
      },
      maximumAttempts,
      (attempt) => {
        applyAttempt(attempt);
        return boxSetsPenetration(boxesAt(leftIdx), boxesAt(rightIdx), extraGap);
      },
    );
    applyAttempt(attempts);
    if (
      !boxSetsOverlap(boxesAt(leftIdx), boxesAt(rightIdx), extraGap) &&
      shiftStaysInTrueRaySector(leftIdx, shifts.get(leftKey) ?? 0) &&
      shiftStaysInTrueRaySector(rightIdx, shifts.get(rightKey) ?? 0)
    ) {
      return true;
    }
    shifts.set(leftKey, baseLeftShift);
    shifts.set(rightKey, baseRightShift);
    return false;
  };

  const doArrange = (forward = false) => {
    // A pair whose boxes are larger than the available ring can remain
    // overlapped after maxShiftAttempts. Recursing while `doShift` merely
    // reports that it moved would then overflow the stack. A bounded number of
    // settling passes preserves the normal cascade while making impossible
    // geometry terminate predictably.
    for (let pass = 0; pass < count + 1; pass += 1) {
      let shifted = false;
      for (let i = 0; i < count - 1; i++) {
        shifted = doShift(i, i + 1, forward) || shifted;
      }
      if (!shifted) return;
    }
  };

  const recheckCircularEdge = () => {
    // A later fixed-ray pass can push the first Aries body backward after the
    // initial Pisces↔Aries check. Recheck only that circular seam, then cascade
    // any resulting displacement forward through the linear neighbors.
    const seamGap = Math.max(1, layoutUnit * 0.08);
    for (let i = 0; i < count + 1; i++) {
      const moved = doShift(count - 1, 0, true, seamGap);
      if (!moved) return;
      doArrange(true);
    }
    // Preserve the seam as the final priority if an exceptionally dense full
    // ring exhausts the bounded settling passes.
    doShift(count - 1, 0, true, seamGap);
  };

  const settleFixedRays = () => {
    for (let round = 0; round < count + 1; round += 1) {
      if (!avoidFixedRays()) break;
      doArrange(false);
    }
    // Structural rays win the final tie: never leave a glyph sitting on a
    // true angle/cusp merely to preserve a marginal label-to-label gap.
    avoidFixedRays();
    recheckCircularEdge();
  };

  for (let i = 0; i < count + 1; i++) {
    doArrange(false);
  }

  const wrapped = doShift(count - 1, 0, true);
  if (wrapped) {
    for (let i = 0; i < count; i++) {
      doArrange(true);
    }
    settleFixedRays();
    return normalizedShifts();
  }

  if (
    ordered[count - 1].longitude > style.collision.wrapUpperDegrees &&
    ordered[0].longitude < style.collision.wrapLowerDegrees
  ) {
    const lastLon = ordered[count - 1].longitude + (shifts.get(ordered[count - 1].key) ?? 0);
    const firstLon = ordered[0].longitude + 360 + (shifts.get(ordered[0].key) ?? 0);
    if (lastLon > firstLon) {
      const distance = lastLon - firstLon;
      const firstShift = (shifts.get(ordered[0].key) ?? 0) + distance;
      if (shiftStaysInTrueRaySector(0, firstShift)) {
        shifts.set(ordered[0].key, firstShift);
      }
      doShift(count - 1, 0, true);
      for (let i = 0; i < count - 1; i++) {
        const lon1 = ordered[i].longitude + (shifts.get(ordered[i].key) ?? 0);
        const lon2 = ordered[i + 1].longitude + (shifts.get(ordered[i + 1].key) ?? 0);
        if (
          lon1 < style.collision.halfCircleDegrees &&
          lon2 < style.collision.halfCircleDegrees
        ) {
          if (lon1 > lon2) {
            const distance2 = lon1 - lon2;
            const nextShift =
              (shifts.get(ordered[i + 1].key) ?? 0) + distance2;
            if (shiftStaysInTrueRaySector(i + 1, nextShift)) {
              shifts.set(ordered[i + 1].key, nextShift);
            }
            doShift(i, i + 1, true);
          } else {
            break;
          }
        } else {
          break;
        }
      }
      for (let i = 0; i < count; i++) {
        doArrange(true);
      }
    }
  }

  settleFixedRays();

  return normalizedShifts();
}

// Port of graphchart.py:_compute_label_yoffs (commits 2db6f4d + f488447).
// For tight planet clusters, alternate adjacent bodies' deg/min labels at
// two radial levels (outer layer at rPos, inner layer at rPos − layerOffset)
// so labels never pixel-overlap. Cluster-scoped A/B/A/B zig-zag — once a
// body is connected (overlaps prev or next at default radius) it joins the
// cluster, and indexes from cluster start drive even=outer / odd=inner.
// Singletons stay outer. Outer ring is skipped (only the inner radix wheel
// has the rPos stack).
function computeLabelYoffs(
  draw: TextMeasurer,
  chart: Chart,
  center: Pt,
  asc: WheelFrame,
  rPos: number,
  shifts: Map<LayoutKey, number>,
  fontUi: string,
  degreeSize: number,
  minuteSize: number,
  style: WheelRenderStyle,
): Map<LayoutKey, number> {
  const yoffs = new Map<LayoutKey, number>();
  if (!chart.options.showPositions) {
    return yoffs;
  }
  const planets = planetById(chart);
  const ordered = layoutKeys(chart, isAngloWheel(chart))
    .map((key) => ({ key, longitude: layoutLongitude(chart, planets, key) }))
    .filter((entry): entry is { key: LayoutKey; longitude: number } => entry.longitude != null)
    .sort((a, b) => a.longitude - b.longitude);
  const count = ordered.length;
  if (count < 2) {
    return yoffs;
  }

  const degreePaint = semanticTypographyPaint(
    style,
    "bodies.inner.position.degree",
    {
      font: fontUi,
      size: degreeSize,
      color: style.palette.positions,
    },
  );
  const minutePaint = semanticTypographyPaint(
    style,
    "bodies.inner.position.minute",
    {
      font: fontUi,
      size: minuteSize,
      color: style.palette.positions,
    },
  );
  const [, degTextH] = draw.textsize(
    "00",
    typographyTextOpts(degreePaint),
  );
  const layerOffset = degTextH + style.collision.labelLayerGap;

  const [degW, degH] = draw.textsize(
    "29",
    typographyTextOpts(degreePaint),
  );
  const [minW, minH] = draw.textsize(
    "59",
    typographyTextOpts(minutePaint),
  );
  const labelW = Math.max(degW, minW) + style.collision.labelWidthPad;
  const labelH = Math.max(degH, minH) + style.collision.labelHeightPad;

  const rectAt = (idx: number, yoff: number) => {
    const entry = ordered[idx];
    const shift = shifts.get(entry.key) ?? 0;
    const r = rPos - yoff;
    const pt = polar(center, r, entry.longitude + shift, asc);
    return { x: pt[0] - labelW / 2, y: pt[1] - labelH / 2, w: labelW, h: labelH };
  };

  // Pass 1: pairwise overlap at the default radius.
  const overlapFlags: boolean[] = [];
  for (let i = 0; i < count - 1; i++) {
    const a = rectAt(i, 0);
    const b = rectAt(i + 1, 0);
    overlapFlags.push(overlap(a.x, a.y, a.w, a.h, b.x, b.y, b.w, b.h));
  }

  // Pass 2: cluster-scoped A/B/A/B zig-zag from each cluster's start index.
  let clusterStart: number | null = null;
  for (let i = 0; i < count; i++) {
    const connectsPrev = i > 0 && overlapFlags[i - 1];
    const connectsNext = i < count - 1 && overlapFlags[i];
    const inCluster = connectsPrev || connectsNext;
    if (inCluster) {
      if (clusterStart === null) {
        clusterStart = i;
      }
      const offsetInCluster = i - clusterStart;
      yoffs.set(ordered[i].key, offsetInCluster % 2 === 0 ? 0 : layerOffset);
    } else {
      clusterStart = null;
      yoffs.set(ordered[i].key, 0);
    }
  }

  return yoffs;
}

function getBodyShifts(
  draw: TextMeasurer,
  chart: Chart,
  center: Pt,
  asc: WheelFrame,
  rPlanet: number,
  fontSymbols: string,
  fontUi: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  includeAngles = false,
  includePositionStacks = false,
  includeSharedAngles = true,
  includeHouseCuspRays = Boolean(hasWheelRing(chart, "houses")),
  outerTypography = false,
  usePrimaryGlyphSize = false,
  motionMarkerRadius?: number,
  frameworkChart: Chart = chart,
  outerPositionRings?: RingSet,
): Map<LayoutKey, number> {
  includePositionStacks = includePositionStacks && Boolean(chart.options.showPositions);
  const bodySize =
    outerTypography && !usePrimaryGlyphSize
      ? typography.outerSize
      : typography.bodySize;
  const layoutUnit = outerTypography
    ? typography.outerLayoutUnit
    : typography.layoutUnit;
  const key = [
    exactCachePoint(center),
    exactCacheNumber(asc.rotation),
    asc.projection.id,
    exactCacheNumber(rPlanet),
    fontSymbols,
    fontUi,
    exactCacheNumber(bodySize),
    exactCacheNumber(layoutUnit),
    exactCacheNumber(
      outerTypography ? typography.outerMotionSize : typography.motionSize,
    ),
    exactCacheNumber(motionMarkerRadius ?? -1),
    chart.options.showOuterPositions ? "outer-positions:on" : "outer-positions:off",
    chart.options.showOuterMinutes === false ? "outer-minutes:off" : "outer-minutes:on",
    chart.options.showPositionMinutes === false ? "position-minutes:off" : "position-minutes:on",
    outerPositionCircleRadii(outerPositionRings).map(exactCacheNumber).join(","),
    exactCacheNumber(typography.outerPositionSize),
    exactCacheNumber(style.labels.motionGapMin),
    exactCacheNumber(style.labels.motionGapScale),
    exactCacheNumber(style.labels.motionRadialNudgeScale),
    exactCacheNumber(style.labels.motionTangentNudgeScale),
    includeAngles ? "angles:on" : "angles:off",
    includePositionStacks ? "stacks:on" : "stacks:off",
    includeSharedAngles ? "shared-angles:on" : "shared-angles:off",
    includeHouseCuspRays ? "cusp-rays:on" : "cusp-rays:off",
    usePrimaryGlyphSize ? "primary-glyph-size:on" : "primary-glyph-size:off",
    exactCacheNumber(drawingAngles(frameworkChart).asc),
    exactCacheNumber(drawingAngles(frameworkChart).dsc),
    exactCacheNumber(drawingAngles(frameworkChart).mc),
    exactCacheNumber(drawingAngles(frameworkChart).ic),
    exactCacheNumber(drawingCusps(frameworkChart)[0]),
    exactCacheNumber(drawingCusps(frameworkChart)[9]),
    frameworkChart.angles.ascDegMin ? "framework-asc-label:on" : "framework-asc-label:off",
    frameworkChart.angles.mcDegMin ? "framework-mc-label:on" : "framework-mc-label:off",
  ].join("|");
  const chartCache = chartContentCache(bodyShiftCache, chart, frameworkChart);
  const cached = chartCache.get(key);
  if (cached) return cached;
  const shifts = arrangeBodies(
    draw,
    chart,
    center,
    asc,
    rPlanet,
    fontSymbols,
    fontUi,
    typography,
    style,
    includeAngles,
    includePositionStacks,
    includeSharedAngles,
    includeHouseCuspRays,
    outerTypography,
    usePrimaryGlyphSize,
    motionMarkerRadius,
    frameworkChart,
  );
  boundedMapSet(chartCache, key, shifts);
  return shifts;
}

function resolveMotionMarkerBounds(
  draw: TextMeasurer,
  marker: string,
  fontUi: string,
  markerSize: number,
  style: WheelRenderStyle,
  classId: "bodies.inner.motion" | "bodies.outer.motion",
  glyphBounds: Bounds,
  glyphPaintSize: number,
): Bounds {
  const paint = {
    ...semanticTypographyPaint(style, classId, {
      font: fontUi,
      size: markerSize,
      color: style.palette.positions,
    }),
    // `markerSize` already combines any authored class size with the wx
    // R-versus-station ratio, so keep it as the final painted size.
    size: markerSize,
  };
  const [markerW, markerH] = draw.textsize(
    marker,
    typographyTextOpts(paint),
  );
  // Motion is a property of the painted glyph, not a separate radial label.
  // Attach it to the measured glyph right edge and align the two font-box
  // bottoms so asymmetric Morinus ink metrics cannot leave R/SR/SD behind.
  return {
    x: glyphBounds.x + glyphBounds.w,
    y: glyphBounds.y + glyphPaintSize - markerSize,
    w: markerW,
    h: markerH,
  };
}

function measureAngloComponentBounds(
  draw: TextMeasurer,
  chart: Chart,
  center: Pt,
  asc: WheelFrame,
  rPlanet: number,
  shifts: Map<LayoutKey, number>,
  fontSymbols: string,
  fontUi: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  includeAngles = Boolean(hasWheelRing(chart, "houses")) || cusplessAscMcLabelsVisible(chart),
  includeSharedAngles = !hasWheelRing(chart, "houses") && cusplessAscMcLabelsVisible(chart),
  frameworkChart: Chart = chart,
): Map<LayoutKey, Bounds[]> {
  const bounds = new Map<LayoutKey, Bounds[]>();
  if (!isAngloWheel(chart)) return bounds;
  const planets = planetById(chart);
  const position = style.typography.ratios.angloBodyPosition;

  for (const key of layoutKeys(
    chart, includeAngles, includeSharedAngles, frameworkChart,
  )) {
    const lon = layoutLongitude(chart, planets, key, frameworkChart);
    if (lon == null) continue;
    const displayedLon = lon + (shifts.get(key) ?? 0);
    const glyph = layoutGlyph(chart, planets, key);
    const angleLabel = key === "__asc" || key === "__mc";
    const glyphPaint = semanticTypographyPaint(
      style,
      layoutGlyphClassId(key, false),
      {
        font: layoutGlyphFont(chart, key, fontSymbols, fontUi),
        size: angleLabel ? typography.angleLabelSize : typography.bodySize,
        weight:
          angleLabel
            ? style.typography.ratios.angleLabelWeight
            : undefined,
        color:
          angleLabel
            ? style.elementColors.angleLabel
            : bodyColor(chart, planets, key as BodyKey, style.palette),
      },
      layoutGlyphSize(key, 1, 1, typography.syzygyScale),
    );
    const [glyphW, glyphH] = draw.textsize(
      glyph,
      typographyTextOpts(glyphPaint),
    );
    const glyphPt = polar(center, rPlanet, displayedLon, asc);
    const rawGlyphBounds = angleLabel
      ? {
          x: glyphPt[0] - glyphW / 2,
          y: glyphPt[1] - glyphH / 2,
          w: glyphW,
          h: glyphH,
        }
      : {
          x: glyphPt[0] - glyphPaint.size / 2,
          y: glyphPt[1] - glyphPaint.size / 2,
          w: glyphW,
          h: glyphH,
        };
    // Glyphs move with time and paint at their sub-pixel point; their
    // components are measured at that same point.
    const paintedGlyphBounds = rawGlyphBounds;
    const components: Bounds[] = [paintedGlyphBounds];
    const minorOutline = !angleLabel ? bodyMinorDignityDecoration(chart,
      planets.get(key as PlanetId), paintedGlyphBounds, glyphPaint.size, style, false, draw, typography, glyph, typographyTextOpts(glyphPaint)) : undefined;
    if (minorOutline) components.push(minorOutline.bounds);
    if (key === "__asc" || key === "__mc") {
      const degMin = key === "__asc" ? frameworkChart.angles.ascDegMin : frameworkChart.angles.mcDegMin;
      if (chart.options.showPositions && degMin && hasCuspAnnotationRing(chart)
        && !angleSharesHouseCusp(frameworkChart, key)) {
        components.push(...layoutAngloBodyPosition(draw, center, { rPlanet }, lon,
          displayedLon, asc, 0, degMin.degText, degMin.minText, chart, style.palette,
          fontUi, fontSymbols, typography, style, true));
      }
    }
    if (!angleLabel) {
      const bodyPosition = bodyDegMin(chart, planets, key);
      if (chart.options.showPositions && bodyPosition) {
        const [degText, minText] = bodyPosition;
        const rows = [
          {
            text: `${degText}°`,
            radius: rPlanet - typography.layoutUnit * position.degreeRadiusOffset,
            font: fontUi,
            size: typography.angloBodyPosition.degreeSize,
            classId: "bodies.inner.position.degree" as const,
          },
          {
            text: positionSignGlyph(chart, lon, signGlyph),
            radius: rPlanet - typography.layoutUnit * position.signRadiusOffset,
            font: fontSymbols,
            size: typography.angloBodyPosition.signSize,
            classId: "bodies.inner.position.sign" as const,
          },
          {
            text: minText,
            radius: rPlanet - typography.layoutUnit * position.minuteRadiusOffset,
            font: fontUi,
            size: typography.angloBodyPosition.minuteSize,
            classId: "bodies.inner.position.minute" as const,
          },
        ];
        for (const row of rows) {
          if (!showChartPositionMinutes(chart) && row.classId === "bodies.inner.position.minute") continue;
          const rowPt = polar(center, row.radius, displayedLon, asc);
          const rowPaint = semanticTypographyPaint(style, row.classId, {
            font: row.font,
            size: row.size,
            color: style.palette.positions,
          });
          const [rowW, rowH] = draw.textsize(
            row.text,
            typographyTextOpts(rowPaint),
          );
          const rowBounds = {
            x: rowPt[0] - rowW / 2,
            y: rowPt[1] - rowH / 2,
            w: rowW,
            h: rowH,
          };
          components.push(rowBounds);
        }
      }
      const marker =
        key === "__fortune" || key === "__vertex" || key === "__syzygy" || key === "__eclipse"
          ? ""
          : planets.get(key)?.motion ?? "";
      if (marker) {
        const markerBounds = resolveMotionMarkerBounds(
          draw,
          marker,
          fontUi,
          motionMarkerSize(chart, marker, typography.motionSize),
          style,
          "bodies.inner.motion",
          rawGlyphBounds,
          glyphPaint.size,
        );
        components.push(markerBounds);
      }
    }
    bounds.set(key, components);
  }
  return bounds;
}

function getBodyLayout(
  draw: TextMeasurer,
  chart: Chart,
  center: Pt,
  asc: WheelFrame,
  rPlanet: number,
  rPos: number,
  rRetr: number,
  fontSymbols: string,
  fontUi: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  includeFrameworkAngles = true,
  includeFrameworkHouseRays = true,
  frameworkChart: Chart = chart,
  layoutInputs?: BodyLayoutInputs,
  outerPositionRings?: RingSet,
): BodyLayout {
  const anglo = isAngloWheel(chart);
  const includeCusplessAngles = layoutInputs?.includeAngles ?? Boolean(
    includeFrameworkAngles &&
      (hasWheelRing(frameworkChart, "houses") || cusplessAscMcLabelsVisible(frameworkChart)),
  );
  const includeSharedAngles = layoutInputs?.includeSharedAngles ?? Boolean(
    includeFrameworkAngles &&
      !hasWheelRing(frameworkChart, "houses") &&
      cusplessAscMcLabelsVisible(frameworkChart),
  );
  const includePositionStacks = Boolean(chart.options.showPositions) &&
    (layoutInputs?.includePositionStacks ?? anglo);
  const includeHouseCuspRays = layoutInputs?.includeHouseCuspRays ?? Boolean(
    includeFrameworkHouseRays && hasWheelRing(frameworkChart, "houses"),
  );
  const outerTypography = layoutInputs?.outerTypography ?? false;
  const usePrimaryGlyphSize = layoutInputs?.usePrimaryGlyphSize ?? false;
  const key = [
    exactCachePoint(center),
    exactCacheNumber(asc.rotation),
    asc.projection.id,
    exactCacheNumber(rPlanet),
    exactCacheNumber(rPos),
    exactCacheNumber(rRetr),
    fontSymbols,
    fontUi,
    exactCacheNumber(typography.bodySize),
    exactCacheNumber(typography.layoutUnit),
    exactCacheNumber(typography.motionSize),
    exactCacheNumber(typography.syzygyScale),
    exactCacheNumber(typography.angloBodyPosition.degreeSize),
    exactCacheNumber(typography.angloBodyPosition.signSize),
    exactCacheNumber(typography.angloBodyPosition.minuteSize),
    chart.options.showOuterPositions ? "outer-positions:on" : "outer-positions:off",
    chart.options.showOuterMinutes === false ? "outer-minutes:off" : "outer-minutes:on",
    outerPositionCircleRadii(outerPositionRings).map(exactCacheNumber).join(","),
    exactCacheNumber(typography.outerPositionSize),
    exactCacheNumber(style.labels.motionGapMin),
    exactCacheNumber(style.labels.motionGapScale),
    exactCacheNumber(style.labels.motionRadialNudgeScale),
    exactCacheNumber(style.labels.motionTangentNudgeScale),
    isCompactWheel(chart) ? "theme:compact" : isAngloWheel(chart) ? "theme:anglo" : "theme:classic",
    chart.options.showTerms ? "terms:on" : "terms:off",
    chart.options.showDecans ? "decans:on" : "decans:off",
    hasWheelRing(chart, "houses") ? "houses:on" : "houses:off",
    chart.options.showPositions ? "positions:on" : "positions:off",
    chart.options.showPositionMinutes === false ? "position-minutes:off" : "position-minutes:on",
    chart.options.showCusplessAscMcLabels === false ? "cuspless-angles:off" : "cuspless-angles:on",
    includeFrameworkAngles ? "framework-angles:on" : "framework-angles:off",
    includeFrameworkHouseRays ? "framework-house-rays:on" : "framework-house-rays:off",
    includePositionStacks ? "position-stacks:on" : "position-stacks:off",
    includeSharedAngles ? "shared-angles:on" : "shared-angles:off",
    includeHouseCuspRays ? "cusp-rays:on" : "cusp-rays:off",
    outerTypography ? "outer-typography:on" : "outer-typography:off",
    usePrimaryGlyphSize ? "primary-glyph-size:on" : "primary-glyph-size:off",
    exactCacheNumber(drawingAngles(frameworkChart).asc),
    exactCacheNumber(drawingAngles(frameworkChart).dsc),
    exactCacheNumber(drawingAngles(frameworkChart).mc),
    exactCacheNumber(drawingAngles(frameworkChart).ic),
    exactCacheNumber(drawingCusps(frameworkChart)[0]),
    exactCacheNumber(drawingCusps(frameworkChart)[9]),
  ].join("|");
  const chartCache = chartContentCache(bodyLayoutCache, chart, frameworkChart);
  const cached = chartCache.get(key);
  if (cached) return cached;
  const bodyShifts = anglo
    ? arrangeBodies(
        draw,
        chart,
        center,
        asc,
        rPlanet,
        fontSymbols,
        fontUi,
        typography,
        style,
        includeCusplessAngles,
        includePositionStacks,
        includeSharedAngles,
        includeHouseCuspRays,
        outerTypography,
        usePrimaryGlyphSize,
        rRetr,
        frameworkChart,
      )
    : getBodyShifts(
        draw,
        chart,
        center,
        asc,
        rPlanet,
        fontSymbols,
        fontUi,
        typography,
        style,
        false,
        includePositionStacks,
        includeSharedAngles,
        includeHouseCuspRays,
        outerTypography,
        usePrimaryGlyphSize,
        rRetr,
        frameworkChart,
        outerPositionRings,
      );
  const labelYoffs = isAngloWheel(chart)
    ? new Map<LayoutKey, number>()
    : computeLabelYoffs(
        draw,
        chart,
        center,
        asc,
        rPos,
        bodyShifts,
        fontUi,
        typography.bodyPosition.degreeSize,
        typography.bodyPosition.minuteSize,
        style,
      );
  const componentBounds = anglo
    ? measureAngloComponentBounds(
        draw,
        chart,
        center,
        asc,
        rPlanet,
        bodyShifts,
        fontSymbols,
        fontUi,
        typography,
        style,
        includeCusplessAngles,
        includeSharedAngles,
        frameworkChart,
      )
    : new Map<LayoutKey, Bounds[]>();
  const layout = {
    bodyShifts,
    labelYoffs,
    componentBounds,
  };
  boundedMapSet(chartCache, key, layout);
  return layout;
}

/** Ink and attached markers share the same paint contract used by the glyphs.
 * Cached by the already-solved body layout: resize/style/font changes get new
 * bounds, while painting and hit testing reuse the same bounded result. */
function getBodyLeaderObstacles(
  draw: TextMeasurer,
  chart: Chart,
  center: Pt,
  asc: WheelFrame,
  rings: RingSet,
  shifts: Map<LayoutKey, number>,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
): Bounds[] {
  const key = [cachePoint(center), cacheNumber(asc.rotation), asc.projection.id,
    cacheNumber(rings.rPlanet), cacheNumber(typography.bodySize),
    cacheNumber(typography.motionSize), cacheNumber(typography.syzygyScale),
    wheelStyleRevisionKey(style)].join("|");
  let cache = bodyLeaderObstacles.get(shifts);
  if (!cache) {
    cache = new Map();
    bodyLeaderObstacles.set(shifts, cache);
  }
  const cached = cache.get(key);
  if (cached) return cached;
  const bounds: Bounds[] = [];
  const planets = planetById(chart);
  const fontSymbols = style.typography.families.bodySymbols;
  const fontUi = style.typography.families.ui;
  for (const body of bodyKeys(chart)) {
    const lon = bodyLongitude(chart, planets, body);
    if (lon == null) continue;
    const glyph = bodyGlyph(chart, planets, body);
    const paint = semanticTypographyPaint(style, bodyGlyphClassId(body, false), {
      font: bodyGlyphFont(chart, body, fontSymbols, fontUi),
      size: typography.bodySize,
      color: bodyColor(chart, planets, body, style.palette),
    }, bodyGlyphSize(body, 1, typography.syzygyScale));
    const opts = typographyTextOpts(paint);
    const pt = polar(center, rings.rPlanet, lon + (shifts.get(body) ?? 0), asc);
    const [w, h] = draw.textsize(glyph, opts);
    const nominal = {x: pt[0] - paint.size / 2, y: pt[1] - paint.size / 2, w, h};
    bounds.push(measuredInkBounds(draw, glyph, opts, nominal));
    const planet = planets.get(body as PlanetId);
    const decoration = bodyMinorDignityDecoration(chart, planet, nominal,
      paint.size, style, false, draw, typography, glyph, opts);
    if (decoration) bounds.push(...decoration.markers.map(marker => marker.bounds));
    if (planet?.motion) bounds.push(resolveMotionMarkerBounds(draw, planet.motion,
      fontUi, motionMarkerSize(chart, planet.motion, typography.motionSize),
      style, "bodies.inner.motion", nominal, paint.size));
  }
  boundedMapSet(cache, key, bounds);
  return bounds;
}

/** Keep the longest prefix of a leader before it reaches any glyph ink.
 * This is a bounded line/rectangle intersection, not another packing solver.
 * True-longitude feet and displaced tips retain their existing directions. */
function clipBodyLeader(start: Pt, end: Pt, obstacles: readonly Bounds[], pad: number) {
  const dx = end[0] - start[0], dy = end[1] - start[1];
  let stop = 1;
  for (const box of obstacles) {
    const contact = segmentBoundsInterval(start, end, {
      x: box.x - pad, y: box.y - pad, w: box.w + pad * 2, h: box.h + pad * 2,
    });
    if (contact) stop = Math.min(stop, contact[0]);
  }
  // A clipped end computed exactly on the padded edge can land a rounding
  // error (~1e-14 px) inside it; stop a nanopixel short so it never touches.
  if (stop < 1) stop = Math.max(0, stop - 1e-9 / Math.max(Math.hypot(dx, dy), 1e-9));
  if (stop * Math.hypot(dx, dy) < 1e-6) return undefined;
  return {start, end: stop === 1 ? end : [start[0] + dx * stop, start[1] + dy * stop] as Pt};
}

function primaryBodyLeaderSegments(
  center: Pt, rings: RingSet, asc: WheelFrame, chart: Chart,
  longitude: number, shift: number, obstacles: readonly Bounds[],
  style: WheelRenderStyle, chartSize: number,
) {
  const anglo = isAngloWheel(chart);
  const width = anglo ? style.strokes.angloStructural : mediumPenWidth(style, chartSize);
  const paint = semanticLinePaint(style, "bodyLeader", width);
  // CanvasDraw rounds each endpoint to a CSS pixel. Its maximum displacement
  // is the half-pixel diagonal; reserve that plus the stroke's actual radius.
  const pad = Math.max(0.25, paint.width ?? width) / 2
    + (paint.pixelSnap === false ? 0 : Math.SQRT1_2);
  const tipLongitude = anglo ? longitude : longitude + shift;
  const segments = [clipBodyLeader(polar(center, rings.rInner, longitude, asc),
    polar(center, rings.rLLine, tipLongitude, asc), obstacles, pad)];
  if (!isCompactWheel(chart)) segments.push(clipBodyLeader(
    polar(center, rings.rAsp, longitude, asc),
    polar(center, rings.rLLine2, tipLongitude, asc), obstacles, pad));
  return segments.filter((segment): segment is {start: Pt; end: Pt} => segment != null);
}

function drawPlanetLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  shifts: Map<LayoutKey, number>,
  chartSize: number,
  palette: ChartPalette,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  compositionChart: Chart = chart,
) {
  if (!hasWheelRing(compositionChart, "bodies")) return;
  const planets = planetById(chart);
  const anglo = isAngloWheel(chart);
  const width = anglo ? style.strokes.angloStructural : mediumPenWidth(style, chartSize);
  const color = anglo
    ? style.elementColors.angloBodyLeader
    : style.elementColors.bodyLeader;
  const obstacles = getBodyLeaderObstacles(draw, chart, center, asc, ringset,
    shifts, typography, style);
  for (const key of bodyKeys(chart)) {
    const lon = bodyLongitude(chart, planets, key);
    if (lon == null) {
      continue;
    }
    const shift = shifts.get(key) ?? 0;
    for (const segment of primaryBodyLeaderSegments(center, ringset, asc, chart,
      lon, shift, obstacles, style, chartSize)) {
      draw.line([segment.start, segment.end], {
        fill: color,
        ...semanticLinePaint(style, "bodyLeader", width),
      });
    }
  }
}

// Untimed chart: the Moon's possible positions that local day, a dotted arc
// concentric with the wheel along the Moon's body track.
// Dots use the style system's dotted pattern (zero-length dash, round caps).
const MOON_DAY_RANGE_DOT_SCALE = 1.6;   // dot diameter / leader width
const MOON_DAY_RANGE_GAP_SCALE = 2.4;   // gap between dots / dot diameter
const MOON_DAY_RANGE_MIN_DOT_PX = 1.5;
const MOON_DAY_RANGE_STEP_DEG = 0.5;
const MOON_DAY_RANGE_RING_INSET = 0.25; // share of the leader strip inside the ring line

/** Dotted paint for the arc from a base leader width: [dot width, dash]. */
function moonDayRangeDots(baseWidth: number): { width: number; dash: number[] } {
  const width = Math.max(MOON_DAY_RANGE_MIN_DOT_PX, baseWidth * MOON_DAY_RANGE_DOT_SCALE);
  return { width, dash: [0, width * MOON_DAY_RANGE_GAP_SCALE] };
}

/** The forward arc `{start, span}` of a daemon `options.moonDayRange`, or null
 * when absent or not a plausible day of lunar motion. */
export function moonDayRangeArc(
  range: Chart["options"]["moonDayRange"],
): { start: number; span: number } | null {
  if (!range || !Number.isFinite(range.start) || !Number.isFinite(range.end)) return null;
  const span = normalize(range.end - range.start);
  return span > 0 && span < 180 ? { start: normalize(range.start), span } : null;
}

/** Sampled wheel points of the arc, so it follows every wheel frame and projection. */
function moonDayRangePoints(center: Pt, radius: number, arc: { start: number; span: number },
  asc: WheelFrame): [Pt, Pt, ...Pt[]] {
  const steps = Math.max(1, Math.ceil(arc.span / MOON_DAY_RANGE_STEP_DEG));
  const points = Array.from({ length: steps + 1 }, (_, index) =>
    polar(center, radius, arc.start + (arc.span * index) / steps, asc));
  return points as [Pt, Pt, ...Pt[]];
}

/** The inner chart's Moon day range, a dotted arc concentric with the wheel just
 * inside the body ring line, in the Moon glyph's colour. */
function drawMoonDayRange(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  chartSize: number,
  palette: ChartPalette,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  fontSymbols: string,
  fontUi: string,
) {
  const arc = moonDayRangeArc(chart.options.moonDayRange);
  if (!arc || !hasWheelRing(chart, "bodies")) return;
  const planets = planetById(chart);
  if (bodyLongitude(chart, planets, "moon") == null) return;
  const color = semanticTypographyPaint(style, bodyGlyphClassId("moon", false), {
    font: bodyGlyphFont(chart, "moon", fontSymbols, fontUi),
    size: typography.bodySize,
    color: bodyColor(chart, planets, "moon", palette),
  }).color;
  const leaderWidth = isAngloWheel(chart) ? style.strokes.angloStructural : mediumPenWidth(style, chartSize);
  const width = semanticLinePaint(style, "bodyLeader", leaderWidth).width ?? leaderWidth;
  // Just inside the ring line, where every body leader starts at its true
  // longitude: the Moon's leader root marks the cast Moon at the arc's middle.
  // Further in, leaders slant toward displaced glyphs and the arc reads lopsided.
  const radius = ringset.rInner - (ringset.rInner - ringset.rLLine) * MOON_DAY_RANGE_RING_INSET;
  draw.line(moonDayRangePoints(center, radius, arc, asc), {
    fill: color, ...moonDayRangeDots(width),
    lineCap: "round", lineJoin: "round", pixelSnap: false,
  });
}

/** Vintage wheel: the same trace at the Moon's rim tick, in that tick's paint. */
function drawVintageMoonDayRange(draw: CanvasDraw, chart: Chart, input: VintageWheelInput,
  layout: ReturnType<typeof layoutVintageWheel>) {
  const arc = moonDayRangeArc(chart.options.moonDayRange);
  const tick = layout.bodies.find(body => body.key === "moon");
  if (!arc || !input.showBodies || !tick?.ticks[0]) return;
  const { start, end } = tick.ticks[0];
  const radius = (Math.hypot(start[0] - input.center[0], start[1] - input.center[1])
    + Math.hypot(end[0] - input.center[0], end[1] - input.center[1])) / 2;
  draw.line(moonDayRangePoints(input.center, radius, arc, input.frame), {
    fill: tick.tickPaint.color, ...moonDayRangeDots(tick.tickPaint.width),
    opacity: tick.tickPaint.opacity,
    lineCap: "round", lineJoin: "round", pixelSnap: false,
  });
}

function drawAngloAngleLabelLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  shifts: Map<LayoutKey, number>,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  if (!isAngloWheel(chart) || fixedZodiacWheel(chart)) return;
  const ruler = chart.options.wheelComposition
    ? resolvedWheelLayout(ringset)?.bands.find(band => band.id === "cuspRuler" && band.visible) : undefined;
  const rulerEnds = ruler ? wheelCuspRulerTickEnds(chart.options.wheelComposition, ruler) : null;
  const rulerRadius = rulerEnds?.base ?? ringset.rCuspOuter ?? ringset.r0;
  const rulerDirection = rulerEnds ? Math.sign(rulerEnds.tip - rulerEnds.base)
    : (hasWheelRing(chart, "terms") || hasWheelRing(chart, "decans")) ? -1 : 1;
  const preferredTick = ringset.r30 * style.geometry.anglo.angleRulerTickScale;
  const rulerTick = ruler ? Math.min(ruler.outer - ruler.inner, preferredTick) : preferredTick;
  const entries: Array<[AngleLayoutKey, number]> = [
    ["__asc", drawingAngles(chart).asc],
    ["__mc", drawingAngles(chart).mc],
  ];
  const shaftRadius = angleArrowheadsVisible(chart)
    ? angleArrowGeometry(style, ringset, true, style.strokes.angloStructural).shaftRadius
    : ringset.rInner;
  for (const [key, lon] of entries) {
    if (angleSharesHouseCusp(chart, key)) continue;
    if (shifts.has(key)) {
      if (shaftRadius > ringset.rLLine) draw.line(
        [
          polar(center, shaftRadius, lon, asc),
          polar(center, ringset.rLLine, lon, asc),
        ],
        {
          fill: style.elementColors.angleRay,
          ...semanticLinePaint(style, "angle", style.strokes.angloStructural),
        },
      );
      draw.line(
        [
          polar(center, ringset.rAsp, lon, asc),
          polar(center, ringset.rLLine2, lon, asc),
        ],
        {
          fill: style.elementColors.angleRay,
          ...semanticLinePaint(style, "angle", style.strokes.angloStructural),
        },
      );
    }
    // The true-longitude ruler marker and degree run remain even when the
    // optional floating AC/MC label is hidden in a cuspless chart.
    draw.line(
      [
        polar(center, rulerRadius, lon, asc),
        polar(
          center,
          rulerRadius + rulerDirection * rulerTick,
          lon,
          asc,
        ),
      ],
      {
        fill: style.elementColors.angleRay,
        ...semanticLinePaint(
          style,
          "angle",
          style.strokes.angloStructural,
          {},
          "zodiac.tick.angloAngleRuler",
        ),
      },
    );
  }
}

function drawOuterPlanetLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  shifts: Map<LayoutKey, number>,
  chartSize: number,
  palette: ChartPalette,
  glyphSize: number,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  compositionChart: Chart = chart,
) {
  if (!hasWheelRing(compositionChart, "outerBodies")) return;
  const planets = planetById(chart);
  const anglo = isAngloWheel(chart);
  const width = anglo ? style.strokes.angloStructural : mediumPenWidth(style, chartSize);
  const color = anglo
    ? style.elementColors.angloOuterLeader
    : style.elementColors.outerLeader;
  const lane = outerGlyphLane(ringset, glyphSize, typography, style);
  for (const key of bodyKeys(chart)) {
    const lon = bodyLongitude(chart, planets, key);
    if (lon == null) {
      continue;
    }
    const shift = shifts.get(key) ?? 0;
    const p1 = polar(center, wheelOuterAttachmentRadius(ringset), lon, asc);
    const p2 = polar(center, lane.leaderRadius, anglo ? lon : lon + shift, asc);
      draw.line([p1, p2], {
        fill: color,
        ...semanticLinePaint(style, "outerLeader", width, {}, "bodies.outer.leader"),
      });
  }
}

function drawAngloOuterAngleLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  shifts: Map<LayoutKey, number>,
  palette: ChartPalette,
  style: WheelRenderStyle,
  compositionChart: Chart = chart,
) {
  if (!isAngloWheel(chart) || fixedZodiacWheel(compositionChart) || !hasWheelRing(compositionChart, "outerBodies")) return;
  const entries: Array<[AngleLayoutKey, number]> = [
    ["__asc", drawingAngles(chart).asc],
    ["__mc", drawingAngles(chart).mc],
  ];
  for (const [key, lon] of entries) {
    if (!shifts.has(key)) continue;
    draw.line(
      [polar(center, wheelOuterAttachmentRadius(ringset), lon, asc), polar(center, ringset.rOuterLine, lon, asc)],
      {
        fill: style.elementColors.angleRay,
        ...semanticLinePaint(
          style,
          "angle",
          style.strokes.angloStructural,
          {},
          "angles.outer.ray",
        ),
      },
    );
  }
}

function drawAngloOuterAngleLabels(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  shifts: Map<LayoutKey, number>,
  palette: ChartPalette,
  fontUi: string,
  angleLabelSize: number,
  style: WheelRenderStyle,
) {
  if (!isAngloWheel(chart) || ringset.rOuterPlanet == null) return;
  const entries: Array<[AngleLayoutKey, "AC" | "MC", number]> = [
    ["__asc", "AC", drawingAngles(chart).asc],
    ["__mc", "MC", drawingAngles(chart).mc],
  ];
  for (const [key, label, lon] of entries) {
    const shift = shifts.get(key);
    if (shift == null) continue;
    const pt = polar(center, ringset.rOuterPlanet, lon + shift, asc);
    const size = layoutGlyphSize(
      key,
      angleLabelSize,
      angleLabelSize,
      style.typography.ratios.syzygyScale,
    );
    const weight = style.typography.ratios.angleLabelWeight;
    const paint = semanticTypographyPaint(style, "angles.outer.label", {
      font: fontUi,
      size,
      weight,
      color: style.elementColors.angleLabel,
    });
    const [w, h] = draw.textsize(label, typographyTextOpts(paint));
    draw.text(
      [pt[0] - w / 2, pt[1] - h / 2],
      label,
      {...typographyTextOpts(paint), ...MOVING_TEXT},
    );
  }
}

// ---------------------------------------------------------------------------
// Click-to-toggle aspect filtering.
//   The daemon owns ALL aspect meaning: snapshot.clickAspectFlags (whether
//   click-exclusive mode is active) and snapshot.bodyAspects, where each entry
//   already carries the engine's `showsOnClick` verdict — the major-only gate
//   plus the ayanamsha-correct whole-sign traditional filter, decided in the
//   chart's chosen zodiac (export_chart_json._click_filter_pass /
//   graphchart._should_show_aspect). The skin owns only the click SELECTION
//   (selectedBody / hideAll) and which lines to draw — it never recomputes a
//   sign distance, so sidereal charts stay correct.
// ---------------------------------------------------------------------------

export interface ClickAspectState {
  // selectedBody is active only in exclusive-on-click mode. hideAll is the
  // shared transient wheel gate used by both the empty-band click and A.
  selectedBody: string | null;
  hideAll: boolean;
  // M may reopen only inner-wheel minor aspects while hideAll continues to
  // suppress every comparison/transit aspect.
  minorOnly?: boolean;
}

const MINOR_ASPECT_TYPES = new Set([1, 2, 4, 7, 8, 9, 11]);

// Build the exclusive aspect list when a body is selected — the force-show
// path. Reads bodyAspects[selected] and keeps the entries the engine already
// flagged `showsOnClick`, yielding ChartAspect records the existing draw loops
// consume. Mirrors drawAspectSymbols' click loop (graphchart.py:2300-2328); the
// filter itself lives in the export brain (no aspect meaning in the skin).
function buildClickAspects(
  chart: Chart,
  selectedBody: string,
): ChartAspect[] {
  const references = chart.bodyAspectRefs?.[selectedBody as AspectBodyKey];
  if (references) return references.flatMap(({aspectIndex, other}) => {
    const aspect = chart.aspects[aspectIndex];
    return aspect ? [{...aspect, p1: selectedBody as AspectBodyKey, p2: other}] : [];
  });
  const bodyAspects = chart.bodyAspects?.[selectedBody as AspectBodyKey];
  if (!bodyAspects) return [];
  const out: ChartAspect[] = [];
  for (const entry of bodyAspects) {
    if (!entry.showsOnClick) continue;
    out.push({
      method: entry.method,
      contactId: entry.contactId,
      p1: selectedBody as AspectBodyKey,
      p2: entry.other,
      type: entry.type,
      orb: entry.orb,
      maxOrb: entry.maxOrb,
      exact: entry.exact,
    });
  }
  return out;
}

// Resolve which aspect list the dynamic layer should draw, given the click
// state. Returns null to mean "draw nothing" (hide_all). Otherwise returns the
// list (exclusive when a body is selected, else the normal filtered list).
// Mirrors morin._on_chart_click_for_aspects → graphchart render dispatch.
function resolveAspectsForDraw(
  chart: Chart,
  clickState: ClickAspectState | undefined,
): ChartAspect[] | null {
  const flags = chart.clickAspectFlags;
  if (clickState?.hideAll) {
    return clickState.minorOnly
      ? chart.aspects.filter((aspect) => MINOR_ASPECT_TYPES.has(aspect.type))
      : null;
  }
  // Gate the whole behavior on exclusiveOnClick. When OFF, normal behavior.
  if (!clickState || !flags?.exclusiveOnClick) {
    return chart.aspects;
  }
  if (clickState.selectedBody) {
    return buildClickAspects(chart, clickState.selectedBody);
  }
  return chart.aspects;
}

function resolveOuterPointAspectsForDraw(
  chart: Chart,
  clickState: ClickAspectState | undefined,
): ChartAspect[] | undefined {
  const flags = chart.clickAspectFlags;
  if (clickState?.hideAll) {
    return [];
  }
  if (!clickState || !flags?.exclusiveOnClick) {
    return undefined;
  }
  const selected = clickState.selectedBody;
  if (chart.coordinateFrame) return undefined;
  if (!selected?.startsWith("point:outer:")) {
    return undefined;
  }
  return buildClickAspects(chart, selected);
}

function resolveInterChartAspectsForDraw(
  chart: Chart,
  interChartAspects: InterChartAspect[],
  interChartBodyAspects: InterChartBodyAspectsMap | undefined,
  clickState: ClickAspectState | undefined,
  bodyAspectIndices?: ChartRenderSnapshot['interChartBodyAspectIndices'],
): InterChartAspect[] {
  const flags = chart.clickAspectFlags;
  if (clickState?.hideAll) {
    return [];
  }
  if (!clickState || !flags?.exclusiveOnClick) {
    return interChartAspects.filter((aspect) => aspect.showsNormally !== false);
  }
  const selected = clickState.selectedBody;
  if (!selected) {
    return interChartAspects.filter((aspect) => aspect.showsNormally !== false);
  }
  if (selected.startsWith("point:") && !chart.coordinateFrame) {
    return [];
  }
  const selectedKey = chart.coordinateFrame && selected.startsWith("point:outer:")
    ? `outer:${selected}` as keyof InterChartBodyAspectsMap
    : canonicalInterChartSelectionKey(selected);
  const mapped = bodyAspectIndices?.[selectedKey]?.flatMap(index => interChartAspects[index] ? [interChartAspects[index]] : [])
    ?? interChartBodyAspects?.[selectedKey];
  const candidates = mapped ?? filterInterChartAspectsBySelection(interChartAspects, selected);
  return candidates.filter((aspect) => aspect.showsOnClick !== false);
}

function canonicalAngleAspectKey(key: string): string {
  return key === "dsc" ? "dc" : key;
}

function canonicalInterChartSelectionKey(key: string): keyof InterChartBodyAspectsMap {
  if (key.startsWith("outer:")) {
    return `outer:${canonicalAngleAspectKey(key.slice("outer:".length))}` as keyof InterChartBodyAspectsMap;
  }
  return canonicalAngleAspectKey(key) as keyof InterChartBodyAspectsMap;
}

function filterInterChartAspectsBySelection(
  interChartAspects: InterChartAspect[],
  selected: string,
): InterChartAspect[] {
  if (selected.startsWith("outer:")) {
    const outer = canonicalAngleAspectKey(selected.slice("outer:".length));
    return interChartAspects.filter((aspect) => aspect.outer === outer);
  }
  const inner = canonicalAngleAspectKey(selected);
  return interChartAspects.filter((aspect) => aspect.inner === inner);
}

function clickPointLongitude(key: string): number | null {
  // Encoded by chart-canvas from the daemon-exported secondary_ring item:
  // point:<role>:<family>:<id>:<longitude>. The longitude is presentation
  // geometry only; aspect existence/type/orb remains exporter-computed.
  const match = /^point:.*:([-+]?\d+(?:\.\d+)?)$/.exec(key);
  if (!match) return null;
  const lon = Number(match[1]);
  return Number.isFinite(lon) ? lon : null;
}

function aspectEndpoint(
  chart: Chart,
  planets: Map<PlanetId, ChartPlanet>,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  key: string,
  track: BodyRingTrack = "inner",
): Pt | null {
  // Both body tracks project their aspect rays onto the shared central aspect
  // figure.
  const bodyAspectRadius = track === "outer" ? ringset.rAsp : ringset.rAsp;
  if (chart.coordinateFrame) {
    const angle = chart.coordinatePoints?.[key];
    return angle == null || !Number.isFinite(angle) ? null : polar(center,
      key.startsWith("cusp") || ["asc", "dsc", "dc", "mc", "ic"].includes(key)
        ? ringset.rAspAscMC : bodyAspectRadius, angle, asc);
  }
  if (key.startsWith("cusp")) {
    const lon = aspectEndpointLongitude(chart, planets, key);
    return lon == null ? null : polar(center, ringset.rAspAscMC, lon, asc);
  }
  if (key === "asc") {
    return polar(center, ringset.rAspAscMC, drawingAngles(chart).asc, asc);
  }
  if (key === "mc") {
    return polar(center, ringset.rAspAscMC, drawingAngles(chart).mc, asc);
  }
  if (key === "dc" || key === "dsc") {
    return polar(center, ringset.rAspAscMC, drawingAngles(chart).dsc, asc);
  }
  if (key === "ic") {
    return polar(center, ringset.rAspAscMC, drawingAngles(chart).ic, asc);
  }
  if (key === "fortune") {
    if (!chart.fortune) {
      return null;
    }
    return polar(center, bodyAspectRadius, pointAngle(chart.fortune), asc);
  }
  if (key === "vertex") {
    // Desktop draws vertex aspect endpoints at rAsp (graphchart.py:2555),
    // i.e. like a body, not at the Asc/MC radius.
    const vlon = finitePointAngle(chart.vertex) ?? drawingAngles(chart).vertex;
    return vlon == null ? null : polar(center, bodyAspectRadius, vlon, asc);
  }
  if (key === "syzygy") {
    const slon = pointAngle(chart.syzygy);
    return slon == null ? null : polar(center, bodyAspectRadius, slon, asc);
  }
  if (key === "eclipse") {
    const lon = pointAngle(chart.eclipse);
    return lon == null ? null : polar(center, bodyAspectRadius, lon, asc);
  }
  if (key.startsWith("point:")) {
    const lon = clickPointLongitude(key);
    return lon == null ? null : polar(center, bodyAspectRadius, lon, asc);
  }
  const lon = pointAngle(planets.get(key as PlanetId));
  return lon == null ? null : polar(center, bodyAspectRadius, lon, asc);
}

function aspectEndpointLongitude(
  chart: Chart,
  planets: Map<PlanetId, ChartPlanet>,
  key: string,
): number | null {
  if (chart.coordinateFrame) return chart.coordinatePoints?.[key] ?? null;
  if (key.startsWith("cusp")) {
    const lon = drawingCusps(chart)[Number(key.slice(4)) - 1];
    return Number.isFinite(lon) ? lon : null;
  }
  if (key === "asc") return drawingAngles(chart).asc;
  if (key === "mc") return drawingAngles(chart).mc;
  if (key === "dc" || key === "dsc") return drawingAngles(chart).dsc;
  if (key === "ic") return drawingAngles(chart).ic;
  if (key === "fortune") return finitePointAngle(chart.fortune);
  if (key === "vertex") return finitePointAngle(chart.vertex) ?? drawingAngles(chart).vertex ?? null;
  if (key === "syzygy") return finitePointAngle(chart.syzygy);
  if (key === "eclipse") return finitePointAngle(chart.eclipse);
  if (key.startsWith("point:")) return clickPointLongitude(key);
  return finitePointAngle(planets.get(key as PlanetId));
}

function aspectLineStyle(
  chart: Chart,
  palette: ChartPalette,
  aspect: { type: number; orb: number; maxOrb?: number; exact?: boolean },
  style: WheelRenderStyle,
  authoringClass: WheelAuthoringLineClass = "aspects.primary.line",
): { fill: string; width: number; dash?: number[]; opacity?: number } {
  const fill = palette.aspects[aspect.type] ?? palette.frame;
  const aspects = style.strokes.aspects;
  const anglo = isAngloWheel(chart);
  const standardWidth = anglo ? aspects.angloWidth : aspects.classicWidth;
  let base: { width: number; dash?: number[]; opacity?: number };
  if (chart.options.aspectThicknessMode || chart.options.aspectOpacityMode) {
    const maxOrb = Number(aspect.maxOrb ?? 0);
    if (maxOrb > 0) {
      const orbRatio = Math.min(Math.max(Number(aspect.orb ?? 0) / maxOrb, 0), 1);
      if (anglo) {
        base = {
          width: chart.options.aspectThicknessMode
            ? aspects.angloThicknessMin + aspects.angloThicknessSpan * (1 - orbRatio)
            : aspects.angloWidth,
          opacity: chart.options.aspectOpacityMode
            ? aspects.angloOpacityMin + aspects.angloOpacitySpan * (1 - orbRatio)
            : 1,
        };
      } else {
        base = {
          width: chart.options.aspectThicknessMode
            ? Math.max(
                aspects.classicThicknessMin,
                Math.round(aspects.classicThicknessMax * (1 - orbRatio)),
              )
            : aspects.classicWidth,
          opacity: chart.options.aspectOpacityMode
            ? aspects.classicOpacityMin + aspects.classicOpacitySpan * (1 - orbRatio)
            : 1,
        };
      }
    } else {
      base = {
        width: chart.options.aspectThicknessMode
          ? anglo
            ? aspects.angloThicknessNoOrb
            : aspects.classicThicknessNoOrb
          : standardWidth,
        opacity: 1,
      };
    }
  } else {
    base = {
      width: standardWidth,
      dash: aspect.exact
        ? undefined
        : [...(anglo ? aspects.angloDash : aspects.classicDash)],
    };
  }
  const themed = semanticLinePaint(style, "aspect", standardWidth, {
    dash: base.dash,
    opacity: base.opacity,
  }, authoringClass);
  const thicknessScale = chart.options.aspectThicknessMode && standardWidth > 0
    ? base.width / standardWidth
    : 1;
  return {
    fill,
    ...themed,
    width: themed.width * thicknessScale,
  };
}

function drawAspectLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  aspects: ChartAspect[],
  style: WheelRenderStyle,
) {
  const planets = planetById(chart);
  for (const aspect of aspects) {
    const p1 = aspectEndpoint(chart, planets, center, ringset, asc, aspect.p1);
    const p2 = aspectEndpoint(chart, planets, center, ringset, asc, aspect.p2);
    if (!p1 || !p2) {
      continue;
    }
    draw.line([p1, p2], {
      ...aspectLineStyle(chart, palette, aspect, style),
    });
  }
}

function drishtiEndpoints(
  chart: Chart,
  relation: ChartDrishti,
  planets: Map<PlanetId, ChartPlanet>,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
): { start: Pt; end: Pt } | null {
  const actorLongitude = relation.drawingActorAngle !== undefined ? relation.drawingActorAngle : relation.actorKind === "planet"
    ? (relation.actorKey ? pointAngle(planets.get(relation.actorKey)) : undefined)
    : relation.actorSign * 30 + 15;
  const targetLongitude = relation.drawingTargetAngle !== undefined ? relation.drawingTargetAngle : relation.targetSign * 30 + 15;
  if (actorLongitude == null || targetLongitude == null || !Number.isFinite(actorLongitude)) return null;
  return {
    start: polar(center, ringset.rAsp, actorLongitude, asc),
    end: polar(center, ringset.rAsp, targetLongitude, asc),
  };
}

function drishtiLineStyle(
  chart: Chart,
  relation: ChartDrishti,
  planets: Map<PlanetId, ChartPlanet>,
  palette: ChartPalette,
  style: WheelRenderStyle,
): LineOpts {
  const standardWidth = isAngloWheel(chart)
    ? style.strokes.aspects.angloWidth
    : style.strokes.aspects.classicWidth;
  const themed = semanticLinePaint(
    style,
    "aspect",
    standardWidth,
    { opacity: relation.method === "jaimini" ? 0.68 : 0.82 },
    "aspects.primary.line",
  );
  let fill = chart.options.signColors?.[relation.actorSign] ?? palette.signs;
  if (relation.actorKind === "planet" && relation.actorKey) {
    fill = bodyColor(
      chart,
      planets,
      relation.actorKey,
      palette,
    );
  }
  return { fill, ...themed };
}

function drawDirectedDrishtiHead(
  draw: CanvasDraw,
  start: Pt,
  end: Pt,
  paint: LineOpts,
  style: WheelRenderStyle,
) {
  const dx = end[0] - start[0];
  const dy = end[1] - start[1];
  const length = Math.hypot(dx, dy);
  if (length < 1) return;
  const ux = dx / length;
  const uy = dy / length;
  const size = Math.max(
    style.strokes.hairline * 4,
    style.authoringTargetRadius * 0.018,
  );
  const wing = size * 0.58;
  const anchor: Pt = [end[0] - ux * 2, end[1] - uy * 2];
  const base: Pt = [anchor[0] - ux * size, anchor[1] - uy * size];
  const perpendicular: Pt = [-uy, ux];
  draw.line([
    [base[0] + perpendicular[0] * wing, base[1] + perpendicular[1] * wing],
    anchor,
    [base[0] - perpendicular[0] * wing, base[1] - perpendicular[1] * wing],
  ], paint);
}

function drawDrishtiLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  const planets = planetById(chart);
  for (const relation of chart.drishti ?? []) {
    const endpoints = drishtiEndpoints(chart, relation, planets, center, ringset, asc);
    if (!endpoints) continue;
    const paint = drishtiLineStyle(chart, relation, planets, palette, style);
    draw.line([endpoints.start, endpoints.end], paint);
    if (relation.method === "parashari") {
      drawDirectedDrishtiHead(draw, endpoints.start, endpoints.end, paint, style);
    }
  }
}

function drawAspectSymbols(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  fontSymbols: string,
  fontSize: number,
  offset: number,
  aspects: ChartAspect[],
  style: WheelRenderStyle,
) {
  const planets = planetById(chart);
  for (const aspect of aspects) {
    const glyph = chart.coordinateFrame?.aspectGlyphs?.[aspect.type] ?? aspectGlyph(aspect.type);
    if (!glyph) {
      continue;
    }
    const p1 = aspectEndpoint(chart, planets, center, ringset, asc, aspect.p1);
    const p2 = aspectEndpoint(chart, planets, center, ringset, asc, aspect.p2);
    if (!p1 || !p2) {
      continue;
    }
    const paint = semanticTypographyPaint(style, "aspects.primary.glyph", {
      font: chart.coordinateFrame?.aspectGlyphs?.[aspect.type] ? style.typography.families.ui : fontSymbols,
      size: fontSize,
      color: palette.aspects[aspect.type] ?? palette.frame,
    });
    draw.text(
      [
        (p1[0] + p2[0]) / 2 - offset,
        (p1[1] + p2[1]) / 2 - offset,
      ],
      glyph,
      {...typographyTextOpts(paint), ...MOVING_TEXT},
    );
  }
}

type PositionClassIds = Readonly<{
  degree: WheelAuthoringTypographyClass;
  sign: WheelAuthoringTypographyClass;
  minute: WheelAuthoringTypographyClass;
}>;

function semanticTypographyPaint(
  style: WheelRenderStyle,
  classId: WheelAuthoringTypographyClass,
  defaults: Readonly<{
    font: string;
    size: number;
    color: string;
    weight?: number;
    style?: string;
    tracking?: number;
    opacity?: number;
  }>,
  relativeScale = 1,
): ResolvedWheelTypographyPaint {
  const paint = resolveWheelTypographyPaint(
    style,
    style.authoringTargetProfile,
    classId,
    style.authoringTargetRadius,
    defaults,
  );
  // Resolve the shared class size before applying an occurrence's proportion.
  // Otherwise an authored group size replaces the smaller Sy/Ec size with the
  // full planet size. Paint, layout and hit measurement use this same order.
  return relativeScale === 1 ? paint : { ...paint, size: paint.size * relativeScale };
}

/** Glyph metrics have already resolved the authored font and its band cap.
 * Applying the font override again would discard that final containment. */
function fittedGlyphTypographyPaint(
  style: WheelRenderStyle,
  classId: WheelAuthoringTypographyClass,
  defaults: Parameters<typeof semanticTypographyPaint>[2],
): ResolvedWheelTypographyPaint {
  return {...semanticTypographyPaint(style, classId, defaults), size: defaults.size};
}

function typographyTextOpts(
  paint: ResolvedWheelTypographyPaint,
): TextOpts {
  return {
    fill: paint.color,
    font: paint.font,
    size: paint.size,
    weight: paint.weight,
    style: paint.style,
    tracking: paint.tracking,
    opacity: paint.opacity,
  };
}

function positionedTextPaint(
  paint: ResolvedWheelTypographyPaint,
): Pick<
  PositionedText,
  "fill" | "font" | "size" | "weight" | "style" | "tracking" | "opacity"
> {
  return {
    fill: paint.color,
    font: paint.font,
    size: paint.size,
    weight: paint.weight,
    style: paint.style,
    tracking: paint.tracking,
    opacity: paint.opacity,
  };
}

function paintPositionedText(draw: CanvasDraw, components: readonly PositionedText[]): void {
  for (const component of components) {
    draw.textAtInkTop([component.x - (component.inkOffsetX ?? 0), component.y], component.text, {
      fill: component.fill,
      font: component.font,
      size: component.size,
      weight: component.weight,
      style: component.style,
      tracking: component.tracking,
      opacity: component.opacity,
      ...MOVING_TEXT,
    });
  }
}

function showChartPositionMinutes(chart: Chart): boolean {
  return chart.options.showPositionMinutes !== false;
}

function layoutDegMinPair(
  draw: TextMeasurer,
  x: number,
  y: number,
  degText: string,
  minText: string,
  fill: string,
  fontUi: string,
  degSize: number,
  minSize: number,
  classIds: Pick<PositionClassIds, "degree" | "minute">,
  style: WheelRenderStyle,
  showMinutes = true,
): PositionedText[] {
  const degreePaint = semanticTypographyPaint(style, classIds.degree, {
    font: fontUi,
    size: degSize,
    color: fill,
  });
  const minutePaint = semanticTypographyPaint(style, classIds.minute, {
    font: fontUi,
    size: minSize,
    color: fill,
  });
  const [degWidth, degHeight] = draw.textsize(
    degText,
    typographyTextOpts(degreePaint),
  );
  const [minWidth, minHeight] = draw.textsize(
    minText,
    typographyTextOpts(minutePaint),
  );
  // wx (graphchart.py:2215-2218, restored in commit 4b7bbaa) centers the
  // degree text around x and butts the minute text directly after — no gap.
  const xDeg = x - degWidth / 2;
  const yDeg = y - degHeight / 2;
  const components: PositionedText[] = [
    {
      x: xDeg,
      y: yDeg,
      w: degWidth,
      h: degHeight,
      text: degText,
      ...positionedTextPaint(degreePaint),
      classId: classIds.degree,
    },
    {
      x: xDeg + degWidth,
      y: yDeg,
      w: minWidth,
      h: minHeight,
      text: minText,
      ...positionedTextPaint(minutePaint),
      classId: classIds.minute,
    },
  ];
  return showMinutes ? components : components.slice(0, 1);
}

function drawDegMinPair(
  draw: CanvasDraw,
  x: number,
  y: number,
  degText: string,
  minText: string,
  palette: ChartPalette,
  fontUi: string,
  degSize: number,
  minSize: number,
  classIds: Pick<PositionClassIds, "degree" | "minute">,
  style: WheelRenderStyle,
  showMinutes = true,
): Bounds {
  const components = layoutDegMinPair(
    draw,
    x,
    y,
    degText,
    minText,
    palette.positions,
    fontUi,
    degSize,
    minSize,
    classIds,
    style,
    showMinutes,
  );
  paintPositionedText(draw, components);
  const [degree, minute] = components;
  return {
    x: degree.x,
    y: degree.y,
    w: degree.w + (minute?.w ?? 0),
    h: Math.max(degree.h, minute?.h ?? 0),
  };
}

function layoutDegMinStack(
  draw: TextMeasurer,
  center: Pt,
  degRadius: number,
  minRadius: number,
  lon: number,
  asc: WheelFrame,
  yoff: number,
  degText: string,
  minText: string,
  fill: string,
  fontUi: string,
  degSize: number,
  minSize: number,
  classIds: Pick<PositionClassIds, "degree" | "minute">,
  style: WheelRenderStyle,
  showMinutes = true,
): PositionedText[] {
  const degLabel = `${degText}°`;
  const minLabel = `${minText}'`;
  const degPt = polar(center, degRadius - yoff, lon, asc);
  const degreePaint = semanticTypographyPaint(style, classIds.degree, {
    font: fontUi,
    size: degSize,
    color: fill,
  });
  const minutePaint = semanticTypographyPaint(style, classIds.minute, {
    font: fontUi,
    size: minSize,
    color: fill,
  });
  const [degWidth, degHeight] = draw.textsize(
    degLabel,
    typographyTextOpts(degreePaint),
  );
  const minPt = polar(center, minRadius - yoff, lon, asc);
  const [minWidth, minHeight] = draw.textsize(
    minLabel,
    typographyTextOpts(minutePaint),
  );
  const components: PositionedText[] = [
    {
      x: degPt[0] - degWidth / 2,
      y: degPt[1] - degHeight / 2,
      w: degWidth,
      h: degHeight,
      text: degLabel,
      ...positionedTextPaint(degreePaint),
      classId: classIds.degree,
    },
    {
      x: minPt[0] - minWidth / 2,
      y: minPt[1] - minHeight / 2,
      w: minWidth,
      h: minHeight,
      text: minLabel,
      ...positionedTextPaint(minutePaint),
      classId: classIds.minute,
    },
  ];
  return showMinutes ? components : components.slice(0, 1);
}

function drawDegMinStack(
  draw: CanvasDraw,
  center: Pt,
  degRadius: number,
  minRadius: number,
  lon: number,
  asc: WheelFrame,
  yoff: number,
  degText: string,
  minText: string,
  palette: ChartPalette,
  fontUi: string,
  degSize: number,
  minSize: number,
  classIds: Pick<PositionClassIds, "degree" | "minute">,
  style: WheelRenderStyle,
  showMinutes = true,
): Bounds[] {
  const components = layoutDegMinStack(
    draw,
    center,
    degRadius,
    minRadius,
    lon,
    asc,
    yoff,
    degText,
    minText,
    palette.positions,
    fontUi,
    degSize,
    minSize,
    classIds,
    style,
    showMinutes,
  );
  paintPositionedText(draw, components);
  return components;
}

function layoutAngloBodyPosition(
  draw: TextMeasurer,
  center: Pt,
  ringset: Pick<RingSet, "rPlanet">,
  trueLon: number,
  shiftedLon: number,
  asc: WheelFrame,
  yoff: number,
  degText: string,
  minText: string,
  chart: Chart,
  palette: Pick<ChartPalette, "positions" | "signs">,
  fontUi: string,
  fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  anglePosition = false,
): PositionedText[] {
  const position = style.typography.ratios.angloBodyPosition;
  const sizes = anglePosition ? typography.angloAnglePosition : typography.angloBodyPosition;
  const signIndex = positionSignIndex(chart, trueLon);
  const rows: Array<{
    text: string;
    radius: number;
    font: string;
    size: number;
    fill: string;
    classId: WheelAuthoringTypographyClass;
    signIndex?: number;
  }> = [
    {
      text: `${degText}°`,
      radius: ringset.rPlanet - typography.layoutUnit * position.degreeRadiusOffset - yoff,
      font: fontUi,
      size: sizes.degreeSize,
      fill: palette.positions,
      classId: anglePosition ? "angles.inner.position.degree" : "bodies.inner.position.degree",
    },
    {
      text: signIndex == null ? "" : signGlyph(signIndex, chart.options.signVariant),
      radius: ringset.rPlanet - typography.layoutUnit * position.signRadiusOffset - yoff,
      font: fontSymbols,
      size: sizes.signSize,
      fill: positionSignFill(chart, palette, signIndex),
      classId: anglePosition ? "angles.inner.position.sign" : "bodies.inner.position.sign",
      ...(signIndex == null ? {} : { signIndex }),
    },
    {
      text: minText,
      radius: ringset.rPlanet - typography.layoutUnit * position.minuteRadiusOffset - yoff,
      font: fontUi,
      size: sizes.minuteSize,
      fill: palette.positions,
      classId: anglePosition ? "angles.inner.position.minute" : "bodies.inner.position.minute",
    },
  ];
  const components = rows.filter((row) => showChartPositionMinutes(chart) || row.classId !== (anglePosition ? "angles.inner.position.minute" : "bodies.inner.position.minute")).map((row) => {
    const paint = semanticTypographyPaint(style, row.classId, {
      font: row.font,
      size: row.size,
      color: row.fill,
    });
    const pt = polar(center, row.radius, shiftedLon, asc);
    const [w, h] = draw.textsize(row.text, typographyTextOpts(paint));
    return {
      x: pt[0] - w / 2,
      y: pt[1] - h / 2,
      w,
      h,
      text: row.text,
      ...positionedTextPaint(paint),
      classId: row.classId,
      ...(row.signIndex != null ? { signIndex: row.signIndex } : {}),
    };
  });
  return anglePosition ? positionBesideAngleRay(components, center, trueLon, asc, style) : components;
}

function drawAngloBodyPosition(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  trueLon: number,
  shiftedLon: number,
  asc: WheelFrame,
  yoff: number,
  degText: string,
  minText: string,
  chart: Chart,
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
): Bounds[] {
  const components = layoutAngloBodyPosition(
    draw,
    center,
    ringset,
    trueLon,
    shiftedLon,
    asc,
    yoff,
    degText,
    minText,
    chart,
    palette,
    fontUi,
    fontSymbols,
    typography,
    style,
  );
  paintPositionedText(draw, components);
  return components;
}

function layoutAngloLongitudeRun(
  draw: TextMeasurer,
  center: Pt,
  radius: number,
  lon: number,
  asc: WheelFrame,
  degText: string,
  minText: string,
  chart: Chart,
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  typographySizes: Readonly<{
    degreeSize: number;
    signSize: number;
    minuteSize: number;
    gap: number;
  }>,
  classIds: PositionClassIds,
  style: WheelRenderStyle,
): PositionedText[] {
  const signIndex = positionSignIndex(chart, lon);
  const parts: Array<{
    text: string;
    font: string;
    size: number;
    fill: string;
    classId: WheelAuthoringTypographyClass;
    signIndex?: number;
  }> = [
    {
      text: `${degText}°`,
      font: fontUi,
      size: typographySizes.degreeSize,
      fill: palette.positions,
      classId: classIds.degree,
    },
    {
      text: signIndex == null ? "" : signGlyph(signIndex, chart.options.signVariant),
      font: fontSymbols,
      size: typographySizes.signSize,
      fill: positionSignFill(chart, palette, signIndex),
      classId: classIds.sign,
      ...(signIndex == null ? {} : { signIndex }),
    },
    {
      text: minText,
      font: fontUi,
      size: typographySizes.minuteSize,
      fill: palette.positions,
      classId: classIds.minute,
    },
  ];
  if (!showChartPositionMinutes(chart) && classIds.minute === "angles.inner.position.minute") parts.pop();
  const gap = typographySizes.gap;
  const paints = parts.map((part) =>
    semanticTypographyPaint(style, part.classId, {
      font: part.font,
      size: part.size,
      color: part.fill,
    })
  );
  const measurements = parts.map((part, index) =>
    draw.textsize(part.text, typographyTextOpts(paints[index]))
  );
  const pt = polar(center, radius, lon, asc);
  const radialX = (pt[0] - center[0]) / Math.max(1, radius);
  const radialY = (pt[1] - center[1]) / Math.max(1, radius);
  const [tangentX, tangentY] = readingOrderTangent(radialX, radialY);
  const extents = measurements.map(
    ([w, h]) => (Math.abs(tangentX) * w + Math.abs(tangentY) * h) / 2,
  );
  const totalSpan = extents.reduce((sum, extent) => sum + extent * 2, 0) + gap * (parts.length - 1);
  let cursor = -totalSpan / 2;
  const components: PositionedText[] = [];
  for (let i = 0; i < parts.length; i += 1) {
    const part = parts[i];
    const [w, h] = measurements[i];
    const centerOffset = cursor + extents[i];
    const x = pt[0] + tangentX * centerOffset;
    const y = pt[1] + tangentY * centerOffset;
    components.push({
      x: x - w / 2,
      y: y - h / 2,
      w,
      h,
      text: part.text,
      ...positionedTextPaint(paints[i]),
      classId: part.classId,
      ...(part.signIndex != null ? { signIndex: part.signIndex } : {}),
    });
    cursor += extents[i] * 2 + gap;
  }
  return components;
}

/**
 * Orient a wheel tangent so a degree/sign/minute run advances in screen
 * reading order. The geometrically equivalent tangent reverses below the
 * center, which otherwise makes lower-hemisphere cusp runs read right-to-left.
 */
export function readingOrderTangent(radialX: number, radialY: number): Pt {
  const tangentX = -radialY;
  const tangentY = radialX;
  return tangentX < 0 ? [-tangentX, -tangentY] : [tangentX, tangentY];
}

function drawAngloLongitudeRun(
  draw: CanvasDraw,
  center: Pt,
  radius: number,
  lon: number,
  asc: WheelFrame,
  degText: string,
  minText: string,
  chart: Chart,
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  typographySizes: Readonly<{
    degreeSize: number;
    signSize: number;
    minuteSize: number;
    gap: number;
  }>,
  classIds: PositionClassIds,
  style: WheelRenderStyle,
): Bounds[] {
  const components = layoutAngloLongitudeRun(
    draw,
    center,
    radius,
    lon,
    asc,
    degText,
    minText,
    chart,
    palette,
    fontUi,
    fontSymbols,
    typographySizes,
    classIds,
    style,
  );
  paintPositionedText(draw, components);
  return components;
}

function outerPositionRays(center: Pt, asc: WheelFrame, chart: Chart): Pt[] {
  // Use structural boundaries regardless of line visibility so H cannot flip
  // a readout to the other side of its glyph.
  const longitudes = new Set([
    drawingAngles(chart).asc, drawingAngles(chart).dsc, drawingAngles(chart).mc, drawingAngles(chart).ic,
    ...drawingCusps(chart),
  ]);
  return [...longitudes].map(longitude => {
    const point = polar(center, 1, longitude, asc);
    return [point[0] - center[0], point[1] - center[1]] as Pt;
  });
}

function outerPositionCircleRadii(ringset?: RingSet): number[] {
  if (!ringset) return [];
  return [...new Set([
    wheelOuterAttachmentRadius(ringset), ringset.rOuter10, ringset.rOuterHouse, ringset.rOuterMax,
  ].filter((radius): radius is number => radius != null && radius >= ringset.r30))]
    .sort((a, b) => a - b);
}

/** Numeric ring fields survive hidden bands. Only painted boundaries may
 * constrain outer readouts; use the original solved RingSet, not a body-track
 * copy, so reordered bands retain their paint ownership and attachment rim. */
function outerPositionBoundaries(ringset: RingSet, chart: Chart) {
  const support = wheelOuterAttachmentRadius(ringset);
  const composed = composedWheelLayout(ringset);
  const showHouseNames = ringset.rOuterHouseName != null
    && hasWheelRing(chart, "houses") && hasWheelRing(chart, "outerHouses")
    && chart.options.showOuterHouseLines !== false;
  if (composed) {
    const degree = composed.bands.find(band => band.id === "degree" && band.visible);
    return {
      innerLimit: Math.max(support, degree?.outer ?? support),
      circles: [...new Set([support, ...composed.bands
        .filter(band => wheelBandOuterBoundaryRole(band, composed.bands) != null)
        .map(band => band.outer)])].filter(radius => radius >= support),
      showHouseNames,
    };
  }
  const outerHouseBand = showHouseNames && !isAngloWheel(chart);
  const outerRuler = wheelHasOuterDegreeRuler({
    profile: wheelTypographyProfile(chart), composition: chart.options.wheelComposition,
    hasOuterRing: true, comparisonWithOuterHouses: outerHouseBand,
  }) && !(isAngloWheel(chart) && chart.options.wheelComposition);
  return {
    innerLimit: outerRuler ? Math.max(support, ringset.rOuter0, ringset.rOuter10) : support,
    circles: [...new Set([support,
      ...(outerRuler ? [ringset.rOuter10] : []),
      ...(outerHouseBand ? [ringset.rOuterHouse, ringset.rOuterMax] : []),
    ])].filter((radius): radius is number => radius != null && radius >= support),
    showHouseNames,
  };
}

function unionLabelBounds(a: Bounds, b: Bounds): Bounds {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

function secondaryPosition(item: OuterRingItem, chart: Chart): [string, string] | null {
  return item.degText != null && item.minText != null
    && chart.options.showOuterPositions && !item.positionInLabel
    ? [item.degText, item.minText] : null;
}

function outerPositionText(position: readonly [string, string], chart: Chart): string {
  return chart.options.showOuterMinutes === false
    ? `${position[0]}°`
    : `${position[0]}°${position[1]}′`;
}

type OuterNumberViewport = Pick<DrawOptionsBase, "width" | "height" | "outerLabelCollisionBounds">;
type OuterNumberLabel = Bounds & { components: PositionedText[] };
type OuterNumberAnchor<Key> = {
  key: Key;
  pt: Pt;
  bounds: Bounds;
  glyphBounds?: Bounds;
  glyphContour?: InkContour;
  collisionBounds?: readonly Bounds[];
  position: readonly [string, string] | null;
};

/** Fit only the numbers around already placed glyphs. Intersecting the allowed
 * horizontal intervals of the painted circles avoids the old mistake of
 * forcing every value outside the outermost ring. No glyph, tick or radius is
 * changed. The same measured result supplies paint and hit regions.
 */
function getOuterNumberLayout(
  draw: TextMeasurer, chart: Chart, center: Pt, asc: WheelFrame, ringset: RingSet,
  shifts: Map<LayoutKey, number>, symbolSize: number, fontUi: string,
  typography: ResolvedWheelTypographyMetrics, style: WheelRenderStyle,
  viewport: OuterNumberViewport,
  compositionChart: Chart = chart,
  radial = false,
): Map<BodyKey, OuterNumberLabel> {
  const boundaries = outerPositionBoundaries(ringset, compositionChart);
  const cacheKey = [viewport.width, viewport.height, symbolSize, compositionChart.options.showOuterMinutes !== false,
    boundaries.innerLimit, boundaries.circles.join(","), boundaries.showHouseNames, radial,
    outerLabelCollisionBoundsKey(viewport.outerLabelCollisionBounds ?? [])].join(":");
  let cache = outerNumberLayouts.get(shifts);
  if (!cache) { cache = new Map(); outerNumberLayouts.set(shifts, cache); }
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const planets = planetById(chart);
  const radius = outerGlyphCenterRadius(ringset, typography.outerLayoutUnit, style);
  const objects = bodyKeys(chart).flatMap(key => {
    const lon = bodyLongitude(chart, planets, key);
    if (lon == null) return [];
    const pt = polar(center, radius, lon + (shifts.get(key) ?? 0), asc);
    const paint = semanticTypographyPaint(style, bodyGlyphClassId(key, true), {
      font: bodyGlyphFont(chart, key, style.typography.families.bodySymbols, fontUi),
      size: symbolSize, color: style.palette.positions,
    }, bodyGlyphSize(key, 1, typography.syzygyScale));
    const glyph = bodyGlyph(chart, planets, key);
    const [w, h] = draw.textsize(glyph, typographyTextOpts(paint));
    const nominal = { x: pt[0] - paint.size / 2, y: pt[1] - paint.size / 2, w, h };
    const glyphBounds = measuredInkBounds(draw, glyph, typographyTextOpts(paint), nominal);
    const glyphContour = radial ? measuredInkContour(draw, glyph, typographyTextOpts(paint)) : undefined;
    let bounds = glyphBounds;
    const collisionBounds = [glyphBounds];
    const outline = bodyMinorDignityDecoration(chart, planets.get(key as PlanetId), nominal, paint.size, style, true, draw, typography, glyph, typographyTextOpts(paint));
    if (outline) {
      bounds = unionLabelBounds(bounds, outline.bounds);
      collisionBounds.push(...outline.markers.map(marker => marker.bounds));
    }
    const marker = planets.get(key as PlanetId)?.motion;
    if (marker) {
      const motionBounds = resolveMotionMarkerBounds(
        draw, marker, fontUi, motionMarkerSize(chart, marker, typography.outerMotionSize, true),
        style, "bodies.outer.motion", nominal, paint.size,
      );
      collisionBounds.push(motionBounds);
      bounds = unionLabelBounds(bounds, motionBounds);
    }
    return [{ key, lon, pt, bounds, glyphBounds, glyphContour, collisionBounds, position: bodyDegMin(chart, planets, key) }];
  });
  const leaderRadius = outerGlyphLane(ringset, symbolSize, typography, style).leaderRadius;
  const segments: [Pt, Pt][] = objects.map(({ key, lon }) => [
    polar(center, wheelOuterAttachmentRadius(ringset), lon, asc),
    polar(center, leaderRadius, isAngloWheel(chart) ? lon : lon + (shifts.get(key) ?? 0), asc),
  ]);
  const result = fitOuterNumberLabels(
    draw, objects, segments, chart, center, asc, ringset, fontUi, typography, style, viewport, compositionChart, radial,
  );
  boundedMapSet(cache, cacheKey, result);
  return result;
}

/** Smallest centre distance along unit ray `u` at which an upright w x h box
 * centred on the ray lies wholly outside radius `r` (its nearest point is r). */
function radialCircleClearance(u: Pt, w: number, h: number, r: number): number {
  const a = Math.abs(u[0]), b = Math.abs(u[1]), W = w / 2, H = h / 2;
  const options: number[] = [];
  if (a > 1e-9) { const q = (r + W) / a; if (b * q <= H) options.push(q); }
  if (b > 1e-9) { const q = (r + H) / b; if (a * q <= W) options.push(q); }
  const m = a * W + b * H;
  const q = m + Math.sqrt(Math.max(0, m * m - (W * W + H * H - r * r)));
  if (a * q >= W && b * q >= H) options.push(q);
  return Math.min(...options);
}

function fitOuterNumberLabels<Key>(
  draw: TextMeasurer, objects: readonly OuterNumberAnchor<Key>[], segments: [Pt, Pt][],
  chart: Chart, center: Pt, asc: WheelFrame, ringset: RingSet, fontUi: string,
  typography: ResolvedWheelTypographyMetrics, style: WheelRenderStyle,
  viewport: OuterNumberViewport,
  compositionChart: Chart = chart,
  radial = false,
): Map<Key, OuterNumberLabel> {
  const degreePaint = semanticTypographyPaint(style, "bodies.outer.position", {
    font: fontUi, size: typography.outerPositionSize, color: style.palette.positions,
  });
  const minutePaint = semanticTypographyPaint(style, "bodies.outer.position.minute", {
    font: fontUi, size: typography.outerPositionMinuteSize, color: style.palette.positions,
  });
  const showMinutes = compositionChart.options.showOuterMinutes !== false;
  const gap = Math.max(style.collision.labelLayerGap, degreePaint.size / (radial ? 3 : 4)) + 3;
  const { innerLimit, circles, showHouseNames } = outerPositionBoundaries(ringset, compositionChart);
  // Radial values sit beyond their glyphs, where inner house rays do not
  // paint. External comparison rays only reserve their actual outer extent.
  if (!radial || showHouseNames) {
    const rayLength = radial ? ringset.rOuterMax ?? innerLimit : Math.hypot(viewport.width, viewport.height);
    segments.push(...outerPositionRays(center, asc, chart).map(([ux, uy]): [Pt, Pt] => [
      center, [center[0] + ux * rayLength, center[1] + uy * rayLength],
    ]));
  }
  const obstacles = [...objects.flatMap(item => radial ? item.collisionBounds ?? [item.bounds] : [item.bounds]),
    ...(viewport.outerLabelCollisionBounds ?? [])];
  if (showHouseNames && ringset.rOuterHouseName != null) {
    for (let index = 0; index < 12; index++) obstacles.push(layoutHouseName(
      draw, center, ringset.rOuterHouseName, asc, chart, index, fontUi,
      typography.outerHouseLabelSize, typography.outerLayoutUnit, style, "houses.outer.label",
    ));
  }
  const result = new Map<Key, OuterNumberLabel>();
  for (const { key, pt, bounds: object, glyphBounds = object, glyphContour, position } of objects) {
    if (!position) continue;
    const gx = glyphBounds.x + glyphBounds.w / 2;
    const gy = glyphBounds.y + glyphBounds.h / 2;
    const radius = Math.max(1, Math.hypot(gx - center[0], gy - center[1]));
    const ux = (gx - center[0]) / radius, uy = (gy - center[1]) / radius;
    // Radial readouts stack like the inner ring: degrees beside the glyph,
    // smaller minutes one tight step farther along the same spoke.
    const degree = { text: `${position[0]}°`, paint: degreePaint, classId: "bodies.outer.position" as const };
    const minute = { text: position[1], paint: minutePaint, classId: "bodies.outer.position.minute" as const };
    const [first, second] = !radial || !showMinutes
      ? [{ ...degree, text: outerPositionText(position, compositionChart) }, undefined]
      : [degree, minute];
    const { text, paint } = first;
    const textOpts = typographyTextOpts(paint);
    const measured = draw.textsize(text, textOpts);
    const ink = radial ? draw.textbounds?.(text, { ...textOpts, baseline: "alphabetic" }) : undefined;
    const useInk = ink && [ink.x, ink.w, ink.h].every(Number.isFinite) && ink.w > 0 && ink.h > 0;
    const [w, h] = useInk ? [ink.w, ink.h] : measured;
    const inkOffsetX = useInk ? ink.x : 0;
    const minuteGeometry = second ? (() => {
      const [minuteW, minuteH] = draw.textsize(second.text, typographyTextOpts(second.paint));
      const pairGap = Math.max(1, degreePaint.size / 8);
      const step = Math.min(
        Math.abs(ux) > 1e-9 ? ((w + minuteW) / 2 + pairGap) / Math.abs(ux) : Infinity,
        Math.abs(uy) > 1e-9 ? ((h + minuteH) / 2 + pairGap) / Math.abs(uy) : Infinity,
      );
      return { dx: (w - minuteW) / 2 + ux * step, dy: (h - minuteH) / 2 + uy * step, w: minuteW, h: minuteH };
    })() : undefined;
    const numberContour = radial ? measuredInkContour(draw, text, textOpts) : undefined;
    const fitInk = Boolean(glyphContour && glyphContour.length >= 3 && numberContour && numberContour.length >= 3);
    const preferred = pt[0] >= center[0] ? 1 : -1;
    let radialTarget: Pt | undefined;
    let radialDirection: Pt | undefined;
    if (radial) {
      radialDirection = [ux, uy];
      // First clearance of the two upright ink boxes along this radial ray.
      let distance = Math.min(
        Math.abs(ux) > 1e-9 ? ((glyphBounds.w + w) / 2 + gap) / Math.abs(ux) : Infinity,
        Math.abs(uy) > 1e-9 ? ((glyphBounds.h + h) / 2 + gap) / Math.abs(uy) : Infinity,
      );
      if (fitInk) distance = radialInkGapDistance(glyphContour!, numberContour!, glyphBounds, {w, h}, [ux, uy], gap, distance);
      radialTarget = [gx + ux * distance - w / 2, gy + uy * distance - h / 2];
    }
    const nominalY = radialTarget?.[1] ?? pt[1] - h / 2;
    const yCandidates = [nominalY, object.y - gap - h, object.y + object.h + gap];
    for (const row of [-3, -2, -1, 1, 2, 3]) yCandidates.push(nominalY + row * (h + gap));
    // These are obstacle-edge candidates, not an iterative pixel search. Most
    // labels settle on the first row beside their glyph.
    const nearby = obstacles.filter(box => Math.abs(box.y + box.h / 2 - pt[1]) < object.h * 3);
    yCandidates.push(...nearby.flatMap(box => [box.y - gap - h, box.y + box.h + gap])
      .sort((a, b) => Math.abs(a - nominalY) - Math.abs(b - nominalY)).slice(0, 12));
    if (minuteGeometry) {
      const { dy, h: minuteH } = minuteGeometry;
      yCandidates.push(...nearby.flatMap(box => [box.y - gap - minuteH - dy, box.y + box.h + gap - dy]));
    }
    if (radialTarget && radialDirection && Math.abs(radialDirection[0]) > 1e-9) {
      // At shallow angles an entire text-row step is a large radial jump.
      // Include the exact clearance of nearby left/right obstacle edges.
      yCandidates.push(...nearby.flatMap(box => [box.x - gap - w, box.x + box.w + gap]
        .map(x => nominalY + (x - radialTarget[0]) * radialDirection[1] / radialDirection[0])));
      if (minuteGeometry) {
        const { dx, w: minuteW } = minuteGeometry;
        yCandidates.push(...nearby.flatMap(box => [box.x - gap - minuteW - dx, box.x + box.w + gap - dx]
          .map(x => nominalY + (x - radialTarget[0]) * radialDirection[1] / radialDirection[0])));
      }
    }
    if (radialTarget && radialDirection && Math.abs(radialDirection[1]) > 1e-9) {
      // Likewise the exact step along the ray that clears each painted circle.
      const start = Math.hypot(radialTarget[0] + w / 2 - center[0], nominalY + h / 2 - center[1]);
      for (const r of circles) {
        const along = radialCircleClearance(radialDirection, w, h, r + 1 + 1e-3);
        if (along > start) yCandidates.push(nominalY + (along - start) * radialDirection[1]);
      }
    }
    let best: { box: Bounds; score: number } | undefined;
    for (const proposedY of new Set(yCandidates)) {
      const y = Math.max(1, Math.min(viewport.height - h - 1, proposedY));
      if (radialDirection && ((y - nominalY) * radialDirection[1] < -1e-9
        || (Math.abs(radialDirection[1]) < 1e-9 && Math.abs(y - nominalY) > 1e-9))) continue;
      let intervals: [number, number][] = [[1, viewport.width - w - 1]];
      if (minuteGeometry) {
        const { dx, dy, w: minuteW, h: minuteH } = minuteGeometry;
        if (y + dy < 1 || y + dy + minuteH > viewport.height - 1) continue;
        intervals = [[Math.max(1, 1 - dx), Math.min(viewport.width - w - 1, viewport.width - minuteW - dx - 1)]];
        if (intervals[0][0] > intervals[0][1]) continue;
      }
      const nearY = Math.max(y - center[1], center[1] - y - h, 0);
      const farY = Math.max(Math.abs(y - center[1]), Math.abs(y + h - center[1]));
      for (const r of [innerLimit, ...circles.filter(r => r > innerLimit)]) {
        if (nearY >= r + 1) continue;
        const outerX = Math.sqrt(Math.max(0, (r + 1) ** 2 - nearY ** 2));
        const allowed: [number, number][] = [[-Infinity, center[0] - outerX - w], [center[0] + outerX, Infinity]];
        if (r > innerLimit && farY < r - 1) {
          const innerX = Math.sqrt((r - 1) ** 2 - farY ** 2);
          allowed.push([center[0] - innerX, center[0] + innerX - w]);
        }
        intervals = intervals.flatMap(([lo, hi]) => allowed.map(([a, b]) =>
          [Math.max(lo, a), Math.min(hi, b)] as [number, number]).filter(([a, b]) => a <= b));
      }
      const exclude = (left: number, right: number) => {
        intervals = intervals.flatMap(([lo, hi]) => {
          if (right <= lo || left >= hi) return [[lo, hi]];
          const remaining: [number, number][] = [];
          if (lo < left) remaining.push([lo, left]);
          if (right < hi) remaining.push([right, hi]);
          return remaining;
        });
      };
      for (const box of obstacles) {
        // The measured contours already own the gap from the degree to its glyph.
        if (!(fitInk && box === glyphBounds) && y < box.y + box.h + gap && y + h > box.y - gap) {
          exclude(box.x - gap - w, box.x + box.w + gap);
        }
        if (minuteGeometry) {
          const { dx, dy, w: minuteW, h: minuteH } = minuteGeometry;
          if (y + dy < box.y + box.h + gap && y + dy + minuteH > box.y - gap) {
            exclude(box.x - gap - minuteW - dx, box.x + box.w + gap - dx);
          }
        }
      }
      // Clip the existing strokes to this text row, then exclude their x span.
      // Nothing about their route or endpoints is changed to make room.
      for (const [a, b] of segments) {
        const dy = b[1] - a[1];
        let t0 = 0, t1 = 1;
        if (Math.abs(dy) < 1e-9) {
          if (a[1] < y - gap || a[1] > y + h + gap) continue;
        } else {
          const ta = (y - gap - a[1]) / dy, tb = (y + h + gap - a[1]) / dy;
          t0 = Math.max(0, Math.min(ta, tb));
          t1 = Math.min(1, Math.max(ta, tb));
          if (t0 > t1) continue;
        }
        const xa = a[0] + (b[0] - a[0]) * t0, xb = a[0] + (b[0] - a[0]) * t1;
        exclude(Math.min(xa, xb) - gap - w, Math.max(xa, xb) + gap);
      }
      for (const side of radialTarget ? [preferred] : [preferred, -preferred]) {
        const nominalX = radialTarget && radialDirection
          ? radialTarget[0] + (Math.abs(radialDirection[1]) > 1e-9
            ? (y - nominalY) * radialDirection[0] / radialDirection[1] : 0)
          : side > 0 ? object.x + object.w + gap : object.x - gap - w;
        for (const [lo, hi] of intervals) {
          const x = Math.max(lo, Math.min(hi, nominalX));
          // Crowded radial values move farther along their own ray, never
          // sideways into another glyph's degree column.
          if (radialDirection && (Math.abs(radialDirection[1]) > 1e-9
            ? Math.abs(x - nominalX) > 1e-9
            : (x - nominalX) * radialDirection[0] < -1e-9)) continue;
          const box = { x, y, w, h };
          const separation = Math.hypot(
            Math.max(object.x - x - w, x - object.x - object.w, 0),
            Math.max(object.y - y - h, y - object.y - object.h, 0),
          );
          const score = radialTarget
            ? Math.hypot(x - radialTarget[0], y - radialTarget[1])
            : separation * 4 + Math.abs(y - nominalY) + (side === preferred ? 0 : gap);
          if (!best || score < best.score) best = { box, score };
        }
      }
    }
    if (!best) best = { score: Infinity, box: {
      x: Math.max(1, Math.min(viewport.width - w - 1, radialTarget?.[0] ?? object.x + object.w + gap)),
      y: Math.max(1, Math.min(viewport.height - h - 1, nominalY)), w, h,
    } };
    const components: PositionedText[] = [{ ...best.box, text,
      ...positionedTextPaint(paint), inkOffsetX, classId: first.classId }];
    let labelBounds = best.box;
    if (second && minuteGeometry) {
      // The planned offset keeps both values together on the same spoke.
      const { dx, dy, w: sw, h: sh } = minuteGeometry;
      const box = {
        x: Math.max(1, Math.min(viewport.width - sw - 1, best.box.x + dx)),
        y: Math.max(1, Math.min(viewport.height - sh - 1, best.box.y + dy)),
        w: sw, h: sh,
      };
      components.push({ ...box, text: second.text, ...positionedTextPaint(second.paint), classId: second.classId });
      labelBounds = unionLabelBounds(best.box, box);
      obstacles.push(box);
    }
    result.set(key, { ...labelBounds, components });
    obstacles.push(best.box);
  }
  return result;
}

function drawPlanets(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  shifts: Map<LayoutKey, number>,
  labelYoffs: Map<LayoutKey, number>,
  palette: ChartPalette,
  fontSymbols: string,
  fontUi: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
  outer = false,
  usePrimaryGlyphSize = false,
  compositionChart: Chart = chart,
  numberViewport?: OuterNumberViewport,
  numberRings: RingSet = ringset,
  radialOuterPositions = false,
) {
  if (!hasWheelRing(compositionChart, outer ? "outerBodies" : "bodies")) return;
  const symbolSize =
    outer && !usePrimaryGlyphSize
      ? typography.outerSize
      : typography.bodySize;
  const motionSize = outer
    ? typography.outerMotionSize
    : typography.motionSize;
  const planets = planetById(chart);
  const numberLabels = outer && compositionChart.options.showOuterPositions && numberViewport
    ? getOuterNumberLayout(draw, chart, center, asc, numberRings, shifts, symbolSize, fontUi, typography, style, numberViewport, compositionChart, radialOuterPositions)
    : undefined;
  for (const key of bodyKeys(chart)) {
    const lon = bodyLongitude(chart, planets, key);
    if (lon == null) {
      continue;
    }
    const shift = shifts.get(key) ?? 0;
    const pt = polar(center, ringset.rPlanet, lon + shift, asc);
    const glyph = bodyGlyph(chart, planets, key);
    const glyphPaint = semanticTypographyPaint(
      style,
      bodyGlyphClassId(key, outer),
      {
        font: bodyGlyphFont(chart, key, fontSymbols, fontUi),
        size: symbolSize,
        color: bodyColor(chart, planets, key, palette),
      },
      bodyGlyphSize(key, 1, typography.syzygyScale),
    );
    const [glyphW, glyphH] = draw.textsize(glyph, typographyTextOpts(glyphPaint));
    const glyphBounds = { x: pt[0] - glyphPaint.size / 2,
      y: pt[1] - glyphPaint.size / 2, w: glyphW, h: glyphH };
    const outline = bodyMinorDignityDecoration(chart, planets.get(key as PlanetId),
      glyphBounds, glyphPaint.size, style, outer, draw, typography, glyph, typographyTextOpts(glyphPaint));
    draw.text(
      [pt[0] - glyphPaint.size / 2, pt[1] - glyphPaint.size / 2],
      glyph,
      { ...typographyTextOpts(glyphPaint), markers: outline?.markers, ...MOVING_TEXT },
    );

    if (outer && compositionChart.options.showOuterPositions) {
      const label = numberLabels?.get(key);
      if (label) paintPositionedText(draw, label.components);
    }
    if (!outer && chart.options.showPositions) {
      const yoff = labelYoffs.get(key) ?? 0;
      const degMin = bodyDegMin(chart, planets, key);
      if (degMin) {
        if (isAngloWheel(chart)) {
          drawAngloBodyPosition(
            draw,
            center,
            ringset,
            lon,
            lon + shift,
            asc,
            yoff,
            degMin[0],
            degMin[1],
            chart,
            palette,
            fontUi,
            fontSymbols,
            typography,
            style,
          );
        } else if (isCompactWheel(chart) && ringset.rPosDeg && ringset.rPosMin) {
          drawDegMinStack(
            draw,
            center,
            ringset.rPosDeg,
            ringset.rPosMin,
            lon + shift,
            asc,
            yoff,
            degMin[0],
            degMin[1],
            palette,
            fontUi,
            typography.bodyPosition.degreeSize,
            typography.bodyPosition.minuteSize,
            {
              degree: "bodies.inner.position.degree",
              minute: "bodies.inner.position.minute",
            },
            style,
            showChartPositionMinutes(chart),
          );
        } else {
          const posPt = polar(center, ringset.rPos - yoff, lon + shift, asc);
          drawDegMinPair(
            draw,
            posPt[0],
            posPt[1],
            degMin[0],
            degMin[1],
            palette,
            fontUi,
            typography.bodyPosition.degreeSize,
            typography.bodyPosition.minuteSize,
            {
              degree: "bodies.inner.position.degree",
              minute: "bodies.inner.position.minute",
            },
            style,
            showChartPositionMinutes(chart),
          );
        }
      }
    }

    // Motion marker (retrograde/station) resolved daemon-side. The authored
    // marker radius is the glyph's shared subscript lane in every wheel theme.
    const marker =
      key === "__fortune" || key === "__vertex" || key === "__syzygy" || key === "__eclipse" ? "" : planets.get(key)?.motion ?? "";
    if (marker) {
      const [glyphW, glyphH] = draw.textsize(
        glyph,
        typographyTextOpts(glyphPaint),
      );
      const glyphBounds = {
        x: pt[0] - glyphPaint.size / 2,
        y: pt[1] - glyphPaint.size / 2,
        w: glyphW,
        h: glyphH,
      };
      const resolvedMotionSize = motionMarkerSize(
        chart,
        marker,
        motionSize,
        outer,
      );
      const markerBounds = resolveMotionMarkerBounds(
        draw,
        marker,
        fontUi,
        resolvedMotionSize,
        style,
        outer ? "bodies.outer.motion" : "bodies.inner.motion",
        glyphBounds,
        glyphPaint.size,
      );
      const motionPaint = {
        ...semanticTypographyPaint(
          style,
          outer ? "bodies.outer.motion" : "bodies.inner.motion",
          {
            font: fontUi,
            size: resolvedMotionSize,
            color: bodyColor(chart, planets, key, palette),
          },
        ),
        size: resolvedMotionSize,
      };
      draw.text(
        [markerBounds.x, markerBounds.y],
        marker,
        {...typographyTextOpts(motionPaint), ...MOVING_TEXT},
      );
    }
  }
}

function positionBesideAngleRay(
  components: PositionedText[], center: Pt, lon: number, asc: WheelFrame, style: WheelRenderStyle,
): PositionedText[] {
  const ray = polar(center, 1, lon, asc);
  const nx = -(ray[1] - center[1]);
  const ny = ray[0] - center[0];
  const projections = components.flatMap(row => [
    [row.x, row.y], [row.x + row.w, row.y],
    [row.x, row.y + row.h], [row.x + row.w, row.y + row.h],
  ].map(([x, y]) => (x - center[0]) * nx + (y - center[1]) * ny));
  const max = Math.max(...projections);
  const rayWidth = semanticLinePaint(style, "angle", style.strokes.angloStructural).width;
  const clearance = rayWidth / 2 + style.strokes.hairline;
  // Keep the readout on the following-house side: below AC and likewise
  // into the tenth-house side of MC, independent of glyph displacement.
  const offset = Math.min(0, -clearance - max);
  return components.map(row => ({ ...row, x: row.x + nx * offset, y: row.y + ny * offset }));
}

/** An angle away from its house cusp is a point, not a cusp annotation.
 * Resolve its readout from the point band for every wheel composition. */
function layoutFloatingAnglePosition(
  draw: TextMeasurer, center: Pt, ringset: RingSet, asc: WheelFrame,
  chart: Chart, key: AngleLayoutKey, lon: number,
  degMin: { degText: string; minText: string }, shift: number,
  palette: ChartPalette, fontUi: string, fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics, style: WheelRenderStyle,
): PositionedText[] | null {
  if (!hasCuspAnnotationRing(chart) || angleSharesHouseCusp(chart, key)) return null;
  if (isAngloWheel(chart)) {
    return layoutAngloBodyPosition(draw, center, ringset, lon, lon + shift, asc, 0,
      degMin.degText, degMin.minText, chart, palette, fontUi, fontSymbols,
      typography, style, true);
  }
  const classes = {
    degree: "angles.inner.position.degree",
    minute: "angles.inner.position.minute",
  } as const;
  if (isCompactWheel(chart) && ringset.rPosDeg && ringset.rPosMin) {
    return positionBesideAngleRay(layoutDegMinStack(draw, center, ringset.rPosDeg, ringset.rPosMin,
      lon + shift, asc, 0, degMin.degText, degMin.minText, palette.positions,
      fontUi, typography.anglePosition.degreeSize, typography.anglePosition.minuteSize,
      classes, style, showChartPositionMinutes(chart)), center, lon, asc, style);
  }
  const pt = polar(center, ringset.rPos, lon + shift, asc);
  return positionBesideAngleRay(layoutDegMinPair(draw, pt[0], pt[1], degMin.degText, degMin.minText,
    palette.positions, fontUi, typography.anglePosition.degreeSize,
    typography.anglePosition.minuteSize, classes, style, showChartPositionMinutes(chart)), center, lon, asc, style);
}

function drawAscMCPos(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics,
  shifts: Map<LayoutKey, number>,
  style: WheelRenderStyle,
) {
  const angleEntries: Array<
    [AngleLayoutKey, "AC" | "MC", number, { degText: string; minText: string } | undefined]
  > = [
    ["__asc", "AC", drawingAngles(chart).asc, chart.angles.ascDegMin],
    ["__mc", "MC", drawingAngles(chart).mc, chart.angles.mcDegMin],
  ];
  for (const [layoutKey, angleLabel, lon, degMin] of angleEntries) {
    if (!degMin) {
      continue;
    }
    if (isAngloWheel(chart)) {
      const hasFloatingLabel = shifts.has(layoutKey);
      if (!hasFloatingLabel && hasWheelRing(chart, "houses")) continue;
      const shift = shifts.get(layoutKey) ?? 0;
      if (hasFloatingLabel) {
        const shiftedLon = lon + shift;
        const labelPt = polar(center, ringset.rPlanet, shiftedLon, asc);
        const labelSize = layoutGlyphSize(
          layoutKey,
          typography.bodySize,
          typography.angleLabelSize,
          typography.syzygyScale,
        );
        const labelWeight = style.typography.ratios.angleLabelWeight;
        const paint = semanticTypographyPaint(style, "angles.inner.label", {
          font: fontUi,
          size: labelSize,
          weight: labelWeight,
          color: style.elementColors.angleLabel,
        });
        const [labelWidth, labelHeight] = draw.textsize(
          angleLabel,
          typographyTextOpts(paint),
        );
        draw.text(
          [labelPt[0] - labelWidth / 2, labelPt[1] - labelHeight / 2],
          angleLabel,
          {...typographyTextOpts(paint), ...MOVING_TEXT},
        );
      }
      if (!chart.options.showPositions || anglePositionProvidedByCusp(chart, layoutKey)) continue;
      const floatingPosition = layoutFloatingAnglePosition(draw, center, ringset, asc,
        chart, layoutKey, lon, degMin, shift, palette, fontUi, fontSymbols, typography, style);
      if (floatingPosition) {
        paintPositionedText(draw, floatingPosition);
        continue;
      }
      drawAngloLongitudeRun(
        draw,
        center,
        ringset.rPosHouses,
        lon,
        asc,
        degMin.degText,
        degMin.minText,
        chart,
        palette,
        fontUi,
        fontSymbols,
        typography.angloAnglePosition,
        {
          degree: "angles.inner.position.degree",
          sign: "angles.inner.position.sign",
          minute: "angles.inner.position.minute",
        },
        style,
      );
    } else if (!angleSharesHouseCusp(chart, layoutKey) && hasCuspAnnotationRing(chart)) {
      paintPositionedText(draw, layoutFloatingAnglePosition(draw, center, ringset, asc,
        chart, layoutKey, lon, degMin, shifts.get(layoutKey) ?? 0,
        palette, fontUi, fontSymbols, typography, style) ?? []);
    } else if (isCompactWheel(chart) && ringset.rPosHousesMin) {
      drawDegMinStack(
        draw,
        center,
        ringset.rPosHouses,
        ringset.rPosHousesMin,
        lon,
        asc,
        0,
        degMin.degText,
        degMin.minText,
        palette,
        fontUi,
        typography.anglePosition.degreeSize,
        typography.anglePosition.minuteSize,
        {
          degree: "angles.inner.position.degree",
          minute: "angles.inner.position.minute",
        },
        style,
        showChartPositionMinutes(chart),
      );
    } else {
      const pt = polar(center, ringset.rPosAscMC, lon, asc);
      drawDegMinPair(
        draw,
        pt[0],
        pt[1],
        degMin.degText,
        degMin.minText,
        palette,
        fontUi,
        typography.anglePosition.degreeSize,
        typography.anglePosition.minuteSize,
        {
          degree: "angles.inner.position.degree",
          minute: "angles.inner.position.minute",
        },
        style,
        showChartPositionMinutes(chart),
      );
    }
  }
}

function drawHousePos(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
) {
  if (!hasHousePositionBand(chart)) return;
  const skipAsc = sameLongitude(drawingCusps(chart)[0], drawingAngles(chart).asc);
  const skipMc = sameLongitude(drawingCusps(chart)[9], drawingAngles(chart).mc);
  // The house wheel labels every cusp: its zodiac ring is stretched, so a
  // cusp's degree cannot be read off the ring the way it can on a zodiac-fixed
  // wheel. Classic/compact keep the wx set of quadrant-adjacent cusps.
  const houseIndices = isAngloWheel(chart)
    ? Array.from({ length: 12 }, (_, index) => index)
    : [0, 1, 2, 9, 10, 11];
  for (const houseIndex of houseIndices) {
    // Anglo quadrant charts put AC/MC on cusps 1/10; those cusp runs belong in
    // the middle annulus and replace the floating angle labels. Other themes
    // retain their established dedicated-angle labels.
    if (
      !isAngloWheel(chart) &&
      ((skipAsc && houseIndex === 0) || (skipMc && houseIndex === 9))
    ) {
      continue;
    }
    const lon = drawingCusps(chart)[houseIndex];
    const degMin = chart.houses.cuspDegMin?.[houseIndex];
    if (!degMin) {
      continue;
    }
    if (isAngloWheel(chart)) {
      drawAngloLongitudeRun(
        draw,
        center,
        ringset.rPosHouses,
        lon,
        asc,
        degMin.degText,
        degMin.minText,
        chart,
        palette,
        fontUi,
        fontSymbols,
        typography.angloHousePosition,
        {
          degree: "houses.inner.position.degree",
          sign: "houses.inner.position.sign",
          minute: "houses.inner.position.minute",
        },
        style,
      );
    } else if (isCompactWheel(chart) && ringset.rPosHousesMin) {
      drawDegMinStack(
        draw,
        center,
        ringset.rPosHouses,
        ringset.rPosHousesMin,
        lon,
        asc,
        0,
        degMin.degText,
        degMin.minText,
        palette,
        fontUi,
        typography.housePosition.degreeSize,
        typography.housePosition.minuteSize,
        {
          degree: "houses.inner.position.degree",
          minute: "houses.inner.position.minute",
        },
        style,
      );
    } else {
      const pt = polar(center, ringset.rPosHouses, lon, asc);
      drawDegMinPair(
        draw,
        pt[0],
        pt[1],
        degMin.degText,
        degMin.minText,
        palette,
        fontUi,
        typography.housePosition.degreeSize,
        typography.housePosition.minuteSize,
        {
          degree: "houses.inner.position.degree",
          minute: "houses.inner.position.minute",
        },
        style,
      );
    }
  }
}

function outerHouseCuspRadii(ringset: RingSet, restrainedAngloComparison: boolean): readonly [number, number | undefined] {
  const composed = composedWheelLayout(ringset);
  if (composed) {
    const band = composed.bands.find(item => item.id === "outerHouses");
    if (!band?.overlay) return [band?.inner ?? 0, band?.outer];
  }
  return [wheelOuterAttachmentRadius(ringset), restrainedAngloComparison ? ringset.rOuterHouse
    : ringset.rOuterHouseName ?? ringset.rOuterASCMC ?? ringset.rOuterArrow];
}

function drawOuterHouses(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
  restrainedAngloComparison = false,
) {
  const [innerRadius, outerRadius] = outerHouseCuspRadii(ringset, restrainedAngloComparison);
  if (!outerRadius) {
    return;
  }
  for (let i = 0; i < 12; i++) {
    const cusp = drawingCusps(chart)[i];
    const p1 = polar(center, innerRadius, cusp, asc);
    const p2 = polar(center, outerRadius, cusp, asc);
    draw.line([p1, p2], {
      fill: style.elementColors.houseCusp,
      ...semanticLinePaint(
        style,
        "houseCusp",
        style.strokes.hairline,
        {},
        "houses.outer.cusp",
      ),
    });
  }
}

function outerAngleShaftRadius(chart: Chart, ringset: RingSet, style: WheelRenderStyle,
  chartSize: number): number {
  const base = ringset.rOuterASCMC ?? ringset.rBase;
  if (!angleArrowheadsVisible(chart) || !ringset.rOuterArrow) return base;
  return angleArrowGeometry(style, { ...ringset, rASCMC: base, rArrow: ringset.rOuterArrow },
    false, ascmcPenWidth(style, chart, chartSize), true).shaftRadius;
}

function drawOuterAscMC(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  chartSize: number,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  if (fixedZodiacWheel(chart)) return;
  if (!ringset.rOuterASCMC || !ringset.rOuterMin || !ringset.rOuterArrow) {
    return;
  }
  if (isAngloWheel(chart)) {
    return;
  }
  const width = ascmcPenWidth(style, chart, chartSize);
  const shaftRadius = outerAngleShaftRadius(chart, ringset, style, chartSize);
  const lons = [drawingAngles(chart).asc, drawingAngles(chart).dsc, drawingAngles(chart).mc, drawingAngles(chart).ic];
  for (let idx = 0; idx < lons.length; idx += 1) {
    const lon = lons[idx];
    const p1 = polar(center, ringset.rOuterMin, lon, asc);
    const p2 = polar(center, idx === 1 || idx === 3 ? ringset.rOuterArrow : shaftRadius, lon, asc);
    draw.line([p1, p2], {
      fill: style.elementColors.angleRay,
      ...semanticLinePaint(style, "angle", width, {}, "angles.outer.ray"),
    });
  }
  if (angleArrowheadsVisible(chart)) {
    drawArrow(
      draw,
      center,
      { ...ringset, rASCMC: ringset.rOuterASCMC, rArrow: ringset.rOuterArrow } as RingSet,
      asc,
      drawingAngles(chart).asc,
      style.elementColors.angleRay,
      width,
      style,
      "angles.outer.arrowhead",
    );
    drawArrow(
      draw,
      center,
      { ...ringset, rASCMC: ringset.rOuterASCMC, rArrow: ringset.rOuterArrow } as RingSet,
      asc,
      drawingAngles(chart).mc,
      style.elementColors.angleRay,
      width,
      style,
      "angles.outer.arrowhead",
    );
  }
}

function uniqueByLongitude(items: Array<{ longitude: number }>) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = pointAngle(item).toFixed(6);
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function drawInterChartAspectMarkers(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  primaryChart: Chart,
  comparisonChart: Chart,
  interChartAspects: InterChartAspect[],
  chartSize: number,
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  // The markers sit at the outer ring's (comparison) aspect endpoints.
  const comparisonPlanets = planetById(comparisonChart);
  const markerItems = uniqueByLongitude(
    interChartAspects
      .map((aspect) => {
        const longitude = aspectEndpointLongitude(
          comparisonChart,
          comparisonPlanets,
          aspect.outer,
        );
        return longitude == null ? null : { longitude };
      })
      .filter((item): item is { longitude: number } => item != null),
  );
  for (const item of markerItems) {
    const anglo = isAngloWheel(comparisonChart);
    draw.line(
      [
        polar(center, ringset.rAsp, pointAngle(item), asc),
        polar(center, ringset.rLLine2, pointAngle(item), asc),
      ],
      {
        fill: anglo
          ? style.elementColors.angloBodyLeader
          : style.elementColors.bodyLeader,
        ...semanticLinePaint(
          style,
          "bodyLeader",
          anglo ? style.strokes.angloStructural : mediumPenWidth(style, chartSize),
          {},
          "aspects.interchart.endpointMarker",
        ),
      },
    );
  }
}

function drawInterChartAspectLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  primaryChart: Chart,
  comparisonChart: Chart,
  interChartAspects: InterChartAspect[],
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  const primaryPlanets = planetById(primaryChart);
  const comparisonPlanets = planetById(comparisonChart);
  for (const aspect of interChartAspects) {
    const p1 = aspectEndpoint(primaryChart, primaryPlanets, center, ringset, asc, aspect.inner, "inner");
    const p2 = aspectEndpoint(comparisonChart, comparisonPlanets, center, ringset, asc, aspect.outer, "outer");
    if (!p1 || !p2) {
      continue;
    }
    draw.line(
      [p1, p2],
      aspectLineStyle(
        primaryChart,
        palette,
        aspect,
        style,
        "aspects.interchart.line",
      ),
    );
  }
}

function drawInterChartAspectSymbols(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  primaryChart: Chart,
  comparisonChart: Chart,
  interChartAspects: InterChartAspect[],
  palette: ChartPalette,
  fontSymbols: string,
  fontSize: number,
  offset: number,
  style: WheelRenderStyle,
) {
  const primaryPlanets = planetById(primaryChart);
  const comparisonPlanets = planetById(comparisonChart);
  for (const aspect of interChartAspects) {
    const glyph = primaryChart.coordinateFrame?.aspectGlyphs?.[aspect.type] ?? aspectGlyph(aspect.type);
    if (!glyph) {
      continue;
    }
    const p1 = aspectEndpoint(primaryChart, primaryPlanets, center, ringset, asc, aspect.inner, "inner");
    const p2 = aspectEndpoint(comparisonChart, comparisonPlanets, center, ringset, asc, aspect.outer, "outer");
    if (!p1 || !p2) {
      continue;
    }
    const paint = semanticTypographyPaint(style, "aspects.interchart.glyph", {
      font: primaryChart.coordinateFrame?.aspectGlyphs?.[aspect.type] ? style.typography.families.ui : fontSymbols,
      size: fontSize,
      color: palette.aspects[aspect.type] ?? palette.frame,
    });
    draw.text(
      [
        (p1[0] + p2[0]) / 2 - offset,
        (p1[1] + p2[1]) / 2 - offset,
      ],
      glyph,
      {...typographyTextOpts(paint), ...MOVING_TEXT},
    );
  }
}

type OuterLabelRun = {
  text: string;
  font: "ui" | "symbols";
  fontFamily: string;
  color: string;
  size: number;
  weight: number;
  style: string;
  tracking: number;
  opacity: number;
  classId?: WheelAuthoringTypographyClass;
  labelRole?: "position";
};

function legacyOuterRingItemFontSize(
  item: OuterRingItem,
  typography: ResolvedWheelTypographyMetrics,
): number {
  // graphchart.drawAntis draws antiscia / contra-antiscia / dodecatemoria
  // projected glyphs with fntMorinus/fntAntisText at full symbolSize
  // (graphchart.py:437-449, 4619-4691), unlike fixed-star/AP text labels
  // which use fntText at symbolSize / 2.
  return isOuterGlyphFamily(item.family)
    ? typography.outerProjectedGlyphSize
    : typography.outerLabelSize;
}

function outerRingRunClassId(
  item: OuterRingItem,
  segment?: RingLabelSegment,
): WheelAuthoringTypographyClass | undefined {
  const classes = resolveWheelSecondaryRingClassIds(item.family);
  if (!classes) return undefined;
  if (classes.label) return classes.label;
  if (segment?.kind === "text") return classes.text ?? classes.glyph;
  return classes.glyph ?? classes.text;
}

function outerWordName(item: OuterRingItem): string {
  return item.listLabel ?? item.label;
}

function canAbbreviateOuterName(item: OuterRingItem): boolean {
  if (isOuterGlyphFamily(item.family)) return false;
  return item.segments?.length
    ? item.segments.every(segment => segment.kind === "text")
    : Boolean(resolveWheelSecondaryRingClassIds(item.family)?.label);
}

function buildOuterItemLabel(
  item: OuterRingItem,
  chart: Chart,
  palette: ChartPalette,
  typography: ResolvedWheelTypographyMetrics,
  fontUi: string,
  fontSymbols: string,
  style: WheelRenderStyle,
): OuterLabelRun[] {
  const fallbackSize = legacyOuterRingItemFontSize(item, typography);
  const createRun = (
    text: string,
    font: "ui" | "symbols",
    color: string,
    segment?: RingLabelSegment,
  ): OuterLabelRun => {
    const classId = outerRingRunClassId(item, segment);
    const defaults = {
      font: font === "symbols" ? fontSymbols : fontUi,
      size:
        (classId ? typography.secondaryRing[classId] : undefined)
        ?? fallbackSize,
      color,
    };
    const paint = classId
      ? semanticTypographyPaint(style, classId, defaults)
      : Object.freeze({
          ...defaults,
          weight: 400,
          style: "normal",
          tracking: 0,
          opacity: 1,
        });
    return {
      text,
      font,
      fontFamily: paint.font,
      color: paint.color,
      size: paint.size,
      weight: paint.weight,
      style: paint.style,
      tracking: paint.tracking,
      opacity: paint.opacity,
      ...(classId ? { classId } : {}),
    };
  };
  const appendPosition = (runs: OuterLabelRun[]): OuterLabelRun[] => {
    const value = chart.coordinateFrame && item.positionInLabel
      && item.degText != null && item.minText != null
      ? [item.degText, item.minText] as const : secondaryPosition(item, chart);
    // Retain fixed stars' existing position readout, even in older snapshots.
    const embeddedPosition = !chart.coordinateFrame && item.positionInLabel && item.listLabel
      ? item.label.slice(item.listLabel.length).trim()
      : undefined;
    const result = [...runs];
    if (embeddedPosition) {
      result.push({ ...createRun(` ${embeddedPosition}`, "ui", palette.textDim), labelRole: "position" });
    } else if (value && !isOuterGlyphFamily(item.family)) {
      const paint = semanticTypographyPaint(style, "bodies.outer.position", {
        font: fontUi, size: typography.outerPositionSize, color: palette.positions,
      });
      result.push({
        text: ` ${outerPositionText(value, chart)}`, font: "ui", fontFamily: paint.font,
        color: paint.color, size: paint.size, weight: paint.weight,
        style: paint.style, tracking: paint.tracking, opacity: paint.opacity,
        classId: "bodies.outer.position",
      });
      if (chart.coordinateFrame?.readout === "equatorial-signs") {
        result.push({
          ...createRun(positionSignGlyph(chart, pointAngle(item), signGlyph), "symbols", palette.positions),
          labelRole: "position",
        });
      }
    }
    if (item.family === "asteroid" && item.motion) {
      const paint = semanticTypographyPaint(style, "secondaryRing.asteroid.motion", {
        font: fontUi,
        size: typography.secondaryRing["secondaryRing.asteroid.motion"] ?? typography.outerLabelSize,
        color: palette.textBright,
        weight: 600,
      });
      result.push({
        text: ` ${item.motion}`, font: "ui", fontFamily: paint.font,
        color: paint.color, size: paint.size, weight: paint.weight,
        style: paint.style, tracking: paint.tracking, opacity: paint.opacity,
        classId: "secondaryRing.asteroid.motion",
      });
    }
    return result;
  };
  if (item.positionInLabel && item.listLabel) {
    return appendPosition([createRun(item.listLabel, "ui", palette.textDim)]);
  }
  if (!item.segments?.length) {
    const classes = resolveWheelSecondaryRingClassIds(item.family);
    const font = classes?.glyph && !classes.label ? "symbols" : "ui";
    return appendPosition([createRun(item.label, font, palette.textDim)]);
  }
  return appendPosition(item.segments.map((segment) => {
    if (segment.kind === "glyph") {
      return createRun(
        segment.text,
        "symbols",
        segment.color ?? palette.textDim,
        segment,
      );
    }
    return createRun(
      segment.text,
      segment.kind === "planet" && segment.seId != null ? "symbols" : "ui",
      outerSegmentColor(segment, chart, palette),
      segment,
    );
  }));
}

/** An outer-ring label segment's colour before its Chart Style class paint. */
function outerSegmentColor(segment: RingLabelSegment, chart: Chart, palette: ChartPalette): string {
  if (segment.kind === "glyph" || segment.kind !== "planet" || segment.seId == null) return segment.color ?? palette.textDim;
  const planet = chart.planets.find((planet) => planet.seId === segment.seId);
  const projectedColor = segment.dignity && planet
    ? profiledPlanetColor(
      { ...planet, dignity: segment.dignity, minorDignityCount: segment.minorDignityCount },
      Boolean(chart.options.useDignityColors),
      palette,
      Boolean(chart.options.blendMinorDignities),
    )
    : undefined;
  return segment.color ?? projectedColor ?? planet?.color ?? palette.planets[segment.seId] ?? palette.textDim;
}

function labelRunsBounds(
  draw: TextMeasurer,
  runs: readonly OuterLabelRun[],
  fontUi: string,
): Pt {
  const fallbackSize = runs[0]?.size ?? 1;
  const fallbackHeight = draw.textsize("Ag", {
    font: runs[0]?.fontFamily ?? fontUi,
    size: fallbackSize,
    weight: runs[0]?.weight,
    style: runs[0]?.style,
    tracking: runs[0]?.tracking,
  })[1];
  let width = 0;
  let height = fallbackHeight;
  for (const run of runs) {
    const [runWidth, runHeight] = draw.textsize(run.text, {
      font: run.fontFamily,
      size: run.size,
      weight: run.weight,
      style: run.style,
      tracking: run.tracking,
    });
    width += runWidth;
    height = Math.max(height, runHeight);
  }
  return [width, height];
}

function labelRunsInkBounds(draw: TextMeasurer, runs: readonly OuterLabelRun[], box: Bounds): Bounds {
  let cursor = box.x;
  let bounds = box;
  for (const run of runs) {
    const opts = { font: run.fontFamily, size: run.size, weight: run.weight,
      style: run.style, tracking: run.tracking };
    const [w, h] = draw.textsize(run.text, opts);
    bounds = unionLabelBounds(bounds, measuredInkBounds(draw, run.text, opts, {
      x: cursor, y: box.y + (box.h - h) / 2, w, h,
    }));
    cursor += w;
  }
  return bounds;
}

function outerRingItemFontSize(
  item: OuterRingItem,
  typography: ResolvedWheelTypographyMetrics,
): number {
  const classId = outerRingRunClassId(item, item.segments?.[0]);
  return (classId ? typography.secondaryRing[classId] : undefined)
    ?? legacyOuterRingItemFontSize(item, typography);
}

function outerGlyphCenterRadius(
  ringset: RingSet,
  outerLayoutUnit: number,
  style: WheelRenderStyle,
): number {
  return ringset.rOuterPlanet
    ?? ringset.rAntis
    ?? ringset.rOuterLine
      + outerLayoutUnit * style.labels.outerRadiusOffsetScale;
}

function outerGlyphLane(
  ringset: RingSet,
  glyphSize: number,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
) {
  return resolveOuterGlyphLane(
    outerGlyphCenterRadius(ringset, typography.outerLayoutUnit, style),
    glyphSize,
    Math.round(
      typography.outerLayoutUnit * style.labels.outerOutsidePadScale,
    ),
    wheelOuterAttachmentRadius(ringset),
  );
}

function outerRingItemLabelRadius(
  item: OuterRingItem,
  ringset: RingSet,
  outerLayoutUnit: number,
  style: WheelRenderStyle,
): number {
  const radiusOffset = outerLayoutUnit * style.labels.outerRadiusOffsetScale;
  if (isOuterGlyphFamily(item.family)) {
    return outerGlyphCenterRadius(ringset, outerLayoutUnit, style);
  }
  return ringset.rOuterLine + radiusOffset;
}

// Port of graphchart.py:_ellipsize_text_to_width (commit dcae93d). Returns
// the longest prefix of `text` that, with a trailing "..." marker, fits
// within `maxWidth`. Binary-searches the cut point. Falls back to 2 or 1
// dots if even "..." doesn't fit. Returns "" if nothing fits.
function ellipsizeTextToWidth(
  draw: TextMeasurer,
  text: string,
  textOpts: TextOpts,
  maxWidth: number,
): string {
  const t = text ?? "";
  if (maxWidth <= 0) return "";
  if (draw.textsize(t, textOpts)[0] <= maxWidth) return t;
  const marker = "...";
  if (draw.textsize(marker, textOpts)[0] > maxWidth) {
    for (const count of [2, 1]) {
      const dots = ".".repeat(count);
      if (draw.textsize(dots, textOpts)[0] <= maxWidth) return dots;
    }
    return "";
  }
  let lo = 0;
  let hi = t.length;
  let best = marker;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const candidate = t.slice(0, mid).trimEnd() + marker;
    if (draw.textsize(candidate, textOpts)[0] <= maxWidth) {
      best = candidate;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return best;
}

// Port of graphchart.py:_fit_outer_word_label_to_bitmap. Given the laid-out
// runs for an outer-ring label and the canvas width, decide whether the
// label overflows the canvas edges; if so, collapse the runs into a single
// truncated UI-font run with a "..." marker that fits the available width.
// Multi-segment formatting (planet glyphs + text) is sacrificed when the
// label must be ellipsized; matches wx's whole-label fallback.
function fitOuterLabelToBitmap(
  draw: TextMeasurer,
  runs: OuterLabelRun[],
  x: number,
  totalWidth: number,
  textHeight: number,
  canvasWidth: number,
  outerLayoutUnit: number,
  fontUi: string,
  fontSize: number,
  palette: ChartPalette,
  style: WheelRenderStyle,
): {
  runs: OuterLabelRun[];
  x: number;
  w: number;
  h: number;
} {
  const pad = Math.max(0, Math.round(outerLayoutUnit * style.outerLabels.edgePadFactor));
  const left = pad;
  const right = Math.max(left, canvasWidth - pad);
  const labelRight = x + totalWidth;
  if (x >= left && labelRight <= right) {
    return { runs, x, w: totalWidth, h: textHeight };
  }
  const positionRun = runs.find((run) => run.classId === "bodies.outer.position");
  const motionRun = runs.find((run) => run.classId === "secondaryRing.asteroid.motion");
  const combined = runs.filter((run) => run !== positionRun && run !== motionRun).map((r) => r.text).join("");
  let maxWidth: number;
  let mode: "both" | "leftOnly" | "rightOnly";
  if (x < left && labelRight > right) {
    maxWidth = right - left;
    mode = "both";
  } else if (x < left) {
    maxWidth = labelRight - left;
    mode = "leftOnly";
  } else {
    maxWidth = right - x;
    mode = "rightOnly";
  }
  const sourceRun = runs.find((run) => run.font === "ui") ?? runs[0];
  const textOpts: TextOpts = {
    font: sourceRun?.fontFamily ?? fontUi,
    size: sourceRun?.size ?? fontSize,
    weight: sourceRun?.weight,
    style: sourceRun?.style,
    tracking: sourceRun?.tracking,
  };
  const positionWidth = positionRun ? draw.textsize(positionRun.text, {
    font: positionRun.fontFamily, size: positionRun.size, weight: positionRun.weight,
    style: positionRun.style, tracking: positionRun.tracking,
  })[0] : 0;
  const motionWidth = motionRun ? draw.textsize(motionRun.text, {
    font: motionRun.fontFamily, size: motionRun.size, weight: motionRun.weight,
    style: motionRun.style, tracking: motionRun.tracking,
  })[0] : 0;
  const fitted = ellipsizeTextToWidth(draw, combined, textOpts, maxWidth - positionWidth - motionWidth);
  const fw = (fitted ? draw.textsize(fitted, textOpts)[0] : 0) + positionWidth + motionWidth;
  const newRuns: OuterLabelRun[] = fitted
    ? [{
        text: fitted,
        font: "ui" as const,
        fontFamily: sourceRun?.fontFamily ?? fontUi,
        color: sourceRun?.color ?? palette.textDim,
        size: sourceRun?.size ?? fontSize,
        weight: sourceRun?.weight ?? 400,
        style: sourceRun?.style ?? "normal",
        tracking: sourceRun?.tracking ?? 0,
        opacity: sourceRun?.opacity ?? 1,
        ...(sourceRun?.classId
          ? { classId: sourceRun.classId }
          : {}),
      }]
    : [];
  if (positionRun) newRuns.push(positionRun);
  if (motionRun) newRuns.push(motionRun);
  let newX = x;
  if (positionRun || motionRun) newX = Math.max(left, Math.min(newX, right - fw));
  if (mode === "both") newX = left;
  else if (mode === "leftOnly") newX = labelRight - fw;
  return { runs: newRuns, x: newX, w: fw, h: textHeight };
}

type OuterLabelLayout = { shifts: number[]; yOffsets: number[] };

/** Fit word-label identities while preserving their typed glyphs and metadata. */
function placeOuterWordLabel(
  draw: TextMeasurer, sourceRuns: OuterLabelRun[], candidates: readonly string[],
  center: Pt, outerLineRadius: number, rad: number, pt: Pt, yOffset: number,
  labelRadius: number, canvasWidth: number, outerLayoutUnit: number, style: WheelRenderStyle,
  blockers: readonly Bounds[] = [],
) {
  const leftSide = Math.cos(rad) < 0;
  const edge = Math.max(0, Math.round(outerLayoutUnit * style.outerLabels.edgePadFactor));
  const outsidePad = Math.round(outerLayoutUnit * style.labels.outerOutsidePadScale);
  const positions = sourceRuns.filter(run => run.classId === "bodies.outer.position" || run.labelRole === "position");
  const motion = sourceRuns.find(run => run.classId === "secondaryRing.asteroid.motion");
  const nameRuns = sourceRuns.filter(run => !positions.includes(run) && run !== motion);
  const fontUi = nameRuns[0].fontFamily;
  const place = (names: OuterLabelRun[], metadata: OuterLabelRun[][]) => {
    const runs = leftSide ? [...names, ...[...metadata].reverse().flat()]
      : [...metadata.flat().map(run => ({ ...run, text: run.text.trim() + " " })), ...names];
    const [w, h] = labelRunsBounds(draw, runs, fontUi);
    let x = pt[0] - (leftSide ? w : 0);
    let y = pt[1] + yOffset;
    [x, y] = ensureTextOutsideOuterWheel(center, outerLineRadius, rad, x, y, w, h,
      labelRadius, outsidePad);
    return { runs, x, y, w, h };
  };
  const fits = (placement: ReturnType<typeof place>) =>
    placement.x >= edge && placement.x + placement.w <= canvasWidth - edge
    && !blockers.some((box) => overlap(placement.x, placement.y - placement.h / 2, placement.w, placement.h,
      box.x, box.y, box.w, box.h));
  // A degree readout is useful only alongside a visible identity. Try each
  // recognizable name with its position, then omit the position if none fit.
  for (const includePosition of positions.length ? [true, false] : [false]) {
    const metadata = [...(includePosition ? [positions] : []), ...(motion ? [[motion]] : [])];
    for (let index = 0; index < candidates.length; index++) {
      const names = index === 0 ? nameRuns : [{ ...nameRuns[0], text: candidates[index] }];
      const placement = place(names, metadata);
      if (fits(placement)) return placement;
    }
  }
  // Preserve all successful choices above. Only overflowing labels reach this
  // measured prefix fallback; ambiguity is preferable to clipping the name.
  const marker = nameRuns.find(run => run.font === "ui");
  const prefixRuns = (prefix: string, abbreviated: boolean) => {
    let remaining = prefix.length;
    const names: OuterLabelRun[] = [];
    for (const run of nameRuns) {
      const text = run.text.slice(0, remaining);
      if (text) names.push({ ...run, text });
      remaining -= text.length;
      if (remaining <= 0) break;
    }
    if (abbreviated && marker) names.push({ ...marker, text: "." });
    return names;
  };
  for (const metadata of motion ? [[[motion]], []] : [[]]) {
    const { prefix, abbreviated } = fitOuterLabelPrefix(nameRuns.map(run => run.text).join(""),
      (text, shortened) => fits(place(prefixRuns(text, shortened), metadata)));
    if (prefix) return place(prefixRuns(prefix, abbreviated), metadata);
  }
  // No character fits at this anchor. Keep the original tick and semantic hit
  // identity, with no orphan metadata or off-canvas text rectangle.
  return { runs: [], x: Math.max(0, Math.min(canvasWidth, pt[0])),
    y: pt[1] + yOffset, w: 0, h: 0 };
}

function prepareOuterRingItems(
  draw: TextMeasurer,
  center: Pt,
  outerLineRadius: number,
  asc: WheelFrame,
  items: OuterRingItem[],
  labelRadius: number,
  projectedLabelRadius: number,
  fontUi: string,
  fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics,
  chart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
  collisionBounds: readonly OuterLabelCollisionBounds[] = [],
) {
  const ordered = items.filter(item => Number.isFinite(pointAngle(item))).slice().sort((a, b) => pointAngle(a) - pointAngle(b));
  const wordNames = outerLabelCandidates(ordered.filter(canAbbreviateOuterName)
    .map(item => ({ label: outerWordName(item), shortLabel: item.shortLabel })));
  const effectiveCollisionBounds = ordered.every((item) => isOuterGlyphFamily(item.family))
    ? []
    : nudgeBounds(collisionBounds);
  const shifts = ordered.map(() => 0);
  const yOffsets = ordered.map(() => 0);
  const count = ordered.length;
  if (count < 2 && effectiveCollisionBounds.length === 0) {
    return { items: ordered, shifts, yOffsets, wordNames };
  }

  const labelBox = (
    idx: number,
    yOffset = 0,
    shift = shifts[idx],
  ) => {
    const item = ordered[idx];
    const lon = pointAngle(item) + shift;
    const glyphLane = isOuterGlyphFamily(item.family);
    const itemLabelRadius = glyphLane
      ? projectedLabelRadius
      : labelRadius;
    const pt = polar(center, itemLabelRadius, lon, asc);
    const rad = Math.PI + ((asc.rotation - asc.projection.project(lon)) * Math.PI) / 180;
    const runs = buildOuterItemLabel(
      item,
      chart,
      palette,
      typography,
      fontUi,
      fontSymbols,
      style,
    );
    const [w, h] = labelRunsBounds(draw, runs, fontUi);
    let x = pt[0];
    let y = pt[1] + yOffset;
    const pos = normalize(180 + asc.rotation - asc.projection.project(lon));
    if (glyphLane) {
      x -= w / 2;
    } else if (pos > 90 && pos < 270) {
      x -= w;
    }
    if (!glyphLane) {
      [x, y] = ensureTextOutsideOuterWheel(
        center,
        outerLineRadius,
        rad,
        x,
        y,
        w,
        h,
        itemLabelRadius,
        Math.round(typography.outerLayoutUnit * style.labels.outerOutsidePadScale),
      );
    }
    return { x, y, w, h };
  };

  const doShift = (leftIdx: number, rightIdx: number, forward = false): boolean => {
    let shifted = false;
    let left = labelBox(leftIdx);
    let right = labelBox(rightIdx);
    let attempts = 0;
    while (
      overlap(left.x, left.y - left.h / 2, left.w, left.h, right.x, right.y - right.h / 2, right.w, right.h) &&
      attempts < style.collision.maxShiftAttempts
    ) {
      if (!forward) {
        shifts[leftIdx] -= style.collision.shiftStepDegrees;
      }
      shifts[rightIdx] += style.collision.shiftStepDegrees;
      left = labelBox(leftIdx);
      right = labelBox(rightIdx);
      shifted = true;
      attempts += 1;
    }
    return shifted;
  };

  for (let pass = 0; pass < count + 1; pass += 1) {
    let shifted = false;
    for (let i = 0; i < count - 1; i += 1) {
      shifted = doShift(i, i + 1) || shifted;
    }
    if (!shifted) {
      break;
    }
  }

  for (let pass = 0; pass < count; pass += 1) {
    let changed = false;
    for (let i = 0; i < count - 1; i += 1) {
      const left = labelBox(i, yOffsets[i]);
      const right = labelBox(i + 1, yOffsets[i + 1]);
      while (overlap(left.x, left.y - left.h / 2, left.w, left.h, right.x, right.y - right.h / 2, right.w, right.h)) {
        const verticalStep = style.collision.outerVerticalStep;
        yOffsets[i] += left.y > center[1] ? verticalStep : -verticalStep;
        yOffsets[i + 1] += right.y > center[1] ? verticalStep : -verticalStep;
        changed = true;
        break;
      }
    }
    if (!changed) {
      break;
    }
  }

  nudgeOuterLabelsAroundCollisionBounds(
    shifts,
    yOffsets,
    (index, shift, yOffset) => {
      const bounds = labelBox(index, yOffset, shift);
      return {
        x: bounds.x,
        y: bounds.y - bounds.h / 2,
        w: bounds.w,
        h: bounds.h,
      };
    },
    effectiveCollisionBounds,
    style,
  );

  return { items: ordered, shifts, yOffsets, wordNames };
}

function drawOuterRingItemLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  layout: ReturnType<typeof prepareOuterRingItems>,
  chart: Chart,
  chartSize: number,
  palette: ChartPalette,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
) {
  for (let i = 0; i < layout.items.length; i += 1) {
    const item = layout.items[i];
    const classIds = resolveWheelSecondaryRingClassIds(item.family);
    const outerLine = isOuterGlyphFamily(item.family)
      ? outerGlyphLane(
          ringset,
          outerRingItemFontSize(item, typography),
          typography,
          style,
        ).leaderRadius
      : ringset.rOuterLine;
    const segments = [[
        polar(center, wheelOuterAttachmentRadius(ringset), pointAngle(item), asc),
        polar(center, outerLine, pointAngle(item) + layout.shifts[i], asc),
      ] as [Pt, Pt]];
    for (const segment of segments) draw.line(
      segment,
      {
        fill: style.elementColors.outerLeader,
        ...semanticLinePaint(
          style,
          "outerLeader",
          isAngloWheel(chart)
            ? style.strokes.hairline
            : mediumPenWidth(style, chartSize),
          {},
          classIds?.leader,
        ),
      },
    );
  }
}

function getOuterItemNumberLayout(
  draw: TextMeasurer, layout: ReturnType<typeof prepareOuterRingItems>,
  center: Pt, ringset: RingSet, asc: WheelFrame, chart: Chart,
  palette: ChartPalette, fontUi: string, fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics, style: WheelRenderStyle,
  viewport: OuterNumberViewport,
): Map<OuterRingItem, OuterNumberLabel> {
  const cacheKey = [viewport.width, viewport.height, chart.options.showOuterMinutes !== false,
    outerLabelCollisionBoundsKey(viewport.outerLabelCollisionBounds ?? [])].join(":");
  let cache = outerItemNumberLayouts.get(layout);
  if (!cache) { cache = new Map(); outerItemNumberLayouts.set(layout, cache); }
  const cached = cache.get(cacheKey);
  if (cached) return cached;
  const objects: OuterNumberAnchor<OuterRingItem>[] = [];
  const segments: [Pt, Pt][] = [];
  layout.items.forEach((item, index) => {
    if (!isOuterGlyphFamily(item.family)) return;
    const shiftedLon = pointAngle(item) + layout.shifts[index];
    const radius = outerRingItemLabelRadius(item, ringset, typography.outerLayoutUnit, style);
    const pt = polar(center, radius, shiftedLon, asc);
    const fontSize = outerRingItemFontSize(item, typography);
    let runs = buildOuterItemLabel(item, chart, palette, typography, fontUi, fontSymbols, style);
    let [w, h] = labelRunsBounds(draw, runs, fontUi);
    let x = pt[0] - w / 2;
    const y = pt[1] + layout.yOffsets[index];
    if (item.fitPolicy !== "none") {
      const fit = fitOuterLabelToBitmap(
        draw, runs, x, w, h, viewport.width, typography.outerLayoutUnit,
        fontUi, fontSize, palette, style,
      );
      ({ runs, x, w, h } = fit);
    }
    let bounds = labelRunsInkBounds(draw, runs, { x, y: y - h / 2, w, h });
    const motionClass = resolveWheelSecondaryRingClassIds(item.family)?.motion;
    if (OUTER_BODY_GLYPH_FAMILIES.has(item.family) && motionClass && item.motion) {
      const markerRadius = ringset.rOuterRetr
        ?? ringset.rOuterLine + typography.outerLayoutUnit * style.labels.outerMotionRadiusScale;
      const markerPt = polar(center, markerRadius, shiftedLon, asc);
      const offset = typography.outerLayoutUnit * style.labels.outerMotionOffsetScale;
      const markerSize = motionMarkerSize(chart, item.motion,
        typography.secondaryRing[motionClass] ?? typography.outerMotionSize, true);
      const markerPaint = { ...semanticTypographyPaint(style, motionClass, {
        font: fontUi, size: markerSize, color: runs[0]?.color ?? palette.textDim,
      }), size: markerSize };
      const [mw, mh] = draw.textsize(item.motion, typographyTextOpts(markerPaint));
      bounds = unionLabelBounds(bounds, measuredInkBounds(draw, item.motion, typographyTextOpts(markerPaint), {
        x: markerPt[0] - offset, y: markerPt[1] - offset, w: mw, h: mh,
      }));
    }
    objects.push({ key: item, pt: [x + w / 2, y], bounds, position: secondaryPosition(item, chart) });
    segments.push([
      polar(center, wheelOuterAttachmentRadius(ringset), pointAngle(item), asc),
      polar(center, outerGlyphLane(ringset, fontSize, typography, style).leaderRadius, shiftedLon, asc),
    ]);
  });
  const result = fitOuterNumberLabels(
    draw, objects, segments, chart, center, asc, ringset, fontUi, typography, style, viewport,
  );
  boundedMapSet(cache, cacheKey, result);
  return result;
}

/** One exterior item placement supplies paint and picking. */
function outerRingItemPlacement(
  draw: TextMeasurer, item: OuterRingItem, index: number,
  layout: ReturnType<typeof prepareOuterRingItems>, chart: Chart,
  center: Pt, ringset: RingSet, asc: WheelFrame, palette: ChartPalette,
  fontUi: string, fontSymbols: string, typography: ResolvedWheelTypographyMetrics,
  canvasWidth: number, style: WheelRenderStyle,
  collisionBounds?: readonly OuterLabelCollisionBounds[],
) {
    const labelRadius = outerRingItemLabelRadius(
      item,
      ringset,
      typography.outerLayoutUnit,
      style,
    );
    const itemFontSize = outerRingItemFontSize(item, typography);
    const glyphLane = isOuterGlyphFamily(item.family);
    let runs = buildOuterItemLabel(
      item,
      chart,
      palette,
      typography,
      fontUi,
      fontSymbols,
      style,
    );
    let [w, h] = labelRunsBounds(draw, runs, fontUi);
    const shiftedLon = pointAngle(item) + layout.shifts[index];
    const pt = polar(center, labelRadius, shiftedLon, asc);
    const rad = Math.PI
      + ((asc.rotation - asc.projection.project(shiftedLon)) * Math.PI) / 180;
    if (!glyphLane) {
      const placement = placeOuterWordLabel(draw, runs,
        item.fitPolicy === "none" ? [outerWordName(item)] : layout.wordNames.get(outerWordName(item)) ?? [outerWordName(item)],
        center, ringset.rOuterLine, rad, pt, layout.yOffsets[index], labelRadius,
        canvasWidth, typography.outerLayoutUnit, style, abbreviateBounds(collisionBounds));
      return { ...placement, glyphLane, shiftedLon };
    }
    let x = pt[0];
    let y = pt[1] + layout.yOffsets[index];
    const pos = normalize((rad * 180) / Math.PI);
    if (glyphLane) {
      x -= w / 2;
    } else if (pos > 90 && pos < 270) {
      x -= w;
    }
    if (item.fitPolicy !== "none") {
      const fit = fitOuterLabelToBitmap(
        draw,
        runs,
        x,
        w,
        h,
        canvasWidth,
        typography.outerLayoutUnit,
        fontUi,
        itemFontSize,
        palette,
        style,
      );
      runs = fit.runs;
      x = fit.x;
      w = fit.w;
      h = fit.h;
    }
    if (!glyphLane) {
      [x, y] = ensureTextOutsideOuterWheel(
        center,
        ringset.rOuterLine,
        rad,
        x,
        y,
        w,
        h,
        labelRadius,
        Math.round(
          typography.outerLayoutUnit * style.labels.outerOutsidePadScale,
        ),
      );
    }
    return {runs, x, y, w, h, glyphLane, shiftedLon};
}

function drawOuterRingItems(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  layout: ReturnType<typeof prepareOuterRingItems>,
  chart: Chart,
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics,
  canvasWidth: number,
  style: WheelRenderStyle,
  viewport: OuterNumberViewport,
  capture?: (item: OuterRingItem, bounds: Bounds) => void,
) {
  const numbers = chart.options.showOuterPositions ? getOuterItemNumberLayout(
    draw, layout, center, ringset, asc, chart, palette, fontUi, fontSymbols, typography, style, viewport,
  ) : undefined;
  for (let i = 0; i < layout.items.length; i += 1) {
    const item = layout.items[i];
    const {runs, x, y, w, h, glyphLane, shiftedLon} = outerRingItemPlacement(
      draw, item, i, layout, chart, center, ringset, asc, palette,
      fontUi, fontSymbols, typography, canvasWidth, style, viewport.outerLabelCollisionBounds,
    );
    if (!runs.length) {
      capture?.(item, { x, y, w, h });
      continue;
    }
    let cursor = x;
    const yBase = y - h / 2;
    const firstRunColor = runs[0]?.color ?? palette.textDim;
    for (const run of runs) {
      const [runWidth, runHeight] = draw.textsize(run.text, {
        font: run.fontFamily,
        size: run.size,
        weight: run.weight,
        style: run.style,
        tracking: run.tracking,
      });
      // Inline positions share the name's text origin. Ink-top anchoring is
      // for the separate glyph-position stacks, not a run within this label.
      draw.text([cursor, yBase + (h - runHeight) / 2], run.text, {
        fill: run.color,
        font: run.fontFamily,
        size: run.size,
        weight: run.weight,
        style: run.style,
        tracking: run.tracking,
        opacity: run.opacity,
        ...MOVING_TEXT,
      });
      cursor += runWidth;
    }
    if (glyphLane) {
      const position = numbers?.get(item);
      if (position) paintPositionedText(draw, position.components);
    }
    if (capture) {
      const ink = labelRunsInkBounds(draw, runs, { x, y: yBase, w, h });
      const position = glyphLane ? numbers?.get(item) : undefined;
      capture(item, position ? unionLabelBounds(ink, position) : ink);
    }
    const motionClass = resolveWheelSecondaryRingClassIds(item.family)?.motion;
    if (OUTER_BODY_GLYPH_FAMILIES.has(item.family) && motionClass && item.motion) {
      const markerRadius =
        ringset.rOuterRetr ??
        ringset.rOuterLine
          + typography.outerLayoutUnit * style.labels.outerMotionRadiusScale;
      const markerPt = polar(center, markerRadius, shiftedLon, asc);
      const markerOffset =
        typography.outerLayoutUnit * style.labels.outerMotionOffsetScale;
      const resolvedMotionSize = motionMarkerSize(
        chart,
        item.motion,
        typography.secondaryRing[motionClass]
          ?? typography.outerMotionSize,
        true,
      );
      const motionPaint = {
        ...semanticTypographyPaint(
          style,
          motionClass,
          {
            font: fontUi,
            size: resolvedMotionSize,
            color: firstRunColor,
          },
        ),
        size: resolvedMotionSize,
      };
      draw.text(
        [markerPt[0] - markerOffset, markerPt[1] - markerOffset],
        item.motion,
        {...typographyTextOpts(motionPaint), ...MOVING_TEXT},
      );
    }
  }
}

// Port of graphchart.drawSurveilMarks (graphchart.py:5822). Renders each global
// Surveil study mark as a radial tick spanning the wheel edge to just outside
// the outer line, then the captured point's glyph/label (+ optional source name
// in parentheses) outside the tick. Color is the warm surveil accent. Marks are
// drawn on top of everything in the outer-label layer. The surveil SET itself is
// owned by the desktop study store and not yet exposed by the daemon, so this is
// inert until chart.surveilMarks is populated.
type SurveilMarkLayout = {
  tickStart: Pt;
  tickEnd: Pt;
  marker: PositionedText;
  source?: PositionedText;
};

function layoutSurveilMark(
  draw: TextMeasurer,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  mark: SurveilMark,
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  symbolSize: number,
  style: WheelRenderStyle,
): SurveilMarkLayout | null {
  const lon = pointAngle(mark);
  if (!Number.isFinite(lon)) return null;
  void palette;
  const accent = style.elementColors.surveilAccent;
  const surveil = style.labels.surveil;
  const rWheel = wheelOuterAttachmentRadius(ringset);
  const tickLen = Math.max(
    surveil.tickLengthMin,
    Math.round(symbolSize * surveil.tickLengthScale),
  );
  const rTickEnd = Math.max(ringset.rOuterLine, rWheel + tickLen);
  const glyphGap = Math.max(
    surveil.glyphGapMin,
    Math.round(symbolSize * surveil.glyphGapScale),
  );
  const fallbackSize = Math.max(
    surveil.glyphSizeMin,
    Math.round(symbolSize * surveil.glyphSizeScale),
  );
  const labelGap = Math.max(
    surveil.labelGapMin,
    Math.round(symbolSize * surveil.labelGapScale),
  );

  let markerText = (mark.glyph ?? "").trim();
  const isMorinusGlyph = markerText.length > 0 && mark.glyphFont === "morinus";
  let markerFont = isMorinusGlyph ? fontSymbols : fontUi;
  const markerClass: "surveil.marker.glyph" | "surveil.marker.label" =
    isMorinusGlyph ? "surveil.marker.glyph" : "surveil.marker.label";
  if (!markerText) {
    markerText = ((mark.label ?? "").split(" (", 1)[0] || "").trim() || "Marker";
    markerFont = fontUi;
  }
  if (markerText.length > surveil.maxTextLength) {
    markerText = `${markerText.slice(0, surveil.truncatedPrefixLength)}...`;
  }
  let sourceName = (mark.sourceName ?? "").trim();
  if (sourceName.length > surveil.maxTextLength) {
    sourceName = `${sourceName.slice(0, surveil.truncatedPrefixLength)}...`;
  }
  const sourceText = sourceName ? ` (${sourceName})` : "";
  const markerPaint = semanticTypographyPaint(style, markerClass, {
    font: markerFont,
    size: fallbackSize,
    color: accent,
  });
  const sourcePaint = semanticTypographyPaint(style, "surveil.sourceLabel", {
    font: fontUi,
    size: fallbackSize,
    color: accent,
  });
  const [gw, gh] = draw.textsize(
    markerText,
    typographyTextOpts(markerPaint),
  );
  const [tw, th] = sourceText
    ? draw.textsize(sourceText, typographyTextOpts(sourcePaint))
    : [0, 0];
  const totalW = gw + (sourceText ? labelGap : 0) + tw;
  const totalH = Math.max(gh, th);
  const anchor = polar(center, rTickEnd + glyphGap, lon, asc);
  // Web polar() puts ASC at left with Y flipped vs wx; the cos/sin below use
  // the same wx-space angle (pi + (asc - lon)) so left/right placement matches.
  const cosA = Math.cos(
    Math.PI + ((asc.rotation - asc.projection.project(lon)) * Math.PI) / 180,
  );
  const left = cosA > surveil.horizontalThreshold
    ? anchor[0]
    : cosA < -surveil.horizontalThreshold
      ? anchor[0] - totalW
      : anchor[0] - totalW / 2;
  const top = anchor[1] - totalH / 2;
  const marker: PositionedText = {
    x: left,
    y: top + (totalH - gh) / 2,
    w: gw,
    h: gh,
    text: markerText,
    ...positionedTextPaint(markerPaint),
    classId: markerClass,
  };
  const source = sourceText
    ? {
        x: left + gw + labelGap,
        y: top + (totalH - th) / 2,
        w: tw,
        h: th,
        text: sourceText,
        ...positionedTextPaint(sourcePaint),
        classId: "surveil.sourceLabel" as const,
      }
    : undefined;
  return {
    tickStart: polar(center, rWheel, lon, asc),
    tickEnd: polar(center, rTickEnd, lon, asc),
    marker,
    source,
  };
}

function drawSurveilMarks(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  marks: SurveilMark[],
  palette: ChartPalette,
  fontUi: string,
  fontSymbols: string,
  symbolSize: number,
  style: WheelRenderStyle,
) {
  if (!marks.length) {
    return;
  }
  for (const mark of marks) {
    const layout = layoutSurveilMark(
      draw,
      center,
      ringset,
      asc,
      mark,
      palette,
      fontUi,
      fontSymbols,
      symbolSize,
      style,
    );
    if (!layout) continue;
    draw.line([layout.tickStart, layout.tickEnd], {
      fill: layout.marker.fill,
      ...semanticLinePaint(
        style,
        "outerLeader",
        style.strokes.hairline,
        {},
        "surveil.tick",
      ),
    });
    paintPositionedText(draw, layout.source ? [layout.marker, layout.source] : [layout.marker]);
  }
}

// PDs-in-Chart Z ghosts: one ink for line, dot, glyph and Z — the conjunction
// role mixed into the bright text (design-lab `paint/zodiacal-ghost.ts`).
const ZODIACAL_GHOST_SIGNAL = 0.7;
const ZODIACAL_GHOST_OPACITY = 0.9;

/** PDs-in-Chart terrestrial wheel: Z ghosts of the zodiacal conjunctions near
 * the current arc, design "A — index line". A promissor ghost stands on the
 * moving ring as a foot tick and an index line across the band to the radix
 * scale, where the significator's tick stands, with a small glyph and Z beside
 * it; a significator ghost is the mirrored foot on the radix scale and glyph.
 * Geometry: `zodiacalGhostMarks`. Everyday glyphs are never moved. */
function drawZodiacalGhosts(
  draw: CanvasDraw,
  center: Pt,
  asc: WheelFrame,
  snapshot: ChartRenderSnapshot,
  rings: Readonly<Record<"inner" | "outer", boolean>>,
  geometry: ZodiacalGhostGeometry,
  palette: ChartPalette,
  fontSymbols: string,
  fontUi: string,
) {
  const ghosts = snapshot.ascensionalScene?.zodiacalGhosts;
  if (!ghosts || !snapshot.primaryChart.coordinateFrame) return;
  const placements = zodiacalGhostPlacements(ghosts.points).filter((ghost) => rings[ghost.ring]);
  if (!placements.length) return;
  const fill = mixPaletteColorsOklab(palette.aspects[0], palette.textBright, ZODIACAL_GHOST_SIGNAL)
    ?? palette.textBright;
  const opacity = ZODIACAL_GHOST_OPACITY;
  const mark = ghosts.mark?.trim() ?? "";
  const line: LineOpts = { fill, opacity, width: geometry.lineWidth, pixelSnap: false };
  const at = (radius: number, angle: number) => polar(center, radius, angle, asc);
  for (const ghost of zodiacalGhostMarks(placements, geometry)) {
    draw.line([at(ghost.foot[0], ghost.angle), at(ghost.foot[1], ghost.angle)], line);
    if (ghost.index) {
      // The index line lands on the radix scale, where the significator's tick stands.
      draw.line([at(ghost.index[0], ghost.angle), at(ghost.index[1], ghost.angle)], line);
      draw.circle(at(ghost.index[1], ghost.angle), ghost.dotRadius, { fill, opacity, pixelSnap: false });
    }
    if (!ghost.label) continue;
    const [x, y] = at(ghost.label.radius, ghost.label.angle);
    const glyphOpts: TextOpts = {
      font: ghost.glyphFont === "morinus" ? fontSymbols : fontUi, size: ghost.label.size, fill, opacity, ...MOVING_TEXT,
    };
    const [w, h] = draw.textsize(ghost.glyph, glyphOpts);
    draw.textAtInkTop([x - w / 2, y - h / 2], ghost.glyph, glyphOpts);
    if (mark) {
      const markSize = ghost.label.markSize;
      draw.textAtInkTop([x + w / 2 + markSize * 0.1, y - h / 2 - markSize * 0.35], mark,
        { font: fontUi, size: markSize, fill, opacity, ...MOVING_TEXT });
    }
  }
}

function prepareFixedStars(
  draw: TextMeasurer,
  center: Pt,
  outerLineRadius: number,
  asc: WheelFrame,
  stars: FixedStar[],
  labelRadius: number,
  fontUi: string,
  fontSize: number,
  style: WheelRenderStyle,
): OuterLabelLayout & {stars: FixedStar[]} {
  const ordered = stars.filter(star => Number.isFinite(pointAngle(star))).slice().sort((a, b) => pointAngle(a) - pointAngle(b));
  const shifts = ordered.map(() => 0);
  const yOffsets = ordered.map(() => 0);
  const labelPaint = semanticTypographyPaint(
    style,
    "secondaryRing.fixedStar.label",
    {
      font: fontUi,
      size: fontSize,
      color: style.palette.textDim,
    },
  );
  const count = ordered.length;
  if (count < 2) {
    return { stars: ordered, shifts, yOffsets };
  }

  const labelBox = (idx: number, yOffset = 0) => {
    const star = ordered[idx];
    const lon = pointAngle(star) + shifts[idx];
    const pt = polar(center, labelRadius, lon, asc);
    const label = buildFixedStarLabel(star);
    const [w, h] = draw.textsize(label, typographyTextOpts(labelPaint));
    let x = pt[0];
    const y = pt[1] + yOffset;
    const pos = normalize(180 + asc.rotation - asc.projection.project(lon));
    if (pos > 90 && pos < 270) {
      x -= w;
    }
    return { x, y, w, h, pos };
  };

  const doShift = (leftIdx: number, rightIdx: number, forward = false): boolean => {
    let shifted = false;
    let left = labelBox(leftIdx);
    let right = labelBox(rightIdx);
    let attempts = 0;
    while (
      overlap(left.x, left.y, left.w, left.h, right.x, right.y, right.w, right.h) &&
      attempts < style.collision.maxShiftAttempts
    ) {
      if (!forward) {
        shifts[leftIdx] -= style.collision.shiftStepDegrees;
      }
      shifts[rightIdx] += style.collision.shiftStepDegrees;
      left = labelBox(leftIdx);
      right = labelBox(rightIdx);
      shifted = true;
      attempts += 1;
    }
    return shifted;
  };

  const doArrange = (forward = false) => {
    // Oversized labels can remain overlapped after maxShiftAttempts. Keep the
    // collision cascade bounded instead of recursively retrying an impossible
    // layout until the browser exhausts its call stack.
    for (let pass = 0; pass < count + 1; pass += 1) {
      let shifted = false;
      for (let i = 0; i < count - 1; i++) {
        shifted = doShift(i, i + 1, forward) || shifted;
      }
      if (!shifted) return;
    }
  };

  for (let i = 0; i < count + 1; i++) {
    doArrange(false);
  }

  const wrapped = doShift(count - 1, 0, true);
  if (wrapped) {
    for (let i = 0; i < count; i++) {
      doArrange(true);
    }
  } else if (
    pointAngle(ordered[count - 1]) > style.collision.wrapUpperDegrees &&
    pointAngle(ordered[0]) < style.collision.wrapLowerDegrees
  ) {
    const lastLon = pointAngle(ordered[count - 1]) + shifts[count - 1];
    const firstLon = pointAngle(ordered[0]) + 360 + shifts[0];
    if (lastLon > firstLon) {
      const distance = lastLon - firstLon;
      shifts[0] += distance;
      doShift(count - 1, 0, true);
      for (let i = 0; i < count - 1; i++) {
        const lon1 = pointAngle(ordered[i]) + shifts[i];
        const lon2 = pointAngle(ordered[i + 1]) + shifts[i + 1];
        if (
          lon1 < style.collision.halfCircleDegrees &&
          lon2 < style.collision.halfCircleDegrees
        ) {
          if (lon1 > lon2) {
            shifts[i + 1] += lon1 - lon2;
            doShift(i, i + 1, true);
          } else {
            break;
          }
        } else {
          break;
        }
      }
      for (let i = 0; i < count; i++) {
        doArrange(true);
      }
    }
  }

  for (let pass = 0; pass < count; pass++) {
    let changed = false;
    for (let i = 0; i < count - 1; i++) {
      let left = labelBox(i, yOffsets[i]);
      let right = labelBox(i + 1, yOffsets[i + 1]);
      while (overlap(left.x, left.y, left.w, left.h, right.x, right.y, right.w, right.h)) {
        if (
          left.pos > style.collision.fixedStarDownwardStart &&
          left.pos < style.collision.fixedStarDownwardEnd
        ) {
          yOffsets[i + 1] += style.collision.outerVerticalStep;
        } else {
          yOffsets[i + 1] -= style.collision.outerVerticalStep;
        }
        right = labelBox(i + 1, yOffsets[i + 1]);
        left = labelBox(i, yOffsets[i]);
        changed = true;
      }
    }
    if (!changed) {
      break;
    }
  }

  return { stars: ordered, shifts, yOffsets };
}

function outerItemsKey(items: OuterRingItem[]): string {
  if (!items.length) return "0";
  const first = items[0];
  const last = items[items.length - 1];
  return [
    items.length,
    first.family,
    first.id,
    cacheNumber(pointAngle(first)),
    last.family,
    last.id,
    cacheNumber(pointAngle(last)),
  ].join(":");
}

function outerLabelCollisionBoundsKey(
  bounds: readonly OuterLabelCollisionBounds[],
): string {
  return bounds
    .map((box) =>
      [box.x, box.y, box.w, box.h].map(cacheNumber).join(",") + (box.fit ? `:${box.fit}` : "")
    )
    .join(";");
}

function getOuterRingItemLayout(
  draw: TextMeasurer,
  snapshot: ChartRenderSnapshot,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  activeOuterItems: OuterRingItem[],
  fontUi: string,
  fontSymbols: string,
  typography: ResolvedWheelTypographyMetrics,
  outerItemsChart: Chart,
  palette: ChartPalette,
  style: WheelRenderStyle,
  collisionBounds: readonly OuterLabelCollisionBounds[] = [],
): ReturnType<typeof prepareOuterRingItems> {
  const key = [
    snapshot.outerRingMode,
    outerItemsChart.options.showOuterPositions ? "outer-positions:on" : "outer-positions:off",
    outerItemsChart.options.showOuterMinutes === false ? "outer-minutes:off" : "outer-minutes:on",
    cacheNumber(typography.outerPositionSize),
    outerItemsKey(activeOuterItems),
    cachePoint(center),
    cacheNumber(asc.rotation),
    asc.projection.id,
    cacheNumber(ringset.rOuterLine),
    cacheNumber(ringset.rPosHouses),
    cacheNumber(ringset.rAntis ?? 0),
    outerPositionCircleRadii(ringset).map(cacheNumber).join(","),
    fontUi,
    fontSymbols,
    cacheNumber(typography.outerLayoutUnit),
    cacheNumber(typography.outerLabelSize),
    cacheNumber(typography.outerProjectedGlyphSize),
    Object.values(typography.secondaryRing).map(cacheNumber).join(","),
    outerLabelCollisionBoundsKey(collisionBounds),
  ].join("|");
  let snapshotCache = outerItemLayoutCache.get(snapshot);
  if (!snapshotCache) {
    snapshotCache = new Map();
    outerItemLayoutCache.set(snapshot, snapshotCache);
  }
  const cached = snapshotCache.get(key);
  if (cached) return cached;
  const layout = prepareOuterRingItems(
    draw,
    center,
    ringset.rOuterLine,
    asc,
    activeOuterItems,
    ringset.rOuterLine + typography.outerLayoutUnit * style.labels.outerRadiusOffsetScale,
    outerGlyphCenterRadius(ringset, typography.outerLayoutUnit, style),
    fontUi,
    fontSymbols,
    typography,
    outerItemsChart,
    palette,
    style,
    collisionBounds,
  );
  boundedMapSet(snapshotCache, key, layout);
  return layout;
}

function getFixedStarLayout(
  draw: TextMeasurer,
  chart: Chart,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  fontUi: string,
  typography: ResolvedWheelTypographyMetrics,
  style: WheelRenderStyle,
): ReturnType<typeof prepareFixedStars> {
  const stars = chart.fixedStars ?? [];
  const fixedStarLabelSize =
    typography.secondaryRing["secondaryRing.fixedStar.label"]
    ?? typography.outerLabelSize;
  const key = [
    stars.length,
    cachePoint(center),
    cacheNumber(asc.rotation),
    asc.projection.id,
    cacheNumber(ringset.rOuterLine),
    cacheNumber(wheelOuterAttachmentRadius(ringset)),
    cacheNumber(ringset.rPosHouses),
    fontUi,
    cacheNumber(typography.outerLayoutUnit),
    cacheNumber(fixedStarLabelSize),
  ].join("|");
  let chartCache = fixedStarLayoutCache.get(chart);
  if (!chartCache) {
    chartCache = new Map();
    fixedStarLayoutCache.set(chart, chartCache);
  }
  const cached = chartCache.get(key);
  if (cached) return cached;
  const layout = prepareFixedStars(
    draw,
    center,
    ringset.rOuterLine,
    asc,
    stars,
    ringset.rOuterLine + typography.outerLayoutUnit * style.labels.outerRadiusOffsetScale,
    fontUi,
    fixedStarLabelSize,
    style,
  );
  boundedMapSet(chartCache, key, layout);
  return layout;
}

function drawFixstarLines(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  chart: Chart,
  chartSize: number,
  fixedStarLayout: OuterLabelLayout & {stars: FixedStar[]},
  palette: ChartPalette,
  style: WheelRenderStyle,
) {
  const width = isAngloWheel(chart)
    ? style.strokes.hairline
    : mediumPenWidth(style, chartSize);
  for (let i = 0; i < fixedStarLayout.stars.length; i++) {
    const star = fixedStarLayout.stars[i];
    const p1 = polar(center, wheelOuterAttachmentRadius(ringset), pointAngle(star), asc);
    const p2 = polar(center, ringset.rOuterLine, pointAngle(star) + fixedStarLayout.shifts[i], asc);
    draw.line([p1, p2], {
      fill: style.elementColors.outerLeader,
      ...semanticLinePaint(
        style,
        "outerLeader",
        width,
        {},
        "secondaryRing.fixedStar.leader",
      ),
    });
  }
}

function fixedStarTextPlacements(
  draw: TextMeasurer, center: Pt, ringset: RingSet, asc: WheelFrame,
  fixedStarLayout: ReturnType<typeof prepareFixedStars>, fontUi: string,
  fontSize: number, outerLayoutUnit: number, style: WheelRenderStyle,
): PositionedText[] {
  const labelPaint = semanticTypographyPaint(style, "secondaryRing.fixedStar.label", {
    font: fontUi, size: fontSize, color: style.palette.textDim,
  });
  const labelRadius = ringset.rOuterLine + outerLayoutUnit * style.labels.outerRadiusOffsetScale;
  const names = outerLabelCandidates(fixedStarLayout.stars.map(star => ({label: star.name})));
  const labels: PositionedText[] = [];
  for (let i = 0; i < fixedStarLayout.stars.length; i++) {
    const star = fixedStarLayout.stars[i];
    const shift = fixedStarLayout.shifts[i];
    const label = buildFixedStarLabel(star);
    const shiftedLon = pointAngle(star) + shift;
    const pt = polar(center, labelRadius, shiftedLon, asc);
    const rad = Math.PI
      + ((asc.rotation - asc.projection.project(shiftedLon)) * Math.PI) / 180;
    const run: OuterLabelRun = {text: star.name, font: "ui", fontFamily: labelPaint.font,
      color: labelPaint.color, size: labelPaint.size, weight: labelPaint.weight,
      style: labelPaint.style, tracking: labelPaint.tracking, opacity: labelPaint.opacity,
      classId: "secondaryRing.fixedStar.label"};
    const fitted = placeOuterWordLabel(draw, [run,
      {...run, text: label.slice(star.name.length), classId: "bodies.outer.position"}],
      names.get(star.name) ?? [star.name], center, ringset.rOuterLine, rad, pt,
      fixedStarLayout.yOffsets[i], labelRadius, center[0] * 2, outerLayoutUnit, style);
    labels.push({x: fitted.x, y: fitted.y - fitted.h / 2, w: fitted.w, h: fitted.h,
      text: fitted.runs.map(part => part.text).join(""), ...labelPaint,
      fill: labelPaint.color, classId: "secondaryRing.fixedStar.label"});
  }
  return labels;
}

function drawFixstars(
  draw: CanvasDraw,
  center: Pt,
  ringset: RingSet,
  asc: WheelFrame,
  fixedStarLayout: OuterLabelLayout & {stars: FixedStar[]},
  palette: ChartPalette,
  fontUi: string,
  fontSize: number,
  outerLayoutUnit: number,
  style: WheelRenderStyle,
) {
  paintPositionedText(draw, fixedStarTextPlacements(draw, center, ringset, asc,
    fixedStarLayout, fontUi, fontSize, outerLayoutUnit, style));
}

function getActiveOuterItems(snapshot: ChartRenderSnapshot): OuterRingItem[] {
  if (snapshot.outerRingMode === "none") {
    return [];
  }
  return snapshot.outerRingItems?.[snapshot.outerRingMode] ?? [];
}

function visibleOuterItems(snapshot: ChartRenderSnapshot): OuterRingItem[] {
  const items = getActiveOuterItems(snapshot);
  if (!snapshot.comparisonChart) return items;
  return items.filter(item => item.role !== "primary");
}

const FILL_TEXTURE_CANVAS_CACHE_LIMIT = 64;
const fillTextureCanvasCache = new Map<string, HTMLCanvasElement>();

/** Materialise one coverage level as a colour tile (cached per level+colour). */
function fillTextureLevelCanvas(
  chain: FillTextureMipChain,
  levelIndex: number,
  color: string,
): HTMLCanvasElement | null {
  const key = [chain.key, levelIndex, color].join("\u0000");
  const cached = fillTextureCanvasCache.get(key);
  if (cached) {
    fillTextureCanvasCache.delete(key);
    fillTextureCanvasCache.set(key, cached);
    return cached;
  }
  const level = chain.levels[levelIndex];
  const tile = document.createElement("canvas");
  tile.width = level.side;
  tile.height = level.side;
  const tileContext = tile.getContext("2d");
  if (!tileContext) return null;
  const pixels = tileContext.createImageData(level.side, level.side);
  for (let index = 0; index < level.coverage.length; index += 1) {
    pixels.data[index * 4 + 3] = Math.round(level.coverage[index] * 255);
  }
  tileContext.putImageData(pixels, 0, 0);
  tileContext.globalCompositeOperation = "source-in";
  tileContext.fillStyle = color;
  tileContext.fillRect(0, 0, level.side, level.side);
  fillTextureCanvasCache.set(key, tile);
  while (fillTextureCanvasCache.size > FILL_TEXTURE_CANVAS_CACHE_LIMIT) {
    const oldest = fillTextureCanvasCache.keys().next().value as string | undefined;
    if (oldest == null) break;
    fillTextureCanvasCache.delete(oldest);
  }
  return tile;
}

/**
 * Build a fill texture whose tone (mean ink coverage) is the same at every
 * wheel size. The recipe's coverage mipmap is scale-free; wheel size and DPR
 * only choose a level, so resizing reuses cached tiles. Enables smoothing on
 * the caller's context, which every caller scopes with save/restore.
 */
function fillTexturePattern(
  draw: CanvasDraw,
  algorithm: Exclude<WheelAuthoringFillPattern, "none" | "solid">,
  color: string,
  cellSizePx: number,
  dotSizePx: number,
  density: number,
  angle: number,
  seed: number,
): CanvasPattern | null {
  if (typeof document === "undefined" || density <= 0 || !(cellSizePx > 0)) {
    return null;
  }
  const chain = fillTextureMipChain({
    algorithm,
    density,
    seed,
    dotRatio: Math.min(1, dotSizePx / cellSizePx),
  });
  const transform = draw.ctx.getTransform();
  const deviceScale = Math.max(1e-6, Math.hypot(transform.a, transform.b) || 1);
  const levelIndex = selectFillTextureLevelIndex(
    chain,
    cellSizePx * deviceScale,
  );
  const tile = fillTextureLevelCanvas(chain, levelIndex, color);
  if (!tile) return null;
  const pattern = draw.ctx.createPattern(tile, "repeat");
  if (!pattern) return null;
  draw.ctx.imageSmoothingEnabled = true;
  draw.ctx.imageSmoothingQuality = "high";
  if (typeof pattern.setTransform === "function" && typeof DOMMatrix !== "undefined") {
    const rotation =
      algorithm === "scanline"
        ? angle + 90
        : algorithm === "hatch" || algorithm === "crosshatch"
          ? angle
          : 0;
    pattern.setTransform(
      new DOMMatrix()
        .rotate(rotation)
        .scale(cellSizePx / chain.levels[levelIndex].cellPx),
    );
  }
  return pattern;
}

function paintFillRegion(
  draw: CanvasDraw,
  style: WheelRenderStyle,
  profile: WheelTypographyProfile,
  classId: WheelAuthoringFillClass,
  center: Pt,
  outerRadius: number,
  innerRadius = 0,
  sunAngleDegrees: number | null = null,
  mode: "material" | "texture-only" = "material",
): void {
  const paint = resolveWheelFillPaint(
    style,
    profile,
    classId,
    style.authoringTargetRadius,
  );
  const hasTexture = (
    paint.fillPattern !== "none"
    && (mode === "material" || paint.fillPattern !== "solid")
  );
  const hasMaterial = mode === "material"
    ? hasTexture || paint.backgroundEnabled || paint.gradientType !== "none"
    : hasTexture;
  const hasShadow = mode === "material" && (
    paint.shadowPattern !== "none"
    && (
      paint.shadowXpx !== 0
      || paint.shadowYpx !== 0
      || paint.shadowBlurPx !== 0
    )
  );
  if (
    (!hasMaterial && !hasShadow)
    || paint.opacity <= 0
    || outerRadius <= innerRadius
  ) {
    return;
  }
  const { ctx } = draw;
  ctx.save();
  ctx.globalAlpha = paint.opacity;
  const appendRegionPath = () => {
    ctx.moveTo(center[0] + outerRadius, center[1]);
    ctx.arc(center[0], center[1], outerRadius, 0, Math.PI * 2);
    if (innerRadius > 0) {
      ctx.moveTo(center[0] + innerRadius, center[1]);
      ctx.arc(center[0], center[1], innerRadius, 0, Math.PI * 2, true);
    }
  };
  const fillCurrentPath = () => {
    if (innerRadius > 0) ctx.fill("evenodd");
    else ctx.fill();
  };
  if (hasShadow) {
    /*
     * Cast the region's alpha mask into a clip that excludes the source
     * region. The retained fill layer therefore receives only the shadow,
     * never a dark duplicate beneath transparent materials. Patterned alpha
     * creates a genuine stippled/noisy print shadow; `solid` plus blur creates
     * the ordinary soft Canvas shadow defined by the HTML standard.
     */
    ctx.save();
    const clipExtent =
      outerRadius * 4
      + Math.abs(paint.shadowXpx)
      + Math.abs(paint.shadowYpx)
      + paint.shadowBlurPx * 4
      + 32;
    ctx.beginPath();
    ctx.rect(
      center[0] - clipExtent,
      center[1] - clipExtent,
      clipExtent * 2,
      clipExtent * 2,
    );
    appendRegionPath();
    ctx.clip("evenodd");
    ctx.beginPath();
    appendRegionPath();
    ctx.shadowColor = paint.shadowColor;
    ctx.shadowOffsetX = paint.shadowXpx;
    ctx.shadowOffsetY = paint.shadowYpx;
    ctx.shadowBlur = paint.shadowBlurPx;
    if (paint.shadowPattern === "solid") {
      ctx.fillStyle = paint.shadowColor;
      fillCurrentPath();
    } else {
      const shadowTexture = fillTexturePattern(
        draw,
        paint.shadowPattern,
        paint.shadowColor,
        paint.cellSizePx,
        paint.dotSizePx,
        paint.density,
        paint.angle,
        paint.seed,
      );
      if (shadowTexture) {
        ctx.fillStyle = shadowTexture;
        fillCurrentPath();
      }
    }
    ctx.restore();
  }
  ctx.beginPath();
  appendRegionPath();
  if (mode === "material" && paint.backgroundEnabled) {
    ctx.fillStyle = paint.backgroundColor;
    fillCurrentPath();
  }
  if (mode === "material" && paint.gradientType !== "none") {
    const directionDegrees =
      (paint.gradientDirection === "sun" ? sunAngleDegrees ?? 0 : 0)
      + paint.gradientAngle;
    const radians = directionDegrees * Math.PI / 180;
    const x = Math.cos(radians);
    const y = Math.sin(radians);
    const gradient = paint.gradientType === "linear"
      ? ctx.createLinearGradient(
          center[0] + x * outerRadius,
          center[1] + y * outerRadius,
          center[0] - x * outerRadius,
          center[1] - y * outerRadius,
        )
      : ctx.createRadialGradient(
          center[0] + x * outerRadius * 0.34,
          center[1] + y * outerRadius * 0.34,
          0,
          center[0],
          center[1],
          outerRadius * 1.15,
        );
    gradient.addColorStop(0, paint.gradientStartColor);
    gradient.addColorStop(1, paint.gradientEndColor);
    ctx.fillStyle = gradient;
    fillCurrentPath();
  }
  const paintTexture = () => {
    if (paint.fillPattern === "solid" && mode === "material") {
      ctx.fillStyle = paint.patternColor;
      fillCurrentPath();
    } else if (
      paint.fillPattern !== "none"
      && paint.fillPattern !== "solid"
    ) {
      const fillStyle = fillTexturePattern(
        draw,
        paint.fillPattern,
        paint.patternColor,
        paint.cellSizePx,
        paint.dotSizePx,
        paint.density,
        paint.angle,
        paint.seed,
      );
      if (fillStyle) {
        ctx.fillStyle = fillStyle;
        fillCurrentPath();
      }
    }
  };
  if (
    paint.textureMask === "crescent"
    && paint.fillPattern !== "none"
  ) {
    const directionDegrees =
      (paint.maskDirection === "sun" ? sunAngleDegrees ?? 0 : 0)
      + paint.maskAngle;
    const radians = directionDegrees * Math.PI / 180;
    const shift = outerRadius * 2 * paint.maskAmount / 100;
    ctx.save();
    ctx.beginPath();
    ctx.arc(center[0], center[1], outerRadius, 0, Math.PI * 2);
    if (innerRadius > 0) {
      ctx.moveTo(center[0] + innerRadius, center[1]);
      ctx.arc(center[0], center[1], innerRadius, 0, Math.PI * 2, true);
    }
    ctx.moveTo(
      center[0] + Math.cos(radians) * shift + outerRadius,
      center[1] + Math.sin(radians) * shift,
    );
    ctx.arc(
      center[0] + Math.cos(radians) * shift,
      center[1] + Math.sin(radians) * shift,
      outerRadius,
      0,
      Math.PI * 2,
    );
    ctx.clip("evenodd");
    ctx.beginPath();
    appendRegionPath();
    paintTexture();
    ctx.restore();
  } else {
    paintTexture();
  }
  ctx.restore();
}

/** Paint the zodiac's twelve true 30-degree fields from the established
 * fire/earth/air/water palette, then restore the separately authored texture.
 * The element fields replace only the shared band's colour material; they do
 * not replace its texture. */
function zodiacElementFieldFillIsActive(
  chart: Chart,
  style: WheelRenderStyle,
  profile: WheelTypographyProfile,
): boolean {
  if (!hasWheelRing(chart, "zodiac") || !chart.options.useZodiacElementFieldColors
    || mundaneHouseBand(chart)) {
    return false;
  }
  const settingsOpacity = Math.min(
    1,
    Math.max(0, chart.options.zodiacElementFieldOpacity ?? 0.2),
  );
  return settingsOpacity > 0 && resolveWheelFillPaint(
    style,
    profile,
    "fills.zodiacElementSlices",
    style.authoringTargetRadius,
  ).opacity > 0;
}

function zodiacElementTextureFillClass(
  style: WheelRenderStyle,
  profile: WheelTypographyProfile,
): WheelAuthoringFillClass {
  const fills = style.authoringOverrides.fillPaint[profile];
  const hasTexture = (
    paint: WheelAuthoringFillPaintOverride | undefined,
  ): boolean => (
    paint?.fillPattern != null
    && paint.fillPattern !== "none"
    && paint.fillPattern !== "solid"
  );
  // Element colours replace only the zodiac background. The profile's
  // canonical zodiac-band texture must remain stable when the field layer is
  // enabled; the older field-local material is only a compatibility fallback
  // for profiles that do not define a zodiac texture.
  if (hasTexture(fills?.["fills.zodiacBand"])) return "fills.zodiacBand";
  if (hasTexture(fills?.["fills.zodiacElementSlices"])) {
    return "fills.zodiacElementSlices";
  }
  return "fills.zodiacBand";
}

function paintZodiacElementSlices(
  draw: CanvasDraw,
  chart: Chart,
  style: WheelRenderStyle,
  profile: WheelTypographyProfile,
  center: Pt,
  outerRadius: number,
  innerRadius: number,
  sunAngleDegrees?: number | null,
): boolean {
  if (
    !zodiacElementFieldFillIsActive(chart, style, profile)
    || outerRadius <= innerRadius
  ) return false;
  const paint = resolveWheelFillPaint(
    style,
    profile,
    "fills.zodiacElementSlices",
    style.authoringTargetRadius,
  );
  if (paint.opacity <= 0) return false;

  const { ctx } = draw;
  const frame = referenceScaleFrame(chart, wheelFrame(chart));
  const elementColors = style.palette.elements ?? [];
  ctx.save();
  const settingsOpacity = Math.min(
    1,
    Math.max(0, chart.options.zodiacElementFieldOpacity ?? 0.2),
  );
  // Color Settings owns the global field strength; the detailed Chart Style
  // opacity remains a per-profile material multiplier.
  ctx.globalAlpha = settingsOpacity * paint.opacity;
  for (let signIndex = 0; signIndex < 12; signIndex += 1) {
    const startLongitude = signIndex * 30;
    const endLongitude = startLongitude + 30;
    const outerStart = polar(center, outerRadius, startLongitude, frame);
    const outerEnd = polar(center, outerRadius, endLongitude, frame);
    const innerEnd = polar(center, innerRadius, endLongitude, frame);
    const outerStartAngle = Math.atan2(
      outerStart[1] - center[1],
      outerStart[0] - center[0],
    );
    const outerEndAngle = Math.atan2(
      outerEnd[1] - center[1],
      outerEnd[0] - center[0],
    );
    const color = elementColors[signIndex % 4]
      ?? chart.options.signColors?.[signIndex]
      ?? style.palette.signs;

    ctx.beginPath();
    ctx.moveTo(outerStart[0], outerStart[1]);
    ctx.arc(
      center[0], center[1], outerRadius,
      outerStartAngle, outerEndAngle, true,
    );
    ctx.lineTo(innerEnd[0], innerEnd[1]);
    ctx.arc(
      center[0], center[1], innerRadius,
      outerEndAngle, outerStartAngle, false,
    );
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
  }
  ctx.restore();
  // Background opacity belongs to Color Settings. Texture opacity remains the
  // authored material opacity, so a fully opaque element field never erases a
  // paper/stipple texture. Existing zodiac-band textures need no preset
  // migration; a legacy element-field texture is used only when the profile
  // has no canonical zodiac-band texture.
  paintFillRegion(
    draw,
    style,
    profile,
    zodiacElementTextureFillClass(style, profile),
    center,
    outerRadius,
    innerRadius,
    sunAngleDegrees === undefined ? wheelFillSunAngleDegrees(chart) : sunAngleDegrees,
    "texture-only",
  );
  return true;
}

function wheelFillSunAngleDegrees(chart: Chart): number | null {
  const sun = chart.planets.find((planet) => planet.id === "sun");
  const sunPoint = sun == null
    ? null
    : polar([0, 0], 1, pointAngle(sun), drawingAngles(chart).asc);
  return sunPoint == null
    ? null
    : Math.atan2(sunPoint[1], sunPoint[0]) * 180 / Math.PI;
}

function paintCanvasBackgroundMaterial(
  draw: CanvasDraw,
  style: WheelRenderStyle,
  profile: WheelTypographyProfile,
  width: number,
  height: number,
  sunAngleDegrees: number | null,
): void {
  const paint = resolveWheelFillPaint(
    style,
    profile,
    "canvas.background",
    style.authoringTargetRadius,
  );
  if (
    (
      paint.fillPattern === "none"
      && !paint.backgroundEnabled
      && paint.gradientType === "none"
    )
    || paint.opacity <= 0
  ) {
    return;
  }
  const { ctx } = draw;
  ctx.save();
  ctx.globalAlpha = paint.opacity;
  if (paint.backgroundEnabled) {
    ctx.fillStyle = paint.backgroundColor;
    ctx.fillRect(0, 0, width, height);
  }
  if (paint.gradientType !== "none") {
    const directionDegrees =
      (paint.gradientDirection === "sun" ? sunAngleDegrees ?? 0 : 0)
      + paint.gradientAngle;
    const radians = directionDegrees * Math.PI / 180;
    const x = Math.cos(radians);
    const y = Math.sin(radians);
    const center: Pt = [width / 2, height / 2];
    const extent = Math.hypot(width, height) / 2;
    const gradient = paint.gradientType === "linear"
      ? ctx.createLinearGradient(
          center[0] + x * extent,
          center[1] + y * extent,
          center[0] - x * extent,
          center[1] - y * extent,
        )
      : ctx.createRadialGradient(
          center[0] + x * extent * 0.22,
          center[1] + y * extent * 0.22,
          0,
          center[0],
          center[1],
          extent * 1.15,
        );
    gradient.addColorStop(0, paint.gradientStartColor);
    gradient.addColorStop(1, paint.gradientEndColor);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
  }
  if (paint.fillPattern === "solid") {
    ctx.fillStyle = paint.patternColor;
    ctx.fillRect(0, 0, width, height);
  } else if (paint.fillPattern !== "none") {
    const fillStyle = fillTexturePattern(
      draw,
      paint.fillPattern,
      paint.patternColor,
      paint.cellSizePx,
      paint.dotSizePx,
      paint.density,
      paint.angle,
      paint.seed,
    );
    if (fillStyle) {
      ctx.fillStyle = fillStyle;
      ctx.fillRect(0, 0, width, height);
    }
  }
  ctx.restore();
}

function drawRetainedFillLayer(
  draw: CanvasDraw,
  chart: Chart,
  style: WheelRenderStyle,
  center: Pt,
  ringset: RingSet,
  width: number,
  height: number,
): void {
  draw.fillBackground(style.palette.background);
  const profile = wheelTypographyProfile(chart);
  const sunAngleDegrees = wheelFillSunAngleDegrees(chart);
  paintCanvasBackgroundMaterial(
    draw,
    style,
    profile,
    width,
    height,
    sunAngleDegrees,
  );
  paintFillRegion(
    draw,
    style,
    profile,
    "fills.chartField",
    center,
    ringset.rOuterMax ?? ringset.r30,
    0,
    sunAngleDegrees,
  );
  const composed = composedWheelLayout(ringset);
  if (composed) {
    for (const region of resolveWheelBandFillRegions(composed.bands)) {
      if (region.classId === "fills.zodiacBand" && zodiacElementFieldFillIsActive(chart, style, profile)) continue;
      paintFillRegion(draw, style, profile, region.classId, center, region.outer, region.inner, sunAngleDegrees);
    }
    return;
  }
  paintFillRegion(
    draw,
    style,
    profile,
    "fills.glyphField",
    center,
    ringset.rInner,
    hasWheelRing(chart, "houses") ? ringset.rHouse : ringset.rAsp,
    sunAngleDegrees,
  );
  if (hasWheelRing(chart, "houses")) {
    paintFillRegion(
      draw,
      style,
      profile,
      "fills.houseField",
      center,
      ringset.rHouse,
      ringset.rAsp,
      sunAngleDegrees,
    );
  }
  if (isAngloWheel(chart) && (hasWheelRing(chart, "cuspLabels") || hasWheelRing(chart, "cuspRuler"))) {
    paintFillRegion(
      draw,
      style,
      profile,
      "fills.cuspDegreeBand",
      center,
      isCuspBandWheel(chart) ? ringset.r30 : hasWheelRing(chart, "cuspRuler")
        ? ringset.rCuspOuter ?? ringset.rInner : ringset.rCuspLabelOuter ?? ringset.rInner,
      hasWheelRing(chart, "cuspLabels") ? ringset.rInner : ringset.rCuspLabelOuter ?? ringset.rInner,
      sunAngleDegrees,
    );
  }
  paintFillRegion(
    draw,
    style,
    profile,
    "fills.centerField",
    center,
    ringset.rAsp,
    0,
    sunAngleDegrees,
  );
  // Element colouring is the zodiac band's alternate material, not a second
  // translucent coat. The fields themselves live on the geometry canvas so
  // their zodiac-fixed sectors follow each step_fast wheel frame; omit the
  // retained shared band only while that moving material is active.
  if (!zodiacElementFieldFillIsActive(chart, style, profile)) {
    paintFillRegion(
      draw,
      style,
      profile,
      "fills.zodiacBand",
      center,
      hasWheelRing(chart, "zodiac") ? ringset.r30 : 0,
      ringset.r0,
      sunAngleDegrees,
    );
  }
  if (hasWheelRing(chart, "terms")) {
    paintFillRegion(
      draw,
      style,
      profile,
      "fills.termBand",
      center,
      ringset.rTerms,
      ringset.rTermsInner ?? ringset.rDecans,
      sunAngleDegrees,
    );
  }
  if (hasWheelRing(chart, "decans")) {
    paintFillRegion(
      draw,
      style,
      profile,
      "fills.decanBand",
      center,
      ringset.rDecans,
      ringset.rDecansInner ?? ringset.rCuspOuter ?? ringset.rInner,
      sunAngleDegrees,
    );
  }
}

/**
 * The wheel radius one paint actually uses, after the authored global scale.
 *
 * A scale is applied here — as a smaller wheel radius — and nowhere else.
 * Canonical radii are fractions of this value, authored radii project through
 * it, and typography metrics derive from it, so substituting it scales the
 * geometry and everything drawn inside it by a single factor. That is exactly
 * what a scale gesture means, and exactly what a boundary drag must not do.
 *
 * The alternative, rescaling the solved geometry afterwards, fights the solver:
 * its walls and floors are expressed against the unscaled radius, so scaled
 * output would sit outside the interval the drag was clamped to. Substituting
 * the radius instead keeps one consistent world, and it is already proven at
 * every size — a scale is indistinguishable from the same wheel in a smaller
 * pane, which the ring units are unit-correct for.
 *
 * The centre is deliberately not scaled: the wheel shrinks about the middle of
 * the pane rather than towards a corner.
 */
function scaledWheelRadius(
  style: WheelRenderStyle,
  profile: WheelTypographyProfile,
  chartSize: number,
): number {
  return chartSize / 2 * resolveWheelScale(style, profile);
}

function outerModeGlyphSize(
  mode: ChartRenderSnapshot["outerRingMode"],
  typography: ResolvedWheelTypographyMetrics,
): number | null {
  if (!isOuterGlyphFamily(mode)) return null;
  const classId = resolveWheelSecondaryRingClassIds(mode)?.glyph;
  return (classId ? typography.secondaryRing[classId] : undefined)
    ?? typography.outerProjectedGlyphSize;
}

/**
 * Bounded radial paint budget for the current outer family. It reads
 * semantic mode/style state rather than moving chart objects, and a
 * original bare Morinus wheel uses the same comfortable rim footprint as
 * Traditional, while keeping its own internal geometry.
 */
export function resolveChartOuterPaintEnvelopeScale(
  snapshot: ChartRenderSnapshot,
  sourceStyle: WheelRenderStyle,
): number {
  return resolveChartOuterPaintEnvelope(snapshot, sourceStyle).targetScale;
}

/**
 * A position readout is one printed value, so its sign takes the positions
 * colour with its degree and minute. Explicit zodiac element colouring is a
 * deliberate instruction and still wins. signColors alone cannot distinguish
 * the two: the daemon fills it with clrsigns repeated twelve times when
 * element colours are off.
 */
function positionSignFill(chart: Chart, palette: Pick<ChartPalette, "positions" | "signs">, signIndex: number | null | undefined): string {
  return chart.options.useZodiacElementColors && signIndex != null
    ? chart.options.signColors?.[signIndex] ?? palette.signs
    : palette.positions;
}

/** Chart facts for the Vintage magazine port; it paints no layout of its own. */
function vintageWheelInput(chart: Chart, center: Pt, radius: number, asc: WheelFrame, style: WheelRenderStyle): VintageWheelInput {
  const planets = planetById(chart);
  const palette = style.palette as ChartPalette;
  const fontUi = style.typography.families.ui;
  const bodies = bodyKeys(chart).map(key => {
    const angle = bodyLongitude(chart, planets, key) ?? NaN;
    const degMin = bodyDegMin(chart, planets, key);
    const motion = key.startsWith("__") ? undefined : planets.get(key as PlanetId)?.motion;
    return {
      key, angle,
      glyph: bodyGlyph(chart, planets, key),
      glyphIsText: bodyGlyphFont(chart, key, style.typography.families.bodySymbols, fontUi) === fontUi,
      color: bodyColor(chart, planets, key, palette),
      ...(degMin ? {degText: degMin[0], minText: degMin[1]} : {}),
      signGlyph: Number.isFinite(angle) ? positionSignGlyph(chart, angle, signGlyph) : "",
      signColor: positionSignFill(chart, palette, Number.isFinite(angle) ? positionSignIndex(chart, angle) : null),
      ...(motion ? {motion} : {}),
    };
  }).filter(body => Number.isFinite(body.angle));
  const cuspDegMin = chart.houses.cuspDegMin ?? [];
  return {
    center, radius, frame: asc,
    cusps: drawingCusps(chart).map((angle, index) => ({
      angle,
      ...(cuspDegMin[index] ? {caption: {...cuspDegMin[index], signGlyph: positionSignGlyph(chart, angle, signGlyph),
        signColor: positionSignFill(chart, palette, positionSignIndex(chart, angle))}} : {}),
    })),
    angles: drawingAngles(chart),
    bodies,
    showHouses: Boolean(hasWheelRing(chart, "houses")),
    showCaptions: Boolean(hasWheelRing(chart, "cuspLabels")),
    showBodies: Boolean(hasWheelRing(chart, "bodies")),
    showPositions: Boolean(chart.options.showPositions),
    showMinutes: showChartPositionMinutes(chart),
    showArrowheads: chart.options.showAngleArrowheads !== false,
    fonts: {text: fontUi, symbols: style.typography.families.bodySymbols},
    colors: {background: palette.background, circles: palette.frame, houses: palette.houses,
      angles: palette.angles, positions: palette.positions, houseNumbers: palette.positions},
    classes: vintageClassOverrides(style),
  };
}

/**
 * Chart Style edits for the Vintage wheel come from its own `vintage` scope,
 * in the mock-up's 400-unit frame. Shared and Cusp-wheel edits never reach
 * it, so every theme keeps the approved mock-up until the wheel is edited.
 */
function vintageClassOverrides(style: WheelRenderStyle): VintageClassOverrides | undefined {
  const source = style.authoringOverrides.vintage;
  if (!source) return undefined;
  const text: Partial<Record<VintageTextClass, VintageTextOverride>> = {};
  for (const classId of Object.keys(VINTAGE_TEXT_CLASSES) as VintageTextClass[]) {
    const edit = source.typography[classId];
    if (!edit) continue;
    const weight = edit.fontWeight ?? edit.fontRef?.weight;
    const fontStyle = edit.fontStyle ?? (edit.fontRef?.style?.trim().toLowerCase() === "italic" ? "italic" : undefined);
    text[classId] = {
      ...(edit.fontRef?.cssFamily?.trim() ? {font: edit.fontRef.cssFamily.trim()} : {}),
      ...(edit.fontSizePx != null ? {size: edit.fontSizePx} : {}),
      ...(weight != null ? {weight} : {}),
      ...(fontStyle ? {style: fontStyle} : {}),
      ...(edit.trackingPx != null ? {tracking: edit.trackingPx} : {}),
      ...(edit.color?.trim() ? {color: edit.color.trim()} : {}),
      ...(edit.opacity != null ? {opacity: edit.opacity} : {}),
    };
  }
  const line: Partial<Record<VintageLineClass, VintageLineOverride>> = {};
  for (const classId of Object.keys(VINTAGE_LINE_CLASSES) as VintageLineClass[]) {
    const edit = source.linePaint[classId];
    if (!edit) continue;
    line[classId] = {
      ...(edit.strokeWidthPx != null ? {width: edit.strokeWidthPx} : {}),
      ...(edit.strokeStyle && edit.strokeStyle !== "renderer" ? {pattern: edit.strokeStyle} : {}),
      ...(edit.dashOnPx != null ? {dashOn: edit.dashOnPx} : {}),
      ...(edit.dashOffPx != null ? {dashOff: edit.dashOffPx} : {}),
      ...(edit.lineCap ? {lineCap: edit.lineCap} : {}),
      ...(edit.color?.trim() ? {color: edit.color.trim()} : {}),
      ...(edit.opacity != null ? {opacity: edit.opacity} : {}),
      ...(edit.arrowSize != null ? {arrowSize: edit.arrowSize / 100} : {}),
    };
  }
  return {text, line};
}

function vintageAspects(chart: Chart, aspects: readonly ChartAspect[], palette: ChartPalette, style: WheelRenderStyle): VintageAspect[] {
  const planets = planetById(chart);
  return aspects.flatMap(aspect => {
    const angle1 = aspectEndpointLongitude(chart, planets, aspect.p1);
    const angle2 = aspectEndpointLongitude(chart, planets, aspect.p2);
    if (angle1 == null || angle2 == null) return [];
    const maxOrb = Number(aspect.maxOrb ?? 0);
    const orbRatio = chart.options.aspectThicknessMode && maxOrb > 0
      ? Math.min(Math.max(Number(aspect.orb ?? 0) / maxOrb, 0), 1) : undefined;
    return [{angle1, angle2, type: aspect.type, color: palette.aspects[aspect.type] ?? palette.frame,
      ...(orbRatio == null ? {} : {orbRatio}),
      opacity: aspectLineStyle(chart, palette, aspect, style).opacity ?? 1}];
  });
}

function vintageMeasureFrom(measurer: TextMeasurer): VintageMeasure {
  return (text, font, size, weight, fontStyle = "normal") => {
    const opts = {font, size, weight, style: fontStyle, baseline: "alphabetic" as const};
    const bounds = measurer.textbounds?.(text, opts);
    if (bounds && [bounds.x, bounds.y, bounds.w, bounds.h].every(Number.isFinite)) {
      return {left: -bounds.x, right: bounds.x + bounds.w, ascent: -bounds.y, descent: bounds.y + bounds.h};
    }
    const [w, h] = measurer.textsize(text, opts);
    return {left: 0, right: w, ascent: h * 0.8, descent: h * 0.2};
  };
}

/**
 * Vintage hit targets keep their semantic payloads and take the port's
 * geometry. With Chart Style targets requested, every painted class
 * occurrence is emitted from the same layout, replacing the ordinary
 * renderer's targets, which describe a wheel that is not painted. The three
 * circles are scene rings (`vintageCircles`), not hit regions.
 */
function applyVintageHitGeometry(
  regions: ChartHitRegion[], chart: Chart, layout: VintageWheelLayout, input: VintageWheelInput,
  includeStyleTargets: boolean,
) {
  const planets = planetById(chart);
  const bodyKey = (region: ChartHitRegion): string | null =>
    region.kind === "planet" ? region.planetId
      : ["fortune", "vertex", "syzygy", "eclipse"].includes(region.kind) ? `__${region.kind}` : null;
  const bodies = new Map(layout.bodies.map(body => [body.key, body]));
  const hub = (angle: number) => polar(input.center, VINTAGE_MAGAZINE.radius.hub * layout.scale, angle, input.frame);
  const aspectChords: Array<{p1: string; p2: string; start: Pt; end: Pt}> = [];
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const region = regions[index];
    const primary = !("chartRole" in region) || region.chartRole !== "outer";
    const key = primary ? bodyKey(region) : null;
    if (key) {
      const body = bodies.get(key);
      if (!body) { regions.splice(index, 1); continue; }
      const glyph = body.glyph;
      regions[index] = {...region, x: glyph.anchor[0], y: glyph.anchor[1], r: Math.max(glyph.w, glyph.h) / 2,
        left: glyph.x, top: glyph.y, width: glyph.w, height: glyph.h,
        leaderSegments: [...body.ticks, ...(body.leader ? [body.leader] : [])]} as ChartHitRegion;
    } else if (region.kind === "house") {
      const number = layout.houseNumbers.find(item => item.houseIndex === region.houseIndex);
      if (number) regions[index] = {...region, x: number.text.anchor[0], y: number.text.anchor[1]};
    } else if (region.kind === "cusp" && primary) {
      const cusp = layout.cuspLines.find(item => item.houseIndex === region.houseIndex);
      if (!cusp) { regions.splice(index, 1); continue; }
      regions[index] = {...region, x: cusp.end[0], y: cusp.end[1], x1: cusp.start[0], y1: cusp.start[1], x2: cusp.end[0], y2: cusp.end[1]};
    } else if (region.kind === "angle" && primary) {
      const ray = layout.angleRays.find(item => item.angleId === region.angleId);
      if (!ray) { regions.splice(index, 1); continue; }
      // The port paints a plain ray, so the target is its line, not a label box.
      const line = {...region, shape: "line" as const, x: ray.end[0], y: ray.end[1],
        x1: ray.start[0], y1: ray.start[1], x2: ray.end[0], y2: ray.end[1]};
      delete line.left; delete line.top; delete line.width; delete line.height;
      regions[index] = line;
    } else if (region.kind === "aspect" && region.scope !== "interchart") {
      const a1 = aspectEndpointLongitude(chart, planets, region.p1);
      const a2 = aspectEndpointLongitude(chart, planets, region.p2);
      if (region.shape === "glyph" || a1 == null || a2 == null) { regions.splice(index, 1); continue; }
      const [start, end] = [hub(a1), hub(a2)];
      regions[index] = {...region, x: (start[0] + end[0]) / 2, y: (start[1] + end[1]) / 2,
        x1: start[0], y1: start[1], x2: end[0], y2: end[1]};
      aspectChords.push({p1: region.p1, p2: region.p2, start, end});
    } else if (region.kind === "style_target" && region.classId.startsWith("secondaryRing.")) {
      // Secondary rings keep the ordinary renderer and its targets.
    } else if (["style_target", "midband_empty", "sign", "term", "decan", "subdivision"].includes(region.kind)) {
      regions.splice(index, 1);
    }
  }
  if (!includeStyleTargets) return;
  const tolerance = Math.max(4, input.radius * 0.008);
  const pushText = (text: VintageWheelLayout["captions"][number]) => {
    for (const span of text.spans) {
      pushStyleTextTarget(regions, span.classId, `vintage:${text.itemId}:${span.classId.split(".").at(-1)}`,
        {x: span.x, y: text.y, w: span.w, h: text.h}, {colorValue: text.parts[0]?.spec.color});
    }
  };
  for (const cusp of layout.cuspLines) {
    pushStyleLineTarget(regions, "houses.inner.cusp", `vintage:house:${cusp.houseIndex}:cusp`,
      cusp.start, cusp.end, tolerance, `house:${cusp.houseIndex}:cusp`);
  }
  for (const ray of layout.angleRays) {
    pushStyleLineTarget(regions, "angles.inner.ray", `vintage:angle:${ray.angleId}:ray`, ray.start, ray.end, tolerance);
    if (ray.arrow) {
      pushStyleLineTarget(regions, "angles.inner.arrowhead", `vintage:angle:${ray.angleId}:arrowhead:0`,
        ray.arrow[0], ray.arrow[1], tolerance, `angle:${ray.angleId}:arrowhead`);
      pushStyleLineTarget(regions, "angles.inner.arrowhead", `vintage:angle:${ray.angleId}:arrowhead:1`,
        ray.arrow[2], ray.arrow[1], tolerance, `angle:${ray.angleId}:arrowhead`);
    }
  }
  for (const number of layout.houseNumbers) pushText(number.text);
  for (const caption of layout.captions) pushText(caption);
  aspectChords.forEach((chord, index) => pushStyleLineTarget(regions, "aspects.primary.line",
    `vintage:aspect:${index}:${chord.p1}:${chord.p2}`, chord.start, chord.end, tolerance));
  for (const body of layout.bodies) {
    [...body.ticks, ...(body.leader ? [body.leader] : [])].forEach((segment, index) => pushStyleLineTarget(regions,
      "bodies.inner.leader", `vintage:body:${body.key}:leader:${index}`, segment.start, segment.end, tolerance,
      `body:${body.key}:leader`));
    for (const text of [body.glyph, ...body.texts]) pushText(text);
  }
}

/**
 * The Classic or Hamburg bi-wheel style for this snapshot, or null when the
 * ordinary renderer paints it: the Standard style, a singleton, a tri- or
 * quad-wheel, or an ascensional scene.
 */
function activeBiwheelStyle(snapshot: ChartRenderSnapshot): Exclude<BiwheelStyleId, "standard"> | null {
  const chart = snapshot.primaryChart;
  const style = normalizeBiwheelStyle(chart.options.biwheelStyle);
  if (style === "standard" || !snapshot.comparisonChart || (snapshot.rings?.length ?? 0) > 0) return null;
  return chart.coordinateFrame ? null : style;
}

/** The radix alone, as its singleton wheel paints it: Classic borrows that
 * wheel's frame so switching between the two keeps one diameter. */
const BIWHEEL_SINGLETONS = new WeakMap<ChartRenderSnapshot, ChartRenderSnapshot>();
function biwheelSingleton(snapshot: ChartRenderSnapshot): ChartRenderSnapshot {
  const cached = BIWHEEL_SINGLETONS.get(snapshot);
  if (cached) return cached;
  const singleton: ChartRenderSnapshot = {...snapshot, comparisonChart: null, outerRingMode: "none", outerRingItems: {}};
  BIWHEEL_SINGLETONS.set(snapshot, singleton);
  return singleton;
}

function biwheelLinePaint(color: string, paint: ReturnType<typeof semanticLinePaint>): BiwheelLinePaint {
  return {color: paint.outline ?? color, width: paint.width ?? 1, dash: paint.dash, opacity: paint.opacity ?? 1,
    ...(paint.lineCap ? {lineCap: paint.lineCap} : {})};
}

/**
 * Classic's rim (the singleton wheel's, so both have one diameter) and the
 * cusp wheel's line and text paints. Base widths and token choices are fixed,
 * whatever geometry the singleton uses; Chart Style role edits still apply.
 */
function biwheelClassicFrame(snapshot: ChartRenderSnapshot, style: WheelRenderStyle, maxRadius: number): BiwheelClassicFrame {
  const rings = resolveWheelRingSet(style, wheelGeometryInputForSnapshot(biwheelSingleton(snapshot), maxRadius));
  const palette = style.palette as ChartPalette;
  const colors = style.elementColors;
  const hairline = style.strokes.hairline;
  const structural = style.strokes.angloStructural;
  const textColor = (classId: WheelAuthoringTypographyClass, color: string) =>
    semanticTypographyPaint(style, classId, {font: style.typography.families.ui, size: 10, color}).color;
  return {
    rim: rings.r30,
    cuspTickScale: style.geometry.anglo.houseCuspTickScale,
    lines: {
      rim: biwheelLinePaint(colors.zodiacOuterRing, semanticLinePaint(style, "zodiacOuterRing", hairline)),
      cuspInner: biwheelLinePaint(colors.innerBoundaryRing, semanticLinePaint(style, "innerBoundaryRing", hairline)),
      bandSplit: biwheelLinePaint(colors.innerBoundaryRing, semanticLinePaint(style, "innerBoundaryRing", hairline)),
      hubOuter: biwheelLinePaint(colors.angloHouseBoundaryRing, semanticLinePaint(style, "houseBoundaryRing", hairline)),
      hubInner: biwheelLinePaint(colors.angloBaseRing, semanticLinePaint(style, "baseRing", hairline)),
      houseCusp: biwheelLinePaint(colors.houseCusp, semanticLinePaint(style, "houseCusp", hairline, {}, "houses.inner.cusp")),
      axis: biwheelLinePaint(colors.angleRay, semanticLinePaint(style, "angle", structural)),
      cuspTick: biwheelLinePaint(palette.angles,
        semanticLinePaint(style, "subdivision", structural, {}, "zodiac.tick.angloHouseCusp")),
      bodyTick: biwheelLinePaint(colors.angloBodyLeader, semanticLinePaint(style, "bodyLeader", structural)),
    },
    text: {
      houseNumber: textColor("houses.inner.label", colors.angloHouseLabel),
      cuspPosition: textColor("houses.inner.position.degree", palette.positions),
      natalPosition: textColor("bodies.inner.position.degree", palette.positions),
      transitPosition: textColor("bodies.outer.position", palette.positions),
    },
  };
}

const BIWHEEL_ANGLE_LABELS: Record<BiwheelAngleId, string> = { asc: "Asc", dsc: "Dsc", mc: "MC", ic: "IC" };

function biwheelAnglePositions(chart: Chart, palette: ChartPalette) {
  if (chart.options.timeUnknown || fixedZodiacWheel(chart)) return [];
  const angles = drawingAngles(chart);
  return (["asc", "dsc", "mc", "ic"] as const).flatMap(angleId => {
    const lon = angles[angleId];
    if (!Number.isFinite(lon)) return [];
    const degMin = angleId === "asc" || angleId === "dsc" ? chart.angles.ascDegMin : chart.angles.mcDegMin;
    return [{angleId, lon, label: BIWHEEL_ANGLE_LABELS[angleId], degText: degMin?.degText, minText: degMin?.minText,
      signGlyph: positionSignGlyph(chart, lon, signGlyph), signColor: positionSignFill(chart, palette, positionSignIndex(chart, lon))}];
  });
}

function biwheelBodies(chart: Chart, role: "primary" | "outer", style: WheelRenderStyle, compositionChart: Chart): BiwheelBody[] {
  // Ring membership is the framework (primary) chart's wheel, as for the
  // ordinary renderer's drawPlanets: the comparison payload's own composition
  // is not the wheel on screen (presets and themes rewrite only the primary's).
  if (!hasWheelRing(compositionChart, role === "outer" ? "outerBodies" : "bodies")) return [];
  const palette = style.palette as ChartPalette;
  const planets = planetById(chart);
  const fontUi = style.typography.families.ui;
  const bodies: BiwheelBody[] = bodyKeys(chart).flatMap(key => {
    const lon = bodyLongitude(chart, planets, key);
    if (lon == null) return [];
    const degMin = bodyDegMin(chart, planets, key);
    return [{role, key, lon, glyph: bodyGlyph(chart, planets, key),
      glyphIsText: bodyGlyphFont(chart, key, style.typography.families.bodySymbols, fontUi) === fontUi,
      color: bodyColor(chart, planets, key, palette), degText: degMin?.[0], minText: degMin?.[1],
      signGlyph: positionSignGlyph(chart, lon, signGlyph), signColor: positionSignFill(chart, palette, positionSignIndex(chart, lon)),
      retro: !key.startsWith("__") && planets.get(key as PlanetId)?.motion === "R"}];
  });
  // Angles are always text.
  for (const angle of biwheelAnglePositions(chart, palette)) {
    bodies.push({role, key: `__${angle.angleId}`, angleId: angle.angleId, lon: angle.lon, glyph: angle.label, glyphIsText: true,
      color: palette.angles, degText: angle.degText, minText: angle.minText, signGlyph: angle.signGlyph, signColor: angle.signColor, retro: false});
  }
  return bodies;
}

/**
 * The outer chart's outer-ring items, exactly the set the Standard bi-wheel
 * draws (visibleOuterItems), as members of the transit band: asteroids by
 * the daemon's short wheelLabel ("Max."), Lots by the Standard ring's own
 * shortest unique name, positions from the
 * payload. Antiscia, contra-antiscia and dodecatemoria are left out: in the
 * transit band they would repeat the transit planets' own glyphs (pending Max).
 */
function biwheelRingBodies(snapshot: ChartRenderSnapshot, comparison: Chart, style: WheelRenderStyle): BiwheelBody[] {
  const items = visibleOuterItems(snapshot).filter(item => !PROJECTED_GLYPH_FAMILIES.has(item.family)
    && Number.isFinite(pointAngle(item)));
  if (!items.length) return [];
  const palette = style.palette as ChartPalette;
  const names = outerLabelCandidates(items.filter(canAbbreviateOuterName)
    .map(item => ({label: outerWordName(item), shortLabel: item.shortLabel})));
  return items.map(item => {
    const lon = pointAngle(item);
    const segments = item.segments ?? [];
    const glyph = segments.length === 1 && segments[0].kind !== "text" ? segments[0] : undefined;
    const name = outerWordName(item);
    const choices = names.get(name) ?? [name];
    const text = glyph?.text ?? item.wheelLabel ?? choices.reduce((best, choice) => choice.length < best.length ? choice : best, choices[0] ?? name);
    const segment = glyph ?? segments[0];
    const base = segment ? outerSegmentColor(segment, comparison, palette) : palette.textDim;
    const classId = outerRingRunClassId(item, segment);
    const color = classId
      ? semanticTypographyPaint(style, classId, {font: style.typography.families.ui, size: 10, color: base}).color : base;
    return {role: "outer" as const, key: `ring:${item.family}:${item.id}`, lon, glyph: text, glyphIsText: !glyph, color,
      degText: item.degText, minText: item.minText, signGlyph: positionSignGlyph(comparison, lon, signGlyph),
      signColor: positionSignFill(comparison, palette, positionSignIndex(comparison, lon)), retro: item.motion === "R", ring: true};
  });
}

function biwheelInput(snapshot: ChartRenderSnapshot, center: Pt, frameRadius: number, asc: WheelFrame, style: WheelRenderStyle): BiwheelInput {
  const chart = snapshot.primaryChart;
  const comparison = snapshot.comparisonChart ?? chart;
  const palette = style.palette as ChartPalette;
  const rulerColor = (seId: number, kind: "term" | "decan") => subdivisionGlyphColor(style, kind,
    chart.planets.find(p => p.seId === seId)?.color ?? palette.planets[seId] ?? palette.peregrin,
    chart.options.usePlanetColorsForSubdivisions !== false);
  const cuspDegMin = chart.houses.cuspDegMin ?? [];
  const cusps = hasWheelRing(chart, "houses") && !chart.options.timeUnknown && !fixedZodiacWheel(chart)
    ? drawingCusps(chart).map((lon, index) => ({houseIndex: index + 1, lon, degText: cuspDegMin[index]?.degText,
        minText: cuspDegMin[index]?.minText, signGlyph: positionSignGlyph(chart, lon, signGlyph),
        signColor: positionSignFill(chart, palette, positionSignIndex(chart, lon))})).filter(cusp => Number.isFinite(cusp.lon))
    : [];
  const terms = hasWheelRing(chart, "terms") && chart.options.terms?.length
    ? chart.options.terms.flatMap((sign, signIndex) => sign.map(segment => ({
        boundaryLon: segment.boundaryLon ?? signIndex * 30 + segment.size,
        rulerLon: segment.rulerLon ?? signIndex * 30 + segment.size / 2,
        glyph: segment.rulerGlyph ?? "", color: rulerColor(segment.rulerSeId, "term")})))
    : null;
  const decans = hasWheelRing(chart, "decans") && chart.options.decans?.length
    ? chart.options.decans.flatMap(decan => (decan.rulers ?? []).map(ruler => ({
        rulerLon: ruler.rulerLon, glyph: ruler.rulerGlyph, color: rulerColor(ruler.rulerSeId, "decan")})))
    : null;
  return {
    center, frameRadius, frame: asc,
    natal: biwheelBodies(chart, "primary", style, chart),
    transit: [...biwheelBodies(comparison, "outer", style, chart), ...biwheelRingBodies(snapshot, comparison, style)],
    axes: biwheelAnglePositions(chart, palette),
    cusps,
    signs: Array.from({length: 12}, (_, index) => ({glyph: signGlyph(index, chart.options.signVariant),
      color: chart.options.signColors?.[index] ?? palette.signs})),
    terms, decans,
    showPositions: chart.options.showPositions !== false,
    showMinutes: showChartPositionMinutes(chart),
    showOuterPositions: chart.options.showOuterPositions !== false,
    showOuterMinutes: chart.options.showOuterMinutes !== false,
    fonts: {ui: style.typography.families.ui, symbols: style.typography.families.bodySymbols},
    colors: {frame: palette.frame, houses: palette.houses, positions: palette.positions, houseNums: palette.houseNums,
      angles: palette.angles, background: palette.background},
  };
}

/** One retained layout: the geometry layer, the dynamic layer and the hit
 * regions of a frame read the same layout instead of solving it three times. */
let biwheelLayoutCache: {key: string; snapshot: ChartRenderSnapshot; input: BiwheelInput; layout: BiwheelLayout} | null = null;

function resolveBiwheelScene(
  snapshot: ChartRenderSnapshot, biwheelStyle: Exclude<BiwheelStyleId, "standard">, sourceStyle: WheelRenderStyle,
  style: WheelRenderStyle, center: Pt, chartSize: number, maxRadius: number, asc: WheelFrame, measure: BiwheelMeasure,
): {input: BiwheelInput; layout: BiwheelLayout} {
  const {design, params, revision} = resolveBiwheelDesign(biwheelStyle);
  // The bi-wheel paints inside the footprint the chart's outer envelope reserves.
  const frameRadius = resolveChartOuterPaintEnvelope(snapshot, sourceStyle).paintRadiusScale * chartSize / 2;
  const key = [design, revision, wheelStyleRevisionKey(style), cachePoint(center), cacheNumber(frameRadius), cacheNumber(chartSize)].join("|");
  if (biwheelLayoutCache && biwheelLayoutCache.snapshot === snapshot && biwheelLayoutCache.key === key) return biwheelLayoutCache;
  const input = {...biwheelInput(snapshot, center, frameRadius, asc, style),
    ...(design === "classic" ? {classic: biwheelClassicFrame(snapshot, style, maxRadius)} : {})};
  const layout = layoutBiwheel(input, design, params, measure);
  biwheelLayoutCache = {key, snapshot, input, layout};
  return biwheelLayoutCache;
}

/**
 * Classic / Hamburg hit targets keep their semantic payloads and take the
 * bi-wheel layout's geometry (outer-ring items take their transit-band
 * glyph); targets of rings it does not paint (signs, terms, aspects, Chart
 * Style targets) are removed.
 */
function applyBiwheelHitGeometry(regions: ChartHitRegion[], layout: BiwheelLayout) {
  const bodies = new Map(layout.bodies.map(body => [`${body.role}:${body.key}`, body]));
  const boxRegion = (region: ChartHitRegion, anchor: Pt, box: {x: number; y: number; w: number; h: number}) =>
    ({...region, x: anchor[0], y: anchor[1], r: Math.max(box.w, box.h) / 2,
      left: box.x, top: box.y, width: box.w, height: box.h}) as ChartHitRegion;
  for (let index = regions.length - 1; index >= 0; index -= 1) {
    const region = regions[index];
    const role = "chartRole" in region && region.chartRole === "outer" ? "outer" : "primary";
    const bodyKey = region.kind === "planet" ? region.planetId
      : ["fortune", "vertex", "syzygy", "eclipse"].includes(region.kind) ? `__${region.kind}`
      : region.kind === "angle" ? `__${region.angleId}`
      : region.kind === "secondary_ring" ? `ring:${region.family}:${region.itemId}` : null;
    const body = bodyKey ? bodies.get(`${role}:${bodyKey}`) : undefined;
    if (body) {
      const target = boxRegion(region, body.anchor, body.box) as ChartHitRegion & {leaderSegments?: unknown; shape?: unknown; leader?: unknown};
      if (region.kind === "angle") delete target.shape;
      else if (region.kind === "secondary_ring") target.leader = {start: body.leader[0].start, end: body.leader[body.leader.length - 1].end};
      else target.leaderSegments = body.leader;
      regions[index] = target;
    } else if (region.kind === "angle" && role === "primary") {
      // Hamburg names the natal angles at their heavy axes.
      const axis = layout.axes.find(item => item.angleId === region.angleId);
      if (!axis) { regions.splice(index, 1); continue; }
      regions[index] = axis.label
        ? boxRegion({...region, shape: undefined} as ChartHitRegion, [axis.label.x + axis.label.w / 2, axis.label.y + axis.label.h / 2], axis.label)
        : {...region, shape: "line", x: axis.end[0], y: axis.end[1], x1: axis.start[0], y1: axis.start[1], x2: axis.end[0], y2: axis.end[1]};
    } else if (region.kind === "house" && role === "primary") {
      const number = layout.houseNumbers.find(item => item.houseIndex === region.houseIndex);
      if (number) regions[index] = {...region, x: number.anchor[0], y: number.anchor[1]};
      else regions.splice(index, 1);
    } else if (region.kind === "cusp" && role === "primary") {
      const cusp = layout.cusps.find(item => item.houseIndex === region.houseIndex);
      if (!cusp) { regions.splice(index, 1); continue; }
      regions[index] = {...region, x: cusp.end[0], y: cusp.end[1], x1: cusp.start[0], y1: cusp.start[1], x2: cusp.end[0], y2: cusp.end[1]};
    } else if (region.kind === "style_target" || bodyKey || ["house", "cusp", "aspect", "midband_empty", "sign", "term",
      "decan", "subdivision", "secondary_ring", "drishti", "declination"].includes(region.kind)) {
      regions.splice(index, 1);
    }
  }
}

export type ChartOuterPaintEnvelope = Readonly<{
  targetScale: number;
  paintRadiusScale: number;
  avoidTitlebar: boolean;
  /** The wheel's rim (zodiac outer edge) per unit of half chart side, wheel scale included. */
  rimRadiusScale: number;
}>;

export function resolveChartOuterPaintEnvelope(
  snapshot: ChartRenderSnapshot,
  sourceStyle: WheelRenderStyle,
): ChartOuterPaintEnvelope {
  // Classic takes the singleton wheel's footprint: one diameter for both.
  if (activeBiwheelStyle(snapshot) === "classic") return resolveChartOuterPaintEnvelope(biwheelSingleton(snapshot), sourceStyle);
  const chart = snapshot.primaryChart;
  const profile = wheelTypographyProfile(chart);
  const referenceRadius = Number.isFinite(sourceStyle.authoringOverrides.referenceRadius)
    && sourceStyle.authoringOverrides.referenceRadius > 0
    ? sourceStyle.authoringOverrides.referenceRadius
    : 400;
  const hasComparison = Boolean(snapshot.comparisonChart);
  const hasOuterRing = hasComparison || snapshot.outerRingMode !== "none";
  const style = projectWheelAuthoringStyle(sourceStyle, referenceRadius, profile);
  const restrainedAngloComparison = usesRestrainedAngloComparison(snapshot, chart);
  const ringset = resolveWheelRingSet(style, wheelGeometryInputForSnapshot(snapshot, referenceRadius));
  const rimRadiusScale = wheelOuterAttachmentRadius(ringset) * resolveWheelScale(sourceStyle, profile) / referenceRadius;
  const standardMorinus = style.presentation !== "traditional-morinus"
    && (profile === "classic" || profile === "compact");
  if (!hasOuterRing && !standardMorinus && style.presentation !== "traditional-morinus"
    && !wheelOpenCuspLabelBand(ringset)) {
    return Object.freeze({targetScale: 1, paintRadiusScale: 1, avoidTitlebar: false, rimRadiusScale});
  }
  const typography = resolveWheelTypographyMetrics(style, profile, referenceRadius, wheelGeometryInputForSnapshot(snapshot, referenceRadius));
  let outerPaintRadius = Math.max(
    wheelOuterAttachmentRadius(ringset),
    ringset.rOuterLine,
    ringset.rAntis,
    ringset.rOuterMax ?? 0,
    ringset.rOuterASCMC ?? 0,
    ringset.rOuterArrow ?? 0,
  );

  if (hasComparison) {
    const bodyGlyphSize = restrainedAngloComparison
      ? Math.max(typography.bodySize, typography.outerSize)
      : typography.outerSize;
    outerPaintRadius = Math.max(
      outerPaintRadius,
      outerGlyphLane(ringset, bodyGlyphSize, typography, style).outerRadius,
    );
    if (snapshot.document?.compoundKind === "synastry") {
      // Reserve a complete outer readout beyond the glyph lane even when
      // positions/minutes are hidden. Stepping and toggles keep one frame.
      outerPaintRadius = Math.max(outerPaintRadius,
        outerGlyphCenterRadius(ringset, typography.outerLayoutUnit, style)
          + bodyGlyphSize / 2 + typography.outerPositionSize * 4
          + Math.max(style.collision.labelLayerGap, typography.outerPositionSize / 3) + 3);
    }
    if (snapshot.comparisonChart && ringset.rOuterASCMC != null) {
      outerPaintRadius = Math.max(
        outerPaintRadius,
        ringset.rOuterASCMC + typography.outerAngleLabelSize / 2,
      );
    }
    if (ringset.rOuterHouseName != null) {
      outerPaintRadius = Math.max(
        outerPaintRadius,
        ringset.rOuterHouseName + typography.outerHouseLabelSize / 2,
      );
    }
  }

  const modeGlyphSize = outerModeGlyphSize(snapshot.outerRingMode, typography);
  if (modeGlyphSize != null) {
    outerPaintRadius = Math.max(
      outerPaintRadius,
      outerGlyphLane(ringset, modeGlyphSize, typography, style).outerRadius,
    );
    if (snapshot.outerRingMode === "parallel_transits" && ringset.rOuterRetr != null) {
      const motionSize = typography.secondaryRing["secondaryRing.parallelTransit.motion"]
        ?? typography.outerMotionSize;
      outerPaintRadius = Math.max(
        outerPaintRadius,
        ringset.rOuterRetr + motionSize / 2,
      );
    }
  }

  // This is a style/viewport budget, never a measurement of today's objects.
  // Cusp labels keep their authored radius, including while time is stepping.
  // Their open annotation band does not insert space before the outer tracks.
  outerPaintRadius = Math.max(outerPaintRadius, wheelOpenCuspLabelBand(ringset)?.outer ?? 0);

  const paintRadiusScale =
    outerPaintRadius * resolveWheelScale(sourceStyle, profile) / referenceRadius;
  // Reserve the same rim margin as the working Traditional single wheel.
  // This scales the whole original bare recipe, never its individual rings.
  // Header fitting uses the actual paint extent separately, so the reserve
  // is not applied twice. Existing outer/comparison allocations stay intact.
  const bareFrameScale = standardMorinus && !hasOuterRing
    && style.geometry.classic.bareSingle && !composedWheelLayout(ringset)
    ? style.geometry.classic.bareSingle.zodiac / TRADITIONAL_MORINUS_SINGLE_ZODIAC_RATIO
    : 1;
  return Object.freeze({
    targetScale: Math.max(bareFrameScale, resolvePaintEnvelopeScale(
      paintRadiusScale * referenceRadius,
      referenceRadius,
    )),
    paintRadiusScale,
    avoidTitlebar: true,
    rimRadiusScale,
  });
}

/** The production outer ring in a different daemon-projected frame. Only
 * coordinates and the attachment radius change; all styling and placement
 * remain owned by the normal wheel renderer.
 */
export function resolveProjectedOuterRing(
  snapshot: ChartRenderSnapshot,
  opts: DrawOptions,
  projection: { chart: Chart; items: OuterRingItem[]; frame: WheelFrame; boundaryRadius: number },
) {
  const chartSize = opts.chartSize ?? Math.min(opts.width, opts.height);
  const sourceStyle = resolveDrawStyle(opts);
  const profile = wheelTypographyProfile(snapshot.primaryChart);
  const maxRadius = scaledWheelRadius(sourceStyle, profile, chartSize);
  const style = projectWheelAuthoringStyle(sourceStyle, maxRadius, profile);
  applyStyleRevision(wheelStyleRevisionKey(style));
  const normalRings = resolveWheelRingSet(style, wheelGeometryInputForSnapshot(snapshot, maxRadius));
  const offset = projection.boundaryRadius - wheelOuterAttachmentRadius(normalRings);
  const ringset = {...Object.fromEntries(Object.entries(normalRings).map(([key, value]) =>
    [key, typeof value === "number" ? value + offset : value])),
    r30: projection.boundaryRadius,
    rOuterLine: normalRings.rOuterLine + offset} as unknown as RingSet;
  const typography = resolveWheelTypographyMetrics(style, profile, maxRadius, wheelGeometryInputForSnapshot(snapshot, maxRadius));
  const glyphSize = outerModeGlyphSize(snapshot.outerRingMode, typography);
  const paintRadius = Math.max(ringset.r30, ringset.rOuterLine,
    glyphSize == null ? 0 : outerGlyphLane(ringset, glyphSize, typography, style).outerRadius);
  return {
    snapshot, opts, ...projection, ringset, typography, style, chartSize, paintRadius,
    center: (opts.center ? [...opts.center] : [opts.width / 2, opts.height / 2]) as Pt,
  };
}

export function paintProjectedOuterRing(
  draw: CanvasDraw,
  scene: ReturnType<typeof resolveProjectedOuterRing>,
  capture?: (item: OuterRingItem, bounds: OuterLabelCollisionBounds) => void,
) {
  const { snapshot, opts, chart, items, frame, ringset, typography, style, chartSize, center } = scene;
  const palette = style.palette as ChartPalette;
  const fontUi = style.typography.families.ui;
  const fontSymbols = style.typography.families.symbols;
  const layout = getOuterRingItemLayout(draw, snapshot, center, ringset, frame, items,
    fontUi, fontSymbols, typography, chart, palette, style, opts.outerLabelCollisionBounds);
  drawOuterRingItemLines(draw, center, ringset, frame, layout, chart, chartSize, palette, typography, style);
  drawOuterRingItems(draw, center, ringset, frame, layout, chart, palette, fontUi,
    fontSymbols, typography, opts.width, style, opts, capture);
}

/** Outer radius of the sign band (the zodiac's outer line) as drawSnapshotLayer
 * paints it for these options: the square drawing circumscribes it. */
export function wheelSignBandOuterRadius(snapshot: ChartRenderSnapshot, opts: DrawOptions): number {
  const chartSize = opts.chartSize ?? Math.min(opts.width, opts.height);
  const drawStyle = resolveDrawStyle(opts);
  const profile = wheelTypographyProfile(snapshot.primaryChart);
  const maxRadius = scaledWheelRadius(drawStyle, profile, chartSize);
  const projected = projectWheelAuthoringStyle(drawStyle, maxRadius, profile);
  return resolveWheelRingSet(projected, wheelGeometryInputForSnapshot(snapshot, maxRadius)).r30;
}

export function drawSnapshotLayer(
  draw: CanvasDraw,
  snapshot: ChartRenderSnapshot,
  layer: DrawLayer,
  opts: DrawOptions,
) {
  const chart = snapshot.primaryChart;
  const comparisonChart = snapshot.comparisonChart ?? undefined;
  const { width, height } = opts;
  const chartSize = opts.chartSize ?? Math.min(width, height);
  // Classic/compact preserve the wx maxradius/16 scale; Anglo has its own
  // tighter print-oriented typography profile.
  const drawStyle = resolveDrawStyle(opts);
  const maxRadius = scaledWheelRadius(
    drawStyle,
    wheelTypographyProfile(chart),
    chartSize,
  );
  const style = projectWheelAuthoringStyle(
    drawStyle,
    maxRadius,
    wheelTypographyProfile(chart),
  );
  applyStyleRevision(wheelStyleRevisionKey(style));
  const palette = style.palette as ChartPalette;
  const center: Pt = opts.center
    ? [opts.center[0], opts.center[1]]
    : [Math.floor(width / 2), Math.floor(height / 2)];
  const asc = wheelFrame(chart);
  const hasComparison = Boolean(comparisonChart);
  // wx graphchart.drawCircles draws the outer degree ring whenever the
  // secondary-ring mode is enabled (`showfixstars != NONE`), even when that
  // mode currently has no visible objects (graphchart.py:1601-1611, 1721-1735).
  const outerRingModeEnabled = snapshot.outerRingMode !== "none";
  const hasOuterRing = hasComparison || outerRingModeEnabled;
  const showOuterHouseCusps = comparisonShowsHouseCusps(snapshot, chart);
  const showOuterHouseBand = comparisonUsesOuterHouseBand(snapshot, chart);
  const restrainedAngloComparison = usesRestrainedAngloComparison(snapshot, chart);
  const outerBodyInputs = comparisonChart
    ? comparisonBodyLayoutInputs(comparisonChart, showOuterHouseCusps, restrainedAngloComparison)
    : null;
  const showAspectPresentation = style.presentation !== "traditional-morinus";
  const showInterChartAspectFigure = showAspectPresentation && Boolean(comparisonChart);
  const ringset: RingSet = resolveWheelRingSet(style, wheelGeometryInputForSnapshot(snapshot, maxRadius));
  // Resolved bands, so a glyph can be capped by the ring that holds it rather
  // than spilling into its neighbours when scaled up.
  const wheelBandInput = wheelGeometryInputForSnapshot(snapshot, maxRadius);
  const wheelBands: readonly ResolvedWheelBand[] = cachedWheelBands(style, wheelBandInput);
  draw.clear();
  // Classic / Hamburg bi-wheels paint their own frame, ruler and bands in the
  // canvas material. The outer chart's outer-ring items sit in its transit
  // band (biwheelRingBodies); aspects have no room in these designs.
  const biwheelStyle = activeBiwheelStyle(snapshot);
  if (biwheelStyle) {
    if (layer === "outer-label") return;
    const {input, layout} = resolveBiwheelScene(snapshot, biwheelStyle, drawStyle, style, center, chartSize, maxRadius, asc,
      (text, font, size) => draw.textsize(text, {font, size})[0]);
    if (layer === "fill") {
      const profile = wheelTypographyProfile(chart);
      const sun = wheelFillSunAngleDegrees(chart);
      draw.fillBackground(palette.background);
      paintCanvasBackgroundMaterial(draw, style, profile, width, height, sun);
      // Classic paints the singleton wheel's fields on its own band edges.
      const fields = layout.fields;
      if (fields) {
        paintFillRegion(draw, style, profile, "fills.chartField", center, fields.rim, 0, sun);
        paintFillRegion(draw, style, profile, "fills.cuspDegreeBand", center, fields.rim, fields.cusp, sun);
        paintFillRegion(draw, style, profile, "fills.glyphField", center, fields.cusp, fields.hub, sun);
        if (hasWheelRing(chart, "houses")) {
          paintFillRegion(draw, style, profile, "fills.houseField", center, fields.hub, fields.hubInner, sun);
        }
        paintFillRegion(draw, style, profile, "fills.centerField", center, fields.hubInner, 0, sun);
      }
      return;
    }
    if (layer === "geometry" && opts.geometryOwnsBackground !== false) draw.fillBackground(palette.background);
    paintBiwheelGroup(draw.ctx, input, layout, layer);
    return;
  }
  if (layer === "fill") {
    drawRetainedFillLayer(draw, chart, style, center, ringset, width, height);
    return;
  }
  const sizingReference = wheelSizingReference(drawStyle, style, wheelBandInput);
  const typography = resolveWheelTypographyMetrics(
    style,
    wheelTypographyProfile(chart),
    maxRadius,
    wheelGeometryInputForSnapshot(snapshot, maxRadius),
  );
  // Appearance follows its accepted recipe and deliberate width edits.
  // Layer visibility and ruler order do not scale surviving glyphs.
  const signSize = resolveWheelBandGlyphSize(
    style, wheelTypographyProfile(chart), "zodiac.signGlyph", typography.signSize, wheelBands, sizingReference,
  );
  const fontSymbols = style.typography.families.symbols;
  const fontBodySymbols = style.typography.families.bodySymbols;
  const fontSignSymbols = style.typography.families.signSymbols;
  const fontTermSymbols = style.typography.families.termSymbols;
  const fontDecanSymbols = style.typography.families.decanSymbols;
  const fontAspectSymbols = style.typography.families.aspectSymbols;
  const fontUi = style.typography.families.ui;

  // Vintage magazine single wheels paint through the port of the measured
  // mock-up. Secondary rings, outer labels and comparisons keep this renderer.
  if (style.presentation === "vintage-magazine" && !comparisonChart && layer !== "outer-label") {
    const vintageInput = vintageWheelInput(chart, center, ringset.r30, asc, style);
    const vintageLayout = layoutVintageWheel(vintageInput, canvasInkMeasure(draw.ctx));
    if (layer === "geometry") {
      if (opts.geometryOwnsBackground !== false) draw.fillBackground(palette.background);
      paintVintageGeometry(draw.ctx, vintageInput, vintageLayout);
      return;
    }
    const vintageAspectList = chart.options.showAspects ? resolveAspectsForDraw(chart, opts.clickAspectState) : null;
    drawVintageMoonDayRange(draw, chart, vintageInput, vintageLayout);
    paintVintageDynamic(draw.ctx, vintageInput, vintageLayout,
      vintageAspectList ? vintageAspects(chart, vintageAspectList, palette, style) : []);
    if (hasOuterRing) {
      const activeOuterItems = visibleOuterItems(snapshot);
      if (activeOuterItems.length) {
        const outerItemLayout = getOuterRingItemLayout(draw, snapshot, center, ringset, asc, activeOuterItems,
          fontUi, fontSymbols, typography, chart, palette, style, opts.outerLabelCollisionBounds);
        drawOuterRingItemLines(draw, center, ringset, asc, outerItemLayout, chart, chartSize, palette, typography, style);
      } else {
        const fixedStarLayout = getFixedStarLayout(draw, chart, center, ringset, asc, fontUi, typography, style);
        drawFixstarLines(draw, center, ringset, asc, chart, chartSize, fixedStarLayout, palette, style);
      }
    }
    return;
  }

  if (layer === "geometry") {
    // Unlike the other background materials, zodiac fields are anchored to
    // true longitudes. Geometry is the cheapest layer that already repaints
    // for every coherent step, keeping fields and sign glyphs in one frame.
    paintZodiacElementSlices(
      draw,
      chart,
      style,
      wheelTypographyProfile(chart),
      center,
      ringset.r30,
      ringset.r0,
    );
    const routedBodyLayout =
      isAngloWheel(chart) && usesColumnAwareCusps(chart)
        ? draw.measure("body-layout", () =>
            getBodyLayout(
              draw,
              chart,
              center,
              asc,
              ringset.rPlanet,
              ringset.rPos,
              ringset.rRetr,
              fontBodySymbols,
              fontUi,
              typography,
              style,
              true,
              true,
              chart,
            ),
          )
        : undefined;
    if (opts.geometryOwnsBackground !== false) {
      draw.fillBackground(palette.background);
    }
    drawCircles(
      draw,
      center,
      ringset,
      chartSize,
      palette,
      asc,
      chart,
      hasOuterRing,
      showOuterHouseBand,
      style,
    );
    drawTermsLines(draw, center, ringset, asc, chart, palette, style);
    drawDecanLines(draw, center, ringset, asc, chart, palette, style);
    drawAngloCuspRuler(
      draw, center, ringset, sizingReference, wheelBands, asc, chart, palette, style,
    );
    if (hasWheelRing(chart, "houses")) {
      drawHouses(
        draw,
        center,
        ringset,
        asc,
        chart,
        palette,
        style,
        routedBodyLayout,
      );
      if (comparisonChart && showOuterHouseCusps) {
        drawOuterHouses(
          draw,
          center,
          ringset,
          asc,
          comparisonChart,
          palette,
          style,
          restrainedAngloComparison,
        );
      }
      redrawMainCircles(draw, center, ringset, chartSize, palette, chart, style);
      if (!mundaneHouseBand(chart)) drawHouseNames(
        draw,
        center,
        ringset,
        asc,
        chart,
        palette,
        fontUi,
        typography.houseLabelSize,
        typography.layoutUnit,
        style,
        "houses.inner.label",
      );
      const outerHouseNameRadius =
        ringset.rOuterHouseName ?? ringset.rOuterArrow ?? ringset.rOuterASCMC;
      if (
        comparisonChart &&
        showOuterHouseCusps &&
        (showOuterHouseBand || restrainedAngloComparison) &&
        outerHouseNameRadius
      ) {
        drawHouseNames(
          draw,
          center,
          { ...ringset, rHouseName: outerHouseNameRadius } as RingSet,
          asc,
          comparisonChart,
          palette,
          fontUi,
          typography.outerHouseLabelSize,
          typography.outerLayoutUnit,
          style,
          "houses.outer.label",
        );
      }
    }
    // Cusp instruments own their visibility independently of the house field.
    drawAngloHouseCuspTicks(draw, center, ringset, asc, chart, palette, style);
    // The house wheel has no zodiac band to put sign glyphs in: its zodiac is
    // printed on the cusps and on the bodies instead.
    if (hasWheelRing(chart, "zodiac")) {
      drawSigns(
        draw,
        center,
        ringset,
        asc,
        chart,
        palette,
        fontSignSymbols,
        signSize,
        style,
        fontUi,
      );
    }
    drawAscMC(
      draw,
      center,
      ringset,
      asc,
      chart,
      chartSize,
      palette,
      style,
      routedBodyLayout,
    );
    if (comparisonChart) {
      drawOuterAscMC(draw, center, ringset, asc, comparisonChart, chartSize, palette, style);
    }
    return;
  }

  if (layer === "dynamic") {
    const centerInformation = style.presentation === "traditional-morinus" && chart.options.showInformation
      && !hasRelationshipCornerInformation(chart)
      && opts.includeCenterInformation !== false;
    if (centerInformation) {
      draw.ctx.save();
      draw.ctx.beginPath();
      draw.ctx.rect(0, 0, width, height);
      draw.ctx.arc(center[0], center[1], ringset.rBase, 0, Math.PI * 2);
      draw.ctx.clip("evenodd");
    }
    // Collision placement is a pure function of this snapshot. Positional
    // corrections are never carried across frames: a clear body therefore
    // returns to its true foot, and H/resize/history cannot change a result.
    const comparisonBodyRings = bodyTrackRings(ringset, "outer");
    const primaryBodyLayout = draw.measure("body-layout", () =>
      getBodyLayout(
        draw,
        chart,
        center,
        asc,
        ringset.rPlanet,
        ringset.rPos,
        ringset.rRetr,
        fontBodySymbols,
        fontUi,
        typography,
        style,
      ));
    const { bodyShifts, labelYoffs } = primaryBodyLayout;
    const comparisonBodyShifts = outerBodyInputs && comparisonChart
      ? getBodyShifts(
          draw,
          comparisonChart,
          center,
          asc,
          comparisonBodyRings.rPlanet,
          fontBodySymbols,
          fontUi,
          typography,
          style,
          outerBodyInputs.includeAngles,
          outerBodyInputs.includePositionStacks,
          outerBodyInputs.includeSharedAngles,
          outerBodyInputs.includeHouseCuspRays,
          outerBodyInputs.outerTypography,
          outerBodyInputs.usePrimaryGlyphSize,
          comparisonBodyRings.rRetr,
          comparisonChart,
          ringset,
        )
      : null;

    drawPlanetLines(
      draw, center, ringset, asc, chart, bodyShifts, chartSize, palette, typography, style,
    );
    drawMoonDayRange(
      draw, center, ringset, asc, chart, chartSize, palette, typography, style, fontBodySymbols, fontUi,
    );
    drawAngloAngleLabelLines(
      draw, center, ringset, asc, chart, bodyShifts, palette, style,
    );
    if (comparisonChart && comparisonBodyShifts) {
      drawOuterPlanetLines(
        draw, center, ringset, asc, comparisonChart, comparisonBodyShifts,
        chartSize, palette,
        restrainedAngloComparison ? typography.bodySize : typography.outerSize,
        typography, style, chart,
      );
      drawAngloOuterAngleLines(
        draw, center, ringset, asc, comparisonChart, comparisonBodyShifts,
        palette, style, chart,
      );
    }
    // Click-to-toggle resolution. Single-wheel selection filters the normal
    // aspect matrix. In comparison/biwheel mode, planet selection filters the
    // interchart matrix by inner/outer role; an exported outer-role secondary
    // ring point (`point:outer:*`) draws daemon-computed point↔primary entries.
    const drawAspects = showAspectPresentation && !comparisonChart
      ? resolveAspectsForDraw(chart, opts.clickAspectState)
      : null;
    const drawOuterPointAspects = showInterChartAspectFigure
      ? resolveOuterPointAspectsForDraw(chart, opts.clickAspectState)
      : undefined;
    const drawInterChartAspects = showInterChartAspectFigure
      ? resolveInterChartAspectsForDraw(
          chart,
          snapshot.interChartAspects ?? [],
          snapshot.interChartBodyAspects,
          opts.clickAspectState,
          snapshot.interChartBodyAspectIndices,
        )
      : [];
    if (showAspectPresentation && chart.options.showAspects) {
      if (comparisonChart && showInterChartAspectFigure) {
        if (drawOuterPointAspects !== undefined) {
          drawAspectLines(draw, center, ringset, asc, chart, palette, drawOuterPointAspects, style);
        } else {
          drawInterChartAspectMarkers(
            draw, center, ringset, asc, chart, comparisonChart,
            drawInterChartAspects, chartSize, palette, style,
          );
          drawInterChartAspectLines(
            draw, center, ringset, asc, chart, comparisonChart,
            drawInterChartAspects, palette, style,
          );
        }
      } else if (drawAspects) {
        drawAspectLines(draw, center, ringset, asc, chart, palette, drawAspects, style);
      }
    }
    if (showAspectPresentation && !comparisonChart && chart.drishti?.length) {
      drawDrishtiLines(draw, center, ringset, asc, chart, palette, style);
    }
    if (hasOuterRing) {
      const activeOuterItems = visibleOuterItems(snapshot);
      if (activeOuterItems.length) {
        const outerItemsChart = comparisonChart ?? chart;
        const outerItemLayout = getOuterRingItemLayout(
          draw,
          snapshot,
          center,
          ringset,
          asc,
          activeOuterItems,
          fontUi,
          fontSymbols,
          typography,
          outerItemsChart,
          palette,
          style,
          opts.outerLabelCollisionBounds,
        );
        drawOuterRingItemLines(
          draw, center, ringset, asc, outerItemLayout, chart, chartSize,
          palette, typography, style,
        );
      } else {
        const fixedStarLayout = getFixedStarLayout(
          draw,
          chart,
          center,
          ringset,
          asc,
          fontUi,
          typography,
          style,
        );
        drawFixstarLines(draw, center, ringset, asc, chart, chartSize, fixedStarLayout, palette, style);
      }
    }

    drawPlanets(
      draw,
      center,
      ringset,
      asc,
      chart,
      bodyShifts,
      labelYoffs,
      palette,
      fontBodySymbols,
      fontUi,
      typography,
      style,
      false,
      false, chart, opts, ringset, snapshot.document?.compoundKind === "synastry",
    );
    if (comparisonChart && comparisonBodyShifts) {
      drawPlanets(
        draw,
        center,
        comparisonBodyRings,
        asc,
        comparisonChart,
        comparisonBodyShifts,
        new Map<LayoutKey, number>(),
        palette,
        fontBodySymbols,
        fontUi,
        typography,
        style,
        true,
        restrainedAngloComparison,
        chart, opts, ringset, snapshot.document?.compoundKind === "synastry",
      );
      drawAngloOuterAngleLabels(
        draw,
        center,
        ringset,
        asc,
        comparisonChart,
        comparisonBodyShifts,
        palette,
        fontUi,
        typography.outerAngleLabelSize,
        style,
      );
    }
    if (snapshot.ascensionalScene?.zodiacalGhosts) {
      const ghostOuterGlyphSize = restrainedAngloComparison ? typography.bodySize : typography.outerSize;
      const ghostRim = wheelOuterAttachmentRadius(ringset);
      const ghostLane = outerGlyphLane(ringset, ghostOuterGlyphSize, typography, style);
      drawZodiacalGhosts(draw, center, asc, snapshot, {
        inner: hasWheelRing(chart, "bodies"),
        outer: Boolean(comparisonChart && comparisonBodyShifts && hasWheelRing(chart, "outerBodies")),
      }, {
        rim: ghostRim,
        radix: ringset.rInner,
        outerLaneGap: ghostLane.centerRadius - ghostOuterGlyphSize / 2 - ghostRim,
        innerLeaderGap: ringset.rInner - ringset.rLLine,
        outerGlyphSize: ghostOuterGlyphSize,
        lineWidth: Math.max(1, style.strokes.hairline),
      }, palette, fontBodySymbols, fontUi);
    }
    drawTerms(
      draw, center, ringset, asc, chart, palette, fontTermSymbols,
      resolveWheelBandGlyphSize(
        style, wheelTypographyProfile(chart), "subdivisions.term.glyph", typography.termSize, wheelBands, sizingReference,
      ),
      style,
    );
    drawDecans(
      draw, center, ringset, asc, chart, palette, fontDecanSymbols,
      resolveWheelBandGlyphSize(
        style, wheelTypographyProfile(chart), "subdivisions.decan.glyph", typography.decanSize, wheelBands, sizingReference,
      ),
      style,
    );
    if (chart.options.showSymbols && chart.options.showAspects && drawAspects) {
      drawAspectSymbols(
        draw,
        center,
        ringset,
        asc,
        chart,
        palette,
        fontAspectSymbols,
        typography.aspectGlyphSize,
        typography.aspectGlyphOffset,
        drawAspects,
        style,
      );
    }
    if (
      chart.options.showSymbols &&
      chart.options.showAspects &&
      comparisonChart &&
      showInterChartAspectFigure
    ) {
      drawInterChartAspectSymbols(
        draw,
        center,
        ringset,
        asc,
        chart,
        comparisonChart,
        drawInterChartAspects,
        palette,
        fontAspectSymbols,
        typography.interchartAspectGlyphSize,
        typography.aspectGlyphOffset,
        style,
      );
    }
    // Traditional's centre-data presentation omits cusp/angle degree labels;
    // the Positions option still controls the planet degree stacks.
    if (style.presentation !== "traditional-morinus"
      && (chart.options.showPositions || isAngloWheel(chart))) {
      drawAscMCPos(
        draw,
        center,
        ringset,
        asc,
        chart,
        palette,
        fontUi,
        fontSignSymbols,
        typography,
        bodyShifts,
        style,
      );
      if (hasHousePositionBand(chart) && (chart.options.showPositions || isAngloWheel(chart))) {
        drawHousePos(
          draw,
          center,
          ringset,
          asc,
          chart,
          palette,
          fontUi,
          fontSignSymbols,
          typography,
          style,
        );
      }
    }
    if (centerInformation) draw.ctx.restore();
    if (centerInformation) {
      const info = traditionalCenterInformationGeometry(informationDisplayChart(snapshot), wheelBandInput, center);
      const paint = semanticTypographyPaint(style, "chartOverlay.information.topLeft",
        {font: fontUi, size: info.size, color: palette.textDim});
      const {x, y, lines} = info;
      const size = paint.size;
      lines.forEach((line, index) => draw.text([x, y + index * size * 1.25], line,
        typographyTextOpts(paint)));
      const rowY = y + lines.length * size * 1.25;
      let rowX = x;
      for (const row of informationDisplayChart(snapshot).overlay?.rows ?? []) {
        if (row.group !== "dayhour") continue;
        for (const glyph of row.glyphs) {
          const paint = {font: fontSymbols, size, fill: glyph.color ?? palette.textDim};
          draw.text([rowX, rowY], glyph.char, paint);
          rowX += draw.textsize(glyph.char, paint)[0] + size / 8;
        }
        draw.text([rowX, rowY], row.label, {font: fontUi, size, fill: palette.textDim});
        rowX += draw.textsize(row.label, {font: fontUi, size})[0] + size / 4;
      }
    }
    return;
  }

  const activeOuterItems = visibleOuterItems(snapshot);
  if (activeOuterItems.length) {
    const outerItemsChart = comparisonChart ?? chart;
    const outerItemLayout = getOuterRingItemLayout(
      draw,
      snapshot,
      center,
      ringset,
      asc,
      activeOuterItems,
      fontUi,
      fontSymbols,
      typography,
      outerItemsChart,
      palette,
      style,
      opts.outerLabelCollisionBounds,
    );
    drawOuterRingItems(
      draw,
      center,
      ringset,
      asc,
      outerItemLayout,
      outerItemsChart,
      palette,
      fontUi,
      fontSymbols,
      typography,
      opts.width,
      style,
      opts,
    );
  } else if (hasOuterRing) {
    const fixedStarLayout = getFixedStarLayout(
      draw,
      chart,
      center,
      ringset,
      asc,
      fontUi,
      typography,
      style,
    );
    drawFixstars(
      draw,
      center,
      ringset,
      asc,
      fixedStarLayout,
      palette,
      fontUi,
      typography.secondaryRing["secondaryRing.fixedStar.label"]
        ?? typography.outerLabelSize,
      typography.outerLayoutUnit,
      style,
    );
  }
  // Global Surveil study marks ride on top of the outer-ring labels, matching
  // graphchart.py's "draw on top" ordering (graphchart.py:1551-1553).
  drawSurveilMarks(
    draw,
    center,
    ringset,
    asc,
    chart.surveilMarks ?? [],
    palette,
    fontUi,
    fontSymbols,
    typography.outerLayoutUnit,
    style,
  );
}

// ---------------------------------------------------------------------------
// Hit regions — computed off the same ring geometry the renderer uses, so the
// inspector pane can hit-test mouse position against planet/angle/fortune glyphs
// without re-implementing the wheel layout in the React shell.
// ---------------------------------------------------------------------------
export type ChartHitRegion = {
  viewDocumentId?: string;
  coordinateRevision?: number;
  coordinateMode?: "zodiacal" | "ascensional";
  // Higher wins on overlap (port of graphchart hover-region priority). Optional;
  // defaults to 0. Distance breaks ties at equal priority.
  priority?: number;
  /** Mirrors the traditional center-field paint clip. */
  excludedDisc?: {x: number; y: number; r: number};
  // Optional tight rectangular text/glyph target. If present, hit testing uses
  // this box instead of the fallback circular radius.
  left?: number;
  top?: number;
  width?: number;
  height?: number;
  /** Style-editor-only geometry is excluded from astrology hover/click routing. */
  styleOnly?: boolean;
} & (
  | {
      kind: "planet";
      planetId: PlanetId;
      seId: number;
      x: number;
      y: number;
      r: number;
      longitude: number;
      latitude: number;
      speed: number;
      house?: number;
      dignity?: DignityKind;
      minorDignityCount?: number;
      primaryTriplicityElement?: ChartPlanet["primaryTriplicityElement"];
      blendMinorDignities?: boolean;
      leaderSegments?: readonly { start: Pt; end: Pt }[];
      // 'outer' for a biwheel/synastry/transit outer-ring body (graphchart.py:
      // 2151). The daemon resolves these against the comparison chart.
      chartRole?: "primary" | "outer";
    }
  | { kind: "fortune"; x: number; y: number; r: number; longitude: number; chartRole?: "primary" | "outer"; leaderSegments?: readonly { start: Pt; end: Pt }[] }
  | {
      kind: "vertex";
      x: number;
      y: number;
      r: number;
      longitude: number;
      house?: number;
      chartRole?: "primary" | "outer";
      leaderSegments?: readonly { start: Pt; end: Pt }[];
    }
  | {
      kind: "syzygy";
      x: number;
      y: number;
      r: number;
      longitude: number;
      house?: number;
      label?: string;
      chartRole?: "primary" | "outer";
      leaderSegments?: readonly { start: Pt; end: Pt }[];
    }
  | {
      kind: "eclipse";
      x: number;
      y: number;
      r: number;
      longitude: number;
      house?: number;
      label?: string;
      chartRole?: "primary" | "outer";
      leaderSegments?: readonly { start: Pt; end: Pt }[];
    }
  | {
      kind: "angle";
      angleId: "asc" | "mc" | "dsc" | "ic";
      x: number;
      y: number;
      r: number;
      longitude: number;
      chartRole?: "primary" | "outer";
      // Non-label angles keep their existing generous endpoint disc and also
      // expose the exact painted ray, so a bare DC/IC line is as practical to
      // select as the arrowheaded AC/MC lines.
      shape?: "line";
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      tolerance?: number;
    }
  | {
      // Chart dashboard declination glyph or a grid cell's parallel mark.
      kind: "declination";
      seId: number;
      partner?: number;
      /** A biwheel cross-grid pair: inner body against the outer chart's partner. */
      scope?: "interchart";
      x: number;
      y: number;
      r: number;
    }
  | {
      kind: "drishti";
      relationId: string;
      method: "parashari" | "jaimini";
      x: number;
      y: number;
      r: number;
      shape: "line";
      x1: number;
      y1: number;
      x2: number;
      y2: number;
      tolerance: number;
    }
  | { kind: "house"; houseIndex: number; x: number; y: number; r: number; longitude: number }
  | {
      kind: "term";
      signIndex: number;
      rulerSeId: number;
      x: number; y: number; r: number;
      longitude: number;
      cx: number; cy: number;
      innerRadius: number; outerRadius: number;
      startLon: number; endLon: number;
      asc: WheelFrame;
    }
  | {
      kind: "decan";
      signIndex: number;
      decanIndex: number;
      rulerSeId: number;
      x: number; y: number; r: number;
      longitude: number;
      cx: number; cy: number;
      innerRadius: number; outerRadius: number;
      startLon: number; endLon: number;
      asc: WheelFrame;
    }
  | {
      kind: "cusp";
      houseIndex: number;
      longitude: number;
      chartRole?: "primary" | "outer";
      x: number; y: number; r: number;
      shape: "line";
      x1: number; y1: number; x2: number; y2: number;
      tolerance: number;
    }
  | {
      kind: "subdivision";
      family: "term" | "decan";
      component: "boundary" | "glyph";
      itemId: string;
      aspectKey?: AspectBodyKey;
      glyph?: string;
      color?: string;
      x: number;
      y: number;
      r: number;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      tolerance?: number;
    }
  | {
      // Sign band: the FULL 30-deg sector (graphchart._sign_hover_radii +
      // _register_sector_hover_region, graphchart.py:1150-1152/1777-1788), not
      // the small glyph disc. findHitRegion tests the radial band + the 30-deg
      // angular wedge so anywhere in the sign's slice resolves.
      kind: "sign";
      signIndex: number;
      x: number; // sign-glyph centre (for the generic distance tie-break)
      y: number;
      r: number; // = outerRadius, so the common bounding test admits the sector
      longitude: number; // sign-centre longitude (i*30 + 15)
      cx: number; // wheel centre
      cy: number;
      innerRadius: number;
      outerRadius: number;
      startLon: number; // sign start longitude (i*30)
      endLon: number; // sign end longitude (i*30 + 30)
      // Rotation + angular model, to map mouse → ecliptic longitude.
      asc: WheelFrame;
    }
  | {
      // Outer-ring item (fixed star / lot / midpoint / asteroid / antiscia /
      // contra / dodecatemoria). objectId is built daemon-side from these.
      kind: "secondary_ring";
      family: string;
      itemId: string;
      aspectKey?: AspectBodyKey;
      label: string;
      chartRole?: "primary" | "outer";
      searchObjectId?: string;
      x: number;
      y: number;
      r: number;
      longitude: number;
      shape?: "disc" | "rect";
      left?: number;
      top?: number;
      width?: number;
      height?: number;
      segments?: RingLabelSegment[];
      leader?: {
        start: Pt;
        end: Pt;
      };
    }
  | {
      // Aspect glyph / line. p1/p2 are the snapshot endpoint keys
      // (planet id strings, or "asc"/"mc"/"fortune"); type is the aspect index.
      // shape='glyph' → disc at the midpoint glyph (priority 32, graphchart.py:
      // 851). shape='line' → true point-to-segment proximity over the whole
      // stroke (priority 18, graphchart._register_line_hover_region,
      // graphchart.py:1126-1137) — not the prior sampled-point approximation.
      kind: "aspect";
      p1: string;
      p2: string;
      aspectType: number;
      method?: string;
      contactId?: string;
      scope?: "primary" | "interchart";
      x: number;
      y: number;
      r: number;
      shape?: "glyph" | "line";
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      tolerance?: number;
    }
  | {
      // Empty inner band inside the aspect circle (between rAsp and rInner) —
      // clicking here toggles "hide all aspects" (graphchart.py:709-728/:1456,
      // {'kind':'hide_all'}). An ANNULUS, not a disc: findHitRegion tests the
      // radial band. Lowest priority so any glyph/line/sign above it wins.
      kind: "midband_empty";
      x: number; // center (for the generic distance fields)
      y: number;
      r: number; // = rOuter, so the common bounding test admits the band
      rInner: number;
      rOuter: number;
    }
  | {
      /** Exact, occurrence-level geometry consumed only by the Style Lab. */
      kind: "style_target";
      classId:
        | WheelAuthoringTypographyClass
        | WheelAuthoringLineClass
        | WheelChartOverlayClass;
      itemId: string;
      aspectKey?: AspectBodyKey;
      ownerId?: string;
      bodyId?: string;
      colorValue?: string;
      compactOverlay?: boolean;
      shape: "rect" | "line";
      x: number;
      y: number;
      r: number;
      x1?: number;
      y1?: number;
      x2?: number;
      y2?: number;
      tolerance?: number;
      signIndex?: number;
  }
);

type WheelStyleTargetClass =
  | WheelAuthoringTypographyClass
  | WheelAuthoringLineClass
  | WheelChartOverlayClass;

function pushStyleRectTarget(
  regions: ChartHitRegion[],
  classId: WheelStyleTargetClass,
  itemId: string,
  bounds: Bounds & { signIndex?: number },
  metadata: Readonly<{
    ownerId?: string;
    bodyId?: string;
    colorValue?: string;
    compactOverlay?: boolean;
  }> = {},
): void {
  const left = Math.round(bounds.x);
  const top = Math.round(bounds.y);
  const width = Math.max(1, bounds.w);
  const height = Math.max(1, bounds.h);
  regions.push({
    kind: "style_target",
    classId,
    itemId,
    shape: "rect",
    left,
    top,
    width,
    height,
    x: left + width / 2,
    y: top + height / 2,
    r: Math.hypot(width, height) / 2,
    styleOnly: true,
    ...metadata,
    ...(bounds.signIndex != null
      ? { signIndex: bounds.signIndex }
      : {}),
  });
}

function pushStyleTextTarget(
  regions: ChartHitRegion[],
  classId: WheelAuthoringTypographyClass | WheelChartOverlayClass,
  itemId: string,
  bounds: Bounds & { signIndex?: number },
  metadata: Readonly<{
    ownerId?: string;
    bodyId?: string;
    colorValue?: string;
    compactOverlay?: boolean;
  }> = {},
): void {
  pushStyleRectTarget(regions, classId, itemId, bounds, metadata);
}

function pushStyleLineTarget(
  regions: ChartHitRegion[],
  classId: WheelAuthoringLineClass,
  itemId: string,
  start: Pt,
  end: Pt,
  tolerance: number,
  ownerId?: string,
): void {
  regions.push({
    kind: "style_target",
    classId,
    itemId,
    shape: "line",
    x: (start[0] + end[0]) / 2,
    y: (start[1] + end[1]) / 2,
    r: tolerance,
    x1: start[0],
    y1: start[1],
    x2: end[0],
    y2: end[1],
    tolerance,
    styleOnly: true,
    ...(ownerId ? { ownerId } : {}),
  });
}

function pushAspectHitRegions(
  regions: ChartHitRegion[],
  {
    p1,
    p2,
    aspectType,
    start,
    end,
    hitRadius,
    lineTolerance,
    scope,
    includeGlyph,
    method,
    contactId,
  }: {
    p1: string;
    p2: string;
    aspectType: number;
    start: Pt;
    end: Pt;
    hitRadius: number;
    lineTolerance: number;
    scope?: "primary" | "interchart";
    includeGlyph: boolean;
    method?: string;
    contactId?: string;
  },
  style: WheelRenderStyle,
) {
  const mid: Pt = [(start[0] + end[0]) / 2, (start[1] + end[1]) / 2];
  if (includeGlyph) {
    regions.push({
      kind: "aspect",
      shape: "glyph",
      p1,
      p2,
      aspectType,
      method,
      contactId,
      scope,
      x: mid[0],
      y: mid[1],
      r: hitRadius,
      priority: style.hit.priorities.aspectGlyph,
    });
  }
  regions.push({
    kind: "aspect",
    shape: "line",
    p1,
    p2,
    aspectType,
    method,
    contactId,
    scope,
    x: mid[0],
    y: mid[1],
    r: 0, // unused for line shape (segment test owns it)
    x1: start[0],
    y1: start[1],
    x2: end[0],
    y2: end[1],
    tolerance: lineTolerance,
    priority: style.hit.priorities.aspectLine,
  });
}

interface ComputeHitRegionsOptionsBase {
  width: number;
  height: number;
  chartSize?: number;
  /** Rigid wheel origin. Defaults to the host centre. */
  center?: readonly [number, number];
  outerLabelCollisionBounds?: readonly OuterLabelCollisionBounds[];
  textsize?: (text: string, opts?: TextOpts) => Pt;
  textbounds?: (text: string, opts?: TextOpts) => Bounds;
  textcontour?: (text: string, opts?: TextOpts) => InkContour;
  clickAspectState?: ClickAspectState;
  /** Emit exact semantic occurrences for Style Lab selection. Defaults off. */
  includeStyleTargets?: boolean;
}

export type ComputeHitRegionsOptions = ComputeHitRegionsOptionsBase & WheelRenderStyleSource;

export function computeHitRegions(
  snapshot: ChartRenderSnapshot,
  opts: ComputeHitRegionsOptions,
): ChartHitRegion[] {
  const chart = snapshot.primaryChart;
  const width = opts.width;
  const height = opts.height;
  if (width <= 0 || height <= 0) return [];
  const chartSize = opts.chartSize ?? Math.min(width, height);
  // Hit regions are solved in the same scaled world the paint uses, or a scaled
  // wheel would keep its hover and click targets at full size.
  const hitStyle = resolveWheelRenderStyle(opts);
  const maxRadius = scaledWheelRadius(
    hitStyle,
    wheelTypographyProfile(chart),
    chartSize,
  );
  const style = projectWheelAuthoringStyle(
    hitStyle,
    maxRadius,
    wheelTypographyProfile(chart),
  );
  applyStyleRevision(wheelStyleRevisionKey(style));
  const center: Pt = opts.center
    ? [opts.center[0], opts.center[1]]
    : [Math.floor(width / 2), Math.floor(height / 2)];
  const asc = wheelFrame(chart);
  const palette = style.palette as ChartPalette;
  const fontUi = style.typography.families.ui;
  const fontSymbols = style.typography.families.symbols;
  const fontBodySymbols = style.typography.families.bodySymbols;
  const fontSignSymbols = style.typography.families.signSymbols;
  const fontTermSymbols = style.typography.families.termSymbols;
  const fontDecanSymbols = style.typography.families.decanSymbols;
  const measurer: TextMeasurer = {
    textbounds: opts.textbounds,
    textcontour: opts.textcontour,
    textsize:
      opts.textsize ??
      ((text, textOpts) =>
        fallbackTextsize(
          text,
          textOpts,
          style.typography.ratios.fallbackMeasureWidthScale,
        )),
  };
  const comparisonChart = snapshot.comparisonChart ?? undefined;
  const hasComparison = Boolean(comparisonChart);
  const hasOuterRing = hasComparison || snapshot.outerRingMode !== "none";
  const showOuterHouseCusps = comparisonShowsHouseCusps(snapshot, chart);
  const showOuterHouseBand = comparisonUsesOuterHouseBand(snapshot, chart);
  const restrainedAngloComparison = usesRestrainedAngloComparison(snapshot, chart);
  const showAspectPresentation = style.presentation !== "traditional-morinus";
  const showInterChartAspectFigure = showAspectPresentation && Boolean(comparisonChart);
  const ringset: RingSet = resolveWheelRingSet(style, wheelGeometryInputForSnapshot(snapshot, maxRadius));
  const typography = resolveWheelTypographyMetrics(
    style,
    wheelTypographyProfile(chart),
    maxRadius,
    wheelGeometryInputForSnapshot(snapshot, maxRadius),
  );
  const symbolSize = typography.bodySize;
  const outerSymbolSize = restrainedAngloComparison
    ? typography.bodySize
    : typography.outerSize;
  // Hit testing sizes the sign glyph exactly as paint does. Reading the
  // unclamped size here would leave hover targets at full size over a glyph the
  // band had already shrunk — the desync appears precisely when a band is
  // squeezed, which is when someone is looking closely.
  const hitBandInput = wheelGeometryInputForSnapshot(snapshot, maxRadius);
  const hitBands = cachedWheelBands(style, hitBandInput);
  const hitSizingReference = wheelSizingReference(hitStyle, style, hitBandInput);
  const signSize = resolveWheelBandGlyphSize(
    style, wheelTypographyProfile(chart), "zodiac.signGlyph", typography.signSize, hitBands, hitSizingReference,
  );
  const hit = style.hit;
  const priorities = hit.priorities;
  const hitRadius = Math.max(hit.bodyRadiusMin, maxRadius / hit.bodyRadiusDivisor);
  const angleLineTolerance = Math.max(
    hit.aspectLineToleranceMin,
    hitRadius * 0.5,
  );
  const planets = planetById(chart);
  const comparisonBodyRings = bodyTrackRings(ringset, "outer");
  const outerBodyInputs = comparisonChart
    ? comparisonBodyLayoutInputs(comparisonChart, showOuterHouseCusps, restrainedAngloComparison)
    : null;
  const bodyLayout = getBodyLayout(
    measurer,
    chart,
    center,
    asc,
    ringset.rPlanet,
    ringset.rPos,
    ringset.rRetr,
    fontBodySymbols,
    fontUi,
    typography,
    style,
  );
  const { bodyShifts, labelYoffs } = bodyLayout;

  const regions: ChartHitRegion[] = [];
  const comparisonPlanetMapForPaint = comparisonChart
    ? planetById(comparisonChart)
    : null;

  const bodyGlyphPaintBounds = (
    x: number,
    y: number,
    bodyChart: Chart,
    key: BodyKey,
    glyph: string,
    baseSize = symbolSize,
    outer = false,
  ) => {
    const glyphPaint = semanticTypographyPaint(
      style,
      bodyGlyphClassId(key, outer),
      {
        font: bodyGlyphFont(bodyChart, key, fontBodySymbols, fontUi),
        size: baseSize,
        color: bodyColor(
          bodyChart,
          bodyChart === chart
            ? planets
            : comparisonPlanetMapForPaint ?? planets,
          key,
          palette,
        ),
      },
      bodyGlyphSize(key, 1, typography.syzygyScale),
    );
    const [glyphWidth, glyphHeight] = measurer.textsize(glyph, {
      ...typographyTextOpts(glyphPaint),
    });
    return {
      x: x - glyphPaint.size / 2,
      y: y - glyphPaint.size / 2,
      w: Math.max(1, glyphWidth),
      h: Math.max(1, glyphHeight),
      paintSize: glyphPaint.size,
      paintOpts: typographyTextOpts(glyphPaint),
    };
  };
  let outerBodyShiftsForHits: Map<LayoutKey, number> | null = null;
  const bodyGlyphBox = (
    x: number,
    y: number,
    bodyChart: Chart,
    key: BodyKey,
    glyph: string,
    baseSize = symbolSize,
    outer = false,
  ) => {
    let bounds = bodyGlyphPaintBounds(
      x,
      y,
      bodyChart,
      key,
      glyph,
      baseSize,
      outer,
    );
    const outline = bodyMinorDignityDecoration(bodyChart,
      (bodyChart === chart ? planets : comparisonPlanetMapForPaint)?.get(key as PlanetId),
      bounds, bounds.paintSize, style, outer, measurer, typography, glyph, bounds.paintOpts);
    if (outline) bounds = { ...bounds, ...unionLabelBounds(bounds, outline.bounds), paintSize: bounds.paintSize };
    if (outer && chart.options.showOuterPositions) {
      const positionShifts = bodyChart === chart ? bodyShifts : outerBodyShiftsForHits;
      const label = positionShifts ? getOuterNumberLayout(
        measurer, bodyChart, center, asc, ringset, positionShifts, baseSize,
        fontUi, typography, style, opts, chart, snapshot.document?.compoundKind === "synastry",
      ).get(key) : undefined;
      if (label) {
        if (opts.includeStyleTargets) {
          label.components.forEach((row, index) => {
            pushStyleTextTarget(regions, row.classId, `outer-position:${key}:${index}`, row);
          });
        }
        bounds = { ...bounds, ...unionLabelBounds(bounds, label), paintSize: bounds.paintSize };
      }
    }
    const bodyHitPad = Math.max(
      hit.bodyPadMin,
      Math.round(bounds.paintSize * hit.bodyPadScale),
    );
    return {
      left: bounds.x - bodyHitPad,
      top: bounds.y - bodyHitPad,
      width: bounds.w + bodyHitPad * 2,
      height: bounds.h + bodyHitPad * 2,
    };
  };
  const bodyDiscRadius = (baseSize: number) =>
    Math.max(hit.glyphRadiusMin, baseSize * hit.glyphRadiusScale);
  const bodyLeaderSegments = (
    track: BodyRingTrack,
    bodyChart: Chart,
    longitude: number,
    shift: number,
  ) => {
    const shiftedLongitude = isAngloWheel(bodyChart) ? longitude : longitude + shift;
    if (track === "outer") {
      const lane = outerGlyphLane(ringset, outerSymbolSize, typography, style);
      return [{
        start: polar(center, wheelOuterAttachmentRadius(ringset), longitude, asc),
        end: polar(center, lane.leaderRadius, shiftedLongitude, asc),
      }];
    }
    const shifts = bodyChart === chart ? bodyShifts : outerBodyShiftsForHits;
    const obstacles = shifts ? getBodyLeaderObstacles(measurer, bodyChart, center,
      asc, ringset, shifts, typography, style) : [];
    return primaryBodyLeaderSegments(center, ringset, asc, bodyChart, longitude,
      shift, obstacles, style, chartSize);
  };

  for (const planet of chart.planets) {
    if (!Number.isFinite(pointAngle(planet))) continue;
    const shift = bodyShifts.get(planet.id) ?? 0;
    const [x, y] = polar(
      center, ringset.rPlanet, pointAngle(planet) + shift, asc,
    );
    const glyph = bodyGlyph(chart, planets, planet.id);
    regions.push({
      kind: "planet",
      planetId: planet.id,
      seId: planet.seId,
      x,
      y,
      r: bodyDiscRadius(
        symbolSize,
      ),
      ...bodyGlyphBox(
        x,
        y,
        chart,
        planet.id,
        glyph,
        symbolSize,
        false,
      ),
      longitude: planet.longitude,
      latitude: planet.latitude,
      speed: planet.speed,
      house: planet.house,
      dignity: planet.dignity,
      minorDignityCount: planet.minorDignityCount,
      primaryTriplicityElement: planet.primaryTriplicityElement,
      blendMinorDignities: chart.options.blendMinorDignities,
      leaderSegments: bodyLeaderSegments(
        "inner", chart, pointAngle(planet), shift,
      ),
      priority:
        priorities.planet,
    });
  }

  if (chart.fortune && Number.isFinite(pointAngle(chart.fortune))) {
    const shift = bodyShifts.get("__fortune") ?? 0;
    const [x, y] = polar(center, ringset.rPlanet, pointAngle(chart.fortune) + shift, asc);
    const glyph = bodyGlyph(chart, planets, "__fortune");
    regions.push({
      kind: "fortune",
      x, y,
      r: bodyDiscRadius(symbolSize),
      ...bodyGlyphBox(x, y, chart, "__fortune", glyph,
        symbolSize,
        false),
      longitude: chart.fortune.longitude,
      leaderSegments: bodyLeaderSegments("inner", chart, pointAngle(chart.fortune), shift),
      priority: priorities.fortune,
    });
  }

  if (chart.vertex && Number.isFinite(pointAngle(chart.vertex))) {
    const shift = bodyShifts.get("__vertex") ?? 0;
    const [x, y] = polar(center, ringset.rPlanet, pointAngle(chart.vertex) + shift, asc);
    const glyph = bodyGlyph(chart, planets, "__vertex");
    regions.push({
      kind: "vertex",
      x, y,
      r: bodyDiscRadius(symbolSize),
      ...bodyGlyphBox(x, y, chart, "__vertex", glyph,
        symbolSize,
        false),
      longitude: chart.vertex.longitude,
      house: chart.vertex.house,
      leaderSegments: bodyLeaderSegments("inner", chart, pointAngle(chart.vertex), shift),
      // Inner-ring body priority 40 (graphchart.py:2182, `not outer`).
      priority: priorities.planet,
    });
  }

  if (chart.syzygy && !chart.eclipse?.coincidesWithSyzygy && Number.isFinite(pointAngle(chart.syzygy))) {
    const shift = bodyShifts.get("__syzygy") ?? 0;
    const [x, y] = polar(center, ringset.rPlanet, pointAngle(chart.syzygy) + shift, asc);
    const glyph = bodyGlyph(chart, planets, "__syzygy");
    regions.push({
      kind: "syzygy",
      x, y,
      r: bodyDiscRadius(symbolSize),
      ...bodyGlyphBox(x, y, chart, "__syzygy", glyph,
        symbolSize,
        false),
      longitude: chart.syzygy.longitude,
      house: chart.syzygy.house,
      label: chart.syzygy.label,
      leaderSegments: bodyLeaderSegments("inner", chart, pointAngle(chart.syzygy), shift),
      priority: priorities.planet,
    });
  }

  if (chart.eclipse && Number.isFinite(pointAngle(chart.eclipse))) {
    const shift = bodyShifts.get("__eclipse") ?? 0;
    const [x, y] = polar(center, ringset.rPlanet, pointAngle(chart.eclipse) + shift, asc);
    const glyph = bodyGlyph(chart, planets, "__eclipse");
    regions.push({
      kind: "eclipse",
      x, y,
      r: bodyDiscRadius(symbolSize),
      ...bodyGlyphBox(x, y, chart, "__eclipse", glyph,
        symbolSize,
        false),
      longitude: chart.eclipse.longitude,
      house: chart.eclipse.house,
      label: chart.eclipse.label,
      leaderSegments: bodyLeaderSegments("inner", chart, pointAngle(chart.eclipse), shift),
      priority: priorities.planet,
    });
  }

  // OUTER-RING bodies (biwheel / synastry / transit). graphchart draws the
  // comparison chart via drawPlanets(chart2, ..., outer=True) and registers each
  // body's hover region with chart_role='outer', priority 38 (graphchart.py:
  // 2151/2182). They sit at rOuterPlanet, rotated by the INNER ascendant (the
  // renderer draws them with the same `asc`, draw-chart.ts:1983-2038). Without
  // these regions an outer body falls through to the sign sector beneath it
  // (the user-named gap). The daemon resolves each against the comparison chart.
  if (comparisonChart && outerBodyInputs) {
    const comparisonBodyRadius = comparisonBodyRings.rPlanet;
    const comparisonPlanets = planetById(comparisonChart);
    const outerBodyShifts = getBodyShifts(
      measurer,
      comparisonChart,
      center,
      asc,
      comparisonBodyRadius,
      fontBodySymbols,
      fontUi,
      typography,
      style,
      outerBodyInputs.includeAngles,
      outerBodyInputs.includePositionStacks,
      outerBodyInputs.includeSharedAngles,
      outerBodyInputs.includeHouseCuspRays,
      outerBodyInputs.outerTypography,
      outerBodyInputs.usePrimaryGlyphSize,
      comparisonBodyRings.rRetr,
      comparisonChart,
      ringset,
    );
    outerBodyShiftsForHits = outerBodyShifts;
    const comparisonSymbolSize =
      outerSymbolSize;
    for (const planet of comparisonChart.planets) {
      if (!Number.isFinite(pointAngle(planet))) continue;
      const shift = outerBodyShifts.get(planet.id) ?? 0;
      const [x, y] = polar(center, comparisonBodyRadius, pointAngle(planet) + shift, asc);
      const glyph = bodyGlyph(comparisonChart, comparisonPlanets, planet.id);
      regions.push({
        kind: "planet",
        planetId: planet.id,
        seId: planet.seId,
        x,
        y,
        r: bodyDiscRadius(comparisonSymbolSize),
        ...bodyGlyphBox(
          x,
          y,
          comparisonChart,
          planet.id,
          glyph,
          comparisonSymbolSize,
          true,
        ),
        longitude: planet.longitude,
        latitude: planet.latitude,
        speed: planet.speed,
        house: planet.house,
        dignity: planet.dignity,
        minorDignityCount: planet.minorDignityCount,
        primaryTriplicityElement: planet.primaryTriplicityElement,
        blendMinorDignities: comparisonChart.options.blendMinorDignities,
        chartRole: "outer",
        leaderSegments: bodyLeaderSegments(
          "outer",
          comparisonChart,
          pointAngle(planet),
          shift,
        ),
        priority:
          priorities.outerBody,
      });
    }
    if (comparisonChart.fortune && Number.isFinite(pointAngle(comparisonChart.fortune))) {
      const shift = outerBodyShifts.get("__fortune") ?? 0;
      const [x, y] = polar(center, comparisonBodyRadius, pointAngle(comparisonChart.fortune) + shift, asc);
      const glyph = bodyGlyph(comparisonChart, comparisonPlanets, "__fortune");
      regions.push({
        kind: "fortune",
        x,
        y,
        r: bodyDiscRadius(comparisonSymbolSize),
        ...bodyGlyphBox(
          x,
          y,
          comparisonChart,
          "__fortune",
          glyph,
          comparisonSymbolSize,
          true,
        ),
        longitude: comparisonChart.fortune.longitude,
        chartRole: "outer",
        leaderSegments: bodyLeaderSegments("outer", comparisonChart, pointAngle(comparisonChart.fortune), shift),
        priority: priorities.outerBody,
      });
    }
    if (comparisonChart.vertex && Number.isFinite(pointAngle(comparisonChart.vertex))) {
      const shift = outerBodyShifts.get("__vertex") ?? 0;
      const [x, y] = polar(center, comparisonBodyRadius, pointAngle(comparisonChart.vertex) + shift, asc);
      const glyph = bodyGlyph(comparisonChart, comparisonPlanets, "__vertex");
      regions.push({
        kind: "vertex",
        x,
        y,
        r: bodyDiscRadius(comparisonSymbolSize),
        ...bodyGlyphBox(
          x,
          y,
          comparisonChart,
          "__vertex",
          glyph,
          comparisonSymbolSize,
          true,
        ),
        longitude: comparisonChart.vertex.longitude,
        house: comparisonChart.vertex.house,
        chartRole: "outer",
        leaderSegments: bodyLeaderSegments("outer", comparisonChart, pointAngle(comparisonChart.vertex), shift),
        priority: priorities.outerBody,
      });
    }
    if (comparisonChart.syzygy && !comparisonChart.eclipse?.coincidesWithSyzygy && Number.isFinite(pointAngle(comparisonChart.syzygy))) {
      const shift = outerBodyShifts.get("__syzygy") ?? 0;
      const [x, y] = polar(center, comparisonBodyRadius, pointAngle(comparisonChart.syzygy) + shift, asc);
      const glyph = bodyGlyph(comparisonChart, comparisonPlanets, "__syzygy");
      regions.push({
        kind: "syzygy",
        x,
        y,
        r: bodyDiscRadius(comparisonSymbolSize),
        ...bodyGlyphBox(
          x,
          y,
          comparisonChart,
          "__syzygy",
          glyph,
          comparisonSymbolSize,
          true,
        ),
        longitude: comparisonChart.syzygy.longitude,
        house: comparisonChart.syzygy.house,
        label: comparisonChart.syzygy.label,
        chartRole: "outer",
        leaderSegments: bodyLeaderSegments("outer", comparisonChart, pointAngle(comparisonChart.syzygy), shift),
        priority: priorities.outerBody,
      });
    }
    if (comparisonChart.eclipse && Number.isFinite(pointAngle(comparisonChart.eclipse))) {
      const shift = outerBodyShifts.get("__eclipse") ?? 0;
      const [x, y] = polar(center, comparisonBodyRadius, pointAngle(comparisonChart.eclipse) + shift, asc);
      const glyph = bodyGlyph(comparisonChart, comparisonPlanets, "__eclipse");
      regions.push({
        kind: "eclipse",
        x,
        y,
        r: bodyDiscRadius(comparisonSymbolSize),
        ...bodyGlyphBox(
          x,
          y,
          comparisonChart,
          "__eclipse",
          glyph,
          comparisonSymbolSize,
          true,
        ),
        longitude: comparisonChart.eclipse.longitude,
        house: comparisonChart.eclipse.house,
        label: comparisonChart.eclipse.label,
        chartRole: "outer",
        leaderSegments: bodyLeaderSegments("outer", comparisonChart, pointAngle(comparisonChart.eclipse), shift),
        priority: priorities.outerBody,
      });
    }
  }

  // A fixed-zodiac wheel draws no angles, so it offers none to hover or click.
  const angleEntries: Array<["asc" | "mc" | "dsc" | "ic", number]> = fixedZodiacWheel(chart) ? [] : [
    ["asc", drawingAngles(chart).asc],
    ["mc", drawingAngles(chart).mc],
    ["dsc", drawingAngles(chart).dsc],
    ["ic", drawingAngles(chart).ic],
  ];
  for (const [angleId, lon] of angleEntries) {
    if (!Number.isFinite(lon)) continue;
    if (isAngloWheel(chart) && (angleId === "asc" || angleId === "mc")) {
      const layoutKey: AngleLayoutKey = angleId === "asc" ? "__asc" : "__mc";
      if (bodyShifts.has(layoutKey)) {
        const label = angleId === "asc" ? "AC" : "MC";
        const shiftedLon = lon + (bodyShifts.get(layoutKey) ?? 0);
        const [x, y] = polar(center, ringset.rPlanet, shiftedLon, asc);
        const labelSize = layoutGlyphSize(
          layoutKey,
          typography.bodySize,
          typography.angleLabelSize,
          typography.syzygyScale,
        );
        const labelPaint = semanticTypographyPaint(style, "angles.inner.label", {
          font: fontUi,
          size: labelSize,
          weight: style.typography.ratios.angleLabelWeight,
          color: style.elementColors.angleLabel,
        });
        const [labelWidth, labelHeight] = measurer.textsize(
          label,
          typographyTextOpts(labelPaint),
        );
        const pad = Math.max(
          hit.angleLabelPadMin,
          typography.layoutUnit * hit.angleLabelPadScale,
        );
        regions.push({
          kind: "angle",
          angleId,
          x,
          y,
          r: Math.max(hitRadius, labelPaint.size / 2),
          left: x - labelWidth / 2 - pad,
          top: y - labelHeight / 2 - pad,
          width: labelWidth + pad * 2,
          height: labelHeight + pad * 2,
          longitude: lon,
          priority: priorities.angloAngle,
        });
      } else {
        const [x1, y1] = polar(center, ringset.rBase, lon, asc);
        const [x, y] = polar(center, innerAngleShaftRadius(chart, ringset, style, chartSize, true), lon, asc);
        regions.push({
          kind: "angle",
          angleId,
          x,
          y,
          r: hitRadius,
          shape: "line",
          x1,
          y1,
          x2: x,
          y2: y,
          tolerance: angleLineTolerance,
          longitude: lon,
          priority: priorities.angloAngle,
        });
      }
      continue;
    }
    const [x1, y1] = polar(center, ringset.rBase, lon, asc);
    const [x, y] = polar(center, innerAngleShaftRadius(chart, ringset, style, chartSize, angleId === "asc" || angleId === "mc"), lon, asc);
    regions.push({
      kind: "angle",
      angleId,
      x,
      y,
      r: hitRadius,
      shape: "line",
      x1,
      y1,
      x2: x,
      y2: y,
      tolerance: angleLineTolerance,
      longitude: lon,
      priority: priorities.angle,
    });
  }

  // Outer-ring angles (drawOuterAscMC). graphchart registers them with
  // chart_role='outer', priority 30 at x2/y2 (graphchart.py:1843/1866-1877):
  // outer Asc/MC use rOuterASCMC; outer Dsc/IC extend to rOuterArrow.
  if (comparisonChart && !fixedZodiacWheel(comparisonChart)) {
    const outerAngles: Array<["asc" | "mc" | "dsc" | "ic", number]> = [
      ["asc", drawingAngles(comparisonChart).asc],
      ["mc", drawingAngles(comparisonChart).mc],
      ["dsc", drawingAngles(comparisonChart).dsc],
      ["ic", drawingAngles(comparisonChart).ic],
    ];
    for (const [angleId, lon] of outerAngles) {
      if (!Number.isFinite(lon)) continue;
      if (isAngloWheel(comparisonChart)) {
        if (angleId !== "asc" && angleId !== "mc") continue;
        const layoutKey: AngleLayoutKey = angleId === "asc" ? "__asc" : "__mc";
        const label = angleId === "asc" ? "AC" : "MC";
        const shiftedLon = lon + (outerBodyShiftsForHits?.get(layoutKey) ?? 0);
        const radius = ringset.rOuterPlanet ?? ringset.rPlanet;
        const [x, y] = polar(center, radius, shiftedLon, asc);
        const labelSize = layoutGlyphSize(
          layoutKey,
          typography.outerSize,
          typography.outerAngleLabelSize,
          typography.syzygyScale,
        );
        const labelPaint = semanticTypographyPaint(style, "angles.outer.label", {
          font: fontUi,
          size: labelSize,
          weight: style.typography.ratios.angleLabelWeight,
          color: style.elementColors.angleLabel,
        });
        const [labelWidth, labelHeight] = measurer.textsize(
          label,
          typographyTextOpts(labelPaint),
        );
        const pad = Math.max(
          hit.angleLabelPadMin,
          typography.outerLayoutUnit * hit.angleLabelPadScale,
        );
        regions.push({
          kind: "angle",
          angleId,
          x,
          y,
          r: Math.max(hitRadius, labelPaint.size / 2),
          left: x - labelWidth / 2 - pad,
          top: y - labelHeight / 2 - pad,
          width: labelWidth + pad * 2,
          height: labelHeight + pad * 2,
          longitude: lon,
          chartRole: "outer",
          priority: priorities.angloAngle,
        });
        continue;
      }
      const radius =
        angleId === "dsc" || angleId === "ic"
          ? (ringset.rOuterArrow ?? ringset.rOuterASCMC ?? ringset.rBase)
          : outerAngleShaftRadius(comparisonChart, ringset, style, chartSize);
      const [x1, y1] = polar(center, ringset.rOuterMin ?? ringset.rBase, lon, asc);
      const [x, y] = polar(center, radius, lon, asc);
      regions.push({
        kind: "angle",
        angleId,
        x,
        y,
        r: hitRadius,
        shape: "line",
        x1,
        y1,
        x2: x,
        y2: y,
        tolerance: angleLineTolerance,
        longitude: lon,
        chartRole: "outer",
        priority: priorities.angle,
      });
    }
  }

  if (hasWheelRing(chart, "houses")) {
    const houseHitRadius = Math.max(
      hit.houseRadiusMin,
      maxRadius / hit.houseRadiusDivisor,
    );
    for (let i = 0; i < 12; i += 1) {
      const cusp = drawingCusps(chart)[i];
      const nextCusp = drawingCusps(chart)[(i + 1) % 12];
      if (!Number.isFinite(cusp) || !Number.isFinite(nextCusp)) continue;
      const width = ((nextCusp - cusp + 360) % 360) || 30;
      const lon = normalize(cusp + width / 2);
      const [x, y] = polar(center, mundaneHouseBand(chart) ? ringset.rSign : ringset.rHouseName, lon, asc);
      regions.push({
        kind: "house",
        houseIndex: i + 1,
        x,
        y,
        r: houseHitRadius,
        longitude: cusp,
        priority: priorities.house,
      });
    }
  }

  // Sign band = the full 30-deg sector (graphchart._sign_hover_radii +
  // _register_sector_hover_region, graphchart.py:1150-1152/1777-1788), NOT a
  // small glyph disc. Keep this hit tolerance on the stable layout unit so
  // changing body-glyph size cannot silently resize zodiac selection bands.
  // about rSign. Visible glyph metrics follow the selected wheel profile.
  // The House Wheel paints no sign glyphs and no zodiac band, so it registers
  // no sign targets: a hit region for something never drawn hovers nothing and
  // hands the Style Lab an element it cannot show the user.
  if (hasWheelRing(chart, "zodiac") && !mundaneHouseBand(chart)) {
    const signPad = Math.max(
      hit.signPadMin,
      Math.round(typography.layoutUnit * hit.signPadScale),
    );
    const halfBand = Math.max(
      signSize * hit.signHalfBandSignScale,
      typography.layoutUnit * hit.signHalfBandBodyScale,
      signPad * hit.signHalfBandPadScale,
    );
    const innerRadius = Math.max(0, ringset.rSign - halfBand);
    const outerRadius = ringset.rSign + halfBand;
    for (let i = 0; i < 12; i += 1) {
      const lon = i * 30 + 15;
      const [x, y] = polar(center, ringset.rSign, lon, referenceScaleFrame(chart, asc));
      regions.push({
        kind: "sign",
        signIndex: i,
        x,
        y,
        r: outerRadius,
        longitude: lon,
        cx: center[0],
        cy: center[1],
        innerRadius,
        outerRadius,
        startLon: i * 30,
        endLon: i * 30 + 30,
        asc: referenceScaleFrame(chart, asc),
        priority: priorities.sign,
      });
    }
  }

  // Each visible bound is a semantic sector, using exactly the painted band
  // and daemon-exported boundaries. Reordered/custom wheels retain these hits.
  if (hasWheelRing(chart, "terms") && chart.options.terms?.length) {
    const innerRadius = Math.min(ringset.rTerms, ringset.rTermsInner ?? ringset.rDecans);
    const outerRadius = Math.max(ringset.rTerms, ringset.rTermsInner ?? ringset.rDecans);
    chart.options.terms.forEach((segments, signIndex) => {
      let startLon = signIndex * 30;
      for (const segment of segments) {
        const endLon = segment.boundaryLon ?? startLon + segment.size;
        const longitude = segment.rulerLon ?? (startLon + endLon) / 2;
        const [x, y] = polar(center, ringset.rTermsPlanet, longitude, asc);
        regions.push({
          kind: "term", signIndex, rulerSeId: segment.rulerSeId,
          x, y, r: outerRadius, longitude,
          cx: center[0], cy: center[1], innerRadius, outerRadius,
          // Like other ring items, bounds win over crossing angle/cusp strokes;
          // otherwise a two-degree bound can be wholly swallowed by a ray.
          startLon, endLon, asc, priority: priorities.secondaryRing,
        });
        startLon = endLon;
      }
    });
  }

  if (hasWheelRing(chart, "decans") && chart.options.decans?.length) {
    const innerEdge = ringset.rDecansInner ?? ringset.rCuspOuter ?? ringset.rInner;
    const innerRadius = Math.min(ringset.rDecans, innerEdge);
    const outerRadius = Math.max(ringset.rDecans, innerEdge);
    chart.options.decans.forEach((sign, signIndex) => {
      (sign.rulers ?? []).forEach((ruler, decanIndex) => {
        const startLon = signIndex * 30 + decanIndex * 10;
        const longitude = ruler.rulerLon;
        const [x, y] = polar(center, ringset.rDecansPlanet, longitude, asc);
        regions.push({
          kind: "decan", signIndex, decanIndex, rulerSeId: ruler.rulerSeId,
          x, y, r: outerRadius, longitude,
          cx: center[0], cy: center[1], innerRadius, outerRadius,
          startLon, endLon: startLon + 10, asc, priority: priorities.secondaryRing,
        });
      });
    });
  }

  if (opts.includeStyleTargets) {
    // Exact style-editor primitives for subdivision lines and ruler glyphs.
    // They share production longitudes, radii, fonts, and measured bounds, but
    // remain excluded from astrology hover/click routing via `styleOnly`.
    const subdivisionTolerance = Math.max(4, maxRadius * 0.008);
    const pushSubdivisionBoundary = (
    family: "term" | "decan",
    itemId: string,
    longitude: number,
    innerRadius: number,
    outerRadius: number,
  ) => {
    const start = polar(center, innerRadius, longitude, asc);
    const end = polar(center, outerRadius, longitude, asc);
    regions.push({
      kind: "subdivision",
      family,
      component: "boundary",
      itemId,
      x: (start[0] + end[0]) / 2,
      y: (start[1] + end[1]) / 2,
      r: subdivisionTolerance,
      x1: start[0],
      y1: start[1],
      x2: end[0],
      y2: end[1],
      tolerance: subdivisionTolerance,
      priority: priorities.sign + 4,
      styleOnly: true,
    });
    };
    const pushSubdivisionGlyph = (
    family: "term" | "decan",
    itemId: string,
    longitude: number,
    radius: number,
    glyph: string,
    rulerSeId: number,
  ) => {
    const classId = family === "term"
      ? "subdivisions.term.glyph"
      : "subdivisions.decan.glyph";
    const paint = fittedGlyphTypographyPaint(style, classId, {
      font: family === "term" ? fontTermSymbols : fontDecanSymbols,
      size: resolveWheelBandGlyphSize(
        style, wheelTypographyProfile(chart), classId, family === "term" ? typography.termSize : typography.decanSize,
        hitBands, hitSizingReference,
      ),
      color: subdivisionGlyphColor(style, family,
        chart.planets.find(p => p.seId === rulerSeId)?.color ?? palette.planets[rulerSeId] ?? palette.peregrin, chart.options.usePlanetColorsForSubdivisions !== false),
    });
    const point = polar(center, radius, longitude, asc);
    const [width, height] = measurer.textsize(glyph, {
      ...typographyTextOpts(paint),
    });
    const pad = Math.max(2, paint.size * 0.12);
    regions.push({
      kind: "subdivision",
      family,
      component: "glyph",
      itemId,
      glyph,
      color: paint.color,
      x: point[0],
      y: point[1],
      r: Math.max(width, height, paint.size) / 2 + pad,
      left: point[0] - paint.size / 2 - pad,
      top: point[1] - paint.size / 2 - pad,
      width: Math.max(1, width) + pad * 2,
      height: Math.max(1, height) + pad * 2,
      priority: priorities.sign + 5,
      styleOnly: true,
    });
    };
    if (hasWheelRing(chart, "terms") && chart.options.terms?.length) {
      chart.options.terms.forEach((segments, signIndex) => {
        segments.forEach((segment, segmentIndex) => {
          const itemId = `${signIndex}.${segmentIndex}`;
          const boundary = segment.boundaryLon ?? signIndex * 30 + segment.size;
          const ruler = segment.rulerLon ?? signIndex * 30 + segment.size / 2;
          pushSubdivisionBoundary("term", itemId, boundary, ringset.rTerms, ringset.rTermsInner ?? ringset.rDecans);
          pushSubdivisionGlyph(
            "term",
            itemId,
            ruler,
            ringset.rTermsPlanet,
            segment.rulerGlyph ?? "",
            segment.rulerSeId,
          );
        });
      });
    }
    if (hasWheelRing(chart, "decans")) {
      for (let longitude = 0; longitude < 360; longitude += 10) {
        pushSubdivisionBoundary(
          "decan",
          String(longitude),
          longitude,
          ringset.rDecansInner ?? ringset.rCuspOuter ?? ringset.rInner,
          ringset.rDecans,
        );
      }
      for (const [signIndex, signDecan] of (chart.options.decans ?? []).entries()) {
        for (const [rulerIndex, ruler] of (signDecan.rulers ?? []).entries()) {
          pushSubdivisionGlyph(
            "decan",
            `${signIndex}.${rulerIndex}`,
            ruler.rulerLon,
            ringset.rDecansPlanet,
            ruler.rulerGlyph,
            ruler.rulerSeId,
          );
        }
      }
    }
  }

  // Empty inner band → "hide all aspects" toggle. This uses the wheel's
  // existing aspect/planet radii in every theme, including compact, so enabling
  // the interaction never changes the wheel geometry.
  const pad = Math.max(
    hit.signPadMin,
    Math.round(typography.layoutUnit * hit.signPadScale),
  );
  const rInnerBand = Math.max(0, ringset.rAsp - pad * hit.midbandPadScale);
  const rOuterBand = Math.max(
    rInnerBand,
    ringset.rInner + pad * hit.midbandPadScale,
  );
  regions.push({
    kind: "midband_empty",
    x: center[0],
    y: center[1],
    r: rOuterBand,
    rInner: rInnerBand,
    rOuter: rOuterBand,
    priority: priorities.midband,
  });

  // Aspect glyphs + lines (dynamic layer). The renderer already projects the
  // two endpoints; we reuse the same geometry. Glyph target at the midpoint
  // (priority 32, graphchart.py:851); line target uses true point-to-segment
  // proximity over the whole stroke (priority 18, graphchart.py:1126-1137).
  if (showAspectPresentation && chart.options.showAspects !== false && !hasComparison) {
    const planetMap = planetById(chart);
    const aspectHitRadius = Math.max(
      hit.aspectRadiusMin,
      maxRadius / hit.aspectRadiusDivisor,
    );
    const aspectPad = Math.max(
      hit.signPadMin,
      Math.round(typography.layoutUnit * hit.signPadScale),
    );
    // graphchart._draw_aspect_line tolerance: max(4, hover_pad*0.8).
    const lineTolerance = Math.max(
      hit.aspectLineToleranceMin,
      aspectPad * hit.aspectLineTolerancePadScale,
    );
    for (const aspect of resolveAspectsForDraw(chart, opts.clickAspectState) ?? []) {
      const p1 = aspectEndpoint(chart, planetMap, center, ringset, asc, aspect.p1);
      const p2 = aspectEndpoint(chart, planetMap, center, ringset, asc, aspect.p2);
      if (!p1 || !p2) continue;
      pushAspectHitRegions(regions, {
        p1: String(aspect.p1),
        p2: String(aspect.p2),
        aspectType: aspect.type,
        method: aspect.method,
        contactId: aspect.contactId,
        start: p1,
        end: p2,
        hitRadius: aspectHitRadius,
        lineTolerance,
        includeGlyph: Boolean(chart.options.showSymbols),
      }, style);
    }
  }

  if (showAspectPresentation && !hasComparison && chart.drishti?.length) {
    const planets = planetById(chart);
    const aspectPad = Math.max(
      hit.signPadMin,
      Math.round(typography.layoutUnit * hit.signPadScale),
    );
    const lineTolerance = Math.max(
      hit.aspectLineToleranceMin,
      aspectPad * hit.aspectLineTolerancePadScale,
    );
    for (const relation of chart.drishti) {
      const endpoints = drishtiEndpoints(chart, relation, planets, center, ringset, asc);
      if (!endpoints) continue;
      regions.push({
        kind: "drishti",
        relationId: relation.id,
        method: relation.method,
        shape: "line",
        x: (endpoints.start[0] + endpoints.end[0]) / 2,
        y: (endpoints.start[1] + endpoints.end[1]) / 2,
        r: 0,
        x1: endpoints.start[0],
        y1: endpoints.start[1],
        x2: endpoints.end[0],
        y2: endpoints.end[1],
        tolerance: lineTolerance,
        priority: style.hit.priorities.aspectLine,
      });
    }
  }

  // Inter-chart aspect hover parity. wx registers hover data for both
  // drawInterChartAspectLines and drawInterChartAspectSymbols, carrying inner
  // and outer body identities into chartinspector.build_flag_payload.
  if (chart.options.showAspects !== false && comparisonChart && showInterChartAspectFigure) {
    const primaryPlanets = planetById(chart);
    const comparisonPlanets = planetById(comparisonChart);
    const aspectHitRadius = Math.max(
      hit.aspectRadiusMin,
      maxRadius / hit.aspectRadiusDivisor,
    );
    const aspectPad = Math.max(
      hit.signPadMin,
      Math.round(typography.layoutUnit * hit.signPadScale),
    );
    const lineTolerance = Math.max(
      hit.aspectLineToleranceMin,
      aspectPad * hit.aspectLineTolerancePadScale,
    );
    const outerPointAspects = resolveOuterPointAspectsForDraw(chart, opts.clickAspectState);
    const interChartAspectsForHits = resolveInterChartAspectsForDraw(
      chart,
      snapshot.interChartAspects ?? [],
      snapshot.interChartBodyAspects,
      opts.clickAspectState,
      snapshot.interChartBodyAspectIndices,
    );
    if (outerPointAspects !== undefined) {
      const planetMap = planetById(chart);
      for (const aspect of outerPointAspects) {
        const p1 = aspectEndpoint(chart, planetMap, center, ringset, asc, aspect.p1);
        const p2 = aspectEndpoint(chart, planetMap, center, ringset, asc, aspect.p2);
        if (!p1 || !p2) continue;
        pushAspectHitRegions(regions, {
          p1: String(aspect.p1),
          p2: String(aspect.p2),
          aspectType: aspect.type,
          method: aspect.method,
          contactId: aspect.contactId,
          start: p1,
          end: p2,
          hitRadius: aspectHitRadius,
          lineTolerance,
          includeGlyph: Boolean(chart.options.showSymbols),
        }, style);
      }
    }
    for (const aspect of outerPointAspects === undefined ? interChartAspectsForHits : []) {
      const p1 = aspectEndpoint(
        chart, primaryPlanets, center, ringset, asc, aspect.inner,
        "inner",
      );
      const p2 = aspectEndpoint(
        comparisonChart, comparisonPlanets, center, ringset, asc, aspect.outer,
        "outer",
      );
      if (!p1 || !p2) continue;
      pushAspectHitRegions(regions, {
        p1: String(aspect.inner),
        p2: String(aspect.outer),
        aspectType: aspect.type,
        method: aspect.method,
        contactId: aspect.contactId,
        start: p1,
        end: p2,
        hitRadius: aspectHitRadius,
        lineTolerance,
        scope: "interchart",
        includeGlyph: Boolean(chart.options.showSymbols),
      }, style);
    }
  }

  const pushCuspSegment = (houseIndex: number, source: Chart, start: Pt, end: Pt, chartRole: "primary" | "outer") => {
    regions.push({
      kind: "cusp", houseIndex, chartRole, longitude: source.houses.cusps[houseIndex - 1],
      x: end[0], y: end[1], r: 0, shape: "line",
      x1: start[0], y1: start[1], x2: end[0], y2: end[1],
      tolerance: angleLineTolerance, priority: priorities.house,
    });
  };
  const styleLineTolerance = Math.max(4, maxRadius * 0.008);
  if (hasWheelRing(chart, "houses")) {
    const lineRecorder = { line: () => undefined } as unknown as CanvasDraw;
    const cuspSegmentCounters = new Map<number, number>();
    drawHouses(
      lineRecorder,
      center,
      ringset,
      asc,
      chart,
      palette,
      style,
      bodyLayout,
      (houseIndex, points) => {
        let segmentOrdinal = cuspSegmentCounters.get(houseIndex) ?? 0;
        for (let segmentIndex = 1; segmentIndex < points.length; segmentIndex += 1) {
          pushCuspSegment(houseIndex, chart, points[segmentIndex - 1], points[segmentIndex], "primary");
          if (opts.includeStyleTargets) pushStyleLineTarget(
            regions,
            "houses.inner.cusp",
            `house:${houseIndex}:cusp:${segmentOrdinal}`,
            points[segmentIndex - 1],
            points[segmentIndex],
            styleLineTolerance,
            `house:${houseIndex}:cusp`,
          );
          segmentOrdinal += 1;
        }
        cuspSegmentCounters.set(houseIndex, segmentOrdinal);
      },
    );
  }
  if (comparisonChart && showOuterHouseCusps) {
    const [innerRadius, outerRadius] = outerHouseCuspRadii(ringset, restrainedAngloComparison);
    if (outerRadius) drawingCusps(comparisonChart).forEach((lon, index) => {
      pushCuspSegment(index + 1, comparisonChart,
        polar(center, innerRadius, lon, asc), polar(center, outerRadius, lon, asc), "outer");
    });
  }

  if (opts.includeStyleTargets) {
    const pushAngleRayTarget = (
      classId: "angles.inner.ray" | "angles.outer.ray",
      itemId: string,
      start: Pt,
      end: Pt,
    ) => pushStyleLineTarget(
      regions,
      classId,
      itemId,
      start,
      end,
      styleLineTolerance,
    );
    const innerAngleEntries = [
      ["asc", drawingAngles(chart).asc],
      ["dsc", drawingAngles(chart).dsc],
      ["mc", drawingAngles(chart).mc],
      ["ic", drawingAngles(chart).ic],
    ] as const;
    for (const [angleId, longitude] of innerAngleEntries) {
      pushAngleRayTarget(
        "angles.inner.ray",
        `angle:${angleId}:ray`,
        polar(center, ringset.rBase, longitude, asc),
        polar(
          center,
          innerAngleShaftRadius(chart, ringset, style, chartSize, angleId === "asc" || angleId === "mc"),
          longitude,
          asc,
        ),
      );
    }
    if (comparisonChart) {
      if (isAngloWheel(comparisonChart)) {
        const outerAngloEntries = [
          ["asc", "__asc", drawingAngles(comparisonChart).asc],
          ["mc", "__mc", drawingAngles(comparisonChart).mc],
        ] as const;
        for (const [angleId, layoutKey, longitude] of outerAngloEntries) {
          if (!outerBodyShiftsForHits?.has(layoutKey)) continue;
          pushAngleRayTarget(
            "angles.outer.ray",
            `outer-angle:${angleId}:ray`,
            polar(center, wheelOuterAttachmentRadius(ringset), longitude, asc),
            polar(center, ringset.rOuterLine, longitude, asc),
          );
        }
      } else if (
        ringset.rOuterASCMC
        && ringset.rOuterMin
        && ringset.rOuterArrow
      ) {
        const outerEntries = [
          ["asc", drawingAngles(comparisonChart).asc, outerAngleShaftRadius(comparisonChart, ringset, style, chartSize)],
          ["dsc", drawingAngles(comparisonChart).dsc, ringset.rOuterArrow],
          ["mc", drawingAngles(comparisonChart).mc, outerAngleShaftRadius(comparisonChart, ringset, style, chartSize)],
          ["ic", drawingAngles(comparisonChart).ic, ringset.rOuterArrow],
        ] as const;
        for (const [angleId, longitude, outerRadius] of outerEntries) {
          pushAngleRayTarget(
            "angles.outer.ray",
            `outer-angle:${angleId}:ray`,
            polar(center, ringset.rOuterMin, longitude, asc),
            polar(center, outerRadius, longitude, asc),
          );
        }
      }
    }

    const pushOpenArrowTargets = (
      classId: "angles.inner.arrowhead" | "angles.outer.arrowhead",
      itemPrefix: string,
      longitude: number,
      baseRadius: number,
      apexRadius: number,
    ) => {
      const sourceChart = classId === "angles.outer.arrowhead" && comparisonChart ? comparisonChart : chart;
      const geometry = angleArrowGeometry(style, { ...ringset, rASCMC: baseRadius, rArrow: apexRadius },
        false, ascmcPenWidth(style, sourceChart, chartSize), classId === "angles.outer.arrowhead");
      const [left, right, apex] = angleArrowVertices(center, longitude, asc, geometry);
      if (geometry.arrowStyle !== "open" && geometry.arrowStyle !== "outlined") {
        const xs = [left[0], right[0], apex[0]], ys = [left[1], right[1], apex[1]];
        pushStyleRectTarget(regions, classId, itemPrefix, {
          x: Math.min(...xs), y: Math.min(...ys),
          w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys),
        });
        return;
      }
      const edges = geometry.arrowStyle === "open" ? [[right, apex], [apex, left]]
        : [[left, right], [right, apex], [apex, left]];
      edges.forEach(
        ([start, end], segmentIndex) => pushStyleLineTarget(
          regions,
          classId,
          `${itemPrefix}:${segmentIndex}`,
          start,
          end,
          styleLineTolerance,
        ),
      );
    };
    if (angleArrowheadsVisible(chart)) {
      if (isAngloWheel(chart)) {
        const geometry = angleArrowGeometry(style, ringset, true, style.strokes.angloStructural);
        const pushFilledArrow = (angleId: "asc" | "mc", longitude: number) => {
          const vertices = angleArrowVertices(center, longitude, asc, geometry);
          const xs = vertices.map(([x]) => x);
          const ys = vertices.map(([, y]) => y);
          pushStyleRectTarget(
            regions,
            "angles.inner.arrowhead",
            `angle:${angleId}:arrowhead`,
            {
              x: Math.min(...xs),
              y: Math.min(...ys),
              w: Math.max(...xs) - Math.min(...xs),
              h: Math.max(...ys) - Math.min(...ys),
            },
          );
        };
        pushFilledArrow("asc", drawingAngles(chart).asc);
        pushFilledArrow("mc", drawingAngles(chart).mc);
      } else {
        pushOpenArrowTargets(
          "angles.inner.arrowhead",
          "angle:asc:arrowhead",
          drawingAngles(chart).asc,
          ringset.rASCMC,
          ringset.rArrow,
        );
        pushOpenArrowTargets(
          "angles.inner.arrowhead",
          "angle:mc:arrowhead",
          drawingAngles(chart).mc,
          ringset.rASCMC,
          ringset.rArrow,
        );
      }
      if (
        comparisonChart
        && !isAngloWheel(comparisonChart)
        && ringset.rOuterASCMC
        && ringset.rOuterArrow
      ) {
        pushOpenArrowTargets(
          "angles.outer.arrowhead",
          "outer-angle:asc:arrowhead",
          drawingAngles(comparisonChart).asc,
          ringset.rOuterASCMC,
          ringset.rOuterArrow,
        );
        pushOpenArrowTargets(
          "angles.outer.arrowhead",
          "outer-angle:mc:arrowhead",
          drawingAngles(comparisonChart).mc,
          ringset.rOuterASCMC,
          ringset.rOuterArrow,
        );
      }
    }

    const overlayMetrics = resolveWheelOverlayMetrics(
      style.overlays,
      { width, height },
    );
    const overlayPaint = (
      classId: WheelChartOverlayClass,
      defaults: Readonly<{
        font: string;
        size: number;
        color: string;
      }>,
    ) => semanticTypographyPaint(style, classId, defaults);
    const overlayTargetMetadata = (
      paint: ResolvedWheelTypographyPaint,
      bodyId?: string,
    ) => ({
      ...(bodyId ? { bodyId } : {}),
      colorValue: paint.color,
      compactOverlay: overlayMetrics.compact,
    });
    const displayChart = informationDisplayChart(snapshot);
    const primaryCornerLines = chart.meta.cornerLines;
    const cornerChart =
      primaryCornerLines?.topLeft?.length
      || primaryCornerLines?.bottomLeft?.length
        ? chart
        : displayChart;
    const addCornerTargets = (
      classId:
        | "chartOverlay.information.topLeft"
        | "chartOverlay.information.bottomLeft"
        | "chartOverlay.houseSystem.bottomRight",
      lines: readonly string[],
      horizontal: "left" | "right",
      vertical: "top" | "bottom",
    ) => {
      if (!lines.length || overlayMetrics.infoFontSize <= 0) return;
      const paint = overlayPaint(classId, {
        font: fontUi,
        size: overlayMetrics.infoFontSize,
        color: palette.textDim,
      });
      const lineHeight = paint.size * style.overlays.cornerLineHeight;
      const groupHeight =
        lines.length * lineHeight
        + Math.max(0, lines.length - 1) * style.overlays.infoGap;
      const top = vertical === "top"
        ? overlayMetrics.topEdgeInset
        : height - overlayMetrics.edgeInset - groupHeight;
      lines.forEach((line, index) => {
        const [lineWidth] = measurer.textsize(
          line,
          typographyTextOpts(paint),
        );
        const left = horizontal === "left"
          ? overlayMetrics.edgeInset
          : width - overlayMetrics.edgeInset - lineWidth;
        pushStyleTextTarget(
          regions,
          classId,
          `chart-overlay:${classId}:${index}`,
          {
            x: left,
            y:
              top
              + index * (lineHeight + style.overlays.infoGap),
            w: lineWidth,
            h: lineHeight,
          },
          overlayTargetMetadata(paint),
        );
      });
    };
    if (style.presentation === "traditional-morinus" && chart.options.showInformation
      && !hasRelationshipCornerInformation(chart)) {
      const info = traditionalCenterInformationGeometry(informationDisplayChart(snapshot), wheelGeometryInputForSnapshot(snapshot, maxRadius), center);
      const paint = overlayPaint("chartOverlay.information.topLeft",
        {font: fontUi, size: info.size, color: palette.textDim});
      info.lines.forEach((line, index) => {
        const [w] = measurer.textsize(line, typographyTextOpts(paint));
        pushStyleTextTarget(regions, "chartOverlay.information.topLeft", `chart-center:information:${index}`,
          {x: info.x, y: info.y + index * paint.size * 1.25, w, h: paint.size * 1.25},
          overlayTargetMetadata(paint));
      });
    }
    if (cornerChart.options.showInformation && (style.presentation !== "traditional-morinus"
      || !chart.options.showInformation || hasRelationshipCornerInformation(chart))) {
      addCornerTargets(
        "chartOverlay.information.topLeft",
        cornerChart.meta.cornerLines?.topLeft
          ?? [cornerChart.meta.dateDisplay, cornerChart.meta.timeDisplay],
        "left",
        "top",
      );
      addCornerTargets(
        informationCornerClass(cornerChart, "bottomLeft"),
        cornerChart.meta.cornerLines?.bottomLeft
          ?? [cornerChart.meta.place, cornerChart.meta.placeCoords],
        "left",
        "bottom",
      );
    }
    if (displayChart.options.showHouseSystem) {
      addCornerTargets(
        "chartOverlay.houseSystem.bottomRight",
        displayChart.meta.houseSystemLines ?? [],
        "right",
        "bottom",
      );
    }

    const eventRows = displayChart.overlay?.rows ?? [];
    const groupedEventRows = {
      dayhour: eventRows.filter((row) => row.group === "dayhour"),
      header: eventRows.filter((row) => row.group === "header"),
      signal: eventRows.filter((row) => row.group === "signal"),
    };
    type OverlayLayoutRow =
      | { readonly row: OverlayInfoRow; readonly rowIndex: number }
      | { readonly spacer: number };
    const overlayLayoutRows: OverlayLayoutRow[] = [];
    let sourceRowIndex = 0;
    const appendOverlayRows = (rows: readonly OverlayInfoRow[]) => {
      for (const row of rows) {
        overlayLayoutRows.push({ row, rowIndex: sourceRowIndex });
        sourceRowIndex += 1;
      }
    };
    appendOverlayRows(groupedEventRows.dayhour);
    if (
      groupedEventRows.dayhour.length
      && groupedEventRows.header.length
    ) {
      overlayLayoutRows.push({ spacer: overlayMetrics.gapAfterDayHour });
    }
    appendOverlayRows(groupedEventRows.header);
    if (
      (groupedEventRows.dayhour.length || groupedEventRows.header.length)
      && groupedEventRows.signal.length
    ) {
      overlayLayoutRows.push({ spacer: overlayMetrics.gapBetweenGroups });
    }
    appendOverlayRows(groupedEventRows.signal);
    const overlayGroupName = (
      group: OverlayInfoRow["group"],
    ): "dayHour" | "header" | "signal" =>
      group === "dayhour" ? "dayHour" : group === "header" ? "header" : "signal";
    const overlayClassId = (
      row: OverlayInfoRow,
      component: "label" | "glyph" | "trailing",
    ): WheelChartOverlayClass =>
      `chartOverlay.events.${overlayGroupName(row.group)}.${component}`;
    const overlayBodies = new Map<number, string>();
    for (const body of [
      ...chart.planets,
      ...(comparisonChart?.planets ?? []),
    ]) {
      if (!overlayBodies.has(body.seId)) {
        overlayBodies.set(body.seId, String(body.id));
      }
    }
    const eventLayouts = overlayLayoutRows.map((layoutRow) => {
      if ("spacer" in layoutRow) return layoutRow;
      const { row } = layoutRow;
      const firstGlyph = row.glyphs[0] ?? null;
      const secondGlyph =
        row.group === "header" ? row.glyphs[1] ?? null : null;
      const trailingText =
        row.group === "header" ? "" : row.trailing ?? "";
      const labelClass = overlayClassId(row, "label");
      const glyphClass = overlayClassId(row, "glyph");
      const trailingClass = overlayClassId(row, "trailing");
      const labelPaint = overlayPaint(labelClass, {
        font: fontUi,
        size: overlayMetrics.labelSize,
        color: palette.textDim,
      });
      const glyphDefaultColor = firstGlyph
        ? firstGlyph.color
          ?? (
            firstGlyph.kind === "planet" && firstGlyph.seId != null
              ? palette.planets[firstGlyph.seId] ?? palette.textDim
              : palette.textDim
          )
        : palette.textDim;
      const glyphPaint = overlayPaint(glyphClass, {
        font: fontSymbols,
        size: overlayMetrics.iconSize,
        color: glyphDefaultColor,
      });
      const trailingDefaultColor = secondGlyph
        ? secondGlyph.color
          ?? (
            secondGlyph.kind === "planet" && secondGlyph.seId != null
              ? palette.planets[secondGlyph.seId] ?? palette.textDim
              : palette.textDim
          )
        : palette.textDim;
      const trailingPaint = overlayPaint(trailingClass, {
        font: secondGlyph ? fontSymbols : fontUi,
        size: secondGlyph
          ? overlayMetrics.iconSize
          : overlayMetrics.labelSize,
        color: trailingDefaultColor,
      });
      const [labelWidth] = measurer.textsize(
        row.label,
        typographyTextOpts(labelPaint),
      );
      const [glyphWidth] = firstGlyph
        ? measurer.textsize(
            firstGlyph.char,
            typographyTextOpts(glyphPaint),
          )
        : [0, 0];
      const trailingContent = secondGlyph?.char ?? trailingText;
      const [trailingWidth] = trailingContent
        ? measurer.textsize(
            trailingContent,
            typographyTextOpts(trailingPaint),
          )
        : [0, 0];
      return {
        ...layoutRow,
        firstGlyph,
        secondGlyph,
        trailingText,
        labelClass,
        glyphClass,
        trailingClass,
        labelPaint,
        glyphPaint,
        trailingPaint,
        labelWidth,
        glyphWidth,
        trailingWidth,
      };
    });
    const paintedEventLayouts = eventLayouts.filter(
      (layout): layout is Exclude<typeof layout, { readonly spacer: number }> =>
        !("spacer" in layout),
    );
    if (paintedEventLayouts.length) {
      const labelColumn = Math.max(
        ...paintedEventLayouts.map((layout) => layout.labelWidth),
      );
      const glyphColumn = Math.max(
        ...paintedEventLayouts.map((layout) => layout.glyphWidth),
      );
      const trailingColumn = Math.max(
        ...paintedEventLayouts.map((layout) => layout.trailingWidth),
      );
      const gridWidth =
        labelColumn
        + glyphColumn
        + trailingColumn
        + overlayMetrics.columnGap * 2;
      const gridLeft =
        width - overlayMetrics.edgeInset - gridWidth;
      let rowTop = overlayMetrics.topEdgeInset;
      for (const layout of eventLayouts) {
        if ("spacer" in layout) {
          rowTop += layout.spacer;
          continue;
        }
        const ownerId = `chart-overlay:event:${layout.row.group ?? "signal"}:${layout.rowIndex}`;
        if (layout.row.label) {
          pushStyleTextTarget(
            regions,
            layout.labelClass,
            `${ownerId}:label`,
            {
              x: gridLeft,
              y: rowTop,
              w: layout.labelWidth,
              h: overlayMetrics.lineHeight,
            },
            {
              ownerId,
              ...overlayTargetMetadata(layout.labelPaint),
            },
          );
        }
        if (layout.firstGlyph) {
          const bodyId =
            layout.firstGlyph.kind === "planet"
            && layout.firstGlyph.seId != null
              ? overlayBodies.get(layout.firstGlyph.seId)
              : undefined;
          pushStyleTextTarget(
            regions,
            layout.glyphClass,
            `${ownerId}:glyph`,
            {
              x:
                gridLeft
                + labelColumn
                + overlayMetrics.columnGap,
              y: rowTop,
              w: layout.glyphWidth,
              h: overlayMetrics.lineHeight,
            },
            {
              ownerId,
              ...overlayTargetMetadata(layout.glyphPaint, bodyId),
            },
          );
        }
        const trailingContent =
          layout.secondGlyph?.char ?? layout.trailingText;
        if (trailingContent) {
          const bodyId =
            layout.secondGlyph?.kind === "planet"
            && layout.secondGlyph.seId != null
              ? overlayBodies.get(layout.secondGlyph.seId)
              : undefined;
          pushStyleTextTarget(
            regions,
            layout.trailingClass,
            `${ownerId}:trailing`,
            {
              x:
                gridLeft
                + labelColumn
                + overlayMetrics.columnGap
                + glyphColumn
                + overlayMetrics.columnGap,
              y: rowTop,
              w: layout.trailingWidth,
              h: overlayMetrics.lineHeight,
            },
            {
              ownerId,
              ...overlayTargetMetadata(layout.trailingPaint, bodyId),
            },
          );
        }
        rowTop += overlayMetrics.lineHeight;
      }
    }

    const addPositionComponents = (
      itemPrefix: string,
      components: readonly PositionedText[],
    ) => {
      for (const component of components) {
        const componentName = component.classId.split(".").at(-1) ?? "text";
        pushStyleTextTarget(
          regions,
          component.classId,
          `${itemPrefix}:${componentName}`,
          component,
        );
      }
    };
    const bodyPositionClasses = {
      degree: "bodies.inner.position.degree",
      sign: "bodies.inner.position.sign",
      minute: "bodies.inner.position.minute",
    } as const;
    for (const key of bodyKeys(chart)) {
      const lon = bodyLongitude(chart, planets, key);
      if (lon == null) continue;
      const shiftedLon = lon + (bodyShifts.get(key) ?? 0);
      const yoff = labelYoffs.get(key) ?? 0;
      const degMin = bodyDegMin(chart, planets, key);
      let positionBounds: PositionedText[] = [];
      if (chart.options.showPositions && degMin) {
        if (isAngloWheel(chart)) {
          positionBounds = layoutAngloBodyPosition(
            measurer,
            center,
            ringset,
            lon,
            shiftedLon,
            asc,
            yoff,
            degMin[0],
            degMin[1],
            chart,
            palette,
            fontUi,
            fontBodySymbols,
            typography,
            style,
          );
        } else if (isCompactWheel(chart) && ringset.rPosDeg && ringset.rPosMin) {
          positionBounds = layoutDegMinStack(
            measurer,
            center,
            ringset.rPosDeg,
            ringset.rPosMin,
            shiftedLon,
            asc,
            yoff,
            degMin[0],
            degMin[1],
            palette.positions,
            fontUi,
            typography.bodyPosition.degreeSize,
            typography.bodyPosition.minuteSize,
            bodyPositionClasses,
            style,
            showChartPositionMinutes(chart),
          );
        } else {
          const point = polar(center, ringset.rPos - yoff, shiftedLon, asc);
          positionBounds = layoutDegMinPair(
            measurer,
            point[0],
            point[1],
            degMin[0],
            degMin[1],
            palette.positions,
            fontUi,
            typography.bodyPosition.degreeSize,
            typography.bodyPosition.minuteSize,
            bodyPositionClasses,
            style,
            showChartPositionMinutes(chart),
          );
        }
        addPositionComponents(`body:${String(key)}:position`, positionBounds);
      }
      const marker =
        key === "__fortune" || key === "__vertex" || key === "__syzygy" || key === "__eclipse"
          ? ""
          : planets.get(key)?.motion ?? "";
      if (marker) {
        const glyph = bodyGlyph(chart, planets, key);
        const glyphPoint = polar(center, ringset.rPlanet, shiftedLon, asc);
        const glyphBounds = bodyGlyphPaintBounds(
          glyphPoint[0],
          glyphPoint[1],
          chart,
          key,
          glyph,
          symbolSize,
          false,
        );
        const motionClass = "bodies.inner.motion" as const;
        const motionSize = typography.motionSize;
        pushStyleTextTarget(
          regions,
          motionClass,
          `body:${String(key)}:motion`,
          resolveMotionMarkerBounds(
            measurer,
            marker,
            fontUi,
            motionMarkerSize(chart, marker, motionSize, false),
            style,
            motionClass,
            glyphBounds,
            glyphBounds.paintSize,
          ),
        );
      }
    }

    if (comparisonChart && outerBodyShiftsForHits) {
      const comparisonPlanets = planetById(comparisonChart);
      for (const key of bodyKeys(comparisonChart)) {
        if (key === "__fortune" || key === "__vertex" || key === "__syzygy" || key === "__eclipse") continue;
        const lon = bodyLongitude(comparisonChart, comparisonPlanets, key);
        const marker = comparisonPlanets.get(key)?.motion ?? "";
        if (lon == null || !marker) continue;
        const shiftedLon = lon + (outerBodyShiftsForHits.get(key) ?? 0);
        const glyph = bodyGlyph(comparisonChart, comparisonPlanets, key);
        const glyphPoint = polar(center, comparisonBodyRings.rPlanet, shiftedLon, asc);
        const glyphBounds = bodyGlyphPaintBounds(
          glyphPoint[0],
          glyphPoint[1],
          comparisonChart,
          key,
          glyph,
          outerSymbolSize,
          true,
        );
        const motionClass = "bodies.outer.motion" as const;
        const motionSize = typography.outerMotionSize;
        pushStyleTextTarget(
          regions,
          motionClass,
          `outer-body:${String(key)}:motion`,
          resolveMotionMarkerBounds(
            measurer,
            marker,
            fontUi,
            motionMarkerSize(comparisonChart, marker, motionSize, true),
            style,
            motionClass,
            glyphBounds,
            glyphBounds.paintSize,
          ),
        );
      }
    }

    // Traditional's centre-data presentation omits cusp/angle degree labels;
    // the Positions option still controls the planet degree stacks.
    if (style.presentation !== "traditional-morinus"
      && (chart.options.showPositions || isAngloWheel(chart))) {
      const anglePositionClasses = {
        degree: "angles.inner.position.degree",
        sign: "angles.inner.position.sign",
        minute: "angles.inner.position.minute",
      } as const;
      const anglePositions = [
        ["asc", "__asc", drawingAngles(chart).asc, chart.angles.ascDegMin],
        ["mc", "__mc", drawingAngles(chart).mc, chart.angles.mcDegMin],
      ] as const;
      for (const [angleId, layoutKey, lon, degMin] of anglePositions) {
        if (!chart.options.showPositions || !degMin) continue;
        let components: PositionedText[];
        const floatingPosition = layoutFloatingAnglePosition(measurer, center, ringset, asc,
          chart, layoutKey, lon, degMin, bodyShifts.get(layoutKey) ?? 0,
          palette, fontUi, fontSignSymbols, typography, style);
        if (floatingPosition) {
          components = floatingPosition;
        } else if (isAngloWheel(chart)) {
          const hasFloatingLabel = bodyShifts.has(layoutKey);
          if (anglePositionProvidedByCusp(chart, layoutKey)
            || (!hasFloatingLabel && hasWheelRing(chart, "houses"))) continue;
          components = layoutAngloLongitudeRun(
            measurer,
            center,
            ringset.rPosHouses,
            lon,
            asc,
            degMin.degText,
            degMin.minText,
            chart,
            palette,
            fontUi,
            fontSignSymbols,
            typography.angloAnglePosition,
            anglePositionClasses,
            style,
          );
        } else if (isCompactWheel(chart) && ringset.rPosHousesMin) {
          components = layoutDegMinStack(
            measurer,
            center,
            ringset.rPosHouses,
            ringset.rPosHousesMin,
            lon,
            asc,
            0,
            degMin.degText,
            degMin.minText,
            palette.positions,
            fontUi,
            typography.anglePosition.degreeSize,
            typography.anglePosition.minuteSize,
            anglePositionClasses,
            style,
            showChartPositionMinutes(chart),
          );
        } else {
          const point = polar(center, ringset.rPosAscMC, lon, asc);
          components = layoutDegMinPair(
            measurer,
            point[0],
            point[1],
            degMin.degText,
            degMin.minText,
            palette.positions,
            fontUi,
            typography.anglePosition.degreeSize,
            typography.anglePosition.minuteSize,
            anglePositionClasses,
            style,
            showChartPositionMinutes(chart),
          );
        }
        addPositionComponents(`angle:${angleId}:position`, components);
      }

      if (hasHousePositionBand(chart)) {
        const housePositionClasses = {
          degree: "houses.inner.position.degree",
          sign: "houses.inner.position.sign",
          minute: "houses.inner.position.minute",
        } as const;
        const skipAsc = sameLongitude(drawingCusps(chart)[0], drawingAngles(chart).asc);
        const skipMc = sameLongitude(drawingCusps(chart)[9], drawingAngles(chart).mc);
        const houseIndices = isAngloWheel(chart)
          ? Array.from({ length: 12 }, (_, index) => index)
          : [0, 1, 2, 9, 10, 11];
        for (const houseIndex of houseIndices) {
          if (
            !isAngloWheel(chart)
            && ((skipAsc && houseIndex === 0) || (skipMc && houseIndex === 9))
          ) {
            continue;
          }
          const lon = drawingCusps(chart)[houseIndex];
          const degMin = chart.houses.cuspDegMin?.[houseIndex];
          if (!degMin) continue;
          let components: PositionedText[];
          if (isAngloWheel(chart)) {
            components = layoutAngloLongitudeRun(
              measurer,
              center,
              ringset.rPosHouses,
              lon,
              asc,
              degMin.degText,
              degMin.minText,
              chart,
              palette,
              fontUi,
              fontSignSymbols,
              typography.angloHousePosition,
              housePositionClasses,
              style,
            );
          } else if (isCompactWheel(chart) && ringset.rPosHousesMin) {
            components = layoutDegMinStack(
              measurer,
              center,
              ringset.rPosHouses,
              ringset.rPosHousesMin,
              lon,
              asc,
              0,
              degMin.degText,
              degMin.minText,
              palette.positions,
              fontUi,
              typography.housePosition.degreeSize,
              typography.housePosition.minuteSize,
              housePositionClasses,
              style,
            );
          } else {
            const point = polar(center, ringset.rPosHouses, lon, asc);
            components = layoutDegMinPair(
              measurer,
              point[0],
              point[1],
              degMin.degText,
              degMin.minText,
              palette.positions,
              fontUi,
              typography.housePosition.degreeSize,
              typography.housePosition.minuteSize,
              housePositionClasses,
              style,
            );
          }
          addPositionComponents(`house:${houseIndex + 1}:position`, components);
        }
      }
    }

    if (hasWheelRing(chart, "houses") && comparisonChart && showOuterHouseCusps) {
      const lineTolerance = Math.max(4, maxRadius * 0.008);
      const [innerCuspRadius, outerCuspRadius] = outerHouseCuspRadii(ringset, restrainedAngloComparison);
      if (outerCuspRadius) {
        drawingCusps(comparisonChart).forEach((cusp, index) => {
          pushStyleLineTarget(
            regions,
            "houses.outer.cusp",
            `outer-house:${index + 1}:cusp`,
            polar(center, innerCuspRadius, cusp, asc),
            polar(center, outerCuspRadius, cusp, asc),
            lineTolerance,
          );
        });
      }
      const outerHouseNameRadius =
        ringset.rOuterHouseName ?? ringset.rOuterArrow ?? ringset.rOuterASCMC;
      if (
        outerHouseNameRadius
        && (showOuterHouseBand || restrainedAngloComparison)
      ) {
        for (let index = 0; index < 12; index += 1) {
          pushStyleTextTarget(
            regions,
            "houses.outer.label",
            `outer-house:${index + 1}:label`,
            layoutHouseName(
              measurer,
              center,
              outerHouseNameRadius,
              asc,
              comparisonChart,
              index,
              fontUi,
              typography.outerHouseLabelSize,
              typography.outerLayoutUnit,
              style,
              "houses.outer.label",
            ),
          );
        }
      }
    }

    for (const mark of chart.surveilMarks ?? []) {
      const layout = layoutSurveilMark(
        measurer,
        center,
        ringset,
        asc,
        mark,
        palette,
        fontUi,
        fontSymbols,
        typography.outerLayoutUnit,
        style,
      );
      if (!layout) continue;
      pushStyleLineTarget(
        regions,
        "surveil.tick",
        `surveil:${mark.id}:tick`,
        layout.tickStart,
        layout.tickEnd,
        Math.max(4, maxRadius * 0.008),
      );
      pushStyleTextTarget(
        regions,
        layout.marker.classId,
        `surveil:${mark.id}:marker`,
        layout.marker,
      );
      if (layout.source) {
        pushStyleTextTarget(
          regions,
          "surveil.sourceLabel",
          `surveil:${mark.id}:source`,
          layout.source,
        );
      }
    }
  }

  // Outer-ring items (secondary_ring): every active item the chart draws,
  // projected to the outer-label radius band (graphchart.py:3879-4710,
  // priority 46). family + id + longitude + label drive the daemon objectId.
  const activeOuterItems = visibleOuterItems(snapshot);
  if (activeOuterItems.length > 0) {
    const outerHitRadius = Math.max(
      style.hit.outerRadiusMin,
      typography.outerLayoutUnit * style.hit.outerRadiusScale,
    );
    const outerItemsChart = comparisonChart ?? chart;
    const outerItemLayout = getOuterRingItemLayout(
      measurer, snapshot, center, ringset, asc, activeOuterItems, fontUi, fontSymbols,
      typography, outerItemsChart, palette, style, opts.outerLabelCollisionBounds,
    );
    const numbers = outerItemsChart.options.showOuterPositions ? getOuterItemNumberLayout(
      measurer, outerItemLayout, center, ringset, asc, outerItemsChart, palette,
      fontUi, fontSymbols, typography, style, opts,
    ) : undefined;
    for (let i = 0; i < outerItemLayout.items.length; i += 1) {
      const item = outerItemLayout.items[i];
      if (!Number.isFinite(pointAngle(item))) continue;
      const itemFontSize = outerRingItemFontSize(item, typography);
      const glyphLane = isOuterGlyphFamily(item.family);
      const {runs, x, y, w: textWidth, h: textHeight, shiftedLon} = outerRingItemPlacement(
        measurer, item, i, outerItemLayout, outerItemsChart, center, ringset, asc,
        palette, fontUi, fontSymbols, typography, width, style, opts.outerLabelCollisionBounds,
      );
      if (!runs.length || textWidth <= 0) continue;
      const pad = Math.max(
        hit.outerLabelPadMin,
        Math.round(itemFontSize * hit.outerLabelPadScale),
      );
      const nominalLabelBox = { x, y: y - textHeight / 2, w: textWidth, h: textHeight };
      const labelBox = glyphLane ? labelRunsInkBounds(measurer, runs, nominalLabelBox) : nominalLabelBox;
      const position = glyphLane ? numbers?.get(item) : undefined;
      const fullBox = position ? unionLabelBounds(labelBox, position) : labelBox;
      const left = fullBox.x - pad;
      const top = fullBox.y - pad;
      const boxWidth = fullBox.w + pad * 2;
      const boxHeight = fullBox.h + pad * 2;
      if (position && opts.includeStyleTargets) {
        position.components.forEach((row, index) => {
          pushStyleTextTarget(regions, row.classId, `secondary-position:${item.id}:${index}`, row);
        });
      }
      const ownerId = `secondary:${item.family}:${item.id}`;
      const leaderStart = polar(
        center,
        wheelOuterAttachmentRadius(ringset),
        pointAngle(item),
        asc,
      );
      const leaderEnd = polar(
        center,
        glyphLane
          ? outerGlyphLane(ringset, itemFontSize, typography, style).leaderRadius
          : ringset.rOuterLine,
        shiftedLon,
        asc,
      );
      if (opts.includeStyleTargets) {
        let runCursor = x;
        const runY = y - textHeight / 2;
        runs.forEach((run, runIndex) => {
          const [runWidth, runHeight] = measurer.textsize(run.text, {
            font: run.fontFamily,
            size: run.size,
            weight: run.weight,
            style: run.style,
            tracking: run.tracking,
          });
          if (run.classId) {
            pushStyleTextTarget(
              regions,
              run.classId,
              `${ownerId}:run:${runIndex}`,
              {
                x: runCursor,
                y: runY + (textHeight - runHeight) / 2,
                w: runWidth,
                h: runHeight,
              },
              { ownerId },
            );
          }
          runCursor += runWidth;
        });
        const secondaryClasses = resolveWheelSecondaryRingClassIds(item.family);
        if (secondaryClasses) {
          ([[leaderStart, leaderEnd] as [Pt, Pt]]).forEach(([start, end], segment) => pushStyleLineTarget(
            regions,
            secondaryClasses.leader,
            `${ownerId}:leader:${segment}`,
            start,
            end,
            Math.max(4, maxRadius * 0.008),
            ownerId,
          ));
        }
        if (
          item.motion
          && secondaryClasses?.motion
          && OUTER_BODY_GLYPH_FAMILIES.has(item.family)
        ) {
          const motionClass = secondaryClasses.motion;
          const motionSize = motionMarkerSize(
            chart,
            item.motion,
            typography.secondaryRing[motionClass]
              ?? typography.outerMotionSize,
            true,
          );
          const markerRadius =
            ringset.rOuterRetr
            ?? ringset.rOuterLine
              + typography.outerLayoutUnit
              * style.labels.outerMotionRadiusScale;
          const markerPoint = polar(center, markerRadius, shiftedLon, asc);
          const markerOffset =
            typography.outerLayoutUnit * style.labels.outerMotionOffsetScale;
          const motionPaint = {
            ...semanticTypographyPaint(
              style,
              motionClass,
              {
                font: fontUi,
                size: motionSize,
                color: runs[0]?.color ?? palette.textDim,
              },
            ),
            size: motionSize,
          };
          const [motionWidth, motionHeight] = measurer.textsize(
            item.motion,
            typographyTextOpts(motionPaint),
          );
          pushStyleTextTarget(
            regions,
            motionClass,
            `${ownerId}:motion`,
            {
              x: markerPoint[0] - markerOffset,
              y: markerPoint[1] - markerOffset,
              w: motionWidth,
              h: motionHeight,
            },
            { ownerId },
          );
        }
      }
      regions.push({
        kind: "secondary_ring",
        family: item.family,
        itemId: item.id,
        aspectKey: item.aspectKey,
        label: item.label,
        chartRole: item.role === "outer" ? "outer" : "primary",
        searchObjectId: item.searchObjectId,
        x: left + boxWidth / 2,
        y: top + boxHeight / 2,
        r: outerHitRadius,
        longitude: item.longitude,
        shape: "rect",
        left,
        top,
        width: boxWidth,
        height: boxHeight,
        segments: item.segments,
        leader: { start: leaderStart, end: leaderEnd },
        priority: priorities.secondaryRing,
      });
    }
  } else if (
    hasOuterRing
    && opts.includeStyleTargets
    && (chart.fixedStars?.length ?? 0) > 0
  ) {
    const fixedStarLayout = getFixedStarLayout(
      measurer,
      chart,
      center,
      ringset,
      asc,
      fontUi,
      typography,
      style,
    );
    const fontSize =
      typography.secondaryRing["secondaryRing.fixedStar.label"]
      ?? typography.outerLabelSize;
    const labels = fixedStarTextPlacements(measurer, center, ringset, asc,
      fixedStarLayout, fontUi, fontSize, typography.outerLayoutUnit, style);
    fixedStarLayout.stars.forEach((star, index) => {
      const ownerId = `secondary:fixed_stars:${star.name}`;
      pushStyleLineTarget(regions, "secondaryRing.fixedStar.leader", `${ownerId}:leader`,
        polar(center, wheelOuterAttachmentRadius(ringset), pointAngle(star), asc),
        polar(center, ringset.rOuterLine, pointAngle(star) + fixedStarLayout.shifts[index], asc),
        Math.max(4, maxRadius * .008), ownerId);
      pushStyleTextTarget(regions, "secondaryRing.fixedStar.label", `${ownerId}:label`, labels[index], {ownerId});
    });
  }

  const biwheelStyle = activeBiwheelStyle(snapshot);
  if (biwheelStyle) {
    applyBiwheelHitGeometry(regions, resolveBiwheelScene(snapshot, biwheelStyle, hitStyle, style, center, chartSize, maxRadius, asc,
      (text, font, size) => measurer.textsize(text, {font, size})[0]).layout);
  }
  if (style.presentation === "vintage-magazine" && !comparisonChart) {
    const vintageInput = vintageWheelInput(chart, center, ringset.r30, asc, style);
    applyVintageHitGeometry(regions, chart, layoutVintageWheel(vintageInput, vintageMeasureFrom(measurer)), vintageInput,
      Boolean(opts.includeStyleTargets));
  }
  return regions.filter(region => {
    if (["planet", "fortune", "vertex", "syzygy", "eclipse"].includes(region.kind)) {
      const track = "chartRole" in region && region.chartRole === "outer"
        ? "outer" : "inner";
      return hasWheelRing(chart, track === "outer" ? "outerBodies" : "bodies");
    }
    if (region.kind === "style_target") {
      if (region.classId.startsWith("bodies.inner.")) return hasWheelRing(chart, "bodies");
      if (region.classId.startsWith("bodies.outer.")) return hasWheelRing(chart, "outerBodies");
      if (region.classId.startsWith("houses.inner.position.")) return !isAngloWheel(chart) || hasWheelRing(chart, "cuspLabels");
      if (region.classId.startsWith("houses.inner.")) return hasWheelRing(chart, "houses");
      if (region.classId.startsWith("houses.outer.")) return hasWheelRing(chart, "outerHouses");
    }
    return true;
  }).map(region => {
    const source = "chartRole" in region && region.chartRole === "outer" ? snapshot.comparisonChart ?? chart : chart;
    const identity = {viewDocumentId: snapshot.document?.documentId,
      coordinateRevision: chart.coordinateFrame?.revision,
      coordinateMode: chart.coordinateFrame ? "ascensional" as const : "zodiacal" as const};
    if (region.kind === "angle") return {...region, ...identity, longitude: source.angles[region.angleId]};
    if (region.kind === "house" || region.kind === "cusp") {
      return {...region, ...identity, longitude: source.houses.cusps[region.houseIndex - 1]};
    }
    return {...region, ...identity};
  }).map(region => style.presentation === "traditional-morinus" && chart.options.showInformation
    && region.kind === "aspect"
    ? {...region, excludedDisc: {x: center[0], y: center[1], r: ringset.rBase}}
    : region);
}

export function findHitRegion(
  regions: ChartHitRegion[],
  mouseX: number,
  mouseY: number,
): ChartHitRegion | null {
  // Port of graphchart hit-test resolution: higher priority wins on overlap
  // (smaller targets like outer-ring labels/aspect glyphs sit above lines and
  // signs); distance breaks ties at equal priority.
  let best: ChartHitRegion | null = null;
  let bestPriority = -Infinity;
  let bestDist = Infinity;
  for (const region of regions) {
    if (region.excludedDisc && Math.hypot(mouseX - region.excludedDisc.x,
      mouseY - region.excludedDisc.y) < region.excludedDisc.r) continue;
    if (region.styleOnly) continue;
    // Per-shape hit test → (inside, distSq-for-tie-break). Default is the disc
    // test on (region.x, region.y, region.r); sign sectors and aspect lines
    // override it (graphchart shapes: 'sector' / 'line').
    let inside = false;
    let distSq: number;
    if (region.kind === "sign" || region.kind === "term" || region.kind === "decan") {
      // Full 30-deg sector (graphchart._register_sector_hover_region). Test the
      // radial band and the angular wedge by inverting polar() to recover the
      // mouse's (radius, ecliptic longitude).
      const sdx = mouseX - region.cx;
      const sdy = mouseY - region.cy;
      const radius = Math.hypot(sdx, sdy);
      // atan2(-screenDy, dx) === the polar() astro angle; lon = deg(astro)-180+asc.
      // On a house wheel that recovers the DRAWING longitude, so unproject it
      // back to the ecliptic before testing the sign wedge.
      const lon = region.asc.projection.unproject(
        normalize((Math.atan2(-sdy, sdx) * 180) / Math.PI - 180 + region.asc.rotation),
      );
      const inBand = radius >= region.innerRadius && radius <= region.outerRadius;
      const span = normalize(lon - region.startLon);
      const wedgeSize = normalize(region.endLon - region.startLon || 30);
      const inWedge = span >= 0 && (region.kind === "sign" ? span <= wedgeSize : span < wedgeSize);
      inside = inBand && inWedge;
      // Tie-break by distance to the sign-glyph centre.
      const gx = mouseX - region.x;
      const gy = mouseY - region.y;
      distSq = gx * gx + gy * gy;
    } else if (
      region.left != null &&
      region.top != null &&
      region.width != null &&
      region.height != null
    ) {
      const left = region.left;
      const top = region.top;
      const width = region.width;
      const height = region.height;
      inside = mouseX >= left && mouseX <= left + width && mouseY >= top && mouseY <= top + height;
      const cx = left + width / 2;
      const cy = top + height / 2;
      const dx = mouseX - cx;
      const dy = mouseY - cy;
      distSq = dx * dx + dy * dy;
    } else if (
      (
        region.kind === "aspect"
        || region.kind === "drishti"
        || region.kind === "angle"
        || region.kind === "cusp"
      ) &&
      region.shape === "line"
    ) {
      // True point-to-segment proximity over the whole stroke
      // (graphchart._register_line_hover_region). Angle rays additionally keep
      // their endpoint disc so the former AC/MC arrow-tip target is unchanged.
      const x1 = region.x1 ?? region.x;
      const y1 = region.y1 ?? region.y;
      const x2 = region.x2 ?? region.x;
      const y2 = region.y2 ?? region.y;
      const tol = region.tolerance ?? 4;
      const vx = x2 - x1;
      const vy = y2 - y1;
      const lenSq = vx * vx + vy * vy;
      let t = lenSq > 0 ? ((mouseX - x1) * vx + (mouseY - y1) * vy) / lenSq : 0;
      t = Math.max(0, Math.min(1, t));
      const px = x1 + vx * t;
      const py = y1 + vy * t;
      const ddx = mouseX - px;
      const ddy = mouseY - py;
      const segmentDistSq = ddx * ddx + ddy * ddy;
      if (region.kind === "angle") {
        const tipDx = mouseX - region.x;
        const tipDy = mouseY - region.y;
        const tipDistSq = tipDx * tipDx + tipDy * tipDy;
        distSq = Math.min(segmentDistSq, tipDistSq);
        inside = segmentDistSq <= tol * tol || tipDistSq <= region.r * region.r;
      } else {
        distSq = segmentDistSq;
        inside = segmentDistSq <= tol * tol;
      }
    } else {
      const dx = mouseX - region.x;
      const dy = mouseY - region.y;
      distSq = dx * dx + dy * dy;
      inside = distSq <= region.r * region.r;
      // midband_empty is an annulus: also require the point be OUTSIDE the inner
      // radius (the empty band between the aspect circle and the planet ring).
      if (inside && region.kind === "midband_empty" && distSq < region.rInner * region.rInner) {
        inside = false;
      }
    }
    if (!inside) continue;
    const priority = region.priority ?? 0;
    if (priority > bestPriority || (priority === bestPriority && distSq < bestDist)) {
      best = region;
      bestPriority = priority;
      bestDist = distSq;
    }
  }
  return best;
}

export function drawChart(draw: CanvasDraw, chart: Chart, opts: DrawOptions) {
  drawSnapshotLayer(
    draw,
    {
      primaryChart: chart,
      displayDatetime: chart.meta.datetime,
      renderVariant: "round-classic",
      overlayRenderMode: "full",
      outerRingMode: "none",
    },
    "geometry",
    opts,
  );
  drawSnapshotLayer(
    draw,
    {
      primaryChart: chart,
      displayDatetime: chart.meta.datetime,
      renderVariant: "round-classic",
      overlayRenderMode: "full",
      outerRingMode: "none",
    },
    "dynamic",
    opts,
  );
}

const loadedChartFontKeys = new Set<string>();
const pendingChartFontLoads = new Map<string, Promise<void>>();

function chartFontKey(
  fontText?: string,
  fontSymbols?: string,
  additionalFonts: readonly string[] = [],
): string {
  const text = (fontText || DEFAULT_MORINUS_TEXT_FONT).replace(/\s+/g, " ").trim();
  const symbols = (fontSymbols || DEFAULT_SYMBOL_FONT).replace(/\s+/g, " ").trim();
  const extras = [...new Set(
    additionalFonts
      .map((font) => font.replace(/\s+/g, " ").trim())
      .filter(Boolean),
  )].sort();
  return [text, symbols, ...extras].join("\u0000");
}

export function chartFontsAreReady(
  fontText?: string,
  fontSymbols?: string,
  additionalFonts: readonly string[] = [],
): boolean {
  return loadedChartFontKeys.has(chartFontKey(fontText, fontSymbols, additionalFonts));
}

export function warmChartFonts(fontText?: string, fontSymbols?: string): void {
  void awaitFonts(fontText, fontSymbols);
}

export async function awaitFonts(
  fontText?: string,
  fontSymbols?: string,
  additionalFonts: readonly string[] = [],
): Promise<void> {
  const key = chartFontKey(fontText, fontSymbols, additionalFonts);
  if (typeof document === "undefined") {
    loadedChartFontKeys.add(key);
    return;
  }
  if (!("fonts" in document) || !document.fonts?.load) {
    loadedChartFontKeys.add(key);
    return;
  }
  if (loadedChartFontKeys.has(key)) {
    return;
  }
  const [textFont, symbolFont, ...roleFonts] = key.split("\u0000");
  const pending = pendingChartFontLoads.get(key);
  if (pending) {
    await pending;
    return;
  }
  // Imported glyph sets register at runtime; wait for those the stack names
  // so the first paint is not a fallback paint that never repaints.
  const assetSets = fontStackFamilies(symbolFont || DEFAULT_SYMBOL_FONT).filter(isAssetGlyphSetFamily);
  const loadAll = () => Promise.allSettled([
    // One load per stack fetches every face of it the sample text reaches:
    // the per-kind glyph sets (unicode-range limited) and AriesMorinus.
    document.fonts.load(`32px ${symbolFont || DEFAULT_SYMBOL_FONT}`, SYMBOL_FONT_SAMPLE_TEXT),
    ...roleFonts.map((font) => document.fonts.load(`32px ${font}`)),
    document.fonts.load('14px "FreeSans"'),
    document.fonts.load('700 14px "FreeSans"'),
    document.fonts.load('14px "AriesDignityFace"', "𝑭"),
    document.fonts.load(`14px ${textFont}`),
    document.fonts.load(`700 14px ${textFont}`),
  ]);
  const loadPromise = (assetSets.length
    ? Promise.all(assetSets.map((family) => glyphSetFaceSettled(family))).then(loadAll)
    : loadAll()
  ).then(() => {
    loadedChartFontKeys.add(key);
    pendingChartFontLoads.delete(key);
  }).catch((err) => {
    pendingChartFontLoads.delete(key);
    throw err;
  });
  pendingChartFontLoads.set(key, loadPromise);
  await loadPromise;
}
