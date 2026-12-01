import { useTranslation } from 'react-i18next';
import { Wallet } from 'lucide-react';
import type { AppointmentType, VisitCategory } from '../../api/appointments';
import type { Coverage } from '../../api/coverage';
import { Button, Card, DetailRow, Skeleton } from '../ui';
import { VisitCategoryBadge } from '../encounters/VisitCategoryBadge';
import { providerVisitCategory } from '../encounters/visitCategory';
import { STATUS_TEXT, companyName, formatDay } from './coverage';

export interface VisitFileBoxProps {
  providerView?: boolean;
  /** The appointment's type, category and follow-up count — when the panel was opened from an appointment. */
  visit?: {
    type: AppointmentType;
    category: VisitCategory | null;
    checkedIn: boolean;
    followUpsSince: number;
    /** The follow-up date the doctor set on the last visit (`undefined` while it loads). */
    lastFollowUpDate?: string | null;
  } | null;
  /** The current coverage; `null` = cash; `undefined` while it loads. */
  coverage: Coverage | null | undefined;
  /** Opens the full coverage record and its history (the coverage dialog). */
  onInsuranceDetails?: () => void;
}

/**
 * 021 US18 (FR-117; MVP v1.16 §8 rule 19): how the visit will go and be billed — visit type and category (US20), the file
 * type with, for insurance, the company, class, policy, card expiry (red once expired, US19), co-pay and medication
 * co-pay, the follow-ups since the last consultation and the follow-up date, and *Insurance details*.
 */
export function VisitFileBox({ visit, coverage, onInsuranceDetails, providerView = false }: VisitFileBoxProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  const none = <span className="text-text-faint">—</span>;
  const text = (value: string | null | undefined) => (value ? value : none);
  const pct = (value: number | null | undefined) => (value == null ? none : <span className="tabular-nums">{`${value}%`}</span>);
  const title = t('previsit.file_box');
  const category = providerView ? providerVisitCategory(visit?.category) : visit?.category;
  const pending = visit?.category === 'pending_classification';
  const categoryHint = pending
    ? (visit?.checkedIn ? 'previsit.classification_required' : 'previsit.classification_expected')
    : visit?.checkedIn ? null : 'previsit.category_preview';

  return (
    <Card
      title={title}
      aria-label={title}
      className="min-w-0"
      actions={
        onInsuranceDetails && (
          <Button variant="secondary" size="sm" onClick={onInsuranceDetails}>
            <Wallet className="h-4 w-4" aria-hidden="true" />
            {t('previsit.insurance_details')}
          </Button>
        )
      }
    >
      <dl className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
        {visit && (
          <>
            {!providerView && <DetailRow label={t('previsit.visit_type')} value={t(`appointments.types.${visit.type}`)} />}
            <DetailRow
              label={t(providerView ? 'waiting.columns.visit' : 'previsit.visit_category')}
              value={visit.category ? (
                <>
                  {category && <VisitCategoryBadge category={category} providerView={providerView} />}
                  {categoryHint && (
                    <div className="mt-1 text-sm text-text-secondary">
                      {t(categoryHint)}
                    </div>
                  )}
                </>
              ) : none}
            />
          </>
        )}
        {coverage === undefined ? (
          <div className="sm:col-span-2">
            <span className="sr-only">{t('common.loading')}</span>
            <Skeleton />
          </div>
        ) : (
          <>
            <DetailRow label={t('coverage.fields.file_type')} value={t(`coverage.file_type.${coverage?.file_type ?? 'cash'}`)} />
            {coverage?.file_type === 'discount' && <DetailRow label={t('coverage.fields.discount_pct')} value={pct(coverage.discount_pct)} />}
            {coverage?.file_type === 'insurance' && (
              <>
                <DetailRow label={t('coverage.fields.insurance_company_id')} value={text(companyName(coverage.insurance_company, arabic))} />
                <DetailRow label={t('coverage.fields.insurance_class')} value={text(coverage.insurance_class)} />
                <DetailRow label={t('coverage.fields.policy_number')} value={coverage.policy_number ? <span dir="ltr">{coverage.policy_number}</span> : none} />
                <DetailRow label={t('coverage.fields.policy_name')} value={text(coverage.policy_name)} />
                <DetailRow
                  label={t('coverage.fields.card_expiry')}
                  value={
                    coverage.card_expiry ? (
                      <span className={STATUS_TEXT[coverage.status]} data-status={coverage.status}>
                        {formatDay(coverage.card_expiry, arabic)}
                        {coverage.status !== 'valid' && <span className="font-semibold"> · {t(`coverage.status.${coverage.status}`)}</span>}
                      </span>
                    ) : (
                      none
                    )
                  }
                />
                <DetailRow label={t('coverage.fields.copay_pct')} value={pct(coverage.copay_pct)} />
                <DetailRow label={t('coverage.fields.medication_copay_pct')} value={pct(coverage.medication_copay_pct)} />
              </>
            )}
          </>
        )}
        {visit && (
          <>
            <DetailRow label={t('previsit.follow_ups_since')} value={<span className="tabular-nums">{visit.followUpsSince}</span>} />
            <DetailRow label={t('previsit.last_follow_up')} value={visit.lastFollowUpDate ? formatDay(visit.lastFollowUpDate, arabic) : none} />
          </>
        )}
      </dl>
    </Card>
  );
}

export default VisitFileBox;
