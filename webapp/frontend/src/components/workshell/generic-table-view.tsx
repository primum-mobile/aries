// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { useRetainedTablePayload } from "@/lib/table/use-retained-table-payload";
import { SPECULUM_LAYER_TABLE_IDS, withSpeculumLayers } from "@/lib/table/speculum-layers";

import {
  workspaceUpdateTableBinding,
  type GenericTableCell,
  type GenericTableColumn,
  type GenericTablePayload,
  type GenericTableRow,
  type InspectorSpeculumPrecision,
} from "@/lib/daemon/client";
import { formatTableAngleText } from "@/lib/table/angle-precision";
import { LIST_ROLE_CLASSES, LIST_ROW_CLASSES } from "@/lib/list-tokens";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import {
  LIVE_SURFACE_PRIORITY,
  liveSurfaceResult,
  useFreshLivePayload,
  bottomPaneLiveKey,
  useLiveSurfaceRequest,
} from "@/lib/live-surfaces";
import type { ChartRenderSnapshot } from "@/lib/chart/types";
import { cn } from "@/lib/utils";
import { useT } from "@/lib/i18n/i18n";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import { AsteroidSettingsButton, asteroidRowNumber, AsteroidTableSearch, useAsteroidRowRemoval } from "./asteroid-table-search";
import { ContextMenuItem } from "@/components/ui/context-menu";
import { PaneCloseButton, PaneCornerHost, PaneFullScreenButton } from "./pane-action-rail";
import { useFrameLayoutStore } from "@/stores/frame-layout-store";
import { TimeLordTableView } from "./time-lord-table-view";
import { AspectMatrixView } from "./aspect-matrix-view";
import { SectionedTableView } from "./sectioned-table-view";
import { PaneTextFlow, type PaneTable, type PaneTableRenderers } from "./pane-text-flow";
import { StripView } from "./strip-view";
import {
  hasListDateTimeColumns,
  isListDateColumn,
  ListLayoutPresetControl,
  listColumnDisplayOrder,
  useListLayoutPreset,
} from "./list-column-layout";
import { useSettledWorkspaceRefreshSeq } from "./step-refresh";
import { buildTableExportDocument, tableExportBaseName } from "./table-pdf-export";
import { TablePrecisionMenu, useTableFont, useTablePrecision } from "./table-precision-menu";
import { SpeculumChoices } from "./speculum-choices-menu";
import { TextExportActions, TextExportMenu } from "./text-export-actions";
import { ColumnResizeHandle, useResizableTableColumns } from "./resizable-table-columns";
import {
  compactListAngleText,
  tableCellText,
} from "./table-text-export";
import { SYMBOL_FONT_CSS } from "@/lib/chart/symbol-font";

export {
  tableToConfiguredAlignedText,
  tableToAlignedText,
} from "./table-text-export";

/** The daemon's reason token for a table an untimed chart cannot compute. */
const BIRTH_TIME_UNKNOWN = "birth_time_unknown";

/** An untimed chart's unavailable table names its reason from the shared
 * catalog: the daemon sends the token, never English text. */
function withUnavailableReason(payload: GenericTablePayload, untimedMessage: string): GenericTablePayload {
  if (!payload.unavailable || payload.capabilities?.unavailableReason !== BIRTH_TIME_UNKNOWN) return payload;
  return {
    ...payload,
    rows: payload.rows.map((row) => ({ ...row, cells: row.cells.map((cell) => ({ ...cell, text: untimedMessage })) })),
  };
}

type Props = {
  documentId: string;
  parentDocumentId?: string | null;
  tableId: string;
  onOpenAsteroidSettings?: () => void;
  /** Set when the table belongs to the chart tab `documentId` itself (the
   * bottom table pane): that tab's snapshot, whose steps carry the Speculum's
   * rows; bindings are stored on the tab under `tableId`. */
  hostChart?: ChartRenderSnapshot | null;
  /** Set for the bottom table pane: no header row, the actions in a slim
   * column at the right edge with close at the top. */
  pane?: {
    onClose: () => void;
    closeLabel: string;
    /** The head of the bottom pane's document: the pane's actions live in
     * the document's tab rail, so the table draws none; its export of the
     * table as shown is handed to the rail. */
    onDocumentExport?: (exported: PaneTableExport) => void;
    /** The moment the head's rows belong to, for the rail's chart label. */
    onDocumentCursor?: (cursor: PaneDocumentCursor) => void;
  };
};

/** The head's moment as the daemon writes it, and the forms that reserve its width. */
export type PaneDocumentCursor = { text: string; reserve: readonly string[] };

/** How the bottom pane's document exports the table it heads. */
export type PaneTableExport = {
  sourceName?: string;
  fileStem: string;
  buildDocument: () => ReturnType<typeof buildTableExportDocument>;
};

export function GenericTableView({ documentId, parentDocumentId, tableId, onOpenAsteroidSettings, hostChart, pane }: Props) {
  const t = useT();
  const precision = useTablePrecision();
  // The Speculum offers the monospace face first (right-click).
  const speculumTable = SPECULUM_LAYER_TABLE_IDS.has(tableId);
  const tableFont = useTableFont();
  const fontAttr = speculumTable ? tableFont : undefined;
  // Only the Speculum can fill the chart frame (bottom-table-pane.tsx).
  const paneFull = useFrameLayoutStore((s) => s.bottomPaneFull);
  const setPaneFull = useFrameLayoutStore((s) => s.setBottomPaneFull);
  const fullScreenAction = Boolean(pane) && speculumTable;
  const [sortState, setSortState] = React.useState<{ columnId: string; direction: "asc" | "desc" } | null>(null);
  const lastSessionChange = useDaemonWorkspaceStore((s) => s.lastSessionChange);
  const lastOptionsChange = useDaemonWorkspaceStore((s) =>
    tableId === "positions" || tableId === "pd_speculum" ? s.lastSpeculumOptionsChange : s.lastRetainedDataOptionsChange,
  );
  const layoutPreset = useListLayoutPreset();

  const refreshSeq = useSettledWorkspaceRefreshSeq({
    documentId,
    parentDocumentId,
    lastSessionChange,
    lastOptionsChange,
  });
  const { payload: sourcePayload, error, refresh: refreshPayload, accept: acceptLivePayload } =
    useRetainedTablePayload(tableId, documentId, refreshSeq);
  // A table of its own chart tab (the bottom pane) follows arrow stepping:
  // each step's snapshot carries its rows, which swap in place; the settled
  // refresh still catches up, and is the only refresh of a table the daemon
  // defers on steps.
  const hostsOwnChart = hostChart !== undefined;
  const liveKey = hostsOwnChart ? bottomPaneLiveKey(documentId, tableId) : null;
  useLiveSurfaceRequest(
    liveKey ? { key: liveKey, kind: "table", documentId, tableId } : null,
    LIVE_SURFACE_PRIORITY.paneTable,
  );
  useFreshLivePayload<GenericTablePayload>(liveSurfaceResult(hostChart, liveKey), acceptLivePayload);
  // Speculum layer rows are a display lens: a layer toggle repaints them.
  const hiddenObjectIds = useDaemonWorkspaceStore((s) => s.retainedListDisplay.hiddenObjectIds);
  const extraPointsTitle = t("pdPositions.extraPoints");
  const untimedMessage = t("untimed.unavailable");
  const payload = React.useMemo(() => {
    const localized = sourcePayload && withUnavailableReason(sourcePayload, untimedMessage);
    return localized && SPECULUM_LAYER_TABLE_IDS.has(tableId)
      ? withSpeculumLayers(localized, hiddenObjectIds, extraPointsTitle)
      : localized;
  }, [extraPointsTitle, hiddenObjectIds, sourcePayload, tableId, untimedMessage]);

  const updateTableBinding = React.useCallback(
    async (binding: Record<string, unknown>) => {
      await refreshPayload(() => workspaceUpdateTableBinding(documentId, binding, hostsOwnChart ? tableId : null));
    },
    [documentId, hostsOwnChart, refreshPayload, tableId],
  );

  const displayColumnOrder = React.useMemo(
    () => (payload ? listColumnDisplayOrder(payload.columns, layoutPreset) : []),
    [layoutPreset, payload],
  );
  const flatColumnIds = React.useMemo(
    () => (payload ? displayColumnOrder.map((columnIndex) => payload.columns[columnIndex].id) : []),
    [displayColumnOrder, payload],
  );
  const flatResize = useResizableTableColumns({
    storageKey: `generic:${tableId}`,
    columnIds: flatColumnIds,
    fitWidth: tableId === "user_speculum",
  });
  const asteroidTable = tableId === "asteroids";
  const asteroidRemoval = useAsteroidRowRemoval(asteroidTable ? payload?.rows : undefined);
  const [contextRowId, setContextRowId] = React.useState<string | null>(null);
  const sortingEnabled = payload?.capabilities?.sorting !== false;
  const sortedRows = React.useMemo(() => {
    if (!payload) return [];
    const sorted = sortingEnabled ? sortRows(payload.rows, payload.columns, sortState) : payload.rows;
    const removed = asteroidRemoval.hidden;
    if (removed.size === 0) return sorted;
    return sorted.filter((row) => {
      const number = asteroidRowNumber(row);
      return number === null || !removed.has(number);
    });
  }, [asteroidRemoval.hidden, payload, sortState, sortingEnabled]);
  // The bottom pane's flat table: the display columns and sorted rows as one
  // group (pane-text-flow.tsx measures it once per content).
  const paneTables = React.useMemo<PaneTable[]>(() => (payload ? [{
    id: tableId,
    columns: displayColumnOrder.map((columnIndex) => payload.columns[columnIndex]),
    groups: dataGroups(displayRows(sortedRows, displayColumnOrder)),
    showHeader: true,
  }] : []), [displayColumnOrder, payload, sortedRows, tableId]);

  // The document's head hands its export (the table as shown) to the rail.
  const onDocumentExport = pane?.onDocumentExport;
  React.useLayoutEffect(() => {
    if (!onDocumentExport || !payload) return;
    const flat = payload.capabilities?.timeLord !== true && payload.capabilities?.matrix !== true &&
      payload.capabilities?.strip !== true && !(payload.capabilities?.sections === true && payload.sections?.length);
    onDocumentExport({
      sourceName: payload.sourceName,
      fileStem: tableExportBaseName(payload.title),
      buildDocument: () => buildTableExportDocument(payload, sortedRows, { columnIndexes: flat ? displayColumnOrder : undefined }),
    });
  }, [displayColumnOrder, onDocumentExport, payload, sortedRows]);
  // ... and its moment (the daemon's `cursorText` and its width reserve) to
  // the rail's chart label: only that label repaints on a step.
  const onDocumentCursor = pane?.onDocumentCursor;
  const cursorText = payload?.speculum?.cursorText ?? "";
  const cursorReserve = payload?.speculum?.cursorReserve?.join("\n") ?? "";
  React.useLayoutEffect(() => {
    onDocumentCursor?.({ text: cursorText, reserve: cursorReserve ? cursorReserve.split("\n") : [] });
  }, [cursorReserve, cursorText, onDocumentCursor]);

  if (error && !payload) {
    return (
      <div className="font-morinus-text flex h-full min-h-0 items-center justify-center bg-background p-[var(--aries-pane-state-padding)] text-[length:var(--aries-font-size-base)] text-[color:var(--aries-text-muted)]">
        {error}
      </div>
    );
  }

  if (!payload) {
    return (
      <div className="font-morinus-text flex h-full min-h-0 items-center justify-center bg-background p-[var(--aries-pane-state-padding)] text-[length:var(--aries-font-size-base)] text-[color:var(--aries-text-muted)]">
        {t("table.loadingTable")}
      </div>
    );
  }

  const flatLayout =
    payload.capabilities?.timeLord !== true &&
    payload.capabilities?.matrix !== true &&
    payload.capabilities?.strip !== true &&
    !(payload.capabilities?.sections === true && payload.sections?.length);
  const showLayoutControl = flatLayout && hasListDateTimeColumns(payload.columns);
  const inPane = pane !== undefined;
  const paneRenderers: PaneTableRenderers = {
    heading: (column) => (
      <span
        style={{
          color: semanticChartColor(column.colorRole, column.colorHex),
          fontFamily: column.headerGlyph ? SYMBOL_FONT_CSS : undefined,
        }}
      >
        {sortingEnabled ? (
          <button type="button" className="aries-pane-sort" onClick={() => setSortState(nextSortState(sortState, column.id))}>
            <span>{column.label}</span>
            {sortState?.columnId === column.id ? (
              <span className="text-[color:var(--aries-text-muted)]">
                {sortState.direction === "asc" ? "▲" : "▼"}
              </span>
            ) : null}
          </button>
        ) : column.label}
      </span>
    ),
    cellClassName: (column) => (isListDateColumn(column) ? "font-medium" : undefined),
  };
  const refreshError = error ? (
    <span
      className="truncate text-[length:var(--aries-font-size-small)] text-destructive"
      title={error}
    >
      {t("table.refreshFailed")}
    </span>
  ) : null;
  const layoutControl = showLayoutControl ? <ListLayoutPresetControl /> : null;
  // The Asteroids table's glyphs (search, settings) sit with the table's
  // other action glyphs, never in a band of their own.
  const asteroidActions = asteroidTable ? (
    <>
      <AsteroidTableSearch />
      {onOpenAsteroidSettings ? <AsteroidSettingsButton onOpenSettings={onOpenAsteroidSettings} /> : null}
    </>
  ) : null;
  const asteroidActionCount = asteroidTable ? (onOpenAsteroidSettings ? 2 : 1) : 0;
  // The right-clicked row: an asteroid row offers its removal.
  const contextRow = contextRowId ? sortedRows.find((row) => row.id === contextRowId) : undefined;
  const contextAsteroid = asteroidTable ? asteroidRowNumber(contextRow) : null;
  const contextAsteroidName = contextRow?.meta?.asteroidName;
  // The Speculum's own Settings choices, from its payload (speculum-choices-menu.tsx).
  const speculumChoices = speculumTable ? payload?.speculum?.choices : undefined;
  const speculumItems = speculumChoices ? (
    <SpeculumChoices family={payload?.speculum?.family ?? "placidian"} choices={speculumChoices} />
  ) : undefined;
  const rowItems = contextAsteroid !== null ? (
    <ContextMenuItem onClick={() => asteroidRemoval.remove(contextAsteroid)}>
      {t("table.removeAsteroid", {
        name: typeof contextAsteroidName === "string" && contextAsteroidName ? contextAsteroidName : String(contextAsteroid),
      })}
    </ContextMenuItem>
  ) : undefined;
  const trackContextRow = asteroidTable
    ? (event: React.MouseEvent) => {
        const target = event.target instanceof Element ? event.target.closest("[data-row-id]") : null;
        setContextRowId(target?.getAttribute("data-row-id") ?? null);
      }
    : undefined;
  const buildExportDocument = () =>
    buildTableExportDocument(payload, sortedRows, {
      columnIndexes: flatLayout ? displayColumnOrder : undefined,
    });
  const exportActions = (
    <TextExportActions
      sourceName={payload.sourceName}
      fileStem={tableExportBaseName(payload.title)}
      buildDocument={buildExportDocument}
    />
  );
  const body = (
    payload.capabilities?.timeLord === true ? (
        <TimeLordTableView documentId={documentId} payload={payload} onBindingChange={updateTableBinding} />
      ) : payload.capabilities?.matrix === true && payload.matrix ? (
        <AspectMatrixView payload={payload} />
      ) : payload.capabilities?.strip === true && payload.strip ? (
        <StripView payload={payload} />
      ) : payload.capabilities?.sections === true && payload.sections?.length ? (
        <SectionedTableView payload={payload} precision={precision} speculum={SPECULUM_LAYER_TABLE_IDS.has(tableId)} pane={inPane} onBindingChange={updateTableBinding} />
      ) : inPane ? (
        <PaneTextFlow
          tables={paneTables}
          notes={payload.notes}
          message={payload.unavailable ? tableCellText(payload.rows[0]?.cells[0]).trim() || payload.notes?.[0] : undefined}
          precision={precision}
          renderers={paneRenderers}
        />
      ) : (
        <div className="min-h-0 flex-1 overflow-auto p-[var(--aries-pane-content-padding)]">
          <table
            className={cn(LIST_ROLE_CLASSES.standard, "border-collapse", tableId === "user_speculum" && "w-full max-w-full table-auto", flatResize.tableClassName)}
            style={flatResize.tableStyle}
          >
            {flatResize.colGroup}
            <thead className="sticky top-0 z-10 bg-background">
              <tr>
                {displayColumnOrder.map((columnIndex) => {
                  const column = payload.columns[columnIndex];
                  return (
                    <th
                      key={column.id}
                      className={cn(
                        "aries-list-head-cell relative border-b p-0 font-medium",
                        alignClass(column.align),
                      )}
                      style={{
                        color: semanticChartColor(column.colorRole, column.colorHex),
                        fontFamily: column.headerGlyph ? SYMBOL_FONT_CSS : undefined,
                      }}
                    >
                      {sortingEnabled ? (
                        <button
                          type="button"
                          className={cn(
                            "inline-flex items-center gap-[var(--aries-control-gap-compact)] px-[var(--aries-list-cell-x)] py-[var(--aries-list-cell-y)]",
                            alignFlexClass(column.align),
                          )}
                          onClick={() => setSortState(nextSortState(sortState, column.id))}
                        >
                          <span>{column.label}</span>
                          {sortState?.columnId === column.id ? (
                            <span className="text-[color:var(--aries-text-muted)]">
                              {sortState.direction === "asc" ? "▲" : "▼"}
                            </span>
                          ) : null}
                        </button>
                      ) : (
                        <span
                          className={cn(
                          "inline-flex items-center gap-[var(--aries-control-gap-compact)] px-[var(--aries-list-cell-x)] py-[var(--aries-list-cell-y)]",
                          alignFlexClass(column.align),
                        )}
                        >
                        {column.label}
                      </span>
                    )}
                    <ColumnResizeHandle
                      columnId={column.id}
                      getResizeHandleProps={flatResize.getResizeHandleProps}
                    />
                  </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row) => (
                <tr
                  key={row.id}
                  data-row-id={row.id}
                  className={cn(
                    "aries-list-row border-b border-x-0 border-t-0",
                    row.current && "aries-list-row--current",
                    row.emphasis === "strong" && "font-semibold",
                    asteroidTable && asteroidRowNumber(row) !== null && LIST_ROW_CLASSES.hover,
                  )}
                >
                  {displayColumnOrder.map((columnIndex) => {
                    const column = payload.columns[columnIndex];
                    const cell = row.cells[columnIndex];
                    return (
                      <td
                        key={`${row.id}:${column.id}`}
                        className={cn(
                          "aries-list-cell align-middle",
                          alignClass(cell?.align ?? column.align),
                          isListDateColumn(column) && "font-medium",
                          payload.unavailable && "text-[color:var(--aries-text-muted)]",
                        )}
                      >
                        <CellView cell={cell} precision={precision} />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
          {payload.notes?.length ? (
            <div className="mt-3 space-y-1 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-text-muted)]">
              {payload.notes.map((note, index) => (
                <div key={`${index}:${note}`}>{note}</div>
              ))}
            </div>
          ) : null}
        </div>
      )
  );
  if (pane?.onDocumentExport) {
    // The document's head: no corner of its own (the rail holds the actions).
    return (
      <TablePrecisionMenu rowItems={rowItems} tableItems={speculumItems} fontChoice={speculumTable}>
        <div
          data-table-font={fontAttr}
          onContextMenuCapture={trackContextRow}
          className="aries-pane-doc-head font-morinus-text w-full bg-background"
        >
          {body}
        </div>
      </TablePrecisionMenu>
    );
  }
  if (pane) {
    // A table's own controls (the date layout) take one line above it only
    // when it has them.
    const controls = layoutControl || refreshError;
    // Export and close: at the trailing end of a text table's header row,
    // else in the pane's top-right corner (pane-action-rail.tsx).
    const actions = (
      <>
        {asteroidActions}
        <TextExportMenu
          sourceName={payload.sourceName}
          fileStem={tableExportBaseName(payload.title)}
          buildDocument={buildExportDocument}
        />
        {fullScreenAction ? (
          <PaneFullScreenButton
            full={paneFull}
            onToggle={() => setPaneFull(!paneFull)}
            label={t(paneFull ? "bottomPane.exitFullScreen" : "bottomPane.fullScreen")}
          />
        ) : null}
        <PaneCloseButton onClose={pane.onClose} closeLabel={pane.closeLabel} />
      </>
    );
    return (
      <TablePrecisionMenu rowItems={rowItems} tableItems={speculumItems} fontChoice={speculumTable}>
        <PaneCornerHost
          actions={actions}
          data-table-font={fontAttr}
          data-pane-action-count={2 + asteroidActionCount + (fullScreenAction ? 1 : 0)}
          onContextMenuCapture={trackContextRow}
          className="font-morinus-text w-full flex-1 bg-background"
          // A text table makes the pane as tall as its content, up to the cap;
          // a graphic has no height of its own and takes the cap's.
          data-pane-fill={flatLayout || payload.capabilities?.sections === true ? undefined : ""}
        >
          {controls ? (
            <div className="flex shrink-0 items-center gap-[var(--aries-pane-control-gap-y)] px-[var(--aries-pane-header-compact-padding-x)] py-[var(--aries-pane-header-padding-y)]">
              {layoutControl}
              {refreshError}
            </div>
          ) : null}
          {body}
        </PaneCornerHost>
      </TablePrecisionMenu>
    );
  }
  return (
    <TablePrecisionMenu rowItems={rowItems} tableItems={speculumItems} fontChoice={speculumTable}><div data-table-font={fontAttr} onContextMenuCapture={trackContextRow} className="font-morinus-text flex h-full w-full min-h-0 min-w-0 flex-col bg-background">
      <div className="flex shrink-0 items-center justify-between gap-[var(--aries-pane-control-gap-y)] border-b border-[color:var(--aries-border-subtle)] bg-background px-[var(--aries-pane-header-compact-padding-x)] py-[var(--aries-pane-header-padding-y)]">
        <div className="flex min-w-0 items-center gap-[var(--aries-pane-control-gap-y)]">
          {layoutControl}
          {refreshError}
        </div>
        <div className="flex shrink-0 items-center gap-[var(--aries-control-gap-compact)]">
          {asteroidActions}
          {exportActions}
        </div>
      </div>
      {body}
    </div></TablePrecisionMenu>
  );
}

/** Localized parenthetical suffix after the Speculum Moon name. */
export function VoidOfCourseSuffix({ visible = true }: { visible?: boolean }) {
  const t = useT();
  const title = t("voc.title");
  return (
    <span
      className={cn("text-[color:var(--aries-text-muted)]", !visible && "invisible")}
      title={visible ? title : undefined}
      aria-label={visible ? title : undefined}
      aria-hidden={!visible}
    >
      {"\u00a0("}{t("voc.marker")}{")"}
    </span>
  );
}

/** A value's side letter (N/D, M/I, A/D, Z/N before its number) and its unit
 * marks; the digits and a minus stay in the primary role. */
const VALUE_MARK = /(^[A-Z](?=[\s\d])|[°'"′″])/;

function MarkedText({ text }: { text: string }) {
  return (
    <>
      {text.split(VALUE_MARK).map((part, index) => (
        index % 2 ? <span key={index} className="text-[color:var(--aries-text-muted)]">{part}</span> : part
      ))}
    </>
  );
}

export function CellView({
  cell,
  preserveAngleSeconds = false,
  precision,
  muteMarks = false,
}: {
  cell?: GenericTableCell;
  preserveAngleSeconds?: boolean;
  precision?: InspectorSpeculumPrecision;
  /** Side letters and unit marks (°, ′, ″) in the muted text role. */
  muteMarks?: boolean;
}) {
  if (!cell) return null;
  const formatText = precision
    ? (text: string) => formatTableAngleText(text, precision, cell.angleTime === true)
    : preserveAngleSeconds ? (text: string) => text : compactListAngleText;
  const angleText = (text: string): React.ReactNode => (muteMarks ? <MarkedText text={formatText(text)} /> : formatText(text));
  const shortened = precision && precision !== "seconds" && (
    (cell.text && cell.text !== formatText(cell.text)) ||
    cell.runs?.some((run) => !run.glyph && run.text !== formatText(run.text))
  );
  const title = shortened ? tableCellText(cell, { preserveAngleSeconds: true }) : undefined;
  // Cross-cutting channels every daemon builder can use: per-planet color
  // identity (wx useplanetcolors/dignity palette) and bold emphasis.
  const color = semanticChartColor(cell.colorRole, cell.color);
  const channelStyle: React.CSSProperties | undefined =
    color || cell.emphasis === "strong" || cell.fontRole === "arabic"
      ? {
          color,
          fontWeight: cell.emphasis === "strong" ? 600 : undefined,
          fontFamily: cell.fontRole === "arabic" ? "'AriesArabicAcademic'" : undefined,
        }
      : undefined;
  if (cell.runs?.length) {
    return (
      <span style={channelStyle} title={title}>
        {cell.runs.map((run, index) => (
          <span
            key={`${index}:${run.text}`}
            style={
              run.glyph || run.color || run.colorRole
                ? {
                    // Run-level color: wx multi-planet cells color each glyph
                    // independently (midpointswnd.py:202-228).
                    fontFamily: run.glyph ? SYMBOL_FONT_CSS : undefined,
                    color: semanticChartColor(run.colorRole, run.color),
                  }
                : undefined
            }
          >
            {run.glyph ? run.text : angleText(run.text)}
          </span>
        ))}
      </span>
    );
  }
  if (cell.glyph) {
    return (
      <span style={channelStyle} title={title}>
        <span style={{ fontFamily: SYMBOL_FONT_CSS }}>{cell.glyph}</span>
        {cell.text ? <span>{angleText(cell.text)}</span> : cell.voidOfCourse ? <span>{" "}{cell.exportText}</span> : null}
        {cell.voidOfCourse ? <VoidOfCourseSuffix /> : null}
      </span>
    );
  }
  if (channelStyle || cell.dir || title) {
    return <span dir={cell.dir} style={channelStyle} title={title}>{angleText(cell.text ?? "")}</span>;
  }
  return <>{angleText(cell.text ?? "")}</>;
}

/** Rows with their cells in display order, for a table that renders the
 * display columns as its own (the pane's flow table). */
/** Consecutive rows sharing the daemon's `meta.group` (a star, a chart point)
 * form one group, so the pane sets its group gap between them; without the
 * field every row is one group. */
function dataGroups(rows: GenericTableRow[]): { id: string; rows: GenericTableRow[] }[] {
  const groups: { id: string; rows: GenericTableRow[] }[] = [];
  for (const row of rows) {
    const value = row.meta?.group;
    const id = value === undefined ? "rows" : `group:${String(value)}`;
    const last = groups[groups.length - 1];
    if (last?.id === id) last.rows.push(row);
    else groups.push({ id, rows: [row] });
  }
  return groups.length ? groups : [{ id: "rows", rows: [] }];
}

function displayRows(rows: GenericTableRow[], order: readonly number[]): GenericTableRow[] {
  return rows.map((row) => ({ ...row, cells: order.map((index) => row.cells[index]) }));
}

function nextSortState(
  state: { columnId: string; direction: "asc" | "desc" } | null,
  columnId: string,
) {
  if (state?.columnId !== columnId) return { columnId, direction: "asc" as const };
  if (state.direction === "asc") return { columnId, direction: "desc" as const };
  return null;
}

function sortRows(
  rows: GenericTableRow[],
  columns: GenericTableColumn[],
  state: { columnId: string; direction: "asc" | "desc" } | null,
) {
  if (!state) return rows;
  const index = columns.findIndex((column) => column.id === state.columnId);
  if (index < 0) return rows;
  return rows
    .map((row, originalIndex) => ({ row, originalIndex }))
    .sort((a, b) => {
      const left = cellSortValue(a.row.cells[index]);
      const right = cellSortValue(b.row.cells[index]);
      const cmp = compareSortValues(left, right);
      if (cmp !== 0) return state.direction === "asc" ? cmp : -cmp;
      return a.originalIndex - b.originalIndex;
    })
    .map(({ row }) => row);
}

function cellSortValue(cell?: GenericTableCell): string | number {
  if (!cell) return "";
  if (typeof cell.sortValue === "number" || typeof cell.sortValue === "string") {
    return cell.sortValue;
  }
  return tableCellText(cell);
}

function compareSortValues(left: string | number, right: string | number): number {
  if (typeof left === "number" && typeof right === "number") return left - right;
  return String(left ?? "").localeCompare(String(right ?? ""), undefined, {
    numeric: true,
    sensitivity: "base",
  });
}

export function alignClass(align?: string) {
  if (align === "center") return "text-center";
  if (align === "right") return "text-right";
  return "text-left";
}

function alignFlexClass(align?: string) {
  if (align === "center") return "justify-center";
  if (align === "right") return "justify-end";
  return "justify-start";
}
