// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Events row look (development builds, Shift+Cmd+D while an Events pane is open):
// the two-line Notes-style row against the earlier wrapping row, pill tags against
// quiet text tags, and the gap between the two lines. The defaults are the shipped
// row: two lines with pills; the other choices stay for later.

import { create } from "zustand";

import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

export type EventRowLook = {
  layout: "current" | "notes";
  tags: "pills" | "quiet";
  /** Extra space between the title line and the date line of the two-line row, px. */
  lineGap: number;
};

export const EVENT_ROW_LOOK_DEFAULT: EventRowLook = { layout: "notes", tags: "pills", lineGap: 0 };

const STORAGE_KEY = "aries.designTuner.eventRowLook";

function readLook(): EventRowLook {
  if (!DESIGN_TUNERS_ENABLED) return { ...EVENT_ROW_LOOK_DEFAULT };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<Record<keyof EventRowLook, unknown>> : {};
    return {
      layout: parsed.layout === "current" ? "current" : "notes",
      tags: parsed.tags === "quiet" ? "quiet" : "pills",
      lineGap: typeof parsed.lineGap === "number" && Number.isFinite(parsed.lineGap) ? parsed.lineGap : 0,
    };
  } catch {
    return { ...EVENT_ROW_LOOK_DEFAULT };
  }
}

type EventRowLookState = { look: EventRowLook; set: (next: EventRowLook) => void };

export const useEventRowLookStore = create<EventRowLookState>((set) => ({
  look: typeof window === "undefined" ? { ...EVENT_ROW_LOOK_DEFAULT } : readLook(),
  set: (next) => {
    try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next)); } catch { /* best-effort */ }
    set({ look: next });
  },
}));
