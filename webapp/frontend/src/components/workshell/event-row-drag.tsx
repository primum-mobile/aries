// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { createPortal } from "react-dom";

import { executeWorkspaceContextMenuAction } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { radixPaneOwner } from "@/lib/radix-pane-state";
import { useChartEventsStore, type SavedChartEvent } from "@/stores/chart-events-store";
import { useDaemonWorkspaceView } from "@/stores/daemon-workspace-adapter";
import {
  useEventDragGhostTuneStore,
  useEventRowDragStore,
  type EventDragGhostTune,
  type EventRowDragTarget,
} from "@/stores/event-row-drag-store";

import { eventDropOwner } from "./workspace-tab-drag";
import { DragActionLabel, DROP_TARGET_EASE, DROP_TARGET_SCALE } from "./sidebar-tab-drag-preview";

// Dragging selected Events rows onto another chart's sidebar tab, as Notes does
// it (design: event-drag-ghost round 05). The grabbed row leads: it is the row
// itself at its own size, and the point you pressed stays under the cursor. The
// other dragged rows slide from their places in the list into an even stack
// below right of it (AppKit's stack formation), and the count sits at the cursor.
// A plain drop copies; ⌘ held moves. Esc, or a drop anywhere but another
// chart's tab, sends each row back to its place.
//
// Frame budget: a pointer move writes the ghost's transform and hit-tests one
// point; React renders only when the target or copy/move changes. The list and
// the sidebar stay as they are throughout; the drop is one daemon command, and
// the lists reload in place on its events-changed broadcast.

/** The count's height (and its width with a single digit), px. */
const COUNT_SIZE_PX = 20;

/** Several events, from the cursor: the count's top-left at (countX, countY), and the stack's
 * top-left one count further on less `groupOffset`, so the count covers that corner. */
const stackCorner = (tune: EventDragGhostTune) => ({
  x: tune.countX + COUNT_SIZE_PX - tune.groupOffset,
  y: tune.countY + COUNT_SIZE_PX - tune.groupOffset,
});

/** Movement before a press becomes a drag (the HIG's about three points). */
const DRAG_START_PX = 3;
const DROP_DOC_ATTR = "data-aries-event-drop-doc";
/** The chart pane (workspace-content.tsx): dropped there, the events open as their charts. */
const DROP_CHART_ATTR = "data-aries-event-drop-chart";

type Rect = { left: number; top: number; width: number; height: number };
type DragSession = {
  pointerId: number;
  startX: number; startY: number;
  /** The latest pointer position. */
  x: number; y: number;
  started: boolean;
  /** The pressed row and where in it (0..1). */
  leader: SavedChartEvent; fx: number; fy: number;
  rows: SavedChartEvent[];
  homes: Map<string, Rect>;
  /** The grabbed row on screen; the ghost lifts off it. */
  lead: Rect;
  size: { w: number; h: number };
  target: EventRowDragTarget | null;
  targetRect: Rect | null;
  overChart: boolean;
  move: boolean;
  /** ⌥ held: a drop on the chart makes a synastry. */
  alt: boolean;
  tune: EventDragGhostTune;
};

const rectOf = (element: Element): Rect => {
  const r = element.getBoundingClientRect();
  return { left: r.left, top: r.top, width: r.width, height: r.height };
};


/** A selected list row's fill over the pane background, so the card is opaque before the ghost's own opacity. */
const CARD_STYLE: React.CSSProperties = {
  background: "linear-gradient(var(--aries-list-selected-bg), var(--aries-list-selected-bg)), var(--background)",
};
// The list's own rule colour outlines every card, so the stack reads as cards behind cards.
const CARD_CLASS = "pointer-events-none absolute inset-0 overflow-hidden rounded-[var(--morinus-row-radius)] border border-[color:var(--aries-list-rule-color)]";

export function useEventRowDrag({ documentId, selectedRows, scrollerRef, onOpenEvents, renderGhost }: {
  /** The leading card: the grabbed row drawn by the list's own row component at `width`. */
  renderGhost: (row: SavedChartEvent, width: number) => React.ReactNode;
  /** The radix whose Events pane this is. */
  documentId: string;
  /** Opens the events as their charts, in this order (a drop on the chart); with `synastry`,
   * each joins the chart on screen as a synastry partner instead. */
  onOpenEvents: (rows: SavedChartEvent[], options: { synastry: boolean }) => void;
  selectedRows: readonly SavedChartEvent[];
  scrollerRef: React.RefObject<HTMLElement | null>;
}) {
  const { documents } = useDaemonWorkspaceView();
  // Hit-testing during a drag reads the latest tree without re-rendering per move.
  const documentsRef = React.useRef(documents);
  React.useLayoutEffect(() => { documentsRef.current = documents; }, [documents]);
  const session = React.useRef<DragSession | null>(null);
  const ghostRef = React.useRef<HTMLDivElement>(null);
  const innerRef = React.useRef<HTMLDivElement>(null);
  const scaleRef = React.useRef<HTMLDivElement>(null);
  const suppressClick = React.useRef(false);
  const [phase, setPhase] = React.useState<"idle" | "drag" | "drop">("idle");
  const [shown, setShown] = React.useState<DragSession | null>(null);
  const [flash, setFlash] = React.useState<Rect | null>(null);
  const flockPending = React.useRef(false);

  /** One event keeps the pressed point under the cursor; several group below right of it, as Notes does. */
  const origin = (s: DragSession, x: number, y: number) => s.rows.length > 1
    ? { x: x + stackCorner(s.tune).x, y: y + stackCorner(s.tune).y }
    : { x: x - s.fx * s.size.w, y: y - s.fy * s.size.h };
  const place = (s: DragSession, x: number, y: number) => {
    const at = origin(s, x, y);
    if (ghostRef.current) ghostRef.current.style.transform = `translate3d(${at.x}px, ${at.y}px, 0)`;
  };
  const hit = (s: DragSession, x: number, y: number) => {
    const under = document.elementFromPoint(x, y);
    const row = under?.closest(`[${DROP_DOC_ATTR}]`);
    const rowId = row?.getAttribute(DROP_DOC_ATTR);
    const sourceOwner = radixPaneOwner(documentsRef.current.map((doc) => ({ documentId: doc.id, parentDocumentId: doc.parentDocumentId })), documentId) ?? documentId;
    const owner = rowId ? eventDropOwner(documentsRef.current, rowId, sourceOwner) : null;
    const next = owner && rowId ? { documentId: rowId, ownerDocumentId: owner } : null;
    const overChart = !next && Boolean(under?.closest(`[${DROP_CHART_ATTR}]`));
    if (next?.documentId === s.target?.documentId && overChart === s.overChart) return;
    s.target = next;
    s.targetRect = next && row ? rectOf(row) : null;
    s.overChart = overChart;
    if (scaleRef.current) scaleRef.current.style.transform = next || overChart ? `scale(${DROP_TARGET_SCALE})` : "none";
    useEventRowDragStore.getState().set({ over: next, overChart });
  };
  const setMove = (s: DragSession, move: boolean) => {
    if (move === s.move) return;
    s.move = move;
    useEventRowDragStore.getState().set({ move });
  };
  const setAlt = (s: DragSession, alt: boolean) => {
    if (alt === s.alt) return;
    s.alt = alt;
    useEventRowDragStore.getState().set({ synastry: alt });
  };
  const clearStore = () => useEventRowDragStore.getState().set({ over: null, overChart: false, synastry: false, count: 0, move: false });

  const begin = (s: DragSession, x: number, y: number) => {
    const scroller = scrollerRef.current;
    const homes = new Map<string, Rect>();
    for (const row of s.rows) {
      // The first row with the id is the event's own row; the second holds its note.
      const element = scroller?.querySelector(`[data-event-row="${CSS.escape(row.id)}"]`);
      if (element) homes.set(row.id, rectOf(element));
    }
    const lead = homes.get(s.leader.id);
    if (!lead) return false;
    s.homes = homes;
    s.lead = lead;
    // The ghost is the row itself at its own size; the pressed point stays under the pointer.
    s.size = { w: lead.width, h: lead.height };
    s.fx = (s.startX - lead.left) / lead.width;
    s.fy = (s.startY - lead.top) / lead.height;
    s.started = true;
    suppressClick.current = true;
    flockPending.current = true;
    document.body.style.userSelect = "none";
    useEventRowDragStore.getState().set({ count: s.rows.length, move: s.move, synastry: s.alt });
    setShown({ ...s });
    setPhase("drag");
    place(s, x, y);
    return true;
  };

  // Flocking, once the ghost is committed: each row behind starts at its place in the list.
  React.useLayoutEffect(() => {
    const s = session.current;
    if (phase !== "drag" || !flockPending.current || !s || !innerRef.current || !ghostRef.current) return;
    flockPending.current = false;
    place(s, s.x, s.y);
    const at = origin(s, s.x, s.y);
    // Lift: the tab starts over the row it leaves and shrinks to its own size around the cursor.
    innerRef.current.animate([
      { transform: `translate(${s.lead.left - at.x}px, ${s.lead.top - at.y}px) scale(${s.lead.width / s.size.w}, ${s.lead.height / s.size.h})` },
      { transform: "none" },
    ], { duration: s.tune.flockMs, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    for (const back of innerRef.current.querySelectorAll<HTMLElement>("[data-ghost-row]")) {
      const home = s.homes.get(back.dataset.ghostRow!);
      if (!home) continue;
      const k = Number(back.dataset.step) * s.tune.step;
      back.animate([{ transform: `translate(${home.left - at.x}px, ${home.top - at.y}px)` },
        { transform: `translate(${k}px, ${k}px)` }], { duration: s.tune.flockMs, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    }
  });

  const finish = (cancel: boolean) => {
    const s = session.current;
    session.current = null;
    document.body.style.userSelect = "";
    if (!s?.started) return;
    const inner = innerRef.current;
    const ghost = ghostRef.current;
    const into = !cancel && s.target && s.targetRect;
    const done = () => {
      setPhase("idle");
      setShown(null);
      clearStore();
      window.setTimeout(() => { suppressClick.current = false; }, 0);
    };
    if (!inner || !ghost) { done(); return; }
    setPhase("drop");
    const box = inner.getBoundingClientRect();
    const easing = "cubic-bezier(0.4, 0, 0.2, 1)";
    const duration = s.tune.dropMs;
    if (into) {
      const goal = s.targetRect!;
      const dx = goal.left + goal.width / 2 - box.left - box.width / 2;
      const dy = goal.top + goal.height / 2 - box.top - box.height / 2;
      inner.animate([{ transform: "none", opacity: 1 }, { transform: `translate(${dx}px, ${dy}px) scale(0.35)`, opacity: 0 }],
        { duration, easing, fill: "forwards" }).onfinish = done;
      setFlash(goal);
      window.setTimeout(() => setFlash(null), 420);
      const target = s.target!;
      void executeWorkspaceContextMenuAction("workspace.drop_events", {
        sourceDocumentId: documentId, eventIds: s.rows.map((row) => row.id),
        targetDocumentId: target.documentId, move: s.move,
      }).then(() => {
        useChartEventsStore.getState().invalidate([documentId, target.ownerDocumentId]);
      }).catch((error) => {
        console.error("[chart-events-drop]", error);
        useChartEventsStore.getState().patch(documentId, { error: "chartEvents.dropError" });
      });
      return;
    }
    if (!cancel && s.overChart) {
      // Dropped on the chart: the events open as their charts, the grabbed one last so it is shown.
      inner.animate([{ transform: "none", opacity: 1 }, { transform: "scale(0.35)", opacity: 0 }],
        { duration, easing, fill: "forwards" }).onfinish = done;
      onOpenEvents([...s.rows.slice(1), s.leader], { synastry: s.alt });
      return;
    }
    // Not dropped on a chart or its tab: the ghost simply goes; the rows are still in their places.
    done();
  };

  const onRowPointerDown = (event: React.PointerEvent<HTMLElement>, row: SavedChartEvent) => {
    if (event.button !== 0 || event.shiftKey || session.current || phase !== "idle") return;
    const rows = selectedRows.some((item) => item.id === row.id) ? [...selectedRows] : [row];
    // The grabbed row leads; the others follow in list order.
    const ordered = [row, ...rows.filter((item) => item.id !== row.id)];
    const s: DragSession = {
      pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, x: event.clientX, y: event.clientY, started: false,
      leader: row, fx: 0, fy: 0, rows: ordered, homes: new Map(), lead: { left: 0, top: 0, width: 0, height: 0 }, size: { w: 0, h: 0 },
      target: null, targetRect: null, overChart: false, move: event.metaKey, alt: event.altKey, tune: useEventDragGhostTuneStore.getState().tune,
    };
    session.current = s;
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== s.pointerId || session.current !== s) return;
      s.x = move.clientX; s.y = move.clientY;
      if (!s.started) {
        if (Math.hypot(move.clientX - s.startX, move.clientY - s.startY) < DRAG_START_PX) return;
        s.move = move.metaKey;
        if (!begin(s, move.clientX, move.clientY)) { cleanup(); session.current = null; return; }
      }
      place(s, move.clientX, move.clientY);
      hit(s, move.clientX, move.clientY);
      setMove(s, move.metaKey);
      setAlt(s, move.altKey);
    };
    const onKey = (key: KeyboardEvent) => {
      if (!s.started) return;
      if (key.key === "Escape") { key.preventDefault(); key.stopPropagation(); cleanup(); finish(true); return; }
      if (key.key === "Meta") setMove(s, key.type === "keydown");
      if (key.key === "Alt") setAlt(s, key.type === "keydown");
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId !== s.pointerId) return;
      cleanup();
      if (s.started) finish(false); else session.current = null;
    };
    const onCancel = () => { cleanup(); finish(true); };
    const cleanup = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
  };

  React.useEffect(() => () => { if (session.current) { session.current = null; document.body.style.userSelect = ""; clearStore(); } }, []);

  const count = useEventRowDragStore((state) => state.count);
  const layer = typeof document === "undefined" || (!shown && !flash) ? null : createPortal(
    <>
      {shown ? (
        <div ref={ghostRef} aria-hidden="true" className="pointer-events-none fixed left-0 top-0 z-[2147483000] will-change-transform"
          style={{ opacity: shown.tune.opacity }}>
          {/* Shrinks over a drop target, around the pointer (the group's corner for several). */}
          <div ref={scaleRef} style={{ transition: DROP_TARGET_EASE, transformOrigin: shown.rows.length > 1
            ? `${-stackCorner(shown.tune).x}px ${-stackCorner(shown.tune).y}px` : `${shown.fx * shown.size.w}px ${shown.fy * shown.size.h}px` }}>
          <div ref={innerRef} className="relative" style={{ width: shown.size.w, height: shown.size.h, transformOrigin: "0 0" }}>
            {shown.rows.slice(1, 1 + Math.max(0, Math.round(shown.tune.depth))).reverse().map((row, i, backs) => {
              const step = backs.length - i;
              return (
                <div key={row.id} data-ghost-row={row.id} data-step={step} className={CARD_CLASS}
                  style={{ ...CARD_STYLE, transform: `translate(${step * shown.tune.step}px, ${step * shown.tune.step}px)` }} />
              );
            })}
            <div className={CARD_CLASS} style={CARD_STYLE}>{renderGhost(shown.leader, shown.size.w)}</div>
          </div>
          </div>
          <EventDropLabel at={shown.rows.length > 1 ? { x: -stackCorner(shown.tune).x, y: -stackCorner(shown.tune).y }
            : { x: shown.fx * shown.size.w, y: shown.fy * shown.size.h }} />
          {count > 1 ? (
            // Cursor, then the count just below right of the arrow, then the stack under the count's edge.
            <span className="absolute z-10 flex items-center justify-center rounded-full bg-primary px-1.5 text-[length:var(--aries-font-size-nav)] font-semibold tabular-nums leading-none text-primary-foreground"
              style={{ height: COUNT_SIZE_PX, minWidth: COUNT_SIZE_PX,
                left: shown.tune.groupOffset - COUNT_SIZE_PX, top: shown.tune.groupOffset - COUNT_SIZE_PX }}>{count}</span>
          ) : null}
        </div>
      ) : null}
      {flash ? (
        // The chart that took the events lights up once.
        <div aria-hidden="true" className="pointer-events-none fixed z-[2147482999] rounded-[var(--morinus-row-radius)] bg-primary/25"
          ref={(element) => { element?.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease-out", fill: "forwards" }); }}
          style={{ left: flash.left, top: flash.top, width: flash.width, height: flash.height }} />
      ) : null}
    </>, document.body);

  return {
    onRowPointerDown,
    /** True right after a drag, so the row's click does not reselect. */
    consumeClick: () => suppressClick.current,
    /** Rows being dragged (dimmed in the list), or null. */
    draggingIds: phase === "idle" || !shown ? null : new Set(shown.rows.map((row) => row.id)),
    rowsDim: shown?.tune.rowsDim ?? 1,
    layer,
  };
}

/** Over the chart, the word above the cursor: the events open as transits, or (⌥) as synastries. */
function EventDropLabel({ at }: { at: { x: number; y: number } }) {
  const t = useT();
  const over = useEventRowDragStore((state) => state.overChart);
  const synastry = useEventRowDragStore((state) => state.synastry);
  return over ? <DragActionLabel label={t(synastry ? "sidebar.action.synastry" : "sidebar.transitPreview")} x={at.x} y={at.y} /> : null;
}

/** Events dragged over the chart pane: the ghost's outline is the visible cue (no frame over the
 * chart); this announces the drop for assistive technology. */
export function EventChartDropOverlay() {
  const t = useT();
  const over = useEventRowDragStore((state) => state.overChart);
  const synastry = useEventRowDragStore((state) => state.synastry);
  return <span role="status" className="sr-only">{over ? t(synastry ? "chartEvents.dropSynastry" : "chartEvents.dropOpen") : null}</span>;
}
