// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import type { ChartStyleSyncStatus } from "../../stores/chart-style-editor-store";

export function canPersistStyleDraft(status: ChartStyleSyncStatus, revision: number | null) {
  return revision != null && status !== "connecting" && status !== "saving";
}
