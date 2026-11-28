// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The Lunar mansions tile's layout rules as plain functions (no React, no
// DOM), so node tests can pin them (scripts/bottom-pane-document.test.mjs).
// Display only: every position comes from the daemon's `manzilScale`
// (fractions of the circle in the mansion frame); nothing astrological here.

/** The three window rows (mansion before, focused, after) as 1-based mansion
 * numbers: the pointer's mansion, else the Moon's; wrapping 28 -> 1. */
export function windowMansions(focus: number | null, moon: number, count = 28): [number, number, number] {
  const at = (focus ?? moon) - 1;
  const wrap = (i: number) => ((((at + i) % count) + count) % count) + 1;
  return [wrap(-1), wrap(0), wrap(1)];
}

export type PackItem<T> = { body: T; want: number; w: number };
export type PackPlaced<T> = { body: T; x: number; lane: number };

/** Greedy lanes: each glyph in the first lane where it clears its neighbour by `gap`. */
function greedy<T>(items: PackItem<T>[], gap: number) {
  const ends: number[] = [];
  const lanes = items.map((it) => {
    let lane = ends.findIndex((end) => it.want - it.w / 2 >= end + gap);
    if (lane < 0) { lane = ends.length; ends.push(-Infinity); }
    ends[lane] = it.want + it.w / 2;
    return lane;
  });
  return { lanes, count: ends.length };
}

/** In one lane, glyphs that would overlap move apart around their mean
 * position (clusters of touching glyphs), clamped inside [0, W]. */
function spread<T>(items: PackItem<T>[], gap: number, W: number): number[] {
  type Cluster = { items: PackItem<T>[]; left: number; width: number };
  const clusters: Cluster[] = [];
  for (const it of items) {
    let c: Cluster = { items: [it], left: it.want - it.w / 2, width: it.w };
    for (;;) {
      const prev = clusters[clusters.length - 1];
      if (!prev || prev.left + prev.width + gap <= c.left) break;
      clusters.pop();
      const merged = [...prev.items, ...c.items];
      const width = merged.reduce((s, m) => s + m.w, 0) + gap * (merged.length - 1);
      // Centre the run on the mean of the glyph centres it wants.
      let offset = 0;
      let sum = 0;
      for (const m of merged) { sum += m.want - (offset + m.w / 2); offset += m.w + gap; }
      c = { items: merged, left: sum / merged.length, width };
    }
    clusters.push(c);
  }
  const out: number[] = [];
  let floor = 0;
  for (const c of clusters) {
    const left = Math.max(floor, Math.min(c.left, W - c.width));
    let x = left;
    for (const m of c.items) { out.push(x + m.w / 2); x += m.w + gap; }
    floor = left + c.width + gap;
  }
  return out;
}

/** The fewest rows (at most `max`) that keep every glyph apart; past `max`
 * rows the glyphs move sideways instead of adding height. `xOf` gives each
 * body's wanted centre, `widthOf` its glyph width. */
export function packBodies<T>(bodies: T[], xOf: (body: T) => number, widthOf: (body: T) => number, W: number, max: number, gap: number) {
  const items: PackItem<T>[] = bodies
    .map((body) => {
      const w = widthOf(body);
      return { body, w, want: Math.max(w / 2, Math.min(W - w / 2, xOf(body))) };
    })
    .sort((a, b) => a.want - b.want);
  const { lanes, count } = greedy(items, gap);
  if (count <= max) {
    return { rows: Math.max(1, count), tightened: false, placed: items.map((it, i) => ({ body: it.body, x: it.want, lane: lanes[i] })) as PackPlaced<T>[] };
  }
  const ends = Array.from({ length: max }, () => -Infinity);
  const byLane: PackItem<T>[][] = ends.map(() => []);
  for (const it of items) {
    let lane = ends.findIndex((end) => it.want - it.w / 2 >= end + gap);
    if (lane < 0) lane = ends.indexOf(Math.min(...ends));
    ends[lane] = it.want + it.w / 2;
    byLane[lane].push(it);
  }
  const placed: PackPlaced<T>[] = byLane.flatMap((lane, l) => {
    const xs = spread(lane, gap, W);
    return lane.map((it, i) => ({ body: it.body, x: xs[i], lane: l }));
  });
  return { rows: max, tightened: true, placed };
}

/** Cell edges of the 28 mansions in whole pixels across a width W. */
export const mansionEdge = (i: number, W: number, count = 28) => Math.round((i * W) / count);
