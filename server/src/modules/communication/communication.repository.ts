import type { AppointmentStatus, InvoiceStatus, MessageChannel, MessageTrigger, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { JOB_STATUSES } from '../../shared/tenant-status';
import { organizationsForJob } from '../../shared/jobs';

const WINDOW_SELECT = { message_window_start: true, message_window_end: true } as const;
const AUTOMATION_SELECT = { trigger: true, is_enabled: true, channels: true, offset_minutes: true, enabled_at: true } as const;

export type AutomationRow = Prisma.MessageAutomationGetPayload<{ select: typeof AUTOMATION_SELECT }>;

/** 023 (MVP v1.18 §13 rule 16): the organisation's send window. */
export const findWindow = (organization_id: string) => prisma.organization.findUnique({ where: { id: organization_id }, select: WINDOW_SELECT });

/** 024 (MVP v1.19 §14 rules 16 and 21): the organisation's marketing window — when campaign messages are released. */
export const findMarketingWindow = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { marketing_window_start: true, marketing_window_end: true } });

/** Rule 14: the automation rows of the organisation (a trigger without a row is off). */
export const findAutomations = (organization_id: string) =>
  prisma.messageAutomation.findMany({ where: { organization_id }, select: AUTOMATION_SELECT });

export const findAutomation = (organization_id: string, trigger: MessageTrigger) =>
  prisma.messageAutomation.findUnique({ where: { organization_id_trigger: { organization_id, trigger } }, select: AUTOMATION_SELECT });

export interface AutomationWrite {
  trigger: MessageTrigger;
  is_enabled: boolean;
  channels: MessageChannel[];
  offset_minutes: number;
  enabled_at: Date | null;
}

/**
 * `PUT /communication-settings`: the windows (the send window and, 024, the marketing window) and the named automations
 * in one transaction (a missing row is created).
 */
export const saveSettings = (
  organization_id: string,
  window: { message_window_start?: string; message_window_end?: string; marketing_window_start?: string; marketing_window_end?: string },
  automations: AutomationWrite[]
) =>
  prisma.$transaction(async (tx) => {
    if (Object.keys(window).length > 0) await tx.organization.update({ where: { id: organization_id }, data: window });
    for (const a of automations) {
      await tx.messageAutomation.upsert({
        where: { organization_id_trigger: { organization_id, trigger: a.trigger } },
        create: { organization_id, ...a },
        update: { is_enabled: a.is_enabled, channels: a.channels, offset_minutes: a.offset_minutes, enabled_at: a.enabled_at },
      });
    }
  });

/** Research R9: insert-only; a concurrent seed is absorbed by the unique `(organization_id, trigger)`. */
export const createAutomations = (data: Prisma.MessageAutomationCreateManyInput[]) => prisma.messageAutomation.createMany({ data, skipDuplicates: true });

// ---- the tick's candidates (research R5) ----------------------------------------------------------------------
// Read-only. Every query keeps to the organisation's active patients (rule 15: inactive patients get nothing); the
// trigger code decides what is due from the times (communication.triggers.ts).

/** Rule 15: the active organisations with at least one trigger on — their time zone, send window and enabled triggers. */
export const findAutomatedOrganizations = () =>
  organizationsForJob({
    where: { status: { in: [...JOB_STATUSES] }, message_automations: { some: { is_enabled: true } } },
    select: { id: true, timezone: true, ...WINDOW_SELECT, message_automations: { where: { is_enabled: true }, select: AUTOMATION_SELECT } },
    orderBy: { created_at: 'asc' },
  });

export type AutomatedOrganization = Awaited<ReturnType<typeof findAutomatedOrganizations>>[number];

/** Rule 23 (c): every active organisation with its time zone and send window — the daily summary runs for each. */
export const findActiveOrganizations = () =>
  organizationsForJob({ where: { status: { in: [...JOB_STATUSES] } }, select: { id: true, timezone: true, ...WINDOW_SELECT }, orderBy: { created_at: 'asc' } });

export type ActiveOrganization = Awaited<ReturnType<typeof findActiveOrganizations>>[number];

const APPOINTMENT_CANDIDATE = { id: true, patient_id: true, date: true, start_time: true, created_at: true } as const;

export type AppointmentCandidate = Prisma.AppointmentGetPayload<{ select: typeof APPOINTMENT_CANDIDATE }>;

/** Earliest first — a patient's earlier appointment of a day is reminded before (and instead of) a later one (§21 #4). */
const APPOINTMENT_ORDER: Prisma.AppointmentOrderByWithRelationInput[] = [{ date: 'asc' }, { start_time: 'asc' }, { created_at: 'asc' }, { id: 'asc' }];

/** The reminders' candidates: appointments of the organisation with these statuses, dated `from` … `to` (inclusive). */
export const findAppointmentsBetween = (organization_id: string, statuses: readonly AppointmentStatus[], from: Date, to: Date) =>
  prisma.appointment.findMany({
    where: { branch: { organization_id }, status: { in: [...statuses] }, date: { gte: from, lte: to }, patient: { status: 'active' } },
    select: APPOINTMENT_CANDIDATE,
    orderBy: APPOINTMENT_ORDER,
  });

/** The confirmations' candidates: appointments booked since `since`, with these statuses, dated `from` or later. */
export const findAppointmentsBookedSince = (organization_id: string, statuses: readonly AppointmentStatus[], since: Date, from: Date) =>
  prisma.appointment.findMany({
    where: { branch: { organization_id }, status: { in: [...statuses] }, created_at: { gte: since }, date: { gte: from }, patient: { status: 'active' } },
    select: APPOINTMENT_CANDIDATE,
    orderBy: APPOINTMENT_ORDER,
  });

const INVOICE_CANDIDATE = { id: true, patient_id: true, issued_at: true, due_date: true, patient_balance: true } as const;

export type InvoiceCandidate = Prisma.InvoiceGetPayload<{ select: typeof INVOICE_CANDIDATE }>;

/** *Invoice issued*: invoices still owing (these statuses) with a patient balance, issued `from` … `to` (inclusive). */
export const findInvoicesIssuedBetween = (organization_id: string, statuses: readonly InvoiceStatus[], from: Date, to: Date) =>
  prisma.invoice.findMany({
    where: { organization_id, status: { in: [...statuses] }, patient_balance: { gt: 0 }, issued_at: { gte: from, lte: to }, patient: { status: 'active' } },
    select: INVOICE_CANDIDATE,
    orderBy: [{ issued_at: 'asc' }, { id: 'asc' }],
  });

/** *Invoice overdue*: invoices still owing (these statuses) with a patient balance, due on `due_date`. */
export const findInvoicesDueOn = (organization_id: string, statuses: readonly InvoiceStatus[], due_date: Date) =>
  prisma.invoice.findMany({
    where: { organization_id, status: { in: [...statuses] }, patient_balance: { gt: 0 }, due_date, patient: { status: 'active' } },
    select: INVOICE_CANDIDATE,
    orderBy: [{ patient_id: 'asc' }, { invoice_date: 'asc' }, { created_at: 'asc' }, { id: 'asc' }],
  });
