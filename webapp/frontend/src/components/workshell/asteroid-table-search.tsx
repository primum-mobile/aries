// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

// The Asteroids table's two toolbar glyphs. The magnifier opens a small
// catalogue search: type a name or MPC number and toggle the asteroid into the
// canonical selection without opening Settings. It uses the same daemon
// catalogue, install and options contracts as the Settings Asteroids tab; the
// table refreshes from the options event. The gear opens that Settings tab.

import * as React from "react";
import { Popover } from "@base-ui/react/popover";
import { Check, LoaderCircle, Search, Settings } from "lucide-react";

import {
  fetchAsteroidCatalog,
  fetchOptions,
  installAsteroidEphemeris,
  patchOptions,
  type AsteroidCatalogRow,
  type GenericTableRow,
  type OptionsAsteroids,
} from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { cn } from "@/lib/utils";
import { PaneToolbarButton } from "./list-controls";

const RESULT_LIMIT = 40;
const GLYPH_CLASS = "border-transparent hover:border-transparent";

/** The gear beside the search glyph: opens Settings on the Asteroids tab. */
export function AsteroidSettingsButton({ onOpenSettings }: { onOpenSettings: () => void }) {
  const t = useT();
  const label = t("table.asteroidSettings");
  return (
    <PaneToolbarButton
      type="button"
      square
      appearance="ghost"
      aria-label={label}
      title={label}
      onClick={onOpenSettings}
      className={GLYPH_CLASS}
    >
      <Settings className="size-[var(--aries-control-icon-size)]" strokeWidth={1.5} />
    </PaneToolbarButton>
  );
}

export function AsteroidTableSearch() {
  const t = useT();
  const [open, setOpen] = React.useState(false);
  const label = t("settings.searchAsteroidNameOrNumber");
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          <PaneToolbarButton type="button" square appearance="ghost" aria-label={label} title={label} className={GLYPH_CLASS} />
        }
      >
        <Search className="size-[var(--aries-control-icon-size)]" strokeWidth={1.5} />
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Positioner side="bottom" align="end" sideOffset={4} className="z-[120]">
          <Popover.Popup
            data-aries-surface="popover"
            aria-label={label}
            className="flex max-h-[min(22rem,var(--available-height))] w-[18rem] max-w-[var(--available-width)] flex-col overflow-hidden rounded-[var(--aries-radius-popover)] bg-[var(--aries-popover-background)] p-[var(--aries-menu-padding)] text-[color:var(--aries-popover-text)] shadow-md ring-1 ring-foreground/10 outline-none"
            onContextMenu={(event) => event.stopPropagation()}
          >
            {open ? <AsteroidSearchBody label={label} /> : null}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Mounted while the popover is open: a fresh query and the canonical
 * selection read on each open (Settings may have changed it). */
function AsteroidSearchBody({ label }: { label: string }) {
  const t = useT();
  const [query, setQuery] = React.useState("");
  const [catalogRows, setRows] = React.useState<AsteroidCatalogRow[]>([]);
  const [active, setActive] = React.useState(0);
  const [asteroids, setAsteroids] = React.useState<OptionsAsteroids | null>(null);
  const [busy, setBusy] = React.useState<number | null>(null);
  const [failed, setFailed] = React.useState<number | null>(null);
  const listId = React.useId();
  const trimmed = query.trim();
  const rows = trimmed ? catalogRows : [];

  React.useEffect(() => {
    fetchOptions()
      .then((payload) => setAsteroids(payload.asteroids))
      .catch((error) => console.error("[asteroid-table-search]", error));
  }, []);

  React.useEffect(() => {
    if (!trimmed) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetchAsteroidCatalog(trimmed, controller.signal)
        .then((payload) => {
          setRows(payload.rows.slice(0, RESULT_LIMIT));
          setActive(0);
        })
        .catch((error) => {
          if ((error as { name?: string }).name !== "AbortError") {
            console.error("[asteroid-catalog]", error);
          }
        });
    }, 140);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed]);

  const selected = React.useMemo(() => new Set(asteroids?.selectedNumbers ?? []), [asteroids]);
  const full = asteroids ? selected.size >= asteroids.maxSelected : false;

  const toggle = async (row: AsteroidCatalogRow) => {
    if (!asteroids || busy !== null) return;
    const isSelected = selected.has(row.number);
    if (!isSelected && full) return;
    setBusy(row.number);
    setFailed(null);
    try {
      if (!isSelected && !row.installed) {
        await installAsteroidEphemeris(row.number);
        setRows((current) => current.map((item) => (
          item.number === row.number ? { ...item, installed: true } : item
        )));
      }
      const numbers = isSelected
        ? asteroids.selectedNumbers.filter((number) => number !== row.number)
        : [...asteroids.selectedNumbers, row.number];
      const payload = await patchOptions({ asteroids: { selectedNumbers: numbers } });
      setAsteroids(payload.asteroids);
    } catch (error) {
      console.error("[asteroid-table-search]", error);
      setFailed(row.number);
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <div className="flex h-[var(--aries-control-height-compact)] shrink-0 items-center gap-[var(--aries-control-gap-compact)] rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-border-subtle)] px-[var(--aries-control-icon-padding-x-compact)] text-[color:var(--aries-text-muted)]">
        <Search className="size-[var(--aries-control-icon-size)] shrink-0" strokeWidth={1.5} aria-hidden="true" />
        <input
          data-aries-control-appearance="local"
          type="text"
          role="combobox"
          autoFocus
          aria-expanded={rows.length > 0}
          aria-controls={listId}
          aria-label={label}
          placeholder={label}
          value={query}
          className="min-w-0 flex-1 bg-transparent text-[length:var(--aries-font-size-small)] text-[color:var(--aries-text-primary)] outline-none placeholder:text-[color:var(--aries-text-muted)]"
          onChange={(event) => { setQuery(event.target.value); setFailed(null); }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && rows.length) {
              event.preventDefault();
              setActive((index) => Math.min(rows.length - 1, index + 1));
            } else if (event.key === "ArrowUp" && rows.length) {
              event.preventDefault();
              setActive((index) => Math.max(0, index - 1));
            } else if (event.key === "Enter" && rows[active]) {
              event.preventDefault();
              void toggle(rows[active]);
            } else if (event.key === "Escape" && query) {
              // The first Escape clears the query; the next closes the popover.
              event.preventDefault();
              event.stopPropagation();
              setQuery("");
            }
          }}
        />
      </div>
      {rows.length > 0 ? (
        <div id={listId} role="listbox" className="mt-[var(--aries-menu-padding)] min-h-0 flex-1 overflow-y-auto">
          {rows.map((row, index) => {
            const checked = selected.has(row.number);
            const disabled = !asteroids || (busy !== null && busy !== row.number) || (!checked && full);
            return (
              <button
                key={row.number}
                type="button"
                role="option"
                aria-selected={checked}
                disabled={disabled}
                onMouseEnter={() => setActive(index)}
                onClick={() => void toggle(row)}
                className={cn(
                  "flex w-full items-center gap-[var(--aries-menu-item-gap)] rounded-[var(--aries-radius-menu-item)] px-[var(--aries-menu-item-padding-x)] py-[var(--aries-menu-item-padding-y)] text-left text-[length:var(--aries-font-size-control)] disabled:opacity-50",
                  index === active && "bg-accent text-accent-foreground",
                )}
              >
                <span className="flex size-[var(--aries-menu-icon-size)] shrink-0 items-center justify-center">
                  {busy === row.number
                    ? <LoaderCircle className="size-[var(--aries-menu-icon-size)] animate-spin" aria-hidden="true" />
                    : checked ? <Check className="size-[var(--aries-menu-icon-size)]" aria-hidden="true" /> : null}
                </span>
                <span className="shrink-0 tabular-nums text-[color:var(--aries-text-muted)]">{row.number}</span>
                <span className="min-w-0 flex-1 truncate">{row.name}</span>
              </button>
            );
          })}
        </div>
      ) : null}
      {failed !== null ? (
        <p role="alert" className="px-[var(--aries-menu-item-padding-x)] py-[var(--aries-menu-item-padding-y)] text-[length:var(--aries-font-size-small)] text-destructive">
          {t("settings.asteroidInstallFailed", { number: failed })}
        </p>
      ) : null}
    </>
  );
}

/** The asteroid number a table row stands for (daemon row meta). */
export function asteroidRowNumber(row: GenericTableRow | undefined): number | null {
  const value = row?.meta?.asteroidNumber;
  return typeof value === "number" ? value : null;
}

// Removals write the canonical selection one at a time, each from the
// daemon's current list, so two quick removals never undo each other.
let removalChain = Promise.resolve();

/** Removing a row from the Asteroids table: the row hides at once, the
 * daemon selection drops the number, and the table's options refresh swaps in
 * the recomputed rows. A removal hides its row only while the rows it was made
 * on are still on screen; the refreshed rows are the daemon's truth, so adding
 * the asteroid back later shows it. A failed write shows the row again. */
export function useAsteroidRowRemoval(rows: readonly GenericTableRow[] | undefined) {
  const [removals, setRemovals] = React.useState<ReadonlyMap<number, readonly GenericTableRow[]>>(() => new Map());

  const hidden = React.useMemo(() => {
    const numbers = new Set<number>();
    for (const [number, madeOn] of removals) if (madeOn === rows) numbers.add(number);
    return numbers;
  }, [removals, rows]);

  const remove = React.useCallback((number: number) => {
    if (!rows) return;
    setRemovals((current) => new Map(current).set(number, rows));
    removalChain = removalChain.then(async () => {
      try {
        const { asteroids } = await fetchOptions();
        await patchOptions({
          asteroids: { selectedNumbers: asteroids.selectedNumbers.filter((item) => item !== number) },
        });
      } catch (error) {
        console.error("[asteroid-table-remove]", error);
        setRemovals((current) => {
          const next = new Map(current);
          next.delete(number);
          return next;
        });
      }
    });
  }, [rows]);

  return { hidden, remove };
}
