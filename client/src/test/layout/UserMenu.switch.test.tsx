import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UserMenu from '../../layout/UserMenu';
import * as authApi from '../../api/auth';
import { adminUser } from '../mocks/api';
import { renderPage } from '../render';

vi.mock('../../api/auth');

const clinics: authApi.MembershipChoice[] = [
  { user_id: 'm1', organization: { id: 'o1', name: 'Smile Dental', name_ar: null, slug: 'smile', has_logo: false, status: 'active' }, roles: ['doctor'], current: true },
  { user_id: 'm2', organization: { id: 'o2', name: 'Bright Clinic', name_ar: null, slug: 'bright', has_logo: false, status: 'active' }, roles: ['doctor'], current: false },
];

/** 035 (T014; MVP v1.31 §6 rule 30, SC-001): the second clinic is two clicks away — the menu, then the clinic. */
describe('<UserMenu> switch clinic', () => {
  beforeEach(() => {
    vi.mocked(authApi.memberships).mockReset();
    vi.mocked(authApi.switchMembership).mockReset();
  });

  it('offers the person’s other clinic and switches to it', async () => {
    vi.mocked(authApi.memberships).mockResolvedValue(clinics);
    vi.mocked(authApi.switchMembership).mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    renderPage(<UserMenu />, { user: adminUser });
    await user.click(screen.getByRole('button', { name: /Admin User/ }));
    await user.click(await within(screen.getByRole('dialog')).findByRole('button', { name: 'Switch clinic' }));
    const dialog = await screen.findByRole('dialog', { name: 'Switch clinic' });
    expect(within(dialog).getByRole('button', { name: /Smile Dental/ })).toBeDisabled();
    await user.click(within(dialog).getByRole('button', { name: /Bright Clinic/ }));
    await waitFor(() => expect(authApi.switchMembership).toHaveBeenCalledWith('m2'));
  });

  it('shows no switch for someone in one clinic', async () => {
    vi.mocked(authApi.memberships).mockResolvedValue([clinics[0]]);
    const user = userEvent.setup();
    renderPage(<UserMenu />, { user: adminUser });
    await user.click(screen.getByRole('button', { name: /Admin User/ }));
    await waitFor(() => expect(authApi.memberships).toHaveBeenCalled());
    expect(within(screen.getByRole('dialog')).queryByRole('button', { name: 'Switch clinic' })).toBeNull();
  });
});
