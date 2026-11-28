// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// A click on an event in the Events pane asks an open Graphic Ephemeris of
// the same chart to bring that event into view (graph-ephemeris-view). View
// state only: the camera it moves is the plate's own.

import { create } from "zustand";

export type EphemerisEventFocusRequest = Readonly<{ ownerId: string; eventId: string; seq: number }>;

export const useEphemerisEventFocusStore = create<{
  request: EphemerisEventFocusRequest | null;
  focus: (ownerId: string, eventId: string) => void;
}>((set, get) => ({
  request: null,
  focus: (ownerId, eventId) => set({ request: { ownerId, eventId, seq: (get().request?.seq ?? 0) + 1 } }),
}));
