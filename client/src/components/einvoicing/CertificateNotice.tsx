import { useTranslation } from 'react-i18next';
import { Alert } from '../ui';
import type { EInvoiceStatus } from '../../api/einvoicing';

/**
 * 063 (spec FR-023): the certificate's state in words - expiring within the notice window (30 / 7 days), expired, and the Owner's emergency switch.
 * Shown on the e-invoicing page and on the billing screens, so nobody finds out at the payment desk.
 */
export function certificateWarning(status: Pick<EInvoiceStatus, 'certificate' | 'unit'> | null): 'expired' | 'expiring' | null {
  if (!status?.unit || status.unit.status !== 'onboarded') return null;
  const { days_left: days, expired, notice_days: notice } = status.certificate;
  if (expired) return 'expired';
  return days !== null && days <= Math.max(...notice) ? 'expiring' : null;
}

export default function CertificateNotice({ status, emergency = false }: { status: EInvoiceStatus; emergency?: boolean }) {
  const { t } = useTranslation();
  const warning = certificateWarning(status);
  return (
    <div className="flex flex-col gap-ds-3">
      {emergency && status.settings?.emergency_phase1 && <Alert variant="warning">{t('einvoicing.emergency_on')}</Alert>}
      {warning === 'expired' && <Alert variant="error">{t('einvoicing.certificate_expired')}</Alert>}
      {warning === 'expiring' && <Alert variant="warning">{t('einvoicing.certificate_expiring', { days: status.certificate.days_left ?? 0 })}</Alert>}
    </div>
  );
}
