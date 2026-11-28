// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useEffect } from "react";

import { useDesignTunerStore } from "@/stores/design-tuner-store";

/** Shift+Cmd+D (Shift+Ctrl+D off macOS) toggles the in-frame design tuners.
 * Every build listens: release builds have only the Typography panel, the
 * other tuners also require DESIGN_TUNERS_ENABLED. */
export function useDesignTunerShortcut(): void {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.repeat || event.altKey || !event.shiftKey) return;
      if (!(event.metaKey || event.ctrlKey) || event.code !== "KeyD") return;
      event.preventDefault();
      useDesignTunerStore.getState().toggle();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
