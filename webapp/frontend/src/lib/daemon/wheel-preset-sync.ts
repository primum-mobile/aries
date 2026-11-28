// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WheelTypographyProfile } from '../chart/wheel-render-style';
import type { DisplayRing } from '../chart/wheel-composition';
import { chooseWheelTemplate, revertWheelInLane, drainStyleDraftLane } from '../style-lab/style-draft-lane';
import { StyleLabApiError } from '../style-lab/client';
import { patchOptions } from './client';
import { holdThemeDocument } from './wheel-theme-transition';
import { clearRingChoice, mutateWheelPreset, WheelPresetApiError, type WheelPresetsState } from './wheel-presets-client';
import { useChartStyleEditorStore, wheelPresetAppearanceEdits } from '../../stores/chart-style-editor-store';
import { captureWheelPresetAppearance } from '../style-lab/wheel-preset-save';

// The wheel-style endpoint is the named-style catalog only (save as style,
// delete); neither touches a theme. Choosing a style, Revert and every wheel
// edit write the theme's draft through the one lane (style-draft-lane.ts);
// the ring-choice reset is an options change. One queue orders catalog writes
// after the editor's own draft writes; nothing is read before a write.
let writes: Promise<unknown> = Promise.resolve();
export function enqueueWheelPresetWrite<T>(write: () => Promise<T>): Promise<T> {
  const request = writes.then(write, write);
  writes = request;
  return request;
}

export async function waitForWheelPresetWrites() {
  let current;
  do { current = writes; await current.catch(() => undefined); } while (current !== writes);
}

const WHEEL_TYPES: readonly WheelTypographyProfile[] = ['classic', 'compact', 'anglo', 'houses', 'cusps'];

/** The `theme` option that puts a wheel type on screen. */
export function wheelTypeOption(layout: WheelTypographyProfile): number {
  return Math.max(0, WHEEL_TYPES.indexOf(layout));
}

function themeChanged(error: unknown): boolean {
  return error instanceof StyleLabApiError && error.status === 409;
}

/** A whole-wheel write to the active theme from a surface that may not hold
 * its document yet (the Options menu). A window still holding another
 * theme's document loads the active one and writes again. */
async function writeActiveThemeWheel<T>(write: () => Promise<T>, sourceThemeName?: string | null): Promise<T> {
  await holdThemeDocument(sourceThemeName);
  try {
    return await write();
  } catch (error) {
    if (!themeChanged(error)) throw error;
    await holdThemeDocument(null, {refresh: true});
    return write();
  }
}

/** Choose a wheel style for the active theme: its draft copies the style. */
export function chooseThemeWheelStyle(presetId: string, layout: WheelTypographyProfile,
  sourceThemeName?: string | null) {
  return writeActiveThemeWheel(() => chooseWheelTemplate(presetId, layout), sourceThemeName);
}

/** One wheel type's Revert: the active theme's wheel returns to what it was
 * built from (the style it came from, the shipped theme's wheel, or the
 * factory wheel); a theme draft write through the lane. */
export function revertThemeWheel(layout: WheelTypographyProfile) {
  return writeActiveThemeWheel(() => revertWheelInLane(layout));
}

/** The Style Lab's reset for a ring the chart setting overrides: clears the
 * user's houses/terms/decans choice for one wheel type so the theme's value
 * shows again. An options change, not a theme edit. */
export async function clearWheelRingChoice(layout: WheelTypographyProfile, ring: DisplayRing) {
  return enqueueWheelPresetWrite(async () => {
    const result = await clearRingChoice(layout, ring);
    useChartStyleEditorStore.getState().acceptWheelPresets(result);
    return result;
  });
}

/** "Save wheel as style…" (the Style Lab's theme menu): copies the theme's
 * wheel for one wheel type into the style catalog as a new named style.
 * The style is a copy, never linked: it takes the paint on screen with it,
 * and the theme, its draft and the label of the style its wheel came from
 * stay as they are. */
export async function saveWheelAsStyle(profile: WheelTypographyProfile, name: string): Promise<WheelPresetsState> {
  await drainStyleDraftLane();
  return enqueueWheelPresetWrite(async () => {
    const current = useChartStyleEditorStore.getState().wheelPresetState;
    const editor = useChartStyleEditorStore.getState();
    if (!current) throw new WheelPresetApiError(409);
    if (current.context?.sourceThemeName && editor.remoteSourceThemeName !== current.context.sourceThemeName) {
      throw new WheelPresetApiError(409, current);
    }
    const appearance = captureWheelPresetAppearance(editor.resolvedOverrides, profile, editor.tokenMetadata,
      current.drafts[profile]?.appearance, wheelPresetAppearanceEdits(editor, profile), editor.semanticOverrides,
      current.drafts[profile]?.overrides['wheel.presentation']);
    const result = await mutateWheelPreset({action: 'save', layout: profile, name, baseRevision: current.revision, appearance});
    // Catalog only: the theme, its paint baseline and its wheel's label stay.
    useChartStyleEditorStore.getState().acceptWheelPresets(result);
    return result;
  });
}

/** Options menu selection: the theme's draft copies the style, then the
 * wheel type goes on screen (an options write of its own). */
export async function activateWheelStyle(presetId: string, layout: WheelTypographyProfile): Promise<WheelPresetsState> {
  const reply = await chooseThemeWheelStyle(presetId, layout);
  const theme = wheelTypeOption(layout);
  if (reply.wheelPresets.display?.theme !== theme) await patchOptions({display: {theme}});
  return reply.wheelPresets;
}
