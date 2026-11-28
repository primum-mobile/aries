// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// When the Astrolabe's inspector chart refetches its full snapshot. That
// snapshot feeds the Astrolabe's inspector, hover flag and chart chrome; it is
// the Astrolabe's own chart in chart time (its own cursor) and its source
// chart in primary-direction time. A chart-time key step paints the plate
// from its own navigate answer and builds no wheel, so step echoes must not
// rebuild the snapshot per step: steps wait for the step burst's completion
// edge (lib/chart/step-burst.ts), exactly like retained lists; every other
// change refreshes at once. A change of the chart above that hands the
// document its moment (the document among `rebuiltChildIds`) counts as its own.

export type ParentSessionChange = Readonly<{
  docId: string | null;
  changeReason: string;
  /** Late echo of a completed burst's final cursor (daemon-workspace-store). */
  stepEcho: boolean;
  displayDatetime?: string | null;
  /** Children the change re-derived (or handed its moment). */
  rebuiltChildIds?: readonly string[];
}>;

export type ParentSnapshotRefreshGate = Readonly<{
  sessionChange(change: ParentSessionChange): void;
  /** Call on every burst start and completion edge. */
  burstChange(active: boolean): void;
}>;

export function createParentSnapshotRefreshGate(
  documentId: string,
  refresh: () => void,
  burstActive: () => boolean,
  /** The document's cursor after each step, for the navbar's moment. */
  onStepCursor?: (displayDatetime: string | null) => void,
): ParentSnapshotRefreshGate {
  let pendingStep = false;
  let refreshedAtEdge = false;
  return {
    sessionChange(change) {
      if (change.docId !== documentId && !change.rebuiltChildIds?.includes(documentId)) return;
      if (change.changeReason !== "step") {
        refresh();
        return;
      }
      if (change.displayDatetime !== undefined) onStepCursor?.(change.displayDatetime);
      if (burstActive()) {
        pendingStep = true;
        return;
      }
      // The trailing echo of a burst already refreshed on its edge.
      if (change.stepEcho && refreshedAtEdge) {
        refreshedAtEdge = false;
        return;
      }
      refresh();
    },
    burstChange(active) {
      if (active) {
        pendingStep = false;
        refreshedAtEdge = false;
        return;
      }
      if (!pendingStep) return;
      pendingStep = false;
      refreshedAtEdge = true;
      refresh();
    },
  };
}
