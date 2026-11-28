// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Pictures as pixels: the few
// raw 2D-canvas operations a module needs to make or read a picture, never to
// draw geometry. Geometry goes through a scene layer or the overlay.

/** A transparent RGBA image of `canvas`'s size, to fill and hand to
 * putPixels; null when the canvas has no 2D context. */
export function blankPixels(canvas: HTMLCanvasElement | OffscreenCanvas): ImageData | null {
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  return ctx?.createImageData(canvas.width, canvas.height) ?? null;
}

/** Write `image` into `canvas`, sized to it. */
export function putPixels(canvas: HTMLCanvasElement | OffscreenCanvas, image: ImageData) {
  if (canvas.width !== image.width) canvas.width = image.width;
  if (canvas.height !== image.height) canvas.height = image.height;
  (canvas.getContext("2d") as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null)?.putImageData(image, 0, 0);
}

/** Copy `source` onto `canvas` at its own size. */
export function copyPixels(canvas: HTMLCanvasElement, source: CanvasImageSource & { width: number; height: number }): boolean {
  if (canvas.width !== source.width) canvas.width = source.width;
  if (canvas.height !== source.height) canvas.height = source.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return false;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(source, 0, 0);
  return true;
}

/** The RGBA pixels of `canvas` (or a part of it). */
export function readPixels(
  canvas: HTMLCanvasElement | OffscreenCanvas, x = 0, y = 0, width = canvas.width, height = canvas.height,
): Uint8ClampedArray | null {
  const ctx = canvas.getContext("2d", { willReadFrequently: true }) as CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  return ctx?.getImageData(x, y, width, height).data ?? null;
}

/** A 2D context for composing a picture offscreen (a layer at an opacity, export). */
export function pictureContext(canvas: HTMLCanvasElement | OffscreenCanvas): CanvasRenderingContext2D | null {
  return canvas.getContext("2d") as CanvasRenderingContext2D | null;
}
