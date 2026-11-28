// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { CanvasDraw } from "@/lib/chart/canvas-draw";
import { astrolabeHouseLabelAnchor } from "@/lib/chart/astrolabe-house-labels";
import {
  astrolabeGrabZoom, markAstrolabePlanetGlyphSize, resolveAstrolabeStrokeWidths, type AstrolabeRenderStyle,
} from "@/lib/chart/astrolabe-render-style";
import type { AstrolabeZodiacDivision, PolarAzimuthalEarth, PolarAzimuthalGeometry, PolarPath } from "@/lib/daemon/client";
import type { useT } from "@/lib/i18n/i18n";
import { createResolvedSemanticChartColorResolver, type SemanticChartColorResolver } from "@/lib/theme/semantic-color";
import {
  ASTROLABE_ZOOM_IDENTITY, astrolabeBareSignDepth, astrolabeBareSignGlyphSize, astrolabeZoomDetail, divisionGlyphColor, polarPlateMetrics, resolvePolarPlateFit, drawAsterisms,
  astrolabeLabelMemory, clampAstrolabeZoom, drawAstrolabeCalmLabel, drawStarPointers, localLabelBox, pointInView, starHoverTarget, starLabelShown, starPointerInView,
  starPointerMetrics, traceAstrolabePolyline, deferHoverTargets, deferReteSegments, fixedLayerClip, fixedLayerRun, houseLinesKey, resolveAstrolabeHoverTargets,
  angleInspector, type AstrolabeHoverTarget, type AstrolabeReteSurface, type AstrolabeZoom,
  type AstrolabeLabelBox, type Layout, type StarPointerPaint, type ViewRect,
} from "./astrolabe-canvas";
import { prepareMillerBackground } from "./astrolabe-miller-background";
import type { AstrolabeCityLayer } from "./astrolabe-city";
import {
  eclipticAngleReach, eclipticEngraving, eclipticEngravingDepth, eclipticTangent, engraveEcliptic, type AstrolabeEclipticStyle,
  type EclipticSample,
} from "./astrolabe-ecliptic-ruler";
import { stickyHouseNumber, zoomRamp } from "./astrolabe-annotations";
import { MILLER_ASPECT, millerRay, millerVertical, type MillerLayout } from "./astrolabe-miller-projection";
import { paintPdReprojection } from "./astrolabe-pd-reprojection";
import {
  addEclipticGrabBand, drawAstrolabeFramePoint, drawEclipticDivisionBand, eclipticBandGeometry, type PolarLayerToggles,
} from "./astrolabe-polar-render";

type MillerToggles = PolarLayerToggles & {
  regioHouses?: boolean;
  gridTenDegrees?: boolean;
  hourLines?: boolean;
  starLabels?: Parameters<typeof starLabelShown>[0];
  pdFocus?: string | null;
  city?: AstrolabeCityLayer;
  observers?: AstrolabeCityLayer;
  earthOpacity?: number;
  eclipticStyle?: AstrolabeEclipticStyle;
  resolveColor?: SemanticChartColorResolver;
};

const TURN = 2 * Math.PI;
const HALF_PI = Math.PI / 2;

const parallels = new Map<number, PolarPath>();
function parallel(radius: number): PolarPath {
  // Cache only the built-in parallels. Directed body latitudes can change.
  const path = parallels.get(radius);
  if (path) return path;
  const points: PolarPath = [];
  for (let i = 0; i <= 180; ++i) {
    const a = i / 180 * TURN;
    points.push([radius * Math.sin(a), -radius * Math.cos(a)]);
  }
  if (parallels.size < 16) parallels.set(radius, points);
  return points;
}

const worldPaths = new WeakMap<PolarAzimuthalEarth, { lat: number; path: Path2D }>();
function earthPath(earth: PolarAzimuthalEarth, lat: number): Path2D {
  const cached = worldPaths.get(earth);
  if (cached?.lat === lat) return cached.path;
  const height = 1 / MILLER_ASPECT;
  const { project } = millerTransform({ left: 0, top: 0, width: 1, height }, lat);
  const path = new Path2D();
  for (const line of earth.lines) {
    const points: PolarPath = [];
    for (let i = 0; i + 1 < line.length; i += 2) points.push(project(line[i], line[i + 1]));
    traceAstrolabePolyline(path, points, { x0: 0, y0: 0, x1: 1, y1: height }, { left: 0, width: 1 });
  }
  worldPaths.set(earth, { lat, path });
  return path;
}

function millerTransform(rect: MillerLayout, latitude: number) {
  const phi = latitude * Math.PI / 180;
  const sinLat = Math.sin(phi), cosLat = Math.cos(phi);
  const horizon = rect.top + rect.height / 2;
  const altitudeY = (altitude: number) => horizon - rect.height / 2 * millerVertical(altitude);
  const bearingX = (azimuth: number) => rect.left + rect.width * ((azimuth / TURN + 1) % 1);
  const project = (x: number, y: number): [number, number] => {
    const radius = Math.hypot(x, y);
    const z = radius * HALF_PI;
    const k = radius > 0 ? Math.sin(z) / radius : HALF_PI;
    const dec = Math.cos(z);
    const east = -x * k;
    const north = dec * cosLat + y * k * sinLat;
    const up = Math.max(-1, Math.min(1, dec * sinLat - y * k * cosLat));
    // There is no unique bearing at either horizontal pole.
    return [Math.hypot(east, north) < 1e-6 ? NaN : bearingX(Math.atan2(east, north)), altitudeY(Math.asin(up))];
  };
  const retePoint = (x: number, y: number): [number, number] => {
    const v = Math.max(0, Math.min(1, (y - rect.top) / rect.height));
    const [east, north, up] = millerRay((x - rect.left) / rect.width, v);
    const hx = -east, hy = north * sinLat - up * cosLat;
    const distance = Math.hypot(hx, hy);
    const dec = north * cosLat + up * sinLat;
    const r = Math.atan2(distance, dec) / HALF_PI * rect.width / 2;
    return distance > 1e-9 ? [hx * r / distance, hy * r / distance] : [0, 0];
  };
  return { project, altitudeY, bearingX, horizon, retePoint };
}

export function millerPlateFrame(
  cssW: number, cssH: number, style: AstrolabeRenderStyle, ringFill: number, topBoundary: number,
): ViewRect {
  const radiusHint = Math.min(cssW / MILLER_ASPECT, Math.max(0, cssH - topBoundary)) / 2;
  const rimHint = radiusHint * style.layout.tickStepScale * 3;
  const cardinalHint = radiusHint / style.typography.cardinalFontDivisor;
  const margin = Math.max(rimHint, Math.min(cssW, cssH) * (1 - Math.min(0.98, ringFill)) / 2);
  const top = Math.min(Math.max(0, cssH - 1), Math.max(topBoundary + rimHint, margin));
  const bottom = Math.max(margin, rimHint + cardinalHint * 1.5);
  const availableHeight = Math.max(1, cssH - top - bottom);
  // Fill available width on desktop while keeping both altitude endpoints.
  const fittedWidth = Math.max(1, cssW - 2 * margin);
  const fittedHeight = Math.min(availableHeight, fittedWidth / MILLER_ASPECT);
  const x0 = (cssW - fittedWidth) / 2;
  const y0 = top + (availableHeight - fittedHeight) / 2;
  return { x0, y0, x1: x0 + fittedWidth, y1: y0 + fittedHeight };
}

export function renderMillerAstrolabe(
  canvas: HTMLCanvasElement, geo: PolarAzimuthalGeometry, earth: PolarAzimuthalEarth | null, toggles: MillerToggles,
  cssW: number, cssH: number, style: AstrolabeRenderStyle, t: ReturnType<typeof useT>, ringFill: number,
  topBoundary = 0, dpr?: number, zoom: AstrolabeZoom = ASTROLABE_ZOOM_IDENTITY, rete?: AstrolabeReteSurface,
): AstrolabeHoverTarget[] | null {
  const draw = new CanvasDraw(canvas);
  const ctx = draw.ctx;
  const colors = style.palette;
  const resolve = toggles.resolveColor ?? createResolvedSemanticChartColorResolver();
  const view = millerPlateFrame(cssW, cssH, style, ringFill, topBoundary);
  const fittedWidth = view.x1 - view.x0;
  const fittedHeight = view.y1 - view.y0;
  const camera = clampAstrolabeZoom(zoom, cssW, cssH, view);
  const rect: MillerLayout = {
    left: view.x0 * camera.k + camera.x,
    top: view.y0 * camera.k + camera.y,
    width: fittedWidth * camera.k,
    height: fittedHeight * camera.k,
  };
  const oldWidth = canvas.width, oldHeight = canvas.height;
  draw.resize(cssW, cssH, dpr);
  const skyLive = canvas.width === oldWidth && canvas.height === oldHeight
    ? toggles.skyLive : toggles.skyLive && { repaint: toggles.skyLive.repaint };
  const background = prepareMillerBackground(ctx, rect, geo, style, { ...toggles, skyLive }, fittedWidth / 2);
  if (background === "wait") return null;
  draw.setDefaultFont(style.typography.fontUi);
  draw.fillBackground(colors.background);
  const { project, altitudeY, bearingX, horizon, retePoint } = millerTransform(rect, geo.lat);
  if (view.x0 >= view.x1 || view.y0 >= view.y1) return [];
  const wrap = { left: rect.left, width: rect.width };
  const layout: Layout = { cx: 0, cy: 0, scale: rect.width / 2, project, wrap };
  const hover: AstrolabeHoverTarget[] = [];
  if (rete) {
    rete.viewport = view;
    rete.center = project(0, 0).map((v, index) => Number.isFinite(v) ? v : index ? rect.top : rect.left) as [number, number];
    rete.retePoint = retePoint;
    rete.screenPoint = (x, y) => project(x / layout.scale, y / layout.scale);
  }
  // Type, markers and strokes use the stereographic plate's own metrics for
  // this pane, so all three projections read at one size at every zoom.
  const plateRadius = resolvePolarPlateFit(cssW, cssH, style, ringFill, topBoundary)?.maxRadiusPx ?? fittedHeight / 2;
  const typography = polarPlateMetrics(plateRadius, camera.k, style);
  const { size } = typography;
  // Line weight and dash lengths grow gently with zoom, like the glyphs; the
  // frame does not zoom and keeps its fitted width.
  const { fine, medium, main, outline: sphereOutline, dashes } = resolveAstrolabeStrokeWidths(style, size, camera.k);
  const frame = resolveAstrolabeStrokeWidths(style, size);
  const baseGlyph = typography.baseGlyph;
  const glyphSize = typography.planetGlyph;
  const ringSize = typography.ringLabel;
  markAstrolabePlanetGlyphSize(canvas, baseGlyph);
  const normalSize = typography.circleLabel;
  const sphere = typography.sphere;
  const dash = (value: readonly number[]) => toggles.atmospheric ? [] : value;

  // Each helper draws on `d`: the plate, or a retained layer (fixedLayerRun).
  const strokeOn = (d: CanvasDraw, paths: readonly PolarPath[], ink: string, weight = fine,
    dash: readonly number[] = [], opacity = 1) => {
    const target = d.ctx;
    target.save();
    target.strokeStyle = ink;
    target.lineWidth = weight;
    target.globalAlpha = opacity;
    target.setLineDash([...dash]);
    target.beginPath();
    for (const path of paths) traceAstrolabePolyline(target, path.map(([x, y]) => project(x, y)), view, wrap);
    target.stroke();
    target.restore();
  };
  const stroke = (paths: readonly PolarPath[], ink: string, weight = fine, dash: readonly number[] = [], opacity = 1) => (
    strokeOn(draw, paths, ink, weight, dash, opacity));
  const lineOn = (d: CanvasDraw, a: [number, number], b: [number, number], ink: string, weight = fine) => {
    d.line([a, b], { fill: ink, width: weight, pixelSnap: false });
  };
  const line = (a: [number, number], b: [number, number], ink: string, weight = fine) => lineOn(draw, a, b, ink, weight);
  const horizontalOn = (d: CanvasDraw, y: number, ink: string, weight = fine) => lineOn(d, [view.x0, y], [view.x1, y], ink, weight);
  const horizontal = (y: number, ink: string, weight = fine) => horizontalOn(draw, y, ink, weight);
  const verticalOn = (d: CanvasDraw, x: number, ink: string, weight = fine) => lineOn(d, [x, view.y0], [x, view.y1], ink, weight);
  const labelAt = (x: number, y: number, label: string, fill: string) => {
    if (pointInView(view, x, y, normalSize) && label) draw.text([x, y], label, {
      size: normalSize, fill, align: "center", baseline: "middle",
    });
  };

  // Fixed furniture: drawn once per camera, pane, style and plate geometry.
  const retained = toggles.retained;
  const lazy = Boolean(retained);
  const layers = fixedLayerRun(retained, draw, { cssW, cssH, dpr, font: style.typography.fontUi },
    ["miller", dpr ?? globalThis.devicePixelRatio, camera.k, camera.x, camera.y, rect.left, rect.top, rect.width, rect.height,
      geo.lat, style, ringFill, topBoundary, toggles.atmospheric]);

  const frameClip = fixedLayerClip(ctx, (target) => {
    target.beginPath();
    target.rect(view.x0, view.y0, view.x1 - view.x0, view.y1 - view.y0);
    target.clip();
  });
  frameClip.enter();
  background.paint(ctx);

  if (toggles.earthMap && earth) layers.fixed("earth-map", [earth], (d) => {
    const target = d.ctx;
    target.save();
    target.translate(rect.left, rect.top);
    const verticalScale = rect.height * MILLER_ASPECT;
    target.scale(rect.width, verticalScale);
    target.lineWidth = fine / Math.min(rect.width, verticalScale);
    target.strokeStyle = colors.earth;
    target.stroke(earthPath(earth, geo.lat));
    target.restore();
  });
  if (toggles.asterisms) {
    layers.flush(frameClip);
    drawAsterisms(draw, layout, view, geo.asterisms, style, size, camera.k, hover, lazy);
  }
  const { radii } = geo;
  const sixHour = geo.frame.sixHour;
  layers.fixed("plate-lines", [toggles.equatorLine !== false, radii.equator, radii.arctic, radii.cancer, radii.capricorn,
    radii.antarctic, Boolean(toggles.almucantars), Boolean(toggles.azimuths), Boolean(toggles.gridTenDegrees),
    toggles.meridianLine !== false, sixHour.x1, sixHour.y1, sixHour.x2, sixHour.y2], (d) => {
    if (toggles.equatorLine !== false) {
      strokeOn(d, [parallel(radii.equator)], colors.equator, fine, dash(dashes.equator));
      strokeOn(d, [radii.arctic, radii.cancer, radii.capricorn, radii.antarctic].map(parallel),
        colors.tropic, fine, dash(dashes.tropic));
    }
    if (toggles.almucantars) {
      const step = toggles.gridTenDegrees ? 10 : 5;
      for (let alt = step - 90; alt < 90; alt += step) {
        if (alt) horizontalOn(d, altitudeY(alt * Math.PI / 180), colors.almucantar, alt % 20 === 0 ? medium : fine);
      }
    }
    if (toggles.azimuths) {
      for (let az = 0; az < 360; az += toggles.gridTenDegrees ? 10 : 5) verticalOn(d, bearingX(az * Math.PI / 180), colors.azimuth);
    }
    if (toggles.meridianLine !== false) {
      d.line([[rect.left + rect.width / 2, view.y0], [rect.left + rect.width / 2, view.y1]],
        { fill: colors.meridian, width: fine, dash: [...dash(dashes.meridian)] });
      const { x1, y1, x2, y2 } = sixHour;
      const path: PolarPath = Array.from({ length: 181 }, (_, index) => {
        const amount = index / 180;
        return [x1 + (x2 - x1) * amount, y1 + (y2 - y1) * amount];
      });
      strokeOn(d, [path], colors.meridian, fine, dash(dashes.meridian));
    }
    verticalOn(d, rect.left + rect.width / 4, colors.primeVertical);
    verticalOn(d, rect.left + rect.width * 3 / 4, colors.primeVertical);
  });
  if (toggles.zodiacalHorizon || toggles.zodiacalMeridian || toggles.declinationCircles) layers.flush(frameClip);
  if (toggles.zodiacalHorizon) stroke(geo.frame.zodiacalHorizon, colors.horizon, fine, dashes.connector);
  if (toggles.zodiacalMeridian) stroke(geo.frame.zodiacalMeridian, colors.meridian, fine, dashes.connector);
  if (toggles.declinationCircles) {
    for (const object of geo.objects) {
      if (object.family === "body") stroke([parallel((90 - object.decl) / 90)],
        resolve(object.colorRole, object.color) ?? colors.star, fine, dashes.connector, style.strokes.connectorOpacity);
    }
  }
  // House lines and numbers follow the stereographic plate: faint dotted ink
  // at the fitted plate, a stronger ink fading in with zoom, tiny numbers at
  // 0.8 of the Capricorn tropic that stick to a visible stretch of their own
  // line once zoomed. Only house data places them, so they are retained.
  const inkRamp = zoomRamp(camera.k, style.zoom.rampStart, style.zoom.rampEnd);
  if (toggles.regioHouses || toggles.hourLines) layers.fixed("houses", [Boolean(toggles.regioHouses),
    Boolean(toggles.hourLines), geo.hourLines, Boolean(toggles.earthInFront), radii.capricorn, ...houseLinesKey(geo.houseLines)], (d) => {
    if (toggles.regioHouses) for (const house of geo.houseLines ?? []) {
      const paths = house.paths.map((path) => path.map(({ x, y }): [number, number] => [x, y]));
      const houseDash = toggles.atmospheric ? [] : dashes.regio;
      strokeOn(d, paths, colors.regio, fine, houseDash);
      if (inkRamp > 0) strokeOn(d, paths, colors.regioZoomed, fine, houseDash, inkRamp);
    }
    if (toggles.hourLines) for (const hour of geo.hourLines ?? []) {
      strokeOn(d, hour.paths.map((path) => path.map(({ x, y }) => [x, y])), colors.hour);
    }

    if (toggles.regioHouses) {
      const houseSize = normalSize * 0.7 * typography.growth.houseNumber;
      const inset = 18;
      const visible = (x: number, y: number) => x >= view.x0 + inset && x <= view.x1 - inset
        && y >= view.y0 + inset && y <= view.y1 - inset && !(toggles.earthInFront && y > horizon);
      const houseInk = (house: number, x: number, y: number, align: CanvasTextAlign, baseline: CanvasTextBaseline) => {
        const options = { size: houseSize, align, baseline };
        d.text([x, y], String(house), { ...options, fill: colors.regio });
        if (inkRamp > 0) d.text([x, y], String(house), { ...options, fill: colors.regioZoomed, opacity: inkRamp });
      };
      for (const house of geo.houseLines ?? []) {
        const anchor = astrolabeHouseLabelAnchor(house.paths, geo.radii.capricorn);
        if (!anchor) continue;
        const [x, y] = project(anchor.x, anchor.y);
        if (camera.k < style.zoom.rampStart) {
          const lx = x + style.layout.circleLabelOffsetX, ly = y + style.layout.circleLabelOffsetY;
          if (visible(lx, ly)) houseInk(house.house, lx, ly, "left", "top");
          continue;
        }
        // Screen runs split at the azimuth seam; no ecliptic circle here, so the
        // number takes the visible point of its line nearest its fitted place.
        const runs: Array<Array<[number, number]>> = [];
        for (const path of house.paths) {
          let run: Array<[number, number]> = [];
          for (const point of path) {
            const next = project(point.x, point.y);
            if (!Number.isFinite(next[0]) || (run.length && Math.abs(next[0] - run[run.length - 1][0]) > rect.width / 2)) {
              if (run.length > 1) runs.push(run);
              run = [];
            }
            if (Number.isFinite(next[0])) run.push(next);
          }
          if (run.length > 1) runs.push(run);
        }
        const sticky = stickyHouseNumber(runs, [x, y], Infinity, [x, y], houseSize, visible);
        if (sticky) houseInk(house.house, sticky[0], sticky[1], "center", "middle");
      }
    }
  });
  layers.flush(frameClip);

  // === Zodiac: the stereographic rete band, unrolled along the ecliptic ===
  // Everything hangs from the true ecliptic toward the celestial pole, as on
  // the stereographic plate: the graduated sign band (with the zodiac ring
  // off, the chosen ecliptic engraving and small signs), then the term ring,
  // the decan ring and the close-up 0° labels. Lengths follow the
  // stereographic plate's own radius for this pane, growing with zoom.
  const maxRadiusPx = plateRadius * camera.k;
  const tick = maxRadiusPx * style.layout.tickStepScale;
  // Unit screen normal of the ecliptic at a plate point, on the pole's side.
  const inwardNormal = (px: number, py: number, tx: number, ty: number): [number, number] => {
    const [x, y] = project(px, py);
    const toward = (dx: number, dy: number): [number, number] => {
      const [nextX, nextY] = project(px + dx * 1e-4, py + dy * 1e-4);
      const sx = nextX - x;
      return [sx - Math.round(sx / rect.width) * rect.width, nextY - y];
    };
    const [dx, dy] = toward(tx, ty);
    const length = Math.hypot(dx, dy);
    if (!(length > 0)) return [0, 1];
    const nx = -dy / length, ny = dx / length;
    const flip = -ty * px + tx * py > 0 ? -1 : 1;
    const [sx, sy] = toward(-ty * flip, tx * flip);
    return nx * sx + ny * sy >= 0 ? [nx, ny] : [-nx, -ny];
  };
  const ecliptic = geo.ecliptic[0];
  // The daemon samples the chart zodiac one degree a sample.
  const samples: EclipticSample[] | null = ecliptic?.length >= 360 ? ecliptic.slice(0, 360).map(([px, py], i) => {
    const [x, y] = project(px, py);
    const [bx, by] = ecliptic[(i + 359) % 360], [ax, ay] = ecliptic[(i + 1) % 360];
    const [nx, ny] = inwardNormal(px, py, ax - bx, ay - by);
    return { x, y, nx, ny };
  }) : null;
  const at = (sample: EclipticSample, depth: number): [number, number] => (
    [sample.x + sample.nx * depth, sample.y + sample.ny * depth]
  );
  const divisions = geo.zodiacDivisions;
  const termRing = Boolean(toggles.terms && divisions?.terms.length);
  const decanRing = Boolean(toggles.decans && divisions?.decans.length);
  const bare = !toggles.zodiacWheel;
  const engraving = bare ? eclipticEngraving(toggles.eclipticStyle, style.layout) : null;
  const engravingDepth = engraving ? eclipticEngravingDepth(engraving, tick) : 0;
  const fullBand = maxRadiusPx * style.layout.bandWidthScale;
  const bandWidth = termRing || decanRing ? fullBand * style.layout.divisionSignShare : fullBand;
  const termEdge = bandWidth + (termRing ? maxRadiusPx * style.layout.termBandScale : 0);
  const reteEdge = termEdge + (decanRing ? maxRadiusPx * style.layout.decanBandScale : 0);
  const bareTick = tick * style.layout.bareEclipticTickScale;
  const detail = astrolabeZoomDetail(camera.k);
  const ringSignSize = typography.radius / style.typography.signFontDivisor;
  // The bare ecliptic's small signs grow to the term glyph size by full zoom.
  const signSize = Math.max(bare
    ? astrolabeBareSignGlyphSize(ringSignSize * style.layout.bareSignGlyphScale,
      plateRadius * style.layout.termBandScale * style.layout.divisionGlyphScale, camera.k)
    : ringSignSize, detail.size * zoomRamp(camera.k, 1, 2));
  const signDepth = bare
    ? astrolabeBareSignDepth({ rulerEdge: engraving ? engravingDepth : bareTick * 4,
      ringEdge: termRing || decanRing ? bandWidth : null,
      clearance: engraving ? Math.max(2, tick * 0.6) : 0, glyphSize: signSize })
    : bandWidth / 2;
  // Innermost engraving on the rete, reached by the Asc/Dsc lines.
  const contentDepth = !bare || termRing || decanRing ? reteEdge : signDepth + signSize * 0.6;
  const bandRail = (depth: number, ink: string) => {
    if (!samples) return;
    ctx.save();
    ctx.strokeStyle = ink;
    ctx.lineWidth = fine;
    ctx.beginPath();
    traceAstrolabePolyline(ctx, [...samples, samples[0]].map((sample) => at(sample, depth)), view, wrap);
    ctx.stroke();
    ctx.restore();
  };
  if (!engraving) stroke(geo.ecliptic, colors.ecliptic, medium);
  if (engraving && samples) {
    engraveEcliptic(ctx, samples, engraving, tick, { fine, medium }, colors.ecliptic,
      { from: 0, to: engravingDepth + tick * (engraving.kind === "scale" ? 0.5 : 0.8) },
      (points) => traceAstrolabePolyline(ctx, points, view, wrap));
  } else if (samples) {
    // 1°, 5° and 10° ticks into the band; sign starts run through the rings.
    ctx.save();
    ctx.strokeStyle = colors.ecliptic;
    for (const signStart of [false, true]) {
      ctx.beginPath();
      ctx.lineWidth = signStart ? medium : fine;
      samples.forEach((sample, degree) => {
        if ((degree % 30 === 0) !== signStart) return;
        const level = signStart ? 4 : degree % 10 === 0 ? 3 : degree % 5 === 0 ? 2 : 1;
        const depth = bare ? bareTick * level : signStart ? reteEdge : tick * level;
        if (!pointInView(view, sample.x, sample.y, depth)) return;
        ctx.moveTo(sample.x, sample.y);
        ctx.lineTo(...at(sample, depth));
      });
      ctx.stroke();
    }
    ctx.restore();
  }
  if (!bare) bandRail(bandWidth, colors.ecliptic);
  else if (termRing || decanRing) bandRail(bandWidth, colors.termRing);
  if (divisions && (termRing || decanRing)) {
    const glyphColor = (entry: AstrolabeZodiacDivision) => divisionGlyphColor(
      entry, divisions.inheritPlanetColors, colors.subdivisionGlyph, resolve);
    const shared = { outward: false, opacity: 1, nearEdge: false, signBoundary: bare } as const;
    if (termRing) drawEclipticDivisionBand(draw, layout, view, geo.ecliptic, {
      ...shared, entries: divisions.terms, kind: "term", gap: bandWidth, depth: termEdge - bandWidth,
      boundaryColor: colors.termBoundary,
    }, style, fine, glyphColor, hover, t("astrolabe.terms"), inwardNormal);
    if (decanRing) drawEclipticDivisionBand(draw, layout, view, geo.ecliptic, {
      ...shared, entries: divisions.decans, kind: "decan", gap: termEdge, depth: reteEdge - termEdge,
      boundaryColor: colors.decanBoundary,
    }, style, fine, glyphColor, hover, t("astrolabe.decans"), inwardNormal);
  }
  // Sign glyphs at mid-sign, centred in the band, in the sign's own tint.
  if (samples) for (const sign of geo.zodiacSigns ?? []) {
    const [gx, gy] = at(samples[(sign.sign * 30 + 15) % 360], signDepth);
    if (!pointInView(view, gx, gy, signSize)) continue;
    rete?.markers.push({ x: gx, y: gy, size: signSize });
    draw.text([gx, gy], sign.glyph, {
      font: style.typography.fontSymbols, size: signSize, align: "center", baseline: "middle",
      fill: resolve(sign.colorRole ?? null, sign.color ?? colors.ecliptic) ?? colors.ecliptic,
      // Rete text moves with time: unsnapped, so it glides (no 1 px steps).
      pixelSnap: false,
    });
  }
  // Close-up 0° labels at the sign starts, inside everything else.
  const numberDepth = (bare ? Math.max(contentDepth, signDepth + signSize * 0.6) : contentDepth) + detail.size * 0.85;
  if (samples && detail.opacity > 0) for (const degree of geo.zodiacDegrees ?? []) {
    if (degree.degree !== 0) continue;
    const [lx, ly] = at(samples[(degree.sign * 30) % 360], numberDepth);
    if (!pointInView(view, lx, ly, detail.size)) continue;
    rete?.markers.push({ x: lx, y: ly, size: detail.size });
    draw.text([lx, ly], degree.label, { size: detail.size, opacity: detail.opacity,
      fill: colors.ecliptic, align: "center", baseline: "middle", pixelSnap: false });
  }
  if (rete) {
    // One continuous grab strip over the whole band, as on the other plates.
    rete.grab = astrolabeGrabZoom(style, camera.k);
    const grabDepth = Math.max(contentDepth, bare ? signDepth + signSize / 2 : 0);
    deferReteSegments(rete, lazy, () => {
      for (const path of geo.ecliptic) {
        const { points, normals } = eclipticBandGeometry(layout, path, false, inwardNormal);
        addEclipticGrabBand(rete, points, normals, 0, grabDepth, 20, wrap);
      }
    });
  }

  // Stars come from the shared star layer and label option, as on the other
  // plates. Marked stars stay named pointers whatever the star layer, as on
  // the stereographic plate. Miller names stars at the plate's ring-label size.
  const starRadius = typography.starRadius;
  const starLabelSize = typography.ringLabel;
  const marked = geo.objects.filter((object) => object.ringFamily === "markedStar" && object.starCode);
  const markedCodes = new Set(marked.map((object) => object.starCode));
  const magnitudes = new Map(geo.stars.map((star) => [star.name, star.mag]));
  // The star and its name both hover, as on the polar plate; the targets are
  // built when the pointer asks (deferHoverTargets).
  const starHover = (targets: AstrolabeHoverTarget[], target: AstrolabeHoverTarget, label: string,
    metrics: ReturnType<typeof starPointerMetrics>) => {
    targets.push(target);
    if (!label) return;
    const ink = draw.textbounds(label, { font: style.typography.fontUi, size: metrics.labelSize, baseline: "middle" });
    targets.push({ ...target, x: target.x + metrics.labelOffset + ink.x + ink.w / 2, y: target.y + ink.y + ink.h / 2,
      width: ink.w, height: ink.h });
  };
  type Shown = (pointer: StarPointerPaint, target: AstrolabeHoverTarget, metrics: ReturnType<typeof starPointerMetrics>) => void;
  const shownStars = (each: Shown) => {
    if (toggles.stars) for (const star of geo.stars) {
      if (markedCodes.has(star.name)) continue;
      const [x, y] = project(star.x, star.y);
      const label = starLabelShown(toggles.starLabels, star.inSettings) ? star.starName || star.name : "";
      const starMetrics = starPointerMetrics(starRadius * 2.5, star.mag, starLabelSize, style);
      if (!starPointerInView(view, x, y, starMetrics, label)) continue;
      each({ x, y, baseRadius: starRadius * 2.5, mag: star.mag, name: label, labelSize: starLabelSize },
        starHoverTarget({ ...star, name: star.starName || star.name, nom: star.name }, x, y, starMetrics.radius), starMetrics);
    }
    for (const star of marked) {
      const [x, y] = project(star.x, star.y);
      const code = star.starCode ?? "", label = star.label ?? "", mag = magnitudes.get(code);
      const starMetrics = starPointerMetrics(starRadius * 4, mag, starLabelSize, style, true);
      if (!starPointerInView(view, x, y, starMetrics, label)) continue;
      each({ x, y, baseRadius: starRadius * 4, mag, name: label, labelSize: starLabelSize, forceGlyph: true },
        starHoverTarget({ name: label, nom: code, lon: star.longitude ?? 0, position: star.hoverPosition },
          x, y, starMetrics.radius), starMetrics);
    }
  };
  const pointers: StarPointerPaint[] = [];
  shownStars((pointer) => pointers.push(pointer));
  drawStarPointers(draw, pointers, style);
  deferHoverTargets(hover, lazy, () => {
    const targets: AstrolabeHoverTarget[] = [];
    shownStars((pointer, target, metrics) => starHover(targets, target, pointer.name, metrics));
    return targets;
  });
  // Fixed stars are drawn above, never again as ring objects.
  const objects = geo.objects.flatMap((object) => {
    if (object.starCode) return [];
    const [x, y] = project(object.x, object.y);
    const radius = sphere * (object.isSun ? style.markers.sunSphereScale : 1);
    return pointInView(view, x, y, radius) ? [{ object, x, y, radius }] : [];
  });
  // Bodies and their labels are the only obstacles: a body may cross an
  // angle, its line or its label, as it does in the sky.
  const occupied: AstrolabeLabelBox[] = objects.flatMap(({ object, x, y, radius }) => object.family === "angle" ? []
    : [{ x: x - radius, y: y - radius, width: radius * 2, height: radius * 2 }]);
  const labelFade = style.collision.labelFade;
  const labelMemory = astrolabeLabelMemory(canvas);
  const viewport = { x: view.x0 + frame.main, y: view.y0 + frame.main,
    width: Math.max(0, view.x1 - view.x0 - 2 * frame.main), height: Math.max(0, view.y1 - view.y0 - 2 * frame.main) };
  const angleSize = typography.angleLabel;
  const inkOf = (object: (typeof objects)[number]["object"]) => object.family === "angle"
    ? colors.horizon : resolve(object.colorRole, object.color) ?? colors.star;
  const targetOf = (object: (typeof objects)[number]["object"], x: number, y: number, radius: number): AstrolabeHoverTarget | null =>
    object.hoverName ? {
      x, y, width: radius * 2, height: radius * 2, name: object.hoverName, position: object.hoverPosition,
      inspector: object.bodyId != null ? { kind: "planet", seId: object.bodyId }
        : object.id === "point:fortune" && object.longitude != null ? { kind: "fortune", longitude: object.longitude }
          : angleInspector(object.id, geo.delta),
    } : null;
  // Body labels first (layout only), so the calm labels below know where
  // the bodies and their labels will be.
  const bodies = objects.flatMap((entry) => {
    const { object, x, y, radius } = entry;
    if (object.family === "angle") return [];
    const parts = object.segments?.length ? object.segments.map(({ text, kind }) => ({ text, symbol: kind === "planet" }))
      : [{ text: object.glyph || object.label, symbol: Boolean(object.glyph && object.glyphFont === "symbol") }];
    const labelSize = object.family === "ring" || parts.every(({ symbol }) => !symbol) ? ringSize : glyphSize;
    const runs = parts.flatMap(({ text, symbol }) => {
      if (!text) return [];
      const font = symbol ? style.typography.fontSymbols : style.typography.fontUi;
      return [{ text, font, width: draw.textsize(text, { font, size: labelSize })[0] }];
    });
    const labelWidth = runs.reduce((width, run) => width + run.width, 0);
    const box = labelWidth > 0 ? localLabelBox(x, y, labelWidth, labelSize,
      Math.max(radius * 2, main * 2), viewport, occupied, fine,
      { memory: labelMemory, id: object.id, hold: labelSize * style.collision.stickyScale }) : null;
    if (box) occupied.push(box);
    return [{ ...entry, runs, labelSize, box }];
  });

  // Frame and angle labels: one fixed offset each, painted under the bodies,
  // faded where a body or its label covers them (astrolabeCalmLabelAlpha).
  const calmAt = (x: number, y: number, label: string, fill: string, moving = false) => {
    if (pointInView(view, x, y, normalSize)) drawAstrolabeCalmLabel(draw, [x, y], label, {
      size: normalSize, fill, align: "center", baseline: "middle", ...(moving ? { pixelSnap: false } : {}),
    }, occupied, labelFade);
  };
  const middleX = rect.left + rect.width / 2;
  calmAt(middleX, rect.top + normalSize, t("astrolabe.zenith"), colors.equatorLabel);
  calmAt(middleX, rect.top + rect.height - normalSize, t("astrolabe.nadir"), colors.equatorLabel);
  const { east, west, eclipticPole } = geo.framePoints;
  // The polar plate's frame-point markers, unzoomed like the polar plate's.
  for (const [point, label] of [[east, t("astrolabe.eastPoint")], [west, t("astrolabe.westPoint")],
    [eclipticPole, t("astrolabe.eclipticPole")]] as const) {
    const [x, y] = project(point.x, point.y);
    if (!pointInView(view, x, y)) continue;
    drawAstrolabeFramePoint(draw, x, y, label, "dot", typography.baseSphere, normalSize, style, fine, occupied,
      point === eclipticPole);
  }
  if (toggles.equatorLine !== false) {
    const [x, y] = project(0, -geo.radii.equator);
    calmAt(x, y - normalSize, t("astrolabe.equator"), colors.equatorLabel);
  }
  if (geo.zodiacSigns?.length) {
    const sign = geo.zodiacSigns[0];
    const [x, y] = project(sign.x, sign.y);
    calmAt(x, y + normalSize, t("astrolabe.ecliptic"), colors.ecliptic, true);
  }
  const horizonLabel = () => {
    if (toggles.horizonLine === false) return;
    drawAstrolabeCalmLabel(draw, [middleX + style.layout.circleLabelOffsetX, horizon + style.layout.circleLabelOffsetY],
      t("astrolabe.horizon"), { size: normalSize, fill: colors.horizon }, occupied, labelFade);
  };
  if (!toggles.earthInFront) horizonLabel();
  // MC, IC and the other angles keep their cross and a label just right of
  // it, so on the vertical meridian the MC simply moves up and down, like
  // the stereographic MC. Asc/Dsc are drawn on the horizon below.
  for (const { object, x, y, radius } of objects) {
    if (object.family !== "angle" || object.id === "angle:asc" || object.id === "angle:dsc") continue;
    const ink = inkOf(object);
    // The polar plate's angle cross.
    const arm = typography.baseSphere * 1.8;
    line([x - arm, y], [x + arm, y], ink, medium);
    line([x, y - arm], [x, y + arm], ink, medium);
    const box = drawAstrolabeCalmLabel(draw, [x + arm + angleSize * 0.35, y], object.glyph || object.label || "", {
      size: angleSize, fill: ink, align: "left", baseline: "middle", pixelSnap: false,
    }, occupied, labelFade);
    const target = targetOf(object, x, y, radius);
    if (target) {
      hover.push(target);
      if (box) hover.push({ ...target, ...box, x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
  }

  for (const { object, x, y, radius, runs, labelSize, box } of bodies) {
    const ink = inkOf(object);
    // Marker and label share one unsnapped point and move together.
    draw.circle([x, y], radius, {
      fill: object.above || object.isSun ? ink : undefined, outline: ink, width: sphereOutline, pixelSnap: false,
    });
    if (box) {
      let left = box.x;
      for (const { text, font, width } of runs) {
        draw.text([left, box.y + box.height / 2], text, { size: labelSize, font, fill: ink, baseline: "middle", pixelSnap: false });
        left += width;
      }
    }
    const target = targetOf(object, x, y, radius);
    if (target) {
      hover.push(target);
      if (box) hover.push({ ...target, ...box, x: box.x + box.width / 2, y: box.y + box.height / 2 });
    }
    rete?.markers.push({ x, y, size: radius * 2 });
  }
  if (toggles.pdReprojection) paintPdReprojection(draw, geo, layout, view, style, sphere, fine, hover, rete, t, resolve, camera.k, toggles.pdFocus, glyphSize);

  // The Asc/Dsc reach across the whole band, as on the other plates.
  const { outward, inward } = eclipticAngleReach(tick, contentDepth, 0, 0, false, false);
  // Asc/Dsc labels sit a fixed distance up the line, on the sky side.
  const horizonAngles = objects.flatMap(({ object, x }) => {
    if ((object.id !== "angle:asc" && object.id !== "angle:dsc") || !pointInView(view, x, horizon)) return [];
    const tangent = eclipticTangent(geo.ecliptic, object.x, object.y);
    if (!tangent) return [];
    const [nx, ny] = inwardNormal(object.x, object.y, ...tangent);
    const labelGap = angleSize * 0.8;
    const labelOffset = ny > 0 ? -outward - labelGap : inward + labelGap;
    const labelY = horizon + ny * labelOffset;
    const label = object.glyph || object.label;
    const width = label ? draw.textsize(label, { size: angleSize })[0] : 0;
    const halfWidth = width / 2 + main;
    const labelX = Math.max(view.x0 + halfWidth, Math.min(view.x1 - halfWidth, x + nx * labelOffset));
    return [{ object, x, nx, ny, label, width, labelX, labelY }];
  });
  if (toggles.earthInFront) {
    const earthOpacity = toggles.earthOpacity ?? 1;
    background.paintGround(ctx, earthOpacity);
    if (earthOpacity >= 1 && rete) rete.ground = (_, y) => y > horizon + main;
  }
  // The rete arc; chart time has none.
  if (geo.infoLabel) labelAt(middleX, rect.top + rect.height - normalSize * 3, geo.infoLabel.arc, colors.meridian);
  if (toggles.horizonLine !== false) horizontal(horizon, colors.horizon, main);
  if (toggles.earthInFront) horizonLabel();
  background.paintObservers(ctx);
  const visibleHover = toggles.earthInFront && (toggles.earthOpacity ?? 1) >= 1
    ? resolveAstrolabeHoverTargets(hover).filter((target) => target.y <= horizon + main) : hover;
  // Like the stereographic horizon angles, these marks are foreground ink.
  for (const { object, x, nx, ny, label, width, labelX, labelY } of horizonAngles) {
    draw.line([[x - nx * outward, horizon - ny * outward], [x + nx * inward, horizon + ny * inward]], {
      fill: colors.meridian, width: fine, dash: [...dash(dashes.meridian)], pixelSnap: false,
    });
    if (object.hoverName) visibleHover.push({
      x: x + nx * (inward - outward) / 2, y: horizon + ny * (inward - outward) / 2,
      width: Math.abs(nx) * (outward + inward) + fine, height: Math.abs(ny) * (outward + inward) + fine,
      name: object.hoverName, position: object.hoverPosition, inspector: angleInspector(object.id, geo.delta) });
    if (!label) continue;
    drawAstrolabeCalmLabel(draw, [labelX, labelY], label, {
      size: angleSize, fill: colors.meridian, align: "center", baseline: "middle", pixelSnap: false,
    }, occupied, labelFade);
    if (object.hoverName) visibleHover.push({ x: labelX, y: labelY, width, height: angleSize,
      name: object.hoverName, position: object.hoverPosition, inspector: angleInspector(object.id, geo.delta) });
  }
  ctx.restore();

  // The same inner rule, outer rail and three tick lengths as the circular
  // limb, unfolded onto the edges of the azimuth scale.
  // The frame stays put while the picture zooms, so its scale does not grow.
  const frameTick = fittedHeight / 2 * style.layout.tickStepScale;
  const rail = frameTick * 3;
  const cardinals = (["N", "E", "S", "W", "N"] as const).map((cardinal) => t(`astrolabe.cardinal${cardinal}`));
  layers.fixed("frame", cardinals, (d) => {
    const ctx = d.ctx;
    ctx.save();
    ctx.strokeStyle = colors.capricorn;
    ctx.beginPath();
    ctx.rect(view.x0, view.y0, fittedWidth, fittedHeight);
    ctx.lineWidth = frame.main;
    ctx.stroke();
    ctx.beginPath();
    ctx.rect(view.x0 - rail, view.y0 - rail, fittedWidth + rail * 2, fittedHeight + rail * 2);
    ctx.lineWidth = frame.fine;
    ctx.stroke();
    const rulerY = [view.y0, view.y1] as const;
    const degreeWidth = rect.width / 360;
    const firstDegree = Math.max(0, Math.ceil((view.x0 - rect.left) / degreeWidth));
    const lastDegree = Math.min(360, Math.floor((view.x1 - rect.left) / degreeWidth));
    ctx.beginPath();
    for (let degree = firstDegree; degree <= lastDegree; ++degree) {
      const x = rect.left + degree * degreeWidth;
      const length = frameTick * (degree % 10 === 0 ? 3 : degree % 5 === 0 ? 2 : 1);
      ctx.moveTo(x, rulerY[0]);
      ctx.lineTo(x, rulerY[0] - length);
      ctx.moveTo(x, rulerY[1]);
      ctx.lineTo(x, rulerY[1] + length);
    }
    ctx.stroke();
    ctx.restore();

    const cardinalSize = typography.cardinal;
    for (const [i, cardinal] of cardinals.entries()) {
      const x = rect.left + rect.width * i / 4;
      if (x < view.x0 || x > view.x1) continue;
      d.text([x, rulerY[1] + rail + cardinalSize], cardinal, {
        align: "center", baseline: "middle", fill: colors.cardinal, size: cardinalSize,
      });
    }
  });
  layers.done();
  return visibleHover;
}
