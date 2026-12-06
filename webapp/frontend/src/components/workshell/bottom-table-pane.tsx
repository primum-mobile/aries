// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import type { ChartRenderSnapshot } from "@/lib/chart/types";
import { useT } from "@/lib/i18n/i18n";
import { loadBottomPaneRows } from "@/lib/table/bottom-pane-rows";
import { getCachedGenericTablePayload } from "@/lib/table/payload-cache";
import { cn } from "@/lib/utils";
import {
  BOTTOM_PANE_COLLAPSE_THRESHOLD,
  BOTTOM_PANE_FULL_THRESHOLD,
  clampBottomPaneHeight,
  useFrameLayoutStore,
} from "@/stores/frame-layout-store";
import type { WorkspaceDocument } from "@/stores/workspace-store";
import { resolveBottomPaneShown, type BottomPaneShown } from "./chart-launch-parent";
import { BottomPaneDocument } from "./bottom-document/document";
import { documentTilesFor } from "./bottom-document/document-model";
import { GenericTableView } from "./generic-table-view";
import { PaneCloseButton, PaneCornerHost } from "./pane-action-rail";

/** A press on the closed pane's edge that moves less than this (px) is a click. */
const SASH_CLICK_TRAVEL = 4;

/** The column (chart pane plus bottom pane) the sash resizes within. */
export const BOTTOM_PANE_COLUMN_CLASS = "bottom-pane-column";

/** The bottom pane for the active tab, coherent from its first frame like the
 * left sidebar: whether it is open and its height come from the persisted
 * frame layout, which hydrates synchronously before the hidden native window
 * is first shown. A table mounts only once its rows are cached, so it paints
 * with them; until then the table on screen stays (a tab switch) or, for a
 * pane restored at startup, its empty frame holds the stored height so the
 * wheel is sized above it from the start (`resolveBottomPaneShown`). */
export function useBottomPaneShown(
  target: WorkspaceDocument | null,
  tableId: string | null,
): BottomPaneShown | null {
  const targetId = target?.id ?? null;
  const rows = targetId && tableId ? { tableId, documentId: targetId, key: `${targetId}\u0000${tableId}` } : null;
  const [settledKey, setSettledKey] = React.useState<string | null>(null);
  const rowsReady = Boolean(
    rows && (settledKey === rows.key || getCachedGenericTablePayload(rows.tableId, rows.documentId)),
  );
  const rowsKey = rows?.key ?? null;
  React.useEffect(() => {
    if (!rowsKey || !targetId || !tableId || rowsReady) return;
    let live = true;
    // Settled either way: after a failed load the table shows its own error.
    void loadBottomPaneRows(tableId, targetId).then(() => { if (live) setSettledKey(rowsKey); });
    return () => { live = false; };
  }, [rowsKey, rowsReady, tableId, targetId]);
  const [shown, setShown] = React.useState<{ doc: WorkspaceDocument; tableId: string } | null>(null);
  const next = resolveBottomPaneShown(target, tableId, rowsReady, shown);
  if (!next || next.pending) {
    if (!next && shown) setShown(null);
  } else if (shown?.doc.id !== next.doc.id || shown.tableId !== next.tableId) {
    setShown({ doc: next.doc, tableId: next.tableId });
  }
  return next;
}

/** The bottom table pane, like an editor's terminal panel, under the wheel of
 * the active chart tab (the chart that steps). With `documentTiles` it is the
 * pane's document (bottom-document/document.tsx): the Speculum, then the open
 * tables as tiles, a tab rail with the pane's actions on top. Without, one
 * table with no header row of its own: its actions, export and close, sit at
 * the trailing end of the table's header row, else in its top-right corner
 * (pane-action-rail.tsx). The daemon's table catalog decides which tables
 * open here (`bottom_pane`). */
export const BottomTablePane = React.memo(function BottomTablePane({
  doc,
  tableId,
  chart,
  pending = false,
  onOpenAsteroidSettings,
  documentTiles,
}: {
  doc: WorkspaceDocument;
  tableId: string;
  chart: ChartRenderSnapshot | null;
  /** A restored pane whose first rows are loading: its frame at the stored height. */
  pending?: boolean;
  onOpenAsteroidSettings?: () => void;
  /** The document's open tiles (the saved list; tables `doc` shows
   * unavailable are left out here): the pane shows its document, headed by
   * `tableId` when that is the Speculum. */
  documentTiles?: readonly string[];
}) {
  const t = useT();
  const closePane = useFrameLayoutStore((s) => s.closeBottomPane);
  // Full screen (the Speculum's action): the pane covers the chart frame
  // below the title bar; the wheel stays mounted underneath it.
  const full = useFrameLayoutStore((s) => s.bottomPaneFull);
  const pane = React.useMemo(
    () => ({ onClose: closePane, closeLabel: t("bottomPane.close") }),
    [closePane, t],
  );
  // The tiles this chart's document shows: the open list without the tables
  // this chart shows unavailable (kept in the list). By value, so a tree
  // refresh with the same sets hands the document the same array.
  const tilesKey = documentTiles?.join("\u0000") ?? null;
  const unavailableKey = (doc.bottomPaneUnavailable ?? []).join("\u0000");
  const shownTiles = React.useMemo(
    () => (tilesKey === null ? undefined : documentTilesFor(
      tilesKey ? tilesKey.split("\u0000") : [],
      unavailableKey ? unavailableKey.split("\u0000") : [],
    )),
    [tilesKey, unavailableKey],
  );
  const titleKey = `table.${tableId}`;
  return (
    <section
      aria-label={t(titleKey)}
      data-bottom-pane={tableId}
      data-bottom-pane-document={doc.id}
      data-bottom-pane-pending={pending ? "" : undefined}
      data-bottom-pane-full={full ? "" : undefined}
      // As tall as its table, up to the cap (globals.css, `.bottom-pane-column`):
      // the dragged height or 219 px, never more than 30% of the chart area.
      className="relative flex min-h-0 shrink-0 flex-col border-t border-[color:var(--aries-titlebar-seam-rule)] bg-background"
    >
      {pending ? (
        <PaneCornerHost
          data-pane-fill=""
          className="flex-1 bg-background"
          actions={<PaneCloseButton onClose={pane.onClose} closeLabel={pane.closeLabel} />}
        />
      ) : shownTiles ? (
        <BottomPaneDocument
          key={doc.id}
          documentId={doc.id}
          parentDocumentId={doc.parentDocumentId}
          chart={chart}
          tiles={shownTiles}
          head={tableId === "positions"}
          onOpenAsteroidSettings={onOpenAsteroidSettings}
        />
      ) : (
        <GenericTableView
          key={`${doc.id}:${tableId}`}
          documentId={doc.id}
          parentDocumentId={doc.parentDocumentId}
          tableId={tableId}
          hostChart={chart?.document?.documentId === doc.id ? chart : null}
          onOpenAsteroidSettings={onOpenAsteroidSettings}
          pane={pane}
        />
      )}
    </section>
  );
});

/** The pane's three stops under a sash drag. */
type SashStop = "closed" | "docked" | "full";

/** The pane's sash, one element for the pane's three stops, so one drag runs
 * through all of them. Closed, it lies along the chart frame's bottom edge:
 * a click opens the pane at its stored height, a drag up opens it under the
 * pointer. Docked, it is the pane's top edge: a drag writes the column's
 * height cap every frame (the wheel above resizes with it), up to 30% of the
 * chart area. Pulled past half the chart area the pane fills the chart frame
 * (full screen), where the sash lies under the title bar; pulled below the
 * threshold the pane closes. The release commits the stop under the pointer;
 * only a docked release stores a height. Double-click resets the height. */
export function BottomPaneSash({ documentId, shown, onOpen }: {
  /** The chart tab the pane belongs to. */
  documentId: string;
  /** The pane is on screen. */
  shown: boolean;
  /** Open the pane on the Speculum. */
  onOpen: () => void;
}) {
  const t = useT();
  const full = useFrameLayoutStore((s) => s.bottomPaneFull) && shown;
  const dragging = useFrameLayoutStore((s) => s.bottomPaneDragging);
  const resetHeight = useFrameLayoutStore((s) => s.resetBottomPaneHeight);
  const cleanupRef = React.useRef<(() => void) | null>(null);

  React.useEffect(() => () => cleanupRef.current?.(), []);

  // The rows are cached before a drag crosses the threshold, so the pane's
  // first frame has them.
  const prepare = React.useCallback(() => {
    if (!shown) void loadBottomPaneRows("positions", documentId);
  }, [documentId, shown]);

  const onPointerDown = React.useCallback((event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const handle = event.currentTarget;
    const column = handle.closest<HTMLElement>(`.${BOTTOM_PANE_COLUMN_CLASS}`);
    if (!column) return;
    const pointerId = event.pointerId;
    const startY = event.clientY;
    const rect = column.getBoundingClientRect();
    const titlebar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--titlebar-h")) || 0;
    // Never above 30% of the chart area (globals.css caps it there too).
    const maxHeight = Math.max(0, Math.min(rect.height * 0.3, rect.height - titlebar));
    const fullAbove = rect.height * BOTTOM_PANE_FULL_THRESHOLD;
    const start = useFrameLayoutStore.getState();
    const storedHeight = start.bottomPaneHeight;
    const startStop: SashStop = !start.bottomPaneOpen ? "closed" : start.bottomPaneFull ? "full" : "docked";
    let stop = startStop;
    let draggedHeight: number | null = null;
    let travel = 0;
    const setLive = (height: number | null) => {
      if (height === null) column.style.removeProperty("--bottom-pane-height");
      else column.style.setProperty("--bottom-pane-height", `${height}px`);
    };
    /** Moves the pane to `next`; a pane closed by this drag returns to the
     * section it showed. */
    const enter = (next: SashStop) => {
      const layout = useFrameLayoutStore.getState();
      if (next === "closed") {
        if (layout.bottomPaneOpen) layout.closeBottomPane();
        return;
      }
      if (!layout.bottomPaneOpen) {
        if (startStop === "closed") onOpen();
        else layout.openBottomPane(layout.bottomPaneSection ?? "positions");
      }
      if (useFrameLayoutStore.getState().bottomPaneFull !== (next === "full")) layout.setBottomPaneFull(next === "full");
    };
    start.setBottomPaneDragging(true);
    prepare();

    const finish = () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      const layout = useFrameLayoutStore.getState();
      layout.setBottomPaneDragging(false);
      // A click on the closed pane's edge opens it at its stored height.
      if (startStop === "closed" && stop === "closed" && travel < SASH_CLICK_TRAVEL) enter("docked");
      // Closing, full screen or a click keeps the cap as it was (null: the 219 px default).
      const next = stop === "docked" && draggedHeight !== null ? draggedHeight : storedHeight;
      setLive(next);
      if (next === null) layout.resetBottomPaneHeight();
      else layout.setBottomPaneHeight(next);
    };
    const onMove = (moveEvent: PointerEvent) => {
      if (moveEvent.pointerId !== pointerId) return;
      moveEvent.preventDefault();
      travel = Math.max(travel, Math.abs(moveEvent.clientY - startY));
      const raw = rect.bottom - moveEvent.clientY;
      const next: SashStop = raw < BOTTOM_PANE_COLLAPSE_THRESHOLD ? "closed" : raw > fullAbove ? "full" : "docked";
      if (next === "docked") {
        draggedHeight = Math.min(maxHeight, clampBottomPaneHeight(raw));
        setLive(draggedHeight);
      }
      if (next !== stop) {
        stop = next;
        enter(next);
      }
    };
    const onEnd = (endEvent: PointerEvent) => {
      if (endEvent.pointerId !== pointerId) return;
      endEvent.preventDefault();
      finish();
    };
    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onEnd, { passive: false });
    window.addEventListener("pointercancel", onEnd, { passive: false });
    cleanupRef.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onEnd);
      window.removeEventListener("pointercancel", onEnd);
      try {
        handle.releasePointerCapture(pointerId);
      } catch {
        /* already released */
      }
    };
    try {
      handle.setPointerCapture(pointerId);
    } catch {
      /* synthetic events may lack a real pointer to capture */
    }
  }, [onOpen, prepare]);

  return (
    // In flow on the seam between the chart frame and the pane (the column's
    // bottom edge while the pane is closed); in full screen, under the title bar.
    <div
      data-bottom-pane-sash={!shown ? "closed" : full ? "full" : "docked"}
      className={cn("z-50 h-0 shrink-0", full ? "absolute inset-x-0 top-[var(--titlebar-h)]" : "relative")}
    >
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label={t(shown ? "bottomPane.resize" : "bottomPane.open")}
        onPointerDown={onPointerDown}
        onPointerEnter={prepare}
        onDoubleClick={shown ? resetHeight : undefined}
        className={cn(
          "absolute inset-x-0 cursor-row-resize touch-none select-none outline-none",
          "after:absolute after:inset-x-0 after:h-[var(--aries-sash-rule-size)] after:content-['']",
          shown
            ? "top-0 h-3 -translate-y-1/2 pointer-coarse:h-8 after:top-1/2 after:-translate-y-1/2"
            // Inside the chart frame, clear of the stepping bar docked 10 px above its edge.
            : "bottom-0 h-2 after:bottom-0",
          dragging
            ? "after:bg-[color:var(--aries-sash-active-color)]"
            : cn(
              shown ? "after:bg-[color:var(--aries-sash-idle-color)]" : "after:bg-transparent",
              "hover:after:bg-[color:var(--aries-sash-hover-color)]",
            ),
        )}
      />
    </div>
  );
}
