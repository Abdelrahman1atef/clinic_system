import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminUsers from '../../pages/AdminUsers';
import * as usersApi from '../../api/users';
import * as rolesApi from '../../api/roles';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';

/**
 * 064 (owner 2026-12-30, Telegram 310508076): the add-user screen asks for the sign-in name instead of the e-mail, the
 * password twice with a control that shows what was typed, and the staff code of the branch the person is added to.
 */
vi.mock('../../api/users');
vi.mock('../../api/roles');
vi.mock('../../api/branches', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/branches')>()), listRooms: vi.fn(async () => []) }));

const roleRows: rolesApi.Role[] = [
  { id: 'r-owner', organization_id: 'org1', name: 'Owner', slug: 'owner', description: null, is_system: true, permissions: [], user_count: 1, created_at: '', updated_at: '' },
  { id: 'r-reception', organization_id: 'org1', name: 'Receptionist', slug: 'receptionist', description: null, is_system: true, permissions: [], user_count: 0, created_at: '', updated_at: '' },
];

const users: usersApi.User[] = [
  {
    id: 'u1',
    username: 'admin',
    email: 'admin@clinic.com',
    first_name: 'Admin',
    last_name: 'User',
    is_provider: false,
    status: 'active',
    created_at: '2026-09-01',
    branch_id: 'br1',
    roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }],
    staff_codes: [{ branch_id: 'br1', code: 'OWN-01' }],
  },
  {
    id: 'u2',
    username: 'sara.ali',
    email: null,
    first_name: 'Sara',
    last_name: 'Ali',
    is_provider: false,
    status: 'active',
    created_at: '2026-09-02',
    branch_id: 'br1',
    roles: [{ id: 'r-reception', name: 'Receptionist', slug: 'receptionist' }],
    staff_codes: [{ branch_id: 'br1', code: 'R-07' }],
  },
];

const renderUsers = () => renderPage(<ToastProvider><AdminUsers /></ToastProvider>, { route: '/admin/users', path: '/admin/users' });

const openAddForm = async () => {
  await userEvent.click(await screen.findByRole('button', { name: 'Add User' }));
  return screen.findByRole('dialog');
};

describe('<AdminUsers> — the sign-in name, the two passwords and the staff code', () => {
  beforeEach(() => {
    vi.mocked(usersApi.list).mockReset().mockResolvedValue(users);
    vi.mocked(usersApi.create).mockReset().mockResolvedValue({ ...users[1], id: 'u3' });
    vi.mocked(rolesApi.list).mockReset().mockResolvedValue(roleRows);
  });

  it('lists the sign-in name, and shows the staff code of the branch beside the person', async () => {
    renderUsers();
    expect(await screen.findByText('sara.ali')).toBeInTheDocument();
    // A person the clinic holds without an address shows the name alone.
    expect(screen.getByText(/R-07/)).toBeInTheDocument();
  });

  it('sends the sign-in name, no e-mail when the field is empty, and the branch staff code', async () => {
    renderUsers();
    const dialog = await openAddForm();
    await userEvent.type(within(dialog).getByLabelText(/First Name/), 'Nour');
    await userEvent.type(within(dialog).getByLabelText(/Last Name/), 'Hassan');
    await userEvent.type(within(dialog).getByLabelText(/^Username/), 'nour.hassan');
    await userEvent.type(within(dialog).getByLabelText(/Staff code/), 'R-09');
    await userEvent.type(within(dialog).getByLabelText(/^Password/), 'Strong123');
    await userEvent.type(within(dialog).getByLabelText(/Confirm password/), 'Strong123');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Receptionist/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(usersApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'nour.hassan', email: null, staff_code: 'R-09', branch_id: 'br1' })
      )
    );
  });

  it('refuses to save when the two passwords differ, and says which field it is', async () => {
    renderUsers();
    const dialog = await openAddForm();
    await userEvent.type(within(dialog).getByLabelText(/First Name/), 'Nour');
    await userEvent.type(within(dialog).getByLabelText(/Last Name/), 'Hassan');
    await userEvent.type(within(dialog).getByLabelText(/^Username/), 'nour.hassan');
    await userEvent.type(within(dialog).getByLabelText(/^Password/), 'Strong123');
    await userEvent.type(within(dialog).getByLabelText(/Confirm password/), 'Strong124');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Receptionist/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findByText('The two passwords do not match')).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/Confirm password/)).toHaveAttribute('aria-invalid', 'true');
    expect(usersApi.create).not.toHaveBeenCalled();
  });

  it('shows the typed password on request and hides it again, on both password fields', async () => {
    renderUsers();
    const dialog = await openAddForm();
    const password = within(dialog).getByLabelText(/^Password/);
    await userEvent.type(password, 'Strong123');
    expect(password).toHaveAttribute('type', 'password');
    const reveals = within(dialog).getAllByRole('button', { name: 'Show password' });
    // One control per password field: the password and its confirmation.
    expect(reveals).toHaveLength(2);
    await userEvent.click(reveals[0]);
    expect(password).toHaveAttribute('type', 'text');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Hide password' }));
    expect(password).toHaveAttribute('type', 'password');
  });
});
