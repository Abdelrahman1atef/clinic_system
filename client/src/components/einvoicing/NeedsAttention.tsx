import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { Alert } from '../ui';
import type { EInvoiceStatus } from '../../api/einvoicing';

/**
 * 063 T045 (spec FR-029, FR-032): the drafts the desk could not issue today - a VAT-exempt service line (named: only the citizen exemption is built) and a citizen whose
 * file has no citizen national ID - so the Owner or Accountant fixes them before a patient is waiting at the payment. Nothing is shown when there is nothing to fix.
 */
export default function NeedsAttention({ attention }: { attention: EInvoiceStatus['attention'] | undefined }) {
  const { t } = useTranslation();
  if (!attention || (attention.exempt_lines.length === 0 && attention.missing_buyer_ids.length === 0)) return null;
  const link = 'text-primary underline-offset-2 hover:underline';
  return (
    <Alert variant="warning">
      <p className="mb-ds-1 font-semibold">{t('einvoicing.attention.title')}</p>
      <ul className="list-disc space-y-ds-1 ps-ds-5 text-sm" data-testid="einvoice-attention">
        {attention.exempt_lines.map((row) => (
          <li key={`e-${row.invoice_id}`}>
            {t('einvoicing.attention.exempt_line', { services: row.services.join(', ') })}{' '}
            <Link to={`/billing/invoices/${row.invoice_id}`} className={link}>
              {t('einvoicing.attention.open_invoice')}
            </Link>
          </li>
        ))}
        {attention.missing_buyer_ids.map((row) => (
          <li key={`b-${row.invoice_id}`}>
            {t('einvoicing.attention.buyer_id', { name: row.name, number: row.patient_number })}{' '}
            <Link to={`/patients/${row.patient_id}/edit`} className={link}>
              {t('einvoicing.attention.fix_patient')}
            </Link>
          </li>
        ))}
      </ul>
    </Alert>
  );
}
