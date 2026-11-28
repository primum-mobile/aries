// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { create } from "zustand";
import { executeWorkspaceContextMenuAction } from "@/lib/daemon/client";
import { perfNow, recordChartPerf } from "@/lib/chart/perf";
import { rankedTags, type Tag } from "@/lib/tags";
import { useTagRegistryStore } from "@/stores/tag-registry-store";

/** Events use the app-wide tag registry; a library reference shows its chart's tags. */
export type EventTag = Tag;
export const rankedEventTags = rankedTags;
export type SavedChartEvent = {
  id: string;
  name: string;
  date: string;
  time: string;
  datetime: string;
  kind: string;
  tags?: EventTag[];
  matches?: string[];
  /** A library chart this event points at; its notes are that chart's own. */
  reference?: { chartId: string };
  /** The referenced chart is no longer in the library. */
  missing?: boolean;
};
type EventPage = { recordId: string; rows: SavedChartEvent[]; total: number; sourceName: string;
  tagCatalog: EventTag[]; catalogVersion?: number; tagCounts: Record<string, number>; untaggedCount: number };
type EventView = EventPage & {
  sort: "date" | "added"; descending: boolean; sortPending: boolean;
  query: string; scrollTop: number; loaded: boolean; stale: boolean;
  loading: boolean; error: string | null; revision: number;
  rowHeights: Record<string, number>; rowWidth: number;
  tagsOpen: boolean; tagQuery: string;
  libraryOpen: boolean; libraryQuery: string; libraryCollection: string;
  tagIds: string[]; tagMatch: "any" | "all"; untagged: boolean;
  /** Library section tag filter, retained with the pane like its query. */
  libraryTagIds: string[]; libraryTagMatch: "any" | "all"; libraryUntagged: boolean;
  /** A just-added event whose name the open pane puts into inline rename. */
  renameEventId: string | null;
  /** An event the open pane opens for note editing (the Graphic Ephemeris flag menu). */
  noteEventId: string | null;
  /** An event the open pane selects and brings into view (a click on its Graphic Ephemeris flag). */
  selectEventId: string | null;
  /** With `selectEventId`, the whole set the pane selects (events just pasted). */
  selectEventIds: string[] | null;
  /** An event just dropped into the pane: its row lights up once when it renders. */
  landedEventId: string | null;
};
export const EMPTY_EVENT_VIEW: EventView = {
  sort: "date", descending: false, sortPending: false,
  recordId: "", rows: [], total: 0, sourceName: "", query: "", scrollTop: 0,
  loaded: false, stale: true, loading: false, error: null, revision: 0,
  tagsOpen: false, tagQuery: "", libraryOpen: false, libraryQuery: "", libraryCollection: "",
  tagCatalog: [], tagCounts: {}, untaggedCount: 0, tagIds: [], tagMatch: "any", untagged: false, rowHeights: {}, rowWidth: 0,
  libraryTagIds: [], libraryTagMatch: "any", libraryUntagged: false,
  renameEventId: null, noteEventId: null, selectEventId: null, selectEventIds: null, landedEventId: null,
};

/** Display-only filters retain the paged source and never start another query. */
export function filteredChartEvents(view: Pick<EventView, "rows" | "query" | "untagged" | "tagIds" | "tagMatch">): SavedChartEvent[] {
  const query = view.query.trim().toLocaleLowerCase();
  return view.rows.filter((row) => {
    const tags = row.tags ?? [];
    if (query && ![row.name, ...tags.map((tag) => tag.name)].some((text) => text.toLocaleLowerCase().includes(query))) return false;
    if (view.untagged) return tags.length === 0;
    if (!view.tagIds.length) return true;
    const has = (id: string) => tags.some((tag) => tag.id === id);
    return view.tagMatch === "all" ? view.tagIds.every(has) : view.tagIds.some(has);
  });
}
const requests = new Map<string, AbortController>();
type TagWrite = Pick<EventPage, "tagCatalog" | "catalogVersion" | "tagCounts" | "untaggedCount">;

export const useChartEventsStore = create<{
  views: Record<string, EventView>;
  /** How many events the daemon's event clipboard holds, as its last reply said. */
  clipboardCount: number;
  setClipboardCount: (count: number) => void;
  /** Feeds the shared registry catalog and keeps every retained view's copy and filters current. */
  applyTagCatalog: (tags: EventTag[], version?: number) => void;
  /** Library charts' tags changed: their reference rows update in place, no refetch. */
  applyLibraryTags: (charts: Record<string, EventTag[]>) => void;
  patch: (id: string, patch: Partial<EventView>) => void;
  invalidate: (ids: string[]) => void;
  sort: (id: string, sort: "date" | "added", descending: boolean) => void;
  load: (id: string, append?: boolean, ownerId?: string) => Promise<void>;
  setTags: (ownerId: string, eventId: string, tagIds: string[], name?: string) => Promise<void>;
  /** Adds/removes tags (or creates and adds one) across several events in one daemon write. */
  editTags: (ownerId: string, eventIds: string[], edit: { add?: string[]; remove?: string[]; name?: string }) => Promise<void>;
  removeEvents: (ownerId: string, eventIds: string[]) => Promise<void>;
  addReferences: (ownerId: string, charts: { source: string; chartId: string }[]) => Promise<void>;
  changeTag: (ownerId: string, tagId: string, name?: string) => Promise<void>;
}>((set, get) => {
  /** One tag write updates the owner's retained views in place; other rows keep their identity. */
  const applyTagWrite = (ownerId: string, result: TagWrite & { tags: Record<string, EventTag[]> }) => {
    get().applyTagCatalog(result.tagCatalog, result.catalogVersion);
    for (const id of [ownerId, `${ownerId}:events-menu`]) {
      const view = get().views[id];
      if (!view) continue;
      get().patch(id, { tagCounts: result.tagCounts,
        untaggedCount: result.untaggedCount, error: null,
        rows: view.rows.map((row) => result.tags[row.id] ? { ...row, tags: result.tags[row.id] } : row) });
    }
  };
  return {
  views: {},
  clipboardCount: 0,
  setClipboardCount: (count) => { if (get().clipboardCount !== count) set({ clipboardCount: count }); },
  applyTagCatalog: (tags, version = 0) => {
    const registry = useTagRegistryStore.getState();
    const before = registry.catalog;
    const removed = registry.apply(tags, version);
    const catalog = useTagRegistryStore.getState().catalog;
    if (catalog === before) return;
    set((state) => ({ views: Object.fromEntries(Object.entries(state.views).map(([id, view]) => [id, {
      ...view, tagCatalog: catalog, tagIds: view.tagIds.filter((tag) => !removed.has(tag)),
      libraryTagIds: view.libraryTagIds.filter((tag) => !removed.has(tag)),
    }])) }));
  },
  applyLibraryTags: (charts) => set((state) => {
    let changed = false;
    const same = (a: EventTag[], b: EventTag[]) => a.length === b.length && a.every((tag, i) => tag.id === b[i].id && tag.name === b[i].name);
    const views = Object.fromEntries(Object.entries(state.views).map(([id, view]) => {
      const counts = { ...view.tagCounts };
      let untagged = view.untaggedCount;
      let touched = false;
      const rows = view.rows.map((row) => {
        const next = row.reference ? charts[row.reference.chartId] : undefined;
        const previous = row.tags ?? [];
        if (!next || same(previous, next)) return row;
        touched = true;
        for (const tag of previous) counts[tag.id] = Math.max(0, (counts[tag.id] ?? 0) - 1);
        for (const tag of next) counts[tag.id] = (counts[tag.id] ?? 0) + 1;
        untagged += (next.length ? 0 : 1) - (previous.length ? 0 : 1);
        return { ...row, tags: next };
      });
      if (!touched) return [id, view];
      changed = true;
      return [id, { ...view, rows, untaggedCount: Math.max(0, untagged),
        tagCounts: Object.fromEntries(Object.entries(counts).filter(([, count]) => count > 0)) }];
    }));
    return changed ? { views } : state;
  }),
  patch: (id, patch) => set((state) => {
    const views = { ...state.views, [id]: { ...(state.views[id] ?? { ...EMPTY_EVENT_VIEW, tagCatalog: useTagRegistryStore.getState().catalog }), ...patch } };
    // Bound retained chrome across long sessions with many different radixes.
    for (const key of Object.keys(views).filter((key) => key !== id).slice(0, Math.max(0, Object.keys(views).length - 32))) {
      requests.get(key)?.abort();
      requests.delete(key);
      delete views[key];
    }
    return { views };
  }),
  sort: (id, sort, descending) => {
    const view = get().views[id] ?? EMPTY_EVENT_VIEW;
    if (view.sort === sort && view.descending === descending) return;
    requests.get(id)?.abort();
    requests.delete(id);
    get().patch(id, { sort, descending, sortPending: true, stale: true, loading: false, revision: view.revision + 1 });
  },
  invalidate: (ids) => {
    for (const id of ids.flatMap((ownerId) => [ownerId, `${ownerId}:events-menu`])) {
      requests.get(id)?.abort();
      requests.delete(id);
      const view = get().views[id];
      if (view) get().patch(id, { stale: true, loading: false, revision: view.revision + 1 });
    }
  },
  setTags: async (ownerId, eventId, tagIds, name) => {
    const result = await executeWorkspaceContextMenuAction("workspace.set_event_tags", {
      documentId: ownerId, eventId, tagIds, ...(name === undefined ? {} : { name }),
    }) as unknown as TagWrite & { tags: EventTag[] };
    applyTagWrite(ownerId, { ...result, tags: { [eventId]: result.tags } });
  },
  editTags: async (ownerId, eventIds, edit) => {
    const result = await executeWorkspaceContextMenuAction("workspace.edit_events_tags", {
      documentId: ownerId, eventIds, add: edit.add ?? [], remove: edit.remove ?? [],
      ...(edit.name === undefined ? {} : { name: edit.name }),
    }) as unknown as TagWrite & { tags: Record<string, EventTag[]> };
    applyTagWrite(ownerId, result);
  },
  removeEvents: async (ownerId, eventIds) => {
    await executeWorkspaceContextMenuAction("workspace.remove_events", { documentId: ownerId, eventIds });
    get().patch(ownerId, { error: null });
    get().invalidate([ownerId]);
  },
  addReferences: async (ownerId, charts) => {
    await executeWorkspaceContextMenuAction("workspace.add_event_references", { documentId: ownerId, charts });
    get().patch(ownerId, { error: null });
    get().invalidate([ownerId]);
  },
  changeTag: async (ownerId, tagId, name) => {
    const result = await executeWorkspaceContextMenuAction(name === undefined ? "workspace.delete_event_tag" : "workspace.rename_event_tag", {
      documentId: ownerId, tagId, ...(name === undefined ? {} : { name }),
    }) as unknown as { tag: EventTag & { deleted?: boolean }; tagCatalog?: EventTag[]; catalogVersion?: number };
    const replace = (tags: EventTag[]) => tags.flatMap((tag) => tag.id !== tagId ? [tag] : result.tag.deleted ? [] : [result.tag]);
    if (result.tagCatalog) get().applyTagCatalog(result.tagCatalog, result.catalogVersion);
    for (const [id, view] of Object.entries(get().views)) {
      get().patch(id, { tagCatalog: replace(view.tagCatalog),
        tagIds: result.tag.deleted ? view.tagIds.filter((tag) => tag !== tagId) : view.tagIds,
        rows: view.rows.map((row) => ({ ...row, tags: replace(row.tags ?? []) })) });
    }
  },
  load: async (id, append = false, ownerId = id) => {
    const view = get().views[id] ?? EMPTY_EVENT_VIEW;
    if (view.loading || (!append && view.loaded && !view.stale && view.error !== "chartEvents.loadError")) return;
    if (append && (view.stale || view.sortPending || view.rows.length >= view.total)) return;
    const controller = new AbortController();
    requests.get(id)?.abort();
    requests.set(id, controller);
    get().patch(id, { loading: true, error: view.error === "chartEvents.loadError" ? null : view.error });
    const started = perfNow();
    try {
      const page = await executeWorkspaceContextMenuAction("workspace.list_events", {
        documentId: ownerId, query: "", sort: view.sort, descending: view.descending, offset: append ? view.rows.length : 0, limit: 128,
      }, controller.signal) as unknown as EventPage & { clipboardCount?: number };
      if (requests.get(id) !== controller) return;
      const { clipboardCount, ...pageView } = page;
      if (typeof clipboardCount === "number") get().setClipboardCount(clipboardCount);
      if (page.tagCatalog) get().applyTagCatalog(page.tagCatalog, page.catalogVersion);
      get().patch(id, {
        ...pageView, tagCatalog: useTagRegistryStore.getState().catalog, rows: append ? [...view.rows, ...page.rows] : page.rows,
        loaded: true, stale: false, loading: false, sortPending: false,
        ...(view.sortPending ? { scrollTop: 0 } : {}),
      });
      recordChartPerf("chart-events-page", {
        rowCount: page.rows.length, totalRows: page.total,
        apiMs: perfNow() - started,
      });
    } catch (error) {
      if (requests.get(id) !== controller || controller.signal.aborted) return;
      console.error("[chart-events-list]", error);
      get().patch(id, { loading: false, stale: false, error: "chartEvents.loadError" });
    } finally {
      if (requests.get(id) === controller) requests.delete(id);
    }
  },
};
});
