// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
// Renderer modules import the app-wide glyph stack from `./symbol-font`. Tests
// that load those modules as `data:` URLs (which cannot resolve relative
// specifiers) substitute this module's URL with `withSymbolFont`.
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/lib/chart/symbol-font.ts', import.meta.url), 'utf8');
export const symbolFontModuleUrl = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
}).outputText).toString('base64')}`;

// The canvas text-spacing helper (Typography panel) has no imports of its own.
const typographySource = await readFile(new URL('../src/lib/chart/canvas-typography.ts', import.meta.url), 'utf8');
export const canvasTypographyModuleUrl = `data:text/javascript;base64,${Buffer.from(ts.transpileModule(typographySource, {
  compilerOptions: {module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022},
}).outputText).toString('base64')}`;

/** Points every symbol-font (and canvas-typography) import in transpiled
 * `javascript` at the shared modules. */
export function withSymbolFont(javascript) {
  return javascript
    .replaceAll('"./canvas-typography"', `"${canvasTypographyModuleUrl}"`)
    .replaceAll('"@/lib/chart/canvas-typography"', `"${canvasTypographyModuleUrl}"`)
    .replaceAll('"./symbol-font"', `"${symbolFontModuleUrl}"`)
    .replaceAll('"../chart/symbol-font"', `"${symbolFontModuleUrl}"`)
    .replaceAll('"@/lib/chart/symbol-font"', `"${symbolFontModuleUrl}"`);
}
