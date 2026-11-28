// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

// The Graphic Ephemeris menus for a right-clicked event flag or timeline item
// and for a clicked plot point, in place of the plate menu: the timed opens at
// that moment first; on an event then Open in Events (the Events pane on its
// note, as a double-click) and a Tags drawer writing through the Events
// list's store. Every write lands as the daemon's
// chart.events.changed, which refreshes the flags.

import * as React from "react";
import { ContextMenuCheckboxItem, ContextMenuItem, ContextMenuSeparator, ContextMenuSub, ContextMenuSubContent, ContextMenuSubTrigger } from "@/components/ui/context-menu";
import type { EphemerisEventMark, TimedChartAction } from "@/lib/daemon/client";
import { EPHEMERIS_TIMED_OPENS } from "@/lib/chart/ephemeris-menu";
import { useT } from "@/lib/i18n/i18n";
import { rankedEventTags, useChartEventsStore } from "@/stores/chart-events-store";
import { useTagRegistryStore } from "@/stores/tag-registry-store";
import { editSavedChartEventInPane } from "./chart-events-actions";

const NO_COUNTS: Record<string, number> = {};

/** The timed opens at a clicked moment (an event's, a station's, a
 * lunation's, a contact's, a PD mark's), heading that menu; the plate shows
 * them in its "Open at {date}" drawer. */
export function EphemerisTimedOpens({ onTimed, disabled = false }: {
  onTimed: (action: TimedChartAction) => void;
  disabled?: boolean;
}) {
  const t = useT();
  return <>
    {EPHEMERIS_TIMED_OPENS.map(({ action, labelKey }) => (
      <ContextMenuItem key={action} disabled={disabled} onClick={() => onTimed(action)}>{t(labelKey)}</ContextMenuItem>
    ))}
  </>;
}

/** An eclipse disc's Saros commands, the Eclipse list row's own: its series in
 * the list, the plate at the series' first eclipse (read when the menu opens),
 * and a central solar eclipse's path on the map. */
export function EphemerisSarosItems({ firstLabel, onShowSeries, onGoToFirst, onShowPath }: {
  /** The first eclipse's date once read, else null (the item waits disabled). */
  firstLabel: string | null;
  onShowSeries: () => void;
  onGoToFirst: (() => void) | null;
  onShowPath: (() => void) | null;
}) {
  const t = useT();
  return <>
    <ContextMenuItem onClick={onShowSeries}>{t("eclipsesView.showSarosSeries")}</ContextMenuItem>
    <ContextMenuItem disabled={!onGoToFirst} onClick={() => onGoToFirst?.()}>
      {firstLabel ? t("eclipsesView.goToFirstSarosWith", { label: firstLabel }) : t("eclipsesView.goToFirstSaros")}
    </ContextMenuItem>
    <ContextMenuItem disabled={!onShowPath} onClick={() => onShowPath?.()}>{t("eclipsesView.showEclipsePathOnMap")}</ContextMenuItem>
  </>;
}

/** The menu on a right-clicked event, in place of the plate menu: the timed
 * opens at the event's moment, Open in Events (the double-click's route to
 * its note), and a Tags drawer that adds or removes the event's tags. */
export function EphemerisEventMenuGroup({ mark, marks, ownerId, onTimed }: {
  mark: EphemerisEventMark;
  /** The chart's events: their tags join the catalog before the registry has loaded. */
  marks: readonly EphemerisEventMark[];
  ownerId: string | null;
  onTimed: (action: TimedChartAction) => void;
}) {
  const t = useT();
  const registry = useTagRegistryStore((state) => state.catalog);
  const counts = useChartEventsStore((state) => (ownerId ? state.views[ownerId]?.tagCounts : undefined)) ?? NO_COUNTS;
  const catalog = React.useMemo(() => {
    const ranked = rankedEventTags(registry, counts);
    const known = new Set(ranked.map((tag) => tag.id));
    const extra = new Map(marks.flatMap((m) => m.tags).filter((tag) => !known.has(tag.id)).map((tag) => [tag.id, tag]));
    return [...ranked, ...[...extra.values()].sort((a, b) => a.name.localeCompare(b.name))];
  }, [counts, marks, registry]);
  const tagIds = mark.tags.map((tag) => tag.id);
  const setTag = (tagId: string, on: boolean) => {
    if (!ownerId) return;
    const next = on ? [...tagIds, tagId] : tagIds.filter((id) => id !== tagId);
    void useChartEventsStore.getState().setTags(ownerId, mark.id, next)
      .catch((err: unknown) => console.error("[ephemeris-event-tags]", err));
  };
  return <>
    <EphemerisTimedOpens onTimed={onTimed} />
    <ContextMenuSeparator />
    <ContextMenuItem disabled={!ownerId}
      onClick={() => { if (ownerId) editSavedChartEventInPane(ownerId, mark.id, "note"); }}>{t("ephem.openInEvents")}</ContextMenuItem>
    {ownerId && catalog.length > 0 ? (
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("chartEvents.tags")}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-44">
          {catalog.map((tag) => (
            <ContextMenuCheckboxItem key={tag.id} checked={tagIds.includes(tag.id)}
              onCheckedChange={(checked) => setTag(tag.id, Boolean(checked))}>{tag.name}</ContextMenuCheckboxItem>
          ))}
        </ContextMenuSubContent>
      </ContextMenuSub>
    ) : null}
  </>;
}
