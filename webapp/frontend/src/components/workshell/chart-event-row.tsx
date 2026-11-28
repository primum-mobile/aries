// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { FolderOpen, Link2, Pencil } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/i18n";
import { LIST_DATE_LINK_CLASSES, LIST_ROW_CLASSES } from "@/lib/list-tokens";
import { hasSelectionModifier } from "@/lib/list-selection";
import type { EventTag, SavedChartEvent } from "@/stores/chart-events-store";
import type { EventRowLook } from "@/stores/event-row-look-store";
import { ChartEventNote } from "./chart-event-note";
import { EventTagEditor } from "./chart-event-tags";
import { SidebarListRow, SidebarListCell, SidebarListDateCell, SidebarListTimeCell } from "./sidebar-list-table";

export const EDITABLE_TARGET = 'input, textarea, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [data-aries-surface="popover"]';

/** A library reference's note is that chart's own research; other events keep their event note. */
export function noteTarget(recordId: string, row: SavedChartEvent) {
  return row.reference ? { recordId: row.reference.chartId, eventId: "", name: row.name }
    : { recordId, eventId: row.id, name: row.name };
}

/**
 * What a row asks of its list. The list passes one object that never changes
 * identity (each method calls the list's latest handler), so a row re-renders
 * only when its own props change, never because the list scrolled.
 */
export type ChartEventRowActions = {
  pointerDown: (event: React.PointerEvent<HTMLElement>, row: SavedChartEvent) => void;
  consumeClick: () => boolean;
  click: (event: React.MouseEvent<HTMLElement>, row: SavedChartEvent) => void;
  keyDown: (event: React.KeyboardEvent<HTMLElement>, row: SavedChartEvent) => void;
  contextMenu: (row: SavedChartEvent) => void;
  open: (row: SavedChartEvent, edit?: boolean) => void;
  /** Open from a row control: selects the row alone first. */
  openOnly: (row: SavedChartEvent, edit?: boolean) => void;
  startRename: (row: SavedChartEvent) => void;
  renameText: (text: string) => void;
  commitRename: (row: SavedChartEvent) => void;
  cancelRename: () => void;
  endRename: (row: SavedChartEvent) => void;
  tagContext: (tag: EventTag) => void;
  tagEditing: (id: string | null) => void;
  noteEditing: (id: string, expanded: boolean) => void;
};

type ChartEventRowProps = {
  row: SavedChartEvent;
  documentId: string;
  recordId: string;
  catalog: EventTag[];
  look: EventRowLook;
  selected: boolean;
  /** The single selected event shows its empty note field. */
  revealEmptyNote: boolean;
  noteExpanded: boolean;
  renaming: boolean;
  /** The rename field's text; empty unless this row is renaming. */
  renameText: string;
  pending: boolean;
  /** Opacity while the row is being dragged. */
  dragOpacity: number | undefined;
  measureRef: (element: HTMLElement | null) => void | (() => void);
  actions: ChartEventRowActions;
  /** The drag ghost: the main row alone, its text and tags only (no controls, glyphs or note). */
  ghost?: boolean;
};

/** One event: its main row and its note row, both measured by the list's window. */
export const ChartEventRow = React.memo(function ChartEventRow({ row, documentId, recordId, catalog, look, selected,
  revealEmptyNote, noteExpanded, renaming, renameText, pending, dragOpacity, measureRef, actions, ghost = false }: ChartEventRowProps) {
  const t = useT();
  const notes = look.layout === "notes";
  const target = React.useMemo(() => noteTarget(recordId, row), [recordId, row]);
  const titleBlock = (
    <div className="relative">
      <button type="button" className={`text-left ${notes ? "block w-full truncate" : "whitespace-normal [overflow-wrap:anywhere]"} ${renaming ? "invisible" : ""}`}
        title={notes ? row.name : undefined}
        tabIndex={renaming ? -1 : undefined} aria-hidden={renaming || undefined}
        onDoubleClick={(event) => {
          // The click itself selects through the row; a modifier double-click stays a selection gesture.
          event.stopPropagation();
          if (hasSelectionModifier(event)) return;
          actions.startRename(row);
        }} onKeyDown={(event) => {
          if (event.key === "Enter") { event.preventDefault(); actions.open(row); }
        }}>{row.reference && !ghost ? <Link2 aria-label={t("chartEvents.libraryReference")}
          className="mr-[var(--aries-control-gap-compact)] inline size-[var(--aries-control-icon-size)] align-[-0.125em] text-muted-foreground" /> : null}{row.name}</button>
      {renaming ? <textarea autoFocus rows={1} value={renameText} readOnly={pending}
        data-aries-control-appearance="local" aria-label={t("chartEvents.name")}
        className="absolute inset-0 h-full w-full resize-none appearance-none rounded-none border-0 bg-transparent p-0 text-inherit shadow-none outline-none whitespace-pre-wrap [overflow-wrap:anywhere]"
        onFocus={(event) => event.currentTarget.select()}
        onChange={(event) => actions.renameText(event.target.value)}
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onBlur={() => actions.endRename(row)}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") { event.preventDefault(); actions.cancelRename(); }
          if (event.key === "Enter") { event.preventDefault(); actions.commitRename(row); }
        }} /> : null}
    </div>
  );
  const tagEditor = (
    <EventTagEditor documentId={documentId} event={row} catalog={catalog}
      onTagContext={actions.tagContext} onEditing={actions.tagEditing}
      quiet={look.tags === "quiet"} singleLine={notes} readOnly={ghost} />
  );
  const dateLink = (
    <button type="button" disabled={pending || row.missing} className={LIST_DATE_LINK_CLASSES}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => {
        if (hasSelectionModifier(event)) return; // Selects through the row instead of opening.
        event.stopPropagation(); actions.openOnly(row);
      }}>{row.date}</button>
  );
  const notices = <>
    {row.missing ? <div className="aries-list-secondary-text whitespace-normal">{t("chartEvents.referenceMissing")}</div> : null}
    {row.matches?.length ? <div className="aries-list-secondary-text whitespace-normal [overflow-wrap:anywhere]">
      {row.matches.join("; ")}
    </div> : null}
  </>;
  const controls = <>
    <Button type="button" variant="ghost" size="icon-xs" disabled={pending || row.missing}
      aria-label={t("chartEvents.open")} title={t("chartEvents.open")}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); actions.openOnly(row); }}><FolderOpen /></Button>
    {row.reference ? null : <Button type="button" variant="ghost" size="icon-xs" disabled={pending}
      aria-label={t("chartEvents.edit")} title={t("chartEvents.edit")}
      onDoubleClick={(event) => event.stopPropagation()}
      onClick={(event) => { event.stopPropagation(); actions.openOnly(row, true); }}><Pencil /></Button>}
  </>;
  return (
    <>
      <SidebarListRow ref={ghost ? undefined : measureRef} data-event-row={ghost ? undefined : row.id} className={`group/event ${LIST_ROW_CLASSES.hover} aries-desktop-focus border-b-0`}
        data-state={selected ? "selected" : undefined}
        tabIndex={-1}
        style={dragOpacity === undefined ? undefined : { opacity: dragOpacity }}
        onMouseDown={(event) => { if (event.shiftKey) event.preventDefault(); }}
        onPointerDown={(event) => {
          if (renaming || (event.target as HTMLElement).closest(EDITABLE_TARGET)) return;
          actions.pointerDown(event, row);
        }}
        onClickCapture={(event) => { if (actions.consumeClick()) { event.stopPropagation(); event.preventDefault(); } }}
        onClick={(event) => actions.click(event, row)}
        onKeyDown={(event) => actions.keyDown(event, row)}
        onDoubleClick={(event) => { if (!hasSelectionModifier(event)) actions.open(row); }}
        onContextMenu={(event) => {
          if ((event.target as HTMLElement).closest("[data-event-tag]")) return;
          actions.contextMenu(row);
        }}>
        {notes ? <SidebarListCell colSpan={3} className="whitespace-normal">
          {/* Two-line row: the width-0 wrapper keeps the title's one line out of the table's sizing. */}
          <div className="w-0 min-w-full">
            {titleBlock}
            <div className="flex items-center gap-[var(--aries-control-gap)] whitespace-nowrap" style={{ marginTop: look.lineGap }}>
              {dateLink}
              <span className="aries-list-secondary-text shrink-0 tabular-nums">{row.time}</span>
              <div className="flex min-w-0 flex-1">{tagEditor}</div>
              <span className="ml-auto inline-flex shrink-0 items-center gap-[var(--aries-control-gap-compact)] opacity-0 group-hover/event:opacity-100 group-focus-within/event:opacity-100 group-data-[state=selected]/event:opacity-100">
                {ghost ? null : controls}
              </span>
            </div>
            {notices}
          </div>
        </SidebarListCell> : <>
          <SidebarListCell className="whitespace-normal">
            {titleBlock}
            {notices}
            <div>{tagEditor}</div>
          </SidebarListCell>
          <SidebarListDateCell title={row.datetime}>
            {dateLink}
          </SidebarListDateCell>
          <SidebarListTimeCell title={row.datetime}>
            <span className="inline-flex items-center gap-[var(--aries-control-gap-compact)]">
              {row.time}
              {ghost ? null : controls}
            </span>
          </SidebarListTimeCell>
        </>}
      </SidebarListRow>
      {/* Every event, the last one included, closes with a rule above the empty pane. */}
      {ghost ? null : <SidebarListRow ref={measureRef} data-event-row={row.id} className="border-b! [--aries-list-hover-bg:transparent]">
        <SidebarListCell colSpan={3} className="whitespace-normal has-[[data-note-empty]]:py-0">
          <ChartEventNote target={target} rowId={row.id}
            expanded={noteExpanded} onEditing={actions.noteEditing}
            revealEmpty={revealEmptyNote} />
        </SidebarListCell>
      </SidebarListRow>}
    </>
  );
});
