import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminUsers from '../../pages/AdminUsers';
import * as usersApi from '../../api/users';
import * as rolesApi from '../../api/roles';
import * as mfaApi from '../../api/mfa';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { t } from '../setup';

vi.mock('../../api/users');
vi.mock('../../api/roles');
vi.mock('../../api/mfa', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/mfa')>()), resetFor: vi.fn() }));

const users: usersApi.User[] = [
  { id: 'u1', email: 'admin@clinic.com', first_name: 'Admin', last_name: 'User', is_provider: false, status: 'active', created_at: '2026-09-01', roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }], mfa_enrolled_at: '2026-10-01T00:00:00Z' },
  { id: 'u2', email: 'dina@clinic.com', first_name: 'Dina', last_name: 'Ahmed', is_provider: true, status: 'active', created_at: '2026-09-02', roles: [{ id: 'r-doctor', name: 'Doctor', slug: 'doctor' }], mfa_enrolled_at: '2026-10-02T00:00:00Z' },
  { id: 'u3', email: 'sam@clinic.com', first_name: 'Sam', last_name: 'Reed', is_provider: false, status: 'active', created_at: '2026-09-03', roles: [{ id: 'r-reception', name: 'Receptionist', slug: 'receptionist' }], mfa_enrolled_at: null },
];

/** 028 (FR-035): the Users list shows who has two-step sign-in and lets Users Write clear another member's factor. */
describe('<AdminUsers> second factor', () => {
  beforeEach(() => {
    vi.mocked(usersApi.list).mockReset().mockResolvedValue(users);
    vi.mocked(rolesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(mfaApi.resetFor).mockReset().mockResolvedValue(undefined);
  });

  const renderUsers = () => renderPage(<ToastProvider><AdminUsers /></ToastProvider>, { route: '/admin/users', path: '/admin/users' });

  it('shows the state per user and offers a reset only for another member who has a factor', async () => {
    renderUsers();
    expect(await screen.findByText('Dina Ahmed')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: t('mfa.factor_column') })).toBeInTheDocument();
    expect(screen.getAllByText(t('mfa.on'))).toHaveLength(2);
    expect(screen.getAllByText(t('mfa.off'))).toHaveLength(1);
    // Not for oneself (u1 is the signed-in administrator) and not for someone without a factor (u3).
    expect(screen.getAllByRole('button', { name: new RegExp(t('mfa.reset_factor')) })).toHaveLength(1);
    expect(screen.getByRole('button', { name: `${t('mfa.reset_factor')}: Dina Ahmed` })).toBeInTheDocument();
  });

  it('confirms before clearing the factor, then refreshes the list', async () => {
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: `${t('mfa.reset_factor')}: Dina Ahmed` }));
    const dialog = await screen.findByRole('dialog');
    expect(mfaApi.resetFor).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: t('mfa.reset_factor') }));
    await waitFor(() => expect(mfaApi.resetFor).toHaveBeenCalledWith('u2'));
    expect(await screen.findByText(t('mfa.reset_done'))).toBeInTheDocument();
    expect(usersApi.list).toHaveBeenCalledTimes(2);
  });
});
