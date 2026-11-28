// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ChartDashboard } from "./types";
import type { DashboardLayout, DashRect } from "./dashboard-layout";

/**
 * Which retained chart canvases a paint must redraw. Pure decisions, so a
 * time step repaints only what moved (scripts/retained-paint-plan.test.mjs).
 */
export type LayerDirty = { fill: boolean; geometry: boolean; dynamic: boolean; outerLabel: boolean };

/**
 * Layers a daemon snapshot invalidates. The fill canvas (background material,
 * concentric fields, Sun-directed gradients) is never dirtied by the snapshot
 * mode: its own input signature decides (`fillLayerDirty`).
 */
export function snapshotDirtyLayers(input: {
  plan: { geometry?: boolean; dynamic?: boolean; outerLabel?: boolean } | null | undefined;
  mode: string | null | undefined;
  traditional: boolean;
}): LayerDirty {
  const { plan, mode, traditional } = input;
  if (plan) {
    return {
      fill: false,
      geometry: Boolean(plan.geometry),
      dynamic: Boolean(plan.dynamic) || traditional,
      outerLabel: Boolean(plan.outerLabel),
    };
  }
  if (mode === "step_fast") return { fill: false, geometry: true, dynamic: true, outerLabel: true };
  return { fill: false, geometry: true, dynamic: true, outerLabel: mode === "full" };
}

/**
 * The Sun direction a Sun-directed fill reads (draw-chart
 * `wheelFillSunAngleDegrees`: the Sun's drawing angle against the drawing
 * Ascendant). Callers use it only while a fill paint follows the Sun
 * (`wheelFillUsesSolarDirection`), else the solar key is null.
 */
export function solarFillKey(sunAngle: number, ascendant: number): string {
  return `${sunAngle}|${ascendant}`;
}

/**
 * The fill repaints when forced (resize, style, tuner), when its signature
 * changed, or while it follows the Sun, when the Sun direction changed. This
 * is the decision chart-canvas `render()` makes inline. Turning a
 * Sun-directed paint off changes the style revision, part of the signature.
 */
export function fillLayerDirty(
  forced: boolean,
  painted: { fill: string | null; solar: string | null },
  next: { fill: string; solar: string | null },
): boolean {
  return forced || painted.fill !== next.fill || (next.solar != null && painted.solar !== next.solar);
}

/**
 * Whether the outer-label layer has anything to paint (draw-chart
 * `drawSnapshotLayer`, layer "outer-label"): Classic / Hamburg bi-wheels
 * return before painting it; otherwise it paints outer-ring items or fixed
 * stars while an outer ring shows, and Surveil marks.
 */
export function outerLabelHasContent(input: {
  biwheelStyleActive: boolean;
  comparison: boolean;
  outerRingMode: string | null | undefined;
  surveilMarks: number;
}): boolean {
  if (input.biwheelStyleActive) return false;
  return input.comparison || (input.outerRingMode ?? "none") !== "none" || input.surveilMarks > 0;
}

/**
 * An empty layer whose canvas is already clear needs no clear, setup or
 * paint. It is skipped only when the hit regions are rebuilt anyway in this
 * paint (geometry or dynamic dirty) or were built for this very snapshot.
 */
export function outerLabelPaintNeeded(input: {
  requested: boolean;
  hasContent: boolean;
  paintedContent: boolean;
  sameChart: boolean;
  geometry: boolean;
  dynamic: boolean;
}): boolean {
  if (!input.requested) return false;
  if (input.hasContent || input.paintedContent) return true;
  return !(input.sameChart || input.geometry || input.dynamic);
}

// ---------------------------------------------------------------------------
// Dashboard modules
// ---------------------------------------------------------------------------

export type DashModule = "grid" | "scale" | "moon";
export const DASH_MODULES: readonly DashModule[] = ["grid", "scale", "moon"];

export type DashboardPaintKeys = {
  /** Compared by identity: style, theme, translator, fonts, backing size and transform. */
  env: readonly unknown[];
  /** Layout and every dashboard field outside the module data. */
  global: string;
  /** One content key per module the layout shows. */
  modules: Partial<Record<DashModule, string>>;
};

/** Content keys: what each painter reads (dashboard-paint `paintDashboard`). */
export function dashboardPaintKeys(
  dashboard: ChartDashboard,
  layout: DashboardLayout,
  obstaclesKey: string,
  env: readonly unknown[],
): DashboardPaintKeys {
  const { bodies, grid, cross, declination, moon, ...rest } = dashboard;
  const bodiesKey = JSON.stringify(bodies ?? null);
  const modules: Partial<Record<DashModule, string>> = {};
  if (layout.grid) modules.grid = `${bodiesKey}|${JSON.stringify(grid ?? null)}`;
  else if (layout.cross) modules.grid = `${bodiesKey}|${JSON.stringify(cross ?? null)}`;
  if (layout.scale) modules.scale = `${bodiesKey}|${JSON.stringify(declination ?? null)}`;
  // The Moon text runs up to the nearest painted object (obstacles).
  if (layout.moon) modules.moon = `${bodiesKey}|${JSON.stringify(moon ?? null)}|${obstaclesKey}`;
  return { env, global: `${JSON.stringify(rest)}|${JSON.stringify(layout)}`, modules };
}

export type DashboardRepaint =
  | { kind: "none" }
  | { kind: "full" }
  | { kind: "modules"; modules: DashModule[] };

export function dashboardRepaintPlan(prev: DashboardPaintKeys | null, next: DashboardPaintKeys): DashboardRepaint {
  if (!prev || prev.global !== next.global || prev.env.length !== next.env.length
    || prev.env.some((value, index) => value !== next.env[index])) {
    return { kind: "full" };
  }
  const changed: DashModule[] = [];
  for (const id of DASH_MODULES) {
    const a = prev.modules[id];
    const b = next.modules[id];
    if ((a == null) !== (b == null)) return { kind: "full" };
    if (a !== b) changed.push(id);
  }
  return changed.length ? { kind: "modules", modules: changed } : { kind: "none" };
}

/** A CSS-pixel rect as whole device pixels (outward) under a scale + translate transform. */
export type DeviceRect = { x0: number; y0: number; x1: number; y1: number };

export function deviceRect(
  rect: DashRect,
  m: { a: number; d: number; e: number; f: number },
  bounds: { width: number; height: number },
): DeviceRect {
  const xa = m.a * rect.x + m.e;
  const xb = m.a * (rect.x + rect.w) + m.e;
  const ya = m.d * rect.y + m.f;
  const yb = m.d * (rect.y + rect.h) + m.f;
  return {
    x0: Math.max(0, Math.floor(Math.min(xa, xb))),
    y0: Math.max(0, Math.floor(Math.min(ya, yb))),
    x1: Math.min(bounds.width, Math.ceil(Math.max(xa, xb))),
    y1: Math.min(bounds.height, Math.ceil(Math.max(ya, yb))),
  };
}

export function unionRect(a: DashRect, b: DashRect): DashRect {
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
}

const overlaps = (a: DeviceRect, b: DeviceRect) =>
  a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;

/**
 * Device regions for a module-only repaint, or null when it would not equal
 * a full repaint: every changed module clears and repaints the union of its
 * previous and next ink extents, which must not touch any other module's
 * ink (previous or next) nor another changed module's region.
 */
export function moduleRepaintRegions(
  modules: readonly DashModule[],
  prev: Partial<Record<DashModule, DashRect>>,
  next: Partial<Record<DashModule, DashRect>>,
  toDevice: (rect: DashRect) => DeviceRect,
): Array<{ id: DashModule; region: DeviceRect }> | null {
  const regions: Array<{ id: DashModule; region: DeviceRect }> = [];
  for (const id of modules) {
    const a = prev[id];
    const b = next[id];
    if (!a || !b) return null;
    regions.push({ id, region: toDevice(unionRect(a, b)) });
  }
  for (const { id, region } of regions) {
    for (const other of DASH_MODULES) {
      if (other === id) continue;
      for (const ink of [prev[other], next[other]]) {
        if (ink && overlaps(region, toDevice(ink))) return null;
      }
    }
  }
  return regions;
}
