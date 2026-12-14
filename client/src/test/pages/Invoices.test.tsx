import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Route, useLocation } from 'react-router-dom';
import Invoices from '../../pages/Invoices';
import * as invoicesApi from '../../api/invoices';
import * as insuranceApi from '../../api/insurance-companies';
import * as billingApi from '../../api/billing';
import * as patientsApi from '../../api/patients';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, doctorUser, makeApiError } from '../mocks/api';
import { NAV_SECTIONS } from '../../layout/navigation';
import { BillAlertsProvider } from '../../components/billing/BillAlerts';

vi.mock('../../api/invoices');
vi.mock('../../api/insurance-companies');
vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), providerIncome: vi.fn(), visitsToInvoice: vi.fn(), toCollect: vi.fn() }));
vi.mock('../../api/patients', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../api/patients')>();
  return { ...actual, search: vi.fn() };
});

const row = (over: Partial<invoicesApi.InvoiceSummary> = {}): invoicesApi.InvoiceSummary => ({
  id: 'inv1', invoice_number: 'INV-2026-00001', invoice_date: '2026-10-04', due_date: '2026-10-04', status: 'issued', patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  encounter_id: 'e1', treatment_plan_id: null, provider: { id: 'u2', name: 'Dina Doctor', name_ar: null }, insurance_company: null, file_type: 'cash', total: '115.00',
  patient_total: '115.00', insurer_total: '0.00', patient_balance: '115.00', insurer_balance: '0.00', ...over,
});
const draft = row({ id: 'inv2', invoice_number: null, status: 'draft', patient: { id: 'p2', name: 'Omar Hasan', name_ar: null, patient_number: 'P-00002' }, total: '50.00', patient_balance: '50.00' });

// 050 (MVP v1.48 §20): the doctor filter comes from the provider-income picker — Income Read at full scope.
const accountant = {
  ...adminUser,
  permissions: [...adminUser.permissions, 'invoices:read', 'income:read'],
  scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'income:read': 'all' },
  organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
};
const doctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'invoices:read'], scopes: { ...doctorUser.scopes, 'invoices:read': 'summary' }, organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const renderList = (user: typeof adminUser = accountant as typeof adminUser) =>
  renderPage(<Invoices />, { route: '/billing/invoices', path: '/billing/invoices', user, extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} /> });

/** Audit F-035: the list honours `?status=` in the address, and keeps the address in step with the filter. */
describe('<Invoices> status in the address (F-035)', () => {
  const at = (search: string) =>
    renderPage(<Invoices />, { route: `/billing/invoices${search}`, path: '/billing/invoices', user: accountant as typeof adminUser, extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} /> });

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [row()], total: 1, skip: 0, take: 20 });
    vi.mocked(insuranceApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue({ provider: null, providers: [], from: '2026-10-01', to: '2026-10-07', currency: 'SAR', billed: '0.00', collected: '0.00', by_day: [], by_service: [] });
  });

  it('opens on the status named in the address, asks for it, and shows it in the filter', async () => {
    at('?status=overdue');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenCalledWith(expect.objectContaining({ status: 'overdue' })));
    expect(await screen.findByRole('combobox', { name: 'Status' })).toHaveValue('overdue');
    expect(invoicesApi.list).not.toHaveBeenCalledWith(expect.objectContaining({ status: undefined }));
  });

  it('ignores a status it does not know', async () => {
    at('?status=bogus');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenCalled());
    expect(vi.mocked(invoicesApi.list).mock.calls[0][0]).toMatchObject({ status: undefined });
    expect(await screen.findByRole('combobox', { name: 'Status' })).toHaveValue('');
  });
});

/** 022 US2 (contracts/ui.md *Invoices*): the list, its filters and the way into one invoice. */
describe('<Invoices>', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [row(), draft], total: 2, skip: 0, take: 20 });
    vi.mocked(insuranceApi.list).mockReset().mockResolvedValue([{ id: 'c1', name: 'Bupa', name_ar: 'بوبا', is_active: true } as never]);
    // The doctor filter's list comes from an Invoices Read source (the provider-income picker), not the appointments' providers.
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue({
      provider: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: 'دينا' }], from: '2026-10-01', to: '2026-10-07', currency: 'SAR', billed: '0.00', collected: '0.00', by_day: [], by_service: [],
    });
    vi.mocked(patientsApi.search).mockReset().mockResolvedValue([{ id: 'p1', first_name: 'Sara', last_name: 'Ali', patient_number: 'P-00001', phone: '+966500000001' } as never]);
    vi.mocked(invoicesApi.patientCreditApplicationRequests).mockReset().mockResolvedValue([]);
  });

  it('lists invoices with number (or Draft), date, patient, doctor, total, both balances and the status', async () => {
    renderList();
    expect(await screen.findByText('INV-2026-00001')).toBeInTheDocument();
    const rows = screen.getAllByRole('row').slice(1);
    expect(within(rows[0]).getByText('Sara Ali')).toBeInTheDocument();
    expect(within(rows[0]).getByText('Dina Doctor')).toBeInTheDocument();
    expect(within(rows[0]).getAllByText(/115\.00/).length).toBeGreaterThan(0);
    expect(within(rows[0]).getByText('Issued')).toBeInTheDocument();
    // A draft has no number yet: the row says Draft in the number cell and in the status chip.
    expect(within(rows[1]).getAllByText('Draft')).toHaveLength(2);
    expect(invoicesApi.list).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 20 }));
  });

  it('opens the cross-visit credit queue for an independent financial approver', async () => {
    const user = userEvent.setup();
    const financeApprover = {
      ...accountant,
      permissions: [...accountant.permissions, 'invoices:update', 'care_episodes:financial_decide'],
      scopes: { ...accountant.scopes, 'invoices:update': 'all', 'care_episodes:financial_decide': 'all' },
    } as typeof adminUser;
    renderList(financeApprover);
    await user.click(await screen.findByRole('button', { name: 'Cross-visit credit applications' }));
    expect(await screen.findByText('No cross-visit credit applications to show.')).toBeInTheDocument();
    expect(invoicesApi.patientCreditApplicationRequests).toHaveBeenCalledWith('finance');
  });

  it('opens the invoice list when selected from Bills to collect', async () => {
    const user = userEvent.setup();
    vi.mocked(billingApi.toCollect).mockResolvedValue({ items: [], count: 0, skip: 0, take: 100, currency: 'SAR', latest: null });
    const collector = {
      ...accountant,
      permissions: [...accountant.permissions, 'payments:create'],
      scopes: { ...accountant.scopes, 'payments:create': 'all' },
    } as typeof adminUser;
    renderPage(<BillAlertsProvider><Invoices /></BillAlertsProvider>, {
      route: '/billing/invoices', path: '/billing/invoices', user: collector,
    });

    expect(await screen.findByRole('radio', { name: 'Bills to collect', checked: true })).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'Invoices' }));
    expect(screen.getByRole('radio', { name: 'Invoices', checked: true })).toBeInTheDocument();
    expect(await screen.findByText('INV-2026-00001')).toBeInTheDocument();
  });

  it('shows the filtered count and the dates and collector of an issued invoice', async () => {
    vi.mocked(invoicesApi.list).mockResolvedValue({
      items: [row({
        visit_date: '2026-10-06',
        issued_at: '2026-10-07T10:00:00Z',
        latest_collection: { id: 'pay1', number: 'PAY-1', recorded_at: '2026-10-09T11:35:00Z', collector: {
          id: 'u3', name: 'Rana Desk', name_ar: null,
        } },
      })],
      total: 23, skip: 0, take: 20,
    });
    renderList();
    expect(await screen.findAllByText('23 invoices match')).not.toHaveLength(0);
    expect(screen.getByRole('columnheader', { name: 'Visit date' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Issued on' })).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Latest collection' })).toBeInTheDocument();
    expect(screen.getByText('Rana Desk')).toBeInTheDocument();
  });
  it('filters by status, dates, insurer, doctor and overdue, from the first page', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('INV-2026-00001');
    await user.selectOptions(screen.getByRole('combobox', { name: 'Status' }), 'paid');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ status: 'paid', skip: 0 })));
    await user.selectOptions(screen.getByRole('combobox', { name: 'Insurance company' }), 'c1');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ insurance_company_id: 'c1' })));
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Doctor' }), 'u2');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ provider_id: 'u2' })));
    await user.click(screen.getByRole('checkbox', { name: 'Overdue only' }));
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ overdue: true })));
  });

  it('filters by patient through the search picker', async () => {
    const user = userEvent.setup();
    renderList();
    await screen.findByText('INV-2026-00001');
    await user.type(screen.getByRole('searchbox'), 'Sara{Enter}');
    await user.click(await screen.findByRole('option', { name: /Sara Ali/ }));
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ patient_id: 'p1' })));
  });

  it('opens an invoice from its row', async () => {
    const user = userEvent.setup();
    renderList();
    await user.click(await screen.findByRole('cell', { name: 'INV-2026-00001' }));
    expect(await screen.findByText('target /billing/invoices/inv1')).toBeInTheDocument();
  });

  it('pages through the list', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.list).mockResolvedValue({ items: [row()], total: 45, skip: 0, take: 20 });
    renderList();
    await screen.findByText('INV-2026-00001');
    await user.click(screen.getByRole('button', { name: '2' }));
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ skip: 20, take: 20 })));
  });

  it('shows an empty state and the server error', async () => {
    vi.mocked(invoicesApi.list).mockResolvedValueOnce({ items: [], total: 0, skip: 0, take: 20 });
    renderList();
    expect(await screen.findByText('No invoices match')).toBeInTheDocument();
  });

  it('shows the error when the list cannot be read', async () => {
    vi.mocked(invoicesApi.list).mockRejectedValue(makeApiError(500, 'Something went wrong'));
    renderList();
    expect(await screen.findByText('Something went wrong')).toBeInTheDocument();
  });

  it('a doctor gets their own list with no doctor filter', async () => {
    renderList(doctor as unknown as typeof adminUser);
    await screen.findByText('INV-2026-00001');
    expect(screen.queryByRole('combobox', { name: 'Doctor' })).toBeNull();
    expect(billingApi.providerIncome).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: /^(Record|Take) payment/ })).toBeNull();
  });

  it('reception notes N9: the front desk takes payment from the row — Record payment on an open invoice, Take payment on a draft', async () => {
    const user = userEvent.setup();
    const desk = {
      ...accountant,
      permissions: [...accountant.permissions, 'invoices:create', 'payments:create'],
      scopes: { ...accountant.scopes, 'invoices:create': 'all', 'payments:create': 'all' },
    };
    vi.mocked(invoicesApi.list).mockResolvedValue({ items: [row(), draft, row({ id: 'inv3', invoice_number: 'INV-2026-00003', status: 'paid', patient_balance: '0.00' })], total: 3, skip: 0, take: 20 });
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue({ ...draft, currency: 'SAR', encounter: null, items: [], warnings: [], payments: [], credit_notes: [] } as never);
    renderList(desk as typeof adminUser);
    await screen.findByText('INV-2026-00001');
    expect(screen.getByRole('button', { name: 'Record payment on invoice INV-2026-00001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Record payment on invoice INV-2026-00003' })).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Take payment on invoice Draft' }));
    expect(await screen.findByRole('button', { name: 'Issue and save payment' })).toBeInTheDocument();
    expect(invoicesApi.get).toHaveBeenCalledWith('inv2');
  });

  it('without Invoices Create a draft row offers no payment', async () => {
    const collector = { ...accountant, permissions: [...accountant.permissions, 'payments:create'], scopes: { ...accountant.scopes, 'payments:create': 'all' } };
    renderList(collector as typeof adminUser);
    await screen.findByText('INV-2026-00001');
    expect(screen.getByRole('button', { name: 'Record payment on invoice INV-2026-00001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Take payment/ })).toBeNull();
  });

  it('an accountant (Invoices Read, no Appointments Read) still filters by doctor', async () => {
    const user = userEvent.setup();
    const books = {
      ...adminUser, roles: ['accountant'], is_provider: false, permissions: ['invoices:read', 'payments:read', 'income:read'], scopes: { 'invoices:read': 'all', 'payments:read': 'all', 'income:read': 'all' },
      organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
    };
    renderList(books as unknown as typeof adminUser);
    await screen.findByText('INV-2026-00001');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Doctor' }), 'u2');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ provider_id: 'u2' })));
  });

  it('050: the front desk (Invoices Read, no Income Read) gets no doctor filter and never reads provider income', async () => {
    const frontDesk = {
      ...adminUser, roles: ['receptionist'], is_provider: false,
      permissions: ['invoices:read', 'invoices:create', 'payments:read', 'payments:create'],
      scopes: { 'invoices:read': 'all', 'invoices:create': 'all', 'payments:read': 'own', 'payments:create': 'all' },
      organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
    };
    renderList(frontDesk as unknown as typeof adminUser);
    await screen.findByText('INV-2026-00001');
    expect(screen.queryByRole('combobox', { name: 'Doctor' })).toBeNull();
    expect(billingApi.providerIncome).not.toHaveBeenCalled();
    // Collecting is unchanged (037/039): the row still offers the payment.
    expect(screen.getByRole('button', { name: 'Record payment on invoice INV-2026-00001' })).toBeInTheDocument();
  });

  it('is in the sidebar for Invoices Read', () => {
    const items = NAV_SECTIONS.flatMap((s) => s.items);
    expect(items.find((i) => i.to === '/billing/invoices')).toMatchObject({ labelKey: 'nav.invoices', permissions: ['invoices:read'] });
  });
});

/** MVP v1.17 §12 rule 27 (revised 2026-10-08, R11): *Visits to invoice* — the missed-charge control on the Invoices page. */
describe('<Invoices> — Visits to invoice', () => {
  const visit = (over: Partial<billingApi.VisitToInvoice> = {}): billingApi.VisitToInvoice => ({
    encounter_id: 'e1', encounter_number: 'ENC-00007', encounter_date: '2026-10-07', completed_at: '2026-10-07T10:00:00.000Z', visit_category: 'new_consultation',
    patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001', status: 'active' }, provider: { id: 'u2', name: 'Dina Doctor', name_ar: null },
    state: 'not_invoiced', reason: null, note: null, no_charge_by: null, no_charge_at: null, invoice: null, ...over,
  });
  const page = (items: billingApi.VisitToInvoice[]) => ({ state: items[0]?.state ?? ('not_invoiced' as const), items, total: items.length, skip: 0, take: 20 });
  const books = {
    ...adminUser, roles: ['accountant'], is_provider: false,
    permissions: ['invoices:read', 'invoices:create', 'invoices:update', 'payments:read', 'income:read'],
    scopes: { 'invoices:read': 'all', 'invoices:create': 'all', 'invoices:update': 'all', 'payments:read': 'all', 'income:read': 'all' },
    organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
  } as unknown as typeof adminUser;
  const desk = {
    ...books, roles: ['receptionist'], permissions: ['invoices:read', 'invoices:create'], scopes: { 'invoices:read': 'all', 'invoices:create': 'all' },
  } as unknown as typeof adminUser;

  const renderVisits = (user: typeof adminUser) =>
    renderPage(<Invoices />, { route: '/billing/invoices?view=visits', path: '/billing/invoices', user, extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} /> });

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.list).mockReset().mockResolvedValue({ items: [row()], total: 1, skip: 0, take: 20 });
    vi.mocked(invoicesApi.forEncounter).mockReset();
    vi.mocked(invoicesApi.markNoCharge).mockReset();
    vi.mocked(insuranceApi.list).mockReset().mockResolvedValue([]);
    vi.mocked(billingApi.providerIncome).mockReset().mockResolvedValue({
      provider: null, providers: [{ id: 'u2', name: 'Dina Doctor', name_ar: null }], from: '2026-10-01', to: '2026-10-07', currency: 'SAR', billed: '0.00', collected: '0.00', by_day: [], by_service: [],
    });
    vi.mocked(billingApi.visitsToInvoice).mockReset().mockResolvedValue(page([visit()]));
  });

  it('is one click from the invoice list and starts with the visits not invoiced', async () => {
    const user = userEvent.setup();
    renderList(books);
    await screen.findByText('INV-2026-00001');
    expect(billingApi.visitsToInvoice).not.toHaveBeenCalled();
    await user.click(screen.getByRole('radio', { name: 'Visits to invoice' }));
    expect(await screen.findByText('ENC-00007')).toBeInTheDocument();
    expect(billingApi.visitsToInvoice).toHaveBeenCalledWith(expect.objectContaining({ state: 'not_invoiced', skip: 0, take: 20 }));
    const rowEl = screen.getAllByRole('row')[1];
    expect(within(rowEl).getByText('Sara Ali')).toBeInTheDocument();
    expect(within(rowEl).getByText('Not invoiced')).toBeInTheDocument();
  });

  it('Create invoice makes the visit draft and opens it', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.forEncounter).mockResolvedValue({ id: 'inv9' } as never);
    renderVisits(books);
    await user.click(await screen.findByRole('button', { name: 'Create invoice for visit ENC-00007' }));
    await waitFor(() => expect(invoicesApi.forEncounter).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText('target /billing/invoices/inv9')).toBeInTheDocument();
  });

  it('Mark no charge asks for a reason, saves the waiver and reloads the list', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.markNoCharge).mockResolvedValue({
      id: 'e1', encounter_number: 'ENC-00007', no_charge_reason: 'waived', no_charge_note: 'Staff family', no_charge_by: 'u9', no_charge_at: '2026-10-08T09:00:00.000Z',
      billing_state: { state: 'no_charge', reason: 'waived' },
    });
    renderVisits(books);
    await user.click(await screen.findByRole('button', { name: 'Mark visit ENC-00007 as no charge' }));
    const dialog = within(await screen.findByRole('dialog', { name: 'Mark this visit as no charge' }));
    await user.type(dialog.getByRole('textbox', { name: /Reason/ }), 'Staff family');
    vi.mocked(billingApi.visitsToInvoice).mockResolvedValue(page([]));
    await user.click(dialog.getByRole('button', { name: 'Mark no charge' }));
    await waitFor(() => expect(invoicesApi.markNoCharge).toHaveBeenCalledWith('e1', 'Staff family'));
    expect(await screen.findByText('Every completed visit is invoiced or marked no charge.')).toBeInTheDocument();
  });

  it('switches to the no-charge list with a reason filter, and to the stale drafts that open their draft', async () => {
    const user = userEvent.setup();
    renderVisits(books);
    await screen.findByText('ENC-00007');
    vi.mocked(billingApi.visitsToInvoice).mockResolvedValue(page([visit({ state: 'no_charge', reason: 'waived', note: 'Staff family', no_charge_by: { id: 'u9', name: 'Amal Accounts', name_ar: null } })]));
    await user.click(screen.getByRole('radio', { name: 'No charge' }));
    await waitFor(() => expect(billingApi.visitsToInvoice).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'no_charge' })));
    expect(await screen.findByText('Staff family')).toBeInTheDocument();
    expect(screen.getByText('by Amal Accounts')).toBeInTheDocument();
    // A no-charge visit can still be charged; it is not waived again.
    expect(screen.getByRole('button', { name: 'Create invoice for visit ENC-00007' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Mark visit ENC-00007 as no charge' })).toBeNull();
    await user.selectOptions(screen.getByRole('combobox', { name: 'Reason' }), 'waived');
    await waitFor(() => expect(billingApi.visitsToInvoice).toHaveBeenLastCalledWith(expect.objectContaining({ state: 'no_charge', reason: 'waived' })));

    vi.mocked(billingApi.visitsToInvoice).mockResolvedValue(
      page([visit({ state: 'stale_draft', invoice: { id: 'inv5', invoice_number: null, status: 'draft', created_at: '2026-10-03T08:00:00.000Z', total: '300.00' } })])
    );
    await user.click(screen.getByRole('radio', { name: 'Drafts not issued' }));
    await user.click(await screen.findByRole('button', { name: 'Open the draft of visit ENC-00007' }));
    expect(await screen.findByText('target /billing/invoices/inv5')).toBeInTheDocument();
  });

  it('filters by doctor', async () => {
    const user = userEvent.setup();
    renderVisits(books);
    await screen.findByText('ENC-00007');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Doctor' }), 'u2');
    await waitFor(() => expect(billingApi.visitsToInvoice).toHaveBeenLastCalledWith(expect.objectContaining({ provider_id: 'u2', skip: 0 })));
  });

  it('the front desk (no Invoices Update) can create but never waive; a doctor sees no actions', async () => {
    renderVisits(desk);
    expect(await screen.findByRole('button', { name: 'Create invoice for visit ENC-00007' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /as no charge/ })).toBeNull();
  });

  it('a doctor (summary) gets their own list without the doctor filter or actions', async () => {
    renderVisits(doctor as unknown as typeof adminUser);
    expect(await screen.findByText('ENC-00007')).toBeInTheDocument();
    expect(screen.queryByRole('combobox', { name: 'Doctor' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Create invoice|as no charge/ })).toBeNull();
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    renderVisits(books);
    expect(await screen.findByText('ENC-00007')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'زيارات للفوترة' })).toBeInTheDocument();
    // The list's option and the row's chip.
    expect(screen.getAllByText('غير مفوترة').length).toBeGreaterThanOrEqual(2);
  });
});
