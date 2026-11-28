// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { TIME_LORD_STRIP_TUNE_DEFAULT, type TimeLordStripTune } from "@/lib/chart/ephemeris-time-lords";
import { useT } from "@/lib/i18n/i18n";
import { useEphemerisTimeLordStripLiveStore, useEphemerisTimeLordStripTuneStore } from "@/stores/ephemeris-time-lord-strip-tune-store";

import { DevPanel } from "./dev-panel";

type Slider = Readonly<{ key: keyof TimeLordStripTune; label: string; min: number; max: number; step: number; unit: "px" | "rows" | "%" }>;

const SLIDERS: readonly Slider[] = [
  { key: "plotSliverPx", label: "ephem.timeLordStripTuner.plotSliver", min: 0, max: 300, step: 1, unit: "px" },
  { key: "axisTopPx", label: "ephem.timeLordStripTuner.axisTop", min: 0, max: 250, step: 1, unit: "px" },
  { key: "axisEventGapPx", label: "ephem.timeLordStripTuner.axisEventGap", min: 0, max: 250, step: 1, unit: "px" },
  { key: "eventTitleRows", label: "ephem.timeLordStripTuner.eventTitleRows", min: 1, max: 8, step: 1, unit: "rows" },
  { key: "eventsLiftPx", label: "ephem.timeLordStripTuner.eventsLift", min: -100, max: 300, step: 1, unit: "px" },
  { key: "pdLeaderPx", label: "ephem.timeLordStripTuner.pdLeader", min: 4, max: 400, step: 1, unit: "px" },
  { key: "eventSpreadPct", label: "ephem.timeLordStripTuner.eventSpread", min: 70, max: 300, step: 5, unit: "%" },
  { key: "footDateGapPx", label: "ephem.timeLordStripTuner.footDateGap", min: 0, max: 250, step: 1, unit: "px" },
  { key: "footDateInsetPx", label: "ephem.timeLordStripTuner.footDateInset", min: 0, max: 250, step: 1, unit: "px" },
  { key: "hysteresisPx", label: "ephem.timeLordStripTuner.hysteresis", min: 0, max: 60, step: 1, unit: "px" },
];

/**
 * Graphic Ephemeris Time Lord strip tuner (development builds, Shift+Cmd+D):
 * values are picked here and then baked into TIME_LORD_STRIP_TUNE_DEFAULT;
 * double-click a slider for its default. Every change repaints the next
 * frame only (display layout; nothing refetches).
 */
export function EphemerisTimeLordStripTuner() {
  return (
    <DevPanel id="ephemerisTimeLordStrip" titleKey="ephem.timeLordStripTuner.title" width="narrow">
      <EphemerisTimeLordStripTunerBody />
    </DevPanel>
  );
}

function EphemerisTimeLordStripTunerBody() {
  const t = useT();
  const tune = useEphemerisTimeLordStripTuneStore((state) => state.tune);
  const setTune = useEphemerisTimeLordStripTuneStore((state) => state.set);
  // The direction leader: 0 stored = today's length, which the live frame reports.
  const leaderToday = useEphemerisTimeLordStripLiveStore((state) => state.pdLeaderToday);
  const valueOf = (key: keyof TimeLordStripTune) => (key === "pdLeaderPx" && !tune.pdLeaderPx ? leaderToday : tune[key]);
  return (
    <>
      <div className="flex flex-col gap-1">
        {SLIDERS.map((row) => (
          <label key={row.key} className="flex flex-col">
            <span className="flex justify-between gap-2">
              <span>{t(row.label)}</span>
              {valueOf(row.key) == null ? null : (
                <span className="tabular-nums">{row.unit === "rows" ? valueOf(row.key) : `${valueOf(row.key)} ${row.unit}`}</span>
              )}
            </span>
            <input
              type="range"
              min={row.min}
              max={row.max}
              step={row.step}
              value={valueOf(row.key) ?? row.min}
              onChange={(e) => setTune({ ...tune, [row.key]: Number(e.target.value) })}
              onDoubleClick={() => setTune({ ...tune, [row.key]: TIME_LORD_STRIP_TUNE_DEFAULT[row.key] })}
            />
          </label>
        ))}
      </div>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => setTune(TIME_LORD_STRIP_TUNE_DEFAULT)}
      >
        {t("ephem.timeLordStripTuner.reset")}
      </button>
    </>
  );
}
