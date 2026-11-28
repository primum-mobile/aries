// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

// Locale-aware date and number formatting for every release locale. ICU (and
// therefore Intl and WebKit) carries no Latin data: Intl silently falls back to
// the system locale for "la". Latin dates are written here in the period form
// of the 1661 Astrologia Gallica ("die 7 Septembris 1661"); Latin numbers and
// plural rules borrow English, whose one/other split matches Latin.

import dayjs from "dayjs";

import type { LocaleCode } from "./langs";

/** Month names in the nominative, for "month year" headings (Januarius 1661). */
const LATIN_MONTHS = [
  "Januarius", "Februarius", "Martius", "Aprilis", "Majus", "Junius",
  "Julius", "Augustus", "September", "October", "November", "December",
];
/** Month names in the genitive, for a day of the month (7 Septembris 1661). */
const LATIN_MONTHS_GENITIVE = [
  "Januarii", "Februarii", "Martii", "Aprilis", "Maji", "Junii",
  "Julii", "Augusti", "Septembris", "Octobris", "Novembris", "Decembris",
];
const LATIN_MONTHS_SHORT = [
  "Jan.", "Feb.", "Mart.", "Apr.", "Maj.", "Jun.",
  "Jul.", "Aug.", "Sept.", "Oct.", "Nov.", "Dec.",
];
const LATIN_WEEKDAYS = [
  "Dies Solis", "Dies Lunæ", "Dies Martis", "Dies Mercurii",
  "Dies Jovis", "Dies Veneris", "Dies Saturni",
];

/** A format that writes the month after the day ("D MMMM"), as dayjs' own
 * Russian locale tests it; there Latin takes the genitive. */
const MONTH_AFTER_DAY = /D[oD]?(\[[^[\]]*\]|\s)+MMMM?/;
/** dayjs calls a function-valued `months` with the instance and the format. */
function latinMonths(instance: { month(): number }, format: string): string {
  return (MONTH_AFTER_DAY.test(format) ? LATIN_MONTHS_GENITIVE : LATIN_MONTHS)[instance.month()];
}

/** dayjs locale for Latin; dayjs ships none. Registered once on import. */
export const DAYJS_LATIN_LOCALE: ILocale = {
  name: "la",
  weekdays: LATIN_WEEKDAYS,
  weekdaysShort: ["Sol.", "Lun.", "Mart.", "Merc.", "Jov.", "Ven.", "Sat."],
  weekdaysMin: ["So", "Lu", "Ma", "Me", "Jo", "Ve", "Sa"],
  // dayjs' typings list only string[]; its runtime also takes the function.
  months: latinMonths as unknown as string[],
  monthsShort: LATIN_MONTHS_SHORT,
  weekStart: 1,
  formats: {
    LT: "HH:mm",
    LTS: "HH:mm:ss",
    L: "DD.MM.YYYY",
    LL: "D MMMM YYYY",
    LLL: "D MMMM YYYY HH:mm",
    LLLL: "dddd, D MMMM YYYY HH:mm",
  },
  // "ante/post" take the accusative, so every unit is written in it.
  relativeTime: {
    future: "post %s",
    past: "ante %s",
    s: "pauca momenta",
    m: "unum minutum",
    mm: "%d minuta",
    h: "unam horam",
    hh: "%d horas",
    d: "unum diem",
    dd: "%d dies",
    M: "unum mensem",
    MM: "%d menses",
    y: "unum annum",
    yy: "%d annos",
  },
  ordinal: (n: number) => `${n}.`,
};
dayjs.locale(DAYJS_LATIN_LOCALE, undefined, true);

/** The BCP 47 tag handed to Intl number, plural and collation APIs. */
export function intlLocale(lang: LocaleCode): string {
  return lang === "la" ? "en" : lang;
}

/** "Septembris 1661"-style heading: the month (nominative) and the year. */
export function formatMonthYear(date: Date, lang: LocaleCode): string {
  if (lang === "la") return `${LATIN_MONTHS[date.getMonth()]} ${date.getFullYear()}`;
  return new Intl.DateTimeFormat(lang, { month: "long", year: "numeric" }).format(date);
}

/** A medium date with a short time, in the viewer's local time zone. */
export function formatDateTimeMedium(date: Date, lang: LocaleCode): string {
  if (lang === "la") {
    const pad = (value: number) => String(value).padStart(2, "0");
    const day = `${date.getDate()} ${LATIN_MONTHS_GENITIVE[date.getMonth()]} ${date.getFullYear()}`;
    return `${day}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  return new Intl.DateTimeFormat(lang, { dateStyle: "medium", timeStyle: "short" }).format(date);
}
