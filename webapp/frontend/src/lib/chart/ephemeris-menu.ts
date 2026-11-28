// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { TimedChartAction } from "@/lib/daemon/client";

/** The one order of the timed opens in every Graphic Ephemeris menu: the moment itself, its
 * transits to the radix, then the solar revolution containing it. */
export const EPHEMERIS_TIMED_OPENS: readonly { action: TimedChartAction; labelKey: string }[] = [
  { action: "chart", labelKey: "ephem.openAsChart" },
  { action: "transits", labelKey: "ephem.openAsTransit" },
  { action: "solar", labelKey: "ephem.openSolarRevolution" },
];

/** The SE ids of the personal natal points shown directly in the plate's
 * Natal points drawer: Sun to Pluto, then the nodes (mean, true). */
const PERSONAL_SE_IDS: readonly number[] = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const PERSONAL_ANGLE_KEYS: readonly string[] = ["asc", "mc"];

/** The Natal points drawer's three parts: Asc, MC, Sun to Pluto and the nodes directly; midpoints in their own
 * drawer; every other point under More. Daemon order is kept inside each part. */
export function splitNatalPoints<P extends { key: string; kind: string; seId?: number }>(points: readonly P[]): {
  personal: P[];
  more: P[];
  midpoints: P[];
} {
  const personal: P[] = [];
  const more: P[] = [];
  const midpoints: P[] = [];
  for (const point of points) {
    if (point.kind === "midpoint") midpoints.push(point);
    else if (PERSONAL_ANGLE_KEYS.includes(point.key) || (point.seId != null && PERSONAL_SE_IDS.includes(point.seId))) personal.push(point);
    else more.push(point);
  }
  const rank = (p: P) => {
    const angle = PERSONAL_ANGLE_KEYS.indexOf(p.key);
    return angle >= 0 ? angle : PERSONAL_ANGLE_KEYS.length + PERSONAL_SE_IDS.indexOf(p.seId ?? -1);
  };
  personal.sort((a, b) => rank(a) - rank(b));
  return { personal, more, midpoints };
}
