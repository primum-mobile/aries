// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/**
 * Blue-noise threshold tile for the astrolabe pictures' soft grain
 * (astrolabe-city.ts): 64 x 64 bytes, row-major, one threshold per grain cell.
 *
 * Made once with a throwaway node script, not at runtime: void-and-cluster on a
 * 64 x 64 torus, placing 4096 dots one at a time at the emptiest free cell
 * (energy = sum of gaussians, sigma 1.9 cells, with wrap-around; a seeded
 * 1e-6 jitter breaks the exact ties of the empty torus). A cell's byte is
 * round((turn + 0.5) / 4096 * 255), clamped 0..255, `turn` the order in which
 * its dot was placed, so the 256 values are spread evenly over the tile.
 */
export const ASTROLABE_GRAIN_TILE_SIZE = 64;

const TILE_BASE64 =
  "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";

/** The tile's 4096 threshold bytes. */
export function astrolabeGrainTile(): Uint8Array {
  const binary = atob(TILE_BASE64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
