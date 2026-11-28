// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { NextConfig } from "next";

const isolatedDistDir = process.env.ARIES_NEXT_DIST_DIR?.trim();
const isolatedTurbopackRoot = process.env.ARIES_TURBOPACK_ROOT?.trim();
// Browser (WASM) build served below a path such as https://aries.sh/webapp.
const basePath = process.env.ARIES_NEXT_BASE_PATH?.trim().replace(/\/$/, "");
// `make app` sets this only after its app-preflight ran `next typegen && tsc
// --noEmit` on this tree, so its packaging build skips the identical check.
// Every other `next build` (standalone, make package/tester/beta/web, CI)
// still type-checks.
const typecheckAlreadyPassed = process.env.ARIES_APP_PREFLIGHT_PASSED === "1";

const nextConfig: NextConfig = {
  output: "export",
  ...(basePath ? { basePath, assetPrefix: basePath } : {}),
  env: { NEXT_PUBLIC_ARIES_BASE_PATH: basePath ?? "" },
  ...(isolatedDistDir ? { distDir: isolatedDistDir } : {}),
  ...(isolatedTurbopackRoot ? { turbopack: { root: isolatedTurbopackRoot } } : {}),
  ...(typecheckAlreadyPassed ? { typescript: { ignoreBuildErrors: true } } : {}),
  // Dev-only: allow HMR/dev-resource requests when the app is opened via
  // 127.0.0.1 as well as localhost. Without this, loading the dev server over
  // 127.0.0.1 blocks the webpack-hmr socket, breaking Fast Refresh (which
  // manifests as a remount loop). No effect on the static export build.
  allowedDevOrigins: ["127.0.0.1", "localhost"],
};

export default nextConfig;
