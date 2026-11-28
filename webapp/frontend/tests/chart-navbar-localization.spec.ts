// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  buildTitleParts,
  graphicEphemerisModeButtonLabelKey,
  hasCivilDateStepper,
  navigationHintGroups,
  shortcutTextForStep,
  chartCursorTimeLabel,
  isLiveMomentText,
  isRelativeMomentText,
  momentSegmentAtCaret,
  momentSegmentRange,
  countedStepGroups,
  navigationStepCatalog,
  navigationStepUnitForKey,
  stepNameAt,
  typeMomentDigit,
  momentSegmentStep,
  supportsNavbarDate,
  splitTitleMoment,
} from "../src/components/workshell/workspace-content";
import { parseStepCount, stepCountLabel, withStepCount } from "../src/components/workshell/navbar-menu";
import { radixOverlayTopLeftLines } from "../src/lib/chart/chart-overlay-lines";
import {
  graphicEphemerisCentreDate,
  graphicEphemerisIsoDate,
  publishGraphicEphemerisCentreDate,
  subscribeGraphicEphemerisCentreDates,
} from "../src/lib/chart/graphic-ephemeris-navigation.mjs";
import type { Chart, ChartRenderSnapshot } from "../src/lib/chart/types";
import { BUNDLES } from "../src/lib/i18n/messages";
import type { LocaleCode } from "../src/lib/i18n/langs";
import { formatMessage, type TFunc } from "../src/lib/i18n/i18n";
import type { WorkspaceDocument } from "../src/stores/workspace-store";

const LOCALES_DIR = path.resolve("src/locales");

/** Every catalog on disk, shipped in the app yet or not. */
function catalogTranslator(code: string): TFunc {
  const messages = JSON.parse(readFileSync(path.join(LOCALES_DIR, `${code}.json`), "utf8")) as Record<string, string>;
  return (key, params) => formatMessage(messages[key] ?? key, params, code);
}

const baseContext = {
  chartVisualMode: "zodiac",
  launcherKind: null,
  compoundKind: null,
  kind: "radix" as const,
  supplementaryFeatureKind: null,
};

function translator(code: LocaleCode): TFunc {
  const messages = BUNDLES[code] ?? {};
  const english = BUNDLES.en ?? {};
  return (key, params) => {
    const own = messages[key];
    return own !== undefined
      ? formatMessage(own, params, code)
      : formatMessage(english[key] ?? key, params);
  };
}

test("every chart-navbar navigation branch routes labels and tooltips through i18n", () => {
  const t: TFunc = (key, params) =>
    `⟦${key}${params?.unit ? `:${params.unit}` : ""}⟧`;
  const contexts = [
    { ...baseContext, launcherKind: "pd_in_chart" },
    { ...baseContext, chartVisualMode: "mdo" },
    baseContext,
    { ...baseContext, kind: "supplementary" as const, supplementaryFeatureKind: "secondary-progression" as const },
    { ...baseContext, kind: "supplementary" as const, supplementaryFeatureKind: "profections" as const },
    { ...baseContext, kind: "supplementary" as const, supplementaryFeatureKind: "solar-revolution" as const },
    { ...baseContext, kind: "supplementary" as const, supplementaryFeatureKind: "lunar-revolution" as const },
    { ...baseContext, kind: "supplementary" as const, supplementaryFeatureKind: "planetary-return" as const },
  ];

  const groups = contexts.flatMap((context) => navigationHintGroups(context, t));

  expect(groups).not.toHaveLength(0);
  for (const group of groups) {
    expect(group.label).toMatch(/^⟦toolbar\.navbar\.unit\./);
    expect(group.backwardLabel).toMatch(/^⟦toolbar\.navbar\.stepBackward:/);
    expect(group.forwardLabel).toMatch(/^⟦toolbar\.navbar\.stepForward:/);
  }
  expect(shortcutTextForStep("left", { alt: true })).toBe("⌥ + ←");
  expect(shortcutTextForStep("right", { shift: true })).toBe("⇧ + →");
});

test("chart-navbar labels render in every strict language", () => {
  const expected = {
    de: ["Minute", "Stunde", "Tag", "Zurück: Minute"],
    fr: ["minute", "heure", "jour", "Reculer : minute"],
    es: ["minuto", "hora", "día", "Retroceder: minuto"],
    it: ["minuto", "ora", "giorno", "Indietro: minuto"],
  } as const;

  for (const [code, values] of Object.entries(expected)) {
    const t = translator(code as keyof typeof expected);
    const groups = navigationHintGroups(baseContext, t);
    expect(groups.map((group) => group.label)).toEqual(values.slice(0, 3));
    expect(groups[0].backwardLabel).toBe(values[3]);
  }
});

test("Graphic Ephemeris shares the localized rail with day, month and year arrows", () => {
  const groups = navigationHintGroups(
    { ...baseContext, kind: "ephemeris" as const },
    translator("en"),
  );

  expect(groups.map((group) => ({
    label: group.label,
    backwardKey: group.backwardKey,
    forwardKey: group.forwardKey,
    shift: group.modifiers?.shift === true,
  }))).toEqual([
    { label: "day", backwardKey: "left", forwardKey: "right", shift: true },
    { label: "month", backwardKey: "left", forwardKey: "right", shift: false },
    { label: "year", backwardKey: "down", forwardKey: "up", shift: false },
  ]);
  expect(shortcutTextForStep("down")).toBe("↓");
  expect(shortcutTextForStep("up")).toBe("↑");
  expect(translator("en")(graphicEphemerisModeButtonLabelKey("longitude"))).toBe("lon/decl");
  expect(translator("en")(graphicEphemerisModeButtonLabelKey("declination"))).toBe("decl/lon");
});

test("Astrolabe steps its rete arc like PD-in-Chart and jumps between PD events", () => {
  const groups = navigationHintGroups(
    { ...baseContext, kind: "astrolabe" as const },
    translator("en"),
  );

  expect(groups.map((group) => ({
    label: group.label,
    backwardKey: group.backwardKey,
    forwardKey: group.forwardKey,
    modifiers: group.modifiers,
  }))).toEqual([
    { label: "week", backwardKey: "left", forwardKey: "right", modifiers: { alt: true } },
    { label: "month", backwardKey: "left", forwardKey: "right", modifiers: { shift: true } },
    { label: "year", backwardKey: "left", forwardKey: "right", modifiers: undefined },
    { label: "event", backwardKey: "down", forwardKey: "up", modifiers: undefined },
  ]);
});

test("relationship charts replace time navigation with view controls", () => {
  expect(navigationHintGroups(
    { ...baseContext, kind: "supplementary", compoundKind: "synastry" },
    translator("en"),
  )).toEqual([]);
  expect(navigationHintGroups(
    { ...baseContext, kind: "supplementary", compoundKind: "composite_from_synastry" },
    translator("en"),
  )).toEqual([]);
});

test("midpoint composite titles respect the daemon's explicit empty date suffix", () => {
  const snapshot = {
    displayDatetime: "2004-12-07T12:36:30",
    primaryChart: { meta: { name: "Mx + CAELI • Composite" } },
    document: { compoundKind: "composite_from_synastry", compositeVariant: "midpoint", titleSuffix: "" },
  } as unknown as ChartRenderSnapshot;
  const document = {
    kind: "supplementary", supplementaryFeatureKind: "synastry",
    title: "Mx + CAELI • Composite", sourceName: "Mx + CAELI",
    displayDatetime: snapshot.displayDatetime,
  } as WorkspaceDocument;
  expect(buildTitleParts(snapshot, document, translator("en"))).toEqual([document.title]);
});

test("the radix-name option moves the name from the titlebar above the birth date", () => {
  const radix = {
    meta: {
      name: "Ada",
      kind: "radix",
      dateDisplay: "1815.December.10",
      timeDisplay: "12:00:00, ZN",
      titleParts: ["Ada", "Radix", "2026.August.13", "Age: 210.68y"],
    },
    options: { showRadixNameInCanvas: true },
  } as unknown as Chart;
  const snapshot = { primaryChart: radix } as unknown as ChartRenderSnapshot;
  const document = {
    id: "radix-1",
    parentDocumentId: null,
    kind: "radix",
    sourceName: "Ada",
    title: "Ada",
  } as WorkspaceDocument;

  expect(radixOverlayTopLeftLines(radix)).toEqual([
    "Ada",
    "1815.December.10",
    "12:00:00, ZN",
  ]);
  expect(buildTitleParts(snapshot, document, translator("en"))).toEqual([
    "Radix",
    "2026.August.13",
    "Age: 210.68y",
  ]);
});

test("the radix-name option also moves a Here and Now horary name", () => {
  const horary = {
    meta: {
      name: "Here and Now",
      kind: "horary",
      dateDisplay: "13.August.2026",
      timeDisplay: "17:20:32, ZN",
    },
    options: { showRadixNameInCanvas: true },
  } as unknown as Chart;
  const snapshot = {
    primaryChart: horary,
    document: { titleSuffix: "Horary • Thu 13.08.2026 17:20" },
  } as unknown as ChartRenderSnapshot;
  const document = {
    id: "here-now-1",
    parentDocumentId: null,
    kind: "here-now",
    sourceName: "Here and Now",
    title: "Here and Now",
    isHorary: true,
  } as WorkspaceDocument;

  expect(radixOverlayTopLeftLines(horary)).toEqual([
    "Here and Now",
    "13.August.2026",
    "17:20:32, ZN",
  ]);
  expect(buildTitleParts(snapshot, document, translator("en"))).toEqual([
    "Horary • Thu 13.08.2026 17:20",
  ]);
});

test("every derived child inherits the root radix name in its canvas overlay", () => {
  const radix = {
    meta: { name: "Ada" },
  } as unknown as Chart;
  const derivedKinds: Chart["meta"]["kind"][] = [
    "transit",
    "solar-return",
    "lunar-return",
    "progression",
    "revolution",
    "profection",
    "primary-direction",
  ];

  for (const kind of derivedKinds) {
    const child = {
      meta: {
        name: "Derived display name",
        kind,
        dateDisplay: "13.August.2026",
        timeDisplay: "17:20:32, ZN",
      },
      options: { showRadixNameInCanvas: true },
    } as unknown as Chart;

    expect(radixOverlayTopLeftLines(child, radix)).toEqual([
      "Ada",
      "13.August.2026",
      "17:20:32, ZN",
    ]);
  }
});

test("the « ‹ date › » stepper shows only on civil clock charts", () => {
  const civil = (overrides: Record<string, unknown>) =>
    hasCivilDateStepper({ ...baseContext, ...overrides } as Parameters<typeof hasCivilDateStepper>[0]);
  expect(civil({})).toBe(true);
  expect(civil({ supplementaryFeatureKind: "transits" })).toBe(true);
  expect(civil({ supplementaryFeatureKind: "converse-transits" })).toBe(true);
  // Charts whose own ladder already steps months/years, or a different clock.
  expect(civil({ supplementaryFeatureKind: "secondary-progression" })).toBe(false);
  expect(civil({ supplementaryFeatureKind: "solar-revolution" })).toBe(false);
  expect(civil({ supplementaryFeatureKind: "synastry" })).toBe(false);
  expect(civil({ launcherKind: "pd_in_chart" })).toBe(false);
  expect(civil({ compoundKind: "synastry" })).toBe(false);
  expect(civil({ chartVisualMode: "mdo" })).toBe(false);
  expect(civil({ kind: "ephemeris" })).toBe(false);
  expect(civil({ kind: "astrolabe" })).toBe(false);
});

test("month and year step tooltips name ⌥ and ⌥⇧ with up/down", () => {
  expect(shortcutTextForStep("up", { alt: true })).toBe("⌥ + ↑");
  expect(shortcutTextForStep("down", { alt: true, shift: true })).toBe("⌥ + ⇧ + ↓");
});

test("the bar's date and time field fits only a desktop civil clock chart", () => {
  const dated = (overrides: Record<string, unknown>) =>
    supportsNavbarDate({
      ...baseContext,
      mobile: false,
      appearance: null,
      ...overrides,
    } as Parameters<typeof supportsNavbarDate>[0]);
  expect(dated({})).toBe(true);
  expect(dated({ supplementaryFeatureKind: "transits" })).toBe(true);
  // Never on the phone bar, a map's own date field, or other ladders.
  expect(dated({ mobile: true })).toBe(false);
  expect(dated({ appearance: "astrocart" })).toBe(false);
  expect(dated({ supplementaryFeatureKind: "secondary-progression" })).toBe(false);
  // The classic bar is unchanged until configured: minute (⌥), hour (⇧), day.
  const t: TFunc = (key) => key;
  const groups = navigationHintGroups(baseContext as Parameters<typeof navigationHintGroups>[0], t);
  expect(groups.map((group) => group.unit)).toEqual(["minute", "hour", "day"]);
  expect(groups.map((group) => group.modifiers ?? {})).toEqual([{ alt: true }, { shift: true }, {}]);
});

test("a civil bar offers every unit its keys step, in order, minute to day shown", () => {
  const catalog = navigationStepCatalog(baseContext as Parameters<typeof navigationStepCatalog>[0]);
  expect(catalog?.family).toBe("civil");
  expect(catalog?.entries.map((entry) => [entry.unit, Boolean(entry.extra)])).toEqual([
    ["second", true], ["minute", false], ["hour", false], ["day", false],
    ["week", true], ["month", true], ["year", true],
  ]);
  const t: TFunc = (key) => key;
  const shown = navigationHintGroups(baseContext as Parameters<typeof navigationHintGroups>[0], t, ["hour", "day", "month"]);
  expect(shown.map((group) => [group.unit, group.backwardKey, group.modifiers ?? {}])).toEqual([
    ["hour", "left", { shift: true }],
    ["day", "left", {}],
    ["month", "down", { alt: true }],
  ]);
  // A choice that names none of this bar's units leaves its defaults.
  expect(navigationHintGroups(baseContext as Parameters<typeof navigationHintGroups>[0], t, ["cycle"])
    .map((group) => group.unit)).toEqual(["minute", "hour", "day"]);
  // Progressions keep their own units and family.
  const progression = navigationStepCatalog({
    ...baseContext, kind: "supplementary", supplementaryFeatureKind: "secondary-progression",
  } as Parameters<typeof navigationStepCatalog>[0]);
  expect(progression?.family).toBe("progression");
  expect(progression?.entries.map((entry) => entry.unit)).toEqual(["day", "week", "month"]);
});

test("each chart key steps one bar unit, so its custom size applies to the key", () => {
  const unitFor = (key: string, modifiers: { shift?: boolean; alt?: boolean }, overrides: Record<string, unknown> = {}) =>
    navigationStepUnitForKey({ ...baseContext, ...overrides } as Parameters<typeof navigationStepUnitForKey>[0], key, modifiers);
  expect(unitFor("right", {})).toBe("day");
  expect(unitFor("left", { shift: true })).toBe("hour");
  expect(unitFor("right", { alt: true })).toBe("minute");
  expect(unitFor("right", { alt: true, shift: true })).toBe("second");
  expect(unitFor("up", {})).toBe("week");
  expect(unitFor("up", { alt: true })).toBe("month");
  expect(unitFor("down", { alt: true, shift: true })).toBe("year");
  // Classical phase jumps (shift up/down) and Space keep single steps.
  expect(unitFor("up", { shift: true })).toBe(null);
  expect(unitFor("space", {})).toBe(null);
  // Progressions: their own ladder; degrees and cycles take no size.
  expect(unitFor("right", { shift: true }, { kind: "supplementary", supplementaryFeatureKind: "secondary-progression" })).toBe("week");
  expect(unitFor("right", {}, { kind: "supplementary", supplementaryFeatureKind: "lunar-revolution" })).toBe(null);
  // Views stepping on their own navigator take single steps.
  expect(unitFor("right", {}, { kind: "ephemeris" })).toBe(null);
});

test("a set step size names the unit in this language's plural and steps by it", () => {
  const en = translator("en");
  const groups = countedStepGroups(
    navigationHintGroups(baseContext as Parameters<typeof navigationHintGroups>[0], en),
    { day: 3, minute: 1 },
    en,
  );
  expect(groups.map((group) => [group.label, group.stride ?? 1])).toEqual([
    ["minute", 1], ["hour", 1], ["3 days", 3],
  ]);
  expect(groups[2].forwardLabel).toBe("Step forward: 3 days");
  expect(stepCountLabel("day", 1, en)).toBe("1 day");
  expect(stepCountLabel("year", 100, en)).toBe("100 years");
  expect(stepCountLabel("year", 100, catalogTranslator("ru"))).toBe("100 лет");
  expect(stepCountLabel("year", 10, en)).toBe("10 years");
  const ru = catalogTranslator("ru");
  expect([1, 2, 5, 21, 22, 25].map((n) => stepCountLabel("day", n, ru))).toEqual([
    "1 день", "2 дня", "5 дней", "21 день", "22 дня", "25 дней",
  ]);
  expect(stepCountLabel("year", 5, ru)).toBe("5 лет");
  expect(stepCountLabel("day", 3, translator("de"))).toBe("3 Tage");
  expect(stepCountLabel("day", 1, translator("fr"))).toBe("1 jour");
  expect(stepCountLabel("day", 3, translator("ja"))).toBe("3日");
  expect(stepCountLabel("hour", 3, translator("tr"))).toBe("3 saat");
});

test("every shipped locale writes a plural form for every step unit", () => {
  const units = ["second", "minute", "hour", "day", "week", "month", "year"] as const;
  const codes = readdirSync(LOCALES_DIR).filter((name) => name.endsWith(".json")).map((name) => name.slice(0, -5));
  expect(codes.length).toBeGreaterThanOrEqual(12);
  for (const code of codes) {
    const t = catalogTranslator(code);
    for (const unit of units) {
      for (const count of [1, 2, 3, 5, 10, 64, 100, 999]) {
        const label = stepCountLabel(unit, count, t);
        expect(label, `${code} ${unit} ${count}`).toContain(String(count));
        expect(label, `${code} ${unit} ${count}`).not.toMatch(/[{}#]|plural/);
      }
    }
  }
});

test("a double-click finds the unit name under the pointer, not the bar that captured it", () => {
  // Pressing a name starts the bar's drag (pointer capture), so the
  // double-click event lands on the bar: the element under the pointer decides.
  const name = { closest: (selector: string) => (selector === "[data-step-name]" ? { dataset: { stepName: "day" } } : null) };
  const gap = { closest: () => null };
  expect(stepNameAt(name as unknown as Element)).toBe("day");
  expect(stepNameAt(gap as unknown as Element)).toBe(null);
  expect(stepNameAt(null)).toBe(null);
  const source = readFileSync(path.resolve("src/components/workshell/workspace-content.tsx"), "utf8");
  expect(source).toContain("onDoubleClick={handleRailDoubleClick}");
  expect(source).toMatch(/document\.elementFromPoint\(event\.clientX, event\.clientY\)[\s\S]{0,80}stepNameAt\(under\)/);
  expect(source).toContain('data-step-name={group.unit}');
});

test("a typed step size is a whole number up to the step bound", () => {
  expect(parseStepCount("7")).toBe(7);
  // 8 years for Venus, 100 years or more: up to the navigate route's bound.
  expect(parseStepCount(" 100 ")).toBe(100);
  expect(parseStepCount("999")).toBe(999);
  expect(parseStepCount("1000")).toBe(null);
  expect(parseStepCount("0")).toBe(null);
  expect(parseStepCount("2.5")).toBe(null);
  expect(parseStepCount("")).toBe(null);
  // One step is the default, so it is not stored.
  expect(withStepCount({ day: 3 }, "day", 1)).toEqual({});
  expect(withStepCount({ day: 3 }, "year", 8)).toEqual({ day: 3, year: 8 });
});

test("the date field applies date and time text live, places only on Enter", () => {
  for (const text of ["6 3 1981", "1981-03-06 14:30", "1981-03-06T14:30", "3 1981", "march 1981", "6 mar", "2pm", "4 19pm", "23.2.88", "14:3"]) {
    expect(isLiveMomentText(text), text).toBe(true);
  }
  for (const text of ["", "  ", "6 3 1981 london", "paris", "ma", "1981 new york"]) {
    expect(isLiveMomentText(text), text).toBe(false);
  }
});

test("offsets type live and count from the moment before editing", () => {
  for (const text of ["+3d", "-2h", "+1mo", "+1d2h", "+1y 2mo"]) {
    expect(isLiveMomentText(text), text).toBe(true);
    expect(isRelativeMomentText(text), text).toBe(true);
  }
  expect(isRelativeMomentText("1981-03-06")).toBe(false);
});

test("the field never shows seconds", () => {
  expect(chartCursorTimeLabel("1981-03-06T14:30:00")).toBe("14:30");
  expect(chartCursorTimeLabel("1981-03-06T14:30:15")).toBe("14:30");
  expect(chartCursorTimeLabel("1981-03-06")).toBe(null);
});

test("up/down step the date or time part under the caret, in the date format's order", () => {
  const iso = "1981-03-06 14:30";
  expect(momentSegmentAtCaret(iso, 2, "current")).toBe("year");
  expect(momentSegmentAtCaret(iso, 6, "current")).toBe("month");
  expect(momentSegmentAtCaret(iso, 9, "current")).toBe("day");
  expect(momentSegmentAtCaret(iso, 12, "current")).toBe("hour");
  expect(momentSegmentAtCaret(iso, 15, "current")).toBe("minute");
  expect(momentSegmentAtCaret("06.03.1981 14:30", 1, "dmy")).toBe("day");
  expect(momentSegmentAtCaret("06.03.1981 14:30", 4, "dmy")).toBe("month");
  expect(momentSegmentAtCaret("03/06/1981 14:30", 1, "mdy")).toBe("month");
  expect(momentSegmentAtCaret("1981-03-06 14:30:15", 18, "current")).toBe("second");
});

test("a click selects the whole number under it, never the separators", () => {
  const text = "1981-03-06 14:30";
  expect(momentSegmentRange(text, 0)).toEqual([0, 4]);
  expect(momentSegmentRange(text, 4)).toEqual([0, 4]);
  expect(momentSegmentRange(text, 5)).toEqual([5, 7]);
  expect(momentSegmentRange(text, 9)).toEqual([8, 10]);
  expect(momentSegmentRange(text, 12)).toEqual([11, 13]);
  expect(momentSegmentRange(text, 16)).toEqual([14, 16]);
  expect(momentSegmentRange("", 0)).toBe(null);
});

test("typing into a selected part fills leading zeros and moves on like a native date field", () => {
  const text = "1981-03-06 14:30";
  // Day: "3" waits for a second digit, "1" makes 31 and moves to the hour.
  const three = typeMomentDigit(text, [8, 10], "", "3", "day");
  expect(three).toMatchObject({ text: "1981-03-03 14:30", selection: [8, 10], entry: "3", complete: false, send: true });
  const thirtyOne = typeMomentDigit(three.text, [8, 10], three.entry, "1", "day");
  expect(thirtyOne).toMatchObject({ text: "1981-03-31 14:30", selection: [11, 13], complete: true, send: true });
  // A digit no second digit could follow completes at once: day 4 → 04.
  expect(typeMomentDigit(text, [8, 10], "", "4", "day")).toMatchObject({ text: "1981-03-04 14:30", complete: true });
  // Month: "1" waits (10–12), "5" → 05 at once; "1" then "5" restarts at 05.
  expect(typeMomentDigit(text, [5, 7], "", "1", "month")).toMatchObject({ text: "1981-01-06 14:30", complete: false });
  expect(typeMomentDigit(text, [5, 7], "1", "5", "month")).toMatchObject({ text: "1981-05-06 14:30", complete: true });
  // Day 0 shows 00 but waits before moving the chart.
  expect(typeMomentDigit(text, [8, 10], "", "0", "day")).toMatchObject({ text: "1981-03-00 14:30", send: false });
  // Hour and minute: 0 is a valid value; the last part stays selected.
  expect(typeMomentDigit(text, [11, 13], "", "9", "hour")).toMatchObject({ text: "1981-03-06 09:30", selection: [14, 16] });
  expect(typeMomentDigit(text, [14, 16], "", "7", "minute")).toMatchObject({ text: "1981-03-06 14:07", selection: [14, 16], complete: true });
  // Year: waits for four digits before moving the chart.
  const y1 = typeMomentDigit(text, [0, 4], "", "2", "year");
  expect(y1).toMatchObject({ text: "0002-03-06 14:30", send: false, complete: false });
  const y4 = ["0", "2", "6"].reduce((acc, digit) => typeMomentDigit(acc.text, [0, 4], acc.entry, digit, "year"), y1);
  expect(y4).toMatchObject({ text: "2026-03-06 14:30", selection: [5, 7], send: true, complete: true });
});

test("the title's date and time is found inside its title part", () => {
  expect(splitTitleMoment("Here and Now · Fri 06.03.1981 14:30:15", "06.03.1981")).toEqual({
    before: "Here and Now · Fri ",
    moment: "06.03.1981 14:30:15",
    after: "",
  });
  expect(splitTitleMoment("1981-03-06 14:30 · Age 38", "1981-03-06")).toEqual({
    before: "",
    moment: "1981-03-06 14:30",
    after: " · Age 38",
  });
  expect(splitTitleMoment("Albert Einstein", "1981-03-06")).toBe(null);
});

test("the Graphic Ephemeris title field steps on the plate's own keys", () => {
  // ↑/↓ a year, ←/→ a month, shift ←/→ a day (graph-ephemeris-view stepBy).
  expect(momentSegmentStep("year", "ephemeris")).toEqual({ forward: "up", backward: "down" });
  expect(momentSegmentStep("month", "ephemeris")).toEqual({ forward: "right", backward: "left" });
  expect(momentSegmentStep("day", "ephemeris")).toEqual({
    forward: "right", backward: "left", modifiers: { shift: true },
  });
  // A chart keeps its own map.
  expect(momentSegmentStep("year")).toEqual({
    forward: "up", backward: "down", modifiers: { alt: true, shift: true },
  });
  expect(momentSegmentStep("day", "chart")).toEqual({ forward: "right", backward: "left" });
});

test("the Graphic Ephemeris publishes its reading-line date for the title", () => {
  expect(graphicEphemerisIsoDate({ year: 2026, month: 11, day: 7 })).toBe("2026-11-07");
  expect(graphicEphemerisIsoDate({ year: 33, month: 1, day: 1 })).toBe("0033-01-01");
  expect(graphicEphemerisIsoDate({ year: -44, month: 3, day: 15 })).toBe("-0044-03-15");
  let notified = 0;
  const stop = subscribeGraphicEphemerisCentreDates(() => { notified += 1; });
  publishGraphicEphemerisCentreDate("ephem-1", "2026-11-17");
  // Frames within the same day notify nothing.
  publishGraphicEphemerisCentreDate("ephem-1", "2026-11-17");
  expect(graphicEphemerisCentreDate("ephem-1")).toBe("2026-11-17");
  publishGraphicEphemerisCentreDate("ephem-1", "2026-11-18");
  expect(notified).toBe(2);
  publishGraphicEphemerisCentreDate("ephem-1", null);
  expect(graphicEphemerisCentreDate("ephem-1")).toBe(null);
  stop();
});

test("the Graphic Ephemeris title date is found in its own title part", () => {
  expect(splitTitleMoment("17.11.2026", "17.11.2026")).toEqual({ before: "", moment: "17.11.2026", after: "" });
});
