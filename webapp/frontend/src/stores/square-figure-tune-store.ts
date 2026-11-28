// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Square figure dev panel (Shift+Cmd+D on a square chart): the drawing (new
// figure or the old square), cusp placement, fit policy, sizes, line widths
// and centre, live in the running app. Development and opted-in personal
// builds only; release builds always draw the decided figure. A slider moves
// the figure at once and is saved when released; only what differs from a
// default persists (lib/chart/square-figure-tune.ts).

import { create } from "zustand";

import {
  SQUARE_TUNE_DEFAULT,
  SQUARE_TUNE_PRESETS,
  cleanSquareTune,
  storedSquareTune,
  type SquareFigureTune,
  type SquareFigureTuneStored,
  type SquareTunePresetId,
  type SquareTuneValueKey,
} from "@/lib/chart/square-figure-tune";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

export const SQUARE_FIGURE_TUNE_STORAGE_KEY = "aries.designTuner.squareFigure";

export function readSquareFigureTune(): SquareFigureTune {
  if (!DESIGN_TUNERS_ENABLED) return SQUARE_TUNE_DEFAULT;
  try {
    const raw = window.localStorage.getItem(SQUARE_FIGURE_TUNE_STORAGE_KEY);
    return cleanSquareTune(raw ? (JSON.parse(raw) as SquareFigureTuneStored) : null);
  } catch {
    return SQUARE_TUNE_DEFAULT;
  }
}

export function writeSquareFigureTune(tune: SquareFigureTune) {
  try {
    const stored = storedSquareTune(tune);
    if (stored) window.localStorage.setItem(SQUARE_FIGURE_TUNE_STORAGE_KEY, JSON.stringify(stored));
    else window.localStorage.removeItem(SQUARE_FIGURE_TUNE_STORAGE_KEY);
  } catch {
    /* storage is best-effort */
  }
}

type Choice = Omit<SquareFigureTune, "values">;

type SquareFigureTuneState = {
  tune: SquareFigureTune;
  /** A switch or menu: repaints and saves at once. */
  setChoice: <K extends keyof Choice>(key: K, value: Choice[K]) => void;
  /** A slider move: repaints at once; `save` when it is released. */
  setValue: (key: SquareTuneValueKey, value: number | null) => void;
  save: () => void;
  /** A whole preset: every choice and slider at once, repainted and saved. */
  applyPreset: (id: SquareTunePresetId) => void;
  reset: () => void;
};

export const useSquareFigureTuneStore = create<SquareFigureTuneState>((set, get) => ({
  tune: typeof window === "undefined" ? SQUARE_TUNE_DEFAULT : readSquareFigureTune(),
  setChoice: (key, value) => {
    const tune = cleanSquareTune({ ...get().tune, [key]: value } as SquareFigureTuneStored);
    writeSquareFigureTune(tune);
    set({ tune });
  },
  setValue: (key, value) => {
    const { tune } = get();
    const values = { ...tune.values };
    if (value == null) delete values[key];
    else values[key] = value;
    set({ tune: cleanSquareTune({ ...tune, values }) });
  },
  save: () => writeSquareFigureTune(get().tune),
  applyPreset: (id) => {
    const tune = SQUARE_TUNE_PRESETS[id];
    writeSquareFigureTune(tune);
    set({ tune });
  },
  reset: () => {
    writeSquareFigureTune(SQUARE_TUNE_DEFAULT);
    set({ tune: SQUARE_TUNE_DEFAULT });
  },
}));
