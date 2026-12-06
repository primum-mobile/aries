// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  Command,
  CommandDialog,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import {
  spotlightPreview,
  type SpotlightActionId,
  type SpotlightChartMatch,
  type SpotlightPreview,
} from "@/lib/daemon/client";
import { searchPhoton } from "@/lib/geocode/photon";
import { isExactPlaceName } from "@/lib/geocode/place-name-match";
import { cn } from "@/lib/utils";
import { useLocale, useT } from "@/lib/i18n/i18n";
import { noteSpotlightDismissed } from "@/shortcuts/spotlight-cooldown";

type AmbientSpotlightProps = {
  open: boolean;
  initialText: string;
  onOpenChange: (open: boolean) => void;
  onCommit?: (
    action: "open-chart" | SpotlightActionId,
    preview: SpotlightPreview,
    text: string,
  ) => Promise<void> | void;
  disabledActions?: SpotlightActionId[];
};

type AmbientSpotlightTriggerOptions = {
  open: boolean;
  onOpen: (initialText?: string) => void;
};

type AmbientKeyDetail = {
  eventType: "keydown" | "keyup";
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  repeat?: boolean;
};

const EMPTY_PREVIEW: SpotlightPreview = {
  kind: "none",
  primary: "",
  secondary: "",
  parsed: null,
  actions: [],
  defaultAction: null,
  canConfirm: false,
};

// The bundled Morinus font maps the custom armillary sphere to the tilde slot.
const ARMILLARY_GLYPH = "~";

async function resolveSpotlightPreview(text: string, locale: string, signal?: AbortSignal): Promise<SpotlightPreview> {
  const preview = await spotlightPreview(text, signal);
  const query = preview.parsed?.locationQuery?.trim();
  if (!preview.searchExactPlaceName || !query) return preview;
  try {
    const rows = await searchPhoton(query, { locale, limit: 8, signal });
    const exact = rows.find((row) => isExactPlaceName(query, row.name));
    if (!exact) return preview;
    return {
      ...preview,
      primary: preview.parsed?.hasDate || preview.parsed?.hasTime ? preview.primary : exact.name,
      secondary: preview.parsed?.hasDate || preview.parsed?.hasTime ? exact.name : exact.secondary,
      geocodedPlace: { name: exact.name, lon: exact.lon, lat: exact.lat },
      canConfirm: Boolean(preview.defaultAction),
    };
  } catch {
    // The city result may be an unrelated alternate name. When the exact-name
    // search is unavailable, do not let Enter silently apply that candidate.
    const hasTemporal = Boolean(preview.parsed?.hasDate || preview.parsed?.hasTime);
    return {
      ...preview,
      primary: hasTemporal ? preview.primary : query,
      secondary: hasTemporal ? query : "",
      canConfirm: false,
    };
  }
}

export function AmbientSpotlight({
  open,
  initialText,
  onOpenChange,
  onCommit,
  disabledActions = [],
}: AmbientSpotlightProps) {
  const t = useT();
  const locale = useLocale();
  const [value, setValue] = useState(() => initialText);
  const [previewState, setPreviewState] = useState<{ text: string; result: SpotlightPreview }>({
    text: "",
    result: EMPTY_PREVIEW,
  });
  const [loading, setLoading] = useState(false);
  const [committing, setCommitting] = useState(false);
  const committingRef = useRef(false);
  const preview = previewState.text === value.trim() ? previewState.result : EMPTY_PREVIEW;

  useEffect(() => {
    if (!open) return;
    const appendEmbeddedDigit = (event: Event) => {
      const digit = (event as CustomEvent<string>).detail;
      if (/^[0-9]$/.test(digit)) setValue((current) => current + digit);
    };
    window.addEventListener("aries://spotlight-embedded-digit", appendEmbeddedDigit);
    return () => window.removeEventListener("aries://spotlight-embedded-digit", appendEmbeddedDigit);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const text = value.trim();
    if (!text) {
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      void resolveSpotlightPreview(text, locale, controller.signal)
        .then((next) => {
          if (!controller.signal.aborted) setPreviewState({ text, result: next });
        })
        .catch((err) => {
          if (err instanceof DOMException && err.name === "AbortError") return;
          console.error("[spotlight-preview]", err);
          setPreviewState({ text, result: EMPTY_PREVIEW });
        })
        .finally(() => {
          if (!controller.signal.aborted) setLoading(false);
        });
    }, 80);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [open, value, locale]);

  const handleValueChange = useCallback((next: string) => {
    setValue(next);
    if (!next.trim()) {
      setPreviewState({ text: "", result: EMPTY_PREVIEW });
      setLoading(false);
      setCommitting(false);
    }
  }, []);

  const disabledActionSet = useMemo(
    () => new Set<SpotlightActionId>(disabledActions),
    [disabledActions],
  );

  const chooseDefaultAction = useCallback((result: SpotlightPreview) => {
    const defaultAction = result.defaultAction;
    if (defaultAction && !disabledActionSet.has(defaultAction as SpotlightActionId)) {
      return defaultAction;
    }
    return result.actions.find((action) => !disabledActionSet.has(action.id))?.id ?? null;
  }, [disabledActionSet]);
  const effectiveDefaultAction = chooseDefaultAction(preview);

  const commit = useCallback(
    async (action: "open-chart" | SpotlightActionId | null | undefined, chart?: SpotlightChartMatch) => {
      if (!onCommit || committingRef.current) return;
      const text = value.trim();
      if (!text) return;
      committingRef.current = true;
      setCommitting(true);
      try {
        // Enter may arrive before the debounced preview, or while a preview
        // for older text is still displayed. Resolve the exact submitted text.
        const result = previewState.text === text ? previewState.result : await resolveSpotlightPreview(text, locale);
        const selectedAction = action ?? chooseDefaultAction(result);
        if (!result.canConfirm || !selectedAction || disabledActionSet.has(selectedAction as SpotlightActionId)) return;
        await onCommit(selectedAction, chart ? { ...result, chart } : result, text);
      } catch (err) {
        console.error("[spotlight-commit]", err);
      } finally {
        committingRef.current = false;
        setCommitting(false);
      }
    },
    [chooseDefaultAction, disabledActionSet, locale, onCommit, previewState, value],
  );

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (!nextOpen) noteSpotlightDismissed();
      onOpenChange(nextOpen);
    },
    [onOpenChange],
  );

  return (
    <CommandDialog
      open={open}
      onOpenChange={handleOpenChange}
      title={t("palette.ambientInput")}
      description={t("palette.ambientPlaceholder")}
      className="aries-ambient-spotlight"
    >
      <Command
        shouldFilter={false}
        className="aries-ambient-spotlight-command"
        onKeyDownCapture={(event) => {
          if (event.key !== "Backspace") return;
          const target = event.target as HTMLInputElement | null;
          if (target?.tagName === "INPUT" && target.value.length === 0) {
            event.preventDefault();
            handleOpenChange(false);
          }
        }}
      >
        <CommandInput
          autoFocus
          value={value}
          onValueChange={handleValueChange}
          placeholder={t("palette.ambientPlaceholder")}
          className="aries-ambient-spotlight-input"
          icon={
            <span className="aries-ambient-spotlight-armillary" aria-hidden>
              {ARMILLARY_GLYPH}
            </span>
          }
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              // Chart rows use cmdk's selected item, including arrow navigation.
              if (preview.kind === "chart" && preview.chartMatches?.length) return;
              event.preventDefault();
              void commit(null);
              return;
            }
          }}
        />
        <CommandList
          label={t("palette.ambientInput")}
          className={preview.kind === "chart" ? undefined : "max-h-none overflow-visible"}
        >
          {preview.kind === "chart" && preview.chartMatches?.length ? (
            <CommandGroup>
              {preview.chartMatches.map((match) => (
                <CommandItem
                  key={JSON.stringify([match.chart.source, match.chart.recordIndex])}
                  value={JSON.stringify([match.chart.source, match.chart.recordIndex])}
                  disabled={!onCommit || committing}
                  onSelect={() => void commit("open-chart", match.chart)}
                  className="aries-ambient-spotlight-preview gap-[var(--aries-form-row-gap)] px-[var(--aries-sidebar-row-padding-x)] py-[var(--aries-pane-header-padding-y)]"
                >
                  <div className="min-w-0 flex-1">
                    <div className="aries-ambient-spotlight-primary break-words">
                      {match.primary}
                    </div>
                    {match.secondary && (
                      <div className="aries-ambient-spotlight-secondary break-words">
                        {match.secondary}
                      </div>
                    )}
                  </div>
                  <div className="aries-ambient-spotlight-kind shrink-0">
                    {t("palette.kindChart")}
                  </div>
                </CommandItem>
              ))}
            </CommandGroup>
          ) : (preview.primary || loading) && (
            <CommandGroup>
              <div
                className={cn(
                  "aries-ambient-spotlight-preview flex items-center justify-between gap-[var(--aries-form-row-gap)] px-[var(--aries-sidebar-row-padding-x)] py-[var(--aries-pane-header-padding-y)]",
                  loading && !preview.primary
                    ? "opacity-[var(--aries-spotlight-loading-opacity)]"
                    : undefined,
                )}
              >
                <div className="min-w-0">
                  <div className="aries-ambient-spotlight-primary truncate">
                    {preview.primary || value}
                  </div>
                  {preview.secondary && (
                    <div className="aries-ambient-spotlight-secondary truncate">
                      {preview.secondary}
                    </div>
                  )}
                </div>
                {preview.kind !== "none" && (
                  <div className="aries-ambient-spotlight-kind shrink-0">
                    {preview.kind === "synastry"
                      ? t("picker.synastry")
                      : preview.kind === "chart"
                        ? t("palette.kindChart")
                        : preview.relocate
                          ? t("palette.kindRelocate")
                          : t("palette.kindTime")}
                  </div>
                )}
              </div>
            </CommandGroup>
          )}
          {preview.actions.length > 0 && (
            <CommandGroup>
              <div className="aries-ambient-spotlight-actions flex flex-wrap items-center px-[var(--aries-menu-padding)] pb-[var(--aries-menu-padding)]">
                {preview.actions.map((action) => (
                  <CommandItem
                    key={action.id}
                    value={action.id}
                    disabled={
                      !onCommit ||
                      committing ||
                      !preview.canConfirm ||
                      disabledActionSet.has(action.id)
                    }
                    aria-label={
                      disabledActionSet.has(action.id)
                        ? t("palette.actionUnavailable", { label: action.label })
                        : action.label
                    }
                    onSelect={() => void commit(action.id)}
                    className={cn(
                      "aries-ambient-spotlight-action justify-center px-[var(--aries-control-padding-x)] py-[var(--aries-control-gap)]",
                      action.id === effectiveDefaultAction
                        ? "aries-ambient-spotlight-action-default"
                        : undefined,
                    )}
                  >
                    {action.label}
                  </CommandItem>
                ))}
              </div>
            </CommandGroup>
          )}
        </CommandList>
      </Command>
    </CommandDialog>
  );
}

export function useAmbientSpotlightTriggers({
  open,
  onOpen,
}: AmbientSpotlightTriggerOptions): void {
  const lastShiftUpAtRef = useRef(0);
  const shiftDownRef = useRef(false);
  const shiftWasChordRef = useRef(false);

  useEffect(() => {
    const markShiftDown = () => {
      if (!shiftDownRef.current) {
        shiftWasChordRef.current = false;
      }
      shiftDownRef.current = true;
    };

    const markShiftChord = () => {
      if (shiftDownRef.current) {
        shiftWasChordRef.current = true;
      }
    };

    const handleShiftUp = (event: Pick<KeyboardEvent, "metaKey" | "ctrlKey" | "altKey" | "preventDefault">) => {
      const now = performance.now();
      const wasChord = shiftWasChordRef.current;
      shiftDownRef.current = false;
      shiftWasChordRef.current = false;
      if (wasChord || event.metaKey || event.ctrlKey || event.altKey) {
        lastShiftUpAtRef.current = 0;
        return;
      }
      if (now - lastShiftUpAtRef.current <= 450) {
        event.preventDefault();
        lastShiftUpAtRef.current = 0;
        onOpen("");
        return;
      }
      lastShiftUpAtRef.current = now;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (open || !ambientScopeIsClear()) return;
      if (event.key === "Shift") {
        markShiftDown();
        return;
      }
      markShiftChord();
      if (
        !targetAllowsAmbientDigit(event.target, event.key) ||
        event.repeat ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        !/^[0-9]$/.test(event.key)
      ) {
        return;
      }
      event.preventDefault();
      onOpen(event.key);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (open || event.key !== "Shift" || !ambientScopeIsClear()) return;
      handleShiftUp(event);
    };

    const onEmbeddedAmbientKey = (event: Event) => {
      const detail = (event as CustomEvent<AmbientKeyDetail>).detail;
      if (!detail || typeof detail.key !== "string") return;
      if (open) {
        // The map iframe can still own focus for a beat after Spotlight opens.
        // Keep those digits in the retained input instead of discarding them.
        if (detail.eventType === "keydown" && !detail.repeat &&
            !detail.metaKey && !detail.ctrlKey && !detail.altKey &&
            /^[0-9]$/.test(detail.key)) {
          window.dispatchEvent(new CustomEvent("aries://spotlight-embedded-digit", { detail: detail.key }));
        }
        return;
      }
      if (!ambientScopeIsClear()) return;
      if (detail.eventType === "keydown") {
        if (detail.key === "Shift") {
          if (!detail.repeat) markShiftDown();
        } else {
          markShiftChord();
          if (
            !detail.repeat &&
            !detail.metaKey &&
            !detail.ctrlKey &&
            !detail.altKey &&
            /^[0-9]$/.test(detail.key)
          ) {
            onOpen(detail.key);
          }
        }
        return;
      }
      if (detail.eventType === "keyup" && detail.key === "Shift") {
        handleShiftUp({
          metaKey: Boolean(detail.metaKey),
          ctrlKey: Boolean(detail.ctrlKey),
          altKey: Boolean(detail.altKey),
          preventDefault() {},
        });
      }
    };

    // Ambient input owns the capture phase so a previously focused app control
    // cannot consume the first digit/Shift before Spotlight sees it. This is
    // especially important after a modal closes and restores focus to the
    // button that opened it.
    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("aries://notes-editor-ambient-key", onEmbeddedAmbientKey);
    window.addEventListener("aries://embedded-ambient-key", onEmbeddedAmbientKey);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("aries://notes-editor-ambient-key", onEmbeddedAmbientKey);
      window.removeEventListener("aries://embedded-ambient-key", onEmbeddedAmbientKey);
    };
  }, [onOpen, open]);
}

/** Views whose own 0 key resets zoom mark themselves with this attribute. */
export const ZOOM_KEYS_ATTRIBUTE = "data-aries-zoom-keys";

export function targetAllowsAmbientDigit(target: EventTarget | null, key = ""): boolean {
  const element = target as HTMLElement | null;
  if (!element) return true;
  if (key === "0" && element.closest(`[${ZOOM_KEYS_ATTRIBUTE}]`)) return false;
  if (
    element.tagName === "INPUT" ||
    element.tagName === "TEXTAREA" ||
    element.tagName === "SELECT" ||
    element.isContentEditable
  ) {
    return false;
  }
  return !element.closest('[role="dialog"], [role="alertdialog"]');
}

function ambientScopeIsClear(): boolean {
  if (typeof document === "undefined") return true;
  return (
    document.querySelector(
      '[role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
    ) === null
  );
}
