import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { HallScreens } from '../../../components/branches/HallScreens';
import * as branchesApi from '../../../api/branches';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/branches', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../api/branches')>()),
  listDisplays: vi.fn(),
  addDisplay: vi.fn(),
  removeDisplay: vi.fn(),
}));

const screenRow = (over: Partial<branchesApi.HallScreen> = {}): branchesApi.HallScreen => ({
  id: 'd1', name: 'Main hall', created_at: '2026-10-26T08:00:00.000Z', last_seen_at: null, revoked_at: null, ...over,
});

/**
 * 044 (MVP v1.42 §8 rule 26; audit 2026-10-25 TEN-01): the Owner and Admins add a hall screen and copy its link once — the
 * TV opens it without any staff sign-in — and remove a screen to stop it.
 */
describe('<HallScreens>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(branchesApi.listDisplays).mockReset().mockResolvedValue([screenRow()]);
    vi.mocked(branchesApi.addDisplay).mockReset();
    vi.mocked(branchesApi.removeDisplay).mockReset().mockResolvedValue(undefined);
  });

  it('lists the live screens and adds one, showing its link once', async () => {
    const user = userEvent.setup();
    vi.mocked(branchesApi.addDisplay).mockResolvedValue({ ...screenRow({ id: 'd2', name: 'Lobby TV' }), key: 'k', url: 'https://clinic.example.com/waiting-display#key=k' });
    renderPage(<HallScreens branchId="br1" />);
    expect(await screen.findByText('Main hall')).toBeInTheDocument();
    await user.type(screen.getByLabelText('Screen name'), 'Lobby TV');
    await user.click(screen.getByRole('button', { name: 'Add screen' }));
    await waitFor(() => expect(branchesApi.addDisplay).toHaveBeenCalledWith('br1', 'Lobby TV'));
    const link = await screen.findByRole('textbox', { name: 'Link for Lobby TV' });
    expect(link).toHaveValue('https://clinic.example.com/waiting-display#key=k');
    expect(screen.getByText(/shown only now/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Open on this device/ })).toHaveAttribute('href', 'https://clinic.example.com/waiting-display#key=k');
  });

  it('removes a screen', async () => {
    const user = userEvent.setup();
    renderPage(<HallScreens branchId="br1" />);
    const row = (await screen.findByText('Main hall')).closest('li') as HTMLElement;
    vi.mocked(branchesApi.listDisplays).mockResolvedValue([screenRow({ revoked_at: '2026-10-26T09:00:00.000Z' })]);
    await user.click(within(row).getByRole('button', { name: 'Remove Main hall' }));
    await waitFor(() => expect(branchesApi.removeDisplay).toHaveBeenCalledWith('br1', 'd1'));
    expect(await screen.findByText('No hall screen yet.')).toBeInTheDocument();
  });
});
