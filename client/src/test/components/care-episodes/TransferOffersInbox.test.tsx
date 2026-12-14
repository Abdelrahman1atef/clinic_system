import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../../../api/client';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import * as careEpisodesApi from '../../../api/care-episodes';
import { TransferOffersInbox } from '../../../components/care-episodes/TransferOffersInbox';
import { renderPage } from '../../render';
import { doctorUser } from '../../mocks/api';
import { switchLanguage } from '../../setup';

vi.mock('../../../api/care-episodes', () => ({ myTransferOffers: vi.fn(), respondToTransferOffer: vi.fn() }));

const doctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'care_episodes:accept_transfer'] };
const offer: careEpisodesApi.TransferOffer = {
  id: 'offer-1', kind: 'provider', status: 'pending', reason: 'Covering the next part of care', reason_category: 'coverage',
  expected_revision: 2, expires_at: new Date(Date.now() + 86_400_000).toISOString(), created_at: new Date().toISOString(),
  initiated_by_id: 'from-1', target_user_id: doctor.id, is_target: true,
  from_user: { id: 'from-1', first_name: 'Mona', last_name: 'Doctor', first_name_ar: null, last_name_ar: null },
  target_user: { id: doctor.id, first_name: doctor.first_name, last_name: doctor.last_name, first_name_ar: null, last_name_ar: null },
  initiator: { id: 'from-1', first_name: 'Mona', last_name: 'Doctor', first_name_ar: null, last_name_ar: null },
  episode: { id: 'episode-1', revision: 2, status: 'active', encounter: { id: 'enc-1', encounter_number: 'V-102', status: 'in_progress' }, appointment: null },
};

describe('<TransferOffersInbox>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(careEpisodesApi.myTransferOffers).mockReset().mockResolvedValue([offer]);
    vi.mocked(careEpisodesApi.respondToTransferOffer).mockReset().mockResolvedValue({ id: offer.id, status: 'accepted' });
  });

  it('shows a minimal offer summary and accepts the targeted offer', async () => {
    const user = userEvent.setup();
    renderPage(<TransferOffersInbox />, { user: doctor as typeof doctorUser });
    await user.click(await screen.findByRole('button', { name: 'Visit responsibility offers (1)' }));
    expect(screen.getByText('Doctor transfer · V-102')).toBeInTheDocument();
    expect(screen.getByText('Reason: Covering the next part of care')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(careEpisodesApi.respondToTransferOffer).toHaveBeenCalledWith('offer-1', 'accept'));
  });

  it('removes stale transfer actions after the API denies acceptance', async () => {
    const user = userEvent.setup();
    vi.mocked(careEpisodesApi.respondToTransferOffer).mockImplementationOnce(async () => {
      vi.mocked(careEpisodesApi.myTransferOffers).mockResolvedValue([]);
      throw new ApiError(409, 'Assignment changed');
    });
    renderPage(<TransferOffersInbox />, { user: doctor as typeof doctorUser });
    await user.click(await screen.findByRole('button', { name: 'Visit responsibility offers (1)' }));
    await user.click(screen.getByRole('button', { name: 'Accept' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: /Visit responsibility offers/ })).not.toBeInTheDocument();
  });

  it('keeps expired and superseded offers out of the actionable count', async () => {
    vi.mocked(careEpisodesApi.myTransferOffers).mockResolvedValue([
      { ...offer, expires_at: new Date(Date.now() - 60_000).toISOString() },
      { ...offer, id: 'offer-2', expected_revision: 1 },
    ]);
    renderPage(<TransferOffersInbox />, { user: doctor as typeof doctorUser });
    await userEvent.click(await screen.findByRole('button', { name: 'Visit responsibility offers (0)' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Accept' })).not.toBeInTheDocument());
    expect(screen.queryByRole('button', { name: 'Reject' })).not.toBeInTheDocument();
  });

  it('does not fetch offers when the user cannot participate in assignment workflows', () => {
    renderPage(<TransferOffersInbox />, { user: doctorUser });
    expect(careEpisodesApi.myTransferOffers).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /Visit responsibility offers/ })).not.toBeInTheDocument();
  });
});
