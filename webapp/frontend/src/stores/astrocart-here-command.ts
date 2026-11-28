// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { workspaceAstrocartHere, type AstrocartHereAction } from "@/lib/daemon/client";
import { applyImmediateWorkspaceCommandResult } from "@/stores/daemon-workspace-adapter";
import { beginWorkspaceSnapshotCommand } from "@/stores/workspace-command-snapshot-gate";

/**
 * Map right-click "here" actions (relocation / solar return / transit / set
 * place of birth). The daemon opens and activates the new child and attaches
 * its first drawable snapshot to the response, broadcasting the tree and the
 * active-document change as it goes. Mark the command before transport so
 * those events wait for the response: the new tab, title, wheel, inspector and
 * status bar then switch together from that one snapshot, while the previous
 * surface stays visible until it lands. Applying the events ahead of the
 * response showed the new tab title over the previous chart's positions.
 */
export function runAstrocartHereCommand(
  astrocartDocumentId: string,
  action: AstrocartHereAction,
  lon: number,
  lat: number,
  placeName: string,
): Promise<void> {
  if (action === "set_pob") {
    // set_pob mutates the radix in place; the retained map stays active and
    // refreshes from the daemon's session.changed event.
    return workspaceAstrocartHere(astrocartDocumentId, action, lon, lat, placeName)
      .then(() => undefined);
  }
  const finish = beginWorkspaceSnapshotCommand();
  return workspaceAstrocartHere(astrocartDocumentId, action, lon, lat, placeName)
    .then((result) => {
      applyImmediateWorkspaceCommandResult(result, result.documentId);
    })
    .finally(finish);
}
