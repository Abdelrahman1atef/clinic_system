import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route } from 'react-router-dom';
import Campaign, { POLL_MS } from '../../pages/Campaign';
import RequirePermission from '../../components/RequirePermission';
import AlertsBell from '../../layout/AlertsBell';
import * as campaignsApi from '../../api/campaigns';
import * as segmentsApi from '../../api/segments';
import { alertsApi } from '../../api/alerts';
import { notificationsApi } from '../../api/notifications';
import { renderPage } from '../render';
import { switchLanguage, t } from '../setup';
import { makeApiError } from '../mocks/api';
import { RECIPIENTS, campaign, marketer } from '../components/campaigns/fixtures';
import { OPTIONS, segmentReader } from '../components/segments/fixtures';

vi.mock('../../api/campaigns', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/campaigns')>();
  return { ...actual, get: vi.fn(), recipients: vi.fn(), cancel: vi.fn() };
});
vi.mock('../../api/segments', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/segments')>();
  return { ...actual, options: vi.fn() };
});
vi.mock('../../api/alerts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/alerts')>();
  const fns = { list: vi.fn() };
  return { ...actual, ...fns, alertsApi: fns };
});
vi.mock('../../api/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/notifications')>();
  const fns = { list: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn() };
  return { ...actual, ...fns, notificationsApi: fns };
});

const page = (items: campaignsApi.RecipientRow[], total = items.length) => ({ items, total, skip: 0, take: 25 });

const renderCampaign = (user: typeof marketer = marketer) =>
  renderPage(
    <RequirePermission permission="segmentation:read">
      <Campaign />
    </RequirePermission>,
    { route: '/marketing/campaigns/c1', path: '/marketing/campaigns/:id', user, extraRoutes: <Route path="/dashboard" element={<p>dashboard page</p>} /> }
  );

const statValue = (label: string) => screen.getByText(label, { selector: 'div' }).nextElementSibling?.textContent;

/** 024 US5 T035 (contracts/ui.md *Campaign* + `RecipientsTable`; MVP v1.19 §14 rules 15–18, FR-019–FR-021). */
describe('<Campaign>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(campaignsApi.get).mockReset().mockResolvedValue(campaign());
    vi.mocked(campaignsApi.recipients).mockReset().mockResolvedValue(page(RECIPIENTS, 10));
    vi.mocked(campaignsApi.cancel).mockReset().mockResolvedValue(campaign({ status: 'cancelled', cancel_reason: 'user', cancelled_at: '2026-10-08T08:00:00.000Z', cancelled_by: { id: 'u1', name: 'Admin User', name_ar: null } }));
    vi.mocked(segmentsApi.options).mockReset().mockResolvedValue(OPTIONS);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('shows the state, the counts, the conditions as copied, the texts and the recipients', async () => {
    renderCampaign();
    expect(await screen.findByRole('heading', { name: 'Recall due — 2026-10-08' })).toBeInTheDocument();
    expect(campaignsApi.get).toHaveBeenCalledWith('c1');
    expect(screen.getByText('Sending', { selector: 'span' })).toBeInTheDocument();
    expect(statValue('Matched')).toBe('10');
    expect(statValue('Eligible')).toBe('7');
    expect(statValue('Released')).toBe('5');
    expect(statValue('Queued')).toBe('1');
    expect(statValue('Sent')).toBe('3');
    expect(statValue('Delivered')).toBe('2');
    expect(statValue('Failed')).toBe('1');
    expect(statValue('Excluded')).toBe('3');
    expect(screen.getByText('Did not agree to marketing: 2 · Opted out of this channel: 1')).toBeInTheDocument();
    expect(screen.getByText('Last visit more than 180 days ago and Has an upcoming appointment: No')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Recall due — 6 months' })).toHaveAttribute('href', '/marketing/segments/seg-1');
    // The texts as copied, per language.
    expect(screen.getByTestId('campaign-text-ar')).toHaveAttribute('dir', 'rtl');
    expect(screen.getByText('Template: رسالة تسويقية — واتساب')).toBeInTheDocument();
    expect(screen.getByText('خصم 20% على التنظيف')).toBeInTheDocument();
    expect(screen.getByTestId('campaign-text-en')).toHaveTextContent('Hello {{patient_first_name}}, 20% off cleaning this week.');

    // The recipients: their state, the reason and a link to the patient's messages.
    const sara = within(await screen.findByTestId('recipient-P-00001'));
    expect(campaignsApi.recipients).toHaveBeenCalledWith('c1', { status: undefined, skip: 0, take: 25 });
    expect(sara.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1?tab=messages');
    expect(sara.getByText('Delivered')).toBeInTheDocument();
    const omar = within(screen.getByTestId('recipient-P-00002'));
    expect(omar.getByText('Failed')).toBeInTheDocument();
    expect(omar.getByText(`${t('messages.reasons.provider')} — number unreachable`)).toBeInTheDocument();
    expect(within(screen.getByTestId('recipient-P-00003')).getByText('Not yet sent')).toBeInTheDocument();
    expect(within(screen.getByTestId('recipient-P-00004')).getByText('Did not agree to marketing')).toBeInTheDocument();
  });

  it('filters the recipients by state', async () => {
    renderCampaign();
    await screen.findByTestId('recipient-P-00001');
    await userEvent.click(screen.getByRole('radio', { name: 'Excluded' }));
    await waitFor(() => expect(campaignsApi.recipients).toHaveBeenLastCalledWith('c1', { status: 'excluded', skip: 0, take: 25 }));
    await userEvent.click(screen.getByRole('radio', { name: 'Not yet' }));
    await waitFor(() => expect(campaignsApi.recipients).toHaveBeenLastCalledWith('c1', { status: 'pending', skip: 0, take: 25 }));
    await userEvent.click(screen.getByRole('radio', { name: 'Sent' }));
    await waitFor(() => expect(campaignsApi.recipients).toHaveBeenLastCalledWith('c1', { status: 'released', skip: 0, take: 25 }));
  });

  it('cancels a sending campaign after a confirmation naming how many are not yet sent (3 clicks from the list row)', async () => {
    renderCampaign();
    await userEvent.click(await screen.findByRole('button', { name: 'Cancel campaign' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Cancel this campaign?' }));
    // Matched 10 − released 5 − excluded 3 = 2 not yet sent.
    expect(dialog.getByText(t('campaigns.page.cancel_sending', { count: 2 }))).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel campaign' }));
    await waitFor(() => expect(campaignsApi.cancel).toHaveBeenCalledWith('c1'));
    expect(await screen.findByText('Campaign cancelled')).toBeInTheDocument();
    expect(screen.getByText('Cancelled', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel campaign' })).toBeNull();
    // Pending recipients of a cancelled campaign are not sent.
    expect(await within(screen.getByTestId('recipient-P-00003')).findByText('Not sent — campaign cancelled')).toBeInTheDocument();
  });

  it('says nothing was sent yet when cancelling a scheduled campaign, and shows a refused cancel', async () => {
    vi.mocked(campaignsApi.get).mockResolvedValue(campaign({ status: 'scheduled', started_at: null, matched_count: 0, eligible_count: 0, released_count: 0, excluded_counts: {} }));
    vi.mocked(campaignsApi.recipients).mockResolvedValue(page([]));
    vi.mocked(campaignsApi.cancel).mockRejectedValue(makeApiError(409, 'Only a scheduled or sending campaign can be cancelled'));
    renderCampaign();
    expect(await screen.findByText(t('campaigns.page.scheduled_note'))).toBeInTheDocument();
    expect(await screen.findByText(t('campaigns.recipients.empty_scheduled'))).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Cancel campaign' }));
    const dialog = within(await screen.findByRole('dialog'));
    expect(dialog.getByText(t('campaigns.page.cancel_scheduled'))).toBeInTheDocument();
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel campaign' }));
    expect(await screen.findByText('Only a scheduled or sending campaign can be cancelled')).toBeInTheDocument();
  });

  it('offers no Cancel without Segmentation Write + Messages Send, nor on a completed campaign', async () => {
    const first = renderCampaign(segmentReader);
    await screen.findByTestId('recipient-P-00001');
    expect(screen.queryByRole('button', { name: 'Cancel campaign' })).toBeNull();
    first.unmount();

    vi.mocked(campaignsApi.get).mockResolvedValue(campaign({ status: 'completed', completed_at: '2026-10-08T09:00:00.000Z' }));
    renderCampaign();
    await screen.findByTestId('recipient-P-00001');
    expect(screen.getByText('Completed', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel campaign' })).toBeNull();
  });

  it('reloads every 15 seconds while sending, and stops when the page closes', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const view = renderCampaign();
    await screen.findByTestId('recipient-P-00001');
    expect(campaignsApi.get).toHaveBeenCalledTimes(1);
    expect(campaignsApi.recipients).toHaveBeenCalledTimes(1);
    vi.mocked(campaignsApi.get).mockResolvedValue(campaign({ status: 'completed', completed_at: '2026-10-08T09:00:00.000Z', released_count: 7 }));
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS);
    });
    await waitFor(() => expect(campaignsApi.get).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(campaignsApi.recipients).toHaveBeenCalledTimes(2));
    // Completed: no more polling.
    expect(await screen.findByText('Completed', { selector: 'span' })).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS * 2);
    });
    expect(campaignsApi.get).toHaveBeenCalledTimes(2);
    view.unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('also reloads while scheduled, so a campaign sent now shows its start without a manual refresh', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    vi.mocked(campaignsApi.get).mockResolvedValue(campaign({ status: 'scheduled', started_at: null, matched_count: 0, eligible_count: 0, released_count: 0, excluded_counts: {} }));
    const view = renderCampaign();
    expect(await screen.findByText(t('campaigns.page.scheduled_note'))).toBeInTheDocument();
    await screen.findByTestId('recipient-P-00001');
    expect(vi.getTimerCount()).toBe(1);
    expect(campaignsApi.get).toHaveBeenCalledTimes(1);
    vi.mocked(campaignsApi.get).mockResolvedValue(campaign({ status: 'completed', completed_at: '2026-10-08T09:00:00.000Z' }));
    await act(async () => {
      vi.advanceTimersByTime(POLL_MS);
    });
    await waitFor(() => expect(campaignsApi.get).toHaveBeenCalledTimes(2));
    expect(await screen.findByText('Completed', { selector: 'span' })).toBeInTheDocument();
    expect(vi.getTimerCount()).toBe(0);
    view.unmount();
  });

  it('says so when the campaign does not exist', async () => {
    vi.mocked(campaignsApi.get).mockRejectedValue(makeApiError(404, 'Campaign not found'));
    renderCampaign();
    expect(await screen.findByText('Campaign not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'All campaigns' })).toHaveAttribute('href', '/marketing/campaigns');
  });

  it('sends a user without Segmentation Read to the dashboard', async () => {
    renderCampaign({ ...marketer, permissions: ['patients:read'], scopes: { 'patients:read': 'all' } });
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(campaignsApi.get).not.toHaveBeenCalled();
  });

  it('is written in Arabic', async () => {
    await switchLanguage('ar');
    renderCampaign();
    expect(await screen.findByText('قيد الإرسال', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'إلغاء الحملة' })).toBeInTheDocument();
    expect(await screen.findByRole('link', { name: 'سارة علي' })).toBeInTheDocument();
    expect(screen.getByText('المطابقون')).toBeInTheDocument();
  });
});

/** contracts/ui.md *Entry points*: the *Campaign finished* notification → the campaign page (1 click). */
describe('Campaign finished notification', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(campaignsApi.get).mockReset().mockResolvedValue(campaign({ status: 'completed', completed_at: '2026-10-08T09:00:00.000Z' }));
    vi.mocked(campaignsApi.recipients).mockReset().mockResolvedValue(page(RECIPIENTS));
    vi.mocked(alertsApi.list).mockReset().mockResolvedValue({ count: 0, items: [] });
    vi.mocked(notificationsApi.markRead).mockReset().mockImplementation(async (id) => ({
      id, type: 'system', title: 'Campaign finished', body: 'Recall due — 2026-10-08: 7 sent', action_url: '/marketing/campaigns/c1', is_read: true, read_at: new Date().toISOString(),
      created_at: new Date().toISOString(),
    }));
    vi.mocked(notificationsApi.list).mockReset().mockResolvedValue({
      items: [
        {
          id: 'n1', type: 'system', title: 'Campaign finished', body: 'Recall due — 2026-10-08: 7 sent', action_url: '/marketing/campaigns/c1', is_read: false, read_at: null,
          created_at: new Date().toISOString(),
        },
      ],
      total: 1, skip: 0, take: 10, unread_count: 1, next_cursor: null,
    });
  });

  it('lands on the campaign page', async () => {
    renderPage(<AlertsBell />, {
      route: '/dashboard',
      path: '/dashboard',
      user: marketer,
      extraRoutes: <Route path="/marketing/campaigns/:id" element={<RequirePermission permission="segmentation:read"><Campaign /></RequirePermission>} />,
    });
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts: 1' }));
    const panel = within(await screen.findByRole('dialog'));
    await userEvent.click(within(panel.getByTestId('notification-n1')).getByRole('link'));
    expect(await screen.findByRole('heading', { name: 'Recall due — 2026-10-08' })).toBeInTheDocument();
    expect(campaignsApi.get).toHaveBeenCalledWith('c1');
  });
});
