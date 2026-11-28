// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Left padding of a tree row at `depth`; same formula as app-sidebar.tsx `sidebarRowPaddingLeft`. */
export function sidebarRowPaddingLeft(depth: number): string {
  const safeDepth = Math.max(0, Math.floor(depth));
  if (safeDepth === 0) return "var(--morinus-row-pad-x)";
  return `calc(var(--morinus-row-pad-x)${" + var(--aries-sidebar-tree-indent)".repeat(safeDepth)})`;
}
