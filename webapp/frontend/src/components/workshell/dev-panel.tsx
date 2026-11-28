// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { ChevronDown, ChevronUp, RotateCcw } from "lucide-react";

import { useDraggableOverlay, type OverlayOffset } from "@/hooks/use-draggable-overlay";
import {
  DEV_DOCK_DEFAULT_LAYOUT,
  activeDevPanelId,
  devDockStore,
  devDockWidth,
  type DevPanelWidth,
} from "@/lib/dev-panel/dev-panel-state";
import { useT } from "@/lib/i18n/i18n";
import { cn } from "@/lib/utils";
import { DESIGN_TUNERS_ENABLED } from "@/stores/design-tuner-store";

const WIDTH_CLASS: Record<DevPanelWidth, string> = { narrow: "w-64", wide: "w-72" };

type DevPanelProps = Readonly<{
  /** Stable id: names the panel's tab in the dock and its remembered selection. */
  id: string;
  /** i18n key of the panel name shown on its tab (or the bar, when alone). */
  titleKey: string;
  width?: DevPanelWidth;
  /** Ships in every build, release included (the Typography panel); every
   * other panel exists in development and opted-in personal builds only. */
  shipped?: boolean;
  /** Mounted only while its tab is open and the dock expanded: a hidden panel does no work. */
  children: React.ReactNode;
}>;

function isOutsideTitleBar(target: EventTarget | null): boolean {
  return !(target instanceof Element)
    || !target.closest("[data-dev-panel-bar]")
    || Boolean(target.closest('button, input, textarea, select, a, [role="button"]'));
}

// Header buttons act without taking focus, so the chart keeps its keys.
const keepFocus = (event: React.MouseEvent) => event.preventDefault();

// React events bubble through portals to the panel's own owner (the chart,
// a list); stopping them here keeps every gesture inside the dock.
const stop = (event: React.SyntheticEvent) => event.stopPropagation();

function useDevDock() {
  return React.useSyncExternalStore(devDockStore.subscribe, devDockStore.getSnapshot, devDockStore.getSnapshot);
}

/**
 * The one shell for every development design panel (Shift+Cmd+D). Every
 * mounted panel is a tab of one dock that floats above the whole app
 * (portalled to the document body), so panels never stack on each other.
 * The dock always opens expanded at its left-centre home, collapses to its
 * title bar and tabs, moves by dragging the bar anywhere in the window
 * (clamped on screen, re-clamped on resize; double-click or the reset button
 * returns it home), remembers position and open tab, and keeps pointer, wheel and key events
 * inside itself. Only the open tab's body is mounted. Release builds render
 * nothing, except a panel marked `shipped`.
 */
export function DevPanel(props: DevPanelProps) {
  if ((!DESIGN_TUNERS_ENABLED && !props.shipped) || typeof document === "undefined") return null;
  return <DockedDevPanel {...props} />;
}

function DockedDevPanel({ id, titleKey, width = "wide", children }: DevPanelProps) {
  const dock = useDevDock();
  React.useLayoutEffect(() => {
    devDockStore.register({ id, titleKey, width });
  }, [id, titleKey, width]);
  React.useLayoutEffect(() => () => devDockStore.unregister(id), [id]);

  // The first mounted panel draws the dock; the next one takes over if it goes.
  const drawsDock = dock.panels[0]?.id === id;
  const open = !dock.layout.collapsed && activeDevPanelId(dock) === id && dock.slot;
  return (
    <>
      {drawsDock ? createPortal(<DevDockFrame />, document.body) : null}
      {open ? createPortal(
        <div
          className="flex min-h-0 flex-col gap-1"
          onPointerDown={stop}
          onKeyDown={stop}
          onContextMenu={stop}
          onWheel={stop}
        >
          {children}
        </div>,
        dock.slot!,
      ) : null}
    </>
  );
}

function DevDockFrame() {
  const t = useT();
  const dock = useDevDock();
  const { panels, layout } = dock;
  const activeId = activeDevPanelId(dock);
  const [initial] = React.useState(() => devDockStore.getSnapshot().layout);

  const handlePositionSettled = React.useCallback((_element: HTMLDivElement, offset: OverlayOffset) => {
    devDockStore.setOffset(offset.x, offset.y);
  }, []);

  const {
    overlayRef,
    resetPosition,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handlePointerCancel,
    handleLostPointerCapture,
    handleDoubleClick,
  } = useDraggableOverlay({
    initialOffset: initial.x || initial.y ? { x: initial.x, y: initial.y } : undefined,
    bounds: "viewport",
    isBlockedTarget: isOutsideTitleBar,
    onPositionSettled: handlePositionSettled,
  });

  const attachSlot = React.useCallback((element: HTMLDivElement | null) => {
    devDockStore.setSlot(element);
  }, []);

  const resetLayoutPosition = () => {
    resetPosition();
    devDockStore.setOffset(DEV_DOCK_DEFAULT_LAYOUT.x, DEV_DOCK_DEFAULT_LAYOUT.y);
  };

  const tabbed = panels.length > 1;
  const title = tabbed ? t("devPanel.dockTitle") : t(panels[0]?.titleKey ?? "devPanel.dockTitle");
  const collapsed = layout.collapsed;
  const iconButton = "inline-flex size-[var(--aries-control-height-compact)] shrink-0 items-center justify-center rounded-[var(--aries-radius-control-compact)] text-[color:var(--aries-text-muted)] hover:bg-accent hover:text-[color:var(--aries-popover-text)] [&_svg]:size-[var(--aries-control-icon-size-xs)]";
  return (
    <div
      ref={overlayRef}
      data-design-tuner
      data-dev-panel={activeId ?? undefined}
      data-collapsed={collapsed ? "" : undefined}
      className={cn(
        // Home: 132 px from the window's left edge, centred on the tabbed
        // dock's height. Anchored at the top, so the title bar never moves
        // when the dock collapses, expands or switches tab.
        "fixed top-[calc(50dvh-min(30dvh,16rem))] left-[132px] z-50 flex max-h-[60dvh] flex-col rounded-[var(--aries-radius-popover)] bg-[var(--aries-popover-background)] font-mono text-[length:var(--aries-font-size-small)] text-[color:var(--aries-popover-text)] shadow-md ring-1 ring-foreground/10",
        // Tabs share one fixed frame: switching tab never resizes the dock
        // or moves a tab under the pointer; a long panel scrolls inside it.
        tabbed ? WIDTH_CLASS.wide : WIDTH_CLASS[devDockWidth(panels)],
        tabbed && !collapsed && "h-[min(60dvh,32rem)]",
      )}
      onPointerDown={(event) => {
        handlePointerDown(event);
        event.stopPropagation();
      }}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onLostPointerCapture={handleLostPointerCapture}
      onDoubleClick={handleDoubleClick}
      onKeyDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onWheel={(event) => event.stopPropagation()}
    >
      <div
        data-dev-panel-bar
        className={cn(
          "flex shrink-0 cursor-grab touch-none flex-col select-none",
          tabbed && !collapsed && "border-b border-[color:var(--aries-border-subtle)]",
        )}
      >
        <div className="flex items-center gap-1 py-1 pr-1 pl-2">
          <span className="min-w-0 flex-1 truncate text-[color:var(--aries-text-muted)]">{title}</span>
          <button
            type="button"
            className={iconButton}
            aria-label={t("devPanel.resetPosition")}
            title={t("devPanel.resetPosition")}
            onMouseDown={keepFocus}
            onClick={resetLayoutPosition}
          >
            <RotateCcw />
          </button>
          <button
            type="button"
            className={iconButton}
            aria-label={t(collapsed ? "devPanel.expand" : "devPanel.collapse")}
            aria-expanded={!collapsed}
            title={t(collapsed ? "devPanel.expand" : "devPanel.collapse")}
            onMouseDown={keepFocus}
            onClick={() => devDockStore.setCollapsed(!collapsed)}
          >
            {collapsed ? <ChevronUp /> : <ChevronDown />}
          </button>
        </div>
        {tabbed ? (
          <div role="tablist" aria-label={t("devPanel.dockTitle")} className="flex flex-wrap gap-0.5 px-1.5 pb-1.5">
            {panels.map((panel) => {
              const selected = panel.id === activeId;
              return (
                <button
                  key={panel.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={cn(
                    "rounded-[var(--aries-radius-control-compact)] px-2 py-1",
                    selected && !collapsed
                      ? "bg-accent text-[color:var(--aries-popover-text)]"
                      : "text-[color:var(--aries-text-muted)] hover:bg-accent hover:text-[color:var(--aries-popover-text)]",
                  )}
                  onMouseDown={keepFocus}
                  onClick={() => devDockStore.select(panel.id)}
                >
                  {t(panel.titleKey)}
                </button>
              );
            })}
          </div>
        ) : null}
      </div>
      {/* The body element stays mounted (hidden while collapsed) so an open
          tab's content arrives in the same paint as the dock change. */}
      <div
        ref={attachSlot}
        role={tabbed ? "tabpanel" : undefined}
        className={cn(
          "min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-2 pb-2 [scrollbar-gutter:stable]",
          collapsed ? "hidden" : "flex",
          tabbed && "pt-2",
        )}
      />
    </div>
  );
}
