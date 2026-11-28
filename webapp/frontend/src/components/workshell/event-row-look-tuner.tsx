// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useT } from "@/lib/i18n/i18n";
import { EVENT_ROW_LOOK_DEFAULT, useEventRowLookStore, type EventRowLook } from "@/stores/event-row-look-store";

import { DevPanel } from "./dev-panel";

/**
 * Events row look tuner (development builds, Shift+Cmd+D with an Events pane open):
 * flips the list between the shipped two-line row and the earlier wrapping row,
 * and pill against quiet tags. Reset returns to the shipped row.
 */
export function EventRowLookTuner() {
  return (
    <DevPanel id="eventRowLook" titleKey="chartEvents.rowTuner.title" width="narrow">
      <EventRowLookTunerBody />
    </DevPanel>
  );
}

function Choice<K extends "layout" | "tags">({ field, options }: {
  field: K;
  options: readonly { value: EventRowLook[K]; label: string }[];
}) {
  const t = useT();
  const look = useEventRowLookStore((state) => state.look);
  const setLook = useEventRowLookStore((state) => state.set);
  return (
    <div className="flex flex-col gap-1">
      {options.map((option) => (
        <label key={option.value} className="flex items-center gap-2">
          <input type="radio" name={`event-row-look-${field}`} checked={look[field] === option.value}
            onChange={() => setLook({ ...look, [field]: option.value })} />
          <span>{t(option.label)}</span>
        </label>
      ))}
    </div>
  );
}

function EventRowLookTunerBody() {
  const t = useT();
  const look = useEventRowLookStore((state) => state.look);
  const setLook = useEventRowLookStore((state) => state.set);
  return (
    <>
      <span>{t("chartEvents.rowTuner.layout")}</span>
      <Choice field="layout" options={[
        { value: "current", label: "chartEvents.rowTuner.layoutCurrent" },
        { value: "notes", label: "chartEvents.rowTuner.layoutNotes" },
      ]} />
      <span>{t("chartEvents.rowTuner.tags")}</span>
      <Choice field="tags" options={[
        { value: "pills", label: "chartEvents.rowTuner.tagsPills" },
        { value: "quiet", label: "chartEvents.rowTuner.tagsQuiet" },
      ]} />
      <label className="flex flex-col">
        <span className="flex justify-between gap-2">
          <span>{t("chartEvents.rowTuner.lineGap")}</span>
          <span className="tabular-nums">{`${look.lineGap}px`}</span>
        </span>
        <input type="range" min={0} max={12} step={1} value={look.lineGap}
          onChange={(e) => setLook({ ...look, lineGap: Number(e.target.value) })}
          onDoubleClick={() => setLook({ ...look, lineGap: EVENT_ROW_LOOK_DEFAULT.lineGap })} />
      </label>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => setLook({ ...EVENT_ROW_LOOK_DEFAULT })}
      >
        {t("chart.frameTuner.reset")}
      </button>
    </>
  );
}
