// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";

import {
  ContextMenuCheckboxItem,
  ContextMenuGroup,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import {
  patchOptions,
  workspaceSetCircumambulationSignificator,
  workspaceUpdateTableBinding,
  type CircumambulationSignificatorItem,
  type EphemerisTimeLordMenu,
  type EphemerisTimeLordTechnique,
  type OptionsPatch,
} from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { EphemerisPdDirectionSub } from "./ephemeris-pd-mark";
import { ObjectLabel } from "./object-glyph-label";
import {
  EPHEMERIS_TIME_LORDS,
  EPHEMERIS_TIME_LORD_COLORS,
  EPHEMERIS_TIME_LORD_COLOR_LABEL_KEYS,
  EPHEMERIS_ZR_DEPTHS,
  EPHEMERIS_ZR_DEPTH_LABEL_KEYS,
  EPHEMERIS_TIME_LORD_DEPTH_MENU_KEYS,
  ephemerisTimeLordDepthChoices,
  ephemerisTimeLordDepthOf,
  ephemerisTimeLordDepthPatch,
  ephemerisTimeLordLaneIsBig,
  isEphemerisTimeLordDepthTechnique,
  type EphemerisTimeLordDepthTechnique,
  type EphemerisViewSettings,
} from "@/stores/ephemeris-view-store";

/** The zodiacal releasing period choice, as the list's releaser, sign and
 * shift controls send it (time-lord-table-view BindingControls): the releaser
 * and the Spirit shift are shared Time Lord options; the manual start sign is
 * the radix's own list binding. */
export function writeZodiacalReleasingBinding(
  menu: EphemerisTimeLordMenu,
  patch: Partial<Record<"releaser" | "start_sign" | "apply_spirit_shift", string | number | boolean>>,
): Promise<unknown> | undefined {
  if (!menu.bindingDocumentId) return undefined;
  const writes: Promise<unknown>[] = [];
  const shared: NonNullable<OptionsPatch["timeLords"]> = {};
  if (patch.releaser !== undefined) shared.zrReleaser = String(patch.releaser);
  if (patch.apply_spirit_shift !== undefined) shared.zrApplySpiritShift = Boolean(patch.apply_spirit_shift);
  if (Object.keys(shared).length > 0) writes.push(patchOptions({ timeLords: shared }));
  if (patch.start_sign !== undefined) {
    writes.push(workspaceUpdateTableBinding(
      menu.bindingDocumentId,
      { start_sign: Number(patch.start_sign) },
      "zodiacal_releasing",
    ));
  }
  return Promise.all(writes);
}

/** The Profections profected point: a shared Time Lord option the list's
 * Profect from control writes too. */
export function writeProfectFrom(menu: EphemerisTimeLordMenu, profectFrom: string): Promise<unknown> | undefined {
  if (!menu.bindingDocumentId) return undefined;
  return patchOptions({ timeLords: { profectionsProfectFrom: profectFrom } });
}

/** The circumambulation significator the list's drawer writes (null = Asc). */
export function writeCircumambulationSignificator(
  menu: EphemerisTimeLordMenu,
  item: CircumambulationSignificatorItem,
): Promise<unknown> | undefined {
  if (!menu.bindingDocumentId) return undefined;
  return workspaceSetCircumambulationSignificator(menu.bindingDocumentId, item.customSignificator ?? null);
}

/** The Profections list's Mode and zodiacal-projections options, exactly as
 * its pane writes them (time-lord-table-view, prof-mode). */
export function profectionsModePatch(zodiacal: boolean): OptionsPatch {
  return { profections: zodiacal ? { zodiacal: true, useZodProjs: false } : { zodiacal: false } };
}

/** The Circumambulation list's Method option (directions-view setCircumMethod). */
export function circumambulationMethodPatch(useExactOa: boolean): OptionsPatch {
  return { primaryDirections: { pdcircumoa: useExactOa ? 1 : 0 } };
}

function report(write: Promise<unknown> | undefined) {
  void write?.catch((err) => console.error("[ephemeris-time-lord-lane-menu]", err));
}

type Props = {
  documentId: string;
  technique: EphemerisTimeLordTechnique;
  menu: EphemerisTimeLordMenu | undefined;
  timeLordColors: EphemerisViewSettings["timeLordColors"];
  zrDepth: EphemerisViewSettings["zrDepth"];
  view: EphemerisViewSettings;
  /** The row size the view's layout derived for the lanes (the strip's
   * height sets it): the toggle item's small/big reads it. */
  rowPercent: number;
  updateView: (documentId: string, patch: Partial<EphemerisViewSettings>) => void;
  /** The view's one lane toggle (its chevron's), so the menu item does what the chevron does. */
  onToggleLane: (technique: EphemerisTimeLordTechnique, next: "toggle") => void;
};

/** One Time Lord lane's menu, in one order for every lane
 *: the technique's own choices
 * (shared truth: the list and the lane read the same binding or option), the
 * lane's look, then the lanes shown and hiding this one. */
export function EphemerisTimeLordLaneMenuItems({ documentId, technique, menu, timeLordColors, zrDepth, view, rowPercent, updateView, onToggleLane }: Props) {
  const t = useT();
  const entry = EPHEMERIS_TIME_LORDS.find((item) => item.technique === technique);
  const techniqueItems = technique === "zodiacal_releasing" ? (
    <>
      {menu ? <ZodiacalReleasingItems menu={menu} /> : null}
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("ephem.zrSubPeriods")}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-32">
          <ContextMenuRadioGroup
            value={String(zrDepth)}
            onValueChange={(value) => {
              const next = EPHEMERIS_ZR_DEPTHS.find((d) => String(d) === value);
              if (next) updateView(documentId, { zrDepth: next });
            }}
          >
            {EPHEMERIS_ZR_DEPTHS.map((d) => (
              <ContextMenuRadioItem key={d} value={String(d)}>
                {t(EPHEMERIS_ZR_DEPTH_LABEL_KEYS[d], { level: String(d) })}
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  ) : technique === "profections" ? (
    <>
      {menu ? <ProfectFromSub menu={menu} /> : null}
      <TimeLordDepthSub documentId={documentId} technique="profections" view={view} updateView={updateView} />
    </>
  ) : isEphemerisTimeLordDepthTechnique(technique) ? (
    <TimeLordDepthSub documentId={documentId} technique={technique} view={view} updateView={updateView} />
  ) : technique === "circumambulation" ? (
    <>
      {menu ? <DirectFromSub menu={menu} /> : null}
      <EphemerisPdDirectionSub
        direction={view.pdDirection}
        significators={view.pdSignificators}
        onDirection={(pdDirection) => updateView(documentId, { pdDirection })}
        onSignificators={(pdSignificators) => updateView(documentId, { pdSignificators })}
      >
        <ContextMenuSeparator />
        <ContextMenuCheckboxItem
          checked={view.circumBounds}
          onCheckedChange={(checked) => updateView(documentId, { circumBounds: Boolean(checked) })}
        >
          {t("ephem.pdBounds")}
        </ContextMenuCheckboxItem>
        {menu ? <CircumambulationMethodSection menu={menu} /> : null}
      </EphemerisPdDirectionSub>
    </>
  ) : null;
  const laneSizes = { open: view.timeLordsOpen, collapsed: view.timeLordsCollapsed, rowPercent };
  return (
    <>
      {techniqueItems ? <>{techniqueItems}<ContextMenuSeparator /></> : null}
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("ephem.periodColors")}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-44">
          <ContextMenuRadioGroup
            value={timeLordColors}
            onValueChange={(value) => {
              const next = EPHEMERIS_TIME_LORD_COLORS.find((m) => m === value);
              if (next) updateView(documentId, { timeLordColors: next });
            }}
          >
            {EPHEMERIS_TIME_LORD_COLORS.map((m) => (
              <ContextMenuRadioItem key={m} value={m}>{t(EPHEMERIS_TIME_LORD_COLOR_LABEL_KEYS[m])}</ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
      {/* The lane's one toggle, as its chevron: a small lane opens at full size, a big one collapses. */}
      <ContextMenuItem onClick={() => onToggleLane(technique, "toggle")}>
        {t(ephemerisTimeLordLaneIsBig(laneSizes, technique) ? "ephem.timeLordCollapse" : "ephem.timeLordOpenFullSize")}
      </ContextMenuItem>
      <ContextMenuSeparator />
      <EphemerisTimeLordsSub view={view} documentId={documentId} updateView={updateView} />
      <ContextMenuItem onClick={() => entry && updateView(documentId, { [entry.setting]: false })}>
        {t("ephem.hideLaneNamed", { lane: entry ? t(entry.labelKey) : "" })}
      </ContextMenuItem>
    </>
  );
}

/** A technique's levels shown, as the releasing lane offers its depth: "L1",
 * then "L1–L2" .. down to its deepest level (display only). */
function TimeLordDepthSub({ documentId, technique, view, updateView }: {
  documentId: string;
  technique: EphemerisTimeLordDepthTechnique;
  view: EphemerisViewSettings;
  updateView: (documentId: string, patch: Partial<EphemerisViewSettings>) => void;
}) {
  const t = useT();
  const choices = ephemerisTimeLordDepthChoices(technique);
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>{t(EPHEMERIS_TIME_LORD_DEPTH_MENU_KEYS[technique])}</ContextMenuSubTrigger>
      <ContextMenuSubContent className="min-w-32">
        <ContextMenuRadioGroup
          value={String(ephemerisTimeLordDepthOf(view.timeLordDepths, technique))}
          onValueChange={(value) => {
            const next = choices.find((d) => String(d) === value);
            if (next) updateView(documentId, ephemerisTimeLordDepthPatch(view.timeLordDepths, technique, next));
          }}
        >
          {choices.map((d) => (
            <ContextMenuRadioItem key={d} value={String(d)}>
              {t(d === 1 ? "timelord.zrLevelToken" : "ephem.zrDepthRange", { level: String(d) })}
            </ContextMenuRadioItem>
          ))}
        </ContextMenuRadioGroup>
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

/** Which Time Lord lanes show: the plate's Show drawer and every lane menu. */
export function EphemerisTimeLordsSub({ documentId, view, updateView }: {
  documentId: string;
  view: EphemerisViewSettings;
  updateView: (documentId: string, patch: Partial<EphemerisViewSettings>) => void;
}) {
  const t = useT();
  return (
    <ContextMenuSub>
      <ContextMenuSubTrigger>{t("settings.tabTimeLords")}</ContextMenuSubTrigger>
      <ContextMenuSubContent className="min-w-48">
        {EPHEMERIS_TIME_LORDS.map(({ setting, labelKey }) => (
          <ContextMenuCheckboxItem
            key={setting}
            checked={view[setting]}
            onCheckedChange={(checked) => updateView(documentId, { [setting]: Boolean(checked) })}
          >
            {t(labelKey)}
          </ContextMenuCheckboxItem>
        ))}
      </ContextMenuSubContent>
    </ContextMenuSub>
  );
}

function ZodiacalReleasingItems({ menu }: { menu: EphemerisTimeLordMenu }) {
  const t = useT();
  const releaser = menu.releaser ?? "spirit";
  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("timelord.releaser")}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-44">
          <ContextMenuRadioGroup
            value={releaser}
            onValueChange={(value) => report(writeZodiacalReleasingBinding(menu, { releaser: String(value) }))}
          >
            {(menu.options?.releaser ?? []).map((option) => (
              <ContextMenuRadioItem key={String(option.value)} value={String(option.value)}>
                <ObjectLabel glyph={option.glyph}>{option.label ?? String(option.value)}</ObjectLabel>
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
      {releaser === "sign" ? (
        <ContextMenuSub>
          <ContextMenuSubTrigger>{t("timelord.sign")}</ContextMenuSubTrigger>
          <ContextMenuSubContent className="min-w-36">
            <ContextMenuRadioGroup
              value={String(menu.startSign ?? 0)}
              onValueChange={(value) => report(writeZodiacalReleasingBinding(menu, { start_sign: Number(value) }))}
            >
              {(menu.options?.sign ?? []).map((option) => (
                <ContextMenuRadioItem key={String(option.value)} value={String(option.value)}>
                  {option.label ?? String(option.value)}
                </ContextMenuRadioItem>
              ))}
            </ContextMenuRadioGroup>
          </ContextMenuSubContent>
        </ContextMenuSub>
      ) : null}
    </>
  );
}

function ProfectFromSub({ menu }: { menu: EphemerisTimeLordMenu }) {
  const t = useT();
  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("timelord.profectFrom")}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-36">
          <ContextMenuRadioGroup
            value={menu.profectFrom ?? "asc"}
            onValueChange={(value) => report(writeProfectFrom(menu, String(value)))}
          >
            {(menu.profectFromOptions ?? []).map((option) => (
              <ContextMenuRadioItem key={String(option.value)} value={String(option.value)}>
                <ObjectLabel glyph={option.glyph}>{option.label ?? String(option.value)}</ObjectLabel>
              </ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  );
}

function DirectFromSub({ menu }: { menu: EphemerisTimeLordMenu }) {
  const t = useT();
  const groups = React.useMemo(() => {
    const ordered: { group: string; items: CircumambulationSignificatorItem[] }[] = [];
    for (const item of menu.significators ?? []) {
      const group = item.group || t("dirview.points");
      let bucket = ordered.find((entry) => entry.group === group);
      if (!bucket) ordered.push((bucket = { group, items: [] }));
      bucket.items.push(item);
    }
    return ordered;
  }, [menu.significators, t]);
  const byId = React.useMemo(
    () => new Map((menu.significators ?? []).map((item) => [item.id, item])),
    [menu.significators],
  );
  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("timelord.directFrom")}</ContextMenuSubTrigger>
        <ContextMenuSubContent className="min-w-44">
          <ContextMenuRadioGroup
            value={menu.significatorId ?? "default:asc"}
            onValueChange={(value) => {
              const item = byId.get(String(value));
              if (item) report(writeCircumambulationSignificator(menu, item));
            }}
          >
            {groups.map(({ group, items }, index) => (
              <ContextMenuGroup key={group}>
                {index > 0 ? <ContextMenuSeparator /> : null}
                <ContextMenuLabel>{group}</ContextMenuLabel>
                {items.map((item) => (
                  <ContextMenuRadioItem key={item.id} value={item.id}>
                    <ObjectLabel glyph={item.glyph}>{item.label}</ObjectLabel>
                  </ContextMenuRadioItem>
                ))}
              </ContextMenuGroup>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
    </>
  );
}

/** The Circumambulation list's Method (shared option, the list's own Method
 * drawer), as a headed section of the lane's Direction drawer. */
function CircumambulationMethodSection({ menu }: { menu: EphemerisTimeLordMenu }) {
  const t = useT();
  return (
    <>
      <ContextMenuSeparator />
      <ContextMenuGroup>
        <ContextMenuLabel>{t("dirview.method")}</ContextMenuLabel>
        <ContextMenuRadioGroup
          value={menu.useExactOa ? "pd" : "asc"}
          onValueChange={(value) => report(patchOptions(circumambulationMethodPatch(value === "pd")))}
        >
          <ContextMenuRadioItem value="asc">{t("dirview.ascTimes")}</ContextMenuRadioItem>
          <ContextMenuRadioItem value="pd">{t("dirview.pdKey")}</ContextMenuRadioItem>
        </ContextMenuRadioGroup>
      </ContextMenuGroup>
    </>
  );
}
