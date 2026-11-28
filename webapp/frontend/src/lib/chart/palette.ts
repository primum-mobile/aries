import dignityDisplayPolicy from "./dignity-display-policy.json";
// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Chart, ChartPalette, ChartPlanet, ChartRenderSnapshot } from "./types";
import type { OptionsColors, ThemeState } from "@/lib/daemon/client";
import type { SettingsColorPreview } from "@/stores/color-settings-preview-store";

// Neutral last-resort values for the named per-body / per-aspect CSS roles.
// Retained daemon snapshot arrays overlay these fallbacks, and active profile
// chartData arrays overlay the retained snapshot at final precedence.
const NEUTRAL_PLANET_COLORS: string[] = Array.from({ length: 13 }, () => "rgb(205,205,209)");
const NEUTRAL_ASPECT_COLORS: string[] = Array.from({ length: 14 }, () => "rgb(205,205,209)");

const BODY_COLOR_VARS = [
  "--morinus-body-sun",
  "--morinus-body-moon",
  "--morinus-body-mercury",
  "--morinus-body-venus",
  "--morinus-body-mars",
  "--morinus-body-jupiter",
  "--morinus-body-saturn",
  "--morinus-body-uranus",
  "--morinus-body-neptune",
  "--morinus-body-pluto",
  "--morinus-body-nodes",
  "--morinus-body-fortune",
  "--morinus-body-chiron",
] as const;

const ASPECT_COLOR_VARS = [
  "--morinus-aspect-conjunction",
  "--morinus-aspect-semisextile",
  "--morinus-aspect-semisquare",
  "--morinus-aspect-sextile",
  "--morinus-aspect-quintile",
  "--morinus-aspect-square",
  "--morinus-aspect-trine",
  "--morinus-aspect-sesquisquare",
  "--morinus-aspect-biquintile",
  "--morinus-aspect-quincunx",
  "--morinus-aspect-opposition",
  "--morinus-aspect-septile",
  "--morinus-aspect-parallel",
  "--morinus-aspect-contraparallel",
] as const;

const ELEMENT_COLOR_VARS = [
  "--morinus-element-fire",
  "--morinus-element-earth",
  "--morinus-element-air",
  "--morinus-element-water",
] as const;

const SIGN_ELEMENT_INDEX = [0, 1, 2, 3, 0, 1, 2, 3, 0, 1, 2, 3] as const;

const SETTINGS_CHART_COLOR_VARS: Partial<Record<keyof OptionsColors, string>> = {
  clrbackground: "--morinus-background",
  clrtexts: "--morinus-text-bright",
  clrframe: "--morinus-frame",
  clrsigns: "--morinus-signs",
  clrAscMC: "--morinus-angles",
  clrhouses: "--morinus-houses",
  clrhousenumbers: "--morinus-housenums",
  clrpositions: "--morinus-positions",
  clrperegrin: "--morinus-peregrin",
  clrdomicil: "--morinus-dignity-domicil",
  clrexil: "--morinus-dignity-exil",
  clrexal: "--morinus-dignity-exal",
  clrcasus: "--morinus-dignity-casus",
  clrsignelementfire: ELEMENT_COLOR_VARS[0],
  clrsignelementearth: ELEMENT_COLOR_VARS[1],
  clrsignelementair: ELEMENT_COLOR_VARS[2],
  clrsignelementwater: ELEMENT_COLOR_VARS[3],
  clrtable: "--morinus-table",
};

const SETTINGS_APP_COLOR_VARS: Partial<Record<keyof OptionsColors, string>> = {
  clrbackground: "--aries-background",
  clrtexts: "--aries-text-primary",
  clrappbackground: "--aries-background",
  clrapptexts: "--aries-text-primary",
  clrsidebar: "--aries-surface",
  clrsidebartext: "--aries-sidebar-text",
};

function previewBackgroundMode(rgb: readonly [number, number, number]): "dark" | "light" {
  const linear = rgb.map((channel) => {
    const value = channel / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722 < 0.5
    ? "dark" : "light";
}

/** Transient paint inputs for Settings. The daemon remains the saved authority. */
export function withSettingsColorPreview(
  theme: ThemeState | null | undefined,
  preview: SettingsColorPreview | null,
): ThemeState | null {
  if (!theme || !preview) return theme ?? null;
  const { attr, index, rgb } = preview;
  const color = `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`;
  const chartVar = settingsColorPreviewChartToken(preview);
  const appVar = SETTINGS_APP_COLOR_VARS[attr];
  if (!chartVar && !appVar) return theme;
  const profile = theme.profileOverrides;
  const data = profile.chartData;
  const wheelAuthoring = chartVar
    ? Object.entries(profile.wheelColorRoleAliases ?? {}).reduce(
      (values, [semanticId, role]) => {
        if (role === chartVar) values[semanticId] = [...rgb];
        return values;
      },
      { ...profile.wheelAuthoring },
    )
    : profile.wheelAuthoring;
  let chartData = data;
  if (attr === "clrindividual" && index != null && Array.isArray(data.planets)) {
    const planets = [...data.planets];
    planets[index] = color;
    chartData = { ...data, planets };
  } else if (attr === "clraspect" && index != null && Array.isArray(data.aspects)) {
    const aspects = [...data.aspects];
    aspects[index] = color;
    chartData = { ...data, aspects };
  } else {
    const element = ELEMENT_COLOR_VARS.indexOf(chartVar as typeof ELEMENT_COLOR_VARS[number]);
    if (element >= 0 && Array.isArray(data.signColors)) {
      chartData = {
        ...data,
        signColors: data.signColors.map((existing, sign) => (
          SIGN_ELEMENT_INDEX[sign] === element ? color : existing
        )),
      };
    }
  }
  return {
    ...theme,
    mode: appVar === "--aries-background" ? previewBackgroundMode(rgb) : theme.mode,
    appTokens: appVar ? { ...theme.appTokens, [appVar]: color } : theme.appTokens,
    chartPalette: chartVar ? { ...theme.chartPalette, [chartVar]: color } : theme.chartPalette,
    profileOverrides: {
      ...profile,
      appTokens: appVar ? { ...profile.appTokens, [appVar]: color } : profile.appTokens,
      chartPalette: chartVar ? { ...profile.chartPalette, [chartVar]: color } : profile.chartPalette,
      chartData,
      wheelAuthoring,
    },
  };
}

export function settingsColorPreviewChartToken(
  preview: SettingsColorPreview | null,
): string | undefined {
  if (!preview) return undefined;
  if (preview.attr === "clrindividual") return BODY_COLOR_VARS[preview.index ?? -1];
  if (preview.attr === "clraspect") return ASPECT_COLOR_VARS[preview.index ?? -1];
  return SETTINGS_CHART_COLOR_VARS[preview.attr];
}

export function settingsColorPreviewMatchesTheme(
  theme: ThemeState | null | undefined,
  preview: SettingsColorPreview | null,
): boolean {
  if (!theme || !preview) return false;
  const color = `rgb(${preview.rgb[0]} ${preview.rgb[1]} ${preview.rgb[2]})`;
  const chartToken = preview.attr === "clrindividual" ? BODY_COLOR_VARS[preview.index ?? -1]
    : preview.attr === "clraspect" ? ASPECT_COLOR_VARS[preview.index ?? -1]
      : SETTINGS_CHART_COLOR_VARS[preview.attr];
  const appToken = SETTINGS_APP_COLOR_VARS[preview.attr];
  if (!chartToken && !appToken) return false;
  if (chartToken && theme.chartPalette[chartToken] !== color) return false;
  if (appToken && theme.appTokens[appToken] !== color) return false;
  const profile = theme.profileOverrides;
  if (chartToken && profile.chartPalette[chartToken]
    && profile.chartPalette[chartToken] !== color) return false;
  if (appToken && profile.appTokens[appToken]
    && profile.appTokens[appToken] !== color) return false;
  if (preview.index != null && preview.attr === "clrindividual"
    && profile.chartData.planets?.[preview.index] !== undefined) {
    return profile.chartData.planets[preview.index] === color;
  }
  if (preview.index != null && preview.attr === "clraspect"
    && profile.chartData.aspects?.[preview.index] !== undefined) {
    return profile.chartData.aspects[preview.index] === color;
  }
  const element = ELEMENT_COLOR_VARS.indexOf(chartToken as typeof ELEMENT_COLOR_VARS[number]);
  if (element >= 0 && profile.chartData.useZodiacElementColors
    && profile.chartData.signColors?.length) {
    return profile.chartData.signColors.every((existing, sign) => (
      SIGN_ELEMENT_INDEX[sign] !== element || existing === color
    ));
  }
  return true;
}

function parseCssRgbChannels(value: string | undefined): readonly [number, number, number] | null {
  if (!value) return null;
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    return [
      Number.parseInt(hex[1].slice(0, 2), 16),
      Number.parseInt(hex[1].slice(2, 4), 16),
      Number.parseInt(hex[1].slice(4, 6), 16),
    ];
  }
  const functional = value.trim().match(
    /^rgba?\(\s*([\d.]+)(?:\s+|,\s*)([\d.]+)(?:\s+|,\s*)([\d.]+)(?:\s*[/,].*)?\)$/i,
  );
  if (!functional) return null;
  const channels = functional.slice(1, 4).map((channel) => (
    Math.min(255, Math.max(0, Number(channel)))
  ));
  return channels.every(Number.isFinite)
    ? [channels[0], channels[1], channels[2]]
    : null;
}

function deriveDimChartText(
  textBright: string | undefined,
  background: string | undefined,
): string | null {
  const foregroundChannels = parseCssRgbChannels(textBright);
  const backgroundChannels = parseCssRgbChannels(background);
  if (!foregroundChannels || !backgroundChannels) return null;
  const mixed = foregroundChannels.map((channel, index) => (
    Math.round((channel + backgroundChannels[index]) / 2)
  ));
  return `rgb(${mixed[0]} ${mixed[1]} ${mixed[2]})`;
}

function srgbToLinear(channel: number): number {
  const c = channel / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function linearToSrgb(value: number): number {
  const c = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
  return Math.round(Math.min(1, Math.max(0, c)) * 255);
}

function rgbToOklab([r, g, b]: readonly [number, number, number]): [number, number, number] {
  const [lr, lg, lb] = [srgbToLinear(r), srgbToLinear(g), srgbToLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, a, b]: readonly [number, number, number]): [number, number, number] {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    linearToSrgb(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    linearToSrgb(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    linearToSrgb(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/** CSS `color-mix(in oklab, first <weight·100>%, second)` for palette colours
 * (`#rrggbb` or `rgb()`); `first` unchanged when either cannot be read. */
export function mixPaletteColorsOklab(
  first: string | undefined,
  second: string | undefined,
  weight: number,
): string | undefined {
  const a = parseCssRgbChannels(first);
  const b = parseCssRgbChannels(second);
  if (!a || !b) return first;
  const share = Math.min(1, Math.max(0, weight));
  const labA = rgbToOklab(a);
  const labB = rgbToOklab(b);
  const mixed = oklabToRgb([0, 1, 2].map((index) => (
    labA[index] * share + labB[index] * (1 - share)
  )) as [number, number, number]);
  return `rgb(${mixed.join(" ")})`;
}

export function blendMinorDignityColor(
  neutral: string | undefined,
  positive: string | undefined,
  count: number,
  enabled: boolean,
): string | undefined {
  if (!enabled || !count) return neutral;
  const a = parseCssRgbChannels(neutral);
  const b = parseCssRgbChannels(positive);
  if (!a || !b) return neutral;
  const weight = dignityDisplayPolicy.minorBlendWeights[Math.min(3, Math.max(0, Math.trunc(count)))];
  return `rgb(${a.map((channel, index) => Math.round(channel + (b[index] - channel) * weight)).join(" ")})`;
}

/** Derived paint roles, never independent editable colors. Recompute from the
 * final live palette so Settings and native style previews stay coherent. */
export function withMinorDignityColors(
  tokens: Readonly<Record<string, string>>,
  enabled: boolean,
): Record<string, string> {
  const result = { ...tokens };
  for (const count of [1, 2, 3]) {
    const color = blendMinorDignityColor(
      tokens["--morinus-peregrin"], tokens["--morinus-dignity-domicil"], count, enabled,
    );
    if (color) result[dignityDisplayPolicy.minorColorRoles[count - 1]] = color;
  }
  return result;
}

export function neutralChartPalette(): ChartPalette {
  return {
    background: "rgb(35,36,40)",
    frame: "rgb(220,220,221)",
    signs: "rgb(215,215,217)",
    angles: "rgb(205,205,209)",
    houses: "rgb(138,139,141)",
    houseNums: "rgb(59,59,60)",
    positions: "rgb(255,255,255)",
    peregrin: "rgb(205,205,209)",
    domicil: "rgb(2,191,2)",
    exil: "rgb(255,0,0)",
    exal: "rgb(255,215,0)",
    casus: "rgb(205,92,92)",
    textDim: "rgb(120,121,123)",
    textBright: "rgb(220,220,221)",
    fortune: "rgb(215, 215, 217)",
    elements: [
      "rgb(214,82,60)",
      "rgb(118,146,74)",
      "rgb(88,138,214)",
      "rgb(68,164,172)",
    ],
    surveilAccent: "rgb(229,146,70)",
    planets: [...NEUTRAL_PLANET_COLORS],
    aspects: [...NEUTRAL_ASPECT_COLORS],
  };
}

/**
 * Resolves the theming glue from named CSS custom properties. The retained
 * daemon arrays still overlay this named-role fallback. Called per chart render.
 */
export function readPalette(el?: HTMLElement): ChartPalette {
  if (typeof document === "undefined") {
    return neutralChartPalette();
  }

  const target = el ?? document.documentElement;
  const style = getComputedStyle(target);
  const v = (name: string, fallback: string) =>
    (style.getPropertyValue(name).trim() || fallback) as string;
  const chartText = v("--morinus-text-bright", "rgb(255,255,255)");
  const frame = v("--morinus-frame", "rgb(220,220,221)");
  const peregrin = v("--morinus-peregrin", "rgb(205,205,209)");
  const planets = BODY_COLOR_VARS.map((name) => v(name, peregrin));
  const aspects = ASPECT_COLOR_VARS.map((name, index) => (
    v(name, index === 13 ? frame : chartText)
  ));

  return {
    background: v("--morinus-background", "rgb(35,36,40)"),
    frame,
    signs: v("--morinus-signs", "rgb(215,215,217)"),
    angles: v("--morinus-angles", "rgb(205,205,209)"),
    houses: v("--morinus-houses", "rgb(138,139,141)"),
    houseNums: v("--morinus-housenums", "rgb(59,59,60)"),
    positions: v("--morinus-positions", "rgb(255,255,255)"),
    peregrin,
    domicil: v("--morinus-dignity-domicil", "rgb(2,191,2)"),
    exil: v("--morinus-dignity-exil", "rgb(255,0,0)"),
    exal: v("--morinus-dignity-exal", "rgb(255,215,0)"),
    casus: v("--morinus-dignity-casus", "rgb(205,92,92)"),
    textDim: v("--morinus-text-dim", chartText),
    textBright: chartText,
    fortune: planets[11],
    elements: ELEMENT_COLOR_VARS.map((name) => v(name, peregrin)),
    minorDignities: dignityDisplayPolicy.minorColorRoles.map((name) => v(name, peregrin)),
    // Warm surveil accent; daemon chart.palette.surveilAccent overrides this.
    surveilAccent: "rgb(229,146,70)",
    // Named roles are the defined fallback. A retained daemon snapshot still
    // overlays these arrays, and active profile chartData overlays that last.
    planets,
    aspects,
  };
}

export function readPaletteFromTheme(theme: ThemeState | null | undefined): ChartPalette {
  if (!theme) return readPalette();
  const chart = withMinorDignityColors(
    { ...theme.chartPalette, ...theme.profileOverrides?.chartPalette },
    theme.profileOverrides?.chartData?.blendMinorDignities === true,
  );
  const v = (tokens: Record<string, string>, name: string, fallback: string) =>
    tokens[name] || fallback;
  const chartBackground = v(chart, "--morinus-background", "rgb(35 36 40)");
  const chartText = v(chart, "--morinus-text-bright", "rgb(255 255 255)");
  const frame = v(chart, "--morinus-frame", "rgb(220 220 221)");
  const peregrin = v(chart, "--morinus-peregrin", "rgb(205 205 209)");
  const planets = BODY_COLOR_VARS.map((name) => v(chart, name, peregrin));
  const aspects = ASPECT_COLOR_VARS.map((name, index) => (
    v(chart, name, index === 13 ? frame : chartText)
  ));

  return {
    background: chartBackground,
    frame,
    signs: v(chart, "--morinus-signs", "rgb(215 215 217)"),
    angles: v(chart, "--morinus-angles", "rgb(205 205 209)"),
    houses: v(chart, "--morinus-houses", "rgb(138 139 141)"),
    houseNums: v(chart, "--morinus-housenums", "rgb(59 59 60)"),
    positions: v(chart, "--morinus-positions", "rgb(255 255 255)"),
    peregrin,
    domicil: v(chart, "--morinus-dignity-domicil", "rgb(2 191 2)"),
    exil: v(chart, "--morinus-dignity-exil", "rgb(255 0 0)"),
    exal: v(chart, "--morinus-dignity-exal", "rgb(255 215 0)"),
    casus: v(chart, "--morinus-dignity-casus", "rgb(205 92 92)"),
    textDim: v(chart, "--morinus-text-dim", chartText),
    textBright: chartText,
    fortune: planets[11],
    elements: ELEMENT_COLOR_VARS.map((name) => v(chart, name, peregrin)),
    minorDignities: dignityDisplayPolicy.minorColorRoles.map((name) => v(chart, name, peregrin)),
    surveilAccent: "rgb(229,146,70)",
    planets,
    aspects,
  };
}

/** Explicit profile roles have higher precedence than a retained chart
 * snapshot. This is intentionally separate from the daemon base palette so a
 * profile can restyle an already-open chart without recalculation/refetch. */
export function readPaletteProfileOverrides(
  theme: ThemeState | null | undefined,
): Partial<ChartPalette> {
  const chart = theme?.profileOverrides?.chartPalette ?? {};
  const result: Partial<ChartPalette> = {};
  const copy = (key: keyof ChartPalette, cssVar: string) => {
    const value = chart[cssVar];
    if (value) Object.assign(result, { [key]: value });
  };
  copy("background", "--morinus-background");
  copy("frame", "--morinus-frame");
  copy("signs", "--morinus-signs");
  copy("angles", "--morinus-angles");
  copy("houses", "--morinus-houses");
  copy("houseNums", "--morinus-housenums");
  copy("positions", "--morinus-positions");
  copy("peregrin", "--morinus-peregrin");
  copy("domicil", "--morinus-dignity-domicil");
  copy("exil", "--morinus-dignity-exil");
  copy("exal", "--morinus-dignity-exal");
  copy("casus", "--morinus-dignity-casus");
  copy("textBright", "--morinus-text-bright");
  copy("textDim", "--morinus-text-dim");
  if (
    !chart["--morinus-text-dim"]
    && (chart["--morinus-background"] || chart["--morinus-text-bright"])
  ) {
    const effectiveChart = theme?.chartPalette ?? chart;
    result.textDim = deriveDimChartText(
      chart["--morinus-text-bright"] ?? effectiveChart["--morinus-text-bright"],
      chart["--morinus-background"] ?? effectiveChart["--morinus-background"],
    ) ?? result.textBright ?? effectiveChart["--morinus-text-bright"];
  }
  let namedPalette: ChartPalette | undefined;
  const named = () => {
    namedPalette ??= readPaletteFromTheme(theme);
    return namedPalette;
  };
  if (BODY_COLOR_VARS.some((cssVar) => Boolean(chart[cssVar]))) {
    result.planets = [...named().planets];
  }
  if (ASPECT_COLOR_VARS.some((cssVar) => Boolean(chart[cssVar]))) {
    result.aspects = [...named().aspects];
  }
  if (ELEMENT_COLOR_VARS.some((cssVar) => Boolean(chart[cssVar]))) {
    result.elements = [...(named().elements ?? [])];
  }
  const data = theme?.profileOverrides?.chartData;
  if (theme && (typeof data?.blendMinorDignities === "boolean"
    || chart["--morinus-peregrin"] || chart["--morinus-dignity-domicil"])) {
    result.minorDignities = named().minorDignities;
  }
  // Daemon chartData is the fully resolved partial-array contract and remains
  // final over named CSS fallbacks and retained snapshot arrays.
  if (Array.isArray(data?.planets)) result.planets = [...data.planets];
  if (Array.isArray(data?.aspects)) result.aspects = [...data.aspects];
  return result;
}

function readProfileSignColors(
  theme: ThemeState | null | undefined,
  useElementColors: boolean,
): string[] | undefined {
  if (!useElementColors) {
    const sign = theme?.profileOverrides?.chartPalette?.["--morinus-signs"];
    return sign ? Array.from({ length: 12 }, () => sign) : undefined;
  }
  const data = theme?.profileOverrides?.chartData?.signColors;
  if (Array.isArray(data) && data.length) return [...data];
  const profileChart = theme?.profileOverrides?.chartPalette ?? {};
  const effectiveChart = theme?.chartPalette ?? profileChart;
  if (ELEMENT_COLOR_VARS.some((cssVar) => Boolean(profileChart[cssVar]))) {
    const elements = ELEMENT_COLOR_VARS.map((cssVar) => (
      effectiveChart[cssVar] || profileChart[cssVar] || effectiveChart["--morinus-signs"]
    ));
    if (elements.every((value): value is string => Boolean(value))) {
      return SIGN_ELEMENT_INDEX.map((index) => elements[index]);
    }
  }
  if (profileChart["--morinus-signs"]) {
    const color = effectiveChart["--morinus-signs"] || profileChart["--morinus-signs"];
    return Array.from({ length: 12 }, () => color);
  }
  return undefined;
}

function planetPaletteIndex(planet: ChartPlanet): number {
  if (planet.id === "nnode" || planet.id === "snode") return 10;
  if (planet.id === "chiron") return 12;
  if (planet.id === "apogee") return 1;
  return Math.max(0, Math.min(9, Number(planet.seId) || 0));
}

/** Consumers select the global role; blending belongs to palette resolution. */
export function minorDignityPaletteColor(
  palette: Partial<ChartPalette>, count: number, enabled: boolean,
): string | undefined {
  return enabled && count > 0
    ? palette.minorDignities?.[Math.min(3, Math.trunc(count)) - 1] ?? palette.peregrin
    : palette.peregrin;
}

export function profiledPlanetColor(
  planet: ChartPlanet,
  useIndividualColors: boolean,
  palette: Partial<ChartPalette>,
  blendMinorDignities: boolean,
): string | undefined {
  if (useIndividualColors) return palette.planets?.[planetPaletteIndex(planet)];
  if (planet.id === "chiron" || planet.id === "apogee") return palette.peregrin;
  switch (planet.dignity) {
    case "domicil": return palette.domicil;
    case "exil": return palette.exil;
    case "exal": return palette.exal;
    case "casus": return palette.casus;
    case "peregrin": return minorDignityPaletteColor(palette, planet.minorDignityCount ?? 0, blendMinorDignities);
    default: return palette.peregrin;
  }
}

function applyProfileColorsToChart(
  chart: Chart,
  palette: Partial<ChartPalette>,
  signColors: string[] | undefined,
  usePlanetColors: boolean | undefined,
  blendMinorDignities: boolean | undefined,
  glyphOptions: { showDignityGlyphs?: boolean; showTermGlyphs?: boolean; showFaceGlyphs?: boolean; usePlanetColorsForSubdivisions?: boolean },
): Chart {
  const useIndividualColors = usePlanetColors ?? Boolean(chart.options.useDignityColors);
  const blend = blendMinorDignities ?? Boolean(chart.options.blendMinorDignities);
  const minorPalette = { ...chart.palette, ...palette };
  let changed = false;
  const planets = chart.planets.map((planet) => {
    const color = profiledPlanetColor(planet, useIndividualColors,
      planet.dignity === "peregrin" && (planet.minorDignityCount ?? 0) > 0
        ? minorPalette : palette, blend);
    if (!color || color === planet.color) return planet;
    changed = true;
    return { ...planet, color };
  });

  const fortuneColor = useIndividualColors ? palette.planets?.[11] : palette.peregrin;
  let fortune = chart.fortune;
  if (fortune && fortuneColor && fortune.color !== fortuneColor) {
    changed = true;
    fortune = { ...fortune, color: fortuneColor };
  }
  let vertex = chart.vertex;
  if (vertex && palette.peregrin && vertex.color !== palette.peregrin) {
    changed = true;
    vertex = { ...vertex, color: palette.peregrin };
  }
  let syzygy = chart.syzygy;
  if (syzygy && palette.signs && syzygy.color !== palette.signs) {
    changed = true;
    syzygy = { ...syzygy, color: palette.signs };
  }
  const nextSignColors = signColors?.length
    ? [...signColors]
    : palette.signs
      ? Array.from({ length: 12 }, () => palette.signs as string)
      : undefined;
  let options = chart.options;
  for (const key of ["showDignityGlyphs", "showTermGlyphs", "showFaceGlyphs"] as const) {
    const value = glyphOptions[key];
    if (typeof value === "boolean" && options[key] !== value) {
      changed = true;
      options = { ...options, [key]: value };
    }
  }
  if (typeof blendMinorDignities === "boolean" && options.blendMinorDignities !== blendMinorDignities) {
    changed = true;
    options = { ...options, blendMinorDignities };
  }
  if (
    typeof usePlanetColors === "boolean"
    && Boolean(options.useDignityColors) !== usePlanetColors
  ) {
    changed = true;
    options = { ...options, useDignityColors: usePlanetColors };
  }
  if (typeof glyphOptions.usePlanetColorsForSubdivisions === "boolean"
    && options.usePlanetColorsForSubdivisions !== glyphOptions.usePlanetColorsForSubdivisions) {
    changed = true;
    options = { ...options, usePlanetColorsForSubdivisions: glyphOptions.usePlanetColorsForSubdivisions };
  }
  if (nextSignColors) {
    changed = true;
    options = {
      ...options,
      signColors: nextSignColors,
      ...(signColors?.length
        ? { multiwheelSignColors: [...signColors] }
        : {}),
    };
  }
  return changed ? { ...chart, planets, fortune, vertex, syzygy, options } : chart;
}

/** Apply only the active profile layer to colors embedded in retained daemon
 * snapshots. Base snapshot data still wins over CSS fallbacks; explicit/base
 * profile roles then win over that retained data without a chart refetch. */
export function applyProfileColorsToSnapshot(
  snapshot: ChartRenderSnapshot,
  theme: ThemeState | null | undefined,
): ChartRenderSnapshot {
  const palette = readPaletteProfileOverrides(theme);
  const signColors = readProfileSignColors(theme, true);
  const usePlanetColors = theme?.profileOverrides?.chartData?.usePlanetColors;
  const blendMinorDignities = theme?.profileOverrides?.chartData?.blendMinorDignities;
  const glyphOptions = theme?.profileOverrides?.chartData ?? {};
  if (
    Object.keys(palette).length === 0
    && !signColors?.length
    && typeof usePlanetColors !== "boolean"
    && typeof blendMinorDignities !== "boolean"
    && ![glyphOptions.showDignityGlyphs, glyphOptions.showTermGlyphs, glyphOptions.showFaceGlyphs, glyphOptions.usePlanetColorsForSubdivisions].some(value => typeof value === "boolean")
  ) return snapshot;
  const apply = (chart: Chart | null | undefined) => (
    chart
      ? applyProfileColorsToChart(
        chart,
        palette,
        readProfileSignColors(theme, Boolean(chart.options.useZodiacElementColors)),
        usePlanetColors,
        blendMinorDignities,
        glyphOptions,
      )
      : chart
  );
  return {
    ...snapshot,
    primaryChart: apply(snapshot.primaryChart) as Chart,
    comparisonChart: apply(snapshot.comparisonChart),
    radixChart: apply(snapshot.radixChart),
    displayAnchorChart: apply(snapshot.displayAnchorChart),
    rings: snapshot.rings?.map((chart) => apply(chart) as Chart),
  };
}
