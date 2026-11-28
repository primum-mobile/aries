// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Eclipse halo on the Graphic Ephemeris: around every eclipse lunation one faint printed field,
// a clean disc whose radius is a span of days on the time axis, holding an
// uneven corona on the eclipse disc (glow, a bright band at the limb, uneven
// rays on a seeded streamer axis, one side heavier). The field is summed and
// Atkinson-dithered to solid dots of one ink on bare paper, as the astrolabe
// sky is, so it stays in the plate's print idiom. Each eclipse's shape is
// seeded by its Julian day.
//
// Live, as the astrolabe sky does, each halo is drawn from pictures in tiers:
// one Atkinson picture per halo size a third of an octave apart (TIER_STEP),
// each built once on the CPU and then only drawn, magnified to the zoom, so
// a dot stays 0.75–0.94 CSS px and a zoom or pan never rebuilds anything. The
// part hugging the disc (out to LIMB disc radii) is drawn at the picture's
// own size, so the bright band stays on the limb while the rest scales with
// the days. Small pictures build at once; large ones in short slices between
// frames while the nearest tier already made stands in, and listeners repaint
// when one lands. Exports build the exact picture of their zoom.

import { blankPixels, putPixels } from "../graphics/pixels";

/** Plate colour roles the halo, its radius line and disc can take (EphemerisInkColors). */
export type EclipseHaloInk = "outOfBounds" | "ink" | "muted" | "frame" | "rule";
export const ECLIPSE_HALO_INKS: readonly EclipseHaloInk[] = ["outOfBounds", "ink", "muted", "frame", "rule"];

export type EphemerisEclipseHaloTune = Readonly<{
  /** Halo radius in days on the time axis. */
  days: number;
  /** Flat tint of the halo disc, 0–1. */
  fill: number;
  /** Corona glow reach (× halo radius) and its density at the disc, 0–1. */
  glowReach: number;
  glowPeak: number;
  /** Glow falloff exponent (1 linear, higher fades sooner). */
  falloff: number;
  /** Bright band hugging the disc, 0–1. */
  band: number;
  /** Irregular outline, 0–1. */
  wobble: number;
  /** Rays: count, reach (× halo radius), ink 0–1, width in CSS px. */
  rays: number;
  rayReach: number;
  rayInk: number;
  rayWidth: number;
  /** Streamer elongation on a seeded axis, 0–1, and one-sidedness, 0–1. */
  asymmetry: number;
  lopsided: number;
  /** Eclipse disc size (× the ordinary lunation disc). */
  discScale: number;
  /** Printed dot size in CSS px. */
  dot: number;
  /** A penumbral lunar eclipse's disc tint, 0–1. */
  penumbralTint: number;
  /** The halo dots' colour role. */
  haloInk: EclipseHaloInk;
  /** The halo radius drawn as an ultra-thin dotted circle, in its own colour role. */
  radiusLine: boolean;
  lineInk: EclipseHaloInk;
  /** The halo radius as a clean transparent disc in the halo's colour, at its opacity. */
  radiusDisc: boolean;
  discOpacity: number;
  /** Atkinson dots (on) or the field drawn straight as translucent ink (off, for comparison). */
  dither: boolean;
}>;

/** Default eclipse halo settings. */
export const EPHEMERIS_ECLIPSE_HALO_DEFAULT: EphemerisEclipseHaloTune = Object.freeze({
  days: 10,
  fill: 0,
  glowReach: 0.55,
  glowPeak: 0.27,
  falloff: 0.9,
  band: 0.41,
  wobble: 1,
  rays: 56,
  rayReach: 0.25,
  rayInk: 0.38,
  rayWidth: 0.25,
  asymmetry: 1,
  lopsided: 0.55,
  discScale: 1.2,
  dot: 0.75,
  penumbralTint: 0,
  haloInk: "outOfBounds",
  radiusLine: true,
  lineInk: "rule",
  radiusDisc: false,
  discOpacity: 0.04,
  dither: true,
});

/** One eclipse's seeded shape, independent of zoom. */
export type EclipseHaloShape = Readonly<{
  /** Outline harmonics: k, phase, weight. */
  harmonics: readonly (readonly [number, number, number])[];
  weightSum: number;
  /** Streamer axis and the heavier side (radians). */
  axis: number;
  heavy: number;
  /** Rays: angle, ink share, length share (of the reach, envelope applied). */
  rays: readonly (readonly [number, number, number])[];
}>;

/** Deterministic 0–1 values from a Julian day (mulberry32). */
function seeded(jd: number) {
  let s = (Math.floor(jd * 1000) ^ 0x9e3779b9) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The streamer envelope: elongation on the axis, one side heavier. */
export function eclipseHaloEnvelope(tune: EphemerisEclipseHaloTune, shape: Pick<EclipseHaloShape, "axis" | "heavy">, theta: number): number {
  return Math.max(
    0.35,
    (1 + tune.asymmetry * (Math.cos(2 * (theta - shape.axis)) * 0.75 + 0.25 * Math.cos(theta - shape.axis)))
      * (1 + tune.lopsided * 0.6 * Math.cos(theta - shape.heavy)),
  );
}

export function eclipseHaloShape(tune: EphemerisEclipseHaloTune, jd: number): EclipseHaloShape {
  const rnd = seeded(jd);
  const harmonics = [2, 3, 5, 7].map((k) => [k, rnd() * Math.PI * 2, 0.4 + rnd()] as const);
  const weightSum = harmonics.reduce((sum, h) => sum + h[2], 0);
  const axis = rnd() * Math.PI;
  const heavy = rnd() * Math.PI * 2;
  const count = Math.max(0, Math.round(tune.rays));
  const angles = Array.from({ length: count }, (_, i) => [((i + (rnd() - 0.5) * 0.7) / count) * Math.PI * 2, 0.5 + 0.5 * rnd()] as const);
  const rays = angles.map(([theta, alpha]) => [theta, alpha, (0.35 + 0.65 * rnd() ** 0.7) * eclipseHaloEnvelope(tune, { axis, heavy }, theta) ** 1.5] as const);
  return Object.freeze({ harmonics, weightSum, axis, heavy, rays });
}

/** Picture side in dots for a halo of `haloPx` CSS px printed with `dot` CSS px dots. */
export function eclipseHaloSide(haloPx: number, dot: number): number {
  return 2 * Math.ceil(haloPx / dot + 2);
}

/**
 * The opacity field (0–1, rows top-down, `side`²) of one eclipse's halo: the
 * clean disc's tint plus the corona, nothing inside the eclipse disc (the disc
 * covers it) or beyond the halo radius. One cell per dot of `dotPx` CSS px.
 */
export function eclipseHaloField(tune: EphemerisEclipseHaloTune, jd: number, discPx: number, haloPx: number, dotPx = Math.max(0.25, tune.dot)) {
  const { side, row } = eclipseHaloFieldRows(tune, jd, discPx, haloPx, dotPx);
  const field = new Float32Array(side * side);
  for (let y = 0; y < side; y++) row(y, field.subarray(y * side, (y + 1) * side));
  return { field, side };
}

/** `eclipseHaloField` one row at a time: `row(y, out)` fills `out` (`side` long) with row `y`. */
function eclipseHaloFieldRows(tune: EphemerisEclipseHaloTune, jd: number, discPx: number, haloPx: number, dotPx: number) {
  const shape = eclipseHaloShape(tune, jd);
  const R = Math.max(1, discPx / dotPx);
  const halo = Math.max(1.2, haloPx / Math.max(1e-6, discPx));
  const side = eclipseHaloSide(haloPx, dotPx);
  const half = side / 2;
  const extent = 1 + (halo - 1) * tune.glowReach;
  const reach = 1 + (halo - 1) * tune.rayReach;
  const count = shape.rays.length;
  const rayStep = count ? (Math.PI * 2) / count : 1;
  const rayWidth = Math.max(0.35, tune.rayWidth / dotPx);
  const bins = 1024;
  const rim = new Float32Array(bins);
  for (let i = 0; i < bins; i++) {
    const theta = (i / bins) * Math.PI * 2 - Math.PI;
    let wobble = 0;
    for (const [k, phase, weight] of shape.harmonics) wobble += weight * Math.sin(k * theta + phase);
    rim[i] = 1 + (extent - 1) * (1 + tune.wobble * 0.45 * (wobble / shape.weightSum)) * eclipseHaloEnvelope(tune, shape, theta);
  }
  const row = (y: number, out: Float32Array) => {
    out.fill(0);
    for (let x = 0; x < side; x++) {
      const dx = x + 0.5 - half;
      const dy = y + 0.5 - half;
      const d = Math.hypot(dx, dy);
      const r = d / R;
      if (r < 0.98 || r > halo) continue;
      const theta = Math.atan2(dy, dx);
      const edge = rim[Math.min(bins - 1, Math.floor(((theta + Math.PI) / (Math.PI * 2)) * bins))];
      const t = Math.min(1, Math.max(0, (r - 1) / Math.max(0.05, edge - 1)));
      let a = tune.glowPeak * (1 - t) ** tune.falloff + tune.band * Math.exp(-(((r - 1.12) / 0.14) ** 2));
      if (count) {
        const base = Math.round((theta < 0 ? theta + Math.PI * 2 : theta) / rayStep);
        for (let j = base - 1; j <= base + 1; j++) {
          const [angle, alpha, share] = shape.rays[((j % count) + count) % count];
          const length = 1 + (reach - 1) * share;
          if (r > length) continue;
          const perp = Math.abs(Math.sin(theta - angle)) * d;
          if (perp > rayWidth * 3 || Math.cos(theta - angle) < 0) continue;
          const along = (r - 1) / Math.max(0.05, length - 1);
          a += tune.rayInk * alpha * Math.exp(-((perp / rayWidth) ** 2)) * (1 - along) ** 1.4;
        }
      }
      out[x] = Math.min(1, a + tune.fill);
    }
  };
  return { side, row };
}

/**
 * Atkinson onto ink (1) or paper (0), one row at a time, top-down, exactly as
 * the astrolabe sky dithers onto two greys (astrolabe-sky-dither.ts): each
 * value is taken to 8 bits, inked from 128 with its incoming error, and 1/8
 * of the error goes to each of six neighbours (the other 2/8 is dropped).
 * Returns `(row, dots) => void`, `row` 0–1 values, `dots` 0 or 1.
 */
function atkinsonRows(side: number) {
  // Three rows of error, padded two cells each side so edge spill needs no test.
  const stride = side + 4;
  const work = new Float32Array(3 * stride);
  let y = 0;
  return (row: Float32Array, dots: Uint8Array) => {
    const cur = (y % 3) * stride;
    const next = ((y + 1) % 3) * stride;
    const after = ((y + 2) % 3) * stride;
    work.fill(0, after, after + stride);
    for (let x = 0; x < side; x++) {
      const e = cur + x + 2;
      const v = Math.round(row[x] * 255) + work[e];
      const ink = v >= 128;
      dots[x] = ink ? 1 : 0;
      const share = (v - (ink ? 255 : 0)) * 0.125;
      work[e + 1] += share;
      work[e + 2] += share;
      const n = next + x + 2;
      work[n - 1] += share;
      work[n] += share;
      work[n + 1] += share;
      work[after + x + 2] += share;
    }
    y++;
  };
}

/** Atkinson onto ink (1) or paper (0), as the astrolabe sky dithers (astrolabe-sky-dither.ts). */
export function ditherEclipseHalo(field: Float32Array, side: number): Uint8Array {
  const dither = atkinsonRows(side);
  const dots = new Uint8Array(side * side);
  for (let y = 0; y < side; y++) dither(field.subarray(y * side, (y + 1) * side), dots.subarray(y * side, (y + 1) * side));
  return dots;
}

export type EclipseHaloPicture = Readonly<{
  canvas: HTMLCanvasElement | OffscreenCanvas;
  /** Side in dots. */
  side: number;
  /** CSS px per dot. */
  dot: number;
  /** Halo radius in CSS px the picture was built for. */
  haloPx: number;
}>;

/** Live pictures come in halo sizes this factor apart; one is magnified up to it. */
const TIER_STEP = 2 ** (1 / 3);
/** Out to this many disc radii a picture is drawn at its own size, hugging the disc. */
const LIMB = 1.6;
/** Pictures up to this many dots (about 4 ms) build at once; larger ones in slices between frames. */
const BUILD_AT_ONCE = 40_000;
/** Milliseconds of building per slice. */
const SLICE_MS = 4;
/** Dots the kept pictures may hold in all. */
const CACHE_DOTS = 12_000_000;
/** A slow build no frame has asked for in this long is dropped. */
const UNWANTED_MS = 2000;

const cache = new Map<string, EclipseHaloPicture>();
let cacheDots = 0;
const listeners = new Set<() => void>();
/** Builds in progress, by picture key: their next rows, and when a frame last wanted them. */
const builds = new Map<string, { steps: Generator<void, EclipseHaloPicture | null>; wanted: number }>();
let pumping = false;

/** Runs when a picture built between frames is ready. */
export function onEclipseHaloPicture(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function createCanvas(side: number): HTMLCanvasElement | OffscreenCanvas | null {
  if (typeof OffscreenCanvas !== "undefined") return new OffscreenCanvas(side, side);
  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  return canvas;
}

function remember(key: string, picture: EclipseHaloPicture) {
  cache.set(key, picture);
  cacheDots += picture.side * picture.side;
  for (const [k, kept] of cache) {
    if (cacheDots <= CACHE_DOTS || k === key) break;
    cache.delete(k);
    cacheDots -= kept.side * kept.side;
  }
}

function recall(key: string): EclipseHaloPicture | undefined {
  const kept = cache.get(key);
  if (kept) {
    cache.delete(key);
    cache.set(key, kept);
  }
  return kept;
}

/** One picture of the halo of `haloPx`, built a row per step: the field, then Atkinson
 * dots in the ink (or, undithered, the field itself as the ink's opacity). */
function* buildPicture(
  tune: EphemerisEclipseHaloTune,
  jd: number,
  discPx: number,
  haloPx: number,
  rgb: readonly [number, number, number],
): Generator<void, EclipseHaloPicture | null> {
  const dot = Math.max(0.25, tune.dot);
  const { side, row } = eclipseHaloFieldRows(tune, jd, discPx, haloPx, dot);
  const canvas = createCanvas(side);
  const image = canvas ? blankPixels(canvas) : null;
  if (!canvas || !image) return null;
  const values = new Float32Array(side);
  const dots = new Uint8Array(side);
  const dither = tune.dither ? atkinsonRows(side) : null;
  for (let y = 0; y < side; y++) {
    row(y, values);
    dither?.(values, dots);
    for (let x = 0; x < side; x++) {
      const alpha = dither ? dots[x] * 255 : Math.round(values[x] * 255);
      if (!alpha) continue;
      const o = (y * side + x) * 4;
      image.data[o] = rgb[0];
      image.data[o + 1] = rgb[1];
      image.data[o + 2] = rgb[2];
      image.data[o + 3] = alpha;
    }
    yield;
  }
  putPixels(canvas, image);
  return Object.freeze({ canvas, side, dot, haloPx });
}

function buildNow(steps: Generator<void, EclipseHaloPicture | null>): EclipseHaloPicture | null {
  for (;;) {
    const step = steps.next();
    if (step.done) return step.value;
  }
}

const now = () => (typeof performance !== "undefined" ? performance.now() : Date.now());

/** Builds in short slices between frames until none is left; listeners repaint for each picture. */
function pump() {
  pumping = false;
  const deadline = now() + SLICE_MS;
  for (const [key, build] of builds) {
    if (deadline - build.wanted > UNWANTED_MS + SLICE_MS) {
      builds.delete(key);
      continue;
    }
    let step = build.steps.next();
    while (!step.done && now() < deadline) step = build.steps.next();
    if (!step.done) break;
    builds.delete(key);
    if (step.value) {
      remember(key, step.value);
      for (const listener of listeners) listener();
    }
  }
  if (builds.size && !pumping) {
    pumping = true;
    setTimeout(pump, 0);
  }
}

/** Builds a tier's picture: at once when small and `atOnce`, else between frames (true while it builds). */
function want(key: string, tune: EphemerisEclipseHaloTune, jd: number, discPx: number, haloPx: number, rgb: readonly [number, number, number], atOnce = true): boolean {
  if (cache.has(key)) return false;
  const kept = builds.get(key);
  if (kept) {
    kept.wanted = now();
    return true;
  }
  const side = eclipseHaloSide(haloPx, Math.max(0.25, tune.dot));
  const steps = buildPicture(tune, jd, discPx, haloPx, rgb);
  if (atOnce && side * side <= BUILD_AT_ONCE) {
    const picture = buildNow(steps);
    if (picture) remember(key, picture);
    return false;
  }
  builds.set(key, { steps, wanted: now() });
  if (!pumping) {
    pumping = true;
    setTimeout(pump, 0);
  }
  return true;
}

/**
 * The picture to draw for one eclipse now; it may be built for a smaller
 * halo (`picture.haloPx`) and is then drawn magnified (paintEclipseHalo).
 * `exact` (exports) builds the picture of this very zoom at once. Live, the
 * tier at or below this zoom; while a large one builds between frames, the
 * nearest tier already made, and the tiers either side are made ready next.
 */
export function eclipseHaloPicture(
  tune: EphemerisEclipseHaloTune,
  jd: number,
  discPx: number,
  haloPx: number,
  rgb: readonly [number, number, number],
  exact = false,
): EclipseHaloPicture | null {
  // One eclipse in one look; its pictures also differ by disc size, which
  // follows the window size.
  const eclipse = `${jd}|${rgb.join(",")}|${JSON.stringify(tune)}`;
  const look = `${eclipse}|${discPx.toFixed(3)}`;
  if (exact) {
    const key = `${look}|exact|${haloPx}`;
    const kept = recall(key);
    if (kept) return kept;
    const picture = buildNow(buildPicture(tune, jd, discPx, haloPx, rgb));
    if (picture) remember(key, picture);
    return picture;
  }
  // Tiers run from the smallest halo drawn (1.1 disc radii) in TIER_STEPs.
  const base = discPx * 1.1;
  const tier = Math.max(0, Math.floor(Math.log(haloPx / base) / Math.log(TIER_STEP) + 1e-9));
  const tierPx = (k: number) => base * TIER_STEP ** k;
  const key = (k: number) => `${look}|${k}`;
  const building = want(key(tier), tune, jd, discPx, tierPx(tier), rgb);
  const exactTier = recall(key(tier));
  if (exactTier) {
    // Ready the neighbours, so a zoom either way finds its picture made.
    want(key(tier + 1), tune, jd, discPx, tierPx(tier + 1), rgb, false);
    if (tier > 0) want(key(tier - 1), tune, jd, discPx, tierPx(tier - 1), rgb, false);
    return exactTier;
  }
  // The nearest tier made stands in: the next smaller first (magnified a little more).
  for (let d = 1; d <= 4; d++) {
    const below = tier - d >= 0 ? recall(key(tier - d)) : undefined;
    if (below) return below;
    const above = recall(key(tier + d));
    if (above) return above;
  }
  // A window resize changes the disc size: the same eclipse's picture made
  // for a nearby disc stands in, drawn to this halo, while this one builds.
  const resized = nearestResizedPicture(eclipse, discPx, haloPx);
  if (resized) return resized;
  // Nothing made yet near this zoom: the largest tier that builds at once stands in.
  if (!building) return null;
  let small = tier;
  while (small > 0 && eclipseHaloSide(tierPx(small), Math.max(0.25, tune.dot)) ** 2 > BUILD_AT_ONCE) small--;
  want(key(small), tune, jd, discPx, tierPx(small), rgb);
  return recall(key(small)) ?? null;
}

/** Disc sizes this far apart still stand in for each other while a window resizes. */
const RESIZE_DISC_RATIO = 1.5;

/** The kept live picture of `eclipse` (any disc size within RESIZE_DISC_RATIO)
 * whose halo is nearest `haloPx`, or undefined. */
function nearestResizedPicture(eclipse: string, discPx: number, haloPx: number): EclipseHaloPicture | undefined {
  const prefix = `${eclipse}|`;
  let best: EclipseHaloPicture | undefined;
  let bestDistance = Infinity;
  for (const [key, picture] of cache) {
    if (!key.startsWith(prefix)) continue;
    const [disc, tier] = key.slice(prefix.length).split("|");
    if (tier === "exact") continue;
    const ratio = Number(disc) / discPx;
    if (!(ratio <= RESIZE_DISC_RATIO && ratio >= 1 / RESIZE_DISC_RATIO)) continue;
    const distance = Math.abs(Math.log(picture.haloPx / haloPx));
    if (distance < bestDistance) {
      best = picture;
      bestDistance = distance;
    }
  }
  return best;
}

/** The Earth's shadow on the Moon's disc, in disc radii (the umbra seen from the Moon is about 2.7 Moon radii). */
const UMBRA_RADIUS = 2.7;

/**
 * Fill a lunar eclipse's disc (centre x, y, `radius` CSS px, already painted
 * paper) in the halo's `ink` by its type: total whole; partial as deep as the
 * umbral magnitude (the share of the Moon's diameter inside the shadow), from
 * the side the shadow lies on (below the disc when the Moon passes north of
 * it, above when south); penumbral a faint tint. A partial eclipse without a
 * magnitude fills half.
 */
export function paintLunarEclipseFill(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  lunation: EclipseLunation,
  tune: EphemerisEclipseHaloTune,
  ink: string,
) {
  const magnitude = lunation.eclipseMagnitude;
  const kind = lunation.eclipseKind ?? (magnitude === undefined ? "partial" : magnitude >= 1 ? "total" : magnitude > 0 ? "partial" : "penumbral");
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  if (kind === "penumbral") {
    ctx.globalAlpha *= Math.min(1, Math.max(0, tune.penumbralTint));
    ctx.fillStyle = ink;
    ctx.fill();
  } else if (kind === "total" || (magnitude ?? 0) >= 1) {
    ctx.fillStyle = ink;
    ctx.fill();
  } else {
    ctx.clip();
    const depth = 2 * radius * Math.min(1, Math.max(0, magnitude ?? 0.5));
    // The shadow lies south of a Moon passing north of it (latitude > 0): below on the plate.
    const side = (lunation.moonLatitude ?? 1) >= 0 ? 1 : -1;
    const umbra = UMBRA_RADIUS * radius;
    ctx.beginPath();
    ctx.arc(x, y + side * (radius - depth + umbra), umbra, 0, Math.PI * 2);
    ctx.fillStyle = ink;
    ctx.fill();
  }
  ctx.restore();
}

type EclipseLunation = Readonly<{ eclipseKind?: string; eclipseMagnitude?: number; moonLatitude?: number }>;

/**
 * The halo a solar eclipse is painted with, by its type: total and hybrid
 * the tuned corona; annular and partial no corona and no rays (the Sun is
 * never wholly covered), a partial one's halo also shrinking with its
 * magnitude (the share of the Sun's diameter covered, at least 0.3).
 */
export function solarEclipseHaloTune(tune: EphemerisEclipseHaloTune, lunation: EclipseLunation): EphemerisEclipseHaloTune {
  const kind = lunation.eclipseKind;
  if (kind === "annular") return { ...tune, rays: 0, glowPeak: 0 };
  if (kind === "partial") {
    const magnitude = Math.min(1, Math.max(0.3, lunation.eclipseMagnitude ?? 0.6));
    return { ...tune, rays: 0, days: tune.days * magnitude };
  }
  return tune;
}

/** An annular eclipse's ring of Sun, as a share of the disc radius: the real ring exaggerated so it reads. */
const ANNULAR_RING_GAIN = 3;
const ANNULAR_RING_MIN = 0.12;
const ANNULAR_RING_MAX = 0.4;

/**
 * Draw a solar eclipse's disc (centre x, y, `radius` CSS px, already painted
 * ink) by its type: total and hybrid stay dark; annular shows the Sun as a
 * ring of `sun` ink around the dark Moon (the ring widened so it reads);
 * partial shows a crescent of Sun beside the Moon, which covers the
 * magnitude's share of the diameter from its own side (above when the Moon
 * passes north of the Sun). The Moon is `moon` ink.
 */
export function paintSolarEclipseDisc(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  radius: number,
  lunation: EclipseLunation,
  sun: string,
  moon: string,
) {
  const kind = lunation.eclipseKind;
  if (kind !== "annular" && kind !== "partial") return;
  const magnitude = lunation.eclipseMagnitude ?? (kind === "annular" ? 0.95 : 0.6);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
  ctx.fillStyle = sun;
  ctx.fill();
  ctx.clip();
  ctx.beginPath();
  if (kind === "annular") {
    const ring = Math.min(ANNULAR_RING_MAX, Math.max(ANNULAR_RING_MIN, (1 - magnitude) * ANNULAR_RING_GAIN));
    ctx.arc(x, y, radius * (1 - ring), 0, Math.PI * 2);
  } else {
    const side = (lunation.moonLatitude ?? 1) >= 0 ? -1 : 1;
    const offset = 2 * radius * (1 - Math.min(1, Math.max(0, magnitude)));
    ctx.arc(x, y + side * offset, radius, 0, Math.PI * 2);
  }
  ctx.fillStyle = moon;
  ctx.fill();
  ctx.restore();
}

/** A CSS colour as RGB through the canvas's own normalisation (no pixel readback). */
export function eclipseHaloRgb(ctx: CanvasRenderingContext2D, color: string): [number, number, number] {
  ctx.save();
  ctx.fillStyle = "#000";
  ctx.fillStyle = color;
  const value = String(ctx.fillStyle);
  ctx.restore();
  if (value.startsWith("#")) return [1, 3, 5].map((i) => parseInt(value.slice(i, i + 2), 16)) as [number, number, number];
  const n = value.match(/[\d.]+/g)?.map(Number) ?? [0, 0, 0];
  return [n[0] ?? 0, n[1] ?? 0, n[2] ?? 0];
}

/** The radius line's dash (CSS px) and width: ultra thin, dotted. */
const RADIUS_LINE_WIDTH = 0.5;
const RADIUS_LINE_DASH = [0.75, 2.25];

/**
 * The halo's radius around (x, y), under its dots: a clean transparent disc
 * in `discInk` at the tuned opacity and an ultra-thin dotted circle in
 * `lineInk`, each when toggled on.
 */
export function paintEclipseHaloRadius(
  ctx: CanvasRenderingContext2D,
  tune: EphemerisEclipseHaloTune,
  at: Readonly<{ x: number; y: number; haloPx: number }>,
  discInk: string,
  lineInk: string,
) {
  if (tune.radiusDisc && tune.discOpacity > 0) {
    ctx.save();
    ctx.globalAlpha *= Math.min(1, tune.discOpacity);
    ctx.fillStyle = discInk;
    ctx.beginPath();
    ctx.arc(at.x, at.y, at.haloPx, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  if (tune.radiusLine) {
    ctx.save();
    ctx.strokeStyle = lineInk;
    ctx.lineWidth = RADIUS_LINE_WIDTH;
    ctx.lineCap = "round";
    ctx.setLineDash(RADIUS_LINE_DASH);
    ctx.beginPath();
    ctx.arc(at.x, at.y, at.haloPx, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
}

/**
 * Paint one halo centred at (x, y) CSS px under the curves: the picture's
 * dots on whole device pixels, without smoothing. A picture of a smaller halo
 * (a tier below this zoom) is magnified to it, except out to LIMB disc radii,
 * which keeps the picture's own size so the band stays on the disc's limb.
 * `exact` (exports) builds the exact picture now.
 */
export function paintEclipseHalo(
  ctx: CanvasRenderingContext2D,
  dpr: number,
  tune: EphemerisEclipseHaloTune,
  at: Readonly<{ x: number; y: number; jd: number; discPx: number; haloPx: number; rgb: readonly [number, number, number] }>,
  exact = false,
) {
  if (at.haloPx <= at.discPx * 1.1) return;
  const picture = eclipseHaloPicture(tune, at.jd, at.discPx, at.haloPx, at.rgb, exact);
  if (!picture) return;
  const own = Math.round(picture.side * picture.dot * dpr);
  const drawn = Math.round(picture.side * picture.dot * (at.haloPx / picture.haloPx) * dpr);
  const cx = at.x * dpr;
  const cy = at.y * dpr;
  const draw = (size: number) => ctx.drawImage(picture.canvas, Math.round(cx - size / 2), Math.round(cy - size / 2), size, size);
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // Dots stay crisp; an undithered field is smoothed when scaled.
  ctx.imageSmoothingEnabled = !tune.dither;
  if (drawn === own) {
    draw(own);
    ctx.restore();
    return;
  }
  const limb = LIMB * at.discPx * dpr;
  ctx.save();
  ctx.beginPath();
  ctx.rect(cx - drawn, cy - drawn, 2 * drawn, 2 * drawn);
  ctx.arc(cx, cy, limb, 0, Math.PI * 2);
  ctx.clip("evenodd");
  draw(drawn);
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, limb, 0, Math.PI * 2);
  ctx.clip();
  draw(own);
  ctx.restore();
}
