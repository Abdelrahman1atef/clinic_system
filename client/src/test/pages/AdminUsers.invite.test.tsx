import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createMemoryRouter, RouterProvider, Routes, Route } from 'react-router-dom';
import { render } from '@testing-library/react';
import AdminUsers from '../../pages/AdminUsers';
import AcceptInvitation from '../../pages/AcceptInvitation';
import * as usersApi from '../../api/users';
import * as rolesApi from '../../api/roles';
import * as branchesApi from '../../api/branches';
import * as publicApi from '../../api/public';
import { AuthProvider } from '../../context/AuthContext';
import { ToastProvider } from '../../components/ui/Toast';
import { renderPage } from '../render';
import { adminUser, makeApiError } from '../mocks/api';
import { switchLanguage } from '../setup';

/** 031 (MVP v1.26 §6 rule 25; spec US6): inviting staff by e-mail and accepting the link. */
vi.mock('../../api/users');
vi.mock('../../api/roles');
vi.mock('../../api/branches');
// The page looks the invitation up first (035); left real, the request reached whatever served localhost:3000 (jsdom's address).
vi.mock('../../api/public', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/public')>()), acceptInvitation: vi.fn(), invitationInfo: vi.fn() }));

const roleRows: rolesApi.Role[] = [
  { id: 'r-owner', organization_id: 'org1', name: 'Owner', slug: 'owner', description: null, is_system: true, permissions: [], user_count: 1, created_at: '', updated_at: '' },
  { id: 'r-doctor', organization_id: 'org1', name: 'Doctor', slug: 'doctor', description: null, is_system: true, permissions: [], user_count: 0, created_at: '', updated_at: '' },
];
const owner: usersApi.User = { id: 'u1', email: 'admin@clinic.com', first_name: 'Admin', last_name: 'User', is_provider: false, status: 'active', created_at: '', branch_id: 'br1', roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }] };
const rana: usersApi.User = { id: 'u3', email: 'rana@clinic.com', first_name: 'Rana', last_name: 'Saleh', is_provider: true, status: 'invited', created_at: '', branch_id: 'br1', roles: [{ id: 'r-doctor', name: 'Doctor', slug: 'doctor' }] };

describe('<AdminUsers> — invitations', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(usersApi.list).mockReset().mockResolvedValue([owner, rana]);
    vi.mocked(usersApi.invite).mockReset().mockResolvedValue(rana);
    vi.mocked(usersApi.resendInvitation).mockReset().mockResolvedValue({ status: 'sent' });
    vi.mocked(rolesApi.list).mockReset().mockResolvedValue(roleRows);
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue([]);
  });

  it('invites with roles in two clicks from the page; ticking Doctor turns Provider on', async () => {
    renderPage(<AdminUsers />, { route: '/admin/users', path: '/admin/users' });
    await userEvent.click(await screen.findByRole('button', { name: 'Invite by e-mail' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a team member' });
    await userEvent.type(within(dialog).getByLabelText(/First Name/), 'Rana');
    await userEvent.type(within(dialog).getByLabelText(/Last Name/), 'Saleh');
    await userEvent.type(within(dialog).getByLabelText(/^Username/), 'rana.saleh');
    await userEvent.type(within(dialog).getByLabelText(/^Email/), 'rana@clinic.com');
    await userEvent.click(dialog.querySelector<HTMLInputElement>('input[value="r-doctor"]')!);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() =>
      expect(usersApi.invite).toHaveBeenCalledWith({
        first_name: 'Rana', last_name: 'Saleh', username: 'rana.saleh', email: 'rana@clinic.com', role_ids: ['r-doctor'], is_provider: true,
      })
    );
    expect(await screen.findByText('Invitation sent to rana@clinic.com')).toBeInTheDocument();
  });

  it('shows Invited and sends the link again from the row', async () => {
    renderPage(<AdminUsers />, { route: '/admin/users', path: '/admin/users' });
    const row = (await screen.findByText('Rana Saleh')).closest('tr')!;
    expect(within(row).getByText('Invited')).toBeInTheDocument();
    await userEvent.click(within(row).getByRole('button', { name: /Send again/ }));
    await waitFor(() => expect(usersApi.resendInvitation).toHaveBeenCalledWith('u3'));
    const ownerRow = screen.getByText('Admin User').closest('tr')!;
    expect(within(ownerRow).queryByRole('button', { name: /Send again/ })).not.toBeInTheDocument();
  });

  it('keeps the dialog open with the server message for an e-mail in use', async () => {
    vi.mocked(usersApi.invite).mockRejectedValueOnce(makeApiError(409, 'This email is already registered'));
    renderPage(<AdminUsers />, { route: '/admin/users', path: '/admin/users' });
    await userEvent.click(await screen.findByRole('button', { name: 'Invite by e-mail' }));
    const dialog = await screen.findByRole('dialog', { name: 'Invite a team member' });
    await userEvent.type(within(dialog).getByLabelText(/First Name/), 'A');
    await userEvent.type(within(dialog).getByLabelText(/Last Name/), 'B');
    await userEvent.type(within(dialog).getByLabelText(/^Email/), 'admin@clinic.com');
    await userEvent.click(dialog.querySelector<HTMLInputElement>('input[value="r-doctor"]')!);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await within(dialog).findByText('This email is already registered')).toBeInTheDocument();
  });
});

const renderAccept = (entry: string) =>
  render(
    <AuthProvider bootstrap={null}>
      <ToastProvider>
        <RouterProvider
          router={createMemoryRouter(
            [
              {
                path: '*',
                element: (
                  <Routes>
                    <Route path="/invite" element={<AcceptInvitation />} />
                    <Route path="/dashboard" element={<p>dashboard page</p>} />
                    <Route path="/factor-setup" element={<p>factor setup page</p>} />
                  </Routes>
                ),
              },
            ],
            { initialEntries: [entry] }
          )}
        />
      </ToastProvider>
    </AuthProvider>
  );

describe('<AcceptInvitation>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(publicApi.acceptInvitation).mockReset();
    vi.mocked(publicApi.invitationInfo).mockReset().mockResolvedValue({ organization: { name: 'Smile Dental', name_ar: null }, existing_account: false });
  });

  const choose = async (password = 'Joined-Clinic7', confirm = password) => {
    await userEvent.type(screen.getByLabelText(/Choose a password/), password);
    await userEvent.type(screen.getByLabelText(/Confirm new password/), confirm);
    await userEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
  };

  it('sets the password and opens the dashboard', async () => {
    vi.mocked(publicApi.acceptInvitation).mockResolvedValue({ user: adminUser, support: null });
    renderAccept('/invite?token=tok-1');
    await choose('Joined-Clinic7', 'Joined-Clinic8');
    expect(await screen.findByText('The two passwords do not match')).toBeInTheDocument();
    expect(publicApi.acceptInvitation).not.toHaveBeenCalled();
    await userEvent.clear(screen.getByLabelText(/Confirm new password/));
    await userEvent.type(screen.getByLabelText(/Confirm new password/), 'Joined-Clinic7');
    await userEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(publicApi.acceptInvitation).toHaveBeenCalledWith('tok-1', 'Joined-Clinic7');
  });

  it('sends an Admin who needs a second factor to set it up', async () => {
    vi.mocked(publicApi.acceptInvitation).mockResolvedValue({ challenge: 'factor_setup', challenge_token: 'ch', expires_in: 600 });
    renderAccept('/invite?token=tok-2');
    await choose();
    expect(await screen.findByText('factor setup page')).toBeInTheDocument();
  });

  it('explains a link that no longer works, and a weak password inline', async () => {
    vi.mocked(publicApi.acceptInvitation).mockRejectedValueOnce(makeApiError(400, 'Validation failed', { password: 'This password is too common' }));
    renderAccept('/invite?token=tok-3');
    await choose();
    expect(await screen.findByText('This password is too common')).toBeInTheDocument();

    vi.mocked(publicApi.acceptInvitation).mockRejectedValueOnce(makeApiError(400, 'Validation failed', { token: 'This invitation link no longer works.' }));
    await userEvent.click(screen.getByRole('button', { name: 'Set password and sign in' }));
    expect(await screen.findByRole('heading', { name: 'This invitation no longer works' })).toBeInTheDocument();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderAccept('/invite?token=tok-4');
    expect(screen.getByRole('heading', { name: 'انضم إلى عيادتك' })).toBeInTheDocument();
  });
});
