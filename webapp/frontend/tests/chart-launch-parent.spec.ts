// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { expect, test } from "@playwright/test";

import {
  findChartLaunchParent,
  findRadixSiblingLaunchParent,
  hostsRightPanes,
  primaryDirectionsMayOpenChart,
} from "../src/components/workshell/chart-launch-parent";
import type { WorkspaceDocument } from "../src/stores/workspace-store";

function workspaceDoc(
  id: string,
  fields: Partial<WorkspaceDocument>,
): WorkspaceDocument {
  return {
    id,
    parentDocumentId: null,
    kind: "radix",
    sourceName: "Morinus",
    title: id,
    dirty: false,
    fpath: "",
    enabledActions: {},
    ...fields,
  } as WorkspaceDocument;
}

test("synastry is a chart launch parent", () => {
  const synastry = workspaceDoc("pair", {
    kind: "supplementary",
    compoundKind: "synastry",
  });
  expect(findChartLaunchParent([synastry], "pair")).toBe(synastry);
});

test("chart-bearing supplementary document is its own launch parent", () => {
  const root = workspaceDoc("root", { kind: "radix" });
  const solarArc = workspaceDoc("solar-arc", {
    parentDocumentId: "root",
    kind: "supplementary",
    supplementaryFeatureKind: "solar-arc",
    displayDatetime: "2026-07-11T12:00:00",
  });

  expect(findChartLaunchParent([root, solarArc], "solar-arc")).toBe(solarArc);
});

test("view-only document still climbs to nearest chart-bearing parent", () => {
  const root = workspaceDoc("root", { kind: "radix" });
  const solarArc = workspaceDoc("solar-arc", {
    parentDocumentId: "root",
    kind: "supplementary",
    supplementaryFeatureKind: "solar-arc",
  });
  const directions = workspaceDoc("directions", {
    parentDocumentId: "solar-arc",
    kind: "directions",
  });

  expect(findChartLaunchParent([root, solarArc, directions], "directions")).toBe(solarArc);
});

test("radix-owned list launched from a derived branch resolves the radix", () => {
  const root = workspaceDoc("root", { kind: "radix" });
  const solarArc = workspaceDoc("solar-arc", {
    parentDocumentId: "root",
    kind: "supplementary",
    supplementaryFeatureKind: "solar-arc",
  });
  const directions = workspaceDoc("directions", {
    parentDocumentId: "solar-arc",
    kind: "directions",
  });

  expect(findRadixSiblingLaunchParent([root, solarArc, directions], "directions")).toBe(root);
});

test("title bar Search and Events target the chart behind a derived tab", () => {
  const root = workspaceDoc("root", { kind: "radix" });
  const ephemeris = workspaceDoc("ephemeris", { parentDocumentId: "root", kind: "ephemeris" });
  const astrolabe = workspaceDoc("astrolabe", { parentDocumentId: "root", kind: "astrolabe" });
  const docs = [root, ephemeris, astrolabe];

  for (const id of ["ephemeris", "astrolabe"]) {
    expect(findChartLaunchParent(docs, id)).toBe(root);
  }
  // A tab with no chart behind it has nothing to search.
  const loose = workspaceDoc("loose", { kind: "ephemeris" });
  expect(findChartLaunchParent([loose], "loose")).toBeNull();
});

test("right panes open beside charts, the Astrolabe and the Graphic Ephemeris", () => {
  for (const kind of ["radix", "here-now", "supplementary", "astrolabe", "ephemeris", "ascensional-transits"] as const) {
    expect(hostsRightPanes(workspaceDoc(kind, { kind })), kind).toBe(true);
  }
  for (const kind of ["astrocart", "directions", "astrolog-sphere", "transit-search", "table"] as const) {
    expect(hostsRightPanes(workspaceDoc(kind, { kind })), kind).toBe(false);
  }
  expect(hostsRightPanes(null)).toBe(false);
});

test("primary directions open their chart only from the chart's own wheel", () => {
  const root = workspaceDoc("root", { kind: "radix" });
  const astrolabe = workspaceDoc("astrolabe", { parentDocumentId: "root", kind: "astrolabe" });
  const ephemeris = workspaceDoc("ephemeris", { parentDocumentId: "root", kind: "ephemeris" });

  expect(primaryDirectionsMayOpenChart(root, root)).toBe(true);
  expect(primaryDirectionsMayOpenChart(null, root)).toBe(true);
  expect(primaryDirectionsMayOpenChart(astrolabe, root)).toBe(false);
  expect(primaryDirectionsMayOpenChart(ephemeris, root)).toBe(false);
  expect(findChartLaunchParent([root, astrolabe], "astrolabe")).toBe(root);
  expect(hostsRightPanes(astrolabe)).toBe(true);
});
