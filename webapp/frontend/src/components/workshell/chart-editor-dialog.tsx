// SPDX-FileCopyrightText: Morinus contributors
// SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
// SPDX-License-Identifier: GPL-3.0-or-later
// Modified for Aries in 2026 by Max Lange.

"use client";

import * as React from "react";

import { Dialog, FloatingDialogContent, NativeDialogContent } from "@/components/ui/dialog";
import { resolveShellHost } from "@/lib/shell-host";
import { ChartEditorWindowHost } from "./chart-editor-window-host";
import { EditorBody, EditorHost, type EditorHostContext } from "./chart-editor-form";
import { notifyEditorNotesChanged } from "@/lib/shell/chart-editor-window";
import { fetchEditorMeta, type EditorMeta } from "@/lib/daemon/client";
import { useLocale, useT } from "@/lib/i18n/i18n";
import { editorTitle, type EditTarget } from "./chart-editor-target";

export { editorTitle, type EditTarget } from "./chart-editor-target";

// ---------------------------------------------------------------------------
// Chart editor dialog.
//
// New chart: the form seeds from the daemon's editor-meta defaults and saves
// into a .jsonl collection (/api/editor/save), then the host opens the chart.
// Every other open carries the daemon's editor session (/api/editor/session):
// what the document's editor edits, the seed on the chart's own clock and the
// locked field groups. Apply goes back to /api/editor/apply.
// ---------------------------------------------------------------------------

export type ChartEditorProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Called after a successful save with the chart name + the collection file
   * it was written to, so the host can open it as a workspace radix. */
  onSaved: (chartName: string, collectionPath: string, recordIndex: number | null) => void | Promise<void>;
  /** Present → the daemon's editor session for a document. Absent → New chart. */
  editTarget?: EditTarget | null;
};

export function ChartEditorDialog(props: ChartEditorProps) {
  if (resolveShellHost().kind === "tauri") return <ChartEditorWindowHost {...props} />;
  return <ChartEditorSurface {...props} />;
}


export function ChartEditorSurface({ open, onOpenChange, onSaved, editTarget, nativeWindow = false, onReady,
  host = {notesChanged: notifyEditorNotesChanged},
}: ChartEditorProps & {nativeWindow?: boolean; onReady?: () => void; host?: EditorHostContext}) {
  const Content = nativeWindow ? NativeDialogContent : FloatingDialogContent;
  return (
    <EditorHost.Provider value={host}>
    <Dialog open={nativeWindow || open} onOpenChange={onOpenChange} modal={false} disablePointerDismissal>
      <Content size="lg" motion="none" data-aries-surface="popover" className="grid gap-0 overflow-hidden bg-[var(--aries-popover-background)] p-0 text-[color:var(--aries-popover-text)]">
        {open || nativeWindow ? (
          <EditorLoader
            onOpenChange={onOpenChange}
            onSaved={onSaved}
            editTarget={editTarget ?? null}
            onReady={onReady}
            nativeWindow={nativeWindow}
            active={open}
          />
        ) : null}
      </Content>
    </Dialog>
    </EditorHost.Provider>
  );
}

// Loads the daemon-owned editor meta (enum catalogs + defaults) before the form
// mounts, so enums and New chart seeds come from the daemon. An edit target
// already carries the daemon's editor session.
function EditorLoader({
  onOpenChange,
  onSaved,
  editTarget,
  onReady,
  nativeWindow,
  active,
}: {
  active: boolean;
  onReady?: () => void;
  nativeWindow?: boolean;
  onOpenChange: (open: boolean) => void;
  onSaved: (chartName: string, collectionPath: string, recordIndex: number | null) => void | Promise<void>;
  editTarget: EditTarget | null;
}) {
  const t = useT();
  const lang = useLocale();
  const {notesChanged} = React.useContext(EditorHost);
  const [meta, setMeta] = React.useState<EditorMeta | null>(null);
  const [metaErr, setMetaErr] = React.useState<string | null>(null);
  const session = editTarget?.session ?? null;

  // Enum labels are daemon vocabulary in the active language: refetch on a
  // language switch. The form state is seeded once, so only option labels change.
  React.useEffect(() => {
    const ctrl = new AbortController();
    fetchEditorMeta(ctrl.signal)
      .then(setMeta)
      .catch((err) => {
        if ((err as { name?: string }).name === "AbortError") return;
        setMetaErr(String((err as Error).message ?? err));
      });
    return () => ctrl.abort();
  }, [lang]);

  // Reading the session seed may have lifted a legacy record note.
  React.useEffect(() => {
    if (session) void notesChanged();
  }, [session, notesChanged]);

  const loadError = editTarget?.error ?? metaErr;
  React.useEffect(() => {
    if (active && (loadError || meta)) onReady?.();
  }, [active, loadError, meta, onReady]);

  if (loadError) {
    return (
      <div className="px-[var(--aries-pane-wide-inset)] py-[var(--aries-pane-state-padding)] text-[length:var(--aries-font-size-base)] text-destructive">
        {t("editor.loadError", { error: loadError })}
      </div>
    );
  }
  if (!meta || (editTarget && !session)) {
    return (
      <div className="px-[var(--aries-pane-wide-inset)] py-[var(--aries-pane-state-padding)] text-[length:var(--aries-font-size-base)] text-foreground/55">{t("editor.loading")}</div>
    );
  }
  return (
    <EditorBody
      nativeWindow={nativeWindow}
      active={active}
      meta={meta}
      session={session}
      title={editorTitle(editTarget, t)}
      onOpenChange={onOpenChange}
      onSaved={onSaved}
    />
  );
}
