// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Typography panel (Shift+Cmd+D, every build): tracking, word spacing and
// leading per UI face. Only a face moved away from its shipped values (the
// globals.css defaults and per-face baked rules) persists, so changed shipped
// values apply, and Reset returns the face to them.
// Testers export them as CSS (lib/typeface-text.ts typefaceTunesCss).
//
// Every window applies them: the theme provider (main window and every
// pop-out: Settings, chart picker, chart editor) names its face through
// setFace, and a change saved in one window reaches the others through the
// shared local storage (`storage` event, re-read on focus as a fallback).

import { create } from "zustand";

import {
  applyTypefaceTune,
  parseTypefaceTunes,
  serializeTypefaceTunes,
  shippedTuneForFace,
  tuneForFace,
  withFaceTune,
  type TypefaceTune,
  type TypefaceTunes,
} from "@/lib/typeface-text";
import { NO_UI_TEXT_SPACING, readUiTextSpacing, type UiTextSpacing } from "@/lib/chart/canvas-typography";

export const TYPEFACE_TUNE_STORAGE_KEY = "aries.designTuner.typeface";
// The first, Hershey-only panel stored one tune; it becomes Hershey Simplex's.
const LEGACY_HERSHEY_STORAGE_KEY = "aries.designTuner.hersheyText";

function readTunes(): TypefaceTunes {
  try {
    const raw = window.localStorage.getItem(TYPEFACE_TUNE_STORAGE_KEY);
    if (raw !== null) return parseTypefaceTunes(raw);
    const legacy = window.localStorage.getItem(LEGACY_HERSHEY_STORAGE_KEY);
    return parseTypefaceTunes(legacy ? JSON.stringify({ "Hershey Simplex": JSON.parse(legacy) }) : null);
  } catch {
    return parseTypefaceTunes(null);
  }
}

function writeTunes(tunes: TypefaceTunes) {
  try {
    window.localStorage.setItem(TYPEFACE_TUNE_STORAGE_KEY, serializeTypefaceTunes(tunes));
  } catch {
    /* storage is best-effort */
  }
}

/** The values in force on the root: the panel's inline values over any baked
 * per-face rule (getComputedStyle), as canvas and the notes editor need them. */
function rootSpacing(): UiTextSpacing {
  if (typeof document === "undefined") return NO_UI_TEXT_SPACING;
  const computed = getComputedStyle(document.documentElement);
  return readUiTextSpacing((name) => computed.getPropertyValue(name));
}

function sameSpacing(a: UiTextSpacing, b: UiTextSpacing): boolean {
  return a.tracking === b.tracking && a.wordSpacing === b.wordSpacing && a.leading === b.leading;
}

type TypefaceTuneState = {
  tunes: TypefaceTunes;
  /** The UI face whose values are on the root. */
  face: string | null;
  /** The values in force on the root for that face. */
  applied: UiTextSpacing;
  /** Bumps whenever `applied` changes (useTypographyRevision). */
  revision: number;
  /** The theme's UI face changed: put that face's values on the root. */
  setFace: (face: string | null) => void;
  /** Tune the current face. */
  set: (next: TypefaceTune) => void;
};

/** Put `face`'s values on the root and record what is now in force. */
function applyFace(tunes: TypefaceTunes, face: string | null): Partial<TypefaceTuneState> {
  // Custom properties on the root: one style recalc, no React re-render of text.
  if (typeof document !== "undefined") applyTypefaceTune(document.documentElement, tuneForFace(tunes, face), shippedTuneForFace(face));
  const { applied, revision } = useTypefaceTuneStore.getState();
  const next = rootSpacing();
  return sameSpacing(applied, next) ? { tunes, face } : { tunes, face, applied: next, revision: revision + 1 };
}

export const useTypefaceTuneStore = create<TypefaceTuneState>((set, get) => ({
  tunes: typeof window === "undefined" ? parseTypefaceTunes(null) : readTunes(),
  face: null,
  applied: NO_UI_TEXT_SPACING,
  revision: 0,
  setFace: (face) => set(applyFace(get().tunes, face)),
  set: (next) => {
    const { face, tunes } = get();
    if (!face) return;
    const updated = withFaceTune(tunes, face, next);
    writeTunes(updated);
    set(applyFace(updated, face));
  },
}));

/** Another window saved a tune: take it and repaint this window's face. */
function adoptStoredTunes() {
  useTypefaceTuneStore.setState(applyFace(readTunes(), useTypefaceTuneStore.getState().face));
}

if (typeof window !== "undefined") {
  window.addEventListener("storage", (event) => {
    if (event.key === TYPEFACE_TUNE_STORAGE_KEY || event.key === null) adoptStoredTunes();
  });
  window.addEventListener("focus", adoptStoredTunes);
}
