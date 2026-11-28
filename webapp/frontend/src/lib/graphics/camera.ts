// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// The camera: world ↔ screen for one
// frame, the only thing a pan or zoom changes. Planar is an affine map per
// axis, screen = world * scale + translate, in CSS px; the astrolabe plates
// use one scale for both axes, the Graphic Ephemeris one per axis (world x is
// days). MapLibre owns the map's camera (external); nothing here models it.

export type PlanarCamera = Readonly<{
  /** CSS px per world unit along x and y. */
  sx: number;
  sy: number;
  /** CSS px of the world origin. */
  tx: number;
  ty: number;
  /** The viewport in CSS px and its device pixel ratio. */
  width: number;
  height: number;
  dpr: number;
}>;

/** A camera with one scale for both axes (similarity, no rotation). */
export function planarCamera(
  scale: number, tx: number, ty: number, width: number, height: number, dpr: number,
): PlanarCamera {
  return { sx: scale, sy: scale, tx, ty, width, height, dpr };
}
