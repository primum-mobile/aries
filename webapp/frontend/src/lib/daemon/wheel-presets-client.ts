// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import { daemonBaseUrl, daemonFetch, type OptionsDisplay } from './client';
import type { DisplayRing, WheelComposition } from '../chart/wheel-composition';
export { DISPLAY_RINGS, withRingChoices, type DisplayRing } from '../chart/wheel-composition';
import type { WheelTypographyProfile } from '../chart/wheel-render-style';
import type { StyleLabTokenValue } from '../style-lab/client';

export type WheelGeometryOverrides = Record<string, StyleLabTokenValue>;
export type WheelPreset = {
  id: string;
  name: string;
  layout: WheelTypographyProfile;
  factory: boolean;
  overrides: WheelGeometryOverrides;
  appearance?: Record<string, StyleLabTokenValue>;
  appearanceRoles?: Record<string, string>;
  composition: WheelComposition;
};
/** One wheel type of the active theme, as the wheel-style row reads it (its
 * rings travel in the theme document). */
export type WheelPresetDraft = {
  overrides: WheelGeometryOverrides;
  appearance?: Record<string, StyleLabTokenValue>;
  appearanceRoles?: Record<string, string>;
  /** The picker's star: the theme's own wheel differs from what it came from. */
  dirty: boolean;
  /** The wheel differs from what its one Revert returns to (the style it
   * came from, the shipped theme's wheel, or the factory wheel). */
  revertable?: boolean;
};
/** The user's houses/terms/decans choices per wheel type (sparse); they win over the theme's rings. */
export type WheelRingChoices = Partial<Record<WheelTypographyProfile, Partial<Record<DisplayRing, boolean>>>>;
export type WheelPresetsState = {
  schemaVersion: 1;
  revision: number;
  /** Source identity for atomic theme capture; not rendering authority. */
  context?: {sourceThemeName: string; revision: number};
  /** Damaged persisted data is preserved; the editor offers a read-only fallback. */
  loadError?: string | null;
  /** Canonical fields affected by ring edits; avoids reloading all Settings. */
  display?: Pick<OptionsDisplay, 'theme' | 'houses' | 'showterms' | 'showdecans'>;
  presets: WheelPreset[];
  /** Current theme's private geometry remains selectable after leaving it. */
  activePresets?: Partial<Record<WheelTypographyProfile, WheelPreset>>;
  selected: Partial<Record<WheelTypographyProfile, string>>;
  drafts: Partial<Record<WheelTypographyProfile, WheelPresetDraft>>;
  ringChoices?: WheelRingChoices;
};
/** The wheel-style endpoint: the named-style catalog only (save the theme's
 * wheel as a style, delete a style). Choosing a style, Revert and wheel edits
 * are theme draft writes (style-draft-lane.ts). */
export type WheelPresetMutation = {
  action: 'save' | 'delete';
  layout: WheelTypographyProfile;
  baseRevision: number;
  presetId?: string;
  name?: string;
  appearance?: Record<string, StyleLabTokenValue>;
};


export class WheelPresetApiError extends Error {
  constructor(readonly status: number, readonly current?: WheelPresetsState, reason?: string) {
    // Developer console diagnostics only; the panel shows its localized failure.
    super(`Wheel preset request failed (${status})${reason ? `: ${reason}` : ''}`);
  }
}

async function readResult(response: Response): Promise<WheelPresetsState> {
  const result = await response.json();
  if (!response.ok) throw new WheelPresetApiError(response.status, result.current ?? result.detail?.current,
    typeof result.detail === 'string' ? result.detail : result.detail?.message);
  if (result.loadError) throw new WheelPresetApiError(503, result);
  return result as WheelPresetsState;
}

export async function fetchWheelPresets(signal?: AbortSignal): Promise<WheelPresetsState> {
  return readResult(await daemonFetch(`${daemonBaseUrl()}/api/options/wheel-presets`, {
    cache: 'no-store', signal,
  }));
}

/** Clear the user's houses/terms/decans choice for one wheel type (an
 * options change, not a theme edit). */
export async function clearRingChoice(layout: WheelTypographyProfile, ring: DisplayRing): Promise<WheelPresetsState> {
  return readResult(await daemonFetch(`${daemonBaseUrl()}/api/options/wheel-ring-choices/clear`, {
    method: 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify({layout, ring}),
  }));
}

export async function mutateWheelPreset(mutation: WheelPresetMutation): Promise<WheelPresetsState> {
  return readResult(await daemonFetch(`${daemonBaseUrl()}/api/options/wheel-presets`, {
    method: 'POST', cache: 'no-store',
    headers: {'Content-Type': 'application/json'}, body: JSON.stringify(mutation),
  }));
}
