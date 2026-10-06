import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import * as usersApi from '../../api/users';
import {
  cleanPreferences, flushPreferences, getPreference, hydratePreferences, migrateLegacyPreferences, refreshPreferences,
  resetPreferences, setPreference, usePreference,
} from '../../preferences/store';

/** 014 research R5 — FR-045…FR-047. */
describe('preferences store', () => {
  beforeEach(() => {
    resetPreferences();
    localStorage.clear();
    vi.mocked(usersApi.updateMyPreferences).mockClear();
    vi.mocked(usersApi.getMyPreferences).mockClear();
  });

  it('serves the defaults until the account says otherwise', () => {
    expect(getPreference('tooth_label_mode')).toBe('universal');
    expect(getPreference('chart_work_view')).toBe('both');
    expect(getPreference('last_booking_source')).toBe('walk_in');
    expect(getPreference('time_format')).toBe('12h');
    hydratePreferences({ tooth_label_mode: 'fdi', last_booking_source: 'bogus' });
    expect(getPreference('tooth_label_mode')).toBe('fdi');
    expect(getPreference('last_booking_source')).toBe('walk_in');
  });

  it('016: chart_style defaults to basic, an unknown stored value reads as basic and a change notifies subscribers', () => {
    expect(getPreference('chart_style')).toBe('basic');
    hydratePreferences({ chart_style: 'fancy' } as never);
    expect(getPreference('chart_style')).toBe('basic');
    const { result } = renderHook(() => usePreference('chart_style'));
    expect(result.current).toBe('basic');
    act(() => setPreference('chart_style', 'advanced'));
    expect(result.current).toBe('advanced');
  });

  it('keeps only known keys with allowed values', () => {
    expect(cleanPreferences({ tooth_label_mode: 'palmer', chart_work_view: 'x', other: 1 })).toEqual({ tooth_label_mode: 'palmer' });
    expect(cleanPreferences(null)).toEqual({});
  });

  it('sends quick successive changes as one request', async () => {
    hydratePreferences({});
    setPreference('tooth_label_mode', 'fdi');
    setPreference('chart_work_view', 'planned');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenCalledTimes(1);
    expect(usersApi.updateMyPreferences).toHaveBeenCalledWith({ tooth_label_mode: 'fdi', chart_work_view: 'planned' });
  });

  it('keeps the chosen value when saving fails (FR-047)', async () => {
    hydratePreferences({});
    vi.mocked(usersApi.updateMyPreferences).mockRejectedValueOnce(new Error('offline'));
    setPreference('last_booking_source', 'phone');
    await flushPreferences();
    expect(getPreference('last_booking_source')).toBe('phone');
  });

  it('does not call the server when signed out', async () => {
    setPreference('tooth_label_mode', 'fdi');
    await flushPreferences();
    expect(getPreference('tooth_label_mode')).toBe('fdi');
    expect(usersApi.updateMyPreferences).not.toHaveBeenCalled();
  });

  it('writes the value into the stored session user so a reload keeps it', () => {
    localStorage.setItem('user', JSON.stringify({ id: 'u1', preferences: {} }));
    hydratePreferences({});
    setPreference('chart_work_view', 'existing');
    expect(JSON.parse(localStorage.getItem('user')!).preferences).toEqual({ chart_work_view: 'existing' });
  });

  it('moves pre-014 browser values to the account once, never over an account value, and removes the old keys', async () => {
    localStorage.setItem('dental.labelMode', 'palmer');
    localStorage.setItem('dental.workView', 'planned');
    hydratePreferences({ chart_work_view: 'existing' });
    migrateLegacyPreferences();
    expect(getPreference('tooth_label_mode')).toBe('palmer');
    expect(getPreference('chart_work_view')).toBe('existing');
    expect(localStorage.getItem('dental.labelMode')).toBeNull();
    expect(localStorage.getItem('dental.workView')).toBeNull();
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenCalledWith({ tooth_label_mode: 'palmer' });
  });

  describe('021 typed preferences (data-model Preferences)', () => {
    const CUSTOM = (['ur_b', 'ul_b', 'ul_o', 'ur_o', 'll_o', 'lr_o', 'lr_b', 'll_b'] as const).map((segment) => ({ segment, direction: 'md' as const }));

    it('serves the documented defaults', () => {
      expect(getPreference('perio_probing_order')).toBe('standard');
      expect(getPreference('perio_entry_mode')).toBe('passes');
      expect(getPreference('perio_indices')).toEqual([]);
      expect(getPreference('perio_graph_mirror')).toBe(false);
      expect(getPreference('hide_wisdom_teeth')).toBe(false);
      expect(getPreference('chart_layers')).toEqual(['ortho']);
      expect(getPreference('chart_summary_grouping')).toBe('quadrant');
      expect(getPreference('voice_dictation')).toBe(false);
      expect(getPreference('sidebar_collapsed')).toBe(false);
      expect(getPreference('perio_probing_custom')).toBeNull();
    });

    it('keeps booleans, subsets and a complete custom order; drops anything else', () => {
      expect(
        cleanPreferences({
          perio_probing_order: 'bern', perio_entry_mode: 'pairs', perio_indices: ['plaque', 'recession'], perio_graph_mirror: true,
          hide_wisdom_teeth: false, chart_layers: [], chart_summary_grouping: 'sextant', voice_dictation: true, sidebar_collapsed: true,
          perio_probing_custom: CUSTOM,
        })
      ).toEqual({
        perio_probing_order: 'bern', perio_entry_mode: 'pairs', perio_indices: ['plaque', 'recession'], perio_graph_mirror: true,
        hide_wisdom_teeth: false, chart_layers: [], chart_summary_grouping: 'sextant', voice_dictation: true, sidebar_collapsed: true,
        perio_probing_custom: CUSTOM,
      });
      expect(
        cleanPreferences({
          perio_probing_order: 'zigzag', perio_indices: ['plaque', 'tartar'], perio_graph_mirror: 'yes', chart_layers: 'ortho',
          chart_summary_grouping: 'arch', voice_dictation: 1, perio_probing_custom: CUSTOM.slice(0, 7),
        })
      ).toEqual({});
      expect(cleanPreferences({ chart_layers: ['pulp', 'pulp'] })).toEqual({});
      expect(cleanPreferences({ perio_probing_custom: [...CUSTOM.slice(0, 7), { segment: 'ur_b', direction: 'dm' }] })).toEqual({});
      expect(cleanPreferences({ perio_probing_custom: CUSTOM.map((s) => ({ ...s, direction: 'up' })) })).toEqual({});
    });

    it('saves a boolean and a subset, and treats an equal list as no change', async () => {
      hydratePreferences({ chart_layers: ['pulp', 'bone'] });
      setPreference('chart_layers', ['pulp', 'bone']);
      await flushPreferences();
      expect(usersApi.updateMyPreferences).not.toHaveBeenCalled();

      setPreference('hide_wisdom_teeth', true);
      setPreference('chart_layers', ['bone']);
      setPreference('perio_probing_custom', CUSTOM);
      await flushPreferences();
      expect(usersApi.updateMyPreferences).toHaveBeenCalledWith({ hide_wisdom_teeth: true, chart_layers: ['bone'], perio_probing_custom: CUSTOM });
      expect(getPreference('chart_layers')).toEqual(['bone']);
    });

    it('refuses a value outside the rules without touching the stored one', () => {
      hydratePreferences({ perio_indices: ['plaque'] });
      setPreference('perio_indices', ['plaque', 'tartar'] as never);
      setPreference('voice_dictation', 'on' as never);
      expect(getPreference('perio_indices')).toEqual(['plaque']);
      expect(getPreference('voice_dictation')).toBe(false);
    });

    it('hands subscribers the same list until it changes', () => {
      hydratePreferences({ chart_layers: ['pulp'] });
      const { result, rerender } = renderHook(() => usePreference('chart_layers'));
      const first = result.current;
      rerender();
      expect(result.current).toBe(first);
      const fallback = renderHook(() => usePreference('perio_indices'));
      const empty = fallback.result.current;
      fallback.rerender();
      expect(fallback.result.current).toBe(empty);
      act(() => setPreference('chart_layers', ['pulp', 'ortho']));
      expect(result.current).toEqual(['pulp', 'ortho']);
    });
  });

  it("refreshes from the account after a restore and ignores a malformed answer", async () => {
    hydratePreferences({ tooth_label_mode: 'universal' });
    vi.mocked(usersApi.getMyPreferences).mockResolvedValueOnce({ tooth_label_mode: 'fdi' });
    await refreshPreferences();
    expect(getPreference('tooth_label_mode')).toBe('fdi');
    vi.mocked(usersApi.getMyPreferences).mockResolvedValueOnce(undefined as never);
    await refreshPreferences();
    expect(getPreference('tooth_label_mode')).toBe('fdi');
  });
});
