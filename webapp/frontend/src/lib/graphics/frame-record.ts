// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Gesture frame record: how a graphical
// module's continuous gestures actually pace in the native app, written into
// the speed log's ten-second summary windows (`gestureFrames` section).
//
// A module calls `begin(module, config)` when a pan, zoom, rotate or rete drag
// starts (or on each wheel/pinch event), `input(event.timeStamp)` for each
// input it acts on, `end()` on release, and `paintStart()`/`paintEnd()` around
// its paint. Wheel and pinch have no release: a gesture ends after IDLE_END_MS
// without input. While a gesture is open the recorder samples
// requestAnimationFrame itself (one loop, owned here), so it measures:
// - frame intervals between successive rAF timestamps, and missed frames
//   (interval > 1.5 × the display refresh interval: the standard rate the
//   most observed intervals match, see estimateRefreshMs);
// - input-to-presentation latency, APPROXIMATED as the input event's
//   timeStamp → the rAF timestamp of the first frame after the paint that
//   consumed it. That frame start is when the painted pixels can first be on
//   screen; it excludes compositor and scan-out time, and a paint made outside
//   a rAF callback commits one frame later than it reports;
// - the module's own paint duration. That is script time, for attribution
//   only: it is not evidence of frame pacing (the raster is not in it).
//
// Disabled (release builds without ARIES_SPEEDLOG=1) every call returns after
// one flag read; enabled, the per-frame path allocates nothing (fixed
// histograms and rings). Callers guard config-string construction with
// `frameRecord.enabled()` so a disabled build builds no strings either.

import {
  perfNow,
  registerSpeedlogSection,
  resumeSpeedlogFlush,
  speedlogEnabled,
  touchSpeedlog,
} from "@/lib/chart/perf";

/** `resize`: a sidebar drag resizing the chart workspace (sidebar-sash.tsx). */
export type FrameModule = "astrolabe" | "ephemeris" | "map" | "resize";

export const FRAME_RECORD_SCHEMA_VERSION = 1;
/** Wheel/pinch (no release) and a held-still drag end after this idle time. */
export const FRAME_IDLE_END_MS = 150;
/** A frame belongs to the gesture while input arrived this recently. */
const FRAME_BUSY_MS = 50;
const MISSED_FRAME_FACTOR = 1.5;
/** A released gesture closes once its last paint is presented, or after this many frames. */
const RELEASE_FRAMES = 3;
/** The longest a gesture without input may hold the speedlog summary back. */
const BUSY_HOLD_MAX_MS = 2_000;
const MAX_BUCKETS = 32;
const DURATION_RING = 64;
const REFRESH_RING = 256;
const REFRESH_MIN_SAMPLES = 16;
/** Standard display rates; WKWebView renders near 60 Hz by default (framework doc, Appendix B). */
const STANDARD_RATES_HZ = [48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240] as const;
const DEFAULT_REFRESH_MS = 1000 / 60;
/** Bins per histogram, plus one overflow bin: 200 ms of interval, 500 ms of latency, 100 ms of paint. */
const HISTOGRAM_BINS = 2000;
const BIN_MS = { interval: 0.1, latency: 0.25, paint: 0.05 } as const;

type Histogram = { binMs: number; counts: Uint32Array; total: number; max: number };

type Bucket = {
  module: FrameModule;
  config: string;
  gestures: number;
  interval: Histogram;
  latency: Histogram;
  paint: Histogram;
  durations: Float64Array;
};

export type FrameRecordEnv = {
  enabled(): boolean;
  now(): number;
  requestFrame(callback: (timestamp: number) => void): void;
  /** performance.timeOrigin: converts epoch-based event times (another frame's clock). */
  timeOrigin(): number;
  /** A gesture opened at `at`: the speedlog window must be open. */
  opened(at: number): void;
  /** A gesture closed: a summary held back during it may flush. */
  closed(): void;
};

export type FrameRecorder = {
  enabled(): boolean;
  begin(module: FrameModule, config: string): void;
  input(timeStamp: number): void;
  end(): void;
  /** performance.now() while a gesture is open, else 0 (no clock read). */
  paintStart(): number;
  /** The module painted; `startedAt` 0 records no duration (a paint outside this frame). */
  paintEnd(module: FrameModule, startedAt: number): void;
  /** A gesture is open: the speedlog holds its summary I/O. */
  busy(): boolean;
  /** Measurement only: the open gesture's config, or null (paint-sections.ts). */
  config(): string | null;
  /** This window's rows, or null when no gesture was recorded; resets the window. */
  drain(): FrameRecordSection | null;
};

export type FrameStats = { p50: number | null; p95: number | null; p99?: number | null; max: number | null };

export type FrameRecordRow = {
  module: FrameModule;
  config: string;
  gestures: number;
  frames: number;
  missedFrames: number;
  missedRatio: number | null;
  droppedFrames: number;
  intervalMs: FrameStats;
  latencyMs: FrameStats & { samples: number };
  paintScriptMs: FrameStats & { samples: number };
  durationMs: { total: number; p50: number | null; p95: number | null };
  /** Sparse [bin, count, …] histograms, so windows merge exactly (`binsMs` gives the widths). */
  hist: { interval: number[]; latency: number[]; paint: number[] };
};

export type FrameRecordSection = {
  schemaVersion: number;
  /** performance.timeOrigin of the page: one value per app session. */
  timeOrigin: number;
  refreshHz: number;
  refreshMs: number;
  /** Fewer than REFRESH_MIN_SAMPLES intervals, or none plausible: 60 Hz assumed. */
  refreshAssumed: boolean;
  missedFrameFactor: number;
  binsMs: typeof BIN_MS;
  /** Bin index `histogramBins` is the overflow bin (values beyond the range). */
  histogramBins: number;
  rows: FrameRecordRow[];
};

function histogram(binMs: number): Histogram {
  return { binMs, counts: new Uint32Array(HISTOGRAM_BINS + 1), total: 0, max: 0 };
}

function addSample(h: Histogram, value: number): void {
  const bin = Math.min(HISTOGRAM_BINS, Math.floor(value / h.binMs));
  h.counts[bin] += 1;
  h.total += 1;
  if (value > h.max) h.max = value;
}

function resetHistogram(h: Histogram): void {
  h.counts.fill(0);
  h.total = 0;
  h.max = 0;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/** Nearest-rank percentile; a bin reports its upper edge, never above the observed
 * max, and the overflow bin reports the max. */
function histogramPercentile(h: Histogram, fraction: number): number | null {
  if (h.total === 0) return null;
  const rank = Math.max(1, Math.ceil(h.total * fraction));
  let seen = 0;
  for (let bin = 0; bin < HISTOGRAM_BINS; bin += 1) {
    seen += h.counts[bin];
    if (seen >= rank) return round2(Math.min((bin + 1) * h.binMs, h.max));
  }
  return round2(h.max);
}

function sparse(h: Histogram): number[] {
  const out: number[] = [];
  for (let bin = 0; bin < h.counts.length; bin += 1) {
    if (h.counts[bin] > 0) out.push(bin, h.counts[bin]);
  }
  return out;
}

function sortedPercentile(sorted: readonly number[], fraction: number): number | null {
  if (sorted.length === 0) return null;
  return sorted[Math.max(0, Math.min(sorted.length - 1, Math.ceil(sorted.length * fraction) - 1))];
}

/** An interval this close to a standard period votes for that rate. */
const REFRESH_MATCH = 0.1;

/** The display refresh interval from recent frame intervals: the standard rate whose
 * period the most intervals match. Missed frames (two or more periods) match no rate,
 * and WebKit's early catch-up frame after a late one stays a minority, so neither
 * moves the estimate; with no rate matched, 60 Hz is assumed. */
export function estimateRefreshMs(intervals: ArrayLike<number>, count: number): { ms: number; assumed: boolean } {
  if (count < REFRESH_MIN_SAMPLES) return { ms: DEFAULT_REFRESH_MS, assumed: true };
  let best = DEFAULT_REFRESH_MS;
  let bestVotes = 0;
  for (const hz of STANDARD_RATES_HZ) {
    const period = 1000 / hz;
    let votes = 0;
    for (let index = 0; index < count; index += 1) {
      if (Math.abs(intervals[index] - period) <= period * REFRESH_MATCH) votes += 1;
    }
    if (votes > bestVotes) {
      best = period;
      bestVotes = votes;
    }
  }
  return bestVotes > 0 ? { ms: best, assumed: false } : { ms: DEFAULT_REFRESH_MS, assumed: true };
}

export function createFrameRecorder(env: FrameRecordEnv): FrameRecorder {
  const buckets = new Map<string, Bucket>();
  const refreshRing = new Float64Array(REFRESH_RING);
  let refreshCount = 0;
  let refreshNext = 0;

  let armedModule: FrameModule | null = null;
  let armedConfig = "";
  let released = false;
  let releaseFrames = 0;
  let bucket: Bucket | null = null;
  let openedAt = 0;
  let lastInputAt = 0;
  let lastBusyTs = 0;
  let lastTickTs = 0;
  let paintedSinceTick = false;
  let pendingInputTs = Number.NaN;
  let consumedInputTs = Number.NaN;
  let consumedAt = 0;
  let looping = false;

  const bucketFor = (module: FrameModule, config: string): Bucket => {
    const key = `${module}\u0000${config}`;
    const existing = buckets.get(key);
    if (existing) return existing;
    const overflow = buckets.size >= MAX_BUCKETS;
    const overflowKey = `${module}\u0000other`;
    const overflowBucket = overflow ? buckets.get(overflowKey) : undefined;
    if (overflowBucket) return overflowBucket;
    const created: Bucket = {
      module,
      config: overflow ? "other" : config,
      gestures: 0,
      interval: histogram(BIN_MS.interval),
      latency: histogram(BIN_MS.latency),
      paint: histogram(BIN_MS.paint),
      durations: new Float64Array(DURATION_RING),
    };
    buckets.set(overflow ? overflowKey : key, created);
    return created;
  };

  const tick = (timestamp: number): void => {
    looping = false;
    const open = bucket;
    if (!open) return;
    const now = env.now();
    const previous = lastTickTs;
    lastTickTs = timestamp;
    if (previous > 0 && timestamp > previous) {
      const interval = timestamp - previous;
      refreshRing[refreshNext] = interval;
      refreshNext = (refreshNext + 1) % REFRESH_RING;
      if (refreshCount < REFRESH_RING) refreshCount += 1;
      if (now - lastInputAt <= FRAME_BUSY_MS || paintedSinceTick) {
        addSample(open.interval, interval);
        lastBusyTs = timestamp;
      }
    }
    paintedSinceTick = false;
    if (!Number.isNaN(consumedInputTs) && timestamp > consumedAt) {
      const latency = timestamp - consumedInputTs;
      if (latency >= 0) addSample(open.latency, latency);
      consumedInputTs = Number.NaN;
    }
    if (released) releaseFrames += 1;
    const settled = Number.isNaN(pendingInputTs) && Number.isNaN(consumedInputTs);
    if (now - lastInputAt > FRAME_IDLE_END_MS || (released && (settled || releaseFrames >= RELEASE_FRAMES))) {
      close();
      return;
    }
    looping = true;
    env.requestFrame(tick);
  };

  const open = (module: FrameModule, now: number): void => {
    bucket = bucketFor(module, armedConfig);
    openedAt = now;
    lastBusyTs = 0;
    lastTickTs = 0;
    paintedSinceTick = false;
    pendingInputTs = Number.NaN;
    consumedInputTs = Number.NaN;
    releaseFrames = 0;
    env.opened(now);
    if (!looping) {
      looping = true;
      env.requestFrame(tick);
    }
  };

  const close = (): void => {
    const closing = bucket;
    if (!closing) return;
    closing.durations[closing.gestures % DURATION_RING] = Math.max(lastInputAt, lastBusyTs) - openedAt;
    closing.gestures += 1;
    bucket = null;
    pendingInputTs = Number.NaN;
    consumedInputTs = Number.NaN;
    if (released) {
      armedModule = null;
      released = false;
    }
    env.closed();
  };

  const rowOf = (b: Bucket, refreshMs: number): FrameRecordRow => {
    const threshold = refreshMs * MISSED_FRAME_FACTOR;
    let missedFrames = 0;
    let droppedFrames = 0;
    for (let bin = 0; bin < b.interval.counts.length; bin += 1) {
      const count = b.interval.counts[bin];
      if (count === 0) continue;
      const centre = bin === HISTOGRAM_BINS ? b.interval.max : (bin + 0.5) * b.interval.binMs;
      if (centre <= threshold) continue;
      missedFrames += count;
      droppedFrames += count * Math.max(1, Math.round(centre / refreshMs) - 1);
    }
    const stored = Math.min(b.gestures, DURATION_RING);
    const durations = Array.from(b.durations.subarray(0, stored)).sort((a, z) => a - z);
    const frames = b.interval.total;
    return {
      module: b.module,
      config: b.config,
      gestures: b.gestures,
      frames,
      missedFrames,
      missedRatio: frames > 0 ? round2(missedFrames / frames) : null,
      droppedFrames,
      intervalMs: {
        p50: histogramPercentile(b.interval, 0.5),
        p95: histogramPercentile(b.interval, 0.95),
        p99: histogramPercentile(b.interval, 0.99),
        max: frames > 0 ? round2(b.interval.max) : null,
      },
      latencyMs: {
        samples: b.latency.total,
        p50: histogramPercentile(b.latency, 0.5),
        p95: histogramPercentile(b.latency, 0.95),
        max: b.latency.total > 0 ? round2(b.latency.max) : null,
      },
      paintScriptMs: {
        samples: b.paint.total,
        p50: histogramPercentile(b.paint, 0.5),
        p95: histogramPercentile(b.paint, 0.95),
        max: b.paint.total > 0 ? round2(b.paint.max) : null,
      },
      durationMs: {
        total: round2(durations.reduce((sum, value) => sum + value, 0)),
        p50: sortedPercentile(durations, 0.5),
        p95: sortedPercentile(durations, 0.95),
      },
      hist: { interval: sparse(b.interval), latency: sparse(b.latency), paint: sparse(b.paint) },
    };
  };

  const recorder: FrameRecorder = {
    enabled: () => env.enabled(),
    begin(module, config) {
      if (!env.enabled()) return;
      if (armedModule === module && armedConfig === config && !released) return;
      close();
      armedModule = module;
      armedConfig = config;
      released = false;
    },
    input(timeStamp) {
      if (armedModule === null || released || !env.enabled()) return;
      const now = env.now();
      if (!bucket) open(armedModule, now);
      lastInputAt = now;
      // Another frame's event (the map iframe) arrives on the epoch clock.
      const at = timeStamp > 1e12 ? timeStamp - env.timeOrigin() : timeStamp;
      if (Number.isNaN(pendingInputTs) && at > 0 && Number.isFinite(at)) pendingInputTs = at;
    },
    end() {
      if (armedModule === null || !env.enabled()) return;
      if (bucket) {
        released = true;
        return;
      }
      armedModule = null;
    },
    paintStart() {
      return bucket ? env.now() : 0;
    },
    paintEnd(module, startedAt) {
      const open = bucket;
      if (!open || module !== armedModule) return;
      const now = env.now();
      if (startedAt > 0) addSample(open.paint, now - startedAt);
      paintedSinceTick = true;
      if (!Number.isNaN(pendingInputTs)) {
        if (Number.isNaN(consumedInputTs)) {
          consumedInputTs = pendingInputTs;
          consumedAt = now;
        }
        pendingInputTs = Number.NaN;
      }
    },
    // A stalled frame clock (hidden page) cannot hold the summary forever.
    busy: () => bucket !== null && env.now() - lastInputAt < BUSY_HOLD_MAX_MS,
    config: () => bucket?.config ?? null,
    drain() {
      const refresh = estimateRefreshMs(refreshRing, refreshCount);
      const rows: FrameRecordRow[] = [];
      for (const [key, b] of buckets) {
        if (b.gestures === 0 && b.interval.total === 0) {
          if (b !== bucket) buckets.delete(key);
          continue;
        }
        rows.push(rowOf(b, refresh.ms));
        b.gestures = 0;
        resetHistogram(b.interval);
        resetHistogram(b.latency);
        resetHistogram(b.paint);
      }
      if (rows.length === 0) return null;
      return {
        schemaVersion: FRAME_RECORD_SCHEMA_VERSION,
        timeOrigin: Math.round(env.timeOrigin()),
        refreshHz: round2(1000 / refresh.ms),
        refreshMs: round2(refresh.ms),
        refreshAssumed: refresh.assumed,
        missedFrameFactor: MISSED_FRAME_FACTOR,
        binsMs: BIN_MS,
        histogramBins: HISTOGRAM_BINS,
        rows,
      };
    },
  };
  return recorder;
}

let sectionRegistered = false;

/** The app's recorder, reporting into the speed log. */
export const frameRecord: FrameRecorder = createFrameRecorder({
  enabled: speedlogEnabled,
  now: perfNow,
  requestFrame: (callback) => {
    window.requestAnimationFrame(callback);
  },
  timeOrigin: () => (typeof performance !== "undefined" ? performance.timeOrigin : 0),
  opened(at) {
    if (!sectionRegistered) {
      sectionRegistered = true;
      registerSpeedlogSection("gestureFrames", frameRecord);
    }
    touchSpeedlog(at);
  },
  closed: resumeSpeedlogFlush,
});

// --- Config signatures: short, stable, and they separate heavy views from
// ordinary ones. Build them only when `frameRecord.enabled()`.

/** A zoom factor as the nearest power of two, at least 1: "z1", "z2", "z4"… */
export function zoomBucket(k: number): string {
  if (!Number.isFinite(k) || k <= 1) return "z1";
  // Lower bound of the power-of-two band: z8 covers 8x up to (not including) 16x.
  return `z${2 ** Math.min(6, Math.floor(Math.log2(k)))}`;
}

export function astrolabeFrameConfig(
  kind: "pan" | "rete" | "zoom" | "key",
  projection: string,
  k: number,
  toggles: { atmospheric: boolean; earthInFront: boolean; terms: boolean; decans: boolean },
  city: boolean,
): string {
  return [
    kind,
    projection === "miller" ? "miller" : projection === "polarEquidistant" ? "polar" : "stereo",
    zoomBucket(k),
    toggles.atmospheric ? "atm" : "flat",
    toggles.earthInFront ? "front" : "",
    toggles.terms ? "terms" : "",
    toggles.decans ? "decans" : "",
    city ? "city" : "",
  ].filter(Boolean).join(" ");
}

/** Visible span as a coarse label: 1m, 3m, 6m, 1y, 3y, 10y. */
export function ephemerisFrameConfig(kind: "pan" | "zoom", mode: string, spanDays: number): string {
  const span = spanDays <= 45 ? "1m" : spanDays <= 135 ? "3m" : spanDays <= 270 ? "6m"
    : spanDays <= 548 ? "1y" : spanDays <= 1461 ? "3y" : "10y";
  return `${kind} ${mode === "declination" ? "dec" : "lon"} ${span}`;
}

/** The map iframe's bridge message ({type: "frame-record"}): its gesture, on the host's recorder. */
export function relayMapFrameRecord(message: { type?: unknown; op?: unknown; config?: unknown; at?: unknown }): void {
  if (!frameRecord.enabled()) return;
  if (typeof message.config === "string") frameRecord.begin("map", message.config);
  if (message.op === "input" && typeof message.at === "number") frameRecord.input(message.at);
  else if (message.op === "paint") frameRecord.paintEnd("map", 0);
  else if (message.op === "end") frameRecord.end();
}
