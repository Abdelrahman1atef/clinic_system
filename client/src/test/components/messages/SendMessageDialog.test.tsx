import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { SendMessageDialog, type SendMessageDialogProps } from '../../../components/messages/SendMessageDialog';
import { MessagesRefreshContext } from '../../../components/messages/messages-refresh';
import { channelBlock, firstAllowedChannel, pickTemplate, splitUnfilled, templatesFor } from '../../../components/messages/send';
import * as messagesApi from '../../../api/messages';
import * as templatesApi from '../../../api/message-templates';
import { ToastProvider } from '../../../components/ui';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';
import { TEMPLATES, channelState, channelsOf, fakePreview, messageRow, template } from './fixtures';

vi.mock('../../../api/messages');
vi.mock('../../../api/message-templates');

const PATIENT = { id: 'p1', name: 'Sara Ali' };

const renderDialog = (props: Partial<SendMessageDialogProps> = {}, bump = vi.fn()) => {
  const onClose = vi.fn();
  const onSent = vi.fn();
  render(
    <ToastProvider>
      <MessagesRefreshContext.Provider value={{ version: 0, bump }}>
        <SendMessageDialog open patient={PATIENT} onClose={onClose} onSent={onSent} {...props} />
      </MessagesRefreshContext.Provider>
    </ToastProvider>
  );
  return { onClose, onSent, bump };
};

const sendButton = () => screen.getByRole('button', { name: 'Send' });
const templateSelect = () => screen.getByLabelText('Template') as HTMLSelectElement;
const preview = () => screen.getByTestId('message-preview');
/** The last preview the dialog asked for. */
const lastPreview = () => vi.mocked(messagesApi.preview).mock.calls.at(-1)?.[0];

/** 023 US1 T025 (contracts/ui.md *SendMessageDialog*, MVP v1.18 §13 rules 5, 11–13 and 19). */
describe('<SendMessageDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(TEMPLATES);
    vi.mocked(messagesApi.preview).mockReset().mockImplementation(fakePreview());
    vi.mocked(messagesApi.send).mockReset().mockResolvedValue(messageRow({ status: 'queued' }));
  });

  it('pre-selects the first allowed channel and the preset type\'s default in the patient\'s language (US1 scenario 5)', async () => {
    vi.mocked(messagesApi.preview).mockImplementation(fakePreview({ language: 'ar' }));
    renderDialog({ presetType: 'appointment_reminder', related: { type: 'appointment', id: 'a1' } });
    await waitFor(() => expect(templateSelect()).toHaveValue('rem-wa-ar'));
    expect(screen.getByRole('radio', { name: 'WhatsApp' })).toHaveAttribute('aria-checked', 'true');
    expect(templatesApi.list).toHaveBeenCalledWith({ active: 'true' });
    // The patient's language first, then the other; Free text last; only this channel's templates.
    const labels = within(templateSelect()).getAllByRole('option').map((o) => o.textContent);
    expect(labels[0]).toBe('تذكير بالموعد — واتساب (Arabic)');
    expect(labels).toContain('Appointment reminder — WhatsApp (English)');
    expect(labels.at(-1)).toBe('Free text');
    expect(labels).not.toContain('Appointment reminder — SMS (English)');
    // The preview is the server's, in the template's language, with the appointment as context.
    await waitFor(() => expect(preview()).toHaveTextContent('تذكير: Sara، لديك موعد يوم Thursday, 1 March 2099'));
    expect(preview()).toHaveAttribute('dir', 'rtl');
    expect(lastPreview()).toEqual({ patient_id: 'p1', channel: 'whatsapp', template_id: 'rem-wa-ar', related: { type: 'appointment', id: 'a1' } });
    expect(screen.getByText('+966500000001')).toBeInTheDocument();
    await waitFor(() => expect(sendButton()).toBeEnabled());
    // The user may switch to English.
    await userEvent.selectOptions(templateSelect(), 'rem-wa-en');
    await waitFor(() => expect(preview()).toHaveTextContent('Reminder: Sara, you have an appointment on Thursday, 1 March 2099 at 9:00 AM.'));
    expect(preview()).toHaveAttribute('dir', 'ltr');
  });

  it('never offers a marketing template — campaigns only (024 FR-024)', async () => {
    vi.mocked(templatesApi.list).mockResolvedValue([
      template({ id: 'mk-wa-en', name: 'Marketing message — WhatsApp', type: 'marketing', channel: 'whatsapp', language: 'en', body: 'Hello {{patient_first_name}},\n{{custom_message}}' }),
      ...TEMPLATES,
    ]);
    renderDialog({ presetType: 'general' });
    await waitFor(() => expect(templateSelect()).toHaveValue('gen-wa-en'));
    const labels = within(templateSelect()).getAllByRole('option').map((o) => o.textContent);
    expect(labels).not.toContain('Marketing message — WhatsApp (English)');
    expect(labels).toContain('General message — WhatsApp (English)');
  });

  it('disables an opted-out channel with the reason and offers SMS instead (US1 scenario 2)', async () => {
    const channels = channelsOf({ whatsapp: channelState({ consent: false }), email: channelState({ recipient: null, recipient_valid: false }) });
    vi.mocked(messagesApi.preview).mockImplementation(fakePreview({ channels }));
    renderDialog({ presetType: 'appointment_reminder' });
    const whatsapp = await screen.findByRole('radio', { name: 'WhatsApp (Opted out)' });
    expect(whatsapp).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'E-mail (No number or e-mail address)' })).toBeDisabled();
    expect(screen.getByRole('radio', { name: 'SMS' })).toHaveAttribute('aria-checked', 'true');
    await waitFor(() => expect(templateSelect()).toHaveValue('rem-sms-en'));
    await waitFor(() => expect(lastPreview()).toMatchObject({ channel: 'sms', template_id: 'rem-sms-en' }));
  });

  it('says so when the patient can receive nothing, and cannot send', async () => {
    const off = channelState({ consent: false });
    vi.mocked(messagesApi.preview).mockImplementation(fakePreview({ channels: channelsOf({ whatsapp: off, sms: off, email: channelState({ available: false }) }) }));
    renderDialog();
    expect(await screen.findByText('The patient cannot receive messages on any channel')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'E-mail (Not set up)' })).toBeDisabled();
    expect(screen.queryByLabelText('Template')).toBeNull();
    expect(sendButton()).toBeDisabled();
  });

  it('highlights an unfilled placeholder and keeps Send disabled until the text no longer has it (US1 scenario 3)', async () => {
    renderDialog({ presetType: 'payment_reminder' });
    await waitFor(() => expect(templateSelect()).toHaveValue('pay-wa-en'));
    const group = await screen.findByRole('group', { name: 'Placeholders without a value' });
    expect(within(group).getByText('{{invoice_amount}}')).toBeInTheDocument();
    expect(preview().querySelector('mark[data-unfilled]')).toHaveTextContent('{{invoice_amount}}');
    expect(screen.getByText('Fill or remove these before sending')).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
    // Free text without the placeholder can go.
    await userEvent.selectOptions(templateSelect(), '');
    fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: 'Hello {{patient_first_name}}, please call us about your balance.' } });
    await waitFor(() => expect(preview()).toHaveTextContent('Hello Sara, please call us about your balance.'));
    expect(lastPreview()).toEqual({ patient_id: 'p1', channel: 'whatsapp', body: 'Hello {{patient_first_name}}, please call us about your balance.' });
    expect(screen.queryByRole('group', { name: 'Placeholders without a value' })).toBeNull();
    await waitFor(() => expect(sendButton()).toBeEnabled());
  });

  it('fills a payment reminder from the related invoice', async () => {
    renderDialog({ presetType: 'payment_reminder', related: { type: 'invoice', id: 'inv1' }, contextLabel: 'invoice INV-2026-00001' });
    expect(await screen.findByText('About invoice INV-2026-00001')).toBeInTheDocument();
    await waitFor(() => expect(preview()).toHaveTextContent('Hello Sara, 23.00 SAR is due.'));
    await waitFor(() => expect(sendButton()).toBeEnabled());
  });

  it('asks for the sender\'s text when the template has {{custom_message}} and previews it as typed', async () => {
    renderDialog();
    await waitFor(() => expect(templateSelect()).toHaveValue('gen-wa-en'));
    const custom = await screen.findByLabelText('Your text');
    expect(screen.getByText('Inserted where the template says {{custom_message}}')).toBeInTheDocument();
    // Empty: the placeholder is unfilled.
    await waitFor(() => expect(sendButton()).toBeDisabled());
    expect(await screen.findByRole('group', { name: 'Placeholders without a value' })).toHaveTextContent('{{custom_message}}');
    fireEvent.change(custom, { target: { value: 'Your crown is ready.' } });
    await waitFor(() => expect(preview()).toHaveTextContent('Hello Sara, Your crown is ready.'));
    expect(lastPreview()).toMatchObject({ template_id: 'gen-wa-en', custom_message: 'Your crown is ready.' });
    await waitFor(() => expect(sendButton()).toBeEnabled());
  });

  it('writes an e-mail freely with a subject', async () => {
    renderDialog();
    await userEvent.click(await screen.findByRole('radio', { name: 'E-mail' }));
    await waitFor(() => expect(templateSelect()).toHaveValue('gen-email-en'));
    await userEvent.selectOptions(templateSelect(), '');
    fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: 'Your results are in.' } });
    await waitFor(() => expect(screen.getByText('Write a subject: an e-mail needs one')).toBeInTheDocument());
    expect(sendButton()).toBeDisabled();
    fireEvent.change(screen.getByLabelText(/^Subject/), { target: { value: 'Results' } });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    expect(lastPreview()).toEqual({ patient_id: 'p1', channel: 'email', body: 'Your results are in.', subject: 'Results' });
    // Another channel keeps the free text the user chose.
    await userEvent.click(screen.getByRole('radio', { name: 'SMS' }));
    expect(templateSelect()).toHaveValue('');
  });

  it('queues the message: success toast, messages-changed signal, closed (2 clicks from an entry point)', async () => {
    const { onClose, onSent, bump } = renderDialog({ presetType: 'appointment_reminder', related: { type: 'appointment', id: 'a1' } });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    await waitFor(() => expect(messagesApi.send).toHaveBeenCalledWith({ patient_id: 'p1', channel: 'whatsapp', template_id: 'rem-wa-en', related: { type: 'appointment', id: 'a1' } }));
    expect(await screen.findByText('Message queued')).toBeInTheDocument();
    expect(bump).toHaveBeenCalledTimes(1);
    expect(onSent).toHaveBeenCalledWith(expect.objectContaining({ status: 'queued' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('shows the server\'s refusal and stays open (rate limit, opted out after opening)', async () => {
    vi.mocked(messagesApi.send).mockRejectedValue(makeApiError(429, 'This patient has already received 10 messages today'));
    const { onClose, bump } = renderDialog({ presetType: 'appointment_reminder' });
    await waitFor(() => expect(sendButton()).toBeEnabled());
    await userEvent.click(sendButton());
    expect(await screen.findByText('This patient has already received 10 messages today')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    expect(bump).not.toHaveBeenCalled();
    expect(sendButton()).toBeEnabled();
  });

  it('warns about an inactive patient and does not send', async () => {
    vi.mocked(messagesApi.preview).mockImplementation(fakePreview({ patientActive: false }));
    renderDialog({ presetType: 'appointment_reminder' });
    expect(await screen.findByText('The patient is inactive or deceased')).toBeInTheDocument();
    await waitFor(() => expect(lastPreview()).toMatchObject({ template_id: 'rem-wa-en' }));
    expect(sendButton()).toBeDisabled();
  });

  it('shows the length against the channel limit and refuses a text that is too long', async () => {
    renderDialog();
    await userEvent.click(await screen.findByRole('radio', { name: 'SMS' }));
    await userEvent.selectOptions(templateSelect(), '');
    fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: 'x'.repeat(1001) } });
    expect(await screen.findByText(/Characters: 1001 \/ 1000 — shorten it to 1000 characters before sending/)).toBeInTheDocument();
    expect(sendButton()).toBeDisabled();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    vi.mocked(messagesApi.preview).mockImplementation(fakePreview({ language: 'ar', channels: channelsOf({ whatsapp: channelState({ consent: false }) }) }));
    renderDialog({ presetType: 'appointment_reminder' });
    expect(await screen.findByRole('dialog', { name: 'إرسال رسالة إلى Sara Ali' })).toBeInTheDocument();
    expect(await screen.findByRole('radio', { name: 'واتساب (ألغى الاشتراك)' })).toBeDisabled();
    await waitFor(() => expect(screen.getByLabelText('القالب')).toHaveValue('rem-sms-ar'));
    expect(screen.getByRole('button', { name: 'إرسال' })).toBeInTheDocument();
    expect(screen.getByText('معاينة')).toBeInTheDocument();
  });
});

describe('send dialog rules', () => {
  const tpl = TEMPLATES;

  it('blocks a channel in the order the send refuses', () => {
    expect(channelBlock(channelState({ available: false, consent: false }))).toBe('not_set_up');
    expect(channelBlock(channelState({ consent: false, recipient: null }))).toBe('opted_out');
    expect(channelBlock(channelState({ recipient: null, recipient_valid: false }))).toBe('no_recipient');
    expect(channelBlock(channelState({ recipient_valid: false }))).toBe('invalid_recipient');
    expect(channelBlock(channelState())).toBeNull();
    expect(firstAllowedChannel(channelsOf({ whatsapp: channelState({ consent: false }), sms: channelState({ recipient_valid: false }) }))).toBe('email');
  });

  it('pre-selects the default of the type in the patient\'s language, else the other language, else free text', () => {
    expect(pickTemplate(tpl, 'whatsapp', 'appointment_reminder', 'ar')).toBe('rem-wa-ar');
    expect(pickTemplate(tpl, 'whatsapp', 'payment_reminder', 'ar')).toBe('pay-wa-en');
    expect(pickTemplate(tpl, 'email', 'appointment_reminder', 'en')).toBe('');
    expect(pickTemplate(tpl.map((t) => ({ ...t, is_default: false })), 'sms', 'appointment_reminder', 'en')).toBe('rem-sms-en');
  });

  it('lists the channel\'s templates, the patient\'s language first and the preset type first within it', () => {
    expect(templatesFor(tpl, 'whatsapp', 'en', 'general').map((t) => t.id)).toEqual(['gen-wa-en', 'rem-wa-en', 'fu-wa-en', 'pay-wa-en', 'gen-wa-ar', 'rem-wa-ar']);
  });

  it('cuts the text around its unfilled placeholders only', () => {
    expect(splitUnfilled('Hi {{patient_first_name}}, {{invoice_amount}} due', ['invoice_amount'])).toEqual([
      { text: 'Hi {{patient_first_name}}, ', unfilled: false },
      { text: '{{invoice_amount}}', unfilled: true },
      { text: ' due', unfilled: false },
    ]);
  });
});
