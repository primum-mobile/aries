// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useT } from "@/lib/i18n/i18n";
import {
  EVENT_DRAG_GHOST_TUNE_DEFAULT,
  useEventDragGhostTuneStore,
  type EventDragGhostTune,
} from "@/stores/event-row-drag-store";

import { DevPanel } from "./dev-panel";

type Slider = { key: keyof EventDragGhostTune; label: string; min: number; max: number; step: number; unit: string; scale?: number };

/** Opacities are stored 0..1 and shown in percent. */
const SLIDERS: readonly Slider[] = [
  { key: "opacity", label: "chartEvents.dragTuner.opacity", min: 50, max: 100, step: 1, unit: "%", scale: 100 },
  { key: "step", label: "chartEvents.dragTuner.stackStep", min: 2, max: 24, step: 1, unit: "px" },
  { key: "depth", label: "chartEvents.dragTuner.rowsBehind", min: 0, max: 4, step: 1, unit: "" },
  { key: "flockMs", label: "chartEvents.dragTuner.flock", min: 0, max: 500, step: 10, unit: "ms" },
  { key: "dropMs", label: "chartEvents.dragTuner.drop", min: 0, max: 400, step: 10, unit: "ms" },
  { key: "rowsDim", label: "chartEvents.dragTuner.rowsDim", min: 20, max: 100, step: 1, unit: "%", scale: 100 },
  { key: "countX", label: "chartEvents.dragTuner.countAcross", min: 0, max: 32, step: 1, unit: "px" },
  { key: "countY", label: "chartEvents.dragTuner.countDown", min: 0, max: 32, step: 1, unit: "px" },
  { key: "groupOffset", label: "chartEvents.dragTuner.groupOffset", min: 0, max: 20, step: 1, unit: "px" },
];

/**
 * Event drag ghost tuner (development builds, Shift+Cmd+D with an Events pane
 * open): the stack's look and timing, read when the next drag starts. Values
 * are tuned here and then baked; double-click a slider for its default.
 */
export function EventDragGhostTuner() {
  return (
    <DevPanel id="eventDragGhost" titleKey="chartEvents.dragTuner.title" width="narrow">
      <EventDragGhostTunerBody />
    </DevPanel>
  );
}

function EventDragGhostTunerBody() {
  const t = useT();
  const tune = useEventDragGhostTuneStore((state) => state.tune);
  const setTune = useEventDragGhostTuneStore((state) => state.set);
  return (
    <>
      {SLIDERS.map(({ key, label, min, max, step, unit, scale = 1 }) => (
        <label key={key} className="flex flex-col">
          <span className="flex justify-between gap-2">
            <span>{t(label)}</span>
            <span className="tabular-nums">{`${Math.round(tune[key] * scale)}${unit}`}</span>
          </span>
          <input
            type="range"
            min={min}
            max={max}
            step={step}
            value={tune[key] * scale}
            onChange={(e) => setTune({ ...tune, [key]: Number(e.target.value) / scale })}
            onDoubleClick={() => setTune({ ...tune, [key]: EVENT_DRAG_GHOST_TUNE_DEFAULT[key] })}
          />
        </label>
      ))}
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => setTune({ ...EVENT_DRAG_GHOST_TUNE_DEFAULT })}
      >
        {t("chart.frameTuner.reset")}
      </button>
    </>
  );
}
