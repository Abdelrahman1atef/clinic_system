import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Login from '../../pages/Login';
import AcceptInvitation from '../../pages/AcceptInvitation';
import * as authApi from '../../api/auth';
import * as publicApi from '../../api/public';
import { renderAnonymous } from '../render';
import { adminUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

vi.mock('../../api/auth', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/auth')>();
  return { ...original, login: vi.fn(), chooseMembership: vi.fn(), followHandoff: vi.fn(), quickLoginUsers: vi.fn(async () => []) };
});
vi.mock('../../api/public', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../api/public')>();
  return { ...original, tenantHost: vi.fn(), invitationInfo: vi.fn(), acceptInvitation: vi.fn() };
});

const choice = {
  choose: {
    token: 'tok',
    expires_in: 300,
    memberships: [
      { user_id: 'm1', organization: { id: 'o1', name: 'Smile Dental', name_ar: 'سمايل', slug: 'smile', has_logo: false, status: 'active' }, roles: ['doctor'] },
      { user_id: 'm2', organization: { id: 'o2', name: 'Bright Clinic', name_ar: null, slug: 'bright', has_logo: false, status: 'suspended' }, roles: ['doctor', 'admin'] },
    ],
  },
};

const signIn = async () => {
  await userEvent.type(screen.getByLabelText(/^Username/), 'yara@clinic.com');
  await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
  await userEvent.click(screen.getByRole('button', { name: 'Sign in' }));
};

/** 035 (T014; MVP v1.31 §6 rule 29): a person in several clinics chooses one after the password. */
describe('choosing a clinic after sign-in', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(publicApi.tenantHost).mockResolvedValue({ main: true });
    vi.mocked(authApi.login).mockReset();
    vi.mocked(authApi.chooseMembership).mockReset();
  });

  it('lists the clinics with the person’s roles and state, and opens the chosen one', async () => {
    vi.mocked(authApi.login).mockResolvedValue(choice);
    vi.mocked(authApi.chooseMembership).mockResolvedValue({ user: adminUser, support: null });
    renderAnonymous(<Login />, '/login');
    await signIn();
    expect(await screen.findByRole('heading', { name: 'Choose a clinic' })).toBeInTheDocument();
    expect(screen.getByText('Smile Dental')).toBeInTheDocument();
    expect(screen.getByText(/Doctor, Admin.*read-only/)).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: /Bright Clinic/ }));
    await waitFor(() => expect(authApi.chooseMembership).toHaveBeenCalledWith('tok', 'm2'));
  });

  it('goes back to the password with the reason when the choice expired', async () => {
    vi.mocked(authApi.login).mockResolvedValue(choice);
    vi.mocked(authApi.chooseMembership).mockRejectedValue(makeApiError(400, 'This clinic choice has expired. Please sign in again.'));
    renderAnonymous(<Login />, '/login');
    await signIn();
    await userEvent.click(await screen.findByRole('button', { name: /Smile Dental/ }));
    expect(await screen.findByText('This clinic choice has expired. Please sign in again.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeInTheDocument();
  });

  it('shows the clinic’s Arabic name in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(authApi.login).mockResolvedValue(choice);
    renderAnonymous(<Login />, '/login');
    await userEvent.type(screen.getByLabelText(/اسم المستخدم/), 'yara@clinic.com');
    await userEvent.type(screen.getByLabelText(/كلمة المرور/, { selector: 'input' }), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'تسجيل الدخول' }));
    expect(await screen.findByText('سمايل')).toBeInTheDocument();
  });
});

/** 035 (T017; §6 rule 32): an invitation for a person who already has an account asks for their password only. */
describe('<AcceptInvitation> for an existing account', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(publicApi.invitationInfo).mockReset();
    vi.mocked(publicApi.acceptInvitation).mockReset();
  });

  it('asks to sign in to join, without a new password', async () => {
    vi.mocked(publicApi.invitationInfo).mockResolvedValue({ organization: { name: 'Smile Dental', name_ar: null }, existing_account: true });
    vi.mocked(publicApi.acceptInvitation).mockResolvedValue({ user: adminUser, support: null });
    renderAnonymous(<AcceptInvitation />, '/invite?token=abcdefghijklmnopqrstuvwxyz');
    expect(await screen.findByRole('heading', { name: 'Join Smile Dental' })).toBeInTheDocument();
    expect(screen.queryByLabelText(/Confirm new password/)).toBeNull();
    await userEvent.type(screen.getByLabelText(/^Password/), 'Password123');
    await userEvent.click(screen.getByRole('button', { name: 'Sign in and join' }));
    await waitFor(() => expect(publicApi.acceptInvitation).toHaveBeenCalledWith('abcdefghijklmnopqrstuvwxyz', 'Password123'));
  });

  it('keeps the choose-a-password form for a new person', async () => {
    vi.mocked(publicApi.invitationInfo).mockResolvedValue({ organization: { name: 'Smile Dental', name_ar: null }, existing_account: false });
    renderAnonymous(<AcceptInvitation />, '/invite?token=abcdefghijklmnopqrstuvwxyz');
    expect(await screen.findByRole('heading', { name: 'Join your clinic' })).toBeInTheDocument();
    expect(screen.getByLabelText(/Confirm new password/)).toBeInTheDocument();
  });
});
