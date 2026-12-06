// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

type DocumentLink = { documentId: string; parentDocumentId: string | null };
type Pane = object | null;

/** Resolve presentation ownership from the canonical daemon tree, never names. */
export function radixPaneOwner(documents: readonly DocumentLink[], documentId: string | null): string | null {
  const byId = new Map(documents.map((doc) => [doc.documentId, doc]));
  const visited = new Set<string>();
  let doc = documentId ? byId.get(documentId) : undefined;
  while (doc) {
    if (visited.has(doc.documentId)) return null;
    visited.add(doc.documentId);
    if (!doc.parentDocumentId) return doc.documentId;
    doc = byId.get(doc.parentDocumentId);
  }
  return null;
}

/**
 * Drop a pane whose owner or cursor chart left the daemon tree. A list lives
 * exactly as long as the chart its cursor is on: closing a progressed chart
 * closes the list opened with it, everywhere. A list-only launch has the radix
 * as its cursor and lives as long as the radix.
 */
export function livePane<T extends Pane>(pane: T, ids: ReadonlySet<string>): T | null {
  if (!pane || !("documentId" in pane) || typeof pane.documentId !== "string") return pane;
  if (!ids.has(pane.documentId)) return null;
  const cursor = "cursorDocumentId" in pane ? pane.cursorDocumentId : undefined;
  const policy = "followPolicy" in pane ? pane.followPolicy as { cursorDocumentId?: unknown } | null | undefined : undefined;
  const policyCursor = policy?.cursorDocumentId;
  if (typeof cursor === "string" && !ids.has(cursor)) return null;
  if (typeof policyCursor === "string" && !ids.has(policyCursor)) return null;
  return pane;
}
