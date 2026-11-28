// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from "@/components/ui/dialog";
import { useT } from "@/lib/i18n/i18n";

/** The remove confirmation for saved events (one by name, or a count), Cancel
 * focused first. Shared by the Events list and the Graphic Ephemeris flags;
 * the caller owns the write and its error. */
export function ChartEventRemoveDialog({ targets, pending, error, onCancel, onConfirm, finalFocus }: {
  /** The events to remove; null = closed. */
  targets: readonly { name: string }[] | null;
  pending: boolean;
  /** An i18n key. */
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
  finalFocus?: React.ComponentProps<typeof DialogContent>["finalFocus"];
}) {
  const t = useT();
  const cancelRef = React.useRef<HTMLButtonElement>(null);
  const many = targets != null && targets.length > 1;
  return (
    <Dialog open={Boolean(targets)} onOpenChange={(open) => { if (!open && !pending) onCancel(); }}>
      <DialogContent size="sm" showCloseButton={false} initialFocus={cancelRef} finalFocus={finalFocus}>
        <DialogHeader>
          <DialogTitle>{targets && many
            ? t("chartEvents.deleteManyConfirm", { count: targets.length })
            : t("chartEvents.deleteConfirm", { name: targets?.[0]?.name ?? "" })}</DialogTitle>
          <DialogDescription>{t(many ? "chartEvents.deleteManyDescription" : "chartEvents.deleteDescription")}</DialogDescription>
        </DialogHeader>
        {error ? <div role="alert" className="text-destructive">{t(error)}</div> : null}
        <DialogFooter>
          <Button ref={cancelRef} variant="outline" disabled={pending} onClick={onCancel}>{t("chartEvents.cancel")}</Button>
          <Button variant="destructive" disabled={pending} onClick={onConfirm}>{t("calendar.delete")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
