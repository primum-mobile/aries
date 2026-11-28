// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Canvas pieces shared by the astrolabe's two plate projections (the
// stereographic astrolabe and the polar azimuthal equidistant plate): the
// projection-space mapping, the graduated limb and the rete arc on it. Chart
// information and the primary-direction rows are DOM corners
// (astrolabe-corners.tsx). The daemon owns every value drawn here.

import type { AstrolabeRenderStyle } from "@/lib/chart/astrolabe-render-style";
import { CanvasDraw } from "@/lib/chart/canvas-draw";
import type { AstrolabeAsterisms, AstrolabeStarPointer, AstrolabeZodiacDivision } from "@/lib/daemon/client";
import type { HoverRegion } from "@/stores/workspace-store";
import { resolveAstrolabeStrokeWidths } from "@/lib/chart/astrolabe-render-style";
import { resolveChartPaintTarget } from "@/lib/chart/outer-glyph-lane";
import { ANGLO_WHEEL_GEOMETRY_PROFILE } from "@/lib/chart/wheel-render-style";

/** A painted point the pointer can hover: its CSS-pixel centre and the
 * daemon-supplied caption (localized name, chart-zodiac position). */
export type AstrolabeHoverTarget = {
  x: number;
  y: number;
  width?: number;
  height?: number;
  name: string;
  detail?: string;
  /** Keep the coordinate-role caption visible while retaining inspector intent. */
  pdReprojection?: boolean;
  /** A PD significator mark on the natal ring: clicking it toggles its focus. */
  pdSignificator?: string;
  position?: string;
  inspector?: { kind: "planet"; seId: number } | { kind: "fixed_star"; code: string; longitude: number } | { kind: "fortune"; longitude: number }
    | { kind: "angle"; angleId: AstrolabeAngleId }
    | Extract<HoverRegion, { kind: "term" | "decan" }>;
};

export type AstrolabeAngleId = "asc" | "dsc" | "mc" | "ic";
const ANGLE_IDS: Record<string, AstrolabeAngleId> = {
  "angle:asc": "asc", "angle:dsc": "dsc", "angle:mc": "mc", "angle:ic": "ic",
};

/**
 * The chart's own angle behind a plate angle mark (`angle:mc`), for the
 * wheel's daemon-built angle flag. Only while the rete stands at the chart's
 * RAMC (`delta` 0: chart time, or an unturned rete): a turned rete's angles
 * are directed points the chart does not hold, captioned with the daemon's
 * name and position instead.
 */
export function angleInspector(id: string | undefined, delta: number | undefined): AstrolabeHoverTarget["inspector"] {
  const angleId = id ? ANGLE_IDS[id] : undefined;
  return angleId && (delta ?? 0) === 0 ? { kind: "angle", angleId } : undefined;
}

/** Display-only grab geometry, published with the coherent plate paint. */
export type AstrolabeReteSurface = {
  center: [number, number];
  viewport?: ViewRect;
  /** In a rectangular projection a gesture still turns about the celestial pole. */
  retePoint?: (x: number, y: number) => [number, number];
  screenPoint?: (x: number, y: number) => [number, number];
  band?: { x: number; y: number; inner: number; outer: number; padding?: number };
  rings: Array<{ x: number; y: number; inner: number; outer: number; padding?: number }>;
  segments: Array<[number, number, number, number, number?, number?]>;
  markers: Array<{ x: number; y: number; size: number }>;
  /** Growth of every grab clearance under zoom (`astrolabeGrabZoom`), 1 when fitted. */
  grab?: number;
  /** Set only while a solid (100%) earth is drawn in front: true where the
   * ground hides the rete, so only visible rete starts a time drag. */
  ground?: (x: number, y: number) => boolean;
};

export function createAstrolabeReteSurface(): AstrolabeReteSurface {
  return { center: [0, 0], rings: [], segments: [], markers: [] };
}

/** Renderers publish continuous bands and their edge clearances. Individual
 * glyph targets retain a five-pixel margin; outer rulers own their padding.
 * Every clearance (CSS px) grows by the surface's zoom grab factor, so a
 * zoomed rete is never harder to take hold of than the fitted one. */
export function hitAstrolabeRete(surface: AstrolabeReteSurface, x: number, y: number, zodiacPad = 5): boolean {
  settleAstrolabeReteSurface(surface);
  if (surface.viewport && !pointInView(surface.viewport, x, y)) return false;
  if (surface.ground?.(x, y)) return false;
  const relative = surface.retePoint?.(x, y) ?? [x - surface.center[0], y - surface.center[1]];
  if (Math.hypot(...relative) < 16) return false;
  const grab = Math.max(1, surface.grab ?? 1);
  for (const marker of surface.markers) {
    const half = marker.size / 2 + zodiacPad * grab;
    if (Math.abs(x - marker.x) <= half && Math.abs(y - marker.y) <= half) return true;
  }
  for (const { x: cx, y: cy, inner, outer, padding = 8 } of surface.rings) {
    const radius = Math.hypot(x - cx, y - cy);
    if (radius >= inner - padding * grab && radius <= outer + padding * grab) return true;
  }
  if (surface.band) {
    const { x: cx, y: cy, inner, outer, padding = zodiacPad } = surface.band;
    const radius = Math.hypot(x - cx, y - cy);
    if (radius >= inner - padding * grab && radius <= outer + padding * grab) return true;
  }
  for (const [ax, ay, bx, by, halfWidth = 0, padding = zodiacPad] of surface.segments) {
    const reach = padding * grab + halfWidth + 1e-6; // Include the exact edge despite floating-point roundoff.
    if (x < Math.min(ax, bx) - reach || x > Math.max(ax, bx) + reach
      || y < Math.min(ay, by) - reach || y > Math.max(ay, by) + reach) continue;
    const dx = bx - ax, dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const along = lengthSquared > 0 ? Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSquared)) : 0;
    if (Math.hypot(x - ax - along * dx, y - ay - along * dy) <= reach) return true;
  }
  return false;
}

/** Even-odd crossing parity of a point against closed screen polygons. */
export function insideEvenOdd(polygons: ReadonlyArray<ReadonlyArray<readonly [number, number]>>, x: number, y: number): boolean {
  let inside = false;
  for (const polygon of polygons) {
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const [xi, yi] = polygon[i], [xj, yj] = polygon[j];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** Signed clockwise travel in screen coordinates, continuous across ±π. */
export function astrolabeReteTurn(previousAngle: number, nextAngle: number): number {
  const delta = nextAngle - previousAngle;
  const turn = Math.atan2(Math.sin(delta), Math.cos(delta)) * 180 / Math.PI;
  return Math.abs(turn) < 1e-10 ? 0 : turn;
}

/** Both plate projections use the chart wheel's semantic division identity. */
export function divisionHoverTarget(
  entry: AstrolabeZodiacDivision,
  kind: "term" | "decan",
  x: number,
  y: number,
  size: number,
  name: string,
): AstrolabeHoverTarget {
  const region = { signIndex: entry.sign, rulerSeId: entry.planetId, longitude: (entry.start + entry.end) / 2 };
  return { x, y, width: size, height: size, name,
    inspector: kind === "term" ? { kind, ...region } : { kind, ...region, decanIndex: entry.index } };
}

/** Nearest hover target within `radius` CSS px of (x, y). */
export function findHoverTarget(
  targets: readonly AstrolabeHoverTarget[],
  x: number,
  y: number,
  radius: number,
): AstrolabeHoverTarget | null {
  let best: AstrolabeHoverTarget | null = null;
  let bestDistance = radius;
  for (const target of targets) {
    const dx = Math.max(0, Math.abs(target.x - x) - (target.width ?? 0) / 2);
    const dy = Math.max(0, Math.abs(target.y - y) - (target.height ?? 0) / 2);
    const distance = Math.hypot(dx, dy);
    if (distance <= bestDistance) {
      best = target;
      bestDistance = distance;
    }
  }
  return best;
}

/** What a hover target points at, independent of where this paint put it. */
function hoverTargetIdentity(target: AstrolabeHoverTarget): string {
  const inspector = target.inspector;
  const object = !inspector ? null
    : inspector.kind === "planet" ? inspector.seId
      : inspector.kind === "fixed_star" ? inspector.code
        : inspector.kind === "fortune" ? null
          : inspector.kind === "angle" ? inspector.angleId
            : [inspector.signIndex, "decanIndex" in inspector ? inspector.decanIndex : null];
  return JSON.stringify([target.name, inspector?.kind ?? null, object,
    target.pdReprojection ?? false, target.pdSignificator ?? null]);
}

/**
 * The hovered object's target on a new paint, nearest where it was (a body
 * has a sphere and a glyph target), as the wheel carries its tracked flag
 * across a stepped repaint; null when the object is no longer painted. The
 * eager targets are searched first, so a hovered body never builds the
 * deferred star targets.
 */
export function followHoverTarget(
  targets: AstrolabeHoverTarget[],
  hovered: AstrolabeHoverTarget,
): AstrolabeHoverTarget | null {
  const identity = hoverTargetIdentity(hovered);
  const nearest = (list: readonly AstrolabeHoverTarget[]) => {
    let best: AstrolabeHoverTarget | null = null;
    let bestDistance = Infinity;
    for (const target of list) {
      if (hoverTargetIdentity(target) !== identity) continue;
      const distance = Math.hypot(target.x - hovered.x, target.y - hovered.y);
      if (distance < bestDistance) {
        best = target;
        bestDistance = distance;
      }
    }
    return best;
  };
  return nearest(targets) ?? nearest(resolveAstrolabeHoverTargets(targets));
}

export type StarLabelMode = "all" | "settings" | "none";

/** One semantic identity for field, marked and asterism star hit targets. */
export function starHoverTarget(
  star: Pick<AstrolabeStarPointer, "name" | "lon" | "position"> & { nom: string },
  x: number,
  y: number,
  radius: number,
): AstrolabeHoverTarget {
  return { x, y, width: radius * 2, height: radius * 2,
    name: star.name, detail: star.nom, position: star.position,
    inspector: { kind: "fixed_star", code: star.nom, longitude: star.lon } };
}

/** The caller supplies its plate clip; both projections use the same ink. */
export function drawAsterisms(
  draw: CanvasDraw,
  layout: Layout,
  view: ViewRect,
  figures: AstrolabeAsterisms | undefined,
  style: AstrolabeRenderStyle,
  size: number,
  zoom: number,
  hoverTargets: AstrolabeHoverTarget[],
  lazyTargets = false,
) {
  if (!figures) return;
  const ctx = draw.ctx;
  ctx.save();
  ctx.strokeStyle = style.palette.starFaint;
  ctx.lineWidth = resolveAstrolabeStrokeWidths(style, size, zoom).fine;
  ctx.globalAlpha = style.markers.starFaintOpacity;
  ctx.beginPath();
  for (const path of figures.paths) {
    traceAstrolabePolyline(ctx, path.map(([x, y]) => mapPoint(layout, x, y)), view, layout.wrap);
  }
  ctx.stroke();
  ctx.restore();
  const radius = Math.max(style.markers.starRadiusMin, size / style.markers.starRadiusDivisor)
    * astrolabeZoomMetrics(zoom, style).star * 2.5;
  const visible = (each: (star: AstrolabeAsterisms["stars"][number], x: number, y: number, radius: number) => void) => {
    for (const star of figures.stars) {
      const [x, y] = mapPoint(layout, star.x, star.y);
      const metrics = starPointerMetrics(radius, star.mag, 0, style);
      if (starPointerInView(view, x, y, metrics, "")) each(star, x, y, metrics.radius);
    }
  };
  const stars: StarPointerPaint[] = [];
  visible((star, x, y) => stars.push({ x, y, baseRadius: radius, mag: star.mag, name: "", labelSize: 0 }));
  drawStarPointers(draw, stars, style);
  deferHoverTargets(hoverTargets, lazyTargets, () => {
    const targets: AstrolabeHoverTarget[] = [];
    visible((star, x, y, r) => targets.push(starHoverTarget(star, x, y, r)));
    return targets;
  });
}

/** Whether a star pointer carries its name under the chosen label mode. */
export function starLabelShown(mode: StarLabelMode | undefined, inSettings: boolean | undefined): boolean {
  if (mode === "none") return false;
  if (mode === "all") return true;
  return Boolean(inSettings);
}

/** Star size by visual magnitude, after d3-celestial's exponential mapping
 * (r = base * exp(-k * (mag - m0))): magnitude 1 draws at the base size,
 * each brighter magnitude ~1.35x larger, clamped to the style's range.
 * Unknown magnitude draws as a star at the bright limit. */
export function starMagnitudeScale(
  mag: number | null | undefined,
  markers: AstrolabeRenderStyle["markers"],
): number {
  const m = mag == null || !Number.isFinite(mag) ? markers.starBrightLimit : mag;
  const scale = Math.exp(-markers.starMagnitudeExponent * (m - 1));
  return Math.min(markers.starScaleMax, Math.max(markers.starScaleMin, scale));
}

/** Screen-space metrics shared by painting, viewport culling and hover bounds. */
export function starPointerMetrics(
  baseRadius: number,
  mag: number | null | undefined,
  labelSize: number,
  style: AstrolabeRenderStyle,
  forceGlyph = false,
): Readonly<{ radius: number; bright: boolean; labelSize: number; labelOffset: number }> {
  const { markers } = style;
  const magnitudeRadius = baseRadius * starMagnitudeScale(mag, markers);
  const bright = forceGlyph || mag == null || !Number.isFinite(mag) || mag <= markers.starBrightLimit;
  return {
    radius: bright ? magnitudeRadius : Math.max(markers.starRadiusMin * 0.75, magnitudeRadius * 0.45),
    bright,
    labelSize: bright ? labelSize : labelSize * 0.85,
    labelOffset: Math.max(magnitudeRadius, 2) * 1.3,
  };
}

/** Conservative culling before text measurement: names extend to the right,
 * and a two-em allowance per character also covers long/localized names. */
export function starPointerInView(
  view: ViewRect,
  x: number,
  y: number,
  metrics: ReturnType<typeof starPointerMetrics>,
  label: string,
): boolean {
  const rightReach = Math.max(metrics.radius, label ? metrics.labelOffset + label.length * metrics.labelSize * 2 : 0);
  const verticalReach = Math.max(metrics.radius, metrics.labelSize);
  return x + rightReach >= view.x0 && x - metrics.radius <= view.x1
    && y + verticalReach >= view.y0 && y - verticalReach <= view.y1;
}

/** A fixed star at its magnitude. Bright stars (at or above the style's
 * bright limit) are four-pointed pointers with their engraved name, like a
 * real astrolabe rete; fainter stars are dots in the faint star colour that
 * also fade toward magnitude 6 (Astrolog's grey ramp, Stellarium's
 * fade-instead-of-vanish). `forceGlyph` keeps a user-marked star a pointer. */
export function drawStarPointer(
  draw: CanvasDraw,
  x: number,
  y: number,
  baseRadius: number,
  mag: number | null | undefined,
  name: string,
  labelSize: number,
  style: AstrolabeRenderStyle,
  forceGlyph = false,
) {
  const { markers, palette } = style;
  const metrics = starPointerMetrics(baseRadius, mag, labelSize, style, forceGlyph);
  const { radius, bright } = metrics;
  const ctx = draw.ctx;
  ctx.save();
  if (bright) {
    const inner = radius * 0.35;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? radius : inner;
      const a = (Math.PI / 4) * i - Math.PI / 2;
      const px = x + Math.cos(a) * r;
      const py = y + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = palette.star;
    ctx.fill();
  } else {
    // Linear fade from the bright limit to magnitude 6, floored so the
    // faintest catalogue stars stay visible on the plate.
    const span = Math.max(0.1, 6 - markers.starBrightLimit);
    const t = Math.min(1, Math.max(0, ((mag as number) - markers.starBrightLimit) / span));
    ctx.globalAlpha = 1 - t * (1 - markers.starFaintOpacity);
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = palette.starFaint;
    ctx.fill();
  }
  ctx.restore();
  if (name) {
    ctx.save();
    if (!bright) ctx.globalAlpha = Math.max(markers.starFaintOpacity, 0.6);
    draw.text([x + metrics.labelOffset, y], name, {
      size: metrics.labelSize,
      fill: bright ? palette.star : palette.starFaint,
      align: "left",
      baseline: "middle",
      // The name glides with its (unsnapped) star shape.
      pixelSnap: false,
    });
    ctx.restore();
  }
}

export type AstrolabeLabelBox = { x: number; y: number; width: number; height: number };

/** Each canvas remembers the slot every label used last frame, so labels
 * hold still while time runs instead of re-solving from scratch. */
export type AstrolabeLabelMemory = Map<string, number>;
const labelMemories = new WeakMap<HTMLCanvasElement, AstrolabeLabelMemory>();
export function astrolabeLabelMemory(canvas: HTMLCanvasElement): AstrolabeLabelMemory {
  let memory = labelMemories.get(canvas);
  if (!memory) labelMemories.set(canvas, memory = new Map());
  return memory;
}

/** How a label keeps last frame's slot. */
export type AstrolabeLabelSticky = {
  memory: AstrolabeLabelMemory;
  id: string;
  /** Px a held slot may be intruded on before it moves, and the extra
   * clearance the default slot needs before a moved label returns. */
  hold: number;
  /** Top-left of the default slot; right of the marker when absent. */
  preferred?: readonly [number, number];
};

/**
 * A bounded choice of nearby placements; markers keep their true position.
 * Slots are fixed (default, right, left, above, below, diagonals). With
 * `sticky`, a label keeps last frame's slot until it is really overlapped,
 * and goes back to its default only once that is clear by a margin.
 */
export function localLabelBox(
  px: number,
  py: number,
  width: number,
  height: number,
  gap: number,
  viewport: AstrolabeLabelBox,
  occupied: readonly AstrolabeLabelBox[],
  margin: number,
  sticky?: AstrolabeLabelSticky,
): AstrolabeLabelBox {
  const right = px + gap;
  const left = px - gap - width;
  const below = py + gap;
  const above = py - gap - height;
  const centeredX = px - width / 2;
  const centeredY = py - height / 2;
  const slots: ReadonlyArray<readonly [number, number]> = [
    sticky?.preferred ?? [right, centeredY], [right, centeredY], [left, centeredY],
    [centeredX, above], [centeredX, below], [right, above], [right, below], [left, above], [left, below],
  ];
  const boxAt = (slot: number): AstrolabeLabelBox => ({
    x: Math.max(viewport.x, Math.min(viewport.x + viewport.width - width, slots[slot][0])),
    y: Math.max(viewport.y, Math.min(viewport.y + viewport.height - height, slots[slot][1])),
    width, height,
  });
  const overlap = (box: AstrolabeLabelBox, m: number) => {
    let area = 0;
    for (const other of occupied) {
      area += Math.max(0, Math.min(box.x + width + m, other.x + other.width) - Math.max(box.x - m, other.x))
        * Math.max(0, Math.min(box.y + height + m, other.y + other.height) - Math.max(box.y - m, other.y));
    }
    return area;
  };
  const previous = sticky?.memory.get(sticky.id);
  const hold = sticky?.hold ?? 0;
  let chosen = -1;
  if (previous !== undefined && previous < slots.length) {
    if (previous !== 0 && overlap(boxAt(0), margin + hold) === 0) chosen = 0;
    else if (overlap(boxAt(previous), margin - hold) === 0) chosen = previous;
  }
  if (chosen < 0) {
    let bestOverlap = Infinity;
    for (let slot = 0; slot < slots.length; slot++) {
      const area = overlap(boxAt(slot), margin);
      if (area < bestOverlap) {
        chosen = slot;
        bestOverlap = area;
        if (area === 0) break;
      }
    }
  }
  sticky?.memory.set(sticky.id, chosen);
  return boxAt(chosen);
}

/**
 * Frame and angle labels (Zenith, East point, Equator, Asc, MC...) never
 * choose between slots: each holds one fixed offset from its anchor, so it
 * moves only as smoothly as the anchor does. Where body markers or body labels
 * cover it, it fades in proportion to the covered share of its box, down to
 * `1 - fade` when fully covered. The alpha is continuous in the box position.
 */
export function astrolabeCalmLabelAlpha(
  box: AstrolabeLabelBox,
  obstacles: readonly AstrolabeLabelBox[],
  fade: number,
): number {
  const area = box.width * box.height;
  if (!(area > 0) || !obstacles.length) return 1;
  let covered = 0;
  for (const other of obstacles) {
    covered += Math.max(0, Math.min(box.x + box.width, other.x + other.width) - Math.max(box.x, other.x))
      * Math.max(0, Math.min(box.y + box.height, other.y + other.height) - Math.max(box.y, other.y));
  }
  return 1 - Math.min(1, Math.max(0, fade)) * Math.min(1, covered / area);
}

/** The text box `draw.text` fills for one line at `size` (height = size). */
export function astrolabeTextBox(
  x: number, y: number, width: number, size: number,
  align: CanvasTextAlign = "left", baseline: CanvasTextBaseline = "top",
): AstrolabeLabelBox {
  const left = align === "center" ? x - width / 2 : align === "right" || align === "end" ? x - width : x;
  const top = baseline === "middle" ? y - size / 2
    : baseline === "top" || baseline === "hanging" ? y
      : baseline === "bottom" || baseline === "ideographic" ? y - size : y - size * 0.8;
  return { x: left, y: top, width, height: size };
}

/** One calm label: fixed position, faded where bodies cover it. */
export function drawAstrolabeCalmLabel(
  draw: CanvasDraw,
  point: readonly [number, number],
  text: string,
  options: { size: number; fill: string; font?: string; align?: CanvasTextAlign; baseline?: CanvasTextBaseline; pixelSnap?: boolean },
  obstacles: readonly AstrolabeLabelBox[],
  fade: number,
): AstrolabeLabelBox | null {
  if (!text) return null;
  const width = draw.textsize(text, { font: options.font, size: options.size })[0];
  const box = astrolabeTextBox(point[0], point[1], width, options.size, options.align, options.baseline);
  draw.text([point[0], point[1]], text, { ...options, opacity: astrolabeCalmLabelAlpha(box, obstacles, fade) });
  return box;
}

export type Layout = {
  cx: number; // NCP screen x
  cy: number; // NCP screen y
  scale: number; // px per R_eq unit
  scaleY?: number; // vertical px per unit when the plate is rectangular
  project?: (x: number, y: number) => [number, number];
  wrap?: { left: number; width: number };
};

/** Display zoom over the fitted plate: screen = fitted * k + (x, y). Settled
 * viewport state is saved in normalized form per radix; it does not alter
 * astrology, the rete arc or export semantics. Geometry follows k, symbols
 * use their gentler growth curves, and stroke widths stay in CSS pixels. */
export type AstrolabeZoom = { k: number; x: number; y: number };

export const ASTROLABE_ZOOM_IDENTITY: AstrolabeZoom = { k: 1, x: 0, y: 0 };
export const ASTROLABE_ZOOM_MAX = 12;

/** Quiet close-up detail shared by polar degree labels and PD point glyphs. */
export function astrolabeZoomDetail(k: number): Readonly<{ size: number; opacity: number }> {
  const zoom = Math.max(2, Number.isFinite(k) ? k : 2);
  return {
    size: Math.min(9, 7.5 * Math.pow(zoom / 2, 0.2)),
    opacity: Math.min(1, (zoom - 2) / 0.8) * 0.68,
  };
}

/** The small sign glyph on the bare ecliptic (Zodiac ring off) grows with zoom
 * on a power law, even per zoom step (log size linear in log zoom): today's
 * size at 1x, the term glyph's band-fitted size at full zoom. Term glyphs
 * follow the geometry (linear in zoom), so the sign closes in on them
 * steadily and meets them only at full zoom. */
export function astrolabeBareSignGlyphSize(baseAt1x: number, termAt1x: number, k: number): number {
  const zoom = Math.min(ASTROLABE_ZOOM_MAX, Math.max(1, Number.isFinite(k) ? k : 1));
  const termAtMax = termAt1x * ASTROLABE_ZOOM_MAX;
  if (!(baseAt1x > 0) || !(termAtMax > baseAt1x)) return baseAt1x;
  return baseAt1x * Math.pow(termAtMax / baseAt1x, Math.log(zoom) / Math.log(ASTROLABE_ZOOM_MAX));
}

/** Depth inward from the ecliptic to the centre of a bare-ecliptic sign glyph
 * (Zodiac ring off). Under a term or decan ring the glyph is centred in the
 * free gap between the ruler's inner edge and the ring's outer edge; with
 * nothing below, it follows the ruler after a small clearance. */
export function astrolabeBareSignDepth(gap: {
  rulerEdge: number; ringEdge: number | null; clearance: number; glyphSize: number;
}): number {
  if (gap.ringEdge !== null && gap.ringEdge > gap.rulerEdge) return (gap.rulerEdge + gap.ringEdge) / 2;
  return gap.rulerEdge + gap.clearance + gap.glyphSize * 0.7;
}

/** Geometry follows the full zoom. Identifying symbols grow more slowly, so
 * close body/degree contacts separate while their marks become easier to see. */
export function astrolabeZoomMetrics(k: number, style: AstrolabeRenderStyle): Readonly<{
  sphere: number;
  glyph: number;
  star: number;
  starLabel: number;
  houseNumber: number;
}> {
  const zoom = Math.min(ASTROLABE_ZOOM_MAX, Math.max(1, Number.isFinite(k) ? k : 1));
  const grow = ({ exponent, cap }: { exponent: number; cap: number }) => (
    Math.max(1, Math.min(cap, Math.pow(zoom, exponent)))
  );
  return {
    sphere: grow(style.zoom.sphere),
    glyph: grow(style.zoom.glyph),
    star: grow(style.zoom.star),
    starLabel: grow(style.zoom.starLabel),
    houseNumber: grow(style.zoom.houseNumber),
  };
}

/** Clamp the zoom range and keep the fitted viewport covered, so panning can
 * never slide the plate out of view. */
export function clampAstrolabeZoom(
  zoom: AstrolabeZoom, cssW: number, cssH: number, bounds?: ViewRect,
): AstrolabeZoom {
  const k = Math.min(ASTROLABE_ZOOM_MAX, Math.max(1, Number.isFinite(zoom.k) ? zoom.k : 1));
  if (k === 1) return ASTROLABE_ZOOM_IDENTITY;
  const remaining = 1 - k;
  const x = Math.min(bounds ? bounds.x0 * remaining : 0, Math.max((bounds?.x1 ?? cssW) * remaining, zoom.x));
  const y = Math.min(bounds ? bounds.y0 * remaining : 0, Math.max((bounds?.y1 ?? cssH) * remaining, zoom.y));
  return { k, x, y };
}

/** Zoom by `factor` keeping the screen point (px, py) fixed. */
export function zoomAstrolabeAt(
  zoom: AstrolabeZoom,
  factor: number,
  px: number,
  py: number,
  cssW: number,
  cssH: number,
  bounds?: ViewRect,
): AstrolabeZoom {
  const k = Math.min(ASTROLABE_ZOOM_MAX, Math.max(1, zoom.k * factor));
  const f = k / zoom.k;
  return clampAstrolabeZoom({ k, x: px - (px - zoom.x) * f, y: py - (py - zoom.y) * f }, cssW, cssH, bounds);
}

/** The fitted plate layout seen through the zoom. */
export function zoomLayout(layout: Layout, zoom: AstrolabeZoom): Layout {
  return {
    cx: layout.cx * zoom.k + zoom.x,
    cy: layout.cy * zoom.k + zoom.y,
    scale: layout.scale * zoom.k,
  };
}

/** The visible canvas area (CSS px), grown by a margin for stroke widths. */
export type ViewRect = { x0: number; y0: number; x1: number; y1: number };

export function viewRect(cssW: number, cssH: number, margin = 8): ViewRect {
  return { x0: -margin, y0: -margin, x1: cssW + margin, y1: cssH + margin };
}

/** A term/decan ruler glyph's ink, as the chart wheel paints it: the ruler's
 * colour when subdivisions inherit planet colours, else the sign colour. */
export function divisionGlyphColor(
  entry: { color: string; colorRole?: string | null },
  inheritPlanetColors: boolean | undefined,
  signColor: string,
  resolveColor: (role: string | null, fallback: string) => string | null | undefined,
): string {
  if (inheritPlanetColors === false) return signColor;
  return resolveColor(entry.colorRole ?? null, entry.color) ?? entry.color;
}

export function pointInView(view: ViewRect, x: number, y: number, pad = 0): boolean {
  return x >= view.x0 - pad && x <= view.x1 + pad && y >= view.y0 - pad && y <= view.y1 + pad;
}

/** Reject wholly offscreen ruler ticks before Canvas setup/stroke. Keep the
 * original snapped endpoints of visible ticks, including crossing segments,
 * so culling cannot change their pixel alignment or antialiasing. */
/** Whether `drawVisibleRulerTick` strokes this tick (its snapped ends near the view). */
export function rulerTickInView(view: ViewRect, a: readonly [number, number], b: readonly [number, number], width: number): boolean {
  const ax = Math.round(a[0]), ay = Math.round(a[1]);
  const bx = Math.round(b[0]), by = Math.round(b[1]);
  const pad = Math.max(0.25, width) / 2 + 1;
  return !(Math.max(ax, bx) < view.x0 - pad || Math.min(ax, bx) > view.x1 + pad
    || Math.max(ay, by) < view.y0 - pad || Math.min(ay, by) > view.y1 + pad);
}

export function drawVisibleRulerTick(
  draw: CanvasDraw, view: ViewRect, a: [number, number], b: [number, number],
  color: string, width: number,
) {
  const ax = Math.round(a[0]), ay = Math.round(a[1]);
  const bx = Math.round(b[0]), by = Math.round(b[1]);
  const pad = Math.max(0.25, width) / 2 + 1;
  if (Math.max(ax, bx) < view.x0 - pad || Math.min(ax, bx) > view.x1 + pad
    || Math.max(ay, by) < view.y0 - pad || Math.min(ay, by) > view.y1 + pad) return;
  draw.line([a, b], { fill: color, width });
}

/** Distance from point (px, py) to segment a→b. */
function pointSegmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const length = dx * dx + dy * dy;
  const u = length > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / length)) : 0;
  return Math.hypot(px - ax - u * dx, py - ay - u * dy);
}

/** Distance between segments ab and cd; 0 when they cross. */
function segmentsDistance(a: readonly number[], b: readonly number[], c: readonly number[], d: readonly number[]): number {
  const side = (p: readonly number[], q: readonly number[], r: readonly number[]) => (
    (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const d1 = side(c, d, a), d2 = side(c, d, b), d3 = side(a, b, c), d4 = side(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return 0;
  return Math.min(
    pointSegmentDistance(a[0], a[1], c[0], c[1], d[0], d[1]), pointSegmentDistance(b[0], b[1], c[0], c[1], d[0], d[1]),
    pointSegmentDistance(c[0], c[1], a[0], a[1], b[0], b[1]), pointSegmentDistance(d[0], d[1], a[0], a[1], b[0], b[1]),
  );
}

/** Distance between segment a→b and the box x0..x1, y0..y1; 0 when it touches it. */
function segmentBoxDistance(a: readonly number[], b: readonly number[], x0: number, y0: number, x1: number, y1: number): number {
  const inside = (p: readonly number[]) => p[0] >= x0 && p[0] <= x1 && p[1] >= y0 && p[1] <= y1;
  if (inside(a) || inside(b)) return 0;
  const corners = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
  return Math.min(...corners.map((corner, index) => segmentsDistance(a, b, corner, corners[(index + 1) % 4])));
}

/**
 * Straight strokes of one ink and width, each exactly as `draw.line` strokes
 * it (CSS-pixel snapping, butt caps, the context's alpha), stroked in their
 * own order as groups: on the screen (`batch`: no print tile, so snapping is
 * to whole CSS pixels) a group ends before a line that comes within a pixel
 * diagonal of any line in it, so no pixel is touched by two lines of one
 * group, and `before(x, y, size)` strokes the group before other ink is laid
 * at (x, y) within a `size` square (a centred glyph's em box) whenever a
 * pending line could share a pixel with it. The pixels are those of the
 * lines drawn one by one; lines wholly off the view are skipped, as they
 * paint none. Otherwise (`batch` false: exports, posters) one by one.
 * `snap` false: lines `draw.line` strokes with `pixelSnap: false`, unrounded.
 */
export function createLineBatch(draw: CanvasDraw, view: ViewRect, color: string, width: number, batch: boolean, snap = true) {
  const lineWidth = Math.max(0.25, width);
  // Antialiasing reaches a pixel beyond the stroke's edge.
  const reach = lineWidth + Math.SQRT2;
  type Pending = { a: [number, number]; b: [number, number]; x0: number; y0: number; x1: number; y1: number };
  let pending: Pending[] = [];
  // Box tests first: only lines whose boxes come within `pad` are measured.
  const near = (line: Pending, x0: number, y0: number, x1: number, y1: number, pad: number) => (
    line.x0 - pad <= x1 && line.x1 + pad >= x0 && line.y0 - pad <= y1 && line.y1 + pad >= y0);
  const flush = () => {
    if (!pending.length) return;
    const ctx = draw.ctx;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.lineCap = "butt";
    ctx.lineJoin = "miter";
    ctx.beginPath();
    for (const { a, b } of pending) {
      ctx.moveTo(a[0], a[1]);
      ctx.lineTo(b[0], b[1]);
    }
    ctx.stroke();
    ctx.restore();
    pending = [];
  };
  return {
    add(a: [number, number], b: [number, number]) {
      if (!batch) {
        draw.line([a, b], { fill: color, width, ...(snap ? {} : { pixelSnap: false }) });
        return;
      }
      if (!rulerTickInView(view, a, b, width)) return;
      const ra: [number, number] = snap ? [Math.round(a[0]), Math.round(a[1])] : [a[0], a[1]];
      const rb: [number, number] = snap ? [Math.round(b[0]), Math.round(b[1])] : [b[0], b[1]];
      const line: Pending = {
        a: ra, b: rb, x0: Math.min(ra[0], rb[0]), y0: Math.min(ra[1], rb[1]), x1: Math.max(ra[0], rb[0]), y1: Math.max(ra[1], rb[1]),
      };
      if (pending.some((other) => near(other, line.x0, line.y0, line.x1, line.y1, reach)
        && segmentsDistance(ra, rb, other.a, other.b) <= reach)) flush();
      pending.push(line);
    },
    before(x: number, y: number, size: number) {
      // The glyph is snapped to a CSS pixel too.
      const half = size / 2 + 0.5 + lineWidth / 2 + Math.SQRT2;
      const x0 = x - half, y0 = y - half, x1 = x + half, y1 = y + half;
      if (pending.some((line) => near(line, x0, y0, x1, y1, 0) && segmentBoxDistance(line.a, line.b, x0, y0, x1, y1) === 0)) flush();
    },
    flush,
  };
}

/** Liang–Barsky: the part of segment a→b inside the view, or null. */
function clipSegment(
  view: ViewRect, ax: number, ay: number, bx: number, by: number,
): [number, number, number, number] | null {
  const dx = bx - ax;
  const dy = by - ay;
  let t0 = 0;
  let t1 = 1;
  const edges: Array<[number, number]> = [
    [-dx, ax - view.x0], [dx, view.x1 - ax], [-dy, ay - view.y0], [dy, view.y1 - ay],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return null;
    } else {
      const r = q / p;
      if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; }
      else { if (r < t0) return null; if (r < t1) t1 = r; }
    }
  }
  return [ax + dx * t0, ay + dy * t0, ax + dx * t1, ay + dy * t1];
}

/** Trace only the on-screen part of a polyline. Zoomed, a plate line can be
 * thousands of px long; stroking (and above all dashing) the off-screen
 * length is what makes deep-zoom frames slow. */
export function traceVisiblePolyline(
  ctx: Pick<CanvasRenderingContext2D, "moveTo" | "lineTo">,
  points: ReadonlyArray<readonly [number, number]>, view: ViewRect,
) {
  let penX = NaN;
  let penY = NaN;
  for (let i = 0; i + 1 < points.length; i++) {
    const seg = clipSegment(view, points[i][0], points[i][1], points[i + 1][0], points[i + 1][1]);
    if (!seg) continue;
    if (seg[0] !== penX || seg[1] !== penY) ctx.moveTo(seg[0], seg[1]);
    ctx.lineTo(seg[2], seg[3]);
    penX = seg[2];
    penY = seg[3];
  }
}

/** Split at the north seam before clipping. A sample with undefined azimuth
 * breaks the path at the zenith or nadir. */
export function traceAstrolabePolyline(
  ctx: Pick<CanvasRenderingContext2D, "moveTo" | "lineTo">, points: ReadonlyArray<readonly [number, number]>,
  view: ViewRect, wrap?: Layout["wrap"],
) {
  if (!wrap) {
    traceVisiblePolyline(ctx, points, view);
    return;
  }
  let penX = NaN;
  let penY = NaN;
  const stroke = (ax: number, ay: number, bx: number, by: number) => {
    const seg = clipSegment(view, ax, ay, bx, by);
    if (!seg) return;
    if (seg[0] !== penX || seg[1] !== penY) ctx.moveTo(seg[0], seg[1]);
    ctx.lineTo(seg[2], seg[3]);
    penX = seg[2];
    penY = seg[3];
  };
  const right = wrap.left + wrap.width;
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1], [bx, by] = points[i];
    if (!Number.isFinite(ax + ay + bx + by)) continue;
    const dx = bx - ax;
    if (Math.abs(dx) <= wrap.width / 2) {
      stroke(ax, ay, bx, by);
      continue;
    }
    const step = dx > 0 ? -wrap.width : wrap.width;
    const edge = dx > 0 ? wrap.left : right;
    const y = ay + (by - ay) * (edge - ax) / (dx + step || 1);
    stroke(ax, ay, edge, y);
    stroke(edge - step, y, bx, by);
  }
}

/** Trace only the visible arcs. Rectangle-edge intersections bound the work;
 * never sample a whole circumference whose length grows with zoom. */
export function traceVisibleCircle(
  ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, view: ViewRect,
) {
  for (const [start, end] of visibleCircleArcs(cx, cy, r, view)) {
    ctx.moveTo(cx + Math.cos(start) * r, cy + Math.sin(start) * r);
    traceArc(ctx, cx, cy, r, start, end);
  }
}

/** The on-screen arcs of a circle as [start, end] angles (radians, canvas
 * orientation, 0 <= start < end <= 2π); the whole circle is [0, 2π]. */
export function visibleCircleArcs(
  cx: number, cy: number, r: number, view: ViewRect,
): Array<[number, number]> {
  const arcs: Array<[number, number]> = [];
  if (!(r > 0) || !Number.isFinite(r)) return arcs;
  const tau = Math.PI * 2;
  if (cx - r >= view.x0 && cx + r <= view.x1 && cy - r >= view.y0 && cy + r <= view.y1) {
    arcs.push([0, tau]);
    return arcs;
  }
  const nx = Math.max(view.x0, Math.min(cx, view.x1));
  const ny = Math.max(view.y0, Math.min(cy, view.y1));
  if (Math.hypot(nx - cx, ny - cy) > r) return arcs; // view entirely outside the circle
  const fx = Math.max(Math.abs(view.x0 - cx), Math.abs(view.x1 - cx));
  const fy = Math.max(Math.abs(view.y0 - cy), Math.abs(view.y1 - cy));
  if (Math.hypot(fx, fy) < r) return arcs; // view entirely inside the circle
  const cuts = [0, tau];
  for (const x of [view.x0, view.x1]) {
    const offset = (x - cx) / r;
    if (offset < -1 || offset > 1) continue;
    const angle = Math.acos(offset);
    cuts.push(angle, tau - angle);
  }
  for (const y of [view.y0, view.y1]) {
    const offset = (y - cy) / r;
    if (offset < -1 || offset > 1) continue;
    const angle = Math.asin(offset);
    cuts.push(angle < 0 ? angle + tau : angle, Math.PI - angle);
  }
  cuts.sort((a, b) => a - b);
  for (let i = 0; i + 1 < cuts.length; i++) {
    const start = cuts[i];
    const end = cuts[i + 1];
    if (end <= start) continue;
    const middle = (start + end) / 2;
    if (!pointInView(view, cx + Math.cos(middle) * r, cy + Math.sin(middle) * r)) continue;
    arcs.push([start, end]);
  }
  return arcs;
}

// The canvas rasterises arcs in single precision: past this radius (CSS or
// device px) a near-straight circle, such as an equatorial plate's horizon,
// is traced as a polyline computed in double precision instead.
const EXACT_ARC_RADIUS = 1e6;

/** Continue the path along the circle from angle `start` to `end` (radians, either way). */
function traceArc(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, start: number, end: number) {
  if (r <= EXACT_ARC_RADIUS) {
    ctx.arc(cx, cy, r, start, end, end < start);
    return;
  }
  const steps = Math.min(4096, Math.max(2, Math.ceil(r * Math.abs(end - start) / 2)));
  for (let i = 1; i <= steps; i++) {
    const angle = start + (end - start) * i / steps;
    ctx.lineTo(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r);
  }
}

/** Add the part of the disc (cx, cy, r) inside `box` as one closed subpath,
 * exact at any radius: the whole circle when it is small, else its arc inside
 * the box closed along the box edges, so a fill or clip limited to the box
 * sees the same disc. */
export function traceDiscInBox(
  ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, box: ViewRect,
) {
  if (!(r > 0) || !Number.isFinite(r)) return;
  if (r <= EXACT_ARC_RADIUS) {
    ctx.moveTo(cx + r, cy);
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    return;
  }
  // The box perimeter clockwise from its top-left corner, parameter t in [0, 4).
  const { x0, y0, x1, y1 } = box;
  const perimeter = (t: number): [number, number] => {
    const f = t - Math.floor(t);
    switch (Math.floor(t) % 4) {
      case 0: return [x0 + f * (x1 - x0), y0];
      case 1: return [x1, y0 + f * (y1 - y0)];
      case 2: return [x1 - f * (x1 - x0), y1];
      default: return [x0, y1 - f * (y1 - y0)];
    }
  };
  const inside = ([x, y]: [number, number]) => Math.hypot(x - cx, y - cy) < r;
  // Where the circle crosses each edge (y = y0, x = x1, y = y1, x = x0).
  const crossings: number[] = [];
  const sides: Array<[number, number, number, number, boolean]> = [
    [0, y0, x0, x1, true], [1, x1, y0, y1, false], [2, y1, x1, x0, true], [3, x0, y1, y0, false],
  ];
  for (const [side, level, from, to, horizontal] of sides) {
    const offset = level - (horizontal ? cy : cx);
    const half = Math.sqrt((r - offset) * (r + offset));
    if (!Number.isFinite(half)) continue;
    for (const position of [(horizontal ? cx : cy) - half, (horizontal ? cx : cy) + half]) {
      const f = (position - from) / (to - from);
      if (f >= 0 && f < 1 && !crossings.some((t) => Math.abs(t - side - f) < 1e-9)) crossings.push(side + f);
    }
  }
  if (crossings.length < 2) {
    // The box lies wholly inside the disc or wholly outside it.
    if (inside(perimeter(0.5))) ctx.rect(x0, y0, x1 - x0, y1 - y0);
    return;
  }
  // A circle this large crosses a box at most twice. Trace the short arc
  // from one crossing to the other, then return along the perimeter part
  // that lies inside the disc.
  const [a, b] = crossings.sort((p, q) => p - q);
  const [from, to] = inside(perimeter((a + b) / 2)) ? [b, a + 4] : [a, b];
  const angle = (t: number) => {
    const [x, y] = perimeter(t);
    return Math.atan2(y - cy, x - cx);
  };
  const start = angle(from);
  let sweep = angle(to) - start;
  sweep -= Math.round(sweep / (Math.PI * 2)) * Math.PI * 2;
  ctx.moveTo(...perimeter(from));
  traceArc(ctx, cx, cy, r, start, start + sweep);
  for (let corner = Math.floor(to) + 1; corner < from + (from < to ? 4 : 0); corner++) ctx.lineTo(...perimeter(corner));
  ctx.closePath();
}

/** Stroke the on-screen part of a circle. */
export function strokeVisibleCircle(
  ctx: CanvasRenderingContext2D,
  cx: number, cy: number, r: number, view: ViewRect,
  color: string, width: number, dash?: readonly number[], opacity?: number,
) {
  ctx.save();
  if (opacity != null) ctx.globalAlpha = opacity;
  ctx.beginPath();
  traceVisibleCircle(ctx, cx, cy, r, view);
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.25, width);
  if (dash?.some((value) => value > 0)) ctx.setLineDash([...dash]);
  ctx.stroke();
  ctx.restore();
}

// Aries' common chart ring: the single Anglo wheel's outer zodiac ring, as a
// fraction of the chart target's half side (the same token the wheel reads).
const COMMON_RING_CSS_VAR = "--aries-wheel-anglo-zodiac-single";

export function readCommonRingFill(host: HTMLElement): number {
  const value = Number.parseFloat(window.getComputedStyle(host).getPropertyValue(COMMON_RING_CSS_VAR));
  return Number.isFinite(value) && value > 0 && value <= 1
    ? value
    : ANGLO_WHEEL_GEOMETRY_PROFILE.zodiacSingle;
}

export type CommonRingPlateFit = {
  ringFill: number; // common ring, fraction of the target half side
  limbFill: number; // plate limb (outermost engraved ring), fraction of plate radius
  paintFill: number; // outermost painted label, fraction of plate radius
  marginFill: number; // clear edge, fraction of the target half side
  topBoundary: number; // titlebar bottom in host px
};

/** Size a plate so its outermost engraved ring lands on the common chart ring
 * and every other proportion follows from the returned radius.
 *
 * Like the wheel's paint envelope, the labels outside the limb must stay
 * clear of the titlebar. The plate keeps the wheel's size and centre when it
 * fits; otherwise it drops only as far as the titlebar requires, and shrinks
 * only when the pane is too short for its painted envelope even then. */
export function resolveCommonRingPlate(
  cssW: number,
  cssH: number,
  fit: CommonRingPlateFit,
): { maxRadiusPx: number; centerY: number } | null {
  const target = resolveChartPaintTarget(cssW, cssH, 1);
  if (target.side <= 0 || fit.limbFill <= 0 || fit.paintFill <= 0) return null;
  const half = target.side / 2;
  const margin = fit.marginFill * half;
  const top = Math.max(0, fit.topBoundary) + margin;
  const bottom = cssH - margin;
  const fitPaintR = Math.max(1, Math.min((bottom - top) / 2, cssW / 2 - margin));
  let maxRadiusPx = (fit.ringFill * half) / fit.limbFill;
  let paintR = fit.paintFill * maxRadiusPx;
  if (paintR > fitPaintR) {
    maxRadiusPx *= fitPaintR / paintR;
    paintR = fitPaintR;
  }
  const centerY = Math.min(bottom - paintR, Math.max(target.centerY, top + paintR));
  return { maxRadiusPx, centerY };
}

/** The fitted circular plate sets the common visual scale, including on
 * display projections whose geometry fills a different shape. */
export function resolvePolarPlateFit(
  width: number, height: number, style: AstrolabeRenderStyle, ringFill: number, topBoundary: number,
) {
  const limbFill = style.layout.polarRimFill + style.layout.tickStepScale * 3;
  return resolveCommonRingPlate(width, height, {
    ringFill,
    limbFill,
    paintFill: limbFill + style.layout.polarLaneGapScale
      + 1.1 * style.layout.capricornFill / style.typography.planetFontDivisor,
    marginFill: style.layout.tickStepScale * 2,
    topBoundary,
  });
}

export function polarPlateMetrics(fittedRadius: number, zoom: number, style: AstrolabeRenderStyle) {
  const growth = astrolabeZoomMetrics(zoom, style);
  const size = fittedRadius * 2;
  const radius = style.layout.capricornFill * fittedRadius;
  const baseGlyph = radius / style.typography.planetFontDivisor;
  const circleLabel = radius / style.typography.circleLabelFontDivisor;
  const baseSphere = Math.max(style.markers.sphereRadiusMin, radius / style.markers.sphereRadiusDivisor);
  return {
    growth, size, radius, baseGlyph, circleLabel, baseSphere,
    planetGlyph: baseGlyph * growth.glyph,
    ringLabel: baseGlyph * style.layout.polarRingFontScale * growth.starLabel,
    angleLabel: baseGlyph * style.layout.polarAngleFontScale * growth.houseNumber,
    starLabel: circleLabel * style.layout.polarStarLabelScale * growth.starLabel,
    starRadius: Math.max(style.markers.starRadiusMin, size / style.markers.starRadiusDivisor) * growth.star,
    signGlyph: radius / style.typography.signFontDivisor * 0.8 * Math.min(1.8, Math.pow(zoom, 0.48)),
    cardinal: radius / style.typography.cardinalFontDivisor,
    sphere: baseSphere * growth.sphere,
    ringSphere: baseSphere * 0.7 * growth.star,
  };
}

export function mapPoint(layout: Layout, x: number, y: number): [number, number] {
  // Projection space: NCP=(0,0), +y down, units of R_eq -> screen pixels.
  return layout.project?.(x, y) ?? [layout.cx + x * layout.scale, layout.cy + y * layout.scale];
}

/** The earth's own fill: the plate background and, on the atmospheric plate,
 * the daemon's ground colour over it at the plate's fill opacity, then the
 * physical sky's dithered ground (`paintGround`, astrolabe-sky.ts). */
export type AstrolabeEarthFill = {
  background: string; ground?: string; groundOpacity: number;
  paintGround?: (ctx: CanvasRenderingContext2D) => void;
};

let earthLayer: HTMLCanvasElement | null = null;

/** A cleared device-pixel layer the size of `ctx`'s canvas, under its transform. */
export function earthLayerContext(ctx: CanvasRenderingContext2D): CanvasRenderingContext2D | null {
  earthLayer ??= document.createElement("canvas");
  const { width, height } = ctx.canvas;
  if (earthLayer.width !== width) earthLayer.width = width;
  if (earthLayer.height !== height) earthLayer.height = height;
  const layer = earthLayer.getContext("2d");
  if (!layer) return null;
  layer.setTransform(1, 0, 0, 1, 0, 0);
  layer.clearRect(0, 0, width, height);
  layer.setTransform(ctx.getTransform());
  return layer;
}

/**
 * Earth in front: the ground, and the picture standing on it, painted over
 * everything drawn so far inside the plate disc (lattice, rete, bodies), so
 * whatever is below the horizon, or behind the picture's skyline, goes
 * behind the earth. `traceGround` adds the horizon to a path that already
 * holds the plate's bounding square, so an even-odd fill is the ground.
 * Below full opacity the earth is composed on its own layer first and laid,
 * as one, over the same earth painted under the plate: the earth keeps its
 * full strength and only what was drawn between the two shows through, at
 * 1 − opacity. `erasePictureHoles` takes the ground back out where the
 * picture's own cut-out is empty below the horizon, so that emptiness stays
 * see-through instead of an opaque fill; the earth is then composed on its
 * own layer at any opacity.
 */
export function paintEarthInFront(
  ctx: CanvasRenderingContext2D,
  disc: { cx: number; cy: number; r: number },
  traceGround: (ctx: CanvasRenderingContext2D) => void,
  fill: AstrolabeEarthFill,
  opacity: number,
  paintPicture?: (ctx: CanvasRenderingContext2D) => void,
  erasePictureHoles?: (ctx: CanvasRenderingContext2D) => void,
) {
  const solid = opacity >= 1 && !erasePictureHoles;
  const target = solid ? ctx : earthLayerContext(ctx);
  if (!target) return;
  target.save();
  target.beginPath();
  target.arc(disc.cx, disc.cy, disc.r, 0, Math.PI * 2);
  target.clip();
  target.beginPath();
  target.rect(disc.cx - disc.r, disc.cy - disc.r, disc.r * 2, disc.r * 2);
  traceGround(target);
  target.fillStyle = fill.background;
  target.fill("evenodd");
  if (fill.ground) {
    target.globalAlpha = fill.groundOpacity;
    target.fillStyle = fill.ground;
    target.fill("evenodd");
    target.globalAlpha = 1;
  }
  if (fill.paintGround) {
    target.save();
    target.clip("evenodd");
    fill.paintGround(target);
    target.restore();
  }
  erasePictureHoles?.(target);
  paintPicture?.(target);
  target.restore();
  if (solid) return;
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = Math.max(0, opacity);
  ctx.drawImage(target.canvas, 0, 0);
  ctx.restore();
}

/** The mater's raised limb: the plate boundary is the inner rule and its 360°
 * scale projects outward to a separate rim. This keeps the usable plate clear
 * for projected bodies. Batched paths keep the decorative precision cheap. */
/** Stroke a whole circle, paying only for what is on screen. Wholly in view
 * (or with no view), it is drawn exactly as `draw.circle` draws it. Zoomed,
 * when the circle can be tens of thousands of px around, only its visible
 * arcs are stroked, each dash phased from angle 0 so dashes stay put on the
 * circle while the plate is dragged. */
export function strokeCircleInView(
  draw: CanvasDraw,
  cx: number,
  cy: number,
  r: number,
  view: ViewRect | undefined,
  color: string,
  width: number,
  lineDash?: readonly number[],
) {
  const ctx = draw.ctx;
  const dash = lineDash?.some((value) => value > 0) ? [...lineDash] : undefined;
  const arcs = view ? visibleCircleArcs(cx, cy, r, view) : null;
  if (!arcs || (arcs.length === 1 && arcs[0][1] - arcs[0][0] >= Math.PI * 2)) {
    if (dash) ctx.setLineDash(dash);
    draw.circle([cx, cy], r, { outline: color, width });
    if (dash) ctx.setLineDash([]);
    return;
  }
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.25, width);
  if (dash) ctx.setLineDash(dash);
  for (const [start, end] of arcs) {
    if (dash) ctx.lineDashOffset = start * r;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(start) * r, cy + Math.sin(start) * r);
    traceArc(ctx, cx, cy, r, start, end);
    ctx.stroke();
  }
  ctx.restore();
}

export function drawGraduatedLimb(
  draw: CanvasDraw,
  cx: number,
  cy: number,
  plateR: number,
  tickStep: number,
  color: string,
  fineWidth: number,
  mediumWidth: number,
  mainWidth: number,
  innerDash?: readonly number[],
  view?: ViewRect,
) {
  const ctx = draw.ctx;
  const outerR = plateR + tickStep * 3;
  strokeCircleInView(draw, cx, cy, outerR, view, color, fineWidth);
  strokeCircleInView(draw, cx, cy, plateR, view, color, mainWidth, innerDash);

  const paintTicks = (modulo: number, length: number, width: number) => {
    ctx.save();
    ctx.beginPath();
    for (let degree = 0; degree < 360; degree++) {
      if (degree % modulo !== 0) continue;
      if (modulo === 1 && degree % 5 === 0) continue;
      if (modulo === 5 && degree % 10 === 0) continue;
      const angle = (degree - 90) * Math.PI / 180;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      ctx.moveTo(cx + cos * plateR, cy + sin * plateR);
      ctx.lineTo(cx + cos * (plateR + length), cy + sin * (plateR + length));
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = width;
    ctx.stroke();
    ctx.restore();
  };
  paintTicks(1, tickStep, fineWidth);
  paintTicks(5, tickStep * 2, fineWidth);
  paintTicks(10, tickStep * 3, mediumWidth);
}

/** The rete arc on the limb: a band from the upper meridian (hour angle 0) to
 * where the radix meridian has turned (hour angle = arc, westward/clockwise),
 * with the daemon's arc label just inside the plate at the band's middle. */
export function drawReteArcSpan(
  draw: CanvasDraw,
  cx: number,
  cy: number,
  plateR: number,
  tickStep: number,
  arcDeg: number,
  label: string,
  size: number,
  color: string,
  width: number,
) {
  const outerR = plateR + tickStep * 3;
  const toCanvas = (deg: number) => (deg - 90) * Math.PI / 180;
  const ctx = draw.ctx;
  if (arcDeg > 0) {
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, outerR + width * 1.5, toCanvas(0), toCanvas(arcDeg), false);
    ctx.strokeStyle = color;
    ctx.lineWidth = width * 3;
    ctx.lineCap = "butt";
    ctx.stroke();
    ctx.restore();
    const end = toCanvas(arcDeg);
    draw.line([
      [cx + Math.cos(end) * plateR, cy + Math.sin(end) * plateR],
      [cx + Math.cos(end) * (outerR + width * 3), cy + Math.sin(end) * (outerR + width * 3)],
    ], { fill: color, width });
  }
  if (!label || size <= 0) return;
  const mid = toCanvas(arcDeg / 2);
  const labelR = plateR - size * 1.1;
  draw.text([cx + Math.cos(mid) * labelR, cy + Math.sin(mid) * labelR], label, {
    size,
    fill: color,
    align: "center",
    baseline: "middle",
  });
}

// ---------------------------------------------------------------------------
// Retained plate furniture. A plate's
// fixed passes (tympan lines, limb, cardinals, world map …) depend on the
// camera, pane, device pixel ratio, style and the plate's fixed geometry, not
// on time. The screen paint draws them once into an offscreen device-pixel
// layer, by the same code at the same transform, and blits that layer 1:1 at
// the same place in the draw order on every later paint whose key matches.
// Consecutive fixed passes share one layer; a moving pass between them ends
// it. A layer is built only when its key is the one the previous paint
// had: while the camera moves (or the house lines turn with every step) the
// passes are drawn directly, as before, so a gesture never pays for a layer
// and a changing input never rebuilds one per frame; the first paint at a
// resting camera builds it.

type FixedLayer = { key: readonly unknown[]; canvas: HTMLCanvasElement };

/** The screen paint's retained state; exports and posters never pass one. */
export type AstrolabeRetained = {
  layers: Map<string, FixedLayer>;
  spare: HTMLCanvasElement[];
  /** Each layer's key at the previous paint. */
  seen: Map<string, readonly unknown[]>;
  /** Offscreen layer canvases (a test passes a recording one). */
  createCanvas: () => HTMLCanvasElement;
  /** Layers built so far (tests). */
  builds: number;
};

export function createAstrolabeRetained(
  createCanvas: () => HTMLCanvasElement = () => document.createElement("canvas"),
): AstrolabeRetained {
  return { layers: new Map(), spare: [], seen: new Map(), createCanvas, builds: 0 };
}

let fontEpoch = 0;
let fontWatch = false;
/** Text is retained only once the page's fonts are settled; a later load starts
 * a new epoch, so a layer drawn with a fallback face is drawn again. */
function fontsSettled(): boolean {
  const fonts = typeof document === "undefined" ? undefined : document.fonts;
  if (!fonts) return true;
  if (!fontWatch) {
    fontWatch = true;
    fonts.addEventListener?.("loadingdone", () => { fontEpoch += 1; });
  }
  return fonts.status === "loaded";
}

function sameKey(a: readonly unknown[] | null | undefined, b: readonly unknown[]): boolean {
  return Boolean(a) && a!.length === b.length && a!.every((value, index) => Object.is(value, b[index]));
}

/** The plate clip the caller is inside when it flushes: a layer is drawn
 * under the same clip and laid on the plate outside it, so every pixel is
 * what the clipped passes drawn one by one would give (source-over is
 * associative; laying an unclipped layer under the clip would not be, on
 * the antialiased rim where two lines overlap). */
export type FixedLayerClip = {
  /** Add the clip to `ctx` (beginPath, shape, clip). */
  apply(ctx: CanvasRenderingContext2D): void;
  /** Leave and re-enter the caller's clip around the blit (restore / save + apply). */
  leave(): void;
  enter(): void;
};

/** A `FixedLayerClip` for a clip the caller entered as save → `apply`. */
export function fixedLayerClip(ctx: CanvasRenderingContext2D, apply: (target: CanvasRenderingContext2D) => void): FixedLayerClip {
  return {
    apply,
    leave: () => ctx.restore(),
    enter: () => {
      ctx.save();
      apply(ctx);
    },
  };
}

/** A fixed layer's key for house lines: each line's number and paths by
 * identity. A chart-time step ships a fixed system's lines as cusp longitude
 * rows (a new list each step, the same paths), so keying the list itself
 * would rebuild the layer on every step; lines that move ship new paths. */
export function houseLinesKey(lines: ReadonlyArray<{ house: number; paths: unknown }> | null | undefined): unknown[] {
  return lines ? lines.flatMap((line) => [line.house, line.paths]) : [lines];
}

export type FixedLayerRun = {
  /** Queue a fixed pass; it is painted (or blitted) at the next `flush`. */
  fixed(name: string, key: readonly unknown[], paint: (draw: CanvasDraw) => void): void;
  /** Paint the queued fixed passes here: blit, build, or draw directly. */
  flush(clip?: FixedLayerClip): void;
  /** Flush and release layers this paint did not use. */
  done(): void;
};

/**
 * One paint's fixed-layer run on `draw` (already resized). `frame` is
 * everything every layer depends on: pane, camera, plate layout, style.
 * Without `retained` every pass is drawn directly at its flush.
 */
export function fixedLayerRun(
  retained: AstrolabeRetained | undefined,
  draw: CanvasDraw,
  view: { cssW: number; cssH: number; dpr?: number; font: string },
  frame: readonly unknown[],
): FixedLayerRun {
  const pending: Array<{ name: string; key: readonly unknown[]; paint: (draw: CanvasDraw) => void }> = [];
  const used = new Set<string>();
  const base = retained ? [draw.canvas.width, draw.canvas.height, view.cssW, view.cssH, ...frame] : [];
  const settled = fontsSettled();
  const flush = (clip?: FixedLayerClip) => {
    if (!pending.length) return;
    const passes = pending.splice(0);
    if (!retained) {
      for (const pass of passes) pass.paint(draw);
      return;
    }
    const slot = passes.map((pass) => pass.name).join("+");
    const key = [fontEpoch, ...base, ...passes.flatMap((pass) => [pass.name, pass.key.length, ...pass.key])];
    used.add(slot);
    const previous = retained.seen.get(slot);
    retained.seen.set(slot, key);
    let layer = retained.layers.get(slot);
    if (!layer || !sameKey(layer.key, key)) {
      if (!settled || !sameKey(previous, key)) {
        for (const pass of passes) pass.paint(draw);
        return;
      }
      const canvas = layer?.canvas ?? retained.spare.pop() ?? retained.createCanvas();
      const target = new CanvasDraw(canvas);
      target.setDefaultFont(view.font);
      target.resize(view.cssW, view.cssH, view.dpr);
      target.clear();
      target.ctx.save();
      clip?.apply(target.ctx);
      for (const pass of passes) pass.paint(target);
      target.ctx.restore();
      layer = { key, canvas };
      retained.layers.set(slot, layer);
      retained.builds += 1;
    }
    const ctx = draw.ctx;
    clip?.leave();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(layer.canvas, 0, 0);
    ctx.restore();
    clip?.enter();
  };
  return {
    fixed(name, key, paint) { pending.push({ name, key, paint }); },
    flush,
    done() {
      flush();
      if (!retained) return;
      for (const slot of retained.seen.keys()) if (!used.has(slot)) retained.seen.delete(slot);
      for (const [slot, layer] of retained.layers) {
        if (used.has(slot) && sameKey(retained.seen.get(slot), layer.key)) continue;
        retained.layers.delete(slot);
        if (retained.spare.length < 4) retained.spare.push(layer.canvas);
      }
    },
  };
}

// Hover targets and grab segments of many small things (stars, ecliptic
// graduations) are built when the pointer first asks for them, from the same
// paint's geometry, instead of on every paint. The eager path (exports,
// tests, design lab) builds them at once, in the same order.

const deferredTargets = new WeakMap<AstrolabeHoverTarget[], Array<{ at: number; build: () => AstrolabeHoverTarget[] }>>();

/** Add `build()`'s targets at this point of `targets`, now or when first resolved. */
export function deferHoverTargets(
  targets: AstrolabeHoverTarget[], lazy: boolean, build: () => AstrolabeHoverTarget[],
) {
  if (!lazy) {
    for (const target of build()) targets.push(target);
    return;
  }
  const list = deferredTargets.get(targets);
  const entry = { at: targets.length, build };
  if (list) list.push(entry);
  else deferredTargets.set(targets, [entry]);
}

/** The paint's complete hover targets, in paint order. */
export function resolveAstrolabeHoverTargets(targets: AstrolabeHoverTarget[]): AstrolabeHoverTarget[] {
  const list = deferredTargets.get(targets);
  if (!list) return targets;
  deferredTargets.delete(targets);
  for (let index = list.length - 1; index >= 0; index--) targets.splice(list[index].at, 0, ...list[index].build());
  return targets;
}

const deferredSegments = new WeakMap<AstrolabeReteSurface, Array<() => void>>();

/** Publish grab segments now, or on the surface's first hit test. */
export function deferReteSegments(surface: AstrolabeReteSurface, lazy: boolean, publish: () => void) {
  if (!lazy) {
    publish();
    return;
  }
  const list = deferredSegments.get(surface);
  if (list) list.push(publish);
  else deferredSegments.set(surface, [publish]);
}

/** The surface with every deferred grab segment in place. */
export function settleAstrolabeReteSurface(surface: AstrolabeReteSurface): AstrolabeReteSurface {
  const list = deferredSegments.get(surface);
  if (list) {
    deferredSegments.delete(surface);
    for (const publish of list) publish();
  }
  return surface;
}

/** One star pointer for `drawStarPointers`. */
export type StarPointerPaint = {
  x: number; y: number; baseRadius: number; mag: number | null | undefined;
  name: string; labelSize: number; forceGlyph?: boolean;
};

/**
 * `drawStarPointer` for many stars, in order, with the same pixels: shapes of
 * one ink and alpha are filled as one path until a star's name is drawn or a
 * shape would share a pixel neighbourhood with one already in that path
 * (where one fill and two fills could differ), and then the path is filled.
 */
export function drawStarPointers(draw: CanvasDraw, stars: readonly StarPointerPaint[], style: AstrolabeRenderStyle) {
  const { markers, palette } = style;
  const ctx = draw.ctx;
  const CELL = 8;
  let ink: string | null = null;
  let alpha = 1;
  let faint = false;
  let open = false;
  const cells = new Set<number>();
  const fillBatch = () => {
    if (!open) return;
    ctx.save();
    if (faint) ctx.globalAlpha = alpha;
    ctx.fillStyle = ink!;
    ctx.fill();
    ctx.restore();
    open = false;
    cells.clear();
  };
  for (const star of stars) {
    const { x, y } = star;
    const metrics = starPointerMetrics(star.baseRadius, star.mag, star.labelSize, style, star.forceGlyph);
    const { radius, bright } = metrics;
    const starInk = bright ? palette.star : palette.starFaint;
    // drawStarPointer's alpha: a faint dot sets it, a pointer keeps the inherited one.
    const span = Math.max(0.1, 6 - markers.starBrightLimit);
    const starAlpha = bright ? 1
      : 1 - Math.min(1, Math.max(0, ((star.mag as number) - markers.starBrightLimit) / span)) * (1 - markers.starFaintOpacity);
    if (open && (starInk !== ink || starAlpha !== alpha || faint === bright)) fillBatch();
    // Grid cells of the shape's box plus a pixel of antialiasing.
    const x0 = Math.floor((x - radius - 1) / CELL), x1 = Math.floor((x + radius + 1) / CELL);
    const y0 = Math.floor((y - radius - 1) / CELL), y1 = Math.floor((y + radius + 1) / CELL);
    let shared = false;
    for (let cx = x0; cx <= x1 && !shared; cx++) for (let cy = y0; cy <= y1; cy++) {
      if (cells.has(cx * 1_000_003 + cy)) { shared = true; break; }
    }
    if (shared) fillBatch();
    if (!open) {
      ctx.beginPath();
      open = true;
      ink = starInk;
      alpha = starAlpha;
      faint = !bright;
    }
    for (let cx = x0; cx <= x1; cx++) for (let cy = y0; cy <= y1; cy++) cells.add(cx * 1_000_003 + cy);
    if (bright) {
      const inner = radius * 0.35;
      for (let i = 0; i < 8; i++) {
        const r = i % 2 === 0 ? radius : inner;
        const a = (Math.PI / 4) * i - Math.PI / 2;
        const px = x + Math.cos(a) * r;
        const py = y + Math.sin(a) * r;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    } else {
      ctx.moveTo(x + radius, y);
      ctx.arc(x, y, radius, 0, Math.PI * 2);
    }
    if (!star.name) continue;
    fillBatch();
    ctx.save();
    if (!bright) ctx.globalAlpha = Math.max(markers.starFaintOpacity, 0.6);
    draw.text([x + metrics.labelOffset, y], star.name, {
      size: metrics.labelSize,
      fill: bright ? palette.star : palette.starFaint,
      align: "left",
      baseline: "middle",
      // The name glides with its (unsnapped) star shape.
      pixelSnap: false,
    });
    ctx.restore();
  }
  fillBatch();
}
