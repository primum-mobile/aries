// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useTypefaceTuneStore } from "@/stores/typeface-tune-store";

/** Bumps when the Typography panel's values on the root change. Only canvas
 * surfaces that draw the UI font subscribe, so a slider drag repaints their
 * text and nothing else (useStyleRevision stays the daemon theme identity). */
export function useTypographyRevision(): number {
  return useTypefaceTuneStore((state) => state.revision);
}
