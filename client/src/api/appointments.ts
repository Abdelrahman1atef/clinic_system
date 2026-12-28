import api from './client';
import type { CoverageBrief } from './coverage';
import type { Invoice, VisitBillingState } from './invoices';
import { localToday } from '../utils/date';

export type AppointmentStatus = 'scheduled' | 'confirmed' | 'awaiting_payment' | 'checked_in' | 'in_progress' | 'completed' | 'cancelled' | 'no_show';
export type AppointmentType = 'new' | 'follow_up' | 'emergency' | 'consultation';
export type AppointmentPriority = 'normal' | 'urgent';
export type AppointmentSource = 'walk_in' | 'phone' | 'online' | 'referral';

export const APPOINTMENT_STATUSES: AppointmentStatus[] = ['scheduled', 'confirmed', 'awaiting_payment', 'checked_in', 'in_progress', 'completed', 'cancelled', 'no_show'];
export const APPOINTMENT_TYPES: AppointmentType[] = ['new', 'follow_up', 'emergency', 'consultation'];

/**
 * MVP v1.5 §8 valid transitions — client mirror of `appointment.constants.ts` TRANSITIONS (013 B007-2).
 * Display only: the dialog offers an action only when the server would accept it.
 * 039 (MVP v1.35 §8 rule 22): a check-in may land in Awaiting payment; Awaiting payment → Checked-in is the payment's (or the
 * let-in's) move, never a second *Check in* (`offersCheckIn`).
 */
export const APPOINTMENT_TRANSITIONS: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  scheduled: ['confirmed', 'checked_in', 'awaiting_payment', 'cancelled', 'no_show'],
  confirmed: ['checked_in', 'awaiting_payment', 'cancelled', 'no_show'],
  awaiting_payment: ['checked_in', 'cancelled', 'no_show'],
  checked_in: ['in_progress', 'no_show'],
  in_progress: ['completed'],
  completed: [],
  cancelled: ['scheduled'],
  no_show: ['scheduled'],
};

export const canTransition = (from: AppointmentStatus, to: AppointmentStatus): boolean => APPOINTMENT_TRANSITIONS[from].includes(to);

/** 039 (MVP v1.35 §8 rule 22): *Check in* is offered on an arrival only — an Awaiting-payment patient is admitted by paying or by *Let in without payment*. */
export const offersCheckIn = (status: AppointmentStatus): boolean => status !== 'awaiting_payment' && canTransition(status, 'checked_in');

/** MVP v1.16 §8 rule 14: an appointment's visit — the encounter that is not cancelled. */
export interface AppointmentVisit {
  id: string;
  encounter_number: string;
  status: 'in_progress' | 'completed' | 'cancelled';
  start_time: string;
}
export const APPOINTMENT_PRIORITIES: AppointmentPriority[] = ['normal', 'urgent'];
export const APPOINTMENT_SOURCES: AppointmentSource[] = ['walk_in', 'phone', 'online', 'referral'];

export interface Appointment {
  /** 056 (MVP v1.56) / todo-later 475: on the appointment read, the list and the calendar - this is a session of an open treatment plan (its place among the plan's sessions); absent for any other appointment. */
  plan_session?: PlanSessionLabel | null;
  id: string;
  branch_id: string;
  patient_id: string;
  provider_id: string;
  room_id: string | null;
  service_id: string | null;
  appointment_number: string;
  date: string;
  start_time: string;
  end_time: string;
  duration: number;
  type: AppointmentType;
  status: AppointmentStatus;
  priority: AppointmentPriority;
  chief_complaint: string | null;
  notes: string | null;
  check_in_time: string | null;
  ticket_number?: number | null;
  check_out_time: string | null;
  unpaid_admission_reason?: string | null;
  cancellation_reason: string | null;
  source: AppointmentSource;
  rescheduled_from: string | null;
  /** MVP v1.16 §8 rule 17: the past no-show or cancelled appointment this booking replaced. */
  rebooked_from?: string | null;
  /** 046 (MVP v1.44 §8 rule 28): the day it was booked for, when it was checked in on another day (and moved to that day). */
  early_from_date?: string | null;
  /** MVP v1.16 §8 rule 14: the visit, or null — absent for a caller who may not read encounters. */
  encounter?: AppointmentVisit | null;
  created_at: string;
  updated_at: string;
  patient: {
    id: string; patient_number: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null; phone: string;
    no_show_count: number; no_show_flag: boolean;
    /** 014 (S008-5): medical alerts carried with the appointment. */
    allergies?: string[]; chronic_conditions?: string[]; current_medications?: string[];
    /** Free-text medical notes of the patient file (an import's clinical note, a registration's note) - an alert like the lists. */
    medical_notes?: string | null;
    /** 026 (D21, FR-048a): no date of birth or no gender. */
    details_incomplete?: boolean;
  };
  provider: { id: string; first_name: string; last_name: string; first_name_ar: string | null; last_name_ar: string | null; specialty: string | null };
  room: { id: string; name: string; code: string | null } | null;
  service: { id: string; name: string; duration: number } | null;
}

export interface BookInput {
  patient_id: string;
  provider_id: string;
  date: string;
  start_time: string;
  branch_id?: string;
  room_id?: string;
  service_id?: string;
  duration?: number;
  type?: AppointmentType;
  priority?: AppointmentPriority;
  source?: AppointmentSource;
  chief_complaint?: string;
  notes?: string;
  override_conflicts?: boolean;
  /** 015 R10: consume this waitlist entry in the same transaction (needs appointments update as well as create). */
  waitlist_id?: string;
  /** MVP v1.16 §8 rule 17: the past no-show or cancelled appointment this booking replaces. */
  rebooked_from?: string;
  /** 056 (MVP v1.56 §8): the open treatment plan this booking is a session of. */
  treatment_plan_id?: string;
}

export interface CalendarGroup {
  key: string;
  label: string;
  /** The provider's Arabic name — shown first in the Arabic interface (`null` for a room or without one). */
  label_ar?: string | null;
  items: Appointment[];
}

/** Minutes-of-day interval as the server sends it (HH:mm). */
export interface Interval {
  start_time: string;
  end_time: string;
}

/** 015 R7: what can be booked on one shown day. */
export interface DayAvailability {
  date: string;
  holiday: string | null;
  open: Interval[];
  providers: Record<string, Interval[]>;
}

export interface CalendarData {
  view: 'day' | 'week';
  from: string;
  to: string;
  days: string[];
  group_by: 'provider' | 'room';
  groups: CalendarGroup[];
  availability: DayAvailability[];
  total: number;
}

export interface Slot {
  start_time: string;
  end_time: string;
}

export interface SlotsData {
  date: string;
  provider_id: string;
  duration: number;
  step: number;
  holiday: boolean;
  slots: Slot[];
}

export interface ListResult {
  items: Appointment[];
  total: number;
  skip: number;
  take: number;
}

const clean = (q: Record<string, unknown>) => Object.fromEntries(Object.entries(q).filter(([, v]) => v !== undefined && v !== '' && v !== null));

/** `order` (021, FR-007): `desc` lists the newest first — the hub's past appointments; the default is oldest first. */
export const list = async (q: { date?: string; from?: string; to?: string; provider_id?: string; room_id?: string; patient_id?: string; status?: AppointmentStatus; order?: 'asc' | 'desc'; skip?: number; take?: number } = {}): Promise<ListResult> =>
  (await api.get<ListResult>('/appointments', { params: clean(q) })).data;

export const calendar = async (q: { view: 'day' | 'week'; date: string; provider_id?: string; room_id?: string; group_by?: 'provider' | 'room' }): Promise<CalendarData> =>
  (await api.get<CalendarData>('/appointments/calendar', { params: clean(q) })).data;

export const slots = async (q: { provider_id: string; date: string; service_id?: string; duration?: number }): Promise<SlotsData> =>
  (await api.get<SlotsData>('/appointments/slots', { params: clean(q) })).data;

export interface NextAvailable {
  date: string;
  start_time: string;
  end_time: string;
  duration: number;
}

/** 015 R6: the first free slot in the next 60 days, or null. */
export const nextAvailable = async (q: { provider_id: string; from?: string; duration?: number; service_id?: string }): Promise<NextAvailable | null> =>
  (await api.get<NextAvailable | null>('/appointments/next-available', { params: clean(q) })).data;

export const get = async (id: string): Promise<Appointment> => (await api.get<Appointment>(`/appointments/${id}`)).data;

export const book = async (input: BookInput): Promise<Appointment> => (await api.post<Appointment>('/appointments', input)).data;

export const update = async (id: string, input: Partial<BookInput> & { status?: 'confirmed' | 'scheduled'; expected_updated_at?: string }): Promise<Appointment> =>
  (await api.put<Appointment>(`/appointments/${id}`, input)).data;

export const cancel = async (id: string, cancellation_reason: string): Promise<Appointment> =>
  (await api.delete<Appointment>(`/appointments/${id}`, { data: { cancellation_reason } })).data;

const action = (name: string) => async (id: string): Promise<Appointment> => (await api.post<Appointment>(`/appointments/${id}/${name}`, {})).data;
/**
 * Check in. 046 (MVP v1.44 §8 rule 28): on another day than booked the server answers 409 `appointment.not_today` unless `early` —
 * the desk confirmed: the appointment moves to today and is paid before the visit. `warnings` may name a clash today.
 */
export const checkIn = async (id: string, opts: { early?: boolean; confirmSecondArrival?: boolean } = {}): Promise<Appointment & { warnings?: string[] }> =>
  (await api.post<Appointment & { warnings?: string[] }>(`/appointments/${id}/check-in`, {
    ...(opts.early ? { early: true } : {}), ...(opts.confirmSecondArrival ? { confirm_second_arrival: true } : {}),
  })).data;

/** 067 (MVP v1.66 §8 rule 33): an open arrival of the patient today, listed when the desk tries to check them in again. */
export interface OpenArrival {
  appointment_id: string;
  ticket_number: number | null;
  status: AppointmentStatus;
  check_in_time: string | null;
  provider: { id: string; name: string; name_ar: string | null };
  checked_in_by: StaffRef | null;
}

/** 067 (rule 33): the arrivals of a 409 `appointment.patient_already_arrived`, else null (any other refusal). */
export const secondArrivalsOf = (details: unknown): OpenArrival[] | null => {
  if (!details || typeof details !== 'object') return null;
  const { code, arrivals } = details as { code?: unknown; arrivals?: unknown };
  return code === 'appointment.patient_already_arrived' && Array.isArray(arrivals) ? (arrivals as OpenArrival[]) : null;
};
/** 041 (MVP v1.40 §8 rule 26): *Call patient* — a waiting patient is marked called (time, caller, count). */
export const call = action('call');

/** 041 (rule 26): one call of the branch-day — ticket, doctor, room; never a patient detail. */
export interface CallEntry {
  appointment_id: string;
  ticket_number: number | null;
  called_at: string;
  call_count: number;
  called_by_id: string | null;
  provider: { id: string; name: string; name_ar: string | null };
  room: { id: string; name: string } | null;
}

/** 041 (rule 26): the calls feed of a branch-day (newest first) with its call mode — the hall screen and the boards' chime. */
export const calls = async (q: { branch_id?: string; date?: string } = {}): Promise<{ call_mode: CallMode; calls: CallEntry[] }> =>
  (await api.get<{ call_mode: CallMode; calls: CallEntry[] }>('/appointments/calls', { params: clean(q) })).data;

/** Owner 2026-10-23 (MVP v1.37 §8 rule 23): book the clinic's current minute and check in — never refused by hours or slots. */
export const walkIn = async (input: { patient_id: string; provider_id: string; chief_complaint?: string; type?: string; treatment_plan_id?: string; confirm_second_arrival?: boolean }): Promise<Appointment & { warnings: string[] }> =>
  (await api.post<Appointment & { warnings: string[] }>('/appointments/walk-in', input)).data;
export const start = action('start');
/** Audit CLN-13 (D9): an appointment with no visit is completed only by an Owner or Admin, with a `reason` (3-300 characters). */
export const complete = async (id: string, reason?: string): Promise<Appointment> =>
  (await api.post<Appointment>(`/appointments/${id}/complete`, reason ? { reason } : {})).data;
/** 046 (MVP v1.44 §8 rule 29): before the appointment's time the server answers 409 `appointment.no_show_early` unless `early`. */
export const noShow = async (id: string, opts: { early?: boolean } = {}): Promise<Appointment> =>
  (await api.post<Appointment>(`/appointments/${id}/no-show`, opts.early ? { early: true } : {})).data;
/** 046 (rule 29): *Undo no-show* — back to Scheduled at its own day and time; the patient's count goes down again. */
export const undoNoShow = async (id: string): Promise<Appointment & { warnings?: string[] }> =>
  (await api.post<Appointment & { warnings?: string[] }>(`/appointments/${id}/undo-no-show`, {})).data;

/** 046: the server's warning keys of a check-in or an undo, as the clinic app words them. */
export const WARNING_KEYS: Readonly<Record<string, string>> = {
  'appointment.early_overlap': 'appointments.early.overlap',
  'appointment.undo_overlap': 'appointments.early.undo_overlap',
};

/** 046 (rules 28–29): a refusal that only needs the desk's confirmation (another day, or not started yet) — the browser's clock may differ. */
export const needsEarlyConfirm = (details: unknown) =>
  !!details && typeof details === 'object' && typeof (details as { date?: unknown }).date === 'string' && !('encounter_id' in (details as object));

/** 046 (rule 28): whether an appointment is on another day than `today` (its check-in needs the desk's confirmation). */
export const isOtherDay = (a: { date: string }, today: string) => a.date.slice(0, 10) !== today;
/** 046 (rule 29): whether an appointment has not started yet at `now` (`HH:mm` of `today`) — a no-show needs the desk's confirmation. */
export const notStartedYet = (a: { date?: string; start_time: string }, today: string, now: string, day = a.date?.slice(0, 10) ?? today) =>
  day > today || (day === today && a.start_time > now);
/** The same, at the browser's clock now (`day` = the appointment's day when it carries no date, e.g. a Today card). */
export const notStartedNow = (a: { date?: string; start_time: string }, day?: string, at: Date = new Date()) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  return notStartedYet(a, localToday(at), `${pad(at.getHours())}:${pad(at.getMinutes())}`, day ?? a.date?.slice(0, 10) ?? localToday(at));
};

/** 046 (MVP v1.44 §8 rule 30): a doctor's day moved or cancelled in one go. */
export interface BulkRescheduleBody {
  provider_id: string;
  date: string;
  appointment_ids: string[];
  action: 'move' | 'cancel';
  target_provider_id?: string;
  target_date?: string;
  reason?: string;
  notify?: boolean;
  message?: string;
  preview?: boolean;
}

export interface BulkRescheduleItem {
  id: string;
  result: 'moved' | 'cancelled' | 'skipped';
  /** The refusal's translation key (a booking rule, a clash, not selectable) and its words in the reader's language. */
  refusal?: string;
  refusal_message?: string;
  message?: 'sent' | 'not_sent';
}

export interface BulkRescheduleResult {
  preview: boolean;
  items: BulkRescheduleItem[];
  moved: number;
  cancelled: number;
  skipped: number;
  messages_sent: number;
  messages_not_sent: number;
}

export const bulkReschedule = async (body: BulkRescheduleBody): Promise<BulkRescheduleResult> =>
  (await api.post<BulkRescheduleResult>('/appointments/bulk-reschedule', body)).data;

/** 039 (MVP v1.35 §8 rule 22): *Let in without payment* — Awaiting payment → Checked-in with the reason the desk gave. */
export const admitUnpaid = async (id: string, reason: string): Promise<Appointment> =>
  (await api.post<Appointment>(`/appointments/${id}/admit-unpaid`, { reason })).data;

/** 037 (MVP v1.33 §12 rule 28): the appointment's check-in invoice — prepared as a draft, or the live one. */
export const checkInInvoice = async (id: string): Promise<{ invoice: Invoice; created: boolean }> =>
  (await api.post<{ invoice: Invoice; created: boolean }>(`/appointments/${id}/invoice`, {})).data;

// ---- 021 Today board (MVP v1.16 §8 rule 18) -------------------------------------------------------------------

export interface TodayCard {
  timezone?: string;
  opened_by?: StaffRef | null;
  appointment: {
    id: string;
    appointment_number: string;
    status: AppointmentStatus;
    start_time: string;
    end_time: string;
    type: AppointmentType;
    check_in_time: string | null;
    /** 041 (MVP v1.40 §8 rule 24): the branch-day ticket (`null` before the arrival, or for an arrival before v1.40). */
    ticket_number?: number | null;
    /** 041 (rule 26): the last *Call patient* and how many calls so far. */
    called_at?: string | null;
    call_count?: number;
    /** 046 (MVP v1.44 §8 rule 28): checked in on another day than booked — paid before the visit, never let in unpaid. */
    early_from_date?: string | null;
  };
  patient: {
    id: string;
    name: string;
    name_ar: string | null;
    patient_number: string;
    alert_flags: { allergies: boolean; chronic: boolean; medications: boolean; no_show: boolean };
    /** 021 US18: the patient's photo address (`null` = initials) and nationality code, for the pre-visit panel. */
    photo_url?: string | null;
    nationality?: string | null;
    /** 026 (D21, FR-048a): no date of birth or no gender. */
    details_incomplete?: boolean;
  };
  /** 021 US18 adds the treating doctor's photo, specialty and usual room (the pre-visit panel's doctor card). */
  provider: {
    id: string;
    name: string;
    name_ar: string | null;
    photo_url?: string | null;
    specialty?: string | null;
    default_room?: { id: string; name: string } | null;
  };
  /** Current visit responsibility; absent on older API responses. */
  responsibility?: {
    status: 'active' | 'assignment_required' | 'closed';
    receptionist: { id: string; name: string; name_ar: string | null } | null;
  };
  room: { id: string; name: string } | null;
  /** The visit's status and start (the *In chair* timer) and whether it asked for a follow-up. */
  encounter: { id: string; status: 'in_progress' | 'completed'; start_time: string; follow_up_needed: boolean; follow_up_date: string | null } | null;
  /** Feature 020: the appointment carries an intake. */
  has_intake: boolean;
  /** 021 US19: the patient's file type, company and card status on the board's day (`null` = cash). */
  coverage?: CoverageBrief | null;
  /** 021 US20: the category fixed on the visit once it started, else the rule's answer for the board's day. */
  visit_category?: VisitCategory | null;
  /** 021 US20: completed follow-ups with the provider since the anchoring consultation (0 for a new consultation). */
  follow_ups_since_consultation?: number;
  /** 054 (MVP v1.54 FR-005): why the card is a follow-up or a new consultation (absent on answers from before 054). */
  follow_up_basis?: FollowUpBasis | null;
  /** 056 (MVP v1.56): this appointment is a session of an open treatment plan - its place among the plan's sessions (`null` = greyed). */
  plan_session?: PlanSessionLabel | null;
  /**
   * 022: the visit's live invoice (`null` = none yet or no Invoices Read; absent on answers from before 022). 052 (MVP v1.50 §8 rule
   * 21): the one a visit shows among several (its draft first); `source` — the visit's own (`visit`, an open visit's sent bill too)
   * or the appointment's check-in invoice (`check_in`).
   */
  invoice?: { id: string; status: string; patient_balance: string; source?: 'visit' | 'check_in' } | null;
  /**
   * MVP v1.17 §12 rule 27 (revised 2026-10-08): a completed visit's billing state — invoiced, no charge (with its reason) or not
   * invoiced (`null` = not completed or no Invoices Read; absent on answers from before the change).
   */
  billing_state?: VisitBillingState | null;
  /**
   * 037 (MVP v1.33 §8 rule 21): the appointment's live check-in invoice — the consultation paid at reception (`null` = none or
   * no Invoices Read; a doctor's summary view has no `patient_balance`).
   */
  checkin_invoice?: { id: string; status: string; patient_balance?: string } | null;
  /** 037: the consultation fee of the card's visit category (Invoices Create holders; `null` otherwise — 049: or not set). */
  consultation_fee?: string | null;
  /**
   * 049 (MVP v1.47 §8 rule 22, §5 SR5): the card's doctor has no fee chosen for its category while the clinic collects first — its
   * check-in would be refused (`setup_required`), so the card says why instead of offering *Check in*.
   */
  fee_missing?: boolean;
  /** 063 (spec FR-032): what would make the e-invoice of this patient's bill refuse - `buyer_id_missing` = a citizen without a citizen national ID on file. Empty without the feature. */
  einvoice_blockers?: string[];
  /** 041 (MVP v1.40 §8 rule 25): who made the arrival (name in both languages and employee number). */
  checked_in_by?: StaffRef | null;
  /** 041 (rule 25): each payment of the check-in invoice with its recorder — Payments Read holders only (`null` otherwise). */
  fee_payments?: FeePayment[] | null;
  /**
   * 053 phase 1b (MVP v1.51 §28 RX16): the visit's issued prescriptions — *Prescription ready* with *Print* and *Send* (Prescriptions
   * Print holders; the Receptionist sees today's cards only; `null` otherwise or when there is none).
   */
  prescriptions_ready?: { id: string; number: string | null }[] | null;
}

/** 041: a staff member as the board names them. */
export interface StaffRef {
  id: string;
  name: string;
  name_ar: string | null;
  employee_number: string | null;
}

/** 041 (rule 25): a payment or refund of the consultation fee taken at reception, with the account that recorded it. */
export interface FeePayment {
  id: string;
  kind: 'payment' | 'refund';
  amount: string;
  payment_method: string;
  paid_at: string;
  received_by: StaffRef | null;
}

/** 041 (rule 26): how *Call patient* reaches the branch's waiting room. */
export type CallMode = 'table' | 'sound' | 'display';

export interface TodayData {
  date: string;
  /** Current clinic day even when the board shows another date. */
  today?: string;
  branch_id: string;
  holiday: { name: string } | null;
  providers: { id: string; name: string; name_ar: string | null }[];
  cards: TodayCard[];
  /** 041 (rule 26): the board branch's call mode (absent on answers from before v1.40 = table). */
  call_mode?: CallMode;
}

/** The day's appointments of a branch as board cards; a doctor with own scope gets their own whatever they ask. */
export const today = async (q: { date?: string; branch_id?: string; provider_id?: string } = {}): Promise<TodayData> =>
  (await api.get<TodayData>('/appointments/today', { params: clean(q) })).data;

/** 021 US16 (MVP v1.16 §8 rule 19): the dashboard's figures, counted over the same appointments as the board. */
export interface TodayStats {
  /** Every appointment of the day that still stands (all but the cancelled ones). */
  booked: number;
  /** 039 (MVP v1.35 §8 rule 22): at the desk, awaiting payment. */
  awaiting_payment: number;
  waiting: number;
  in_chair: number;
  done: number;
  no_show: number;
  /** The booked ones by visit category. */
  new_consultations: number;
  follow_ups: number;
  /** 056: booked sessions of an open treatment plan. */
  treatment_sessions?: number;
}

/** A doctor with own scope gets their own patients' figures; the others the branch's (or one provider on request). */
export const todayStats = async (q: { date?: string; branch_id?: string; provider_id?: string } = {}): Promise<TodayStats> =>
  (await api.get<TodayStats>('/appointments/today/stats', { params: clean(q) })).data;

export const reschedule = async (id: string, input: { date?: string; start_time?: string; provider_id?: string; room_id?: string | null; reason?: string; override_conflicts?: boolean }): Promise<Appointment> =>
  (await api.post<Appointment>(`/appointments/${id}/reschedule`, input)).data;

// ---- 021 US20 visit category (MVP v1.16 §9 rule 23, §8 rule 20) ------------------------------------------------

export type VisitCategory = 'new_consultation' | 'follow_up' | 'treatment_session' | 'pending_classification';

/** 056 (MVP v1.56 FR-005): *Session 2 of 3 - TP-...* (`of` is `null` while the plan has no estimate). */
export interface PlanSessionLabel {
  plan_id: string;
  plan_number: string;
  number: number | null;
  of: number | null;
}

/** 054 (MVP v1.54 FR-005): the reasons a visit is a follow-up or a new consultation. */
export type FollowUpReason = 'first_visit' | 'in_window' | 'allowance_used' | 'window_passed' | 'case_closed';

export interface FollowUpBasis {
  reason: FollowUpReason;
  /** The consultation that anchors (or anchored) the window — `null` without one. */
  anchor: { date: string; appointment_id: string; provider: { id: string; name: string; name_ar: string } | null } | null;
  /** The last day the window covers. */
  window_ends_on: string | null;
  /** Follow-ups that used the allowance, and how many the window holds (`null` = no limit). */
  used: number;
  allowed: number | null;
}

export interface VisitCategoryInfo {
  category: VisitCategory;
  /** The consultation that makes the visit a follow-up (`null` for a new consultation). */
  anchor: { appointment_id: string; date: string } | null;
  /** 054: why — shown by the alert on booking, check-in and the Today card. */
  follow_up_basis?: FollowUpBasis;
  /** Completed follow-ups with the provider since that consultation. */
  follow_ups_since: number;
  /** The follow-up date the provider set on their last visit, if any. */
  last_follow_up_date: string | null;
  window_days: number;
  /** 052 (MVP v1.50 §9 rule 23): the clinic's free follow-ups in the window (`null` = no limit; absent before v1.50). */
  free_follow_ups?: number | null;
  /** 037 (MVP v1.33 §8 rule 21): the provider's fee for this category (`"0.00"` = nothing to collect; 049: `null` = not set). */
  consultation_fee?: string | null;
  /** 039 (MVP v1.35 §8 rule 22): the clinic collects the consultation before the waiting room (with a fee above 0, it is due). */
  checkin_payment_required?: boolean;
}

/** What the rule says for a patient, a provider and a day (the organisation's today when no date is given). */
export const visitCategory = async (q: { patient_id: string; provider_id: string; date?: string }): Promise<VisitCategoryInfo> =>
  (await api.get<VisitCategoryInfo>('/appointments/visit-category', { params: clean(q) })).data;
