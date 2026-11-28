// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "src-tauri/target/**",
    "src-tauri/gen/**",
    "next-env.d.ts",
    // Gitignored scratch/debug output, never shipped.
    ".tmp/**",
    // Gitignored browser-build output (`make web`).
    ".next-wasm/**",
  ]),
  // CommonJS scripts load modules with require by definition.
  {
    files: ["**/*.cjs"],
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // The shared graphics engine and CanvasDraw own the rendering contexts.
  {
    files: [
      // The astrolabe uses its own Canvas 2D renderer.
      "src/components/workshell/graph-ephemeris-*.tsx",
      "src/components/workshell/ephemeris-*.tsx",
      "src/lib/chart/ephemeris-*.ts",
    ],
    rules: {
      "no-restricted-syntax": ["error", {
        selector: "CallExpression[callee.property.name='getContext'][arguments.0.value=/^(2d|webgl|webgl2)$/]",
        message: "Use the shared graphics engine for drawing. "
          + "GPU geometry through a GlSurface (lib/graphics/gl/surface.ts) and its layers, "
          + "text and small marks through CanvasDraw, pictures through lib/graphics/pixels.ts.",
      }],
    },
  },
]);

export default eslintConfig;
