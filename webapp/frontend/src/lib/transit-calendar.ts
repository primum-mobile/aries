// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { OptionsSearch } from "./daemon/client";

export type TransitCalendarField = Extract<keyof OptionsSearch, `search_calendar_${string}`>;
export type TransitCalendarContents = Pick<OptionsSearch, TransitCalendarField>;

/** What the Transit Calendar can list, in the order the menus show it. The
 * daemon options (`search` group) hold the choices and their ship defaults. */
export const SEARCH_CALENDAR_CONTENTS: readonly { field: TransitCalendarField; labelKey: string }[] = [
  { field: "search_calendar_aspects", labelKey: "search.techCelestialWeather" },
  { field: "search_calendar_ingresses", labelKey: "search.calendarIngresses" },
  { field: "search_calendar_synodic", labelKey: "search.calendarSynodic" },
  { field: "search_calendar_lunations", labelKey: "search.techLunations" },
  { field: "search_calendar_eclipses", labelKey: "search.techEclipses" },
  { field: "search_calendar_heliacal", labelKey: "search.techHeliacalPhases" },
];

export type TransitCalendarQuery = {
  techniques: string[];
  includeSignChanges: boolean;
  signChangeIngresses: boolean;
  signChangeSynodic: boolean;
};

/** The Search query parts the Transit Calendar button runs with. */
export function transitCalendarQuery(contents: TransitCalendarContents): TransitCalendarQuery {
  const techniques: string[] = [];
  if (contents.search_calendar_aspects) techniques.push("mundane_weather");
  if (contents.search_calendar_heliacal) techniques.push("heliacal_phases");
  if (contents.search_calendar_lunations) techniques.push("lunations");
  if (contents.search_calendar_eclipses) techniques.push("eclipses");
  const signChangeIngresses = contents.search_calendar_ingresses;
  const signChangeSynodic = contents.search_calendar_synodic;
  return {
    techniques,
    includeSignChanges: signChangeIngresses || signChangeSynodic,
    // An unused part stays on, the neutral value of the Ingress/Synodic filter.
    signChangeIngresses: signChangeIngresses || !signChangeSynodic,
    signChangeSynodic: signChangeSynodic || !signChangeIngresses,
  };
}
