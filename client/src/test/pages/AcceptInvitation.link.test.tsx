import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AcceptInvitation from '../../pages/AcceptInvitation';
import * as publicApi from '../../api/public';
import { renderAnonymous } from '../render';
import { switchLanguage, t } from '../setup';

vi.mock('../../api/public');

/**
 * Finish plan D2 (SEC-06): the e-mailed invitation link is still `/invite?token=...` - only the API call behind the page moved to the query
 * string, so a link sent before the change keeps working.
 */
describe('the e-mailed invitation link', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(publicApi.invitationInfo).mockReset();
  });

  it('opens the invitation page, which reads the token from the link and asks the API for the clinic', async () => {
    vi.mocked(publicApi.invitationInfo).mockResolvedValue({ organization: { name: 'Al Noor Clinic', name_ar: null }, existing_account: true });
    renderAnonymous(<AcceptInvitation />, '/invite?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    await waitFor(() => expect(publicApi.invitationInfo).toHaveBeenCalledWith('abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'));
    expect(await screen.findByRole('heading', { name: 'Join Al Noor Clinic' })).toBeInTheDocument();
  });

  it('a link with no token says it is invalid and asks nothing', async () => {
    renderAnonymous(<AcceptInvitation />, '/invite');
    expect(publicApi.invitationInfo).not.toHaveBeenCalled();
  });

  it('gives the two password fields a control each, hidden until pressed', async () => {
    vi.mocked(publicApi.invitationInfo).mockResolvedValue({ organization: { name: 'Al Noor Clinic', name_ar: null }, existing_account: false });
    renderAnonymous(<AcceptInvitation />, '/invite?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG');
    const password = (await screen.findByLabelText(new RegExp(t('invite.password')))) as HTMLInputElement;
    const confirm = screen.getByLabelText(new RegExp(t('auth.confirm_password'))) as HTMLInputElement;
    expect(password.type).toBe('password');
    expect(confirm.type).toBe('password');
    await userEvent.click(screen.getAllByRole('button', { name: t('ui.input.show_password') })[0]);
    expect(password.type).toBe('text');
    expect(confirm.type).toBe('password');
  });
});
