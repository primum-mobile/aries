// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

/*
 * The bottom pane's header rule shows only while its table is scrolled away
 * from the top. A
 * 1px sentinel at the top of the scroller's content
 * (`.aries-pane-scroll-sentinel`) is watched by one IntersectionObserver
 * rooted at the scroller: when it leaves the top edge the scroller gets
 * `data-pane-scrolled`, and CSS colours the sticky header's rule. The
 * observer calls back only when that boolean flips, so a scroll frame runs
 * no script, reads no layout and renders no React; the flip itself is a
 * border-colour repaint of the header row. The wide horizontal root margin
 * keeps a sideways scroll from counting as scrolled.
 *
 * In the bottom-pane document (bottom-document/document.tsx) the table's box
 * no longer scrolls: the document's scroller does, under its sticky tab rail.
 * The same observer is then rooted there with its top edge at the rail's
 * lower edge, and also watches the table's box: the header is stuck (the
 * flag set) while the sentinel has passed under the rail and the table is
 * still below it, so the rule leaves with the table.
 */
export function usePaneScrolledFlag(
  scrollerRef: React.RefObject<HTMLElement | null>,
  sentinelRef: React.RefObject<HTMLElement | null>,
) {
  React.useEffect(() => {
    const scroller = scrollerRef.current;
    const sentinel = sentinelRef.current;
    if (!scroller || !sentinel || typeof IntersectionObserver === "undefined") return;
    const doc = scroller.parentElement?.closest<HTMLElement>(".aries-pane-doc-scroller") ?? null;
    if (doc) {
      // The rail's fixed height: a style read, once per mount.
      const railElement = doc.querySelector<HTMLElement>("[data-doc-rail]");
      const rail = railElement ? parseFloat(getComputedStyle(railElement).height) || 0 : 0;
      let above = false;
      let shown = true;
      const observer = new IntersectionObserver(
        (entries) => {
          for (const entry of entries) {
            if (entry.target === sentinel) above = !entry.isIntersecting && entry.boundingClientRect.top < (entry.rootBounds?.top ?? 0);
            else shown = entry.isIntersecting;
          }
          scroller.toggleAttribute("data-pane-scrolled", above && shown);
        },
        { root: doc, rootMargin: `${-rail}px 100000px 0px 100000px`, threshold: 0 },
      );
      observer.observe(sentinel);
      observer.observe(scroller);
      return () => {
        observer.disconnect();
        scroller.removeAttribute("data-pane-scrolled");
      };
    }
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (entry) scroller.toggleAttribute("data-pane-scrolled", !entry.isIntersecting);
      },
      { root: scroller, rootMargin: "0px 100000px 0px 100000px", threshold: 0 },
    );
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
      scroller.removeAttribute("data-pane-scrolled");
    };
  }, [scrollerRef, sentinelRef]);
}
