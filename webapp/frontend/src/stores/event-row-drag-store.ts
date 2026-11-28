// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The Events pane drives the drag onto another chart's sidebar tab.
// The sidebar row under the pointer reads `over` to show the drop preview.
// Only a change of target or of copy/move writes here, never a pointer move.
// The ghost's tuning (development builds, Shift+Cmd+D while an Events pane is
// open) persists only the values moved away from the defaults, which are the
// picked round's values.

import { create } from "zustand";

import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

export type EventRowDragTarget = {
  /** The sidebar row under the pointer (a child tab drops on its radix). */
  documentId: string;
  /** The radix that receives the events. */
  ownerDocumentId: string;
};

type EventRowDragState = {
  over: EventRowDragTarget | null;
  /** The pointer is over the chart: a drop there opens the events, as double-clicking them does. */
  overChart: boolean;
  /** ⌥ held over the chart: the drop opens the events as a synastry with it, as ⌥-dropping a tab does. */
  synastry: boolean;
  count: number;
  move: boolean;
  set: (patch: Partial<Pick<EventRowDragState, "over" | "overChart" | "synastry" | "count" | "move">>) => void;
};

export const useEventRowDragStore = create<EventRowDragState>((set) => ({
  over: null,
  overChart: false,
  synastry: false,
  count: 0,
  move: false,
  set: (patch) => set(patch),
}));

export type EventDragGhostTune = {
  /** Ghost opacity, 0..1. */
  opacity: number;
  /** 1: each card also shows the event's date and time after the name, as its row does. */
  showDate: number;
  /** How far each row behind sits down and right of the one in front, px. */
  step: number;
  /** Most rows shown behind the grabbed one. */
  depth: number;
  /** Time for the other rows to slide from their list places into the stack, ms. */
  flockMs: number;
  /** Time to fly into the chart the events are dropped on, ms. */
  dropMs: number;
  /** Opacity of the dragged rows in the list while the drag lasts, 0..1. */
  rowsDim: number;
  /** Several events: how far the count covers the stack's top-left corner, px (about a quarter
   * of the count's 20 px). One event keeps its grab point and has no count. */
  groupOffset: number;
  /** Several events: the count's top-left corner from the cursor, px (just clear of the arrow). */
  countX: number;
  countY: number;
};

/** Round 05 "Even stack" as picked: each card the upper line of
 * its row at the right pane's usual width, outlined; several events group below right of the
 * cursor with the count at the cursor, as Notes does; no fly-back on cancel. */
export const EVENT_DRAG_GHOST_TUNE_DEFAULT: EventDragGhostTune = {
  opacity: 0.8, showDate: 1, step: 6, depth: 2, flockMs: 240, dropMs: 160, rowsDim: 0.45, groupOffset: 5, countX: 12, countY: 14,
};

const STORAGE_KEY = "aries.designTuner.eventDragGhost";

function readTune(): EventDragGhostTune {
  if (!DESIGN_TUNERS_ENABLED) return { ...EVENT_DRAG_GHOST_TUNE_DEFAULT };
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    const parsed = raw ? JSON.parse(raw) as Partial<Record<keyof EventDragGhostTune, unknown>> : {};
    const tune = { ...EVENT_DRAG_GHOST_TUNE_DEFAULT };
    for (const key of Object.keys(tune) as (keyof EventDragGhostTune)[]) {
      const value = parsed[key];
      if (typeof value === "number" && Number.isFinite(value)) tune[key] = value;
    }
    return tune;
  } catch {
    return { ...EVENT_DRAG_GHOST_TUNE_DEFAULT };
  }
}

function writeTune(tune: EventDragGhostTune) {
  const moved = Object.fromEntries(Object.entries(tune).filter(([key, value]) => (
    value !== EVENT_DRAG_GHOST_TUNE_DEFAULT[key as keyof EventDragGhostTune])));
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(moved));
  } catch {
    /* storage is best-effort */
  }
}

type EventDragGhostTuneState = {
  tune: EventDragGhostTune;
  set: (next: EventDragGhostTune) => void;
};

export const useEventDragGhostTuneStore = create<EventDragGhostTuneState>((set) => ({
  tune: typeof window === "undefined" ? { ...EVENT_DRAG_GHOST_TUNE_DEFAULT } : readTune(),
  set: (next) => {
    writeTune(next);
    set({ tune: next });
  },
}));
