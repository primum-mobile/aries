// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useT } from "@/lib/i18n/i18n";
import { DESIGN_TUNERS_ENABLED, useDesignTunerStore } from "@/stores/design-tuner-store";
import {
  INSPECTOR_GLYPH_PLACES, SIDEBAR_CLOSE_DEFAULTS, TITLEBAR_GLYPH_SLOTS, useSidebarBandStore, type InspectorGlyphPlace,
  type SidebarBandVariant, type SidebarCloseTuneKey, type TitlebarGlyphSlot,
} from "@/stores/sidebar-band-store";

import { DevPanel } from "./dev-panel";
import { TITLEBAR_GLYPHS } from "./titlebar-glyphs";

const OPTIONS: readonly { value: SidebarBandVariant; label: string }[] = [
  { value: "off", label: "sidebar.bandTuner.off" },
  { value: "title", label: "sidebar.bandTuner.title" },
  { value: "pull", label: "sidebar.bandTuner.pull" },
];

const CLOSE_SLIDERS: readonly { key: SidebarCloseTuneKey; label: string; min: number; max: number; unit: string }[] = [
  { key: "size", label: "sidebar.bandTuner.closeSize", min: 8, max: 16, unit: "px" },
  { key: "tone", label: "sidebar.bandTuner.closeTone", min: 20, max: 60, unit: "%" },
  { key: "gap", label: "sidebar.bandTuner.closeGap", min: 0, max: 20, unit: "px" },
  { key: "pitch", label: "sidebar.bandTuner.glyphGap", min: 0, max: 16, unit: "px" },
  { key: "extra", label: "sidebar.bandTuner.settingsGap", min: 0, max: 32, unit: "px" },
];

// Each glyph row is named by what the glyph opens or does.
const GLYPH_SLOT_LABELS: Readonly<Record<TitlebarGlyphSlot, string>> = {
  sidebarToggle: "toolbar.toggleSidebar",
  editChart: "toolbar.editChartData",
  close: "settings.close",
  list: "optmenu.list",
  quickOptions: "quickopt.quickOptions",
  sideBySide: "chartview.sideBySide",
  search: "toolbar.search",
  events: "chartEvents.title",
  notes: "notes.title",
  settings: "toolbar.settings",
  inspector: "mobile.nav.inspector",
};

const INSPECTOR_PLACE_LABELS: Readonly<Record<InspectorGlyphPlace, string>> = {
  outer: "sidebar.bandTuner.inspectorOuter",
  inPlace: "sidebar.bandTuner.inspectorInPlace",
  groupEnd: "sidebar.bandTuner.inspectorGroupEnd",
};

/**
 * Right sidebar band trial (development builds, Shift+Cmd+D on the desktop):
 * the shipped band, the pane title moved into the band, or the band kept with
 * the header's top padding removed. Below, the corner X: its size, its tone
 * and the gap to the List glyph, then the gap between titlebar glyphs and the
 * extra gap before Settings (0 spaces them equally; double-click a slider for
 * the shipped value). Then where the Inspector glyph sits, and a
 * row of candidates per glyph; the first of each is shipped.
 */
export function SidebarBandTunerHost() {
  const open = useDesignTunerStore((state) => state.open);
  if (!DESIGN_TUNERS_ENABLED || !open) return null;
  return (
    <DevPanel id="sidebarBand" titleKey="sidebar.bandTuner.name" width="narrow">
      <SidebarBandTunerBody />
    </DevPanel>
  );
}

function SidebarBandTunerBody() {
  const t = useT();
  const variant = useSidebarBandStore((state) => state.variant);
  const setVariant = useSidebarBandStore((state) => state.set);
  const close = useSidebarBandStore((state) => state.close);
  const setClose = useSidebarBandStore((state) => state.setClose);
  const inspectorPlace = useSidebarBandStore((state) => state.inspectorPlace);
  const setInspectorPlace = useSidebarBandStore((state) => state.setInspectorPlace);
  const glyphs = useSidebarBandStore((state) => state.glyphs);
  const setGlyph = useSidebarBandStore((state) => state.setGlyph);
  return (
    <div className="flex flex-col gap-1">
      {OPTIONS.map((option) => (
        <label key={option.value} className="flex items-center gap-2">
          <input type="radio" name="sidebar-band" checked={variant === option.value}
            onChange={() => setVariant(option.value)} />
          <span>{t(option.label)}</span>
        </label>
      ))}
      {CLOSE_SLIDERS.map((slider) => (
        <label key={slider.key} className="flex flex-col">
          <span className="flex justify-between gap-2">
            <span>{t(slider.label)}</span>
            <span className="tabular-nums">{close[slider.key]}{slider.unit}</span>
          </span>
          <input type="range" min={slider.min} max={slider.max} step={1} value={close[slider.key]}
            onChange={(e) => setClose(slider.key, Number(e.target.value))}
            onDoubleClick={() => setClose(slider.key, SIDEBAR_CLOSE_DEFAULTS[slider.key])} />
        </label>
      ))}
      <span>{t("sidebar.bandTuner.inspectorPlace")}</span>
      {INSPECTOR_GLYPH_PLACES.map((place) => (
        <label key={place} className="flex items-center gap-2">
          <input type="radio" name="sidebar-band-inspector-place" checked={inspectorPlace === place}
            onChange={() => setInspectorPlace(place)} />
          <span>{t(INSPECTOR_PLACE_LABELS[place])}</span>
        </label>
      ))}
      {TITLEBAR_GLYPH_SLOTS.map((slot) => {
        const candidates = TITLEBAR_GLYPHS[slot];
        const picked = candidates.some((candidate) => candidate.id === glyphs[slot]) ? glyphs[slot] : candidates[0].id;
        return (
          <div key={slot} className="flex flex-col">
            <span>{t(GLYPH_SLOT_LABELS[slot])}</span>
            <div className="flex flex-wrap gap-1">
              {candidates.map(({ id, icon: Glyph }, index) => (
                <button key={id} type="button" aria-pressed={picked === id}
                  aria-label={t("sidebar.bandTuner.glyphOption", { n: index + 1 })}
                  className="flex h-[var(--morinus-header-btn-h)] w-[var(--morinus-header-btn-w)] items-center justify-center rounded-[var(--morinus-header-btn-radius)] hover:bg-accent aria-pressed:bg-accent"
                  onClick={() => setGlyph(slot, id)}>
                  <Glyph aria-hidden className="size-[var(--morinus-header-icon-size)]" />
                </button>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}
