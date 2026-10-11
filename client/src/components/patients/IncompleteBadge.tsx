import { useTranslation } from 'react-i18next';
import { Badge } from '../ui';

export interface IncompleteBadgeProps {
  /** `details_incomplete` from the API when the caller already has it; else derived from the two fields. */
  patient: { details_incomplete?: boolean; date_of_birth?: string | null; gender?: string | null };
  className?: string;
}

/**
 * 026 US5 (D21, FR-048a, contracts/ui.md *Incomplete patients*): a warning `Badge` shown wherever a patient appears
 * — the hub header, strips, cards, the picker, the patients list and the booking/visit dialogs — with a tooltip
 * naming the missing field(s) when the caller has them (the Today board's card only carries the flag).
 */
export const IncompleteBadge = ({ patient, className }: IncompleteBadgeProps) => {
  const { t } = useTranslation();
  const incomplete = patient.details_incomplete ?? (!patient.date_of_birth || !patient.gender);
  if (!incomplete) return null;

  const hasFields = 'date_of_birth' in patient || 'gender' in patient;
  const missing = hasFields
    ? [!patient.date_of_birth && t('add_patient.dob'), !patient.gender && t('add_patient.gender')].filter(Boolean).join(', ')
    : '';

  return (
    <Badge variant="warning" className={className} title={missing || t('patients.incomplete')}>
      {t('patients.incomplete')}
    </Badge>
  );
};
