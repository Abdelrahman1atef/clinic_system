import { InvoiceStatus, type Prisma } from '@prisma/client';
import prisma from '../../config/db';
import { PERSON_SELECT } from '../../shared/person';
import { attributedTo } from '../../shared/attribution';
import { lockInvoiceAttributionWriter } from '../../shared/invoice-attribution-lock';

/** 022 (MVP v1.17 §12): invoices, their lines, and the reads billing needs of visits, patients and the organisation. */

export type Tx = Prisma.TransactionClient;

export const episodeLinkedInvoice = (id: string, organization_id: string) => prisma.invoice.findFirst({
  where: { id, organization_id, OR: [{ encounter_id: { not: null } }, { appointment_id: { not: null } }] }, select: { id: true },
});

export const hasProcedureLine = (invoice_id: string, procedure_id: string, organization_id: string) => prisma.invoiceItem.findFirst({
  where: { invoice_id, procedure_id, invoice: { organization_id } }, select: { id: true },
});

const PATIENT_SELECT = {
  id: true, patient_number: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, nationality: true, status: true,
} as const;

const DETAIL_INCLUDE = {
  organization: { select: { currency: true, vat_exempt_citizens: true } },
  patient: { select: PATIENT_SELECT },
  encounter: { select: { id: true, encounter_number: true, encounter_date: true, visit_category: true, status: true, provider_id: true, provider: { select: PERSON_SELECT } } },
  treatment_plan: { select: { provider_id: true, provider: { select: PERSON_SELECT } } },
  // 037 (MVP v1.33 §12 rule 28): a check-in invoice belongs to its appointment's provider.
  appointment: { select: { id: true, start_time: true, provider_id: true, provider: { select: PERSON_SELECT } } },
  financial_provider: { select: PERSON_SELECT },
  insurance_company: { select: { id: true, name: true, name_ar: true } },
  // 063: the state of the invoice's e-invoice documents (no content).
  einvoice_documents: { select: { status: true } },
  items: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
  // `refunds`: what was refunded of each payment, so the client never sums refund rows it may not have. 052 (MVP v1.50 §12
  // rule 35): `receiver` — who recorded it (*Received by* on the invoice page and the Billing tab).
  payments: {
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    include: { refunds: { select: { amount: true } }, receiver: { select: { ...PERSON_SELECT, employee_number: true } } },
  },
  credit_notes: { orderBy: [{ created_at: 'asc' }, { id: 'asc' }] },
  credit_received: { select: { amount: true, created_at: true } },
  credit_sent: { select: { amount: true, created_at: true } },
} satisfies Prisma.InvoiceInclude;

const LIST_INCLUDE = {
  organization: { select: { timezone: true } },
  patient: { select: PATIENT_SELECT },
  encounter: { select: { id: true, encounter_number: true, encounter_date: true, provider_id: true, provider: { select: PERSON_SELECT } } },
  // A plan invoice (no visit) belongs to its plan's provider (§15 attribution) — the list names that doctor too.
  treatment_plan: { select: { provider: { select: PERSON_SELECT } } },
  // 037: and a check-in invoice (no visit, no plan) to its appointment's provider.
  appointment: { select: { id: true, start_time: true, provider: { select: PERSON_SELECT } } },
  financial_provider: { select: PERSON_SELECT },
  insurance_company: { select: { id: true, name: true, name_ar: true } },
  einvoice_documents: { select: { status: true } },
} satisfies Prisma.InvoiceInclude;

const LATEST_COLLECTION = {
  where: { kind: 'payment', status: 'completed' },
  orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  take: 1,
  select: { id: true, payment_number: true, created_at: true, receiver: { select: PERSON_SELECT } },
} satisfies Prisma.Invoice$paymentsArgs;

export type InvoiceDetailRow = Prisma.InvoiceGetPayload<{ include: typeof DETAIL_INCLUDE }>;
export type InvoiceListRow = Prisma.InvoiceGetPayload<{ include: Omit<typeof LIST_INCLUDE, 'organization'> }>;
export type InvoiceRow = Prisma.InvoiceGetPayload<object>;
export type CreditNoteRow = Prisma.CreditNoteGetPayload<object>;
export type InvoiceItemRow = Prisma.InvoiceItemGetPayload<object>;

export const transaction = <T>(fn: (tx: Tx) => Promise<T>) => prisma.$transaction(fn);

// ---- invoices ---------------------------------------------------------------------------------------------------

export const findDetail = (id: string, organization_id: string, tx?: Tx) =>
  (tx ?? prisma).invoice.findFirst({ where: { id, organization_id }, include: DETAIL_INCLUDE });

export interface ListFilters {
  organization_id: string;
  status?: string;
  from?: Date;
  to?: Date;
  patient_id?: string;
  provider_id?: string;
  insurance_company_id?: string;
  encounter_id?: string;
  treatment_plan_id?: string;
  /** A doctor's summary scope (037, MVP v1.33 rule 31): only the invoices attributed to them — their visits', plans' and check-ins'. */
  own_provider_id?: string;
  /** 047 (MVP v1.45 §6 rule 35): a branch-limited member's work list — their branches only. */
  branch_ids?: readonly string[];
  /** 063: `none` = no e-invoice document; otherwise a document in that state. */
  einvoice_status?: 'none' | 'pending' | 'reported' | 'cleared' | 'rejected';
}

const whereOf = (f: ListFilters): Prisma.InvoiceWhereInput => ({
  organization_id: f.organization_id,
  ...(f.branch_ids ? { branch_id: { in: [...f.branch_ids] } } : {}),
  ...(f.status ? { status: f.status as Prisma.InvoiceWhereInput['status'] } : {}),
  ...(f.from || f.to ? { invoice_date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
  ...(f.patient_id ? { patient_id: f.patient_id } : {}),
  ...(f.insurance_company_id ? { insurance_company_id: f.insurance_company_id } : {}),
  ...(f.encounter_id ? { encounter_id: f.encounter_id } : {}),
  ...(f.treatment_plan_id ? { treatment_plan_id: f.treatment_plan_id } : {}),
  ...(f.einvoice_status === 'none' ? { einvoice_documents: { none: {} } } : f.einvoice_status ? { einvoice_documents: { some: { status: f.einvoice_status } } } : {}),
  ...(f.own_provider_id || f.provider_id ? { AND: [attributedTo((f.own_provider_id ?? f.provider_id) as string)] } : {}),
});

export const findMany = (f: ListFilters, skip: number, take: number) =>
  prisma.invoice.findMany({ where: whereOf(f), include: { ...LIST_INCLUDE, payments: LATEST_COLLECTION }, orderBy: [{ invoice_date: 'desc' }, { created_at: 'desc' }, { id: 'desc' }], skip, take });

export const count = (f: ListFilters) => prisma.invoice.count({ where: whereOf(f) });

/** What billing reads of each live invoice of a visit (052, MVP v1.50 §12 rules 38–39: a visit may hold several). */
const VISIT_INVOICE_SELECT = {
  id: true, encounter_id: true, branch_id: true, invoice_number: true, status: true, bill_as: true, total: true, patient_balance: true, insurer_balance: true,
  created_at: true,
} satisfies Prisma.InvoiceSelect;

export type VisitInvoice = Prisma.InvoiceGetPayload<{ select: typeof VISIT_INVOICE_SELECT }>;

/**
 * 052 (MVP v1.50 §12 rule 39): a visit's live (not cancelled) invoices, newest first — at most one draft (partial unique index
 * `invoices_encounter_draft_key`) and any number issued: its first invoice and the supplementary ones.
 */
export const findVisitInvoices = (encounter_id: string, tx?: Tx) =>
  (tx ?? prisma).invoice.findMany({ where: { encounter_id, status: { not: 'cancelled' } }, select: VISIT_INVOICE_SELECT, orderBy: [{ created_at: 'desc' }, { id: 'desc' }] });

/** 052: the visit's open draft (one at most — partial unique index). */
export const findDraftByEncounter = (encounter_id: string, tx?: Tx) =>
  (tx ?? prisma).invoice.findFirst({ where: { encounter_id, status: 'draft' }, select: VISIT_INVOICE_SELECT });

/** A visit's live invoice locked for the transaction, with whether credit notes cover its whole total. */
export interface LockedVisitInvoice {
  id: string;
  status: string;
  invoice_number: string | null;
  bill_as: string;
  branch_id: string;
  fully_credited: boolean;
}

/**
 * 052 (MVP v1.50 §12 rules 19, 38): locks a visit's live invoices (`FOR UPDATE`, newest first) — *Send bill* decides on them and
 * the visit's cancel checks them inside its own transaction, so an *Issue* running at the same moment either waits and then
 * refuses the cancelled visit, or wins and the cancel sees it issued.
 */
export const lockVisitInvoices = (tx: Tx, encounter_id: string, organization_id: string) =>
  tx.$queryRaw<LockedVisitInvoice[]>`
    SELECT "id", "status"::text AS "status", "invoice_number", "bill_as"::text AS "bill_as", "branch_id",
           ("credit_patient" + "credit_insurer" >= "total") AS "fully_credited"
    FROM "invoices"
    WHERE "encounter_id" = ${encounter_id}::uuid AND "organization_id" = ${organization_id}::uuid AND "status" <> 'cancelled'
    ORDER BY "created_at" DESC, "id" DESC
    FOR UPDATE`;

/** 052: whether a visit has a live invoice other than these — the consultation goes only on its first one (§12 rule 14). */
export const hasOtherVisitInvoice = async (encounter_id: string, except: readonly string[], tx?: Tx) =>
  (await (tx ?? prisma).invoice.count({ where: { encounter_id, status: { not: 'cancelled' }, ...(except.length ? { id: { notIn: [...except] } } : {}) } })) > 0;

/**
 * Audit A1 (consultation line): whether a live invoice of the visit other than these holds a consultation line. The consultation goes
 * on the visit's first live invoice (rule 14) - a supplementary invoice without one does not stand for it, so a rebuilt first bill
 * still carries it while a supplementary one stands.
 */
export const hasConsultationOnOther = async (encounter_id: string, except: readonly string[], tx?: Tx) =>
  (await (tx ?? prisma).invoiceItem.count({
    where: { line_kind: 'consultation', invoice: { encounter_id, status: { not: 'cancelled' }, ...(except.length ? { id: { notIn: [...except] } } : {}) } },
  })) > 0;

/** Audit FIN-06 (D4): what a visit line was priced at - its procedure's unit price and quantity. */
export const findProcedurePrice = (id: string) => prisma.procedure.findUnique({ where: { id }, select: { unit_price: true, quantity: true } });

/** Audit FIN-06 (D4): what a plan line was priced at - the planned item's price. */
export const findPlannedPrice = (id: string) => prisma.plannedProcedure.findUnique({ where: { id }, select: { estimated_price: true } });

/** 037 (MVP v1.33 §12 rule 28): the live check-in invoice of an appointment (partial unique index). */
export const findLiveByAppointment = (appointment_id: string, tx?: Tx) =>
  (tx ?? prisma).invoice.findFirst({ where: { appointment_id, status: { not: 'cancelled' } } });

/** The separate reception charge belonging to an already authorized visit. */
export const findReceptionInvoiceForEncounter = (encounter_id: string, organization_id: string) =>
  prisma.invoice.findFirst({ where: {
    organization_id, status: { not: 'cancelled' },
    appointment: { encounters: { some: { id: encounter_id, organization_id } } },
  } });

/** 039 (MVP v1.35 §12 rule 33): what decides whether an invoice admits its appointment's patient to the waiting room. */
export const findCheckInState = (id: string, organization_id: string) =>
  prisma.invoice.findFirst({
    where: { id, organization_id },
    select: { appointment_id: true, invoice_number: true, status: true, patient_balance: true, patient_paid: true },
  });

/** 037: the live check-in invoice of each of these appointments (the Today board, the visit's billing state). */
export const findLiveByAppointments = (appointment_ids: string[]) =>
  appointment_ids.length === 0
    ? Promise.resolve([])
    : prisma.invoice.findMany({ where: { appointment_id: { in: appointment_ids }, status: { not: 'cancelled' } }, select: { id: true, appointment_id: true, status: true, patient_balance: true } });

/** 037 (rule 28): whether a visit's live invoice already holds a consultation line. */
export const visitHasConsultation = async (encounter_id: string, tx?: Tx) =>
  (await (tx ?? prisma).invoiceItem.count({ where: { line_kind: 'consultation', invoice: { encounter_id, status: { not: 'cancelled' } } } })) > 0;

/** Owner 2026-10-24 (MVP v1.38 §12 rule 35): the consultation line of an invoice — the visit's services list shows its total. */
export const findConsultationLine = (invoice_id: string) =>
  prisma.invoiceItem.findFirst({ where: { invoice_id, line_kind: 'consultation' }, select: { total: true }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });

/** 052 (MVP v1.50 §12 rule 35): the consultation line on any live invoice of a visit, with that invoice (its first one, rule 14). */
export const findVisitConsultationLine = (encounter_id: string) =>
  prisma.invoiceItem.findFirst({
    where: { line_kind: 'consultation', invoice: { encounter_id, status: { not: 'cancelled' } } },
    select: { total: true, invoice_id: true },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
  });

/**
 * 052 (MVP v1.50 §12 rule 35, *Collected by*): the live invoice lines that bill these procedures directly or these plan items (a
 * plan invoice), with their invoice — the visit's services list names the invoice of each row.
 */
export const findLineOwners = (procedure_ids: string[], planned_ids: string[]) =>
  procedure_ids.length === 0 && planned_ids.length === 0
    ? Promise.resolve([])
    : prisma.invoiceItem.findMany({
        where: {
          OR: [...(procedure_ids.length ? [{ procedure_id: { in: procedure_ids } }] : []), ...(planned_ids.length ? [{ planned_procedure_id: { in: planned_ids } }] : [])],
          invoice: { status: { not: 'cancelled' } },
        },
        select: {
          procedure_id: true, planned_procedure_id: true,
          invoice: { select: { id: true, invoice_number: true, status: true, bill_as: true, encounter_id: true, treatment_plan_id: true, appointment_id: true, patient_balance: true, insurer_balance: true, created_at: true } },
        },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      });

/**
 * 052 (MVP v1.50 §12 rule 35, *Collected by*): the patient payments of these invoices (not refund rows), oldest first, with what was
 * refunded of each and who recorded it — for Payments Read holders only (the service checks the grant).
 */
export const findInvoicePayments = (invoice_ids: string[]) =>
  invoice_ids.length === 0
    ? Promise.resolve([])
    : prisma.payment.findMany({
        where: { invoice_id: { in: invoice_ids }, kind: 'payment' },
        select: {
          id: true, invoice_id: true, amount: true, payment_method: true, created_at: true,
          refunds: { select: { amount: true } },
          receiver: { select: { ...PERSON_SELECT, employee_number: true } },
        },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      });

/**
 * 041 (MVP v1.40 §8 rule 25): the payments and refunds of each appointment's live check-in invoice, oldest first, with the account
 * that recorded each one (`received_by`) — the board's *Fee taken by*.
 */
export const findCheckInPayments = (appointment_ids: string[]) =>
  appointment_ids.length === 0
    ? Promise.resolve([])
    : prisma.payment.findMany({
        where: { invoice: { appointment_id: { in: appointment_ids }, status: { not: 'cancelled' } } },
        select: {
          id: true, kind: true, amount: true, payment_method: true, created_at: true,
          invoice: { select: { appointment_id: true } },
          receiver: { select: { id: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true, employee_number: true } },
        },
        orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
      });

/** Today board: every live invoice of these visits (052: a visit may hold several — the service picks the one it shows). */
export const findLiveByEncounters = (encounter_ids: string[]) =>
  prisma.invoice.findMany({ where: { encounter_id: { in: encounter_ids }, status: { not: 'cancelled' } }, select: VISIT_INVOICE_SELECT, orderBy: [{ created_at: 'desc' }, { id: 'desc' }] });

/** Locks the invoice row for the transaction (`FOR UPDATE`); returns its status, or `null` when it is not the organisation's. */
export const lock = async (tx: Tx, id: string, organization_id: string) => {
  // 025 (research R7): the branch too, so a money write can clear that branch's dashboard once it is committed.
  const rows = await tx.$queryRaw<{ id: string; status: string; branch_id: string }[]>`SELECT "id", "status"::text AS "status", "branch_id" FROM "invoices" WHERE "id" = ${id}::uuid AND "organization_id" = ${organization_id}::uuid FOR UPDATE`;
  return rows[0] ?? null;
};

export const findPaymentActivityContext = (tx: Tx, id: string, organization_id: string) =>
  tx.invoice.findFirstOrThrow({
    where: { id, organization_id },
    select: {
      encounter: { select: { provider_id: true, appointment: { select: { id: true, date: true } } } },
      treatment_plan: { select: { provider_id: true } },
      appointment: { select: { id: true, date: true, provider_id: true } },
    },
  });

export const findPlain = (tx: Tx, id: string) => tx.invoice.findUniqueOrThrow({ where: { id } });

export const createInvoice = async (tx: Tx, data: Prisma.InvoiceUncheckedCreateInput) => {
  await lockInvoiceAttributionWriter(tx);
  return tx.invoice.create({ data });
};

/** Resolve an invoice's financial identity once, at draft creation. Never fall back from a frozen episode null. */
export const invoiceAttribution = async (
  tx: Tx,
  source: { encounter_id: string | null; treatment_plan_id: string | null; appointment_id?: string | null },
): Promise<Pick<Prisma.InvoiceUncheckedCreateInput, 'financial_provider_id' | 'financial_provider_source' | 'financial_provider_recorded_at'>> => {
  if (source.encounter_id) {
    const episode = await tx.$queryRaw<{ provider_id: string | null }[]>`
      SELECT financial_provider_id AS provider_id FROM care_episodes WHERE encounter_id = ${source.encounter_id}::uuid`;
    if (episode[0]) return {
      financial_provider_id: episode[0].provider_id,
      financial_provider_source: episode[0].provider_id ? 'care_episode' : 'explicit_unattributed',
      financial_provider_recorded_at: new Date(),
    };
    const visit = await tx.encounter.findUnique({ where: { id: source.encounter_id }, select: { provider_id: true } });
    return {
      financial_provider_id: visit?.provider_id ?? null,
      financial_provider_source: visit?.provider_id ? 'legacy_observed' : 'explicit_unattributed',
      financial_provider_recorded_at: new Date(),
    };
  }
  if (source.treatment_plan_id) {
    const plan = await tx.treatmentPlan.findUnique({ where: { id: source.treatment_plan_id }, select: { provider_id: true } });
    return {
      financial_provider_id: plan?.provider_id ?? null,
      financial_provider_source: plan?.provider_id ? 'treatment_plan' : 'explicit_unattributed',
      financial_provider_recorded_at: new Date(),
    };
  }
  if (source.appointment_id) {
    const episode = await tx.$queryRaw<{ provider_id: string | null }[]>`
      SELECT financial_provider_id AS provider_id FROM care_episodes WHERE appointment_id = ${source.appointment_id}::uuid`;
    if (episode[0]) return {
      financial_provider_id: episode[0].provider_id,
      financial_provider_source: episode[0].provider_id ? 'care_episode' : 'explicit_unattributed',
      financial_provider_recorded_at: new Date(),
    };
    const appointment = await tx.appointment.findUnique({ where: { id: source.appointment_id }, select: { provider_id: true } });
    return {
      financial_provider_id: appointment?.provider_id ?? null,
      financial_provider_source: appointment?.provider_id ? 'appointment' : 'explicit_unattributed',
      financial_provider_recorded_at: new Date(),
    };
  }
  return {
    financial_provider_id: null,
    financial_provider_source: 'explicit_unattributed',
    financial_provider_recorded_at: new Date(),
  };
};

export const updateInvoice = (tx: Tx, id: string, data: Prisma.InvoiceUncheckedUpdateInput) => tx.invoice.update({ where: { id }, data });

/**
 * 079 T068-01 / multi-device: the invoice as the writer read it, or nothing. Same shape as the patient and encounter guards - one helper
 * (`shared/version`), one compare-and-swap - so a draft edited on two machines answers `errors.stale_write` instead of the second save winning
 * silently. Returns false when the row moved, and the caller decides what to say.
 */
export const updateInvoiceIfCurrent = async (tx: Tx, id: string, expected: Date, data: Prisma.InvoiceUncheckedUpdateInput) =>
  (await tx.invoice.updateMany({ where: { id, updated_at: expected }, data: data as Prisma.InvoiceUncheckedUpdateManyInput })).count === 1;

/** Rule 19: whether any money moved on the invoice — a patient payment, an insurer allocation or a credit note. */
export const hasMoneyMoved = async (tx: Tx, invoice_id: string) => {
  const [payments, allocations, credits] = await Promise.all([
    tx.payment.count({ where: { invoice_id } }),
    tx.insurerPaymentAllocation.count({ where: { invoice_id } }),
    tx.creditNote.count({ where: { invoice_id } }),
  ]);
  return payments + allocations + credits > 0;
};

/** The status of the visit an invoice was made from (refresh and issue refuse a cancelled visit's draft). */
export const encounterStatus = async (tx: Tx, encounter_id: string) =>
  (await tx.encounter.findUnique({ where: { id: encounter_id }, select: { status: true } }))?.status ?? null;

/**
 * Audit A1 (052 cancel-vs-send): the visit's status read under a row lock on the encounter. A *Cancel visit* updates the same row first
 * (then locks the visit's invoices), so a send that holds this lock either finishes before the cancel's update can proceed, or reads
 * the visit as cancelled. Lock order: the encounter row, the visit's invoices, the patient's billing lock.
 */
export const lockEncounterStatus = async (tx: Tx, encounter_id: string) =>
  (await tx.$queryRaw<{ status: string }[]>`SELECT "status"::text AS "status" FROM "encounters" WHERE "id" = ${encounter_id}::uuid FOR UPDATE`)[0]?.status ?? null;

/**
 * Serialises the building of a patient's invoice lines (022 review fix 9): a visit draft, a plan invoice and a refresh each check
 * what is already billed and insert their lines under this transaction-scoped advisory lock, so two of them cannot bill the same
 * procedure or plan item at once.
 */
export const lockPatientBilling = (tx: Tx, patient_id: string) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`invoice_lines:${patient_id}`}))`;

/** What moved on an invoice, in decimals: payments received, refunds paid out, and insurer allocations (022 R7, rule 18). */
export const sumMoney = async (tx: Tx, invoice_id: string) => {
  const [rows, allocations] = await Promise.all([
    tx.payment.groupBy({ by: ['kind'], where: { invoice_id }, _sum: { amount: true } }),
    // Audit C5-17 (D15): the allocations of a reversed insurer payment no longer count.
    tx.insurerPaymentAllocation.aggregate({ where: { invoice_id, insurer_payment: { reversed_at: null } }, _sum: { amount: true } }),
  ]);
  const of = (kind: 'payment' | 'refund') => rows.find((r) => r.kind === kind)?._sum.amount?.toString() ?? '0';
  return { received: of('payment'), refunded: of('refund'), insurer_paid: allocations._sum.amount?.toString() ?? '0' };
};

// ---- lines ------------------------------------------------------------------------------------------------------

export const findItems = (tx: Tx, invoice_id: string) => tx.invoiceItem.findMany({ where: { invoice_id }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });

export const createItems = (tx: Tx, data: Prisma.InvoiceItemUncheckedCreateInput[]) => tx.invoiceItem.createMany({ data });

export const createItem = (tx: Tx, data: Prisma.InvoiceItemUncheckedCreateInput) => tx.invoiceItem.create({ data });

export const updateItem = (tx: Tx, id: string, data: Prisma.InvoiceItemUncheckedUpdateInput) => tx.invoiceItem.update({ where: { id }, data });

export const deleteItems = (tx: Tx, ids: string[]) => tx.invoiceItem.deleteMany({ where: { id: { in: ids } } });

/** A line with the invoice it sits on (organisation-scoped through the invoice). */
export const findItem = (id: string, organization_id: string) =>
  prisma.invoiceItem.findFirst({ where: { id, invoice: { organization_id } }, include: { invoice: { select: { id: true, status: true } } } });

// ---- what billing reads of other modules ------------------------------------------------------------------------

/**
 * 058 (MVP v1.58 §12 rule 33, FR-005, TR-008): work recorded for an additional cost that is not approved is not billable - left off the visit
 * invoice (and out of its counts) until the finance approval, and for good when the request is rejected, withdrawn or expired.
 */
export const BILLABLE_PROCEDURE = { OR: [{ additional_cost_request_id: null }, { additional_cost_request: { status: 'approved' as const } }] };

const ENCOUNTER_SELECT = {
  id: true,
  patient_id: true,
  // 037 (MVP v1.33 §12 rule 29): the visit's appointment — its live check-in invoice already bills the consultation.
  appointment_id: true,
  branch_id: true,
  status: true,
  encounter_date: true,
  visit_category: true,
  // Owner review 2026-10-31: the plan a treatment-session visit belongs to - its no-charge reason is read with the plan and the session number.
  treatment_plan_id: true,
  provider_id: true,
  // MVP v1.17 §12 rule 27 (revised 2026-10-08): why the visit has no invoice, when it has none.
  no_charge_reason: true,
  no_charge_note: true,
  no_charge_by: true,
  no_charge_at: true,
  // 049 (MVP v1.47 §5 SR4): the names too — a fee not set is refused naming the provider.
  provider: { select: { new_consultation_fee: true, follow_up_fee: true, is_provider: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
  procedures: {
    where: { status: 'completed' as const, ...BILLABLE_PROCEDURE },
    orderBy: [{ performed_at: 'asc' as const }, { id: 'asc' as const }],
    select: {
      id: true, service_id: true, planned_procedure_id: true, name: true, quantity: true, unit_price: true, discount: true, tooth_number: true,
      service: { select: { line_kind: true, vat_exempt: true } },
    },
  },
} satisfies Prisma.EncounterSelect;

export type BillingEncounter = Prisma.EncounterGetPayload<{ select: typeof ENCOUNTER_SELECT }>;

/**
 * 037 (MVP v1.33 §12 rule 28): an appointment as its check-in invoice needs it — status, day, patient, provider with their fees,
 * and its visit (the one not cancelled) when it started; `null` when it is not the organisation's.
 */
export const findAppointment = (id: string, organization_id: string, tx?: Tx) =>
  (tx ?? prisma).appointment.findFirst({
    where: { id, branch: { organization_id } },
    select: {
      id: true, status: true, date: true, branch_id: true, patient_id: true, provider_id: true,
      // 054 (MVP v1.54 §9 rule 23): the category fixed at the arrival.
      visit_category: true,
      provider: { select: { new_consultation_fee: true, follow_up_fee: true, is_provider: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true } },
      encounters: { where: { status: { not: 'cancelled' } }, select: { id: true, visit_category: true, status: true }, take: 1 },
    },
  });

export type BillingAppointment = NonNullable<Awaited<ReturnType<typeof findAppointment>>>;

/** 037 (MVP v1.33 §8 rule 21): the fees of these providers — the Today board's `consultation_fee`; 049: with their names. */
export const findProviderFees = (ids: string[], organization_id: string) =>
  prisma.user.findMany({
    where: { id: { in: ids }, organization_id },
    select: { id: true, new_consultation_fee: true, follow_up_fee: true, first_name: true, last_name: true, first_name_ar: true, last_name_ar: true },
  });

/** The visit as billing reads it; `null` when it is not one of the organisation's. 049: inside the issue's transaction too. */
export const findEncounter = (id: string, organization_id: string, tx?: Tx) =>
  (tx ?? prisma).encounter.findFirst({ where: { id, branch: { organization_id } }, select: ENCOUNTER_SELECT });

/** MVP v1.17 §12 rule 27: the no-charge columns of a visit, as billing writes and returns them. */
export const NO_CHARGE_SELECT = { id: true, encounter_number: true, status: true, no_charge_reason: true, no_charge_note: true, no_charge_by: true, no_charge_at: true } as const;

export type NoChargeRow = Prisma.EncounterGetPayload<{ select: typeof NO_CHARGE_SELECT }>;

export interface NoChargeData {
  no_charge_reason: Prisma.EncounterUncheckedUpdateInput['no_charge_reason'];
  no_charge_note: string | null;
  no_charge_by: string | null;
  no_charge_at: Date | null;
}

/**
 * Rule 27 (R4 of the owner decision): billing writes a visit's no-charge columns through its own repository — the encounter module
 * never imports billing and never writes them.
 */
export const setNoCharge = (tx: Tx, encounter_id: string, data: NoChargeData) =>
  tx.encounter.update({ where: { id: encounter_id }, data, select: NO_CHARGE_SELECT });

/**
 * Rule 27: the first live invoice that bills any of these procedures, directly or through a plan invoice of any item along their
 * planned chains — the *Covered by plan* chip links to it.
 */
export const findCoveringInvoiceId = async (procedure_ids: string[], planned_ids: string[]) => {
  if (procedure_ids.length === 0 && planned_ids.length === 0) return null;
  const row = await prisma.invoiceItem.findFirst({
    where: {
      OR: [...(procedure_ids.length ? [{ procedure_id: { in: procedure_ids } }] : []), ...(planned_ids.length ? [{ planned_procedure_id: { in: planned_ids } }] : [])],
      invoice: { status: { not: 'cancelled' } },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    select: { invoice_id: true },
  });
  return row?.invoice_id ?? null;
};

/** Rule 27 (Today board): the no-charge columns and the completed procedures (with their planned links) of these visits. */
export const findBillingStates = (encounter_ids: string[]) =>
  prisma.encounter.findMany({
    where: { id: { in: encounter_ids } },
    select: {
      id: true, status: true, no_charge_reason: true, appointment_id: true,
      procedures: { where: { status: 'completed', ...BILLABLE_PROCEDURE }, select: { id: true, planned_procedure_id: true } },
    },
  });

/** `db` = the caller's transaction when it holds one (AUD-14: a read through the base client inside a transaction takes a second pooled connection). */
export const findPatient = (id: string, organization_id: string, db: Tx | typeof prisma = prisma) =>
  db.patient.findFirst({ where: { id, branch: { organization_id } }, select: { id: true, branch_id: true, status: true, nationality: true } });

/** Audit 2026-10-19 (AUD-14): `db` = the caller's transaction when it holds one (never a second pooled connection). */
export const findOrganizationBilling = (id: string, db: Tx | typeof prisma = prisma) =>
  db.organization.findUnique({
    where: { id },
    select: {
      vat_rate: true, vat_exempt_citizens: true, default_new_consultation_fee: true, default_follow_up_fee: true, payment_terms_days: true, timezone: true, max_discount_pct: true,
      // 039 (MVP v1.35 §12 rule 33): payment before the waiting room.
      checkin_payment_required: true, checkin_payment_rule: true,
      // 049 (MVP v1.47 §5 SR3): no invoice is issued before the billing settings were saved once.
      billing_confirmed_at: true,
      // Owner decision 2026-12-29: the clinic's price for each numbered follow-up - rule 14 reads it with the visit's number.
      follow_up_fees: { select: { sequence: true, amount: true }, orderBy: { sequence: 'asc' } },
    },
  });

export const branchCountry = async (branch_id: string, db: Tx | typeof prisma = prisma) => (await db.branch.findUnique({ where: { id: branch_id }, select: { country: true } }))?.country ?? null;

/** The invoices a "billed elsewhere" read leaves out — one id or (052, a visit's own invoices) several. */
export type ExceptInvoices = string | readonly string[] | undefined;

const exceptWhere = (except: ExceptInvoices) => {
  const ids = except === undefined ? [] : typeof except === 'string' ? [except] : [...except];
  return ids.length > 0 ? { id: { notIn: ids } } : {};
};

/** Procedures already on a live (not cancelled) invoice line, other than those of the `except` invoices. */
export const findBilledProcedureIds = async (procedure_ids: string[], except?: ExceptInvoices, tx?: Tx) => {
  if (procedure_ids.length === 0) return new Set<string>();
  const rows = await (tx ?? prisma).invoiceItem.findMany({
    where: { procedure_id: { in: procedure_ids }, invoice: { status: { not: 'cancelled' }, ...exceptWhere(except) } },
    select: { procedure_id: true },
  });
  return new Set(rows.map((r) => r.procedure_id as string));
};

/** Plan items already on a live invoice line (plan invoices), other than those of the `except` invoices. */
export const findBilledPlannedIds = async (planned_ids: string[], except?: ExceptInvoices, tx?: Tx) => {
  if (planned_ids.length === 0) return new Set<string>();
  const rows = await (tx ?? prisma).invoiceItem.findMany({
    where: { planned_procedure_id: { in: planned_ids }, invoice: { status: { not: 'cancelled' }, ...exceptWhere(except) } },
    select: { planned_procedure_id: true },
  });
  return new Set(rows.map((r) => r.planned_procedure_id as string));
};

/**
 * Each plan item with every item it was copied from by amendments (`source_planned_procedure_id`, followed to the original):
 * `id → [id, source, source's source, …]`. An item billed anywhere along its chain is billed (022 review fix 2).
 */
export const findPlannedChains = async (planned_ids: string[], tx?: Tx): Promise<Map<string, string[]>> => {
  const source = new Map<string, string | null>();
  let frontier = [...new Set(planned_ids)];
  while (frontier.length > 0) {
    const rows = await (tx ?? prisma).plannedProcedure.findMany({ where: { id: { in: frontier } }, select: { id: true, source_planned_procedure_id: true } });
    frontier = [];
    for (const row of rows) {
      source.set(row.id, row.source_planned_procedure_id);
      if (row.source_planned_procedure_id && !source.has(row.source_planned_procedure_id)) frontier.push(row.source_planned_procedure_id);
    }
  }
  const chains = new Map<string, string[]>();
  for (const id of new Set(planned_ids)) {
    const chain: string[] = [];
    for (let at: string | null | undefined = id; at && !chain.includes(at); at = source.get(at)) chain.push(at);
    chains.set(id, chain);
  }
  return chains;
};

/** Active price-list services of the organisation (manual lines may take their defaults from one). */
/** 061: the same read inside the caller's transaction (issue and refresh hold the invoice lock). */
export const findServicesTx = (tx: Tx, ids: string[], organization_id: string) =>
  tx.service.findMany({ where: { id: { in: ids }, organization_id }, select: { id: true, name: true, vat_exempt: true, exclusive_group: true } });

export const findServices = (ids: string[], organization_id: string) =>
  prisma.service.findMany({
    where: { id: { in: ids }, organization_id },
    select: { id: true, name: true, default_price: true, line_kind: true, vat_exempt: true, status: true, exclusive_group: true },
  });

/**
 * The services of an exclusive group already on a visit's bill: this invoice's own lines and the lines of the visit's other
 * live invoices. Owner decision 2026-12-24: two services of one group are one clinical choice, so the second is refused.
 */
export const findExclusiveGroupLines = (tx: Tx, invoice: { id: string; encounter_id: string | null }) =>
  tx.invoiceItem.findMany({
    where: {
      service: { is: { exclusive_group: { not: null } } },
      OR: [
        // #722: a draft that does not exist yet (the visit's own, built before its row is written) asks only about the visit's other invoices.
        ...(invoice.id ? [{ invoice_id: invoice.id }] : []),
        ...(invoice.encounter_id
          ? [{ invoice: { is: { encounter_id: invoice.encounter_id, status: { not: InvoiceStatus.cancelled } } } }]
          : []),
      ],
    },
    select: { id: true, service_id: true, service: { select: { name: true, exclusive_group: true } } },
  });

// ---- balances (US5) ---------------------------------------------------------------------------------------------

/** Statuses that count as billed: everything issued and not cancelled. */
const BILLED_STATUSES = ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'] as const;
/** Statuses that still owe money. */
export const OPEN_STATUSES = ['issued', 'partially_paid', 'overdue'] as const;

export const organizationCurrency = async (id: string) => (await prisma.organization.findUnique({ where: { id }, select: { currency: true } }))?.currency ?? null;

/**
 * What a patient was billed, paid, credited and still owes (and what the insurers still owe), in decimals. Outstanding and insurer
 * pending sum the balances above zero only; a patient balance below zero (rule 20: a credit note on a share already paid) is summed
 * apart as `credit_due` — still negative here, the service turns it positive.
 */
export const sumPatientBalance = async (patient_id: string, organization_id: string) => {
  const where = { organization_id, patient_id };
  const [result, owed, credit, insurer] = await Promise.all([
    prisma.invoice.aggregate({ where: { ...where, status: { in: [...BILLED_STATUSES] } }, _sum: { patient_total: true, patient_paid: true, credit_patient: true } }),
    prisma.invoice.aggregate({ where: { ...where, status: { in: [...OPEN_STATUSES] }, patient_balance: { gt: 0 } }, _sum: { patient_balance: true } }),
    prisma.invoice.aggregate({ where: { ...where, status: { in: [...BILLED_STATUSES] }, patient_balance: { lt: 0 } }, _sum: { patient_balance: true } }),
    prisma.invoice.aggregate({ where: { ...where, status: { in: [...OPEN_STATUSES] }, insurer_balance: { gt: 0 } }, _sum: { insurer_balance: true } }),
  ]);
  const of = (d: { toString(): string } | null | undefined) => d?.toString() ?? '0';
  return {
    billed: of(result._sum.patient_total),
    paid: of(result._sum.patient_paid),
    credits: of(result._sum.credit_patient),
    outstanding: of(owed._sum.patient_balance),
    credit_balance: of(credit._sum.patient_balance),
    insurer_pending: of(insurer._sum.insurer_balance),
  };
};

/** Issued, partially paid and overdue invoices of a patient that still carry a patient balance, oldest first. */
export const findOutstanding = (patient_id: string, organization_id: string, own_provider_id?: string, branchIds?: readonly string[]) =>
  prisma.invoice.findMany({
    where: {
      organization_id,
      patient_id,
      status: { in: [...OPEN_STATUSES] },
      patient_balance: { gt: 0 },
      ...(branchIds ? { branch_id: { in: [...branchIds] } } : {}),
      ...(own_provider_id ? attributedTo(own_provider_id) : {}),
    },
    include: LIST_INCLUDE,
    orderBy: [{ invoice_date: 'asc' }, { created_at: 'asc' }, { id: 'asc' }],
  });

// ---- v1.63.11 (MVP §12 rule 45): the account statement -------------------------------------------------------------------

const STATEMENT_INCLUDE = {
  financial_provider: { select: PERSON_SELECT },
  encounter: { select: { id: true, encounter_number: true, start_time: true, provider: { select: PERSON_SELECT } } },
  treatment_plan: { select: { provider: { select: PERSON_SELECT } } },
  appointment: { select: { id: true, date: true, start_time: true, provider: { select: PERSON_SELECT } } },
  items: { select: { id: true, description: true }, orderBy: [{ created_at: 'asc' as const }, { id: 'asc' as const }] },
  payments: { orderBy: [{ created_at: 'asc' as const }, { id: 'asc' as const }], include: { receiver: { select: PERSON_SELECT } } },
  credit_notes: { orderBy: [{ created_at: 'asc' as const }, { id: 'asc' as const }] },
  // a return still asked for (rule 44): only which line it is on
  return_requests: { where: { status: 'requested' as const }, select: { invoice_item_id: true } },
} satisfies Prisma.InvoiceInclude;

/** The patient as the statement's header names them (v1.63.11). */
export const findPatientHeader = (id: string, organization_id: string) => prisma.patient.findFirst({ where: { id, branch: { organization_id } }, select: PATIENT_SELECT });

export type StatementRow = Prisma.InvoiceGetPayload<{ include: typeof STATEMENT_INCLUDE }>;

/**
 * A patient's issued invoices (never a draft or a cancelled one), the latest `take` (one more is read, to tell whether there were more), optionally within `from`-`to` on the
 * invoice date. `own_provider_id` narrows to the invoices attributed to that doctor (a doctor's summary scope). Every branch: a statement is about the patient (rule 45).
 */
export const findForStatement = (patient_id: string, organization_id: string, f: { from?: Date; to?: Date; own_provider_id?: string; take: number }) =>
  prisma.invoice.findMany({
    where: {
      organization_id,
      patient_id,
      status: { in: [...BILLED_STATUSES] },
      ...(f.from || f.to ? { invoice_date: { ...(f.from ? { gte: f.from } : {}), ...(f.to ? { lte: f.to } : {}) } } : {}),
      ...(f.own_provider_id ? attributedTo(f.own_provider_id) : {}),
    },
    include: STATEMENT_INCLUDE,
    orderBy: [{ invoice_date: 'desc' }, { created_at: 'desc' }, { id: 'desc' }],
    take: f.take + 1,
  });

// ---- plan invoices (US6) ----------------------------------------------------------------------------------------

/** Statuses of an invoice that counts as billed to the patient (issued and not cancelled). */
const ISSUED_STATUSES = ['issued', 'partially_paid', 'overdue', 'paid', 'refunded'] as const;

/** 057: the planned items (of these ids) that belong to a fixed-price plan - billed by its agreement, never through a visit. */
export const findFixedPlanItemIds = async (planned_ids: string[], tx?: Tx) => {
  if (planned_ids.length === 0) return new Set<string>();
  const rows = await (tx ?? prisma).plannedProcedure.findMany({
    where: { id: { in: planned_ids }, treatment_phase: { treatment_plan: { pricing_mode: 'fixed_plan' } } },
    select: { id: true },
  });
  return new Set(rows.map((r) => r.id));
};

/** 057 (MVP v1.57 §12): serialises the billing of a fixed-price plan - taken inside the patient-locked transaction, never the other way round. */
/** A plain (non-transactional) client for read-only helpers that take a `Tx` parameter. */
export const plainClient = async (): Promise<Tx> => prisma as unknown as Tx;

export const lockPlanRow = (tx: Tx, plan_id: string) => tx.$queryRaw`SELECT id FROM treatment_plans WHERE id = ${plan_id}::uuid FOR UPDATE`;

/**
 * 057: what a fixed-price plan has been billed, net of VAT - the `plan_agreement` lines of its live (not cancelled) invoices minus the net of
 * their credit notes (`patient_amount + insurer_amount - patient_tax - insurer_tax`). Each such invoice carries one line, so a credit note
 * belongs to that line's phase. Decimals as strings; `by_phase` is keyed by phase id (`null` = the whole plan).
 */
export const sumAgreementBilled = async (tx: Tx, treatment_plan_id: string) => {
  const lines = await tx.invoiceItem.findMany({
    where: { line_kind: 'plan_agreement', invoice: { treatment_plan_id, status: { not: 'cancelled' } } },
    select: { invoice_id: true, total: true, treatment_phase_id: true, patient_tax: true, insurer_tax: true },
  });
  const notes = await tx.creditNote.findMany({
    where: { invoice_id: { in: [...new Set(lines.map((l) => l.invoice_id))] } },
    select: { invoice_id: true, patient_amount: true, insurer_amount: true, patient_tax: true, insurer_tax: true },
  });
  return { lines: lines.map((l) => ({ invoice_id: l.invoice_id, total: l.total.toString(), phase_id: l.treatment_phase_id, tax: (Number(l.patient_tax) + Number(l.insurer_tax)).toString() })), credits: notes.map((n) => ({
    invoice_id: n.invoice_id,
    net: (Number(n.patient_amount) + Number(n.insurer_amount) - Number(n.patient_tax) - Number(n.insurer_tax)).toString(),
    tax: (Number(n.patient_tax) + Number(n.insurer_tax)).toString(),
  })) };
};

/** What a plan has been billed and what was paid / is still owed on it — over its issued invoices, in decimals. */
export const sumPlanInvoices = async (treatment_plan_id: string, organization_id: string) => {
  const result = await prisma.invoice.aggregate({
    where: { organization_id, treatment_plan_id, status: { in: [...ISSUED_STATUSES] } },
    _sum: { total: true, patient_paid: true, insurer_paid: true, patient_balance: true, insurer_balance: true },
  });
  const of = (d: { toString(): string } | null | undefined) => d?.toString() ?? '0';
  return {
    billed: of(result._sum.total),
    patient_paid: of(result._sum.patient_paid),
    insurer_paid: of(result._sum.insurer_paid),
    patient_balance: of(result._sum.patient_balance),
    insurer_balance: of(result._sum.insurer_balance),
  };
};

// ---- credit notes (US7) -----------------------------------------------------------------------------------------

export const findCreditNotes = (invoice_id: string, tx?: Tx) => (tx ?? prisma).creditNote.findMany({ where: { invoice_id }, orderBy: [{ created_at: 'asc' }, { id: 'asc' }] });

/** Every credit note of a patient's invoices, newest first, with the invoice number (the hub's *Billing* tab). */
export const findPatientCreditNotes = (patient_id: string, organization_id: string) =>
  prisma.creditNote.findMany({
    where: { organization_id, invoice: { patient_id } },
    include: { invoice: { select: { invoice_number: true } } },
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
  });

export const createCreditNote = (tx: Tx, data: Prisma.CreditNoteUncheckedCreateInput) => tx.creditNote.create({ data });

/** 063: the e-invoice mode of a credit note, stamped in its own transaction after the e-invoice seam ran. */
type EInvoiceStamp = { mode: 'none' | 'phase1' | 'phase2'; phase1?: { seller: object; qr: string } };

/** 063: the document mode of an issued record and, for a Phase 1 record, the seller and basic QR fixed at issue (a reprint matches the first print). */
const einvoiceColumns = (stamp: EInvoiceStamp) => ({
  einvoice_mode: stamp.mode,
  ...(stamp.phase1 ? { einvoice_seller: stamp.phase1.seller as Prisma.InputJsonObject, einvoice_qr: stamp.phase1.qr } : {}),
});

export const setInvoiceEInvoice = (tx: Tx, id: string, stamp: EInvoiceStamp) => tx.invoice.update({ where: { id }, data: einvoiceColumns(stamp) });

export const setCreditNoteEInvoice = (tx: Tx, id: string, stamp: EInvoiceStamp) => tx.creditNote.update({ where: { id }, data: einvoiceColumns(stamp) });

export const findItemByProcedure = (tx: Tx, invoice_id: string, procedure_id: string) => tx.invoiceItem.findFirst({ where: { invoice_id, procedure_id } });

/** An issued (not draft, not cancelled) invoice line that bills this procedure — for the credit-note suggestion. */
export const findIssuedLineOfProcedure = (procedure_id: string) =>
  prisma.invoiceItem.findFirst({ where: { procedure_id, invoice: { status: { in: [...ISSUED_STATUSES] } } }, select: { id: true, invoice_id: true } });
