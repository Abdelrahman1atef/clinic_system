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
import { patientCardOf } from '../appointments/todayGroups';
import { personNames } from '../../utils/names';
import { CoverageDialog } from './CoverageDialog';
import { PatientCard } from './PatientCard';
import { VisitFileBox } from './VisitFileBox';
import { DoctorCard } from './DoctorCard';

export interface PreVisitPanelProps {
  open: boolean;
  onClose: () => void;
  patientId: string;
  /**
   * The waiting-list card it was opened from. Left out (a search result), the panel looks for the patient's appointment
   * of the day itself; `null` = known to have none (no doctor card).
   */
  card?: appointmentsApi.TodayCard | null;
  /**
   * The board's day (`YYYY-MM-DD`) — the visit category is worked out for it; today by default. Another day (reception
   * notes N11/N19) is for looking up: no *Start visit* from it.
   */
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

function PreVisitBody({ open, onClose, patientId, card: given, date }: PreVisitPanelProps) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { can, canFully, isProvider } = usePermissions();
  const [patient, setPatient] = useState<patientsApi.Patient | null>(null);
  // 022 US5 (FR-114): what the patient owes, read when the user may read invoices.
  const [balance, setBalance] = useState<patientsApi.Balance | null>(null);
  const [coverage, setCoverage] = useState<coverageApi.Coverage | null | undefined>(undefined);
  const [lastFollowUp, setLastFollowUp] = useState<string | null | undefined>(undefined);
  // Smoke walk 1 D1 (FR-113): the appointment of the day found for a search result; `undefined` while it is looked for.
  const [found, setFound] = useState<appointmentsApi.TodayCard | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [coverageOpen, setCoverageOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false); // a double click starts one visit

  const day = date ?? localToday();
  const mayReadAppointments = can('appointments', 'read');
  const lookUp = given === undefined;
  const card = lookUp ? (found ?? null) : given;
  const cardPending = lookUp && mayReadAppointments && found === undefined;
  const providerId = card?.provider.id;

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
    if (can('invoices', 'read')) {
      patientsApi
        .balance(patientId)
        .then((b) => !cancelled && setBalance(b))
        .catch(() => !cancelled && setBalance(null));
    }
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [patientId, t]);

  // A search result: the patient's appointment of the board's day, read fresh (it may have been booked since the
  // waiting list last loaded). "No appointment today" only when the day really has none.
  useEffect(() => {
    if (!lookUp || !mayReadAppointments) return;
    let cancelled = false;
    appointmentsApi
      .today({ date: day })
      .then((board) => !cancelled && setFound(patientCardOf(board.cards, patientId)))
      .catch(() => !cancelled && setFound(null));
    return () => {
      cancelled = true;
    };
  }, [lookUp, mayReadAppointments, patientId, day]);

  useEffect(() => {
    if (!providerId || !mayReadAppointments) return;
    let cancelled = false;
    appointmentsApi
      .visitCategory({ patient_id: patientId, provider_id: providerId, date: day })
      .then((info) => !cancelled && setLastFollowUp(info.last_follow_up_date))
      .catch(() => !cancelled && setLastFollowUp(null));
    return () => {
      cancelled = true;
    };
  }, [patientId, providerId, day, mayReadAppointments]);

  const appointment = card?.appointment ?? null;
  const encounter = card?.encounter ?? null;
  const own = !!card && card.provider.id === user?.id;
  // The Today card's rules (§9 rule 8): only providers open visits — their own patients, or any with full access.
  const showStart =
    !!appointment &&
    day === localToday() &&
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
      {/* 051 (MVP v1.49 §8 rule 27): one label — *Open visit* starts the visit or resumes its open one. */}
      {showStart && (
        <Button size="sm" isLoading={busy} onClick={() => void startVisit()}>
          <Stethoscope className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.open_visit')}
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

  const patientName = patient ? personNames(patient, i18n.language).primary : '';

  return (
    <>
      <Modal open={open && !coverageOpen} onClose={onClose} variant="sheet" side="end" size="lg" title={t('previsit.title')} className="sm:max-w-[1120px]">
        <div className="space-y-ds-4">
          {error && <Alert variant="error">{error}</Alert>}
          <div className="grid grid-cols-1 items-start gap-ds-4 xl:grid-cols-3">
            {patient ? (
              <PatientCard patient={patient} actions={actions} balance={balance} />
            ) : (
              !error && (
                <div className="space-y-ds-3">
                  <span className="sr-only">{t('common.loading')}</span>
                  <Skeleton variant="block" />
                </div>
              )
            )}
            <VisitFileBox
              providerView={isProvider}
              visit={
                card
                  ? {
                      type: card.appointment.type,
                      category: card.visit_category ?? null,
                      checkedIn: Boolean(card.appointment.check_in_time),
                      followUpsSince: card.follow_ups_since_consultation ?? 0,
                      lastFollowUpDate: lastFollowUp,
                    }
                  : null
              }
              coverage={coverage}
              onInsuranceDetails={patient ? () => setCoverageOpen(true) : undefined}
            />
            {card ? (
              <DoctorCard provider={card.provider} room={card.room} />
            ) : cardPending ? (
              <Skeleton variant="block" />
            ) : (
              <p className="text-sm text-text-secondary">{t('previsit.no_appointment')}</p>
            )}
          </div>
        </div>
      </Modal>
      {patient && (
        <CoverageDialog
          open={open && coverageOpen}
          patient={{ id: patient.id, name: patientName, national_id: patient.national_id, national_id_type: patient.national_id_type }}
          onClose={() => setCoverageOpen(false)}
          onSaved={(saved) => setCoverage(saved)}
        />
      )}
    </>
  );
}

export default PreVisitPanel;
