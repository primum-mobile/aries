// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The titlebar title sits over the chart field: between the left navigator's
 * right edge and the right sidebar's left edge.
 * The left edge is `--sidebar-width`, which the left sash already writes live.
 * The right edge is the right sidebar's grid track, which lives on the chart
 * surface's `.right-pane-split`; this module carries that track to the title
 * row as `--titlebar-field-right`. It writes only that one element (a
 * non-inherited registered property, globals.css), so a drag restyles nothing
 * else. While the track animates open or closed, the row animates with it on
 * the same duration and easing.
 */

let row: HTMLElement | null = null;
let right = "0px";
let transitioning = false;

function apply(): void {
  if (!row) return;
  row.style.setProperty("--titlebar-field-right", right);
  row.toggleAttribute("data-right-track-transitioning", transitioning);
}

/** The titlebar's title row (a ref callback); null detaches it. */
export function attachTitlebarFieldRow(element: HTMLElement | null): void {
  row = element;
  apply();
}

/**
 * The right sidebar track as the active surface lays it out: its CSS width
 * (`min(Wpx, 50vw)`, or `0px` when closed), and whether the track is in its
 * open/close transition. Called before paint, in the frame the track changes.
 */
export function publishTitlebarRightTrack(width: string, moving = false): void {
  if (width === right && moving === transitioning) return;
  right = width;
  transitioning = moving;
  apply();
}

/** The open right track's CSS width, as the split's grid column writes it. */
export function rightTrackWidth(open: boolean, width: number): string {
  return open ? `min(${width}px, 50vw)` : "0px";
}
