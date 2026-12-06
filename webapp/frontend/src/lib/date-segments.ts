// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Segmented date fields: the date (and time) is one text whose numbers are
// parts (segments). A click selects a whole part, ↑/↓ step it, ←/→ move to
// the part beside it, digits fill it. The chart's moment field and the
// SegmentedDateInput share these rules.

import { daysInMonth, parseDateDisplayInput, parseIsoDateTriple, type DateConvention } from "./date-display";

export type DateSegment = "year" | "month" | "day";
export type MomentSegment = DateSegment | "hour" | "minute" | "second";

/** The [start, end) of each number in the text, left to right. */
export function momentSegmentRuns(text: string): [number, number][] {
  return [...text.matchAll(/\d+/g)].map((match) => {
    const start = match.index ?? 0;
    return [start, start + match[0].length] as [number, number];
  });
}

/** The [start, end) of the number under the caret, the block a click selects
 * (separators stay out). Same rule as momentSegmentAtCaret. */
export function momentSegmentRange(text: string, caret: number): [number, number] | null {
  const runs = momentSegmentRuns(text);
  return runs.find(([, end]) => caret <= end) ?? runs[runs.length - 1] ?? null;
}

/** The number before (-1) or after (+1) the selected one, for ←/→. */
export function adjacentMomentSegment(text: string, start: number, direction: -1 | 1): [number, number] | null {
  const runs = momentSegmentRuns(text);
  const index = runs.findIndex(([runStart]) => runStart === start);
  return index < 0 ? null : runs[index + direction] ?? null;
}

/** The date/time part under the caret in the field's display order. */
export function momentSegmentAtCaret(text: string, caret: number, convention: string | undefined): MomentSegment {
  const dateOrder: MomentSegment[] = convention === "dmy"
    ? ["day", "month", "year"]
    : convention === "mdy" ? ["month", "day", "year"] : ["year", "month", "day"];
  const order = [...dateOrder, "hour", "minute", "second"] as MomentSegment[];
  const spans = momentSegmentRuns(text).map(([, end]) => end);
  const index = spans.findIndex((end) => caret <= end);
  return order[Math.min(index < 0 ? spans.length - 1 : index, order.length - 1)] ?? "day";
}

/** Each part's range and how many digits it takes, for typing into it. */
const SEGMENT_DIGITS: Record<MomentSegment, { min: number; max: number; width: number }> = {
  year: { min: 1, max: 9999, width: 4 },
  month: { min: 1, max: 12, width: 2 },
  day: { min: 1, max: 31, width: 2 },
  hour: { min: 0, max: 23, width: 2 },
  minute: { min: 0, max: 59, width: 2 },
  second: { min: 0, max: 59, width: 2 },
};

/** A digit typed into a selected part, as native date fields take it: the
 * part fills with leading zeros ("3" → 03), a second digit joins the first
 * while the value still fits (3, 1 → 31), and the part is complete (the
 * selection moves on) once no further digit could fit (4 → 04, 31, 1981).
 * `entry` is the digits typed into this part so far. The year waits for all
 * four digits (or for leaving the part) before it moves the chart. */
export function typeMomentDigit(
  text: string,
  range: [number, number],
  entry: string,
  digit: string,
  segment: MomentSegment,
): { text: string; selection: [number, number]; entry: string; complete: boolean; send: boolean } {
  const { min, max, width } = SEGMENT_DIGITS[segment];
  let digits = entry + digit;
  if (entry && Number(digits) > max) digits = digit;
  const value = Number(digits);
  const complete = digits.length >= width || value * 10 > max;
  const part = String(value).padStart(width, "0");
  const next = text.slice(0, range[0]) + part + text.slice(range[1]);
  const own: [number, number] = [range[0], range[0] + part.length];
  const selection = complete ? adjacentMomentSegment(next, own[0], 1) ?? own : own;
  return {
    text: next,
    selection,
    entry: complete ? "" : digits,
    complete,
    send: value >= min && (segment !== "year" || complete),
  };
}

/** Typed text in a date field: the whole date it names, and whether it can
 * still become one. A bare year or year and month is valid but names no date
 * yet, so typing a full date never passes through 1 January. Invalid text
 * pauses whatever the field feeds. */
export function readDateDraft(text: string, convention: DateConvention): { iso: string | null; valid: boolean } {
  const iso = parseDateDisplayInput(text, convention);
  return { iso, valid: Boolean(iso) || Boolean(parseDateDisplayInput(text, convention, { partial: true })) };
}

/** Leaving a date field, or Enter: the date its text names (a bare year or
 * year and month as its first day). Text that names no date gives back `value`. */
export function settleDateDraft(text: string, value: string, convention: DateConvention): string {
  return parseDateDisplayInput(text, convention, { partial: true }) ?? value;
}

/** Trackpad scroll distance (CSS px) for one step of the part under the pointer. */
export const WHEEL_STEP_PX = 24;

let textMeasureContext: CanvasRenderingContext2D | null = null;

/** The character offset of the input's text under a pointer x, from its
 * computed font and alignment; only read on a wheel event or an opening click. */
export function textOffsetAtPointer(input: HTMLInputElement, text: string, clientX: number): number {
  textMeasureContext ??= document.createElement("canvas").getContext("2d");
  const context = textMeasureContext;
  if (!context) return text.length;
  const style = getComputedStyle(input);
  context.font = style.font || `${style.fontSize} ${style.fontFamily}`;
  const rect = input.getBoundingClientRect();
  const padLeft = parseFloat(style.paddingLeft) || 0;
  const padRight = parseFloat(style.paddingRight) || 0;
  const room = rect.width - padLeft - padRight;
  const width = context.measureText(text).width;
  const start = rect.left + padLeft + (style.textAlign === "center" ? (room - width) / 2 : 0);
  const x = clientX - start;
  for (let index = 1; index <= text.length; index += 1) {
    const before = context.measureText(text.slice(0, index - 1)).width;
    const after = context.measureText(text.slice(0, index)).width;
    if (x < (before + after) / 2) return index - 1;
  }
  return text.length;
}

// Proleptic Gregorian day numbers (days from 1970-01-01), as the typed date
// fields validate dates. Valid for every year, unlike Date.UTC (years 0–99).
function dayNumber(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const era = Math.floor(y / 400);
  const yoe = y - era * 400;
  const doy = Math.floor((153 * (month + (month > 2 ? -3 : 9)) + 2) / 5) + day - 1;
  const doe = yoe * 365 + Math.floor(yoe / 4) - Math.floor(yoe / 100) + doy;
  return era * 146097 + doe - 719468;
}

function dateFromDayNumber(days: number): [number, number, number] {
  const z = days + 719468;
  const era = Math.floor(z / 146097);
  const doe = z - era * 146097;
  const yoe = Math.floor((doe - Math.floor(doe / 1460) + Math.floor(doe / 36524) - Math.floor(doe / 146096)) / 365);
  const doy = doe - (365 * yoe + Math.floor(yoe / 4) - Math.floor(yoe / 100));
  const mp = Math.floor((5 * doy + 2) / 153);
  const day = doy - Math.floor((153 * mp + 2) / 5) + 1;
  const month = mp < 10 ? mp + 3 : mp - 9;
  return [yoe + era * 400 + (month <= 2 ? 1 : 0), month, day];
}

function isoFromTriple([year, month, day]: [number, number, number]): string | null {
  if (year < 1 || year > 9999) return null;
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

/** An ISO day (YYYY-MM-DD) moved by whole days, months or years. A month or
 * year step carries into the parts above it (December → January of the next
 * year) and keeps the day inside the new month (31 January → 28 February).
 * Null outside years 1–9999. */
export function stepIsoDate(iso: string, segment: DateSegment, delta: number): string | null {
  const fields = parseIsoDateTriple(iso);
  if (!fields) return null;
  const [year, month, day] = fields;
  if (segment === "day") return isoFromTriple(dateFromDayNumber(dayNumber(year, month, day) + delta));
  const total = year * 12 + (month - 1) + (segment === "year" ? delta * 12 : delta);
  const nextYear = Math.floor(total / 12);
  const nextMonth = total - nextYear * 12 + 1;
  if (nextYear < 1 || nextYear > 9999) return null;
  return isoFromTriple([nextYear, nextMonth, Math.min(day, daysInMonth(nextYear, nextMonth))]);
}

/** A From–To range moved by its own length, as calendar views page. Whole
 * months (the 1st to a month's last day) page by that many months, so a
 * month stays a month and a year a year; any other range pages by its length
 * in days. `months` is null for a day-length page. */
export function shiftIsoDateRange(
  fromDate: string,
  toDate: string,
  direction: -1 | 1,
): { fromDate: string; toDate: string; months: number | null } | null {
  const from = parseIsoDateTriple(fromDate);
  const to = parseIsoDateTriple(toDate);
  if (!from || !to || fromDate > toDate) return null;
  if (from[2] === 1 && to[2] === daysInMonth(to[0], to[1])) {
    const months = (to[0] * 12 + to[1]) - (from[0] * 12 + from[1]) + 1;
    const nextFrom = stepIsoDate(fromDate, "month", direction * months);
    const lastMonth = stepIsoDate(isoFromTriple([to[0], to[1], 1]) ?? "", "month", direction * months);
    const lastFields = lastMonth ? parseIsoDateTriple(lastMonth) : null;
    const nextTo = lastFields ? isoFromTriple([lastFields[0], lastFields[1], daysInMonth(lastFields[0], lastFields[1])]) : null;
    return nextFrom && nextTo ? { fromDate: nextFrom, toDate: nextTo, months } : null;
  }
  const span = dayNumber(...to) - dayNumber(...from) + 1;
  const nextFrom = stepIsoDate(fromDate, "day", direction * span);
  const nextTo = stepIsoDate(toDate, "day", direction * span);
  return nextFrom && nextTo ? { fromDate: nextFrom, toDate: nextTo, months: null } : null;
}
