import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import MyAccount from '../pages/MyAccount';
import * as passkeyApi from '../api/passkeys';

vi.mock('../api/passkeys');
vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return { ...actual, setTheme: vi.fn(), changePassword: vi.fn() };
});

describe('<MyAccount> password visibility', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
    vi.mocked(passkeyApi.isSupported).mockReturnValue(false);
    vi.mocked(passkeyApi.list).mockResolvedValue([]);
  });

  it('starts both password fields hidden and reveals each with its own control', async () => {
    renderPage(<MyAccount />, { admin: owner });
    const current = (await screen.findByLabelText(new RegExp(t('account.current_password')))) as HTMLInputElement;
    const next = screen.getByLabelText(new RegExp(t('account.new_password'))) as HTMLInputElement;
    expect(current.type).toBe('password');
    expect(next.type).toBe('password');

    await userEvent.type(next, 'NewStrong1');
    await userEvent.click(screen.getAllByRole('button', { name: t('ui.input.show_password') })[1]);
    expect(next.type).toBe('text');
    expect(next.value).toBe('NewStrong1');
    expect(current.type).toBe('password');
  });
});
