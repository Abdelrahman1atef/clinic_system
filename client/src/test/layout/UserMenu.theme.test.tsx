import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UserMenu from '../../layout/UserMenu';
import ThemeSync from '../../layout/ThemeSync';
import * as usersApi from '../../api/users';
import { flushPreferences, resetPreferences } from '../../preferences/store';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';

vi.mock('../../api/auth');

/** 030 (FR-010, SC-002): the user menu offers Light / Dark / System; picking one is the second click. */
describe('<UserMenu> theme switch', () => {
  beforeEach(() => {
    resetPreferences();
    localStorage.clear();
    document.documentElement.dataset.theme = 'light';
    vi.mocked(usersApi.updateMyPreferences).mockClear();
  });

  it('turns the page dark in two clicks and saves the choice to the account', async () => {
    const user = userEvent.setup();
    renderPage(
      <>
        <ThemeSync />
        <UserMenu />
      </>,
      { user: { ...adminUser, preferences: { theme: 'light' } } }
    );
    await user.click(screen.getByRole('button', { name: /Admin User/ }));
    const menu = screen.getByRole('dialog');
    const group = within(menu).getByRole('radiogroup', { name: 'Theme' });
    expect(within(group).getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true');
    await user.click(within(group).getByRole('radio', { name: 'Dark' }));
    expect(document.documentElement.dataset.theme).toBe('dark');
    await flushPreferences();
    expect(usersApi.updateMyPreferences).toHaveBeenCalledWith({ theme: 'dark' });
  });
});
