// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The right sidebar as one state model.
 *
 * The sidebar is the Inspector: a container that stays open. Shown or hidden
 * is window state: I on the home and the sash hide it. Each chart tab has a
 * home (the Inspector, or a map's or ephemeris's own controls) and remembers
 * the view it last showed and its last list. Closing a view (its X, its lit
 * glyph, Esc, I) goes back to the home on every tab that shows it; the closed
 * list stays behind the corner List glyph. Commands are the only way to change the model, and
 * `projectSidebar` derives what is shown. Every function is pure and returns
 * the same object when nothing changes, so an unchanged model writes nothing
 * to the stores.
 */

type Pane = object;

/** A right-pane view (its store key and retained pane object) or a frame pane. */
export type SidebarView =
  | { kind: "inspector" }
  | { kind: "notes"; withInspector: boolean }
  | { kind: "lab" }
  | { kind: string; pane: Pane };

export type SidebarState = {
  readonly open: boolean;
  /** The view each chart tab last showed; null is the tab's home. Key "" is no active tab. */
  readonly views: Readonly<Record<string, SidebarView | null>>;
  /** Each tab's last list, kept after another view replaces it or it closes. */
  readonly lists: Readonly<Record<string, SidebarView>>;
  /** The last tab the user was on in each chart family (radix id). */
  readonly lastTabByRadix: Readonly<Record<string, string>>;
};

/** Whether a view can show on the active tab (map and ephemeris controls only on their own surface). */
export type ViewFits = (view: SidebarView) => boolean;

const FRAME_KINDS = new Set(["inspector", "notes", "lab"]);
/** Pane views with their own titlebar glyph or surface; every other pane view is a list. */
const NOT_LISTS = new Set([
  "transitSearchPane",
  "chartEventsPane",
  "featureCatalogPane",
  "astrocartControlsPane",
  "ephemerisControlsPane",
]);
/** The home of an ordinary chart tab. */
export const INSPECTOR: SidebarView = { kind: "inspector" };
const ALWAYS: ViewFits = () => true;

export function initialSidebarState(open: boolean): SidebarState {
  return { open, views: {}, lists: {}, lastTabByRadix: {} };
}

export function isPaneView(view: SidebarView): view is { kind: string; pane: Pane } {
  return !FRAME_KINDS.has(view.kind) && "pane" in view;
}

/** A list: progressions, directions, transits, time lords, the aspect list and the like. */
export function isListView(view: SidebarView): boolean {
  return isPaneView(view) && isListKind(view.kind);
}

export function isListKind(kind: string): boolean {
  return !FRAME_KINDS.has(kind) && !NOT_LISTS.has(kind);
}

function key(tab: string | null): string {
  return tab ?? "";
}

/** The view the tab last showed, or null. */
export function viewOf(state: SidebarState, tab: string | null): SidebarView | null {
  return state.views[key(tab)] ?? null;
}

/** The tab's last list, showing or not; null when the tab never had one. */
export function listOf(state: SidebarState, tab: string | null): SidebarView | null {
  return state.lists[key(tab)] ?? null;
}

/** The retained pane object the tab holds for `kind`, as its view or its list. */
export function paneOf(state: SidebarState, tab: string | null, kind: string): Pane | null {
  for (const view of [viewOf(state, tab), listOf(state, tab)]) {
    if (view && view.kind === kind && isPaneView(view)) return view.pane;
  }
  return null;
}

/** The view the open sidebar shows on `tab` over its home; null means the home. */
export function shownView(state: SidebarState, tab: string | null, fits: ViewFits = ALWAYS): SidebarView | null {
  const view = viewOf(state, tab);
  return view && fits(view) ? view : null;
}

function withView(state: SidebarState, tab: string | null, view: SidebarView | null, open = state.open): SidebarState {
  const id = key(tab);
  const same = id in state.views && state.views[id] === view;
  if (same && state.open === open) return state;
  return { ...state, open, views: same ? state.views : { ...state.views, [id]: view } };
}

function withList(state: SidebarState, tab: string | null, view: SidebarView | null): SidebarState {
  const id = key(tab);
  if ((state.lists[id] ?? null) === view) return state;
  const lists = { ...state.lists };
  if (view) lists[id] = view;
  else delete lists[id];
  return { ...state, lists };
}

function withOpen(state: SidebarState, open: boolean): SidebarState {
  return state.open === open ? state : { ...state, open };
}

function sameView(a: SidebarView | null, b: SidebarView | null): boolean {
  if (a === b) return true;
  if (!a || !b || a.kind !== b.kind) return false;
  if (isPaneView(a) && isPaneView(b)) return a.pane === b.pane;
  return notesWith(a) === notesWith(b);
}

/** Notes' Inspector-beside flag; null for any other view. */
function notesWith(view: SidebarView | null): boolean | null {
  return view?.kind === "notes" ? (view as { withInspector: boolean }).withInspector : null;
}

/** Show `view` on the tab and open the sidebar. A list becomes the tab's list. */
export function openView(state: SidebarState, tab: string | null, view: SidebarView): SidebarState {
  const remembered = isListView(view) ? withList(state, tab, view) : state;
  const current = viewOf(remembered, tab);
  return withView(remembered, tab, sameView(current, view) ? current : view, true);
}

/** Replace the pane object of `kind` in the tab's view and list without showing it. */
export function patchView(state: SidebarState, tab: string | null, kind: string, pane: Pane): SidebarState {
  const view: SidebarView = { kind, pane };
  const current = viewOf(state, tab);
  const list = listOf(state, tab);
  const patchCurrent = current?.kind === kind && isPaneView(current) && current.pane !== pane;
  const patchList = list?.kind === kind && isPaneView(list) && list.pane !== pane;
  let next = patchList ? withList(state, tab, view) : state;
  if (patchCurrent) next = withView(next, tab, view);
  return next;
}

function isHome(view: SidebarView | null, home: SidebarView): boolean {
  return view === null || view.kind === home.kind;
}

/**
 * The tab goes back to its home. A pane going away leaves every tab that
 * shows the same pane, so a closed list never comes back on a sibling tab;
 * the tabs' List glyph memory keeps it.
 */
function goHome(state: SidebarState, tab: string | null, shown: SidebarView | null): SidebarState {
  const next = withView(state, tab, null);
  if (!shown || !isPaneView(shown)) return next;
  let views: Record<string, SidebarView | null> | null = null;
  for (const [id, view] of Object.entries(next.views)) {
    if (!view || !isPaneView(view) || view.pane !== shown.pane) continue;
    views ??= { ...next.views };
    views[id] = null;
  }
  return views ? { ...next, views } : next;
}

/**
 * Close a view (its X, its lit glyph): the view showing gives way to the home.
 * Closing the home itself (the phone Inspector's X) hides the sidebar, and so
 * does any close with `hide` (the phone, where views are sheets). Notes with
 * Inspector beside it leaves Notes when the Inspector closes. A view not
 * showing stays as it is.
 */
export function closeView(
  state: SidebarState,
  tab: string | null,
  kind: string,
  fits: ViewFits = ALWAYS,
  home: SidebarView = INSPECTOR,
  hide = false,
): SidebarState {
  if (!state.open) return state;
  const shown = shownView(state, tab, fits);
  if (notesWith(shown) === true && kind === "inspector") {
    return withView(state, tab, { kind: "notes", withInspector: false });
  }
  if ((shown ?? home).kind !== kind) return state;
  if (hide || isHome(shown, home)) return withOpen(state, false);
  return goHome(state, tab, shown);
}

/**
 * The sidebar's one X, in the corner band beside the List glyph: closes what
 * shows. A list or any other view goes home, on every tab that shows it.
 * Notes alone closes and leaves the home. The home hides the sidebar, since
 * nothing lies beneath it; so does the home with Notes below it, where Notes
 * has its own X, and both come back together.
 */
export function closeShownView(
  state: SidebarState,
  tab: string | null,
  fits: ViewFits = ALWAYS,
  home: SidebarView = INSPECTOR,
): SidebarState {
  if (!state.open) return state;
  const shown = shownView(state, tab, fits);
  if (notesWith(shown) === true) return withOpen(state, false);
  if (notesWith(shown) === false) return withView(state, tab, null);
  if (isHome(shown, home)) return withOpen(state, false);
  return goHome(state, tab, shown);
}

/** Esc: the view showing gives way to the home; on the home nothing happens. */
export function showHome(state: SidebarState, tab: string | null, fits: ViewFits = ALWAYS, home: SidebarView = INSPECTOR): SidebarState {
  if (!state.open) return state;
  const shown = shownView(state, tab, fits);
  return isHome(shown, home) ? state : goHome(state, tab, shown);
}

/** The sash dragged shut (and the phone's chart changes): the sidebar hides, every tab's memory kept. */
export function closeSidebar(state: SidebarState): SidebarState {
  return withOpen(state, false);
}

/**
 * I, the Inspector glyph, a map's Map button and the ephemeris controls
 * button: always the Inspector (the tab's home). Over a list or any other
 * view, I goes home exactly as that view's X does; Notes alone gets the
 * Inspector beside it. With the home showing, I hides the sidebar. On a hidden
 * sidebar, I shows the home (Notes beside the Inspector stays); the last list
 * waits behind the List glyph.
 */
export function toggleInspector(
  state: SidebarState,
  tab: string | null,
  fits: ViewFits = ALWAYS,
  home: SidebarView = INSPECTOR,
): SidebarState {
  if (!state.open) {
    const last = viewOf(state, tab);
    return withView(state, tab, notesWith(last) === true && fits(last as SidebarView) ? last : null, true);
  }
  const shown = shownView(state, tab, fits);
  const withInspector = notesWith(shown);
  if (isHome(shown, home) || withInspector === true) return withOpen(state, false);
  if (withInspector === false) return withView(state, tab, { kind: "notes", withInspector: true });
  return goHome(state, tab, shown);
}

/** Show Inspector on `tab` (phone Inspector button): never closes it. */
export function showInspector(state: SidebarState, tab: string | null, fits: ViewFits = ALWAYS): SidebarState {
  if (state.open) {
    const shown = shownView(state, tab, fits);
    const withInspector = notesWith(shown);
    if (!shown || shown.kind === "inspector" || withInspector === true) return state;
    if (withInspector === false) return withView(state, tab, { kind: "notes", withInspector: true });
  }
  return withView(state, tab, INSPECTOR, true);
}

/**
 * The Notes glyph: Notes showing gives way to the home; otherwise Notes opens,
 * beside the Inspector when the tab is on its home (hidden or not).
 */
export function toggleNotes(state: SidebarState, tab: string | null, fits: ViewFits = ALWAYS): SidebarState {
  const shown = shownView(state, tab, fits);
  if (state.open && notesWith(shown) !== null) return withView(state, tab, null);
  const besideInspector = !shown || shown.kind === "inspector" || notesWith(shown) === true;
  return withView(state, tab, { kind: "notes", withInspector: besideInspector }, true);
}

/** The corner List glyph: shows the tab's last list; the list showing gives way to the home. */
export function toggleList(state: SidebarState, tab: string | null, fits: ViewFits = ALWAYS): SidebarState {
  const shown = state.open ? shownView(state, tab, fits) : null;
  if (shown && isListView(shown)) return goHome(state, tab, shown);
  const list = listOf(state, tab);
  return list && fits(list) ? openView(state, tab, list) : state;
}

/**
 * A chart tab becomes active. A tab visited before keeps its memory. A tab
 * never visited takes the view and list of the tab it came from when both
 * share a chart family, otherwise its family's last ones; with nothing
 * remembered an open sidebar continues Events (rebound) or Notes. A timed
 * row open (`inheritFrom`) shows the originating tab's view on the destination.
 */
export function activateTab(
  state: SidebarState,
  input: {
    from: string | null;
    to: string | null;
    owner: string | null;
    sameFamily: boolean;
    inheritFrom?: string | null;
    fits: ViewFits;
    eventsFor: (owner: string) => SidebarView | null;
  },
): SidebarState {
  const { from, to, owner, sameFamily, inheritFrom, fits, eventsFor } = input;
  let next = state;
  if (owner && to && next.lastTabByRadix[owner] !== to) {
    next = { ...next, lastTabByRadix: { ...next.lastTabByRadix, [owner]: to } };
  }
  const visited = key(to) in state.views;
  const fitting = (view: SidebarView | null) => (view && fits(view) ? view : null);
  const take = (source: string | null) =>
    withView(withList(next, to, fitting(listOf(state, source))), to, fitting(viewOf(state, source)));
  if (inheritFrom !== undefined && inheritFrom !== null && inheritFrom !== to) {
    if (!visited) return take(inheritFrom);
    const origin = fitting(viewOf(state, inheritFrom));
    return origin ? openView(next, to, origin) : next;
  }
  if (visited) return next;
  if (sameFamily) return take(from);
  const familyTab = owner ? state.lastTabByRadix[owner] : undefined;
  if (familyTab && (fitting(viewOf(state, familyTab)) || fitting(listOf(state, familyTab)))) return take(familyTab);
  const current = state.open ? viewOf(state, from) : null;
  if (current?.kind === "notes") return withView(next, to, current);
  const events = current && owner && current.kind === "chartEventsPane" ? eventsFor(owner) : null;
  return withView(next, to, events);
}

/**
 * Drop the memory of closed tabs and map every pane through `liveOf` (null
 * drops the view, a new object re-aims it). Unchanged input returns the same
 * state.
 */
export function pruneSidebar(
  state: SidebarState,
  ids: ReadonlySet<string>,
  liveOf: (pane: Pane) => Pane | null,
): SidebarState {
  // One answer per pane object: a tab's view and its list stay the same object.
  const answers = new Map<Pane, Pane | null>();
  const liveView = (view: SidebarView): SidebarView | null => {
    if (!isPaneView(view)) return view;
    if (!answers.has(view.pane)) answers.set(view.pane, liveOf(view.pane));
    const pane = answers.get(view.pane) ?? null;
    return pane === view.pane ? view : pane ? { kind: view.kind, pane } : null;
  };
  // A visited tab whose view died keeps an empty entry; a dead list is forgotten.
  const prune = (record: Readonly<Record<string, SidebarView | null>>, keepEmpty: boolean) => {
    let out: Record<string, SidebarView | null> | null = null;
    for (const [id, view] of Object.entries(record)) {
      if (id !== "" && !ids.has(id)) {
        out ??= { ...record };
        delete out[id];
        continue;
      }
      const live = view && liveView(view);
      if (live === view) continue;
      out ??= { ...record };
      if (live) out[id] = live;
      else if (keepEmpty) out[id] = null;
      else delete out[id];
    }
    return out;
  };
  const views = prune(state.views, true);
  const lists = prune(state.lists, false) as Record<string, SidebarView> | null;
  let lastTabByRadix: Record<string, string> | null = null;
  for (const [radix, tab] of Object.entries(state.lastTabByRadix)) {
    if (ids.has(radix) && ids.has(tab)) continue;
    lastTabByRadix ??= { ...state.lastTabByRadix };
    delete lastTabByRadix[radix];
  }
  if (!views && !lists && !lastTabByRadix) return state;
  return {
    ...state,
    views: views ?? state.views,
    lists: lists ?? state.lists,
    lastTabByRadix: lastTabByRadix ?? state.lastTabByRadix,
  };
}

/** What the sidebar shows on `tab`: nothing when hidden, else the tab's view or its home. */
export function projectSidebar(
  state: SidebarState,
  tab: string | null,
  fits: ViewFits = ALWAYS,
  home: SidebarView = INSPECTOR,
): { paneKind: string | null; pane: Pane | null; inspector: boolean; notes: boolean; lab: boolean } {
  if (!state.open) return { paneKind: null, pane: null, inspector: false, notes: false, lab: false };
  const view = shownView(state, tab, fits) ?? home;
  if (view.kind === "inspector") return { paneKind: null, pane: null, inspector: true, notes: false, lab: false };
  const withInspector = notesWith(view);
  if (withInspector !== null) return { paneKind: null, pane: null, inspector: withInspector, notes: true, lab: false };
  if (view.kind === "lab") return { paneKind: null, pane: null, inspector: false, notes: false, lab: true };
  return { paneKind: view.kind, pane: (view as { pane: Pane }).pane, inspector: false, notes: false, lab: false };
}
