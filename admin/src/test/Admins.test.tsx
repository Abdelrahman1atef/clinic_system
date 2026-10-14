import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderPage, owner } from './render';
import { switchLanguage, t } from './setup';
import Admins from '../pages/Admins';
import * as adminsApi from '../api/admins';
import type { AdminRow } from '../api/admins';
import { ApiError } from '../api/client';

vi.mock('../api/admins');

const list = vi.mocked(adminsApi.list);
const invite = vi.mocked(adminsApi.invite);
const update = vi.mocked(adminsApi.update);
const resetFactor = vi.mocked(adminsApi.resetFactor);

const row = (overrides: Partial<AdminRow>): AdminRow => ({
  id: 'x',
  name: 'Someone',
  email: 'someone@platform.test',
  role: 'platform_viewer',
  status: 'active',
  last_login_at: null,
  factor_enrolled_at: null,
  ...overrides,
});

const ROWS: AdminRow[] = [
  row({ id: owner.id, name: owner.name, email: owner.email, role: 'platform_owner', last_login_at: '2026-10-12T08:00:00Z' }),
  row({ id: 'b-2', name: 'Sam Support', email: 'sam@platform.test', role: 'platform_support' }),
  row({ id: 'c-3', name: 'Dana Deactivated', email: 'dana@platform.test', status: 'deactivated' }),
];

describe('<Admins>', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    list.mockResolvedValue(ROWS);
  });

  it('lists the administrators with role, status and last sign-in', async () => {
    renderPage(<Admins />);
    expect(await screen.findByText('Sam Support')).toBeInTheDocument();
    expect(screen.getByText(t('admins.statuses.deactivated'))).toBeInTheDocument();
    expect(screen.getAllByText(t('admins.never'), { selector: 'td' })).toHaveLength(2);
    expect(screen.getByRole('combobox', { name: t('admins.role_of', { name: 'Sam Support' }) })).toHaveValue('platform_support');
  });

  it('invites an administrator and refreshes the list', async () => {
    invite.mockResolvedValue(row({ id: 'd-4', name: 'New Person', role: 'platform_finance', status: 'invited' }));
    renderPage(<Admins />);
    await screen.findByText('Sam Support');
    await userEvent.click(screen.getByRole('button', { name: t('admins.invite') }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('admins.name'))), 'New Person');
    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('admins.email'))), 'new@platform.test');
    await userEvent.selectOptions(within(dialog).getByLabelText(new RegExp(t('admins.role'))), 'platform_finance');
    await userEvent.click(within(dialog).getByRole('button', { name: t('admins.send_invitation') }));
    await waitFor(() => expect(invite).toHaveBeenCalledWith({ name: 'New Person', email: 'new@platform.test', role: 'platform_finance' }));
    await waitFor(() => expect(list).toHaveBeenCalledTimes(2));
  });

  it('shows a server field error in the invite dialog and keeps it open', async () => {
    invite.mockRejectedValue(new ApiError(409, 'Email already in use', { email: 'Email already in use' }));
    renderPage(<Admins />);
    await screen.findByText('Sam Support');
    await userEvent.click(screen.getByRole('button', { name: t('admins.invite') }));
    const dialog = screen.getByRole('dialog');
    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('admins.name'))), 'Dup');
    await userEvent.type(within(dialog).getByLabelText(new RegExp(t('admins.email'))), 'sam@platform.test');
    await userEvent.click(within(dialog).getByRole('button', { name: t('admins.send_invitation') }));
    expect((await within(dialog).findAllByText('Email already in use')).length).toBeGreaterThan(0);
  });

  it('changes a role from the table', async () => {
    update.mockResolvedValue(row({ id: 'b-2', role: 'platform_finance' }));
    renderPage(<Admins />);
    await screen.findByText('Sam Support');
    await userEvent.selectOptions(screen.getByRole('combobox', { name: t('admins.role_of', { name: 'Sam Support' }) }), 'platform_finance');
    await waitFor(() => expect(update).toHaveBeenCalledWith('b-2', { role: 'platform_finance' }));
  });

  it('asks before deactivating, and reports the last-owner refusal', async () => {
    update.mockRejectedValue(new ApiError(409, 'The last active platform owner cannot be removed or demoted.'));
    renderPage(<Admins />);
    await screen.findByText('Sam Support');
    const myRow = screen.getByText(owner.name).closest('tr') as HTMLElement;
    await userEvent.click(within(myRow).getByRole('button', { name: t('admins.deactivate') }));
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(t('admins.confirm.deactivate_body', { name: owner.name }))).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: t('common.confirm') }));
    expect(await within(dialog).findByText(/last active platform owner/i)).toBeInTheDocument();
    expect(update).toHaveBeenCalledWith(owner.id, { status: 'deactivated' });
  });

  it('offers reactivate for a deactivated administrator and reset only for others', async () => {
    renderPage(<Admins />);
    await screen.findByText('Sam Support');
    const danaRow = screen.getByText('Dana Deactivated').closest('tr') as HTMLElement;
    expect(within(danaRow).getByRole('button', { name: t('admins.reactivate') })).toBeInTheDocument();
    expect(within(danaRow).queryByRole('button', { name: t('admins.reset_factor') })).not.toBeInTheDocument();
    const myRow = screen.getByText(owner.name).closest('tr') as HTMLElement;
    expect(within(myRow).queryByRole('button', { name: t('admins.reset_factor') })).not.toBeInTheDocument();
    const samRow = screen.getByText('Sam Support').closest('tr') as HTMLElement;
    resetFactor.mockResolvedValue(row({ id: 'b-2', status: 'pending_factor' }));
    await userEvent.click(within(samRow).getByRole('button', { name: t('admins.reset_factor') }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: t('common.confirm') }));
    await waitFor(() => expect(resetFactor).toHaveBeenCalledWith('b-2'));
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderPage(<Admins />);
    expect(await screen.findByRole('heading', { name: 'المسؤولون' })).toBeInTheDocument();
  });
});
