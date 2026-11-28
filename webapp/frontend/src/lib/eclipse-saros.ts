// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The Eclipse list's "Show Saros series" identity and binding: one binding
// (saros_kind, saros_series, saros_member, saros_event_jd on the radix's
// eclipses table, tables_service) that the list's row menu writes, and that
// other surfaces (the Graphic Ephemeris eclipse menu) hand to the list's pane
// to write the same way (components/workshell/eclipse-saros-actions).

/** An eclipse's Saros identity, as its Eclipse list row names it. */
export type EclipseSarosSelection = {
  kind: "solar" | "lunar";
  series: number;
  member: number;
  /** The engine eclipse's moment (the list row's eventJd). */
  eventJd: number;
};

/** A Saros series handed to the Eclipse list pane; `seq` makes each request one-shot. */
export type EclipseSarosRequest = EclipseSarosSelection & { seq: number };

/** The list's table binding for a Saros series, on top of its ordinary range. */
export function eclipseSarosBinding(
  rangeBinding: Record<string, unknown>,
  selection: EclipseSarosSelection,
): Record<string, unknown> {
  return {
    ...rangeBinding,
    saros_kind: selection.kind,
    saros_series: selection.series,
    saros_member: selection.member,
    saros_event_jd: selection.eventJd,
  };
}

/** The Saros identity of a daemon eclipse lunation (the plate's eclipse marks), else null. */
export function eclipseSarosSelectionOf(lunation: {
  eclipse?: "solar" | "lunar";
  sarosSeries?: number;
  sarosMember?: number;
  eclipseJd?: number;
} | null | undefined): EclipseSarosSelection | null {
  if (!lunation?.eclipse || lunation.sarosSeries == null || lunation.sarosMember == null || lunation.eclipseJd == null) {
    return null;
  }
  return { kind: lunation.eclipse, series: lunation.sarosSeries, member: lunation.sarosMember, eventJd: lunation.eclipseJd };
}

let lastRequestSeq = 0;
let lastAppliedSeq = 0;

/** A new one-shot request for `selection`. */
export function eclipseSarosRequest(selection: EclipseSarosSelection): EclipseSarosRequest {
  lastRequestSeq += 1;
  return { ...selection, seq: lastRequestSeq };
}

/** True once per request: a remounted pane never re-applies an old one. */
export function takeEclipseSarosRequest(request: EclipseSarosRequest | null | undefined): request is EclipseSarosRequest {
  if (!request || request.seq <= lastAppliedSeq) return false;
  lastAppliedSeq = request.seq;
  return true;
}
