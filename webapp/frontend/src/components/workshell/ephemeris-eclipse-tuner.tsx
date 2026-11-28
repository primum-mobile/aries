// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ECLIPSE_HALO_INKS, EPHEMERIS_ECLIPSE_HALO_DEFAULT, type EclipseHaloInk } from "@/lib/chart/ephemeris-eclipse-halo";
import { useT } from "@/lib/i18n/i18n";
import { useEphemerisEclipseTuneStore } from "@/stores/ephemeris-eclipse-tune-store";

import { DevPanel } from "./dev-panel";
import {
  ECLIPSE_TUNER_TAB_STORAGE_KEY,
  ECLIPSE_TUNER_TABS,
  readTunerTab,
  writeTunerTab,
  type EclipseTunerControl,
  type EclipseTunerTabId,
} from "./ephemeris-tuner-tabs";

/** Each colour role's label key. */
const INK_LABELS: Readonly<Record<EclipseHaloInk, string>> = {
  outOfBounds: "ephem.eclipseTuner.inkOutOfBounds",
  ink: "ephem.eclipseTuner.inkMoon",
  muted: "ephem.eclipseTuner.inkMuted",
  frame: "ephem.eclipseTuner.inkFrame",
  rule: "ephem.eclipseTuner.inkRule",
};

/**
 * Graphic Ephemeris eclipse halo design tuner (development builds,
 * Shift+Cmd+D): values are picked here and then baked into
 * EPHEMERIS_ECLIPSE_HALO_DEFAULT; double-click a slider for its default.
 * Every change repaints the plot only. Tabs: ephemeris-tuner-tabs.
 */
export function EphemerisEclipseTuner() {
  return (
    <DevPanel id="ephemerisEclipse" titleKey="ephem.eclipseTuner.title" width="narrow">
      <EphemerisEclipseTunerBody />
    </DevPanel>
  );
}

function EphemerisEclipseTunerBody() {
  const t = useT();
  const tune = useEphemerisEclipseTuneStore((state) => state.tune);
  const setTune = useEphemerisEclipseTuneStore((state) => state.set);
  const [tab, setTab] = useState<EclipseTunerTabId>(() => readTunerTab(ECLIPSE_TUNER_TAB_STORAGE_KEY, ECLIPSE_TUNER_TABS));
  const control = (row: EclipseTunerControl) => {
    if (row.kind === "toggle") {
      return (
        <label key={row.key} className="flex items-center justify-between">
          <span>{t(row.label)}</span>
          <input type="checkbox" checked={tune[row.key]} onChange={(e) => setTune({ ...tune, [row.key]: e.target.checked })} />
        </label>
      );
    }
    if (row.kind === "ink") {
      return (
        <label key={row.key} className="flex items-center justify-between gap-2">
          <span>{t(row.label)}</span>
          <select
            data-aries-surface="control"
            className="rounded-[var(--aries-radius-control-compact)] bg-transparent ring-1 ring-foreground/20"
            value={tune[row.key]}
            onChange={(e) => setTune({ ...tune, [row.key]: e.target.value as EclipseHaloInk })}
          >
            {ECLIPSE_HALO_INKS.map((role) => (
              <option key={role} value={role}>
                {t(INK_LABELS[role])}
              </option>
            ))}
          </select>
        </label>
      );
    }
    return (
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
          onDoubleClick={() => setTune({ ...tune, [row.key]: EPHEMERIS_ECLIPSE_HALO_DEFAULT[row.key] })}
        />
      </label>
    );
  };
  return (
    <>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          const id = ECLIPSE_TUNER_TABS.find((candidate) => candidate.id === next)?.id ?? ECLIPSE_TUNER_TABS[0].id;
          setTab(id);
          writeTunerTab(ECLIPSE_TUNER_TAB_STORAGE_KEY, id);
        }}
        className="gap-2"
      >
        <TabsList className="w-full">
          {ECLIPSE_TUNER_TABS.map((page) => (
            <TabsTrigger
              key={page.id}
              value={page.id}
              className="min-w-0 px-1 font-sans text-[length:var(--aries-font-size-small)]"
            >
              <span className="truncate">{t(page.label)}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {ECLIPSE_TUNER_TABS.map((page) => (
          <TabsContent key={page.id} value={page.id} className="flex flex-col gap-1">
            {page.sections.flatMap((section) => section.controls.map(control))}
          </TabsContent>
        ))}
      </Tabs>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => setTune(EPHEMERIS_ECLIPSE_HALO_DEFAULT)}
      >
        {t("ephem.eclipseTuner.reset")}
      </button>
    </>
  );
}
