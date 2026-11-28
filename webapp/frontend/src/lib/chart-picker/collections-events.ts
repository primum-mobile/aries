// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

/** Daemon `library.collections.changed`: retained collection views refetch quietly. */
const listeners = new Set<() => void>();

export function notifyChartCollectionsChanged(): void {
  for (const listener of listeners) listener();
}

export function subscribeChartCollectionsChanged(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
