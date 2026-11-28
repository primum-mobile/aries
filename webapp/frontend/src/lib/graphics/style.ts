// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Style: theme tokens, the daemon
// palette and semantic colours, resolved once per style revision into a frozen
// object. A camera frame reads the snapshot, never CSS (§4 rule 2).

/** A colour as the compositor blends it: premultiplied sRGB, 0..1. */
export type Rgba = readonly [number, number, number, number];

export type StyleSnapshot<T> = {
  /** The style for `revision`; `resolve` runs only when the revision changes. */
  read(revision: string, resolve: () => T): T;
};

export function createStyleSnapshot<T>(): StyleSnapshot<T> {
  let key: string | null = null;
  let value: T | undefined;
  return {
    read(revision, resolve) {
      if (key !== revision || value === undefined) {
        value = resolve();
        key = revision;
      }
      return value;
    },
  };
}

const colorCache = new Map<string, Rgba>();
let colorProbe: CanvasRenderingContext2D | null | undefined;

/** A CSS colour as the 2D canvas paints it (8-bit sRGB), premultiplied; the
 * GPU layers blend these so their ink matches the Canvas 2D path. */
export function premultipliedColor(css: string, opacity = 1): Rgba {
  let base = colorCache.get(css);
  const hex = !base && /^#[0-9a-f]{6}$/i.test(css) ? Number.parseInt(css.slice(1), 16) : null;
  if (hex != null) {
    // Plain hex (the daemon's sky colours, possibly new every frame): no probe.
    base = Object.freeze([((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255, 1] as const);
    if (colorCache.size > 1024) colorCache.clear();
    colorCache.set(css, base);
  }
  if (!base) {
    if (colorProbe === undefined) {
      const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
      if (canvas) canvas.width = canvas.height = 1;
      colorProbe = canvas?.getContext("2d", { willReadFrequently: true }) ?? null;
    }
    let rgba: [number, number, number, number] = [0, 0, 0, 1];
    if (colorProbe) {
      colorProbe.clearRect(0, 0, 1, 1);
      colorProbe.fillStyle = "#000";
      colorProbe.fillStyle = css;
      colorProbe.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = colorProbe.getImageData(0, 0, 1, 1).data;
      rgba = [(r / 255) * (a / 255), (g / 255) * (a / 255), (b / 255) * (a / 255), a / 255];
    }
    if (colorCache.size > 1024) colorCache.clear();
    base = Object.freeze(rgba);
    colorCache.set(css, base);
  }
  if (opacity >= 1) return base;
  const k = Math.max(0, opacity);
  return [base[0] * k, base[1] * k, base[2] * k, base[3] * k];
}

/** A CSS colour as 8-bit sRGB (unpremultiplied), or null when unparseable. */
export function cssColorRgb(css: string): [number, number, number] | null {
  const [r, g, b, a] = premultipliedColor(css);
  if (a <= 0) return null;
  return [Math.round((r / a) * 255), Math.round((g / a) * 255), Math.round((b / a) * 255)];
}
