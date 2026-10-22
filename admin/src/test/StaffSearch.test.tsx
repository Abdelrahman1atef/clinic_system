import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage } from './render';
import { switchLanguage } from './setup';
import StaffSearch from '../pages/StaffSearch';
import * as api from '../api/operations';
import type { StaffHit } from '../api/operations';

vi.mock('../api/operations');

const hit = (over: Partial<StaffHit> = {}): StaffHit => ({
  id: 'u-1', name: 'Dana Doctor', email: 'dana@noor.test', status: 'active', roles: ['doctor'], last_login_at: null, locked: true,
  organization: { id: 'org-1', name: 'Al Noor', name_ar: 'النور', status: 'active' }, ...over,
});

/** 027 T092 (SC-003, SC-008): search -> action -> confirm with a reason: three clicks. */
describe('<StaffSearch>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.clearAllMocks();
  });

  it('asks for at least three characters before calling the API', async () => {
    renderPage(<StaffSearch />);
    await userEvent.type(screen.getByLabelText(/E-mail or name/), 'da');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('Type at least 3 characters')).toBeInTheDocument();
    expect(api.searchStaffPeople).not.toHaveBeenCalled();
  });

  it('unlocks in three clicks: search, Unlock, confirm', async () => {
    vi.mocked(api.searchStaffPeople).mockResolvedValue({ items: [hit()], people: [] });
    vi.mocked(api.supportAction).mockResolvedValue(hit({ locked: false }));
    renderPage(<StaffSearch />);
    await userEvent.type(screen.getByLabelText(/E-mail or name/), 'dana');
    await userEvent.click(screen.getByRole('button', { name: 'Search' })); // 1
    const row = within(await screen.findByTestId('staff-u-1'));
    expect(row.getByText('Locked')).toBeInTheDocument();
    await userEvent.click(row.getByRole('button', { name: 'Unlock' })); // 2
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(/Reason/), 'Locked at the desk');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Unlock' })); // 3
    await waitFor(() => expect(api.supportAction).toHaveBeenCalledWith('u-1', 'unlock', 'Locked at the desk'));
    await waitFor(() => expect(within(screen.getByTestId('staff-u-1')).queryByText('Locked')).not.toBeInTheDocument());
  });

  it('will not send an action without a reason', async () => {
    vi.mocked(api.searchStaffPeople).mockResolvedValue({ items: [hit()], people: [] });
    renderPage(<StaffSearch />);
    await userEvent.type(screen.getByLabelText(/E-mail or name/), 'dana');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    await userEvent.click(within(await screen.findByTestId('staff-u-1')).getByRole('button', { name: 'End sessions' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End sessions' }));
    expect(await screen.findByText('Please give a reason')).toBeInTheDocument();
    expect(api.supportAction).not.toHaveBeenCalled();
  });

  it('shows a person in several clinics once and resets their shared factor with a reason (035)', async () => {
    const second = hit({ id: 'u-2', organization: { id: 'org-2', name: 'Bright', name_ar: null, status: 'active' } });
    vi.mocked(api.searchStaffPeople).mockResolvedValue({
      items: [hit(), second],
      people: [{ identity: { id: 'p-1', email: 'dana@noor.test', factor: true, locked: false }, memberships: [hit(), second] }],
    });
    vi.mocked(api.resetIdentityFactor).mockResolvedValue();
    renderPage(<StaffSearch />);
    await userEvent.type(screen.getByLabelText(/E-mail or name/), 'dana');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(await screen.findByText('2 clinics: Al Noor, Bright')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Reset second factor' }));
    const dialog = await screen.findByRole('dialog');
    await userEvent.type(within(dialog).getByRole('textbox'), 'Identity checked by phone');
    await userEvent.click(within(dialog).getByRole('button', { name: 'Reset second factor' }));
    await waitFor(() => expect(api.resetIdentityFactor).toHaveBeenCalledWith('p-1', 'Identity checked by phone'));
  });

  it('says so when nobody matches, and works in Arabic', async () => {
    vi.mocked(api.searchStaffPeople).mockResolvedValue({ items: [], people: [] });
    await switchLanguage('ar');
    renderPage(<StaffSearch />);
    await userEvent.type(screen.getByLabelText(/البريد الإلكتروني أو الاسم/), 'nobody');
    await userEvent.click(screen.getByRole('button', { name: 'بحث' }));
    expect(await screen.findByText('لا يوجد من يطابق')).toBeInTheDocument();
  });
});
