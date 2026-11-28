// SPDX-FileCopyrightText: Morinus contributors
// SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
// SPDX-License-Identifier: GPL-3.0-or-later
// Modified for Aries in 2026 by Max Lange.

"use client";

import * as React from "react";

// ---------------------------------------------------------------------------
// Dense form primitives for the chart editor: hairline groups, compact labels,
// flat zones, tabular-nums numbers.
// ---------------------------------------------------------------------------

export function fieldCls(extra = ""): string {
  return (
    "min-w-0 h-[var(--aries-control-height-small)] rounded-[var(--aries-radius-ui-control-compact)] border border-border/60 bg-transparent px-[var(--aries-control-padding-x-compact)] text-[length:var(--aries-font-size-base)] " +
    "outline-none transition-colors placeholder:text-foreground/35 " +
    "focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring/40 " +
    "disabled:opacity-40 " +
    extra
  );
}

export function Group({
  title,
  children,
  className = "",
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section aria-label={title} className={"flex min-w-0 flex-col gap-[var(--aries-form-group-gap)] " + className}>
      {children}
    </section>
  );
}

export function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center gap-[var(--aries-form-row-gap)]">
      <FieldLabel className="w-[var(--aries-form-label-width)] shrink-0">{label}</FieldLabel>
      <div className="flex min-w-0 flex-1 items-center gap-[var(--aries-form-field-gap)]">{children}</div>
    </div>
  );
}

export function FieldLabel({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <span className={"text-[length:var(--aries-font-size-small)] text-foreground/55 " + className}>{children}</span>
  );
}

export function NumField({
  label,
  value,
  maxLength,
  widthDigits = maxLength,
  onChange,
  disabled,
  hideLabel = false,
}: {
  label: string;
  value: string;
  maxLength: number;
  widthDigits?: number;
  hideLabel?: boolean;
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex min-w-0 flex-col gap-[var(--aries-control-gap-compact)]">
      <span className={hideLabel ? "sr-only" : "text-[length:var(--aries-font-size-section)] text-foreground/45"}>{label}</span>
      <input
        data-aries-control-appearance="local"
        inputMode="numeric"
        value={value}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value.replace(/[^\d]/g, ""))}
        style={{ maxWidth: `calc(${widthDigits}ch + var(--aries-control-padding-x-compact) + var(--aries-control-padding-x-compact) + 2px)` }}
        className={fieldCls("w-full tabular-nums")}
      />
    </label>
  );
}

export function Checkbox({
  checked,
  onChange,
  label,
  disabled,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
  disabled?: boolean;
}) {
  return (
    <label
      className={
        "flex w-fit items-center gap-[var(--aries-form-field-gap)] text-[length:var(--aries-font-size-base)] " +
        (disabled ? "opacity-40" : "cursor-pointer")
      }
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(e) => onChange(e.target.checked)}
        className="size-[var(--aries-control-icon-size)] accent-primary"
      />
      {label}
    </label>
  );
}

export function RadioPair({
  value,
  options,
  onChange,
  inline,
  disabled,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  inline?: boolean;
  disabled?: boolean;
}) {
  return (
    <div className={inline ? "flex min-h-[var(--aries-control-height-small)] items-center gap-[var(--aries-form-field-gap)]" : "flex flex-col gap-[var(--aries-control-gap-compact)]"}>
      {options.map((opt) => (
        <label key={opt.value} className={"flex items-center gap-[var(--aries-control-gap)] text-[length:var(--aries-font-size-base)] " + (disabled ? "opacity-40" : "cursor-pointer")}>
          <input
            type="radio"
            checked={value === opt.value}
            disabled={disabled}
            onChange={() => onChange(opt.value)}
            className="size-[var(--aries-control-icon-size)] accent-primary"
          />
          {opt.label}
        </label>
      ))}
    </div>
  );
}

export function Select({
  value,
  options,
  onChange,
  disabled,
  className = "",
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <select
      data-aries-control-appearance="local"
      value={value}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      className={fieldCls("cursor-pointer pr-1 " + className)}
    >
      {options.map((opt) => (
        <option key={opt.value} value={opt.value}>
          {opt.label}
        </option>
      ))}
    </select>
  );
}

export function LabeledSelect({
  label,
  ...rest
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  disabled?: boolean;
}) {
  return (
    <label className="flex flex-col gap-[var(--aries-control-gap-compact)]">
      <span className="text-[length:var(--aries-font-size-section)] text-foreground/45">{label}</span>
      <Select {...rest} className="w-full" />
    </label>
  );
}
