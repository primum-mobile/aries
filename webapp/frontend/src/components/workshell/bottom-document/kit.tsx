// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The bottom-pane document's form kit (moved from the design lab's
// bottom-pane-kit.tsx; the mock imports this copy): every tile below the
// Speculum is built from it, in the Speculum's grammar (speculum-pane-table.tsx,
// `.aries-pane-*`). CSS: the `.aries-pane-doc-*` block in globals.css.
// RULES FOR A TILE FILE (tiles/<id>.ts; nothing else to read):
// - Default-export one TileDef. Only data mapping and kit configuration: no
//   CSS, no inline styles, no JSX/DOM, no imports besides this kit and types.
// - Never compute astrology values; move, drop or relabel payload cells only.
// - Never edit another tile, the kit, globals.css or tiles/index.ts.
// API
// TileDef = { id; span: {min, preferred} (tracks: it takes `preferred`, capped
//   at the grid; under `min` its fallback shows); blocks?: k (the single
//   section split into k equal side-by-side blocks, kept only while each has
//   >= 5 rows; chosen so they fit the span's fixed tracks; a grid narrower than
//   the span shows one block); family? (tiles of one family with the same
//   columns share column widths); build(payload) => Section[] (stacked, group
//   gap between) }.
// grid(source {columns, rows}, spec, options?) => GridSection. spec maps a
//   payload column id to an atom or {atom, frame?, rtl?, arabic?, heading?};
//   columns show in spec order. options: archetype "grid" | "ledger";
//   groupBy (rows grouped by row.meta.group, group gap between); hanging (the
//   first column on a group's first row only); filter(row); cell(id, cell, row)
//   (display rewrite, e.g. a unit moved to the heading; a cell's fullText is its hover).
// Atoms: lead (subject: glyph or short label, right-aligned, tight against the
//   next column; heading blank unless the payload says "#"); position
//   (longitude: number on the degree sign + sign column, one heading); house;
//   angle (figure-padded, side letter split off); time; date; number (floats
//   of > 6 decimals at 2); score (centred, ledger planet cells); glyph
//   (centred symbol value); pair (a cell's two glyph runs as first / second,
//   each glyph centred in a column of its own, the slash between; tight
//   against the next column); text (left, or right if rtl; arabic = Arabic face;
//   only text columns after the last non-text column take spare width).
// frame: a group-start line where consecutive framed columns differ.
// Ledger: GridSection {archetype: "ledger", columns: KCol[], groups: KGroup[]};
//   KRow {key, cells (one per column), label? (spans the columns before the
//   first line), sum? (sum line on score cells), strong?, current?}.
// List: {archetype: "list", groups: ListItem[][]}, ListItem {key, label,
//   atom (value format), value: payload cell}; no header row.
// Helpers: sectionOf(payload, id), cellText, isBlank, textCell(text).
// The kit decides: row unit (CSS: the Speculum's row, `--pane-doc-row`),
//   header, gaps, lines, alignment, padding, spare width (trailing text
//   first, else blank at the tile's end).
// Custom tile: render({framed, payload, payloads, styleKey, closeLabel,
//   onClose}) in place of build mounts one self-contained component that owns
//   its whole shell (kit TileTitle, aries-pane-doc-tile framed) at the width
//   of its tracks (CSS; it reads no width). A custom tile file may hold that
//   one element (JSX). fallback: the (kit) tile shown while the grid has fewer
//   tracks than span.min (defForTracks).
// Placement (placer.ts): tracks are CSS widths, heights the rendered ones; a
//   resize renders no tile and lays nothing out inside one (fixed tracks).
// Stage 1 of the app builds the Framed variant only; `framed` stays a kit
// input because the design lab paints both.

import * as React from "react";
import { X } from "lucide-react";

import { CellView } from "@/components/workshell/generic-table-view";
import { PaneToolbarButton } from "@/components/workshell/list-controls";
import { SYMBOL_FONT_CSS } from "@/lib/chart/symbol-font";
import type { GenericTableCell, GenericTableColumn, GenericTablePayload, GenericTableRow, InspectorSpeculumPrecision } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { LIST_ROW_CLASSES } from "@/lib/list-tokens";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import { cn } from "@/lib/utils";

import { createPlacer, type Placer } from "./placer";
import type { TrackMode } from "./track-mode";

// ---- Public types (what a tile file writes) ----

/** Column atoms: each has one look, alignment and width behaviour. */
export type Atom =
  | "lead" // the row's subject: glyph or short label, right-aligned, takes no spare width
  | "position" // ecliptic longitude: number on the degree sign + sign glyph column
  | "house" // house number, narrow, right-aligned
  | "angle" // other angular value, figure-padded; side letter in its own column
  | "time" | "date" | "number" // right-aligned tabular; raw floats shown at 2 decimals
  | "score" // ledger planet-column cells, centred under the glyph heading
  | "glyph" // a symbol value (ruler, aspect), centred
  | "pair" // two glyph runs as a pair (midpoints): first, slash, second, each in its own column, glyphs centred
  | "text"; // free text, left (or end-aligned when rtl): the only atom that takes spare width

export type KCol = {
  id: string;
  atom: Atom;
  /** Heading text (payload label); lead headings are always blank, as the Speculum's. */
  heading?: string;
  /** A heading the kit writes itself (not in the payload): its catalog key. */
  headingKey?: string;
  headingGlyph?: boolean;
  headingColorRole?: string | null;
  headingColorHex?: string | null;
  /** Coordinate frame / kind: a thin group-start line where it changes (as the Speculum). */
  frame?: string;
  /** text only: right-to-left script, aligned to the end. */
  rtl?: boolean;
  /** text only: the payload's Arabic font role, sized to keep one row unit. */
  arabic?: boolean;
};

export type KRow = {
  key: string;
  /** One payload cell per column (blank values are dropped by the kit). */
  cells: (GenericTableCell | undefined)[];
  current?: boolean;
  strong?: boolean;
  /** Ledger: a label across the columns before the first group-start line. */
  label?: GenericTableCell;
  /** Ledger: a sum line on the score cells. */
  sum?: boolean;
};

export type KGroup = { key: string; rows: KRow[] };

export type GridSection = {
  archetype: "grid" | "ledger";
  columns: KCol[];
  /** Row groups, separated by the group gap (one group: no gap). */
  groups: KGroup[];
  /** The group's subject (first column) on its first row only. */
  hanging?: boolean;
  /** No heading row: the values speak for themselves (Midpoints). */
  headless?: boolean;
};

export type ListItem = { key: string; label: string; atom: Exclude<Atom, "lead" | "score" | "glyph">; value?: GenericTableCell };
/** label | value, no header row; groups separated by the group gap. */
export type ListSection = { archetype: "list"; groups: ListItem[][] };

export type Section = GridSection | ListSection;

export type TileDef = {
  id: string;
  /** Tracks: the fewest it takes and the span it takes (capped at the grid). */
  span: { min: number; preferred: number };
  /** Split the (single) section into `k` side-by-side blocks (they fit the span's tracks). */
  blocks?: number;
  /** Each group of the (single) section its own column at its natural width
   * (heading repeated, widths shared through the reserve), in reading order
   * left to right, as many per line as fit the tile's width, then wrapped (CSS
   * flex wrap; the tile's width changes only when the track count does); the
   * tile takes every track at every track count. */
  groupColumns?: boolean;
  /** Tiles of one family (same columns) share column widths, so they align when stacked. */
  family?: string;
  build?: (payload: GenericTablePayload, context: BuildContext) => Section[];
  /** Custom tile: one self-contained component that owns its whole tile shell. */
  render?: (ctx: CustomContext) => React.ReactNode;
  /** The tile shown instead while the grid has fewer tracks than `span.min`
   * (a custom tile that cannot be narrower: its kit form). */
  fallback?: TileDef;
};

/** The tracks a grid has, as far as any tile's form depends on it (no span is wider). */
export const FORM_TRACKS = 2;

const narrowed = new WeakMap<TileDef, TileDef>();

/** The definition a grid of `tracks` shows for a tile: its fallback where it
 * cannot fit; one block where its span is capped (the same object each time). */
export function defForTracks(def: TileDef, tracks: number): TileDef {
  if (def.fallback && tracks < def.span.min) return def.fallback;
  if (!def.blocks || def.blocks < 2 || tracks >= def.span.preferred) return def;
  let one = narrowed.get(def);
  if (!one) narrowed.set(def, (one = { ...def, blocks: undefined }));
  return one;
}

/** What a tile's build may read besides its payload. */
export type BuildContext = {
  /** The interface language (a display rewrite of payload words, such as
   * sentence case, is only safe where it knows the language). */
  locale: string;
};

export type CustomContext = {
  /** The page's style (a key for a tile's own once-per-style reads). */
  styleKey?: string;
  framed: boolean;
  payload: GenericTablePayload;
  /** Every table payload of the document (a custom tile may read a second one). */
  payloads: Record<string, GenericTablePayload>;
  /** The title band's close button. */
  closeLabel: string;
  onClose?: () => void;
};

// ---- Payload helpers for tile files ----

const BLANK = new Set(["", "—", "--"]);

export const cellText = (cell?: GenericTableCell) =>
  cell ? (cell.runs?.length ? cell.runs.map((run) => run.text).join("") : `${cell.glyph ?? ""}${cell.text ?? ""}`).trim() : "";

export const isBlank = (cell?: GenericTableCell) =>
  !cell || (!cell.glyph && !cell.runs?.some((run) => run.glyph && run.text) && BLANK.has(cellText(cell)));

export const textCell = (text: string): GenericTableCell => ({ text });

export type ColSpec = Atom | (Partial<KCol> & { atom: Atom });

type TableLike = { columns: GenericTableColumn[]; rows: GenericTableRow[] };

/** A Grid from payload columns: `spec` lists the columns shown, in order, with their atoms. */
export function grid(source: TableLike, spec: Record<string, ColSpec>, options: {
  archetype?: "grid" | "ledger";
  /** Rows grouped by `row.meta.group`. */
  groupBy?: boolean;
  hanging?: boolean;
  /** No heading row (GridSection.headless). */
  headless?: boolean;
  filter?: (row: GenericTableRow) => boolean;
  /** Display-only cell rewrite (e.g. a unit moved into the heading); `fullText` is the cell's hover. */
  cell?: (columnId: string, cell: GenericTableCell | undefined, row: GenericTableRow) => GenericTableCell | undefined;
} = {}): GridSection {
  const ids = Object.keys(spec);
  const at = ids.map((id) => source.columns.findIndex((column) => column.id === id));
  const columns: KCol[] = ids.map((id, i) => {
    const s = spec[id];
    const base = typeof s === "string" ? { atom: s } : s;
    const column = source.columns[at[i]];
    return {
      id,
      heading: column?.label,
      headingGlyph: column?.headerGlyph,
      headingColorRole: column?.colorRole,
      headingColorHex: column?.colorHex,
      ...base,
    } as KCol;
  });
  const groups: KGroup[] = [];
  let last: unknown = Symbol("none");
  for (const row of source.rows) {
    if (options.filter && !options.filter(row)) continue;
    const group = options.groupBy ? row.meta?.group : 0;
    if (!groups.length || group !== last) groups.push({ key: `g${groups.length}:${row.id}`, rows: [] });
    last = group;
    groups[groups.length - 1].rows.push({
      key: String(row.id),
      cells: at.map((index, i) => {
        const cell = index >= 0 ? row.cells[index] : undefined;
        return options.cell ? options.cell(ids[i], cell, row) : cell;
      }),
      current: Boolean((row as { current?: boolean }).current),
      strong: row.emphasis === "strong",
    });
  }
  return { archetype: options.archetype ?? "grid", columns, groups, hanging: options.hanging, headless: options.headless };
}

export const sectionOf = (payload: GenericTablePayload, id: string) => payload.sections?.find((section) => section.id === id);

// ---- Formatting (display only) ----

const FIG = "\u2007";
const NUMBER_HEAD = /^([-+±−]?)[\u2007 ]*(\d+)([\s\S]*)$/;
/** A value's side letter before its padded number ("N 76°59'"), as the Speculum splits it. */
const SIDE = /^([A-Z])(?=[\u2007 \d])/;

/** Whole-unit digits of an angle text ("-\u20079°59'" → 1). */
function headDigits(text: string): number {
  const match = text.trim().match(NUMBER_HEAD);
  return match ? String(Number(match[2])).length : 0;
}

/** The angle text with its whole units right-aligned in `width` figures, sign first (the Speculum's form). */
function padAngle(text: string, width: number): string {
  const match = text.trim().match(NUMBER_HEAD);
  if (!match) return text.trim();
  const digits = String(Number(match[2]));
  return `${match[1]}${FIG.repeat(Math.max(0, width - digits.length))}${digits}${match[3]}`;
}

/** A raw float (more than six decimals) at two decimals; other numbers as sent. */
function displayNumber(text: string): string {
  const trimmed = text.trim();
  const match = trimmed.match(/^-?\d+\.(\d+)$/);
  return match && match[1].length > 6 ? Number(trimmed).toFixed(2) : trimmed;
}

const plainText = (cell: GenericTableCell) => (cell.runs?.length ? cell.runs.filter((run) => !run.glyph).map((run) => run.text).join("") : cell.text ?? "");

/** Number part (padded) and sign glyph part of a longitude cell. */
function splitPosition(cell: GenericTableCell): { number: GenericTableCell; sign?: GenericTableCell } {
  const glyphs = cell.runs?.filter((run) => run.glyph) ?? [];
  const text = padAngle(plainText(cell), 2);
  return {
    number: { ...cell, runs: undefined, glyph: undefined, text },
    sign: glyphs.length ? { runs: glyphs, exportText: cell.exportText } : undefined,
  };
}

// ---- Prepared sections ----

type Phys = { cls: string; node: React.ReactNode; sig: string; g?: boolean };

type PCol = {
  col: KCol;
  /** Physical cells: 2 for a longitude (number + sign) or a lettered angle. */
  phys: 1 | 2 | 3;
  letter: boolean;
  width: number;
  start: boolean;
  /** Spare-width padding before this column (never after the lead). */
  gap: boolean;
  /** A text column after the last non-text column: it takes the spare width. */
  fill: boolean;
};

export type Prepared =
  | { archetype: "grid" | "ledger"; cols: PCol[]; groups: KGroup[]; hanging: boolean; headless: boolean; hasText: boolean; gaps: number; labelSpan: number; shared?: KRow[] }
  | { archetype: "list"; groups: ListItem[][]; hasText: true; gaps: number };

export function prepare(section: Section): Prepared {
  if (section.archetype === "list") return { archetype: "list", groups: section.groups, hasText: true, gaps: 1 };
  const rows = section.groups.flatMap((group) => group.rows);
  const cols: PCol[] = section.columns.map((col, i) => {
    const values = rows.map((row) => row.cells[i]).filter((cell) => !isBlank(cell)) as GenericTableCell[];
    const letter = col.atom === "angle" && values.some((cell) => SIDE.test(plainText(cell)));
    const width = col.atom === "angle"
      ? Math.max(2, ...values.map((cell) => headDigits(plainText(cell).replace(SIDE, ""))))
      : 2;
    const prev = section.columns[i - 1];
    return {
      col,
      phys: col.atom === "pair" ? 3 : col.atom === "position" || letter ? 2 : 1,
      letter,
      width,
      start: Boolean(col.frame && prev?.frame && prev.frame !== col.frame),
      gap: i > 0 && prev?.atom !== "lead" && prev?.atom !== "pair",
      fill: col.atom === "text" && section.columns.slice(i + 1).every((next) => next.atom === "text"),
    };
  });
  const firstStart = cols.findIndex((pc) => pc.start);
  const labelSpan = cols.slice(0, firstStart < 0 ? cols.length : firstStart).reduce((sum, pc) => sum + pc.phys, 0);
  return {
    archetype: section.archetype,
    cols,
    groups: section.groups,
    hanging: Boolean(section.hanging),
    headless: Boolean(section.headless),
    hasText: cols.some((pc) => pc.fill),
    gaps: cols.filter((pc) => pc.gap).length,
    labelSpan,
  };
}

const FIT = "aries-pane-doc-fit";

/** Numeric atoms keep the regular face in a strong row, so their column stays
 * aligned on the degree sign (bold figures are wider); the row's emphasis
 * shows on its lead, text and glyph cells. */
const NUMERIC: ReadonlySet<Atom> = new Set(["position", "angle", "time", "date", "number", "house"]);

/** The physical cells of one value in one column. */
function physCells(pc: PCol, raw: GenericTableCell | undefined, precision: InspectorSpeculumPrecision, g: boolean): Phys[] {
  const numeric = NUMERIC.has(pc.col.atom);
  const plain = raw && numeric && raw.emphasis ? { ...raw, emphasis: undefined } : raw;
  const out = atomCells(pc, plain, precision, g);
  return numeric ? out.map((cell) => ({ ...cell, cls: cn(cell.cls, "aries-pane-doc-num") })) : out;
}

function atomCells(pc: PCol, raw: GenericTableCell | undefined, precision: InspectorSpeculumPrecision, g: boolean): Phys[] {
  const cell = isBlank(raw) ? undefined : raw;
  const sig = cell ? `${cellText(cell)}|${cell.colorRole ?? ""}` : "";
  const { atom } = pc.col;
  if (atom === "position") {
    const parts = cell ? splitPosition(cell) : null;
    return [
      { cls: cn(FIT, "text-right aries-pane-before-sign"), node: parts ? <CellView cell={parts.number} precision={precision} muteMarks /> : null, sig: parts ? cellText(parts.number) : "", g },
      { cls: cn(FIT, "aries-pane-sign"), node: parts?.sign ? <CellView cell={parts.sign} /> : null, sig: parts?.sign ? sig : "" },
    ];
  }
  if (atom === "angle") {
    const text = cell ? plainText(cell) : "";
    const letter = pc.letter ? text.match(SIDE)?.[1] : undefined;
    const number = cell ? { ...cell, runs: undefined, glyph: undefined, text: padAngle(letter ? text.slice(1) : text, pc.width) } : undefined;
    const value: Phys = { cls: cn(FIT, "text-right", pc.letter && "aries-pane-after-lead"), node: number ? <CellView cell={number} precision={precision} muteMarks /> : null, sig: number?.text ?? "", g: !pc.letter && g };
    return pc.letter ? [{ cls: cn(FIT, "aries-pane-lead"), node: letter ?? null, sig: letter ?? "", g }, value] : [value];
  }
  if (atom === "number") {
    const shown = cell ? { ...cell, text: displayNumber(cellText(cell)) } : undefined;
    return [{ cls: cn(FIT, "text-right"), node: shown ? <CellView cell={shown} /> : null, sig: shown?.text ?? "", g }];
  }
  if (atom === "pair") {
    const glyphs = cell?.runs?.filter((run) => run.glyph) ?? [];
    const part = (run: (typeof glyphs)[number] | undefined, cls: string, first = false): Phys => ({
      cls: cn(FIT, cls),
      node: run ? <CellView cell={{ runs: [run] }} /> : null,
      sig: run ? `${run.text}|${run.colorRole ?? ""}` : "",
      g: first && g,
    });
    if (glyphs.length !== 2) return [part(undefined, "aries-pane-doc-pair-a", true), part(undefined, "aries-pane-doc-pair-slash"), part(undefined, "aries-pane-doc-pair-b")];
    return [
      part(glyphs[0], "aries-pane-doc-pair-a", true),
      { cls: cn(FIT, "aries-pane-doc-pair-slash"), node: "/", sig: "/" },
      part(glyphs[1], "aries-pane-doc-pair-b"),
    ];
  }
  if (atom === "lead") {
    const shown = cell?.voidOfCourse ? { ...cell, voidOfCourse: false } : cell;
    return [{ cls: cn(FIT, "aries-pane-doc-lead text-right"), node: shown ? <CellView cell={{ ...shown, align: undefined }} /> : null, sig, g }];
  }
  if (atom === "text") {
    return [{ cls: cn(pc.col.rtl ? "text-right" : "text-left", pc.col.arabic && "aries-pane-doc-arabic", !pc.fill && FIT), node: cell ? <CellView cell={{ ...cell, align: undefined }} /> : null, sig, g }];
  }
  const centred = atom === "score" || atom === "glyph";
  return [{
    cls: cn(FIT, centred ? "text-center" : "text-right", atom === "score" && cell?.emphasis === "strong" && "aries-pane-doc-win"),
    node: cell ? <CellView cell={{ ...cell, align: undefined }} /> : null,
    sig,
    g,
  }];
}

/** A cell's content in a box of one line (1em, centred): no face or fallback
 * font in it can make its row taller than the row unit. */
function Fit({ children }: { children: React.ReactNode }) {
  return children === null || children === undefined || children === false ? null : <span className="aries-pane-doc-c">{children}</span>;
}

const alignOf = (atom: Atom, rtl?: boolean) =>
  atom === "text" ? (rtl ? "text-right" : "text-left") : atom === "score" || atom === "glyph" || atom === "pair" ? "text-center" : "text-right";

function Heading({ col }: { col: KCol }) {
  const t = useT();
  if (col.headingKey) return <span>{t(col.headingKey)}</span>;
  if (!col.heading || (col.atom === "lead" && col.heading !== "#")) return null;
  return (
    <span style={col.headingGlyph ? { fontFamily: SYMBOL_FONT_CSS, color: semanticChartColor(col.headingColorRole, col.headingColorHex) } : undefined}>
      {col.heading}
    </span>
  );
}

// ---- Blocks ----

type Entry = { kind: "row"; row: KRow; lead: boolean } | { kind: "gap"; key: string };

/** Groups into k blocks of (nearly) equal rows, breaking at a group boundary
 * where the block has no room for two more rows, else inside the group (a
 * hanging lead then repeats on the continuation's first row). A gap counts
 * as `gapWeight` rows. */
export function splitBlocks(groups: KGroup[], k: number, gapWeight: number): Entry[][] {
  const flat = (): Entry[][] => [groups.flatMap((group, gi) => [
    ...(gi ? [{ kind: "gap", key: `gap:${group.key}` } as Entry] : []),
    ...group.rows.map((row, i) => ({ kind: "row", row, lead: i === 0 }) as Entry),
  ])];
  if (k <= 1) return flat();
  const total = groups.reduce((sum, group) => sum + group.rows.length, 0);
  for (let target = Math.ceil(total / k); target <= total; target += 1) {
    const blocks: Entry[][] = [[]];
    let used = 0;
    const next = () => { blocks.push([]); used = 0; };
    for (const group of groups) {
      if (used > 0) {
        const room = target - used - gapWeight;
        if (room < Math.min(2, group.rows.length) - 0.5) next();
        else { blocks[blocks.length - 1].push({ kind: "gap", key: `gap:${group.key}` }); used += gapWeight; }
      }
      group.rows.forEach((row, i) => {
        let lead = i === 0;
        if (used + 1 > target + 0.5) { next(); lead = true; }
        blocks[blocks.length - 1].push({ kind: "row", row, lead });
        used += 1;
      });
    }
    const out = blocks.filter((block) => block.length);
    if (out.length <= k) return out;
  }
  return flat();
}

/** A group gap in row units (0.6667em against a row of about 2em), for splitting blocks. */
const GAP_ROWS = 1 / 3;
/** The fewest rows a block keeps; a split that leaves fewer stays one block. */
const MIN_BLOCK_ROWS = 5;

/** Each section's blocks: the tile's `k` side by side for a single grid
 * section (each at least five rows), else one. Worked out once per build. */
function blocksOf(prepared: Prepared[], k: number, groupColumns = false): Entry[][][] {
  return prepared.map((p) => {
    if (p.archetype === "list") return [[]];
    if (groupColumns && prepared.length === 1) {
      return p.groups.map((group) => group.rows.map((row, i) => ({ kind: "row", row, lead: i === 0 }) as Entry));
    }
    if (k < 2 || prepared.length !== 1) return splitBlocks(p.groups, 1, GAP_ROWS);
    const split = splitBlocks(p.groups, k, GAP_ROWS);
    const fewest = Math.min(...split.map((entries) => entries.filter((entry) => entry.kind === "row").length));
    return split.length === k && fewest >= MIN_BLOCK_ROWS ? split : splitBlocks(p.groups, 1, GAP_ROWS);
  });
}

// ---- Rendering ----

function GridBlock({ p, entries, reserve, precision }: {
  p: Extract<Prepared, { archetype: "grid" | "ledger" }>;
  entries: Entry[];
  reserve?: Reserve;
  precision: InspectorSpeculumPrecision;
}) {
  const gapCells = () => p.cols.flatMap((pc) => Array.from({ length: pc.phys }, (_, j) => (
    <td key={`${pc.col.id}:${j}`} data-g={pc.gap && j === 0 ? "" : undefined} />
  )));
  return (
    <table className="aries-pane-table aries-pane-doc-table" data-fill={p.hasText ? "" : undefined}>
      {p.headless ? null : <thead>
        <tr>
          {p.cols.map((pc) => (
            <th
              key={pc.col.id}
              colSpan={pc.phys > 1 ? pc.phys : undefined}
              title={pc.col.atom === "lead" || pc.col.headingKey ? undefined : pc.col.heading}
              data-g={pc.gap ? "" : undefined}
              className={cn(alignOf(pc.col.atom, pc.col.rtl), pc.start && "aries-pane-doc-start", !pc.fill && FIT)}
            >
              <Fit><Heading col={pc.col} /></Fit>
            </th>
          ))}
        </tr>
      </thead>}
      <tbody>
        {reserve ? (
          <tr data-pane-reserve="" aria-hidden>
            {reserve.map((column, i) => (
              <td key={i} data-g={column.g ? "" : undefined} className={column.cls}>
                <span className="aries-pane-reserve">{[...column.forms.entries()].map(([key, node]) => <span key={key}>{node}</span>)}</span>
              </td>
            ))}
          </tr>
        ) : null}
        {reserve?.labels ? (
          <tr data-pane-reserve="" aria-hidden>
            <td colSpan={p.labelSpan} className="text-left"><span className="aries-pane-reserve">{[...reserve.labels.entries()].map(([key, node]) => <span key={key}>{node}</span>)}</span></td>
          </tr>
        ) : null}
        {entries.map((entry) => {
          if (entry.kind === "gap") return <tr key={entry.key} data-pane-gap="" aria-hidden>{gapCells()}</tr>;
          const { row } = entry;
          const cells: React.ReactNode[] = [];
          let skip = 0;
          if (row.label) {
            cells.push(<td key="label" colSpan={p.labelSpan} className="text-left"><Fit><CellView cell={row.label} /></Fit></td>);
            skip = p.labelSpan;
          }
          let physIndex = 0;
          p.cols.forEach((pc, ci) => {
            const hidden = p.hanging && ci === 0 && !entry.lead;
            const phys = physCells(pc, hidden ? undefined : row.cells[ci], precision, pc.gap);
            phys.forEach((cell, j) => {
              if (physIndex++ < skip) return;
              cells.push(
                <td key={`${pc.col.id}:${j}`} data-g={cell.g ? "" : undefined} title={j === 0 ? row.cells[ci]?.fullText : undefined} className={cn(cell.cls, row.sum && pc.col.atom === "score" && "aries-pane-doc-sum")}>
                  <Fit>{cell.node}</Fit>
                </td>,
              );
            });
          });
          return (
            <tr
              key={row.key}
              data-pane-row=""
              data-k-row=""
              data-row-id={row.key}
              className={cn(LIST_ROW_CLASSES.hover, row.current && LIST_ROW_CLASSES.current, row.strong && "font-semibold")}
            >
              {cells}
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function ListBlock({ p, precision }: { p: Extract<Prepared, { archetype: "list" }>; precision: InspectorSpeculumPrecision }) {
  const value = (item: ListItem): [React.ReactNode, React.ReactNode] => {
    const cell = isBlank(item.value) ? undefined : item.value;
    if (!cell) return [null, null];
    if (item.atom === "position") {
      const parts = splitPosition(cell);
      return [<CellView key="n" cell={parts.number} precision={precision} muteMarks />, parts.sign ? <CellView key="s" cell={parts.sign} /> : null];
    }
    if (item.atom === "angle") return [<CellView key="n" cell={{ ...cell, runs: undefined, text: padAngle(plainText(cell), 2) }} precision={precision} muteMarks />, null];
    if (item.atom === "number") return [<CellView key="n" cell={{ ...cell, text: displayNumber(cellText(cell)) }} />, null];
    return [<CellView key="n" cell={{ ...cell, align: undefined }} />, null];
  };
  return (
    <table className="aries-pane-table aries-pane-doc-table" data-fill="">
      <tbody>
        {p.groups.flatMap((group, gi) => [
          ...(gi ? [<tr key={`gap:${gi}`} data-pane-gap="" aria-hidden><td /><td data-g="" /><td /></tr>] : []),
          ...group.map((item) => {
            const [number, sign] = value(item);
            return (
              <tr key={item.key} data-pane-row="" data-k-row="" className={LIST_ROW_CLASSES.hover}>
                <td className="text-left"><Fit>{item.label}</Fit></td>
                <td data-g="" className={cn(FIT, "text-right aries-pane-before-sign")}><Fit>{number}</Fit></td>
                <td className={cn(FIT, "aries-pane-sign")}><Fit>{sign}</Fit></td>
              </tr>
            );
          }),
        ])}
      </tbody>
    </table>
  );
}

type Reserve = { forms: Map<string, React.ReactNode>; cls: string; g: boolean }[] & { labels?: Map<string, React.ReactNode> };

/** Every distinct form of every physical cell (in its column's cell class, so
 * the same face, size and padding), for the blocks' shared column widths. */
function reserveOf(p: Extract<Prepared, { archetype: "grid" | "ledger" }>, precision: InspectorSpeculumPrecision): Reserve {
  const out: Reserve = [];
  const rows = [...p.groups.flatMap((group) => group.rows), ...(p.shared ?? [])];
  for (const row of rows) {
    if (row.label && p.shared) {
      out.labels ??= new Map();
      out.labels.set(cellText(row.label), <CellView cell={row.label} />);
    }
    let index = 0;
    p.cols.forEach((pc, ci) => {
      for (const cell of physCells(pc, row.cells[ci], precision, pc.gap)) {
        out[index] ??= { forms: new Map(), cls: cell.cls, g: Boolean(cell.g) };
        if (cell.sig && !out[index].forms.has(cell.sig)) out[index].forms.set(cell.sig, cell.node);
        index += 1;
      }
    });
  }
  return out;
}

/** One section: its blocks side by side (dividers in Framed); without a text column the spare width stays at the tile's end. */
export const SectionView = React.memo(function SectionView({ p, blocks, precision, columns }: {
  p: Prepared;
  blocks: Entry[][];
  precision: InspectorSpeculumPrecision;
  /** Group columns: each block at its natural width, wrapped at the tile's width (lines in CSS). */
  columns?: boolean;
}) {
  const reserve = React.useMemo(() => (p.archetype !== "list" && (blocks.length > 1 || p.shared) ? reserveOf(p, precision) : undefined), [p, blocks.length, precision]);
  return (
    <div className="aries-pane-doc-sec" data-fill={p.hasText ? "" : undefined}>
      <div className="aries-pane-doc-blocks" data-columns={columns ? "" : undefined}>
        {p.archetype === "list" ? (
          <div className="aries-pane-doc-block"><ListBlock p={p} precision={precision} /></div>
        ) : blocks.map((entries, i) => (
          <React.Fragment key={i}>
            {i && !columns ? <div className="aries-pane-doc-divider" aria-hidden /> : null}
            <div className="aries-pane-doc-block" data-natural={columns && i === 0 ? 0 : undefined}><GridBlock p={p} entries={entries} reserve={reserve} precision={precision} /></div>
          </React.Fragment>
        ))}
      </div>
    </div>
  );
});

// ---- Tile shell ----

export function TileTitle({ title, closeLabel, onClose, controls, extra }: {
  title: string;
  closeLabel: string;
  onClose?: () => void;
  /** The table's own controls (a topic, a search), between title and close. */
  controls?: React.ReactNode;
  /** A custom tile's line beside the title, in the title role (the Moon line). */
  extra?: React.ReactNode;
}) {
  return (
    <div className="aries-pane-doc-band">
      <div className="aries-pane-item-title"><span>{title}</span>{extra}</div>
      {controls ? <div className="aries-pane-doc-controls">{controls}</div> : null}
      <PaneToolbarButton type="button" square appearance="ghost" aria-label={closeLabel} title={closeLabel} onClick={onClose} className="border-transparent hover:border-transparent aries-pane-doc-close">
        <X className="size-[var(--aries-control-icon-size)]" strokeWidth={1.5} />
      </PaneToolbarButton>
    </div>
  );
}

export type BuiltTile = {
  def: TileDef;
  title: string;
  prepared: Prepared[];
  /** Each section's blocks (the tile's `blocks`, else one). */
  blocks: Entry[][][];
  /** Group columns (`groupColumns`): the tile takes every track. */
  fullWidth?: boolean;
  payload: GenericTablePayload;
  payloads: Record<string, GenericTablePayload>;
};

export function buildTile(def: TileDef, payload: GenericTablePayload, title: string, payloads: Record<string, GenericTablePayload> = {}, locale = "en"): BuiltTile {
  const prepared = def.build ? def.build(payload, { locale }).map(prepare) : [];
  const columns = Boolean(def.groupColumns) && prepared.length === 1 && prepared[0].archetype !== "list";
  const blocks = blocksOf(prepared, def.blocks ?? 1, columns);
  return { def, title, prepared, blocks, fullWidth: columns || undefined, payload, payloads };
}

const isGridPrepared = (p?: Prepared): p is Extract<Prepared, { archetype: "grid" | "ledger" }> => Boolean(p && p.archetype !== "list");

/** One family's members linked: each grid member gets the others' rows as its
 * width reserve, so their columns and lines align when stacked in the same
 * tracks. New tile objects for the linked members; the inputs are not touched. */
export function linkFamilyMembers(members: BuiltTile[]): BuiltTile[] {
  const grids = members.map((tile) => tile.prepared[0]).filter(isGridPrepared);
  const shape = (p: Extract<Prepared, { archetype: "grid" | "ledger" }>) => p.cols.map((pc) => `${pc.col.atom}:${pc.phys}`).join(",");
  if (grids.length < 2 || grids.length !== members.length || grids.some((p) => shape(p) !== shape(grids[0]))) return members;
  return members.map((tile, i) => {
    const own = grids[i];
    const shared = grids.filter((other) => other !== own).flatMap((other) => other.groups.flatMap((group) => group.rows));
    return { ...tile, prepared: [{ ...own, shared }, ...tile.prepared.slice(1)] };
  });
}

/** Tiles of one family whose single sections have the same column atoms
 * share a width reserve (each other's rows and labels), so their columns and
 * lines align when they are stacked in the same tracks. */
export function linkFamilies(tiles: BuiltTile[]): BuiltTile[] {
  const families = new Map<string, BuiltTile[]>();
  for (const tile of tiles) if (tile.def.family) families.set(tile.def.family, [...(families.get(tile.def.family) ?? []), tile]);
  const linked = new Map<BuiltTile, BuiltTile>();
  for (const members of families.values()) linkFamilyMembers(members).forEach((tile, i) => linked.set(members[i], tile));
  return tiles.map((tile) => linked.get(tile) ?? tile);
}

// ---- Tiles ----

let renderProbe: ((id: string) => void) | null = null;

/** Tests only: hears every render of a tile (the render-count contract). */
export function setTileRenderProbe(probe: ((id: string) => void) | null) {
  renderProbe = probe;
}

/** A full-width tile's span before the placer caps it at the grid's tracks. */
const FULL_SPAN = 1000;

/** A kit tile: its title band and its sections. It reads no width: the grid's
 * CSS sizes it at its tracks, the placer moves it (placer.ts). */
export const TileView = React.memo(function TileView({ tile, framed, precision, closeLabel, onClose, controls, span }: {
  tile: BuiltTile;
  framed: boolean;
  precision: InspectorSpeculumPrecision;
  closeLabel: string;
  onClose?: () => void;
  controls?: React.ReactNode;
  /** Tracks it takes (default its definition's; the grid caps it). */
  span?: number;
}) {
  renderProbe?.(tile.def.id);
  const { fullWidth } = tile;
  const sections = tile.prepared.map((p, i) => (
    <SectionView key={i} p={p} blocks={tile.blocks[i]} precision={precision} columns={fullWidth} />
  ));
  return (
    <section
      className="aries-pane-doc-tile"
      data-doc-tile={tile.def.id}
      data-span={span ?? (fullWidth ? FULL_SPAN : tile.def.span.preferred)}
      data-full-width={fullWidth ? "" : undefined}
      data-framed={framed ? "" : undefined}
      data-blocks={tile.blocks[0]?.length ?? 1}
    >
      <TileTitle title={tile.title} closeLabel={closeLabel} onClose={onClose} controls={controls} />
      <div className="aries-pane-doc-body">
        {fullWidth ? sections : (
          // Its content at its natural width: the tracks it takes (placer.ts), its 1 px frame each side added.
          <div className="aries-pane-doc-natural" data-natural={framed ? 2 : 0}>{sections}</div>
        )}
      </div>
    </section>
  );
});

/** A custom tile in the grid: its own component, at the width of its tracks. */
export const CustomTileView = React.memo(function CustomTileView({ tile, framed, styleKey = "", closeLabel = "", onClose, span }: {
  tile: BuiltTile;
  framed: boolean;
  styleKey?: string;
  closeLabel?: string;
  onClose?: () => void;
  span?: number;
}) {
  renderProbe?.(tile.def.id);
  return (
    <div className="aries-pane-doc-custom" data-doc-tile={tile.def.id} data-span={span ?? tile.def.span.preferred} data-framed={framed ? "" : undefined} data-blocks={1}>
      {/* Its width (the custom tiles' constant one), the tracks it takes (placer.ts); the component fills its tracks. */}
      <div className="aries-pane-doc-natural-wide" data-natural={0} aria-hidden />
      {tile.def.render?.({ styleKey, framed, payload: tile.payload, payloads: tile.payloads, closeLabel, onClose })}
    </div>
  );
});

/** The tiles' grid: its children (each with `data-doc-tile` and `data-span`)
 * are placed by `placer`; `track` is the dev panel's variant (fixed tracks,
 * else a share of the grid's width). Two empty probes: the grid's width and
 * one fixed track. */
export function DocGrid({ placer, track, trackPx, children }: {
  placer: Placer;
  track: TrackMode;
  /** The track's width in px at the 12 px base (the dev panel's); default the CSS one. */
  trackPx?: number;
  children: React.ReactNode;
}) {
  const gridRef = React.useRef<HTMLDivElement>(null);
  const widthRef = React.useRef<HTMLDivElement>(null);
  const trackRef = React.useRef<HTMLDivElement>(null);
  React.useLayoutEffect(() => {
    if (!gridRef.current || !widthRef.current || !trackRef.current) return;
    placer.attach(gridRef.current, widthRef.current, trackRef.current);
    return () => placer.detach();
  }, [placer]);
  // Every commit of the grid: its tiles as they are now, placed before paint.
  React.useLayoutEffect(() => { placer.sync(); });
  return (
    <div
      ref={gridRef}
      className="aries-pane-doc-grid"
      data-track={track}
      style={trackPx ? ({ "--pane-doc-track-fixed": `calc(${trackPx}em / 12)` } as React.CSSProperties) : undefined}
    >
      <div ref={widthRef} className="aries-pane-doc-probe" data-probe="width" aria-hidden />
      <div ref={trackRef} className="aries-pane-doc-probe" data-probe="track" aria-hidden />
      {children}
    </div>
  );
}

/** The design lab's grid: the app's tiles and placer, every tile at its own (or the given) span. */
export function Masonry({ tiles, framed, precision, spans, track = "fixed" }: {
  tiles: BuiltTile[];
  framed: boolean;
  precision: InspectorSpeculumPrecision;
  /** Span overrides by tile id (a mockup control), capped at the grid. */
  spans?: Record<string, number>;
  track?: TrackMode;
}) {
  const t = useT();
  const [placer] = React.useState(() => createPlacer({ gap: DOC_GAP }));
  return (
    <DocGrid placer={placer} track={track}>
      {tiles.map((tile) => (tile.def.render ? (
        <CustomTileView key={tile.def.id} tile={tile} framed={framed} closeLabel={t("bottomPane.close")} span={spans?.[tile.def.id]} />
      ) : (
        <TileView key={tile.def.id} tile={tile} framed={framed} precision={precision} closeLabel={t("bottomPane.close")} span={spans?.[tile.def.id]} />
      )))}
    </DocGrid>
  );
}

/** The gutter between tiles, across and down (px; `--pane-doc-gap` in globals.css). */
export const DOC_GAP = 12;

// ---- Fonts ----

let fontGeneration = 0;
const fontListeners = new Set<() => void>();
let fontsHooked = false;

function bumpFonts() {
  fontGeneration += 1;
  for (const listener of fontListeners) listener();
}

function subscribeFonts(listener: () => void) {
  if (!fontsHooked && typeof document !== "undefined" && document.fonts) {
    fontsHooked = true;
    document.fonts.addEventListener("loadingdone", bumpFonts);
    void document.fonts.ready.then(bumpFonts);
  }
  fontListeners.add(listener);
  return () => { fontListeners.delete(listener); };
}

/** A count of finished font loads: part of every width and row-unit cache key. */
export function useFontGeneration(): number {
  return React.useSyncExternalStore(subscribeFonts, () => fontGeneration, () => 0);
}

// ---- Rail (sticky tabs, scroll-spy) ----

/** The tab rail: "Speculum" and one tab per tile, in document order; the
 * pane's own actions at its trailing end. The tab of the section in view is
 * marked by the scroll-spy (DOM only: a scroll renders nothing). `lead` is
 * the rail's leading slot (the chart's name, date and kind go there). */
export const Rail = React.memo(function Rail({ ids, titles, onPick, railRef, actions, label, lead }: {
  ids: string[];
  titles: Record<string, string>;
  onPick: (id: string) => void;
  railRef: React.RefObject<HTMLDivElement | null>;
  actions?: React.ReactNode;
  label?: string;
  lead?: React.ReactNode;
}) {
  return (
    <div className="aries-pane-doc-rail" data-doc-rail="">
      {lead}
      <div ref={railRef} className="aries-pane-doc-tabs" role="tablist" aria-label={label}>
        {ids.map((id, i) => (
          <button key={id} type="button" role="tab" data-tab={id} aria-selected={i === 0} className="aries-pane-doc-tab" onClick={() => onPick(id)}>
            {titles[id]}
          </button>
        ))}
      </div>
      {actions ? <div className="aries-pane-doc-actions">{actions}</div> : null}
    </div>
  );
});

/** Where everything the scroll path needs sits, in the scroller's content
 * coordinates (independent of a sideways scroll): each section's top and
 * bottom in document order, the rail's lower edge below the scroller's top,
 * and each tab's extent in its strip. Read after a re-pack or a size change,
 * never in a scroll frame. */
export type DocPositions = {
  tiles: { id: string; top: number; bottom: number }[];
  /** The rail's lower edge, from the scroller's top. */
  rail: number;
  tabs: Map<string, { left: number; right: number }>;
  /** The tab strip's visible width. */
  strip: number;
};

/** One batch of reads (one layout, no writes between). */
export function readDocPositions(scroller: HTMLElement, rail: HTMLElement | null): DocPositions {
  const box = scroller.getBoundingClientRect();
  const scrollTop = scroller.scrollTop;
  const tiles = [...scroller.querySelectorAll<HTMLElement>("[data-doc-tile]")].map((tile) => {
    const rect = tile.getBoundingClientRect();
    return { id: tile.dataset.docTile!, top: rect.top - box.top + scrollTop, bottom: rect.bottom - box.top + scrollTop };
  });
  const tabs = new Map<string, { left: number; right: number }>();
  for (const tab of rail?.querySelectorAll<HTMLElement>("[data-tab]") ?? []) tabs.set(tab.dataset.tab!, { left: tab.offsetLeft, right: tab.offsetLeft + tab.offsetWidth });
  return {
    tiles,
    rail: (rail?.parentElement?.getBoundingClientRect().bottom ?? box.top) - box.top,
    tabs,
    strip: rail?.clientWidth ?? 0,
  };
}

/** The section under the rail's lower edge at `scrollTop` (first in document
 * order), else the nearest below: arithmetic on the positions. */
export function sectionAt(positions: DocPositions, scrollTop: number, gutter: number): string {
  const line = scrollTop + positions.rail + gutter + 2;
  let below = { id: "", top: Infinity };
  for (const tile of positions.tiles) {
    if (tile.top <= line && tile.bottom > line) return tile.id;
    if (tile.top > line && tile.top < below.top) below = { id: tile.id, top: tile.top };
  }
  return below.id;
}

/** How long a size must hold before the scroll-spy reads positions again. */
const SIZE_REST_MS = 120;

/** Scroll-spy: the tile under the rail's lower edge (first in document
 * order), else the nearest below; a click's target wins until a hand scroll.
 * `onActive` hears each change of the section in view; `onFrame` each scroll
 * frame (the host's scroll anchor). A scroll frame reads the scroll offset
 * only: positions come from `positions`, refreshed by the host after a
 * re-pack and here when a part of the document changes size. */
export function useScrollSpy(
  scrollerRef: React.RefObject<HTMLDivElement | null>,
  railRef: React.RefObject<HTMLDivElement | null>,
  picked: React.RefObject<string | null>,
  { gutter = 12, tabsKey = "", onActive, onFrame, positions: shared }: {
    gutter?: number;
    tabsKey?: string;
    onActive?: (id: string) => void;
    onFrame?: (scrollTop: number, positions: DocPositions) => void;
    /** The host's positions (it refreshes them after a re-pack). */
    positions?: { current: DocPositions | null };
  } = {},
) {
  const callbacks = React.useRef({ onActive, onFrame });
  React.useLayoutEffect(() => { callbacks.current = { onActive, onFrame }; });
  const own = React.useRef<DocPositions | null>(null);
  const positions = shared ?? own;
  React.useEffect(() => {
    const scroller = scrollerRef.current;
    const rail = railRef.current;
    if (!scroller || !rail) return;
    let frame = 0;
    let active = "";
    let scrolled = scroller.hasAttribute("data-scrolled");
    // Positions a size change made stale: read once the size rests (or on
    // the next scroll frame, if one comes first), never per resize frame.
    let stale = false;
    let rest = 0;
    const refresh = () => {
      stale = false;
      window.clearTimeout(rest);
      positions.current = readDocPositions(scroller, rail);
    };
    const scrollFrame = () => {
      frame = 0;
      if (stale) refresh();
      const pos = positions.current;
      const top = scroller.scrollTop;
      if (top > 0 !== scrolled) {
        scrolled = top > 0;
        scroller.toggleAttribute("data-scrolled", scrolled);
      }
      if (!pos) return;
      callbacks.current.onFrame?.(top, pos);
      const next = picked.current || sectionAt(pos, top, gutter);
      if (!next || next === active) return;
      active = next;
      // The tab into view (its extent from the positions, the strip's scroll offset).
      const extent = pos.tabs.get(next);
      const left = rail.scrollLeft;
      for (const tab of rail.querySelectorAll<HTMLElement>("[data-tab]")) tab.setAttribute("aria-selected", String(tab.dataset.tab === next));
      if (extent && (extent.left < left || extent.right > left + pos.strip)) rail.scrollTo({ left: Math.max(0, extent.left - pos.strip / 3), behavior: "smooth" });
      callbacks.current.onActive?.(next);
    };
    const onScroll = () => { if (!frame) frame = requestAnimationFrame(scrollFrame); };
    const onHand = () => { picked.current = null; };
    // A part of the document changed size (the Speculum's rows, the grid, the
    // pane): positions again once the size rests. A drag of a sidebar, the
    // window or the pane's edge resizes it every frame; reading every tile's
    // box there forced a layout of the whole document per frame.
    const sizes = new ResizeObserver(() => {
      stale = true;
      window.clearTimeout(rest);
      rest = window.setTimeout(() => { if (stale) { refresh(); onScroll(); } }, SIZE_REST_MS);
    });
    scroller.addEventListener("scroll", onScroll, { passive: true });
    scroller.addEventListener("wheel", onHand, { passive: true });
    scroller.addEventListener("pointerdown", onHand, { passive: true });
    scroller.addEventListener("keydown", onHand);
    const first = requestAnimationFrame(() => {
      // Observed from the next frame: this effect can run inside the placer's
      // observer callback (its flushSync of a new tile form flushes effects),
      // where a new observation of the scroller, shallower than the tiles
      // being delivered, would be left undelivered (the loop error).
      // Not the tiles' section: the placer reports its placements to the host
      // (onPlaced), and writes its height inside its own observer's callback.
      for (const child of scroller.children) if (!child.querySelector(".aries-pane-doc-grid")) sizes.observe(child);
      sizes.observe(scroller);
      if (!positions.current) refresh();
      scrollFrame();
    });
    return () => {
      sizes.disconnect();
      scroller.removeEventListener("scroll", onScroll);
      scroller.removeEventListener("wheel", onHand);
      scroller.removeEventListener("pointerdown", onHand);
      scroller.removeEventListener("keydown", onHand);
      cancelAnimationFrame(first);
      window.clearTimeout(rest);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [gutter, picked, positions, railRef, scrollerRef, tabsKey]);
}
