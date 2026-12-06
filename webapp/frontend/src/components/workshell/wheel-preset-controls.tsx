'use client';
// Copyright (C) 2026 Max Lange
// SPDX-License-Identifier: AGPL-3.0-or-later
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { RotateCcw, Save, Trash2 } from 'lucide-react';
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

/** A failed wheel-style save shows the row's failure line; null clears it. */
export type WheelStyleSaveReport = (error: unknown) => void;

/** The Style Lab's wheel-style row. Named styles are templates: choosing
 * one copies it into the active theme's wheel for this wheel type through
 * the one lane. Save opens the panel's "Save wheel as style…" name form,
 * the same one the theme menu opens (catalog only); the panel renders it
 * in this row through `nameField`, under the row's buttons. One Revert
 * per wheel type returns the wheel to what it was built from (the style it
 * came from, the shipped theme's wheel, or the factory wheel), also through
 * the lane; Delete changes the catalog only. */
export function WheelPresetControls({profile, canSaveAsStyle, onSaveAsStyle, nameField}: {
  profile: WheelTypographyProfile;
  canSaveAsStyle: boolean;
  onSaveAsStyle: () => void;
  /** The panel's open wheel-style name form, given the row's failure report. */
  nameField?: (report: WheelStyleSaveReport) => ReactNode;
}) {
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
  const reportSave = useCallback<WheelStyleSaveReport>((error) => {
    if (error == null) setFailure(null);
    else recordFailure(error);
  }, [recordFailure]);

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
      <button type="button" className={buttonClass} disabled={busy || Boolean(gesture) || !canSaveAsStyle}
        onClick={onSaveAsStyle}><Save size={12} />{t('wheelPreset.saveAs')}</button>
      <button type="button" className={buttonClass} disabled={busy || !selected || !listed || selected.factory}
        title={t('wheelPreset.delete')} aria-label={t('wheelPreset.delete')}
        onClick={() => void perform('delete', {presetId: selected?.id})}><Trash2 size={12} /></button>
    </div>
    {nameField?.(reportSave)}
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

/** The wheel-style name field the panel renders in the row: the Style Lab
 * name form's input and buttons. Enter submits, Escape cancels. */
export function WheelStyleNameForm({value, canSubmit, inputRef, onChange, onSubmit, onCancel}: {
  value: string;
  canSubmit: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onChange: (value: string) => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  onCancel: () => void;
}) {
  const t = useT();
  return <form
    className="pt-1"
    onSubmit={event => {
      event.preventDefault();
      if (canSubmit && value.trim()) onSubmit(event);
    }}
    onKeyDown={event => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onCancel();
    }}
  >
    <input
      ref={inputRef}
      data-aries-control-appearance="local"
      autoFocus
      maxLength={80}
      value={value}
      aria-label={t('wheelPreset.name')}
      placeholder={t('wheelPreset.name')}
      className="h-8 w-full rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-inspector-divider-color)] bg-[var(--aries-inspector-background)] px-2 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-inspector-value-color)] outline-none focus:border-[color:var(--aries-inspector-interactive-color)]"
      onChange={event => onChange(event.currentTarget.value)}
    />
    <div className="mt-2 flex justify-end gap-1">
      <button
        type="button"
        className="inline-flex h-7 items-center rounded-[var(--aries-radius-control-compact)] px-2 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-inspector-muted-color)] hover:bg-[var(--aries-navbar-hover-bg)]"
        onClick={onCancel}
      >
        {t('styleLab.saveAs.cancel')}
      </button>
      <button
        type="submit"
        disabled={!canSubmit || !value.trim()}
        className="inline-flex h-7 items-center rounded-[var(--aries-radius-control-compact)] border border-[color:var(--aries-inspector-divider-color)] px-2 text-[length:var(--aries-font-size-small)] text-[color:var(--aries-inspector-title-color)] hover:bg-[var(--aries-navbar-hover-bg)] disabled:cursor-default disabled:opacity-30"
      >
        {t('wheelPreset.save')}
      </button>
    </div>
  </form>;
}
