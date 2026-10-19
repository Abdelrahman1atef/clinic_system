import { describe, it, expect, vi, beforeEach } from 'vitest';
import * as usersApi from '../../api/users';
import {
  flushPreferences, getPreference, hydratePreferences, resetPreferences, setPreference, setPreferenceLocally, setPreferenceSaving,
} from '../../preferences/store';

/** 030 (MVP v1.25 §6 rule 9, FR-008, FR-013, FR-014). */
describe('theme preference in the store', () => {
  beforeEach(() => {
    resetPreferences();
    vi.mocked(usersApi.updateMyPreferences).mockClear();
  });

  it('defaults to System and keeps only light, dark or system', () => {
    expect(getPreference('theme')).toBe('system');
    hydratePreferences({ theme: 'purple' });
    expect(getPreference('theme')).toBe('system');
    hydratePreferences({ theme: 'dark' });
    expect(getPreference('theme')).toBe('dark');
  });

  it('saves a change to the account', async () => {
    hydratePreferences({});
    setPreference('theme', 'dark');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenCalledWith({ theme: 'dark' });
  });

  it('shows but never sends a change while saving is off (support session)', async () => {
    hydratePreferences({});
    setPreferenceSaving(false);
    setPreference('theme', 'dark');
    expect(getPreference('theme')).toBe('dark');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).not.toHaveBeenCalled();
  });

  it('drops a change queued before saving was turned off', async () => {
    hydratePreferences({});
    setPreference('theme', 'light');
    setPreferenceSaving(false);
    await flushPreferences();
    expect(usersApi.updateMyPreferences).not.toHaveBeenCalled();
  });

  it('takes a value from another tab without sending it again', async () => {
    hydratePreferences({});
    setPreferenceLocally('theme', 'dark');
    expect(getPreference('theme')).toBe('dark');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).not.toHaveBeenCalled();
  });
});
