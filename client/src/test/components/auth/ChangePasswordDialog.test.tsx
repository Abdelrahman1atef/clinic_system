import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ChangePasswordDialog from '../../../components/auth/ChangePasswordDialog';
import * as authApi from '../../../api/auth';
import { renderPage } from '../../render';
import { makeApiError, adminUser } from '../../mocks/api';
import { t } from '../../setup';

vi.mock('../../../api/auth');

/** 026 (FR-005a): the user menu's change-password dialog. */
describe('<ChangePasswordDialog>', () => {
  beforeEach(() => {
    vi.mocked(authApi.changePassword).mockReset();
  });

  const openDialog = () => renderPage(<ChangePasswordDialog open onClose={() => undefined} />);

  it('submits current + new password and shows a success toast', async () => {
    vi.mocked(authApi.changePassword).mockResolvedValue({ user: adminUser, support: null });
    openDialog();
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.current_password'))), 'OldPass1');
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.new_password'))), 'NewStrong1');
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.confirm_password'))), 'NewStrong1');
    await userEvent.click(screen.getByRole('button', { name: t('auth.change_password') }));
    await waitFor(() => expect(authApi.changePassword).toHaveBeenCalledWith('OldPass1', 'NewStrong1'));
    expect(await screen.findByText(t('auth.password_changed'))).toBeInTheDocument();
  });

  it('shows a mismatch error when the confirmation differs, without calling the API', async () => {
    openDialog();
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.current_password'))), 'OldPass1');
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.new_password'))), 'NewStrong1');
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.confirm_password'))), 'Different1');
    await userEvent.click(screen.getByRole('button', { name: t('auth.change_password') }));
    expect(await screen.findByText(t('auth.passwords_mismatch'))).toBeInTheDocument();
    expect(authApi.changePassword).not.toHaveBeenCalled();
  });

  it('shows the server field error for a wrong current password', async () => {
    vi.mocked(authApi.changePassword).mockRejectedValue(
      makeApiError(400, 'Current password is incorrect', { current_password: 'Current password is incorrect' })
    );
    openDialog();
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.current_password'))), 'wrong');
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.new_password'))), 'NewStrong1');
    await userEvent.type(screen.getByLabelText(new RegExp(t('auth.confirm_password'))), 'NewStrong1');
    await userEvent.click(screen.getByRole('button', { name: t('auth.change_password') }));
    expect(await screen.findAllByText('Current password is incorrect')).not.toHaveLength(0);
  });
});

describe('<ChangePasswordDialog> password visibility', () => {
  const openDialog = () => renderPage(<ChangePasswordDialog open onClose={() => undefined} />);

  it('gives all three password fields a control, hidden until it is pressed', async () => {
    openDialog();
    const current = screen.getByLabelText(new RegExp(t('auth.current_password'))) as HTMLInputElement;
    const next = screen.getByLabelText(new RegExp(t('auth.new_password'))) as HTMLInputElement;
    const confirm = screen.getByLabelText(new RegExp(t('auth.confirm_password'))) as HTMLInputElement;
    expect([current.type, next.type, confirm.type]).toEqual(['password', 'password', 'password']);
    expect(screen.getAllByRole('button', { name: t('ui.input.show_password') })).toHaveLength(3);

    await userEvent.type(next, 'NewStrong1');
    await userEvent.click(screen.getAllByRole('button', { name: t('ui.input.show_password') })[1]);
    expect(next.type).toBe('text');
    expect(next.value).toBe('NewStrong1');
    expect(current.type).toBe('password');
    expect(screen.getByRole('button', { name: t('ui.input.hide_password') })).toBeInTheDocument();
  });
});
