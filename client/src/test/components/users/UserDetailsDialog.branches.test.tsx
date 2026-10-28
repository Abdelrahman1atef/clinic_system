import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UserDetailsDialog from '../../../components/users/UserDetailsDialog';
import * as usersApi from '../../../api/users';
import * as branchesApi from '../../../api/branches';
import { renderPage } from '../../render';

vi.mock('../../../api/users');
vi.mock('../../../api/branches');

const MAIN = '11111111-1111-4111-8111-111111111111';
const NORTH = '22222222-2222-4222-8222-222222222222';
const branch = (id: string, name: string) => ({ id, name, name_ar: null, organization_id: 'org1', status: 'active' }) as unknown as branchesApi.Branch;
const staff: usersApi.User = {
  id: 'u9', email: 'desk@clinic.com', first_name: 'Huda', last_name: 'Desk', branch_id: MAIN, branch_ids: [MAIN], is_provider: false, status: 'active',
  created_at: '2026-10-01T00:00:00.000Z', roles: [{ id: 'r1', name: 'Receptionist', slug: 'receptionist' }],
};

/** 047 (MVP v1.45 §6 rule 35): an administrator sets the branches a member works in and their default branch. */
describe('<UserDetailsDialog> branches', () => {
  beforeEach(() => {
    vi.mocked(branchesApi.listRooms).mockResolvedValue([]);
    vi.mocked(usersApi.update).mockResolvedValue(staff);
  });

  it('is not shown in a clinic with one branch', async () => {
    vi.mocked(branchesApi.list).mockResolvedValue([branch(MAIN, 'Main')]);
    renderPage(<UserDetailsDialog user={staff} onClose={() => undefined} onSaved={() => undefined} />);
    await waitFor(() => expect(branchesApi.list).toHaveBeenCalled());
    expect(screen.queryByRole('group', { name: 'Branches' })).toBeNull();
  });

  it('adds a branch and makes it the default, sending only those changes', async () => {
    vi.mocked(branchesApi.list).mockResolvedValue([branch(MAIN, 'Main'), branch(NORTH, 'North')]);
    const user = userEvent.setup();
    renderPage(<UserDetailsDialog user={staff} onClose={() => undefined} onSaved={() => undefined} />);
    const north = await screen.findByRole('checkbox', { name: 'North' });
    // The default branch cannot be unticked.
    expect(screen.getByRole('checkbox', { name: 'Main' })).toBeDisabled();
    await user.click(north);
    await user.selectOptions(screen.getByRole('combobox', { name: /Default branch/ }), NORTH);
    await user.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(usersApi.update).toHaveBeenCalledWith('u9', { branch_ids: [MAIN, NORTH], branch_id: NORTH }));
  });
});
