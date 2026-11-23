import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Wallet } from 'lucide-react';
import type { EncounterDetail } from '../../api/encounters';
import { providerName } from '../../api/providers';
import { usePermissions } from '../../hooks/usePermissions';
import { ageParts, localToday } from '../../utils/date';
import { personNames } from '../../utils/names';
import { Badge, Button, Skeleton } from '../ui';
import { ImageAvatar } from '../ImageAvatar';
import { hubPath } from '../patients/hub/hubTabs';
import { fileTypeLabel } from '../patients/coverage';
import { InsurancePolicyModal } from './InsurancePolicyModal';
import { useVisitContext } from './useVisitContext';

/**
 * Reception notes N5: one label and its value on a single line. Owner's request 2026-11-23: in the merged visit header the label
 * is read by screen readers but not shown (the value speaks for itself), and `quiet` facts (phone, date) are not shown at all.
 */
const Fact = ({ label, value, quiet = false }: { label: string; value: ReactNode; quiet?: boolean }) => (
  <div className={quiet ? 'sr-only' : 'flex min-w-0 items-baseline gap-ds-1'}>
    <dt className="sr-only">{label}</dt>
    <dd className="min-w-0 truncate text-text">{value}</dd>
  </div>
);

export interface VisitContextCardsProps {
  encounter: Pick<EncounterDetail, 'id' | 'encounter_date' | 'patient' | 'provider' | 'appointment'>;
  /** The consultation / follow-up category of the visit (its badge, with the plan-session mark) - never the financial file type. */
  category?: ReactNode;
  /** The visit's date, already formatted. */
  dateText: string;
  /** Opens the visit's appointment; absent without Appointments Read (the number is then plain text). */
  onOpenAppointment?: (appointmentId: string) => void;
  /** The visit's existing actions (cancel, reopen, *Treatment finished*) - the page keeps their handlers and permission checks. */
  children?: ReactNode;
}

/**
 * 064 (MVP v1.63.10 §9 rule 16): the patient card (photo or gender figure, name to the hub, file number, phone, age,
 * gender - once) beside the visit card (date, provider, appointment, consultation category, the recorded financial file
 * type and the visit's actions). The photo and the file type are read only with Patients Read, each with its own
 * loading / failed state - a failed or forbidden read never shows *Cash*.
 */
export function VisitContextCards({ encounter, category, dateText, onOpenAppointment, children }: VisitContextCardsProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const arabic = i18n.language.startsWith('ar');
  const [policyOpen, setPolicyOpen] = useState(false);
  const { patient, provider, appointment } = encounter;
  const { photo, coverage, retryCoverage } = useVisitContext(patient.id, encounter.id, can('patients', 'read'));
  const name = personNames(patient, i18n.language).primary;
  const age = patient.date_of_birth ? ageParts(patient.date_of_birth.slice(0, 10), localToday()) : null;

  const fileType = (() => {
    if (coverage.status === 'idle') return null;
    if (coverage.status === 'loading') {
      return (
        <>
          <span className="sr-only">{t('common.loading')}</span>
          <div className="w-24" aria-hidden="true"><Skeleton /></div>
        </>
      );
    }
    if (coverage.status === 'error') {
      return (
        <>
          <span className="text-text-secondary">{t('encounter.context.file_type_unavailable')}</span>
          <Button variant="ghost" size="sm" onClick={retryCoverage}>
            {t('encounter.context.retry')}
          </Button>
        </>
      );
    }
    const current = coverage.value;
    const label = fileTypeLabel(current && { file_type: current.file_type, discount_pct: current.discount_pct, company: current.insurance_company, card_expiry: current.card_expiry, status: current.status }, t, arabic);
    return (
      <>
        <span className="min-w-0 break-words font-medium text-text">{label}</span>
        {current?.file_type === 'insurance' && (
          <>
            <Badge variant={current.status === 'expired' ? 'danger' : current.status === 'expiring' ? 'warning' : 'success'}>{t(`coverage.status.${current.status}`)}</Badge>
            <Button variant="secondary" size="sm" aria-haspopup="dialog" onClick={() => setPolicyOpen(true)}>
              <Wallet className="h-4 w-4" aria-hidden="true" />
              {t('previsit.insurance_details')}
            </Button>
          </>
        )}
      </>
    );
  })();
  const insurance = coverage.status === 'ready' && coverage.value?.file_type === 'insurance' ? coverage.value : null;

  return (
    <>
    {/* Owner's request 2026-11-23: the patient and the visit in one compact row of the visit header (no cards), the less important
        facts read by screen readers only, the visit's actions at the end of the row. */}
    <div className="flex flex-wrap items-center gap-x-ds-5 gap-y-ds-1 border-t border-border py-ds-2 text-sm" data-testid="visit-context">
      <section aria-label={t('encounter.patient')} className="flex min-w-0 items-center gap-ds-2">
        <h2 className="sr-only">{t('encounter.patient')}</h2>
        {/* The stored photo through the authorized image loader; the gender figure without a readable one (initials for other / unknown). */}
        <ImageAvatar name={name} size="sm" gender={patient.gender} src={photo.status === 'ready' ? photo.value : null} />
        <Link to={hubPath(patient.id, 'visits')} className="truncate text-md font-semibold text-primary hover:underline" title={patient.phone ?? undefined}>
          {name}
        </Link>
        <dl className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1 text-text-secondary">
          <Fact label={t('encounter.file_number')} value={<span className="tabular-nums" dir="ltr">{patient.patient_number}</span>} />
          {age && <Fact label={t('encounter.age')} value={t('patient_profile.age_years', { count: age.years })} />}
          {patient.gender && <Fact label={t('add_patient.gender')} value={t(`add_patient.${patient.gender}`)} />}
          <Fact quiet label={t('add_patient.phone')} value={<span dir="ltr">{patient.phone}</span>} />
        </dl>
      </section>

      <section aria-label={t('encounter.visit_card')} className="flex min-w-0 flex-1 flex-wrap items-center gap-x-ds-3 gap-y-ds-1">
        <h2 className="sr-only">{t('encounter.visit_card')}</h2>
        <dl className="flex flex-wrap items-center gap-x-ds-3 gap-y-ds-1">
          <Fact quiet label={t('encounters.date')} value={<span dir="ltr">{dateText}</span>} />
          <Fact label={t('encounter.file_type')} value={category ?? '—'} />
          <Fact label={t('encounter.provider')} value={providerName(provider, i18n.language)} />
          <Fact
            label={t('encounter.appointment')}
            value={
              !appointment ? (
                t('encounter.no_appointment')
              ) : onOpenAppointment ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-auto px-ds-1 py-0"
                  aria-label={t('visit.strip.open_appointment', { number: appointment.appointment_number })}
                  onClick={() => onOpenAppointment(appointment.id)}
                >
                  <span className="tabular-nums" dir="ltr">{appointment.appointment_number}</span>
                </Button>
              ) : (
                appointment.appointment_number
              )
            }
          />
        </dl>
        {/* The financial file type is the patient's recorded coverage (§7) - separate from the consultation category above. */}
        {fileType && (
          <div className="flex flex-wrap items-center gap-x-ds-2 gap-y-ds-1" data-testid="visit-file-type" data-state={coverage.status}>
            <span className="sr-only">{t('coverage.fields.file_type')}</span>
            {fileType}
          </div>
        )}
        {children}
      </section>
    </div>
    {insurance && <InsurancePolicyModal open={policyOpen} onClose={() => setPolicyOpen(false)} coverage={insurance} />}
    </>
  );
}

export default VisitContextCards;
