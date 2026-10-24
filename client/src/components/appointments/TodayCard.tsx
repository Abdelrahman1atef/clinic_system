import { Suspense, lazy, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Activity, Banknote, CalendarPlus, CheckCircle2, DoorOpen, HeartPulse, LogIn, Pill, Receipt, ShieldAlert, Stethoscope, User, UserX } from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as patientsApi from '../../api/patients';
import * as invoicesApi from '../../api/invoices';
import { intakeApi, type Intake } from '../../api/intake';
import { isApiError } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { usePermissions } from '../../hooks/usePermissions';
import { useFormatTime } from '../../utils/time';
import { localToday } from '../../utils/date';
import { Badge, Button, cn, useToast } from '../ui';
import { IntakeDialog } from '../intake/IntakeDialog';
import { PaymentDialog } from '../billing/PaymentDialog';
import { canRecordOnAppointment } from '../intake/intake';
import { startVisitFromAppointment } from '../encounters/startVisit';
import { CATEGORY_TONE, rowCategoryOf, typeShownBy } from '../encounters/visitCategory';
import { VisitCategoryBadge } from '../encounters/VisitCategoryBadge';
import { INVOICE_STATUS_VARIANT, invoicePath } from '../billing/status';
import { billingChip } from '../billing/visitBilling';
import { cardPatientName, cardProviderName, timerOf } from './todayGroups';
import { checkedInMessageKey } from './checkIn';
import { IncompleteBadge } from '../patients/IncompleteBadge';

// 039: opened rarely — its own chunk keeps the clinic's first download within its budget.
const AdmitUnpaidDialog = lazy(() => import('./AdmitUnpaidDialog'));

export interface TodayCardProps {
  card: appointmentsApi.TodayCard;
  /** The board's day (YYYY-MM-DD): check-in and the desk's intake are for today's appointments only. */
  boardDate: string;
  /** The clock the timers read (ms). */
  now: number;
  /** Name the provider on the card — when no column names them (stacked and compact layouts). */
  showProvider?: boolean;
  /** After an action changed the appointment: the board reloads at once. */
  onChanged: () => void;
  /** Opens the appointment (the Today page: the appointment dialog). */
  onOpen?: (card: appointmentsApi.TodayCard) => void;
  /**
   * Reception notes N11/N19: another day on the dashboard's waiting room is for looking up — no check-in, intake, no-show,
   * visit start, payment, invoice or booking from it; opening the visit, the invoice or the patient file stays.
   */
  readOnly?: boolean;
}

/** 037 (MVP v1.33 §8 rule 21): the check-in invoice's chip — *Paid*, *Part paid*, *To pay* (issued, nothing paid) or *Draft*. */
const checkInChipOf = (status: string, t: (key: string) => string): { label: string; variant: 'success' | 'warning' | 'neutral' } | null => {
  if (status === 'paid') return { label: t('today.checkin_chip.paid'), variant: 'success' };
  if (status === 'partially_paid') return { label: t('today.checkin_chip.part_paid'), variant: 'warning' };
  if (status === 'issued' || status === 'overdue') return { label: t('today.checkin_chip.to_pay'), variant: 'warning' };
  if (status === 'draft') return { label: t('today.checkin_chip.draft'), variant: 'neutral' };
  return null;
};

const ALERTS = [
  { key: 'allergies', icon: ShieldAlert },
  { key: 'chronic', icon: HeartPulse },
  { key: 'medications', icon: Pill },
  { key: 'no_show', icon: UserX },
] as const;

/**
 * 021 ui §4 (FR-018): one appointment on the Today board — time, patient, alert icons, room, type, intake tick and the
 * running time — with the actions the user may take on it. The API enforces every rule again (§20).
 * 021 US16 (FR-107): coloured by visit category, which it also names (the type badge only when it says more).
 */
export function TodayCard({ card, boardDate, now, showProvider = false, onChanged, onOpen, readOnly = false }: TodayCardProps) {
  const { t, i18n } = useTranslation();
  const fmt = useFormatTime();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { can, canFully, isProvider } = usePermissions();
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false); // a double click sends one request
  // The invoice the payment dialog is open on: the visit's, or (037) the appointment's check-in invoice.
  const [payingId, setPayingId] = useState<string | null>(null);
  const [intake, setIntake] = useState<{ open: boolean; initial: Intake | null }>({ open: false, initial: null });
  const [admitting, setAdmitting] = useState(false);

  const { appointment, encounter } = card;
  const name = cardPatientName(card, i18n.language);
  const own = card.provider.id === user?.id;
  const today = localToday();
  const isToday = boardDate === today;
  const status = appointment.status;
  const timer = timerOf(card, now);

  const writable = !readOnly;
  const mayUpdate = writable && can('appointments', 'update') && (own || canFully('appointments', 'update'));
  // 039 (MVP v1.35 §8 rule 22): never on a patient paying at the desk — the payment or *Let in without payment* admits them.
  const showCheckIn = mayUpdate && isToday && appointmentsApi.offersCheckIn(status);
  const showNoShow = mayUpdate && appointmentsApi.canTransition(status, 'no_show');
  const showIntake = writable && canRecordOnAppointment(can, { status, date: boardDate }, today);
  // §9 rule 8: only providers open visits — their own patients, or any with full appointment access.
  const showStart =
    writable && isProvider && can('encounters', 'create') && (own || canFully('appointments', 'read')) && (status === 'checked_in' || (status === 'in_progress' && !encounter));
  const showOpenVisit =
    encounter?.status === 'in_progress' && can('encounters', 'read') && (own || canFully('encounters', 'read') || canFully('encounters', 'record_findings'));
  // 022 US2: a completed visit's invoice — the chip and *Open invoice*, or *Create invoice* when it has none (`null`; absent = unknown).
  const canReadInvoices = can('invoices', 'read');
  const showOpenInvoice = status === 'completed' && !!encounter && canReadInvoices && !!card.invoice;
  // MVP v1.17 §12 rule 27 (revised 2026-10-08): a visit with no invoice is *No charge* (a neutral chip, no *Create invoice* — the
  // visit page keeps that for charging anyway) or *Not invoiced* (a warning chip and *Create invoice*).
  const billing = status === 'completed' && !!encounter && canReadInvoices && !card.invoice ? (card.billing_state ?? null) : null;
  const chip = billing ? billingChip(billing, t) : null;
  const showCreateInvoice = writable && status === 'completed' && !!encounter && canReadInvoices && can('invoices', 'create') && card.invoice === null && billing?.state !== 'no_charge';
  // 022 US3: *Record payment* on a completed card whose invoice is issued and still has a balance — two clicks with *Save*.
  // Reception notes N18 (2026-10-22): a finished visit's *draft* gets *Take payment* too — the dialog shows its lines, issues it
  // (Invoices Create, §12 rule 17) and records the payment, so the front desk never leaves the waiting room to collect.
  const payDraft = showOpenInvoice && card.invoice?.status === 'draft' && can('invoices', 'create');
  const showPay =
    writable &&
    showOpenInvoice &&
    can('payments', 'create') &&
    !!card.invoice &&
    (payDraft || (['issued', 'partially_paid', 'overdue'].includes(card.invoice.status) && Number(card.invoice.patient_balance) > 0));
  const showFollowUp = writable && status === 'completed' && !!encounter?.follow_up_needed && can('appointments', 'create');
  // 037 (MVP v1.33 §8 rule 21, §12 rule 28; owner decision D4): the consultation paid at reception. *Check in and pay* = check-in,
  // the appointment's check-in invoice and the payment dialog (review, issue, pay); the card then shows the check-in invoice's chip
  // (doctors included — the state only) and *Take payment* while it is a draft or still owes.
  const checkInInvoice = card.checkin_invoice ?? null;
  const mayCollect = writable && isToday && can('invoices', 'create') && can('payments', 'create');
  const showCheckInPay = showCheckIn && mayCollect && !checkInInvoice && Number(card.consultation_fee ?? 0) > 0;
  const sameAsVisitInvoice = !!checkInInvoice && showOpenInvoice && card.invoice?.id === checkInInvoice.id;
  const checkInChip = canReadInvoices && checkInInvoice && !sameAsVisitInvoice ? checkInChipOf(checkInInvoice.status, t) : null;
  // 039 (MVP v1.35 §8 rule 22): a patient paying at the desk — *Take payment* (the check-in invoice, prepared when there is none yet)
  // and *Let in without payment* (Appointments Update, with a reason); the card moves to *Waiting* once the payment admits them.
  const atDesk = status === 'awaiting_payment';
  const deskInvoiceOwes = !!checkInInvoice && ['issued', 'partially_paid', 'overdue'].includes(checkInInvoice.status);
  const showDeskPay = atDesk && writable && isToday && can('payments', 'create') && (deskInvoiceOwes || can('invoices', 'create'));
  const showLetIn = atDesk && mayUpdate && isToday;
  const showCheckInTakePay =
    writable &&
    !atDesk &&
    !!checkInInvoice &&
    !sameAsVisitInvoice &&
    can('payments', 'create') &&
    (checkInInvoice.status === 'draft'
      ? can('invoices', 'create')
      : ['issued', 'partially_paid', 'overdue'].includes(checkInInvoice.status) && Number(checkInInvoice.patient_balance ?? 0) > 0);

  const act = async (key: string, fn: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  const checkIn = () =>
    act('check_in', async () => {
      const updated = await appointmentsApi.checkIn(appointment.id);
      // 039: the answer says whether the patient went to the waiting room or waits at the desk to pay.
      toast.show({ variant: 'success', message: t(checkedInMessageKey(updated.status), { name }) });
      onChanged();
    });

  // 039 (MVP v1.35 §8 rule 22): the check-in invoice the card knows, else a new one (Invoices Create), then the payment dialog.
  const takeDeskPayment = () =>
    act('desk_pay', async () => {
      setPayingId(checkInInvoice?.id ?? (await appointmentsApi.checkInInvoice(appointment.id)).invoice.id);
    });

  const checkInAndPay = () =>
    act('check_in_pay', async () => {
      await appointmentsApi.checkIn(appointment.id);
      // The patient is checked in whatever happens next: a closed dialog leaves a draft the card offers to *Take payment* for.
      // 039: the board reloads when the dialog closes — reloading now would move the card to another group (a new card) and lose
      // the dialog that is about to open.
      try {
        const { invoice } = await appointmentsApi.checkInInvoice(appointment.id);
        setPayingId(invoice.id);
      } catch (err) {
        onChanged();
        throw err;
      }
    });

  const noShow = () =>
    act('no_show', async () => {
      await appointmentsApi.noShow(appointment.id);
      toast.show({ variant: 'success', message: t('today.no_show_done', { name }) });
      onChanged();
    });

  const recordIntake = () =>
    act('intake', async () => {
      const initial = card.has_intake ? await intakeApi.getForAppointment(appointment.id) : null;
      setIntake({ open: true, initial });
    });

  const startVisit = () =>
    act('start', async () => {
      navigate(`/encounters/${await startVisitFromAppointment(appointment.id)}?from=today`);
    });

  const createInvoice = () =>
    act('invoice', async () => {
      if (!encounter) return;
      navigate(invoicePath((await invoicesApi.forEncounter(encounter.id)).id));
    });

  const bookFollowUp = () =>
    act('follow_up', async () => {
      const patient = await patientsApi.get(card.patient.id);
      navigate('/appointments', {
        state: { bookPatient: patient, date: encounter?.follow_up_date ?? undefined, providerId: card.provider.id, type: 'follow_up' },
      });
    });

  // 021 US16 (FR-107): the row's colour and label — the visit category, or Emergency for an emergency booking.
  const category = rowCategoryOf(appointment.type, card.visit_category);
  const showType = !category || typeShownBy(category) !== appointment.type;

  return (
    <article
      aria-label={`${fmt(appointment.start_time)} · ${name}`}
      data-category={category ?? undefined}
      className={cn('space-y-ds-2 rounded-md border border-border p-ds-3 shadow-xs', category ? CATEGORY_TONE[category].row : 'bg-surface')}
    >
      {/* Owner 2026-10-24: one row on a wide board — who and where the patient is at the start, the actions at the end; each part
          wraps on its own when the board is narrow. */}
      <div className="flex flex-wrap items-center justify-between gap-x-ds-4 gap-y-ds-2">
        <div className="flex min-w-0 flex-wrap items-center gap-x-ds-3 gap-y-ds-1">
          <div className="flex flex-wrap items-center gap-ds-2">
            <span dir="ltr" className="text-sm font-semibold tabular-nums text-text">{fmt(appointment.start_time)}</span>
            {onOpen ? (
              <Button variant="ghost" size="sm" className="h-auto p-0 font-semibold text-text underline-offset-2 hover:underline" onClick={() => onOpen(card)}>
                {name}
              </Button>
            ) : (
              <span className="font-semibold text-text">{name}</span>
            )}
            <span className="flex items-center gap-ds-1 text-danger">
              {ALERTS.filter(({ key }) => card.patient.alert_flags[key]).map(({ key, icon: Icon }) => (
                <Icon key={key} className="h-4 w-4" role="img" aria-label={t(`today.alerts.${key}`)} />
              ))}
            </span>
            {card.has_intake && <CheckCircle2 className="h-4 w-4 text-success" role="img" aria-label={t('today.intake_recorded')} />}
            <IncompleteBadge patient={card.patient} />
          </div>

          <div className="flex flex-wrap items-center gap-ds-2 text-sm text-text-secondary">
            <span dir="ltr" className="tabular-nums">{card.patient.patient_number}</span>
            {card.room && <span>{card.room.name}</span>}
            {showProvider && <span>{cardProviderName(card.provider, i18n.language)}</span>}
            {category && <VisitCategoryBadge category={category} />}
            {showType && <Badge variant="secondary">{t(`appointments.types.${appointment.type}`)}</Badge>}
            {showOpenInvoice && card.invoice && (
              <Badge variant={INVOICE_STATUS_VARIANT[card.invoice.status as invoicesApi.InvoiceStatus] ?? 'neutral'}>
                {t('today.invoice_chip', { status: t(`invoice.status.${card.invoice.status}`) })}
              </Badge>
            )}
            {chip && billing?.plan_invoice_id && (
              <Button
                variant="ghost"
                size="sm"
                className="h-auto p-0"
                aria-label={t('billing.no_charge.open_plan_invoice')}
                onClick={() => navigate(invoicePath(billing.plan_invoice_id!))}
              >
                <Badge variant={chip.variant}>{chip.label}</Badge>
              </Button>
            )}
            {chip && !billing?.plan_invoice_id && <Badge variant={chip.variant}>{chip.label}</Badge>}
            {checkInChip && <Badge variant={checkInChip.variant}>{checkInChip.label}</Badge>}
          </div>

          {timer && (
            <p
              className={cn('text-sm font-medium', timer.warning ? 'text-warning-text' : 'text-text-secondary')}
              data-warning={timer.warning ? 'true' : undefined}
            >
              {t(`today.${timer.kind}_for`, { count: timer.minutes })}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-ds-1">
          {showStart && (
            <Button size="sm" isLoading={busy === 'start'} onClick={() => void startVisit()}>
              <Stethoscope className="h-4 w-4" aria-hidden="true" />
              {t('appointments.actions.start_visit')}
            </Button>
          )}
          {showOpenVisit && encounter && (
            <Button size="sm" onClick={() => navigate(`/encounters/${encounter.id}?from=today`)}>
              <Stethoscope className="h-4 w-4" aria-hidden="true" />
              {t('appointments.actions.open_visit')}
            </Button>
          )}
          {showCheckInPay && (
            <Button size="sm" isLoading={busy === 'check_in_pay'} onClick={() => void checkInAndPay()}>
              <Banknote className="h-4 w-4" aria-hidden="true" />
              {t('today.actions.check_in_and_pay')}
            </Button>
          )}
          {showCheckIn && (
            <Button size="sm" variant={showCheckInPay ? 'secondary' : 'primary'} isLoading={busy === 'check_in'} onClick={() => void checkIn()}>
              <LogIn className="h-4 w-4" aria-hidden="true" />
              {t('appointments.actions.check_in')}
            </Button>
          )}
          {showCheckInTakePay && checkInInvoice && (
            <Button size="sm" onClick={() => setPayingId(checkInInvoice.id)}>
              <Banknote className="h-4 w-4" aria-hidden="true" />
              {t('payment.take')}
            </Button>
          )}
          {showDeskPay && (
            <Button size="sm" isLoading={busy === 'desk_pay'} onClick={() => void takeDeskPayment()}>
              <Banknote className="h-4 w-4" aria-hidden="true" />
              {t('payment.take')}
            </Button>
          )}
          {showLetIn && (
            <Button size="sm" variant="secondary" onClick={() => setAdmitting(true)}>
              <DoorOpen className="h-4 w-4" aria-hidden="true" />
              {t('appointments.admit_unpaid.action')}
            </Button>
          )}
          {showIntake && (
            <Button size="sm" variant="secondary" isLoading={busy === 'intake'} onClick={() => void recordIntake()}>
              <Activity className="h-4 w-4" aria-hidden="true" />
              {card.has_intake ? t('intake.edit') : t('intake.record')}
            </Button>
          )}
          {showNoShow && (
            <Button size="sm" variant="secondary" isLoading={busy === 'no_show'} onClick={() => void noShow()}>
              <UserX className="h-4 w-4" aria-hidden="true" />
              {t('appointments.actions.no_show')}
            </Button>
          )}
          {showOpenInvoice && card.invoice && (
            <Button size="sm" onClick={() => navigate(invoicePath(card.invoice!.id))}>
              <Receipt className="h-4 w-4" aria-hidden="true" />
              {t('today.actions.open_invoice')}
            </Button>
          )}
          {showPay && (
            <Button size="sm" onClick={() => setPayingId(card.invoice!.id)}>
              <Banknote className="h-4 w-4" aria-hidden="true" />
              {payDraft ? t('payment.take') : t('payment.record')}
            </Button>
          )}
          {showCreateInvoice && (
            <Button size="sm" isLoading={busy === 'invoice'} onClick={() => void createInvoice()}>
              <Receipt className="h-4 w-4" aria-hidden="true" />
              {t('today.actions.create_invoice')}
            </Button>
          )}
          {showFollowUp && (
            <Button size="sm" variant="secondary" isLoading={busy === 'follow_up'} onClick={() => void bookFollowUp()}>
              <CalendarPlus className="h-4 w-4" aria-hidden="true" />
              {t('today.actions.book_follow_up')}
            </Button>
          )}
          {can('patients', 'read') && (
            <Button size="sm" variant="ghost" onClick={() => navigate(`/patients/${card.patient.id}`)}>
              <User className="h-4 w-4" aria-hidden="true" />
              {t('today.actions.open_patient')}
            </Button>
          )}
        </div>
      </div>

      {/* 039: the board reloads when the dialog closes (not on save) — a paid patient's card moves to *Waiting*, which would unmount
          the dialog and its receipt step if it happened while it is still open. */}
      {payingId && (
        <PaymentDialog
          open
          invoiceId={payingId}
          onClose={() => {
            setPayingId(null);
            onChanged();
          }}
        />
      )}

      {admitting && (
        <Suspense fallback={null}>
          <AdmitUnpaidDialog
            admit={(reason) => appointmentsApi.admitUnpaid(appointment.id, reason)}
            patientName={name}
            onClose={() => setAdmitting(false)}
            onAdmitted={() => {
              setAdmitting(false);
              toast.show({ variant: 'success', message: t('today.admitted_unpaid', { name }) });
              onChanged();
            }}
          />
        </Suspense>
      )}

      {intake.open && (
        <IntakeDialog
          open
          onClose={() => setIntake({ open: false, initial: null })}
          target={{ kind: 'appointment', id: appointment.id }}
          patient={{ id: card.patient.id, name }}
          initial={intake.initial}
          onSaved={() => {
            setIntake({ open: false, initial: null });
            onChanged();
          }}
        />
      )}
    </article>
  );
}

export default TodayCard;
