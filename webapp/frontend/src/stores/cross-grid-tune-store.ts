// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Biwheel aspect grid design tuner (Shift+Cmd+D on a biwheel dashboard): which
// bottom corner the cross grid sits in, and how much of the wheel's outer-label
// band may reach toward it. Development builds only; release builds use the
// defaults until values are picked and baked in.

import { create } from "zustand";

import { CROSS_LABEL_BAND } from "@/lib/chart/dashboard-canvas";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

export type CrossGridSide = "left" | "right";

const STORAGE_KEY = "aries.designTuner.crossGrid";
export const CROSS_GRID_SIDE_DEFAULT: CrossGridSide = "right";

type Stored = { side?: unknown; band?: unknown };

function readStored(): Stored {
  if (!DESIGN_TUNERS_ENABLED) return {};
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) as Stored : {};
  } catch {
    return {};
  }
}

function initial(): { side: CrossGridSide; band: number } {
  const stored = typeof window === "undefined" ? {} : readStored();
  const side = stored.side === "right" || stored.side === "left" ? stored.side : CROSS_GRID_SIDE_DEFAULT;
  const band = typeof stored.band === "number" && Number.isFinite(stored.band) ? Math.max(0, Math.min(1, stored.band)) : CROSS_LABEL_BAND;
  return { side, band };
}

type CrossGridTuneState = {
  side: CrossGridSide;
  /** Share of the outer-label band that may reach toward the grid (0–1). */
  band: number;
  setSide: (side: CrossGridSide) => void;
  setBand: (band: number) => void;
};

function write(state: { side: CrossGridSide; band: number }) {
  // Only values moved away from the defaults persist, so changed defaults apply.
  const moved: Stored = {};
  if (state.side !== CROSS_GRID_SIDE_DEFAULT) moved.side = state.side;
  if (state.band !== CROSS_LABEL_BAND) moved.band = state.band;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(moved));
  } catch {
    /* storage is best-effort */
  }
}

export const useCrossGridTuneStore = create<CrossGridTuneState>((set, get) => ({
  ...initial(),
  setSide: (side) => {
    write({ side, band: get().band });
    set({ side });
  },
  setBand: (band) => {
    write({ side: get().side, band });
    set({ band });
  },
}));
