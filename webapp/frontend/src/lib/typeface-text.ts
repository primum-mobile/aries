// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Per-typeface text setting: tracking, word spacing and leading of running
// text, held per UI face. The daemon names the face in `--aries-font-ui`; its
// lead family is the face (whatever the Typeface menu offers, now or later).
// globals.css applies the three `--aries-font-face-*` values to the body and
// the text utilities; the shipped values there are neutral (no extra tracking
// or word spacing, leading x 1), so a face renders as before until tuned. The
// root carries `data-ui-face="<slug>"`, so a baked per-face value is a
// `:root[data-ui-face="<slug>"]` rule. The Typeface dev panel writes the
// current face's moved values inline on the root.

export type TypefaceTune = Readonly<{
  /** Letter spacing, em. */
  tracking: number;
  /** Extra space between words, em. */
  wordSpacing: number;
  /** Line-height factor on running text (1 = the shipped leading). */
  leading: number;
}>;

/** Moved values per face family; absent faces and keys are shipped. */
export type TypefaceTunes = Readonly<Record<string, TypefaceTune>>;

/** Neutral values; mirror the :root defaults in globals.css. */
export const TYPEFACE_TUNE_DEFAULT: TypefaceTune = Object.freeze({ tracking: 0, wordSpacing: 0, leading: 1 });

/**
 * Baked values per face: what the face ships with and what Reset returns to.
 * Each mirrors its `:root[data-ui-face="<slug>"]` rule in globals.css
 * (scripts/typeface-tune.test.mjs holds the two together).
 */
export const TYPEFACE_BAKED: TypefaceTunes = Object.freeze({
  "Hershey Simplex": Object.freeze({ tracking: 0, wordSpacing: -0.14, leading: 0.9 }),
  "system-ui": Object.freeze({ tracking: 0.005, wordSpacing: -0.05, leading: 1 }),
  "Kosugi Aries": Object.freeze({ tracking: 0.09, wordSpacing: 0.15, leading: 1 }),
});

/** A face's shipped values: its baked ones, else the neutral ones. */
export function shippedTuneForFace(family: string | null): TypefaceTune {
  return (family && TYPEFACE_BAKED[family]) || TYPEFACE_TUNE_DEFAULT;
}

export const TYPEFACE_TUNE_PROPERTIES: Readonly<Record<keyof TypefaceTune, string>> = {
  tracking: "--aries-font-face-tracking",
  wordSpacing: "--aries-font-face-word-spacing",
  leading: "--aries-font-face-leading",
};

const UNITS: Readonly<Record<keyof TypefaceTune, string>> = { tracking: "em", wordSpacing: "em", leading: "" };
const KEYS = Object.keys(TYPEFACE_TUNE_DEFAULT) as (keyof TypefaceTune)[];

/** The UI face: the lead family of the `--aries-font-ui` stack. */
export function uiFaceFamily(stack: string | null | undefined): string | null {
  const first = (stack ?? "").split(",")[0]?.trim().replace(/^['"]|['"]$/g, "").trim() ?? "";
  return first || null;
}

/** Root `data-ui-face` value for a face family: lower-case, dash-separated. */
export function uiFaceSlug(family: string | null | undefined): string | null {
  const slug = (family ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return slug || null;
}

/** A face's tune: its stored values, else its shipped ones. */
export function tuneForFace(tunes: TypefaceTunes, family: string | null): TypefaceTune {
  return (family && tunes[family]) || shippedTuneForFace(family);
}

/** Inline root properties for a tune: only values moved from the face's shipped ones. */
export function typefaceInlineProperties(tune: TypefaceTune, shipped: TypefaceTune = TYPEFACE_TUNE_DEFAULT): Record<string, string> {
  const properties: Record<string, string> = {};
  for (const key of KEYS) {
    if (tune[key] !== shipped[key]) properties[TYPEFACE_TUNE_PROPERTIES[key]] = `${tune[key]}${UNITS[key]}`;
  }
  return properties;
}

/** Write a tune onto the root; the face's shipped values leave its CSS rule in charge. */
export function applyTypefaceTune(root: HTMLElement, tune: TypefaceTune, shipped: TypefaceTune = TYPEFACE_TUNE_DEFAULT): void {
  const inline = typefaceInlineProperties(tune, shipped);
  for (const property of Object.values(TYPEFACE_TUNE_PROPERTIES)) {
    if (property in inline) root.style.setProperty(property, inline[property]);
    else root.style.removeProperty(property);
  }
}

/** A stored entry: finite numbers over the neutral values; null when it equals the face's shipped values. */
function parseTune(value: unknown, family: string): TypefaceTune | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  const shipped = shippedTuneForFace(family);
  const tune: Record<string, number> = { ...TYPEFACE_TUNE_DEFAULT };
  for (const key of KEYS) {
    const entry = source[key];
    if (typeof entry === "number" && Number.isFinite(entry)) tune[key] = entry;
  }
  return KEYS.some((key) => tune[key] !== shipped[key]) ? (Object.freeze(tune) as TypefaceTune) : null;
}

/** Stored tunes: per face, finite numbers away from the face's shipped values; anything else is shipped. */
export function parseTypefaceTunes(raw: string | null): TypefaceTunes {
  let parsed: unknown = null;
  try {
    parsed = raw ? JSON.parse(raw) : null;
  } catch {
    parsed = null;
  }
  const tunes: Record<string, TypefaceTune> = {};
  if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
    for (const [family, value] of Object.entries(parsed as Record<string, unknown>)) {
      const tune = parseTune(value, family);
      if (tune && family.trim()) tunes[family] = tune;
    }
  }
  return Object.freeze(tunes);
}

/** A face's tune replaced; a face back at the shipped values is dropped. */
export function withFaceTune(tunes: TypefaceTunes, family: string, tune: TypefaceTune): TypefaceTunes {
  const next: Record<string, TypefaceTune> = { ...tunes };
  const moved = parseTune(tune, family);
  if (moved) next[family] = moved;
  else delete next[family];
  return Object.freeze(next);
}

/** Serialized moved values only, so changed shipped values still apply. */
export function serializeTypefaceTunes(tunes: TypefaceTunes): string {
  return JSON.stringify(
    Object.fromEntries(
      Object.entries(tunes).map(([family, tune]) => [
        family,
        Object.fromEntries(KEYS.filter((key) => tune[key] !== TYPEFACE_TUNE_DEFAULT[key]).map((key) => [key, tune[key]])),
      ]),
    ),
  );
}

/**
 * The export testers send back: one `:root[data-ui-face]` rule per tuned face
 * (and the current face), ready to paste into globals.css as baked values.
 */
export function typefaceTunesCss(
  tunes: TypefaceTunes,
  currentFace: string | null,
  header: string,
  stamp: string,
): string {
  const faces = Object.keys(tunes);
  if (currentFace && !faces.includes(currentFace)) faces.push(currentFace);
  const lines = [`/* ${header.replace(/\*\//g, "")} */`, `/* ${stamp} */`];
  for (const family of faces) {
    const slug = uiFaceSlug(family);
    if (!slug) continue;
    const tune = tuneForFace(tunes, family);
    lines.push("", `/* ${family.replace(/\*\//g, "")} */`, `:root[data-ui-face="${slug}"] {`);
    for (const key of KEYS) lines.push(`  ${TYPEFACE_TUNE_PROPERTIES[key]}: ${tune[key]}${UNITS[key]};`);
    lines.push("}");
  }
  return `${lines.join("\n")}\n`;
}
