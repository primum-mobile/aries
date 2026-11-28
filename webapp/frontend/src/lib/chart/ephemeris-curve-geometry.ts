// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris curve geometry for the GPU curve layer
// (ephemeris-gl-curves.ts): one month block's curves as plate-space points,
// built once when the block lands and cached on `block.rows`. Each point is
// time (days from the block's own start, so float32 keeps sub-pixel time at
// any date) and the plotted value (longitude folded into the modulus, an
// edge value at a wrap; declination as is). The camera maps both to pixels
// in the vertex shader, so a pan or zoom changes uniforms only.
//
// The walk mirrors the 2D painter's (ephemeris-plot-paint.ts CurveWalker):
// a wrap ends the piece on one edge and starts a new subpath on the other;
// a sign ingress inserts a point on the segment, so every segment lies in one
// sign and takes that sign's ink. The month seam is bridged with the
// neighbour's first sample, and one ghost step on each side (never drawn)
// gives the seam's join the same neighbours a single walk would.
//
// The points are the kit's polyline records (lib/graphics/gl/layers.ts): x is
// the time, y the value, s 0 (no dashes), the style row the planet's slot and
// the colour column the sign of the segment that starts at the point.

import { POLYLINE_DRAWN, POLYLINE_JOINED, PolylinePacker } from "../graphics/gl/layers";
import {
  crossesMultiple,
  forEachSegmentBreak,
  longitudeDelta,
  modulusValue,
  signOf,
  type EphemerisDisplayMode,
  type EphemerisGeometry,
} from "./ephemeris-geometry";
import type { EphemerisBlock } from "./ephemeris-wire";

// The walk's own flags, on the point a step ends at: the step continues the
// subpath (a join), and it is drawn (in this block). Packing turns them into
// the kit's flags, on the point a segment starts at.
const CURVE_LINK = 1;
const CURVE_DRAW = 2;

export type EphemerisCurveWrap = Readonly<{
  /** Days from the block start. */
  t: number;
  /** The boundary crossed (unwrapped longitude). */
  value: number;
  direct: boolean;
}>;

export type EphemerisCurveGeometry = Readonly<{
  /** Polyline records (POLYLINE_POINT_BYTES each), one padding point at each end (flags 0). */
  bytes: Uint8Array;
  /** Points in `bytes`, padding included. */
  points: number;
  /** Drawn segments (points with POLYLINE_DRAWN). */
  segments: number;
  /** Longitude wrap crossings per planet, in this block's drawn steps. */
  wraps: ReadonlyMap<number, readonly EphemerisCurveWrap[]>;
  /** The neighbour rows the seams were built from. */
  prevRows: EphemerisBlock["rows"] | null;
  nextRows: EphemerisBlock["rows"] | null;
}>;

/** The resident block of a month, by data key (the block store's peekBlock). */
export type EphemerisNeighbourLookup = (dataKey: string, monthIndex: number) => EphemerisBlock | undefined;

/** Style-table row per planet id: stable for the page's life, so cached
 * geometry and the GPU's style table agree across context loss. */
const slots = new Map<number, number>();
export const EPHEMERIS_CURVE_MAX_SLOTS = 256;

export function ephemerisCurveSlot(planetId: number): number {
  let slot = slots.get(planetId);
  if (slot == null) {
    slot = slots.size < EPHEMERIS_CURVE_MAX_SLOTS ? slots.size : EPHEMERIS_CURVE_MAX_SLOTS - 1;
    slots.set(planetId, slot);
  }
  return slot;
}

class PointWriter {
  t = new Float64Array(1024);
  v = new Float64Array(1024);
  info = new Uint32Array(1024);
  length = 0;

  push(t: number, v: number, slot: number, sign: number, flags: number) {
    if (this.length === this.t.length) {
      const grow = <T extends Float64Array | Uint32Array>(a: T): T => {
        const next = new (a.constructor as new (n: number) => T)(a.length * 2);
        next.set(a);
        return next;
      };
      this.t = grow(this.t);
      this.v = grow(this.v);
      this.info = grow(this.info);
    }
    this.t[this.length] = t;
    this.v[this.length] = v;
    this.info[this.length] = slot | (sign << 8) | (flags << 16);
    this.length++;
  }
}

type Sample = { t: number; v: number; lon: number; ghostStep: boolean };

/** One planet's walk through a block (with its ghost steps). */
class CurveBuilder {
  private open = false;
  private lastT = Number.NaN;
  private lastV = Number.NaN;
  private ghost = false;
  private t0 = 0;
  private t1 = 0;
  private v0 = 0;
  private v1 = 0;
  private lon0 = 0;
  private delta = 0;
  private pieceT = 0;
  private pieceStartEdge: number | null = null;
  private readonly onBreak = (t: number, value: number, wrap: boolean) => this.breakAt(t, value, wrap);
  segments = 0;

  constructor(
    private readonly out: PointWriter,
    private readonly slot: number,
    private readonly mode: EphemerisDisplayMode,
    private readonly modulus: number,
    private readonly wraps: EphemerisCurveWrap[],
  ) {}

  private y(value: number) {
    return this.mode === "declination" ? value : modulusValue(value, this.modulus);
  }

  private get top() {
    return 0;
  }

  private get bottom() {
    return this.modulus;
  }

  private moveTo(t: number, v: number, sign: number) {
    this.out.push(t, v, this.slot, sign, 0);
    this.open = true;
    this.lastT = t;
    this.lastV = v;
  }

  private lineTo(t: number, v: number, sign: number) {
    if (t === this.lastT && v === this.lastV) return;
    this.out.push(t, v, this.slot, sign, CURVE_LINK | (this.ghost ? 0 : CURVE_DRAW));
    if (!this.ghost) this.segments++;
    this.lastT = t;
    this.lastV = v;
  }

  penUp() {
    this.open = false;
  }

  start(t: number, value: number, longitude: number) {
    this.moveTo(t, this.y(value), signOf(longitude));
  }

  private valueAt(t: number) {
    return this.mode === "declination" ? this.v0 + (this.v1 - this.v0) * t : this.lon0 + this.delta * t;
  }

  private piece(tb: number, endEdge: number | null) {
    const ta = this.pieceT;
    const sign = signOf(this.lon0 + this.delta * ((ta + tb) / 2));
    if (!this.open) this.moveTo(this.t0 + (this.t1 - this.t0) * ta, this.pieceStartEdge ?? this.y(this.valueAt(ta)), sign);
    this.lineTo(this.t0 + (this.t1 - this.t0) * tb, endEdge ?? this.y(this.valueAt(tb)), sign);
  }

  private breakAt(t: number, value: number, wrap: boolean) {
    const direct = this.delta > 0;
    const visualWrap = wrap && this.mode === "longitude";
    this.piece(t, visualWrap ? (direct ? this.bottom : this.top) : null);
    if (visualWrap) {
      this.penUp();
      if (!this.ghost) this.wraps.push({ t: this.t0 + (this.t1 - this.t0) * t, value, direct });
    }
    this.pieceT = t;
    this.pieceStartEdge = visualWrap ? (direct ? this.top : this.bottom) : null;
  }

  step(a: Sample, b: Sample) {
    this.ghost = b.ghostStep;
    const delta = longitudeDelta(a.lon, b.lon);
    const ingress = signOf(a.lon) !== signOf(b.lon);
    const wrapHere = this.mode === "longitude" && crossesMultiple(a.lon, delta, this.modulus);
    if (!ingress && !wrapHere) {
      this.lineTo(b.t, this.y(b.v), signOf(b.lon));
      return;
    }
    this.t0 = a.t;
    this.t1 = b.t;
    this.v0 = a.v;
    this.v1 = b.v;
    this.lon0 = a.lon;
    this.delta = delta;
    this.pieceT = 0;
    this.pieceStartEdge = null;
    forEachSegmentBreak(a.lon, delta, this.mode === "longitude" ? this.modulus : 360, true, this.onBreak);
    if (this.pieceT < 1) this.piece(1, null);
  }
}

/** The samples one block walks for a planet: a ghost lead-in from the
 * previous month's last day, its own days, the bridge to the next month's
 * first day and a ghost step past it. */
function blockSamples(
  block: EphemerisBlock,
  prev: EphemerisBlock | undefined,
  next: EphemerisBlock | undefined,
  planetId: number,
  mode: EphemerisDisplayMode,
): Array<Sample | null> {
  const out: Array<Sample | null> = [];
  const take = (source: EphemerisBlock | undefined, i: number, t: number, ghostStep: boolean) => {
    const rows = source?.rows.get(planetId);
    const v = rows?.[mode]?.[i];
    const lon = rows?.longitude?.[i];
    out.push(v != null && lon != null && Number.isFinite(v) && Number.isFinite(lon) ? { t, v, lon, ghostStep } : null);
  };
  if (prev && prev.days > 0) take(prev, prev.days - 1, -1, true);
  const row = block.rows.get(planetId)?.[mode];
  const days = Math.min(block.days, row?.length ?? 0);
  for (let i = 0; i < days; i++) take(block, i, i, i === 0);
  if (next && days === block.days) {
    take(next, 0, block.days, false);
    take(next, 1, block.days + 1, true);
  }
  return out;
}

/** Build one block's curves for `planetIds` (in paint order). */
export function buildEphemerisCurveGeometry(
  block: EphemerisBlock,
  planetIds: readonly number[],
  mode: EphemerisDisplayMode,
  modulus: number,
  prev?: EphemerisBlock,
  next?: EphemerisBlock,
): EphemerisCurveGeometry {
  const out = new PointWriter();
  out.push(0, 0, 0, 0, 0);
  const wraps = new Map<number, EphemerisCurveWrap[]>();
  let segments = 0;
  const m = mode === "declination" ? 360 : modulus || 360;
  for (const planetId of planetIds) {
    if (!block.rows.get(planetId)) continue;
    const list: EphemerisCurveWrap[] = [];
    const builder = new CurveBuilder(out, ephemerisCurveSlot(planetId), mode, m, list);
    let last: Sample | null = null;
    // The lead-in is a ghost only up to the block's first day.
    for (const sample of blockSamples(block, prev, next, planetId, mode)) {
      if (!sample) {
        builder.penUp();
        last = null;
        continue;
      }
      if (!last) builder.start(sample.t, sample.v, sample.lon);
      else builder.step(last, sample);
      last = sample;
    }
    builder.penUp();
    segments += builder.segments;
    if (list.length) wraps.set(planetId, list);
  }
  out.push(0, 0, 0, 0, 0);
  // The kit flags a segment on its first point: drawn when the step to the
  // next point is, joined when both steps through the point continue one
  // subpath; the colour column is the sign of the segment it starts.
  const packer = new PolylinePacker(out.length);
  for (let i = 0; i < out.length; i++) {
    const info = out.info[i];
    const after = i + 1 < out.length ? out.info[i + 1] : 0;
    const drawn = ((after >> 16) & CURVE_DRAW) !== 0 ? POLYLINE_DRAWN : 0;
    const joined = ((info >> 16) & CURVE_LINK) !== 0 && ((after >> 16) & CURVE_LINK) !== 0 ? POLYLINE_JOINED : 0;
    packer.point(out.t[i], out.v[i], 0, info & 0xff, drawn | joined, ((drawn ? after : info) >> 8) & 0xff);
  }
  return Object.freeze({
    bytes: packer.data(),
    points: out.length,
    segments,
    wraps,
    prevRows: prev?.rows ?? null,
    nextRows: next?.rows ?? null,
  });
}

const cache = new WeakMap<EphemerisBlock["rows"], Map<string, EphemerisCurveGeometry>>();

export function ephemerisCurveVariant(mode: EphemerisDisplayMode, modulus: number, planetIds: readonly number[]): string {
  return `${mode}|${mode === "declination" ? 360 : modulus || 360}|${planetIds.join(",")}`;
}

/** Neighbours of `block` in the frame's ascending blocks (no store at hand). */
export function frameNeighbourLookup(blocks: readonly EphemerisBlock[]): EphemerisNeighbourLookup {
  return (dataKey, monthIndex) => {
    for (const block of blocks) if (block.monthIndex === monthIndex && block.dataKey === dataKey) return block;
    return undefined;
  };
}

/** The cached geometry of `block` for this variant, rebuilt only when its
 * rows or a seam neighbour's rows changed. */
export function ephemerisCurveGeometry(
  block: EphemerisBlock,
  planetIds: readonly number[],
  mode: EphemerisDisplayMode,
  modulus: number,
  lookup: EphemerisNeighbourLookup,
  variant = ephemerisCurveVariant(mode, modulus, planetIds),
): EphemerisCurveGeometry {
  let byVariant = cache.get(block.rows);
  if (!byVariant) {
    byVariant = new Map();
    cache.set(block.rows, byVariant);
  }
  const prev = lookup(block.dataKey, block.monthIndex - 1);
  const next = lookup(block.dataKey, block.monthIndex + 1);
  const cached = byVariant.get(variant);
  if (cached && cached.prevRows === (prev?.rows ?? null) && cached.nextRows === (next?.rows ?? null)) return cached;
  const built = buildEphemerisCurveGeometry(block, planetIds, mode, modulus, prev, next);
  byVariant.set(variant, built);
  return built;
}

/** The scene's curve planets in buffer order (the 2D paint order before the
 * highlight moves to the top, which the GPU draws as a second pass): every
 * planet (its visibility is a style row, so a planet toggle only restyles)
 * and the shown asteroids alone (a hidden asteroid costs no geometry; a pick
 * rebuilds the months' buffers once, like a modulus change). */
export function ephemerisCurvePlanetIds(scene: {
  planets: readonly { id: number; family?: string }[];
  visible?: Readonly<Record<number, boolean>>;
}): readonly number[] {
  const ids: number[] = [];
  for (const planet of scene.planets) {
    if (planet.family !== "asteroid" || scene.visible?.[planet.id]) ids.push(planet.id);
  }
  return ids;
}

/** Wrap crossings of `planetId` over the frame in plot x, as the 2D walk
 * collects them for the edge labels. */
export function ephemerisCurveWrapsAt(
  blocks: readonly EphemerisBlock[],
  planetId: number,
  planetIds: readonly number[],
  mode: EphemerisDisplayMode,
  modulus: number,
  geo: Pick<EphemerisGeometry, "xOrig" | "plotWidth">,
  camera: Readonly<{ startJd: number; spanDays: number }>,
  lookup: EphemerisNeighbourLookup,
): Array<{ x: number; value: number; direct: boolean }> {
  const out: Array<{ x: number; value: number; direct: boolean }> = [];
  if (mode !== "longitude") return out;
  const pxPerDay = geo.plotWidth / camera.spanDays;
  const variant = ephemerisCurveVariant(mode, modulus, planetIds);
  const endJd = camera.startJd + camera.spanDays;
  for (const block of blocks) {
    if (block.startJd > endJd + 1 || block.startJd + block.days + 1 < camera.startJd - 1) continue;
    const wraps = ephemerisCurveGeometry(block, planetIds, mode, modulus, lookup, variant).wraps.get(planetId);
    if (!wraps) continue;
    for (const wrap of wraps) out.push({ x: geo.xOrig + (block.startJd + wrap.t - camera.startJd) * pxPerDay, value: wrap.value, direct: wrap.direct });
  }
  return out;
}
