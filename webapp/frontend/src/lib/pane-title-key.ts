// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * The i18n key of a right-pane view's own name, from its store key and pane
 * object. Shared by the touch minimized bar and the sidebar's List glyph.
 */
export function paneTitleKey(kind: string, pane: object | null): string | null {
  const fields = (pane ?? {}) as { initialTab?: unknown; content?: unknown };
  switch (kind) {
    case "transitSearchPane":
      return "toolbar.transitSearch";
    case "transitListPane":
      return "sidebar.action.transits";
    case "directionsPane":
      if (fields.initialTab === "secondary") return "dirview.secondaryProgressions";
      if (fields.initialTab === "circumambulation") return "dirview.circumambulations";
      return "dirview.primaryDirections";
    case "timeLordPane":
      return "sidebar.group.time-lords";
    case "zodiacalReleasingPane":
      return "zrview.zodiacalReleasing";
    case "firdariaPane":
      return "firdview.firdaria";
    case "decennialsPane":
      return "decview.decennials";
    case "profectionsPane":
      return "profview.profections";
    case "eclipsesPane":
      return "eclipsesView.eclipses";
    case "pdPositionsPane":
      return "table.pd_positions";
    case "synodicCyclesPane":
      return "table.synodic_cycles";
    case "chartEventsPane":
      return "chartEvents.title";
    case "aspectListPane":
      return "aspectList.title";
    case "calendarPane":
      return "editor.calendar";
    case "ephemerisControlsPane":
      return "ephem.viewControls";
    case "featureCatalogPane":
      if (fields.content === "help") return "help.title";
      if (fields.content === "whats-new") return "license.whatsNewTitle";
      if (fields.content === "notices") return "about.link.notices";
      if (fields.content === "license") return "about.link.license";
      return "featureCatalog.title";
    default:
      return null;
  }
}
