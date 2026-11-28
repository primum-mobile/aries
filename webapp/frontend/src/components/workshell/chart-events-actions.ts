// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { executeWorkspaceContextMenuAction, type WorkspaceOpenResult } from "@/lib/daemon/client";
import { applyImmediateWorkspaceCommandResult } from "@/stores/daemon-workspace-adapter";
import { useChartEventsStore } from "@/stores/chart-events-store";
import { useChartEventSearchStore } from "@/stores/chart-event-search-store";
import { useWorkspaceStore } from "@/stores/workspace-store";

/** Tab actions consume the daemon's owner, never a picker. */
export async function handleChartEventsMenuAction(actionId: string, payload?: Record<string, unknown>) {
  if (!["workspace.show_events", "workspace.save_event", "workspace.open_event", "workspace.paste_event"].includes(actionId)) return false;
  let documentId = String(payload?.ownerDocumentId ?? payload?.documentId ?? "");
  if (!documentId) return true;
  const cache = useChartEventsStore.getState();
  if (actionId === "workspace.open_event") {
    try {
      const result = await executeWorkspaceContextMenuAction(actionId, payload);
      applyImmediateWorkspaceCommandResult(result as unknown as WorkspaceOpenResult, documentId);
      return true;
    } catch (error) {
      console.error("[chart-events-open]", error);
      cache.patch(documentId, { error: "chartEvents.openError" });
    }
  }
  if (actionId === "workspace.save_event") {
    try {
      const result = await executeWorkspaceContextMenuAction(actionId, payload);
      documentId = String(result.ownerDocumentId);
      // The event is saved under its automatic name; the pane opens on it
      // with that name selected for renaming (Enter keeps, Escape accepts).
      cache.patch(documentId, { error: null, renameEventId: String(result.eventId ?? "") || null });
      cache.invalidate([documentId]);
    } catch (error) {
      console.error("[chart-events-save]", error);
      cache.patch(documentId, { error: "chartEvents.saveError" });
    }
  }
  if (actionId === "workspace.paste_event") {
    try {
      const result = await executeWorkspaceContextMenuAction(actionId, payload);
      documentId = String(result.ownerDocumentId);
      // The pane selects everything pasted, including events the chart already had.
      const eventIds = Array.isArray(result.eventIds) ? result.eventIds.map(String) : [String(result.eventId ?? "")];
      cache.patch(documentId, { error: null, selectEventId: eventIds[0] || null, selectEventIds: eventIds });
      cache.invalidate([documentId]);
    } catch (error) {
      console.error("[chart-events-paste]", error);
      cache.patch(documentId, { error: "chartEvents.pasteError" });
    }
  }
  if (payload?.search === true) useChartEventSearchStore.getState().patch(documentId, { open: true });
  useWorkspaceStore.getState().openChartEventsPane({ documentId });
  return true;
}

/** Pastes the event clipboard into this chart's Events and selects what was pasted. */
export function pasteChartEvents(documentId: string) {
  return handleChartEventsMenuAction("workspace.paste_event", { documentId });
}

/** Opens a saved event, as the Events list does (workspace.open_event). */
export function openSavedChartEvent(ownerId: string, eventId: string) {
  return handleChartEventsMenuAction("workspace.open_event", { documentId: ownerId, eventId });
}

/** Hands a saved event to the Events pane for the pane's own inline rename or
 * note editor: the pane opens on the owner and consumes the hint once the
 * row is resident (the same path a just-saved event's rename takes). */
/** Selects a saved event in the Events pane, only while the pane is open on
 * its owner: a click on its Graphic Ephemeris flag never opens the pane. */
export function selectSavedChartEventInPane(ownerId: string, eventId: string) {
  if (useWorkspaceStore.getState().chartEventsPane?.documentId !== ownerId) return;
  useChartEventsStore.getState().patch(ownerId, { selectEventId: eventId, selectEventIds: null });
}

export function editSavedChartEventInPane(ownerId: string, eventId: string, edit: "rename" | "note") {
  useChartEventsStore.getState().patch(ownerId, edit === "rename"
    ? { error: null, renameEventId: eventId } : { error: null, noteEventId: eventId });
  useWorkspaceStore.getState().openChartEventsPane({ documentId: ownerId });
}
