// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris event flags design tuner (Shift+Cmd+D on the plate):
// text, line and tag-colour values of the flags. Development builds only;
// release builds use the baked defaults. Only values moved away from the
// defaults persist, so changed defaults apply.

import { create } from "zustand";

import { EPHEMERIS_EVENT_FLAGS_DEFAULT, type EphemerisEventFlagsTune } from "@/lib/chart/ephemeris-event-flags";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

const STORAGE_KEY = "aries.designTuner.ephemerisEvents";

function readTune(): EphemerisEventFlagsTune {
  if (!DESIGN_TUNERS_ENABLED) return EPHEMERIS_EVENT_FLAGS_DEFAULT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<EphemerisEventFlagsTune> : {};
    const tune = { ...EPHEMERIS_EVENT_FLAGS_DEFAULT, ...parsed };
    return Object.entries(tune).every(([key, value]) =>
      typeof value === typeof EPHEMERIS_EVENT_FLAGS_DEFAULT[key as keyof EphemerisEventFlagsTune]
      && (typeof value !== "number" || Number.isFinite(value)))
      ? Object.freeze(tune) : EPHEMERIS_EVENT_FLAGS_DEFAULT;
  } catch {
    return EPHEMERIS_EVENT_FLAGS_DEFAULT;
  }
}

function writeTune(tune: EphemerisEventFlagsTune) {
  const moved = Object.fromEntries(Object.entries(tune).filter(([key, value]) => (
    value !== EPHEMERIS_EVENT_FLAGS_DEFAULT[key as keyof EphemerisEventFlagsTune])));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(moved));
  } catch {
    /* storage is best-effort */
  }
}

type EphemerisEventsTuneState = {
  tune: EphemerisEventFlagsTune;
  set: (next: EphemerisEventFlagsTune) => void;
};

export const useEphemerisEventsTuneStore = create<EphemerisEventsTuneState>((set) => ({
  tune: typeof window === "undefined" ? EPHEMERIS_EVENT_FLAGS_DEFAULT : readTune(),
  set: (next) => {
    const frozen = Object.freeze({ ...next });
    writeTune(frozen);
    set({ tune: frozen });
  },
}));
