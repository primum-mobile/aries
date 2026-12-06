// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Pure helpers for the nested chart-collection tree. The daemon owns the tree
 * (`parentPath` on each collection); these only shape it for display, expand
 * a selection to descendants, and pre-check a nest move before the daemon
 * confirms it. Kept free of React so every surface can reuse it.
 */

export type CollectionTreeItem = {
  path: string;
  name: string;
  count: number;
  parentPath?: string | null;
};

export type CollectionTreeNode<T extends CollectionTreeItem = CollectionTreeItem> = {
  item: T;
  depth: number;
  children: CollectionTreeNode<T>[];
  /** Own charts plus every descendant's charts. */
  totalCount: number;
};

export type FlatCollectionNode<T extends CollectionTreeItem = CollectionTreeItem> = {
  item: T;
  depth: number;
  hasChildren: boolean;
  totalCount: number;
  parentPath: string | null;
};

function byName(a: CollectionTreeItem, b: CollectionTreeItem): number {
  const folded = a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
  return folded || a.path.localeCompare(b.path);
}

/** Parent of an item, or null when it is top level or names an unknown/cyclic parent. */
function effectiveParents<T extends CollectionTreeItem>(items: readonly T[]): Map<string, string | null> {
  const known = new Set(items.map((item) => item.path));
  const parents = new Map<string, string | null>();
  for (const item of items) {
    const parent = item.parentPath ?? null;
    parents.set(item.path, parent && parent !== item.path && known.has(parent) ? parent : null);
  }
  // Break any cycle the payload might carry: an item on a loop goes top level.
  for (const item of items) {
    const seen = new Set<string>([item.path]);
    let cursor = parents.get(item.path) ?? null;
    while (cursor) {
      if (seen.has(cursor)) {
        parents.set(item.path, null);
        break;
      }
      seen.add(cursor);
      cursor = parents.get(cursor) ?? null;
    }
  }
  return parents;
}

export function buildCollectionTree<T extends CollectionTreeItem>(items: readonly T[]): CollectionTreeNode<T>[] {
  const parents = effectiveParents(items);
  const childrenOf = new Map<string | null, T[]>();
  for (const item of items) {
    const parent = parents.get(item.path) ?? null;
    const list = childrenOf.get(parent);
    if (list) list.push(item);
    else childrenOf.set(parent, [item]);
  }
  const build = (parent: string | null, depth: number): CollectionTreeNode<T>[] =>
    [...(childrenOf.get(parent) ?? [])].sort(byName).map((item) => {
      const children = build(item.path, depth + 1);
      const totalCount = children.reduce((sum, child) => sum + child.totalCount, item.count);
      return { item, depth, children, totalCount };
    });
  return build(null, 0);
}

/** Tree order, depth-first; `expanded` limits descent (omit to flatten everything). */
export function flattenCollectionTree<T extends CollectionTreeItem>(
  roots: readonly CollectionTreeNode<T>[],
  expanded?: ReadonlySet<string>,
): FlatCollectionNode<T>[] {
  const out: FlatCollectionNode<T>[] = [];
  const walk = (nodes: readonly CollectionTreeNode<T>[], parentPath: string | null) => {
    for (const node of nodes) {
      out.push({
        item: node.item,
        depth: node.depth,
        hasChildren: node.children.length > 0,
        totalCount: node.totalCount,
        parentPath,
      });
      if (!expanded || expanded.has(node.item.path)) walk(node.children, node.item.path);
    }
  };
  walk(roots, null);
  return out;
}

/** Every path in `selected` plus all of its descendants. */
export function expandCollectionSelection(
  items: readonly CollectionTreeItem[],
  selected: Iterable<string>,
): Set<string> {
  const parents = effectiveParents(items);
  const childrenOf = new Map<string, string[]>();
  for (const [path, parent] of parents) {
    if (!parent) continue;
    const list = childrenOf.get(parent);
    if (list) list.push(path);
    else childrenOf.set(parent, [path]);
  }
  const out = new Set<string>();
  const stack = [...selected];
  while (stack.length) {
    const path = stack.pop()!;
    if (out.has(path)) continue;
    out.add(path);
    stack.push(...(childrenOf.get(path) ?? []));
  }
  return out;
}

/** True when nesting `source` under `parent` is allowed (not itself, not a descendant, a real change). */
export function canNestCollection(
  items: readonly CollectionTreeItem[],
  source: string,
  parent: string | null,
): boolean {
  if (!items.some((item) => item.path === source)) return false;
  const parents = effectiveParents(items);
  if ((parents.get(source) ?? null) === parent) return false;
  if (parent === null) return true;
  if (!parents.has(parent)) return false;
  return !expandCollectionSelection(items, [source]).has(parent);
}

/** Optimistic nest: same items, `source` re-parented. Caller checks canNestCollection first. */
export function nestCollectionLocally<T extends CollectionTreeItem>(
  items: readonly T[],
  source: string,
  parent: string | null,
): T[] {
  return items.map((item) => (item.path === source ? { ...item, parentPath: parent } : item));
}

/** Ancestors of `path`, nearest first. */
export function collectionAncestors(items: readonly CollectionTreeItem[], path: string): string[] {
  const parents = effectiveParents(items);
  const out: string[] = [];
  let cursor = parents.get(path) ?? null;
  while (cursor) {
    out.push(cursor);
    cursor = parents.get(cursor) ?? null;
  }
  return out;
}

/**
 * Charts dropped on a collection move into it. Returns the charts that would
 * move: those not already there. An unknown target (or "All charts") takes none.
 */
export function chartsMovingInto<R extends { source: string }>(
  items: readonly CollectionTreeItem[],
  rows: readonly R[],
  target: string | null,
): R[] {
  if (target === null || !items.some((item) => item.path === target)) return [];
  return rows.filter((row) => row.source !== target);
}
