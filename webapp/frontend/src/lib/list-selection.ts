// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Finder-style multiple selection over an ordered list of row ids. Pure so the
 * gestures are testable without React: click selects one row, Command-click
 * toggles, Shift-click and Shift-arrows extend from the anchor, Command-A
 * selects everything visible. Focus (the keyboard cursor) is separate from
 * selection; callers keep it on the row the gesture targeted.
 */

export type ListSelection = { readonly ids: readonly string[]; readonly anchor: string | null };

export type SelectionModifiers = { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean };

export type ListMove = "previous" | "next" | "first" | "last" | "pagePrevious" | "pageNext";

export const EMPTY_LIST_SELECTION: ListSelection = { ids: [], anchor: null };

/** A held selection modifier turns a click into a selection gesture, never an action. */
export function hasSelectionModifier(event: SelectionModifiers): boolean {
  return event.metaKey || event.ctrlKey || event.shiftKey;
}

export function selectOnly(id: string | null): ListSelection {
  return id ? { ids: [id], anchor: id } : EMPTY_LIST_SELECTION;
}

export function selectAll(order: readonly string[], anchor: string | null): ListSelection {
  return { ids: [...order], anchor: anchor && order.includes(anchor) ? anchor : order[0] ?? null };
}

/** Everything from the anchor to `id`; with `additive` the earlier selection is kept. */
export function selectRange(order: readonly string[], current: ListSelection, id: string, additive: boolean): ListSelection {
  const anchor = current.anchor ?? id;
  const from = order.indexOf(anchor);
  const to = order.indexOf(id);
  if (from < 0 || to < 0) return selectOnly(id);
  const span = order.slice(Math.min(from, to), Math.max(from, to) + 1);
  return { anchor, ids: additive ? [...new Set([...current.ids, ...span])] : span };
}

export function toggleSelection(current: ListSelection, id: string): ListSelection {
  return { anchor: id, ids: current.ids.includes(id) ? current.ids.filter((item) => item !== id) : [...current.ids, id] };
}

/** The selection a pointer click produces. */
export function clickSelection(order: readonly string[], current: ListSelection, id: string, event: SelectionModifiers): ListSelection {
  const additive = event.metaKey || event.ctrlKey;
  if (event.shiftKey) return selectRange(order, current, id, additive);
  if (additive) return toggleSelection(current, id);
  return selectOnly(id);
}

/** The selection after the keyboard cursor moves to `id`; Shift extends from the anchor. */
export function keyboardSelection(order: readonly string[], current: ListSelection, id: string, extend: boolean): ListSelection {
  return extend ? selectRange(order, current, id, false) : selectOnly(id);
}

/** Selected ids that are currently visible, in list order. Hidden rows are never acted on. */
export function visibleSelection(order: readonly string[], ids: readonly string[]): string[] {
  if (!ids.length) return [];
  const selected = new Set(ids);
  return order.filter((id) => selected.has(id));
}

export function listMoveForKey(key: string): ListMove | null {
  switch (key) {
    case "ArrowUp": return "previous";
    case "ArrowDown": return "next";
    case "Home": return "first";
    case "End": return "last";
    case "PageUp": return "pagePrevious";
    case "PageDown": return "pageNext";
    default: return null;
  }
}

/**
 * Index the cursor lands on, clamped to the list. `index` -1 means no row has
 * focus yet: moving up or to the end enters at the last row, anything else at
 * the first. Pages step by the rows whose tops fit in one viewport height.
 */
export function moveIndex(count: number, index: number, move: ListMove,
  page?: { viewport: number; topOf: (index: number) => number }): number {
  if (count <= 0) return -1;
  const last = count - 1;
  if (index < 0 || index > last) return move === "previous" || move === "last" ? last : 0;
  switch (move) {
    case "previous": return Math.max(0, index - 1);
    case "next": return Math.min(last, index + 1);
    case "first": return 0;
    case "last": return last;
    case "pagePrevious":
    case "pageNext": {
      const step = move === "pageNext" ? 1 : -1;
      if (!page || page.viewport <= 0) return Math.min(last, Math.max(0, index + step));
      const goal = page.topOf(index) + step * page.viewport;
      let target = index;
      if (step > 0) while (target < last && page.topOf(target + 1) < goal) target++;
      else while (target > 0 && page.topOf(target - 1) > goal) target--;
      return target === index ? Math.min(last, Math.max(0, index + step)) : target;
    }
  }
}

/**
 * Row to select after `removed` leave the list: the first survivor after the
 * first removed row (Mail selects the next message), else the nearest one before.
 */
export function survivorAfterRemoval(order: readonly string[], removed: readonly string[]): string | null {
  const gone = new Set(removed);
  const first = order.findIndex((id) => gone.has(id));
  if (first < 0) return null;
  for (let i = first + 1; i < order.length; i++) if (!gone.has(order[i])) return order[i];
  for (let i = first - 1; i >= 0; i--) if (!gone.has(order[i])) return order[i];
  return null;
}
