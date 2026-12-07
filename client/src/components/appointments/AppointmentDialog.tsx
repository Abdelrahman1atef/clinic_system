import { Suspense, lazy, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useFormatTime } from '../../utils/time';
import { Banknote, BellRing, CalendarClock, CheckCircle2, DoorOpen, LogIn, Play, Stethoscope, Undo2, UserX, XCircle } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import { isApiError } from '../../api/client';
import { startVisitFromAppointment } from '../encounters/startVisit';
import { providerName } from '../../api/providers';
import { useFieldErrors } from '../../hooks/useFieldErrors';
import { usePermissions } from '../../hooks/usePermissions';
import { formatDay, localToday } from '../../utils/date';
import { LiveFollowUpNote } from './FollowUpBasisNote';
import { Alert, Badge, Button, DetailCard, DetailRow, Input, Modal } from '../ui';
import { SuggestedTextarea } from '../text-suggestions/SuggestedTextarea';
import { STATUS_VARIANT } from './CalendarGrid';
import { rebookingRequest } from './rebook';
import { AppointmentIntakeSection } from '../intake/AppointmentIntakeSection';
import { SendMessageDialog } from '../messages/SendMessageDialog';
import { withFrom } from '../patients/backLink';
import { IncompleteBadge } from '../patients/IncompleteBadge';
import { PaymentDialog } from '../billing/PaymentDialog';
import { TimeRange } from '../TimeRange';
import { EarlyActionConfirm } from './EarlyActionConfirm';
import { useSecondArrival } from './useSecondArrival';
import { PrescriptionReadyActions } from '../prescriptions/PrescriptionReadyActions';
import { AssignmentWorkflowPanel } from '../care-episodes/AssignmentWorkflowPanel';

// 039: opened rarely — its own chunk (shared with the Today card) keeps the clinic's first download within its budget.
const AdmitUnpaidDialog = lazy(() => import('./AdmitUnpaidDialog'));
// Audit CLN-13 (D9): rarely opened too.
const CompleteWithoutVisitDialog = lazy(() => import('./CompleteWithoutVisitDialog'));

const PATIENT_ALERTS = [
  { key: 'patient_profile.alert_allergies', field: 'allergies' },
  { key: 'patient_profile.alert_chronic', field: 'chronic_conditions' },
  { key: 'patient_profile.alert_medications', field: 'current_medications' },
] as const;

export interface AppointmentDialogProps {
  appointment: appointmentsApi.Appointment | null;
  onClose: () => void;
  onChanged: (appointment: appointmentsApi.Appointment) => void;
  /**
   * 021 FR-032: the `?from=` a visit opened from here carries (`today`, a hub tab, …) so its *Back* returns to the
   * caller. Without it the current page's own `from` is kept (the visit page's appointment link).
   */
  from?: string;
  /**
   * 053 phase 1b (MVP v1.51 §28 RX16): the visit's issued prescriptions the reader may print — from the Today card
   * (`prescriptions_ready`); *Prescription ready* with *Print* and *Send*.
   */
  prescriptionsReady?: readonly { id: string; number: string | null }[] | null;
}

type Mode = 'view' | 'cancel' | 'reschedule';

const pad = (n: number) => String(n).padStart(2, '0');

/** 021 R9: a no-show or cancelled appointment whose time has passed is rebooked as a new booking, not in place. */
const isPast = (a: appointmentsApi.Appointment, now = new Date()) => {
  const day = a.date.slice(0, 10);
  const today = localToday(now);
  return day < today || (day === today && a.end_time <= `${pad(now.getHours())}:${pad(now.getMinutes())}`);
};

/** Spec §8 state machine from the UI: each action is one endpoint; cancel needs a reason; reschedule links the new booking. */
export function AppointmentDialog({ appointment, onClose, onChanged, from, prescriptionsReady }: AppointmentDialogProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const backTo = from ?? searchParams.get('from');
  const { can, isProvider, isApprover } = usePermissions();
  const form = useFieldErrors();
  const [mode, setMode] = useState<Mode>('view');
  const [busy, setBusy] = useState(false);
  // 067 (MVP v1.66 §8 rule 33): the second-arrival confirmation of a check-in.
  const second = useSecondArrival();
  const [startingVisit, setStartingVisit] = useState(false);
  const [rebooking, setRebooking] = useState(false);
  // 021 R7 (MVP v1.16 §8 rule 16): *Complete* refused while the visit is open — the reason and the visit to open.
  const [visitOpen, setVisitOpen] = useState<{ message: string; encounterId: string } | null>(null);
  const [reason, setReason] = useState('');
  const [newDate, setNewDate] = useState('');
  const [newTime, setNewTime] = useState('');
  const [slots, setSlots] = useState<appointmentsApi.Slot[]>([]);
  // 023 US1: the appointment whose reminder is being sent (keyed, so another appointment never opens with it).
  const [remindingId, setRemindingId] = useState<string | null>(null);
  // 039 (MVP v1.35 §8 rule 22): the check-in invoice being paid at the desk, and *Let in without payment*.
  const [payingId, setPayingId] = useState<string | null>(null);
  const [admitting, setAdmitting] = useState(false);
  const [completingWithoutVisit, setCompletingWithoutVisit] = useState(false);
  // 046 (MVP v1.44 §8 rules 28–29): an arrival on another day, or a no-show before its time, waits for the desk's confirmation.
  const [confirming, setConfirming] = useState<'check_in' | 'no_show' | null>(null);
  // A warning the server gave with a done action (an early arrival's clash today, an undone no-show's taken time).
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMode('view');
    setReason('');
    setVisitOpen(null);
    setConfirming(null);
    setNotice(null);
    form.reset();
    if (appointment) {
      setNewDate(appointment.date.slice(0, 10));
      setNewTime('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appointment?.id]);

  useEffect(() => {
    if (mode !== 'reschedule' || !appointment || !newDate) return;
    let cancelled = false;
    appointmentsApi
      .slots({ provider_id: appointment.provider_id, date: newDate, duration: appointment.duration })
      .then((data) => {
        if (!cancelled) setSlots(data.slots);
      })
      .catch(() => {
        if (!cancelled) setSlots([]);
      });
    return () => {
      cancelled = true;
    };
  }, [mode, appointment, newDate]);

  if (!appointment) return null;
  const a = appointment;
  const planSession = (a as { plan_session?: { number: number | null; of: number | null; plan_number: string } | null }).plan_session;
  const canUpdate = can('appointments', 'update');
  const canDelete = can('appointments', 'delete');
  const patientLabel = i18n.language === 'ar' && a.patient.first_name_ar ? `${a.patient.first_name_ar} ${a.patient.last_name_ar ?? ''}` : `${a.patient.first_name} ${a.patient.last_name}`;

  type Run = () => Promise<appointmentsApi.Appointment & { warnings?: string[] }>;
  const run = async (fn: Run, early?: 'check_in' | 'no_show', confirmSecond?: Run) => {
    setBusy(true);
    form.reset();
    setVisitOpen(null);
    setNotice(null);
    try {
      const updated = await fn();
      const warnings = (updated.warnings ?? []).map((key) => t(appointmentsApi.WARNING_KEYS[key] ?? key));
      if (warnings.length > 0) setNotice(warnings.join(' '));
      onChanged(updated);
      setMode('view');
    } catch (err) {
      // 067 (MVP v1.66 §8 rule 33): already checked in today — the desk confirms a second arrival (the same check-in, confirmed).
      if (confirmSecond && second.intercept(err, () => void run(confirmSecond), patientLabel)) return;
      // 046: the server's clock says another day / not started yet — ask the desk, as the button would have.
      if (early && isApiError(err) && err.status === 409 && appointmentsApi.needsEarlyConfirm(err.details)) {
        setConfirming(early);
        return;
      }
      const encounterId = isApiError(err) && err.status === 409 ? (err.details as { encounter_id?: unknown } | undefined)?.encounter_id : undefined;
      if (isApiError(err) && typeof encounterId === 'string') setVisitOpen({ message: err.message, encounterId });
      else form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };

  // Smoke walk 1 D3: the visit opens with the caller's way back, and the dialog closes (on the visit page itself the
  // page stays mounted — the dialog would otherwise stay open over the visit).
  const openVisit = (encounterId: string) => {
    const path = `/encounters/${encounterId}`;
    navigate(backTo ? withFrom(path, backTo) : path);
    onClose();
  };

  // 021 R9 (MVP v1.16 §8 rule 17): a past no-show or cancelled appointment is rebooked through the booking dialog —
  // same patient, provider, service, length, type and notes, at the provider's next free time, linked to this one.
  const rebookPast = async () => {
    setRebooking(true);
    const state = await rebookingRequest(a);
    setRebooking(false);
    onClose();
    navigate('/appointments', { state });
  };

  const submitCancel = (e: FormEvent) => {
    e.preventDefault();
    void run(() => appointmentsApi.cancel(a.id, reason));
  };
  const submitReschedule = (e: FormEvent) => {
    e.preventDefault();
    void run(() => appointmentsApi.reschedule(a.id, { date: newDate, start_time: newTime, reason: reason || undefined }));
  };

  const startVisit = async () => {
    setStartingVisit(true);
    try {
      // 013 B009-4: an appointment that already has a visit opens it.
      openVisit(await startVisitFromAppointment(a.id));
    } catch (err) {
      form.setFromError(err);
      setStartingVisit(false);
    }
  };

  const next = a.status;
  const past = isPast(a);
  const otherDay = appointmentsApi.isOtherDay(a, localToday());
  const notStarted = appointmentsApi.notStartedNow(a);
  const confirmEarly = () => {
    const kind = confirming;
    setConfirming(null);
    if (kind === 'check_in') void run(() => appointmentsApi.checkIn(a.id, { early: true }), undefined, () => appointmentsApi.checkIn(a.id, { early: true, confirmSecondArrival: true }));
    else void run(() => appointmentsApi.noShow(a.id, { early: true }));
  };
  const canReadVisits = can('encounters', 'read');
  const visit = a.encounter;
  // 013 B007-2: every transition button follows the v1.5 §8 table the server enforces.
  const allows = (to: appointmentsApi.AppointmentStatus) => appointmentsApi.canTransition(next, to);
  // 013 B009-6 / B009-8: only providers start visits (§9 rule 8); for them *Start visit* replaces the bare
  // *Start* transition, which stays for front-desk users who cannot open a visit. Smoke walk 1 D3: while the visit is
  // open it is opened (the visit line's *Open visit*), not started again.
  const visitInProgress = visit?.status === 'in_progress';
  const showStartVisit = isProvider && can('encounters', 'create') && (next === 'checked_in' || next === 'in_progress') && !visitInProgress;
  // 023 US1 (contracts/ui.md *Entry points*): a reminder of a coming appointment — *Send reminder* → *Send*.
  const canRemind = can('messages', 'send') && (next === 'scheduled' || next === 'confirmed');
  // 039 (MVP v1.35 §8 rule 22): a patient paying at the desk — *Take payment* on the check-in invoice (today, Invoices Create and
  // Payments Create) and *Let in without payment*; never *Check in* again.
  const atDesk = next === 'awaiting_payment';
  const canTakeDeskPayment = atDesk && a.date.slice(0, 10) === localToday() && can('invoices', 'create') && can('payments', 'create');
  const takeDeskPayment = async () => {
    setBusy(true);
    form.reset();
    try {
      setPayingId((await appointmentsApi.checkInInvoice(a.id)).invoice.id);
    } catch (err) {
      form.setFromError(err);
    } finally {
      setBusy(false);
    }
  };
  const actions = (
    <div className="flex flex-wrap gap-ds-2">
      {/* 051 (MVP v1.49 §8 rule 27): one label — *Open visit* starts the visit or resumes its open one. */}
      {showStartVisit && (
        <Button size="sm" isLoading={startingVisit} onClick={startVisit}>
          <Stethoscope className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.open_visit')}
        </Button>
      )}
      {canUpdate && allows('confirmed') && (
        <Button size="sm" variant="secondary" isLoading={busy} onClick={() => run(() => appointmentsApi.update(a.id, { status: 'confirmed', updated_at: a.updated_at }))}>
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.confirm')}
        </Button>
      )}
      {canUpdate && appointmentsApi.offersCheckIn(next) && (
        <Button size="sm" isLoading={busy} onClick={() => (otherDay ? setConfirming('check_in') : void run(() => appointmentsApi.checkIn(a.id), 'check_in', () => appointmentsApi.checkIn(a.id, { confirmSecondArrival: true })))}>
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.check_in')}
        </Button>
      )}
      {canTakeDeskPayment && (
        <Button size="sm" isLoading={busy} onClick={() => void takeDeskPayment()}>
          <Banknote className="h-4 w-4" aria-hidden="true" />
          {t('payment.take')}
        </Button>
      )}
      {/* 046 (rule 28): an arrival on another day is paid before the visit — never let in without payment. */}
      {canUpdate && atDesk && !a.early_from_date && (
        <Button size="sm" variant="secondary" onClick={() => setAdmitting(true)}>
          <DoorOpen className="h-4 w-4" aria-hidden="true" />
          {t('appointments.admit_unpaid.action')}
        </Button>
      )}
      {canUpdate && allows('in_progress') && !showStartVisit && (
        <Button size="sm" isLoading={busy} onClick={() => run(() => appointmentsApi.start(a.id))}>
          <Play className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.start')}
        </Button>
      )}
      {/* Audit CLN-13 (D9): no closed appointment without a record - one with no visit is closed by an Owner or Admin, with a reason. */}
      {canUpdate && allows('completed') && a.encounter === null && isApprover && (
        <Button size="sm" isLoading={busy} onClick={() => setCompletingWithoutVisit(true)}>
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {t('appointments.complete_without_visit.action')}
        </Button>
      )}
      {/* The desk is told why there is no Complete button, instead of the action silently missing. */}
      {canUpdate && allows('completed') && a.encounter === null && !isApprover && (
        <p className="basis-full text-sm text-text-secondary" data-testid="complete-needs-visit">{t('appointments.complete_without_visit.staff_hint')}</p>
      )}
      {canUpdate && allows('completed') && a.encounter !== null && (
        <Button size="sm" isLoading={busy} onClick={() => run(() => appointmentsApi.complete(a.id))}>
          <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.complete')}
        </Button>
      )}
      {canUpdate && allows('no_show') && (
        <Button size="sm" variant="secondary" isLoading={busy} onClick={() => (notStarted ? setConfirming('no_show') : void run(() => appointmentsApi.noShow(a.id), 'no_show'))}>
          <UserX className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.no_show')}
        </Button>
      )}
      {/* 046 (MVP v1.44 §8 rule 29): a no-show marked by mistake — back to Scheduled at its own time, the count lowered. */}
      {canUpdate && next === 'no_show' && (
        <Button size="sm" variant="secondary" isLoading={busy} onClick={() => run(() => appointmentsApi.undoNoShow(a.id))}>
          <Undo2 className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.undo_no_show')}
        </Button>
      )}
      {canUpdate && (next === 'scheduled' || next === 'confirmed') && (
        <Button size="sm" variant="secondary" onClick={() => setMode('reschedule')}>
          <CalendarClock className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.reschedule')}
        </Button>
      )}
      {canDelete && allows('cancelled') && (
        <Button size="sm" variant="danger" onClick={() => setMode('cancel')}>
          <XCircle className="h-4 w-4" aria-hidden="true" />
          {t('appointments.actions.cancel')}
        </Button>
      )}
      {canUpdate && allows('scheduled') && !past && (
        <Button size="sm" variant="secondary" isLoading={busy} onClick={() => run(() => appointmentsApi.update(a.id, { status: 'scheduled', updated_at: a.updated_at }))}>
          {t('appointments.actions.rebook')}
        </Button>
      )}
      {can('appointments', 'create') && allows('scheduled') && past && (
        <Button size="sm" variant="secondary" isLoading={rebooking} onClick={() => void rebookPast()}>
          {t('appointments.actions.rebook')}
        </Button>
      )}
      {canRemind && (
        <Button size="sm" variant="secondary" onClick={() => setRemindingId(a.id)}>
          <BellRing className="h-4 w-4" aria-hidden="true" />
          {t('messages.send_reminder')}
        </Button>
      )}
    </div>
  );

  return (
    <Modal
      open
      onClose={onClose}
      title={`${a.appointment_number} · ${patientLabel}`}
      size="lg"
      footer={
        mode === 'view' ? (
          <Button variant="secondary" onClick={onClose}>{t('common.close')}</Button>
        ) : (
          <>
            <Button variant="secondary" onClick={() => setMode('view')}>{t('common.cancel')}</Button>
            <Button type="submit" form={mode === 'cancel' ? 'cancel-form' : 'reschedule-form'} variant={mode === 'cancel' ? 'danger' : 'primary'} isLoading={busy} disabled={mode === 'reschedule' && !newTime}>
              {mode === 'cancel' ? t('appointments.actions.cancel') : t('appointments.actions.reschedule')}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-ds-5">
        {form.banner && <Alert variant="error">{form.banner}</Alert>}
        {notice && <Alert variant="warning">{notice}</Alert>}
        {a.unpaid_admission_reason && <Alert variant="warning">{t('billing.admission_exception', { reason: a.unpaid_admission_reason })}</Alert>}
        {second.dialog}
        <EarlyActionConfirm
          open={confirming !== null}
          message={confirming === 'check_in' ? t('appointments.early.check_in_warning', { date: formatDay(a.date, i18n.language) }) : t('appointments.early.no_show_warning', { date: formatDay(a.date, i18n.language), time: fmt(a.start_time) })}
          confirmLabel={confirming === 'check_in' ? t('appointments.early.check_in_today') : t('appointments.early.no_show_confirm')}
          busy={busy}
          onConfirm={confirmEarly}
          onClose={() => setConfirming(null)}
        />
        {visitOpen && (
          <Alert variant="error">
            <span className="flex flex-wrap items-center gap-ds-2">
              <span>{visitOpen.message}</span>
              {canReadVisits && (
                <Button size="sm" variant="secondary" onClick={() => openVisit(visitOpen.encounterId)}>
                  {t('appointments.actions.open_visit')}
                </Button>
              )}
            </span>
          </Alert>
        )}
        <div className="flex flex-wrap items-center gap-ds-2">
          <Badge variant={STATUS_VARIANT[a.status]} size="lg">{t(`appointments.statuses.${a.status}`)}</Badge>
          <Badge variant={a.priority === 'urgent' ? 'danger' : 'neutral'}>{t(`appointments.priorities.${a.priority}`)}</Badge>
          <Badge variant="secondary">{t(`appointments.types.${a.type}`)}</Badge>
          {a.patient.no_show_flag && <Badge variant="danger">{t('appointments.no_show_warning')}</Badge>}
          {a.early_from_date && <Badge variant="warning">{t('appointments.early.moved_from', { date: a.early_from_date.slice(0, 10) })}</Badge>}
          {/* Owner walk 2026-10-31 (D3): a plan session reads with its number and plan. */}
          {planSession && planSession.number !== null && (
            <Badge variant="info">
              {planSession.of === null ? t('treatmentSessions.chip_plain', { number: planSession.number }) : t('treatmentSessions.chip', { number: planSession.number, total: planSession.of })} · {planSession.plan_number}
            </Badge>
          )}
          <IncompleteBadge patient={a.patient} />
        </div>
        {mode === 'view' && <AssignmentWorkflowPanel parentType="appointment" parentId={a.id} status={a.status} />}
        {mode === 'view' && canUpdate && appointmentsApi.offersCheckIn(next) && (
          <LiveFollowUpNote patientId={a.patient_id} providerId={a.provider_id} date={a.date.slice(0, 10) === localToday() ? localToday() : a.date.slice(0, 10)} />
        )}

        {/* 014 P4 (S008-5): the patient's alerts, where the front desk and the doctor already are. */}
        {PATIENT_ALERTS.map(({ key, field }) => {
          const items = a.patient[field];
          return items && items.length > 0 ? (
            <Alert key={key} variant="error">
              <span className="font-semibold">{t(key)}: </span>
              {items.join(', ')}
            </Alert>
          ) : null;
        })}
        {a.patient.medical_notes?.trim() && (
          <Alert variant="error">
            <span className="font-semibold">{t('patient_profile.alert_medical_notes')}: </span>
            {a.patient.medical_notes.trim()}
          </Alert>
        )}

        <DetailCard>
          <DetailRow label={t('appointments.date')} value={<span dir="ltr">{formatDay(a.date, i18n.language)}</span>} />
          <DetailRow label={t('appointments.time')} value={<span><TimeRange from={a.start_time} to={a.end_time} /> ({a.duration} {t('appointments.minutes')})</span>} />
          <DetailRow label={t('appointments.provider')} value={providerName(a.provider, i18n.language)} />
          <DetailRow label={t('appointments.room')} value={a.room?.name ?? t('appointments.no_room')} />
          <DetailRow
            label={t('appointments.patient')}
            value={
              <span className="flex flex-wrap items-center gap-ds-2">
                <span dir="ltr" className="tabular-nums">{a.patient.patient_number}</span>
                {can('patients', 'read') && (
                  <Link to={`/patients/${a.patient.id}`} className="text-primary underline-offset-2 hover:underline">
                    {t('appointments.open_profile')}
                  </Link>
                )}
                {/* 026 (D21, FR-048a): the one-click way in to finish an incomplete patient's details. */}
                {a.patient.details_incomplete && can('patients', 'update') && (
                  <Link to={`/patients/${a.patient.id}/edit?complete=1`} className="text-primary underline-offset-2 hover:underline">
                    {t('patients.complete_details')}
                  </Link>
                )}
              </span>
            }
          />
          <DetailRow label={t('add_patient.phone')} value={<span dir="ltr">{a.patient.phone}</span>} />
          <DetailRow label={t('appointments.source')} value={t(`appointments.sources.${a.source}`)} />
          {/* 021 R7 (MVP v1.16 §8 rule 14): the appointment's visit, for those who may read visits. */}
          {visit && (
            <DetailRow
              label={t('appointments.visit')}
              value={
                <span className="flex flex-wrap items-center gap-ds-2">
                  <span>{t('appointments.visit_line', { number: visit.encounter_number, status: t(`encounters.statuses.${visit.status}`) })}</span>
                  {canReadVisits && (
                    <Button size="sm" variant="ghost" className="h-auto p-0 font-normal text-primary underline-offset-2 hover:underline" onClick={() => openVisit(visit.id)}>
                      {t('appointments.actions.open_visit')}
                    </Button>
                  )}
                </span>
              }
            />
          )}
          {a.chief_complaint && <DetailRow label={t('appointments.chief_complaint')} value={a.chief_complaint} full />}
          {a.cancellation_reason && <DetailRow label={t('appointments.cancellation_reason')} value={a.cancellation_reason} full />}
        </DetailCard>

        {/* 020 (MVP v1.15 §9 rule 18): the intake the appointment carries — the front desk's only way to it. */}
        <AppointmentIntakeSection appointment={a} />

        {/* 053 phase 1b (MVP v1.51 §28 RX16–RX17): the front desk hands over the visit's prescription — print or send. */}
        {mode === 'view' && prescriptionsReady && prescriptionsReady.length > 0 && <PrescriptionReadyActions ready={prescriptionsReady} />}

        {mode === 'view' && actions}

        {mode === 'cancel' && (
          <form id="cancel-form" onSubmit={submitCancel} className="space-y-ds-3" noValidate>
            <SuggestedTextarea suggestions="cancellation_reason" required name="cancellation_reason" label={t('appointments.cancellation_reason')} value={reason} error={form.fieldErrors.cancellation_reason} onValueChange={setReason} rows={2} />
          </form>
        )}

        {mode === 'reschedule' && (
          <form id="reschedule-form" onSubmit={submitReschedule} className="space-y-ds-3" noValidate>
            <div className="grid grid-cols-1 gap-ds-4 md:grid-cols-2">
              <Input type="date" name="date" dir="ltr" required label={t('appointments.new_date')} value={newDate} error={form.fieldErrors.date} onChange={(e) => { setNewDate(e.target.value); setNewTime(''); }} />
              <Input name="reason" label={t('appointments.reason')} value={reason} onChange={(e) => setReason(e.target.value)} />
            </div>
            {form.fieldErrors.start_time && <Alert variant="error">{form.fieldErrors.start_time}</Alert>}
            {slots.length === 0 ? (
              <p className="text-sm text-text-secondary">{t('appointments.no_slots')}</p>
            ) : (
              <div className="flex flex-wrap gap-ds-2" role="radiogroup" aria-label={t('appointments.available_slots')}>
                {slots.map((s) => (
                  <Button key={s.start_time} size="sm" variant={newTime === s.start_time ? 'primary' : 'secondary'} role="radio" aria-checked={newTime === s.start_time} onClick={() => setNewTime(s.start_time)}>
                    <span dir="ltr">{fmt(s.start_time)}</span>
                  </Button>
                ))}
              </div>
            )}
          </form>
        )}
      </div>

      {canRemind && remindingId === a.id && (
        <SendMessageDialog
          open
          patient={{ id: a.patient.id, name: patientLabel.trim() }}
          presetType="appointment_reminder"
          related={{ type: 'appointment', id: a.id }}
          contextLabel={t('messages.context.appointment', { number: a.appointment_number, date: formatDay(a.date, i18n.language), time: fmt(a.start_time) })}
          onClose={() => setRemindingId(null)}
        />
      )}
      {/* 039: after the payment dialog the appointment is read again — paid per the clinic's rule, it is in the waiting room. */}
      {payingId && (
        <PaymentDialog
          open
          invoiceId={payingId}
          ticketVisit={{ ticketNumber: a.ticket_number, room: a.room?.name }}
          onClose={() => {
            setPayingId(null);
            void appointmentsApi.get(a.id).then(onChanged, () => undefined);
          }}
        />
      )}
      {completingWithoutVisit && (
        <Suspense fallback={null}>
          <CompleteWithoutVisitDialog
            complete={(reason) => appointmentsApi.complete(a.id, reason)}
            patientName={patientLabel.trim()}
            onClose={() => setCompletingWithoutVisit(false)}
            onCompleted={(updated) => {
              setCompletingWithoutVisit(false);
              onChanged(updated);
            }}
          />
        </Suspense>
      )}
      {admitting && (
        <Suspense fallback={null}>
          <AdmitUnpaidDialog
            admit={(reason) => appointmentsApi.admitUnpaid(a.id, reason)}
            patientName={patientLabel.trim()}
            onClose={() => setAdmitting(false)}
            onAdmitted={(updated) => {
              setAdmitting(false);
              onChanged(updated);
            }}
          />
        </Suspense>
      )}
    </Modal>
  );
}

export default AppointmentDialog;
