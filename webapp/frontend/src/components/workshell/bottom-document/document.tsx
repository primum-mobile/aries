// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { flushSync } from "react-dom";

import type { ChartRenderSnapshot } from "@/lib/chart/types";
import { workspaceUpdateTableBinding, type GenericTablePayload } from "@/lib/daemon/client";
import { useLocale, useT } from "@/lib/i18n/i18n";
import { getCachedGenericTablePayload } from "@/lib/table/payload-cache";
import { useRetainedTablePayload } from "@/lib/table/use-retained-table-payload";
import { closeBottomPaneTile } from "@/stores/bottom-pane-document-store";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { DESIGN_TUNERS_ENABLED, useDesignTunerStore } from "@/stores/design-tuner-store";
import { useFrameLayoutStore } from "@/stores/frame-layout-store";
import { ContextMenuItem } from "@/components/ui/context-menu";

import { AsteroidSettingsButton, asteroidRowNumber, AsteroidTableSearch, useAsteroidRowRemoval } from "../asteroid-table-search";
import { GenericTableView, type PaneDocumentCursor, type PaneTableExport } from "../generic-table-view";
import { PaneCloseButton, PaneFullScreenButton } from "../pane-action-rail";
import { asTopicalCapability, TopicSelector } from "../sectioned-table-view";
import { SpeculumSourceContext } from "../speculum-source-context";
import { useSettledWorkspaceRefreshSeq } from "../step-refresh";
import { buildTableExportDocument, tableExportBaseName } from "../table-pdf-export";
import { TablePrecisionMenu, useTablePrecision } from "../table-precision-menu";
import { TextExportMenu } from "../text-export-actions";
import { DOCUMENT_HEAD, gatedRefreshSeq, isEmptyTilePayload, jumpTop } from "./document-model";
import {
  CustomTileView,
  DOC_GAP,
  DocGrid,
  FORM_TRACKS,
  Rail,
  TileTitle,
  TileView,
  buildTile,
  defForTracks,
  linkFamilyMembers,
  readDocPositions,
  useFontGeneration,
  useScrollSpy,
  type BuiltTile,
  type DocPositions,
} from "./kit";
import { createPlacer } from "./placer";
import { useTrackModeStore } from "./track-mode";
import { BottomPaneTrackTuner } from "./track-tuner";
import { tileDefFor } from "./tiles";

/*
 * The bottom pane displays its tables in one scrolling document. One
 * vertical scroller: a sticky tab rail with the pane's actions, the Speculum
 * unchanged at full width (GenericTableView → SpeculumPaneTable, its own
 * live stepping), then every open table as a framed tile of the form kit on
 * one grid of equal tracks (about 350 px), packed densely in list order.
 *
 * Loading and refresh: a tile loads (its own fetch and cache, the retained
 * table path) when it nears the viewport, one screen ahead; until then it
 * holds its last known or an estimated height, so a jump lands on its top
 * and nothing moves while others load. A tile on screen or within that look-
 * ahead follows the settled refresh (options, settled steps); one off screen
 * holds its rows, goes stale and reloads in place when it nears the viewport
 * again. No tile rides the step snapshot: the Speculum's step path is
 * unchanged. The grid re-packs only when its track count or a tile's
 * rendered height changes, and the section in view keeps its place across
 * any re-pack (scroll anchoring).
 *
 * Speed (immediate, never blank, fluid):
 * - Tracks are CSS widths (fixed, 340 px at the 12 px base; the dev panel's
 *   stretch variant shares the grid's width), so a resize renders nothing
 *   and, with fixed tracks, lays nothing out inside a tile. The placer
 *   (placer.ts) hears the grid's width and each tile's height from one
 *   ResizeObserver and moves tiles only when the track count or a height
 *   changes; React renders only where a tile's form changes (its fallback
 *   at one track).
 * - Rows are the Speculum's row unit in CSS (`--pane-doc-row`): nothing measured.
 * - One payload arriving rebuilds and re-renders its own tile only (the
 *   per-tile build cache; the Speculum, rail and other tiles are memoised).
 * - A time step changes text only: no height changes, so nothing is read or moved.
 * - Scrolling reads the scroll offset only: positions are read after a
 *   placement or once a size change rests (readDocPositions), tile bodies off
 *   screen are skipped (content-visibility).
 * Seams: the grid's width is the scroller's visible (client) width, and
 * positions are in its content coordinates, so a sideways scroll of the
 * Speculum does not move them; the rail has a leading slot (Rail `lead`);
 * `tiles` is the list this document shows (a per-chart filter goes upstream).
 */

const GUTTER = DOC_GAP;

/** Each tile's last rendered height per document, across mounts (a placeholder reserves it). */
const heightMemory = new Map<string, Map<string, number>>();
/** The grid's last track count as far as tile forms go (FORM_TRACKS at most): the pane's width belongs to the app. */
let lastFormTracks = FORM_TRACKS;
/** The refresh cursor each cached tile payload was loaded at (a reopen at the same cursor refetches nothing). */
const loadedSeq = new Map<string, number>();
/** Per document and tile: its build (rebuilt only when its own payload changes) and its family
 * link, across mounts. */
const buildCache = new Map<string, BuildEntry>();
const familyCache = new Map<string, { members: BuiltTile[]; linked: BuiltTile[] }>();
const MEMORY_MAX = 2000;

const heightsOf = (documentId: string) => {
  let heights = heightMemory.get(documentId);
  if (!heights) {
    heights = new Map();
    heightMemory.set(documentId, heights);
    while (heightMemory.size > 64) heightMemory.delete(heightMemory.keys().next().value as string);
  }
  return heights;
};

/** A memory map kept to its newest entries. */
function remember<V>(map: Map<string, V>, key: string, value: V) {
  map.delete(key);
  map.set(key, value);
  while (map.size > MEMORY_MAX) map.delete(map.keys().next().value as string);
}

/** Everything a custom tile's once-per-style reads depend on that the page's style decides. */
function readStyleKey(): string {
  if (typeof document === "undefined") return "";
  const root = document.documentElement;
  const style = getComputedStyle(root);
  return [
    root.dataset.styleHash, root.dataset.themePreset, root.classList.contains("dark"),
    style.getPropertyValue("--aries-font-size-base").trim(), style.getPropertyValue("--morinus-font-text").trim(),
  ].join("|");
}

type TileControlsContext = {
  documentId: string;
  payload: GenericTablePayload | undefined;
  refresh: (tableId: string, before: () => Promise<unknown>) => Promise<void>;
  onOpenAsteroidSettings?: () => void;
};

/** A tile's own controls in its title band, where the table has them. */
function TileControls({ tableId, documentId, payload, refresh, onOpenAsteroidSettings }: TileControlsContext & { tableId: string }) {
  if (tableId === "asteroids") {
    return (
      <>
        <AsteroidTableSearch />
        {onOpenAsteroidSettings ? <AsteroidSettingsButton onOpenSettings={onOpenAsteroidSettings} /> : null}
      </>
    );
  }
  const topical = tableId === "almuten_topical" ? asTopicalCapability(payload?.capabilities) : null;
  if (!topical) return null;
  return (
    <TopicSelector
      inline
      topical={topical}
      onBindingChange={(binding) => refresh(tableId, () => workspaceUpdateTableBinding(documentId, binding, tableId))}
    />
  );
}

const hasOwnControls = (tableId: string, payload: GenericTablePayload) =>
  tableId === "asteroids" || (tableId === "almuten_topical" && asTopicalCapability(payload.capabilities) !== null);

/** One tile's rows: the retained table path, refreshed only while `live`. A
 * tile whose cached rows were loaded at the current cursor fetches nothing on
 * mount (a reopen shows them and stays quiet until the cursor moves). */
const TileLoader = React.memo(function TileLoader({ tableId, documentId, parentDocumentId, live, onPayload, onRefresher }: {
  tableId: string;
  documentId: string;
  parentDocumentId?: string | null;
  live: boolean;
  onPayload: (tableId: string, payload: GenericTablePayload) => void;
  onRefresher: (tableId: string, refresh: ((before: () => Promise<unknown>) => Promise<unknown>) | null) => void;
}) {
  const lastSessionChange = useDaemonWorkspaceStore((s) => s.lastSessionChange);
  const lastOptionsChange = useDaemonWorkspaceStore((s) => s.lastRetainedDataOptionsChange);
  const seq = useSettledWorkspaceRefreshSeq({ documentId, parentDocumentId, lastSessionChange, lastOptionsChange });
  const [held, setHeld] = React.useState(seq);
  const gate = gatedRefreshSeq(seq, live, held);
  if (gate.held !== held) setHeld(gate.held);
  const key = `${documentId}\u0000${tableId}`;
  const [mount] = React.useState(() => {
    const cached = getCachedGenericTablePayload(tableId, documentId);
    return { cached, fetch: !(cached && loadedSeq.get(key) === gate.seq) };
  });
  const { payload, refresh } = useRetainedTablePayload(tableId, documentId, gate.seq, undefined, false, { fetchOnMount: mount.fetch });
  // The cursor the latest fetch was started at (a payload that arrives belongs to it).
  const requested = React.useRef(gate.seq);
  React.useEffect(() => { requested.current = gate.seq; }, [gate.seq]);
  React.useEffect(() => {
    if (!payload) return;
    if (payload !== mount.cached || !mount.fetch) loadedSeq.set(key, requested.current);
    onPayload(tableId, payload);
  }, [key, mount, onPayload, payload, tableId]);
  React.useEffect(() => {
    onRefresher(tableId, refresh);
    return () => onRefresher(tableId, null);
  }, [onRefresher, refresh, tableId]);
  return null;
});

/** The section in view, for the rail's actions only (no document render). */
function createActiveSection(initial: string) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: string) => {
      if (next === value) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

type ActiveSection = ReturnType<typeof createActiveSection>;

const NO_CURSOR: PaneDocumentCursor = { text: "", reserve: [] };

/** The head's moment, for the rail's chart label only (no document render). */
function createCursor() {
  let value = NO_CURSOR;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: PaneDocumentCursor) => {
      if (next.text === value.text && next.reserve.join("\n") === value.reserve.join("\n")) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
  };
}

type DocumentCursor = ReturnType<typeof createCursor>;

/** Absent values are never shown. */
const present = (value: string | undefined) => {
  const text = value?.trim();
  return text && text !== "—" && text !== "--" ? text : undefined;
};

/** Which chart and moment the document shows, at the rail's leading end: the
 * chart's name, its kind (the status line's fields) and the Speculum's own
 * moment (the daemon's `cursorText`). A step repaints this label only; the
 * date keeps one width (its reserve drawn invisibly beneath it), so a step
 * moves nothing. The name gives way first, then the kind; the date never. */
function RailContext({ cursor }: { cursor: DocumentCursor }) {
  const source = React.useContext(SpeculumSourceContext);
  const moment = React.useSyncExternalStore(cursor.subscribe, cursor.get, cursor.get);
  const name = present(source.name);
  const kind = present(source.kind);
  const date = present(moment.text);
  const full = [name, kind, date].filter(Boolean).join(" · ");
  if (!full) return null;
  return (
    <div className="aries-pane-doc-context" data-doc-context="" title={full}>
      {name ? <span data-part="name">{name}</span> : null}
      {kind ? <span data-part="kind">{kind}</span> : null}
      {date ? (
        <span data-part="date">
          <span className="aries-pane-doc-context-date">
            {/* Drawn by CSS (`::before`), so the reserve never copies. */}
            {moment.reserve.map((form) => <span key={form} aria-hidden data-form={form} />)}
            <span>{date}</span>
          </span>
        </span>
      ) : null}
    </div>
  );
}

/** The pane's actions at the rail's end: export (the table in view), full
 * screen, close. */
function RailActions({ active, payloads, documentId, headExport }: {
  active: ActiveSection;
  payloads: Record<string, GenericTablePayload>;
  documentId: string;
  headExport: React.RefObject<PaneTableExport | null>;
}) {
  const t = useT();
  const id = React.useSyncExternalStore(active.subscribe, active.get, active.get);
  const full = useFrameLayoutStore((s) => s.bottomPaneFull);
  const setFull = useFrameLayoutStore((s) => s.setBottomPaneFull);
  const close = useFrameLayoutStore((s) => s.closeBottomPane);
  const tile = id === DOCUMENT_HEAD ? undefined : payloads[id];
  // The Speculum as shown (its layers and order) comes from its own view.
  const head = id === DOCUMENT_HEAD ? getCachedGenericTablePayload(DOCUMENT_HEAD, documentId) : null;
  return (
    <>
      {tile ? (
        <TextExportMenu
          sourceName={tile.sourceName}
          fileStem={tableExportBaseName(tile.title)}
          buildDocument={() => buildTableExportDocument(tile, tile.rows)}
        />
      ) : head ? (
        <TextExportMenu
          sourceName={head.sourceName}
          fileStem={tableExportBaseName(head.title)}
          buildDocument={() => headExport.current?.buildDocument() ?? buildTableExportDocument(head, head.rows)}
        />
      ) : null}
      <PaneFullScreenButton
        full={full}
        onToggle={() => setFull(!full)}
        label={t(full ? "bottomPane.exitFullScreen" : "bottomPane.fullScreen")}
      />
      <PaneCloseButton onClose={close} closeLabel={t("bottomPane.close")} />
    </>
  );
}

/** The Speculum at the document's head: re-renders only for its own inputs
 * (its rows step live on their own path), never for a tile's payload. */
const HeadSection = React.memo(function HeadSection({ documentId, parentDocumentId, hostChart, pane, label }: {
  documentId: string;
  parentDocumentId?: string | null;
  hostChart: ChartRenderSnapshot | null;
  pane: React.ComponentProps<typeof GenericTableView>["pane"];
  label?: string;
}) {
  return (
    <section className="aries-pane-doc-spec" data-doc-tile={DOCUMENT_HEAD} aria-label={label}>
      <GenericTableView documentId={documentId} parentDocumentId={parentDocumentId} tableId={DOCUMENT_HEAD} hostChart={hostChart} pane={pane} />
    </section>
  );
});

type BuildEntry = { payload: GenericTablePayload; def: ReturnType<typeof tileDefFor>; title: string; locale: string; tile: BuiltTile };

export function BottomPaneDocument({ documentId, parentDocumentId, chart, tiles, head, onOpenAsteroidSettings }: {
  documentId: string;
  parentDocumentId?: string | null;
  chart: ChartRenderSnapshot | null;
  /** The open tiles, in order (the daemon's `bottomPaneDocument`). */
  tiles: readonly string[];
  /** The Speculum heads the document (a PDs-in-Chart chart's is its directed speculum). */
  head: boolean;
  onOpenAsteroidSettings?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const precision = useTablePrecision();
  const scrollerRef = React.useRef<HTMLDivElement>(null);
  const railRef = React.useRef<HTMLDivElement>(null);
  const sectionRef = React.useRef<HTMLDivElement>(null);
  const picked = React.useRef<string | null>(null);
  const headExport = React.useRef<PaneTableExport | null>(null);
  const [active] = React.useState(() => createActiveSection(head ? DOCUMENT_HEAD : tiles[0] ?? ""));
  const [cursor] = React.useState(createCursor);
  const railLead = React.useMemo(() => <RailContext cursor={cursor} />, [cursor]);
  // Without the Speculum at its head the document has no moment of its own.
  React.useLayoutEffect(() => { if (!head) cursor.set(NO_CURSOR); }, [cursor, head]);
  const setSection = useFrameLayoutStore((s) => s.setBottomPaneSection);
  const jump = useFrameLayoutStore((s) => s.bottomPaneJump);
  const trackMode = useTrackModeStore((s) => s.mode);
  const trackPx = useTrackModeStore((s) => s.trackPx);
  const tunerOpen = useDesignTunerStore((s) => s.open);

  // ---- Rows: each tile's own fetch and cache, loaded near the viewport ----
  const [payloads, setPayloads] = React.useState<Record<string, GenericTablePayload>>(() => {
    const cached: Record<string, GenericTablePayload> = {};
    for (const id of tiles) {
      const payload = getCachedGenericTablePayload(id, documentId);
      if (payload) cached[id] = payload;
    }
    return cached;
  });
  const onPayload = React.useCallback((id: string, payload: GenericTablePayload) => {
    setPayloads((prev) => (prev[id] === payload ? prev : { ...prev, [id]: payload }));
  }, []);
  const refreshers = React.useRef(new Map<string, (before: () => Promise<unknown>) => Promise<unknown>>());
  const onRefresher = React.useCallback((id: string, refresh: ((before: () => Promise<unknown>) => Promise<unknown>) | null) => {
    if (refresh) refreshers.current.set(id, refresh);
    else refreshers.current.delete(id);
  }, []);
  const refreshTile = React.useCallback(async (id: string, before: () => Promise<unknown>) => {
    const refresh = refreshers.current.get(id);
    if (refresh) await refresh(before);
    else await before();
  }, []);
  // Tiles near the viewport (one screen of look-ahead) and every tile ever near.
  const [near, setNear] = React.useState<ReadonlySet<string>>(() => new Set());
  // A cached tile paints its rows at once; its loader (and refresh) waits until it nears the viewport.
  const [loaded, setLoaded] = React.useState<ReadonlySet<string>>(() => new Set());

  // Asteroid rows the user removed stay hidden until the daemon's list says so.
  const asteroidRemoval = useAsteroidRowRemoval(payloads.asteroids?.rows);
  const asteroids = payloads.asteroids;
  const shownAsteroids = React.useMemo(() => {
    if (!asteroids || asteroidRemoval.hidden.size === 0) return asteroids;
    return { ...asteroids, rows: asteroids.rows.filter((row) => !asteroidRemoval.hidden.has(asteroidRowNumber(row) ?? Number.NaN)) };
  }, [asteroidRemoval.hidden, asteroids]);

  // ---- Style: the custom tiles' key for their once-per-style reads ----
  const fontGeneration = useFontGeneration();
  const [themeKey, setThemeKey] = React.useState(readStyleKey);
  React.useEffect(() => {
    const root = document.documentElement;
    const observer = new MutationObserver(() => setThemeKey(readStyleKey()));
    observer.observe(root, { attributes: true, attributeFilter: ["class", "style", "data-style-hash", "data-theme-preset"] });
    return () => observer.disconnect();
  }, []);
  const styleKey = `${themeKey}|${fontGeneration}`;

  // ---- Placement: the placer moves tiles; React hears only a change of form ----
  // (a tile's fallback or its blocks where the grid has fewer tracks than its span).
  const [formTracks, setFormTracks] = React.useState(lastFormTracks);
  const heights = heightsOf(documentId);
  const [placer] = React.useState(() => createPlacer({ gap: GUTTER, heights }));

  // ---- Tiles: built from their payloads, each only when its own payload changes ----
  // A custom tile that cannot be one track wide shows its kit form there.
  const built = React.useMemo(() => {
    const own: BuiltTile[] = [];
    for (const id of tiles) {
      const payload = id === "asteroids" ? shownAsteroids : payloads[id];
      if (!payload || isEmptyTilePayload(payload, hasOwnControls(id, payload))) continue;
      const def = defForTracks(tileDefFor(id), formTracks);
      const title = t(`table.${id}`);
      const cacheKey = `${documentId}\u0000${id}`;
      const entry = buildCache.get(cacheKey);
      if (entry && entry.payload === payload && entry.def === def && entry.title === title && entry.locale === locale) {
        own.push(entry.tile);
        continue;
      }
      // A custom tile reads its own payload; the map is the one at its build.
      const tile = buildTile(def, payload, title, payloads, locale);
      remember(buildCache, cacheKey, { payload, def, title, locale, tile });
      own.push(tile);
    }
    // Families share a width reserve: re-linked only when a member changed.
    const groups = new Map<string, BuiltTile[]>();
    for (const tile of own) if (tile.def.family) groups.set(tile.def.family, [...(groups.get(tile.def.family) ?? []), tile]);
    const linked = new Map<BuiltTile, BuiltTile>();
    for (const [family, members] of groups) {
      const familyKey = `${documentId}\u0000${family}`;
      const cached = familyCache.get(familyKey);
      const same = cached && cached.members.length === members.length && cached.members.every((tile, i) => tile === members[i]);
      const out = same ? cached.linked : linkFamilyMembers(members);
      if (!same) remember(familyCache, familyKey, { members, linked: out });
      out.forEach((tile, i) => linked.set(members[i], tile));
    }
    return own.map((tile) => linked.get(tile) ?? tile);
  }, [documentId, formTracks, locale, payloads, shownAsteroids, t, tiles]);
  const builtById = React.useMemo(() => new Map(built.map((tile) => [tile.def.id, tile])), [built]);
  const shownIds = React.useMemo(() => tiles.filter((id) => {
    const payload = payloads[id];
    return !payload || builtById.has(id);
  }), [builtById, payloads, tiles]);
  const shownKey = shownIds.join(",");
  const railIds = React.useMemo(() => [...(head ? [DOCUMENT_HEAD] : []), ...shownKey.split(",").filter(Boolean)], [head, shownKey]);
  const titles = React.useMemo(() => Object.fromEntries(railIds.map((id) => [id, t(`table.${id}`)])), [railIds, t]);

  // ---- Near the viewport: load, and follow refreshes ----
  const nearWatch = React.useRef({ observer: null as IntersectionObserver | null, elements: new Map<string, Element>() });
  React.useLayoutEffect(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const observer = new IntersectionObserver((entries) => {
      setNear((prev) => {
        let next: Set<string> | null = null;
        for (const entry of entries) {
          const id = (entry.target as HTMLElement).dataset.docTile;
          if (!id || nearWatch.current.elements.get(id) !== entry.target) continue;
          if (entry.isIntersecting === prev.has(id)) continue;
          next ??= new Set(prev);
          if (entry.isIntersecting) next.add(id);
          else next.delete(id);
        }
        return next ?? prev;
      });
    }, { root: scroller, rootMargin: "100% 0px 100% 0px" });
    const watch = nearWatch.current;
    watch.observer = observer;
    return () => {
      observer.disconnect();
      watch.observer = null;
      watch.elements.clear();
    };
  }, []);
  // Each commit: watch the tiles' current elements (a placeholder replaced by
  // its tile is a new element); nothing is re-observed that did not change.
  React.useLayoutEffect(() => {
    const grid = sectionRef.current;
    const watch = nearWatch.current;
    const observer = watch.observer;
    if (!grid || !observer) return;
    const seen = new Set<string>();
    for (const element of grid.querySelectorAll<HTMLElement>("[data-doc-tile]")) {
      const id = element.dataset.docTile!;
      seen.add(id);
      const old = watch.elements.get(id);
      if (old === element) continue;
      if (old) observer.unobserve(old);
      watch.elements.set(id, element);
      observer.observe(element);
    }
    for (const [id, element] of watch.elements) {
      if (seen.has(id)) continue;
      observer.unobserve(element);
      watch.elements.delete(id);
    }
  });
  if ([...near].some((id) => !loaded.has(id))) setLoaded(new Set([...loaded, ...near]));

  // ---- Scroll: the rail follows, the section in view keeps its place ----
  const positions = React.useRef<DocPositions | null>(null);
  const anchor = React.useRef<{ id: string; offset: number } | null>(null);
  const sectionTimer = React.useRef(0);
  const onActive = React.useCallback((id: string) => {
    active.set(id);
    // The store (persisted) hears the section once the scroll rests on it.
    window.clearTimeout(sectionTimer.current);
    sectionTimer.current = window.setTimeout(() => setSection(id), 150);
  }, [active, setSection]);
  React.useEffect(() => () => {
    window.clearTimeout(sectionTimer.current);
    setSection(active.get());
  }, [active, setSection]);
  // The scroll offset the document itself last set (a jump or an anchor hold).
  const ownTop = React.useRef<number | null>(null);
  const onFrame = React.useCallback((scrollTop: number, pos: DocPositions) => {
    // After a jump its target is the anchor until a hand scroll, or any
    // scroll the document did not make itself (a scroll into view, a
    // scrollbar drag): the section then in view becomes the anchor.
    if (picked.current && ownTop.current !== null && Math.abs(scrollTop - ownTop.current) > 1) picked.current = null;
    if (picked.current) return;
    const below = pos.rail + GUTTER;
    for (const tile of pos.tiles) {
      if (tile.bottom - scrollTop > below) {
        anchor.current = { id: tile.id, offset: tile.top - scrollTop };
        return;
      }
    }
  }, []);
  useScrollSpy(scrollerRef, railRef, picked, { gutter: GUTTER, tabsKey: railIds.join(","), onActive, onFrame, positions });
  // Where to scroll: on open, the section opened (or the one last in view);
  // then each new jump request (a table opened, a tab clicked).
  const [initialTarget] = React.useState(() => jump?.id ?? useFrameLayoutStore.getState().bottomPaneSection);
  const pendingJump = React.useRef<string | null>(null);
  const lastJumpSeq = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    if (lastJumpSeq.current === null) {
      lastJumpSeq.current = jump?.seq ?? 0;
      pendingJump.current = initialTarget;
    } else if (jump && jump.seq !== lastJumpSeq.current) {
      lastJumpSeq.current = jump.seq;
      pendingJump.current = jump.id;
    }
  }, [initialTarget, jump]);
  // After a placement or a jump request (never on a step or a scroll frame):
  // the positions in one batch of reads, then at most one scroll write.
  const settle = React.useCallback(() => {
    const scroller = scrollerRef.current;
    if (!scroller) return;
    const fresh = readDocPositions(scroller, railRef.current);
    positions.current = fresh;
    const at = (id: string) => fresh.tiles.find((tile) => tile.id === id);
    const target = pendingJump.current;
    if (target) {
      const element = at(target);
      const ids = scroller.querySelectorAll<HTMLElement>(".aries-pane-doc-grid > [data-doc-tile]");
      const first = target === DOCUMENT_HEAD || (!head && ids[0]?.dataset.docTile === target);
      // Before its first placement a tile has no place yet (the grid has no tracks).
      const placed = target === DOCUMENT_HEAD || placer.columns() > 0;
      if (element && placed) {
        scroller.scrollTop = jumpTop(element.top, fresh.rail, GUTTER, first);
        ownTop.current = scroller.scrollTop;
        picked.current = target;
        scroller.dispatchEvent(new Event("scroll"));
        anchor.current = { id: target, offset: element.top - scroller.scrollTop };
        pendingJump.current = null;
      } else if (!element && placer.columns() > 0) {
        // A tile that is not in the document (empty, closed) is no target.
        pendingJump.current = null;
      }
      return;
    }
    // A re-pack (a tile loaded, grew, came or went) keeps the section in view in place.
    const held = anchor.current;
    const element = held ? at(held.id) : undefined;
    if (held && element) {
      const drift = element.top - scroller.scrollTop - held.offset;
      if (Math.abs(drift) >= 0.5) {
        scroller.scrollTop += drift;
        ownTop.current = scroller.scrollTop;
      }
    }
  }, [head, placer]);
  React.useLayoutEffect(() => {
    placer.listen({
      onColumns: (n) => {
        const next = Math.min(n, FORM_TRACKS);
        lastFormTracks = next;
        if (next === formTracks) return;
        // In the observer's callback, before paint: the new form in the same frame.
        flushSync(() => setFormTracks(next));
      },
      onPlaced: settle,
    });
  }, [formTracks, placer, settle]);
  React.useLayoutEffect(() => {
    if (pendingJump.current) settle();
  }, [jump?.seq, settle, shownKey]);

  const onPick = React.useCallback((id: string) => {
    useFrameLayoutStore.getState().openBottomPane(id);
  }, []);

  // ---- Right-click: the table's precision; an asteroid row's removal ----
  const [contextRow, setContextRow] = React.useState<{ tile: string; row: string } | null>(null);
  const trackContextRow = (event: React.MouseEvent) => {
    const target = event.target instanceof Element ? event.target : null;
    const row = target?.closest("[data-row-id]")?.getAttribute("data-row-id");
    const tile = target?.closest<HTMLElement>("[data-doc-tile]")?.dataset.docTile;
    setContextRow(row && tile ? { tile, row } : null);
  };
  const contextAsteroidRow = contextRow?.tile === "asteroids" ? payloads.asteroids?.rows.find((row) => row.id === contextRow.row) : undefined;
  const contextAsteroid = asteroidRowNumber(contextAsteroidRow);
  const asteroidName = contextAsteroidRow?.meta?.asteroidName;
  const rowItems = contextAsteroid !== null ? (
    <ContextMenuItem onClick={() => asteroidRemoval.remove(contextAsteroid)}>
      {t("table.removeAsteroid", { name: typeof asteroidName === "string" && asteroidName ? asteroidName : String(contextAsteroid) })}
    </ContextMenuItem>
  ) : undefined;

  const headPane = React.useMemo(() => ({
    onClose: () => useFrameLayoutStore.getState().closeBottomPane(),
    closeLabel: t("bottomPane.close"),
    onDocumentExport: (next: PaneTableExport) => { headExport.current = next; },
    onDocumentCursor: cursor.set,
  }), [cursor, t]);
  const closeLabel = (id: string) => t("bottomPane.doc.closeTable", { table: titles[id] ?? t(`table.${id}`) });
  const closers = React.useMemo(() => new Map(tiles.map((id) => [id, () => closeBottomPaneTile(id)])), [tiles]);
  // A tile's controls (only two tables have them): a new element only when its own payload changes.
  const asteroidPayload = payloads.asteroids;
  const topicalPayload = payloads.almuten_topical;
  const asteroidControls = React.useMemo(() => (asteroidPayload && hasOwnControls("asteroids", asteroidPayload)
    ? <TileControls tableId="asteroids" documentId={documentId} payload={asteroidPayload} refresh={refreshTile} onOpenAsteroidSettings={onOpenAsteroidSettings} />
    : undefined), [asteroidPayload, documentId, onOpenAsteroidSettings, refreshTile]);
  const topicalControls = React.useMemo(() => (topicalPayload && hasOwnControls("almuten_topical", topicalPayload)
    ? <TileControls tableId="almuten_topical" documentId={documentId} payload={topicalPayload} refresh={refreshTile} onOpenAsteroidSettings={onOpenAsteroidSettings} />
    : undefined), [documentId, onOpenAsteroidSettings, refreshTile, topicalPayload]);
  const controlsFor = (id: string) => (id === "asteroids" ? asteroidControls : id === "almuten_topical" ? topicalControls : undefined);
  const railActions = React.useMemo(
    () => <RailActions active={active} payloads={payloads} documentId={documentId} headExport={headExport} />,
    [active, documentId, payloads],
  );
  const hostChart = chart?.document?.documentId === documentId ? chart : null;

  return (
    <div className="aries-pane-doc font-morinus-text" data-pane-fill="" data-bottom-pane-document-view="">
      <div ref={scrollerRef} className="aries-pane-doc-scroller" data-pane-scroller="">
        <Rail
          ids={railIds}
          titles={titles}
          onPick={onPick}
          railRef={railRef}
          label={t("bottomPane.doc.tabs")}
          actions={railActions}
          lead={railLead}
        />
        {head ? (
          <HeadSection documentId={documentId} parentDocumentId={parentDocumentId} hostChart={hostChart} pane={headPane} label={titles[DOCUMENT_HEAD]} />
        ) : null}
        <TablePrecisionMenu rowItems={rowItems}>
          <div ref={sectionRef} className="aries-pane-doc-section" onContextMenuCapture={trackContextRow}>
            <DocGrid placer={placer} track={trackMode} trackPx={trackPx}>
              {shownIds.map((id) => {
                const tile = builtById.get(id);
                if (tile?.def.render) {
                  return <CustomTileView key={id} tile={tile} framed styleKey={styleKey} closeLabel={closeLabel(id)} onClose={closers.get(id)} />;
                }
                if (tile) {
                  return <TileView key={id} tile={tile} framed precision={precision} closeLabel={closeLabel(id)} onClose={closers.get(id)} controls={controlsFor(id)} />;
                }
                // Not loaded yet: its frame at its last rendered height (else the CSS estimate).
                const known = heights.get(id);
                return (
                  <section
                    key={id}
                    className="aries-pane-doc-tile"
                    data-doc-tile={id}
                    // Until its rows come: its remembered natural width (placer.ts), else
                    // its definition's span in the first design's tracks (two narrow ones each).
                    data-span={2 * tileDefFor(id).span.preferred}
                    data-framed=""
                    data-doc-reserve=""
                    style={known ? { height: known } : undefined}
                  >
                    <TileTitle title={titles[id] ?? t(`table.${id}`)} closeLabel={closeLabel(id)} onClose={closers.get(id)} />
                    <div className="aries-pane-doc-body" />
                  </section>
                );
              })}
            </DocGrid>
          </div>
        </TablePrecisionMenu>
      </div>
      {DESIGN_TUNERS_ENABLED && tunerOpen ? <BottomPaneTrackTuner /> : null}
      {tiles.filter((id) => loaded.has(id)).map((id) => (
        <TileLoader
          key={`${documentId}:${id}`}
          tableId={id}
          documentId={documentId}
          parentDocumentId={parentDocumentId}
          live={near.has(id)}
          onPayload={onPayload}
          onRefresher={onRefresher}
        />
      ))}
    </div>
  );
}
