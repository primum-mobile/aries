// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, test } from "@playwright/test";

import {
  collectShortcutRows,
  formatShortcutKeys,
  groupShortcutRows,
  isAppleShortcutPlatform,
} from "../src/components/workshell/help-dialog";
import { FALLBACK_WORKSPACE_MANIFEST } from "../src/lib/daemon/fallback-workspace-manifest";

const labels = { control: "Ctrl", alt: "Alt", shift: "Shift" };

test("Help preserves canonical shortcut glyphs on Apple platforms", () => {
  expect(formatShortcutKeys("⌘ ⇧ S", true, labels)).toBe("⌘ ⇧ S");
  expect(formatShortcutKeys("⌥ + ← / →", true, labels)).toBe("⌥ + ← / →");
});

test("Help formats modifier chords conventionally on Windows and Linux", () => {
  expect(formatShortcutKeys("⌘ ⇧ S", false, labels)).toBe("Ctrl+Shift+S");
  expect(formatShortcutKeys("⌃ F11", false, labels)).toBe("Ctrl+F11");
  expect(formatShortcutKeys("⌘ ⌥ A", false, labels)).toBe("Ctrl+Alt+A");
  expect(formatShortcutKeys("⇧ + ← / →", false, labels)).toBe("Shift+← / →");
  expect(formatShortcutKeys("⌥ + ← / →", false, labels)).toBe("Alt+← / →");
  expect(formatShortcutKeys("⇧ ⇧", false, labels)).toBe("Shift Shift");
  expect(formatShortcutKeys("Space", false, labels)).toBe("Space");
  expect(formatShortcutKeys("⌘ ⇧ S", false, {
    control: "Strg",
    alt: "Alt",
    shift: "Umschalt",
  })).toBe("Strg+Umschalt+S");
});

test("Help detects Apple platforms without assuming navigator fields", () => {
  expect(isAppleShortcutPlatform({ platform: "MacIntel", userAgent: "" })).toBe(true);
  expect(isAppleShortcutPlatform({ platform: "", userAgent: "iPhone" })).toBe(true);
  expect(isAppleShortcutPlatform({ platform: "Win32", userAgent: "" })).toBe(false);
  expect(isAppleShortcutPlatform({ platform: "Linux x86_64", userAgent: "" })).toBe(false);
  expect(isAppleShortcutPlatform({
    platform: "Win32",
    userAgent: "",
    userAgentData: { platform: "macOS" },
  })).toBe(true);
});

test("Help puts everyday chart controls first, then groups the full reference by task", () => {
  const rows = collectShortcutRows(
    FALLBACK_WORKSPACE_MANIFEST,
    (_key, fallback) => fallback,
  );

  const sections = groupShortcutRows(rows);
  expect(sections.map((section) => section.titleKey)).toEqual([
    "help.shortcuts.chartNavigation", "help.shortcuts.timeSteps",
    "help.shortcuts.find", "help.shortcuts.chartTools",
    "help.shortcuts.astrolabe", "help.shortcuts.ephemeris", "help.shortcuts.events",
    "help.shortcuts.chartPicker", "help.shortcuts.workspace",
  ]);
  const keysOf = (titleKey: string) =>
    sections.find((section) => section.titleKey === titleKey)!.rows.map((row) => row.keys);
  expect(keysOf("help.shortcuts.chartNavigation")).toEqual(["Tab", "⇧ Tab", "Space"]);
  // The arrow keys are explained once; no technique repeats them.
  expect(keysOf("help.shortcuts.timeSteps")).toEqual(["← / →", "⇧ + ← / →", "⌥ + ← / →", "↑ / ↓"]);
  expect(sections.find((section) => section.titleKey === "help.shortcuts.timeSteps")!.note)
    .toBe("Each technique steps in its own units. In transit charts the arrow keys step one day.");
  const arrowRows = sections
    .filter((section) => section.titleKey !== "help.shortcuts.timeSteps")
    .flatMap((section) => section.rows.map((row) => row.keys))
    .filter((keys) => /[←→↑↓]/.test(keys));
  expect(arrowRows).toEqual(["⇧ + ↑ / ↓"]);
  expect(keysOf("help.shortcuts.find")).toEqual(["⇧ ⇧", "0–9", "⌘ F"]);
  expect(keysOf("help.shortcuts.chartTools")).toContain("⌥ A");
  expect(keysOf("help.shortcuts.astrolabe")).toEqual(["Tab", "Space", "+ / −"]);
  expect(keysOf("help.shortcuts.workspace")).toEqual(expect.arrayContaining(["?", "⌘ S", "⇧ E", "⌘ ,"]));
  const summarized = new Set(["help.shortcuts.timeSteps"]);
  expect(sections.filter((section) => !summarized.has(section.titleKey)).flatMap((section) => section.rows.map((row) => row.keys)).sort())
    .toEqual(rows.filter((row) => !/[←→↑↓]/.test(row.keys) || row.manifestGroup === "EVENTS").map((row) => row.keys).sort());
  expect(rows.find((row) => row.keys === "A")?.action).toBe("Toggle aspects");
  expect(rows.find((row) => row.keys === "M")?.action).toBe("Toggle minor aspects");
  expect(rows.find((row) => row.keys === "Q")?.action).toBe("Synodic Cycles");
  expect(rows.find((row) => row.keys === "H")?.action).toBe("Toggle houses");
});

test("Help groups chart controls by their action and uses its own Ascensional copy", () => {
  const manifest = structuredClone(FALLBACK_WORKSPACE_MANIFEST);
  const tab = manifest.shortcuts.find((row) => row.keys === "Tab")!;
  tab.keys = "F4";
  const rows = collectShortcutRows(manifest, (key) => key);
  expect(groupShortcutRows(rows)[0].rows.map((row) => row.keys)).toEqual(["F4", "⇧ Tab", "Space"]);
  expect(rows.find((row) => row.keys === "⌥ A")?.action).toBe("help.shortcut.ascensionalChart");
});
