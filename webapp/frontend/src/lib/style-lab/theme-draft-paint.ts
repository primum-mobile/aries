// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The main window paints the active theme's working copy (its unsaved edits)
// over the saved theme, with or without the Chart Style Lab open: at startup
// when a parked working copy is recovered, and when another surface edits it
// (a Settings typeface choice for a theme that brings its own font).

import type { ThemeState } from "@/lib/daemon/client";
import { STYLE_DRAFT_CLIENT_ID, type StyleLabDraft } from "./client";
import type { StyleDraftChange } from "./draft-events";
import { handleStyleDraftPush } from "./style-draft-lane";
import { hasUnsentStyleEdits, useChartStyleEditorStore } from "@/stores/chart-style-editor-store";

/** Adopt a theme's working copy and paint it over the saved theme. */
export async function paintThemeDraft(draft: StyleLabDraft, theme: ThemeState): Promise<void> {
  // The editor catalog and colour parser load only when a working copy is
  // actually painted, never on ordinary startup.
  if (Object.keys(useChartStyleEditorStore.getState().tokenMetadata).length === 0) {
    const { STYLE_LAB_TOKEN_METADATA } = await import("@/lib/style-lab/token-metadata");
    useChartStyleEditorStore.getState().setTokenMetadata(STYLE_LAB_TOKEN_METADATA);
  }
  const editor = useChartStyleEditorStore.getState();
  editor.setStyleLabBaseTheme({
    sourceThemeName: theme.activePreset ?? draft.sourceThemeName ?? "",
    mode: theme.mode,
    appTokens: theme.appTokens,
    chartPalette: theme.chartPalette,
    chartData: theme.profileOverrides.chartData,
    appAuthoring: theme.profileOverrides.appAuthoring,
  });
  editor.adoptDraft(draft, { clearHistory: true });
  editor.setLiveAppThemePreview(true);
}

/**
 * Another surface changed the active theme's working copy. The Lab's own
 * writes are its echo and stay with the lane. A copy this window already
 * holds goes through the lane's push handling (unsent edits are kept); a
 * copy it does not hold yet is adopted. The working copy paints while it
 * differs from the saved theme; once it equals it again, the saved theme
 * paints (nothing of this window's is left unsent).
 */
export function applyOutsideThemeDraft(change: StyleDraftChange | null, theme: ThemeState | null): void {
  const draft = change?.draft;
  if (!change || !draft || change.clientId === STYLE_DRAFT_CLIENT_ID) return;
  if (!theme?.activePreset || draft.sourceThemeName !== theme.activePreset) return;
  const editor = useChartStyleEditorStore.getState();
  if (editor.remoteDraftId !== draft.id) {
    if (draft.modifiedFromBaseline) void paintThemeDraft(draft, theme).catch(() => undefined);
    return;
  }
  handleStyleDraftPush(change);
  const now = useChartStyleEditorStore.getState();
  if (draft.modifiedFromBaseline) now.setLiveAppThemePreview(true);
  else if (!hasUnsentStyleEdits(now)) now.setLiveAppThemePreview(false);
}
