// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useSyncExternalStore } from "react";

import { workspaceSetPdSpeculumMoment } from "@/lib/daemon/client";
import { runImmediateWorkspaceCommand } from "@/stores/daemon-workspace-adapter";

/** Arrow keys over a radix whose Primary Directions list is on screen in radix
 * mode step the radix branch's PD time, not the natal chart (rectification).
 * The grammar is the PDs-in-Chart chart's (`_navigate_key_single`): left/right
 * a year, Shift a month, Alt a week; up/down do nothing. The daemon command is
 * the Directed Speculum's, so every chart directed from the radix follows and
 * the list reads the moved time from `pd_branch.changed`. */
type PdTimeUnit = "year" | "month" | "week";
type PdTimeStep = { unit: PdTimeUnit; delta: number };

const listed = new Map<string, number>();
const pending = new Map<string, PdTimeStep[]>();
const draining = new Set<string>();
const listeners = new Set<() => void>();

function notify(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Register a PD list showing radix-mode directions for `radixDocumentId`.
 * Returns the unregister function. */
export function registerPdListNavigator(radixDocumentId: string): () => void {
  listed.set(radixDocumentId, (listed.get(radixDocumentId) ?? 0) + 1);
  notify();
  return () => {
    const count = (listed.get(radixDocumentId) ?? 1) - 1;
    if (count > 0) listed.set(radixDocumentId, count);
    else listed.delete(radixDocumentId);
    notify();
  };
}

export function pdListOwnsNavigation(documentId: string | null | undefined): boolean {
  return documentId != null && listed.has(documentId);
}

/** Whether a PD list owns this document's arrows, for the navigation bar's
 * key labels. */
export function usePdListOwnsNavigation(documentId: string | null | undefined): boolean {
  return useSyncExternalStore(
    subscribe,
    () => pdListOwnsNavigation(documentId),
    () => false,
  );
}

async function drain(documentId: string): Promise<void> {
  if (draining.has(documentId)) return;
  draining.add(documentId);
  try {
    const queue = pending.get(documentId) ?? [];
    for (let step = queue.shift(); step; step = queue.shift()) {
      try {
        await runImmediateWorkspaceCommand(
          workspaceSetPdSpeculumMoment({ docId: documentId, unit: step.unit, delta: step.delta }),
        );
      } catch (err: unknown) {
        console.error("[pd-list-navigation]", err);
      }
    }
  } finally {
    draining.delete(documentId);
  }
}

/** Step the PD time of a listed radix. Returns false when no PD list owns the
 * document, so the caller keeps the chart's own navigation. */
export function navigatePdList(
  documentId: string,
  key: string,
  modifiers: { shift?: boolean; alt?: boolean } = {},
): boolean {
  if (!pdListOwnsNavigation(documentId)) return false;
  if (key !== "left" && key !== "right") return key === "up" || key === "down";
  const unit: PdTimeUnit = modifiers.alt ? "week" : modifiers.shift ? "month" : "year";
  const delta = key === "left" ? -1 : 1;
  const queue = pending.get(documentId) ?? [];
  pending.set(documentId, queue);
  // Steps pressed while a request is in flight fold into one pending step.
  const last = queue[queue.length - 1];
  if (last && last.unit === unit) last.delta += delta;
  else queue.push({ unit, delta });
  void drain(documentId);
  return true;
}
