import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import PatientHub from '../../../pages/PatientHub';
import Invoice from '../../../pages/Invoice';
import FollowUps from '../../../pages/FollowUps';
import { AppointmentDialog } from '../../../components/appointments/AppointmentDialog';
import { BillingTab } from '../../../components/billing/BillingTab';
import { hubTabsFor } from '../../../components/patients/hub/hubTabs';
import * as messagesApi from '../../../api/messages';
import * as templatesApi from '../../../api/message-templates';
import * as consentApi from '../../../api/consent';
import * as patientsApi from '../../../api/patients';
import * as invoicesApi from '../../../api/invoices';
import { followUpsApi } from '../../../api/follow-ups';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { PATIENT, appointmentRow, summaryFor } from '../patients/hub/fixtures';
import { makeRow } from '../../pages/followUps.fixtures';
import { TEMPLATES, fakePreview, frontDesk, messageRow, readerOnly } from './fixtures';

vi.mock('../../../api/messages');
vi.mock('../../../api/message-templates');
vi.mock('../../../api/consent');
vi.mock('../../../api/patients');
vi.mock('../../../api/invoices');
vi.mock('../../../api/coverage');
vi.mock('../../../api/insurance-companies');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));
vi.mock('../../../api/providers', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/providers')>()), list: vi.fn().mockResolvedValue([]) }));
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), list: vi.fn() }));
vi.mock('../../../api/appointments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/appointments')>()), get: vi.fn(), slots: vi.fn() }));
vi.mock('../../../api/intake', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/intake')>();
  const fns = { getForAppointment: vi.fn().mockResolvedValue(null), saveForAppointment: vi.fn(), getForEncounter: vi.fn(), saveForEncounter: vi.fn() };
  return { ...actual, ...fns, intakeApi: fns };
});
vi.mock('../../../api/follow-ups', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../../api/follow-ups')>();
  const fns = { list: vi.fn() };
  return { ...actual, ...fns, followUpsApi: fns };
});

const BALANCE: patientsApi.Balance = { billed: '115.00', paid: '15.00', credits: '0.00', outstanding: '100.00', credit_due: '0.00', insurer_pending: '0.00', currency: 'SAR' };

const invoice = (over: Partial<invoicesApi.Invoice> = {}): invoicesApi.Invoice => ({
  id: 'inv1', updated_at: '2026-10-04T08:00:00.000Z', invoice_number: 'INV-2026-00001', invoice_date: '2026-10-04', due_date: null, status: 'issued', patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  encounter_id: 'e1', treatment_plan_id: null, provider: { id: 'u2', name: 'Dina Doctor', name_ar: null }, insurance_company: null, file_type: 'cash', total: '115.00', patient_total: '115.00',
  insurer_total: '0.00', patient_balance: '100.00', insurer_balance: '0.00', currency: 'SAR', encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04' },
  discount_pct: null, copay_pct: null, medication_copay_pct: null, coverage_expired: false, vat_rate: '15.00', vat_exempt_reason: 'none', discount_amount: '0.00', discount_type: null,
  subtotal: '100.00', tax_amount: '15.00', patient_paid: '15.00', insurer_paid: '0.00', credit_patient: '0.00', credit_insurer: '0.00', issued_at: '2026-10-04T08:00:00.000Z', cancelled_at: null,
  cancellation_reason: null, notes: null, items: [], warnings: [], payments: [], credit_notes: [], ...over,
});

const sendIn = (dialog: ReturnType<typeof within>) => dialog.getByRole('button', { name: 'Send' });
const findDialog = async () => within(await screen.findByRole('dialog', { name: 'Send a message to Sara Ali' }));

beforeEach(async () => {
  await switchLanguage('en');
  vi.mocked(templatesApi.list).mockReset().mockResolvedValue(TEMPLATES);
  vi.mocked(messagesApi.preview).mockReset().mockImplementation(fakePreview());
  vi.mocked(messagesApi.send).mockReset().mockResolvedValue(messageRow({ id: 'm9', status: 'queued' }));
  vi.mocked(messagesApi.forPatient).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 10 });
  vi.mocked(consentApi.get).mockReset().mockResolvedValue({
    whatsapp_opt_in: true, sms_opt_in: true, email_opt_in: true, marketing_opt_in: false, consent_date: null, updated_by: null, marketing_method: null, marketing_changed_at: null, marketing_changed_by: null, recorded: false,
  });
});

/** 023 US1 T026 (contracts/ui.md *Entry points*, SC-001): every place a message starts from, with its preset and context. */
describe('the patient hub', () => {
  beforeEach(() => {
    vi.mocked(patientsApi.summary).mockReset().mockResolvedValue(summaryFor());
  });

  const renderHub = (user: typeof frontDesk = frontDesk) => renderPage(<PatientHub />, { route: '/patients/p1', path: '/patients/:id', user });

  it('offers the Messages tab after Billing with Messages Read only', () => {
    const can = (granted: string[]) => (resource: string, action: string) => granted.includes(`${resource}:${action}`);
    const tabs = hubTabsFor(can(['patients:read', 'invoices:read', 'messages:read']));
    expect(tabs.indexOf('messages')).toBe(tabs.indexOf('billing') + 1);
    expect(hubTabsFor(can(['patients:read', 'messages:send']))).not.toContain('messages');
  });

  it('sends from the header in three clicks: Message → template → Send (SC-001)', async () => {
    const user = userEvent.setup();
    renderHub();
    // #407: the header is one line plus the tabs, so the secondary actions are one press away in *More*.
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('button', { name: 'Message' }));
    const dialog = await findDialog();
    await waitFor(() => expect(dialog.getByLabelText('Template')).toHaveValue('gen-wa-en'));
    await user.selectOptions(dialog.getByLabelText('Template'), 'rem-wa-en');
    await waitFor(() => expect(sendIn(dialog)).toBeEnabled());
    await user.click(sendIn(dialog));
    await waitFor(() => expect(messagesApi.send).toHaveBeenCalledWith({ patient_id: 'p1', channel: 'whatsapp', template_id: 'rem-wa-en' }));
    expect(await screen.findByText('Message queued')).toBeInTheDocument();
  });

  it('reloads the Messages tab after a message sent from the header (messages-changed)', async () => {
    const user = userEvent.setup();
    renderHub();
    await user.click(await screen.findByRole('tab', { name: 'Messages' }));
    expect(await screen.findByText('No messages yet')).toBeInTheDocument();
    expect(messagesApi.forPatient).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('button', { name: 'Message' }));
    const dialog = await findDialog();
    await user.selectOptions(dialog.getByLabelText('Template'), 'rem-wa-en');
    await waitFor(() => expect(sendIn(dialog)).toBeEnabled());
    await user.click(sendIn(dialog));
    await waitFor(() => expect(messagesApi.forPatient).toHaveBeenCalledTimes(2));
  });

  it('offers no Message action or Messages tab without the grants, and no Message to an inactive patient', async () => {
    const first = renderHub(readerOnly as typeof frontDesk);
    expect(await screen.findByRole('tab', { name: 'Overview' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Message' })).toBeNull();
    expect(screen.queryByRole('tab', { name: 'Messages' })).toBeNull();
    first.unmount();

    vi.mocked(patientsApi.summary).mockResolvedValue(summaryFor({ patient: { ...PATIENT, status: 'inactive' } }));
    renderHub();
    expect(await screen.findByRole('tab', { name: 'Messages' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Message' })).toBeNull();
  });
});

describe('the appointment dialog', () => {
  const renderAppointment = (status: 'scheduled' | 'confirmed' | 'checked_in', user: typeof frontDesk = frontDesk) =>
    renderPage(<AppointmentDialog appointment={appointmentRow({ status })} onClose={vi.fn()} onChanged={vi.fn()} />, { user });

  it('sends a reminder of a scheduled appointment in two clicks: Send reminder → Send', async () => {
    const user = userEvent.setup();
    renderAppointment('scheduled');
    await user.click(await screen.findByRole('button', { name: 'Send reminder' }));
    const dialog = await findDialog();
    expect(dialog.getByText(/^About appointment APT-00001 on 01\/03\/2099 at/)).toBeInTheDocument();
    await waitFor(() => expect(dialog.getByLabelText('Template')).toHaveValue('rem-wa-en'));
    await waitFor(() => expect(sendIn(dialog)).toBeEnabled());
    await user.click(sendIn(dialog));
    await waitFor(() =>
      expect(messagesApi.send).toHaveBeenCalledWith({ patient_id: 'p1', channel: 'whatsapp', template_id: 'rem-wa-en', related: { type: 'appointment', id: 'a1' } })
    );
  });

  it('offers it for a confirmed appointment, not once the patient is checked in, and not without Messages Send', async () => {
    const first = renderAppointment('confirmed');
    expect(await screen.findByRole('button', { name: 'Send reminder' })).toBeInTheDocument();
    first.unmount();
    const second = renderAppointment('checked_in');
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send reminder' })).toBeNull();
    second.unmount();
    renderAppointment('scheduled', readerOnly as typeof frontDesk);
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send reminder' })).toBeNull();
  });
});

describe('the invoice page', () => {
  const renderInvoice = (user: typeof frontDesk = frontDesk) => renderPage(<Invoice />, { route: '/billing/invoices/inv1', path: '/billing/invoices/:id', user });

  it('sends a payment reminder of an issued invoice in two clicks: Send payment reminder → Send', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice());
    renderInvoice();
    await user.click(await screen.findByRole('button', { name: 'Send payment reminder' }));
    const dialog = await findDialog();
    expect(dialog.getByText('About invoice INV-2026-00001')).toBeInTheDocument();
    await waitFor(() => expect(dialog.getByTestId('message-preview')).toHaveTextContent('Hello Sara, 23.00 SAR is due.'));
    await waitFor(() => expect(sendIn(dialog)).toBeEnabled());
    await user.click(sendIn(dialog));
    await waitFor(() =>
      expect(messagesApi.send).toHaveBeenCalledWith({ patient_id: 'p1', channel: 'whatsapp', template_id: 'pay-wa-en', related: { type: 'invoice', id: 'inv1' } })
    );
  });

  it('is not offered on a draft, a paid invoice, or without Messages Send', async () => {
    for (const [over, user] of [
      [{ status: 'draft', invoice_number: null }, frontDesk],
      [{ status: 'paid', patient_balance: '0.00' }, frontDesk],
      [{}, readerOnly],
    ] as const) {
      vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice(over as Partial<invoicesApi.Invoice>));
      const view = renderInvoice(user as typeof frontDesk);
      expect(await screen.findByTestId('coverage-banner')).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Send payment reminder' })).toBeNull();
      view.unmount();
    }
  });
});

describe('the Billing tab', () => {
  beforeEach(() => {
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [], total: 0, skip: 0, take: 100 });
    vi.mocked(invoicesApi.creditNotesFor).mockReset().mockResolvedValue({ items: [], total: 0 });
  });

  const renderTab = (user: typeof frontDesk = frontDesk) => renderPage(<BillingTab patient={PATIENT} />, { route: '/patients/p1', path: '/patients/:id', user });

  it('sends a payment reminder of the whole balance (no invoice named) while the patient owes', async () => {
    const user = userEvent.setup();
    vi.mocked(patientsApi.balance).mockReset().mockResolvedValue(BALANCE);
    renderTab();
    await user.click(await screen.findByRole('button', { name: 'Send payment reminder' }));
    const dialog = await findDialog();
    expect(dialog.getByText(/^About the outstanding balance of/)).toHaveTextContent('100.00');
    await waitFor(() => expect(dialog.getByLabelText('Template')).toHaveValue('pay-wa-en'));
    await waitFor(() => expect(messagesApi.preview).toHaveBeenLastCalledWith({ patient_id: 'p1', channel: 'whatsapp', template_id: 'pay-wa-en' }));
  });

  it('is not offered when nothing is owed, or without Messages Send', async () => {
    vi.mocked(patientsApi.balance).mockReset().mockResolvedValue({ ...BALANCE, outstanding: '0.00' });
    const first = renderTab();
    expect(await screen.findByText('Outstanding')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send payment reminder' })).toBeNull();
    first.unmount();
    vi.mocked(patientsApi.balance).mockResolvedValue(BALANCE);
    renderTab(readerOnly as typeof frontDesk);
    expect(await screen.findByText('Outstanding')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Send payment reminder' })).toBeNull();
  });
});

describe('the follow-up list', () => {
  const renderList = (user: typeof frontDesk = frontDesk) => renderPage(<FollowUps />, { route: '/follow-ups', path: '/follow-ups', user });

  it('sends a follow-up message about the visit in two clicks: Send follow-up message → Send', async () => {
    const user = userEvent.setup();
    vi.mocked(followUpsApi.list).mockReset().mockResolvedValue({ items: [makeRow()], total: 1, skip: 0, take: 20 });
    renderList();
    await user.click(await screen.findByRole('button', { name: 'Send follow-up message: Sara Ali' }));
    const dialog = await findDialog();
    expect(dialog.getByText('About the follow-up with Dina Doctor')).toBeInTheDocument();
    await waitFor(() => expect(dialog.getByLabelText('Template')).toHaveValue('fu-wa-en'));
    await waitFor(() => expect(sendIn(dialog)).toBeEnabled());
    await user.click(sendIn(dialog));
    await waitFor(() =>
      expect(messagesApi.send).toHaveBeenCalledWith({ patient_id: 'p1', channel: 'whatsapp', template_id: 'fu-wa-en', related: { type: 'encounter', id: 'e1' } })
    );
  });

  it('is offered on rows not booked yet, and not without Messages Send', async () => {
    const booked = makeRow({ id: 'e2', booking: { appointment_id: 'a9', date: '2030-01-11', start_time: '10:30' } });
    vi.mocked(followUpsApi.list).mockReset().mockResolvedValue({ items: [booked], total: 1, skip: 0, take: 20 });
    const first = renderList();
    expect(await screen.findByText('Booked')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send follow-up message/ })).toBeNull();
    first.unmount();
    vi.mocked(followUpsApi.list).mockResolvedValue({ items: [makeRow()], total: 1, skip: 0, take: 20 });
    renderList(readerOnly as typeof frontDesk);
    expect(await screen.findByText('Not booked', { selector: 'span' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Send follow-up message/ })).toBeNull();
  });
});
