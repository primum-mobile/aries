// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The one rectification step both rectification controls use (the Primary
// Directions strip and the Graphic Ephemeris Rect. menu): a persisted daemon
// display option (`rectification_step_seconds`), read from themeState and
// written through the display-option save every table preference uses.

import { useThemeStore } from "@/stores/theme-store";
import { saveTableDisplay } from "./table-precision-menu";

/** The steps the rectification controls offer, in seconds. */
export const RECTIFICATION_STEP_SECONDS = [1, 5, 10, 60, 300, 600] as const;
export const RECTIFICATION_STEP_DEFAULT_SECONDS = 60;

export function useRectificationStep(): number {
  return useThemeStore((state) => state.theme?.rectificationStepSeconds ?? RECTIFICATION_STEP_DEFAULT_SECONDS);
}

/** Write the shared step; both controls repaint at once from the optimistic theme. */
export function saveRectificationStep(seconds: number): void {
  if (!(RECTIFICATION_STEP_SECONDS as readonly number[]).includes(seconds)) return;
  if ((useThemeStore.getState().theme?.rectificationStepSeconds ?? RECTIFICATION_STEP_DEFAULT_SECONDS) === seconds) return;
  saveTableDisplay({ rectification_step_seconds: seconds }, { rectificationStepSeconds: seconds });
}
