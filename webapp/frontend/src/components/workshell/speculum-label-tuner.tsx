// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useT } from "@/lib/i18n/i18n";
import { cn } from "@/lib/utils";
import {
  SPECULUM_BAND_TITLES,
  SPECULUM_BODY_HEADERS,
  SPECULUM_LABEL_TUNE_DEFAULT,
  useSpeculumLabelTuneStore,
  type SpeculumLabelAlign,
} from "@/stores/speculum-label-tune-store";

import { DevPanel } from "./dev-panel";

const ALIGNS: readonly { value: SpeculumLabelAlign; label: string }[] = [
  { value: "left", label: "tables.speculumLabelTuner.left" },
  { value: "center", label: "tables.speculumLabelTuner.center" },
  { value: "right", label: "tables.speculumLabelTuner.right" },
];

const SELECT_CLASS = "h-[var(--aries-control-height-small)] w-full rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-inspector-divider-color)] bg-[var(--aries-inspector-background)] px-[var(--aries-control-gap-compact)] outline-none";

/** The gap slider's value while the table keeps its own cell padding
 * (`--aries-table-pane-cell-x`, in em). */
const GAP_SHIPPED_EM = 0.667;

/**
 * Speculum label design tuner (development builds, Shift+Cmd+D with the
 * Speculum in the bottom pane): the body column's alignment, a name after
 * each glyph, and the space before the column's divider. Values are picked
 * here and then baked; double-click the slider for the table's own padding.
 */
export function SpeculumLabelTuner() {
  return (
    <DevPanel id="speculumLabel" titleKey="tables.speculumLabelTuner.title" width="narrow">
      <SpeculumLabelTunerBody />
    </DevPanel>
  );
}

function SpeculumLabelTunerBody() {
  const t = useT();
  const tune = useSpeculumLabelTuneStore((state) => state.tune);
  const setTune = useSpeculumLabelTuneStore((state) => state.set);
  return (
    <>
      <div className="flex flex-col gap-1">
        <span>{t("tables.speculumLabelTuner.alignment")}</span>
        <div role="radiogroup" aria-label={t("tables.speculumLabelTuner.alignment")} className="flex gap-1">
          {ALIGNS.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={tune.align === option.value}
              className={cn(
                "flex-1 rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent",
                tune.align === option.value && "bg-accent font-semibold",
              )}
              onClick={() => setTune({ ...tune, align: option.value })}
            >
              {t(option.label)}
            </button>
          ))}
        </div>
      </div>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={tune.names} onChange={(e) => setTune({ ...tune, names: e.target.checked })} />
        <span>{t("tables.speculumLabelTuner.names")}</span>
      </label>
      <label className="flex flex-col">
        <span className="flex justify-between gap-2">
          <span>{t("tables.speculumLabelTuner.gap")}</span>
          <span className="tabular-nums">{(tune.gap ?? GAP_SHIPPED_EM).toFixed(2)}</span>
        </span>
        <input
          type="range"
          min={0}
          max={3}
          step={0.05}
          value={tune.gap ?? GAP_SHIPPED_EM}
          onChange={(e) => setTune({ ...tune, gap: Number(e.target.value) })}
          onDoubleClick={() => setTune({ ...tune, gap: null })}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span>{t("tables.speculumLabelTuner.bandTitle")}</span>
        <select
          data-aries-control-appearance="local"
          className={SELECT_CLASS}
          value={tune.band}
          onChange={(e) => setTune({ ...tune, band: e.target.value as typeof tune.band })}
        >
          {SPECULUM_BAND_TITLES.map((value) => (
            <option key={value} value={value}>{t(`tables.speculumLabelTuner.band.${value}`)}</option>
          ))}
        </select>
      </label>
      <label className="flex items-center gap-2">
        <input type="checkbox" checked={tune.bandDate} onChange={(e) => setTune({ ...tune, bandDate: e.target.checked })} />
        <span>{t("tables.speculumLabelTuner.bandDate")}</span>
      </label>
      <label className="flex flex-col gap-1">
        <span>{t("tables.speculumLabelTuner.columnHeader")}</span>
        <select
          data-aries-control-appearance="local"
          className={SELECT_CLASS}
          value={tune.header}
          onChange={(e) => setTune({ ...tune, header: e.target.value as typeof tune.header })}
        >
          {SPECULUM_BODY_HEADERS.map((value) => (
            <option key={value} value={value}>{t(`tables.speculumLabelTuner.header.${value}`)}</option>
          ))}
        </select>
      </label>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => setTune({ ...SPECULUM_LABEL_TUNE_DEFAULT })}
      >
        {t("chart.frameTuner.reset")}
      </button>
    </>
  );
}
