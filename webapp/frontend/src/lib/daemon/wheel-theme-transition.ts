// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useChartStyleEditorStore } from '../../stores/chart-style-editor-store';
import { applyThemePreset, type OptionsPayload } from './client';
import { fetchWheelPresets } from './wheel-presets-client';
import { enqueueWheelPresetWrite } from './wheel-preset-sync';
import { createStyleLabDraftFromTheme, fetchStyleLabThemeSources, StyleLabApiError } from '../style-lab/client';
import { drainStyleDraftLane } from '../style-lab/style-draft-lane';

let transitions = 0;

/** Load a theme's document (its parked draft, or the saved theme) as the
 * editor's working copy, with its base theme and the wheel-style catalog. */
async function loadThemeDocument(sourceThemeName: string) {
  const [draft, sources, presets] = await Promise.all([createStyleLabDraftFromTheme(sourceThemeName),
    fetchStyleLabThemeSources(), fetchWheelPresets()]);
  const editor = useChartStyleEditorStore.getState();
  editor.acceptWheelPresets(presets);
  editor.adoptDraft(draft, {clearHistory: true});
  const source = sources.find(item => item.name === draft.sourceThemeName);
  if (source) useChartStyleEditorStore.getState().setStyleLabBaseTheme({sourceThemeName: source.name,
    mode: source.mode, appTokens: source.appTokens, chartPalette: source.chartPalette,
    chartData: source.chartData, appAuthoring: source.appAuthoring});
  useChartStyleEditorStore.getState().setLiveAppThemePreview(false);
}

async function inTransition<T>(work: () => Promise<T>): Promise<T> {
  transitions++;
  useChartStyleEditorStore.setState({geometryTransition: true});
  try {
    return await work();
  } finally {
    transitions--;
    useChartStyleEditorStore.setState({geometryTransition: transitions > 0});
  }
}

/** Another native window chose a theme: write this window's unsent edits to
 * the theme they belong to, then load the chosen theme's document. */
export async function synchronizeWheelTheme(sourceThemeName: string) {
  await drainStyleDraftLane();
  await inTransition(() => enqueueWheelPresetWrite(() => loadThemeDocument(sourceThemeName)));
}

/** A window that writes the theme without the Style Lab open (the Options
 * menu) holds the active theme's document: loaded once when it holds
 * none or another theme's, then kept by the push and the lane's replies. */
export async function holdThemeDocument(sourceThemeName?: string | null, {refresh = false} = {}) {
  const holds = (name?: string | null) => {
    const state = useChartStyleEditorStore.getState();
    return state.remoteDraftId != null && (!name || state.remoteSourceThemeName === name);
  };
  if (!refresh && holds(sourceThemeName)) return;
  // `refresh`: the daemon said the held document is not the active theme's.
  const name = (refresh ? null : sourceThemeName)
    ?? (await fetchStyleLabThemeSources()).find(item => item.selected)?.name;
  if (!name) throw new StyleLabApiError('no active theme', 409);
  if (holds(name)) return;
  // Unsent edits belong to the theme they were made in.
  await drainStyleDraftLane();
  await inTransition(() => enqueueWheelPresetWrite(async () => {
    const state = useChartStyleEditorStore.getState();
    if (state.remoteDraftId != null && state.remoteSourceThemeName === name) return;
    await loadThemeDocument(name);
  }));
}

/** What a sourced theme save names: its draft and source. The wheel is part
 * of the draft's revision; the daemon checks only the source identity, so the
 * catalog revision is the one already held (never read before the write). */
export function checkedStyleLabSaveContext(conflictMessage: string) {
  const state = useChartStyleEditorStore.getState();
  if (!state.remoteDraftId || !state.remoteSourceThemeName) {
    throw new StyleLabApiError(conflictMessage, 409);
  }
  return {draftId: state.remoteDraftId, sourceThemeName: state.remoteSourceThemeName,
    expectedWheelRevision: state.wheelPresetState?.revision ?? 0};
}

/** Every theme selector writes the current theme's unsent edits (parked with
 * it), activates the chosen theme and loads its document. */
export async function applyWheelTheme(sourceThemeName: string,
  beforeTransition?: () => Promise<void>): Promise<OptionsPayload> {
  await beforeTransition?.();
  const editor = useChartStyleEditorStore.getState();
  if (editor.gestureOwner) editor.cancelGesture(editor.gestureOwner);
  await drainStyleDraftLane();
  return inTransition(() => enqueueWheelPresetWrite(async () => {
    const options = await applyThemePreset(sourceThemeName);
    await loadThemeDocument(sourceThemeName);
    return options;
  }));
}
