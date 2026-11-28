// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { fetchGenericTablePayload } from "@/lib/daemon/client";
import { getCachedGenericTablePayload, rememberGenericTablePayload } from "./payload-cache";

const pendingRows = new Map<string, Promise<void>>();

/** Loads a bottom-pane table's rows into the payload cache, once per table and
 * document at a time, so the table mounts with them (its first frame has rows).
 * Settles either way; a failed load leaves the table's own error state. */
export function loadBottomPaneRows(tableId: string, documentId: string): Promise<void> {
  if (getCachedGenericTablePayload(tableId, documentId)) return Promise.resolve();
  const key = `${documentId}\u0000${tableId}`;
  const pending = pendingRows.get(key);
  if (pending) return pending;
  const load = fetchGenericTablePayload(tableId, documentId)
    .then((payload) => rememberGenericTablePayload(tableId, documentId, payload))
    .catch((err) => console.error("[bottom-pane:rows]", err))
    .finally(() => pendingRows.delete(key));
  pendingRows.set(key, load);
  return load;
}
