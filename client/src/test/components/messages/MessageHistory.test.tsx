import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import { Route } from 'react-router-dom';
import userEvent from '@testing-library/user-event';
import { MessageHistory } from '../../../components/messages/MessageHistory';
import { MessagesTab } from '../../../components/messages/MessagesTab';
import * as messagesApi from '../../../api/messages';
import * as templatesApi from '../../../api/message-templates';
import * as consentApi from '../../../api/consent';
import { flushRouteCommit, renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { doctorUser, makeApiError } from '../../mocks/api';
import { PATIENT } from '../patients/hub/fixtures';
import { TEMPLATES, fakePreview, frontDesk, messageRow, readerOnly } from './fixtures';

vi.mock('../../../api/messages');
vi.mock('../../../api/message-templates');
vi.mock('../../../api/consent');

const ROWS = [
  messageRow({ id: 'm1', status: 'delivered' }),
  messageRow({ id: 'm2', status: 'failed', channel: 'sms', attempts: 4, error_message: 'message.fail.invalid_recipient', sent_by: { id: 'u3', name: 'Rana Reception', name_ar: null } }),
  messageRow({
    id: 'm3', status: 'skipped', automatic: true, trigger: 'appointment_reminder_24h', sent_by: null, error_message: 'message.skip.opted_out', template: { id: 'rem-wa-en', name: 'Appointment reminder — WhatsApp' },
  }),
  messageRow({ id: 'm4', status: 'queued', template: null, template_type: 'general', body: 'Your crown is ready.' }),
  messageRow({ id: 'm5', status: 'read', template_type: 'payment_reminder', template: { id: 'pay-wa-en', name: 'Payment reminder — WhatsApp' }, subject: null, body: null, body_withheld: true }),
  messageRow({ id: 'm6', status: 'failed', error_message: 'message.fail.provider: (#131026) Message undeliverable' }),
];

const page = (items: messagesApi.Message[], total = items.length): messagesApi.MessagePage => ({ items, total, skip: 0, take: 10 });

const renderHistory = (user: typeof frontDesk = frontDesk) => renderPage(<MessageHistory patientId="p1" />, { route: '/patients/p1', path: '/patients/:id', user });
const row = (id: string) => within(screen.getByTestId(`message-${id}`));

/** 023 US1 / US3 T025 (contracts/ui.md *MessageHistory*): the patient's messages with their status and reason. */
describe('<MessageHistory>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(messagesApi.forPatient).mockReset().mockResolvedValue(page(ROWS));
  });

  it('shows each message: channel, type, template, sender or Automatic, recipient and status', async () => {
    renderHistory();
    expect(await screen.findByTestId('message-m1')).toBeInTheDocument();
    expect(messagesApi.forPatient).toHaveBeenCalledWith('p1', { skip: 0, take: 10 });
    expect(row('m1').getByText('Delivered')).toBeInTheDocument();
    expect(row('m1').getByText('WhatsApp')).toBeInTheDocument();
    expect(row('m1').getByText('Appointment reminder')).toBeInTheDocument();
    expect(row('m1').getByText('Appointment reminder — WhatsApp')).toBeInTheDocument();
    expect(row('m1').getByText('Rana Reception')).toBeInTheDocument();
    expect(row('m1').getByText('+966500000001')).toBeInTheDocument();
    expect(row('m3').getByText('Automatic')).toBeInTheDocument();
    expect(row('m3').getByText('Skipped')).toBeInTheDocument();
    expect(row('m4').getByText('Queued')).toBeInTheDocument();
    expect(row('m4').getByText('Free text')).toBeInTheDocument();
    expect(row('m5').getByText('Read')).toBeInTheDocument();
  });

  it('gives the reason of a failed or skipped message (the provider\'s own text after it)', async () => {
    renderHistory();
    await screen.findByTestId('message-m2');
    expect(row('m2').getByText('Failed')).toHaveAttribute('title', 'The number or e-mail address is not valid');
    expect(row('m2').getByText('The number or e-mail address is not valid', { selector: 'span:not([title])' })).toBeInTheDocument();
    expect(row('m2').getByText('Attempts: 4')).toBeInTheDocument();
    expect(row('m3').getByText('The patient has opted out of these messages', { selector: 'span:not([title])' })).toBeInTheDocument();
    expect(row('m6').getByText('The provider did not accept the message — (#131026) Message undeliverable', { selector: 'span:not([title])' })).toBeInTheDocument();
  });

  it('shows the text on demand, and says a payment message\'s text is hidden (D5)', async () => {
    const user = userEvent.setup();
    renderHistory();
    await screen.findByTestId('message-m4');
    expect(screen.queryByText('Your crown is ready.')).toBeNull();
    await user.click(row('m4').getByRole('button', { name: 'Show text' }));
    expect(screen.getByText('Your crown is ready.')).toBeInTheDocument();
    expect(row('m4').getByRole('button', { name: 'Hide text' })).toHaveAttribute('aria-expanded', 'true');
    expect(row('m5').getByText('Text hidden (payment message)')).toBeInTheDocument();
    expect(row('m5').queryByRole('button', { name: 'Show text' })).toBeNull();
  });

  it('explains an empty history to a doctor who is not the patient\'s', async () => {
    vi.mocked(messagesApi.forPatient).mockRejectedValue(makeApiError(403, 'message.not_own_patient'));
    renderHistory({ ...doctorUser, permissions: [...doctorUser.permissions, 'messages:read'] } as typeof frontDesk);
    expect(await screen.findByText('You can see the messages of your own patients only')).toBeInTheDocument();
  });

  it('says when there is nothing yet, and pages a long history', async () => {
    const user = userEvent.setup();
    vi.mocked(messagesApi.forPatient).mockResolvedValueOnce(page([]));
    const first = renderHistory();
    expect(await screen.findByText('No messages yet')).toBeInTheDocument();
    first.unmount();

    vi.mocked(messagesApi.forPatient).mockResolvedValue(page(ROWS, 25));
    renderHistory();
    await screen.findByTestId('message-m1');
    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(messagesApi.forPatient).toHaveBeenLastCalledWith('p1', { skip: 10, take: 10 }));
  });

  it('resends a failed or skipped message from the hub (Messages Send) and reloads the history on its first page', async () => {
    const user = userEvent.setup();
    vi.mocked(messagesApi.resend).mockReset().mockResolvedValue(messageRow({ id: 'm9', status: 'queued', resend_of_id: 'm2' }));
    vi.mocked(messagesApi.forPatient).mockResolvedValue(page(ROWS, 25));
    renderHistory();
    await screen.findByTestId('message-m2');
    for (const id of ['m1', 'm4', 'm5']) expect(row(id).queryByRole('button', { name: 'Resend' })).toBeNull();
    for (const id of ['m2', 'm3', 'm6']) expect(row(id).getByRole('button', { name: 'Resend' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(messagesApi.forPatient).toHaveBeenLastCalledWith('p1', { skip: 10, take: 10 }));
    vi.mocked(messagesApi.forPatient).mockClear();

    await user.click(row('m2').getByRole('button', { name: 'Resend' }));
    expect(messagesApi.resend).toHaveBeenCalledWith('m2');
    expect(await screen.findByText('Message queued again')).toBeInTheDocument();
    await waitFor(() => expect(messagesApi.forPatient).toHaveBeenLastCalledWith('p1', { skip: 0, take: 10 }));
  });

  it('shows a refused resend as a toast, and offers no Resend without Messages Send', async () => {
    const user = userEvent.setup();
    vi.mocked(messagesApi.resend).mockReset().mockRejectedValue(makeApiError(409, 'This message cannot be sent again'));
    const first = renderHistory();
    await screen.findByTestId('message-m2');
    await user.click(row('m2').getByRole('button', { name: 'Resend' }));
    expect(await screen.findByText('This message cannot be sent again')).toBeInTheDocument();
    first.unmount();

    renderHistory({ ...readerOnly, permissions: [...readerOnly.permissions, 'messages:read'] } as typeof frontDesk);
    await screen.findByTestId('message-m2');
    expect(screen.queryByRole('button', { name: 'Resend' })).toBeNull();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderHistory();
    expect(await screen.findByTestId('message-m1')).toBeInTheDocument();
    expect(row('m1').getByText('وصلت')).toBeInTheDocument();
    expect(row('m2').getByText('فشلت')).toBeInTheDocument();
    expect(row('m3').getByText('تلقائية')).toBeInTheDocument();
    expect(row('m5').getByText('النص مخفي (رسالة دفع)')).toBeInTheDocument();
    expect(row('m1').getByText('رنا')).toBeInTheDocument();
  });
});

/** 023 contracts/ui.md *Hub tab*: preferences, *Send message* and the history. */
describe('<MessagesTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(messagesApi.forPatient).mockReset().mockResolvedValue(page([messageRow()]));
    vi.mocked(consentApi.get).mockReset().mockResolvedValue({
      whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, consent_date: null, updated_by: null, marketing_method: null, marketing_changed_at: null, marketing_changed_by: null, recorded: false,
    });
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(TEMPLATES);
    vi.mocked(messagesApi.preview).mockReset().mockImplementation(fakePreview());
    vi.mocked(messagesApi.send).mockReset().mockResolvedValue(messageRow({ id: 'm9', status: 'queued' }));
  });

  const renderTab = (user: typeof frontDesk = frontDesk, patient = PATIENT) =>
    renderPage(<MessagesTab patient={patient} />, { route: '/patients/p1', path: '/patients/:id', user });

  it('sends from the tab and reloads the history (Send message → template → Send)', async () => {
    const user = userEvent.setup();
    renderTab();
    expect(await screen.findByRole('checkbox', { name: 'WhatsApp messages' })).toBeInTheDocument();
    await screen.findByTestId('message-m1');
    await user.click(screen.getByRole('button', { name: 'Send message' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Send a message to Sara Ali' }));
    // The preset is the general message: its text asks for the sender's own words.
    await waitFor(() => expect(dialog.getByLabelText('Template')).toHaveValue('gen-wa-en'));
    await user.type(dialog.getByLabelText('Your text'), 'See you soon');
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Send' })).toBeEnabled());
    await user.click(dialog.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(messagesApi.send).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1', template_id: 'gen-wa-en', custom_message: 'See you soon' })));
    await waitFor(() => expect(messagesApi.forPatient).toHaveBeenCalledTimes(2));
  });

  it('offers no Send message without Messages Send, nor to an inactive patient', async () => {
    const reader = { ...readerOnly, permissions: [...readerOnly.permissions, 'messages:read'] };
    const first = renderTab(reader as typeof frontDesk);
    await screen.findByTestId('message-m1');
    expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull();
    first.unmount();
    renderTab(frontDesk, { ...PATIENT, status: 'inactive' });
    await screen.findByTestId('message-m1');
    expect(screen.queryByRole('button', { name: 'Send message' })).toBeNull();
  });
});

/** 024 T032 (contracts/ui.md *Changed pieces* — `MessageHistory` + `channels.ts`; FR-022, FR-033): campaign messages. */
describe('<MessageHistory> — campaign messages (024)', () => {
  const CAMPAIGN_ROWS = [
    messageRow({ id: 'c1', status: 'delivered', template_type: 'marketing', template: { id: 'mk-wa-en', name: 'Marketing message — WhatsApp' }, campaign: { id: 'cmp-1', name: 'Autumn offer' } }),
    messageRow({ id: 'c2', status: 'skipped', template_type: 'marketing', error_message: 'message.skip.marketing_opted_out', campaign: { id: 'cmp-1', name: 'Autumn offer' } }),
    messageRow({ id: 'c3', status: 'failed', template_type: 'marketing', error_message: 'message.fail.provider', campaign: { id: 'cmp-2', name: 'Winter offer' } }),
    messageRow({ id: 'c4', status: 'failed', error_message: 'message.fail.provider' }),
  ];
  /** The owner: reads segments and campaigns as well as messages. */
  const marketer = { ...frontDesk, permissions: [...frontDesk.permissions, 'segmentation:read'] };
  marketer.scopes = Object.fromEntries(marketer.permissions.map((p) => [p, 'all']));

  const renderWithCampaigns = (user: typeof frontDesk) =>
    renderPage(<MessageHistory patientId="p1" />, {
      route: '/patients/p1', path: '/patients/:id', user, extraRoutes: <Route path="/marketing/campaigns/:id" element={<p>campaign page</p>} />,
    });

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(messagesApi.forPatient).mockReset().mockResolvedValue(page(CAMPAIGN_ROWS));
  });

  it('labels a campaign message Marketing with its campaign, which opens the campaign (Segmentation Read)', async () => {
    renderWithCampaigns(marketer);
    await screen.findByTestId('message-c1');
    expect(row('c1').getByText('Marketing')).toBeInTheDocument();
    await userEvent.click(row('c1').getByRole('button', { name: 'Campaign: Autumn offer' }));
    await flushRouteCommit(() => screen.queryByText('campaign page') !== null);
    expect(await screen.findByText('campaign page')).toBeInTheDocument();
  });

  it('names the campaign without a link for whoever cannot read campaigns', async () => {
    renderWithCampaigns(frontDesk);
    await screen.findByTestId('message-c1');
    expect(row('c1').getByText('Campaign: Autumn offer')).toBeInTheDocument();
    expect(row('c1').queryByRole('button', { name: 'Campaign: Autumn offer' })).toBeNull();
  });

  it('gives the campaign skip reasons and offers no Resend on a campaign message (FR-033)', async () => {
    renderWithCampaigns(marketer);
    await screen.findByTestId('message-c2');
    expect(row('c2').getByText('The patient no longer agrees to marketing messages', { selector: 'span:not([title])' })).toBeInTheDocument();
    expect(row('c2').queryByRole('button', { name: 'Resend' })).toBeNull();
    expect(row('c3').queryByRole('button', { name: 'Resend' })).toBeNull();
    // Any other failed message still can be.
    expect(row('c4').getByRole('button', { name: 'Resend' })).toBeInTheDocument();
  });
});
