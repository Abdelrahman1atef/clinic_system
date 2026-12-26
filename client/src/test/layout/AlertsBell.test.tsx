import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useLocation } from 'react-router-dom';
import AlertsBell from '../../layout/AlertsBell';
import { alertsApi, type AlertItem } from '../../api/alerts';
import { notificationsApi, type NotificationItem, type NotificationPage } from '../../api/notifications';
import { ACTIVITY_POLL_MS, BILLING_ACTIVITY_EVENT, VISIT_ACTIVITY_EVENT } from '../../components/appointments/clinicActivity';
import { playChime } from '../../components/appointments/callSound';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { makeApiError } from '../mocks/api';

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

vi.mock('../../components/appointments/callSound', () => ({ unlockSound: vi.fn(), playChime: vi.fn() }));
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const note = (over: Partial<NotificationItem> = {}): NotificationItem => ({
  id: 'n1',
  type: 'appointment',
  title: 'New appointment',
  body: 'Rana Reception booked Sara Ali with you on 9 Oct 2026 at 10:00',
  action_url: '/appointments?date=2026-10-09&appointment=a1',
  is_read: false,
  read_at: null,
  created_at: minutesAgo(5),
  ...over,
});

const NOTES: NotificationItem[] = [
  note(),
  note({ id: 'n2', type: 'system', title: 'Message not sent', body: 'Your message to Omar Hasan by SMS could not be sent', action_url: '/patients/p2?tab=messages', created_at: minutesAgo(120) }),
  note({ id: 'n3', type: 'alert', title: 'Automatic messages not sent', body: '2 automatic messages could not be sent on 7 Oct 2026', action_url: null, created_at: minutesAgo(30) }),
  note({ id: 'n4', title: 'Appointment cancelled', body: 'Rana Reception cancelled an appointment', is_read: true, read_at: minutesAgo(60), created_at: minutesAgo(3 * 24 * 60) }),
];

const pageOf = (items: NotificationItem[], unread = items.filter((n) => !n.is_read).length): NotificationPage => ({ items, total: items.length, skip: 0, take: 10, unread_count: unread, next_cursor: null });

const alert = (over: Partial<AlertItem> = {}): AlertItem => ({
  kind: 'follow_up_due', severity: 'info', title_key: 'alerts.follow_up_due', params: { name: 'Omar Hasan', name_ar: null, date: '2026-10-05' }, link: '/encounters/e9', ...over,
});

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

/** The bell in a layout that stays on screen while the page under it changes (as in the top bar). */
const renderBell = () =>
  renderPage(
    <>
      <AlertsBell />
      <Where />
    </>,
    { route: '/dashboard', path: '*' }
  );

const openPanel = async (name: string) => {
  await userEvent.click(await screen.findByRole('button', { name }));
  return within(await screen.findByRole('dialog'));
};

/** 023 US7 T037 (contracts/ui.md *AlertsBell*): stored notifications next to the 021 alerts. */
describe('<AlertsBell> — notifications (023 US7)', () => {
  beforeEach(async () => {
    vi.mocked(playChime).mockClear();
    await switchLanguage('en');
    vi.mocked(alertsApi.list).mockReset().mockResolvedValue({ count: 2, items: [alert(), alert({ params: { name: 'Lina Saleh', name_ar: null, date: '2026-10-06' }, link: '/encounters/e8' })] });
    vi.mocked(notificationsApi.list).mockReset().mockResolvedValue(pageOf(NOTES));
    vi.mocked(notificationsApi.markRead).mockReset().mockImplementation(async (id) => ({ ...NOTES.find((n) => n.id === id)!, is_read: true, read_at: new Date().toISOString() }));
    vi.mocked(notificationsApi.markAllRead).mockReset().mockResolvedValue({ updated: 3, unread_count: 0 });
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('shows one count — the alerts and the unread notifications — and asks for the 10 latest unread ones', async () => {
    renderBell();
    const bell = await screen.findByRole('button', { name: 'Alerts: 5' });
    expect(within(bell).getByText('5')).toBeInTheDocument();
    expect(notificationsApi.list).toHaveBeenCalledTimes(1);
    // 079 T092-02: the attention view. Unfiltered, a read notification from today pushes an unread one off the panel for good.
    expect(notificationsApi.list).toHaveBeenCalledWith({ take: 10, unread: true });
    expect(alertsApi.list).toHaveBeenCalledTimes(1);
  });

  it('announces a new unread staff message only once and opens its conversation', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    const arrival = note({ id: 'chat-new', type: 'system', title: 'New staff message', action_url: '/staff-chat?conversation=c1' });
    renderBell();
    await screen.findByRole('button', { name: 'Alerts: 5' });
    vi.mocked(notificationsApi.list).mockResolvedValue(pageOf([arrival, ...NOTES]));
    await openPanel('Alerts: 5');
    const action = await screen.findByRole('button', { name: 'Open conversation' });
    expect(screen.getAllByText('New staff message')).toHaveLength(2);
    expect(playChime).toHaveBeenCalledExactlyOnceWith({ quiet: true });
    await userEvent.click(action);
    expect(await screen.findByTestId('where')).toHaveTextContent('/staff-chat?conversation=c1');
    expect(notificationsApi.markRead).toHaveBeenCalledWith('chat-new');
  });

  it('counts the notifications alone when there are no alerts, and nothing when everything is read', async () => {
    vi.mocked(alertsApi.list).mockResolvedValue({ count: 0, items: [] });
    vi.mocked(notificationsApi.list).mockResolvedValueOnce(pageOf(NOTES, 3));
    const first = renderBell();
    expect(await screen.findByRole('button', { name: 'Alerts: 3' })).toBeInTheDocument();
    first.unmount();

    vi.mocked(notificationsApi.list).mockResolvedValue(pageOf([NOTES[3]], 0));
    renderBell();
    const bell = await screen.findByRole('button', { name: 'Alerts: 0' });
    expect(within(bell).queryByText('0')).toBeNull();
  });

  it('lists the notifications above the alerts — unread in bold with how long ago', async () => {
    renderBell();
    await screen.findByRole('button', { name: 'Alerts: 5' });
    const panel = await openPanel('Alerts: 5');
    const headings = panel.getAllByRole('heading', { level: 2 }).map((h) => h.textContent);
    expect(headings).toEqual(['Notifications', 'Alerts']);
    expect(panel.getByText('3 unread')).toBeInTheDocument();

    const booked = within(panel.getByTestId('notification-n1'));
    expect(booked.getByRole('link', { name: /Unread:\s*New appointment.*booked Sara Ali.*5 minutes ago/ })).toHaveAttribute('href', '/appointments?date=2026-10-09&appointment=a1');
    expect(booked.getByText('New appointment')).toHaveClass('font-semibold');
    expect(panel.getByTestId('notification-n2')).toHaveTextContent('2 hours ago');
    expect(panel.getByTestId('notification-n4')).toHaveAttribute('data-read', 'true');
    expect(within(panel.getByTestId('notification-n4')).getByText('Appointment cancelled')).not.toHaveClass('font-semibold');
    expect(panel.getByTestId('notification-n4')).toHaveTextContent('3 days ago');
    // Read ones have nothing left to mark.
    expect(within(panel.getByTestId('notification-n4')).queryByRole('button')).toBeNull();
    // The 021 alerts are still there, under the notifications.
    expect(panel.getByRole('link', { name: /Follow-up due for Omar Hasan/ })).toHaveAttribute('href', '/encounters/e9');
  });

  it('opening a notification marks it read and follows its link (1 click)', async () => {
    renderBell();
    const panel = await openPanel('Alerts: 5');
    await userEvent.click(within(panel.getByTestId('notification-n2')).getByRole('link'));
    expect(notificationsApi.markRead).toHaveBeenCalledWith('n2');
    expect(await screen.findByTestId('where')).toHaveTextContent('/patients/p2?tab=messages');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(await screen.findByRole('button', { name: 'Alerts: 4' })).toBeInTheDocument();
  });

  it('marks one read without leaving the page, including a notification with no link', async () => {
    renderBell();
    const panel = await openPanel('Alerts: 5');
    const summary = within(panel.getByTestId('notification-n3'));
    expect(summary.queryByRole('link')).toBeNull();
    await userEvent.click(summary.getByRole('button', { name: 'Mark as read: Automatic messages not sent' }));
    expect(notificationsApi.markRead).toHaveBeenCalledWith('n3');
    await waitFor(() => expect(panel.getByTestId('notification-n3')).toHaveAttribute('data-read', 'true'));
    expect(screen.getByRole('button', { name: 'Alerts: 4' })).toBeInTheDocument();
    expect(screen.getByTestId('where')).toHaveTextContent('/dashboard');
  });

  it('marks all as read: the count keeps only the alerts', async () => {
    renderBell();
    const panel = await openPanel('Alerts: 5');
    await userEvent.click(panel.getByRole('button', { name: 'Mark all as read' }));
    expect(notificationsApi.markAllRead).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Alerts: 2' })).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
    for (const id of ['n1', 'n2', 'n3']) expect(panel.getByTestId(`notification-${id}`)).toHaveAttribute('data-read', 'true');
  });

  it('reloads when the server refuses (not the caller\'s notification any more)', async () => {
    vi.mocked(notificationsApi.markRead).mockRejectedValue(makeApiError(404, 'Notification not found'));
    renderBell();
    const panel = await openPanel('Alerts: 5');
    vi.mocked(notificationsApi.list).mockClear();
    await userEvent.click(panel.getByRole('button', { name: 'Mark as read: Automatic messages not sent' }));
    await waitFor(() => expect(notificationsApi.list).toHaveBeenCalledTimes(1));
  });

  it('says so when there are no notifications', async () => {
    vi.mocked(notificationsApi.list).mockResolvedValue(pageOf([]));
    renderBell();
    const panel = await openPanel('Alerts: 2');
    expect(panel.getByText('No notifications')).toBeInTheDocument();
    expect(panel.queryByRole('button', { name: 'Mark all as read' })).toBeNull();
  });

  it('polls notifications every ten seconds and keeps the last list when a poll fails', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    renderBell();
    await screen.findByRole('button', { name: 'Alerts: 5' });
    expect(notificationsApi.list).toHaveBeenCalledTimes(1);

    vi.mocked(notificationsApi.list).mockResolvedValueOnce(pageOf(NOTES.slice(1), 2));
    await act(async () => {
      vi.advanceTimersByTime(ACTIVITY_POLL_MS);
    });
    expect(notificationsApi.list).toHaveBeenCalledTimes(2);
    expect(alertsApi.list).toHaveBeenCalledTimes(1);
    expect(await screen.findByRole('button', { name: 'Alerts: 4' })).toBeInTheDocument();

    vi.mocked(notificationsApi.list).mockRejectedValueOnce(makeApiError(500, 'down'));
    await act(async () => {
      vi.advanceTimersByTime(ACTIVITY_POLL_MS);
    });
    expect(notificationsApi.list).toHaveBeenCalledTimes(3);
    expect(screen.getByRole('button', { name: 'Alerts: 4' })).toBeInTheDocument();
  });

  it('polls, chimes and refreshes for arrivals and payments while the visible tab has no focus', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const activity = vi.fn();
    const billing = vi.fn();
    window.addEventListener(VISIT_ACTIVITY_EVENT, activity, { once: true });
    window.addEventListener(BILLING_ACTIVITY_EVENT, billing, { once: true });
    renderBell();
    await screen.findByRole('button', { name: 'Alerts: 5' });
    expect(playChime).not.toHaveBeenCalled();
    const arrivals = [
      note({ id: 'arrival-new', title: 'Patient checked in', audible: true }),
      note({ id: 'payment-new', title: 'Payment recorded', type: 'payment', audible: true }),
    ];
    vi.mocked(notificationsApi.list).mockResolvedValue(pageOf([...arrivals, ...NOTES], 5));
    await act(async () => { vi.advanceTimersByTime(ACTIVITY_POLL_MS); });
    expect(playChime).toHaveBeenCalledExactlyOnceWith({ quiet: true });
    expect(activity).toHaveBeenCalledTimes(1);
    expect(billing).toHaveBeenCalledTimes(1);
  });

  it('refreshes the board for a silent arrival, and plays no chime for it', async () => {
    vi.spyOn(document, 'hasFocus').mockReturnValue(false);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const activity = vi.fn();
    window.addEventListener(VISIT_ACTIVITY_EVENT, activity, { once: true });
    renderBell();
    await screen.findByRole('button', { name: 'Alerts: 5' });
    // #537: a visit opened at the desk does not chime. It still has to refresh the board, or the reception waits for the poll.
    // `audible` is `?: true` on the wire: the server drops the property for a silent arrival rather than sending false.
    const silent = note({ id: 'visit-opened', title: 'Visit opened' });
    vi.mocked(notificationsApi.list).mockResolvedValue(pageOf([silent, ...NOTES], 5));
    await act(async () => { vi.advanceTimersByTime(ACTIVITY_POLL_MS); });
    expect(activity).toHaveBeenCalledTimes(1);
    expect(playChime).not.toHaveBeenCalled();
  });

  it('renders in Arabic: the headings, the unread count in its plural form, mark all', async () => {
    vi.mocked(notificationsApi.list).mockResolvedValue(pageOf([note({ title: 'موعد جديد', body: 'حجزت رنا موعداً لسارة علي معك' }), note({ id: 'n2', title: 'رسالة لم تُرسل', body: 'تعذر إرسال رسالتك' }), NOTES[3]]));
    await switchLanguage('ar');
    renderBell();
    const panel = await openPanel('التنبيهات: 4');
    expect(panel.getByRole('heading', { name: 'الإشعارات' })).toBeInTheDocument();
    expect(panel.getByText('إشعاران غير مقروءين')).toBeInTheDocument();
    expect(panel.getByRole('heading', { name: 'التنبيهات' })).toBeInTheDocument();
    expect(within(panel.getByTestId('notification-n1')).getByRole('link', { name: /غير مقروء:\s*موعد جديد/ })).toBeInTheDocument();
    await userEvent.click(panel.getByRole('button', { name: 'تعليم الكل كمقروء' }));
    expect(await screen.findByRole('button', { name: 'التنبيهات: 2' })).toBeInTheDocument();
  });
});
