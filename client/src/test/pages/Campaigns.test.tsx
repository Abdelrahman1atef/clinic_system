import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Campaigns from '../../pages/Campaigns';
import RequirePermission from '../../components/RequirePermission';
import * as campaignsApi from '../../api/campaigns';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { receptionistUser } from '../mocks/api';
import { campaign, marketer } from '../components/campaigns/fixtures';
import { segmentReader } from '../components/segments/fixtures';

vi.mock('../../api/campaigns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/campaigns')>();
  return { ...actual, list: vi.fn() };
});

const page = (items: campaignsApi.CampaignSummary[], total = items.length): campaignsApi.Page<campaignsApi.CampaignSummary> => ({ items, total, skip: 0, take: 25 });

const COMPLETED = campaign({
  id: 'c2', name: 'Summer offer', status: 'completed', channel: 'sms', segment: { id: 'seg-2', name: 'Old list', deleted: true }, completed_at: '2026-09-02T09:05:00.000Z',
  eligible_count: 3, excluded_counts: {}, messages: { queued: 0, sent: 0, delivered: 2, read: 1, failed: 0, skipped: 0 },
});

const renderCampaigns = (user: typeof marketer = marketer) =>
  renderPage(
    <RequirePermission permission="segmentation:read">
      <Campaigns />
    </RequirePermission>,
    { route: '/marketing/campaigns', path: '/marketing/campaigns', user, extraRoutes: <Route path="/dashboard" element={<p>dashboard page</p>} /> }
  );

/** 024 US5 T035 (contracts/ui.md *Campaigns*; FR-020). */
describe('<Campaigns>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(campaignsApi.list).mockReset().mockResolvedValue(page([campaign(), COMPLETED]));
  });

  it('lists the campaigns newest first: name (opens it), segment, channel, state, dates and the numbers', async () => {
    renderCampaigns();
    const row = within(await screen.findByTestId('campaign-c1'));
    expect(campaignsApi.list).toHaveBeenCalledWith({ status: undefined, skip: 0, take: 25 });
    expect(row.getByRole('link', { name: 'Recall due — 2026-10-08' })).toHaveAttribute('href', '/marketing/campaigns/c1');
    expect(row.getByText('Recall due — 6 months')).toBeInTheDocument();
    expect(row.getByText('WhatsApp')).toBeInTheDocument();
    expect(row.getByText('Sending')).toBeInTheDocument();
    const cells = row.getAllByRole('cell').map((c) => c.textContent);
    // Eligible 7; sent = sent + delivered + read = 3; failed 1; excluded 2 + 1 = 3.
    expect(cells.slice(-4)).toEqual(['7', '3', '1', '3']);
    const done = within(screen.getByTestId('campaign-c2'));
    expect(done.getByText('Old list (deleted)')).toBeInTheDocument();
    expect(done.getByText('Completed')).toBeInTheDocument();
    expect(done.getAllByRole('cell').map((c) => c.textContent).slice(-4)).toEqual(['3', '3', '0', '0']);
    expect(screen.getByRole('link', { name: t('campaigns.list.open_segments') })).toHaveAttribute('href', '/marketing/segments');
  });

  it('filters by state, back to the first page', async () => {
    renderCampaigns();
    await screen.findByTestId('campaign-c1');
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'completed');
    await waitFor(() => expect(campaignsApi.list).toHaveBeenLastCalledWith({ status: 'completed', skip: 0, take: 25 }));
  });

  it('pages a long list', async () => {
    vi.mocked(campaignsApi.list).mockResolvedValue(page([campaign()], 30));
    renderCampaigns();
    await screen.findByTestId('campaign-c1');
    await userEvent.click(screen.getByRole('button', { name: /next/i }));
    await waitFor(() => expect(campaignsApi.list).toHaveBeenLastCalledWith({ status: undefined, skip: 25, take: 25 }));
  });

  it('shows an empty state that leads to the segments, and says when no campaign has the chosen state', async () => {
    vi.mocked(campaignsApi.list).mockResolvedValue(page([]));
    renderCampaigns(segmentReader);
    expect(await screen.findByText(t('campaigns.list.empty_title'))).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: t('campaigns.list.open_segments') })).toHaveLength(2);
    await userEvent.selectOptions(screen.getByLabelText('Status'), 'cancelled');
    expect(await screen.findByText(t('campaigns.list.no_results'))).toBeInTheDocument();
  });

  it('sends a user without Segmentation Read to the dashboard', async () => {
    renderCampaigns(receptionistUser as typeof marketer);
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(campaignsApi.list).not.toHaveBeenCalled();
  });

  it('is written in Arabic', async () => {
    await switchLanguage('ar');
    renderCampaigns();
    const row = within(await screen.findByTestId('campaign-c1'));
    expect(screen.getByRole('heading', { name: t('campaigns.title') })).toHaveTextContent('الحملات');
    expect(row.getByText('قيد الإرسال')).toBeInTheDocument();
    expect(within(screen.getByTestId('campaign-c2')).getByText('Old list (محذوفة)')).toBeInTheDocument();
  });
});
