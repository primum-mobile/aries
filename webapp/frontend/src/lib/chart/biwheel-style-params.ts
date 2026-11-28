// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Bi-wheel styles (Settings → Appearance → Bi-wheel style): the tuning values
 * of the Classic and Hamburg designs.
 * Sizes are shares of the wheel radius R, line weights pixels at R = 440.
 *
 * Release builds paint the baked values. The hidden design tuner
 * (Shift+Cmd+D, `stores/biwheel-tune-store.ts`) picks Hamburg 27 or 20 and
 * moves the values; it publishes them here so paint and hit testing read
 * one source.
 */

export type BiwheelStyleId = "standard" | "classic" | "hamburg";
export type BiwheelDesign = "classic" | "hamburg27" | "hamburg20";
export type HamburgDesign = Exclude<BiwheelDesign, "classic">;
export type BiwheelParamGroup = "houses" | "zodiac" | "type" | "weight" | "outside";
export type BiwheelParamSpec = Readonly<{
  key: string;
  /** i18n key of the control's short name. */
  label: string;
  group: BiwheelParamGroup;
  kind: "range" | "toggle" | "choice";
  min?: number;
  max?: number;
  step?: number;
  /** i18n keys of the choices, in value order. */
  options?: readonly string[];
}>;
export type BiwheelParams = Readonly<Record<string, number>>;

const range = (key: string, label: string, group: BiwheelParamGroup, min: number, max: number, step: number): BiwheelParamSpec =>
  ({ key, label, group, kind: "range", min, max, step });
const toggle = (key: string, label: string, group: BiwheelParamGroup): BiwheelParamSpec =>
  ({ key, label, group, kind: "toggle" });

const SPECS: Readonly<Record<string, BiwheelParamSpec>> = Object.fromEntries([
  range("cusp-ring", "chart.biwheelTuner.param.cuspRing", "houses", 0.08, 0.18, 0.005),
  range("hub", "chart.biwheelTuner.param.hub", "houses", 0.16, 0.34, 0.005),
  range("hub-ring", "chart.biwheelTuner.param.hubRing", "houses", 0.05, 0.14, 0.005),
  range("reach", "chart.biwheelTuner.param.reach", "houses", 0, 0.06, 0.002),
  { key: "outer", label: "chart.biwheelTuner.param.outerCircle", group: "houses", kind: "choice", options: ["chart.biwheelTuner.option.none", "chart.biwheelTuner.option.circle", "chart.biwheelTuner.option.spikes"] } as BiwheelParamSpec,
  range("spike", "chart.biwheelTuner.param.spike", "houses", 0, 0.06, 0.002),
  toggle("dotted", "chart.biwheelTuner.param.dotted", "houses"),
  range("circle-ink", "chart.biwheelTuner.param.circleInk", "houses", 0.2, 1, 0.05),
  toggle("circle-heavy", "chart.biwheelTuner.param.circleHeavy", "houses"),
  range("hub-air", "chart.biwheelTuner.param.hubAir", "houses", 0, 0.05, 0.002),
  range("circle-air", "chart.biwheelTuner.param.circleAir", "houses", 0, 0.05, 0.002),
  range("band-leader", "chart.biwheelTuner.param.bandLeader", "houses", 0, 0.14, 0.005),
  toggle("r20-geom", "chart.biwheelTuner.param.round20", "houses"),
  range("size", "chart.biwheelTuner.param.size", "houses", 0.8, 1.05, 0.002),
  toggle("quiet-cusps", "chart.biwheelTuner.param.quietCusps", "houses"),
  toggle("short-axes", "chart.biwheelTuner.param.shortAxes", "houses"),
  range("scale", "chart.biwheelTuner.param.rulerWidth", "zodiac", 0.06, 0.18, 0.002),
  range("scale-sign", "chart.biwheelTuner.param.rulerSigns", "zodiac", 0.025, 0.06, 0.001),
  range("sub", "chart.biwheelTuner.param.strips", "zodiac", 0.15, 0.35, 0.01),
  range("tick", "chart.biwheelTuner.param.tickLength", "zodiac", 0.15, 0.5, 0.01),
  { key: "fine", label: "chart.biwheelTuner.param.ticks", group: "zodiac", kind: "choice", options: ["chart.biwheelTuner.option.every5", "chart.biwheelTuner.option.everyDegree"] } as BiwheelParamSpec,
  range("glyph", "chart.biwheelTuner.param.glyphs", "type", 0.04, 0.09, 0.001),
  range("text", "chart.biwheelTuner.param.numbers", "type", 0.022, 0.05, 0.001),
  range("sign", "chart.biwheelTuner.param.signs", "type", 0.025, 0.06, 0.001),
  range("c-glyph", "chart.biwheelTuner.param.outerGlyphs", "type", 0.05, 0.1, 0.001),
  toggle("sync-glyphs", "chart.biwheelTuner.param.sameGlyphs", "type"),
  toggle("halo", "chart.biwheelTuner.param.halos", "type"),
  range("ring-weight", "chart.biwheelTuner.param.cuspInk", "weight", 0, 0.16, 0.002),
  range("num-weight", "chart.biwheelTuner.param.numberInk", "weight", 0, 0.12, 0.002),
  range("angle-weight", "chart.biwheelTuner.param.angleInk", "weight", 0, 0.14, 0.002),
  range("stroke", "chart.biwheelTuner.param.lines", "weight", 0.5, 2.5, 0.1),
  range("heavy", "chart.biwheelTuner.param.heavy", "weight", 1, 3, 0.1),
  range("medium", "chart.biwheelTuner.param.medium", "weight", 0.4, 1.5, 0.05),
  range("hair", "chart.biwheelTuner.param.hairline", "weight", 0.2, 0.8, 0.05),
  range("c-gap", "chart.biwheelTuner.param.leaders", "outside", 0.03, 0.14, 0.005),
].map((spec) => [spec.key, Object.freeze(spec)]));

export const BIWHEEL_PARAM_GROUPS: readonly BiwheelParamGroup[] = ["houses", "zodiac", "type", "weight", "outside"];

/** Classic biwheel baseline. Houses: the chart's own. */
const ROUND04: BiwheelParams = {
  "cusp-ring": 0.125, hub: 0.25, "hub-ring": 0.09, glyph: 0.062, text: 0.034, sign: 0.046,
  "ring-weight": 0.058, "num-weight": 0.016, "angle-weight": 0.04, stroke: 1.6,
};

/**
 * Classic in the app. Only the rim
 * comes from the chart's singleton wheel, so both have one diameter; every
 * band inside is a fixed share of it. Line weights are the cusp wheel's
 * role widths, so there is no `stroke` value.
 */
const CLASSIC: BiwheelParams = {
  "cusp-ring": 0.09, hub: 0.25, "hub-ring": 0.095, glyph: 0.072, text: 0.028, sign: 0.025,
  "ring-weight": 0, "num-weight": 0.016, "angle-weight": 0,
};

/** The Hamburg painter's own defaults (C's angle ink, round 06). */
const HAMBURG_BASE: BiwheelParams = {
  ...ROUND04, "angle-weight": 0.036,
  scale: 0.12, sub: 0.25, "scale-sign": 0.038, tick: 0.3, fine: 1,
  "c-gap": 0.06, "c-glyph": 0.074, reach: 0.024, outer: 2, dotted: 0, "circle-ink": 0.45, "circle-heavy": 0,
  "hub-air": 0, "circle-air": 0, "band-leader": 0, "sync-glyphs": 0, "r20-geom": 0, size: 0.934,
  "quiet-cusps": 1, "short-axes": 1, halo: 1, spike: 0.02, heavy: 1.9, medium: 0.8, hair: 0.4,
};

export const BIWHEEL_DEFAULTS: Readonly<Record<BiwheelDesign, BiwheelParams>> = Object.freeze({
  classic: Object.freeze({ ...CLASSIC }),
  // Both charts use the same glyph size.
  // The current preset has no
  // halos, short ticks, larger glyphs, smaller signs, slightly smaller wheel.
  hamburg27: Object.freeze({
    ...HAMBURG_BASE, halo: 0, "sync-glyphs": 1, "quiet-cusps": 1, "short-axes": 1, "circle-ink": 1, "circle-heavy": 1,
    "c-gap": 0.05, "band-leader": 0.1, dotted: 0, "hub-air": 0.02, "circle-air": 0.016, size: 0.946, outer: 2,
    tick: 0.2, glyph: 0.076, sign: 0.028, "ring-weight": 0.05,
  }),
  // The original Hamburg 20 geometry.
  hamburg20: Object.freeze({
    ...HAMBURG_BASE, halo: 0, "quiet-cusps": 0, "short-axes": 0, "circle-ink": 1, dotted: 1, size: 1, outer: 2, "r20-geom": 1,
    "ring-weight": 0, sign: 0.032, glyph: 0.082, text: 0.024, "scale-sign": 0.06, scale: 0.104, spike: 0.044,
    "c-gap": 0.04, "sync-glyphs": 1, "cusp-ring": 0.105, hub: 0.22, reach: 0.044,
  }),
});

/** The dev panel's controls for one design, in group order. */
export function biwheelParamSpecs(design: BiwheelDesign): BiwheelParamSpec[] {
  const keys = Object.keys(BIWHEEL_DEFAULTS[design]);
  return BIWHEEL_PARAM_GROUPS.flatMap((group) => keys
    .map((key) => SPECS[key])
    .filter((spec): spec is BiwheelParamSpec => Boolean(spec) && spec.group === group));
}

export type BiwheelTune = Readonly<{
  hamburgDesign: HamburgDesign;
  /** Values moved away from each design's defaults. */
  overrides: Readonly<Partial<Record<BiwheelDesign, Readonly<Record<string, number>>>>>;
}>;

export const BIWHEEL_TUNE_DEFAULT: BiwheelTune = Object.freeze({ hamburgDesign: "hamburg27", overrides: Object.freeze({}) });

let currentTune: BiwheelTune = BIWHEEL_TUNE_DEFAULT;
let currentRevision = 0;

/** Called by the design-tuner store only; release builds never move it. */
export function publishBiwheelTune(tune: BiwheelTune): void {
  currentTune = tune;
  currentRevision += 1;
}

export function biwheelTuneRevision(): number {
  return currentRevision;
}

export function normalizeBiwheelStyle(value: unknown): BiwheelStyleId {
  return value === "classic" || value === "hamburg" ? value : "standard";
}

export type ResolvedBiwheelDesign = Readonly<{ design: BiwheelDesign; params: BiwheelParams; revision: number }>;

/** The design and values a non-standard bi-wheel style paints with now. */
export function resolveBiwheelDesign(style: Exclude<BiwheelStyleId, "standard">): ResolvedBiwheelDesign {
  const design: BiwheelDesign = style === "classic" ? "classic" : currentTune.hamburgDesign;
  return {
    design,
    params: { ...BIWHEEL_DEFAULTS[design], ...(currentTune.overrides[design] ?? {}) },
    revision: currentRevision,
  };
}
