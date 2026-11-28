// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The development dev-panel dock (see components/workshell/dev-panel.tsx):
// every mounted dev panel is one tab of a single floating dock. This module
// keeps which panels are mounted, the open tab, collapsed state and the
// dock's offset from its home corner, and remembers the layout in
// localStorage. Best-effort storage: a dev-only convenience, so any storage
// failure falls back to the default layout.

export type DevPanelWidth = "narrow" | "wide";

export type DevDockLayout = Readonly<{
  collapsed: boolean;
  x: number;
  y: number;
  /** The tab last opened; null until one is picked. */
  active: string | null;
}>;

export type DevDockPanel = Readonly<{ id: string; titleKey: string; width: DevPanelWidth }>;

export type DevDockState = Readonly<{
  panels: readonly DevDockPanel[];
  layout: DevDockLayout;
  /** The dock body element the open tab portals its content into. */
  slot: HTMLElement | null;
}>;

export const DEV_DOCK_DEFAULT_LAYOUT: DevDockLayout = Object.freeze({ collapsed: false, x: 0, y: 0, active: null });

// Offsets measure from the left-centre home (the earlier bottom-right one
// lived under "aries.devPanel.dock").
export const DEV_DOCK_STORAGE_KEY = "aries.devPanel.dockLayout";

function finite(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Any malformed stored value reads as the default layout. */
export function parseDevDockLayout(raw: string | null): DevDockLayout {
  if (!raw) return DEV_DOCK_DEFAULT_LAYOUT;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object") return DEV_DOCK_DEFAULT_LAYOUT;
    const record = value as Record<string, unknown>;
    return {
      collapsed: record.collapsed === true,
      x: finite(record.x),
      y: finite(record.y),
      active: typeof record.active === "string" && record.active ? record.active : null,
    };
  } catch {
    return DEV_DOCK_DEFAULT_LAYOUT;
  }
}

/** The dock always opens expanded; position and open tab are remembered. */
function readDevDockLayout(): DevDockLayout {
  try {
    return { ...parseDevDockLayout(window.localStorage.getItem(DEV_DOCK_STORAGE_KEY)), collapsed: false };
  } catch {
    return DEV_DOCK_DEFAULT_LAYOUT;
  }
}

function writeDevDockLayout(layout: DevDockLayout): void {
  try {
    window.localStorage.setItem(DEV_DOCK_STORAGE_KEY, JSON.stringify(layout));
  } catch {
    // Storage may be unavailable; the dock still works for this session.
  }
}

/** The open tab: the remembered one while it is mounted, else the first. */
export function activeDevPanelId(state: Pick<DevDockState, "panels" | "layout">): string | null {
  const { panels, layout } = state;
  if (layout.active && panels.some((panel) => panel.id === layout.active)) return layout.active;
  return panels[0]?.id ?? null;
}

/** The dock takes the widest mounted panel's width. */
export function devDockWidth(panels: readonly DevDockPanel[]): DevPanelWidth {
  return panels.some((panel) => panel.width === "wide") ? "wide" : "narrow";
}

/** A pure store, so tests can drive it without a window. */
export function createDevDockStore(load: () => DevDockLayout, save: (layout: DevDockLayout) => void) {
  let state: DevDockState | null = null;
  const listeners = new Set<() => void>();
  const current = (): DevDockState => (state ??= { panels: [], layout: load(), slot: null });
  const set = (next: DevDockState) => {
    state = next;
    for (const listener of listeners) listener();
  };
  const setLayout = (patch: Partial<DevDockLayout>) => {
    const prev = current();
    const layout = { ...prev.layout, ...patch };
    if (Object.keys(patch).every((key) => prev.layout[key as keyof DevDockLayout] === layout[key as keyof DevDockLayout])) return;
    save(layout);
    set({ ...prev, layout });
  };
  return {
    getSnapshot: current,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    /** Mounted panels keep their mount order; a remount keeps its place. */
    register(panel: DevDockPanel) {
      const prev = current();
      const index = prev.panels.findIndex((entry) => entry.id === panel.id);
      if (index >= 0) {
        const entry = prev.panels[index];
        if (entry.titleKey === panel.titleKey && entry.width === panel.width) return;
        set({ ...prev, panels: prev.panels.map((item, i) => (i === index ? panel : item)) });
        return;
      }
      set({ ...prev, panels: [...prev.panels, panel] });
    },
    unregister(id: string) {
      const prev = current();
      if (!prev.panels.some((panel) => panel.id === id)) return;
      const panels = prev.panels.filter((panel) => panel.id !== id);
      // The last panel going closes the dock: it opens expanded next time.
      const layout = panels.length === 0 && prev.layout.collapsed ? { ...prev.layout, collapsed: false } : prev.layout;
      set({ ...prev, panels, layout });
    },
    /** Picking a tab opens the dock on it. */
    select(id: string) {
      setLayout({ active: id, collapsed: false });
    },
    setCollapsed(collapsed: boolean) {
      setLayout({ collapsed });
    },
    setOffset(x: number, y: number) {
      setLayout({ x, y });
    },
    setSlot(slot: HTMLElement | null) {
      const prev = current();
      if (prev.slot !== slot) set({ ...prev, slot });
    },
  };
}

export type DevDockStore = ReturnType<typeof createDevDockStore>;

export const devDockStore: DevDockStore = createDevDockStore(readDevDockLayout, writeDevDockLayout);
