// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Lunar mansions: the scale with window (adapted from the design
// lab's lunar-mansions-study/scale-window.tsx, which now imports this copy).
// A custom tile, Framed: the title band holds the title and the Moon line
// (Moon glyph, its mansion's number, Arabic name, transliteration, the arc
// in and the arc to go); the 28-cell scale flush to the frame in three bands
// (numbers with the Moon's mansion filled; the seven planets, Asc and MC at
// their place in the fewest rows, at most 3; the twelve signs in their
// extents); under it a muted header and three rows (the mansion before, the
// focused one, the one after) that follow the pointer along the scale and
// return to the Moon's mansion when it leaves, wrapping 28 -> 1.
// Every position is the daemon's (`manzilScale`: the mansion frame, which can
// differ from the chart's); the rows are the table's own. Needs 2 tracks: at
// one track the kit list tile (lunar_mansions.ts) shows instead.
// The scale reads no width: every cell, glyph and line sits at a share of the
// tile's width and its bands at shares of its height (the row unit, CSS), so a
// resize renders nothing here. The glyphs are packed once, at the width of two
// fixed tracks (the narrowest the scale ever is), so they never collide wider.
// Stable under steps: the body rows never fewer than the most seen while
// mounted, the window's columns reserve every mansion's values and the widest
// body group seen. CSS: `.aries-pane-doc-lm-*` in globals.css.

import * as React from "react";

import { CellView } from "@/components/workshell/generic-table-view";
import type { GenericTableCell, GenericTablePayload, GenericTableRow, ManzilScalePayload } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { LIST_ROW_CLASSES } from "@/lib/list-tokens";
import { cn } from "@/lib/utils";

import { TileTitle, useFontGeneration, type TileDef } from "../kit";
import { packBodies, windowMansions } from "../lunar-scale-model";
import lunarMansionsList, { withAliases } from "./lunar_mansions";

type Body = ManzilScalePayload["bodies"][number];

type Mansion = {
  id: string;
  index: number;
  current: boolean;
  number?: GenericTableCell;
  arabic?: GenericTableCell;
  translit?: GenericTableCell;
  start?: GenericTableCell;
  stars?: GenericTableCell;
};

type Study = { mansions: Mansion[]; scale: ManzilScalePayload; headings: Record<string, string> };

/** The rows and the daemon's scale of one Lunar mansions payload (cells moved only). */
function studyOf(p: GenericTablePayload): Study | null {
  const scale = p.manzilScale;
  if (!scale || p.rows.length !== 28) return null;
  const col = (id: string) => p.columns.findIndex((column) => column.id === id);
  const C = { number: col("number"), arabic: col("arabic"), translit: col("transliteration"), start: col("start"), stars: col("stars") };
  const mansions = (p.rows as GenericTableRow[]).map((row, i) => ({
    id: String(row.id),
    index: Number(row.meta?.index ?? i + 1),
    current: Boolean((row as { current?: boolean }).current),
    number: row.cells[C.number],
    arabic: withAliases(row.cells[C.arabic], row, "aliasesAr"),
    translit: withAliases(row.cells[C.translit], row, "aliasesTranslit"),
    start: row.cells[C.start],
    stars: row.cells[C.stars],
  }));
  return { mansions, scale, headings: Object.fromEntries(p.columns.map((column) => [column.id, column.label])) };
}

const Fit = ({ children }: { children: React.ReactNode }) => <span className="aries-pane-doc-c">{children}</span>;
const textOf = (cell?: GenericTableCell) => <CellView cell={cell ? { ...cell, align: undefined } : undefined} />;

/** Glyphs of bodies, in mansion-frame order, one thin gap apart. */
function BodyGlyphs({ bodies }: { bodies: Body[] }) {
  if (!bodies.length) return null;
  return (
    <span className="aries-pane-doc-lm-glyphs">
      {[...bodies].sort((a, b) => a.fraction - b.fraction).map((body) => <span key={body.id}><CellView cell={body.cell} /></span>)}
    </span>
  );
}

// ---- The scale ----

/** Glyph widths, the packing width (two fixed tracks inside the frame) and
 * the row unit, per (style, glyph set): read once, never on a step. */
type GlyphMetrics = { widths: Record<string, number>; W: number; u: number };
const glyphMetricsCache = new Map<string, GlyphMetrics>();

/** Each hidden glyph box's width and the reference box (one layout for all). */
function readGlyphWidths(host: HTMLElement): GlyphMetrics {
  const widths: Record<string, number> = {};
  for (const el of host.querySelectorAll<HTMLElement>("[data-lm-measure]")) widths[el.dataset.lmMeasure!] = el.getBoundingClientRect().width;
  const ref = host.querySelector<HTMLElement>("[data-lm-reference]")?.getBoundingClientRect();
  return { widths, W: ref?.width ?? 0, u: ref?.height ?? 0 };
}

/** Glyph metrics for the packing (the scale is placed geometry, not a table):
 * from the cache, else one hidden read in the same commit, before paint. */
function useGlyphMetrics(bodies: Body[], styleKey: string) {
  const fonts = useFontGeneration();
  const ref = React.useRef<HTMLDivElement>(null);
  const sig = `${styleKey}|${fonts}|${bodies.map((b) => `${b.id}:${b.cell.glyph ?? b.cell.text ?? ""}`).join(",")}`;
  const [, setVersion] = React.useState(0);
  const metrics = glyphMetricsCache.get(sig);
  React.useLayoutEffect(() => {
    const host = ref.current;
    if (!host || glyphMetricsCache.has(sig)) return;
    glyphMetricsCache.set(sig, readGlyphWidths(host));
    setVersion((value) => value + 1);
  }, [sig]);
  const host = metrics ? null : (
    <div ref={ref} className="aries-pane-doc-lm-measure" aria-hidden>
      <span data-lm-reference="" className="aries-pane-doc-lm-reference" />
      {bodies.map((b) => <span key={b.id} data-lm-measure={b.id} className="aries-pane-doc-lm-glyph-box"><Fit><CellView cell={b.cell} /></Fit></span>)}
    </div>
  );
  return { metrics, host };
}

const MAX_BODY_ROWS = 3;
const NO_BODIES: Body[] = [];
/** The packing width and row unit before the first read (two 340 px tracks, a 24 px row). */
const FALLBACK = { W: 690, u: 24 };

type Pack = ReturnType<typeof packBodies<Body>>;

/** A share as a CSS percentage. */
const pct = (share: number) => `${share * 100}%`;

function Scale({ study, L, pack, W, host, focus, onFocus }: {
  study: Study;
  /** Body rows (the most seen while mounted). */
  L: number;
  pack: Pack;
  /** The width the glyphs were packed at (their places are shares of it). */
  W: number;
  /** The glyph-width probe, while the glyphs are not known yet. */
  host: React.ReactNode;
  focus: number | null; onFocus: (index: number | null) => void;
}) {
  const { mansions, scale } = study;
  const rows = 2 + L;
  const band = (k: number) => pct(k / rows);
  const cell = (i: number) => ({ left: pct(i / 28), width: pct(1 / 28) });
  const cur = scale.moon.index - 1;
  const last = scale.signs.length - 1;
  return (
    <div className="aries-pane-doc-lm-scale" style={{ height: `calc(${rows} * var(--pane-doc-row))` }} data-body-rows={L} onMouseLeave={() => onFocus(null)}>
      {host}
      {/* Fill: the Moon's mansion through the numbers and bodies bands; the hovered number cell. */}
      <span className="aries-pane-doc-lm-cur" style={{ ...cell(cur), top: 0, height: band(1 + L) }} />
      {focus !== null && focus - 1 !== cur ? (
        <span className="aries-pane-doc-lm-hover" style={{ ...cell(focus - 1), top: 0, height: band(1) }} />
      ) : null}
      {mansions.map((m, i) => (
        <span key={m.id} data-lm-num={m.index} className={cn("aries-pane-doc-lm-num", i !== cur && "aries-pane-doc-lm-muted")} style={{ ...cell(i), top: 0, height: band(1) }}>
          <Fit>{m.index}</Fit>
        </span>
      ))}
      {pack.placed.map(({ body, x, lane }) => (
        <span key={body.id} data-lm-body={body.id} className="aries-pane-doc-lm-glyph" style={{ left: pct(x / W), top: band(1 + lane), height: band(1) }}>
          <Fit><CellView cell={body.cell} /></Fit>
        </span>
      ))}
      {scale.signs.map((sign, i) => (
        <span key={sign.sign} className="aries-pane-doc-lm-sign" style={{ left: pct(sign.start), width: pct((i === last ? 1 : sign.end) - sign.start), top: band(1 + L), height: band(1) }}>
          <Fit><CellView cell={sign.cell} /></Fit>
        </span>
      ))}
      {/* Hit cells: one per mansion over the numbers and bodies bands. */}
      {mansions.map((m, i) => (
        <span
          key={`hit:${m.id}`}
          data-lm-hit={m.index}
          className="aries-pane-doc-lm-hit"
          style={{ ...cell(i), top: 0, height: band(1 + L) }}
          onMouseEnter={() => onFocus(m.index)}
        />
      ))}
      {/* Lines, each from line to line: band rules frame to frame; mansion
          dividers in the numbers band; quarter lines (after 7, 14, 21, the
          cardinal signs) top to bottom; sign dividers in the signs band.
          The top is the title band's rule, left and right the tile frame. */}
      <span className="aries-pane-doc-lm-rule" style={{ top: band(1) }} />
      <span className="aries-pane-doc-lm-rule" style={{ top: band(1 + L) }} />
      <span className="aries-pane-doc-lm-rule" data-edge="bottom" />
      {mansions.slice(1).map((m, i) => (
        <span key={`div:${m.id}`} className="aries-pane-doc-lm-divider" style={{ left: pct((i + 1) / 28), top: 0, height: (i + 1) % 7 === 0 ? "100%" : band(1) }} />
      ))}
      {scale.signs.slice(1).map((sign) => (sign.sign % 3 === 0 ? null : (
        <span key={`div:${sign.sign}`} className="aries-pane-doc-lm-divider" style={{ left: pct(sign.start), top: band(1 + L), height: band(1) }} />
      )))}
    </div>
  );
}

// ---- The window: header and three rows ----

type WCol = { id: string; align: "left" | "right"; arabic?: boolean; fill?: boolean; head?: string; render: (m: Mansion) => React.ReactNode;
  /** The cell's hover (a name's other spellings). */
  title?: (m: Mansion) => string | undefined };

const WindowRows = React.memo(function WindowRows({ study, cols, focus, widest }: { study: Study; cols: WCol[]; focus: number | null; widest: Body[] }) {
  const { mansions, scale } = study;
  const rows = windowMansions(focus, scale.moon.index).map((index) => mansions[index - 1]);
  const cls = (c: WCol) => cn(c.align === "right" ? "text-right" : "text-left", c.arabic && "aries-pane-doc-arabic", !c.fill && "aries-pane-doc-fit");
  return (
    <table className="aries-pane-table aries-pane-doc-table aries-pane-doc-lm-table" data-fill="">
      <thead>
        <tr>{cols.map((c) => <th key={c.id} className={cn(c.align === "right" ? "text-right" : "text-left", !c.fill && "aries-pane-doc-fit")}>{c.head ? <Fit><span className="aries-pane-doc-lm-muted">{c.head}</span></Fit> : null}</th>)}</tr>
      </thead>
      <tbody>
        {/* Width reserve: every mansion's value (and the widest body group seen), no height, so the columns hold still. */}
        <tr data-pane-reserve="" aria-hidden>
          {cols.map((c) => (
            <td key={c.id} className={cls(c)}>
              <span className="aries-pane-reserve">
                {mansions.map((m) => <span key={m.id}>{c.render(m)}</span>)}
                {c.id === "bodies" ? <span><BodyGlyphs bodies={widest} /></span> : null}
              </span>
            </td>
          ))}
        </tr>
        {rows.map((m, i) => (
          <tr
            key={i}
            data-pane-row=""
            data-k-row=""
            data-lm-row={m.index}
            className={cn(LIST_ROW_CLASSES.hover, m.current && LIST_ROW_CLASSES.current, i === 1 && focus !== null && !m.current && "aries-pane-doc-lm-focus")}
          >
            {cols.map((c) => <td key={c.id} className={cls(c)} title={c.title?.(m)}><Fit>{c.render(m)}</Fit></td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
});

const bodyWeight = (bodies: Body[]) => bodies.reduce((sum, b) => sum + (b.kind === "angle" ? 2 : 1), 0);

// ---- The tile ----

export function LunarScaleTile({ payload, styleKey = "", closeLabel, onClose }: {
  /** The Lunar mansions table payload (its rows and `manzilScale`). */
  payload: GenericTablePayload;
  /** The page's style (the glyph-width cache key). */
  styleKey?: string;
  closeLabel?: string;
  onClose?: () => void;
}) {
  const t = useT();
  const study = React.useMemo(() => studyOf(payload), [payload]);
  const [focus, setFocus] = React.useState<number | null>(null);
  const byMansion = React.useMemo(() => {
    const out = new Map<number, Body[]>();
    for (const body of study?.scale.bodies ?? []) out.set(body.index, [...(out.get(body.index) ?? []), body]);
    return out;
  }, [study]);
  // The widest body group seen while mounted: a step that splits it moves no column.
  const [widest, setWidest] = React.useState<Body[]>([]);
  let wider = widest;
  for (const group of byMansion.values()) if (bodyWeight(group) > bodyWeight(wider)) wider = group;
  if (wider !== widest) setWidest(wider);
  const bodies = study?.scale.bodies ?? NO_BODIES;
  const { metrics, host } = useGlyphMetrics(bodies, styleKey);
  const W = metrics?.W || FALLBACK.W;
  const gap = Math.max(2, Math.round((metrics?.u || FALLBACK.u) / 6));
  const pack = packBodies(bodies, (b) => b.fraction * W, (b) => metrics?.widths[b.id] ?? 12, W, MAX_BODY_ROWS, gap);
  // A step never takes a body row away (the tile keeps its height): the most
  // rows seen while mounted at this packing width. (Its first look packs every
  // glyph at the fallback width, as the scale always has before its glyphs
  // were known, so a reopen keeps the rows.)
  const [most, setMost] = React.useState(() => ({ W, bodies, rows: packBodies(bodies, (b) => b.fraction * W, () => 12, W, MAX_BODY_ROWS, gap).rows }));
  const before = most.W === W ? most.rows : 0;
  const L = Math.max(before, pack.rows);
  if (most.bodies !== bodies || most.W !== W || most.rows !== L) setMost({ W, bodies, rows: L });
  // The rows' columns follow the data only: a resize frame renders the scale, not the rows.
  const headings = study?.headings;
  const cols = React.useMemo<WCol[]>(() => [
    { id: "number", align: "right", render: (m) => <span className="aries-pane-doc-lm-tab">{m.index}</span> },
    { id: "arabic", align: "right", arabic: true, title: (m) => m.arabic?.fullText, render: (m) => <span lang="ar" dir="rtl">{textOf(m.arabic)}</span> },
    { id: "translit", align: "left", title: (m) => m.translit?.fullText, render: (m) => textOf(m.translit) },
    { id: "start", align: "right", head: headings?.start, render: (m) => <CellView cell={m.start} precision="minutes" muteMarks /> },
    { id: "bodies", align: "left", render: (m) => <BodyGlyphs bodies={byMansion.get(m.index) ?? []} /> },
    { id: "stars", align: "left", fill: true, head: headings?.stars, render: (m) => textOf(m.stars) },
  ], [byMansion, headings]);
  if (!study) return null;
  const { scale, mansions } = study;
  const current = mansions[scale.moon.index - 1];
  const moonLine = (
    <span className="aries-pane-doc-lm-moon" title={current?.stars?.text ?? undefined}>
      <span className="aries-pane-doc-lm-moon-glyph"><CellView cell={scale.moon.cell} /></span>
      <span className="aries-pane-doc-lm-tab">{scale.moon.index}</span>
      <span className="aries-pane-doc-lm-ar" lang="ar" dir="rtl">{textOf(current?.arabic)}</span>
      <span>{textOf(current?.translit)}</span>
      <span className="aries-pane-doc-lm-muted aries-pane-doc-lm-tab">{t("bottomPane.lunar.moonArc", { in: scale.moon.inText, left: scale.moon.leftText })}</span>
    </span>
  );
  return (
    <section className="aries-pane-doc-tile aries-pane-doc-lm" data-framed="">
      <TileTitle title={t("table.lunar_mansions")} closeLabel={closeLabel || t("bottomPane.close")} onClose={onClose} extra={moonLine} />
      <div className="aries-pane-doc-lm-body">
        <Scale study={study} L={L} pack={pack} W={W} host={host} focus={focus} onFocus={setFocus} />
        {/* Narrower than the window's columns, the rows scroll sideways under the scale. */}
        <div className="aries-pane-doc-lm-rows"><WindowRows study={study} cols={cols} focus={focus} widest={wider} /></div>
      </div>
    </section>
  );
}

const tile: TileDef = {
  id: "lunar_mansions",
  span: { min: 2, preferred: 2 },
  // A one-track pane: the kit list of the 28 mansions.
  fallback: lunarMansionsList,
  render: ({ payload, styleKey, closeLabel, onClose }) => (
    <LunarScaleTile payload={payload} styleKey={styleKey} closeLabel={closeLabel} onClose={onClose} />
  ),
};

export default tile;
