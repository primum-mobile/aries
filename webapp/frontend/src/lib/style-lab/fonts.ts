// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import {
  daemonBaseUrl,
  daemonFetch,
  type GlyphSetEntry,
  type GlyphSetKind,
  type ThemeState,
} from "@/lib/daemon/client";
import { fontStackFamilies, settleGlyphSetFace } from "@/lib/chart/symbol-font";

export type StyleLabFontAsset = {
  id: string;
  family: string;
  cssFamily?: string;
  subfamily?: string;
  role?: "text" | "symbols";
  // Symbol fonts: the glyph-set kinds the font draws (style_font_service).
  glyphKinds?: GlyphSetKind[];
  axes?: Array<{
    tag: string;
    minimum: number;
    maximum: number;
    default: number;
    name?: string;
  }>;
};

export const STYLE_FONT_ASSETS_READY_EVENT = "aries-style-font-assets-ready";

const loadedFontAssets = new Map<string, Promise<string>>();
// Registered faces by CSS family, so embedded surfaces on another origin (the
// Astrocart map iframe) can receive the same font bytes the app renders with.
const loadedFontBlobs = new Map<string, Blob>();

// Glyph-set faces carry their kind's unicode-range; other uploads cover all.
const loadedFontRanges = new Map<string, string>();

export function styleLabFontBlob(cssFamily: string): Blob | undefined {
  return loadedFontBlobs.get(cssFamily);
}

export function styleLabFontUnicodeRange(cssFamily: string): string | undefined {
  return loadedFontRanges.get(cssFamily);
}

async function checked(response: Response): Promise<Response> {
  if (response.ok) return response;
  throw new Error((await response.text()).trim() || `Font request failed (${response.status})`);
}

export async function uploadStyleLabFont(
  file: File,
  options: { role: "text" | "symbols"; licenseNote: string },
): Promise<StyleLabFontAsset> {
  const query = new URLSearchParams({
    fileName: file.name,
    role: options.role,
    licenseNote: options.licenseNote,
  });
  const response = await checked(await daemonFetch(
    `${daemonBaseUrl()}/api/style-lab/fonts?${query.toString()}`,
    {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/octet-stream" },
      body: file,
    },
  ));
  return (await response.json()) as StyleLabFontAsset;
}

export async function listStyleLabFonts(signal?: AbortSignal): Promise<StyleLabFontAsset[]> {
  const response = await checked(await daemonFetch(
    `${daemonBaseUrl()}/api/style-lab/fonts`,
    { cache: "no-store", signal },
  ));
  const payload = (await response.json()) as { assets?: StyleLabFontAsset[] };
  return payload.assets ?? [];
}

export async function loadStyleLabFontFace(
  asset: StyleLabFontAsset,
  signal?: AbortSignal,
): Promise<string> {
  const existing = loadedFontAssets.get(asset.id);
  if (existing) return existing;
  const pending = (async () => {
  const response = await checked(await daemonFetch(
    `${daemonBaseUrl()}/api/style-lab/fonts/${encodeURIComponent(asset.id)}/file`,
    { cache: "no-store", signal },
  ));
  const blob = await response.blob();
  const url = URL.createObjectURL(blob);
  try {
    const cssFamily = assetCssFamily(asset);
    const face = new FontFace(cssFamily, `url(${JSON.stringify(url)})`);
    await face.load();
    document.fonts.add(face);
    loadedFontBlobs.set(cssFamily, blob);
    return JSON.stringify(cssFamily);
  } finally {
    URL.revokeObjectURL(url);
  }
  })();
  loadedFontAssets.set(asset.id, pending);
  try {
    return await pending;
  } catch (error) {
    loadedFontAssets.delete(asset.id);
    throw error;
  }
}

function assetCssFamily(asset: StyleLabFontAsset): string {
  return asset.cssFamily || `AriesFont_${asset.id.replace(/[^a-z0-9_]/gi, "_")}`;
}

/** Every family the theme's font tokens and authored font references name. */
export function themeFontFamilies(theme: ThemeState): Set<string> {
  const families = new Set<string>();
  const addStack = (stack: unknown) => {
    if (typeof stack !== "string") return;
    for (const family of fontStackFamilies(stack)) families.add(family);
  };
  for (const tokens of [
    theme.appTokens, theme.chartPalette,
    theme.profileOverrides?.appTokens, theme.profileOverrides?.chartPalette,
  ]) {
    for (const [name, value] of Object.entries(tokens ?? {})) {
      if (name.includes("font")) addStack(value);
    }
  }
  for (const value of Object.values(theme.profileOverrides?.wheelAuthoring ?? {})) {
    if (value && typeof value === "object" && "cssFamily" in value) addStack(value.cssFamily);
  }
  return families;
}

/** Loads the uploaded Style Lab faces among `families` that are not loaded
 * yet; true when a face was added. Lists assets only when one is missing. */
export async function loadStyleLabFontFamilies(
  families: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<boolean> {
  const missing = [...families].filter(
    (family) => family.startsWith("AriesFont_") && !loadedFontBlobs.has(family),
  );
  if (missing.length === 0) return false;
  const wanted = new Set(missing);
  const assets = (await listStyleLabFonts(signal)).filter((asset) => wanted.has(assetCssFamily(asset)));
  await Promise.all(assets.map((asset) => loadStyleLabFontFace(asset, signal)));
  return assets.length > 0;
}

const fontAssetBytes = new Map<string, Promise<ArrayBuffer>>();
const loadedGlyphSetFaces = new Map<string, Promise<void>>();

// Shared by every caller, so never cancelled by one caller's signal.
function styleLabFontBytes(assetId: string): Promise<ArrayBuffer> {
  let pending = fontAssetBytes.get(assetId);
  if (!pending) {
    pending = (async () => {
      const response = await checked(await daemonFetch(
        `${daemonBaseUrl()}/api/style-lab/fonts/${encodeURIComponent(assetId)}/file`,
        { cache: "no-store" },
      ));
      return response.arrayBuffer();
    })();
    pending.catch(() => fontAssetBytes.delete(assetId));
    fontAssetBytes.set(assetId, pending);
  }
  return pending;
}

/** Registers an imported glyph set under its family, limited to its kind's
 * slots, so missing glyphs fall back per character along the stack. */
export async function loadGlyphSetFace(
  set: Readonly<{ family: string; unicodeRange: string; assetId: string }>,
): Promise<boolean> {
  const key = `${set.assetId}\u0000${set.family}\u0000${set.unicodeRange}`;
  const existing = loadedGlyphSetFaces.get(key);
  if (existing) {
    await existing;
    return false;
  }
  const pending = (async () => {
    try {
      const data = await styleLabFontBytes(set.assetId);
      const face = new FontFace(set.family, data, { unicodeRange: set.unicodeRange });
      await face.load();
      document.fonts.add(face);
      loadedFontBlobs.set(set.family, new Blob([data]));
      loadedFontRanges.set(set.family, set.unicodeRange);
    } finally {
      // Canvas paint waiting on this face proceeds either way; a failed set
      // falls back per character to AriesMorinus.
      settleGlyphSetFace(set.family);
    }
  })();
  loadedGlyphSetFaces.set(key, pending);
  try {
    await pending;
    return true;
  } catch (error) {
    loadedGlyphSetFaces.delete(key);
    throw error;
  }
}

/** Imported glyph sets the active font stacks name. */
export function namedAssetGlyphSets(
  available: readonly GlyphSetEntry[] | undefined,
  families: ReadonlySet<string>,
): Array<{ family: string; unicodeRange: string; assetId: string }> {
  const sets: Array<{ family: string; unicodeRange: string; assetId: string }> = [];
  for (const entry of available ?? []) {
    if (entry.source.kind !== "asset" || !entry.family || !families.has(entry.family)) continue;
    sets.push({ family: entry.family, unicodeRange: entry.unicodeRange, assetId: entry.source.assetId });
  }
  return sets;
}

/** Loads only the uploaded faces and glyph sets the theme names; true when an
 * uploaded text face was added (callers then repaint canvas surfaces once).
 * Canvas paint waits for glyph-set faces itself (`glyphSetFaceSettled`). */
export async function loadThemeFontAssets(theme: ThemeState, signal?: AbortSignal): Promise<boolean> {
  const families = themeFontFamilies(theme);
  const [textAdded] = await Promise.all([
    loadStyleLabFontFamilies(families, signal),
    ...namedAssetGlyphSets(theme.glyphSets?.available, families)
      .map((set) => loadGlyphSetFace(set)),
  ]);
  return textAdded;
}

export async function loadStoredStyleLabFonts(signal?: AbortSignal): Promise<void> {
  const assets = await listStyleLabFonts(signal);
  await Promise.all(assets.map((asset) => loadStyleLabFontFace(asset, signal)));
}
