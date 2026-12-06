// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { useEventDragGhostTuneStore } from "@/stores/event-row-drag-store";

export function captureSidebarTabDragPreview(source: HTMLElement): HTMLElement {
  const copy = source.cloneNode(true) as HTMLElement;
  const originals = [source, ...source.querySelectorAll<HTMLElement | SVGElement>("*")];
  const copies = [copy, ...copy.querySelectorAll<HTMLElement | SVGElement>("*")];

  // The overlay lives outside the sidebar. Freeze its inherited styles and
  // hover state so the actual tab, including its ellipsis, travels unchanged.
  // The app defines well over a thousand custom properties, so a computed style
  // lists over two thousand entries. Walking that list for every element held up
  // the first ghost frame (WebKit: ~300 ms for a 12-element row). The list is
  // read once: the custom properties the sidebar sets differently from the page
  // go onto the copy's root and inherit into its children; every element gets
  // the standard properties by name.
  const rootStyle = window.getComputedStyle(source);
  const pageStyle = window.getComputedStyle(document.documentElement);
  const standard: string[] = [];
  for (let propertyIndex = 0; propertyIndex < rootStyle.length; propertyIndex++) {
    const property = rootStyle.item(propertyIndex);
    if (!property.startsWith("--")) {
      standard.push(property);
      continue;
    }
    const value = rootStyle.getPropertyValue(property);
    if (value !== pageStyle.getPropertyValue(property)) copy.style.setProperty(property, value);
  }
  originals.forEach((element, index) => {
    const style = index === 0 ? rootStyle : window.getComputedStyle(element);
    const target = copies[index];
    for (const property of standard) target.style.setProperty(property, style.getPropertyValue(property));
    target.style.transition = "none";
    target.style.animation = "none";
    // A copy under the pointer must never take the hit tests that find the drop target.
    target.style.pointerEvents = "none";
    target.removeAttribute("id");
    target.removeAttribute("aria-describedby");
  });

  const rect = source.getBoundingClientRect();
  copy.style.boxSizing = "border-box";
  copy.style.width = `${rect.width}px`;
  copy.style.height = `${rect.height}px`;
  return copy;
}

const GHOST_ATTR = "data-aries-sidebar-tab-ghost";
/** Over a place that takes the drop, a drag ghost eases this much smaller around the pointer,
 * as a macOS drag does over a drop target (the tab ghost here, the event ghost in event-row-drag.tsx). */
export const DROP_TARGET_SCALE = 0.7;
export const DROP_TARGET_EASE = "transform 560ms cubic-bezier(0.2, 0.8, 0.2, 1)";

/**
 * A quiet word just above the cursor saying what a drop here makes ("Transit", "Synastry"):
 * the list's muted text at the sidebar's row size, haloed in the pane background so it reads
 * over the wheel. `x`/`y` are the pointer in its positioned parent, whose top edge is the ghost's;
 * the word sits clear above both the ghost and the pointer, and does not shrink.
 */
export function DragActionLabel({ label, x, y }: { label: string; x: number; y: number }) {
  const ref = React.useRef<HTMLSpanElement>(null);
  React.useLayoutEffect(() => {
    ref.current?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 120, easing: "ease-out" });
  }, [label]);
  return (
    <span ref={ref} aria-hidden="true"
      className="pointer-events-none absolute whitespace-nowrap text-[length:var(--aries-font-size-nav)] leading-none text-[color:var(--aries-text-muted)]"
      style={{ left: x, top: Math.min(y, 0) - DRAG_LABEL_GAP_PX, transform: "translate(-50%, -100%)",
        textShadow: "0 0 3px var(--background), 0 0 6px var(--background)" }}>{label}</span>
  );
}
const DRAG_LABEL_GAP_PX = 16;

/** Dropped on the chart, a ghost unfolds over it: it grows a little past its own size around the
 * pointer and fades out, as the chart it becomes opens beneath (tab ghost and event ghost alike). */
const CHART_DROP_UNFOLD_SCALE = 1.25;
const CHART_DROP_UNFOLD_MS = 340;
const CHART_DROP_UNFOLD_EASE = "cubic-bezier(0.2, 0.8, 0.2, 1)";

/** Runs the unfold on `element` from the transform it has now (its drop-target shrink). */
export function unfoldOverChart(element: HTMLElement): Animation {
  const from = window.getComputedStyle(element).transform;
  return element.animate([
    { transform: from === "none" ? "scale(1)" : from, opacity: 1 },
    { transform: `scale(${CHART_DROP_UNFOLD_SCALE})`, opacity: 0 },
  ], { duration: CHART_DROP_UNFOLD_MS, easing: CHART_DROP_UNFOLD_EASE, fill: "forwards" });
}

/**
 * A chart tab dropped on the chart: the drag overlay goes at once, so a copy of its ghost,
 * left where it was, unfolds over the chart.
 */
export function unfoldSidebarTabGhost() {
  const ghost = document.querySelector<HTMLElement>(`[${GHOST_ATTR}]`);
  const host = ghost?.parentElement;
  if (!ghost || !host) return;
  const box = host.getBoundingClientRect();
  const frame = document.createElement("div");
  Object.assign(frame.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`,
    height: `${box.height}px`, margin: "0", zIndex: "2147483000", pointerEvents: "none" });
  frame.setAttribute("aria-hidden", "true");
  const copy = ghost.cloneNode(true) as HTMLElement;
  copy.removeAttribute(GHOST_ATTR);
  copy.style.transition = "none";
  copy.style.transform = window.getComputedStyle(ghost).transform;
  frame.appendChild(copy);
  document.body.appendChild(frame);
  unfoldOverChart(copy).onfinish = () => frame.remove();
}

/**
 * A chart dropped into an Events pane: its tab ghost goes on shrinking into the
 * top of the list, as dragged events go into a chart tab (same easing and
 * duration as the event drag ghost), so the drop lands rather than vanishes.
 */
export function landSidebarTabGhost(paneDocumentId: string) {
  const ghost = document.querySelector<HTMLElement>(`[${GHOST_ATTR}]`);
  const pane = Array.from(document.querySelectorAll<HTMLElement>("[data-aries-chart-events-drop]"))
    .find((element) => element.getAttribute("data-aries-chart-events-drop") === paneDocumentId);
  if (!ghost || !pane) return;
  const box = ghost.getBoundingClientRect();
  const list = (pane.querySelector<HTMLElement>("[data-aries-chart-events-list]") ?? pane).getBoundingClientRect();
  const copy = ghost.cloneNode(true) as HTMLElement;
  copy.removeAttribute(GHOST_ATTR);
  Object.assign(copy.style, { position: "fixed", left: `${box.left}px`, top: `${box.top}px`, width: `${box.width}px`,
    height: `${box.height}px`, margin: "0", zIndex: "2147483000", pointerEvents: "none" });
  document.body.appendChild(copy);
  const dx = list.left + list.width / 2 - box.left - box.width / 2;
  const dy = list.top + box.height / 2 - box.top - box.height / 2;
  const from = window.getComputedStyle(ghost).transform;
  copy.style.transition = "none";
  copy.animate([{ transform: from === "none" ? "none" : from, opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.35)`, opacity: 0 }],
    { duration: useEventDragGhostTuneStore.getState().tune.dropMs, easing: "cubic-bezier(0.4, 0, 0.2, 1)", fill: "forwards" })
    .onfinish = () => copy.remove();
}

/** The dragged tab; `overTarget` (over the chart pane or an Events pane, which take the drop)
 * eases it a little smaller, as a macOS drag does over a drop target. */
export function SidebarTabDragPreview({ snapshot, overTarget = false, label = null, pointer }: {
  snapshot: HTMLElement;
  overTarget?: boolean;
  /** What a drop here makes, shown above the cursor. */
  label?: string | null;
  /** The pointer within the tab, where the label sits and the shrink centres. */
  pointer: { x: number; y: number };
}) {
  const hostRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    const host = hostRef.current;
    host?.replaceChildren(snapshot);
    return () => host?.replaceChildren();
  }, [snapshot]);

  return (
    <div aria-hidden="true" inert className="pointer-events-none relative">
      <div {...{ [GHOST_ATTR]: "" }} style={{ opacity: "var(--aries-sidebar-drag-opacity)",
        transform: overTarget ? `scale(${DROP_TARGET_SCALE})` : "none", transformOrigin: `${pointer.x}px ${pointer.y}px`,
        transition: DROP_TARGET_EASE }}>
        <div ref={hostRef} />
      </div>
      {label ? <DragActionLabel label={label} x={pointer.x} y={pointer.y} /> : null}
    </div>
  );
}
