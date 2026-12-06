// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import * as React from "react";

/** True once `active` has stayed true for `delayMs` without `restartKey`
 * changing; false the moment `active` ends. A new key restarts the wait, so a
 * busy indicator behind this never flashes for quick or rapidly repeated
 * work. Once shown, it stays until `active` ends. */
export function useDelayedFlag(active: boolean, delayMs: number, restartKey?: unknown): boolean {
  const [shown, setShown] = React.useState(false);
  if (!active && shown) setShown(false);
  React.useEffect(() => {
    if (!active) return;
    const timer = window.setTimeout(() => setShown(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [active, delayMs, restartKey]);
  return active && shown;
}
