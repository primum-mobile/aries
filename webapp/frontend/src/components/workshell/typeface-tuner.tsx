// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useEffect, useRef, useState } from "react";

import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { fetchOptions, patchOptions, type OptionsPayload } from "@/lib/daemon/client";
import { shippedTuneForFace, tuneForFace, typefaceTunesCss, uiFaceFamily, type TypefaceTune } from "@/lib/typeface-text";
import { useT } from "@/lib/i18n/i18n";
import { useChartStyleEditorStore } from "@/stores/chart-style-editor-store";
import { useDesignTunerStore } from "@/stores/design-tuner-store";
import { useThemeStore } from "@/stores/theme-store";
import { useTypefaceTuneStore } from "@/stores/typeface-tune-store";

import { DevPanel } from "./dev-panel";
import { exportTextContent } from "./text-export";

type Row = Readonly<{
  key: keyof TypefaceTune;
  label: string;
  min: number;
  max: number;
  step: number;
  digits: number;
}>;

const ROWS: readonly Row[] = [
  { key: "tracking", label: "settings.typefaceTuner.tracking", min: -0.05, max: 0.15, step: 0.005, digits: 3 },
  { key: "wordSpacing", label: "settings.typefaceTuner.wordSpacing", min: -0.5, max: 0.6, step: 0.01, digits: 2 },
  { key: "leading", label: "settings.typefaceTuner.leading", min: 0.8, max: 1.6, step: 0.01, digits: 2 },
];

/** Generic families the Typeface menu offers under a translated name. */
const GENERIC_FACE_LABEL: Readonly<Record<string, string>> = { "system-ui": "settings.systemFont" };

/**
 * Main-window host, every build (release included): Shift+Cmd+D shows the
 * Typography panel for whichever face is chosen. The theme provider puts the
 * face's values on the root in every window.
 */
export function TypefaceTunerHost() {
  const open = useDesignTunerStore((state) => state.open);
  const face = useThemeStore((state) => uiFaceFamily(state.theme?.appTokens?.["--aries-font-ui"]));
  return open && face ? <TypefaceTuner /> : null;
}

/**
 * The Settings typeface choice (display.fontfamily), written exactly as the
 * Settings Typeface row writes it: the same daemon option, so the whole app
 * and Settings follow, and the spacing rows below switch to the new face.
 * Writes run one after another so a quick run through the menu lands on the
 * last pick. A change made elsewhere moves the face, which rereads options.
 */
function FaceSelect({ face }: Readonly<{ face: string }>) {
  const t = useT();
  const [options, setOptions] = useState<OptionsPayload | null>(null);
  const writes = useRef<Promise<unknown>>(Promise.resolve());
  useEffect(() => {
    const controller = new AbortController();
    fetchOptions(controller.signal).then(setOptions).catch(() => undefined);
    return () => controller.abort();
  }, [face]);
  const profiles = options?.catalog.fontProfiles ?? [];
  if (!options || profiles.length === 0) {
    return (
      <div className="truncate font-semibold" title={face}>
        {GENERIC_FACE_LABEL[face] ? t(GENERIC_FACE_LABEL[face]) : face}
      </div>
    );
  }
  const choose = (fontfamily: string) => {
    setOptions({ ...options, display: { ...options.display, fontfamily } });
    // As Settings does: an appearance change leaves Style Lab's parked preview,
    // unless it edits the theme's own font (the main window paints that).
    if (!options.display.fontfamily_from_theme) {
      useChartStyleEditorStore.getState().setLiveAppThemePreview(false);
    }
    writes.current = writes.current
      .then(() => patchOptions({ display: { fontfamily } }))
      .catch(() => fetchOptions().then(setOptions))
      .catch(() => undefined);
  };
  return (
    <select
      data-aries-control-appearance="local"
      value={options.display.fontfamily}
      aria-label={t("settings.typeface")}
      onChange={(event) => choose(event.currentTarget.value)}
      className="h-[var(--aries-control-height-small)] w-full rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-inspector-divider-color)] bg-[var(--aries-inspector-background)] px-[var(--aries-control-gap-compact)] font-semibold outline-none"
    >
      {profiles.map((profile) => (
        <option key={profile.value} value={profile.value}>
          {profile.labelKey ? t(profile.labelKey) : profile.label}
        </option>
      ))}
    </select>
  );
}

/**
 * Typography panel: the Settings typeface menu, then per-typeface text tools
 * in tabs. Spacing holds tracking,
 * word spacing and leading of running text for the current UI face; Export
 * saves every tuned face as `:root[data-ui-face]` CSS in a .txt file that a
 * tester can send and that bakes straight into globals.css
 * (lib/typeface-text.ts). Double-click a slider for its shipped value.
 */
export function TypefaceTuner() {
  return (
    <DevPanel id="typeface" titleKey="settings.typefaceTuner.title" width="narrow" shipped>
      <TypefaceTunerBody />
    </DevPanel>
  );
}

const TABS = [{ id: "spacing", label: "settings.typefaceTuner.tabSpacing" }] as const;

function TypefaceTunerBody() {
  const t = useT();
  const face = useTypefaceTuneStore((state) => state.face);
  const tune = useTypefaceTuneStore((state) => tuneForFace(state.tunes, state.face));
  // Reset and a double-click return the face to its baked values.
  const shipped = useTypefaceTuneStore((state) => shippedTuneForFace(state.face));
  const setTune = useTypefaceTuneStore((state) => state.set);
  const [tab, setTab] = useState<string>(TABS[0].id);
  const [exportFailed, setExportFailed] = useState(false);
  if (!face) return null;
  const exportCss = async () => {
    setExportFailed(false);
    const { tunes, face: current } = useTypefaceTuneStore.getState();
    const text = typefaceTunesCss(tunes, current, t("settings.typefaceTuner.exportHeader"), new Date().toISOString());
    try {
      await exportTextContent({
        filename: "aries-typography.txt",
        text,
        extension: "txt",
        title: t("settings.typefaceTuner.exportTitle"),
        filters: [{ name: t("settings.typefaceTuner.textFiles"), extensions: ["txt"] }],
      });
    } catch {
      setExportFailed(true);
    }
  };
  return (
    <>
      <FaceSelect face={face} />
      <Tabs value={tab} onValueChange={(next) => setTab(String(next))} className="gap-2">
        <TabsList className="w-full">
          {TABS.map((page) => (
            <TabsTrigger key={page.id} value={page.id} className="min-w-0 px-1 font-sans text-[length:var(--aries-font-size-small)]">
              <span className="truncate">{t(page.label)}</span>
            </TabsTrigger>
          ))}
        </TabsList>
        <TabsContent value="spacing" className="flex flex-col gap-1">
          {ROWS.map((row) => (
            <label key={row.key} className="flex flex-col">
              <span className="flex justify-between gap-2">
                <span>{t(row.label)}</span>
                <span className="tabular-nums">{tune[row.key].toFixed(row.digits)}</span>
              </span>
              <input
                type="range"
                min={row.min}
                max={row.max}
                step={row.step}
                value={tune[row.key]}
                onChange={(e) => setTune({ ...tune, [row.key]: Number(e.target.value) })}
                onDoubleClick={() => setTune({ ...tune, [row.key]: shipped[row.key] })}
              />
            </label>
          ))}
          <button
            type="button"
            className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
            onClick={() => setTune(shipped)}
          >
            {t("settings.typefaceTuner.reset")}
          </button>
        </TabsContent>
      </Tabs>
      <button
        type="button"
        className="rounded-[var(--aries-radius-control-compact)] ring-1 ring-foreground/20 hover:bg-accent"
        onClick={() => void exportCss()}
      >
        {t("settings.typefaceTuner.export")}
      </button>
      {exportFailed ? <div role="alert" className="text-[color:var(--aries-validation-error)]">{t("settings.typefaceTuner.exportFailed")}</div> : null}
    </>
  );
}
