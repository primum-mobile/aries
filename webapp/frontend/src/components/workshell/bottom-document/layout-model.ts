// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The masonry's arithmetic (no React, no DOM), so node tests can pin it
// (scripts/bottom-pane-document.test.mjs): how many tracks fit, and where
// each tile goes. The tiles' widths are CSS (`.aries-pane-doc-grid` in
// globals.css); their heights are the browser's own (placer.ts reads them
// from a ResizeObserver).

/** Tracks of `track` px that fit `width` px, `gap` apart (at least one). */
export function columnsFor(width: number, track: number, gap: number): number {
  if (!(track > 0)) return 1;
  return Math.max(1, Math.floor((width + gap) / (track + gap) + 1e-6));
}

/** Tracks a tile of natural content width `natural` px needs (its frame
 * `extra` px included), at least one and at most `n`. */
export function spanFor(natural: number, extra: number, track: number, gap: number, n: number): number {
  if (!(track > 0)) return 1;
  const need = Math.ceil((natural + extra + gap) / (track + gap) - 1e-3);
  return Math.max(1, Math.min(Math.max(1, n), need));
}

export type PackItem = { span: number; height: number };
/** A tile's place: its first track and its top in px. */
export type PackPlace = { col: number; top: number };

/** Places tiles one after another, each in the lowest free spot: a tile of
 * span 1 at the column whose stack ends highest, a wider one at the run of
 * adjacent columns whose tallest stack ends highest (leftmost on a tie), `gap`
 * px below the stacks it sits on. Plain arithmetic (tiles x columns). */
export function packLowest(items: readonly PackItem[], n: number, gap: number): PackPlace[] {
  const bottoms = new Array<number>(Math.max(1, n)).fill(0);
  return items.map(({ span, height }) => {
    const s = Math.max(1, Math.min(span, bottoms.length));
    let col = 0;
    let top = Infinity;
    for (let c = 0; c + s <= bottoms.length; c += 1) {
      let t = 0;
      for (let j = c; j < c + s; j += 1) t = Math.max(t, bottoms[j]);
      if (t < top - 1e-6) {
        top = t;
        col = c;
      }
    }
    for (let j = col; j < col + s; j += 1) bottoms[j] = top + Math.max(0, height) + gap;
    return { col, top };
  });
}

/** The packed tiles' total height (the grid's own). */
export const packedHeight = (items: readonly PackItem[], places: readonly PackPlace[]) =>
  items.reduce((most, item, i) => Math.max(most, (places[i]?.top ?? 0) + Math.max(0, item.height)), 0);
