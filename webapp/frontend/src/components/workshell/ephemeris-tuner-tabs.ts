// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Tab layout of the Graphic Ephemeris design tuners (Shift+Cmd+D on the
// plate): which control sits on which tab, under which sub-heading, in the
// order of its area on screen. Every field of a tune default is on exactly
// one tab (scripts/graphic-ephemeris-tuner-tabs.test.mjs). Development
// builds only; the open tab is a per-browser convenience.

import type { EclipseHaloInk, EphemerisEclipseHaloTune } from "@/lib/chart/ephemeris-eclipse-halo";
import type { EphemerisEventFlagsTune } from "@/lib/chart/ephemeris-event-flags";

type KeysOf<T, V> = { [K in keyof T]: T[K] extends V ? K : never }[keyof T];

export type TunerSlider<K extends string> = Readonly<{
  kind: "slider";
  key: K;
  label: string;
  min: number;
  max: number;
  step: number;
  shown: (value: number) => string;
}>;
export type TunerToggle<K extends string> = Readonly<{ kind: "toggle"; key: K; label: string }>;
export type TunerInk<K extends string> = Readonly<{ kind: "ink"; key: K; label: string }>;
export type TunerSection<C> = Readonly<{ heading?: string; controls: readonly C[] }>;
export type TunerTab<Id extends string, C> = Readonly<{ id: Id; label: string; sections: readonly TunerSection<C>[] }>;

// ---------------------------------------------------------------------------
// Event flags tune

type EventNumberKey = KeysOf<EphemerisEventFlagsTune, number>;
type EventSwitchKey = KeysOf<EphemerisEventFlagsTune, boolean>;
export type EventsTunerControl = TunerSlider<EventNumberKey> | TunerToggle<EventSwitchKey>;

const eSlider = (
  key: EventNumberKey, label: string, min: number, max: number, step: number, shown: (value: number) => string,
): EventsTunerControl => ({ kind: "slider", key, label, min, max, step, shown });
const eToggle = (key: EventSwitchKey, label: string): EventsTunerControl => ({ kind: "toggle", key, label });

const fixed = (digits: number, unit = "") => (value: number) => `${value.toFixed(digits)}${unit}`;
const plain = (unit = "") => (value: number) => `${value}${unit}`;

export const EVENTS_TUNER_TABS = [
  {
    id: "flags",
    label: "ephem.eventsTuner.tabFlags",
    sections: [
      {
        heading: "ephem.eventsTuner.sectionText",
        controls: [
          eSlider("textPx", "ephem.eventsTuner.textSize", 10, 15, 0.5, fixed(1, " px")),
          eSlider("labelWidth", "ephem.eventsTuner.labelWidth", 8, 22, 1, plain("×")),
          eSlider("noteLines", "ephem.eventsTuner.noteLines", 0, 6, 1, plain()),
          eSlider("spread", "ephem.eventsTuner.spread", 0, 100, 5, plain("%")),
          eToggle("avoidOverlaps", "ephem.eventsTuner.avoidOverlaps"),
          eToggle("fold", "ephem.eventsTuner.fold"),
        ],
      },
      {
        heading: "ephem.eventsTuner.sectionLine",
        controls: [
          eSlider("lineWidth", "ephem.eventsTuner.lineWidth", 0.5, 2.5, 0.25, fixed(2, " px")),
          eSlider("lineOpacity", "ephem.eventsTuner.lineOpacity", 10, 100, 5, plain("%")),
        ],
      },
      {
        heading: "ephem.eventsTuner.sectionBacking",
        controls: [
          eSlider("flagHalo", "ephem.eventsTuner.flagHalo", 0, 8, 0.5, fixed(1, " px")),
          eSlider("flagHaloOpacity", "ephem.eventsTuner.flagHaloOpacity", 0, 100, 5, plain("%")),
          eSlider("flagPanel", "ephem.eventsTuner.flagPanel", 0, 100, 5, plain("%")),
          eSlider("flagPanelRadius", "ephem.eventsTuner.flagPanelRadius", 0, 16, 1, plain(" px")),
          eSlider("flagPanelPad", "ephem.eventsTuner.flagPanelPad", 0, 24, 1, plain(" px")),
        ],
      },
      {
        heading: "ephem.eventsTuner.sectionUnfold",
        controls: [
          eSlider("unfoldLines", "ephem.eventsTuner.unfoldLines", 6, 60, 1, plain()),
          eSlider("unfoldRoom", "ephem.eventsTuner.unfoldRoom", 1, 2, 0.05, fixed(2, "×")),
          eSlider("unfoldHalo", "ephem.eventsTuner.unfoldHalo", 0, 8, 0.5, fixed(1, " px")),
          eSlider("unfoldHaloOpacity", "ephem.eventsTuner.unfoldHaloOpacity", 0, 100, 5, plain("%")),
          eSlider("unfoldPanel", "ephem.eventsTuner.unfoldPanel", 0, 100, 5, plain("%")),
          eSlider("unfoldPanelRadius", "ephem.eventsTuner.unfoldPanelRadius", 0, 16, 1, plain(" px")),
          eSlider("unfoldPanelPad", "ephem.eventsTuner.unfoldPanelPad", 0, 24, 1, plain(" px")),
        ],
      },
    ],
  },
  {
    id: "tags",
    label: "ephem.eventsTuner.tabTags",
    sections: [
      {
        controls: [
          eSlider("tagLightDark", "ephem.eventsTuner.tagLightDark", 60, 90, 1, plain("%")),
          eSlider("tagLightLight", "ephem.eventsTuner.tagLightLight", 35, 70, 1, plain("%")),
          eSlider("tagChroma", "ephem.eventsTuner.tagChroma", 6, 22, 1, plain()),
        ],
      },
    ],
  },
  {
    id: "directions",
    label: "ephem.eventsTuner.tabDirections",
    sections: [
      {
        controls: [
          eToggle("pdInEventRow", "ephem.eventsTuner.pdInEventRow"),
          eSlider("pdHitPx", "ephem.eventsTuner.pdHitPx", 10, 26, 0.5, fixed(1, " px")),
          eToggle("pdStemsFromLane", "ephem.eventsTuner.pdStemsFromLane"),
          eSlider("pdStemWidth", "ephem.eventsTuner.pdStemWidth", 0.5, 3, 0.25, fixed(2, " px")),
          eSlider("pdStemOpacity", "ephem.eventsTuner.pdStemOpacity", 0, 100, 5, plain("%")),
          eSlider("pdStripHeight", "ephem.eventsTuner.pdStripHeight", 8, 44, 1, plain(" px")),
          eSlider("pdLordGlyphScale", "ephem.eventsTuner.pdLordGlyphScale", 0.4, 1, 0.05, fixed(2, "×")),
          eToggle("pdEventsYield", "ephem.eventsTuner.pdEventsYield"),
        ],
      },
    ],
  },
  {
    id: "lanes",
    label: "ephem.eventsTuner.tabLanes",
    sections: [
      {
        heading: "ephem.eventsTuner.sectionTimeline",
        controls: [
          eSlider("bridgeOpacity", "ephem.eventsTuner.bridgeOpacity", 0, 60, 5, plain("%")),
          eSlider("markerSize", "ephem.eventsTuner.markerSize", 0.4, 1, 0.02, fixed(2, "×")),
          eSlider("laneRows", "ephem.eventsTuner.laneRows", 1, 8, 1, plain()),
          eToggle("laneDates", "ephem.eventsTuner.laneDates"),
        ],
      },
      {
        heading: "ephem.eventsTuner.sectionClusters",
        controls: [
          eSlider("clusterBarHeight", "ephem.eventsTuner.clusterBarHeight", 0.3, 1, 0.05, fixed(2, "×")),
          eSlider("clusterBarMin", "ephem.eventsTuner.clusterBarMin", 1, 4, 0.25, fixed(2, "×")),
          eToggle("clusterCount", "ephem.eventsTuner.clusterCount"),
        ],
      },
      {
        heading: "ephem.eventsTuner.sectionTimeLords",
        controls: [
          eToggle("laneOriginalGaps", "ephem.eventsTuner.laneOriginalGaps"),
          eSlider("laneLevelGap", "ephem.eventsTuner.laneLevelGap", 0, 6, 0.5, plain(" px")),
          eSlider("laneTechniqueGap", "ephem.eventsTuner.laneTechniqueGap", 0, 6, 0.5, plain(" px")),
        ],
      },
    ],
  },
  {
    id: "pointer",
    label: "ephem.eventsTuner.tabPointer",
    sections: [
      {
        heading: "ephem.eventsTuner.sectionCrosshair",
        controls: [
          eSlider("crosshairLabelPx", "ephem.eventsTuner.crosshairLabelPx", 0, 14, 0.5, plain(" px")),
          eSlider("crosshairLabelOpacity", "ephem.eventsTuner.crosshairLabelOpacity", 20, 100, 5, plain("%")),
          eToggle("crosshairLabelRight", "ephem.eventsTuner.crosshairLabelRight"),
        ],
      },
      {
        heading: "ephem.eventsTuner.sectionEvents",
        controls: [
          eSlider("hoverLineScale", "ephem.eventsTuner.hoverLineScale", 1, 2.5, 0.1, fixed(1, "×")),
          eToggle("hoverBold", "ephem.eventsTuner.hoverBold"),
          eSlider("focusSlideMs", "ephem.eventsTuner.focusSlideMs", 0, 400, 10, plain(" ms")),
        ],
      },
    ],
  },
] as const satisfies readonly TunerTab<string, EventsTunerControl>[];

export type EventsTunerTabId = (typeof EVENTS_TUNER_TABS)[number]["id"];

// ---------------------------------------------------------------------------
// Eclipse halo tune

type EclipseNumberKey = KeysOf<EphemerisEclipseHaloTune, number>;
type EclipseSwitchKey = KeysOf<EphemerisEclipseHaloTune, boolean>;
type EclipseInkKey = KeysOf<EphemerisEclipseHaloTune, EclipseHaloInk>;
export type EclipseTunerControl = TunerSlider<EclipseNumberKey> | TunerToggle<EclipseSwitchKey> | TunerInk<EclipseInkKey>;

/** Percent for the 0–1 values; the rest show their own unit. */
const percent = (value: number) => `${Math.round(value * 1000) / 10}%`;
const rounded = (unit: "" | " d" | " px" | "×") => (value: number) => `${Math.round(value * 100) / 100}${unit}`;
const cSlider = (
  key: EclipseNumberKey, label: string, min: number, max: number, step: number, shown: (value: number) => string,
): EclipseTunerControl => ({ kind: "slider", key, label, min, max, step, shown });
const cToggle = (key: EclipseSwitchKey, label: string): EclipseTunerControl => ({ kind: "toggle", key, label });
const cInk = (key: EclipseInkKey, label: string): EclipseTunerControl => ({ kind: "ink", key, label });

export const ECLIPSE_TUNER_TABS = [
  {
    id: "glow",
    label: "ephem.eclipseTuner.tabGlow",
    sections: [
      {
        controls: [
          cSlider("days", "ephem.eclipseTuner.days", 2, 15, 0.5, rounded(" d")),
          cSlider("fill", "ephem.eclipseTuner.fill", 0, 0.3, 0.005, percent),
          cSlider("glowReach", "ephem.eclipseTuner.glowReach", 0.1, 1, 0.05, rounded("×")),
          cSlider("glowPeak", "ephem.eclipseTuner.glowPeak", 0, 0.6, 0.01, percent),
          cSlider("falloff", "ephem.eclipseTuner.falloff", 0.6, 6, 0.1, rounded("")),
          cSlider("band", "ephem.eclipseTuner.band", 0, 0.8, 0.01, percent),
          cSlider("wobble", "ephem.eclipseTuner.wobble", 0, 1, 0.05, percent),
        ],
      },
    ],
  },
  {
    id: "rays",
    label: "ephem.eclipseTuner.tabRays",
    sections: [
      {
        controls: [
          cSlider("rays", "ephem.eclipseTuner.rays", 0, 96, 4, rounded("")),
          cSlider("rayReach", "ephem.eclipseTuner.rayReach", 0.1, 1, 0.05, rounded("×")),
          cSlider("rayInk", "ephem.eclipseTuner.rayInk", 0, 1, 0.01, percent),
          cSlider("rayWidth", "ephem.eclipseTuner.rayWidth", 0.25, 3, 0.05, rounded(" px")),
          cSlider("asymmetry", "ephem.eclipseTuner.asymmetry", 0, 1, 0.05, percent),
          cSlider("lopsided", "ephem.eclipseTuner.lopsided", 0, 1, 0.05, percent),
        ],
      },
    ],
  },
  {
    id: "disc",
    label: "ephem.eclipseTuner.tabDisc",
    sections: [
      {
        controls: [
          cSlider("discScale", "ephem.eclipseTuner.discScale", 1, 1.8, 0.05, rounded("×")),
          cSlider("penumbralTint", "ephem.eclipseTuner.penumbralTint", 0, 1, 0.05, percent),
          cToggle("radiusLine", "ephem.eclipseTuner.radiusLine"),
          cInk("lineInk", "ephem.eclipseTuner.lineInk"),
          cToggle("radiusDisc", "ephem.eclipseTuner.radiusDisc"),
          cSlider("discOpacity", "ephem.eclipseTuner.discOpacity", 0, 0.3, 0.005, percent),
        ],
      },
    ],
  },
  {
    id: "ink",
    label: "ephem.eclipseTuner.tabInk",
    sections: [
      {
        controls: [
          cToggle("dither", "ephem.eclipseTuner.dither"),
          cInk("haloInk", "ephem.eclipseTuner.haloInk"),
          cSlider("dot", "ephem.eclipseTuner.dot", 0.5, 2.5, 0.25, rounded(" px")),
        ],
      },
    ],
  },
] as const satisfies readonly TunerTab<string, EclipseTunerControl>[];

export type EclipseTunerTabId = (typeof ECLIPSE_TUNER_TABS)[number]["id"];

// ---------------------------------------------------------------------------
// The open tab per panel, best-effort per browser.

export const EVENTS_TUNER_TAB_STORAGE_KEY = "aries.designTuner.ephemerisEventsTab";
export const ECLIPSE_TUNER_TAB_STORAGE_KEY = "aries.designTuner.ephemerisEclipseTab";

export function readTunerTab<Id extends string>(storageKey: string, tabs: readonly { id: Id }[]): Id {
  try {
    const stored = window.localStorage.getItem(storageKey);
    return tabs.find((tab) => tab.id === stored)?.id ?? tabs[0].id;
  } catch {
    return tabs[0].id;
  }
}

export function writeTunerTab(storageKey: string, id: string) {
  try {
    window.localStorage.setItem(storageKey, id);
  } catch {
    /* storage is best-effort */
  }
}
