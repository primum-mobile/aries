// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

/**
 * Windowing for a list whose rows have content-dependent heights (Events: an
 * event row plus its note row).
 *
 * The scroll position never goes through React or a store: a scroll repaints
 * nothing until the visible rows come within `margin` rows of the rendered
 * window's edge, and then re-renders once to move the window. Rows are measured
 * by one long-lived ResizeObserver that every rendered row joins through
 * `measureRef`; a measured change re-renders once per frame at most. A size
 * change above the first visible row moves `scrollTop` by exactly that change
 * inside the observer callback (before paint), so the content under the reader
 * never moves; changes below it move nothing. Rows not measured yet are
 * estimated at one fixed height for the list's life (the mean of the restored
 * heights, else `estimate`), so a measurement never resizes the spacer above
 * the window; when that spacer does change (heights forgotten at a new width),
 * the scroll position moves with it.
 *
 * Retention: heights, width and scroll position are handed to `persist` when
 * scrolling pauses and on unmount, and `initial` restores them.
 */
export type MeasuredRowWindowState = { heights: Record<string, number>; width: number; scrollTop: number };

const OVERSCAN = 16;
const MARGIN = 4;
const PERSIST_IDLE_MS = 200;

type Range = { start: number; end: number };

/** Measured event heights by id. */
class RowHeights {
  private readonly heights: Map<string, number>;
  private total = 0;
  constructor(initial: Record<string, number>) {
    this.heights = new Map(Object.entries(initial));
    for (const height of this.heights.values()) this.total += height;
  }
  get(id: string) { return this.heights.get(id); }
  set(id: string, height: number) {
    this.total += height - (this.heights.get(id) ?? 0);
    this.heights.set(id, height);
  }
  /** Keep only `ids`; the rest are re-measured when they render again. */
  retain(ids: Set<string>) {
    for (const [id, height] of this.heights) if (!ids.has(id)) { this.heights.delete(id); this.total -= height; }
  }
  /** Mean measured height (`fallback` before any row is measured). */
  average(fallback: number) { return this.heights.size ? this.total / this.heights.size : fallback; }
  snapshot() { return Object.fromEntries(this.heights); }
}

/** First row whose bottom lies below `top` (binary search over the prefix sums). */
function rowAt(table: Float64Array, count: number, top: number) {
  let low = 0;
  let high = count;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (table[mid + 1] <= top) low = mid + 1; else high = mid;
  }
  return low;
}

function visibleRange(table: Float64Array, count: number, top: number, height: number): Range {
  return { start: rowAt(table, count, top), end: Math.min(count, rowAt(table, count, top + height) + 1) };
}

export function useMeasuredRowWindow({ ids, scrollerRef, estimate, initial: initialProp, persist }: {
  ids: readonly string[];
  scrollerRef: React.RefObject<HTMLElement | null>;
  /** Fallback height before any row is measured, px. */
  estimate: number;
  initial: MeasuredRowWindowState;
  persist: (state: MeasuredRowWindowState) => void;
}) {
  // Read once: the window restores from it on mount.
  const [initial] = React.useState(initialProp);
  const [heights] = React.useState(() => new RowHeights(initial.heights));
  const [guess] = React.useState(() => heights.average(estimate));
  const widthRef = React.useRef(initial.width);
  const [version, setVersion] = React.useState(0);
  const persistRef = React.useRef(persist);
  React.useLayoutEffect(() => { persistRef.current = persist; });

  const offsets = React.useMemo(() => {
    void version; // the cache is mutable; `version` marks its change
    const result = new Float64Array(ids.length + 1);
    for (let index = 0; index < ids.length; index++) result[index + 1] = result[index] + (heights.get(ids[index]) ?? guess);
    return result;
  }, [ids, guess, version, heights]);
  const offsetsRef = React.useRef(offsets);
  const idsRef = React.useRef(ids);
  React.useLayoutEffect(() => { offsetsRef.current = offsets; idsRef.current = ids; });

  const [range, setRange] = React.useState<Range>(() => {
    const visible = visibleRange(offsets, ids.length, initial.scrollTop, 600);
    return { start: Math.max(0, visible.start - OVERSCAN), end: Math.min(ids.length, visible.end + OVERSCAN) };
  });
  const rangeRef = React.useRef(range);
  React.useLayoutEffect(() => { rangeRef.current = range; });

  /** Move the rendered window only when the visible rows near or leave its edge. */
  const sync = React.useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller || scroller.clientHeight <= 0) return; // hidden retained pane: keep the window
    const table = offsetsRef.current;
    const count = idsRef.current.length;
    const visible = visibleRange(table, count, scroller.scrollTop, scroller.clientHeight);
    const current = rangeRef.current;
    // Inside the window with `MARGIN` rows to spare (none needed at the list's ends).
    const startCovered = current.start === 0 || visible.start >= current.start + MARGIN;
    const endCovered = current.end >= count ? current.end === count : visible.end <= current.end - MARGIN;
    if (visible.start >= current.start && startCovered && endCovered) return;
    const next = { start: Math.max(0, visible.start - OVERSCAN), end: Math.min(count, visible.end + OVERSCAN) };
    if (next.start === current.start && next.end === current.end) return;
    rangeRef.current = next;
    setRange(next);
  }, [scrollerRef]);

  // Rows, their heights or the list changed: the window follows at once.
  React.useLayoutEffect(() => { sync(); }, [offsets, sync]);

  // Scroll and pane resize. Scrolling never writes React state unless the window moves.
  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    scroller.scrollTop = initial.scrollTop;
    let frame = 0;
    let idle = 0;
    const save = () => {
      idle = 0;
      persistRef.current({ heights: heights.snapshot(), width: widthRef.current, scrollTop: scroller.scrollTop });
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(() => { frame = 0; sync(); });
      window.clearTimeout(idle);
      idle = window.setTimeout(save, PERSIST_IDLE_MS);
    };
    const onResize = () => {
      const width = scroller.clientWidth;
      if (width > 0 && width !== widthRef.current) {
        // Text rewraps at a new width: forget heights of rows that are not
        // rendered (rendered rows are re-measured by the row observer).
        widthRef.current = width;
        const mounted = new Set(Array.from(scroller.querySelectorAll<HTMLElement>("[data-event-row]"), (element) => element.dataset.eventRow!));
        heights.retain(mounted);
        setVersion((value) => value + 1);
      }
      onScroll();
    };
    scroller.addEventListener("scroll", onScroll, { passive: true });
    const observer = new ResizeObserver(onResize);
    observer.observe(scroller);
    return () => {
      scroller.removeEventListener("scroll", onScroll);
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
      window.clearTimeout(idle);
      save();
    };
  }, [scrollerRef, sync, heights, initial]);

  // One observer for every rendered row; an event's height is the sum of its parts.
  const partsRef = React.useRef(new Map<string, Map<Element, number>>());
  const observerRef = React.useRef<ResizeObserver | null>(null);
  const bumpRef = React.useRef(0);
  const getObserver = React.useCallback(() => {
    if (observerRef.current) return observerRef.current;
    observerRef.current = new ResizeObserver((entries) => {
      const scroller = scrollerRef.current;
      const touched = new Set<string>();
      for (const entry of entries) {
        const element = entry.target as HTMLElement;
        const id = element.dataset.eventRow;
        const parts = id ? partsRef.current.get(id) : undefined;
        if (!id || !parts?.has(element)) continue;
        const height = entry.borderBoxSize?.[0]?.blockSize ?? element.getBoundingClientRect().height;
        if (height > 0) { parts.set(element, height); touched.add(id); }
      }
      if (!touched.size || !scroller) return;
      const table = offsetsRef.current;
      const order = idsRef.current;
      const firstVisible = rowAt(table, order.length, scroller.scrollTop);
      let shift = 0;
      let modified = false;
      for (const id of touched) {
        let height = 0;
        for (const part of partsRef.current.get(id)!.values()) height += part;
        const before = heights.get(id);
        if (before !== undefined && Math.abs(before - height) < 0.5) continue;
        const index = order.indexOf(id);
        const was = before ?? (index >= 0 ? table[index + 1] - table[index] : height);
        if (index >= 0 && index < firstVisible) shift += height - was;
        heights.set(id, height);
        modified = true;
      }
      if (!modified) return;
      if (Math.abs(shift) >= 0.5) scroller.scrollTop += shift;
      if (!bumpRef.current) bumpRef.current = requestAnimationFrame(() => { bumpRef.current = 0; setVersion((value) => value + 1); });
    });
    return observerRef.current;
  }, [heights, scrollerRef]);
  React.useEffect(() => () => {
    observerRef.current?.disconnect();
    if (bumpRef.current) cancelAnimationFrame(bumpRef.current);
  }, []);

  /** Ref for each rendered row part (`data-event-row` set); joins and leaves the one observer. */
  const measureRef = React.useCallback((element: HTMLElement | null) => {
    if (!element) return;
    const id = element.dataset.eventRow;
    if (!id) return;
    const observer = getObserver();
    let parts = partsRef.current.get(id);
    if (!parts) { parts = new Map(); partsRef.current.set(id, parts); }
    parts.set(element, 0);
    observer.observe(element);
    return () => {
      observer.unobserve(element);
      const current = partsRef.current.get(id);
      current?.delete(element);
      if (current && !current.size) partsRef.current.delete(id);
    };
  }, [getObserver]);

  const start = Math.min(range.start, ids.length);
  const end = Math.min(range.end, ids.length);
  const before = offsets[start];
  // The spacer above an unchanged window changed size (rows above it were
  // re-estimated): move the scroll position with it so the content stays put.
  const spacerRef = React.useRef({ start, before });
  React.useLayoutEffect(() => {
    const previous = spacerRef.current;
    spacerRef.current = { start, before };
    const scroller = scrollerRef.current;
    if (scroller && previous.start === start && Math.abs(before - previous.before) >= 0.5) scroller.scrollTop += before - previous.before;
  }, [start, before, scrollerRef]);

  const offsetOf = React.useCallback((index: number) => offsets[Math.max(0, Math.min(index, ids.length))] ?? 0, [offsets, ids.length]);
  return { start, end, measureRef, offsetOf, before, after: offsets[ids.length] - offsets[end] };
}
