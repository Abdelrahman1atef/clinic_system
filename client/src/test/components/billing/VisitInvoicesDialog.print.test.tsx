import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import VisitInvoicesDialog from '../../../components/billing/VisitInvoicesDialog';
import * as invoicesApi from '../../../api/invoices';
import * as paymentsApi from '../../../api/payments';
import * as reportEventsApi from '../../../api/report-events';
import { renderPage } from '../../render';
import { switchLanguage, t } from '../../setup';
import { adminUser } from '../../mocks/api';

vi.mock('../../../api/invoices');
vi.mock('../../../api/payments');
vi.mock('../../../api/report-events');
vi.mock('../../../api/organizations', () => ({ fetchLogo: vi.fn().mockRejectedValue(new Error('no logo')) }));
vi.mock('../../../components/billing/invoicePdf', () => ({ buildInvoicePdfBlob: vi.fn().mockResolvedValue(new Blob()) }));
vi.mock('../../../components/billing/ticketPdf', () => ({ buildPaymentTicketBlob: vi.fn().mockResolvedValue(new Blob()) }));

/** A reader who may see the invoice and print its ticket - the grants the panel's two buttons are drawn on. */
const receptionist = { ...adminUser, permissions: [...adminUser.permissions, 'invoices:read', 'payments:read'] };
receptionist.scopes = Object.fromEntries(receptionist.permissions.map((p) => [p, 'all']));

const invoice = {
  id: 'inv1', invoice_number: 'INV-2026-00001', status: 'paid', patient_balance: '0.00', currency: 'SAR',
  patient: { id: 'p1', name: 'Sara Ali', name_ar: 'سارة علي', patient_number: 'P-00001' },
} as unknown as invoicesApi.Invoice;

const payment = { id: 'pay1', payment_number: 'PAY-00001', kind: 'payment', amount: '115.00' } as unknown as paymentsApi.PaymentRow;

/** The toast region is the polite live region; its children are the notices on screen. */
const notices = () => {
  const region = screen.getAllByRole('status').find((el) => el.getAttribute('aria-live') === 'polite');
  return region ? Array.from(region.children) : [];
};

/**
 * #1185 (owner 2026-12-31): "طباعة التذكرة بس هنا مش شغالة في الواجهة دي" - the ticket print in the invoices panel did nothing at all. The panel is
 * where the owner reported it, and the case that matters is not that a function was called: it is that a print which cannot reach a printer leaves
 * the person with a sentence saying so.
 */
describe('<VisitInvoicesDialog> - the ticket print (#1185)', () => {
  beforeEach(async () => {
    await switchLanguage('en');
    vi.mocked(invoicesApi.get).mockReset().mockResolvedValue(invoice);
    vi.mocked(paymentsApi.list).mockReset().mockResolvedValue({ items: [payment], total: 1, page: 1, page_size: 1 } as unknown as paymentsApi.PaymentPage);
    vi.mocked(reportEventsApi.recordReportEvent).mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    delete (window as unknown as { shellMenu?: unknown }).shellMenu;
  });

  it('says the document was not printed, and where it is, when the shell could not print it', async () => {
    const user = userEvent.setup();
    // The desktop shell answered honestly: it could not reach a printer, so it opened the document for the person instead.
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print: vi.fn().mockResolvedValue({ printed: false, opened: true, reason: 'no_default_printer' }) };
    renderPage(<VisitInvoicesDialog checkInInvoiceId="inv1" patientId="p1" onClose={vi.fn()} />, { user: receptionist });

    await user.click(await screen.findByRole('button', { name: t('payment.print_ticket') }));

    await waitFor(() => expect(notices()).toHaveLength(1));
    expect(notices()[0]).toHaveTextContent(t('print.not_printed'));
  });

  it('stays quiet when the shell printed it', async () => {
    const user = userEvent.setup();
    const print = vi.fn().mockResolvedValue({ printed: true, opened: false });
    (window as unknown as { shellMenu?: unknown }).shellMenu = { print };
    renderPage(<VisitInvoicesDialog checkInInvoiceId="inv1" patientId="p1" onClose={vi.fn()} />, { user: receptionist });

    await user.click(await screen.findByRole('button', { name: t('payment.print_ticket') }));

    await waitFor(() => expect(print).toHaveBeenCalledTimes(1));
    expect(notices()).toHaveLength(0);
  });
});
