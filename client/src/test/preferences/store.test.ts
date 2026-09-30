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
