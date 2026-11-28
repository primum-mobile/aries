// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useMemo, useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { readSquareFigureStyle } from "@/lib/chart/square-figure-render-style";
import {
  SQUARE_TUNE_PRESET_IDS,
  SQUARE_TUNE_SLIDERS,
  squareTuneDefaultValue,
  squareTunePreset,
  type SquareFigureTune,
  type SquareTunePresetId,
  type SquareTuneValueKey,
} from "@/lib/chart/square-figure-tune";
import { useT } from "@/lib/i18n/i18n";
import { useSquareFigureTuneStore } from "@/stores/square-figure-tune-store";
import { DevPanel } from "./dev-panel";
import { readTunerTab, writeTunerTab } from "./ephemeris-tuner-tabs";
import { squareTunerControls, squareTunerTabs, type SquareTunerControl, type SquareTunerTabId } from "./square-figure-tuner-tabs";

type Choice = Exclude<keyof SquareFigureTune, "values">;

const TAB_STORAGE_KEY = "aries.designTuner.squareFigureTab";

const PRESET_LABELS: Record<SquareTunePresetId, string> = {
  fallback: "chart.squareTuner.presetFallback",
  proposal: "chart.squareTuner.presetProposal",
  proposal2: "chart.squareTuner.presetProposal2",
  proposal3: "chart.squareTuner.presetProposal3",
  proposal4: "chart.squareTuner.presetProposal4",
};

/**
 * Square figure dev panel (development builds, Shift+Cmd+D while the chart
 * draws square): the new figure or the old square, and the figure's cusp
 * placement, fit policy, sizes, numerals, lines and centre. Every change
 * repaints the square at once; a slider is saved when released (double-click
 * for its default). The legacy drawing keeps the old square's own sizes.
 */
export function SquareFigureTuner() {
  return (
    <DevPanel id="squareFigure" titleKey="chart.squareTuner.title">
      <SquareFigureTunerBody />
    </DevPanel>
  );
}

function SquareFigureTunerBody() {
  const t = useT();
  const tune = useSquareFigureTuneStore((state) => state.tune);
  const setChoice = useSquareFigureTuneStore((state) => state.setChoice);
  const setValue = useSquareFigureTuneStore((state) => state.setValue);
  const save = useSquareFigureTuneStore((state) => state.save);
  const reset = useSquareFigureTuneStore((state) => state.reset);
  const applyPreset = useSquareFigureTuneStore((state) => state.applyPreset);
  const preset = squareTunePreset(tune);
  // Slider defaults: the resolved tokens (what the figure draws with no tune).
  const tokens = useMemo(() => readSquareFigureStyle(typeof document === "undefined" ? null : document.documentElement), []);
  const tabs = squareTunerTabs(tune);
  const [stored, setTab] = useState<SquareTunerTabId>(() => readTunerTab(TAB_STORAGE_KEY, tabs));
  // A remembered tab that is gone (renamed, or hidden by the Legacy drawing) shows the first.
  const tab = (tabs.find((candidate) => candidate.id === stored) ?? tabs[0]).id;
  const sliderRow = (key: SquareTuneValueKey, label: string) => {
    const spec = SQUARE_TUNE_SLIDERS[key];
    const value = tune.values[key] ?? squareTuneDefaultValue(key, tokens, tune.centre);
    return (
      <label key={key} className="flex flex-col">
        <span className="flex justify-between gap-2">
          <span>{t(label)}</span>
          <span className="tabular-nums">{value.toFixed(spec.digits)}</span>
        </span>
        <input
          type="range"
          min={spec.min}
          max={spec.max}
          step={spec.step}
          value={value}
          onChange={(e) => setValue(key, Number(e.target.value))}
          onPointerUp={save}
          onKeyUp={save}
          onBlur={save}
          onDoubleClick={() => { setValue(key, null); save(); }}
        />
      </label>
    );
  };
  const control = (row: SquareTunerControl, index: number) => {
    if (row.kind === "slider") return sliderRow(row.key, row.label);
    if (row.kind === "centreLead") return sliderRow(tune.centre === "list" ? "listLineHeight" : "centreLineHeight", row.label);
    if (row.kind === "toggle") {
      return (
        <label key={row.key} className="flex items-center justify-between">
          <span>{t(row.label)}</span>
          <input type="checkbox" checked={tune[row.key]} onChange={(e) => setChoice(row.key, e.target.checked)} />
        </label>
      );
    }
    return (
      <label key={`${row.key}:${index}`} className="flex items-center justify-between gap-2">
        <span>{t(row.label)}</span>
        <select
          data-aries-surface="control"
          value={tune[row.key]}
          onChange={(e) => setChoice(row.key as Choice, e.target.value as never)}
        >
          {row.options.map((option) => (
            <option key={option} value={option}>{t(row.labels[option])}</option>
          ))}
        </select>
      </label>
    );
  };
  return (
    <>
      <div className="grid grid-cols-3 gap-1" role="group" aria-label={t("chart.squareTuner.presets")}>
        {SQUARE_TUNE_PRESET_IDS.map((id) => (
          <button
            key={id}
            type="button"
            aria-pressed={preset === id}
            className={`rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent ${preset === id ? "bg-accent" : ""}`}
            onClick={() => applyPreset(id)}
          >
            {t(PRESET_LABELS[id])}
          </button>
        ))}
      </div>
      <Tabs
        value={tab}
        onValueChange={(next) => {
          const id = tabs.find((candidate) => candidate.id === next)?.id ?? tabs[0].id;
          setTab(id);
          writeTunerTab(TAB_STORAGE_KEY, id);
        }}
        className="gap-2"
      >
        <TabsList className="w-full">
          {tabs.map((page) => (
            <TabsTrigger key={page.id} value={page.id} className="min-w-0 px-1 font-sans text-[length:var(--aries-font-size-small)]">
              <span className="truncate">{t(page.label)}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        {tabs.map((page) => (
          <TabsContent key={page.id} value={page.id} className="flex flex-col gap-2">
            {squareTunerControls(page, tune).map(control)}
          </TabsContent>
        ))}
      </Tabs>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={reset}
      >
        {t("chart.squareTuner.reset")}
      </button>
    </>
  );
}
