import * as invoicesApi from '../../api/invoices';
import * as paymentsApi from '../../api/payments';

const PAGE_SIZE = 100;

async function allPages<T>(load: (skip: number) => Promise<{ items: T[]; total: number }>): Promise<T[]> {
  const items: T[] = [];
  for (;;) {
    const page = await load(items.length);
    items.push(...page.items);
    if (items.length >= page.total || page.items.length === 0) return items;
  }
}

export async function paidReceiptPayments(encounterId: string | undefined, checkInInvoiceId: string | undefined, receiverId: string | undefined) {
  const invoices = encounterId
    ? await allPages((skip) => invoicesApi.list({ encounter_id: encounterId, status: 'paid', skip, take: PAGE_SIZE }))
    : [];
  const ids = new Set(invoices.map((invoice) => invoice.id));
  if (checkInInvoiceId) ids.add(checkInInvoiceId);
  const pages = await Promise.all([...ids].map((id) => allPages((skip) => paymentsApi.list({
    invoice_id: id, kind: 'payment', received_by: receiverId, skip, take: PAGE_SIZE,
  }))));
  return pages.flat().filter((payment) => payment.invoice_status === 'paid');
}
