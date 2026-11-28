// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * View menu: what Tab and Shift+Tab do on the active view, so the menu names
 * the key's action and greys it where the key does nothing (2026-11-27).
 * Charts: the daemon reports Tab's action (`snapshot.tabAction`, the same
 * branches `toggle_comparison` takes); on a radix chart Tab and Shift+Tab
 * switch the dashboard. Graphic Ephemeris: Tab shows or hides the natal chart.
 * Astrolabe: Tab steps to the next projection.
 */
import type { ChartDashboard } from "@/lib/chart/types";

export const VIEW_TAB_COMMAND = "menu.view.tab";
export const VIEW_DASHBOARD_COMMAND = "menu.view.dashboard";
/** The astrolabe's own Tab (next projection), raised by the View menu item. */
export const ASTROLABE_NEXT_PROJECTION_EVENT = "aries:astrolabe-next-projection";

const TAB_ACTION_LABELS: Record<string, string> = {
  "swap-centre": "view.tab.swapCentre",
  "show-davison": "view.tab.showDavison",
  "show-midpoint": "view.tab.showMidpoint",
  "show-one-chart": "view.tab.showOneChart",
  "show-all-charts": "view.tab.showAllCharts",
  "show-comparison": "view.tab.showComparison",
  "hide-comparison": "view.tab.hideComparison",
  "switch-view": "view.tab.switchView",
};

export type ViewKeyState = {
  /** `visible` false: the row is left out (a radix chart: the Dashboard toggle is what Tab does). */
  tab: { labelKey: string; enabled: boolean; visible: boolean };
  /** `accelerator`: the key it shows: Tab on a radix chart, where Tab is the toggle; Shift+Tab elsewhere. */
  dashboard: { enabled: boolean; checked: boolean; accelerator: "Tab" | "Shift+Tab" };
};

export function viewKeyState(input: {
  documentKind: string | null | undefined;
  dashboard: ChartDashboard | null | undefined;
  tabAction: string | null | undefined;
  /** The frame's dashboard view (null: the daemon's `enabled`). */
  dashboardView: boolean | null;
}): ViewKeyState {
  const off = { enabled: false, checked: false, accelerator: "Shift+Tab" as const };
  if (input.documentKind === "ephemeris") return { tab: { labelKey: "view.tab.natalChart", enabled: true, visible: true }, dashboard: off };
  if (input.documentKind === "astrolabe") return { tab: { labelKey: "view.tab.nextProjection", enabled: true, visible: true }, dashboard: off };
  const dashboard = input.dashboard?.eligible ? input.dashboard : null;
  const shown = Boolean(dashboard && (input.dashboardView ?? dashboard.enabled));
  const radix = Boolean(dashboard && (dashboard.kind ?? "radix") === "radix");
  const dashboardItem = { enabled: Boolean(dashboard), checked: shown, accelerator: radix ? "Tab" as const : "Shift+Tab" as const };
  if (radix) {
    return { tab: { labelKey: "view.tab.switchView", enabled: false, visible: false }, dashboard: dashboardItem };
  }
  const labelKey = input.tabAction ? TAB_ACTION_LABELS[input.tabAction] : undefined;
  return {
    tab: labelKey ? { labelKey, enabled: true, visible: true } : { labelKey: "view.tab.switchView", enabled: false, visible: true },
    dashboard: dashboardItem,
  };
}
