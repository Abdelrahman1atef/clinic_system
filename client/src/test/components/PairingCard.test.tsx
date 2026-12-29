import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PairingCard } from '../../components/PairingCard';
import * as deviceApi from '../../api/devices';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser } from '../mocks/api';

vi.mock('../../api/devices', () => ({ listDevices: vi.fn(), mintPairingCode: vi.fn() }));

const owner = { ...adminUser, permissions: [...adminUser.permissions, 'organization:write'] };
const reader = { ...adminUser, permissions: adminUser.permissions.filter((permission) => permission !== 'organization:write') };

const render = (user = owner) => renderPage(<PairingCard />, { user });

/** T029 (079 WP-06, G19): the code the Owner reads off the host, and the machines that joined with one. */
describe('<PairingCard>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    for (const fn of Object.values(deviceApi)) if (vi.isMockFunction(fn)) fn.mockReset();
    vi.mocked(deviceApi.listDevices).mockResolvedValue([]);
  });

  it('mints a code and shows the address, the expiry and the fingerprint beside it', async () => {
    // The three values the setup's join page asks for, on one screen: the address to type, the code to type, and the fingerprint the other machine
    // will check the certificate against. Ten minutes is short enough that the expiry is part of the instruction, not a detail.
    vi.mocked(deviceApi.mintPairingCode).mockResolvedValue({
      code: '4F2A9C31',
      expires_at: '2026-12-29T02:20:00.000Z',
      fingerprint: 'AA:BB:CC:DD',
    });
    render();
    await userEvent.click(await screen.findByRole('button', { name: /create a pairing code/i }));

    expect(await screen.findByText('4F2A9C31')).toBeTruthy();
    expect(screen.getByText('AA:BB:CC:DD')).toBeTruthy();
    // The address is the one the Owner is looking at, not a constant: the component reads `window.location.origin`, which under jsdom is
    // `http://localhost:3000`. Asserting that value is asserting the property - a literal `https://clinic.local` would be asserting this test's own
    // environment rather than the card.
    expect(screen.getByText(window.location.origin)).toBeTruthy();
    // The code is minted, not merely shown: one call, from the button.
    expect(deviceApi.mintPairingCode).toHaveBeenCalledTimes(1);
  });

  it('lists the machines that joined, and says a revoked one is revoked', async () => {
    vi.mocked(deviceApi.listDevices).mockResolvedValue([
      { id: 'd1', name: 'RECEPTION-2', root_fingerprint: 'AA:BB', enrolled_at: '2026-12-28T10:00:00.000Z', last_seen_at: '2026-12-28T12:00:00.000Z', revoked_at: null },
      { id: 'd2', name: 'OLD-LAPTOP', root_fingerprint: 'AA:BB', enrolled_at: '2026-12-20T10:00:00.000Z', last_seen_at: null, revoked_at: '2026-12-27T10:00:00.000Z' },
    ]);
    render();

    expect(await screen.findByText('RECEPTION-2')).toBeTruthy();
    expect(screen.getByText('OLD-LAPTOP')).toBeTruthy();
    expect(screen.getByText('revoked')).toBeTruthy();
    // A machine that has not been seen since it joined says that, rather than showing an empty cell a person would read as "now".
    expect(screen.getByText('not since it joined')).toBeTruthy();
  });

  it('says no machine has joined yet rather than showing an empty table', async () => {
    render();
    expect(await screen.findByText('No other machine has joined this clinic yet.')).toBeTruthy();
  });

  it('renders nothing for a user who cannot mint, because the routes refuse them anyway', async () => {
    render(reader);
    await waitFor(() => expect(deviceApi.listDevices).not.toHaveBeenCalled());
    expect(screen.queryByRole('button', { name: /create a pairing code/i })).toBeNull();
  });

  it('keeps the failure visible when the code cannot be minted', async () => {
    // A hosted installation has no local root and the server refuses with `errors.pairing_unavailable`; the card shows what it said rather than
    // an empty box that reads as "minting worked and the code is blank".
    // A real `ApiError`, because that is what the card's `isApiError` branch tests for - a plain Error would fall through to the generic sentence and
    // this case would then be asserting the wrong behaviour.
    vi.mocked(deviceApi.mintPairingCode).mockRejectedValue(new ApiError(409, 'pairing is not available on this installation'));
    render();
    await userEvent.click(await screen.findByRole('button', { name: /create a pairing code/i }));
    expect(await screen.findByText(/pairing is not available/i)).toBeTruthy();
  });
});
