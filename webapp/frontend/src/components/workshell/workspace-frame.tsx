// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar";
import type { DateConvention } from "@/lib/date-display";
import { AppSidebar } from "@/components/workshell/app-sidebar";
import { SidebarSash } from "@/components/workshell/sidebar-sash";
import { UraniaWalkthrough } from "@/components/workshell/urania-walkthrough";
import { findChartLaunchParent } from "@/components/workshell/chart-launch-parent";
import {
  StatusBar,
  UnifiedTitleBar,
  type ChartMomentControls,
  type KeyHintPlacement,
} from "@/components/workshell/workspace-content";
import { cn } from "@/lib/utils";
import type { ChartRenderSnapshot } from "@/lib/chart/types";
import type { RecentChartItem, WorkspaceManifest } from "@/lib/daemon/client";
import { useFrameLayoutStore } from "@/stores/frame-layout-store";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { MOBILE_LAYOUT_ATTR, useMobileLayout } from "@/hooks/use-mobile-layout";
import { MobileWorkspaceNav } from "./mobile-workspace-nav";
import type { WorkspaceDocument } from "@/stores/workspace-store";
import type { SettingsTabId } from "./settings-dialog";
import {
  pointIsInsideChartNavbarHoverZone,
  readChartNavbarHoverZone,
} from "./chart-navbar-hover-zone";

const NO_RECENT_CHARTS: RecentChartItem[] = [];

type WorkspaceFrameProps = {
  chart: ChartRenderSnapshot | null;
  activeDocument: WorkspaceDocument | null;
  manifest: WorkspaceManifest | null;
  documents: WorkspaceDocument[];
  onSelect: (id: string) => void;
  onCloseDocument: (id: string) => void;
  onReorder: (docId: string, beforeId: string | null) => void;
  onSolarAverageWindowSelect: (maxBirthday: number, returnKind: "solar" | "lunar") => void;
  harmonicChartMode: "harmonic" | "varga";
  onOpenSettings: (tab?: SettingsTabId) => void;
  onMenuCommand: (command: string) => void | Promise<boolean>;
  isMenuCommandEnabled: (command: string) => boolean;
  /** Runtime recent-chart entries for the browser-host application menu. */
  recentCharts?: RecentChartItem[];
  onRevealKeyHints?: (placement: KeyHintPlacement) => void;
  dateConvention?: DateConvention;
  /** The active chart's moment, retyped by double-clicking the title date. */
  chartMoment?: ChartMomentControls | null;
  children: React.ReactNode;
};

export function WorkspaceFrame({
  chart,
  activeDocument,
  manifest,
  documents,
  onSelect,
  onCloseDocument,
  onReorder,
  onSolarAverageWindowSelect,
  harmonicChartMode,
  onOpenSettings,
  onMenuCommand,
  isMenuCommandEnabled,
  recentCharts,
  onRevealKeyHints,
  dateConvention,
  chartMoment,
  children,
}: WorkspaceFrameProps) {
  // First-paint settle guard. The frame renders at the default sidebar width,
  // then zustand-persist rehydrates the saved width just after mount; without
  // this attribute that one programmatic jump animates (180ms) and WKWebView
  // can stall mid-transition, leaving the pane, the sash and the status-bar
  // cell out of sync until the next interaction. The matching CSS lives next to
  // the data-sidebar-resizing drag guard in globals.css. Removed one painted
  // frame after hydration so user-driven changes animate normally.
  React.useLayoutEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-initial-settle", "");
    let raf = 0;
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      raf = window.requestAnimationFrame(() => {
        raf = window.requestAnimationFrame(() => {
          root.removeAttribute("data-initial-settle");
        });
      });
    };
    const persistApi = useFrameLayoutStore.persist;
    let unsub: (() => void) | undefined;
    if (persistApi.hasHydrated()) {
      finish();
    } else {
      unsub = persistApi.onFinishHydration(finish);
    }
    const fallback = window.setTimeout(finish, 1200);
    return () => {
      unsub?.();
      window.clearTimeout(fallback);
      window.cancelAnimationFrame(raf);
      root.removeAttribute("data-initial-settle");
    };
  }, []);
  const mobile = useMobileLayout();
  const daemonReady = useDaemonWorkspaceStore((state) => state.connection === "open");
  React.useLayoutEffect(() => {
    if (!mobile) return;
    const root = document.documentElement;
    root.setAttribute(MOBILE_LAYOUT_ATTR, "");
    return () => root.removeAttribute(MOBILE_LAYOUT_ATTR);
  }, [mobile]);
  const sidebarOpen = useFrameLayoutStore((s) => s.sidebarOpen);
  const setSidebarOpen = useFrameLayoutStore((s) => s.setSidebarOpen);
  const sidebarWidth = useFrameLayoutStore((s) => s.sidebarWidth);
  const sidebarDragging = useFrameLayoutStore((s) => s.sidebarDragging);
  const activeAstrocartDocumentId = activeDocument?.kind === "astrocart"
    ? activeDocument.id
    : documents.find((document) =>
        document.id === activeDocument?.parentDocumentId &&
        document.kind === "astrocart"
      )?.id ?? null;
  // The map and the astrolabe fill the frame under the floating title bar,
  // with no opaque bar above and no status bar below.
  const fullBleed = activeAstrocartDocumentId !== null || activeDocument?.kind === "astrolabe";
  // The chart the title bar's Search and Events act on from any tab.
  const chartLaunchParent = React.useMemo(
    () => findChartLaunchParent(documents, activeDocument?.id ?? null),
    [documents, activeDocument?.id],
  );
  const canCopyChart = Boolean(
    activeDocument &&
      activeDocument.kind !== "directions" &&
      activeDocument.kind !== "transit-search" &&
      activeDocument.kind !== "ascensional-transits" &&
      activeDocument.kind !== "table",
  );
  const handleCopyChart = React.useCallback(
    () => onMenuCommand("menu.copy-chart-png"),
    [onMenuCommand],
  );
  const lastKeyHintEdgeRevealRef = React.useRef(0);
  const lastKeyHintEdgePlacementRef = React.useRef<KeyHintPlacement | null>(null);
  const handleShellPointerMove = React.useCallback(
    (event: React.PointerEvent<HTMLDivElement>) => {
      // Edge key hints answer a hovering mouse; touch and pen moves skip the
      // per-move layout reads entirely.
      if (!onRevealKeyHints || event.pointerType !== "mouse") return;
      const navbarHoverZone = readChartNavbarHoverZone();
      if (navbarHoverZone?.moved) {
        if (!pointIsInsideChartNavbarHoverZone(
          navbarHoverZone,
          event.clientX,
          event.clientY,
        )) {
          return;
        }
        const now = window.performance.now();
        if (
          lastKeyHintEdgePlacementRef.current === navbarHoverZone.placement &&
          now - lastKeyHintEdgeRevealRef.current < 700
        ) {
          return;
        }
        lastKeyHintEdgeRevealRef.current = now;
        lastKeyHintEdgePlacementRef.current = navbarHoverZone.placement;
        onRevealKeyHints(navbarHoverZone.placement);
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const y = event.clientY - rect.top;
      const edgeSize = Math.min(92, Math.max(52, rect.height * 0.1));
      if (y > edgeSize && rect.height - y > edgeSize) return;
      const placement: KeyHintPlacement = y <= edgeSize ? "top" : "bottom";
      const now = window.performance.now();
      if (
        lastKeyHintEdgePlacementRef.current === placement &&
        now - lastKeyHintEdgeRevealRef.current < 700
      ) {
        return;
      }
      lastKeyHintEdgeRevealRef.current = now;
      lastKeyHintEdgePlacementRef.current = placement;
      onRevealKeyHints(placement);
    },
    [onRevealKeyHints],
  );

  const sidebarVars = {
    "--sidebar-width": `${sidebarWidth}px`,
  } as React.CSSProperties;

  // The wx shell has fused titlebar controls: they float over the workspace and
  // do not consume a full grid row. The sidebar interior carries the small
  // titlebar plane as top padding; chart/table content keeps the recovered
  // height. Full-bleed surfaces also drop the status row.
  return (
    <div
      className={cn(
        "app-shell grid overflow-hidden bg-background text-foreground",
        mobile
          ? "app-shell-mobile relative h-dvh grid-rows-[minmax(0,1fr)]"
          : fullBleed
            ? "app-shell-full-bleed fixed inset-0 grid-rows-[minmax(0,1fr)]"
            : "fixed inset-0 grid-rows-[minmax(0,1fr)_var(--morinus-status-height)]",
      )}
      style={sidebarVars}
      onPointerMove={handleShellPointerMove}
    >
      <UnifiedTitleBar
        chart={chart}
        activeDoc={activeDocument}
        chartLaunchParent={chartLaunchParent}
        manifest={manifest}
        overlay={fullBleed}
        onOpenSettings={onOpenSettings}
        onMenuCommand={onMenuCommand}
        isMenuCommandEnabled={isMenuCommandEnabled}
        recentCharts={recentCharts}
        canCopyChart={canCopyChart}
        onCopyChart={handleCopyChart}
        dateConvention={dateConvention}
        chartMoment={chartMoment}
      />
      <SidebarProvider
        open={sidebarOpen}
        onOpenChange={setSidebarOpen}
        className={
          "h-full min-h-0 overflow-hidden" +
          (mobile ? " flex-col" : "") +
          (sidebarDragging
            ? " [&_[data-slot=sidebar-gap]]:transition-none [&_[data-slot=sidebar-container]]:transition-none"
            : "")
        }
        style={sidebarVars}
      >
        <AppSidebar
          manifest={manifest}
          documents={documents}
          activeDocumentId={activeDocument?.id ?? null}
          onSelect={onSelect}
          onCloseDocument={onCloseDocument}
          onReorder={onReorder}
          onSolarAverageWindowSelect={onSolarAverageWindowSelect}
          harmonicChartMode={harmonicChartMode}
        />
        {mobile ? null : <SidebarSash />}
        <SidebarInset className={cn("flex min-w-0 flex-col bg-[var(--aries-background)]", mobile && "min-h-0")}>
          {children}
          <UraniaWalkthrough
            ready={daemonReady && manifest !== null}
            manifest={manifest}
            docked={!mobile}
          />
        </SidebarInset>
        {mobile ? (
          <MobileWorkspaceNav
            manifest={manifest}
            recentCharts={recentCharts ?? NO_RECENT_CHARTS}
            activeDocumentId={activeDocument?.id ?? null}
            onMenuCommand={onMenuCommand}
            isMenuCommandEnabled={isMenuCommandEnabled}
          />
        ) : null}
      </SidebarProvider>
      {fullBleed || mobile ? null : (
        <StatusBar chart={chart} />
      )}
    </div>
  );
}
