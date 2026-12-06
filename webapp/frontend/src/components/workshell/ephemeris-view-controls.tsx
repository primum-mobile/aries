// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

"use client";

// Graphic Ephemeris view controls: the right-hand pane for fast visual
// searches. Every control writes the shared view store
// (stores/ephemeris-view-store.ts), the same record the plate's context menu
// writes, so the two always agree and the plate repaints at once. Selections
// follow the list filters (point-aspect-filters): each section has "Deselect
// all" and "Default", and the header's circular arrow resets every selection,
// so a viewer can empty the plate, add two or three picks and return to the
// overview at once. Option-click a planet or natal point to show only that one.

import * as React from "react";
import { RotateCcw, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { useMobileLayout } from "@/hooks/use-mobile-layout";
import { useLocale, useT } from "@/lib/i18n/i18n";
import { intlLocale } from "@/lib/i18n/locale-format";
import { LIST_BUTTON_PROPS, LIST_PANE_CLASSES } from "@/lib/list-tokens";
import type { EphemerisInkMode, EphemerisModulus } from "@/lib/chart/ephemeris-scene";
import { cn } from "@/lib/utils";
import {
  DEFAULT_EPHEMERIS_VIEW_SETTINGS,
  EPHEMERIS_TIME_LORDS,
  EPHEMERIS_TIME_LORD_COLORS,
  EPHEMERIS_TIME_LORD_COLOR_LABEL_KEYS,
  EPHEMERIS_ZR_DEPTHS,
  EPHEMERIS_PD_ORB_MONTHS_MAX,
  EPHEMERIS_TIME_LORD_FILL_MAX,
  EPHEMERIS_ZR_DEPTH_LABEL_KEYS,
  EMPTY_EPHEMERIS_VIEW_CATALOG,
  EPHEMERIS_INK_MODES,
  EPHEMERIS_MODULI,
  effectiveEphemerisVisibility,
  ephemerisAsteroidVisibility,
  splitEphemerisBodies,
  ephemerisModePatch,
  ephemerisNoPlanetsPatch,
  ephemerisNoRadixPointsPatch,
  ephemerisEventTagPickPatch,
  ephemerisPickPatch,
  ephemerisPlanetsAtDefault,
  ephemerisPlanetsResetPatch,
  ephemerisRadixPointShown,
  ephemerisRadixPointsAtDefault,
  ephemerisRadixPointsResetPatch,
  useEphemerisViewStore,
  type EphemerisViewCatalogPoint,
  type EphemerisViewSettings,
} from "@/stores/ephemeris-view-store";
import { EPHEMERIS_UNTAGGED_EVENTS } from "@/lib/chart/ephemeris-event-colors";
import { ConfigSection, SegmentedSetting, ToggleRow } from "./astrocart-controls";

const INK_LABEL_KEYS: Record<EphemerisInkMode, string> = {
  tiers: "ephem.inkTiers",
  planets: "ephem.inkPlanets",
  dignity: "ephem.inkDignity",
};

/** Natal point groups, in pane order. */
const POINT_GROUPS = [
  { id: "angles", labelKey: "ephem.pointsAngles", match: (p: EphemerisViewCatalogPoint) => p.kind === "angle" },
  { id: "bodies", labelKey: "ephem.pointsBodies", match: (p: EphemerisViewCatalogPoint) => p.kind !== "angle" && p.kind !== "midpoint" },
  { id: "midpoints", labelKey: "ephem.pointsMidpoints", match: (p: EphemerisViewCatalogPoint) => p.kind === "midpoint" },
] as const;

/** An event tag's colour dot and name (Untagged localized); shared with the plate's Events menu. */
export function EphemerisEventTagLabel({ tag }: { tag: { id: string; name: string; color?: string | null } }) {
  const t = useT();
  return (
    <>
      <span
        aria-hidden
        className={cn("size-2.5 shrink-0 rounded-full", tag.color == null && "bg-foreground")}
        style={tag.color != null ? { backgroundColor: tag.color } : undefined}
      />
      <span className="truncate">{tag.id === EPHEMERIS_UNTAGGED_EVENTS ? t("chartEvents.untagged") : tag.name}</span>
    </>
  );
}

function altKeyOf(event: React.ChangeEvent<HTMLInputElement>): boolean {
  return Boolean((event.nativeEvent as MouseEvent | undefined)?.altKey);
}

function PickRow({
  checked,
  disabled = false,
  title,
  onPick,
  children,
}: {
  checked: boolean;
  disabled?: boolean;
  title: string;
  onPick: (checked: boolean, solo: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <label
      title={title}
      className={cn(
        "flex min-h-6 min-w-0 items-center gap-2 px-1 text-[length:var(--aries-font-size-small)] hover:bg-[color:var(--aries-surface-subtle)]",
        disabled && "opacity-50",
      )}
    >
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={(event) => onPick(event.target.checked, altKeyOf(event))}
        className="size-3.5 shrink-0 accent-[color:var(--aries-accent)]"
      />
      <span className="flex min-w-0 items-center gap-1.5">{children}</span>
    </label>
  );
}

/** A section's bulk picks, as in the list filters (point-aspect-filters):
 * "Deselect all" empties it, "Default" restores the daemon defaults (absent
 * where the default is the empty section). */
function SelectionActions({
  noneDisabled,
  onNone,
  defaultDisabled = true,
  onDefault,
}: {
  noneDisabled: boolean;
  onNone: () => void;
  defaultDisabled?: boolean;
  onDefault?: () => void;
}) {
  const t = useT();
  return (
    <div className="flex min-w-0 items-center justify-end gap-1">
      <Button type="button" size="xs" variant="ghost" className="px-[var(--aries-control-gap)]" disabled={noneDisabled} onClick={onNone}>
        {t("listFilters.deselectAll")}
      </Button>
      {onDefault ? (
        <Button type="button" size="xs" variant="ghost" className="px-[var(--aries-control-gap)]" disabled={defaultDisabled} onClick={onDefault}>
          {t("listFilters.default")}
        </Button>
      ) : null}
    </div>
  );
}

export function EphemerisViewControls({ documentId, onClose }: { documentId: string; onClose: () => void }) {
  const t = useT();
  // Desktop: the sidebar's corner X closes this view; the phone keeps its own.
  const mobile = useMobileLayout();
  const locale = useLocale();
  const percent = React.useMemo(() => new Intl.NumberFormat(intlLocale(locale), { style: "percent" }), [locale]);
  const view: EphemerisViewSettings = useEphemerisViewStore((s) => s.views[documentId]) ?? DEFAULT_EPHEMERIS_VIEW_SETTINGS;
  const catalog = useEphemerisViewStore((s) => s.catalogs[documentId]) ?? EMPTY_EPHEMERIS_VIEW_CATALOG;
  const update = useEphemerisViewStore((s) => s.update);
  const set = React.useCallback(
    (patch: Partial<EphemerisViewSettings>) => update(documentId, patch),
    [documentId, update],
  );
  const longitude = view.mode === "longitude";
  // The planets' and the asteroids' sections: one catalog, two drawers.
  const { planets, asteroids } = React.useMemo(() => splitEphemerisBodies(catalog.planets), [catalog.planets]);
  const visible = React.useMemo(
    () => effectiveEphemerisVisibility(planets, view.mode, view.visibleOverrides),
    [planets, view.mode, view.visibleOverrides],
  );
  const asteroidsShown = React.useMemo(
    () => ephemerisAsteroidVisibility(asteroids, view.visibleAsteroids),
    [asteroids, view.visibleAsteroids],
  );
  const hiddenTags = React.useMemo(() => new Set(view.hiddenEventTags), [view.hiddenEventTags]);
  const planetIds = React.useMemo(() => planets.map((p) => p.id), [planets]);
  const asteroidIds = React.useMemo(() => asteroids.map((a) => a.id), [asteroids]);
  const noAsteroidShown = asteroids.every((a) => !asteroidsShown[a.id]);
  const pointKeys = React.useMemo(() => catalog.radixPoints.map((p) => p.key), [catalog.radixPoints]);
  const pointsShown = React.useMemo(
    () => Object.fromEntries(catalog.radixPoints.map((p) => [p.key, ephemerisRadixPointShown(p, view.radixPointOverrides)])),
    [catalog.radixPoints, view.radixPointOverrides],
  );
  const planetsAtDefault = ephemerisPlanetsAtDefault(planets, view.mode, view.visibleOverrides);
  const noPlanetShown = planets.every((p) => !visible[p.id]);
  const noPointShown = catalog.radixPoints.every((p) => !pointsShown[p.key]);
  const pointsAtDefault = ephemerisRadixPointsAtDefault(catalog.radixPoints, view.radixPointOverrides);
  const setPoints = (points: readonly EphemerisViewCatalogPoint[], value: boolean) =>
    set({ radixPointOverrides: { ...pointsShown, ...Object.fromEntries(points.map((p) => [p.key, value])) } });
  const soloTitle = t("ephem.soloHint");
  const toggle = (key: keyof EphemerisViewSettings, label: string, disabled = false) => (
    <ToggleRow
      checked={Boolean(view[key])}
      label={label}
      disabled={disabled}
      onChange={(checked) => set({ [key]: checked } as Partial<EphemerisViewSettings>)}
    />
  );

  return (
    <div className={LIST_PANE_CLASSES.root} data-ephemeris-controls-pane="">
      <header className={LIST_PANE_CLASSES.compactHeader}>
        <div className={LIST_PANE_CLASSES.titleLeading}>
          {/* The surface's home view: on the phone its X hides the sidebar;
              on the desktop the sidebar's corner X does. */}
          {mobile ? (
            <Button
              type="button"
              {...LIST_BUTTON_PROPS.icon}
              onClick={onClose}
              aria-label={t("ephem.viewControlsClose")}
              title={t("ephem.viewControlsClose")}
            >
              <X aria-hidden />
            </Button>
          ) : null}
          <div className={LIST_PANE_CLASSES.titleGroup}>
            <h2 className={LIST_PANE_CLASSES.title}>{t("ephem.viewControls")}</h2>
          </div>
        </div>
        <div className="flex items-center gap-0.5">
          <Button
            type="button"
            {...LIST_BUTTON_PROPS.icon}
            disabled={planetsAtDefault && pointsAtDefault && noAsteroidShown}
            onClick={() => set({ ...ephemerisPlanetsResetPatch(), ...ephemerisRadixPointsResetPatch(), visibleAsteroids: {} })}
            aria-label={t("listFilters.resetFilters")}
            title={t("listFilters.resetFilters")}
          >
            <RotateCcw aria-hidden />
          </Button>
        </div>
      </header>

      {/* The gutter is reserved: the list scroller's styled (non-overlay)
          WebKit scrollbar otherwise takes its width only while the content
          overflows, which the longitude-only rows do and declination does
          not, so every column would shift on the mode switch. */}
      <div className={cn(LIST_PANE_CLASSES.scroller, "[scrollbar-gutter:stable]")}>
        <div className="grid gap-[var(--aries-pane-control-gap-y)] border-b border-border px-[var(--aries-pane-header-compact-padding-x)] py-[var(--aries-pane-header-padding-y)]">
          <SegmentedSetting
            label={t("ephem.mode")}
            value={view.mode}
            options={[
              { value: "longitude", label: t("ephem.longitude") },
              { value: "declination", label: t("ephem.declination") },
            ]}
            onChange={(next) => set(ephemerisModePatch(planets, view, next))}
          />
        </div>

        <ConfigSection sectionId="ephemeris.planets" title={t("ephem.planets")} defaultOpen>
          <SelectionActions
            noneDisabled={noPlanetShown}
            onNone={() => set(ephemerisNoPlanetsPatch(planets))}
            defaultDisabled={planetsAtDefault}
            onDefault={() => set(ephemerisPlanetsResetPatch())}
          />
          <div className="grid grid-cols-2 gap-x-2">
            {planets.map((planet) => (
              <PickRow
                key={planet.id}
                checked={Boolean(visible[planet.id])}
                title={soloTitle}
                onPick={(checked, solo) => set({ visibleOverrides: ephemerisPickPatch(planetIds, visible, planet.id, checked, solo) })}
              >
                <span className="font-symbols" style={{ color: planet.color }}>{planet.glyph}</span>
                <span className="truncate">{planet.label}</span>
              </PickRow>
            ))}
          </div>
        </ConfigSection>

        {asteroids.length > 0 ? (
          <ConfigSection sectionId="ephemeris.asteroids" title={t("chartmenu.asteroids")} >
            <SelectionActions noneDisabled={noAsteroidShown} onNone={() => set({ visibleAsteroids: {} })} />
            <div className="grid grid-cols-2 gap-x-2">
              {asteroids.map((asteroid) => (
                <PickRow
                  key={asteroid.id}
                  checked={Boolean(asteroidsShown[asteroid.id])}
                  title={soloTitle}
                  onPick={(checked, solo) =>
                    set({ visibleAsteroids: ephemerisPickPatch(asteroidIds, asteroidsShown, asteroid.id, checked, solo) })}
                >
                  <span className="truncate">{asteroid.label}</span>
                </PickRow>
              ))}
            </div>
          </ConfigSection>
        ) : null}

        {longitude && catalog.radixPoints.length > 0 ? (
          <ConfigSection sectionId="ephemeris.radix" title={t("ephem.radix")} defaultOpen>
            {toggle("showRadix", t("ephem.radixLines"))}
            <SelectionActions
              noneDisabled={!view.showRadix || noPointShown}
              onNone={() => set(ephemerisNoRadixPointsPatch(catalog.radixPoints))}
              defaultDisabled={!view.showRadix || pointsAtDefault}
              onDefault={() => set(ephemerisRadixPointsResetPatch())}
            />
            {POINT_GROUPS.map((group) => {
              const points = catalog.radixPoints.filter(group.match);
              if (points.length === 0) return null;
              const shown = points.filter((p) => pointsShown[p.key]).length;
              return (
                <div key={group.id} className="grid">
                  <ToggleRow
                    checked={shown === points.length}
                    label={t(group.labelKey)}
                    disabled={!view.showRadix}
                    onChange={(checked) => setPoints(points, checked)}
                  />
                  <div className="grid grid-cols-2 gap-x-2 pl-4">
                    {points.map((point) => (
                      <PickRow
                        key={point.key}
                        checked={Boolean(pointsShown[point.key])}
                        disabled={!view.showRadix}
                        title={soloTitle}
                        onPick={(checked, solo) =>
                          set({ radixPointOverrides: ephemerisPickPatch(pointKeys, pointsShown, point.key, checked, solo) })}
                      >
                        <span aria-hidden className="shrink-0">
                          {point.parts.map((part, i) => (
                            <span key={i} className={part.font === "morinus" ? "font-symbols" : undefined}>{part.text}</span>
                          ))}
                        </span>
                        <span className="truncate">{point.label}</span>
                      </PickRow>
                    ))}
                  </div>
                </div>
              );
            })}
          </ConfigSection>
        ) : null}

        <ConfigSection sectionId="ephemeris.events" title={t("ephem.events")} defaultOpen>
          {toggle("showChartEvents", t("ephem.showEvents"))}
          {toggle("showEventTimeline", t("ephem.showTimeline"))}
          {catalog.eventTags.length > 0 ? (
            <div className="grid border-t border-border/70 pt-[var(--aries-pane-control-gap-y)]">
              {catalog.eventTags.map((tag) => (
                <PickRow
                  key={tag.id}
                  checked={!hiddenTags.has(tag.id)}
                  title={soloTitle}
                  onPick={(checked, solo) =>
                    set(ephemerisEventTagPickPatch(view.hiddenEventTags, catalog.eventTags, tag.id, checked, solo))}
                >
                  <EphemerisEventTagLabel tag={tag} />
                </PickRow>
              ))}
            </div>
          ) : null}
        </ConfigSection>

        <ConfigSection sectionId="ephemeris.time-lords" title={t("settings.tabTimeLords")} defaultOpen>
          {EPHEMERIS_TIME_LORDS.map(({ setting, labelKey }) => (
            <React.Fragment key={setting}>{toggle(setting, t(labelKey))}</React.Fragment>
          ))}
          {toggle("timeLordsAbove", t("ephem.timeLordsAbove"))}
          <fieldset className="grid">
            <legend className="px-1 text-[length:var(--aries-font-size-small)] text-muted-foreground">{t("ephem.periodColors")}</legend>
            {EPHEMERIS_TIME_LORD_COLORS.map((m) => (
              <label
                key={m}
                className="flex min-h-7 items-center gap-2 px-1 text-[length:var(--aries-font-size-small)] hover:bg-[color:var(--aries-surface-subtle)]"
              >
                <input
                  type="radio"
                  name={`ephemeris-period-colors-${documentId}`}
                  checked={view.timeLordColors === m}
                  onChange={() => set({ timeLordColors: m })}
                  className="size-3.5 accent-[color:var(--aries-accent)]"
                />
                <span>{t(EPHEMERIS_TIME_LORD_COLOR_LABEL_KEYS[m])}</span>
              </label>
            ))}
          </fieldset>
          <label className="grid gap-1 px-1 py-1 text-[length:var(--aries-font-size-small)]">
            <span className="text-muted-foreground">{t("ephem.timeLordFill")}</span>
            <span className="grid grid-cols-[1fr_3.5rem] items-center gap-2">
              <input
                type="range"
                min={0}
                max={EPHEMERIS_TIME_LORD_FILL_MAX}
                step={1}
                value={view.timeLordFill}
                onChange={(event) => set({ timeLordFill: Number(event.target.value) })}
                aria-label={t("ephem.timeLordFill")}
                className="h-2 w-full [accent-color:var(--aries-text-primary)]"
              />
              <output className="text-right tabular-nums text-[color:var(--aries-text-muted)]">
                {percent.format(view.timeLordFill / 100)}
              </output>
            </span>
          </label>
          {view.showCircumambulation ? (
            <label className="grid gap-1 px-1 py-1 text-[length:var(--aries-font-size-small)]">
              <span className="text-muted-foreground">{t("ephem.pdOrb")}</span>
              <span className="grid grid-cols-[1fr_3.5rem] items-center gap-2">
                <input
                  type="range"
                  min={0}
                  max={EPHEMERIS_PD_ORB_MONTHS_MAX}
                  step={1}
                  value={view.pdOrbMonths}
                  onChange={(event) => set({ pdOrbMonths: Number(event.target.value) })}
                  aria-label={t("ephem.pdOrb")}
                  className="h-2 w-full [accent-color:var(--aries-text-primary)]"
                />
                <output className="text-right tabular-nums text-[color:var(--aries-text-muted)]">
                  {t("ephem.pdOrbMonths", { months: String(view.pdOrbMonths) })}
                </output>
              </span>
            </label>
          ) : null}
          {view.showZodiacalReleasing ? (
            <fieldset className="grid">
              <legend className="px-1 text-[length:var(--aries-font-size-small)] text-muted-foreground">{t("ephem.zrSubPeriods")}</legend>
              {EPHEMERIS_ZR_DEPTHS.map((d) => (
                <label
                  key={d}
                  className="flex min-h-7 items-center gap-2 px-1 text-[length:var(--aries-font-size-small)] hover:bg-[color:var(--aries-surface-subtle)]"
                >
                  <input
                    type="radio"
                    name={`ephemeris-zr-depth-${documentId}`}
                    checked={view.zrDepth === d}
                    onChange={() => set({ zrDepth: d })}
                    className="size-3.5 accent-[color:var(--aries-accent)]"
                  />
                  <span>{t(EPHEMERIS_ZR_DEPTH_LABEL_KEYS[d], { level: String(d) })}</span>
                </label>
              ))}
            </fieldset>
          ) : null}
        </ConfigSection>

        <ConfigSection sectionId="ephemeris.layers" title={t("ephem.layers")} defaultOpen>
          {toggle("converseTransits", t("ephem.converseTransits"))}
          {toggle("showNowLine", t("ephem.showNowLine"))}
          {longitude ? (
            <>
              {toggle("showRadixBands", t("ephem.radixOrbBands"), !view.showRadix)}
              {toggle("colorRadixBands", t("ephem.colorRadixBands"), !view.showRadix || !view.showRadixBands)}
              {toggle("showRadixReadingGlyphs", t("ephem.radixReadingGlyphs"), !view.showRadix || !view.showNowLine)}
              {toggle("colorRadixLabels", t("ephem.colorRadixLabels"), !view.showRadix)}
              {toggle("showPlanetContacts", t("ephem.planetContacts"))}
              {toggle("showFastContacts", t("ephem.fastContacts"), !view.showRadix && !view.showPlanetContacts)}
            </>
          ) : (
            <>
              {toggle("showEquator", t("ephem.showEquator"))}
              {toggle("showOutOfBoundsRange", t("ephem.showOutOfBoundsRange"))}
              {toggle("showSignBands", t("ephem.showSignBands"))}
            </>
          )}
        </ConfigSection>

        <ConfigSection sectionId="ephemeris.look" title={t("ephem.look")}>
          <fieldset className="grid">
            <legend className="px-1 text-[length:var(--aries-font-size-small)] text-muted-foreground">{t("ephem.colors")}</legend>
            {EPHEMERIS_INK_MODES.map((m) => (
              <label
                key={m}
                className="flex min-h-7 items-center gap-2 px-1 text-[length:var(--aries-font-size-small)] hover:bg-[color:var(--aries-surface-subtle)]"
              >
                <input
                  type="radio"
                  name={`ephemeris-ink-${documentId}`}
                  checked={view.inkMode === m}
                  onChange={() => set({ inkMode: m })}
                  className="size-3.5 accent-[color:var(--aries-accent)]"
                />
                <span>{t(INK_LABEL_KEYS[m])}</span>
              </label>
            ))}
          </fieldset>
          {longitude ? (
            <SegmentedSetting<`${EphemerisModulus}`>
              label={t("ephem.modulus")}
              value={`${view.modulus}`}
              options={EPHEMERIS_MODULI.map((m) => ({ value: `${m}` as `${EphemerisModulus}`, label: `${m}°` }))}
              onChange={(next) => set({ modulus: Number(next) as EphemerisModulus })}
            />
          ) : null}
          {toggle("showGrid", t("ephem.showGrid"))}
          {longitude ? toggle("showIngresses", t("ephem.showIngresses")) : null}
          {toggle("showLunations", t("ephem.showLunations"))}
          {toggle("mirrored", t("ephem.labelsOnRight"))}
          {toggle("hoverLineColors", t("ephem.hoverLineColors"))}
        </ConfigSection>
      </div>
    </div>
  );
}
