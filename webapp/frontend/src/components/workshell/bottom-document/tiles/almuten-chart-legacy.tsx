// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Almuten chart: the legacy boxes (adapted from the design
// lab's almuten-study/legacy-tile.tsx + LegacyView, which now import this
// copy). A custom tile: three framed boxes inside the tile frame, each with
// its own title and its own planet-glyph header (the repeated headers are the
// design):
// - Essential: subject, Longitude, Sun..Saturn dignity strings, Degree wins;
//   then Total shares and Total scores (winner bold, sum line on the scores);
// - Accidental: a 2x2 of mini-tables (House over Phase, Day ruler over Hour
//   ruler), each with its own planet header (Phase: Mars, Jupiter, Saturn);
// - Total: Essential scores, Accidental scores, Grand scores (sum line, winner bold).
// At 2 tracks the boxes stack; with 3 the Accidental box sits beside
// Essential (flex-wrap). Accidentals off: the payload sends only the
// essentials, so only the Essential box shows; an untimed chart's payload has
// no Asc/Fortune rows and no House/Day/Hour sections, so those leave too.
// Payload cells are moved and relabelled only; nothing is computed here.
// CSS: `.aries-pane-doc-alm-*` in globals.css.

import * as React from "react";

import { CellView } from "@/components/workshell/generic-table-view";
import { useTablePrecision } from "@/components/workshell/table-precision-menu";
import { SYMBOL_FONT_CSS } from "@/lib/chart/symbol-font";
import type { GenericTableCell, GenericTablePayload, GenericTableRow, GenericTableSection, InspectorSpeculumPrecision } from "@/lib/daemon/client";
import { useLocale, useT } from "@/lib/i18n/i18n";
import { LIST_ROW_CLASSES } from "@/lib/list-tokens";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import { cn } from "@/lib/utils";

import { TileTitle, cellText, sectionOf, type TileDef } from "../kit";
import almutenChartLedger from "./almuten_chart";

const PIDS = [0, 1, 2, 3, 4, 5, 6] as const;

type Planet = { pid: number; head: GenericTableCell };
type Place = { key: string; label?: GenericTableCell; lon?: GenericTableCell; comp: string[]; winCell?: GenericTableCell };
type Line = { key: string; label: string; values: (string | null)[]; winner: number[] };

export type AlmutenModel = {
  /** Box titles and headings, from the payload's own labels. */
  essentialTitle: string;
  totalTitle: string;
  longitude: string;
  degreeWins: string;
  planets: Planet[];
  places: Place[];
  shares?: Line;
  essential?: Line;
  /** Accidental mini-tables (house, phase, day ruler, hour ruler); null = not applicable. */
  accidental?: Line[];
  /** The Total box's rows, from the payload's totals section. */
  essentialTotal?: Line;
  accidentalTotal?: Line;
  grand?: Line;
};

const plain = (cell?: GenericTableCell) => cellText(cell);
const strongWinners = (cells: (GenericTableCell | undefined)[]) =>
  cells.map((cell, i) => (cell?.emphasis === "strong" ? i : -1)).filter((i) => i >= 0);

/** The display model of one Almuten chart payload (cells moved and relabelled only). */
export function almutenModel(p: GenericTablePayload, locale: string): AlmutenModel | null {
  const ess = sectionOf(p, "essentials");
  if (!ess) return null;
  // Sentence case from the payload's own words, in English only (German nouns keep their capitals).
  const sentence = (text: string) => (locale === "en" && text ? text.charAt(0) + text.slice(1).toLowerCase() : text);
  const ids = ess.columns.map((column) => column.id);
  const label = (id: string) => ess.columns.find((column) => column.id === id)?.label ?? "";
  const planetCells = (row?: GenericTableRow) => PIDS.map((pid) => row?.cells[ids.indexOf(`p${pid}`)]);
  const lineOf = (key: string, text: string, cells: (GenericTableCell | undefined)[]): Line => ({
    key,
    label: sentence(text),
    values: cells.map((cell) => (cell ? plain(cell) : null)),
    winner: strongWinners(cells),
  });
  const planets: Planet[] = PIDS.map((pid) => {
    const column = ess.columns.find((c) => c.id === `p${pid}`);
    return { pid, head: { glyph: column?.label ?? "", colorRole: column?.colorRole ?? undefined, color: column?.colorHex ?? undefined } };
  });
  const sigRows = ess.rows.filter((row) => !/:(shares|scores)$/.test(String(row.id)));
  const sharesRow = ess.rows.find((row) => String(row.id).endsWith(":shares"));
  const scoresRow = ess.rows.find((row) => String(row.id).endsWith(":scores"));
  const totals = sectionOf(p, "totals");
  const model: AlmutenModel = {
    essentialTitle: ess.title ?? label("sig"),
    totalTitle: totals?.title ?? "",
    longitude: label("lon"),
    degreeWins: sentence(label("degwins")),
    planets,
    places: sigRows.map((row) => ({
      key: String(row.id),
      label: row.cells[ids.indexOf("sig")],
      lon: row.cells[ids.indexOf("lon")],
      comp: PIDS.map((pid) => plain(row.cells[ids.indexOf(`p${pid}`)])),
      winCell: row.cells[ids.indexOf("degwins")],
    })),
    shares: sharesRow ? lineOf("shares", plain(sharesRow.cells[0]), planetCells(sharesRow)) : undefined,
    essential: scoresRow ? lineOf("essential", plain(scoresRow.cells[0]), planetCells(scoresRow)) : undefined,
  };
  // Accidentals only when the payload sends their sections (the option on).
  const accSections = (p.sections ?? []).filter((section: GenericTableSection) => section.id.startsWith("acc-"));
  if (accSections.length) {
    model.accidental = accSections.map((section) => {
      const cells: (GenericTableCell | undefined)[] = PIDS.map(() => undefined);
      section.columns.forEach((column, i) => {
        const pid = Number(column.id.replace(/^.*-p/, ""));
        cells[pid] = section.rows[0]?.cells[i];
      });
      return lineOf(section.id, section.title ?? section.id, cells);
    });
    const totalLine = (id: string) => {
      const row = totals?.rows.find((r) => r.id === id);
      return row ? lineOf(id, plain(row.cells[0]), PIDS.map((pid) => row.cells[pid + 1])) : undefined;
    };
    model.essentialTotal = totalLine("tot:ess");
    model.accidentalTotal = totalLine("tot:acc");
    model.grand = totalLine("tot:grand");
  }
  return model;
}

// ---- Cells ----

const FIT = "aries-pane-doc-fit";

function Fit({ children }: { children: React.ReactNode }) {
  return children === null || children === undefined || children === "" ? null : <span className="aries-pane-doc-c">{children}</span>;
}

function Glyph({ cell }: { cell: GenericTableCell }) {
  return <span style={{ fontFamily: SYMBOL_FONT_CSS, color: semanticChartColor(cell.colorRole, cell.color) }}>{cell.glyph}</span>;
}

const textCell = (text: string | null | undefined, emphasis?: "strong"): GenericTableCell => ({ text: text ?? "", emphasis });
const strong = (on: boolean) => (on ? ("strong" as const) : undefined);
const isWinner = (line: Line | undefined, pid: number) => Boolean(line?.winner.includes(pid));

/** Longitude as two physical cells: number on the degree sign, sign glyph. */
function LonCells({ cell, precision, g }: { cell?: GenericTableCell; precision: InspectorSpeculumPrecision; g?: boolean }) {
  const runs = cell?.runs ?? [];
  const number = cell ? runs.filter((run) => !run.glyph).map((run) => run.text).join("").replace(/\s+$/, "") : "";
  const sign = runs.filter((run) => run.glyph);
  return (
    <>
      <td data-g={g ? "" : undefined} className={cn(FIT, "text-right aries-pane-before-sign aries-pane-doc-num")}>
        <Fit>{number ? <CellView cell={{ text: number }} precision={precision} muteMarks /> : null}</Fit>
      </td>
      <td className={cn(FIT, "aries-pane-sign")}><Fit>{sign.length ? <CellView cell={{ runs: sign, exportText: cell?.exportText }} /> : null}</Fit></td>
    </>
  );
}

function Td({ cell, cls, sum, g, colSpan }: { cell?: GenericTableCell; cls?: string; sum?: boolean; g?: boolean; colSpan?: number }) {
  return (
    <td colSpan={colSpan} data-g={g ? "" : undefined} className={cn(FIT, cls, sum && "aries-pane-doc-sum")}>
      <Fit>{cell && (cell.text || cell.glyph || cell.runs?.length) ? <CellView cell={{ ...cell, align: undefined }} /> : null}</Fit>
    </td>
  );
}

function Th({ children, cls, start, colSpan }: { children?: React.ReactNode; cls?: string; start?: boolean; colSpan?: number }) {
  return <th colSpan={colSpan} className={cn(FIT, cls, start && "aries-pane-doc-start")}><Fit>{children}</Fit></th>;
}

const Row = ({ children }: { children: React.ReactNode }) => (
  <tr data-pane-row="" data-k-row="" className={LIST_ROW_CLASSES.hover}>{children}</tr>
);

const Gap = ({ span }: { span: number }) => <tr data-pane-gap="" aria-hidden><td colSpan={span} /></tr>;

/** A table in a block that clips the group-start lines at its own bottom. */
const Block = ({ children }: { children: React.ReactNode }) => (
  <div className="aries-pane-doc-alm-block"><table className="aries-pane-table aries-pane-doc-table">{children}</table></div>
);

// ---- Boxes ----

function Box({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="aries-pane-doc-alm-box">
      <div className="aries-pane-doc-alm-box-title aries-pane-item-title"><span>{title}</span></div>
      <div className="aries-pane-doc-alm-box-body">{children}</div>
    </section>
  );
}

function PlanetHeads({ planets }: { planets: Planet[] }) {
  return <>{planets.map((p, i) => <Th key={p.pid} cls="text-center" start={i === 0}><Glyph cell={p.head} /></Th>)}</>;
}

function EssentialBox({ model, precision }: { model: AlmutenModel; precision: InspectorSpeculumPrecision }) {
  const labelSpan = 3;
  return (
    <Box title={model.essentialTitle}>
      <Block>
        <thead>
          <tr>
            <Th />
            <Th colSpan={2} cls="text-right">{model.longitude}</Th>
            <PlanetHeads planets={model.planets} />
            <Th cls="text-left" start>{model.degreeWins}</Th>
          </tr>
        </thead>
        <tbody>
          {model.places.map((place) => (
            <Row key={place.key}>
              <Td cell={place.label} cls="aries-pane-doc-lead text-right" />
              <LonCells cell={place.lon} precision={precision} g />
              {place.comp.map((comp, pid) => <Td key={pid} cell={textCell(comp)} cls="text-center" g />)}
              <Td cell={place.winCell} cls="text-left" g />
            </Row>
          ))}
          {model.shares || model.essential ? <Gap span={labelSpan + 8} /> : null}
          {[model.shares, model.essential].map((line, li) => (line ? (
            <Row key={line.key}>
              <Td cell={textCell(line.label)} cls="text-left" colSpan={labelSpan} />
              {line.values.map((value, pid) => <Td key={pid} cell={textCell(value, strong(isWinner(line, pid)))} cls="text-center" sum={li === 1} g />)}
              <Td />
            </Row>
          ) : null))}
        </tbody>
      </Block>
    </Box>
  );
}

/** One column of the 2x2: its mini-tables (own glyph heading, one value row each) in one table, so their labels share a width. */
function MiniColumn({ lines, planets, labels }: { lines: Line[]; planets: Planet[]; labels: Record<string, string> }) {
  const cols = Math.max(...lines.map((line) => planets.filter((p) => line.values[p.pid] !== null).length));
  return (
    <Block>
      <tbody>
        {lines.map((line, li) => {
          const shown = planets.filter((p) => line.values[p.pid] !== null);
          const pad = Array.from({ length: cols - shown.length }, (_, i) => <td key={`pad${i}`} />);
          return (
            <React.Fragment key={line.key}>
              {li ? <Gap span={cols + 1} /> : null}
              <tr data-k-row="" className="aries-pane-doc-alm-minihead">
                <td />
                {shown.map((p) => <td key={p.pid} className={cn(FIT, "text-center")}><Fit><Glyph cell={p.head} /></Fit></td>)}
                {pad}
              </tr>
              <Row>
                <Td cell={textCell(labels[line.key] ?? line.label)} cls="text-left" />
                {shown.map((p) => <Td key={p.pid} cell={textCell(line.values[p.pid])} cls="text-center" g />)}
                {pad}
              </Row>
            </React.Fragment>
          );
        })}
      </tbody>
    </Block>
  );
}

function AccidentalBox({ model }: { model: AlmutenModel }) {
  const t = useT();
  const lines = model.accidental ?? [];
  const by = (id: string) => lines.find((line) => line.key === id);
  // House over phase on the left, day ruler over hour ruler on the right.
  const left = [by("acc-houses"), by("acc-phases")].filter(Boolean) as Line[];
  const right = [by("acc-day"), by("acc-hour")].filter(Boolean) as Line[];
  const labels = {
    "acc-houses": t("bottomPane.almuten.house"),
    "acc-phases": t("bottomPane.almuten.phase"),
    "acc-day": t("bottomPane.almuten.dayRuler"),
    "acc-hour": t("bottomPane.almuten.hourRuler"),
  };
  return (
    <Box title={t("bottomPane.almuten.accidental")}>
      <div className="aries-pane-doc-alm-two">
        {[left, right].filter((col) => col.length).map((col, ci) => <MiniColumn key={ci} lines={col} planets={model.planets} labels={labels} />)}
      </div>
    </Box>
  );
}

function TotalBox({ model }: { model: AlmutenModel }) {
  // The component totals stay regular; the grand total carries the winner.
  const rows = [
    model.essentialTotal && { ...model.essentialTotal, winner: [] as number[] },
    model.accidentalTotal && { ...model.accidentalTotal, winner: [] as number[] },
    model.grand,
  ].filter(Boolean) as Line[];
  return (
    <Box title={model.totalTitle}>
      <Block>
        <thead><tr><Th /><PlanetHeads planets={model.planets} /></tr></thead>
        <tbody>
          {rows.map((line) => {
            const grand = line === model.grand;
            return (
              <Row key={line.key}>
                <Td cell={textCell(line.label, strong(grand))} cls="text-left" />
                {line.values.map((value, pid) => <Td key={pid} cell={textCell(value, strong(isWinner(line, pid)))} cls="text-center" sum={grand} g />)}
              </Row>
            );
          })}
        </tbody>
      </Block>
    </Box>
  );
}

/** The three boxes: they follow the model and precision only (the tile's
 * width wraps them in CSS), so a resize renders nothing here. */
export const AlmutenLegacyView = React.memo(function AlmutenLegacyView({ model, precision }: { model: AlmutenModel; precision: InspectorSpeculumPrecision }) {
  return (
    <div className="aries-pane-doc-alm-flow">
      <EssentialBox model={model} precision={precision} />
      {model.accidental ? <AccidentalBox model={model} /> : null}
      {model.accidental && model.grand ? <TotalBox model={model} /> : null}
    </div>
  );
});

/** The tile: the kit's title band and frame around the three boxes, at the
 * width of its tracks (CSS); its height is the boxes' as they wrap. */
export function AlmutenLegacyTile({ payload, closeLabel, onClose }: {
  payload: GenericTablePayload;
  closeLabel?: string;
  onClose?: () => void;
}) {
  const t = useT();
  const locale = useLocale();
  const precision = useTablePrecision();
  const model = React.useMemo(() => almutenModel(payload, locale), [payload, locale]);
  if (!model || !model.places.length) return null;
  return (
    <section className="aries-pane-doc-tile aries-pane-doc-alm" data-framed="">
      <TileTitle title={t("table.almuten_chart")} closeLabel={closeLabel || t("bottomPane.close")} onClose={onClose} />
      <AlmutenLegacyView model={model} precision={precision} />
    </section>
  );
}

const tile: TileDef = {
  id: "almuten_chart",
  span: { min: 2, preferred: 2 },
  // A one-track pane: the ledger kit tile.
  fallback: almutenChartLedger,
  render: ({ payload, closeLabel, onClose }) => (
    <AlmutenLegacyTile payload={payload} closeLabel={closeLabel} onClose={onClose} />
  ),
};

export default tile;
