// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/** The parser's cached tokens and React's current tokens share one owner. */
export function replaceThemeTokens(root, tokens) {
  const previous = JSON.parse(root.dataset.themeTokens || "[]");
  for (const name of previous) {
    if (!Object.hasOwn(tokens, name)) root.style.removeProperty(name);
  }
  for (const [name, value] of Object.entries(tokens)) {
    if (root.style.getPropertyValue(name) !== value) root.style.setProperty(name, value);
  }
  root.dataset.themeTokens = JSON.stringify(Object.keys(tokens));
}

/** App-wide glyph sets (Application > Glyphs); absent from older cached payloads. */
function normalizeGlyphSets(value) {
  if (!value || typeof value !== "object") return null;
  const { selected, available } = value;
  if (!selected || typeof selected !== "object" || !Array.isArray(available)) return null;
  if (typeof selected.planets !== "string" || typeof selected.zodiac !== "string") return null;
  return {
    selected: { planets: selected.planets, zodiac: selected.zodiac },
    available: available.filter((entry) =>
      entry && typeof entry === "object" && typeof entry.id === "string"
      && (entry.kind === "planets" || entry.kind === "zodiac")),
  };
}

/** Normalize both current ThemeState and the pre-style-schema cached payload. */
export function normalizeThemeState(value) {
  if (!value || typeof value !== "object") return null;
  const candidate = value;
  if (
    typeof candidate.activePreset !== "string" ||
    (candidate.mode !== "light" && candidate.mode !== "dark") ||
    typeof candidate.version !== "number" ||
    typeof candidate.paletteHash !== "string" ||
    !candidate.appTokens ||
    typeof candidate.appTokens !== "object" ||
    !candidate.chartPalette ||
    typeof candidate.chartPalette !== "object"
  ) {
    return null;
  }
  return {
    activePreset: candidate.activePreset,
    mode: candidate.mode,
    presentationCursor: candidate.presentationCursor === true,
    inspectorTextSize: ["normal", "larger", "extra-large"].includes(candidate.inspectorTextSize)
      ? candidate.inspectorTextSize : "normal",
    inspectorSpeculumPrecision: ["degrees", "minutes", "seconds"].includes(candidate.inspectorSpeculumPrecision)
      ? candidate.inspectorSpeculumPrecision : "seconds",
    tableFont: candidate.tableFont === "mono" ? "mono" : "standard",
    // The shared rectification step (seconds), PD strip and Graphic Ephemeris Rect.
    ...([1, 5, 10, 60, 300, 600].includes(candidate.rectificationStepSeconds)
      ? { rectificationStepSeconds: candidate.rectificationStepSeconds } : {}),
    schemaVersion:
      typeof candidate.schemaVersion === "number" ? candidate.schemaVersion : 1,
    version: candidate.version,
    styleRevision:
      typeof candidate.styleRevision === "number"
        ? candidate.styleRevision
        : candidate.version,
    paletteHash: candidate.paletteHash,
    styleHash:
      typeof candidate.styleHash === "string"
        ? candidate.styleHash
        : candidate.paletteHash,
    appTokens: candidate.appTokens,
    chartPalette: candidate.chartPalette,
    ...(typeof candidate.uiTypefaceDefault === "string"
      ? { uiTypefaceDefault: candidate.uiTypefaceDefault } : {}),
    ...(normalizeGlyphSets(candidate.glyphSets)
      ? { glyphSets: normalizeGlyphSets(candidate.glyphSets) } : {}),
    activeProfile:
      candidate.activeProfile && typeof candidate.activeProfile === "object"
        ? candidate.activeProfile
        : null,
    profileOverrides: {
      appTokens:
        candidate.profileOverrides?.appTokens &&
        typeof candidate.profileOverrides.appTokens === "object"
          ? candidate.profileOverrides.appTokens
          : {},
      chartPalette:
        candidate.profileOverrides?.chartPalette &&
        typeof candidate.profileOverrides.chartPalette === "object"
          ? candidate.profileOverrides.chartPalette
          : {},
      chartData:
        candidate.profileOverrides?.chartData &&
        typeof candidate.profileOverrides.chartData === "object"
          ? candidate.profileOverrides.chartData
          : {},
      wheelAuthoring:
        candidate.profileOverrides?.wheelAuthoring &&
        typeof candidate.profileOverrides.wheelAuthoring === "object"
          ? candidate.profileOverrides.wheelAuthoring
          : {},
      wheelColorRoleAliases:
        candidate.profileOverrides?.wheelColorRoleAliases &&
        typeof candidate.profileOverrides.wheelColorRoleAliases === "object"
          ? candidate.profileOverrides.wheelColorRoleAliases
          : {},
      appAuthoring:
        candidate.profileOverrides?.appAuthoring &&
        typeof candidate.profileOverrides.appAuthoring === "object"
          ? candidate.profileOverrides.appAuthoring
          : {},
    },
  };
}

/** Normalize current and legacy options.changed style identity fields. */
export function normalizeOptionsStyleIdentity(value) {
  const themeVersion = value.themeVersion ?? 0;
  const paletteHash = value.paletteHash ?? "";
  return {
    schemaVersion: value.schemaVersion ?? 1,
    themeVersion,
    styleRevision: value.styleRevision ?? themeVersion,
    paletteHash,
    styleHash: value.styleHash ?? paletteHash,
  };
}

export function styleRevisionKey(theme) {
  if (!theme) return "1:0:";
  return `${theme.schemaVersion}:${theme.styleRevision}:${theme.styleHash}`;
}
