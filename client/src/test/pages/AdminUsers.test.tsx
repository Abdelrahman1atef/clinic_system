import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminUsers from '../../pages/AdminUsers';
import * as usersApi from '../../api/users';
import * as rolesApi from '../../api/roles';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/users');
vi.mock('../../api/roles');
vi.mock('../../api/branches', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/branches')>()), listRooms: vi.fn(async () => []) }));

const roleRows: rolesApi.Role[] = [
  { id: 'r-owner', organization_id: 'org1', name: 'Owner', slug: 'owner', description: null, is_system: true, permissions: [], user_count: 1, created_at: '', updated_at: '' },
  { id: 'r-doctor', organization_id: 'org1', name: 'Doctor', slug: 'doctor', description: 'Clinical work', is_system: true, permissions: [], user_count: 1, created_at: '', updated_at: '' },
  { id: 'r-reception', organization_id: 'org1', name: 'Receptionist', slug: 'receptionist', description: null, is_system: true, permissions: [], user_count: 0, created_at: '', updated_at: '' },
];

const users: usersApi.User[] = [
  { id: 'u1', email: 'admin@clinic.com', first_name: 'Admin', last_name: 'User', is_provider: false, status: 'active', created_at: '2026-09-01', roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }] },
  { id: 'u2', email: 'dina@clinic.com', first_name: 'Dina', last_name: 'Ahmed', is_provider: true, status: 'inactive', created_at: '2026-09-02', roles: [{ id: 'r-doctor', name: 'Doctor', slug: 'doctor' }] },
];

const renderUsers = () => renderPage(<ToastProvider><AdminUsers /></ToastProvider>, { route: '/admin/users', path: '/admin/users' });

describe('<AdminUsers>', () => {
  beforeEach(() => {
    vi.mocked(usersApi.list).mockReset();
    vi.mocked(usersApi.create).mockReset();
    vi.mocked(usersApi.setRoles).mockReset();
    vi.mocked(rolesApi.list).mockReset();
    vi.mocked(usersApi.list).mockResolvedValue(users);
    vi.mocked(rolesApi.list).mockResolvedValue(roleRows);
  });

  it('lists users with status badges, provider labels and role badges', async () => {
    renderUsers();
    expect(await screen.findByText('Admin User')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Inactive')).toBeInTheDocument();
    expect(screen.getByText('Provider')).toBeInTheDocument();
    expect(screen.getByText('Staff')).toBeInTheDocument();
    expect(screen.getByText('Owner')).toBeInTheDocument();
    expect(screen.getByText('Doctor')).toBeInTheDocument();
  });

  it('requires at least one role before submitting the add-user form', async () => {
    renderUsers();
    await screen.findByText('Admin User');
    await userEvent.click(screen.getByRole('button', { name: 'Add User' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findByText('At least one role is required')).toBeInTheDocument();
    expect(usersApi.create).not.toHaveBeenCalled();
  });

  it('opens the add-user form in a modal and shows validation errors inside it', async () => {
    vi.mocked(usersApi.create).mockRejectedValue(makeApiError(400, 'Validation failed', { password: 'Password must contain upper and lower case letters and a number' }));
    renderUsers();
    await screen.findByText('Admin User');
    await userEvent.click(screen.getByRole('button', { name: 'Add User' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Add a new user');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Receptionist/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findByText('Validation failed')).toBeInTheDocument();
    expect(within(dialog).getByText(/upper and lower case/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Password/)).toHaveAttribute('aria-invalid', 'true');
  });

  it('closes the modal, shows a toast and refreshes the list on success', async () => {
    vi.mocked(usersApi.create).mockResolvedValue({ ...users[0], id: 'u3', email: 'new@clinic.com', first_name: 'New', last_name: 'Person' });
    renderUsers();
    await screen.findByText('Admin User');
    await userEvent.click(screen.getByRole('button', { name: 'Add User' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/First Name/), 'New');
    await userEvent.type(within(dialog).getByLabelText(/Last Name/), 'Person');
    // 064: the sign-in name is the identifier now; the e-mail is optional and the password is typed twice.
    await userEvent.type(within(dialog).getByLabelText(/^Username/), 'new.person');
    await userEvent.type(within(dialog).getByLabelText(/E-mail \(optional\)/), 'new@clinic.com');
    await userEvent.type(within(dialog).getByLabelText(/^Password/), 'Strong123');
    await userEvent.type(within(dialog).getByLabelText(/Confirm password/), 'Strong123');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Receptionist/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(usersApi.create).toHaveBeenCalledWith(
        expect.objectContaining({ username: 'new.person', email: 'new@clinic.com', branch_id: 'br1', role_ids: ['r-reception'] })
      )
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(await screen.findByText('User created successfully')).toBeInTheDocument();
    expect(usersApi.list).toHaveBeenCalledTimes(2);
  });

  it('edits the roles of an existing user', async () => {
    vi.mocked(usersApi.setRoles).mockResolvedValue({ ...users[1], roles: [{ id: 'r-reception', name: 'Receptionist', slug: 'receptionist' }] });
    renderUsers();
    await screen.findByText('Dina Ahmed');
    await userEvent.click(screen.getByRole('button', { name: /Edit roles: Dina Ahmed/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveAccessibleName('Roles and booking for Dina Ahmed');
    expect(within(dialog).getByRole('checkbox', { name: /^Doctor/ })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Doctor/ }));
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /Receptionist/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(usersApi.setRoles).toHaveBeenCalledWith('u2', ['r-reception']));
    expect(await screen.findByText('Roles updated')).toBeInTheDocument();
  });

  // Reception walk (US-REC-03/04): a doctor added without the provider switch never appeared in the booking lists.
  it('switches on Provider for an existing doctor so they can be booked', async () => {
    const notBookable = { ...users[1], status: 'active' as const, is_provider: false };
    vi.mocked(usersApi.list).mockResolvedValue([users[0], notBookable]);
    vi.mocked(usersApi.update).mockReset().mockResolvedValue({ ...notBookable, is_provider: true });
    vi.mocked(usersApi.setRoles).mockResolvedValue({ ...notBookable, is_provider: true });
    renderUsers();
    await screen.findByText('Dina Ahmed');
    await userEvent.click(screen.getByRole('button', { name: /Edit roles: Dina Ahmed/ }));
    const dialog = await screen.findByRole('dialog');
    const toggle = within(dialog).getByRole('checkbox', { name: /Is Provider/ });
    expect(toggle).not.toBeChecked();
    await userEvent.click(toggle);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u2', { is_provider: true }));
    expect(usersApi.setRoles).toHaveBeenCalledWith('u2', ['r-doctor']);
  });

  it('turns Provider on by itself when the Doctor role is given, and sends no change when nothing moved', async () => {
    const receptionist = { ...users[1], id: 'u3', first_name: 'Rana', status: 'active' as const, is_provider: false, roles: [{ id: 'r-reception', name: 'Receptionist', slug: 'receptionist' }] };
    vi.mocked(usersApi.list).mockResolvedValue([users[0], receptionist]);
    vi.mocked(usersApi.update).mockReset().mockResolvedValue({ ...receptionist, is_provider: true });
    vi.mocked(usersApi.setRoles).mockResolvedValue(receptionist);
    renderUsers();
    await screen.findByText('Rana Ahmed');
    await userEvent.click(screen.getByRole('button', { name: /Edit roles: Rana Ahmed/ }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Doctor/ }));
    expect(within(dialog).getByRole('checkbox', { name: /Is Provider/ })).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u3', { is_provider: true }));
  });

  // ---- 014 US3 (S003-1) -----------------------------------------------------------------------------
  const fillNewUser = async (dialog: HTMLElement) => {
    await userEvent.type(within(dialog).getByLabelText(/First Name/), 'Dina');
    await userEvent.type(within(dialog).getByLabelText(/Last Name/), 'Doc');
    // 064: the sign-in name is the identifier now, the address is optional, and the password is typed twice.
    await userEvent.type(within(dialog).getByLabelText(/^Username/), 'dina.doc');
    await userEvent.type(within(dialog).getByLabelText(/E-mail \(optional\)/), 'dina2@clinic.com');
    await userEvent.type(within(dialog).getByLabelText(/^Password/), 'Strong123');
    await userEvent.type(within(dialog).getByLabelText(/Confirm password/), 'Strong123');
  };

  it('turns Provider on when the Doctor role is ticked', async () => {
    vi.mocked(usersApi.create).mockResolvedValue({ ...users[1], id: 'u9' });
    renderUsers();
    await screen.findByText('Admin User');
    await userEvent.click(screen.getByRole('button', { name: 'Add User' }));
    const dialog = await screen.findByRole('dialog');
    await fillNewUser(dialog);
    const provider = within(dialog).getByRole('checkbox', { name: 'Is Provider (Doctor/Nurse)' });
    expect(provider).not.toBeChecked();
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Doctor/ }));
    expect(provider).toBeChecked();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(usersApi.create).toHaveBeenCalledWith(expect.objectContaining({ is_provider: true, role_ids: ['r-doctor'] })));
  });

  it('leaves Provider alone once it was set by hand', async () => {
    renderUsers();
    await screen.findByText('Admin User');
    await userEvent.click(screen.getByRole('button', { name: 'Add User' }));
    const dialog = await screen.findByRole('dialog');
    const provider = within(dialog).getByRole('checkbox', { name: 'Is Provider (Doctor/Nurse)' });
    await userEvent.click(provider);
    await userEvent.click(provider);
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Doctor/ }));
    expect(provider).not.toBeChecked();
  });
});
