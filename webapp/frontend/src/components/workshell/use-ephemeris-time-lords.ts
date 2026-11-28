// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later

import * as React from "react";

import type { EphemerisTimeLordLane } from "@/lib/chart/ephemeris-time-lords";
import { fetchEphemerisTimeLordPeriods, type EphemerisTimeLordPayload, type EphemerisTimeLordTechnique } from "@/lib/daemon/client";
import { useT } from "@/lib/i18n/i18n";
import { useDaemonWorkspaceStore } from "@/stores/daemon-workspace-store";
import { EPHEMERIS_TIME_LORDS, type EphemerisViewSettings } from "@/stores/ephemeris-view-store";
import { useThemeStore } from "@/stores/theme-store";

const cache = new Map<string, { revision: string; payload: EphemerisTimeLordPayload }>();

function useTimeLordData(documentId: string, technique: EphemerisTimeLordTechnique, enabled: boolean, revision: string) {
  const key = `${documentId}:${technique}`;
  const [, repaint] = React.useReducer((value: number) => value + 1, 0);
  React.useEffect(() => {
    if (!enabled || cache.get(key)?.revision === revision) return;
    const controller = new AbortController();
    void fetchEphemerisTimeLordPeriods(documentId, technique, controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        cache.delete(key);
        cache.set(key, { revision, payload });
        if (cache.size > 48) cache.delete(cache.keys().next().value!);
        repaint();
      })
      .catch((err) => {
        if (!controller.signal.aborted) console.error("[ephemeris-time-lords]", technique, err);
      });
    return () => controller.abort();
  }, [documentId, enabled, key, revision, technique]);
  return enabled ? cache.get(key)?.payload : undefined;
}

export function useEphemerisTimeLords(
  documentId: string,
  radixDocumentId: string | null,
  radixRevision: number,
  view: EphemerisViewSettings,
): readonly EphemerisTimeLordLane[] {
  const t = useT();
  const optionsKey = useDaemonWorkspaceStore((s) => s.lastRetainedDataOptionsChange?.retainedListDataKey);
  // The zodiacal releasing start sign is the one chart-owned choice a lane
  // shares with its list; every other Time Lord choice is a shared option
  // and reaches each lane through the options data key above.
  const zrBinding = useDaemonWorkspaceStore((s) => JSON.stringify(
    s.documents.find((doc) => doc.documentId === radixDocumentId)?.zodiacalReleasingPeriodBinding ?? null,
  ));
  const significator = useDaemonWorkspaceStore((s) =>
    s.documents.find((doc) => doc.documentId === radixDocumentId)?.circumambulationSignificator?.id ?? "default:asc",
  );
  // Ruler colours are the radix glyph colours: the planet/dignity colour mode
  // and its palette (Settings, in the ephemeris payload key; or the active
  // style's chart base) pick each ruler's role, so a mode change refetches.
  // A palette change alone keeps the roles and only repaints (new style).
  const colorKey = useDaemonWorkspaceStore((s) => s.lastOptionsChange?.ephemerisDataKey);
  const profilePlanetColors = useThemeStore((s) => s.theme?.profileOverrides?.chartData?.usePlanetColors);
  const revision = `${radixDocumentId}|${radixRevision}|${optionsKey}|${colorKey}|${profilePlanetColors}`;
  const releasing = useTimeLordData(documentId, "zodiacal_releasing", view.showZodiacalReleasing, `${revision}|${zrBinding}`);
  const profections = useTimeLordData(documentId, "profections", view.showProfections, revision);
  const circumambulation = useTimeLordData(documentId, "circumambulation", view.showCircumambulation, `${revision}|${significator}`);
  const vimshottari = useTimeLordData(documentId, "vimshottari", view.showVimshottari, revision);
  const decennials = useTimeLordData(documentId, "decennials", view.showDecennials, revision);
  const firdaria = useTimeLordData(documentId, "firdaria", view.showFirdaria, revision);
  return React.useMemo(() => {
    const sources = { zodiacal_releasing: releasing, profections, circumambulation, vimshottari, decennials, firdaria };
    return EPHEMERIS_TIME_LORDS.flatMap((entry) => {
      const { technique, labelKey, shortLabelKey } = entry;
      const middleLabelKey = "middleLabelKey" in entry ? entry.middleLabelKey : undefined;
      const payload = sources[technique];
      if (!payload?.periods.length) return [];
      // A from-point named by a catalog key (a Vimshottari nakshatra) reads in the UI language.
      const from = payload.fromPoint;
      const fromPoint = from?.labelKey ? { ...from, label: t(from.labelKey) } : from;
      return [{ technique, label: t(labelKey), ...(middleLabelKey ? { middleLabel: t(middleLabelKey) } : {}), shortLabel: t(shortLabelKey), ...payload, fromPoint }];
    });
  }, [circumambulation, decennials, firdaria, profections, releasing, t, vimshottari]);
}
