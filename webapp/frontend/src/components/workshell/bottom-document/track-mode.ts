// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The bottom-pane document's tile tracks (development builds, Shift+Cmd+D
// with the bottom pane open; track-tuner.tsx): fixed tracks of 340 px at the
// 12 px base (the shipped model: a resize lays nothing out inside a tile)
// against tracks that stretch to share the pane's width (each resize frame
// lays the tiles on screen out again). Release builds always use fixed tracks.

import { create } from "zustand";

import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

export type TrackMode = "fixed" | "stretch";

export const TRACK_MODE_DEFAULT: TrackMode = "fixed";
/** A track's width in px at the 12 px base (in em, it follows the text size). */
export const TRACK_PX_DEFAULT = 160;
export const TRACK_PX_MIN = 80;
export const TRACK_PX_MAX = 340;

const STORAGE_KEY = "aries.designTuner.bottomPaneTracks";
const TRACK_PX_KEY = "aries.designTuner.bottomPaneTrackPx";

function readTrackPx(): number {
  if (!DESIGN_TUNERS_ENABLED) return TRACK_PX_DEFAULT;
  try {
    const stored = Number(window.localStorage.getItem(TRACK_PX_KEY));
    return stored >= TRACK_PX_MIN && stored <= TRACK_PX_MAX ? stored : TRACK_PX_DEFAULT;
  } catch {
    return TRACK_PX_DEFAULT;
  }
}

function readMode(): TrackMode {
  if (!DESIGN_TUNERS_ENABLED) return TRACK_MODE_DEFAULT;
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY);
    return stored === "stretch" || stored === "fixed" ? stored : TRACK_MODE_DEFAULT;
  } catch {
    return TRACK_MODE_DEFAULT;
  }
}

type TrackModeState = {
  mode: TrackMode;
  trackPx: number;
  set: (mode: TrackMode) => void;
  setTrackPx: (px: number) => void;
};

export const useTrackModeStore = create<TrackModeState>((set) => ({
  mode: typeof window === "undefined" ? TRACK_MODE_DEFAULT : readMode(),
  trackPx: typeof window === "undefined" ? TRACK_PX_DEFAULT : readTrackPx(),
  set: (mode) => {
    try { window.localStorage.setItem(STORAGE_KEY, mode); } catch { /* best-effort */ }
    set({ mode });
  },
  setTrackPx: (trackPx) => {
    try { window.localStorage.setItem(TRACK_PX_KEY, String(trackPx)); } catch { /* best-effort */ }
    set({ trackPx });
  },
}));
