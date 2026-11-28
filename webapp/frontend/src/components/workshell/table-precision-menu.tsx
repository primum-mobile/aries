// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import type { ReactElement, ReactNode } from "react";
import {
  ContextMenu,
  ContextMenuCheckboxItem,
  ContextMenuContent,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";
import { patchOptions, type InspectorSpeculumPrecision, type OptionsPatch, type TableFont, type ThemeState } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { localDisplayIntent, useThemeStore } from "@/stores/theme-store";

export function useTablePrecision() {
  return useThemeStore((state) => state.theme?.inspectorSpeculumPrecision ?? "seconds");
}

export function useTableFont(): TableFont {
  return useThemeStore((state) => state.theme?.tableFont ?? "standard");
}

// Serialize display writes across surfaces. A late response to an earlier
// choice must never replace the more recent optimistic preference.
let displaySave = Promise.resolve();
let displayRevision = 0;

export function saveTableDisplay(
  display: NonNullable<OptionsPatch["display"]>,
  optimistic: Pick<ThemeState, "inspectorTextSize" | "inspectorSpeculumPrecision" | "tableFont" | "rectificationStepSeconds">,
) {
  const revision = ++displayRevision;
  // Until this save settles, theme reads (the options.changed echo, a focus
  // sync) keep the choice instead of repainting an older one.
  localDisplayIntent.begin(optimistic);
  const theme = useThemeStore.getState().theme;
  if (theme) useThemeStore.getState().applyThemeState({ ...theme, ...optimistic });
  displaySave = displaySave.catch(() => undefined).then(async () => {
    try {
      const next = await patchOptions({ display });
      if (revision === displayRevision) useThemeStore.getState().applyThemeState(next.themeState);
      localDisplayIntent.settle();
    } catch (error) {
      console.error("[table-display]", error);
      localDisplayIntent.settle();
      if (revision === displayRevision) await useThemeStore.getState().fetchThemeState();
    }
  });
}

export function TablePrecisionChoices() {
  const t = useT();
  const current = useTablePrecision();
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>{t("inspector.speculumPrecision.label")}</ContextMenuSubTrigger>
      <ContextMenuSubContent>
        <ContextMenuRadioGroup value={current} onValueChange={(value) => {
          if (value === current) return;
          const precision = value as InspectorSpeculumPrecision;
          // Keep the persisted key so existing Inspector choices carry forward.
          saveTableDisplay({ inspector_speculum_precision: precision }, { inspectorSpeculumPrecision: precision });
        }}>
          <ContextMenuRadioItem value="degrees">{t("inspector.speculumPrecision.degrees")}</ContextMenuRadioItem>
          <ContextMenuRadioItem value="minutes">{t("inspector.speculumPrecision.minutes")}</ContextMenuRadioItem>
          <ContextMenuRadioItem value="seconds">{t("inspector.speculumPrecision.seconds")}</ContextMenuRadioItem>
        </ContextMenuRadioGroup>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** The table in the system monospace face (`[data-table-font="mono"]`). */
export function TableFontChoice() {
  const t = useT();
  const font = useTableFont();
  return (
    <ContextMenuCheckboxItem
      checked={font === "mono"}
      onCheckedChange={(checked) => {
        const next: TableFont = checked ? "mono" : "standard";
        saveTableDisplay({ table_font: next }, { tableFont: next });
      }}
    >
      {t("table.fontMono")}
    </ContextMenuCheckboxItem>
  );
}

/** The table's right-click menu. `rowItems` are commands for the row under
 * the pointer (e.g. removing an asteroid), shown above the precision choice. */
export function TablePrecisionMenu({ children, rowItems, tableItems, fontChoice = false }: {
  children: ReactElement;
  rowItems?: ReactNode;
  /** The table's own choices (the Speculum's columns), above the precision. */
  tableItems?: ReactNode;
  /** Offer the monospace face (the Speculum, first). */
  fontChoice?: boolean;
}) {
  return (
    <ContextMenu>
      <ContextMenuTrigger render={children} />
      <ContextMenuContent>
        {rowItems ? <>{rowItems}<ContextMenuSeparator /></> : null}
        {tableItems}
        <TablePrecisionChoices />
        {fontChoice ? <TableFontChoice /> : null}
      </ContextMenuContent>
    </ContextMenu>
  );
}
