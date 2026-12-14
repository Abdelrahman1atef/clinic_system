import type { OrganizationStatus, Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import { parseDate } from '../../shared/time';
import { attributedTo } from '../../shared/attribution';
import { organizationsForJob as listOrganizationsForJob } from '../../shared/jobs';

/** 022 US9-US10 (MVP v1.17 §12 rule 23): the overdue sweep and the two read-only money reports. */

/** 027 (P13): the job iteration — organisations whose status lets jobs run, one at a time; never a client-reachable list. */
export const organizationsForJob = (statuses: readonly OrganizationStatus[]) =>
  listOrganizationsForJob({ where: { status: { in: [...statuses] } }, select: { id: true, timezone: true } });

/** 027: one organisation's timezone for a single-organisation run (a required id — there is no "all" form). */
export const organizationTimezone = (organization_id: string) =>
  prisma.organization.findUnique({ where: { id: organization_id }, select: { id: true, timezone: true } });

/**
 * Rule 23: issued and partially paid invoices past their due date that still carry a patient balance become overdue (what was
 * paid does not matter; an insurer balance alone does not make one overdue). Returns how many changed.
 */
export const markOverdueIn = async (organization_id: string, today: string) =>
  (
    await prisma.invoice.updateMany({
      where: { organization_id, status: { in: ['issued', 'partially_paid'] }, due_date: { lt: parseDate(today) }, patient_balance: { gt: 0 } },
      data: { status: 'overdue' },
    })
  ).count;

/**
 * The day's payment and refund rows of a branch's invoices. 050 (MVP v1.48 §12 rule 25): `received_by` keeps one person's
 * rows only (a Payments Read (a) reader's own).
 */
export const findDayPayments = (organization_id: string, branch_id: string, day: string, received_by?: string) =>
  prisma.payment.findMany({
    where: { organization_id, payment_date: parseDate(day), invoice: { branch_id }, ...(received_by ? { received_by } : {}) },
    include: {
      receiver: { select: PERSON_SELECT },
      invoice: { select: { id: true, invoice_number: true } },
      patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

/**
 * 050 (MVP v1.48 §12 rule 37, §19 `(organization_id, received_by, created_at)`): the payment and refund rows one person
 * recorded in `[from, to)` — the instant of recording, never the payment date — on a branch's invoices, oldest first.
 */
export const findCollections = (organization_id: string, received_by: string, branch_id: string, from: Date, to: Date) =>
  prisma.payment.findMany({
    where: { organization_id, received_by, created_at: { gte: from, lt: to }, invoice: { branch_id } },
    include: {
      invoice: { select: { id: true, invoice_number: true } },
      patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      refund_of: { select: { id: true, payment_number: true } },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

/** 050: the person whose collections are read — a member of the organisation (any status), with their employee number. */
export const findCashier = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: { ...PERSON_SELECT, employee_number: true } });

/** 050: the branch named on the collections and the hand-over slip. */
export const findBranch = (id: string, organization_id: string) =>
  prisma.branch.findFirst({ where: { id, organization_id }, select: { id: true, name: true, name_ar: true } });

export const findProvider = (id: string, organization_id: string) =>
  prisma.user.findFirst({ where: { id, organization_id }, select: PERSON_SELECT });

/** The organisation's active providers — the *Provider income* picker for readers who may look at anyone's income. */
export const findProviders = (organization_id: string) =>
  prisma.user.findMany({ where: { organization_id, is_provider: true, status: 'active' }, select: PERSON_SELECT, orderBy: [{ first_name: 'asc' }, { last_name: 'asc' }, { id: 'asc' }] });

const BILLED = ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'] as const;

/**
 * Issued invoices attributed to a provider (§12 rule 25 as amended in v1.20: their visits' invoices and, with no visit,
 * their treatment plans' — `shared/attribution.ts`) whose issue instant falls in the window (the caller narrows by local
 * date), with their lines.
 */
export const findBilled = (organization_id: string, provider_id: string, from: Date, to: Date) =>
  prisma.invoice.findMany({
    where: { organization_id, status: { in: [...BILLED] }, issued_at: { gte: from, lte: to }, ...attributedTo(provider_id) },
    select: {
      id: true,
      issued_at: true,
      total: true,
      encounter: { select: { visit_category: true } },
      items: { select: { service_id: true, line_kind: true, description: true, quantity: true, total: true } },
    },
  });

/** Payment and refund rows on the invoices attributed to a provider, by payment date. */
export const findCollected = (organization_id: string, provider_id: string, from: string, to: string) =>
  prisma.payment.findMany({
    where: { organization_id, payment_date: { gte: parseDate(from), lte: parseDate(to) }, invoice: attributedTo(provider_id) },
    select: { kind: true, amount: true, payment_date: true },
  });

// ---- visits to invoice (MVP v1.17 §12 rule 27, revised 2026-10-08) --------------------------------------------------

/**
 * When this database received a migration (Prisma's own record of it), or `null` when it cannot be read. Billing uses the billing
 * migration's time as the cut-off of *Not invoiced*: visits completed before billing existed are never flagged.
 */
export const migrationFinishedAt = async (migration_name: string): Promise<Date | null> => {
  try {
    const rows = await prisma.$queryRaw<{ finished_at: Date | null }[]>`
      SELECT "finished_at" FROM "_prisma_migrations" WHERE "migration_name" = ${migration_name} AND "rolled_back_at" IS NULL ORDER BY "finished_at" DESC LIMIT 1`;
    return rows[0]?.finished_at ?? null;
  } catch {
    return null;
  }
};

export interface VisitListFilters {
  organization_id: string;
  state: 'not_invoiced' | 'no_charge' | 'stale_draft' | 'no_visit';
  /** Not invoiced: completed at or after this instant. */
  completed_since: Date;
  /** Stale drafts: prepared before this instant. */
  draft_before: Date;
  reason?: 'free_follow_up' | 'covered_by_plan' | 'waived' | 'treatment_session';
  provider_id?: string;
  from?: Date;
  to?: Date;
  /** 047 (MVP v1.45 §6 rule 35): a branch-limited member's work list — their branches' visits. */
  branch_ids?: readonly string[];
}

const LIVE_INVOICE = { status: { not: 'cancelled' as const } };

/**
 * Rule 27 (R3, R8): the completed visits of one list — *Not invoiced* (no live invoice, no reason, completed since billing), *No
 * charge* (a reason and no live invoice) or *Stale draft* (a draft of the visit prepared before the cut-off). 052 (MVP v1.50 §12
 * rule 27): *Stale draft* also lists open visits whose bill was sent (*Send bill*) and left unissued.
 */
const visitWhere = (f: VisitListFilters): Prisma.EncounterWhereInput => {
  const base: Prisma.EncounterWhereInput = {
    branch: { organization_id: f.organization_id },
    ...(f.branch_ids ? { branch_id: { in: [...f.branch_ids] } } : {}),
    ...(f.provider_id ? { provider_id: f.provider_id } : {}),
    ...(f.from || f.to ? { encounter_date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
  };
  // 037 (MVP v1.33 §12 rule 29): a visit paid at check-in is billed by its appointment's check-in invoice — never *Not invoiced*.
  if (f.state === 'not_invoiced') {
    return {
      ...base,
      status: 'completed',
      end_time: { gte: f.completed_since },
      no_charge_reason: null,
      invoices: { none: LIVE_INVOICE },
      OR: [{ appointment_id: null }, { appointment: { invoices: { none: LIVE_INVOICE } } }],
    };
  }
  if (f.state === 'no_charge') return { ...base, status: 'completed', no_charge_reason: f.reason ?? { not: null }, invoices: { none: LIVE_INVOICE } };
  return { ...base, status: { in: ['completed', 'in_progress'] }, invoices: { some: { status: 'draft', created_at: { lt: f.draft_before } } } };
};

const VISIT_ROW_SELECT = {
  id: true,
  // 052 (v1.50): an open visit's sent draft is listed too — the row says the visit is still open.
  status: true,
  encounter_number: true,
  encounter_date: true,
  end_time: true,
  visit_category: true,
  no_charge_reason: true,
  no_charge_note: true,
  no_charge_at: true,
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, status: true } },
  provider: { select: PERSON_SELECT },
  no_charge_setter: { select: PERSON_SELECT },
  // 052 (MVP v1.50 §12 rule 39): a visit may hold several live invoices — the newest few; the service shows the draft first.
  invoices: { where: LIVE_INVOICE, select: { id: true, invoice_number: true, status: true, created_at: true, total: true }, orderBy: [{ created_at: 'desc' as const }, { id: 'desc' as const }], take: 5 },
} satisfies Prisma.EncounterSelect;

export type VisitRow = Prisma.EncounterGetPayload<{ select: typeof VISIT_ROW_SELECT }>;

export const findVisits = (f: VisitListFilters, skip: number, take: number) =>
  prisma.encounter.findMany({ where: visitWhere(f), select: VISIT_ROW_SELECT, orderBy: [{ encounter_date: 'desc' }, { end_time: 'desc' }, { id: 'desc' }], skip, take });

export const countVisits = (f: VisitListFilters) => prisma.encounter.count({ where: visitWhere(f) });

// ---- Audit CLN-13 (D9): appointments an Owner or Admin closed with no visit ---------------------------------------------

const noVisitWhere = (f: VisitListFilters): Prisma.AppointmentWhereInput => ({
  branch: { organization_id: f.organization_id },
  ...(f.branch_ids ? { branch_id: { in: [...f.branch_ids] } } : {}),
  ...(f.provider_id ? { provider_id: f.provider_id } : {}),
  ...(f.from || f.to ? { date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
  status: 'completed',
  completed_without_visit_reason: { not: null },
});

const NO_VISIT_SELECT = {
  id: true, appointment_number: true, date: true, start_time: true, check_out_time: true, completed_without_visit_reason: true, completed_without_visit_by: true,
  patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, status: true } },
  provider: { select: PERSON_SELECT },
} satisfies Prisma.AppointmentSelect;

export type NoVisitRow = Prisma.AppointmentGetPayload<{ select: typeof NO_VISIT_SELECT }>;

export const findNoVisit = (f: VisitListFilters, skip: number, take: number) =>
  prisma.appointment.findMany({ where: noVisitWhere(f), select: NO_VISIT_SELECT, orderBy: [{ date: 'desc' }, { start_time: 'desc' }, { id: 'desc' }], skip, take });

export const countNoVisit = (f: VisitListFilters) => prisma.appointment.count({ where: noVisitWhere(f) });

export const findUserNames = (ids: string[]) => prisma.user.findMany({ where: { id: { in: ids } }, select: PERSON_SELECT });

// ---- 060: bills to collect ---------------------------------------------------------------------------------------

/**
 * What the desk should collect in a branch, from any day: issued / partly paid / overdue invoices with something for the patient
 * to pay, and the drafts a doctor sent from a visit (052) that wait for the desk to issue. Insurer-only balances are not here.
 */
const toCollectWhere = (organization_id: string, branch_id: string): Prisma.InvoiceWhereInput => ({
  organization_id,
  branch_id,
  OR: [
    { status: { in: ['issued', 'partially_paid', 'overdue'] }, patient_balance: { gt: 0 } },
    { status: 'draft', patient_total: { gt: 0 } },
  ],
});

export const findToCollect = (organization_id: string, branch_id: string, skip: number, take: number) =>
  prisma.invoice.findMany({
    where: toCollectWhere(organization_id, branch_id),
    select: {
      id: true, invoice_number: true, status: true, created_at: true, updated_at: true, encounter_id: true, appointment_id: true,
      treatment_plan_id: true, patient_total: true, patient_balance: true, bill_as: true, financial_provider_source: true,
      patient: { select: { id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      encounter: { select: { provider: { select: PERSON_SELECT } } },
      appointment: { select: { provider: { select: PERSON_SELECT } } },
      treatment_plan: { select: { provider: { select: PERSON_SELECT } } },
      financial_provider: { select: PERSON_SELECT },
    },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    skip,
    take,
  });

export type ToCollectRow = Prisma.PromiseReturnType<typeof findToCollect>[number];

export const countToCollect = (organization_id: string, branch_id: string) => prisma.invoice.count({ where: toCollectWhere(organization_id, branch_id) });
