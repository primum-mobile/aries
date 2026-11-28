// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import {
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
} from "@/components/ui/context-menu";
import type { NavbarStepCounts, NavbarStepUnit, NavbarUnits } from "@/lib/daemon/client";
import { useLocale, useT, type TFunc } from "@/lib/i18n/i18n";

/** One press moves at most this many units (the navigate route's `repeat` bound). */
export const NAVBAR_STEP_MAX = 999;

const NAVBAR_STEP_UNITS: readonly NavbarStepUnit[] = ["second", "minute", "hour", "day", "week", "month", "year"];

export function isNavbarStepUnit(unit: string | null | undefined): unit is NavbarStepUnit {
  return NAVBAR_STEP_UNITS.includes(unit as NavbarStepUnit);
}

/** The bar's daemon display options, as the bar reads them. */
export type NavbarOptions = {
  counts: NavbarStepCounts;
  units: NavbarUnits;
  showDate: boolean;
};

/** A change to the bar's daemon display options (one patch). */
export type NavbarOptionsPatch = {
  counts?: NavbarStepCounts;
  units?: NavbarUnits;
  showDate?: boolean;
};

/** "3 days": a unit's step size, with this language's plural form. */
export function stepCountLabel(unit: NavbarStepUnit, count: number, t: TFunc): string {
  switch (unit) {
    case "second": return t("toolbar.navbar.stepCount.second", { count });
    case "minute": return t("toolbar.navbar.stepCount.minute", { count });
    case "hour": return t("toolbar.navbar.stepCount.hour", { count });
    case "day": return t("toolbar.navbar.stepCount.day", { count });
    case "week": return t("toolbar.navbar.stepCount.week", { count });
    case "month": return t("toolbar.navbar.stepCount.month", { count });
    case "year": return t("toolbar.navbar.stepCount.year", { count });
  }
}

/** A typed step size, or null when it is not a whole number from 1 to the cap. */
export function parseStepCount(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return value >= 1 && value <= NAVBAR_STEP_MAX ? value : null;
}

/** Counts with one unit's size set; one step is the default, so it is dropped. */
export function withStepCount(counts: NavbarStepCounts | undefined, unit: NavbarStepUnit, count: number): NavbarStepCounts {
  const next: NavbarStepCounts = { ...counts };
  if (count > 1) next[unit] = Math.min(NAVBAR_STEP_MAX, Math.round(count));
  else delete next[unit];
  return next;
}

/** A unit name starting a menu item (sentence case in this language). */
function menuItemLabel(label: string, locale: string): string {
  return label ? label.charAt(0).toLocaleUpperCase(locale) + label.slice(1) : label;
}

export type NavbarMenuUnit = {
  unit: string;
  label: string;
  shown: boolean;
};

/** Where focus goes when the menu closes (false: leave it alone, so a step
 * size field opened from the menu keeps it). */
export type NavbarMenuFinalFocus = () => boolean;

/**
 * The navigation bar's right-click menu, short and plain: the units on the
 * bar (Show), the date and time field, "Set step size…" for the clicked unit
 * (the same field a double-click on its name opens), and Reset. Right-clicking
 * anywhere but a unit leaves out the step item.
 */
export function NavigationBarMenu({
  stepUnit,
  units,
  showDate,
  onEditStep,
  onToggleUnit,
  onShowDate,
  onReset,
  finalFocus,
}: {
  /** The right-clicked unit when it takes a step size; null leaves out the step item. */
  stepUnit: NavbarStepUnit | null;
  units: NavbarMenuUnit[];
  /** Whether the date and time field shows; null where the chart has none. */
  showDate: boolean | null;
  onEditStep: () => void;
  onToggleUnit: (unit: string, shown: boolean) => void;
  onShowDate: (shown: boolean) => void;
  onReset: () => void;
  finalFocus?: NavbarMenuFinalFocus;
}) {
  const t = useT();
  const locale = useLocale();
  const shownCount = units.filter((unit) => unit.shown).length;
  return (
    <ContextMenuContent className="min-w-[var(--aries-menu-context-min-width)]" finalFocus={finalFocus}>
      <ContextMenuGroup>
        <ContextMenuLabel>{t("toolbar.navbar.menu.show")}</ContextMenuLabel>
        {units.map((unit) => (
          <ContextMenuCheckboxItem
            key={unit.unit}
            checked={unit.shown}
            // The bar always keeps one unit.
            disabled={unit.shown && shownCount <= 1}
            closeOnClick={false}
            onCheckedChange={(checked) => onToggleUnit(unit.unit, checked)}
          >
            {menuItemLabel(unit.label, locale)}
          </ContextMenuCheckboxItem>
        ))}
      </ContextMenuGroup>
      {showDate !== null ? (
        <>
          <ContextMenuSeparator />
          <ContextMenuCheckboxItem
            checked={showDate}
            closeOnClick={false}
            onCheckedChange={(checked) => onShowDate(checked)}
          >
            {t("toolbar.navbar.menu.dateAndTime")}
          </ContextMenuCheckboxItem>
        </>
      ) : null}
      <ContextMenuSeparator />
      {stepUnit ? <ContextMenuItem onClick={onEditStep}>{t("toolbar.navbar.menu.setStepSize")}</ContextMenuItem> : null}
      <ContextMenuItem onClick={onReset}>{t("toolbar.navbar.menu.reset")}</ContextMenuItem>
    </ContextMenuContent>
  );
}
