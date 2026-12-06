// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import { Input } from "@/components/ui/input";
import {
  dateConventionPlaceholder,
  formatIsoDateDisplay,
  parseDateDisplayInput,
  type DateConvention,
} from "@/lib/date-display";
import {
  adjacentMomentSegment,
  momentSegmentAtCaret,
  momentSegmentRange,
  momentSegmentRuns,
  readDateDraft,
  settleDateDraft,
  stepIsoDate,
  textOffsetAtPointer,
  typeMomentDigit,
  WHEEL_STEP_PX,
  type DateSegment,
} from "@/lib/date-segments";

/**
 * A date as a segmented field, as the chart's moment field in the navigation
 * bar works: a click selects the whole year, month or day; ↑/↓ (or the scroll
 * wheel over a part) step it, carrying into the parts above; ←/→ move to the
 * part beside it; digits fill the selected part and move on once it is full.
 * Free typing still works (a bare year or year and month reads as its first
 * day on leaving the field). Enter applies the date and calls `onSubmit`;
 * Esc puts back the date the field had when it took focus.
 */
export function SegmentedDateInput({
  value,
  convention,
  onChange,
  onSubmit,
  onValidityChange,
  className,
  "aria-label": ariaLabel,
}: {
  /** ISO day (YYYY-MM-DD). */
  value: string;
  convention: DateConvention;
  /** A complete, valid date: every step, every filled part, valid typed text. */
  onChange: (iso: string) => void;
  /** Enter, with the date the field now holds. */
  onSubmit?: (iso: string) => void;
  onValidityChange?: (valid: boolean) => void;
  className?: string;
  "aria-label"?: string;
}) {
  const formatted = formatIsoDateDisplay(value, convention);
  // Text that differs from the value: digits typed into a part that do not
  // make a date yet, or free typing. Null shows the value.
  const [draft, setDraft] = React.useState<string | null>(null);
  const [free, setFree] = React.useState(false);
  const shown = draft ?? formatted;
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  // The latest date, ahead of the parent's next render during a burst of steps.
  const latestRef = React.useRef(value);
  React.useLayoutEffect(() => {
    latestRef.current = value;
  }, [value]);
  const originRef = React.useRef(value);
  const entryRef = React.useRef<{ start: number; digits: string } | null>(null);
  const selectionRef = React.useRef<[number, number] | null>(null);
  const pointerFocusRef = React.useRef(false);
  const skipBlurRef = React.useRef(false);

  // Re-select the stepped or filled part once its new text is on screen.
  React.useLayoutEffect(() => {
    const input = inputRef.current;
    const selection = selectionRef.current;
    if (!input || !selection || document.activeElement !== input) return;
    input.setSelectionRange(selection[0], selection[1]);
  }, [shown]);

  const select = (range: [number, number] | null) => {
    selectionRef.current = range;
    const input = inputRef.current;
    if (range && input && document.activeElement === input) input.setSelectionRange(range[0], range[1]);
  };
  const report = (valid: boolean) => onValidityChange?.(valid);
  const apply = (iso: string) => {
    // Compared with both: a burst of steps can come back to `value` before
    // the parent has rendered the steps in between.
    const changed = iso !== value || iso !== latestRef.current;
    latestRef.current = iso;
    if (changed) onChange(iso);
  };

  /** The part `caret` is in, stepped by `delta` from the date on screen. */
  const step = (caret: number, delta: number) => {
    const text = shown;
    const base = (draft !== null ? parseDateDisplayInput(draft, convention, { partial: true }) : null)
      ?? latestRef.current;
    const segment = momentSegmentAtCaret(text, caret, convention) as DateSegment;
    const index = Math.max(0, momentSegmentRuns(text).findIndex(([, end]) => caret <= end));
    const next = stepIsoDate(base, segment, delta);
    if (!next) return;
    entryRef.current = null;
    setDraft(null);
    setFree(false);
    report(true);
    apply(next);
    const nextText = formatIsoDateDisplay(next, convention);
    select(momentSegmentRuns(nextText)[index] ?? null);
  };

  /** Typed or partly filled text becomes the value, or gives way to it. */
  const settle = (): string => {
    entryRef.current = null;
    if (draft === null) return latestRef.current;
    const iso = settleDateDraft(draft, latestRef.current, convention);
    setDraft(null);
    setFree(false);
    report(true);
    apply(iso);
    return iso;
  };

  // Scrolling over a part steps it (no focus needed). Native listener:
  // React's wheel handler is passive and cannot keep the page from scrolling.
  const wheelRef = React.useRef(0);
  const stepRef = React.useRef(step);
  React.useLayoutEffect(() => {
    stepRef.current = step;
  });
  React.useEffect(() => {
    const input = inputRef.current;
    if (!input) return;
    const onWheel = (event: WheelEvent) => {
      if (free || event.ctrlKey || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      event.preventDefault();
      let notches: number;
      if (event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
        wheelRef.current += event.deltaY;
        notches = Math.trunc(wheelRef.current / WHEEL_STEP_PX);
        wheelRef.current -= notches * WHEEL_STEP_PX;
      } else {
        wheelRef.current = 0;
        notches = Math.sign(event.deltaY);
      }
      if (!notches) return;
      // Scrolling up (content moving down) goes later, as ↑ does.
      stepRef.current(textOffsetAtPointer(input, input.value, event.clientX), -notches);
    };
    input.addEventListener("wheel", onWheel, { passive: false });
    return () => input.removeEventListener("wheel", onWheel);
  }, [free]);

  const wholePartSelected = (input: HTMLInputElement): [number, number] | null => {
    const start = input.selectionStart ?? 0;
    const end = input.selectionEnd ?? 0;
    const range = momentSegmentRange(input.value, start);
    return range && range[0] === start && range[1] === end ? range : null;
  };

  return (
    <Input
      ref={inputRef}
      type="text"
      inputMode="numeric"
      value={shown}
      aria-label={ariaLabel}
      placeholder={dateConventionPlaceholder(convention)}
      className={className}
      onPointerDown={(event) => {
        if (document.activeElement !== event.currentTarget) pointerFocusRef.current = true;
      }}
      onFocus={(event) => {
        originRef.current = value;
        // Keyboard focus takes the first part; a click picks its part on mouse-up.
        if (!pointerFocusRef.current) {
          const first = momentSegmentRuns(event.currentTarget.value)[0] ?? null;
          selectionRef.current = first;
          if (first) event.currentTarget.setSelectionRange(first[0], first[1]);
        }
        pointerFocusRef.current = false;
      }}
      onMouseUp={(event) => {
        const input = event.currentTarget;
        // A drag keeps its own selection; a plain click takes the part.
        if (free || input.selectionStart !== input.selectionEnd) return;
        entryRef.current = null;
        select(momentSegmentRange(input.value, input.selectionStart ?? 0));
      }}
      onChange={(event) => {
        // Only free typing, deleting and pasting reach here; parts are typed in onKeyDown.
        const text = event.currentTarget.value;
        entryRef.current = null;
        selectionRef.current = null;
        setFree(true);
        setDraft(text);
        // Partial years and months apply only on leaving the field or Enter,
        // so typing a full date does not pass through 1 January.
        const { iso, valid } = readDateDraft(text, convention);
        report(valid);
        if (iso) apply(iso);
      }}
      onBlur={() => {
        if (skipBlurRef.current) {
          skipBlurRef.current = false;
          return;
        }
        selectionRef.current = null;
        settle();
      }}
      onKeyDown={(event) => {
        const input = event.currentTarget;
        const plain = !event.metaKey && !event.ctrlKey && !event.altKey;
        if (event.key === "Enter") {
          event.preventDefault();
          const caret = input.selectionStart ?? 0;
          const index = Math.max(0, momentSegmentRuns(input.value).findIndex(([, end]) => caret <= end));
          const iso = settle();
          select(momentSegmentRuns(formatIsoDateDisplay(iso, convention))[index] ?? null);
          onSubmit?.(iso);
        } else if (event.key === "Escape") {
          event.preventDefault();
          entryRef.current = null;
          setDraft(null);
          setFree(false);
          report(true);
          apply(originRef.current);
          skipBlurRef.current = true;
          input.blur();
        } else if ((event.key === "ArrowUp" || event.key === "ArrowDown") && !event.metaKey && !event.ctrlKey) {
          if (free && !parseDateDisplayInput(input.value, convention, { partial: true })) return;
          event.preventDefault();
          step(input.selectionStart ?? 0, event.key === "ArrowUp" ? 1 : -1);
        } else if (free) {
          return;
        } else if ((event.key === "ArrowLeft" || event.key === "ArrowRight") && plain && !event.shiftKey) {
          // With a whole part selected, ←/→ select the part beside it.
          const range = wholePartSelected(input);
          if (!range) return;
          event.preventDefault();
          entryRef.current = null;
          const next = adjacentMomentSegment(input.value, range[0], event.key === "ArrowLeft" ? -1 : 1);
          if (next) select(next);
        } else if (plain && /^[.\-/ ]$/.test(event.key)) {
          // A separator moves on to the next part.
          const range = wholePartSelected(input);
          if (!range) return;
          event.preventDefault();
          entryRef.current = null;
          const next = adjacentMomentSegment(input.value, range[0], 1);
          if (next) select(next);
        } else if (plain && /^\d$/.test(event.key)) {
          // Digits fill the selected part, as native date fields take them.
          const range = wholePartSelected(input);
          if (!range) return;
          event.preventDefault();
          const entry = entryRef.current?.start === range[0] ? entryRef.current.digits : "";
          const result = typeMomentDigit(
            input.value, range, entry, event.key,
            momentSegmentAtCaret(input.value, range[0], convention),
          );
          entryRef.current = result.complete ? null : { start: range[0], digits: result.entry };
          const iso = result.send ? parseDateDisplayInput(result.text, convention) : null;
          selectionRef.current = result.selection;
          if (iso) {
            setDraft(null);
            report(true);
            apply(iso);
          } else {
            setDraft(result.text);
            report(readDateDraft(result.text, convention).valid);
          }
          select(result.selection);
        }
      }}
    />
  );
}
