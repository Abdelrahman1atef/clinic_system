import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type * as patientsApi from '../../api/patients';
import { ageParts, localToday, dateLocale } from '../../utils/date';
import { countryName } from '../../utils/countries';
import { Alert, Card, DetailRow } from '../ui';
import { useAuth } from '../../context/AuthContext';
import { formatMoney } from '../../utils/money';
import { ImageAvatar } from '../ImageAvatar';
import { SecondName } from '../SecondName';
import { personNames } from '../../utils/names';
import { IncompleteBadge } from './IncompleteBadge';

export interface PatientCardProps {
  patient: patientsApi.Patient;
  /** The actions the user may take (open file, start or open the visit, edit). */
  actions?: ReactNode;
  /** 022 US5: what the patient owes — given only to a reader of invoices; the debt row is absent without it. */
  balance?: patientsApi.Balance | null;
}

/**
 * 021 US18 (FR-114; MVP v1.16 §8 rule 19): who the patient is — photo (048, MVP v1.46 §7 rule 12: the gender figure when
 * none, initials without a gender), name in English and Arabic, file number, nationality, national ID, gender, age with
 * the date of birth, and mobile — and, for a reader of invoices (022 US5, FR-114), the debt.
 */
export function PatientCard({ patient, actions, balance }: PatientCardProps) {
  const { t, i18n } = useTranslation();
  const { user } = useAuth();
  const arabic = i18n.language.startsWith('ar');
  // Smoke walk 1: the reader's language first (the Arabic name in Arabic), the other one under it.
  const names = personNames(patient, i18n.language);
  const birth = patient.date_of_birth?.slice(0, 10) ?? null;
  const age = birth ? ageParts(birth, localToday()) : null;
  const born = birth ? new Date(`${birth}T00:00:00`).toLocaleDateString(dateLocale(i18n.language)) : null;
  const none = <span className="text-text-faint">—</span>;
  const title = t('previsit.patient_card');

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      <div className="mb-ds-4 flex items-center gap-ds-3">
        <ImageAvatar size="lg" name={names.primary} gender={patient.gender} src={patient.photo_url} />
        <div className="min-w-0">
          <p className="flex items-center gap-ds-2 truncate text-lg font-semibold text-text">
            {names.primary}
            <IncompleteBadge patient={patient} />
          </p>
          <SecondName names={names} className="truncate" />
        </div>
      </div>
      {balance && Number(balance.outstanding) > 0 && (
        <Alert variant="warning" className="mb-ds-3">{t('billing.patient_unpaid_invoices')}</Alert>
      )}
      <dl className="grid grid-cols-1 gap-ds-3 sm:grid-cols-2">
        <DetailRow label={t('previsit.file_number')} value={<span dir="ltr" className="tabular-nums">{patient.patient_number}</span>} />
        <DetailRow label={t('previsit.nationality')} value={patient.nationality ? countryName(patient.nationality, arabic) : none} />
        <DetailRow label={t('previsit.national_id')} value={patient.national_id ? <span dir="ltr" className="tabular-nums">{patient.national_id}</span> : none} />
        <DetailRow label={t('previsit.gender')} value={patient.gender ? t(`add_patient.${patient.gender}`) : none} />
        <DetailRow
          label={t('previsit.age')}
          // 026 (D21, FR-048a): never guessed — *Unknown* without a date of birth, not a plain dash.
          value={age && born ? t('previsit.age_value', { age: t('patient_profile.age_years', { count: age.years }), date: born }) : t('patient_profile.age_unknown')}
        />
        <DetailRow label={t('previsit.mobile')} value={<span dir="ltr" className="tabular-nums">{patient.phone}</span>} />
        {balance && (
          <DetailRow
            label={t('previsit.debt')}
            value={
              <span data-testid="previsit-debt" className={Number(balance.outstanding) > 0 ? 'font-semibold text-danger-text' : undefined}>
                {formatMoney(balance.outstanding, balance.currency ?? user?.organization?.currency ?? 'SAR', i18n.language)}
              </span>
            }
          />
        )}
      </dl>
      {actions && (
        <div className="mt-ds-4 flex flex-wrap gap-ds-2" role="group" aria-label={t('previsit.actions.label')}>
          {actions}
        </div>
      )}
    </Card>
  );
}

export default PatientCard;
