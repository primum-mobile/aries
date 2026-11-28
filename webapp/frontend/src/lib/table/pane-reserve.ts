// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import { GLYPH_SET_SLOTS } from "@/lib/chart/symbol-font";
import type { GenericTableCell, GenericTableColumn, GenericTableRow } from "@/lib/daemon/client";

/*
 * The bottom pane's column reserves (pane-text-flow.tsx). A value column's
 * width must not follow the values a time step brings: " 9°" is narrower than
 * "19°" (a pad space is narrower than a digit), a sign appears or goes, a body
 * moves into a sign whose glyph is wider. So each value column holds, in one
 * invisible row of no height, every form its values take with each digit and
 * pad space as a digit and each zodiac glyph as all twelve: the column is as
 * wide as the widest of them, whatever the values are. A step that changes
 * only the numbers keeps the forms, so it is neither measured nor re-laid out.
 */

/** A cell as its column reserves it, and whether its row is bold. */
export type ReserveForm = { cell: GenericTableCell; strong: boolean };

/** At most this many forms per column (a column of free text has no digits
 * and no reserve; this only bounds an unusual mix). */
const MAX_FORMS = 64;
const DIGIT = /\d/;
const ZODIAC = GLYPH_SET_SLOTS.zodiac;

/** A value's width form: digits as 0, and the spaces that pad a number
 * (" 9°", "- 0°") as the digits they stand for. Other text stays. */
export function reserveText(text: string): string {
  return text
    .replace(/(^|[-+−])( +)(?=\d)/g, (_, sign: string, spaces: string) => sign + "0".repeat(spaces.length))
    .replace(/\d/g, "0");
}

function cellTexts(cell: GenericTableCell): string[] {
  if (cell.runs?.length) return cell.runs.filter((run) => !run.glyph).map((run) => run.text);
  return cell.text ? [cell.text] : [];
}

/** The twelve glyphs of a zodiac glyph's set (signs, or their alternates). */
function zodiacFamily(glyph: string): string[] | null {
  const index = ZODIAC.indexOf(glyph);
  if (glyph.length !== 1 || index < 0) return null;
  const start = index < 12 ? 0 : 12;
  return [...ZODIAC.slice(start, start + 12)];
}

/** A cell's width forms: its text as `reserveText`, one per glyph of each
 * zodiac glyph's set. Colours, sort values and titles do not take width. */
function cellForms(cell: GenericTableCell): GenericTableCell[] {
  const base: GenericTableCell = {
    text: cell.text ? reserveText(cell.text) : cell.text,
    glyph: cell.glyph,
    emphasis: cell.emphasis,
    fontRole: cell.fontRole,
    angleTime: cell.angleTime,
    align: cell.align,
  };
  if (!cell.runs?.length) return [base];
  let forms: GenericTableCell[] = [{ ...base, runs: [] }];
  for (const run of cell.runs) {
    const family = run.glyph ? zodiacFamily(run.text) : null;
    const texts = family ?? [run.glyph ? run.text : reserveText(run.text)];
    forms = forms.flatMap((form) => texts.map((text) => ({ ...form, runs: [...form.runs!, { text, glyph: run.glyph }] })));
  }
  return forms;
}

function formKey(form: ReserveForm): string {
  const { cell } = form;
  return JSON.stringify([form.strong, cell.text, cell.glyph, cell.emphasis, cell.fontRole, cell.angleTime,
    cell.runs?.map((run) => [run.glyph, run.text])]);
}

/** Each column's reserve forms (null for a column without numbers: names
 * and glyphs belong to their rows and do not change with a step). */
export function columnReserves(
  columns: readonly GenericTableColumn[],
  groups: readonly { rows: readonly GenericTableRow[] }[],
): (ReserveForm[] | null)[] {
  return columns.map((_, index) => {
    let numeric = false;
    const forms = new Map<string, ReserveForm>();
    for (const group of groups) for (const row of group.rows) {
      const cell = row.cells[index];
      if (!cell) continue;
      if (cellTexts(cell).some((text) => DIGIT.test(text))) numeric = true;
      for (const formCell of cellForms(cell)) {
        if (forms.size >= MAX_FORMS) break;
        const form = { cell: formCell, strong: row.emphasis === "strong" };
        const key = formKey(form);
        if (!forms.has(key)) forms.set(key, form);
      }
    }
    return numeric ? [...forms.values()] : null;
  });
}

/** The reserves as text, for the pane's measure key. */
export function reserveSignature(reserves: readonly (readonly ReserveForm[] | null)[]): (string | null)[] {
  return reserves.map((forms) => (forms ? forms.map(formKey).sort().join("\u0006") : null));
}
