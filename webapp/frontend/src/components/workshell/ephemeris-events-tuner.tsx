// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { EPHEMERIS_EVENT_FLAGS_DEFAULT } from "@/lib/chart/ephemeris-event-flags";
import { useT } from "@/lib/i18n/i18n";
import { useEphemerisEventsTuneStore } from "@/stores/ephemeris-events-tune-store";

import { DevPanel } from "./dev-panel";
import {
  EVENTS_TUNER_TAB_STORAGE_KEY,
  EVENTS_TUNER_TABS,
  readTunerTab,
  writeTunerTab,
  type EventsTunerControl,
  type EventsTunerTabId,
} from "./ephemeris-tuner-tabs";

/**
 * Graphic Ephemeris event flags design tuner (development builds,
 * Shift+Cmd+D): values are picked here and then baked into
 * EPHEMERIS_EVENT_FLAGS_DEFAULT; double-click a slider for its default.
 * Every change repaints the plot only. Tabs: ephemeris-tuner-tabs.
 */
export function EphemerisEventsTuner() {
  return (
    <DevPanel id="ephemerisEvents" titleKey="ephem.eventsTuner.title">
      <EphemerisEventsTunerBody />
    </DevPanel>
  );
}

function EphemerisEventsTunerBody() {
  const t = useT();
  const tune = useEphemerisEventsTuneStore((state) => state.tune);
  const setTune = useEphemerisEventsTuneStore((state) => state.set);
  const [tab, setTab] = useState<EventsTunerTabId>(() => readTunerTab(EVENTS_TUNER_TAB_STORAGE_KEY, EVENTS_TUNER_TABS));
  const control = (row: EventsTunerControl) => row.kind === "slider" ? (
    <label key={row.key} className="flex flex-col">
      <span className="flex justify-between gap-2">
        <span>{t(row.label)}</span>
        <span className="tabular-nums">{row.shown(tune[row.key])}</span>
      </span>
      <input
        type="range"
        min={row.min}
        max={row.max}
        step={row.step}
        value={tune[row.key]}
        onChange={(e) => setTune({ ...tune, [row.key]: Number(e.target.value) })}
        onDoubleClick={() => setTune({ ...tune, [row.key]: EPHEMERIS_EVENT_FLAGS_DEFAULT[row.key] })}
      />
    </label>
  ) : (
    <label key={row.key} className="flex items-center justify-between">
      <span>{t(row.label)}</span>
      <input type="checkbox" checked={tune[row.key]} onChange={(e) => setTune({ ...tune, [row.key]: e.target.checked })} />
    </label>
  );
  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          const id = EVENTS_TUNER_TABS.find((candidate) => candidate.id === next)?.id ?? EVENTS_TUNER_TABS[0].id;
          setTab(id);
          writeTunerTab(EVENTS_TUNER_TAB_STORAGE_KEY, id);
        }}
        className="gap-2"
      >
        <TabsList className="w-full">
          {EVENTS_TUNER_TABS.map((page) => (
            <TabsTrigger
              key={page.id}
              value={page.id}
              className="min-w-0 px-1 font-sans text-[length:var(--aries-font-size-small)]"
            >
              <span className="truncate">{t(page.label)}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {EVENTS_TUNER_TABS.map((page) => (
          <TabsContent key={page.id} value={page.id} className="flex flex-col gap-2">
            {page.sections.map((section, index) => (
              <div key={"heading" in section ? section.heading : index} className="flex flex-col gap-1">
                {"heading" in section ? <span className="text-[color:var(--aries-text-muted)]">{t(section.heading)}</span> : null}
                {section.controls.map(control)}
              </div>
            ))}
          </TabsContent>
        ))}
      </Tabs>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => setTune(EPHEMERIS_EVENT_FLAGS_DEFAULT)}
      >
        {t("ephem.eventsTuner.reset")}
      </button>
    </>
  );
}
