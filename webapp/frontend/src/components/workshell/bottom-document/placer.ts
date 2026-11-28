// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The bottom-pane document's masonry placer (DOM only, no React). The tiles'
// widths are CSS: a fixed track (or, in the dev panel's stretch variant, a
// share of the grid), so a continuous resize lays nothing out inside them.
// One ResizeObserver hears the grid's width (an empty full-width probe), the
// width of one fixed track (an empty probe, so a font change is heard too)
// and each tile's rendered height. Only when the track count or a tile's
// height changes does it pack (layout-model packLowest) and write each
// tile's column, span and top as custom properties, and the grid's height,
// before the next paint. React never renders for placement.
// A tile's span is its content's: each tile holds one `[data-natural]` box
// at its content's natural width (`width: max-content`, the value its frame
// adds), observed like the heights. A natural width depends on the tile's
// rows and the text size only, never on the pane's width, so a drag measures
// nothing; a tile takes as many tracks as it needs, and one wider than every
// track keeps its natural width; the document's scroller scrolls one wider
// than the grid (`data-doc-wide`) sideways, as the Speculum, while the other
// tiles stay put.
// Observer depth: the probes sit beside the tiles, and nothing it writes
// resizes an observed box shallower than a tile (the grid and its section are
// not observed; the scroller's parent is, so a resize frame's own width
// writes are heard in the same frame), so no write leaves a notification
// undelivered.

import { columnsFor, packedHeight, packLowest, spanFor } from "./layout-model";

export type Placer = ReturnType<typeof createPlacer>;

/** How long the grid's width must hold before a new track count is taken. */
const WIDTH_REST_MS = 150;

const isTile = (el: Element): el is HTMLElement => el instanceof HTMLElement && el.dataset.docTile !== undefined;

/** Key prefix of a tile's natural content width in the remembered sizes. */
const NATURAL = "natural:";

export type PlacerListeners = {
  /** Hears each new track count. */
  onColumns?: (n: number) => void;
  /** Hears each placement that moved a tile, the grid's height or the set of tiles. */
  onPlaced?: () => void;
};

export function createPlacer({ gap, heights = new Map() }: {
  /** The gutter between tiles, across and down (px). */
  gap: number;
  /** Each tile's last rendered height by id (kept across mounts; a placeholder reserves it). */
  heights?: Map<string, number>;
}) {
  let listeners: PlacerListeners = {};
  let grid: HTMLElement | null = null;
  let widthProbe: HTMLElement | null = null;
  let probe: HTMLElement | null = null;
  let tiles: HTMLElement[] = [];
  let width = 0;
  let track = 0;
  let n = 0;
  const written = new WeakMap<HTMLElement, string>();
  /** Each observed natural-width box and its tile's id. */
  const naturalOf = new Map<HTMLElement, string>();
  let frame = 0;
  const placed = new Map<string, string>();
  /** Natural widths heard in the observer, taken on the next frame. */
  const pending = new Map<string, number>();
  let gridHeight = "";
  /** A new track count waiting for the width to rest (see below). */
  let restTimer = 0;
  /** The last placement was asked for by the grid's width changing. */
  let widthMoved = false;

  const place = (changed = false) => {
    if (!grid || !(width > 0) || !(track > 0)) return;
    const cols = columnsFor(width, track, gap);
    // A new track count from a width change re-wraps the full-width tiles
    // (Midpoints: hundreds of rows) and re-packs every tile: about 100 ms in
    // WebKit, and with narrow tracks a drag crosses a count every few frames.
    // During a drag (the width still moving) the tiles keep their tracks and
    // the new count lands once the width has rested; a first placement, or
    // one for new tiles or heights at the same width, takes it at once.
    if (n > 0 && cols !== n && widthMoved) {
      window.clearTimeout(restTimer);
      restTimer = window.setTimeout(() => { restTimer = 0; widthMoved = false; place(); }, WIDTH_REST_MS);
      return;
    }
    if (restTimer) {
      window.clearTimeout(restTimer);
      restTimer = 0;
    }
    if (cols !== n) {
      n = cols;
      grid.dataset.tracks = String(n);
      grid.style.setProperty("--pane-doc-n", String(n));
      listeners.onColumns?.(n);
    }
    const items = tiles.map((el) => {
      const id = el.dataset.docTile!;
      const natural = heights.get(`${NATURAL}${id}`);
      const box = el.querySelector<HTMLElement>("[data-natural]");
      const full = el.hasAttribute("data-full-width");
      const extra = full ? (el.hasAttribute("data-framed") ? 2 : 0) : Number(box?.dataset.natural) || 0;
      const span = full ? n : natural !== undefined
        ? spanFor(natural, extra, track, gap, n)
        : Math.min(n, Math.max(1, Number(el.dataset.span) || 1));
      // A full-width tile measures one of its equal-width blocks. If the
      // natural width needs more than the available tracks, keep that width.
      // The document scrolls sideways only if that width exceeds its grid.
      const wide = natural !== undefined && spanFor(natural, extra, track, gap, Number.MAX_SAFE_INTEGER) > n
        ? natural + extra : 0;
      return { span, height: heights.get(id) ?? 0, wide, free: wide > width + 0.5 };
    });
    const places = packLowest(items, n, gap);
    let moved = changed;
    tiles.forEach((el, i) => {
      const at = `${places[i].col}|${items[i].span}|${places[i].top}`;
      const id = el.dataset.docTile!;
      // Moved: its place differs from the last one written for its id (a new
      // element of the same tile at the same place is written, not moved).
      if (placed.get(id) !== at) moved = true;
      placed.set(id, at);
      // Its height and natural width too: in the app's document a tile is in
      // flow (sticky, so it stays put on a sideways scroll) and cancels its
      // own height with its bottom margin.
      const look = `${at}|${items[i].height}|${items[i].wide}|${items[i].free}`;
      if (written.get(el) === look) return;
      written.set(el, look);
      el.style.setProperty("--pane-doc-col", String(places[i].col));
      el.style.setProperty("--pane-doc-span", String(items[i].span));
      el.style.setProperty("--pane-doc-top", `${places[i].top}px`);
      el.style.setProperty("--pane-doc-h", `${items[i].height}px`);
      if (items[i].wide) el.style.setProperty("--pane-doc-w", `${items[i].wide}px`);
      else el.style.removeProperty("--pane-doc-w");
      el.toggleAttribute("data-doc-wide", items[i].free);
    });
    const height = `${packedHeight(items, places)}px`;
    // Against the last written value (the style serializes it rounded).
    if (gridHeight !== height) {
      gridHeight = height;
      grid.style.height = height;
      grid.style.setProperty("--pane-doc-height", height);
      moved = true;
    }
    if (moved) listeners.onPlaced?.();
  };

  const sizes = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => {
    let dirty = false;
    let later = false;
    widthMoved = false;
    for (const entry of entries) {
      const el = entry.target as HTMLElement;
      if (el === widthProbe) {
        const next = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
        if (next !== width) { width = next; dirty = true; widthMoved = true; }
      } else if (el === probe) {
        const next = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
        if (next !== track) { track = next; dirty = true; }
      } else if (el.dataset.natural !== undefined) {
        const id = naturalOf.get(el);
        const next = entry.borderBoxSize?.[0]?.inlineSize ?? entry.contentRect.width;
        if (id && next > 0 && (pending.get(id) ?? heights.get(`${NATURAL}${id}`)) !== next) { pending.set(id, next); later = true; }
      } else if (el.dataset.docTile !== undefined) {
        const next = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
        if (heights.get(el.dataset.docTile) !== next) { heights.set(el.dataset.docTile, next); dirty = true; }
      }
    }
    if (dirty) place();
    // A natural width that changed on a mounted tile (a step's wider figure)
    // moves tiles on the next frame: a span written now would resize a tile,
    // shallower than the box just heard, in this frame's observer loop.
    // Held until then, also from a placement in this callback (a tile's height heard with it).
    if (later && !frame) {
      frame = requestAnimationFrame(() => {
        frame = 0;
        for (const [id, next] of pending) heights.set(`${NATURAL}${id}`, next);
        pending.clear();
        place();
      });
    }
  });

  /** Observe each tile's natural-width box (a tile's new rows may bring a new box). */
  const watchNaturals = () => {
    const seen = new Set<HTMLElement>();
    for (const el of tiles) {
      const box = el.querySelector<HTMLElement>("[data-natural]");
      if (!box) continue;
      seen.add(box);
      if (naturalOf.has(box)) continue;
      const id = el.dataset.docTile!;
      naturalOf.set(box, id);
      // A new box (a tile's first rows, a reopen): read once in its commit,
      // so its first frame already takes its tracks.
      const width = box.getBoundingClientRect().width;
      if (width > 0) heights.set(`${NATURAL}${id}`, width);
      sizes?.observe(box, { box: "border-box" });
    }
    for (const box of [...naturalOf.keys()]) {
      if (seen.has(box)) continue;
      sizes?.unobserve(box);
      naturalOf.delete(box);
    }
  };

  return {
    /** The host's listeners (set after each commit; the placer calls them from its observer). */
    listen(next: PlacerListeners) {
      listeners = next;
    },
    /** Watch a grid, its width and track probes and its scroller (once per mount). */
    attach(nextGrid: HTMLElement, nextWidthProbe: HTMLElement, nextProbe: HTMLElement) {
      grid = nextGrid;
      widthProbe = nextWidthProbe;
      probe = nextProbe;
      // The scroller's parent: the scroller's own box changes when a wide
      // tile written here brings its sideways scroll bar (shallower than the
      // tiles: undelivered); its parent's never does.
      const scroller = grid.closest<HTMLElement>("[data-pane-scroller], [data-dl-scroller]");
      const host = scroller?.parentElement ?? scroller;
      if (host) sizes?.observe(host);
      sizes?.observe(widthProbe, { box: "border-box" });
      sizes?.observe(probe, { box: "border-box" });
    },
    detach() {
      sizes?.disconnect();
      window.clearTimeout(restTimer);
      restTimer = 0;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      pending.clear();
      grid = null;
      widthProbe = null;
      probe = null;
      tiles = [];
      naturalOf.clear();
      placed.clear();
      gridHeight = "";
    },
    /** After a commit: the grid's tiles in document order (new ones observed), then a placement. */
    sync() {
      if (!grid) return;
      const next = [...grid.children].filter(isTile);
      const same = next.length === tiles.length && next.every((el, i) => el === tiles[i]);
      if (!same) {
        for (const el of tiles) if (!next.includes(el)) sizes?.unobserve(el);
        for (const el of next) if (!tiles.includes(el)) sizes?.observe(el, { box: "border-box" });
        // A tile replaced by its own new element (its placeholder by its rows)
        // moves nothing by itself: only a new set of ids is a change of the document.
        const ids = (els: HTMLElement[]) => els.map((el) => el.dataset.docTile).join("\u0000");
        const changed = ids(next) !== ids(tiles);
        tiles = next;
        watchNaturals();
        place(changed);
        return;
      }
      watchNaturals();
      place();
    },
    /** The track count of the last placement (0 before the first). */
    columns: () => n,
  };
}
