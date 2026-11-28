// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { moonRowHeight, type DashboardLayout } from "./dashboard-layout";
import { squareNumeralBands } from "./square-figure";
import { squareLook, type SquareFigureStyle } from "./square-figure-render-style";
import type { SquareComposition, SquareCompositionInput, SquareModuleWidths } from "./square-composition";

/**
 * The square figure's "Tiles" layout aligns the dashboard to the figure's grid.
 *
 * Box model. The plate is the pane less one inset on every side (its top
 * below the title-bar band); the content (figure, numerals and modules) is
 * centred inside the plate with at least that inset as padding. So the
 * plate's distances to the app frame are equal whatever the pane size.
 * With the plate off the content box is the same, only the rule is not drawn.
 *
 * Content, in units of the frame side S (frame top-left at (0, 0), y down):
 * tiles of S/2, each cut by its diagonal; lines at the quarters and eighths
 * and the diagonals x ± y = k/2, all continued past the frame. The numerals
 * keep a ring of S/8. Block edges lie on lines: a list's rule and text edges,
 * the aspect grid's legs on the ring and the bottom line, its staircase on a
 * continued diamond side. A block that follows another starts on the first
 * eighth line at least one gutter past the other's ink.
 *
 * Arrangements: "wings" (a tile each side: Moon and the declination strip
 * left, Signals and the aspect grid right), "corner" (a tile column right of
 * the figure, the declination bar under it) and "stack" (the tile row under
 * the figure). The largest S wins (ties within 1 px: fewest compromises, then
 * that order). Pure arithmetic from stable inputs; no text is measured here.
 */

export type SquareTilesShell = "wings" | "corner" | "stack";

/** Space a list heading takes above its rule, in units of the module text (square-composition). */
const HEADING_ABOVE = 1.85;
const BAR_GLYPHS = 4;
const SIGNAL_ROWS = 6;
const U = 1 / 8;
const RING = U;
const STRIP_MIN = 0.35;
const GRID_MIN = 0.24;
const EPS = 1e-6;
const TIE_PX = 1;
const ORDER: readonly SquareTilesShell[] = ["wings", "corner", "stack"];
/** Pane inset (px) when the caller gives none. */
const DEFAULT_INSET = 16;

const listDepth = (rows: number) => 0.75 * 1.6 + (Math.max(1, rows) - 1) * 1.6 + 0.3;
const snapUp = (y: number) => Math.ceil(y / U - EPS) * U;
const snapDown = (y: number) => Math.floor(y / U + EPS) * U;

type Box = { x0: number; y0: number; x1: number; y1: number };
type Block = { id: "moon" | "signals" | "grid" | "declination"; ink: Box; rule?: number };
/** `head`: room above the rule for the list's heading (the signals list has none, only its rule). */
type Item = { id: "moon" | "signals"; rows: number; head: number };
type Plan = { shell: SquareTilesShell; blocks: Block[]; notes: number };
type Dash = NonNullable<SquareCompositionInput["dashboard"]>;
type Geo = { g: number; t: number; head: number; bar: number; n: number; numTop: number; numSide: number };

/** The next block's top after ink ending at `bottom`, and the next list's rule (its heading clears that ink by the gutter). */
const nextTop = (bottom: number, G: Geo) => snapUp(bottom + G.g);
const nextRule = (bottom: number, G: Geo, head = G.head) => snapUp(bottom + G.g + head);

/** Lists down a column from the first rule while they end above `limit`; the rest are returned. */
function flow(items: Item[], x0: number, x1: number, rule: number, limit: number, G: Geo, out: Block[]) {
  let bottom: number | null = null;
  const rest: Item[] = [];
  for (const item of items) {
    const r: number = bottom === null ? rule : nextRule(bottom, G, item.head);
    const ink = { x0, y0: r - item.head, x1, y1: r + listDepth(item.rows) * G.t };
    if (rest.length || ink.y1 > limit + EPS) { rest.push(item); continue; }
    out.push({ id: item.id, ink, rule: r });
    bottom = ink.y1;
  }
  return { rest, bottom };
}

/**
 * The aspect grid: bottom on `yb`, its staircase on the diamond side (slope +1) crossing `yb` at `dx`,
 * its left leg at or right of `left`, its top at or below `top`; the axis glyphs ride over the line.
 */
function gridOn(yb: number, dx: number, left: number, top: number): Box | null {
  const size = Math.min(dx - left, yb - top);
  return size < GRID_MIN - EPS ? null : { x0: dx - size, y0: yb - size, x1: dx, y1: yb };
}

const bar = (G: Geo, after?: number): Block => {
  const y0 = after === undefined ? 1 + RING : nextTop(after, G);
  return { id: "declination", ink: { x0: 0, y0, x1: 1, y1: y0 + G.bar } };
};

/** The signals list always reserves SIGNAL_ROWS: its row count changes while time steps, the layout never does (a longer list may overrun). */
function lists(dash: Dash, G: Geo): Item[] {
  return [
    ...(dash.modules.moon ? [{ id: "moon" as const, rows: dash.moonRows, head: G.head }] : []),
    { id: "signals" as const, rows: SIGNAL_ROWS, head: 0 },
  ];
}

function wings(G: Geo, dash: Dash): Plan {
  const m = dash.modules;
  const blocks: Block[] = [];
  let notes = 0;
  const moon = lists(dash, G).find((l) => l.id === "moon");
  const signals = lists(dash, G).find((l) => l.id === "signals")!;
  // Right: Signals from the top line, the grid on the diamond side continued from VII.
  const right = flow([signals], 1 + RING, 1.5, 0, 1, G, blocks);
  if (m.aspectGrid) {
    const grid = gridOn(1, 1.5, 1 + RING, right.bottom === null ? 0 : nextTop(right.bottom, G));
    if (grid) blocks.push({ id: "grid", ink: grid }); else notes += 1;
  }
  // Left: the Moon from the top line, the strip below it down to the bottom line (else the bar).
  const left = flow(moon ? [moon] : [], -0.5, -RING, 0, 1, G, blocks);
  if (m.declination) {
    const top = left.bottom === null ? 0 : nextTop(left.bottom, G);
    if (!dash.declinationHorizontal && 1 - top >= STRIP_MIN - EPS) blocks.push({ id: "declination", ink: { x0: -0.5, y0: top, x1: -RING, y1: 1 } });
    else { blocks.push(bar(G)); if (!dash.declinationHorizontal) notes += 1; }
  }
  return { shell: "wings", blocks, notes };
}

function corner(G: Geo, dash: Dash): Plan {
  const m = dash.modules;
  const all = lists(dash, G);
  let notes = 0;
  // The column right of the figure: lists from the top line while the grid keeps its least leg.
  for (let take = all.length; ; take -= 1) {
    const blocks: Block[] = [];
    const f = flow(all.slice(0, take), 1 + RING, 1.5, 0, 1, G, blocks);
    const grid = m.aspectGrid ? gridOn(1, 1.5, 1 + RING, f.bottom === null ? 0 : nextTop(f.bottom, G)) : null;
    if (m.aspectGrid && !grid && take > 0) continue;
    if (grid) blocks.push({ id: "grid", ink: grid }); else if (m.aspectGrid) notes += 1;
    // Lists left over: the square past the frame's bottom-right corner.
    const rest = [...f.rest, ...all.slice(take)];
    if (rest.length) { notes += 1; flow(rest, 1 + RING, 1.5, nextRule(1, G), Infinity, G, blocks); }
    if (m.declination) blocks.push(bar(G));
    return { shell: "corner", blocks, notes };
  }
}

function stack(G: Geo, dash: Dash): Plan {
  const m = dash.modules;
  const blocks: Block[] = [];
  let notes = 0;
  // The tile row under the figure: the grid on the diamond side continued from IV, the lists left of it.
  const grid = m.aspectGrid ? gridOn(1.5, 1, 0.5, 1 + RING) : null;
  if (grid) blocks.push({ id: "grid", ink: grid }); else if (m.aspectGrid) notes += 1;
  const x1 = grid ? snapDown(grid.x0 - G.g) : 1;
  const items = lists(dash, G);
  const f = flow(items, 0, x1, 1 + RING + items[0].head, Infinity, G, blocks);
  if (m.declination) {
    const bottom = Math.max(f.bottom ?? 1, grid?.y1 ?? 1);
    blocks.push(bar(G, bottom));
  }
  return { shell: "stack", blocks, notes };
}

/** What the plan draws, frame units: the frame with its numerals and every block (the grid with its last glyph cell). */
function extent(plan: Plan, G: Geo): Box {
  let b: Box = { x0: -G.numSide, y0: -G.numTop, x1: 1 + G.numSide, y1: 1 + G.numTop };
  for (const { id, ink } of plan.blocks) {
    const x1 = id === "grid" ? ink.x1 + (ink.x1 - ink.x0) / G.n : ink.x1;
    b = { x0: Math.min(b.x0, ink.x0), y0: Math.min(b.y0, ink.y0), x1: Math.max(b.x1, x1), y1: Math.max(b.y1, ink.y1) };
  }
  return b;
}

/** The tiles composition (dashboard shown). `moduleWidths` and `listFirstBaseline` come from square-composition. */
export function solveSquareTiles(
  input: SquareCompositionInput & { dashboard: Dash },
  moduleWidths: (style: SquareFigureStyle, S: number) => SquareModuleWidths,
  listFirstBaseline: (ruleY: number, text: number, ascent: number) => number,
): SquareComposition & { shell: SquareTilesShell } {
  const { width: W, height: H, style, dashboard: dash } = input;
  const inset = input.inset ?? DEFAULT_INSET;
  const bands = squareNumeralBands(style);
  const t = style.moduleTextShare;
  const G: Geo = {
    g: style.gutterShare, t, head: HEADING_ABOVE * t, bar: BAR_GLYPHS * style.scaleGlyphScale * t,
    n: Math.max(1, dash.bodies), numTop: bands.top, numSide: bands.side,
  };
  // The plate: the pane less the inset, its top below the title band; the content box: the plate less the inset.
  const top = Math.max(inset, input.top);
  const plate = { x: inset, y: top, w: Math.max(0, W - 2 * inset), h: Math.max(0, H - top - inset) };
  const box = { x: plate.x + inset, y: plate.y + inset, w: Math.max(0, plate.w - 2 * inset), h: Math.max(0, plate.h - 2 * inset) };
  const sized = [wings(G, dash), corner(G, dash), stack(G, dash)].map((p) => {
    const e = extent(p, G);
    return { p, e, S: Math.max(0, Math.min(box.w / (e.x1 - e.x0), box.h / (e.y1 - e.y0))) };
  });
  const bestS = Math.max(...sized.map((s) => s.S));
  const best = sized
    .filter((s) => s.S >= bestS - TIE_PX)
    .sort((a, b) => a.p.notes - b.p.notes || ORDER.indexOf(a.p.shell) - ORDER.indexOf(b.p.shell))[0];
  const { p: plan, e } = best;
  const S = Math.floor(best.S + EPS);
  const x0 = Math.round(box.x + box.w / 2 - ((e.x0 + e.x1) / 2) * S);
  const y0 = Math.round(box.y + box.h / 2 - ((e.y0 + e.y1) / 2) * S);
  const px = (b: Box) => ({ x: x0 + b.x0 * S, y: y0 + b.y0 * S, w: (b.x1 - b.x0) * S, h: (b.y1 - b.y0) * S });
  const find = (id: Block["id"]) => plan.blocks.find((b) => b.id === id);
  const text = t * S;
  const glyph = style.scaleGlyphScale * text;
  const grid = find("grid");
  const moon = find("moon");
  const signals = find("signals")!;
  const decl = find("declination");
  let scale: DashboardLayout["scale"] = null;
  if (decl) {
    const r = px(decl.ink);
    if (r.h > r.w) {
      const w = Math.min(r.w, dash.stripWidth(glyph));
      scale = { kind: "strip", rect: { x: r.x + (r.w - w) / 2, y: r.y, w, h: r.h } };
    } else scale = { kind: dash.mirrored ? "folded-bar" : "bar", rect: r };
  }
  const gridPx = grid ? px(grid.ink) : null;
  const moonRect = moon ? (() => {
    const r = px(moon.ink);
    const ruleY = y0 + moon.rule! * S;
    return { x: r.x, y: ruleY, w: r.w, h: listFirstBaseline(ruleY, text, dash.textAscent) + moonRowHeight(text) * (dash.moonRows - 1) - ruleY };
  })() : null;
  const sig = px(signals.ink);
  return {
    arrangement: plan.shell === "stack" ? "tall" : "wide",
    shell: plan.shell,
    frame: { x0, y0, S },
    layout: {
      cell: gridPx ? gridPx.w / G.n : S / 8 / G.n,
      gap: G.g * S,
      glyph, text,
      grid: gridPx ? { left: gridPx.x, bottom: gridPx.y + gridPx.h, size: gridPx.w } : null,
      scale,
      moon: moonRect,
      wheel: null,
    },
    signals: { x: sig.x, w: sig.w, ruleY: y0 + signals.rule! * S, text },
    widths: moduleWidths(style, S),
    plate: squareLook(style).plate ? plate : null,
  };
}
