// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The events timeline under the Graphic Ephemeris plate: a marker line (one
// disc per shown event at its date, split between its shown tags; events
// closer than a marker merge into one slim bar over the span they cover, in
// their colours, with their count when it fits; a click on the bar zooms the
// plate until they separate, ephemerisClusterCamera) and title
// rows under it, placed right to left in a staircase so a title never crosses
// another event's stem. A title may run into the ruler margin up to the plate
// frame; short of room it drops its date, then is shortened with an ellipsis
// in the row with the most room, and only with too little room for a few
// letters does the event stay a marker. The event's line continues faintly from the plot across
// the date axis to its marker. Ported from the design mockup
// (design-lab/paint/ephemeris-events.ts, the "stacked" lane), without its
// legend: the tags are in the view controls' events section.
//
// The plate is laid out at its height minus the lane (ephemerisPlateSizeWithLane);
// the lane paints in the strip below it. Titles are measured once per event
// and font; a frame's placement is arithmetic over the events in view.

import { cameraCenteredOn, type EphemerisCamera } from "./ephemeris-camera";
import { drawUiText, measureUiText, NO_UI_TEXT_SPACING, uiTextSpacingKey, type UiTextSpacing } from "./canvas-typography";
import { ephemerisEventShown, ephemerisShownTags, type EphemerisEventColoring } from "./ephemeris-event-colors";
import type { EphemerisEventFlagsTune, EphemerisEventHover } from "./ephemeris-event-flags";
import type { EphemerisGeometry } from "./ephemeris-geometry";
import type { EphemerisRenderStyle } from "./ephemeris-render-style";
import type { EphemerisLaneHit } from "./ephemeris-time-lords";
import type { EphemerisEventMark } from "@/lib/daemon/client";

type LaneTune = Pick<EphemerisEventFlagsTune, "textPx" | "laneRows" | "markerSize" | "bridgeOpacity" | "laneDates" | "lineWidth"
  | "hoverLineScale" | "hoverBold" | "clusterBarHeight" | "clusterBarMin" | "clusterCount"
  | "pdHitPx" | "pdStemWidth" | "pdStemOpacity" | "pdEventsYield" | "pdStemsFromLane">;

const rowHeight = (tune: Pick<LaneTune, "textPx">) => Math.round(tune.textPx * 1.55);

/** The lane's height for these values (CSS px). */
export function ephemerisEventLaneHeight(tune: Pick<LaneTune, "textPx" | "laneRows">): number {
  return Math.round(rowHeight(tune) * (1.5 + tune.laneRows));
}

/** The marker row alone, as tall as a direction hit's glyph pair needs. */
function hitRowHeight(tune: Pick<LaneTune, "textPx" | "pdHitPx">): number {
  return Math.round(Math.max(rowHeight(tune), tune.pdHitPx * 1.25) * 1.3);
}

/** The lane on screen: none while it is off or the chart has no events, and
 * never more than half the pane, so the plate keeps its room. Primary
 * direction hits (`hits`) keep the marker row even without events. */
export function ephemerisEventLaneHeightFor(
  paneHeight: number, show: boolean, markCount: number, tune: Pick<LaneTune, "textPx" | "laneRows" | "pdHitPx">, hits = false,
): number {
  if (paneHeight <= 0) return 0;
  if (!show || markCount <= 0) return hits ? Math.min(hitRowHeight(tune), Math.floor(paneHeight / 2)) : 0;
  const lift = hits ? Math.max(0, Math.ceil(tune.pdHitPx * 0.75 - rowHeight(tune) * 0.8)) : 0;
  return Math.min(ephemerisEventLaneHeight(tune) + lift, Math.floor(paneHeight / 2));
}

/** Title rows the events row gets in timeline only (the plot hidden): room
 * for more titles so they shorten less, the strip below taking the rest of
 * the pane. Never fewer than the tune's own rows. */
export const EPHEMERIS_TIMELINE_ONLY_EVENT_ROWS = 4;

const timelineOnlyTunes = new WeakMap<object, Map<number, object>>();
/** The events tune for timeline only: the same tune with at least `rows`
 * title rows (EPHEMERIS_TIMELINE_ONLY_EVENT_ROWS by default; the Time Lord
 * strip tuner's), the same object per tune and row count (a gesture
 * allocates nothing; colour and stem memos keep their keys). */
export function ephemerisTimelineOnlyEventTune<T extends Pick<LaneTune, "laneRows">>(tune: T, rows = EPHEMERIS_TIMELINE_ONLY_EVENT_ROWS): T {
  const want = Math.max(1, Math.round(rows));
  if (tune.laneRows >= want) return tune;
  let perRows = timelineOnlyTunes.get(tune);
  if (!perRows) {
    perRows = new Map();
    timelineOnlyTunes.set(tune, perRows);
  }
  let out = perRows.get(want) as T | undefined;
  if (!out) {
    out = { ...tune, laneRows: want };
    perRows.set(want, out);
  }
  return out;
}

/** Timeline only, the Time Lord strip tuner's placement of the events row's
 * content: the events lifted (`lift`, px; negative lowers them toward the
 * strip), the direction glyph pairs' leader length (`pdLeader`, px from a
 * pair's foot to the directions lane's top, the paint's `pdLaneTop`; 0 or
 * absent = today's place), and the title rows' pitch as a share of today's
 * (`spread`, 1 = today). Absent = today's. */
export type EphemerisEventLanePlace = Readonly<{ lift?: number; pdLeader?: number; spread?: number }>;
export const EPHEMERIS_EVENT_LANE_PLACE_NONE: EphemerisEventLanePlace = Object.freeze({});
/** The tightest title pitch, × the title text size: just over the text. */
const MIN_PITCH_TEXT = 1.1;
/** The shortest direction leader (px): the pair just above its lane. */
export const EPHEMERIS_PD_LEADER_MIN = 4;

/** The px a lifted event marker or glyph pair keeps clear of the dates' labels. */
export const EPHEMERIS_EVENT_LIFT_LABEL_GAP = 4;

/** The highest a marker or glyph pair (half height `half`) may sit: just
 * under the foot of the dates' labels (the time band's frame,
 * `geo.plateBottom`); -Infinity without one. */
function labelFloorY(geo: Pick<EphemerisGeometry, "plateBottom">, half: number): number {
  return Number.isFinite(geo.plateBottom) ? geo.plateBottom + EPHEMERIS_EVENT_LIFT_LABEL_GAP + half : Number.NEGATIVE_INFINITY;
}

/** Timeline only: the events lift (the Time Lord strip tuner's) as the
 * lane paints it: up no further than an event marker (radius `markerR`, on
 * its line `rowY0` under the lane's top `geo.h`) just under the dates'
 * labels, down no further than `down` px (the room under the last title
 * row; 0 = today's place at most). */
export function ephemerisEventLaneLift(
  geo: Pick<EphemerisGeometry, "h" | "plateBottom">, rowY0: number, markerR: number, lift: number, down = 0,
): number {
  const up = Math.max(0, geo.h + rowY0 - labelFloorY(geo, markerR));
  return Math.max(0 - Math.max(0, down), Math.min(lift, up)) || 0;
}

/** Timeline only: the glyph pairs' line (plate px) for a leader of
 * `leader` px from a pair's foot (half height `half`) to its lane's top
 * `laneTop`: no shorter than EPHEMERIS_PD_LEADER_MIN, no higher than just
 * under the dates' labels; `today` (the line without the tuner) when the
 * leader is 0 or the lane is not under the row. */
export function ephemerisPdHitLineY(
  geo: Pick<EphemerisGeometry, "plateBottom">, today: number, half: number, leader: number | undefined, laneTop: number | null | undefined,
): number {
  if (!leader || leader <= 0 || laneTop == null || !Number.isFinite(laneTop)) return today;
  const lowest = laneTop - EPHEMERIS_PD_LEADER_MIN - half;
  return Math.min(lowest, Math.max(labelFloorY(geo, half), laneTop - leader - half));
}

/** The size the plate is laid out at above a lane of `laneHeight`; with
 * `axisHeight` (the plate's height at 100 % lanes) taller than that, the
 * time axis keeps its size there (ephemerisPlateGeometry). */
export function ephemerisPlateSizeWithLane<S extends { w: number; h: number }>(
  size: S,
  laneHeight: number,
  axisHeight?: number,
): S & { axisHeight?: number } {
  if (laneHeight <= 0) return size;
  const h = Math.max(0, size.h - laneHeight);
  return axisHeight != null && axisHeight > h ? { ...size, h, axisHeight } : { ...size, h };
}

type Placed = { mark: EphemerisEventMark; x: number };
type Widths = { key: string; title: number; titleBold: number; date: number;
  /** The title's characters and the width of each prefix (one, two, … characters), and the ellipsis's. */
  chars: string[]; prefix: number[]; ellipsis: number };
/** A single event's marker or title on screen, for hit testing. */
type Hit = { id: string; left: number; top: number; right: number; bottom: number };
/** A cluster bar on screen and its events' moments, for the click that zooms in. */
type ClusterHit = { left: number; top: number; right: number; bottom: number; jds: number[] };
/** The hovered event in this paint: its id, line scale and title weight. */
type HoverPaint = { id: string | null; pinned?: string | null; lineScale: number; titleWeight: number };

/** Hovered, or pinned by the unfolded flag. */
const isHotId = (hot: HoverPaint, id: string) => id === hot.id || (hot.pinned != null && id === hot.pinned);
const fontSpec = (size: number, family: string, weight: number) => `normal ${weight} ${size}px ${family}`;
const DATE_SCALE = 0.9;
const ELLIPSIS = "…";
/** The fewest letters a shortened title keeps (its ellipsis aside). */
const MIN_TITLE_CHARS = 3;
/** Extra px around a marker that still hits it. */
const MARKER_SLOP = 2;

/** Markers on one line; neighbours closer than a marker merge into a count. */
function groupClose(items: readonly Placed[], minGap: number): Placed[][] {
  const groups: Placed[][] = [];
  for (const e of items) {
    const last = groups[groups.length - 1];
    if (last && e.x - last[last.length - 1].x < minGap) last.push(e);
    else groups.push([e]);
  }
  return groups;
}
const groupX = (g: readonly Placed[]) => (g[0].x + g[g.length - 1].x) / 2;

/** The camera a click on a cluster bar moves to: centred on its events and
 * just wide enough that the closest two stand `gapPx` apart (as far as the
 * plate can zoom; events on one day stay together at the closest zoom). */
export function ephemerisClusterCamera(jds: readonly number[], plotWidth: number, gapPx: number): EphemerisCamera {
  const sorted = [...jds].sort((a, b) => a - b);
  let closest = Number.POSITIVE_INFINITY;
  for (let i = 1; i < sorted.length; i++) closest = Math.min(closest, sorted[i] - sorted[i - 1]);
  const centre = (sorted[0] + sorted[sorted.length - 1]) / 2;
  const span = Number.isFinite(closest) && closest > 0 && plotWidth > 0 ? (plotWidth * closest) / gapPx : 0;
  return cameraCenteredOn(centre, span);
}

/** Opacity of a hit's orb run: a faint solid line, so the orb reads without
 * competing with the ticks and stems. */
const ORB_ALPHA = 0.35;
/** Px between neighbouring direction glyph pairs. */
const HIT_GAP = 2;

/** A stem's end at its glyph pair: straight when the pair sits on its date,
 * else a short slant over the last few px to the moved pair. */
function stemTip(ctx: CanvasRenderingContext2D, x: number, startY: number, glyphX: number, endY: number, glyphPx: number) {
  if (!Number.isFinite(glyphX) || Math.abs(glyphX - x) < 0.5) {
    ctx.lineTo(x, endY);
    return;
  }
  const bend = Math.min(glyphPx * 0.6, 8, Math.abs(startY - endY));
  ctx.lineTo(x, endY + Math.sign(startY - endY) * bend);
  ctx.lineTo(glyphX, endY);
}

/** Each hit's orb on the time axis: a faint solid run ±orb in time along
 * the tick baseline, in the hit's ink. */
function paintHitOrbs(ctx: CanvasRenderingContext2D, geo: EphemerisGeometry, camera: EphemerisCamera, hits: readonly EphemerisLaneHit[]) {
  if (!hits.length) return;
  const pxPerDay = geo.plotWidth / camera.spanDays;
  const endJd = camera.startJd + camera.spanDays;
  const y = geo.rulerY + 1;
  ctx.save();
  ctx.beginPath();
  ctx.rect(geo.xOrig, y - 2, geo.plotWidth, 4);
  ctx.clip();
  ctx.lineWidth = 2;
  ctx.globalAlpha = ORB_ALPHA;
  for (const hit of hits) {
    if (hit.orbDays <= 0 || hit.jd + hit.orbDays < camera.startJd || hit.jd - hit.orbDays > endJd) continue;
    ctx.strokeStyle = hit.color;
    ctx.beginPath();
    ctx.moveTo(geo.xOrig + (hit.jd - hit.orbDays - camera.startJd) * pxPerDay, y);
    ctx.lineTo(geo.xOrig + (hit.jd + hit.orbDays - camera.startJd) * pxPerDay, y);
    ctx.stroke();
  }
  ctx.restore();
}

/** Glyph pair x per hit: pairs that would overlap (each ±`half`, `gap`
 * apart) are laid side by side, the group centred on the mean of its dates.
 * One pass over the visible hits; NaN (off screen) stays NaN. */
export function spreadHitGlyphs(xs: readonly number[], half: number, gap: number, out: number[] = []): number[] {
  out.length = xs.length;
  const pitch = 2 * half + gap;
  let start = -1;
  let sum = 0;
  let count = 0;
  const flush = (end: number) => {
    if (count === 0) return;
    const centre = sum / count;
    let k = 0;
    for (let i = start; i < end; i++) {
      if (!Number.isFinite(xs[i])) continue;
      out[i] = centre + (k - (count - 1) / 2) * pitch;
      k++;
    }
  };
  let last = Number.NEGATIVE_INFINITY;
  for (let i = 0; i < xs.length; i++) {
    const x = xs[i];
    if (!Number.isFinite(x)) {
      out[i] = Number.NaN;
      continue;
    }
    // A new group once this date is clear of the group as laid out so far.
    const groupRight = count ? sum / count + ((count - 1) / 2) * pitch + half : last;
    if (count && x - half >= groupRight + gap) {
      flush(i);
      count = 0;
      sum = 0;
    }
    if (count === 0) start = i;
    sum += x;
    count++;
    last = x;
  }
  flush(xs.length);
  return out;
}

export class EphemerisEventLane {
  private widths = new Map<string, Widths>();
  private hits: Hit[] | null = null;
  private clusters: ClusterHit[] | null = null;
  /** The last paint's marker line and the hits' x on it, for stems drawn
   * from the directions strip after the Time Lord lanes (paintStemsFrom). */
  private hitRow: { y: number; xs: number[]; glyphXs: number[] } | null = null;
  /** Timeline only: the direction leader's length without the tuner in the
   * last paint (px), else null; the Time Lord strip tuner shows it. */
  leaderToday: number | null = null;
  /** The last live paint's direction hits and glyph size, for pdHitAt. */
  private liveHits: { hits: readonly EphemerisLaneHit[]; y: number; glyphXs: number[]; px: number } | null = null;
  /** Spread glyph x per hit, reused between frames. */
  private glyphXs: number[] = [];
  /** Count widths per font and count: measured once, so a pan measures nothing. */
  private countWidths = new Map<string, number>();
  /** Typography panel values for the UI font, from the style being painted. */
  private spacing: UiTextSpacing = NO_UI_TEXT_SPACING;

  /** The moments of the events under the cluster bar at (x, y), from the
   * last live paint, else null. */
  clusterAt(x: number, y: number): number[] | null {
    for (const c of this.clusters ?? []) {
      if (x >= c.left && x <= c.right && y >= c.top && y <= c.bottom) return c.jds;
    }
    return null;
  }

  /** Px two separated events stand apart after a cluster click, for these values. */
  static separationPx(tune: Pick<LaneTune, "textPx" | "markerSize">): number {
    return (tune.textPx * tune.markerSize + 2) * 2;
  }

  /** The primary direction hit whose glyph pair is under (x, y) in plate px,
   * from the last live paint, else null. */
  pdHitAt(x: number, y: number): EphemerisLaneHit | null {
    const live = this.liveHits;
    if (!live || Math.abs(y - live.y) > live.px * 0.7) return null;
    let best: EphemerisLaneHit | null = null;
    let bestDistance = live.px + 1;
    live.hits.forEach((hit, i) => {
      const distance = Math.abs(live.glyphXs[i] - x);
      if (distance <= bestDistance) {
        best = hit;
        bestDistance = distance;
      }
    });
    return best;
  }

  /** The event whose marker or title is under (x, y) in plate px, from the
   * last live paint; a cluster bar stands for several and hits none (clusterAt). */
  hitTest(x: number, y: number): string | null {
    const hits = this.hits;
    if (!hits) return null;
    for (let i = hits.length - 1; i >= 0; i--) {
      const hit = hits[i];
      if (x >= hit.left && x <= hit.right && y >= hit.top && y <= hit.bottom) return hit.id;
    }
    return null;
  }

  private measure(ctx: CanvasRenderingContext2D, mark: EphemerisEventMark, family: string, size: number): Widths {
    const spacing = this.spacing;
    const key = `${family}${uiTextSpacingKey(spacing)}\n${size}\n${mark.name}\n${mark.date}`;
    const cached = this.widths.get(mark.id);
    if (cached?.key === key) return cached;
    const width = (text: string, px: number) => measureUiText(ctx, text, px, spacing);
    ctx.font = fontSpec(size, family, 400);
    const title = width(mark.name, size);
    const chars = Array.from(mark.name);
    const prefix = chars.map((_, i) => width(chars.slice(0, i + 1).join(""), size));
    const ellipsis = width(ELLIPSIS, size);
    ctx.font = fontSpec(size, family, 600);
    const titleBold = width(mark.name, size);
    ctx.font = fontSpec(size * DATE_SCALE, family, 400);
    const next = { key, title, titleBold, date: width(`  ${mark.date}`, size * DATE_SCALE), chars, prefix, ellipsis };
    this.widths.set(mark.id, next);
    return next;
  }

  /** The lane in the strip of `laneHeight` below the plate `geo` (laid out
   * at the reduced height). With `hover` (the live frame) the markers and
   * titles are kept for hitTest and the hovered event paints heavier; the
   * placement never depends on it. `place` (timeline only, the Time Lord
   * strip tuner's): `lift` moves the events (markers, cluster bars and
   * title rows, their stems following) up together by that many px, down
   * when negative (ephemerisEventLaneLift: from just under the dates'
   * labels to the last title row at the lane's foot); the
   * primary direction glyph pairs sit `pdLeader` px above their lane's top
   * alone (ephemerisPdHitLineY); `spread` scales
   * the pitch from the marker line through the title rows (never tighter
   * than just over the text). The lane keeps its height and clips. */
  paint(
    ctx: CanvasRenderingContext2D,
    geo: EphemerisGeometry,
    camera: EphemerisCamera,
    style: EphemerisRenderStyle,
    marks: readonly EphemerisEventMark[],
    tune: LaneTune,
    coloring: EphemerisEventColoring,
    laneHeight: number,
    hover?: EphemerisEventHover,
    unfolded: string | null = null,
    hits: readonly EphemerisLaneHit[] = [],
    place: EphemerisEventLanePlace = EPHEMERIS_EVENT_LANE_PLACE_NONE,
    pdLaneTop: number | null = null,
  ): void {
    const hitBoxes: Hit[] | null = hover ? [] : null;
    this.hitRow = null;
    const clusters: ClusterHit[] | null = hover ? [] : null;
    if (hover) {
      this.hits = hitBoxes;
      this.clusters = clusters;
      this.liveHits = null;
      this.leaderToday = null;
    }
    if ((!marks.length && !hits.length) || laneHeight <= 0 || geo.plotWidth <= 0 || camera.spanDays <= 0) return;
    if (geo.w < style.layout.minCanvasWidth || geo.h < style.layout.minCanvasHeight) return;
    const colors = style.colors;
    const family = style.typography.fontUi;
    this.spacing = style.typography.uiSpacing ?? NO_UI_TEXT_SPACING;
    const font = tune.textPx;
    const rowH = rowHeight(tune);
    const rows = Math.max(1, Math.round(tune.laneRows));
    const rowY0 = Math.max(rowH * 0.8, hits.length ? tune.pdHitPx * 0.75 : 0);
    const pitch = place.spread == null || place.spread === 1 ? rowH : Math.max(font * MIN_PITCH_TEXT, rowH * place.spread);
    // Lowered, the last title row stays inside the lane.
    const shift = place.lift ? ephemerisEventLaneLift(geo, rowY0, (font * tune.markerSize) / 2, place.lift,
      laneHeight - (rowY0 + pitch * rows + rowH / 2)) : 0;
    const top = geo.h - shift;
    // The events' rows and the glyph pairs' line, each placed on its own.
    const rowY = (row: number) => top + rowY0 + pitch * row;
    const pairHalf = tune.pdHitPx * 0.55;
    const hitY = ephemerisPdHitLineY(geo, geo.h + rowY0, pairHalf, place.pdLeader, pdLaneTop);
    // Today's leader length (timeline only), for the tuner's readout.
    if (hover) this.leaderToday = pdLaneTop != null && hits.length ? Math.round(pdLaneTop - (geo.h + rowY0 + pairHalf)) : null;
    const r = (font * tune.markerSize) / 2;
    const pxPerDay = geo.plotWidth / camera.spanDays;
    const placed: Placed[] = [];
    for (const mark of marks) {
      if (!ephemerisEventShown(mark, coloring.hidden)) continue;
      const x = Math.round(geo.xOrig + (mark.jd - camera.startJd) * pxPerDay) + 0.5;
      if (x >= geo.xOrig && x <= geo.plotRight) placed.push({ mark, x });
    }
    const hitXs: number[] = [];
    for (const hit of hits) {
      const x = Math.round(geo.xOrig + (hit.jd - camera.startJd) * pxPerDay) + 0.5;
      if (x >= geo.xOrig && x <= geo.plotRight) hitXs.push(x);
      else hitXs.push(Number.NaN);
    }
    if (!placed.length && !hitXs.some(Number.isFinite)) return;
    const inkOf = (mark: EphemerisEventMark) => coloring.colorOf(mark) ?? colors.ink;
    const hot: HoverPaint = { id: hover?.id ?? null, pinned: unfolded ?? hover?.selected ?? null, lineScale: tune.hoverLineScale, titleWeight: tune.hoverBold ? 600 : 400 };

    ctx.save();
    // The bridge: each line continued faintly across the date axis to its marker.
    const bridge = Math.max(0, Math.min(1, tune.bridgeOpacity / 100));
    if (bridge > 0) {
      ctx.globalAlpha = bridge;
      for (const { mark, x } of placed) {
        ctx.lineWidth = isHotId(hot, mark.id) ? tune.lineWidth * hot.lineScale : tune.lineWidth;
        ctx.strokeStyle = inkOf(mark);
        ctx.beginPath();
        ctx.moveTo(x, geo.yBottom);
        ctx.lineTo(x, rowY(0));
        ctx.stroke();
      }
      ctx.globalAlpha = 1;
    }
    const glyphXs = spreadHitGlyphs(hitXs, tune.pdHitPx, HIT_GAP, this.glyphXs);
    this.hitRow = { y: hitY, xs: hitXs, glyphXs };
    if (hover) this.liveHits = { hits, y: hitY, glyphXs, px: tune.pdHitPx };
    if (!tune.pdStemsFromLane) this.paintHitStems(ctx, geo, hits, hitXs, glyphXs, hitY, tune);
    paintHitOrbs(ctx, geo, camera, hits);
    // The glyph pairs keep their own place (the tuner may set them above or
    // below the row); the events clip to the row.
    this.paintHits(ctx, hits, glyphXs, hitY, tune, style.typography.fontSymbols, family);
    ctx.beginPath();
    const shown = Math.max(0, shift);
    ctx.rect(0, geo.h - shown, geo.w, laneHeight + shown);
    ctx.clip();
    // A marker that would sit under a hit's glyph pair steps down out of its
    // way (lifted clear of the pairs' line, it stays where it is).
    const hitHalf = tune.pdHitPx * 1.15;
    const pairFoot = hitY + tune.pdHitPx * 0.55;
    const yieldY = (x: number, r: number) => (tune.pdEventsYield && rowY(0) + r > hitY - tune.pdHitPx * 0.55 && rowY(0) < pairFoot + r
      && glyphXs.some((hx) => Math.abs(hx - x) < hitHalf + r)
      ? Math.max(rowY(0), pairFoot + r) : rowY(0));
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    const groups = groupClose(placed, r * 2 + 2);
    this.paintTitles(ctx, geo, groups, rowY, r, rows, tune, family, inkOf, colors.muted, hot, hitBoxes, Math.min(rowH, pitch));
    for (const g of groups) {
      if (g.length > 1) {
        const bar = this.bar(ctx, g, rowY(0), r, tune, family, inkOf, colors.paper, colors.muted);
        clusters?.push({ ...bar, jds: g.map((p) => p.mark.jd) });
        continue;
      }
      const { mark, x } = g[0];
      // The hovered marker grows with its line, by a share of the line scale.
      const mr = isHotId(hot, mark.id) ? r * (1 + (hot.lineScale - 1) * 0.4) : r;
      const my = yieldY(x, r);
      this.marker(ctx, x, my, my === rowY(0) ? mr : mr * 0.8, mark, coloring, colors.ink);
      hitBoxes?.push({ id: mark.id, left: x - r - MARKER_SLOP, right: x + r + MARKER_SLOP, top: my - r - MARKER_SLOP, bottom: my + r + MARKER_SLOP });
    }
    ctx.restore();
  }

  /** Stems from each glyph pair of the last paint down to `fromY` (the
   * directions strip's foot), drawn over the strip. */
  paintStemsFrom(ctx: CanvasRenderingContext2D, hits: readonly EphemerisLaneHit[], fromY: number, tune: LaneTune): void {
    const row = this.hitRow;
    if (!row || !hits.length || tune.pdStemOpacity <= 0) return;
    const top = row.y + tune.pdHitPx * 0.55;
    if (fromY <= top) return;
    ctx.save();
    ctx.globalAlpha = Math.min(1, tune.pdStemOpacity / 100);
    ctx.lineWidth = tune.pdStemWidth;
    hits.forEach((hit, i) => {
      const x = row.xs[i];
      if (!Number.isFinite(x)) return;
      ctx.strokeStyle = hit.color;
      ctx.beginPath();
      ctx.moveTo(x, fromY);
      stemTip(ctx, x, fromY, row.glyphXs[i], top, tune.pdHitPx);
      ctx.stroke();
    });
    ctx.restore();
  }

  /** Each visible hit's stem: from the plot's bottom down to its glyph pair, in the hit's ink. */
  private paintHitStems(
    ctx: CanvasRenderingContext2D, geo: EphemerisGeometry, hits: readonly EphemerisLaneHit[], xs: readonly number[],
    glyphXs: readonly number[], y: number, tune: LaneTune,
  ) {
    if (!hits.length || tune.pdStemOpacity <= 0) return;
    ctx.globalAlpha = Math.min(1, tune.pdStemOpacity / 100);
    ctx.lineWidth = tune.pdStemWidth;
    hits.forEach((hit, i) => {
      const x = xs[i];
      if (!Number.isFinite(x)) return;
      ctx.strokeStyle = hit.color;
      ctx.beginPath();
      ctx.moveTo(x, geo.yBottom);
      stemTip(ctx, x, geo.yBottom, glyphXs[i], y - tune.pdHitPx * 0.55, tune.pdHitPx);
      ctx.stroke();
    });
    ctx.globalAlpha = 1;
  }

  /** Each visible hit's glyph pair on the marker line: aspect left of its date, promissor right. */
  private paintHits(ctx: CanvasRenderingContext2D, hits: readonly EphemerisLaneHit[], xs: readonly number[], y: number, tune: LaneTune, symbols: string, uiFont: string) {
    if (!hits.length) return;
    ctx.font = `${tune.pdHitPx}px ${symbols}`;
    // Set here: the canvas state otherwise carries whatever baseline the
    // plot's last painter left, which follows the visible planets.
    ctx.textBaseline = "middle";
    hits.forEach((hit, i) => {
      const x = xs[i];
      if (!Number.isFinite(x)) return;
      ctx.fillStyle = hit.color;
      ctx.textAlign = "right";
      ctx.fillText(hit.aspectGlyph, x - 1, y);
      ctx.textAlign = "left";
      if (hit.planetGlyph) ctx.fillText(hit.planetGlyph, x + 1, y);
      else if (hit.planetText) {
        ctx.font = `${tune.pdHitPx * 0.8}px ${uiFont}`;
        drawUiText(ctx, "fill", hit.planetText, x + 1, y, tune.pdHitPx * 0.8, this.spacing);
        ctx.font = `${tune.pdHitPx}px ${symbols}`;
      }
    });
    ctx.textAlign = "left";
  }

  /** A marker disc split evenly between the event's shown tags. */
  private marker(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, mark: EphemerisEventMark, coloring: EphemerisEventColoring, ink: string) {
    const tags = ephemerisShownTags(mark, coloring.hidden);
    const fills = tags.length ? tags.map((tag) => coloring.tagColor(tag.id)) : [ink];
    fills.forEach((fill, i) => {
      ctx.beginPath();
      if (fills.length > 1) ctx.moveTo(x, y);
      ctx.arc(x, y, r, -Math.PI / 2 + (i * 2 * Math.PI) / fills.length, -Math.PI / 2 + ((i + 1) * 2 * Math.PI) / fills.length);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    });
  }

  /** Several events too close to tell apart: one slim bar over the span
   * they cover (at least a little wider than a marker), split into their
   * colours in date order, the count on it when it fits, else just after it.
   * Returns its hit box (count included). */
  private bar(
    ctx: CanvasRenderingContext2D, members: readonly Placed[], y: number, r: number, tune: LaneTune, family: string,
    inkOf: (mark: EphemerisEventMark) => string, paper: string, muted: string,
  ): { left: number; top: number; right: number; bottom: number } {
    const h = Math.max(2, r * 2 * tune.clusterBarHeight);
    const x0 = members[0].x;
    const x1 = members[members.length - 1].x;
    const w = Math.max(r * 2 * tune.clusterBarMin, x1 - x0 + r * 1.2);
    const left = (x0 + x1) / 2 - w / 2;
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(left, y - h / 2, w, h, h / 2);
    ctx.clip();
    members.forEach((member, i) => {
      ctx.fillStyle = inkOf(member.mark);
      ctx.fillRect(left + (w * i) / members.length, y - h / 2, w / members.length + 0.5, h);
    });
    ctx.restore();
    let right = left + w;
    if (tune.clusterCount) {
      const label = String(members.length);
      const size = tune.textPx * 0.8;
      const spec = fontSpec(size, family, 600);
      ctx.font = spec;
      const key = `${spec}${uiTextSpacingKey(this.spacing)}\n${label}`;
      let labelW = this.countWidths.get(key);
      if (labelW === undefined) {
        labelW = measureUiText(ctx, label, size, this.spacing);
        this.countWidths.set(key, labelW);
      }
      if (labelW + 6 <= w && h >= size * 0.9) {
        ctx.textAlign = "center";
        ctx.fillStyle = paper;
        drawUiText(ctx, "fill", label, left + w / 2, y + 0.5, size, this.spacing);
        ctx.textAlign = "left";
      } else {
        ctx.fillStyle = muted;
        drawUiText(ctx, "fill", label, right + 4, y + 0.5, size, this.spacing);
        right += 4 + labelW;
      }
    }
    const slop = MARKER_SLOP + Math.max(0, r - h / 2);
    return { left: left - MARKER_SLOP, right: right + MARKER_SLOP, top: y - h / 2 - slop, bottom: y + h / 2 + slop };
  }

  /** Titles in rows, placed right to left: a crowded date steps its
   * neighbours one row further out; a title with no free row stays a marker. */
  private paintTitles(
    ctx: CanvasRenderingContext2D, geo: EphemerisGeometry, groups: readonly Placed[][], rowY: (row: number) => number, r: number, rows: number,
    tune: LaneTune, family: string, inkOf: (mark: EphemerisEventMark) => string, muted: string,
    hot: HoverPaint, hits: Hit[] | null, rowH: number,
  ) {
    const font = tune.textPx;
    const gap = font * 0.9;
    // A title may run past the plot into the ruler margin, up to the plate frame.
    const rowLeft = new Array<number>(rows + 1).fill(geo.w - geo.outer);
    const stems: { x: number; row: number }[] = [];
    const titleFont = fontSpec(font, family, 400);
    const hotTitleFont = fontSpec(font, family, hot.titleWeight);
    const dateFont = fontSpec(font * DATE_SCALE, family, 400);
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i];
      if (g.length > 1) {
        stems.push({ x: groupX(g), row: 0 });
        continue;
      }
      const { mark, x } = g[0];
      const widths = this.measure(ctx, mark, family, font);
      const start = x + r + 5;
      let row = -1;
      let withDate = false;
      // With the date first; if no row takes that, the title alone.
      for (const dated of tune.laneDates && mark.date ? [true, false] : [false]) {
        const w = widths.title + (dated ? widths.date : 0);
        for (let cand = 1; cand <= rows && row < 0; cand++) {
          const fits = start + w + gap <= rowLeft[cand];
          const crossed = stems.some((s) => s.row > cand && s.x > x && s.x < start + w + gap);
          if (fits && !crossed) row = cand;
        }
        if (row >= 0) {
          withDate = dated;
          break;
        }
      }
      // No row takes the whole title: the row with the most room before the
      // next title or a deeper stem, the title shortened with an ellipsis.
      let label = mark.name;
      let labelWidth = widths.title;
      if (row < 0) {
        let room = 0;
        for (let cand = 1; cand <= rows; cand++) {
          let limit = rowLeft[cand];
          for (const s of stems) if (s.row > cand && s.x > x) limit = Math.min(limit, s.x);
          const free = limit - gap - start;
          if (free > room) {
            room = free;
            row = cand;
          }
        }
        let keep = 0;
        while (keep < widths.chars.length && widths.prefix[keep] + widths.ellipsis <= room) keep++;
        if (row < 0 || keep < Math.min(MIN_TITLE_CHARS, widths.chars.length)) {
          stems.push({ x, row: 0 });
          continue;
        }
        label = `${widths.chars.slice(0, keep).join("").trimEnd()}${ELLIPSIS}`;
        labelWidth = widths.prefix[keep - 1] + widths.ellipsis;
      }
      rowLeft[row] = x - r;
      stems.push({ x, row });
      const fill = inkOf(mark);
      const isHot = isHotId(hot, mark.id);
      ctx.save();
      ctx.globalAlpha = 0.7;
      ctx.strokeStyle = fill;
      ctx.lineWidth = isHot ? hot.lineScale : 1;
      ctx.beginPath();
      ctx.moveTo(x, rowY(0));
      ctx.lineTo(x, rowY(row));
      ctx.lineTo(x + r + 2, rowY(row));
      ctx.stroke();
      ctx.restore();
      const titleWidth = label === mark.name && isHot && hot.titleWeight !== 400 ? widths.titleBold : labelWidth;
      ctx.font = isHot ? hotTitleFont : titleFont;
      ctx.fillStyle = fill;
      drawUiText(ctx, "fill", label, start, rowY(row) + 0.5, font, this.spacing);
      if (withDate) {
        ctx.font = dateFont;
        ctx.fillStyle = muted;
        drawUiText(ctx, "fill", `  ${mark.date}`, start + titleWidth, rowY(row) + 0.5, font * DATE_SCALE, this.spacing);
      }
      hits?.push({ id: mark.id, left: start, right: start + labelWidth + (withDate ? widths.date : 0),
        top: rowY(row) - rowH / 2, bottom: rowY(row) + rowH / 2 });
    }
  }
}
