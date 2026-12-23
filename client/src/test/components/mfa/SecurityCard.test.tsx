import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import SecurityCard from '../../../components/mfa/SecurityCard';
import * as mfaApi from '../../../api/mfa';
import { renderPage, renderFromSession } from '../../render';
import * as authApi from '../../../api/auth';
import { adminUser } from '../../mocks/api';
import { makeApiError } from '../../mocks/api';
import { t } from '../../setup';

vi.mock('../../../api/auth', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/auth')>()),
  refresh: vi.fn(),
}));

vi.mock('../../../api/mfa', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/mfa')>()),
  getStatus: vi.fn(),
  startSetup: vi.fn(),
  confirmSetup: vi.fn(),
  regenerateRecoveryCodes: vi.fn(),
  turnOff: vi.fn(),
}));

const CODES = Array.from({ length: 10 }, (_, i) => `WXYZ-2345-6789-AB${String(i).padStart(2, '0')}`);

/** 028 (MVP v1.23 §6 rule 22, FR-031, FR-034): *My account → Security*. */
describe('<SecurityCard>', () => {
  beforeEach(() => {
    for (const fn of [mfaApi.getStatus, mfaApi.startSetup, mfaApi.confirmSetup, mfaApi.regenerateRecoveryCodes, mfaApi.turnOff]) vi.mocked(fn).mockReset();
  });

  it('offers Turn on while it is off and walks through set-up to the recovery codes', async () => {
    vi.mocked(mfaApi.getStatus).mockResolvedValueOnce({ enrolled: false, required: false, recovery_codes_left: 0 });
    vi.mocked(mfaApi.startSetup).mockResolvedValue({ secret: 'KRSXG5CTMVRXEZLU', otpauth_uri: 'otpauth://totp/Clinic:a@b.co?secret=KRSXG5CTMVRXEZLU' });
    vi.mocked(mfaApi.confirmSetup).mockResolvedValue(CODES);
    renderPage(<SecurityCard />);

    expect(await screen.findByText(t('mfa.off'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('mfa.turn_off') })).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: t('mfa.turn_on') }));
    expect(await screen.findByText('KRSXG5CTMVRXEZLU')).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText(new RegExp(t('mfa.code'))), '111222');
    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: true, required: false, recovery_codes_left: 10 });
    await userEvent.click(screen.getByRole('button', { name: t('mfa.confirm') }));
    await waitFor(() => expect(mfaApi.confirmSetup).toHaveBeenCalledWith('111222'));
    expect(await screen.findAllByRole('listitem')).toHaveLength(10);
    await userEvent.click(screen.getByLabelText(t('mfa.recovery_saved')));
    await userEvent.click(screen.getByRole('button', { name: t('mfa.done') }));
    expect(await screen.findByText(t('mfa.on'))).toBeInTheDocument();
  });

  it('asks for a current code before new recovery codes, and shows a wrong one as an error', async () => {
    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: true, required: false, recovery_codes_left: 4 });
    vi.mocked(mfaApi.regenerateRecoveryCodes).mockRejectedValueOnce(makeApiError(401, 'The code is not valid')).mockResolvedValueOnce(CODES);
    renderPage(<SecurityCard />);

    await userEvent.click(await screen.findByRole('button', { name: t('mfa.new_codes') }));
    await userEvent.type(screen.getByLabelText(new RegExp(t('mfa.code'))), '000000');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.new_codes') }));
    expect(await screen.findByRole('alert')).toHaveTextContent('The code is not valid');

    await userEvent.clear(screen.getByLabelText(new RegExp(t('mfa.code'))));
    await userEvent.type(screen.getByLabelText(new RegExp(t('mfa.code'))), '123456');
    await userEvent.click(screen.getByRole('button', { name: t('mfa.new_codes') }));
    expect(await screen.findAllByRole('listitem')).toHaveLength(10);
  });

  it('turns it off with a code, and hides Turn off where the factor is required', async () => {
    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: true, required: false, recovery_codes_left: 10 });
    vi.mocked(mfaApi.turnOff).mockResolvedValue(undefined);
    const first = renderPage(<SecurityCard />);
    await userEvent.click(await screen.findByRole('button', { name: t('mfa.turn_off') }));
    await userEvent.type(screen.getByLabelText(new RegExp(t('mfa.code'))), '123456');
    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: false, required: false, recovery_codes_left: 0 });
    await userEvent.click(screen.getByRole('button', { name: t('mfa.turn_off') }));
    await waitFor(() => expect(mfaApi.turnOff).toHaveBeenCalledWith('123456'));
    first.unmount();

    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: true, required: true, recovery_codes_left: 10 });
    renderPage(<SecurityCard />);
    expect(await screen.findByText(t('mfa.required_note'))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('mfa.turn_off') })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: t('mfa.new_codes') })).toBeInTheDocument();
  });

  // 079 (owner decision, 2026-12-23): a local installation has no second factor. A card that offers to set one up - which would never be asked for - is a
  // control reporting a state the product does not have, so there is nothing here to offer.
  it('offers nothing at all on an installation with no second factor', async () => {
    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: false, required: false, recovery_codes_left: 0 });
    renderPage(<SecurityCard />, { user: { ...adminUser, capabilities: { mfa: false } } });
    await waitFor(() => expect(mfaApi.getStatus).toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: t('mfa.turn_on') })).not.toBeInTheDocument();
    expect(screen.queryByText(t('mfa.title'))).not.toBeInTheDocument();
  });

  it('and still lets an account that enrolled on an older build turn it off', async () => {
    // Hiding the card outright would leave a factor nobody can remove.
    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: true, required: false, recovery_codes_left: 10 });
    renderPage(<SecurityCard />, { user: { ...adminUser, capabilities: { mfa: false } } });
    expect(await screen.findByRole('button', { name: t('mfa.turn_off') })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: t('mfa.turn_on') })).not.toBeInTheDocument();
  });

  // The wire, not a hand-built user: the session comes from the API the way a reload gets it, so a capability the server drops on the way is a case that
  // fails. `renderPage`'s bootstrap seam injects `user` directly and cannot see that - the case would assert a shape the server never sends.
  it('hides itself when the session the server sends says this profile has no factor', async () => {
    vi.mocked(authApi.refresh).mockResolvedValue({
      user: { ...adminUser, capabilities: { mfa: false } },
      support: null,
    } as never);
    vi.mocked(mfaApi.getStatus).mockResolvedValue({ enrolled: false, required: false, recovery_codes_left: 0 });
    renderFromSession(<SecurityCard />);
    // The card mounts and asks for its status first; the button appears with the initial render and has to be gone once the session has arrived. A
    // capability the payload dropped leaves it there, and this waits until it fails.
    await waitFor(() => expect(mfaApi.getStatus).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByRole('button', { name: t('mfa.turn_on') })).not.toBeInTheDocument());
  });
});
