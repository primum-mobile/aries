// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The editor's one write lane to the theme's draft. Every edit (appearance,
// wheel geometry, ring order, membership and on/off) paints from the store at
// once and is written behind it here, as one PATCH under one revision. The
// editor never reads the draft back before writing: a write that finds the
// draft moved on (412) is handed the current draft, keeps its unsent edits on
// top of it and is sent again. Changes made elsewhere arrive only as the
// daemon's `style.draft.changed` push; the writer's `clientId` on it tells
// this window's own echo apart.

import {
  applyStyleLabWheelRevert,
  applyStyleLabWheelTemplate,
  createStyleLabDraftFromTheme,
  fetchStyleLabDraft,
  patchCurrentStyleLabDraft,
  STYLE_DRAFT_CLIENT_ID,
  StyleLabApiError,
  type StyleLabDraft,
} from "./client";
import type { StyleDraftChange } from "./draft-events";
import {
  styleDraftDeltaIsEmpty,
  unsentStyleEdits,
  useChartStyleEditorStore,
  type StyleDraftDelta,
} from "@/stores/chart-style-editor-store";
import type { WheelTypographyProfile } from "@/lib/chart/wheel-render-style";
import type { WheelPresetsState } from "@/lib/daemon/wheel-presets-client";

const RETRY_MS = 80;
const FAILURE_RETRY_MS = 1000;
// Each 412 means a genuinely newer draft; give up only on a write storm.
const MAX_STALE_RETRIES = 5;

export type StyleDraftLaneReporter = {
  /** A write failed; `retry` repeats it. */
  failed: (error: unknown) => void;
  /** The daemon refused these edits; they were undone, the rest was sent. */
  undone: () => void;
};

let reporter: StyleDraftLaneReporter | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let running: Promise<void> | null = null;
let parked: StyleLabDraft | null = null;
let failure: unknown = null;

/** The open editor reports failures in its own words. */
export function setStyleDraftLaneReporter(next: StyleDraftLaneReporter | null): void {
  reporter = next;
}

function report(error: unknown): void {
  failure = error;
  if (reporter) reporter.failed(error);
  else useChartStyleEditorStore.getState().setSyncStatus(
    "error", error instanceof Error ? error.message : String(error));
}

/** Write behind after `delayMs` (later calls restart the wait). */
export function scheduleStyleDraftFlush(delayMs = RETRY_MS): void {
  if (timer != null) clearTimeout(timer);
  timer = setTimeout(() => {
    timer = null;
    void flushStyleDraft().catch(() => undefined);
  }, delayMs);
}

function busy(): boolean {
  const state = useChartStyleEditorStore.getState();
  return state.gestureStart != null || state.geometryTransition;
}

function newest(current: StyleLabDraft | null, next: StyleLabDraft): StyleLabDraft {
  return !current || next.revision > current.revision ? next : current;
}

/** Adopt a parked outside change once nothing of ours is left to send. */
function applyParked(): void {
  const state = useChartStyleEditorStore.getState();
  if (!parked) return;
  if (parked.id !== state.remoteDraftId || parked.revision <= (state.remoteRevision ?? -1)) {
    parked = null;
    return;
  }
  if (busy() || !styleDraftDeltaIsEmpty(unsentStyleEdits(state))) return;
  const draft = parked;
  parked = null;
  state.adoptDraft(draft);
}

/** The edits this write refused, put back to their acknowledged values. */
function undoRefused(delta: StyleDraftDelta, error: StyleLabApiError): boolean {
  const named = new Set(error.rejectedIds);
  const refused = Object.keys(delta.overrides).filter((id) =>
    named.size ? named.has(id) : error.message.includes(id));
  const geometryRefused = Object.values(delta.wheelGeometry)
    .flatMap((ops) => Object.keys(ops ?? {}))
    .filter((id) => named.size ? named.has(id) : error.message.includes(id));
  if (!refused.length && !geometryRefused.length) return false;
  const state = useChartStyleEditorStore.getState();
  const profile = state.geometryProfile;
  const synced = {...state.syncedOverrides,
    ...(profile ? state.syncedWheelDesigns[profile]?.overrides ?? {} : {})};
  state.applyOverrides(Object.fromEntries([...refused, ...geometryRefused].map((id) =>
    [id, synced[id] === undefined ? null : synced[id]])));
  return true;
}

/** A refusal of an intermediate value must not undo or block a newer edit. */
function superseded(delta: StyleDraftDelta): boolean {
  const now = unsentStyleEdits(useChartStyleEditorStore.getState());
  return JSON.stringify(now) !== JSON.stringify(delta);
}

async function send(): Promise<void> {
  let stale = 0;
  for (;;) {
    if (busy()) {
      scheduleStyleDraftFlush();
      return;
    }
    const state = useChartStyleEditorStore.getState();
    if (!state.remoteDraftId || state.remoteRevision == null) return;
    const delta = unsentStyleEdits(state);
    if (styleDraftDeltaIsEmpty(delta)) {
      applyParked();
      return;
    }
    const draftId = state.remoteDraftId;
    state.setSyncStatus("saving");
    let reply: StyleLabDraft;
    try {
      reply = await patchCurrentStyleLabDraft({
        draftId,
        baseRevision: state.remoteRevision,
        overrides: delta.overrides,
        wheelGeometry: delta.wheelGeometry,
        wheelCompositions: delta.wheelCompositions,
      });
    } catch (error) {
      const current = useChartStyleEditorStore.getState();
      // A theme switch replaced the document meanwhile; its own load wins.
      if (current.remoteDraftId !== draftId) return;
      if (error instanceof StyleLabApiError && error.status === 412 && error.current
        && stale < MAX_STALE_RETRIES) {
        // Someone else wrote first. Their draft becomes the base, our unsent
        // edits stay on top, and the same edits go again.
        stale += 1;
        current.adoptDraft(error.current, {keepUnsent: true});
        continue;
      }
      if (error instanceof StyleLabApiError && error.status === 404) {
        // A daemon restart dropped an unmodified draft: the theme's working
        // copy is the same document under a new id.
        const source = current.remoteSourceThemeName;
        if (source && stale < MAX_STALE_RETRIES) {
          stale += 1;
          current.adoptDraft(await createStyleLabDraftFromTheme(source), {keepUnsent: true});
          continue;
        }
      }
      if (superseded(delta)) {
        scheduleStyleDraftFlush();
        return;
      }
      if (error instanceof StyleLabApiError && error.status >= 400 && error.status < 500
        && error.status !== 412 && undoRefused(delta, error)) {
        console.warn("[style-lab] write refused", error.message);
        reporter?.undone();
        continue;
      }
      report(error);
      if (!(error instanceof StyleLabApiError) || error.status >= 500) {
        scheduleStyleDraftFlush(FAILURE_RETRY_MS);
      }
      throw error;
    }
    failure = null;
    const current = useChartStyleEditorStore.getState();
    if (current.remoteDraftId !== draftId && current.remoteSourceThemeName !== reply.sourceThemeName) return;
    if (reply.changedWheelLayouts?.length && typeof reply.wheelRevision === "number") {
      current.setWheelRevision(reply.wheelRevision);
    }
    // Anything edited while the write was out is still unsent and stays.
    current.adoptDraft(reply, {keepUnsent: true, sent: delta});
  }
}

/** Send every unsent edit now (one write at a time). Rejects when the last
 * write failed, so save and theme actions do not run over a lost edit. */
export function flushStyleDraft(): Promise<void> {
  if (timer != null) {
    clearTimeout(timer);
    timer = null;
  }
  if (running) return running.then(() => flushStyleDraft());
  const current: Promise<void> = send().finally(() => {
    if (running === current) running = null;
  });
  running = current;
  return current;
}

/** Run one write of the lane's own after the write in flight (one at a time). */
function exclusive<T>(work: () => Promise<T>): Promise<T> {
  const before = running ?? Promise.resolve();
  const result = before.then(work, work);
  const settled: Promise<void> = result.then(() => undefined, () => undefined).finally(() => {
    if (running === settled) running = null;
  });
  running = settled;
  return result;
}

type ThemeWheelReply = StyleLabDraft & {changed?: boolean; wheelPresets: WheelPresetsState};

/**
 * One whole-wheel write to the theme this window holds (choosing a style,
 * one wheel type's Revert), as one lane write after the unsent edits. A 412
 * is handed the current draft and the write is sent again; nothing is read
 * first. The reply brings the draft and the wheel-style labels.
 */
async function writeThemeWheel(
  send: (draftId: string, baseRevision: number) => Promise<ThemeWheelReply>,
): Promise<ThemeWheelReply> {
  await drainStyleDraftLane();
  return exclusive(async () => {
    let stale = 0;
    for (;;) {
      const state = useChartStyleEditorStore.getState();
      if (!state.remoteDraftId || state.remoteRevision == null) {
        throw new StyleLabApiError("no theme document", 409);
      }
      const draftId = state.remoteDraftId;
      try {
        const reply = await send(draftId, state.remoteRevision);
        const current = useChartStyleEditorStore.getState();
        if (current.remoteDraftId === draftId) {
          if (reply.changedWheelLayouts?.length && typeof reply.wheelRevision === "number") {
            current.setWheelRevision(reply.wheelRevision);
          }
          // Like an outside change: unsent edits stay on top of it.
          const unsent = !styleDraftDeltaIsEmpty(unsentStyleEdits(current));
          current.adoptDraft(reply, unsent ? {keepUnsent: true} : undefined);
        }
        useChartStyleEditorStore.getState().acceptWheelPresets(reply.wheelPresets);
        return reply;
      } catch (error) {
        if (error instanceof StyleLabApiError && error.status === 412 && error.current
          && stale < MAX_STALE_RETRIES
          && useChartStyleEditorStore.getState().remoteDraftId === draftId) {
          stale += 1;
          useChartStyleEditorStore.getState().adoptDraft(error.current, {keepUnsent: true});
          continue;
        }
        throw error;
      }
    }
  });
}

/** Choose a wheel style: the theme's draft copies it. */
export function chooseWheelTemplate(presetId: string, layout: WheelTypographyProfile) {
  return writeThemeWheel((draftId, baseRevision) =>
    applyStyleLabWheelTemplate({draftId, baseRevision, presetId, layout}));
}

/** One wheel type's Revert: the theme's wheel returns to what it was built from. */
export function revertWheelInLane(layout: WheelTypographyProfile) {
  return writeThemeWheel((draftId, baseRevision) =>
    applyStyleLabWheelRevert({draftId, baseRevision, layout}));
}

/** Drain the lane before a save, export, revert or theme switch. Waits out a
 * gesture's write-behind as well; never reads the draft. */
export async function drainStyleDraftLane(): Promise<void> {
  await flushStyleDraft();
  while (running) await running;
  if (failure) throw failure;
  if (!styleDraftDeltaIsEmpty(unsentStyleEdits(useChartStyleEditorStore.getState())) && !busy()) {
    await flushStyleDraft();
  }
}

/** Retry after a failure the editor showed. */
export function retryStyleDraftWrites(): Promise<void> {
  failure = null;
  return flushStyleDraft();
}

async function reread(): Promise<void> {
  const state = useChartStyleEditorStore.getState();
  const draftId = state.remoteDraftId;
  if (!draftId) return;
  let draft: StyleLabDraft;
  try {
    draft = await fetchStyleLabDraft(draftId);
  } catch {
    return; // A restarting daemon: the next write or push settles it.
  }
  if (useChartStyleEditorStore.getState().remoteDraftId !== draftId) return;
  handleStyleDraftPush({draftId, revision: draft.revision, draft});
}

/**
 * One `style.draft.changed` push. Our own echo needs nothing (the write's
 * reply already carried it). An outside change applies at once when nothing
 * of ours is unsent; otherwise our edits are kept and written first, and the
 * outside change applies with that write (the daemon hands it back).
 * Null: the socket reconnected and pushes may be lost, so read once.
 */
export function handleStyleDraftPush(change: StyleDraftChange | null): void {
  if (change === null) {
    void reread();
    return;
  }
  if (change.clientId === STYLE_DRAFT_CLIENT_ID) return;
  const state = useChartStyleEditorStore.getState();
  if (!state.remoteDraftId || change.draftId !== state.remoteDraftId) return;
  if (change.revision != null && change.revision <= (state.remoteRevision ?? -1)) return;
  if (!change.draft || change.draft.id !== state.remoteDraftId) {
    void reread();
    return;
  }
  parked = newest(parked, change.draft);
  if (running || busy() || !styleDraftDeltaIsEmpty(unsentStyleEdits(state))) {
    scheduleStyleDraftFlush();
    return;
  }
  applyParked();
}
