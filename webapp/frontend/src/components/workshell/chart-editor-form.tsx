// SPDX-FileCopyrightText: Morinus contributors
// SPDX-FileCopyrightText: 2026 Max Lange (Aries modifications)
// SPDX-License-Identifier: GPL-3.0-or-later
// Modified for Aries in 2026 by Max Lange.

"use client";

import * as React from "react";

import { PlaceSearchField } from "./place-search-field";
import {
  Checkbox,
  FieldLabel,
  Group,
  LabeledSelect,
  NumField,
  RadioPair,
  Row,
  Select,
  fieldCls,
} from "./chart-editor-primitives";
import { notifyEditorNotesChanged } from "@/lib/shell/chart-editor-window";
import { Button } from "@/components/ui/button";
import {
  editorApply,
  editorBuild,
  editorSave,
  listCollections,
  type ChartCollection,
  type EditorDefaults,
  type EditorFieldGroup,
  type EditorFields,
  type EditorMeta,
  type EditorRecord,
  type EditorSession,
  type PlaceCandidate,
} from "@/lib/daemon/client";
import type { ChartRenderSnapshot } from "@/lib/chart/types";
import {
  automaticCalendarForDate,
  calendarAfterDateChange,
} from "@/lib/chart/calendar-auto";
import { editorFieldsWithPlace, editorFieldsWithTimezone, editorPlaceRequest, editorTimezoneRequest, invalidateEditorLocation } from "@/lib/chart/editor-location";
import { useEditorTimezone } from "@/hooks/use-editor-timezone";
import { useEditorPlace } from "@/hooks/use-editor-place";
import { useT } from "@/lib/i18n/i18n";

// The chart editor form: field state, live Asc/MC preview, locked groups and
// submit. The dialog (chart-editor-dialog.tsx) hands it the daemon's editor
// session, or null for New chart.

type FormState = {
  // Stable record id — empty for a new chart, the loaded id when editing. Kept
  // verbatim so save overwrites the same record (editor_service.save_chart
  // upserts by id).
  id: string;
  name: string;
  male: boolean | null; // True=Male, False=Female, null=no gender (preserved from a loaded record; radio only sets true/false)
  type: string;
  bc: boolean;
  year: string;
  month: string;
  day: string;
  hour: string;
  minute: string;
  second: string;
  lonDeg: string;
  lonMin: string;
  lonSec: string;
  east: boolean;
  latDeg: string;
  latMin: string;
  latSec: string;
  north: boolean;
  // Authoritative signed decimals (E/N positive). Set by a map/search-pick or a
  // loaded record; "" once the user edits any DMS field on that axis, so manual
  // edits fall back to deg/min/sec and a pick keeps full precision.
  lonDec: string;
  latDec: string;
  place: string; // Optional persisted name; also the query for explicit city search.
  inferPlace: boolean;
  cal: string;
  zt: string;
  plus: boolean; // GMT sign: true = '+'
  zoneHour: string;
  zoneMin: string;
  daylightSaving: boolean;
  tzauto: boolean;
  tzid: string;
  altitude: string;
  // Birth time unknown: the daemon casts at the options.untimedcast moment.
  timeUnknown: boolean;
  notes: string;
};

// The form holds every field as a string (text inputs). The seed values come
// from the daemon: editor-meta `defaults` for a New chart, or the editor
// session's fields, never the browser clock; we only stringify them. A record
// seed also carries its stable `id`, kept so save overwrites by id.
function stateFromDefaults(d: EditorDefaults | EditorRecord): FormState {
  return {
    id: "id" in d ? d.id : "",
    name: d.name,
    male: d.male,
    type: d.type,
    bc: d.bc,
    year: String(d.year),
    month: String(d.month),
    day: String(d.day),
    hour: String(d.hour),
    minute: String(d.minute),
    second: String(d.second),
    lonDeg: String(d.lonDeg),
    lonMin: String(d.lonMin),
    lonSec: String(d.lonSec ?? 0),
    east: d.east,
    latDeg: String(d.latDeg),
    latMin: String(d.latMin),
    latSec: String(d.latSec ?? 0),
    north: d.north,
    // Fresh defaults carry the saved Default Location; loaded records carry
    // their stored decimal. Both stay authoritative until a DMS field is edited.
    lonDec: d.lon != null ? String(d.lon) : "",
    latDec: d.lat != null ? String(d.lat) : "",
    place: d.place,
    inferPlace: false,
    cal: d.cal,
    zt: d.zt,
    plus: d.plus,
    zoneHour: String(d.zoneHour),
    zoneMin: String(d.zoneMin),
    daylightSaving: d.daylightSaving,
    tzauto: d.tzauto,
    tzid: d.tzid,
    altitude: String(d.altitude),
    timeUnknown: d.timeUnknown === true,
    notes: d.notes,
  };
}

function toFields(s: FormState): EditorFields {
  const n = (v: string) => {
    const x = parseInt(v, 10);
    return Number.isFinite(x) ? x : 0;
  };
  // Authoritative signed decimal per axis: a map/search-pick (or loaded record)
  // sets lonDec/latDec verbatim; once the user edits a DMS field that axis's dec
  // is cleared and we reconstruct from deg/min/sec. Either way both lat and lon
  // go to the daemon as 6dp decimals (its preferred, full-precision branch).
  const fromDms = (deg: string, min: string, sec: string, positive: boolean) => {
    const v = Math.abs(n(deg)) + Math.abs(n(min)) / 60 + Math.abs(n(sec)) / 3600;
    return Math.round((positive ? v : -v) * 1e6) / 1e6;
  };
  const dec = (raw: string, deg: string, min: string, sec: string, positive: boolean) => {
    const parsed = parseFloat(raw);
    if (raw !== "" && Number.isFinite(parsed)) return Math.round(parsed * 1e6) / 1e6;
    return fromDms(deg, min, sec, positive);
  };
  return {
    // Empty id in CREATE mode → editor_service mints a fresh uuid (append). A
    // non-empty id in EDIT mode → save_chart upserts that record (overwrite).
    ...(s.id ? { id: s.id } : {}),
    name: s.name,
    male: s.male,
    type: s.type,
    bc: s.bc,
    year: n(s.year),
    month: n(s.month),
    day: n(s.day),
    hour: n(s.hour),
    minute: n(s.minute),
    second: n(s.second),
    cal: s.cal,
    zt: s.zt,
    lonDeg: n(s.lonDeg),
    lonMin: n(s.lonMin),
    lonSec: n(s.lonSec),
    east: s.east,
    latDeg: n(s.latDeg),
    latMin: n(s.latMin),
    latSec: n(s.latSec),
    north: s.north,
    lon: dec(s.lonDec, s.lonDeg, s.lonMin, s.lonSec, s.east),
    lat: dec(s.latDec, s.latDeg, s.latMin, s.latSec, s.north),
    place: s.place,
    inferPlace: s.inferPlace,
    altitude: n(s.altitude),
    plus: s.plus,
    zoneHour: n(s.zoneHour),
    zoneMin: n(s.zoneMin),
    daylightSaving: s.daylightSaving,
    tzauto: s.tzauto,
    tzid: s.tzid,
    timeUnknown: s.timeUnknown,
    notes: s.notes,
  };
}

export type EditorHostContext = {
  notesChanged: () => void | Promise<unknown>;
};
export const EditorHost = React.createContext<EditorHostContext>({notesChanged: notifyEditorNotesChanged});

export function EditorBody({
  active,
  nativeWindow,
  meta,
  session,
  title,
  onOpenChange,
  onSaved,
}: {
  active: boolean;
  nativeWindow?: boolean;
  meta: EditorMeta;
  // The daemon's editor session; null for New chart (seeded from meta.defaults).
  session: EditorSession | null;
  title: string;
  onOpenChange: (open: boolean) => void;
  onSaved: (chartName: string, collectionPath: string, recordIndex: number | null) => void | Promise<void>;
}) {
  const t = useT();
  const {notesChanged} = React.useContext(EditorHost);
  const seed: EditorDefaults | EditorRecord = session?.fields ?? meta.defaults;
  const lane = session?.lane ?? null;
  const locked = React.useMemo(() => new Set<EditorFieldGroup>(session?.locked ?? []), [session]);
  const isLocked = (group: EditorFieldGroup) => locked.has(group);
  // A new saved event mints its id once, so a retried save cannot duplicate it.
  const [newEventId] = React.useState(() => (lane === "event-create" ? crypto.randomUUID() : ""));
  const [s, setS] = React.useState<FormState>(() => stateFromDefaults(seed));
  const timezone = useEditorTimezone(editorTimezoneRequest(toFields(s)), active);
  const inferredPlace = useEditorPlace(editorPlaceRequest(toFields(s)), active);
  const fields = editorFieldsWithPlace(editorFieldsWithTimezone(toFields(s), timezone.zone), inferredPlace);
  const seedAutoCalendar = automaticCalendarForDate(
    stateFromDefaults(seed),
    meta.calendarAutoPolicy,
  );
  // An exceptional stored chart (its saved calendar differs from the ordinary
  // date-based choice) is already a manual override. New/conventional charts
  // stay automatic until the user touches the Calendar selector.
  const calendarManualOverrideRef = React.useRef(
    seedAutoCalendar === null || seed.cal !== seedAutoCalendar,
  );
  const set = React.useCallback(
    <K extends keyof FormState>(key: K, value: FormState[K]) =>
      setS((prev) => {
        if (prev[key] === value && !(key === "place" && prev.inferPlace)) return prev;
        // Turning Auto off starts manual editing from the resolved civil zone.
        const manual = key === "tzauto" && !value && timezone.zone ? {
          ...timezone.zone,
          zoneHour: String(timezone.zone.zoneHour),
          zoneMin: String(timezone.zone.zoneMin),
        } : {};
        const next = invalidateEditorLocation({ ...prev, ...manual, [key]: value }, key);
        if (key === "bc" || key === "year" || key === "month" || key === "day") {
          next.cal = calendarAfterDateChange(
            next,
            meta.calendarAutoPolicy,
            next.cal,
            calendarManualOverrideRef.current,
          );
        }
        return next;
      }),
    [meta.calendarAutoPolicy, timezone.zone],
  );

  const nameRef = React.useRef<HTMLInputElement>(null);
  React.useEffect(() => {
    nameRef.current?.focus();
  }, []);

  // New chart only: the collection to save into, the default one preselected.
  const [collections, setCollections] = React.useState<ChartCollection[]>([]);
  const [collectionPath, setCollectionPath] = React.useState<string>("");
  React.useEffect(() => {
    if (session) return;
    const ctrl = new AbortController();
    listCollections(ctrl.signal)
      .then((list) => {
        setCollections(list);
        const def = list.find((c) => c.isDefault) ?? list[0];
        if (def) setCollectionPath(def.path);
      })
      .catch((err) => {
        if ((err as { name?: string }).name === "AbortError") return;
        console.error("[editor] collections", err);
      });
    return () => ctrl.abort();
  }, [session]);

  // -- Type-ahead place search (cities + addresses) ----------------------
  // The daemon already returns each candidate in form-field shape (deg/min split,
  // E/W·N/S, capped name, altitude≥0, GMT offset, tzid). The skin only assigns.
  const applyCandidate = React.useCallback((c: PlaceCandidate) => {
    setS((prev) => ({
      ...prev,
      place: c.label,
      inferPlace: false,
      lonDeg: String(c.lonDeg),
      lonMin: String(c.lonMin),
      lonSec: String(c.lonSec ?? 0),
      east: c.east,
      latDeg: String(c.latDeg),
      latMin: String(c.latMin),
      latSec: String(c.latSec ?? 0),
      north: c.north,
      // Keep the candidate's full-precision decimals authoritative so the pick
      // lands at the same accuracy as a map-pick (deg/min/sec are display).
      lonDec: c.lon != null ? String(c.lon) : "",
      latDec: c.lat != null ? String(c.lat) : "",
      altitude: String(c.altitude),
      // A fixed manual zone is an explicit override, including on place picks.
      ...(prev.tzauto ? {
        plus: c.plus,
        zoneHour: String(c.zoneHour),
        zoneMin: String(c.zoneMin),
      } : {}),
      tzid: c.tzid,
    }));
  }, []);

  // Bias address results toward the form's current place (the saved Default
  // Location for a new chart).
  const fieldLon = toFields(s).lon;
  const fieldLat = toFields(s).lat;
  const placeBias = React.useMemo(
    () => (Number.isFinite(fieldLon) && Number.isFinite(fieldLat)
      ? { lon: fieldLon as number, lat: fieldLat as number, zoom: 9 }
      : null),
    [fieldLon, fieldLat],
  );

  // -- Live preview (Asc/MC) ----------------------------------------------
  const [preview, setPreview] = React.useState<{ asc: number; mc: number } | null>(null);
  // The daemon's cast moment for an untimed chart, shown in the disabled time
  // fields. Retained across rebuilds so the fields never blank.
  const [castTime, setCastTime] = React.useState<{ hour: number; minute: number; second: number } | null>(null);
  const [previewErr, setPreviewErr] = React.useState<string | null>(null);
  const previewFields = JSON.stringify(fields);
  const timezonePending = timezone.pending;
  const timezoneError = timezone.error;
  // Debounced build on field changes — purely informational.
  React.useEffect(() => {
    if (!active || timezonePending || timezoneError) return;
    const ctrl = new AbortController();
    const timer = setTimeout(() => {
      editorBuild(JSON.parse(previewFields), ctrl.signal)
        .then((res) => {
          if (ctrl.signal.aborted) return;
          const ang = readAscMc(res.snapshot);
          setPreview(ang);
          if (res.castTime) setCastTime(res.castTime);
          setPreviewErr(null);
        })
        .catch((err) => {
          if ((err as { name?: string }).name === "AbortError") return;
          setPreview(null);
          // Surface the daemon's validation message (e.g. a bad date the
          // canonical chart.Time path rejects) instead of validating here.
          setPreviewErr(humanizeDaemonError(err));
        });
    }, 350);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [previewFields, active, timezonePending, timezoneError]);

  // -- Save ----------------------------------------------------------------
  const [saving, setSaving] = React.useState(false);
  const [saveError, setSaveError] = React.useState<string | null>(null);

  const onSubmit = React.useCallback(
    async (event: React.FormEvent) => {
      event.preventDefault();
      setSaveError(null);
      const name = s.name.trim();
      if (!name && !locked.has("name")) {
        setSaveError(t("editor.nameRequired"));
        nameRef.current?.focus();
        return;
      }
      // No client-side calendar/domain validation: the daemon builds the chart
      // on the canonical chart.Time path and rejects a bad date with a readable
      // 400, surfaced below as saveError.
      setSaving(true);
      try {
        if (session) {
          // The daemon applies only the unlocked groups that changed and
          // broadcasts the repaint of the edited document and its children.
          await editorApply(
            session.documentId,
            fields,
            session.lane === "event-create" ? { intent: "new-event", eventId: newEventId } : {},
          );
          await notesChanged();
          onOpenChange(false);
        } else {
          const result = await editorSave({
            collection: collectionPath || null,
            record: fields,
          });
          await notesChanged();
          await onSaved(name, result.collection || collectionPath, result.recordIndex ?? null);
          onOpenChange(false);
        }
      } catch (err) {
        setSaveError(humanizeDaemonError(err));
      } finally {
        setSaving(false);
      }
    },
    [s.name, fields, collectionPath, session, locked, newEventId, onSaved, onOpenChange, notesChanged, t],
  );

  const zoneIsZone = s.zt === "zone";
  // Manual zone fields are editable only for zone-type Zone with Auto off.
  const automaticZone = zoneIsZone && s.tzauto && !s.bc;
  const manualZoneDisabled = !zoneIsZone || automaticZone || isLocked("zone");
  const timeLocked = isLocked("time");
  const placeLocked = isLocked("place");
  const shownZone = timezone.zone;
  const shownClock = s.timeUnknown && castTime
    ? { hour: String(castTime.hour), minute: String(castTime.minute), second: String(castTime.second) }
    : { hour: s.hour, minute: s.minute, second: s.second };
  const shownPreviewError = timezoneError ? humanizeDaemonError(timezoneError) : previewErr;

  return (
    <form onSubmit={onSubmit} className={nativeWindow ? "flex h-full min-h-0 flex-col" : "flex max-h-[min(var(--aries-dialog-viewport-height),var(--aries-dialog-content-height-workspace))] flex-col"}>
      <header data-slot="dialog-header" data-tauri-drag-region="" className="flex shrink-0 select-none items-baseline justify-between border-b border-border/40 px-[var(--aries-pane-wide-inset)] py-[var(--aries-dialog-section-padding-y)]">
        <h2 data-tauri-drag-region="" className="text-[length:var(--aries-font-size-large)] font-medium tracking-tight">
          {title}
        </h2>
      </header>

      {/* The chart's own moment when the form edits a target date. */}
      {session?.caption ? (
        <p className="border-b border-border/40 bg-foreground/[0.03] px-[var(--aries-pane-wide-inset)] py-[var(--aries-pane-header-padding-y)] text-[length:var(--aries-font-size-small)] leading-snug tabular-nums text-foreground/65">
          {t(session.caption.labelKey, { time: session.caption.time })}
        </p>
      ) : null}

      <div className={"grid min-h-0 flex-1 content-start gap-[var(--aries-form-section-gap)] overflow-y-auto px-[var(--aries-pane-wide-inset)] py-[var(--aries-dialog-padding)] " +
        (nativeWindow ? "grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" : "grid-cols-1 sm:grid-cols-[minmax(0,1fr)_minmax(var(--aries-form-aside-width),1fr)]")}>
        <Group title={t("editor.groupIdentity")} className={nativeWindow ? "col-span-2" : "sm:col-span-2"}>
          <Row label={t("editor.name")}>
            <input
              data-aries-control-appearance="local"
              ref={nameRef}
              value={s.name}
              onChange={(e) => set("name", e.target.value)}
              disabled={isLocked("name")}
              className={fieldCls("flex-1")}
              aria-label={t("editor.name")}
              placeholder={t("editor.namePlaceholder")}
            />
          </Row>
          <div className="flex flex-wrap items-center gap-x-[var(--aries-form-section-gap)] gap-y-[var(--aries-form-field-gap)]">
            <Row label={t("editor.type")}>
              <Select
                value={s.type}
                options={meta.chartTypes}
                onChange={(v) => set("type", v)}
                disabled={isLocked("type")}
              />
            </Row>
            <div className="flex flex-wrap items-center gap-[var(--aries-form-row-gap)]">
              <FieldLabel>{t("editor.lotsCalculatedAs")}</FieldLabel>
              <RadioPair
                value={s.male ? "m" : "f"}
                options={[
                  { value: "m", label: t("editor.male") },
                  { value: "f", label: t("editor.female") },
                ]}
                onChange={(v) => set("male", v === "m")}
                disabled={isLocked("gender")}
                inline
              />
            </div>
          </div>
        </Group>
        <div className="flex min-w-0 flex-col gap-[var(--aries-form-section-gap)]">
          <Group title={t("editor.groupTime")}>
            <div className="grid grid-cols-[repeat(3,minmax(0,1fr))_auto] items-end gap-x-[var(--aries-form-row-gap)] gap-y-[var(--aries-form-field-gap)]">
              <NumField label={t("editor.year")} value={s.year} maxLength={4} widthDigits={4} onChange={(v) => set("year", v)} disabled={timeLocked} />
              <NumField label={t("editor.month")} value={s.month} maxLength={2} widthDigits={4} onChange={(v) => set("month", v)} disabled={timeLocked} />
              <NumField label={t("editor.day")} value={s.day} maxLength={2} widthDigits={4} onChange={(v) => set("day", v)} disabled={timeLocked} />
              <div className="flex h-[var(--aries-control-height-small)] items-center"><Checkbox checked={s.bc} onChange={(v) => set("bc", v)} label={t("editor.bc")} disabled={timeLocked} /></div>
              <NumField label={t("editor.hour")} value={shownClock.hour} maxLength={2} widthDigits={4} onChange={(v) => set("hour", v)} disabled={s.timeUnknown || timeLocked} />
              <NumField label={t("editor.min")} value={shownClock.minute} maxLength={2} widthDigits={4} onChange={(v) => set("minute", v)} disabled={s.timeUnknown || timeLocked} />
              <NumField label={t("editor.sec")} value={shownClock.second} maxLength={2} widthDigits={4} onChange={(v) => set("second", v)} disabled={s.timeUnknown || timeLocked} />
            </div>
            {/* Only a chart of its own can be untimed; a tab's moment is always timed. */}
            {isLocked("timeUnknown") ? null : (
              <Checkbox checked={s.timeUnknown} onChange={(v) => set("timeUnknown", v)} label={t("editor.birthTimeUnknown")} />
            )}
          </Group>
          <Group title={t("editor.groupZone")}>
            <div className="grid grid-cols-2 items-end gap-[var(--aries-form-row-gap)]">
              <LabeledSelect
                label={t("editor.calendar")}
                value={s.cal}
                options={meta.calendars}
                onChange={(v) => {
                  calendarManualOverrideRef.current = true;
                  set("cal", v);
                }}
                disabled={isLocked("calendar")}
              />
              <LabeledSelect
                label={t("editor.zoneType")}
                value={s.zt}
                options={meta.zoneTypes}
                onChange={(v) => set("zt", v)}
                disabled={isLocked("zone")}
              />
            </div>
            <div className="grid grid-cols-3 items-end gap-[var(--aries-form-row-gap)]">
              <div className="flex flex-col gap-[var(--aries-control-gap-compact)]">
                <FieldLabel>{t("editor.gmt")}</FieldLabel>
                <Select
                  value={(shownZone?.plus ?? s.plus) ? "+" : "-"}
                  options={[
                    { value: "+", label: "+" },
                    { value: "-", label: "-" },
                  ]}
                  onChange={(v) => set("plus", v === "+")}
                  disabled={manualZoneDisabled}
                  className="w-full"
                />
              </div>
              <NumField
                label={t("editor.hour")}
                value={automaticZone ? (shownZone ? String(shownZone.zoneHour) : "") : s.zoneHour}
                maxLength={2}
                onChange={(v) => set("zoneHour", v)}
                disabled={manualZoneDisabled}
              />
              <NumField
                label={t("editor.min")}
                value={automaticZone ? (shownZone ? String(shownZone.zoneMin) : "") : s.zoneMin}
                maxLength={2}
                onChange={(v) => set("zoneMin", v)}
                disabled={manualZoneDisabled}
              />
            </div>
            <Checkbox
              checked={shownZone?.daylightSaving ?? s.daylightSaving}
              onChange={(v) => set("daylightSaving", v)}
              label={t("editor.daylightSaving")}
              disabled={manualZoneDisabled}
            />
            <Checkbox
              checked={s.tzauto}
              onChange={(v) => set("tzauto", v)}
              label={t("editor.autoDstTz")}
              disabled={!zoneIsZone || isLocked("zone")}
            />
            {automaticZone && shownZone?.tzid ? (
              <p className="text-[length:var(--aries-font-size-section)] break-words tabular-nums text-foreground/55">{shownZone.tzid}</p>
            ) : null}
          </Group>
        </div>
        <div className="flex min-w-0 flex-col gap-[var(--aries-form-group-gap)]">
          <Group title={t("editor.groupPlace")}>
            <div className="flex items-start gap-[var(--aries-form-field-gap)]">
              <PlaceSearchField
                value={fields.place ?? s.place}
                onValueChange={(text) => set("place", text)}
                onPick={applyCandidate}
                bias={placeBias}
                placeholder={t("editor.placeNameOptional")}
                ariaLabel={t("editor.placeNameOptional")}
                inputClassName={fieldCls("w-full")}
                disabled={placeLocked}
              />
            </div>
            <div className="grid grid-cols-[auto_repeat(3,minmax(0,1fr))_auto] items-end gap-x-[var(--aries-control-gap)] gap-y-[var(--aries-form-field-gap)]">
              <span className="flex h-[var(--aries-control-height-small)] items-center text-[length:var(--aries-font-size-small)] text-foreground/55">{t("editor.long")}</span>
              <NumField label={t("editor.deg")} value={s.lonDeg} maxLength={3} widthDigits={3} onChange={(v) => set("lonDeg", v)} disabled={placeLocked} />
              <NumField label={t("editor.min")} value={s.lonMin} maxLength={2} widthDigits={3} onChange={(v) => set("lonMin", v)} disabled={placeLocked} />
              <NumField label={t("editor.sec")} value={s.lonSec} maxLength={2} widthDigits={3} onChange={(v) => set("lonSec", v)} disabled={placeLocked} />
              <RadioPair
                value={s.east ? "e" : "w"}
                options={[
                  { value: "e", label: t("editor.east") },
                  { value: "w", label: t("editor.west") },
                ]}
                onChange={(v) => set("east", v === "e")}
                disabled={placeLocked}
                inline
              />
              <span className="flex h-[var(--aries-control-height-small)] items-center text-[length:var(--aries-font-size-small)] text-foreground/55">{t("editor.lat")}</span>
              <NumField label={t("editor.deg")} hideLabel value={s.latDeg} maxLength={2} widthDigits={3} onChange={(v) => set("latDeg", v)} disabled={placeLocked} />
              <NumField label={t("editor.min")} hideLabel value={s.latMin} maxLength={2} widthDigits={3} onChange={(v) => set("latMin", v)} disabled={placeLocked} />
              <NumField label={t("editor.sec")} hideLabel value={s.latSec} maxLength={2} widthDigits={3} onChange={(v) => set("latSec", v)} disabled={placeLocked} />
              <RadioPair
                value={s.north ? "n" : "s"}
                options={[
                  { value: "n", label: t("editor.north") },
                  { value: "s", label: t("editor.south") },
                ]}
                onChange={(v) => set("north", v === "n")}
                disabled={placeLocked}
                inline
              />
            </div>
            <Row label={t("editor.altitude")}>
              <input
                data-aries-control-appearance="local"
                inputMode="numeric"
                value={s.altitude}
                maxLength={5}
                onChange={(e) => set("altitude", e.target.value.replace(/[^\d]/g, ""))}
                disabled={placeLocked}
                className={fieldCls("w-20 tabular-nums")}
              />
              <span className="text-[length:var(--aries-font-size-small)] text-foreground/55">{t("editor.meters")}</span>
            </Row>
          </Group>
          <Group title={t("editor.groupNotes")} className="min-h-0 flex-1">
            <textarea
              data-aries-control-appearance="local"
              aria-label={t("editor.groupNotes")}
              value={s.notes}
              onChange={(e) => set("notes", e.target.value)}
              className={fieldCls("h-auto min-h-24 w-full flex-1 resize-y leading-snug")}
              placeholder={t("editor.notesPlaceholder")}
            />
          </Group>
          <div className="text-[length:var(--aries-font-size-small)]">
            {/* No preview for an untimed chart (no angles) or a target date. */}
            {s.timeUnknown || session?.preview === false ? null : (
            <dl aria-label={t("editor.preview")} className="flex flex-wrap gap-x-[var(--aries-form-section-gap)] gap-y-[var(--aries-form-field-gap)]">
              <div className="flex gap-[var(--aries-form-field-gap)]">
                <dt className="text-foreground/55">{t("editor.asc")}</dt>
                <dd className="tabular-nums">
                  {preview ? preview.asc.toFixed(4) + "°" : shownPreviewError ? "—" : "…"}
                </dd>
              </div>
              <div className="flex gap-[var(--aries-form-field-gap)]">
                <dt className="text-foreground/55">{t("editor.mc")}</dt>
                <dd className="tabular-nums">
                  {preview ? preview.mc.toFixed(4) + "°" : shownPreviewError ? "—" : "…"}
                </dd>
              </div>
            </dl>
            )}
            {shownPreviewError ? (
              <p className="mt-2 text-[length:var(--aries-font-size-section)] leading-snug text-destructive">{shownPreviewError}</p>
            ) : null}
          </div>
        </div>
      </div>

      <footer className="flex shrink-0 items-center justify-between gap-[var(--aries-form-row-gap)] border-t border-border/40 px-[var(--aries-pane-wide-inset)] py-[var(--aries-form-row-gap)]">
        {/* Only New chart picks a collection; an open chart saves where it lives. */}
        {session ? (
          lane === "radix" ? (
            <span className="text-[length:var(--aries-font-size-section)] font-medium text-foreground/45">
              {t("editor.openChart")}
            </span>
          ) : <span />
        ) : (
          <div className="flex items-center gap-[var(--aries-form-field-gap)]">
            <label className="text-[length:var(--aries-font-size-section)] font-medium text-foreground/45">
              {t("editor.saveTo")}
            </label>
            <Select
              value={collectionPath}
              options={collections.map((c) => ({
                value: c.path,
                label: `${c.name} (${c.count})`,
              }))}
              onChange={setCollectionPath}
              className="w-44"
            />
          </div>
        )}
        <div className="flex items-center gap-[var(--aries-form-field-gap)]">
          {saveError ? (
            <span className="max-w-56 truncate text-[length:var(--aries-font-size-small)] text-destructive">{saveError}</span>
          ) : null}
          <Button type="button" variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
            {t("editor.cancel")}
          </Button>
          <Button type="submit" size="sm" disabled={saving}>
            {saving
              ? (lane === "cursor" ? t("editor.applying") : t("editor.saving"))
              : lane === "cursor" ? t("editor.apply") : lane === "radix" ? t("editor.save") : t("editor.create")}
          </Button>
        </div>
      </footer>
    </form>
  );
}

// ---------------------------------------------------------------------------
// Read Asc/MC from the build snapshot for the live preview — primaryChart.angles
// (ChartAngles) is the canonical renderer field set; we read it, never derive.
// ---------------------------------------------------------------------------
function readAscMc(snapshot: ChartRenderSnapshot): { asc: number; mc: number } | null {
  const angles = snapshot.primaryChart?.angles;
  if (!angles) return null;
  const { asc, mc } = angles;
  if (typeof asc !== "number" || typeof mc !== "number") return null;
  if (!Number.isFinite(asc) || !Number.isFinite(mc)) return null;
  return { asc, mc };
}

// Pull the readable message out of a daemon error. The daemon validates (e.g.
// rejects a bad date on the canonical chart.Time path) and returns FastAPI's
// `{"detail": "..."}` 400; the client wraps it as `"… failed: 400 <body>"`. We
// extract the `detail` so the form shows the daemon's message, not a JSON blob —
// the skin never re-derives the validation itself.
function humanizeDaemonError(err: unknown): string {
  const raw = String((err as Error)?.message ?? err);
  const match = raw.match(/\{[\s\S]*\}\s*$/);
  if (match) {
    try {
      const parsed = JSON.parse(match[0]) as { detail?: unknown };
      if (typeof parsed.detail === "string" && parsed.detail.trim()) {
        return parsed.detail;
      }
    } catch {
      /* fall through to the raw message */
    }
  }
  return raw;
}
