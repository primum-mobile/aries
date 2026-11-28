// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris GPU curve layer: the transit curves on their own canvas
// between the 2D under-layer (declination range, grid, orb bands, reading
// line) and the 2D plot layer (marks, rules, labels, radix, events), drawn by
// the graphics kit's polyline layer (lib/graphics/gl/layers.ts) on a kit
// surface (lib/graphics/gl/surface.ts). Each resident month's curves are
// uploaded once as a polyline buffer (ephemeris-curve-geometry.ts); the plot
// mapping is the kit's planar camera with the block's day offset per draw,
// and ink, widths, visibility and the highlight are a style table (a colour
// column per sign, a row per planet slot), so a pan, zoom, hover or theme
// change rebuilds no geometry. Export and print keep the Canvas 2D curves;
// while WebGL2 is unavailable or its context is lost the live view falls
// back to them (ephemerisCurveLayerActive).

import type { PlanarCamera } from "../graphics/camera";
import { PolylineLayer, setBlend, StyleTable, type LayerFrame, type PolylineBuffer } from "../graphics/gl/layers";
import { GlSurface } from "../graphics/gl/surface";
import { premultipliedColor } from "../graphics/style";
import { canvasDrawOf } from "./canvas-draw";
import type { EphemerisCamera } from "./ephemeris-camera";
import {
  ephemerisCurveGeometry,
  ephemerisCurvePlanetIds,
  ephemerisCurveSlot,
  ephemerisCurveVariant,
  ephemerisCurveWrapsAt,
  frameNeighbourLookup,
  type EphemerisCurveGeometry,
  type EphemerisNeighbourLookup,
} from "./ephemeris-curve-geometry";
import type { EphemerisFrameData } from "./ephemeris-block-store";
import { DECLINATION_LIMIT, SIGN_NUM, type EphemerisGeometry } from "./ephemeris-geometry";
import { ephemerisInkTable } from "./ephemeris-ink";
import { sceneModulus, type EphemerisPlotGpuCurves } from "./ephemeris-plot-paint";
import type { EphemerisRenderStyle } from "./ephemeris-render-style";
import type { EphemerisScene } from "./ephemeris-scene";
import type { EphemerisBlock } from "./ephemeris-wire";

/** Style table: a colour column per sign, then the kit's two meta texels. */
const STYLE_COLUMNS = SIGN_NUM;
const STYLE_ROW_FLOATS = (STYLE_COLUMNS + 2) * 4;
/** Meta texel 2, x: round caps at subpath ends (the 2D painter's lineCap). */
const ROUND_CAP = 1;

export type EphemerisGlCurveFrame = Readonly<{
  size: Readonly<{ w: number; h: number; dpr: number }>;
  geo: EphemerisGeometry;
  camera: EphemerisCamera;
  data: EphemerisFrameData;
  scene: EphemerisScene;
  style: EphemerisRenderStyle;
  /** Seam neighbours (the store's peekBlock); absent = the frame's blocks. */
  lookup?: EphemerisNeighbourLookup;
}>;

export type EphemerisGlCurveStats = Readonly<{ buffers: number; draws: number; segments: number; uploads: number }>;

type Entry = { rows: EphemerisBlock["rows"]; dataKey: string; monthIndex: number; geometry: EphemerisCurveGeometry; buffer: PolylineBuffer };

type Styles = { ink: unknown; data: Float32Array; highlight: number };

/** Which path paints the live curves this frame: the one decision. */
export function ephemerisCurveLayerActive(layer: EphemerisGlCurves | null | undefined): layer is EphemerisGlCurves {
  return layer != null && layer.active;
}

/** The style rows for this scene and style: one per planet slot, its sign
 * colours, width, visibility and round caps; and the highlighted slot. */
function curveStyles(scene: EphemerisScene, style: EphemerisRenderStyle): Styles {
  const table = ephemerisInkTable(scene, style);
  let rows = 1;
  for (const planet of scene.planets) rows = Math.max(rows, ephemerisCurveSlot(planet.id) + 1);
  const data = new Float32Array(rows * STYLE_ROW_FLOATS);
  let highlight = -1;
  for (const planet of scene.planets) {
    const ink = table.get(planet.id);
    if (!ink) continue;
    const slot = ephemerisCurveSlot(planet.id);
    const row = slot * STYLE_ROW_FLOATS;
    const visible = Boolean(scene.visible[planet.id]);
    for (let sign = 0; sign < SIGN_NUM; sign++) data.set(premultipliedColor(ink.bySign[sign]), row + sign * 4);
    data[row + STYLE_COLUMNS * 4] = ink.width;
    data[row + (STYLE_COLUMNS + 1) * 4] = ROUND_CAP;
    data[row + (STYLE_COLUMNS + 1) * 4 + 1] = visible ? 1 : 0;
    if (ink.highlighted && visible) highlight = slot;
  }
  return { ink: table, data, highlight };
}

export class EphemerisGlCurves {
  private readonly polylines: PolylineLayer;
  private readonly styleTable: StyleTable;
  private readonly entries = new Map<string, Entry>();
  private styles: Styles | null = null;
  /** Buffer uploads in the frame being drawn. */
  private uploads = 0;
  private last: EphemerisGlCurveStats = { buffers: 0, draws: 0, segments: 0, uploads: 0 };
  private readonly unsubscribe: Array<() => void>;

  private constructor(private readonly surface: GlSurface, onChange: () => void) {
    this.polylines = new PolylineLayer(surface);
    this.styleTable = new StyleTable(surface);
    this.unsubscribe = [
      surface.onContextLost(() => {
        // The context took every buffer with it; geometry stays cached on the CPU.
        this.entries.clear();
        onChange();
      }),
      surface.onContextRestored(onChange),
    ];
  }

  /** The layer on `canvas`, or null when WebGL2 is unavailable (the view
   * then keeps the 2D curves). `onChange` asks for a frame after a context
   * loss or restore. */
  static create(canvas: HTMLCanvasElement, onChange: () => void): EphemerisGlCurves | null {
    const surface = GlSurface.create(canvas, { alpha: true });
    return surface ? new EphemerisGlCurves(surface, onChange) : null;
  }

  get active(): boolean {
    return this.surface.active;
  }

  stats(): EphemerisGlCurveStats {
    return this.last;
  }

  /** GPU buffers held (one per resident month and variant drawn). */
  get bufferCount(): number {
    return this.entries.size;
  }

  /** Free the buffers of months the store no longer holds. */
  sweep(isResident: (dataKey: string, monthIndex: number, rows: EphemerisBlock["rows"]) => boolean): void {
    for (const [key, entry] of this.entries) {
      if (isResident(entry.dataKey, entry.monthIndex, entry.rows)) continue;
      this.polylines.release(entry.buffer);
      this.entries.delete(key);
    }
  }

  /** Clear the layer (the fallback path or an empty frame). */
  clear(): void {
    this.surface.clear();
  }

  /** The month's buffer, uploaded only when its geometry changed (or the context is new). */
  private upload(key: string, block: EphemerisBlock, geometry: EphemerisCurveGeometry): Entry | null {
    let entry = this.entries.get(key);
    if (entry && entry.geometry === geometry && entry.buffer.generation === this.surface.generation) {
      entry.rows = block.rows;
      return entry;
    }
    const buffer = this.polylines.upload(geometry.bytes, entry?.buffer);
    if (!buffer) return null;
    this.uploads++;
    if (entry) {
      entry.geometry = geometry;
      entry.rows = block.rows;
      entry.buffer = buffer;
    } else {
      entry = { rows: block.rows, dataKey: block.dataKey, monthIndex: block.monthIndex, geometry, buffer };
      this.entries.set(key, entry);
    }
    return entry;
  }

  /** Paint the frame's curves; false when the layer cannot (the caller
   * paints the 2D curves instead). */
  draw({ size, geo, camera, data, scene, style, lookup }: EphemerisGlCurveFrame): boolean {
    const gl = this.surface.gl;
    if (!gl) return false;
    this.surface.resize(size.w, size.h, size.dpr);
    this.surface.clear();
    let draws = 0;
    let segments = 0;
    this.uploads = 0;
    const done = () => {
      this.last = { buffers: this.entries.size, draws, segments, uploads: this.uploads };
      return true;
    };
    if (geo.w < style.layout.minCanvasWidth || geo.h < style.layout.minCanvasHeight || geo.plotWidth <= 0 || camera.spanDays <= 0) return done();
    const modulus = sceneModulus(scene);
    const planetIds = ephemerisCurvePlanetIds(scene);
    const variant = ephemerisCurveVariant(scene.mode, modulus, planetIds);
    const neighbours = lookup ?? frameNeighbourLookup(data.blocks);
    const ink = ephemerisInkTable(scene, style);
    if (this.styles?.ink !== ink) this.styles = curveStyles(scene, style);
    const styles = this.styles;
    const dpr = size.dpr;
    // The plot mapping as the camera: x = xOrig + (offset + t) · px per day;
    // longitude y = yTop + v / modulus · plotHeight; declination
    // y = yBottom − (v + limit) · plotHeight / (2 · limit), the limit as the y offset.
    const declination = scene.mode === "declination";
    const view: PlanarCamera = {
      sx: geo.plotWidth / camera.spanDays,
      sy: declination ? -geo.plotHeight / (2 * DECLINATION_LIMIT) : geo.plotHeight / modulus,
      tx: geo.xOrig,
      ty: declination ? geo.yBottom : geo.yTop,
      width: size.w,
      height: size.h,
      dpr,
    };
    const yOffset = declination ? DECLINATION_LIMIT : 0;
    // The 2D painter's plot clip: rect(xOrig, yTop - 0.5, plotWidth, plotHeight + 1).
    const clipRect = [geo.xOrig * dpr, (geo.yTop - 0.5) * dpr, geo.plotRight * dpr, (geo.yBottom + 0.5) * dpr] as const;
    const frame: LayerFrame = { camera: view, clipRect };
    const startJd = camera.startJd;
    const endJd = startJd + camera.spanDays;
    const drawn: Array<{ buffer: PolylineBuffer; offset: readonly [number, number] }> = [];
    for (const block of data.blocks) {
      if (block.startJd > endJd + 2 || block.startJd + block.days + 2 < startJd) continue;
      const geometry = ephemerisCurveGeometry(block, planetIds, scene.mode, modulus, neighbours, variant);
      if (geometry.segments === 0) continue;
      const entry = this.upload(`${block.dataKey}|${block.monthIndex}|${variant}`, block, geometry);
      if (!entry) continue;
      drawn.push({ buffer: entry.buffer, offset: [block.startJd - startJd, yOffset] });
      segments += geometry.segments;
    }
    // Fragments outside the plot are cut before shading; the clip rect
    // gives the edge its coverage.
    gl.enable(gl.SCISSOR_TEST);
    const sx = Math.max(0, Math.floor(clipRect[0]));
    const sy = Math.max(0, Math.floor(clipRect[1]));
    const height = this.surface.deviceHeight;
    gl.scissor(sx, Math.max(0, height - Math.ceil(clipRect[3])), Math.max(0, Math.ceil(clipRect[2]) - sx), Math.max(0, Math.ceil(clipRect[3]) - sy));
    setBlend(gl);
    // The highlighted curve over every other: all but its row, then its row alone.
    const passes = styles.highlight >= 0
      ? [{ row: styles.highlight, keep: false }, { row: styles.highlight, keep: true }]
      : [null];
    for (const rowFilter of passes) draws += this.polylines.drawEach(drawn, this.styleTable, styles.data, STYLE_COLUMNS, frame, rowFilter);
    gl.disable(gl.BLEND);
    gl.disable(gl.SCISSOR_TEST);
    return done();
  }

  dispose(): void {
    for (const unsubscribe of this.unsubscribe) unsubscribe();
    for (const entry of this.entries.values()) this.polylines.release(entry.buffer);
    this.entries.clear();
    this.styleTable.dispose();
    this.surface.dispose();
  }
}

const lastSwept = new WeakMap<EphemerisGlCurves, EphemerisFrameData>();

/** The live frame's curve path, decided once: the GPU layer draws this
 * frame's curves and the 2D plot paints the under-layer on `underCanvas`
 * and everything else over the GPU canvas (returned layer), or, with no
 * active layer, both extra canvases are emptied and the 2D plot paints the
 * curves itself (undefined). `resident` frees the buffers of evicted months
 * whenever the frame's data changes. */
export function paintEphemerisGpuCurves(
  layer: EphemerisGlCurves | null | undefined,
  underCanvas: HTMLCanvasElement | null,
  frame: EphemerisGlCurveFrame,
  resident?: (dataKey: string, monthIndex: number, rows: EphemerisBlock["rows"]) => boolean,
): EphemerisPlotGpuCurves | undefined {
  const ctx = underCanvas ? canvasDrawOf(underCanvas)?.ctx ?? null : null;
  if (!underCanvas || !ctx || !ephemerisCurveLayerActive(layer) || !layer.draw(frame)) {
    layer?.clear();
    if (underCanvas && (underCanvas.width > 1 || underCanvas.height > 1)) underCanvas.width = underCanvas.height = 1;
    return undefined;
  }
  if (resident && lastSwept.get(layer) !== frame.data) {
    layer.sweep(resident);
    lastSwept.set(layer, frame.data);
  }
  const { size, geo, camera, data, scene } = frame;
  const width = Math.max(1, Math.round(size.w * size.dpr));
  const height = Math.max(1, Math.round(size.h * size.dpr));
  if (underCanvas.width !== width || underCanvas.height !== height) {
    underCanvas.width = width;
    underCanvas.height = height;
  }
  ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
  const modulus = sceneModulus(scene);
  const planetIds = ephemerisCurvePlanetIds(scene);
  const lookup = frame.lookup ?? frameNeighbourLookup(data.blocks);
  return {
    under: { ctx, width: size.w, height: size.h, dpr: size.dpr },
    wraps: (planetId) => ephemerisCurveWrapsAt(data.blocks, planetId, planetIds, scene.mode, modulus, geo, camera, lookup),
  };
}
