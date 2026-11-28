// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris eclipse halo design tuner (Shift+Cmd+D on the plate).
// Development and opted-in personal builds only; release builds use the baked
// defaults. Only values moved away from the defaults persist, so changed
// defaults apply.

import { create } from "zustand";

import { ECLIPSE_HALO_INKS, EPHEMERIS_ECLIPSE_HALO_DEFAULT, type EphemerisEclipseHaloTune } from "@/lib/chart/ephemeris-eclipse-halo";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

const STORAGE_KEY = "aries.designTuner.ephemerisEclipseHalo";

function readTune(): EphemerisEclipseHaloTune {
  if (!DESIGN_TUNERS_ENABLED) return EPHEMERIS_ECLIPSE_HALO_DEFAULT;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? (JSON.parse(raw) as Partial<Record<keyof EphemerisEclipseHaloTune, unknown>>) : {};
    const tune: Record<string, unknown> = { ...EPHEMERIS_ECLIPSE_HALO_DEFAULT };
    for (const key of Object.keys(EPHEMERIS_ECLIPSE_HALO_DEFAULT) as (keyof EphemerisEclipseHaloTune)[]) {
      const value = parsed[key];
      const fallback = EPHEMERIS_ECLIPSE_HALO_DEFAULT[key];
      if (typeof value !== typeof fallback) continue;
      if (typeof value === "number" && !Number.isFinite(value)) continue;
      if (typeof value === "string" && !(ECLIPSE_HALO_INKS as readonly string[]).includes(value)) continue;
      tune[key] = value;
    }
    return Object.freeze(tune) as EphemerisEclipseHaloTune;
  } catch {
    return EPHEMERIS_ECLIPSE_HALO_DEFAULT;
  }
}

function writeTune(tune: EphemerisEclipseHaloTune) {
  const moved = Object.fromEntries(
    Object.entries(tune).filter(([key, value]) => value !== EPHEMERIS_ECLIPSE_HALO_DEFAULT[key as keyof EphemerisEclipseHaloTune]),
  );
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(moved));
  } catch {
    /* storage is best-effort */
  }
}

type EphemerisEclipseTuneState = {
  tune: EphemerisEclipseHaloTune;
  set: (next: EphemerisEclipseHaloTune) => void;
};

export const useEphemerisEclipseTuneStore = create<EphemerisEclipseTuneState>((set) => ({
  tune: typeof window === "undefined" ? EPHEMERIS_ECLIPSE_HALO_DEFAULT : readTune(),
  set: (next) => {
    const frozen = Object.freeze({ ...next });
    writeTune(frozen);
    set({ tune: frozen });
  },
}));
