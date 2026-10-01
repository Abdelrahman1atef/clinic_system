import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import type { Appointment } from '../../api/appointments';
import { intakeApi, type Intake } from '../../api/intake';
import { isApiError } from '../../api/client';
import { usePermissions } from '../../hooks/usePermissions';
import { localToday } from '../../utils/date';
import { Alert, Button, Skeleton } from '../ui';
import { IntakeDialog } from './IntakeDialog';
import { IntakeValues } from './IntakeValues';
import { canReadOnAppointment, canRecordOnAppointment } from './intake';

export interface AppointmentIntakeSectionProps {
  appointment: Appointment;
}

/**
 * contracts/ui.md §3 — the *Intake* section of the appointment dialog: the front desk's only way to the intake
 * (FR-008). Shown only to those who may read it (MVP §9 rule 18); it never shows any visit content.
 */
export function AppointmentIntakeSection({ appointment }: AppointmentIntakeSectionProps) {
  const { t, i18n } = useTranslation();
  const { can } = usePermissions();
  const canRead = canReadOnAppointment(can);
  const [intake, setIntake] = useState<Intake | null>(null);
  const [loading, setLoading] = useState(canRead);
  const [error, setError] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  useEffect(() => {
    if (!canRead) return;
    let live = true;
    setLoading(true);
    setError(null);
    setIntake(null);
    intakeApi
      .getForAppointment(appointment.id)
      .then((data) => {
        if (live) setIntake(data);
      })
      .catch((err: unknown) => {
        if (live) setError(isApiError(err) ? err.message : i18n.t('intake.load_failed'));
      })
      .finally(() => {
        if (live) setLoading(false);
      });
    return () => {
      live = false;
    };
    // Keyed on the appointment only: a language switch must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointment.id, canRead]);

  if (!canRead) return null;

  const canRecord = !loading && !error && canRecordOnAppointment(can, appointment, localToday());
  const patientName =
    i18n.language === 'ar' && appointment.patient.first_name_ar
      ? `${appointment.patient.first_name_ar} ${appointment.patient.last_name_ar ?? ''}`.trim()
      : `${appointment.patient.first_name} ${appointment.patient.last_name}`;

  return (
    <section aria-labelledby="appointment-intake-title" className="rounded-md border border-border p-ds-4">
      <header className="mb-ds-3 flex flex-wrap items-center justify-between gap-ds-2">
        <h3 id="appointment-intake-title" className="m-0 text-md font-semibold text-text">{t('intake.title')}</h3>
        {canRecord && (
          <Button size="sm" variant="secondary" onClick={() => setDialogOpen(true)}>
            <Activity className="h-4 w-4" aria-hidden="true" />
            {intake ? t('intake.edit') : t('intake.record')}
          </Button>
        )}
      </header>

      {loading ? (
        <>
          <span className="sr-only">{t('common.loading')}</span>
          <div className="flex flex-col gap-ds-2" aria-hidden="true"><Skeleton /><Skeleton /></div>
        </>
      ) : error ? (
        <Alert variant="error">{error}</Alert>
      ) : intake ? (
        <IntakeValues intake={intake} />
      ) : (
        <p className="text-md text-text-secondary">{t('intake.none')}</p>
      )}

      <IntakeDialog
        open={dialogOpen}
        onClose={() => setDialogOpen(false)}
        target={{ kind: 'appointment', id: appointment.id }}
        patient={{ id: appointment.patient.id, name: patientName }}
        initial={intake}
        onSaved={setIntake}
      />
    </section>
  );
}

export default AppointmentIntakeSection;
