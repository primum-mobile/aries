// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import {
  AlignJustify, ArrowLeftRight, ArrowRightToLine, BadgeInfo, Binoculars, Blend, Bolt, BookOpen, BookOpenText,
  Bookmark, Calendar, CalendarCheck, CalendarClock, CalendarDays, CalendarFold, CalendarRange, CalendarSearch,
  ChevronRight, ChevronsRight, CircleX, ClipboardList, Clock, Cog, Columns2, Columns3, Copy, Ellipsis, Equal,
  Eye, Feather, FilePen, FilePenLine, FileText, Flag, FlipHorizontal2, GalleryHorizontal, GitCompareArrows,
  History, Hourglass, Info, Layers, Layers2, LayoutList, Library, List, ListFilter, ListOrdered, ListTree,
  Logs, Menu, MessageSquareText, Milestone, Minus, Notebook, NotebookPen, NotebookTabs, NotebookText,
  NotepadText, PanelLeft, PanelLeftClose, PanelRight, PanelRightClose, PanelsLeftRight, Pen, PenLine, Pencil,
  PencilLine, Quote, Radar, Route, Rows3, ScanSearch, Scroll, ScrollText, Search, Settings, Settings2, Sheet,
  SlidersHorizontal, SlidersVertical, SquarePen, SquareSplitHorizontal, Star, StickyNote, Table2,
  TableOfContents, TableProperties, Telescope, TextSearch, UserRoundPen, Waypoints, Wrench, X,
  createLucideIcon, type LucideIcon, type LucideProps,
} from "lucide-react";

import { useSidebarBandStore, type TitlebarGlyphSlot } from "@/stores/sidebar-band-store";

// Lucide has no sign for two wheels next to each other, so the two custom
// candidates are drawn on its 24 grid with its stroke.
const DividedWheels = createLucideIcon("side-by-side-divided-wheels", [
  ["circle", { cx: "5.5", cy: "12", r: "3.5", key: "left-wheel" }],
  ["path", { d: "M12 4v16", key: "divider" }],
  ["circle", { cx: "18.5", cy: "12", r: "3.5", key: "right-wheel" }],
]);
const TwoWheels = createLucideIcon("side-by-side-wheels", [
  ["circle", { cx: "6", cy: "12", r: "4", key: "left-wheel" }],
  ["circle", { cx: "18", cy: "12", r: "4", key: "right-wheel" }],
]);

/**
 * The titlebar and sidebar corner glyphs: each glyph's candidates, in the
 * order the band tuner offers them. The first is the shipped one. The stored pick is the candidate's id, so reordering a row never
 * changes a pick.
 */
export const TITLEBAR_GLYPHS: Readonly<Record<TitlebarGlyphSlot, readonly { id: string; icon: LucideIcon }[]>> = {
  sidebarToggle: [
    { id: "panel-left", icon: PanelLeft },
    { id: "panel-left-close", icon: PanelLeftClose },
    { id: "columns-3", icon: Columns3 },
    { id: "menu", icon: Menu },
    { id: "list-tree", icon: ListTree },
    { id: "library", icon: Library },
    { id: "layout-list", icon: LayoutList },
  ],
  editChart: [
    { id: "user-round-pen", icon: UserRoundPen },
    { id: "pencil", icon: Pencil },
    { id: "pencil-line", icon: PencilLine },
    { id: "square-pen", icon: SquarePen },
    { id: "pen-line", icon: PenLine },
    { id: "file-pen-line", icon: FilePenLine },
    { id: "pen", icon: Pen },
  ],
  close: [
    { id: "x", icon: X },
    { id: "circle-x", icon: CircleX },
    { id: "chevron-right", icon: ChevronRight },
    { id: "chevrons-right", icon: ChevronsRight },
    { id: "arrow-right-to-line", icon: ArrowRightToLine },
    { id: "panel-right-close", icon: PanelRightClose },
    { id: "minus", icon: Minus },
  ],
  list: [
    { id: "list", icon: List },
    { id: "list-tree", icon: ListTree },
    { id: "rows-3", icon: Rows3 },
    { id: "align-justify", icon: AlignJustify },
    { id: "layout-list", icon: LayoutList },
    { id: "table-of-contents", icon: TableOfContents },
    { id: "logs", icon: Logs },
    { id: "list-ordered", icon: ListOrdered },
    { id: "scroll-text", icon: ScrollText },
  ],
  quickOptions: [
    { id: "sliders-horizontal", icon: SlidersHorizontal },
    { id: "sliders-vertical", icon: SlidersVertical },
    { id: "settings-2", icon: Settings2 },
    { id: "list-filter", icon: ListFilter },
    { id: "eye", icon: Eye },
    { id: "layers", icon: Layers },
    { id: "layers-2", icon: Layers2 },
    { id: "ellipsis", icon: Ellipsis },
  ],
  sideBySide: [
    { id: "overlap", icon: Blend },
    { id: "divided", icon: DividedWheels },
    { id: "split", icon: SquareSplitHorizontal },
    { id: "columns", icon: Columns2 },
    { id: "wheels", icon: TwoWheels },
    { id: "flip", icon: FlipHorizontal2 },
    { id: "arrows", icon: ArrowLeftRight },
    { id: "compare", icon: GitCompareArrows },
    { id: "panels", icon: PanelsLeftRight },
    { id: "gallery", icon: GalleryHorizontal },
    { id: "equal", icon: Equal },
    { id: "copy", icon: Copy },
  ],
  search: [
    { id: "search", icon: Search },
    { id: "calendar-search", icon: CalendarSearch },
    { id: "scan-search", icon: ScanSearch },
    { id: "text-search", icon: TextSearch },
    { id: "telescope", icon: Telescope },
    { id: "binoculars", icon: Binoculars },
    { id: "radar", icon: Radar },
    { id: "list-filter", icon: ListFilter },
  ],
  events: [
    { id: "calendar-fold", icon: CalendarFold },
    { id: "calendar-range", icon: CalendarRange },
    { id: "scroll-text", icon: ScrollText },
    { id: "calendar-days", icon: CalendarDays },
    { id: "calendar", icon: Calendar },
    { id: "calendar-clock", icon: CalendarClock },
    { id: "history", icon: History },
    { id: "calendar-check", icon: CalendarCheck },
    { id: "milestone", icon: Milestone },
    { id: "flag", icon: Flag },
    { id: "bookmark", icon: Bookmark },
    { id: "star", icon: Star },
    { id: "waypoints", icon: Waypoints },
    { id: "route", icon: Route },
    { id: "hourglass", icon: Hourglass },
    { id: "clock", icon: Clock },
  ],
  notes: [
    { id: "notebook-pen", icon: NotebookPen },
    { id: "scroll-text", icon: ScrollText },
    { id: "notebook-text", icon: NotebookText },
    { id: "notebook", icon: Notebook },
    { id: "sticky-note", icon: StickyNote },
    { id: "pen-line", icon: PenLine },
    { id: "square-pen", icon: SquarePen },
    { id: "notebook-tabs", icon: NotebookTabs },
    { id: "notepad-text", icon: NotepadText },
    { id: "feather", icon: Feather },
    { id: "book-open", icon: BookOpen },
    { id: "book-open-text", icon: BookOpenText },
    { id: "message-square-text", icon: MessageSquareText },
    { id: "file-pen", icon: FilePen },
    { id: "quote", icon: Quote },
    { id: "scroll", icon: Scroll },
  ],
  settings: [
    { id: "settings", icon: Settings },
    { id: "settings-2", icon: Settings2 },
    { id: "cog", icon: Cog },
    { id: "wrench", icon: Wrench },
    { id: "bolt", icon: Bolt },
    { id: "sliders-horizontal", icon: SlidersHorizontal },
  ],
  inspector: [
    { id: "panel-right", icon: PanelRight },
    { id: "scroll-text", icon: ScrollText },
    { id: "table-properties", icon: TableProperties },
    { id: "info", icon: Info },
    { id: "panel-right-close", icon: PanelRightClose },
    { id: "table-2", icon: Table2 },
    { id: "sheet", icon: Sheet },
    { id: "rows-3", icon: Rows3 },
    { id: "clipboard-list", icon: ClipboardList },
    { id: "file-text", icon: FileText },
    { id: "badge-info", icon: BadgeInfo },
    { id: "scroll", icon: Scroll },
  ],
};

/** A titlebar glyph: the candidate picked in the band tuner, else the shipped one. */
export function TitlebarGlyph({ slot, ...props }: LucideProps & { slot: TitlebarGlyphSlot }) {
  const picked = useSidebarBandStore((state) => state.glyphs[slot]);
  const candidates = TITLEBAR_GLYPHS[slot];
  const Glyph = (candidates.find((candidate) => candidate.id === picked) ?? candidates[0]).icon;
  return <Glyph {...props} />;
}
