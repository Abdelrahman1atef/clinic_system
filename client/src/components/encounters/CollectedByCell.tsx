import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { InvoiceStatus, VisitBillingInvoice } from '../../api/invoices';
import { Badge, Button, Modal, TableCell, type BadgeVariant } from '../ui';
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
  paymentFallback?: ReactNode;
}

/** 075 (MVP §12 rule 35): payment state, authorized collector codes and the invoice link for one service. */
export function CollectedByCell({ invoice, currency, onOpenInvoice, paymentFallback }: CollectedByCellProps) {
  const { t, i18n } = useTranslation();
  const [open, setOpen] = useState(false);
  if (!invoice) return (
    <>
      <TableCell>{paymentFallback ?? t('encounter.collected.not_billed')}</TableCell>
      <TableCell>—</TableCell>
      <TableCell>—</TableCell>
    </>
  );
  const state = COLLECTION_STATE[invoice.status];
  const label = invoice.invoice_number ?? t('invoice.draft');
  const collectors = invoice.collected_by ?? [];
  const first = collectors[0];
  const collectorLabel = first ? [personName(first, i18n.language), first.employee_number].filter(Boolean).join(' · ') : '';
  return (
    <>
      <TableCell><Badge variant={state.tone}>{t(`encounter.collected.state.${state.key}`)}</Badge></TableCell>
      <TableCell data-testid="collected-by">
        {first ? (
          <Button variant="ghost" size="sm" className="h-auto p-0 underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
            <bdi>{collectors.length > 1 ? t('encounter.collected.names_more', { name: collectorLabel, more: collectors.length - 1 }) : collectorLabel}</bdi>
          </Button>
        ) : '—'}
        {open && <Modal open onClose={() => setOpen(false)} title={t('encounter.collected.title', { invoice: label })} size="sm">
          <ul className="space-y-ds-2 text-md text-text">
            {collectors.map((c) => (
              <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-ds-2">
                <span>
                  {personName(c, i18n.language)}
                  {c.employee_number && <span className="text-sm text-text-secondary"> · {t('encounter.collected.employee', { number: c.employee_number })}</span>}
                </span>
                {'amount' in c && (
                  <>
                    <span className="whitespace-nowrap tabular-nums" dir="ltr">{formatMoney(c.amount, currency, i18n.language)}</span>
                    <span className="w-full text-sm text-text-secondary">
                      {t('encounter.collected.detail', {
                        method: t(`payment.method.${c.method}`),
                        date: new Date(c.last_paid_at).toLocaleString(dateLocale(i18n.language), { dateStyle: 'medium', timeStyle: 'short' }),
                      })}
                    </span>
                  </>
                )}
              </li>
            ))}
          </ul>
        </Modal>}
      </TableCell>
      <TableCell className="whitespace-nowrap">
        {onOpenInvoice ? (
          <Button variant="ghost" size="sm" className="h-auto p-0 underline-offset-2 hover:underline" onClick={() => onOpenInvoice(invoice.id)}>
            <span dir="ltr">{label}</span>
          </Button>
        ) : (
          <span dir="ltr">{label}</span>
        )}
      </TableCell>
    </>
  );
}

export default CollectedByCell;
