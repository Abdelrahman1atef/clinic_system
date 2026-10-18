import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act } from '@testing-library/react';
import ThemeSync from '../../layout/ThemeSync';
import * as usersApi from '../../api/users';
import { THEME_STORAGE_KEY } from '../../components/ui';
import { flushPreferences, getPreference, resetPreferences, setPreference } from '../../preferences/store';
import { adminUser } from '../mocks/api';
import { renderAnonymous, renderPage } from '../render';

const html = () => document.documentElement;

/** 030 (MVP v1.25 §3 T3, T6; FR-011, FR-013, FR-014, FR-016). */
describe('<ThemeSync>', () => {
  beforeEach(() => {
    resetPreferences();
    localStorage.clear();
    html().dataset.theme = 'light';
    vi.mocked(usersApi.updateMyPreferences).mockClear();
  });

  it('applies the signed-in user’s theme and remembers it for the first paint', () => {
    renderPage(<ThemeSync />, { user: { ...adminUser, preferences: { theme: 'dark' } } });
    expect(html().dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('uses System for someone who never chose', () => {
    renderPage(<ThemeSync />, { user: { ...adminUser, preferences: {} } });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
  });

  it('leaves a signed-out page in the theme this browser last used', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    html().dataset.theme = 'dark';
    renderAnonymous(<ThemeSync />);
    expect(html().dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('follows a change made in the menu at once', () => {
    renderPage(<ThemeSync />, { user: { ...adminUser, preferences: { theme: 'light' } } });
    act(() => setPreference('theme', 'dark'));
    expect(html().dataset.theme).toBe('dark');
  });

  it('takes a choice made in another tab without sending it again', async () => {
    renderPage(<ThemeSync />, { user: { ...adminUser, preferences: { theme: 'light' } } });
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }));
    });
    expect(html().dataset.theme).toBe('dark');
    expect(getPreference('theme')).toBe('dark');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).not.toHaveBeenCalled();
  });

  it('never saves the theme to the staff member during a support session', async () => {
    const user = { ...adminUser, preferences: { theme: 'light' as const }, support_session: { id: 's1', mode: 'full' as const, operator_name: 'Sam', ends_at: new Date(Date.now() + 600_000).toISOString() } };
    renderPage(<ThemeSync />, { user });
    act(() => setPreference('theme', 'dark'));
    expect(html().dataset.theme).toBe('dark');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).not.toHaveBeenCalled();
  });
});
