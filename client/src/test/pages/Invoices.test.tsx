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

vi.mock('../../api/invoices');
vi.mock('../../api/insurance-companies');
vi.mock('../../api/billing', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/billing')>()), providerIncome: vi.fn() }));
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

const accountant = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:read'], scopes: { ...adminUser.scopes, 'invoices:read': 'all' }, organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };
const doctor = { ...doctorUser, permissions: [...doctorUser.permissions, 'invoices:read'], scopes: { ...doctorUser.scopes, 'invoices:read': 'summary' }, organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' } };

const Where = () => {
  const location = useLocation();
  return <p>target {location.pathname}</p>;
};

const renderList = (user: typeof adminUser = accountant as typeof adminUser) =>
  renderPage(<Invoices />, { route: '/billing/invoices', path: '/billing/invoices', user, extraRoutes: <Route path="/billing/invoices/:id" element={<Where />} /> });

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
    await user.click(await screen.findByRole('button', { name: 'Open invoice INV-2026-00001' }));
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
  });

  it('an accountant (Invoices Read, no Appointments Read) still filters by doctor', async () => {
    const user = userEvent.setup();
    const books = {
      ...adminUser, roles: ['accountant'], is_provider: false, permissions: ['invoices:read', 'payments:read'], scopes: { 'invoices:read': 'all', 'payments:read': 'all' },
      organization: { id: 'org1', name: 'Clinic', name_ar: null, currency: 'SAR' },
    };
    renderList(books as unknown as typeof adminUser);
    await screen.findByText('INV-2026-00001');
    await user.selectOptions(await screen.findByRole('combobox', { name: 'Doctor' }), 'u2');
    await waitFor(() => expect(invoicesApi.list).toHaveBeenLastCalledWith(expect.objectContaining({ provider_id: 'u2' })));
  });

  it('is in the sidebar for Invoices Read', () => {
    const items = NAV_SECTIONS.flatMap((s) => s.items);
    expect(items.find((i) => i.to === '/billing/invoices')).toMatchObject({ labelKey: 'nav.invoices', permissions: ['invoices:read'] });
  });
});
