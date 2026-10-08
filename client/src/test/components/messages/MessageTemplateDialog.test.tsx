import { describe, it, expect, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import MessageTemplateDialog from '../../../components/messages/MessageTemplateDialog';
import * as templatesApi from '../../../api/message-templates';
import { ToastProvider } from '../../../components/ui';
import { switchLanguage } from '../../setup';
import { makeApiError } from '../../mocks/api';

vi.mock('../../../api/message-templates');

const template = (over: Partial<templatesApi.MessageTemplate> = {}): templatesApi.MessageTemplate => ({
  id: 't1', name: 'Reminder — WhatsApp', type: 'appointment_reminder', channel: 'whatsapp', language: 'en', subject: null,
  body: 'Hello {{patient_first_name}}, see you on {{appointment_date}} at {{appointment_time}}.', variables: ['patient_first_name', 'appointment_date', 'appointment_time'],
  whatsapp_template_name: 'reminder_v1', is_default: true, is_active: true, created_at: '2026-10-08T07:00:00.000Z', updated_at: '2026-10-08T07:00:00.000Z',
  ...over,
});

const renderDialog = (props: Partial<Parameters<typeof MessageTemplateDialog>[0]> = {}) => {
  const onSaved = vi.fn();
  const onClose = vi.fn();
  render(
    <ToastProvider>
      <MessageTemplateDialog open template={null} onClose={onClose} onSaved={onSaved} {...props} />
    </ToastProvider>
  );
  return { onSaved, onClose, dialog: screen.getByRole('dialog') };
};

const bodyBox = () => screen.getByRole('textbox', { name: /^Text/ }) as HTMLTextAreaElement;
const chips = () => within(screen.getByRole('group', { name: 'Placeholders' })).getAllByRole('button').map((b) => b.textContent);

/** 023 US4 T018 (contracts/ui.md *MessageTemplateDialog*, MVP v1.18 §13 rules 10 and 19). */
describe('<MessageTemplateDialog>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(templatesApi.create).mockReset();
    vi.mocked(templatesApi.update).mockReset();
  });

  it('offers only the placeholders the type can fill, as chips', async () => {
    renderDialog();
    expect(chips()).toEqual(['Patient name', 'Patient first name', 'Clinic name', 'Branch name', 'Branch phone', 'Your text']);
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'payment_reminder');
    expect(chips()).toEqual(expect.arrayContaining(['Invoice amount', 'Outstanding balance']));
    expect(chips()).not.toContain('Appointment date');
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'appointment_reminder');
    expect(chips()).toEqual(expect.arrayContaining(['Appointment date', 'Appointment time', 'Doctor name']));
    expect(chips()).not.toContain('Invoice amount');
  });

  it('offers the Marketing type for campaigns: the common placeholders and its hints (024)', async () => {
    renderDialog();
    expect(within(screen.getByLabelText('Type')).getByRole('option', { name: 'Marketing — used by campaigns' })).toBeInTheDocument();
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'marketing');
    expect(chips()).toEqual(['Patient name', 'Patient first name', 'Clinic name', 'Branch name', 'Branch phone', 'Your text']);
    expect(screen.getByText('Campaigns only: the common placeholders, and an opt-out line is added to every message.')).toBeInTheDocument();
    // WhatsApp: an approved MARKETING template with the stop button.
    expect(screen.getByText('Use an approved MARKETING template with the Stop promotions button.')).toBeInTheDocument();
  });

  it('inserts a placeholder at the cursor, replacing a selection, and keeps typing after it', async () => {
    renderDialog();
    const box = bodyBox();
    fireEvent.change(box, { target: { value: 'Hello , welcome' } });
    box.setSelectionRange(6, 6);
    await userEvent.click(screen.getByRole('button', { name: 'Patient first name' }));
    expect(box.value).toBe('Hello {{patient_first_name}}, welcome');
    await waitFor(() => expect(box.selectionStart).toBe(6 + '{{patient_first_name}}'.length));
    // A selection is replaced.
    box.setSelectionRange(30, 37);
    await userEvent.click(screen.getByRole('button', { name: 'Clinic name' }));
    expect(box.value).toBe('Hello {{patient_first_name}}, {{clinic_name}}');
  });

  it('shows a sample preview in the template language, and warns about placeholders the type cannot use', async () => {
    renderDialog();
    fireEvent.change(bodyBox(), { target: { value: 'مرحباً {{patient_first_name}} من {{clinic_name}}' } });
    // A new template is Arabic by default: Arabic sample values.
    expect(screen.getByTestId('template-preview')).toHaveTextContent('مرحباً سارة من عيادة الابتسامة لطب الأسنان');
    await userEvent.click(screen.getByRole('radio', { name: 'English' }));
    fireEvent.change(bodyBox(), { target: { value: 'Hi {{patient_first_name}}, you owe {{invoice_amount}} {{patient_nmae}}' } });
    expect(screen.getByTestId('template-preview')).toHaveTextContent('Hi Sara, you owe 350.00 SAR {{patient_nmae}}');
    expect(screen.getByText('These placeholders cannot be used in this type of template: {{patient_nmae}}, {{invoice_amount}}')).toBeInTheDocument();
  });

  it('shows the subject for e-mail only and the approved WhatsApp name for WhatsApp only', async () => {
    renderDialog();
    expect(screen.getByLabelText(/^Approved WhatsApp template name/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Subject/)).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'E-mail' }));
    expect(screen.getByLabelText(/^Subject/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Approved WhatsApp template name/)).toBeNull();
    await userEvent.click(screen.getByRole('radio', { name: 'SMS' }));
    expect(screen.queryByLabelText(/^Subject/)).toBeNull();
    expect(screen.queryByLabelText(/^Approved WhatsApp template name/)).toBeNull();
    expect(screen.getByText('Characters: 0 / 1000')).toBeInTheDocument();
  });

  it('creates a template with what the form shows', async () => {
    vi.mocked(templatesApi.create).mockResolvedValue(template({ id: 'new' }));
    const { onSaved } = renderDialog();
    await userEvent.type(screen.getByLabelText(/^Name/), 'Reminder e-mail');
    await userEvent.selectOptions(screen.getByLabelText('Type'), 'appointment_reminder');
    await userEvent.click(screen.getByRole('radio', { name: 'English' }));
    await userEvent.click(screen.getByRole('radio', { name: 'E-mail' }));
    await userEvent.type(screen.getByLabelText(/^Subject/), 'Your visit');
    fireEvent.change(bodyBox(), { target: { value: 'See you on {{appointment_date}}' } });
    await userEvent.click(screen.getByRole('checkbox', { name: 'Default for automatic messages' }));
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(templatesApi.create).toHaveBeenCalledWith({
        name: 'Reminder e-mail', type: 'appointment_reminder', channel: 'email', language: 'en', subject: 'Your visit', body: 'See you on {{appointment_date}}',
        whatsapp_template_name: null, is_default: true, is_active: true,
      })
    );
    expect(onSaved).toHaveBeenCalledWith(expect.objectContaining({ id: 'new' }));
  });

  it('edits an existing template; switching it off clears and locks the default', async () => {
    vi.mocked(templatesApi.update).mockResolvedValue(template({ is_active: false, is_default: false }));
    renderDialog({ template: template() });
    expect(screen.getByRole('heading', { name: 'Edit template' })).toBeInTheDocument();
    expect(screen.getByLabelText(/^Name/)).toHaveValue('Reminder — WhatsApp');
    expect(screen.getByLabelText(/^Approved WhatsApp template name/)).toHaveValue('reminder_v1');
    const isDefault = screen.getByRole('checkbox', { name: 'Default for automatic messages' });
    expect(isDefault).toBeChecked();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Active' }));
    expect(isDefault).not.toBeChecked();
    expect(isDefault).toBeDisabled();
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(templatesApi.update).toHaveBeenCalledWith('t1', expect.objectContaining({ is_active: false, is_default: false, whatsapp_template_name: 'reminder_v1', channel: 'whatsapp' }))
    );
  });

  it('shows the server refusing a placeholder on the text and in the banner', async () => {
    const message = 'Unknown placeholder: {{patient_nmae}}';
    vi.mocked(templatesApi.create).mockRejectedValue(makeApiError(422, message, { body: message }));
    const { onSaved } = renderDialog();
    await userEvent.type(screen.getByLabelText(/^Name/), 'Broken');
    fireEvent.change(bodyBox(), { target: { value: 'Hi {{patient_nmae}}' } });
    await userEvent.click(screen.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(bodyBox()).toHaveAttribute('aria-invalid', 'true'));
    expect(screen.getAllByText(message).length).toBeGreaterThanOrEqual(2);
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('renders in Arabic', async () => {
    await switchLanguage('ar');
    renderDialog();
    expect(screen.getByRole('heading', { name: 'قالب جديد' })).toBeInTheDocument();
    expect(within(screen.getByRole('group', { name: 'المتغيّرات' })).getByRole('button', { name: 'الاسم الأول للمريض' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'واتساب' })).toBeInTheDocument();
    expect(screen.getByText('معاينة بمثال')).toBeInTheDocument();
  });
});
