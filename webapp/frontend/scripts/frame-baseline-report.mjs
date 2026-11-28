#!/usr/bin/env node
// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Gesture frame baseline:
// reads the native speed log's `gestureFrames` sections
// (src/lib/graphics/frame-record.ts) and prints one table per module and
// config. Report-only: limits in performance-budgets.json `gestureFrames`
// are shown when set, never gated.
//
//   node scripts/frame-baseline-report.mjs [--all | --since=<minutes>] [--log=<path>]
//
// Default: the latest app session (newest page timeOrigin) in
// $TMPDIR/aries-speedlog.jsonl (and its rotated .1 file).

import { existsSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const budgetsPath = path.resolve(scriptDir, "../src/lib/chart/performance-budgets.json");

function readJsonLines(filePath) {
  if (!existsSync(filePath)) return [];
  return readFileSync(filePath, "utf8").split(/\r?\n/).filter(Boolean).flatMap((line) => {
    try {
      return [JSON.parse(line)];
    } catch {
      return [];
    }
  });
}

function addSparse(target, sparse) {
  for (let index = 0; index + 1 < (sparse?.length ?? 0); index += 2) {
    target.set(sparse[index], (target.get(sparse[index]) ?? 0) + sparse[index + 1]);
  }
}

/** Nearest-rank percentile over merged bins; a bin reports its upper edge capped at
 * max, and the overflow bin (index overflowBin) reports the max. */
function binPercentile(bins, binMs, max, fraction, overflowBin) {
  const ordered = [...bins.entries()].sort((a, b) => a[0] - b[0]);
  const total = ordered.reduce((sum, [, count]) => sum + count, 0);
  if (total === 0) return null;
  const rank = Math.max(1, Math.ceil(total * fraction));
  let seen = 0;
  for (const [bin, count] of ordered) {
    seen += count;
    if (seen >= rank) return bin >= overflowBin ? max : Math.min((bin + 1) * binMs, max ?? Number.POSITIVE_INFINITY);
  }
  return max;
}

/** Window origins within this many ms belong to one page session. */
const SESSION_ORIGIN_SLACK_MS = 5;

/** Merge gesture rows across speedlog windows into one entry per (module, config). */
export function summarizeFrameBaseline(logRows, { all = false, sinceUnixMs = null } = {}) {
  let sections = logRows
    .filter((row) => row?.event?.name === "speedlog-summary")
    .map((row) => ({ recordedAt: Number(row.recordedAtUnixMs), section: row.event.detail?.gestureFrames }))
    .filter(({ section }) => section?.schemaVersion === 1 && Array.isArray(section.rows));
  if (sinceUnixMs != null) sections = sections.filter(({ recordedAt }) => recordedAt >= sinceUnixMs);
  // A --since window spans every app session in it; otherwise only the newest.
  // One page session's origin is rounded per window and drifts by a
  // millisecond or two, so origins this close are the same session.
  if (!all && sinceUnixMs == null && sections.length > 0) {
    const latestOrigin = Math.max(...sections.map(({ section }) => Number(section.timeOrigin) || 0));
    sections = sections.filter(({ section }) => latestOrigin - (Number(section.timeOrigin) || 0) <= SESSION_ORIGIN_SLACK_MS);
  }
  const merged = new Map();
  for (const { recordedAt, section } of sections) {
    for (const row of section.rows) {
      // Histograms merge bin by bin, so only windows with the same bin layout merge.
      const key = `${row.module}\u0000${row.config}\u0000${JSON.stringify(section.binsMs)}:${section.histogramBins}`;
      const entry = merged.get(key) ?? {
        module: row.module, config: row.config, gestures: 0, frames: 0, missedFrames: 0, droppedFrames: 0,
        interval: new Map(), latency: new Map(), paint: new Map(),
        intervalMax: null, latencyMax: null, paintMax: null,
        refreshHz: new Set(), binsMs: section.binsMs, overflowBin: section.histogramBins ?? Number.POSITIVE_INFINITY,
        firstAt: recordedAt, lastAt: recordedAt,
      };
      entry.gestures += row.gestures ?? 0;
      entry.frames += row.frames ?? 0;
      entry.missedFrames += row.missedFrames ?? 0;
      entry.droppedFrames += row.droppedFrames ?? 0;
      addSparse(entry.interval, row.hist?.interval);
      addSparse(entry.latency, row.hist?.latency);
      addSparse(entry.paint, row.hist?.paint);
      entry.intervalMax = Math.max(entry.intervalMax ?? 0, row.intervalMs?.max ?? 0);
      entry.latencyMax = Math.max(entry.latencyMax ?? 0, row.latencyMs?.max ?? 0);
      entry.paintMax = Math.max(entry.paintMax ?? 0, row.paintScriptMs?.max ?? 0);
      if (Number.isFinite(section.refreshHz)) entry.refreshHz.add(section.refreshHz);
      entry.firstAt = Math.min(entry.firstAt, recordedAt);
      entry.lastAt = Math.max(entry.lastAt, recordedAt);
      merged.set(key, entry);
    }
  }
  return [...merged.values()].map((entry) => {
    const bins = entry.binsMs;
    const at = (histogram, binMs, max, fraction) => binPercentile(histogram, binMs, max, fraction, entry.overflowBin);
    return {
      module: entry.module,
      config: entry.config,
      gestures: entry.gestures,
      frames: entry.frames,
      intervalP50: at(entry.interval, bins.interval, entry.intervalMax, 0.5),
      intervalP95: at(entry.interval, bins.interval, entry.intervalMax, 0.95),
      intervalP99: at(entry.interval, bins.interval, entry.intervalMax, 0.99),
      missedRatio: entry.frames > 0 ? entry.missedFrames / entry.frames : null,
      droppedFrames: entry.droppedFrames,
      latencyP95: at(entry.latency, bins.latency, entry.latencyMax, 0.95),
      paintP95: at(entry.paint, bins.paint, entry.paintMax, 0.95),
      refreshHz: [...entry.refreshHz].sort((a, b) => a - b),
      firstAt: entry.firstAt,
      lastAt: entry.lastAt,
    };
  }).sort((a, b) => a.module.localeCompare(b.module) || a.config.localeCompare(b.config));
}

const fmt = (value, digits = 1) => (Number.isFinite(value) ? value.toFixed(digits) : "");

function verdict(row, limits) {
  const checks = [
    [limits?.intervalP95Ms, row.intervalP95],
    [limits?.missedRatio, row.missedRatio],
    [limits?.latencyP95Ms, row.latencyP95],
  ].filter(([limit]) => Number.isFinite(limit));
  if (checks.length === 0) return "baseline";
  return checks.some(([limit, value]) => Number.isFinite(value) && value > limit) ? "over" : "within";
}

export function formatFrameBaseline(rows, budgets) {
  const limits = budgets?.gestureFrames?.modules ?? {};
  const lines = ["# Gesture frame baseline", ""];
  for (const moduleName of [...new Set(rows.map((row) => row.module))]) {
    lines.push(`## ${moduleName}`, "",
      "| Config | Gestures | Frames | Interval p50 | p95 | p99 (ms) | Missed % | Latency p95 (ms) | Paint p95 (ms, script) | Refresh (Hz) | Budget |",
      "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|");
    for (const row of rows.filter((item) => item.module === moduleName)) {
      lines.push(`| ${row.config} | ${row.gestures} | ${row.frames} | ${fmt(row.intervalP50)} | ${fmt(row.intervalP95)} | ${fmt(row.intervalP99)} | ${fmt(row.missedRatio == null ? null : row.missedRatio * 100)} | ${fmt(row.latencyP95)} | ${fmt(row.paintP95, 2)} | ${row.refreshHz.map((hz) => fmt(hz, 0)).join("/")} | ${verdict(row, limits[moduleName])} |`);
    }
    lines.push("");
  }
  lines.push(
    "Missed: interval > 1.5 × the estimated refresh interval. Latency: input event → first rAF after the paint that consumed it (approximate; excludes compositor and scan-out).",
    "Paint is the module's own script time, for attribution only; it is not frame-pacing evidence. A blank cell has no samples (the map reports no paint time).",
  );
  return lines.join("\n");
}

function main(argv) {
  const all = argv.includes("--all");
  const since = argv.find((arg) => arg.startsWith("--since="));
  const logArg = argv.find((arg) => arg.startsWith("--log="));
  const logPath = logArg ? path.resolve(logArg.slice("--log=".length))
    : process.env.ARIES_SPEEDLOG_PATH ?? path.join(os.tmpdir(), "aries-speedlog.jsonl");
  const sinceMinutes = since ? Number(since.slice("--since=".length)) : null;
  const logRows = [...readJsonLines(`${logPath}.1`), ...readJsonLines(logPath)];
  const rows = summarizeFrameBaseline(logRows, {
    all,
    sinceUnixMs: Number.isFinite(sinceMinutes) ? Date.now() - sinceMinutes * 60_000 : null,
  });
  if (rows.length === 0) {
    console.error(`No gesture frame record in ${logPath}. In the native app (make run), drag, scroll and pinch each module, wait about 10 s for the speed log window to flush, then rerun.`);
    return 1;
  }
  const budgets = JSON.parse(readFileSync(budgetsPath, "utf8"));
  console.log(formatFrameBaseline(rows, budgets));
  const scope = all ? "all sessions" : Number.isFinite(sinceMinutes) ? `last ${sinceMinutes} min` : "latest session";
  console.log(`\nSource: ${logPath} (${scope}); ${new Date(Math.min(...rows.map((row) => row.firstAt))).toISOString()} → ${new Date(Math.max(...rows.map((row) => row.lastAt))).toISOString()}.`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = main(process.argv.slice(2));
}
