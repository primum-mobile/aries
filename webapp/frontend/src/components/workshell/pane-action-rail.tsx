// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { Maximize2, Minimize2, X } from "lucide-react";

import { cn } from "@/lib/utils";
import { PaneToolbarButton } from "./list-controls";

/*
 * The bottom table pane's two actions, export and close, as icons in a row
 * at the trailing end of the table's header row: the table offers that cell
 * (its corner, `usePaneCorner`) and its rows run the full width beneath. With
 * no such cell (a graphic, a message, a pane still loading) the icons sit in
 * the same place, the pane's top-right corner, and the content keeps clear
 * of them. The icons are one React tree rendered into one element that moves
 * between those places, so a menu or a copy confirmation survives a move.
 */

type CornerRef = (cell: HTMLElement | null) => (() => void) | undefined;

const PaneCornerContext = React.createContext<CornerRef | null>(null);

/** The ref a table puts on the cell that holds the pane's actions; null
 * outside a pane with actions (then the table reserves no corner). */
export function usePaneCorner(): CornerRef | null {
  return React.useContext(PaneCornerContext);
}

function createSlot() {
  if (typeof document === "undefined") return null;
  const slot = document.createElement("div");
  slot.className = "aries-pane-actions";
  return slot;
}

/** The pane's content with its actions: `actions` (export, then close) sit
 * in the corner a table offers, else in the pane's top-right corner. */
export function PaneCornerHost({
  actions,
  className,
  children,
  ...props
}: React.ComponentProps<"div"> & { actions: React.ReactNode }) {
  const [slot] = React.useState(createSlot);
  const ownerRef = React.useRef<HTMLElement | null>(null);
  const homeRef = React.useRef<HTMLElement | null>(null);
  const place = React.useCallback(() => {
    const target = ownerRef.current ?? homeRef.current;
    if (slot && target && slot.parentElement !== target) target.append(slot);
  }, [slot]);
  const claim = React.useCallback<CornerRef>((cell) => {
    if (!cell) return undefined;
    ownerRef.current = cell;
    place();
    return () => {
      if (ownerRef.current !== cell) return;
      ownerRef.current = null;
      place();
    };
  }, [place]);
  const home = React.useCallback<CornerRef>((element) => {
    homeRef.current = element;
    place();
    return () => { homeRef.current = null; };
  }, [place]);
  return (
    <div {...props} className={cn("aries-pane-corner-host", className)}>
      <PaneCornerContext.Provider value={claim}>
        <div className="aries-pane-corner-body">{children}</div>
      </PaneCornerContext.Provider>
      <div ref={home} className="aries-pane-corner-home" />
      {slot ? createPortal(actions, slot) : null}
    </div>
  );
}

/** Full screen: the pane fills the chart frame, or returns under the chart. */
export function PaneFullScreenButton({ full, onToggle, label }: { full: boolean; onToggle: () => void; label: string }) {
  const Icon = full ? Minimize2 : Maximize2;
  return (
    <PaneToolbarButton
      type="button"
      square
      appearance="ghost"
      onClick={onToggle}
      aria-label={label}
      aria-pressed={full}
      title={label}
      className="border-transparent hover:border-transparent"
    >
      <Icon className="size-[var(--aries-control-icon-size)]" strokeWidth={1.5} />
    </PaneToolbarButton>
  );
}

/** Close, the last of the pane's actions. */
export function PaneCloseButton({ onClose, closeLabel }: { onClose: () => void; closeLabel: string }) {
  return (
    <PaneToolbarButton
      type="button"
      square
      appearance="ghost"
      onClick={onClose}
      aria-label={closeLabel}
      title={closeLabel}
      className="border-transparent hover:border-transparent"
    >
      <X className="size-[var(--aries-control-icon-size)]" strokeWidth={1.5} />
    </PaneToolbarButton>
  );
}
