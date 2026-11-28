// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Popover } from "@base-ui/react/popover";
import { Check, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/i18n";
import { useChartEventsStore, type EventTag, type SavedChartEvent } from "@/stores/chart-events-store";

const pillClass = "h-auto min-h-[var(--aries-control-height-compact)] whitespace-normal px-[var(--aries-control-padding-x-compact)] text-[length:var(--aries-font-size-small)] [overflow-wrap:anywhere]";

export function EventTagPill({ active = false, ...props }: React.ComponentProps<typeof Button> & { active?: boolean }) {
  return <Button type="button" size="xs" variant={active ? "default" : "outline"}
    className={pillClass} aria-pressed={active} {...props} />;
}

export type EventTagState = "all" | "some" | "none";

/** Tag search, toggle and create for one event or a whole selection. A tag on
 * only some of the selected events reads as mixed; toggling it adds it to all. */
export function EventTagPickerBody({ catalog, stateOf, pending, error, onToggle, onCreate }: {
  catalog: EventTag[];
  stateOf: (tag: EventTag) => EventTagState;
  pending: boolean;
  error: boolean;
  onToggle: (tag: EventTag, state: EventTagState) => void;
  onCreate: (name: string) => Promise<boolean>;
}) {
  const t = useT();
  const [query, setQuery] = React.useState("");
  const clean = query.trim().replace(/\s+/g, " ");
  const matching = catalog.filter((tag) => tag.name.toLocaleLowerCase().includes(clean.toLocaleLowerCase()));
  const existing = catalog.find((tag) => tag.name.toLocaleLowerCase() === clean.toLocaleLowerCase());
  return <>
    <form className="flex items-center border-b border-border"
      style={{ paddingBottom: "var(--aries-control-padding-x)" }} onSubmit={(e) => {
      e.preventDefault();
      if (!clean || pending) return;
      if (existing) {
        const state = stateOf(existing);
        if (state !== "all") onToggle(existing, state);
        setQuery("");
      } else void onCreate(clean).then((ok) => { if (ok) setQuery(""); });
    }}>
      <input autoFocus maxLength={64} value={query} aria-label={t("chartEvents.findTag")}
        data-aries-control-appearance="local"
        className="w-full min-w-0 border-0 bg-transparent p-0 text-inherit shadow-none outline-none placeholder:text-muted-foreground"
        placeholder={t("chartEvents.findTag")} onChange={(e) => setQuery(e.target.value)} />
      {clean && !existing ? <Button type="submit" size="xs" variant="ghost" disabled={pending} aria-label={t("chartEvents.createTag")}>
        <Plus />
      </Button> : null}
    </form>
    <div className="flex max-h-[var(--aries-pane-drawer-list-max-height)] flex-wrap gap-[var(--aries-control-gap)] overflow-y-auto"
      style={{ paddingTop: "var(--aries-control-padding-x)" }}>
      {matching.map((tag) => {
        const state = stateOf(tag);
        return <EventTagPill key={tag.id} disabled={pending} variant="outline" active={state === "all"}
          aria-pressed={state === "some" ? "mixed" : state === "all"} onClick={() => onToggle(tag, state)}>
          {state === "all" ? <Check /> : state === "some" ? <Minus /> : null}{tag.name}
        </EventTagPill>;
      })}
    </div>
    {error ? <div role="alert">{t("chartEvents.tagError")}</div> : null}
  </>;
}

/** Shared popover surface for the tag picker, bounded by the right pane. */
export function EventTagPopover({ open, onOpenChange, trigger, anchor, children }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  trigger: React.ReactNode;
  anchor: HTMLElement | null;
  children: React.ReactNode;
}) {
  const t = useT();
  return (
    <Popover.Root open={open} onOpenChange={onOpenChange}>
      {trigger}
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="start" sideOffset={4}
          collisionBoundary={anchor?.closest('[data-right-pane-module]') ?? undefined} className="z-[120]">
          <Popover.Popup data-aries-surface="popover" aria-label={t("chartEvents.tags")}
            className="w-64 max-w-[var(--available-width)] rounded-[var(--aries-radius-popover)] border border-border bg-[var(--aries-popover-background)] text-[color:var(--aries-popover-text)] shadow-sm outline-none"
            style={{ padding: "var(--aries-control-padding-x)" }}
            onClick={(e) => e.stopPropagation()} onContextMenu={(e) => e.stopPropagation()}>
            {open ? children : null}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** The tag picker for one saved event: each toggle or new tag is one daemon
 * write. Mounted while its popover is open, so an error clears on close.
 * Shared by the Events list and the Graphic Ephemeris flags. */
export function SingleEventTagPicker({ documentId, eventId, tags, catalog }: {
  documentId: string;
  eventId: string;
  tags: readonly EventTag[];
  catalog: EventTag[];
}) {
  const [pending, setPending] = React.useState(false);
  const [error, setError] = React.useState(false);
  const write = async (ids: string[], name?: string) => {
    if (pending) return false;
    setPending(true); setError(false);
    try {
      await useChartEventsStore.getState().setTags(documentId, eventId, ids, name);
      return true;
    } catch { setError(true); return false; }
    finally { setPending(false); }
  };
  const ids = tags.map((item) => item.id);
  return <EventTagPickerBody catalog={catalog} pending={pending} error={error}
    stateOf={(tag) => ids.includes(tag.id) ? "all" : "none"}
    onToggle={(tag, state) => void write(state === "all" ? ids.filter((id) => id !== tag.id) : [...ids, tag.id])}
    onCreate={(name) => write(ids, name)} />;
}

export function EventTagEditor({ documentId, event, catalog, onTagContext, onEditing, quiet = false, singleLine = false, readOnly = false }: {
  documentId: string;
  event: SavedChartEvent;
  catalog: EventTag[];
  onTagContext: (tag: EventTag) => void;
  onEditing: (id: string | null) => void;
  /** Tags as the row's muted text instead of outlined pills; the add mark shows on row hover. */
  quiet?: boolean;
  /** One line that ends in an ellipsis instead of wrapping (two-line event row). */
  singleLine?: boolean;
  /** The tags alone, laid out as in the row, without the picker or its "+" (a drag ghost). */
  readOnly?: boolean;
}) {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const tags = event.tags ?? [];
  const layout = singleLine ? "h-auto min-w-0 max-w-full flex-nowrap justify-start overflow-hidden px-0 whitespace-nowrap"
    : "h-auto max-w-full flex-wrap justify-start px-0 whitespace-normal";
  const tagContent = quiet ? <span className={`aries-list-secondary-text font-normal ${singleLine ? "min-w-0 truncate" : "[overflow-wrap:anywhere]"}`}>
    {tags.map((tag, index) => <React.Fragment key={tag.id}>{index ? ", " : null}<span data-event-tag={tag.id}
      onContextMenu={() => onTagContext(tag)}>{tag.name}</span></React.Fragment>)}
  </span> : tags.map((tag) => <span key={tag.id} data-event-tag={tag.id}
    onContextMenu={() => onTagContext(tag)}
    className={`rounded-[var(--aries-radius-ui-control-compact)] border border-border px-[var(--aries-control-padding-x-compact)] text-[length:var(--aries-font-size-small)] ${singleLine ? "shrink-0" : "[overflow-wrap:anywhere]"}`}>{tag.name}</span>);
  // Laid out as the trigger button (size xs) lays its content out.
  if (readOnly) return <span className={`inline-flex items-center gap-[var(--aries-control-gap-compact)] text-[length:var(--aries-font-size-base)] ${layout}`}>{tagContent}</span>;
  return (
    <EventTagPopover open={open} anchor={anchor} onOpenChange={(value) => {
      setOpen(value); onEditing(value ? event.id : null);
    }} trigger={<Popover.Trigger ref={setAnchor} render={<Button type="button" size="xs" variant="ghost"
        className={layout}
        aria-label={t("chartEvents.tags")} />} onClick={(e) => {
          // A Command/Shift-click selects the event through its row instead of opening the picker.
          if (e.metaKey || e.ctrlKey || e.shiftKey) { e.preventBaseUIHandler(); return; }
          e.stopPropagation();
        }}
        onDoubleClick={(e) => e.stopPropagation()}>
        {tagContent}
        <Plus className={quiet ? "shrink-0 opacity-0 group-hover/event:opacity-100 group-focus-within/event:opacity-100 group-data-[state=selected]/event:opacity-100" : undefined} />
      </Popover.Trigger>}>
      <SingleEventTagPicker documentId={documentId} eventId={event.id} tags={tags} catalog={catalog} />
    </EventTagPopover>
  );
}
