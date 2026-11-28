// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The astrolabe's gesture rehearsal (`make frame-rehearsal`,
// lib/graphics/rehearsal.ts): one fixed script, the same every run, so its
// frame record is a baseline. For each plate and sky it zooms 1× → 12× → 1×
// with the wheel, pans at 4× and 12×, and turns the rete at 1×, 4× and 12×.
// The view it found (plate, sky, zoom, arc) is put back at the end.

import type { AstrolabeViewProjection } from "@/lib/daemon/client";
import {
  arcPath,
  drag,
  settle,
  wheel,
  type FrameRehearsalScript,
  type LocalPoint,
} from "@/lib/graphics/rehearsal";
import { usesAppleShortcuts } from "@/lib/shortcut-display";
import { ASTROLABE_ZOOM_MAX, hitAstrolabeRete, type AstrolabeReteSurface } from "./astrolabe-canvas";

/** What the script needs from the live view: the elements it sends input to,
 * the latest painted state, and the view's own commands (no private state). */
export type AstrolabeRehearsalHost = {
  wrap: HTMLElement;
  canvas: HTMLCanvasElement;
  zoomK(): number;
  reteSurface(): AstrolabeReteSurface;
  /** The latest view change is painted and no daemon answer is pending. */
  settled(): boolean;
  setProjection(projection: AstrolabeViewProjection): void;
  setAtmospheric(on: boolean): void;
  /** The rete's directed arc (degrees). */
  arc(): number;
  /** Zoom about `at` (the pane centre by default), outside any gesture. */
  zoomTo(k: number, at?: LocalPoint): void;
  /** Remember the current view; the returned function puts it back. */
  save(): () => void;
};

const PLATES: Record<string, AstrolabeViewProjection> = {
  stereo: "stereographic",
  polar: "polarEquidistant",
  miller: "miller",
};
/** CSS px of wheel per frame: 1× → 12× in about 90 frames (WHEEL_ZOOM_RATE 0.01). */
const WHEEL_STEP_PX = 2.8;
const PAN_STEPS = 120;
const PAN_ZOOMS = [4, 12] as const;
const RETE_ZOOMS = [1, 4, 12] as const;
/** Each third of the rete turn: 60 frames, at most 60° and at most this many px of travel. */
const RETE_STEPS = 60;
const RETE_TRAVEL_PX = 600;
const RETE_MIN_RADIUS_PX = 60;

function listPlan(value: unknown, allowed: readonly string[]): string[] {
  const items = Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  const picked = items.filter((item) => allowed.includes(item));
  return picked.length > 0 ? picked : [...allowed];
}

function paneCentre(wrap: HTMLElement): LocalPoint {
  const rect = wrap.getBoundingClientRect();
  return [rect.width / 2, rect.height / 2];
}

/** The on-screen rete point farthest from the pole, inside the pane's inner 84%. */
export function reteGrip(surface: AstrolabeReteSurface, width: number, height: number): LocalPoint | null {
  const [cx, cy] = surface.center;
  let best: LocalPoint | null = null;
  let bestR = RETE_MIN_RADIUS_PX;
  for (let y = height * 0.08; y <= height * 0.92; y += 12) {
    for (let x = width * 0.08; x <= width * 0.92; x += 12) {
      const r = Math.hypot(x - cx, y - cy);
      if (r >= bestR && hitAstrolabeRete(surface, x, y)) {
        best = [x, y];
        bestR = r;
      }
    }
  }
  return best;
}

/** Forward, back past the start, and forward again: whichever way the arc may
 * move from where it is (it stops at 0), two thirds of the drag turn it. */
export function retePath(
  surface: AstrolabeReteSurface,
  grip: LocalPoint,
  viewport?: { width: number; height: number },
): LocalPoint[] {
  const { retePoint, screenPoint } = surface;
  const center: LocalPoint = retePoint ? [0, 0] : surface.center;
  const [x, y] = retePoint ? retePoint(...grip) : grip;
  const radius = Math.hypot(x - center[0], y - center[1]);
  const start = Math.atan2(y - center[1], x - center[0]);
  const path = (sweep: number) => [
    ...arcPath(center, radius, start, sweep, RETE_STEPS),
    ...arcPath(center, radius, start + sweep, -2 * sweep, RETE_STEPS * 2).slice(1),
    ...arcPath(center, radius, start - sweep, sweep, RETE_STEPS).slice(1),
  ];
  if (!screenPoint) return path(Math.min(Math.PI / 3, RETE_TRAVEL_PX / radius));
  if (!Number.isFinite(radius) || radius <= 0) return [];
  // The projected arc can leave the pane or jump across the azimuth seam.
  // Reduce the turn until consecutive screen points form one local gesture.
  for (let sweep = Math.PI / 3; sweep >= Math.PI / 180; sweep /= 2) {
    const projected = path(sweep).map(([px, py]) => screenPoint(px, py));
    const stepLimit = RETE_TRAVEL_PX / RETE_STEPS;
    const fits = projected.every(([px, py], i) => {
      const [previousX, previousY] = projected[i - 1] ?? grip;
      return Math.hypot(px - previousX, py - previousY) <= stepLimit
        && (!viewport || (px >= 0 && px <= viewport.width && py >= 0 && py <= viewport.height));
    });
    if (fits) return projected;
  }
  return [];
}

export function astrolabeRehearsal(host: AstrolabeRehearsalHost): FrameRehearsalScript {
  return async (plan, phase, signal) => {
    const plates = listPlan(plan.plates, Object.keys(PLATES));
    const skies = listPlan(plan.sky, ["on", "off"]);
    const ready = () => host.settled();
    const panKey = usesAppleShortcuts() ? { metaKey: true } : { ctrlKey: true };
    const restore = host.save();
    try {
      for (const plate of plates) {
        for (const sky of skies) {
          const label = `${plate} ${sky === "on" ? "atm" : "flat"}`;
          phase(`${label}: prepare`);
          host.setProjection(PLATES[plate]);
          host.setAtmospheric(sky === "on");
          await settle(ready, signal);
          host.zoomTo(1);
          await settle(ready, signal);

          phase(`${label}: zoom`);
          const centre = paneCentre(host.wrap);
          await wheel(host.wrap, centre, -WHEEL_STEP_PX, () => host.zoomK() < ASTROLABE_ZOOM_MAX, signal);
          await settle(ready, signal);
          await wheel(host.wrap, centre, WHEEL_STEP_PX, () => host.zoomK() > 1, signal);
          await settle(ready, signal);

          for (const k of PAN_ZOOMS) {
            phase(`${label}: pan ${k}×`);
            host.zoomTo(k);
            await settle(ready, signal);
            const [w, h] = paneCentre(host.wrap).map((half) => half * 2);
            const loop = arcPath(paneCentre(host.wrap), Math.min(w, h) * 0.12, 0, Math.PI * 2, PAN_STEPS);
            await drag(host.canvas, loop, signal, panKey);
            await settle(ready, signal);
          }

          // Deeper zooms close in on a rete point found at 1×, so the rete stays on screen.
          let focus: LocalPoint | undefined;
          for (const k of RETE_ZOOMS) {
            host.zoomTo(k, focus);
            await settle(ready, signal);
            const rect = host.canvas.getBoundingClientRect();
            const surface = host.reteSurface();
            const grip = reteGrip(surface, rect.width, rect.height);
            if (!grip) {
              phase(`${label}: rete ${k}× skipped, no rete on screen`);
              continue;
            }
            focus ??= grip;
            const before = host.arc();
            let turned = 0;
            const path = retePath(surface, grip, rect);
            if (path.length === 0) {
              phase(`${label}: rete ${k}× skipped, projected turn leaves the viewport`);
              continue;
            }
            await drag(host.canvas, path, signal, {}, () => {
              turned = Math.max(turned, Math.abs(host.arc() - before));
            });
            await settle(ready, signal);
            phase(turned > 0
              ? `${label}: rete ${k}× turned up to ${turned.toFixed(1)}°`
              : `${label}: rete ${k}× did not turn (grip ${grip.map(Math.round).join(", ")}, pole ${surface.center.map(Math.round).join(", ")})`);
          }
        }
      }
    } finally {
      phase("restoring the view");
      restore();
    }
  };
}
