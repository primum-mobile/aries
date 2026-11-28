// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The frame scheduler, after
// Perfetto's raf_scheduler: input handlers write the latest camera or intent
// into refs and ask for a frame; the scheduler paints at most once per display
// frame, reading whatever is latest then. Many requests merge into one; a
// paint never goes through React state.

export type FrameScheduler = {
  /** Paint on the next display frame (merged with any pending request). */
  request(): void;
  cancel(): void;
};

export function createFrameScheduler(paint: (time: number) => void): FrameScheduler {
  let handle: number | null = null;
  const run = (time: number) => {
    handle = null;
    paint(time);
  };
  return {
    request() {
      if (handle == null) handle = requestAnimationFrame(run);
    },
    cancel() {
      if (handle != null) cancelAnimationFrame(handle);
      handle = null;
    },
  };
}
