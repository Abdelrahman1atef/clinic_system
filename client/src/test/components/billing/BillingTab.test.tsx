import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import { BillingTab } from '../../../components/billing/BillingTab';
import { BalanceChip } from '../../../components/billing/BalanceChip';
import { PatientHubHeader } from '../../../components/patients/hub/PatientHubHeader';
import { OverviewTab } from '../../../components/patients/hub/OverviewTab';
import { PatientCard } from '../../../components/patients/PatientCard';
import { hubTabsFor } from '../../../components/patients/hub/hubTabs';
import * as invoicesApi from '../../../api/invoices';
import * as patientsApi from '../../../api/patients';
import * as paymentsApi from '../../../api/payments';
import * as documentsApi from '../../../api/documents';
import * as reportEventsApi from '../../../api/report-events';
import * as statementPdf from '../../../components/billing/statementPdf';
import { renderPage } from '../../render';
import { switchLanguage } from '../../setup';
import { adminUser, doctorUser, receptionistUser } from '../../mocks/api';
import { PATIENT, summaryFor } from '../patients/hub/fixtures';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/payments')>()), list: vi.fn(), create: vi.fn() }));
vi.mock('../../../api/patients', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../../api/patients')>()), balance: vi.fn() }));
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));
vi.mock('../../../api/documents');
vi.mock('../../../api/report-events');
vi.mock('../../../components/billing/statementPdf', () => ({ buildPatientStatementBlob: vi.fn().mockResolvedValue(new Blob(['pdf'], { type: 'application/pdf' })) }));

const BALANCE: patientsApi.Balance = { billed: '345.00', paid: '15.00', credits: '0.00', outstanding: '330.00', credit_due: '0.00', insurer_pending: '40.00', currency: 'SAR' };
/** MVP v1.17 §12 rule 20: a credit note on a share the patient had already paid — the clinic owes the patient 25.00 back. */
const CREDIT: patientsApi.Balance = { ...BALANCE, credits: '25.00', credit_due: '25.00' };

const row = (over: Partial<invoicesApi.InvoiceSummary> = {}): invoicesApi.InvoiceSummary => ({
  id: 'inv1', invoice_number: 'INV-2026-00001', invoice_date: '2026-10-04', due_date: '2026-10-04', status: 'issued', patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' },
  encounter_id: 'e1', treatment_plan_id: null, provider: null, insurance_company: null, file_type: 'cash', total: '115.00', patient_total: '115.00', insurer_total: '0.00',
  patient_balance: '100.00', insurer_balance: '0.00', ...over,
});

const pay = (over: Partial<paymentsApi.PaymentRow> = {}): paymentsApi.PaymentRow => ({
  id: 'pay1', invoice_id: 'inv1', patient_id: 'p1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '15.00', payment_method: 'cash', payment_date: '2026-10-05',
  reference_number: null, notes: null, refund_reason: null, status: 'completed', received_by: 'u3', created_at: '2026-10-05T08:00:00.000Z', invoice_number: 'INV-2026-00001',
  invoice_status: 'partially_paid', patient: { id: 'p1', name: 'Sara Ali', name_ar: null, patient_number: 'P-00001' }, received_by_user: { id: 'u3', name: 'Rana', name_ar: null }, refunded: '0.00', ...over,
});

const org = { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' };
const accounts = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read', 'invoices:create', 'payments:read', 'payments:create'],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all', 'payments:read': 'all', 'payments:create': 'all' },
  organization: org,
};
const doctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'invoices:read'], scopes: { ...doctorUser.scopes, 'invoices:read': 'summary' }, organization: org };

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const renderTab = (user: typeof adminUser, onChanged = vi.fn()) =>
  renderPage(<BillingTab patient={PATIENT} onChanged={onChanged} />, {
    route: '/patients/p1',
    path: '/patients/:id',
    user,
    extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} />,
  });

/** 022 US5 (contracts/ui.md *Hub tab billing*, *Hub header*, *Hub Overview*, *Pre-visit card*): what the patient owes, everywhere. */
describe('<BillingTab>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(patientsApi.balance).mockReset().mockResolvedValue(BALANCE);
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [row(), row({ id: 'inv2', invoice_number: 'INV-2026-00002', status: 'paid', patient_balance: '0.00' })], total: 2, skip: 0, take: 100 });
    vi.mocked(invoicesApi.create).mockReset().mockResolvedValue({ id: 'inv9' } as never);
    vi.mocked(paymentsApi.list).mockReset().mockResolvedValue({ items: [pay()], total: 1, skip: 0, take: 100 });
  });

  it('shows the totals, the invoices of the patient and their payments', async () => {
    renderTab(accounts as typeof adminUser);
    expect(await screen.findByText('INV-2026-00002')).toBeInTheDocument();
    expect(invoicesApi.list).toHaveBeenCalledWith(expect.objectContaining({ patient_id: 'p1' }));
    expect(screen.getByText('Outstanding').parentElement).toHaveTextContent(/330\.00/);
    expect(screen.getByText('Billed').parentElement).toHaveTextContent(/345\.00/);
    expect(screen.getByText('Insurer pending').parentElement).toHaveTextContent(/40\.00/);
    expect(screen.getByText('PAY-00001')).toBeInTheDocument();
  });

  // 052 (MVP v1.50 §12 rule 35): every payment of the patient names who received it.
  it('names who received each payment (*Received by*)', async () => {
    renderTab(accounts as typeof adminUser);
    expect(await screen.findByText('PAY-00001')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Received by' })).toBeInTheDocument();
    expect(screen.getByTestId('received-by')).toHaveTextContent('Rana');
  });

  it('Record payment is offered on an open invoice only; Create invoice makes a draft and opens it', async () => {
    const user = userEvent.setup();
    renderTab(accounts as typeof adminUser);
    await screen.findByText('INV-2026-00002');
    expect(screen.getAllByRole('button', { name: /^Record payment on invoice/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Record payment on invoice INV-2026-00001' })).toBeInTheDocument();
    // Reception notes N16: the button says it makes an invoice of no visit and no doctor.
    expect(screen.getByText(/counts in that doctor's income\. Use Create invoice only for charges outside a visit/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create invoice' }));
    await waitFor(() => expect(invoicesApi.create).toHaveBeenCalledWith({ patient_id: 'p1' }));
    expect(await screen.findByText('target /billing/invoices/inv9')).toBeInTheDocument();
  });

  it('Record payment opens the payment dialog pre-filled and reloads on close (3 clicks from the chip)', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.get).mockResolvedValue({ ...row(), currency: 'SAR', patient: row().patient, encounter: null, items: [], payments: [], credit_notes: [], warnings: [] } as never);
    vi.mocked(paymentsApi.create).mockResolvedValue({ id: 'pay2', payment_number: 'PAY-00002', amount: '100.00', payment_method: 'cash', invoice: { id: 'inv1', status: 'paid', patient_balance: '0.00' } } as never);
    const onChanged = vi.fn();
    renderTab(accounts as typeof adminUser, onChanged);
    await user.click(await screen.findByRole('button', { name: 'Record payment on invoice INV-2026-00001' }));
    expect(await screen.findByLabelText(/Amount/)).toHaveValue(100);
    await user.click(screen.getByRole('button', { name: 'Save payment' }));
    await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv1', expect.objectContaining({ amount: '100.00' }), expect.any(String)));
    // #536: the payment's own notice carries an icon-only Close too (the toast is portalled into the open dialog), so close the
    // dialog with its footer button — the only Close that carries the word.
    const dialog = await screen.findByRole('dialog');
    const closeDialog = within(dialog).getAllByRole('button', { name: 'Close' }).find((button) => button.textContent?.trim() === 'Close');
    await user.click(closeDialog as HTMLElement);
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
  });

  it("a doctor's summary view has the totals and invoices, but no payment rows and no actions", async () => {
    renderTab(doctor as typeof adminUser);
    expect(await screen.findByText('INV-2026-00002')).toBeInTheDocument();
    expect(screen.getByText('Outstanding').parentElement).toHaveTextContent(/330\.00/);
    expect(paymentsApi.list).not.toHaveBeenCalled();
    expect(screen.queryByText('PAY-00001')).toBeNull();
    expect(screen.queryByRole('button', { name: /Record payment/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Create invoice' })).toBeNull();
    expect(screen.queryByText(/Use Create invoice only for charges outside a visit/)).toBeNull();
  });

  // v1.63.11 (MVP §12 rule 45): the statement is for a doctor too — the server narrows it to their own tables, without payments.
  it('a doctor gets the statement menu and builds it through the shared statement helper', async () => {
    const user = userEvent.setup();
    vi.mocked(reportEventsApi.recordReportEvent).mockResolvedValue(undefined);
    vi.mocked(documentsApi.upload).mockResolvedValue({ id: 'doc1' } as unknown as documentsApi.DocumentDto);
    vi.mocked(statementPdf.buildPatientStatementBlob).mockClear();
    renderTab(doctor as typeof adminUser);
    await screen.findByText('INV-2026-00002');
    await user.click(screen.getByRole('button', { name: 'Statement' }));
    await user.click(await screen.findByText(/save to documents/i));
    await waitFor(() => expect(statementPdf.buildPatientStatementBlob).toHaveBeenCalledTimes(1));
    expect(statementPdf.buildPatientStatementBlob).toHaveBeenCalledWith(expect.objectContaining({ patient: PATIENT, language: 'en' }));
    expect(vi.mocked(statementPdf.buildPatientStatementBlob).mock.calls[0][0].highlightVisitId).toBeUndefined();
    expect(reportEventsApi.recordReportEvent).toHaveBeenCalledWith(expect.objectContaining({ kind: 'statement', patient_id: 'p1' }));
  });

  it('a negative patient balance shows as Credit due: positive amount in the invoice row (no payment offered) and a Credit due total', async () => {
    vi.mocked(patientsApi.balance).mockResolvedValue(CREDIT);
    vi.mocked(invoicesApi.list).mockResolvedValue({ items: [row(), row({ id: 'inv3', invoice_number: 'INV-2026-00003', status: 'paid', patient_balance: '-25.00' })], total: 2, skip: 0, take: 100 });
    renderTab(accounts as typeof adminUser);
    const credited = (await screen.findByText('INV-2026-00003')).closest('tr') as HTMLElement;
    expect(within(credited).getByText('Credit due')).toBeInTheDocument();
    expect(credited).toHaveTextContent(/25\.00/);
    expect(credited).not.toHaveTextContent(/-\s*SAR|SAR\s*-|−/);
    expect(within(credited).queryByRole('button', { name: /Record payment/ })).toBeNull();
    // The first INV-2026-00001 is the invoices table's (the payments table names it too).
    expect(within(screen.getAllByText('INV-2026-00001')[0].closest('tr') as HTMLElement).queryByText('Credit due')).toBeNull();
    // Outstanding stays what is owed; the credit due has its own figure.
    expect(screen.getByText('Outstanding').parentElement).toHaveTextContent(/330\.00/);
    expect(screen.getByText('Credit due to the patient').parentElement).toHaveTextContent(/25\.00/);
  });

  it('no credit due: no Credit due figure', async () => {
    renderTab(accounts as typeof adminUser);
    await screen.findByText('INV-2026-00002');
    expect(screen.queryByText('Credit due to the patient')).toBeNull();
    expect(screen.queryByText('Credit due')).toBeNull();
  });

  it('offers the statement print to those who see everything', async () => {
    renderTab(accounts as typeof adminUser);
    await screen.findByText('INV-2026-00002');
    expect(screen.getByRole('button', { name: 'Statement' })).toBeInTheDocument();
  });

  // contracts/ui.md *Hub tab billing*: invoices, payments and credit notes.
  it('lists the credit notes of the patient, each opening its invoice; a doctor sees none', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.creditNotesFor).mockReset().mockResolvedValue({
      items: [{ id: 'cn1', credit_number: 'CN-2026-00001', invoice_id: 'inv1', invoice_number: 'INV-2026-00001', reason: 'Dropped crown', procedure_id: null, patient_amount: '10.00', insurer_amount: '0.00', patient_tax: '1.30', insurer_tax: '0.00', created_at: '2026-10-06T08:00:00.000Z' }],
      total: 1,
    });
    const first = renderTab(accounts as typeof adminUser);
    const section = within((await screen.findByRole('heading', { name: 'Credit notes' })).closest('section') as HTMLElement);
    expect(invoicesApi.creditNotesFor).toHaveBeenCalledWith('p1');
    expect(section.getByText('CN-2026-00001')).toBeInTheDocument();
    expect(section.getByText('Dropped crown')).toBeInTheDocument();
    await user.click(section.getByRole('button', { name: 'Open invoice INV-2026-00001' }));
    expect(await screen.findByText('target /billing/invoices/inv1')).toBeInTheDocument();
    first.unmount();

    vi.mocked(invoicesApi.creditNotesFor).mockClear();
    renderTab(doctor as typeof adminUser);
    await screen.findByText('INV-2026-00002');
    expect(invoicesApi.creditNotesFor).not.toHaveBeenCalled();
    expect(screen.queryByRole('heading', { name: 'Credit notes' })).toBeNull();
  });
});

describe('billing places in the patient hub', () => {
  beforeEach(async () => {
    await switchLanguage('en');
  });

  it('the Billing tab is offered with Invoices Read only', () => {
    const can = (granted: string[]) => (resource: string, action: string) => granted.includes(`${resource}:${action}`);
    expect(hubTabsFor(can(['patients:read', 'invoices:read']))).toContain('billing');
    expect(hubTabsFor(can(['patients:read', 'encounters:read']))).not.toContain('billing');
  });

  it('the header chip shows what is owed, is red while above zero, and opens the Billing tab', async () => {
    const user = userEvent.setup();
    const onOpenBilling = vi.fn();
    renderPage(
      <PatientHubHeader summary={summaryFor({ patient: PATIENT, coverage: null, balance: BALANCE })} actions={[]} onOpenAppointment={vi.fn()} onOpenPerio={vi.fn()} onOpenBilling={onOpenBilling} />,
      { route: '/patients/p1', path: '/patients/:id', user: accounts as typeof adminUser }
    );
    const chip = screen.getByTestId('balance-chip');
    expect(chip).toHaveTextContent(/Owes.*330\.00/);
    expect(chip).toHaveAttribute('data-owes', 'true');
    await user.click(chip);
    expect(onOpenBilling).toHaveBeenCalled();
  });

  it('the insurer share still pending sits in a popover behind an info button', async () => {
    const user = userEvent.setup();
    renderPage(<BalanceChip balance={BALANCE} currency="SAR" language="en" onOpen={vi.fn()} />, { user: accounts as typeof adminUser });
    expect(screen.queryByText(/insurers still owe/)).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Insurer share still pending' }));
    expect(await screen.findByText(/insurers still owe .*40\.00/)).toBeInTheDocument();
  });

  it('no balance in the summary means no chip and no Overview card', () => {
    renderPage(
      <PatientHubHeader summary={summaryFor({ patient: PATIENT, coverage: null })} actions={[]} onOpenAppointment={vi.fn()} onOpenPerio={vi.fn()} onOpenBilling={vi.fn()} />,
      { route: '/patients/p1', path: '/patients/:id', user: receptionistUser }
    );
    expect(screen.queryByTestId('balance-chip')).toBeNull();
  });

  it('a clear balance shows a calm chip', () => {
    renderPage(<BalanceChip balance={{ ...BALANCE, outstanding: '0.00', insurer_pending: '0.00' }} currency="SAR" language="en" onOpen={vi.fn()} />, { user: accounts as typeof adminUser });
    expect(screen.getByTestId('balance-chip')).toHaveAttribute('data-owes', 'false');
    expect(screen.queryByRole('button', { name: 'Insurer share still pending' })).toBeNull();
    expect(screen.queryByTestId('credit-due-chip')).toBeNull();
  });

  it('a credit due to the patient adds its own chip beside what is owed; it opens the Billing tab too', async () => {
    const user = userEvent.setup();
    const onOpen = vi.fn();
    renderPage(<BalanceChip balance={CREDIT} currency="SAR" language="en" onOpen={onOpen} />, { user: accounts as typeof adminUser });
    expect(screen.getByTestId('balance-chip')).toHaveTextContent(/Owes.*330\.00/);
    const credit = screen.getByTestId('credit-due-chip');
    expect(credit).toHaveTextContent(/Credit due.*25\.00/);
    await user.click(credit);
    expect(onOpen).toHaveBeenCalled();
  });

  it('the Overview card shows a credit due row only when there is one; outstanding stays what is owed', () => {
    const first = renderPage(<OverviewTab summary={summaryFor({ balance: CREDIT })} onOpenTab={vi.fn()} onOpenAppointment={vi.fn()} onOpenDocument={vi.fn()} />, { user: accounts as typeof adminUser });
    expect(screen.getByText('Outstanding').parentElement).toHaveTextContent(/330\.00/);
    expect(screen.getByText('Credit due to the patient').parentElement).toHaveTextContent(/25\.00/);
    first.unmount();
    renderPage(<OverviewTab summary={summaryFor({ balance: BALANCE })} onOpenTab={vi.fn()} onOpenAppointment={vi.fn()} onOpenDocument={vi.fn()} />, { user: accounts as typeof adminUser });
    expect(screen.queryByText('Credit due to the patient')).toBeNull();
  });

  it('the Overview shows a Billing card that opens the tab, only when the summary has a balance', async () => {
    const user = userEvent.setup();
    const onOpenTab = vi.fn();
    const first = renderPage(<OverviewTab summary={summaryFor({ balance: BALANCE })} onOpenTab={onOpenTab} onOpenAppointment={vi.fn()} onOpenDocument={vi.fn()} />, { user: accounts as typeof adminUser });
    const card = screen.getByRole('heading', { name: 'Billing' }).closest('section, div') as HTMLElement;
    expect(within(card.parentElement as HTMLElement).getAllByText(/330\.00/).length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'Open billing' }));
    expect(onOpenTab).toHaveBeenCalledWith('billing');
    first.unmount();
    renderPage(<OverviewTab summary={summaryFor({ balance: undefined })} onOpenTab={vi.fn()} onOpenAppointment={vi.fn()} onOpenDocument={vi.fn()} />, { user: receptionistUser });
    expect(screen.queryByRole('heading', { name: 'Billing' })).toBeNull();
  });

  it('the pre-visit patient card shows the debt for a reader of invoices and nothing without', () => {
    const first = renderPage(<PatientCard patient={PATIENT} balance={BALANCE} />, { user: accounts as typeof adminUser });
    expect(screen.getByTestId('previsit-debt')).toHaveTextContent(/330\.00/);
    first.unmount();
    renderPage(<PatientCard patient={PATIENT} />, { user: receptionistUser });
    expect(screen.queryByTestId('previsit-debt')).toBeNull();
    expect(screen.queryByText('Outstanding balance')).toBeNull();
  });
});
