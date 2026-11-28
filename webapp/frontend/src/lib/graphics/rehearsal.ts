// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Gesture rehearsal: a scripted gesture
// played into a module in the native app, so its frame record is a repeatable
// baseline instead of a hand-made one. `make frame-rehearsal` asks the daemon
// to broadcast `dev.frame-rehearsal`; the module on screen that registered for
// it plays its script and reports its progress back to the daemon, where the
// command-line script reads it.
//
// The script sends the same DOM events a hand does (pointer and wheel), one
// input per display frame, dispatched between frames as real input arrives,
// so the module's own handlers, its frame record and its paint run exactly as
// for a user. What it does not exercise is the operating system's input path
// before the page.
//
// Development and speed-log builds only: without the speed log, the event is
// ignored.

import { reportFrameRehearsal } from "@/lib/daemon/client";
import { speedlogEnabled } from "@/lib/chart/perf";
import type { FrameModule } from "./frame-record";

export type FrameRehearsalPlan = Record<string, unknown>;

export type FrameRehearsalRequest = { module: string; runId: string; plan?: FrameRehearsalPlan };

/** A module's script: plays the plan, naming each phase as it starts. */
export type FrameRehearsalScript = (
  plan: FrameRehearsalPlan,
  phase: (name: string) => void,
  signal: AbortSignal,
) => Promise<void>;

/** Returns the script to play, or null when this instance cannot (hidden, not ready). */
type FrameRehearsalProvider = () => FrameRehearsalScript | null;

const providers = new Map<FrameModule, Set<FrameRehearsalProvider>>();
let running: AbortController | null = null;

/** Register a module instance for rehearsals; returns the unregister function. */
export function onFrameRehearsal(module: FrameModule, provider: FrameRehearsalProvider): () => void {
  let set = providers.get(module);
  if (!set) providers.set(module, (set = new Set()));
  set.add(provider);
  return () => {
    set.delete(provider);
  };
}

/** The daemon's `dev.frame-rehearsal` event: the first ready instance plays it. */
export function deliverFrameRehearsal(request: FrameRehearsalRequest): void {
  if (!speedlogEnabled()) return;
  const report = (state: string, extra: Record<string, unknown> = {}) => {
    void reportFrameRehearsal(request.runId, { state, ...extra }).catch(() => undefined);
  };
  if (running) {
    report("failed", { detail: "a rehearsal is already running" });
    return;
  }
  let script: FrameRehearsalScript | null = null;
  for (const provider of providers.get(request.module as FrameModule) ?? []) {
    script = provider();
    if (script) break;
  }
  if (!script) {
    report("failed", { detail: `no ${request.module} on screen` });
    return;
  }
  const controller = new AbortController();
  running = controller;
  report("started");
  void script(request.plan ?? {}, (phase) => report("running", { phase }), controller.signal)
    .then(() => report("done"))
    .catch((error: unknown) => report("failed", { detail: error instanceof Error ? error.message : String(error) }))
    .finally(() => {
      if (running === controller) running = null;
    });
}

// ---------------------------------------------------------------------------
// Playing input

function aborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("rehearsal aborted");
}

/** Resolves between display frames: after the next frame starts, where real input arrives. */
export function betweenFrames(signal: AbortSignal): Promise<void> {
  aborted(signal);
  return new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });
}

export async function frames(count: number, signal: AbortSignal): Promise<void> {
  for (let i = 0; i < count; i += 1) await betweenFrames(signal);
}

/** Wait until `ready()` holds for `quietFrames` frames in a row (at most `timeoutMs`). */
export async function settle(
  ready: () => boolean,
  signal: AbortSignal,
  { quietFrames = 15, timeoutMs = 15_000 } = {},
): Promise<void> {
  const until = performance.now() + timeoutMs;
  let quiet = 0;
  await frames(2, signal);
  while (quiet < quietFrames) {
    if (performance.now() > until) throw new Error("the view did not settle");
    quiet = ready() ? quiet + 1 : 0;
    await betweenFrames(signal);
  }
}

/** A point in an element, in its own CSS px. */
export type LocalPoint = readonly [number, number];

function client(element: Element, [x, y]: LocalPoint): [number, number] {
  const rect = element.getBoundingClientRect();
  return [rect.left + x, rect.top + y];
}

export type PointerOptions = { metaKey?: boolean; ctrlKey?: boolean };

const REHEARSAL_POINTER_ID = 7001;

function pointer(element: Element, type: string, at: LocalPoint, buttons: number, options: PointerOptions): void {
  const [clientX, clientY] = client(element, at);
  element.dispatchEvent(new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    composed: true,
    pointerId: REHEARSAL_POINTER_ID,
    pointerType: "mouse",
    isPrimary: true,
    button: 0,
    buttons,
    clientX,
    clientY,
    metaKey: options.metaKey ?? false,
    ctrlKey: options.ctrlKey ?? false,
  }));
}

/** A drag along `path`: press at the first point, one move per frame (`afterMove` after
 * each), release at the last. */
export async function drag(
  element: Element,
  path: readonly LocalPoint[],
  signal: AbortSignal,
  options: PointerOptions = {},
  afterMove?: () => void,
): Promise<void> {
  if (path.length === 0) return;
  pointer(element, "pointerdown", path[0], 1, options);
  try {
    for (let i = 1; i < path.length; i += 1) {
      await betweenFrames(signal);
      pointer(element, "pointermove", path[i], 1, options);
      afterMove?.();
    }
    await betweenFrames(signal);
  } finally {
    pointer(element, "pointerup", path[path.length - 1], 0, options);
  }
}

/** One wheel event per frame at `at`, `deltaY` CSS px each, while `more()` holds (at most `maxFrames`). */
export async function wheel(
  element: Element,
  at: LocalPoint,
  deltaY: number,
  more: () => boolean,
  signal: AbortSignal,
  maxFrames = 240,
): Promise<void> {
  const [clientX, clientY] = client(element, at);
  for (let i = 0; i < maxFrames && more(); i += 1) {
    await betweenFrames(signal);
    element.dispatchEvent(new WheelEvent("wheel", {
      bubbles: true, cancelable: true, composed: true, deltaMode: 0, deltaY, clientX, clientY,
    }));
  }
}

/** `steps + 1` points on a circular arc around `center`, from `startAngle` turning `sweep` radians. */
export function arcPath(center: LocalPoint, radius: number, startAngle: number, sweep: number, steps: number): LocalPoint[] {
  const path: LocalPoint[] = [];
  for (let i = 0; i <= steps; i += 1) {
    const angle = startAngle + (sweep * i) / steps;
    path.push([center[0] + Math.cos(angle) * radius, center[1] + Math.sin(angle) * radius]);
  }
  return path;
}
