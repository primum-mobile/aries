// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Tag colours of the Graphic Ephemeris events: one table of ten hues, handed
// out in order to the tags of a chart's events (first appearance in the
// date-ordered event list, all events, whatever is hidden), wrapping after
// ten. Lightness and chroma come from the events tune, per plate brightness.
// The flags, the timeline lane and the events section of the view controls
// all read their colours here. Deriving them from theme tokens is deferred
//.

import type { EphemerisEventMark } from "@/lib/daemon/client";
import { wcagRelativeLuminance } from "@/lib/theme/linked-palette";

export const EPHEMERIS_TAG_HUES: readonly number[] = Object.freeze([25, 150, 240, 320, 90, 200, 55, 280, 120, 350]);

/** The hidden-tags entry for events without any tag. */
export const EPHEMERIS_UNTAGGED_EVENTS = ":untagged";

export type EphemerisTagColorTune = Readonly<{ tagLightDark: number; tagLightLight: number; tagChroma: number }>;

/** Each tag's slot in the hue table, in order of first appearance. */
export function ephemerisTagSlots(marks: readonly EphemerisEventMark[]): ReadonlyMap<string, number> {
  const slots = new Map<string, number>();
  for (const mark of marks) {
    for (const tag of mark.tags) if (!slots.has(tag.id)) slots.set(tag.id, slots.size);
  }
  return slots;
}

export function ephemerisTagColor(slot: number, tune: EphemerisTagColorTune, dark: boolean): string {
  const hue = EPHEMERIS_TAG_HUES[((slot % EPHEMERIS_TAG_HUES.length) + EPHEMERIS_TAG_HUES.length) % EPHEMERIS_TAG_HUES.length];
  return `oklch(${dark ? tune.tagLightDark : tune.tagLightLight}% ${tune.tagChroma / 100} ${hue})`;
}

/** A plate is dark when its paper is (linked-palette's own rule). */
export function ephemerisPlateIsDark(paper: string): boolean {
  return wcagRelativeLuminance(paper) < 0.32;
}

/** An event shows while at least one of its tags is on; an untagged one
 * follows the untagged entry. */
export function ephemerisEventShown(mark: EphemerisEventMark, hidden: ReadonlySet<string>): boolean {
  return mark.tags.length ? mark.tags.some((tag) => !hidden.has(tag.id)) : !hidden.has(EPHEMERIS_UNTAGGED_EVENTS);
}

/** The event's tags that are on, in its own order. */
export function ephemerisShownTags(mark: EphemerisEventMark, hidden: ReadonlySet<string>): EphemerisEventMark["tags"] {
  return hidden.size ? mark.tags.filter((tag) => !hidden.has(tag.id)) : mark.tags;
}

export type EphemerisEventTagRow = Readonly<{
  /** A tag id, or EPHEMERIS_UNTAGGED_EVENTS. */
  id: string;
  /** The tag's name; empty for the untagged row (the controls label it). */
  name: string;
  /** Null for the untagged row: the plate's ink. */
  color: string | null;
}>;

/** One row per tag of the chart's events in colour order, then one for the
 * untagged events when there are any; none without events. */
export function ephemerisEventTagRows(
  marks: readonly EphemerisEventMark[],
  tune: EphemerisTagColorTune,
  dark: boolean,
): readonly EphemerisEventTagRow[] {
  const slots = ephemerisTagSlots(marks);
  const names = new Map<string, string>();
  for (const mark of marks) for (const tag of mark.tags) if (!names.has(tag.id)) names.set(tag.id, tag.name);
  const rows: EphemerisEventTagRow[] = [...slots].map(([id, slot]) => ({ id, name: names.get(id) ?? "", color: ephemerisTagColor(slot, tune, dark) }));
  if (marks.some((mark) => !mark.tags.length)) rows.push({ id: EPHEMERIS_UNTAGGED_EVENTS, name: "", color: null });
  return Object.freeze(rows);
}

/** One frame's colouring of the events: plate brightness, the hidden tags and
 * each tag's colour. */
export type EphemerisEventColoring = Readonly<{
  dark: boolean;
  hidden: ReadonlySet<string>;
  /** A tag's colour by its slot. */
  tagColor: (tagId: string) => string;
  /** The colour of the event's first shown tag; null = the plate's ink. */
  colorOf: (mark: EphemerisEventMark) => string | null;
}>;

export function createEphemerisEventColoring(
  marks: readonly EphemerisEventMark[],
  tune: EphemerisTagColorTune,
  paper: string,
  hiddenIds: readonly string[],
): EphemerisEventColoring {
  const slots = ephemerisTagSlots(marks);
  const dark = ephemerisPlateIsDark(paper);
  const hidden = new Set(hiddenIds);
  const colors = new Map<string, string>();
  const tagColor = (tagId: string) => {
    let color = colors.get(tagId);
    if (color == null) {
      color = ephemerisTagColor(slots.get(tagId) ?? 0, tune, dark);
      colors.set(tagId, color);
    }
    return color;
  };
  return Object.freeze({
    dark,
    hidden,
    tagColor,
    colorOf: (mark: EphemerisEventMark) => {
      const tag = mark.tags.find((t) => !hidden.has(t.id)) ?? mark.tags[0];
      return tag ? tagColor(tag.id) : null;
    },
  });
}

/** The colouring for these inputs, the same object while none changed (by identity). */
export class EphemerisEventColoringMemo {
  private last: { inputs: readonly unknown[]; coloring: EphemerisEventColoring } | null = null;

  get(marks: readonly EphemerisEventMark[], tune: EphemerisTagColorTune, paper: string, hiddenIds: readonly string[]): EphemerisEventColoring {
    const inputs = [marks, tune, paper, hiddenIds];
    const last = this.last;
    if (last && last.inputs.every((v, i) => v === inputs[i])) return last.coloring;
    const coloring = createEphemerisEventColoring(marks, tune, paper, hiddenIds);
    this.last = { inputs, coloring };
    return coloring;
  }
}
