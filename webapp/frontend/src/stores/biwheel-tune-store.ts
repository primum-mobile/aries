// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Bi-wheel design tuner (Shift+Cmd+D on a Classic or Hamburg bi-wheel):
// switches Hamburg between round 27 and round 20 and moves either design's
// values. Development builds only; release builds paint the baked values in
// `lib/chart/biwheel-style-params.ts`. Only values moved away from a design's
// defaults persist, so changed defaults apply.

import { create } from "zustand";

import {
  BIWHEEL_DEFAULTS,
  BIWHEEL_TUNE_DEFAULT,
  publishBiwheelTune,
  type BiwheelDesign,
  type BiwheelTune,
} from "@/lib/chart/biwheel-style-params";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

const STORAGE_KEY = "aries.designTuner.biwheel";
const DESIGNS = Object.keys(BIWHEEL_DEFAULTS) as BiwheelDesign[];

/** Keeps only known, finite values that differ from the design's defaults. */
function movedValues(design: BiwheelDesign, values: Readonly<Record<string, unknown>> | undefined): Record<string, number> {
  const defaults = BIWHEEL_DEFAULTS[design];
  return Object.fromEntries(Object.entries(values ?? {}).filter(([key, value]) =>
    key in defaults && typeof value === "number" && Number.isFinite(value) && value !== defaults[key])) as Record<string, number>;
}

function cleanTune(raw: Partial<BiwheelTune> | null | undefined): BiwheelTune {
  const hamburgDesign = raw?.hamburgDesign === "hamburg20" ? "hamburg20" : "hamburg27";
  const overrides = Object.fromEntries(DESIGNS
    .map((design) => [design, movedValues(design, raw?.overrides?.[design])] as const)
    .filter(([, values]) => Object.keys(values).length > 0));
  return Object.freeze({ hamburgDesign, overrides: Object.freeze(overrides) });
}

function readTune(): BiwheelTune {
  if (!DESIGN_TUNERS_ENABLED) return BIWHEEL_TUNE_DEFAULT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    return cleanTune(raw ? JSON.parse(raw) as Partial<BiwheelTune> : null);
  } catch {
    return BIWHEEL_TUNE_DEFAULT;
  }
}

function writeTune(tune: BiwheelTune) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(tune));
  } catch {
    /* storage is best-effort */
  }
}

type BiwheelTuneState = {
  tune: BiwheelTune;
  setHamburgDesign: (design: BiwheelTune["hamburgDesign"]) => void;
  setValue: (design: BiwheelDesign, key: string, value: number) => void;
  reset: (design: BiwheelDesign) => void;
};

const initialTune = typeof window === "undefined" ? BIWHEEL_TUNE_DEFAULT : readTune();
publishBiwheelTune(initialTune);

export const useBiwheelTuneStore = create<BiwheelTuneState>((set, get) => {
  const commit = (next: BiwheelTune) => {
    const clean = cleanTune(next);
    writeTune(clean);
    publishBiwheelTune(clean);
    set({ tune: clean });
  };
  return {
    tune: initialTune,
    setHamburgDesign: (hamburgDesign) => commit({ ...get().tune, hamburgDesign }),
    setValue: (design, key, value) => {
      const { tune } = get();
      commit({ ...tune, overrides: { ...tune.overrides, [design]: { ...tune.overrides[design], [key]: value } } });
    },
    reset: (design) => {
      const { tune } = get();
      commit({ ...tune, overrides: { ...tune.overrides, [design]: {} } });
    },
  };
});
