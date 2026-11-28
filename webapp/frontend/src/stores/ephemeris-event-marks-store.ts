// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Revisions of the Graphic Ephemeris event flags: the daemon's
// `chart.events.changed {documentIds}` bumps the owning radixes, a tag change
// that can recolour any flag (library chart tags, the tag catalog) bumps all.
// The plate refetches its marks when its owner's revision moves and keeps
// the current flags on screen until the new ones land.

import { create } from "zustand";

type EphemerisEventMarksRevisions = {
  all: number;
  byOwner: Readonly<Record<string, number>>;
  /** Bump the given owning radixes, or every plate when none is named. */
  bump: (ownerIds?: readonly string[]) => void;
};

export const useEphemerisEventMarksRevisions = create<EphemerisEventMarksRevisions>((set) => ({
  all: 0,
  byOwner: {},
  bump: (ownerIds) => set((state) => {
    if (!ownerIds) return { all: state.all + 1 };
    const byOwner = { ...state.byOwner };
    for (const id of ownerIds) byOwner[id] = (byOwner[id] ?? 0) + 1;
    return { byOwner };
  }),
}));

export function ephemerisEventMarksRevision(state: Pick<EphemerisEventMarksRevisions, "all" | "byOwner">, ownerId: string | null): string {
  return `${state.all}|${ownerId ? state.byOwner[ownerId] ?? 0 : 0}`;
}
