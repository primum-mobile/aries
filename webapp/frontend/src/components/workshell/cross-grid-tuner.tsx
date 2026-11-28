// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useT } from "@/lib/i18n/i18n";
import { DevPanel } from "./dev-panel";
import { CROSS_LABEL_BAND } from "@/lib/chart/dashboard-canvas";
import { useCrossGridTuneStore, type CrossGridSide } from "@/stores/cross-grid-tune-store";

/**
 * Biwheel aspect grid design tuner (development builds, Shift+Cmd+D): the
 * bottom corner the cross grid sits in, and how much of the wheel's
 * outer-label band may reach toward it. Picks are then baked into
 * CROSS_GRID_SIDE_DEFAULT and CROSS_LABEL_BAND; double-click the slider for its default.
 */
export function CrossGridTuner() {
  return (
    <DevPanel id="crossGrid" titleKey="dashboard.crossTuner.title">
      <CrossGridTunerBody />
    </DevPanel>
  );
}

function CrossGridTunerBody() {
  const t = useT();
  const side = useCrossGridTuneStore((state) => state.side);
  const setSide = useCrossGridTuneStore((state) => state.setSide);
  const band = useCrossGridTuneStore((state) => state.band);
  const setBand = useCrossGridTuneStore((state) => state.setBand);
  const option = (value: CrossGridSide, label: string) => (
    <button
      type="button"
      aria-pressed={side === value}
      className="flex-1 rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent aria-pressed:bg-accent"
      onClick={() => setSide(value)}
    >
      {t(label)}
    </button>
  );
  return (
    <div className="flex flex-col gap-1">
      <span>{t("dashboard.crossTuner.side")}</span>
      <div className="flex gap-1">
        {option("left", "dashboard.crossTuner.left")}
        {option("right", "dashboard.crossTuner.right")}
      </div>
      <label className="flex flex-col">
        <span className="flex justify-between gap-2">
          <span>{t("dashboard.crossTuner.labelBand")}</span>
          <span className="tabular-nums">{Math.round(band * 100)} %</span>
        </span>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={band}
          onChange={(e) => setBand(Number(e.target.value))}
          onDoubleClick={() => setBand(CROSS_LABEL_BAND)}
        />
      </label>
    </div>
  );
}
