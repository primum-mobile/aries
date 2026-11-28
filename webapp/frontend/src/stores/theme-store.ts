// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { create } from "zustand";

import { isAbortError, isTransientDaemonFetchError } from "@/lib/abort-error";
import { fetchThemeState as fetchDaemonThemeState, type ThemeState } from "@/lib/daemon/client";
import { THEME_STATE_STORAGE_KEY } from "@/lib/theme/constants";
import { LocalDisplayIntent } from "@/lib/theme/local-display-intent";
import { normalizeThemeState } from "@/lib/theme/style-state.mjs";

type ThemeStatus = "idle" | "loading" | "ready" | "error";

type ThemeStore = {
  theme: ThemeState | null;
  status: ThemeStatus;
  error: string | null;
  applyThemeState: (theme: ThemeState) => void;
  fetchThemeState: (signal?: AbortSignal) => Promise<ThemeState | null>;
};

export function readStoredThemeState(): ThemeState | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(THEME_STATE_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as unknown;
    return normalizeThemeState(parsed);
  } catch {
    return null;
  }
}

function writeCachedThemeState(theme: ThemeState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(THEME_STATE_STORAGE_KEY, JSON.stringify(theme));
  } catch {
    // Theme cache is a paint optimization; daemon state remains authoritative.
  }
}

const cachedTheme = readStoredThemeState();

/** The display choices saved from this window and not yet settled: a theme
 * read cannot put an older table font or precision back over them. */
export const localDisplayIntent = new LocalDisplayIntent();

export const useThemeStore = create<ThemeStore>()((set, get) => ({
  theme: cachedTheme,
  status: cachedTheme ? "ready" : "idle",
  error: null,

  applyThemeState: (theme) => {
    const incoming = normalizeThemeState(theme);
    if (!incoming) return;
    const current = get().theme;
    const normalized = localDisplayIntent.resolve(incoming, current);
    if (
      current?.schemaVersion === normalized.schemaVersion &&
      current.styleRevision === normalized.styleRevision &&
      current.styleHash === normalized.styleHash &&
      current.presentationCursor === normalized.presentationCursor &&
      current.inspectorTextSize === normalized.inspectorTextSize &&
      current.inspectorSpeculumPrecision === normalized.inspectorSpeculumPrecision &&
      current.tableFont === normalized.tableFont &&
      current.rectificationStepSeconds === normalized.rectificationStepSeconds &&
      // A cache written before these fields existed shares the style hash.
      current.uiTypefaceDefault === normalized.uiTypefaceDefault &&
      JSON.stringify(current.glyphSets) === JSON.stringify(normalized.glyphSets)
    ) {
      return;
    }
    writeCachedThemeState(normalized);
    set({ theme: normalized, status: "ready", error: null });
  },

  fetchThemeState: async (signal) => {
    if (!get().theme) {
      set({ status: "loading", error: null });
    }
    const readEpoch = localDisplayIntent.epoch;
    try {
      const next = await fetchDaemonThemeState(signal);
      if (signal?.aborted) return null;
      // A read a display save overtook keeps the fields on screen.
      const read = normalizeThemeState(next);
      if (!read) return get().theme;
      get().applyThemeState(localDisplayIntent.resolve(read, get().theme, readEpoch));
      return get().theme;
    } catch (err) {
      if (isAbortError(err, signal)) return null;
      if (isTransientDaemonFetchError(err)) {
        set({ status: get().theme ? "ready" : "idle", error: null });
        return null;
      }
      const message = String(err);
      set({ status: "error", error: message });
      console.error("[theme-state]", err);
      return null;
    }
  },
}));

export function syncThemeStateFromStorage(): ThemeState | null {
  const stored = readStoredThemeState();
  if (!stored) return null;
  useThemeStore.getState().applyThemeState(stored);
  return stored;
}

export function getCachedThemeState(): ThemeState | null {
  return useThemeStore.getState().theme ?? syncThemeStateFromStorage();
}

export function ensureThemeStateCached(signal?: AbortSignal): Promise<ThemeState | null> {
  const cached = getCachedThemeState();
  if (cached) return Promise.resolve(cached);
  return useThemeStore.getState().fetchThemeState(signal);
}
