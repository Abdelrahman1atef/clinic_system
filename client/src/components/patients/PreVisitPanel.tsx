import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { FolderOpen, Pencil, Stethoscope } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as coverageApi from '../../api/coverage';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { localToday } from '../../utils/date';
import { Alert, Button, Modal, Skeleton, buttonClassName, useToast } from '../ui';
import { startVisitFromAppointment } from '../encounters/startVisit';
import { CoverageDialog } from './CoverageDialog';
import { PatientCard } from './PatientCard';
import { VisitFileBox } from './VisitFileBox';
import { DoctorCard } from './DoctorCard';

export interface PreVisitPanelProps {
  open: boolean;
  onClose: () => void;
  patientId: string;
  /** The waiting-list card it was opened from; `null` for a search result (no appointment, no doctor card). */
  card?: appointmentsApi.TodayCard | null;
  /** The board's day (`YYYY-MM-DD`) — the visit category is worked out for it; today by default. */
  date?: string;
}

/**
 * 021 US18 (FR-113–FR-117; MVP v1.16 §8 rule 19; contracts/ui.md §11): selecting a waiting-list row or a search result
 * opens this side panel — the patient card, the visit-and-file box and the treating doctor's card — and starts nothing:
 * a visit exists only once *Start visit* is pressed (providers). *Insurance details* swaps the panel for the coverage
 * dialog and comes back to it (one dialog at a time).
 */
export function PreVisitPanel(props: PreVisitPanelProps) {
  if (!props.open) return null;
  // A fresh body for each patient and appointment: nothing of the previous one is shown while the new one loads.
  return <PreVisitBody key={`${props.patientId}:${props.card?.appointment.id ?? ''}`} {...props} />;
}

function PreVisitBody({ open, onClose, patientId, card = null, date }: PreVisitPanelProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { can, canFully, isProvider } = usePermissions();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  const [coverage, setCoverage] = useState<coverageApi.Coverage | null | undefined>(undefined);
  const [lastFollowUp, setLastFollowUp] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // a double click starts one visit

  const day = date ?? localToday();
  const providerId = card?.provider.id;
  const mayReadAppointments = can('appointments', 'read');

  useEffect(() => {
    let cancelled = false;
    patientsApi
      .get(patientId)
      .then((p) => !cancelled && setPatient(p))
      .catch((err: unknown) => !cancelled && setError(isApiError(err) ? err.message : t('previsit.load_failed')));
    coverageApi
      .get(patientId)
      .then((c) => !cancelled && setCoverage(c))
      .catch(() => !cancelled && setCoverage(null));
    if (providerId && mayReadAppointments) {
      appointmentsApi
        .visitCategory({ patient_id: patientId, provider_id: providerId, date: day })
        .then((info) => !cancelled && setLastFollowUp(info.last_follow_up_date))
        .catch(() => !cancelled && setLastFollowUp(null));
    }
    return () => {
      cancelled = true;
    };
  }, [patientId, providerId, day, mayReadAppointments, t]);

  const appointment = card?.appointment ?? null;
  const encounter = card?.encounter ?? null;
  const own = !!card && card.provider.id === user?.id;
  // The Today card's rules (§9 rule 8): only providers open visits — their own patients, or any with full access.
  const showStart =
    !!appointment &&
    isProvider &&
    can('encounters', 'create') &&
    (own || canFully('appointments', 'read')) &&
    (appointment.status === 'checked_in' || (appointment.status === 'in_progress' && !encounter));
  const showOpenVisit =
    encounter?.status === 'in_progress' && can('encounters', 'read') && (own || canFully('encounters', 'read') || canFully('encounters', 'record_findings'));

  const startVisit = async () => {
    if (!appointment || running.current) return;
    running.current = true;
    setBusy(true);
    try {
      navigate(`/encounters/${await startVisitFromAppointment(appointment.id)}?from=today`);
      onClose();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      running.current = false;
      setBusy(false);
    }
  };

  const go = (path: string) => {
    navigate(path);
    onClose();
  };

  const actions = (
    <>
      <Link to={`/patients/${patientId}`} onClick={onClose} className={buttonClassName({ variant: 'secondary', size: 'sm' })}>
        <FolderOpen className="h-4 w-4" aria-hidden="true" />
        {t('previsit.actions.open_file')}
      </Link>
      {showStart && (
        <Button size="sm" isLoading={busy} onClick={() => void startVisit()}>
          <Stethoscope className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.start_visit')}
        </Button>
      )}
      {showOpenVisit && encounter && (
        <Button size="sm" onClick={() => go(`/encounters/${encounter.id}?from=today`)}>
          <Stethoscope className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.open_visit')}
        </Button>
      )}
      {can('patients', 'update') && (
        <Button size="sm" variant="ghost" onClick={() => go(`/patients/${patientId}/edit`)}>
          <Pencil className="h-4 w-4" aria-hidden="true" />
          {t('previsit.actions.edit')}
        </Button>
      )}
    </>
  );

  const patientName = patient ? [patient.first_name, patient.last_name].filter(Boolean).join(' ') : '';

  return (
    <>
      <Modal open={open && !coverageOpen} onClose={onClose} variant="sheet" side="end" size="lg" title={t('previsit.title')} className="sm:max-w-[1120px]">
        <div className="space-y-ds-4">
          {error && <Alert variant="error">{error}</Alert>}
          <div className="grid items-start gap-ds-4 xl:grid-cols-3">
            {patient ? (
              <PatientCard patient={patient} actions={actions} />
            ) : (
              !error && (
                <div className="space-y-ds-3">
                  <span className="sr-only">{t('common.loading')}</span>
                  <Skeleton variant="block" />
                </div>
              )
            )}
            <VisitFileBox
              visit={
                card
                  ? {
                      type: card.appointment.type,
                      category: card.visit_category ?? null,
                      followUpsSince: card.follow_ups_since_consultation ?? 0,
                      lastFollowUpDate: lastFollowUp,
                    }
                  : null
              }
              coverage={coverage}
              onInsuranceDetails={patient ? () => setCoverageOpen(true) : undefined}
            />
            {card ? <DoctorCard provider={card.provider} room={card.room} /> : <p className="text-sm text-text-secondary">{t('previsit.no_appointment')}</p>}
          </div>
        </div>
      </Modal>
      {patient && (
        <CoverageDialog
          open={open && coverageOpen}
          patient={{ id: patient.id, name: patientName }}
          onClose={() => setCoverageOpen(false)}
          onSaved={(saved) => setCoverage(saved)}
        />
      )}
    </>
  );
}

export default PreVisitPanel;
