// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PdfPageFormat } from "@/lib/daemon/client";
import { pictureContext } from "@/lib/graphics/pixels";

/** The Graphic Ephemeris PDF is a landscape ISO page at print resolution.
 * The daemon lays the PNG into the page's printable area, the same fraction
 * of each edge as for portrait pages (`io_service.PDF_PAGE_MARGIN_FRACTION`),
 * so that area keeps the page's sqrt(2):1 shape. */
export const EPHEMERIS_PDF_DPI = 300;
export const EPHEMERIS_PDF_MARGIN_FRACTION = 0.06;
/** Long edge of the landscape page in millimetres. */
const PAGE_LONG_EDGE_MM: Record<PdfPageFormat, number> = { A4: 297, A3: 420 };
/** The plate is laid out near this CSS width so type and lanes read as on
 * screen whatever shape the pane has. */
const REFERENCE_CSS_WIDTH = 1600;

export type EphemerisPdfSize = Readonly<{ w: number; h: number; dpr: number }>;

/** CSS size and whole-number pixel density the plate is painted at for the
 * PDF: the landscape printable area at 300 dpi. A whole device-pixel ratio
 * keeps crisp rules (`crispAt`) on whole device pixels. */
export function ephemerisPdfSize(pageFormat: PdfPageFormat | string | undefined): EphemerisPdfSize {
  const longMm = PAGE_LONG_EDGE_MM[pageFormat === "A3" ? "A3" : "A4"];
  const printableInches = (longMm * (1 - 2 * EPHEMERIS_PDF_MARGIN_FRACTION)) / 25.4;
  const devicePixels = printableInches * EPHEMERIS_PDF_DPI;
  const dpr = Math.max(1, Math.round(devicePixels / REFERENCE_CSS_WIDTH));
  const w = Math.ceil(devicePixels / dpr);
  return { w, h: Math.round(w / Math.SQRT2), dpr };
}

/** Print resolution of a PNG of `pixelWidth` laid across the page's printable width. */
export function ephemerisPdfDpi(pageFormat: PdfPageFormat | string | undefined, pixelWidth: number): number {
  const longMm = PAGE_LONG_EDGE_MM[pageFormat === "A3" ? "A3" : "A4"];
  return pixelWidth / ((longMm * (1 - 2 * EPHEMERIS_PDF_MARGIN_FRACTION)) / 25.4);
}

/** Below this share of the strongest ink a pixel is paper: canvas noise and
 * the faintest anti-aliasing fringe stay white. */
const PAPER_FLOOR = 0.02;
/** Ink curve: faint inks (a pale planet colour, a muted rule) print darker
 * than their linear share, so nothing fades out on paper. */
const INK_GAMMA = 0.7;

/** Black and white for every theme: the plate's own paper (its top-left
 * pixel; the chrome paints paper over the whole canvas first) becomes pure
 * white, and every other pixel becomes grey by how far its colour sits from
 * the paper, the strongest ink on the plate pure black. Dark, light and
 * tinted papers, and colours of equal luminance, all print the same way. */
export function ephemerisPdfInk(data: Uint8ClampedArray): void {
  if (data.length < 4) return;
  const pr = data[0];
  const pg = data[1];
  const pb = data[2];
  const distance = (index: number) => {
    const dr = data[index] - pr;
    const dg = data[index + 1] - pg;
    const db = data[index + 2] - pb;
    return Math.sqrt(dr * dr + dg * dg + db * db);
  };
  let strongest = 0;
  for (let index = 0; index < data.length; index += 4) strongest = Math.max(strongest, distance(index));
  for (let index = 0; index < data.length; index += 4) {
    const share = strongest > 0 ? distance(index) / strongest : 0;
    const value = share <= PAPER_FLOOR ? 255 : Math.round(255 * (1 - share ** INK_GAMMA));
    data[index] = value;
    data[index + 1] = value;
    data[index + 2] = value;
    data[index + 3] = 255;
  }
}

/** The PDF plate in print ink (`ephemerisPdfInk`), in place. */
export function printEphemerisPdfInk(canvas: HTMLCanvasElement): void {
  const ctx = pictureContext(canvas);
  if (!ctx) return;
  const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
  ephemerisPdfInk(image.data);
  ctx.putImageData(image, 0, 0);
}
