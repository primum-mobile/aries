// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Right sidebar commands for app chrome. The sidebar model in workspace-store
// owns what the sidebar shows.

import type { NotesFocusRequest } from "@/stores/frame-layout-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Notes toggle: Notes showing gives way to the tab's home. */
export function toggleWorkspaceNotes(focusRequest?: NotesFocusRequest): void {
  useWorkspaceStore.getState().toggleNotes(focusRequest);
}

/** I and the Inspector glyph: hide the sidebar, or show it as it was. Never revives Chart Style Lab. */
export function toggleWorkspaceInspector(): void {
  useWorkspaceStore.getState().toggleInspector();
}

/** The sash dragged shut and the phone's chart changes: the sidebar hides, every tab's memory kept. */
export function hideWorkspaceSidebar(): boolean {
  return useWorkspaceStore.getState().closeSidebar();
}

/** Esc, after everything above the sidebar: the view showing gives way to the tab's home. */
export function showWorkspaceSidebarHome(): boolean {
  return useWorkspaceStore.getState().showSidebarHome();
}
