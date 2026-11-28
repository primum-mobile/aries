// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Speculum label design tuner (Shift+Cmd+D with the Speculum in the bottom
// pane): how the body column's row titles sit. Development
// builds only; release builds use the defaults, which are today's shipped
// look. Only values moved away from the defaults persist.

import { create } from "zustand";

import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

export type SpeculumLabelAlign = "left" | "center" | "right";

/** The quiet title at the left of the pane's top band. */
export type SpeculumBandTitle = "off" | "table" | "tableChart" | "tableChartKind" | "chartKind";
/** The body column's heading. */
export type SpeculumBodyHeader = "blank" | "point" | "chart" | "kind";

export const SPECULUM_BAND_TITLES: readonly SpeculumBandTitle[] = ["off", "table", "tableChart", "tableChartKind", "chartKind"];
export const SPECULUM_BODY_HEADERS: readonly SpeculumBodyHeader[] = ["blank", "point", "chart", "kind"];

export type SpeculumLabelTune = {
  align: SpeculumLabelAlign;
  /** Glyph rows also show the body's name after the glyph. */
  names: boolean;
  /** Space between the labels and the column's divider, in em; null keeps
   * the table's own cell padding. */
  gap: number | null;
  band: SpeculumBandTitle;
  /** The band title also shows the chart's date, as the title bar writes it. */
  bandDate: boolean;
  header: SpeculumBodyHeader;
};

export const SPECULUM_LABEL_TUNE_DEFAULT: SpeculumLabelTune = {
  align: "right", names: false, gap: null, band: "off", bandDate: false, header: "blank",
};

const STORAGE_KEY = "aries.designTuner.speculumLabel";

function readTune(): SpeculumLabelTune {
  if (!DESIGN_TUNERS_ENABLED) return { ...SPECULUM_LABEL_TUNE_DEFAULT };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<SpeculumLabelTune> : {};
    const tune = { ...SPECULUM_LABEL_TUNE_DEFAULT, ...parsed };
    const alignOk = tune.align === "left" || tune.align === "center" || tune.align === "right";
    const gapOk = tune.gap === null || Number.isFinite(tune.gap);
    const choicesOk = SPECULUM_BAND_TITLES.includes(tune.band) && SPECULUM_BODY_HEADERS.includes(tune.header);
    return alignOk && gapOk && choicesOk && typeof tune.names === "boolean" && typeof tune.bandDate === "boolean" ? tune : { ...SPECULUM_LABEL_TUNE_DEFAULT };
  } catch {
    return { ...SPECULUM_LABEL_TUNE_DEFAULT };
  }
}

function writeTune(tune: SpeculumLabelTune) {
  const moved = Object.fromEntries(Object.entries(tune).filter(([key, value]) => (
    value !== SPECULUM_LABEL_TUNE_DEFAULT[key as keyof SpeculumLabelTune])));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(moved));
  } catch {
    /* storage is best-effort */
  }
}

type SpeculumLabelTuneState = {
  tune: SpeculumLabelTune;
  set: (next: SpeculumLabelTune) => void;
};

export const useSpeculumLabelTuneStore = create<SpeculumLabelTuneState>((set) => ({
  tune: typeof window === "undefined" ? { ...SPECULUM_LABEL_TUNE_DEFAULT } : readTune(),
  set: (next) => {
    writeTune(next);
    set({ tune: next });
  },
}));
