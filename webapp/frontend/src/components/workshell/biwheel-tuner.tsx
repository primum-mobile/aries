// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import {
  BIWHEEL_DEFAULTS,
  BIWHEEL_PARAM_GROUPS,
  biwheelParamSpecs,
  type BiwheelDesign,
  type BiwheelParamGroup,
  type BiwheelParamSpec,
  type HamburgDesign,
} from "@/lib/chart/biwheel-style-params";
import { useT } from "@/lib/i18n/i18n";
import { useBiwheelTuneStore } from "@/stores/biwheel-tune-store";

import { DevPanel } from "./dev-panel";

const HAMBURG_DESIGNS: readonly HamburgDesign[] = ["hamburg27", "hamburg20"];
const DESIGN_LABEL: Record<HamburgDesign, string> = {
  hamburg27: "chart.biwheelTuner.design.hamburg27",
  hamburg20: "chart.biwheelTuner.design.hamburg20",
};
const GROUP_LABEL: Record<BiwheelParamGroup, string> = {
  houses: "chart.biwheelTuner.group.houses",
  zodiac: "chart.biwheelTuner.group.zodiac",
  type: "chart.biwheelTuner.group.type",
  weight: "chart.biwheelTuner.group.weight",
  outside: "chart.biwheelTuner.group.outside",
};

/**
 * Bi-wheel design tuner (development builds, Shift+Cmd+D on a Classic or
 * Hamburg bi-wheel): Hamburg 27 or 20, and the design's values. Values are
 * picked here and then baked into BIWHEEL_DEFAULTS; double-click a slider
 * for its default.
 */
export function BiwheelTuner({ style }: { style: "classic" | "hamburg" }) {
  return (
    <DevPanel id="biwheel" titleKey="chart.biwheelTuner.title">
      <BiwheelTunerBody style={style} />
    </DevPanel>
  );
}

function BiwheelTunerBody({ style }: { style: "classic" | "hamburg" }) {
  const t = useT();
  const tune = useBiwheelTuneStore((state) => state.tune);
  const setHamburgDesign = useBiwheelTuneStore((state) => state.setHamburgDesign);
  const setValue = useBiwheelTuneStore((state) => state.setValue);
  const reset = useBiwheelTuneStore((state) => state.reset);
  const design: BiwheelDesign = style === "classic" ? "classic" : tune.hamburgDesign;
  const values = { ...BIWHEEL_DEFAULTS[design], ...tune.overrides[design] };
  const specs = biwheelParamSpecs(design);
  const control = (spec: BiwheelParamSpec) => {
    const value = values[spec.key];
    const label = t(spec.label);
    if (spec.kind === "toggle") {
      return (
        <label key={spec.key} className="flex items-center justify-between">
          <span>{label}</span>
          <input type="checkbox" checked={value >= 0.5} onChange={(e) => setValue(design, spec.key, e.target.checked ? 1 : 0)} />
        </label>
      );
    }
    if (spec.kind === "choice") {
      return (
        <label key={spec.key} className="flex items-center justify-between gap-2">
          <span>{label}</span>
          <select data-aries-surface="control" value={Math.round(value)} onChange={(e) => setValue(design, spec.key, Number(e.target.value))}>
            {(spec.options ?? []).map((option, index) => (
              <option key={option} value={index}>{t(option)}</option>
            ))}
          </select>
        </label>
      );
    }
    return (
      <label key={spec.key} className="flex flex-col">
        <span className="flex justify-between gap-2">
          <span>{label}</span>
          <span className="tabular-nums">{value.toFixed(3)}</span>
        </span>
        <input
          type="range"
          min={spec.min}
          max={spec.max}
          step={spec.step}
          value={value}
          onChange={(e) => setValue(design, spec.key, Number(e.target.value))}
          onDoubleClick={() => setValue(design, spec.key, BIWHEEL_DEFAULTS[design][spec.key])}
        />
      </label>
    );
  };
  return (
    <>
      {style === "hamburg" ? (
        <div className="flex gap-1">
          {HAMBURG_DESIGNS.map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={tune.hamburgDesign === option}
              className="flex-1 rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent aria-pressed:bg-accent"
              onClick={() => setHamburgDesign(option)}
            >
              {t(DESIGN_LABEL[option])}
            </button>
          ))}
        </div>
      ) : null}
      {BIWHEEL_PARAM_GROUPS.map((group) => {
        const inGroup = specs.filter((spec) => spec.group === group);
        return inGroup.length ? [
          <span key={`group:${group}`} className="mt-1 opacity-70">{t(GROUP_LABEL[group])}</span>,
          ...inGroup.map(control),
        ] : null;
      })}
      <button
        type="button"
        className="mt-1 rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => reset(design)}
      >
        {t("chart.biwheelTuner.reset")}
      </button>
    </>
  );
}
