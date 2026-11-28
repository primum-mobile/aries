// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Graphic Ephemeris series identities: one block store per identity. The
// forward plate is one store for every view; the converse plate (each date
// shows the bodies mirrored across the radix, ephemeris_service
// _parse_converse) is one store per radix moment, keyed by the radix's
// natal-payload `birthJd` text the daemon appends to the data key. A converse
// series is a classified data change: its own blocks and cache key, never a
// display refresh of the forward blocks. A view keeps drawing the store it
// has until the one it wants covers the visible range
// (graph-ephemeris-view), so the plate never blanks on the switch.

import { EphemerisBlockStore, type EphemerisBlockFetchers, type EphemerisStoreOptions } from "./ephemeris-block-store";
import type { EphemerisBlock } from "./ephemeris-wire";

/** "" for the forward plate, else the converse radix moment's exact text. */
export type EphemerisSeriesVariant = string;

export const EPHEMERIS_FORWARD_VARIANT: EphemerisSeriesVariant = "";

/** The series a view draws: converse only with a radix moment to mirror across. */
export function ephemerisSeriesVariant(converse: boolean, birthJd: number | null | undefined): EphemerisSeriesVariant {
  return converse && birthJd != null && Number.isFinite(birthJd) ? String(birthJd) : EPHEMERIS_FORWARD_VARIANT;
}

/** The data key the daemon serves a variant's blocks under (data_key). */
export function ephemerisVariantDataKey(metaDataKey: string, variant: EphemerisSeriesVariant): string {
  return variant ? `${metaDataKey}|converse:${variant}` : metaDataKey;
}

/** The meta data key a variant's data key extends. */
export function ephemerisBaseDataKey(dataKey: string): string {
  const at = dataKey.indexOf("|converse:");
  return at < 0 ? dataKey : dataKey.slice(0, at);
}

/** Converse stores kept beyond the ones a view still reads. */
const MAX_IDLE_CONVERSE_STORES = 2;

export class EphemerisStoreRegistry {
  private readonly makeFetchers: (variant: EphemerisSeriesVariant) => EphemerisBlockFetchers;
  private readonly options: EphemerisStoreOptions;
  /** Least recently asked for first. */
  private readonly stores = new Map<EphemerisSeriesVariant, EphemerisBlockStore>();
  private readonly listeners = new Set<() => void>();
  private metaDataKey: string | null = null;

  constructor(makeFetchers: (variant: EphemerisSeriesVariant) => EphemerisBlockFetchers, options: EphemerisStoreOptions = {}) {
    this.makeFetchers = makeFetchers;
    this.options = options;
    this.store(EPHEMERIS_FORWARD_VARIANT);
  }

  get forward(): EphemerisBlockStore {
    return this.store(EPHEMERIS_FORWARD_VARIANT);
  }

  /** The store of one series identity (created on first ask). */
  store(variant: EphemerisSeriesVariant): EphemerisBlockStore {
    const existing = this.stores.get(variant);
    if (existing) {
      if (variant) {
        this.stores.delete(variant);
        this.stores.set(variant, existing);
      }
      return existing;
    }
    const store = new EphemerisBlockStore(this.makeFetchers(variant), this.options);
    if (this.metaDataKey) store.setDataKey(ephemerisVariantDataKey(this.metaDataKey, variant));
    store.subscribe(() => this.notify());
    this.stores.set(variant, store);
    this.evictIdle();
    return store;
  }

  /** The variant a store serves, or null for a store this registry dropped. */
  variantOf(store: EphemerisBlockStore): EphemerisSeriesVariant | null {
    for (const [variant, candidate] of this.stores) if (candidate === store) return variant;
    return null;
  }

  /** The meta's data key: every store re-keys to its own variant of it. */
  setMetaDataKey(dataKey: string): void {
    if (!dataKey) return;
    this.metaDataKey = dataKey;
    for (const [variant, store] of this.stores) store.setDataKey(ephemerisVariantDataKey(dataKey, variant));
  }

  /** Data landed in any store. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  /** A resident block under its data key, in whichever store holds it. */
  peekBlock(dataKey: string, monthIndex: number): EphemerisBlock | undefined {
    for (const store of this.stores.values()) {
      const block = store.peekBlock(dataKey, monthIndex);
      if (block) return block;
    }
    return undefined;
  }

  /** Whether any store holds a block (a warm open). */
  hasBlocks(): boolean {
    for (const store of this.stores.values()) if (store.stats().blocks > 0) return true;
    return false;
  }

  private notify(): void {
    for (const listener of [...this.listeners]) listener();
  }

  /** Drop the oldest converse stores no view declares a range on. */
  private evictIdle(): void {
    let idle = 0;
    for (const store of this.stores.values()) if (store !== this.stores.get(EPHEMERIS_FORWARD_VARIANT) && !store.hasInterest()) idle++;
    for (const [variant, store] of this.stores) {
      if (idle <= MAX_IDLE_CONVERSE_STORES) break;
      if (!variant || store.hasInterest()) continue;
      this.stores.delete(variant);
      idle--;
    }
  }
}
