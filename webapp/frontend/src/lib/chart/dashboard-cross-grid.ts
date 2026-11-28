// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Biwheel aspect grid (decisions 2026-11-26): a square cross grid with the
 * inner chart's bodies down the left and the outer chart's same bodies
 * across the top, each axis captioned with its chart's name. Cells are the
 * daemon's `dashboard.cross.cells` (the wheel's own between-ring aspects);
 * line language, glyph and orb sizes follow the triangle grid
 * (`dashboard-paint.ts`). Placement and size come from the layout
 * (`dashboard-layout.ts`, "wheel first"). Picked mockup: design-lab task
 * synastry-grid, round 02 "Fit".
 */
import type { ChartHitRegion } from "./draw-chart";
import { aspectGridBodies } from "./dashboard-canvas";
import type { DashboardLayout, DashRect } from "./dashboard-layout";
import { bodyColor, deviceLineWidth, orbWithPhaseMetrics, paintParallelMark, snapLine, type DashboardPaint } from "./dashboard-paint";
import { SE_TRUE_NODE } from "./glyphs";
import type { ChartDashboard, ChartDashboardBody } from "./types";

/** Inner (rows) and outer (columns) bodies, both in the triangle grid's order. */
export function crossGridBodies(dashboard: ChartDashboard): { inner: ChartDashboardBody[]; outer: ChartDashboardBody[] } {
  const inner = aspectGridBodies(dashboard);
  const outerById = new Map((dashboard.cross?.outer ?? []).filter((b) => b.planet !== SE_TRUE_NODE).map((b) => [b.planet, b]));
  const rows = inner.filter((b) => outerById.has(b.planet));
  return { inner: rows, outer: rows.map((b) => outerById.get(b.planet)!) };
}

type CrossGeometry = { x0: number; y0: number; c: number; caption: number; box: DashRect };

function geometry(layout: DashboardLayout): CrossGeometry | null {
  const cross = layout.cross;
  if (!cross) return null;
  const { box, cell: c, caption } = cross;
  return { x0: box.x + caption + c, y0: box.y + caption + c, c, caption, box };
}

export function paintCrossAspectGrid(
  p: DashboardPaint,
  layout: DashboardLayout,
  lines: { rule: string; frame: string; ruleWidth: number; frameWidth: number },
): void {
  const g = geometry(layout);
  const cross = p.dashboard.cross;
  if (!g || !cross) return;
  const { ctx } = p;
  const { inner, outer } = crossGridBodies(p.dashboard);
  const { x0, y0, c, caption, box } = g;
  const x1 = x0 + outer.length * c;
  const y1 = y0 + inner.length * c;
  const m = ctx.getTransform();
  const axes = { x: { scale: Math.abs(m.a) || 1, offset: m.e }, y: { scale: Math.abs(m.d) || 1, offset: m.f } };
  const scale = Math.min(axes.x.scale, axes.y.scale);
  const dim = p.color("var(--aries-text-dim)");
  ctx.save();
  ctx.lineCap = "butt";
  ctx.strokeStyle = lines.rule;
  ctx.lineWidth = deviceLineWidth(lines.ruleWidth, scale);
  ctx.beginPath();
  for (let k = 1; k < outer.length; k += 1) {
    const x = snapLine(x0 + k * c, lines.ruleWidth, axes.x);
    ctx.moveTo(x, snapLine(y0, lines.ruleWidth, axes.y));
    ctx.lineTo(x, snapLine(y1, lines.ruleWidth, axes.y));
  }
  for (let k = 1; k < inner.length; k += 1) {
    const y = snapLine(y0 + k * c, lines.ruleWidth, axes.y);
    ctx.moveTo(snapLine(x0, lines.ruleWidth, axes.x), y);
    ctx.lineTo(snapLine(x1, lines.ruleWidth, axes.x), y);
  }
  ctx.stroke();
  const fw = lines.frameWidth;
  const fx0 = snapLine(x0, fw, axes.x);
  const fy0 = snapLine(y0, fw, axes.y);
  ctx.strokeStyle = lines.frame;
  ctx.lineWidth = deviceLineWidth(fw, scale);
  ctx.strokeRect(fx0, fy0, snapLine(x1, fw, axes.x) - fx0, snapLine(y1, fw, axes.y) - fy0);

  // Axis glyphs: inner chart down the left, outer chart across the top.
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.font = `${Math.round(c * 0.5)}px ${p.fonts.symbols}`;
  inner.forEach((body, row) => {
    ctx.fillStyle = bodyColor(p, body);
    ctx.fillText(body.glyph ?? "", x0 - c / 2, y0 + row * c + c / 2);
  });
  outer.forEach((body, col) => {
    ctx.fillStyle = bodyColor(p, body);
    ctx.fillText(body.glyph ?? "", x0 + col * c + c / 2, y0 - c / 2);
  });

  // Chart names: the outer chart's over its glyph row, the inner chart's turned up beside its column.
  const text = layout.text;
  ctx.fillStyle = dim;
  ctx.font = `${Math.round(text)}px ${p.fonts.ui}`;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  if (cross.outerName) ctx.fillText(cross.outerName, x0, box.y + caption - text * 0.45);
  if (cross.innerName) {
    ctx.save();
    ctx.translate(box.x + caption - text * 0.45, y1);
    ctx.rotate(-Math.PI / 2);
    ctx.fillText(cross.innerName, 0, 0);
    ctx.restore();
  }

  // Cells.
  // Orbs show whenever the cells are large enough for them (decision 2026-11-27);
  // the radix "Orbs" setting does not apply here, every orb is in the hover card.
  const orbs = layout.cross!.orbs;
  const parallels = p.dashboard.gridParallels !== false;
  ctx.textBaseline = "middle";
  inner.forEach((rowBody, row) => {
    outer.forEach((colBody, col) => {
      const cell = cross.cells[`planet:${rowBody.planet}:planet:${colBody.planet}`];
      const x = x0 + col * c;
      const y = y0 + row * c;
      if (parallels && cell?.parallel) paintParallelMark(p, cell.parallel, cell.parallelColor, x + c, y, c);
      if (!cell?.glyph) return;
      ctx.fillStyle = bodyColor(p, cell);
      ctx.textAlign = "center";
      if (!orbs) {
        ctx.font = `${Math.round(c * 0.6)}px ${p.fonts.symbols}`;
        ctx.fillText(cell.glyph, x + c / 2, y + c / 2);
        return;
      }
      ctx.font = `${Math.round(c * 0.42)}px ${p.fonts.symbols}`;
      ctx.fillText(cell.glyph, x + c / 2, y + c * 0.36);
      const mt = orbWithPhaseMetrics(p, cell, x + c / 2, c);
      ctx.textAlign = "left";
      ctx.font = `${mt.orbSize}px ${p.fonts.ui}`;
      ctx.fillText(cell.orb ?? "", mt.orbX, y + c * 0.74);
      ctx.font = `${mt.tagSize}px ${p.fonts.ui}`;
      ctx.fillStyle = dim;
      ctx.fillText(mt.tag, mt.tagX, y + c * 0.76);
    });
  });
  ctx.restore();
}

type Planetish = Extract<ChartHitRegion, { kind: "planet" }>;
type Aspectish = Extract<ChartHitRegion, { kind: "aspect" }>;

/**
 * Hover zones on the cross grid, as the triangle grid's: axis glyphs → that
 * chart's planet region; cells with an aspect → the wheel's between-ring
 * aspect region for the pair (or the same identity when the wheel draws no
 * line); cells with only a parallel mark → the pair's between-chart
 * declination contact (none while the marks are hidden). `onBox` moves a region onto a cell (dashboard-hover).
 */
export function crossGridHitRegions(
  layout: DashboardLayout,
  dashboard: ChartDashboard,
  wheel: readonly ChartHitRegion[],
  planetIds: ReadonlyMap<number, string>,
  onBox: <T extends ChartHitRegion>(region: T, box: DashRect) => T,
): ChartHitRegion[] {
  const g = geometry(layout);
  const cross = dashboard.cross;
  if (!g || !cross) return [];
  const innerPlanets = new Map<number, Planetish>();
  const outerPlanets = new Map<number, Planetish>();
  const aspects: Aspectish[] = [];
  for (const region of wheel) {
    if (region.styleOnly) continue;
    if (region.kind === "planet") {
      const map = region.chartRole === "outer" ? outerPlanets : innerPlanets;
      if (!map.has(region.seId)) map.set(region.seId, region);
    }
    if (region.kind === "aspect" && region.scope === "interchart" && !region.contactId) aspects.push(region);
  }
  const { x0, y0, c } = g;
  const { inner, outer } = crossGridBodies(dashboard);
  const out: ChartHitRegion[] = [];
  inner.forEach((body, row) => {
    const axis = innerPlanets.get(body.planet);
    if (axis) out.push(onBox(axis, { x: x0 - c, y: y0 + row * c, w: c, h: c }));
  });
  outer.forEach((body, col) => {
    const axis = outerPlanets.get(body.planet);
    if (axis) out.push(onBox(axis, { x: x0 + col * c, y: y0 - c, w: c, h: c }));
  });
  inner.forEach((rowBody, row) => {
    outer.forEach((colBody, col) => {
      const cell = cross.cells[`planet:${rowBody.planet}:planet:${colBody.planet}`];
      const box = { x: x0 + col * c, y: y0 + row * c, w: c, h: c };
      if (!cell?.glyph || cell.aspectType == null) {
        // A parallel mark alone: the pair's between-chart declination contact.
        if (cell?.parallel && dashboard.gridParallels !== false) {
          out.push(onBox({ kind: "declination", seId: rowBody.planet, partner: colBody.planet, scope: "interchart", x: 0, y: 0, r: 0 }, box));
        }
        return;
      }
      const p1 = planetIds.get(rowBody.planet);
      const p2 = planetIds.get(colBody.planet);
      if (!p1 || !p2) return;
      const region: Aspectish = aspects.find((a) => a.p1 === p1 && a.p2 === p2 && a.aspectType === cell.aspectType)
        ?? { kind: "aspect", p1, p2, aspectType: cell.aspectType, scope: "interchart", x: 0, y: 0, r: 0 };
      out.push(onBox(region, box));
    });
  });
  return out;
}
