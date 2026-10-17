import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import AdminCommunication from '../../pages/AdminCommunication';
import * as templatesApi from '../../api/message-templates';
import * as communicationApi from '../../api/communication';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';
import { chooseTime } from '../timeField';
import { NAV_SECTIONS } from '../../layout/navigation';

vi.mock('../../api/message-templates');
vi.mock('../../api/communication');

const TRIGGERS: communicationApi.MessageTrigger[] = [
  'appointment_confirmation', 'appointment_reminder_24h', 'appointment_reminder_2h', 'invoice_issued', 'invoice_overdue', 'follow_up_due',
];
const allThere = { whatsapp: { ar: true, en: true }, sms: { ar: true, en: true }, email: { ar: true, en: true } };

const automation = (trigger: communicationApi.MessageTrigger, over: Partial<communicationApi.Automation> = {}): communicationApi.Automation => ({
  trigger,
  is_enabled: !['appointment_reminder_2h', 'invoice_issued'].includes(trigger),
  channels: trigger === 'invoice_issued' ? ['whatsapp', 'email'] : ['whatsapp', 'sms'],
  offset_minutes: { appointment_reminder_24h: 1440, appointment_reminder_2h: 120, invoice_issued: 60, invoice_overdue: 7 * 1440 }[trigger as string] ?? 0,
  enabled_at: null,
  template_status: allThere,
  ...over,
});

const settings = (over: Partial<communicationApi.CommunicationSettings> = {}): communicationApi.CommunicationSettings => ({
  window_start: '08:00',
  window_end: '21:00',
  marketing_window_start: '09:00',
  marketing_window_end: '21:00',
  automations: TRIGGERS.map((trigger) =>
    trigger === 'appointment_reminder_24h' ? automation(trigger, { template_status: { ...allThere, sms: { ar: false, en: true } } }) : automation(trigger)
  ),
  channels: { whatsapp: 'meta', sms: 'log', email: 'none' },
  ...over,
});

const tpl = (over: Partial<templatesApi.MessageTemplate>): templatesApi.MessageTemplate => ({
  id: 'x', name: 'Template', type: 'general', channel: 'sms', language: 'en', subject: null, body: 'Hello {{patient_name}}', variables: ['patient_name'],
  whatsapp_template_name: null, is_default: false, is_active: true, created_at: '2026-10-08T07:00:00.000Z', updated_at: '2026-10-08T07:00:00.000Z', ...over,
});

const TEMPLATES = [
  tpl({ id: 't1', name: 'Appointment reminder — WhatsApp', type: 'appointment_reminder', channel: 'whatsapp', is_default: true }),
  tpl({ id: 't2', name: 'تذكير بالموعد — رسالة نصية', type: 'appointment_reminder', channel: 'sms', language: 'ar', is_default: true }),
  tpl({ id: 't3', name: 'Old general', is_active: false }),
];

const commsAdmin = { ...adminUser, permissions: [...adminUser.permissions, 'message_templates:write', 'messages:send'], organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };
const renderAdmin = () => renderPage(<AdminCommunication />, { route: '/admin/communication', path: '/admin/communication', user: commsAdmin as typeof adminUser });

const card = (trigger: string) => screen.getByTestId(`automation-${trigger}`);
const region = (name: string) => screen.getByRole('region', { name });
const sentAutomation = (trigger: string) =>
  (vi.mocked(communicationApi.updateSettings).mock.calls.at(-1)?.[0].automations ?? []).find((a) => a.trigger === trigger);

/** 023 US4 T018 (contracts/ui.md *AdminCommunication*, MVP v1.18 §13 rules 10, 14 and 16). */
describe('<AdminCommunication>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(TEMPLATES);
    vi.mocked(templatesApi.update).mockReset();
    vi.mocked(templatesApi.create).mockReset();
    vi.mocked(communicationApi.getSettings).mockReset().mockResolvedValue(settings());
    vi.mocked(communicationApi.updateSettings).mockReset().mockImplementation(async () => settings());
    vi.mocked(communicationApi.getChannels).mockReset().mockResolvedValue({ items: [], embedded_signup: null });
  });

  it('lists every template (inactive too) with its type, channel, language, default and state', async () => {
    renderAdmin();
    expect(await screen.findByText('Appointment reminder — WhatsApp')).toBeInTheDocument();
    expect(templatesApi.list).toHaveBeenCalledWith({ active: 'all' });
    const rows = screen.getAllByRole('row');
    const whatsapp = rows.find((r) => within(r).queryByText('Appointment reminder — WhatsApp')) as HTMLElement;
    expect(within(whatsapp).getByText('Appointment reminder')).toBeInTheDocument();
    expect(within(whatsapp).getByText('WhatsApp')).toBeInTheDocument();
    expect(within(whatsapp).getByText('English')).toBeInTheDocument();
    expect(within(whatsapp).getByText('Default')).toBeInTheDocument();
    const old = rows.find((r) => within(r).queryByText('Old general')) as HTMLElement;
    expect(within(old).getByText('Inactive')).toBeInTheDocument();
    expect(within(old).getByRole('checkbox', { name: 'Active: Old general' })).not.toBeChecked();
  });

  it('shows how each channel is set up on the server', async () => {
    renderAdmin();
    expect(await screen.findByTestId('channel-status-whatsapp')).toHaveTextContent('WhatsAppConnected');
    expect(screen.getByTestId('channel-status-sms')).toHaveTextContent('SMSDevelopment log');
    expect(screen.getByTestId('channel-status-email')).toHaveTextContent('E-mailNot set up');
  });

  it('gives each trigger a card with its switch, channel order and delay, warning about gaps', async () => {
    renderAdmin();
    await screen.findByTestId('automation-appointment_confirmation');
    expect(within(card('appointment_confirmation')).getByRole('checkbox', { name: 'Appointment confirmation: on' })).toBeChecked();
    expect(within(card('appointment_reminder_2h')).getByRole('checkbox', { name: 'Reminder 2 hours before: on' })).not.toBeChecked();
    expect(within(card('invoice_issued')).getByLabelText('Send after (minutes)')).toHaveValue(60);
    expect(within(card('invoice_overdue')).getByLabelText('Days after the due date')).toHaveValue(7);
    expect(within(card('appointment_confirmation')).queryByRole('spinbutton')).toBeNull();
    // E-mail is not set up; the 24-hour reminder has no Arabic SMS default.
    expect(within(card('invoice_issued')).getByText('E-mail is not set up on the server; it will be skipped')).toBeInTheDocument();
    expect(within(card('appointment_reminder_24h')).getByText('No default SMS template in Arabic')).toBeInTheDocument();
    expect(within(card('appointment_confirmation')).queryByRole('alert')).toBeNull();
  });

  it('saves a switched-on trigger, a reordered channel list, a delay and the window', async () => {
    renderAdmin();
    await screen.findByTestId('automation-appointment_reminder_2h');
    await userEvent.click(within(card('appointment_reminder_2h')).getByRole('checkbox', { name: 'Reminder 2 hours before: on' }));
    await userEvent.click(within(card('appointment_confirmation')).getByRole('button', { name: 'Move SMS up' }));
    await userEvent.click(within(card('follow_up_due')).getByRole('button', { name: 'Add E-mail' }));
    await userEvent.click(within(card('follow_up_due')).getByRole('button', { name: 'Remove WhatsApp' }));
    const days = within(card('invoice_overdue')).getByLabelText('Days after the due date');
    fireEvent.change(days, { target: { value: '10' } });
    await chooseTime(within(region('Send window')).getByLabelText('To'), '20:30');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(communicationApi.updateSettings).toHaveBeenCalledTimes(1));
    const input = vi.mocked(communicationApi.updateSettings).mock.calls[0][0];
    expect(input).toMatchObject({ window_start: '08:00', window_end: '20:30', marketing_window_start: '09:00', marketing_window_end: '21:00' });
    expect(input.automations?.map((a) => a.trigger)).toEqual(TRIGGERS);
    expect(sentAutomation('appointment_reminder_2h')).toEqual({ trigger: 'appointment_reminder_2h', is_enabled: true, channels: ['whatsapp', 'sms'] });
    expect(sentAutomation('appointment_confirmation')).toMatchObject({ channels: ['sms', 'whatsapp'] });
    expect(sentAutomation('follow_up_due')).toMatchObject({ channels: ['sms', 'email'] });
    expect(sentAutomation('invoice_overdue')).toMatchObject({ offset_minutes: 10 * 1440 });
    expect(sentAutomation('invoice_issued')).toMatchObject({ offset_minutes: 60 });
    expect(await screen.findByText('Communication settings saved')).toBeInTheDocument();
  });

  it('never removes the last channel of a trigger', async () => {
    vi.mocked(communicationApi.getSettings).mockResolvedValue(settings({ automations: TRIGGERS.map((t) => automation(t, { channels: ['whatsapp'] })) }));
    renderAdmin();
    await screen.findByTestId('automation-appointment_confirmation');
    expect(within(card('appointment_confirmation')).getByRole('button', { name: 'Remove WhatsApp' })).toBeDisabled();
  });

  it('shows a refused delay on its card', async () => {
    vi.mocked(communicationApi.updateSettings).mockRejectedValue(
      makeApiError(422, 'Validation failed', { 'automations[4].offset_minutes': 'Choose 1 to 90 whole days' })
    );
    renderAdmin();
    await screen.findByTestId('automation-invoice_overdue');
    fireEvent.change(within(card('invoice_overdue')).getByLabelText('Days after the due date'), { target: { value: '120' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(within(card('invoice_overdue')).getByLabelText('Days after the due date')).toHaveAttribute('aria-invalid', 'true'));
    expect(within(card('invoice_overdue')).getByText('Choose 1 to 90 whole days')).toBeInTheDocument();
  });

  // 024 T030 (MVP v1.19 §14 rule 21, FR-025): the window campaign messages are released in.
  it('shows the marketing window with its hint and saves a changed one', async () => {
    renderAdmin();
    const marketing = await screen.findByRole('region', { name: 'Marketing window' });
    expect(within(marketing).getByText(/Saudi rules allow promotional messages between 09:00 and 22:00; adjust it during Ramadan/)).toBeInTheDocument();
    await chooseTime(within(marketing).getByLabelText('From'), '13:00');
    await chooseTime(within(marketing).getByLabelText('To'), '23:30');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(communicationApi.updateSettings).toHaveBeenCalledTimes(1));
    expect(vi.mocked(communicationApi.updateSettings).mock.calls[0][0]).toMatchObject({
      window_start: '08:00', window_end: '21:00', marketing_window_start: '13:00', marketing_window_end: '23:30',
    });
  });

  it('shows a refused marketing window on its end, and clears it when the window changes', async () => {
    vi.mocked(communicationApi.updateSettings).mockRejectedValue(
      makeApiError(422, 'The marketing window must start before it ends', { marketing_window_end: 'The marketing window must start before it ends' })
    );
    renderAdmin();
    const marketing = await screen.findByRole('region', { name: 'Marketing window' });
    await chooseTime(within(marketing).getByLabelText('From'), '22:00');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await within(marketing).findByText('The marketing window must start before it ends')).toBeInTheDocument();
    expect(within(marketing).getByLabelText('To')).toHaveAttribute('aria-invalid', 'true');
    expect(within(region('Send window')).queryByRole('alert')).toBeNull();
    await chooseTime(within(marketing).getByLabelText('From'), '10:00');
    expect(within(marketing).queryByText('The marketing window must start before it ends')).toBeNull();
  });

  it('switches a template off from its row', async () => {
    vi.mocked(templatesApi.update).mockResolvedValue({ ...TEMPLATES[0], is_active: false, is_default: false });
    renderAdmin();
    await userEvent.click(await screen.findByRole('checkbox', { name: 'Active: Appointment reminder — WhatsApp' }));
    await waitFor(() => expect(templatesApi.update).toHaveBeenCalledWith('t1', { is_active: false }));
    await waitFor(() => expect(templatesApi.list).toHaveBeenCalledTimes(2));
  });

  it('opens the template dialog for a new template and for a row, and reloads after saving', async () => {
    vi.mocked(templatesApi.create).mockResolvedValue(tpl({ id: 't9', name: 'Promo' }));
    renderAdmin();
    await userEvent.click(await screen.findByRole('button', { name: 'Edit Appointment reminder — WhatsApp' }));
    expect(screen.getByRole('dialog', { name: 'Edit template' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Appointment reminder — WhatsApp');
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    await userEvent.click(screen.getByRole('button', { name: 'New template' }));
    const dialog = screen.getByRole('dialog', { name: 'New template' });
    await userEvent.type(within(dialog).getByLabelText(/^Name/), 'Promo');
    fireEvent.change(within(dialog).getByRole('textbox', { name: /^Text/ }), { target: { value: 'Hello {{patient_name}}' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(templatesApi.create).toHaveBeenCalledWith(expect.objectContaining({ name: 'Promo', body: 'Hello {{patient_name}}' })));
    expect(await screen.findByText('Template saved')).toBeInTheDocument();
    await waitFor(() => expect(templatesApi.list).toHaveBeenCalledTimes(2));
    expect(communicationApi.getSettings).toHaveBeenCalledTimes(2);
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderAdmin();
    expect(await screen.findByRole('heading', { name: 'التواصل' })).toBeInTheDocument();
    expect(screen.getByText('تذكير بالموعد — رسالة نصية')).toBeInTheDocument();
    expect(within(card('appointment_confirmation')).getByRole('checkbox', { name: 'تأكيد الموعد: مفعّلة' })).toBeChecked();
    expect(screen.getByRole('heading', { name: 'الرسائل التلقائية' })).toBeInTheDocument();
    const marketing = screen.getByRole('region', { name: 'فترة الرسائل التسويقية' });
    expect(within(marketing).getByText(/عدّلها في رمضان/)).toBeInTheDocument();
    expect(within(marketing).getByLabelText('من')).toBeInTheDocument();
  });

  // contracts/ui.md *Navigation* / docs/rules.md §6a: one click from the administration menu.
  it('is in the administration menu for message_templates:write', () => {
    const administration = NAV_SECTIONS.find((s) => s.labelKey === 'nav.administration');
    expect(administration?.items.find((i) => i.labelKey === 'nav.communication')).toMatchObject({ to: '/admin/communication', permissions: ['message_templates:write'] });
  });
});

/** 028 T057 (§25 P33): a trigger whose automation sub-feature the plan leaves out is shown, switched off and explained. */
describe('<AdminCommunication> automation features', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(templatesApi.list).mockReset().mockResolvedValue(TEMPLATES);
    vi.mocked(communicationApi.getSettings).mockReset().mockResolvedValue(settings());
    vi.mocked(communicationApi.updateSettings).mockReset().mockImplementation(async () => settings());
    vi.mocked(communicationApi.getChannels).mockReset().mockResolvedValue({ items: [], embedded_signup: null });
  });

  const renderWith = (features: string[]) =>
    renderPage(<AdminCommunication />, { route: '/admin/communication', path: '/admin/communication', user: { ...commsAdmin, features } as unknown as typeof adminUser });

  it('locks the invoice and follow-up triggers without the full automation feature, keeping the basic ones editable', async () => {
    renderWith(['core.communication.automations.basic']);
    await screen.findByTestId('automation-invoice_issued');
    expect(within(card('invoice_issued')).getByRole('checkbox', { name: 'Invoice issued: on' })).toBeDisabled();
    expect(within(card('follow_up_due')).getByRole('checkbox', { name: /Follow-up/ })).toBeDisabled();
    expect(within(card('invoice_issued')).getByText('Not included in your clinic plan.')).toBeInTheDocument();
    expect(within(card('appointment_confirmation')).getByRole('checkbox', { name: 'Appointment confirmation: on' })).toBeEnabled();
    expect(within(card('appointment_confirmation')).queryByText('Not included in your clinic plan.')).toBeNull();
  });

  it('locks the confirmation and the reminders without the basic feature', async () => {
    renderWith(['core.communication.automations.all']);
    await screen.findByTestId('automation-invoice_issued');
    expect(within(card('appointment_reminder_2h')).getByRole('checkbox', { name: 'Reminder 2 hours before: on' })).toBeDisabled();
    expect(within(card('invoice_issued')).getByRole('checkbox', { name: 'Invoice issued: on' })).toBeEnabled();
  });

  it('shows the notice in Arabic too', async () => {
    await switchLanguage('ar');
    renderWith(['core.communication.automations.basic']);
    await screen.findByTestId('automation-invoice_issued');
    expect(within(card('invoice_issued')).getByText('غير مشمول في خطة عيادتك.')).toBeInTheDocument();
  });
});
