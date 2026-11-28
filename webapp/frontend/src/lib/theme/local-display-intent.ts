// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ThemeState } from "../daemon/client";

/** The table/inspector display choices a surface writes optimistically
 * (Speculum font and precision, inspector text size, rectification step). */
export const LOCAL_DISPLAY_FIELDS = [
  "inspectorTextSize",
  "inspectorSpeculumPrecision",
  "tableFont",
  "rectificationStepSeconds",
] as const;

export type LocalDisplayField = (typeof LOCAL_DISPLAY_FIELDS)[number];
export type LocalDisplayChoice = Partial<Pick<ThemeState, LocalDisplayField>>;

/** Orders theme reads against local display writes.
 *
 * Every display save broadcasts `options.changed`, and that echo (or a focus
 * sync) fetches the theme while the save may still be queued behind an
 * earlier one. Such a read is older than the user's latest choice: while a
 * save is in flight its chosen fields win over any incoming theme, and a read
 * that began before a save started or settled keeps the fields on screen.
 * The save's own reply, applied last, stays the authority. */
export class LocalDisplayIntent {
  private pending: LocalDisplayChoice = {};
  private inFlight = 0;
  private epochValue = 0;

  /** Changes whenever a save starts or settles. */
  get epoch(): number {
    return this.epochValue;
  }

  begin(choice: LocalDisplayChoice): void {
    this.pending = { ...this.pending, ...pickLocalDisplay(choice) };
    this.inFlight += 1;
    this.epochValue += 1;
  }

  settle(): void {
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (this.inFlight === 0) this.pending = {};
    this.epochValue += 1;
  }

  /** `incoming` as it may be shown: pending choices always win; a read begun
   * at `readEpoch` that a save has since overtaken keeps `current`'s fields. */
  resolve(incoming: ThemeState, current: ThemeState | null, readEpoch?: number): ThemeState {
    const stale = readEpoch !== undefined && readEpoch !== this.epochValue && current !== null;
    const kept = stale ? pickLocalDisplay(current) : {};
    return { ...incoming, ...kept, ...this.pending };
  }
}

function pickLocalDisplay(source: LocalDisplayChoice): LocalDisplayChoice {
  const out: Record<string, unknown> = {};
  for (const field of LOCAL_DISPLAY_FIELDS) {
    if (source[field] !== undefined) out[field] = source[field];
  }
  return out as LocalDisplayChoice;
}
