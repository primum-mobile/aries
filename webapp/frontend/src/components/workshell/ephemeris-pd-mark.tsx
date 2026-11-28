// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

// A primary direction mark on the Graphic Ephemeris: one row of the radix's
// Primary Directions list. Its hover flag shows the row as the list does
// (date, then MZ, Prom, DC, Sig, Arc); its menu holds the row's timed opens
// and the lane's Direction drawer (direction and significators).

import * as React from "react";
import {
  ContextMenuGroup,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import type { DirectionCellPart, EphemerisTimeLordContact, TimedChartAction } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { formatTableDegrees } from "@/lib/table/angle-precision";
import { semanticChartColor } from "@/lib/theme/semantic-color";
import {
  EPHEMERIS_PD_DIRECTIONS,
  EPHEMERIS_PD_DIRECTION_LABEL_KEYS,
  EPHEMERIS_PD_SIGNIFICATORS,
  EPHEMERIS_PD_SIGNIFICATORS_LABEL_KEYS,
  type EphemerisPdDirection,
  type EphemerisPdSignificators,
  type EphemerisViewSettings,
} from "@/stores/ephemeris-view-store";
import { EphemerisTimedOpens } from "./ephemeris-event-menu";
import { useTablePrecision } from "./table-precision-menu";

/** The PD lane's Direction drawer, shared by a PD mark and the
 * circumambulation lane: Direct / Converse / Both, then whose rows it draws
 * (Releaser only / All significators) behind a divider, then the caller's own
 * sections (the lane's Terms and Method), each behind its own divider.
 * Display choices only: the lane redraws the PD list's resident rows. */
export function EphemerisPdDirectionSub({ direction, significators, onDirection, onSignificators, children }: {
  direction: EphemerisPdDirection;
  significators: EphemerisPdSignificators;
  onDirection: (next: EphemerisPdDirection) => void;
  onSignificators: (next: EphemerisPdSignificators) => void;
  /** Further sections; each starts with its own ContextMenuSeparator. */
  children?: React.ReactNode;
}) {
  const t = useT();
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>{t("dirview.direction")}</ContextMenuSubTrigger>
      <ContextMenuSubContent className="min-w-44">
        <ContextMenuRadioGroup
          value={direction}
          onValueChange={(next) => {
            const choice = EPHEMERIS_PD_DIRECTIONS.find((d) => d === next);
            if (choice) onDirection(choice);
          }}
        >
          {EPHEMERIS_PD_DIRECTIONS.map((d) => (
            <ContextMenuRadioItem key={d} value={d}>{t(EPHEMERIS_PD_DIRECTION_LABEL_KEYS[d])}</ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
        <ContextMenuSeparator />
        <ContextMenuGroup>
          <ContextMenuLabel>{t("primdir.significators")}</ContextMenuLabel>
          <ContextMenuRadioGroup
            value={significators}
            onValueChange={(next) => {
              const choice = EPHEMERIS_PD_SIGNIFICATORS.find((d) => d === next);
              if (choice) onSignificators(choice);
            }}
          >
            {EPHEMERIS_PD_SIGNIFICATORS.map((d) => (
              <ContextMenuRadioItem key={d} value={d}>{t(EPHEMERIS_PD_SIGNIFICATORS_LABEL_KEYS[d])}</ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuGroup>
        {children}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** The menu on a right-clicked primary direction mark, in place of the plate
 * menu: the row's timed opens at its moment, then the lane's Direction drawer. */
export function EphemerisPdMarkMenuItems({ documentId, view, updateView, onTimed }: {
  documentId: string;
  view: EphemerisViewSettings;
  updateView: (documentId: string, patch: Partial<EphemerisViewSettings>) => void;
  onTimed: (action: TimedChartAction) => void;
}) {
  return <>
    <EphemerisTimedOpens onTimed={onTimed} />
    <ContextMenuSeparator />
    <EphemerisPdDirectionSub
      direction={view.pdDirection}
      significators={view.pdSignificators}
      onDirection={(pdDirection) => updateView(documentId, { pdDirection })}
      onSignificators={(pdSignificators) => updateView(documentId, { pdSignificators })}
    />
  </>;
}

function Parts({ parts }: { parts: readonly DirectionCellPart[] }) {
  return (
    <span className="inline-flex items-center gap-0.5">
      {parts.map((part, index) => (
        <span
          key={`${part.text}:${index}`}
          className={part.glyph ? "font-symbols" : undefined}
          style={{ color: semanticChartColor(part.colorRole, part.color) }}
        >
          {part.text}
        </span>
      ))}
    </span>
  );
}

/** The hovered mark's PD list row: its date; the direction read as one
 * aspect (promissor, aspect glyph, significator: the conjunction too), then
 * in the muted text role "Converse" on a converse row and "Mundane" on a
 * mundane row (direct and zodiacal say nothing); the arc under the list's
 * own Arc header, so it never reads as an orb. Empty values are omitted. */
export function EphemerisPdHoverFlag({ x, y, contact, colors }: {
  x: number;
  y: number;
  contact: EphemerisTimeLordContact;
  colors: Readonly<{ background: string; frame: string; texts: string }>;
}) {
  const t = useT();
  const precision = useTablePrecision();
  const pd = contact.pd;
  if (!pd) return null;
  const prom = pd.promPointParts ?? pd.promParts;
  const sig = pd.sigPointParts ?? pd.sigParts;
  return (
    <div
      className="pointer-events-none absolute z-10 border border-border bg-popover text-popover-foreground"
      style={{
        left: `calc(${x}px + var(--aries-ephem-hover-offset-x))`,
        top: `max(var(--aries-ephem-hover-edge-inset), calc(${y}px - var(--aries-ephem-hover-offset-y)))`,
        padding: "var(--aries-ephem-hover-pad-y) var(--aries-ephem-hover-pad-x)",
        fontSize: "var(--aries-ephem-hover-font-size)",
        borderRadius: "var(--aries-ephem-hover-radius)",
        boxShadow: "var(--aries-ephem-hover-shadow)",
        backgroundColor: colors.background,
        borderColor: colors.frame,
        color: colors.texts,
      }}
    >
      {pd.displayDate ? <div>{pd.displayDate}</div> : null}
      <div className="flex items-center whitespace-nowrap" style={{ gap: "var(--aries-ephem-hover-gap)" }}>
        {prom.length ? <Parts parts={prom} /> : pd.prom ? <span>{pd.prom}</span> : null}
        {pd.aspectPart ? <Parts parts={[pd.aspectPart]} /> : null}
        {sig.length ? <Parts parts={sig} /> : pd.sig ? <span>{pd.sig}</span> : null}
        {contact.direct === false ? <span className="text-muted-foreground">{t("dirview.converse")}</span> : null}
        {pd.mundane ? <span className="text-muted-foreground">{t("primdir.modeMundane")}</span> : null}
      </div>
      {Number.isFinite(pd.arc) ? (
        <div className="flex items-center whitespace-nowrap" style={{ gap: "var(--aries-ephem-hover-gap)" }}>
          <span>{t("dirview.arc")}</span>
          <span className="tabular-nums">{formatTableDegrees(pd.arc, precision)}</span>
        </div>
      ) : null}
    </div>
  );
}
