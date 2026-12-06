// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Right sidebar band trial (development builds, Shift+Cmd+D): two ways of
// closing the empty band above a pane's title, against the shipped layout.
// "title" moves the pane's title row up into the band between the corner
// glyphs and the titlebar glyph cluster; "pull" keeps the band and drops the
// header's own top padding. "off" is the shipped layout and the default.
// The same panel tunes the corner X: its size, its tone and the gap after it.

import { create } from "zustand";

import { useMobileLayout } from "@/hooks/use-mobile-layout";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

export type SidebarBandVariant = "off" | "title" | "pull";

const STORAGE_KEY = "aries.designTuner.sidebarBand";

function readVariant(): SidebarBandVariant {
  if (!DESIGN_TUNERS_ENABLED) return "off";
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw === "title" || raw === "pull" ? raw : "off";
  } catch {
    return "off";
  }
}

/**
 * The band's tuned lengths: the corner X's size (px), its tone (% of the text
 * colour) and the gap to the List glyph (px); the gap between titlebar glyphs
 * (px) and the extra gap before Settings (px, 0 = equal spacing).
 */
export type SidebarCloseTune = { size: number; tone: number; gap: number; pitch: number; extra: number };
export type SidebarCloseTuneKey = keyof SidebarCloseTune;

/** The shipped values; globals.css carries the same three tokens. */
export const SIDEBAR_CLOSE_DEFAULTS: SidebarCloseTune = { size: 12, tone: 20, gap: 8, pitch: 4, extra: 10 };

const CLOSE_STORAGE_KEY = "aries.designTuner.sidebarClose";
const CLOSE_TOKENS: Record<"size" | "tone" | "gap" | "pitch", { name: string; unit: string }> = {
  size: { name: "--aries-sidebar-close-icon-size", unit: "px" },
  tone: { name: "--aries-sidebar-close-tone", unit: "%" },
  gap: { name: "--aries-sidebar-corner-gap", unit: "px" },
  pitch: { name: "--aries-titlebar-cluster-gap", unit: "px" },
};
// The group gap is the glyph gap plus the extra gap before Settings.
const GROUP_GAP_TOKEN = "--aries-titlebar-group-gap";

function readCloseTune(): SidebarCloseTune {
  if (!DESIGN_TUNERS_ENABLED) return SIDEBAR_CLOSE_DEFAULTS;
  try {
    const raw = JSON.parse(window.localStorage.getItem(CLOSE_STORAGE_KEY) ?? "{}") as Partial<SidebarCloseTune>;
    const tune = { ...SIDEBAR_CLOSE_DEFAULTS };
    for (const key of Object.keys(tune) as SidebarCloseTuneKey[]) {
      const value = raw[key];
      if (typeof value === "number" && Number.isFinite(value)) tune[key] = value;
    }
    return tune;
  } catch {
    return SIDEBAR_CLOSE_DEFAULTS;
  }
}

/** A trial value overrides its token on <html>; the shipped value leaves the stylesheet's. */
function applyCloseTune(tune: SidebarCloseTune) {
  const root = document.documentElement.style;
  for (const key of Object.keys(CLOSE_TOKENS) as (keyof typeof CLOSE_TOKENS)[]) {
    const { name, unit } = CLOSE_TOKENS[key];
    if (tune[key] === SIDEBAR_CLOSE_DEFAULTS[key]) root.removeProperty(name);
    else root.setProperty(name, `${tune[key]}${unit}`);
  }
  const shippedGroupGap = tune.pitch === SIDEBAR_CLOSE_DEFAULTS.pitch && tune.extra === SIDEBAR_CLOSE_DEFAULTS.extra;
  if (shippedGroupGap) root.removeProperty(GROUP_GAP_TOKEN);
  else root.setProperty(GROUP_GAP_TOKEN, `${tune.pitch + tune.extra}px`);
}

/** The glyph trial: the candidate id picked per glyph (components/workshell/titlebar-glyphs.tsx). */
export const TITLEBAR_GLYPH_SLOTS = [
  "sidebarToggle", "editChart", "close", "list", "quickOptions", "sideBySide", "search", "events", "notes", "settings",
  "inspector",
] as const;
export type TitlebarGlyphSlot = (typeof TITLEBAR_GLYPH_SLOTS)[number];
export type TitlebarGlyphPicks = Partial<Record<TitlebarGlyphSlot, string>>;

const GLYPH_STORAGE_KEY = "aries.designTuner.titlebarGlyphs";

function readGlyphPicks(): TitlebarGlyphPicks {
  if (!DESIGN_TUNERS_ENABLED || typeof window === "undefined") return {};
  try {
    const raw = JSON.parse(window.localStorage.getItem(GLYPH_STORAGE_KEY) ?? "{}") as Record<string, unknown>;
    const picks: TitlebarGlyphPicks = {};
    for (const slot of TITLEBAR_GLYPH_SLOTS) {
      const value = raw[slot];
      if (typeof value === "string") picks[slot] = value;
    }
    return picks;
  } catch {
    return {};
  }
}

/** Where the Inspector glyph sits in the titlebar: after Settings (shipped), between Events and Notes, or after Notes. */
export const INSPECTOR_GLYPH_PLACES = ["outer", "inPlace", "groupEnd"] as const;
export type InspectorGlyphPlace = (typeof INSPECTOR_GLYPH_PLACES)[number];
export const INSPECTOR_GLYPH_PLACE_DEFAULT: InspectorGlyphPlace = "outer";

const INSPECTOR_PLACE_STORAGE_KEY = "aries.designTuner.inspectorGlyphPlace";

function readInspectorPlace(): InspectorGlyphPlace {
  if (!DESIGN_TUNERS_ENABLED || typeof window === "undefined") return INSPECTOR_GLYPH_PLACE_DEFAULT;
  try {
    const raw = window.localStorage.getItem(INSPECTOR_PLACE_STORAGE_KEY);
    return INSPECTOR_GLYPH_PLACES.find((place) => place === raw) ?? INSPECTOR_GLYPH_PLACE_DEFAULT;
  } catch {
    return INSPECTOR_GLYPH_PLACE_DEFAULT;
  }
}

function initialCloseTune(): SidebarCloseTune {
  if (typeof window === "undefined") return SIDEBAR_CLOSE_DEFAULTS;
  const tune = readCloseTune();
  if (DESIGN_TUNERS_ENABLED) applyCloseTune(tune);
  return tune;
}

type SidebarBandState = {
  variant: SidebarBandVariant;
  set: (next: SidebarBandVariant) => void;
  close: SidebarCloseTune;
  setClose: (key: SidebarCloseTuneKey, value: number) => void;
  inspectorPlace: InspectorGlyphPlace;
  setInspectorPlace: (next: InspectorGlyphPlace) => void;
  glyphs: TitlebarGlyphPicks;
  setGlyph: (slot: TitlebarGlyphSlot, id: string) => void;
};

export const useSidebarBandStore = create<SidebarBandState>((set, get) => ({
  variant: typeof window === "undefined" ? "off" : readVariant(),
  set: (next) => {
    try { window.localStorage.setItem(STORAGE_KEY, next); } catch { /* best-effort */ }
    set({ variant: next });
  },
  close: initialCloseTune(),
  setClose: (key, value) => {
    const close = { ...get().close, [key]: value };
    try { window.localStorage.setItem(CLOSE_STORAGE_KEY, JSON.stringify(close)); } catch { /* best-effort */ }
    applyCloseTune(close);
    set({ close });
  },
  inspectorPlace: readInspectorPlace(),
  setInspectorPlace: (next) => {
    try { window.localStorage.setItem(INSPECTOR_PLACE_STORAGE_KEY, next); } catch { /* best-effort */ }
    set({ inspectorPlace: next });
  },
  glyphs: readGlyphPicks(),
  setGlyph: (slot, id) => {
    const glyphs = { ...get().glyphs, [slot]: id };
    try { window.localStorage.setItem(GLYPH_STORAGE_KEY, JSON.stringify(glyphs)); } catch { /* best-effort */ }
    set({ glyphs });
  },
}));

/** The `data-sidebar-band` value for a desktop right-sidebar aside; the phone keeps its layout. */
export function useSidebarBandAttribute(): "title" | "pull" | undefined {
  const mobile = useMobileLayout();
  const variant = useSidebarBandStore((state) => state.variant);
  return mobile || variant === "off" ? undefined : variant;
}
