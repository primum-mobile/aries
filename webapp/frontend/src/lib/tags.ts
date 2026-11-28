// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/** One app-wide registry tag (daemon `tag_registry.py`); records embed `{id, name}`. */
export type Tag = { id: string; name: string; lastUsed?: number };

/** Usage in the current list, then recent assignments, then stable alphabetical order. */
export function rankedTags(catalog: Tag[], counts: Record<string, number>): Tag[] {
  return [...catalog].sort((a, b) => (counts[b.id] ?? 0) - (counts[a.id] ?? 0)
    || (b.lastUsed ?? 0) - (a.lastUsed ?? 0)
    || a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
}

/** Embedded refs through the current catalog: renamed names show, deleted tags drop out.
 * A ref the catalog has not seen yet (older catalog version) keeps its own name. */
export function liveTags(refs: readonly Tag[] | undefined, catalog: ReadonlyMap<string, Tag>, version: number): Tag[] {
  if (!refs?.length) return [];
  if (!version) return [...refs];
  return refs.flatMap((ref) => {
    const tag = catalog.get(ref.id);
    return tag ? [{ id: tag.id, name: tag.name }] : [];
  });
}

export type TagFilter = { tagIds: string[]; match: "any" | "all"; untagged: boolean };
export const NO_TAG_FILTER: TagFilter = { tagIds: [], match: "any", untagged: false };

export function tagFilterActive(filter: TagFilter): boolean {
  return filter.untagged || filter.tagIds.length > 0;
}

/** Display-only filter over retained rows; never a new query. */
export function matchesTagFilter(tags: readonly Tag[], filter: TagFilter): boolean {
  if (filter.untagged) return tags.length === 0;
  if (!filter.tagIds.length) return true;
  const has = (id: string) => tags.some((tag) => tag.id === id);
  return filter.match === "all" ? filter.tagIds.every(has) : filter.tagIds.some(has);
}

/** Usage counts over a row set, for ranking a filter menu. */
export function tagCounts(rows: readonly { tags?: readonly Tag[] }[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) for (const tag of row.tags ?? []) counts[tag.id] = (counts[tag.id] ?? 0) + 1;
  return counts;
}
