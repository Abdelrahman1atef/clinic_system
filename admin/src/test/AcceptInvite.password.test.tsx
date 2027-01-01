import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from './render';
import { switchLanguage, t } from './setup';
import AcceptInvite from '../pages/AcceptInvite';

vi.mock('../api/auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/auth')>();
  return { ...actual, acceptInvite: vi.fn() };
});

describe('<AcceptInvite> password visibility', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('starts both password fields hidden and reveals each with its own control', async () => {
    renderPage(<AcceptInvite />, { admin: null, route: '/invite?token=abcdef', path: '/invite' });
    const password = screen.getByLabelText(new RegExp(t('invite.password'))) as HTMLInputElement;
    const confirm = screen.getByLabelText(new RegExp(t('invite.confirm'))) as HTMLInputElement;
    expect(password.type).toBe('password');
    expect(confirm.type).toBe('password');

    await userEvent.type(password, 'Chosen-Pass1');
    await userEvent.click(screen.getAllByRole('button', { name: t('ui.input.show_password') })[0]);
    expect(password.type).toBe('text');
    expect(password.value).toBe('Chosen-Pass1');
    expect(confirm.type).toBe('password');
  });
});
