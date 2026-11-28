// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import type { GenericTableColumn, GenericTablePayload, GenericTableRow, GenericTableSection, InspectorSpeculumPrecision } from "@/lib/daemon/client";
import { observeInspectorSpeculumFit } from "@/lib/inspector-speculum-layout";
import { LIST_ROLE_CLASSES } from "@/lib/list-tokens";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/i18n";
import { CellView, alignClass } from "./generic-table-view";
import { InspectorSpeculumAngle, InspectorSpeculumSpeed, SpeculumSpeedWords } from "./speculum-table-cells";
import { tableCellText } from "./table-text-export";
import { ColumnResizeHandle, useResizableTableColumns } from "./resizable-table-columns";
import { FlowTable, LONG_WORD, useFitBands } from "./flow-table";
import { PaneTextFlow, type PaneTable, type PaneTableRenderers } from "./pane-text-flow";
import { SpeculumPaneTable } from "./speculum-pane-table";
import { SYMBOL_FONT_CSS } from "@/lib/chart/symbol-font";

// Channel 4 of the custom-table migration contract: multi-section wx
// pages (midpointswnd.py:44-87 panel array; almutens, positions, misc, munpos,
// phasis) render as stacked panels, each with its own column header row. Panels
// flow left-to-right and wrap, mirroring the wx multi-column panel arrangement
// at wide widths while remaining responsive.
export function SectionedTableView({
  payload,
  precision,
  speculum,
  pane = false,
  onBindingChange,
}: {
  payload: GenericTablePayload;
  precision: InspectorSpeculumPrecision;
  speculum: boolean;
  /** The bottom table pane: its text-table flow (pane-text-flow.tsx). */
  pane?: boolean;
  onBindingChange?: (binding: Record<string, unknown>) => Promise<void>;
}) {
  const sections = payload.sections ?? [];
  const topical = asTopicalCapability(payload.capabilities);
  if (pane) {
    return (
      <div className="flex min-h-0 min-w-0 flex-initial flex-col">
        {topical && onBindingChange ? (
          <TopicSelector topical={topical} onBindingChange={onBindingChange} />
        ) : null}
        {speculum ? (
          // The Speculum steps with its chart: a plain table that only paints.
          <SpeculumSpeedWords words={payload.speculum?.speedWords}>
            <SpeculumPaneTable payload={payload} precision={precision} renderHeading={(column) => <ColumnHeader column={column} />} />
          </SpeculumSpeedWords>
        ) : (
          <PaneSections payload={payload} precision={precision} />
        )}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {topical && onBindingChange ? (
        <TopicSelector topical={topical} onBindingChange={onBindingChange} />
      ) : null}
      <div data-flow-scroller className="min-h-0 min-w-0 flex-1 overflow-y-auto p-[var(--aries-pane-content-padding)]">
        <div className={cn("gap-[var(--aries-pane-content-padding)]", speculum ? "flex w-full max-w-full flex-col" : "flex min-w-0 flex-wrap items-start")}>
          {sections.map((section) => speculum ? (
            <SpeculumSpeedWords key={section.id} words={payload.speculum?.speedWords}>
              <SpeculumSection section={section} precision={precision} />
            </SpeculumSpeedWords>
          ) : (
            <SectionPanel key={section.id} section={section} unavailable={payload.unavailable} precision={precision} />
          ))}
        </div>
        {payload.notes?.length ? (
          <div className="mt-3 space-y-1 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-text-muted)]">
            {payload.notes.map((note, index) => (
              <div key={`${index}:${note}`}>{note}</div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** A section's rows in the daemon's groups (row `meta.group`), in row order:
 * the pane sets its group gap between them. Rows without one are one group. */
function rowGroups(sectionId: string, rows: readonly GenericTableRow[]): PaneTable["groups"] {
  const groups: { id: string; rows: GenericTableRow[] }[] = [];
  for (const row of rows) {
    const id = `${sectionId}:${String(row.meta?.group ?? "rows")}`;
    const last = groups[groups.length - 1];
    if (last?.id === id) last.rows.push(row);
    else groups.push({ id, rows: [row] });
  }
  return groups.length ? groups : [{ id: sectionId, rows: [] }];
}

/** The bottom pane's sections: sections with the same columns are one table
 * with row groups (Midpoints), others flow side by side. The Speculum has its
 * own plain table (speculum-pane-table.tsx). */
function PaneSections({ payload, precision }: {
  payload: GenericTablePayload;
  precision: InspectorSpeculumPrecision;
}) {
  const tables = React.useMemo<PaneTable[]>(() => {
    const sections = payload.sections ?? [];
    const signatures = new Set(sections.map((section) => section.columns.map((column) => column.id).join("|")));
    if (signatures.size === 1) {
      return [{
        id: "groups",
        columns: sections[0].columns,
        groups: sections.map((section) => ({ id: section.id, title: section.title, rows: section.rows })),
      }];
    }
    return sections.map((section) => ({
      id: section.id,
      title: section.title,
      columns: section.columns,
      groups: rowGroups(section.id, section.rows),
    }));
  }, [payload.sections]);
  const renderers: PaneTableRenderers = { heading: (column) => <ColumnHeader column={column} /> };
  const first = payload.sections?.[0]?.rows[0]?.cells[0] ?? payload.rows[0]?.cells[0];
  return (
    <PaneTextFlow
      tables={tables}
      notes={payload.notes}
      message={payload.unavailable ? tableCellText(first).trim() || payload.notes?.[0] : undefined}
      precision={precision}
      renderers={renderers}
    />
  );
}

// Topic combobox for the topical almuten — wx AlmutenTopicalsFrame.namescb
// lists almutens.topicals.names and re-renders the grid for the chosen index
// (almutentopicalsframe.py:21-27,74-82). Selecting posts the topic binding,
// which the daemon round-trips and refetches.
export function TopicSelector({
  topical,
  onBindingChange,
  inline = false,
}: {
  topical: TopicalCapability;
  onBindingChange: (binding: Record<string, unknown>) => Promise<void>;
  /** In a tile's title band (bottom-pane document): no band of its own. */
  inline?: boolean;
}) {
  const t = useT();
  const [pending, setPending] = React.useState(false);
  return (
    <div className={inline
      ? "flex shrink-0 items-center gap-[var(--aries-pane-control-gap-y)]"
      : "flex shrink-0 items-center gap-[var(--aries-pane-control-gap-y)] border-b border-[color:var(--aries-border-subtle)] bg-background px-[var(--aries-pane-header-compact-padding-x)] py-[var(--aries-pane-header-padding-y)]"}>
      <label
        className="text-[length:var(--aries-font-size-small)] text-[color:var(--aries-text-muted)]"
        htmlFor="almuten-topic"
      >
        {t("table.topic")}
      </label>
      <select
        data-aries-control-appearance="local"
        id="almuten-topic"
        className="h-[var(--aries-control-height-small)] rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-border-subtle)] bg-[color:var(--aries-surface)] px-[var(--aries-control-padding-x-compact)] text-[length:var(--aries-font-size-small)]"
        value={String(topical.topic)}
        disabled={pending}
        onChange={(event) => {
          const topic = Number(event.target.value);
          setPending(true);
          void onBindingChange({ topic }).finally(() => setPending(false));
        }}
      >
        {topical.topics.map((option) => (
          <option key={option.id} value={String(option.id)}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}

function SectionPanel({
  section,
  unavailable,
  precision,
}: {
  section: GenericTableSection;
  unavailable?: boolean;
  precision: InspectorSpeculumPrecision;
}) {
  // wx draws every panel's header box even when its rows are all filtered
  // out (midpointswnd.py:179-186), so an empty section still shows headers.
  const hasHeaderLabels = section.columns.some((column) => column.label || column.headerGlyph);
  return (
    <FlowTable
      title={section.title ? (
        <div className="mb-1 text-[length:var(--aries-font-size-small)] font-medium text-[color:var(--aries-text-muted)]">
          {section.title}
        </div>
      ) : undefined}
      columns={section.columns}
      rows={section.rows}
      precision={precision}
      storageKey={`sectioned:${section.id}`}
      showHeader={hasHeaderLabels}
      unavailable={unavailable}
      renderHeading={(column) => <span className="aries-inspector-speculum-heading"><ColumnHeader column={column} /></span>}
    />
  );
}

// After exhausting the usual fit steps, continue a dense full Speculum in
// consecutive column bands. The body column identifies the same rows in each.
function SpeculumSection({ section, precision }: {
  section: GenericTableSection;
  precision: InspectorSpeculumPrecision;
}) {
  const { bands: bandIndexes, onFit: handleFit, continued } = useFitBands(section.columns.length);
  const bands = bandIndexes.map((indexes) => (
    <SpeculumBand key={indexes.join(":")} section={section} indexes={indexes} precision={precision}
      onFit={handleFit} continued={continued} />
  ));
  return (
    // No title heading between the sections: the section
    // gap sets them apart; the title names the group for assistive technology.
    <div role={section.title ? "group" : undefined} aria-label={section.title || undefined}
      className="flex w-full min-w-0 max-w-full flex-col gap-[var(--aries-pane-content-padding)]">
      {bands}
    </div>
  );
}

function SpeculumBand({ section, indexes, precision, onFit, continued }: {
  section: GenericTableSection;
  indexes: readonly number[];
  precision: InspectorSpeculumPrecision;
  onFit: (available: number, required: number) => void;
  continued: boolean;
}) {
  const container = React.useRef<HTMLDivElement>(null);
  const table = React.useRef<HTMLTableElement>(null);
  const columnIds = indexes.map((index) => section.columns[index].id);
  const columnSignature = columnIds.join(":");
  const tableResize = useResizableTableColumns({
    storageKey: `sectioned:${section.id}${continued ? `:${columnSignature}` : ""}`,
    columnIds,
    fitWidth: true,
  });
  React.useLayoutEffect(() => {
    if (!container.current || !table.current) return;
    // Preserve the most frequently read coordinate, longitude, until last.
    const angleColumns = columnSignature.split(":").filter((id) => !["body", "house", "speed", "lon"].includes(id)).reverse();
    if (columnSignature.split(":").includes("lon")) angleColumns.push("lon");
    return observeInspectorSpeculumFit(container.current, table.current, { angleColumns, onFit });
  }, [columnSignature, onFit, precision]);
  return (
    <div ref={container} data-speculum-dynamic className="aries-inspector-speculum w-full min-w-0 max-w-full">
      <table ref={table} className={cn(LIST_ROLE_CLASSES.standard, "w-full max-w-full table-auto border-collapse")}>
        {tableResize.colGroup}
        <thead>
          <tr>
            {indexes.map((index) => {
              const column = section.columns[index];
              return <th key={column.id} title={column.label}
                className={cn("aries-list-head-cell relative border-b bg-background font-medium", alignClass(column.align))}>
                <span className="aries-inspector-speculum-heading"><ColumnHeader column={column} /></span>
                <ColumnResizeHandle columnId={column.id} getResizeHandleProps={tableResize.getResizeHandleProps} />
              </th>;
            })}
          </tr>
        </thead>
        <tbody>
          {section.rows.map((row) => <tr key={row.id} className="aries-list-row border-b">
            {indexes.map((index) => {
              const column = section.columns[index];
              const cell = row.cells[index];
              const full = tableCellText(cell, { preserveAngleSeconds: true });
              const longName = column.id === "body" && LONG_WORD.test(full);
              return <td key={column.id} title={full || undefined} aria-label={full || undefined}
                className={cn("aries-list-cell align-middle", alignClass(cell?.align ?? column.align), column.id !== "body" && "whitespace-nowrap tabular-nums")}>
                {column.id === "body" ? (
                  <span className="aries-inspector-speculum-body-label" data-long-word={longName || undefined}>
                    <CellView cell={cell} />
                  </span>
                ) : column.id === "house" ? <CellView cell={cell} />
                  : column.id === "speed" ? <InspectorSpeculumSpeed cell={cell} precision={precision} />
                    : <InspectorSpeculumAngle cell={cell} column={column.id} precision={precision} dynamicFit />}
              </td>;
            })}
          </tr>)}
        </tbody>
      </table>
    </div>
  );
}

// Planet-glyph column header in the Morinus font with the wx per-planet color
// (almutenchartwnd.py:346-356; profectionswnd headerGlyph/colorHex channel).
function ColumnHeader({ column }: { column: GenericTableColumn }) {
  if (column.headerGlyph) {
    return (
      <span
        style={{
          fontFamily: SYMBOL_FONT_CSS,
          color: semanticChartColor(column.colorRole, column.colorHex),
        }}
      >
        {column.label}
      </span>
    );
  }
  return <>{column.label}</>;
}

export type TopicalCapability = {
  topic: number;
  topics: { id: number; label: string }[];
};

export function asTopicalCapability(capabilities?: Record<string, unknown>): TopicalCapability | null {
  const raw = capabilities?.almutenTopical;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const topicsRaw = record.topics;
  if (!Array.isArray(topicsRaw)) return null;
  const topics = topicsRaw
    .map((entry) => {
      const item = entry as Record<string, unknown>;
      return { id: Number(item.id), label: String(item.label ?? item.id) };
    })
    .filter((entry) => Number.isFinite(entry.id));
  return { topic: Number(record.topic ?? 0), topics };
}
