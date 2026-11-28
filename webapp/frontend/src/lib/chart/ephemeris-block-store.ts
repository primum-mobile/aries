// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris block store: the one loader for the time-indexed data
// the plate fetches. Decoded calendar-month blocks keyed by (dataKey, month)
// and one longitude-station layer per calendar year. Rings (radix crossings)
// and planet contacts are derived from the resident curves
// (ephemeris-derived.ts) and never fetched.
// Views declare the time range they show (where a step is heading). Two
// tiers: curves (the month series) always load first, heading then ahead
// then behind, and gate steps; overlays (each month's marks, station years)
// load once the range holds still. The eclipse index (one request per
// decade: every eclipse lunation, exactly as the month's marks carry it) is
// tiny and loads ahead of the curves without waiting, so an eclipse shows
// with its curves however late the marks come. Contiguous months batch into one
// request, a few requests are in flight across every kind (overlays never
// take the last slot), and an LRU byte budget evicts what no view needs.
// Paint never waits: it draws whatever is resident and repaints when data
// lands.
// After a data-key change the old blocks stay drawable until the new key
// covers the visible range: one loader for the plate.
// Asteroid curves ride the same months: each view names the asteroids it
// shows (setAsteroids); curve requests ask for them, and a resident month
// missing one gets its rows alone (the asteroid tier, right after that
// view's curves), merged into the block in place, so a pick only adds rows
// and never refetches or blanks what is drawn.

import type {
  EphemerisBlocksWire,
  EphemerisEclipsesWire,
  EphemerisLunation,
  EphemerisYearStationsWire,
} from "@/lib/daemon/client";

import { monthIndexOfJd, monthIndexYearMonth } from "./ephemeris-camera";
import {
  decodeEphemerisBlocks,
  decodeEphemerisEclipses,
  decodeEphemerisStationYear,
  mergeEphemerisAsteroidRows,
  mergeEphemerisMarks,
  type EphemerisBlock,
  type EphemerisEclipseSpan,
  type EphemerisStationYear,
} from "./ephemeris-wire";

export type EphemerisBlockFetchers = Readonly<{
  /** Full month blocks, or (with `fetchSeries`) each month's marks alone. */
  fetchBlocks: (year: number, month: number, count: number, signal: AbortSignal) => Promise<EphemerisBlocksWire>;
  fetchStationYear: (year: number, signal: AbortSignal) => Promise<EphemerisYearStationsWire>;
  /** The curves alone. With it the camera steps on curves and the marks
   * follow as an overlay tier; without it a block carries both. */
  fetchSeries?: (
    year: number, month: number, count: number, signal: AbortSignal, asteroids?: readonly number[],
  ) => Promise<EphemerisBlocksWire>;
  /** The rows of `asteroids` alone, merged into resident months. Without it
   * a pick waits for the months' next curve request. */
  fetchAsteroidRows?: (
    year: number, month: number, count: number, asteroids: readonly number[], signal: AbortSignal,
  ) => Promise<EphemerisBlocksWire>;
  /** The eclipse index of `count` calendar years from `year`. With it a
   * month's eclipses paint (and hit) before its marks land. */
  fetchEclipses?: (year: number, count: number, signal: AbortSignal) => Promise<EphemerisEclipsesWire>;
}>;

/** A view's visible time range and its last pan direction (-1 earlier, 1
 * later). */
export type EphemerisInterest = Readonly<{
  startJd: number;
  endJd: number;
  panDirection: -1 | 0 | 1;
}>;

export type EphemerisMonthWindow = Readonly<{
  /** Months intersecting the visible range, in loading order. */
  visible: readonly number[];
  /** Margin months in the pan direction, nearest first. */
  ahead: readonly number[];
  /** Margin months behind the pan direction, nearest first. */
  behind: readonly number[];
}>;

export type EphemerisFetchSample = Readonly<{
  kind: "blocks" | "marks" | "asteroids" | "stations" | "eclipses";
  label: string;
  wireBytes: number;
  residentBytes: number;
  ms: number;
}>;

export type EphemerisStoreOptions = Readonly<{
  byteBudget?: number;
  maxInFlight?: number;
  maxBatch?: number;
  /** Margin on each side as a fraction of the visible months (at least one). */
  marginFraction?: number;
  /** How long the view range must stay put before overlay work (marks,
   * stations) starts; see OVERLAY_SETTLE_MS. */
  settleMs?: number;
  /** First retry delay after a failed fetch; doubles up to `retryMaxMs`. */
  retryMinMs?: number;
  retryMaxMs?: number;
  now?: () => number;
  /** The wake timer (retries, overlay settle, key swap); tests drive it on
   * the same virtual clock as `now`. */
  timers?: Readonly<{ set: (run: () => void, ms: number) => unknown; clear: (handle: unknown) => void }>;
  onFetch?: (sample: EphemerisFetchSample) => void;
}>;

export type EphemerisFrameData = Readonly<{
  dataKey: string | null;
  /** Resident blocks over the range, ascending; gaps are simply missing. */
  blocks: readonly EphemerisBlock[];
  stationYears: readonly EphemerisStationYear[];
  /** The eclipse index's rows over the range (ascending) for months whose
   * marks are not resident: exact daemon rows, so they paint and hit like
   * the marks' own, which take over once the month's marks land (never
   * both). Absent from hand-built frames. */
  eclipses?: readonly EphemerisLunation[];
}>;

export type EphemerisRequestPlan =
  | Readonly<{ kind: "blocks"; startIndex: number; count: number }>
  | Readonly<{ kind: "marks"; startIndex: number; count: number }>
  | Readonly<{ kind: "asteroids"; startIndex: number; count: number }>
  | Readonly<{ kind: "stations"; year: number }>
  | Readonly<{ kind: "eclipses"; year: number }>;

type PlanGroup =
  | Readonly<{ kind: "blocks"; months: readonly number[] }>
  | Readonly<{ kind: "marks"; months: readonly number[] }>
  | Readonly<{ kind: "asteroids"; months: readonly number[] }>
  | Readonly<{ kind: "stations"; years: readonly number[] }>
  | Readonly<{ kind: "eclipses"; decades: readonly number[] }>;

type WantedFn = (kind: "blocks" | "marks" | "asteroids" | "stations" | "eclipses", id: number) => boolean;

/** Calendar years per eclipse index request: about 45 rows, 13 kB. */
export const EPHEMERIS_ECLIPSE_SPAN_YEARS = 10;

export const EPHEMERIS_MAX_BATCH_MONTHS = 24;
/** Months per request by default: one year step's worth, so the year a step
 * waits for arrives on its own (~120 ms cold) instead of bundled with the next. */
const DEFAULT_BATCH_MONTHS = 12;
const DEFAULT_BYTE_BUDGET = 24 * 1024 * 1024;
const DEFAULT_MAX_IN_FLIGHT = 3;
/** After a data-key switch, wait this long for the new key's stations once
 * its curves cover the view, then swap without them. */
const STATION_SWAP_GRACE_MS = 1200;
/** Overlay work (marks, station letters) waits until the view
 * range has held still this long. Longer than the key-repeat delay, so a
 * held arrow's first repeat does not find slow overlay requests queued in
 * the daemon in front of the next curves; short enough that a released
 * burst fills in at once. While the range moves only curves load. */
const OVERLAY_SETTLE_MS = 250;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 30_000;
const MIN_MARGIN_MONTHS = 12;
/** Over budget, evict down to this fraction of it, so eviction runs rarely
 * and in batches rather than on every insert at the edge of a burst. */
const EVICT_LOW_WATERMARK = 0.85;
/** Backoff entries are pruned once the map grows past this (and then past
 * twice its surviving size), so failures during a long burst stay bounded. */
const RETRY_PRUNE_MIN = 256;

function rangeMonths(startJd: number, endJd: number): { first: number; last: number } {
  const first = monthIndexOfJd(startJd);
  const last = Math.max(first, monthIndexOfJd(Math.max(startJd, endJd - 1e-7)));
  return { first, last };
}

/** Which months a view needs, in priority order: visible months (walked in
 * the pan direction), then the margin ahead (wider), then the margin behind. */
export function ephemerisMonthWindow(interest: EphemerisInterest, marginFraction = 0.5): EphemerisMonthWindow {
  const { first, last } = rangeMonths(interest.startJd, interest.endJd);
  const visibleCount = last - first + 1;
  // At least a year either side, so a year step lands on resident months.
  const margin = marginFraction > 0 ? Math.max(MIN_MARGIN_MONTHS, Math.ceil(visibleCount * marginFraction)) : 0;
  const lead = interest.panDirection === 0 ? margin : margin * 2;
  const visible: number[] = [];
  for (let i = first; i <= last; i++) visible.push(i);
  const after = (count: number) => Array.from({ length: count }, (_, k) => last + 1 + k);
  const before = (count: number) => Array.from({ length: count }, (_, k) => first - 1 - k);
  if (interest.panDirection < 0) {
    visible.reverse();
    return { visible, ahead: before(lead), behind: after(margin) };
  }
  return { visible, ahead: after(lead), behind: before(margin) };
}

/** Calendar years of a month list, in its order (nearest first). */
function yearsOf(months: readonly number[]): number[] {
  const years: number[] = [];
  for (const index of months) {
    const { year } = monthIndexYearMonth(index);
    if (!years.includes(year)) years.push(year);
  }
  return years;
}

/** First year of the eclipse index span holding `year`. */
export function ephemerisEclipseSpanYear(year: number): number {
  return Math.floor(year / EPHEMERIS_ECLIPSE_SPAN_YEARS) * EPHEMERIS_ECLIPSE_SPAN_YEARS;
}

/** Eclipse index spans of a month list, in its order (nearest first). */
function decadesOf(months: readonly number[]): number[] {
  const decades: number[] = [];
  for (const year of yearsOf(months)) {
    const decade = ephemerisEclipseSpanYear(year);
    if (!decades.includes(decade)) decades.push(decade);
  }
  return decades;
}

/** Turn priority groups into requests: each group's wanted months become
 * contiguous runs of at most `maxBatch`, ordered by their best priority. */
export function planEphemerisRequests(
  groups: readonly PlanGroup[],
  wanted: WantedFn,
  maxBatch = EPHEMERIS_MAX_BATCH_MONTHS,
): EphemerisRequestPlan[] {
  const plan: EphemerisRequestPlan[] = [];
  const planned = new Set<string>();
  for (const group of groups) {
    if (group.kind === "stations" || group.kind === "eclipses") {
      const kind = group.kind;
      for (const year of kind === "stations" ? group.years : group.decades) {
        const id = `${kind === "stations" ? "s" : "e"}${year}`;
        if (planned.has(id) || !wanted(kind, year)) continue;
        planned.add(id);
        plan.push({ kind, year });
      }
      continue;
    }
    const tier = group.kind;
    const prefix = tier === "marks" ? "m" : tier === "asteroids" ? "a" : "b";
    const priority = new Map<number, number>();
    group.months.forEach((index, order) => {
      if (!planned.has(`${prefix}${index}`) && !priority.has(index) && wanted(tier, index)) priority.set(index, order);
    });
    const sorted = [...priority.keys()].sort((a, b) => a - b);
    const runs: Array<{ startIndex: number; count: number; best: number }> = [];
    for (const index of sorted) {
      const run = runs[runs.length - 1];
      const order = priority.get(index) ?? 0;
      if (run && index === run.startIndex + run.count && run.count < maxBatch) {
        run.count += 1;
        run.best = Math.min(run.best, order);
      } else {
        runs.push({ startIndex: index, count: 1, best: order });
      }
    }
    runs.sort((a, b) => a.best - b.best);
    for (const run of runs) {
      for (let k = 0; k < run.count; k++) planned.add(`${prefix}${run.startIndex + k}`);
      plan.push({ kind: tier, startIndex: run.startIndex, count: run.count });
    }
  }
  return plan;
}

type Pending = {
  controller: AbortController;
  dataKey: string;
  ids: string[];
  /** Curves gate the camera; overlays (marks, stations) fill in. */
  overlay: boolean;
  /** The asteroids a curve or asteroid request asked for. */
  asteroids: readonly number[];
};

type Interested = {
  interest: EphemerisInterest;
  window: EphemerisMonthWindow;
  first: number;
  last: number;
};

/** One resident entry in LRU order (a Map in insertion order: least
 * recently used first; touch = delete + re-set). */
type LruEntry = Readonly<{ bytes: number; dataKey: string; kind: "block" | "stations" | "eclipses" }>;

type FrameMemo = { key: string | null; first: number; last: number; revision: number; data: EphemerisFrameData };
type ResidentMemo = { revision: number; resident: boolean };

const blockId = (dataKey: string, index: number) => `${dataKey}|${index}`;
const marksId = (dataKey: string, index: number) => `${dataKey}|m${index}`;
const asteroidsId = (dataKey: string, index: number) => `${dataKey}|a${index}`;
const NO_ASTEROIDS: readonly number[] = Object.freeze([]);
const yearId = (dataKey: string, year: number) => `${dataKey}|y${year}`;
const eclipseId = (dataKey: string, decade: number) => `${dataKey}|e${decade}`;
const NO_ECLIPSES: readonly EphemerisLunation[] = Object.freeze([]);
const NO_KEY = "\u0000";
const queueTask =
  typeof queueMicrotask === "function" ? queueMicrotask : (task: () => void) => void Promise.resolve().then(task);

export class EphemerisBlockStore {
  private readonly fetchers: EphemerisBlockFetchers;
  private readonly byteBudget: number;
  private readonly maxInFlight: number;
  private readonly maxBatch: number;
  private readonly marginFraction: number;
  private readonly settleMs: number;
  /** When a view's month window last moved (overlays wait for it to hold). */
  private movedAt = -Infinity;
  private readonly retryMinMs: number;
  private readonly retryMaxMs: number;
  private readonly now: () => number;
  private readonly onFetch?: (sample: EphemerisFetchSample) => void;

  private readonly blocks = new Map<string, EphemerisBlock>();
  private readonly years = new Map<string, EphemerisStationYear>();
  private readonly eclipseSpans = new Map<string, EphemerisEclipseSpan>();
  /** Every resident block and station year, least recently used first. */
  private readonly lru = new Map<string, LruEntry>();
  private readonly pending = new Set<Pending>();
  private readonly inFlightIds = new Set<string>();
  private readonly retry = new Map<string, { until: number; delay: number }>();
  private retryPruneAt = RETRY_PRUNE_MIN;
  /** Views in recency order (most recently declared last). */
  private readonly interests = new Map<string, Interested>();
  /** The asteroids each view shows, and their union (ascending). */
  private readonly asteroidWants = new Map<string, readonly number[]>();
  private asteroids: readonly number[] = NO_ASTEROIDS;
  private lastInterestId: string | null = null;
  private readonly listeners = new Set<() => void>();
  private notifyQueued = false;
  /** What the live views need under the current and drawn keys; rebuilt
   * lazily after an interest or key change, never per insert. */
  private pinned = new Set<string>();
  private pinnedDirty = true;
  /** Bumped whenever resident data or the drawn key changes. */
  private revision = 0;
  private frameMemo: FrameMemo | null = null;
  private readonly residentMemo = new Map<string, ResidentMemo>();
  private residentBytes = 0;
  private currentKey: string | null = null;
  private drawKey: string | null = null;
  private keySince = 0;
  private wakeTimer: unknown = null;
  private readonly timers: NonNullable<EphemerisStoreOptions["timers"]>;
  private wakeAt = Infinity;
  private lastError: string | null = null;

  constructor(fetchers: EphemerisBlockFetchers, options: EphemerisStoreOptions = {}) {
    this.fetchers = fetchers;
    this.byteBudget = options.byteBudget ?? DEFAULT_BYTE_BUDGET;
    this.maxInFlight = Math.max(1, options.maxInFlight ?? DEFAULT_MAX_IN_FLIGHT);
    this.maxBatch = Math.max(1, Math.min(EPHEMERIS_MAX_BATCH_MONTHS, options.maxBatch ?? DEFAULT_BATCH_MONTHS));
    this.marginFraction = options.marginFraction ?? 0.5;
    this.settleMs = Math.max(0, options.settleMs ?? OVERLAY_SETTLE_MS);
    this.retryMinMs = Math.max(1, options.retryMinMs ?? RETRY_MIN_MS);
    this.retryMaxMs = Math.max(this.retryMinMs, options.retryMaxMs ?? RETRY_MAX_MS);
    this.now = options.now ?? (() => (typeof performance !== "undefined" ? performance.now() : Date.now()));
    this.onFetch = options.onFetch;
    this.timers = options.timers ?? {
      set: (run, ms) => setTimeout(run, ms),
      clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
    };
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  get dataKey(): string | null {
    return this.currentKey;
  }

  get error(): string | null {
    return this.lastError;
  }

  stats(): { residentBytes: number; blocks: number; stationYears: number; eclipseSpans: number; inFlight: number } {
    return {
      residentBytes: this.residentBytes,
      blocks: this.blocks.size,
      stationYears: this.years.size,
      eclipseSpans: this.eclipseSpans.size,
      inFlight: this.pending.size,
    };
  }

  /** The meta revision's data identity. Old blocks stay drawable until the
   * new key covers the visible range. */
  setDataKey(dataKey: string): void {
    if (!dataKey || dataKey === this.currentKey) return;
    if (this.currentKey) {
      for (const request of this.pending) this.cancel(request);
    } else {
      this.rekeyUnkeyed(dataKey);
    }
    this.currentKey = dataKey;
    this.keySince = this.now();
    if (!this.drawKey) this.setDrawKey(dataKey);
    this.pinnedDirty = true;
    this.retry.clear();
    this.retryPruneAt = RETRY_PRUNE_MIN;
    this.pump();
  }

  /** The asteroids one view shows (empty or null: none). Picking one asks
   * the months' rows; dropping one keeps the rows (hidden by the view). */
  setAsteroids(viewId: string, ids: readonly number[] | null): void {
    if (ids && ids.length) this.asteroidWants.set(viewId, [...new Set(ids)].sort((a, b) => a - b));
    else this.asteroidWants.delete(viewId);
    const union = [...new Set([...this.asteroidWants.values()].flat())].sort((a, b) => a - b);
    if (union.length === this.asteroids.length && union.every((id, i) => id === this.asteroids[i])) return;
    this.asteroids = union.length ? Object.freeze(union) : NO_ASTEROIDS;
    this.pump();
  }

  /** Whether any view declares a range on this store. */
  hasInterest(): boolean {
    return this.interests.size > 0;
  }

  /** Declare (or with null withdraw) one view's range; cheap to call per
   * frame: an unchanged month window is a no-op beyond recency. */
  setInterest(viewId: string, interest: EphemerisInterest | null): void {
    if (!interest) {
      if (this.interests.delete(viewId)) {
        if (this.lastInterestId === viewId) this.lastInterestId = null;
        this.pinnedDirty = true;
        this.pump();
      }
      return;
    }
    const { first, last } = rangeMonths(interest.startJd, interest.endJd);
    const previous = this.interests.get(viewId);
    if (this.lastInterestId !== viewId) {
      // Most recently declared view last; only reorders when views alternate.
      if (previous) this.interests.delete(viewId);
      this.lastInterestId = viewId;
    }
    if (
      previous &&
      previous.first === first &&
      previous.last === last &&
      previous.interest.panDirection === interest.panDirection
    ) {
      previous.interest = interest;
      if (!this.interests.has(viewId)) this.interests.set(viewId, previous);
      return;
    }
    const window = ephemerisMonthWindow(interest, this.marginFraction);
    if (previous && (previous.first !== first || previous.last !== last)) this.movedAt = this.now();
    this.interests.set(viewId, { interest, window, first, last });
    this.pinnedDirty = true;
    this.pump();
  }

  /** Resident data over [startJd, endJd) for one frame. An unchanged range
   * over unchanged data returns the previous frame's object. */
  frameData(startJd: number, endJd: number): EphemerisFrameData {
    const { first, last } = rangeMonths(startJd, endJd);
    const key = this.resolveDrawKey(first, last);
    const memo = this.frameMemo;
    if (memo && memo.key === key && memo.first === first && memo.last === last && memo.revision === this.revision) {
      return memo.data;
    }
    const blocks: EphemerisBlock[] = [];
    const stationYears: EphemerisStationYear[] = [];
    if (key) {
      for (let index = first; index <= last; index++) {
        const id = blockId(key, index);
        const block = this.blocks.get(id);
        if (!block) continue;
        this.touch(id);
        blocks.push(block);
      }
      const firstYear = monthIndexYearMonth(first).year;
      const lastYear = monthIndexYearMonth(last).year;
      for (let year = firstYear; year <= lastYear; year++) {
        const id = yearId(key, year);
        const layer = this.years.get(id);
        if (!layer) continue;
        this.touch(id);
        stationYears.push(layer);
      }
    }
    const eclipses = key ? this.frameEclipses(key, first, last) : NO_ECLIPSES;
    const data: EphemerisFrameData = { dataKey: key, blocks, stationYears, eclipses };
    this.frameMemo = { key, first, last, revision: this.revision, data };
    return data;
  }

  /** The eclipse index rows of months first..last whose marks are not
   * resident (a resident month's marks carry its eclipses). */
  private frameEclipses(key: string, first: number, last: number): readonly EphemerisLunation[] {
    let out: EphemerisLunation[] | null = null;
    const firstDecade = ephemerisEclipseSpanYear(monthIndexYearMonth(first).year);
    const lastDecade = ephemerisEclipseSpanYear(monthIndexYearMonth(last).year);
    for (let decade = firstDecade; decade <= lastDecade; decade += EPHEMERIS_ECLIPSE_SPAN_YEARS) {
      const id = eclipseId(key, decade);
      const span = this.eclipseSpans.get(id);
      if (!span) continue;
      this.touch(id);
      for (const row of span.lunations) {
        const index = monthIndexOfJd(row.jd);
        if (index < first || index > last || this.blocks.get(blockId(key, index))?.marks) continue;
        (out ??= []).push(row);
      }
    }
    return out ?? NO_ECLIPSES;
  }

  /** Whether every month (and, with `includeStations`, its marks and every
   * station year) of the range is resident for the current key (a step
   * lands on this; export waits for it). */
  isResident(startJd: number, endJd: number, includeStations = true): boolean {
    const key = this.currentKey;
    if (!key) return false;
    const { first, last } = rangeMonths(startJd, endJd);
    const memoKey = `${key}|${first}|${last}|${includeStations ? 1 : 0}`;
    const memo = this.residentMemo.get(memoKey);
    if (memo && memo.revision === this.revision) return memo.resident;
    const resident = this.covers(key, first, last, includeStations);
    if (this.residentMemo.size >= 8) this.residentMemo.clear();
    this.residentMemo.set(memoKey, { revision: this.revision, resident });
    return resident;
  }

  /** The resident block of a key and month, recency untouched: a neighbour
   * lookup (the curve stencil at a frame's edges), cheap enough per frame. */
  peekBlock(dataKey: string, monthIndex: number): EphemerisBlock | undefined {
    return this.blocks.get(blockId(dataKey, monthIndex));
  }

  /** Resolve once the range is resident (or after `timeoutMs`). */
  whenResident(startJd: number, endJd: number, timeoutMs = 8000): Promise<boolean> {
    if (this.isResident(startJd, endJd)) return Promise.resolve(true);
    return new Promise((resolve) => {
      let unsubscribe = () => {};
      const timer = setTimeout(() => {
        unsubscribe();
        resolve(false);
      }, timeoutMs);
      unsubscribe = this.subscribe(() => {
        if (!this.isResident(startJd, endJd)) return;
        clearTimeout(timer);
        unsubscribe();
        resolve(true);
      });
    });
  }

  /** Curves over the range; with `complete`, every month's marks and the
   * station years too. */
  private covers(key: string, first: number, last: number, complete: boolean): boolean {
    for (let index = first; index <= last; index++) {
      const block = this.blocks.get(blockId(key, index));
      if (!block || (complete && !block.marks)) return false;
    }
    if (!complete) return true;
    const firstYear = monthIndexYearMonth(first).year;
    const lastYear = monthIndexYearMonth(last).year;
    for (let year = firstYear; year <= lastYear; year++) {
      if (!this.years.has(yearId(key, year))) return false;
    }
    return true;
  }

  private hasAny(key: string, first: number, last: number): boolean {
    for (let index = first; index <= last; index++) {
      if (this.blocks.has(blockId(key, index))) return true;
    }
    return false;
  }

  /** Keep drawing the previous key until the current one covers the range. */
  private resolveDrawKey(first: number, last: number): string | null {
    const current = this.currentKey;
    const drawn = this.drawKey;
    if (!current || !drawn || drawn === current) return current ?? drawn;
    const curvesReady = this.covers(current, first, last, false);
    const graceOver = this.now() - this.keySince >= STATION_SWAP_GRACE_MS;
    if (
      this.covers(current, first, last, true) ||
      (curvesReady && graceOver) ||
      !this.hasAny(drawn, first, last)
    ) {
      this.setDrawKey(current);
      this.demoteStale();
      this.evict();
      return current;
    }
    if (curvesReady) this.wake(this.keySince + STATION_SWAP_GRACE_MS);
    return drawn;
  }

  private setDrawKey(key: string): void {
    this.drawKey = key;
    this.pinnedDirty = true;
    this.revision += 1;
  }

  /** At most one listener pass per microtask, however many requests land. */
  private notify(): void {
    if (this.notifyQueued) return;
    this.notifyQueued = true;
    queueTask(() => {
      this.notifyQueued = false;
      for (const listener of this.listeners) listener();
    });
  }

  private wake(at: number): void {
    if (at >= this.wakeAt) return;
    if (this.wakeTimer != null) this.timers.clear(this.wakeTimer);
    this.wakeAt = at;
    this.wakeTimer = this.timers.set(() => {
      this.wakeTimer = null;
      this.wakeAt = Infinity;
      this.pump();
      this.notify();
    }, Math.max(0, at - this.now()));
  }

  /** Most recently declared view first (a handful of views at most). */
  private interestsByRecency(): Interested[] {
    return [...this.interests.values()].reverse();
  }

  /** Ids the live views need under the current and drawn keys: visible plus
   * margin, so O(views × window), rebuilt only after a change. */
  private pinnedIds(): Set<string> {
    if (!this.pinnedDirty) return this.pinned;
    const ids = new Set<string>();
    for (const key of [this.currentKey, this.drawKey]) {
      if (!key) continue;
      for (const { window } of this.interests.values()) {
        for (const months of [window.visible, window.ahead, window.behind]) {
          for (const index of months) ids.add(blockId(key, index));
          for (const year of yearsOf(months)) ids.add(yearId(key, year));
          for (const decade of decadesOf(months)) ids.add(eclipseId(key, decade));
        }
      }
    }
    this.pinned = ids;
    this.pinnedDirty = false;
    return ids;
  }

  private pruneRetry(now: number): void {
    if (this.retry.size <= this.retryPruneAt) return;
    for (const [id, backoff] of this.retry) {
      if (backoff.until + RETRY_MAX_MS <= now) this.retry.delete(id);
    }
    this.retryPruneAt = Math.max(RETRY_PRUNE_MIN, this.retry.size * 2);
  }

  /** Start the highest-priority missing requests. A request the camera has
   * moved past is not aborted: aborting does not stop the daemon computing it,
   * so aborts during a key burst only stack hidden work in front of the months
   * now in view. Letting it finish keeps that queue bounded by `maxInFlight`
   * (and caches the months it brings). Only a data-key change aborts. */
  private pump(): void {
    const key = this.currentKey ?? NO_KEY;
    for (const request of this.pending) {
      if (request.dataKey !== key) this.cancel(request);
    }
    if (this.pending.size >= this.maxInFlight) return;
    // Priority: the eclipse index of the visible span (a request a decade),
    // then curves (where the camera lands, the pan direction, behind) with
    // the index of the margins after the visible curves, always; overlays
    // (the months' marks, station letters: heading, then ahead, then
    // behind) only once the range has held still for `settleMs`.
    const groups: PlanGroup[] = [];
    const interests = this.interestsByRecency();
    const now = this.now();
    const settledAt = this.movedAt + this.settleMs;
    const settled = now >= settledAt;
    for (const { window } of interests) groups.push({ kind: "eclipses", decades: decadesOf(window.visible) });
    for (const { window } of interests) groups.push({ kind: "blocks", months: window.visible });
    // A picked asteroid's rows for resident months: curves, never waiting.
    for (const { window } of interests) groups.push({ kind: "asteroids", months: window.visible });
    for (const { window } of interests) groups.push({ kind: "eclipses", decades: decadesOf([...window.ahead, ...window.behind]) });
    for (const { window } of interests) groups.push({ kind: "blocks", months: window.ahead });
    for (const { window } of interests) groups.push({ kind: "blocks", months: window.behind });
    for (const { window } of interests) groups.push({ kind: "asteroids", months: [...window.ahead, ...window.behind] });
    if (settled) {
      for (const { window } of interests) groups.push({ kind: "marks", months: window.visible });
      for (const { window } of interests) groups.push({ kind: "stations", years: yearsOf(window.visible) });
      for (const { window } of interests) groups.push({ kind: "marks", months: window.ahead });
      for (const { window } of interests) groups.push({ kind: "marks", months: window.behind });
      for (const { window } of interests) groups.push({ kind: "stations", years: yearsOf([...window.ahead, ...window.behind]) });
    }
    this.pruneRetry(now);
    let nextRetry = Infinity;
    const wanted: WantedFn = (kind, id) => {
      let fullId: string;
      if (kind === "marks") {
        // Only for curves already resident; without a series route a
        // block brings its marks with it.
        if (!this.fetchers.fetchSeries) return false;
        const block = this.blocks.get(blockId(key, id));
        if (!block || block.marks) return false;
        fullId = marksId(key, id);
        if (this.inFlightIds.has(fullId)) return false;
      } else if (kind === "asteroids") {
        if (!this.fetchers.fetchAsteroidRows || !this.asteroids.length) return false;
        const block = this.blocks.get(blockId(key, id));
        if (!block || this.asteroids.every((asteroid) => block.asteroidsAsked.includes(asteroid))) return false;
        fullId = asteroidsId(key, id);
        if (this.inFlightIds.has(fullId) || this.inFlightIds.has(blockId(key, id))) return false;
      } else if (kind === "eclipses") {
        if (!this.fetchers.fetchEclipses) return false;
        fullId = eclipseId(key, id);
        if (this.eclipseSpans.has(fullId) || this.inFlightIds.has(fullId)) return false;
      } else {
        fullId = kind === "blocks" ? blockId(key, id) : yearId(key, id);
        if (this.blocks.has(fullId) || this.years.has(fullId) || this.inFlightIds.has(fullId)) return false;
      }
      const backoff = this.retry.get(fullId);
      if (backoff && backoff.until > now) {
        nextRetry = Math.min(nextRetry, backoff.until);
        return false;
      }
      return true;
    };
    const plan = planEphemerisRequests(groups, wanted, this.maxBatch);
    // Overlays (and the eclipse index, which does not wait for the range to
    // settle) never take the last slot: a curve request the next step needs
    // always finds one free.
    const overlayCap = Math.max(1, this.maxInFlight - 1);
    let overlays = 0;
    for (const request of this.pending) if (request.overlay) overlays += 1;
    for (const request of plan) {
      if (this.pending.size >= this.maxInFlight) break;
      const overlay = request.kind !== "blocks" && request.kind !== "asteroids";
      if (overlay && overlays >= overlayCap) continue;
      if (overlay) overlays += 1;
      this.start(key, request);
    }
    if (nextRetry < Infinity) this.wake(nextRetry);
    if (!settled && interests.length) this.wake(settledAt);
  }

  private start(key: string, request: EphemerisRequestPlan): void {
    const controller = new AbortController();
    const ids =
      request.kind === "blocks" || request.kind === "marks" || request.kind === "asteroids"
        ? Array.from({ length: request.count }, (_, k) =>
            (request.kind === "marks" ? marksId : request.kind === "asteroids" ? asteroidsId : blockId)(
              key, request.startIndex + k),
          )
        : [(request.kind === "eclipses" ? eclipseId : yearId)(key, request.year)];
    const overlay = request.kind !== "blocks" && request.kind !== "asteroids";
    const asked = request.kind === "blocks" || request.kind === "asteroids" ? this.asteroids : NO_ASTEROIDS;
    const entry: Pending = { controller, dataKey: key, ids, overlay, asteroids: asked };
    this.pending.add(entry);
    for (const id of ids) this.inFlightIds.add(id);
    const startedAt = this.now();
    const finish = () => {
      this.pending.delete(entry);
      for (const id of entry.ids) this.inFlightIds.delete(id);
    };
    let label: string;
    let work: Promise<void>;
    if (request.kind === "asteroids") {
      const { year, month } = monthIndexYearMonth(request.startIndex);
      label = `asteroids ${year}-${month}+${request.count}`;
      const fetchRows = this.fetchers.fetchAsteroidRows;
      work = (fetchRows
        ? fetchRows(year, month, request.count, asked, controller.signal)
        : Promise.reject(new Error("no asteroid rows route"))
      ).then((wire) => {
        if (controller.signal.aborted) return;
        let resident = 0;
        for (const rows of decodeEphemerisBlocks(wire, asked)) {
          resident += this.insertAsteroidRows(key, rows);
        }
        this.onFetch?.({ kind: "asteroids", label, wireBytes: wire.wireBytes ?? 0, residentBytes: resident, ms: this.now() - startedAt });
      });
    } else if (request.kind === "blocks" || request.kind === "marks") {
      const { year, month } = monthIndexYearMonth(request.startIndex);
      const kind = request.kind;
      label = `${kind === "marks" ? "marks " : ""}${year}-${month}+${request.count}`;
      const fetchSeries = this.fetchers.fetchSeries;
      const fetch = kind === "blocks" && fetchSeries
        ? (y: number, m: number, count: number, signal: AbortSignal) => fetchSeries(y, m, count, signal, asked)
        : this.fetchers.fetchBlocks;
      work = fetch(year, month, request.count, controller.signal).then((wire) => {
        if (controller.signal.aborted) return;
        const decoded = decodeEphemerisBlocks(wire, kind === "blocks" && fetchSeries ? asked : NO_ASTEROIDS);
        let resident = 0;
        for (const block of decoded) {
          resident += block.bytes;
          this.insertBlock(block);
        }
        this.adoptResponseKey(entry, wire.dataKey);
        this.onFetch?.({ kind, label, wireBytes: wire.wireBytes ?? 0, residentBytes: resident, ms: this.now() - startedAt });
      });
    } else if (request.kind === "eclipses") {
      const fetchEclipses = this.fetchers.fetchEclipses;
      label = `eclipses ${request.year}+${EPHEMERIS_ECLIPSE_SPAN_YEARS}`;
      work = (fetchEclipses
        ? fetchEclipses(request.year, EPHEMERIS_ECLIPSE_SPAN_YEARS, controller.signal)
        : Promise.reject(new Error("no eclipse index route"))
      ).then((wire) => {
        if (controller.signal.aborted) return;
        const span = decodeEphemerisEclipses(wire);
        this.insertEclipses(span);
        this.adoptResponseKey(entry, wire.dataKey);
        this.onFetch?.({ kind: "eclipses", label, wireBytes: wire.wireBytes ?? 0, residentBytes: span.bytes, ms: this.now() - startedAt });
      });
    } else {
      label = `stations ${request.year}`;
      work = this.fetchers.fetchStationYear(request.year, controller.signal).then((wire) => {
        if (controller.signal.aborted) return;
        const layer = decodeEphemerisStationYear(wire);
        this.insertYear(layer);
        this.adoptResponseKey(entry, wire.dataKey);
        this.onFetch?.({ kind: "stations", label, wireBytes: wire.wireBytes ?? 0, residentBytes: layer.bytes, ms: this.now() - startedAt });
      });
    }
    work
      .then(() => {
        if (controller.signal.aborted) return;
        for (const id of entry.ids) this.retry.delete(id);
        this.lastError = null;
        finish();
        this.evict();
        this.pump();
        this.notify();
      })
      .catch((error: unknown) => {
        finish();
        if (controller.signal.aborted || (error instanceof DOMException && error.name === "AbortError")) {
          this.pump();
          return;
        }
        const now = this.now();
        for (const id of entry.ids) {
          const delay = Math.min(this.retryMaxMs, (this.retry.get(id)?.delay ?? this.retryMinMs / 2) * 2);
          this.retry.set(id, { until: now + delay, delay });
        }
        this.lastError = error instanceof Error ? error.message : String(error);
        this.pump();
        this.notify();
      });
  }

  /** A response under a key the store has not seen means the daemon's data
   * moved on (or this was the very first response): follow it. */
  private adoptResponseKey(request: Pending, responseKey: string): void {
    if (!responseKey || responseKey === this.currentKey) return;
    if (request.dataKey !== NO_KEY && request.dataKey !== this.currentKey) return;
    if (this.currentKey) {
      for (const other of this.pending) if (other !== request) this.cancel(other);
    } else {
      this.rekeyUnkeyed(responseKey);
    }
    this.currentKey = responseKey;
    this.keySince = this.now();
    this.pinnedDirty = true;
    if (!this.drawKey) this.setDrawKey(responseKey);
  }

  /** Abort a request and free its slot at once (its late answer is ignored). */
  private cancel(request: Pending): void {
    request.controller.abort();
    this.pending.delete(request);
    for (const id of request.ids) this.inFlightIds.delete(id);
  }

  /** Requests sent before any key was known belong to the first key seen. */
  private rekeyUnkeyed(dataKey: string): void {
    for (const request of this.pending) {
      if (request.dataKey !== NO_KEY) continue;
      for (const id of request.ids) this.inFlightIds.delete(id);
      request.dataKey = dataKey;
      request.ids = request.ids.map((id) => dataKey + id.slice(NO_KEY.length));
      for (const id of request.ids) this.inFlightIds.add(id);
    }
  }

  /** Mark an entry most recently used: O(1). */
  private touch(id: string): void {
    const entry = this.lru.get(id);
    if (!entry) return;
    this.lru.delete(id);
    this.lru.set(id, entry);
  }

  private remember(id: string, entry: LruEntry, previousBytes: number): void {
    this.residentBytes += entry.bytes - previousBytes;
    this.lru.delete(id);
    this.lru.set(id, entry);
    this.revision += 1;
  }

  /** Curves land as the month's block (keeping marks already merged);
   * marks merge into resident curves, or are dropped when the curves have
   * gone (they are asked for again with them). */
  private insertBlock(incoming: EphemerisBlock): void {
    const id = blockId(incoming.dataKey, incoming.monthIndex);
    const existing = this.blocks.get(id);
    let block = incoming;
    if (!incoming.curves) {
      if (!existing || !incoming.marks) return;
      block = mergeEphemerisMarks(existing, incoming);
    } else if (!incoming.marks && existing?.marks) {
      block = mergeEphemerisMarks(incoming, existing);
    }
    const previous = existing?.bytes ?? 0;
    this.blocks.set(id, block);
    this.remember(id, { bytes: block.bytes, dataKey: block.dataKey, kind: "block" }, previous);
  }

  /** A month's asteroid rows into its resident block, under the key they
   * were asked for (dropped when the curves have gone: asked again with
   * them). Returns the resident bytes added. */
  private insertAsteroidRows(key: string, rows: EphemerisBlock): number {
    const id = blockId(key, rows.monthIndex);
    const existing = this.blocks.get(id);
    if (!existing) return 0;
    const block = mergeEphemerisAsteroidRows(existing, rows);
    this.blocks.set(id, block);
    this.remember(id, { bytes: block.bytes, dataKey: existing.dataKey, kind: "block" }, existing.bytes);
    return block.bytes - existing.bytes;
  }

  private insertYear(layer: EphemerisStationYear): void {
    const id = yearId(layer.dataKey, layer.year);
    const previous = this.years.get(id)?.bytes ?? 0;
    this.years.set(id, layer);
    this.remember(id, { bytes: layer.bytes, dataKey: layer.dataKey, kind: "stations" }, previous);
  }

  private insertEclipses(span: EphemerisEclipseSpan): void {
    const id = eclipseId(span.dataKey, span.year);
    const previous = this.eclipseSpans.get(id)?.bytes ?? 0;
    this.eclipseSpans.set(id, span);
    this.remember(id, { bytes: span.bytes, dataKey: span.dataKey, kind: "eclipses" }, previous);
  }

  /** After the drawn key moves on, entries of keys no view draws go to the
   * front of the LRU (evicted first). Runs once per data-key change. */
  private demoteStale(): void {
    const live: LruEntry[] = [];
    const liveIds: string[] = [];
    for (const [id, entry] of this.lru) {
      if (entry.dataKey !== this.currentKey && entry.dataKey !== this.drawKey) continue;
      this.lru.delete(id);
      liveIds.push(id);
      live.push(entry);
    }
    for (let i = 0; i < liveIds.length; i++) this.lru.set(liveIds[i], live[i]);
  }

  /** LRU by bytes with a high/low watermark: once over budget, drop the
   * least recently used entries (other keys first, see `demoteStale`) down
   * to `EVICT_LOW_WATERMARK` of it; never what a view currently needs under
   * the drawn or current key. Walks only from the cold end. */
  private evict(): void {
    if (this.residentBytes <= this.byteBudget) return;
    const target = this.byteBudget * EVICT_LOW_WATERMARK;
    const pinned = this.pinnedIds();
    let removed = false;
    for (const [id, entry] of this.lru) {
      if (this.residentBytes <= target) break;
      if (pinned.has(id)) continue;
      this.lru.delete(id);
      if (entry.kind === "stations") this.years.delete(id);
      else if (entry.kind === "eclipses") this.eclipseSpans.delete(id);
      else this.blocks.delete(id);
      this.residentBytes -= entry.bytes;
      removed = true;
    }
    if (removed) this.revision += 1;
  }
}
