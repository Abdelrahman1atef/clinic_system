import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Invoice from '../../pages/Invoice';
import * as invoicesApi from '../../api/invoices';
import * as servicesApi from '../../api/services';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError } from '../mocks/api';

vi.mock('../../api/invoices');
vi.mock('../../api/services');
vi.mock('../../api/payments', async (importOriginal) => ({ ...(await importOriginal<typeof import('../../api/payments')>()), create: vi.fn() }));
vi.mock('../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));

const line = (over: Partial<invoicesApi.InvoiceItem> = {}): invoicesApi.InvoiceItem => ({
  id: 'l1', invoice_id: 'inv1', service_id: null, procedure_id: null, planned_procedure_id: null, line_kind: 'procedure', description: 'Crown', quantity: 1,
  unit_price: '100.00', discount: '0.00', total: '100.00', tooth_number: 14, vat_exempt: false, patient_share: '20.00', insurer_share: '80.00', patient_tax: '3.00', insurer_tax: '12.00', ...over,
});

const invoice = (over: Partial<invoicesApi.Invoice> = {}): invoicesApi.Invoice => ({
  id: 'inv1', updated_at: '2026-10-04T08:00:00.000Z', invoice_number: null, invoice_date: '2026-10-04', due_date: null, status: 'draft', patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
  encounter_id: 'e1', treatment_plan_id: null, provider: { id: 'u2', name: 'Dina Doctor', name_ar: null }, insurance_company: { id: 'c1', name: 'Bupa', name_ar: 'بوبا' },
  file_type: 'insurance', total: '115.00', patient_total: '23.00', insurer_total: '92.00', patient_balance: '23.00', insurer_balance: '92.00',
  currency: 'SAR', encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04' }, discount_pct: null, copay_pct: 20, medication_copay_pct: null,
  coverage_expired: false, vat_rate: '15.00', vat_exempt_reason: 'none', discount_amount: '0.00', discount_type: null, subtotal: '100.00', tax_amount: '15.00',
  patient_paid: '0.00', insurer_paid: '0.00', credit_patient: '0.00', credit_insurer: '0.00', issued_at: null, cancelled_at: null, cancellation_reason: null, notes: null,
  items: [line()], warnings: [], payments: [], credit_notes: [], ...over,
});

/** Owner/Admin side: reads and updates invoices (and may open the patient and the visit). */
const accountant = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:read', 'invoices:create', 'invoices:update', 'invoices:discount'], scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all', 'invoices:update': 'all', 'invoices:discount': 'all' } };

const renderInvoice = (user: typeof adminUser = accountant) => renderPage(<Invoice />, { route: '/billing/invoices/inv1', path: '/billing/invoices/:id', user });

/** 061 (MVP v1.61 §12 rule 17; owner decision 2026-10-31 "VAT option b"): an issue refused because the tax terms changed. */
describe('<Invoice> — VAT checked at issue (061)', () => {
  const vatChanged = () =>
    makeApiError(409, 'The tax terms changed since this draft was made. Refresh the draft to issue it with the current terms.', {}, {
      code: 'vat_changed', before: { vat_exempt_reason: 'none' }, after: { vat_exempt_reason: 'citizen' },
    });

  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice());
    vi.mocked(invoicesApi.issue).mockReset();
    vi.mocked(invoicesApi.refresh).mockReset();
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
  });

  it('shows the message with a Refresh button (no error toast); Refresh reads the draft again and Issue then succeeds', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockRejectedValueOnce(vatChanged());
    vi.mocked(invoicesApi.refresh).mockResolvedValue(invoice({ vat_exempt_reason: 'citizen', tax_amount: '0.00', total: '100.00' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Issue' }));
    expect(await screen.findByText(/The tax terms changed since this draft was made/)).toBeInTheDocument();

    vi.mocked(invoicesApi.issue).mockResolvedValue(invoice({ status: 'issued', invoice_number: 'INV-2026-00002' }));
    await user.click(screen.getByRole('button', { name: 'Refresh the draft' }));
    await waitFor(() => expect(invoicesApi.refresh).toHaveBeenCalledWith('inv1'));
    await waitFor(() => expect(screen.queryByText(/The tax terms changed since this draft was made/)).toBeNull());

    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ status: 'issued', invoice_number: 'INV-2026-00002' }));
    await user.click(screen.getByRole('button', { name: 'Issue' }));
    expect(await screen.findByRole('heading', { name: 'Invoice INV-2026-00002' })).toBeInTheDocument();
  });

  const refusedWith = (before: object, after: object) =>
    makeApiError(409, 'The tax terms changed since this draft was made. Refresh the draft to issue it with the current terms.', {}, { code: 'vat_changed', before, after });

  it('names what changed: the rate and the citizen exemption (FR-005)', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockRejectedValueOnce(refusedWith({ vat_rate: '15.00', vat_exempt_reason: 'none' }, { vat_rate: '5.00', vat_exempt_reason: 'citizen' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Issue' }));
    const lines = await screen.findByTestId('vat-change-lines');
    expect(lines).toHaveTextContent('VAT rate: 15 % → 5 %');
    expect(lines).toHaveTextContent('The citizen exemption now applies to this patient');
  });

  it('names a service whose tax status changed, and the exemption ending, in Arabic too', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockRejectedValueOnce(refusedWith({ vat_exempt_reason: 'citizen', lines: [{ id: 'l1', vat_exempt: false }] }, { vat_exempt_reason: 'none', lines: [{ id: 'l1', vat_exempt: true }] }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Issue' }));
    const lines = await screen.findByTestId('vat-change-lines');
    expect(lines).toHaveTextContent('The citizen exemption no longer applies to this patient');
    expect(lines).toHaveTextContent('The tax status of a service on this invoice changed');
  });

  it('reads in Arabic', async () => {
    await switchLanguage('ar');
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockRejectedValueOnce(refusedWith({ vat_rate: '15.00' }, { vat_rate: '5.00' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'فاتورة مسودة' });
    await user.click(screen.getByRole('button', { name: 'إصدار' }));
    expect(await screen.findByTestId('vat-change-lines')).toHaveTextContent('نسبة الضريبة: 15٪ ← 5٪');
  });
});
