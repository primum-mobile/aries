// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { ArabicPartMeta } from "./daemon/client";

// Display-only ordering and filtering for the Lots settings list. The daemon
// list order (part.index) stays the truth; sorting never reorders it.
export type ArabicPartSortKey = "active" | "name" | "formula";
export type ArabicPartSortState = { key: ArabicPartSortKey; ascending: boolean } | null;

function fold(text: string): string {
  return text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
}

/** Matches every query word against the lot's name or formula. */
export function filterArabicParts(parts: readonly ArabicPartMeta[], query: string): ArabicPartMeta[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...parts];
  return parts.filter((part) => {
    const text = fold(`${part.name} ${part.formula} ${part.nightFormula ?? ""} ${part.femaleFormula ?? ""}`);
    return words.every((word) => text.includes(word));
  });
}

export function sortArabicParts(parts: readonly ArabicPartMeta[], sort: ArabicPartSortState): ArabicPartMeta[] {
  if (!sort) return [...parts];
  const value = (part: ArabicPartMeta): string | number =>
    sort.key === "active" ? (part.active ? 0 : 1) : sort.key === "formula" ? part.formula : part.name;
  return [...parts].sort((a, b) => {
    const left = value(a);
    const right = value(b);
    const cmp = typeof left === "number" && typeof right === "number"
      ? left - right
      : String(left).localeCompare(String(right), undefined, { numeric: true, sensitivity: "base" });
    if (cmp !== 0) return sort.ascending ? cmp : -cmp;
    return a.index - b.index;
  });
}
