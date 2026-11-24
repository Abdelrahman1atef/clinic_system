import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { InvoiceStatus, VisitBillingInvoice } from '../../api/invoices';
import { Badge, Button, Modal, type BadgeVariant } from '../ui';
import { formatMoney } from '../../utils/money';
import { dateLocale } from '../../utils/date';
import { personName } from '../billing/status';

/** 052 (MVP v1.50 §12 rule 35): the collection state of an invoice billing a service — what the desk sees at a glance. */
const COLLECTION_STATE: Record<InvoiceStatus, { key: string; tone: BadgeVariant }> = {
  draft: { key: 'draft', tone: 'secondary' },
  issued: { key: 'unpaid', tone: 'warning' },
  overdue: { key: 'unpaid', tone: 'danger' },
  partially_paid: { key: 'part_paid', tone: 'warning' },
  paid: { key: 'paid', tone: 'success' },
  refunded: { key: 'refunded', tone: 'neutral' },
  cancelled: { key: 'refunded', tone: 'neutral' },
};

export interface CollectedByCellProps {
  /** The live invoice billing the row (`null` = on no invoice). */
  invoice: VisitBillingInvoice | null;
  currency: string;
  /** Opens that invoice (Invoices Read). */
  onOpenInvoice?: (invoiceId: string) => void;
}

/**
 * 052 (MVP v1.50 §12 rule 35, *Collected by*; owner decisions D2a–b): one cell of the visit's services list — the invoice that bills
 * the row (its number or *Draft*, and *Draft / To pay / Part paid / Paid*) and, for Payments Read holders, who recorded its patient
 * payments ("Mona +1"); one click lists each of them with the amount (net of refunds) and the method. A doctor gets the state only
 * (`collected_by` is `null`); a row on no invoice reads *Not billed yet*.
 */
export function CollectedByCell({ invoice, currency, onOpenInvoice }: CollectedByCellProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!invoice) return <span className="text-sm text-text-faint">{t('encounter.collected.not_billed')}</span>;
  const state = COLLECTION_STATE[invoice.status];
  const label = invoice.invoice_number ?? t('invoice.draft');
  const collectors = invoice.collected_by ?? [];
  const first = collectors[0];
  return (
    <span className="flex flex-wrap items-center gap-ds-1" data-testid="collected-by">
      {onOpenInvoice ? (
        <Button variant="ghost" size="sm" className="h-auto p-0 underline-offset-2 hover:underline" onClick={() => onOpenInvoice(invoice.id)}>
          <span dir="ltr">{label}</span>
        </Button>
      ) : (
        <span dir="ltr" className="text-sm">{label}</span>
      )}
      <Badge variant={state.tone}>{t(`encounter.collected.state.${state.key}`)}</Badge>
      {first && (
        <Button variant="ghost" size="sm" className="h-auto p-0 underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
          {collectors.length > 1 ? t('encounter.collected.names_more', { name: personName(first, i18n.language), more: collectors.length - 1 }) : personName(first, i18n.language)}
        </Button>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title={t('encounter.collected.title', { invoice: label })} size="sm">
        <ul className="space-y-ds-2 text-md text-text">
          {collectors.map((c) => (
            <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-ds-2">
              <span>
                {personName(c, i18n.language)}
                {c.employee_number && <span className="text-sm text-text-secondary"> · {t('encounter.collected.employee', { number: c.employee_number })}</span>}
              </span>
              <span className="whitespace-nowrap tabular-nums" dir="ltr">{formatMoney(c.amount, currency, i18n.language)}</span>
              <span className="w-full text-sm text-text-secondary">
                {t('encounter.collected.detail', {
                  method: t(`payment.method.${c.method}`),
                  date: new Date(c.last_paid_at).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' }),
                })}
              </span>
            </li>
          ))}
        </ul>
      </Modal>
    </span>
  );
}

export default CollectedByCell;
