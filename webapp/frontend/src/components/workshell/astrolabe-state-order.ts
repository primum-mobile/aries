// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The order of the plates an Astrolabe view has accepted from the daemon
//. Pure bookkeeping, no DOM.
//
// Every plate the view takes from an answer is numbered when it is accepted,
// in answer order; a plate that only adds furniture to an accepted one (the
// epoch parts) shares its number. A paint never shows a plate numbered below
// the newest one painted, whatever path asks for it (a frame, a sky picture
// made, a prefetch's callback, a merge). A step back in time by the user is a
// newer answer with an earlier moment: it is numbered after, and painted.

export type AstrolabeStateOrder = {
  /** Number a plate accepted from the daemon (the next in answer order). */
  accept(plate: object): number;
  /** `next` is `from` with more furniture: same number, when `from` is the newest accepted. */
  inherit(next: object, from: object): boolean;
  /** Whether `plate` may be painted: accepted, and not older than the newest painted. */
  mayPaint(plate: object): boolean;
  /** `plate` was painted. */
  painted(plate: object): void;
  /** The newest accepted and painted numbers (tests). */
  state(): { accepted: number; painted: number };
};

export function createAstrolabeStateOrder(): AstrolabeStateOrder {
  const order = new WeakMap<object, number>();
  let accepted = 0;
  let painted = 0;
  return {
    accept(plate) {
      order.set(plate, ++accepted);
      return accepted;
    },
    inherit(next, from) {
      const at = order.get(from);
      if (at === undefined || at !== accepted) return false;
      order.set(next, at);
      return true;
    },
    mayPaint(plate) {
      const at = order.get(plate);
      return at !== undefined && at >= painted;
    },
    painted(plate) {
      const at = order.get(plate);
      if (at !== undefined && at > painted) painted = at;
    },
    state: () => ({ accepted, painted }),
  };
}
