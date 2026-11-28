// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

export type MillerLayout = Readonly<{ left: number; top: number; width: number; height: number }>;

export const MILLER_POLE = Math.asinh(Math.tan(0.8 * Math.PI / 2));
export const MILLER_ASPECT = 0.8 * Math.PI / MILLER_POLE;

/** Screen ordinates divided by the half-height, positive toward the zenith. */
export function millerVertical(altitude: number): number {
  return Math.asinh(Math.tan(0.8 * altitude)) / MILLER_POLE;
}

export function millerAltitude(vertical: number): number {
  return Math.atan(Math.sinh(vertical * MILLER_POLE)) / 0.8;
}

/** Coordinates in one complete panorama, in screen order (north seam, top first). */
export function millerRay(u: number, v: number): [number, number, number] {
  const azimuth = 2 * Math.PI * u;
  const altitude = millerAltitude(1 - 2 * v);
  const cosAltitude = Math.cos(altitude);
  return [Math.sin(azimuth) * cosAltitude, Math.cos(azimuth) * cosAltitude, Math.sin(altitude)];
}
