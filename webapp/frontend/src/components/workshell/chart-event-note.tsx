// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { useT } from "@/lib/i18n/i18n";
import { LIST_TEXT_CLASSES } from "@/lib/list-tokens";
import { EMPTY_EVENT_NOTE, eventNoteKey, useEventNotesStore, type EventNoteTarget } from "@/stores/event-notes-store";

export function ChartEventNote({ target, rowId, expanded, revealEmpty, onEditing }: {
  target: EventNoteTarget;
  /** The event row this note belongs to; a library reference's note target is the chart, not the event. */
  rowId?: string;
  expanded: boolean;
  /** An empty note shows its "Add note" affordance only on the selected event, never as filler on every row. */
  revealEmpty: boolean;
  onEditing: (eventId: string, expanded: boolean) => void;
}) {
  const t = useT();
  const key = eventNoteKey(target);
  const note = useEventNotesStore((state) => state.notes[key] ?? EMPTY_EVENT_NOTE);
  const targetRef = React.useRef(target);
  React.useLayoutEffect(() => { targetRef.current = target; }, [target]);
  const textareaRef = React.useRef<HTMLTextAreaElement>(null);
  React.useEffect(() => {
    const controller = new AbortController();
    void useEventNotesStore.getState().load(targetRef.current, controller.signal);
    const refresh = () => { void useEventNotesStore.getState().load(targetRef.current, controller.signal, true); };
    window.addEventListener("focus", refresh);
    window.addEventListener("aries://notes-changed", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("aries://notes-changed", refresh);
      controller.abort();
      // The editor's open state stays with the pane: a row leaving the list
      // window, or React remounting it (dev double effects on the pane's
      // first opening), never closes the editor it was asked to open.
      void useEventNotesStore.getState().flush(key);
    };
  }, [key]);
  React.useEffect(() => {
    if (!expanded) return;
    const controller = new AbortController();
    void useEventNotesStore.getState().load(targetRef.current, controller.signal, true);
    return () => {
      controller.abort();
      void useEventNotesStore.getState().flush(key);
    };
  }, [expanded, key]);
  // The caret goes to the end of the note, ready to add to it, once its text
  // is there: an editor opened with the pane (first open from the Graphic
  // Ephemeris) waits for the note, so the caret lands after the text and the
  // pane's own mounting has settled before the editor takes the focus.
  const caretPlacedRef = React.useRef(false);
  React.useEffect(() => {
    if (!expanded) { caretPlacedRef.current = false; return; }
    if (!note.loaded || caretPlacedRef.current) return;
    // A pane still opening may not take focus yet: try again for a few frames.
    let frame = 0;
    let tries = 0;
    const place = () => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus({ preventScroll: true });
      if (document.activeElement === el) {
        caretPlacedRef.current = true;
        el.setSelectionRange(el.value.length, el.value.length);
      } else if (++tries < 60) frame = requestAnimationFrame(place);
    };
    frame = requestAnimationFrame(place);
    return () => cancelAnimationFrame(frame);
  }, [expanded, key, note.loaded]);
  // The editor grows to its whole text so pasted notes are visible at once;
  // the pane scroller, not a nested box, scrolls a long note.
  React.useLayoutEffect(() => {
    const el = textareaRef.current;
    if (!expanded || !el) return;
    const fit = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    fit();
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fit();
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [expanded, note.text]);
  const preview = note.text.trim();
  const label = t("chartEvents.noteFor", { name: target.name });
  const close = () => {
    void useEventNotesStore.getState().flush(key);
    onEditing(rowId ?? target.eventId, false);
  };
  return (
    <div data-event-note className="w-[calc(100cqw_-_2_*_max(var(--aries-list-cell-x),var(--aries-list-outer-x)))] whitespace-normal" onClick={(event) => event.stopPropagation()} onContextMenu={(event) => event.stopPropagation()}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) close(); }}>
      {expanded ? (
        <textarea ref={textareaRef} rows={3} wrap="soft" value={note.text} readOnly={!note.loaded}
          data-aries-control-appearance="local"
          aria-label={label} aria-busy={note.loading || note.saving}
          placeholder={t(note.loading ? "notes.loadingNotes" : "editor.notesPlaceholder")}
          className="block w-full resize-none appearance-none overflow-hidden whitespace-pre-wrap [overflow-wrap:anywhere] rounded-none border-0 bg-transparent p-0 text-inherit shadow-none outline-none field-sizing-fixed placeholder:text-muted-foreground"
          onChange={(event) => useEventNotesStore.getState().edit(target, event.target.value)}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Escape") { event.preventDefault(); close(); }
          }} />
      ) : !preview && !revealEmpty && !note.error ? (
        <span data-note-empty hidden />
      ) : (
        <button type="button" aria-label={label} aria-expanded={false}
          className={`block w-full cursor-text text-left ${LIST_TEXT_CLASSES.secondary}`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            // Select before blur collapses the previous row and moves this target.
            event.preventDefault();
            onEditing(rowId ?? target.eventId, true);
          }}
          onClick={() => onEditing(rowId ?? target.eventId, true)}>
          <span className="line-clamp-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{preview || t("chartEvents.addNote")}</span>
        </button>
      )}
      {note.error ? <div role="alert" className="text-destructive whitespace-normal [overflow-wrap:anywhere]">
        {t(note.error)}
        <Button type="button" size="xs" variant="ghost" onClick={() => {
          if (note.error === "notes.externalConflict") void useEventNotesStore.getState().load(target, undefined, true, true);
          else if (note.loaded) void useEventNotesStore.getState().flush(key);
          else void useEventNotesStore.getState().load(target);
        }}>{t(note.error === "notes.externalConflict" ? "wheelPreset.retry" : "aspectList.retry")}</Button>
      </div> : null}
    </div>
  );
}
