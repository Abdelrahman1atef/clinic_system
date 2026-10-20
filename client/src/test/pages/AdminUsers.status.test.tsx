import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminUsers from '../../pages/AdminUsers';
import * as usersApi from '../../api/users';
import * as rolesApi from '../../api/roles';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { makeApiError, adminUser } from '../mocks/api';
import { t } from '../setup';

vi.mock('../../api/users');
vi.mock('../../api/roles');

const users: usersApi.User[] = [
  // u1 is the signed-in administrator (mocks/api adminUser).
  { id: 'u1', email: 'admin@clinic.com', first_name: 'Admin', last_name: 'User', is_provider: false, status: 'active', created_at: '2026-09-01', roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }] },
  { id: 'u2', email: 'dina@clinic.com', first_name: 'Dina', last_name: 'Ahmed', is_provider: true, status: 'active', created_at: '2026-09-02', roles: [{ id: 'r-doctor', name: 'Doctor', slug: 'doctor' }] },
  { id: 'u3', email: 'sam@clinic.com', first_name: 'Sam', last_name: 'Reed', is_provider: false, status: 'inactive', created_at: '2026-09-03', roles: [{ id: 'r-reception', name: 'Receptionist', slug: 'receptionist' }] },
  { id: 'u4', email: 'omar@clinic.com', first_name: 'Omar', last_name: 'Saleh', is_provider: false, status: 'suspended', created_at: '2026-09-04', roles: [{ id: 'r-reception', name: 'Receptionist', slug: 'receptionist' }] },
  { id: 'u5', email: 'lina@clinic.com', first_name: 'Lina', last_name: 'Hadi', is_provider: false, status: 'invited', created_at: '2026-09-05', roles: [{ id: 'r-reception', name: 'Receptionist', slug: 'receptionist' }] },
];

const renderUsers = (user = adminUser) => renderPage(<ToastProvider><AdminUsers /></ToastProvider>, { route: '/admin/users', path: '/admin/users', user });

/**
 * Audit 2026-10-19 (A1-1): Users Write deactivates and reactivates another member's account, confirmed first. (`DELETE
 * /users/:id` is "deactivate user" in spec §6 — it only sets `inactive` — so there is no separate *Delete*.)
 */
describe('<AdminUsers> account status', () => {
  beforeEach(() => {
    vi.mocked(usersApi.list).mockReset().mockResolvedValue(users);
    vi.mocked(rolesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(usersApi.update).mockReset();
  });

  it('deactivates an active member after a confirmation that names them, then reloads the list', async () => {
    vi.mocked(usersApi.update).mockResolvedValue({ ...users[1], status: 'inactive' });
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: `${t('users.deactivate')}: Dina Ahmed` }));
    const dialog = await screen.findByRole('dialog', { name: t('users.deactivate_title') });
    expect(dialog).toHaveTextContent(t('users.deactivate_confirm', { name: 'Dina Ahmed' }));
    expect(usersApi.update).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole('button', { name: t('users.deactivate') }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u2', { status: 'inactive' }));
    expect(await screen.findByText(t('users.deactivated', { name: 'Dina Ahmed' }))).toBeInTheDocument();
    await waitFor(() => expect(usersApi.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('reactivates an inactive or suspended member', async () => {
    vi.mocked(usersApi.update).mockResolvedValue({ ...users[2], status: 'active' });
    renderUsers();
    expect(await screen.findByRole('button', { name: `${t('users.reactivate')}: Omar Saleh` })).toBeInTheDocument();
    // An inactive member offers Reactivate, never Deactivate.
    expect(screen.queryByRole('button', { name: `${t('users.deactivate')}: Sam Reed` })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: `${t('users.reactivate')}: Sam Reed` }));
    const dialog = await screen.findByRole('dialog', { name: t('users.reactivate_title') });
    expect(dialog).toHaveTextContent(t('users.reactivate_confirm', { name: 'Sam Reed' }));
    await userEvent.click(within(dialog).getByRole('button', { name: t('users.reactivate') }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u3', { status: 'active' }));
    expect(await screen.findByText(t('users.reactivated', { name: 'Sam Reed' }))).toBeInTheDocument();
    await waitFor(() => expect(usersApi.list).toHaveBeenCalledTimes(2));
  });

  it('deactivates an invited member too — the e-mailed link stops working and the seat is freed', async () => {
    vi.mocked(usersApi.update).mockResolvedValue({ ...users[4], status: 'inactive' });
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: `${t('users.deactivate')}: Lina Hadi` }));
    const dialog = await screen.findByRole('dialog', { name: t('users.deactivate_title') });
    await userEvent.click(within(dialog).getByRole('button', { name: t('users.deactivate') }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u5', { status: 'inactive' }));
  });

  it('offers none of these on the signed-in user’s own row', async () => {
    renderUsers();
    await screen.findByText('Dina Ahmed');
    expect(screen.queryByRole('button', { name: `${t('users.deactivate')}: Admin User` })).toBeNull();
    expect(screen.queryByRole('button', { name: `${t('users.reactivate')}: Admin User` })).toBeNull();
    // The existing actions stay.
    expect(screen.getByRole('button', { name: `${t('users.edit_roles')}: Admin User` })).toBeInTheDocument();
  });

  // Live walk 2026-10-20 (MVP v1.29 §6 rule 26): an Admin was offered *Deactivate* on the Owner's row and only learned from
  // the refusal that it is not theirs to do. The Owner's status and second factor are offered to Owners only.
  it('offers an Admin no status or second-factor action on an Owner’s row', async () => {
    const owner: usersApi.User = { id: 'u6', email: 'owner@clinic.com', first_name: 'Hassan', last_name: 'Owner', is_provider: false, status: 'active', created_at: '2026-09-06', mfa_enrolled_at: '2026-09-07', roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }] } as usersApi.User;
    vi.mocked(usersApi.list).mockResolvedValue([...users, owner]);
    renderUsers({ ...adminUser, roles: ['admin'] });
    await screen.findByText('Hassan Owner');
    expect(screen.queryByRole('button', { name: `${t('users.deactivate')}: Hassan Owner` })).toBeNull();
    expect(screen.queryByRole('button', { name: `${t('mfa.reset_factor')}: Hassan Owner` })).toBeNull();
    expect(screen.getByRole('button', { name: `${t('users.deactivate')}: Dina Ahmed` })).toBeInTheDocument();
  });

  it('offers nothing without Users Write', async () => {
    const reader = { ...adminUser, permissions: adminUser.permissions.filter((p) => p !== 'users:write') };
    renderUsers(reader);
    await screen.findByText('Dina Ahmed');
    expect(screen.queryByRole('button', { name: `${t('users.deactivate')}: Dina Ahmed` })).toBeNull();
    expect(screen.queryByRole('button', { name: `${t('users.reactivate')}: Sam Reed` })).toBeNull();
  });

  it('cancelling the confirmation changes nothing', async () => {
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: `${t('users.deactivate')}: Dina Ahmed` }));
    const dialog = await screen.findByRole('dialog', { name: t('users.deactivate_title') });
    await userEvent.click(within(dialog).getByRole('button', { name: t('common.cancel') }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(usersApi.update).not.toHaveBeenCalled();
  });

  it.each([
    ['the last active owner (409)', makeApiError(409, 'The clinic must keep at least one active Owner.')],
    ['an Admin acting on an Owner (403)', makeApiError(403, 'Only an Owner can change an Owner’s account.', {}, { code: 'owner_account_restricted' })],
  ])('shows the server’s refusal for %s in a toast and changes nothing', async (_label, refusal) => {
    vi.mocked(usersApi.update).mockRejectedValue(refusal);
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: `${t('users.deactivate')}: Dina Ahmed` }));
    const dialog = await screen.findByRole('dialog', { name: t('users.deactivate_title') });
    await userEvent.click(within(dialog).getByRole('button', { name: t('users.deactivate') }));
    expect(await screen.findByText(refusal.message)).toBeInTheDocument();
    expect(usersApi.list).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(t('users.deactivated', { name: 'Dina Ahmed' }))).toBeNull();
  });

  it('leaves a plan-limit refusal to the shell’s own toast (no second one from the page)', async () => {
    let refuse!: (error: unknown) => void;
    vi.mocked(usersApi.update).mockReturnValue(new Promise((_resolve, reject) => { refuse = reject; }));
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: `${t('users.reactivate')}: Sam Reed` }));
    const dialog = await screen.findByRole('dialog', { name: t('users.reactivate_title') });
    const confirm = within(dialog).getByRole('button', { name: t('users.reactivate') });
    await userEvent.click(confirm);
    expect(usersApi.update).toHaveBeenCalledWith('u3', { status: 'active' });
    expect(confirm).toHaveAttribute('aria-busy', 'true');
    refuse(makeApiError(403, 'Your plan allows 3 users.', {}, { code: 'plan_limit_reached', limit: 'users', allowed: 3, used: 3 }));
    await waitFor(() => expect(confirm).not.toHaveAttribute('aria-busy'));
    expect(screen.queryByText('Your plan allows 3 users.')).toBeNull();
    expect(usersApi.list).toHaveBeenCalledTimes(1);
  });
});
