import { useTranslation } from 'react-i18next';
import type { Coverage } from '../../api/coverage';
import { Alert, Badge, DetailRow, Modal, cn } from '../ui';
import { STATUS_TEXT, companyName, formatDay } from '../patients/coverage';

export interface InsurancePolicyModalProps {
  open: boolean;
  onClose: () => void;
  /** The patient's current insurance coverage, as read - this dialog only shows it. */
  coverage: Coverage;
}

/**
 * 064 (MVP v1.63.10 §9 rule 16, ui contract *Policy details*): the recorded insurance policy of the visit's patient, read
 * only - company, class, policy name and number, member number, expiry (red once expired, flagged when expiring), co-pay
 * and medicine co-pay. One click opens it from the visit card and one closes it; it never writes and never says how any
 * invoice was billed (a current coverage is not proof that this visit went through insurance, §12 rule 16).
 */
export function InsurancePolicyModal({ open, onClose, coverage }: InsurancePolicyModalProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  const none = <span className="text-text-faint">—</span>;
  const text = (value: string | null | undefined) => (value ? <span className="break-words">{value}</span> : none);
  const id = (value: string | null | undefined) => (value ? <span dir="ltr" className="break-all">{value}</span> : none);
  const pct = (value: number | null | undefined) => (value == null ? none : <span className="tabular-nums">{`${value}%`}</span>);
  const company = companyName(coverage.insurance_company, arabic);

  return (
    <Modal open={open} onClose={onClose} title={t('previsit.insurance_details')} size="md">
      <div className="flex flex-col gap-ds-4">
        {coverage.status === 'expired' && coverage.card_expiry && <Alert variant="error">{t('coverage.expired_alert', { date: formatDay(coverage.card_expiry, arabic) })}</Alert>}
        {coverage.status === 'expiring' && coverage.card_expiry && <Alert variant="warning">{t('coverage.expiring_alert', { date: formatDay(coverage.card_expiry, arabic) })}</Alert>}
        <dl className="grid grid-cols-1 gap-ds-4 sm:grid-cols-2" data-testid="policy-details">
          <DetailRow
            label={t('coverage.fields.insurance_company_id')}
            value={
              company ? (
                <span className="inline-flex flex-wrap items-center gap-ds-2">
                  <span className="break-words">{company}</span>
                  {coverage.insurance_company && !coverage.insurance_company.is_active && <Badge variant="neutral">{t('coverage.company_deactivated')}</Badge>}
                </span>
              ) : (
                none
              )
            }
          />
          <DetailRow label={t('coverage.fields.insurance_class')} value={text(coverage.insurance_class)} />
          <DetailRow label={t('coverage.fields.policy_name')} value={text(coverage.policy_name)} />
          <DetailRow label={t('coverage.fields.policy_number')} value={id(coverage.policy_number)} />
          <DetailRow label={t('coverage.fields.member_number')} value={id(coverage.member_number)} />
          <DetailRow
            label={t('coverage.fields.card_expiry')}
            value={
              coverage.card_expiry ? (
                <span className="inline-flex flex-wrap items-center gap-ds-2">
                  <span data-testid="policy-expiry" data-status={coverage.status} className={cn('tabular-nums', STATUS_TEXT[coverage.status], coverage.status === 'expired' && 'font-semibold')}>
                    {formatDay(coverage.card_expiry, arabic)}
                  </span>
                  {coverage.status !== 'valid' && <Badge variant={coverage.status === 'expired' ? 'danger' : 'warning'}>{t(`coverage.status.${coverage.status}`)}</Badge>}
                </span>
              ) : (
                none
              )
            }
          />
          <DetailRow label={t('coverage.fields.copay_pct')} value={pct(coverage.copay_pct)} />
          <DetailRow label={t('coverage.fields.medication_copay_pct')} value={pct(coverage.medication_copay_pct)} />
        </dl>
      </div>
    </Modal>
  );
}

export default InsurancePolicyModal;
