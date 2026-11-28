// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The app-wide astrology glyph font: one setting (Chart Style, Application tab)
// that every surface reads. The daemon composes it as a CSS font stack of glyph
// sets per kind, `"<planets set>", "<zodiac set>", "AriesMorinus"`, and emits it
// as the app token `--aries-font-symbols`. Each set face is registered with a
// `unicode-range` limited to its kind's Morinus slots, so a glyph a set lacks
// falls back per character to AriesMorinus.
//
// DOM styles use `SYMBOL_FONT_CSS` (the live variable); canvas surfaces resolve
// the stack with `resolveSymbolFont` and key their caches on the result.
//
// This module has no imports so standalone renderer modules and their tests
// can depend on it.

export const SYMBOL_FONT_TOKEN = "--aries-font-symbols";

/** The bundled Morinus face every glyph stack ends in. */
export const DEFAULT_SYMBOL_FONT = '"AriesMorinus"';

/** DOM `font-family` for astrology glyphs: follows the setting live. */
export const SYMBOL_FONT_CSS = "var(--aries-font-symbols)";

export type GlyphSetKind = "planets" | "zodiac";

/** Morinus slots each glyph-set kind owns. */
export const GLYPH_SET_SLOTS: Readonly<Record<GlyphSetKind, string>> = Object.freeze({
  planets: "ABCDEFGHIJKL6789}",
  zodiac: "abcdefghijklmnopqrstuvwx",
});

/** CSS `unicode-range` of each kind's slots. */
export const GLYPH_SET_UNICODE_RANGES: Readonly<Record<GlyphSetKind, string>> = Object.freeze({
  planets: "U+36-39, U+41-4C, U+7D",
  zodiac: "U+61-78",
});

/** Text covering every slot, so `document.fonts.load` fetches each set face
 * of a stack (the default sample, a space, matches no unicode-range face). */
export const SYMBOL_FONT_SAMPLE_TEXT = GLYPH_SET_SLOTS.planets + GLYPH_SET_SLOTS.zodiac;

export function glyphSetKindOfChar(char: string): GlyphSetKind | null {
  if (char.length !== 1) return null;
  if (GLYPH_SET_SLOTS.planets.includes(char)) return "planets";
  if (GLYPH_SET_SLOTS.zodiac.includes(char)) return "zodiac";
  return null;
}

/** The kind a glyph-set face covers, from its family name: imported sets are
 * `AriesGlyphs_<assetId>_<kind>`, bundled ones `AriesGlyphs <Name> <Kind>`. */
export function glyphSetFamilyKind(family: string): GlyphSetKind | null {
  const match = /^AriesGlyphs[ _].*[ _](planets|zodiac)$/i.exec(family.trim());
  return match ? (match[1].toLowerCase() as GlyphSetKind) : null;
}

/** The family an imported glyph set registers under. */
export function glyphSetAssetFamily(assetId: string, kind: GlyphSetKind): string {
  // Same spelling as webapp/daemon/glyph_set_service.py asset_set_family.
  return `AriesGlyphs_${assetId.replace(/[^A-Za-z0-9]/g, "_")}_${kind}`;
}

/** An imported glyph set's family (registered at runtime from its asset). */
export function isAssetGlyphSetFamily(family: string): boolean {
  return /^AriesGlyphs_.+_(planets|zodiac)$/.test(family.trim());
}

// Imported set faces are registered by the theme provider after the stack
// naming them arrives, so a canvas that waits for its fonts also waits for
// those registrations (bounded, so a missing asset never holds paint).
type FaceWaiter = { promise: Promise<void>; resolve: () => void };
const glyphSetFaceWaiters = new Map<string, FaceWaiter>();

function glyphSetFaceWaiter(family: string): FaceWaiter {
  let waiter = glyphSetFaceWaiters.get(family);
  if (!waiter) {
    let resolve: () => void = () => undefined;
    const promise = new Promise<void>((done) => { resolve = done; });
    waiter = { promise, resolve };
    glyphSetFaceWaiters.set(family, waiter);
  }
  return waiter;
}

/** Marks an imported set face registered (or failed): waiting paint proceeds. */
export function settleGlyphSetFace(family: string): void {
  glyphSetFaceWaiter(family).resolve();
}

/** Resolves once the imported set face is registered, or after `timeoutMs`. */
export function glyphSetFaceSettled(family: string, timeoutMs = 4000): Promise<void> {
  const waiter = glyphSetFaceWaiter(family);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<void>((done) => {
    timer = setTimeout(() => {
      waiter.resolve();
      done();
    }, timeoutMs);
  });
  return Promise.race([waiter.promise, timeout]).finally(() => clearTimeout(timer));
}

function unquote(value: string): string {
  return value.trim().replace(/^(['"])(.*)\1$/, "$2").trim();
}

/** Family names of a CSS font stack, in order, without quotes. */
export function fontStackFamilies(stack: string): string[] {
  const families: string[] = [];
  let current = "";
  let quote: string | null = null;
  for (const char of stack) {
    if (quote) {
      if (char === quote) quote = null;
      current += char;
    } else if (char === "'" || char === '"') {
      quote = char;
      current += char;
    } else if (char === ",") {
      if (current.trim()) families.push(unquote(current));
      current = "";
    } else {
      current += char;
    }
  }
  if (current.trim()) families.push(unquote(current));
  return families;
}

type SymbolFontSource =
  | Readonly<Record<string, string | undefined>>
  | Readonly<{ getPropertyValue(property: string): string }>
  | null
  | undefined;

/** The resolved glyph stack for canvas paint, from theme app tokens or a
 * computed style. Unresolved `var(...)` values fall back to AriesMorinus. */
export function resolveSymbolFont(source: SymbolFontSource): string {
  let raw: string | undefined;
  if (source && typeof (source as { getPropertyValue?: unknown }).getPropertyValue === "function") {
    raw = (source as { getPropertyValue(property: string): string }).getPropertyValue(SYMBOL_FONT_TOKEN);
  } else if (source) {
    raw = (source as Readonly<Record<string, string | undefined>>)[SYMBOL_FONT_TOKEN];
  }
  const value = (raw ?? "").replace(/\s+/g, " ").trim();
  return value && !value.startsWith("var(") ? value : DEFAULT_SYMBOL_FONT;
}
