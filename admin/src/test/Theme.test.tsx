import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { THEME_STORAGE_KEY } from '@clinic/ui';
import { renderPage, owner } from './render';
import { switchLanguage } from './setup';
import ThemeMenu from '../layout/ThemeMenu';
import MyAccount from '../pages/MyAccount';
import * as authApi from '../api/auth';
import * as passkeyApi from '../api/passkeys';

vi.mock('../api/passkeys');
vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return { ...actual, setTheme: vi.fn() };
});

const html = () => document.documentElement;

/** 030 (MVP v1.25 §3 T3; FR-009, FR-010, FR-016): the operator's console theme. */
describe('console theme', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    localStorage.clear();
    html().dataset.theme = 'light';
    vi.mocked(authApi.setTheme).mockImplementation(async (theme) => ({ theme }));
    vi.mocked(passkeyApi.isSupported).mockReturnValue(false);
    vi.mocked(passkeyApi.list).mockResolvedValue([]);
  });

  it('applies the operator’s saved theme on sign-in and remembers it for the first paint', () => {
    renderPage(<ThemeMenu />, { admin: { ...owner, theme: 'dark' } });
    expect(html().dataset.theme).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark');
  });

  it('switches to Dark in two clicks from the header and saves it', async () => {
    const user = userEvent.setup();
    renderPage(<ThemeMenu />, { admin: { ...owner, theme: 'light' } });
    await user.click(screen.getByRole('button', { name: 'Change theme' }));
    const group = within(screen.getByRole('dialog')).getByRole('radiogroup', { name: 'Theme' });
    await user.click(within(group).getByRole('radio', { name: 'Dark' }));
    expect(html().dataset.theme).toBe('dark');
    expect(authApi.setTheme).toHaveBeenCalledWith('dark');
  });

  it('keeps the applied theme when saving fails', async () => {
    vi.mocked(authApi.setTheme).mockRejectedValue(new Error('offline'));
    const user = userEvent.setup();
    renderPage(<ThemeMenu />, { admin: { ...owner, theme: 'light' } });
    await user.click(screen.getByRole('button', { name: 'Change theme' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Dark' }));
    expect(html().dataset.theme).toBe('dark');
  });

  it('treats a missing theme as System', () => {
    renderPage(<ThemeMenu />, { admin: owner });
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('system');
  });

  it('leaves the page alone when signed out', () => {
    html().dataset.theme = 'dark';
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    renderPage(<ThemeMenu />, { admin: null });
    expect(screen.queryByRole('button', { name: 'Change theme' })).not.toBeInTheDocument();
    expect(html().dataset.theme).toBe('dark');
  });

  it('offers the same choice on My account', async () => {
    const user = userEvent.setup();
    renderPage(<MyAccount />, { admin: { ...owner, theme: 'system' } });
    const group = await screen.findByRole('radiogroup', { name: 'Theme' });
    expect(within(group).getByRole('radio', { name: 'System' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(group).getByRole('radio', { name: 'Light' }));
    expect(authApi.setTheme).toHaveBeenCalledWith('light');
  });
});
