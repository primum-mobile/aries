#!/usr/bin/env node
// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Gesture rehearsal: plays a module's
// fixed gesture script in the running native app (make run) and prints its
// frame baseline from the speed log. Nothing to do by hand except having the
// module open and its window visible.
//
//   make frame-rehearsal                      (the astrolabe, every plate and sky)
//   node scripts/frame-rehearsal.mjs astrolabe --plates=stereo --sky=on
//   node scripts/frame-rehearsal.mjs resize   (a left sidebar drag, bottom pane as it is and toggled)
//
// 1. Reads the dev daemon's address and token (.tmp/tauri-daemon.json, written by make run).
// 2. Asks the daemon to broadcast the rehearsal; the module on screen plays it
//    (src/lib/graphics/rehearsal.ts) and reports each phase back.
// 3. Waits for the speed log to flush, then prints the module's frame table
//    for this run only and saves it under .tmp/perf/frame-rehearsal/.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { formatFrameBaseline, summarizeFrameBaseline } from "./frame-baseline-report.mjs";

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(scriptDir, "..");
const connectionPath = path.join(frontendDir, ".tmp/tauri-daemon.json");
const budgetsPath = path.join(frontendDir, "src/lib/chart/performance-budgets.json");
const outputDir = path.join(frontendDir, ".tmp/perf/frame-rehearsal");
const logPath = process.env.ARIES_SPEEDLOG_PATH ?? path.join(os.tmpdir(), "aries-speedlog.jsonl");

const MODULES = ["astrolabe", "resize"];
const ANSWER_TIMEOUT_MS = 5_000;
const RUN_TIMEOUT_MS = 10 * 60_000;
/** The speed log writes ten-second windows, held back while a gesture is open. */
const FLUSH_TIMEOUT_MS = 25_000;
const POLL_MS = 250;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export function parseArgs(argv) {
  const moduleName = argv.find((arg) => !arg.startsWith("--")) ?? "astrolabe";
  const list = (name) => {
    const arg = argv.find((item) => item.startsWith(`--${name}=`));
    return arg ? arg.slice(name.length + 3).split(",").map((item) => item.trim()).filter(Boolean) : undefined;
  };
  const plan = {};
  const plates = list("plates");
  const sky = list("sky");
  if (plates) plan.plates = plates;
  if (sky) plan.sky = sky;
  return { moduleName, plan };
}

function readConnection() {
  if (!existsSync(connectionPath)) return null;
  try {
    const connection = JSON.parse(readFileSync(connectionPath, "utf8"));
    process.kill(connection.parentPid, 0);
    return connection;
  } catch {
    return null;
  }
}

async function daemon(connection, method, route, body) {
  const response = await fetch(`${connection.url}${route}`, {
    method,
    headers: { "X-Aries-Token": connection.token, ...(body ? { "Content-Type": "application/json" } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (!response.ok) throw new Error(`${method} ${route}: ${response.status} ${await response.text()}`);
  return response.json();
}

function readLog() {
  return [`${logPath}.1`, logPath].flatMap((file) => {
    if (!existsSync(file)) return [];
    return readFileSync(file, "utf8").split(/\r?\n/).filter(Boolean).flatMap((line) => {
      try {
        return [JSON.parse(line)];
      } catch {
        return [];
      }
    });
  });
}

function lastSummaryAt(rows) {
  return rows.filter((row) => row?.event?.name === "speedlog-summary")
    .reduce((latest, row) => Math.max(latest, Number(row.recordedAtUnixMs) || 0), 0);
}

async function main(argv) {
  const { moduleName, plan } = parseArgs(argv);
  if (!MODULES.includes(moduleName)) {
    console.error(`No rehearsal for "${moduleName}". Modules: ${MODULES.join(", ")}.`);
    return 2;
  }
  const connection = readConnection();
  if (!connection) {
    console.error("The development app is not running. Start it with make run, open the module, then rerun.");
    return 1;
  }

  const runId = randomUUID().replaceAll("-", "").slice(0, 16);
  const startedAt = Date.now();
  await daemon(connection, "POST", "/api/dev/frame-rehearsal", { module: moduleName, runId, plan });
  console.log(`Rehearsing the ${moduleName}. Keep the app window visible and leave the mouse still.`);

  let status = { state: "sent" };
  let printed = 0;
  let doneAt = 0;
  while (true) {
    await sleep(POLL_MS);
    status = await daemon(connection, "GET", `/api/dev/frame-rehearsal/${runId}`);
    const phases = Array.isArray(status.phases) ? status.phases : [];
    for (; printed < phases.length; printed += 1) console.log(`  ${phases[printed]}`);
    if (status.state === "sent" && Date.now() - startedAt > ANSWER_TIMEOUT_MS) {
      console.error(`No ${moduleName} answered. In the make run app, open the ${moduleName} and keep its window visible, then rerun.`);
      return 1;
    }
    if (status.state === "failed") {
      console.error(`The rehearsal failed: ${status.detail ?? "no detail"}.`);
      return 1;
    }
    if (status.state === "done") {
      doneAt = Date.now();
      break;
    }
    if (Date.now() - startedAt > RUN_TIMEOUT_MS) {
      console.error("The rehearsal did not finish in time.");
      return 1;
    }
  }

  console.log("Waiting for the speed log…");
  while (lastSummaryAt(readLog()) < doneAt && Date.now() - doneAt < FLUSH_TIMEOUT_MS) await sleep(POLL_MS * 2);

  const rows = summarizeFrameBaseline(readLog(), { sinceUnixMs: startedAt }).filter((row) => row.module === moduleName);
  if (rows.length === 0) {
    console.error(`The speed log (${logPath}) has no ${moduleName} frames for this run. Is make run a development build?`);
    return 1;
  }
  const budgets = JSON.parse(readFileSync(budgetsPath, "utf8"));
  const table = formatFrameBaseline(rows, budgets);
  console.log(`\n${table}`);

  mkdirSync(outputDir, { recursive: true });
  const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, "-");
  const base = path.join(outputDir, `${moduleName}-${stamp}`);
  writeFileSync(`${base}.md`, `${table}\n`);
  writeFileSync(`${base}.json`, `${JSON.stringify({ module: moduleName, plan, startedAt, doneAt, rows }, null, 2)}\n`);
  console.log(`\nSaved ${path.relative(process.cwd(), `${base}.md`)} and .json.`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  }, (error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
