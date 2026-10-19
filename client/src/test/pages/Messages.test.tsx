import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Messages from '../../pages/Messages';
import RequirePermission from '../../components/RequirePermission';
import { visibleSections } from '../../layout/navigation';
import * as messagesApi from '../../api/messages';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, doctorUser, makeApiError } from '../mocks/api';
import { addDays, localToday } from '../../utils/date';
import { PATIENT } from '../components/patients/hub/fixtures';
import { frontDesk, messageRow } from '../components/messages/fixtures';

vi.mock('../../api/messages');
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, get: vi.fn(), search: vi.fn() };
});

const ROWS = [
  messageRow({ id: 'm1', status: 'delivered' }),
  messageRow({
    id: 'm2', status: 'failed', channel: 'sms', attempts: 4, error_message: 'message.fail.invalid_recipient',
    patient: { id: 'p2', name: 'Omar Hasan', name_ar: 'عمر حسن', patient_number: 'P-00002' },
  }),
  messageRow({ id: 'm3', status: 'skipped', automatic: true, trigger: 'appointment_reminder_24h', sent_by: null, error_message: 'message.skip.opted_out' }),
  messageRow({ id: 'm4', status: 'queued', template: null, template_type: 'general', body: 'Your crown is ready.' }),
];

const page = (items: messagesApi.Message[], total = items.length): messagesApi.MessagePage => ({ items, total, skip: 0, take: 25 });

/** A doctor: Messages Read at summary scope (own patients' history in the hub), Messages Send (MVP v1.18 §20). */
const doctor = {
  ...doctorUser,
  permissions: [...doctorUser.permissions, 'messages:read', 'messages:send'],
  scopes: { ...doctorUser.scopes, 'messages:read': 'summary', 'messages:send': 'all' },
};

/** Reads the log but cannot send (a custom role). */
const readOnly = { ...frontDesk, permissions: frontDesk.permissions.filter((p) => p !== 'messages:send') };

const Where = () => {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
};

const renderMessages = (route = '/messages', user: typeof adminUser = frontDesk) =>
  renderPage(
    <>
      <RequirePermission permission="messages:read" fullScope>
        <Messages />
      </RequirePermission>
      <Where />
    </>,
    { route, path: '/messages', user, extraRoutes: <><Route path="/dashboard" element={<p>dashboard page</p>} /><Route path="/patients/:id" element={<Where />} /></> }
  );

const row = (id: string) => within(screen.getByTestId(`message-${id}`));
const lastQuery = () => vi.mocked(messagesApi.list).mock.lastCall?.[0];

const today = localToday();
const weekAgo = addDays(today, -6);

/** 023 US3 T029 (contracts/ui.md *Messages page*): the branch's message log, filters, *Resend*. */
describe('<Messages> — the branch message log (023 US3)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(messagesApi.list).mockReset().mockResolvedValue(page(ROWS));
    vi.mocked(messagesApi.resend).mockReset().mockResolvedValue(messageRow({ id: 'm9', status: 'queued', resend_of_id: 'm2' }));
    vi.mocked(patientsApi.get).mockReset().mockResolvedValue(PATIENT);
    vi.mocked(patientsApi.search).mockReset().mockResolvedValue([PATIENT]);
  });

  it('lists the last 7 days of the branch, newest first, each row linking to the patient\'s Messages tab', async () => {
    renderMessages();
    expect(await screen.findByTestId('message-m1')).toBeInTheDocument();
    expect(messagesApi.list).toHaveBeenCalledTimes(1);
    expect(lastQuery()).toEqual(expect.objectContaining({ date_from: weekAgo, date_to: today, skip: 0, take: 25 }));
    expect(lastQuery()?.status).toBeUndefined();
    expect(screen.getByLabelText('From')).toHaveValue(weekAgo);
    expect(screen.getByLabelText('To')).toHaveValue(today);
    expect(screen.getByText('4 messages')).toBeInTheDocument();

    const omar = row('m2').getByRole('link', { name: 'Omar Hasan' });
    expect(omar).toHaveAttribute('href', '/patients/p2?tab=messages');
    expect(row('m2').getByText('P-00002')).toBeInTheDocument();
    expect(row('m2').getByText('Failed')).toBeInTheDocument();
    expect(row('m3').getByText('Automatic')).toBeInTheDocument();
    await userEvent.click(omar);
    expect(await screen.findByTestId('where')).toHaveTextContent('/patients/p2?tab=messages');
  });

  it('applies each filter at once, back to the first page, and keeps it in the address', async () => {
    const user = userEvent.setup();
    renderMessages();
    await screen.findByTestId('message-m1');

    await user.selectOptions(screen.getByLabelText('Status'), 'failed');
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ status: 'failed', skip: 0 })));
    await user.selectOptions(screen.getByLabelText('Channel'), 'sms');
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ status: 'failed', channel: 'sms' })));
    await user.selectOptions(screen.getByLabelText('Type'), 'payment_reminder');
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ type: 'payment_reminder' })));
    await user.selectOptions(screen.getByLabelText('Automatic or manual'), 'false');
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ automatic: false })));
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '2026-09-01' } });
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ date_from: '2026-09-01', date_to: today })));
    expect(screen.getByTestId('where')).toHaveTextContent(`status=failed&channel=sms&type=payment_reminder&automatic=false&date_from=2026-09-01&date_to=${today}`);

    // A cleared date is no bound — the default range does not come back.
    fireEvent.change(screen.getByLabelText('From'), { target: { value: '' } });
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ date_from: '', date_to: today })));

    await user.click(screen.getByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(lastQuery()).toEqual({ date_from: weekAgo, date_to: today, status: undefined, channel: undefined, type: undefined, automatic: undefined, patient_id: undefined, skip: 0, take: 25 }));
  });

  it('offers Marketing in the type filter and shows campaign messages with their campaign, never resendable (024 FR-022, FR-033)', async () => {
    const user = userEvent.setup();
    const marketing = [
      messageRow({ id: 'k1', status: 'failed', template_type: 'marketing', error_message: 'message.fail.provider', campaign: { id: 'cmp-1', name: 'Autumn offer' } }),
      messageRow({ id: 'k2', status: 'skipped', template_type: 'marketing', error_message: 'message.skip.campaign_cancelled', campaign: { id: 'cmp-1', name: 'Autumn offer' } }),
    ];
    renderMessages();
    await screen.findByTestId('message-m1');
    const options = within(screen.getByLabelText('Type')).getAllByRole('option').map((o) => o.textContent);
    expect(options).toContain('Marketing');
    vi.mocked(messagesApi.list).mockResolvedValue(page(marketing));
    await user.selectOptions(screen.getByLabelText('Type'), 'marketing');
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ type: 'marketing', skip: 0 })));
    expect(await row('k1').findByText('Campaign: Autumn offer')).toBeInTheDocument();
    expect(row('k2').getByText('The campaign was cancelled before this message was sent', { selector: 'span:not([title])' })).toBeInTheDocument();
    expect(row('k1').queryByRole('button', { name: 'Resend' })).toBeNull();
    expect(row('k2').queryByRole('button', { name: 'Resend' })).toBeNull();
  });

  it('opens the view a link describes (the failed-automatic summary notification)', async () => {
    renderMessages('/messages?status=failed&automatic=true&date_from=2026-10-07');
    await screen.findByTestId('message-m1');
    expect(lastQuery()).toEqual(expect.objectContaining({ status: 'failed', automatic: true, date_from: '2026-10-07', date_to: '' }));
    expect(screen.getByLabelText('Status')).toHaveValue('failed');
    expect(screen.getByLabelText('Automatic or manual')).toHaveValue('true');
    expect(screen.getByLabelText('From')).toHaveValue('2026-10-07');
    expect(screen.getByLabelText('To')).toHaveValue('');
  });

  it('refuses an end date before the start date without asking the server', async () => {
    renderMessages();
    await screen.findByTestId('message-m1');
    vi.mocked(messagesApi.list).mockClear();
    fireEvent.change(screen.getByLabelText('To'), { target: { value: addDays(weekAgo, -1) } });
    expect(await screen.findByText('The end date must be on or after the start date')).toBeInTheDocument();
    expect(messagesApi.list).not.toHaveBeenCalled();
    expect(screen.queryByTestId('message-m1')).toBeNull();
  });

  it('filters by patient — picked here or given in the address — and clears it', async () => {
    const user = userEvent.setup();
    const first = renderMessages();
    await screen.findByTestId('message-m1');
    await user.type(screen.getByRole('searchbox'), 'Sara');
    await user.click(screen.getByRole('button', { name: 'Search' }));
    await user.click(await screen.findByRole('option', { name: /Sara Ali/ }));
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ patient_id: 'p1', skip: 0 })));
    expect(within(screen.getByTestId('patient-filter')).getByText('Sara Ali')).toBeInTheDocument();
    first.unmount();

    renderMessages('/messages?patient_id=p1');
    await screen.findByTestId('message-m1');
    expect(lastQuery()).toEqual(expect.objectContaining({ patient_id: 'p1' }));
    expect(patientsApi.get).toHaveBeenCalledWith('p1');
    const chip = within(screen.getByTestId('patient-filter'));
    expect(await chip.findByText('Sara Ali')).toBeInTheDocument();
    expect(chip.getByText('P-00001')).toBeInTheDocument();
    await user.click(chip.getByRole('button', { name: 'All patients' }));
    await waitFor(() => expect(lastQuery()?.patient_id).toBeUndefined());
    expect(screen.getByRole('searchbox')).toBeInTheDocument();
  });

  it('pages the log', async () => {
    const user = userEvent.setup();
    vi.mocked(messagesApi.list).mockResolvedValue(page(ROWS, 60));
    renderMessages();
    await screen.findByTestId('message-m1');
    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(lastQuery()).toEqual(expect.objectContaining({ skip: 25, take: 25 })));
    expect(screen.getByTestId('where')).toHaveTextContent('page=2');
  });

  it('resends a failed or skipped message in one click and reloads the log', async () => {
    const user = userEvent.setup();
    renderMessages();
    await screen.findByTestId('message-m2');
    expect(row('m1').queryByRole('button', { name: 'Resend' })).toBeNull();
    expect(row('m4').queryByRole('button', { name: 'Resend' })).toBeNull();
    expect(row('m3').getByRole('button', { name: 'Resend' })).toBeInTheDocument();
    vi.mocked(messagesApi.list).mockClear();

    await user.click(row('m2').getByRole('button', { name: 'Resend' }));
    expect(messagesApi.resend).toHaveBeenCalledWith('m2');
    expect(await screen.findByText('Message queued again')).toBeInTheDocument();
    await waitFor(() => expect(messagesApi.list).toHaveBeenCalledTimes(1));
  });

  it('shows the server\'s reason when a resend is refused', async () => {
    const user = userEvent.setup();
    vi.mocked(messagesApi.resend).mockRejectedValue(makeApiError(409, 'The patient has opted out of SMS messages'));
    renderMessages();
    await screen.findByTestId('message-m2');
    vi.mocked(messagesApi.list).mockClear();
    await user.click(row('m2').getByRole('button', { name: 'Resend' }));
    expect(await screen.findByText('The patient has opted out of SMS messages')).toBeInTheDocument();
    expect(messagesApi.list).not.toHaveBeenCalled();
  });

  it('offers no Resend without Messages Send', async () => {
    renderMessages('/messages', readOnly);
    await screen.findByTestId('message-m2');
    expect(screen.queryByRole('button', { name: 'Resend' })).toBeNull();
  });

  it('says so when nothing matches', async () => {
    vi.mocked(messagesApi.list).mockResolvedValue(page([]));
    renderMessages();
    expect(await screen.findByText('No messages match these filters')).toBeInTheDocument();
  });

  it('shows a load failure', async () => {
    vi.mocked(messagesApi.list).mockRejectedValue(makeApiError(500, 'Something went wrong'));
    renderMessages();
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  it('sends a doctor (summary scope) to the dashboard, and the menu has no Messages item for them', async () => {
    renderMessages('/messages', doctor as typeof adminUser);
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
    expect(messagesApi.list).not.toHaveBeenCalled();

    const navOf = (user: { permissions: string[]; scopes?: Record<string, string> }) => {
      const has = (p: string) => user.permissions.includes(p);
      return visibleSections((pairs) => pairs.some(has), (pairs) => pairs.some((p) => has(p) && user.scopes?.[p] === 'all')).flatMap((s) => s.items.map((i) => i.to));
    };
    expect(navOf(doctor)).not.toContain('/messages');
    expect(navOf(frontDesk)).toContain('/messages');
    // In the main section, right after Patients (Follow-ups moved into the dashboard workspace tabs, 2026-10-19).
    const items = navOf(frontDesk);
    expect(items.indexOf('/messages')).toBe(items.indexOf('/patients') + 1);
    expect(navOf({ ...frontDesk, permissions: frontDesk.permissions.filter((p) => p !== 'messages:read') })).not.toContain('/messages');
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderMessages();
    expect(await screen.findByTestId('message-m2')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'الرسائل' })).toBeInTheDocument();
    expect(screen.getByText('4 رسائل')).toBeInTheDocument();
    expect(row('m2').getByRole('link', { name: 'عمر حسن' })).toBeInTheDocument();
    expect(row('m2').getByRole('button', { name: 'إعادة الإرسال' })).toBeInTheDocument();
    expect(screen.getByLabelText('تلقائية أو يدوية')).toBeInTheDocument();
    await userEvent.click(row('m2').getByRole('button', { name: 'إعادة الإرسال' }));
    expect(await screen.findByText('أُعيدت الرسالة إلى قائمة الإرسال')).toBeInTheDocument();
  });
});
