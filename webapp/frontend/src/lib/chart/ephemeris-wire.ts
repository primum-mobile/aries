// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris wire decoder: the one place that knows the daemon's block,
// station and eclipse index field names (/api/ephemeris/blocks,
// /api/ephemeris/stations, /api/ephemeris/eclipses).
// Everything downstream (store, painter, hit test) reads the typed shapes.

import type {
  EphemerisBlocksWire,
  EphemerisEclipseKind,
  EphemerisEclipsesWire,
  EphemerisLunation,
  EphemerisOutOfBoundsMarker,
  EphemerisSignEvent,
  EphemerisStation,
  EphemerisYearStationsWire,
} from "@/lib/daemon/client";

/** One decoded calendar month: daily samples from `startJd` (00:00 UT on the
 * 1st), one Float64Array row per planet and field, plus the events whose JD
 * falls inside [startJd, startJd + days). */
export type EphemerisBlock = Readonly<{
  dataKey: string;
  year: number;
  month: number;
  /** year * 12 + month - 1: the block's position on the month axis. */
  monthIndex: number;
  startJd: number;
  days: number;
  planetIds: readonly number[];
  /** The asteroid rows the month holds (curves only: no marks, contacts or
   * crossings are derived from them). */
  asteroidIds: readonly number[];
  /** The asteroids whose rows were asked for this month, held or not (an
   * asteroid file may not cover it): the store asks only for the rest. */
  asteroidsAsked: readonly number[];
  /** planet or asteroid id -> row of `longitude` / `declination`. */
  rows: ReadonlyMap<number, { longitude: Float64Array; declination: Float64Array }>;
  signEvents: readonly EphemerisSignEvent[];
  declinationStations: readonly EphemerisStation[];
  lunations: readonly EphemerisLunation[];
  outOfBounds: readonly EphemerisOutOfBoundsMarker[];
  /** The block's calendar year declination scale (null when absent). */
  declinationScale: EphemerisDeclinationScale | null;
  /** Whether the daily series are here (a /series or full block). */
  curves: boolean;
  /** Whether the month's marks are here (a full or marks-only block); a
   * curves-only block has empty event lists until they are merged in. */
  marks: boolean;
  /** Resident size estimate for the store's byte budget. */
  bytes: number;
}>;

/** One calendar year's declination scale: the out-of-bounds limit (the
 * Sun's largest |declination|) and each zodiac sign's [lowest, highest]
 * declination at that obliquity, 0 = Aries, in the active zodiac. */
export type EphemerisDeclinationScale = Readonly<{
  limit: number;
  signRanges: readonly (readonly [number, number])[];
}>;

export type EphemerisStationYear = Readonly<{
  dataKey: string;
  year: number;
  longitude: readonly EphemerisStation[];
  bytes: number;
}>;

/** The eclipse index of `count` calendar years from 1 January `year`: the
 * daemon's eclipse lunation rows, ascending, exactly as their months' marks
 * carry them. */
export type EphemerisEclipseSpan = Readonly<{
  dataKey: string;
  year: number;
  count: number;
  lunations: readonly EphemerisLunation[];
  bytes: number;
}>;

/** Rough resident cost of one decoded event object (keys, numbers, strings). */
const EVENT_BYTES = 160;

const HOST_LITTLE_ENDIAN = new Uint8Array(new Uint16Array([1]).buffer)[0] === 1;

type Base64Decoder = (value: string) => Uint8Array;
const nativeFromBase64 = (Uint8Array as unknown as { fromBase64?: Base64Decoder }).fromBase64;

function base64Bytes(value: string): Uint8Array {
  if (nativeFromBase64) return nativeFromBase64(value);
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Base64 of little-endian Float64 values -> Float64Array (zero-copy view on
 * little-endian hosts). A short or malformed payload decodes to what it holds. */
export function decodeFloat64Base64(value: unknown): Float64Array {
  if (typeof value !== "string" || value.length === 0) return new Float64Array(0);
  const bytes = base64Bytes(value);
  const count = Math.floor(bytes.byteLength / 8);
  if (HOST_LITTLE_ENDIAN && bytes.byteOffset % 8 === 0) {
    return new Float64Array(bytes.buffer, bytes.byteOffset, count);
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const out = new Float64Array(count);
  for (let i = 0; i < count; i++) out[i] = view.getFloat64(i * 8, true);
  return out;
}

type WireRecord = Record<string, unknown>;

const num = (value: unknown, fallback = Number.NaN): number =>
  typeof value === "number" ? value : value == null ? fallback : Number(value);
const str = (value: unknown): string => (typeof value === "string" ? value : "");
const list = (value: unknown): WireRecord[] =>
  Array.isArray(value) ? (value.filter((item) => item && typeof item === "object") as WireRecord[]) : [];

function decodeStation(raw: WireRecord): EphemerisStation {
  return {
    planet: num(raw.planet),
    jd: num(raw.jd),
    value: num(raw.value),
    code: str(raw.code),
    date: str(raw.date),
  };
}

function decodeSignEvent(raw: WireRecord): EphemerisSignEvent {
  return {
    planet: num(raw.planet),
    jd: num(raw.jd),
    value: num(raw.value),
    targetSign: num(raw.targetSign),
    fromSign: num(raw.fromSign),
    toSign: num(raw.toSign),
    eventSign: num(raw.eventSign),
    retrograde: Boolean(raw.retrograde),
    date: str(raw.date),
  };
}

function decodeLunation(raw: WireRecord): EphemerisLunation {
  const eclipse = raw.eclipse === "solar" || raw.eclipse === "lunar" ? raw.eclipse : undefined;
  const eclipseLabel = str(raw.eclipseLabel);
  const eclipseKind = ECLIPSE_KINDS.find((kind) => kind === raw.eclipseKind);
  const magnitude = typeof raw.eclipseMagnitude === "number" && Number.isFinite(raw.eclipseMagnitude) ? raw.eclipseMagnitude : undefined;
  const latitude = typeof raw.moonLatitude === "number" && Number.isFinite(raw.moonLatitude) ? raw.moonLatitude : undefined;
  const sarosSeries = positiveInt(raw.sarosSeries);
  const sarosMember = positiveInt(raw.sarosMember);
  const eclipseJd = typeof raw.eclipseJd === "number" && Number.isFinite(raw.eclipseJd) ? raw.eclipseJd : undefined;
  const saros = eclipse && sarosSeries !== undefined && sarosMember !== undefined && eclipseJd !== undefined;
  const pathRetflag = eclipse === "solar" && raw.eclipsePath === true && typeof raw.eclipseRetflag === "number"
    && Number.isInteger(raw.eclipseRetflag) && eclipseJd !== undefined ? raw.eclipseRetflag : undefined;
  return {
    kind: raw.kind === "full" ? "full" : "new",
    jd: num(raw.jd),
    longitude: num(raw.longitude),
    declination: num(raw.declination),
    date: str(raw.date),
    ...(eclipse ? { eclipse } : {}),
    ...(eclipseLabel ? { eclipseLabel } : {}),
    ...(eclipse && eclipseKind ? { eclipseKind } : {}),
    ...(eclipse && magnitude !== undefined ? { eclipseMagnitude: magnitude } : {}),
    ...(eclipse && latitude !== undefined ? { moonLatitude: latitude } : {}),
    ...(saros ? { sarosSeries, sarosMember, eclipseJd } : {}),
    ...(pathRetflag !== undefined ? { eclipseJd, eclipsePathRetflag: pathRetflag } : {}),
  };
}

function positiveInt(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

const ECLIPSE_KINDS: readonly EphemerisEclipseKind[] = ["total", "annular", "hybrid", "partial", "penumbral"];

function decodeOutOfBounds(raw: WireRecord): EphemerisOutOfBoundsMarker {
  return { planet: num(raw.planet), jd: num(raw.jd), value: num(raw.value) };
}

function decodeDeclinationScale(raw: unknown): EphemerisDeclinationScale | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as WireRecord;
  const limit = num(record.limit);
  const ranges = Array.isArray(record.signRanges) ? record.signRanges : [];
  const signRanges = ranges.map((range) =>
    Array.isArray(range) ? ([num(range[0]), num(range[1])] as const) : ([Number.NaN, Number.NaN] as const),
  );
  if (!Number.isFinite(limit) || signRanges.length !== 12 || signRanges.some(([lo, hi]) => !Number.isFinite(lo) || !Number.isFinite(hi))) {
    return null;
  }
  return { limit, signRanges };
}

const finiteJd = <T extends { jd: number }>(event: T) => Number.isFinite(event.jd);

/** Rows of `ids` from body-major base64 Float64 `longitude` / `declination`. */
function decodeRows(
  rows: Map<number, { longitude: Float64Array; declination: Float64Array }>,
  ids: readonly number[],
  days: number,
  longitudeWire: unknown,
  declinationWire: unknown,
): number {
  const longitude = decodeFloat64Base64(longitudeWire);
  const declination = decodeFloat64Base64(declinationWire);
  ids.forEach((id, row) => {
    const from = row * days;
    rows.set(id, {
      longitude: longitude.subarray(Math.min(from, longitude.length), Math.min(from + days, longitude.length)),
      declination: declination.subarray(Math.min(from, declination.length), Math.min(from + days, declination.length)),
    });
  });
  return longitude.byteLength + declination.byteLength;
}

/** Decode one /api/ephemeris/blocks response into month blocks. `asked`
 * names the asteroids the request asked for (each block's asteroidsAsked). */
export function decodeEphemerisBlocks(payload: EphemerisBlocksWire, asked: readonly number[] = []): EphemerisBlock[] {
  const dataKey = str(payload.dataKey);
  const planetIds = (Array.isArray(payload.planetIds) ? payload.planetIds : []).map((id) => num(id));
  return list(payload.blocks).map((raw) => {
    const year = num(raw.year);
    const month = num(raw.month);
    const days = Math.max(0, Math.trunc(num(raw.days, 0)));
    const rows = new Map<number, { longitude: Float64Array; declination: Float64Array }>();
    const curves = typeof raw.longitude === "string";
    let seriesBytes = curves ? decodeRows(rows, planetIds, days, raw.longitude, raw.declination) : 0;
    const asteroidIds = (Array.isArray(raw.asteroidIds) ? raw.asteroidIds : []).map((id) => num(id));
    if (asteroidIds.length) {
      seriesBytes += decodeRows(rows, asteroidIds, days, raw.asteroidLongitude, raw.asteroidDeclination);
    }
    const signEvents = list(raw.signEvents).map(decodeSignEvent).filter(finiteJd);
    const declinationStations = list(raw.declinationStations).map(decodeStation).filter(finiteJd);
    const lunations = list(raw.lunations).map(decodeLunation).filter(finiteJd);
    const outOfBounds = list(raw.outOfBounds).map(decodeOutOfBounds).filter(finiteJd);
    const events = signEvents.length + declinationStations.length + lunations.length + outOfBounds.length;
    return {
      dataKey,
      year,
      month,
      monthIndex: year * 12 + month - 1,
      startJd: num(raw.startJd),
      days,
      planetIds: curves ? planetIds : [],
      asteroidIds,
      asteroidsAsked: Array.isArray(raw.asteroidIds) ? asked : [],
      rows,
      signEvents,
      declinationStations,
      lunations,
      outOfBounds,
      declinationScale: decodeDeclinationScale(raw.declinationScale),
      curves,
      marks: Array.isArray(raw.signEvents),
      bytes: seriesBytes + events * EVENT_BYTES + 256,
    };
  });
}

/** A resident curves block with a marks-only block's events merged in. */
export function mergeEphemerisMarks(curves: EphemerisBlock, marks: EphemerisBlock): EphemerisBlock {
  return {
    ...curves,
    signEvents: marks.signEvents,
    declinationStations: marks.declinationStations,
    lunations: marks.lunations,
    outOfBounds: marks.outOfBounds,
    declinationScale: marks.declinationScale ?? curves.declinationScale,
    marks: true,
    bytes: seriesBytes(curves) + markBytes(marks),
  };
}

/** A month's asteroid rows merged into its resident block (the planets'
 * curves and marks kept): the rows held after, and every id asked. */
export function mergeEphemerisAsteroidRows(block: EphemerisBlock, asteroids: EphemerisBlock): EphemerisBlock {
  const rows = new Map(block.rows);
  const asteroidIds = [...block.asteroidIds];
  for (const id of asteroids.asteroidIds) {
    const row = asteroids.rows.get(id);
    if (!row) continue;
    rows.set(id, row);
    if (!asteroidIds.includes(id)) asteroidIds.push(id);
  }
  const asteroidsAsked = [...new Set([...block.asteroidsAsked, ...asteroids.asteroidsAsked])];
  const merged = { ...block, rows, asteroidIds, asteroidsAsked };
  return { ...merged, bytes: seriesBytes(merged) + markBytes(merged) };
}

function seriesBytes(block: Pick<EphemerisBlock, "rows">): number {
  let bytes = 256;
  for (const row of block.rows.values()) bytes += row.longitude.byteLength + row.declination.byteLength;
  return bytes;
}

function markBytes(block: EphemerisBlock): number {
  const events = block.signEvents.length + block.declinationStations.length + block.lunations.length + block.outOfBounds.length;
  return events * EVENT_BYTES;
}

/** Decode one /api/ephemeris/stations?year= response. */
export function decodeEphemerisStationYear(payload: EphemerisYearStationsWire): EphemerisStationYear {
  const longitude = list(payload.longitude).map(decodeStation).filter(finiteJd);
  return {
    dataKey: str(payload.dataKey),
    year: num(payload.year),
    longitude,
    bytes: longitude.length * EVENT_BYTES + 128,
  };
}

/** Decode one /api/ephemeris/eclipses response; rows without an eclipse
 * are not index rows and are dropped. */
export function decodeEphemerisEclipses(payload: EphemerisEclipsesWire): EphemerisEclipseSpan {
  const lunations = list(payload.lunations)
    .map(decodeLunation)
    .filter((row) => Number.isFinite(row.jd) && row.eclipse !== undefined)
    .sort((a, b) => a.jd - b.jd);
  return {
    dataKey: str(payload.dataKey),
    year: num(payload.year),
    count: Math.max(1, Math.trunc(num(payload.count, 1))),
    lunations,
    bytes: lunations.length * EVENT_BYTES + 128,
  };
}
