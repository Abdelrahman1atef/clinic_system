import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

import ClinicLicence from '../../pages/ClinicLicence';
import * as licenceApi from '../../api/licence';
import { ApiError } from '../../api/client';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/licence', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/licence')>();
  return { ...actual, getLicence: vi.fn(), importLicence: vi.fn() };
});

/**
 * 079 (licence): the Owner's licence screen.
 *
 * Four things have to hold, in the order they matter to a clinic: the warning appears in the last month and again in the last week and nowhere
 * earlier; an import re-renders from the state the server answers rather than from the screen's own reading of the file; a refusal is shown as the
 * sentence the file earned; and - the one this page would fail on - **it never implies that clinical work or the local backup are at risk**, because
 * they are not, in any state.
 */

const licensed = (overrides: Partial<licenceApi.LicenceStatus> = {}): licenceApi.LicenceStatus => ({
  configured: true,
  state: 'valid',
  gates: { clinicalUse: true, localBackup: true, updates: true, cloudBackup: true },
  daysRemaining: 214,
  warning: 'none',
  evaluatedAt: '2027-06-01T00:00:00.000Z',
  reason: 'this installation is licensed until 2028-01-01T23:59:59.999Z.',
  installation: { identifier: 'a'.repeat(32), fingerprint: 'b'.repeat(64) },
  vendorKeyPresent: true,
  ...overrides,
});

const renderScreen = () => renderPage(<ClinicLicence />, { route: '/settings/licence', path: '/settings/licence' });

describe('<ClinicLicence>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(licenceApi.getLicence).mockReset().mockResolvedValue(licensed());
    vi.mocked(licenceApi.importLicence).mockReset();
  });

  it('shows a licensed installation with its period and no warning', async () => {
    renderScreen();
    await waitFor(() => expect(screen.getByText('Licensed')).toBeInTheDocument());
    expect(screen.getByText(/214 days left/)).toBeInTheDocument();
    expect(screen.queryByText(/ends in less than a month/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/ends in less than a week/i)).not.toBeInTheDocument();
  });

  it('warns in the last month, and says the same period in its own words', async () => {
    vi.mocked(licenceApi.getLicence).mockResolvedValue(
      licensed({ state: 'warning', warning: 'advance', daysRemaining: 21, reason: "this installation's paid period ends on 2028-01-01T23:59:59.999Z (21 days left)." }),
    );
    renderScreen();
    await waitFor(() => expect(screen.getByText(/ends in less than a month/i)).toBeInTheDocument());
    // One fact, said once, and each half scoped to its own section: the banner names the date and not the count, the card names the count. Scoped
    // rather than counted alone, so a later edit that moves a line between them fails here instead of passing on the other one.
    // Two things on this page carry role="status": the licence banner and the app shell's toast host, which is mounted on every screen. The banner is
    // the one that is not the chrome's - a bare `getByRole('status')` finds both and fails on a screen that is behaving correctly.
    const banners = screen.getAllByRole('status').filter((node) => !node.hasAttribute('data-app-chrome'));
    expect(banners).toHaveLength(1);
    const banner = within(banners[0]);
    expect(banner.getByText(/paid period ends on 2028-01-01T23:59:59.999Z\./)).toBeInTheDocument();
    expect(banner.queryByText(/21 days left/)).not.toBeInTheDocument();
    expect(banner.queryByText(/\(21 days left\)/)).not.toBeInTheDocument();
    expect(screen.getAllByText(/21 days left/)).toHaveLength(1);
  });

  it('warns in the last week with its own sentence', async () => {
    vi.mocked(licenceApi.getLicence).mockResolvedValue(licensed({ state: 'warning', warning: 'final', daysRemaining: 6 }));
    renderScreen();
    await waitFor(() => expect(screen.getByText(/ends in less than a week/i)).toBeInTheDocument());
    expect(screen.queryByText(/ends in less than a month/i)).not.toBeInTheDocument();
  });

  it('re-renders from the state the server answers after an import, not from its own reading of the file', async () => {
    vi.mocked(licenceApi.getLicence).mockResolvedValue(licensed({ state: 'lapsed', warning: 'none', daysRemaining: -3, gates: { clinicalUse: true, localBackup: true, updates: false, cloudBackup: false } }));
    vi.mocked(licenceApi.importLicence).mockResolvedValue(licensed({ state: 'valid', daysRemaining: 365 }));
    renderScreen();
    await waitFor(() => expect(screen.getByText('The paid period has ended')).toBeInTheDocument());

    const file = new File([JSON.stringify({ payload: 'x', signature: 'y' })], 'licence.json', { type: 'application/json' });
    await userEvent.upload(screen.getByLabelText('Choose the licence file'), file);

    await waitFor(() => expect(screen.getByText('Licensed')).toBeInTheDocument());
    expect(licenceApi.importLicence).toHaveBeenCalledWith(JSON.stringify({ payload: 'x', signature: 'y' }));
    expect(screen.queryByText('The paid period has ended')).not.toBeInTheDocument();
  });

  it('shows the refusal the server gave for the file, not a generic failure', async () => {
    // The server sends the refusal in the error payload, which `ApiError` keeps as `details` - the fourth argument. Passing it as the third put it in
    // `fieldErrors`, where the screen never looks, so the case was exercising the fallback while claiming to prove the sentence.
    vi.mocked(licenceApi.importLicence).mockRejectedValue(new ApiError(422, 'errors.licence_refused', {}, { refusal: 'the licence signature does not match its contents.' }));
    renderScreen();
    await waitFor(() => expect(screen.getByText('Licensed')).toBeInTheDocument());

    const file = new File(['{}'], 'licence.json', { type: 'application/json' });
    await userEvent.upload(screen.getByLabelText('Choose the licence file'), file);

    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('the licence signature does not match its contents.'));
  });

  it('never says the clinic\'s work or its own backup are at risk, even when the period has ended', async () => {
    vi.mocked(licenceApi.getLicence).mockResolvedValue(
      licensed({ state: 'lapsed', warning: 'none', daysRemaining: -3, gates: { clinicalUse: true, localBackup: true, updates: false, cloudBackup: false }, reason: 'the paid period ended on 2028-01-01T23:59:59.999Z.' }),
    );
    renderScreen();
    await waitFor(() => expect(screen.getByText('The paid period has ended')).toBeInTheDocument());

    // The positive sentence is there, and the words that would frighten a clinic are not.
    expect(screen.getByText(/Clinical work and the backup on this computer keep working in every state/)).toBeInTheDocument();
    expect(screen.queryByText(/risk|danger|lose your|lost/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/clinical use has ended|backup has stopped/i)).not.toBeInTheDocument();
  });

  it('says so plainly when the installation carries no licence at all', async () => {
    vi.mocked(licenceApi.getLicence).mockResolvedValue(licensed({ configured: false, state: 'absent', installation: null, vendorKeyPresent: false, reason: 'this installation carries no licence: it is either hosted, or a desktop installation whose data root is not configured.' }));
    renderScreen();
    await waitFor(() => expect(screen.getByText('No licence on this installation')).toBeInTheDocument());
    expect(screen.queryByText(/Installation identifier/)).not.toBeInTheDocument();
  });
});
