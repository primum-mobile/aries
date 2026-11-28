// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
//
// Dev-only guard started by tauri-dev-up.sh. Turbopack's watcher sometimes misses
// a save of a global stylesheet and keeps serving the old compiled chunk. This
// watches the stylesheets the root layout imports (by content hash), checks that
// the served CSS changed after a source change, and nudges the watcher when it
// did not. An identical-bytes rewrite or `touch` does NOT make Turbopack
// recompile (verified), so the nudge is a content change that is undone at once:
// append one newline (CSS-neutral), then restore the original bytes. The source
// is byte-identical afterwards and the guard keys on content hash, so it does not
// react to its own writes.

import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

export const RETRY_WAITS_MS = [3000, 5000, 8000];
export const SETTLE_MS = 1500;
export const POLL_MS = 1000;

export const sha = (data) => createHash("sha256").update(data).digest("hex");

export function stylesheetsFromLayout(layoutSource, layoutDir) {
  const found = [];
  for (const match of layoutSource.matchAll(/^\s*import\s+["'](\.[^"']+\.css)["']/gm)) {
    found.push(path.resolve(layoutDir, match[1]));
  }
  return found;
}

export function cssChunkUrls(html) {
  return [...new Set([...html.matchAll(/\/_next\/static\/chunks\/[^"'\s\\]+\.css/g)].map((m) => m[0]))].sort();
}

// What to do after checking the served CSS for a changed source.
// served: fingerprint now; baseline: fingerprint before the change.
export function nextStep({ served, baseline, attempts, maxAttempts = RETRY_WAITS_MS.length }) {
  if (served !== null && served !== baseline) return "updated";
  if (served === null) return "unreachable";
  return attempts < maxAttempts ? "retrigger" : "give-up";
}

async function fetchText(base, route) {
  const response = await fetch(base + route, { signal: AbortSignal.timeout(4000) });
  if (!response.ok) throw new Error(`${route} ${response.status}`);
  return response.text();
}

// Hash of every served CSS chunk of the root page, or null if the dev server is down.
export async function servedFingerprint(base) {
  try {
    const urls = cssChunkUrls(await fetchText(base, "/"));
    if (!urls.length) return null;
    const bodies = await Promise.all(urls.map((u) => fetchText(base, u)));
    return sha(urls.join("\n") + "\0" + bodies.join("\0"));
  } catch {
    return null;
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  const appDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
  const port = process.env.PORT || "3000";
  const base = `http://127.0.0.1:${port}`;
  const logFile = path.join(appDir, ".tmp", "css-guard.log");
  const errLog = path.join(appDir, ".tmp", "tauri-dev.err.log");
  const stackPidFile = path.join(appDir, ".tmp", "tauri-dev.pid");
  const stamp = () => new Date().toTimeString().slice(0, 8);
  const log = (line, toStack = false) => {
    const text = `${stamp()} css-guard: ${line}\n`;
    try { appendFileSync(logFile, text); } catch { /* log is best effort */ }
    if (toStack) { try { appendFileSync(errLog, text); } catch { /* best effort */ } }
  };

  const layoutPath = path.join(appDir, "src", "app", "layout.tsx");
  const files = stylesheetsFromLayout(readFileSync(layoutPath, "utf8"), path.dirname(layoutPath));
  const state = new Map();
  const snapshot = (file) => {
    const st = statSync(file);
    return { mtimeMs: st.mtimeMs, size: st.size, hash: sha(readFileSync(file)) };
  };
  for (const file of files) state.set(file, snapshot(file));
  log(`watching ${files.map((f) => path.basename(f)).join(", ")} (pid ${process.pid})`);

  let lastServed = await servedFingerprint(base);
  let lastRefresh = Date.now();
  let missingStack = 0;

  // Rewrites the file with one extra newline and restores the original bytes. Aborts
  // (leaving the file alone) if someone else edited it in between.
  const nudge = async (file) => {
    const original = readFileSync(file);
    const originalHash = sha(original);
    if (state.get(file).hash !== originalHash) return false;
    const nudged = Buffer.concat([original, Buffer.from("\n")]);
    writeFileSync(file, nudged);
    await sleep(500);
    if (sha(readFileSync(file)) !== sha(nudged)) return false;
    writeFileSync(file, original);
    state.set(file, snapshot(file));
    return true;
  };

  const handleChange = async (file, baseline) => {
    const name = path.basename(file);
    log(`${name} changed`);
    await sleep(SETTLE_MS);
    let attempts = 0;
    for (;;) {
      let served = null;
      for (let i = 0; i < 4; i += 1) {
        served = await servedFingerprint(base);
        if (served !== null && served !== baseline) break;
        await sleep(750);
      }
      const step = nextStep({ served, baseline, attempts });
      if (step === "updated") {
        log(`served CSS updated${attempts ? ` after ${attempts} re-trigger${attempts > 1 ? "s" : ""}` : ""}`);
        return served;
      }
      if (step === "unreachable") {
        log("dev server not reachable; not checking this change");
        return null;
      }
      if (step === "give-up") {
        log(`served CSS unchanged after ${attempts} re-triggers for ${name}: the stylesheet is stale (or the edit compiles to identical CSS); if styles look old, restart make run`, true);
        return served;
      }
      await sleep(RETRY_WAITS_MS[attempts]);
      attempts += 1;
      let done;
      try { done = await nudge(file); } catch { done = false; }
      if (!done) {
        log(`${name} was edited during a re-trigger; leaving it alone`);
        return baseline;
      }
      log(`re-triggered ${name} (attempt ${attempts}/${RETRY_WAITS_MS.length})`);
    }
  };

  for (;;) {
    await sleep(POLL_MS);
    // Exit with the stack: the stack's pid file must exist and name a live process.
    let alive = false;
    try { process.kill(Number(readFileSync(stackPidFile, "utf8").trim()), 0); alive = true; } catch { /* gone */ }
    missingStack = alive ? 0 : missingStack + 1;
    if (missingStack > 15) { log("dev stack is gone; exiting"); return; }

    let changed = null;
    for (const file of files) {
      try {
        const st = statSync(file);
        const prev = state.get(file);
        if (st.mtimeMs === prev.mtimeMs && st.size === prev.size) continue;
        const next = snapshot(file);
        state.set(file, next);
        if (next.hash !== prev.hash) { changed = file; break; }
      } catch { /* mid-save; next poll */ }
    }
    if (changed) {
      const served = await handleChange(changed, lastServed);
      lastServed = served ?? (await servedFingerprint(base));
      lastRefresh = Date.now();
    } else if (Date.now() - lastRefresh > 3000) {
      const served = await servedFingerprint(base);
      if (served !== null) lastServed = served;
      lastRefresh = Date.now();
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((error) => {
    console.error(`css-guard: ${error?.stack || error}`);
    process.exit(1);
  });
}
