// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The bottom-pane document's rules as plain functions (no React, no DOM), so
// node tests can pin them (scripts/bottom-pane-document.test.mjs).

/** The section id of the document's head, the Speculum. */
export const DOCUMENT_HEAD = "positions";

/** Opening a table: appended when it is not in the document (the Speculum
 * never is: it heads it), else the list as it was. The section to scroll to
 * is the table either way. */
export function openInDocument(tiles: readonly string[], tableId: string): { tiles: string[]; changed: boolean } {
  if (tableId === DOCUMENT_HEAD || tiles.includes(tableId)) return { tiles: [...tiles], changed: false };
  return { tiles: [...tiles, tableId], changed: true };
}

/** Closing a tile removes it; the others keep their order. */
export function closeInDocument(tiles: readonly string[], tableId: string): { tiles: string[]; changed: boolean } {
  const next = tiles.filter((id) => id !== tableId);
  return { tiles: next, changed: next.length !== tiles.length };
}

/** The tiles a chart's document shows: the open list without the tables the
 * chart shows unavailable (its daemon `bottomPaneUnavailable`). They stay in
 * the list and return when the chart offers them. */
export function documentTilesFor(tiles: readonly string[], unavailable: readonly string[] | null | undefined): string[] {
  if (!unavailable?.length) return [...tiles];
  const out = new Set(unavailable);
  return tiles.filter((id) => !out.has(id));
}

type LauncherGroup<A> = { actions: readonly A[] };

/** Sidebar groups with each launcher of a bottom-pane table that the active
 * chart's runtime gate marks unavailable (`gate["table:<id>"] === false`)
 * greyed (`enabled: false`); the same groups when none is. */
export function greyUnavailableTableLaunchers<A extends { id: string; enabled: boolean }, G extends LauncherGroup<A>>(
  groups: readonly G[],
  bottomPaneTableIds: ReadonlySet<string>,
  gate: Readonly<Record<string, boolean>>,
): readonly G[] {
  const greyed = (action: A) => action.enabled && action.id.startsWith("table:")
    && bottomPaneTableIds.has(action.id.slice("table:".length)) && gate[action.id] === false;
  if (!groups.some((group) => group.actions.some(greyed))) return groups;
  return groups.map((group) => ({
    ...group,
    actions: group.actions.map((action) => (greyed(action) ? { ...action, enabled: false } : action)),
  }));
}

/** A tile's payload shows nothing a tile could hold: unavailable, or no rows
 * (none, or the daemon's one "empty" message row) and no control of its own
 * that could bring some. Such a tile leaves the document and the rail while
 * it is so; it stays in the persisted list. */
export function isEmptyTilePayload(payload: {
  unavailable?: boolean;
  rows: readonly { id: string }[];
  sections?: readonly { rows: readonly { id: string }[] }[];
}, hasControls: boolean): boolean {
  if (payload.unavailable) return true;
  const rows = payload.sections?.length ? payload.sections.flatMap((section) => section.rows) : payload.rows;
  const empty = rows.length === 0 || (rows.length === 1 && rows[0].id === "empty");
  return empty && !hasControls;
}

/**
 * The refresh cursor a tile follows. On screen (or within the look-ahead) it
 * follows the document's semantic refresh cursor (options, settled steps,
 * session changes); off screen it holds the last one it followed, so a step
 * refetches nothing there. A held tile whose cursor moved on is stale and
 * catches up, in place, the moment it nears the viewport again.
 */
export function gatedRefreshSeq(seq: number, live: boolean, held: number): { seq: number; held: number; stale: boolean } {
  if (live) return { seq, held: seq, stale: false };
  return { seq: held, held, stale: seq !== held };
}

/** The tile placeholders reserve: rows of the grid's row step for a tile not
 * yet loaded, from its last known size, else from an estimate of `rows`
 * table rows. */
export function reservedGridRows({ known, rowUnit, headerHeight, chrome, step, margin, estimatedRows }: {
  known?: number | null;
  rowUnit: number;
  headerHeight: number;
  chrome: number;
  step: number;
  margin: number;
  estimatedRows: number;
}): number {
  if (known && known > 0) return known;
  const height = chrome + headerHeight + estimatedRows * rowUnit;
  return Math.max(1, Math.ceil((height + margin) / step - 1e-3));
}

/** A tile's grid rows never shrink while the grid keeps its geometry (the
 * same tracks): a step that brings fewer rows leaves the tile's frame, and
 * every tile packed after it, where they are. A new geometry starts over. */
export function stickyRows(memory: Map<string, number>, key: string, rows: number): number {
  const kept = Math.max(memory.get(key) ?? 0, rows);
  memory.set(key, kept);
  return kept;
}

/** The scroll offset that puts a section's top under the sticky rail. */
export function jumpTop(sectionTop: number, railHeight: number, gutter: number, head: boolean): number {
  return head ? 0 : Math.max(0, sectionTop - railHeight - gutter);
}
