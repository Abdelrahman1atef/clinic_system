import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { providerName } from '../../api/providers';
import * as branchesApi from '../../api/branches';
import * as rolesApi from '../../api/roles';
import * as usersApi from '../../api/users';
import { EditedMark } from '../../components/encounters/EditedMark';
import { BranchTeam } from '../../components/users/BranchTeam';
import MyProfileDialog from '../../layout/MyProfileDialog';
import AdminUsers from '../../pages/AdminUsers';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/users');
vi.mock('../../api/roles');
vi.mock('../../api/branches');

const EMAIL = 'owner@elnasr.clinic';
/** The Owner of a fresh desktop installation whose name nobody typed: the setup creates them without one. */
const owner: usersApi.User = {
  id: 'u1', email: EMAIL, first_name: '', last_name: '', is_provider: true, status: 'active', created_at: '2026-12-01', branch_id: 'br1', branch_ids: ['br1'],
  roles: [{ id: 'r-owner', name: 'Owner', slug: 'owner' }],
};

/** #451: the screens that list and describe the clinic's people call a person with no name by the e-mail they sign in with, and never by nothing. */
describe.each(['en', 'ar'] as const)('a person with no name, in %s', (language) => {
  beforeEach(async () => {
    await switchLanguage(language);
    vi.mocked(usersApi.list).mockReset().mockResolvedValue([owner]);
    vi.mocked(rolesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(branchesApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(branchesApi.listRooms).mockReset().mockResolvedValue([]);
  });

  it('is named in their row, on every action of it, and at the top of their details', async () => {
    renderPage(<AdminUsers />, { route: '/admin/users', path: '/admin/users' });
    const row = (await screen.findAllByText(EMAIL))[0].closest('tr')!;
    // The number, the person, the e-mail column.
    expect(within(within(row).getAllByRole('cell')[1]).getByText(EMAIL)).toBeInTheDocument();
    const actions = within(row).getAllByRole('button').map((button) => button.getAttribute('aria-label')).filter((label) => label !== null);
    expect(actions.length).toBeGreaterThan(2);
    for (const label of actions) expect(label).toContain(EMAIL);

    await userEvent.click(row.querySelector('[data-row-details]')!);
    expect(within(await screen.findByRole('dialog')).getByRole('heading', { name: new RegExp(EMAIL) })).toBeInTheDocument();
  });

  it('is named in their branch\'s team', async () => {
    renderPage(<BranchTeam branchId="br1" branchName="Main" />);
    expect(await screen.findByText(EMAIL)).toBeInTheDocument();
  });

  // `providerName` used to answer a space, which is a name to every check that asks for one.
  it('is not the one who reopened a visit: it was reopened, on a date', () => {
    render(<EditedMark at="2026-10-02T09:00:00.000Z" by={providerName({ first_name: '', last_name: '', first_name_ar: null, last_name_ar: null }, language)} />);
    expect(screen.getByTitle(language === 'en' ? /^Reopened on / : /^أُعيد فتحها في /)).toBeInTheDocument();
  });

  it('is named over their own photo', () => {
    renderPage(<MyProfileDialog open onClose={vi.fn()} />, { user: { ...adminUser, email: EMAIL, first_name: '', last_name: '' } });
    // Twice: the name, and the sign-in e-mail further down.
    expect(within(screen.getByRole('dialog')).getAllByText(EMAIL)).toHaveLength(2);
  });
});
