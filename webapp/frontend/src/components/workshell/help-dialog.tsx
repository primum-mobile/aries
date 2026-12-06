// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useMobileLayout } from "@/hooks/use-mobile-layout";
import type {
  ShortcutEntry,
  WorkspaceManifest,
} from "@/lib/daemon/client";
import { useT, useTFallback } from "@/lib/i18n/i18n";
import {
  LIST_BUTTON_PROPS,
  LIST_PANE_CLASSES,
  LIST_ROLE_CLASSES,
} from "@/lib/list-tokens";
import {
  formatShortcutKeys,
  glyphShortcutAvailable,
  isAppleShortcutPlatform,
  useAppleShortcuts,
  useShortcutModifierLabels,
} from "@/lib/shortcut-display";
import helpSections from "@/shortcuts/help-sections.json";
import { useWorkspaceManifest } from "@/stores/use-workspace-manifest";
import { useUraniaTourStore } from "@/stores/urania-tour-store";

// Existing importers (Help tests, other surfaces) keep their entry point.
export { formatShortcutKeys, isAppleShortcutPlatform };

type ShortcutRow = {
  keys: string;
  action: string;
  actionId?: string;
  manifestGroup: string;
};

type HelpFixedRow = { keys: string; labelKey: string; label: string };
type HelpShortcutSection = {
  titleKey: string;
  group?: string;
  actions?: string[];
  rows?: HelpFixedRow[];
  noteKey?: string;
  note?: string;
};

// Shared with scripts/gen_shortcut_docs.py, which writes the same sections into
// the README and doc/aries-help.md.
const SHORTCUT_SECTIONS: readonly HelpShortcutSection[] = helpSections.sections;
const ARROW_GROUPS_KEPT = new Set<string>(helpSections.arrowGroupsKept);
const ARROW_GLYPHS = /[←→↑↓]/;

/** Help explains the arrow-key time steps once, in the section with fixed
 * rows. Each technique's own arrow rows stay out of Help. */
function isSummarizedArrowRow(row: ShortcutRow): boolean {
  return ARROW_GLYPHS.test(row.keys) && !ARROW_GROUPS_KEPT.has(row.manifestGroup);
}
const VIEW_GROUPS = new Set(
  SHORTCUT_SECTIONS.flatMap((section) => (section.group && !section.actions ? [section.group] : [])),
);

function shortcutAction(
  shortcut: ShortcutEntry,
  tf: (key: string, fallback: string) => string,
): string {
  if (shortcut.commandId === "ascensional-view") {
    return tf("help.shortcut.ascensionalChart", shortcut.label);
  }
  return shortcut.labelKey ? tf(shortcut.labelKey, shortcut.label) : shortcut.label;
}

export function collectShortcutRows(
  manifest: WorkspaceManifest | null,
  tf: (key: string, fallback: string) => string,
  applePlatform = true,
): ShortcutRow[] {
  if (!manifest) return [];

  const rows: ShortcutRow[] = [];
  const seen = new Set<string>();
  for (const shortcut of manifest.shortcuts) {
    if (!shortcut.bound || shortcut.hidden) continue;
    if (!glyphShortcutAvailable(shortcut.keys, applePlatform)) continue;
    // A view's own keys may repeat a global chord; each view is its own scope.
    const scope = VIEW_GROUPS.has(shortcut.group) ? shortcut.group : "";
    const chord = `${scope}\u0000${shortcut.keys.replaceAll(" ", "").toLowerCase()}`;
    if (seen.has(chord)) continue;
    seen.add(chord);
    rows.push({
      keys: shortcut.keys,
      action: shortcutAction(shortcut, tf),
      actionId: shortcut.commandId ?? shortcut.labelKey,
      manifestGroup: shortcut.group,
    });
  }
  return rows;
}

/** Sections in help-sections.json order. A view row goes to its group's
 * section; any other row to the first section naming its action, else the
 * first naming its group, else the last section. */
export function groupShortcutRows(
  rows: ShortcutRow[],
  tf: (key: string, fallback: string) => string = (_key, fallback) => fallback,
) {
  const buckets = SHORTCUT_SECTIONS.map(() => [] as ShortcutRow[]);
  const home = (row: ShortcutRow): number => {
    if (VIEW_GROUPS.has(row.manifestGroup)) {
      return SHORTCUT_SECTIONS.findIndex((section) => section.group === row.manifestGroup);
    }
    const byAction = SHORTCUT_SECTIONS.findIndex((section) => section.actions?.includes(row.actionId ?? ""));
    if (byAction >= 0) return byAction;
    const byGroup = SHORTCUT_SECTIONS.findIndex((section) => section.group === row.manifestGroup);
    return byGroup >= 0 ? byGroup : SHORTCUT_SECTIONS.length - 1;
  };
  for (const row of rows) {
    if (!isSummarizedArrowRow(row)) buckets[home(row)].push(row);
  }
  return SHORTCUT_SECTIONS.map((section, index) => {
    const note = section.noteKey ? tf(section.noteKey, section.note ?? "") : undefined;
    if (section.rows) {
      const fixedRows = section.rows.map((row): ShortcutRow => ({
        keys: row.keys,
        action: tf(row.labelKey, row.label),
        actionId: row.labelKey,
        manifestGroup: "",
      }));
      return { titleKey: section.titleKey, rows: fixedRows, note };
    }
    const sectionRows = buckets[index];
    // A section listed only by actions shows them in that order.
    if (section.actions && !section.group) {
      const order = section.actions;
      sectionRows.sort((a, b) => order.indexOf(a.actionId ?? "") - order.indexOf(b.actionId ?? ""));
    }
    return { titleKey: section.titleKey, rows: sectionRows, note };
  }).filter((section) => section.rows.length > 0);
}

function HelpSection({
  title,
  children,
}: {
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-[var(--aries-control-gap)]">
      <h2 className="text-[length:var(--aries-font-size-reading)] font-semibold text-foreground">
        {title}
      </h2>
      <div className="space-y-[var(--aries-form-field-gap)] text-[length:var(--aries-font-size-reading)] leading-relaxed text-muted-foreground">
        {children}
      </div>
    </section>
  );
}

/** Current Aries help, rendered from the live Tauri contracts. The daemon
 * manifest unifies native accelerators, retained frontend handlers, and chart
 * gestures so the manual never advertises an obsolete wx-only binding. */
export function HelpView({ onClose }: { onClose: () => void }) {
  const t = useT();
  // Desktop: the sidebar's corner X closes this view; the phone keeps its own.
  const mobile = useMobileLayout();
  const tf = useTFallback();
  const manifest = useWorkspaceManifest();
  const appleShortcutPlatform = useAppleShortcuts();
  const modifierLabels = useShortcutModifierLabels();
  const shortcutSections = React.useMemo(
    () => groupShortcutRows(collectShortcutRows(manifest, tf, appleShortcutPlatform), tf),
    [appleShortcutPlatform, manifest, tf],
  );

  return (
    <section className={LIST_PANE_CLASSES.root} aria-label={t("help.title")}>
      <header className={LIST_PANE_CLASSES.compactHeader}>
        <h1 className={LIST_PANE_CLASSES.title}>{t("help.title")}</h1>
        {mobile ? (
          <Button
            type="button"
            {...LIST_BUTTON_PROPS.icon}
            onClick={onClose}
            aria-label={t("help.close")}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </Button>
        ) : null}
      </header>

      <div className={`${LIST_PANE_CLASSES.scroller} px-[var(--aries-pane-content-padding)] py-[var(--aries-panel-padding-y)]`}>
        <div className="space-y-[var(--aries-section-gap)] pb-[var(--aries-pane-content-padding)]">
          <HelpSection title={t("help.shortcutsTitle")}>
            <div className="overflow-hidden rounded-[var(--aries-radius-md)] border border-border">
              <table className={`${LIST_ROLE_CLASSES.standard} w-full table-auto border-collapse text-left text-[length:var(--aries-font-size-reading)]`}>
                <thead className="sr-only">
                  <tr>
                    <th scope="col">{t("help.shortcutKey")}</th>
                    <th scope="col">{t("help.shortcutFunction")}</th>
                  </tr>
                </thead>
                {shortcutSections.map(({ titleKey, rows, note }) => (
                  <tbody key={titleKey}>
                    <tr className="border-b border-border">
                      <th scope="rowgroup" colSpan={2} className="aries-list-head whitespace-normal font-semibold text-foreground">
                        {t(titleKey)}
                      </th>
                    </tr>
                    {rows.map((shortcut) => (
                      <tr key={shortcut.keys} className="aries-list-row border-b border-border/70">
                        <td className="aries-list-cell whitespace-nowrap align-top text-foreground">
                          <kbd className="aries-help-kbd">
                            {shortcut.actionId === "help.shortcut.resetInitialChart" && shortcut.keys === "Space"
                              ? t("help.key.space")
                              : formatShortcutKeys(shortcut.keys, appleShortcutPlatform, modifierLabels)}
                          </kbd>
                        </td>
                        <td className="aries-list-cell whitespace-normal align-top text-foreground">
                          {shortcut.action}
                          {shortcut.actionId === "ascensional-view" && (
                            <p className="whitespace-normal text-muted-foreground">{t("help.shortcut.ascensionalDetail")}</p>
                          )}
                        </td>
                      </tr>
                    ))}
                    {note ? (
                      <tr className="aries-list-row border-b border-border/70">
                        <td colSpan={2} className="aries-list-cell whitespace-normal align-top text-muted-foreground">
                          {note}
                        </td>
                      </tr>
                    ) : null}
                  </tbody>
                ))}
              </table>
            </div>
          </HelpSection>

          <HelpSection title={t("help.gettingStartedTitle")}>
            <Button type="button" variant="outline" onClick={(event) => {
              onClose();
              useUraniaTourStore.getState().start(event.detail === 0);
            }}>
              {t("urania.replay")}
            </Button>
            <p>{t("help.spotlightGettingStarted")}</p>
            <p>{t("help.gettingStartedBody")}</p>
            <p>{t("help.workspaceBody")}</p>
          </HelpSection>

          <HelpSection title={t("help.chartsTitle")}>
            <p>{t("help.chartsBody")}</p>
          </HelpSection>

          <HelpSection title={t("help.tablesTitle")}>
            <p>{t("help.tablesBody")}</p>
            <p>{t("help.researchBody")}</p>
          </HelpSection>

          <HelpSection title={t("help.primaryDirectionsTitle")}>
            <p>{t("help.primaryDirectionsConcepts")}</p>
            <p>{t("help.primaryDirectionsSystems")}</p>
            <p>{t("help.primaryDirectionsSettings")}</p>
            <p>{t("help.primaryDirectionsWorkflow")}</p>
            <p>{t("help.primaryDirectionsInChart")}</p>
          </HelpSection>

          <HelpSection title={t("help.filesTitle")}>
            <p>{t("help.filesBody")}</p>
          </HelpSection>
        </div>
      </div>
    </section>
  );
}
