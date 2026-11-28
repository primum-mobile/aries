// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { create } from "zustand";
import type { Tag } from "@/lib/tags";

/** The daemon tag registry's catalog in this window. Versioned: an older page or
 * event can never roll back a newer catalog; equal versions merge. */
export const useTagRegistryStore = create<{
  catalog: Tag[]; byId: ReadonlyMap<string, Tag>; version: number;
  /** Returns the removed tag IDs, so consumers can drop them from their filters. */
  apply: (tags: Tag[] | undefined, version?: number) => Set<string>;
}>((set, get) => ({
  catalog: [], byId: new Map(), version: 0,
  apply: (tags, version = 0) => {
    const state = get();
    if (!tags || version < state.version) return new Set();
    const catalog = version === state.version
      ? [...new Map([...state.catalog, ...tags].map((tag) => [tag.id, tag])).values()]
      : tags;
    if (version === state.version && catalog.length === state.catalog.length
      && catalog.every((tag, i) => tag.id === state.catalog[i].id && tag.name === state.catalog[i].name
        && tag.lastUsed === state.catalog[i].lastUsed)) return new Set();
    const available = new Set(catalog.map((tag) => tag.id));
    const removed = new Set(state.catalog.filter((tag) => !available.has(tag.id)).map((tag) => tag.id));
    set({ catalog, version, byId: new Map(catalog.map((tag) => [tag.id, tag])) });
    return removed;
  },
}));
