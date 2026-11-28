// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The plate's point crosshair: a double-click on a snapped plot point
// (station, lunation disc, natal crossing, contact) marks its moment and its
// height with a thin dotted vertical and horizontal across the plot, so the
// eye can follow when other curves come back to that degree. View state only;
// stored as jd and value so it moves with pan and zoom.

import type { EphemerisCamera } from "./ephemeris-camera";
import { drawUiText, measureUiText } from "./canvas-typography";
import { mapEphemerisY, PlateRules, valueAtEphemerisY, type EphemerisDisplayMode, type EphemerisGeometry } from "./ephemeris-geometry";
import type { EphemerisRenderStyle } from "./ephemeris-render-style";
import type { EphemerisSurface } from "./ephemeris-scene";

export type EphemerisCrosshair = Readonly<{
  jd: number;
  /** The plotted value at the point (declination, or longitude in [0, modulus)). */
  value: number;
  mode: EphemerisDisplayMode;
  modulus: number;
  /** What the point is, in glyphs, and its degree (ephemerisCrosshairLabel). */
  label?: readonly EphemerisCrosshairLabelPart[];
}>;

export type EphemerisCrosshairLabelPart = Readonly<{ text: string; font: "morinus" | "text" }>;

/** The label's look on the dev panel (ephemeris-events-tuner). */
export type EphemerisCrosshairLabelTune = Readonly<{
  crosshairLabelPx: number;
  /** Percent. */
  crosshairLabelOpacity: number;
  /** At the plot's right end, else its left. */
  crosshairLabelRight: boolean;
}>;

/** The point's hover info as one short label: its glyphs (planet, station
 * letter, aspect and natal point) and its degree, no date and no words. */
export function ephemerisCrosshairLabel(info: Readonly<{
  planetGlyph?: string;
  stationCode?: string;
  contact?: Readonly<{ aspectGlyph: string; point: readonly Readonly<{ text: string; font: "morinus" | "text" }>[] }>;
  declination: boolean;
  declSign?: string;
  degree: number;
  minute: number;
  sign: string;
}>): EphemerisCrosshairLabelPart[] {
  const parts: EphemerisCrosshairLabelPart[] = [];
  if (info.planetGlyph) parts.push({ text: info.planetGlyph, font: "morinus" });
  const code = info.stationCode?.toUpperCase();
  if (code === "SR" || code === "SD") parts.push({ text: code.slice(1), font: "text" });
  if (info.contact) {
    parts.push({ text: info.contact.aspectGlyph, font: "morinus" });
    for (const part of info.contact.point) parts.push({ text: part.text, font: part.font });
  }
  const degree = `${info.declination ? info.declSign ?? "" : ""}${info.degree}°${String(info.minute).padStart(2, "0")}′`;
  parts.push({ text: ` ${degree}`, font: "text" });
  if (!info.declination && info.sign) parts.push({ text: info.sign, font: "morinus" });
  return parts;
}

export const EPHEMERIS_CROSSHAIR_WIDTH = 0.75;
export const EPHEMERIS_CROSSHAIR_DASH: readonly number[] = [1, 2.5];

/** The crosshair through a snapped hit at plot-canvas y. */
export function ephemerisCrosshairAt(
  geo: EphemerisGeometry,
  mode: EphemerisDisplayMode,
  hit: Readonly<{ jd: number; y: number }>,
): EphemerisCrosshair {
  return { jd: hit.jd, value: valueAtEphemerisY(geo, mode, hit.y), mode, modulus: geo.modulus };
}

/** Paint it inside the plot clip; skipped once the mode or modulus it was set in changed. */
export function paintEphemerisCrosshair(
  surface: EphemerisSurface,
  geo: EphemerisGeometry,
  camera: EphemerisCamera,
  mode: EphemerisDisplayMode,
  style: EphemerisRenderStyle,
  crosshair: EphemerisCrosshair | null | undefined,
  labelTune?: EphemerisCrosshairLabelTune,
): void {
  if (!crosshair || crosshair.mode !== mode || crosshair.modulus !== geo.modulus) return;
  if (geo.plotWidth <= 0 || geo.plotHeight <= 0) return;
  const x = geo.xOrig + ((crosshair.jd - camera.startJd) / camera.spanDays) * geo.plotWidth;
  const y = mapEphemerisY(geo, mode, crosshair.value);
  const { ctx, dpr } = surface;
  ctx.save();
  ctx.beginPath();
  ctx.rect(geo.xOrig, geo.yTop, geo.plotRight - geo.xOrig, geo.yBottom - geo.yTop);
  ctx.clip();
  const rules = new PlateRules(ctx, style.colors.outOfBounds, dpr);
  const dash = [...EPHEMERIS_CROSSHAIR_DASH];
  if (x >= geo.xOrig && x <= geo.plotRight) rules.vertical(x, geo.yTop, geo.yBottom, EPHEMERIS_CROSSHAIR_WIDTH, dash);
  rules.horizontal(geo.xOrig, geo.plotRight, y, EPHEMERIS_CROSSHAIR_WIDTH, dash);
  // One small label on the line, just inside the plot's end, above the line,
  // in the same colour, subdued, with a faint plate-colour halo.
  if (crosshair.label?.length && labelTune && labelTune.crosshairLabelPx > 0) {
    const size = labelTune.crosshairLabelPx;
    const fonts = { morinus: `normal 400 ${size * 1.1}px ${style.typography.fontSymbols}`, text: `normal 400 ${size}px ${style.typography.fontUi}` };
    const spacing = style.typography.uiSpacing;
    const spacingOf = (part: { font: string }) => (part.font === "text" ? spacing : undefined);
    const sizeOf = (part: { font: string }) => (part.font === "text" ? size : size * 1.1);
    const widths = crosshair.label.map((part) => { ctx.font = fonts[part.font]; return measureUiText(ctx, part.text, sizeOf(part), spacingOf(part)); });
    const total = widths.reduce((a, b) => a + b, 0);
    const inset = size * 0.5;
    let x0 = labelTune.crosshairLabelRight ? geo.plotRight - inset - total : geo.xOrig + inset;
    const ly = Math.max(geo.yTop + size, y - size * 0.35);
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.lineJoin = "round";
    crosshair.label.forEach((part, i) => {
      ctx.font = fonts[part.font];
      ctx.globalAlpha = 0.6;
      ctx.lineWidth = 3;
      ctx.strokeStyle = style.colors.paper;
      drawUiText(ctx, "stroke", part.text, x0, ly, sizeOf(part), spacingOf(part));
      ctx.globalAlpha = Math.max(0, Math.min(1, labelTune.crosshairLabelOpacity / 100));
      ctx.fillStyle = style.colors.outOfBounds;
      drawUiText(ctx, "fill", part.text, x0, ly, sizeOf(part), spacingOf(part));
      x0 += widths[i];
    });
    ctx.globalAlpha = 1;
  }
  ctx.restore();
}
