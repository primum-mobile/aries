// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The Graphic Ephemeris Rect. control's pure parts: the delta a click sends
// (the Directions pane's rectification strip command, by the shared step),
// the step's localized name and the readout of the daemon's shift from the
// saved birth time.

/** Signed seconds one click sends to `workspaceRectifyRadixTime`. */
export function ephemerisRectificationDelta(direction: -1 | 1, stepSeconds: number): number {
  return direction * stepSeconds;
}

type Translate = (key: string, params?: Record<string, string>) => string;

/** "1 second", "10 seconds", "1 minute", "5 minutes". */
export function rectificationStepLabel(seconds: number, t: Translate): string {
  if (seconds % 60 === 0) {
    const minutes = seconds / 60;
    return minutes === 1 ? t("ephem.rectStepMinute") : t("ephem.rectStepMinutes", { value: String(minutes) });
  }
  return seconds === 1 ? t("ephem.rectStepSecond") : t("ephem.rectStepSeconds", { value: String(seconds) });
}

/** "+1:30", "−0:45", "0:00", "+1:02:03": the shift as a signed clock
 * reading (minutes:seconds, hours in front from one hour), language-neutral
 * digits; U+2212 for minus. */
export function formatEphemerisRectificationOffset(seconds: number): string {
  const total = Math.round(seconds);
  const abs = Math.abs(total);
  const h = Math.floor(abs / 3600);
  const m = Math.floor((abs % 3600) / 60);
  const s = String(abs % 60).padStart(2, "0");
  const clock = h ? `${h}:${String(m).padStart(2, "0")}:${s}` : `${m}:${s}`;
  const sign = total > 0 ? "+" : total < 0 ? "\u2212" : "";
  return sign + clock;
}
