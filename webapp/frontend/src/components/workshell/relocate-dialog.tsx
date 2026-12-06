// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { relocateState, type PlaceCandidate, type RelocateState } from "@/lib/daemon/client";
import { formatCoordinate } from "@/lib/coordinate-input";
import { useT } from "@/lib/i18n/i18n";
import { PlaceSearchField } from "./place-search-field";

// One fixed body: six list rows hold the chart's place, the search results or
// the picked place, so the window never changes height while you type.
const PANEL_CLASS =
  "h-[calc(var(--aries-list-row-height-standard)*6+2px)] min-w-0 overflow-hidden rounded-[var(--aries-radius-control-compact)] border border-border/50";
const DETAIL_ROW_CLASS =
  "grid h-[var(--aries-list-row-height-standard)] grid-cols-[minmax(0,2fr)_minmax(0,3fr)] items-center gap-[var(--aries-form-row-gap)] px-[var(--aries-control-padding-x-compact)]";

/** Charts > Relocate (⌘⇧R): the shared place search (cities, addresses,
 * coordinates). The active chart moves to the picked place at the same
 * moment. The caller applies the result and mounts the dialog only while
 * open, so each opening starts empty. */
export function RelocateDialog({ open, onOpenChange, onRelocate }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Resolves true when the chart moved. */
  onRelocate: (place: PlaceCandidate) => Promise<boolean>;
}) {
  const t = useT();
  const fieldRef = React.useRef<HTMLDivElement>(null);
  const [state, setState] = React.useState<RelocateState | null>(null);
  const [value, setValue] = React.useState("");
  const [picked, setPicked] = React.useState<PlaceCandidate | null>(null);
  const [pending, setPending] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  // Typing after a pick starts a new search; the old place no longer applies.
  const place = picked && value === picked.label ? picked : null;
  const unavailable = state !== null && !state.canRelocate;

  React.useEffect(() => {
    const controller = new AbortController();
    relocateState(controller.signal)
      .then(setState)
      .catch((err) => {
        if (!controller.signal.aborted) console.error("[relocate-state]", err);
      });
    return () => controller.abort();
  }, []);

  const confirm = async () => {
    if (!place || pending || unavailable) return;
    setPending(true);
    setFailed(false);
    const moved = await onRelocate(place);
    setPending(false);
    if (moved) onOpenChange(false);
    else setFailed(true);
  };

  const shown = place ?? state?.place ?? null;
  const details: [string, string][] = shown
    ? [
        [t(place ? "relocate.newPlace" : "relocate.currentPlace"), shown.label],
        [t("relocate.region"), shown.countryName],
        [t("common.latitude"), formatCoordinate(shown.lat, "lat")],
        [t("common.longitude"), formatCoordinate(shown.lon, "lon")],
        [t("editor.altitude"), shown.altitude ? `${shown.altitude} ${t("editor.meters")}` : ""],
        [t("relocate.timeZone"), shown.tzid],
      ].filter((row): row is [string, string] => Boolean(row[1]))
    : [];

  const idle = (
    <dl className="flex flex-col text-[length:var(--aries-font-size-base)]">
      {details.map(([label, text], index) => (
        <div key={label} className={DETAIL_ROW_CLASS}>
          <dt className="truncate text-foreground/55">{label}</dt>
          <dd className={`truncate tabular-nums ${index === 0 && place ? "text-foreground" : "text-foreground/85"}`}>
            {text}
          </dd>
        </div>
      ))}
    </dl>
  );

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!pending) onOpenChange(next); }}>
      <DialogContent
        size="sm"
        initialFocus={() => fieldRef.current?.querySelector("input") ?? true}
      >
        <DialogHeader>
          <DialogTitle>{t("relocate.title")}</DialogTitle>
          <DialogDescription>{t(unavailable ? "relocate.unavailable" : "relocate.description")}</DialogDescription>
        </DialogHeader>
        <div
          ref={fieldRef}
          className="flex min-w-0 flex-col"
          onKeyDownCapture={(e) => {
            // Enter on a picked place relocates; before a pick it picks a row.
            if (e.key === "Enter" && place) {
              e.preventDefault();
              e.stopPropagation();
              void confirm();
            }
          }}
        >
          <PlaceSearchField
            value={value}
            onValueChange={setValue}
            onPick={(candidate) => {
              setValue(candidate.label);
              setPicked(candidate);
              setFailed(false);
            }}
            exactAddressesOnly
            panel={{ className: PANEL_CLASS, idle }}
            disabled={unavailable}
            placeholder={t("placeSearch.placeholder")}
            ariaLabel={t("relocate.place")}
            inputClassName="h-[var(--aries-control-height-compact)] w-full rounded-[var(--aries-radius-control-compact)] border border-border/60 bg-transparent px-[var(--aries-control-padding-x-compact)] text-[length:var(--aries-font-size-base)] outline-none focus:border-border"
          />
        </div>
        <DialogFooter className="items-center">
          {failed ? (
            <span role="alert" className="mr-auto min-w-0 truncate text-[length:var(--aries-font-size-small)] text-destructive">
              {t("relocate.failed")}
            </span>
          ) : null}
          <Button variant="ghost" disabled={pending} onClick={() => onOpenChange(false)}>
            {t("relocate.cancel")}
          </Button>
          <Button disabled={!place || pending || unavailable} onClick={() => void confirm()}>
            {t("relocate.confirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
