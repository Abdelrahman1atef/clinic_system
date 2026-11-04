import { useTranslation } from 'react-i18next';
import { Badge, type BadgeVariant } from '../ui';
import type { EInvoiceMode, InvoiceEInvoice } from '../../api/einvoicing';

const VARIANT: Record<string, BadgeVariant> = { pending: 'warning', reported: 'success', cleared: 'success', rejected: 'danger' };

/** The one state to show for an invoice's documents: rejected first, then waiting, else delivered. */
export const worstStatus = (documents: InvoiceEInvoice['documents']): 'rejected' | 'pending' | 'reported' | 'cleared' | null => {
  if (documents.length === 0) return null;
  for (const state of ['rejected', 'pending', 'reported'] as const) if (documents.some((d) => d.status === state)) return state;
  return 'cleared';
};

/**
 * 063 (spec FR-023): the invoice's e-invoice state at a glance - sent / waiting / refused for a signed document, and a plain label for an invoice issued
 * without one (before e-invoicing, or while the emergency switch was on). Nothing for a clinic that does not use the feature.
 */
export default function EInvoiceChip({ einvoice }: { einvoice: InvoiceEInvoice | null | undefined }) {
  const { t } = useTranslation();
  if (!einvoice) return null;
  const state = worstStatus(einvoice.documents);
  if (state) {
    return (
      <Badge variant={VARIANT[state]} size="lg">
        {t(`einvoicing.invoice_chip.${state}`)}
        {einvoice.documents.some((d) => d.test) ? ` · ${t('einvoicing.test_document')}` : ''}
      </Badge>
    );
  }
  const mode: EInvoiceMode = einvoice.mode;
  return mode === 'phase1' ? <Badge variant="neutral" size="lg">{t('einvoicing.invoice_chip.phase1')}</Badge> : null;
}
