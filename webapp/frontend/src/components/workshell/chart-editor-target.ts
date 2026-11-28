// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { EditorSession } from "@/lib/daemon/client";
import type { TFunc } from "@/lib/i18n/i18n";

/** The editor's target: a document and the daemon's editor session for it (or
 * the error fetching it). Null opens New chart. */
export type EditTarget = {
  documentId: string;
  intent?: "new-event";
  /** Localized tab name of the session's document, for the cursor title. */
  label?: string;
  session?: EditorSession;
  error?: string;
};

/** The editor title, shared by the dialog header and the native window. */
export function editorTitle(target: EditTarget | null | undefined, t: TFunc): string {
  if (!target) return t("editor.titleNew");
  if (target.intent === "new-event") return t("chartEvents.save");
  if (target.session?.lane === "cursor" && target.label) {
    return t("editor.titleCursorChart", { chart: target.label });
  }
  return t("editor.titleEdit");
}
