// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import type { ChartRenderSnapshot } from "@/lib/chart/types";

/**
 * Step-coupled live surfaces (daemon live_surface_service).
 *
 * A visible surface that should follow arrow stepping registers what it would
 * fetch. Each navigate-key request carries the registered requests for the
 * stepped document; the daemon builds them within a fixed step budget and
 * returns them inside that step's snapshot, so the surface repaints with the
 * wheel from the same response. A `deferred` or `error` result means the
 * surface uses its ordinary fetch/settle path instead.
 */
export type LiveSurfaceRequest = {
  key: string;
  kind: "table" | "inspector" | "inspector-flag";
  documentId: string;
  tableId?: string;
  /** A slimmer payload holding only what the surface reads. */
  view?: "speculum-inspector";
  regionKind?: string;
  objectId?: string;
  chartRole?: string;
  ringIndex?: number;
};

export type LiveSurfaceResult =
  | { status: "ok"; payload: unknown; ms: number }
  | { status: "deferred" }
  | { status: "error"; detail?: string };

/** Lower runs first; the daemon defers whatever exceeds its budget. */
export const LIVE_SURFACE_PRIORITY = {
  inspectorRegion: 0,
  hoverFlag: 1,
  speculum: 2,
  /** The bottom pane's table, the Speculum or another. */
  paneTable: 2,
} as const;

/** The live surface of the bottom pane's table `tableId` of chart tab `documentId`. */
export function bottomPaneLiveKey(documentId: string, tableId: string): string {
  return `bottom-pane:${documentId}:${tableId}`;
}

const MAX_LIVE_SURFACES = 8;
const registry = new Map<number, { request: LiveSurfaceRequest; priority: number }>();
let nextRegistration = 0;

/**
 * Surfaces that also read a step's unpainted publication (useLiveSurfaceResult):
 * the Inspector's object card and Speculum, and the hover flag. A step that
 * paints no wheel (a chart-time Astrolabe's) asks only for these; any other
 * registered surface would be built and never read.
 */
export function followsUnpaintedSteps(request: LiveSurfaceRequest): boolean {
  return request.kind !== "table" || request.view === "speculum-inspector";
}

/** Registered requests for one stepped document, highest priority first. */
export function liveSurfaceRequests(
  documentId: string,
  { unpainted = false }: { unpainted?: boolean } = {},
): LiveSurfaceRequest[] {
  const seen = new Set<string>();
  return [...registry.values()]
    .filter(({ request }) => request.documentId === documentId)
    .filter(({ request }) => !unpainted || followsUnpaintedSteps(request))
    .sort((a, b) => a.priority - b.priority)
    .map(({ request }) => request)
    .filter((request) => !seen.has(request.key) && Boolean(seen.add(request.key)))
    .slice(0, MAX_LIVE_SURFACES);
}

/** Keep `request` registered while it is non-null and the surface is mounted. */
export function useLiveSurfaceRequest(request: LiveSurfaceRequest | null, priority: number): void {
  const requestJson = request ? JSON.stringify(request) : null;
  React.useEffect(() => {
    if (!requestJson) return;
    const registration = ++nextRegistration;
    registry.set(registration, { request: JSON.parse(requestJson) as LiveSurfaceRequest, priority });
    return () => {
      registry.delete(registration);
    };
  }, [requestJson, priority]);
}

export function liveSurfaceResult(
  chart: ChartRenderSnapshot | null | undefined,
  key: string | null,
): LiveSurfaceResult | undefined {
  return key ? chart?.liveSurfaces?.[key] : undefined;
}

/**
 * A step that paints no wheel (the active tab is a table of the stepped chart)
 * still carries its live surfaces; they are published here instead of on a
 * pushed snapshot. Each step's result is a new object, so
 * `useFreshLivePayload` hands it on once.
 */
let unpaintedResults: Readonly<Record<string, LiveSurfaceResult>> = {};
const unpaintedListeners = new Set<() => void>();

export function publishUnpaintedLiveSurfaces(
  results: Readonly<Record<string, LiveSurfaceResult>> | null | undefined,
): void {
  if (!results) return;
  unpaintedResults = results;
  for (const listener of unpaintedListeners) listener();
}

function subscribeUnpainted(listener: () => void): () => void {
  unpaintedListeners.add(listener);
  return () => {
    unpaintedListeners.delete(listener);
  };
}

/**
 * The latest unpainted step result for `key`, never one published before mount
 * or before the surface took this key (a flag re-shown on the same body must
 * not take an earlier step's payload).
 */
export function useUnpaintedLiveSurfaceResult(key: string | null): LiveSurfaceResult | undefined {
  const result = React.useSyncExternalStore(
    subscribeUnpainted,
    () => (key ? unpaintedResults[key] : undefined),
    () => undefined,
  );
  const [baseline, setBaseline] = React.useState({ key, result });
  if (baseline.key !== key) {
    setBaseline({ key, result });
    return undefined;
  }
  return result === baseline.result ? undefined : result;
}

/**
 * The step result a live surface shows: from the painted step snapshot
 * (`chart.liveSurfaces`) or, for a step that paints no wheel (a chart-time
 * Astrolabe's, whose parent snapshot waits for the burst's end), from that
 * step's unpainted publication, whichever arrived last.
 */
export function useLiveSurfaceResult(
  chart: ChartRenderSnapshot | null | undefined,
  key: string | null,
): LiveSurfaceResult | undefined {
  const painted = liveSurfaceResult(chart, key);
  const unpainted = useUnpaintedLiveSurfaceResult(key);
  const [latest, setLatest] = React.useState({ key, painted, unpainted, shown: painted ?? unpainted });
  if (latest.key === key && latest.painted === painted && latest.unpainted === unpainted) return latest.shown;
  const shown = latest.key !== key
    ? painted ?? unpainted
    : unpainted && unpainted !== latest.unpainted
      ? unpainted
      : painted !== latest.painted ? painted : latest.shown;
  setLatest({ key, painted, unpainted, shown });
  return shown;
}

/**
 * Hand each step's live payload to the surface exactly once per result object.
 * A later refresh of the same chart (options, settle) must not be answered by
 * that step payload again; callers keep their own fetch for those.
 *
 * The stepped wheel is the urgent lane. The surface update runs after that
 * paint as a transition, so rendering a table of stepped values never delays
 * the wheel or the next arrow input; a newer step simply supersedes it.
 */
export function useFreshLivePayload<T>(
  result: LiveSurfaceResult | undefined,
  onPayload: (payload: T, result: LiveSurfaceResult) => void,
): void {
  const consumedRef = React.useRef<LiveSurfaceResult | undefined>(undefined);
  const onPayloadRef = React.useRef(onPayload);
  React.useLayoutEffect(() => {
    onPayloadRef.current = onPayload;
  });
  React.useEffect(() => {
    if (result?.status !== "ok" || consumedRef.current === result) return;
    consumedRef.current = result;
    React.startTransition(() => {
      onPayloadRef.current(result.payload as T, result);
    });
  }, [result]);
}
