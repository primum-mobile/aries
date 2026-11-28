// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

// Graphic Ephemeris Rect. control: the Directions pane's rectification strip
// in the plate's header row, shown while the Primary Directions lane is on.
// − and + send the same daemon command (workspaceRectifyRadixTime: the owning
// radix's birth time moves, it rebuilds and re-derives its children, the PD
// list and this plate's lanes included) by the shared, persisted step the
// "Rect." menu picks (the PD strip's own step). The readout is the daemon's
// shift from the saved birth time, refetched whenever the radix is rebuilt or
// saved; a double-click on it is the radix's Space (reset to the saved time).

import * as React from "react";
import { Minus, Plus } from "lucide-react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { fetchRectificationOffset, workspaceNavigateKey, workspaceRectifyRadixTime } from "@/lib/daemon/client";
import {
  ephemerisRectificationDelta,
  formatEphemerisRectificationOffset,
  rectificationStepLabel,
} from "@/lib/chart/ephemeris-rectification";
import { useT } from "@/lib/i18n/i18n";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { RECTIFICATION_STEP_SECONDS, saveRectificationStep, useRectificationStep } from "./rectification-step";

export function EphemerisRectificationControl({
  documentId,
  radixDocumentId,
  radixRevision,
}: {
  documentId: string;
  radixDocumentId: string | null;
  radixRevision: number;
}) {
  const t = useT();
  const stepSeconds = useRectificationStep();
  // A save moves the anchor without rebuilding the radix: its dirty flag keys the readout too.
  const radixDirty = useDaemonWorkspaceStore((s) =>
    Boolean(s.documents.find((doc) => doc.documentId === radixDocumentId)?.dirty),
  );
  /** The daemon's last shift (seconds) and the radix it measures; null until known or when unsupported. */
  const [offset, setOffset] = React.useState<{ seconds: number; radixId: string } | null>(null);
  /** Clicks sent but not yet answered, shown at once on top of the daemon value. */
  const [pending, setPending] = React.useState(0);
  const pendingRef = React.useRef(0);
  const inFlightRef = React.useRef(0);
  const epochRef = React.useRef(0);
  const queueRef = React.useRef<Promise<void>>(Promise.resolve());

  React.useEffect(() => {
    const controller = new AbortController();
    const epoch = epochRef.current;
    void fetchRectificationOffset(documentId, controller.signal)
      .then((result) => {
        // A nudge sent meanwhile answers with its own, newer value.
        if (controller.signal.aborted || inFlightRef.current > 0 || epoch !== epochRef.current) return;
        setOffset(typeof result.offsetSeconds === "number" ? { seconds: result.offsetSeconds, radixId: result.documentId } : null);
      })
      .catch((err) => {
        if (!controller.signal.aborted) console.error("[ephemeris-rectification]", err);
      });
    return () => controller.abort();
  }, [documentId, radixDirty, radixRevision]);

  /** Queue one daemon command behind the previous ones, showing `delta` at once. */
  const enqueue = React.useCallback((delta: number, send: () => Promise<number | null>) => {
    epochRef.current += 1;
    inFlightRef.current += 1;
    pendingRef.current += delta;
    setPending(pendingRef.current);
    queueRef.current = queueRef.current.then(() =>
      send()
        .then((seconds) => {
          if (seconds != null) setOffset((prev) => (prev ? { ...prev, seconds } : prev));
        })
        .catch((err) => console.error("[ephemeris-rectification]", err))
        .finally(() => {
          inFlightRef.current -= 1;
          pendingRef.current -= delta;
          setPending(pendingRef.current);
        }),
    );
  }, []);

  const step = React.useCallback(
    (direction: -1 | 1) => {
      const delta = ephemerisRectificationDelta(direction, stepSeconds);
      enqueue(delta, () =>
        workspaceRectifyRadixTime(documentId, delta).then((result) =>
          typeof result.offsetSeconds === "number" ? result.offsetSeconds : null,
        ),
      );
    },
    [documentId, enqueue, stepSeconds],
  );

  const shownSeconds = offset ? offset.seconds + pending : 0;
  const radixId = offset?.radixId ?? null;
  // Double-click: the radix's Space (reset to its saved time), the same
  // command as the chart's own key; the readout has no single-click action.
  const resetToSaved = React.useCallback(() => {
    if (!radixId || shownSeconds === 0) return;
    enqueue(-shownSeconds, () =>
      workspaceNavigateKey(radixId, "space", false, false, 1, false).then(() => 0),
    );
  }, [enqueue, radixId, shownSeconds]);

  // Unsupported (no saved anchor, BC radix): no control, never an empty readout.
  if (offset == null) return null;
  const shown = formatEphemerisRectificationOffset(shownSeconds);
  const stepLabel = rectificationStepLabel(stepSeconds, t);
  const arrow = (direction: -1 | 1) => {
    const label = direction < 0
      ? t("ephem.rectifyEarlier", { step: stepLabel })
      : t("ephem.rectifyLater", { step: stepLabel });
    const Icon = direction < 0 ? Minus : Plus;
    return (
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className="aries-step-arrow-button"
              aria-label={label}
              onClick={() => step(direction)}
            />
          }
        >
          <Icon aria-hidden />
        </TooltipTrigger>
        <TooltipContent side="top" className="aries-mode-hint-flag">
          {label}
        </TooltipContent>
      </Tooltip>
    );
  };

  return (
    <div
      className="aries-mode-hint aries-mode-hint--inline"
      role="group"
      aria-label={t("ephem.rectification")}
      data-aries-ephemeris-rectification=""
    >
      {/* −, readout and + sit flush: the arrows' hit boxes at the navbar's
          compact arrow width are the only space between them. */}
      <div className="aries-step-hint-group [--aries-mode-hint-arrow-width:var(--aries-navbar-arrow-width-min)]">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                className="aries-step-unit aries-mode-hint-button"
                aria-label={t("ephem.rectificationTitle", { step: stepLabel })}
              />
            }
          >
            {t("ephem.rectificationShort")}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start">
            <DropdownMenuRadioGroup
              value={String(stepSeconds)}
              onValueChange={(value) => saveRectificationStep(Number(value))}
            >
              {RECTIFICATION_STEP_SECONDS.map((seconds) => (
                <DropdownMenuRadioItem key={seconds} value={String(seconds)}>
                  {rectificationStepLabel(seconds, t)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="aries-step-arrows items-center gap-0">
          {arrow(-1)}
          <Tooltip>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  className="aries-step-unit min-w-[5ch] select-none tabular-nums"
                  aria-label={t("ephem.rectificationOffsetValue", { value: shown })}
                  onDoubleClick={resetToSaved}
                />
              }
            >
              {shown}
            </TooltipTrigger>
            <TooltipContent side="top" className="aries-mode-hint-flag">
              {t("ephem.rectificationOffset")}
            </TooltipContent>
          </Tooltip>
          {arrow(1)}
        </span>
      </div>
    </div>
  );
}
