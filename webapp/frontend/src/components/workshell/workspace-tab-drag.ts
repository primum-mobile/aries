// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WorkspaceDocument } from "@/stores/workspace-store";
import { radixPaneOwner } from "@/lib/radix-pane-state";

function isChartDocument(document: WorkspaceDocument): boolean {
  return document.kind === "radix" ||
    document.kind === "here-now" ||
    document.kind === "supplementary";
}

/** A chart tab dropped on the chart pane opens at its time as a transit of the chart shown there. */
export function chartTabDropsAsTransit(
  source: WorkspaceDocument | null | undefined,
  target: WorkspaceDocument | null | undefined,
): boolean {
  return Boolean(source && target && source.id !== target.id && isChartDocument(source) && isChartDocument(target));
}

export function documentPairSupportsDirectAttach(
  source: WorkspaceDocument | null | undefined,
  target: WorkspaceDocument | null | undefined,
): boolean {
  if (!source || !target) return false;
  if (target.kind === "astrocart") {
    return source.kind === "supplementary" &&
      ["transits", "secondary", "minor", "tertiary", "solar_arc"].includes(
        source.supplementaryFeatureKind ?? "",
      );
  }
  if (source.parentDocumentId !== target.parentDocumentId) return true;
  return source.parentDocumentId === null &&
    isChartDocument(source) &&
    isChartDocument(target);
}

export function savedChartEventDropEligible(
  source: WorkspaceDocument | null | undefined,
  target: WorkspaceDocument | null | undefined,
): boolean {
  if (!source || !target || source.id === target.id) return false;
  if (target.parentDocumentId !== null || !["radix", "here-now"].includes(target.kind)) return false;
  return isChartDocument(source);
}

/** Own child charts use the same recipe capture as the tab's Add event action. */
export function chartEventDropAction(
  source: WorkspaceDocument | null | undefined,
  target: WorkspaceDocument | null | undefined,
  documents: readonly WorkspaceDocument[],
): "workspace.save_event" | "workspace.copy_saved_chart_event" | null {
  if (savedChartEventDropEligible(source, target)) {
    if (source?.parentDocumentId) {
      const owner = radixPaneOwner(documents.map((doc) => ({
        documentId: doc.id, parentDocumentId: doc.parentDocumentId,
      })), source.id);
      if (!owner) return null;
      if (owner === target?.id) return "workspace.save_event";
    }
    return "workspace.copy_saved_chart_event";
  }
  return null;
}

type DropRect = Pick<DOMRect, "left" | "right" | "top" | "bottom">;

export function dragPointInside(
  origin: { x: number; y: number } | null,
  delta: { x: number; y: number },
  rect: DropRect | null,
): boolean {
  return Boolean(origin) && pointInside({ x: origin!.x + delta.x, y: origin!.y + delta.y }, rect);
}

/** The pointer itself, in client coordinates. A sidebar tab drag hit-tests drop areas with the
 * pointer as the Events row drag does: dnd-kit's drag delta also carries the sidebar's
 * auto-scroll, so origin plus delta can lie far below the pointer. */
export function pointInside(point: { x: number; y: number } | null, rect: DropRect | null): boolean {
  if (!point || !rect) return false;
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

/** A chart tab released over the chart pane: a transit of the chart shown there (plain or
 * Shift), or a synastry with it (Option). The daemon's drag conversion builds either. */
export function chartPaneDrop(
  source: WorkspaceDocument | null | undefined,
  target: WorkspaceDocument | null | undefined,
  pointer: { x: number; y: number } | null,
  chartRect: DropRect | null,
  modifier: "transit" | "synastry" | null,
): { action: "transit" | "synastry"; sourceDocumentId: string; targetDocumentId: string } | null {
  if (!source || !target || !chartTabDropsAsTransit(source, target) || !pointInside(pointer, chartRect)) return null;
  return { action: modifier === "synastry" ? "synastry" : "transit", sourceDocumentId: source.id, targetDocumentId: target.id };
}

/** The radix a sidebar row drops events on, or null for the events' own chart or a non-chart. */
export function eventDropOwner(documents: readonly WorkspaceDocument[], rowId: string, sourceOwnerId: string): string | null {
  const owner = radixPaneOwner(documents.map((doc) => ({ documentId: doc.id, parentDocumentId: doc.parentDocumentId })), rowId);
  const doc = owner ? documents.find((item) => item.id === owner) : undefined;
  if (!doc || owner === sourceOwnerId || !["radix", "here-now"].includes(doc.kind)) return null;
  return owner;
}
