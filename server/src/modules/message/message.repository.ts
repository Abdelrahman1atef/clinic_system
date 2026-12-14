import { Prisma } from '@prisma/client';
import type { MessageChannel, MessageRelatedType, MessageStatus, MessageTemplateType } from '@prisma/client';
import prisma from '../../config/db';
import { runAsOrganization } from '../../shared/request-context';
import { PERSON_SELECT } from '../../shared/person';
import { UPCOMING_APPOINTMENT_STATUSES } from './message.constants';

/**
 * 023 (MVP v1.18 §13 Message): the message rows and what rendering a message reads — the patient with their branch and
 * organisation, the related appointment, visit or invoice, the patient's next appointment and next follow-up.
 */

const NAMES = { first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } as const;

const BRANCH_SELECT = { id: true, name: true, name_ar: true, phone: true, country: true, organization_id: true } as const;

const PATIENT_SELECT = {
  id: true,
  branch_id: true,
  patient_number: true,
  ...NAMES,
  phone: true,
  whatsapp_number: true,
  email: true,
  preferred_language: true,
  status: true,
  branch: {
    select: {
      ...BRANCH_SELECT,
      organization: { select: { id: true, name: true, name_ar: true, phone: true, currency: true, timezone: true } },
    },
  },
} satisfies Prisma.PatientSelect;

export type PatientRow = Prisma.PatientGetPayload<{ select: typeof PATIENT_SELECT }>;
export type BranchRow = Prisma.BranchGetPayload<{ select: typeof BRANCH_SELECT }>;

/** A patient of the organisation, whatever their status (404 otherwise). */
export const findPatient = (id: string, organization_id: string) =>
  prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: PATIENT_SELECT });

export const findBranch = (id: string) => prisma.branch.findUnique({ where: { id }, select: BRANCH_SELECT });

/** Resolve the stored link before composing and again under the episode lock before queueing. */
export const messageEpisode = async (
  related: { type: MessageRelatedType; id: string },
  organization_id: string, patient_id: string, tx?: Prisma.TransactionClient,
) => {
  const db = tx ?? prisma;
  const where = { id: related.id, organization_id, patient_id };
  let encounter_id: string | null = null;
  let appointment_id: string | null = null;
  let branch_id: string | undefined;
  if (related.type === 'invoice') {
    const invoice = await db.invoice.findFirst({ where, select: { encounter_id: true, appointment_id: true, branch_id: true } });
    if (!invoice) return null;
    if (!invoice.encounter_id && !invoice.appointment_id) return { standalone: true as const, branch_id: invoice.branch_id };
    ({ encounter_id, appointment_id, branch_id } = invoice);
  } else if (related.type === 'prescription') {
    const rx = await db.prescription.findFirst({
      where: { ...where, status: 'issued', deleted_at: null }, select: { encounter_id: true, branch_id: true },
    });
    if (!rx) return null;
    ({ encounter_id, branch_id } = rx);
  } else if (related.type === 'appointment') appointment_id = related.id;
  else if (related.type === 'encounter') encounter_id = related.id;
  else return null;
  const row = await db.careEpisode.findFirst({
    where: { organization_id, patient_id, branch_id, ...(encounter_id && { encounter_id }), ...(appointment_id && { appointment_id }) },
    select: { id: true, revision: true, branch_id: true, status: true, responsible_provider_id: true,
      responsible_receptionist_id: true, encounter: { select: { encounter_date: true } } },
  });
  return row && { ...row, standalone: false as const };
};

const DOCTOR = { select: { id: true, ...NAMES } } as const;

const APPOINTMENT_SELECT = { id: true, branch_id: true, date: true, start_time: true, status: true, provider: DOCTOR } satisfies Prisma.AppointmentSelect;
const ENCOUNTER_SELECT = { id: true, branch_id: true, follow_up_needed: true, follow_up_date: true, status: true, provider: DOCTOR } satisfies Prisma.EncounterSelect;
const INVOICE_SELECT = { id: true, branch_id: true, patient_total: true, patient_balance: true, status: true } satisfies Prisma.InvoiceSelect;
/** 053 phase 1b (§28 RX17): what a prescription's message says — its number, code, lines and prescriber. */
const PRESCRIPTION_SELECT = {
  id: true, branch_id: true, number: true, verification_code: true, status: true, prescriber: DOCTOR,
  items: {
    select: { generic_name: true, strength: true, dose: true, dose_unit: true, frequency: true, duration_days: true, prn: true },
    orderBy: { position: 'asc' as const },
  },
} satisfies Prisma.PrescriptionSelect;

export type AppointmentRow = Prisma.AppointmentGetPayload<{ select: typeof APPOINTMENT_SELECT }>;
export type EncounterRow = Prisma.EncounterGetPayload<{ select: typeof ENCOUNTER_SELECT }>;
export type InvoiceRow = Prisma.InvoiceGetPayload<{ select: typeof INVOICE_SELECT }>;
export type PrescriptionRow = Prisma.PrescriptionGetPayload<{ select: typeof PRESCRIPTION_SELECT }>;

/** A related record must be the patient's (contracts/endpoints.md: 404 otherwise). */
export const findPatientAppointment = (id: string, patient_id: string) =>
  prisma.appointment.findFirst({ where: { id, patient_id }, select: APPOINTMENT_SELECT });

export const findPatientEncounter = (id: string, patient_id: string) =>
  prisma.encounter.findFirst({ where: { id, patient_id }, select: ENCOUNTER_SELECT });

export const findPatientInvoice = (id: string, patient_id: string, organization_id: string) =>
  prisma.invoice.findFirst({ where: { id, patient_id, organization_id }, select: INVOICE_SELECT });

/** 053 phase 1b (§28 RX17): an issued prescription of the patient (a draft or a cancelled one is never sent — 404). */
export const findPatientPrescription = (id: string, patient_id: string, organization_id: string) =>
  prisma.prescription.findFirst({ where: { id, patient_id, organization_id, status: 'issued', deleted_at: null }, select: PRESCRIPTION_SELECT });

/** The patient's scheduled or confirmed appointments from a calendar day on, earliest first (the "next appointment"). */
export const findUpcomingAppointments = (patient_id: string, from: Date, take = 5) =>
  prisma.appointment.findMany({
    where: { patient_id, date: { gte: from }, status: { in: [...UPCOMING_APPOINTMENT_STATUSES] } },
    select: APPOINTMENT_SELECT,
    orderBy: [{ date: 'asc' }, { start_time: 'asc' }, { id: 'asc' }],
    take,
  });

/** The patient's next follow-up date (a completed visit asking for one, dated from `from` on). */
export const findNextFollowUp = (patient_id: string, from: Date) =>
  prisma.encounter.findFirst({
    where: { patient_id, status: 'completed', follow_up_needed: true, follow_up_date: { gte: from } },
    select: ENCOUNTER_SELECT,
    orderBy: [{ follow_up_date: 'asc' }, { id: 'asc' }],
  });

/** Research R10: "own patient" for a doctor's summary scope — an appointment or a visit with them. */
export const isOwnPatient = async (patient_id: string, provider_id: string): Promise<boolean> => {
  const [appointment, encounter] = await Promise.all([
    prisma.appointment.findFirst({ where: { patient_id, provider_id }, select: { id: true } }),
    prisma.encounter.findFirst({ where: { patient_id, provider_id }, select: { id: true } }),
  ]);
  return !!(appointment || encounter);
};

// ---- message rows ---------------------------------------------------------------------------------------------

const MESSAGE_INCLUDE = {
  patient: { select: { id: true, patient_number: true, ...NAMES } },
  template: { select: { id: true, name: true } },
  sender: { select: PERSON_SELECT },
  /** 024 research R10: a campaign message names its campaign (the history's *Campaign: <name>* chip). */
  campaign: { select: { id: true, name: true } },
} satisfies Prisma.MessageInclude;

export type MessageRow = Prisma.MessageGetPayload<{ include: typeof MESSAGE_INCLUDE }>;

export const create = (data: Prisma.MessageUncheckedCreateInput, beforeCreate?: (tx: Prisma.TransactionClient) => Promise<void>) =>
  beforeCreate
    ? prisma.$transaction(async (tx) => {
        await beforeCreate(tx);
        return tx.message.create({ data, include: MESSAGE_INCLUDE });
      })
    : prisma.message.create({ data, include: MESSAGE_INCLUDE });

/** Rule 16: an automatic message whose `dedup_key` exists already is "already done" (`P2002` on the partial UNIQUE). */
export const isDuplicateKey = (err: unknown): boolean => err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

export const findById = (id: string) => prisma.message.findUnique({ where: { id }, include: MESSAGE_INCLUDE });

export const countForPatient = (patient_id: string) => prisma.message.count({ where: { patient_id } });

/** FR-024: newest first. */
export const findForPatient = (patient_id: string, skip: number, take: number) =>
  prisma.message.findMany({ where: { patient_id }, include: MESSAGE_INCLUDE, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip, take });

// ---- the branch's message log and resend (US3) ----------------------------------------------------------------

export interface LogFilters {
  branch_id: string;
  /** `created_at` from (inclusive) to (exclusive) — the local days `date_from` … `date_to`. */
  from?: Date;
  to?: Date;
  status?: MessageStatus;
  channel?: MessageChannel;
  template_type?: MessageTemplateType;
  /** `true` = automatic (a trigger is set), `false` = manual. */
  automatic?: boolean;
  patient_id?: string;
}

const logWhere = (f: LogFilters): Prisma.MessageWhereInput => ({
  branch_id: f.branch_id,
  ...(f.from || f.to ? { created_at: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lt: f.to } : {}) } } : {}),
  ...(f.status ? { status: f.status } : {}),
  ...(f.channel ? { channel: f.channel } : {}),
  ...(f.template_type ? { template_type: f.template_type } : {}),
  ...(f.automatic === undefined ? {} : f.automatic ? { trigger: { not: null } } : { trigger: null }),
  ...(f.patient_id ? { patient_id: f.patient_id } : {}),
});

export const countLog = (f: LogFilters) => prisma.message.count({ where: logWhere(f) });

/** FR-025: newest first (the `(branch_id, created_at)` index). */
export const findLog = (f: LogFilters, skip: number, take: number) =>
  prisma.message.findMany({ where: logWhere(f), include: MESSAGE_INCLUDE, orderBy: [{ created_at: 'desc' }, { id: 'desc' }], skip, take });

/** The organisation's time zone (the log's dates are local days). */
export const findOrganizationTimezone = async (id: string): Promise<string | null> =>
  (await prisma.organization.findUnique({ where: { id }, select: { timezone: true } }))?.timezone ?? null;

const RESEND_SELECT = {
  id: true,
  branch_id: true,
  patient_id: true,
  template_id: true,
  template_type: true,
  channel: true,
  subject: true,
  body: true,
  status: true,
  language: true,
  template_params: true,
  related_entity_type: true,
  related_entity_id: true,
  /** 024 FR-033: a campaign message is never resent. */
  campaign_id: true,
} satisfies Prisma.MessageSelect;

export type ResendSource = Prisma.MessageGetPayload<{ select: typeof RESEND_SELECT }>;

/** A message of the organisation (through its branch), whatever its status — what a resend copies. */
export const findInOrganization = (id: string, organization_id: string) =>
  prisma.message.findFirst({ where: { id, branch: { organization_id } }, select: RESEND_SELECT });

/**
 * 024 research R10: the message holding a dedup key — a campaign release that hit the key tells "this campaign's message
 * for this patient, written by another runner" (idempotent) from "another marketing message today" by it.
 */
export const findByDedupKey = (dedup_key: string) =>
  prisma.message.findFirst({ where: { dedup_key }, select: { id: true, campaign_id: true, patient_id: true } });

/** Rule 16: which of these dedup keys exist already (the scheduler skips them before rendering; the UNIQUE index decides). */
export const findDedupKeys = async (keys: readonly string[]): Promise<Set<string>> => {
  if (keys.length === 0) return new Set();
  const rows = await prisma.message.findMany({ where: { dedup_key: { in: [...keys] } }, select: { dedup_key: true } });
  return new Set(rows.map((m) => m.dedup_key as string));
};

// ---- the send worker ------------------------------------------------------------------------------------------

const SENDING_SELECT = {
  id: true,
  branch_id: true,
  patient_id: true,
  sent_by: true,
  trigger: true,
  channel: true,
  recipient: true,
  subject: true,
  body: true,
  status: true,
  attempts: true,
  language: true,
  template_params: true,
  template: { select: { whatsapp_template_name: true } },
  branch: { select: { organization_id: true } },
  /** E1 (MSG-03): when it was queued, what it is about, and the clinic's clock and windows - the worker re-checks them at sending time. */
  created_at: true,
  deferred_until: true,
  related_entity_type: true,
  related_entity_id: true,
  organization: { select: { timezone: true, message_window_start: true, message_window_end: true, marketing_window_start: true, marketing_window_end: true } },
  patient: { select: { id: true, patient_number: true, status: true, ...NAMES } },
  /**
   * 024 research R12: a campaign message is skipped once its campaign is cancelled (the worker checks before sending);
   * its approved WhatsApp template name is the one the campaign copied (FR-012), not the template's current one.
   */
  campaign_id: true,
  campaign: { select: { status: true, content: true } },
} satisfies Prisma.MessageSelect;

export type SendingRow = Prisma.MessageGetPayload<{ select: typeof SENDING_SELECT }>;

/** E1 (MSG-03): the state of the appointment a reminder is about - `null` when it no longer exists. */
export const findAppointmentState = (id: string) =>
  prisma.appointment.findUnique({ where: { id }, select: { status: true, date: true, start_time: true } });

export const findForSending = (id: string) => prisma.message.findUnique({ where: { id }, select: SENDING_SELECT });

/**
 * Rule 18: one provider call is about to be made — `attempts` + 1, only while the message is still queued (a message
 * another worker already finished is left alone). Returns the new count, or `null` when it is no longer queued.
 */
export const claimAttempt = async (id: string, guard?: (tx: Prisma.TransactionClient) => Promise<void>): Promise<number | null> => {
  if (guard) return prisma.$transaction(async (tx) => {
    await guard(tx);
    return claimQueuedMessage(tx, id);
  });
  return claimQueuedMessage(prisma, id);
};

const claimQueuedMessage = async (db: Pick<Prisma.TransactionClient, 'message'>, id: string) => {
  const { count } = await db.message.updateMany({ where: { id, status: 'queued' }, data: { attempts: { increment: 1 } } });
  if (count === 0) return null;
  return (await db.message.findUnique({ where: { id }, select: { attempts: true } }))?.attempts ?? null;
};

/** Moves a queued message on (state machine: queued → sent / failed / skipped); `false` when it was no longer queued. */
const finish = async (id: string, status: MessageStatus, data: Prisma.MessageUpdateManyMutationInput): Promise<boolean> =>
  (await prisma.message.updateMany({ where: { id, status: 'queued' }, data: { ...data, status } })).count === 1;

export const markSent = (id: string, now: Date, provider_message_id: string | null) =>
  finish(id, 'sent', { sent_at: now, provider_message_id, error_message: null });

/** 027 (P11): a suspended or cancelled clinic sends nothing — everything still queued for it is skipped at once. */
export const skipQueuedForOrganization = async (organization_id: string, reason: string): Promise<number> =>
  (await prisma.message.updateMany({ where: { status: 'queued', branch: { organization_id } }, data: { status: 'skipped', error_message: reason } })).count;

/** E1 (MSG-03): the send worker put a queued message off to `until` (the next opening of its send window) - its expiry counts from then. */
export const markDeferred = async (id: string, until: Date): Promise<void> => {
  await prisma.message.updateMany({ where: { id, status: 'queued' }, data: { deferred_until: until } });
};

export const markSkipped = (id: string, reason: string) => finish(id, 'skipped', { error_message: reason });

export const markFailed = (id: string, now: Date, error_message: string, countAttempt = false) =>
  finish(id, 'failed', { failed_at: now, error_message, ...(countAttempt ? { attempts: { increment: 1 } } : {}) });

/** A temporary failure: the message stays queued for its retry; the last error is kept. */
export const recordError = (id: string, error_message: string) =>
  prisma.message.updateMany({ where: { id, status: 'queued' }, data: { error_message } });

/** Boot recovery: messages still queued that were created before `before`, oldest first. */
export const findStaleQueued = async (before: Date, take: number) =>
  (await prisma.message.findMany({ where: { status: 'queued', created_at: { lt: before } }, select: { id: true }, orderBy: { created_at: 'asc' }, take })).map((m) => m.id);

// ---- the daily summary of failed automatic messages (US7) -----------------------------------------------------

/**
 * Rule 23 (c): the organisation's automatic messages created in [`from`, `to`) that are failed, counted per branch — the
 * same rows as the branch log's `status=failed&automatic=true` over that day (it filters on `created_at` too).
 */
export const countFailedAutomaticByBranch = async (organization_id: string, from: Date, to: Date): Promise<Map<string, number>> => {
  const rows = await prisma.message.groupBy({
    by: ['branch_id'],
    where: { branch: { organization_id }, status: 'failed', trigger: { not: null }, created_at: { gte: from, lt: to } },
    _count: { _all: true },
  });
  return new Map(rows.map((r) => [r.branch_id, r._count._all]));
};

// ---- WhatsApp delivery reports (US8) --------------------------------------------------------------------------

const DELIVERY_SELECT = {
  id: true,
  branch_id: true,
  patient_id: true,
  sent_by: true,
  trigger: true,
  // Audit 2026-10-19 (A9-1): a campaign message is never reported to its creator one failure at a time (§14 rule 17).
  campaign_id: true,
  channel: true,
  status: true,
  branch: { select: { organization_id: true } },
  patient: { select: { id: true, patient_number: true, ...NAMES } },
} satisfies Prisma.MessageSelect;

export type DeliveryRow = Prisma.MessageGetPayload<{ select: typeof DELIVERY_SELECT }>;

/** Rule 22: the WhatsApp messages the provider knows by this id (its `wamid`). */
export const findWhatsAppByProviderId = (provider_message_id: string, organization_id: string) =>
  prisma.message.findMany({
    where: { provider_message_id, channel: 'whatsapp', branch: { organization_id } },
    select: DELIVERY_SELECT,
  });

/**
 * 027 (D-1, P23): of the candidate organisations, the one whose WhatsApp message most recently went to this number —
 * the organisation a patient's STOP on the shared platform number is meant for. Null when none ever messaged it.
 */
export const findLastWhatsAppOrganizationForPhone = async (e164: string, organizationIds: readonly string[]): Promise<string | null> => {
  // 028: each candidate organisation is asked as itself (row-level security) and the most recent send wins.
  let latest: { organizationId: string; sentAt: Date } | null = null;
  for (const organizationId of organizationIds) {
    const row = await runAsOrganization(organizationId, () =>
      prisma.message.findFirst({
        where: { channel: 'whatsapp', recipient: e164, sent_at: { not: null }, branch: { organization_id: organizationId } },
        orderBy: { sent_at: 'desc' },
        select: { sent_at: true },
      })
    );
    if (row?.sent_at && (!latest || row.sent_at > latest.sentAt)) latest = { organizationId, sentAt: row.sent_at };
  }
  return latest?.organizationId ?? null;
};

/**
 * E1 (audit MSG-07, decision D8): of the candidate organisations, the one whose WhatsApp message carries this provider id - the message a
 * patient replied to (`context.id` of the incoming message). Null when none does.
 */
export const findOrganizationOfWhatsAppMessage = async (provider_message_id: string, organizationIds: readonly string[]): Promise<string | null> => {
  for (const organizationId of organizationIds) {
    const row = await runAsOrganization(organizationId, () =>
      prisma.message.findFirst({ where: { channel: 'whatsapp', provider_message_id, branch: { organization_id: organizationId } }, select: { id: true } })
    );
    if (row) return organizationId;
  }
  return null;
};

/** E1 (audit MSG-07, decision D8): every candidate organisation whose WhatsApp message went to this number since `since`. */
export const findWhatsAppOrganizationsForPhoneSince = async (e164: string, organizationIds: readonly string[], since: Date): Promise<string[]> => {
  const found: string[] = [];
  for (const organizationId of organizationIds) {
    const row = await runAsOrganization(organizationId, () =>
      prisma.message.findFirst({
        where: { channel: 'whatsapp', recipient: e164, sent_at: { gte: since }, branch: { organization_id: organizationId } },
        select: { id: true },
      })
    );
    if (row) found.push(organizationId);
  }
  return found;
};

/**
 * Rule 22: moves a message from `from` to `to` with the report's times — only while it is still `from`, so two reports
 * at once can never move it backwards; `false` when another change came first.
 */
export const moveDeliveryStatus = async (
  id: string,
  from: MessageStatus,
  to: MessageStatus,
  data: Pick<Prisma.MessageUpdateManyMutationInput, 'sent_at' | 'delivered_at' | 'read_at' | 'failed_at' | 'error_message'>
): Promise<boolean> => (await prisma.message.updateMany({ where: { id, status: from }, data: { ...data, status: to } })).count === 1;

/** A message's status now (after a concurrent change), or null when it does not exist. */
export const findStatus = async (id: string): Promise<MessageStatus | null> =>
  (await prisma.message.findUnique({ where: { id }, select: { status: true } }))?.status ?? null;
