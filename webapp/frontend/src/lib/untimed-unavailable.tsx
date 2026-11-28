// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// "Birth time unknown" (untimed_chart.py): a clock-bound view of an untimed
// chart gets an unavailable payload from the daemon instead of geometry. The
// view keeps its frame and shows why, never a blank surface.

import { useT } from "@/lib/i18n/i18n";

/** True when a daemon view payload is the untimed unavailable payload. */
export function isUntimedUnavailable(payload: unknown): boolean {
  return Boolean(
    payload
    && typeof payload === "object"
    && (payload as { unavailable?: unknown }).unavailable === true,
  );
}

/** Line modes an astrocartography configuration marks unavailable. */
export function untimedUnavailableModes(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const block = (payload as { unavailable?: { modes?: unknown } }).unavailable;
  const modes = block && typeof block === "object" ? block.modes : null;
  return Array.isArray(modes) ? modes.filter((mode): mode is string => typeof mode === "string") : [];
}

/** The view's unavailable state: the shared muted, centred reason line. */
export function UntimedUnavailableNotice({ className = "" }: { className?: string }) {
  const t = useT();
  return (
    <div
      role="status"
      className={`flex flex-1 items-center justify-center p-6 text-center text-[length:var(--aries-font-size-base)] text-[color:var(--aries-text-muted)] ${className}`}
    >
      {t("untimed.unavailable")}
    </div>
  );
}
