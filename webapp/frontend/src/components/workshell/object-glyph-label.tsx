// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { LIST_BUTTON_PROPS } from "@/lib/list-tokens";

/** The small point glyph Settings shows before a point's name (rows and
 * drawers): a Morinus glyph in a fixed icon-wide cell, muted ink. */
export function Glyph({ ch, font = "morinus" }: { ch: string; font?: "morinus" | "text" }) {
  return (
    <span aria-hidden="true" className={`${font === "morinus" ? "font-symbols" : ""} inline-block w-[var(--aries-control-icon-size-default)] text-center text-[length:var(--aries-font-size-reading)] text-foreground/70`}>
      {ch}
    </span>
  );
}

/** A name with its glyph before it. A point without a glyph (an angle, a
 * text-only lot) keeps an empty cell of the same width so names stay aligned. */
export function ObjectLabel({ glyph, children, font }: { glyph?: string | null; children: React.ReactNode; font?: "morinus" | "text" }) {
  return (
    <span className="flex items-center gap-[var(--aries-control-gap)]">
      <Glyph ch={glyph ?? ""} font={font} />
      {children}
    </span>
  );
}

export type GlyphChoice = Readonly<{ value: string | number | boolean; label?: string; glyph?: string }>;

/** A list control choosing one point: the pane's command button opening the
 * menu rows the lane menus show (glyph, then name). */
export function GlyphChoiceDropdown({
  id,
  value,
  choices,
  disabled,
  surface,
  onChange,
}: {
  id?: string;
  value: string;
  choices: readonly GlyphChoice[];
  disabled?: boolean;
  surface?: boolean;
  onChange: (value: string) => void;
}) {
  const selected = choices.find((choice) => String(choice.value) === value);
  const name = (choice: GlyphChoice) => choice.label ?? String(choice.value);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={<Button {...LIST_BUTTON_PROPS.command} id={id} disabled={disabled} className={surface ? "min-w-0 shrink bg-[color:var(--aries-surface)]" : "min-w-0 shrink"} />}
      >
        <ObjectLabel glyph={selected?.glyph}>
          <span className="truncate">{selected ? name(selected) : value}</span>
        </ObjectLabel>
        <ChevronDown aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-44">
        <DropdownMenuRadioGroup value={value} onValueChange={(next) => onChange(String(next))}>
          {choices.map((choice) => (
            <DropdownMenuRadioItem key={String(choice.value)} value={String(choice.value)}>
              <ObjectLabel glyph={choice.glyph}>{name(choice)}</ObjectLabel>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
