// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris provisional marks: sign ingresses, longitude stations and
// lunations read off the resident curves, so the glyphs, SR/SD letters and
// new/full moon discs are on screen the frame the curves are, until the
// daemon's exact rows land (ephemeris_service._block_sign_events,
// EphemerisService.stations, _lunations).
// A provisional row is paint-only: it carries no date, eclipse or other daemon
// text, is a different type from the daemon's rows (EphemerisFrameData never
// holds one), and so can never reach a hit, a hover flag, the Inspector, a pin
// or an opened chart. Composition, per owner unit: a month whose marks are
// resident paints the daemon's sign events and lunations only, else the
// derived ones; a calendar year whose station year is resident paints the
// daemon's stations only, else the derived ones of its resident months. Every derived row is
// owned by the month that holds its jd (half-open, as the daemon owns its
// rows), so units never overlap. A derived jd differs from the daemon's by
// up to minutes, so at a seam between an exact and a provisional unit a
// derived row within SEAM_TOLERANCE_DAYS of the seam is reconciled against
// the exact unit's daemon rows, whichever side it falls on: dropped when they
// hold its twin, painted otherwise (see `paintedRows`). The eclipse index
// (EphemerisFrameData.eclipses: exact daemon rows of months whose marks are
// not resident) paints as it is, and a derived disc within
// SEAM_TOLERANCE_DAYS of an index eclipse of its kind is its twin and goes,
// so an eclipse shows with the curves, once. Memoized per month on
// its `rows` Map with neighbour validation, like the rings; a month that
// leaves the store takes its rows with it.

import type { EphemerisLunation, EphemerisSignEvent, EphemerisStation } from "@/lib/daemon/client";

import type { EphemerisFrameData } from "./ephemeris-block-store";
import {
  interpolate,
  join,
  neighbourBlock,
  pmod,
  usable,
  wrap180,
  type EphemerisBlockLookup,
  type Joined,
} from "./ephemeris-derived";
import type { EphemerisBlock } from "./ephemeris-wire";

/** A sign ingress derived from the curves: the daemon's fields without `date`. */
export type EphemerisProvisionalSignEvent = Readonly<Omit<EphemerisSignEvent, "date" | "provisional"> & { provisional: true }>;
/** A longitude station derived from the curves: the daemon's fields without `date`. */
export type EphemerisProvisionalStation = Readonly<Omit<EphemerisStation, "date" | "provisional"> & { provisional: true }>;

/** A new or full moon derived from the curves: the daemon's fields without
 * `date`, and never an eclipse (that needs the Moon's latitude, which no
 * block holds). */
export type EphemerisProvisionalLunation = Readonly<
  Omit<EphemerisLunation, "date" | "eclipse" | "eclipseLabel" | "provisional"> & { provisional: true; eclipse?: never; eclipseLabel?: never }
>;

export type EphemerisPaintSignEvent = EphemerisSignEvent | EphemerisProvisionalSignEvent;
export type EphemerisPaintStation = EphemerisStation | EphemerisProvisionalStation;
export type EphemerisPaintLunation = EphemerisLunation | EphemerisProvisionalLunation;

/** What the plot paints as ingress glyphs, station letters and lunation discs. */
export type EphemerisPaintMarks = Readonly<{
  signEvents: readonly EphemerisPaintSignEvent[];
  stations: readonly EphemerisPaintStation[];
  lunations: readonly EphemerisPaintLunation[];
}>;

const SIGN_DEG = 30;
/** astrology.SE_SUN, astrology.SE_MOON. */
const SUN = 0;
const MOON = 1;
const SIGN_NUM = 12;
/** Bisection depth of an ingress: 2^-30 day, as the rings refine. */
const INGRESS_BISECTIONS = 30;
/** Bisection depth of a station (on the cubic's slope): 2^-40 day. */
const STATION_BISECTIONS = 40;
/** Samples padded on each side of a month: a station candidate at the day
 * before or after the month reads two pieces' four-point stencils. */
const PAD = 3;
/** How near a seam a derived row is reconciled, and how near a daemon row
 * must be to be its twin: 2 h. The derived jd is within seconds of the
 * daemon's for every curve but the osculating apogee (ingresses 19 min,
 * stations 41 min over 2024-2026; the daemon's own station roots of Neptune
 * and Chiron vary by 24 min), so 2 h covers the worst with a threefold
 * margin. Twins must also share planet and kind (ingress: from and to sign
 * and direction; station: code; lunation: new or full), and two genuine
 * events that alike lie a full loop apart: at least 27 days over 2024-2026
 * (the Moon's and the osculating apogee's ingresses; the apogee's stations
 * 29.6 days; two new or two full moons a synodic month). The out-and-back
 * ingresses of one turn differ in direction, so are never twins. */
const SEAM_TOLERANCE_DAYS = 2 / 24;

const NO_EVENTS: readonly EphemerisProvisionalSignEvent[] = Object.freeze([]);
/** Curves without longitude stations beyond the Sun and Moon, which never
 * turn (the daemon's _NO_LONGITUDE_STATIONS): the mean node never turns, and
 * the true node's half-monthly wobble is no station. */
export const EPHEMERIS_NO_STATION_PLANET_IDS: ReadonlySet<number> = new Set([10, 11]);
const NO_STATIONS: readonly EphemerisProvisionalStation[] = Object.freeze([]);
const NO_PAINT_EVENTS: readonly EphemerisPaintSignEvent[] = NO_EVENTS;
const NO_PAINT_STATIONS: readonly EphemerisPaintStation[] = NO_STATIONS;
const NO_LUNATIONS: readonly EphemerisProvisionalLunation[] = Object.freeze([]);
const NO_PAINT_LUNATIONS: readonly EphemerisPaintLunation[] = NO_LUNATIONS;

type Rows = EphemerisBlock["rows"];

/** The daemon rows a seam reconciles against: the exact unit's, when the two
 * units at the seam differ in source; null when they agree or one is absent. */
type Seam<D> = readonly D[] | null;

/** A month's derived rows as painted under one seam context. */
type Painted<P, D> = { exact: boolean; left: Seam<D>; right: Seam<D>; rows: readonly P[] };

type MonthMemo = {
  prev: Rows | undefined;
  next: Rows | undefined;
  signEvents: readonly EphemerisProvisionalSignEvent[];
  stations: readonly EphemerisProvisionalStation[];
  paintedEvents: Painted<EphemerisProvisionalSignEvent, EphemerisSignEvent> | null;
  paintedStations: Painted<EphemerisProvisionalStation, EphemerisStation> | null;
  /** Derived on first request: a frame that paints no discs derives none. */
  lunations: readonly EphemerisProvisionalLunation[] | undefined;
  paintedLunations: Painted<EphemerisProvisionalLunation, EphemerisLunation> | null;
  /** The painted lunations without the twins of the index eclipses near the month. */
  eclipseFree: EclipseFree | null;
};

type EclipseFree = {
  source: readonly EphemerisProvisionalLunation[];
  twins: readonly EphemerisLunation[];
  rows: readonly EphemerisProvisionalLunation[];
};

const NO_DAEMON_LUNATIONS: readonly EphemerisLunation[] = Object.freeze([]);

const sameIngress = (row: EphemerisProvisionalSignEvent, ev: EphemerisSignEvent) =>
  ev.planet === row.planet && ev.fromSign === row.fromSign && ev.toSign === row.toSign && ev.retrograde === row.retrograde;
const sameStation = (row: EphemerisProvisionalStation, st: EphemerisStation) => st.planet === row.planet && st.code === row.code;
const sameLunation = (row: EphemerisProvisionalLunation, lu: EphemerisLunation) => lu.kind === row.kind;

/** The month's derived rows to paint, given its own source (`exact`) and the
 * seam on each side. A row within SEAM_TOLERANCE_DAYS of a reconciled seam
 * goes when the exact unit there holds its twin (same kind, jd within the
 * tolerance), and is painted, still provisional, when it does not: in a
 * provisional month the daemon placed the event across the seam, in an exact
 * month the daemon placed it in the provisional neighbour, whose rows are not
 * here. Rows away from such seams follow the unit: kept when provisional,
 * gone when exact. The same array while the context is the same. */
function paintedRows<P extends { jd: number }, D extends { jd: number }>(
  derived: readonly P[],
  cached: Painted<P, D> | null,
  exact: boolean,
  left: Seam<D>,
  right: Seam<D>,
  startJd: number,
  endJd: number,
  same: (row: P, daemon: D) => boolean,
): Painted<P, D> {
  if (cached && cached.exact === exact && cached.left === left && cached.right === right) return cached;
  const twin = (daemon: readonly D[], row: P) => {
    for (const d of daemon) if (Math.abs(d.jd - row.jd) <= SEAM_TOLERANCE_DAYS && same(row, d)) return true;
    return false;
  };
  const out: P[] = [];
  for (const row of derived) {
    const near = left && row.jd - startJd <= SEAM_TOLERANCE_DAYS ? left : right && endJd - row.jd <= SEAM_TOLERANCE_DAYS ? right : null;
    if (near ? !twin(near, row) : !exact) out.push(row);
  }
  const rows = !exact && out.length === derived.length ? derived : (Object.freeze(out) as readonly P[]);
  return { exact, left, right, rows };
}

/** A month's derived discs without the twins (same kind, jd within
 * SEAM_TOLERANCE_DAYS) of the index eclipses from `from` up to `untilJd`;
 * the same array while neither the rows nor those eclipses changed. */
function withoutEclipseTwins(
  memo: MonthMemo,
  rows: readonly EphemerisProvisionalLunation[],
  eclipses: readonly EphemerisLunation[],
  from: number,
  untilJd: number,
): readonly EphemerisProvisionalLunation[] {
  let to = from;
  while (to < eclipses.length && eclipses[to].jd < untilJd) to += 1;
  if (to === from) return rows;
  const cached = memo.eclipseFree;
  if (cached && cached.source === rows && cached.twins.length === to - from && cached.twins.every((twin, k) => twin === eclipses[from + k])) {
    return cached.rows;
  }
  const twins = eclipses.slice(from, to);
  const kept = rows.filter((row) => !twins.some((twin) => twin.kind === row.kind && Math.abs(twin.jd - row.jd) <= SEAM_TOLERANCE_DAYS));
  const out = kept.length === rows.length ? rows : (Object.freeze(kept) as readonly EphemerisProvisionalLunation[]);
  memo.eclipseFree = { source: rows, twins, rows: out };
  return out;
}

/** The seam to reconcile against between a unit and its partner: null when
 * the partner is absent from the frame or of the same source. */
function seam<D>(exact: boolean, own: readonly D[], partner: boolean, partnerExact: boolean, partnerRows: readonly D[]): Seam<D> {
  if (!partner || partnerExact === exact) return null;
  return exact ? own : partnerRows;
}

/** The daemon's _sign_change_pair: (from, to) for a crossing of `target`'s cusp. */
function signEvent(planet: number, jd: number, target: number, retrograde: boolean): EphemerisProvisionalSignEvent {
  const below = (target + SIGN_NUM - 1) % SIGN_NUM;
  const fromSign = retrograde ? target : below;
  const toSign = retrograde ? below : target;
  return {
    planet,
    jd,
    value: target * SIGN_DEG,
    targetSign: target,
    fromSign,
    toSign,
    eventSign: retrograde ? fromSign : toSign,
    retrograde,
    provisional: true,
  };
}

/** The sign whose cusp lies at the unwrapped `level`. */
const targetOf = (level: number) => Math.round(pmod(level, 360) / SIGN_DEG) % SIGN_NUM;

/** Where the four-point cubic (p1 at t = 0, p2 at t = 1) crosses `level`
 * inside [lo, hi], by bisection from the side `lo` lies on. */
function crossing(p0: number, p1: number, p2: number, p3: number, level: number, lo: number, hi: number): number {
  const below = (lo === 0 ? p1 : interpolate(p0, p1, p2, p3, lo)) < level;
  for (let it = 0; it < INGRESS_BISECTIONS; it++) {
    const mid = (lo + hi) * 0.5;
    if (interpolate(p0, p1, p2, p3, mid) < level === below) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

/** Second derivative of the four-point cubic at `t`. */
function curvature(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const c2 = p0 / 2 - p1 + p2 / 2;
  const c3 = (p3 - p0) / 6 + (p1 - p2) / 2;
  return 2 * c2 + 6 * c3 * t;
}

/** The turns of the four-point cubic strictly inside (0, 1): the roots of its slope. */
function turns(p0: number, p1: number, p2: number, p3: number): number[] {
  const c1 = -p0 / 3 - p1 / 2 + p2 - p3 / 6;
  const b = 2 * (p0 / 2 - p1 + p2 / 2);
  const a = 3 * ((p3 - p0) / 6 + (p1 - p2) / 2);
  const out: number[] = [];
  const push = (t: number) => {
    if (t > 0 && t < 1) out.push(t);
  };
  if (Math.abs(a) < 1e-12 * (Math.abs(b) + Math.abs(c1))) {
    if (b !== 0) push(-c1 / b);
    return out;
  }
  const disc = b * b - 4 * a * c1;
  if (!(disc > 0)) return out;
  // The cancellation-free pair of roots.
  const q = -0.5 * (b + Math.sign(b || 1) * Math.sqrt(disc));
  push(q / a);
  if (q !== 0) push(c1 / q);
  return out.sort((x, y) => x - y);
}

/** Slope of the four-point cubic (p1 at t = 0, p2 at t = 1) at `t`. */
function slope(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const c1 = -p0 / 3 - p1 / 2 + p2 - p3 / 6;
  const c2 = p0 / 2 - p1 + p2 / 2;
  const c3 = (p3 - p0) / 6 + (p1 - p2) / 2;
  return c1 + t * (2 * c2 + 3 * c3 * t);
}

/** Where the cubic's slope turns inside [0, 1), or -1: from rising to
 * falling for a maximum (`max`), from falling to rising for a minimum. */
function slopeRoot(p0: number, p1: number, p2: number, p3: number, max: boolean): number {
  const f0 = slope(p0, p1, p2, p3, 0);
  const f1 = slope(p0, p1, p2, p3, 1);
  if (max ? !(f0 > 0 && f1 < 0) : !(f0 < 0 && f1 > 0)) return -1;
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < STATION_BISECTIONS; i++) {
    const mid = (lo + hi) * 0.5;
    if (slope(p0, p1, p2, p3, mid) > 0 === max) lo = mid;
    else hi = mid;
  }
  return (lo + hi) * 0.5;
}

export class EphemerisProvisionalMarks {
  private readonly lookup: EphemerisBlockLookup | undefined;
  private readonly months = new WeakMap<Rows, MonthMemo>();
  private joinedEvents: Joined<EphemerisPaintSignEvent> = { parts: [], result: NO_PAINT_EVENTS };
  private joinedStations: Joined<EphemerisPaintStation> = { parts: [], result: NO_PAINT_STATIONS };
  private joinedDerivedEvents: Joined<EphemerisProvisionalSignEvent> = { parts: [], result: NO_EVENTS };
  private joinedDerivedStations: Joined<EphemerisProvisionalStation> = { parts: [], result: NO_STATIONS };
  private joinedLunations: Joined<EphemerisPaintLunation> = { parts: [], result: NO_PAINT_LUNATIONS };
  private joinedDerivedLunations: Joined<EphemerisProvisionalLunation> = { parts: [], result: NO_LUNATIONS };
  private readonly eventParts: (readonly EphemerisPaintSignEvent[])[] = [];
  private readonly stationParts: (readonly EphemerisPaintStation[])[] = [];
  private readonly lunationParts: (readonly EphemerisPaintLunation[])[] = [];
  private readonly years = new Map<number, readonly EphemerisStation[]>();
  private last: EphemerisPaintMarks | null = null;
  /** One planet's padded daily samples: PAD days of the previous month, the
   * month, PAD days of the next; NaN where absent. */
  private samples = new Float64Array(0);
  /** The Moon's padded longitudes and declinations, beside the Sun's in `samples`. */
  private moonLon = new Float64Array(0);
  private moonDec = new Float64Array(0);

  constructor(lookup?: EphemerisBlockLookup) {
    this.lookup = lookup;
  }

  /** The marks a frame paints: per month the daemon's sign events and
   * lunations once its marks are resident, else the derived ones; per
   * calendar year the daemon's stations once the year is resident, else the
   * derived ones of its months; at a seam between units of different source,
   * a derived row near the seam is reconciled against the exact unit
   * (`paintedRows`). `lunations` false (the plate shows no discs) composes
   * none and derives none. The same object while no part changed. */
  compose(data: EphemerisFrameData, lunations = true): EphemerisPaintMarks {
    const blocks = data.blocks;
    const events = this.eventParts;
    const stations = this.stationParts;
    const discs = this.lunationParts;
    events.length = 0;
    stations.length = 0;
    discs.length = 0;
    const years = this.years;
    years.clear();
    for (const layer of data.stationYears) {
      years.set(layer.year, layer.longitude);
      if (layer.longitude.length > 0) stations.push(layer.longitude);
    }
    const eclipses = lunations ? (data.eclipses ?? NO_DAEMON_LUNATIONS) : NO_DAEMON_LUNATIONS;
    let eclipseAt = 0;
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      const daemonEvents = block.marks;
      const ownStations = years.get(block.year);
      const daemonStations = ownStations !== undefined;
      if (daemonEvents && block.signEvents.length > 0) events.push(block.signEvents);
      if (lunations && daemonEvents && block.lunations.length > 0) discs.push(block.lunations);
      if (!usable(block)) continue;
      // The units across each seam, as far as this frame holds them (blocks
      // ascend by month): the adjacent month for ingresses; for stations, at
      // a year seam only, the adjacent year (resident, or with a month here).
      const before = blocks[i - 1];
      const after = blocks[i + 1];
      const hasBefore = before?.monthIndex === block.monthIndex - 1;
      const hasAfter = after?.monthIndex === block.monthIndex + 1;
      const eventLeft = seam(daemonEvents, block.signEvents, hasBefore, !!before?.marks, before?.signEvents ?? []);
      const eventRight = seam(daemonEvents, block.signEvents, hasAfter, !!after?.marks, after?.signEvents ?? []);
      const lunationLeft = lunations ? seam(daemonEvents, block.lunations, hasBefore, !!before?.marks, before?.lunations ?? []) : null;
      const lunationRight = lunations ? seam(daemonEvents, block.lunations, hasAfter, !!after?.marks, after?.lunations ?? []) : null;
      let stationLeft: Seam<EphemerisStation> = null;
      let stationRight: Seam<EphemerisStation> = null;
      if (block.month === 1) {
        const other = years.get(block.year - 1);
        stationLeft = seam(daemonStations, ownStations ?? [], other !== undefined || before?.year === block.year - 1, other !== undefined, other ?? []);
      }
      if (block.month === 12) {
        const other = years.get(block.year + 1);
        stationRight = seam(daemonStations, ownStations ?? [], other !== undefined || after?.year === block.year + 1, other !== undefined, other ?? []);
      }
      const eventsDerived = !daemonEvents || eventLeft !== null || eventRight !== null;
      const stationsDerived = !daemonStations || stationLeft !== null || stationRight !== null;
      const lunationsDerived = lunations && (!daemonEvents || lunationLeft !== null || lunationRight !== null);
      if (!eventsDerived && !stationsDerived && !lunationsDerived) continue;
      const memo = this.month(blocks, i, lunationsDerived);
      const endJd = block.startJd + block.days;
      if (eventsDerived) {
        let rows = memo.signEvents;
        if (eventLeft || eventRight) {
          memo.paintedEvents = paintedRows(memo.signEvents, memo.paintedEvents, daemonEvents, eventLeft, eventRight, block.startJd, endJd, sameIngress);
          rows = memo.paintedEvents.rows;
        }
        if (rows.length > 0) events.push(rows);
      }
      if (stationsDerived) {
        let rows = memo.stations;
        if (stationLeft || stationRight) {
          memo.paintedStations = paintedRows(memo.stations, memo.paintedStations, daemonStations, stationLeft, stationRight, block.startJd, endJd, sameStation);
          rows = memo.paintedStations.rows;
        }
        if (rows.length > 0) stations.push(rows);
      }
      if (lunationsDerived) {
        let rows = memo.lunations ?? NO_LUNATIONS;
        if (lunationLeft || lunationRight) {
          memo.paintedLunations = paintedRows(rows, memo.paintedLunations, daemonEvents, lunationLeft, lunationRight, block.startJd, endJd, sameLunation);
          rows = memo.paintedLunations.rows;
        }
        if (eclipses.length > 0 && rows.length > 0) {
          // Blocks ascend, so the first index eclipse near this month only moves on.
          while (eclipseAt < eclipses.length && eclipses[eclipseAt].jd < block.startJd - SEAM_TOLERANCE_DAYS) eclipseAt += 1;
          rows = withoutEclipseTwins(memo, rows, eclipses, eclipseAt, endJd + SEAM_TOLERANCE_DAYS);
        }
        if (rows.length > 0) discs.push(rows);
      }
    }
    if (eclipses.length > 0) discs.push(eclipses);
    const signEvents = join(events, this.joinedEvents, NO_PAINT_EVENTS);
    const stationRows = join(stations, this.joinedStations, NO_PAINT_STATIONS);
    const lunationRows = join(discs, this.joinedLunations, NO_PAINT_LUNATIONS);
    const last = this.last;
    if (last && last.signEvents === signEvents && last.stations === stationRows && last.lunations === lunationRows) return last;
    this.last = { signEvents, stations: stationRows, lunations: lunationRows };
    return this.last;
  }

  /** Derived sign ingresses of the given blocks, whatever their marks. */
  signEvents(blocks: readonly EphemerisBlock[]): readonly EphemerisProvisionalSignEvent[] {
    const parts: (readonly EphemerisProvisionalSignEvent[])[] = [];
    for (let i = 0; i < blocks.length; i++) {
      if (!usable(blocks[i])) continue;
      const rows = this.month(blocks, i).signEvents;
      if (rows.length > 0) parts.push(rows);
    }
    return join(parts, this.joinedDerivedEvents, NO_EVENTS);
  }

  /** Derived longitude stations of the given blocks, whatever their years. */
  stations(blocks: readonly EphemerisBlock[]): readonly EphemerisProvisionalStation[] {
    const parts: (readonly EphemerisProvisionalStation[])[] = [];
    for (let i = 0; i < blocks.length; i++) {
      if (!usable(blocks[i])) continue;
      const rows = this.month(blocks, i).stations;
      if (rows.length > 0) parts.push(rows);
    }
    return join(parts, this.joinedDerivedStations, NO_STATIONS);
  }

  /** Derived new and full moons of the given blocks, whatever their marks. */
  lunations(blocks: readonly EphemerisBlock[]): readonly EphemerisProvisionalLunation[] {
    const parts: (readonly EphemerisProvisionalLunation[])[] = [];
    for (let i = 0; i < blocks.length; i++) {
      if (!usable(blocks[i])) continue;
      const rows = this.month(blocks, i, true).lunations ?? NO_LUNATIONS;
      if (rows.length > 0) parts.push(rows);
    }
    return join(parts, this.joinedDerivedLunations, NO_LUNATIONS);
  }

  /** The month's derived rows, recomputed only when a neighbour changed;
   * its lunations once asked for (`lunations`). */
  private month(blocks: readonly EphemerisBlock[], i: number, lunations = false): MonthMemo {
    const block = blocks[i];
    const prev = neighbourBlock(blocks, i, -1, this.lookup);
    const next = neighbourBlock(blocks, i, 1, this.lookup);
    let memo = this.months.get(block.rows);
    if (!memo || memo.prev !== prev?.rows || memo.next !== next?.rows) {
      memo = this.derive(block, prev, next);
      this.months.set(block.rows, memo);
    }
    if (lunations && memo.lunations === undefined) memo.lunations = this.deriveLunations(block, prev, next);
    return memo;
  }

  private derive(block: EphemerisBlock, prev: EphemerisBlock | undefined, next: EphemerisBlock | undefined): MonthMemo {
    const days = block.days;
    const memo: MonthMemo = {
      prev: prev?.rows,
      next: next?.rows,
      signEvents: NO_EVENTS,
      stations: NO_STATIONS,
      paintedEvents: null,
      paintedStations: null,
      lunations: undefined,
      paintedLunations: null,
      eclipseFree: null,
    };
    if (!(days > 0)) return memo;
    const stride = days + 2 * PAD;
    if (this.samples.length < stride) this.samples = new Float64Array(stride);
    const s = this.samples;
    const startJd = block.startJd;
    const endJd = startJd + days;
    const events: EphemerisProvisionalSignEvent[] = [];
    const stations: EphemerisProvisionalStation[] = [];
    for (const planet of block.planetIds) {
      const row = block.rows.get(planet);
      if (!row) continue;
      fillPadded(s, row.longitude, days, prev, next, planet);
      // Ingresses: the day interval [d, d + 1] crosses a multiple of 30°.
      for (let d = 0; d < days; d++) {
        const s0 = s[PAD + d];
        const delta = wrap180(s[PAD + d + 1] - s0);
        // NaN (an absent sample) fails this comparison and skips the day.
        if (!(Math.abs(delta) < Infinity)) continue;
        const s1 = s0 + delta;
        const k0 = Math.floor(s0 / SIGN_DEG);
        const k1 = Math.floor(s1 / SIGN_DEG);
        const p0 = s0 + wrap180(s[PAD + d - 1] - s0);
        const p3 = s0 + wrap180(s[PAD + d + 2] - s0);
        if (k0 !== k1) {
          const level = SIGN_DEG * Math.max(k0, k1);
          const jd = startJd + d + crossing(p0, s0, s1, p3, level, 0, 1);
          if (jd >= startJd && jd < endJd) events.push(signEvent(planet, jd, targetOf(level), delta < 0));
          continue;
        }
        // Out and back inside the day: a turn of the cubic beyond a cusp both
        // samples are short of. The daemon's search splits its step at the
        // station and finds both crossings (transit_fast's station segments),
        // so both are rows. Only a day whose motion turns (the daily motions
        // either side of it, or its own, differ in sign) can hold one.
        const mb = s0 - p0;
        const ma = p3 - s1;
        if ((mb > 0 && delta > 0 && ma > 0) || (mb < 0 && delta < 0 && ma < 0) || !(Math.abs(mb) < Infinity && Math.abs(ma) < Infinity)) continue;
        for (const t of turns(p0, s0, s1, p3)) {
          const v = interpolate(p0, s0, s1, p3, t);
          const max = curvature(p0, s0, s1, p3, t) < 0;
          const level = SIGN_DEG * (max ? k0 + 1 : k0);
          if (max ? !(v >= level) : !(v < level)) continue;
          const first = startJd + d + crossing(p0, s0, s1, p3, level, 0, t);
          const second = startJd + d + crossing(p0, s0, s1, p3, level, t, 1);
          const target = targetOf(level);
          // Rising then falling over a maximum, falling then rising under a minimum.
          if (first >= startJd && first < endJd) events.push(signEvent(planet, first, target, !max));
          if (second >= startJd && second < endJd) events.push(signEvent(planet, second, target, max));
        }
      }
      // Stations: the daily motion changes sign at sample n; the turn is the
      // root of the slope of one of the two cubic pieces meeting there. The
      // nodes have none (the daemon's _NO_LONGITUDE_STATIONS).
      for (let n = -1; n <= days && !EPHEMERIS_NO_STATION_PLANET_IDS.has(planet); n++) {
        const b = s[PAD + n];
        const m0 = wrap180(b - s[PAD + n - 1]);
        const m1 = wrap180(s[PAD + n + 1] - b);
        if (!(Math.abs(m0) < Infinity && Math.abs(m1) < Infinity) || m0 > 0 === m1 > 0) continue;
        const q0 = b + wrap180(s[PAD + n - 2] - b);
        const q1 = b - m0;
        const q3 = b + m1;
        const q4 = b + wrap180(s[PAD + n + 2] - b);
        if (!(Math.abs(q0) < Infinity && Math.abs(q4) < Infinity)) continue;
        const direct = m0 > 0;
        // Piece [n - 1, n] and piece [n, n + 1]; with a root in both, the
        // more extreme turn; with none, the sample itself.
        const tl = slopeRoot(q0, q1, b, q3, direct);
        const tr = slopeRoot(q1, b, q3, q4, direct);
        const vl = tl >= 0 ? interpolate(q0, q1, b, q3, tl) : Number.NaN;
        const vr = tr >= 0 ? interpolate(q1, b, q3, q4, tr) : Number.NaN;
        let at = n;
        let value = b;
        if (tl >= 0 && !(tr >= 0 && (direct ? vr > vl : vr < vl))) {
          at = n - 1 + tl;
          value = vl;
        } else if (tr >= 0) {
          at = n + tr;
          value = vr;
        }
        const jd = startJd + at;
        if (jd < startJd || jd >= endJd) continue;
        stations.push({ planet, jd, value: pmod(value, 360), code: direct ? "SR" : "SD", provisional: true });
      }
    }
    if (events.length > 0) {
      events.sort(byTime);
      memo.signEvents = Object.freeze(events);
    }
    if (stations.length > 0) {
      stations.sort(byTime);
      memo.stations = Object.freeze(stations);
    }
    return memo;
  }

  /** New and full moons: the Sun-Moon elongation (Moon - Sun) crossing 0°
   * or 180° between two daily samples, bracketed as the daemon's _lunations
   * brackets them and bisected on the four-point cubic. The cubic is linear
   * in its samples, so the elongation's cubic is the Moon's minus the Sun's:
   * the root is where the two bodies' own cubics meet (or oppose). The disc
   * sits on the Moon's longitude and declination, each on its own cubic, at
   * that moment, new or full alike, as the daemon places it. Nothing without
   * both the Sun's and the Moon's curves. */
  private deriveLunations(block: EphemerisBlock, prev: EphemerisBlock | undefined, next: EphemerisBlock | undefined): readonly EphemerisProvisionalLunation[] {
    const days = block.days;
    const sunRow = block.rows.get(SUN);
    const moonRow = block.rows.get(MOON);
    if (!(days > 0) || !sunRow || !moonRow) return NO_LUNATIONS;
    const stride = days + 2 * PAD;
    if (this.samples.length < stride) this.samples = new Float64Array(stride);
    if (this.moonLon.length < stride) this.moonLon = new Float64Array(stride);
    if (this.moonDec.length < stride) this.moonDec = new Float64Array(stride);
    const sun = this.samples;
    const moon = this.moonLon;
    const dec = this.moonDec;
    fillPadded(sun, sunRow.longitude, days, prev, next, SUN, "longitude");
    fillPadded(moon, moonRow.longitude, days, prev, next, MOON, "longitude");
    fillPadded(dec, moonRow.declination, days, prev, next, MOON, "declination");
    // The daemon's _elongation; NaN where a sample is absent.
    const elongation = (k: number) => pmod(moon[PAD + k] - sun[PAD + k], 360);
    const startJd = block.startJd;
    const endJd = startJd + days;
    const out: EphemerisProvisionalLunation[] = [];
    // Brackets from the day before the month: a root right at its start
    // belongs to it.
    for (let d = -1; d < days; d++) {
      const before = elongation(d);
      const after = elongation(d + 1);
      // The daemon's brackets; NaN fails both.
      let kind: "new" | "full";
      if (before > 270 && after < 90) kind = "new";
      else if (before < 180 && 180 <= after) kind = "full";
      else continue;
      const level = kind === "new" ? 360 : 180;
      const p2 = before + wrap180(after - before);
      const p0 = before + wrap180(elongation(d - 1) - before);
      const p3 = before + wrap180(elongation(d + 2) - before);
      const t = crossing(p0, before, p2, p3, level, 0, 1);
      const jd = startJd + d + t;
      if (jd < startJd || jd >= endJd) continue;
      const m1 = moon[PAD + d];
      const longitude = interpolate(
        m1 + wrap180(moon[PAD + d - 1] - m1),
        m1,
        m1 + wrap180(moon[PAD + d + 1] - m1),
        m1 + wrap180(moon[PAD + d + 2] - m1),
        t,
      );
      const declination = interpolate(dec[PAD + d - 1], dec[PAD + d], dec[PAD + d + 1], dec[PAD + d + 2], t);
      if (!Number.isFinite(longitude) || !Number.isFinite(declination)) continue;
      out.push({ kind, jd, longitude: pmod(longitude, 360), declination, provisional: true });
    }
    return out.length > 0 ? Object.freeze(out) : NO_LUNATIONS;
  }
}

const byTime = (x: { jd: number; planet: number }, y: { jd: number; planet: number }) => x.jd - y.jd || x.planet - y.planet;

/** One planet's month of `field` padded with PAD neighbour days each side. */
function fillPadded(
  out: Float64Array,
  lon: Float64Array,
  days: number,
  prev: EphemerisBlock | undefined,
  next: EphemerisBlock | undefined,
  planet: number,
  field: "longitude" | "declination" = "longitude",
): void {
  const before = prev?.rows.get(planet)?.[field];
  const prevDays = prev ? Math.min(prev.days, before?.length ?? 0) : 0;
  for (let k = 0; k < PAD; k++) {
    const at = prevDays - PAD + k;
    out[k] = before && at >= 0 ? before[at] : Number.NaN;
  }
  const have = Math.min(days, lon.length);
  for (let d = 0; d < have; d++) out[PAD + d] = lon[d];
  for (let d = have; d < days; d++) out[PAD + d] = Number.NaN;
  const after = next?.rows.get(planet)?.[field];
  for (let k = 0; k < PAD; k++) out[PAD + days + k] = after && k < after.length ? after[k] : Number.NaN;
}

/** The marks the daemon gave, alone: what an exported plate paints. */
export function ephemerisExactMarks(data: EphemerisFrameData): EphemerisPaintMarks {
  const signEvents: EphemerisSignEvent[] = [];
  for (const block of data.blocks) for (const ev of block.signEvents) signEvents.push(ev);
  const stations: EphemerisStation[] = [];
  for (const layer of data.stationYears) for (const st of layer.longitude) stations.push(st);
  const lunations: EphemerisLunation[] = [];
  for (const block of data.blocks) for (const lu of block.lunations) lunations.push(lu);
  for (const lu of data.eclipses ?? []) lunations.push(lu);
  return { signEvents, stations, lunations };
}
