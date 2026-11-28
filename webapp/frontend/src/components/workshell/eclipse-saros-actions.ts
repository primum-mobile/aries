// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { eclipseSarosRequest, type EclipseSarosSelection } from "@/lib/eclipse-saros";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Opens the radix's Eclipse list pane on the eclipse's Saros series: the
 * pane writes the list's own Saros binding (its row menu's showSarosSeries). */
export function showSarosSeriesInEclipseList(
  launchParent: { id: string; sourceName: string },
  selection: EclipseSarosSelection,
) {
  useWorkspaceStore.getState().openEclipsesPane({
    documentId: launchParent.id,
    sourceName: launchParent.sourceName,
    sarosRequest: eclipseSarosRequest(selection),
  });
}
