'use client';
// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { chooseThemeWheelStyle, enqueueWheelPresetWrite, revertThemeWheel, waitForWheelPresetWrites } from '@/lib/daemon/wheel-preset-sync';
import { drainStyleDraftLane } from '@/lib/style-lab/style-draft-lane';
import type { WheelTypographyProfile } from '@/lib/chart/wheel-render-style';
import { wheelStyleDisplayId } from '@/lib/chart/wheel-style-menu';
import { fetchWheelPresets, mutateWheelPreset, WheelPresetApiError, type WheelPresetMutation } from '@/lib/daemon/wheel-presets-client';
import { useT } from '@/lib/i18n/i18n';
import { useDaemonWorkspaceStore } from '@/stores/daemon-workspace-store';
import { unsentWheelEdits, useChartStyleEditorStore, wheelPresetAppearanceEdits } from '@/stores/chart-style-editor-store';

let wheelPresetTransitions = 0;

/** Choosing a style and Revert (theme draft writes) or Delete (the catalog). */
type RowAction = 'select' | 'revert' | 'delete';

/** The Style Lab's wheel-style row. Named styles are templates: choosing
 * one copies it into the active theme's wheel for this wheel type through
 * the one lane. "Save wheel as style…" lives in the theme menu. One Revert
 * per wheel type returns the wheel to what it was built from (the style it
 * came from, the shipped theme's wheel, or the factory wheel), also through
 * the lane; Delete changes the catalog only. */
export function WheelPresetControls({profile}: {profile: WheelTypographyProfile}) {
  const t = useT();
  const presets = useChartStyleEditorStore(state => state.wheelPresetState);
  const pending = useChartStyleEditorStore(state => (() => {
    const unsent = unsentWheelEdits(state, profile);
    return Object.keys(unsent.wheelGeometry).length > 0 || Object.keys(unsent.wheelCompositions).length > 0;
  })());
  const gesture = useChartStyleEditorStore(state => state.gestureStart);
  const appearanceDirty = useChartStyleEditorStore(state =>
    Object.keys(wheelPresetAppearanceEdits(state, profile)).length > 0);
  const [pendingAction, setPendingAction] = useState<RowAction | null>(null);
  const busy = pendingAction !== null;
  const notifiedRevision = useDaemonWorkspaceStore(state => state.lastOptionsChange?.wheelPresetRevision);
  const [failure, setFailure] = useState<'error' | 'conflict' | null>(null);
  const context = useRef({profile, generation: 0});
  useLayoutEffect(() => {
    if (context.current.profile !== profile) {
      context.current = {profile, generation: context.current.generation + 1};
    }
  }, [profile]);
  const selected = presets?.activePresets?.[profile] ?? presets?.presets.find(item => item.id === presets.selected[profile]);
  const choices = presets?.presets ?? [];
  const selectedId = selected ? wheelStyleDisplayId(selected.id, profile, selected.overrides) : presets?.selected[profile] ?? '';
  const listed = Boolean(selected && presets?.presets.some(item => item.id === selected.id));
  const dirty = Boolean(presets?.drafts[profile]?.dirty) || pending || appearanceDirty;
  const revertable = Boolean(presets?.drafts[profile]?.revertable) || pending || appearanceDirty;
  const recordFailure = useCallback((error: unknown) => {
    setFailure(error instanceof WheelPresetApiError && error.status === 409 ? 'conflict' : 'error');
  }, []);

  const flush = useCallback(async () => {
    await drainStyleDraftLane();
    setFailure(null);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await flush();
      const result = await fetchWheelPresets();
      if (!cancelled) useChartStyleEditorStore.getState().acceptWheelPresets(result);
    })().catch(error => { if (!cancelled) recordFailure(error); });
    return () => { cancelled = true; };
  }, [flush, profile, recordFailure]);

  useEffect(() => {
    if (gesture || notifiedRevision == null || notifiedRevision <= (presets?.revision ?? -1)) return;
    let cancelled = false;
    void (async () => {
      // The mutation reply already contains this revision. Its broadcast can
      // arrive first; do not turn that acknowledgement into another GET.
      await waitForWheelPresetWrites();
      if (cancelled || notifiedRevision <= (useChartStyleEditorStore.getState().wheelPresetState?.revision ?? -1)) return;
      const result = await fetchWheelPresets();
      if (!cancelled) useChartStyleEditorStore.getState().acceptWheelPresets(result);
    })().catch(error => { if (!cancelled) recordFailure(error); });
    return () => { cancelled = true; };
  }, [gesture, notifiedRevision, presets?.revision, profile, recordFailure]);

  useEffect(() => () => {
    context.current.generation += 1;
    void flush().catch(recordFailure);
  }, [flush, recordFailure]);

  const perform = async (action: RowAction, extras: Pick<WheelPresetMutation, 'presetId'> = {}) => {
    if (gesture || busy) return;
    const generation = context.current.generation;
    setPendingAction(action);
    wheelPresetTransitions += 1;
    useChartStyleEditorStore.setState({geometryTransition: true});
    try {
      await flush();
      if (action === 'select') {
        const current = useChartStyleEditorStore.getState().wheelPresetState;
        if (!current || !extras.presetId || context.current.generation !== generation) return;
        await chooseThemeWheelStyle(extras.presetId, profile);
        if (context.current.generation === generation) setFailure(null);
        return;
      }
      if (action === 'revert') {
        await revertThemeWheel(profile);
        if (context.current.generation === generation) setFailure(null);
        return;
      }
      await enqueueWheelPresetWrite(async () => {
        const current = useChartStyleEditorStore.getState().wheelPresetState;
        if (!current || context.current.generation !== generation) return;
        await mutateWheelPreset({action, layout: profile,
          baseRevision: current.revision, ...extras}).then(result => {
          // Catalog only: no theme changes.
          useChartStyleEditorStore.getState().acceptWheelPresets(result);
          if (context.current.generation === generation) setFailure(null);
        });
      });
    } catch (error) { recordFailure(error); }
    finally {
      wheelPresetTransitions -= 1;
      useChartStyleEditorStore.setState({geometryTransition: wheelPresetTransitions > 0});
      setPendingAction(null);
    }
  };
  const buttonClass = 'inline-flex h-7 items-center gap-1 rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-inspector-divider-color)] px-2 disabled:opacity-30';
  return <section className="mb-2 space-y-1 text-[length:var(--aries-font-size-small)]">
    <label className="flex items-center gap-2">
      <span>{t('wheelPreset.title')}</span>
      <select data-aries-surface="control" className="min-w-0 flex-1 bg-transparent" value={selectedId}
        disabled={busy || Boolean(gesture) || !presets} aria-label={t('wheelPreset.title')}
        onChange={event => void perform('select', {presetId: event.target.value})}>
        {selected && !choices.some(item => item.id === selectedId) && <option value={selected.id}>{t('wheelPreset.custom')}</option>}
        {!presets && <option value="">{t('styleLab.status.connecting')}</option>}
        {choices.filter(item => item.layout === profile).map(item => <option key={item.id} value={item.id}>
          {item.id === `factory.${item.layout}` ? t(`styleLab.variant.${item.layout}`)
            : item.name}{item.id === selectedId && dirty ? ' *' : ''}
        </option>)}
      </select>
    </label>
    <div className="flex flex-wrap gap-1">
      <button type="button" className={buttonClass} disabled={busy || Boolean(gesture) || !revertable}
        onClick={() => void perform('revert')}><RotateCcw size={12} />{t('wheelPreset.revert')}</button>
      <button type="button" className={buttonClass} disabled={busy || !selected || !listed || selected.factory}
        title={t('wheelPreset.delete')} aria-label={t('wheelPreset.delete')}
        onClick={() => void perform('delete', {presetId: selected?.id})}><Trash2 size={12} /></button>
    </div>
    {failure && <div role="status" className="flex items-center gap-2">
      <span>{t(`wheelPreset.${failure}`)}</span>
      <button type="button" className={buttonClass} disabled={busy} onClick={() => {
        const generation = context.current.generation;
        void fetchWheelPresets().then(result => {
          const currentContext = context.current.generation === generation;
          useChartStyleEditorStore.getState().acceptWheelPresets(result);
          if (currentContext) setFailure(null);
        }).catch(recordFailure);
      }}>{t('wheelPreset.retry')}</button>
    </div>}
  </section>;
}
