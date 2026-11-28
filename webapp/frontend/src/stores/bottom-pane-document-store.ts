// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { setWorkspaceBottomPaneDocument, type WorkspaceManifest } from "@/lib/daemon/client";
import { FALLBACK_WORKSPACE_MANIFEST } from "@/lib/daemon/fallback-workspace-manifest";
import { closeInDocument, openInDocument } from "@/components/workshell/bottom-document/document-model";
import { currentWorkspaceManifest, publishWorkspaceManifest, whenWorkspaceManifestLive } from "@/stores/use-workspace-manifest";
import { useFrameLayoutStore } from "@/stores/frame-layout-store";

/*
 * Which tables the bottom pane's document holds below the Speculum, and in
 * what order: daemon truth (options.bottom_pane_document_tables, published in
 * the manifest as `bottomPaneDocument`). Opening or closing a table writes the
 * new list through the daemon and repaints at once from an optimistic
 * manifest; the daemon's answer replaces it, a failure restores the list.
 * Until the daemon's manifest answers the list is unknown: the document shows
 * the Speculum only, and an open or close waits for the list.
 */

/** The document's tiles in a manifest; null until the daemon's manifest
 * answered (the fallback's shipped list is never the user's). */
export function bottomPaneDocumentTiles(manifest: WorkspaceManifest | null | undefined): string[] | null {
  if (!manifest || manifest === FALLBACK_WORKSPACE_MANIFEST) return null;
  return manifest.bottomPaneDocument ?? null;
}

let queue: Promise<void> = Promise.resolve();
let latestRequest = 0;

function writeTiles(previousTiles: string[], tiles: string[]): Promise<void> {
  const requestId = ++latestRequest;
  publishWorkspaceManifest({ ...currentWorkspaceManifest(), bottomPaneDocument: tiles });
  const run = queue.then(() => setWorkspaceBottomPaneDocument(tiles)).then(
    (manifest) => {
      if (requestId === latestRequest) publishWorkspaceManifest(manifest);
    },
    (err) => {
      console.error("[bottom-pane-document]", err);
      // Only the list goes back; anything else published meanwhile stays.
      if (requestId === latestRequest) {
        publishWorkspaceManifest({ ...currentWorkspaceManifest(), bottomPaneDocument: previousTiles });
      }
    },
  );
  queue = run;
  return run;
}

/** Apply `change` to the daemon's list: at once when it is known, else once
 * the daemon's manifest answered (never to the fallback's shipped list). */
function withTiles(change: (tiles: string[]) => void): void {
  const known = bottomPaneDocumentTiles(currentWorkspaceManifest());
  if (known) {
    change(known);
    return;
  }
  void whenWorkspaceManifestLive().then(
    (manifest) => { const tiles = bottomPaneDocumentTiles(manifest); if (tiles) change(tiles); },
    () => {},
  );
}

/** Open `tableId` in the document: appended if it is not there, then the
 * pane opens (if closed) and scrolls to it; the Speculum scrolls to the top. */
export function openBottomPaneTable(tableId: string): void {
  const layout = useFrameLayoutStore.getState();
  const known = bottomPaneDocumentTiles(currentWorkspaceManifest()) !== null;
  layout.openBottomPane(tableId);
  withTiles((current) => {
    const { tiles, changed } = openInDocument(current, tableId);
    if (changed) void writeTiles(current, tiles);
    // Before the list was known the jump found no tile: ask again.
    if (!known) useFrameLayoutStore.getState().openBottomPane(tableId);
  });
}

/** Close a tile: it leaves the document (and the rail). */
export function closeBottomPaneTile(tableId: string): void {
  withTiles((current) => {
    const { tiles, changed } = closeInDocument(current, tableId);
    if (changed) void writeTiles(current, tiles);
  });
}
