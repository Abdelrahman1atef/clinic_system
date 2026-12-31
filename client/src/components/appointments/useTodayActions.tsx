import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  Activity, Banknote, CalendarPlus, CheckCircle2, DoorOpen, LogIn, Megaphone, Printer, Receipt, RotateCcw, Send, Stethoscope, Ticket, User, UserX, type LucideIcon,
} from 'lucide-react';
import * as appointmentsApi from '../../api/appointments';
import * as encountersApi from '../../api/encounters';
import * as patientsApi from '../../api/patients';
import * as invoicesApi from '../../api/invoices';
import type { PaymentRow } from '../../api/payments';
import { intakeApi, type Intake } from '../../api/intake';
import { prescriptionsApi } from '../../api/prescriptions';
import { isApiError, isSetupRefusal } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { holdBoard } from './boardHold';
import { usePermissions } from '../../hooks/usePermissions';
import { localToday } from '../../utils/date';
import { formatMoney } from '../../utils/money';
import { Button, Modal, Textarea, useToast, type BadgeVariant } from '../ui';
import { canRecordOnAppointment } from '../intake/intake';
import { startVisitFromAppointment } from '../encounters/startVisit';
import { printFailureKey } from '../printing/printFailure';
import { INVOICE_STATUS_VARIANT, invoicePath } from '../billing/status';
import { billingChip } from '../billing/visitBilling';
import { followUpChipOf } from './FollowUpBasisNote';
import { cardPatientName } from './todayGroups';
import { checkedInMessageKey } from './checkIn';
import { useSecondArrival } from './useSecondArrival';
import { EarlyActionConfirm } from './EarlyActionConfirm';

// 039: opened rarely — its own chunk keeps the clinic's first download within its budget.
const AdmitUnpaidDialog = lazy(() => import('./AdmitUnpaidDialog'));
// 041: the payment and intake dialogs open on demand — their own chunks keep the first download within its budget.
const PaymentDialog = lazy(() => import('../billing/PaymentDialog'));
const VisitInvoicesDialog = lazy(() => import('../billing/VisitInvoicesDialog'));
const IntakeDialog = lazy(() => import('../intake/IntakeDialog'));
// 053 phase 1b (RX17): *Send prescription* from the board — its own chunk too.
const PrescriptionSendDialog = lazy(() => import('../prescriptions/SendDialog'));

/** One action a Today card offers — the card draws it as a button, the waiting-room table (041) as an icon. */
export interface TodayAction {
  key: string;
  label: string;
  icon: LucideIcon;
  run: () => void;
  busy: boolean;
  /** How the card draws it. */
  variant: 'primary' | 'secondary' | 'ghost';
  /** 041: the table shows it as an icon button; the rest go under *More*. */
  primary: boolean;
}

export interface TodayChip {
  label: string;
  variant: BadgeVariant;
  /** 054: the reason behind it (a tooltip). */
  title?: string;
}

export interface TodayActionsOptions {
  /** The board's day (YYYY-MM-DD): check-in and the desk's intake are for today's appointments only. */
  boardDate: string;
  clinicToday?: string;
  /** After an action changed the appointment: the board reloads at once. */
  onChanged: () => void;
  /**
   * Another day on the dashboard's waiting room (reception notes N11/N19; v1.52 §8 rule 27, amended by the owner's report
   * 2026-12-23): *Open visit* of a visit that exists or of an arrival that never got one, *Close visit*, the invoice, receipt
   * and prescription look-ups and *Patient file* — nothing that checks in, calls, takes money, records intake, marks a no-show
   * or books.
   */
  readOnly?: boolean;
  waitingRoom?: boolean;
}

/** 037 (MVP v1.33 §8 rule 21): the check-in invoice's chip — *Paid*, *Part paid*, *To pay* (issued, nothing paid) or *Draft*. */
const checkInChipOf = (status: string, t: (key: string) => string): TodayChip | null => {
  if (status === 'paid') return { label: t('today.checkin_chip.paid'), variant: 'success' };
  if (status === 'partially_paid') return { label: t('today.checkin_chip.part_paid'), variant: 'warning' };
  if (status === 'issued' || status === 'overdue') return { label: t('today.checkin_chip.to_pay'), variant: 'warning' };
  if (status === 'draft') return { label: t('today.checkin_chip.draft'), variant: 'neutral' };
  return null;
};

/**
 * 041 (MVP v1.40 §8 rule 27): what a Today card lets the user do — decided once for the cards and the waiting-room table, so the
 * two never offer different actions. Built from 021's card (FR-018) with 022, 037 and 039's billing actions; the API enforces
 * every rule again (§20). Returns the ordered actions, the payment chips and the dialogs the actions open.
 */
export function useTodayActions(card: appointmentsApi.TodayCard, { boardDate, clinicToday, onChanged, readOnly = false, waitingRoom = false }: TodayActionsOptions) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuth();
  const { can, canFully, isProvider } = usePermissions();
  const [busy, setBusy] = useState<string | null>(null);
  const running = useRef(false); // a double click sends one request
  // The invoice the payment dialog is open on: the visit's, or (037) the appointment's check-in invoice.
  const [payingId, setPayingId] = useState<string | null>(null);
  // Bug D8: while the payment dialog is open the board does not reload (see boardHold.ts); closing it reloads.
  useEffect(() => (payingId ? holdBoard() : undefined), [payingId]);
  const [intake, setIntake] = useState<{ open: boolean; initial: Intake | null }>({ open: false, initial: null });
  const [admitting, setAdmitting] = useState(false);
  // 046 (MVP v1.44 §8 rule 29): a no-show before the appointment's time waits for the desk's confirmation.
  const [confirmNoShow, setConfirmNoShow] = useState(false);
  // 051 (MVP v1.49 §8 rule 27): *Close visit* from the row waits for the doctor's confirmation, as on the visit page.
  const [confirmClose, setConfirmClose] = useState(false);
  // #538: a visit with nothing recorded is closed with a reason - the row asks for it once the server refuses without one.
  const [needsCloseReason, setNeedsCloseReason] = useState(false);
  const [emptyCloseReason, setEmptyCloseReason] = useState('');
  // 059 (MVP §9 rule 25): *Reopen visit* from a *Closed visits* row waits for the same confirmation as the visit page.
  const [confirmReopen, setConfirmReopen] = useState(false);
  // Audit T2-4 (D21): the reason a completed visit is reopened (3-300 characters).
  const [reopenReason, setReopenReason] = useState('');
  // 053 phase 1b (RX17): the issued prescription *Send prescription* is open on.
  const [sendingRx, setSendingRx] = useState<{ id: string; number: string | null } | null>(null);
  const [receipts, setReceipts] = useState<{ payments: PaymentRow[] } | null>(null);
  const [invoiceListOpen, setInvoiceListOpen] = useState(false);

  const { appointment, encounter } = card;
  const currency = user?.organization?.currency ?? 'SAR';
  const name = cardPatientName(card, i18n.language);
  const own = card.provider.id === user?.id;
  const today = clinicToday ?? localToday();
  const isToday = boardDate === today;
  const status = appointment.status;

  const writable = !readOnly;
  const mayUpdate = writable && can('appointments', 'update') && (own || canFully('appointments', 'update'));
  // 049 (MVP v1.47 §8 rule 22, §5 SR5): the doctor's fee for this visit is not set while the clinic collects first — the check-in
  // would be refused, so the card says why instead of offering it; who may set fees gets *Set the fee* (their row in Billing settings).
  const feeMissing = card.fee_missing === true && isToday && appointmentsApi.offersCheckIn(status);
  const showSetFee = writable && feeMissing && can('billing_settings', 'write');
  // 039 (MVP v1.35 §8 rule 22): never on a patient paying at the desk — the payment or *Let in without payment* admits them.
  const showCheckIn = mayUpdate && isToday && appointmentsApi.offersCheckIn(status) && !feeMissing;
  const showNoShow = mayUpdate && appointmentsApi.canTransition(status, 'no_show');
  const showIntake = writable && canRecordOnAppointment(can, { status, date: boardDate }, today);
  // 051 (MVP v1.49 §8 rule 27): one *Open visit*. It starts the visit of a checked-in patient (or resumes its open one) — §9
  // rule 8: providers only, their own patients or any with full appointment access —, opens an in-progress visit, and opens a
  // completed one read-only (Encounters Read with its scope). Never while the patient pays at the desk (rule 22) — the card's
  // visit is never a cancelled one. Another day's board opens a visit that exists (reception notes N11/N19, v1.52), and since the
  // owner's report 2026-12-23 also an arrival that never got one: a clinic day does not close the way the software's does — a
  // patient added at 23:50 and seen after midnight, the paperwork finished the next morning — and the server already accepts it
  // (`createEncounter` takes a `checked_in` appointment of any date). Check-in, payment, call, intake, no-show and booking stay
  // today's only, because those act on a day rather than open a record that was missed.
  const atDesk = status === 'awaiting_payment';
  const mayStartHere = writable || (status === 'checked_in' && !encounter);
  const mayStart =
    mayStartHere && isProvider && can('encounters', 'create') && (own || canFully('appointments', 'read')) && (status === 'checked_in' || (status === 'in_progress' && !encounter));
  const mayOpenInProgress =
    encounter?.status === 'in_progress' && can('encounters', 'read') && (own || canFully('encounters', 'read') || canFully('encounters', 'record_findings'));
  const mayOpenCompleted = encounter?.status === 'completed' && can('encounters', 'read') && (own || canFully('encounters', 'read'));
  const openVisitMode: 'start' | 'open' | null = atDesk ? null : mayStart ? 'start' : mayOpenInProgress || mayOpenCompleted ? 'open' : null;
  // 051 (§8 rule 27, §9 rule 8): *Close visit* — the §9 completion of an in-progress visit from the row, after a confirmation, by
  // a provider with Encounters Update and its scope. Not *Treatment finished* (§9 rule 24): the case stays open. v1.52 (clinic
  // feedback 2026-10-30): another day's board offers it too — a visit left open that day is closed from its own list.
  const showCloseVisit =
    isProvider && encounter?.status === 'in_progress' && can('encounters', 'update') && (own || canFully('encounters', 'update'));
  // 059 (§9 rule 25): the visit's own doctor — or full Encounters Update — reopens a completed visit, at any time.
  const showReopenVisit = writable && encounter?.status === 'completed' && can('encounters', 'update') && (own || canFully('encounters', 'update'));
  // 073 (MVP §8 rule 26): recall stays available after the visit starts, under Appointments Update.
  const showCall = mayUpdate && isToday && (status === 'checked_in' || status === 'in_progress');
  // 022 US2: a completed visit's invoice — the chip and *Open invoice*, or *Create invoice* when it has none (`null`; absent = unknown).
  const canReadInvoices = can('invoices', 'read');
  const mayReadRowInvoice = canReadInvoices && (own || canFully('invoices', 'read'));
  // 052 (MVP v1.50 §8 rules 21, 27; §12 rule 38): an open visit whose doctor sent the bill — *Bill sent* with its state, *Open invoice*
  // and *Take payment* (a draft is reviewed and issued in the payment dialog). The appointment stays In progress until *Close visit*;
  // the consultation paid at check-in (`source: check_in`) keeps its own chip.
  const sentBill = status === 'in_progress' && encounter?.status === 'in_progress' && card.invoice?.source === 'visit';
  const showOpenInvoice = (status === 'completed' || sentBill) && !!encounter && canReadInvoices && !!card.invoice;
  // MVP v1.17 §12 rule 27 (revised 2026-10-08): a visit with no invoice is *No charge* or *Not invoiced* (with *Create invoice*).
  const billing = status === 'completed' && !!encounter && canReadInvoices && !card.invoice ? (card.billing_state ?? null) : null;
  const chip = billing ? billingChip(billing, t) : null;
  const showCreateInvoice = writable && status === 'completed' && !!encounter && canReadInvoices && can('invoices', 'create') && card.invoice === null && billing?.state !== 'no_charge';
  // 022 US3 + reception notes N18: *Record payment* / *Take payment* on a completed card whose invoice still has a balance or is a draft.
  const payDraft = showOpenInvoice && card.invoice?.status === 'draft' && can('invoices', 'create');
  const showPay =
    writable &&
    showOpenInvoice &&
    can('payments', 'create') &&
    !!card.invoice &&
    (payDraft || (['issued', 'partially_paid', 'overdue'].includes(card.invoice.status) && Number(card.invoice.patient_balance) > 0));
  const showFollowUp = writable && status === 'completed' && !!encounter?.follow_up_needed && can('appointments', 'create');
  // 037 (MVP v1.33 §8 rule 21, §12 rule 28; owner decision D4): the consultation paid at reception.
  const checkInInvoice = card.checkin_invoice ?? null;
  const mayCollect = writable && isToday && can('invoices', 'create') && can('payments', 'create');
  const fee = card.consultation_fee;
  const freeFollowUp = card.visit_category === 'follow_up' && fee != null && Number(fee) === 0;
  const showCheckInPay = showCheckIn && mayCollect && !checkInInvoice && (Number(fee ?? 0) > 0 || freeFollowUp);
  const sameAsVisitInvoice = !!checkInInvoice && showOpenInvoice && card.invoice?.id === checkInInvoice.id;
  const checkInChip = canReadInvoices && checkInInvoice && !sameAsVisitInvoice ? checkInChipOf(checkInInvoice.status, t) : null;
  // 039 (MVP v1.35 §8 rule 22): a patient paying at the desk — *Take payment* and *Let in without payment*.
  const deskInvoiceOwes = !!checkInInvoice && ['issued', 'partially_paid', 'overdue'].includes(checkInInvoice.status);
  const showDeskPay = atDesk && writable && isToday && can('payments', 'create') && (deskInvoiceOwes || can('invoices', 'create'));
  // 046 (rule 28): an arrival on another day than booked is paid before the visit — never let in without payment.
  const showLetIn = atDesk && mayUpdate && isToday && !appointment.early_from_date;
  const showCheckInTakePay =
    writable &&
    !atDesk &&
    !!checkInInvoice &&
    !sameAsVisitInvoice &&
    can('payments', 'create') &&
    (checkInInvoice.status === 'draft'
      ? can('invoices', 'create')
      : ['issued', 'partially_paid', 'overdue'].includes(checkInInvoice.status) && Number(checkInInvoice.patient_balance ?? 0) > 0);
  const openInvoiceId = !waitingRoom && showOpenInvoice ? card.invoice?.id : undefined;
  const checkInDraftNothingDue = checkInInvoice?.status === 'draft' && Number(checkInInvoice.patient_balance) === 0;
  const showVisitInvoices = waitingRoom && mayReadRowInvoice && !!(encounter || checkInInvoice);
  const showReceipt = waitingRoom && mayReadRowInvoice && can('payments', 'read') && !!(encounter || checkInInvoice?.status === 'paid');
  // v1.73.3 (owner decision): the visit ticket comes from the arrival, not from an invoice - a patient who has taken a queue number
  // can print one whether he paid, still owes, was discounted to zero or is a free follow-up. It prints no payment and no collection
  // number, so it needs the same grants as the collection ticket: Invoices Read (the amount on it) and Payments Read (its audit).
  const showVisitTicket = mayReadRowInvoice && can('payments', 'read') && appointment.ticket_number != null;
  // 053 phase 1b (MVP v1.51 §28 RX16–RX17, SC-006): the visit's issued prescriptions — *Prescription ready* with *Print* (each, in
  // order) and *Send* (the latest; Messages Send too). The server already narrowed the list to what the reader may print.
  const readyRx = card.prescriptions_ready ?? [];
  const latestRx = readyRx[readyRx.length - 1] ?? null;
  const showRxPrint = readyRx.length > 0 && can('prescriptions', 'print');
  const showRxSend = writable && showRxPrint && !!latestRx && can('messages', 'send');

  const act = async (key: string, fn: () => Promise<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(key);
    try {
      await fn();
    } catch (err) {
      // 049 (MVP v1.47 §5 SR4): a setup refusal has its own toast (with *Fix it*) — and the board reads the fees again.
      // #1185: a print that did not reach a printer says so, in words the desk can act on - the row's ticket and receipt prints
      // used to end here as nothing at all.
      const failure = printFailureKey(err);
      if (isSetupRefusal(err)) onChanged();
      else if (failure !== null) toast.show({ variant: 'warning', message: t(failure) });
      else toast.show({ variant: 'error', message: isApiError(err) ? err.message : t('errors.unexpected') });
    } finally {
      running.current = false;
      setBusy(null);
    }
  };

  // 067 (MVP v1.66 §8 rule 33): a patient already checked in today is checked in again only once the desk confirms it.
  const second = useSecondArrival();
  const checkIn = (confirmSecondArrival = false) =>
    act('check_in', async () => {
      let updated: Awaited<ReturnType<typeof appointmentsApi.checkIn>>;
      try {
        updated = await (confirmSecondArrival ? appointmentsApi.checkIn(appointment.id, { confirmSecondArrival }) : appointmentsApi.checkIn(appointment.id));
      } catch (err) {
        if (second.intercept(err, () => void checkIn(true), name)) return;
        throw err;
      }
      // 039: the answer says whether the patient went to the waiting room or waits at the desk to pay.
      toast.show({ variant: 'success', message: t(checkedInMessageKey(updated.status), { name }) });
      onChanged();
    });

  // 039 (MVP v1.35 §8 rule 22): the check-in invoice the card knows, else a new one (Invoices Create), then the payment dialog.
  const takeDeskPayment = () =>
    act('desk_pay', async () => {
      setPayingId(checkInInvoice?.id ?? (await appointmentsApi.checkInInvoice(appointment.id)).invoice.id);
    });

  const checkInAndPay = (confirmSecondArrival = false) =>
    act('check_in_pay', async () => {
      try {
        await (confirmSecondArrival ? appointmentsApi.checkIn(appointment.id, { confirmSecondArrival }) : appointmentsApi.checkIn(appointment.id));
      } catch (err) {
        if (second.intercept(err, () => void checkInAndPay(true), name)) return;
        throw err;
      }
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

  const callPatient = () =>
    act('call', async () => {
      await appointmentsApi.call(appointment.id);
      toast.show({ variant: 'success', message: t('waiting.called_toast', { name }) });
      onChanged();
    });

  const noShow = (early = false) => {
    if (!early && appointmentsApi.notStartedNow(appointment, boardDate)) {
      setConfirmNoShow(true);
      return Promise.resolve();
    }
    return act('no_show', async () => {
      try {
        await appointmentsApi.noShow(appointment.id, early ? { early: true } : {});
      } catch (err) {
        // 046: the server's clock says the appointment has not started yet — ask, as the button would have.
        if (!early && isApiError(err) && err.status === 409 && appointmentsApi.needsEarlyConfirm(err.details)) {
          setConfirmNoShow(true);
          return;
        }
        throw err;
      }
      toast.show({ variant: 'success', message: t('today.no_show_done', { name }) });
      onChanged();
    });
  };

  const recordIntake = () =>
    act('intake', async () => {
      const initial = card.has_intake ? await intakeApi.getForAppointment(appointment.id) : null;
      setIntake({ open: true, initial });
    });

  // 051: *Open visit* — start (or resume on a 409) the visit of a checked-in patient; any other visit opens as it is.
  const openVisit = () =>
    act('open_visit', async () => {
      const id = openVisitMode === 'start' ? await startVisitFromAppointment(appointment.id) : encounter?.id;
      if (id) navigate(`/encounters/${id}?from=today`);
    });

  // 051 (MVP v1.49 §8 rule 27): *Close visit* from the row — the page's completion (billing draft, empty visit refused).
  // #538: an empty visit is refused once, with a field error asking for a reason; the same dialog then asks for it.
  const closeVisit = (reason?: string) =>
    act('close_visit', async () => {
      if (!encounter) return;
      try {
        await (reason ? encountersApi.complete(encounter.id, reason) : encountersApi.complete(encounter.id));
      } catch (err) {
        if (isApiError(err) && err.fieldErrors.reason) {
          setNeedsCloseReason(true);
          setConfirmClose(true);
          return;
        }
        throw err;
      }
      setNeedsCloseReason(false);
      setEmptyCloseReason('');
      toast.show({ variant: 'success', message: t('today.visit_closed', { name }) });
      onChanged();
    });

  const reopenVisit = () =>
    act('reopen_visit', async () => {
      if (!encounter) return;
      await encountersApi.reopen(encounter.id, reopenReason.trim());
      setReopenReason('');
      toast.show({ variant: 'success', message: t('today.visit_reopened', { name }) });
      onChanged();
    });

  const createInvoice = () =>
    act('invoice', async () => {
      if (!encounter) return;
      navigate(invoicePath((await invoicesApi.forEncounter(encounter.id)).id));
    });

  // 053 phase 1b (RX16): each issued prescription of the visit to the print dialog (the PDF code loads only now).
  const printPrescriptions = () =>
    act('rx_print', async () => {
      const { printPrescription } = await import('../prescriptions/print');
      for (const ready of readyRx) {
        const { letterhead, ...rx } = await prescriptionsApi.get(ready.id);
        await printPrescription(rx, letterhead);
      }
    });

  const bookFollowUp = () =>
    act('follow_up', async () => {
      const patient = await patientsApi.get(card.patient.id);
      navigate('/appointments', {
        state: { bookPatient: patient, date: encounter?.follow_up_date ?? undefined, providerId: card.provider.id, type: 'follow_up' },
      });
    });

  const printReceipt = async (paymentId: string) => {
    const [{ printPdf }, { buildPaymentTicketBlob }, { recordReportEvent }] = await Promise.all([
      import('../billing/reportHeaders'), import('../billing/ticketPdf'), import('../../api/report-events'),
    ]);
    await recordReportEvent({ kind: 'ticket', patient_id: card.patient.id, subject_id: paymentId, format: 'pdf' }).catch(() => undefined);
    await printPdf(() => buildPaymentTicketBlob({
      paymentId, copy: true, organization: user?.organization, rtl: i18n.language.startsWith('ar'), language: i18n.language, t,
    }));
  };

  // v1.73.3: the visit ticket of this arrival - every patient who has taken a queue number gets one, whatever he owes, zero included.
  const printVisitTicket = () =>
    act('visit_ticket', async () => {
      const [{ printPdf }, { buildVisitTicketBlob, visitTicketAmount }, { recordReportEvent }] = await Promise.all([
        import('../billing/reportHeaders'), import('../billing/ticketPdf'), import('../../api/report-events'),
      ]);
      await recordReportEvent({ kind: 'ticket', patient_id: card.patient.id, subject_id: appointment.id, format: 'pdf' }).catch(() => undefined);
      await printPdf(() => buildVisitTicketBlob({
        patient: card.patient,
        provider: card.provider,
        visit: { ticketNumber: appointment.ticket_number ?? null, room: card.room?.name ?? null, date: boardDate },
        amount: visitTicketAmount(card, currency),
        currency,
        organization: user?.organization, rtl: i18n.language.startsWith('ar'), language: i18n.language, t,
      }));
    });

  const openReceipts = () => act('receipt', async () => {
    const { paidReceiptPayments } = await import('./receiptPayments');
    const payments = await paidReceiptPayments(
      encounter?.id, checkInInvoice?.status === 'paid' ? checkInInvoice.id : undefined,
      canFully('payments', 'read') ? undefined : user?.id,
    );
    if (payments.length === 1) await printReceipt(payments[0].id);
    else setReceipts({ payments });
  });

  const entry = (key: string, label: string, icon: LucideIcon, run: () => void, variant: TodayAction['variant'], primary: boolean): TodayAction => ({
    key, label, icon, run, busy: busy === key, variant, primary,
  });

  // The card's order (021's, with 022, 037, 039 and 041's actions where they belong).
  const actions: TodayAction[] = [
    ...(showCall ? [entry('call', t('waiting.actions.call'), Megaphone, () => void callPatient(), 'secondary', true)] : []),
    ...(openVisitMode ? [entry('open_visit', t('appointments.actions.open_visit'), Stethoscope, () => void openVisit(), 'primary', true)] : []),
    ...(showCloseVisit ? [entry('close_visit', t('today.actions.close_visit'), CheckCircle2, () => setConfirmClose(true), 'secondary', true)] : []),
    ...(showReopenVisit ? [entry('reopen_visit', t('encounter.actions.reopen'), RotateCcw, () => setConfirmReopen(true), 'secondary', false)] : []),
    ...(showVisitTicket ? [entry('visit_ticket', t('waiting.actions.visit_ticket'), Ticket, () => void printVisitTicket(), 'secondary', true)] : []),
    ...(showReceipt ? [entry('receipt', t('waiting.actions.receipt'), Printer, () => void openReceipts(), 'secondary', true)] : []),
    ...(showCheckInPay ? [entry('check_in_pay', t(freeFollowUp ? 'today.actions.check_in_and_invoice' : 'today.actions.check_in_and_pay'), Banknote, () => void checkInAndPay(), 'primary', true)] : []),
    ...(showCheckIn ? [entry('check_in', t('appointments.actions.check_in'), LogIn, () => void checkIn(), showCheckInPay ? 'secondary' : 'primary', true)] : []),
    ...(showSetFee ? [entry('set_fee', t('setup.set_fee'), Banknote, () => navigate(`/admin/billing?provider=${card.provider.id}`), 'secondary', true)] : []),
    ...(showCheckInTakePay && checkInInvoice ? [entry('checkin_take_pay', t(checkInDraftNothingDue ? 'payment.issue_invoice' : 'payment.take'), Banknote, () => setPayingId(checkInInvoice.id), 'primary', true)] : []),
    ...(showDeskPay ? [entry('desk_pay', t('payment.take'), Banknote, () => void takeDeskPayment(), 'primary', true)] : []),
    ...(showLetIn ? [entry('let_in', t('appointments.admit_unpaid.action'), DoorOpen, () => setAdmitting(true), 'secondary', false)] : []),
    ...(showIntake ? [entry('intake', card.has_intake ? t('intake.edit') : t('intake.record'), Activity, () => void recordIntake(), 'secondary', false)] : []),
    ...(showNoShow ? [entry('no_show', t('appointments.actions.no_show'), UserX, () => void noShow(), 'secondary', false)] : []),
    ...(openInvoiceId ? [entry('open_invoice', t('today.actions.open_invoice'), Receipt, () => navigate(invoicePath(openInvoiceId)), 'primary', true)] : []),
    ...(showVisitInvoices ? [entry('open_invoice', t('waiting.actions.invoices'), Receipt, () => setInvoiceListOpen(true), 'primary', true)] : []),
    ...(showPay ? [entry('pay', payDraft ? t('payment.take') : t('payment.record'), Banknote, () => setPayingId(card.invoice!.id), 'primary', true)] : []),
    ...(showCreateInvoice ? [entry('create_invoice', t('today.actions.create_invoice'), Receipt, () => void createInvoice(), 'primary', false)] : []),
    ...(showFollowUp ? [entry('follow_up', t('today.actions.book_follow_up'), CalendarPlus, () => void bookFollowUp(), 'secondary', false)] : []),
    ...(showRxPrint ? [entry('rx_print', t('today.actions.print_prescription'), Printer, () => void printPrescriptions(), 'secondary', true)] : []),
    ...(showRxSend && latestRx ? [entry('rx_send', t('today.actions.send_prescription'), Send, () => setSendingRx(latestRx), 'secondary', true)] : []),
    ...(can('patients', 'read') ? [entry('patient', t('today.actions.open_patient'), User, () => navigate(`/patients/${card.patient.id}`), 'ghost', true)] : []),
  ];

  const invoiceChip: TodayChip | null =
    showOpenInvoice && card.invoice
      ? {
          variant: INVOICE_STATUS_VARIANT[card.invoice.status as invoicesApi.InvoiceStatus] ?? 'neutral',
          label: t(sentBill ? 'today.bill_sent_chip' : 'today.invoice_chip', { status: t(`invoice.status.${card.invoice.status}`) }),
        }
      : null;

  const dialogs: ReactNode = (
    <>
      {invoiceListOpen && (
        <Suspense fallback={null}>
          <VisitInvoicesDialog
            encounterId={encounter?.id}
            checkInInvoiceId={checkInInvoice?.id}
            patientId={card.patient.id}
            onClose={() => setInvoiceListOpen(false)}
          />
        </Suspense>
      )}
      {receipts && (
        <Modal open onClose={() => setReceipts(null)} title={t('waiting.actions.receipt')} size="sm">
          {receipts.payments.length ? (
            <div className="flex flex-col items-start gap-ds-2">
              {receipts.payments.map((payment) => (
                <Button
                  key={payment.id}
                  variant="secondary"
                  disabled={busy !== null}
                  isLoading={busy === payment.id}
                  onClick={() => void act(payment.id, () => printReceipt(payment.id))}
                >
                  <Printer className="h-4 w-4" aria-hidden="true" />
                  <span dir="ltr">{payment.payment_number}</span>
                  {formatMoney(payment.amount, user?.organization?.currency ?? 'SAR', i18n.language)}
                </Button>
              ))}
            </div>
          ) : <p>{t('waiting.no_receipts')}</p>}
        </Modal>
      )}
      {second.dialog}
      <EarlyActionConfirm
        open={confirmNoShow}
        message={t('appointments.early.no_show_warning', { date: boardDate, time: appointment.start_time })}
        confirmLabel={t('appointments.early.no_show_confirm')}
        onConfirm={() => {
          setConfirmNoShow(false);
          void noShow(true);
        }}
        onClose={() => setConfirmNoShow(false)}
      />
      {confirmClose && (
        <Modal
          open
          onClose={() => { setConfirmClose(false); setNeedsCloseReason(false); }}
          title={t('today.close_visit_title', { name })}
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => { setConfirmClose(false); setNeedsCloseReason(false); }}>{t('common.cancel')}</Button>
              <Button
                isLoading={busy === 'close_visit'}
                disabled={needsCloseReason && (emptyCloseReason.trim().length < 3 || emptyCloseReason.trim().length > 300)}
                onClick={() => {
                  setConfirmClose(false);
                  void closeVisit(needsCloseReason ? emptyCloseReason.trim() : undefined);
                }}
              >
                {t('encounter.actions.complete')}
              </Button>
            </>
          }
        >
          <p className="text-md text-text">{needsCloseReason ? t('encounter.close_empty_confirm') : t('encounter.complete_confirm')}</p>
          {needsCloseReason && (
            <Textarea
              name="reason"
              required
              label={t('encounter.close_empty_reason')}
              hint={t('encounter.close_empty_reason_hint')}
              maxLength={300}
              value={emptyCloseReason}
              onChange={(e) => setEmptyCloseReason(e.target.value)}
              rows={2}
            />
          )}
        </Modal>
      )}
      {confirmReopen && (
        <Modal
          open
          onClose={() => setConfirmReopen(false)}
          title={t('today.reopen_visit_title', { name })}
          size="sm"
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmReopen(false)}>{t('common.cancel')}</Button>
              <Button
                isLoading={busy === 'reopen_visit'}
                disabled={reopenReason.trim().length < 3 || reopenReason.trim().length > 300}
                onClick={() => {
                  setConfirmReopen(false);
                  void reopenVisit();
                }}
              >
                {t('encounter.actions.reopen')}
              </Button>
            </>
          }
        >
          <p className="mb-ds-3 text-md text-text">{t('encounter.reopen_confirm')}</p>
          <Textarea
            name="reopen_reason"
            required
            label={t('encounter.reopen_reason')}
            hint={t('encounter.reopen_reason_hint')}
            maxLength={300}
            value={reopenReason}
            onChange={(e) => setReopenReason(e.target.value)}
            rows={2}
          />
        </Modal>
      )}
      {/* 039: the board reloads when the dialog closes (not on save) — a paid patient's card moves to *Waiting*, which would unmount
          the dialog and its receipt step if it happened while it is still open. */}
      {payingId && (
        <Suspense fallback={null}>
          <PaymentDialog
            open
            invoiceId={payingId}
            onClose={() => {
              setPayingId(null);
              onChanged();
            }}
          />
        </Suspense>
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
      {sendingRx && (
        <Suspense fallback={null}>
          <PrescriptionSendDialog open prescription={sendingRx} onClose={() => setSendingRx(null)} />
        </Suspense>
      )}
      {intake.open && (
        <Suspense fallback={null}>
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
        </Suspense>
      )}
    </>
  );

  return {
    name,
    actions,
    dialogs,
    chips: {
      invoice: invoiceChip,
      billing: chip,
      planInvoiceId: billing?.plan_invoice_id ?? null,
      checkIn: checkInChip,
      // 049: why the card offers no *Check in* (for who cannot set the fee: ask an owner or admin).
      feeMissing: feeMissing ? ({ label: t('setup.fee_not_set_chip'), variant: 'warning' } satisfies TodayChip) : null,
      // 063 (FR-032): the desk is told before the payment that the patient's file needs a national ID for the e-invoice.
      einvoiceBlocker:
        (card.einvoice_blockers ?? []).includes('buyer_id_missing') && !['completed', 'cancelled', 'no_show'].includes(status)
          ? ({ label: t('einvoicing.blockers.buyer_id_chip'), variant: 'warning', title: t('einvoicing.blockers.buyer_id_missing') } satisfies TodayChip)
          : null,
      // 056 (MVP v1.56 FR-006): *Session 2/3* on a card that is a session of an open treatment plan (the plan number in its title).
      session:
        card.plan_session && card.plan_session.number !== null
          ? ({
              label: card.plan_session.of === null ? t('treatmentSessions.chip_plain', { number: card.plan_session.number }) : t('treatmentSessions.chip', { number: card.plan_session.number, total: card.plan_session.of }),
              variant: 'info',
              title: card.plan_session.plan_number,
            } satisfies TodayChip)
          : null,
      // 054 (MVP v1.54 FR-011): *Follow-up 1/2* or *New consultation*, the reason in its title.
      followUp: followUpChipOf(card.visit_category, card.follow_up_basis, t, i18n.language === 'ar'),
      // 053 phase 1b (RX16): *Prescription ready* (how many when several).
      prescription: showRxPrint ? ({ label: t('today.prescription_ready', { count: readyRx.length }), variant: 'success' } satisfies TodayChip) : null,
    },
  };
}
