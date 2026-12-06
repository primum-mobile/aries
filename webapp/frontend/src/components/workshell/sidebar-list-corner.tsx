// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import type * as React from "react";

import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMobileLayout } from "@/hooks/use-mobile-layout";
import { useT } from "@/lib/i18n/i18n";
import { paneTitleKey } from "@/lib/pane-title-key";
import { cn } from "@/lib/utils";
import { useFrameLayoutStore } from "@/stores/frame-layout-store";
import { RIGHT_PANE_KEYS, useWorkspaceStore } from "@/stores/workspace-store";

import { TitlebarGlyph } from "./titlebar-glyphs";

// The corner glyphs sit beside the pane's own title, which already names the
// view, so their hints wait for a resting pointer (the chart date hint's delay).
const CORNER_HINT_DELAY_MS = 700;

/** A glyph in the titlebar band: the right cluster's size, colour and tooltip. */
function CornerGlyph({ label, onClick, lit, quiet, children }: { label: string; onClick: () => void; lit?: boolean; quiet?: boolean; children: React.ReactNode }) {
  return (
    <Tooltip>
      <TooltipTrigger
        delay={CORNER_HINT_DELAY_MS}
        render={
          <button
            type="button"
            aria-label={label}
            aria-pressed={lit}
            onClick={onClick}
            className={cn(
              "flex h-[var(--morinus-header-btn-h)] w-[var(--morinus-header-btn-w)] items-center justify-center rounded-[var(--morinus-header-btn-radius)] transition-colors duration-[var(--aries-motion-shell-duration)] ease-[var(--aries-motion-shell-ease)] hover:bg-sidebar-accent hover:text-[color:var(--aries-titlebar-icon-hover)]",
              quiet ? "text-[color:var(--aries-sidebar-close-icon)]" : "text-[color:var(--aries-titlebar-icon)]",
              lit && "text-[color:var(--aries-titlebar-icon-active)]",
            )}
          />
        }
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

type WorkspaceSnapshot = ReturnType<typeof useWorkspaceStore.getState>;

/** The name of the pane view showing, or null when a frame view (Inspector, Notes, Lab) shows. */
function shownPaneTitleKey(state: WorkspaceSnapshot): string | null {
  for (const key of RIGHT_PANE_KEYS) {
    const pane = state[key];
    if (pane === null) continue;
    return key === "astrocartControlsPane" ? "astrocart.config.title" : paneTitleKey(key, pane);
  }
  return null;
}

/**
 * The sidebar's corner: in the band at
 * titlebar height, the one X of the desktop sidebar, then the List glyph.
 * The X is a close mark, not a place: smaller and dimmer than the glyphs.
 * The X closes what shows: a view goes home, Notes alone closes, the home
 * (with or without Notes below it) hides the sidebar; its tooltip names what it closes. The List glyph shows while the
 * chart tab has a list. Like every tab glyph it is lit while its view (the
 * list) shows, and then goes home; unlit it brings the list back. Its tooltip
 * names that list. The phone shows it only while the list is away. The zero-height wrapper
 * takes no room from the pane below. The phone keeps each view's own close.
 */
export function SidebarListCorner() {
  const t = useT();
  const mobile = useMobileLayout();
  const open = useFrameLayoutStore((s) => s.rightSidebarOpen);
  const notes = useFrameLayoutStore((s) => s.notesPaneOpen);
  const home = useFrameLayoutStore((s) => s.inspectorOpen);
  const lab = useFrameLayoutStore((s) => s.styleEditorOpen);
  const paneKey = useWorkspaceStore(shownPaneTitleKey);
  const { list, shown } = useWorkspaceStore((s) => s.sidebarList);
  const toggleList = useWorkspaceStore((s) => s.toggleList);
  const closeShownView = useWorkspaceStore((s) => s.closeShownView);
  if (!open) return null;
  const listKey = list === null || (mobile && shown) ? null : paneTitleKey(list.kind, list.pane);
  // Notes below the Inspector has its own X; the corner X then closes the home.
  const shownKey = notes && !home ? "notes.title" : lab ? "styleLab.title" : paneKey ?? "mobile.nav.inspector";
  const closeLabel = t("sidebar.closeNamed", { view: t(shownKey) });
  const listLabel = listKey === null ? null : t(shown ? "sidebar.closeNamed" : "sidebar.showNamedList", shown ? { view: t(listKey) } : { list: t(listKey) });
  if (mobile && listLabel === null) return null;
  // The glyph count places a pane title moved into the band (globals.css, [data-sidebar-band]).
  return (
    <div className="relative z-[43] h-0" data-sidebar-corner-glyphs={(mobile ? 0 : 1) + (listLabel === null ? 0 : 1)}>
      {/* The X's strokes start a quarter of the icon inside its box; they sit on the pane titles' inset. */}
      <div className="absolute left-[calc(var(--aries-pane-header-padding-x)_-_(var(--morinus-header-btn-w)_-_var(--aries-sidebar-close-icon-size))_/_2_-_var(--aries-sidebar-close-icon-size)_/_4)] top-[calc(-1*var(--titlebar-pane-pad-top))] flex h-[var(--titlebar-h)] translate-y-[var(--titlebar-content-offset-y)] items-center gap-[var(--aries-sidebar-corner-gap)]">
        {mobile ? null : (
          <CornerGlyph label={closeLabel} onClick={closeShownView} quiet>
            <TitlebarGlyph slot="close" aria-hidden className="size-[var(--aries-sidebar-close-icon-size)]" />
          </CornerGlyph>
        )}
        {listLabel === null ? null : (
          <CornerGlyph label={listLabel} onClick={toggleList} lit={shown}>
            <TitlebarGlyph slot="list" aria-hidden className="size-[var(--morinus-header-icon-size)]" />
          </CornerGlyph>
        )}
      </div>
    </div>
  );
}
