// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { radixPaneOwner } from "@/lib/radix-pane-state";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { useWorkspaceStore, type WorkspaceDocument } from "@/stores/workspace-store";

import { handleChartEventsMenuAction } from "./chart-events-actions";
import { hostsRightPanes } from "./chart-launch-parent";

/** The chart whose Events the active tab shows, and whether they are on screen. */
export function chartEventsPaneState(activeDoc: WorkspaceDocument | null, launchParent: WorkspaceDocument | null) {
  const owner = launchParent ? radixPaneOwner(useDaemonWorkspaceStore.getState().documents, activeDoc?.id ?? null) : null;
  const active = hostsRightPanes(activeDoc) && Boolean(owner && useWorkspaceStore.getState().chartEventsPane?.documentId === owner);
  return { owner, active };
}

/** The title bar Events button and Shift+E: opens the chart's Events beside the tab, or closes them. */
export function toggleChartEventsPane(
  activeDoc: WorkspaceDocument | null,
  launchParent: WorkspaceDocument | null,
  activate: (documentId: string) => void,
) {
  const { owner, active } = chartEventsPaneState(activeDoc, launchParent);
  if (!owner || !launchParent) return;
  const workspace = useWorkspaceStore.getState();
  if (active) {
    workspace.closeChartEventsPane();
    return;
  }
  if (activeDoc && !hostsRightPanes(activeDoc) && activeDoc.id !== launchParent.id) {
    // The pane opened next belongs to the chart tab being activated.
    workspace.targetPanesAt(launchParent.id);
    activate(launchParent.id);
  }
  void handleChartEventsMenuAction("workspace.show_events", { documentId: owner });
}
