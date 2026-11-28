// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris Time Lord strip tuner (Shift+Cmd+D on the plate): the
// plot's sliver at its minimum, the timeline's room in timeline only, the
// events row's title rows there, the bottom date and the hysteresis.
// Development and opted-in personal builds only; release builds use the baked
// defaults. Only values moved away from the defaults persist, so changed
// defaults apply.

import { create } from "zustand";

import { TIME_LORD_STRIP_TUNE_DEFAULT, type TimeLordStripTune } from "@/lib/chart/ephemeris-time-lords";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

const STORAGE_KEY = "aries.designTuner.ephemerisTimeLordStrip";

function readTune(): TimeLordStripTune {
  if (!DESIGN_TUNERS_ENABLED) return TIME_LORD_STRIP_TUNE_DEFAULT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Record<keyof TimeLordStripTune, unknown>>) : {};
    const tune: Record<string, number> = { ...TIME_LORD_STRIP_TUNE_DEFAULT };
    for (const key of Object.keys(TIME_LORD_STRIP_TUNE_DEFAULT) as (keyof TimeLordStripTune)[]) {
      const value = parsed[key];
      // Finite values only; the events lift may be negative (below today's place).
      if (typeof value === "number" && Number.isFinite(value) && (value >= 0 || key === "eventsLiftPx")) tune[key] = value;
    }
    return Object.freeze(tune) as TimeLordStripTune;
  } catch {
    return TIME_LORD_STRIP_TUNE_DEFAULT;
  }
}

function writeTune(tune: TimeLordStripTune) {
  const moved = Object.fromEntries(
    Object.entries(tune).filter(([key, value]) => value !== TIME_LORD_STRIP_TUNE_DEFAULT[key as keyof TimeLordStripTune]),
  );
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(moved));
  } catch {
    /* storage is best-effort */
  }
}

/** What the live frame reports to the tuner (never persisted): the
 * direction leaders' length without the tuner, timeline only, else null. */
type EphemerisTimeLordStripLiveState = { pdLeaderToday: number | null; setPdLeaderToday: (value: number | null) => void };

export const useEphemerisTimeLordStripLiveStore = create<EphemerisTimeLordStripLiveState>((set, get) => ({
  pdLeaderToday: null,
  setPdLeaderToday: (value) => {
    if (get().pdLeaderToday !== value) set({ pdLeaderToday: value });
  },
}));

type EphemerisTimeLordStripTuneState = {
  tune: TimeLordStripTune;
  set: (next: TimeLordStripTune) => void;
};

export const useEphemerisTimeLordStripTuneStore = create<EphemerisTimeLordStripTuneState>((set) => ({
  tune: typeof window === "undefined" ? TIME_LORD_STRIP_TUNE_DEFAULT : readTune(),
  set: (next) => {
    const frozen = Object.freeze({ ...next });
    writeTune(frozen);
    set({ tune: frozen });
  },
}));
