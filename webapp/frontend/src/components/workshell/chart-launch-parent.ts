// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { WorkspaceDocument } from "@/stores/workspace-store";

export function isChartLaunchParent(doc: WorkspaceDocument | null): boolean {
  return (
    doc?.kind === "radix" ||
    doc?.kind === "here-now" ||
    doc?.kind === "supplementary"
  );
}

export function findChartLaunchParent(
  documents: WorkspaceDocument[],
  id: string | null,
): WorkspaceDocument | null {
  if (!id) return null;
  let current = documents.find((doc) => doc.id === id) ?? null;
  while (current) {
    if (isChartLaunchParent(current)) return current;
    if (!current.parentDocumentId) return null;
    const parentId: string = current.parentDocumentId;
    current = documents.find((doc) => doc.id === parentId) ?? null;
  }
  return null;
}

/** Whether `doc`'s surface shows the right-pane column beside it: the kinds
 * `ActiveSurfaceArea` renders inside `ChartArea` (workspace-content.tsx).
 * A right pane launched from any other tab returns to its chart first. */
export function hostsRightPanes(doc: WorkspaceDocument | null | undefined): boolean {
  switch (doc?.kind) {
    case undefined:
    case "astrocart":
    case "directions":
    case "astrolog-sphere":
    case "transit-search":
    case "table":
      return false;
    default:
      return true;
  }
}

/** Whether Primary Directions may open its PDs-in-Chart chart: only when
 * the launching chart's own wheel is on screen (or nothing is). Over the
 * Astrolabe, the Graphic Ephemeris or any other view of that chart, it
 * opens the directions list beside the view instead. */
export function primaryDirectionsMayOpenChart(
  activeDoc: WorkspaceDocument | null | undefined,
  launchParent: WorkspaceDocument,
): boolean {
  return !activeDoc || activeDoc.id === launchParent.id;
}

/** Resolve launchers whose results always belong beside the branch radix. */
export function findRadixSiblingLaunchParent(
  documents: WorkspaceDocument[],
  id: string | null,
): WorkspaceDocument | null {
  const launchParent = findChartLaunchParent(documents, id);
  if (!launchParent || launchParent.compoundKind === "composite_from_synastry") {
    return launchParent;
  }
  let current: WorkspaceDocument | null = launchParent;
  while (current) {
    if (current.kind === "radix") return current;
    if (!current.parentDocumentId) break;
    const parentId: string = current.parentDocumentId;
    current = documents.find((doc) => doc.id === parentId) ?? null;
  }
  return launchParent;
}

/** Whether the bottom pane shows `tableId` for `doc`: any chart tab (radix,
 * Here & Now, subchart), the tab whose chart steps. A PDs-in-Chart chart's
 * Speculum is its directed speculum, which keeps its right pane. */
export function bottomPaneShows(
  doc: WorkspaceDocument | null | undefined,
  tableId: string | null | undefined,
): doc is WorkspaceDocument {
  return Boolean(
    tableId && doc && isChartLaunchParent(doc) &&
    !(tableId === "positions" && doc.launcherKind === "pd_in_chart"),
  );
}

/** The table heading the bottom pane's document for `doc`: the Speculum,
 * else (a chart whose Speculum is directed and lives in the right pane) the
 * first open tile the chart offers (not in its `bottomPaneUnavailable`); null
 * when there is none, or while the open list is not yet known (`tiles` null). */
export function bottomPaneDocumentHead(
  doc: WorkspaceDocument | null | undefined,
  tiles: readonly string[] | null,
): string | null {
  // Read before the guard below narrows `doc`.
  const unavailable = doc?.bottomPaneUnavailable ?? [];
  if (bottomPaneShows(doc, "positions")) return "positions";
  return tiles?.find((tableId) => bottomPaneShows(doc, tableId) && !unavailable.includes(tableId)) ?? null;
}

/** What the bottom pane paints: a table of a chart tab, or (`pending`) its
 * empty frame at the stored height while a restored pane's first rows load. */
export type BottomPaneShown = { doc: WorkspaceDocument; tableId: string; pending: boolean };

/** The bottom pane for the active tab (`target`). Its table appears only with
 * rows (`rowsReady`); until then the table already on screen (`shown`) stays,
 * so switching tabs never blanks the pane. With nothing shown yet (a restored
 * pane at startup) the pane's frame holds its stored height, so the wheel is
 * sized above it from its first frame and only the rows fill in. */
export function resolveBottomPaneShown(
  target: WorkspaceDocument | null | undefined,
  tableId: string | null | undefined,
  rowsReady: boolean,
  shown: { doc: WorkspaceDocument; tableId: string } | null,
): BottomPaneShown | null {
  if (!bottomPaneShows(target, tableId) || !tableId) return null;
  if (rowsReady) return { doc: target, tableId, pending: false };
  if (shown) return { doc: shown.doc, tableId: shown.tableId, pending: false };
  return { doc: target, tableId, pending: true };
}

/** The natal chart a subchart tab derives from: the topmost radix or Here &
 * Now of its branch. Null for that chart itself. */
export function natalChartDocument(
  documents: readonly WorkspaceDocument[],
  doc: WorkspaceDocument | null | undefined,
): WorkspaceDocument | null {
  let natal: WorkspaceDocument | null = null;
  let current: WorkspaceDocument | null = doc ?? null;
  const seen = new Set<string>();
  while (current && !seen.has(current.id)) {
    seen.add(current.id);
    if (current.kind === "radix" || current.kind === "here-now") natal = current;
    const parentId: string | null | undefined = current.parentDocumentId;
    current = parentId ? documents.find((candidate) => candidate.id === parentId) ?? null : null;
  }
  return natal && natal.id !== doc?.id ? natal : null;
}
