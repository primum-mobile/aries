// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

import * as React from "react";
import {
  ContextMenuCheckboxItem,
  ContextMenuRadioGroup,
  ContextMenuRadioItem,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
} from "@/components/ui/context-menu";
import { patchOptions, type OptionsPatch, type SpeculumMenuChoices, type SpeculumSpeedDisplayMode } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";

/*
 * The Speculum's own Settings choices in its right-click menu: every column of the shown family, the Dodecatemorion, the
 * speed display and Rectascension in time, so a value is shown or hidden
 * without opening Settings. The daemon sends the choices with the table
 * (payload.speculum.choices) and owns them; a choice writes the same
 * `speculum` options patch Settings writes, whose options change reloads the
 * table in place. The menu shows the choice at once and keeps it until the
 * table's payload agrees.
 */

type Family = "placidian" | "regiomontan";
type Local = Record<string, boolean | string>;

// Writes go out in order, so a late reply never outruns a later choice.
let speculumSave: Promise<unknown> = Promise.resolve();

function saveSpeculum(patch: NonNullable<OptionsPatch["speculum"]>) {
  speculumSave = speculumSave
    .catch(() => undefined)
    .then(() => patchOptions({ speculum: patch }))
    .catch((error) => console.error("[speculum-choices]", error));
}

function serverValues(choices: SpeculumMenuChoices): Local {
  const values: Local = {
    dodec: choices.dodecatemorion,
    intime: choices.inTime,
    speed: choices.speedMode,
  };
  for (const column of choices.columns) values[`col:${column.idx}`] = column.on;
  return values;
}

export function SpeculumChoices({ family, choices }: { family: Family; choices: SpeculumMenuChoices }) {
  const t = useT();
  const server = React.useMemo(() => serverValues(choices), [choices]);
  const [local, setLocal] = React.useState<Local>({});
  const [seen, setSeen] = React.useState(server);
  // Drop a pending choice once the table's payload shows it (adjusted while
  // rendering, on a new payload).
  if (seen !== server) {
    setSeen(server);
    const keys = Object.keys(local).filter((key) => local[key] !== server[key]);
    if (keys.length !== Object.keys(local).length) setLocal(Object.fromEntries(keys.map((key) => [key, local[key]])));
  }
  const value = (key: string) => (key in local ? local[key] : server[key]);
  const choose = (key: string, next: boolean | string, patch: NonNullable<OptionsPatch["speculum"]>) => {
    if (value(key) === next) return;
    setLocal((current) => ({ ...current, [key]: next }));
    saveSpeculum(patch);
  };
  const dodecKey = family === "regiomontan" ? "regiomontanDodec" : "placidianDodec";

  return (
    <>
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("table.speculumColumns")}</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          {choices.columns.map((column) => (
            <ContextMenuCheckboxItem
              key={column.idx}
              checked={Boolean(value(`col:${column.idx}`))}
              onCheckedChange={(checked) => choose(`col:${column.idx}`, checked, { [family]: { [String(column.idx)]: checked } })}
            >
              {column.label}
            </ContextMenuCheckboxItem>
          ))}
          <ContextMenuSeparator />
          <ContextMenuCheckboxItem
            checked={Boolean(value("dodec"))}
            onCheckedChange={(checked) => choose("dodec", checked, { [dodecKey]: checked })}
          >
            {t("settings.dodecatemorion")}
          </ContextMenuCheckboxItem>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuSub>
        <ContextMenuSubTrigger>{t("settings.speculumSpeedDisplay")}</ContextMenuSubTrigger>
        <ContextMenuSubContent>
          <ContextMenuRadioGroup
            value={String(value("speed"))}
            onValueChange={(next) => {
              const speedMode = String(next) as SpeculumSpeedDisplayMode;
              choose("speed", speedMode, { speedMode });
            }}
          >
            {choices.speedModes.map((mode) => (
              <ContextMenuRadioItem key={mode.value} value={mode.value}>{mode.label}</ContextMenuRadioItem>
            ))}
          </ContextMenuRadioGroup>
        </ContextMenuSubContent>
      </ContextMenuSub>
      <ContextMenuCheckboxItem
        checked={Boolean(value("intime"))}
        onCheckedChange={(checked) => choose("intime", checked, { intime: checked })}
      >
        {t("table.speculumRaInTime")}
      </ContextMenuCheckboxItem>
      <ContextMenuSeparator />
    </>
  );
}
