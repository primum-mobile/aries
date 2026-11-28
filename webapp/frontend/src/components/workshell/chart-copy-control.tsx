// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { Check, Copy } from "lucide-react";

import { useT } from "@/lib/i18n/i18n";
import { cn } from "@/lib/utils";

type ChartCopyControlProps = {
  enabled: boolean;
  onCopy?: () => void | Promise<boolean>;
  /** Accessible name; defaults to "Copy chart as PNG". */
  label?: string;
  children: React.ReactNode;
};

export function ChartCopyControl({
  enabled,
  onCopy,
  label,
  children,
}: ChartCopyControlProps) {
  const t = useT();
  const [phase, setPhase] = React.useState<"idle" | "confirmed" | "done">("idle");
  const timerRef = React.useRef<number | null>(null);
  const resetAfterRef = React.useRef(0);

  React.useEffect(() => () => {
    if (timerRef.current != null) {
      window.clearTimeout(timerRef.current);
    }
  }, []);

  if (!enabled || !onCopy) {
    return (
      <div
        data-tauri-drag-region
        data-aries-titlebar-title=""
        className="flex min-w-0 max-w-full items-center justify-center"
      >
        {children}
      </div>
    );
  }

  const handleCopy = () => {
    if (timerRef.current != null) window.clearTimeout(timerRef.current);
    setPhase("confirmed");
    resetAfterRef.current = window.performance.now() + 1350;
    timerRef.current = window.setTimeout(() => {
      timerRef.current = null;
      setPhase("done");
    }, 1100);
    queueMicrotask(() => {
      void onCopy();
    });
  };

  // Only the copy glyph is the button: the title text stays free for its own
  // gestures (double-click the date to retype it).
  return (
    <div
      data-tauri-drag-region
      data-aries-titlebar-title=""
      data-chart-copy-feedback={phase}
      className={cn(
        "group flex min-w-0 max-w-full items-center justify-center gap-[0.3em] text-[color:var(--aries-titlebar-text)]",
      )}
      onPointerEnter={() => {
        if (phase === "done" && window.performance.now() >= resetAfterRef.current) {
          setPhase("idle");
        }
      }}
    >
      {children}
      <button
        type="button"
        aria-label={label ?? t("nativeMenu.copyChartAsPng")}
        title={label ?? t("nativeMenu.copyChartAsPng")}
        onClick={handleCopy}
        className={cn(
          "flex h-[1lh] w-[1lh] shrink-0 items-center justify-center rounded-[0.3em] text-[color:var(--aries-titlebar-icon)] transition-[opacity,color] duration-[var(--aries-motion-shell-duration)] ease-[var(--aries-motion-shell-ease)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50",
          phase === "idle"
            ? "opacity-0 hover:text-[color:var(--aries-titlebar-icon-hover)] group-hover:opacity-100 focus-visible:opacity-100"
            : phase === "confirmed"
              ? "text-[color:var(--aries-titlebar-icon-hover)] opacity-100"
              : "opacity-0",
        )}
      >
        {phase === "idle" ? (
          <Copy className="size-[0.9em]" strokeWidth={1.5} />
        ) : (
          <Check className="size-[0.9em]" strokeWidth={1.5} />
        )}
      </button>
    </div>
  );
}
