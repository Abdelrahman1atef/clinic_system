import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AlertsBell from '../../layout/AlertsBell';
import AnnouncementBanner from '../../layout/AnnouncementBanner';
import { alertsApi, type AlertItem } from '../../api/alerts';
import { notificationsApi } from '../../api/notifications';
import * as authApi from '../../api/auth';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';

vi.mock('../../api/alerts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/alerts')>();
  const fns = { list: vi.fn(), dismiss: vi.fn() };
  return { ...actual, ...fns, alertsApi: fns };
});
vi.mock('../../api/notifications', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/notifications')>();
  const fns = { list: vi.fn(), markRead: vi.fn(), markAllRead: vi.fn() };
  return { ...actual, ...fns, notificationsApi: fns };
});

const announcement = (over: Partial<AlertItem> = {}): AlertItem => ({
  kind: 'announcement', severity: 'warning', title_key: 'alerts.announcement', params: {}, link: '', id: 'an1', title: 'Maintenance tonight', body: 'Read-only from 02:00.', dismissible: true, ...over,
});

/** 028 T105 (FR-064, contracts/ui.md): announcements in the bell with *Dismiss*, and critical ones in the status bar. */
describe('<AlertsBell> - announcements', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(alertsApi.list).mockReset().mockResolvedValue({ count: 2, items: [announcement(), announcement({ id: 'an2', severity: 'danger', title: 'Fixed notice', body: '', dismissible: false })] });
    vi.mocked(alertsApi.dismiss).mockReset().mockResolvedValue();
    vi.mocked(notificationsApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 10, unread_count: 0, next_cursor: null });
  });

  it('lists announcements with their text, severity and a Dismiss button only when dismissible', async () => {
    renderPage(<AlertsBell />, { path: '*' });
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts: 2' }));
    const panel = within(await screen.findByRole('dialog'));
    const first = within(panel.getByTestId('announcement-an1'));
    expect(first.getByText('Maintenance tonight')).toBeInTheDocument();
    expect(first.getByText('Read-only from 02:00.')).toBeInTheDocument();
    expect(panel.getByTestId('announcement-an1')).toHaveAttribute('data-severity', 'warning');
    expect(first.getByRole('button', { name: 'Dismiss: Maintenance tonight' })).toBeInTheDocument();
    expect(within(panel.getByTestId('announcement-an2')).queryByRole('button')).toBeNull();
  });

  it('dismisses at once, tells the server, and drops the count', async () => {
    renderPage(<AlertsBell />, { path: '*' });
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts: 2' }));
    const panel = within(await screen.findByRole('dialog'));
    await userEvent.click(panel.getByRole('button', { name: 'Dismiss: Maintenance tonight' }));
    expect(alertsApi.dismiss).toHaveBeenCalledWith('an1');
    expect(panel.queryByTestId('announcement-an1')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Alerts: 1' })).toBeInTheDocument();
  });

  it('reloads the list when the server refuses the dismissal', async () => {
    vi.mocked(alertsApi.dismiss).mockRejectedValue(new Error('gone'));
    renderPage(<AlertsBell />, { path: '*' });
    await userEvent.click(await screen.findByRole('button', { name: 'Alerts: 2' }));
    const panel = within(await screen.findByRole('dialog'));
    const before = vi.mocked(alertsApi.list).mock.calls.length;
    await userEvent.click(panel.getByRole('button', { name: 'Dismiss: Maintenance tonight' }));
    await waitFor(() => expect(vi.mocked(alertsApi.list).mock.calls.length).toBeGreaterThan(before));
  });

  it('shows Arabic text and the Arabic dismiss label', async () => {
    await switchLanguage('ar');
    vi.mocked(alertsApi.list).mockResolvedValue({ count: 1, items: [announcement({ title: 'صيانة الليلة', body: 'للقراءة فقط من 02:00.' })] });
    renderPage(<AlertsBell />, { path: '*' });
    await userEvent.click(await screen.findByRole('button', { name: 'التنبيهات: 1' }));
    const panel = within(await screen.findByRole('dialog'));
    expect(panel.getByText('صيانة الليلة')).toBeInTheDocument();
    expect(panel.getByRole('button', { name: 'إخفاء: صيانة الليلة' })).toBeInTheDocument();
  });
});

describe('<AnnouncementBanner>', () => {
  let tenantStatus: ReturnType<typeof vi.spyOn>;
  const status = (announcements: { id: string; title: string; body: string; ends_at: string }[]) => ({ organization: { id: 'org1', status: 'active' as const, banner: null }, announcements });

  beforeEach(async () => {
    await switchLanguage('en');
    tenantStatus = vi.spyOn(authApi, 'tenantStatus').mockResolvedValue(status([]));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('renders nothing when there is no critical announcement', async () => {
    renderPage(<AnnouncementBanner />);
    await waitFor(() => expect(tenantStatus).toHaveBeenCalledTimes(1));
    expect(screen.queryByTestId('announcement-banner')).toBeNull();
  });

  it('shows each critical announcement with its title and text', async () => {
    tenantStatus.mockResolvedValue(status([{ id: 'c1', title: 'Outage', body: 'Back at 03:00.', ends_at: '2026-10-20T03:00:00.000Z' }]));
    renderPage(<AnnouncementBanner />);
    const notice = await screen.findByTestId('announcement-notice-c1');
    expect(within(notice).getByText('Outage')).toBeInTheDocument();
    expect(within(notice).getByText('Back at 03:00.')).toBeInTheDocument();
  });

  it('re-reads every minute and goes away when the window ends', async () => {
    vi.useFakeTimers();
    tenantStatus.mockResolvedValueOnce(status([{ id: 'c1', title: 'Outage', body: '', ends_at: '2026-10-20T03:00:00.000Z' }])).mockResolvedValue(status([]));
    renderPage(<AnnouncementBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('announcement-notice-c1')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.queryByTestId('announcement-notice-c1')).toBeNull();
  });

  it('keeps what it shows when the status cannot be read', async () => {
    vi.useFakeTimers();
    tenantStatus.mockResolvedValueOnce(status([{ id: 'c1', title: 'Outage', body: '', ends_at: '2026-10-20T03:00:00.000Z' }])).mockRejectedValue(new Error('offline'));
    renderPage(<AnnouncementBanner />);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(screen.getByTestId('announcement-notice-c1')).toBeInTheDocument();
  });
});
