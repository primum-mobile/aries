// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Popover } from "@base-ui/react/popover";
import { Plus, Tag as TagIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ContextMenu, ContextMenuContent, ContextMenuItem, ContextMenuTrigger } from "@/components/ui/context-menu";
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuGroup, DropdownMenuLabel, DropdownMenuRadioGroup,
  DropdownMenuRadioItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n/i18n";
import { LIST_BUTTON_PROPS } from "@/lib/list-tokens";
import { setLibraryChartTags, type ChartPickerRow } from "@/lib/daemon/client";
import { patchCachedChartPickerRowTags } from "@/lib/chart-picker/rows-cache";
import { liveTags, rankedTags, tagCounts, tagFilterActive, type Tag, type TagFilter } from "@/lib/tags";
import { useChartEventsStore } from "@/stores/chart-events-store";
import { useTagRegistryStore } from "@/stores/tag-registry-store";
import { EventTagPickerBody, EventTagPopover, type EventTagState } from "./chart-event-tags";
import { ListSegmentedControl, ListToggleDrawer } from "./list-controls";

/** Library rows with tag names from the current registry (renames show, deleted tags drop out). */
export function useLiveLibraryRows(rows: ChartPickerRow[]): ChartPickerRow[] {
  const byId = useTagRegistryStore((state) => state.byId);
  const version = useTagRegistryStore((state) => state.version);
  return React.useMemo(() => rows.map((row) => {
    if (!row.tags?.length) return row;
    const tags = liveTags(row.tags, byId, version);
    return tags.length === row.tags.length && tags.every((tag, i) => tag.name === row.tags![i].name)
      ? row : { ...row, tags };
  }), [rows, byId, version]);
}

/** Library tag names inline after a chart name, in the Events row pill style. */
export function LibraryTagNames({ tags }: { tags?: Tag[] }) {
  if (!tags?.length) return null;
  return <span className="ml-[var(--aries-control-gap)] inline-flex flex-wrap gap-[var(--aries-control-gap-compact)] align-baseline">
    {tags.map((tag) => <span key={tag.id} data-library-tag={tag.id}
      className="rounded-[var(--aries-radius-ui-control-compact)] border border-border px-[var(--aries-control-padding-x-compact)] text-[length:var(--aries-font-size-small)] [overflow-wrap:anywhere]">{tag.name}</span>)}
  </span>;
}

/** Compact Tags filter menu for a library list: tags ranked by use in it, Untagged, Any/All. */
export function TagFilterMenu({ rows, value, onChange }: {
  rows: readonly { tags?: Tag[] }[];
  value: TagFilter;
  onChange: (filter: TagFilter) => void;
}) {
  const t = useT();
  const catalog = useTagRegistryStore((state) => state.catalog);
  const counts = React.useMemo(() => tagCounts(rows), [rows]);
  const ranked = React.useMemo(() => rankedTags(catalog, counts), [catalog, counts]);
  const selected = ranked.filter((tag) => value.tagIds.includes(tag.id));
  const label = value.untagged ? t("chartEvents.untagged") : selected.map((tag) => tag.name).join(", ");
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button type="button" {...LIST_BUTTON_PROPS.command}
        className="max-w-[var(--aries-control-search-width)] min-w-0" aria-pressed={tagFilterActive(value)} />}>
        <TagIcon aria-hidden="true" />
        <span className="truncate">{label ? `${t("chartEvents.tags")}: ${label}` : t("chartEvents.tags")}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[var(--available-height)] overflow-y-auto">
        <DropdownMenuCheckboxItem closeOnClick checked={!tagFilterActive(value)}
          onCheckedChange={() => onChange({ ...value, tagIds: [], untagged: false })}>{t("chartEvents.all")}</DropdownMenuCheckboxItem>
        {ranked.map((tag) => <DropdownMenuCheckboxItem key={tag.id} checked={value.tagIds.includes(tag.id)}
          onCheckedChange={(checked) => onChange({ ...value, untagged: false, tagIds: checked
            ? [...value.tagIds, tag.id] : value.tagIds.filter((id) => id !== tag.id) })}>
          <span className="min-w-0 flex-1 truncate">{tag.name}</span>
          {counts[tag.id] ? <span className="tabular-nums text-muted-foreground">{counts[tag.id]}</span> : null}
        </DropdownMenuCheckboxItem>)}
        <DropdownMenuSeparator />
        <DropdownMenuCheckboxItem checked={value.untagged}
          onCheckedChange={(checked) => onChange({ ...value, tagIds: [], untagged: checked })}>{t("chartEvents.untagged")}</DropdownMenuCheckboxItem>
        {value.tagIds.length > 1 ? <>
          <DropdownMenuSeparator />
          <DropdownMenuGroup>
            <DropdownMenuLabel>{t("chartEvents.match")}</DropdownMenuLabel>
            <DropdownMenuRadioGroup value={value.match}>
              {(["any", "all"] as const).map((match) => <DropdownMenuRadioItem key={match} value={match}
                onClick={() => onChange({ ...value, match })}>{t(match === "any" ? "chartEvents.any" : "chartEvents.all")}</DropdownMenuRadioItem>)}
            </DropdownMenuRadioGroup>
          </DropdownMenuGroup>
        </> : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Label of a Tags filter toggle: the ticked tag names, or Untagged. */
export function useTagFilterLabel(value: TagFilter): string {
  const t = useT();
  const byId = useTagRegistryStore((state) => state.byId);
  if (value.untagged) return t("chartEvents.untagged");
  return value.tagIds.flatMap((id) => byId.get(id)?.name ?? []).join(", ");
}

/** Open chart's Tags filter, in the Collection drawer's toggle style: tags ranked by use with
 * counts, Untagged, Any/All once two are ticked, and New tag for the selected charts. */
export function TagFilterDrawer({ rows, value, onChange, onNewTag, newTagDisabled }: {
  rows: readonly { tags?: Tag[] }[];
  value: TagFilter;
  onChange: (filter: TagFilter) => void;
  onNewTag: () => void;
  newTagDisabled: boolean;
}) {
  const t = useT();
  const catalog = useTagRegistryStore((state) => state.catalog);
  const counts = React.useMemo(() => tagCounts(rows), [rows]);
  const untaggedCount = React.useMemo(() => rows.filter((row) => !row.tags?.length).length, [rows]);
  const items = React.useMemo(() => [
    ...rankedTags(catalog, counts).map((tag) => ({ id: tag.id, label: tag.name, marker: String(counts[tag.id] ?? 0) })),
    { id: UNTAGGED, label: t("chartEvents.untagged"), marker: String(untaggedCount) },
  ], [catalog, counts, untaggedCount, t]);
  // One menu for the drawer, given the tag that was right-clicked.
  const [menuTagId, setMenuTagId] = React.useState<string | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState(false);
  // Deleting removes the tag from every chart and event, as the Events pane's Delete tag does.
  const deleteTag = async (tagId: string) => {
    if (pending) return;
    setPending(true); setError(false);
    try {
      await useChartEventsStore.getState().changeTag("", tagId);
      if (value.tagIds.includes(tagId)) onChange({ ...value, tagIds: value.tagIds.filter((id) => id !== tagId) });
    } catch (err) {
      console.error("[library-tags-delete]", err);
      setError(true);
    } finally { setPending(false); }
  };
  return <>
    <ContextMenu onOpenChange={(open) => { if (!open) setMenuTagId(null); }}>
    <ContextMenuTrigger render={<div onContextMenu={(event) => {
      if (!(event.target as HTMLElement).closest("button[aria-pressed]")) setMenuTagId(null);
    }} />}>
    <ListToggleDrawer label={t("chartEvents.tags")} items={items}
      onItemContextMenu={(item) => setMenuTagId(item.id === UNTAGGED ? null : String(item.id))}
      isActive={(item) => item.id === UNTAGGED ? value.untagged : value.tagIds.includes(item.id)}
      onToggle={(item, active) => onChange(item.id === UNTAGGED
        ? { ...value, tagIds: [], untagged: active }
        : { ...value, untagged: false, tagIds: active ? [...value.tagIds, item.id] : value.tagIds.filter((id) => id !== item.id) })}
      actions={[{ id: "new-tag", label: t("picker.newTagMenu"), icon: <Plus className="size-[var(--aries-control-icon-size)]" />,
        onClick: onNewTag, disabled: newTagDisabled }]} />
    </ContextMenuTrigger>
    {menuTagId ? <ContextMenuContent>
      <ContextMenuItem disabled={pending} onClick={() => void deleteTag(menuTagId)}>{t("chartEvents.deleteTag")}</ContextMenuItem>
    </ContextMenuContent> : null}
    </ContextMenu>
    {error ? <div role="alert" className="text-[length:var(--aries-font-size-small)] text-destructive">{t("chartEvents.tagError")}</div> : null}
    {value.tagIds.length > 1 ? <div className="pb-[var(--aries-pane-header-padding-y)]">
      <ListSegmentedControl label={t("chartEvents.match")}
        options={[{ value: "any", label: t("chartEvents.any") }, { value: "all", label: t("chartEvents.all") }]}
        value={value.match} onChange={(match) => onChange({ ...value, match })} />
    </div> : null}
  </>;
}

const UNTAGGED = ":untagged";

/** The Tags chooser for selected library charts; the daemon writes each chart's collection record. */
export function LibraryTagsButton({ rows, open, onOpenChange, disabled = false }: {
  rows: ChartPickerRow[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
}) {
  const t = useT();
  const catalog = useTagRegistryStore((state) => state.catalog);
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState(false);
  const targets = React.useMemo(() => rows.filter((row) => row.chartId), [rows]);
  const ranked = React.useMemo(() => rankedTags(catalog, tagCounts(targets)), [catalog, targets]);
  const stateOf = (tag: Tag): EventTagState => {
    const count = targets.filter((row) => row.tags?.some((item) => item.id === tag.id)).length;
    return count === 0 ? "none" : count === targets.length ? "all" : "some";
  };
  const write = async (edit: { add?: string[]; remove?: string[]; name?: string }) => {
    if (pending || !targets.length) return false;
    setPending(true); setError(false);
    try {
      const result = await setLibraryChartTags(targets, edit);
      useChartEventsStore.getState().applyTagCatalog(result.tagCatalog, result.catalogVersion);
      patchCachedChartPickerRowTags(result.tags);
      useChartEventsStore.getState().applyLibraryTags(result.tags);
      return true;
    } catch (err) {
      console.error("[library-tags]", err);
      setError(true);
      return false;
    } finally { setPending(false); }
  };
  return (
    <EventTagPopover open={open} anchor={anchor} onOpenChange={(value) => { onOpenChange(value); if (!value) setError(false); }}
      trigger={<Popover.Trigger ref={setAnchor} disabled={disabled || !targets.length}
        render={<Button type="button" {...LIST_BUTTON_PROPS.command} />}>
        <TagIcon aria-hidden="true" />{t("chartEvents.tags")}
      </Popover.Trigger>}>
      <EventTagPickerBody catalog={ranked} pending={pending} error={error} stateOf={stateOf}
        onToggle={(tag, state) => void write(state === "all" ? { remove: [tag.id] } : { add: [tag.id] })}
        onCreate={(name) => write({ name })} />
    </EventTagPopover>
  );
}
