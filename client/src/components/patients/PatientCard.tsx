import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type * as patientsApi from '../../api/patients';
import { ageParts, localToday } from '../../utils/date';
import { countryName } from '../../utils/countries';
import { Card, DetailRow } from '../ui';
import { ImageAvatar } from '../ImageAvatar';

const fullName = (parts: (string | null | undefined)[]) => parts.filter(Boolean).join(' ');

export interface PatientCardProps {
  patient: patientsApi.Patient;
  /** The actions the user may take (open file, start or open the visit, edit). */
  actions?: ReactNode;
}

/**
 * 021 US18 (FR-114; MVP v1.16 §8 rule 19): who the patient is — photo (initials when none), name in English and Arabic,
 * file number, nationality, national ID, gender, age with the date of birth, and mobile. The debt takes its place here
 * once billing (022) exists; nothing of billing is shown before.
 */
export function PatientCard({ patient, actions }: PatientCardProps) {
  const { t, i18n } = useTranslation();
  const arabic = i18n.language.startsWith('ar');
  const name = fullName([patient.first_name, patient.middle_name, patient.last_name]);
  const nameAr = fullName([patient.first_name_ar, patient.middle_name_ar, patient.last_name_ar]);
  const birth = patient.date_of_birth?.slice(0, 10) ?? null;
  const age = birth ? ageParts(birth, localToday()) : null;
  const born = birth ? new Date(`${birth}T00:00:00`).toLocaleDateString(arabic ? 'ar-SA' : 'en-GB') : null;
  const none = <span className="text-text-faint">—</span>;
  const title = t('previsit.patient_card');

  return (
    <Card title={title} aria-label={title} className="min-w-0">
      <div className="mb-ds-4 flex items-center gap-ds-3">
        <ImageAvatar size="lg" name={arabic && nameAr ? nameAr : name} src={patient.photo_url} />
        <div className="min-w-0">
          <p className="truncate text-lg font-semibold text-text">{name}</p>
          {nameAr && (
            <p className="truncate text-md text-text-secondary" dir="rtl" lang="ar">
              {nameAr}
            </p>
          )}
        </div>
      </div>
      <dl className="grid gap-ds-3 sm:grid-cols-2">
        <DetailRow label={t('previsit.file_number')} value={<span dir="ltr" className="tabular-nums">{patient.patient_number}</span>} />
        <DetailRow label={t('previsit.nationality')} value={patient.nationality ? countryName(patient.nationality, arabic) : none} />
        <DetailRow label={t('previsit.national_id')} value={patient.national_id ? <span dir="ltr" className="tabular-nums">{patient.national_id}</span> : none} />
        <DetailRow label={t('previsit.gender')} value={patient.gender ? t(`add_patient.${patient.gender}`) : none} />
        <DetailRow
          label={t('previsit.age')}
          value={age && born ? t('previsit.age_value', { age: t('patient_profile.age_years', { count: age.years }), date: born }) : none}
        />
        <DetailRow label={t('previsit.mobile')} value={<span dir="ltr" className="tabular-nums">{patient.phone}</span>} />
        {/* FR-114: the debt takes its place here once billing (022) exists. */}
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
