import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminUsers from '../../pages/AdminUsers';
import * as usersApi from '../../api/users';
import * as rolesApi from '../../api/roles';
import * as branchesApi from '../../api/branches';
import * as imagesApi from '../../api/images';
import { clearImageCache } from '../../components/imageStore';
import { renderPage } from '../render';
import { makeApiError } from '../mocks/api';

vi.mock('../../api/users');
vi.mock('../../api/roles');
vi.mock('../../api/branches');
vi.mock('../../api/images', () => ({ fetchImage: vi.fn() }));

const roleRows: rolesApi.Role[] = [
  { id: 'r-owner', organization_id: 'org1', name: 'Owner', slug: 'owner', description: null, is_system: true, permissions: [], user_count: 1, created_at: '', updated_at: '' },
  { id: 'r-doctor', organization_id: 'org1', name: 'Doctor', slug: 'doctor', description: null, is_system: true, permissions: [], user_count: 1, created_at: '', updated_at: '' },
];

const dina: usersApi.User = {
  id: 'u2', email: 'dina@clinic.com', first_name: 'Dina', last_name: 'Ahmed', is_provider: true, status: 'active', created_at: '2026-09-02', branch_id: 'br1',
  roles: [{ id: 'r-doctor', name: 'Doctor', slug: 'doctor' }], employee_number: 'EMP-001', default_room_id: 'room1', default_room: { id: 'room1', name: 'Chair 1' },
  avatar_url: '/users/u2/avatar?v=aaa',
};
const users: usersApi.User[] = [
  { id: 'u1', email: 'admin@clinic.com', first_name: 'Admin', last_name: 'User', is_provider: false, status: 'active', created_at: '2026-09-01', branch_id: 'br1', roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }], employee_number: null, default_room_id: null, default_room: null, avatar_url: null },
  dina,
];

const room = (id: string, name: string, status: branchesApi.Room['status'] = 'active'): branchesApi.Room =>
  ({ id, branch_id: 'br1', name, code: null, type: 'exam', capacity: 1, status, notes: null }) as branchesApi.Room;

const png = (bytes = 10) => new File([new Uint8Array(bytes)], 'dina.png', { type: 'image/png' });

const renderUsers = () => renderPage(<AdminUsers />, { route: '/admin/users', path: '/admin/users' });

/** 021 US18 (FR-116; MVP v1.16 §6 rule 13): administrators keep each user's employee number, default room and photo. */
describe('<AdminUsers> — staff details', () => {
  beforeEach(() => {
    clearImageCache();
    vi.mocked(usersApi.list).mockReset().mockResolvedValue(users);
    vi.mocked(usersApi.create).mockReset().mockResolvedValue(dina);
    vi.mocked(usersApi.update).mockReset().mockResolvedValue(dina);
    vi.mocked(usersApi.uploadAvatar).mockReset().mockResolvedValue({ ...dina, avatar_url: '/users/u2/avatar?v=bbb' });
    vi.mocked(rolesApi.list).mockReset().mockResolvedValue(roleRows);
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue([room('room1', 'Chair 1'), room('room2', 'Chair 2'), room('room3', 'Old chair', 'inactive')]);
    vi.mocked(imagesApi.fetchImage).mockReset().mockResolvedValue(new Blob(['img'], { type: 'image/png' }));
    URL.createObjectURL = vi.fn(() => 'blob:photo');
    URL.revokeObjectURL = vi.fn();
  });

  it('lists the photo and the employee number', async () => {
    renderUsers();
    expect(await screen.findByText('Dina Ahmed')).toBeInTheDocument();
    expect(screen.getByText(/EMP-001/)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('img', { name: 'Dina Ahmed' })).toHaveAttribute('src', 'blob:photo'));
    expect(imagesApi.fetchImage).toHaveBeenCalledTimes(1);
  });

  it('edits the employee number, the default room (rooms of the user’s branch) and the photo', async () => {
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit details: Dina Ahmed' }));
    const dialog = await screen.findByRole('dialog', { name: 'Details — Dina Ahmed' });
    const number = within(dialog).getByLabelText('Employee number');
    expect(number).toHaveValue('EMP-001');
    const roomSelect = await within(dialog).findByLabelText('Default room');
    await waitFor(() => expect(roomSelect).toHaveValue('room1'));
    expect(branchesApi.listRooms).toHaveBeenCalledWith('br1');
    expect(within(roomSelect).queryByRole('option', { name: 'Old chair' })).toBeNull();

    await userEvent.clear(number);
    await userEvent.type(number, 'EMP-002');
    await userEvent.selectOptions(roomSelect, 'room2');
    const file = png();
    fireEvent.change(within(dialog).getByTestId('user_photo-input'), { target: { files: [file] } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));

    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u2', { employee_number: 'EMP-002', default_room_id: 'room2' }));
    await waitFor(() => expect(usersApi.uploadAvatar).toHaveBeenCalledWith('u2', file));
    expect(await screen.findByText('Details saved')).toBeInTheDocument();
    expect(usersApi.list).toHaveBeenCalledTimes(2);
  });

  it('shows a taken employee number on its field and keeps the dialog open', async () => {
    vi.mocked(usersApi.update).mockRejectedValue(
      makeApiError(409, 'This employee number is already used in the organization', { employee_number: 'This employee number is already used in the organization' })
    );
    renderUsers();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit details: Dina Ahmed' }));
    const dialog = await screen.findByRole('dialog', { name: 'Details — Dina Ahmed' });
    const number = within(dialog).getByLabelText('Employee number');
    await userEvent.clear(number);
    await userEvent.type(number, 'EMP-007');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    expect(await within(dialog).findAllByText('This employee number is already used in the organization')).not.toHaveLength(0);
    expect(number).toHaveAttribute('aria-invalid', 'true');
    expect(usersApi.uploadAvatar).not.toHaveBeenCalled();
  });

  it('takes an employee number and a default room when adding a user', async () => {
    renderUsers();
    await screen.findByText('Dina Ahmed');
    await userEvent.click(screen.getByRole('button', { name: 'Add User' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add a new user' });
    await userEvent.type(within(dialog).getByLabelText(/First Name/), 'Nour');
    await userEvent.type(within(dialog).getByLabelText(/Last Name/), 'Saleh');
    await userEvent.type(within(dialog).getByLabelText(/E-mail \(optional\)/), 'nour@clinic.com');
    // 064: the sign-in name is required now, and the password is typed twice.
    await userEvent.type(within(dialog).getByLabelText(/^Username/), 'nour.saleh');
    await userEvent.type(within(dialog).getByLabelText(/^Password/), 'Password123');
    await userEvent.type(within(dialog).getByLabelText(/Confirm password/), 'Password123');
    await userEvent.type(within(dialog).getByLabelText('Employee number'), 'EMP-010');
    const roomSelect = within(dialog).getByLabelText('Default room');
    await waitFor(() => expect(within(roomSelect).getByRole('option', { name: 'Chair 2' })).toBeInTheDocument());
    await userEvent.selectOptions(roomSelect, 'room2');
    await userEvent.click(within(dialog).getByRole('checkbox', { name: /^Doctor/ }));
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(usersApi.create).toHaveBeenCalledWith(expect.objectContaining({ email: 'nour@clinic.com', employee_number: 'EMP-010', default_room_id: 'room2' }))
    );
  });
});
