import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, AlertTriangle, CalendarClock, Info, Pill, ShieldAlert, StickyNote, User, UserX } from 'lucide-react';
import type { Intake } from '../../api/intake';
import { ageParts, localToday } from '../../utils/date';
import { summaryLine } from '../intake/intake';
import { Badge, Button, cn, type BadgeVariant } from '../ui';
import { hubPath, type HubTab } from './hub/hubTabs';
import type { StripPatient } from './stripPatient';
import { personNames } from '../../utils/names';
import { IncompleteBadge } from './IncompleteBadge';
import { isIncomplete } from './incomplete';
import type { OnCourse } from '../../api/prescriptions';
import { OnCourseChip } from '../prescriptions/OnCourseChip';

export interface PatientStripProps {
  patient: StripPatient;
  /** The hub tab the name opens (`visits` from a visit, `perio` from an exam, `plans` from a plan). */
  hubTab?: HubTab;
  /** Visit only (020): the intake — `undefined` = not part of this strip, `null` = none recorded. */
  intake?: Intake | null;
  /** Visit only: where *Record intake* leads (the intake card of the *Complaint* step — no second editor). */
  onRecordIntake?: () => void;
  /** Visit only: the appointment of the visit; its number opens it when `onOpenAppointment` is given. */
  appointment?: { id: string; appointment_number: string } | null;
  onOpenAppointment?: (appointmentId: string) => void;
  /** A line under the strip, e.g. the read-only notice of a completed or cancelled visit. */
  notice?: ReactNode;
  /** 021 US20: the visit-category badge is placed here, next to the name. */
  badges?: ReactNode;
  /** 053 phase 1b (MVP v1.51 §28 RX20): the patient's courses still running — "On course: <drug> until <date>". */
  onCourse?: readonly OnCourse[];
  /**
   * 064 (MVP v1.63.10 §9 rule 16): the visit shows who the patient is and the appointment in its own cards, so its strip keeps
   * only the clinical context - the incomplete marker, the clinical alerts, the running medication courses and the notice
   * (name, number, age, gender, intake and appointment are left out; nothing at all renders when there is none of these).
   */
  contextOnly?: boolean;
  className?: string;
}

interface StripAlert {
  key: string;
  text: string;
  icon: ReactNode;
  variant: BadgeVariant;
}

const Separator = () => <span aria-hidden="true" className="h-3 w-px bg-border" />;

/**
 * 021 contracts/ui.md §5 (FR-026, FR-031; MVP v1.16 §9 rule 16): who the patient is while working on a clinical page —
 * name (to the hub), number, age, gender and the clinical alerts (§21 Patient #3); on a visit also the intake and the
 * appointment. Reads what the page already loaded; it makes no request of its own.
 */
export function PatientStrip({ patient, hubTab, intake, onRecordIntake, appointment, onOpenAppointment, notice, badges, onCourse, contextOnly = false, className }: PatientStripProps) {
  const { t, i18n } = useTranslation();
  // Smoke walk 1: the name in the reader's language (the Arabic name in Arabic, English without one).
  const name = personNames(patient, i18n.language).primary;
  const age = patient.date_of_birth ? ageParts(patient.date_of_birth.slice(0, 10), localToday()) : null;

  const alerts: StripAlert[] = [];
  const { allergies, chronic_conditions, current_medications, medical_notes, no_show_flag } = patient.alerts;
  if (allergies) alerts.push({ key: 'allergies', text: `${t('encounter.alert_allergies')}: ${allergies}`, icon: <AlertTriangle />, variant: 'danger' });
  if (chronic_conditions) alerts.push({ key: 'chronic', text: `${t('encounter.alert_chronic')}: ${chronic_conditions}`, icon: <ShieldAlert />, variant: 'danger' });
  if (current_medications) alerts.push({ key: 'medications', text: `${t('encounter.alert_medications')}: ${current_medications}`, icon: <Pill />, variant: 'warning' });
  // MVP v1.41 §7 rule 7 (audit 2026-10-25 CLN-01): imported or typed medical notes, the full text on hover like the others.
  if (medical_notes) alerts.push({ key: 'medical_notes', text: `${t('encounter.alert_medical_notes')}: ${medical_notes}`, icon: <StickyNote />, variant: 'warning' });
  if (no_show_flag) alerts.push({ key: 'no_show', text: t('encounter.alert_no_show'), icon: <UserX />, variant: 'warning' });

  const intakeText = intake ? summaryLine(intake, t) || intake.notes : null;

  if (contextOnly && !isIncomplete(patient) && alerts.length === 0 && !(onCourse && onCourse.length > 0) && !notice) return null;

  return (
    <div data-testid="patient-strip" role="region" aria-label={t(contextOnly ? 'visit.strip.alerts' : 'visit.strip.label')} className={cn('space-y-ds-1 py-ds-2 text-sm', className)}>
      <div className="flex flex-wrap items-center gap-x-ds-4 gap-y-ds-2">
        {contextOnly ? (
          <>
            {badges}
            <IncompleteBadge patient={patient} />
          </>
        ) : (
        <div className="flex min-w-0 flex-wrap items-center gap-x-ds-3 gap-y-ds-1 text-text-secondary">
          <User className="h-4 w-4 shrink-0" aria-hidden="true" />
          <Link to={hubPath(patient.id, hubTab)} className="text-md font-semibold text-primary hover:underline">
            {name}
          </Link>
          {badges}
          <IncompleteBadge patient={patient} />
          <Separator />
          <span className="tabular-nums" dir="ltr">{patient.patient_number}</span>
          {age && (
            <>
              <Separator />
              <span>{t('patient_profile.age_years', { count: age.years })}</span>
            </>
          )}
          {patient.gender && (
            <>
              <Separator />
              <span>{t(`add_patient.${patient.gender}`)}</span>
            </>
          )}
        </div>
        )}

        {alerts.length > 0 && (
          <ul className="flex flex-wrap items-center gap-ds-2" aria-label={t('visit.strip.alerts')}>
            {alerts.map((alert) => (
              <li key={alert.key}>
                <Badge variant={alert.variant} className="inline-flex max-w-full items-start gap-ds-1 whitespace-normal text-start" title={alert.text}>
                  <span className="inline-flex shrink-0 [&>svg]:h-3.5 [&>svg]:w-3.5" aria-hidden="true">{alert.icon}</span>
                  <span className="break-words" data-testid="strip-alert-text">{alert.text}</span>
                </Badge>
              </li>
            ))}
          </ul>
        )}

        {onCourse && onCourse.length > 0 && <OnCourseChip courses={onCourse} />}

        {!contextOnly && intake !== undefined && (
          <div className="flex flex-wrap items-center gap-x-ds-2 gap-y-ds-1">
            <Activity className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
            <span className="font-semibold text-text-secondary">{t('visit.strip.intake')}</span>
            {intakeText ? <span className="text-text">{intakeText}</span> : <span className="text-text-secondary">{t('visit.strip.no_intake')}</span>}
            {!intake && onRecordIntake && (
              <Button variant="ghost" size="sm" onClick={onRecordIntake}>
                {t('intake.record')}
              </Button>
            )}
          </div>
        )}

        {!contextOnly && appointment && (
          <div className="flex items-center gap-x-ds-2">
            <CalendarClock className="h-4 w-4 shrink-0 text-text-secondary" aria-hidden="true" />
            <span className="font-semibold text-text-secondary">{t('encounter.appointment')}</span>
            {onOpenAppointment ? (
              <Button
                variant="ghost"
                size="sm"
                aria-label={t('visit.strip.open_appointment', { number: appointment.appointment_number })}
                onClick={() => onOpenAppointment(appointment.id)}
              >
                <span className="tabular-nums" dir="ltr">{appointment.appointment_number}</span>
              </Button>
            ) : (
              <span className="tabular-nums text-text" dir="ltr">{appointment.appointment_number}</span>
            )}
          </div>
        )}
      </div>

      {notice && (
        <p className="flex items-center gap-ds-1 text-text-secondary">
          <Info className="h-4 w-4 shrink-0" aria-hidden="true" />
          {notice}
        </p>
      )}
    </div>
  );
}

export default PatientStrip;
