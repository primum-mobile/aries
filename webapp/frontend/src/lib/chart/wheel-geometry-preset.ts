import { constrainCoordinateChart } from "./chart-coordinates";
// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { compileFlatWheelAuthoringOverrides } from "../style-lab/wheel-authoring-adapter";
import { withRingChoices, type DisplayRing, type WheelComposition } from "./wheel-composition";
import type { ChartRenderSnapshot } from "./types";
import { WHEEL_GEOMETRY_LEGACY_TOKENS, wheelAppearanceOverrides, wheelGeometryForLayout } from "./wheel-geometry-ownership";
import { mergeWheelPresetAppearance, wheelPresetCssValue, wheelPresetAppearanceDelta, wheelPresetAppearanceForLayout,
  wheelPresetPresentationAppearance, type WheelPresetAppearance } from './wheel-preset-appearance';
import {
  resolveWheelRenderStyleFromTokens,
  type WheelCssValueReader,
  type WheelRenderStyle,
  type WheelTypographyProfile,
} from "./wheel-render-style";

export interface WheelGeometryPresetSelection {
  id: string;
  revision: number;
  sourceThemeName?: string;
  overrides: Readonly<Record<string, unknown>>;
  appearance?: WheelPresetAppearance;
  appearanceRoles?: Readonly<Record<string, string>>;
}

export type WheelGeometryPresetSelections = Partial<
  Record<WheelTypographyProfile, WheelGeometryPresetSelection>
>;

export interface WheelGeometryPreviewLayout {
  overrides: Readonly<Record<string, unknown>>;
  appearance?: WheelPresetAppearance;
  appearanceRoles?: Readonly<Record<string, string>>;
  appearanceEdits?: WheelPresetAppearance;
  composition?: WheelComposition;
  presetId?: string;
  sourceThemeName?: string;
  revision?: string | number;
  baseRevision?: number;
  dirty?: boolean;
  gestureActive?: boolean;
  pendingComposition?: boolean;
  /** A structure-only intent may arrive before this layout's editor loads. */
  dimensionsKnown?: boolean;
}

export interface WheelGeometryPresetInput {
  profile: WheelTypographyProfile;
  /** Missing only on older snapshots, which retain their original theme geometry. */
  presets?: WheelGeometryPresetSelections;
  appearanceOverrides?: Readonly<Record<string, unknown>>;
  appearanceEdits?: WheelPresetAppearance;
  readAppearanceValue?: WheelCssValueReader;
  /** A complete draft, so deleting a saved override previews its factory value. */
  preview?: WheelGeometryPreviewLayout & {
    profile: WheelTypographyProfile | null;
    layouts?: Partial<Record<WheelTypographyProfile, WheelGeometryPreviewLayout>>;
  } | null;
}

type PreviewDesign = {overrides: Readonly<Record<string, unknown>>; appearance?: WheelPresetAppearance;
  composition: WheelComposition};
type PreviewDesigns = Partial<Record<WheelTypographyProfile, PreviewDesign>>;

type WheelGeometryPreviewState = {
  geometryProfile: WheelTypographyProfile | null;
  geometryOverrides: Readonly<Record<string, unknown>>;
  /** The editor's theme wheel (unsent edits included) and as last acknowledged. */
  wheelDesigns?: PreviewDesigns;
  syncedWheelDesigns?: PreviewDesigns;
  /** Published wheel revision after the editor's last wheel write. */
  wheelRevision?: number;
  /** The theme the editor's document belongs to. */
  remoteSourceThemeName?: string | null;
  /** Catalog metadata: ring choices and appearance roles, never geometry. */
  wheelPresetState?: { ringChoices?: Partial<Record<WheelTypographyProfile, Partial<Record<DisplayRing, boolean>>>>;
    drafts?: Partial<Record<WheelTypographyProfile, {appearanceRoles?: Readonly<Record<string, string>>}>> } | null;
  revision: number;
  gestureStart: unknown;
  resolvedOverrides?: WheelPresetAppearance;
  semanticOverrides?: WheelPresetAppearance;
  tokenMetadata?: Readonly<Record<string, {cssVar: string}>>;
  wheelAppearanceBaseline?: {profile: WheelTypographyProfile; overrides: WheelPresetAppearance} | null;
  liveAppThemePreview?: boolean;
};

function sameJson(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

/**
 * Shared screen/export adapter. The editor's own wheel paints while it has
 * unsent edits or a gesture, and after its write until a snapshot that
 * includes the write arrives (`wheelRevision`); otherwise the snapshot does.
 */
export function assembleWheelGeometryPreview(
  state: WheelGeometryPreviewState,
): NonNullable<WheelGeometryPresetInput["preview"]> {
  const layouts: Partial<Record<WheelTypographyProfile, WheelGeometryPreviewLayout>> = {};
  for (const [profile, design] of Object.entries(state.wheelDesigns ?? {}) as [WheelTypographyProfile, PreviewDesign][]) {
    const synced = state.syncedWheelDesigns?.[profile];
    const overrides = profile === state.geometryProfile ? state.geometryOverrides : design.overrides;
    const dirty = !synced || !sameJson(overrides, synced.overrides);
    // A Style Lab ring edit is the theme's rings; the chart draws the
    // user's houses/terms/decans choices over them, as the daemon does.
    const pendingComposition = !synced || !sameJson(design.composition, synced.composition);
    layouts[profile] = {
      overrides, appearance: design.appearance,
      appearanceRoles: state.wheelPresetState?.drafts?.[profile]?.appearanceRoles,
      composition: withRingChoices(design.composition, state.wheelPresetState?.ringChoices?.[profile]),
      appearanceEdits: state.liveAppThemePreview !== false && state.resolvedOverrides
        && state.wheelAppearanceBaseline?.profile === profile ? wheelPresetAppearanceDelta(
          wheelPresetAppearanceForLayout(state.semanticOverrides ?? state.resolvedOverrides, profile, state.tokenMetadata),
          state.wheelAppearanceBaseline.overrides,
          wheelPresetAppearanceForLayout(state.resolvedOverrides, profile, state.tokenMetadata)) : undefined,
      sourceThemeName: state.remoteSourceThemeName ?? undefined, revision: state.revision,
      baseRevision: state.wheelRevision ?? -1, dirty,
      gestureActive: profile === state.geometryProfile && state.gestureStart != null,
      pendingComposition,
      dimensionsKnown: true,
    };
  }
  const active = state.geometryProfile ? layouts[state.geometryProfile] : undefined;
  return {
    profile: state.geometryProfile,
    overrides: state.geometryOverrides,
    ...active, layouts,
  };
}

const GEOMETRY_CSS_BY_KEY = new Map<string, string>();
const GEOMETRY_CSS = new Set<string>();
for (const [semanticId, cssVar] of Object.entries(WHEEL_GEOMETRY_LEGACY_TOKENS)) {
  GEOMETRY_CSS.add(cssVar);
  GEOMETRY_CSS_BY_KEY.set(semanticId, cssVar);
  GEOMETRY_CSS_BY_KEY.set(cssVar, cssVar);
}

function layoutPreview(input: WheelGeometryPresetInput): WheelGeometryPreviewLayout | undefined {
  return input.preview?.layouts?.[input.profile]
    ?? (input.preview?.profile === input.profile ? input.preview : undefined);
}

function previewMatchesSelection(input: WheelGeometryPresetInput): boolean {
  const preview = layoutPreview(input);
  const selected = input.presets?.[input.profile];
  if (preview?.presetId && selected && preview.presetId !== selected.id
    && selected.revision >= (preview.baseRevision ?? -1)) return false;
  if (preview?.sourceThemeName && selected?.sourceThemeName
    && preview.sourceThemeName !== selected.sourceThemeName
    && selected.revision >= (preview.baseRevision ?? -1)) return false;
  return Boolean(preview);
}

function previewIsCurrent(input: WheelGeometryPresetInput): boolean {
  if (!previewMatchesSelection(input)) return false;
  const preview = layoutPreview(input);
  return Boolean(preview && (
    preview.dirty || preview.gestureActive || preview.pendingComposition ||
    // Only an explicit geometry receipt bridges a retained chart snapshot.
    // Catalog revisions also advance for unrelated metadata transactions.
    (preview.baseRevision ?? -1) > (input.presets?.[input.profile]?.revision ?? 0)
  ));
}

function selectedGeometry(input: WheelGeometryPresetInput): Readonly<Record<string, unknown>> {
  return previewIsCurrent(input) && layoutPreview(input)?.dimensionsKnown !== false
    // previewIsCurrent proves the matching preview exists.
    ? layoutPreview(input)!.overrides
    : input.presets?.[input.profile]?.overrides ?? {};
}

function selectedAppearance(input: WheelGeometryPresetInput): WheelPresetAppearance {
  const usePreview = previewIsCurrent(input) && layoutPreview(input)?.dimensionsKnown !== false;
  const saved = usePreview
    ? layoutPreview(input)?.appearance ?? {}
    : input.presets?.[input.profile]?.appearance;
  const roles = usePreview ? layoutPreview(input)?.appearanceRoles : input.presets?.[input.profile]?.appearanceRoles;
  const edits = input.appearanceEdits ?? (previewMatchesSelection(input) ? layoutPreview(input)?.appearanceEdits : undefined);
  const appearance = mergeWheelPresetAppearance(saved ?? {}, edits);
  for (const [key, value] of Object.entries(appearance)) {
    if (typeof value !== 'string') continue;
    const target = /^\{([^{}]+)\}$/.exec(value)?.[1];
    if (!target) continue;
    const resolved = input.appearanceOverrides?.[target]
      ?? (roles?.[target] ? input.readAppearanceValue?.(roles[target]) : undefined);
    if (resolved != null && resolved !== '') appearance[key] = resolved;
    else delete appearance[key];
  }
  return appearance;
}

/** Paint, handles, hits and export choose structure with the dimensions above. */
export function resolveWheelPresetComposition(
  input: WheelGeometryPresetInput,
  snapshotComposition: WheelComposition | undefined,
): WheelComposition | undefined {
  return previewIsCurrent(input)
    ? layoutPreview(input)?.composition ?? snapshotComposition : snapshotComposition;
}

/** Project the shared structure preview without replacing calculation data. */
export function resolveWheelPresetSnapshot(
  snapshot: ChartRenderSnapshot,
  input: WheelGeometryPresetInput,
): ChartRenderSnapshot {
  const previous = snapshot.primaryChart.options.wheelComposition;
  const composition = resolveWheelPresetComposition(input, previous);
  const unchanged = composition === previous || Boolean(composition && previous
    && composition.projection === previous.projection
    && composition.customized === previous.customized
    && composition.rings.length === previous.rings.length
    && composition.rings.every((ring, index) => {
      const other = previous.rings[index];
      return ring.instanceId === other.instanceId && ring.archetypeId === other.archetypeId
        && ring.chartRole === other.chartRole && ring.enabled === other.enabled;
    }));
  const resolved = unchanged ? snapshot : {...snapshot, primaryChart: {...snapshot.primaryChart,
    options: {...snapshot.primaryChart.options, wheelComposition: composition}}};
  return resolved.primaryChart.coordinateFrame ? {...resolved,
    primaryChart: constrainCoordinateChart(resolved.primaryChart)} : resolved;
}

/**
 * A factory presentation's own renderer values (Theorem's stroke, type and
 * tick-length tiers). They define the design, so they sit above the theme's
 * appearance for the classes they name; every other class keeps the theme.
 */
function presentationAppearance(input: WheelGeometryPresetInput): Readonly<Record<string, unknown>> {
  return wheelPresetPresentationAppearance(input.profile, selectedGeometry(input)['wheel.presentation']);
}

/** The identical effective class map is used by paint and the editor's handles. */
export function resolveWheelPresetAuthoringOverrides(
  input: WheelGeometryPresetInput,
): Record<string, unknown> {
  const appearance = input.appearanceOverrides ?? {};
  if (input.presets === undefined) return { ...appearance };
  return {
    ...wheelAppearanceOverrides(appearance),
    ...presentationAppearance(input),
    ...selectedAppearance(input),
    ...wheelGeometryForLayout(selectedGeometry(input), input.profile),
  };
}

/**
 * Geometry belongs to the selected wheel preset. Blank geometry CSS reads use
 * the renderer's factory defaults. Saved wheel paint overlays the theme, with
 * subsequent live editor edits above it; old presets retain theme appearance.
 * This also removes legacy theme radii before an empty factory preset is applied.
 */
export function resolveWheelGeometryPresetStyle(
  readValue: WheelCssValueReader,
  styleInput: Omit<NonNullable<Parameters<typeof resolveWheelRenderStyleFromTokens>[1]>, "authoringOverrides">,
  input: WheelGeometryPresetInput,
): WheelRenderStyle {
  const appearanceInput = input.readAppearanceValue ? input : {...input, readAppearanceValue: readValue};
  const authoringOverrides = compileFlatWheelAuthoringOverrides(
    resolveWheelPresetAuthoringOverrides(appearanceInput),
  );
  if (input.presets === undefined) {
    return resolveWheelRenderStyleFromTokens(readValue, { ...styleInput, authoringOverrides });
  }
  const geometryCss = new Map<string, string>();
  for (const [key, value] of Object.entries(selectedGeometry(input))) {
    const cssVar = GEOMETRY_CSS_BY_KEY.get(key);
    if (cssVar && (typeof value === "string" || typeof value === "number")) {
      geometryCss.set(cssVar, String(value));
    }
  }
  const selected = input.presets[input.profile];
  const appearance = selectedAppearance(appearanceInput);
  // Catalog-only transactions (including H) advance persistence revisions.
  // Canvas identity follows the selected values, so identical geometry does
  // not dirty every retained layer when that receipt arrives.
  const geometryIdentity = JSON.stringify(Object.entries({...selectedGeometry(input), ...appearance})
    .sort(([left], [right]) => left.localeCompare(right)));
  const resolved = resolveWheelRenderStyleFromTokens(
    cssVar => GEOMETRY_CSS.has(cssVar) ? geometryCss.get(cssVar) ?? ""
      : wheelPresetCssValue(appearance[cssVar]) ?? readValue(cssVar),
    {
      ...styleInput,
      fontUi: wheelPresetCssValue(appearance['--aries-wheel-font-text']) ?? styleInput.fontUi,
      // Symbol faces come from the one app-wide glyph stack the caller
      // resolved; a wheel preset's saved symbol font keys no longer decide it.
      revision: `${styleInput.revision ?? "base"}:geometry-${input.profile}-${previewIsCurrent(input) ? layoutPreview(input)?.presetId ?? selected?.id ?? "factory" : selected?.id ?? "factory"}-${geometryIdentity}:draft-${previewIsCurrent(input) ? layoutPreview(input)!.revision ?? "active" : "none"}`,
      authoringOverrides,
    },
  );
  // Vintage magazine paints through its own port of the measured mock-up
  // (vintage-magazine-wheel.ts); the cusp layout supplies only the circle size.
  if (input.profile === "cusps" && selectedGeometry(input)["wheel.presentation"] === "vintage-magazine") {
    return Object.freeze({ ...resolved, presentation: "vintage-magazine" as const });
  }
  return input.profile === "compact" && selectedGeometry(input)["wheel.presentation"] === "traditional-morinus"
    ? Object.freeze({ ...resolved, strokes: Object.freeze({...resolved.strokes, ascMcDefaultBase: 3}), presentation: "traditional-morinus" as const })
    : resolved;
}
