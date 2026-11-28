// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris derived marks: radix crossings and planet contacts
// computed from the resident month blocks' daily longitudes, the client twin
// of the daemon's _crossing_rows / planet_contacts / natal_crossings
// (webapp/daemon/ephemeris_service.py). Synchronous, so the marks are there
// the frame the curves are. Each month owns the crossings whose day interval
// starts inside it and is memoized on its `rows` Map; a month that leaves the
// store takes its marks with it.

import type { EphemerisBlock } from "./ephemeris-wire";
import type { EphemerisPlanetContact, EphemerisRadixCrossing } from "./ephemeris-radix";

/** Crossings are found on the 15° step and kept when the aspect is a multiple
 * of 45° or 30° (the daemon's NATAL_CROSSING_STEP). */
export const EPHEMERIS_CROSSING_STEP = 15;
/** Curves that make no contacts (the daemon's _NATAL_TRANSIT_EXCLUDED): the Moon. */
export const EPHEMERIS_CONTACT_EXCLUDED_PLANET_IDS: ReadonlySet<number> = new Set([1]);

export type EphemerisDerivedPoint = Readonly<{ key: string; lon: number }>;
export type EphemerisBlockLookup = (dataKey: string, monthIndex: number) => EphemerisBlock | undefined;

const STEP = EPHEMERIS_CROSSING_STEP;
const HALF = STEP / 2;
/** Bisection depth of the daemon's refinement: 2^-30 day. */
const BISECTIONS = 30;
/** Slack on the folded range that preselects points; the exact sign test decides. */
const FOLD_SLACK = 1e-9;
/** Distance from a fold level inside which the offset needs no modulo. */
const NEAR_LEVEL = 7.0;

const NO_CROSSINGS: readonly EphemerisRadixCrossing[] = Object.freeze([]);
const NO_CONTACTS: readonly EphemerisPlanetContact[] = Object.freeze([]);

type Row = { longitude: Float64Array; declination: Float64Array };
type Rows = EphemerisBlock["rows"];

/** Python's float `%`: the result takes the divisor's sign. */
export function pmod(value: number, modulus: number): number {
  const r = value % modulus;
  return r < 0 ? r + modulus : r;
}

/** (value - ref) folded into [-7.5, 7.5): the daemon's _folded_offset. */
function folded(value: number, ref: number): number {
  return pmod(value - ref + HALF, STEP) - HALF;
}

/** (value + 180) mod 360 - 180: the shorter signed arc. */
export function wrap180(value: number): number {
  return pmod(value + 180, 360) - 180;
}

function keptAspect(aspect: number): boolean {
  return aspect % 45 === 0 || aspect % 30 === 0;
}

/** The daemon's _crossing_aspect: the nearest 15° multiple of lon - ref
 * (Python's round, half to even), or -1 when it is no multiple of 45° or 30°. */
function crossingAspect(lon: number, ref: number): number {
  const x = pmod(lon - ref, 360) / STEP;
  let steps = Math.round(x);
  if (steps - x === 0.5 && steps % 2 !== 0) steps -= 1;
  const aspect = (steps * STEP) % 360;
  return keptAspect(aspect) ? aspect : -1;
}

/** The daemon's _cubic_at on an unwrapped four-point stencil (p1 at t = 0,
 * p2 at t = 1); two-point linear when an outer sample is absent (NaN). */
export function interpolate(p0: number, p1: number, p2: number, p3: number, x: number): number {
  if (p0 !== p0 || p3 !== p3) return p1 + (p2 - p1) * x;
  return (
    p0 * ((-x * (x - 1) * (x - 2)) / 6.0) +
    p1 * ((x + 1) * (x - 1) * (x - 2) * 0.5) +
    p2 * (-(x + 1) * x * (x - 2) * 0.5) +
    p3 * (((x + 1) * x * (x - 1)) / 6.0)
  );
}

/** The day fraction where the stencil crosses `ref` on the fold: the daemon's
 * 30 bisections from the day's own folded offset `a`. Near the fold level the
 * day runs onto (p1 - a) the folded offset is the plain distance to it, which
 * spares the modulo; farther out it is folded as the daemon does. */
function refine(p0: number, p1: number, p2: number, p3: number, ref: number, a: number): number {
  const level = p1 - a;
  let lo = 0.0;
  let hi = 1.0;
  let fLo = a;
  for (let i = 0; i < BISECTIONS; i++) {
    const mid = (lo + hi) * 0.5;
    const value = interpolate(p0, p1, p2, p3, mid);
    let fMid = value - level;
    if (!(fMid > -NEAR_LEVEL && fMid < NEAR_LEVEL)) fMid = folded(value, ref);
    if (Math.abs(fMid - fLo) >= HALF) fMid = fLo;
    if (fLo < 0.0 === fMid < 0.0) {
      lo = mid;
      fLo = fMid;
    } else {
      hi = mid;
    }
  }
  return (lo + hi) / 2.0;
}

/** The radix points in fold order (lon mod 15, then list order). */
type FoldedPoints = Readonly<{ fold: Float64Array; lon: Float64Array; keys: readonly string[] }>;

function foldPoints(points: readonly EphemerisDerivedPoint[]): FoldedPoints {
  const order: number[] = [];
  const folds: number[] = [];
  for (let i = 0; i < points.length; i++) {
    const lon = points[i]?.lon;
    folds.push(typeof lon === "number" && Number.isFinite(lon) ? pmod(lon, STEP) : Number.NaN);
    if (folds[i] === folds[i]) order.push(i);
  }
  order.sort((a, b) => folds[a] - folds[b] || a - b);
  const fold = new Float64Array(order.length);
  const lon = new Float64Array(order.length);
  const keys: string[] = [];
  for (let i = 0; i < order.length; i++) {
    fold[i] = folds[order[i]];
    lon[i] = points[order[i]].lon;
    keys.push(points[order[i]].key);
  }
  return { fold, lon, keys };
}

type MonthMemo = {
  crossingPrev: Rows | undefined;
  crossingNext: Rows | undefined;
  crossingPoints: readonly EphemerisDerivedPoint[] | undefined;
  crossings: readonly EphemerisRadixCrossing[] | undefined;
  contactPrev: Rows | undefined;
  contactNext: Rows | undefined;
  contacts: readonly EphemerisPlanetContact[] | undefined;
};

export type Joined<T> = { parts: (readonly T[])[]; result: readonly T[] };

const byCrossingTime = (x: EphemerisRadixCrossing, y: EphemerisRadixCrossing) => x.jd - y.jd || x.planet - y.planet;
const byContactTime = (x: EphemerisPlanetContact, y: EphemerisPlanetContact) => x.jd - y.jd || x.a - y.a || x.b - y.b;

export class EphemerisDerivedMarks {
  private readonly lookup: EphemerisBlockLookup | undefined;
  private readonly months = new WeakMap<Rows, MonthMemo>();
  private readonly folded = new WeakMap<readonly EphemerisDerivedPoint[], FoldedPoints>();
  private joinedCrossings: Joined<EphemerisRadixCrossing> = { parts: [], result: NO_CROSSINGS };
  private joinedContacts: Joined<EphemerisPlanetContact> = { parts: [], result: NO_CONTACTS };
  private readonly crossingParts: (readonly EphemerisRadixCrossing[])[] = [];
  private readonly contactParts: (readonly EphemerisPlanetContact[])[] = [];
  /** Padded daily samples, one stride per planet: [last of previous month,
   * the month's days, first two of the next month]; NaN where absent. */
  private samples = new Float64Array(0);
  /** `samples` mod 15, the contact scan's cheap preselection. */
  private folds = new Float64Array(0);

  constructor(lookup?: EphemerisBlockLookup) {
    this.lookup = lookup;
  }

  /** Crossings of every contact-making transit curve with `points` inside the given blocks' days, ascending by jd. */
  crossings(blocks: readonly EphemerisBlock[], points: readonly EphemerisDerivedPoint[]): readonly EphemerisRadixCrossing[] {
    const parts = this.crossingParts;
    parts.length = 0;
    if (points.length > 0) {
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        if (!usable(block)) continue;
        const prev = this.neighbour(blocks, i, -1);
        const next = this.neighbour(blocks, i, 1);
        const memo = this.memo(block.rows);
        if (
          memo.crossings === undefined ||
          memo.crossingPrev !== prev?.rows ||
          memo.crossingNext !== next?.rows ||
          memo.crossingPoints !== points
        ) {
          memo.crossingPrev = prev?.rows;
          memo.crossingNext = next?.rows;
          memo.crossingPoints = points;
          memo.crossings = this.monthCrossings(block, prev, next, points);
        }
        if (memo.crossings.length > 0) parts.push(memo.crossings);
      }
    }
    return join(parts, this.joinedCrossings, NO_CROSSINGS);
  }

  /** Planet-to-planet contacts inside the given blocks' days, ascending by jd. */
  contacts(blocks: readonly EphemerisBlock[]): readonly EphemerisPlanetContact[] {
    const parts = this.contactParts;
    parts.length = 0;
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      if (!usable(block)) continue;
      const prev = this.neighbour(blocks, i, -1);
      const next = this.neighbour(blocks, i, 1);
      const memo = this.memo(block.rows);
      if (memo.contacts === undefined || memo.contactPrev !== prev?.rows || memo.contactNext !== next?.rows) {
        memo.contactPrev = prev?.rows;
        memo.contactNext = next?.rows;
        memo.contacts = this.monthContacts(block, prev, next);
      }
      if (memo.contacts.length > 0) parts.push(memo.contacts);
    }
    return join(parts, this.joinedContacts, NO_CONTACTS);
  }

  private memo(rows: Rows): MonthMemo {
    let memo = this.months.get(rows);
    if (!memo) {
      memo = {
        crossingPrev: undefined,
        crossingNext: undefined,
        crossingPoints: undefined,
        crossings: undefined,
        contactPrev: undefined,
        contactNext: undefined,
        contacts: undefined,
      };
      this.months.set(rows, memo);
    }
    return memo;
  }

  private neighbour(blocks: readonly EphemerisBlock[], i: number, side: -1 | 1): EphemerisBlock | undefined {
    return neighbourBlock(blocks, i, side, this.lookup);
  }

  private monthCrossings(
    block: EphemerisBlock,
    prev: EphemerisBlock | undefined,
    next: EphemerisBlock | undefined,
    points: readonly EphemerisDerivedPoint[],
  ): readonly EphemerisRadixCrossing[] {
    let sorted = this.folded.get(points);
    if (!sorted) {
      sorted = foldPoints(points);
      this.folded.set(points, sorted);
    }
    const { fold, lon: refs, keys } = sorted;
    const count = fold.length;
    const days = block.days;
    if (count === 0 || !(days > 0)) return NO_CROSSINGS;
    const stride = days + 3;
    if (this.samples.length < stride) this.samples = new Float64Array(stride);
    const s = this.samples;
    const startJd = block.startJd;
    const out: EphemerisRadixCrossing[] = [];
    for (const planet of block.planetIds) {
      if (EPHEMERIS_CONTACT_EXCLUDED_PLANET_IDS.has(planet)) continue;
      const row = block.rows.get(planet);
      if (!row) continue;
      fillSamples(s, 0, row, days, prev, next, planet);
      let s0 = s[1];
      let u0 = pmod(s0, STEP);
      for (let d = 0; d < days; d++) {
        const s1 = s[d + 2];
        const u1 = pmod(s1, STEP);
        // NaN (an absent sample) fails this comparison and skips the day.
        if (Math.abs(s1 - s0) < Infinity) {
          let delta = u1 - u0;
          if (delta >= HALF) delta -= STEP;
          else if (delta < -HALF) delta += STEP;
          const lo = (delta < 0 ? u0 + delta : u0) - FOLD_SLACK;
          const hi = (delta < 0 ? u0 : u0 + delta) + FOLD_SLACK;
          // The folded range, split in two where it runs over the 15° seam.
          let from = lo;
          let to = hi;
          let from2 = 1;
          let to2 = 0;
          if (lo < 0) {
            from = 0;
            from2 = lo + STEP;
            to2 = STEP;
          } else if (hi >= STEP) {
            to = STEP;
            from2 = 0;
            to2 = hi - STEP;
          }
          for (let pass = 0; pass < 2; pass++) {
            const start = pass === 0 ? from : from2;
            const end = pass === 0 ? to : to2;
            if (start > end) continue;
            let low = 0;
            let high = count;
            while (low < high) {
              const mid = (low + high) >> 1;
              if (fold[mid] < start) low = mid + 1;
              else high = mid;
            }
            for (let k = low; k < count && fold[k] <= end; k++) {
              const ref = refs[k];
              const a = folded(s0, ref);
              const b = folded(s1, ref);
              if (a < 0.0 === b < 0.0 || Math.abs(a - b) >= HALF) continue;
              // The fold level the day runs onto names the aspect before any
              // refinement; a level the plate never shows is not refined.
              if (!keptAspect(pmod(Math.round((s0 - ref - a) / STEP) * STEP, 360))) continue;
              const p0 = s0 + wrap180(s[d] - s0);
              const p2 = s0 + wrap180(s1 - s0);
              const p3 = s0 + wrap180(s[d + 3] - s0);
              const t = refine(p0, s0, p2, p3, ref, a);
              const aspect = crossingAspect(interpolate(p0, s0, p2, p3, t), ref);
              if (aspect >= 0) out.push({ jd: startJd + d + t, planet, pointKey: keys[k], aspect });
            }
          }
        }
        s0 = s1;
        u0 = u1;
      }
    }
    if (out.length === 0) return NO_CROSSINGS;
    out.sort(byCrossingTime);
    return Object.freeze(out);
  }

  private monthContacts(
    block: EphemerisBlock,
    prev: EphemerisBlock | undefined,
    next: EphemerisBlock | undefined,
  ): readonly EphemerisPlanetContact[] {
    const days = block.days;
    if (!(days > 0)) return NO_CONTACTS;
    const ids: number[] = [];
    for (const planet of block.planetIds) {
      if (!EPHEMERIS_CONTACT_EXCLUDED_PLANET_IDS.has(planet) && block.rows.has(planet)) ids.push(planet);
    }
    if (ids.length < 2) return NO_CONTACTS;
    const stride = days + 3;
    const size = stride * ids.length;
    if (this.samples.length < size) this.samples = new Float64Array(size);
    if (this.folds.length < size) this.folds = new Float64Array(size);
    const s = this.samples;
    const f = this.folds;
    for (let i = 0; i < ids.length; i++) {
      fillSamples(s, i * stride, block.rows.get(ids[i]) as Row, days, prev, next, ids[i]);
    }
    for (let i = 0; i < size; i++) f[i] = pmod(s[i], STEP);
    const startJd = block.startJd;
    const out: EphemerisPlanetContact[] = [];
    for (let i = 0; i < ids.length; i++) {
      const A = i * stride;
      for (let j = i + 1; j < ids.length; j++) {
        const B = j * stride;
        // The series is (lonA - lonB) mod 360 against ref 0. Its folded
        // offset, to rounding, from the folded samples: `c0`, `c1`. Days
        // whose two offsets plainly share a sign are passed over; the rest
        // take the daemon's exact test.
        let c0 = f[A + 1] - f[B + 1] + HALF;
        if (c0 >= STEP) c0 -= STEP;
        else if (c0 < 0) c0 += STEP;
        c0 -= HALF;
        for (let d = 0; d < days; d++) {
          let c1 = f[A + d + 2] - f[B + d + 2] + HALF;
          if (c1 >= STEP) c1 -= STEP;
          else if (c1 < 0) c1 += STEP;
          c1 -= HALF;
          const before = c0;
          c0 = c1;
          if ((before < -FOLD_SLACK && c1 < -FOLD_SLACK) || (before > FOLD_SLACK && c1 > FOLD_SLACK)) continue;
          const diff0 = pmod(s[A + d + 1] - s[B + d + 1], 360);
          const diff1 = pmod(s[A + d + 2] - s[B + d + 2], 360);
          const a = folded(diff0, 0.0);
          const b = folded(diff1, 0.0);
          // NaN (an absent sample) fails the last comparison and skips the day.
          if (a < 0.0 === b < 0.0 || !(Math.abs(a - b) < HALF)) continue;
          if (!keptAspect(pmod(Math.round((diff0 - a) / STEP) * STEP, 360))) continue;
          const p0 = diff0 + wrap180(pmod(s[A + d] - s[B + d], 360) - diff0);
          const p2 = diff0 + wrap180(diff1 - diff0);
          const p3 = diff0 + wrap180(pmod(s[A + d + 3] - s[B + d + 3], 360) - diff0);
          const t = refine(p0, diff0, p2, p3, 0.0, a);
          const aspect = crossingAspect(interpolate(p0, diff0, p2, p3, t), 0.0);
          if (aspect < 0) continue;
          const base = s[A + d + 1];
          const lon = interpolate(
            base + wrap180(s[A + d] - base),
            base,
            base + wrap180(s[A + d + 2] - base),
            base + wrap180(s[A + d + 3] - base),
            t,
          );
          out.push({ jd: startJd + d + t, lon: pmod(lon, 360), a: ids[i], b: ids[j], aspect });
        }
      }
    }
    if (out.length === 0) return NO_CONTACTS;
    out.sort(byContactTime);
    return Object.freeze(out);
  }
}

/** A block whose daily series are here. */
export function usable(block: EphemerisBlock | undefined): block is EphemerisBlock {
  return !!block && block.curves === true && !!block.rows;
}

/** The month before (-1) or after (+1) `blocks[i]`: the adjacent element
 * when contiguous, else the lookup; only one that carries the same data's
 * curves. */
export function neighbourBlock(
  blocks: readonly EphemerisBlock[],
  i: number,
  side: -1 | 1,
  lookup: EphemerisBlockLookup | undefined,
): EphemerisBlock | undefined {
  const block = blocks[i];
  const monthIndex = block.monthIndex + side;
  const adjacent = blocks[i + side];
  if (adjacent && adjacent.monthIndex === monthIndex && usable(adjacent) && adjacent.dataKey === block.dataKey) {
    return adjacent;
  }
  const found = lookup?.(block.dataKey, monthIndex);
  if (found && found.monthIndex === monthIndex && usable(found) && found.dataKey === block.dataKey) return found;
  return undefined;
}

/** One planet's month padded with its neighbours' edge days at `offset`:
 * [previous month's last day, days 0..days-1, next month's days 0 and 1]. */
function fillSamples(
  out: Float64Array,
  offset: number,
  row: Row,
  days: number,
  prev: EphemerisBlock | undefined,
  next: EphemerisBlock | undefined,
  planet: number,
): void {
  const lon = row.longitude;
  const have = Math.min(days, lon.length);
  const before = prev?.rows.get(planet)?.longitude;
  const last = prev ? prev.days - 1 : -1;
  out[offset] = before && last >= 0 && last < before.length ? before[last] : Number.NaN;
  for (let d = 0; d < have; d++) out[offset + 1 + d] = lon[d];
  for (let d = have; d < days; d++) out[offset + 1 + d] = Number.NaN;
  const after = next?.rows.get(planet)?.longitude;
  out[offset + days + 1] = after && after.length > 0 ? after[0] : Number.NaN;
  out[offset + days + 2] = after && after.length > 1 ? after[1] : Number.NaN;
}

/** The months' arrays as one; last call's array when every part is the same. */
export function join<T>(parts: (readonly T[])[], last: Joined<T>, empty: readonly T[]): readonly T[] {
  const before = last.parts;
  let same = before.length === parts.length;
  for (let i = 0; same && i < parts.length; i++) same = before[i] === parts[i];
  if (same) return last.result;
  let result: readonly T[];
  if (parts.length === 0) result = empty;
  else if (parts.length === 1) result = parts[0];
  else {
    const all: T[] = [];
    for (const part of parts) for (let i = 0; i < part.length; i++) all.push(part[i]);
    result = Object.freeze(all);
  }
  last.parts = parts.slice();
  last.result = result;
  return result;
}
