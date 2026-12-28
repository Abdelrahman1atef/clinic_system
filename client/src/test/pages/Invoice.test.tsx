import { describe, it, expect, vi, beforeEach } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Invoice from '../../pages/Invoice';
import * as invoicesApi from '../../api/invoices';
import * as servicesApi from '../../api/services';
import * as paymentsApi from '../../api/payments';
import { renderPage } from '../render';
import { switchLanguage } from '../setup';
import { adminUser, makeApiError, receptionistUser } from '../mocks/api';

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
/** 037 (MVP v1.33 §12 rule 30): the front desk prepares and issues drafts but gives no discount without Invoices Discount. */
const frontDesk = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:read', 'invoices:create'], scopes: { ...adminUser.scopes, 'invoices:read': 'all', 'invoices:create': 'all' } };
const reader = { ...receptionistUser, permissions: [...receptionistUser.permissions, 'invoices:read'], scopes: { ...receptionistUser.scopes, 'invoices:read': 'all' } };

const renderInvoice = (user: typeof adminUser = accountant) => renderPage(<Invoice />, { route: '/billing/invoices/inv1', path: '/billing/invoices/:id', user });

/** 022 US2 + US4 (contracts/ui.md *Invoice*): the draft editor, the coverage split, issue and cancel. */
describe('<Invoice>', () => {
  it('keeps the reception consultation invoice visible alongside the service bill', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ consultation_invoice: {
      id: 'check-in', invoice_number: 'INV-CONSULT', status: 'paid', total: '230.00', patient_paid: '230.00', patient_balance: '0.00',
    } }));
    renderInvoice();
    expect(await screen.findByText(/consultation fee is on a separate reception invoice/i)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'INV-CONSULT' })).toHaveAttribute('href', '/billing/invoices/check-in');
    expect(screen.getByText(/Consultation payment recorded:/)).toBeInTheDocument();
  });
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice());
    vi.mocked(invoicesApi.issue).mockReset();
    vi.mocked(invoicesApi.cancel).mockReset();
    vi.mocked(invoicesApi.refresh).mockReset();
    vi.mocked(invoicesApi.update).mockReset();
    vi.mocked(invoicesApi.addItem).mockReset();
    vi.mocked(invoicesApi.updateItem).mockReset();
    vi.mocked(invoicesApi.deleteItem).mockReset();
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
  });

  it('shows the draft: heading, status, coverage banner, lines with both shares and the totals per share', async () => {
    renderInvoice();
    expect(await screen.findByRole('heading', { name: 'Invoice Draft' })).toBeInTheDocument();
    expect(screen.getByText('Draft', { selector: 'span' })).toBeInTheDocument();
    expect(screen.getByTestId('coverage-banner')).toHaveTextContent('Insurance: Bupa. The patient pays 20 %, the insurer the rest.');
    const header = screen.getAllByRole('columnheader').map((h) => h.textContent);
    expect(header).toEqual(expect.arrayContaining(['Patient share', 'Insurer share']));
    const row = within(screen.getAllByRole('row')[1]);
    expect(row.getByText('Crown')).toBeInTheDocument();
    expect(row.getByText(/20\.00/)).toBeInTheDocument();
    expect(row.getByText(/80\.00/)).toBeInTheDocument();
    expect(screen.getByText('Patient total').parentElement).toHaveTextContent(/23\.00/);
    expect(screen.getByText('Insurer total').parentElement).toHaveTextContent(/92\.00/);
    expect(screen.getByRole('link', { name: 'Sara Ali' })).toHaveAttribute('href', '/patients/p1');
    expect(screen.getByRole('link', { name: 'ENC-00001' })).toHaveAttribute('href', '/encounters/e1');
  });

  it('a cash invoice has no insurer column; an expired card and a missing nationality are warned about', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(
      invoice({ file_type: 'insurance', coverage_expired: true, insurer_total: '0.00', insurer_balance: '0.00', warnings: ['billing.card_expired', 'billing.no_nationality'] })
    );
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    expect(screen.queryByRole('columnheader', { name: 'Insurer share' })).toBeNull();
    expect(screen.getByText('The insurance card is expired; the visit is billed as cash.')).toBeInTheDocument();
    expect(screen.getByText('The patient has no nationality recorded, so VAT is charged.')).toBeInTheDocument();
    expect(screen.getByTestId('coverage-banner')).toHaveTextContent('expired on the visit day');
  });

  it('shows a line tooth in the reader notation — stored 14 is FDI 26 (audit 2026-10-25 CLN-02)', async () => {
    renderInvoice({ ...accountant, preferences: { tooth_label_mode: 'fdi' } } as typeof accountant);
    expect(await screen.findByRole('cell', { name: '26' })).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: '14' })).toBeNull();
  });

  it('notes the citizen exemption', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ file_type: 'cash', insurance_company: null, vat_exempt_reason: 'citizen', tax_amount: '0.00' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    expect(screen.getByTestId('coverage-banner')).toHaveTextContent('Citizen: no VAT is charged.');
  });

  it('Issue is one click with no confirmation, then the invoice is read again', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockResolvedValue(invoice({ status: 'issued', invoice_number: 'INV-2026-00001' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ status: 'issued', invoice_number: 'INV-2026-00001' }));
    await user.click(screen.getByRole('button', { name: 'Issue' }));
    await waitFor(() => expect(invoicesApi.issue).toHaveBeenCalledWith('inv1'));
    expect(await screen.findByRole('heading', { name: 'Invoice INV-2026-00001' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Issue' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Add line' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Refresh' })).toBeNull();
    // Audit FIN-14 (D2): an issued invoice is corrected with a credit note, never cancelled.
    expect(screen.queryByRole('button', { name: 'Cancel invoice' })).toBeNull();
  });

  it('shows the server message when issue is refused', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.issue).mockRejectedValue(makeApiError(409, 'The invoice cannot change to that status from its current one'));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Issue' }));
    expect(await screen.findByText('The invoice cannot change to that status from its current one')).toBeInTheDocument();
  });

  it('Refresh re-reads the draft', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.refresh).mockResolvedValue(invoice());
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(invoicesApi.refresh).toHaveBeenCalledWith('inv1'));
  });

  it('cancels with a reason (required), then shows the invoice as cancelled', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.cancel).mockRejectedValueOnce(makeApiError(422, 'Invalid', { reason: 'Reason is required' })).mockResolvedValueOnce(invoice({ status: 'cancelled' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Cancel invoice' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Cancel invoice' }));
    await user.click(dialog.getByRole('button', { name: 'Cancel invoice' }));
    expect(await dialog.findByText('Reason is required')).toBeInTheDocument();
    await user.type(dialog.getByLabelText(/Reason for cancelling/), 'Entered twice');
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ status: 'cancelled', cancellation_reason: 'Entered twice' }));
    await user.click(dialog.getByRole('button', { name: 'Cancel invoice' }));
    await waitFor(() => expect(invoicesApi.cancel).toHaveBeenLastCalledWith('inv1', 'Entered twice'));
    expect(await screen.findByText('This invoice was cancelled. Reason: Entered twice')).toBeInTheDocument();
  });

  it('names the reason of a draft the system cancelled (MVP v1.17 §12 rule 27: nothing to bill) in the interface language', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ status: 'cancelled', cancellation_reason: 'invoice.nothing_to_bill' }));
    renderInvoice();
    expect(await screen.findByText('This invoice was cancelled. Reason: Nothing to bill: the visit was completed again with nothing to charge')).toBeInTheDocument();
  });

  it('adds a line from the price list: the service fills the description, price and kind', async () => {
    const user = userEvent.setup();
    vi.mocked(servicesApi.list).mockResolvedValue({
      items: [{ id: 's1', name: 'Scaling', name_ar: 'تنظيف', duration: 30, default_price: '60.00', status: 'active', dental_kind: null, line_kind: 'procedure', vat_exempt: true }],
    });
    vi.mocked(invoicesApi.addItem).mockResolvedValue(line({ id: 'l2' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Add line' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Add line' }));
    await waitFor(() => expect(servicesApi.list).toHaveBeenCalled());
    await user.selectOptions(await dialog.findByLabelText('From the price list'), 's1');
    expect(dialog.getByLabelText(/^Description/)).toHaveValue('Scaling');
    expect(dialog.getByLabelText('Unit price')).toHaveValue(60);
    await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(invoicesApi.addItem).toHaveBeenCalledWith('inv1', expect.objectContaining({ description: 'Scaling', service_id: 's1', unit_price: '60.00', quantity: 1 })));
    // 061 (owner decision 2026-10-31): a service line's tax follows its service — the flag is not sent, and the toggle is gone.
    expect(vi.mocked(invoicesApi.addItem).mock.calls[0][1]).not.toHaveProperty('vat_exempt');
    expect(dialog.queryByLabelText('VAT-exempt line')).toBeNull();
  });

  it('edits and removes a line of a draft', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.updateItem).mockResolvedValue(line({ quantity: 2 }));
    vi.mocked(invoicesApi.deleteItem).mockResolvedValue({ id: 'l1' });
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit line' }));
    await user.clear(dialog.getByLabelText('Qty'));
    await user.type(dialog.getByLabelText('Qty'), '2');
    await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() => expect(invoicesApi.updateItem).toHaveBeenCalledWith('l1', expect.objectContaining({ quantity: 2, description: 'Crown' })));

    await user.click(screen.getByRole('button', { name: 'Remove line Crown' }));
    await waitFor(() => expect(invoicesApi.deleteItem).toHaveBeenCalledWith('l1'));
  });

  it('shows a discount refused by the server on the line dialog', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.updateItem).mockRejectedValue(makeApiError(422, 'The discount is more than the line amount', { discount: 'The discount is more than the line amount' }));
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit line' }));
    await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
    expect((await dialog.findAllByText('The discount is more than the line amount')).length).toBeGreaterThan(0);
  });

  it('saves the invoice discount, due date and notes', async () => {
    const user = userEvent.setup();
    vi.mocked(invoicesApi.update).mockResolvedValue(invoice());
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit details' }));
    await user.click(dialog.getByRole('radio', { name: 'Percent' }));
    await user.clear(dialog.getByLabelText('Discount'));
    await user.type(dialog.getByLabelText('Discount'), '10');
    await user.type(dialog.getByLabelText('Notes'), 'Friend of the clinic');
    await user.click(dialog.getByRole('button', { name: 'Save Changes' }));
    await waitFor(() =>
      expect(invoicesApi.update).toHaveBeenCalledWith('inv1', { due_date: null, notes: 'Friend of the clinic', discount_type: 'percentage', discount_amount: '10', expected_updated_at: '2026-10-04T08:00:00.000Z' })
    );
  });

  it('037: without Invoices Discount the details and the line dialog offer no discount', async () => {
    const user = userEvent.setup();
    renderInvoice(frontDesk as typeof adminUser);
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    await user.click(screen.getByRole('button', { name: 'Edit details' }));
    const details = within(screen.getByRole('dialog', { name: 'Edit details' }));
    expect(details.queryByLabelText('Discount')).toBeNull();
    expect(details.getByLabelText('Notes')).toBeInTheDocument();
    await user.click(details.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    expect(within(screen.getByRole('dialog', { name: 'Edit line' })).queryByLabelText(/Discount/)).toBeNull();
  });

  it('without Invoices Create the page is read-only: no Issue, Add line, Refresh, Cancel or line actions', async () => {
    renderInvoice(reader);
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    for (const name of ['Issue', 'Add line', 'Refresh', 'Cancel invoice', 'Edit details', 'Edit']) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: /Remove line/ })).toBeNull();
  });

  // Owner decision 2026-10-07: the front desk (Invoices Create, no Update) prepares and issues the draft; cancel stays with Update.
  it('the front desk edits, refreshes and issues a draft with Invoices Create, but cannot cancel it', async () => {
    const desk = { ...reader, permissions: [...reader.permissions, 'invoices:create'], scopes: { ...reader.scopes, 'invoices:create': 'all' } };
    renderInvoice(desk);
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    for (const name of ['Issue', 'Add line', 'Refresh', 'Edit details', 'Edit', 'Remove line Crown']) {
      expect(screen.getByRole('button', { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole('button', { name: 'Cancel invoice' })).toBeNull();
  });

  it('the empty lines row spans exactly the columns shown', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ file_type: 'cash', insurance_company: null, insurer_total: '0.00', insurer_balance: '0.00', items: [] }));
    const first = renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    const cellOf = () => screen.getByText('No lines yet').closest('td') as HTMLTableCellElement;
    const linesTable = () => screen.getByText('No lines yet').closest('table') as HTMLTableElement;
    expect(cellOf().colSpan).toBe(within(linesTable()).getAllByRole('columnheader').length);
    first.unmount();

    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ items: [] }));
    renderInvoice(reader);
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    expect(cellOf().colSpan).toBe(within(linesTable()).getAllByRole('columnheader').length);
  });

  it('links a plan invoice to its treatment plan', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ encounter_id: null, encounter: null, treatment_plan_id: 'tp1' }));
    const planner = { ...accountant, permissions: [...accountant.permissions, 'treatment_plans:read'], scopes: { ...accountant.scopes, 'treatment_plans:read': 'all' } };
    renderInvoice(planner);
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    expect(screen.getByRole('link', { name: 'Open the plan' })).toHaveAttribute('href', '/treatment-plans/tp1');
  });

  it('names the consultation line in the interface language from the visit category (the stored text is the fallback)', async () => {
    const consultation = line({ id: 'l0', line_kind: 'consultation', service_id: null, description: 'Follow-up consultation', tooth_number: null });
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ encounter: { id: 'e1', encounter_number: 'ENC-00001', encounter_date: '2026-10-04', visit_category: 'follow_up' }, items: [consultation, line()] }));
    await switchLanguage('ar');
    const first = renderInvoice();
    await screen.findByRole('heading', { level: 1, name: /فاتورة/ });
    expect(screen.getByText('استشارة متابعة')).toBeInTheDocument();
    expect(screen.queryByText('Follow-up consultation')).toBeNull();
    first.unmount();

    // A plain line keeps its stored text; a consultation line without a visit category keeps it too.
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ encounter: null, items: [consultation] }));
    renderInvoice();
    await screen.findByRole('heading', { level: 1, name: /فاتورة/ });
    expect(screen.getByText('Follow-up consultation')).toBeInTheDocument();
  });

  it('lists the payments and credit notes of an issued invoice', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(
      invoice({
        status: 'partially_paid', invoice_number: 'INV-2026-00007',
        payments: [{ id: 'pay1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '50.00', balance_after: '65.00', payment_method: 'cash', payment_date: '2026-10-05', reference_number: null, notes: null, refund_reason: null, status: 'completed', refunded: '0.00' }],
        credit_notes: [{ id: 'cn1', credit_number: 'CN-2026-00001', reason: 'Dropped crown', procedure_id: null, patient_amount: '10.00', insurer_amount: '0.00', patient_tax: '1.50', insurer_tax: '0.00' }],
      })
    );
    renderInvoice();
    await screen.findByRole('heading', { name: 'Invoice INV-2026-00007' });
    expect(screen.getByText('PAY-00001')).toBeInTheDocument();
    expect(screen.getByText('CN-2026-00001')).toBeInTheDocument();
  });

  it('shows an error with a way back when the invoice cannot be read', async () => {
    vi.mocked(invoicesApi.get).mockRejectedValue(makeApiError(404, 'Invoice not found'));
    renderInvoice();
    expect(await screen.findByText('Invoice not found')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Back to invoices' })).toBeInTheDocument();
  });

  it('renders in Arabic with the Arabic names', async () => {
    await switchLanguage('ar');
    renderInvoice();
    expect(await screen.findByRole('heading', { level: 1, name: /فاتورة/ })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'سارة علي' })).toBeInTheDocument();
    expect(screen.getByTestId('coverage-banner')).toHaveTextContent('بوبا');
  });

  // 022 US3: Record payment and the print menus.
  describe('payments and printing', () => {
    const cashier = { ...accountant, permissions: [...accountant.permissions, 'payments:read', 'payments:create'], scopes: { ...accountant.scopes, 'payments:read': 'all', 'payments:create': 'all' } };
    const issued = (over: Partial<invoicesApi.Invoice> = {}) => invoice({ status: 'issued', invoice_number: 'INV-2026-00007', patient_balance: '115.00', ...over });

    it('Record payment opens the dialog pre-filled with the balance; Save records it and the invoice is read again on close', async () => {
      const user = userEvent.setup();
      vi.mocked(invoicesApi.get).mockResolvedValue(issued());
      vi.mocked(paymentsApi.create).mockResolvedValue({ id: 'pay1', payment_number: 'PAY-00001', amount: '115.00', payment_method: 'cash', invoice: { id: 'inv1', status: 'paid', patient_balance: '0.00' } } as never);
      renderInvoice(cashier as typeof adminUser);
      await user.click(await screen.findByRole('button', { name: 'Record payment' }));
      expect(await screen.findByLabelText(/Amount/)).toHaveValue(115);
      await user.click(screen.getByRole('button', { name: 'Save payment' }));
      await waitFor(() => expect(paymentsApi.create).toHaveBeenCalledWith('inv1', expect.objectContaining({ amount: '115.00', payment_method: 'cash' }), expect.any(String)));
      const reads = vi.mocked(invoicesApi.get).mock.calls.length;
      // #536: the payment's own notice carries an icon-only Close and is portalled into the open dialog, so the last Close on the
      // page is no longer the dialog's. Close the dialog by its footer button (the only Close that carries the word), because the
      // invoice is read again only once the dialog has actually closed.
      const dialog = (await screen.findAllByRole('dialog')).at(-1) as HTMLElement;
      await user.click(within(dialog).getAllByRole('button', { name: 'Close' }).find((button) => button.textContent?.trim() === 'Close') as HTMLElement);
      await waitFor(() => expect(vi.mocked(invoicesApi.get).mock.calls.length).toBeGreaterThan(reads));
    });

    it('is not offered on a draft, a paid invoice, or without Payments Create', async () => {
      vi.mocked(invoicesApi.get).mockResolvedValue(invoice());
      const first = renderInvoice(cashier as typeof adminUser);
      await screen.findByRole('heading', { name: 'Invoice Draft' });
      expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
      first.unmount();

      vi.mocked(invoicesApi.get).mockResolvedValue(issued({ status: 'paid', patient_balance: '0.00' }));
      const second = renderInvoice(cashier as typeof adminUser);
      await screen.findByRole('heading', { name: 'Invoice INV-2026-00007' });
      expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
      second.unmount();

      vi.mocked(invoicesApi.get).mockResolvedValue(issued());
      renderInvoice(accountant as typeof adminUser);
      await screen.findByRole('heading', { name: 'Invoice INV-2026-00007' });
      expect(screen.queryByRole('button', { name: 'Record payment' })).toBeNull();
    });

    it('offers Print invoice on an issued invoice only, and a receipt on each payment row', async () => {
      vi.mocked(invoicesApi.get).mockResolvedValue(invoice());
      const first = renderInvoice(cashier as typeof adminUser);
      await screen.findByRole('heading', { name: 'Invoice Draft' });
      expect(screen.queryByRole('button', { name: 'Print invoice' })).toBeNull();
      first.unmount();

      vi.mocked(invoicesApi.get).mockResolvedValue(
        issued({
          status: 'partially_paid',
          payments: [{ id: 'pay1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '15.00', balance_after: '0.00', payment_method: 'cash', payment_date: '2026-10-05', reference_number: null, notes: null, refund_reason: null, status: 'completed', refunded: '0.00' }],
        })
      );
      renderInvoice(cashier as typeof adminUser);
      await screen.findByRole('heading', { name: 'Invoice INV-2026-00007' });
      expect(screen.getByRole('button', { name: 'Print invoice' })).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Receipt' })).toBeInTheDocument();
    });
  });
});

/**
 * 052 (MVP v1.50 §12 rules 16, 35; §21 Billing 31): the route of a draft — the desk switches it between the patient's coverage and
 * cash (Invoices Create; the server takes the snapshot again) — a cash bill says the insurance on file is not used, and every payment
 * names who received it.
 */
describe('<Invoice> — 052: bill as, received by', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice({ bill_as: 'coverage' }));
    vi.mocked(invoicesApi.update).mockReset().mockResolvedValue(invoice({ bill_as: 'cash', file_type: 'cash', insurance_company: null, insurer_total: '0.00' }));
    vi.mocked(servicesApi.list).mockReset().mockResolvedValue({ items: [] });
  });

  it('the front desk switches a draft to cash in one click; the server re-snapshots it', async () => {
    const user = userEvent.setup();
    renderInvoice(frontDesk);
    await screen.findByRole('heading', { name: 'Invoice Draft' });
    const route = within(screen.getByTestId('bill-as'));
    expect(route.getByRole('radio', { name: "Patient's coverage" })).toBeChecked();
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ bill_as: 'cash', file_type: 'cash', insurance_company: null, insurer_total: '0.00' }));
    await user.click(route.getByRole('radio', { name: 'Cash' }));
    await waitFor(() => expect(invoicesApi.update).toHaveBeenCalledWith('inv1', { bill_as: 'cash', expected_updated_at: '2026-10-04T08:00:00.000Z' }));
    expect(await screen.findByText('Billing route changed')).toBeInTheDocument();
    expect(screen.getByTestId('coverage-banner')).toHaveTextContent('Billed as cash — the insurance on file is not used');
  });

  it('an issued invoice or a reader without Invoices Create offers no switch', async () => {
    vi.mocked(invoicesApi.get).mockResolvedValue(invoice({ status: 'issued', invoice_number: 'INV-2026-00009', bill_as: 'cash', file_type: 'cash' }));
    renderInvoice(frontDesk);
    await screen.findByRole('heading', { name: 'Invoice INV-2026-00009' });
    expect(screen.queryByTestId('bill-as')).toBeNull();
    expect(screen.getByTestId('coverage-banner')).toHaveTextContent('Billed as cash');
  });

  it('names who received each payment', async () => {
    const cashier = { ...accountant, permissions: [...accountant.permissions, 'payments:read'], scopes: { ...accountant.scopes, 'payments:read': 'all' } };
    vi.mocked(invoicesApi.get).mockResolvedValue(
      invoice({
        status: 'partially_paid', invoice_number: 'INV-2026-00010',
        payments: [{
          id: 'pay1', payment_number: 'PAY-00001', kind: 'payment', refund_of_payment_id: null, amount: '15.00', balance_after: '0.00', payment_method: 'cash', payment_date: '2026-10-05', reference_number: null, notes: null,
          refund_reason: null, status: 'completed', refunded: '0.00', received_by_user: { id: 'u3', name: 'Mona Desk', name_ar: 'منى', employee_number: 'R-7' },
        }],
      })
    );
    renderInvoice(cashier as typeof adminUser);
    await screen.findByRole('heading', { name: 'Invoice INV-2026-00010' });
    expect(screen.getByRole('columnheader', { name: 'Received by' })).toBeInTheDocument();
    expect(screen.getByTestId('received-by')).toHaveTextContent('Mona Desk · R-7');
  });
});
