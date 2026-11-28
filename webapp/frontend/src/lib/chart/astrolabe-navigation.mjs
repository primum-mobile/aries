// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The chart navbar steps an open Astrolabe's rete arc through the view that
// owns it, like the Graphic Ephemeris navigator: the arc is view state, not a
// daemon chart cursor. An Astrolabe in chart time has no arc to step: its keys
// step its own daemon cursor (the Astrolabe document's ChartSession), like any
// sub-chart; the chart it was opened on never moves.
const navigators = new Map();
const chartTimeDocuments = new Set();

export function registerAstrolabeNavigator(documentId, navigate) {
  navigators.set(documentId, navigate);
  return () => {
    if (navigators.get(documentId) === navigate) navigators.delete(documentId);
  };
}

export function navigateAstrolabe(documentId, key, modifiers = {}) {
  const navigate = navigators.get(documentId);
  return navigate ? navigate(key, modifiers) : false;
}

// A chart-time Astrolabe's key step is one daemon trip: its own cursor's
// step (home-client) carries the Astrolabe's plate query and hands the plate
// at the new moment back to the view, which paints it without waiting for the
// session.changed echo.
const chartSteps = new Map();

export function registerAstrolabeChartStep(documentId, begin) {
  chartSteps.set(documentId, begin);
  return () => {
    if (chartSteps.get(documentId) === begin) chartSteps.delete(documentId);
  };
}

export function beginAstrolabeChartStep(documentId) {
  const begin = chartSteps.get(documentId);
  return begin ? begin() : null;
}

// The chart-time preference is one daemon setting for every Astrolabe; the
// last mode a view reported starts the next view without a flash of the other bar.
const chartTimeListeners = new Set();
let lastChartTime = false;

function notifyChartTime() {
  for (const listener of chartTimeListeners) listener();
}

export function setAstrolabeChartTime(documentId, chartTime) {
  lastChartTime = Boolean(chartTime);
  const had = chartTimeDocuments.has(documentId);
  if (chartTime) chartTimeDocuments.add(documentId);
  else chartTimeDocuments.delete(documentId);
  if (had !== Boolean(chartTime)) notifyChartTime();
  return () => {
    if (chartTimeDocuments.delete(documentId)) notifyChartTime();
  };
}

export function astrolabeFollowsChartTime(documentId) {
  return chartTimeDocuments.has(documentId);
}

export function lastAstrolabeChartTime() {
  return lastChartTime;
}

export function subscribeAstrolabeChartTime(listener) {
  chartTimeListeners.add(listener);
  return () => {
    chartTimeListeners.delete(listener);
  };
}
