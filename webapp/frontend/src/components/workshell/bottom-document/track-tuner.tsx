// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useT } from "@/lib/i18n/i18n";

import { DevPanel } from "../dev-panel";
import { TRACK_MODE_DEFAULT, TRACK_PX_DEFAULT, TRACK_PX_MAX, TRACK_PX_MIN, useTrackModeStore, type TrackMode } from "./track-mode";

const MODES: readonly { value: TrackMode; label: string }[] = [
  { value: "fixed", label: "bottomPane.trackTuner.fixed" },
  { value: "stretch", label: "bottomPane.trackTuner.stretch" },
];

/**
 * Bottom-pane tile tracks (development builds, Shift+Cmd+D with the bottom
 * pane open): fixed tracks against tracks that stretch to the pane's width,
 * so both can be tried on a resize. Reset returns to fixed tracks.
 */
export function BottomPaneTrackTuner() {
  return (
    <DevPanel id="bottomPaneTracks" titleKey="bottomPane.trackTuner.title" width="narrow">
      <BottomPaneTrackTunerBody />
    </DevPanel>
  );
}

function BottomPaneTrackTunerBody() {
  const t = useT();
  const mode = useTrackModeStore((state) => state.mode);
  const setMode = useTrackModeStore((state) => state.set);
  const trackPx = useTrackModeStore((state) => state.trackPx);
  const setTrackPx = useTrackModeStore((state) => state.setTrackPx);
  return (
    <>
      <span>{t("bottomPane.trackTuner.width")}</span>
      <div className="flex flex-col gap-1">
        {MODES.map((option) => (
          <label key={option.value} className="flex items-center gap-2">
            <input type="radio" name="bottom-pane-tracks" checked={mode === option.value} onChange={() => setMode(option.value)} />
            <span>{t(option.label)}</span>
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1">
        <span>{`${t("bottomPane.trackTuner.track")} ${trackPx} px`}</span>
        <input type="range" min={TRACK_PX_MIN} max={TRACK_PX_MAX} step={10} value={trackPx} onChange={(event) => setTrackPx(Number(event.target.value))} />
      </label>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => { setMode(TRACK_MODE_DEFAULT); setTrackPx(TRACK_PX_DEFAULT); }}
      >
        {t("chart.frameTuner.reset")}
      </button>
    </>
  );
}
